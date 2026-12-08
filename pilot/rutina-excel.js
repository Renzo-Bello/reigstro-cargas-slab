/* Lee la hoja RUTINA de un Excel de StrengthLab (.xlsx) sin librerías:
   descomprime el archivo con DecompressionStream y recorre el XML.
   Funciona en el navegador (window.StrengthLabExcel) y en Node (require). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StrengthLabExcel = api;
})(typeof self !== 'undefined' ? self : globalThis, function () {
  'use strict';

  const MAX_FILE_BYTES = 5 * 1024 * 1024;
  const MAX_PART_BYTES = 20 * 1024 * 1024;
  const MAX_DAYS = 5;
  const MAX_EXERCISES = 20;
  const WEEKDAYS = {
    LUNES: 1, MARTES: 2, MIERCOLES: 3, JUEVES: 4, VIERNES: 5, SABADO: 6, DOMINGO: 7,
    MONDAY: 1, TUESDAY: 2, WEDNESDAY: 3, THURSDAY: 4, FRIDAY: 5, SATURDAY: 6, SUNDAY: 7,
  };
  const WEEKDAY_NAMES = ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

  class ExcelError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  /* ── ZIP ── */
  async function inflateRaw(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function openZip(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const notXlsx = () => new ExcelError('not_xlsx', 'El archivo no es un Excel (.xlsx) válido.');
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { end = i; break; }
    }
    if (end < 0) throw notXlsx();
    const count = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    const decoder = new TextDecoder();
    const entries = new Map();
    for (let n = 0; n < count; n++) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw notXlsx();
      const nameLength = view.getUint16(offset + 28, true);
      entries.set(decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength)), {
        method: view.getUint16(offset + 10, true),
        size: view.getUint32(offset + 20, true),
        fullSize: view.getUint32(offset + 24, true),
        local: view.getUint32(offset + 42, true),
      });
      offset += 46 + nameLength + view.getUint16(offset + 30, true) + view.getUint16(offset + 32, true);
    }
    return async function read(name) {
      const entry = entries.get(name);
      if (!entry) return null;
      if (entry.fullSize > MAX_PART_BYTES) throw new ExcelError('too_large', 'El Excel es demasiado grande.');
      const local = entry.local;
      if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw notXlsx();
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = bytes.subarray(start, start + entry.size);
      if (entry.method === 0) return decoder.decode(data);
      if (entry.method !== 8) throw notXlsx();
      return decoder.decode(await inflateRaw(data));
    };
  }

  /* ── XML ── */
  function decodeXml(text) {
    return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, named) => {
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (dec) return String.fromCodePoint(parseInt(dec, 10));
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[named.toLowerCase()];
    });
  }

  function attributes(tag) {
    const out = {};
    for (const match of tag.matchAll(/([\w:]+)="([^"]*)"/g)) out[match[1]] = decodeXml(match[2]);
    return out;
  }

  function textRuns(xml) {
    const clean = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '');
    let text = '';
    for (const match of clean.matchAll(/<(?:\w+:)?t\b[^>]*>([\s\S]*?)<\/(?:\w+:)?t>/g)) text += decodeXml(match[1]);
    return text;
  }

  function columnNumber(ref) {
    let n = 0;
    for (const ch of /^[A-Z]+/.exec(ref)[0]) n = n * 26 + ch.charCodeAt(0) - 64;
    return n;
  }

  function readSheetRows(xml, shared) {
    const rows = [];
    for (const rowMatch of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const cells = new Map();
      for (const cellMatch of rowMatch[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const attrs = attributes(cellMatch[1]);
        const body = cellMatch[2] || '';
        if (!attrs.r) continue;
        let value;
        if (attrs.t === 'inlineStr') value = textRuns(body);
        else {
          const v = /<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body);
          if (!v) continue;
          value = attrs.t === 's' ? shared[Number(v[1])] ?? '' : decodeXml(v[1]);
        }
        value = String(value).replace(/\s+/g, ' ').trim();
        if (value) cells.set(columnNumber(attrs.r), value);
      }
      if (cells.size) rows.push({ row: Number(attributes(rowMatch[1]).r) || rows.length + 1, cells });
    }
    return rows;
  }

  async function readWorkbook(buffer) {
    if (!buffer || buffer.byteLength > MAX_FILE_BYTES) {
      throw new ExcelError('too_large', 'El Excel supera los 5 MB.');
    }
    const read = openZip(buffer);
    const workbook = await read('xl/workbook.xml');
    const rels = await read('xl/_rels/workbook.xml.rels');
    if (!workbook || !rels) throw new ExcelError('not_xlsx', 'El archivo no es un Excel (.xlsx) válido.');
    const sharedXml = await read('xl/sharedStrings.xml');
    const shared = sharedXml ? Array.from(sharedXml.matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g), m => textRuns(m[1])) : [];
    const targets = new Map();
    for (const match of rels.matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)) {
      const attrs = attributes(match[0]);
      targets.set(attrs.Id, attrs.Target);
    }
    const sheets = [];
    for (const match of workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)) {
      const attrs = attributes(match[0]);
      const relation = Object.keys(attrs).find(key => /:id$/.test(key));
      let target = targets.get(attrs[relation]) || '';
      target = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      sheets.push({ name: attrs.name || '', path: target });
    }
    return {
      sheets,
      async rows(sheet) {
        const xml = await read(sheet.path);
        return xml ? readSheetRows(xml, shared) : [];
      },
    };
  }

  /* ── Rutina ── */
  function plain(text) {
    return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  }

  // Columnas de la plantilla en español y de la plantilla en inglés ("Exercise", "Sets"…).
  const HEADERS = {
    tipo: ['TIPO', 'TYPE'],
    name: ['EJERCICIO', 'EJERCICIOS', 'EXERCISE', 'EXERCISES'],
    sets: ['SERIES', 'SETS'],
    reps: ['REPS', 'REPS.', 'REPETICIONES', 'REP.', 'REP'],
    rpe: ['RPE'],
    rir: ['RIR'],
    weight: ['PESO', 'PESO (KG)', 'KG', 'CARGA', 'WEIGHT', 'WEIGHT USED', 'WEIGHT (KG)'],
    previous: ['ANTIGUO', 'ANTERIOR', 'SEMANA ANTERIOR', 'PREVIOUS', 'LAST WEEK'],
    rest: ['DESCANSO', 'REST'],
    note: ['NOTAS', 'NOTA', 'OBSERVACIONES', 'INDICACIONES', 'NOTES', 'NOTE'],
  };

  function headerColumns(row) {
    const columns = {};
    for (const [col, value] of row.cells) {
      const label = plain(value);
      for (const [field, names] of Object.entries(HEADERS)) {
        if (!columns[field] && names.includes(label)) columns[field] = col;
      }
    }
    return columns.name && columns.sets ? columns : null;
  }

  // "DÍA 1" (con el título y el día de la semana en las celdas siguientes) o "Day 1: PUSH".
  const DAY_PATTERN = /^(?:D[IÍ]A|DAY)\s*(\d{1,2})\s*(?::\s*(.*))?$/i;
  function dayHeader(row) {
    for (const [col, value] of row.cells) {
      const match = DAY_PATTERN.exec(value.normalize('NFC'));
      if (!match) continue;
      let title = (match[2] || '').trim();
      let weekday = WEEKDAYS[plain(title)] || null;
      if (weekday) title = '';
      for (const [other, text] of row.cells) {
        if (other <= col) continue;
        const asWeekday = WEEKDAYS[plain(text)];
        if (asWeekday) weekday = weekday || asWeekday;
        // "SEMANA 1 DE 4" o "WEEK 8" no son el nombre del día.
        else if (!title && !/^(?:SEMANA|WEEK)\s*\d/.test(plain(text))) title = text;
      }
      // "TÍTULO DEL DÍA" es el texto de ejemplo de la plantilla en blanco.
      if (plain(title) === 'TITULO DEL DIA') title = '';
      return { number: Number(match[1]), title: title.slice(0, 40), weekday };
    }
    return null;
  }

  // "8-12" → "8–12". Acepta "/lado", tiempos ("30 s", "20–40 s/lado", "15 min")
  // y las palabras AMRAP y Fallo. Devuelve null si no se entiende.
  // El servidor (pilot/api.mjs) valida con la misma regla.
  const REPS_PATTERN = /^(\d{1,3})(?:\s*(?:-|–|a)\s*(\d{1,3}))?\s*(s|seg|segs|segundos|''|"|min|mins|minutos?|')?\s*(\/\s*lado|por\s+lado|c\/\s*lado)?$/i;
  const REPS_WORDS = { AMRAP: 'AMRAP', FALLO: 'Al fallo', 'AL FALLO': 'Al fallo', 'HASTA EL FALLO': 'Al fallo' };
  function normalizeReps(value) {
    const text = String(value || '').trim();
    if (REPS_WORDS[plain(text)]) return REPS_WORDS[plain(text)];
    const match = REPS_PATTERN.exec(text);
    if (!match) return null;
    const min = Number(match[1]);
    const max = Number(match[2] ?? match[1]);
    const minutes = /^(?:min|mins|minutos?|')$/i.test(match[3] || '');
    const seconds = Boolean(match[3]) && !minutes;
    if (min < 1 || max < min || (minutes ? max > 180 : !seconds && max > 99)) return null;
    return (min === max ? String(min) : min + '–' + max) +
      (minutes ? ' min' : seconds ? ' s' : '') + (match[4] ? '/lado' : '');
  }

  // Metas distintas por serie: "1X8 2X10" → ['8', '10', '10'] (también para el RPE: "1X10 2X9").
  const PER_SET = /(\d{1,2})\s*[x×*]\s*(\d{1,3}(?:[.,]\d)?(?:\s*[-–]\s*\d{1,3})?|AMRAP|FALLO)/gi;
  function perSet(value) {
    const text = String(value || '').trim();
    if (!/^\d{1,2}\s*[x×*]\s*\S/i.test(text)) return null;
    const values = [];
    for (const match of text.matchAll(PER_SET)) {
      for (let n = 0; n < Number(match[1]) && values.length <= 12; n++) values.push(match[2]);
    }
    const leftover = text.replace(PER_SET, '').replace(/\b(?:y|and)\b/gi, '').replace(/[\s,;+&]/g, '');
    return leftover || !values.length || values.length > 12 ? null : values;
  }

  // "15 MIN", "15' MIN BICICLETA", "Caminata · 20 minutos" → 15 / 20.
  function minutesIn(text) {
    const match = /(\d{1,3})\s*(?:'|´)?\s*MIN(?:UTOS?)?\b/.exec(plain(text));
    return match ? Number(match[1]) : null;
  }

  function normalizeEffort(value, min, max) {
    const text = String(value || '').trim().replace(',', '.');
    if (!text) return '';
    const number = Number(/^\d+(?:\.\d+)?/.exec(text)?.[0]);
    if (!Number.isFinite(number) || number < min || number > max) return null;
    return String(Math.round(number * 2) / 2);
  }

  // "120 s", "2 min", "1:30", "90", "3 minutos mínimo" → segundos (15 a 600).
  // En un rango ("3-4 minutos") se usa el mayor.
  function restSeconds(value) {
    const text = plain(value).replace(/,/g, '.');
    if (!text) return null;
    let seconds = null;
    let match = /^(\d+):(\d{2})$/.exec(text);
    if (match) seconds = Number(match[1]) * 60 + Number(match[2]);
    else if ((match = /^(\d+(?:\.\d+)?)\s*(?:(?:-|–|A)\s*(\d+(?:\.\d+)?)\s*)?(MIN|MINUTOS?|')/.exec(text))) {
      seconds = Math.round(Number(match[2] || match[1]) * 60);
    } else if ((match = /^(\d+)\s*(?:(?:-|–|A)\s*(\d+)\s*)?(S|SEG|SEGUNDOS|'')?$/.exec(text))) {
      seconds = Number(match[2] || match[1]);
    }
    return seconds >= 15 && seconds <= 600 ? seconds : null;
  }

  function capitalize(text) {
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  // Une frases sueltas en una nota: "Tempo 3 0 0", "Antes: 40 kg" → "Tempo 3 0 0. Antes: 40 kg."
  function sentences(items) {
    const list = items.map(item => String(item || '').trim()).filter(Boolean);
    if (list.length < 2) return list[0] || '';
    return list.map(item => (/[.!?…]$/.test(item) ? item : item + '.')).join(' ');
  }

  function listText(items) {
    return items.length > 1 ? items.slice(0, -1).join(', ') + ' y ' + items[items.length - 1] : items.join('');
  }

  // Columna TIPO / Type: los tipos de serie del entrenador (top set, back off…)
  // van en cada serie; "push basic" → Básico, "accesorio" → Accesorio.
  const SET_TYPES = [
    [/\b(?:CALENTAMIENTO|WARM ?UP)\b/, 'Calentamiento'],
    [/\bAPROXIMACION(?:ES)?\b/, 'Aproximación'],
    [/\bTOP ?SETS?\b/, 'Top set'],
    [/\bBACK[ -]?OFF?S?\b/, 'Back off'],
    [/\bDROP ?SETS?\b/, 'Drop set'],
  ];
  function readType(text) {
    const label = plain(text);
    const set = SET_TYPES.find(([pattern]) => pattern.test(label));
    if (set) return { tipo: '', setType: set[1] };
    if (/\bBASIC[OA]?S?\b/.test(label)) return { tipo: 'Básico', setType: '' };
    if (/\bAC+ES+OR(?:IO|IOS|IA|IAS|Y|IES)\b/.test(label)) return { tipo: 'Accesorio', setType: '' };
    const tipo = text.slice(0, 30);
    return { tipo: tipo && tipo === tipo.toLowerCase() ? capitalize(tipo) : tipo, setType: '' };
  }

  // "Fondos Tempo 3 0 0" → base "Fondos" y detalle "Tempo 3 0 0".
  const DETAILS = /^(?:TEMPO|PAUSAS?|PAUSAD[OA]S?|PAUSE[DS]?|CLUSTERS?|AMRAP|BILBO)$/;
  function splitName(name) {
    const words = name.split(' ');
    const at = words.findIndex((word, i) => i > 0 && DETAILS.test(plain(word).replace(/[^A-Z]/g, '')));
    return at > 0 ? { base: words.slice(0, at).join(' '), detail: words.slice(at).join(' ') } : { base: name, detail: '' };
  }

  const STOPWORDS = new Set(['DE', 'DEL', 'CON', 'EN', 'AL', 'A', 'LA', 'EL', 'LOS', 'LAS', 'Y', 'O', 'E', 'U']);
  function tokens(text) {
    return plain(text).split(/[^A-Z0-9]+/).filter(word => word && !STOPWORDS.has(word));
  }

  function libraryEntries(names) {
    if (!Array.isArray(names)) return [];
    return names.map(name => ({ name: String(name), words: new Set(tokens(name)) })).filter(entry => entry.words.size);
  }

  // Nombre en la biblioteca de ejercicios de la app (foto, video y músculos):
  // las mismas palabras ("Press Banca Inclinado Mancuernas" → "Press banca inclinado con mancuernas")
  // o un único nombre de 2 o más palabras que esté dentro del del Excel
  // ("Jalon al pecho cerrado" → "Jalón al pecho"). Si hay dos posibles, no elige.
  function libraryMatch(text, library) {
    const words = new Set(tokens(text));
    let best = [];
    for (const entry of library) {
      if (![...entry.words].every(word => words.has(word))) continue;
      if (entry.words.size === words.size) return { name: entry.name, exact: true };
      if (entry.words.size < 2 || (best.length && entry.words.size < best[0].words.size)) continue;
      if (best.length && entry.words.size > best[0].words.size) best = [];
      best.push(entry);
    }
    return best.length === 1 ? { name: best[0].name, exact: false } : null;
  }

  // Una fila de ejercicio. Varias filas seguidas del mismo ejercicio
  // (top set + back off) se unen después en un solo ejercicio.
  function readPart(row, columns, warnings, dayNumber) {
    const cell = field => (columns[field] ? row.cells.get(columns[field]) || '' : '');
    const name = cell('name').slice(0, 100);
    if (!name) return null;
    const where = 'Día ' + dayNumber + ' · ' + name;
    const setsText = cell('sets');
    const repsText = cell('reps');
    let sets = Number(setsText.replace(',', '.'));
    let reps = normalizeReps(repsText);
    let repsList = reps ? null : perSet(repsText);
    let repsNote = '';
    let repsRir = '';
    // "RIR 1" en las repeticiones: todas las que pueda dejando 1 en reserva.
    const untilRir = /^RIR\s*(\d(?:[.,]5)?)$/.exec(plain(repsText));
    if (untilRir) {
      repsRir = normalizeEffort(untilRir[1], 0, 5) || '';
      if (repsRir) {
        reps = 'AMRAP';
        repsNote = 'Hasta RIR ' + repsRir;
      }
    }
    // Cardio por tiempo: "15 MIN" en la columna de series, o una fila sin
    // series ni repeticiones con los minutos en el nombre → 1 serie de "15 min".
    if (!repsList && (minutesIn(setsText) || (!setsText && !repsText))) {
      const minutes = minutesIn(setsText) || minutesIn(name);
      if (minutes) {
        sets = 1;
        reps = reps || normalizeReps(minutes + ' min');
      }
    }
    if (repsList) {
      const list = repsList.map(normalizeReps);
      if (list.includes(null)) {
        warnings.push(where + ': no se entienden las repeticiones «' + repsText + '».');
        return null;
      }
      if (setsText && sets !== list.length) {
        warnings.push(where + ': dice ' + setsText + ' series pero «' + repsText + '» suma ' + list.length + '; se usaron ' + list.length + '.');
      }
      sets = list.length;
      repsList = list;
    }
    if (!Number.isInteger(sets) || sets < 1 || sets > 12) {
      warnings.push(where + (setsText
        ? ': las series deben ser un número entero de 1 a 12 (dice «' + setsText + '»).'
        : ': falta el número de series.'));
      return null;
    }
    if (!reps && !repsList) {
      warnings.push(where + ': no se entienden las repeticiones «' + repsText + '».');
      return null;
    }
    repsList = repsList || Array(sets).fill(reps);

    const rpeText = cell('rpe');
    const rpeSets = perSet(rpeText);
    let rpe;
    if (rpeSets && rpeSets.length === sets) rpe = rpeSets.map(value => normalizeEffort(value, 5, 10));
    else {
      if (rpeSets) warnings.push(where + ': el RPE «' + rpeText + '» no coincide con las series, se omitió.');
      rpe = Array(sets).fill(rpeSets ? '' : normalizeEffort(rpeText, 5, 10));
    }
    if (rpe.includes(null)) {
      warnings.push(where + ': RPE fuera de 5–10, se omitió.');
      rpe = rpe.map(value => value || '');
    }
    let rir = normalizeEffort(cell('rir'), 0, 5);
    if (rir === null) {
      warnings.push(where + ': RIR fuera de 0–5, se omitió.');
      rir = '';
    }
    rir = rir || repsRir;
    let effort = 'rpe';
    // Solo RIR, sin RPE: la meta de cada serie es el RIR.
    if (rir && rpe.every(value => !value)) {
      effort = 'rir';
      rpe = rpe.map(() => rir);
      rir = '';
    }

    // "50 KG" → 50. Lo que no es un peso en kg queda en la nota.
    const weightText = cell('weight');
    const kilos = /^(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:KG|KGS|KILOS?)?$/.exec(plain(weightText));
    const weight = kilos ? String(Number(kilos[1].replace(',', '.'))) : '';
    const previous = cell('previous');
    const { tipo, setType } = readType(cell('tipo'));
    const { base, detail } = splitName(name);
    return {
      name, base, detail, tipo, setType, effort, rir,
      rest: restSeconds(cell('rest')),
      targets: repsList.map((value, i) => ({ reps: value, weight, rpe: rpe[i], type: setType })),
      notes: [repsNote, cell('note'), weightText && !kilos ? 'Peso: ' + weightText : '', previous ? 'Antes: ' + previous : '']
        .filter(Boolean),
    };
  }

  function groupParts(parts) {
    const groups = [];
    for (const part of parts) {
      const last = groups[groups.length - 1];
      const key = tokens(part.base).join(' ');
      const total = last ? last.reduce((sum, item) => sum + item.targets.length, 0) : 0;
      if (last && key && key === tokens(last[0].base).join(' ') && total + part.targets.length <= 12) last.push(part);
      else groups.push([part]);
    }
    return groups;
  }

  // Cómo se nombra cada fila en la nota: por su tipo de serie o por sus series.
  function partLabels(parts) {
    const types = parts.map(part => part.setType);
    if (types.every(Boolean) && new Set(types).size === types.length) return types;
    let next = 1;
    return parts.map(part => {
      const from = next;
      next += part.targets.length;
      return from === next - 1 ? 'Serie ' + from : 'Series ' + from + '–' + (next - 1);
    });
  }

  function buildExercise(parts, library) {
    const first = parts[0];
    const group = parts.length > 1;
    // En la biblioteca: primero sin el detalle ("Tempo 3 0 0"), luego con el nombre entero.
    const fromBase = library.length ? libraryMatch(first.base, library) : null;
    const fromName = !fromBase && !group && first.detail && library.length ? libraryMatch(first.name, library) : null;
    const match = fromBase || fromName;
    // El detalle sale del nombre y pasa a la nota.
    const useBase = group || Boolean(fromBase && first.detail);
    const ownName = useBase ? first.base : first.name;
    const name = match ? match.name : ownName;
    const fragments = [];
    if (match && !match.exact) fragments.push(ownName);
    const labels = partLabels(parts);
    parts.forEach((part, i) => {
      // "top set. Máximo peso posible" bajo "Top set:" → sin repetir la etiqueta.
      const notes = group ? part.notes.map(note => {
        const repeated = plain(note).startsWith(plain(labels[i])) && /^[\s.:,;-]/.test(note.slice(labels[i].length) || ' ');
        return repeated ? capitalize(note.slice(labels[i].length).replace(/^[\s.:,;-]+/, '')) : note;
      }) : part.notes;
      const own = [useBase && part.detail ? capitalize(part.detail) : '', ...notes].filter(Boolean);
      if (own.length) fragments.push(group ? labels[i] + ': ' + sentences(own) : sentences(own));
    });
    const effort = parts.every(part => part.effort === 'rir') ? 'rir' : 'rpe';
    const targets = parts.flatMap(part => part.targets.map(target => ({
      ...target,
      // Filas con RPE y filas solo con RIR en el mismo ejercicio: RPE = 10 − RIR.
      rpe: part.effort === effort || !target.rpe ? target.rpe : String(10 - Number(target.rpe)),
    })));
    const exercise = {
      tipo: new Set(parts.map(part => part.tipo)).size === 1 ? first.tipo : '',
      name,
      sets: targets.length,
      reps: targets[0].reps,
      weight: targets[0].weight,
      rpe: targets[0].rpe,
      rir: new Set(parts.map(part => part.rir)).size === 1 ? first.rir : '',
      rest: parts.map(part => part.rest).find(Boolean) || null,
      note: sentences(fragments).slice(0, 500),
    };
    if (effort === 'rir') exercise.effort = 'rir';
    const same = target => target.reps === targets[0].reps && target.weight === targets[0].weight &&
      target.rpe === targets[0].rpe && !target.type;
    if (!targets.every(same)) exercise.series = targets.map(({ reps, weight, rpe, type }) => ({ reps, weight, rpe, type }));
    // Primera palabra del ejercicio, para las indicaciones del día que lo nombran ("Desc. en dominadas").
    const keys = [...new Set([name, ...parts.map(part => part.base)].map(text => tokens(text)[0]))]
      .filter(word => word && word.length >= 4);
    return { exercise, match, ownName, keys };
  }

  // Fila de indicaciones del día: "Condicionantes: …", "Descanso:" | "3 minutos mínimo", "RPE global:".
  const INFO_LABEL = /^(?:CONDICIONANTES?|CONDICIONES|DESCANSO|REST|RPE GLOBAL)\s*:/;
  function dayInfo(row) {
    const cells = [...row.cells.entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
    if (!cells.some(text => INFO_LABEL.test(plain(text)))) return null;
    let rest = null;
    const notes = [];
    for (let i = 0; i < cells.length; i++) {
      const label = plain(cells[i]);
      const restLabel = /^(?:DESCANSO|REST)\s*:\s*(.*)$/.exec(label);
      if (restLabel) {
        let text = cells[i].replace(/^[^:]*:\s*/, '');
        if (!restLabel[1] && i + 1 < cells.length && !/:$/.test(plain(cells[i + 1]))) text = cells[++i];
        const seconds = restSeconds(text);
        if (seconds) rest = seconds;
        else if (text) notes.push('Descanso: ' + text);
        continue;
      }
      if (/:$/.test(label)) continue; // etiqueta vacía ("RPE global:")
      const text = cells[i].replace(/^\s*(?:condicionantes?|condiciones|notas?|indicaciones)\s*:\s*/i, '').trim();
      if (text) notes.push(text);
    }
    return { rest, notes };
  }

  function buildDay(day, library) {
    const built = groupParts(day.parts).map(parts => buildExercise(parts, library));
    // Descanso del día para los ejercicios sin descanso propio.
    for (const item of built) if (!item.exercise.rest && day.rest) item.exercise.rest = day.rest;
    // Una indicación que nombra un ejercicio va a su nota (y "4 min desc." a su descanso);
    // las demás se avisan en la vista previa.
    const loose = [];
    for (const text of day.conditions) {
      const words = new Set(tokens(text));
      const targets = built.filter(item => item.keys.some(key => words.has(key)));
      if (!targets.length) {
        loose.push(text);
        continue;
      }
      const label = plain(text).replace(/,/g, '.');
      const time = /\b(?:DESC|DESCANSO|DESCANSA|DESCANSAR|REST)\b/.test(label)
        ? /(\d+(?:\.\d+)?(?:\s*(?:-|–|A)\s*\d+(?:\.\d+)?)?)\s*(?:'|MIN)/.exec(label) : null;
      const seconds = time ? restSeconds(time[1] + ' MIN') : null;
      for (const item of targets) {
        item.exercise.note = sentences([item.exercise.note, text]).slice(0, 500);
        if (seconds) item.exercise.rest = seconds;
      }
    }
    return { built, loose };
  }

  function parseRoutineRows(rows, options = {}) {
    const library = libraryEntries(options.library);
    const days = [];
    const warnings = [];
    let pendingDay = null;
    let current = null;
    for (const row of rows) {
      const day = dayHeader(row);
      if (day) { pendingDay = day; current = null; continue; }
      const columns = headerColumns(row);
      if (columns) {
        const info = pendingDay || { number: days.length + 1, title: '', weekday: null };
        current = { ...info, columns, parts: [], rest: null, conditions: [] };
        days.push(current);
        pendingDay = null;
        continue;
      }
      if (!current) continue;
      const info = row.cells.get(current.columns.name) ? null : dayInfo(row);
      if (info) {
        current.rest = info.rest || current.rest;
        current.conditions.push(...info.notes);
        continue;
      }
      const part = readPart(row, current.columns, warnings, current.number);
      if (part) current.parts.push(part);
    }
    const kept = [];
    const renamed = new Set();
    const unknown = new Set();
    const loose = new Map();
    for (const day of days) {
      let { built, loose: dayLoose } = buildDay(day, library);
      if (!built.length) continue;
      if (day.number < 1 || day.number > MAX_DAYS) {
        warnings.push('Día ' + day.number + ': la app tiene hasta 5 días por semana, se omitió.');
        continue;
      }
      if (kept.some(other => other.number === day.number)) {
        warnings.push('Día ' + day.number + ' aparece dos veces; se usó el primero.');
        continue;
      }
      if (built.length > MAX_EXERCISES) {
        warnings.push('Día ' + day.number + ': se importan los primeros 20 ejercicios.');
        built = built.slice(0, MAX_EXERCISES);
      }
      for (const item of built) {
        if (item.match && !item.match.exact) renamed.add('«' + item.ownName + '» → ' + item.exercise.name);
        if (library.length && !item.match) unknown.add(item.exercise.name);
      }
      for (const text of dayLoose) {
        const entry = loose.get(plain(text)) || { text, days: [] };
        entry.days.push(day.number);
        loose.set(plain(text), entry);
      }
      kept.push({ number: day.number, title: day.title, weekday: day.weekday, exercises: built.map(item => item.exercise) });
    }
    kept.sort((a, b) => a.number - b.number);
    const notices = [];
    if (renamed.size) {
      notices.push('Con el nombre de la biblioteca (el del Excel queda en la nota): ' + [...renamed].join(' · ') + '.');
    }
    if (unknown.size) notices.push('No están en la biblioteca (sin foto ni video): ' + [...unknown].join(', ') + '.');
    for (const { text, days: where } of loose.values()) {
      notices.push('Indicación del día que no se importa: «' + text + '» (' + (where.length === 1 ? 'día ' : 'días ') +
        listText(where.sort((a, b) => a - b)) + ').');
    }
    return { days: kept, warnings, notices, schedule: trainingSchedule(kept) };
  }

  // Días de la semana en que entrena (p. ej. lunes, martes, miércoles, viernes, sábado).
  function trainingSchedule(days) {
    if (!days.length || days.some(day => !day.weekday)) return null;
    const ordered = days.map(day => day.weekday);
    for (let i = 1; i < ordered.length; i++) if (ordered[i] <= ordered[i - 1]) return null;
    // La posición de cada día en el plan (Día 1…5) sigue el número del Excel.
    const schedule = [null, null, null, null, null];
    days.forEach(day => { schedule[day.number - 1] = day.weekday; });
    return schedule;
  }

  // options.library: nombres de la biblioteca de ejercicios, para usar los mismos.
  async function parseRoutineWorkbook(buffer, options = {}) {
    const book = await readWorkbook(buffer);
    const preferred = book.sheets.find(sheet => plain(sheet.name) === 'RUTINA');
    const ordered = preferred ? [preferred, ...book.sheets.filter(sheet => sheet !== preferred)] : book.sheets;
    let blank = false;
    for (const sheet of ordered) {
      const rows = await book.rows(sheet);
      const result = parseRoutineRows(rows, options);
      if (result.days.length) return { sheet: sheet.name, ...result };
      blank = blank || rows.some(headerColumns);
    }
    if (blank) {
      throw new ExcelError('empty_routine', 'La hoja RUTINA no tiene ejercicios escritos todavía.');
    }
    throw new ExcelError('no_routine', 'No encontramos una hoja RUTINA con las columnas EJERCICIO (o Exercise) y SERIES (o Sets).');
  }

  return {
    ExcelError,
    WEEKDAY_NAMES,
    parseRoutineWorkbook,
    parseRoutineRows,
    normalizeReps,
    restSeconds,
  };
});
