const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'pilot', 'client-log.mjs')).href);

const assignedSet = (target, actual) => ({
  assigned: true, targetReps: target.reps, targetPeso: target.weight, rpe: target.rpe,
  ...(target.type ? { coachType: target.type } : {}),
  peso: actual.peso || '', reps: actual.reps || '', rpeReal: actual.rpeReal || '', done: Boolean(actual.done), warmup: false,
});
const plannedOnly = name => [{ nombre: name, assigned: true, hecho: false, nota: '', series: [assignedSet({ reps: '8', weight: '', rpe: '8' }, {})] }];
const doneDay = name => [{ nombre: name, hecho: true, nota: '', rirMode: false, series: [{ peso: '40', reps: '10', rpeReal: '8', done: true }] }];

// Empieza el lunes 2 de noviembre; entrena lunes, miércoles y viernes (días 4 y 5 sin fecha).
// Hoy es el viernes 13 (semana 2, día 3).
function weekState() {
  const gym = {
    m1w1d1: [
      {
        nombre: 'Sentadilla', assigned: true, coachEffort: 'rir', rirMode: true, hecho: true, nota: 'Me costó la última',
        series: [
          assignedSet({ reps: '6', weight: '100', rpe: '1', type: 'Top set' }, { peso: '100', reps: '5', rpeReal: '9', done: true }),
          assignedSet({ reps: '6–8', weight: '90', rpe: '2', type: 'Back off' }, { peso: '90', reps: '8', rpeReal: '2', done: true }),
          { peso: '60', reps: '10', rpeReal: '', done: true },
        ],
      },
      { nombre: 'Curl', hecho: true, rirMode: false, series: [{ peso: '12', reps: '12', rpeReal: '8', done: true }] },
    ],
    m1w1d1_session: { rpeSesion: '8', sueno: '7' },
    m1w1d1_title: 'Pierna',
    m1w1d2: plannedOnly('Remo'),
    m1w1d3: [{
      nombre: 'Press con mancuernas', hecho: false, nota: '',
      cambioVariante: { anterior: 'Press banca', nueva: 'Press con mancuernas', motivo: 'Molestia', detalle: 'Hombro' },
      series: [{ peso: '30', reps: '10', rpeReal: '', done: true }],
    }],
    m1w1d4: plannedOnly('Plancha'),
    m1w2d1: plannedOnly('Peso muerto'),
    m1w2d2: doneDay('Dominadas'),
    m1w2d3: plannedOnly('Press militar'),
  };
  const home = { m1w2d1: [{ nombre: 'Sentadilla búlgara', hecho: false, series: [{ peso: '', reps: '12', done: true }] }] };
  return {
    'slab-start-date': '2026-11-02',
    'slab-training-days': JSON.stringify([1, 3, 5, null, null]),
    'slab-unlocked-months': '1',
    'slab-registro-plan': JSON.stringify(gym),
    'slab-registro-plan-casa': JSON.stringify(home),
    'slab-registro-plan-t2': 'no es json',
  };
}

test('the coach file lists each training day, newest first, with missed days in between', async () => {
  const { clientLogView } = await load();
  const log = clientLogView(weekState(), '2026-11-13');
  assert.deepEqual(log.sessions.map(session => [session.date, session.mode, session.status]), [
    ['2026-11-11', 'gimnasio', 'complete'],
    ['2026-11-09', 'casa', 'partial'],
    ['2026-11-06', 'gimnasio', 'partial'],
    ['2026-11-04', 'gimnasio', 'missed'],
    ['2026-11-02', 'gimnasio', 'complete'],
  ]);
  const first = log.sessions.at(-1);
  assert.deepEqual([first.month, first.week, first.day, first.title, first.effort, first.sleep], [1, 1, 1, 'Pierna', '8', '7']);
  assert.equal(log.sessions[3].exercises.length, 0);
});

