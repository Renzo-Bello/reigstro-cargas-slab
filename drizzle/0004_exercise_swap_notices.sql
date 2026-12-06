-- Los avisos al entrenador suman «cambió un ejercicio». El tipo ya no se limita en la
-- tabla (lo decide el servidor), así que un aviso nuevo no vuelve a reconstruirla.
CREATE TABLE pilot_events_next (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  dedupe TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  pushed_at INTEGER,
  UNIQUE (client_id, dedupe)
);
--> statement-breakpoint
INSERT INTO pilot_events_next (id, client_id, kind, detail, dedupe, created_at, pushed_at)
  SELECT id, client_id, kind, detail, dedupe, created_at, pushed_at FROM pilot_events;
--> statement-breakpoint
DROP TABLE pilot_events;
--> statement-breakpoint
ALTER TABLE pilot_events_next RENAME TO pilot_events;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pilot_events_pending ON pilot_events (pushed_at, created_at);
