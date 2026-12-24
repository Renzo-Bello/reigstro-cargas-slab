'use strict';
// Guardado de rutinas cuando el entrenador y el cliente cambian el mismo plan a la vez.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { setup, invite, coach } = require('./support/pilot-api.cjs');
const { clientStorage } = require('./support/client-storage.cjs');

const root = path.join(__dirname, '..');
const slot = { mode: 'gimnasio', quarter: '1', month: '1', week: '1' };
const exercise = (name, reps = '8') => ({ name, sets: 2, reps, weight: '', rpe: '8' });

async function clientWithPlan() {
  const context = await setup();
  const invited = await invite(context, { email: 'sync@sync.test', name: 'Sincro' });
  const clientId = invited.body.client.id;
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-1' } });
  assert.equal(accepted.status, 200);
  const put = (day, body) => context.call('coach/routine', {
    method: 'PUT', cookie: context.coachCookie, account: coach.email, body: { clientId, ...slot, day, ...body },
  });
  const open = day => context.call('coach/routine?' + new URLSearchParams({ clientId, ...slot, day }), { cookie: context.coachCookie });
  assert.equal((await put('1', { version: 0, title: 'Empuje', exercises: [exercise('Press banca')] })).status, 200);
  assert.equal((await put('2', { version: 1, title: 'Jalón', exercises: [exercise('Jalón al pecho')] })).status, 200);
  const plan = () => JSON.parse(context.sqlite.prepare("SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'").get(clientId).value);
  const clientWrites = change => {
    const value = plan();
    change(value);
    context.sqlite.prepare("UPDATE pilot_state SET value = ?, version = version + 1 WHERE user_id = ? AND key = 'slab-registro-plan'")
      .run(JSON.stringify(value), clientId);
  };
  return { context, clientId, put, open, plan, clientWrites, clientCookie: accepted.cookie };
}

test('the coach saves a day even if the client logged another day meanwhile', async () => {
  const { put, open, plan, clientWrites } = await clientWithPlan();
  const day = await open('1');
  assert.equal(typeof day.body.daySign, 'string');

  // Mientras el entrenador edita el Día 1, el cliente registra el Día 2.
  clientWrites(value => { value.m1w1d2[0].series[0] = { ...value.m1w1d2[0].series[0], peso: '50', reps: '8', done: true }; });

  const saved = await put('1', { version: day.body.version, daySign: day.body.daySign, title: 'Empuje', exercises: [exercise('Press banca', '6–8')] });
  assert.equal(saved.status, 200, 'only the day being edited has to be unchanged');
  assert.equal(plan().m1w1d1[0].series[0].targetReps, '6–8');
  assert.equal(plan().m1w1d2[0].series[0].peso, '50', 'the client log is kept');
  assert.notEqual(saved.body.daySign, day.body.daySign, 'the next save starts from the new day');

  // Un panel antiguo, sin la huella del día, sigue recibiendo el conflicto.
  const stale = await put('1', { version: day.body.version, title: 'Empuje', exercises: [exercise('Press banca')] });
  assert.equal(stale.status, 409);
});

test('if the same day changed under the coach, the save asks to reload instead of overwriting', async () => {
  const { put, open, clientWrites } = await clientWithPlan();
  const day = await open('1');
  clientWrites(value => { value.m1w1d1_title = 'Empuje pesado'; });
  const saved = await put('1', { version: day.body.version, daySign: day.body.daySign, title: 'Empuje', exercises: [exercise('Press banca')] });
  assert.equal(saved.status, 409);
  assert.equal(saved.body.code, 'state_conflict');
});

