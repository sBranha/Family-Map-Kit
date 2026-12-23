import { adjust, crop } from '/crop.js';
import { DAY, paint } from '/mapstyle.js';
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
let map, markers = {}, people = [], skew = 0, fitted = false, lastTouch = Date.now(), timer, role, places = [], rings = [], homes = [], draft = null, draftDot = null, layers, shares = [], near = {}, sosDot = null;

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
  clearInterval(timer); role = null; alertsKept = false; $('famAlerts').hidden = true; people = []; places = []; fitted = false;
  for (const id of ['app', 'setup', 'invite', 'admin']) $(id).hidden = true;
  shares = []; near = {}; sosDot?.remove(); sosDot = null; for (const id of ['list', 'manage', 'placeList', 'plWho', 'sos', 'helpAsk', 'helpMsg', 'shareOut', 'shareList']) $(id).replaceChildren();
  for (const m of Object.values(markers)) { m.dot.remove(); m.ring.remove(); } markers = {}; drawPlaces(); drawHouses([]); clearDraft();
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
const BOLT = '<svg viewBox="0 0 10 16" aria-hidden="true"><path d="M6 1 1 9h3.2L3.5 15 9 6.8H5.6z"/></svg>';
const battery = (p, full) => {
  const b = p.last?.battery, on = p.last?.charging; if (b == null) return [];
  const i = el('i', { className: on ? 'plug' : b <= 20 ? 'low' : '' }); i.style.setProperty('--b', `${b}%`); if (on) i.innerHTML = BOLT;
  return [el('span', { className: 'batt', title: `${on ? 'Charging, ' : 'Phone battery, '}${b}% at last word from the phone` }, i, on ? full ? `Charging, ${b}%` : 'Charging' : `${b}%`)];
};
const initial = (n) => [...n][0].toUpperCase();

/** Where they are and anything worth knowing, in a few words. */
function about(p) {
  const out = [], add = (t, c = 'where') => out.push(el('span', { className: c, textContent: t }));
  if (p.warn) add(`Tornado warning here until ${clock(p.warn)}`, 'alarm');
  if (p.off) add(`${{ paused: 'Check-ins paused', location: 'Location is turned off', permission: 'Location not allowed' }[p.off.why]} since ${clock(p.off.at)}`, 'alarm');
  else if (p.quiet) add('Nothing for over a day. The phone may be off.', 'alarm');
  if (!p.last) return out;
  const n = near[p.id]?.spot === `${p.last.lat},${p.last.lon}` ? near[p.id] : null;
  if (p.place) add(`At ${p.place.name} since ${clock(p.place.since)}`);
  else if (n?.road) add(`Near ${n.road}`);
  if (n?.home && p.homeward) add(`About ${Math.max(1, Math.round(n.home.min - (Date.now() + skew - p.last.at) / 60000))} min from ${n.home.name}`);
  return out;
}
let asking = false;
/** Roads and drive times come a moment after the map, so nobody waits on them. */
async function lookNear() {
  if (asking || !people.some((p) => p.last && !p.place && !(near[p.id]?.spot === `${p.last.lat},${p.last.lon}` && near[p.id].road && (!p.homeward || near[p.id].home)))) return;
  asking = true; try { near = { ...near, ...(await api('/api/find')).near }; draw(); } catch { /* the rest still shows */ } asking = false;
}

