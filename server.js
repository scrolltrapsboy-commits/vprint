'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 10000);
const WORKER_PORT = Number(process.env.WORKER_PORT || 5001);
const WORKER_URL = 'http://127.0.0.1:' + WORKER_PORT;
const API_PREFIXES = ['/health', '/convert', '/status/', '/slides/', '/cancel/', '/list', '/api/print-bridge/'];
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg', '.glb': 'model/gltf-binary'
};

const worker = spawn('python3', [
  '-m', 'gunicorn', '--bind', '127.0.0.1:' + WORKER_PORT,
  '--workers', '1', '--threads', '16', '--timeout', '300', 'app:app'
], {
  cwd: path.join(ROOT, 'render_backend'),
  env: { ...process.env, FRONTEND_ROOT: ROOT },
  stdio: ['ignore', 'inherit', 'inherit']
});

worker.on('exit', (code) => {
  console.error('[VPRINT] Python API worker exited:', code);
  if (!process.env.ALLOW_WORKER_EXIT) process.exit(1);
});

function proxy(req, res) {
  const target = new URL(req.url, WORKER_URL);
  const upstream = http.request(target, {
    method: req.method,
    headers: { ...req.headers, host: '127.0.0.1:' + WORKER_PORT }
  }, (upstreamRes) => {
    res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
    upstreamRes.pipe(res);
  });
  upstream.on('error', (err) => {
    console.error('[VPRINT] API proxy error:', err.message);
    if (!res.headersSent) {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Backend worker is starting or unavailable.' }));
    }
  });
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (API_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(prefix))) {
    return proxy(req, res);
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain' });
    return res.end('Method Not Allowed');
  }

  let requested;
  try { requested = decodeURIComponent(pathname); }
  catch (_) {
    res.writeHead(400); return res.end('Bad Request');
  }
  if (requested === '/') requested = '/index.html';
  const filePath = path.resolve(ROOT, '.' + requested);
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('Not Found');
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'content-length': stat.size,
      'cache-control': path.extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('[VPRINT] Frontend + API gateway listening on port', PORT);
});
