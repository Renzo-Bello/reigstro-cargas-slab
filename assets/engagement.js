/* Adherencia en la app del cliente:
   - Mensaje del día en Inicio (lo calcula el servidor: qué toca hoy, retomar o descansar).
   - Recordatorio diario en el teléfono (Web Push), a la hora que elija el cliente.
   - Cardio propio al terminar la sesión (si el entrenador no le pautó cardio ese día).
   - Esfuerzo de la sesión y horas de sueño con el mismo deslizador de colores del RPE. */
(function() {
  'use strict';

  var REMINDER_KEY = 'slab-reminders';
  var HOURS = [6, 7, 8, 9, 10, 12, 14, 17, 18, 19, 20, 21];
  var DEFAULT_HOUR = 9;
  var pilot = window.StrengthLabPilot;
  var app = {get: function() { return null; }, set: function() { return Promise.resolve(false); }, toast: function() {}};

  function node(tag, className, text) {
    var item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  }
  function viewing() { return document.documentElement.classList.contains('pilot-viewing'); }

  /* ── Esfuerzo de la sesión y sueño: botón con el valor y su color, abre el deslizador ── */
  function valueText(kind, value) {
    if (kind === 'sleep') {
      // Registros anteriores en rangos («7-8»).
      if (/^\d+-\d+$/.test(String(value))) return String(value).replace('-', '–') + ' h';
      return window.SLABEffort ? SLABEffort.display('sleep', value) : value + ' h';
    }
    return 'RPE ' + value;
  }
  function pickButton(options) {
    var button = node('button', 'session-pick' + (options.className ? ' ' + options.className : ''));
    button.type = 'button';
    var current = options.value || '';
    function paint() {
      var has = current !== '';
      var info = has && window.SLABEffort ? SLABEffort.describe(options.kind, current) : null;
      button.replaceChildren(node('span', 'session-pick-value', has ? valueText(options.kind, current) : 'Elegir'));
      if (info) button.appendChild(node('small', 'session-pick-detail', info.title));
      if (window.SLABEffort) SLABEffort.paint(button, options.kind, has ? current : '');
      button.setAttribute('aria-label', options.label + ': ' + (has ? valueText(options.kind, current) + (info ? ', ' + info.title : '') : 'sin registrar'));
    }
    button.addEventListener('click', function() {
      if (!window.SLABEffort) return;
      SLABEffort.pick({
        kind: options.kind, value: current, opener: button, context: options.context || '',
        onPick: function(value) { current = value; paint(); if (options.onPick) options.onPick(value); },
      });
    });
    paint();
    return button;
  }

  /* ── Cardio propio ── */
  var CARDIO_TYPES = ['Caminata', 'Trote', 'Bicicleta', 'Elíptica', 'Escaladora', 'Remo', 'Cuerda', 'Natación', 'Otro'];
  var CARDIO_MINUTES = ['10', '15', '20', '30', '45', '60'];
  var INTENSITIES = ['Suave', 'Moderado', 'Intenso'];
  // Cardio que pautó el entrenador como ejercicio del día (la regla está en assets/cardio.js).
  function coachCardio(exercises) {
    return (exercises || []).some(function(ex) {
      return Boolean(ex && ex.assigned && window.SLABCardio && SLABCardio.is(ex.nombre, ex.coachTipo));
    });
  }
  function cardioText(item) {
    var parts = [item.tipo];
    if (item.minutos) parts.push(item.minutos + ' min');
    if (item.km) parts.push(String(item.km).replace('.', ',') + ' km');
    if (item.intensidad) parts.push(item.intensidad.toLowerCase());
    return parts.join(' · ');
  }

  var cardioSheet = null, cardioDone = null;
  function chipGroup(name, values) {
    var group = node('div', 'cardio-chips');
    group.setAttribute('role', 'group');
    group.dataset.group = name;
    values.forEach(function(value) {
      var chip = node('button', 'cardio-chip', value + (name === 'minutos' ? ' min' : ''));
      chip.type = 'button';
      chip.dataset.value = value;
      chip.setAttribute('aria-pressed', 'false');
      group.appendChild(chip);
    });
    return group;
  }
  function buildCardioSheet() {
    var dialog = node('dialog', 'effort-sheet cardio-sheet');
    dialog.setAttribute('aria-labelledby', 'cardioSheetTitle');
    var body = node('div', 'effort-sheet-body cardio-body');
    body.appendChild(node('span', 'effort-grab'));
    var head = node('header', 'effort-sheet-head');
    var titles = node('div');
    var title = node('h2', '', 'Añadir cardio'); title.id = 'cardioSheetTitle';
    titles.append(title, node('p', 'effort-sheet-context', 'Lo que hiciste además de la rutina. Renzo lo verá en tu registro.'));
    var close = node('button', 'effort-help cardio-close', 'Cancelar'); close.type = 'button';
    head.append(titles, close);

    function field(label, optional) {
      var box = node('div', 'cardio-field');
      var legend = node('p', 'cardio-label', label);
      if (optional) legend.appendChild(node('span', '', ' · opcional'));
      box.appendChild(legend);
      return box;
    }
    var typeField = field('Actividad');
    var types = chipGroup('tipo', CARDIO_TYPES);
    var other = node('input', 'cardio-input cardio-other');
    other.type = 'text'; other.maxLength = 40; other.placeholder = '¿Qué hiciste? Ej.: Fútbol'; other.hidden = true;
    other.setAttribute('aria-label', 'Otra actividad');
    typeField.append(types, other);

    var minutesField = field('Minutos');
    var minutes = chipGroup('minutos', CARDIO_MINUTES);
    var custom = node('input', 'cardio-input cardio-minutes');
    custom.type = 'text'; custom.inputMode = 'numeric'; custom.maxLength = 3; custom.placeholder = 'Otro'; custom.setAttribute('aria-label', 'Otros minutos');
    minutes.appendChild(custom);
    minutesField.appendChild(minutes);

    var intensityField = field('Intensidad', true);
    var intensity = chipGroup('intensidad', INTENSITIES);
    intensityField.appendChild(intensity);

    var kmField = field('Distancia en km', true);
    var km = node('input', 'cardio-input cardio-km');
    km.type = 'text'; km.inputMode = 'decimal'; km.maxLength = 6; km.placeholder = 'Ej.: 3,5'; km.setAttribute('aria-label', 'Distancia en kilómetros');
    kmField.appendChild(km);

    var actions = node('div', 'effort-sheet-actions');
    var save = node('button', 'effort-save cardio-save');
    save.type = 'button';
    save.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg><span>Guardar cardio</span>';
    actions.appendChild(save);
    body.append(head, typeField, minutesField, intensityField, kmField, actions);
    dialog.appendChild(body);
    document.body.appendChild(dialog);

    var picked = {};
    function press(group, value) {
      Array.prototype.forEach.call(group.querySelectorAll('.cardio-chip'), function(chip) {
        chip.setAttribute('aria-pressed', String(chip.dataset.value === value));
      });
    }
    function minutesValue() {
      var typed = custom.value.replace(/\D/g, '');
      return typed ? Number(typed) : Number(picked.minutos || 0);
    }
    function typeValue() {
      return picked.tipo === 'Otro' ? other.value.replace(/\s+/g, ' ').trim() : (picked.tipo || '');
    }
    function update() {
      var ready = typeValue().length >= 2 && minutesValue() >= 1 && minutesValue() <= 600;
      save.disabled = !ready;
      save.querySelector('span').textContent = ready ? 'Guardar · ' + minutesValue() + ' min' : 'Elige actividad y minutos';
    }
    [types, minutes, intensity].forEach(function(group) {
      group.addEventListener('click', function(event) {
        var chip = event.target.closest('.cardio-chip');
        if (!chip) return;
        var name = group.dataset.group;
        // Intensidad: tocar de nuevo la quita (es opcional).
        picked[name] = name === 'intensidad' && picked[name] === chip.dataset.value ? '' : chip.dataset.value;
        press(group, picked[name]);
        if (name === 'minutos') custom.value = '';
        if (name === 'tipo') { other.hidden = picked.tipo !== 'Otro'; if (!other.hidden) other.focus(); }
        update();
      });
    });
    custom.addEventListener('input', function() {
      custom.value = custom.value.replace(/\D/g, '').slice(0, 3);
      if (custom.value) { picked.minutos = ''; press(minutes, ''); }
      update();
    });
    other.addEventListener('input', update);
    km.addEventListener('input', function() { km.value = km.value.replace(/[^\d.,]/g, '').slice(0, 6); });
    function shut() { if (dialog.open) dialog.close(); }
    close.addEventListener('click', shut);
    dialog.addEventListener('click', function(event) { if (event.target === dialog) shut(); });
    save.addEventListener('click', function() {
      if (save.disabled) return;
      var item = {tipo: typeValue(), minutos: minutesValue()};
      var distance = parseFloat(km.value.replace(',', '.'));
      if (isFinite(distance) && distance > 0 && distance < 1000) item.km = Math.round(distance * 100) / 100;
      if (picked.intensidad) item.intensidad = picked.intensidad;
      shut();
      if (cardioDone) cardioDone(item);
    });
    dialog._reset = function() {
      picked = {};
      [types, minutes, intensity].forEach(function(group) { press(group, ''); });
      custom.value = ''; other.value = ''; other.hidden = true; km.value = '';
      update();
    };
    return dialog;
  }
  function openCardio(onSave) {
    if (!cardioSheet) cardioSheet = buildCardioSheet();
    cardioDone = onSave;
    cardioSheet._reset();
    if (!cardioSheet.open) cardioSheet.showModal();
    var first = cardioSheet.querySelector('.cardio-chip');
    if (first) first.focus({preventScroll: true});
  }

  // Lista del cardio anotado con su botón para quitarlo, y «Añadir cardio».
  function cardioList(session, onChange) {
    var box = node('div', 'cardio-list');
    function render() {
      box.replaceChildren();
      (session.cardio || []).forEach(function(item, index) {
        var row = node('div', 'cardio-item');
        row.appendChild(node('span', 'cardio-item-text', cardioText(item)));
        var remove = node('button', 'cardio-remove', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', 'Quitar ' + cardioText(item));
        remove.addEventListener('click', function() {
          session.cardio.splice(index, 1);
          render();
          onChange();
        });
        row.appendChild(remove);
        box.appendChild(row);
      });
      var add = node('button', 'cardio-add', (session.cardio || []).length ? '+ Otro cardio' : '+ Añadir cardio');
      add.type = 'button';
      add.disabled = (session.cardio || []).length >= 6;
      add.addEventListener('click', function() {
        openCardio(function(item) {
          if (!Array.isArray(session.cardio)) session.cardio = [];
          session.cardio.push(item);
          render();
          onChange();
          app.toast('Cardio guardado: ' + cardioText(item), 'ok', 2600);
        });
      });
      box.appendChild(add);
    }
    render();
    return box;
  }

  // Comentario para el entrenador: se guarda mientras se escribe.
  // Con `titled`, lleva su propia etiqueta (en la hoja de sesión completada); en el balance, la fila ya la tiene.
  function commentBox(session, onChange, id, titled) {
    var wrap = node(titled ? 'label' : 'div', 'session-comment');
    var area = node('textarea');
    if (titled) {
      wrap.htmlFor = id;
      wrap.appendChild(node('span', 'session-comment-label', 'Comentario para Renzo'));
      wrap.lastChild.appendChild(node('small', '', ' · opcional'));
    } else {
      area.setAttribute('aria-label', 'Comentario para Renzo (opcional)');
    }
    area.id = id; area.rows = 3; area.maxLength = 500;
    area.placeholder = '¿Cómo te sentiste? ¿Alguna molestia o algo que deba saber?';
    area.value = session.comentario || '';
    var timer = null;
    function commit() {
      clearTimeout(timer);
      var text = area.value.replace(/\s+$/, '');
      if ((session.comentario || '') === text) return;
      session.comentario = text;
      onChange();
    }
    area.addEventListener('input', function() { clearTimeout(timer); timer = setTimeout(commit, 700); });
    area.addEventListener('blur', commit);
    area._commit = commit;
    wrap.appendChild(area);
    return wrap;
  }

  /* ── Recordatorio diario (Web Push) ── */
  var apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext === true;
  var subscribed = false, synced = false, busy = false, pushKey = null;

  function prefs() {
    var saved = null;
    try { saved = JSON.parse(app.get(REMINDER_KEY) || 'null'); } catch (e) {}
    saved = saved && typeof saved === 'object' ? saved : {};
    var hour = Number(saved.hour);
    return {on: saved.on === true, hour: HOURS.indexOf(hour) >= 0 ? hour : DEFAULT_HOUR, offer: saved.offer || ''};
  }
  function zone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }
  function savePrefs(next) {
    var value = {on: !!next.on, hour: next.hour, tz: zone() || 'America/Santiago'};
    if (next.offer) value.offer = next.offer;
    return app.set(REMINDER_KEY, JSON.stringify(value));
  }
  function keyBytes(key) {
    var raw = atob(key.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - key.length % 4) % 4));
    return Uint8Array.from(raw, function(c) { return c.charCodeAt(0); });
  }
  function registration() {
    return navigator.serviceWorker.getRegistration().then(function(found) { return found || navigator.serviceWorker.ready; });
  }
  // ¿Este teléfono está suscrito? Si lo está y el servidor no lo tiene, se vuelve a registrar.
  function checkDevice() {
    if (!supported || !pilot || !pilot.push || viewing()) return Promise.resolve();
    if (!prefs().on && !pushKey) pilot.push.key().then(function(key) { pushKey = key; }, function() {});
    if (Notification.permission !== 'granted') { subscribed = false; return Promise.resolve(renderReminders()); }
    return registration().then(function(reg) { return reg.pushManager.getSubscription(); }).then(function(subscription) {
      subscribed = !!subscription;
      if (subscription && prefs().on && !synced) {
        synced = true;
        pilot.push.save(subscription.toJSON()).catch(function() { synced = false; });
      }
      renderReminders();
    }).catch(function() { renderReminders(); });
  }
  function reminderOn() { return prefs().on && subscribed && supported && Notification.permission === 'granted'; }

  function enable(hour) {
    if (busy || !supported || !pilot || !pilot.push) return Promise.resolve(false);
    // El permiso se pide en el mismo toque, antes de cualquier espera (iPhone).
    var permission = Notification.permission === 'granted' ? Promise.resolve('granted') : Notification.requestPermission();
    busy = true;
    renderReminders();
    var keyReady = pushKey ? Promise.resolve(pushKey) : pilot.push.key();
    return Promise.resolve(permission).then(function(result) {
      if (result !== 'granted') {
        app.toast(result === 'denied'
          ? 'Las notificaciones están bloqueadas. Puedes permitirlas en los ajustes del teléfono.'
          : 'Sin permiso para notificaciones no podemos recordarte.', 'warn', 4200);
        return false;
      }
      return Promise.all([registration(), keyReady]).then(function(values) {
        var reg = values[0];
        pushKey = values[1];
        return reg.pushManager.getSubscription().then(function(existing) {
          return existing || reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: keyBytes(pushKey)});
        });
      }).then(function(subscription) {
        return pilot.push.save(subscription.toJSON());
      }).then(function() {
        subscribed = true; synced = true;
        return savePrefs({on: true, hour: hour || prefs().hour});
      }).then(function() {
        app.toast('Listo: te escribiremos cada día a las ' + (hour || prefs().hour) + ':00.', 'ok', 3200);
        return true;
      });
    }).catch(function() {
      app.toast('No pudimos activar el recordatorio. Inténtalo de nuevo.', 'warn', 3600);
      return false;
    }).then(function(result) {
      busy = false;
      renderReminders();
      renderDaily();
      return result;
    });
  }
  function disable() {
    busy = true;
    renderReminders();
    return savePrefs({on: false, hour: prefs().hour, offer: 'no'}).then(function() {
      return registration().then(function(reg) { return reg.pushManager.getSubscription(); }).then(function(subscription) {
        if (subscription) return pilot.push.forget(subscription.endpoint);
      }).catch(function() {});
    }).then(function() {
      app.toast('Apagamos el recordatorio diario.', 'ok', 2600);
    }).then(function() { busy = false; renderReminders(); renderDaily(); });
  }

  function renderReminders() {
    var row = document.getElementById('reminderRow');
    if (!row) return;
    var toggle = document.getElementById('reminderToggle');
    var hourRow = document.getElementById('reminderHourRow');
    var hourSelect = document.getElementById('reminderHour');
    var hint = document.getElementById('reminderHint');
    var on = reminderOn();
    row.hidden = !supported;
    toggle.classList.toggle('is-on', on);
    toggle.setAttribute('aria-checked', String(on));
    toggle.setAttribute('aria-disabled', String(busy));
    hourRow.hidden = !on;
    hourSelect.value = String(prefs().hour);
    var text = '';
    if (!supported) text = apple && !standalone ? 'Para recibir avisos de tu entreno, tus pasos y tu videollamada en el iPhone, instala StrengthLab y ábrela desde su ícono.' : '';
    else if (Notification.permission === 'denied') text = 'Las notificaciones están bloqueadas para StrengthLab. Puedes permitirlas en los ajustes del teléfono.';
    else if (on) text = 'Cada día: qué toca entrenar o un consejo de descanso, y tus 10.000 pasos si aún no los marcaste. También te avisamos de tu videollamada.';
    else text = 'Te recordamos tu entreno, tus 10.000 pasos y tu videollamada. Si ya lo hiciste, no te molestamos.';
    hint.textContent = text;
    hint.hidden = !text;
    document.dispatchEvent(new CustomEvent('slab:reminders'));
  }
  function bindReminders() {
    var toggle = document.getElementById('reminderToggle');
    var hourSelect = document.getElementById('reminderHour');
    if (!toggle || toggle._bound) return;
    toggle._bound = true;
    hourSelect.replaceChildren.apply(hourSelect, HOURS.map(function(hour) {
      var option = node('option', '', (hour < 10 ? '0' : '') + hour + ':00');
      option.value = String(hour);
      return option;
    }));
    toggle.addEventListener('click', function() {
      if (busy) return;
      if (reminderOn()) disable(); else enable(prefs().hour);
    });
    toggle.addEventListener('keydown', function(event) {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); toggle.click(); }
    });
    hourSelect.addEventListener('change', function() {
      var hour = Number(hourSelect.value);
      savePrefs({on: true, hour: hour}).then(function() {
        app.toast('Te escribiremos a las ' + hourSelect.options[hourSelect.selectedIndex].textContent + '.', 'ok', 2400);
      });
    });
  }

  /* ── Mensaje del día en Inicio ── */
  var daily = null, trainedNow = null;
  var ICONS = {
    training: '<path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11"/>',
    comeback: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4h4"/>',
    rest: '<path d="M20.8 13A9 9 0 0111 3.2 9 9 0 1020.8 13z"/>',
    rest_comeback: '<path d="M20.8 13A9 9 0 0111 3.2 9 9 0 1020.8 13z"/>',
    done: '<path d="M5 12.5 10 17.5 19 7"/>',
    doing: '<path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11"/>',
  };
  function currentDaily() {
    if (!daily) return null;
    var left = trainedNow ? trainedNow() : '';
    if (left) return {kind: 'doing', title: 'Vas a medio camino', body: 'Sigue con ' + left + ' justo donde quedaste.'};
    if (trainedNow && daily.kind !== 'done') {
      return {kind: 'done', title: '¡Bien hecho!', body: 'Hoy ya entrenaste. Así se construye el hábito.'};
    }
    return daily;
  }
  function renderDaily() {
    var card = document.getElementById('homeDaily');
    if (!card) return;
    var message = viewing() ? null : currentDaily();
    card.hidden = !message;
    if (!message) return;
    card.dataset.kind = message.kind;
    card.querySelector('.home-daily-icon').innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[message.kind] || ICONS.training) + '</svg>';
    document.getElementById('homeDailyKicker').textContent = message.kind === 'rest' || message.kind === 'rest_comeback' ? 'Día de descanso' : 'Mensaje de hoy';
    document.getElementById('homeDailyTitle').textContent = message.title;
    document.getElementById('homeDailyBody').textContent = message.body;
    var offer = document.getElementById('homeDailyRemind');
    var p = prefs();
    offer.hidden = !supported || reminderOn() || p.on || p.offer === 'no' || busy;
  }
  function bindDaily() {
    var yes = document.getElementById('homeDailyRemindYes');
    if (!yes || yes._bound) return;
    yes._bound = true;
    document.getElementById('homeDailyRemindYes').addEventListener('click', function() { enable(prefs().hour); });
    document.getElementById('homeDailyRemindNo').addEventListener('click', function() {
      savePrefs({on: false, hour: prefs().hour, offer: 'no'}).then(renderDaily);
      document.getElementById('homeDailyRemind').hidden = true;
    });
  }

  function init(options) {
    // Este archivo carga antes que pilot/browser.js: el puente con el servidor se toma al iniciar.
    pilot = window.StrengthLabPilot;
    app.get = options.get;
    app.set = options.set;
    app.toast = options.toast || app.toast;
    daily = pilot && pilot.daily ? pilot.daily() : null;
    bindReminders();
    bindDaily();
    renderReminders();
    renderDaily();
    checkDevice();
    document.addEventListener('visibilitychange', function() {
      if (document.visibilityState === 'visible') checkDevice();
    });
  }

  window.SLABEngage = {
    init: init,
    pickButton: pickButton,
    cardioList: cardioList,
    commentBox: commentBox,
    coachCardio: coachCardio,
    cardioText: cardioText,
    valueText: valueText,
    // Se marcó una serie hoy. `left()` dice qué sesión falta terminar; vacío si ya está completa,
    // y entonces el mensaje del día pasa a «¡Bien hecho!».
    trained: function(left) { trainedNow = left; renderDaily(); },
    refresh: renderDaily,
    reminders: {
      enable: enable, disable: disable, on: reminderOn,
      // Se ofrece una vez; en la app recién instalada del iPhone, aunque los activara en otro teléfono.
      canOffer: function() {
        var p = prefs();
        return supported && !busy && !reminderOn() && p.offer !== 'no' && Notification.permission !== 'denied' && (!p.on || (apple && standalone));
      },
    },
  };
})();
