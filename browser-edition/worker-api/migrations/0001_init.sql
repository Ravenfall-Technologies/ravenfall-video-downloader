-- Ravenfall Video Downloader Browser Edition (D1 Schema v1)

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  tier TEXT NOT NULL DEFAULT 'guest',
  ip_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY,
  json_payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  group_id TEXT,
  request_json TEXT NOT NULL,
  status TEXT NOT NULL,
  progress_percent REAL NOT NULL DEFAULT 0,
  downloaded_bytes INTEGER,
  total_bytes INTEGER,
  speed_bytes_per_sec INTEGER,
  eta_seconds INTEGER,
  stage_label TEXT NOT NULL DEFAULT 'Queued',
  filename TEXT,
  r2_key TEXT,
  r2_expires_at TEXT,
  error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs(user_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  thumbnail TEXT,
  extractor_key TEXT NOT NULL,
  download_date TEXT NOT NULL,
  file_size INTEGER,
  download_type TEXT NOT NULL,
  selected_quality TEXT NOT NULL,
  status TEXT NOT NULL,
  r2_key TEXT,
  r2_expires_at TEXT,
  error_message TEXT
);

CREATE INDEX IF NOT EXISTS idx_history_user_date ON history(user_id, download_date DESC);

CREATE TABLE IF NOT EXISTS engine_status (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS update_history (
  id TEXT PRIMARY KEY,
  component_name TEXT NOT NULL,
  previous_version TEXT,
  new_version TEXT,
  update_date TEXT NOT NULL,
  update_source TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  installation_status TEXT NOT NULL,
  error_details TEXT
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  window_start_ms INTEGER NOT NULL
);
