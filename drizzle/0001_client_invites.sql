ALTER TABLE pilot_users ADD COLUMN role TEXT NOT NULL DEFAULT 'client'
  CHECK (role IN ('client', 'coach'));
--> statement-breakpoint
ALTER TABLE pilot_users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('invited', 'active', 'suspended'));
--> statement-breakpoint
ALTER TABLE pilot_users ADD COLUMN credentials_ready INTEGER NOT NULL DEFAULT 1
  CHECK (credentials_ready IN (0, 1));
--> statement-breakpoint
ALTER TABLE pilot_users ADD COLUMN auth_epoch INTEGER NOT NULL DEFAULT 0
  CHECK (auth_epoch >= 0);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS pilot_users_single_coach ON pilot_users (role) WHERE role = 'coach';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pilot_invites (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  expires_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pilot_login_limits (
  identity TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL CHECK (attempts > 0),
  window_end INTEGER NOT NULL
);
