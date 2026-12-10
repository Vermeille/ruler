import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createClerkBridge } from './clerk.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
};
const publicFile = /^(?:\/(?:index|narrative)\.html|\/assets\/[a-z\d][a-z\d._-]*\.(?:js|css|webp|png)|\/i18n\/(?:[a-f\d]{12}\/[a-z][a-z-]*\.js|menu\.css))$/i;

async function serveFile(directory, method, pathname) {
  if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const path = pathname === '/' ? '/index.html' : pathname;
  if (!publicFile.test(path)) return new Response('Not found', { status: 404 });
  const file = resolve(directory, '.' + path);
  const extension = extname(file);
  let info;
  try { info = await stat(file); } catch (error) {
    if (error.code === 'ENOENT') return new Response('Not found', { status: 404 });
    throw error;
  }
  if (!info.isFile()) return new Response('Not found', { status: 404 });
  const headers = {
    'Content-Type': types[extension],
    'Content-Length': String(info.size),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': extension === '.html' || path === '/i18n/menu.css' ? 'no-cache' : 'public, max-age=31536000, immutable',
  };
  return new Response(method === 'HEAD' ? null : Readable.toWeb(createReadStream(file)), { headers });
}

export function createExecutiveOfficeServer({ siteDirectory, origin, access }) {
  const publicOrigin = new URL(origin).origin;
  const clerk = createClerkBridge({ origin: publicOrigin, authorize: access?.authorize });

  return createServer(async (req, res) => {
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    try {
      const target = new URL(req.url, publicOrigin);
      if (!req.url.startsWith('/') || target.origin !== publicOrigin) {
        res.writeHead(400).end('Invalid request target');
        return;
      }

      let response;
      if (target.pathname.startsWith('/__commonwealth/')) {
        const request = new Request(target, {
          method: req.method,
          headers: req.headers,
          signal: abort.signal,
          ...(req.method === 'GET' || req.method === 'HEAD' ? {} : { body: Readable.toWeb(req), duplex: 'half' }),
        });
        response = await access?.handle(request) ?? await clerk(request);
      } else {
        response = await serveFile(siteDirectory, req.method, target.pathname);
      }

      if (res.destroyed) {
        await response.body?.cancel();
        return;
      }
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) await pipeline(Readable.fromWeb(response.body), res);
      else res.end();
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) res.destroy();
      else res.writeHead(500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end('{"error":"Executive Office could not complete the request."}');
    }
  });
}
