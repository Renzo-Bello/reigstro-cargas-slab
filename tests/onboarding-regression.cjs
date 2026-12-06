const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, invite } = require('./support/pilot-api.cjs');

test('a client invited with a name opens the app straight after creating a password', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'ana@onboarding.test', name: '  Ana Pérez ' });
  assert.equal(invited.status, 201);
  assert.equal(invited.body.client.username, 'Ana Pérez');
  assert.equal(invited.body.client.status, 'invited');

  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-1' } });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.user.onboarded, true, 'no name step');
  assert.equal(accepted.body.state['slab-client-name'].value, 'Ana Pérez');
  assert.equal(accepted.body.state['slab-welcome-seen'], undefined, 'the app still shows its welcome');
});

test('a client invited without a name picks one, and the app welcome is still shown', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'beto@onboarding.test' });
  assert.equal(invited.body.client.username, null);
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-2' } });
  assert.equal(accepted.body.user.onboarded, false);
  const named = await context.call('onboarding', {
    method: 'PUT', body: { username: 'Beto' }, cookie: accepted.cookie, account: 'beto@onboarding.test',
  });
  assert.equal(named.status, 200);
  assert.equal(named.body.user.onboarded, true);
  assert.equal(named.body.state['slab-client-name'].value, 'Beto');
  assert.equal(named.body.state['slab-welcome-seen'], undefined);
});

test('an invitation with an invalid name is rejected and creates nothing', async () => {
  const context = await setup();
  const rejected = await invite(context, { email: 'cami@onboarding.test', name: '<b>' });
  assert.equal(rejected.status, 400);
  assert.equal(rejected.body.code, 'invalid_username');
  assert.equal(context.sqlite.prepare("SELECT COUNT(*) AS n FROM pilot_users WHERE role = 'client'").get().n, 0);
  const duplicate = [await invite(context, { email: 'cami@onboarding.test' }), await invite(context, { email: 'CAMI@onboarding.test' })];
  assert.deepEqual(duplicate.map(result => [result.status, result.body.code ?? null]), [[201, null], [409, 'email_exists']]);
});

test('the client list can ask for a client summary without the training days', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'dani@onboarding.test', name: 'Dani' });
  const params = new URLSearchParams({ clientId: invited.body.client.id, today: '2026-12-05', summary: '1' });
  const summary = await context.call('coach/client-log?' + params, { cookie: context.coachCookie });
  assert.equal(summary.status, 200);
  assert.deepEqual(Object.keys(summary.body).sort(), ['summary', 'today']);
  assert.equal(summary.body.summary.logged, 0);
  params.delete('summary');
  const full = await context.call('coach/client-log?' + params, { cookie: context.coachCookie });
  assert.ok(Array.isArray(full.body.sessions));
});
