import * as db from './db.js';
import * as auth from './auth.js';

const MAX_BODY = 4 * 1024;
const MAX_SCORE_PER_LEVEL = 100_000; // și plafonul de credite câștigate într-o rundă
const MAX_ENDLESS_SCORE = 1_000_000;
const MAX_ENDLESS_WAVE = 1000;

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Cerere prea mare.'), { status: 413 });
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw Object.assign(new Error('JSON invalid.'), { status: 400 });
  }
}

const isSecure = (req) => req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
const clientIp = (req) => req.socket.remoteAddress || 'unknown';

function startSession(req, res, user) {
  const { token, maxAge } = auth.createSession(user.id);
  res.setHeader('Set-Cookie', auth.sessionCookie(token, maxAge, isSecure(req)));
}

const routes = {
  async 'POST /api/register'(req, res, send) {
    if (auth.rateLimited(clientIp(req))) return send(res, 429, { error: 'Prea multe încercări. Mai încearcă peste câteva minute.' });
    const { username, password } = await readJson(req);
    const invalid = auth.validateCredentials(username, password);
    if (invalid) return send(res, 400, { error: invalid });
    if (db.findUserByName(username)) return send(res, 409, { error: 'Există deja un cont cu acest utilizator sau email.' });

    const { hash, salt } = await auth.hashPassword(password);
    let id;
    try {
      id = db.createUser(username, hash, salt);
    } catch (err) {
      if (String(err.message).includes('UNIQUE')) return send(res, 409, { error: 'Există deja un cont cu acest utilizator sau email.' });
      throw err;
    }
    startSession(req, res, { id });
    send(res, 201, { user: { username: auth.displayName(username) }, progress: db.getProgress(id) });
  },

  async 'POST /api/login'(req, res, send) {
    if (auth.rateLimited(clientIp(req))) return send(res, 429, { error: 'Prea multe încercări. Mai încearcă peste câteva minute.' });
    const { username, password } = await readJson(req);
    if (typeof username !== 'string' || typeof password !== 'string') {
      return send(res, 400, { error: 'Completează utilizatorul și parola.' });
    }
    const user = db.findUserByName(username);
    const ok = user ? await auth.verifyPassword(password, user) : (await auth.dummyVerify(password), false);
    if (!ok) return send(res, 401, { error: 'Utilizator sau parolă greșită.' });

    startSession(req, res, user);
    send(res, 200, { user: { username: auth.displayName(user.username) }, progress: db.getProgress(user.id) });
  },

  async 'POST /api/logout'(req, res, send) {
    auth.destroySession(req);
    res.setHeader('Set-Cookie', auth.sessionCookie('', 0, isSecure(req)));
    send(res, 200, { ok: true });
  },

  async 'GET /api/me'(req, res, send) {
    const user = auth.sessionUser(req);
    if (!user) return send(res, 401, { error: 'Nu ești autentificat.' });
    send(res, 200, { user: { username: auth.displayName(user.username) }, progress: db.getProgress(user.id) });
  },

  async 'POST /api/progress'(req, res, send) {
    const user = auth.sessionUser(req);
    if (!user) return send(res, 401, { error: 'Nu ești autentificat.' });
    const { level, score, completed } = await readJson(req);

    const progress = db.getProgress(user.id);
    if (!Number.isInteger(level) || level < 1 || level > db.LEVEL_COUNT) return send(res, 400, { error: 'Nivel invalid.' });
    if (level > progress.unlockedLevel) return send(res, 403, { error: 'Nivelul nu e deblocat încă.' });
    if (!Number.isInteger(score) || score < 0 || score > MAX_SCORE_PER_LEVEL) return send(res, 400, { error: 'Scor invalid.' });

    db.saveLevelResult(user.id, level, score, completed === true);
    send(res, 200, { progress: db.getProgress(user.id) });
  },

  async 'POST /api/endless'(req, res, send) {
    const user = auth.sessionUser(req);
    if (!user) return send(res, 401, { error: 'Nu ești autentificat.' });
    const { score, wave } = await readJson(req);
    if (!Number.isInteger(score) || score < 0 || score > MAX_ENDLESS_SCORE) return send(res, 400, { error: 'Scor invalid.' });
    if (!Number.isInteger(wave) || wave < 1 || wave > MAX_ENDLESS_WAVE) return send(res, 400, { error: 'Val invalid.' });

    db.saveEndlessResult(user.id, score, wave, Math.min(score, MAX_SCORE_PER_LEVEL));
    send(res, 200, { progress: db.getProgress(user.id) });
  },

  async 'POST /api/upgrade'(req, res, send) {
    const user = auth.sessionUser(req);
    if (!user) return send(res, 401, { error: 'Nu ești autentificat.' });
    const { id } = await readJson(req);
    const error = db.buyUpgrade(user.id, id);
    if (error) return send(res, 400, { error });
    send(res, 200, { progress: db.getProgress(user.id) });
  },

  async 'GET /api/leaderboard'(req, res, send) {
    if (!auth.sessionUser(req)) return send(res, 401, { error: 'Nu ești autentificat.' });
    const leaderboard = db.getLeaderboard().map((row) => ({ ...row, username: auth.displayName(row.username) }));
    send(res, 200, { leaderboard });
  },
};

export async function handle(req, res, pathname, send) {
  const route = routes[`${req.method} ${pathname}`];
  if (!route) return send(res, 404, { error: 'Rută inexistentă.' });
  if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) {
    return send(res, 415, { error: 'Trimite JSON.' });
  }
  try {
    await route(req, res, send);
  } catch (err) {
    if (err.status) return send(res, err.status, { error: err.message });
    throw err;
  }
}
