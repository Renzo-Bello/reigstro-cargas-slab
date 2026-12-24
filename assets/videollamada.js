/* Videollamada del cliente y meta de pasos: las mismas reglas para la app del cliente, el panel
   del entrenador y el servidor (pilot/api.mjs y pilot/reminders.mjs lo importan).
   La videollamada la decide el entrenador. Sin nada guardado, el servicio la incluye y falta la fecha. */
(function(root) {
  'use strict';
  var CALL_KEY = 'slab-videollamada';
  var STEPS_KEY = 'slab-pasos';
  var STEPS_GOAL = 10000;
  var STEPS_KEEP = 120;
  var MINUTE = 60000, DAY = 86400000;
  var LENGTH = 45 * MINUTE; // Mientras dura, la app dice «Es ahora».
  var REPEATS = [0, 7, 14, 28];
  var DEFAULT_ZONE = 'America/Santiago';

  function parse(value) {
    if (typeof value !== 'string') return value === undefined ? null : value;
    try { return JSON.parse(value); } catch (e) { return null; }
  }
  function validZone(zone) {
    if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
    try { new Intl.DateTimeFormat('en-CA', {timeZone: zone}); return true; } catch (e) { return false; }
  }
  // Fecha y hora de pared en una zona, como si fueran UTC: sirve para restar y sumar días.
  function wall(instant, zone) {
    var parts = {};
    new Intl.DateTimeFormat('en-CA', {timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'}).formatToParts(new Date(instant)).forEach(function(part) { parts[part.type] = Number(part.value); });
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  }
  // Del reloj de pared al instante real. Se ajusta dos veces por si cae junto a un cambio de hora.
  function instantOf(wallTime, zone) {
    var guess = wallTime;
    for (var i = 0; i < 2; i++) guess = wallTime - (wall(guess, zone) - guess);
    return guess;
  }
  function wallTime(text) {
    var match = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(String(text || ''));
    if (!match) return null;
    var value = Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5]);
    return new Date(value).toISOString().slice(0, 16) === match[0] ? value : null;
  }

  // {incluye, fecha: 'AAAA-MM-DDTHH:MM' | '', tz, repite: 0 | 7 | 14 | 28}
  function read(value) {
    var saved = parse(value);
    saved = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    return {
      incluye: saved.incluye !== false,
      fecha: wallTime(saved.fecha) === null ? '' : saved.fecha,
      tz: validZone(saved.tz) ? saved.tz : DEFAULT_ZONE,
      repite: REPEATS.indexOf(saved.repite) >= 0 ? saved.repite : 0
    };
  }
  // Inicio (ms) de la próxima videollamada, o de la que está en curso. null: no incluye o falta la fecha.
  function next(value, now) {
    var call = read(value);
    var first = wallTime(call.fecha);
    if (!call.incluye || first === null) return null;
    var start = instantOf(first, call.tz);
    if (start + LENGTH > now) return start;
    if (!call.repite) return null;
    var step = call.repite * DAY;
    // Se suma en días de calendario: sigue a la misma hora aunque cambie el horario de verano.
    var turns = Math.max(0, Math.floor((wall(now, call.tz) - first) / step) - 1);
    do start = instantOf(first + step * ++turns, call.tz); while (start + LENGTH <= now);
    return start;
  }

  function clock(instant, zone) { return new Date(wall(instant, zone)).toISOString().slice(11, 16); }
  function dayText(instant, zone) {
    return new Intl.DateTimeFormat('es-CL', {timeZone: zone, weekday: 'long', day: 'numeric', month: 'long'}).format(new Date(instant)).replace(',', '');
  }
  // Días de calendario que faltan, en la zona de quien mira.
  function daysLeft(start, now, zone) { return Math.floor(wall(start, zone) / DAY) - Math.floor(wall(now, zone) / DAY); }
  function countdown(start, now, zone) {
    var left = start - now;
    if (left <= 0) return 'Es ahora';
    var days = daysLeft(start, now, zone);
    if (days > 1) return 'Faltan ' + days + ' días';
    if (days === 1) return 'Es mañana';
    var minutes = Math.ceil(left / MINUTE), hours = Math.floor(minutes / 60), rest = minutes % 60;
    if (minutes === 1) return 'Falta 1 min';
    if (!hours) return 'Faltan ' + minutes + ' min';
    return (hours === 1 && !rest ? 'Falta ' : 'Faltan ') + hours + ' h' + (rest ? ' ' + rest + ' min' : '');
  }

  // Días (AAAA-MM-DD) en que el cliente marcó sus 10.000 pasos.
  function stepDays(value) {
    var saved = parse(value);
    var days = saved && Array.isArray(saved.dias) ? saved.dias : [];
    return days.filter(function(day, index) { return /^\d{4}-\d{2}-\d{2}$/.test(day) && days.indexOf(day) === index; }).sort().slice(-STEPS_KEEP);
  }

  root.SLABCall = {
    key: CALL_KEY, repeats: REPEATS, read: read, next: next, countdown: countdown, daysLeft: daysLeft,
    dayText: dayText, clock: clock, wallTime: wallTime, validZone: validZone, wall: wall, defaultZone: DEFAULT_ZONE
  };
  root.SLABSteps = {key: STEPS_KEY, goal: STEPS_GOAL, days: stepDays};
})(globalThis);
