CREATE TABLE IF NOT EXISTS pilot_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('joined', 'session_started', 'session_finished')),
  detail TEXT NOT NULL DEFAULT '{}',
  dedupe TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  pushed_at INTEGER,
  UNIQUE (client_id, dedupe)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pilot_events_pending ON pilot_events (pushed_at, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pilot_push_subscriptions (
  endpoint TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pilot_push_subscriptions_user_id ON pilot_push_subscriptions (user_id);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pilot_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
