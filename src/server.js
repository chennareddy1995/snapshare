// Snapshare: event photo sharing. Run with:  ADMIN_PASSWORD=yourpassword npm start
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const crypto = require('node:crypto');
const express = require('express');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const QRCode = require('qrcode');
const { ZipArchive } = require('archiver');

const { db } = require('./db');
const storage = require('./storage');
const auth = require('./auth');
const views = require('./views');

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_MB = Number(process.env.MAX_FILE_MB) || 200;
const PAGE_SIZE = 60;

const app = express();
app.set('trust proxy', 1); // hosts like Railway/Render sit behind a proxy
app.disable('x-powered-by');
app.use(cookieParser());
app.use(express.urlencoded({ extended: false, limit: '200kb' }));
// Links to these files carry a content fingerprint (see assets.js), so they can be cached for a long time.
app.use('/static', express.static(path.join(__dirname, '..', 'public'), {
  setHeaders: (res, file, stat) => res.set('Cache-Control', 'public, max-age=31536000, immutable'),
}));
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'DENY' });
  next();
});

// Uploads are written to a temporary file first (not kept in memory), so 200 MB photos don't exhaust a small server.
const UPLOAD_TMP = path.join(os.tmpdir(), 'snapshare-uploads');
fs.mkdirSync(UPLOAD_TMP, { recursive: true });
const removeTemp = (file) => file?.path && fs.promises.unlink(file.path).catch(() => {});
const upload = multer({
  dest: UPLOAD_TMP,
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
});

// ---------- helpers ----------
const q = {
  eventById: db.prepare('SELECT * FROM events WHERE id = ?'),
  eventByToken: db.prepare('SELECT * FROM events WHERE guest_token = ?'),
  events: db.prepare(`SELECT e.*, (SELECT COUNT(*) FROM photos p WHERE p.event_id = e.id) AS photo_count
                      FROM events e ORDER BY e.id DESC`),
  createEvent: db.prepare('INSERT INTO events (name, guest_token, expires_at) VALUES (?, ?, ?)'),
  updateEvent: db.prepare('UPDATE events SET uploads_open = ?, expires_at = ? WHERE id = ?'),
  setBackground: db.prepare('UPDATE events SET background_key = ? WHERE id = ?'),
  deleteEvent: db.prepare('DELETE FROM events WHERE id = ?'),
  photos: db.prepare('SELECT * FROM photos WHERE event_id = ? ORDER BY id DESC'),
  // A guest's folder is their name. :folder = NULL means "all folders".
  photosPage: db.prepare(`SELECT id, uploader_name, width, height, created_at FROM photos
                          WHERE event_id = :event AND id < :before AND (:folder IS NULL OR COALESCE(uploader_name, '') = :folder COLLATE NOCASE)
                          ORDER BY id DESC LIMIT :limit`),
  photoCount: db.prepare(`SELECT COUNT(*) AS n FROM photos
                          WHERE event_id = :event AND (:folder IS NULL OR COALESCE(uploader_name, '') = :folder COLLATE NOCASE)`),
  photosInFolder: db.prepare(`SELECT * FROM photos WHERE event_id = ? AND COALESCE(uploader_name, '') = ? COLLATE NOCASE ORDER BY id DESC`),
  folders: db.prepare(`SELECT COALESCE(uploader_name, '') AS name, COUNT(*) AS count, MAX(id) AS cover
                       FROM photos WHERE event_id = ? GROUP BY COALESCE(uploader_name, '')
                       ORDER BY name = '', name COLLATE NOCASE`),
  existingFolder: db.prepare('SELECT uploader_name FROM photos WHERE event_id = ? AND uploader_name = ? COLLATE NOCASE LIMIT 1'),
  photo: db.prepare('SELECT * FROM photos WHERE id = ?'),
  photoInEvent: db.prepare('SELECT * FROM photos WHERE id = ? AND event_id = ?'),
  addPhoto: db.prepare(`INSERT INTO photos (event_id, file_key, original_name, uploader_name, width, height, bytes)
                        VALUES (?, ?, ?, ?, ?, ?, ?)`),
  deletePhoto: db.prepare('DELETE FROM photos WHERE id = ?'),
};

