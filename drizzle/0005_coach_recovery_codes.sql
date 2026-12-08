-- Códigos de recuperación del entrenador: nadie le puede mandar un enlace para cambiar
-- la contraseña, así que entra con uno de estos códigos. Se guarda solo su hash y cada
-- código sirve una vez (used_at).
CREATE TABLE IF NOT EXISTS pilot_recovery_codes (
  user_id TEXT NOT NULL REFERENCES pilot_users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
);
