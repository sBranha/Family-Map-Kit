import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, autoGap, emptyState, WRITE_BUDGET } from '../lib/core.js';
import { setBackend } from '../lib/store.js';
import * as login from '../api/login.js';
import * as people from '../api/people.js';
import * as checkin from '../api/checkin.js';
import * as places from '../api/places.js';
import * as notify from '../api/notify.js';
import { setSender } from '../lib/push.js';

process.env.SETUP_PASSWORD = 'setup-word-1';
const HASHED = { admin: hashPassword('test-pass-phrase'), family: hashPassword('family-pass-1') };
let mem, etag;
const reset = () => { mem = JSON.stringify({ ...emptyState(), auth: { ...HASHED, setupUsed: 'x' } }); etag = 1; delete process.env.SETUP_PASSWORD; };
setBackend({
  async read() { await new Promise((r) => setTimeout(r, 5)); return { state: mem ? JSON.parse(mem) : emptyState(), etag: mem ? etag : null }; },
  async write(s, e) { if ((mem ? etag : null) !== e) return false; mem = JSON.stringify(s); etag++; return true; },
});
const req = (method, body, headers = {}) => new Request('https://x.test/api', { method, headers: { 'content-type': 'application/json', ...headers }, body: body && JSON.stringify(body) });
const signIn = async (password = 'test-pass-phrase') => (await login.POST(req('POST', { password }))).headers.get('set-cookie').split(';')[0];
const add = async (cookie, name) => (await people.POST(req('POST', { name }, { cookie }))).json();
const send = (key, b) => checkin.POST(req('POST', { key, lat: '34.1', lon: '-86.3', ...b }));

test('map data needs the password', async () => {
  reset();
  for (const m of ['GET', 'POST', 'PUT', 'DELETE']) assert.equal((await people[m](req(m, m === 'GET' ? null : { name: 'a' }))).status, 401);
  assert.equal((await login.POST(req('POST', { password: 'nope' }))).status, 401);
  const c = await signIn();
  assert.equal((await people.GET(req('GET', null, { cookie: c }))).status, 200);
  assert.equal((await people.GET(req('GET', null, { cookie: c.slice(0, -2) + 'zz' }))).status, 401);
  assert.equal((await people.GET(req('GET', null, { cookie: '__Host-family=admin.99999999999999.abc' }))).status, 401);
});

test('check in, last spot only, and a personal key cannot read the map', async () => {
  reset();
  const c = await signIn(), a = await add(c, 'Mom');
  assert.equal((await send(a.key)).status, 200);
  const list = await (await people.GET(req('GET', null, { cookie: c }))).json();
  assert.deepEqual([list.people[0].last.lat, list.people[0].last.lon], [34.1, -86.3]);
  assert.ok(!JSON.stringify(list).includes('keyHash') && !mem.includes(a.key));
  assert.equal((await people.GET(req('GET', null, { authorization: `Bearer ${a.key}` }))).status, 401);
  assert.equal((await send(a.key)).status, 200);
  assert.equal((await (await send(a.key, { auto: true })).json()).saved, false);
});

test('bad keys and bad locations are refused', async () => {
  reset();
  const c = await signIn(), a = await add(c, 'Mom');
  assert.equal((await send('fm___proto___x')).status, 401);
  assert.equal((await send(a.key.slice(0, -1) + (a.key.endsWith('A') ? 'B' : 'A'))).status, 401);
  for (const b of [{ lat: '' }, { lat: 'abc' }, { lat: 91 }, { lat: 0, lon: 0 }, { lat: null }]) assert.equal((await send(a.key, b)).status, 400);
  assert.equal((await send(a.key, { lat: '34,25', lon: '-86,1' })).status, 200);
  const k2 = await (await people.PUT(req('PUT', { id: a.id }, { cookie: c }))).json();
  assert.equal((await send(a.key)).status, 401);
  assert.equal((await checkin.DELETE(req('DELETE', null, { authorization: `Bearer ${k2.key}` }))).status, 200);
  assert.equal(JSON.parse(mem).people[a.id].last, null);
  await people.DELETE(req('DELETE', { id: a.id }, { cookie: c }));
  assert.equal((await send(k2.key)).status, 401);
});

test('two phones at once both land', async () => {
  reset();
  const c = await signIn(), ks = [];
  for (const n of ['A', 'B', 'C']) ks.push((await add(c, n)).key);
  const rs = await Promise.all(ks.map((k) => send(k)));
  assert.ok(rs.every((r) => r.status === 200));
  assert.ok(Object.values(JSON.parse(mem).people).every((p) => p.last));
});