const baseUrl = (req) => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL)?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
const guestUrl = (req, event) => `${baseUrl(req)}/e/${event.guest_token}`;
// Closing time. The admin's browser sends the local date and time plus its time-zone offset
// (minutes, as from Date.getTimezoneOffset); we store the moment in UTC, e.g. "2026-12-06T17:30:00.000Z".
function parseClose(body) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(String(body.expires_at || ''));
  if (!m) return null;
  const [, y, mo, d, h = '23', mi = '59'] = m;
  const offset = Number.isFinite(Number(body.tz_offset)) ? Number(body.tz_offset) : 0;
  const utc = Date.UTC(+y, +mo - 1, +d, +h, +mi) + offset * 60_000;
  return Number.isFinite(utc) ? new Date(utc).toISOString() : null;
}
// Older events stored just a date ("2026-12-06"): those close at the end of that day (UTC).
const closeTime = (e) => (!e.expires_at ? null
  : e.expires_at.length === 10 ? Date.parse(`${e.expires_at}T23:59:59Z`) : Date.parse(e.expires_at));

// Uploads are allowed only while the admin has them switched on and the closing time hasn't passed.
const uploadsOpen = (e) => Boolean(e.uploads_open) && (!e.expires_at || closeTime(e) > Date.now());

const slug = (s) => String(s).replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'event';
const photoFileName = (event, p) => `${slug(event.name)}-${String(p.id).padStart(5, '0')}.jpg`;
const NO_NAME = 'No name'; // folder label for photos uploaded before names were required
const cleanName = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
// Folder names inside zip files: strip characters Windows/Mac don't allow in folder names.
const zipFolder = (name) => (name || NO_NAME).replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').replace(/^\.+/, '_').trim() || NO_NAME;
const queryFolder = (req) => (typeof req.query.folder === 'string' ? cleanName(req.query.folder) : null);

function sendPhoto(res, file, { download, name, cache = 'private, max-age=86400' } = {}) {
  if (!fs.existsSync(file)) return res.status(404).end();
  res.set('Cache-Control', cache);
  if (download) res.attachment(name);
  res.sendFile(file);
}

// Each guest's photos go in a folder named after them inside the zip.
function sendZip(res, event, photos, folder = null, fileName = null) {
  res.attachment(fileName || `${slug(event.name)}${folder !== null ? `-${slug(folder || NO_NAME)}` : ''}-photos.zip`);
  const zip = new ZipArchive({ store: true }); // JPEGs are already compressed
  zip.on('error', () => res.destroy());
  zip.pipe(res);
  for (const p of photos) {
    const file = storage.fullPath(p.file_key);
    if (fs.existsSync(file)) zip.file(file, { name: `${zipFolder(p.uploader_name)}/${photoFileName(event, p)}` });
  }
  zip.finalize();
}

// Simple per-IP limiter (in memory; resets on restart). Each limiter keeps its own counts.
const limiters = [];
function rateLimit(max, windowMs, message = 'Too many uploads. Please wait a minute.') {
  const hits = new Map();
  limiters.push(hits);
  return (req, res, next) => {
    const now = Date.now();
    const rec = hits.get(req.ip) || { n: 0, reset: now + windowMs };
    if (now > rec.reset) { rec.n = 0; rec.reset = now + windowMs; }
    rec.n += 1; hits.set(req.ip, rec);
    if (rec.n > max) return res.status(429).json({ error: message });
    next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const hits of limiters) for (const [k, v] of hits) if (now > v.reset) hits.delete(k);
}, 60_000).unref();

// ---------- admin ----------
app.get('/', (req, res) => res.redirect('/admin'));
app.get('/favicon.ico', (req, res) => res.status(204).end());

app.get('/admin/login', (req, res) => {
  if (auth.isAdmin(req)) return res.redirect('/admin');
  res.send(views.loginPage({ configured: Boolean(process.env.ADMIN_PASSWORD) }));
});

