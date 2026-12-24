/* Inicio del cliente: instalar la app en el iPhone, cuánto falta para la videollamada y los 10.000 pasos.
   Las reglas (fechas, días marcados) están en assets/videollamada.js; los avisos, en assets/engagement.js. */
(function() {
  'use strict';
  var LATER_KEY = 'slab-install-later';
  var LATER_DAYS = 3;
  var WEEK = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  var WEEK_NAMES = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  var app = {get: function() { return null; }, set: function() { return Promise.resolve(false); }, toast: function() {}};
  var saving = false;

  var ICON = {
    call: '<rect x="3" y="6" width="12" height="12" rx="2.5"/><path d="m15 10.5 6-3.5v10l-6-3.5"/>',
    steps: '<path d="M4 16v-2.4C4 11.5 3 10.5 3 8c0-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.4c0-2.1 1-3.1 1-5.6 0-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4M4 13h4"/>',
    phone: '<rect x="6" y="2.5" width="12" height="19" rx="3"/><path d="M12 7v6m-3-3 3 3 3-3M10 18h4"/>',
    share: '<path d="M12 3v12M8 6.5 12 3l4 3.5M7 10H5.5v10.5h13V10H17"/>',
    add: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>',
    open: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12.5 11 15l4.5-6"/>',
    check: '<path d="M5 12.5 10 17.5 19 7"/>'
  };
  function svg(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[name] + '</svg>';
  }
  function node(tag, className, text) {
    var item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function button(className, text, run) {
    var item = node('button', className, text);
    item.type = 'button';
    item.addEventListener('click', run);
    return item;
  }
  function viewing() { return document.documentElement.classList.contains('pilot-viewing'); }
  function card(kind, icon, kicker, title, text) {
    var box = node('article', 'today-card');
    box.dataset.kind = kind;
    var mark = node('span', 'today-icon');
    mark.innerHTML = svg(icon);
    var body = node('div', 'today-text');
    body.append(node('p', 'today-kicker', kicker), node('h2', '', title));
    if (text) body.appendChild(node('p', 'today-body', text));
    box.append(mark, body);
    return box;
  }

  /* ── Instalar en el iPhone ── */
  var agent = navigator.userAgent;
  var apple = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var embedded = /Instagram|FBAN|FBAV|FB_IAB|TikTok|musical_ly/.test(agent);
  var device = /iPhone|iPod/.test(agent) ? 'iPhone' : 'iPad';
  function installed() {
    return navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches);
  }
  function canGuide() { return apple && !installed() && !viewing(); }
  function postponed() {
    try { return Date.now() - Number(localStorage.getItem(LATER_KEY) || 0) < LATER_DAYS * 86400000; } catch (e) { return false; }
  }
  var sheet = null;
  function openGuide() {
    if (!sheet) {
      sheet = node('dialog', 'effort-sheet install-sheet');
      sheet.setAttribute('aria-labelledby', 'installSheetTitle');
      var body = node('div', 'effort-sheet-body');
      var head = node('header', 'effort-sheet-head');
      var titles = node('div');
      var title = node('h2', '', 'Instala StrengthLab en tu ' + device);
      title.id = 'installSheetTitle';
      titles.append(title, node('p', 'effort-sheet-context', 'Son tres toques. No se descarga nada del App Store.'));
      head.append(titles, button('effort-help', 'Cerrar', function() { sheet.close(); }));
      var steps = node('ol', 'install-steps');
      [
        ['share', 'Toca Compartir', '¿No ves este ícono? Toca primero los tres puntos (···).'],
        ['add', 'Elige «Agregar a Inicio»', 'Baja un poco en la lista. También puede decir «Añadir a pantalla de inicio».'],
        ['open', 'Toca «Agregar» y ábrela desde el ícono nuevo', 'Si aparece «Abrir como app web», déjalo activado.']
      ].forEach(function(step) {
        var row = node('li');
        var icon = node('span', 'install-step-icon');
        icon.innerHTML = svg(step[0]);
        var text = node('div');
        text.append(node('strong', '', step[1]), node('small', '', step[2]));
        row.append(icon, text);
        steps.appendChild(row);
      });
      body.append(node('span', 'effort-grab'), head);
      if (embedded) body.appendChild(node('p', 'install-note is-first', 'Antes, abre esta página en Safari: desde Instagram o Facebook no se puede instalar.'));
      body.append(steps, node('p', 'install-note', 'La primera vez puede pedirte entrar: usa tu mismo correo y contraseña. Después, activa los avisos en Inicio.'));
      sheet.appendChild(body);
      sheet.addEventListener('click', function(event) { if (event.target === sheet) sheet.close(); });
      document.body.appendChild(sheet);
    }
    if (!sheet.open) sheet.showModal();
  }
  function installCard() {
    if (!canGuide() || postponed()) return null;
    var box = card('install', 'phone', 'Tu app', 'Instala StrengthLab en tu ' + device,
      'Ábrela con un toque, a pantalla completa, y recibe avisos de tu entreno, tus pasos y tu videollamada.');
    var actions = node('div', 'today-actions');
    actions.append(
      button('today-secondary', 'Más tarde', function() {
        try { localStorage.setItem(LATER_KEY, String(Date.now())); } catch (e) {}
        render();
      }),
      button('today-primary', 'Ver cómo', openGuide));
    box.appendChild(actions);
    return box;
  }

  /* ── Videollamada ── */
  function zone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || SLABCall.defaultZone; } catch (e) { return SLABCall.defaultZone; }
  }
  function callCard(now) {
    var saved = app.get(SLABCall.key);
    if (!SLABCall.read(saved).incluye) return null;
    var start = SLABCall.next(saved, now);
    if (start === null) return card('call', 'call', 'Tu videollamada', 'Tu plan incluye videollamada', 'Aún no tiene fecha: tu coach la fijará contigo.');
    var here = zone();
    var when = SLABCall.dayText(start, here);
    var box = card('call', 'call', 'Tu videollamada', SLABCall.countdown(start, now, here),
      when.charAt(0).toUpperCase() + when.slice(1) + ', a las ' + SLABCall.clock(start, here) + '.');
    if (SLABCall.daysLeft(start, now, here) <= 1) box.dataset.soon = 'true';
    return box;
  }

  /* ── 10.000 pasos ── */
  function isoDay(date) {
    return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  }
  function toggleSteps() {
    if (saving || viewing()) return;
    var today = isoDay(new Date());
    var days = SLABSteps.days(app.get(SLABSteps.key));
    var had = days.indexOf(today) >= 0;
    var next = had ? days.filter(function(day) { return day !== today; }) : days.concat(today);
    saving = true;
    Promise.resolve(app.set(SLABSteps.key, JSON.stringify({dias: SLABSteps.days({dias: next})}))).then(function(saved) {
      if (saved === false) throw new Error('not saved');
      if (!had) app.toast('¡10.000 pasos hechos!', 'ok', 2400);
    }).catch(function() {
      app.toast('No se pudo guardar. Inténtalo de nuevo.', 'warn', 3200);
    }).then(function() {
      saving = false;
      render();
      var again = document.querySelector('#homeToday .steps-toggle');
      if (again) again.focus({preventScroll: true});
    });
  }
  function stepsCard(now) {
    var date = new Date(now);
    var today = isoDay(date);
    var days = SLABSteps.days(app.get(SLABSteps.key));
    var done = days.indexOf(today) >= 0;
    var position = (date.getDay() + 6) % 7;
    var week = WEEK.map(function(_, index) {
      return isoDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() - position + index));
    });
    var count = week.filter(function(day) { return days.indexOf(day) >= 0; }).length;
    var box = card('steps', 'steps', 'Meta de hoy', done ? '10.000 pasos: ¡hechos!' : 'Camina 10.000 pasos',
      done ? 'Mañana vamos por otros 10.000.' : apple ? 'Mira cuántos llevas en la app Salud y márcalos aquí.' : 'Mira cuántos llevas en tu teléfono o reloj y márcalos aquí.');
    box.dataset.done = String(done);
    var row = node('div', 'steps-week');
    row.setAttribute('role', 'img');
    row.setAttribute('aria-label', 'Esta semana cumpliste los pasos ' + (count === 1 ? '1 día' : count + ' días') +
      (count ? ': ' + WEEK_NAMES.filter(function(_, index) { return days.indexOf(week[index]) >= 0; }).join(', ') : ''));
    WEEK.forEach(function(letter, index) {
      var dot = node('span', 'steps-day', letter);
      if (days.indexOf(week[index]) >= 0) { dot.classList.add('is-done'); dot.innerHTML = svg('check'); }
      if (index === position) dot.classList.add('is-today');
      row.appendChild(dot);
    });
    var actions = node('div', 'today-actions');
    var mark = button((done ? 'today-secondary' : 'today-primary') + ' steps-toggle', done ? 'Quitar la marca' : 'Ya los hice', toggleSteps);
    mark.disabled = viewing();
    var reminders = window.SLABEngage && SLABEngage.reminders;
    var offered = document.getElementById('homeDailyRemind');
    var daily = document.getElementById('homeDaily');
    // La invitación a activar avisos ya sale en el mensaje del día, si lo hay.
    if (!viewing() && reminders && reminders.canOffer() && !(daily && !daily.hidden && offered && !offered.hidden)) {
      actions.appendChild(button('today-secondary', 'Activar avisos', function() { reminders.enable().then(render); }));
    }
    actions.appendChild(mark);
    box.append(row, actions);
    return box;
  }

  function render() {
    var host = document.getElementById('homeToday');
    if (!host) return;
    var now = Date.now();
    host.replaceChildren.apply(host, [callCard(now), stepsCard(now)].filter(Boolean));
    host.hidden = false;
    var top = document.getElementById('homeInstall');
    var install = installCard();
    top.replaceChildren.apply(top, install ? [install] : []);
    top.hidden = !install;
    var entry = document.getElementById('drawerInstall');
    if (entry) entry.hidden = !canGuide();
  }
  // El reloj solo toca la pantalla si algo cambió, para no quitar el foco de un botón.
  var painted = '';
  function tick() {
    if (document.visibilityState !== 'visible' || saving) return;
    var now = Date.now(), start = SLABCall.next(app.get(SLABCall.key), now);
    var state = isoDay(new Date(now)) + '|' + (start === null ? '' : start + SLABCall.countdown(start, now, zone()));
    if (state === painted) return;
    painted = state;
    render();
  }

  function init(options) {
    app.get = options.get;
    app.set = options.set;
    app.toast = options.toast || app.toast;
    // El aviso flotante de instalar es para antes de entrar; aquí lo reemplaza la tarjeta.
    var nudge = document.getElementById('installNudge');
    if (nudge && canGuide()) nudge.remove();
    var entry = document.getElementById('drawerInstall');
    if (entry) entry.addEventListener('click', openGuide);
    var pilot = window.StrengthLabPilot;
    if (pilot && pilot.onRemoteChange) {
      pilot.onRemoteChange(function(keys) {
        if (keys.indexOf(SLABCall.key) >= 0 || keys.indexOf(SLABSteps.key) >= 0) render();
      });
    }
    render();
    tick();
    setInterval(tick, 20000);
    document.addEventListener('visibilitychange', tick);
    // Se activaron o apagaron los avisos del teléfono.
    document.addEventListener('slab:reminders', render);
  }
  window.SLABToday = {init: init, render: render, openGuide: openGuide};
})();
