// Ficha del cliente para el entrenador: qué entrenó cada día frente a lo que se le pautó.
// Lee el plan tal como lo guarda la app del cliente y nunca lo modifica.

import '../assets/cardio.js';
import { exerciseKey, hasWorkSets, suggestProgression } from './progression.mjs';

const cardioRules = globalThis.SLABCardio;

const planKeyPattern = /^slab-registro-plan(?:-t([1-9][0-9]?))?(-casa)?$/;
const dayKeyPattern = /^m([1-3])w([1-4])d([1-5])$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const defaultDays = [1, 2, 3, 4, 5];
const maxSessions = 360;
const dayMs = 86400000;

// 'AAAA-MM-DD' → número de día (UTC); null si no es una fecha real.
export function dayNumber(value) {
  const raw = typeof value === 'string' ? value.trim().replace(/^"|"$/g, '') : '';
  if (!datePattern.test(raw)) return null;
  const [year, month, day] = raw.split('-').map(Number);
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === day ? time / dayMs : null;
}

function dayString(number) {
  return new Date(number * dayMs).toISOString().slice(0, 10);
}

function parse(value) {
  if (typeof value !== 'string') return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

// Encuesta semanal del cliente: cada respuesta de 1 (peor) a 5 (mejor), por lunes de la semana.
export const checkinKey = 'slab-weekly-checkin';
export const checkinQuestions = [
  { key: 'animo', label: 'Ánimo', options: ['Muy mal', 'Mal', 'Normal', 'Bien', 'Muy bien'] },
  { key: 'energia', label: 'Energía', options: ['Muy baja', 'Baja', 'Normal', 'Buena', 'Muy buena'] },
  { key: 'sueno', label: 'Sueño', options: ['Muy mal', 'Mal', 'Regular', 'Bien', 'Muy bien'] },
  { key: 'estres', label: 'Estrés', options: ['Muy alto', 'Alto', 'Normal', 'Bajo', 'Muy bajo'] },
  { key: 'molestias', label: 'Dolor o molestias', options: ['Mucho', 'Bastante', 'Algo', 'Poco', 'Nada'] },
];

// Las encuestas guardadas, de la más reciente a la más antigua; ignora lo que no tenga forma válida.
export function weeklyCheckins(value) {
  const stored = parse(value);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
  const list = [];
  for (const [week, entry] of Object.entries(stored)) {
    if (dayNumber(week) === null || !entry || typeof entry !== 'object') continue;
    const answers = {};
    for (const question of checkinQuestions) {
      const answer = Number(entry[question.key]);
      if (Number.isInteger(answer) && answer >= 1 && answer <= 5) answers[question.key] = answer;
    }
    const values = Object.values(answers);
    const comment = text(entry.comentario, 500);
    if (!values.length && !comment) continue;
    list.push({
      week,
      answers,
      score: values.length ? Math.round(values.reduce((sum, item) => sum + item, 0) / values.length * 10) / 10 : null,
      // Lo que salió bajo (1 o 2) para avisarle al entrenador.
      low: checkinQuestions.filter(question => answers[question.key] <= 2)
        .map(question => question.label + ': ' + question.options[answers[question.key] - 1].toLowerCase()),
      comment,
      at: dayNumber(entry.at) === null ? null : entry.at,
    });
  }
  return list.sort((a, b) => b.week.localeCompare(a.week));
}

function text(value, maximum = 500) {
  if (value === null || value === undefined || typeof value === 'object') return '';
  const result = String(value).trim();
  return result.length > maximum ? result.slice(0, maximum) : result;
}

const has = value => text(value) !== '';

function number(value) {
  const raw = text(value).replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
}

function trainingDays(value) {
  const days = parse(value);
  return Array.isArray(days) && days.length === 5 &&
    days.every(day => day === null || (Number.isInteger(day) && day >= 1 && day <= 7)) ? days : defaultDays;
}

function unlockedMonths(value) {
  const months = Number(value);
  return Number.isInteger(months) && months >= 1 && months <= 9 ? months : 1;
}

// El cliente anota RIR de 0 a 4 o RPE de 5 a 10, así que el número dice la escala.
// Se muestra en la escala del ejercicio para compararlo con lo pautado.
function effortIn(scale, value) {
  const effort = number(value);
  if (effort === null || effort > 10) return '';
  const converted = (scale === 'rir') === (effort < 5) ? effort : 10 - effort;
  return String(Math.round(converted * 10) / 10);
}

// Mínimo de repeticiones de una meta como «8–10», «12» o «12/lado»; null para «30 s» o «AMRAP».
function minimumReps(value) {
  const match = /^(\d{1,3})(?:\s*[–-]\s*\d{1,3})?(?:\/lado)?$/.exec(text(value));
  return match ? Number(match[1]) : null;
}

function setView(set, assigned, scale) {
  const actual = { weight: text(set.peso, 12), reps: text(set.reps, 20), effort: effortIn(scale, set.rpeReal) };
  // Solo las series que pautó el entrenador tienen objetivo; las que suma el cliente, no.
  const target = assigned && (set.assigned || has(set.targetReps) || has(set.targetPeso))
    ? { weight: text(set.targetPeso, 12), reps: text(set.targetReps, 20), effort: text(set.rpe, 4) }
    : null;
  const view = {
    type: text(set.coachType, 30) || (set.warmup ? 'Calentamiento' : ''),
    done: Boolean(set.done),
    target,
    actual,
  };
  // Por debajo: menos peso que el pautado, o menos repeticiones sin haber subido el peso.
  const reps = number(actual.reps);
  const goal = target && minimumReps(target.reps);
  const weight = number(actual.weight);
  const goalWeight = target && number(target.weight);
  const heavier = weight !== null && goalWeight !== null && weight > goalWeight;
  const lighter = weight !== null && goalWeight !== null && weight < goalWeight;
  if (lighter || (reps !== null && goal !== null && reps < goal && !heavier)) view.below = true;
  return view;
}

function exerciseSets(exercise) {
  if (Array.isArray(exercise.series)) return exercise.series.filter(set => set && typeof set === 'object');
  // Formato antiguo: un solo bloque de peso, repeticiones y esfuerzo por ejercicio.
  return [exercise.peso, exercise.reps, exercise.rpeReal].some(has)
    ? [{ peso: exercise.peso, reps: exercise.reps, rpeReal: exercise.rpeReal }] : [];
}

// Una serie sin nada anotado ni marcada como hecha.
const setEntries = set => [set.peso, set.reps, set.rpeReal, set.km, set.intensidad];
const blankSet = set => !set.done && !setEntries(set).some(has);

// Cardio por tiempo: minutos, distancia e intensidad en vez de kg y repeticiones.
function cardioView(exercise) {
  if (!cardioRules.timedPlan(exercise)) return null;
  const [set] = exerciseSets(exercise);
  const goal = cardioRules.minutes(set.targetReps);
  const minutes = number(set.reps);
  const km = number(set.km);
  const view = {
    done: Boolean(set.done || exercise.hecho),
    target: goal ? { minutes: goal.low, text: cardioRules.minutesText(goal), intensity: text(exercise.coachIntensidad, 20) } : null,
    minutes: minutes === null ? null : Math.round(minutes),
    km: km === null ? null : Math.round(km * 100) / 100,
    intensity: text(set.intensidad, 20),
  };
  view.pace = cardioRules.pace(cardioRules.kind(exercise.nombre, exercise.coachTipo), view.minutes, view.km);
  if (goal && view.minutes !== null && view.minutes < goal.low) view.below = true;
  return view;
}

function exerciseView(exercise) {
  const assigned = Boolean(exercise.assigned);
  const scale = assigned ? (exercise.coachEffort === 'rir' ? 'rir' : 'rpe') : (exercise.rirMode ? 'rir' : 'rpe');
  const all = exerciseSets(exercise);
  const coached = all.some(set => set.assigned);
  // Una serie extra que el cliente añadió y dejó vacía no aparece en la ficha del entrenador.
  const sets = all.filter(set => !(coached && !set.assigned && blankSet(set))).map(set => setView(set, assigned, scale));
  const view = { name: text(exercise.nombre, 100), done: Boolean(exercise.hecho), scale, sets };
  const cardio = cardioView(exercise);
  if (cardio) view.cardio = cardio;
  if (has(exercise.nota)) view.note = text(exercise.nota);
  const change = exercise.cambioVariante;
  if (change && typeof change === 'object' && has(change.anterior)) {
    view.change = { from: text(change.anterior, 100), reason: text(change.motivo, 100), detail: text(change.detalle) };
  }
  return view;
}

function exerciseLogged(exercise) {
  return Boolean(exercise.hecho) || has(exercise.nota) || Boolean(exercise.cambioVariante) ||
    exerciseSets(exercise).some(set => !blankSet(set));
}

// Ejercicios que el cliente cambió en un día (máquina ocupada, sin equipo…), por «original>variante».
export function daySwaps(list) {
  const swaps = new Map();
  for (const exercise of Array.isArray(list) ? list : []) {
    const change = exercise && typeof exercise === 'object' ? exercise.cambioVariante : null;
    if (!change || typeof change !== 'object' || !has(change.anterior) || !has(exercise.nombre)) continue;
    swaps.set(exerciseKey(change.anterior) + '>' + exerciseKey(exercise.nombre), {
      from: text(change.anterior, 100), to: text(exercise.nombre, 100),
      reason: text(change.motivo, 100), detail: text(change.detalle, 200),
    });
  }
  return swaps;
}

// Cardio propio que anotó el cliente al terminar (cuando el entrenador no le pautó cardio ese día).
function cardioLogged(list) {
  return (Array.isArray(list) ? list : []).filter(item => item && typeof item === 'object' && has(item.tipo))
    .slice(0, 6).map(item => {
      const minutes = number(item.minutos);
      const km = number(item.km);
      return {
        type: text(item.tipo, 40),
        minutes: minutes === null ? null : Math.round(minutes),
        km: km === null ? null : Math.round(km * 100) / 100,
        intensity: text(item.intensidad, 20),
      };
    });
}

// Un día del plan en un modo (gimnasio o casa): qué se pautó y qué registró el cliente.
export function planDay(plan, dayKey) {
  const list = Array.isArray(plan[dayKey]) ? plan[dayKey].filter(exercise => exercise && typeof exercise === 'object') : [];
  const exercises = list.filter(exercise => has(exercise.nombre));
  const balance = plan[dayKey + '_session'];
  const session = balance && typeof balance === 'object' ? balance : {};
  const cardio = cardioLogged(session.cardio);
  const logged = list.some(exerciseLogged) || has(session.rpeSesion) || has(session.sueno) ||
    has(session.comentario) || cardio.length > 0;
  const complete = exercises.length > 0 && exercises.every(exercise => exercise.hecho);
  return {
    exercises,
    logged,
    status: complete ? 'complete' : logged ? 'partial' : 'none',
    title: text(plan[dayKey + '_title'], 40),
    effort: text(session.rpeSesion, 4),
    sleep: text(session.sueno, 5),
    comment: text(session.comentario, 500),
    cardio,
  };
}

const statusRank = { none: 0, partial: 1, complete: 2 };

export function clientLogView(state, todayValue) {
  const today = dayNumber(todayValue) ?? Math.floor(Date.now() / dayMs);
  const weekStart = today - ((new Date(today * dayMs).getUTCDay() + 6) % 7);
  const days = trainingDays(state['slab-training-days']);
  const unlocked = unlockedMonths(state['slab-unlocked-months']);

  // Lunes en que empieza cada trimestre; si falta, 12 semanas después del anterior.
  const starts = {};
  const startOf = quarter => {
    if (!(quarter in starts)) {
      const own = dayNumber(state['slab-start-date' + (quarter > 1 ? '-t' + quarter : '')]);
      const previous = quarter > 1 ? startOf(quarter - 1) : null;
      starts[quarter] = own ?? (previous === null ? null : previous + 84);
    }
    return starts[quarter];
  };

  // Gimnasio y casa comparten el calendario: cada posición es un día de entrenamiento.
  const positions = new Map();
  for (const [key, value] of Object.entries(state)) {
    const match = planKeyPattern.exec(key);
    if (!match) continue;
    const plan = parse(value);
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) continue;
    const quarter = Number(match[1] || 1);
    const mode = match[2] ? 'casa' : 'gimnasio';
    for (const dayKey of Object.keys(plan)) {
      const day = dayKeyPattern.exec(dayKey);
      if (!day) continue;
      const [month, week, weekdayIndex] = day.slice(1).map(Number);
      const id = quarter + '-' + dayKey;
      if (!positions.has(id)) {
        const start = startOf(quarter);
        const weekday = days[weekdayIndex - 1];
        positions.set(id, {
          quarter, month, week, day: weekdayIndex,
          date: start === null || !weekday ? null : start + ((month - 1) * 4 + week - 1) * 7 + weekday - 1,
          locked: (quarter - 1) * 3 + month > unlocked,
          modes: [],
        });
      }
      positions.get(id).modes.push({ mode, ...planDay(plan, dayKey) });
    }
  }

  const sessions = [];
  // Calendario del plan para el editor: cada día con rutina y cómo le fue (semana 1 a 36).
  const calendar = [];
  // assignedUntil: última semana del plan (1 a 36) con rutina que el cliente ya ve; lockedReady: hay
  // semanas con rutina en meses que aún no desbloqueas; currentWeek: semana del plan en la que va hoy;
  // nextDay: primer día de esta semana con rutina y sin nada registrado (ahí se abre el editor).
  const summary = { lastDate: null, logged: 0, week: { done: 0, planned: 0 }, due: { done: 0, partial: 0, planned: 0 },
    assignedUntil: null, lockedReady: false, currentWeek: null, nextDay: null };
  // `due`: la sesión que sigue en la semana en curso (el primer día con rutina sin terminar, como en la app).
  const timeline = { today: null, next: null, due: null, past: [] };
  const chosenMode = String(state['slab-training-mode'] || '').replace(/"/g, '');
  for (const position of positions.values()) {
    position.modes.sort((a, b) => (a.mode === 'gimnasio' ? 0 : 1) - (b.mode === 'gimnasio' ? 0 : 1));
    const status = position.modes.reduce((best, entry) => statusRank[entry.status] > statusRank[best] ? entry.status : best, 'none');
    const planned = !position.locked && position.date !== null && position.modes.some(entry => entry.exercises.length);
    if (position.modes.some(entry => entry.exercises.length)) {
      const planWeek = (position.quarter - 1) * 12 + (position.month - 1) * 4 + position.week;
      if (position.locked) summary.lockedReady = true;
      else if (summary.assignedUntil === null || planWeek > summary.assignedUntil) summary.assignedUntil = planWeek;
    }
    if (position.modes.some(entry => entry.exercises.length)) {
      const pending = position.locked ? 'locked' : position.date !== null && position.date < today ? 'missed' : 'planned';
      calendar.push({
        week: (position.quarter - 1) * 12 + (position.month - 1) * 4 + position.week,
        day: position.day,
        date: position.date === null ? null : dayString(position.date),
        status: status !== 'none' ? status : pending,
        // El mismo día visto en cada modo que tiene rutina. Si ese día entrenó en el otro modo, no faltó.
        modes: Object.fromEntries(position.modes.filter(entry => entry.exercises.length).map(entry => [entry.mode,
          entry.status !== 'none' ? entry.status : status !== 'none' && pending === 'missed' ? 'planned' : pending])),
      });
    }
    const base = {
      quarter: position.quarter,
      month: (position.quarter - 1) * 3 + position.month,
      week: position.week,
      day: position.day,
      date: position.date === null ? null : dayString(position.date),
    };
    if (status !== 'none') {
      summary.logged++;
      if (position.date !== null) {
        const last = Math.min(position.date, today);
        if (summary.lastDate === null || last > summary.lastDate) summary.lastDate = last;
      }
      for (const entry of position.modes.filter(item => item.logged)) {
        const exercises = entry.exercises.map(exerciseView);
        const session = {
          ...base, mode: entry.mode, status: entry.status, title: entry.title,
          effort: entry.effort, sleep: entry.sleep, exercises,
        };
        if (entry.comment) session.comment = entry.comment;
        if (entry.cardio.length) session.cardio = entry.cardio;
        sessions.push(session);
      }
    } else if (planned && position.date < today) {
      const entry = position.modes.find(item => item.exercises.length);
      sessions.push({ ...base, mode: entry.mode, status: 'missed', title: entry.title, exercises: [] });
    }
    // Para los recordatorios: lo de hoy, lo próximo y las sesiones pasadas en orden.
    if (planned) {
      const titled = position.modes.find(item => item.title && item.mode === chosenMode) ||
        position.modes.find(item => item.title) || position.modes[0];
      const brief = { date: position.date, day: position.day, title: titled.title, status };
      if (status !== 'complete' && position.date >= weekStart && position.date < weekStart + 7 &&
        (!timeline.due || position.day < timeline.due.day)) timeline.due = brief;
      if (status === 'none' && position.date >= weekStart && position.date < weekStart + 7 &&
        (summary.nextDay === null || position.day < summary.nextDay)) summary.nextDay = position.day;
      if (position.date === today) timeline.today = brief;
      else if (position.date > today) {
        if (!timeline.next || position.date < timeline.next.date) timeline.next = brief;
      } else timeline.past.push(brief);
    }
    // Hoy cuenta solo si ya entrenó: todavía está a tiempo.
    if (planned && (position.date < today || (position.date === today && status !== 'none'))) {
      summary.due.planned++;
      if (status === 'complete') summary.due.done++;
      else if (status === 'partial') summary.due.partial++;
    }
    if (planned && position.date >= weekStart && position.date < weekStart + 7) {
      summary.week.planned++;
      if (status === 'complete') summary.week.done++;
    }
  }

  // Lo más reciente primero: trimestre, mes, semana y día del plan; gimnasio antes que casa.
  sessions.sort((a, b) => b.quarter - a.quarter || b.month - a.month || b.week - a.week || b.day - a.day ||
    (a.mode === b.mode ? 0 : a.mode === 'gimnasio' ? -1 : 1));
  // La última vez que hizo cada ejercicio lleva la sugerencia para la próxima.
  const suggested = new Set();
  for (const session of sessions) {
    for (const exercise of session.exercises) {
      const key = session.mode + ':' + exerciseKey(exercise.name);
      if (suggested.has(key) || !hasWorkSets(exercise)) continue;
      suggested.add(key);
      const next = suggestProgression(exercise);
      if (next) exercise.next = next;
    }
  }
  for (let quarter = 1; quarter <= 3 && summary.currentWeek === null; quarter++) {
    const start = startOf(quarter);
    if (start !== null && today >= start && today < start + 84) summary.currentWeek = (quarter - 1) * 12 + Math.floor((today - start) / 7) + 1;
  }
  // Sesiones pautadas seguidas que quedaron sin registrar, de la más reciente hacia atrás.
  timeline.past.sort((a, b) => b.date - a.date);
  let missedStreak = 0;
  while (missedStreak < timeline.past.length && timeline.past[missedStreak].status === 'none') missedStreak++;
  const brief = item => item && { date: dayString(item.date), day: item.day, title: item.title, status: item.status };
  // La encuesta de esta semana (lunes) o, si falta, la última respondida.
  const checkins = weeklyCheckins(state[checkinKey]);
  const latest = checkins[0];
  const checkin = latest ? {
    week: latest.week, thisWeek: latest.week === dayString(weekStart), score: latest.score, low: latest.low,
    comment: latest.comment.slice(0, 200),
  } : null;
  calendar.sort((a, b) => a.week - b.week || a.day - b.day);
  return {
    today: dayString(today),
    summary: { ...summary, lastDate: summary.lastDate === null ? null : dayString(summary.lastDate), missedStreak, checkin },
    calendar,
    checkins: checkins.slice(0, 12),
    // Ritmo para los recordatorios: hoy, lo próximo y cuántas pautadas seguidas quedaron sin registrar.
    rhythm: {
      today: brief(timeline.today),
      next: brief(timeline.next),
      due: brief(timeline.due),
      missedStreak,
      missedSince: missedStreak ? dayString(timeline.past[missedStreak - 1].date) : null,
      lastMissed: missedStreak ? dayString(timeline.past[0].date) : null,
    },
    sessions: sessions.slice(0, maxSessions),
    more: sessions.length > maxSessions,
  };
}

// Lo último que registró el cliente de cada ejercicio antes de un día del plan, en el
// mismo modo (gimnasio o casa). El editor de rutinas lo usa para sugerir los pesos.
// `slot`: { mode, quarter, month (1 a 3 del trimestre), week, day }.
export function exerciseHistory(state, slot, todayValue) {
  const order = (month, week, day) => ((month - 1) * 4 + week - 1) * 5 + day - 1;
  const limit = order((slot.quarter - 1) * 3 + slot.month, slot.week, slot.day);
  const latest = new Map();
  for (const session of clientLogView(state, todayValue).sessions) {
    if (session.mode !== slot.mode || order(session.month, session.week, session.day) >= limit) continue;
    for (const exercise of session.exercises) {
      const key = exerciseKey(exercise.name);
      if (latest.has(key) || !hasWorkSets(exercise)) continue;
      const { next, ...last } = exercise;
      latest.set(key, {
        key, date: session.date, quarter: session.quarter, month: session.month, week: session.week, day: session.day,
        exercise: last,
      });
    }
  }
  return [...latest.values()];
}
