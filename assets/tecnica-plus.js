/* Técnica más interactiva.
   Lista: filtros rápidos (tu rutina, favoritos, con video, en casa y por equipo), tu próxima
   sesión para repasar la técnica, vistos hace poco y búsqueda con sinónimos y resaltado.
   Ficha: favorito, anterior/siguiente (botones, flechas o deslizando) y alternativas.
   La app expone lo que necesita en window.SLABTecnica (index.html). */
(function (root) {
  'use strict';

  var FAVS_KEY = 'slab-tecnica-favoritos';
  var RECENT_KEY = 'slab-tecnica-recientes';
  var MAX_RECENT = 8;

  /* ── Lógica pura: se prueba sin navegador ── */

  function fold(text) {
    return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  }

  // Cómo lo busca la gente → cómo aparece en la biblioteca (nombre, grupo, músculos o equipo).
  var SYNONYMS = {
    abs: ['core', 'abdom'], abdominales: ['core', 'abdom'], abdomen: ['core', 'abdom'], abdominal: ['core', 'abdom'],
    gemelos: ['talones', 'gemelo', 'pantorrilla'], gemelo: ['talones', 'pantorrilla'], pantorrilla: ['talones', 'gemelo'],
    dorsales: ['dorsal'], lats: ['dorsal'],
    isquios: ['isquiotibial', 'femoral'], isquiotibiales: ['isquiotibial', 'femoral'], femorales: ['femoral', 'isquiotibial'], femoral: ['isquiotibial'],
    quads: ['cuadriceps'], piernas: ['pierna'],
    gluteo: ['glute'], gluteos: ['glute'], cola: ['glute'], pompis: ['glute'],
    pecho: ['pectoral'], pectorales: ['pectoral'], pectoral: ['pecho'],
    hombro: ['hombros', 'deltoide'], deltoides: ['deltoide'],
    brazo: ['biceps', 'triceps'], brazos: ['biceps', 'triceps'],
    correr: ['trote', 'cinta'], trotar: ['trote'], caminar: ['caminata'], bici: ['bicicleta'],
    mancuerna: ['mancuerna'], mancuernas: ['mancuerna'], pesas: ['mancuerna', 'barra'],
    cable: ['polea'], cables: ['polea'], poleas: ['polea'], maquinas: ['maquina'],
    banda: ['banda', 'liga'], bandas: ['banda', 'liga'], elastico: ['banda', 'liga'], liga: ['banda', 'liga'],
    lagartijas: ['flexiones'], flexion: ['flexiones'], pushups: ['flexiones'],
    dominada: ['dominadas'], pullups: ['dominadas'], fondo: ['fondos'], dips: ['fondos'],
    squat: ['sentadilla'], deadlift: ['peso muerto'], bench: ['press banca'], row: ['remo'], curl: ['curl']
  };
  var STOPWORDS = ['de', 'del', 'la', 'el', 'los', 'las', 'en', 'con', 'al', 'y', 'a', 'o', 'para', 'por', 'un', 'una'];

  // Cada palabra con sus formas: la palabra, su singular y sus sinónimos.
  function queryWords(query) {
    return fold(query).split(/[^a-z0-9ñ]+/).filter(function (word) {
      return word.length > 1 && STOPWORDS.indexOf(word) < 0;
    }).map(function (word) {
      var forms = [word];
      if (word.length > 4 && /s$/.test(word)) forms.push(word.replace(/es$/, '').replace(/s$/, ''), word.slice(0, -1));
      (SYNONYMS[word] || []).forEach(function (term) { forms.push(term); });
      return forms.filter(function (form, index) { return form && forms.indexOf(form) === index; });
    });
  }
  // Todas las palabras deben aparecer (en cualquiera de sus formas): «press mancuerna» encuentra
  // «Press banca con mancuernas».
  function matchesWords(haystack, words) {
    if (!words.length) return false;
    var text = fold(haystack);
    return words.every(function (forms) { return forms.some(function (form) { return text.indexOf(form) >= 0; }); });
  }

  // Tramos del texto que coinciden con lo buscado (cada palabra, su singular o un sinónimo),
  // sin importar tildes ni mayúsculas.
  function highlightParts(text, query) {
    text = String(text || '');
    var needles = [];
    var whole = fold(query);
    if (whole) needles.push(whole);
    queryWords(query).forEach(function (forms) {
      forms.forEach(function (form) { if (form.length > 1 && needles.indexOf(form) < 0) needles.push(form); });
    });
    if (!needles.length) return [{text: text, hit: false}];
    needles.sort(function (a, b) { return b.length - a.length; });
    // Se dobla letra por letra para que cada posición siga apuntando al texto original.
    var folded = Array.prototype.map.call(text, function (char) {
      var plain = fold(char);
      return plain.length === 1 ? plain : char.toLowerCase().charAt(0) || char;
    }).join('');
    var parts = [], from = 0, at = 0;
    while (at < folded.length) {
      var hit = '';
      for (var n = 0; n < needles.length && !hit; n++) if (folded.substr(at, needles[n].length) === needles[n]) hit = needles[n];
      if (!hit) { at++; continue; }
      if (at > from) parts.push({text: text.slice(from, at), hit: false});
      parts.push({text: text.slice(at, at + hit.length), hit: true});
      at += hit.length;
      from = at;
    }
    if (from < text.length) parts.push({text: text.slice(from), hit: false});
    return parts;
  }

  // Equipo → tipo de filtro. Usa la lista de equipamiento de la guía (assets/exercise-detail.js).
  var GEAR_KINDS = {
    maquina: /^(maquina|maquina-.*|smith|prensa-piernas|dominadas-asistidas|bicicleta-estatica|cinta-de-correr|eliptica|remo-ergometro|escaladora)$/,
    libre: /^(barra|barra-z|mancuernas|kettlebell|barra-landmine)$/,
    polea: /^(polea|.*-polea)$/,
    corporal: /^(corporal|dominadas|paralelas|fondera|colchoneta|suspension|liga|escalon|cajon|cajon-bajo|cuerda-de-saltar|rueda-abdominal)$/
  };
  function gearKinds(types) {
    var kinds = [];
    (types || []).forEach(function (type) {
      Object.keys(GEAR_KINDS).forEach(function (kind) {
        if (GEAR_KINDS[kind].test(type) && kinds.indexOf(kind) < 0) kinds.push(kind);
      });
    });
    return kinds;
  }

  var FILTERS = [
    {id: 'todos', label: 'Todos'},
    {id: 'rutina', label: 'En tu rutina'},
    {id: 'favoritos', label: 'Favoritos', icon: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>'},
    {id: 'video', label: 'Con video', icon: '<path d="M8 5.5v13l10-6.5z"/>'},
    {id: 'casa', label: 'En casa'},
    {id: 'maquina', label: 'Máquina'},
    {id: 'libre', label: 'Peso libre'},
    {id: 'polea', label: 'Polea'},
    {id: 'corporal', label: 'Peso corporal'}
  ];
  var EMPTY_TEXT = {
    rutina: 'Tu entrenador todavía no te asigna ejercicios en este plan.',
    favoritos: 'Aún no tienes favoritos. Abre un ejercicio y toca la estrella para guardarlo aquí.',
    video: 'Ningún ejercicio de esta búsqueda tiene video todavía.',
    casa: 'No hay ejercicios para casa con esta búsqueda.'
  };

  // ctx: {plan: [claves], favs: [claves], home: [claves], gear: function(nombre) → tipos, key}
  function matchesFilter(id, ex, ctx) {
    var key = ctx.key(ex.nombre);
    if (id === 'todos') return true;
    if (id === 'rutina') return ctx.plan.indexOf(key) >= 0;
    if (id === 'favoritos') return ctx.favs.indexOf(key) >= 0;
    if (id === 'video') return !!(ex.videoUrl && String(ex.videoUrl).trim());
    if (id === 'casa') return ctx.home.indexOf(key) >= 0;
    return gearKinds(ctx.gear(ex.nombre)).indexOf(id) >= 0;
  }

  // Lo que la lista ya encontró, más lo que encuentran los sinónimos, en el orden de la biblioteca;
  // y después el filtro elegido.
  function refineList(found, query, db, id, ctx) {
    var words = queryWords(query);
    var list = found;
    if (words.length) {
      list = db.filter(function (ex) {
        return found.indexOf(ex) >= 0 || matchesWords(ctx.haystack(ex), words);
      });
    }
    return id && id !== 'todos' ? list.filter(function (ex) { return matchesFilter(id, ex, ctx); }) : list;
  }

  function toggleName(list, name, key) {
    var k = key(name);
    var without = list.filter(function (item) { return key(item) !== k; });
    return without.length === list.length ? [name].concat(list) : without;
  }
  function pushRecent(list, name, key) {
    var k = key(name);
    return [name].concat(list.filter(function (item) { return key(item) !== k; })).slice(0, MAX_RECENT);
  }

  // Vecinos en la lista que se está recorriendo; en los extremos no hay anterior o siguiente.
  function neighbors(list, name, key) {
    var keys = list.map(key), at = keys.indexOf(key(name));
    if (at < 0 || list.length < 2) return null;
    return {index: at, total: list.length, prev: at > 0 ? list[at - 1] : null, next: at < list.length - 1 ? list[at + 1] : null};
  }

  var logic = {
    fold: fold, queryWords: queryWords, matchesWords: matchesWords, highlightParts: highlightParts,
    gearKinds: gearKinds, matchesFilter: matchesFilter, refineList: refineList,
    toggleName: toggleName, pushRecent: pushRecent, neighbors: neighbors, FILTERS: FILTERS
  };

  /* ── En la app ── */

  var doc = root.document;
  if (!doc) { root.SLABTecnicaPlus = {logic: logic, opened: function () {}}; return; }

  var filter = 'todos';
  var navList = [];
  var navigating = false; // se pasó a otra ficha sin cerrar la actual
  var gearCache = Object.create(null);

  function app() { return root.SLABTecnica; }
  function key(name) { var api = app(); return api ? api.key(name) : fold(name); }
  function readList(storageKey) {
    try {
      var raw = app() && app().get(storageKey);
      var parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed.filter(function (item) { return typeof item === 'string' && item.trim(); }) : [];
    } catch (error) { return []; }
  }
  function saveList(storageKey, list) {
    var api = app();
    if (!api) return;
    Promise.resolve(api.set(storageKey, JSON.stringify(list))).catch(function () {});
  }
  function gearTypes(name) {
    var k = key(name);
    if (!(k in gearCache)) {
      var detail = root.SLABExerciseDetail;
      try { gearCache[k] = detail && detail.equipmentFor ? detail.equipmentFor(name).map(function (item) { return item[0]; }) : []; }
      catch (error) { gearCache[k] = []; }
    }
    return gearCache[k];
  }
  function haystack(ex) {
    var api = app();
    var muscles = api && api.muscles(ex) || [];
    var detail = root.SLABExerciseDetail;
    var gear = [];
    try { gear = detail && detail.equipmentFor ? detail.equipmentFor(ex.nombre).map(function (item) { return item[1]; }) : []; } catch (error) { gear = []; }
    return [ex.nombre, ex.musculo].concat((muscles[0] || []), (muscles[1] || []), gear).join(' ');
  }
  function context() {
    var api = app();
    return {
      key: key, gear: gearTypes, haystack: haystack,
      plan: api ? api.planNames().map(key) : [],
      favs: readList(FAVS_KEY).map(key),
      home: api ? api.home().map(key) : []
    };
  }
  function svg(paths, size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  var STAR = '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>';
  function el(tag, className, text) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function photo(name, className) {
    var api = app();
    var box = el('span', className);
    box.setAttribute('aria-hidden', 'true');
    var entry = api && api.find(name);
    var fallback = entry && entry.svg ? entry.svg : api ? api.icon : '';
    function showIcon() { box.classList.add('is-icon'); box.innerHTML = fallback; }
    var url = api ? api.photo(name) : '';
    if (url) {
      var img = el('img');
      img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      img.onerror = showIcon;
      img.src = url;
      box.appendChild(img);
    } else showIcon();
    return box;
  }
  function searchInput() { return doc.getElementById('tecnicaSearch'); }
  function rerender() {
    var input = searchInput();
    if (typeof root.renderTecnica === 'function') root.renderTecnica(input ? input.value : '');
  }

  /* Ganchos que llama renderTecnica (index.html). */
  root.SLABTecnicaHooks = {
    active: function () { return filter !== 'todos'; },
    refine: function (found, query, db) {
      try { return refineList(found, query, db, filter, context()); }
      catch (error) { console.error('StrengthLab technique filters failed', error && error.name); return found; }
    },
    emptyText: function (query) {
      if (filter === 'todos') return '';
      var label = FILTERS.filter(function (item) { return item.id === filter; })[0];
      if (!String(query || '').trim() && EMPTY_TEXT[filter]) return EMPTY_TEXT[filter];
      return 'No encontramos ejercicios' + (String(query || '').trim() ? ' para «' + query.trim() + '»' : '') +
        ' en «' + (label ? label.label : filter) + '».';
    },
    reset: function () { setFilter('todos', false); },
    decorate: function (row, ex, query) {
      var name = row.querySelector('.tecnica-row-name');
      if (name && String(query || '').trim()) {
        name.replaceChildren.apply(name, highlightParts(ex.nombre, query.trim()).map(function (part) {
          if (!part.hit) return doc.createTextNode(part.text);
          return el('mark', 'tp-hit', part.text);
        }));
      }
      if (readList(FAVS_KEY).map(key).indexOf(key(ex.nombre)) >= 0) {
        var star = el('span', 'tp-row-fav');
        star.innerHTML = svg(STAR, 14);
        star.title = 'Favorito';
        if (name) name.appendChild(star); else row.appendChild(star);
        row.setAttribute('aria-label', row.getAttribute('aria-label') + ' (favorito)');
      }
      // Desde la lista, la ficha recorre los ejercicios en el orden que se ven.
      row.addEventListener('click', function () { navList = listedNames(); }, true);
    }
  };

  function listedNames() {
    return Array.prototype.map.call(doc.querySelectorAll('#tecnicaList .tecnica-row-name'), function (node) { return node.textContent; });
  }

  /* ── Lista: filtros, tu próxima sesión y vistos hace poco ── */

  var ui = null;
  function setFilter(id, render) {
    filter = FILTERS.some(function (item) { return item.id === id; }) ? id : 'todos';
    if (ui) Array.prototype.forEach.call(ui.filters.children, function (chip) {
      chip.setAttribute('aria-pressed', String(chip.dataset.filter === filter));
    });
    if (render !== false) rerender();
  }
  function ensureListUi() {
    if (ui && ui.filters.isConnected) return ui;
    var wrap = doc.querySelector('#view-tecnica .tecnica-search-wrap');
    var list = doc.getElementById('tecnicaList');
    var input = searchInput();
    if (!wrap || !list || !input) return null;

    var clear = el('button', 'tp-search-clear');
    clear.type = 'button'; clear.hidden = !input.value;
    clear.setAttribute('aria-label', 'Borrar búsqueda');
    clear.innerHTML = svg('<path d="M6 6l12 12M18 6L6 18"/>', 14);
    clear.onclick = function () { input.value = ''; clear.hidden = true; rerender(); input.focus(); };
    input.addEventListener('input', function () { clear.hidden = !input.value; });
    input.setAttribute('placeholder', 'Buscar ejercicio, músculo o equipo…');
    input.parentElement.appendChild(clear);

    var filters = el('div', 'tp-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filtrar ejercicios');
    FILTERS.forEach(function (item) {
      var chip = el('button', 'tp-filter');
      chip.type = 'button';
      chip.dataset.filter = item.id;
      chip.setAttribute('aria-pressed', String(item.id === filter));
      chip.innerHTML = item.icon ? svg(item.icon, 13) : '';
      chip.appendChild(doc.createTextNode(item.label));
      chip.onclick = function () {
        setFilter(item.id === filter ? 'todos' : item.id);
        chip.scrollIntoView({block: 'nearest', inline: 'nearest', behavior: 'smooth'});
      };
      filters.appendChild(chip);
    });
    var count = doc.getElementById('tecnicaCount');
    wrap.insertBefore(filters, count);

    var home = el('div', 'tp-home');
    list.parentElement.insertBefore(home, list);
    ui = {filters: filters, home: home, clear: clear};
    return ui;
  }

  function strip(title, subtitle, names, className) {
    var section = el('section', 'tp-strip ' + className);
    var head = el('div', 'tp-strip-head');
    var heading = el('h3', 'tp-strip-title', title);
    head.appendChild(heading);
    if (subtitle) head.appendChild(el('p', 'tp-strip-sub', subtitle));
    var row = el('div', 'tp-strip-row');
    names.forEach(function (name) {
      var card = el('button', 'tp-card');
      card.type = 'button';
      card.setAttribute('aria-label', 'Ver técnica de ' + name);
      card.append(photo(name, 'tp-card-photo'), el('span', 'tp-card-name', name));
      card.onclick = function () {
        navList = names.slice();
        app().open(name, {opener: card});
      };
      row.appendChild(card);
    });
    section.append(head, row);
    return section;
  }

  function renderHome(query) {
    var current = ensureListUi();
    if (!current) return;
    current.clear.hidden = !(searchInput() && searchInput().value);
    current.home.replaceChildren();
    if (String(query || '').trim() || filter !== 'todos') { current.home.hidden = true; return; }
    var api = app();
    var session = null;
    try { session = api && api.nextSession(); } catch (error) { session = null; }
    if (session && session.names.length) {
      var label = 'Semana ' + session.week + ' · Día ' + session.day + (session.title ? ' · ' + session.title : '');
      current.home.appendChild(strip('Tu próxima sesión', label + '. Repasa la técnica antes de entrenar.', session.names, 'is-session'));
    }
    var known = (api ? api.exercises() : []).map(function (ex) { return key(ex.nombre); });
    var recent = readList(RECENT_KEY).filter(function (name) { return known.indexOf(key(name)) >= 0; }).slice(0, 6);
    if (recent.length) current.home.appendChild(strip('Vistos hace poco', '', recent, 'is-recent'));
    current.home.hidden = !current.home.children.length;
  }

  function wrapRender() {
    var base = root.renderTecnica;
    if (typeof base !== 'function' || base._tecnicaPlus) return;
    var wrapped = function (query) {
      ensureListUi();
      base(query);
      try { renderHome(query); } catch (error) { console.error('StrengthLab technique home failed', error && error.name); }
    };
    wrapped._tecnicaPlus = true;
    root.renderTecnica = wrapped;
  }

  /* ── Ficha: favorito, anterior/siguiente y alternativas ── */

  var detail = null;
  function ensureDetailUi() {
    if (detail && detail.fav.isConnected) return detail;
    var modal = doc.getElementById('tecnicaDetailModal');
    if (!modal) return null;
    var heading = modal.querySelector('.exd-heading');
    var close = doc.getElementById('tecnicaDetailClose');
    var sheet = modal.querySelector('.tecnica-detail-sheet');
    var resumen = doc.getElementById('exdResumen');
    if (!heading || !close || !sheet || !resumen) return null;

    var fav = el('button', 'tp-fav');
    fav.type = 'button';
    fav.innerHTML = svg(STAR, 18);
    heading.insertBefore(fav, close);

    var alts = el('section', 'tp-alts');
    alts.hidden = true;
    resumen.appendChild(alts);

    var nav = el('nav', 'tp-nav');
    nav.setAttribute('aria-label', 'Otros ejercicios');
    var prev = el('button', 'tp-nav-btn is-prev'); prev.type = 'button';
    var next = el('button', 'tp-nav-btn is-next'); next.type = 'button';
    var where = el('span', 'tp-nav-where');
    nav.append(prev, where, next);
    sheet.appendChild(nav);

    modal.addEventListener('keydown', function (event) {
      if (nav.hidden || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.target.closest && event.target.closest('input, textarea, select, [role="tablist"], [role="slider"]')) return;
      if (event.key === 'ArrowLeft') { event.preventDefault(); prev.click(); }
      if (event.key === 'ArrowRight') { event.preventDefault(); next.click(); }
    });
    // Deslizar a un lado: siguiente o anterior. Lo vertical sigue siendo para bajar en la ficha.
    var start = null;
    sheet.addEventListener('touchstart', function (event) {
      var touch = event.touches[0];
      start = event.touches.length === 1 && !(event.target.closest && event.target.closest('input, [role="slider"], .tp-strip-row, .tp-alts-row, .exd-muscle-scroll'))
        ? {x: touch.clientX, y: touch.clientY, at: Date.now()} : null;
    }, {passive: true});
    sheet.addEventListener('touchend', function (event) {
      if (!start || nav.hidden) return;
      var touch = event.changedTouches[0];
      var dx = touch.clientX - start.x, dy = touch.clientY - start.y;
      var quick = Date.now() - start.at < 700;
      start = null;
      if (quick && Math.abs(dx) > 70 && Math.abs(dy) < Math.abs(dx) * 0.5) (dx < 0 ? next : prev).click();
    }, {passive: true});

    detail = {modal: modal, sheet: sheet, fav: fav, alts: alts, nav: nav, prev: prev, next: next, where: where};
    return detail;
  }

  function paintFav(name) {
    var on = readList(FAVS_KEY).map(key).indexOf(key(name)) >= 0;
    detail.fav.classList.toggle('is-on', on);
    detail.fav.setAttribute('aria-pressed', String(on));
    detail.fav.setAttribute('aria-label', on ? 'Quitar de favoritos' : 'Guardar en favoritos');
    detail.fav.title = on ? 'En tus favoritos' : 'Guardar en favoritos';
  }

  function paintAlternatives(name) {
    var api = app();
    var options = [];
    try { options = api ? api.alternatives(name) : []; } catch (error) { options = []; }
    detail.alts.replaceChildren();
    detail.alts.hidden = !options.length;
    if (!options.length) return;
    var head = el('div', 'tp-strip-head');
    head.append(el('h3', 'tp-strip-title', 'Alternativas'), el('p', 'tp-strip-sub', 'Si la máquina está ocupada, estas trabajan lo mismo.'));
    var row = el('div', 'tp-strip-row tp-alts-row');
    options.forEach(function (option) {
      var card = el('button', 'tp-card');
      card.type = 'button';
      card.setAttribute('aria-label', 'Ver técnica de ' + option);
      card.append(photo(option, 'tp-card-photo'), el('span', 'tp-card-name', option));
      card.onclick = function () {
        navList = [name].concat(options);
        navigating = true;
        api.open(option, {tab: 'resumen'});
      };
      row.appendChild(card);
    });
    detail.alts.append(head, row);
  }

  function paintNav(name) {
    var around = neighbors(navList, name, key);
    detail.nav.hidden = !around;
    detail.sheet.classList.toggle('has-tp-nav', !!around);
    if (!around) return;
    function fill(button, target, label, arrow) {
      button.replaceChildren();
      button.disabled = !target;
      button.onclick = null;
      if (!target) { button.removeAttribute('aria-label'); return; }
      var text = el('span', 'tp-nav-text');
      text.append(el('small', '', label), el('strong', '', target));
      button.innerHTML = svg(arrow, 16);
      if (button.classList.contains('is-prev')) button.appendChild(text);
      else button.insertBefore(text, button.firstChild);
      button.setAttribute('aria-label', label + ': ' + target);
      button.onclick = function () { navigating = true; app().open(target, {tab: currentTab()}); };
    }
    fill(detail.prev, around.prev, 'Anterior', '<path d="M15 5l-7 7 7 7"/>');
    fill(detail.next, around.next, 'Siguiente', '<path d="M9 5l7 7-7 7"/>');
    detail.where.textContent = (around.index + 1) + ' de ' + around.total;
  }
  function currentTab() {
    var guia = doc.getElementById('exdTabGuia');
    return guia && guia.getAttribute('aria-selected') === 'true' ? 'guia' : 'resumen';
  }

  function opened(name, options) {
    if (!name || !ensureDetailUi()) return;
    var technique = doc.getElementById('view-tecnica');
    var fromList = technique && technique.offsetParent !== null;
    // Fuera de Técnica (desde Registro), la ficha recorre los ejercicios del día abierto.
    if (!fromList && navList.map(key).indexOf(key(name)) < 0) {
      try { navList = app().currentDay(); } catch (error) { navList = []; }
    }
    if (fromList && navList.map(key).indexOf(key(name)) < 0) navList = listedNames();

    var recent = pushRecent(readList(RECENT_KEY), name, key);
    if (recent.join('\n') !== readList(RECENT_KEY).join('\n')) saveList(RECENT_KEY, recent);

    paintFav(name);
    detail.fav.onclick = function () {
      var next = toggleName(readList(FAVS_KEY), name, key);
      saveList(FAVS_KEY, next);
      // pilot.set guarda en la memoria al instante; se vuelve a leer para pintar.
      setTimeout(function () {
        paintFav(name);
        if (fromList) rerender();
      }, 0);
      if (app().toast) {
        var on = next.map(key).indexOf(key(name)) >= 0;
        try { app().toast(on ? 'Guardado en favoritos' : 'Quitado de favoritos', 'ok', 1800); } catch (error) {}
      }
      if (navigator.vibrate) { try { navigator.vibrate(8); } catch (error) {} }
    };
    paintAlternatives(name);
    paintNav(name);
    if (navigating && detail.sheet.animate && !(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      detail.sheet.animate([{opacity: .55}, {opacity: 1}], {duration: 180, easing: 'ease-out'});
    }
    navigating = false;
  }

  // «/» lleva al buscador cuando Técnica está abierta (en computador).
  doc.addEventListener('keydown', function (event) {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
    var target = event.target;
    if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
    var technique = doc.getElementById('view-tecnica');
    var modal = doc.getElementById('tecnicaDetailModal');
    if (!technique || technique.offsetParent === null || (modal && modal.classList.contains('open'))) return;
    var input = searchInput();
    if (!input) return;
    event.preventDefault();
    input.focus();
    input.select();
  });

  root.SLABTecnicaPlus = {logic: logic, opened: function (name, options) {
    try { opened(name, options || {}); } catch (error) { console.error('StrengthLab technique detail extras failed', error && error.name); }
  }};
  wrapRender();
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', wrapRender);
})(typeof window !== 'undefined' ? window : globalThis);
