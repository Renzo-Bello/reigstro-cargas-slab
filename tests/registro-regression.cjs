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
const {clientStorage} = require('./support/client-storage.cjs');
const planKey = 'slab-registro-plan';
function registration(c) {
  vm.runInContext(
    section('  var STATE = { quarter:', '  function displayMonth(') +
    section('  function quarterUnlockedMonths(', '  function isMonthUnlocked(') +
    section('  function ensureRecords(', '  function emptyRecord(') +
    section('  async function slabGetItem(', '  /* ═') +
    section('  function queueWorkoutNotice(', '  async function updateWorkoutNotice(') +
    'var saveTimeout, workoutSupported = false; function renderTrainingMode() {}', c);
  return c;
}
test('blocked localStorage cannot prevent loading the authenticated plans or change them', async () => {
  const gym = {m1w1d1:[{nombre:'Prensa',series:[{peso:'85',done:true}]}]};
  const home = {m1w2d2_title:'Casa'};
  const state = {
    [planKey]: {value:JSON.stringify(gym),version:3},
    [planKey+'-t2-casa']: {value:JSON.stringify(home),version:2},
  };
  const c = registration(clientStorage({state}));
  vm.runInContext("Object.defineProperty(globalThis,'localStorage',{get(){throw Error('Access denied')}})",c);
  await c.loadData();
  assert.equal(c.STATE.data.m1w1d1[0].series[0].peso,'85');
  assert.equal(c.quarterPlans[2].casa.m1w2d2_title,'Casa');
  assert.equal(c.pilot.get(planKey),JSON.stringify(gym));
  assert.equal(c.pilot.pending.size,0);
});
test('progress refresh preserves the day list used by add/delete controls', () => {
  const c = vm.createContext({ STATE: {data: {}, month: 1, week: 1, day: 1},
    trainingDays: [1, 2, 3, 4, 5], WEEKDAY_NAMES_LONG: ['', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'],
    document: {getElementById: () => element()}, findExercise: () => ({musculo: 'Pierna'}), cardioTimed: () => false,
    SLABRegistro: {dayFocus: groups => groups.length ? 'Foco en piernas' : ''}, refreshRestBar() {} });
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
  vm.runInContext(section('  function workSetsDone(', '  // Migración:').replace('function workSetsDone(', 'function realWorkSetsDone('), c);
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  // El botón «Eliminar serie» vive en las opciones de la serie (al tocar su número).
  const deleteButton = node => node.className === 'lg-set-del' ? node :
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
test('leaving the page immediately sends the last edit once and waits for confirmation', async () => {
  const writes = [];
  const ack = Promise.withResolvers();
  const c = registration(clientStorage({fetch:(url,options)=>{
    writes.push({url,options});
    return ack.promise;
  }}));
  await c.loadData();
  c.STATE.data.m1w1d1 = [{series:[{peso:'80',reps:'6'}]}];
  c.scheduleSave();
  c.STATE.data.m1w1d1[0].series[0].peso = '85';
  c.scheduleSave();
  assert.equal(c.hasPendingSave,true);
  assert.equal(writes.length,0);
  c.document.visibilityState = 'hidden';
  c.document.dispatchEvent(new Event('visibilitychange'));
  c.window.dispatchEvent(new Event('pagehide'));
  assert.equal(writes.length,1);
  assert.equal(c.hasPendingSave,false);
  assert.equal(c.pilot.pending.size,1);
  const {url,options} = writes[0];
  const body = JSON.parse(options.body);
  assert.equal(url,'/api/state');
  assert.equal(options.method,'PUT');
  assert.equal(options.headers['X-StrengthLab-Account'],c.user.email);
  assert.equal(body.key,planKey);
  assert.equal(JSON.parse(body.value).m1w1d1[0].series[0].peso,'85');
  const flushed = c.pilot.flush();
  ack.resolve({ok:true,json:async()=>({version:1})});
  await flushed;
  assert.equal(c.pilot.pending.size,0);
  assert.equal(c.pilot.confirmed.get(planKey).value,body.value);
  assert.equal(options.keepalive,true);
});

test('cloud writes keep order, snapshots and versions, and retry after a failed request', async () => {
  const writes = [];
  const {pilot} = clientStorage({request:(path,method,body)=>{
    const ack = Promise.withResolvers();
    writes.push({path,method,body,ack});
    return ack.promise;
  }});
  const value = {m1w1d1:[{series:[{peso:'80'}]}]};
  const weight = text => JSON.parse(text).m1w1d1[0].series[0].peso;
  let settled = false;
  const first = pilot.set(planKey,value).then(ok=>{settled=true;return ok;});
  value.m1w1d1[0].series[0].peso = '90';
  const second = pilot.set(planKey,value);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(writes.length,1);
  assert.equal(settled,false);
  assert.equal(writes[0].body.version,0);
  assert.equal(weight(writes[0].body.value),'80');
  assert.equal(weight(pilot.get(planKey)),'90');
  writes[0].ack.resolve({version:1});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(writes.length,2);
  assert.equal(writes[1].body.version,1);
  assert.equal(weight(writes[1].body.value),'90');
  assert.equal(weight(pilot.confirmed.get(planKey).value),'80');
  assert.equal(settled,false);
  writes[1].ack.resolve({version:2});
  assert.deepEqual(await Promise.all([first,second]),[true,true]);
  value.m1w1d1[0].series[0].peso = '95';
  const failed = pilot.set(planKey,value);
  writes[2].ack.reject(Error('Sin conexión'));
  assert.equal(await failed,false);
  assert.equal(weight(pilot.confirmed.get(planKey).value),'90');
  assert.equal(weight(pilot.get(planKey)),'95');
  const retry = pilot.flush();
  assert.equal(writes[3].body.version,2);
  assert.equal(writes[3].body.value,writes[2].body.value);
  writes[3].ack.resolve({version:3});
  await retry;
  assert.equal(pilot.pending.size,0);
  assert.equal(weight(pilot.confirmed.get(planKey).value),'95');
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
  assert.equal(photos.size, 137);
});

test('the coach library attaches the 12 home photos without duplicating or modifying exercises', () => {
  const path = require('node:path');
  const c = vm.createContext({window:{}, trainingMode:'casa', document:{getElementById:()=>null}});
  for (const file of ['exercise-muscles.js','exercise-detail.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets', file),'utf8'),c);
  }
  vm.runInContext(section('  var EXERCISE_REPLACEMENT_GROUPS','  /* ── Cambio de ejercicio') +
    section('  var EXERCISE_DB = [','  function searchExerciseDB(') +
    section('  function findExercise(', '  function exerciseMuscles(') +
    section('  function getExerciseImgUrl(', '  var STORAGE_KEY ='), c);
  const names = [
    ['Vuelos laterales con banda', 'vuelos-laterales-con-banda'],
    ['Caminata lateral con banda', 'caminata-lateral-con-banda'],
    ['Press con mancuernas en el suelo', 'press-con-mancuernas-en-el-suelo'],
    ['Elevación lateral', 'elevacion-lateral'],
    ['Elevación de talón unilateral', 'elevacion-de-talon-unilateral'],
    ['Remo inclinado con codos abiertos', 'remo-inclinado-con-codos-abiertos'],
    ['Pullover en el suelo', 'pullover-en-el-suelo'],
    ['Elevación en T boca abajo', 'elevacion-en-t-boca-abajo'],
    ['Curl supino con mancuernas', 'curl-supino-con-mancuernas'],
    ['Zancada hacia atrás', 'zancada-hacia-atras'],
    ['Puente de glúteos unilateral', 'puente-de-gluteos-unilateral'],
    ['Caminata de talones en puente', 'caminata-de-talones-en-puente'],
  ];
  const list = names.map(([nombre]) => ({nombre, lugar:'casa',nota:'Mi indicación',video:'https://example.test/video'}));
  const catalog = c.window.SLAB_CATALOG;
  const initial = catalog.exercises.length;
  c.window.SLABCatalog.add(list);
  c.window.SLABCatalog.add(list);
  assert.equal(catalog.exercises.length, initial + list.length);
  assert.equal(new Set(catalog.exercises.map(ex=>ex.photo)).size, initial + list.length);
  for (const [nombre,slug] of names) {
    const photo = 'assets/exercise-photos/'+slug+'.webp';
    const ex = c.findExercise(nombre);
    assert.ok(ex.homeOnly && ex.custom, nombre);
    assert.equal(ex.imageLocal,photo);
    assert.equal(catalog.photoFor('  '+nombre.toUpperCase()+' '),photo);
    assert.equal(catalog.photoFor(slug.replaceAll('-',' ')),photo);
    assert.ok(fs.existsSync(path.join(__dirname,'..',photo)),photo);
    assert.ok(c.window.SLAB_EXERCISE_MUSCLES[ex.muscleProfile]?.[0].length,nombre);
    assert.ok(c.window.SLABExerciseDetail.equipmentFor(nombre).length,nombre);
    assert.equal(ex.videoUrl,'https://example.test/video');
    assert.deepEqual(Array.from(c.getTecnicaInfo(nombre).tips),['Mi indicación']);
    assert.equal(catalog.home.filter(name=>name===nombre).length,1);
  }
  c.window.SLABCatalog.add([{nombre:'Personalizado sin foto', lugar:'casa'}]);
  assert.equal(catalog.photoFor('Personalizado sin foto'),'');
  assert.equal(catalog.photoFor(names[0][0]),'');
  assert.equal(catalog.exercises.length,initial+1);
});

test('coach suggestions, assigned names and every exercise swap have photos in the library', () => {
  const c = vm.createContext({window: {}, trainingMode: 'gimnasio', document: {getElementById: () => null}});
  vm.runInContext(section('  var EXERCISE_REPLACEMENT_GROUPS', '  /* ── Cambio de ejercicio') +
    section('  var EXERCISE_DB = [', '  function searchExerciseDB(') +
    section('  function searchExerciseDB(', '\n  /*') +
    section('  function findExercise(', '  function exerciseMuscles(') +
    section('  function getExerciseImgUrl(', '  var STORAGE_KEY ='), c);
  const coach = fs.readFileSync(require('node:path').join(__dirname, '../pilot/browser.js'), 'utf8');
  const extras = vm.runInNewContext(coach.slice(coach.indexOf('  const extraCore ='), coach.indexOf('  // Un nombre propio')) +
    '({extraCore, cardioByMode})');
  for (const [mode, names] of Object.entries(extras.cardioByMode)) {
    c.trainingMode = mode;
    const available = c.availableExercises().map(ex => ex.nombre);
    for (const name of [...extras.extraCore, ...names]) {
      assert.ok(available.includes(name), mode + ' · ' + name);
      assert.ok(c.getExerciseImgUrl(name), name);
    }
  }
  for (const name of new Set(c.EXERCISE_REPLACEMENT_GROUPS.flat())) {
    assert.ok(c.getExerciseImgUrl(name), name);
    for (const swap of c.getExerciseReplacements(name)) assert.ok(c.getExerciseImgUrl(swap), swap);
  }
  c.trainingMode = 'gimnasio';
  for (const [name, target] of [
    ['Adductores', 'Aductor'], ['Bicicleta', 'Bicicleta estática'],
    ['Caminata inclinada', 'Caminata inclinada en cinta'], ['Curl biceps Martillo', 'Curl martillo'],
    ['Dominadas lastradas en cluster', 'Dominadas lastradas'], ['Dominadas pronadas', 'Dominadas'],
    ['Sentadilla libre', 'Sentadilla con barra'], ['Vuelos laterales', 'Vuelos laterales con mancuernas'],
    ['Vuelos Laterales Mancuerna', 'Vuelos laterales con mancuernas']
  ]) {
    assert.equal(c.findExercise(name).nombre, target);
    assert.ok(c.searchExerciseDB(name).includes(c.findExercise(target)), name);
    assert.notEqual(c.exerciseCatalogKey(name), c.exerciseCatalogKey(target), 'keep separate logs for ' + name);
  }
  assert.equal(c.getExerciseImgUrl('Movimiento propio sin foto'), '');
});

test('the Romanian deadlift, reverse curl and one-arm preacher variations are in the library with technique and swaps', () => {
  const c = vm.createContext({window: {}, trainingMode: 'gimnasio', document: {getElementById: () => null}});
  vm.runInContext(section('  var EXERCISE_REPLACEMENT_GROUPS', '  /* ── Cambio de ejercicio') +
    section('  var EXERCISE_DB = [', '  function searchExerciseDB(') +
    section('  function searchExerciseDB(', '\n  /*') +
    section('  function findExercise(', '  function exerciseMuscles('), c);
  for (const [typed, name, swap] of [
    ['peso muerto rumano mancuernas', 'Peso muerto rumano con mancuernas', 'Peso muerto rumano'],
    ['Peso muerto rumano en Smith', 'Peso muerto rumano en máquina', 'Peso muerto rumano con mancuernas'],
    ['curl inverso con barra', 'Curl inverso', 'Curl martillo'],
    ['Curl biceps predicador unilateral con mancuerna', 'Curl bíceps predicador unilateral con mancuernas', 'Curl bíceps predicador'],
  ]) {
    assert.equal(c.findExercise(typed).nombre, name);
    assert.equal(c.getTecnicaInfo(name).tips.length, 3);
    assert.ok(Array.from(c.getExerciseReplacements(name)).includes(swap), name);
  }
  assert.match(c.getTecnicaInfo('Curl inverso').tips[0], /palmas hacia abajo/);
});

test('Step Up uses the same catalog entry for spelling variants in assigned routines', () => {
  const datalist = { replaceChildren(...options) { this.options = options; } };
  const c = vm.createContext({window: {}, trainingMode: 'gimnasio',
    document: {getElementById: () => datalist, createElement: element}});
  vm.runInContext(section('  function replacementKey(', '  function getExerciseReplacements(') +
    section('  var EXERCISE_DB = [', '  function searchExerciseDB(') +
    section('  function searchExerciseDB(', '\n  /*') +
    section('  function findExercise(', '  function exerciseMuscles('), c);
  const stepUp = c.findExercise('Step Up');
  assert.equal(stepUp.nombre, 'Step Up con mancuernas');
  assert.ok(datalist.options.some(option => option.value === stepUp.nombre));
  assert.ok(!datalist.options.some(option => option.value === 'Step Up'));
  assert.equal(c.findExercise('STEP-UP'), stepUp);
  assert.equal(c.findExercise('step‑up'), stepUp);
  assert.equal(c.findExercise('stepup'), stepUp);
  assert.ok(c.getTecnicaInfo(stepUp.nombre).tips.some(tip => tip.includes('por lado')));
  assert.equal(c.findExercise('Step-up en maquina').nombre, 'Step Up en máquina');
  assert.equal(c.findExercise('Stepup en polea').nombre, 'Step Up en polea');
  assert.deepEqual(Array.from(c.searchExerciseDB('step-up'), exercise => exercise.nombre),
    ['Step Up con mancuernas', 'Step Up en máquina', 'Step Up en polea']);
  assert.ok(c.getTecnicaInfo('Step Up en máquina').tips.some(tip => tip.includes('Smith')));
  assert.ok(c.getTecnicaInfo('Step Up en polea').tips.some(tip => tip.includes('polea baja')));
});

test('the catalog separates both JM press variations and shows the corrected pronated techniques', () => {
  const datalist = { replaceChildren(...options) { this.options = options; } };
  const c = vm.createContext({window: {}, trainingMode: 'gimnasio',
    document: {getElementById: () => datalist, createElement: element}});
  vm.runInContext(section('  function replacementKey(', '  function getExerciseReplacements(') +
    section('  var EXERCISE_DB = [', '  function searchExerciseDB(') +
    section('  function searchExerciseDB(', '\n  /*') +
    section('  function findExercise(', '  function exerciseMuscles('), c);
  const bar = c.findExercise('JM Press con barra');
  const smith = c.findExercise('JM Press en Smith');
  assert.equal(c.findExercise('JM Press'), bar);
  assert.equal(c.findExercise('JM Press barra'), bar);
  assert.equal(c.findExercise('JM Press Smith'), smith);
  assert.notEqual(bar.imageLocal, smith.imageLocal);
  assert.ok(!datalist.options.some(option => option.value === 'JM Press'));
  assert.deepEqual(Array.from(c.searchExerciseDB('jm press'), exercise => exercise.nombre), ['JM Press con barra', 'JM Press en Smith']);
  assert.match(c.getTecnicaInfo('JM Press').tips.join(' '), /agarre prono/);
  assert.match(c.getTecnicaInfo('JM Press Smith').tips.join(' '), /topes de seguridad/);
  assert.match(c.getTecnicaInfo('Remo T').tips.join(' '), /agarre prono.+pecho apoyado/);
  assert.match(c.getTecnicaInfo('Curl bíceps en polea con cajón bajo').tips.join(' '), /de pie sobre un cajón bajo.+palmas hacia abajo/);
  assert.equal(c.findExercise('Curl bíceps en polea con cajón bajo').muscleProfile, 'reverseCurl');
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
  c.STATE.day = 3;
  c.STATE.data.m2w1d1 = [{nombre: 'JM Press', series: [{peso:'25'}]}];
  c.STATE.data.m2w1d2 = [{nombre: 'JM Press Smith', series: [{peso:'30'}]}];
  assert.equal(c.getPrevSeriesData('JM Press con barra')[0].peso, '25');
  assert.equal(c.getPrevSeriesData('JM Press en Smith')[0].peso, '30');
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
  // Una serie extra que el cliente añadió en una rutina del coach y dejó vacía no cuenta;
  // con datos, sí. En un ejercicio propio, todas cuentan.
  const extra = {peso: '', reps: '', rpeReal: '', done: false};
  assert.equal(c.workSetsDone({series:[{assigned:true, done:true}, extra]}), true);
  extra.peso = '60';
  assert.equal(c.workSetsDone({series:[{assigned:true, done:true}, extra]}), false);
  assert.equal(c.workSetsDone({series:[{done:true}, {peso:'', reps:'', done:false}]}), false);
});
test('weights and reps are cleaned while typing and tidied when leaving the box', () => {
  const c = vm.createContext({});
  vm.runInContext(section('  function workSetsDone(', '  // Migración:'), c);
  assert.equal(c.cleanSetValue('97,55kg', true), '97,55');
  assert.equal(c.cleanSetValue('1000', true), '100');
  assert.equal(c.cleanSetValue('62.5.5', true), '62.55');
  assert.equal(c.cleanSetValue('8 reps', false), '8');
  assert.equal(c.cleanSetValue('1234', false), '123');
  assert.equal(c.tidySetValue('97,', true), '97');
  assert.equal(c.tidySetValue('080', true), '80');
  assert.equal(c.tidySetValue(',5', true), '0,5');
  assert.equal(c.tidySetValue('0', true), '0');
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
test('the coach line lists the coach targets as separate facts', () => {
  const c = vm.createContext({cardioTimed: () => false});
  vm.runInContext(section('  function formatRest(', '  /* ── Repetir semana anterior'), c);
  const set = (reps, rpe) => ({ targetReps: reps, rpe });
  const facts = ex => JSON.parse(JSON.stringify(c.coachBriefFacts(ex)));
  assert.deepEqual(facts({ series: [set('10', '7'), set('8', '8'), set('6', '9')] }), ['3 series', 'Objetivo distinto en cada serie']);
  assert.deepEqual(facts({ coachRest: 180, series: [set('8', ''), set('8', '9')] }),
    ['2 series', '8 reps', 'Descanso 3 min', 'Objetivo distinto en cada serie']);
  assert.deepEqual(facts({ series: [set('8–10', '8'), set('8–10', '8')] }), ['2 series', '8–10 reps', 'RPE 8']);
  assert.deepEqual(facts({ coachEffort: 'rir', coachRest: 120, series: [set('12/lado', '2'), set('12/lado', '2')] }),
    ['2 series', '12 reps por lado', 'RIR 2', 'Descanso 2 min']);
  assert.deepEqual(facts({ series: [{ peso: '80', reps: '8' }] }), []);
});
test('a set row shows its number and type, the last time, kg, reps, effort and check', () => {
  const c = vm.createContext({ex: {nombre: 'Sentadilla', rirMode: false, coachEffort: 'rir', assigned: true, series: []},
    document: {createElement: () => Object.assign(element(), {focus() {}})}, getPrevSeriesData: () => [{peso: '100', reps: '6'}],
    SET_TYPE_SHORT: {'Top set': 'TOP', 'Back off': 'BACK', 'Calentamiento': 'CAL'},
    scheduleSave() {}, rebuildSeriesRows() {}, refreshSetHints() {}, showToast() {}, syncAutoDone() {},
    updateSessionJourney() {}, offerWorkoutNotice() {}, noteTrained() {}, dayComplete: () => false, startRestTimer() {}, calcOrm1RM: () => 0,
    STATE: {month: 1, week: 1, day: 1}, confirm: () => false, navigator: {}, openSetOptions: null });
  vm.runInContext(section('  function workSetsDone(', '  // Migración:'), c);
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  const top = {assigned: true, coachType: 'Top set', targetReps: '6', targetPeso: '', rpe: '1', peso: '', reps: ''};
  const row = c.buildSerieRow(top, 0);
  const [aim, line, extra] = row.children;
  // Encima de lo que anota el cliente, el objetivo del coach: el RIR 1 se ve como RPE 9.
  assert.equal(aim.className, 'lg-row lg-aim');
  assert.deepEqual(aim.children.map(n => n.textContent), ['Objetivo de Renzo: 6 reps, RPE 9', 'Objetivo', '—', '6', '9']);
  const [num, prev, weight, reps, effort, check] = line.children;
  assert.equal(num.className, 'lg-num is-top');
  assert.deepEqual(num.children.map(n => n.textContent), ['1', 'TOP']);
  // Nada se anota solo: en gris, la carga de la vez anterior y la meta exacta del coach.
  // Lo de la vez anterior se ve y un toque lo copia.
  assert.equal(prev.textContent, '100×6');
  assert.equal(weight.placeholder, '100');
  assert.equal(top.peso, '');
  assert.equal(reps.placeholder, '6');
  prev.onclick();
  assert.deepEqual([top.peso, top.reps], ['100', '6']);
  assert.equal(effort.className, 'lg-box lg-effort');
  assert.equal(effort.children[0].textContent, '—');
  assert.equal(check.className, 'lg-check');
  assert.equal(extra.hidden, true);
  assert.equal(extra.children[0].textContent, 'Top set');
  const backOff = c.buildSerieRow({assigned: true, coachType: 'Back off', targetReps: '10/lado', targetPeso: '42.5', rpe: '2'}, 1);
  const [backAim, backRow] = backOff.children;
  assert.equal(backAim.children[0].textContent, 'Objetivo de Renzo: 42,5 kg, 10 reps por lado, RPE 8');
  assert.deepEqual(backAim.children.slice(2).map(n => n.textContent), ['42,5', '10', '8']);
  assert.equal(backAim.children[3].children[0].textContent, '/lado');
  const backLine = backRow.children;
  assert.equal(backLine[0].className, 'lg-num');
  assert.equal(backLine[0].children[1].textContent, 'BACK');
  assert.equal(backLine[2].placeholder, '42,5');
  assert.equal(backLine[3].placeholder, '10');
  // Sin pauta del entrenador no hay fila de objetivo, y lo anterior tampoco se copia solo.
  const ownSet = {peso: '', reps: '', rpe: ''};
  c.ex.assigned = false;
  c.ex.series = [ownSet];
  const own = c.buildSerieRow(ownSet, 0);
  const ownLine = own.children[0].children;
  assert.equal(own.children[0].className, 'lg-row');
  assert.equal(ownLine[2].value, '');
  assert.equal(ownSet.peso, '');
  assert.equal(ownLine[2].placeholder, '100');
  assert.equal(ownLine[4].children[0].textContent, '—');
  // Lo que escribe se limpia: solo números en reps.
  ownLine[3].value = '8 x';
  ownLine[3].oninput.call(ownLine[3]);
  assert.equal(ownSet.reps, '8');
  // El ✓ confirma lo que se ve en gris en las casillas vacías; lo escrito se respeta.
  ownLine[5].onclick();
  assert.deepEqual([ownSet.peso, ownSet.reps, ownSet.done], ['100', '8', true]);
  // La serie siguiente sugiere lo que usó en la anterior de hoy.
  const nextSet = {peso: '', reps: '', rpe: ''};
  c.ex.series.push(nextSet);
  ownSet.peso = '102.5';
  const next = c.buildSerieRow(nextSet, 1).children[0].children;
  assert.equal(next[2].placeholder, '102,5');
  assert.equal(next[3].placeholder, '8');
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
    scheduleSave: () => saves++, rebuildSeriesRows() {}, refreshSetHints() {}, showToast() {}, workSetsDone: () => false, syncAutoDone() {},
    confirm: () => false, navigator: {}, openSetOptions: null });
  vm.runInContext(section('  function workSetsDone(', '  // Migración:').replace('function workSetsDone(', 'function realWorkSetsDone('), c);
  vm.runInContext(section('      function buildSerieRow(', '      function rebuildSeriesRows('), c);
  const set = {assigned: true, targetReps: '5', rpe: '8', peso: '', reps: '', rpeReal: ''};
  const [aim, line] = c.buildSerieRow(set, 0).children;
  const effort = line.children[4];
  // El objetivo del coach se pinta con su color encima; la casilla del cliente queda vacía.
  assert.deepEqual(painted[0], ['lg-aim-effort', 'rpe', '8']);
  assert.equal(aim.children[4].textContent, '8');
  assert.equal(effort.className, 'lg-box lg-effort');
  assert.equal(effort.textContent, '—');
  assert.deepEqual(painted[1], ['lg-box lg-effort', 'rpe', '']);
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
  c.buildSerieRow({peso: '', reps: '', rpe: '', rpeReal: ''}, 1).children[0].children[4].onclick();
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

test('each swap card shows the muscles, the equipment it needs and the last load', () => {
  const detail = fs.readFileSync(require('node:path').join(__dirname, '../assets/exercise-detail.js'), 'utf8');
  const c = vm.createContext({
    findExercise: name => ({nombre: name, musculo: 'Pierna', muscleProfile: 'squat'}),
    exerciseMuscles: () => [['Cuádriceps', 'Glúteo mayor', 'Aductores'], ['Core']],
    getPrevSeriesData: name => name === 'Sentadilla goblet'
      ? [{warmup: true, peso: '10', reps: '10'}, {peso: '24', reps: '8'}]
      : [],
  });
  c.window = c;
  vm.runInContext(detail, c);
  vm.runInContext(section('  function swapOptionInfo(', '  // Foto del ejercicio en la biblioteca'), c);

  const goblet = c.swapOptionInfo('Sentadilla goblet');
  assert.equal(goblet.muscles, 'Cuádriceps · Glúteo mayor', 'the two main muscles');
  assert.deepEqual([...goblet.gear], ['Mancuerna', 'Kettlebell'], 'equipment without the «(opción)» note');
  assert.equal(goblet.last, '24 kg × 8', 'warm-ups are skipped');

  const hack = c.swapOptionInfo('Sentadilla hack');
  assert.deepEqual([...hack.gear], ['Máquina hack']);
  assert.equal(hack.last, '');

  c.window.SLABExerciseDetail = {equipmentFor() { throw new Error('broken'); }};
  assert.deepEqual([...c.swapOptionInfo('Sentadilla hack').gear], [], 'a broken equipment list never blocks the swap');
});
