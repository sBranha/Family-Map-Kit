import { askHelp, personByKey } from '../lib/core.js';
import { hasCookie, json, readBody, requireRole, wrap } from '../lib/http.js';
import { sendAll } from '../lib/push.js';
import { update } from '../lib/store.js';

/** A call for help, from the map (signed in) or the Android app (that person's own key). Never held back by the monthly limit. */
export const POST = wrap(async (request) => {
  const b = await readBody(request), now = Date.now(), app = /^Bearer\s+(fm_.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]; let push;
  if (!app) hasCookie(request);
  const { notes } = await update((state) => {
    if (!app) requireRole(request, state, 'admin', 'family');
    push = state.push && structuredClone(state.push);
    return askHelp(state, app ? personByKey(state, app).id : String(b.id ?? ''), b, now);
  }, now);
  const subs = (push?.subs ?? []).filter((s) => s.endpoint !== b.skip);
  const sent = await sendAll({ ...push, subs }, new URL(request.url).origin, notes);
  return json({ ok: true, sent, repeat: notes.length === 0 });
});
