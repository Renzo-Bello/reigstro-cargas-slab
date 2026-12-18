'use strict';
// Encuesta semanal, notas por serie, calendario de 12 semanas y panel del editor.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const root = path.join(__dirname, '..');
const slot = { mode: 'gimnasio', quarter: '1', month: '1', week: '1' };

async function activeClient() {
  const context = await setup();
  const invited = await invite(context, { email: 'encuesta@encuesta.test', name: 'Encuesta' });
  const clientId = invited.body.client.id;
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-1' } });
  assert.equal(accepted.status, 200);
  const asClient = (pathname, options = {}) => context.call(pathname, { cookie: accepted.cookie, account: 'encuesta@encuesta.test', ...options });
  const asCoach = (pathname, options = {}) => context.call(pathname, { cookie: context.coachCookie, account: coach.email, ...options });
  return { context, clientId, asClient, asCoach };
}

test('a weekly check-in reaches the coach as a notice, in the summary and in the client file', async () => {
  const { clientId, asClient, asCoach } = await activeClient();
  const value = JSON.stringify({ '2026-12-14': { animo: 4, energia: 2, sueno: 4, estres: 3, molestias: 5, comentario: 'Me costó dormir', at: '2026-12-16' } });
  const saved = await asClient('state', { method: 'PUT', body: { key: 'slab-weekly-checkin', value, version: 0 } });
  assert.equal(saved.status, 200);

  const log = await asCoach('coach/client-log?' + new URLSearchParams({ clientId, today: '2026-12-18' }));
  assert.equal(log.status, 200);
  assert.deepEqual(log.body.checkins[0], {
    week: '2026-12-14', answers: { animo: 4, energia: 2, sueno: 4, estres: 3, molestias: 5 }, score: 3.6,
    low: ['Energía: baja'], comment: 'Me costó dormir', at: '2026-12-16',
  });
  assert.deepEqual(log.body.summary.checkin, {
    week: '2026-12-14', thisWeek: true, score: 3.6, low: ['Energía: baja'], comment: 'Me costó dormir',
  });

  const activity = await asCoach('coach/activity?today=2026-12-18');
  assert.equal(activity.body.activity[clientId].checkin.score, 3.6);

  const events = await asCoach('coach/events');
  const notice = events.body.events.find(event => event.kind === 'weekly_checkin');
  assert.ok(notice, 'the coach gets a notice');
  assert.equal(notice.detail.week, '2026-12-14');

  // Cambiar solo una respuesta de la misma semana no repite el aviso.
  const edited = JSON.stringify({ '2026-12-14': { ...JSON.parse(value)['2026-12-14'], animo: 5 } });
  assert.equal((await asClient('state', { method: 'PUT', body: { key: 'slab-weekly-checkin', value: edited, version: 1 } })).status, 200);
  const again = await asCoach('coach/events');
  assert.equal(again.body.events.filter(event => event.kind === 'weekly_checkin').length, 1);
});

test('broken check-ins are ignored instead of breaking the coach panel', async () => {
  const { weeklyCheckins } = await import(path.join(root, 'pilot/client-log.mjs'));
  assert.deepEqual(weeklyCheckins('no es json'), []);
  assert.deepEqual(weeklyCheckins(JSON.stringify({ 'no-fecha': { animo: 3 }, '2026-12-07': { animo: 9 } })), []);
  assert.equal(weeklyCheckins(JSON.stringify({ '2026-12-07': { comentario: 'Solo texto' } }))[0].score, null);
});

test('the coach can leave a note on a specific set and the client file keeps it', async () => {
  const { context, clientId, asCoach } = await activeClient();
  const body = {
    clientId, ...slot, day: '1', version: 0, title: 'Pierna',
    exercises: [{
      name: 'Sentadilla', sets: 2, reps: '8', weight: '', rpe: '8', effort: 'rpe',
      series: [{ reps: '8', weight: '', rpe: '8', type: '', note: '' }, { reps: '8', weight: '', rpe: '9', type: '', note: 'Pausa de 2 s abajo' }],
    }],
  };
  const saved = await asCoach('coach/routine', { method: 'PUT', body });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.exercises[0].series[1].note, 'Pausa de 2 s abajo');
  const plan = JSON.parse(context.sqlite.prepare("SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'").get(clientId).value);
  assert.equal(plan.m1w1d1[0].series[1].coachNote, 'Pausa de 2 s abajo');
  assert.equal(plan.m1w1d1[0].series[0].coachNote, undefined);

  // Una nota igual en todas las series no hace falta: sin notas, el ejercicio vuelve a ser uniforme.
  const tooLong = await asCoach('coach/routine', { method: 'PUT', body: { ...body, version: saved.body.version, daySign: saved.body.daySign,
    exercises: [{ ...body.exercises[0], series: [body.exercises[0].series[0], { ...body.exercises[0].series[1], note: 'x'.repeat(201) }] }] } });
  assert.equal(tooLong.status, 400);

  // El calendario de la ficha marca ese día con rutina.
  const log = await asCoach('coach/client-log?' + new URLSearchParams({ clientId, today: '2026-12-18' }));
  assert.deepEqual(log.body.calendar.map(day => [day.week, day.day]), [[1, 1]]);
});

test('the client app shows set notes and the weekly survey; the coach editor shows photos, all exercises and the summary', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  assert.match(html, /serie\.assigned && serie\.coachNote/);
  assert.match(html, /'coachType', 'coachNote', 'warmup'/, 'a swapped exercise keeps the set notes');
  assert.match(html, /<section id="homeCheckin"/);
  assert.match(html, /SLABCheckin\.pending\(\)/, 'finishing a session offers the survey');
  assert.match(html, /<script src="assets\/encuesta-semanal\.js/);
  assert.match(sw, /encuesta-semanal\.js/);
  assert.match(html, /photoFor: function\(name\)/);
  assert.match(browser, /id="pilot-routine-summary"/);
  assert.match(browser, /lleva ' \+ weeksIn \+ ' de 12 semanas del Trimestre/);
  assert.match(browser, /id="pilot-weeks"/);
  assert.match(browser, /name="setNote"/);
  assert.match(browser, /Todos los ejercicios de ' \+ mode/);
  assert.match(browser, /event\.kind === 'weekly_checkin'/);
});

test('the weekly survey stores one entry per Monday and never answers for the coach view', () => {
  const source = fs.readFileSync(path.join(root, 'assets/encuesta-semanal.js'), 'utf8');
  const stored = new Map();
  const classes = new Set();
  const window = { StrengthLabPilot: { get: key => stored.get(key) ?? null, set: (key, value) => stored.set(key, value) } };
  const document = { documentElement: { classList: { contains: name => classes.has(name) } }, getElementById: () => null };
  new Function('window', 'document', source)(window, document);
  const { weekKey, pending } = window.SLABCheckin;
  assert.equal(weekKey(new Date(2026, 11, 18)), '2026-12-14');
  assert.equal(weekKey(new Date(2026, 11, 20)), '2026-12-14', 'Sunday belongs to the week that started on Monday');
  assert.equal(weekKey(new Date(2026, 11, 21)), '2026-12-21');
  assert.equal(pending(), true);
  stored.set('slab-weekly-checkin', JSON.stringify({ [weekKey()]: { animo: 3, energia: 3, sueno: 3, estres: 3, molestias: 3 } }));
  assert.equal(pending(), false);
  stored.clear();
  classes.add('pilot-viewing');
  assert.equal(pending(), false);
});
