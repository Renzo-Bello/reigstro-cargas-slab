CREATE TABLE IF NOT EXISTS pilot_password_resets (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  auth_epoch INTEGER NOT NULL CHECK (auth_epoch >= 0),
  requested_at INTEGER,
  token_hash TEXT UNIQUE CHECK (length(token_hash) = 64),
  expires_at INTEGER,
  CHECK ((token_hash IS NULL) = (expires_at IS NULL))
);
