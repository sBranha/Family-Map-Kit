const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let map, markers = {}, people = [], skew = 0, fitted = false, lastTouch = Date.now(), timer, role, places = [], rings = [], draft = null, layers;

async function api(path, method = 'GET', body) {
  let r;
  try { r = await fetch(path, { method, cache: 'no-store', headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); }
  catch { throw new Error('No connection. Check your internet and try again.'); }
  const d = await r.json().catch(() => ({ message: 'The server did not answer right. Try again.' }));
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('Please sign in.'); }
  if (!r.ok) throw new Error(d.message);
  return d;
}
function showLogin() {
  clearInterval(timer); role = null; people = []; places = []; fitted = false;
  for (const id of ['app', 'setup', 'invite', 'admin']) $(id).hidden = true;
  for (const id of ['list', 'manage', 'placeList', 'plWho']) $(id).replaceChildren();
  for (const m of Object.values(markers)) { m.dot.remove(); m.ring.remove(); } markers = {}; drawPlaces(); clearDraft();
  $('login').hidden = false; $('pw').focus();
}

const ago = (t) => {
  const m = Math.max(0, Math.round((Date.now() + skew - t) / 60000));
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24); return `${d} day${d === 1 ? '' : 's'} ago`;
};
const clock = (t) => {
  const d = new Date(t), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${time}`;
};
const initial = (n) => [...n][0].toUpperCase();

function draw() {
  $('list').replaceChildren(...people.map((p) => {
    const info = el('span', {}, el('span', { className: 'name', textContent: p.name }));
    if (p.last) {
      info.append(el('span', { className: 'when', textContent: `${clock(p.last.at)} (${ago(p.last.at)})` }));
      const bits = [];
      if (p.last.battery != null) bits.push(`Battery ${p.last.battery}%`);
      if (p.last.acc) bits.push(`within ${Math.round(p.last.acc * 3.281).toLocaleString()} ft`);
      if (bits.length) info.append(el('span', { className: 'more', textContent: bits.join(', ') }));
    } else info.append(el('span', { className: 'more', textContent: 'No check-in yet' }));
    const dot = el('span', { className: 'dot', textContent: initial(p.name) }); dot.style.background = p.color;
    const b = el('button', { className: 'person', type: 'button', disabled: !p.last }, dot, info);
    b.onclick = () => { map.setView([p.last.lat, p.last.lon], 16); markers[p.id].dot.openPopup(); };
    return el('li', {}, b);
  }));
  if (!people.length) { $('list').append(el('li', { className: 'soft', textContent: role === 'admin' ? 'Nobody is on the map yet. Add yourself first, then your family.' : 'Nobody is on the map yet.' })); if (role === 'admin') $('people').open = true; }

  const live = new Set();
  for (const p of people) {
    if (!p.last) continue;
    live.add(p.id);
    const at = [p.last.lat, p.last.lon];
    let m = markers[p.id];
    if (!m) {
      m = markers[p.id] = { ring: L.circle(at, { weight: 1, color: p.color, fillOpacity: .1, interactive: false }).addTo(map), dot: L.marker(at, { title: p.name }).addTo(map) };
      const face = el('div', { className: 'dot pin', textContent: initial(p.name) }); face.style.background = p.color;
      m.dot.setIcon(L.divIcon({ className: '', html: face, iconSize: [44, 44], iconAnchor: [22, 22] }));
      const tag = el('span', { textContent: p.name });
      m.dot.bindTooltip(tag, { permanent: true, direction: 'bottom', offset: [0, 20], className: 'tag' });
    }
    m.dot.setLatLng(at); m.ring.setLatLng(at).setRadius(Math.min(p.last.acc ?? 0, 3000));
    const go = el('a', { textContent: 'Get directions', target: '_blank', rel: 'noopener noreferrer', href: `https://www.google.com/maps/dir/?api=1&destination=${p.last.lat},${p.last.lon}` });
    m.dot.bindPopup(el('div', {}, el('b', { textContent: p.name }), el('br'), `${clock(p.last.at)} (${ago(p.last.at)})`, el('br'), go));
  }
  for (const id of Object.keys(markers)) if (!live.has(id)) { markers[id].dot.remove(); markers[id].ring.remove(); delete markers[id]; }
  const pts = people.filter((p) => p.last).map((p) => [p.last.lat, p.last.lon]);
  if (!fitted && pts.length) { map.fitBounds(pts, { padding: [60, 60], maxZoom: 15 }); fitted = true; }
}

