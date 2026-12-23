import { ApiError } from '../lib/core.js';
import { adminChange, hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { cleanHours, cleanSubscription, pushSetup, sendAll } from '../lib/push.js';
import { read } from '../lib/store.js';

const ANYONE = ['admin', 'family'];   // everyone can get alerts; only the admin picks the places
/** The public half of the alert key, made the first time it's needed. */
export const GET = wrap(async (request) => {
  hasCookie(request);
  const state = await read(); requireRole(request, state, ...ANYONE);
  let key = state.push?.publicKey;
  if (!key) await adminChange(request, (s) => { key = pushSetup(s).publicKey; }, ANYONE);
  return json({ ok: true, key });
});
export const POST = wrap(async (request) => {
  const { subscription, quiet, me, tz, hours } = await readBody(request), sub = cleanSubscription(subscription);
  let push;
  await adminChange(request, (s, role) => {
    push = pushSetup(s);
    const old = push.subs.find((x) => x.endpoint === sub.endpoint), who = typeof me === 'string' && Object.hasOwn(s.people, me) ? me : old?.who, night = { tz: old?.tz, quiet: old?.quiet, ...cleanHours(tz, hours) };
    // A device that already has alerts checks in quietly when the map opens; only write if something changed.
    if (quiet && old && (old.role ?? 'admin') === role && old.who === who && JSON.stringify([old.tz, old.quiet]) === JSON.stringify([night.tz, night.quiet])) return { saved: false };
    const all = [...push.subs.filter((x) => x.endpoint !== sub.endpoint), { ...sub, role, ...(who && { who }), ...night }], kind = (r) => all.filter((x) => (x.role ?? 'admin') === r);
    push.subs = [...kind('admin').slice(-10), ...kind('family').slice(-60)];
  }, ANYONE);
  if (quiet) return json({ ok: true });
  const sent = await sendAll({ ...push, subs: [sub] }, new URL(request.url).origin, [{ title: 'Family Map', body: 'Alerts are on for this device.' }]);
  if (!sent) throw new ApiError(502, "Saved, but the test alert didn't go through. Check that notifications are allowed for this site.");
  return json({ ok: true });
});
export const DELETE = wrap(async (request) => {
  const { endpoint } = await readBody(request);
  await adminChange(request, (s) => { if (!s.push) return { saved: false }; s.push.subs = s.push.subs.filter((x) => x.endpoint !== endpoint); }, ANYONE);
  return json({ ok: true });
});
