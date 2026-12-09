// Run: node --test tests/rutina-doc-regression.cjs
// Rutina desde un documento (Word, PDF o texto) con progresión semana a semana.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

async function doc() {
  await import('../pilot/rutina-excel.js');
  await import('../pilot/rutina-doc.js');
  return globalThis.StrengthLabDoc;
}

const arrayBuffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const week = (day, index) => day.weeks.map(list => list[index]);

test('the Word template reads back as three days with a four-week progression', async () => {
  const D = await doc();
  const result = await D.parseRoutineFile(arrayBuffer(D.templateDocx()), 'Plantilla rutina.docx', {});
  assert.equal(result.kind, 'docx');
  assert.equal(result.weeks, 4);
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.days.map(day => [day.number, day.title, day.exercises.length]),
    [[1, 'Torso A', 5], [2, 'Pierna', 5], [3, 'Torso B', 5]]);
  const [torso, pierna] = result.days;
  assert.deepEqual(week(torso, 0).map(item => item.rpe), ['7', '7.5', '8', '8.5']);
  assert.deepEqual(week(torso, 0).map(item => [item.tipo, item.sets, item.reps, item.rest]), Array(4).fill(['Básico', 4, '6–8', 180]));
  assert.equal(torso.exercises[0].note, 'Pausa de 1 s en el pecho');
  assert.deepEqual(week(torso, 2).map(item => item.reps), ['10', '10', '8', '8']);
  assert.deepEqual(week(torso, 3).map(item => item.rpe), ['8', '8', '8', '8']);
  assert.deepEqual(week(pierna, 0).map(item => item.sets), [4, 4, 5, 5]);
  // Sin días de la semana: el panel suma los días a los que ya tiene el cliente.
  assert.equal(result.schedule, null);
  // El mismo ejemplo en texto da la misma rutina.
  const text = D.parseRoutineText(D.templateText(), {});
  assert.deepEqual(text.days.map(day => day.weeks), result.days.map(day => day.weeks));
});

test('one exercise per line: sets × reps, RPE, RIR, kilos, rest, type, notes and weekday titles', async () => {
  const D = await doc();
  const result = D.parseRoutineText([
    'RUTINA MES 1 · Objetivo: fuerza 3x semana',
    'DÍA 1 – Torso A',
    '1. Press banca 4x6-8 RPE 7/7,5/8/8,5 desc 3 min · Básico · Nota: pausa en el pecho',
    '2) Remo con barra: 4 x 10 @8 90 s',
    '• Vuelos laterales con mancuernas 3x12-15 RIR 2 (Accesorio)',
    'Fondos 3 x 10/8/8/6 RPE 8',
    'Plancha 3x30 s',
    'algo raro 3 por 8',
    'Día 2: Pierna',
    '[Básico] Sentadilla 5x5 / 5x4 / 5x3 / 3x3 @7/8/8,5/9',
    'Peso muerto rumano 3x8 60/62,5/65/67,5 kg desc 2 min',
    'Bicicleta 15 min',
    'Sentadilla búlgara 3 series de 10/lado',
    'Miércoles – Torso B',
    'Press militar 3x8 RPE 8',
  ].join('\n'), { library: ['Press banca', 'Remo con barra', 'Sentadilla'] });
  assert.equal(result.weeks, 4);
  assert.deepEqual(result.days.map(day => [day.number, day.title, day.weekday]), [[1, 'Torso A', null], [2, 'Pierna', null], [3, 'Torso B', 3]]);
  const [torso, pierna] = result.days;
  assert.deepEqual(torso.exercises.map(item => item.name), ['Press banca', 'Remo con barra', 'Vuelos laterales con mancuernas', 'Fondos', 'Plancha']);
  const [banca, remo, vuelos, fondos, plancha] = torso.exercises;
  assert.deepEqual([banca.tipo, banca.sets, banca.reps, banca.rpe, banca.rest, banca.note], ['Básico', 4, '6–8', '7', 180, 'Pausa en el pecho']);
  assert.deepEqual([remo.sets, remo.reps, remo.rpe, remo.rest], [4, '10', '8', 90]);
  assert.deepEqual([vuelos.tipo, vuelos.effort, vuelos.rpe], ['Accesorio', 'rir', '2']);
  assert.deepEqual(week(torso, 3).map(item => item.reps), ['10', '8', '8', '6']);
  assert.equal(plancha.reps, '30 s');
  assert.ok(result.warnings.some(text => text.includes('algo raro')));
  assert.deepEqual(week(pierna, 0).map(item => [item.sets, item.reps, item.rpe]), [[5, '5', '7'], [5, '4', '8'], [5, '3', '8.5'], [3, '3', '9']]);
  assert.equal(pierna.exercises[0].tipo, 'Básico');
  assert.deepEqual(week(pierna, 1).map(item => item.weight), ['60', '62.5', '65', '67.5']);
  assert.deepEqual([pierna.exercises[2].sets, pierna.exercises[2].reps], [1, '15 min']);
  assert.equal(pierna.exercises[3].reps, '10/lado');
});

