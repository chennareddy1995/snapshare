// Admin pages: show and enter closing times in the admin's own time zone.
(() => {
  const pad = (n) => String(n).padStart(2, '0');
  const toLocalInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

  // Fill "Uploads close at" boxes with the saved time, converted to local time.
  document.querySelectorAll('input[data-utc]').forEach((input) => {
    const d = new Date(input.dataset.utc);
    if (input.dataset.utc && !Number.isNaN(d.getTime())) input.value = toLocalInput(d);
  });
  // Tell the server this browser's time zone, so "9:00 PM" means 9:00 PM here.
  document.querySelectorAll('input.tz').forEach((el) => { el.value = String(new Date().getTimezoneOffset()); });

  document.querySelectorAll('.local-time[data-utc]').forEach((el) => {
    const d = new Date(el.dataset.utc);
    if (!Number.isNaN(d.getTime())) el.textContent = d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  });
})();

// Event page: Select mode. Tap photos (or a folder's circle to pick its whole folder), then Download or Delete them together.
(() => {
  const toggleBtn = document.querySelector('.select-toggle');
  const bar = document.getElementById('select-bar');
  const form = document.getElementById('sel-form');
  if (!toggleBtn || !bar || !form) return;

  const picked = new Set(); // photo ids
  const tiles = [...document.querySelectorAll('.tile[data-photo]')];
  const sections = [...document.querySelectorAll('.folder-section')];
  const idsIn = (section) => [...section.querySelectorAll('.tile[data-photo]')].map((t) => t.dataset.photo);
  let selecting = false;

  function render() {
    tiles.forEach((t) => t.classList.toggle('picked', picked.has(t.dataset.photo)));
    let fullFolders = 0;
    sections.forEach((sec) => {
      const ids = idsIn(sec);
      const full = ids.length > 0 && ids.every((id) => picked.has(id));
      if (full) fullFolders += 1;
      sec.classList.toggle('picked', full);
    });
    const n = picked.size;
    const folderText = fullFolders ? ` (${fullFolders} whole folder${fullFolders === 1 ? '' : 's'})` : '';
    document.getElementById('sel-count').textContent = n ? `${n} photo${n === 1 ? '' : 's'} selected${folderText}` : 'Tap photos or folders';
    document.getElementById('sel-download').disabled = !n;
    document.getElementById('sel-delete').disabled = !n;
    document.getElementById('sel-all').textContent = n === tiles.length ? 'Clear' : 'Select all';
  }

  function setSelecting(on) {
    selecting = on;
    picked.clear();
    document.body.classList.toggle('selecting', on);
    toggleBtn.textContent = on ? 'Cancel' : 'Select';
    bar.hidden = !on;
    render();
  }
  toggleBtn.addEventListener('click', () => setSelecting(!selecting));

  // While selecting, a tap on a photo picks it instead of opening it.
  tiles.forEach((t) => t.addEventListener('click', (e) => {
    if (!selecting) return;
    e.preventDefault();
    const id = t.dataset.photo;
    if (picked.has(id)) picked.delete(id); else picked.add(id);
    render();
  }));

  // The circle next to a folder name picks (or un-picks) every photo in that folder.
  sections.forEach((sec) => sec.querySelector('.folder-pick')?.addEventListener('click', () => {
    if (!selecting) setSelecting(true);
    const ids = idsIn(sec);
    const all = ids.every((id) => picked.has(id));
    ids.forEach((id) => (all ? picked.delete(id) : picked.add(id)));
    render();
  }));

  document.getElementById('sel-all').addEventListener('click', () => {
    const all = picked.size === tiles.length;
    picked.clear();
    if (!all) tiles.forEach((t) => picked.add(t.dataset.photo));
    render();
  });

  function send(action) {
    form.action = `${form.dataset.base}/${action}`;
    form.photos.value = [...picked].join(',');
    form.submit();
  }
  document.getElementById('sel-download').addEventListener('click', () => { send('download-selected.zip'); setTimeout(() => setSelecting(false), 300); });
  document.getElementById('sel-delete').addEventListener('click', () => {
    const n = picked.size;
    if (confirm(`Delete ${n} photo${n === 1 ? '' : 's'} for everyone? This cannot be undone.`)) send('delete-selected');
  });
})();
