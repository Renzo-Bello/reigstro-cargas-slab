const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { generateKeyPairSync, randomBytes } = require('node:crypto');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const load = file => import(pathToFileURL(path.join(root, file)).href);
require('../assets/videollamada.js');
const { SLABCall, SLABSteps } = globalThis;
const zone = 'America/Santiago';
const at = text => Date.parse(text);

test('the countdown follows the coach date, repeats and keeps the hour across a clock change', () => {
  const call = { incluye: true, fecha: '2026-12-28T19:00', tz: zone, repite: 0 };
  const start = at('2026-12-28T22:00:00Z');
  assert.equal(SLABCall.next(call, at('2026-12-24T12:00:00Z')), start);
  const left = now => SLABCall.countdown(start, at(now), zone);
  assert.equal(left('2026-12-24T12:00:00Z'), 'Faltan 4 días');
  // 23:30 del día antes en Chile: por calendario ya es mañana, aunque en UTC sea el mismo día.
  assert.equal(left('2026-12-28T02:30:00Z'), 'Es mañana');
  assert.equal(left('2026-12-28T18:40:00Z'), 'Faltan 3 h 20 min');
  assert.equal(left('2026-12-28T21:00:00Z'), 'Falta 1 h');
  assert.equal(left('2026-12-28T21:59:30Z'), 'Falta 1 min');
  assert.equal(left('2026-12-28T22:10:00Z'), 'Es ahora');
  assert.equal(SLABCall.next(call, at('2026-12-28T22:10:00Z')), start, 'still on while it lasts');
  assert.equal(SLABCall.next(call, at('2026-12-28T23:00:00Z')), null, 'a past call that does not repeat has no date');

  // Chile pasa de UTC-3 a UTC-4 el 4 de abril de 2027: la llamada sigue a las 19:00.
  const weekly = { ...call, fecha: '2027-03-29T19:00', repite: 7 };
  const after = SLABCall.next(weekly, at('2027-03-30T12:00:00Z'));
  assert.equal(after, at('2027-04-05T23:00:00Z'));
  assert.equal(SLABCall.clock(after, zone), '19:00');
  assert.equal(SLABCall.next({ ...call, repite: 28 }, at('2027-03-01T12:00:00Z')), at('2027-03-22T22:00:00Z'));
});

test('every plan includes the call until the coach removes it, and bad data never breaks the app', () => {
  assert.deepEqual(SLABCall.read(undefined), { incluye: true, fecha: '', tz: zone, repite: 0 });
  assert.deepEqual(SLABCall.read('{roto'), { incluye: true, fecha: '', tz: zone, repite: 0 });
  assert.equal(SLABCall.read({ incluye: false }).incluye, false);
  assert.equal(SLABCall.next({ incluye: false, fecha: '2026-12-28T19:00' }, 0), null);
  assert.equal(SLABCall.read({ fecha: '2026-02-31T10:00' }).fecha, '');
  assert.deepEqual(SLABSteps.days('{"dias":["2026-12-02","2026-12-01","2026-12-02","x",3]}'), ['2026-12-01', '2026-12-02']);
  assert.deepEqual(SLABSteps.days(null), []);
});

const coachOf = context => (pathname, method = 'GET', body) =>
  context.call(pathname, { method, body, cookie: context.coachCookie, account: coach.email });

async function client(context, email, name, extra = {}) {
  const { body } = await invite(context, { email, name, template: 'none', ...extra });
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: body.token, password: 'una frase para probar' } });
  assert.ok([200, 201].includes(accepted.response?.status ?? accepted.status), JSON.stringify(accepted.body));
  const id = context.sqlite.prepare('SELECT id FROM pilot_users WHERE email = ?').get(email).id;
  const cookie = accepted.cookie;
  return { id, email, call: (pathname, method = 'GET', body) => context.call(pathname, { method, body, cookie, account: method === 'GET' ? undefined : email }) };
}

