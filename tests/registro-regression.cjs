// Run: node --test tests/registro-regression.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../index.html'), 'utf8');
function section(start, end) {
  const from = html.indexOf(start);
  assert.ok(from >= 0, start);
  const to = html.indexOf(end, from + start.length);
  assert.ok(to > from, end);
  return html.slice(from, to);
}
function element() {
  return { children: [], style: {}, classList: { add() {}, remove() {}, toggle() {} },
    appendChild(child) { this.children.push(child); }, setAttribute() {},
    addEventListener() {}, insertAdjacentHTML() {} };
}
test('all inline scripts parse', () => {
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(m[1]);
});
test('all 12 weeks and 60 training days accept independent exercises and series', () => {
  const dropdown = element();
  const c = vm.createContext({STATE:{data:{},month:1,week:1,day:1},
    document:{getElementById:()=>dropdown,createElement:element}, closeDropdowns(){},renderAll(){},
    isMonthUnlocked:()=>true, showToast(){} });
  vm.runInContext(section('  function dayKey(', '  function ensureRecords(') +
    section('  function buildDropSem(', '  function renderNavSelector('), c);
  c.buildDropSem(); assert.equal(dropdown.children.length,12);
  const keys = new Set();
  dropdown.children.forEach((button,index)=>{
    button.onclick();
    assert.equal((c.STATE.month-1)*4+c.STATE.week,index+1);
    for(let day=1;day<=5;day++) {
      const list=c.ensureDay(c.STATE.month,c.STATE.week,day);
      list.push({nombre:'Sentadilla',series:[{peso:String(index+1),reps:'8'}]});
      c.ensureDay(c.STATE.month,c.STATE.week,day);
      list[0].series.push({peso:'90',reps:'6'});
      keys.add(c.dayKey(c.STATE.month,c.STATE.week,day));
    }
  });
  const reloaded=JSON.parse(JSON.stringify(c.STATE.data));
  assert.equal(keys.size,60);
  for(const key of keys) assert.equal(reloaded[key][0].series.length,2);
});
test('Today opens registration even when the calendar has no matching training day', () => {
  for(const pos of [null,{month:3,week:4,day:5}]) {
    const button={}; let tab;
    const c=vm.createContext({STATE:{month:2,week:3,day:2},todayPlanPosition:()=>pos,isMonthUnlocked:()=>true,
      document:{getElementById:()=>button},renderAll(){},switchTab:t=>tab=t,showToast(){} });
    vm.runInContext(section("  document.getElementById('btnHoy').onclick", '  /* ═'),c);
    button.onclick(); assert.equal(tab,'registro');
    assert.equal(c.STATE.month,pos ? 3 : 2);
    assert.equal(c.STATE.week,pos ? 4 : 3);
  }
});
test('blocked localStorage does not prevent initialization migration from returning', async () => {
  const c=vm.createContext({localStorage:{getItem(){throw Error('Access denied');}}});
  vm.runInContext(section('  async function migrateFromLocalStorage(', '  /* ── getItem'),c);
  await c.migrateFromLocalStorage();
});
test('progress refresh preserves the day list used by add/delete controls', () => {
  const c = vm.createContext({ STATE: {data: {}, month: 1, week: 1, day: 1},
    trainingDays: [1, 2, 3, 4, 5], WEEKDAY_NAMES_LONG: ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'],
    document: {getElementById: () => element()} });
  vm.runInContext(section('  function dayKey(', '  function ensureRecords(') +
    section('  function sessionProgressState(', '  function renderExercises('), c);
  vm.runInContext(`
    var list = ensureDay(1,1,1);
    list.push({nombre:'Sentadilla',sets:3,reps:'8',peso:'80'});
    updateSessionJourney();
    var sameList = list === STATE.data.m1w1d1;
    list.push(emptyExercise());
    var added = STATE.data.m1w1d1.length;
    list.splice(0,1);
    var remaining = STATE.data.m1w1d1.length;
  `, c);
  assert.equal(c.sameList, true);
  assert.equal(c.added, 2);
  assert.equal(c.remaining, 1);
});
test('series deletion cancels safely and stale/repeated clicks cannot remove another series', () => {
  const a = {peso:'80', reps:'8'}, b = {peso:'85', reps:'6'}, d = {peso:'90', reps:'4'};
  let approve = false, saves = 0;
  const c = vm.createContext({ex: {nombre:'Sentadilla', series:[a,b,d]},
    document: {createElement: element}, getPrevSeriesData: () => [],
    scheduleSave: () => saves++, rebuildSeriesRows() {}, showToast() {},
    workSetsDone: () => false, syncAutoDone() {}, appendAssignedTarget() {},
    confirm: () => approve, navigator: {}, openSetOptions: null, setTimeout() { throw Error('Delayed deletion'); } });
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  // El botón «Eliminar serie» vive en las opciones de la serie (⋯).
  const deleteButton = node => node.className === 'set-sheet-del' ? node :
    node.children.map(deleteButton).find(Boolean);
  const row = c.buildSerieRow(b, 1);
  const del = deleteButton(row);
  del.onclick(); assert.equal(c.ex.series.length, 3);
  approve = true;
  c.ex.series.unshift({peso:'20'}); // The original index is now stale.
  del.onclick(); del.onclick();
  assert.equal(c.ex.series.includes(b), false);
  assert.equal(c.ex.series.includes(d), true);
  assert.equal(c.ex.series.length, 3);
  assert.equal(saves, 1);
  c.ex.series = [a];
  deleteButton(c.buildSerieRow(a,0)).onclick();
  assert.equal(c.ex.series.length, 1);
});
test('pending data is persisted synchronously and flushed when leaving the page', () => {
  const data = new Map(), events = {}, timers = [];
  let saves = 0;
  const c = vm.createContext({ STATE:{data:{day:[{series:[{peso:'85',reps:'6'}]}]}},
    trainingMode:'gimnasio', trainingStorageKey: () => 'plan', saveTimeout:null,
    localStorage:{setItem:(k,v)=>data.set(k,v)}, clearTimeout() {},
    setTimeout: fn => timers.push(fn), saveData:()=>saves++,
    document:{visibilityState:'hidden',addEventListener:(k,v)=>events[k]=v},
    window:{addEventListener:(k,v)=>events[k]=v} });
  vm.runInContext(section('  var hasPendingSave', '  /* ═'), c);
  c.scheduleSave();
  assert.equal(JSON.parse(data.get('plan')).day[0].series[0].peso, '85');
  assert.equal(data.get('slab-pending-plan'), '1');
  events.visibilitychange(); events.pagehide();
  assert.equal(saves, 1);
});
test('IndexedDB writes preserve call order, snapshots, and wait for transaction commit', async () => {
  const txs = [], values = [];
  const c = vm.createContext({IDB_STORE:'kv', openDB:async()=>({transaction() {
    const tx = {objectStore:()=>({put(value) { values.push(value); return {}; }})};
    txs.push(tx); return tx;
  }})});
  vm.runInContext(section('  var idbWriteQueue', '  /* ── Migración'), c);
  const value = {peso:'80'};
  let committed = false;
  const first = c.idbSet('plan',value).then(()=>committed=true);
  value.peso = '90';
  const second = c.idbSet('plan',value);
  await new Promise(r=>setImmediate(r));
  assert.equal(txs.length,1); assert.equal(committed,false);
  assert.equal(values[0].peso,'80');
  txs[0].oncomplete(); await first;
  await new Promise(r=>setImmediate(r));
  assert.equal(values[1].peso,'90');
  txs[1].oncomplete(); await second;
  const aborted = c.idbSet('plan',{});
  const rejection = assert.rejects(aborted, /cancelado/);
  await new Promise(r=>setImmediate(r)); txs[2].onabort(); await rejection;
  const retry = c.idbSet('plan',{peso:'95'});
  await new Promise(r=>setImmediate(r)); txs[3].oncomplete(); await retry;
});

