// Family Map rules. Pure functions over one small state object; no history is ever kept.
import crypto from 'node:crypto';

export const COLORS = ['#1f5f8b', '#b4452c', '#3b7a3f', '#8a5a14', '#6d4a8c', '#13716e', '#9b3563', '#4a5568'];
// Your own web host has no monthly limit; these are only a stop for something gone wrong.
const OWN = Boolean(process.env.STORE_URL);
// The free storage plan allows 2,000 writes a month and locks the store for 30 days if that is passed.
export const WRITE_BUDGET = OWN ? 200_000 : 1700;      // automatic check-ins stop here
export const WRITE_HARD_STOP = OWN ? 250_000 : 1900;   // everything stops here
const MIN = 60_000;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export const emptyState = () => ({ v: 2, people: {}, places: {}, auth: {}, usage: { month: '', writes: 0 } });
/** Fills in parts that files saved by older versions don't have. */
export function upgrade(state) { state.people ??= {}; state.places ??= {}; state.auth ??= {}; state.usage ??= { month: '', writes: 0 }; return state; }
export const hashKey = (key) => crypto.createHash('sha256').update(key).digest('hex');

export function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export function usageAt(state, now) {
  const month = new Date(now).toISOString().slice(0, 7);
  return state.usage?.month === month ? state.usage : { month, writes: 0 };
}

/** How long to leave between automatic check-ins; stretches if the month is running hot. */
export function autoGap(state, now) {
  const d = new Date(now);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  const used = usageAt(state, now).writes;
  if (OWN) return 4 * MIN;
  const pace = 150 + WRITE_BUDGET * ((d.getUTCDate() - 1) / days);
  return used > pace ? 20 * MIN : 4 * MIN;
}

const cleanName = (n) => String(n ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 30);

export function addPerson(state, name, now) {
  name = cleanName(name);
  if (!name) throw new ApiError(400, 'Type a name first.');
  if (Object.keys(state.people).length >= 40) throw new ApiError(400, 'That is the most people this map holds (40).');
  if (Object.values(state.people).some((p) => p.name.toLowerCase() === name.toLowerCase()))
    throw new ApiError(409, `${name} is already on the map.`);
  const id = crypto.randomBytes(4).toString('hex');
  const key = `fm_${id}_${crypto.randomBytes(18).toString('base64url')}`;
  const used = Object.values(state.people).map((p) => p.color);
  const color = COLORS.find((c) => !used.includes(c)) ?? COLORS[Object.keys(state.people).length % COLORS.length];
  state.people[id] = { name, color, keyHash: hashKey(key), createdAt: now, last: null };
  return { id, key, name };
}

export function newKey(state, id) {
  const p = Object.hasOwn(state.people, id) && state.people[id];
  if (!p) throw new ApiError(404, 'That person is not on the map.');
  const key = `fm_${id}_${crypto.randomBytes(18).toString('base64url')}`;
  p.keyHash = hashKey(key);
  return { id, key, name: p.name };
}

/** A small square JPEG the browser already shrank, or '' to take it off. */
export function setPhoto(state, id, photo) {
  const p = Object.hasOwn(state.people, id) && state.people[id];
  if (!p) throw new ApiError(404, 'That person is not on the map.');
  if (photo === '') { delete p.photo; return; }
  if (typeof photo !== 'string' || photo.length > 24000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(photo)) throw new ApiError(400, "That picture didn't work. Try another one.");
  p.photo = photo;
}

export function removePerson(state, id) {
  if (!Object.hasOwn(state.people, id)) throw new ApiError(404, 'That person is not on the map.');
  delete state.people[id];
}

export function personByKey(state, key) {
  const m = /^fm_([0-9a-f]{8})_[\w-]{24}$/.exec(String(key ?? '').trim());
  const p = m && Object.hasOwn(state.people, m[1]) && state.people[m[1]];
  if (!p || !safeEqual(p.keyHash, hashKey(String(key).trim())))
    throw new ApiError(401, 'That personal key is not right. Ask for a new invite link.');
  return { id: m[1], person: p };
}

const num = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string' || !v.trim()) return NaN;
  return Number(v.trim().replace(',', '.'));   // some phones write 34,25
};

