const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const load = () => import('../pilot/weekly-plans.mjs');
const planKey = 'slab-registro-plan';
const homeKey = planKey + '-casa';
const set = (targetPeso, overrides = {}) => ({
  assigned: true, targetPeso, targetReps: '8–10', peso: '', reps: '', rpe: '2', rpeReal: '', done: false, ...overrides,
});
const exercise = (nombre, series, overrides = {}) => ({
  nombre, series, assigned: true, coachEffort: 'rir', hecho: false, nota: '', ...overrides,
});
const completed = (weight, reps, effort = '2') => set(weight, { peso: weight, reps, rpeReal: effort, done: true });
const snapshot = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [
  key, { value: typeof value === 'string' ? value : JSON.stringify(value), version: 1 },
]));
const update = (rows, changes) => ({ ...rows, ...snapshot(changes) });

test('copies the last coached week by mode and preserves targets, history, and schedules', async () => {
  const { weeklyPlan } = await load();
  const original = {
    m1w2d1: [
      exercise('Sentadilla', [set('40', { warmup: true }), completed('100', '10'), { peso: '88', reps: '10', done: true }],
        { coachNote: 'Pausa al fondo', nota: 'Entrené tarde', hecho: true, coachRest: 90 }),
      exercise('Remo', [completed('40', '6')]),
      exercise('Curl', [completed('10', '10', '')]),
      exercise('Variante', [completed('65', '10')], {
        cambioVariante: { anterior: 'Original' }, seriesAnterioresVariante: [set('55')],
      }),
      { nombre: 'Ejercicio adicional', series: [completed('200', '10')] },
    ],
    m1w2d1_title: 'Piernas',
    m1w2d1_session: { rpeSesion: '9' },
    m1w2d2: [exercise('Peso muerto', [set('90')])],
  };
  const state = snapshot({
    'slab-start-date': '2026-12-07',
    'slab-training-days': [1, 5, null, null, null],
    [planKey]: original,
    [homeKey]: { m1w1d2: [exercise('Sentadilla', [completed('12', '8')])] },
  });
  const { changes, result } = await weeklyPlan(state, '2026-12-21', '2026-12-20');
  assert.equal(result.status, 'preview');
  assert.deepEqual(result.days.map(day => [day.date, day.mode]), [
    ['2026-12-21', 'gimnasio'], ['2026-12-25', 'gimnasio'], ['2026-12-25', 'casa'],
  ]);
  const gym = JSON.parse(changes[planKey]);
  assert.equal(gym.m1w3d1_title, 'Piernas');
  assert.equal(gym.m1w3d1_session, undefined);
  assert.deepEqual(gym.m1w2d1, original.m1w2d1);
  assert.deepEqual(gym.m1w3d1.map(item => item.series.map(row => row.targetPeso)), [['40', '105'], ['37.5'], ['10'], ['55']]);
  assert.equal(gym.m1w3d1[0].coachNote, 'Pausa al fondo');
  assert.equal(gym.m1w3d1[0].coachRest, 90);
  assert.equal(gym.m1w3d1[3].nombre, 'Original');
  assert(gym.m1w3d1.every(item => !item.nota && !item.hecho && !item.cambioVariante &&
    item.series.every(row => !row.peso && !row.reps && !row.rpeReal && !row.done)));
  assert.equal(JSON.parse(changes[homeKey]).m1w3d2[0].series[0].targetPeso, '12');
  assert.deepEqual((await weeklyPlan(update(state, changes), '2026-12-21', '2026-12-21')).changes, {});
});

test('keeps manual and logged days unchanged and respects locked months', async () => {
  const { weeklyPlan } = await load();
  const gym = { m1w4d1: [exercise('Remo', [completed('40', '10')])] };
  const state = snapshot({ 'slab-start-date': '2026-11-23', [planKey]: gym });
  assert.equal((await weeklyPlan(state, '2026-12-21', '2026-12-20')).result.status, 'locked');
  const opened = { ...state, ...snapshot({ 'slab-unlocked-months': '2' }) };
  const ready = await weeklyPlan(opened, '2026-12-21', '2026-12-20');
  assert.equal(ready.result.days[0].month, 2);
  for (const plan of [
    { ...gym, m2w1d2: [exercise('Personalizado', [set('50')])] },
    { ...gym, m2w1d2: [{ nombre: 'Manual', hecho: true }] },
    { ...gym, m2w1d2_session: { sueno: '7' } },
  ]) {
    const result = await weeklyPlan({ ...opened, ...snapshot({ [planKey]: plan }) }, '2026-12-21', '2026-12-20', { refresh: true });
    assert.deepEqual(result.changes, {});
  }
});

test('refreshes an early copy with new records only while the week is unchanged and unapproved', async () => {
  const { approveWeeklyPlan, weeklyPlan } = await load();
  const week = '2026-12-21';
  const source = { m1w2d1: [exercise('Sentadilla', [set('100')])] };
  const before = snapshot({ 'slab-start-date': '2026-12-07', [planKey]: source });
  const proposal = await weeklyPlan(before, week, '2026-12-14');
  const seeded = update(before, proposal.changes);
  const gym = JSON.parse(seeded[planKey].value);
  gym.m1w2d1 = [exercise('Sentadilla', [completed('100', '10')])];
  const recorded = update(seeded, { [planKey]: gym });
  const refreshed = await weeklyPlan(recorded, week, week, { refresh: true });
  assert.equal(JSON.parse(refreshed.changes[planKey]).m1w3d1[0].series[0].targetPeso, '105');
  const approved = update(recorded, approveWeeklyPlan(week, await weeklyPlan(recorded, week, week)));
  assert.deepEqual((await weeklyPlan(approved, week, week, { refresh: true })).changes, {});
  gym.m1w3d1[0].series[0].targetPeso = '95';
  const edited = update(approved, { [planKey]: gym });
  const changed = await weeklyPlan(edited, week, week, { refresh: true });
  assert.equal(changed.result.approved, false);
  assert.deepEqual(changed.changes, {});
});

