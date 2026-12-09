/* Progreso › Resumen: la frase «En resumen», las tres cifras y «Tu camino»
   (las 12 semanas del trimestre). Los datos los arma index.html
   (progressOverviewData); aquí solo se dibujan y se animan. */
(function() {
  'use strict';

  function el(id) { return document.getElementById(id); }
  function motion() { return window.SLABMotion; }

  function number(value, decimals, signed) {
    var rounded = Math.round(value * Math.pow(10, decimals || 0)) / Math.pow(10, decimals || 0);
    if (Object.is(rounded, -0)) rounded = 0;
    var text = Math.abs(rounded).toLocaleString('es-CL', {minimumFractionDigits: decimals || 0, maximumFractionDigits: decimals || 0});
    if (rounded < 0) return '−' + text;
    return (signed && rounded > 0 ? '+' : '') + text;
  }

  function segments(host, parts) {
    host.replaceChildren.apply(host, parts.map(function(part) {
      if (!part.b) return document.createTextNode(part.t);
      var strong = document.createElement('strong');
      strong.textContent = part.t;
      return strong;
    }));
  }

  function renderStory(data, play) {
    var host = el('progressStoryText');
    var text = data.story.map(function(part) { return part.t; }).join('');
    var changed = host.dataset.text !== text;
    host.dataset.text = text;
    segments(host, data.story);
    if ((play || changed) && motion() && motion().allowed()) {
      host.parentNode.animate([{opacity: 0, transform: 'translateY(10px) scale(.985)'}, {opacity: 1, transform: 'none'}],
        {duration: 420, easing: 'cubic-bezier(.22,1,.36,1)'});
    }
  }

  function renderKpis(data, play) {
    var host = el('progressKpis');
    if (host.children.length !== data.kpis.length) host.replaceChildren();
    data.kpis.forEach(function(kpi, i) {
      var tile = host.children[i];
      if (!tile) {
        tile = document.createElement('div');
        tile.className = 'progress-kpi';
        tile.innerHTML = '<strong><span class="progress-kpi-value"></span><em></em></strong><span class="progress-kpi-label"></span>';
        host.appendChild(tile);
      }
      var valueEl = tile.querySelector('.progress-kpi-value');
      tile.querySelector('em').textContent = kpi.value === null ? '' : kpi.unit || '';
      tile.querySelector('.progress-kpi-label').textContent = kpi.label;
      tile.classList.toggle('is-down', kpi.signed && kpi.value !== null && kpi.value <= -0.05);
      tile.classList.toggle('is-up', kpi.signed && kpi.value !== null && kpi.value >= 0.05);
      var format = function(value) { return number(value, kpi.decimals, kpi.signed); };
      if (kpi.value === null) {
        valueEl.textContent = '—';
        delete valueEl.dataset.value;
        return;
      }
      var previous = valueEl.dataset.value === undefined ? null : Number(valueEl.dataset.value);
      valueEl.dataset.value = String(kpi.value);
      if (motion() && (play || (previous !== null && previous !== kpi.value))) {
        motion().countUp(valueEl, kpi.value, format, {from: play ? 0 : previous, duration: 850 + i * 120});
      } else valueEl.textContent = format(kpi.value);
    });
    if (play && motion()) motion().enter(host, {step: 70, distance: 14});
  }

  var STATE_TEXT = {done: 'completa', partial: 'a medias', missed: 'sin sesiones', empty: 'sin registros'};
  function renderPath(data, options) {
    var track = el('progressPathTrack');
    track.replaceChildren();
    for (var m = 0; m < 3; m++) {
      var group = document.createElement('div');
      group.className = 'progress-path-month' + (data.months[m].locked ? ' is-locked' : '');
      for (var w = 0; w < 4; w++) {
        var index = m * 4 + w, week = data.weeks[index];
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'progress-week-seg is-' + week.state + (week.current ? ' is-current' : '') + (w === 3 ? ' is-milestone' : '');
        button.style.setProperty('--fill', week.planned ? Math.max(week.done / week.planned, week.state === 'partial' ? .18 : 0) : 0);
        button.style.setProperty('--i', index);
        var label = 'Semana ' + (index + 1) + ': ' + (week.planned ? week.done + ' de ' + week.planned + ' sesiones' : STATE_TEXT[week.state]) +
          (week.current ? ' (semana actual)' : '') + (week.locked ? ' (mes bloqueado)' : '');
        button.setAttribute('aria-label', label);
        button.title = label;
        button.disabled = week.locked && !week.planned;
        button.addEventListener('click', (function(month, wk) {
          return function() { if (options.onWeek) options.onWeek(month, wk); };
        })(week.month, week.week));
        group.appendChild(button);
      }
      track.appendChild(group);
    }
    var currentMonth = data.current >= 0 && data.current < 12 ? Math.floor(data.current / 4) : -1;
    el('progressPathMonths').replaceChildren.apply(el('progressPathMonths'), data.months.map(function(month, i) {
      var span = document.createElement('span');
      span.textContent = month.label;
      if (i === currentMonth) span.className = 'is-current';
      else if (month.locked) span.className = 'is-locked';
      return span;
    }));
    el('progressPathWeek').textContent = data.weekLabel;
    segments(el('progressPathPhase'), data.phase);
    var milestone = el('progressMilestone');
    milestone.hidden = !data.milestone;
    if (data.milestone) {
      milestone.innerHTML = '<span class="progress-milestone-dot" aria-hidden="true"></span><div><strong></strong><p></p></div>';
      milestone.querySelector('strong').textContent = data.milestone.title;
      milestone.querySelector('p').textContent = data.milestone.detail;
    }
    if (options.play && motion() && motion().allowed()) {
      Array.prototype.forEach.call(track.querySelectorAll('.progress-week-seg'), function(seg, i) {
        seg.animate([{transform: 'scaleY(.2)', opacity: 0}, {transform: 'none', opacity: 1}],
          {duration: 420, delay: 120 + i * 35, easing: 'cubic-bezier(.34,1.56,.64,1)', fill: 'backwards'});
      });
    }
  }

  function render(data, options) {
    options = options || {};
    if (!el('progressStoryText')) return;
    renderStory(data, options.play);
    renderKpis(data, options.play);
    renderPath(data, options);
  }

  window.SLABOverview = {render: render, format: number};
})();