const loginFails = rateLimit(10, 10 * 60_000, 'Too many sign-in attempts. Try again in 10 minutes.');
app.post('/admin/login', loginFails, (req, res) => {
  if (!auth.passwordMatches(req.body.password)) {
    return res.status(401).send(views.loginPage({ error: 'Wrong password.', configured: Boolean(process.env.ADMIN_PASSWORD) }));
  }
  auth.issueSession(res);
  res.redirect('/admin');
});

app.post('/admin/logout', (req, res) => { auth.clearSession(res); res.redirect('/admin/login'); });

app.use('/admin', auth.requireAdmin); // everything below needs the admin cookie

app.get('/admin', (req, res) => res.send(views.dashboardPage({ events: q.events.all() })));

app.post('/admin/events', (req, res) => {
  const name = String(req.body.name || '').trim().slice(0, 120);
  if (!name) return res.redirect('/admin');
  const token = crypto.randomBytes(12).toString('base64url'); // unguessable guest link
  const { lastInsertRowid } = q.createEvent.run(name, token, parseClose(req.body));
  res.redirect(`/admin/events/${lastInsertRowid}`);
});

function loadEvent(req, res, next) {
  req.event = q.eventById.get(Number(req.params.id));
  if (!req.event) return res.status(404).send(views.messagePage('Not found', 'That event does not exist.'));
  next();
}

app.get('/admin/events/:id', loadEvent, async (req, res) => {
  const url = guestUrl(req, req.event);
  res.send(views.adminEventPage({
    event: req.event, photos: q.photos.all(req.event.id), guestUrl: url, bgError: req.query.bg === 'error',
    deleted: Number(req.query.deleted) || 0,
    qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 360 }),
  }));
});

app.get('/admin/events/:id/poster', loadEvent, async (req, res) => {
  const url = guestUrl(req, req.event);
  res.send(views.posterPage({ event: req.event, guestUrl: url, qrDataUrl: await QRCode.toDataURL(url, { margin: 1, width: 900 }) }));
});

// High-resolution QR image of this event's own guest link, for printing on cards, banners or invitations.
app.get('/admin/events/:id/qr.png', loadEvent, async (req, res) => {
  res.attachment(`${slug(req.event.name)}-QR.png`);
  res.type('png').send(await QRCode.toBuffer(guestUrl(req, req.event), { margin: 2, width: 1200 }));
});

app.post('/admin/events/:id/settings', loadEvent, (req, res) => {
  q.updateEvent.run(req.body.uploads_open ? 1 : 0, parseClose(req.body), req.event.id);
  res.redirect(`/admin/events/${req.event.id}`);
});

// Background image for the event's welcome page and album (admin only).
const bgUpload = multer({
  dest: UPLOAD_TMP,
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /^image\//.test(file.mimetype)),
}).single('background');

app.post('/admin/events/:id/background', loadEvent, (req, res) => {
  bgUpload(req, res, async (err) => {
    const back = `/admin/events/${req.event.id}`;
    if (err || !req.file) { removeTemp(req.file); return res.redirect(`${back}?bg=error#background`); }
    try {
      const key = await storage.saveBackground(req.file.path);
      q.setBackground.run(key, req.event.id);
      await storage.deleteBackground(req.event.background_key); // old one
      res.redirect(`${back}#background`);
    } catch {
      res.redirect(`${back}?bg=error#background`);
    } finally {
      removeTemp(req.file);
    }
  });
});

app.post('/admin/events/:id/background/remove', loadEvent, async (req, res) => {
  q.setBackground.run(null, req.event.id);
  await storage.deleteBackground(req.event.background_key);
  res.redirect(`/admin/events/${req.event.id}#background`);
});

app.post('/admin/events/:id/delete', loadEvent, async (req, res) => {
  const photos = q.photos.all(req.event.id);
  await storage.deleteBackground(req.event.background_key);
  q.deleteEvent.run(req.event.id); // photos rows go too (ON DELETE CASCADE)
  await Promise.all(photos.map((p) => storage.deletePhoto(p.file_key)));
  res.redirect('/admin');
});