test('the coach file sets what the client did next to the target, in the target scale', async () => {
  const { clientLogView } = await load();
  const [squat, curl] = clientLogView(weekState(), '2026-11-13').sessions.at(-1).exercises;
  assert.equal(squat.scale, 'rir');
  assert.equal(squat.note, 'Me costó la última');
  assert.deepEqual(squat.sets[0], {
    type: 'Top set', done: true, below: true,
    target: { weight: '100', reps: '6', effort: '1' },
    actual: { weight: '100', reps: '5', effort: '1' },
  });
  assert.equal(squat.sets[1].actual.effort, '2');
  assert.equal(squat.sets[1].below, undefined);
  assert.equal(squat.sets[2].target, null, 'a set the client added has no target');
  assert.deepEqual([curl.scale, curl.sets[0].actual.effort, curl.sets[0].target], ['rpe', '8', null]);
  const press = clientLogView(weekState(), '2026-11-13').sessions[2].exercises[0];
  assert.deepEqual(press.change, { from: 'Press banca', reason: 'Molestia', detail: 'Hombro' });
});

test('fewer reps with more weight than the target is not flagged as below it', async () => {
  const { clientLogView } = await load();
  const day = [{ nombre: 'Press banca', assigned: true, hecho: true, series: [
    assignedSet({ reps: '10', weight: '60', rpe: '7' }, { peso: '80', reps: '8', rpeReal: '8', done: true }),
    assignedSet({ reps: '10', weight: '60', rpe: '7' }, { peso: '55', reps: '12', rpeReal: '8', done: true }),
    assignedSet({ reps: '10', weight: '60', rpe: '7' }, { peso: '60', reps: '9', rpeReal: '8', done: true }),
  ] }];
  const sets = clientLogView({ 'slab-registro-plan': JSON.stringify({ m1w1d1: day }) }, '2026-11-13').sessions[0].exercises[0].sets;
  assert.deepEqual(sets.map(set => Boolean(set.below)), [false, true, true]);
});

test('the coach file sums up the last training, this week and the days due so far', async () => {
  const { clientLogView } = await load();
  assert.deepEqual(clientLogView(weekState(), '2026-11-13').summary, {
    lastDate: '2026-11-11', logged: 4,
    week: { done: 1, planned: 3 },
    due: { done: 2, partial: 2, planned: 5 },
    // Rutina hasta la semana 2 del plan, que es la semana en curso; ninguna sesión pendiente seguida.
    assignedUntil: 2, lockedReady: false, currentWeek: 2, missedStreak: 0, checkin: null,
    // El Día 1 está hecho y el 2 a medias: el editor se abre en el 3.
    nextDay: 3,
  });
});

test('locked months and days without a date never count as missed', async () => {
  const { clientLogView } = await load();
  const log = clientLogView({
    'slab-start-date': '2026-09-07',
    'slab-unlocked-months': '1',
    'slab-registro-plan': JSON.stringify({ m1w1d1: plannedOnly('Remo'), m2w1d1: plannedOnly('Remo') }),
    'slab-registro-plan-t2': JSON.stringify({ m1w1d1: doneDay('Remo') }),
  }, '2026-11-13');
  assert.deepEqual(log.sessions.map(session => [session.date, session.month, session.status]), [
    ['2026-11-30', 4, 'complete'],
    ['2026-09-07', 1, 'missed'],
  ]);
  assert.deepEqual(log.summary.due, { done: 0, partial: 0, planned: 1 });

  const undated = clientLogView({ 'slab-registro-plan': JSON.stringify({ m1w1d1: doneDay('Remo'), m1w1d2: plannedOnly('Remo') }) }, '2026-11-13');
  assert.deepEqual(undated.sessions.map(session => [session.date, session.status]), [[null, 'complete']]);
  assert.equal(undated.summary.lastDate, null);
});

test('an extra set the client added and left empty does not show in the coach file', async () => {
  const { clientLogView } = await load();
  const state = {
    'slab-start-date': '2026-11-02',
    'slab-training-days': JSON.stringify([1, 3, 5, null, null]),
    'slab-registro-plan': JSON.stringify({
      m1w1d1: [{
        nombre: 'Sentadilla', assigned: true, hecho: true, series: [
          assignedSet({ reps: '5', weight: '100', rpe: '8' }, { peso: '100', reps: '5', rpeReal: '8', done: true }),
          { peso: '', reps: '', rpeReal: '', done: false },
          { peso: '80', reps: '8', rpeReal: '', done: true },
        ],
      }],
    }),
  };
  const [session] = clientLogView(state, '2026-11-04').sessions;
  assert.deepEqual(session.exercises[0].sets.map(set => set.actual.weight), ['100', '80']);
});