test('monthly storage guard', async () => {
  reset();
  const c = await signIn(), a = await add(c, 'Mom');
  const s = JSON.parse(mem); s.usage.writes = WRITE_BUDGET; mem = JSON.stringify(s);
  assert.equal((await send(a.key, { auto: true })).status, 503);
  assert.equal((await send(a.key)).status, 200);
  const t = Date.UTC(2027, 0, 2), st = emptyState();
  assert.equal(autoGap(st, t), 240000);
  st.usage = { month: '2027-01', writes: 900 };
  assert.equal(autoGap(st, t), 1200000);
});

test('password guessing is slowed', async () => {
  const h = { 'x-forwarded-for': '9.9.9.9' };
  reset(); let r; for (let i = 0; i < 11; i++) r = await login.POST(req('POST', { password: 'bad' + i }, h));
  assert.equal(r.status, 429);
});

test('family can look but not change anything', async () => {
  reset();
  const a = await signIn(), f = await signIn('family-pass-1'), mom = await add(a, 'Mom');
  const view = await (await people.GET(req('GET', null, { cookie: f }))).json();
  assert.equal(view.role, 'family'); assert.equal(view.people.length, 1); assert.equal(view.places, undefined);
  for (const [m, x, b] of [['POST', people, { name: 'X' }], ['PUT', people, { id: mom.id }], ['DELETE', people, { id: mom.id }], ['POST', places, { name: 'H', lat: 1, lon: 1, radius: 100 }], ['DELETE', places, { id: 'x' }], ['PUT', places, { mapKey: 'A'.repeat(30) }], ['PATCH', people, { id: mom.id, photo: '' }], ['PUT', login, { family: 'something-else' }]])
    assert.equal((await x[m](req(m, b, { cookie: f }))).status, 403, m);
  assert.equal((await people.GET(req('GET', null, { cookie: f.replace('family.', 'admin.') }))).status, 401);
});

test('first setup, changing passwords, and getting back in', async () => {
  reset(); mem = null; process.env.SETUP_PASSWORD = 'setup-word-1';
  assert.equal((await login.POST(req('POST', { password: 'test-pass-phrase' }))).status, 401);
  const s = await signIn('setup-word-1');
  assert.deepEqual(await (await people.GET(req('GET', null, { cookie: s }))).json(), { ok: true, role: 'setup' });
  assert.equal((await people.POST(req('POST', { name: 'X' }, { cookie: s }))).status, 403);
  const put = (b, cookie) => login.PUT(req('PUT', b, { cookie }));
  assert.equal((await put({ admin: 'only-one-given' }, s)).status, 400);
  assert.equal((await put({ admin: 'same-same-same', family: 'same-same-same' }, s)).status, 400);
  assert.equal((await put({ admin: 'short', family: 'family-words-1' }, s)).status, 400);
  const r = await put({ admin: 'admin-words-1', family: 'family-words-1' }, s); assert.equal(r.status, 200);
  const a = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await add(a, 'Mom')).ok, true);
  assert.equal((await login.POST(req('POST', { password: 'setup-word-1' }))).status, 401);
  assert.equal((await put({ admin: 'aaaaaaaaaaaa', family: 'bbbbbbbbbbbb' }, s)).status, 401);
  const f = await signIn('family-words-1');
  assert.equal((await put({ family: 'family-words-2' }, a)).status, 403);
  assert.equal((await put({ family: 'admin-words-1', current: 'admin-words-1' }, a)).status, 400);
  assert.equal((await put({ family: 'family-words-2', current: 'admin-words-1' }, a)).status, 200);
  assert.equal((await people.GET(req('GET', null, { cookie: f }))).status, 401);
  assert.equal((await people.GET(req('GET', null, { cookie: a }))).status, 200);
  process.env.SETUP_PASSWORD = 'changed-in-vercel';
  assert.ok(await signIn('changed-in-vercel'));
  assert.ok(!mem.includes('words-1'));
});

test('arrive and leave alerts, once each, to real push services only', async () => {
  reset();
  const c = await signIn(), k = (await add(c, 'Mom')).key, got = [];
  setSender(async (s, body) => { got.push(JSON.parse(body).title); if (s.endpoint.endsWith('dead')) throw Object.assign(new Error('gone'), { statusCode: 410 }); });
  const sub = (endpoint) => ({ subscription: { endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } } });
  for (const bad of ['https://evil.test/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.test/x']) assert.equal((await notify.POST(req('POST', sub(bad), { cookie: c }))).status, 400);
  assert.equal((await notify.POST(req('POST', sub('https://fcm.googleapis.com/fcm/send/ok'), { cookie: c }))).status, 200);
  assert.deepEqual(got.splice(0), ['Family Map']);
  const at = async (lat, acc = 10) => { const s = JSON.parse(mem); for (const p of Object.values(s.people)) if (p.last) p.last.received = 0; mem = JSON.stringify(s); assert.equal((await send(k, { lat, acc })).status, 200); return got.splice(0); };
  await at(34.2);
  assert.equal((await places.POST(req('POST', { name: 'Home', lat: 34.1, lon: -86.3, radius: 150 }, { cookie: c }))).status, 200);
  assert.deepEqual(await at(34.15), []);
  assert.deepEqual(await at(34.1), ['Mom got to Home']);
  assert.deepEqual(await at(34.1005), []);
  assert.deepEqual(await at(34.1016), []);            // 178 m: not clearly gone
  assert.deepEqual(await at(34.104, 900), []);        // blurry fix
  assert.deepEqual(await at(34.11), ['Mom left Home']);
  const s = JSON.parse(mem); s.push.subs.push({ endpoint: 'https://fcm.googleapis.com/dead', keys: {} }); mem = JSON.stringify(s);
  assert.equal((await at(34.1)).length, 2);
  assert.equal(JSON.parse(mem).push.subs.length, 1);
  const seen = await (await people.GET(req('GET', null, { cookie: c }))).json();
  assert.ok(!JSON.stringify(seen).includes('privateKey') && seen.places.length === 1);
});