function zipForRequest(req, res) {
  const folder = queryFolder(req);
  const photos = folder === null ? q.photos.all(req.event.id) : q.photosInFolder.all(req.event.id, folder);
  if (!photos.length) return res.status(404).send(views.messagePage('Nothing to download', 'There are no photos here yet.'));
  // Admin backup: dated file name, e.g. Priyas-Wedding-backup-2026-12-05.zip
  const backupName = req.query.backup && req.params.id
    ? `${slug(req.event.name)}-backup-${new Date().toISOString().slice(0, 10)}.zip` : null;
  sendZip(res, req.event, photos, folder, backupName);
}
app.get('/admin/events/:id/download.zip', loadEvent, zipForRequest);

// Admin: download or delete a hand-picked set of photos and/or folders.
app.post('/admin/events/:id/download-selected.zip', loadEvent, (req, res) => {
  const photos = selectedPhotos(req);
  if (!photos.length) return res.redirect(`/admin/events/${req.event.id}`);
  sendZip(res, req.event, photos, null, `${slug(req.event.name)}-selected-${photos.length}-photos.zip`);
});
app.post('/admin/events/:id/delete-selected', loadEvent, async (req, res) => {
  const photos = selectedPhotos(req);
  for (const p of photos) q.deletePhoto.run(p.id);
  await Promise.all(photos.map((p) => storage.deletePhoto(p.file_key)));
  res.redirect(`/admin/events/${req.event.id}?deleted=${photos.length}`);
});

function loadPhoto(req, res, next) {
  req.photo = q.photo.get(Number(req.params.pid));
  if (!req.photo) return res.status(404).end();
  next();
}
app.get('/admin/photos/:pid/thumb', loadPhoto, (req, res) => sendPhoto(res, storage.thumbPath(req.photo.file_key)));
app.get('/admin/photos/:pid/full', loadPhoto, (req, res) => sendPhoto(res, storage.fullPath(req.photo.file_key)));
app.post('/admin/photos/:pid/delete', loadPhoto, async (req, res) => {
  q.deletePhoto.run(req.photo.id);
  await storage.deletePhoto(req.photo.file_key);
  res.redirect(`/admin/events/${req.photo.event_id}`);
});

// ---------- guests (no account; the secret link is the key) ----------
// Guests get exactly these routes: view the page, list photos, view/download photos, download all, upload.
// There is no guest route that edits or deletes anything.
function loadGuestEvent(req, res, next) {
  req.event = q.eventByToken.get(String(req.params.token));
  if (!req.event) {
    if (req.accepts(['html', 'json']) === 'json') return res.status(404).json({ error: 'Event not found' });
    return res.status(404).send(views.messagePage('Album not found', 'Check that you scanned the right QR code.'));
  }
  res.set('X-Robots-Tag', 'noindex');
  next();
}

app.get('/e/:token', loadGuestEvent, (req, res) => {
  const open = uploadsOpen(req.event);
  res.send(views.guestPage({
    event: { ...req.event, uploads_open: open }, token: req.event.guest_token,
    closesAt: open && req.event.expires_at ? new Date(closeTime(req.event)).toISOString() : null, maxMb: MAX_FILE_MB,
  }));
});

app.get('/e/:token/api/photos', loadGuestEvent, (req, res) => {
  const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
  const folder = queryFolder(req);
  const rows = q.photosPage.all({ event: req.event.id, before, folder, limit: PAGE_SIZE });
  res.set('Cache-Control', 'no-store').json({
    total: q.photoCount.get({ event: req.event.id, folder }).n,
    photos: rows.map((p) => ({ id: p.id, by: p.uploader_name, w: p.width, h: p.height, at: p.created_at })),
    more: rows.length === PAGE_SIZE,
  });
});

// The background file name changes whenever the admin replaces it, so browsers can cache it for long.
app.get('/e/:token/background/:key.jpg', loadGuestEvent, (req, res) => {
  if (!req.event.background_key || req.params.key !== req.event.background_key) return res.status(404).end();
  sendPhoto(res, storage.backgroundPath(req.event.background_key), { cache: 'public, max-age=31536000, immutable' });
});

