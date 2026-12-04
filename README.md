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

## Nube en una cuenta propia

El Worker autentica al entrenador y a los clientes con su correo y contraseña de StrengthLab. Las cuentas, rutinas e historial se guardan en una base D1 vinculada al Worker. El panel **Clientes** permite compartir enlaces de activación, suspender el acceso y reactivarlo.

Las fotos del catálogo y los íconos se publican como archivos estáticos de Cloudflare (`dist/public`), fuera del Worker. Así el Worker pesa unos 0,3 MB y queda bajo el límite del plan gratis.

1. Inicia sesión en Wrangler con la cuenta de Cloudflare que será dueña de la nube.
2. Copia `wrangler.personal.example.jsonc` a `wrangler.personal.jsonc`. Completa el ID de tu cuenta y el de una base D1 nueva. El comando `wrangler d1 create strengthlab-personal --update-config=false --config wrangler.personal.jsonc` devuelve el ID de la base.
3. Guarda el correo y la contraseña inicial del entrenador en `.env.personal` como `PILOT_COACH_EMAIL` y `PILOT_COACH_PASSWORD`. Usa una contraseña propia del nuevo despliegue.
4. Aplica las migraciones y publica el Worker.

```sh
pnpm install --frozen-lockfile
node pilot/build.mjs --static-media
wrangler d1 migrations apply DB --remote --config wrangler.personal.jsonc
wrangler deploy --config wrangler.personal.jsonc --secrets-file .env.personal
```

Para trasladar un historial de entrenamiento, descarga el respaldo JSON de la cuenta anterior y restáuralo en la cuenta nueva desde **Progreso → Datos**. Emite enlaces de activación desde el panel del nuevo dominio.

Un cliente que olvida su contraseña puede pedir recuperación en el inicio de sesión. En **Clientes**, el entrenador genera y comparte un enlace de un solo uso, válido durante una hora. Las cuentas con sesión iniciada pueden cambiar su contraseña desde su menú. Recuperar o cambiar la contraseña cierra las sesiones anteriores.
