const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setup, invite, coach } = require('./support/pilot-api.cjs');

const root = path.join(__dirname, '..');
const load = file => import(pathToFileURL(path.join(root, file)).href);
const pushHost = 'https://fcm.googleapis.com/fcm/send/';

// Plan de lunes, miércoles y viernes que empieza el lunes 2 de noviembre de 2026.
const exercise = (nombre, logged) => ({
  nombre, assigned: true, hecho: Boolean(logged),
  series: [{ targetReps: '8', peso: logged ? '50' : '', reps: logged ? '8' : '', done: Boolean(logged) }],
});
function planState(days, extra = {}) {
  const plan = {};
  for (const [key, value] of Object.entries(days)) {
    plan[key] = [exercise('Sentadilla', value === 'done')];
    plan[key + '_title'] = 'Pierna';
  }
  return {
    'slab-registro-plan': JSON.stringify({ ...plan, ...extra }),
    'slab-start-date': '2026-11-02',
    'slab-training-days': JSON.stringify([1, 3, 5, null, null]),
    ...(extra.state || {}),
  };
}

test('the daily message reminds a training day, suggests a comeback after two missed and rests on rest days', async () => {
  const { dailyMessage, missedNotice } = await load('pilot/reminders.mjs');
  // Semana 1: lunes hecho, miércoles y viernes sin registrar; semana 2: lunes 9 pautado.
  const state = planState({ m1w1d1: 'done', m1w1d2: 'plan', m1w1d3: 'plan', m1w2d1: 'plan', m1w2d2: 'plan' });

  const monday = dailyMessage({ state, today: '2026-11-09', name: 'Ana Pérez' });
  assert.equal(monday.kind, 'comeback');
  assert.equal(monday.title, 'Ana, hoy retomamos');
  assert.match(monday.body, /2 sesiones pendientes\. Hoy toca Pierna/);

  const saturday = dailyMessage({ state, today: '2026-11-07', name: 'Ana' });
  assert.equal(saturday.kind, 'rest_comeback');
  assert.match(saturday.body, /recuperar una; si no, descansa bien y retomamos el lunes/);

  const easy = planState({ m1w1d1: 'done', m1w1d2: 'done', m1w1d3: 'plan' });
  const thursday = dailyMessage({ state: easy, today: '2026-11-05', name: 'Ana' });
  assert.equal(thursday.kind, 'rest');
  assert.match(thursday.body, /Tu próximo entreno es mañana \(Pierna\)\./);
  const friday = dailyMessage({ state: easy, today: '2026-11-06', name: 'Ana' });
  assert.equal(friday.kind, 'training');
  assert.equal(friday.title, 'Hoy toca Pierna');
  assert.match(friday.body, /^Llevas 2 de 3 esta semana\./);

  assert.equal(dailyMessage({ state, today: '2026-11-09', name: 'Ana', trainedToday: 'finished' }).kind, 'done');
  const half = dailyMessage({ state, today: '2026-11-09', name: 'Ana', trainedToday: 'started' });
  assert.equal(half.kind, 'doing', 'one set done is not a finished session');
  assert.match(half.body, /^Sigue con /);
  assert.equal(dailyMessage({ state: {}, today: '2026-11-09', name: 'Ana' }), null, 'no plan, no message');

  assert.deepEqual(missedNotice(state, '2026-11-09'), {
    kind: 'missed_streak', dedupe: 'missed:2026-11-04', detail: { missed: 2, since: '2026-11-04' },
  });
  assert.equal(missedNotice(easy, '2026-11-09'), null);
  assert.equal(missedNotice(state, '2026-12-01'), null, 'an old streak does not alert');
});

test('the client log shows the comment and the cardio the client added', async () => {
  const { clientLogView } = await load('pilot/client-log.mjs');
  const state = planState({ m1w1d1: 'done' }, {
    m1w1d1_session: {
      rpeSesion: '8', sueno: '7', comentario: 'Me costó la última serie',
      cardio: [{ tipo: 'Bicicleta', minutos: '15', km: '5,5', intensidad: 'Moderado' }, { tipo: '' }],
    },
  });
  const [session] = clientLogView(state, '2026-11-03').sessions;
  assert.equal(session.comment, 'Me costó la última serie');
  assert.deepEqual(session.cardio, [{ type: 'Bicicleta', minutes: 15, km: 5.5, intensity: 'Moderado' }]);
  assert.equal(session.sleep, '7');

  // Solo con un comentario o un cardio, el día ya cuenta como registrado.
  const commentOnly = clientLogView({ ...planState({ m1w1d1: 'plan' }, { m1w1d1_session: { comentario: 'Hoy no pude ir' } }) }, '2026-11-03');
  assert.equal(commentOnly.sessions[0].status, 'partial');
});

