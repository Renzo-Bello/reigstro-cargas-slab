/* Cardio: una sola regla para la app del cliente, el panel del entrenador y el servidor
   (pilot/client-log.mjs y pilot/api.mjs lo importan). El cardio se pauta y se registra por
   tiempo; los demás ejercicios, por series, repeticiones y kg. */
(function(root) {
  'use strict';
  var INTENSITIES = ['Suave', 'Moderado', 'Intenso'];
  // Prueba del habla: cómo reconocer la intensidad sin pulsómetro.
  var GUIDE = {
    Suave: 'Puedes conversar sin cortes.',
    Moderado: 'Puedes hablar, pero no cantar.',
    Intenso: 'Solo te salen frases cortas.'
  };
  // MET [suave, moderado, intenso] del Adult Compendium of Physical Activities 2024.
  // Sin valor claro en la tabla (natación, otros) no se estiman calorías.
  // `pace`: cómo se lee la distancia: km/h, min/km o min cada 500 m. Sin `pace` no se pide.
  var KINDS = [
    {id: 'incline', test: /(?:caminata|caminadora|caminar|cinta|trotadora).*inclinad|inclinad.*(?:cinta|caminadora|trotadora)/, met: [5.3, 7, 8.8], pace: 'speed'},
    {id: 'run', test: /\btrot(?:e|ar|adora)\b|\bcorrer\b|\brunning\b/, met: [7.5, 8.5, 9.3], pace: 'km'},
    {id: 'walk', test: /\bcamina(?:ta|r|dora)\b/, met: [3, 3.8, 4.8], pace: 'km'},
    {id: 'bike', test: /\bbici(?:cleta)?\b|\bspinning\b|\bair ?bike\b|\bassault\b|\bciclismo\b/, met: [4, 6, 8], pace: 'speed'},
    {id: 'elliptical', test: /\beliptica\b/, met: [5, 5, 9], pace: 'speed'},
    {id: 'stairs', test: /\bescaladora\b|\bstair/, met: [4.5, 6.8, 9.3]},
    {id: 'row', test: /\bremo ?erg|\bergometro\b/, met: [5, 5, 7.3], pace: 'split'},
    {id: 'rope', test: /\b(?:saltar|salto|saltos)\b.*\bcuerda\b|^cuerda$/, met: [9, 11, 11]},
    {id: 'jacks', test: /\bjumping jacks?\b/, met: [2.8, 3.8, 7.5]},
    {id: 'swim', test: /\bnatacion\b|\bnadar\b/, pace: 'km'},
    {id: 'other', test: /\bcardio\b|\bhiit\b/, pace: 'km'}
  ];
  var GENERIC = {id: 'other', pace: 'km'};
  // Fuerza con palabras de cardio: «Face pull con cuerda», «Crunch bicicleta», «Caminata del granjero».
  var STRENGTH = /\btriceps\b|\bbiceps\b|\bcurl\b|\bpress\b|\bpull\b|\bextension|\bjalon\b|\bcrunch\b|\babdominal|\bgranjero\b|\bfarmer|\bzancada|\bestocada|\bsentadilla|\bpeso muerto\b/;

  function plain(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  }
  // `type`: el tipo que guardó el entrenador o el grupo del catálogo («Cardio»).
  function kind(name, type) {
    var key = plain(name);
    if (!key || STRENGTH.test(key)) return null;
    for (var i = 0; i < KINDS.length; i++) if (KINDS[i].test.test(key)) return KINDS[i];
    return plain(type) === 'cardio' ? GENERIC : null;
  }
  function is(name, type) { return kind(name, type) !== null; }

  // «20 min» → {low: 20, high: 20}; «20–30 min» → {low: 20, high: 30}. Otra meta: null.
  function minutes(value) {
    var match = /^(\d{1,3})(?:\s*(?:-|–|a)\s*(\d{1,3}))?\s*(?:min|mins|minutos?|')$/i.exec(String(value || '').trim());
    if (!match) return null;
    var low = Number(match[1]), high = Number(match[2] || match[1]);
    return low >= 1 && high >= low && high <= 180 ? {low: low, high: high} : null;
  }
  function minutesText(goal) {
    return goal ? (goal.low === goal.high ? goal.low : goal.low + '–' + goal.high) + ' min' : '';
  }
  function amount(value) {
    var text = String(value === undefined || value === null ? '' : value).trim().replace(',', '.');
    return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;
  }

  // Un bloque de tiempo en el editor del entrenador ({name, tipo, sets, reps, series}).
  function timedTarget(exercise, type) {
    return Boolean(exercise) && is(exercise.name, exercise.tipo || type) && !exercise.series &&
      Number(exercise.sets) === 1 && minutes(exercise.reps) !== null;
  }
  // Lo mismo en el plan que guarda la app del cliente ({nombre, coachTipo, series}). Los
  // intervalos (varias series) y lo que ya tiene kg siguen en la tabla de series.
  function timedPlan(exercise, type) {
    if (!exercise || !is(exercise.nombre, exercise.coachTipo || type)) return false;
    var sets = Array.isArray(exercise.series) ? exercise.series.filter(Boolean) : [];
    if (sets.length !== 1 || String(sets[0].peso || '').trim() || String(sets[0].targetPeso || '').trim()) return false;
    return !String(sets[0].targetReps || '').trim() || minutes(sets[0].targetReps) !== null;
  }

  // Minutos de trabajo de una meta: «20 min» → 20; «45 s» → 0,75. Repeticiones u otra meta: 0.
  function workMinutes(value) {
    var block = minutes(value);
    if (block) return block.low;
    var match = /^(\d{1,3})(?:\s*(?:-|–|a)\s*\d{1,3})?\s*(?:s|seg|segs|segundos)$/i.exec(String(value || '').trim());
    return match ? Number(match[1]) / 60 : 0;
  }
  // Cardio pautado en el editor ({name, tipo, sets, reps, series}): el bloque de tiempo o la suma
  // de los intervalos, sin los descansos.
  function plannedMinutes(exercise, type) {
    if (!exercise || !is(exercise.name, exercise.tipo || type)) return 0;
    if (Array.isArray(exercise.series)) return exercise.series.reduce(function(total, set) { return total + workMinutes(set && set.reps); }, 0);
    return workMinutes(exercise.reps) * (Number(exercise.sets) || 0);
  }
  // Cardio hecho, según la ficha del cliente ({name, done, cardio, sets: [{done, target, actual}]}).
  function doneMinutes(exercise, type) {
    if (!exercise) return 0;
    if (exercise.cardio) return exercise.cardio.done && exercise.cardio.minutes || 0;
    if (!is(exercise.name, type)) return 0;
    return (exercise.sets || []).reduce(function(total, set) {
      var goal = set.target && set.target.reps;
      if (!set.done && !exercise.done || !workMinutes(goal)) return total;
      // Lo que anotó va en la misma unidad de la meta; si solo la marcó, cuenta la meta.
      var did = amount(set.actual && set.actual.reps);
      return total + (did === null ? workMinutes(goal) : minutes(goal) ? did : did / 60);
    }, 0);
  }

  // Al cambiar un ejercicio por otro: de fuerza a cardio pasa a tiempo y al revés vuelve a series.
  function adapt(exercise, name, type) {
    var next = Object.assign({}, exercise, {name: name});
    var cardio = is(name, type);
    var wasTimed = timedTarget(exercise);
    if (cardio && !wasTimed) {
      Object.assign(next, {sets: 1, reps: '20 min', weight: '', rpe: '', rir: '', rest: ''});
      delete next.series;
    }
    if (!cardio) {
      if (wasTimed) Object.assign(next, {sets: 3, reps: '8–10', rpe: ''});
      if (plain(next.tipo) === 'cardio') next.tipo = '';
      delete next.intensity;
    } else next.tipo = 'Cardio';
    return next;
  }

  function clock(value) {
    var seconds = Math.round(value * 60);
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  }
  // Velocidad o ritmo según la actividad; '' sin tiempo o sin distancia.
  function pace(kindOf, time, km) {
    var spent = amount(time), distance = amount(km);
    if (!kindOf || !kindOf.pace || !spent || !distance) return '';
    if (kindOf.pace === 'speed') return String(Math.round(distance / spent * 600) / 10).replace('.', ',') + ' km/h';
    if (kindOf.pace === 'split') return clock(spent / distance / 2) + ' /500 m';
    return clock(spent / distance) + ' min/km';
  }
  // kcal ≈ MET × kg × horas. Sin intensidad se usa la moderada; null si no hay valor de referencia.
  function kcal(kindOf, intensity, time, weight) {
    var spent = amount(time), body = amount(weight);
    if (!kindOf || !kindOf.met || !spent || !body) return null;
    var level = INTENSITIES.indexOf(intensity);
    return Math.round(kindOf.met[level < 0 ? 1 : level] * body * spent / 60 / 5) * 5;
  }
  // «22 min · 8,5 km · 23,2 km/h · moderado»
  function summary(kindOf, entry) {
    return [entry.minutes ? entry.minutes + ' min' : '', entry.km ? String(entry.km).replace('.', ',') + ' km' : '',
      pace(kindOf, entry.minutes, entry.km), entry.intensity ? String(entry.intensity).toLowerCase() : ''].filter(Boolean).join(' · ');
  }

  root.SLABCardio = {
    intensities: INTENSITIES, guide: GUIDE, kind: kind, is: is, minutes: minutes, minutesText: minutesText, amount: amount,
    timedTarget: timedTarget, timedPlan: timedPlan, plannedMinutes: plannedMinutes, doneMinutes: doneMinutes, adapt: adapt, pace: pace, kcal: kcal, summary: summary
  };
})(globalThis);
