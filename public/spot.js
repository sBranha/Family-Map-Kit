// What someone outside the family sees from a one-hour link: one person, nothing else.
import { DAY, paint } from '/mapstyle.js';
const $ = (id) => document.getElementById(id), token = location.hash.slice(1);
const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
let map, dot, ring, timer, layer;
function start(at) {
  map = L.map('map', { maxZoom: 20, minZoom: 3 }).setView(at, 16);
  try { if (!document.createElement('canvas').getContext('webgl2')) throw 0; maplibregl.setWorkerUrl('/maplibre/maplibre-gl-csp-worker.js');
    layer = L.maplibreGL({ style: DAY, attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> &copy; <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
  } catch { L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map); }
  const dark = matchMedia('(prefers-color-scheme: dark)'), tint = () => { $('map').classList.toggle('night', dark.matches); $('map').classList.toggle('pictures', !layer); if (dark.matches || layer?.night) paint(layer, dark.matches); }; tint(); dark.addEventListener?.('change', tint);
}
function end(text) { clearInterval(timer); map?.remove(); map = null; $('map').replaceChildren(); $('who').textContent = text; $('when').textContent = 'Ask for a new one if you still need it.'; $('go').hidden = true; }
async function look() {
  let r, d; try { r = await fetch('/api/share', { method: 'PUT', cache: 'no-store', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }); d = await r.json(); } catch { $('when').textContent = 'No connection. Trying again in a minute.'; return; }
  if (r.status === 410) return end('This link has ended'); if (!r.ok) { $('when').textContent = d.message; return; }
  $('who').textContent = `Where ${d.name} is`; document.title = `Where ${d.name} is`;
  if (!d.last) { $('when').textContent = `${d.name} hasn't checked in yet.`; return; }
  const at = [d.last.lat, d.last.lon], m = Math.max(0, Math.round((d.now - d.last.at) / 60000));
  $('when').textContent = `Last seen here at ${time(d.last.at)} (${m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} hr ago`}). This link works until ${time(d.until)}.`;
  $('go').hidden = false; $('go').replaceChildren(Object.assign(document.createElement('a'), { href: `https://www.google.com/maps/search/?api=1&query=${at.join()}`, target: '_blank', rel: 'noopener noreferrer', textContent: 'Open in Google Maps' }));
  if (!map) start(at);
  if (!dot) {
    const f = document.createElement('div'); f.className = 'dot pin'; f.style.background = d.color; if (d.photo) { f.classList.add('photo'); f.append(Object.assign(new Image(), { src: d.photo, alt: '' })); } else f.textContent = [...d.name][0].toUpperCase();
    const box = document.createElement('div'); box.className = 'face'; box.append(f);
    dot = L.marker(at, { icon: L.divIcon({ className: '', html: box, iconSize: [44, 44], iconAnchor: [22, 22] }), interactive: false }).addTo(map); ring = L.circle(at, { weight: 1, color: d.color, fillOpacity: .1, interactive: false }).addTo(map);
  } else if (dot.getLatLng().distanceTo(at) > 1) map.panTo(at);
  dot.setLatLng(at); ring.setLatLng(at).setRadius(Math.min(d.last.acc ?? 0, 3000));
}
if (!token) end('This link is missing its end'); else { look(); timer = setInterval(() => { if (!document.hidden) look(); }, 60000); document.addEventListener('visibilitychange', () => { if (!document.hidden && timer) look(); }); }
