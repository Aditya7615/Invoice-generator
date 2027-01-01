import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

loadEnvFile(path.join(root, '.env.local'));
loadEnvFile(path.join(root, '.env'));

const { default: health } = await import(path.join(root, 'api/health.js'));
const { default: bootstrap } = await import(path.join(root, 'api/bootstrap.js'));
const { default: bills } = await import(path.join(root, 'api/bills.js'));
const { default: bill } = await import(path.join(root, 'api/bill.js'));
const { default: settings } = await import(path.join(root, 'api/settings.js'));
const { default: counter } = await import(path.join(root, 'api/counter.js'));
const { getStorageKind } = await import(path.join(root, 'lib/runtime.js'));

const routes = {
  '/api/health': health,
  '/api/bootstrap': bootstrap,
  '/api/bills': bills,
  '/api/bill': bill,
  '/api/settings': settings,
  '/api/counter': counter,
};

const publicDir = path.join(root, 'public');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  if (url.pathname.startsWith('/api/')) {
    let handler = routes[url.pathname];
    if (!handler && url.pathname.startsWith('/api/bills/')) {
      const id = decodeURIComponent(url.pathname.slice('/api/bills/'.length));
      url.searchParams.set('id', id);
      req.url = `${url.pathname}?${url.searchParams.toString()}`;
      handler = bill;
    }
    if (!handler) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'API route not found' }));
      return;
    }
    req.query = Object.fromEntries(url.searchParams.entries());
    try {
      await handler(req, res);
    } catch (err) {
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: err.message || 'Server error' }));
      }
    }
    return;
  }

  const safePath = path.posix.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(publicDir, safePath === '/' ? 'index.html' : safePath);
  if (!filePath.startsWith(publicDir)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }
  if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    filePath = path.join(filePath, 'index.html');
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    if (!path.extname(filePath)) filePath = path.join(publicDir, 'index.html');
  }
  if (!fs.existsSync(filePath)) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', mimeTypes[path.extname(filePath)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-cache');
  fs.createReadStream(filePath).pipe(res);
});

const port = Number(process.env.PORT) || 3000;
server.listen(port, () => {
  console.log(`Garg Invoice Generator dev server running at http://localhost:${port}`);
  const kind = getStorageKind();
  console.log(`Storage: ${kind === 'vercel-blob' ? 'Vercel Blob (cloud)' : kind === 'unconfigured' ? 'UNCONFIGURED (connect Blob)' : 'Local filesystem (.data/)'} | PIN protection: ${process.env.SHOP_PIN ? 'ON' : 'OFF'}`);
});
