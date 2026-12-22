import { randomBytes, scrypt, createHash, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import * as db from './db.js';

const scryptAsync = promisify(scrypt);
const KEY_LEN = 64;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 zile
export const COOKIE_NAME = 'zeppelin_session';

const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Contul se identifică fie prin nume de utilizator, fie prin email.
const isEmail = (id) => id.includes('@');

// Numele afișat altor jucători: pentru email, doar partea dinainte de „@”.
export function displayName(id) {
  if (!isEmail(id)) return id;
  const local = id.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 20);
  return local.length >= 3 ? local : `${local}-pilot`.slice(0, 20);
}

export function validateCredentials(username, password) {
  if (typeof username !== 'string') return 'Completează utilizatorul sau emailul.';
  if (isEmail(username) && (username.length > 254 || !EMAIL_RE.test(username))) return 'Adresa de email nu e validă.';
  if (!isEmail(username) && !USERNAME_RE.test(username)) {
    return 'Numele de utilizator trebuie să aibă 3–20 caractere: litere, cifre, „_”, „.” sau „-”. Poți folosi și o adresă de email.';
  }
  if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
    return 'Parola trebuie să aibă între 6 și 128 de caractere.';
  }
  return null;
}

export async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const key = await scryptAsync(password, salt, KEY_LEN);
  return { hash: key.toString('hex'), salt };
}

export async function verifyPassword(password, user) {
  const { hash } = await hashPassword(password, user.salt);
  return timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.password_hash, 'hex'));
}

// Hash fix folosit când userul nu există, ca timpul de răspuns să nu dezvăluie dacă numele e luat.
const DUMMY_USER = { salt: 'dummy-salt', password_hash: '00'.repeat(KEY_LEN) };
export const dummyVerify = (password) => verifyPassword(password, DUMMY_USER);

const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export function createSession(userId) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.insertSession(sha256(token), userId, expiresAt);
  return { token, maxAge: Math.floor(SESSION_TTL_MS / 1000) };
}

export function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function sessionUser(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (!token) return null;
  return db.findSessionUser(sha256(token)) ?? null;
}

export function destroySession(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
  if (token) db.deleteSession(sha256(token));
}

export function sessionCookie(token, maxAge, secure) {
  const parts = [`${COOKIE_NAME}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

// Limitare simplă, în memorie, a încercărilor de autentificare per IP.
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 20;

export function rateLimited(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt < now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count++;
  return entry.count > MAX_ATTEMPTS;
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of attempts) if (entry.resetAt < now) attempts.delete(ip);
  db.purgeExpiredSessions();
}, 10 * 60 * 1000).unref();
