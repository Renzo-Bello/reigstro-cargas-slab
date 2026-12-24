import { renderPhoto } from './photo-renderer.mjs';

export const exerciseKey = name => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const dailyLimit = 35;

// El cambio de versión y la cola se confirman juntos. Una escritura obsoleta
// no puede crear trabajos, ni retirar imágenes de una biblioteca más reciente.
export async function saveWithPhotos(db, write, coachId, version, previous, exercises) {
  const old = new Map(previous.map(item => [exerciseKey(item.nombre), item.musculo]));
  const list = exercises.map(({ nombre, musculo }) => [exerciseKey(nombre), nombre, musculo]);
  const added = list.filter(([key, , muscle]) => old.get(key) !== muscle);
  const guard = `EXISTS (SELECT 1 FROM pilot_state WHERE user_id = ? AND key = 'slab-custom-exercises'
    AND version = ? AND value = ?)`;
  const args = [coachId, version + 1, JSON.stringify(exercises)];
  const [saved] = await db.batch([
    write,
    db.prepare(`DELETE FROM pilot_exercise_photos WHERE coach_id = ? AND ${guard}
      AND name_key NOT IN (SELECT json_extract(value, '$[0]') FROM json_each(?))`)
      .bind(coachId, ...args, JSON.stringify(list)),
    db.prepare(`INSERT INTO pilot_exercise_photos (coach_id, name_key, name, muscle)
      SELECT ?, json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]')
      FROM json_each(?) WHERE ${guard}
      ON CONFLICT(coach_id, name_key) DO UPDATE SET name = excluded.name, muscle = excluded.muscle,
        status = 'queued', attempts = 0, due = 0, token = NULL, image_id = NULL, image = NULL
      WHERE muscle <> excluded.muscle`).bind(coachId, JSON.stringify(added), ...args),
  ]);
  return saved.meta.changes ? { version: version + 1 } : null;
}

// Jamás incluir los JPEG en la sesión, el historial o el documento de ejercicios.
export async function withPhotos(db, coachId, exercises) {
  if (!exercises.length) return exercises;
  const { results } = await db.prepare(`SELECT name_key, image_id, status, due FROM pilot_exercise_photos
    WHERE coach_id = ?`).bind(coachId).all();
  const photos = new Map(results.map(row => [row.name_key, row]));
  return exercises.map(item => {
    const row = photos.get(exerciseKey(item.nombre));
    if (!row) return item;
    return { ...item, photoStatus: row.status, ...(row.image_id && { photoId: row.image_id }),
      ...(row.status === 'queued' && row.due && { photoDue: row.due }) };
  });
}

export async function retryPhoto(db, coach, name, version, imageId) {
  return db.prepare(`UPDATE pilot_exercise_photos SET status = 'queued', attempts = 0, due = 0, token = NULL
    WHERE coach_id = ? AND name_key = ? AND image_id IS ? AND status IN ('ready', 'failed')
    AND EXISTS (SELECT 1 FROM pilot_state WHERE user_id = ? AND key = 'slab-custom-exercises' AND version = ?)
    RETURNING name_key`).bind(coach.id, exerciseKey(name), imageId, coach.id, version).first();
}

export async function exercisePhoto(db, id) {
  if (!/^[0-9a-f-]{36}$/.test(id || '')) return null;
  const data = await db.prepare(`SELECT image FROM pilot_exercise_photos p JOIN pilot_users u ON u.id = p.coach_id
    WHERE p.image_id = ? AND u.role = 'coach' AND u.status = 'active'`).bind(id).first('image');
  if (!data) return null;
  const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(data) : Uint8Array.from(atob(data), c => c.charCodeAt(0));
  return new Response(bytes, { headers: {
    'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  } });
}

// Un token por intento impide que una respuesta tardía reemplace una foto
// nueva o vuelva a crear un ejercicio eliminado. El cron recupera los cortes.
async function processOne(env) {
  const db = env.DB;
  const token = crypto.randomUUID();
  const job = await db.prepare(`UPDATE pilot_exercise_photos SET status = 'working', due = unixepoch() + 90, token = ?
    WHERE rowid = (SELECT p.rowid FROM pilot_exercise_photos p JOIN pilot_users u ON u.id = p.coach_id
      WHERE u.role = 'coach' AND u.status = 'active' AND p.status IN ('queued','working') AND p.due <= unixepoch()
      ORDER BY p.due, p.rowid LIMIT 1)
    RETURNING name, muscle, image_id, attempts`).bind(token).first();
  if (!job) return false;
  const quota = await db.prepare(`INSERT INTO pilot_photo_usage (day, attempts) VALUES (date('now'), 1)
    ON CONFLICT(day) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ? RETURNING attempts`).bind(dailyLimit).first();
  if (!quota) {
    await db.prepare(`UPDATE pilot_exercise_photos SET status = 'queued', token = NULL,
      due = unixepoch('now', 'start of day', '+1 day') WHERE token = ? OR (status = 'queued' AND due <= unixepoch())`)
      .bind(token).run();
    return false;
  }
  try {
    const image = await renderPhoto(env, job);
    await db.prepare(`UPDATE pilot_exercise_photos SET image = ?, image_id = ?, status = 'ready',
      due = 0, token = NULL WHERE token = ?`).bind(image, crypto.randomUUID(), token).run();
  } catch (error) {
    console.error('StrengthLab photo generation failed', error?.name);
    await db.prepare(`UPDATE pilot_exercise_photos SET status = ?, attempts = attempts + 1, due = unixepoch() + 60,
      token = NULL WHERE token = ?`).bind(job.attempts < 1 ? 'queued' : 'failed', token).run();
  }
  return true;
}

export async function processPhotos(env, limit = 2) {
  if (!env.AI) return;
  try {
    for (let i = 0; i < limit; i++) {
      if (!await processOne(env)) break;
    }
  } catch (error) {
    console.error('StrengthLab photo queue failed', error?.name);
  }
}

export function startPhotos(env, ctx) {
  if (env.AI && ctx?.waitUntil) ctx.waitUntil(processPhotos(env));
}
