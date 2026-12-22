import * as webpush from 'web-push';
import { ApiError } from './core.js';
import { update } from './store.js';

// Only the real push services, so this server can't be pointed at anything else.
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
export function cleanSubscription(s) {
  let u; try { u = new URL(s?.endpoint); } catch { /* below */ }
  const k = s?.keys;
  if (!u || u.protocol !== 'https:' || u.port || u.username || u.href.length > 1000 || !HOSTS.some((h) => h.test(u.hostname)) || !/^[\w-]{80,100}=*$/.test(k?.p256dh ?? '') || !/^[\w-]{20,30}=*$/.test(k?.auth ?? ''))
    throw new ApiError(400, "This browser's alerts aren't supported. Try Chrome on Android, or add the map to your Home Screen on iPhone.");
  return { endpoint: u.href, keys: { p256dh: k.p256dh, auth: k.auth } };
}
export function pushSetup(state) {
  if (!state.push) { const k = webpush.generateVAPIDKeys(); state.push = { publicKey: k.publicKey, privateKey: k.privateKey, subs: [] }; }
  return state.push;
}
let sender = webpush.sendNotification;
export const setSender = (f) => { sender = f; };   // tests only

export async function sendAll(push, origin, notes) {
  if (!push?.subs.length || !notes.length) return 0;
  const opts = { vapidDetails: { subject: origin, publicKey: push.publicKey, privateKey: push.privateKey }, TTL: 3600, urgency: 'high', timeout: 5000 };
  const dead = new Set(); let sent = 0;
  await Promise.all(push.subs.flatMap((s) => notes.map(async (n) => {
    try { await sender(s, JSON.stringify(n), opts); sent++; }
    catch (e) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.add(s.endpoint); else console.error('push failed:', e?.statusCode ?? e?.name); }
  })));
  if (dead.size) await update((st) => { if (!st.push) return { saved: false }; st.push.subs = st.push.subs.filter((s) => !dead.has(s.endpoint)); }).catch(() => {});
  return sent;
}
