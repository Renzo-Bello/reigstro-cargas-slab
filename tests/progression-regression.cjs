const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const load = file => import(pathToFileURL(path.join(__dirname, '..', 'pilot', file)).href);

const set = (target, actual, type = '') => ({
  type, done: true,
  target: target && { weight: target[0], reps: target[1], effort: target[2] },
  actual: { weight: actual[0], reps: actual[1], effort: actual[2] },
});
const exercise = (scale, sets) => ({ scale, done: true, sets });
const brief = result => result && [result.decision, result.from, result.weight];

test('progression goes up only when the client reaches the top of the reps at the planned effort', async () => {
  const { suggestProgression } = await load('progression.mjs');
  const one = (target, actual) => brief(suggestProgression(exercise('rir', [set(target, actual)])));
  assert.deepEqual(one(['100', '6', '1'], ['100', '6', '1']), ['up', '100', '102.5'], 'met a fixed target: one step up');
  assert.deepEqual(one(['100', '6', '1'], ['100', '6', '3']), ['up', '100', '105'], 'two reps to spare: a bigger step');
  assert.deepEqual(one(['90', '6–8', '2'], ['90', '8', '2']), ['up', '90', '92.5'], 'top of the range');
  assert.deepEqual(one(['90', '6–8', '2'], ['90', '7', '2']), ['keep', '90', '90'], 'inside the range: more reps first');
  assert.deepEqual(one(['90', '6–8', '2'], ['90', '8', '0']), ['keep', '90', '90'], '8 reps to failure count as 6 at RIR 2');
  assert.deepEqual(one(['100', '6', '1'], ['100', '6', '0']), ['keep', '100', '100'], 'one rep of slack on a fixed target');
  assert.deepEqual(one(['100', '6', '1'], ['100', '5', '0']), ['down', '100', '95']);
  assert.deepEqual(one(['90', '6–8', '2'], ['90', '5', '1']), ['down', '90', '87.5'], 'down rounds up: the smaller change');
  assert.deepEqual(one(['12', '8–12', '2'], ['12', '12', '2']), ['up', '12', '13'], 'light dumbbells move by 1 kg');
  assert.equal(one(['10', '30 s', ''], ['10', '30', '']), null, 'timed sets have no weight suggestion');
});

test('straight sets share one weight and climb only when every set got there', async () => {
  const { suggestProgression } = await load('progression.mjs');
  const straight = reps => exercise('rir', reps.map(value => set(['60', '8', '2'], ['60', String(value), ''])));
  assert.deepEqual(brief(suggestProgression(straight([8, 8, 8]))), ['up', '60', '62.5']);
  const tired = suggestProgression(straight([8, 8, 7]));
  assert.deepEqual(brief(tired), ['keep', '60', '60']);
  assert.deepEqual(tired.sets.map(item => item.decision), ['up', 'up', 'keep'], 'each set still says what it did');
  assert.deepEqual(brief(suggestProgression(straight([6, 5, 8]))), ['down', '60', '57.5']);
});

test('per-set targets get their own weight, warm-ups are left alone, and a new target changes the load', async () => {
  const { suggestProgression } = await load('progression.mjs');
  const topSet = exercise('rir', [
    set(['', '5', ''], ['60', '5', ''], 'Calentamiento'),
    set(['100', '6', '1'], ['100', '6', '1'], 'Top set'),
    set(['85', '8', '2'], ['85', '8', '3'], 'Back off'),
  ]);
  assert.deepEqual(suggestProgression(topSet).sets.map(item => item && [item.decision, item.weight]),
    [null, ['up', '102.5'], ['up', '87.5']]);
  // La semana siguiente pide 5 reps a RPE 9 (RIR 1): con 6 reps a RIR 2, le sobra.
  const next = suggestProgression(exercise('rir', [set(['100', '6', '2'], ['100', '6', '2'])]),
    { scale: 'rpe', sets: [{ type: '', reps: '5', effort: '9' }] });
  assert.deepEqual(brief(next), ['up', '100', '105']);
  const notDone = { scale: 'rir', done: false, sets: [{ ...set(['', '8', '2'], ['50', '8', '']), done: false }] };
  assert.equal(suggestProgression(notDone), null, 'numbers the client did not mark as done are not used');
});

const assignedSet = (target, actual = {}) => ({
  assigned: true, targetReps: target.reps, targetPeso: target.weight, rpe: target.rpe,
  peso: actual.peso || '', reps: actual.reps || '', rpeReal: actual.rpeReal || '', done: Boolean(actual.done), warmup: false,
});
const squat = actuals => ({
  nombre: 'Sentadilla', assigned: true, coachEffort: 'rir', rirMode: true, hecho: actuals.every(item => item.done), nota: '',
  series: actuals.map(actual => assignedSet({ reps: '6–8', weight: '90', rpe: '2' }, actual)),
});

