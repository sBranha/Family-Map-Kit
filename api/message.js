import { ApiError } from '../lib/core.js';
import { adminChange, hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { read } from '../lib/store.js';

/** A short note from one person to another, sent as an alert to that person's devices, or to everybody until those are known. Nothing is saved. */
export const POST = wrap(async (request) => {
  hasCookie(request);
  const b = await readBody(request), state = await read(); requireRole(request, state, 'admin', 'family');
  const who = (id) => typeof id === 'string' && Object.hasOwn(state.people, id) ? state.people[id].name : null;
  const from = who(b.from), to = b.to === 'all' ? 'everybody' : who(b.to);
  if (!from) throw new ApiError(400, 'Pick who you are first.');
  if (!to) throw new ApiError(400, 'Pick who it goes to.');
  const text = String(b.text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  if (!text) throw new ApiError(400, 'Type a message first.');
  if (text.length > 150) throw new ApiError(400, 'Keep it under 150 letters.');
  const others = (state.push?.subs ?? []).filter((s) => s.endpoint !== b.skip);   // not back to the phone it came from
  const theirs = others.filter((s) => s.who === b.to), subs = theirs.length ? theirs : others;   // just their own devices, once those are known
  if (!subs.length) throw new ApiError(409, 'Nobody else has alerts turned on yet, so it had nowhere to go.');
  const sent = await sendAll({ ...state.push, subs }, new URL(request.url).origin, [{ title: from, body: `Hey ${to}, ${text}`, who: b.from }]);
  if (!sent) throw new ApiError(502, "It didn't go through. Try again in a minute.");
  return json({ ok: true, sent, only: theirs.length > 0 });
});
/** Which person the admin is, so none of the admin's devices have to ask. */
export const PUT = wrap(async (request) => {
  const { me } = await readBody(request);
  await adminChange(request, (s) => {
    if (typeof me !== 'string' || !Object.hasOwn(s.people, me)) throw new ApiError(404, 'That person is not on the map.');
    if (s.adminId === me) return { saved: false }; s.adminId = me;
  });
  return json({ ok: true });
});
