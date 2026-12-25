// Recordatorios diarios del cliente y alerta al entrenador cuando se acumulan sesiones sin registrar.
// Solo decide qué decir; el envío (Web Push) está en api.mjs.
import { clientLogView, dayNumber } from './client-log.mjs';
import '../assets/videollamada.js';

const { SLABCall, SLABSteps } = globalThis;
export const callKey = SLABCall.key;
export const stepsKey = SLABSteps.key;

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

// Lo que se le dice al cliente hoy. `trainedToday`: 'finished' si terminó una sesión hoy (de cualquier
// día del plan), 'started' si dejó una a medias.
// kind: training | comeback | rest | rest_comeback | doing | done; null si no tiene plan con fechas.
export function dailyMessage({ state, today, name, trainedToday = false }) {
  const view = clientLogView(state || {}, today);
  const { rhythm, summary } = view;
  const first = firstName(name);
  const missed = rhythm.missedStreak;
  const line = list => list[(dayNumber(view.today) ?? 0) % list.length];
  const week = summary.week.planned ? 'Llevas ' + summary.week.done + ' de ' + summary.week.planned + ' esta semana.' : '';
  const base = { date: view.today, missed };

  if (trainedToday === 'started' || (!trainedToday && rhythm.today?.status === 'partial')) {
    const open = [rhythm.due, rhythm.today].find(item => item?.status === 'partial');
    return { ...base, kind: 'doing', title: 'Vas a medio camino',
      body: 'Sigue con ' + (open?.title || 'tu sesión') + ' justo donde quedaste.' };
  }
  if (trainedToday || (rhythm.today && rhythm.today.status !== 'none')) {
    return { ...base, kind: 'done', title: '¡Bien hecho' + (first ? ', ' + first : '') + '!',
      body: 'Hoy ya entrenaste.' + (summary.week.done ? ' ' + week : ' Así se construye el hábito.') };
  }
  if (rhythm.today) {
    // Los días no tienen fecha fija: se nombra la misma sesión que la app marca como siguiente.
    const what = sessionName(rhythm.due || rhythm.today);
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
  const coming = rhythm.due && dayNumber(rhythm.next.date) - (dayNumber(rhythm.next.date) + 3) % 7 <= dayNumber(view.today)
    ? rhythm.due : rhythm.next;
  const nextText = 'Tu próximo entreno es ' + next + (coming.title ? ' (' + coming.title + ')' : '') + '.';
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

// Los 10.000 pasos van aparte del mensaje del día: por la tarde, con tiempo para completarlos.
// A quien pidió su recordatorio por la tarde le llegan al mediodía, para no juntar dos avisos.
export const stepsHour = prefs => (prefs.hour >= 16 ? 12 : 18);
const stepLines = [
  'Una caminata de 20 minutos suma unos 2.000 pasos.',
  'Si te faltan, sal a caminar un rato: también ayuda a recuperar.',
  'Usa las escaleras o camina mientras hablas por teléfono.',
  'Diez minutos después de comer también cuentan.',
  'Revisa cuántos llevas en la app Salud o en tu reloj.',
];
// null si el cliente ya marcó los pasos de hoy.
export function stepsMessage({ state, today }) {
  if (SLABSteps.days(state?.[stepsKey]).includes(today)) return null;
  return { title: '¿Cómo van tus 10.000 pasos?', body: stepLines[(dayNumber(today) ?? 0) % stepLines.length] };
}

// Aviso de la videollamada: el día antes, a la hora del recordatorio, y cuando falta entre 1 y 2 horas.
// `claim` identifica cada aviso para no repetirlo. null si ahora no toca.
export function callMessage({ state, now, prefs, window = 3 }) {
  const time = now.getTime();
  const start = SLABCall.next(state?.[callKey], time);
  if (start === null || start <= time) return null;
  const at = SLABCall.clock(start, prefs.tz);
  if (start - time < 2 * 3600000) {
    return { claim: start + ':hoy', title: 'Tu videollamada es a las ' + at,
      body: SLABCall.countdown(start, time, prefs.tz) + '. Ten a mano tus dudas y cómo te has sentido.', ttl: Math.round((start - time) / 1000) };
  }
  const { hour } = localClock(now, prefs.tz);
  if (SLABCall.daysLeft(start, time, prefs.tz) !== 1 || hour < prefs.hour || hour >= prefs.hour + window) return null;
  return { claim: start + ':antes', title: 'Mañana tienes videollamada',
    body: 'Es a las ' + at + '. Si no puedes, avísale hoy a Renzo.', ttl: 6 * 3600 };
}
