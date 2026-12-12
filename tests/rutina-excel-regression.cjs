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

test('imports the old Step Up name with the renamed entry and keeps equipment variants distinct', async () => {
  const X = await excel();
  const library = ['Step Up en polea', 'Step Up en máquina', 'Step Up con mancuernas'];
  const inputs = ['Step‑up', 'Step Up con mancuernas', 'StepUp en maquina', 'Step-up en polea', 'Step Up con barra'];
  const rows = [[1, {2:'DÍA 1'}], [2, header],
    ...inputs.map((name, index) => [index + 3, {3:name, 4:3, 5:'8/lado'}])];
  const result = await X.parseRoutineWorkbook(workbook([{name:'RUTINA', xml:sheet(rows)}]), { library });
  assert.deepEqual(result.days[0].exercises.map(exercise => exercise.name),
    ['Step Up con mancuernas', 'Step Up con mancuernas', 'Step Up en máquina', 'Step Up en polea', 'Step Up con barra']);
  assert.equal(result.days[0].exercises[0].note, 'Step‑up');
  assert.ok(result.days[0].exercises.every(exercise => exercise.reps === '8/lado'));
});

test('imports the original JM Press as barbell and preserves explicit equipment', async () => {
  const X = await excel();
  const library = ['JM Press en Smith', 'JM Press con barra'];
  const inputs = ['JM Press', 'JM Press barra', 'JM Press Smith', 'JM Press en Smith', 'JM Press con mancuernas'];
  const rows = [[1, {2:'DÍA 1'}], [2, header],
    ...inputs.map((name, index) => [index + 3, {3:name, 4:3, 5:8}])];
  const routine = workbook([{name:'RUTINA', xml:sheet(rows)}]);
  const result = await X.parseRoutineWorkbook(routine, { library });
  assert.deepEqual(result.days[0].exercises.map(exercise => exercise.name),
    ['JM Press con barra', 'JM Press con barra', 'JM Press en Smith', 'JM Press con mancuernas']);
  assert.equal(result.days[0].exercises[0].note, 'JM Press');
  assert.equal(result.days[0].exercises[2].sets, 6);
  const smithOnly = await X.parseRoutineWorkbook(routine, { library: ['JM Press en Smith'] });
  assert.equal(smithOnly.days[0].exercises[0].name, 'JM Press');
});