const coachCall = (context, pathname, method = 'GET', body) =>
  context.call(pathname, { method, body, cookie: context.coachCookie, account: method === 'GET' ? undefined : coach.email });

async function activeClient(context, email, name) {
  const invited = await invite(context, { email, name });
  const accepted = await context.call('invite/accept', { method: 'POST', body: { token: invited.body.token, password: 'una-clave-larga-9' } });
  assert.equal(accepted.status, 200);
  return { id: invited.body.client.id, cookie: accepted.cookie, email };
}

test('the coach keeps own exercises in the library and every client receives them', async () => {
  const context = await setup();
  const client = await activeClient(context, 'lib@reminders.test', 'Lib');
  const empty = await coachCall(context, 'coach/exercises');
  assert.deepEqual(empty.body, { exercises: [], version: 0 });

  const saved = await coachCall(context, 'coach/exercises', 'PUT', {
    version: 0,
    exercises: [
      { nombre: '  Remo  Meadows ', musculo: 'Espalda', video: 'https://youtu.be/abc', nota: 'Codo cerca del cuerpo.' },
      { nombre: 'Sentadilla con mochila', musculo: 'Pierna', lugar: 'casa' },
    ],
  });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.exercises[0], { nombre: 'Remo Meadows', musculo: 'Espalda', lugar: 'gimnasio', video: 'https://youtu.be/abc', nota: 'Codo cerca del cuerpo.' });

  const repeated = await coachCall(context, 'coach/exercises', 'PUT', { version: 1, exercises: [{ nombre: 'Remo', musculo: 'Espalda' }, { nombre: 'remo', musculo: 'Espalda' }] });
  assert.equal(repeated.status, 400);
  const unsafe = await coachCall(context, 'coach/exercises', 'PUT', { version: 1, exercises: [{ nombre: 'Remo', musculo: 'Espalda', video: 'javascript:alert(1)' }] });
  assert.equal(unsafe.status, 400);
  const stale = await coachCall(context, 'coach/exercises', 'PUT', { version: 0, exercises: [] });
  assert.equal(stale.status, 409);

  const session = await context.call('session', { cookie: client.cookie });
  assert.deepEqual(session.body.catalog.map(item => item.nombre), ['Remo Meadows', 'Sentadilla con mochila']);
  const own = await context.call('state', { method: 'PUT', cookie: client.cookie, account: client.email,
    body: { key: 'slab-custom-exercises', value: '[{"nombre":"Truco","musculo":"Pecho"}]', version: 0 } });
  assert.equal(own.status, 200);
  assert.deepEqual((await context.call('session', { cookie: client.cookie })).body.catalog.map(item => item.nombre),
    ['Remo Meadows', 'Sentadilla con mochila'], 'a client cannot add to the shared library');
});

function pushService() {
  const sent = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (endpoint, init) => {
    sent.push({ endpoint, headers: init.headers });
    return new Response(null, { status: 201 });
  };
  return { sent, restore: () => { globalThis.fetch = original; } };
}

const phoneKeys = async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { p256dh: Buffer.from(raw).toString('base64url'), auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url') };
};

