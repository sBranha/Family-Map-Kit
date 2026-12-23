import { ApiError } from '../lib/core.js';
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
