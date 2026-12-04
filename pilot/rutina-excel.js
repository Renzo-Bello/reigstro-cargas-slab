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

  const HEADERS = {
    tipo: ['TIPO'],
    name: ['EJERCICIO', 'EJERCICIOS'],
    sets: ['SERIES', 'SETS'],
    reps: ['REPS', 'REPS.', 'REPETICIONES', 'REP.', 'REP'],
    rpe: ['RPE'],
    rir: ['RIR'],
    rest: ['DESCANSO'],
    note: ['NOTAS', 'NOTA', 'OBSERVACIONES', 'INDICACIONES'],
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

  function dayHeader(row) {
    for (const [col, value] of row.cells) {
      const match = /^DIA\s*(\d{1,2})$/.exec(plain(value));
      if (!match) continue;
      let title = '';
      let weekday = null;
      for (const [other, text] of row.cells) {
        if (other <= col) continue;
        const asWeekday = WEEKDAYS[plain(text)];
        if (asWeekday) weekday = weekday || asWeekday;
        else if (!title) title = text;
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

  // "120 s", "2 min", "1:30", "90" → segundos (15 a 600).
  function restSeconds(value) {
    const text = plain(value).replace(',', '.');
    if (!text) return null;
    let seconds = null;
    let match = /^(\d+):(\d{2})$/.exec(text);
    if (match) seconds = Number(match[1]) * 60 + Number(match[2]);
    else if ((match = /^(\d+(?:\.\d+)?)\s*(MIN|MINUTOS?|')/.exec(text))) seconds = Math.round(Number(match[1]) * 60);
    else if ((match = /^(\d+)\s*(S|SEG|SEGUNDOS|'')?$/.exec(text))) seconds = Number(match[1]);
    return seconds >= 15 && seconds <= 600 ? seconds : null;
  }

  function readExercise(row, columns, warnings, dayNumber) {
    const cell = field => (columns[field] ? row.cells.get(columns[field]) || '' : '');
    const name = cell('name').slice(0, 100);
    if (!name) return null;
    const where = 'Día ' + dayNumber + ' · ' + name;
    const setsText = cell('sets');
    let sets = Number(setsText.replace(',', '.'));
    let reps = normalizeReps(cell('reps'));
    // Cardio por tiempo: "15 MIN" en la columna de series, o una fila sin
    // series ni repeticiones con los minutos en el nombre → 1 serie de "15 min".
    if (minutesIn(setsText) || (!setsText && !cell('reps'))) {
      const minutes = minutesIn(setsText) || minutesIn(name);
      if (minutes) {
        sets = 1;
        reps = reps || normalizeReps(minutes + ' min');
      }
    }
    if (!Number.isInteger(sets) || sets < 1 || sets > 12) {
      warnings.push(where + (setsText
        ? ': las series deben ser un número entero de 1 a 12 (dice «' + setsText + '»).'
        : ': falta el número de series.'));
      return null;
    }
    if (!reps) {
      warnings.push(where + ': no se entienden las repeticiones «' + cell('reps') + '».');
      return null;
    }
    const rpe = normalizeEffort(cell('rpe'), 5, 10);
    const rir = normalizeEffort(cell('rir'), 0, 5);
    if (rpe === null) warnings.push(where + ': RPE fuera de 5–10, se omitió.');
    if (rir === null) warnings.push(where + ': RIR fuera de 0–5, se omitió.');
    return {
      tipo: cell('tipo').slice(0, 30),
      name,
      sets,
      reps,
      weight: '',
      rpe: rpe || '',
      rir: rir || '',
      rest: restSeconds(cell('rest')),
      note: cell('note').slice(0, 500),
    };
  }

  function parseRoutineRows(rows) {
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
        current = { ...info, columns, exercises: [] };
        days.push(current);
        pendingDay = null;
        continue;
      }
      if (!current) continue;
      const exercise = readExercise(row, current.columns, warnings, current.number);
      if (exercise) current.exercises.push(exercise);
    }
    const kept = [];
    for (const day of days) {
      delete day.columns;
      if (!day.exercises.length) continue;
      if (day.number < 1 || day.number > MAX_DAYS) {
        warnings.push('Día ' + day.number + ': la app tiene hasta 5 días por semana, se omitió.');
        continue;
      }
      if (kept.some(other => other.number === day.number)) {
        warnings.push('Día ' + day.number + ' aparece dos veces; se usó el primero.');
        continue;
      }
      if (day.exercises.length > MAX_EXERCISES) {
        warnings.push('Día ' + day.number + ': se importan los primeros 20 ejercicios.');
        day.exercises = day.exercises.slice(0, MAX_EXERCISES);
      }
      kept.push(day);
    }
    kept.sort((a, b) => a.number - b.number);
    return { days: kept, warnings, schedule: trainingSchedule(kept) };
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

  async function parseRoutineWorkbook(buffer) {
    const book = await readWorkbook(buffer);
    const preferred = book.sheets.find(sheet => plain(sheet.name) === 'RUTINA');
    const ordered = preferred ? [preferred, ...book.sheets.filter(sheet => sheet !== preferred)] : book.sheets;
    let blank = false;
    for (const sheet of ordered) {
      const rows = await book.rows(sheet);
      const result = parseRoutineRows(rows);
      if (result.days.length) return { sheet: sheet.name, ...result };
      blank = blank || rows.some(headerColumns);
    }
    if (blank) {
      throw new ExcelError('empty_routine', 'La hoja RUTINA no tiene ejercicios escritos todavía.');
    }
    throw new ExcelError('no_routine', 'No encontramos una hoja RUTINA con las columnas EJERCICIO y SERIES.');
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