/** Their picture if there is one, otherwise their first letter. */
function face(p, tag, more = '') {
  const d = el(tag, { className: `dot ${more}` }); d.style.background = p.color;
  if (p.photo) { d.classList.add('photo'); d.style.borderColor = p.color; d.append(el('img', { src: p.photo, alt: '' })); } else d.textContent = initial(p.name);
  return d;
}
function draw() {
  $('list').replaceChildren(...people.map((p) => {
    const info = el('span', {}, el('span', { className: 'name' }, p.name, ...battery(p)));
    info.append(...about(p));
    if (p.last) {
      info.append(el('span', { className: 'when', textContent: `${clock(p.last.at)} (${ago(p.last.at)})` }));
      const bits = [];
      if (p.last.acc) bits.push(`Within ${Math.round(p.last.acc * 3.281).toLocaleString()} ft`);
      if (bits.length) info.append(el('span', { className: 'more', textContent: bits.join(', ') }));
    } else info.append(el('span', { className: 'more', textContent: 'No check-in yet' }));
    const dot = face(p, 'span');
    const b = el('button', { className: 'person', type: 'button', disabled: !p.last }, dot, info);
    b.onclick = () => goTo(p.id);
    return el('li', {}, b);
  }));
  if (!people.length) { $('list').append(el('li', { className: 'soft', textContent: role === 'admin' ? 'Nobody is on the map yet. Add yourself first, then your family.' : 'Nobody is on the map yet.' })); if (role === 'admin') $('people').open = true; }

  const live = new Set();
  for (const p of people) {
    if (!p.last) continue;
    live.add(p.id);
    const at = [p.last.lat, p.last.lon];
    let m = markers[p.id]; const fresh = !m;
    if (!m) {
      m = markers[p.id] = { ring: L.circle(at, { weight: 1, color: p.color, fillOpacity: .1, interactive: false }).addTo(map), dot: L.marker(at, { title: p.name }).addTo(map) };
      m.box = el('div', { className: 'face' });
      m.dot.setIcon(L.divIcon({ className: '', html: m.box, iconSize: [44, 44], iconAnchor: [22, 22] }));
      const tag = el('span', { textContent: p.name });
      m.dot.bindTooltip(tag, { permanent: true, interactive: true, direction: 'bottom', offset: [0, 20], className: 'tag' });
      m.dot.getTooltip().on('click', () => goTo(p.id));   // the name works just like the dot
    }
    if (m.photo !== p.photo) { m.photo = p.photo; m.box.replaceChildren(face(p, 'div', 'pin')); }
    m.dot.setLatLng(at); m.ring.setLatLng(at).setRadius(Math.min(p.last.acc ?? 0, 3000));
    const go = el('a', { textContent: 'Open in Google Maps', target: '_blank', rel: 'noopener noreferrer', href: `https://www.google.com/maps/search/?api=1&query=${p.last.lat},${p.last.lon}` });
    m.top ??= el('div'); m.top.replaceChildren(el('b', {}, p.name, ...battery(p, true)), el('br'), ...about(p), `${clock(p.last.at)} (${ago(p.last.at)})`, el('br'), go);
    m.say ??= sayBox(p.id); m.say.hidden = p.id === me;   // nobody needs to message themselves
    if (fresh) m.dot.bindPopup(el('div', { className: 'card' }, m.top, m.say), { minWidth: 230, maxWidth: 250 });   // the once-a-minute refresh only touches the top, so typing isn't lost
    if (fresh) m.dot.on('click', () => goTo(p.id));   // after bindPopup, so its own open/close runs first
  }
  for (const id of Object.keys(markers)) if (!live.has(id)) { markers[id].dot.remove(); markers[id].ring.remove(); delete markers[id]; }
  spread();
}
/** People in the same spot sit side by side instead of on top of each other. */
function spread() {
  if (!map) return;
  const z = map.getZoom(), [near, wide, tall] = z < 9 ? [26, 62, 46] : z < 14 ? [40, 72, 62] : [54, 80, 78];
  const all = Object.entries(markers).map(([id, m]) => ({ id, m, at: map.project(m.dot.getLatLng(), z) })).sort((a, b) => a.id < b.id ? -1 : 1), groups = [];
  for (const p of all) {
    const g = groups.find((g) => g.some((q) => Math.abs(q.at.x - p.at.x) < near && Math.abs(q.at.y - p.at.y) < near));
    if (g) g.push(p); else groups.push([p]);
  }
  for (const g of groups) {
    const cx = g.reduce((s, p) => s + p.at.x, 0) / g.length, cy = g.reduce((s, p) => s + p.at.y, 0) / g.length, cols = Math.min(4, g.length);
    g.forEach((p, i) => {
      const row = Math.floor(i / 4), inRow = Math.min(4, g.length - row * 4);
      const dx = g.length < 2 ? 0 : Math.round(cx + (i % 4 - (inRow - 1) / 2) * wide - p.at.x), dy = g.length < 2 ? 0 : Math.round(cy + row * tall - p.at.y);
      p.m.box.style.transform = dx || dy ? `translate(${dx}px,${dy}px)` : '';
      const t = p.m.dot.getTooltip(); t.options.offset = L.point(dx, 20 + dy); t.update();
      const c = p.m.dot.getPopup(); if (c) { const o = L.point(dx, 7 + dy - (z >= 14 ? 14 : 0)), moved = !o.equals(c.options.offset); c.options.offset = o; if (moved && c.isOpen()) c.update(); }   // updating rebuilds it, which would stop someone mid-typing
      p.m.shift = L.point(dx, dy);
    });
  }
}
let front = null;
/** Whoever you picked comes to the front, with a ring around their picture. */
function toFront(id) { front = id; for (const [k, m] of Object.entries(markers)) { m.dot.setZIndexOffset(k === id ? 10000 : 0); m.box.classList.toggle('front', k === id); const t = m.dot.getTooltip().getElement(); if (t) t.style.zIndex = k === id ? 1 : ''; } }
/** Tapping someone, on the map or in the list, goes right to them. */
function goTo(id) { const m = markers[id]; if (!m) return; map.closePopup();
  const z = Math.max(map.getZoom(), 17); map.setView(m.dot.getLatLng(), z, { animate: false }); spread();
  map.setView(map.unproject(map.project(m.dot.getLatLng(), z).add(m.shift), z), z, { animate: false });   // centered on their picture
  toFront(id); m.dot.openPopup(); }
