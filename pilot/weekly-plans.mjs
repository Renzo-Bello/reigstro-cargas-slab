import { clientLogView, dayNumber } from './client-log.mjs';
import { exerciseKey, suggestProgression } from './progression.mjs';

const dayMs = 86400000;
const modes = ['gimnasio', 'casa'];
const quarters = [1, 2, 3];
const defaultDays = [1, 2, 3, 4, 5];
const localClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Santiago', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', hourCycle: 'h23',
});
const startKey = quarter => 'slab-start-date' + (quarter > 1 ? '-t' + quarter : '');
const planKey = (quarter, mode) => 'slab-registro-plan' + (quarter > 1 ? '-t' + quarter : '') +
  (mode === 'casa' ? '-casa' : '');
const metadataKey = week => 'slab-weekly-review-' + week;
const trackedKeys = [
  'slab-unlocked-months', 'slab-training-days', ...quarters.map(startKey),
  ...quarters.flatMap(quarter => modes.map(mode => planKey(quarter, mode))),
];
const iso = day => new Date(day * dayMs).toISOString().slice(0, 10);
const monday = day => day - ((new Date(day * dayMs).getUTCDay() + 6) % 7);
const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

export const hasEntry = value => value !== null && value !== undefined && String(value).trim() !== '';
const named = list => (Array.isArray(list) ? list : []).filter(exercise => exercise && hasEntry(exercise.nombre));

export function canEditRoutine(plan, dayKey) {
  const exercises = plan[dayKey];
  const balance = plan[dayKey + '_session'];
  if (balance && (typeof balance !== 'object' || Object.values(balance).some(hasEntry))) return false;
  if (exercises === undefined) return true;
  if (!Array.isArray(exercises)) return false;
  return !exercises.some(exercise => {
    if (!exercise || exercise.hecho || exercise.cambioVariante || exercise.seriesAnterioresVariante ||
        [exercise.nota, exercise.peso, exercise.reps, exercise.rpeReal].some(hasEntry)) return true;
    if (exercise.series === undefined) return false;
    return !Array.isArray(exercise.series) || exercise.series.some(set =>
      !set || set.done || [set.peso, set.reps, set.rpeReal, set.km, set.intensidad].some(hasEntry));
  });
}