test('a table pasted from Google Docs: tabs, a DÍA column and a progression', async () => {
  const D = await doc();
  const result = D.parseRoutineText([
    'Cliente: Ana',
    'DÍA\tEJERCICIO\tTIPO\tSERIES\tREPS\tRPE OBJETIVO\tDESCANSO\tNOTAS',
    'Día 1 · Torso A\tPress banca\tBásico\t4\t6-8\t7 / 7,5 / 8 / 8,5\t3 min\t',
    '\tRemo con barra\tBásico\t4\t8\t8\t2 min\tEspalda neutra',
    'Día 2 · Pierna\tSentadilla con barra\tBásico\t4 / 4 / 5 / 5\t5\t7 / 8\t3 min\t',
    '\tCurl femoral\tAccesorio\t3\t12-15\t9\t60 s\t',
  ].join('\n'), {});
  assert.equal(result.weeks, 4);
  assert.deepEqual(result.days.map(day => [day.number, day.title, day.exercises.map(item => item.name)]),
    [[1, 'Torso A', ['Press banca', 'Remo con barra']], [2, 'Pierna', ['Sentadilla con barra', 'Curl femoral']]]);
  // Una progresión más corta que el mes repite su último valor.
  assert.deepEqual(week(result.days[1], 0).map(item => [item.sets, item.rpe]), [[4, '7'], [4, '8'], [5, '8'], [5, '8']]);
  assert.equal(result.days[0].exercises[1].note, 'Espalda neutra');
});

// PDF mínimo: un encabezado con una fuente Type0 (códigos de 2 bytes y mapa ToUnicode),
// el resto en Helvetica (WinAnsi), bordes de tabla y contenido comprimido.
function pdfFile(content) {
  const labels = 'DÍA|EJERCICIO|SERIES|REPS|RPE OBJETIVO|DESCANSO';
  const alphabet = [...new Set(labels.replace(/\|/g, ''))];
  const code = text => [...text].map(ch => (alphabet.indexOf(ch) + 1).toString(16).padStart(4, '0')).join('');
  const cmap = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap 1 begincodespacerange <0000> <FFFF> endcodespacerange ' +
    alphabet.length + ' beginbfchar ' + alphabet.map((ch, i) =>
      '<' + (i + 1).toString(16).padStart(4, '0') + '> <' + ch.charCodeAt(0).toString(16).padStart(4, '0') + '>').join(' ') +
    ' endbfchar endcmap CMapName currentdict /CMap defineresource pop end end';
  const stream = text => {
    const data = zlib.deflateSync(Buffer.from(text, 'latin1'));
    return Buffer.concat([Buffer.from('<< /Length ' + data.length + ' /Filter /FlateDecode >>\nstream\n'), data, Buffer.from('\nendstream')]);
  };
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
    stream(content(code)),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /Arial /Encoding /Identity-H /DescendantFonts [7 0 R] /ToUnicode 8 0 R >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Arial /DW 600 /W [1 [700 700]] >>',
    stream(cmap),
  ];
  const parts = [Buffer.from('%PDF-1.4\n')];
  const offsets = [];
  let size = parts[0].length;
  objects.forEach((body, i) => {
    const chunk = Buffer.concat([Buffer.from((i + 1) + ' 0 obj\n'), Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'), Buffer.from('\nendobj\n')]);
    offsets.push(size);
    parts.push(chunk);
    size += chunk.length;
  });
  const xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n' +
    offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + size + '\n%%EOF';
  return new Uint8Array(Buffer.concat([...parts, Buffer.from(xref)]));
}

test('a PDF table: header in a Type0 font, borders group a two-line cell, WinAnsi accents', async () => {
  const D = await doc();
  const columns = [50, 150, 330, 390, 450, 560];
  const cell = (font, size, x, y, text) => `BT /${font} ${size} Tf ${x} ${y} Td ${text} Tj ET\n`;
  const row = (y, values) => values.map((value, i) => (value ? cell('F1', 10, columns[i], y, '(' + value + ')') : '')).join('');
  const line = y => `0.5 w 45 ${y} m 700 ${y} l S\n`;
  const bytes = pdfFile(code => cell('F1', 16, 50, 540, '(Rutina mes 1)') +
    cell('F1', 9, 50, 520, '(Escribe la rutina en la tabla: un ejercicio por fila.)') +
    line(505) + 'DÍA|EJERCICIO|SERIES|REPS|RPE OBJETIVO|DESCANSO'.split('|')
      .map((label, i) => cell('F2', 10, columns[i], 492, '<' + code(label) + '>')).join('') +
    line(485) + row(472, ['D\\355a 1 \\267 Torso A', 'Press banca', '4', '6-8', '7 / 7,5 / 8 / 8,5', '3 min']) +
    row(460, ['', 'inclinado', '', '', '', '']) +
    line(452) + row(440, ['', 'Remo con barra', '3', '10', '8', '2 min']) + line(430));
  const result = await D.parseRoutineFile(arrayBuffer(bytes), 'rutina.pdf', {});
  assert.equal(result.kind, 'pdf');
  assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.days.map(day => [day.number, day.title]), [[1, 'Torso A']]);
  const [banca, remo] = result.days[0].exercises;
  assert.deepEqual([banca.name, banca.sets, banca.reps, banca.rest], ['Press banca inclinado', 4, '6–8', 180]);
  assert.deepEqual(week(result.days[0], 0).map(item => item.rpe), ['7', '7.5', '8', '8.5']);
  assert.deepEqual([remo.name, remo.sets, remo.reps, remo.rpe, remo.rest], ['Remo con barra', 3, '10', '8', 120]);
});