test('the client file suggests the next load only on the last time each exercise was done', async () => {
  const { clientLogView } = await load('client-log.mjs');
  const plan = {
    m1w1d1: [squat([{ peso: '85', reps: '8', rpeReal: '2', done: true }])],
    m1w2d1: [squat([{ peso: '90', reps: '8', rpeReal: '2', done: true }, { peso: '90', reps: '8', rpeReal: '3', done: true }])],
    m1w3d1: [squat([{}])],
  };
  const log = clientLogView({ 'slab-start-date': '2026-11-02', 'slab-registro-plan': JSON.stringify(plan) }, '2026-11-20');
  const [recent, older] = log.sessions.filter(session => session.status !== 'missed');
  assert.deepEqual([recent.week, older.week], [2, 1]);
  assert.deepEqual(brief(recent.exercises[0].next), ['up', '90', '92.5']);
  assert.equal(older.exercises[0].next, undefined);
});

test('the coach sees previous loads for both JM Press variants separately', async () => {
  const { exerciseHistory } = await load('client-log.mjs');
  const { exerciseKey } = await load('progression.mjs');
  const withLoad = (nombre, peso) => ({ ...squat([{ peso, reps: '8', rpeReal: '2', done: true }]), nombre });
  const state = {
    'slab-start-date': '2026-11-02',
    'slab-registro-plan': JSON.stringify({
      m1w1d1: [withLoad('JM Press', '50')],
      m1w2d1: [withLoad('JM Press Smith', '35')],
    }),
  };
  const slot = { mode: 'gimnasio', quarter: 1, month: 1, week: 3, day: 1 };
  const entries = new Map(exerciseHistory(state, slot, '2026-11-20').map(item => [item.key, item.exercise]));
  const barbell = entries.get(exerciseKey('JM Press con barra'));
  const smith = entries.get(exerciseKey('JM Press en Smith'));
  assert.deepEqual([barbell.name, barbell.sets[0].actual.weight], ['JM Press', '50']);
  assert.deepEqual([smith.name, smith.sets[0].actual.weight], ['JM Press Smith', '35']);
});

test('opening an empty day gives the coach last week\'s routine and what the client did, to copy with new loads', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'prog@progression.test', name: 'Progreso' });
  const clientId = invited.body.client.id;
  const slot = { clientId, mode: 'gimnasio', quarter: '1', month: '1', week: '1', day: '1' };
  const assign = await context.call('coach/routine', {
    method: 'PUT', cookie: context.coachCookie, account: coach.email,
    body: { ...slot, version: 0, title: 'Pierna', exercises: [
      { name: 'Sentadilla', sets: 2, reps: '6–8', weight: '90', rpe: '2', effort: 'rir' },
      { name: 'Plancha', sets: 2, reps: '30 s', weight: '', rpe: '', effort: 'rir' },
    ] },
  });
  assert.equal(assign.status, 200);

  // El cliente registra el día: 90 kg × 8 a RIR 2 en las dos series, y suma una serie propia.
  const row = context.sqlite.prepare("SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'").get(clientId);
  const plan = JSON.parse(row.value);
  for (const item of plan.m1w1d1[0].series) Object.assign(item, { peso: '90', reps: '8', rpeReal: '2', done: true });
  plan.m1w1d1[0].series.push({ peso: '70', reps: '12', rpeReal: '', done: true });
  plan.m1w1d1[0].hecho = true;
  context.sqlite.prepare("UPDATE pilot_state SET value = ?, version = version + 1 WHERE user_id = ? AND key = 'slab-registro-plan'")
    .run(JSON.stringify(plan), clientId);
  context.sqlite.prepare("INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, 'slab-start-date', '\"2026-11-02\"', 1)").run(clientId);

  const params = new URLSearchParams({ ...slot, week: '2', today: '2026-11-08' });
  const day = await context.call('coach/routine?' + params, { cookie: context.coachCookie });
  assert.equal(day.status, 200);
  assert.deepEqual(day.body.exercises, []);
  assert.deepEqual([day.body.previous.month, day.body.previous.week, day.body.previous.title], [1, 1, 'Pierna']);
  assert.deepEqual(day.body.previous.exercises.map(item => [item.name, item.sets, item.reps, item.weight]),
    [['Sentadilla', 2, '6–8', '90'], ['Plancha', 2, '30 s', '']], 'only the sets the coach planned are copied');
  assert.deepEqual(day.body.history.map(entry => [entry.key, entry.date]), [['sentadilla', '2026-11-02']]);

  const { suggestProgression } = await load('progression.mjs');
  assert.deepEqual(brief(suggestProgression(day.body.history[0].exercise, {
    scale: 'rir', sets: [{ reps: '6–8', effort: '2' }, { reps: '6–8', effort: '2' }],
  })), ['up', '90', '92.5']);

  // El mismo día ya registrado no se puede editar ni trae historial.
  const logged = await context.call('coach/routine?' + new URLSearchParams({ ...slot, today: '2026-11-08' }), { cookie: context.coachCookie });
  assert.equal(logged.body.editable, false);
  assert.equal(logged.body.history, undefined);
});
