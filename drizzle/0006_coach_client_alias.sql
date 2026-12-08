-- Alias que el entrenador le pone a un cliente: solo se ve en su panel y en sus avisos.
-- El nombre que el cliente eligió para sí mismo (username) no cambia.
ALTER TABLE pilot_users ADD COLUMN coach_alias TEXT
  CHECK (coach_alias IS NULL OR length(coach_alias) BETWEEN 2 AND 40);
