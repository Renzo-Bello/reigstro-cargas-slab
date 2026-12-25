'use strict';
// Registros del entrenador ordenados por mes → semanas → días, y el informe en PDF.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const root = path.join(__dirname, '..');
const browser = fs.readFileSync(path.join(root, 'pilot/browser.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'pilot/browser.css'), 'utf8');
const load = () => import(pathToFileURL(path.join(root, 'pilot', 'client-log.mjs')).href);

const done = name => [{ nombre: name, hecho: true, series: [{ peso: '40', reps: '10', rpeReal: '8', done: true }] }];
const planned = name => [{ nombre: name, assigned: true, hecho: false, series: [{ assigned: true, targetReps: '8', targetPeso: '', rpe: '8', peso: '', reps: '', rpeReal: '', done: false }] }];

// Empieza el lunes 2 de noviembre; entrena lunes y jueves. Hoy es el miércoles 2 de diciembre (mes 2, semana 1).
function state() {
  return {
    'slab-start-date': '2026-11-02',
    'slab-training-days': JSON.stringify([1, 4, null, null, null]),
    'slab-unlocked-months': '2',
    'slab-registro-plan': JSON.stringify({
      m1w1d1: done('Sentadilla'), m1w1d2: done('Press banca'),
      m1w2d1: done('Sentadilla'), m1w2d2: planned('Press banca'),
      m1w4d1: planned('Sentadilla'),
      m2w1d1: done('Peso muerto'), m2w1d2: planned('Remo'),
    }),
    'slab-weekly-checkin': JSON.stringify({ '2026-11-09': { animo: 2, energia: 2, sueno: 4, estres: 3, molestias: 5, comentario: 'Semana pesada', at: '2026-11-10' } }),
  };
}

function loadGroupLog() {
  const start = browser.indexOf('  const shortDate = value => {');
  const end = browser.indexOf('  function dayChip(day)');
  assert.ok(start > 0 && end > start, 'the history helpers are where the test expects them');
  const isoDay = date => date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0') + '-' + String(date.getDate()).padStart(2, '0');
  return new Function('isoDay', browser.slice(start, end) + 'return { groupLog, tallyText };')(isoDay);
}

test('every day of the calendar carries its date', async () => {
  const { clientLogView } = await load();
  const log = clientLogView(state(), '2026-12-02');
  assert.deepEqual(log.calendar.slice(0, 3).map(day => [day.week, day.day, day.date, day.status]),
    [[1, 1, '2026-11-02', 'complete'], [1, 2, '2026-11-05', 'complete'], [2, 1, '2026-11-09', 'complete']]);
  assert.equal(log.calendar.find(day => day.week === 5 && day.day === 2).status, 'planned');
});

test('each mode has its own days: home does not show the gym ones', async () => {
  const { clientLogView } = await load();
  const day = done => [{ nombre: 'Sentadilla', assigned: true, hecho: done, series: [{ assigned: true, targetReps: '8', peso: '', reps: done ? '8' : '', done }] }];
  const log = clientLogView({ 'slab-start-date': '2026-11-02', 'slab-training-days': JSON.stringify([1, 2, 3, 4, 5]),
    'slab-registro-plan': JSON.stringify({ m1w1d1: day(true), m1w1d2: day(false), m1w1d3: day(false) }),
    'slab-registro-plan-casa': JSON.stringify({ m1w1d1: day(false), m1w1d2: day(false) }) }, '2026-11-12');
  assert.deepEqual(log.calendar.map(entry => [entry.day, entry.status, entry.modes]), [
    [1, 'complete', { gimnasio: 'complete', casa: 'planned' }],
    [2, 'missed', { gimnasio: 'missed', casa: 'missed' }],
    [3, 'missed', { gimnasio: 'missed' }],
  ]);
  const source = browser.slice(browser.indexOf('  function modeDays('), browser.indexOf('  function weekStatus('));
  const modeDays = new Function(source + 'return modeDays;')();
  assert.deepEqual(modeDays(log.calendar, 1, 'casa').map(entry => entry.status), ['planned', 'missed']);
  assert.equal(modeDays(log.calendar, 1, 'gimnasio').length, 3);
});

test('the history groups the client log by month and week, with the survey of each week', async () => {
  const { clientLogView } = await load();
  const { groupLog, tallyText } = loadGroupLog();
  const months = groupLog(clientLogView(state(), '2026-12-02'));
  assert.deepEqual(months.map(month => [month.month, month.inQuarter, month.quarter]), [[1, 1, 1], [2, 2, 1]]);
  const [first, second] = months;
  assert.deepEqual(first.weeks.map(week => week.week), [1, 2, 4]);
  assert.equal(first.from, '2026-11-02');
  assert.equal(first.weeks[0].monday, '2026-11-02');
  assert.equal(first.weeks[0].sunday, '2026-11-08');
  assert.equal(tallyText(first.weeks[0].count), '2 de 2 completos');
  assert.equal(tallyText(first.weeks[1].count), '1 de 2 completos', 'the Thursday of week 2 was missed');
  assert.equal(first.weeks[1].checkin.comment, 'Semana pesada', 'the survey sits in its own week');
  assert.equal(first.weeks[0].checkin, null);
  assert.equal(tallyText(first.count), '3 de 5 completos', 'week 4 was planned and missed');
  assert.equal(tallyText(second.weeks[0].count), '1 de 1 completos · 1 por hacer', 'Thursday of this week is still ahead');
  assert.deepEqual(second.weeks[0].sessions.map(session => session.day), [1], 'days run in order inside a week');
});

test('the coach can print the whole history or one month as a PDF', () => {
  assert.match(browser, /id="pilot-log-pdf"[^>]*>Descargar PDF</);
  assert.match(browser, /'PDF del mes ' \+ month\.inQuarter/);
  assert.match(browser, /window\.print\(\)/);
  assert.match(browser, /<div id="pilot-log-months" class="pilot-hist-months">/);
  assert.doesNotMatch(browser, /pilot-log-more/, 'the flat list with «Ver más» is gone');
  assert.match(css, /html\.pilot-printing body > :not\(#pilot-print\) \{ display: none !important; \}/, 'only the report prints');
  assert.match(css, /\.print-month \+ \.print-month \{ break-before: page; \}/, 'each month starts on a new page');
});
