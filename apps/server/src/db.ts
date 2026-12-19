import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function openDatabase(directory: string) {
  mkdirSync(directory, { recursive: true });
  const db = new Database(join(directory, 'studio.sqlite'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  // Rows are read in insertion order, which an index on the filter column alone already provides.
  db.exec(`CREATE TABLE IF NOT EXISTS migrations (version INTEGER PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, markdown TEXT NOT NULL DEFAULT '',
      rev INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS blobs (
      sha256 TEXT PRIMARY KEY, mime TEXT NOT NULL, width INTEGER NOT NULL,
      height INTEGER NOT NULL, bytes INTEGER NOT NULL, path TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY, blob_sha256 TEXT NOT NULL REFERENCES blobs(sha256),
      edits_json TEXT NOT NULL, edits_rev INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS versions (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL, label TEXT NOT NULL, markdown TEXT NOT NULL, asset_edits_json TEXT NOT NULL);
    DROP INDEX IF EXISTS versions_document;
    CREATE INDEX IF NOT EXISTS versions_by_document ON versions(document_id);
    CREATE TABLE IF NOT EXISTS exports (
      id TEXT PRIMARY KEY, document_id TEXT NOT NULL, status TEXT NOT NULL,
      snapshot_json TEXT NOT NULL, content_hash TEXT NOT NULL, file_path TEXT, error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
    DROP INDEX IF EXISTS exports_queue;
    DROP INDEX IF EXISTS exports_document;
    CREATE INDEX IF NOT EXISTS exports_by_status ON exports(status);
    CREATE INDEX IF NOT EXISTS exports_by_document ON exports(document_id);
    CREATE INDEX IF NOT EXISTS exports_hash ON exports(content_hash, status);
    INSERT OR IGNORE INTO migrations VALUES (1);`);
  return db;
}
export type Store = ReturnType<typeof openDatabase>;