test('the client app can ask which keys changed and fetch only those', async () => {
  const { context, clientCookie, put, open } = await clientWithPlan();
  const call = pathname => context.call(pathname, { cookie: clientCookie, account: 'sync@sync.test' });
  const before = await call('state');
  assert.equal(before.status, 200);
  const version = before.body.versions['slab-registro-plan'];
  assert.ok(version >= 2);

  const day = await open('2');
  await put('2', { version: day.body.version, daySign: day.body.daySign, title: 'Jalón', exercises: [exercise('Remo en polea')] });
  const after = await call('state');
  assert.equal(after.body.versions['slab-registro-plan'], version + 1);
  const values = await call('state?keys=slab-registro-plan');
  assert.equal(JSON.parse(values.body.state['slab-registro-plan'].value).m1w1d2[0].nombre, 'Remo en polea');
  assert.equal(values.body.state['slab-registro-plan'].version, version + 1);

  const coachAsks = await context.call('state', { cookie: context.coachCookie });
  assert.equal(coachAsks.status, 403, 'only the client reads its own state here');
});

test('a lost reply can be retried without duplicating weights or overwriting another device', async t => {
  const { context, clientCookie } = await clientWithPlan();
  t.after(()=>context.sqlite.close());
  const key = 'slab-bodyweight-history';
  const call = (path,method,body) => context.call(path,{method, body, cookie:clientCookie, account:'sync@sync.test'});
  let lost = true;
  const {pilot} = clientStorage({request:async (path,method,body)=>{
    const result = await call(path,method,body);
    if (result.status !== 200) throw Object.assign(Error('API'),{status:result.status,code:result.body.code});
    if (lost) { lost=false; throw Error('Respuesta perdida'); }
    return result.body;
  }});
  const a = [{date:'2026-01-04',weight:75}];
  assert.equal(await pilot.set(key,a),false);
  assert.equal(pilot.pending.size,1);
  await pilot.flush();
  assert.equal(pilot.conflicts.size,0);
  assert.equal(pilot.pending.size,0);
  assert.equal(pilot.confirmed.get(key).version,1,'no duplicate write');
  const b = JSON.stringify([...a,{date:'2026-01-05',weight:76}]);
  assert.equal((await call('state','PUT',{key,value:b,version:1})).status,200);
  assert.equal(await pilot.set(key,[...a,{date:'2026-01-06',weight:77}]),false);
  assert.equal(pilot.conflicts.has(key),true);
  await pilot.flush();
  const stored = (await call('state?keys='+key)).body.state[key];
  assert.equal(stored.version,2);assert.equal(stored.value,b);
  assert.equal(JSON.parse(pilot.get(key))[1].weight,77,'the unsent edit remains available');
});

test('large plans use ordinary fetch and the size threshold counts UTF-8 bytes',async()=>{
  const calls = [];
  const {pilot} = clientStorage({fetch:async (url,options)=>{
    calls.push(options);
    return {ok:true,json:async()=>({version:1})};
  }});
  const plan = {m1w1d1:[{nota:'á'.repeat(32000)}]};
  assert.equal(await pilot.set('slab-registro-plan',plan),true);
  assert.equal(calls[0].keepalive,false);
  assert.equal(JSON.parse(calls[0].body).value,JSON.stringify(plan));
});

// La unión que hace la app del cliente (pilot/browser.js) cuando el plan cambió en el servidor.
function loadMerge() {
  const source = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
  const start = source.indexOf('  function loggedDay(exercises) {');
  const end = source.indexOf('  function notifyRemote(keys) {');
  assert.ok(start > 0 && end > start, 'merge helpers found');
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, end) + '\nthis.mergePlans = mergePlans;', context);
  return context.mergePlans;
}

