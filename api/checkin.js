import { checkIn, personByKey, phoneStatus, setPhoto, usageAt, ApiError, WRITE_HARD_STOP } from '../lib/core.js';
import { json, keyOf, readBody, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { read, update } from '../lib/store.js';

// Everything here works with one person's own key and can only touch that person's own spot.
export const POST = wrap(async (request) => {
  const body = await readBody(request);
  const now = Date.now();
  let push;
  const { events = [], ...r } = await update((state) => {
    const out = checkIn(state, keyOf(request, body), body, now);
    push = state.push && structuredClone(state.push);
    return out;
  }, now);
  if (events.length) await sendAll(push, new URL(request.url).origin, events);
  return json({ ok: true, ...r, message: r.saved ? `Sent. ${r.name} is on the family map.` : `Already sent a moment ago, ${r.name}.` });
});
export const GET = wrap(async (request) => {
  const { person } = personByKey(await read(), keyOf(request));
  return json({ ok: true, name: person.name, photo: person.photo ?? null, last: person.last && { at: person.last.at, via: person.last.via } });
});
/** Your own photo, and nobody else's. */
export const PUT = wrap(async (request) => {
  const body = await readBody(request, 26000), key = keyOf(request, body);
  await update((state) => {
    const { id } = personByKey(state, key);
    if (usageAt(state, Date.now()).writes >= WRITE_HARD_STOP) throw new ApiError(503, 'The free storage limit for this month is used up. Try again next month.');
    setPhoto(state, id, body.photo);
  });
  return json({ ok: true, message: body.photo ? 'Your photo is on the family map.' : 'Your photo is off.' });
});
export const DELETE = wrap(async (request) => {
  const key = keyOf(request);
  await update((state) => {
    const { person } = personByKey(state, key);
    if (!person.last) return { saved: false };
    if (usageAt(state, Date.now()).writes >= WRITE_HARD_STOP + 50) throw new ApiError(503, 'Try again next month.');
    person.last = null; person.inside = []; delete person.since; delete person.homeward;
  });
  return json({ ok: true, message: 'Your spot is off the map.' });
});
/** The Android app says when check-ins are paused, location is off, or the battery is low. No location is sent here. */
export const PATCH = wrap(async (request) => {
  const body = await readBody(request), now = Date.now(); let push;
  const { events = [] } = await update((state) => {
    const out = phoneStatus(state, keyOf(request, body), body, now);
    if (usageAt(state, now).writes >= WRITE_HARD_STOP) return { saved: false };
    push = state.push && structuredClone(state.push); return out;
  }, now);
  if (events.length) await sendAll(push, new URL(request.url).origin, events);
  return json({ ok: true });
});
