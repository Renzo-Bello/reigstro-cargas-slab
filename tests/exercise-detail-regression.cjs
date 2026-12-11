// Run: node --test tests/exercise-detail-regression.cjs
// Ficha del ejercicio: marcas del cliente, músculos por zona y equipamiento.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
function load() {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/exercise-detail.js'), 'utf8'), context);
  // Los resultados vienen de otro contexto de vm: se comparan como JSON.
  const plain = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
  const api = context.SLABExerciseDetail;
  return Object.fromEntries(Object.keys(api).map(key => [key, (...args) => plain(api[key](...args))]));
}
const set = (peso, reps, extra = {}) => ({ peso, reps, done: true, ...extra });

test('history reads completed work sets of the exercise across quarters and modes, in order', () => {
  const D = load();
  const plans = {
    2: { gimnasio: { m1w1d1: [{ nombre: 'Press banca', series: [set('70', '5')] }] }, casa: {} },
    1: {
      gimnasio: {
        m1w2d1: [{ nombre: 'press banca ', series: [set('62,5', '8'), set('62.5', '7')] }],
        m1w1d1: [
          { nombre: 'Press banca', series: [set('40', '10', { warmup: true }), set('60', '8'), set('60', '8', { done: false }), set('', '')] },
          { nombre: 'Remo con barra', series: [set('50', '10')] },
        ],
        m1w3d1: [{ nombre: 'Press banca', series: [set('65', '7', { done: false })] }],
      },
      casa: { m1w2d2: [{ nombre: 'Press banca', hecho: true, series: [set('20', '12', { done: false })] }] },
    },
  };
  const sessions = D.history(plans, 'Press banca');
  assert.deepEqual(sessions.map(s => [s.quarter, s.week, s.day, s.mode]), [[1, 1, 1, 'gimnasio'], [1, 2, 1, 'gimnasio'], [1, 2, 2, 'casa'], [2, 1, 1, 'gimnasio']]);
  // Sin calentamientos, sin series sin completar (salvo ejercicio marcado como hecho) y sin series vacías.
  assert.deepEqual(sessions[0].sets, [{ kg: 60, reps: 8 }]);
  assert.deepEqual(sessions[1].sets, [{ kg: 62.5, reps: 8 }, { kg: 62.5, reps: 7 }]);

  const stats = D.stats(sessions);
  assert.equal(stats.weighted, true);
  assert.equal(stats.bestKg, 70);
  assert.equal(stats.bestKgReps, 5);
  assert.equal(Math.round(stats.best1rm * 10) / 10, 81.7); // 70 × (1 + 5/30)
  assert.equal(stats.sessions, 4);
  assert.equal(stats.sets, 5);
  assert.equal(stats.volume, 60 * 8 + 62.5 * 15 + 20 * 12 + 70 * 5);
  assert.deepEqual(stats.points.map(p => p.value), [60, 62.5, 20, 70]);
});

test('bodyweight exercises track repetitions instead of weight', () => {
  const D = load();
  const plans = { 1: { gimnasio: {
    m1w1d1: [{ nombre: 'Dominadas', series: [set('', '6'), set('', '5')] }],
    m1w2d1: [{ nombre: 'Dominadas', series: [set('0', '8'), set('', '7')] }],
  } } };
  const stats = D.stats(D.history(plans, 'Dominadas'));
  assert.equal(stats.weighted, false);
  assert.equal(stats.bestKg, null);
  assert.equal(stats.maxReps, 8);
  assert.equal(stats.reps, 26);
  assert.deepEqual(stats.points.map(p => p.value), [6, 8]);
  assert.deepEqual(D.history({}, 'Dominadas'), []);
});

test('every muscle in the library has a body zone, and support muscles in a primary zone are listed apart', () => {
  const D = load();
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/exercise-muscles.js'), 'utf8'), context);
  const profiles = context.window.SLAB_EXERCISE_MUSCLES;
  const missing = new Set();
  for (const groups of Object.values(profiles)) for (const group of groups) for (const muscle of group) if (!D.regionFor(muscle)) missing.add(muscle);
  assert.deepEqual([...missing], []);
  assert.equal(D.regionFor('Tríceps braquial'), 'triceps');
  assert.equal(D.regionFor('Bíceps braquial'), 'biceps');
  assert.equal(D.regionFor('Aductor mayor'), 'aductores');
  assert.equal(D.regionFor('Bíceps femoral'), 'isquios');

  const cards = D.muscleCards(profiles.verticalPull);
  assert.deepEqual(cards, [
    { region: 'espalda', muscles: ['Dorsal ancho'], support: ['Trapecio inferior'], primary: true },
    { region: 'biceps', muscles: ['Bíceps', 'Braquial'], support: [], primary: false },
  ]);
});

test('equipment comes from the exercise and is never guessed when the name says nothing', () => {
  const D = load();
  const labels = name => D.equipmentFor(name).map(entry => entry[1]);
  assert.deepEqual(labels('Dominadas'), ['Barra de dominadas']);
  assert.deepEqual(labels('Press banca'), ['Barra y discos', 'Banco con soportes']);
  assert.deepEqual(labels('Sentadilla'), ['Peso corporal']);
  assert.deepEqual(labels('Elevación de talones'), ['Mancuernas', 'Escalón']);
  assert.deepEqual(labels('Remo en polea baja'), ['Polea']);
  assert.deepEqual(labels('Movilidad de cadera'), []);
  // Todos los ejercicios de la biblioteca tienen su equipamiento.
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = html.indexOf('  var EXERCISE_DB = [');
  const names = [...html.slice(start, html.indexOf('  // Casa: ejercicios', start)).matchAll(/nombre: '([^']+)'/g)].map(m => m[1]);
  assert.ok(names.length > 60);
  assert.deepEqual(names.filter(name => !D.equipmentFor(name).length), []);
});

test('stepValue steps from the typed value, or from last time when empty, with comma decimals', () => {
  const D = load();
  assert.equal(D.stepValue('60', 2.5), '62,5');
  assert.equal(D.stepValue('62,5', 2.5), '65');
  assert.equal(D.stepValue('20.0', 2.5), '22.5'); // quien escribió con punto lo conserva
  assert.equal(D.stepValue('8', -1), '7');
  assert.equal(D.stepValue('', 2.5, '60'), '62,5'); // vacío: parte de lo de la vez anterior
  assert.equal(D.stepValue('', 1, '12-15'), '13'); // o de la meta del entrenador
  assert.equal(D.stepValue('', -1, ''), '0');
  assert.equal(D.stepValue('1', -2.5), '0'); // nunca negativo
});

test('fillFromPrevious copies last time into empty fields of unfinished sets only', () => {
  const D = load();
  const series = [
    { peso: '', reps: '', done: false },
    { peso: '70', reps: '', done: false },
    { peso: '', reps: '', done: true },
    { peso: '', reps: '', done: false },
  ];
  const previous = [{ peso: '65', reps: '7' }, { peso: '65', reps: '6' }, { peso: '62.5', reps: '8' }];
  const before = JSON.stringify(series);
  assert.equal(D.fillFromPrevious(series, previous, true), 3);
  assert.equal(JSON.stringify(series), before, 'dryRun no cambia nada');
  assert.equal(D.fillFromPrevious(series, previous), 3);
  assert.deepEqual(series.map(s => [s.peso, s.reps]), [['65', '7'], ['70', '6'], ['', ''], ['', '']]);
  assert.equal(D.fillFromPrevious(series, []), 0);
});
