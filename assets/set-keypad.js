/* ══════════════════════════════════════
   Teclado propio para anotar kg y reps en el celular
   - SLABKeypad.attach(input, options): con el dedo, la casilla abre este teclado en vez
     del del teléfono. Con mouse y teclado físico se sigue escribiendo como siempre.
     options.decimal  true en kg (coma y ±2,5); false en reps (±1)
     options.hint()   { title, detail } para la franja de arriba
     options.effortLabel()  'RPE' o 'RIR';  options.effort()  abre la escala de esa serie
   - Lo tecleado pasa por los eventos input/change de la casilla: se limpia, se ordena y
     se guarda igual que al escribir.
   - La primera tecla reemplaza lo anotado; −/+ parten de lo anotado o de lo que se ve en gris.
══════════════════════════════════════ */
(function () {
  'use strict';

  var STEP_KG = 2.5, STEP_REPS = 1;

  function amount(text) {
    var n = Number(String(text || '').replace(',', '.'));
    return isFinite(n) ? n : 0;
  }
  function format(n) { return String(Math.round(n * 100) / 100).replace('.', ','); }

  // Lo que queda en la casilla tras una tecla. fresh: recién abierta, la tecla reemplaza.
  function press(value, key, decimal, fresh) {
    var text = fresh ? '' : String(value || '');
    if (key === 'back') return text.slice(0, -1);
    if (key === ',') {
      if (!decimal || /[.,]/.test(text)) return text;
      return (text || '0') + ',';
    }
    if (!/^\d$/.test(key)) return text;
    return text === '0' ? key : text + key;
  }
  // −/+ desde lo anotado o, con la casilla vacía, desde la sugerencia en gris.
  function step(value, hint, delta) {
    var base = String(value || '').trim() ? amount(value) : (/\d/.test(hint || '') ? amount(hint) : 0);
    return format(Math.max(0, base + delta));
  }

  var touch = window.matchMedia ? window.matchMedia('(hover: none) and (pointer: coarse)') : null;
  var pad = null, active = null, fresh = false, startValue = '', lastPointer = 0;

  var ICON_HIDE = '<svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="4.5" width="23" height="14" rx="2.5"/><path d="M8 9h.01M12 9h.01M16 9h.01M20 9h.01M24 9h.01M8 13.5h.01M24 13.5h.01M11.5 13.5h7M11 23l4 3 4-3"/></svg>';
  var ICON_BACK = '<svg width="34" height="28" viewBox="0 0 34 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 4h18a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H11l-8-10z"/><path d="m15 9 10 10M25 9 15 19"/></svg>';
  var ICON_INFO = '<svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="14" cy="14" r="11"/><path d="M14 12.5v7M14 8.5h.01"/></svg>';

  function digit(n) { return '<button type="button" data-key="' + n + '">' + n + '</button>'; }

  function build() {
    if (pad) return pad;
    pad = document.createElement('div');
    pad.className = 'set-keypad';
    pad.hidden = true;
    pad.setAttribute('role', 'group');
    pad.setAttribute('aria-label', 'Teclado para anotar la serie');
    pad.innerHTML =
      '<div class="kp-hint">' +
        '<p class="kp-hint-copy"><strong class="kp-hint-title"></strong><span class="kp-hint-detail"></span></p>' +
        '<button type="button" class="kp-info" aria-label="Cómo funciona el teclado" aria-expanded="false">' + ICON_INFO + '</button>' +
      '</div>' +
      '<p class="kp-help" hidden>La primera tecla reemplaza lo anotado. − y + parten de lo que ves en gris. ' +
        'Al terminar la serie, toca ✓.</p>' +
      '<span class="sr-only kp-live" aria-live="polite"></span>' +
      '<div class="kp-keys">' +
        digit(1) + digit(2) + digit(3) +
        '<button type="button" class="kp-side" data-key="hide" aria-label="Ocultar teclado">' + ICON_HIDE + '</button>' +
        digit(4) + digit(5) + digit(6) +
        '<button type="button" class="kp-side kp-effort" data-key="effort">RPE</button>' +
        digit(7) + digit(8) + digit(9) +
        '<div class="kp-side kp-steps"><button type="button" data-key="minus"></button><button type="button" data-key="plus"></button></div>' +
        '<button type="button" class="kp-comma" data-key="," aria-label="Coma decimal">,</button>' + digit(0) +
        '<button type="button" data-key="back" aria-label="Borrar">' + ICON_BACK + '</button>' +
        '<button type="button" class="kp-side kp-next" data-key="next"></button>' +
      '</div>';
    document.body.appendChild(pad);
    pad.addEventListener('click', function (event) {
      var info = event.target.closest('.kp-info');
      if (info) {
        var help = pad.querySelector('.kp-help');
        help.hidden = !help.hidden;
        info.setAttribute('aria-expanded', String(!help.hidden));
        measure();
        reveal();
        return;
      }
      var button = event.target.closest('button[data-key]');
      if (button && !button.disabled) key(button.dataset.key);
    });
    return pad;
  }

  function fields(input) {
    var scope = input.closest('.lg-sets') || document;
    return Array.prototype.filter.call(scope.querySelectorAll('input[data-keypad]'), function (el) {
      return el.getClientRects().length > 0;
    });
  }

  function paint() {
    var options = active._keypad || {};
    var decimal = !!options.decimal;
    var hint = options.hint ? options.hint() : {};
    pad.querySelector('.kp-hint-title').textContent = hint.title || '';
    pad.querySelector('.kp-hint-detail').textContent = hint.detail || '';
    pad.querySelector('.kp-comma').disabled = !decimal;
    var size = decimal ? '2,5' : '1';
    var minus = pad.querySelector('[data-key="minus"]'), plus = pad.querySelector('[data-key="plus"]');
    minus.textContent = '−' + size; plus.textContent = '+' + size;
    minus.setAttribute('aria-label', 'Restar ' + size + (decimal ? ' kg' : ' repetición'));
    plus.setAttribute('aria-label', 'Sumar ' + size + (decimal ? ' kg' : ' repetición'));
    var effort = pad.querySelector('.kp-effort');
    effort.textContent = options.effortLabel ? options.effortLabel() : 'RPE';
    effort.hidden = !options.effort;
    var list = fields(active);
    var last = list.indexOf(active) === list.length - 1;
    var next = pad.querySelector('.kp-next');
    next.textContent = last ? 'Listo' : 'Siguiente';
    next.setAttribute('aria-label', last ? 'Listo, cerrar teclado' : 'Siguiente casilla');
  }

  function measure() {
    if (pad && !pad.hidden) document.body.style.setProperty('--kp-h', pad.offsetHeight + 'px');
  }

  // La serie que se anota queda a la vista: sobre el teclado y bajo la barra de descanso.
  function reveal() {
    if (!active) return;
    var row = active.closest('.lg-set') || active;
    requestAnimationFrame(function () {
      if (!active || pad.hidden) return;
      var box = row.getBoundingClientRect();
      var floor = pad.getBoundingClientRect().top - 12;
      var bar = document.getElementById('restBar');
      var barBox = bar && bar.getClientRects().length ? bar.getBoundingClientRect() : null;
      var ceiling = barBox && barBox.bottom > 0 ? barBox.bottom + 8 : 72;
      var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      var by = 0;
      if (box.bottom > floor) by = box.bottom - floor;
      else if (box.top < ceiling) by = box.top - ceiling;
      if (by) window.scrollBy({ top: by, behavior: smooth ? 'smooth' : 'auto' });
    });
  }

  function announce() {
    var live = pad.querySelector('.kp-live');
    live.textContent = active.value ? active.value : 'vacío';
  }

  // Al salir de una casilla: se ordena el valor y se avisa de un posible error de tipeo.
  function commit() {
    if (!active) return;
    var input = active;
    active = null;
    input.classList.remove('kp-active', 'kp-fresh');
    if (input.isConnected && input.value !== startValue) input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function open(input) {
    if (!input || !input.isConnected) return;
    build();
    if (active === input && !pad.hidden) { reveal(); return; }
    commit();
    active = input;
    fresh = true;
    startValue = input.value;
    input.classList.add('kp-active', 'kp-fresh');
    paint();
    if (pad.hidden) {
      pad.hidden = false;
      document.body.classList.add('kp-open');
      measure();
      if (typeof SLABMotion !== 'undefined' && SLABMotion.allowed()) {
        pad.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
    reveal();
  }

  function close() {
    commit();
    if (!pad || pad.hidden) return;
    pad.hidden = true;
    document.body.classList.remove('kp-open');
  }

  function write(value) {
    if (value === active.value) return;
    active.value = value;
    active.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function key(name) {
    if (!active || !active.isConnected) { close(); return; }
    var options = active._keypad || {};
    if (name === 'hide') { close(); return; }
    if (name === 'next') {
      var list = fields(active);
      var target = list[list.indexOf(active) + 1];
      if (target) open(target); else close();
      return;
    }
    if (name === 'effort') {
      var go = options.effort;
      close();
      if (go) go();
      return;
    }
    if (name === 'minus' || name === 'plus') {
      var size = options.decimal ? STEP_KG : STEP_REPS;
      write(step(active.value, active.placeholder, name === 'minus' ? -size : size));
    } else {
      write(press(active.value, name, !!options.decimal, fresh));
    }
    fresh = false;
    active.classList.remove('kp-fresh');
    announce();
  }

  function attach(input, options) {
    if (!touch || !touch.matches) return false;
    input._keypad = options || {};
    input.readOnly = true;
    input.setAttribute('inputmode', 'none');
    input.dataset.keypad = input._keypad.decimal ? 'kg' : 'reps';
    input.addEventListener('click', function () { open(input); });
    // Con el dedo se abre al tocar; el foco que llega con teclado o lector de pantalla también lo abre.
    input.addEventListener('focus', function () {
      if (Date.now() - lastPointer > 600) open(input);
    });
    return true;
  }

  // Tocar fuera cierra el teclado: primero se guarda la casilla y después actúa lo tocado,
  // sin que la página se mueva bajo el dedo; al final se esconde.
  function outside(target) {
    if (!pad || pad.hidden || !target || !target.closest) return false;
    return !pad.contains(target) && !target.closest('input[data-keypad]') && !target.closest('#restBar');
  }
  document.addEventListener('pointerdown', function () { lastPointer = Date.now(); }, true);
  document.addEventListener('click', function (event) { if (outside(event.target)) commit(); }, true);
  document.addEventListener('click', function (event) { if (outside(event.target)) close(); });
  document.addEventListener('keydown', function (event) {
    if (!active || pad.hidden) return;
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.target !== active && !pad.contains(event.target)) return;
    var name = /^\d$/.test(event.key) ? event.key
      : event.key === ',' || event.key === '.' ? ','
      : event.key === 'Backspace' ? 'back'
      : event.key === 'Enter' ? 'next' : '';
    if (!name) return;
    event.preventDefault();
    key(name);
  });
  window.addEventListener('resize', measure);
  // Si la vista cambia y la casilla desaparece, el teclado no queda colgando.
  document.addEventListener('visibilitychange', function () { if (document.hidden) close(); });

  window.SLABKeypad = { attach: attach, close: close, press: press, step: step, isOpen: function () { return !!(pad && !pad.hidden); } };
})();
