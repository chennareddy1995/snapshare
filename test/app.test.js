// End-to-end checks of the rules: guests can upload/view/download but never delete; admin can do everything.
// Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'snapshare-test-'));
process.env.ADMIN_PASSWORD = 'test-pass';
const sharp = require('sharp');
const app = require('../src/server');

let server, base, cookie, eventId, token;

before(async () => {
  server = app.listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => { server.close(); fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true }); });

const jpeg = () => sharp({ create: { width: 1200, height: 800, channels: 3, background: '#c2410c' } }).jpeg().toBuffer();
const form = (obj) => new URLSearchParams(obj);
async function uploadAs(tok, buf, name = 'Asha', type = 'image/jpeg') {
  const fd = new FormData();
  fd.append('name', name);
  fd.append('photo', new Blob([buf], { type }), 'pic.jpg');
  return fetch(`${base}/e/${tok}/api/photos`, { method: 'POST', body: fd });
}

test('admin pages need sign-in', async () => {
  const r = await fetch(`${base}/admin`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /\/admin\/login/);
  const bad = await fetch(`${base}/admin/login`, { method: 'POST', body: form({ password: 'nope' }), redirect: 'manual' });
  assert.equal(bad.status, 401);
});

test('admin signs in and creates an event', async () => {
  const r = await fetch(`${base}/admin/login`, { method: 'POST', body: form({ password: 'test-pass' }), redirect: 'manual' });
  assert.equal(r.status, 302);
  cookie = r.headers.get('set-cookie').split(';')[0];
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Test Wedding' }), redirect: 'manual' });
  eventId = c.headers.get('location').split('/').pop();
  const page = await (await fetch(`${base}/admin/events/${eventId}`, { headers: { cookie } })).text();
  token = page.match(/\/e\/([\w-]+)/)[1];
  assert.ok(token.length >= 16);
  assert.match(page, /data:image\/png;base64/); // QR code present
});

test('guest uploads, lists, views and downloads photos', async () => {
  const up = await uploadAs(token, await jpeg());
  assert.equal(up.status, 201);
  const { id } = await up.json();
  const list = await (await fetch(`${base}/e/${token}/api/photos`)).json();
  assert.equal(list.total, 1);
  assert.equal(list.photos[0].by, 'Asha');
  const thumb = await fetch(`${base}/e/${token}/p/${id}/thumb`);
  assert.equal(thumb.status, 200);
  const dl = await fetch(`${base}/e/${token}/p/${id}/download`);
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-disposition'), /attachment; filename="?Test-Wedding-00001\.jpg/);
  const zip = await fetch(`${base}/e/${token}/download.zip`);
  assert.equal(zip.status, 200);
  const bytes = Buffer.from(await zip.arrayBuffer());
  assert.equal(bytes.subarray(0, 2).toString(), 'PK');
});

test('non-images and wrong tokens are rejected', async () => {
  assert.equal((await uploadAs(token, Buffer.from('hello'), 'x', 'text/plain')).status, 400);
  assert.equal((await uploadAs(token, Buffer.from('not really a jpeg'))).status, 415);
  assert.equal((await fetch(`${base}/e/wrong-token`)).status, 404);
  assert.equal((await uploadAs('wrong-token', await jpeg())).status, 404);
});

test('guests cannot delete or change anything', async () => {
  const photoId = (await (await fetch(`${base}/e/${token}/api/photos`)).json()).photos[0].id;
  for (const [method, url] of [
    ['POST', `/admin/photos/${photoId}/delete`],
    ['POST', `/admin/events/${eventId}/delete`],
    ['POST', `/admin/events/${eventId}/settings`],
    ['DELETE', `/e/${token}/p/${photoId}/full`],
    ['DELETE', `/e/${token}/api/photos`],
  ]) {
    const r = await fetch(base + url, { method, redirect: 'manual' });
    assert.ok([401, 404].includes(r.status), `${method} ${url} returned ${r.status}`);
  }
  assert.equal((await (await fetch(`${base}/e/${token}/api/photos`)).json()).total, 1);
});

