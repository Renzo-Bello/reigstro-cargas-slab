const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const SESSION = 'slab_pilot_session';
const OTHERS = 'slab_pilot_others';

async function client(context, email, name = 'Ana') {
  const invited = await invite(context, { email, name });
  const accepted = await context.call('invite/accept', {
    method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-' + name.toLowerCase() },
  });
  assert.equal(accepted.status, 200);
  return { id: invited.body.client.id, email, password: 'una-clave-larga-' + name.toLowerCase(), cookie: accepted.cookie };
}

const both = response => [response.cookies[SESSION], response.cookies[OTHERS]].filter(Boolean).join('; ');
const events = (context, kind) => context.sqlite.prepare('SELECT * FROM pilot_events WHERE kind = ?').all(kind);

test('the coach gives a client an alias that only the coach sees', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@panel.test', 'Ana');
  const put = body => context.call('coach/client-alias', { method: 'PUT', body, cookie: context.coachCookie, account: coach.email });

  const saved = await put({ clientId: ana.id, alias: '  Ana   Pérez ' });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.client.alias, 'Ana Pérez');
  assert.equal(saved.body.client.username, 'Ana', 'the name the client chose stays');

  const list = await context.call('coach/clients', { cookie: context.coachCookie });
  assert.equal(list.body.clients.find(item => item.id === ana.id).alias, 'Ana Pérez');
  const news = await context.call('coach/events', { cookie: context.coachCookie });
  assert.equal(news.body.events.find(event => event.kind === 'joined').name, 'Ana Pérez');
  const own = await context.call('session', { cookie: ana.cookie });
  assert.equal(own.body.user.username, 'Ana');

  assert.equal((await put({ clientId: ana.id, alias: 'Ana (lunes) / 7am' })).body.client.alias, 'Ana (lunes) / 7am');
  assert.equal((await put({ clientId: ana.id, alias: 'x' })).body.code, 'invalid_alias');
  assert.equal((await put({ clientId: ana.id, alias: 'Ana <b>' })).body.code, 'invalid_alias');
  assert.equal((await put({ clientId: 'no-existe', alias: 'Otra' })).status, 404);
  const cleared = await put({ clientId: ana.id, alias: '' });
  assert.equal(cleared.body.client.alias, null);
  const asClient = await context.call('coach/client-alias', {
    method: 'PUT', body: { clientId: ana.id, alias: 'Yo' }, cookie: ana.cookie, account: ana.email,
  });
  assert.equal(asClient.status, 403);
});

test('the registro view gives the coach the client data as the client sees it', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@view.test', 'Ana');
  const plan = { m1w1d1: { titulo: 'Empuje', ejercicios: [] }, m2w1d1: { titulo: 'Bloqueado', ejercicios: [] } };
  context.sqlite.prepare(`INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, 'slab-registro-plan', ?, 1)`)
    .run(ana.id, JSON.stringify(plan));

  const view = await context.call('coach/client-state?clientId=' + ana.id, { cookie: context.coachCookie });
  assert.equal(view.status, 200);
  assert.equal(view.body.client.email, 'ana@view.test');
  assert.equal(view.body.client.role, 'client');
  const visible = JSON.parse(view.body.state['slab-registro-plan'].value);
  assert.deepEqual(Object.keys(visible), ['m1w1d1'], 'months the client cannot see stay hidden');
  assert.equal(view.body.state['slab-client-name'].value, 'Ana');

  assert.equal((await context.call('coach/client-state?clientId=nadie', { cookie: context.coachCookie })).status, 404);
  assert.equal((await context.call('coach/client-state?clientId=' + ana.id, { cookie: ana.cookie })).status, 403);
});