/** Returns true when the state changed and needs saving. */
/** `seen` is for phones that send saved-up spots late: the wait between check-ins then goes by when each spot was seen. */
export function checkIn(state, key, body, now, seen = 0) {
  const { id: m, person } = personByKey(state, key);
  const lat = num(body.lat), lon = num(body.lon);
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new ApiError(400, 'No location came through. Check that Location is allowed.');
  if (lat === 0 && lon === 0) throw new ApiError(400, 'The phone sent an empty location. Try again.');
  const manual = body.auto !== true && body.auto !== 'true';
  const writes = usageAt(state, now).writes;
  if (writes >= (manual ? WRITE_HARD_STOP : WRITE_BUDGET))
    throw new ApiError(503, 'The free storage limit for this month is used up. Check-ins start again next month.');
  const gap = manual ? 20_000 : autoGap(state, now);
  const since = !person.last ? Infinity : seen ? Math.min(seen, now) - person.last.at : now - person.last.received;
  if (since < gap) return { saved: false, name: person.name, retryAfter: Math.ceil((gap - since) / 1000) };
  // The phone may have waited for a signal, so trust its clock only within the last day.
  const at = num(body.at);
  const acc = num(body.acc), battery = num(body.battery);
  const first = !person.last;
  person.homeward = headingHome(state, person, lat, lon, now);
  person.last = {
    lat: +lat.toFixed(5), lon: +lon.toFixed(5),
    acc: acc >= 0 && acc < 100_000 ? Math.round(acc) : null,
    battery: battery >= 0 && battery <= 100 ? Math.round(battery) : null,
    ...(body.charging === true && { charging: true }),
    at: at > now - 864e5 && at <= now ? at : now,
    received: now,
    via: ['android', 'shortcut', 'owntracks', 'web'].includes(body.via) ? body.via : 'web',
  };
  delete person.off; delete person.quietTold;
  return { saved: true, name: person.name, events: [...visits(state, person, first), ...lowBattery(m, person, body.charging === true)] };
}

