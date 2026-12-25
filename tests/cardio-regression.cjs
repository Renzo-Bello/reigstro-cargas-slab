'use strict';
// Cardio: el software lo separa de la fuerza, se pauta y registra por tiempo y muestra datos útiles.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, invite, coach } = require('./support/pilot-api.cjs');
require('../assets/cardio.js');

const cardio = globalThis.SLABCardio;
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const bike = (overrides = {}) => ({ name: 'Bicicleta estática', sets: 1, reps: '20 min', weight: '', rpe: '', effort: 'rpe', rest: '', note: '', tipo: 'Cardio', rir: '', ...overrides });

test('cardio is told apart from strength exercises that share words with it', () => {
  for (const name of ['Bicicleta estática', 'Caminata inclinada en cinta', 'Trote en cinta', 'Elíptica', 'Remo ergómetro', 'Escaladora',
    'Caminata', 'Trote', 'Saltar la cuerda', 'Jumping jacks']) assert.ok(cardio.is(name), name);
  for (const name of ['Face pull con cuerda', 'Extensión de tríceps con cuerda', 'Crunch bicicleta', 'Caminata del granjero', 'Remo en polea', 'Sentadilla']) {
    assert.ok(!cardio.is(name), name);
  }
});

test('only a single block of minutes is timed; intervals and reps keep their sets', () => {
  assert.ok(cardio.timedTarget(bike()));
  assert.ok(cardio.timedTarget(bike({ reps: '20–30 min' })));
  assert.ok(!cardio.timedTarget(bike({ sets: 5, reps: '1 min' })));
  assert.ok(!cardio.timedTarget(bike({ sets: 3, reps: '30' })));
  const stored = (set, more) => ({ nombre: 'Trote en cinta', series: [{ targetReps: '20 min', ...set }], ...more });
  assert.ok(cardio.timedPlan(stored({ reps: '22' })));
  assert.ok(!cardio.timedPlan(stored({ peso: '10' })), 'old logs with kg stay in the normal table');
});

test('intervals add their work time to the cardio of the week, planned and done', () => {
  assert.equal(cardio.plannedMinutes(bike()), 20);
  assert.equal(cardio.plannedMinutes(bike({ name: 'Saltar la cuerda', sets: 4, reps: '45 s' })), 3);
  assert.equal(cardio.plannedMinutes(bike({ sets: 5, reps: '1 min' })), 5);
  assert.equal(cardio.plannedMinutes(bike({ sets: 2, series: [{ reps: '30 s' }, { reps: '90 s' }] })), 2);
  assert.equal(cardio.plannedMinutes(bike({ sets: 3, reps: '30' })), 0, 'repetitions are not time');
  assert.equal(cardio.plannedMinutes({ name: 'Plancha', sets: 3, reps: '40 s' }), 0, 'timed strength is not cardio');
  const set = (done, reps = '') => ({ done, target: { reps: '30 s' }, actual: { reps } });
  assert.equal(cardio.doneMinutes({ name: 'Jumping jacks', done: false, sets: [set(true), set(true, '60'), set(false)] }), 1.5);
  assert.equal(cardio.doneMinutes({ name: 'Jumping jacks', done: true, sets: [set(false), set(false)] }), 1);
  assert.equal(cardio.doneMinutes({ name: 'Trote', cardio: { done: true, minutes: 22 }, sets: [] }), 22);
  assert.equal(cardio.doneMinutes({ name: 'Plancha', done: true, sets: [set(true)] }), 0);
});

test('swapping between strength and cardio changes the prescription to time and back', () => {
  const squat = { name: 'Sentadilla', sets: 4, reps: '6–8', weight: '80', rpe: '8', effort: 'rpe', rest: '180', note: 'Profunda', tipo: 'Top set', rir: '' };
  const timed = cardio.adapt(squat, 'Elíptica');
  assert.deepEqual([timed.name, timed.sets, timed.reps, timed.weight, timed.rpe, timed.rest, timed.tipo, timed.note],
    ['Elíptica', 1, '20 min', '', '', '', 'Cardio', 'Profunda']);
  const back = cardio.adapt({ ...timed, intensity: 'Suave' }, 'Sentadilla');
  assert.deepEqual([back.sets, back.reps, back.tipo, 'intensity' in back], [3, '8–10', '', false]);
  assert.equal(cardio.adapt(bike({ reps: '35 min', intensity: 'Suave' }), 'Elíptica').reps, '35 min');
});

