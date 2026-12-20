'use strict';
// Cambiar un ejercicio (editor y «Ver rutina»), la semana completa del cliente y reps Al fallo, AMRAP y RIR.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const root = path.join(__dirname, '..');
const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
const slot = { mode: 'gimnasio', quarter: '1', month: '1', week: '2' };

function loadSwapOptions(catalog) {
  const start = browser.indexOf('  const swapFamilies = [');
  const end = browser.indexOf('  // Ventana con fotos grandes');
  assert.ok(start > 0 && end > start, 'the swap helpers are where the test expects them');
  const plainText = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const window = { SLAB_CATALOG: { exercises: catalog } };
  return new Function('catalogFor', 'plainText', 'window', browser.slice(start, end) + 'return swapOptions;')(
    () => catalog, plainText, window);
}

const catalog = [
  { nombre: 'Jalón al pecho', musculo: 'Espalda', profile: 'verticalPull' },
  { nombre: 'Jalón agarre estrecho', musculo: 'Espalda', profile: 'verticalPull' },
  { nombre: 'Remo en polea', musculo: 'Espalda', profile: 'row' },
  { nombre: 'Remo con mancuerna', musculo: 'Espalda', profile: 'unilateralCableRow' },
  { nombre: 'Hiperextensiones', musculo: 'Espalda', profile: 'backExtension' },
  { nombre: 'Press banca', musculo: 'Pecho', profile: 'chestPress' },
];

test('a lat pulldown can be swapped for rows: same movement first, then the rest of the muscle', () => {
  const options = loadSwapOptions(catalog)('Jalon al pecho', 'gimnasio');
  assert.equal(options.current.nombre, 'Jalón al pecho');
  assert.deepEqual(options.similar.map(ex => ex.nombre), ['Jalón agarre estrecho', 'Remo en polea', 'Remo con mancuerna']);
  assert.deepEqual(options.muscle.map(ex => ex.nombre), ['Hiperextensiones']);
  assert.equal(options.all.length, catalog.length - 1, 'the search covers the whole catalog except the current one');
});

test('an exercise outside the catalog still opens the whole catalog to search', () => {
  const options = loadSwapOptions(catalog)('Ejercicio inventado', 'gimnasio');
  assert.equal(options.current, null);
  assert.equal(options.all.length, catalog.length);
});

test('the panel has a swap window, a Ver rutina section and quick reps buttons', () => {
  assert.match(browser, /<dialog id="pilot-swap-dialog"/);
  assert.match(browser, /class="pilot-routine-swap" aria-haspopup="dialog">⇄ Cambiar<\/button>/);
  assert.match(browser, /for \(const weight of row\.querySelectorAll\('\[name="weight"\], \[name="setWeight"\]'\)\)/, 'the old weight is cleared');
  assert.match(browser, /ya está en este día/, 'it never leaves the same exercise twice in a day');
  assert.match(browser, /<section id="pilot-coach-plan"/);
  assert.match(browser, /action\('Ver rutina', button => openPlan\(client, button\)\)/, 'the roster opens the routine view');
  assert.match(browser, /request\('coach\/routine-week\?'/);
  for (const reps of ['Al fallo', 'AMRAP', 'RIR 1']) assert.ok(browser.includes(`data-reps="${reps}"`), reps + ' is one tap away');
  assert.match(browser, /list="pilot-reps-options"/);
});

async function activeClient() {
  const context = await setup();
  const invited = await invite(context, { email: 'semana@semana.test', name: 'Semana' });
  const clientId = invited.body.client.id;
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-1' } });
  assert.equal(accepted.status, 200);
  const asCoach = (pathname, options = {}) => context.call(pathname, { cookie: context.coachCookie, account: coach.email, ...options });
  return { context, clientId, asCoach };
}

test('reps accept Al fallo, AMRAP and RIR, and the week view lets the coach swap an exercise without the editor', async () => {
  const { context, clientId, asCoach } = await activeClient();
  const body = {
    clientId, ...slot, day: '2', version: 0, title: 'Espalda',
    exercises: [
      { name: 'Jalón al pecho', sets: 3, reps: 'rir 1', weight: '50', rpe: '', effort: 'rpe', rest: '90', note: 'Codos abajo' },
      { name: 'Curl de bíceps', sets: 2, reps: 'fallo', weight: '', rpe: '', effort: 'rpe' },
      { name: 'Plancha', sets: 2, reps: 'AMRAP', weight: '', rpe: '', effort: 'rpe' },
    ],
  };
  const saved = await asCoach('coach/routine', { method: 'PUT', body });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.exercises.map(ex => ex.reps), ['RIR 1', 'Al fallo', 'AMRAP']);
  const wrong = await asCoach('coach/routine', { method: 'PUT', body: { ...body, version: saved.body.version, daySign: saved.body.daySign,
    exercises: [{ ...body.exercises[0], reps: 'RIR 9' }] } });
  assert.equal(wrong.status, 400, 'RIR goes from 0 to 5');

  const week = await asCoach('coach/routine-week?' + new URLSearchParams({ clientId, ...slot }));
  assert.equal(week.status, 200);
  assert.equal(week.body.days.length, 5);
  const day = week.body.days[1];
  assert.equal(day.day, 2);
  assert.equal(day.title, 'Espalda');
  assert.equal(day.editable, true);
  assert.deepEqual(day.exercises.map(ex => ex.name), ['Jalón al pecho', 'Curl de bíceps', 'Plancha']);
  assert.equal(week.body.days[0].exercises.length, 0);

  // El cambio desde «Ver rutina»: mismo día, nombre nuevo, sin los kg anteriores; el resto igual.
  const exercises = day.exercises.map((ex, index) => index === 0 ? { ...ex, name: 'Remo con barra', weight: '' } : ex);
  const swapped = await asCoach('coach/routine', { method: 'PUT', body: {
    clientId, ...slot, day: '2', version: week.body.version, daySign: day.daySign, title: day.title, exercises } });
  assert.equal(swapped.status, 200);
  const plan = JSON.parse(context.sqlite.prepare("SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'").get(clientId).value);
  const first = plan.m1w2d2[0];
  assert.equal(first.nombre, 'Remo con barra');
  assert.equal(first.series.length, 3);
  assert.equal(first.series[0].targetReps, 'RIR 1');
  assert.equal(first.series[0].targetPeso, '');
  assert.equal(first.coachNote, 'Codos abajo');
  assert.equal(first.coachRest, 90);
  assert.equal(plan.m1w2d2[1].nombre, 'Curl de bíceps');

  // Un día de otra persona no se puede leer.
  const outsider = await context.call('coach/routine-week?' + new URLSearchParams({ clientId, ...slot }));
  assert.notEqual(outsider.status, 200);
});