test('a map saved by the first version still opens', async () => {
  reset(); mem = JSON.stringify({ v: 1, people: {}, usage: { month: '', writes: 3 } });
  process.env.FAMILY_PASSWORD_HASH = hashPassword('the-old-family-one');
  const f = await signIn('the-old-family-one');
  assert.equal((await (await people.GET(req('GET', null, { cookie: f }))).json()).role, 'family');
  delete process.env.FAMILY_PASSWORD_HASH;
});

test('satellite key: admin sets it, everyone signed in can use it', async () => {
  reset(); const a = await signIn(), f = await signIn('family-pass-1');
  assert.equal((await places.PUT(req('PUT', { mapKey: 'bad key<script>' }, { cookie: a }))).status, 400);
  assert.equal((await places.PUT(req('PUT', { mapKey: 'AIza' + 'a'.repeat(35) }, { cookie: a }))).status, 200);
  assert.match((await (await people.GET(req('GET', null, { cookie: f }))).json()).mapKey, /^AIza/);
});

test('houses show for everyone, plain alert places do not', async () => {
  reset(); const a = await signIn(), f = await signIn('family-pass-1');
  await places.POST(req('POST', { name: 'Home', lat: 34.1, lon: -86.3, radius: 150, house: true }, { cookie: a }));
  await places.POST(req('POST', { name: 'School', lat: 34.2, lon: -86.3, radius: 150 }, { cookie: a }));
  const v = await (await people.GET(req('GET', null, { cookie: f }))).json();
  assert.deepEqual(v.houses.map((h) => h.name), ['Home']); assert.equal(v.places, undefined);
});

test('photos: admin only, small JPEGs only, and they can come off', async () => {
  reset();
  const c = await signIn(), fam = await signIn('family-pass-1'), a = await add(c, 'Mom'), pic = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(20000);
  const put = async (photo, cookie = c) => (await people.PATCH(req('PATCH', { id: a.id, photo }, { cookie }))).status;
  assert.equal(await put(pic, fam), 403); assert.equal(await put(pic, ''), 401);
  for (const bad of ['data:image/svg+xml;base64,/9j/AA', 'https://x.test/a.jpg', pic + 'A'.repeat(5000), 7, 'data:image/jpeg;base64,/9j/AA"onerror=']) assert.equal(await put(bad), 400);
  assert.equal(await put(pic), 200);
  const seen = await (await people.GET(req('GET', null, { cookie: fam }))).json(); assert.ok(seen.people[0].photoV && !JSON.stringify(seen).includes('9j'));
  assert.equal((await (await people.GET(new Request('https://x.test/api?photos=1', { headers: { cookie: fam } }))).json()).photos[a.id], pic);
  assert.equal((await send(a.key)).status, 200); assert.ok(mem.includes(pic));
  assert.equal(await put(''), 200); assert.ok(!mem.includes('9j'));
});

test('address search: admin only, both sources, and a plain answer when nothing is found', async () => {
  reset(); const find = await import('../api/find.js'), real = globalThis.fetch;
  const c = await signIn(), fam = await signIn('family-pass-1'), go = (q, cookie) => find.POST(req('POST', { q }, { cookie }));
  try {
    globalThis.fetch = async (u) => Response.json(String(u).includes('census') ? { result: { addressMatches: [{ matchedAddress: '12 OAK RD, HORTON, AL, 35980', coordinates: { x: -86.3, y: 34.2 } }] } } : []);
    assert.equal((await go('12 oak rd horton al', fam)).status, 403); assert.equal((await go('12 oak', '')).status, 401);
    assert.deepEqual((await (await go('12 oak rd horton al', c)).json()).found, [{ label: '12 Oak Rd, Horton, AL 35980', lat: 34.2, lon: -86.3 }]);
    assert.equal((await go('no such place', c)).status, 404);
    globalThis.fetch = async () => { throw new Error('down'); }; assert.equal((await go('12 oak rd', c)).status, 502);
  } finally { globalThis.fetch = real; }
});

