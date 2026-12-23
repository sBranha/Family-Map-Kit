import { addPlace, removePlace, setMapKey } from '../lib/core.js';
import { adminChange, json, readBody, wrap } from '../lib/http.js';

export const POST = wrap(async (request) => {
  const b = await readBody(request);
  return json({ ok: true, ...(await adminChange(request, (s) => addPlace(s, b))) });
});
export const DELETE = wrap(async (request) => {
  const { id } = await readBody(request);
  await adminChange(request, (s) => { removePlace(s, String(id)); });
  return json({ ok: true });
});
/** Turns on sharp satellite photos for this map. */
export const PUT = wrap(async (request) => {
  const { mapKey } = await readBody(request);
  await adminChange(request, (s) => { setMapKey(s, mapKey); });
  return json({ ok: true });
});
