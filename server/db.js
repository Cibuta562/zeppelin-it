import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEVELS, unlockedFrom } from '../public/js/levels.js';
import { UPGRADES, upgradeLevel } from '../public/js/upgrades.js';

export const LEVEL_COUNT = LEVELS.length;

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = process.env.DB_PATH || join(root, 'data', 'zeppelin.db');
mkdirSync(dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    salt          TEXT NOT NULL,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS progress (
    user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    unlocked_level INTEGER NOT NULL DEFAULT 1,
    credits        INTEGER NOT NULL DEFAULT 0,
    upgrades       TEXT NOT NULL DEFAULT '{}',
    updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS level_scores (
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    level      INTEGER NOT NULL,
    best_score INTEGER NOT NULL DEFAULT 0,
    completed  INTEGER NOT NULL DEFAULT 0,
    plays      INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, level)
  );
`);

// Migrare pentru bazele create înainte de hangar: creditele pornesc de la scorul deja obținut.
const progressColumns = db.prepare('PRAGMA table_info(progress)').all().map((c) => c.name);
if (!progressColumns.includes('credits')) {
  db.exec(`
    ALTER TABLE progress ADD COLUMN credits INTEGER NOT NULL DEFAULT 0;
    UPDATE progress SET credits = (SELECT COALESCE(SUM(best_score), 0) FROM level_scores WHERE level_scores.user_id = progress.user_id);
  `);
}
if (!progressColumns.includes('upgrades')) {
  db.exec(`ALTER TABLE progress ADD COLUMN upgrades TEXT NOT NULL DEFAULT '{}'`);
}
// Modul infinit: recordul nu intră în clasament, deci stă lângă progres, nu în level_scores.
if (!progressColumns.includes('endless_best')) {
  db.exec(`
    ALTER TABLE progress ADD COLUMN endless_best INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE progress ADD COLUMN endless_wave INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE progress ADD COLUMN endless_plays INTEGER NOT NULL DEFAULT 0;
  `);
}

const q = {
  insertUser: db.prepare('INSERT INTO users (username, password_hash, salt) VALUES (?, ?, ?)'),
  userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
  insertProgress: db.prepare('INSERT INTO progress (user_id) VALUES (?)'),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionUser: db.prepare(`
    SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ?`),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
  progress: db.prepare('SELECT unlocked_level, credits, upgrades, endless_best, endless_wave, endless_plays FROM progress WHERE user_id = ?'),
  levelScores: db.prepare('SELECT level, best_score, completed, plays FROM level_scores WHERE user_id = ? ORDER BY level'),
  upsertScore: db.prepare(`
    INSERT INTO level_scores (user_id, level, best_score, completed, plays) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT (user_id, level) DO UPDATE SET
      best_score = MAX(best_score, excluded.best_score),
      completed  = MAX(completed, excluded.completed),
      plays      = plays + 1,
      updated_at = datetime('now')`),
  unlock: db.prepare(`
    UPDATE progress SET unlocked_level = MAX(unlocked_level, ?), updated_at = datetime('now')
    WHERE user_id = ?`),
  saveEndless: db.prepare(`
    UPDATE progress SET
      endless_best  = MAX(endless_best, ?),
      endless_wave  = MAX(endless_wave, ?),
      endless_plays = endless_plays + 1,
      credits       = credits + ?,
      updated_at    = datetime('now')
    WHERE user_id = ?`),
  addCredits: db.prepare(`UPDATE progress SET credits = credits + ?, updated_at = datetime('now') WHERE user_id = ?`),
  setUpgrades: db.prepare(`
    UPDATE progress SET credits = ?, upgrades = ?, updated_at = datetime('now') WHERE user_id = ?`),
  leaderboard: db.prepare(`
    SELECT u.username, SUM(ls.best_score) AS total, SUM(ls.completed) AS completed
    FROM level_scores ls JOIN users u ON u.id = ls.user_id
    GROUP BY u.id ORDER BY total DESC LIMIT 10`),
};

export function createUser(username, passwordHash, salt) {
  db.exec('BEGIN');
  try {
    const { lastInsertRowid } = q.insertUser.run(username, passwordHash, salt);
    q.insertProgress.run(lastInsertRowid);
    db.exec('COMMIT');
    return Number(lastInsertRowid);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const findUserByName = (username) => q.userByName.get(username);

export const insertSession = (tokenHash, userId, expiresAt) => q.insertSession.run(tokenHash, userId, expiresAt);
export const findSessionUser = (tokenHash) => q.sessionUser.get(tokenHash, Date.now());
export const deleteSession = (tokenHash) => q.deleteSession.run(tokenHash);
export const purgeExpiredSessions = () => q.purgeSessions.run(Date.now());

export function getProgress(userId) {
  const row = q.progress.get(userId);
  const scores = q.levelScores.all(userId);
  const unlockedLevel = unlockedFrom(row?.unlocked_level ?? 1, (n) => scores.find((r) => r.level === n)?.completed);
  const levels = [];
  for (let level = 1; level <= LEVEL_COUNT; level++) {
    const s = scores.find((r) => r.level === level);
    levels.push({
      level,
      unlocked: level <= unlockedLevel,
      bestScore: s?.best_score ?? 0,
      completed: Boolean(s?.completed),
      plays: s?.plays ?? 0,
    });
  }
  return {
    unlockedLevel,
    totalScore: levels.reduce((sum, l) => sum + l.bestScore, 0),
    credits: row?.credits ?? 0,
    upgrades: parseUpgrades(row?.upgrades),
    endless: { bestScore: row?.endless_best ?? 0, bestWave: row?.endless_wave ?? 0, plays: row?.endless_plays ?? 0 },
    levels,
  };
}

function parseUpgrades(json) {
  let raw = {};
  try {
    raw = JSON.parse(json || '{}');
  } catch {}
  return Object.fromEntries(UPGRADES.map((u) => [u.id, upgradeLevel(raw, u.id)]));
}

export function saveLevelResult(userId, level, score, completed) {
  db.exec('BEGIN');
  try {
    q.upsertScore.run(userId, level, score, completed ? 1 : 0);
    q.addCredits.run(score, userId);
    if (completed && level < LEVEL_COUNT) q.unlock.run(level + 1, userId);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const saveEndlessResult = (userId, score, wave, credits) => q.saveEndless.run(score, wave, credits, userId);

// Cumpără nivelul următor al unui upgrade. Întoarce un mesaj de eroare sau null.
export function buyUpgrade(userId, id) {
  const upgrade = UPGRADES.find((u) => u.id === id);
  if (!upgrade) return 'Upgrade necunoscut.';
  db.exec('BEGIN');
  try {
    const row = q.progress.get(userId);
    const upgrades = parseUpgrades(row.upgrades);
    const current = upgrades[id];
    if (current >= upgrade.costs.length) {
      db.exec('ROLLBACK');
      return 'Upgrade-ul e deja la nivel maxim.';
    }
    const cost = upgrade.costs[current];
    if (row.credits < cost) {
      db.exec('ROLLBACK');
      return 'Nu ai destule credite.';
    }
    upgrades[id] = current + 1;
    q.setUpgrades.run(row.credits - cost, JSON.stringify(upgrades), userId);
    db.exec('COMMIT');
    return null;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export const getLeaderboard = () =>
  q.leaderboard.all().map((r) => ({
    username: r.username,
    total: Number(r.total),
    completed: Number(r.completed),
  }));
