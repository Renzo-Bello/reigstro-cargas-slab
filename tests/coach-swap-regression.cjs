'use strict';
// Cambiar un ejercicio desde su fila en el editor de rutinas del entrenador.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const browser = fs.readFileSync(path.join(__dirname, '..', 'pilot/browser.js'), 'utf8');

function loadSwapOptions(catalog) {
  const start = browser.indexOf('  const swapFamilies = [');
  const end = browser.indexOf('  function swapChoice(name)');
  assert.ok(start > 0 && end > start, 'the swap helpers are where the test expects them');
  const plainText = text => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
  const window = { SLAB_CATALOG: { exercises: catalog } };
  return new Function('catalogFor', 'plainText', 'window', browser.slice(start, end) + 'return swapOptions;')(
    () => catalog, plainText, window);
}

const catalog = [
  { nombre: 'Jalón al pecho', musculo: 'Espalda', profile: 'verticalPull' },
  { nombre: 'Jalón agarre estrecho', musculo: 'Espalda', profile: 'verticalPull' },
  { nombre: 'Remo en polea', musculo: 'Espalda', profile: 'row' },
  { nombre: 'Remo con mancuerna', musculo: 'Espalda', profile: 'unilateralCableRow' },
  { nombre: 'Hiperextensiones', musculo: 'Espalda', profile: 'backExtension' },
  { nombre: 'Press banca', musculo: 'Pecho', profile: 'chestPress' },
];

test('a lat pulldown can be swapped for rows: same movement first, then the rest of the muscle', () => {
  const swapOptions = loadSwapOptions(catalog);
  const options = swapOptions('Jalon al pecho', 'gimnasio');
  assert.equal(options.current.nombre, 'Jalón al pecho');
  assert.deepEqual(options.similar.map(ex => ex.nombre), ['Jalón agarre estrecho', 'Remo en polea', 'Remo con mancuerna']);
  assert.deepEqual(options.muscle.map(ex => ex.nombre), ['Hiperextensiones']);
  assert.equal(options.all.length, catalog.length - 1, 'the search covers the whole catalog except the current one');
});

test('an exercise outside the catalog still opens the whole catalog to search', () => {
  const options = loadSwapOptions(catalog)('Ejercicio inventado', 'gimnasio');
  assert.equal(options.current, null);
  assert.equal(options.all.length, catalog.length);
});

test('each exercise row has a Change button that keeps the plan and clears the old weight', () => {
  assert.match(browser, /class="pilot-routine-swap" aria-expanded="false">⇄ Cambiar<\/button>/);
  assert.match(browser, /<div class="pilot-swap" hidden><\/div>/);
  assert.match(browser, /for \(const weight of row\.querySelectorAll\('\[name="weight"\], \[name="setWeight"\]'\)\)/);
  assert.match(browser, /ya está en este día/, 'it never leaves the same exercise twice in a day');
  assert.match(browser, /Enter no guarda la rutina/, 'Enter in the search does not submit the routine');
});
