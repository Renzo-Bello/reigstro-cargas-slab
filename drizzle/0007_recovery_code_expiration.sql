-- Los códigos de emergencia emitidos por el administrador de la nube pueden vencer.
ALTER TABLE pilot_recovery_codes ADD COLUMN expires_at INTEGER;
