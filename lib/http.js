import { ApiError, sessionRole, usageAt, SESSION_DAYS, WRITE_HARD_STOP } from './core.js';
import { update } from './store.js';

export const COOKIE = '__Host-family';
const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
export const json = (body, status = 200, extra = {}) => new Response(JSON.stringify(body), { status, headers: { ...HEADERS, ...extra } });

export const wrap = (fn) => async (request) => {
  try { return await fn(request); } catch (e) {
    if (e instanceof ApiError) return json({ ok: false, message: e.message }, e.status);
    console.error('family-map error:', e?.name, e?.message);   // never log locations or keys
    return json({ ok: false, message: 'Something went wrong on the server. Try again in a minute.' }, 500);
  }
};

export async function readBody(request, most = 4000) {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) throw new ApiError(415, 'Expected JSON.');
  const text = await request.text();
  if (text.length > most) throw new ApiError(413, 'Too much data.');
  try { const b = JSON.parse(text); if (b && typeof b === 'object' && !Array.isArray(b)) return b; } catch { /* below */ }
  throw new ApiError(400, 'That did not come through right.');
}

export const keyOf = (request, body) => (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '') || body?.key;
export const cookie = (value, days = SESSION_DAYS) => `${COOKIE}=${value}; Path=/; Max-Age=${days * 86400}; HttpOnly; Secure; SameSite=Strict`;

const session = (request) => (request.headers.get('cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
/** Turns strangers away before any storage is read. */
export function hasCookie(request) { if (!session(request)) throw new ApiError(401, 'Please sign in.'); }
export function requireRole(request, state, ...roles) {
  const role = sessionRole(session(request), state, process.env, Date.now());
  if (!role) throw new ApiError(401, 'Please sign in.');
  if (!roles.includes(role)) throw new ApiError(403, 'Only the admin can do that.');
  return role;
}
/** Every change to people, places, alerts and passwords goes through here. */
export function adminChange(request, fn, roles = ['admin']) {
  hasCookie(request);
  return update((state) => {
    const role = requireRole(request, state, ...roles);
    if (usageAt(state, Date.now()).writes >= WRITE_HARD_STOP) throw new ApiError(503, 'The free storage limit for this month is used up. Try again next month.');
    return fn(state, role);
  });
}
