/* Ficha del ejercicio en dos pestañas.
   Resumen: foto, video y las marcas del cliente (mejor peso, 1RM estimado, repeticiones, progreso).
   Guía: técnica, errores frecuentes, mapas de los músculos trabajados y equipamiento. */
(function (root) {
  'use strict';

  var SVG = 'http://www.w3.org/2000/svg';
  var fold = function (text) {
    return String(text == null ? '' : text).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  };
  var number = function (value) {
    var parsed = parseFloat(String(value == null ? '' : value).trim().replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : null;
  };
  var format = function (value, digits) {
    return Number(value).toLocaleString('es-CL', { maximumFractionDigits: digits == null ? 1 : digits });
  };
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }
  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG, tag);
    Object.keys(attrs || {}).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    return node;
  }

  /* ── Historial: series completadas del ejercicio en todos los trimestres y modos ── */
  function epley(kg, reps) {
    if (!(kg > 0) || !(reps > 0)) return null;
    return reps === 1 ? kg : kg * (1 + reps / 30);
  }

  function jmPressKey(key) {
    if (key === 'jm press' || key === 'jm press barra') return 'jm press con barra';
    if (key === 'jm press smith') return 'jm press en smith';
    return key;
  }

  function historyKey(name) {
    var key = fold(name).replace(/^step[\s‐‑–—-]*up\b/, 'step up');
    return key === 'step up' ? 'step up con mancuernas' : jmPressKey(key);
  }

  function history(plans, name) {
    var target = historyKey(name);
    var sessions = [];
    if (!target || !plans) return sessions;
    Object.keys(plans).map(Number).filter(Number.isFinite).forEach(function (quarter) {
      ['gimnasio', 'casa'].forEach(function (mode) {
        var data = (plans[quarter] || {})[mode] || {};
        for (var m = 1; m <= 3; m++) for (var w = 1; w <= 4; w++) for (var d = 1; d <= 5; d++) {
          var list = data['m' + m + 'w' + w + 'd' + d];
          if (!Array.isArray(list)) continue;
          list.forEach(function (exercise) {
            if (!exercise || historyKey(exercise.nombre) !== target) return;
            var sets = (exercise.series || []).filter(function (set) {
              return set && !set.warmup && (set.done || exercise.hecho);
            }).map(function (set) {
              var kg = number(set.peso);
              var reps = parseInt(set.reps, 10);
              return { kg: kg > 0 ? kg : null, reps: reps > 0 ? reps : null };
            }).filter(function (set) { return set.kg || set.reps; });
            if (!sets.length) return;
            var week = (m - 1) * 4 + w;
            sessions.push({ quarter: quarter, week: week, day: d, mode: mode, order: quarter * 1000 + week * 10 + d, sets: sets });
          });
        }
      });
    });
    return sessions.sort(function (a, b) { return a.order - b.order || (a.mode === 'casa') - (b.mode === 'casa'); });
  }

  function stats(sessions) {
    var all = [];
    sessions.forEach(function (session) { all.push.apply(all, session.sets); });
    var weighted = all.some(function (set) { return set.kg; });
    var result = { sessions: sessions.length, sets: all.length, weighted: weighted, reps: 0, volume: 0, bestKg: null, bestKgReps: null, best1rm: null, maxReps: null };
    all.forEach(function (set) {
      if (set.reps) result.reps += set.reps;
      if (set.kg && set.reps) result.volume += set.kg * set.reps;
      if (set.kg && (result.bestKg === null || set.kg > result.bestKg || (set.kg === result.bestKg && (set.reps || 0) > (result.bestKgReps || 0)))) {
        result.bestKg = set.kg;
        result.bestKgReps = set.reps;
      }
      var orm = epley(set.kg, set.reps);
      if (orm && (result.best1rm === null || orm > result.best1rm)) result.best1rm = orm;
      if (set.reps && (result.maxReps === null || set.reps > result.maxReps)) result.maxReps = set.reps;
    });
    // Lo que muestra el gráfico: mejor peso por sesión, o más repeticiones si no lleva peso.
    result.points = sessions.map(function (session) {
      var values = session.sets.map(function (set) { return weighted ? set.kg : set.reps; }).filter(Boolean);
      return { session: session, value: values.length ? Math.max.apply(null, values) : null };
    }).filter(function (point) { return point.value !== null; });
    return result;
  }

  function sessionLabel(session) {
    return 'Semana ' + session.week + ' · Día ' + session.day +
      (session.quarter > 1 ? ' · Trimestre ' + session.quarter : '') + (session.mode === 'casa' ? ' · Casa' : '');
  }
  function setLabel(set) {
    if (set.kg && set.reps) return format(set.kg) + ' kg × ' + set.reps;
    if (set.kg) return format(set.kg) + ' kg';
    return set.reps + (set.reps === 1 ? ' rep' : ' reps');
  }

  /* Contornos en las coordenadas originales de las ilustraciones frontal (887 × 1774) y posterior (1024 × 1536). */
  var FRONT = 'frontal';
  var BACK = 'posterior';
  var UPPER = 'upper';
  var LOWER = 'lower';
  var ANATOMY_REGIONS = {
    pecho: { side: FRONT, area: UPPER, path: 'M431 325 C409 309 368 299 335 300 C320 322 305 365 274 403 C288 428 315 459 342 466 C371 477 407 461 429 443 C435 421 437 354 431 325 Z' },
    'pecho-clavicular': { side: FRONT, area: UPPER, path: 'M430 325 C409 311 370 299 335 301 C322 317 308 347 295 371 C334 349 391 338 433 352 Z' },
    hombros: { side: FRONT, area: UPPER, path: 'M334 303 C307 287 261 299 230 323 C201 351 185 391 200 456 C209 484 225 449 243 427 C274 404 296 373 311 339 Z' },
    'deltoides-anterior': { side: FRONT, area: UPPER, path: 'M331 306 C302 297 276 314 256 342 C235 373 226 413 221 450 C250 416 278 395 303 358 C316 339 325 321 331 306 Z' },
    'deltoides-lateral': { side: FRONT, area: UPPER, path: 'M281 306 C246 303 217 330 203 365 C190 396 193 446 210 466 C220 461 225 444 228 425 C231 376 252 332 281 306 Z' },
    biceps: { side: FRONT, area: UPPER, path: 'M269 414 C258 411 233 435 215 473 C199 502 190 554 208 598 C219 610 236 581 244 560 C268 519 281 458 269 414 Z' },
    braquial: { side: FRONT, area: UPPER, path: 'M271 475 C269 516 248 562 226 590 L222 614 C243 611 256 585 265 558 C273 530 279 501 271 475 Z' },
    antebrazo: { side: FRONT, area: UPPER, path: 'M186 570 C177 613 149 628 137 664 C128 700 128 735 117 769 C143 742 169 697 180 660 C193 628 199 601 186 570 Z' },
    abdomen: { side: FRONT, area: UPPER, path: 'M435 462 C420 451 392 449 381 463 C369 477 373 524 373 555 C370 607 373 674 385 726 C397 763 421 797 436 809 L435 462 Z' },
    oblicuos: { side: FRONT, area: UPPER, path: 'M304 527 C316 542 350 556 362 579 C367 630 366 684 388 745 C354 720 312 706 302 670 C295 646 312 612 306 581 C299 557 294 542 304 527 Z' },
    serrato: { side: FRONT, area: UPPER, path: 'M297 440 C308 454 329 462 342 471 L324 485 L344 491 L329 506 L352 518 L338 541 C315 531 304 517 299 494 C295 470 296 451 297 440 Z' },
    cuadriceps: { side: FRONT, area: LOWER, path: 'M329 743 C303 786 288 827 274 877 C258 944 262 1016 289 1079 C297 1096 305 1108 317 1115 C333 1093 341 1045 344 1024 C358 1054 365 1118 379 1144 C407 1127 418 1052 418 1004 C416 940 381 833 329 743 Z' },
    'flexores-cadera': { side: FRONT, area: LOWER, path: 'M323 705 C343 716 363 737 381 765 C400 792 423 800 433 814 C421 815 408 820 399 825 C379 800 367 777 354 756 C343 736 325 722 323 705 Z' },
    tensor: { side: FRONT, area: LOWER, path: 'M299 709 C310 703 319 710 320 723 C314 751 300 778 289 802 C281 785 284 753 299 709 Z' },
    aductores: { side: FRONT, area: LOWER, path: 'M388 772 C408 780 426 804 432 834 C445 898 437 961 416 1033 C409 998 408 974 396 941 C379 891 365 835 361 792 C369 794 378 780 388 772 Z' },
    'hombros-posteriores': { side: BACK, area: UPPER, path: 'M410 283 C387 255 353 248 329 264 C292 289 283 333 297 371 C311 359 328 346 347 323 C367 304 391 294 410 283 Z' },
    rotadores: { side: BACK, area: UPPER, path: 'M414 286 C395 294 373 308 354 329 C366 350 391 361 430 367 C444 345 435 306 414 286 Z' },
    romboides: { side: BACK, area: UPPER, path: 'M493 258 C466 256 439 266 413 280 C424 298 437 317 451 326 C468 310 484 297 497 287 Z' },
    'trapecio-superior': { side: BACK, area: UPPER, path: 'M504 151 C489 188 453 207 421 220 C397 233 385 241 373 253 C416 247 447 259 480 259 C497 245 500 203 504 151 Z' },
    'trapecio-medio': { side: BACK, area: UPPER, path: 'M501 243 C486 241 459 245 424 260 C455 266 480 282 498 303 Z' },
    'trapecio-inferior': { side: BACK, area: UPPER, path: 'M498 298 C480 289 456 275 433 278 C437 319 457 359 482 404 C491 425 500 449 506 473 C507 427 502 350 498 298 Z' },
    espalda: { side: BACK, area: UPPER, path: 'M456 370 C430 383 389 390 370 379 C364 417 382 449 402 478 C421 506 445 536 459 565 C470 582 485 590 501 595 C483 559 482 532 493 492 C494 474 483 453 473 433 C465 416 461 392 456 370 Z' },
    'redondo-mayor': { side: BACK, area: UPPER, path: 'M355 339 C383 338 403 354 414 368 L436 371 C416 387 387 389 375 382 C366 373 357 355 355 339 Z' },
    erectores: { side: BACK, area: UPPER, path: 'M502 435 C492 463 483 496 478 531 C472 570 482 608 501 630 C499 597 498 564 504 534 Z' },
    triceps: { side: BACK, area: UPPER, path: 'M351 345 C332 348 305 373 293 398 C283 421 280 458 287 483 C295 484 304 463 311 441 C314 461 317 486 327 493 C350 476 365 445 368 412 C370 384 361 363 351 345 Z' },
    gluteos: { side: BACK, area: LOWER, path: 'M505 690 C495 642 475 614 447 601 C420 581 389 601 373 631 C351 674 354 725 368 777 C382 791 405 780 433 781 C478 783 503 753 505 726 Z' },
    'gluteos-laterales': { side: BACK, area: LOWER, path: 'M400 564 C417 556 447 570 465 588 C449 592 431 588 416 593 C391 604 384 623 373 642 C366 613 378 580 400 564 Z' },
    isquios: { side: BACK, area: LOWER, path: 'M366 796 C388 779 415 784 437 782 C462 781 481 768 501 756 C507 793 496 849 483 890 C470 939 466 973 453 1026 C443 1050 430 1063 422 1064 C411 1039 413 1006 403 970 C391 1000 380 1018 375 1036 C369 1003 380 984 376 953 C364 911 348 856 352 826 C354 813 358 803 366 796 Z' },
    pantorrillas: { side: BACK, area: LOWER, path: 'M390 1023 C374 1055 354 1103 353 1148 C351 1185 365 1224 385 1236 C407 1230 411 1210 414 1190 C420 1213 433 1234 443 1222 C459 1205 469 1174 468 1146 C466 1098 451 1060 440 1044 C430 1053 420 1083 416 1112 C411 1071 405 1043 390 1023 Z' },
    soleo: { side: BACK, area: LOWER, path: 'M355 1168 C351 1202 359 1251 377 1293 C389 1320 395 1358 405 1361 C398 1300 397 1262 385 1237 C368 1226 358 1196 355 1168 Z' },
  };

  var ANATOMY_ALIASES = [
    [/pectoral.*clavicular/, 'pecho-clavicular'],
    [/deltoides anterior/, 'deltoides-anterior'],
    [/deltoides lateral|supraespinoso/, 'deltoides-lateral'],
    [/rotadores/, 'rotadores'],
    [/braquiorradial|antebrazo/, 'antebrazo'],
    [/^braquial$/, 'braquial'],
    [/serrato/, 'serrato'],
    [/oblicuo|transverso/, 'oblicuos'],
    [/flexores de cadera/, 'flexores-cadera'],
    [/tensor de la fascia/, 'tensor'],
    [/romboides/, 'romboides'],
    [/trapecio superior/, 'trapecio-superior'],
    [/trapecio inferior/, 'trapecio-inferior'],
    [/trapecio/, 'trapecio-medio'],
    [/redondo/, 'redondo-mayor'],
    [/erectores|lumbar/, 'erectores'],
    [/gluteo (medio|menor)/, 'gluteos-laterales'],
    [/soleo/, 'soleo'],
  ];
  function anatomyRegion(muscle) {
    var name = fold(muscle);
    var match = ANATOMY_ALIASES.find(function (item) { return item[0].test(name); });
    return match ? match[1] : regionFor(muscle);
  }

  var REGION_RULES = [
    [/isquio|femoral/, 'isquios'],
    [/gastrocnemio|soleo|pantorrill|gemelo/, 'pantorrillas'],
    [/aductor/, 'aductores'],
    [/gluteo|tensor de la fascia/, 'gluteos'],
    [/cuadriceps|flexores de cadera/, 'cuadriceps'],
    [/pectoral/, 'pecho'],
    [/deltoides posterior/, 'hombros-posteriores'],
    [/deltoides|supraespinoso|rotadores/, 'hombros'],
    [/triceps/, 'triceps'],
    [/biceps|braquial|braquiorradial|antebrazo/, 'biceps'],
    [/dorsal|romboides|trapecio|redondo|erectores|lumbar/, 'espalda'],
    [/abdominal|oblicuo|transverso|core|serrato/, 'abdomen'],
  ];
  function regionFor(muscle) {
    var key = fold(muscle);
    for (var i = 0; i < REGION_RULES.length; i++) if (REGION_RULES[i][0].test(key)) return REGION_RULES[i][1];
    return null;
  }

  // [[principales], [de apoyo]] → una tarjeta por zona. Si un músculo de apoyo cae en la zona de uno
  // principal, va en la misma tarjeta como «También: …» en vez de repetir la figura.
  function muscleCards(groups) {
    var cards = [];
    var byRegion = {};
    (groups || []).slice(0, 2).forEach(function (group, index) {
      (group || []).forEach(function (muscle) {
        var region = regionFor(muscle);
        var key = region || 'otro:' + fold(muscle);
        if (!byRegion[key]) {
          byRegion[key] = { region: region, muscles: [], support: [], primary: index === 0 };
          cards.push(byRegion[key]);
        }
        var card = byRegion[key];
        var list = index === 0 || !card.primary ? card.muscles : card.support;
        if (card.muscles.indexOf(muscle) === -1 && card.support.indexOf(muscle) === -1) list.push(muscle);
      });
    });
    return cards.sort(function (a, b) { return b.primary - a.primary; });
  }

  var ANATOMY_VIEWS = [
    {
      side: FRONT, title: 'Vista frontal', source: 'assets/anatomy/musculatura-frontal.webp',
      width: 887, height: 1774, axis: 886,
      frames: { full: [0, 0, 887, 1774], upper: [93, 220, 700, 600], lower: [89, 680, 710, 945] },
    },
    {
      side: BACK, title: 'Vista posterior', source: 'assets/anatomy/musculatura-posterior.webp',
      width: 1024, height: 1536, axis: 1020,
      frames: { full: [126, 0, 768, 1536], upper: [194, 166, 634, 544], lower: [187, 535, 646, 860] },
    },
  ];

  function anatomyViews(groups) {
    var views = [];
    (groups || []).slice(0, 2).forEach(function (labels, role) {
      (labels || []).forEach(function (label) {
        var region = anatomyRegion(label);
        var spec = ANATOMY_REGIONS[region];
        var side = spec && spec.side;
        var view = views.find(function (item) { return item.side === side; });
        if (!view) {
          view = { side: side, major: [], minor: [], marks: new Map() };
          views.push(view);
        }
        var names = role === 0 ? view.major : view.minor;
        if (!view.major.includes(label) && !names.includes(label)) names.push(label);
        if (spec && !view.marks.has(region)) view.marks.set(region, role);
      });
    });
    return views;
  }

  function anatomyFrame(views) {
    var areas = new Set();
    views.forEach(function (view) {
      view.marks.forEach(function (role, region) { areas.add(ANATOMY_REGIONS[region].area); });
    });
    return areas.size === 1 ? areas.values().next().value : 'full';
  }

  function anatomyCaption(view, type) {
    var caption = el(type, 'exd-anatomy-caption');
    [[view.major, 'Principal', 'is-major'], [view.minor, 'Apoyo', 'is-minor']].forEach(function (item) {
      if (!item[0].length) return;
      var row = el('div', 'exd-muscle-role ' + item[2]);
      row.append(el('strong', 'exd-muscle-role-label', item[1]), el('p', null, item[0].join(' · ')));
      caption.appendChild(row);
    });
    return caption;
  }

  function anatomyFigure(atlas, view, frame) {
    var figure = el('figure', 'exd-muscle-card exd-anatomy-view');
    figure.appendChild(el('h4', 'exd-orientation', atlas.title));
    var art = svgEl('svg', {
      class: 'exd-muscle-art', viewBox: frame.join(' '), width: frame[2], height: frame[3],
      role: 'img', 'aria-label': 'Músculos señalados en ' + atlas.title.toLowerCase(), focusable: 'false',
    });
    var source = svgEl('image', { width: atlas.width, height: atlas.height, preserveAspectRatio: 'none' });
    source.addEventListener('error', function () { art.remove(); }, { once: true });
    source.setAttribute('href', atlas.source);
    art.appendChild(source);
    // Si se comparte parte del contorno, el foco principal queda delante del de apoyo.
    [1, 0].forEach(function (role) {
      view.marks.forEach(function (weight, region) {
        if (weight !== role) return;
        var shape = svgEl('g', { class: 'exd-muscle-mark ' + (role === 0 ? 'is-major' : 'is-minor'), 'data-region': region });
        var path = ANATOMY_REGIONS[region].path;
        shape.append(svgEl('path', { d: path }),
          svgEl('path', { d: path, transform: 'translate(' + atlas.axis + ' 0) scale(-1 1)' }));
        art.appendChild(shape);
      });
    });
    var visual = el('div', 'exd-muscle-figure');
    visual.appendChild(art);
    figure.append(visual, anatomyCaption(view, 'figcaption'));
    return figure;
  }

  function renderAnatomy(host, groups) {
    var views = anatomyViews(groups);
    if (!views.length) return;
    var section = el('section', 'exd-section');
    section.appendChild(el('h3', 'exd-title', 'Músculos trabajados'));
    var grid = el('div', 'exd-muscle-views');
    var frame = anatomyFrame(views);
    ANATOMY_VIEWS.forEach(function (atlas) {
      var view = views.find(function (item) { return item.side === atlas.side; });
      if (view) grid.appendChild(anatomyFigure(atlas, view, atlas.frames[frame]));
    });
    section.appendChild(grid);
    var uncharted = views.find(function (item) { return !item.side; });
    if (uncharted) section.appendChild(anatomyCaption(uncharted, 'div'));
    host.appendChild(section);
  }

  /* ── Equipamiento ── */
  var ICONS = {
    barra: '<path d="M4 20h56"/><rect x="11" y="9" width="5" height="22" rx="1.5"/><rect x="17" y="12" width="4" height="16" rx="1.5"/><rect x="48" y="9" width="5" height="22" rx="1.5"/><rect x="43" y="12" width="4" height="16" rx="1.5"/>',
    mancuernas: '<path d="M22 20h20"/><rect x="13" y="11" width="9" height="18" rx="2.5"/><rect x="42" y="11" width="9" height="18" rx="2.5"/><path d="M9 15v10M55 15v10"/>',
    polea: '<path d="M12 4v32M6 36h14M12 6h13"/><circle cx="27" cy="9" r="3.5"/><path d="M29.5 12 44 29"/><path d="M39 32.5l10-7"/>',
    maquina: '<rect x="8" y="5" width="13" height="30" rx="2"/><path d="M8 12h13M8 18h13M8 24h13"/><path d="M21 9h7M28 9v26"/><path d="M28 24h16l8 11"/><path d="M44 24V12"/>',
    smith: '<path d="M14 4v32M50 4v32M8 36h12M44 36h12"/><path d="M6 17h52"/><rect x="18" y="12" width="4" height="10" rx="1"/><rect x="42" y="12" width="4" height="10" rx="1"/>',
    banco: '<rect x="8" y="14" width="44" height="6" rx="3"/><path d="M15 20v14M45 20v14M10 34h10M40 34h10"/>',
    'banco-inclinado': '<path d="M10 24h18"/><path d="M28 24 46 8"/><path d="M14 24v10M32 24v10M9 34h28"/><path d="M42 12l-2 22"/>',
    dominadas: '<path d="M4 8h56"/><path d="M12 8v28M52 8v28M6 36h12M46 36h12"/><path d="M24 8v6M40 8v6"/>',
    'dominadas-asistidas': '<rect x="7" y="8" width="13" height="28" rx="2"/><path d="M7 18h13M7 23h13M7 28h13M20 9h11V4h24M47 4v6h8M31 4v32h22M31 28h13"/><rect x="28" y="18" width="20" height="5" rx="2"/>',
    paralelas: '<path d="M6 14h22M36 14h22"/><path d="M10 14v22M24 14v22M40 14v22M54 14v22"/>',
    liga: '<path d="M8 20c0-7 11-11 24-11s24 4 24 11-11 11-24 11S8 27 8 20z"/><path d="M14 20c0-4 8-6 18-6s18 2 18 6"/>',
    corporal: '<circle cx="32" cy="7" r="4"/><path d="M32 12v13M22 16l10 3 10-3M32 25l-7 11M32 25l7 11"/>',
    escalon: '<rect x="10" y="19" width="44" height="9" rx="2.5"/><path d="M16 28v6M48 28v6M12 34h8M44 34h8"/>',
    rack: '<path d="M12 4v32M52 4v32M6 36h12M46 36h12"/><path d="M12 7h40"/><path d="M12 19h5v-3M52 19h-5v-3"/><path d="M12 26h40"/>',
    colchoneta: '<rect x="6" y="24" width="38" height="9" rx="4.5"/><circle cx="48" cy="24" r="9"/><circle cx="48" cy="24" r="3.5"/>',
    cajon: '<rect x="16" y="12" width="32" height="24" rx="2"/><path d="M16 20h32"/>',
  };
  var EQUIPMENT_TYPES = {
    barra: { label: 'Barra y discos', photo: 'barra-y-discos' },
    'barra-z': { label: 'Barra Z', photo: 'barra-z', icon: 'barra' },
    mancuernas: { label: 'Mancuernas', photo: 'mancuernas' },
    kettlebell: { label: 'Kettlebell', photo: 'kettlebell', icon: 'mancuernas' },
    polea: { label: 'Polea', photo: 'estacion-de-poleas' },
    'manilla-individual-polea': { label: 'Manilla individual para polea', photo: 'manilla-individual-polea', icon: 'polea' },
    'barra-corta-polea': { label: 'Barra corta recta para polea', photo: 'barra-corta-polea', icon: 'polea' },
    'cuerda-polea': { label: 'Cuerda para polea', photo: 'cuerda-polea', icon: 'polea' },
    'tobillera-polea': { label: 'Tobillera para polea', photo: 'tobillera-polea', icon: 'polea' },
    maquina: { label: 'Máquina' },
    smith: { label: 'Máquina Smith', photo: 'maquina-smith' },
    banco: { label: 'Banco', photo: 'banco-ajustable' },
    'banco-plano': { label: 'Banco plano', photo: 'banco-plano-gimnasio', icon: 'banco' },
    'banco-inclinado': { label: 'Banco inclinado', photo: 'banco-ajustable' },
    'banco-con-soportes': { label: 'Banco con soportes', photo: 'banco-con-soportes', icon: 'banco' },
    'banco-inclinado-con-soportes': { label: 'Banco inclinado con soportes', photo: 'banco-inclinado-con-soportes', icon: 'banco-inclinado' },
    'banco-hiperextensiones': { label: 'Banco de hiperextensiones', photo: 'banco-hiperextensiones', icon: 'banco-inclinado' },
    'banco-predicador': { label: 'Banco predicador', photo: 'banco-predicador', icon: 'banco-inclinado' },
    dominadas: { label: 'Barra de dominadas', photo: 'barra-dominadas' },
    paralelas: { label: 'Paralelas', photo: 'barras-paralelas' },
    liga: { label: 'Banda elástica', photo: 'banda-elastica' },
    'cinturon-lastre': { label: 'Cinturón de lastre', photo: 'cinturon-lastre', icon: 'liga' },
    corporal: { label: 'Peso corporal' },
    escalon: { label: 'Escalón', photo: 'escalon-gimnasio' },
    rack: { label: 'Rack', photo: 'rack-gimnasio' },
    colchoneta: { label: 'Colchoneta', photo: 'colchoneta' },
    cajon: { label: 'Cajón', photo: 'cajon-gimnasio' },
    'cajon-bajo': { label: 'Cajón bajo', photo: 'cajon-bajo-gimnasio', icon: 'escalon' },
    'barra-baja': { label: 'Barra baja en rack o Smith', photo: 'barra-baja-gimnasio', icon: 'rack' },
    'dominadas-asistidas': { label: 'Máquina de dominadas asistidas', photo: 'maquina-dominadas-asistidas' },
    'maquina-hack': { label: 'Máquina hack', photo: 'maquina-hack' },
    'maquina-pendular': { label: 'Máquina pendular', photo: 'maquina-pendular' },
    'maquina-belt-squat': { label: 'Máquina belt squat', photo: 'maquina-belt-squat' },
    'prensa-piernas': { label: 'Prensa de piernas', photo: 'prensa-piernas', icon: 'maquina' },
    'maquina-extension-cuadriceps': { label: 'Máquina de extensión de cuádriceps', photo: 'maquina-extension-cuadriceps' },
    'maquina-curl-femoral': { label: 'Máquina de curl femoral', photo: 'maquina-curl-femoral' },
    'maquina-hip-thrust': { label: 'Máquina de hip thrust', photo: 'maquina-hip-thrust' },
    'maquina-aductores-abductores': { label: 'Máquina de aductores y abductores', photo: 'maquina-aductores-abductores' },
    'maquina-remo': { label: 'Máquina de remo', photo: 'maquina-remo' },
    'maquina-remo-t-con-apoyo': { label: 'Máquina de remo T con apoyo de pecho', photo: 'maquina-remo-t-con-apoyo' },
    'maquina-peck-deck': { label: 'Máquina peck deck', photo: 'maquina-peck-deck' },
    'maquina-press-pecho': { label: 'Máquina de press de pecho', photo: 'maquina-press-pecho' },
    'maquina-press-hombros': { label: 'Máquina de press de hombros', photo: 'maquina-press-hombros' },
    'maquina-crunch-abdominal': { label: 'Máquina de crunch abdominal', photo: 'maquina-crunch-abdominal' },
    'maquina-curl-predicador': { label: 'Máquina de curl predicador', photo: 'maquina-curl-predicador', icon: 'maquina' },
    'bicicleta-estatica': { label: 'Bicicleta estática', photo: 'bicicleta-estatica', icon: 'maquina' },
    'cinta-de-correr': { label: 'Cinta de correr', photo: 'cinta-de-correr', icon: 'maquina' },
    'eliptica': { label: 'Elíptica', photo: 'eliptica', icon: 'maquina' },
    'remo-ergometro': { label: 'Remo ergómetro', photo: 'remo-ergometro', icon: 'maquina' },
    'escaladora': { label: 'Escaladora', photo: 'escaladora', icon: 'maquina' },
    'rueda-abdominal': { label: 'Rueda abdominal', photo: 'rueda-abdominal', icon: 'mancuernas' },
    'cuerda-de-saltar': { label: 'Cuerda de saltar', photo: 'cuerda-de-saltar', icon: 'liga' },
    'fondera': { label: 'Fondera con apoyo de antebrazos', photo: 'fondera', icon: 'paralelas' },
    'agarre-v-polea': { label: 'Agarre en V para polea', photo: 'agarre-v-polea', icon: 'polea' },
    'barra-larga-polea': { label: 'Barra larga para polea', photo: 'barra-larga-polea', icon: 'barra' },
    'maquina-curl-acostado': { label: 'Máquina de curl femoral acostado', photo: 'maquina-curl-acostado', icon: 'maquina' },
    'maquina-gemelos': { label: 'Máquina de gemelos de pie', photo: 'maquina-gemelos', icon: 'maquina' },
    'maquina-patada-gluteo': { label: 'Máquina de patada de glúteo', photo: 'maquina-patada-gluteo', icon: 'maquina' },
    'maquina-jalon': { label: 'Máquina de jalón al pecho', photo: 'maquina-jalon', icon: 'maquina' },
    'suspension': { label: 'Correas de suspensión', photo: 'suspension', icon: 'liga' },
    'maquina-pullover': { label: 'Máquina de pull over', photo: 'maquina-pullover', icon: 'maquina' },
    'maquina-press-inclinado': { label: 'Máquina de press inclinado', photo: 'maquina-press-inclinado', icon: 'maquina' },
    'maquina-laterales': { label: 'Máquina de elevaciones laterales', photo: 'maquina-laterales', icon: 'maquina' },
    'maquina-fondos': { label: 'Máquina de fondos sentado', photo: 'maquina-fondos', icon: 'maquina' },
  };
  var item = function (type, label) { return [type, label || EQUIPMENT_TYPES[type].label]; };
  var EQUIPMENT = {
    'vuelos laterales con banda': [item('liga')],
    'caminata lateral con banda': [item('liga', 'Minibanda')],
    'press con mancuernas en el suelo': [item('mancuernas'), item('colchoneta')],
    'elevacion lateral': [item('corporal')],
    'elevacion de talon unilateral': [item('corporal')],
    'remo inclinado con codos abiertos': [item('mancuernas')],
    'pullover en el suelo': [item('mancuernas', 'Mancuerna'), item('colchoneta')],
    'elevacion en t boca abajo': [item('corporal'), item('colchoneta')],
    'curl supino con mancuernas': [item('mancuernas')],
    'zancada hacia atras': [item('corporal')],
    'puente de gluteos unilateral': [item('corporal'), item('colchoneta')],
    'caminata de talones en puente': [item('corporal'), item('colchoneta')],
    'sentadilla': [item('corporal')],
    'sentadilla bulgara': [item('mancuernas'), item('banco')],
    'sentadilla bulgara con barra': [item('barra'), item('banco')],
    'sentadilla goblet': [item('mancuernas', 'Mancuerna (opción)'), item('kettlebell', 'Kettlebell (opción)')],
    'sentadilla hack': [item('maquina-hack')],
    'sentadilla pendular': [item('maquina-pendular')],
    'sentadilla con barra': [item('barra'), item('rack')],
    'sentadilla belt squat': [item('maquina-belt-squat')],
    'sentadilla en smith': [item('smith')],
    'sentadilla sumo en smith': [item('smith')],
    'sentadilla sumo con mancuerna': [item('mancuernas', 'Mancuerna')],
    'peso muerto': [item('barra')],
    'peso muerto rumano': [item('barra')],
    'hiperextensiones': [item('banco-hiperextensiones')],
    'prensa de piernas': [item('prensa-piernas')],
    'extension de cuadriceps': [item('maquina-extension-cuadriceps')],
    'curl femoral': [item('maquina-curl-femoral')],
    'zancadas': [item('mancuernas')],
    'step up': [item('escalon', 'Escalón de gimnasio o cajón bajo')],
    'step up con mancuernas': [item('mancuernas'), item('escalon', 'Escalón de gimnasio o cajón bajo')],
    'step up en maquina': [item('smith'), item('escalon', 'Escalón de gimnasio o cajón bajo')],
    'step up en polea': [item('polea', 'Polea baja'), item('manilla-individual-polea'), item('escalon', 'Escalón de gimnasio o cajón bajo')],
    'hip thrust en maquina': [item('maquina-hip-thrust')],
    'hip thrust en barra': [item('barra'), item('banco')],
    'elevacion de talones': [item('mancuernas'), item('escalon')],
    'elevacion de piernas en barra': [item('dominadas')],
    'elevacion de piernas en fonderas': [item('paralelas', 'Fonderas o paralelas')],
    'aductor': [item('maquina-aductores-abductores', 'Máquina de aductores')],
    'abductor': [item('maquina-aductores-abductores', 'Máquina de abductores')],
    'dominadas': [item('dominadas')],
    'dominadas supinas': [item('dominadas')],
    'mantencion isometrica de dominadas': [item('dominadas')],
    'dominadas australianas': [item('barra-baja')],
    'mantencion isometrica de dominadas australianas': [item('barra-baja')],
    'negativa de dominadas asistida': [item('dominadas-asistidas')],
    'dominadas contra liga': [item('dominadas'), item('liga'), item('cinturon-lastre')],
    'dominadas pin': [item('rack'), item('barra', 'Barra recta'), item('cajon')],
    'muscle up': [item('dominadas')],
    'jalon al pecho': [item('polea', 'Polea alta'), item('barra-larga-polea')],
    'jalon al pecho unilateral': [item('polea', 'Polea alta'), item('manilla-individual-polea')],
    'jalon al pecho agarre supino': [item('polea', 'Polea alta'), item('barra-corta-polea')],
    'remo con barra': [item('barra')],
    'remo con mancuerna': [item('mancuernas', 'Mancuerna'), item('banco')],
    'remo en maquina': [item('maquina-remo')],
    'remo unilateral en maquina': [item('maquina-remo')],
    'remo unilateral en polea': [item('polea', 'Polea baja'), item('manilla-individual-polea')],
    'remo t': [item('maquina-remo-t-con-apoyo')],
    'pull over': [item('polea', 'Polea alta')],
    'face pull': [item('polea'), item('cuerda-polea')],
    'peck deck': [item('maquina-peck-deck')],
    'press pecho en maquina': [item('maquina-press-pecho')],
    'press inclinado en smith': [item('smith'), item('banco-inclinado')],
    'cruce de poleas': [item('polea', 'Poleas')],
    'press banca': [item('barra'), item('banco-con-soportes')],
    'press banca con mancuernas': [item('mancuernas'), item('banco')],
    'press banca inclinado': [item('barra'), item('banco-inclinado-con-soportes')],
    'press banca inclinado con mancuernas': [item('mancuernas'), item('banco-inclinado')],
    'aperturas pecho': [item('mancuernas'), item('banco')],
    'fondos': [item('paralelas')],
    'fondos en paralelas': [item('paralelas')],
    'press militar': [item('barra'), item('rack')],
    'press militar en maquina': [item('maquina-press-hombros')],
    'press militar unilateral': [item('mancuernas', 'Mancuerna'), item('banco', 'Banco con respaldo')],
    'press militar con mancuernas': [item('mancuernas'), item('banco', 'Banco con respaldo')],
    'vuelos laterales en polea': [item('polea', 'Polea baja')],
    'vuelos laterales con mancuernas': [item('mancuernas')],
    'curl biceps': [item('mancuernas')],
    'curl martillo': [item('mancuernas')],
    'curl biceps banco inclinado': [item('mancuernas'), item('banco-inclinado')],
    'curl biceps en barra': [item('barra', 'Barra')],
    'curl biceps predicador': [item('banco-predicador'), item('barra-z')],
    'curl biceps predicador con mancuerna': [item('banco-predicador'), item('mancuernas', 'Mancuerna')],
    'curl biceps bayesian': [item('polea', 'Polea baja')],
    'curl biceps en polea con cajon bajo': [item('polea', 'Polea baja'), item('barra-corta-polea'), item('cajon-bajo')],
    'extension triceps': [item('polea', 'Polea alta')],
    'jm press con barra': [item('barra'), item('banco-con-soportes')],
    'jm press en smith': [item('smith'), item('banco-plano')],
    'katana de triceps': [item('polea'), item('cuerda-polea')],
    'press frances': [item('barra-z'), item('banco')],
    'patada de gluteo': [item('polea', 'Polea baja'), item('tobillera-polea')],
    'plancha': [item('corporal'), item('colchoneta')],
    'crunch abdominal con mancuerna': [item('mancuernas', 'Mancuerna'), item('colchoneta')],
    'crunch abdominal en polea': [item('polea'), item('cuerda-polea')],
    'crunch abdominal en maquina': [item('maquina-crunch-abdominal')],
    'flexiones': [item('corporal')],
    'burpees': [item('corporal')],
    'remo con banda elastica': [item('liga')],
    'face pull con banda elastica': [item('liga')],
    'extension de triceps con banda elastica': [item('liga')],
    'curl predicador en maquina': [item('maquina-curl-predicador')],
    'dominadas lastradas': [item('dominadas'), item('cinturon-lastre')],
    'remo agarre abierto': [item('polea', 'Polea baja'), item('barra-larga-polea')],
    'remo en polea': [item('polea', 'Polea baja'), item('agarre-v-polea')],
    'fondos lastrados': [item('paralelas'), item('cinturon-lastre')],
    'elevacion de talones en prensa': [item('prensa-piernas')],
    'elevacion de rodillas en fondera': [item('fondera')],
    'plancha lateral': [item('corporal'), item('colchoneta')],
    'rueda abdominal': [item('rueda-abdominal'), item('colchoneta')],
    'dead bug': [item('corporal'), item('colchoneta')],
    'crunch en el suelo': [item('corporal'), item('colchoneta')],
    'bicicleta estatica': [item('bicicleta-estatica')],
    'caminata inclinada en cinta': [item('cinta-de-correr')],
    'trote en cinta': [item('cinta-de-correr')],
    'eliptica': [item('eliptica')],
    'remo ergometro': [item('remo-ergometro')],
    'escaladora': [item('escaladora')],
    'caminata': [item('corporal')],
    'trote': [item('corporal')],
    'saltar la cuerda': [item('cuerda-de-saltar')],
    'jumping jacks': [item('corporal')],
    'peso muerto con mancuernas': [item('mancuernas')],
    'peso muerto rumano con mancuernas': [item('mancuernas')],
    'peso muerto rumano en maquina': [item('smith', 'Máquina Smith (opción)')],
    'curl inverso': [item('barra-z', 'Barra Z (opción)'), item('barra', 'Barra (opción)')],
    'curl biceps predicador unilateral con mancuernas': [item('banco-predicador'), item('mancuernas', 'Mancuerna')],
    'extension de cuadriceps unilateral': [item('maquina-extension-cuadriceps')],
    'curl femoral acostado': [item('maquina-curl-acostado')],
    'puente de gluteos con carga': [item('mancuernas', 'Mancuerna'), item('colchoneta')],
    'elevacion de talones en maquina': [item('maquina-gemelos')],
    'aduccion de cadera en polea': [item('polea', 'Polea baja'), item('tobillera-polea')],
    'abduccion de cadera en polea': [item('polea', 'Polea baja'), item('tobillera-polea')],
    'patada de gluteo en maquina': [item('maquina-patada-gluteo')],
    'jalon al pecho en maquina': [item('maquina-jalon')],
    'remo invertido en trx': [item('suspension')],
    'mantencion isometrica de dominadas con banda': [item('dominadas'), item('liga')],
    'jalon unilateral en maquina': [item('maquina-jalon')],
    'pull over en maquina': [item('maquina-pullover')],
    'muscle up asistido con banda': [item('dominadas'), item('liga')],
    'press inclinado en maquina': [item('maquina-press-inclinado')],
    'fondos asistidos en maquina': [item('dominadas-asistidas', 'Máquina de fondos asistidos')],
    'elevaciones laterales en maquina': [item('maquina-laterales')],
    'curl biceps en polea': [item('polea', 'Polea baja'), item('barra-corta-polea')],
    'curl martillo con cuerda en polea': [item('polea', 'Polea baja'), item('cuerda-polea')],
    'triceps en maquina de fondos': [item('maquina-fondos')],
    'extension de triceps con cuerda': [item('polea', 'Polea alta'), item('cuerda-polea')],
    'press banca con agarre cerrado': [item('barra'), item('banco-con-soportes')],
    'extension de triceps sobre la cabeza en polea': [item('polea', 'Polea baja'), item('cuerda-polea')],
    'plancha con antebrazos sobre banco': [item('banco-plano')],
  };
  var EQUIPMENT_RULES = [
    [/smith/, 'smith'], [/polea|jalon/, 'polea'], [/maquina/, 'maquina'], [/banda|liga/, 'liga'],
    [/mancuerna/, 'mancuernas'], [/dominada/, 'dominadas'], [/fondos|fonderas|paralelas/, 'paralelas'], [/barra/, 'barra'],
  ];
  // Sin dato propio, se deduce del nombre; si el nombre no lo dice, no se adivina.
  function equipmentFor(name) {
    var key = fold(name).replace(/[-‐‑–—]/g, ' ').replace(/\s+/g, ' ').replace(/^step\s*up(?=\s|$)/, 'step up');
    key = jmPressKey(key);
    if (Object.hasOwn(EQUIPMENT, key)) return EQUIPMENT[key];
    var found = [];
    EQUIPMENT_RULES.forEach(function (rule) {
      if (rule[0].test(key) && !found.some(function (entry) { return entry[0] === rule[1]; })) found.push(item(rule[1]));
    });
    return found.slice(0, 2);
  }
  function equipmentIcon(type) {
    var art = svgEl('svg', { viewBox: '0 0 64 40', class: 'exd-equipment-icon', 'aria-hidden': 'true', focusable: 'false' });
    var icon = EQUIPMENT_TYPES[type].icon || type;
    art.innerHTML = ICONS[icon] || (type.startsWith('maquina-') ? ICONS.maquina : ICONS.corporal);
    return art;
  }

  function equipmentPhotoPath(type) {
    var photo = EQUIPMENT_TYPES[type]?.photo;
    return photo ? 'assets/equipment/' + photo + '.webp' : '';
  }

  function equipmentCard(entry) {
    var card = el('figure', 'exd-equipment-card');
    var frame = el('div', 'exd-equipment-art');
    var type = entry[0], label = entry[1];
    frame.appendChild(equipmentIcon(type));
    card.append(frame, el('figcaption', null, label));
    var photo = equipmentPhotoPath(type);
    if (photo) {
      var image = el('img', 'exd-equipment-photo');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.style.visibility = 'hidden';
      image.addEventListener('load', function () { image.style.removeProperty('visibility'); }, { once: true });
      image.addEventListener('error', function () {
        image.remove();
        card.classList.remove('has-photo');
      }, { once: true });
      card.classList.add('has-photo');
      frame.appendChild(image);
      image.src = photo;
    }
    return card;
  }

  /* ── Pestaña Resumen ── */
  function stat(label, value, detail) {
    var tile = el('div', 'exd-stat');
    tile.append(el('span', 'exd-stat-label', label), el('strong', 'exd-stat-value', value));
    if (detail) tile.appendChild(el('span', 'exd-stat-detail', detail));
    return tile;
  }

  function chart(result) {
    var points = result.points.slice(-12);
    var unit = result.weighted ? ' kg' : ' reps';
    var box = el('section', 'exd-card exd-chart');
    var head = el('div', 'exd-card-head');
    head.appendChild(el('h4', null, result.weighted ? 'Mejor peso por sesión' : 'Más repeticiones por sesión'));
    if (points.length > 1) {
      var change = points[points.length - 1].value - points[0].value;
      var trend = el('span', 'exd-trend' + (change > 0 ? ' up' : change < 0 ? ' down' : ''),
        (change > 0 ? '+' : '') + format(change) + unit);
      trend.title = 'Desde la primera sesión del gráfico';
      head.appendChild(trend);
    }
    box.appendChild(head);
    var W = 320, H = 120, padX = 14, top = 14, bottom = 22;
    var values = points.map(function (point) { return point.value; });
    var low = Math.min.apply(null, values), high = Math.max.apply(null, values);
    if (high === low) { low -= 1; high += 1; }
    var span = high - low;
    low -= span * 0.15; high += span * 0.15;
    var x = function (i) { return points.length === 1 ? W / 2 : padX + i * (W - padX * 2) / (points.length - 1); };
    var y = function (value) { return top + (high - value) * (H - top - bottom) / (high - low); };
    var graph = svgEl('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'exd-chart-svg', role: 'img' });
    graph.setAttribute('aria-label', points.map(function (point) {
      return sessionLabel(point.session) + ': ' + format(point.value) + unit;
    }).join('. '));
    [0.25, 0.5, 0.75].forEach(function (fraction) {
      var lineY = top + fraction * (H - top - bottom);
      graph.appendChild(svgEl('line', { x1: 0, x2: W, y1: lineY, y2: lineY, class: 'exd-chart-grid' }));
    });
    if (points.length > 1) {
      var line = points.map(function (point, i) { return (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(point.value).toFixed(1); }).join(' ');
      graph.appendChild(svgEl('path', { d: line + ' L' + x(points.length - 1).toFixed(1) + ' ' + (H - bottom) + ' L' + x(0).toFixed(1) + ' ' + (H - bottom) + ' Z', class: 'exd-chart-area' }));
      graph.appendChild(svgEl('path', { d: line, class: 'exd-chart-line' }));
    }
    points.forEach(function (point, i) {
      var last = i === points.length - 1;
      graph.appendChild(svgEl('circle', { cx: x(i), cy: y(point.value), r: last ? 4.5 : 3, class: 'exd-chart-dot' + (last ? ' last' : '') }));
      if (i === 0 || last) {
        var label = svgEl('text', { x: x(i), y: H - 6, class: 'exd-chart-label', 'text-anchor': points.length === 1 ? 'middle' : i === 0 ? 'start' : 'end' });
        label.textContent = 'S' + point.session.week + (point.session.quarter > 1 ? ' T' + point.session.quarter : '');
        graph.appendChild(label);
        var value = svgEl('text', { x: x(i), y: Math.max(11, y(point.value) - 9), class: 'exd-chart-value', 'text-anchor': points.length === 1 ? 'middle' : i === 0 ? 'start' : 'end' });
        value.textContent = format(point.value) + unit;
        graph.appendChild(value);
      }
    });
    box.appendChild(graph);
    if (result.points.length > points.length) box.appendChild(el('p', 'exd-note', 'Últimas ' + points.length + ' sesiones.'));
    return box;
  }

  function renderSummary(host, plans, name) {
    host.replaceChildren();
    var sessions = history(plans, name);
    var title = el('h3', 'exd-title', 'Tus marcas');
    host.appendChild(title);
    if (!sessions.length) {
      var empty = el('div', 'exd-empty');
      empty.append(el('strong', null, 'Aún no hay registros de este ejercicio'),
        el('p', null, 'Cuando completes series aparecerán aquí tu mejor peso, tus repeticiones y cómo vas progresando.'));
      host.appendChild(empty);
      return;
    }
    var result = stats(sessions);
    var grid = el('div', 'exd-stats');
    if (result.weighted) {
      grid.append(
        stat('Mejor peso', format(result.bestKg) + ' kg', result.bestKgReps ? '× ' + result.bestKgReps + (result.bestKgReps === 1 ? ' rep' : ' reps') : ''),
        stat('1RM estimado', result.best1rm ? format(result.best1rm) + ' kg' : '—', 'Fórmula de Epley'),
        stat('Sesiones', format(result.sessions, 0), result.sets + (result.sets === 1 ? ' serie' : ' series')),
        stat('Volumen total', format(Math.round(result.volume), 0) + ' kg', 'Peso × repeticiones'));
    } else {
      grid.append(
        stat('Más reps', result.maxReps ? format(result.maxReps, 0) : '—', 'En una serie'),
        stat('Reps totales', format(result.reps, 0), ''),
        stat('Sesiones', format(result.sessions, 0), ''),
        stat('Series', format(result.sets, 0), ''));
    }
    host.appendChild(grid);
    if (result.points.length) host.appendChild(chart(result));
    var recent = el('section', 'exd-card exd-recent');
    recent.appendChild(el('h4', null, 'Últimas sesiones'));
    var list = el('ul', 'exd-sessions');
    sessions.slice(-4).reverse().forEach(function (session) {
      var row = el('li');
      var sets = el('span', 'exd-session-sets');
      session.sets.forEach(function (set) { sets.appendChild(el('span', 'exd-chip', setLabel(set))); });
      row.append(el('strong', null, sessionLabel(session)), sets);
      list.appendChild(row);
    });
    recent.appendChild(list);
    host.appendChild(recent);
    host.appendChild(el('p', 'exd-note', 'Solo series completadas, sin calentamientos.'));
  }

  /* ── Pestaña Guía ── */
  function renderGuide(host, options) {
    host.replaceChildren();
    var info = options.info;
    if (info && info.tips && info.tips.length) {
      var technique = el('section', 'exd-section');
      technique.appendChild(el('h3', 'exd-title', 'Cómo se hace'));
      var steps = el('ol', 'exd-steps');
      info.tips.forEach(function (text) { steps.appendChild(el('li', null, text)); });
      technique.appendChild(steps);
      if (options.videoUrl) {
        var video = el('a', 'exd-video-link');
        video.href = options.videoUrl;
        video.target = '_blank';
        video.rel = 'noopener noreferrer';
        video.innerHTML = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5,3 19,12 5,21"/></svg>';
        video.appendChild(document.createTextNode(' ' + (options.videoLabel || 'Ver la técnica en video')));
        if (options.playVideo) {
          video.setAttribute('aria-haspopup', 'dialog');
          video.onclick = options.playVideo;
        }
        technique.appendChild(video);
      }
      host.appendChild(technique);
    }
    if (info && info.errores && info.errores.length) {
      var mistakes = el('section', 'exd-section');
      mistakes.appendChild(el('h3', 'exd-title exd-title-errors', 'Errores frecuentes'));
      var list = el('ul', 'exd-errors');
      info.errores.forEach(function (text) { list.appendChild(el('li', null, text)); });
      mistakes.appendChild(list);
      host.appendChild(mistakes);
    }
    renderAnatomy(host, options.muscles);
    var equipment = equipmentFor(options.name);
    if (equipment.length) {
      var gear = el('section', 'exd-section');
      gear.appendChild(el('h3', 'exd-title', 'Equipamiento'));
      var row = el('div', 'exd-cards');
      equipment.forEach(function (entry) { row.appendChild(equipmentCard(entry)); });
      gear.appendChild(row);
      host.appendChild(gear);
    }
    if (!host.children.length) {
      host.appendChild(el('p', 'exd-note', 'Aún no hay una guía para este ejercicio. Pídele a tu entrenador que te muestre la técnica.'));
    }
  }

  root.SLABExerciseDetail = {
    history: history, stats: stats, muscleCards: muscleCards, regionFor: regionFor, equipmentFor: equipmentFor, equipmentPhotoPath: equipmentPhotoPath,
    renderSummary: renderSummary, renderGuide: renderGuide,
  };
})(typeof window !== 'undefined' ? window : globalThis);
