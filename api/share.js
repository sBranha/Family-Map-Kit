import { ApiError, share, shared } from '../lib/core.js';
import { adminChange, json, readBody, wrap } from '../lib/http.js';
import { read } from '../lib/store.js';

const ANYONE = ['admin', 'family'];
export const POST = wrap(async (request) => { const { id } = await readBody(request); return json({ ok: true, ...(await adminChange(request, (s) => share(s, id, Date.now()), ANYONE)) }); });
export const DELETE = wrap(async (request) => {
  const { sid } = await readBody(request); if (!/^[0-9a-f]{12}$/.test(sid ?? '')) throw new ApiError(400, 'That did not come through right.');
  await adminChange(request, (s) => { const k = Object.keys(s.shares ?? {}).find((x) => x.startsWith(sid)); if (!k) return { saved: false }; delete s.shares[k]; }, ANYONE);
  return json({ ok: true });
});
/** For someone outside the family holding a one-hour link: that one person's spot and nothing else. */
export const PUT = wrap(async (request) => {
  const { token } = await readBody(request, 200); if (!/^[\w-]{24}$/.test(token ?? '')) throw new ApiError(410, 'This link has ended.');
  const now = Date.now(); return json({ ok: true, now, ...shared(await read(), token, now) });
});