/** Small dots from far away, bigger up close. */
function sizeDots() { const z = map.getZoom(), c = map.getContainer().classList; c.toggle('far', z < 9); c.toggle('mid', z >= 9 && z < 14); spread(); }
/** Opens close in: on the family if anyone has checked in, otherwise on the houses, otherwise where you last looked. */
function frame(houses) {
  if (fitted) return;
  const at = people.filter((p) => p.last).map((p) => [p.last.lat, p.last.lon]);
  const pts = at.length ? at : houses.map((h) => [h.lat, h.lon]);
  if (!pts.length) return;
  map.fitBounds(pts, { padding: [70, 70], maxZoom: 17 }); fitted = true;
}
function startView() {
  try { const v = JSON.parse(localStorage.getItem('view')); if (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)) return [[v[0], v[1]], v[2]]; } catch { /* first visit */ }
  return [[39, -96], 4];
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
    const pic = el('input', { type: 'file', accept: 'image/*', hidden: true }), photo = el('button', { type: 'button', textContent: p.photo ? 'New photo' : 'Add photo' });
    const save = async (get) => { photo.disabled = true; $('addMsg').textContent = ''; try { const pick = await get(); if (pick != null) { await api('/api/people', 'PATCH', { id: p.id, photo: pick }); await load(); } } catch (e) { $('addMsg').textContent = e.message; } photo.disabled = false; };
    photo.onclick = () => pic.click(); pic.onchange = () => { const f = pic.files[0]; pic.value = ''; if (f) save(() => crop(f, p.id)); };
    const off = p.photo ? [el('button', { type: 'button', textContent: 'Adjust photo', onclick: () => save(() => adjust(p.photo, p.id)) }), el('button', { type: 'button', textContent: 'Take photo off', onclick: () => save(async () => '') })] : [];
    return line(p.name, photo, pic, ...off, link, del);
  }));
}

// ---- every building nearby, from the free FEMA "USA Structures" map ----
const BUILDINGS = 'https://services2.arcgis.com/FiaPA4ga0iQKduv3/arcgis/rest/services/USA_Structures_View/FeatureServer/0/query';
const cells = new Map(); let shapes = null;
function buildings() {
  if (!shapes) {
    map.createPane('buildings').style.zIndex = 250;
    shapes = L.geoJSON(null, { pane: 'buildings', renderer: L.canvas({ pane: 'buildings', padding: .3 }), interactive: false, style: { color: '#8a6b50', weight: 1, fillColor: '#d9bfa3', fillOpacity: 1 }, attribution: 'Buildings: <a href="https://gis-fema.hub.arcgis.com/pages/usa-structures">FEMA</a>' });
  }
  const on = map.getZoom() >= 15 && !showing?.google;
  if (on !== map.hasLayer(shapes)) on ? shapes.addTo(map) : shapes.remove();
  if (!on) return;
  const n = 2 ** 15, b = map.getBounds(), X = (lon) => Math.floor((lon + 180) / 360 * n), Y = (lat) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
  const lon = (x) => x / n * 360 - 180, lat = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;
  const want = [];
  for (let x = X(b.getWest()); x <= X(b.getEast()); x++) for (let y = Y(b.getNorth()); y <= Y(b.getSouth()); y++) if (!cells.has(`${x},${y}`)) want.push([x, y]);
  for (const [x, y] of want.slice(0, 12)) {
    const id = `${x},${y}`; cells.set(id, 1);
    const q = new URLSearchParams({ where: '1=1', geometry: [lon(x), lat(y + 1), lon(x + 1), lat(y)].map((c) => c.toFixed(6)).join(), geometryType: 'esriGeometryEnvelope', inSR: 4326, outSR: 4326, spatialRel: 'esriSpatialRelIntersects', outFields: 'BUILD_ID', geometryPrecision: 6, f: 'geojson' });
    fetch(`${BUILDINGS}?${q}`).then((r) => r.json()).then((d) => { if (!Array.isArray(d.features)) throw 0; shapes.addData(d); }).catch(() => setTimeout(() => cells.delete(id), 30000));
  }
}

// ---- houses, for everybody ----
const HOUSE = '<svg viewBox="0 0 34 34" aria-hidden="true"><path d="M17 3 2 16h4v14h22V16h4z" fill="#8f3324" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M14 30v-8h6v8z" fill="#fff"/></svg>';
function drawHouses(list) {
  homes.forEach((h) => h.remove());
  homes = map ? list.map((h) => L.marker([h.lat, h.lon], { icon: L.divIcon({ className: 'house', html: HOUSE, iconSize: [34, 34], iconAnchor: [17, 17] }), interactive: false, keyboard: false, zIndexOffset: -1000 })
    .bindTooltip(el('span', { textContent: h.name }), { permanent: true, direction: 'top', offset: [0, -16], className: 'housetag' }).addTo(map)) : [];
}

