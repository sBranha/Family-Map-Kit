import { ApiError, checkPassword, makeSession, newSecret, roleFor, setPasswords } from '../lib/core.js';
import { adminChange, cookie, json, readBody, wrap } from '../lib/http.js';
import { read, update } from '../lib/store.js';

const tries = new Map();   // slows guessing
function slow(request) {
  const ip = (request.headers.get('x-forwarded-for') ?? '?').split(',')[0].trim(), now = Date.now();
  const recent = (tries.get(ip) ?? []).filter((t) => t > now - 15 * 60_000);
  if (recent.length >= 10) throw new ApiError(429, 'Too many tries. Wait 15 minutes.');
  return { miss() { if (tries.size > 5000) tries.clear(); tries.set(ip, [...recent, now]); }, hit() { tries.delete(ip); } };
}

export const POST = wrap(async (request) => {
  const guard = slow(request), { password } = await readBody(request);
  let state = await read();
  const role = roleFor(password, state, process.env);
  if (!role) { guard.miss(); throw new ApiError(401, 'That is not the password.'); }
  guard.hit();
  if (!process.env.SESSION_SECRET && !state.auth.sessionSecret) {
    await update((s) => { if (s.auth.sessionSecret) return { saved: false }; s.auth.sessionSecret = newSecret(); });
    state = await read();
  }
  return json({ ok: true, role }, 200, { 'set-cookie': cookie(makeSession(role, state, process.env, Date.now())) });
});

/** Choose or change passwords. The admin has to type the current admin password again. */
export const PUT = wrap(async (request) => {
  const guard = slow(request), body = await readBody(request);
  let wrong = false, value;
  try {
    await adminChange(request, (state, role) => {
      if (role === 'admin' && !checkPassword(body.current, state.auth.admin)) { wrong = true; throw new ApiError(403, "That isn't your current admin password."); }
      const before = state.auth.family; setPasswords(state, body, process.env, role);
      if (state.push && before && state.auth.family !== before) state.push.subs = state.push.subs.filter((x) => x.role !== 'family');   // the old password stops alerts too
      value = makeSession('admin', state, process.env, Date.now());
    }, ['admin', 'setup']);
  } catch (e) { if (wrong) guard.miss(); throw e; }
  return json({ ok: true, role: 'admin' }, 200, { 'set-cookie': cookie(value) });
});
export const DELETE = wrap(async () => json({ ok: true }, 200, { 'set-cookie': cookie('', 0) }));