test('a second account stays open and the coach switches between them without a password', async () => {
  const context = await setup();
  const ana = await client(context, 'prueba@switch.test', 'Prueba');

  // El entrenador añade la cuenta de prueba: su sesión queda guardada.
  const added = await context.call('login', {
    method: 'POST', body: { email: ana.email, password: ana.password, add: true }, cookie: context.coachCookie,
  });
  assert.equal(added.status, 200);
  assert.equal(added.body.user.email, ana.email);
  assert.ok(added.cookies[OTHERS], 'the coach session is kept');
  const asTest = both(added);

  const listed = await context.call('accounts', { cookie: asTest });
  assert.equal(listed.body.current.email, ana.email);
  assert.deepEqual(listed.body.others.map(account => [account.email, account.role]), [[coach.email, 'coach']]);
  assert.equal((await context.call('session', { cookie: context.coachCookie })).status, 200, 'still signed in as coach');

  const back = await context.call('accounts', { method: 'POST', body: { email: coach.email }, cookie: asTest, account: ana.email });
  assert.equal(back.status, 200);
  const asCoach = both(back);
  assert.equal((await context.call('session', { cookie: asCoach })).body.user.role, 'coach');
  const fromCoach = await context.call('accounts', { cookie: asCoach });
  assert.deepEqual(fromCoach.body.others.map(account => account.email), [ana.email]);

  const unknown = await context.call('accounts', { method: 'POST', body: { email: 'otra@switch.test' }, cookie: asCoach, account: coach.email });
  assert.equal(unknown.status, 404);

  // Cerrar la sesión de entrenador deja abierta la de prueba.
  const out = await context.call('logout', { method: 'POST', cookie: asCoach, account: coach.email });
  assert.equal(out.body.switchedTo.email, ana.email);
  assert.equal((await context.call('session', { cookie: out.cookies[SESSION] })).body.user.email, ana.email);
});

test('a normal sign-in still replaces the previous session', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@replace.test', 'Ana');
  const login = await context.call('login', { method: 'POST', body: { email: ana.email, password: ana.password }, cookie: context.coachCookie });
  assert.equal(login.status, 200);
  assert.equal(login.cookies[OTHERS], undefined);
  assert.equal((await context.call('session', { cookie: context.coachCookie })).status, 401);
});

test('opening the app tells the coach once a day, but not when the coach is using a test account', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@open.test', 'Ana');
  assert.equal((await context.call('session', { cookie: ana.cookie })).status, 200);
  await context.call('session', { cookie: ana.cookie });
  await context.call('session?check=1&opened=1', { cookie: ana.cookie });
  assert.equal(events(context, 'app_opened').length, 1);
  const news = await context.call('coach/events', { cookie: context.coachCookie });
  assert.equal(news.body.events[0].kind, 'app_opened');

  context.sqlite.prepare('DELETE FROM pilot_events').run();
  await context.call('session?check=1', { cookie: ana.cookie });
  assert.equal(events(context, 'app_opened').length, 0, 'the periodic check is not an app open');

  const test = await client(context, 'prueba@open.test', 'Prueba');
  const added = await context.call('login', {
    method: 'POST', body: { email: test.email, password: test.password, add: true }, cookie: context.coachCookie,
  });
  await context.call('session', { cookie: both(added) });
  assert.equal(events(context, 'app_opened').length, 0);
});