test('the client app joins the coach\'s new routine with its own logs, day by day', () => {
  const mergePlans = loadMerge();
  const set = (extra = {}) => ({ reps: '', peso: '', rpeReal: '', done: false, ...extra });
  const day = (name, sets) => [{ nombre: name, assigned: true, hecho: false, series: sets }];
  const base = { m1w1d1: day('Press banca', [set()]), m1w1d2: day('Jalón al pecho', [set()]), records: [] };

  // El cliente registra el Día 1; el entrenador cambia el Día 2 y agrega el Día 3.
  const mine = { ...base, m1w1d1: day('Press banca', [set({ peso: '60', reps: '8', done: true })]) };
  const theirs = { ...base, m1w1d2: day('Remo en polea', [set()]), m1w1d2_title: 'Jalón', m1w1d3: day('Sentadilla', [set()]) };
  const merged = JSON.parse(mergePlans(JSON.stringify(base), JSON.stringify(mine), JSON.stringify(theirs)));
  assert.equal(merged.m1w1d1[0].series[0].peso, '60', 'the client log stays');
  assert.equal(merged.m1w1d2[0].nombre, 'Remo en polea', 'the coach change arrives');
  assert.equal(merged.m1w1d2_title, 'Jalón');
  assert.equal(merged.m1w1d3[0].nombre, 'Sentadilla');

  // Los dos cambiaron el mismo día: si el cliente ya anotó algo, su registro gana.
  const logged = { ...base, m1w1d2: day('Jalón al pecho', [set({ peso: '40', done: true })]) };
  assert.equal(JSON.parse(mergePlans(JSON.stringify(base), JSON.stringify(logged), JSON.stringify(theirs))).m1w1d2[0].series[0].peso, '40');
  // Si no anotó nada (solo abrió el día), gana la rutina nueva del entrenador.
  const touched = { ...base, m1w1d2: [{ ...base.m1w1d2[0], nota: '' , rirMode: true }] };
  assert.equal(JSON.parse(mergePlans(JSON.stringify(base), JSON.stringify(touched), JSON.stringify(theirs))).m1w1d2[0].nombre, 'Remo en polea');

  // Sin cambios propios, queda exactamente la versión del servidor.
  assert.equal(mergePlans(JSON.stringify(base), JSON.stringify(base), JSON.stringify(theirs)), JSON.stringify(theirs));
  // Un plan que no se puede leer no se toca.
  assert.equal(mergePlans('{', '{"a":1}', '{}'), '{"a":1}');
});

test('the client app redraws when the routine changes and the sync uses it', () => {
  const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
  assert.match(browser, /if \(!\(await resolveConflict\(key\)\)\) conflicts\.add\(key\);/, 'a conflict first tries to merge');
  assert.match(browser, /daySign:routineDay/, 'the coach editor sends what the day looked like');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(html, /pilot\.onRemoteChange\(function\(keys\)/);
});

test('the coach panel shows every client in a table with how long their routine lasts', () => {
  const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
  assert.match(browser, /id="pilot-roster"/);
  assert.match(browser, /function renderRoster\(\)/);
  assert.match(browser, /renderOverview\(\);\n    filterClients\(\);\n    sortClients\(\);\n    renderRoster\(\);/);
  assert.match(browser, /routine\.level === 'alert'/, 'no routine for what comes next counts as needing review');
  assert.match(browser, /'Rutina retirada de este día\.';\n      loadActivity\(true\);/, 'saving a day refreshes the summary');
  const start = browser.indexOf('  const planWeekLabel');
  const end = browser.indexOf('  // Tabla de la derecha');
  const routineState = new Function(browser.slice(start, end) + 'return routineState;')();
  assert.equal(routineState({ assignedUntil: null, currentWeek: 1 }).level, 'alert');
  assert.equal(routineState({ assignedUntil: 4, currentWeek: 4 }).level, 'alert');
  assert.equal(routineState({ assignedUntil: 5, currentWeek: 4 }).text, 'Rutina hasta Mes 2 · Sem. 1 · queda 1 semana');
  assert.equal(routineState({ assignedUntil: 8, currentWeek: 2 }).level, 'ok');
  assert.equal(routineState({ assignedUntil: 3, currentWeek: 5 }).text, 'Su rutina terminó en Mes 1 · Sem. 3');
});
