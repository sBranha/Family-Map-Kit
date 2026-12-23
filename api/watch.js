import { ApiError, safeEqual, usageAt, watch, watchKey, WRITE_BUDGET } from '../lib/core.js';
import { json, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { read, update } from '../lib/store.js';

let get = (url) => fetch(url, { headers: { 'user-agent': 'Family-Map/1.2 (private family map)', accept: 'application/geo+json' }, signal: AbortSignal.timeout(9000) });
export const setWeather = (f) => { get = f; };   // tests only
/** Every tornado warning in the country, so nobody's location is ever sent to the weather service. */
async function tornadoes() {
  try {
    const r = await get('https://api.weather.gov/alerts/active?event=Tornado%20Warning'); if (!r.ok) throw new Error(r.status);
    return (await r.json()).features.filter((f) => f.geometry && f.properties.status === 'Actual' && f.properties.messageType !== 'Cancel').map((f) => ({
      id: /\.(\w{4}\.TO\.W\.\d{4})\./.exec(f.properties.parameters?.VTEC?.[0] ?? '')?.[1] ?? f.properties.id, until: Date.parse(f.properties.ends ?? f.properties.expires), area: f.geometry }));
  } catch (e) { console.error('weather service:', e?.message); return null; }
}
/** Called every couple of minutes by a timer: tornado warnings, and phones that went quiet. */
export const POST = wrap(async (request) => {
  const state = await read(), key = watchKey(state, process.env);
  if (!key || !safeEqual(request.headers.get('x-watch') ?? '', key)) throw new ApiError(401, 'Not the timer.');
  const now = Date.now(), storms = await tornadoes(); let push, notes = [];
  if (watch(structuredClone(state), now, storms).saved !== false && usageAt(state, now).writes < WRITE_BUDGET)
    notes = (await update((s) => { const out = watch(s, now, storms); push = s.push && structuredClone(s.push); return out; }, now)).notes;
  const sent = await sendAll(push, new URL(request.url).origin, notes);
  return json({ ok: true, storms: storms?.length ?? null, sent });
});
