/* Reproductor de técnica: pantalla propia de la app, con sus controles, para los videos de
   YouTube (por mensajes al reproductor incrustado) y los propios (assets/videos).
   También guarda el gesto de bajar para cerrar, que usa la ficha del ejercicio. */
(function (root) {
  'use strict';

  var YT = 'https://www.youtube-nocookie.com';
  var SPEEDS = [1, 0.5, 0.25];

  /* ── Lógica pura: se prueba sin navegador ── */

  function youtubeId(url) {
    var match = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:shorts\/|embed\/|watch\?(?:[^#]*&)?v=))([\w-]{11})/.exec(url || '');
    return match ? match[1] : '';
  }
  function isWide(url) { return !!youtubeId(url) && !/\/shorts\//.test(url); }
  function canPlay(url) { return !!youtubeId(url) || /\.mp4$/.test(url || ''); }
  // En bucle: la demostración se repite y no termina en la portada con otros videos.
  function embedUrl(id, origin) {
    return YT + '/embed/' + id + '?autoplay=1&playsinline=1&controls=0&fs=0&disablekb=1&iv_load_policy=3&rel=0&hl=es' +
      '&loop=1&playlist=' + id + '&enablejsapi=1' + (origin ? '&origin=' + encodeURIComponent(origin) : '');
  }
  function clock(seconds) {
    var total = Math.max(0, Math.floor(Number(seconds) || 0));
    return Math.floor(total / 60) + ':' + ('0' + total % 60).slice(-2);
  }
  function nextSpeed(speed) { return SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; }
  function speedLabel(speed) { return speed === 1 ? '1×' : String(speed).replace('.', ',') + '×'; }
  // Bajar para cerrar: un tirón largo, o uno corto y rápido.
  function shouldDismiss(distance, elapsed) {
    return distance > 130 || (distance > 40 && distance / Math.max(1, elapsed) > 0.6);
  }

  var logic = {youtubeId: youtubeId, isWide: isWide, canPlay: canPlay, embedUrl: embedUrl, clock: clock, nextSpeed: nextSpeed, speedLabel: speedLabel, shouldDismiss: shouldDismiss};

  var doc = root.document;
  if (!doc) { root.SLABVideo = {logic: logic}; return; }

  function calm() { return !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  /* ── Bajar para cerrar ── */

  // options: {panel, canStart(event) → bool, close()}
  function dragToClose(options) {
    var panel = options.panel;
    var start = null, distance = 0;
    panel.addEventListener('touchstart', function (event) {
      start = null; distance = 0;
      if (event.touches.length !== 1 || !options.canStart(event)) return;
      start = {x: event.touches[0].clientX, y: event.touches[0].clientY, at: Date.now(), active: false};
    }, {passive: true});
    panel.addEventListener('touchmove', function (event) {
      if (!start) return;
      var dx = event.touches[0].clientX - start.x, dy = event.touches[0].clientY - start.y;
      if (!start.active) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        if (dy <= 0 || dy < Math.abs(dx) * 1.2) { start = null; return; }
        start.active = true;
        panel.style.animation = 'none';
        panel.style.transition = 'none';
      }
      distance = Math.max(0, dy);
      if (event.cancelable) event.preventDefault();
      panel.style.transform = 'translateY(' + distance + 'px)';
    }, {passive: false});
    function release() {
      if (!start || !start.active) { start = null; return; }
      var leave = shouldDismiss(distance, Date.now() - start.at);
      start = null;
      panel.style.transition = calm() ? 'none' : 'transform .22s cubic-bezier(.22,1,.36,1)';
      if (!leave) { panel.style.transform = ''; return; }
      panel.style.transform = 'translateY(100%)';
      setTimeout(function () {
        options.close();
        panel.style.transition = panel.style.transform = panel.style.animation = '';
      }, calm() ? 0 : 200);
    }
    panel.addEventListener('touchend', release);
    panel.addEventListener('touchcancel', release);
  }

  /* ── Fuentes: YouTube y video propio, con los mismos mandos ── */

  function youtubeSource(id, title, report) {
    var frame = doc.createElement('iframe');
    frame.title = 'Video: ' + title;
    frame.allow = 'autoplay; encrypted-media; picture-in-picture';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    frame.src = embedUrl(id, /^https?:/.test(root.location.origin) ? root.location.origin : '');
    var heard = false, live = true, timers = [];
    function post(message) {
      if (live && frame.contentWindow) frame.contentWindow.postMessage(JSON.stringify(message), YT);
    }
    function command(name, args) { post({event: 'command', func: name, args: args || []}); }
    function receive(event) {
      if (event.origin !== YT || event.source !== frame.contentWindow) return;
      var data;
      try { data = JSON.parse(event.data); } catch (error) { return; }
      if (!heard) {
        heard = true;
        command('addEventListener', ['onError']);
        command('addEventListener', ['onStateChange']);
        report({ready: true});
      }
      if (data.event === 'onError') { report({failed: true}); return; }
      if (data.event === 'onStateChange') { state(data.info); return; }
      var info = data.info;
      if (!info || typeof info !== 'object') return;
      var update = {};
      if (typeof info.currentTime === 'number') update.time = info.currentTime;
      if (info.duration) update.duration = info.duration;
      if (typeof info.muted === 'boolean') update.muted = info.muted;
      report(update);
      if (typeof info.playerState === 'number') state(info.playerState);
    }
    function state(code) {
      if (code === 1) report({playing: true, waiting: false});
      else if (code === 3) report({waiting: true});
      else if (code === 2 || code === 0 || code === 5) report({playing: false, waiting: false});
    }
    root.addEventListener('message', receive);
    // El reproductor responde solo si se le avisa que lo estamos escuchando.
    var hello = setInterval(function () {
      if (heard) { clearInterval(hello); return; }
      post({event: 'listening', id: id, channel: 'widget'});
    }, 200);
    timers.push(setTimeout(function () { if (!heard) report({failed: true}); }, 12000));
    return {
      node: frame,
      play: function () { command('playVideo'); },
      pause: function () { command('pauseVideo'); },
      seek: function (time) { command('seekTo', [time, true]); },
      speed: function (value) { command('setPlaybackRate', [value]); },
      mute: function (on) { command(on ? 'mute' : 'unMute'); },
      stop: function () {
        live = false;
        clearInterval(hello); timers.forEach(clearTimeout);
        root.removeEventListener('message', receive);
        frame.remove();
      }
    };
  }

  function fileSource(src, title, report) {
    var video = doc.createElement('video');
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('aria-label', 'Video: ' + title);
    video.loop = true;
    var track = doc.createElement('track');
    track.kind = 'captions'; track.srclang = 'es'; track.label = 'Español';
    track.src = src.replace(/\.mp4$/, '.vtt');
    video.appendChild(track);
    video.onplay = function () { report({playing: true}); };
    video.onplaying = function () { report({playing: true, waiting: false}); };
    video.onpause = function () { report({playing: false}); };
    video.onwaiting = function () { report({waiting: true}); };
    video.ontimeupdate = function () { report({time: video.currentTime}); };
    video.ondurationchange = function () { if (isFinite(video.duration)) report({duration: video.duration}); };
    video.onvolumechange = function () { report({muted: video.muted}); };
    video.onerror = function () { report({failed: true}); };
    video.src = src;
    function play() { var started = video.play(); if (started) started.catch(function () { report({playing: false, waiting: false}); }); }
    return {
      node: video,
      play: play,
      pause: function () { video.pause(); },
      seek: function (time) { video.currentTime = time; },
      speed: function (value) { video.playbackRate = value; },
      mute: function (on) { video.muted = on; },
      captions: function (on) { track.track.mode = on ? 'showing' : 'hidden'; },
      stop: function () {
        video.onerror = null;
        video.pause();
        video.removeAttribute('src'); track.removeAttribute('src');
        video.load();
        video.remove();
      }
    };
  }

  /* ── Pantalla ── */

  var ui = null, source = null, view = null, session = 0;

  function part(name) { return ui.root.querySelector('[data-vp="' + name + '"]'); }
  function ensure() {
    if (ui) return ui;
    var player = doc.getElementById('tecnicaPlayer');
    if (!player || !player.showModal) return null;
    ui = {root: player};
    ['title', 'sub', 'stage', 'spin', 'error', 'retry', 'external', 'seek', 'time', 'total', 'play', 'back', 'forward', 'speed', 'sound', 'captions', 'cues', 'cuesList', 'guide', 'close', 'controls'].forEach(function (name) { ui[name] = part(name); });
    ui.close.onclick = close;
    ui.play.onclick = toggle;
    ui.back.onclick = function () { jump(-5); };
    ui.forward.onclick = function () { jump(5); };
    ui.speed.onclick = function () { view.speed = nextSpeed(view.speed); source.speed(view.speed); paint(); };
    ui.sound.onclick = function () { view.muted = !view.muted; source.mute(view.muted); if (!view.muted) source.play(); paint(); };
    ui.captions.onclick = function () { view.captions = !view.captions; source.captions(view.captions); paint(); };
    ui.retry.onclick = function () { open(view.item); };
    ui.guide.onclick = function () { var go = view.item.onGuide; close(); if (go) go(); };
    ui.seek.addEventListener('input', function () { view.seeking = true; view.time = Number(ui.seek.value); paint(); });
    ui.seek.addEventListener('change', function () { view.seeking = false; source.seek(Number(ui.seek.value)); });
    player.addEventListener('click', function (event) { if (event.target === player) close(); });
    // El aviso de cierre llega después: si se abrió otro enseguida, ese no se toca.
    player.addEventListener('close', function () { if (!player.open) clear(); });
    player.addEventListener('keydown', function (event) {
      if (event.target === ui.seek || !source) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); jump(-5); }
      else if (event.key === 'ArrowRight') { event.preventDefault(); jump(5); }
      else if (event.key === ' ' && event.target.tagName !== 'BUTTON') { event.preventDefault(); toggle(); }
    });
    dragToClose({
      panel: player, close: close,
      canStart: function (event) {
        if (event.target.closest('input, button')) return false;
        var scroller = event.target.closest('[data-vp="cues"]');
        return !scroller || scroller.scrollTop <= 0;
      }
    });
    return ui;
  }

  function toggle() { view.touched = true; if (view.playing) source.pause(); else source.play(); }
  function jump(delta) {
    var time = Math.max(0, view.time + delta);
    if (view.duration) time = Math.min(time, Math.max(0, view.duration - 0.3));
    view.time = time; source.seek(time); paint();
  }
  function paint() {
    ui.root.classList.toggle('is-playing', view.playing);
    ui.root.classList.toggle('is-failed', view.failed);
    ui.spin.hidden = view.failed || !view.waiting;
    ui.error.hidden = !view.failed;
    ui.controls.hidden = view.failed;
    ui.seek.max = String(view.duration || 1);
    ui.seek.disabled = !view.duration;
    if (!view.seeking) ui.seek.value = String(view.time);
    ui.seek.style.setProperty('--vp-at', (view.duration ? Math.min(100, view.time / view.duration * 100) : 0) + '%');
    ui.seek.setAttribute('aria-valuetext', clock(view.time) + ' de ' + clock(view.duration));
    ui.time.textContent = clock(view.time);
    ui.total.textContent = clock(view.duration);
    ui.play.setAttribute('aria-label', view.playing ? 'Pausar' : 'Reproducir');
    ui.speed.textContent = speedLabel(view.speed);
    ui.speed.classList.toggle('is-on', view.speed !== 1);
    ui.speed.setAttribute('aria-label', 'Velocidad: ' + speedLabel(view.speed));
    ui.sound.classList.toggle('is-off', view.muted);
    ui.sound.setAttribute('aria-label', view.muted ? 'Activar sonido' : 'Silenciar');
    ui.captions.hidden = !(source && source.captions);
    ui.captions.setAttribute('aria-pressed', String(view.captions));
  }

  function clear() {
    session++;
    if (source) source.stop();
    source = null;
  }
  function close() {
    if (!ensure()) return;
    clear();
    if (ui.root.open) ui.root.close();
  }

  // item: {src, title, sub, external, cues: [texto], onGuide}. Devuelve false si no se puede mostrar aquí.
  function open(item) {
    if (!canPlay(item.src) || !ensure()) return false;
    close();
    var mine = ++session;
    var id = youtubeId(item.src);
    view = {item: item, playing: false, waiting: true, failed: false, time: 0, duration: 0, speed: 1, muted: false, captions: false, seeking: false, touched: false};
    ui.title.textContent = item.title;
    ui.sub.textContent = item.sub || '';
    ui.sub.hidden = !item.sub;
    ui.root.classList.toggle('is-wide', isWide(item.src));
    ui.external.hidden = !item.external;
    ui.external.onclick = function () { root.open(item.external, '_blank', 'noopener'); };
    ui.cuesList.replaceChildren.apply(ui.cuesList, (item.cues || []).map(function (text) {
      var line = doc.createElement('li'); line.textContent = text; return line;
    }));
    ui.cues.hidden = !(item.cues && item.cues.length) && !item.onGuide;
    ui.cues.scrollTop = 0;
    ui.guide.hidden = !item.onGuide;

    function report(change) {
      if (mine !== session) return;
      if (change.time != null && view.seeking) delete change.time;
      Object.keys(change).forEach(function (key) { if (key !== 'ready') view[key] = change[key]; });
      if (change.failed) view.waiting = false;
      if (change.ready) {
        source.play();
        // iPhone no deja partir con sonido: parte en silencio y el botón de sonido queda marcado.
        setTimeout(function () {
          if (mine !== session || view.playing || view.touched || view.failed) return;
          view.muted = true; source.mute(true); source.play(); paint();
        }, 1800);
        setTimeout(function () { if (mine === session && !view.playing) { view.waiting = false; paint(); } }, 5000);
      }
      paint();
    }
    source = id ? youtubeSource(id, item.title, report) : fileSource(item.src, item.title, report);
    ui.stage.prepend(source.node);
    paint();
    ui.root.showModal();
    if (!id) source.play();
    return true;
  }

  root.SLABVideo = {logic: logic, open: open, close: close, canPlay: canPlay, dragToClose: dragToClose};
})(typeof window !== 'undefined' ? window : globalThis);
