/* StrengthLab startup, install and session continuity */
(function () {
  'use strict';
  if ('ontouchstart' in window) {
    // Safari can also deliver a pinch through its gesture events.
    function preventTouchZoom(event) {
      event.preventDefault();
    }
    document.addEventListener('gesturestart', preventTouchZoom, { passive: false });
    document.addEventListener('gesturechange', preventTouchZoom, { passive: false });
  }

  var splash = document.getElementById('slabSplash');
  var start = Date.now();
  document.addEventListener('DOMContentLoaded', function () {
    var app = document.getElementById('app');
    var panels = [
      document.getElementById('view-tecnica'),
      document.getElementById('view-rir')
    ];
    panels.forEach(function (panel) {
      if (app && panel && panel.parentElement !== app) app.appendChild(panel);
    });
  }, { once: true });
  function hideSplash() {
    if (!splash || splash.dataset.dismissed) return;
    splash.dataset.dismissed = 'true';
    var delay = Math.max(0, 650 - (Date.now() - start));
    window.setTimeout(function () {
      splash.classList.add('is-leaving');
      window.setTimeout(function () { splash.remove(); }, 500);
    }, delay);
  }
  if (document.readyState === 'complete') hideSplash();
  else window.addEventListener('load', hideSplash, { once: true });
  window.setTimeout(hideSplash, 4500);

  function safeStore(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }
  document.addEventListener('click', function (event) {
    var button = event.target.closest('nav.tabs button');
    if (!button) return;
    safeStore('slab_last_tab', button.id.replace(/^tab-/, ''));
    document.querySelectorAll('nav.tabs button').forEach(function (item) {
      item.classList.toggle('active', item === button);
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    button.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  });
  window.setTimeout(function () {
    try {
      var lastTab = localStorage.getItem('slab_last_tab');
      if (lastTab && ['inicio', 'registro', 'progreso', 'tecnica'].indexOf(lastTab) >= 0 && typeof window.switchTab === 'function') {
        window.switchTab(lastTab);
      }
    } catch (e) {}
  }, 120);

  // Pantalla completa. Instalada, la app ya abre sin las barras del navegador (manifest).
  // En el navegador, el botón del encabezado la activa donde se puede (Android, computadora, iPad).
  var root = document.documentElement;
  var fullscreenButton = document.getElementById('btnFullscreen');
  var canFullscreen = Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  var installedMode = window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)');
  function fullscreenElement() { return document.fullscreenElement || document.webkitFullscreenElement; }
  function updateFullscreenButton() {
    if (!fullscreenButton) return;
    var on = Boolean(fullscreenElement());
    fullscreenButton.hidden = !canFullscreen || (!on && installedMode.matches);
    fullscreenButton.setAttribute('aria-pressed', on ? 'true' : 'false');
    fullscreenButton.setAttribute('aria-label', on ? 'Salir de pantalla completa' : 'Pantalla completa');
    fullscreenButton.title = on ? 'Salir de pantalla completa' : 'Pantalla completa';
  }
  if (fullscreenButton) {
    fullscreenButton.addEventListener('click', function () {
      var result;
      if (fullscreenElement()) result = (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      else result = (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: 'hide' });
      if (result && typeof result.catch === 'function') result.catch(function () {});
    });
    document.addEventListener('fullscreenchange', updateFullscreenButton);
    document.addEventListener('webkitfullscreenchange', updateFullscreenButton);
    if (installedMode.addEventListener) installedMode.addEventListener('change', updateFullscreenButton);
    updateFullscreenButton();
  }

  // En iPhone no hay botón de pantalla completa: se logra añadiéndola a la pantalla de inicio.
  var isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var iosHintKey = 'slab-ios-fullscreen-hint';
  var iosHintSeen = false;
  try { iosHintSeen = localStorage.getItem(iosHintKey) === '1'; } catch (e) {}
  if (isIos && !canFullscreen && navigator.standalone !== true && !installedMode.matches && !iosHintSeen) {
    var iosHint = document.createElement('aside');
    iosHint.id = 'installNudge';
    iosHint.className = 'install-nudge';
    iosHint.setAttribute('aria-label', 'Ver StrengthLab a pantalla completa');
    iosHint.innerHTML = '<div><strong>Úsala a pantalla completa</strong><span>Toca Compartir y luego «Añadir a pantalla de inicio». Ábrela desde ese ícono.</span></div><button type="button" class="install-nudge-close" aria-label="Cerrar">×</button>';
    iosHint.querySelector('.install-nudge-close').addEventListener('click', function () {
      try { localStorage.setItem(iosHintKey, '1'); } catch (e) {}
      iosHint.remove();
    });
    document.body.appendChild(iosHint);
  }

  var installPrompt = null;
  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
    if (installedMode.matches || document.getElementById('installNudge')) return;
    var nudge = document.createElement('aside');
    nudge.id = 'installNudge';
    nudge.className = 'install-nudge';
    nudge.setAttribute('aria-label', 'Instalar StrengthLab');
    nudge.innerHTML = '<div><strong>StrengthLab en tu pantalla</strong><span>Instálala y ábrela a pantalla completa, como una app.</span></div><button type="button" id="installNudgeButton">Instalar</button><button type="button" class="install-nudge-close" aria-label="Cerrar">×</button>';
    document.body.appendChild(nudge);
    nudge.querySelector('#installNudgeButton').addEventListener('click', async function () {
      if (!installPrompt) return;
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
      nudge.remove();
    });
    nudge.querySelector('.install-nudge-close').addEventListener('click', function () { nudge.remove(); });
  });
  window.addEventListener('appinstalled', function () {
    var nudge = document.getElementById('installNudge');
    if (nudge) nudge.remove();
  });
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    }, { once: true });
  }
})();
