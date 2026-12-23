import { ApiError } from '../lib/core.js';
import { hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { read } from '../lib/store.js';

/** A short note from one person to another, sent as an alert to everybody who has alerts on. Nothing is saved. */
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
  const subs = (state.push?.subs ?? []).filter((s) => s.endpoint !== b.skip);   // not back to the phone it came from
  if (!subs.length) throw new ApiError(409, 'Nobody else has alerts turned on yet, so it had nowhere to go.');
  const sent = await sendAll({ ...state.push, subs }, new URL(request.url).origin, [{ title: from, body: `Hey ${to}, ${text}` }]);
  if (!sent) throw new ApiError(502, "It didn't go through. Try again in a minute.");
  return json({ ok: true, sent });
});