test('storage on your own web host: carries over, locks, refuses stale saves and strangers', async (t) => {
  const { spawn, spawnSync } = await import('node:child_process'), fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path'), crypto = await import('node:crypto');
  if (spawnSync('php', ['-v']).status !== 0 || !fs.existsSync('../storage/store.php')) return t.skip('needs PHP');
  const { hostBackend } = await import('../lib/store.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fm-')), web = path.join(home, 'site.com/family-map'), key = crypto.randomBytes(32).toString('base64url'), url = 'http://127.0.0.1:8177/family-map/store.php';
  fs.mkdirSync(web, { recursive: true }); fs.writeFileSync(path.join(web, 'store.php'), fs.readFileSync('../storage/store.php', 'utf8').replace('PUT-KEY-HASH-HERE', crypto.createHash('sha256').update(key).digest('hex')));
  const php = spawn('php', ['-S', '127.0.0.1:8177', '-t', path.join(home, 'site.com')], { stdio: 'ignore', env: { ...process.env, PHP_CLI_SERVER_WORKERS: '4' } });
  try {
    for (let i = 0; i < 40; i++) { try { await fetch(url); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    assert.equal((await fetch(url)).status, 404); assert.equal((await fetch(url, { headers: { 'x-store-key': 'x'.repeat(43) } })).status, 404);
    const b = hostBackend(url, key, { read: async () => ({ state: { hello: 'from blob' } }) });
    const a = await b.read(); assert.deepEqual(a, { state: { hello: 'from blob' }, etag: 'none' });
    assert.equal(await b.write({ n: 1, who: 'Steven' }, 'none'), true); assert.equal(await b.write({ n: 9 }, 'none'), false);
    const c = await b.read(); assert.equal(c.state.n, 1);
    const race = await Promise.all([2, 3, 4, 5].map((n) => b.write({ n }, c.etag))); assert.equal(race.filter(Boolean).length, 1);
    const file = fs.readFileSync(path.join(home, 'family-map-data/state.bin')); assert.ok(!file.includes('Steven'));
    assert.ok(fs.readdirSync(path.join(home, 'family-map-data')).some((x) => x.startsWith('backup-')));
    await assert.rejects(hostBackend(url, 'y'.repeat(43)).read());
  } finally { php.kill(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('everyone can set their own photo with their own key, and only their own', async () => {
  reset();
  const c = await signIn(), a = await add(c, 'Mom'), b = await add(c, 'Dad'), pic = 'data:image/jpeg;base64,/9j/' + 'A'.repeat(300);
  const put = (key, body) => checkin.PUT(req('PUT', body, key ? { authorization: `Bearer ${key}` } : {}));
  assert.equal((await put(null, { photo: pic })).status, 401); assert.equal((await put(a.key, { photo: 'nope' })).status, 400);
  assert.equal((await put(a.key, { photo: pic, id: b.id })).status, 200);
  const st = JSON.parse(mem); assert.equal(st.people[a.id].photo, pic); assert.ok(!st.people[b.id].photo);
  assert.equal((await (await checkin.GET(req('GET', null, { authorization: `Bearer ${a.key}` }))).json()).photo, pic);
  assert.equal((await put(a.key, { photo: '' })).status, 200); assert.ok(!JSON.parse(mem).people[a.id].photo);
});

test('OwnTracks on iPhones: own key, late spots in order, and nothing noisy', async () => {
  reset(); const ot = await import('../api/owntracks.js'), c = await signIn(), a = await add(c, 'Mom'), now = Math.floor(Date.now() / 1000);
  const go = (o, key = a.key) => ot.POST(new Request('https://x.test/api/owntracks', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Basic ' + Buffer.from(`family:${key}`).toString('base64') }, body: o === '' ? '' : JSON.stringify(o) }));
  const loc = (ago, lat, more) => ({ _type: 'location', lat, lon: -86.3, acc: 12, batt: 77, tst: now - ago, tid: 'MO', ...more });
  const last = () => JSON.parse(mem).people[a.id].last;
  assert.equal((await go(loc(0, 34.1), 'nope')).status, 401); assert.equal((await go(loc(0, 34.1), a.key.slice(0, -1) + (a.key.endsWith('A') ? 'B' : 'A'))).status, 401);
  for (const o of ['', { _type: 'lwt', tst: now }, { _type: 'transition' }]) { const r = await go(o); assert.equal(r.status, 200); assert.deepEqual(await r.json(), []); }
  assert.equal(last(), null);
  // no signal for a while: four saved-up spots arrive at once, oldest first
  for (const [ago, lat] of [[3600, 34.1], [2400, 34.2], [1200, 34.3], [60, 34.4]]) assert.deepEqual(await (await go(loc(ago, lat))).json(), []);
  assert.deepEqual([last().lat, last().battery, last().via, last().at], [34.4, 77, 'owntracks', (now - 60) * 1000]);
  await go(loc(900, 34.25)); assert.equal(last().lat, 34.4);                       // older than what we have
  await go(loc(30, 34.45)); assert.equal(last().lat, 34.4);                        // too soon after the last one
  await go(loc(30, 34.45, { t: 'u' })); assert.equal(last().lat, 34.45);           // sent by hand
  await go(loc(3 * 86400, 35)); await go(loc(-7200, 35)); assert.equal(last().lat, 34.45);
});

test('family can turn on alerts, but not touch places, and a new family password stops theirs', async () => {
  reset(); const c = await signIn(), f = await signIn('family-pass-1'), k = (await add(c, 'Mom')).key, got = [];
  setSender(async (s, body) => { got.push([s.endpoint.slice(-1), JSON.parse(body).title]); });
  const sub = (e, more) => ({ subscription: { endpoint: 'https://web.push.apple.com/' + e, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }, ...more });
  assert.equal((await notify.POST(req('POST', sub('x')))).status, 401);
  assert.equal((await notify.GET(req('GET', null, { cookie: f }))).status, 200);
  assert.equal((await notify.POST(req('POST', sub('a'), { cookie: c }))).status, 200); assert.equal((await notify.POST(req('POST', sub('f'), { cookie: f }))).status, 200);
  const w = etag; assert.equal((await notify.POST(req('POST', sub('f', { quiet: true }), { cookie: f }))).status, 200); assert.equal(etag, w); assert.equal(got.splice(0).length, 2);
  assert.equal((await places.POST(req('POST', { name: 'X', lat: 34, lon: -86, radius: 150 }, { cookie: f }))).status, 403);
  await send(k, { lat: 34.3 }); await places.POST(req('POST', { name: 'Home', lat: 34.1, lon: -86.3, radius: 150 }, { cookie: c }));
  const s = JSON.parse(mem); for (const p of Object.values(s.people)) p.last.received = 0; mem = JSON.stringify(s);
  await send(k, { lat: 34.1 }); assert.deepEqual(got.splice(0).sort(), [['a', 'Mom got to Home'], ['f', 'Mom got to Home']]);
  assert.equal((await login.PUT(req('PUT', { current: 'test-pass-phrase', family: 'a-new-family-one' }, { cookie: c }))).status, 200);
  assert.deepEqual(JSON.parse(mem).push.subs.map((x) => x.role), ['admin']);
});

test('a message names who it is from and to, reaches the other devices, and is not saved', async () => {
  reset(); const message = await import('../api/message.js'), c = await signIn(), f = await signIn('family-pass-1'), a = await add(c, 'Dad'), b = await add(c, 'Mom'), got = [];
  setSender(async (s, body) => { const n = JSON.parse(body); got.push([s.endpoint.slice(-1), n.title, n.body]); });
  const go = (o, cookie = f) => message.POST(req('POST', { from: a.id, to: b.id, text: "I'm on my way.", ...o }, cookie ? { cookie } : {}));
  assert.equal((await go({}, null)).status, 401); assert.equal((await go({})).status, 409);
  for (const e of ['a', 'f']) await notify.POST(req('POST', { subscription: { endpoint: 'https://web.push.apple.com/' + e, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } } }, { cookie: c }));
  got.length = 0; const w = etag;
  for (const bad of [{ from: '' }, { from: '__proto__' }, { to: 'nobody' }, { text: ' ' }, { text: 'x'.repeat(151) }]) assert.equal((await go(bad)).status, 400);
  assert.equal((await go({ skip: 'https://web.push.apple.com/a' })).status, 200); assert.deepEqual(got.splice(0), [['f', 'Dad', "Hey Mom, I'm on my way."]]);
  assert.equal((await go({ to: 'all' })).status, 200); assert.deepEqual(got.map((x) => x[2]), ["Hey everybody, I'm on my way.", "Hey everybody, I'm on my way."]);
  assert.equal(etag, w);
});

test("a message goes only to that person's own devices once they're known, and the admin is only asked once", async () => {
  reset(); const message = await import('../api/message.js'), c = await signIn(), f = await signIn('family-pass-1'), a = await add(c, 'Dad'), b = await add(c, 'Mom'), k = await add(c, 'Kid'), got = [];
  setSender(async (s) => { got.push(s.endpoint.slice(-1)); });
  const sub = (e, cookie, more) => notify.POST(req('POST', { subscription: { endpoint: 'https://web.push.apple.com/' + e, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }, ...more }, { cookie }));
  await sub('d', c, { me: a.id }); await sub('m', f); await sub('k', f, { me: k.id }); got.length = 0;
  const go = async (to) => (await message.POST(req('POST', { from: a.id, to, text: 'hi', skip: 'https://web.push.apple.com/d' }, { cookie: c }))).json();
  assert.equal((await go(b.id)).only, false); assert.deepEqual(got.splice(0).sort(), ['k', 'm']);
  await sub('m', f, { me: b.id, quiet: true }); await sub('m', f, { quiet: true }); const w = etag; await sub('m', f, { me: b.id, quiet: true }); assert.equal(etag, w);
  assert.equal((await go(b.id)).only, true); assert.deepEqual(got.splice(0), ['m']);
  await go('all'); assert.deepEqual(got.splice(0).sort(), ['k', 'm']);
  const me = async (cookie) => (await (await people.GET(req('GET', null, { cookie }))).json()).me;
  assert.equal((await message.PUT(req('PUT', { me: a.id }, { cookie: f }))).status, 403); assert.equal((await message.PUT(req('PUT', { me: 'x' }, { cookie: c }))).status, 404);
  assert.equal(await me(c), undefined); assert.equal((await message.PUT(req('PUT', { me: a.id }, { cookie: c }))).status, 200);
  assert.equal(await me(c), a.id); assert.equal(await me(f), undefined);
});

// ---- help, storms, quiet phones, low batteries, one-hour links ----
const later = (fn) => { const s = JSON.parse(mem); fn(s); mem = JSON.stringify(s); };
const subOf = (e, more) => ({ subscription: { endpoint: 'https://web.push.apple.com/' + e, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } }, ...more });
const hear = (got) => setSender(async (s, body) => { got.push([s.endpoint.slice(-1), JSON.parse(body)]); });

test('low battery: one alert, not to their own phone, again only after charging', async () => {
  reset(); const c = await signIn(), a = await add(c, 'Mom'), got = []; hear(got);
  await notify.POST(req('POST', subOf('m', { me: a.id }), { cookie: c })); await notify.POST(req('POST', subOf('d'), { cookie: c })); got.length = 0;
  const at = async (battery, more) => { later((s) => { if (s.people[a.id].last) s.people[a.id].last.received = 0; }); await send(a.key, { battery, ...more }); return got.splice(0).map((g) => [g[0], g[1].title]); };
  assert.deepEqual(await at(50), []); assert.deepEqual(await at(12, { charging: true }), []);
  assert.deepEqual(await at(12), [['d', "Mom's phone is at 12%"]]); assert.deepEqual(await at(9), []); assert.deepEqual(await at(20), []); assert.deepEqual(await at(10), []);
  await at(80); assert.equal((await at(14)).length, 1);
});

test('the Android app can say it is paused or location is off, once, with its own key only', async () => {
  reset(); const status = { POST: checkin.PATCH }, c = await signIn(), a = await add(c, 'Mom'), got = []; hear(got); await notify.POST(req('POST', subOf('d'), { cookie: c })); got.length = 0;
  await send(a.key); const go = (b, key = a.key) => status.POST(req('POST', b, { authorization: `Bearer ${key}` })), titles = () => got.splice(0).map((g) => g[1].title), see = async () => (await (await people.GET(req('GET', null, { cookie: c }))).json()).people[0];
  assert.equal((await go({ state: 'paused' }, 'nope')).status, 401);
  await go({ state: 'paused' }); await go({ state: 'paused' }); assert.deepEqual(titles(), ['Mom paused check-ins']); assert.equal((await see()).off.why, 'paused');
  await go({ state: 'ok' }); assert.deepEqual(titles(), ["Mom's check-ins are back on"]); assert.equal((await see()).off, null);
  await go({ state: 'permission' }); assert.deepEqual(titles(), ["Mom's location isn't allowed all the time"]); await go({ state: 'location' }); assert.deepEqual(titles(), ['Mom turned off location']);
  await go({ state: 'ok', battery: 8 }); assert.ok(titles().includes("Mom's phone is at 8%")); await go({ state: '__proto__' }); assert.deepEqual(titles(), []);
});

test('timer: tornado warnings by last spot, once per storm; quiet phones after a day; only with its own key', async () => {
  reset(); const w = await import('../api/watch.js'), c = await signIn(), a = await add(c, 'Mom'), b = await add(c, 'Dad'), k = await add(c, 'Kid'), got = []; hear(got);
  await send(a.key); await send(b.key, { lat: 34.11 }); await send(k.key, { lat: 36 }); await notify.POST(req('POST', subOf('d', { tz: 'America/Chicago' }), { cookie: c })); got.length = 0;
  const box = { type: 'Polygon', coordinates: [[[-86.5, 34], [-86, 34], [-86, 34.3], [-86.5, 34.3], [-86.5, 34]]] };
  const storm = (n, more = {}) => ({ geometry: box, properties: { id: 'x' + n, status: 'Actual', messageType: 'Alert', expires: new Date(Date.now() + 18e5).toISOString(), parameters: { VTEC: [`/O.NEW.KBMX.TO.W.00${n}.261223T0400Z-261223T0445Z/`] }, ...more } });
  let sky = []; w.setWeather(async () => sky === null ? { ok: false, status: 503 } : { ok: true, json: async () => ({ features: sky }) });
  const key = (await (await people.GET(req('GET', null, { cookie: c }))).json()).watch.key, go = async (h = { 'x-watch': key }) => (await w.POST(req('POST', {}, h))).status, take = () => got.splice(0).map((g) => g[1]);
  const f = await signIn('family-pass-1'); assert.equal((await (await people.GET(req('GET', null, { cookie: f }))).json()).watch, undefined);
  assert.equal(await go({}), 401); assert.equal(await go({ 'x-watch': 'no' }), 401); assert.equal(await go(), 200); assert.deepEqual(take(), []);
  sky = [storm(12, { status: 'Test' })]; await go(); assert.deepEqual(take(), []);
  sky = [storm(12)]; await go(); const [n, ...rest] = take(); assert.equal(rest.length, 0); assert.equal(n.title, 'TORNADO WARNING where Mom and Dad are'); assert.match(n.body, /Until \d+:\d\d [AP]M\.$/); assert.ok(n.loud && !n.silent);
  const tag = etag; await go(); assert.deepEqual(take(), []); assert.equal(etag, tag);                                      // same storm: no repeat, nothing saved
  sky = null; await go(); assert.ok(JSON.parse(mem).people[a.id].warn);                                                   // weather service down: keep what we knew
  sky = []; await go(); assert.ok(!JSON.parse(mem).people[a.id].warn); sky = [storm(12)]; await go(); assert.deepEqual(take(), []); sky = [storm(13)]; await go(); assert.equal(take().length, 1);
  sky = []; later((s) => { s.people[b.id].last.received -= 25 * 36e5; }); await go(); await go(); assert.deepEqual(take().map((x) => x.title), ['Nothing from Dad for a day']);
  assert.equal((await send(b.key)).status, 200); assert.ok(!JSON.parse(mem).people[b.id].quietTold);
});

test('help reaches everybody but the phone it came from, from the map or the app, and can be ended', async () => {
  reset(); const help = await import('../api/help.js'), c = await signIn(), f = await signIn('family-pass-1'), a = await add(c, 'Mom'), b = await add(c, 'Dad'), got = []; hear(got);
  const night = { tz: 'UTC', hours: { from: (new Date().getUTCHours() + 23) % 24, to: (new Date().getUTCHours() + 2) % 24 } };
  await notify.POST(req('POST', subOf('m'), { cookie: f })); await notify.POST(req('POST', subOf('d', night), { cookie: c })); got.length = 0;
  const see = async () => (await (await people.GET(req('GET', null, { cookie: f }))).json()).people.find((p) => p.name === 'Mom').help;
  assert.equal((await help.POST(req('POST', { id: a.id }))).status, 401); assert.equal((await help.POST(req('POST', { id: 'x' }, { cookie: f }))).status, 400);
  assert.equal((await help.POST(req('POST', { id: a.id, lat: 34.2, lon: -86.3, acc: 9, skip: 'https://web.push.apple.com/m' }, { cookie: f }))).status, 200);
  assert.deepEqual(got.splice(0), [['d', { title: 'MOM NEEDS HELP', body: 'Tap to see where they are.', who: a.id, loud: true }]]);
  assert.deepEqual([(await see()).lat, (await see()).fresh], [34.2, true]); assert.equal(JSON.parse(mem).people[a.id].last, null);
  await help.POST(req('POST', { clear: true, id: a.id }, { cookie: c })); assert.equal(got.splice(0)[0][1].title, 'Mom is OK now'); assert.equal(await see(), null);
  assert.equal((await help.POST(req('POST', { id: b.id }, { authorization: `Bearer ${a.key}` }))).status, 200);   // the key decides who, not the message
  assert.ok(got.splice(0).every((g) => g[1].title === 'MOM NEEDS HELP')); assert.equal((await help.POST(req('POST', {}, { authorization: 'Bearer fm_nope' }))).status, 401);
  const message = await import('../api/message.js'); await message.POST(req('POST', { from: a.id, to: 'all', text: 'hi' }, { cookie: c }));
  assert.deepEqual(got.splice(0).map((g) => [g[0], g[1].silent === true]).sort(), [['d', true], ['m', false]]);       // overnight: arrives without a sound
  await notify.POST(req('POST', subOf('d', { quiet: true, hours: false }), { cookie: c })); await message.POST(req('POST', { from: a.id, to: 'all', text: 'hi' }, { cookie: c })); assert.ok(got.every((g) => !g[1].silent));
});

test('a one-hour link shows one person, and stops', async () => {
  reset(); const share = await import('../api/share.js'), { PUT: open } = share, c = await signIn(), f = await signIn('family-pass-1'), a = await add(c, 'Mom'), b = await add(c, 'Dad'); await send(a.key); await send(b.key, { lat: 35 });
  assert.equal((await share.POST(req('POST', { id: a.id }))).status, 401);
  const { token } = await (await share.POST(req('POST', { id: a.id }, { cookie: f }))).json(), look = () => open(req('POST', { token }));
  assert.ok(!mem.includes(token)); const r = await look(), d = await r.json(); assert.equal(d.name, 'Mom'); assert.ok(!JSON.stringify(d).includes('Dad') && !JSON.stringify(d).includes('battery') && !JSON.stringify(d).includes(a.id));
  for (const t of ['', 'x', 'A'.repeat(24), '__proto__']) assert.equal((await open(req('POST', { token: t }))).status, 410);
  const { shares } = await (await people.GET(req('GET', null, { cookie: f }))).json(); assert.equal(shares.length, 1); assert.ok(!JSON.stringify(shares).includes(token));
  later((s) => { for (const x of Object.values(s.shares)) x.until = Date.now() - 1; }); assert.equal((await look()).status, 410);
  const two = await (await share.POST(req('POST', { id: a.id }, { cookie: f }))).json(); assert.equal(Object.keys(JSON.parse(mem).shares).length, 1);
  const s2 = (await (await people.GET(req('GET', null, { cookie: f }))).json()).shares[0]; await share.DELETE(req('DELETE', { sid: s2.sid }, { cookie: f })); assert.equal((await open(req('POST', { token: two.token }))).status, 410);
});

test('says where people are, how long, and how far from home', async () => {
  reset(); const near = await import('../api/find.js'), c = await signIn(), a = await add(c, 'Mom'); await places.POST(req('POST', { name: 'Home', lat: 34.1, lon: -86.3, radius: 150, house: true }, { cookie: c }));
  const see = async () => (await (await people.GET(req('GET', null, { cookie: c }))).json()).people[0], move = async (lat) => { later((s) => { if (s.people[a.id].last) s.people[a.id].last.received = 0; }); await send(a.key, { lat }); return see(); };
  let p = await move(34.1); const t = p.place.since; assert.equal(p.place.name, 'Home'); assert.equal((await move(34.1002)).place.since, t);
  p = await move(34.3); assert.equal(p.place, null); assert.equal(p.homeward, false); p = await move(34.25); assert.equal(p.homeward, true); p = await move(34.2505); assert.equal(p.homeward, true);
  const asked = []; near.setLookup(async (u) => { asked.push(u); return { ok: true, json: async () => u.includes('nominatim') ? { address: { road: 'Main Street', town: 'Arab' } } : { routes: [{ duration: 1380 }] } }; });
  const get = async () => (await (await near.GET(req('GET', null, { cookie: c }))).json()).near[a.id];
  assert.deepEqual(await get(), { spot: '34.2505,-86.3', road: 'Main Street, Arab', home: { name: 'Home', min: 23 } }); await get(); assert.equal(asked.length, 2); assert.ok(!asked.join().includes('Mom'));
  assert.equal((await near.GET(req('GET', null))).status, 401); p = await move(34.4); assert.equal(p.homeward, false);
});

test('shows charging from Android and iPhones, and an iPhone still at home can say so', async () => {
  reset(); const ot = await import('../api/owntracks.js'), c = await signIn(), a = await add(c, 'Mom'), b = await add(c, 'Dad'), now = Math.floor(Date.now() / 1000), all = async () => Object.fromEntries((await (await people.GET(req('GET', null, { cookie: c }))).json()).people.map((p) => [p.name, p.last?.charging]));
  const go = (o) => ot.POST(new Request('https://x.test/api/owntracks', { method: 'POST', headers: { authorization: 'Basic ' + Buffer.from(`family:${a.key}`).toString('base64') }, body: JSON.stringify({ _type: 'location', lat: 34.1, lon: -86.3, acc: 9, batt: 60, ...o }) }));
  await go({ tst: now - 1200, bs: 1 }); await send(b.key, { battery: 50, charging: true }); assert.deepEqual(await all(), { Mom: false, Dad: true });
  const w = etag; await go({ tst: now - 600, bs: 1, t: 'p' }); assert.equal(etag, w); await go({ tst: now - 500, bs: 2, t: 'p' }); assert.equal((await all()).Mom, true); await go({ tst: now - 30, bs: 1 }); assert.equal((await all()).Mom, false);
});
