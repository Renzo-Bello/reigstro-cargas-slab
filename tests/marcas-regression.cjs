const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(root, 'assets/marcas.js'), 'utf8'), context);
const plain = value => JSON.parse(JSON.stringify(value));
const set = (peso, reps, extra = {}) => ({ peso, reps, done: true, ...extra });

test('records come from finished work sets, across modes and quarters', () => {
  const marks = plain(context.SLABRecords.best({
    1: {
      gimnasio: {
        m1w1d1: [{ nombre: 'Press de banca', series: [set('60', '12', { warmup: true }), set('80', '8'), set('82,5', '5')] }],
        m1w2d1: [{ nombre: 'press de banca ', series: [set('82.5', '6'), { peso: '120', reps: '3', done: false }] }],
        m1w1d1_title: 'Push',
        records: [{ nombre: 'Press de banca', series: [set('300', '1')] }],
      },
      casa: { m1w3d1: [{ nombre: 'Flexiones', hecho: true, series: [{ peso: '', reps: '20' }, { peso: '', reps: '25' }] }] },
    },
    2: { gimnasio: { m1w1d1: [{ nombre: 'Sentadilla', series: [set('140', '1')] }, { nombre: 'Trote', series: [set('10', '20')] }] } },
  }, { skip: exercise => exercise.nombre === 'Trote' }));
  assert.deepEqual(marks, [
    { name: 'Sentadilla', weight: 140, reps: 1, week: 13, max: 140 },
    // El peso manda y, con el mismo peso, las repeticiones; la serie sin marcar no cuenta.
    { name: 'Press de banca', weight: 82.5, reps: 6, week: 2, max: 101.3 },
    { name: 'Flexiones', weight: 0, reps: 25, week: 3, max: null },
  ]);
});

test('high-rep sets do not produce an estimated max, and broken data is ignored', () => {
  assert.equal(context.SLABRecords.oneRep(50, 20), null);
  assert.equal(context.SLABRecords.oneRep(100, 1), 100);
  assert.deepEqual(plain(context.SLABRecords.best(null)), []);
  assert.deepEqual(plain(context.SLABRecords.best({ 1: { gimnasio: { m1w1d1: 'x', m1w1d2: [null, { nombre: 'Remo', series: [set('70 kg', 'AMRAP')] }] } } })), []);
});

test('the records file is loaded before the app and works offline', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const tag = html.match(/assets\/marcas\.js\?v=[\w-]+/)[0];
  assert.ok(html.indexOf(tag) < html.indexOf('SLABRecords.best('));
  assert.ok(fs.readFileSync(path.join(root, 'sw.js'), 'utf8').includes('./' + tag));
});