app.get('/e/:token/api/folders', loadGuestEvent, (req, res) => {
  res.set('Cache-Control', 'no-store').json({
    total: q.photoCount.get({ event: req.event.id, folder: null }).n,
    folders: q.folders.all(req.event.id).map((f) => ({ name: f.name, count: f.count, cover: f.cover })),
  });
});

app.post('/e/:token/api/photos', loadGuestEvent, rateLimit(120, 60_000), (req, res) => {
  if (!uploadsOpen(req.event)) return res.status(403).json({ error: 'Uploads for this event are closed.' });
  upload.single('photo')(req, res, async (err) => {
    if (err) { removeTemp(req.file); return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Photo is larger than ${MAX_FILE_MB} MB.` : 'Upload failed.' }); }
    if (!req.file) return res.status(400).json({ error: 'Please choose an image file.' });
    let name = cleanName(req.body.name);
    if (!name) { removeTemp(req.file); return res.status(400).json({ error: 'Please enter your name first.' }); }
    // "ravi" and "Ravi" share one folder: reuse the spelling already used in this event.
    name = q.existingFolder.get(req.event.id, name)?.uploader_name ?? name;
    try {
      const saved = await storage.savePhoto(req.file.path);
      const { lastInsertRowid } = q.addPhoto.run(req.event.id, saved.key, req.file.originalname?.slice(0, 200) ?? null,
        name, saved.width, saved.height, saved.bytes);
      res.status(201).json({ id: Number(lastInsertRowid) });
    } catch {
      res.status(415).json({ error: "That file couldn't be read as a photo." });
    } finally {
      removeTemp(req.file);
    }
  });
});

function loadGuestPhoto(req, res, next) {
  req.photo = q.photoInEvent.get(Number(req.params.pid), req.event.id); // photo must belong to THIS event
  if (!req.photo) return res.status(404).end();
  next();
}
app.get('/e/:token/p/:pid/thumb', loadGuestEvent, loadGuestPhoto, (req, res) => sendPhoto(res, storage.thumbPath(req.photo.file_key)));
app.get('/e/:token/p/:pid/full', loadGuestEvent, loadGuestPhoto, (req, res) => sendPhoto(res, storage.fullPath(req.photo.file_key)));
app.get('/e/:token/p/:pid/download', loadGuestEvent, loadGuestPhoto, (req, res) =>
  sendPhoto(res, storage.fullPath(req.photo.file_key), { download: true, name: photoFileName(req.event, req.photo) }));
app.get('/e/:token/download.zip', loadGuestEvent, zipForRequest);

// Download a hand-picked set: any photos (by id) and/or whole folders (by guest name), as one zip.
// Sent as a normal form post so the browser saves the file itself. Only photos of THIS event are included.
function selectedPhotos(req) {
  const ids = String(req.body.photos || '').split(',').map(Number).filter(Number.isInteger).slice(0, 5000);
  let folders = [];
  try { folders = JSON.parse(req.body.folders || '[]'); } catch {}
  folders = Array.isArray(folders) ? folders.slice(0, 500).map(cleanName) : [];
  const byId = new Map();
  for (const name of folders) for (const p of q.photosInFolder.all(req.event.id, name)) byId.set(p.id, p);
  for (const id of ids) { const p = q.photoInEvent.get(id, req.event.id); if (p) byId.set(p.id, p); }
  return [...byId.values()].sort((a, b) =>
    (a.uploader_name || '').localeCompare(b.uploader_name || '', undefined, { sensitivity: 'base' }) || b.id - a.id);
}
app.post('/e/:token/download-selected.zip', loadGuestEvent, (req, res) => {
  const photos = selectedPhotos(req);
  if (!photos.length) return res.status(400).send(views.messagePage('Nothing selected', 'Go back and pick some photos or folders first.'));
  sendZip(res, req.event, photos, null, `${slug(req.event.name)}-selected-${photos.length}-photos.zip`);
});

app.use((req, res) => res.status(404).send(views.messagePage('Not found', 'This page does not exist.')));

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Snapshare running on http://localhost:${PORT}  (admin: /admin)`);
    if (!process.env.ADMIN_PASSWORD) console.warn('WARNING: ADMIN_PASSWORD is not set, so nobody can sign in as admin.');
  });
}

module.exports = app;
