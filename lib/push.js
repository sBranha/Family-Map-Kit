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

// Overnight, alerts come in without a sound. Calls for help and tornado warnings always ring.
export const NIGHT = { from: 22, to: 7 };
export function cleanHours(tz, quiet) {
  const out = {}; try { if (typeof tz === 'string' && tz.length < 60) { new Intl.DateTimeFormat('en-US', { timeZone: tz }); out.tz = tz; } } catch { /* unknown zone */ }
  const h = (n) => Number.isInteger(n) && n >= 0 && n < 24;
  if (quiet === false) out.quiet = false; else if (h(quiet?.from) && h(quiet?.to)) out.quiet = { from: quiet.from, to: quiet.to };
  return out;
}
export function asleep(sub, now) {
  if (!sub.tz || sub.quiet === false) return false;
  const { from, to } = sub.quiet ?? NIGHT, h = Number(new Intl.DateTimeFormat('en-US', { timeZone: sub.tz, hour: 'numeric', hourCycle: 'h23' }).format(now));
  return from <= to ? h >= from && h < to : h >= from || h < to;
}
const time = (t, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(t);
/** `who` opens that person on the map, `skip` leaves out their own devices, `loud` rings day and night. */
const dress = (n, s, now) => ({ title: n.title, body: n.until && s.tz ? `${n.body} Until ${time(n.until, s.tz)}.` : n.body, ...(n.who && { who: n.who }), ...(n.loud ? { loud: true } : asleep(s, now) && { silent: true }) });

export async function sendAll(push, origin, notes) {
  if (!push?.subs.length || !notes.length) return 0;
  const opts = { vapidDetails: { subject: origin, publicKey: push.publicKey, privateKey: push.privateKey }, TTL: 3600, urgency: 'high', timeout: 5000 };
  const dead = new Set(); let sent = 0;
  const now = Date.now();
  await Promise.all(push.subs.flatMap((s) => notes.filter((n) => !n.skip || n.skip !== s.who).map(async (n) => {
    try { await sender(s, JSON.stringify(dress(n, s, now)), opts); sent++; }
    catch (e) { if (e?.statusCode === 404 || e?.statusCode === 410) dead.add(s.endpoint); else console.error('push failed:', e?.statusCode ?? e?.name); }
  })));
  if (dead.size) await update((st) => { if (!st.push) return { saved: false }; st.push.subs = st.push.subs.filter((s) => !dead.has(s.endpoint)); }).catch(() => {});
  return sent;
}
