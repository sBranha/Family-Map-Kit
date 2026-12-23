import { ApiError, checkIn, meters, personByKey } from '../lib/core.js';
import { json, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { read, update } from '../lib/store.js';

// Check-ins from the free OwnTracks app on iPhones. The person's own key is the password.
// The app keeps anything it couldn't send and sends it later, oldest first, so spots are judged by when they were seen.
const DAY = 864e5, NOTHING = () => json([]);
export const POST = wrap(async (request) => {
  const b64 = /^Basic\s+([A-Za-z0-9+/=]{1,400})$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  const key = b64 ? Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':') : '';
  if (!/^fm_/.test(key)) throw new ApiError(401, 'This phone needs to be set up again from its invite link.');
  const text = await request.text();
  if (text.length > 20000) return NOTHING();
  let b = null; try { b = JSON.parse(text); } catch { /* an empty note, nothing to do */ }
  if (b?._type !== 'location') { personByKey(await read(), key); return NOTHING(); }
  const now = Date.now(), seen = Number(b.tst) * 1000, byHand = b.t === 'u';
  let push;
  const { events = [] } = await update((state) => {
    const { person } = personByKey(state, key), last = person.last;
    if (!(seen > now - DAY) || seen > now + 10 * 60000) return { saved: false };   // too old to matter, or a broken clock
    if (last && seen <= last.at) return { saved: false };
    // Phones send a "still here" note now and then. Only keep it if it says something new.
    if (last && !byHand && seen - last.at < 60 * 60000 && (b.bs === undefined || (b.bs === 2 || b.bs === 3) === (last.charging === true)) && meters(last.lat, last.lon, b.lat, b.lon) < 100) return { saved: false };
    const out = checkIn(state, key, { lat: b.lat, lon: b.lon, acc: b.acc, battery: b.batt, charging: b.bs === 2 || b.bs === 3, at: seen, via: 'owntracks', auto: !byHand }, now, seen);
    push = state.push && structuredClone(state.push);
    return out;
  }, now);
  if (events.length) await sendAll(push, new URL(request.url).origin, events);
  return NOTHING();
});