test('each catalog exercise has a unique local photo and at least one primary muscle', () => {
  const path = require('node:path');
  const c = vm.createContext({window: {}});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/exercise-muscles.js'), 'utf8'), c);
  vm.runInContext(section('  var EXERCISE_DB = [', '  // Casa: ejercicios'), c);
  const photos = new Set();
  for (const exercise of c.EXERCISE_DB) {
    const photo = exercise.imageLocal;
    const profile = c.window.SLAB_EXERCISE_MUSCLES[exercise.muscleProfile];
    assert.ok(profile?.[0].length, exercise.nombre);
    assert.match(photo, /^assets\/exercise-photos\/[a-z0-9-]+\.webp$/);
    assert.ok(!photos.has(photo), exercise.nombre);
    assert.ok(fs.existsSync(path.join(__dirname, '..', photo)), photo);
    photos.add(photo);
  }
  assert.equal(photos.size, 78);
});

test('previous loads come from the nearest earlier day with recorded values', () => {
  const exercise = (peso) => ({nombre:'Elevación de talones', series:[{peso, reps: ''}]});
  const c = vm.createContext({STATE:{
    month: 2, week: 1, day: 2,
    data: {m1w4d5:[exercise('40')], m2w1d1:[exercise('')], m2w1d2:[exercise('50')], m2w1d3:[exercise('60')]}
  }});
  vm.runInContext(section('  function dayKey(', '  function ensureRecords(') +
    section('  function replacementKey(', '  function getExerciseReplacements(') +
    section('  function getPrevSeriesData(', '  var KCAL_MET_MAP'), c);
  assert.equal(c.getPrevSeriesData('Elevacion de talones')[0].peso, '40');
  c.STATE.data.m2w1d1 = [exercise('45')];
  assert.equal(c.getPrevSeriesData('Elevación de talones')[0].peso, '45');
});
test('an exercise completes itself when its work sets are done, and reopens when one is undone', () => {
  const c = vm.createContext({});
  vm.runInContext(section('  function workSetsDone(', '  // Migración:'), c);
  const ex = {hecho:false, series:[{warmup:true, done:false}, {done:true}, {done:false}]};
  assert.equal(c.autoExerciseDone(ex, c.workSetsDone(ex)), null);
  ex.series[2].done = true; // warm-ups do not block completion
  assert.equal(c.autoExerciseDone(ex, false), true);
  ex.hecho = true; ex.series[2].done = false;
  assert.equal(c.autoExerciseDone(ex, true), false);
  const manual = {hecho:true, series:[{done:false}, {done:false}]}; // marked by hand, sets untouched
  assert.equal(c.autoExerciseDone(manual, false), null);
  assert.equal(c.workSetsDone({series:[{warmup:true, done:true}]}), true);
  assert.equal(c.workSetsDone({series:[]}), false);
});
test('repeat copies the latest earlier week into empty days only, with sets left to do', () => {
  const plan = {
    m1w1d1: [{nombre:'Sentadilla', nota:'pesada', hecho:true, rirMode:true,
      series:[{peso:'100', reps:'5', rpe:'8', rpeReal:'9', done:true, warmup:false}]}],
    m1w1d2: [{nombre:'Press banca', series:[{peso:'60', reps:'8', done:true}]}],
    m1w4d1: [{nombre:'Peso muerto', series:[{peso:'140', reps:'3', done:true}]}],
    m2w1d2: [{nombre:'Ya registrado', series:[{peso:'1', reps:'1'}]}],
  };
  const c = vm.createContext({STATE:{month:2, week:1, data:plan},
    dayKey: (m, w, d) => 'm' + m + 'w' + w + 'd' + d, migrateExercise: ex => ex,
    emptySerie: () => ({reps:'', peso:'', rpe:'', rpeReal:'', done:false, warmup:false}),
    ensureDay(m, w, d) { const k = 'm' + m + 'w' + w + 'd' + d; return plan[k] || (plan[k] = []); } });
  vm.runInContext(section('  /* ── Repetir semana anterior ── */', '  function buildRepeatCard('), c);
  assert.deepEqual({...c.findRepeatSource(2, 1, 1)}, {month:1, week:4}); // crosses into the previous month
  assert.equal(c.repeatWeekLabel({month:1, week:4}), 'Semana 4');
  assert.equal(c.findRepeatSource(1, 1, 1), null);
  assert.equal(c.repeatDay({month:1, week:1}, 2, 1, 2), 0); // never overwrites a day with exercises
  assert.equal(plan.m2w1d2[0].nombre, 'Ya registrado');
  assert.equal(c.repeatDay({month:1, week:1}, 2, 2, 1), 1);
  const copy = plan.m2w2d1[0];
  assert.equal(copy.nombre, 'Sentadilla');
  assert.equal(copy.hecho, false); assert.equal(copy.nota, ''); assert.equal(copy.rirMode, true);
  assert.deepEqual({...copy.series[0]}, {peso:'100', reps:'5', rpe:'8', rpeReal:'', done:false, warmup:false});
  copy.series[0].peso = '105';
  assert.equal(plan.m1w1d1[0].series[0].peso, '100'); // the source week is untouched
});
test('the app opens on today before the last registered day', () => {
  assert.match(section('  async function init(', '  init();'), /todayPlanPosition\(\) \|\| (?:lastRegistered|initialTraining)Position\(\)/);
});
test('days follow the plan order, not the weekday, and days outside the schedule stay hidden', () => {
  const c = vm.createContext({ window: {} });
  vm.runInContext(section('  function ordinal(date) {', '  var editorialKind') +
    'window.metrics = metrics;', c);
  const plan = { m1w1d3: [{ nombre: 'Press militar', hecho: false }], m1w1d4: [] };
  // Empieza el lunes 30/11. Con 3 días por semana, «toca» el primer día planificado que falta (el Día 3),
  // sin importar qué día de la semana sea; los Días 4 y 5 quedan fuera del horario.
  const week = c.window.metrics(plan, '2026-11-30', new Date(2026, 11, 4, 9), [1, 3, 5, null, null]).weeks[0];
  assert.deepEqual(JSON.parse(JSON.stringify(week.map(d => [d.today, d.future, d.unscheduled]))),
    [[false, false, false], [false, false, false], [true, false, false], [false, false, true], [false, false, true]]);
  // Sin horario del coach tampoco se usa el día de la semana: el viernes sigue tocando el Día 3.
  const plain = c.window.metrics(plan, '2026-11-30', new Date(2026, 11, 4, 9)).weeks[0];
  assert.deepEqual(JSON.parse(JSON.stringify(plain.map(d => d.today))), [false, false, true, false, false]);
  // Una sesión hecha antes de «su» día de la semana cuenta igual (el Día 3 entrenado el lunes).
  const early = c.window.metrics({m1w1d3: [{nombre: 'Press militar', hecho: true}]}, '2026-11-30',
    new Date(2026, 10, 30, 9), [1, 3, 5, null, null]);
  assert.equal(early.weeks[0][2].done, true);
  assert.equal(early.total, 1);
  // La semana siguiente aparece como próxima.
  assert.equal(early.weeks[1][0].future, true);
  assert.ok(section('    days.forEach(function(day, index) {', '    var today = activeWeek').includes('day.unscheduled && !day.planned) return;'));
});
test('months the coach has not unlocked show a lock and cannot be opened', () => {
  const dropdown = element(); const toasts = [];
  const c = vm.createContext({STATE:{data:{},quarter:1,month:1,week:2,day:3}, MAX_QUARTERS:3,
    document:{getElementById:()=>dropdown,createElement:element}, closeDropdowns(){}, renderAll(){},
    showToast:msg=>toasts.push(msg), ensureRecords(){}, renderStartDateConfig(){},
    quarterPlans:{1:{gimnasio:{}},2:{gimnasio:{}},3:{gimnasio:{}}}, trainingMode:'gimnasio', quarterStartDates:{} });
  vm.runInContext('var unlockedMonths = 1; var trainingPlans = quarterPlans[1]; var _startDateStr = null;' +
    section('  function displayMonth(', '  function persistQuarterSelection(') +
    section('  function buildDropSem(', '  function renderNavSelector('), c);
  c.buildDropSem();
  const items = dropdown.children;
  assert.equal(items.filter(item => item.className.includes('item-locked')).length, 8);
  items[4].onclick();
  assert.deepEqual([c.STATE.month, c.STATE.week, c.STATE.day], [1, 2, 3]);
  assert.match(toasts[0], /Mes 2/);
  items[3].onclick();
  assert.deepEqual([c.STATE.month, c.STATE.week], [1, 4]);
  // Una posición en un mes bloqueado vuelve a la última semana desbloqueada.
  c.STATE.month = 3; c.STATE.week = 2; c.ensureUnlockedPosition();
  assert.deepEqual([c.STATE.quarter, c.STATE.month, c.STATE.week], [1, 1, 4]);
  // Un trimestre bloqueado vuelve al último trimestre con meses desbloqueados.
  vm.runInContext('unlockedMonths = 4;', c);
  c.STATE.quarter = 3; c.STATE.month = 2; c.ensureUnlockedPosition();
  assert.deepEqual([c.STATE.quarter, c.STATE.month, c.STATE.week], [2, 1, 1]);
  assert.equal(c.quarterUnlockedMonths(1), 3);
  assert.equal(c.isMonthUnlocked(2, 2), false);
});
test('the coach brief lists the coach targets as separate facts', () => {
  function node() { return { children: [], textContent: '', appendChild(child) { this.children.push(child); }, setAttribute() {} }; }
  const c = vm.createContext({ document: { createElement: node } });
  vm.runInContext(section('  function formatRest(', '  /* ── Repetir semana anterior'), c);
  const set = (reps, rpe) => ({ targetReps: reps, rpe });
  const facts = ex => {
    const box = c.buildCoachBrief(ex);
    return box && box.children[1].children.map(item => item.textContent);
  };
  assert.equal(c.buildCoachBrief({ series: [set('10', '7'), set('8', '8'), set('6', '9')] }).children[0].textContent,
    'Indicaciones del coach');
  assert.deepEqual(facts({ series: [set('10', '7'), set('8', '8'), set('6', '9')] }), ['3 series', 'Objetivo distinto en cada serie']);
  assert.deepEqual(facts({ coachRest: 180, series: [set('8', ''), set('8', '9')] }),
    ['2 series', '8 reps', 'Descanso 3 min', 'Objetivo distinto en cada serie']);
  assert.deepEqual(facts({ series: [set('8–10', '8'), set('8–10', '8')] }), ['2 series', '8–10 reps', 'RPE 8']);
  assert.deepEqual(facts({ coachEffort: 'rir', coachRest: 120, series: [set('12/lado', '2'), set('12/lado', '2')] }),
    ['2 series', '12 reps por lado', 'RIR 2', 'Descanso 2 min']);
  assert.equal(c.buildCoachBrief({ series: [{ peso: '80', reps: '8' }] }), null);
  const note = c.buildCoachBrief({ coachNote: 'Baja lento', series: [{}] });
  assert.equal(note.children.length, 2);
  assert.equal(note.children[1].textContent, 'Baja lento');
});
test('a set shows its type, then the coach targets above the fields the client fills in', () => {
  const c = vm.createContext({ex: {nombre: 'Sentadilla', rirMode: false, coachEffort: 'rir', assigned: true, series: []},
    document: {createElement: element}, getPrevSeriesData: () => [{peso: '100', reps: '6'}],
    scheduleSave() {}, rebuildSeriesRows() {}, showToast() {}, workSetsDone: () => false, syncAutoDone() {},
    confirm: () => false, navigator: {}, openSetOptions: null });
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  const top = {assigned: true, coachType: 'Top set', targetReps: '6', targetPeso: '', rpe: '1', peso: '', reps: ''};
  const row = c.buildSerieRow(top, 0);
  const [head, table, extra] = row.children;
  const [title] = head.children;
  assert.deepEqual(title.children.map(n => n.textContent), ['Serie 1', 'Top set']);
  assert.equal(title.children[1].className, 'set-sheet-type is-top');
  const cells = table.children;
  // Columnas: KG (con mancuerna), Reps y la escala en que anota el cliente.
  assert.match(cells[1].innerHTML, /<svg[^>]*set-sheet-icon/);
  assert.match(cells[1].innerHTML, />KG</);
  assert.deepEqual([cells[2].textContent, cells[3].textContent], ['Reps', 'RPE']);
  // Fila Objetivo: el RIR 1 del entrenador se ve como RPE 9.
  assert.deepEqual(cells.slice(4, 8).map(n => n.textContent), ['Objetivo', '—', '6', '9']);
  assert.equal(cells[5].className, 'set-sheet-aim is-empty');
  // Fila Tu serie: lo anterior queda de guía en gris y no se copia en una serie asignada.
  assert.equal(cells[8].textContent, 'Tu serie');
  assert.equal(cells[9].placeholder, '100');
  assert.equal(cells[11].className, 'set-sheet-box set-sheet-select');
  assert.equal(top.peso, '');
  assert.equal(extra.hidden, true);
  const backOff = c.buildSerieRow({assigned: true, coachType: 'Back off', targetReps: '10/lado', rpe: '2'}, 1);
  assert.equal(backOff.children[0].children[0].children[1].className, 'set-sheet-type');
  assert.equal(backOff.children[1].children[6].textContent, '10');
  assert.equal(backOff.children[1].children[6].children[0].textContent, '/lado');
  // Sin pauta del entrenador, el cliente elige su propio esfuerzo objetivo.
  const own = c.buildSerieRow({peso: '', reps: '', rpe: ''}, 2);
  assert.equal(own.children[1].children[7].className, 'set-sheet-box set-sheet-select set-sheet-aim-select');
});
test('effort cells open the colored scale, start at the coach target and save the chosen value', () => {
  const picks = [], painted = [];
  let saves = 0;
  const SLABEffort = {
    pick(options) { picks.push(options); },
    paint(node, kind, value) { painted.push([node.className, kind, value]); },
    describe: () => ({title: 'Exigente'}),
  };
  const c = vm.createContext({ex: {nombre: 'Sentadilla', rirMode: false, coachEffort: 'rpe', assigned: true, series: []},
    document: {createElement: element}, getPrevSeriesData: () => [], SLABEffort,
    scheduleSave: () => saves++, rebuildSeriesRows() {}, showToast() {}, workSetsDone: () => false, syncAutoDone() {},
    confirm: () => false, navigator: {}, openSetOptions: null });
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  const set = {assigned: true, targetReps: '5', rpe: '8', peso: '', reps: '', rpeReal: ''};
  const cells = c.buildSerieRow(set, 0).children[1].children;
  // El objetivo del entrenador se pinta con su color; la casilla del cliente es un botón.
  assert.deepEqual(painted[0], ['set-sheet-aim', 'rpe', '8']);
  const effort = cells[11];
  assert.equal(effort.className, 'set-sheet-box set-sheet-effort');
  assert.equal(effort.textContent, '—');
  effort.onclick();
  assert.equal(picks[0].kind, 'rpe');
  assert.equal(picks[0].suggest, '8');
  assert.equal(picks[0].context, 'Serie 1 · Sentadilla');
  picks[0].onPick('9.5');
  assert.equal(set.rpeReal, '9.5');
  assert.equal(effort.textContent, '9.5');
  assert.equal(saves, 1);
  picks[0].onPick('9.5');
  assert.equal(saves, 1);
  // En modo RIR la escala se abre en RIR.
  c.ex.rirMode = true;
  c.buildSerieRow({peso: '', reps: '', rpe: '', rpeReal: ''}, 1).children[1].children[11].onclick();
  assert.equal(picks[1].kind, 'rir');
});
test('swapping a busy machine keeps the coach targets, drops the weights, and can be undone', () => {
  const c = vm.createContext({});
  vm.runInContext(section('  function emptySerie(', '\n') +
    section('  var EXERCISE_REPLACEMENT_GROUPS', '  /* ── Cambio de ejercicio') +
    section('  /* ── Cambio de ejercicio', '  // Franja visible'), c);
  const target = (reps, weight, type) => ({
    assigned: true, targetReps: reps, targetPeso: weight, rpe: '2', coachType: type,
    peso: '', reps: '', rpeReal: '', done: false, warmup: type === 'Calentamiento',
  });
  const press = {
    nombre: 'Prensa de piernas', assigned: true, coachEffort: 'rir', coachRest: '120', coachNote: 'Pausa abajo', hecho: false,
    series: [target('10', '40', 'Calentamiento'), target('8–10', '160', 'Top set'), target('8–10', '140', 'Back off')],
  };
  press.series[0].done = true; press.series[0].peso = '40';
  const options = c.swapOptions(press);
  assert.ok(options.length > 0 && !options.includes('Prensa de piernas'));

  c.swapExercise(press, options[0], 'La máquina estaba ocupada', '');
  assert.equal(press.nombre, options[0]);
  assert.deepEqual(JSON.parse(JSON.stringify(press.series.map(set => [set.targetReps, set.targetPeso, set.rpe, set.coachType || '', set.warmup, set.done, set.peso]))), [
    ['10', '', '2', 'Calentamiento', true, false, ''],
    ['8–10', '', '2', 'Top set', false, false, ''],
    ['8–10', '', '2', 'Back off', false, false, ''],
  ], 'same sets, reps and effort; no weight carried over');
  assert.deepEqual([press.coachEffort, press.coachRest, press.coachNote], ['rir', '120', 'Pausa abajo']);
  assert.equal(press.cambioVariante.anterior, 'Prensa de piernas');
  assert.equal(press.cambioVariante.motivo, 'La máquina estaba ocupada');

  // Si la alternativa también está ocupada, el original sigue siendo lo que pautó el coach.
  press.series[1].peso = '90';
  const others = c.swapOptions(press);
  assert.ok(!others.includes(options[0]));
  c.swapExercise(press, others[0], 'No estaba la máquina o el equipo', '');
  assert.equal(press.cambioVariante.anterior, 'Prensa de piernas');
  assert.equal(press.series[1].peso, '');

  c.undoSwap(press);
  assert.equal(press.nombre, 'Prensa de piernas');
  assert.equal(press.cambioVariante, undefined);
  assert.equal(press.seriesAnterioresVariante, undefined);
  assert.deepEqual([press.series[0].peso, press.series[0].done, press.series[1].targetPeso], ['40', true, '160'], 'what was logged and planned comes back');
});