test('coach can approve or edit a week, and a client cannot set approvals', async () => {
  const { chileWeek, weeklySnapshots, writeWeeklyPlan, weeklyPlan } = await load();
  const context = await setup();
  const { call, coachCookie, sqlite } = context;
  const email = 'semana@onboarding.test';
  const invited = await invite(context, { email, username: 'Atleta' });
  assert.equal(invited.status, 201);
  const { cookie: athleteCookie } = await call('invite/accept', {
    method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-semanal' },
  });
  assert.ok(athleteCookie);
  const user = sqlite.prepare('SELECT id FROM pilot_users WHERE email = ?').get(email);
  const clientId = user.id;
  const { today, week } = chileWeek(Date.now(), 'next');
  const start = new Date(Date.parse(week + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10);
  const insert = sqlite.prepare('INSERT INTO pilot_state (user_id,key,value,version) VALUES (?,?,?,1) ON CONFLICT (user_id,key) DO UPDATE SET value=excluded.value,version=pilot_state.version+1');
  const original = { m1w1d1: [exercise('Sentadilla', [completed('100', '10')])] };
  insert.run(clientId, 'slab-start-date', start);
  insert.run(clientId, planKey, JSON.stringify(original));
  const read = () => call('coach/weekly-plan?clientId=' + clientId, { cookie: coachCookie, account: coach.email });
  const proposed = (await read()).body;
  assert.equal(proposed.status, 'preview');
  assert.equal((await call('coach/weekly-plan?clientId=' + clientId, { cookie: athleteCookie, account: email })).status, 403);
  assert.equal((await call('state', {
    method: 'PUT', cookie: athleteCookie, account: email,
    body: { key: 'slab-weekly-review-' + week, value: '{}', version: 0 },
  })).status, 403);

  const stale = (await weeklySnapshots(context.env.DB, week, clientId)).get(clientId);
  const pending = await weeklyPlan(stale, week, today);
  insert.run(clientId, 'slab-training-days', '[1,2,3,4,5]');
  assert.equal(await writeWeeklyPlan(context.env.DB, clientId, stale, week, pending.changes), false);
  assert.equal(JSON.parse(sqlite.prepare('SELECT value FROM pilot_state WHERE user_id=? AND key=?').get(clientId, planKey).value).m1w2d1, undefined);

  const approve = signature => call('coach/weekly-plan', {
    cookie: coachCookie, account: coach.email, method: 'POST', body: { clientId, action: 'approve', week, signature },
  });
  assert.equal((await approve('stale')).status, 409);
  const approved = await approve(proposed.signature);
  assert.equal(approved.status, 200);
  assert.equal(approved.body.approved, true);
  assert.equal((await read()).body.approved, true);
  const routine = await call('coach/routine?clientId=' + clientId + '&mode=gimnasio&quarter=1&month=1&week=2&day=1', {
    cookie: coachCookie, account: coach.email,
  });
  assert.equal(routine.status, 200);
  const edit = await call('coach/routine', {
    method: 'PUT', cookie: coachCookie, account: coach.email,
    body: {
      clientId, mode: 'gimnasio', quarter: 1, month: 1, week: 2, day: 1, title: 'Cambio',
      version: routine.body.version, exercises: [{ ...routine.body.exercises[0], weight: '75' }],
    },
  });
  assert.equal(edit.status, 200);
  assert.equal((await read()).body.approved, false);
  const athlete = await call('session', { cookie: athleteCookie, account: email });
  assert.equal(athlete.status, 200);
  assert.equal(athlete.body.state['slab-weekly-review-' + week], undefined);
  assert.deepEqual(JSON.parse(athlete.body.state[planKey].value).m1w1d1, original.m1w1d1);
});

test('the schedule uses the Chilean Monday and can run more than once safely', async () => {
  const { chileWeek, runWeeklyRollover } = await load();
  const context = await setup();
  const invited = await invite(context, { email: 'cron@onboarding.test', username: 'Atleta' });
  await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-cron' } });
  const { id } = context.sqlite.prepare("SELECT id FROM pilot_users WHERE email='cron@onboarding.test'").get();
  const add = context.sqlite.prepare('INSERT OR REPLACE INTO pilot_state (user_id,key,value,version) VALUES (?,?,?,1)');
  add.run(id, 'slab-start-date', '2026-12-07');
  add.run(id, planKey, JSON.stringify({ m1w2d1: [exercise('Sentadilla', [set('100')])] }));
  const read = () => context.sqlite.prepare('SELECT value,version FROM pilot_state WHERE user_id=? AND key=?').get(id, planKey);
  const sunday = Date.parse('2026-12-21T02:00:00Z');
  const monday = Date.parse('2026-12-21T03:00:00Z');
  assert.equal(chileWeek(sunday).today, '2026-12-20');
  await runWeeklyRollover(context.env.DB, sunday);
  assert.equal(read().version, 1);
  await runWeeklyRollover(context.env.DB, monday);
  assert.equal(JSON.parse(read().value).m1w3d1[0].nombre, 'Sentadilla');
  await runWeeklyRollover(context.env.DB, monday + 3600000);
  assert.equal(read().version, 2);
  assert.equal(chileWeek(Date.parse('2026-06-15T04:00:00Z')).hour, 0);
});
