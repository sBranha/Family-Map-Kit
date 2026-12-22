import { ApiError } from '../lib/core.js';
import { adminChange, hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { cleanSubscription, pushSetup, sendAll } from '../lib/push.js';
import { read } from '../lib/store.js';

/** The public half of the alert key, made the first time it's needed. */
export const GET = wrap(async (request) => {
  hasCookie(request);
  const state = await read(); requireRole(request, state, 'admin');
  let key = state.push?.publicKey;
  if (!key) await adminChange(request, (s) => { key = pushSetup(s).publicKey; });
  return json({ ok: true, key });
});
export const POST = wrap(async (request) => {
  const sub = cleanSubscription((await readBody(request)).subscription);
  let push;
  await adminChange(request, (s) => {
    push = pushSetup(s);
    push.subs = [...push.subs.filter((x) => x.endpoint !== sub.endpoint), sub].slice(-10);
  });
  const sent = await sendAll({ ...push, subs: [sub] }, new URL(request.url).origin, [{ title: 'Family Map', body: 'Alerts are on for this device.' }]);
  if (!sent) throw new ApiError(502, "Saved, but the test alert didn't go through. Check that notifications are allowed for this site.");
  return json({ ok: true });
});
export const DELETE = wrap(async (request) => {
  const { endpoint } = await readBody(request);
  await adminChange(request, (s) => { if (!s.push) return { saved: false }; s.push.subs = s.push.subs.filter((x) => x.endpoint !== endpoint); });
  return json({ ok: true });
});