function parse(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

export function chileWeek(now = Date.now(), period = 'current') {
  const parts = Object.fromEntries(localClock.formatToParts(now).map(part => [part.type, part.value]));
  const today = parts.year + '-' + parts.month + '-' + parts.day;
  const start = monday(dayNumber(today));
  return { today, week: iso(start + (period === 'next' ? 7 : 0)), hour: Number(parts.hour) };
}

function calendar(state) {
  const days = parse(state['slab-training-days']);
  const schedule = Array.isArray(days) && days.length === 5 &&
    days.every(day => day === null || (Number.isInteger(day) && day >= 1 && day <= 7)) ? days : defaultDays;
  const limit = Number(state['slab-unlocked-months']);
  const unlocked = Number.isInteger(limit) && limit >= 1 && limit <= 9 ? limit : 1;
  let previous = null;
  const slots = [];
  for (const quarter of quarters) {
    const start = dayNumber(state[startKey(quarter)]) ?? (previous === null ? null : previous + 84);
    previous = start;
    if (start === null) continue;
    for (let index = 0; index < 12; index++) {
      const month = Math.floor(index / 4) + 1;
      const week = index % 4 + 1;
      schedule.forEach((weekday, indexOfDay) => {
        if (weekday === null) return;
        const day = indexOfDay + 1;
        slots.push({
          date: start + index * 7 + weekday - 1, dayKey: `m${month}w${week}d${day}`, quarter, month, week, day,
          locked: (quarter - 1) * 3 + month > unlocked,
        });
      });
    }
  }
  return slots;
}

function prescription(exercise) {
  const source = exercise.cambioVariante?.anterior && Array.isArray(exercise.seriesAnterioresVariante)
    ? exercise.seriesAnterioresVariante : exercise.series;
  const sets = (Array.isArray(source) ? source : []).filter(Boolean);
  const assigned = sets.filter(set => set.assigned || hasEntry(set.targetReps) || hasEntry(set.targetPeso));
  return {
    nombre: exercise.cambioVariante?.anterior || exercise.nombre,
    coachEffort: exercise.coachEffort === 'rir' ? 'rir' : 'rpe',
    coachRest: exercise.coachRest || 0,
    coachNote: exercise.coachNote || '',
    coachTipo: exercise.coachTipo || '',
    coachRir: exercise.coachRir || '',
    ...(exercise.coachIntensidad ? { coachIntensidad: exercise.coachIntensidad } : {}),
    series: assigned.map(set => ({
      targetReps: String(set.targetReps ?? ''), targetPeso: String(set.targetPeso ?? ''),
      rpe: String(set.rpe ?? ''), coachType: set.coachType || (set.warmup ? 'Calentamiento' : ''),
      ...(set.coachNote ? { coachNote: String(set.coachNote) } : {}),
    })),
  };
}

const isWarmup = type => type === 'Calentamiento';
const numericEffort = value => /^(?:[0-9](?:\.\d+)?|10)$/.test(value);
function latestPerformance(log, mode, target, weekday) {
  const key = exerciseKey(target.nombre);
  const sets = target.series.filter(set => !isWarmup(set.coachType));
  if (!sets.length) return null;
  const compatible = session => {
    for (const exercise of session.exercises) {
      if (exerciseKey(exercise.name) !== key) continue;
      const work = exercise.sets.filter(set => set.target && !isWarmup(set.type));
      if (work.length === sets.length && work.every((set, index) => (set.done || exercise.done) &&
          set.type === sets[index].coachType && /^\d+(?:[.,]\d+)?$/.test(set.actual.weight) &&
          Number(set.actual.weight.replace(',', '.')) > 0 && /^[1-9]\d*$/.test(set.actual.reps) &&
          numericEffort(set.actual.effort))) return { ...exercise, sets: work };
    }
    return null;
  };
  const sessions = log.filter(session => session.mode === mode);
  // Si aparece dos días en el programa, se compara primero con el mismo día.
  for (const session of [...sessions.filter(session => session.day === weekday), ...sessions.filter(session => session.day !== weekday)]) {
    const history = compatible(session);
    if (history) return history;
  }
  return null;
}

function copyExercise(exercise, prior) {
  const { nombre, coachEffort, coachRest, coachNote, coachTipo, coachRir, coachIntensidad, series } = exercise;
  const progress = suggestProgression(prior, {
    scale: coachEffort, sets: series.map(set => ({ type: set.coachType, reps: set.targetReps, effort: set.rpe })),
  });
  const rirMode = coachEffort === 'rir';
  const uniform = new Set(series.filter(set => !isWarmup(set.coachType)).map(
    set => JSON.stringify([set.targetReps, set.targetPeso, set.rpe, set.coachType]),
  )).size === 1;
  return {
    nombre, assigned: true, nota: '', hecho: false, rirMode,
    ...(rirMode ? { coachEffort } : {}), ...(coachRest ? { coachRest } : {}), ...(coachNote ? { coachNote } : {}),
    ...(coachTipo ? { coachTipo } : {}), ...(coachRir ? { coachRir } : {}),
    ...(coachIntensidad ? { coachIntensidad } : {}),
    series: series.map((set, index) => {
      const { coachType, ...targets } = set;
      const weight = progress?.sets[index] && (uniform ? progress.weight : progress.sets[index].weight);
      return {
        ...targets, targetPeso: weight && Number(weight) <= 9999 ? weight : targets.targetPeso,
        ...(coachType ? { coachType } : {}), warmup: isWarmup(coachType),
        assigned: true, peso: '', reps: '', rpeReal: '', done: false,
      };
    }),
  };
}

function planEntries(slots, plans) {
  return slots.flatMap(slot => modes.map(mode => {
    const key = planKey(slot.quarter, mode);
    return { ...slot, mode, key, plan: plans[key] };
  }));
}

function describe(entries) {
  return entries.flatMap(({ date, dayKey, mode, quarter, month, week, day, locked, plan }) => {
    const exercises = named(plan?.[dayKey]).filter(exercise => exercise.assigned).map(prescription);
    const title = typeof plan?.[dayKey + '_title'] === 'string' ? plan[dayKey + '_title'] : '';
    return exercises.length || title ? [{
      date: iso(date), mode, quarter, month, week, day, locked, title, exercises,
      editable: Boolean(plan && canEditRoutine(plan, dayKey)),
    }] : [];
  });
}

async function signature(days) {
  const data = JSON.stringify(days.map(({ editable, locked, ...prescribed }) => prescribed));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function weeklyPlan(snapshot, week, today, { refresh = false } = {}) {
  const values = Object.fromEntries(Object.entries(snapshot).map(([key, row]) => [key, row.value]));
  const start = dayNumber(week);
  const all = calendar(values);
  const plans = Object.fromEntries(trackedKeys.filter(key => key.startsWith('slab-registro-plan')).map(key => {
    const stored = parse(values[key]);
    return [key, values[key] === undefined ? {} : isObject(stored) ? stored : null];
  }));
  const target = planEntries(all.filter(slot => slot.date >= start && slot.date < start + 7), plans);
  const previous = planEntries(all.filter(slot => slot.date < start && !slot.locked), plans);
  const key = metadataKey(week);
  const metadata = parse(values[key]) || {};
  const days = describe(target);
  const digest = await signature(days);
  const approved = metadata.approved === digest;
  const occupied = target.some(({ plan, dayKey }) => !plan || named(plan[dayKey]).length ||
    hasEntry(plan[dayKey + '_title']) || !canEditRoutine(plan, dayKey));
  const mayRefresh = refresh && !approved && metadata.generated === digest && target.every(
    ({ plan, dayKey }) => plan && named(plan[dayKey]).every(exercise => exercise.assigned) && canEditRoutine(plan, dayKey),
  );
  const changes = {};
  const result = { week, days, signature: digest, approved, status: 'ready' };
  if (!target.length) return { changes, result: { ...result, status: 'no_calendar' } };
  if (occupied && !mayRefresh) return { changes, result: { ...result, status: days.length ? 'ready' : 'protected' } };

  // Escoge la última semana pautada por modo y conserva la posición de cada día.
  const sources = new Map();
  for (const entry of previous) {
    const exercises = named(entry.plan?.[entry.dayKey]).filter(exercise => exercise.assigned).map(prescription)
      .filter(exercise => exercise.series.length);
    if (!exercises.length) continue;
    const sourceWeek = monday(entry.date);
    const current = sources.get(entry.mode);
    if (current && current.week > sourceWeek) continue;
    if (!current || current.week < sourceWeek) sources.set(entry.mode, { week: sourceWeek, days: new Map() });
    const byDay = sources.get(entry.mode).days;
    if (!byDay.has(entry.day) || byDay.get(entry.day).quarter <= entry.quarter) byDay.set(entry.day, { ...entry, exercises });
  }
  if (!sources.size) return { changes, result: { ...result, status: occupied ? 'ready' : 'no_source' } };
  // Si coinciden dos trimestres por un cambio de fecha, prepara el más reciente.
  const quarter = Math.max(...target.map(slot => slot.quarter));
  const destinations = target.filter(slot => slot.quarter === quarter && sources.get(slot.mode)?.days.has(slot.day));
  if (!destinations.length || destinations.some(slot => slot.locked)) {
    return { changes, result: { ...result, status: destinations.length ? 'locked' : 'no_source' } };
  }

  const latestDay = Math.min(dayNumber(today) ?? start, start - 1);
  const log = clientLogView(values, iso(latestDay)).sessions.filter(
    session => session.status !== 'missed' && session.date && dayNumber(session.date) <= latestDay,
  ).sort((a, b) => b.date.localeCompare(a.date));
  for (const slot of destinations) {
    const source = sources.get(slot.mode).days.get(slot.day);
    // En un refresco solo cambian los pesos de las sesiones que seguimos gestionando.
    const original = mayRefresh ? named(slot.plan[slot.dayKey]).map(prescription) : source.exercises;
    if (!original.length) continue;
    const plan = changes[slot.key] ??= { ...slot.plan };
    plan[slot.dayKey] = original.map(exercise => copyExercise(exercise, latestPerformance(log, slot.mode, exercise, slot.day)));
    const title = source.plan[source.dayKey + '_title'];
    if (!mayRefresh && typeof title === 'string' && title) plan[slot.dayKey + '_title'] = title;
  }
  const proposed = describe(target.map(entry => ({ ...entry, plan: changes[entry.key] ?? entry.plan })));
  const proposedDigest = await signature(proposed);
  if (mayRefresh && proposedDigest === digest) return { changes: {}, result };
  return {
    changes: { ...Object.fromEntries(Object.entries(changes).map(([key, plan]) => [key, JSON.stringify(plan)])),
      [key]: JSON.stringify({ generated: proposedDigest }) },
    result: { week, days: proposed, signature: proposedDigest, approved: false, status: mayRefresh ? 'ready' : 'preview' },
  };
}

const active = "role = 'client' AND status = 'active' AND credentials_ready = 1";
export async function weeklySnapshots(db, week, clientId = null) {
  const keys = [...trackedKeys, metadataKey(week)];
  const { results } = await db.prepare(`
    SELECT client.id, state.key, state.value, state.version
    FROM pilot_users client
    LEFT JOIN pilot_state state ON state.user_id = client.id AND state.key IN (SELECT value FROM json_each(?))
    WHERE ${active} AND (? IS NULL OR client.id = ?)
  `).bind(JSON.stringify(keys), clientId, clientId).all();
  const clients = new Map();
  for (const { id, key, value, version } of results) {
    if (!clients.has(id)) clients.set(id, {});
    if (key !== null) clients.get(id)[key] = { value, version };
  }
  return clients;
}

export async function writeWeeklyPlan(db, id, snapshot, week, changes, tokenHash = null) {
  const entries = Object.entries(changes);
  if (!entries.length) return true;
  const versions = Object.fromEntries([...trackedKeys, metadataKey(week)].map(key => [key, snapshot[key]?.version ?? 0]));
  if (entries.some(([, value]) => new TextEncoder().encode(value).byteLength > 1_000_000)) {
    throw new RangeError('El plan semanal supera el tamaño máximo.');
  }
  // Una sentencia protege el origen, el destino y la aprobación como una sola operación.
  const result = await db.prepare(`
    INSERT INTO pilot_state (user_id, key, value, version)
    SELECT client.id, change.key, change.value, 1
    FROM pilot_users client CROSS JOIN json_each(?) change
    WHERE client.id = ? AND ${active}
      AND (? IS NULL OR EXISTS (
        SELECT 1 FROM pilot_sessions session JOIN pilot_users coach ON coach.id = session.user_id
        WHERE session.token_hash = ? AND session.expires_at > unixepoch()
          AND coach.role = 'coach' AND coach.status = 'active'
      ))
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) expected LEFT JOIN pilot_state current
          ON current.user_id = client.id AND current.key = expected.key
        WHERE COALESCE(current.version, 0) <> expected.value
      )
    ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, version = pilot_state.version + 1
  `).bind(JSON.stringify(changes), id, tokenHash, tokenHash, JSON.stringify(versions)).run();
  return result.meta.changes === entries.length;
}

export function approveWeeklyPlan(week, proposal) {
  const key = metadataKey(week);
  return { ...proposal.changes, [key]: JSON.stringify({ approved: proposal.result.signature }) };
}

export async function runWeeklyRollover(db, now) {
  const { week, today, hour } = chileWeek(now);
  if (week !== today || hour >= 6) return;
  const clients = await weeklySnapshots(db, week);
  let failed = 0;
  for (const [id, snapshot] of clients) {
    try {
      const { changes } = await weeklyPlan(snapshot, week, today, { refresh: true });
      if (!await writeWeeklyPlan(db, id, snapshot, week, changes)) {
        const latest = (await weeklySnapshots(db, week, id)).get(id);
        if (!latest) continue;
        const retry = await weeklyPlan(latest, week, today, { refresh: true });
        if (!await writeWeeklyPlan(db, id, latest, week, retry.changes)) failed++;
      }
    } catch {
      failed++;
    }
  }
  if (failed) throw new Error('No se pudo preparar la semana de ' + failed + ' clientes.');
}
