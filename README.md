# StrengthLab · Piloto

Copia independiente del Registro de Cargas con una base de datos propia. La copia inicial reproduce el árbol de producción del commit `e892b13`. Las cuentas ficticias tienen rutinas de ejemplo y el entrenador puede invitar a clientes con su correo.

## Desarrollo local

Usa Node.js 22.13 o superior. Crea `.env.pilot` con contraseñas de prueba distintas para `PILOT_ANA_PASSWORD` y `PILOT_DIEGO_PASSWORD`. Configura también `PILOT_COACH_EMAIL` y `PILOT_COACH_PASSWORD` para probar el panel del entrenador.

```sh
node --env-file=.env.pilot pilot/server.mjs
```

Abre `http://127.0.0.1:4173/` y entra con `ana@strengthlab.test` o `diego@strengthlab.test`. Completa el onboarding la primera vez. La base de desarrollo queda en `.pilot-data/`. Usa `PILOT_DATA_DIR` para separar otras pruebas y `PILOT_PORT` para cambiar el puerto.

## Demo privada en la nube

Sites mantiene el acceso restringido a los correos autorizados. En el panel **Clientes**, el entrenador crea una cuenta y copia su enlace personal de activación. El enlace funciona una vez, durante 48 horas. El cliente configura su contraseña y su nombre de usuario al entrar. El entrenador puede suspender el acceso de una cuenta y reactivarlo con su historial de D1.

Configura las contraseñas de arranque como secretos del entorno de Sites. La compilación incluye las fotos originales del catálogo y los iconos. Las rutas de imágenes antiguas remiten a la revisión de origen.

Instala las dependencias de compilación con `pnpm install --frozen-lockfile` y genera el Worker con `pnpm build`. El sistema de publicación de Sites aplica las migraciones de `drizzle/`.
