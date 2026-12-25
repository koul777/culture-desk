// npm run demo: shows the built screens with made-up performances. Needs no API key and no database, and collects nothing.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleCloudRequest } from '../server/cloud/handler.js';
import { demoPoster, demoSnapshot } from './demo-data.js';

const port = Number(process.env.PORT) || 4318, base = `http://127.0.0.1:${port}`;
const root = fileURLToPath(new URL('../dist/client/', import.meta.url));
await stat(resolve(root, 'index.html')).catch(() => { console.error('먼저 npm run build를 실행하세요.'); process.exit(1); });
globalThis.fetch = async () => { throw new Error('demo collects nothing'); };

const snapshot = demoSnapshot(base);
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };
createServer(async (request, reply) => {
  try {
    const url = new URL(request.url ?? '/', base), drawn = demoPoster(Number(/^\/demo-poster\/(\d+)\.svg$/.exec(url.pathname)?.[1]));
    if (drawn) { reply.writeHead(200, { 'content-type': mime['.svg'] }); reply.end(drawn); return; }
    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'HEAD'].includes(request.method ?? 'GET')) { reply.writeHead(405); reply.end(); return; }
      const response = await handleCloudRequest(new Request(url, { method: request.method }), { env: {}, readonlyFallback: { load: async () => snapshot } });
      reply.writeHead(response.status, Object.fromEntries(response.headers)); reply.end(Buffer.from(await response.arrayBuffer())); return;
    }
    const file = resolve(root, `.${url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname)}`);
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) { reply.writeHead(403); reply.end(); return; }
    const body = await readFile(file); reply.writeHead(200, { 'content-type': mime[extname(file)] ?? 'application/octet-stream' }); reply.end(body);
  } catch { reply.writeHead(404); reply.end(); }
}).listen(port, '127.0.0.1', () => console.log(`지어낸 예시 자료로 켰습니다: ${base} (끄기: Ctrl+C)`));
