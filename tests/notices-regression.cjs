const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const { subtle } = globalThis.crypto;
const encoder = new TextEncoder();
const fromBase64url = text => Uint8Array.from(Buffer.from(text, 'base64url'));
const toBase64url = bytes => Buffer.from(bytes).toString('base64url');
const pushHost = 'https://fcm.googleapis.com/fcm/send/';

// Un teléfono de prueba: sus claves y lo que haría el navegador al recibir un aviso (RFC 8291).
async function phone(name) {
  const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicKey = new Uint8Array(await subtle.exportKey('raw', pair.publicKey));
  const auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const hkdf = async (salt, secret, info, length) => new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info }, await subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']), length * 8));
  return {
    subscription: { endpoint: pushHost + name, keys: { p256dh: toBase64url(publicKey), auth: toBase64url(auth) } },
    async read(body) {
      const salt = body.slice(0, 16);
      const keyLength = body[20];
      const serverKey = body.slice(21, 21 + keyLength);
      const remote = await subtle.importKey('raw', serverKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: remote }, pair.privateKey, 256));
      const info = new Uint8Array([...encoder.encode('WebPush: info\0'), ...publicKey, ...serverKey]);
      const secret = await hkdf(auth, shared, info, 32);
      const key = await subtle.importKey('raw', await hkdf(salt, secret, encoder.encode('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['decrypt']);
      const nonce = await hkdf(salt, secret, encoder.encode('Content-Encoding: nonce\0'), 12);
      const plain = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, body.slice(21 + keyLength)));
      assert.equal(plain.at(-1), 2, 'last record delimiter');
      return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
    },
  };
}

// Captura los envíos al servicio de avisos y comprueba la firma VAPID de cada uno.
function pushService(statusFor = () => 201) {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (endpoint, init) => {
    sent.push({ endpoint, headers: init.headers, body: new Uint8Array(init.body) });
    return new Response(null, { status: statusFor(endpoint) });
  };
  return { sent, restore: () => { globalThis.fetch = original; } };
}

