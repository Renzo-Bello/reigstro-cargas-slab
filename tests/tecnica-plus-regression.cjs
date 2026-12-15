'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
function load() {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/exercise-detail.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/tecnica-plus.js'), 'utf8'), context);
  return { logic: context.SLABTecnicaPlus.logic, detail: context.SLABExerciseDetail };
}
const plain = value => JSON.parse(JSON.stringify(value));

test('search understands plurals, synonyms and words in any order', () => {
  const { logic } = load();
  const has = (text, query) => logic.matchesWords(text, logic.queryWords(query));
  assert.ok(has('Press banca con mancuernas', 'press mancuerna'), 'words in any order, singular or plural');
  assert.ok(has('Elevación de talones · Gastrocnemio', 'gemelos'), 'gemelos → talones');
  assert.ok(has('Crunch abdominal en polea · Core', 'abs'), 'abs → core');
  assert.ok(has('Curl femoral · Isquiotibiales', 'isquios'));
  assert.ok(has('Jalón al pecho', 'JALON'), 'no accents or capitals needed');
  assert.ok(!has('Sentadilla', 'press'));
  assert.ok(!has('Press banca', 'press mancuerna'), 'every word must match');
  assert.deepEqual(plain(logic.queryWords('de la con')), [], 'filler words alone search nothing');
});

test('the searched words are highlighted in the original text', () => {
  const { logic } = load();
  assert.deepEqual(plain(logic.highlightParts('Press banca con mancuernas', 'press mancuerna')), [
    { text: 'Press', hit: true }, { text: ' banca con ', hit: false }, { text: 'mancuerna', hit: true }, { text: 's', hit: false },
  ]);
  assert.deepEqual(plain(logic.highlightParts('Jalón al pecho', 'jalon')), [
    { text: 'Jalón', hit: true }, { text: ' al pecho', hit: false },
  ], 'the accent stays in what is shown');
  assert.deepEqual(plain(logic.highlightParts('Sentadilla', '')), [{ text: 'Sentadilla', hit: false }]);
});

test('quick filters: routine, favourites, video, home and equipment', () => {
  const { logic, detail } = load();
  const key = name => logic.fold(name);
  const ctx = {
    key, plan: ['sentadilla'], favs: ['press banca'], home: ['flexiones'],
    gear: name => detail.equipmentFor(name).map(item => item[0]),
  };
  const ex = (nombre, videoUrl) => ({ nombre, videoUrl });
  assert.ok(logic.matchesFilter('rutina', ex('Sentadilla'), ctx));
  assert.ok(!logic.matchesFilter('rutina', ex('Press banca'), ctx));
  assert.ok(logic.matchesFilter('favoritos', ex('Press banca'), ctx));
  assert.ok(logic.matchesFilter('video', ex('Sentadilla', 'https://youtube.com/x'), ctx));
  assert.ok(!logic.matchesFilter('video', ex('Sentadilla', '  '), ctx));
  assert.ok(logic.matchesFilter('casa', ex('Flexiones'), ctx));
  assert.ok(logic.matchesFilter('maquina', ex('Sentadilla hack'), ctx));
  assert.ok(logic.matchesFilter('maquina', ex('Sentadilla en Smith'), ctx));
  assert.ok(logic.matchesFilter('libre', ex('Sentadilla goblet'), ctx));
  assert.ok(logic.matchesFilter('polea', ex('Jalón al pecho'), ctx));
  assert.ok(logic.matchesFilter('corporal', ex('Flexiones'), ctx));
  assert.ok(!logic.matchesFilter('libre', ex('Sentadilla hack'), ctx));

  const db = [ex('Sentadilla'), ex('Sentadilla hack'), ex('Press banca con mancuernas'), ex('Press banca')];
  const withHaystack = { ...ctx, haystack: item => item.nombre };
  const found = logic.refineList([db[0], db[1]], 'sentadilla', db, 'maquina', withHaystack);
  assert.deepEqual(found.map(item => item.nombre), ['Sentadilla hack'], 'the search and the filter combine');
  assert.deepEqual(logic.refineList([], 'press mancuerna', db, 'todos', withHaystack).map(item => item.nombre),
    ['Press banca con mancuernas'], 'smart matches join what the list already found');
});

test('favourites toggle, recents stay short and the sheet steps through the list', () => {
  const { logic } = load();
  const key = name => logic.fold(name);
  assert.deepEqual(plain(logic.toggleName(['Sentadilla'], 'Press banca', key)), ['Press banca', 'Sentadilla']);
  assert.deepEqual(plain(logic.toggleName(['Press banca', 'Sentadilla'], 'press banca', key)), ['Sentadilla']);

  let recent = [];
  for (let i = 1; i <= 10; i++) recent = logic.pushRecent(recent, 'Ejercicio ' + i, key);
  recent = logic.pushRecent(recent, 'Ejercicio 5', key);
  assert.equal(recent.length, 8);
  assert.equal(recent[0], 'Ejercicio 5', 'the last one seen goes first, without repeating');
  assert.equal(recent.filter(name => name === 'Ejercicio 5').length, 1);

  const list = ['Sentadilla', 'Press banca', 'Jalón al pecho'];
  assert.deepEqual(plain(logic.neighbors(list, 'Press banca', key)), { index: 1, total: 3, prev: 'Sentadilla', next: 'Jalón al pecho' });
  assert.deepEqual(plain(logic.neighbors(list, 'Sentadilla', key)), { index: 0, total: 3, prev: null, next: 'Press banca' });
  assert.equal(logic.neighbors(list, 'Remo', key), null, 'not in the list: no arrows');
  assert.equal(logic.neighbors(['Sentadilla'], 'Sentadilla', key), null, 'a single exercise has nowhere to go');
});

test('the technique list calls the extras without depending on them', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = html.indexOf('  window.renderTecnica = function renderTecnica(filter) {');
  const body = html.slice(start, html.indexOf('\n  };\n', start));
  assert.match(body, /var hooks=window\.SLABTecnicaHooks/);
  assert.match(body, /if\(hooks\)exercises=hooks\.refine\(/, 'filters only apply when the extras loaded');
  assert.match(html, /if \(window\.SLABTecnicaPlus\) window\.SLABTecnicaPlus\.opened\(/);
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
  for (const file of ['assets/tecnica-plus.js?v=tecnica-1', 'assets/tecnica-plus.css?v=tecnica-1']) {
    assert.ok(html.includes(file), file + ' is loaded');
    assert.ok(sw.includes('./' + file), file + ' works offline');
  }
});
