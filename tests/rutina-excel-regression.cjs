// Run: node --test tests/rutina-excel-regression.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

// Arma un .xlsx mínimo en memoria (ZIP con deflate), con etiquetas "x:" como
// las que exporta la plantilla de StrengthLab.
function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text, 'utf8'), data = zlib.deflateRawSync(raw), fileName = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(fileName.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc32(raw), 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(fileName.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, fileName, data); centrals.push(central, fileName);
    offset += 30 + fileName.length + data.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  const out = Buffer.concat([...locals, directory, end]);
  return out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
}
const esc = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function sheet(rows) {
  const col = n => String.fromCharCode(64 + Number(n));
  return '<x:worksheet xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><x:sheetData>' +
    rows.map(([r, cells]) => `<x:row r="${r}">` + Object.entries(cells).map(([c, v]) =>
      typeof v === 'number' ? `<x:c r="${col(c)}${r}"><x:v>${v}</x:v></x:c>`
        : `<x:c r="${col(c)}${r}" t="inlineStr"><x:is><x:t>${esc(v)}</x:t></x:is></x:c>`).join('') + '</x:row>').join('') +
    '</x:sheetData></x:worksheet>';
}
const header = {2:'TIPO', 3:'EJERCICIO', 4:'SERIES', 5:'REPS', 6:'RPE', 7:'RIR', 8:'DESCANSO', 9:'NOTAS'};
const rutina = sheet([
  [1, {2:'STRENGTHLAB'}],
  [5, {2:'DÍA 1 · LUNES', 4:'Resumen de la semana (no es un día)'}],
  [11, {2:'DÍA 1', 3:'SUPERIOR A · PECHO', 8:'LUNES'}],
  [13, header],
  [14, {2:'Principal', 3:'Flexiones', 4:3, 5:'8-18', 6:8, 7:2, 8:'120 s', 9:'Cuerpo firme & controlado.'}],
  [15, {2:'Accesorio', 3:'Remo unilateral', 4:3, 5:'12–25/lado', 6:7, 7:3, 8:'90 s'}],
  [16, {2:'Accesorio', 3:'Serie rara', 4:'tres', 5:'10'}],
  [24, {2:'DÍA 4', 3:'PIERNA B', 8:'VIERNES'}],
  [26, header],
  [27, {2:'Principal', 3:'Plancha lateral', 4:2, 5:'20–40 s/lado', 6:12, 8:'1:30'}],
  [30, {2:'DÍA 5', 3:'SUPERIOR C', 8:'SÁBADO'}],
  [32, header],
  [33, {3:'Press militar', 4:3, 5:'10', 8:'2 min'}],
]);
const workbook = files => zip({
  'xl/workbook.xml': '<x:workbook xmlns:x="m"><x:sheets>' + files.map((f, i) =>
    `<x:sheet name="${f.name}" sheetId="${i + 1}" r:id="R${i}" xmlns:r="r"/>`).join('') + '</x:sheets></x:workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships>' + files.map((f, i) =>
    `<Relationship Type="worksheet" Target="/xl/worksheets/sheet${i + 1}.xml" Id="R${i}"/>`).join('') + '</Relationships>',
  ...Object.fromEntries(files.map((f, i) => [`xl/worksheets/sheet${i + 1}.xml`, f.xml])),
});

async function excel() {
  await import('../pilot/rutina-excel.js');
  return globalThis.StrengthLabExcel;
}

test('reads the RUTINA sheet: days, weekdays, targets, rest and notes', async () => {
  const X = await excel();
  const result = await X.parseRoutineWorkbook(workbook([
    {name:'INICIO', xml: sheet([[1, {2:'Hola'}]])},
    {name:'RUTINA', xml: rutina},
  ]));
  assert.equal(result.sheet, 'RUTINA');
  assert.deepEqual(result.days.map(d => [d.number, d.weekday, d.title]),
    [[1, 1, 'SUPERIOR A · PECHO'], [4, 5, 'PIERNA B'], [5, 6, 'SUPERIOR C']]);
  assert.deepEqual(result.schedule, [1, null, null, 5, 6]);
  const [flexiones, remo] = result.days[0].exercises;
  assert.deepEqual({...flexiones}, {tipo:'Principal', name:'Flexiones', sets:3, reps:'8–18', weight:'', rpe:'8',
    rir:'2', rest:120, note:'Cuerpo firme & controlado.'});
  assert.equal(remo.reps, '12–25/lado');
  assert.equal(result.days[0].exercises.length, 2); // "Serie rara" se descarta con aviso
  const plancha = result.days[1].exercises[0];
  assert.equal(plancha.reps, '20–40 s/lado');
  assert.equal(plancha.rpe, ''); // RPE 12 fuera de rango
  assert.equal(plancha.rest, 90);
  assert.equal(result.days[2].exercises[0].rest, 120);
  assert.ok(result.warnings.some(w => w.includes('Serie rara')));
  assert.ok(result.warnings.some(w => w.includes('RPE fuera')));
});

