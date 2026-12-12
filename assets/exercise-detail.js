/* Ficha del ejercicio en dos pestañas.
   Resumen: foto, video y las marcas del cliente (mejor peso, 1RM estimado, repeticiones, progreso).
   Guía: técnica, errores frecuentes, músculos trabajados (sobre la figura anatómica de la app) y equipamiento. */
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

  function history(plans, name) {
    var target = fold(name);
    var sessions = [];
    if (!target || !plans) return sessions;
    Object.keys(plans).map(Number).filter(Number.isFinite).forEach(function (quarter) {
      ['gimnasio', 'casa'].forEach(function (mode) {
        var data = (plans[quarter] || {})[mode] || {};
        for (var m = 1; m <= 3; m++) for (var w = 1; w <= 4; w++) for (var d = 1; d <= 5; d++) {
          var list = data['m' + m + 'w' + w + 'd' + d];
          if (!Array.isArray(list)) continue;
          list.forEach(function (exercise) {
            if (!exercise || fold(exercise.nombre) !== target) return;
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

  /* ── Músculos: cada zona usa una figura del atlas anatómico (1200 × 600, 4 × 2 figuras de 300 px)
     recortada y ampliada. Cuando una zona no tiene figura propia, se marca
     sobre una figura sin esa zona resaltada. ── */
  var ART_RATIO = 0.75;
  // Vientre muscular: dos puntas y ancho máximo `half` (coordenadas de la figura, 300 × 300).
  function spindle(cx, top, bottom, half, bend) {
    var c = half / 0.75, h = bottom - top;
    return 'M' + cx + ' ' + top + 'C' + (cx + c) + ' ' + (top + h * 0.2) + ' ' + (cx + c + bend) + ' ' + (bottom - h * 0.3) + ' ' + (cx + bend) + ' ' + bottom +
      'C' + (cx - c + bend) + ' ' + (bottom - h * 0.3) + ' ' + (cx - c) + ' ' + (top + h * 0.2) + ' ' + cx + ' ' + top + 'Z';
  }
  // La misma forma al otro lado del cuerpo, centrado en x = 150.
  function both(make) { return [make(1), make(-1)]; }
  var side = function (sign, x) { return 150 + sign * (x - 150); };
  var REGIONS = {
    espalda:    { tile: [0, 0], crop: [150, 78, 135], posterior: true },
    pecho:      { tile: [1, 0], crop: [150, 66, 115] },
    cuadriceps: { tile: [2, 0], crop: [150, 168, 125] },
    gluteos:    { tile: [3, 0], crop: [150, 132, 105], posterior: true },
    triceps:    { tile: [0, 1], crop: [150, 84, 140], posterior: true },
    biceps:     { tile: [1, 1], crop: [150, 84, 140] },
    hombros:    { tile: [2, 1], crop: [150, 62, 135] },
    abdomen:    { tile: [3, 1], crop: [150, 98, 115] },
    // La región posterior del deltoides se ve desde atrás, por encima del tríceps.
    'hombros-posteriores': { tile: [3, 0], crop: [150, 65, 118], posterior: true, marks: both(function (s) {
      var x = function (value) { return side(s, value); };
      return 'M' + x(130) + ' 46C' + x(121) + ' 46 ' + x(114) + ' 49 ' + x(111) + ' 56C' + x(108) + ' 61 ' + x(109) + ' 67 ' + x(112) + ' 72C' + x(119) + ' 68 ' + x(126) + ' 58 ' + x(130) + ' 46Z';
    }) },
    // Isquiotibiales: bíceps femoral (afuera) y semitendinoso/semimembranoso (adentro), vista posterior.
    isquios:    { tile: [0, 1], crop: [150, 172, 100], posterior: true, marks: [].concat(
      both(function (s) { return spindle(side(s, 124.5), 148, 196, 5.6, -s); }),
      both(function (s) { return spindle(side(s, 135), 146, 194, 5.2, s); })) },
    // Gemelos: cabeza lateral (más alta) y medial (más baja), vista posterior.
    pantorrillas: { tile: [0, 1], crop: [150, 224, 95], posterior: true, marks: [].concat(
      both(function (s) { return spindle(side(s, 119.5), 203, 238, 4.4, 0); }),
      both(function (s) { return spindle(side(s, 128.5), 205, 244, 5.2, 0); })) },
    // Aductores: abanico en la cara interna del muslo, vista frontal.
    aductores:  { tile: [1, 0], crop: [150, 166, 90], marks: both(function (s) {
      var x = function (value) { return side(s, value); };
      return 'M' + x(148) + ' 144C' + x(149) + ' 160 ' + x(146) + ' 178 ' + x(142) + ' 190C' + x(138) + ' 178 ' + x(135) + ' 162 ' + x(137) + ' 148Q' + x(142) + ' 142 ' + x(148) + ' 144Z';
    }) },
  };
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

  var artId = 0;
  function muscleArt(region) {
    var spec = REGIONS[region];
    var art = svgEl('svg', { class: 'exd-muscle-art', focusable: 'false', preserveAspectRatio: 'xMidYMid slice' });
    if (!spec || !root.SLAB_MUSCLE_ATLAS) {
      art.setAttribute('aria-hidden', 'true');
      art.setAttribute('viewBox', '0 0 40 30');
      art.appendChild(svgEl('circle', { cx: 20, cy: 15, r: 7, class: 'exd-muscle-dot' }));
      return art;
    }
    art.setAttribute('role', 'img');
    art.setAttribute('aria-label', 'Ilustración anatómica, vista ' + (spec.posterior ? 'posterior' : 'frontal'));
    var x0 = spec.tile[0] * 300, y0 = spec.tile[1] * 300;
    var width = spec.crop[2], height = width * ART_RATIO;
    art.setAttribute('viewBox', [x0 + spec.crop[0] - width / 2, y0 + spec.crop[1] - height / 2, width, height].join(' '));
    var image = svgEl('image', { width: 1200, height: 600, preserveAspectRatio: 'none', href: root.SLAB_MUSCLE_ATLAS });
    art.appendChild(image);
    if (spec.marks) {
      var id = 'exd-mark-' + (++artId);
      var defs = svgEl('defs');
      var gradient = svgEl('radialGradient', { id: id + '-fill', cx: '40%', cy: '35%', r: '75%' });
      gradient.appendChild(svgEl('stop', { offset: '0%', 'stop-color': '#F8CB6A' }));
      gradient.appendChild(svgEl('stop', { offset: '60%', 'stop-color': '#E4A53B' }));
      gradient.appendChild(svgEl('stop', { offset: '100%', 'stop-color': '#B5781E' }));
      var blur = svgEl('filter', { id: id + '-soft', x: '-20%', y: '-20%', width: '140%', height: '140%' });
      blur.appendChild(svgEl('feGaussianBlur', { stdDeviation: '0.35' }));
      defs.append(gradient, blur);
      art.appendChild(defs);
      var group = svgEl('g', { transform: 'translate(' + x0 + ' ' + y0 + ')', filter: 'url(#' + id + '-soft)' });
      spec.marks.forEach(function (d) {
        group.appendChild(svgEl('path', { d: d, fill: 'url(#' + id + '-fill)', class: 'exd-muscle-mark' }));
      });
      art.appendChild(group);
    }
    return art;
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
  var LABELS = {
    barra: 'Barra y discos', mancuernas: 'Mancuernas', polea: 'Polea', maquina: 'Máquina', smith: 'Máquina Smith',
    banco: 'Banco', 'banco-inclinado': 'Banco inclinado', dominadas: 'Barra de dominadas', paralelas: 'Paralelas',
    liga: 'Banda elástica', corporal: 'Peso corporal', escalon: 'Escalón', rack: 'Rack', colchoneta: 'Colchoneta', cajon: 'Cajón',
    'barra-baja': 'Barra baja en rack o Smith', 'dominadas-asistidas': 'Máquina de dominadas asistidas',
  };
  var item = function (icon, label) { return [icon, label || LABELS[icon]]; };
  var EQUIPMENT = {
    'sentadilla': [item('corporal')],
    'sentadilla bulgara': [item('mancuernas'), item('banco')],
    'sentadilla bulgara con barra': [item('barra'), item('banco')],
    'sentadilla goblet': [item('mancuernas', 'Mancuerna o kettlebell')],
    'sentadilla hack': [item('maquina', 'Máquina hack')],
    'sentadilla pendular': [item('maquina', 'Máquina pendular')],
    'sentadilla con barra': [item('barra'), item('rack')],
    'sentadilla belt squat': [item('maquina', 'Máquina belt squat')],
    'sentadilla en smith': [item('smith')],
    'sentadilla sumo en smith': [item('smith')],
    'sentadilla sumo con mancuerna': [item('mancuernas', 'Mancuerna')],
    'peso muerto': [item('barra')],
    'peso muerto rumano': [item('barra')],
    'hiperextensiones': [item('banco', 'Banco de hiperextensiones')],
    'prensa de piernas': [item('maquina', 'Prensa de piernas')],
    'extension de cuadriceps': [item('maquina', 'Máquina de extensión de cuádriceps')],
    'curl femoral': [item('maquina', 'Máquina de curl femoral')],
    'zancadas': [item('mancuernas')],
    'hip thrust en maquina': [item('maquina', 'Máquina de hip thrust')],
    'hip thrust en barra': [item('barra'), item('banco')],
    'elevacion de talones': [item('mancuernas'), item('escalon')],
    'elevacion de piernas en barra': [item('dominadas')],
    'elevacion de piernas en fonderas': [item('paralelas', 'Fonderas o paralelas')],
    'aductor': [item('maquina', 'Máquina de aductores')],
    'abductor': [item('maquina', 'Máquina de abductores')],
    'dominadas': [item('dominadas')],
    'dominadas supinas': [item('dominadas')],
    'mantencion isometrica de dominadas': [item('dominadas')],
    'dominadas australianas': [item('barra-baja')],
    'mantencion isometrica de dominadas australianas': [item('barra-baja')],
    'negativa de dominadas asistida': [item('dominadas-asistidas')],
    'dominadas contra liga': [item('dominadas'), item('liga', 'Banda elástica y cinturón')],
    'dominadas pin': [item('rack', 'Rack con barra'), item('cajon')],
    'muscle up': [item('dominadas')],
    'jalon al pecho': [item('polea', 'Polea alta')],
    'jalon al pecho unilateral': [item('polea', 'Polea alta')],
    'jalon al pecho agarre supino': [item('polea', 'Polea alta')],
    'remo con barra': [item('barra')],
    'remo con mancuerna': [item('mancuernas', 'Mancuerna'), item('banco')],
    'remo en maquina': [item('maquina', 'Máquina de remo')],
    'remo unilateral en maquina': [item('maquina', 'Máquina de remo')],
    'remo t': [item('barra', 'Barra T o landmine')],
    'pull over': [item('polea', 'Polea alta')],
    'face pull': [item('polea', 'Polea con cuerda')],
    'peck deck': [item('maquina', 'Máquina peck deck')],
    'press pecho en maquina': [item('maquina', 'Máquina de press de pecho')],
    'press inclinado en smith': [item('smith'), item('banco-inclinado')],
    'cruce de poleas': [item('polea', 'Poleas')],
    'press banca': [item('barra'), item('banco', 'Banco con soportes')],
    'press banca con mancuernas': [item('mancuernas'), item('banco')],
    'press banca inclinado': [item('barra'), item('banco-inclinado')],
    'press banca inclinado con mancuernas': [item('mancuernas'), item('banco-inclinado')],
    'aperturas pecho': [item('mancuernas'), item('banco')],
    'fondos': [item('paralelas')],
    'fondos en paralelas': [item('paralelas')],
    'press militar': [item('barra'), item('rack')],
    'press militar en maquina': [item('maquina', 'Máquina de press de hombros')],
    'press militar unilateral': [item('mancuernas', 'Mancuerna'), item('banco', 'Banco con respaldo')],
    'press militar con mancuernas': [item('mancuernas'), item('banco', 'Banco con respaldo')],
    'vuelos laterales en polea': [item('polea', 'Polea baja')],
    'vuelos laterales con mancuernas': [item('mancuernas')],
    'curl biceps': [item('mancuernas')],
    'curl martillo': [item('mancuernas')],
    'curl biceps banco inclinado': [item('mancuernas'), item('banco-inclinado')],
    'curl biceps en barra': [item('barra', 'Barra')],
    'curl biceps predicador': [item('banco', 'Banco predicador'), item('barra', 'Barra Z')],
    'curl biceps bayesian': [item('polea', 'Polea baja')],
    'extension triceps': [item('polea', 'Polea alta')],
    'jm press': [item('barra'), item('banco')],
    'katana de triceps': [item('polea', 'Polea con cuerda')],
    'press frances': [item('barra', 'Barra Z'), item('banco')],
    'patada de gluteo': [item('polea', 'Polea baja con tobillera')],
    'plancha': [item('corporal'), item('colchoneta')],
    'crunch abdominal con mancuerna': [item('mancuernas', 'Mancuerna'), item('colchoneta')],
    'crunch abdominal en polea': [item('polea', 'Polea con cuerda')],
    'flexiones': [item('corporal')],
    'burpees': [item('corporal')],
    'remo con banda elastica': [item('liga')],
    'face pull con banda elastica': [item('liga')],
    'extension de triceps con banda elastica': [item('liga')],
  };
  var EQUIPMENT_RULES = [
    [/smith/, 'smith'], [/polea|jalon/, 'polea'], [/maquina/, 'maquina'], [/banda|liga/, 'liga'],
    [/mancuerna/, 'mancuernas'], [/dominada/, 'dominadas'], [/fondos|fonderas|paralelas/, 'paralelas'], [/barra/, 'barra'],
  ];
  // Sin dato propio, se deduce del nombre; si el nombre no lo dice, no se adivina.
  function equipmentFor(name) {
    var key = fold(name);
    if (EQUIPMENT[key]) return EQUIPMENT[key];
    var found = [];
    EQUIPMENT_RULES.forEach(function (rule) {
      if (rule[0].test(key) && !found.some(function (entry) { return entry[0] === rule[1]; })) found.push(item(rule[1]));
    });
    return found.slice(0, 2);
  }
  function equipmentIcon(icon) {
    var art = svgEl('svg', { viewBox: '0 0 64 40', class: 'exd-equipment-icon', 'aria-hidden': 'true', focusable: 'false' });
    art.innerHTML = ICONS[icon === 'barra-baja' ? 'rack' : icon] || ICONS.corporal;
    return art;
  }

  var EQUIPMENT_PHOTOS = {
    'barra-baja': ['barra-baja-gimnasio', 'Barra a baja altura, fijada al rack'],
    'dominadas-asistidas': ['maquina-dominadas-asistidas', 'Máquina con agarres altos, apoyo para las rodillas y contrapeso'],
    barra: ['barra-y-discos', 'Barra recta con discos'],
    mancuernas: ['mancuernas', 'Par de mancuernas'],
    polea: ['estacion-de-poleas', 'Estación de poleas con torre de pesas'],
    smith: ['maquina-smith', 'Barra de la máquina Smith sobre guías verticales'],
    banco: ['banco-ajustable', 'Banco con respaldo ajustable'],
    'banco-inclinado': ['banco-ajustable', 'Banco con el respaldo inclinado'],
  };

  function equipmentCard(entry) {
    var card = el('figure', 'exd-equipment-card');
    var frame = el('div', 'exd-equipment-art');
    var icon = entry[0], label = entry[1];
    frame.appendChild(equipmentIcon(icon));
    card.append(frame, el('figcaption', null, label));
    // La foto se usa si corresponde al tipo de barra o banco indicado en la ficha.
    if ((icon === 'barra' && label !== LABELS.barra && label !== 'Barra') ||
        (icon === 'banco' && label !== LABELS.banco && label !== 'Banco con respaldo')) return card;
    var photo = EQUIPMENT_PHOTOS[icon];
    if (photo) {
      var image = el('img', 'exd-equipment-photo');
      image.alt = photo[1];
      image.loading = 'lazy';
      image.decoding = 'async';
      image.addEventListener('error', function () {
        image.remove();
        card.classList.remove('has-photo');
      }, { once: true });
      card.classList.add('has-photo');
      frame.appendChild(image);
      image.src = 'assets/equipment/' + photo[0] + '.webp';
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
        video.appendChild(document.createTextNode(' Ver la técnica en video'));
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
    var cards = muscleCards(options.muscles);
    if (cards.length) {
      var muscles = el('section', 'exd-section');
      muscles.appendChild(el('h3', 'exd-title', 'Músculos trabajados'));
      var grid = el('div', 'exd-cards');
      cards.forEach(function (card) {
        var figure = el('figure', 'exd-muscle-card' + (card.primary ? ' primary' : ''));
        var art = el('div', 'exd-muscle-figure');
        art.appendChild(muscleArt(card.region));
        var region = REGIONS[card.region];
        if (region && root.SLAB_MUSCLE_ATLAS) {
          var orientation = el('span', 'exd-orientation', region.posterior ? 'Vista posterior' : 'Vista frontal');
          orientation.setAttribute('aria-hidden', 'true');
          art.appendChild(orientation);
        }
        var caption = el('figcaption');
        caption.append(el('strong', null, card.muscles.join(' · ')),
          el('span', 'exd-role', card.primary ? 'Foco principal' : 'Foco secundario'));
        if (card.support.length) caption.appendChild(el('span', 'exd-also', 'También de apoyo: ' + card.support.join(', ').toLowerCase()));
        figure.append(art, caption);
        grid.appendChild(figure);
      });
      muscles.appendChild(grid);
      host.appendChild(muscles);
    }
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
    history: history, stats: stats, muscleCards: muscleCards, regionFor: regionFor, equipmentFor: equipmentFor,
    renderSummary: renderSummary, renderGuide: renderGuide,
  };
})(typeof window !== 'undefined' ? window : globalThis);
