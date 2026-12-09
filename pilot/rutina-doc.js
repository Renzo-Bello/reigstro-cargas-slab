/* Lee una rutina escrita en Word (.docx), OpenDocument (.odt), PDF o texto, y la arma con el
   mismo lector del Excel (pilot/rutina-excel.js, que debe cargarse antes). También arma la
   plantilla de Word para descargar. Sin librerías: el PDF se lee aquí mismo.
   Funciona en el navegador (window.StrengthLabDoc) y en Node. */
(function (root, factory) {
  const api = factory(root.StrengthLabExcel);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StrengthLabDoc = api;
})(typeof self !== 'undefined' ? self : globalThis, function (X) {
  'use strict';

  const MAX_FILE_BYTES = 10 * 1024 * 1024;
  const MAX_INFLATED = 40 * 1024 * 1024;

  class DocError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }

  const LIGATURES = { '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb03': 'ffi', '\ufb04': 'ffl', '\ufb05': 'st', '\ufb06': 'st' };
  const clean = text => String(text || '').replace(/[\ufb00-\ufb06]/g, ch => LIGATURES[ch])
    .replace(/[\s\u00a0\u200b]+/g, ' ').trim().normalize('NFC');

  /* ── Texto (archivo .txt o texto pegado) ── */
  // Celdas separadas por tabulaciones (tabla copiada de Word o Google Docs) o por "|".
  function splitLine(line, number) {
    if (/^[\s|:\-–—+=_]*$/.test(line)) return null; // vacía o "|---|---|"
    const parts = /\t|\|/.test(line) ? line.split(/\t|\|/) : [line];
    const cells = new Map();
    parts.forEach((part, index) => {
      const text = clean(part);
      if (text) cells.set(index + 1, text);
    });
    // Número o viñeta de una lista ("1", "•") separado del texto por una tabulación.
    const first = Math.min(...cells.keys());
    if (cells.size > 1 && /^(?:\d{1,2}[.)]?|[a-z][.)]|[-–—•·*▪◦●○■□])$/i.test(cells.get(first))) cells.delete(first);
    return cells.size ? { row: number, cells, free: cells.size === 1 } : null;
  }

  function textRows(text) {
    const rows = [];
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach((line, index) => {
      const row = splitLine(line, index + 1);
      if (row) rows.push(row);
    });
    return rows;
  }

  function decodeText(bytes) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder('windows-1252').decode(bytes);
    }
  }

  /* ── Word (.docx) y OpenDocument (.odt) ── */
  const DOCX = {
    table: 'w:tbl', row: 'w:tr', cell: 'w:tc', span: 'w:gridSpan', paragraphs: ['w:p'], text: 'w:t', run: 'w:r',
    tab: 'w:tab', breaks: ['w:br', 'w:cr'], hyphen: 'w:noBreakHyphen', skip: ['mc:Fallback', 'w:del', 'w:moveFrom'],
  };
  const ODT = {
    table: 'table:table', row: 'table:table-row', cell: 'table:table-cell', covered: 'table:covered-table-cell',
    paragraphs: ['text:p', 'text:h'], tab: 'text:tab', breaks: ['text:line-break'], space: 'text:s',
    skip: ['office:annotation', 'text:note', 'text:tracked-changes'],
  };

  function attribute(attrs, name) {
    const match = new RegExp('\\s' + name.replace(':', '\\:') + '="([^"]*)"').exec(attrs);
    return match ? match[1] : '';
  }

  // Párrafos sueltos → una fila por línea (celdas por tabulaciones); tablas → una fila por fila.
  function xmlRows(xml, tags) {
    const rows = [];
    let number = 0;
    let tables = 0;
    let skip = 0;
    let row = null;
    let cell = null;
    let paragraph = null;
    let inText = !tags.text;
    let inRun = !tags.run;
    for (const match of xml.matchAll(/<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g)) {
      const [, closing, name, attrs, selfClosing, text] = match;
      if (text !== undefined) {
        if (!skip && paragraph !== null && inText) paragraph += X.decodeXml(text);
        continue;
      }
      if (tags.skip.includes(name)) {
        if (!selfClosing) skip += closing ? -1 : 1;
        continue;
      }
      if (skip) continue;
      if (name === tags.table) {
        if (!selfClosing) tables += closing ? -1 : 1;
        continue;
      }
      if (tables === 1 && name === tags.row) {
        if (!closing && !selfClosing) row = { row: ++number, cells: new Map(), col: 1 };
        else if (row) {
          if (row.cells.size) rows.push({ row: row.row, cells: row.cells, free: false });
          row = null;
        }
        continue;
      }
      if (tables === 1 && (name === tags.cell || name === tags.covered)) {
        if (!closing) {
          cell = { parts: [], span: 1 };
          if (!selfClosing && name === tags.cell) continue;
        }
        if (cell && row) {
          const value = clean(cell.parts.join(' '));
          if (value) row.cells.set(row.col, value);
          row.col += cell.span;
        }
        cell = null;
        continue;
      }
      if (tables === 1 && name === tags.span && cell) {
        cell.span = Math.max(1, Math.min(20, Number(attribute(attrs, 'w:val')) || 1));
        continue;
      }
      if (tags.paragraphs.includes(name)) {
        if (!closing && !selfClosing) {
          paragraph = '';
          continue;
        }
        const value = paragraph || '';
        paragraph = null;
        if (tables > 0) {
          if (cell) cell.parts.push(value.replace(/\s+/g, ' '));
        } else {
          for (const line of value.split('\n')) {
            const item = splitLine(line, ++number);
            if (item) rows.push(item);
          }
        }
        continue;
      }
      if (paragraph === null) continue;
      if (tags.text && name === tags.text) inText = !closing && !selfClosing;
      else if (tags.run && name === tags.run) inRun = !closing && !selfClosing;
      else if (closing) continue;
      else if (name === tags.tab && inRun) paragraph += '\t';
      else if (tags.breaks.includes(name) && inRun) paragraph += '\n';
      else if (name === tags.hyphen) paragraph += '-';
      else if (name === tags.space) paragraph += ' '.repeat(Math.min(Number(attribute(attrs, 'text:c')) || 1, 50));
    }
    return rows;
  }

  /* ── PDF ── */
  function latin1(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return out;
  }

  function bytesOf(text) {
    const out = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 255;
    return out;
  }

  class PName { constructor(name) { this.name = name; } }
  class PRef { constructor(num) { this.num = num; } }
  class POp { constructor(op) { this.op = op; } }
  class PStr { constructor(bytes) { this.bytes = bytes; } }
  class PStream { constructor(dict, raw) { this.dict = dict; this.raw = raw; } }

  const isSpace = code => code === 0 || code === 9 || code === 10 || code === 12 || code === 13 || code === 32;
  const DELIMITERS = '()<>[]{}/%';

  class Lexer {
    constructor(text, pos = 0) {
      this.s = text;
      this.pos = pos;
    }

    skip() {
      const s = this.s;
      while (this.pos < s.length) {
        const code = s.charCodeAt(this.pos);
        if (isSpace(code)) this.pos++;
        else if (code === 37) while (this.pos < s.length && s[this.pos] !== '\n' && s[this.pos] !== '\r') this.pos++;
        else break;
      }
    }

    word() {
      const s = this.s;
      let end = this.pos;
      while (end < s.length && !isSpace(s.charCodeAt(end)) && !DELIMITERS.includes(s[end])) end++;
      const word = s.slice(this.pos, end);
      this.pos = end;
      return word;
    }

    value(depth = 0) {
      this.skip();
      const s = this.s;
      const c = s[this.pos];
      if (c === undefined || depth > 40) return undefined;
      if (c === '<' && s[this.pos + 1] === '<') {
        this.pos += 2;
        const dict = Object.create(null);
        for (;;) {
          this.skip();
          if (this.pos >= s.length) return dict;
          if (s.startsWith('>>', this.pos)) {
            this.pos += 2;
            return dict;
          }
          const key = this.value(depth + 1);
          if (key === undefined) return dict;
          if (!(key instanceof PName)) continue;
          dict[key.name] = this.value(depth + 1);
        }
      }
      if (c === '<') {
        const end = s.indexOf('>', this.pos);
        const hex = s.slice(this.pos + 1, end < 0 ? s.length : end).replace(/[^0-9a-f]/gi, '');
        this.pos = end < 0 ? s.length : end + 1;
        let out = '';
        for (let i = 0; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2).padEnd(2, '0'), 16));
        return new PStr(out);
      }
      if (c === '[') {
        this.pos++;
        const list = [];
        for (;;) {
          this.skip();
          if (s[this.pos] === ']') {
            this.pos++;
            return list;
          }
          const item = this.value(depth + 1);
          if (item === undefined) return list;
          list.push(item);
        }
      }
      if (c === '(') return this.literal();
      if (c === '/') {
        this.pos++;
        return new PName(this.word().replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
      }
      const word = this.word();
      if (!word) {
        this.pos++;
        return new POp(c);
      }
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
        if (/^\d+$/.test(word)) {
          const ref = /^\s+\d+\s+R(?=[\s/<>[\]()%]|$)/.exec(s.slice(this.pos, this.pos + 24));
          if (ref) {
            this.pos += ref[0].length;
            return new PRef(Number(word));
          }
        }
        return Number(word);
      }
      if (word === 'true') return true;
      if (word === 'false') return false;
      if (word === 'null') return null;
      return new POp(word);
    }

    literal() {
      const s = this.s;
      let depth = 0;
      let out = '';
      let i = this.pos;
      for (; i < s.length; i++) {
        const c = s[i];
        if (c === '\\') {
          const next = s[++i];
          if (next === 'n') out += '\n';
          else if (next === 'r') out += '\r';
          else if (next === 't') out += '\t';
          else if (next === 'b') out += '\b';
          else if (next === 'f') out += '\f';
          else if (next >= '0' && next <= '7') {
            let octal = next;
            while (octal.length < 3 && s[i + 1] >= '0' && s[i + 1] <= '7') octal += s[++i];
            out += String.fromCharCode(parseInt(octal, 8) & 255);
          } else if (next === '\r') {
            if (s[i + 1] === '\n') i++;
          } else if (next !== '\n' && next !== undefined) out += next;
        } else if (c === '(') {
          if (depth++ > 0) out += c;
        } else if (c === ')') {
          if (--depth === 0) {
            i++;
            break;
          }
          out += c;
        } else out += c;
      }
      this.pos = i;
      return new PStr(out);
    }
  }

  async function inflate(data) {
    for (const format of ['deflate', 'deflate-raw']) {
      const input = format === 'deflate' ? data : data.subarray(2);
      const reader = new Blob([input]).stream().pipeThrough(new DecompressionStream(format)).getReader();
      const chunks = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          size += value.length;
          if (size > MAX_INFLATED) throw new DocError('too_large', 'El PDF es demasiado grande.');
        }
      } catch (error) {
        if (error instanceof DocError) throw error;
        // Datos de más al final del flujo: vale lo que ya se descomprimió.
        if (!size) continue;
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
      }
      return out;
    }
    return new Uint8Array(0);
  }

  function asciiHex(data) {
    const hex = latin1(data).replace(/>[\s\S]*$/, '').replace(/[^0-9a-f]/gi, '');
    const out = new Uint8Array(Math.ceil(hex.length / 2));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2).padEnd(2, '0'), 16);
    return out;
  }

  function ascii85(data) {
    const text = latin1(data).replace(/^<~/, '').replace(/~>[\s\S]*$/, '').replace(/\s+/g, '');
    const out = [];
    let group = [];
    const flush = count => {
      while (group.length < 5) group.push(84);
      let value = 0;
      for (const digit of group) value = value * 85 + digit;
      for (let k = 0; k < count; k++) out.push((value >>> (24 - 8 * k)) & 255);
      group = [];
    };
    for (const ch of text) {
      if (ch === 'z' && !group.length) {
        out.push(0, 0, 0, 0);
        continue;
      }
      group.push(ch.charCodeAt(0) - 33);
      if (group.length === 5) flush(4);
    }
    if (group.length) flush(group.length - 1);
    return Uint8Array.from(out);
  }

  // Codificaciones de las fuentes simples (sin mapa ToUnicode).
  const WIN_ANSI = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
  const MAC_ROMAN = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»… ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';
  const winAnsi = code => (code >= 128 && code < 160 ? WIN_ANSI[code - 128] : String.fromCharCode(code));
  const macRoman = code => (code >= 128 ? MAC_ROMAN[code - 128] : String.fromCharCode(code));
  const GLYPHS = {
    space: ' ', exclam: '!', quotedbl: '"', numbersign: '#', dollar: '$', percent: '%', ampersand: '&', quotesingle: "'",
    quoteright: '’', quoteleft: '‘', parenleft: '(', parenright: ')', asterisk: '*', plus: '+', comma: ',', hyphen: '-',
    minus: '−', period: '.', slash: '/', zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6',
    seven: '7', eight: '8', nine: '9', colon: ':', semicolon: ';', less: '<', equal: '=', greater: '>', question: '?',
    at: '@', bracketleft: '[', backslash: '\\', bracketright: ']', underscore: '_', braceleft: '{', bar: '|',
    braceright: '}', asciitilde: '~', endash: '–', emdash: '—', bullet: '•', ellipsis: '…', quotedblleft: '“',
    quotedblright: '”', quotesinglbase: '‚', quotedblbase: '„', exclamdown: '¡', questiondown: '¿', degree: '°',
    ordfeminine: 'ª', ordmasculine: 'º', multiply: '×', periodcentered: '·', guillemotleft: '«', guillemotright: '»',
    germandbls: 'ß', fi: 'fi', fl: 'fl', nbspace: ' ', uni00A0: ' ', arrowright: '→', copyright: '©', registered: '®',
  };
  const ACCENTS = { acute: '́', grave: '̀', dieresis: '̈', circumflex: '̂', tilde: '̃', cedilla: '̧', ring: '̊' };
  function glyph(name) {
    if (GLYPHS[name]) return GLYPHS[name];
    let match = /^uni([0-9A-F]{4})/i.exec(name) || /^u([0-9A-F]{4,6})$/i.exec(name);
    if (match) return String.fromCodePoint(parseInt(match[1], 16));
    match = /^([A-Za-z])(acute|grave|dieresis|circumflex|tilde|cedilla|ring)$/.exec(name);
    if (match) return (match[1] + ACCENTS[match[2]]).normalize('NFC');
    return /^[A-Za-z]$/.test(name) ? name : '';
  }

  function utf16(hex) {
    if (hex.length <= 2) return hex ? String.fromCharCode(parseInt(hex, 16)) : '';
    const units = [];
    for (let i = 0; i + 4 <= hex.length; i += 4) units.push(parseInt(hex.slice(i, i + 4), 16));
    return String.fromCharCode(...units);
  }

  // Mapa ToUnicode: código de la fuente → texto.
  function readCMap(text, font) {
    for (const block of text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
      const first = /<([0-9a-f]+)>/i.exec(block[1]);
      if (first) font.codeBytes = Math.max(1, Math.min(2, first[1].length / 2));
    }
    for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) font.map.set(parseInt(m[1], 16), utf16(m[2]));
    }
    for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const m of block[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(?:<([0-9a-f]*)>|\[([^\]]*)\])/gi)) {
        const low = parseInt(m[1], 16);
        const high = parseInt(m[2], 16);
        if (high < low || high - low > 65535) continue;
        if (m[3] !== undefined) {
          const base = utf16(m[3]);
          const last = base.charCodeAt(base.length - 1);
          for (let code = low; code <= high; code++) {
            font.map.set(code, base.slice(0, -1) + String.fromCharCode(last + code - low));
          }
        } else {
          [...m[4].matchAll(/<([0-9a-f]*)>/gi)].forEach((item, k) => font.map.set(low + k, utf16(item[1])));
        }
      }
    }
  }

  const multiply = (m, n) => [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
  ];
  const IDENTITY = [1, 0, 0, 1, 0, 0];

  async function pdfDocument(bytes) {
    const s = latin1(bytes);
    if (/\/Encrypt\s+(?:\d+\s+\d+\s+R|<<)/.test(s)) {
      throw new DocError('pdf_protected', 'El PDF está protegido con contraseña o permisos. Expórtalo de nuevo sin protección o pega el texto.');
    }
    const offsets = new Map();
    for (const m of s.matchAll(/(?:^|[\s>])(\d+)\s+\d+\s+obj\b/g)) offsets.set(Number(m[1]), m.index + m[0].length);
    const cache = new Map();
    const packed = new Map();

    function load(num) {
      if (cache.has(num)) return cache.get(num);
      cache.set(num, null);
      let value = null;
      if (offsets.has(num)) {
        const lexer = new Lexer(s, offsets.get(num));
        value = lexer.value();
        lexer.skip();
        if (value && typeof value === 'object' && !(value instanceof PName) && s.startsWith('stream', lexer.pos)) {
          let start = lexer.pos + 6;
          if (s[start] === '\r') start++;
          if (s[start] === '\n') start++;
          const length = resolve(value.Length);
          let end = -1;
          if (Number.isInteger(length) && length >= 0) {
            const after = new Lexer(s, start + length);
            after.skip();
            if (s.startsWith('endstream', after.pos)) end = start + length;
          }
          if (end < 0) {
            end = s.indexOf('endstream', start);
            if (end < 0) end = s.length;
          }
          value = new PStream(value, s.slice(start, end));
        }
      } else if (packed.has(num)) {
        const { text, at } = packed.get(num);
        value = new Lexer(text, at).value() ?? null;
      }
      cache.set(num, value);
      return value;
    }

    function resolve(value, depth = 0) {
      while (value instanceof PRef && depth++ < 20) value = load(value.num);
      return value instanceof PRef ? null : value;
    }

    async function decode(stream) {
      if (!(stream instanceof PStream)) return '';
      let data = bytesOf(stream.raw);
      const filter = resolve(stream.dict.Filter);
      for (const item of filter ? (Array.isArray(filter) ? filter : [filter]) : []) {
        const name = resolve(item)?.name;
        if (name === 'FlateDecode' || name === 'Fl') data = await inflate(data);
        else if (name === 'ASCIIHexDecode' || name === 'AHx') data = asciiHex(data);
        else if (name === 'ASCII85Decode' || name === 'A85') data = ascii85(data);
        else return '';
      }
      return latin1(data);
    }

    // Objetos guardados dentro de flujos de objetos (PDF 1.5 o posterior).
    for (const [num, at] of offsets) {
      const head = s.slice(at, at + 1024);
      const cut = head.indexOf('stream');
      if (!/\/Type\s*\/ObjStm/.test(cut >= 0 ? head.slice(0, cut) : head)) continue;
      const stream = load(num);
      if (!(stream instanceof PStream)) continue;
      const text = await decode(stream);
      const first = resolve(stream.dict.First);
      const count = resolve(stream.dict.N);
      if (!text || !Number.isInteger(first) || !Number.isInteger(count)) continue;
      const header = new Lexer(text.slice(0, first));
      for (let k = 0; k < count; k++) {
        const objectNumber = header.value();
        const offset = header.value();
        if (!Number.isInteger(objectNumber) || !Number.isInteger(offset)) break;
        if (!offsets.has(objectNumber)) packed.set(objectNumber, { text, at: first + offset });
      }
    }

    const typeOf = value => resolve(value?.Type)?.name;
    let pages = [];
    const roots = [...s.matchAll(/\/Root\s+(\d+)\s+\d+\s+R/g)];
    const catalog = roots.length ? resolve(new PRef(Number(roots[roots.length - 1][1]))) : null;
    const walk = (node, resources, depth) => {
      if (!node || depth > 30 || pages.length >= 300) return;
      const own = node.Resources !== undefined ? node.Resources : resources;
      const kids = resolve(node.Kids);
      if (Array.isArray(kids)) for (const kid of kids) walk(resolve(kid), own, depth + 1);
      else if (typeOf(node) === 'Page' || node.Contents !== undefined) pages.push({ node, resources: own });
    };
    walk(resolve(catalog?.Pages), null, 0);
    if (!pages.length) {
      pages = [...offsets.keys(), ...packed.keys()].sort((a, b) => a - b).map(load)
        .filter(node => node && typeOf(node) === 'Page').map(node => ({ node, resources: node.Resources }));
    }
    return { pages, resolve, decode };
  }

  async function pdfPieces(doc) {
    const { resolve, decode } = doc;
    const fonts = new Map();

    async function loadFont(ref) {
      const dict = resolve(ref);
      if (!dict || typeof dict !== 'object') return null;
      if (fonts.has(dict)) return fonts.get(dict);
      const subtype = resolve(dict.Subtype)?.name;
      const font = { twoByte: false, map: new Map(), widths: new Map(), defaultWidth: 0, scale: 0.001, encoding: null };
      if (subtype === 'Type0') {
        font.twoByte = true;
        const descendant = resolve(resolve(dict.DescendantFonts)?.[0]);
        font.defaultWidth = Number(resolve(descendant?.DW)) || 1000;
        const widths = resolve(descendant?.W) || [];
        for (let i = 0; i + 1 < widths.length;) {
          const first = resolve(widths[i]);
          const next = resolve(widths[i + 1]);
          if (Array.isArray(next)) {
            next.forEach((value, k) => font.widths.set(first + k, Number(resolve(value)) || 0));
            i += 2;
          } else {
            const width = Number(resolve(widths[i + 2])) || 0;
            for (let code = first; code <= next && code - first < 65536; code++) font.widths.set(code, width);
            i += 3;
          }
        }
      } else {
        const first = Number(resolve(dict.FirstChar)) || 0;
        const widths = resolve(dict.Widths) || [];
        widths.forEach((value, k) => font.widths.set(first + k, Number(resolve(value)) || 0));
        const descriptor = resolve(dict.FontDescriptor);
        font.defaultWidth = Number(resolve(descriptor?.MissingWidth)) || (widths.length ? 0 : 500);
        if (subtype === 'Type3') {
          const matrix = resolve(dict.FontMatrix);
          font.scale = Number(resolve(matrix?.[0])) || 0.001;
        }
        const encoding = resolve(dict.Encoding);
        const base = (encoding instanceof PName ? encoding : resolve(encoding?.BaseEncoding))?.name;
        const table = base === 'MacRomanEncoding' ? macRoman : winAnsi;
        const differences = new Map();
        let code = 0;
        for (const item of resolve(encoding?.Differences) || []) {
          const value = resolve(item);
          if (typeof value === 'number') code = value;
          else if (value instanceof PName) differences.set(code++, glyph(value.name));
        }
        font.encoding = c => (differences.has(c) ? differences.get(c) : table(c));
      }
      const toUnicode = resolve(dict.ToUnicode);
      if (toUnicode instanceof PStream) {
        readCMap(await decode(toUnicode), font);
        if (subtype === 'Type0' && font.codeBytes === 1) font.twoByte = false;
      }
      fonts.set(dict, font);
      return font;
    }

    // Bordes horizontales de las tablas (líneas y rectángulos finos, o el borde de un fondo):
    // marcan dónde empieza cada fila.
    async function run(content, resources, ctm, pieces, depth, rules) {
      const lexer = new Lexer(content);
      const res = resolve(resources) || {};
      const fontDict = resolve(res.Font) || {};
      const xobjects = resolve(res.XObject) || {};
      let state = { ctm, font: null, size: 0, Tc: 0, Tw: 0, Th: 1, TL: 0, Ts: 0 };
      const stack = [];
      let tm = IDENTITY;
      let tlm = IDENTITY;
      let operands = [];
      const number = (index, fallback = 0) => {
        const value = operands[index];
        return typeof value === 'number' ? value : fallback;
      };
      let path = [];
      let point = null;
      const toPage = (x, y) => [state.ctm[0] * x + state.ctm[2] * y + state.ctm[4], state.ctm[1] * x + state.ctm[3] * y + state.ctm[5]];
      const paint = () => {
        for (const shape of path) {
          const xs = shape.map(corner => corner[0]);
          const ys = shape.map(corner => corner[1]);
          const left = Math.min(...xs);
          const right = Math.max(...xs);
          const bottom = Math.min(...ys);
          const top = Math.max(...ys);
          if (right - left < 10) continue;
          if (top - bottom <= 3) rules.push({ y: (top + bottom) / 2, x0: left, x1: right });
          else if (shape.length === 4) rules.push({ y: top, x0: left, x1: right }, { y: bottom, x0: left, x1: right });
        }
        path = [];
        point = null;
      };
      const nextLine = () => {
        tlm = multiply([1, 0, 0, 1, 0, -state.TL], tlm);
        tm = tlm;
      };
      const show = str => {
        const font = state.font;
        if (!(str instanceof PStr) || !font) return;
        const bytes = str.bytes;
        const step = font.twoByte ? 2 : 1;
        const scale = [state.size * state.Th, 0, 0, state.size, 0, state.Ts];
        const start = multiply(scale, multiply(tm, state.ctm));
        let text = '';
        for (let i = 0; i < bytes.length; i += step) {
          const code = step === 2 ? (bytes.charCodeAt(i) << 8) | (bytes.charCodeAt(i + 1) || 0) : bytes.charCodeAt(i);
          text += font.map.get(code) ?? (font.encoding ? font.encoding(code) : '');
          const width = (font.widths.get(code) ?? font.defaultWidth) * font.scale;
          const tx = (width * state.size + state.Tc + (step === 1 && code === 32 ? state.Tw : 0)) * state.Th;
          tm = multiply([1, 0, 0, 1, tx, 0], tm);
        }
        const end = multiply(scale, multiply(tm, state.ctm));
        const [a, b, c, d, x, y] = start;
        // Solo texto horizontal.
        if (Math.abs(b) > Math.abs(a) * 0.2 || Math.abs(c) > Math.abs(d) * 0.2 || a <= 0) return;
        pieces.push({ x0: x, x1: Math.max(x, end[4]), y, size: Math.abs(d) || 1, text });
      };
      for (;;) {
        const value = lexer.value();
        if (value === undefined) break;
        if (!(value instanceof POp)) {
          operands.push(value);
          if (operands.length > 64) operands = operands.slice(-64);
          continue;
        }
        switch (value.op) {
          case 'q': stack.push({ ...state }); break;
          case 'Q': state = stack.pop() || state; break;
          case 'cm':
            if (operands.length >= 6) state.ctm = multiply(operands.slice(-6).map(v => Number(v) || 0), state.ctm);
            break;
          case 'BT': tm = tlm = IDENTITY; break;
          case 're':
            if (operands.length >= 4 && path.length < 5000) {
              const [x, y, w, h] = operands.slice(-4).map(v => Number(v) || 0);
              path.push([toPage(x, y), toPage(x + w, y), toPage(x + w, y + h), toPage(x, y + h)]);
            }
            break;
          case 'm': point = toPage(number(0), number(1)); break;
          case 'l': {
            const next = toPage(number(0), number(1));
            if (point && path.length < 5000) path.push([point, next]);
            point = next;
            break;
          }
          case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*': paint(); break;
          case 'n': path = []; point = null; break;
          case 'Tf': {
            const name = operands[operands.length - 2];
            state.font = name instanceof PName ? await loadFont(fontDict[name.name]) : null;
            state.size = number(operands.length - 1);
            break;
          }
          case 'Tc': state.Tc = number(0); break;
          case 'Tw': state.Tw = number(0); break;
          case 'Tz': state.Th = number(0, 100) / 100; break;
          case 'TL': state.TL = number(0); break;
          case 'Ts': state.Ts = number(0); break;
          case 'TD': state.TL = -number(1);
          // falls through
          case 'Td': tlm = multiply([1, 0, 0, 1, number(0), number(1)], tlm); tm = tlm; break;
          case 'Tm':
            if (operands.length >= 6) tm = tlm = operands.slice(-6).map(v => Number(v) || 0);
            break;
          case 'T*': nextLine(); break;
          case "'": nextLine(); show(operands[0]); break;
          case '"': state.Tw = number(0); state.Tc = number(1); nextLine(); show(operands[2]); break;
          case 'Tj': show(operands[0]); break;
          case 'TJ':
            for (const item of Array.isArray(operands[0]) ? operands[0] : []) {
              if (item instanceof PStr) show(item);
              else if (typeof item === 'number') tm = multiply([1, 0, 0, 1, -item / 1000 * state.size * state.Th, 0], tm);
            }
            break;
          case 'Do': {
            const name = operands[0];
            const form = name instanceof PName ? resolve(xobjects[name.name]) : null;
            if (depth < 4 && form instanceof PStream && resolve(form.dict.Subtype)?.name === 'Form') {
              const matrix = resolve(form.dict.Matrix);
              const m = Array.isArray(matrix) && matrix.length === 6 ? matrix.map(v => Number(resolve(v)) || 0) : IDENTITY;
              await run(await decode(form), form.dict.Resources ?? resources, multiply(m, state.ctm), pieces, depth + 1, rules);
            }
            break;
          }
          case 'BI': {
            // Imagen dentro del contenido: se salta hasta "EI".
            const data = /\sID\s/.exec(content.slice(lexer.pos));
            if (!data) { lexer.pos = content.length; break; }
            const after = lexer.pos + data.index + data[0].length;
            const end = /\sEI(?=\s|$)/g;
            end.lastIndex = after;
            const found = end.exec(content);
            lexer.pos = found ? found.index + found[0].length : content.length;
            break;
          }
        }
        operands = [];
      }
    }

    const pages = [];
    for (const page of doc.pages) {
      const contents = resolve(page.node.Contents);
      const list = Array.isArray(contents) ? contents.map(item => resolve(item)) : [contents];
      let content = '';
      for (const stream of list) content += (await decode(stream)) + '\n';
      const pieces = [];
      const rules = [];
      await run(content, page.resources, IDENTITY, pieces, 0, rules);
      pages.push({ pieces, rules });
    }
    return pages;
  }

  // Trozos de texto de una página → líneas (de arriba abajo) con sus celdas (de izquierda a derecha).
  // Un hueco de más de ~1 letra separa celdas (columnas de una tabla o tabulaciones).
  // Junta trozos de texto de una línea: sin espacio si están pegados (letras con ajuste de
  // espaciado), con espacio si hay un hueco de más de ~1/6 de letra.
  function joinPieces(pieces, size) {
    let text = '';
    let end = -Infinity;
    for (const piece of pieces) {
      const gap = piece.x0 - end;
      if (text && gap > size * 0.15 && !/\s$/.test(text) && !/^\s/.test(piece.text)) text += ' ';
      text += piece.text;
      end = Math.max(end, piece.x1);
    }
    return clean(text);
  }

  // Trozos de texto de una página → líneas (de arriba abajo). Cada línea guarda sus trozos y
  // sus celdas: un hueco de más de ~1 letra separa celdas (columnas o tabulaciones).
  function pageLines({ pieces, rules }) {
    const sorted = pieces.filter(piece => piece.text).sort((a, b) => b.y - a.y || a.x0 - b.x0);
    const lines = [];
    for (const piece of sorted) {
      const line = lines.slice(-3).find(item => Math.abs(item.y - piece.y) <= Math.max(item.size, piece.size) * 0.35);
      if (line) {
        line.pieces.push(piece);
        line.size = Math.max(line.size, piece.size);
      } else lines.push({ y: piece.y, size: piece.size, pieces: [piece] });
    }
    return lines.map(line => {
      line.pieces.sort((a, b) => a.x0 - b.x0);
      const groups = [];
      for (const piece of line.pieces) {
        const group = groups[groups.length - 1];
        if (group && piece.x0 - group.x1 <= line.size * 0.9) {
          group.pieces.push(piece);
          group.x1 = Math.max(group.x1, piece.x1);
        } else groups.push({ x0: piece.x0, x1: piece.x1, pieces: [piece] });
      }
      const cells = groups.map(group => ({ ...group, text: joinPieces(group.pieces, line.size) })).filter(cell => cell.text);
      return { y: line.y, size: line.size, pieces: line.pieces, cells, rules };
    }).filter(line => line.cells.length);
  }

  // Encabezado con dos títulos en una celda ("SERIES REPS" en columnas angostas): se separa en
  // títulos conocidos y cada uno toma la posición de su texto.
  function headerCells(line) {
    const out = [];
    for (const cell of line.cells) {
      const words = cell.text.split(' ');
      let best = null;
      const search = (from, parts, fields) => {
        if (from === words.length) {
          if (parts.length > 1 && (!best || parts.length > best.length)) best = parts;
          return;
        }
        for (let to = from + 1; to <= Math.min(words.length, from + 3); to++) {
          const text = words.slice(from, to).join(' ');
          const field = X.headerField(text, false);
          if (field && !fields.includes(field)) search(to, [...parts, { text, word: from }], [...fields, field]);
        }
      };
      if (words.length > 1 && words.length <= 8) search(0, [], []);
      if (!best) {
        out.push(cell);
        continue;
      }
      // Posición de cada palabra: la del trozo donde empieza, repartida por letras dentro del trozo.
      const positions = [];
      let at = 0;
      const joined = cell.text;
      for (const piece of cell.pieces) {
        const text = clean(piece.text);
        if (!text) continue;
        const found = joined.indexOf(text, at);
        if (found < 0) continue;
        positions.push({ from: found, to: found + text.length, x0: piece.x0, x1: piece.x1 });
        at = found + text.length;
      }
      const xAt = offset => {
        const piece = positions.find(item => offset >= item.from && offset < item.to);
        if (!piece) return cell.x0 + (cell.x1 - cell.x0) * offset / Math.max(1, joined.length);
        return piece.x0 + (piece.x1 - piece.x0) * (offset - piece.from) / Math.max(1, piece.to - piece.from);
      };
      best.forEach((part, k) => {
        const offset = words.slice(0, part.word).join(' ').length + (part.word ? 1 : 0);
        const next = best[k + 1];
        const end = next ? words.slice(0, next.word).join(' ').length : joined.length;
        out.push({ x0: xAt(offset), x1: xAt(Math.max(offset, end - 1)), text: part.text });
      });
    }
    return out;
  }

  // Líneas del PDF → filas. Después de un encabezado (EJERCICIO, SERIES…) cada celda va a la
  // columna que tiene encima. Con bordes, las líneas entre dos bordes son una sola fila de la
  // tabla (celdas de varias líneas o centradas). Sin bordes, una línea sin ejercicio es el texto
  // que no cupo en una celda: va con la fila de arriba o, si la celda está centrada, con la de
  // abajo; las separa el hueco más grande entre las dos filas.
  function pdfRows(pages) {
    const rows = [];
    let number = 0;
    let anchors = null;
    let header = null;
    const join = (cells, extra, before) => {
      for (const [col, text] of extra) {
        const own = cells.get(col);
        cells.set(col, own ? (before ? text + ' ' + own : own + ' ' + text) : text);
      }
    };
    // Borde horizontal más cercano por encima de la línea, dentro del ancho de la tabla.
    const borderAbove = line => {
      const left = Math.min(...line.cells.map(cell => cell.x0));
      const right = Math.max(...line.cells.map(cell => cell.x1));
      let nearest = null;
      for (const rule of line.rules) {
        if (rule.y > line.y && rule.x0 <= right && rule.x1 >= left && (nearest === null || rule.y < nearest)) nearest = rule.y;
      }
      return nearest === null ? null : Math.round(nearest * 2) / 2;
    };
    // Una línea hecha solo de títulos (p. ej. "RPE" sobre el resto del encabezado centrado).
    const onlyTitles = (line, near) => line && Math.abs(line.y - near.y) <= near.size * 1.3 &&
      headerCells(line).every(cell => X.headerField(cell.text, false));
    for (const lines of pages) {
      const items = [];
      let tableOnPage = false;
      let last = null;
      let previousSets = '';
      for (let index = 0; index < lines.length; index++) {
        const line = lines[index];
        const plainCells = new Map(line.cells.map((cell, k) => [k + 1, cell.text]));
        let titles = headerCells(line);
        let columns = X.headerColumns({ cells: new Map(titles.map((cell, k) => [k + 1, cell.text])) }, true);
        if (columns) {
          const above = items[items.length - 1];
          if (above?.line === lines[index - 1] && onlyTitles(lines[index - 1], line)) {
            items.pop();
            titles = [...titles, ...headerCells(lines[index - 1])];
          }
          if (onlyTitles(lines[index + 1], line)) titles = [...titles, ...headerCells(lines[++index])];
          titles.sort((a, b) => a.x0 - b.x0);
          columns = X.headerColumns({ cells: new Map(titles.map((cell, k) => [k + 1, cell.text])) }, true) || columns;
        }
        const titleCells = new Map(titles.map((cell, k) => [k + 1, cell.text]));
        if (columns) {
          const key = titles.map(cell => cell.text).join('|');
          // El encabezado que se repite arriba de cada página: la tabla sigue.
          if (header && key === header.key && !tableOnPage) {
            tableOnPage = true;
            items.push({ kind: 'break' });
            continue;
          }
          header = { key, columns };
          anchors = titles.map((cell, k) => ({ x: cell.x0, col: k + 1 }));
          previousSets = '';
          last = { kind: 'main', row: { row: 0, cells: titleCells, free: false }, y: line.y, size: line.size, border: borderAbove(line) };
          items.push(last);
          tableOnPage = true;
          continue;
        }
        const single = line.cells.length === 1 ? line.cells[0] : null;
        // Un párrafo fuera de la tabla: empieza antes de la tabla o pasa por encima de varias columnas.
        const paragraph = !anchors || (single && (single.x0 < anchors[0].x - 3 ||
          anchors.some(anchor => anchor.x > single.x0 + 3 && anchor.x < single.x1 - 3)));
        if (paragraph) {
          items.push({ kind: 'paragraph', row: { row: 0, cells: plainCells, free: line.cells.length === 1 }, line });
          last = null;
          continue;
        }
        // Cada trozo de texto va a la columna que tiene encima (dos columnas angostas pueden
        // quedar casi pegadas y formar una sola celda).
        const byColumn = new Map();
        for (const piece of line.pieces) {
          let col = anchors[0].col;
          for (const anchor of anchors) if (anchor.x - 3 <= piece.x0) col = anchor.col;
          if (!byColumn.has(col)) byColumn.set(col, []);
          byColumn.get(col).push(piece);
        }
        const cells = new Map();
        for (const [col, pieces] of byColumn) {
          const text = joinPieces(pieces, line.size);
          if (text) cells.set(col, text);
        }
        // La línea principal de una fila es la que tiene las series (o las repeticiones, sin
        // columna de series). Lo que no cupo en otra línea (nombre largo, "/ 5" o "8,5" de una
        // progresión) no las tiene, o sigue a una celda que termina en "/".
        const key = header.columns.sets || header.columns.reps;
        const own = cells.get(key) || '';
        const main = Boolean(own) && !/^\s*\//.test(own) && !/\/\s*$/.test(previousSets);
        previousSets = own;
        const border = borderAbove(line);
        tableOnPage = true;
        if (border !== null && last && last.border === border) {
          join(last.row.cells, cells, false);
          if (main) last.kind = 'main';
          continue;
        }
        last = { kind: main ? 'main' : 'part', row: { row: 0, cells, free: false }, y: line.y, size: line.size, border };
        items.push(last);
      }
      for (let i = 0; i < items.length;) {
        if (items[i].kind !== 'part' || items[i].border !== null) {
          i++;
          continue;
        }
        let j = i;
        while (j < items.length && items[j].kind === 'part' && items[j].border === null) j++;
        const above = items[i - 1]?.kind === 'main' ? items[i - 1] : null;
        const below = items[j]?.kind === 'main' ? items[j] : null;
        let split = j;
        if (below) {
          const ys = [above ? above.y : Infinity, ...items.slice(i, j).map(item => item.y), below.y];
          let widest = -1;
          for (let k = 0; k < ys.length - 1; k++) {
            if (ys[k] - ys[k + 1] > widest) {
              widest = ys[k] - ys[k + 1];
              split = i + k;
            }
          }
        }
        if (above) {
          let lastY = above.lastY ?? above.y;
          for (let k = i; k < split && lastY - items[k].y <= items[k].size * 1.9; k++) {
            join(above.row.cells, items[k].row.cells, false);
            lastY = above.lastY = items[k].y;
            items[k].kind = 'merged';
          }
        }
        if (below) {
          let topY = below.y;
          for (let k = j - 1; k >= split && items[k].y - topY <= items[k].size * 1.9; k--) {
            join(below.row.cells, items[k].row.cells, true);
            topY = items[k].y;
            items[k].kind = 'merged';
          }
        }
        i = j;
      }
      for (const item of items) {
        if (item.row && item.kind !== 'merged') rows.push({ ...item.row, row: ++number });
      }
    }
    return rows;
  }

  async function readPdf(bytes) {
    const doc = await pdfDocument(bytes);
    const pages = await pdfPieces(doc);
    return pdfRows(pages.map(pageLines));
  }

  /* ── Archivo → rutina ── */
  function finish(rows, kind, options) {
    const result = X.parseRoutine(rows, { ...options, lines: true });
    if (result.days.length) return { kind, ...result };
    if (!rows.length) {
      throw new DocError('empty', kind === 'pdf'
        ? 'El PDF no tiene texto que se pueda leer (¿es una foto o un escaneo?). Expórtalo desde Word o Google Docs, o pega el texto.'
        : 'El archivo está vacío.');
    }
    throw new DocError('no_routine', 'No encontramos ejercicios. Usa la plantilla (columnas EJERCICIO, SERIES y REPS) ' +
      'o escribe cada ejercicio en una línea, como «Press banca 4x8 RPE 8».');
  }

  // options.library: nombres de la biblioteca de ejercicios (como en el Excel).
  async function parseRoutineFile(buffer, fileName = '', options = {}) {
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength > MAX_FILE_BYTES) throw new DocError('too_large', 'El archivo supera los 10 MB.');
    const head = latin1(bytes.subarray(0, 1024));
    const extension = (/\.([a-z0-9]+)$/i.exec(fileName)?.[1] || '').toLowerCase();
    if (head.includes('%PDF') || extension === 'pdf') return finish(await readPdf(bytes), 'pdf', options);
    if (head.startsWith('PK')) {
      let read;
      try {
        read = X.openZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      } catch {
        throw new DocError('unreadable', 'No pudimos abrir el archivo. Revisa que sea Word (.docx), PDF, Excel (.xlsx) o texto.');
      }
      if (await read('xl/workbook.xml')) {
        return { kind: 'xlsx', ...await X.parseRoutineWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), options) };
      }
      const word = await read('word/document.xml');
      if (word) return finish(xmlRows(word, DOCX), 'docx', options);
      const odt = await read('content.xml');
      if (odt) return finish(xmlRows(odt, ODT), 'odt', options);
      if (await read('Index/Document.iwa')) {
        throw new DocError('pages', 'Es un archivo de Pages. En Pages usa Archivo → Exportar a → Word o PDF.');
      }
      throw new DocError('unreadable', 'No reconocemos el archivo. Usa Word (.docx), PDF, Excel (.xlsx) o texto.');
    }
    if (head.startsWith('\xd0\xcf\x11\xe0')) {
      throw new DocError('old_word', 'Es un Word antiguo (.doc). Ábrelo y guárdalo como .docx, o expórtalo a PDF.');
    }
    if (head.startsWith('{\\rtf')) throw new DocError('rtf', 'Guarda el documento como Word (.docx) o PDF.');
    const text = decodeText(bytes);
    if ((text.match(/\0/g) || []).length > 8) {
      throw new DocError('unreadable', 'No reconocemos el archivo. Usa Word (.docx), PDF, Excel (.xlsx) o texto.');
    }
    return finish(textRows(text), 'text', options);
  }

  function parseRoutineText(text, options = {}) {
    return finish(textRows(text), 'text', options);
  }

  /* ── Plantilla de Word ── */
  const TEMPLATE_COLUMNS = [
    ['DÍA', 2000], ['EJERCICIO', 3200], ['TIPO', 1250], ['SERIES', 950], ['REPS', 1350],
    ['RPE OBJETIVO', 2050], ['DESCANSO', 1250], ['NOTAS', 3348],
  ];
  const TEMPLATE_DAYS = [
    ['Día 1 · Torso A', [
      ['Press banca', 'Básico', '4', '6-8', '7 / 7,5 / 8 / 8,5', '3 min', 'Pausa de 1 s en el pecho'],
      ['Remo con barra', 'Básico', '4', '8', '7 / 7,5 / 8 / 8,5', '2 min', ''],
      ['Press militar con mancuernas', 'Accesorio', '3', '10 / 10 / 8 / 8', '8', '90 s', ''],
      ['Jalón al pecho', 'Accesorio', '3', '10-12', '8', '90 s', ''],
      ['Curl bíceps', 'Accesorio', '3', '12', '9', '60 s', 'Controla la bajada'],
    ]],
    ['Día 2 · Pierna', [
      ['Sentadilla con barra', 'Básico', '4 / 4 / 5 / 5', '5', '7 / 7,5 / 8 / 8,5', '3 min', ''],
      ['Peso muerto rumano', 'Básico', '3', '8', '7 / 7,5 / 8 / 8', '2 min', ''],
      ['Prensa de piernas', 'Accesorio', '3', '12', '8', '2 min', ''],
      ['Curl femoral', 'Accesorio', '3', '12-15', '9', '60 s', ''],
      ['Elevación de talones', 'Accesorio', '4', '15', '9', '60 s', ''],
    ]],
    ['Día 3 · Torso B', [
      ['Press banca inclinado con mancuernas', 'Básico', '4', '8-10', '7 / 7,5 / 8 / 8,5', '2 min', ''],
      ['Dominadas', 'Básico', '4', '6-8', '8', '2 min', 'Con liga si hace falta'],
      ['Vuelos laterales con mancuernas', 'Accesorio', '3', '12-15', '9', '60 s', ''],
      ['Extensión tríceps', 'Accesorio', '3', '12', '9', '60 s', ''],
      ['Plancha', 'Accesorio', '3', '30 s', '', '60 s', 'Cuerpo firme'],
    ]],
  ];
  const TEMPLATE_NOTES = [
    'Una fila por ejercicio. En DÍA escribe «Día 1 · Nombre del día» solo en la primera fila de cada día.',
    'SERIES: un número. REPS: 8, 8-12, 12/lado, 30 s o AMRAP. RPE OBJETIVO: de 5 a 10. DESCANSO: 90 s, 2 min o 1:30.',
    'Progresión de 4 semanas: separa con / el valor de cada semana (RPE 7 / 7,5 / 8 / 8,5). Un solo valor se repite las 4 semanas.',
    'TIPO y NOTAS son opcionales. También puedes sumar las columnas PESO (kg) o RIR.',
    'Para importarla: panel del entrenador → el cliente → Asignar rutina → Importar rutina. Sirve en Word o exportada a PDF.',
  ];

  const xmlEscape = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const wordRun = (text, props = '') => '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') +
    '<w:t xml:space="preserve">' + xmlEscape(text) + '</w:t></w:r>';
  const wordPara = (runs, props = '') => '<w:p>' + (props ? '<w:pPr>' + props + '</w:pPr>' : '') + runs + '</w:p>';

  function templateDocument() {
    const width = TEMPLATE_COLUMNS.reduce((sum, [, w]) => sum + w, 0);
    const cell = (text, w, { fill = '', props = '' } = {}) => '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' +
      (fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + fill + '"/>' : '') + '<w:vAlign w:val="top"/></w:tcPr>' +
      wordPara(text ? wordRun(text, props) : '', '<w:spacing w:before="40" w:after="40"/>') + '</w:tc>';
    const row = (cells, header = false) => '<w:tr><w:trPr><w:cantSplit/>' + (header ? '<w:tblHeader/>' : '') + '</w:trPr>' +
      cells + '</w:tr>';
    let rows = row(TEMPLATE_COLUMNS.map(([label, w]) =>
      cell(label, w, { fill: '1F2A37', props: '<w:b/><w:color w:val="FFFFFF"/><w:sz w:val="18"/>' })).join(''), true);
    for (const [day, exercises] of TEMPLATE_DAYS) {
      exercises.forEach((exercise, index) => {
        const values = [index ? '' : day, ...exercise];
        rows += row(values.map((value, k) => cell(value, TEMPLATE_COLUMNS[k][1], {
          fill: index === 0 ? 'EEF2F6' : '',
          props: k === 0 ? '<w:b/>' : '',
        })).join(''));
      });
    }
    const border = side => '<w:' + side + ' w:val="single" w:sz="4" w:space="0" w:color="C3CBD5"/>';
    const table = '<w:tbl><w:tblPr><w:tblW w:w="' + width + '" w:type="dxa"/><w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('') +
      '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="90" w:type="dxa"/>' +
      '<w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' +
      TEMPLATE_COLUMNS.map(([, w]) => '<w:gridCol w:w="' + w + '"/>').join('') + '</w:tblGrid>' + rows + '</w:tbl>';
    const notes = TEMPLATE_NOTES.map(text => wordPara(wordRun(text, '<w:color w:val="5B6573"/><w:sz w:val="18"/>'),
      '<w:spacing w:after="40"/>')).join('');
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      wordPara(wordRun('Rutina · Mes 1', '<w:b/><w:sz w:val="36"/>'), '<w:spacing w:after="60"/>') +
      wordPara(wordRun('Cliente: ', '<w:b/>') + wordRun('nombre del cliente'), '<w:spacing w:after="160"/>') +
      notes + wordPara('', '<w:spacing w:after="120"/>') + table + wordPara('') +
      '<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' +
      '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr>' +
      '</w:body></w:document>';
  }

  const TEMPLATE_STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>' +
    '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="20"/><w:szCs w:val="20"/>' +
    '<w:lang w:val="es-ES"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="80" w:line="259" w:lineRule="auto"/>' +
    '</w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/>' +
    '</w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr>' +
    '<w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/>' +
    '<w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';

  const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  function crc32(bytes) {
    let crc = ~0;
    for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 255] ^ (crc >>> 8);
    return ~crc >>> 0;
  }

  // ZIP sin compresión (suficiente para un .docx pequeño).
  function zipStore(files) {
    const encoder = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;
    for (const [name, content] of files) {
      const data = encoder.encode(content);
      const fileName = encoder.encode(name);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(10, 0, true);
      local.setUint16(12, 0x5c21, true); // 1 de enero de 2026
      local.setUint32(14, crc, true);
      local.setUint32(18, data.length, true);
      local.setUint32(22, data.length, true);
      local.setUint16(26, fileName.length, true);
      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(14, 0x5c21, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, data.length, true);
      entry.setUint32(24, data.length, true);
      entry.setUint16(28, fileName.length, true);
      entry.setUint32(42, offset, true);
      parts.push(new Uint8Array(local.buffer), fileName, data);
      central.push(new Uint8Array(entry.buffer), fileName);
      offset += 30 + fileName.length + data.length;
    }
    const size = central.reduce((sum, part) => sum + part.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, size, true);
    end.setUint32(16, offset, true);
    const all = [...parts, ...central, new Uint8Array(end.buffer)];
    const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of all) {
      out.set(part, at);
      at += part.length;
    }
    return out;
  }

  function templateDocx() {
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
    return zipStore([
      ['[Content_Types].xml', xml + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '</Types>'],
      ['_rels/.rels', xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' + rel + 'officeDocument" Target="word/document.xml"/></Relationships>'],
      ['word/_rels/document.xml.rels', xml + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="' + rel + 'styles" Target="styles.xml"/></Relationships>'],
      ['word/document.xml', templateDocument()],
      ['word/styles.xml', TEMPLATE_STYLES],
    ]);
  }

  // Lo mismo que la plantilla, como texto para pegar (una línea por ejercicio).
  function templateText() {
    return TEMPLATE_DAYS.map(([day, exercises]) => day + '\n' + exercises.map(([name, tipo, sets, reps, rpe, rest, note]) =>
      name + ' ' + sets.replace(/ /g, '') + 'x' + reps.replace(/ /g, '') + (rpe ? ' RPE ' + rpe.replace(/ /g, '') : '') +
      ' desc ' + rest + ' · ' + tipo + (note ? ' · Nota: ' + note : '')).join('\n')).join('\n\n');
  }

  return { DocError, parseRoutineFile, parseRoutineText, templateDocx, templateText, textRows };
});
