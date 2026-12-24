-- Cola persistente y última imagen válida, independientes de los datos de entrenamiento.
CREATE TABLE IF NOT EXISTS pilot_exercise_photos (
  coach_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  name_key TEXT NOT NULL,
  name TEXT NOT NULL,
  muscle TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','working','ready','failed')),
  due INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  token TEXT,
  image_id TEXT UNIQUE,
  image TEXT,
  PRIMARY KEY (coach_id, name_key)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS pilot_photos_pending ON pilot_exercise_photos (status, due);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS pilot_photo_usage (
  day TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL
);
