/* Encuesta semanal: cinco preguntas rápidas (de 1 a 5, 5 es lo mejor) y un comentario
   para el coach. Se guarda por lunes de la semana en «slab-weekly-checkin». */
(function () {
  'use strict';

  var KEY = 'slab-weekly-checkin';
  var QUESTIONS = [
    { key: 'animo', title: '¿Cómo te sientes esta semana?', options: ['Muy mal', 'Mal', 'Normal', 'Bien', 'Muy bien'] },
    { key: 'energia', title: 'Energía para entrenar', options: ['Muy baja', 'Baja', 'Normal', 'Buena', 'Muy buena'] },
    { key: 'sueno', title: '¿Cómo has dormido?', options: ['Muy mal', 'Mal', 'Regular', 'Bien', 'Muy bien'] },
    { key: 'estres', title: 'Nivel de estrés', options: ['Muy alto', 'Alto', 'Normal', 'Bajo', 'Muy bajo'] },
    { key: 'molestias', title: 'Dolor o molestias', options: ['Mucho', 'Bastante', 'Algo', 'Poco', 'Nada'] },
  ];
  var FACES = ['😣', '🙁', '😐', '🙂', '😄'];

  function pad(number) { return String(number).padStart(2, '0'); }
  function isoDate(date) { return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()); }
  // Lunes de la semana, en la fecha local del cliente.
  function weekKey(now) {
    var date = new Date(now || Date.now());
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - (date.getDay() + 6) % 7);
    return isoDate(date);
  }

  function pilot() { return window.StrengthLabPilot; }
  // El entrenador viendo la app del cliente no responde por él.
  function viewing() { return document.documentElement.classList.contains('pilot-viewing'); }

  function readAll() {
    try {
      var value = pilot() && pilot().get(KEY);
      var parsed = typeof value === 'string' ? JSON.parse(value) : null;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      return {};
    }
  }
  function current() { return readAll()[weekKey()] || null; }
  function answered(entry) {
    return !!entry && QUESTIONS.every(function (question) { return Number(entry[question.key]) >= 1; });
  }
  function pending() { return !viewing() && !!pilot() && !answered(current()); }

  function save(entry) {
    var all = readAll();
    all[weekKey()] = entry;
    // Solo las últimas 26 semanas: medio año de historial basta.
    var weeks = Object.keys(all).sort().reverse();
    weeks.slice(26).forEach(function (week) { delete all[week]; });
    pilot().set(KEY, JSON.stringify(all));
  }

  function average(entry) {
    var values = QUESTIONS.map(function (question) { return Number(entry[question.key]) || 0; }).filter(Boolean);
    return values.length ? values.reduce(function (sum, value) { return sum + value; }, 0) / values.length : 0;
  }

  /* ── Tarjeta en Inicio ── */
  function render() {
    var box = document.getElementById('homeCheckin');
    if (!box) return;
    if (viewing() || !pilot()) { box.hidden = true; box.replaceChildren(); return; }
    var entry = current();
    var done = answered(entry);
    box.hidden = false;
    box.classList.toggle('is-done', done);
    var heading = document.createElement('div');
    heading.className = 'home-card-heading';
    var title = document.createElement('h2');
    title.id = 'homeCheckinTitle';
    title.textContent = 'Encuesta semanal';
    var badge = document.createElement('span');
    badge.textContent = done ? 'Respondida' : '1 minuto';
    heading.append(title, badge);
    var text = document.createElement('p');
    text.className = 'home-checkin-text';
    text.textContent = done
      ? FACES[Math.max(0, Math.round(average(entry)) - 1)] + ' Gracias. Tu coach ya la puede ver. Puedes cambiarla hasta el domingo.'
      : 'Cuéntale a tu coach cómo te sientes esta semana: ánimo, energía, sueño, estrés y molestias.';
    var button = document.createElement('button');
    button.type = 'button';
    button.className = done ? 'home-secondary' : 'home-primary';
    button.textContent = done ? 'Editar respuestas' : 'Responder encuesta';
    button.addEventListener('click', function () { open(); });
    box.setAttribute('aria-labelledby', 'homeCheckinTitle');
    box.replaceChildren(heading, text, button);
  }

  /* ── Hoja con las preguntas ── */
  var dialog;
  function open(onDone) {
    if (viewing() || !pilot()) return;
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'checkin-sheet';
      dialog.setAttribute('aria-labelledby', 'checkinSheetTitle');
      document.body.appendChild(dialog);
      dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
    }
    var entry = Object.assign({}, current() || {});
    var form = document.createElement('form');
    form.method = 'dialog';
    var head = document.createElement('div');
    head.className = 'checkin-head';
    var title = document.createElement('h2');
    title.id = 'checkinSheetTitle';
    title.textContent = 'Encuesta semanal';
    var hint = document.createElement('p');
    hint.textContent = 'Toca una opción en cada pregunta. Tu coach verá tus respuestas.';
    head.append(title, hint);
    form.appendChild(head);

    QUESTIONS.forEach(function (question) {
      var group = document.createElement('fieldset');
      group.className = 'checkin-question';
      var legend = document.createElement('legend');
      legend.textContent = question.title;
      var options = document.createElement('div');
      options.className = 'checkin-options';
      question.options.forEach(function (label, index) {
        var value = index + 1;
        var option = document.createElement('label');
        option.className = 'checkin-option';
        var input = document.createElement('input');
        input.type = 'radio';
        input.name = question.key;
        input.value = String(value);
        input.checked = Number(entry[question.key]) === value;
        input.required = true;
        var face = document.createElement('span');
        face.className = 'checkin-face';
        face.setAttribute('aria-hidden', 'true');
        face.textContent = FACES[index];
        var text = document.createElement('span');
        text.textContent = label;
        option.append(input, face, text);
        options.appendChild(option);
      });
      group.append(legend, options);
      form.appendChild(group);
    });

    var commentLabel = document.createElement('label');
    commentLabel.className = 'checkin-comment';
    commentLabel.textContent = '¿Algo que quieras contarle a tu coach? (opcional)';
    var comment = document.createElement('textarea');
    comment.name = 'comentario';
    comment.rows = 3;
    comment.maxLength = 500;
    comment.placeholder = 'Ej.: esta semana me molestó la rodilla en la sentadilla';
    comment.value = typeof entry.comentario === 'string' ? entry.comentario : '';
    commentLabel.appendChild(comment);
    form.appendChild(commentLabel);

    var status = document.createElement('p');
    status.className = 'checkin-status';
    status.setAttribute('role', 'status');
    var actions = document.createElement('div');
    actions.className = 'checkin-actions';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'checkin-cancel';
    cancel.textContent = 'Más tarde';
    cancel.addEventListener('click', function () { dialog.close(); });
    var send = document.createElement('button');
    send.type = 'submit';
    send.className = 'checkin-send';
    send.textContent = 'Enviar a mi coach';
    actions.append(cancel, send);
    form.append(status, actions);

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var missing = QUESTIONS.filter(function (question) { return !form.elements[question.key].value; });
      if (missing.length) {
        status.textContent = 'Falta responder: ' + missing.map(function (question) { return question.title.toLowerCase(); }).join(', ') + '.';
        var first = form.querySelector('input[name="' + missing[0].key + '"]');
        if (first) first.focus();
        return;
      }
      var next = { at: isoDate(new Date()) };
      QUESTIONS.forEach(function (question) { next[question.key] = Number(form.elements[question.key].value); });
      var text = comment.value.replace(/\s+/g, ' ').trim();
      if (text) next.comentario = text;
      save(next);
      dialog.close();
      render();
      if (typeof window.showToast === 'function') window.showToast('Encuesta enviada a tu coach');
      if (typeof onDone === 'function') onDone();
    });

    dialog.replaceChildren(form);
    dialog.showModal();
    var firstEmpty = QUESTIONS.find(function (question) { return !entry[question.key]; });
    var focus = form.querySelector('input[name="' + (firstEmpty || QUESTIONS[0]).key + '"]');
    if (focus) focus.focus();
  }

  window.SLABCheckin = { render: render, open: open, pending: pending, weekKey: weekKey, questions: QUESTIONS };
})();
