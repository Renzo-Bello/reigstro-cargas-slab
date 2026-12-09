/* Movimiento de la app: entradas en cascada, números que cuentan,
   indicadores que se deslizan bajo la pestaña activa y respuesta al tocar.
   Si el teléfono pide «reducir movimiento», todo aparece directo. */
(function() {
  'use strict';

  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function allowed() { return !(reduce && reduce.matches) && typeof Element.prototype.animate === 'function'; }

  // Los hijos de un bloque entran uno tras otro (máximo 8, para que no se haga lento).
  function enter(container, options) {
    if (!container || !allowed()) return;
    var opts = options || {};
    var items = Array.prototype.filter.call(container.children, function(child) {
      return !child.hidden && child.offsetParent !== null && !/^(SCRIPT|TEMPLATE|STYLE)$/.test(child.tagName) &&
        child.getBoundingClientRect().top < window.innerHeight;  // lo de más abajo lo anima revealOnScroll
    }).slice(0, opts.max || 8);
    items.forEach(function(item, i) {
      item.animate([
        {opacity: 0, transform: 'translateY(' + (opts.distance || 12) + 'px)'},
        {opacity: 1, transform: 'none'},
      ], {duration: opts.duration || 360, delay: (opts.delay || 0) + i * (opts.step || 45), easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards'});
    });
  }

  // Número que sube desde 0 (o desde su valor anterior) hasta el nuevo.
  function countUp(el, to, format, options) {
    var opts = options || {};
    var from = typeof opts.from === 'number' ? opts.from : 0;
    if (!el) return;
    if (!allowed() || from === to) { el.textContent = format(to); return; }
    if (el._countFrame) cancelAnimationFrame(el._countFrame);
    var duration = opts.duration || 900, startTime = null;
    function frame(now) {
      if (startTime === null) startTime = now;
      var t = Math.min(1, (now - startTime) / duration);
      var eased = 1 - Math.pow(1 - t, 3);
      el.textContent = format(from + (to - from) * eased);
      if (t < 1) el._countFrame = requestAnimationFrame(frame);
      else { el.textContent = format(to); el._countFrame = null; }
    }
    el._countFrame = requestAnimationFrame(frame);
  }

  // Píldora que se desliza hasta el botón activo de una barra de pestañas.
  function moveIndicator(nav) {
    if (!nav) return;
    var indicator = nav.querySelector(':scope > .slab-indicator, :scope > .progress-tabs-indicator');
    if (!indicator) return;
    var active = nav.querySelector(':scope > .is-active, :scope > .active, :scope > [aria-selected="true"]');
    if (!active || nav.classList.contains('is-idle') || !active.offsetWidth) {
      indicator.style.opacity = '0';
      return;
    }
    var first = !indicator.dataset.ready;
    if (first) indicator.style.transition = 'none';
    indicator.style.opacity = '1';
    indicator.style.width = active.offsetWidth + 'px';
    indicator.style.height = active.offsetHeight + 'px';
    indicator.style.transform = 'translate(' + active.offsetLeft + 'px,' + active.offsetTop + 'px)';
    if (first) {
      indicator.dataset.ready = '1';
      indicator.getBoundingClientRect();
      indicator.style.transition = '';
    }
  }

  // Sigue a los botones de una barra: cuando cambia el activo, mueve la píldora.
  function trackTabs(nav) {
    if (!nav || nav._slabTracked) return;
    nav._slabTracked = true;
    if (!nav.querySelector(':scope > .slab-indicator, :scope > .progress-tabs-indicator')) {
      var indicator = document.createElement('span');
      indicator.className = 'slab-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      nav.prepend(indicator);
    }
    nav.classList.add('has-indicator');
    var queued = false;
    function update() {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function() { queued = false; moveIndicator(nav); });
    }
    new MutationObserver(update).observe(nav, {attributes: true, subtree: true, attributeFilter: ['class', 'aria-selected']});
    window.addEventListener('resize', update);
    if (window.ResizeObserver) new ResizeObserver(update).observe(nav);
    update();
  }

  // Al tocar: un leve hundimiento en botones y tarjetas, y un rebote suave al soltar.
  // Usa la propiedad «scale», así no pisa otros transform del elemento.
  var PRESSABLE = 'button, .home-primary, .drawer-item, a.drawer-help-link, [role="tab"], .week-day, .day-pill';
  var supportsScale = window.CSS && CSS.supports && CSS.supports('scale', '1');
  var pressed = [];
  function pressStart(event) {
    if (!allowed() || !supportsScale || event.button > 0) return;
    var target = event.target.closest && event.target.closest(PRESSABLE);
    if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
    var depth = target.offsetWidth > 220 ? 0.985 : target.offsetWidth > 120 ? 0.97 : 0.94;
    target._slabPress = target.animate([{scale: '1'}, {scale: String(depth)}], {duration: 110, easing: 'ease-out', fill: 'forwards'});
    target._slabDepth = depth;
    pressed.push(target);
  }
  function pressEnd() {
    pressed.splice(0).forEach(function(target) {
      var hold = target._slabPress;
      target.animate([{scale: String(target._slabDepth)}, {scale: '1'}], {duration: 320, easing: 'cubic-bezier(.34,1.56,.64,1)'});
      if (hold) hold.cancel();
      target._slabPress = null;
    });
  }
  document.addEventListener('pointerdown', pressStart, {passive: true});
  ['pointerup', 'pointercancel', 'dragstart', 'scroll'].forEach(function(name) {
    document.addEventListener(name, pressEnd, {passive: true, capture: name === 'scroll'});
  });

  // Lo que está más abajo de la pantalla aparece suavemente al llegar a ello.
  var observer = 'IntersectionObserver' in window ? new IntersectionObserver(function(entries) {
    entries.forEach(function(entry) {
      if (!entry.isIntersecting) return;
      var item = entry.target;
      observer.unobserve(item);
      item.classList.add('slab-in');
      item.classList.remove('slab-pending');
      setTimeout(function() { item.classList.remove('slab-in'); }, 700);
    });
  }, {rootMargin: '0px 0px -6% 0px', threshold: 0.01}) : null;
  function revealOnScroll(root) {
    if (!root || !observer || !allowed()) return;
    var limit = window.innerHeight;
    var items = root.querySelectorAll(':scope > *, :scope > [data-progress-panel]:not([hidden]) > *');
    Array.prototype.forEach.call(items, function(item) {
      if (item.hidden || item.hasAttribute('data-progress-panel') || /^(SCRIPT|STYLE|TEMPLATE|DIALOG)$/.test(item.tagName)) return;
      if (item.offsetParent === null || item.getBoundingClientRect().top < limit) return;
      item.classList.add('slab-pending');
      observer.observe(item);
    });
  }

  function init() {
    trackTabs(document.querySelector('nav.tabs'));
    trackTabs(document.querySelector('.progress-section-nav'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.SLABMotion = {allowed: allowed, enter: enter, countUp: countUp, moveIndicator: moveIndicator, trackTabs: trackTabs, revealOnScroll: revealOnScroll};
})();
