import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export function openDb(dataDir) {
  let file = ':memory:';
  if (dataDir !== ':memory:') {
    fs.mkdirSync(dataDir, { recursive: true });
    file = path.join(dataDir, 'open-mic.db');
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('secure_delete = ON'); // deleted performer details are overwritten
  db.exec(`
    CREATE TABLE IF NOT EXISTS rooms (
      code         TEXT PRIMARY KEY,
      name         TEXT NOT NULL,
      approval     INTEGER NOT NULL,
      signups_open INTEGER NOT NULL DEFAULT 1,
      version      INTEGER NOT NULL DEFAULT 1,
      created_at   INTEGER NOT NULL,
      active_at    INTEGER NOT NULL,
      ended_at     INTEGER
    );
    CREATE TABLE IF NOT EXISTS host_keys (
      hash TEXT PRIMARY KEY,
      code TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS pairings (
      hash       TEXT PRIMARY KEY,
      code       TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS performers (
      id           TEXT PRIMARY KEY,
      code         TEXT NOT NULL REFERENCES rooms(code) ON DELETE CASCADE,
      key_hash     TEXT,
      status       TEXT NOT NULL,
      prev_status  TEXT,
      position     INTEGER NOT NULL,
      profile      TEXT NOT NULL,
      pending_edit TEXT,
      created_at   INTEGER NOT NULL,
      finished_at  INTEGER,
      removed_at   INTEGER
    );
    CREATE INDEX IF NOT EXISTS performers_by_room ON performers(code, status, position);
    CREATE UNIQUE INDEX IF NOT EXISTS one_on_stage ON performers(code) WHERE status = 'on_stage';
  `);
  return db;
}
