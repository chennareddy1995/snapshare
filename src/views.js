// HTML pages, rendered on the server. Everything user-typed goes through esc().
const { asset } = require('./assets');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function layout({ title, body, scripts = '', bodyAttrs = '' }) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#000000"><meta name="color-scheme" content="dark">
<title>${esc(title)}</title>
<link rel="stylesheet" href="${asset('style.css')}">
</head><body ${bodyAttrs}>${body}${scripts}</body></html>`;
}

// Same rule as public/guest.js: wide photos span two columns, tall ones two rows.
const shape = (w, h) => (!w || !h ? 'square' : w / h > 1.3 ? 'wide' : h / w > 1.3 ? 'tall' : 'square');

// Closing time as an ISO string for the browser to show in local time (older events stored a date only).
const closeIso = (e) => (!e.expires_at ? '' : e.expires_at.length === 10 ? `${e.expires_at}T23:59:00Z` : e.expires_at);
const tzField = '<input type="hidden" name="tz_offset" class="tz">';

function fmtDate(sqlDate) {
  if (!sqlDate) return '';
  return new Date(sqlDate.replace(' ', 'T') + 'Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

const loginPage = ({ error, configured }) => layout({
  title: 'Admin sign in',
  body: `<main class="narrow">
    <h1 class="brand">Snapshare</h1>
    <p class="muted">Admin sign in</p>
    ${configured ? '' : `<p class="alert">The admin password isn't set yet. Start the server with <code>ADMIN_PASSWORD=...</code>.</p>`}
    ${error ? `<p class="alert">${esc(error)}</p>` : ''}
    <form method="post" action="/admin/login" class="card stack">
      <label>Password<input type="password" name="password" autocomplete="current-password" required autofocus></label>
      <button class="btn primary">Sign in</button>
    </form>
  </main>`,
});

const ADMIN_JS = () => `<script src="${asset('admin.js')}" defer></script>`;

const dashboardPage = ({ events }) => layout({
  title: 'Your events',
  scripts: ADMIN_JS(),
  body: `<header class="bar"><span class="brand">Snapshare</span>
    <form method="post" action="/admin/logout"><button class="btn ghost small">Sign out</button></form></header>
  <main>
    <section class="card">
      <h2>Create an event</h2>
      <form method="post" action="/admin/events" class="row wrap">
        <label class="grow">Event name<input name="name" maxlength="120" placeholder="e.g. Priya &amp; Arjun's Wedding" required></label>
        <label>Uploads close at (optional)<input type="datetime-local" name="expires_at"></label>${tzField}
        <button class="btn primary">Create</button>
      </form>
    </section>
    <h2>Your events</h2>
    ${events.length === 0 ? '<p class="muted">No events yet. Create one above.</p>' : `<ul class="events">
      ${events.map((e) => `<li class="card"><a href="/admin/events/${e.id}">
        <strong>${esc(e.name)}</strong>
        <span class="muted">${e.photo_count} photo${e.photo_count === 1 ? '' : 's'} · created ${fmtDate(e.created_at)}${e.uploads_open ? '' : ' · uploads turned off'}${e.uploads_open && e.expires_at ? ` · uploads close <span class="local-time" data-utc="${esc(closeIso(e))}"></span>` : ''}</span>
      </a></li>`).join('')}
    </ul>`}
  </main>`,
});

// Group photos into one folder per guest name, folders A to Z, unnamed last.
function byFolder(photos) {
  const map = new Map();
  for (const p of photos) {
    const key = p.uploader_name || '';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(p);
  }
  return [...map].map(([name, list]) => ({ name, photos: list }))
    .sort((a, b) => (a.name === '') - (b.name === '') || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

const bgUrl = (event) => (event.background_key ? `/e/${event.guest_token}/background/${event.background_key}.jpg` : null);

const adminEventPage = ({ event, photos, guestUrl, qrDataUrl, bgError, deleted, folders = byFolder(photos) }) => layout({
  title: event.name,
  scripts: ADMIN_JS(),
  body: `<header class="bar"><a href="/admin" class="brand">← Snapshare</a></header>
  <main>
    <h1>${esc(event.name)}</h1>
    <section class="card share">
      <img src="${qrDataUrl}" alt="QR code for guests" class="qr">
      <div class="stack">
        <p><strong>Guest link</strong> (anyone with this link or the QR code can add and download photos)</p>
        <input readonly value="${esc(guestUrl)}" onclick="this.select()">
        <div class="row wrap">
          <a class="btn primary" href="/admin/events/${event.id}/poster" target="_blank">Print QR poster</a>
          <a class="btn" href="/admin/events/${event.id}/qr.png" download>Download QR image</a>
          <a class="btn" href="${esc(guestUrl)}" target="_blank">Open guest page</a>
          <a class="btn" href="/admin/events/${event.id}/download.zip">Download all (${photos.length})</a>
        </div>
        <form method="post" action="/admin/events/${event.id}/settings" class="row wrap">
          <label class="check"><input type="checkbox" name="uploads_open" ${event.uploads_open ? 'checked' : ''}> Guests can upload</label>
          <label>Uploads close at<input type="datetime-local" name="expires_at" data-utc="${esc(closeIso(event))}"></label>${tzField}
          <button class="btn small">Save</button>
        </form>
      </div>
    </section>

    <section class="card bg-admin" id="background">
      <div class="bg-preview" ${bgUrl(event) ? `style="background-image:url('${bgUrl(event)}')"` : ''}>
        <div class="bg-preview-text"><span class="kicker">Shared album</span><strong>${esc(event.name)}</strong></div>
      </div>
      <div class="stack">
        <p><strong>Background image</strong><br><span class="muted">Shown full-screen on the guest welcome page, and with a dark tint behind the album. Most guests use phones, so an upright (portrait) photo works best.</span></p>
        ${bgError ? `<p class="alert">That file couldn't be used as a background. Please choose a JPG or PNG photo under 25 MB.</p>` : ''}
        <form method="post" action="/admin/events/${event.id}/background" enctype="multipart/form-data" class="row wrap">
          <label class="btn">${event.background_key ? 'Choose a new image' : 'Choose image'}<input type="file" name="background" accept="image/*" hidden required onchange="this.form.submit()"></label>
        </form>
        ${event.background_key ? `<form method="post" action="/admin/events/${event.id}/background/remove"><button class="btn danger small">Remove background</button></form>` : ''}
      </div>
    </section>

    <div class="row between photos-head">
      <h2>Photos <span class="muted">(${photos.length}) in ${folders.length} folder${folders.length === 1 ? '' : 's'}</span></h2>
      ${photos.length ? `<div class="row tools">
        <button class="btn small select-toggle" type="button">Select</button>
        <a class="btn small primary backup-dl" href="/admin/events/${event.id}/download.zip?backup=1" title="Every photo, in one folder per guest">Download all</a>
      </div>` : ''}
    </div>
    ${deleted ? `<p class="notice">Deleted ${deleted} photo${deleted === 1 ? '' : 's'}.</p>` : ''}
    ${photos.length === 0 ? '<p class="muted">No photos yet.</p>' : folders.map((f) => `<section class="folder-section" data-folder="${esc(f.name)}">
      <div class="row between">
        <h3><button type="button" class="folder-pick" aria-label="Select folder ${esc(f.name || 'No name')}"><span class="tick"></span></button>📁 ${esc(f.name || 'No name')} <span class="muted">(${f.photos.length})</span></h3>
        <a class="btn small folder-dl" href="/admin/events/${event.id}/download.zip?folder=${encodeURIComponent(f.name)}">Download folder</a></div>
      <div class="grid">
      ${f.photos.map((p) => `<figure class="tile ${shape(p.width, p.height)}" data-photo="${p.id}">
        <a href="/admin/photos/${p.id}/full" target="_blank"><img loading="lazy" src="/admin/photos/${p.id}/thumb" alt=""></a>
        <span class="tick"></span>
        <form method="post" action="/admin/photos/${p.id}/delete" onsubmit="return confirm('Delete this photo for everyone?')">
          <button class="btn danger small" title="Delete photo">Delete</button>
        </form>
      </figure>`).join('')}
      </div></section>`).join('')}

    <div id="select-bar" class="select-bar" hidden>
      <button class="btn small ghost" id="sel-all" type="button">Select all</button>
      <span id="sel-count">Tap photos or folders</span>
      <button class="btn small" id="sel-download" type="button" disabled>Download</button>
      <button class="btn small danger" id="sel-delete" type="button" disabled>Delete</button>
    </div>
    <form id="sel-form" method="post" data-base="/admin/events/${event.id}" hidden><input type="hidden" name="photos"></form>

    <details class="card danger-zone"><summary>Delete this event</summary>
      <p>This permanently deletes the event and all ${photos.length} photos. The QR code will stop working.</p>
      <form method="post" action="/admin/events/${event.id}/delete" onsubmit="return confirm('Delete the whole event and all photos? This cannot be undone.')">
        <button class="btn danger">Delete event</button>
      </form>
    </details>
  </main>`,
});

const posterPage = ({ event, qrDataUrl, guestUrl }) => layout({
  title: `QR poster · ${event.name}`,
  body: `<main class="poster">
    <p class="kicker">Share your photos</p>
    <h1>${esc(event.name)}</h1>
    <img src="${qrDataUrl}" alt="QR code">
    <ol><li>Open your phone camera</li><li>Point it at this code</li><li>Add your photos and see everyone else's</li></ol>
    <p class="muted small">${esc(guestUrl)}</p>
    <button class="btn primary no-print" onclick="print()">Print</button>
  </main>`,
});

// Guest page has two screens: a welcome page over the event's background image (name step),
// then the album, where the same background sits behind a dark tint.
const guestPage = ({ event, token, closesAt }) => layout({
  title: event.name,
  bodyAttrs: `class="guest${event.background_key ? ' has-bg' : ''}"${event.background_key ? ` style="--bg-image:url('${bgUrl(event)}')"` : ''}`,
  body: `<div class="backdrop" aria-hidden="true"></div>

  <section id="welcome" class="welcome" hidden>
    <div class="welcome-inner">
      <h1>${esc(event.name)}</h1>
      ${event.uploads_open ? `<p class="lead">Every snap is a little piece of today. Add yours, and let's stitch our memories together.</p>
      ${closesAt ? `<p class="closes">Uploads close <span class="local-time" data-utc="${esc(closesAt)}"></span></p>` : ''}
      <form id="join" class="join">
        <label for="who">Your name <span class="small">(your photos go in a folder with this name)</span></label>
        <input id="who" maxlength="60" placeholder="e.g. Ravi" autocomplete="name" required>
        <button class="btn primary big">Join the album</button>
      </form>` : `<p class="lead">Uploads are closed, but you can still view and download every photo.</p>
      <button id="view-only" class="btn primary big">View photos</button>`}
    </div>
  </section>

  <div id="album" hidden>
  <header class="hero">
    <h1>${esc(event.name)}</h1>
  </header>
  <main id="app" data-token="${esc(token)}" data-open="${event.uploads_open ? 1 : 0}">
    ${event.uploads_open ? `<section class="card upload">
      <p class="as">Uploading as <strong id="as-name"></strong> · <a href="#" id="change-name">change</a></p>
      ${closesAt ? `<p class="closes">Uploads close <span class="local-time" data-utc="${esc(closesAt)}"></span></p>` : ''}
      <div class="row">
        <label class="btn primary big grow">📷 Take photo<input id="camera" type="file" accept="image/*" capture="environment" hidden></label>
        <label class="btn big grow">🖼️ Choose photos<input id="picker" type="file" accept="image/*" multiple hidden></label>
      </div>
      <div id="progress" class="progress" hidden><div></div><span></span></div>
    </section>` : `<p class="alert">Uploads for this event are closed. You can still view and download photos.</p>`}

    <section id="folders-view">
      <div class="row between"><h2>Folders <span id="count" class="muted"></span></h2>
        <div class="row tools">
          <button class="btn small select-toggle" type="button">Select</button>
          <a class="btn small" href="/e/${esc(token)}/download.zip" id="zip">Download all</a>
        </div></div>
      <div id="folders" class="folders"></div>
      <p id="empty" class="muted" hidden>No photos yet. Be the first!</p>
    </section>

    <section id="folder-view" hidden>
      <div class="row between">
        <h2><a href="#" class="crumb">Folders</a> <span class="muted">/</span> <span id="folder-title"></span> <span id="folder-count" class="muted"></span></h2>
        <div class="row tools">
          <button class="btn small select-toggle" type="button">Select</button>
          <a class="btn small" id="folder-zip" href="#">Download folder</a>
        </div>
      </div>
      <div id="grid" class="grid"></div>
      <button id="more" class="btn" hidden>Load more</button>
    </section>
  </main>
  </div>
  <div id="select-bar" class="select-bar" hidden>
    <button class="btn small ghost" id="sel-all" type="button">Select all</button>
    <span id="sel-count">0 selected</span>
    <button class="btn small" id="sel-save" type="button" hidden>Save to Photos</button>
    <button class="btn small primary" id="sel-download" type="button" disabled>Download</button>
  </div>
  <form id="sel-form" method="post" action="/e/${esc(token)}/download-selected.zip" hidden>
    <input type="hidden" name="photos"><input type="hidden" name="folders">
  </form>
  <dialog id="viewer">
    <img id="viewer-img" alt="">
    <span id="viewer-by"></span>
    <div class="viewer-bar">
      <button class="btn ghost" id="prev" aria-label="Previous">‹</button>
      <button class="btn primary" id="save">⬇ Save to device</button>
      <button class="btn ghost" id="close" aria-label="Close">✕</button>
      <button class="btn ghost" id="next" aria-label="Next">›</button>
    </div>
  </dialog>`,
  scripts: `<script src="${asset('guest.js')}" defer></script>`,
});

const messagePage = (title, text) => layout({
  title, body: `<main class="narrow"><h1>${esc(title)}</h1><p class="muted">${esc(text)}</p></main>`,
});

module.exports = { loginPage, dashboardPage, adminEventPage, posterPage, guestPage, messagePage };
