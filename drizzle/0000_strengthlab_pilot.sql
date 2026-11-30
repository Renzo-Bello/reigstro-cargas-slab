CREATE TABLE IF NOT EXISTS pilot_users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  username TEXT,
  password_salt TEXT NOT NULL CHECK (length(password_salt) = 32),
  password_hash TEXT NOT NULL CHECK (length(password_hash) = 64),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS pilot_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS pilot_sessions_expires_at ON pilot_sessions (expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pilot_sessions_user_id ON pilot_sessions (user_id);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS pilot_state (
  user_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  PRIMARY KEY (user_id, key)
);
