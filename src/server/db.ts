import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

export const db = new DatabaseSync(path.join(config.dataPath, 'file-share.db'));

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;

  CREATE TABLE IF NOT EXISTS users (
    id             INTEGER PRIMARY KEY,
    username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name   TEXT NOT NULL,
    password_hash  TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('admin','user')),
    must_change_pw INTEGER NOT NULL DEFAULT 0,
    disabled       INTEGER NOT NULL DEFAULT 0,
    quota_bytes    INTEGER,
    created_at     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS invites (
    token      TEXT PRIMARY KEY,
    role       TEXT NOT NULL,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    expires_at INTEGER NOT NULL,
    used_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
    used_at    INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS files (
    id         TEXT PRIMARY KEY,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    mime       TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS files_owner ON files(owner_id);
  CREATE TABLE IF NOT EXISTS shares (
    slug           TEXT PRIMARY KEY,
    file_id        TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    created_by     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    password_hash  TEXT,
    expires_at     INTEGER,
    allow_download INTEGER NOT NULL DEFAULT 1,
    view_count     INTEGER NOT NULL DEFAULT 0,
    download_count INTEGER NOT NULL DEFAULT 0,
    created_at     INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// Columns added after the first release.
const addColumns = (table: string, cols: string[]) => {
  for (const col of cols) {
    try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col}`); } catch { /* already there */ }
  }
};
addColumns('files', [
  'width INTEGER', 'height INTEGER',                 // video size from ffprobe (0 = probed but unknown)
  "visibility TEXT NOT NULL DEFAULT 'private'",      // 'private' | 'friends'
  "description TEXT NOT NULL DEFAULT ''",            // caption, may contain @mentions
  'announced INTEGER NOT NULL DEFAULT 0',            // friends were notified about this clip
]);
addColumns('users', ['discord_id TEXT', 'avatar_url TEXT', 'decoration_url TEXT']);

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS users_discord ON users(discord_id) WHERE discord_id IS NOT NULL;

  -- One row per pair. status 'pending' = requester asked addressee; 'accepted' = friends.
  CREATE TABLE IF NOT EXISTS friendships (
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    addressee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status       TEXT NOT NULL CHECK (status IN ('pending','accepted')),
    created_at   INTEGER NOT NULL,
    PRIMARY KEY (requester_id, addressee_id)
  );
  CREATE INDEX IF NOT EXISTS friendships_addressee ON friendships(addressee_id);

  -- Friends tagged in a clip. Tagged users can always view it.
  CREATE TABLE IF NOT EXISTS file_tags (
    file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (file_id, user_id)
  );
  CREATE INDEX IF NOT EXISTS file_tags_user ON file_tags(user_id);

  CREATE TABLE IF NOT EXISTS notifications (
    id         INTEGER PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type       TEXT NOT NULL,   -- friend_request | friend_accept | tag | friend_clip
    actor_id   INTEGER REFERENCES users(id) ON DELETE CASCADE,
    file_id    TEXT REFERENCES files(id) ON DELETE CASCADE,
    read       INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at);
`);

/* ---------- typed helpers ---------- */
type Param = string | number | bigint | null;

export function get<T>(sql: string, ...params: Param[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}
export function all<T>(sql: string, ...params: Param[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}
export function run(sql: string, ...params: Param[]) {
  return db.prepare(sql).run(...params);
}
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/* ---------- rows ---------- */
export interface UserRow {
  id: number; username: string; display_name: string; password_hash: string;
  role: 'admin' | 'user'; must_change_pw: number; disabled: number;
  quota_bytes: number | null; created_at: number;
  discord_id: string | null; avatar_url: string | null; decoration_url: string | null;
}
export interface FileRow {
  id: string; owner_id: number; name: string; size: number; mime: string; created_at: number;
  width: number | null; height: number | null;
  visibility: 'private' | 'friends'; description: string; announced: number;
}
export interface ShareRow {
  slug: string; file_id: string; created_by: number; password_hash: string | null;
  expires_at: number | null; allow_download: number; view_count: number;
  download_count: number; created_at: number;
}

/* ---------- settings ---------- */
export interface Settings {
  publicUrl: string;
  maxUploadBytes: number;     // 0 = unlimited
  defaultExpiryDays: number;  // 0 = never
  defaultQuotaBytes: number;  // 0 = none
  allowSharing: boolean;
  adminSeesAll: boolean;
}
const DEFAULTS: Settings = {
  publicUrl: '',
  maxUploadBytes: 10 * 1024 ** 3,
  defaultExpiryDays: 7,
  defaultQuotaBytes: 0,
  allowSharing: true,
  adminSeesAll: true,
};

export function getSettings(): Settings {
  const row = get<{ value: string }>(`SELECT value FROM settings WHERE key = 'app'`);
  return { ...DEFAULTS, ...(row ? JSON.parse(row.value) : {}) };
}
export function saveSettings(s: Settings) {
  run(`INSERT INTO settings (key, value) VALUES ('app', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, JSON.stringify(s));
}

/** Server secret used to sign share-unlock cookies. Created once. */
export const secret: string = (() => {
  const row = get<{ value: string }>(`SELECT value FROM settings WHERE key = 'secret'`);
  if (row) return row.value;
  const s = crypto.randomBytes(32).toString('hex');
  run(`INSERT INTO settings (key, value) VALUES ('secret', ?)`, s);
  return s;
})();

// Drop expired sessions on start and hourly.
const cleanup = () => run(`DELETE FROM sessions WHERE expires_at < ?`, Date.now());
cleanup();
setInterval(cleanup, 60 * 60 * 1000).unref();
