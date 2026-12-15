import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

const firebaseConfig = {
  apiKey: process.env.FIREBASE_API_KEY,
  authDomain: process.env.FIREBASE_AUTH_DOMAIN,
  projectId: process.env.FIREBASE_PROJECT_ID,
  storageBucket: process.env.FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.FIREBASE_APP_ID,
};
const firebaseReady = Boolean(firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId);

// DATA_BACKEND=firebase|sqlite; implicit: firebase dacă cheile sunt completate, altfel sqlite.
const BACKEND = (process.env.DATA_BACKEND || (firebaseReady ? 'firebase' : 'sqlite')).toLowerCase();
if (BACKEND === 'firebase' && !firebaseReady) {
  console.error('DATA_BACKEND=firebase, dar lipsesc variabile FIREBASE_* din .env (vezi .env.example).');
  process.exit(1);
}
if (!['firebase', 'sqlite'].includes(BACKEND)) {
  console.error(`DATA_BACKEND necunoscut: "${BACKEND}". Folosește "firebase" sau "sqlite".`);
  process.exit(1);
}

// Backend-ul SQLite se încarcă doar când e folosit, ca să nu creeze baza de date în modul Firebase.
const api = BACKEND === 'sqlite' ? await import('./api-sqlite.js') : null;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function serveStatic(req, res, pathname) {
  const rel = normalize(decodeURIComponent(pathname === '/' ? '/index.html' : pathname));
  const filePath = join(PUBLIC_DIR, rel);
  if (!filePath.startsWith(PUBLIC_DIR + sep)) return sendJson(res, 403, { error: 'Acces interzis.' });
  try {
    if (!(await stat(filePath)).isFile()) throw new Error('not a file');
    const body = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[extname(filePath)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    sendJson(res, 404, { error: 'Nu există.' });
  }
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');

  try {
    if (pathname === '/api/config' && req.method === 'GET') {
      return sendJson(res, 200, { backend: BACKEND, firebase: BACKEND === 'firebase' ? firebaseConfig : null });
    }
    if (pathname.startsWith('/api/')) {
      if (!api) return sendJson(res, 404, { error: 'API-ul local e oprit: jocul folosește Firebase.' });
      return await api.handle(req, res, pathname, sendJson);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Metodă nepermisă.' });
    return await serveStatic(req, res, pathname);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Eroare de server.' });
  }
});

server.listen(PORT, () => {
  console.log(`Zeppelin IT rulează pe http://localhost:${PORT}  (backend: ${BACKEND})`);
});
