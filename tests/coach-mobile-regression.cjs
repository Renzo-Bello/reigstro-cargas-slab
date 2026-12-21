'use strict';
// Modo iPhone del panel del entrenador: barra inferior, lista simple y ajuste rápido de rutina.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'pilot/browser.css'), 'utf8');

test('on the phone the coach gets a bottom bar with clients, news and add client', () => {
  assert.match(browser, /<nav id="pilot-mobile-tabs" class="pilot-mobile-tabs"/);
  for (const tab of ['clients', 'news', 'invite']) assert.ok(browser.includes(`data-tab="${tab}"`), tab + ' tab');
  assert.match(browser, /const simpleCoach = \(\) => !wideCoach\.matches && readLayout\(\) === 'simple';/, 'wide screens always use the full panel');
  assert.match(browser, /data-layout="simple" aria-pressed="true">Modo iPhone/);
  assert.match(browser, /data-layout="full" aria-pressed="false">Modo computador/);
  assert.match(browser, /mobileNewsCount\.textContent = unseen > 9 \? '9\+' : String\(unseen\);/, 'the news tab shows the unread count');
});

test('the simple layout hides the desktop clutter and keeps two buttons per client', () => {
  assert.match(css, /#pilot-coach\[data-layout="simple"\] :is\(#pilot-overview, #pilot-client-filters, \.pilot-clients-tools, #pilot-invite-open, #pilot-coach-sections, #pilot-roster\) \{ display: none !important; \}/);
  assert.match(css, /\[data-layout="simple"\] \.pilot-client-actions \[data-role="editor"\]/);
  assert.match(browser, /main\[1\]\.dataset\.role = 'plan';/);
  assert.match(css, /\.pilot-mobile-tabs \{\n  position: fixed;/);
});

test('the routine week lets the coach adjust, add, move and remove exercises in one tap', () => {
  assert.match(browser, /<dialog id="pilot-quick"/);
  assert.match(browser, /adjust\.textContent = '✎ Ajustar';/);
  assert.match(browser, /add\.textContent = '\+ Añadir ejercicio';/);
  assert.match(browser, /stepper\('Series'/);
  assert.match(browser, /const quickRepOptions = \['6–8', '8–10', '10–12', '12–15', 'Al fallo', 'AMRAP', 'RIR 1', 'RIR 2'\];/);
  assert.match(browser, /remove\.textContent = '¿Quitar\? Toca otra vez';/, 'removing asks for a second tap');
  // Los descansos son los mismos que ofrece el editor completo, para no perderlos al abrirlo ahí.
  assert.match(browser, /const quickRest = \[\['', 'Sin'\], \['120', '2 min'\], \['180', '3 min'\], \['240', '4 min'\], \['300', '5 min'\]\];/);
  assert.match(browser, /<option value="120">2 min<\/option><option value="180">3 min<\/option><option value="240">4 min<\/option><option value="300">5 min<\/option>/);
});

test('quick effort steps only offer values the server accepts', async () => {
  const start = browser.indexOf('  const effortSteps = effort =>');
  const end = browser.indexOf('  let quickTrigger = null;');
  const effortSteps = new Function(browser.slice(start, end) + 'return effortSteps;')();
  const patterns = { rpe: /^(?:[5-9](?:\.[05])?|10(?:\.0)?)$/, rir: /^(?:[0-4](?:\.[05])?|5(?:\.0)?)$/ };
  for (const scale of ['rpe', 'rir']) {
    for (const value of effortSteps(scale).filter(Boolean)) assert.match(value, patterns[scale], scale + ' ' + value);
  }
});