// ---- places and alerts ----
function drawPlaces() {
  rings.forEach((r) => r.remove());
  rings = map && $('places').open ? places.map((p) => L.circle([p.lat, p.lon], { radius: p.radius, color: '#22302b', weight: 2, dashArray: '5 5', fillOpacity: .06 }).bindTooltip(el('span', { textContent: p.name })).addTo(map)) : [];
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
  draft?.remove(); draftDot?.remove(); draftDot = L.circleMarker([lat, lon], { radius: 5, color: '#fff', weight: 2, fillColor: '#8f3324', fillOpacity: 1, interactive: false }).addTo(map);
  draft = L.circle([lat, lon], { radius: Number($('plSize').value), color: '#8f3324', weight: 3, interactive: false }).addTo(map);
  $('plSpot').textContent = 'Spot picked. Tap somewhere else to move it.'; $('plSpot').className = 'picked';
}
function clearDraft() { draft?.remove(); draftDot?.remove(); draft = null; $('found').replaceChildren(); $('findMsg').textContent = ''; $('plSpot').textContent = 'Find an address above, or tap the spot on the map.'; $('plSpot').className = ''; }
$('plSize').onchange = () => draft?.setRadius(Number($('plSize').value));
$('places').ontoggle = () => { drawPlaces(); if (!$('places').open) clearDraft(); else alertState(); };
$('findForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; $('findMsg').textContent = 'Looking…'; $('found').replaceChildren();
  const use = (m) => { map.setView([m.lat, m.lon], 17, { animate: false }); pick(m.lat, m.lon); $('found').replaceChildren(); $('findMsg').textContent = `${m.label}. If the circle isn't right on it, tap the exact spot on the map.`; };
  try {
    const { found } = await api('/api/find', 'POST', { q: $('addr').value });
    if (found.length === 1) use(found[0]);
    else { $('findMsg').textContent = 'Which one?'; $('found').replaceChildren(...found.map((m) => el('button', { type: 'button', textContent: m.label, onclick: () => use(m) }))); }
  } catch (x) { $('findMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
$('placeForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter; $('plMsg').textContent = '';
  if (!draft) { $('plMsg').textContent = 'Tap the spot on the map first.'; return; }
  if (b) b.disabled = true;
  try { const at = draft.getLatLng().wrap(); await api('/api/places', 'POST', { name: $('plName').value, lat: at.lat, lon: at.lng, radius: Number($('plSize').value), house: $('plHouse').checked }); $('plName').value = ''; clearDraft(); await load(); } catch (x) { $('plMsg').textContent = x.message; }
  if (b) b.disabled = false;
};
const iphone = /iphone|ipad/i.test(navigator.userAgent) || navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
// The admin gets both phones' full steps, taken from the invite page so there is only one copy to keep right.
$('steps').ontoggle = async () => {
  if (!$('steps').open || $('stepsIphone').childElementCount) return;
  try {
    $('stepsMsg').textContent = ''; const r = await fetch('/join'); if (!r.ok) throw 0;
    const page = new DOMParser().parseFromString(await r.text(), 'text/html');
    page.getElementById('quick')?.remove(); page.getElementById('hand')?.removeAttribute('hidden');
    for (const b of page.querySelectorAll('#ot, #open, .copy')) b.replaceWith(el('b', { className: 'theirs', textContent: `"${b.textContent.trim()}" button, on their page` }));
    page.getElementById('otSeen').textContent = 'It says "It worked" and shows the time.';
    for (const [from, to] of [['android', 'stepsAndroid'], ['iphone', 'stepsIphone']]) {
      const s = page.getElementById(from); s.querySelector('h2')?.remove(); for (const x of s.querySelectorAll('[id]')) x.removeAttribute('id');
      $(to).replaceChildren(...[...s.childNodes].map((n) => document.importNode(n, true)));
    }
  } catch { $('stepsMsg').textContent = "Couldn't load the steps. Close this and open it again."; }
};
const droid = /android/i.test(navigator.userAgent);
const how = (which) => { $('howAndroid').hidden = which !== 'android'; $('howIphone').hidden = which !== 'iphone'; for (const b of $('pickPhone').children) b.setAttribute('aria-pressed', b.dataset.phone === which); };
$('pickPhone').hidden = droid || iphone; how(droid ? 'android' : iphone ? 'iphone' : ''); for (const b of $('pickPhone').children) b.onclick = () => how(b.dataset.phone);
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const current = async () => canPush ? (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() : null;
async function alertState() {
  if (!canPush) { $('alerts').disabled = true; $('alertMsg').textContent = iphone ? 'On iPhone, this only works from the Home Screen. In Safari, tap Share, then Add to Home Screen. Open the map from that new icon, sign in, and come back here.' : "This browser can't show alerts. Try Chrome."; return; }
  const on = Notification.permission === 'granted' && !!(await current());
  $('alerts').textContent = on ? 'Turn off alerts here' : 'Turn on alerts here'; $('alerts').dataset.on = on ? '1' : ''; $('nightRow').hidden = !on;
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
      await api('/api/notify', 'POST', { subscription: s.toJSON(), me, tz, hours });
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
  const q = qrcode(0, 'M'); q.addData(url); q.make();
  const qr = el('div', { className: 'qr', innerHTML: q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) });
  qr.setAttribute('role', 'img'); qr.setAttribute('aria-label', `Code that opens ${name}'s invite link`);
  $('invite').replaceChildren(el('h2', { textContent: `${name}'s invite link` }),
    el('p', { textContent: `Send this only to ${name}. Opening it on their phone shows them how to set it up. If the phone is here with you, point its camera at this square and tap the link that pops up.` }), qr,
    el('p', { className: 'link', textContent: url }), acts, el('p', { className: 'small soft', textContent: "It's shown once. If you lose it, make a new one below." }));
  $('invite').hidden = false; $('invite').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---- short messages, sent as alerts ----
const NOTES = [["On my way", "I'm on my way."], ["I'm here", "I'm here."], ['Running late', "I'm running late."], ['Call me', 'Call me when you can.']];
let me = null;   // who uses this device; asked once, then remembered
try { me = localStorage.getItem('me'); } catch { /* asked again next time */ }
const nameOf = (id) => people.find((p) => p.id === id)?.name;
async function iAm(id) {
  me = id; try { localStorage.setItem('me', id); } catch { /* fine */ }
  if (role === 'admin') await api('/api/message', 'PUT', { me: id });   // so the admin's other devices know too
  await keepAlerts(); draw(); drawNote();
}
/** "Which one is you?", only ever asked once on a device. */
function askMe(box, then) {
  const msg = el('p', { className: 'bad' });
  box.replaceChildren(el('p', {}, el('b', { textContent: 'Which one is you?' })), el('div', { className: 'row' }, ...[...people].sort((a, b) => a.name.localeCompare(b.name)).map((p) => el('button', { type: 'button', textContent: p.name, onclick: async () => {
    try { await iAm(p.id); box.replaceChildren(); await then?.(); } catch (e) { msg.textContent = e.message; } } }))), msg);
}
/** The buttons and box for messaging one person, or 'all'. */
function sayBox(to) {
  const msg = el('p', { className: 'said' }), ask = el('div'), text = el('input', { maxLength: 150, autocomplete: 'off', placeholder: 'Type a message' }), box = el('div', { className: 'say' });
  text.setAttribute('aria-label', 'Message'); msg.setAttribute('role', 'status');
  const send = async (t, typed) => {
    if (!nameOf(me)) { msg.textContent = ''; askMe(ask, () => to === me ? null : send(t, typed)); return; }
    const buttons = box.querySelectorAll('button'); for (const b of buttons) b.disabled = true; msg.textContent = 'Sending…';
    try {
      const mine = await current().catch(() => null), r = await api('/api/message', 'POST', { from: me, to, text: t, skip: mine?.endpoint });
      msg.textContent = to === 'all' ? 'Sent to everybody with alerts on.' : r.only ? `Sent to ${nameOf(to)}.` : `Sent. Everybody with alerts on can see it, because no phone is marked as ${nameOf(to)}'s yet.`; if (typed) text.value = '';
    } catch (e) { msg.textContent = e.message; }
    for (const b of buttons) b.disabled = false;
  };
  const form = el('form', { className: 'sayrow' }, text, el('button', { className: 'main', textContent: 'Send' }));
  form.onsubmit = (e) => { e.preventDefault(); const t = text.value.trim(); if (t) send(t, true); };
  box.append(el('div', { className: 'quick' }, ...NOTES.map(([label, t]) => el('button', { type: 'button', textContent: label, onclick: () => send(t) }))), form, ask, msg);
  return box;
}
$('noteAll').append(sayBox('all'));
function drawNote() {
  $('note').hidden = !people.length; const n = nameOf(me); $('nMe').hidden = !n;
  $('nMe').replaceChildren(`Messages from this device say they're from ${n}. `, el('button', { type: 'button', className: 'plain', textContent: 'Not you?', onclick: () => askMe($('nMe')) }));
}

// ---- help ----
const nap = (ms) => new Promise((r) => setTimeout(r, ms));
/** Where this phone is right now, if it says so within a few seconds. A call for help doesn't wait longer than that. */
const here = () => Promise.race([nap(8000), new Promise((r) => navigator.geolocation ? navigator.geolocation.getCurrentPosition((p) => r({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }), () => r(null), { enableHighAccuracy: true, timeout: 7500, maximumAge: 30000 }) : r(null))]);
$('help').onclick = () => {
  const box = $('helpAsk'); $('helpMsg').textContent = '';
  const confirm = () => {
    const yes = el('button', { type: 'button', className: 'main', textContent: 'Yes, tell everybody' }), no = el('button', { type: 'button', textContent: 'Cancel', onclick: () => box.replaceChildren() });
    yes.onclick = async () => {
      yes.disabled = no.disabled = true; $('helpMsg').textContent = 'Finding you…'; const spot = await here(); $('helpMsg').textContent = 'Sending…';
      try { const mine = await current().catch(() => null), r = await api('/api/help', 'POST', { id: me, ...spot, skip: mine?.endpoint }); box.replaceChildren(); await load(); $('helpMsg').textContent = r.sent ? `Sent to ${r.sent} ${r.sent === 1 ? 'device' : 'devices'}.` : r.repeat ? 'Already sent a moment ago.' : "It's on the map, but nobody else has alerts turned on. Call someone."; }
      catch (e) { $('helpMsg').textContent = `${e.message} Call someone instead.`; yes.disabled = no.disabled = false; }
    };
    box.replaceChildren(el('p', {}, el('b', { textContent: "Send everybody an alert with where you are?" })), el('div', { className: 'row' }, yes, no), el('p', { className: 'small' }, 'This only tells your family. In an emergency, ', el('a', { href: 'tel:911', textContent: 'call 911' }), '.'));
  };
  if (nameOf(me)) confirm(); else askMe(box, confirm);
};
function drawHelp() {
  const calling = people.filter((p) => p.help); $('helpBox').hidden = !people.length;
  $('sos').replaceChildren(...calling.map((p) => {
    const msg = el('p'), h = p.help, ok = el('button', { type: 'button', textContent: p.id === me ? "I'm OK now" : `${p.name} is OK` });
    twice(ok, 'Tap again to end it', msg, async () => { await api('/api/help', 'POST', { id: p.id, clear: true, skip: (await current().catch(() => null))?.endpoint }); await load(); });
    const acts = [ok]; if (h.lat != null) acts.unshift(el('button', { type: 'button', textContent: 'Show me', onclick: () => seeHelp(p) }), el('a', { className: 'btn', target: '_blank', rel: 'noopener noreferrer', textContent: 'Google Maps', href: `https://www.google.com/maps/search/?api=1&query=${h.lat},${h.lon}` }));
    return el('div', { className: 'sos' }, el('h2', { textContent: `${p.name} needs help` }), el('p', { textContent: `Asked at ${clock(h.at)} (${ago(h.at)}).${h.lat == null ? ' No location. Call them.' : h.fresh ? '' : ' This is their last spot from before that.'}` }), el('div', { className: 'row' }, ...acts), msg);
  }));
  const on = calling.find((p) => p.help.lat != null);
  if (!on) { sosDot?.remove(); sosDot = null; } else { sosDot ??= L.marker([0, 0], { icon: L.divIcon({ className: '', html: el('div', { className: 'beacon' }), iconSize: [70, 70], iconAnchor: [35, 35] }), interactive: false, keyboard: false, zIndexOffset: -500 }).addTo(map); sosDot.setLatLng([on.help.lat, on.help.lon]); }
}
function seeHelp(p) { map.closePopup(); map.setView([p.help.lat, p.help.lon], 17, { animate: false }); }
/** Opens whoever an alert was about. */
function see(id) { const p = people.find((x) => x.id === id); if (!p) return; if (p.help?.lat != null) seeHelp(p); else goTo(id); }
navigator.serviceWorker?.addEventListener('message', async (e) => { if (e.data && 'see' in e.data) { await tryLoad(); see(e.data.see); } });
function seeLink() { const id = /^#see=([0-9a-f]{8})$/.exec(location.hash)?.[1]; if (id) { history.replaceState(null, '', '/'); see(id); } }
addEventListener('hashchange', seeLink);

// ---- one-hour links ----
$('shareGo').onclick = () => {
  const make = async () => {
    $('shareGo').disabled = true; $('shareMsg').textContent = '';
    try {
      const { token, until } = await api('/api/share', 'POST', { id: me }), url = `${location.origin}/spot#${token}`, copy = el('button', { type: 'button', textContent: 'Copy link' }), acts = el('div', { className: 'row' }, copy);
      copy.onclick = async () => { try { await navigator.clipboard.writeText(url); copy.textContent = 'Copied'; } catch { copy.textContent = 'Press and hold the link'; } };
      if (navigator.share) acts.prepend(el('button', { type: 'button', className: 'main', textContent: 'Send it', onclick: () => navigator.share({ text: `Here's where I am until ${clock(until)}:`, url }).catch(() => {}) }));
      $('shareOut').replaceChildren(el('p', { className: 'link', textContent: url }), acts); await load();
    } catch (e) { $('shareMsg').textContent = e.message; } $('shareGo').disabled = false;
  };
  if (nameOf(me)) make(); else askMe($('shareAsk'), make);
};
function drawShares() {
  $('shareBox').hidden = !people.length;
  $('shareList').replaceChildren(...shares.map((s) => el('div', { className: 'manage' }, el('span', { textContent: `${nameOf(s.id)}, until ${clock(s.until)}` }), el('button', { type: 'button', textContent: 'Stop', onclick: async () => { try { await api('/api/share', 'DELETE', { sid: s.sid }); $('shareOut').replaceChildren(); await load(); } catch (e) { $('shareMsg').textContent = e.message; } } }))));
}

// ---- overnight ----
const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
let hours = { from: 22, to: 7 }; try { const h = JSON.parse(localStorage.getItem('night')); if (h === false || Number.isInteger(h?.from) && Number.isInteger(h?.to)) hours = h; } catch { /* the usual hours */ }
for (const id of ['nightFrom', 'nightTo']) $(id).append(...Array.from({ length: 24 }, (_, h) => el('option', { value: h, textContent: `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}` })));
const drawNight = () => { $('nightOn').checked = hours !== false; $('nightHours').hidden = hours === false; if (hours) { $('nightFrom').value = hours.from; $('nightTo').value = hours.to; } }; drawNight();
$('nightOn').onchange = $('nightFrom').onchange = $('nightTo').onchange = async () => {
  hours = $('nightOn').checked ? { from: Number($('nightFrom').value || 22), to: Number($('nightTo').value || 7) } : false;
  try { localStorage.setItem('night', JSON.stringify(hours)); } catch { /* lasts for this visit */ }
  drawNight(); await keepAlerts();
};

let alertsKept = false;
/** Keeps this device's alerts working after a password change or a new sign-in. */
async function keepAlerts() { try { const s = await current(); if (s && Notification.permission === 'granted') await api('/api/notify', 'POST', { subscription: s.toJSON(), me, tz, hours, quiet: true }); } catch { /* the button still works */ } }
$('famAlerts').ontoggle = () => { if ($('famAlerts').open) alertState(); };
const pics = new Map();   // photos already fetched on this visit
async function load() {
  let d = await api('/api/people');
  if (d.people?.some((p) => p.photoV && !pics.has(p.photoV))) d = await api('/api/people?photos=1');
  for (const p of d.people ?? []) { if (d.photos?.[p.id] && p.photoV) pics.set(p.photoV, d.photos[p.id]); p.photo = pics.get(p.photoV) ?? null; }
  if (d.role === 'setup') { $('login').hidden = true; $('app').hidden = true; $('setup').hidden = false; $('sAdmin').focus(); return; }
  role = d.role; places = d.places ?? []; $('admin').hidden = role !== 'admin'; $('famAlerts').hidden = role !== 'family';
  if (role === 'family') $('famAlerts').append($('alertBlock')); else $('places').querySelector('summary').after($('alertBlock'));
  if (d.me) me = d.me;
  if (!alertsKept) { alertsKept = true; keepAlerts(); }
  skew = d.now - Date.now();
  people = d.people.sort((a, b) => (b.last?.at ?? 0) - (a.last?.at ?? 0));
  if ($('app').hidden) {
    $('login').hidden = true; $('setup').hidden = true; $('app').hidden = false;
    if (!map) {
      map = L.map('map', { maxZoom: 20, minZoom: 3, worldCopyJump: true }).setView(...startView());
      layers = { map: streets() };
      map.on('moveend', () => { const c = map.getCenter(); try { localStorage.setItem('view', JSON.stringify([c.lat, c.lng, map.getZoom()])); } catch { /* fine */ } clearTimeout(credits.t); credits.t = setTimeout(credits, 600); buildings(); });
      map.on('zoomend', sizeDots); sizeDots();
      show(layers.map);
      map.on('click', (e) => { if (role === 'admin' && $('places').open) pick(e.latlng.lat, e.latlng.lng); });
    }
    try { sat = localStorage.getItem('sat') === '1'; } catch { /* fine */ }
    useKey(d.mapKey).catch((e) => { $('status').textContent = role === 'admin' ? e.message : 'Showing the backup map.'; });
    map.invalidateSize(); clearInterval(timer); timer = setInterval(tick, 60000);
  }
  shares = d.shares ?? []; draw(); drawHelp(); drawShares(); drawTimer(d.watch); drawNote(); drawHouses(d.houses ?? []); frame(d.houses ?? []); if (role === 'admin') { drawManage(); drawPlaces(); }
  seeLink(); lookNear();
  if (!/^(Google|Couldn't reach Google|Showing)/.test($('status').textContent)) $('status').textContent = `Updated ${clock(Date.now())}`;
}
/** Only the admin sees whether the timer is running. */
function drawTimer(w) {
  if (!w) return; const on = w.at && Date.now() + skew - w.at < 2 * 36e5; $('timerHow').hidden = Boolean(on);
  $('timerMsg').textContent = on ? 'Running. It looks for tornado warnings where anyone is, and for phones that have gone quiet.' : w.at ? `Stopped. It last ran ${clock(w.at)}.` : 'Not running yet.';
  $('timerCmd').textContent = `curl -fsS -m 60 -o /dev/null -X POST -H 'x-watch: ${w.key}' ${location.origin}/api/watch`;
}
/** A crisp drawn map. Phones too old for it get the plain picture version. */
function streets() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) throw 0;
    maplibregl.setWorkerUrl('/maplibre/maplibre-gl-csp-worker.js');
    return L.maplibreGL({ style: DAY, attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' });
  } catch { return L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }); }
}
// ---- Google Maps, once the admin has added a key ----
const G = 'https://tile.googleapis.com';
let mapKey = null, sat = false, logo = null, showing = null, credit = '';
async function googleSession(key, type) {
  const slot = `gs-${type}-${key.slice(-8)}`;
  try { const s = JSON.parse(localStorage.getItem(slot)); if (s && s.expiry * 1000 > Date.now() + 36e5) return s.session; } catch { /* make a new one */ }
  let r; try {
    r = await fetch(`${G}/v1/createSession?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
      mapType: type, language: 'en-US', region: 'US', scale: 'scaleFactor2x', highDpi: true, ...(type === 'satellite' && { layerTypes: ['layerRoadmap'], overlay: false }) }) });
  } catch { throw new Error("Couldn't reach Google. Check your internet and try again."); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.session) throw new Error(`Google said no: ${d.error?.message ?? r.status}`);
  try { localStorage.setItem(slot, JSON.stringify({ session: d.session, expiry: Number(d.expiry) })); } catch { /* fine */ }
  return d.session;
}
async function googleLayer(key, type) {
  const session = await googleSession(key, type);
  const l = L.tileLayer(`${G}/v1/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(key)}`, { maxZoom: 21, maxNativeZoom: 21 });
  let misses = 0;
  l.google = { session, key, type };
  l.on('tileload', () => { misses = 0; });
  l.on('tileerror', () => { if (++misses === 12) { localStorage.removeItem(`gs-${type}-${key.slice(-8)}`); useKey(null); $('status').textContent = "Google's map isn't available right now, so this is the backup map."; } });
  return l;
}
/** Google's rules: its name on the map and the current photo credits. */
async function credits() {
  const g = showing?.google; if (!g) return;
  const b = map.getBounds(), q = new URLSearchParams({ session: g.session, key: g.key, zoom: Math.round(map.getZoom()), north: Math.min(b.getNorth(), 85), south: Math.max(b.getSouth(), -85), east: Math.min(b.getEast(), 180), west: Math.max(b.getWest(), -180) });
  const d = await fetch(`${G}/tile/v1/viewport?${q}`).then((r) => r.json()).catch(() => ({}));
  if (showing?.google !== g || !d.copyright) return;
  if (credit) map.attributionControl.removeAttribution(credit);
  credit = Object.assign(document.createElement('i'), { textContent: d.copyright }).innerHTML; map.attributionControl.addAttribution(credit);
}
function show(layer) {
  if (showing === layer) return;
  showing?.remove(); showing = layer; layer.addTo(map); layer.bringToBack?.();
  if (credit) { map.attributionControl.removeAttribution(credit); credit = ''; }
  logo?.remove(); logo = null;
  map.attributionControl.setPrefix(layer.google ? false : '<a href="https://leafletjs.com">Leaflet</a>');
  if (layer.google) {
    logo = L.control({ position: 'bottomleft' });
    logo.onAdd = () => el('div', { className: `gmaps${layer.google.type === 'roadmap' ? ' plain' : ''}`, textContent: 'Google Maps' });
    logo.addTo(map); credits();
  }
  buildings(); drawTint();
}
async function useKey(key) {
  if (key === mapKey) return;
  mapKey = key; layers.sat = layers.road = null; $('sat').hidden = true; show(layers.map);
  if (!key) return;
  const [road, photo] = await Promise.all([googleLayer(key, 'roadmap'), googleLayer(key, 'satellite')]);
  if (mapKey !== key) return;
  layers.road = road; layers.sat = photo; $('sat').hidden = false; flip(sat);
}
function flip(on) {
  sat = on; show(on && layers.sat || layers.road || layers.map);
  $('sat').textContent = on ? 'Street map' : 'Satellite'; $('sat').setAttribute('aria-pressed', on);
  try { localStorage.setItem('sat', on ? '1' : '0'); } catch { /* fine */ }
}
// Dark at night the way the phone is, unless you've picked one yourself.
const dim = matchMedia('(prefers-color-scheme: dark)'); let tint = null; try { tint = localStorage.getItem('tint'); } catch { /* follows the phone */ }
const isDark = () => tint ? tint === 'dark' : dim.matches;
function drawTint() { const on = isDark() && !showing?.google; $('map').classList.toggle('night', on); $('map').classList.toggle('pictures', !showing?.getMaplibreMap); if (!showing?.google && (on || showing?.night)) paint(showing, on); $('tint').hidden = Boolean(showing?.google); $('tint').textContent = isDark() ? 'Light map' : 'Dark map'; }
dim.addEventListener?.('change', drawTint);
$('tint').onclick = () => { const next = isDark() ? 'light' : 'dark'; tint = next === (dim.matches ? 'dark' : 'light') ? null : next; try { if (tint) localStorage.setItem('tint', tint); else localStorage.removeItem('tint'); } catch { /* fine */ } drawTint(); };
$('siteName').textContent = `${location.origin}/*`;
$('keyForm').onsubmit = async (e) => {
  e.preventDefault(); const b = e.submitter, key = $('mapKey').value.trim(); if (b) b.disabled = true; $('keyMsg').textContent = 'Checking with Google…';
  try {
    if (key) await googleSession(key, 'satellite');
    await api('/api/places', 'PUT', { mapKey: key }); $('mapKey').value = ''; await useKey(key || null); if (key) flip(true);
    $('keyMsg').textContent = key ? 'Saved. Google Maps is on for everyone.' : 'Google Maps is off.';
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