test('the coach sets the call; the client sees it but cannot change it', async () => {
  const context = await setup();
  const asCoach = coachOf(context);
  const ana = await client(context, 'ana@calls.test', 'Ana');
  const leo = await client(context, 'leo@calls.test', 'Leo', { call: false });
  const list = Object.fromEntries((await asCoach('coach/clients')).body.clients.map(item => [item.id, item.call]));
  assert.equal(list[ana.id].incluye, true, 'nothing saved means it is included');
  assert.equal(list[leo.id].incluye, false);

  const value = { clientId: ana.id, included: true, date: '2026-12-28T19:00', tz: zone, every: 14 };
  const saved = await asCoach('coach/call', 'PUT', value);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.client.call, { incluye: true, fecha: '2026-12-28T19:00', tz: zone, repite: 14 });
  for (const bad of [{ included: 'si' }, { date: 'mañana' }, { date: '2026-02-31T10:00' }, { tz: 'Luna/Mar' }, { every: 3 }]) {
    assert.equal((await asCoach('coach/call', 'PUT', { ...value, ...bad })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await asCoach('coach/call', 'PUT', { ...value, clientId: 'nadie' })).status, 404);

  const seen = (await ana.call('session')).body.state['slab-videollamada'];
  assert.equal(JSON.parse(seen.value).fecha, '2026-12-28T19:00');
  assert.equal((await ana.call('state', 'PUT', { key: 'slab-videollamada', value: '{}', version: seen.version })).status, 403);
  assert.equal((await ana.call('coach/call', 'PUT', value)).status, 403);
});

test('the phone gets the steps once a day unless they are done, and the call the day before and shortly before', async () => {
  const context = await setup();
  const asCoach = coachOf(context);
  const { sendReminders } = await load('pilot/api.mjs');
  const ana = await client(context, 'ana@steps.test', 'Ana');
  const keys = () => ({
    p256dh: Buffer.from(generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'der' }).subarray(-65)).toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  });
  const put = (key, value, version = 0) => ana.call('state', 'PUT', { key, value: JSON.stringify(value), version });
  assert.equal((await put('slab-reminders', { on: true, hour: 9, tz: zone })).status, 200);
  assert.equal((await ana.call('push', 'PUT', { subscription: { endpoint: 'https://web.push.apple.com/ana', keys: keys() } })).status, 200);
  assert.equal((await asCoach('coach/call', 'PUT', { clientId: ana.id, included: true, date: '2026-12-28T18:30', tz: zone, every: 0 })).status, 200);

  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 201 });
  const sent = async time => (await sendReminders(context.env, new Date(time))).sent;
  try {
    assert.equal(await sent('2026-12-26T12:00:00Z'), 0, 'two days before, no plan: nothing in the morning');
    assert.equal(await sent('2026-12-26T21:00:00Z'), 1, 'steps at 18:00, even without a routine');
    assert.equal(await sent('2026-12-26T22:00:00Z'), 0, 'only once');
    assert.equal(await sent('2026-12-27T12:00:00Z'), 1, 'the call, the day before at 9:00');
    assert.equal(await sent('2026-12-27T13:00:00Z'), 0);
    assert.equal((await put('slab-pasos', { dias: ['2026-12-27'] })).status, 200);
    assert.equal(await sent('2026-12-27T21:00:00Z'), 0, 'steps already done');
    assert.equal(await sent('2026-12-28T19:00:00Z'), 0, 'two and a half hours left');
    assert.equal(await sent('2026-12-28T20:00:00Z'), 1, 'an hour and a half left');
    assert.equal(await sent('2026-12-28T21:00:00Z'), 1, 'half an hour left: only the steps');
    assert.equal((await put('slab-reminders', { on: false, hour: 9, tz: zone }, 1)).status, 200);
    assert.equal(await sent('2026-12-29T21:00:00Z'), 0, 'reminders off');
  } finally {
    globalThis.fetch = original;
  }
});

test('the steps notice moves to noon for whoever chose an afternoon reminder', async () => {
  const { stepsHour, stepsMessage } = await load('pilot/reminders.mjs');
  assert.equal(stepsHour({ hour: 9 }), 18);
  assert.equal(stepsHour({ hour: 18 }), 12);
  assert.match(stepsMessage({ state: {}, today: '2026-12-24' }).title, /10\.000 pasos/);
});

test('the app loads the rules first, starts the cards and works offline', () => {
  const html = read('index.html');
  assert.ok(html.indexOf('assets/videollamada.js') < html.indexOf('assets/recordatorios.js'));
  assert.match(html, /SLABToday\.init\(/);
  assert.match(html, /id="homeToday"/);
  const worker = read('sw.js');
  for (const file of ['videollamada.js', 'recordatorios.js', 'recordatorios.css']) {
    const version = new RegExp('assets/' + file.replace('.', '\\.') + '\\?v=([\\w-]+)');
    assert.equal(html.match(version)[1], worker.match(version)[1], file);
  }
});