test('rep and rest formats match what the server accepts', async () => {
  const X = await excel();
  for (const [input, output] of [['8', '8'], ['8-12', '8–12'], ['8 a 12', '8–12'], ['12/lado', '12/lado'],
    ['10 por lado', '10/lado'], ['30 s', '30 s'], ["45''", '45 s'], ['20-40 seg/lado', '20–40 s/lado']]) {
    assert.equal(X.normalizeReps(input), output, input);
  }
  for (const [input, output] of [['AMRAP', 'AMRAP'], ['Fallo', 'Al fallo'], ['FALLO', 'Al fallo'], ['al fallo', 'Al fallo'],
    ['15 min', '15 min'], ['15 MIN', '15 min'], ["20'", '20 min'], ['10-15 minutos', '10–15 min']]) {
    assert.equal(X.normalizeReps(input), output, input);
  }
  for (const bad of ['', 'AMRAP 2', '12-8', '0', '150', '200 min', 'RIR 1', '1x6 2x8']) assert.equal(X.normalizeReps(bad), null, bad);
  assert.equal(X.restSeconds('90'), 90);
  assert.equal(X.restSeconds('1,5 min'), 90);
  assert.equal(X.restSeconds('5'), null);
});

test('keeps AMRAP, failure sets and timed cardio rows from older templates', async () => {
  const X = await excel();
  const result = X.parseRoutineRows([
    {row: 1, cells: new Map([[2, 'DÍA 1'], [3, 'EMPUJE']])},
    {row: 2, cells: new Map([[2, 'TIPO'], [3, 'EJERCICIO'], [4, 'SERIES'], [5, 'REPS'], [6, 'RPE']])},
    {row: 3, cells: new Map([[2, 'Top Set'], [3, 'Press banca'], [4, '1'], [5, 'AMRAP'], [6, '8']])},
    {row: 4, cells: new Map([[2, 'Core'], [3, 'Rueda abdominal'], [4, '3'], [5, 'Fallo'], [6, '10']])},
    {row: 5, cells: new Map([[2, 'Cardio'], [3, 'Bicicleta estática'], [4, '15 MIN']])},
    {row: 6, cells: new Map([[2, 'Cardio'], [3, "15' MIN BICICLETA"]])},
    {row: 7, cells: new Map([[2, 'Cardio'], [3, 'Caminata inclinada · 20 minutos opcionales']])},
    {row: 8, cells: new Map([[2, 'Cardio'], [3, 'Bicicleta estática']])},
  ]);
  assert.deepEqual(result.days[0].exercises.map(e => [e.name, e.sets, e.reps]), [
    ['Press banca', 1, 'AMRAP'], ['Rueda abdominal', 3, 'Al fallo'], ['Bicicleta estática', 1, '15 min'],
    ["15' MIN BICICLETA", 1, '15 min'], ['Caminata inclinada · 20 minutos opcionales', 1, '20 min'],
  ]);
  assert.deepEqual(result.warnings, ['Día 1 · Bicicleta estática: falta el número de series.']);
});

test('the blank template placeholder is not used as a day name', async () => {
  const X = await excel();
  const result = X.parseRoutineRows([
    {row: 1, cells: new Map([[2, 'DÍA 1'], [4, 'TÍTULO DEL DÍA'], [9, 'SEMANA 1 DE 4']])},
    {row: 2, cells: new Map([[3, 'EJERCICIO'], [4, 'SERIES'], [5, 'REPS']])},
    {row: 3, cells: new Map([[3, 'Dominadas'], [4, '3'], [5, '8']])},
    {row: 4, cells: new Map([[2, 'DÍA 2'], [3, 'PIERNA ANTERIOR CON ÉNFASIS EN CUÁDRICEPS Y GLÚTEO MEDIO']])},
    {row: 5, cells: new Map([[3, 'EJERCICIO'], [4, 'SERIES'], [5, 'REPS']])},
    {row: 6, cells: new Map([[3, 'Sentadilla'], [4, '4'], [5, '6']])},
  ]);
  assert.deepEqual(result.days.map(d => d.title), ['', 'PIERNA ANTERIOR CON ÉNFASIS EN CUÁDRICEP']);
});

test('a file without a routine sheet explains what is missing', async () => {
  const X = await excel();
  await assert.rejects(X.parseRoutineWorkbook(workbook([{name:'Hoja1', xml: sheet([[1, {1:'nada'}]])}])),
    error => error.code === 'no_routine');
  await assert.rejects(X.parseRoutineWorkbook(workbook([{name:'RUTINA', xml: sheet([[11, {2:'DÍA 1'}], [13, header], [14, {2:'1'}]])}])),
    error => error.code === 'empty_routine');
  await assert.rejects(X.parseRoutineWorkbook(new ArrayBuffer(10)), error => error.code === 'not_xlsx');
});