test('speed, pace and approximate calories come from time, distance and body weight', () => {
  const kind = name => cardio.kind(name);
  assert.equal(cardio.pace(kind('Bicicleta estática'), 20, 8), '24 km/h');
  assert.equal(cardio.pace(kind('Trote en cinta'), 30, 5), '6:00 min/km');
  assert.equal(cardio.pace(kind('Remo ergómetro'), 10, 2), '2:30 /500 m');
  assert.equal(cardio.pace(kind('Trote en cinta'), 30, ''), '');
  assert.equal(cardio.kcal(kind('Bicicleta estática'), 'Moderado', 20, 75), 150);
  assert.equal(cardio.kcal(kind('Bicicleta estática'), 'Moderado', 0, 75), null);
  assert.equal(cardio.summary(kind('Bicicleta estática'), { minutes: 22, km: 8.5, intensity: 'Moderado' }), '22 min · 8,5 km · 23,2 km/h · moderado');
});

test('the coach saves time and intensity, and an unknown intensity is refused', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'cardio@semana.test', name: 'Cardio' });
  const clientId = invited.body.client.id;
  assert.equal((await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-1' } })).status, 200);
  const asCoach = (pathname, options = {}) => context.call(pathname, { cookie: context.coachCookie, account: coach.email, ...options });
  const slot = { mode: 'gimnasio', quarter: '1', month: '1', week: '2' };
  const week = async () => (await asCoach('coach/routine-week?' + new URLSearchParams({ clientId, ...slot }))).body;
  const save = async exercises => {
    const now = await week();
    return asCoach('coach/routine', { method: 'PUT', body: { clientId, ...slot, day: '1', version: now.version, daySign: now.days[0].daySign, title: 'Cardio', exercises } });
  };
  assert.equal((await save([bike({ reps: '20–30 min', intensity: 'Moderado' })])).status, 200);
  const [saved] = (await week()).days[0].exercises;
  assert.deepEqual([saved.reps, saved.intensity, saved.tipo], ['20–30 min', 'Moderado', 'Cardio']);
  assert.equal((await save([bike({ intensity: 'Máxima' })])).status, 400);
  assert.equal((await save([bike()])).status, 200);
  assert.ok(!(await week()).days[0].exercises[0].intensity);
});

test('the coach log shows what was done against the time target', async () => {
  const { clientLogView } = await import('../pilot/client-log.mjs');
  const { canEditRoutine } = await import('../pilot/weekly-plans.mjs');
  const day = set => [{ nombre: 'Bicicleta estática', assigned: true, coachTipo: 'Cardio', coachIntensidad: 'Suave', hecho: Boolean(set.done), nota: '',
    series: [{ assigned: true, targetReps: '20 min', targetPeso: '', rpe: '', peso: '', reps: '', rpeReal: '', done: false, ...set }] }];
  const view = set => clientLogView({ 'slab-start-date': '2026-11-02', 'slab-training-days': JSON.stringify([1, 3, 5, null, null]),
    'slab-registro-plan': JSON.stringify({ m1w1d1: day(set) }) }, '2026-11-06').sessions.find(session => session.exercises.length)?.exercises[0].cardio;
  const done = view({ reps: '22', km: '8.5', intensidad: 'Moderado', done: true });
  assert.deepEqual([done.done, done.minutes, done.km, done.intensity, done.pace, done.target.text, done.target.intensity, Boolean(done.below)],
    [true, 22, 8.5, 'Moderado', '23,2 km/h', '20 min', 'Suave', false]);
  assert.equal(view({ reps: '12', done: true }).below, true);
  assert.equal(canEditRoutine({ m1w1d1: day({ km: '3' }) }, 'm1w1d1'), false, 'a day with only distance logged is not overwritten');
});

test('client, panel and offline cache load the same cardio rules', () => {
  const html = read('index.html');
  const tag = html.match(/assets\/cardio\.js\?v=[\w-]+/)[0];
  assert.ok(html.indexOf(tag) < html.indexOf('assets/engagement.js?v='));
  assert.ok(read('sw.js').includes("'./" + tag + "'"));
  const panel = read('pilot/browser.js');
  assert.ok(panel.includes('name="minutes"') && panel.includes('cardio.adapt('));
  const reps = new Function(panel.match(/const repsText = .*;/)[0] + 'return repsText;')();
  assert.deepEqual(['8–10', '20 min', 'Al fallo', '12/lado'].map(reps), ['8–10 reps', '20 min', 'Al fallo', '12/lado']);
});