/** Second tap within 5 seconds does it. */
function twice(b, text, msg, run) {
  let armed = false; const old = b.textContent;
  b.onclick = async () => {
    if (!armed) { armed = true; b.textContent = text; setTimeout(() => { armed = false; b.textContent = old; }, 5000); return; }
    b.disabled = true; msg.textContent = ''; try { await run(); } catch (e) { msg.textContent = e.message; } b.disabled = false;
  };
}
const line = (name, ...buttons) => el('div', { className: 'manage' }, el('span', { textContent: name }), el('span', { className: 'row' }, ...buttons));
function drawManage() {
  $('manage').replaceChildren(...people.map((p) => {
    const link = el('button', { type: 'button', textContent: 'New invite link' }), del = el('button', { type: 'button', textContent: 'Remove' });
    twice(link, 'Old one stops. Tap again', $('addMsg'), async () => showInvite(await api('/api/people', 'PUT', { id: p.id })));
    twice(del, 'Tap again to remove', $('addMsg'), async () => { await api('/api/people', 'DELETE', { id: p.id }); $('invite').hidden = true; await load(); });
    return line(p.name, link, del);
  }));
}

// ---- places and alerts ----
function drawPlaces() {
  rings.forEach((r) => r.remove());
  rings = map ? places.map((p) => L.circle([p.lat, p.lon], { radius: p.radius, color: '#22302b', weight: 2, dashArray: '5 5', fillOpacity: .06 }).bindTooltip(el('span', { textContent: p.name })).addTo(map)) : [];
  $('placeList').replaceChildren(...places.map((p) => {
    const show = el('button', { type: 'button', textContent: 'Show' }), del = el('button', { type: 'button', textContent: 'Remove' });
    show.onclick = () => map.fitBounds(L.latLng(p.lat, p.lon).toBounds(p.radius * 3));
    twice(del, 'Tap again to remove', $('plMsg'), async () => { await api('/api/places', 'DELETE', { id: p.id }); await load(); });
    return line(p.name, show, del);
  }));
  $('plWho').replaceChildren(...people.filter((p) => p.last).map((p) => {
    const b = el('button', { type: 'button', textContent: `Where ${p.name} is` });
    b.onclick = () => { pick(p.last.lat, p.last.lon); map.setView([p.last.lat, p.last.lon], 16); };
    return b;
  }));
}
function pick(lat, lon) {
  draft?.remove(); draft = L.circle([lat, lon], { radius: Number($('plSize').value), color: '#8f3324', weight: 3 }).addTo(map);
  $('plSpot').textContent = 'Spot picked. Tap somewhere else to move it.'; $('plSpot').className = 'picked';
}
function clearDraft() { draft?.remove(); draft = null; $('plSpot').textContent = 'Tap the spot on the map.'; $('plSpot').className = ''; }
$('plSize').onchange = () => draft?.setRadius(Number($('plSize').value));
$('places').ontoggle = () => { if (!$('places').open) clearDraft(); else alertState(); };
$('placeForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; $('plMsg').textContent = '';
  if (!draft) { $('plMsg').textContent = 'Tap the spot on the map first.'; return; }
  if (b) b.disabled = true;
  try { const at = draft.getLatLng().wrap(); await api('/api/places', 'POST', { name: $('plName').value, lat: at.lat, lon: at.lng, radius: Number($('plSize').value) }); $('plName').value = ''; clearDraft(); await load(); } catch (x) { $('plMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
const iphone = /iphone|ipad/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => canPush ? (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() : null;
async function alertState() {
  if (!canPush) { $('alerts').disabled = true; $('alertMsg').textContent = iphone ? 'On iPhone, first tap Share, then Add to Home Screen. Open the map from that icon and come back here.' : "This browser can't show alerts. Try Chrome."; return; }
  const on = Notification.permission === 'granted' && !!(await current());
  $('alerts').textContent = on ? 'Turn off alerts here' : 'Turn on alerts here'; $('alerts').dataset.on = on ? '1' : '';
  if (on && !$('alertMsg').textContent) $('alertMsg').textContent = 'Alerts are on for this device.';
}
$('alerts').onclick = async () => {
  const b = $('alerts'), msg = $('alertMsg'); b.disabled = true; msg.textContent = 'One moment…';
  try {
    if (b.dataset.on) { const s = await current(); if (s) { await api('/api/notify', 'DELETE', { endpoint: s.endpoint }); await s.unsubscribe(); } msg.textContent = 'Alerts are off for this device.'; }
    else {
      if (await Notification.requestPermission() !== 'granted') throw new Error("Notifications are blocked for this site. Allow them in your browser's site settings, then try again.");
      const { key } = await api('/api/notify');
      const raw = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      await navigator.serviceWorker.register('/sw.js'); const reg = await navigator.serviceWorker.ready;
      const s = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: raw });
      await api('/api/notify', 'POST', { subscription: s.toJSON() });
      msg.textContent = 'Alerts are on. You should see a test alert now.';
    }
  } catch (e) { msg.textContent = e.name === 'AbortError' ? "Your browser couldn't turn on alerts. Try again in a minute." : e.message; }
  b.disabled = false; alertState();
};

function showInvite({ name, key }) {
  const url = `${location.origin}/join#${key}`;
  const copy = el('button', { type: 'button', textContent: 'Copy link' });
  copy.onclick = async () => { try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied'; } catch { copy.textContent = 'Press and hold the link'; } };
  const acts = el('div', { className: 'row' }, copy);
  if (navigator.share) { const s = el('button', { type: 'button', className: 'main', textContent: 'Send it' }); s.onclick = () => navigator.share({ title: 'Family Map', text: `${name}, this sets up your phone for our family map:`, url }).catch(() => {}); acts.prepend(s); }
  $('invite').replaceChildren(el('h2', { textContent: `${name}'s invite link` }),
    el('p', { textContent: `Send this only to ${name}. Opening it on their phone shows them how to set it up. For your own Android phone, open it there.` }),
    el('p', { className: 'link', textContent: url }), acts, el('p', { className: 'small soft', textContent: "It's shown once. If you lose it, make a new one below." }));
  $('invite').hidden = false; $('invite').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function load() {
  const d = await api('/api/people');
  if (d.role === 'setup') { $('login').hidden = true; $('app').hidden = true; $('setup').hidden = false; $('sAdmin').focus(); return; }
  role = d.role; places = d.places ?? []; $('admin').hidden = role !== 'admin';
  skew = d.now - Date.now();
  people = d.people.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
  if ($('app').hidden) {
    $('login').hidden = true; $('setup').hidden = true; $('app').hidden = false;
    if (!map) {
      map = L.map('map', { maxZoom: 20 }).setView([34.2, -86.3], 9);
      layers = { map: streets() };
      layers.map.addTo(map);
      map.on('click', (e) => { if (role === 'admin' && $('places').open) pick(e.latlng.lat, e.latlng.lng); });
    }
    let sat = false; try { sat = localStorage.getItem('sat') === '1'; } catch { /* fine */ }
    useKey(d.mapKey); if (sat && layers.sat) flip(true);
    map.invalidateSize(); clearInterval(timer); timer = setInterval(tick, 60000);
  }
  draw(); if (role === 'admin') { drawManage(); drawPlaces(); }
  $('status').textContent = `Updated ${clock(Date.now())}`;
}
/** A crisp drawn map. Phones too old for it get the plain picture version. */
function streets() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) throw 0;
    maplibregl.setWorkerUrl('/maplibre/maplibre-gl-csp-worker.js');
    return L.maplibreGL({ style: 'https://tiles.openfreemap.org/styles/liberty', attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
  } catch { return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }); }
}
const photoUrl = (key) => `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`;
let mapKey = null;
function useKey(key) {
  if (key === mapKey) return;
  if (layers.sat && map.hasLayer(layers.sat)) flip(false);
  mapKey = key; $('sat').hidden = !key; layers.sat = null;
  if (!key) return;
  layers.sat = L.layerGroup([
    L.tileLayer(photoUrl(key), { maxZoom: 20, maxNativeZoom: 19, attribution: 'Powered by <a href="https://www.esri.com">Esri</a>. Photos: Esri, Maxar, Earthstar Geographics, and the GIS User Community' }),
    L.tileLayer(`https://static-map-tiles-api.arcgis.com/arcgis/rest/services/static-basemap-tiles-service/v1/arcgis/imagery/labels/static/tile/{z}/{y}/{x}?token=${encodeURIComponent(key)}`, { tileSize: 512, zoomOffset: -1, maxZoom: 20, zIndex: 2 }),
  ]);
}
function flip(sat) {
  if (sat && !layers.sat) return;
  layers[sat ? 'map' : 'sat']?.remove(); layers[sat ? 'sat' : 'map'].addTo(map);
  $('sat').textContent = sat ? 'Street map' : 'Satellite'; $('sat').setAttribute('aria-pressed', sat);
  try { localStorage.setItem('sat', sat ? '1' : '0'); } catch { /* fine */ }
}
$('keyForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter, key = $('mapKey').value.trim(); if (b) b.disabled = true; $('keyMsg').textContent = 'Checking…';
  try {
    if (key) await new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = () => no(new Error("That key didn't load a photo. Make sure Basemaps is turned on for it, then try again.")); i.src = photoUrl(key).replace('{z}/{y}/{x}', '10/408/266'); });
    await api('/api/places', 'PUT', { mapKey: key }); $('mapKey').value = ''; useKey(key || null); if (key) flip(true);
    $('keyMsg').textContent = key ? 'Saved. Sharp satellite is on for everyone.' : 'Satellite is off.';
  } catch (x) { $('keyMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('sat').onclick = () => flip($('sat').getAttribute('aria-pressed') !== 'true');
const tryLoad = async () => { try { await load(); } catch (e) { $('status').textContent = e.message; } };
// Quietly refreshes once a minute while someone is actually looking.
const tick = () => { if (!document.hidden && !$('app').hidden && !$('people').open && !$('places').open && Date.now() - lastTouch < 30 * 60000) tryLoad(); };
for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { lastTouch = Date.now(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { lastTouch = Date.now(); tick(); } });

$('refresh').onclick = tryLoad;
$('login').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; $('loginMsg').textContent = '';
  try { await api('/api/login', 'POST', { password: $('pw').value.trim() }); $('pw').value = ''; await load(); } catch (x) { $('loginMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('addForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; $('addMsg').textContent = '';
  try { const r = await api('/api/people', 'POST', { name: $('newName').value }); $('newName').value = ''; await load(); showInvite(r); } catch (x) { $('addMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('sShow').onchange = () => { for (const id of ['sAdmin', 'sFamily']) $(id).type = $('sShow').checked ? 'text' : 'password'; };
$('setup').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; $('setupMsg').textContent = '';
  try { await api('/api/login', 'PUT', { admin: $('sAdmin').value, family: $('sFamily').value }); $('setup').reset(); await load(); } catch (x) { $('setupMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('pwForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; $('pwMsg').textContent = '';
  try { await api('/api/login', 'PUT', { current: $('cur').value.trim(), admin: $('newAdm').value, family: $('newFam').value }); $('pwForm').reset(); $('pwMsg').textContent = 'Saved.'; } catch (x) { $('pwMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('out').onclick = async () => { try { await api('/api/login', 'DELETE'); showLogin(); } catch (e) { $('status').textContent = e.message; } };
load().catch((e) => { showLogin(); if (e.message !== 'Please sign in.') $('loginMsg').textContent = e.message; });