test('files that cannot be read say what to do', async () => {
  const D = await doc();
  const empty = pdfFile(() => '');
  await assert.rejects(D.parseRoutineFile(arrayBuffer(empty), 'scan.pdf', {}), { code: 'empty' });
  await assert.rejects(D.parseRoutineFile(arrayBuffer(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])), 'rutina.doc', {}), { code: 'old_word' });
  assert.throws(() => D.parseRoutineText('Hola\nsin ejercicios', {}), { code: 'no_routine' });
});

test('the server assigns each week of the progression and repeats the last one after it', async () => {
  const { setup, invite, coach } = require('./support/pilot-api.cjs');
  const D = await doc();
  const result = D.parseRoutineText('Día 1 · Torso\nPress banca 4x6-8 RPE 7/8\nRemo con barra 3x10 RPE 8', {});
  const context = await setup();
  const invited = await invite(context, { email: 'doc@import.test', name: 'Ana' });
  const clientId = invited.body.client.id;
  const exercises = list => list.map(item => ({ name: item.name, sets: item.sets, reps: item.reps, weight: item.weight || '',
    rpe: item.rpe, rir: item.rir, rest: item.rest ? String(item.rest) : '', note: item.note, tipo: item.tipo }));
  // El mismo cuerpo que arma el panel (pilot/browser.js, importSave).
  const body = {
    clientId, mode: 'gimnasio', quarter: 1, month: 1, week: 1, weeks: 4, schedule: null,
    days: result.days.flatMap(day => day.weeks.map((list, index) => ({ day: day.number, week: index + 1, title: day.title, exercises: exercises(list) }))),
  };
  const call = payload => context.call('coach/routine-import', { method: 'PUT', body: payload, cookie: context.coachCookie, account: coach.email });
  const saved = await call(body);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.saved.length, 4);
  const plan = JSON.parse(context.sqlite.prepare(`SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'`)
    .get(clientId).value);
  assert.deepEqual([1, 2, 3, 4].map(w => plan[`m1w${w}d1`][0].series[0].rpe), ['7', '8', '8', '8']);
  assert.deepEqual([1, 2, 3, 4].map(w => plan[`m1w${w}d1_title`]), Array(4).fill('Torso'));
  // La misma semana dos veces o sin la semana 1: se rechaza.
  const twice = await call({ ...body, days: [body.days[0], body.days[0]] });
  assert.equal(twice.body.code, 'invalid_routine');
  const late = await call({ ...body, days: [body.days[1]] });
  assert.equal(late.body.code, 'invalid_routine');
});
