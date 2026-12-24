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

  // El nombre elegido por el entrenador tiene prioridad. Los sufijos A/B y los números son opcionales.
  function coverByTitle(title) {
    var text = String(title || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z]+/g, ' ').trim();
    if (/\b(full ?body|cuerpo (completo|entero)|full|global)\b/.test(text)) return 'full-body';
    if (/\b(torso|tren superior|upper|superior)\b/.test(text) || (/\bpecho\b/.test(text) && /\bespalda\b/.test(text))) return 'torso';
    if (/\b(empujes?|push)\b/.test(text)) return 'empuje';
    if (/\b(jalon(es)?|tiron(es)?|traccion(es)?|pull|espalda)\b/.test(text)) return 'jalon';
    if (/\b(piernas? anterior(es)?|cuadriceps?|quads?)\b/.test(text)) return 'cuadriceps';
    if (/\b(piernas? posterior(es)?|gluteos?|femoral(es)?|isquio[a-z]*|cadena posterior|hamstrings?)\b/.test(text)) return 'posterior';
    if (/\b(piernas?|tren inferior|inferior|lower|legs?)\b/.test(text)) return 'pierna';
    if (/\b(brazos?|arms?)\b/.test(text)) return 'brazos';
    if (/\b(pecho|pectoral(es)?|chest)\b/.test(text)) return 'pecho';
    if (/\b(hombros?|deltoides|shoulders?)\b/.test(text)) return 'hombros';
    if (/\b(biceps?|triceps?)\b/.test(text)) return 'brazos';
    if (/\b(core|abs|abdomen|abdominal(es)?)\b/.test(text)) return 'core';
    if (/\b(cardio|hiit|running|trote|carrera|caminata|aerobico)\b/.test(text)) return 'cardio';
    return '';
  }

  function coverByExercises(entries) {
    var groups = new Set();
    (entries || []).forEach(function(ex) {
      if (!ex) return;
      var profile = ex.muscleProfile || ex.profile;
      if (['deadlift', 'romanianDeadlift', 'hipThrust', 'legCurl'].includes(profile)) groups.add('posterior');
      else if (profile === 'legExtension') groups.add('cuadriceps');
      else if (profile === 'facePull') groups.add('jalon');
      else if (ex.musculo === 'Bíceps') groups.add('biceps');
      else if (ex.musculo === 'Tríceps') groups.add('triceps');
      else groups.add(coverByTitle(ex.musculo));
    });
    var has = function(key) { return groups.has(key); };
    var legs = has('posterior') || has('cuadriceps') || has('pierna');
    var push = has('pecho') || has('hombros');
    var pull = has('jalon');
    if (has('full-body') || (legs && (push || pull))) return 'full-body';
    if (has('pierna') || (has('posterior') && has('cuadriceps'))) return 'pierna';
    if (legs) return has('posterior') ? 'posterior' : 'cuadriceps';
    if (push && pull) return 'torso';
    if (pull) return 'jalon';
    if (push && (has('triceps') || (has('pecho') && has('hombros')))) return 'empuje';
    if (push) return has('pecho') ? 'pecho' : 'hombros';
    if (has('biceps') || has('triceps') || has('brazos')) return 'brazos';
    return has('core') ? 'core' : has('cardio') ? 'cardio' : '';
  }

  function dayCover(title, entries) {
    var key = coverByTitle(title) || coverByExercises(entries);
    return key ? 'assets/training-days/' + key + '.webp' : '';
  }

  function setDayCover(img, url) {
    if (!img || img.getAttribute('src') === (url || null)) return;
    img.hidden = true;
    if (!url) { img.removeAttribute('src'); return; }
    img.onload = function() { img.hidden = false; };
    img.onerror = function() { img.hidden = true; };
    img.src = url;
  }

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

  root.SLABRegistro = { dayFocus: dayFocus, dayCover: dayCover, setDayCover: setDayCover,
    clock: clock, restFor: restFor, stepRest: stepRest, validRest: validRest };
})(typeof window !== 'undefined' ? window : globalThis);
