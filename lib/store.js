// One private JSON file. Writes only succeed if nobody else wrote in between.
import { get, head, put, BlobPreconditionFailedError } from '@vercel/blob';
import crypto from 'node:crypto'; import zlib from 'node:zlib';
import { emptyState, upgrade, usageAt } from './core.js';

const PATH = 'family-map/state.json';

export const blobBackend = {
  /** The version tag that comes with a download can be altered on the way (a compressed copy gets a "weak" one), and then
   *  no save ever matches it. `strict` asks storage itself for the tag, before and after reading, so the two surely belong together. */
  async read(strict = false) {
    const before = strict ? (await head(PATH)).etag : null;
    const r = await get(PATH, { access: 'private', useCache: false, headers: { 'accept-encoding': 'identity' } });
    if (!r || r.statusCode !== 200) return { state: emptyState(), etag: null };
    const state = JSON.parse(await new Response(r.stream).text()), etag = r.blob.etag.replace(/^W\//, '');
    if (!strict) return { state, etag };
    const after = (await head(PATH)).etag;
    console.warn('storage tags', JSON.stringify({ download: r.blob.etag, before, after, encoding: r.headers.get('content-encoding') }));
    return { state, etag: before === after ? after : 'changed-while-reading' };
  },
  async write(state, etag) {
    const opts = { access: 'private', contentType: 'application/json', cacheControlMaxAge: 60 };
    try {
      await put(PATH, JSON.stringify(state), etag ? { ...opts, allowOverwrite: true, ifMatch: etag } : { ...opts, allowOverwrite: false });
      return true;
    } catch (e) {
      if (e instanceof BlobPreconditionFailedError || /already exists/i.test(e?.message ?? '')) return false;
      throw e;
    }
  },
};

// Your own web host instead (storage/store.php), for families that outgrow the free Blob limit. Set STORE_URL and STORE_KEY.
// The host only ever sees scrambled data; the key that opens it stays on this server.
const sealKey = (k) => crypto.createHash('sha256').update(`family-map seal ${k}`).digest();
export function seal(text, k) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', sealKey(k), iv), b = Buffer.concat([c.update(zlib.gzipSync(text)), c.final()]); return Buffer.concat([Buffer.from('FM1'), iv, c.getAuthTag(), b]); }
export function unseal(buf, k) {
  if (buf.subarray(0, 3).toString() !== 'FM1') throw new Error('Storage file is not readable');
  const d = crypto.createDecipheriv('aes-256-gcm', sealKey(k), buf.subarray(3, 15)); d.setAuthTag(buf.subarray(15, 31));
  return zlib.gunzipSync(Buffer.concat([d.update(buf.subarray(31)), d.final()])).toString();
}
export const hostBackend = (url, key, old = blobBackend) => {
  const call = (method, body, headers = {}) => fetch(url, { method, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000), headers: { 'x-store-key': key, 'content-type': 'application/octet-stream', ...headers } });
  return {
    async read() {
      const r = await call('GET');
      if (r.status === 200) return { state: JSON.parse(unseal(Buffer.from(await r.arrayBuffer()), key)), etag: r.headers.get('x-store-tag') };
      if (r.status === 204 && r.headers.get('x-store-tag') === 'none') return { state: (await old.read()).state, etag: 'none' };   // first time: carry over what Blob has
      throw new Error(`Storage host answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
    },
    async write(state, etag) {
      const b = seal(JSON.stringify(state), key);
      const r = await call('POST', b.toString('base64'), { 'content-type': 'text/plain', 'x-store-if': etag, 'x-store-sum': crypto.createHash('sha256').update(b).digest('hex') });
      if (r.status === 200) return true; if (r.status === 412) return false;
      throw new Error(`Storage host answered ${r.status} to a save: ${(await r.text()).slice(0, 300)}`);
    },
  };
};

const own = () => Boolean(process.env.STORE_URL && process.env.STORE_KEY);
let backend = own() ? hostBackend(process.env.STORE_URL, process.env.STORE_KEY) : blobBackend;
export const setBackend = (b) => { backend = b; };   // tests only
export const read = async () => upgrade((await backend.read()).state);

/** fn changes the state and returns its result; return { saved: false } to skip the write. */
export async function update(fn, now = Date.now()) {
  for (let i = 0; i < 6; i++) {
    const { state, etag } = await backend.read(i > 0);
    upgrade(state);
    const result = fn(state);
    if (result?.saved === false) return result;
    const u = usageAt(state, now);
    state.usage = { month: u.month, writes: u.writes + 1 };
    if (await backend.write(state, etag)) return result;
    await new Promise((r) => setTimeout(r, 60 + Math.random() * 200 * (i + 1)));
  }
  throw new Error('Could not save after several tries');
}
