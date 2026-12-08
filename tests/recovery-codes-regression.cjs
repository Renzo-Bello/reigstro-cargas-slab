const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const codePattern = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;

function createCodes(context, currentPassword = coach.password, cookie = context.coachCookie) {
  return context.call('coach/recovery-codes', { method: 'POST', body: { currentPassword }, cookie, account: coach.email });
}

function recover(context, code, password = 'una-clave-nueva-del-coach') {
  return context.call('password/recover', { method: 'POST', body: { email: coach.email, code, password } });
}

test('the coach creates recovery codes with the current password and sees how many are left', async () => {
  const context = await setup();
  const empty = await context.call('coach/recovery-codes', { cookie: context.coachCookie });
  assert.equal(empty.status, 200);
  assert.deepEqual([empty.body.total, empty.body.remaining], [0, 0]);

  const wrong = await createCodes(context, 'no-es-la-clave');
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, 'invalid_current_password');

  const created = await createCodes(context);
  assert.equal(created.status, 200);
  assert.equal(created.body.codes.length, 8);
  assert.equal(new Set(created.body.codes).size, 8);
  for (const code of created.body.codes) assert.match(code, codePattern);
  assert.deepEqual([created.body.total, created.body.remaining], [8, 8]);

  const stored = context.sqlite.prepare('SELECT code_hash FROM pilot_recovery_codes').all();
  assert.equal(stored.length, 8);
  const plain = created.body.codes.map(code => code.replace(/-/g, '').toLowerCase());
  assert.ok(stored.every(row => !plain.includes(row.code_hash)), 'only hashes are stored');
});

test('a recovery code sets a new password once, closes the open sessions and is used up', async () => {
  const context = await setup();
  const { body: { codes } } = await createCodes(context);
  // Mayúsculas, espacios o guiones no importan al escribirlo.
  const typed = ' ' + codes[0].toLowerCase().replace(/-/g, ' ') + ' ';
  const recovered = await recover(context, typed);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.remaining, 7);

  const oldSession = await context.call('session', { cookie: context.coachCookie });
  assert.equal(oldSession.status, 401, 'the old session is closed');
  const oldPassword = await context.call('login', { method: 'POST', body: coach });
  assert.equal(oldPassword.status, 401);
  const newPassword = await context.call('login', { method: 'POST', body: { email: coach.email, password: 'una-clave-nueva-del-coach' } });
  assert.equal(newPassword.status, 200);
  assert.equal(newPassword.body.user.role, 'coach');

  const again = await recover(context, codes[0], 'otra-clave-nueva-del-coach');
  assert.equal(again.status, 401);
  assert.equal(again.body.code, 'invalid_recovery_code');

  const status = await context.call('coach/recovery-codes', { cookie: newPassword.cookie });
  assert.deepEqual([status.body.total, status.body.remaining], [8, 7]);
});

test('new codes replace the old ones', async () => {
  const context = await setup();
  const first = await createCodes(context);
  const second = await createCodes(context);
  assert.equal(second.status, 200);
  assert.equal(context.sqlite.prepare('SELECT count(*) AS n FROM pilot_recovery_codes').get().n, 8);
  assert.equal((await recover(context, first.body.codes[0])).status, 401);
  assert.equal((await recover(context, second.body.codes[0])).status, 200);
});

test('an emergency code works only once before its expiration', async () => {
  const context = await setup();
  const code = 'N2F3-4567-89AB';
  const normalized = code.replaceAll('-', '').toLowerCase();
  const hash = createHash('sha256').update(`recovery-code:coach:${normalized}`).digest('hex');
  context.sqlite.prepare(`
    INSERT INTO pilot_recovery_codes (user_id, code_hash, created_at, expires_at)
    VALUES ('coach', ?, unixepoch() - 60, unixepoch())
  `).run(hash);

  const expired = await recover(context, code);
  assert.equal(expired.status, 401);
  assert.equal(expired.body.code, 'invalid_recovery_code');
  assert.equal((await context.call('coach/recovery-codes', { cookie: context.coachCookie })).body.remaining, 0);

  context.sqlite.prepare('UPDATE pilot_recovery_codes SET expires_at = unixepoch() + 60 WHERE code_hash = ?').run(hash);
  assert.equal((await context.call('coach/recovery-codes', { cookie: context.coachCookie })).body.remaining, 1);
  assert.equal((await recover(context, code)).status, 200);
  assert.equal((await recover(context, code)).status, 401);
});

test('a short new password is refused without spending the code', async () => {
  const context = await setup();
  const { body: { codes } } = await createCodes(context);
  const short = await recover(context, codes[1], 'corta');
  assert.equal(short.status, 400);
  assert.equal(short.body.code, 'invalid_password');
  assert.equal((await recover(context, codes[1])).status, 200);
});

test('clients cannot use or create coach recovery codes', async () => {
  const context = await setup();
  const { body: { codes } } = await createCodes(context);
  const invited = await invite(context, { email: 'ana@recovery.test', name: 'Ana' });
  const client = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-ana' } });
  assert.equal(client.status, 200);

  const asClient = await context.call('password/recover', {
    method: 'POST', body: { email: 'ana@recovery.test', code: codes[0], password: 'una-clave-nueva-de-ana' },
  });
  assert.equal(asClient.status, 401);
  const create = await context.call('coach/recovery-codes', {
    method: 'POST', body: { currentPassword: 'una-clave-larga-ana' }, cookie: client.cookie, account: 'ana@recovery.test',
  });
  assert.equal(create.status, 403);
  assert.equal((await recover(context, codes[0])).status, 200, 'the code still works for the coach');
});

test('guessing codes is cut off after too many attempts', async () => {
  const context = await setup();
  const { body: { codes } } = await createCodes(context);
  for (let attempt = 0; attempt < 20; attempt++) {
    assert.equal((await recover(context, 'AAAA-AAAA-AAAA')).status, 401);
  }
  const limited = await recover(context, codes[0]);
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'login_limited');
  context.sqlite.prepare('UPDATE pilot_login_limits SET window_end = 0').run();
  assert.equal((await recover(context, codes[0])).status, 200);
});
