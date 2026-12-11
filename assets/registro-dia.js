/* Registro: cálculos de la pantalla de la semana y del día (los dibuja index.html).
   - dayFocus: «Foco en pecho» según el grupo muscular que más se repite en el día.
   - clock: segundos → «2:30».
   - restFor / stepRest: el descanso de cada ejercicio. Manda lo que ajustó el cliente;
     si no ajustó nada, el del entrenador; si tampoco hay, el general. */
(function (root) {
  'use strict';

  var REST_MIN = 15;
  var REST_MAX = 600;
  var REST_STEP = 15;
  var FOCUS_NAMES = {
    'Pierna': 'piernas', 'Glúteos': 'glúteos', 'Espalda': 'espalda', 'Pecho': 'pecho', 'Hombros': 'hombros',
    'Bíceps': 'bíceps', 'Tríceps': 'tríceps', 'Core': 'core', 'Cuerpo completo': 'cuerpo completo',
  };

  // groups: el grupo de cada ejercicio del día («Pecho», «Espalda»…; vacío si no está en la biblioteca).
  function dayFocus(groups) {
    var counts = {};
    var order = [];
    (groups || []).forEach(function (group) {
      if (!FOCUS_NAMES[group]) return;
      if (!counts[group]) { counts[group] = 0; order.push(group); }
      counts[group]++;
    });
    if (!order.length) return '';
    // Más repetido primero; a igual cantidad, el que aparece antes en el día.
    var ranked = order.slice().sort(function (a, b) { return counts[b] - counts[a] || order.indexOf(a) - order.indexOf(b); });
    var top = ranked.filter(function (group) { return counts[group] === counts[ranked[0]]; }).slice(0, 2);
    return 'Foco en ' + top.map(function (group) { return FOCUS_NAMES[group]; }).join(' y ');
  }

  function clock(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
  }

  function validRest(seconds) {
    return Number.isInteger(seconds) && seconds >= REST_MIN && seconds <= REST_MAX;
  }

  function restFor(own, coach, fallback) {
    if (validRest(own)) return own;
    if (validRest(coach)) return coach;
    return validRest(fallback) ? fallback : 120;
  }

  function stepRest(seconds, direction) {
    var base = validRest(seconds) ? seconds : 120;
    // Se sube o baja de 15 en 15 s, alineado a múltiplos de 15 (1:40 + 15 → 1:45).
    var next = direction > 0
      ? Math.floor(base / REST_STEP) * REST_STEP + REST_STEP
      : Math.ceil(base / REST_STEP) * REST_STEP - REST_STEP;
    return Math.min(REST_MAX, Math.max(REST_MIN, next));
  }

  root.SLABRegistro = { dayFocus: dayFocus, clock: clock, restFor: restFor, stepRest: stepRest, validRest: validRest };
})(typeof window !== 'undefined' ? window : globalThis);