export function meters(la1, lo1, la2, lo2) {
  const r = Math.PI / 180, h = Math.sin((la2 - la1) * r / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin((lo2 - lo1) * r / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}
/** Updates which places a person is at. Leaving needs a clear gap so a jumpy signal can't send false alerts. */
export function visits(state, person, quiet = false) {
  const events = [], was = new Set(person.inside ?? []), { lat, lon, acc, at } = person.last, since = person.since ?? {};
  for (const [id, pl] of Object.entries(state.places)) {
    const d = meters(lat, lon, pl.lat, pl.lon);
    if (!was.has(id) && d <= pl.radius && (acc ?? 0) <= 500) { was.add(id); since[id] = at; events.push({ title: `${person.name} got to ${pl.name}` }); }
    else if (was.has(id) && d > pl.radius + Math.max(50, Math.min(acc ?? 0, 1500))) { was.delete(id); events.push({ title: `${person.name} left ${pl.name}` }); }
  }
  person.inside = [...was].filter((id) => Object.hasOwn(state.places, id));
  person.since = Object.fromEntries(person.inside.filter((id) => since[id]).map((id) => [id, since[id]]));
  const pid = Object.keys(state.people).find((id) => state.people[id] === person);
  return quiet ? [] : events.map((e) => ({ ...e, body: 'Tap to open the map.', who: pid }));
}
/** The place called Home, or else the first house. */
export function homeOf(state) {
  const all = Object.values(state.places); return all.find((p) => p.name.toLowerCase() === 'home') ?? all.find((p) => p.house) ?? null;
}
/** Closer to home than at the last check-in, and not there yet. */
function headingHome(state, person, lat, lon, now) {
  const h = homeOf(state), was = person.last; if (!h || !was || now - was.at > 45 * MIN) return false;
  const d = meters(lat, lon, h.lat, h.lon), closer = meters(was.lat, was.lon, h.lat, h.lon) - d;
  return d > Math.max(1000, h.radius) && (closer > 300 || closer > -300 && person.homeward === true);
}
/** One alert when a phone runs low; it has to charge up again before there can be another. */
export function lowBattery(id, person, charging = false) {
  const b = person.last?.battery; if (b == null) return [];
  if (b >= 30 || charging) { delete person.low; return []; }
  if (b > 15 || person.low) return [];
  person.low = true;
  return [{ title: `${person.name}'s phone is at ${b}%`, body: 'If their dot stops moving, the battery may be dead.', who: id, skip: id }];
}
export const OFF = { paused: ['paused check-ins', 'Their dot stays at the last spot until they turn it back on.'], location: ['turned off location', "Their phone can't tell where it is, so their dot won't move."], permission: ["'s location isn't allowed all the time", "Their dot won't move until that's fixed in the phone's settings."] };
/** What the Android app says about itself: checking in or not, and how the battery is. */
export function phoneStatus(state, key, body, now) {
  const { id, person } = personByKey(state, key), why = Object.hasOwn(OFF, body.state) ? body.state : null, events = [];
  person.heard = now; delete person.quietTold;
  const b = num(body.battery); if (person.last && b >= 0 && b <= 100) { person.last.battery = Math.round(b); if (body.charging === true) person.last.charging = true; else delete person.last.charging; events.push(...lowBattery(id, person, body.charging === true)); }
  if (why && person.off?.why !== why) { person.off = { why, at: now }; const [t, more] = OFF[why]; events.push({ title: `${person.name}${t[0] === "'" ? '' : ' '}${t}`, body: more, who: id, skip: id }); }
  else if (!why && person.off) { delete person.off; events.push({ title: `${person.name}'s check-ins are back on`, body: 'Tap to open the map.', who: id, skip: id }); }
  return { saved: true, events };
}
export const QUIET_AFTER = 24 * 60 * MIN;
const heardAt = (p) => Math.max(p.last?.received ?? 0, p.heard ?? 0);
const isQuiet = (p, now) => Boolean(p.last && !p.off && now - heardAt(p) > QUIET_AFTER);
const inRing = (lat, lon, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [x1, y1] = ring[i], [x2, y2] = ring[j]; if (y1 > lat !== y2 > lat && lon < (x2 - x1) * (lat - y1) / (y2 - y1) + x1) c = !c; } return c; };
export const inside = (lat, lon, g) => (g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : []).some(([outer, ...holes]) => inRing(lat, lon, outer) && !holes.some((h) => inRing(lat, lon, h)));
/** Runs every couple of minutes. `storms` is every tornado warning in the country, or null if the weather service didn't answer. */
export function watch(state, now, storms) {
  let changed = false; const notes = [], hit = new Map(), touch = () => { changed = true; };
  for (const [id, p] of Object.entries(state.people)) {
    if (isQuiet(p, now) && !p.quietTold) { p.quietTold = true; touch(); notes.push({ title: `Nothing from ${p.name} for a day`, body: "Their phone may be off or have no signal. It can also just mean the phone hasn't moved.", who: id, skip: id }); }
    if (p.help && now - p.help.at > 12 * 60 * MIN) { delete p.help; touch(); }
    if (!storms) { if (p.warn && p.warn.until < now) { delete p.warn; touch(); } continue; }
    const s = p.last && now - p.last.at < 7 * 864e5 && storms.find((s) => s.until > now && inside(p.last.lat, p.last.lon, s.area));
    if (!s) { if (p.warn) { delete p.warn; touch(); } continue; }
    if (p.warn?.until !== s.until) { p.warn = { until: s.until }; touch(); }
    if (!(p.warned ?? []).includes(s.id)) { p.warned = [...(p.warned ?? []), s.id].slice(-5); touch(); hit.set(s.id, { s, who: [...(hit.get(s.id)?.who ?? []), [id, p.name]] }); }
  }
  for (const { s, who } of hit.values()) {
    const n = who.map((w) => w[1]), names = n.length < 2 ? `${n[0]} is` : `${n.slice(0, -1).join(', ')} and ${n.at(-1)} are`;
    notes.unshift({ title: `TORNADO WARNING where ${names}`, body: 'Take shelter now. This goes by the last spot on the map.', who: who[0][0], until: s.until, loud: true });
  }
  if (pruneShares(state, now)) touch();
  if (!(now - (state.watchAt ?? 0) < 60 * MIN)) { state.watchAt = now; touch(); }   // so the admin can see it's running
  return changed ? { notes } : { saved: false, notes };
}

// ---- help ----
export function askHelp(state, id, b, now) {
  const p = Object.hasOwn(state.people, id) && state.people[id]; if (!p) throw new ApiError(400, 'Pick who you are first.');
  if (b.clear === true) { if (!p.help) return { saved: false, notes: [] }; delete p.help; return { notes: [{ title: `${p.name} is OK now`, body: 'The help alert is over.', who: id, loud: true }] }; }
  const lat = num(b.lat), lon = num(b.lon), acc = num(b.acc), here = Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  if (p.help && now - p.help.at < 20_000) return { saved: false, notes: [] };   // a second tap on the same call for help
  const spot = here ? { lat: +lat.toFixed(5), lon: +lon.toFixed(5), acc: acc >= 0 ? Math.round(acc) : null, fresh: true } : p.last ? { lat: p.last.lat, lon: p.last.lon, acc: p.last.acc, fresh: false } : {};
  p.help = { at: now, ...spot };
  return { notes: [{ title: `${p.name.toUpperCase()} NEEDS HELP`, body: here ? 'Tap to see where they are.' : p.last ? 'Tap to see their last spot.' : 'Call them now.', who: id, loud: true }] };
}

// ---- one-hour links for people outside the family ----
export const SHARE_MS = 60 * MIN;
export function pruneShares(state, now) { const old = Object.entries(state.shares ?? {}).filter(([, s]) => s.until <= now || !Object.hasOwn(state.people, s.id)); for (const [k] of old) delete state.shares[k]; return old.length > 0; }
export function share(state, id, now) {
  if (typeof id !== 'string' || !Object.hasOwn(state.people, id)) throw new ApiError(400, 'Pick who you are first.');
  state.shares ??= {}; pruneShares(state, now);
  if (Object.keys(state.shares).length >= 20) throw new ApiError(400, 'There are a lot of links out already. Stop one first.');
  const token = crypto.randomBytes(18).toString('base64url'), until = now + SHARE_MS;
  state.shares[hashKey(token)] = { id, until }; return { token, until };
}
/** Just this one person, and only while the hour lasts. */
export function shared(state, token, now) {
  const k = hashKey(String(token ?? '')), s = state.shares && Object.hasOwn(state.shares, k) && state.shares[k], p = s && s.until > now && Object.hasOwn(state.people, s.id) && state.people[s.id];
  if (!p) throw new ApiError(410, 'This link has ended.');
  return { name: p.name, color: p.color, photo: p.photo ?? null, until: s.until, last: p.last && { lat: p.last.lat, lon: p.last.lon, acc: p.last.acc, at: p.last.at } };
}
export const publicShares = (state, now) => Object.entries(state.shares ?? {}).filter(([, s]) => s.until > now).map(([k, s]) => ({ sid: k.slice(0, 12), id: s.id, until: s.until }));
/** Proves the timer is ours without another password to set up. */
export const watchKey = (state, env) => { const k = env.STORE_KEY || env.SESSION_SECRET || state.auth.sessionSecret; return k ? hashKey(`family-map watch ${k}`).slice(0, 40) : null; };
export function addPlace(state, b) {
  const name = cleanName(b.name), lat = num(b.lat), lon = num(b.lon), radius = num(b.radius);
  if (!name) throw new ApiError(400, 'Give the place a name.');
  if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new ApiError(400, 'Pick the spot on the map first.');
  if (!(radius >= 75 && radius <= 3000)) throw new ApiError(400, 'Pick a size.');
  if (Object.keys(state.places).length >= 20) throw new ApiError(400, 'That is the most places this map holds (20).');
  const id = crypto.randomBytes(4).toString('hex');
  state.places[id] = { name, lat: +lat.toFixed(5), lon: +lon.toFixed(5), radius: Math.round(radius), house: b.house === true };
  for (const p of Object.values(state.people)) if (p.last) visits(state, p, true);   // whoever is there now doesn't set off an alert
  return { id };
}
/** The Google Maps key. Browsers need it to load the map, so it isn't secret; Google limits it to this site's address. */
export function setMapKey(state, key) {
  key = String(key ?? '').trim();
  if (key && !/^AIza[\w-]{30,60}$/.test(key)) throw new ApiError(400, "That doesn't look like a Google Maps key. It starts with AIza. Copy the whole thing and try again.");
  if (key) state.mapKey = key; else delete state.mapKey;
}
export function removePlace(state, id) {
  if (!Object.hasOwn(state.places, id)) throw new ApiError(404, 'That place is already gone.');
  delete state.places[id];
  for (const p of Object.values(state.people)) p.inside = (p.inside ?? []).filter((x) => x !== id);
}

/** Houses drawn on everybody's map. The alert places themselves stay with the admin. */
export const houses = (state) => Object.entries(state.places).filter(([, p]) => p.house).map(([id, p]) => ({ id, name: p.name, lat: p.lat, lon: p.lon }));

export const photosOf = (state) => Object.fromEntries(Object.entries(state.people).filter(([, p]) => p.photo).map(([id, p]) => [id, p.photo]));
const placeOf = (state, p) => { const id = (p.inside ?? []).filter((x) => Object.hasOwn(state.places, x)).sort((a, b) => state.places[a].radius - state.places[b].radius)[0]; return id ? { name: state.places[id].name, since: p.since?.[id] ?? p.last?.at } : null; };
export const publicPeople = (state, now = Date.now()) =>
  Object.entries(state.people).map(([id, p]) => ({ id, name: p.name, color: p.color, photoV: p.photo ? hashKey(p.photo).slice(0, 12) : null, place: p.last ? placeOf(state, p) : null, off: p.off ?? null, quiet: isQuiet(p, now), help: p.help ?? null, warn: p.warn?.until > now ? p.warn.until : null, homeward: p.homeward === true && now - (p.last?.at ?? 0) < 30 * MIN, last: p.last && {
    lat: p.last.lat, lon: p.last.lon, acc: p.last.acc, battery: p.last.battery, charging: p.last.charging === true, at: p.last.at, via: p.last.via,
  } }));

// ---- password and sign-in cookie ----
export function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(pw.normalize('NFKC'), salt, 32).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  if (typeof pw !== 'string' || !pw || pw.length > 200 || !stored?.includes(':')) return false;
  return safeEqual(hashPassword(pw, stored.split(':')[0]), stored);
}
// Three ways in. admin: everything. family: look only. setup: choose the passwords, nothing else.
const setupMark = (env) => hashKey(`setup:${env.SETUP_PASSWORD}`);
/** The setup password works until passwords are chosen, and again if it is changed in Vercel (a way back in). */
export const setupOpen = (state, env) => (env.SETUP_PASSWORD ?? '').trim().length >= 8 && state.auth.setupUsed !== setupMark(env);
const familyHash = (state, env) => state.auth.family ?? env.FAMILY_PASSWORD_HASH;
export function roleFor(pw, state, env) {
  if (setupOpen(state, env) && typeof pw === 'string' && safeEqual(pw, env.SETUP_PASSWORD.trim())) return 'setup';
  if (checkPassword(pw, state.auth.admin)) return 'admin';
  if (checkPassword(pw, familyHash(state, env))) return 'family';
  return null;
}
export function setPasswords(state, { admin, family }, env, role) {
  const clean = (v, what) => {
    if (v == null || v === '') return null;
    v = String(v).trim();
    if (v.length < 10 || v.length > 200) throw new ApiError(400, `Make the ${what} password at least 10 characters. A few words work well.`);
    return v;
  };
  admin = clean(admin, 'admin'); family = clean(family, 'family');
  if (role === 'setup' && (!admin || !family)) throw new ApiError(400, 'Choose both passwords.');
  if (!admin && !family) throw new ApiError(400, 'Type a new password first.');
  if (admin && (admin === family || !family && checkPassword(admin, familyHash(state, env))) || family && !admin && checkPassword(family, state.auth.admin))
    throw new ApiError(400, 'The admin and family passwords have to be different.');
  if ([admin, family].some((v) => v && env.SETUP_PASSWORD && v === env.SETUP_PASSWORD.trim())) throw new ApiError(400, "Pick something other than the setup password.");
  if (admin) state.auth.admin = hashPassword(admin);
  if (family) state.auth.family = hashPassword(family);
  if (role === 'setup') state.auth.setupUsed = setupMark(env);
}
export const SESSION_DAYS = 30;
const secretFor = (role, state, env) => role === 'admin' ? state.auth.admin : role === 'family' ? familyHash(state, env) : role === 'setup' && setupOpen(state, env) ? setupMark(env) : null;
const sign = (role, exp, state, env) => {
  const own = secretFor(role, state, env), key = env.SESSION_SECRET || state.auth.sessionSecret;
  return own && key ? crypto.createHmac('sha256', key).update(`${role}.${exp}.${own}`).digest('base64url') : null;
};
/** Changing a password ends every session that used it. */
export function makeSession(role, state, env, now) {
  const exp = now + (role === 'setup' ? 36e5 : SESSION_DAYS * 864e5);
  return `${role}.${exp}.${sign(role, exp, state, env)}`;
}
export function sessionRole(value, state, env, now) {
  const [role, exp, mac] = String(value ?? '').split('.');
  if (!/^\d+$/.test(exp ?? '') || Number(exp) <= now || !mac) return null;
  const good = sign(role, exp, state, env);
  return good && safeEqual(mac, good) ? role : null;
}
export const newSecret = () => crypto.randomBytes(36).toString('base64url');
