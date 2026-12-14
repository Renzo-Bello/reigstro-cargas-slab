// Recordatorios diarios del cliente y alerta al entrenador cuando se acumulan sesiones sin registrar.
// Solo decide qué decir; el envío (Web Push) está en api.mjs.
import { clientLogView, dayNumber } from './client-log.mjs';

export const reminderKey = 'slab-reminders';
export const defaultReminderHour = 9;
const defaultZone = 'America/Santiago';
const weekdays = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

// Frases cortas: una por día, siempre la misma para la misma fecha.
const trainingLines = [
  'La constancia gana a la intensidad.',
  'Un buen entrenamiento empieza por aparecer.',
  'No tiene que ser perfecto, tiene que hacerse.',
  'Cada serie que anotas es progreso que después vas a ver.',
  'Pequeños avances, todas las semanas.',
  'Tu yo de dentro de tres meses te lo va a agradecer.',
  'Hoy suma. El próximo también.',
];
const restLines = [
  'Aprovecha de recuperarte: duerme bien, toma agua y camina un rato.',
  'El músculo se construye mientras descansas. Hoy prioriza dormir bien.',
  'Un paseo suave o 10 minutos de movilidad ayudan a recuperar.',
  'Come bien y descansa: en el próximo entreno vas a rendir más.',
  'Descansar también es parte del plan.',
];

function parse(value) {
  if (typeof value !== 'string') return value ?? null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function validZone(zone) {
  if (typeof zone !== 'string' || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

// Preferencias del cliente: {on, hour, tz}. Sin guardar, los recordatorios están apagados.
export function reminderPrefs(value) {
  const saved = parse(value);
  const prefs = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  const hour = Number(prefs.hour);
  return {
    on: prefs.on === true,
    hour: Number.isInteger(hour) && hour >= 5 && hour <= 22 ? hour : defaultReminderHour,
    tz: validZone(prefs.tz) ? prefs.tz : defaultZone,
  };
}

// Fecha y hora locales del cliente.
export function localClock(now, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: validZone(zone) ? zone : defaultZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(now).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  return {
    date: parts.year + '-' + parts.month + '-' + parts.day,
    hour,
    // Segundos desde la medianoche local: para saber si ya entrenó hoy.
    sinceMidnight: hour * 3600 + Number(parts.minute) * 60 + Number(parts.second),
  };
}

const firstName = name => String(name || '').trim().split(/\s+/)[0] || '';
const plural = (count, one, many) => count + ' ' + (count === 1 ? one : many);

function dayName(date, today) {
  const target = dayNumber(date);
  const base = dayNumber(today);
  if (target === null || base === null) return '';
  if (target === base + 1) return 'mañana';
  return 'el ' + weekdays[new Date(target * 86400000).getUTCDay()];
}

function sessionName(plan) {
  return plan?.title ? plan.title : 'entrenar';
}

// Lo que se le dice al cliente hoy. `trainedToday`: ya registró algo hoy (de cualquier día del plan).
// kind: training | comeback | rest | rest_comeback | done; null si no tiene plan con fechas.
export function dailyMessage({ state, today, name, trainedToday = false }) {
  const view = clientLogView(state || {}, today);
  const { rhythm, summary } = view;
  const first = firstName(name);
  const missed = rhythm.missedStreak;
  const line = list => list[(dayNumber(view.today) ?? 0) % list.length];
  const week = summary.week.planned ? 'Llevas ' + summary.week.done + ' de ' + summary.week.planned + ' esta semana.' : '';
  const base = { date: view.today, missed };

  if (trainedToday || (rhythm.today && rhythm.today.status !== 'none')) {
    return { ...base, kind: 'done', title: '¡Bien hecho' + (first ? ', ' + first : '') + '!',
      body: 'Hoy ya entrenaste.' + (summary.week.done ? ' ' + week : ' Así se construye el hábito.') };
  }
  if (rhythm.today) {
    const what = sessionName(rhythm.today);
    if (missed >= 2) {
      return { ...base, kind: 'comeback', title: (first ? first + ', hoy' : 'Hoy') + ' retomamos',
        body: 'Llevas ' + plural(missed, 'sesión pendiente', 'sesiones pendientes') + '. Hoy toca ' + what +
          ': haz lo que puedas, aunque sea una versión corta. Volver es lo que cuenta.' };
    }
    if (missed === 1) {
      return { ...base, kind: 'training', title: 'Hoy toca ' + what,
        body: 'La última sesión quedó pendiente, no pasa nada. Hoy es un buen día para retomar el ritmo.' };
    }
    return { ...base, kind: 'training', title: 'Hoy toca ' + what, body: [week, line(trainingLines)].filter(Boolean).join(' ') };
  }
  if (!rhythm.next) return null;
  const next = dayName(rhythm.next.date, view.today);
  const nextText = 'Tu próximo entreno es ' + next + (rhythm.next.title ? ' (' + rhythm.next.title + ')' : '') + '.';
  if (missed >= 2) {
    return { ...base, kind: 'rest_comeback', title: 'Día de descanso' + (first ? ', ' + first : ''),
      body: 'Llevas ' + plural(missed, 'sesión pendiente', 'sesiones pendientes') +
        '. Si tienes energía, hoy puedes recuperar una; si no, descansa bien y retomamos ' + next + '.' };
  }
  return { ...base, kind: 'rest', title: 'Día de descanso', body: line(restLines) + ' ' + nextText };
}

// Aviso al entrenador: dos o más sesiones pautadas seguidas sin registrar, una vez por racha.
// Solo si la última fue hace poco (un plan que terminó hace semanas no avisa).
export function missedNotice(state, today) {
  const { rhythm } = clientLogView(state || {}, today);
  const last = dayNumber(rhythm.lastMissed);
  if (rhythm.missedStreak < 2 || last === null || last < dayNumber(today) - 7) return null;
  return {
    kind: 'missed_streak',
    dedupe: 'missed:' + rhythm.missedSince,
    detail: { missed: rhythm.missedStreak, since: rhythm.missedSince },
  };
}
