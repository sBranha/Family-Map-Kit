// One private JSON file. Writes only succeed if nobody else wrote in between.
import { get, head, put, BlobPreconditionFailedError } from '@vercel/blob';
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

let backend = blobBackend;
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
