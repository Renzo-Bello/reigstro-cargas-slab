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

test('the simple layout hides the desktop clutter but keeps the review filter', () => {
  const rule = css.match(/#pilot-coach\[data-layout="simple"\] :is\(([^\n]*)\) \{ display: none !important; \}/)[1];
  for (const part of ['#pilot-overview', '.pilot-clients-tools', '#pilot-invite-open', '#pilot-coach-sections', '#pilot-roster']) assert.ok(rule.includes(part), part + ' is hidden');
  assert.doesNotMatch(rule, /#pilot-client-filters(?:,|$)/, 'the filter chips stay');
  assert.doesNotMatch(rule, /data-filter="attention"/);
  assert.match(css, /\.pilot-mobile-tabs \{\n  position: fixed;/);
});

test('a client row opens the routine and the rest lives in one options sheet', () => {
  assert.match(browser, /if \(client\.status === 'suspended'\) openLog\(client, open\);\n\s+else openPlan\(client, open\);/);
  assert.match(browser, /<dialog id="pilot-client-sheet"/);
  const sheet = browser.slice(browser.indexOf('  function openClientSheet('), browser.indexOf('  function editCall('));
  for (const run of ['openPlan', 'openLog', 'openRoutine', 'openWeekly', 'reissue', 'editCall', 'openRegistroView', 'editAlias', 'issueRecovery', 'changeAccess']) {
    assert.ok(sheet.includes(run + '(client'), run + ' is reachable');
  }
  assert.match(sheet, /if \(closePanels\(\)\) run\(button\);/, 'links to send appear on the list, after asking about unsaved edits');
});

test('inside a client one header switches between routine, logs and editor', () => {
  for (const view of ['plan', 'log', 'editor']) assert.ok(browser.includes(`<button type="button" data-view="${view}"`), view);
  const nav = browser.slice(browser.indexOf("  clientNav.addEventListener('click'"), browser.indexOf('  mobileTabs.addEventListener('));
  assert.match(nav, /view === 'editor' \? routineLocationValues\(\) : undefined/, 'the week is kept going back to the routine');
  assert.match(nav, /view === 'plan' \? planEditSlot\(\) : undefined/, 'and going to the editor');
  assert.match(browser, /button\.hidden = \(target === 'log' && client\.status === 'invited'\) \|\| \(target !== 'log' && client\.status === 'suspended'\);/);
});

test('the routine week lets the coach adjust, add, move and remove exercises in one tap', () => {
  assert.match(browser, /<dialog id="pilot-quick"/);
  assert.match(browser, /adjust\.textContent = 'Ajustar';/);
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