// Plantilla en inglés ("Day 1:", Type / Exercise / Sets…), como la de las semanas W9–W11.
const englishHeader = {2:'Type', 3:'Exercise', 4:'Sets', 5:'Reps', 6:'RPE', 7:'RIR', 8:'Weight used', 9:'ANTIGUO', 10:'Notes'};
const english = sheet([
  [1, {2:'STRENGHTLAB.'}],
  [3, {2:'BLOQUE DE ENTRENAMIENTO: INTRODUCCIÓN'}],
  [5, {2:'Day 1: PUSH PECHO-HOMBRO', 4:'WEEK 8'}],
  [6, englishHeader],
  [7, {2:'push basic', 3:'Press Banca bilbo AMRAP', 4:1, 5:'AMRAP', 6:8.5, 8:'50 KG', 9:'40kg x16', 10:'ultima semana con 50kg'}],
  [8, {2:'TOP SET', 3:'Fondos Tempo 3 0 0', 4:2, 5:5, 6:8.5, 9:'10 @10'}],
  [9, {2:'Back off', 3:'Fondos Tempo 0 1 0', 4:2, 5:5, 6:8}],
  [10, {2:'accesorio', 3:'Vuelos laterales Mancuernas', 4:4, 5:10, 7:0, 9:'7 KG'}],
  [11, {2:'Condicionantes: Sobrecarga progresiva en accesorios', 4:'Descanso:', 5:'3-4 minutos mínimo'}],
  [13, {2:'Day 2: PULL', 4:'WEEK 8'}],
  [14, englishHeader],
  [15, {2:'Top set', 3:'Dominadas Pausa 1" Arriba', 4:2, 5:5, 6:8}],
  [16, {2:'Back off', 3:'Dominadas', 4:2, 5:5, 6:9, 7:1}],
  [17, {2:'Pull top set', 3:'Jalon al pecho cerrado', 4:1, 5:8, 6:10, 9:'57 KG', 10:'top set. subir peso'}],
  [18, {2:'Back off', 3:'Jalon al pecho cerrado', 4:3, 5:10, 6:9}],
  [19, {2:'push basic', 3:'Prensa de piernas', 4:3, 5:'1X8 2X10', 6:'1X10 2X9'}],
  [20, {2:'Push basic', 3:'Fondos Tempo 1 2 0', 4:2, 5:5, 6:8, 10:'Pausa 2 Seg abajo'}],
  [21, {2:'Push basic', 3:'Fondos', 4:2, 5:'Rir 1', 6:9, 7:1}],
  [22, {2:'Abdomen', 3:'Rueda abdominal', 4:3, 5:'fallo', 6:10}],
  [23, {2:'Condicionantes: Sobrecarga progresiva en accesorios', 4:'Descanso:', 5:'3 minutos mínimo', 8:'RPE global:',
    10:'Condicionantes: 4 mín Desc. en dominadas'}],
  // Tabla vacía de feedback del final de la hoja.
  [26, {2:'Type', 3:'Exercise', 4:'Sets', 5:'Reps', 6:'RPE', 7:'RPE REAL', 8:'Weight used', 9:'Your Feedback', 10:'Notes'}],
]);
const library = ['Press banca', 'Fondos', 'Dominadas', 'Jalón al pecho', 'Prensa de piernas',
  'Vuelos laterales con mancuernas', 'Curl martillo', 'Curl bíceps'];
const englishBook = () => workbook([{name:'PORTADA · FAQ', xml: sheet([[4, {2:'PREGUNTA', 3:'RESPUESTA'}]])}, {name:'RUTINA', xml: english}]);
const sets = exercise => exercise.series.map(set => [set.reps, set.rpe, set.type]);

test('reads the English template: top set and back off become one exercise with typed sets', async () => {
  const X = await excel();
  const result = await X.parseRoutineWorkbook(englishBook(), { library });
  assert.deepEqual(result.days.map(d => [d.number, d.title, d.exercises.length]), [[1, 'PUSH PECHO-HOMBRO', 3], [2, 'PULL', 5]]);
  assert.deepEqual(result.warnings, []);
  const [banca, fondos, vuelos] = result.days[0].exercises;
  assert.deepEqual({...banca}, {tipo:'Básico', name:'Press banca', sets:1, reps:'AMRAP', weight:'50', rpe:'8.5', rir:'',
    rest:240, note:'Bilbo AMRAP. ultima semana con 50kg. Antes: 40kg x16.'});
  assert.equal(fondos.name, 'Fondos');
  assert.equal(fondos.sets, 4);
  assert.deepEqual(sets(fondos), [['5', '8.5', 'Top set'], ['5', '8.5', 'Top set'], ['5', '8', 'Back off'], ['5', '8', 'Back off']]);
  assert.equal(fondos.note, 'Top set: Tempo 3 0 0. Antes: 10 @10. Back off: Tempo 0 1 0.');
  // Solo RIR: la meta de cada serie es el RIR.
  assert.deepEqual([vuelos.name, vuelos.effort, vuelos.rpe, vuelos.rir, vuelos.series, vuelos.note],
    ['Vuelos laterales con mancuernas', 'rir', '0', '', undefined, 'Antes: 7 KG']);

  const [dominadas, jalon, prensa, fondos2, rueda] = result.days[1].exercises;
  assert.deepEqual(sets(dominadas).map(set => set[1]), ['8', '8', '9', '9']);
  assert.equal(dominadas.rest, 240, '"4 mín Desc. en dominadas" changes only that exercise');
  assert.equal(dominadas.note, 'Top set: Pausa 1" Arriba. 4 mín Desc. en dominadas.');
  assert.equal(jalon.name, 'Jalón al pecho');
  assert.deepEqual(sets(jalon).map(set => set[0]), ['8', '10', '10', '10']);
  assert.equal(jalon.note, 'Jalon al pecho cerrado. Top set: Subir peso. Antes: 57 KG.');
  assert.equal(jalon.rest, 180);
  assert.deepEqual(sets(prensa), [['8', '10', ''], ['10', '9', ''], ['10', '9', '']]);
  assert.deepEqual(sets(fondos2).map(set => set[0]), ['5', '5', 'AMRAP', 'AMRAP']);
  assert.equal(fondos2.note, 'Series 1–2: Tempo 1 2 0. Pausa 2 Seg abajo. Series 3–4: Hasta RIR 1.');
  assert.deepEqual([rueda.reps, rueda.series], ['Al fallo', undefined]);

  assert.deepEqual(result.notices, [
    'Con el nombre de la biblioteca (el del archivo queda en la nota): «Jalon al pecho cerrado» → Jalón al pecho.',
    'No están en la biblioteca (sin foto ni video): Rueda abdominal.',
    'Indicación del día que no se importa: «Sobrecarga progresiva en accesorios» (días 1 y 2).',
  ]);
  assert.equal(X.restSeconds('3-4 minutos mínimo'), 240);
  assert.equal(X.restSeconds('3 minutos mínimo'), 180);
});

