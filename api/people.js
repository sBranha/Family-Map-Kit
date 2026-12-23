import { addPerson, houses, newKey, photosOf, publicPeople, publicShares, removePerson, watchKey, setPhoto } from '../lib/core.js';
import { adminChange, hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { read } from '../lib/store.js';

export const GET = wrap(async (request) => {
  hasCookie(request);
  const state = await read(), role = requireRole(request, state, 'admin', 'family', 'setup');
  if (role === 'setup') return json({ ok: true, role });
  const out = { ok: true, role, now: Date.now(), people: publicPeople(state), shares: publicShares(state, Date.now()), mapKey: state.mapKey ?? null, houses: houses(state) };
  if (new URL(request.url).searchParams.has('photos')) out.photos = photosOf(state);
  if (role === 'admin' && Object.hasOwn(state.people, state.adminId ?? '')) out.me = state.adminId;
  if (role === 'admin') out.watch = { at: state.watchAt ?? null, key: watchKey(state, process.env) };
  if (role === 'admin') out.places = Object.entries(state.places).map(([id, p]) => ({ id, ...p }));
  return json(out);
});
export const POST = wrap(async (request) => {
  const { name } = await readBody(request);
  return json({ ok: true, ...(await adminChange(request, (s) => addPerson(s, name, Date.now()))) });
});
export const PUT = wrap(async (request) => {
  const { id } = await readBody(request);
  return json({ ok: true, ...(await adminChange(request, (s) => newKey(s, String(id)))) });
});
export const PATCH = wrap(async (request) => {
  const { id, photo } = await readBody(request, 26000);
  await adminChange(request, (s) => { setPhoto(s, String(id), photo); });
  return json({ ok: true });
});
export const DELETE = wrap(async (request) => {
  const { id } = await readBody(request);
  await adminChange(request, (s) => { removePerson(s, String(id)); });
  return json({ ok: true });
});