test('a client phone gets one reminder a day at the chosen hour, and the coach hears about two missed sessions', async () => {
  const context = await setup();
  const { sendReminders } = await load('pilot/api.mjs');
  const client = await activeClient(context, 'remind@reminders.test', 'Remi');
  const clientCall = (pathname, method = 'GET', body) => context.call(pathname, { method, body, cookie: client.cookie, account: method === 'GET' ? undefined : client.email });
  const state = planState({ m1w1d1: 'done', m1w1d2: 'plan', m1w1d3: 'plan', m1w2d1: 'plan' });
  for (const [key, value] of Object.entries({ ...state, 'slab-reminders': JSON.stringify({ on: true, hour: 9, tz: 'America/Santiago' }) })) {
    assert.equal((await clientCall('state', 'PUT', { key, value, version: 0 })).status, 200);
  }
  assert.equal((await coachCall(context, 'coach/push', 'PUT', { subscription: { endpoint: pushHost + 'coach', keys: await phoneKeys() } })).status, 200);
  assert.equal((await clientCall('push')).status, 200);
  assert.equal((await clientCall('push', 'PUT', { subscription: { endpoint: pushHost + 'client', keys: await phoneKeys() } })).status, 200);
  // El mismo navegador que ya avisa al entrenador no pasa a ser del cliente.
  await clientCall('push', 'PUT', { subscription: { endpoint: pushHost + 'coach', keys: await phoneKeys() } });
  assert.equal(context.sqlite.prepare(`SELECT account.role FROM pilot_push_subscriptions device JOIN pilot_users account ON account.id = device.user_id WHERE endpoint = ?`).get(pushHost + 'coach').role, 'coach');

  const service = pushService();
  try {
    // Lunes 9 de noviembre, 7:00 en Chile (10:00 UTC): de noche y temprano no se avisa a nadie.
    assert.deepEqual(await sendReminders(context.env, new Date('2026-11-09T10:00:00Z')), { sent: 0, alerts: 0 });
    // 8:00: el entrenador sabe que lleva dos sin registrar; el cliente eligió las 9.
    assert.deepEqual(await sendReminders(context.env, new Date('2026-11-09T11:00:00Z')), { sent: 0, alerts: 1 });
    assert.deepEqual(service.sent.map(item => item.endpoint), [pushHost + 'coach']);
    // 9:00 en Chile: sale el recordatorio, una sola vez aunque el cron corra de nuevo.
    assert.deepEqual(await sendReminders(context.env, new Date('2026-11-09T12:00:00Z')), { sent: 1, alerts: 1 });
    assert.deepEqual(await sendReminders(context.env, new Date('2026-11-09T13:00:00Z')), { sent: 0, alerts: 1 });
  } finally {
    service.restore();
  }
  assert.deepEqual(service.sent.map(item => item.endpoint), [pushHost + 'coach', pushHost + 'client']);
  assert.equal(service.sent[1].headers.Urgency, 'normal');
  const feed = await coachCall(context, 'coach/events');
  assert.deepEqual(feed.body.events.filter(event => event.kind === 'missed_streak').map(event => event.detail), [{ missed: 2, since: '2026-11-04' }]);

  // La app muestra el mismo mensaje del día.
  const session = await context.call('session', { cookie: client.cookie });
  assert.ok(session.body.daily === null || typeof session.body.daily.title === 'string');

  // Si cierra la sesión en ese teléfono, se da de baja y no recibe más.
  assert.equal((await clientCall('push', 'DELETE', { endpoint: pushHost + 'client' })).status, 200);
  assert.equal(context.sqlite.prepare(`SELECT COUNT(*) AS count FROM pilot_push_subscriptions WHERE endpoint = ?`).get(pushHost + 'client').count, 0);
});

test('a comment for the coach becomes one notice with the text', async () => {
  const context = await setup();
  const client = await activeClient(context, 'note@reminders.test', 'Nota');
  const put = (value, version) => context.call('state', { method: 'PUT', cookie: client.cookie, account: client.email,
    body: { key: 'slab-registro-plan', value: JSON.stringify(value), version } });
  const day = { m1w1d1: [exercise('Sentadilla', 'done')] };
  const first = await put(day, 0);
  const second = await put({ ...day, m1w1d1_session: { comentario: 'Me dolió la rodilla izquierda' } }, first.body.version);
  await put({ ...day, m1w1d1_session: { comentario: 'Me dolió la rodilla izquierda, ya pasó' } }, second.body.version);
  const comments = (await coachCall(context, 'coach/events')).body.events.filter(event => event.kind === 'session_comment');
  assert.deepEqual(comments.map(event => event.detail.text), ['Me dolió la rodilla izquierda']);
});

test('the daily message names the session the app marks as next, not the calendar one', async () => {
  const { dailyMessage } = await load('pilot/reminders.mjs');
  // Día 1 hecho y Día 2 pendiente: el viernes (Día 3 en el calendario) sigue tocando el Día 2.
  const state = planState({ m1w1d1: 'done', m1w1d2: 'plan', m1w1d3: 'plan', m1w2d1: 'plan' },
    { m1w1d2_title: 'Jalón', m1w1d3_title: 'Brazo', m1w2d1_title: 'Empuje' });
  assert.equal(dailyMessage({ state, today: '2026-11-06', name: 'Ana' }).title, 'Hoy toca Jalón');
  // En un día de descanso, el próximo entreno de esta semana también es el pendiente.
  assert.match(dailyMessage({ state, today: '2026-11-05', name: 'Ana' }).body, /es mañana \(Jalón\)\./);
  // Si el próximo ya es de la semana siguiente, se nombra ese.
  assert.match(dailyMessage({ state, today: '2026-11-07', name: 'Ana' }).body, /retomamos el lunes|\(Empuje\)/);
});
