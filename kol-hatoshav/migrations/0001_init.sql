-- Kol HaToshav: run with `npx wrangler d1 migrations apply kol-hatoshav-db --remote`
-- All tables are server-only; no database client or API credentials in the web UI.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS municipalities (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name_he TEXT NOT NULL,
  name_ar TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS staff_members (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL COLLATE NOCASE,
  municipality_id TEXT REFERENCES municipalities(id),
  role TEXT NOT NULL CHECK(role IN ('staff','municipal_manager','superadmin')),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((role='superadmin' AND municipality_id IS NULL) OR (role!='superadmin' AND municipality_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  municipality_id TEXT NOT NULL REFERENCES municipalities(id),
  category TEXT NOT NULL CHECK(category IN ('lighting','roads','sanitation','water','parks','other')),
  location TEXT NOT NULL CHECK(length(location) BETWEEN 4 AND 180),
  description TEXT NOT NULL CHECK(length(description) BETWEEN 12 AND 1200),
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','in_progress','resolved','rejected')),
  assigned_department TEXT NOT NULL DEFAULT 'other' CHECK(assigned_department IN ('lighting','roads','sanitation','water','parks','other')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('normal','high')),
  secret_hash TEXT NOT NULL,
  photo_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_reports_org_date ON reports(municipality_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(municipality_id,status);
CREATE TABLE IF NOT EXISTS report_events (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor_email TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_report ON report_events(report_id,created_at);
-- No person/phone/email/IP columns exist in the reports table.
-- In production set an explicit retention policy and process for deleting sensitive reports.