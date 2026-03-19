import Database from 'better-sqlite3';
import { mkdirSync } from 'fs';
import { dirname } from 'path';

/**
 * Database schema version
 */
const SCHEMA_VERSION = 2;

/**
 * SQL statements for creating tables
 */
const CREATE_TABLES_SQL = `
-- Sessions table for tracking task execution sessions
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  task TEXT NOT NULL,
  start_time INTEGER NOT NULL,
  end_time INTEGER,
  status TEXT NOT NULL DEFAULT 'running',
  model TEXT NOT NULL,
  total_tokens INTEGER,
  total_cost REAL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Trace events table for storing all execution events
CREATE TABLE IF NOT EXISTS trace_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL,
  metadata TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

-- Create indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_trace_events_session ON trace_events(session_id);
CREATE INDEX IF NOT EXISTS idx_trace_events_type ON trace_events(type);
CREATE INDEX IF NOT EXISTS idx_trace_events_timestamp ON trace_events(timestamp);

-- Session runtime table for resumable session state
CREATE TABLE IF NOT EXISTS session_runtime (
  session_id TEXT PRIMARY KEY,
  backend_session_id TEXT,
  task TEXT NOT NULL,
  phase TEXT NOT NULL,
  current_subtask TEXT NOT NULL,
  verification_label TEXT,
  verification_state TEXT NOT NULL,
  verification_detail TEXT,
  active_project_dir TEXT,
  workspace_violation TEXT,
  status TEXT NOT NULL,
  next_action TEXT,
  error TEXT,
  failure_reason TEXT,
  resumable INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_session_runtime_backend_session
  ON session_runtime(backend_session_id);
CREATE INDEX IF NOT EXISTS idx_session_runtime_resumable_updated
  ON session_runtime(resumable, updated_at DESC);

-- Schema version tracking
CREATE TABLE IF NOT EXISTS schema_version (
  version INTEGER PRIMARY KEY,
  applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
`;

/**
 * Migration scripts for schema updates
 */
const MIGRATIONS: Record<number, string> = {
  2: `
    CREATE TABLE IF NOT EXISTS session_runtime (
      session_id TEXT PRIMARY KEY,
      backend_session_id TEXT,
      task TEXT NOT NULL,
      phase TEXT NOT NULL,
      current_subtask TEXT NOT NULL,
      verification_label TEXT,
      verification_state TEXT NOT NULL,
      verification_detail TEXT,
      active_project_dir TEXT,
      workspace_violation TEXT,
      status TEXT NOT NULL,
      next_action TEXT,
      error TEXT,
      failure_reason TEXT,
      resumable INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      completed_at INTEGER,
      FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_session_runtime_backend_session
      ON session_runtime(backend_session_id);
    CREATE INDEX IF NOT EXISTS idx_session_runtime_resumable_updated
      ON session_runtime(resumable, updated_at DESC);
  `,
};

/**
 * Initialize database with schema
 */
export function initializeDatabase(dbPath: string): Database.Database {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  
  // Enable WAL mode for better concurrency
  db.pragma('journal_mode = WAL');
  
  // Create tables
  db.exec(CREATE_TABLES_SQL);
  
  // Check and apply migrations
  const currentVersion = db
    .prepare('SELECT version FROM schema_version ORDER BY version DESC LIMIT 1')
    .get() as { version: number } | undefined;
  
  const version = currentVersion?.version ?? 0;
  
  if (version < SCHEMA_VERSION) {
    applyMigrations(db, version);
  }
  
  // Insert current schema version if not exists
  if (version === 0) {
    db.prepare('INSERT OR IGNORE INTO schema_version (version) VALUES (?)').run(SCHEMA_VERSION);
  }
  
  return db;
}

/**
 * Apply pending migrations
 */
function applyMigrations(db: Database.Database, currentVersion: number): void {
  for (let v = currentVersion + 1; v <= SCHEMA_VERSION; v++) {
    const migration = MIGRATIONS[v];
    if (migration) {
      db.exec(migration);
      db.prepare('INSERT INTO schema_version (version) VALUES (?)').run(v);
    }
  }
}
