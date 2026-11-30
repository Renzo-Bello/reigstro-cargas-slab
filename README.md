# StrengthLab · Piloto

Copia independiente del Registro de Cargas. El primer commit reproduce el árbol de producción completo del commit `e892b13`. El piloto usa cuentas ficticias y una base de datos propia. Las rutinas de prueba vienen cargadas y las series realizadas se registran en la cuenta que inició sesión.

## Desarrollo local

Usa Node.js 22.13 o superior. Crea `.env.pilot` con contraseñas de prueba distintas para `PILOT_ANA_PASSWORD` y `PILOT_DIEGO_PASSWORD`. Inicia el servidor con:

```sh
node --env-file=.env.pilot pilot/server.mjs
```

Abre `http://127.0.0.1:4173/` y entra con `ana@strengthlab.test` o `diego@strengthlab.test`. Completa el onboarding la primera vez. La base de desarrollo queda en `.pilot-data/`. Usa `PILOT_DATA_DIR` para separar otras pruebas y `PILOT_PORT` para cambiar el puerto.

## Demo privada en la nube

Sites mantiene el acceso externo restringido. Dentro de la demo, el formulario de StrengthLab permite probar ambos perfiles ficticios contra una base de datos D1. Las contraseñas se configuran como secretos del entorno. La compilación incluye las fotos originales del catálogo y los iconos. Las rutas de imágenes antiguas remiten a la revisión de origen.

Instala las dependencias de compilación con `pnpm install --frozen-lockfile` y genera el Worker con `pnpm build`. El sistema de publicación de Sites aplica las migraciones de `drizzle/`.