test('a photo cannot be read through another event\'s link', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Other' }), redirect: 'manual' });
  const otherId = c.headers.get('location').split('/').pop();
  const page = await (await fetch(`${base}/admin/events/${otherId}`, { headers: { cookie } })).text();
  const otherToken = page.match(/\/e\/([\w-]+)/)[1];
  const photoId = (await (await fetch(`${base}/e/${token}/api/photos`)).json()).photos[0].id;
  assert.equal((await fetch(`${base}/e/${otherToken}/p/${photoId}/full`)).status, 404);
});

test('admin can close uploads, and guests then cannot upload', async () => {
  await fetch(`${base}/admin/events/${eventId}/settings`, { method: 'POST', headers: { cookie }, body: form({}), redirect: 'manual' });
  assert.equal((await uploadAs(token, await jpeg())).status, 403);
  await fetch(`${base}/admin/events/${eventId}/settings`, { method: 'POST', headers: { cookie }, body: form({ expires_at: '2020-01-01', uploads_open: 'on' }), redirect: 'manual' });
  assert.equal((await uploadAs(token, await jpeg())).status, 403, 'past close date blocks uploads');
});

test('admin deletes a photo and it is gone from disk', async () => {
  const photoId = (await (await fetch(`${base}/e/${token}/api/photos`)).json()).photos[0].id;
  const r = await fetch(`${base}/admin/photos/${photoId}/delete`, { method: 'POST', headers: { cookie }, redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal((await (await fetch(`${base}/e/${token}/api/photos`)).json()).total, 0);
  const left = fs.readdirSync(path.join(process.env.DATA_DIR, 'photos'));
  assert.equal(left.length, 0);
});

test('guest uploads do not count against admin sign-in attempts', async () => {
  const r = await fetch(`${base}/admin/login`, { method: 'POST', body: form({ password: 'test-pass' }), redirect: 'manual' });
  assert.equal(r.status, 302);
});

test('each guest gets a folder named after them', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Folders' }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const page = await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text();
  const tok = page.match(/\/e\/([\w-]+)/)[1];

  assert.equal((await uploadAs(tok, await jpeg(), '   ')).status, 400, 'a name is required');
  for (const n of ['Ravi', 'ravi ', 'Meera']) assert.equal((await uploadAs(tok, await jpeg(), n)).status, 201);

  const { total, folders } = await (await fetch(`${base}/e/${tok}/api/folders`)).json();
  assert.equal(total, 3);
  assert.deepEqual(folders.map((f) => [f.name, f.count]), [['Meera', 1], ['Ravi', 2]], '"ravi" joins the existing "Ravi" folder');

  const ravi = await (await fetch(`${base}/e/${tok}/api/photos?folder=ravi`)).json();
  assert.equal(ravi.total, 2);
  assert.ok(ravi.photos.every((p) => p.by === 'Ravi'));

  const zipAll = Buffer.from(await (await fetch(`${base}/e/${tok}/download.zip`)).arrayBuffer()).toString('latin1');
  assert.ok(zipAll.includes('Ravi/Folders-') && zipAll.includes('Meera/Folders-'), 'zip has one folder per guest');
  const zipOne = await fetch(`${base}/e/${tok}/download.zip?folder=Meera`);
  assert.match(zipOne.headers.get('content-disposition'), /Folders-Meera-photos\.zip/);
  assert.ok(!Buffer.from(await zipOne.arrayBuffer()).toString('latin1').includes('Ravi/'));

  const admin = await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text();
  assert.ok(admin.indexOf('Meera') < admin.indexOf('Ravi') && admin.includes('Download folder'));
});

test('admin sets a background image per event; guests can see it but not change it', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Backdrop' }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const upload = (headers = {}) => {
    const fd = new FormData();
    return jpeg().then((buf) => {
      fd.append('background', new Blob([buf], { type: 'image/jpeg' }), 'bg.jpg');
      return fetch(`${base}/admin/events/${id}/background`, { method: 'POST', headers, body: fd, redirect: 'manual' });
    });
  };
  assert.equal((await upload()).status, 401, 'guests cannot set a background');
  assert.equal((await upload({ cookie })).status, 302);

  const page = await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text();
  const [bgPath] = page.match(/\/e\/[\w-]+\/background\/[0-9a-f]+\.jpg/);
  const tok = bgPath.split('/')[2];
  const guest = await (await fetch(`${base}/e/${tok}`)).text();
  assert.ok(guest.includes(`--bg-image:url('${bgPath}')`), 'guest page uses the background');
  const img = await fetch(base + bgPath);
  assert.equal(img.status, 200);
  assert.equal(img.headers.get('content-type'), 'image/jpeg');
  assert.equal((await fetch(`${base}/e/${tok}/background/deadbeef.jpg`)).status, 404);

  await upload({ cookie }); // replace: old file is removed
  assert.equal((await fetch(base + bgPath)).status, 404);
  const bgFiles = () => fs.readdirSync(path.join(process.env.DATA_DIR, 'photos')).filter((f) => f.startsWith('bg_'));
  assert.equal(bgFiles().length, 1);

  await fetch(`${base}/admin/events/${id}/background/remove`, { method: 'POST', headers: { cookie }, redirect: 'manual' });
  assert.equal(bgFiles().length, 0);
  assert.ok(!(await (await fetch(`${base}/e/${tok}`)).text()).includes('--bg-image'));
});

