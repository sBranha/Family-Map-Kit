import { ApiError, homeOf, meters, publicPeople } from '../lib/core.js';
import { hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { read } from '../lib/store.js';

// Address search for the admin. US Census knows rural house numbers; OpenStreetMap knows stores, churches and places by name.
const ask = async (url) => {
  try { const r = await fetch(url, { headers: { 'user-agent': 'Family-Map/1.1 (private family map)', 'accept-language': 'en' }, signal: AbortSignal.timeout(8000) }); return r.ok ? await r.json() : null; } catch { return null; }
};
const tidy = (s) => s.toLowerCase().replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()).replace(/, ([a-z]{2}), /i, (_, st) => `, ${st.toUpperCase()} `);

export const POST = wrap(async (request) => {
  hasCookie(request); requireRole(request, await read(), 'admin');
  const { q } = await readBody(request), text = String(q ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
  if (text.length < 3) throw new ApiError(400, 'Type an address or a place first.');
  const enc = encodeURIComponent(text);
  const [census, osm] = await Promise.all([
    /\d/.test(text) ? ask(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${enc}&benchmark=Public_AR_Current&format=json`) : null,
    ask(`https://nominatim.openstreetmap.org/search?q=${enc}&format=jsonv2&limit=4`),
  ]);
  const found = [
    ...(census?.result?.addressMatches ?? []).slice(0, 3).map((m) => ({ label: tidy(m.matchedAddress), lat: m.coordinates.y, lon: m.coordinates.x })),
    ...(Array.isArray(osm) ? osm : []).map((m) => ({ label: m.display_name.split(', ').slice(0, 5).join(', '), lat: +m.lat, lon: +m.lon })),
  ].filter((m) => Number.isFinite(m.lat) && Number.isFinite(m.lon)).slice(0, 5);
  if (!found.length) throw new ApiError(census || osm ? 404 : 502, census || osm ? "Couldn't find that. Add the town and state, or tap the spot on the map." : "The address search isn't answering right now. Tap the spot on the map instead.");
  return json({ ok: true, found });
});

// The nearest road and town, and the drive home. Looked up only while someone is looking at the map, and only the bare spot is sent, never a name.
const cache = new Map(); let last = 0;
let get = (url) => fetch(url, { headers: { 'user-agent': 'Family-Map/1.2 (private family map)', 'accept-language': 'en' }, signal: AbortSignal.timeout(6000) });
export const setLookup = (f) => { get = f; };   // tests only
async function once(k, url, pick) {
  if (cache.has(k)) return cache.get(k);
  const wait = last + 1050 - Date.now(); last = Math.max(Date.now(), last + 1050); if (wait > 0) await new Promise((r) => setTimeout(r, wait));   // these free services ask for one at a time
  try { const r = await get(url); if (!r.ok) return null; const v = pick(await r.json()); if (cache.size > 500) cache.clear(); cache.set(k, v); return v; } catch { return null; }
}
export const GET = wrap(async (request) => {
  hasCookie(request); const state = await read(); requireRole(request, state, 'admin', 'family');
  const home = homeOf(state), near = {}; let left = 6;
  for (const p of publicPeople(state).filter((p) => p.last && !p.place).sort((a, b) => b.last.at - a.last.at)) {
    if (left-- <= 0) break;
    const { lat, lon } = p.last, la = lat.toFixed(3), lo = lon.toFixed(3), out = near[p.id] = { spot: `${lat},${lon}` };
    out.road = await once(`r${la},${lo}`, `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=jsonv2&zoom=17`, ({ address: a = {} }) => [a.road, a.city ?? a.town ?? a.village ?? a.hamlet ?? a.county].filter(Boolean).join(', ') || null);
    if (p.homeward && home) {
      const secs = await once(`h${la},${lo},${home.lat},${home.lon}`, `https://routing.openstreetmap.de/routed-car/route/v1/driving/${lon},${lat};${home.lon},${home.lat}?overview=false`, (d) => d.routes?.[0]?.duration ?? null);
      out.home = { name: home.name, min: Math.max(1, Math.round((secs ?? meters(lat, lon, home.lat, home.lon) * 1.35 / 18) / 60)) };
    }
  }
  return json({ ok: true, near });
});