test('without the library the Excel names stay as written', async () => {
  const X = await excel();
  const result = await X.parseRoutineWorkbook(englishBook());
  assert.deepEqual(result.days[1].exercises.map(e => e.name),
    ['Dominadas', 'Jalon al pecho cerrado', 'Prensa de piernas', 'Fondos', 'Rueda abdominal']);
  assert.equal(result.days[0].exercises[0].name, 'Press Banca bilbo AMRAP');
  assert.equal(result.days[0].exercises[0].note, 'ultima semana con 50kg. Antes: 40kg x16.');
});

test('the server accepts what the importer reads from the English template', async () => {
  const { setup, invite, coach } = require('./support/pilot-api.cjs');
  const X = await excel();
  const result = await X.parseRoutineWorkbook(englishBook(), { library });
  const context = await setup();
  const invited = await invite(context, { email: 'excel@import.test', name: 'Ana' });
  const clientId = invited.body.client.id;
  // El mismo cuerpo que arma el panel (pilot/browser.js, importSave).
  const body = {
    clientId, mode: 'gimnasio', quarter: 1, month: 1, week: 2, weeks: 1, schedule: result.schedule,
    days: result.days.map(day => ({
      day: day.number, title: day.title,
      exercises: day.exercises.map(exercise => ({
        name: exercise.name, sets: exercise.sets, reps: exercise.reps, weight: exercise.weight || '', rpe: exercise.rpe,
        rir: exercise.rir, rest: exercise.rest ? String(exercise.rest) : '', note: exercise.note, tipo: exercise.tipo,
        ...(exercise.effort === 'rir' ? { effort: 'rir' } : {}),
        ...(exercise.series ? { series: exercise.series } : {}),
      })),
    })),
  };
  const saved = await context.call('coach/routine-import', { method: 'PUT', body, cookie: context.coachCookie, account: coach.email });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.saved.length, 2);
  const plan = JSON.parse(context.sqlite.prepare(`SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'`)
    .get(clientId).value);
  const [banca, fondos, vuelos] = plan.m1w2d1;
  assert.equal(banca.series[0].targetPeso, '50');
  assert.deepEqual(fondos.series.map(set => set.coachType), ['Top set', 'Top set', 'Back off', 'Back off']);
  assert.deepEqual([vuelos.coachEffort, vuelos.series[0].rpe], ['rir', '0']);
  assert.equal(plan.m1w2d2[0].coachRest, 240);
  assert.equal(plan.m1w2d1_title, 'PUSH PECHO-HOMBRO');
});