test('every event has its own QR code that opens its own album', async () => {
  const ids = [];
  for (const n of ['QR One', 'QR Two']) {
    const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: n }), redirect: 'manual' });
    ids.push(c.headers.get('location').split('/').pop());
  }
  const pngs = [];
  for (const id of ids) {
    const r = await fetch(`${base}/admin/events/${id}/qr.png`, { headers: { cookie } });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'image/png');
    pngs.push(Buffer.from(await r.arrayBuffer()).toString('base64'));
  }
  assert.notEqual(pngs[0], pngs[1]);
  assert.equal((await fetch(`${base}/admin/events/${ids[0]}/qr.png`, { redirect: 'manual' })).status, 302, 'admin only');
});

test('guests can download a hand-picked mix of photos and folders as one zip', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Pick' }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const tok = (await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text()).match(/\/e\/([\w-]+)/)[1];
  const ids = {};
  for (const n of ['Asha', 'Asha', 'Ravi', 'Ravi', 'Dev']) {
    const r = await uploadAs(tok, await jpeg(), n);
    (ids[n] ||= []).push((await r.json()).id);
  }
  const pick = (body) => fetch(`${base}/e/${tok}/download-selected.zip`, { method: 'POST', body: form(body) });
  const names = async (r) => [...Buffer.from(await r.arrayBuffer()).toString('latin1').matchAll(/(\w+)\/Pick-(\d+)\.jpg/g)].map((m) => `${m[1]}/${Number(m[2])}`);

  // whole Asha folder + one of Ravi's photos
  const r = await pick({ folders: JSON.stringify(['asha']), photos: String(ids.Ravi[0]) });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /Pick-selected-3-photos\.zip/);
  const got = [...new Set(await names(r))].sort();
  assert.deepEqual(got, [`Asha/${ids.Asha[0]}`, `Asha/${ids.Asha[1]}`, `Ravi/${ids.Ravi[0]}`].sort());

  // photos from another event are ignored; empty selection is refused
  const other = await pick({ photos: '1,2,3' });
  assert.equal(other.status, 400);
  assert.equal((await pick({})).status, 400);
});

