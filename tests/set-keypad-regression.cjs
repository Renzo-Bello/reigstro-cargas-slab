// Run: node --test tests/set-keypad-regression.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../assets/set-keypad.js'), 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8');

function load(coarse) {
  const listeners = {};
  const document = { addEventListener(type, fn) { (listeners[type] ||= []).push(fn); } };
  const window = {
    matchMedia: query => ({ matches: coarse && query.includes('pointer: coarse') }),
    addEventListener() {},
  };
  window.window = window;
  const c = vm.createContext({ window, document, requestAnimationFrame() {}, Event: class { constructor(type) { this.type = type; } } });
  vm.runInContext(source, c);
  return window.SLABKeypad;
}
function fakeInput() {
  return { dataset: {}, attrs: {}, events: {}, readOnly: false,
    setAttribute(name, value) { this.attrs[name] = value; },
    addEventListener(type, fn) { this.events[type] = fn; } };
}

test('keys type, replace on the first press and respect decimals', () => {
  const { press } = load(true);
  assert.equal(press('62,5', '7', true, true), '7', 'the first key replaces what was there');
  assert.equal(press('7', '0', true, false), '70');
  assert.equal(press('70', ',', true, false), '70,');
  assert.equal(press('70,', ',', true, false), '70,', 'only one decimal mark');
  assert.equal(press('70,', '5', true, false), '70,5');
  assert.equal(press('', ',', true, true), '0,');
  assert.equal(press('8', ',', false, false), '8', 'reps take no decimals');
  assert.equal(press('0', '5', true, false), '5', 'no leading zero');
  assert.equal(press('70,5', 'back', true, false), '70,');
  assert.equal(press('62,5', 'back', true, true), '', 'erasing a fresh box clears it');
});

test('minus and plus start from the value or the gray suggestion', () => {
  const { step } = load(true);
  assert.equal(step('60', '', 2.5), '62,5');
  assert.equal(step('62,5', '', -2.5), '60');
  assert.equal(step('', '62,5', 2.5), '65', 'empty box: from the suggestion');
  assert.equal(step('', '—', 2.5), '2,5', 'no suggestion: from zero');
  assert.equal(step('', '8', 1), '9');
  assert.equal(step('1', '', -2.5), '0', 'never below zero');
});

test('the keypad takes over only on touch screens', () => {
  const desk = fakeInput();
  assert.equal(load(false).attach(desk, { decimal: true }), false);
  assert.equal(desk.readOnly, false);
  assert.equal(desk.attrs.inputmode, undefined);

  const phone = fakeInput();
  assert.equal(load(true).attach(phone, { decimal: true }), true);
  assert.equal(phone.readOnly, true, 'the phone keyboard does not open');
  assert.equal(phone.attrs.inputmode, 'none');
  assert.equal(phone.dataset.keypad, 'kg');
  assert.equal(typeof phone.events.click, 'function');
  assert.equal(typeof phone.events.focus, 'function');
});

test('the set rows use the keypad and the app shell caches it', () => {
  assert.match(html, /<script src="assets\/set-keypad\.js\?v=([\w-]+)"><\/script>/);
  const version = /set-keypad\.js\?v=([\w-]+)/.exec(html)[1];
  assert.ok(sw.includes(`'./assets/set-keypad.js?v=${version}'`));
  assert.ok(sw.includes(`'./assets/set-keypad.css?v=${/set-keypad\.css\?v=([\w-]+)/.exec(html)[1]}'`));
  assert.match(html, /SLABKeypad\.attach\(inp, \{/);
});
