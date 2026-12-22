// Local preview with in-memory storage: node test/serve.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { setBackend } from '../lib/store.js'; import { emptyState, hashPassword } from '../lib/core.js';
process.env.SETUP_PASSWORD = 'setup-word-1';
const start = emptyState(); if (!process.env.FRESH) start.auth = { admin: hashPassword('test-pass-phrase'), family: hashPassword('family-pass-1') };
let mem = JSON.stringify(start), v = 1; setBackend({ async read() { return { state: JSON.parse(mem), etag: v }; }, async write(s, e) { if (e !== v) return false; mem = JSON.stringify(s); v++; return true; } });
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const csp = JSON.parse(fs.readFileSync('vercel.json')).headers[0].headers.find((h) => h.key.startsWith('Content-Sec')).value;
http.createServer(async (q, s) => {
  const u = new URL(q.url, 'http://localhost:8099');
  if (u.pathname.startsWith('/api/')) {
    const m = await import(`..${u.pathname}.js`); const c = []; for await (const x of q) c.push(x);
    const r = await m[q.method](new Request(u, { method: q.method, headers: q.headers, body: c.length ? Buffer.concat(c) : undefined }));
    s.writeHead(r.status, Object.fromEntries(r.headers)); return s.end(await r.text());
  }
  let f = path.join('public', path.normalize(u.pathname === '/' ? '/index.html' : u.pathname)); if (!path.extname(f)) f += '.html';
  if (!fs.existsSync(f)) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream', 'content-security-policy': csp }); s.end(q.method === 'HEAD' ? '' : fs.readFileSync(f));
}).listen(process.env.PORT || 8099);