test('admin sets a closing date and time; uploads stop at that moment', async () => {
  const pad = (n) => String(n).padStart(2, '0');
  const local = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  const IST = -330; // what an Indian browser's getTimezoneOffset() returns
  const asIst = (ms) => local(new Date(ms + 330 * 60_000));

  const later = Date.now() + 2 * 3600_000;
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie },
    body: form({ name: 'Timed', expires_at: asIst(later), tz_offset: String(IST) }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const tok = (await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text()).match(/\/e\/([\w-]+)/)[1];

  const guest = await (await fetch(`${base}/e/${tok}`)).text();
  const shown = Date.parse(guest.match(/class="local-time" data-utc="([^"]+)"/)[1]);
  assert.ok(Math.abs(shown - later) < 60_000, 'stored as the right moment in UTC');
  assert.equal((await uploadAs(tok, await jpeg())).status, 201, 'open before the closing time');

  const earlier = Date.now() - 60_000;
  await fetch(`${base}/admin/events/${id}/settings`, { method: 'POST', headers: { cookie },
    body: form({ uploads_open: 'on', expires_at: asIst(earlier), tz_offset: String(IST) }), redirect: 'manual' });
  assert.equal((await uploadAs(tok, await jpeg())).status, 403, 'closed after the closing time');
  assert.ok(!(await (await fetch(`${base}/e/${tok}`)).text()).includes('id="camera"'), 'guest page hides upload buttons');
});

test('uploaded files are not left behind in the temporary folder', async () => {
  const dir = path.join(os.tmpdir(), 'snapshare-uploads');
  const leftovers = fs.readdirSync(dir);
  assert.equal(leftovers.length, 0, `temp files left: ${leftovers}`);
});

test('admin downloads or deletes a picked set; guests cannot use these', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Bulk' }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const tok = (await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text()).match(/\/e\/([\w-]+)/)[1];
  const ids = [];
  for (const n of ['Asha', 'Asha', 'Ravi']) ids.push((await (await uploadAs(tok, await jpeg(), n)).json()).id);

  const post = (action, body, headers = { cookie }) =>
    fetch(`${base}/admin/events/${id}/${action}`, { method: 'POST', headers, body: form(body), redirect: 'manual' });

  assert.equal((await post('delete-selected', { photos: ids.join(',') }, {})).status, 401, 'no admin cookie → refused');
  assert.equal((await (await fetch(`${base}/e/${tok}/api/photos`)).json()).total, 3, 'nothing deleted by a guest');

  const zip = await post('download-selected.zip', { photos: `${ids[0]},${ids[2]}` });
  assert.equal(zip.status, 200);
  assert.match(zip.headers.get('content-disposition'), /Bulk-selected-2-photos\.zip/);

  const del = await post('delete-selected', { photos: `${ids[0]},${ids[1]}` });
  assert.match(del.headers.get('location'), /deleted=2/);
  const left = await (await fetch(`${base}/e/${tok}/api/photos`)).json();
  assert.deepEqual(left.photos.map((p) => p.id), [ids[2]]);
});

test('admin "Download all" backup: every photo, in one folder per guest, with a dated name', async () => {
  const c = await fetch(`${base}/admin/events`, { method: 'POST', headers: { cookie }, body: form({ name: 'Backup' }), redirect: 'manual' });
  const id = c.headers.get('location').split('/').pop();
  const page = await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text();
  const tok = page.match(/\/e\/([\w-]+)/)[1];
  for (const n of ['Asha', 'Ravi', 'Ravi']) await uploadAs(tok, await jpeg(), n);
  const after = await (await fetch(`${base}/admin/events/${id}`, { headers: { cookie } })).text();
  assert.ok(after.includes(`/admin/events/${id}/download.zip?backup=1`), 'button is on the page');

  const r = await fetch(`${base}/admin/events/${id}/download.zip?backup=1`, { headers: { cookie } });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /Backup-backup-\d{4}-\d{2}-\d{2}\.zip/);
  const body = Buffer.from(await r.arrayBuffer()).toString('latin1');
  assert.equal((body.match(/Asha\/Backup-\d+\.jpg/g) || []).length / 2, 1); // each name appears in the local + central header
  assert.equal((body.match(/Ravi\/Backup-\d+\.jpg/g) || []).length / 2, 2);
  assert.equal((await fetch(`${base}/admin/events/${id}/download.zip?backup=1`, { redirect: 'manual' })).status, 302, 'admin only');
});
