const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setup, invite } = require('./support/pilot-api.cjs');
const fs = require('node:fs');
const path = require('node:path');

const exercise = { nombre: 'Remo en polea con pausa', musculo: 'Espalda', nota: 'NOTA PRIVADA', video: 'https://example.test/secreto' };
const jpg = Buffer.from([255, 216, 255, 224, 0, 16, 255, 217]);

async function library(t) {
  const calls = [], tasks = [];
  const context = await setup({
    ASSETS: { fetch: async url => {
      assert.equal(url, 'https://strengthlab.local/assets/exercise-photos/remo-en-polea.webp');
      return new Response('public reference', { headers: { 'Content-Type': 'image/webp' } });
    } },
    AI: { run: async (model, input) => {
      if (input.messages) {
        calls.push(JSON.parse(input.messages[1].content));
        return { response: 'remo-en-polea\nSeated cable row' };
      }
      const { body, contentType } = input.multipart;
      const form = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
      calls.push({ prompt: form.get('prompt'), ref: form.has('input_image_0'), width: form.get('width') });
      return { image: jpg.toString('base64') };
    } },
  });
  t.after(() => context.sqlite.close());
  const auth = { cookie: context.coachCookie };
  const coach = (route, method, body) => context.call('coach/' + route, {
    ...auth, method, body, ctx: { waitUntil(job) { tasks.push(job); } },
  });
  const save = (version, ...exercises) => coach('exercises', 'PUT', { version, exercises });
  const retry = (version, photoId) => coach('exercise-photo', 'POST', { version, nombre: exercise.nombre, photoId });
  const get = async () => (await context.call('exercise-catalog', auth)).body.exercises;
  const drain = async () => Promise.all(tasks.splice(0));
  return { ...context, save, get, retry, drain, calls, auth };
}

test('references are public photos and a new exercise receives a private photo shared with active athletes', async t => {
  const { references } = await import('../pilot/photo-renderer.mjs');
  for (const ref of references) assert.ok(fs.existsSync(path.join(__dirname, '../assets/exercise-photos', ref + '.webp')), ref);
  const c = await library(t);
  const invitation = await invite(c, { email: 'photo@example.test', name: 'Foto' });
  const { cookie } = await c.call('invite/accept', { method: 'POST', body: { token: invitation.body.token, password: 'una-clave-larga-9' } });
  const added = await c.save(0, { ...exercise, photoId: 'malicious', photoStatus: 'ready' });
  assert.equal(added.body.exercises[0].photoStatus, 'queued');
  assert.equal(added.body.exercises[0].photoId, undefined);
  await c.drain();
  const [item] = await c.get();
  assert.equal(item.photoStatus, 'ready');
  assert.equal(c.calls.length, 2);
  assert.deepEqual(c.calls[0], { name: exercise.nombre, muscle: exercise.musculo });
  assert.equal(c.calls[1].ref, true);
  assert.equal(c.calls[1].width, '880');
  assert.doesNotMatch(c.calls[1].prompt, /PRIVADA|example.test/);
  const url = 'exercise-photo?id=' + item.photoId;
  assert.equal((await c.call(url)).status, 401);
  assert.deepEqual((await c.call('session', { cookie })).body.catalog, [item]);
  assert.deepEqual(Buffer.from((await c.call(url, { cookie })).body), jpg);
  assert.equal((await c.call('coach/exercise-photo', { cookie, method: 'POST', body: item })).status, 403);
  c.sqlite.prepare("UPDATE pilot_users SET status = 'suspended' WHERE role = 'client'").run();
  assert.equal((await c.call(url, { cookie })).status, 401);
  assert.doesNotMatch(c.sqlite.prepare("SELECT value FROM pilot_state WHERE key='slab-custom-exercises'").get().value, /photoId|photoStatus/);
});

test('notes and videos do not trigger generation, edits and removal cannot resurrect old photos', async t => {
  const c = await library(t);
  await c.save(0, exercise);
  await c.drain();
  const [original] = await c.get();
  const updated = await c.save(1, { ...original, nombre: 'Remo en polea con páusa', nota: 'otra', video: '' });
  await c.drain();
  assert.equal(updated.body.exercises[0].photoId, original.photoId);
  assert.equal(c.calls.length, 2);
  assert.equal((await c.save(1)).status, 409);
  assert.equal((await c.retry(1, original.photoId)).status, 409);
  await c.save(2, { ...exercise, nombre: 'Remo en polea de pie' });
  await c.drain();
  assert.notEqual((await c.get())[0].photoId, original.photoId);
  assert.equal((await c.call('exercise-photo?id=' + original.photoId, c.auth)).status, 404);
  await c.save(3);
  assert.deepEqual(await c.get(), []);
  assert.equal(c.sqlite.prepare('SELECT count(*) n FROM pilot_exercise_photos').get().n, 0);
});

test('only one worker can claim a pending job and a removed exercise stays removed after completion', async t => {
  const c = await library(t);
  const { processPhotos } = await import('../pilot/exercise-photos.mjs');
  const started = Promise.withResolvers(), pending = Promise.withResolvers();
  let renders = 0;
  c.env.AI.run = async (_, args) => {
    if (args.messages) return {};
    renders++;
    started.resolve();
    return pending.promise;
  };
  await c.save(0, exercise);
  await started.promise;
  await processPhotos(c.env);
  assert.equal(renders, 1);
  await c.save(1);
  pending.resolve({ image: jpg.toString('base64') });
  await c.drain();
  assert.deepEqual(await c.get(), []);
  assert.equal(c.sqlite.prepare('SELECT count(*) n FROM pilot_exercise_photos').get().n, 0);
});

test('failed retries keep the last good image and can be requested again without touching the exercise', async t => {
  const c = await library(t);
  const { processPhotos } = await import('../pilot/exercise-photos.mjs');
  await c.save(0, exercise);
  await c.drain();
  const [first] = await c.get();
  const run = c.env.AI.run;
  c.env.AI.run = async () => ({ image: 'not-an-image' });
  assert.equal((await c.retry(1, first.photoId)).status, 202);
  await c.drain();
  assert.equal((await c.get())[0].photoStatus, 'queued');
  assert.equal((await c.retry(1, first.photoId)).status, 409);
  c.sqlite.exec('UPDATE pilot_exercise_photos SET due = 0');
  await processPhotos(c.env);
  assert.deepEqual((await c.get())[0], { ...first, photoStatus: 'failed' });
  c.env.AI.run = run;
  assert.equal((await c.retry(1, first.photoId)).status, 202);
  await c.drain();
  assert.notEqual((await c.get())[0].photoId, first.photoId);
  assert.equal((await c.retry(1, first.photoId)).status, 409);
  assert.equal(c.calls.at(-1).ref, false);
});

test('daily allowance defers work and expired leases are reclaimed without an open browser', async t => {
  const c = await library(t);
  const { processPhotos } = await import('../pilot/exercise-photos.mjs');
  c.sqlite.exec("INSERT INTO pilot_photo_usage VALUES (date('now'),35)");
  await c.save(0, exercise);
  await c.drain();
  const [item] = await c.get();
  assert.equal(item.photoStatus, 'queued');
  assert.ok(item.photoDue > Date.now() / 1000);
  assert.equal(c.calls.length, 0);
  c.sqlite.exec("UPDATE pilot_photo_usage SET day = '2000-01-01'; UPDATE pilot_exercise_photos SET status='working', due = 0");
  await processPhotos(c.env);
  assert.equal((await c.get())[0].photoStatus, 'ready');
});