test('links opened with the coach signed in keep the coach account open, and one open account can be closed alone', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@separar.test', 'Ana');

  // Enlace de recuperación abierto en el teléfono del entrenador: guarda la contraseña y entra a la cuenta del cliente.
  const link = await context.call('coach/password-link', { method: 'POST', body: { clientId: ana.id }, cookie: context.coachCookie, account: coach.email });
  assert.equal(link.status, 200);
  const reset = await context.call('password/reset', {
    method: 'POST', body: { token: link.body.token, password: 'otra-clave-larga-ana' }, cookie: context.coachCookie,
  });
  assert.equal(reset.status, 200);
  assert.equal(reset.body.user.email, ana.email, 'signed in with the new password');
  assert.ok(reset.cookies[OTHERS], 'the coach account stays open');
  assert.equal((await context.call('session', { cookie: context.coachCookie })).body.user.role, 'coach');
  const asAna = both(reset);
  assert.deepEqual((await context.call('accounts', { cookie: asAna })).body.others.map(account => account.email), [coach.email]);
  assert.equal((await context.call('session', { cookie: ana.cookie })).status, 401, 'old client sessions close');

  // Invitación aceptada con el entrenador dentro: también lo conserva.
  const invited = await invite(context, { email: 'beto@separar.test', name: 'Beto' });
  const accepted = await context.call('invite/accept', {
    method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-beto' }, cookie: context.coachCookie,
  });
  assert.equal(accepted.status, 200);
  assert.ok(accepted.cookies[OTHERS]);
  assert.equal((await context.call('session', { cookie: context.coachCookie })).status, 200);

  // Desde la cuenta de Ana se cierra solo la del entrenador.
  const closed = await context.call('accounts', { method: 'DELETE', body: { email: coach.email }, cookie: asAna, account: ana.email });
  assert.equal(closed.status, 200);
  assert.deepEqual(closed.body.others, []);
  assert.equal((await context.call('session', { cookie: context.coachCookie })).status, 401, 'coach session closed');
  assert.equal((await context.call('session', { cookie: reset.cookies[SESSION] })).body.user.email, ana.email, 'Ana stays signed in');
});

test('the client list gets the summary of every active client in one request', async () => {
  const context = await setup();
  const ana = await client(context, 'ana@activity.test', 'Ana');
  const leo = await client(context, 'leo@activity.test', 'Leo');
  const pending = await invite(context, { email: 'eva@activity.test', name: 'Eva' });
  const state = (id, key, value) => context.sqlite.prepare(
    `INSERT INTO pilot_state (user_id, key, value, version) VALUES (?, ?, ?, 1)
     ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`).run(id, key, value);
  // Ana empezó el lunes 30 de noviembre y entrenó el Día 1 de la semana 2 (lunes 7).
  state(ana.id, 'slab-start-date', '2026-11-30');
  state(ana.id, 'slab-training-days', JSON.stringify([1, 3, 5, null, null]));
  state(ana.id, 'slab-registro-plan', JSON.stringify({
    m1w2d1: [{ nombre: 'Sentadilla', hecho: true, series: [{ peso: '80', reps: '5', done: true }] }],
    m1w2d2: [{ nombre: 'Remo', assigned: true, hecho: false, series: [{ assigned: true, targetReps: '8' }] }],
  }));
  const suspended = await context.call('coach/access', {
    method: 'POST', body: { clientId: leo.id, active: false }, cookie: context.coachCookie, account: 'coach@onboarding.test',
  });
  assert.equal(suspended.status, 200);

  const result = await context.call('coach/activity?today=2026-12-11', { cookie: context.coachCookie });
  assert.equal(result.status, 200);
  assert.equal(result.body.today, '2026-12-11');
  // Solo los clientes activos: ni el suspendido ni la invitación pendiente.
  assert.deepEqual(Object.keys(result.body.activity), [ana.id]);
  const single = await context.call('coach/client-log?' + new URLSearchParams({ clientId: ana.id, today: '2026-12-11', summary: '1' }),
    { cookie: context.coachCookie });
  assert.deepEqual(result.body.activity[ana.id], single.body.summary);
  assert.deepEqual(result.body.activity[ana.id], {
    lastDate: '2026-12-07', logged: 1, week: { done: 1, planned: 2 }, due: { done: 1, partial: 0, planned: 2 },
    assignedUntil: 2, lockedReady: false, currentWeek: 2, missedStreak: 1, checkin: null, nextDay: 2,
  });
  assert.ok(pending.body.client.id);

  const asClient = await context.call('coach/activity', { cookie: ana.cookie });
  assert.equal(asClient.status, 403);
});
