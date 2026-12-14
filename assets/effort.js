/* Escala de esfuerzo (RPE y RIR) con colores: de verde (liviano) a rojo (máximo).
   También el esfuerzo de toda la sesión (session) y las horas de sueño (sleep).
   - SLABEffort.pick(): hoja inferior con un deslizador para elegir el esfuerzo de una serie.
   - SLABEffort.slider(): el mismo deslizador dentro de una página (Sobre RIR).
   - SLABEffort.paint(): pinta una casilla con el color de su valor. */
(function() {
  'use strict';

  var SCALES = {
    rpe: {
      label: 'RPE',
      stops: ['6', '6.5', '7', '7.5', '8', '8.5', '9', '9.5', '10'],
      intensity: function(v) { return (v - 6) / 4; },
      info: {
        '10': ['Esfuerzo máximo', 'No podías hacer otra repetición.'],
        '9.5': ['Casi al límite', 'No quedaba otra repetición, quizá un poco más de peso.'],
        '9': ['Muy duro', 'Te quedaba 1 repetición.'],
        '8.5': ['Duro', 'Te quedaban 1 o 2 repeticiones.'],
        '8': ['Exigente', 'Te quedaban 2 repeticiones.'],
        '7.5': ['Firme', 'Te quedaban 2 o 3 repeticiones.'],
        '7': ['Moderado', 'Te quedaban 3 repeticiones.'],
        '6.5': ['Cómodo', 'Te quedaban 3 o 4 repeticiones.'],
        '6': ['Liviano', 'Te quedaban 4 repeticiones o más.'],
      },
    },
    rir: {
      label: 'RIR',
      stops: ['4', '3', '2', '1', '0'],
      intensity: function(v) { return (4 - v) / 4; },
      info: {
        '4': ['4 en reserva', 'Podías hacer 4 repeticiones más o algo más.'],
        '3': ['3 en reserva', 'Te quedaban 3 repeticiones limpias.'],
        '2': ['2 en reserva', 'Te quedaban 2 repeticiones limpias.'],
        '1': ['1 en reserva', 'Te quedaba 1 repetición limpia.'],
        '0': ['Sin reserva', 'Hiciste la última repetición limpia posible.'],
      },
    },
    // Esfuerzo de la sesión completa (RPE de sesión).
    session: {
      label: 'RPE',
      stops: ['5', '6', '7', '8', '9', '10'],
      intensity: function(v) { return (v - 5) / 5; },
      empty: 'Elige cuánto te costó la sesión.',
      help: 'Qué tan dura fue la sesión completa, de 5 (liviana) a 10 (no podías dar más). Le ayuda a tu coach a ajustar las próximas.',
      title: '¿Qué tan dura fue la sesión?',
      info: {
        '10': ['Máxima', 'No podías dar más.'],
        '9': ['Muy dura', 'Casi al límite toda la sesión.'],
        '8': ['Dura', 'Costó; terminaste cansado.'],
        '7': ['Exigente', 'Trabajaste fuerte, pero con control.'],
        '6': ['Moderada', 'Cómoda; te quedó bastante energía.'],
        '5': ['Liviana', 'Podías haber hecho mucho más.'],
      },
    },
    // Horas de sueño de la noche anterior: dormir más es verde.
    sleep: {
      label: 'Sueño',
      stops: ['4', '5', '6', '7', '8', '9'],
      ticks: ['≤4', '5', '6', '7', '8', '9+'],
      unit: ' h',
      intensity: function(v) { return (8 - v) / 4; },
      empty: 'Elige cuántas horas dormiste.',
      help: 'Las horas que dormiste la noche anterior. Dormir poco cambia cómo rindes y cuánto te recuperas.',
      title: '¿Cuánto dormiste anoche?',
      info: {
        '4': ['Muy poco', '4 horas o menos. Hoy baja la exigencia si lo necesitas.'],
        '5': ['Poco', 'Unas 5 horas. Cuesta rendir y recuperar.'],
        '6': ['Justo', 'Unas 6 horas. Algo corto para recuperar bien.'],
        '7': ['Bien', 'Unas 7 horas. Buen descanso.'],
        '8': ['Muy bien', 'Unas 8 horas. Descanso ideal.'],
        '9': ['Excelente', '9 horas o más.'],
      },
    },
  };

  function kindOf(kind) { return SCALES[kind] ? kind : 'rpe'; }
  function scaleOf(kind) { return SCALES[kindOf(kind)]; }
  // Texto de un valor en su escala: «≤4 h», «7 h», «RPE 8».
  function display(kind, value) {
    var scale = scaleOf(kind), i = scale.stops.indexOf(String(value));
    var text = i >= 0 && scale.ticks ? scale.ticks[i] : String(value);
    return scale.unit ? text + scale.unit : text;
  }
  function num(value) { var n = parseFloat(String(value == null ? '' : value).replace(',', '.')); return isFinite(n) ? n : null; }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  // Tono del color: 140 (verde) → 0 (rojo), pasando por amarillo y naranjo.
  function hue(kind, value) {
    var n = num(value);
    if (n === null) return null;
    var t = clamp(scaleOf(kind).intensity(n), 0, 1);
    return Math.round(140 * Math.pow(1 - t, 1.25));
  }
  function colors(kind, value) {
    var h = hue(kind, value);
    if (h === null) return null;
    return {
      h: h,
      solid: 'hsl(' + h + ' 66% 47%)',
      text: 'hsl(' + h + ' 72% 64%)',
      soft: 'hsl(' + h + ' 70% 50% / .16)',
      line: 'hsl(' + h + ' 70% 52% / .5)',
      ink: 'hsl(' + h + ' 75% 30%)',
      // Sobre amarillos y verdes claros se lee mejor el texto oscuro.
      on: h >= 28 && h <= 105 ? '#1B1606' : '#FFFFFF',
    };
  }
  function gradient(kind) {
    var stops = scaleOf(kind).stops;
    return 'linear-gradient(90deg,' + stops.map(function(stop, i) {
      return colors(kind, stop).solid + ' ' + Math.round(i / (stops.length - 1) * 100) + '%';
    }).join(',') + ')';
  }
  // Valor más cercano de la escala (para valores antiguos como 5.5 o «8,5»).
  function nearest(kind, value) {
    var stops = scaleOf(kind).stops, n = num(value);
    if (n === null) return null;
    var best = 0;
    stops.forEach(function(stop, i) { if (Math.abs(Number(stop) - n) < Math.abs(Number(stops[best]) - n)) best = i; });
    return best;
  }
  function equivalent(kind, value) {
    var n = num(value);
    if (n === null || (kind !== 'rir' && kind !== 'rpe')) return '';
    var other = Math.round((10 - n) * 10) / 10;
    return kind === 'rir' ? 'RPE ' + String(other) : (other >= 0 && other <= 5 ? 'RIR ' + String(other) : '');
  }
  function describe(kind, value) {
    var scale = scaleOf(kind), index = nearest(kind, value);
    if (index === null) return {title: 'Sin registrar', detail: scale.empty || 'Elige cuánto te costó la serie.', equivalent: ''};
    var info = scale.info[scale.stops[index]];
    return {title: info[0], detail: info[1], equivalent: equivalent(kind, value)};
  }

  // Pinta una casilla con el color de su valor (o la deja neutra si está vacía).
  function paint(el, kind, value) {
    if (!el) return;
    var c = colors(kind, value);
    el.classList.toggle('has-effort', !!c);
    if (!c) { ['--effort-solid', '--effort-text', '--effort-soft', '--effort-line', '--effort-ink'].forEach(function(p) { el.style.removeProperty(p); }); return; }
    el.style.setProperty('--effort-ink', c.ink);
    el.style.setProperty('--effort-solid', c.solid);
    el.style.setProperty('--effort-text', c.text);
    el.style.setProperty('--effort-soft', c.soft);
    el.style.setProperty('--effort-line', c.line);
  }

  function motionOk() { return !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) && !!Element.prototype.animate; }
  function buzz() { if (navigator.vibrate) try { navigator.vibrate(6); } catch (e) {} }

  /* ── Deslizador ── */
  function buildSlider(kind, index, onChange) {
    var scale = scaleOf(kind);
    var root = document.createElement('div');
    root.className = 'effort-slider';
    root.tabIndex = 0;
    root.setAttribute('role', 'slider');
    root.setAttribute('aria-label', scale.label);
    root.setAttribute('aria-valuemin', '0');
    root.setAttribute('aria-valuemax', String(scale.stops.length - 1));
    var track = document.createElement('div');
    track.className = 'effort-track';
    track.style.background = gradient(kind);
    scale.stops.forEach(function(stop, i) {
      var tick = document.createElement('span');
      tick.className = 'effort-tick';
      tick.textContent = scale.ticks ? scale.ticks[i] : stop;
      tick.style.left = 'calc(var(--effort-pad) + (100% - 2 * var(--effort-pad)) * ' + (i / (scale.stops.length - 1)) + ')';
      track.appendChild(tick);
    });
    var thumb = document.createElement('span');
    thumb.className = 'effort-thumb';
    thumb.setAttribute('aria-hidden', 'true');
    var thumbLabel = document.createElement('span');
    thumb.appendChild(thumbLabel);
    root.append(track, thumb);

    var current = index;
    function place(i, animate) {
      var stop = scale.stops[i], c = colors(kind, stop);
      var pct = i / (scale.stops.length - 1) * 100;
      thumb.classList.toggle('is-dragging', !animate);
      thumb.style.left = 'calc(var(--effort-pad) + (100% - 2 * var(--effort-pad)) * ' + (pct / 100) + ')';
      thumb.style.setProperty('--effort-solid', c.solid);
      thumb.style.setProperty('--effort-on', c.on);
      thumbLabel.textContent = scale.ticks ? scale.ticks[i] : stop;
      Array.prototype.forEach.call(track.children, function(tick, t) { tick.classList.toggle('is-current', t === i); });
      var info = describe(kind, stop);
      root.setAttribute('aria-valuenow', String(i));
      root.setAttribute('aria-valuetext', scale.label + ' ' + display(kind, stop) + ', ' + info.title);
    }
    function set(i, fromUser, animate) {
      i = clamp(i, 0, scale.stops.length - 1);
      var changed = i !== current;
      current = i;
      place(i, animate);
      if (changed && fromUser) buzz();
      if (onChange) onChange(scale.stops[i], changed, fromUser);
    }
    function indexAt(clientX) {
      var rect = track.getBoundingClientRect();
      var pad = parseFloat(getComputedStyle(root).getPropertyValue('--effort-pad')) || 0;
      var t = (clientX - rect.left - pad) / Math.max(1, rect.width - 2 * pad);
      return Math.round(clamp(t, 0, 1) * (scale.stops.length - 1));
    }
    var dragging = false;
    root.addEventListener('pointerdown', function(event) {
      dragging = true;
      root.setPointerCapture(event.pointerId);
      set(indexAt(event.clientX), true, true);
    });
    root.addEventListener('pointermove', function(event) {
      if (!dragging) return;
      set(indexAt(event.clientX), true, false);
    });
    function release() { if (!dragging) return; dragging = false; place(current, true); }
    root.addEventListener('pointerup', release);
    root.addEventListener('pointercancel', release);
    // El anillo de foco solo aparece si se usa el teclado.
    root.addEventListener('pointerdown', function() { root.classList.remove('is-kbd'); });
    root.addEventListener('keydown', function(event) {
      root.classList.add('is-kbd');
      var step = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1}[event.key];
      if (step) { event.preventDefault(); set(current === null ? 0 : current + step, true, true); }
      else if (event.key === 'Home') { event.preventDefault(); set(0, true, true); }
      else if (event.key === 'End') { event.preventDefault(); set(scale.stops.length - 1, true, true); }
    });
    if (current === null) {
      current = null;
      thumb.classList.add('is-empty');
      root.setAttribute('aria-valuetext', 'Sin registrar');
    } else place(current, true);
    root._set = function(i) { thumb.classList.remove('is-empty'); set(i, false, true); };
    root._value = function() { return current === null ? '' : scale.stops[current]; };
    root.addEventListener('pointerdown', function() { thumb.classList.remove('is-empty'); }, true);
    root.addEventListener('keydown', function() { thumb.classList.remove('is-empty'); }, true);
    return root;
  }

  /* ── Lectura grande: número, nombre y descripción ── */
  function buildReadout(kind) {
    var box = document.createElement('div');
    box.className = 'effort-readout';
    box.innerHTML = '<span class="effort-scale"></span><strong class="effort-number">—</strong>' +
      '<p class="effort-title"></p><p class="effort-detail"></p>';
    box.querySelector('.effort-scale').textContent = scaleOf(kind).label;
    var number = box.querySelector('.effort-number');
    box._show = function(value, bump) {
      var info = describe(kind, value), c = colors(kind, value);
      var scale = scaleOf(kind), at = scale.stops.indexOf(String(value));
      number.textContent = value === '' || value == null ? '—' : at >= 0 && scale.ticks ? scale.ticks[at] : String(value);
      paint(box, kind, value);
      box.querySelector('.effort-title').textContent = info.title;
      box.querySelector('.effort-detail').textContent = info.detail + (info.equivalent ? ' Equivale a ' + info.equivalent + '.' : '');
      if (bump && motionOk()) {
        number.animate([{transform: 'scale(.86)', opacity: .5}, {transform: 'scale(1.06)'}, {transform: 'none', opacity: 1}],
          {duration: 260, easing: 'cubic-bezier(.34,1.56,.64,1)'});
      }
    };
    return box;
  }

  /* ── Hoja inferior para elegir el esfuerzo de una serie ── */
  var sheet = null;
  function ensureSheet() {
    if (sheet) return sheet;
    sheet = document.createElement('dialog');
    sheet.className = 'effort-sheet';
    sheet.setAttribute('aria-labelledby', 'effortSheetTitle');
    sheet.innerHTML =
      '<div class="effort-sheet-body">' +
        '<span class="effort-grab" aria-hidden="true"></span>' +
        '<header class="effort-sheet-head"><div><h2 id="effortSheetTitle"></h2><p class="effort-sheet-context"></p></div>' +
          '<button type="button" class="effort-help" aria-expanded="false" aria-controls="effortHelpText">¿Qué es?</button></header>' +
        '<p class="effort-help-text" id="effortHelpText" hidden></p>' +
        '<div class="effort-sheet-readout"></div>' +
        '<div class="effort-sheet-slider"></div>' +
        '<p class="effort-hint">Desliza o toca un número.</p>' +
        '<div class="effort-sheet-actions"><button type="button" class="effort-clear">Quitar</button>' +
          '<button type="button" class="effort-save"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg><span>Guardar</span></button></div>' +
      '</div>';
    document.body.appendChild(sheet);
    sheet.addEventListener('click', function(event) { if (event.target === sheet) closeSheet(); });
    sheet.addEventListener('cancel', function(event) { event.preventDefault(); closeSheet(); });
    var help = sheet.querySelector('.effort-help');
    help.addEventListener('click', function() {
      var text = sheet.querySelector('.effort-help-text');
      text.hidden = !text.hidden;
      help.setAttribute('aria-expanded', String(!text.hidden));
    });
    // Arrastrar la hoja hacia abajo la cierra.
    var body = sheet.querySelector('.effort-sheet-body'), startY = null, lastY = 0;
    sheet.querySelector('.effort-grab').parentNode.addEventListener('touchstart', function(event) {
      if (event.target.closest('.effort-slider, button')) return;
      startY = event.touches[0].clientY; lastY = startY;
    }, {passive: true});
    sheet.addEventListener('touchmove', function(event) {
      if (startY === null) return;
      lastY = event.touches[0].clientY;
      var dy = Math.max(0, lastY - startY);
      body.style.transition = 'none';
      body.style.transform = 'translateY(' + dy + 'px)';
    }, {passive: true});
    sheet.addEventListener('touchend', function() {
      if (startY === null) return;
      var dy = lastY - startY; startY = null;
      body.style.transition = '';
      body.style.transform = '';
      if (dy > 90) closeSheet();
    }, {passive: true});
    return sheet;
  }

  var active = null;
  function pick(options) {
    var dialog = ensureSheet();
    var kind = kindOf(options.kind), scale = scaleOf(kind);
    var hasValue = !(options.value === '' || options.value == null);
    // Sin valor todavía: parte en el objetivo de la serie, si lo hay.
    var start = nearest(kind, hasValue ? options.value : options.suggest);
    dialog.querySelector('#effortSheetTitle').textContent = options.title || scale.title || ('¿Qué tan dura fue? · ' + scale.label);
    dialog.querySelector('.effort-sheet-context').textContent = options.context || '';
    dialog.querySelector('.effort-help-text').textContent = scale.help ? scale.help : kind === 'rir'
      ? 'RIR son las repeticiones que te quedaban en reserva con buena técnica. 0 significa que hiciste la última repetición limpia posible.'
      : 'RPE es qué tan dura fue la serie, de 6 (liviana) a 10 (no podías hacer otra repetición). RPE 8 equivale a dejar 2 repeticiones en reserva.';
    dialog.querySelector('.effort-help-text').hidden = true;
    dialog.querySelector('.effort-help').setAttribute('aria-expanded', 'false');
    var readout = buildReadout(kind);
    dialog.querySelector('.effort-sheet-readout').replaceChildren(readout);
    var save = dialog.querySelector('.effort-save');
    var slider = buildSlider(kind, start, function(value, changed) {
      readout._show(value, changed);
      paintSave(value);
    });
    function paintSave(value) {
      var c = colors(kind, value);
      save.disabled = !c;
      save.style.setProperty('--effort-solid', c ? c.solid : '');
      save.style.setProperty('--effort-on', c ? c.on : '');
      save.querySelector('span').textContent = !c ? 'Elige un valor'
        : 'Guardar ' + (scale.unit ? display(kind, value) : scale.label + ' ' + value);
    }
    dialog.querySelector('.effort-sheet-slider').replaceChildren(slider);
    readout._show(start === null ? '' : scale.stops[start], false);
    paintSave(start === null ? '' : scale.stops[start]);
    var clear = dialog.querySelector('.effort-clear');
    clear.hidden = !hasValue;
    dialog.querySelector('.effort-hint').textContent = !hasValue && start !== null
      ? 'Empieza en tu objetivo. Desliza si te costó más o menos.'
      : 'Desliza o toca un número.';
    clear.onclick = function() { finish(''); };
    save.onclick = function() { finish(slider._value()); };
    active = {options: options, opener: options.opener || document.activeElement};
    if (!dialog.open) dialog.showModal();
    slider.focus({preventScroll: true});
    if (motionOk()) {
      dialog.querySelector('.effort-sheet-body').animate([{transform: 'translateY(100%)'}, {transform: 'none'}],
        {duration: 380, easing: 'cubic-bezier(.22,1,.36,1)'});
      try { dialog.animate([{opacity: 0}, {opacity: 1}], {duration: 300, pseudoElement: '::backdrop'}); } catch (e) {}
    }
    function finish(value) {
      var done = active;
      closeSheet();
      if (done && done.options.onPick) done.options.onPick(value);
    }
  }
  function closeSheet() {
    if (!sheet || !sheet.open) return;
    var opener = active && active.opener;
    active = null;
    function shut() { sheet.close(); if (opener && opener.isConnected) opener.focus({preventScroll: true}); }
    if (!motionOk()) { shut(); return; }
    var body = sheet.querySelector('.effort-sheet-body');
    var from = getComputedStyle(body).transform;
    var slide = body.animate([{transform: from === 'none' ? 'none' : from}, {transform: 'translateY(100%)'}],
      {duration: 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards'});
    try { sheet.animate([{opacity: 1}, {opacity: 0}], {duration: 220, fill: 'forwards', pseudoElement: '::backdrop'}); } catch (e) {}
    slide.onfinish = function() { shut(); sheet.getAnimations({subtree: true}).forEach(function(a) { a.cancel(); }); };
  }

  /* ── Deslizador dentro de una página (Sobre RIR): muestra la equivalencia en vivo ── */
  function slider(container, options) {
    if (!container) return null;
    var kind = options && options.kind === 'rpe' ? 'rpe' : 'rir';
    var readout = buildReadout(kind);
    var start = nearest(kind, options && options.value != null ? options.value : (kind === 'rir' ? '2' : '8'));
    var control = buildSlider(kind, start, function(value, changed) {
      readout._show(value, changed);
      if (options && options.onChange) options.onChange(value);
    });
    container.classList.add('effort-inline');
    container.replaceChildren(readout, control);
    readout._show(scaleOf(kind).stops[start], false);
    if (options && options.onChange) options.onChange(scaleOf(kind).stops[start]);
    return {set: function(value) { var i = nearest(kind, value); if (i !== null) control._set(i); }};
  }

  window.SLABEffort = {pick: pick, slider: slider, paint: paint, colors: colors, describe: describe, gradient: gradient, nearest: nearest, display: display};
})();
