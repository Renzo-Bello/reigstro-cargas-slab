// Ejecuta el adaptador de la cuenta con la red y los eventos controlados por cada prueba.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const browser = fs.readFileSync(path.join(__dirname, '../../pilot/browser.js'), 'utf8');
function block(from, to) {
  const start = browser.indexOf(from);
  const end = browser.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, from);
  return browser.slice(start, end);
}

function clientStorage({ request, state = {}, fetch } = {}) {
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible', getElementById: () => null });
  const window = Object.assign(new EventTarget(), { setInterval() {} });
  const c = vm.createContext({
    window, document, setTimeout, clearTimeout, queueMicrotask, TextEncoder, AbortController, fetch, request,
    user: {role:'client', onboarded:true, email:'client@example.test'}, viewing:false,
    sync:{hidden:true}, syncRetry:{}, syncMessage:{}, showToast() {},
  });
  vm.runInContext(
    block('  const confirmed =', '  const accountChannel =') +
    'let inflight;\n' +
    (request ? '' : block('  async function request(', '  function adopt(')) +
    block('  function isSessionChange(', '  function lockAndReload(') +
    block('  const SYNC_NOTICE_DELAY =', '  async function forgetReminderDevice(') +
    'this.pilot = { get, set, flush, checkRemote, confirmed, pending, conflicts, remoteListeners };',
    c, {filename:'pilot/browser.js'});
  for (const [key, entry] of Object.entries(state)) c.pilot.confirmed.set(key, entry);
  return c;
}
module.exports = { clientStorage };
