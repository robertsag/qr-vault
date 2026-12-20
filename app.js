{
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------- settings ----------
  const SETTINGS_KEY = 'qrvault.settings';
  const settings = Object.assign({ geo: true, autoName: false }, safeJSON(localStorage.getItem(SETTINGS_KEY)));
  function safeJSON(s) { try { return JSON.parse(s) || {}; } catch { return {}; } }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {} }
  $('optGeo').checked = settings.geo;
  $('optName').checked = settings.autoName;
  $('optGeo').onchange = e => { settings.geo = e.target.checked; saveSettings(); if (!settings.geo) stopGeo(); else if (camOn) startGeo(); };
  $('optName').onchange = e => { settings.autoName = e.target.checked; saveSettings(); };

  // ---------- state ----------
  let scans = [];
  let current = null;       // record being shown in the sheet
  let isNew = false;
  let view = 'scan';

  // ---------- helpers ----------
  const pad = n => String(n).padStart(2, '0');
  const toLocalInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const fmtTime = d => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const fmtDay = d => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const day = new Date(d); day.setHours(0, 0, 0, 0);
    const diff = Math.round((today - day) / 864e5);
    if (diff === 0) return 'Today';
    if (diff === 1) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: day.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
  };
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));

  let toastT;
  function toast(msg) {
    const t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // Work out what a QR payload is, for a label and useful actions.
  function classify(text) {
    const t = text.trim();
    if (/^https?:\/\//i.test(t)) return { kind: 'Link', label: (() => { try { return new URL(t).hostname.replace(/^www\./, ''); } catch { return t; } })() };
    if (/^WIFI:/i.test(t)) { const s = /S:((?:\\.|[^;])*)/i.exec(t); return { kind: 'Wi-Fi', label: s ? s[1].replace(/\\(.)/g, '$1') : 'Network' }; }
    if (/^upi:\/\//i.test(t)) { const pn = /[?&]pn=([^&]*)/i.exec(t), pa = /[?&]pa=([^&]*)/i.exec(t); return { kind: 'Payment', label: decodeURIComponent((pn || pa || [, 'UPI'])[1]).replace(/\+/g, ' ') }; }
    if (/^mailto:/i.test(t) || /^MATMSG:/i.test(t)) return { kind: 'Email', label: t.replace(/^mailto:|^MATMSG:TO:/i, '').split(/[?;]/)[0] };
    if (/^tel:/i.test(t)) return { kind: 'Phone', label: t.slice(4) };
    if (/^(sms|smsto):/i.test(t)) return { kind: 'SMS', label: t.split(':')[1] || '' };
    if (/^geo:/i.test(t)) return { kind: 'Map point', label: t.slice(4).split('?')[0] };
    if (/^BEGIN:VCARD/i.test(t) || /^MECARD:/i.test(t)) { const n = /\nFN:(.*)/i.exec(t) || /N:([^;\n]*)/i.exec(t); return { kind: 'Contact', label: n ? n[1].trim() : 'Contact card' }; }
    if (/^BEGIN:VEVENT/i.test(t)) { const s = /SUMMARY:(.*)/i.exec(t); return { kind: 'Event', label: s ? s[1].trim() : 'Calendar event' }; }
    return { kind: 'Text', label: t.split('\n')[0].slice(0, 80) };
  }

  // ---------- views ----------
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => show(b.dataset.view));
  function show(v) {
    view = v;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    $('view-scan').hidden = v !== 'scan';
    $('view-list').hidden = v !== 'list';
    $('view-more').hidden = v !== 'more';
    if (v === 'scan') startCam(); else stopCam();
    if (v === 'list') renderList();
    if (v === 'more') storageInfo();
    scrollTo(0, 0);
  }

  // ---------- camera + decoding ----------
  const video = $('video'), work = $('work'), wctx = work.getContext('2d', { willReadFrequently: true });
  let stream = null, camOn = false, scanning = false, raf = 0, lastTry = 0;
  const justHandled = { text: null, seen: 0 };
  let detector = null;
  if ('BarcodeDetector' in window) {
    BarcodeDetector.getSupportedFormats?.().then(f => { if (f.includes('qr_code')) detector = new BarcodeDetector({ formats: ['qr_code'] }); }).catch(() => {});
  }

  async function startCam() {
    if (camOn || current) return;
    if (!navigator.mediaDevices?.getUserMedia) return camMessage('This browser cannot use the camera here. Use "From photo" instead, or open the app over https.', false);
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false });
      if (view !== 'scan' || current) { stream.getTracks().forEach(t => t.stop()); stream = null; return; }
      video.srcObject = stream;
      await video.play();
      camOn = true; scanning = true;
      $('camMsg').hidden = true;
      $('scanHint').textContent = 'Point the camera at a QR code';
      if (settings.geo) startGeo();
      loop();
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      camMessage(denied ? 'The live camera isn\'t available here. Tap “From photo” below to take or pick a picture of a QR code.' : 'Could not start the camera. Tap “From photo” below instead.', true);
    }
  }
  function camMessage(text, retry) {
    $('camMsgText').textContent = text;
    $('startCam').hidden = !retry;
    $('camMsg').hidden = false;
  }
  function stopCam() {
    camOn = false; scanning = false;
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null; video.srcObject = null;
    stopGeo();
  }
  $('startCam').onclick = startCam;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCam(); else if (view === 'scan' && !current) startCam();
  });

  async function loop(ts = 0) {
    if (!scanning) return;
    raf = requestAnimationFrame(loop);
    if (ts - lastTry < 140 || video.readyState < 2) return;
    lastTry = ts;
    const hit = await decodeSource(video, video.videoWidth, video.videoHeight, false);
    if (!hit || !scanning) return;
    // Don't reopen the code that was just handled while it is still in view.
    if (hit.text === justHandled.text && ts - justHandled.seen < 1500) {
      justHandled.seen = ts;
      $('scanHint').textContent = 'Already captured — point at another code';
      return;
    }
    onHit(hit);
  }

  // Returns { text, box:{x,y,w,h} in source px, source } or null.
  async function decodeSource(src, sw, sh, thorough) {
    if (!sw || !sh) return null;
    if (detector) {
      try {
        const r = await detector.detect(src);
        if (r.length) { const b = r[0].boundingBox; return { text: r[0].rawValue, box: { x: b.x, y: b.y, w: b.width, h: b.height }, src, sw, sh }; }
        if (!thorough) return null;
      } catch { /* fall through to jsQR */ }
    }
    const max = thorough ? 1400 : 720;
    const k = Math.min(1, max / Math.max(sw, sh));
    const w = Math.round(sw * k), h = Math.round(sh * k);
    work.width = w; work.height = h;
    wctx.drawImage(src, 0, 0, w, h);
    const img = wctx.getImageData(0, 0, w, h);
    const r = jsQR(img.data, w, h, { inversionAttempts: thorough ? 'attemptBoth' : 'dontInvert' });
    if (!r || !r.data) return null;
    const pts = [r.location.topLeftCorner, r.location.topRightCorner, r.location.bottomLeftCorner, r.location.bottomRightCorner];
    const xs = pts.map(p => p.x / k), ys = pts.map(p => p.y / k);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { text: r.data, box: { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, src, sw, sh };
  }

  // Crop the code (with a margin) into a small PNG to keep with the record.
  function snapshot({ src, sw, sh, box }) {
    const m = Math.max(box.w, box.h) * 0.18;
    const side = Math.max(box.w, box.h) + m * 2;
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    let sx = Math.max(0, cx - side / 2), sy = Math.max(0, cy - side / 2);
    const s = Math.min(side, sw - sx, sh - sy);
    const c = document.createElement('canvas');
    c.width = c.height = 256;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, 256, 256);
    g.drawImage(src, sx, sy, s, s, 0, 0, 256, 256);
    return c.toDataURL('image/jpeg', 0.82);
  }

  async function onHit(hit) {
    scanning = false;
    $('view-scan').querySelector('.stage').classList.add('hit');
    navigator.vibrate?.(60);
    const image = snapshot(hit);
    stopCam();
    $('view-scan').querySelector('.stage').classList.remove('hit');
    await openNew(hit.text, image);
  }

  // Scan from a photo (also the fallback when the live camera is unavailable).
  $('photoInput').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const bmp = await createImageBitmap(f);
      const hit = await decodeSource(bmp, bmp.width, bmp.height, true);
      if (!hit) return toast('No QR code found in that photo');
      stopCam();
      await openNew(hit.text, snapshot(hit));
    } catch { toast('Could not read that image'); }
  };

  // ---------- location ----------
  let watchId = null, lastFix = null;
  function startGeo() {
    if (!navigator.geolocation || watchId !== null) return;
    $('locStatus').textContent = 'Finding your location…';
    watchId = navigator.geolocation.watchPosition(
      p => { lastFix = p; $('locStatus').textContent = `Location ready (±${Math.round(p.coords.accuracy)} m)`; },
      err => { $('locStatus').textContent = err.code === 1 ? 'Location is off — scans will be saved without GPS. You can still type a place.' : 'Location not available yet.'; },
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 }
    );
  }
  function stopGeo() { if (watchId !== null) navigator.geolocation.clearWatch(watchId); watchId = null; }
  function getFix() {
    if (!settings.geo || !navigator.geolocation) return Promise.resolve(null);
    if (lastFix && Date.now() - lastFix.timestamp < 120000) return Promise.resolve(lastFix);
    return new Promise(res => navigator.geolocation.getCurrentPosition(res, () => res(null), { enableHighAccuracy: true, maximumAge: 60000, timeout: 8000 }));
  }
  async function reverseGeocode(lat, lng) {
    const u = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat=${lat}&lon=${lng}`;
    const r = await fetch(u, { headers: { 'Accept-Language': navigator.language || 'en' } });
    if (!r.ok) throw new Error('lookup failed');
    const j = await r.json();
    const a = j.address || {};
    const first = j.name || a.amenity || a.shop || a.building || a.tourism || [a.house_number, a.road].filter(Boolean).join(' ');
    const area = a.suburb || a.neighbourhood || a.city || a.town || a.village;
    return [first, area].filter(Boolean).join(', ') || j.display_name || '';
  }

  // ---------- sheet ----------
  async function openNew(text, image) {
    const now = new Date();
    const { kind } = classify(text);
    current = { id: uid(), content: text, kind, image, scannedAt: now.toISOString(), place: '', note: '', lat: null, lng: null, accuracy: null, createdAt: now.toISOString() };
    isNew = true;
    fillSheet();
    const fix = await getFix();
    if (current && isNew && fix) {
      current.lat = +fix.coords.latitude.toFixed(6);
      current.lng = +fix.coords.longitude.toFixed(6);
      current.accuracy = Math.round(fix.coords.accuracy);
      showCoords();
      if (settings.autoName && !$('place').value) lookupPlace(true);
    } else if (current && isNew) {
      showCoords();
    }
  }
  function openExisting(rec) {
    current = { ...rec }; isNew = false;
    fillSheet();
  }
  function fillSheet() {
    const c = current;
    $('sheetTitle').textContent = isNew ? 'New scan' : 'Saved scan';
    $('shotImg').src = c.image || '';
    $('shotImg').hidden = !c.image;
    $('kind').textContent = c.kind;
    $('content').textContent = c.content;
    $('place').value = c.place || '';
    $('note').value = c.note || '';
    $('when').value = toLocalInput(new Date(c.scannedAt));
    $('deleteBtn').hidden = isNew;
    $('saveBtn').textContent = isNew ? 'Save' : 'Save changes';
    actions();
    showCoords();
    $('sheet').hidden = false;
    document.body.style.overflow = 'hidden';
  }
  function actions() {
    const t = current.content.trim();
    const box = $('contentActions');
    let h = '';
    if (/^https?:\/\//i.test(t)) h += `<a class="btn primary" href="${esc(t)}" target="_blank" rel="noopener noreferrer">Open link</a>`;
    if (/^(tel|mailto|sms|smsto|geo):/i.test(t)) h += `<a class="btn" href="${esc(t)}">Open</a>`;
    h += `<button class="btn" type="button" data-copy="content">Copy</button>`;
    if (/^WIFI:/i.test(t)) {
      const p = /P:((?:\\.|[^;])*)/i.exec(t);
      if (p) h += `<button class="btn" type="button" data-copy="wifi">Copy Wi-Fi password</button>`;
    }
    const dup = scans.filter(s => s.content === current.content && s.id !== current.id);
    box.innerHTML = h + (dup.length ? `<p class="small" style="flex-basis:100%;margin:0">Seen ${dup.length} other time${dup.length > 1 ? 's' : ''}, last ${esc(fmtDay(new Date(dup[0].scannedAt)))}${dup[0].place ? ' at ' + esc(dup[0].place) : ''}.</p>` : '');
    box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      let v = current.content;
      if (b.dataset.copy === 'wifi') v = /P:((?:\\.|[^;])*)/i.exec(v)[1].replace(/\\(.)/g, '$1');
      try { await navigator.clipboard.writeText(v); toast('Copied'); } catch { toast('Copy not allowed here'); }
    });
  }
  function showCoords() {
    const c = current, el = $('coords');
    if (c.lat == null) {
      el.textContent = isNew && settings.geo ? 'Getting GPS position…' : 'No GPS position recorded.';
      if (isNew && settings.geo) getFix().then(f => { if (!f && current === c && c.lat == null) el.textContent = 'No GPS position available.'; });
      $('lookupBtn').hidden = true;
      return;
    }
    const map = `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lng}#map=18/${c.lat}/${c.lng}`;
    el.innerHTML = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}${c.accuracy ? ` · ±${c.accuracy} m` : ''} · <a href="${map}" target="_blank" rel="noopener">View on map</a>`;
    el.classList.add('coords');
    $('lookupBtn').hidden = false;
  }
  async function lookupPlace(quiet) {
    const c = current;
    if (!c || c.lat == null) return;
    const b = $('lookupBtn'); b.disabled = true; b.textContent = '…';
    try {
      const name = await reverseGeocode(c.lat, c.lng);
      if (current === c && name && (!quiet || !$('place').value)) $('place').value = name;
    } catch { if (!quiet) toast('Place lookup failed — type it in instead'); }
    b.disabled = false; b.textContent = 'Look up';
  }
  $('lookupBtn').onclick = () => lookupPlace(false);

  function closeSheet() {
    if (current) { justHandled.text = current.content; justHandled.seen = performance.now() + 1000; }
    $('sheet').hidden = true;
    document.body.style.overflow = '';
    current = null;
    if (view === 'scan') startCam();
  }
  $('sheetClose').onclick = () => { if (isNew) toast('Not saved'); closeSheet(); };
  $('sheet').onclick = e => { if (e.target === $('sheet')) $('sheetClose').onclick(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('sheet').hidden) $('sheetClose').onclick(); });

  $('saveBtn').onclick = async () => {
    const c = current;
    c.place = $('place').value.trim();
    c.note = $('note').value.trim();
    const w = $('when').value ? new Date($('when').value) : null;
    if (w && !isNaN(w)) {
      // keep seconds from the original stamp unless the minute was edited
      if (toLocalInput(new Date(c.scannedAt)) !== $('when').value) c.scannedAt = w.toISOString();
    }
    c.updatedAt = new Date().toISOString();
    try {
      await DB.put(c);
      await reload();
      toast(isNew ? 'Saved' : 'Updated');
      const wasNew = isNew;
      closeSheet();
      if (!wasNew) renderList();
    } catch { toast('Could not save — storage may be full'); }
  };
  $('deleteBtn').onclick = async () => {
    const b = $('deleteBtn');
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Tap again to delete'; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete'; }, 3000); return; }
    b.dataset.armed = ''; b.textContent = 'Delete';
    await DB.del(current.id);
    await reload();
    closeSheet(); renderList(); toast('Deleted');
  };

  // ---------- list ----------
  $('search').oninput = () => renderList();
  function renderList() {
    const q = $('search').value.trim().toLowerCase();
    const rows = q ? scans.filter(s => [s.content, s.place, s.note, s.kind].join(' ').toLowerCase().includes(q)) : scans;
    $('empty').hidden = scans.length > 0;
    if (!rows.length) { $('list').innerHTML = scans.length ? `<p class="small">No matches for “${esc(q)}”.</p>` : ''; return; }
    let html = '', lastDay = '';
    for (const s of rows) {
      const d = new Date(s.scannedAt), day = fmtDay(d);
      if (day !== lastDay) { html += `<p class="day">${esc(day)}</p>`; lastDay = day; }
      const { label } = classify(s.content);
      const sub = s.place || (s.lat != null ? `${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}` : 'No location');
      html += `<button class="item" data-id="${esc(s.id)}">
        ${s.image ? `<img src="${esc(s.image)}" alt="" loading="lazy">` : '<span class="ph"></span>'}
        <span><span class="t"><span class="tag">${esc(s.kind)}</span>${esc(label)}</span><span class="s">${esc(sub)}${s.note ? ' · ' + esc(s.note) : ''}</span></span>
        <span class="tm">${esc(fmtTime(d))}</span>
      </button>`;
    }
    $('list').innerHTML = html;
    $('list').querySelectorAll('.item').forEach(b => b.onclick = () => openExisting(scans.find(s => s.id === b.dataset.id)));
  }
  async function reload() {
    scans = await DB.all();
    $('count').textContent = scans.length ? `${scans.length} saved` : '';
  }

  // ---------- backup ----------
  $('exportBtn').onclick = () => {
    const blob = new Blob([JSON.stringify({ app: 'qr-vault', version: 1, exportedAt: new Date().toISOString(), scans }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `qr-vault-${toLocalInput(new Date()).slice(0, 10)}.json`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  $('importInput').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      const list = Array.isArray(j) ? j : j.scans;
      let n = 0;
      for (const s of list || []) {
        if (!s || typeof s.content !== 'string' || !s.scannedAt) continue;
        await DB.put({ id: s.id || uid(), kind: s.kind || classify(s.content).kind, place: '', note: '', lat: null, lng: null, ...s });
        n++;
      }
      await reload(); toast(`Imported ${n} scan${n === 1 ? '' : 's'}`); storageInfo();
    } catch { toast('That file is not a QR Vault backup'); }
  };
  $('wipeBtn').onclick = async () => {
    const b = $('wipeBtn');
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = `Tap again to delete ${scans.length} scans`; setTimeout(() => { b.dataset.armed = ''; b.textContent = 'Delete all scans'; }, 3000); return; }
    b.dataset.armed = ''; b.textContent = 'Delete all scans';
    await DB.clear(); await reload(); toast('All scans deleted'); storageInfo();
  };
  async function storageInfo() {
    let t = `${scans.length} scan${scans.length === 1 ? '' : 's'} stored.`;
    try {
      if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); t += ` Using ${(e.usage / 1048576).toFixed(1)} MB.`; }
      if (navigator.storage?.persisted) t += (await navigator.storage.persisted()) ? ' Storage is protected from automatic clean-up.' : ' The browser may clear this data if the device runs low on space; install the app to the home screen to make that less likely.';
    } catch {}
    $('storageInfo').textContent = t;
  }

  // ---------- boot ----------
  (async () => {
    try { await reload(); } catch { toast('Storage is not available in this browser mode'); }
    navigator.storage?.persist?.().catch(() => {});
    show('scan');
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
}
