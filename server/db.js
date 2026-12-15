import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const LEVEL_COUNT = 3;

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
  progress: db.prepare('SELECT unlocked_level FROM progress WHERE user_id = ?'),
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
  const levels = [];
  for (let level = 1; level <= LEVEL_COUNT; level++) {
    const s = scores.find((r) => r.level === level);
    levels.push({
      level,
      unlocked: level <= (row?.unlocked_level ?? 1),
      bestScore: s?.best_score ?? 0,
      completed: Boolean(s?.completed),
      plays: s?.plays ?? 0,
    });
  }
  return {
    unlockedLevel: row?.unlocked_level ?? 1,
    totalScore: levels.reduce((sum, l) => sum + l.bestScore, 0),
    levels,
  };
}

export function saveLevelResult(userId, level, score, completed) {
  db.exec('BEGIN');
  try {
    q.upsertScore.run(userId, level, score, completed ? 1 : 0);
    if (completed && level < LEVEL_COUNT) q.unlock.run(level + 1, userId);
    db.exec('COMMIT');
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