async function checkVapid(headers, endpoint, publicKey) {
  const [, token, key] = /^vapid t=([^,]+), k=(.+)$/.exec(headers.Authorization);
  assert.equal(key, publicKey);
  const [header, claims, signature] = token.split('.');
  const verifier = await subtle.importKey('raw', fromBase64url(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  assert.ok(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, fromBase64url(signature), encoder.encode(header + '.' + claims)));
  const payload = JSON.parse(Buffer.from(claims, 'base64url'));
  assert.equal(payload.aud, new URL(endpoint).origin);
  assert.match(payload.sub, /^https:\/\//);
  assert.equal(headers['Content-Encoding'], 'aes128gcm');
}

function background() {
  const tasks = [];
  return { ctx: { waitUntil: task => tasks.push(task) }, settle: () => Promise.all(tasks.splice(0)) };
}

const coachCall = (context, path, method, body) =>
  context.call(path, { method, body, cookie: context.coachCookie, account: method === 'GET' ? undefined : coach.email });

test('the coach phone gets an encrypted, signed notice when a client activates the account', async () => {
  const context = await setup();
  const device = await phone('coach-phone');
  const { body: { publicKey } } = await coachCall(context, 'coach/push', 'GET');
  assert.equal(fromBase64url(publicKey).length, 65);
  assert.equal((await coachCall(context, 'coach/push', 'GET')).body.publicKey, publicKey, 'the key is created once');
  assert.equal((await coachCall(context, 'coach/push', 'PUT', { subscription: device.subscription })).status, 200);

  const invited = await invite(context, { email: 'lu@notices.test', name: 'Lu' });
  const service = pushService();
  const work = background();
  try {
    const accepted = await context.call('invite/accept', {
      method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-3' }, ctx: work.ctx,
    });
    assert.equal(accepted.status, 200);
    await work.settle();
  } finally {
    service.restore();
  }
  assert.equal(service.sent.length, 1);
  await checkVapid(service.sent[0].headers, service.sent[0].endpoint, publicKey);
  const notice = await device.read(service.sent[0].body);
  assert.deepEqual([notice.title, notice.client], ['Lu activó su cuenta', invited.body.client.id]);

  const feed = await coachCall(context, 'coach/events', 'GET');
  assert.deepEqual(feed.body.events.map(event => [event.kind, event.name]), [['joined', 'Lu']]);
  assert.equal(feed.body.seen, 0);
  await coachCall(context, 'coach/events', 'PUT', { seen: feed.body.events[0].id });
  await coachCall(context, 'coach/events', 'PUT', { seen: 0 });
  assert.equal((await coachCall(context, 'coach/events', 'GET')).body.seen, feed.body.events[0].id, 'seen never goes back');
});

test('starting and finishing a training day each send one notice, and a restored backup sends none', async () => {
  const context = await setup();
  const invited = await invite(context, { email: 'mo@notices.test', name: 'Mo' });
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-4' } });
  const clientId = invited.body.client.id;
  const assign = await coachCall(context, 'coach/routine', 'PUT', {
    clientId, mode: 'gimnasio', quarter: '1', month: '1', week: '1', day: '1', version: 0, title: 'Torso',
    exercises: [{ name: 'Remo', sets: 2, reps: '10', weight: '50', rpe: '2', effort: 'rir' }],
  });
  assert.equal(assign.status, 200);
  const device = await phone('coach-tablet');
  await coachCall(context, 'coach/push', 'PUT', { subscription: device.subscription });

  let version = 1;
  const plan = JSON.parse(context.sqlite.prepare("SELECT value FROM pilot_state WHERE user_id = ? AND key = 'slab-registro-plan'").get(clientId).value);
  const save = async () => {
    const service = pushService();
    const work = background();
    try {
      const saved = await context.call('state', {
        method: 'PUT', cookie: accepted.cookie, account: 'mo@notices.test', ctx: work.ctx,
        body: { key: 'slab-registro-plan', value: JSON.stringify(plan), version },
      });
      assert.equal(saved.status, 200);
      version = saved.body.version;
      await work.settle();
    } finally {
      service.restore();
    }
    return Promise.all(service.sent.map(item => device.read(item.body)));
  };

  // La app guarda varias veces mientras entrena; solo la primera serie avisa.
  Object.assign(plan.m1w1d1[0].series[0], { peso: '50', reps: '10', rpeReal: '2', done: true });
  assert.deepEqual((await save()).map(notice => [notice.title, notice.body]), [['Mo empezó a entrenar', 'Mes 1 · Semana 1 · Día 1 · Torso']]);
  plan.m1w1d1[0].series[0].reps = '11';
  assert.deepEqual(await save(), []);
  Object.assign(plan.m1w1d1[0].series[1], { peso: '50', reps: '10', rpeReal: '1', done: true });
  plan.m1w1d1[0].hecho = true;
  assert.deepEqual((await save()).map(notice => [notice.title, notice.body]),
    [['Mo terminó su entrenamiento', 'Mes 1 · Semana 1 · Día 1 · Torso · 1 de 1 ejercicios']]);
  plan.m1w1d1[0].hecho = false;
  await save();
  plan.m1w1d1[0].hecho = true;
  assert.deepEqual(await save(), [], 'the same day never notifies twice');

  // Un respaldo con varios días registrados de golpe no es un entrenamiento de ahora.
  for (const day of ['m1w2d1', 'm1w2d2', 'm1w3d1']) plan[day] = [{ nombre: 'Remo', hecho: true, series: [{ peso: '50', reps: '10', done: true }] }];
  assert.deepEqual(await save(), []);
  const kinds = (await coachCall(context, 'coach/events', 'GET')).body.events.map(event => event.kind);
  assert.deepEqual(kinds, ['session_finished', 'session_started', 'joined']);
});

test('only real push services can be registered, and a phone that left is forgotten', async () => {
  const context = await setup();
  const device = await phone('old-phone');
  for (const endpoint of ['https://example.com/push', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x']) {
    const rejected = await coachCall(context, 'coach/push', 'PUT', { subscription: { ...device.subscription, endpoint } });
    assert.deepEqual([rejected.status, rejected.body.code], [400, 'invalid_subscription'], endpoint);
  }
  const badKey = await coachCall(context, 'coach/push', 'PUT', { subscription: { ...device.subscription, keys: { p256dh: 'abc', auth: 'abc' } } });
  assert.equal(badKey.status, 400);
  assert.equal((await coachCall(context, 'coach/push', 'PUT', { subscription: device.subscription })).status, 200);

  const invited = await invite(context, { email: 'ny@notices.test', name: 'Ny' });
  const service = pushService(() => 410);
  const work = background();
  try {
    await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-5' }, ctx: work.ctx });
    await work.settle();
  } finally {
    service.restore();
  }
  assert.equal(service.sent.length, 1);
  assert.equal(context.sqlite.prepare('SELECT COUNT(*) AS n FROM pilot_push_subscriptions').get().n, 0);

  // Un cliente no puede leer ni suscribirse a los avisos del entrenador.
  const client = await context.call('invite/accept', { method: 'POST', body: { token: (await invite(context, { email: 'oz@notices.test' })).body.token, password: 'una-clave-larga-6' } });
  assert.equal((await context.call('coach/events', { cookie: client.cookie })).status, 403);
  assert.equal((await context.call('coach/push', { method: 'PUT', cookie: client.cookie, account: 'oz@notices.test', body: { subscription: device.subscription } })).status, 403);
});
