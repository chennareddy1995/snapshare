// Guest page: upload photos into your own folder, browse everyone's folders, save photos to the device.
(() => {
  const app = document.getElementById('app');
  const token = app.dataset.token;
  const base = `/e/${encodeURIComponent(token)}`;
  const $ = (id) => document.getElementById(id);
  const grid = $('grid');
  const ALL = null; // "All photos" pseudo-folder

  let folder = ALL;   // folder currently open (string), ALL, or undefined when the folder list is showing
  let photos = [];    // photos in the open folder, newest first
  let current = -1;   // index open in the viewer

  // Wide photos become rounded rectangles across two columns, tall ones span two rows, the rest are rounded squares.
  const shape = (w, h) => (!w || !h ? 'square' : w / h > 1.3 ? 'wide' : h / w > 1.3 ? 'tall' : 'square');
  const label = (name) => name || 'No name';
  const folderQuery = (f) => (f === ALL ? '' : `folder=${encodeURIComponent(f)}`);

  // ---------- folder list ----------
  function folderCard({ name, count, cover, all }) {
    const a = document.createElement('a');
    a.className = 'folder-card';
    a.href = all ? '#all' : `#folder=${encodeURIComponent(name)}`;
    const img = document.createElement('div');
    img.className = 'cover';
    if (cover) img.style.backgroundImage = `url("${base}/p/${cover}/thumb")`;
    const title = document.createElement('strong');
    title.textContent = all ? 'All photos' : label(name);
    const sub = document.createElement('span');
    sub.className = 'muted small';
    sub.textContent = `${count} photo${count === 1 ? '' : 's'}`;
    a.append(img, title, sub);
    if (!all) {
      a.dataset.folder = name;
      const tick = document.createElement('span');
      tick.className = 'tick';
      a.append(tick);
      a.classList.toggle('picked', picked.folders.has(name));
      a.addEventListener('click', (e) => { if (selecting) { e.preventDefault(); toggle('folders', name, a); } });
    } else {
      a.classList.add('all-card');
    }
    return a;
  }

  async function loadFolders() {
    const r = await fetch(`${base}/api/folders`);
    if (!r.ok) return;
    const { total, folders } = await r.json();
    $('count').textContent = total ? `(${folders.length})` : '';
    $('empty').hidden = total > 0;
    $('zip').hidden = total === 0;
    const cards = folders.map(folderCard);
    if (folders.length > 1) cards.unshift(folderCard({ all: true, count: total, cover: Math.max(...folders.map((f) => f.cover)) }));
    $('folders').replaceChildren(...cards);
  }

  // ---------- photos in one folder ----------
  function tile(p) {
    const btn = document.createElement('button');
    btn.className = `tile ${shape(p.w, p.h)}`;
    btn.type = 'button';
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = `Photo by ${label(p.by)}`;
    img.src = `${base}/p/${p.id}/thumb`;
    btn.append(img);
    if (folder === ALL) {
      const cap = document.createElement('span');
      cap.className = 'cap';
      cap.textContent = label(p.by);
      btn.append(cap);
    }
    const tick = document.createElement('span');
    tick.className = 'tick';
    btn.append(tick);
    btn.classList.toggle('picked', picked.photos.has(p.id));
    btn.addEventListener('click', () => {
      if (selecting) toggle('photos', p.id, btn);
      else openViewer(photos.findIndex((x) => x.id === p.id));
    });
    return btn;
  }

  async function loadPhotos({ older = false } = {}) {
    if (folder === undefined) return;
    const before = older && photos.length ? photos[photos.length - 1].id : '';
    const q = [folderQuery(folder), `before=${before}`].filter(Boolean).join('&');
    const r = await fetch(`${base}/api/photos?${q}`);
    if (!r.ok) return;
    const data = await r.json();
    $('folder-count').textContent = `(${data.total})`;
    if (older) {
      photos.push(...data.photos);
      grid.append(...data.photos.map(tile));
      $('more').hidden = !data.more;
    } else if (!photos.length) {
      photos = data.photos;
      grid.replaceChildren(...photos.map(tile));
      $('more').hidden = !data.more;
    } else {
      const fresh = data.photos.filter((p) => p.id > photos[0].id);
      photos.unshift(...fresh);
      grid.prepend(...fresh.map(tile));
    }
  }
  $('more').addEventListener('click', () => loadPhotos({ older: true }));

  // ---------- which view is showing (kept in the address so Back works) ----------
  function route() {
    const h = location.hash;
    if (h === '#all') folder = ALL;
    else if (h.startsWith('#folder=')) folder = decodeURIComponent(h.slice(8));
    else folder = undefined;
    const inFolder = folder !== undefined;
    setSelecting(false);
    $('folders-view').hidden = inFolder;
    $('folder-view').hidden = !inFolder;
    if (inFolder) {
      $('folder-title').textContent = folder === ALL ? 'All photos' : label(folder);
      $('folder-count').textContent = '';
      $('folder-zip').href = `${base}/download.zip${folder === ALL ? '' : `?${folderQuery(folder)}`}`;
      $('folder-zip').textContent = folder === ALL ? 'Download all' : 'Download folder';
      photos = [];
      grid.replaceChildren();
      loadPhotos();
    } else {
      loadFolders();
    }
  }
  window.addEventListener('hashchange', () => { if ($('album').hidden) return; route(); $('folders-view').parentElement.scrollIntoView({ block: 'start' }); });
  document.querySelector('.crumb').addEventListener('click', (e) => { e.preventDefault(); location.hash = ''; });

  const viewer = $('viewer');
  const refresh = () => (folder === undefined ? loadFolders() : loadPhotos());
  setInterval(() => { if (!document.hidden && !viewer.open) refresh(); }, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  // ---------- select several photos or folders, then download them together ----------
  let selecting = false;
  const picked = { photos: new Set(), folders: new Set() };
  const isPhone = matchMedia('(pointer: coarse)').matches;
  const SHARE_MAX = 20; // the phone share sheet handles a handful of photos well; more goes in a zip

  function setSelecting(on) {
    selecting = on;
    picked.photos.clear(); picked.folders.clear();
    document.body.classList.toggle('selecting', on);
    document.querySelectorAll('.picked').forEach((el) => el.classList.remove('picked'));
    document.querySelectorAll('.select-toggle').forEach((b) => { b.textContent = on ? 'Cancel' : 'Select'; });
    $('select-bar').hidden = !on;
    updateBar();
  }
  document.querySelectorAll('.select-toggle').forEach((b) => b.addEventListener('click', () => setSelecting(!selecting)));

  function toggle(kind, key, el) {
    const set = picked[kind];
    if (set.has(key)) set.delete(key); else set.add(key);
    el.classList.toggle('picked', set.has(key));
    updateBar();
  }

  function updateBar() {
    const nf = picked.folders.size, np = picked.photos.size;
    const parts = [];
    if (nf) parts.push(`${nf} folder${nf === 1 ? '' : 's'}`);
    if (np) parts.push(`${np} photo${np === 1 ? '' : 's'}`);
    $('sel-count').textContent = parts.length ? `${parts.join(' and ')} selected` : 'Tap to select';
    $('sel-download').disabled = !(nf || np);
    $('sel-save').hidden = !(isPhone && navigator.canShare && !nf && np > 0 && np <= SHARE_MAX);
    const inFolders = folder === undefined;
    const total = inFolders ? document.querySelectorAll('.folder-card[data-folder]').length : photos.length;
    $('sel-all').textContent = (inFolders ? nf : np) === total && total ? 'Clear' : 'Select all';
  }

  $('sel-all').addEventListener('click', () => {
    const inFolders = folder === undefined;
    const els = inFolders ? [...document.querySelectorAll('.folder-card[data-folder]')] : [...grid.querySelectorAll('.tile')];
    const kind = inFolders ? 'folders' : 'photos';
    const keys = inFolders ? els.map((el) => el.dataset.folder) : photos.map((p) => p.id);
    const clear = picked[kind].size === keys.length;
    picked[kind].clear();
    if (!clear) keys.forEach((k) => picked[kind].add(k));
    els.forEach((el, i) => el.classList.toggle('picked', !clear && picked[kind].has(keys[i])));
    updateBar();
  });

  // One zip for everything picked (a single photo downloads as itself).
  $('sel-download').addEventListener('click', () => {
    if (picked.folders.size === 0 && picked.photos.size === 1) {
      const [id] = picked.photos;
      downloadUrl(`${base}/p/${id}/download`);
    } else {
      const f = $('sel-form');
      f.photos.value = [...picked.photos].join(',');
      f.folders.value = JSON.stringify([...picked.folders]);
      f.submit();
    }
    setTimeout(() => setSelecting(false), 300);
  });

  // On phones: the share sheet's "Save N Images" puts photos straight into the phone's gallery.
  $('sel-save').addEventListener('click', async () => {
    const btn = $('sel-save');
    btn.disabled = true; btn.textContent = 'Preparing…';
    try {
      const files = await Promise.all([...picked.photos].map(async (id) => {
        const blob = await (await fetch(`${base}/p/${id}/download`)).blob();
        return new File([blob], `photo-${id}.jpg`, { type: 'image/jpeg' });
      }));
      if (navigator.canShare({ files })) await navigator.share({ files });
      else $('sel-download').click();
      setSelecting(false);
    } catch (e) {
      if (e.name !== 'AbortError') $('sel-download').click();
    } finally {
      btn.disabled = false; btn.textContent = 'Save to Photos';
    }
  });

  function downloadUrl(url) {
    const a = document.createElement('a');
    a.href = url; a.download = ''; document.body.append(a); a.click(); a.remove();
  }

  // ---------- welcome page ("log in" with a name) ----------
  // The name is remembered on this phone; joining is remembered per event, so returning guests go straight in.
  const NAME_KEY = 'snapshare-name';
  const JOINED_KEY = `snapshare-joined-${token}`;
  const uploadsOpen = app.dataset.open === '1';
  const myName = () => localStorage.getItem(NAME_KEY) || '';

  function showAlbum() {
    $('welcome').hidden = true;
    $('album').hidden = false;
    document.body.classList.add('joined'); // adds the dark hue over the background
    if ($('as-name')) $('as-name').textContent = myName();
    route();
  }
  function showWelcome() {
    $('album').hidden = true;
    $('welcome').hidden = false;
    document.body.classList.remove('joined');
    const who = $('who');
    if (who) { who.value = myName(); who.focus(); }
  }

  $('join')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('who').value.replace(/\s+/g, ' ').trim();
    if (!name) return $('who').focus();
    localStorage.setItem(NAME_KEY, name);
    localStorage.setItem(JOINED_KEY, '1');
    showAlbum();
  });
  $('view-only')?.addEventListener('click', () => { localStorage.setItem(JOINED_KEY, '1'); showAlbum(); });
  $('change-name')?.addEventListener('click', (e) => { e.preventDefault(); showWelcome(); });

  // ---------- upload ----------
  // Shrink big phone photos before sending: faster on mobile data. Falls back to the original file.
  async function shrink(file, max = 3000) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.type === 'image/jpeg' && file.size < 6e6) return file;
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
      return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
    } catch { return file; }
  }

  function sendOne(file, name, onProgress) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('name', name);
      form.append('photo', file);
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${base}/api/photos`);
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
      xhr.onload = () => {
        if (xhr.status === 201) return resolve();
        let msg = 'Upload failed.';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch {}
        reject(new Error(msg));
      };
      xhr.onerror = () => reject(new Error('Network problem. Check your connection.'));
      xhr.send(form);
    });
  }

  async function uploadFiles(files) {
    files = [...files].filter((f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name));
    const name = myName();
    if (!files.length) return;
    if (!name) return showWelcome();
    const bar = $('progress');
    const fill = bar.querySelector('div');
    const text = bar.querySelector('span');
    bar.hidden = false; bar.classList.remove('error');
    const errors = [];
    for (let i = 0; i < files.length; i++) {
      text.textContent = `Uploading ${i + 1} of ${files.length}…`;
      try {
        const f = await shrink(files[i]);
        await sendOne(f, name, (frac) => { fill.style.width = `${((i + frac) / files.length) * 100}%`; });
      } catch (e) { errors.push(`${files[i].name}: ${e.message}`); }
    }
    fill.style.width = '100%';
    const ok = files.length - errors.length;
    text.textContent = errors.length
      ? `${ok} uploaded, ${errors.length} failed. ${errors[0]}`
      : `Done! ${ok} photo${ok === 1 ? '' : 's'} added to your folder.`;
    bar.classList.toggle('error', errors.length > 0);
    // Show the guest their own folder. The server may use an existing spelling ("ravi" → "Ravi"),
    // so the folder list is the source of truth; refresh covers the case where the hash doesn't change.
    if (ok) {
      const target = `#folder=${encodeURIComponent(name)}`;
      if (location.hash !== target) location.hash = target; else refresh();
    }
    setTimeout(() => { if (!errors.length) bar.hidden = true; }, 4000);
  }
  ['camera', 'picker'].forEach((id) => {
    const input = $(id);
    if (input) input.addEventListener('change', () => { uploadFiles(input.files); input.value = ''; });
  });

  // ---------- viewer + save to device ----------
  function openViewer(i) {
    if (i < 0) return;
    current = i;
    const p = photos[i];
    $('viewer-img').src = `${base}/p/${p.id}/full`;
    $('viewer-by').textContent = label(p.by);
    $('prev').disabled = i === 0;
    $('next').disabled = i === photos.length - 1;
    if (!viewer.open) viewer.showModal();
  }
  $('prev').addEventListener('click', () => openViewer(current - 1));
  $('next').addEventListener('click', () => openViewer(current + 1));
  $('close').addEventListener('click', () => viewer.close());
  viewer.addEventListener('click', (e) => { if (e.target === viewer) viewer.close(); });
  document.addEventListener('keydown', (e) => {
    if (!viewer.open) return;
    if (e.key === 'ArrowLeft' && current > 0) openViewer(current - 1);
    if (e.key === 'ArrowRight' && current < photos.length - 1) openViewer(current + 1);
  });
  let startX = null;
  viewer.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
  viewer.addEventListener('touchend', (e) => {
    if (startX == null) return;
    const dx = e.changedTouches[0].clientX - startX; startX = null;
    if (Math.abs(dx) > 50) openViewer(Math.min(photos.length - 1, Math.max(0, current + (dx < 0 ? 1 : -1))));
  });

  // On phones, the share sheet offers "Save Image" (iPhone) / "Save to Photos"; elsewhere, a normal download.
  $('save').addEventListener('click', async () => {
    const p = photos[current];
    const url = `${base}/p/${p.id}/download`;
    if (isPhone && navigator.canShare) {
      try {
        const blob = await (await fetch(url)).blob();
        const file = new File([blob], `photo-${p.id}.jpg`, { type: 'image/jpeg' });
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      } catch (e) { if (e.name === 'AbortError') return; }
    }
    downloadUrl(url);
  });

  // "Uploads close Sat 6 Dec, 11:00 pm", in the guest's own time zone.
  document.querySelectorAll('.local-time[data-utc]').forEach((el) => {
    const d = new Date(el.dataset.utc);
    if (!Number.isNaN(d.getTime())) el.textContent = d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  });

  // Start: returning guests (who already joined, with a name if uploads are open) skip the welcome page.
  if (localStorage.getItem(JOINED_KEY) && (!uploadsOpen || myName())) showAlbum(); else showWelcome();
})();
