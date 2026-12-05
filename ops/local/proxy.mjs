#!/usr/bin/env node
/**
 * VeriWaste OS Single-Origin Local HTTPS Reverse Proxy & Static Server
 * Listens on 0.0.0.0:<port from APP_ORIGIN> using .local/certs/server.{crt,key}.
 * Proxies /api/* and /health* -> http://127.0.0.1:${API_PORT:-3001}.
 * Serves static SPA assets from apps/web/dist/ (with clear fallback if unbuilt).
 */
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');

const APP_ORIGIN = process.env.APP_ORIGIN || 'https://127.0.0.1:8443';
const originUrl = new URL(APP_ORIGIN);
const LISTEN_HOST = process.env.PROXY_HOST || '0.0.0.0';
const LISTEN_PORT = Number(process.env.PROXY_PORT || originUrl.port || 8443);
const API_HOST = process.env.API_HOST || '127.0.0.1';
const API_PORT = Number(process.env.API_PORT || 3001);

const CERT_DIR = process.env.CERT_DIR || path.join(ROOT_DIR, '.local/certs');
const WEB_DIST = path.join(ROOT_DIR, 'apps/web/dist');

const KEY_PATH = path.join(CERT_DIR, 'server.key');
const CRT_PATH = path.join(CERT_DIR, 'server.crt');

if (!fs.existsSync(KEY_PATH) || !fs.existsSync(CRT_PATH)) {
  console.error(`[proxy.mjs] ERROR: TLS key/cert not found in ${CERT_DIR}. Run ops/local/tls.sh first.`);
  process.exit(1);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
};

function isApiOrHealth(pathname) {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/health' ||
    pathname.startsWith('/health/')
  );
}

function proxyToApi(req, res) {
  const headers = { ...req.headers };
  headers['x-forwarded-proto'] = 'https';
  headers['x-forwarded-host'] = req.headers.host || originUrl.host;
  headers['x-forwarded-for'] = req.socket?.remoteAddress || '127.0.0.1';

  const proxyReq = http.request(
    {
      hostname: API_HOST,
      port: API_PORT,
      path: req.url,
      method: req.method,
      headers
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res, { end: true });
    }
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    }
    res.end(
      JSON.stringify({
        error: 'VW_UPSTREAM_UNAVAILABLE',
        message: 'VeriWaste API backend is unreachable',
        detail: err.message
      })
    );
  });

  req.pipe(proxyReq, { end: true });
}

function serveStatic(req, res, pathname) {
  const indexHtml = path.join(WEB_DIST, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>VeriWaste OS Proxy Ready</title></head>
<body style="font-family: -apple-system, sans-serif; padding: 2rem;">
  <h1>VeriWaste OS HTTPS Proxy Active</h1>
  <p>Static frontend bundle (<code>apps/web/dist</code>) is not built yet.</p>
  <p>API &amp; health endpoints remain proxied under <code>/api/*</code> and <code>/health/*</code>.</p>
</body>
</html>`);
    return;
  }

  let relPath;
  try {
    relPath = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  // Normalize & guard against path traversal
  const resolved = path.resolve(WEB_DIST, '.' + relPath);
  if (!resolved.startsWith(WEB_DIST + path.sep) && resolved !== WEB_DIST) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  let filePath = resolved;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback for client routes without file extensions
    if (!path.extname(relPath)) {
      filePath = indexHtml;
    } else {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = filePath === indexHtml ? 'no-store' : 'public, max-age=3600';

  res.writeHead(200, {
    'content-type': contentType,
    'cache-control': cacheControl
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
    }
    res.end('Static read error');
  });
  stream.pipe(res);
}

const server = https.createServer(
  {
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CRT_PATH)
  },
  (req, res) => {
    let reqUrl;
    try {
      reqUrl = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }
    if (isApiOrHealth(reqUrl.pathname)) {
      proxyToApi(req, res);
    } else {
      serveStatic(req, res, reqUrl.pathname);
    }
  }
);

server.listen(LISTEN_PORT, LISTEN_HOST, () => {
  console.log(
    `[proxy.mjs] Listening on https://${LISTEN_HOST}:${LISTEN_PORT} -> API http://${API_HOST}:${API_PORT} (static: ${WEB_DIST})`
  );
});

function shutdown(signal) {
  console.log(`[proxy.mjs] Received ${signal}, closing...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
