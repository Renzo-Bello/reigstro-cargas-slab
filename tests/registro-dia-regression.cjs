// Run: node --test tests/registro-dia-regression.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../assets/registro-dia.js'), 'utf8'), context);
  return context.SLABRegistro;
}

test('day titles and aliases map to twelve distinct photos', () => {
  const { dayCover } = load();
  const names = [
    ['Empuje', 'Empujes', 'Push A'], ['Jalón', 'Jalones B', 'Tirón', 'Pull 1'],
    ['Pierna completa', 'Piernas', 'Lower'], ['Torso', 'Torso A', 'Tren superior'],
    ['Full body', 'Fullbody 2', 'Cuerpo completo'], ['Brazos', 'Bíceps y tríceps'],
    ['Pierna anterior', 'Cuádriceps'], ['Pierna posterior', 'Glúteos y femorales'],
    ['Core', 'Abdominales'], ['Cardio', 'HIIT'], ['Hombros', 'Deltoides'], ['Pecho', 'Pectoral']
  ];
  const files = new Set();
  for (const [title, ...aliases] of names) {
    const image = dayCover(title);
    assert.match(image, /^assets\/training-days\/[a-z-]+\.webp$/);
    assert.ok(fs.statSync(path.join(__dirname, '..', image)).size > 1000);
    files.add(image);
    for (const alias of aliases) assert.equal(dayCover(alias), image, alias);
  }
  assert.equal(files.size, names.length);
});

test('coach titles override exercise mix and rest days keep the normal icon', () => {
  const { dayCover } = load();
  const mix = (...groups) => groups.map(musculo => ({musculo}));
  assert.equal(dayCover('Torso B', mix('Pierna')), dayCover('Torso'));
  assert.equal(dayCover('Día 1', mix('Pecho', 'Tríceps', 'Cardio')), dayCover('Empuje'));
  assert.equal(dayCover('', mix('Espalda', 'Bíceps', 'Core')), dayCover('Jalón'));
  assert.equal(dayCover('', mix('Bíceps', 'Tríceps')), dayCover('Brazos'));
  assert.equal(dayCover('', mix('Espalda', 'Pecho')), dayCover('Torso'));
  assert.equal(dayCover('', mix('Pierna', 'Pecho')), dayCover('Full body'));
  assert.equal(dayCover('', [{muscleProfile:'romanianDeadlift'}]), dayCover('Pierna posterior'));
  assert.equal(dayCover('', [null]), '');
  assert.equal(dayCover('Descanso', []), '');
});

test('the day focus names the muscle group that repeats the most', () => {
  const { dayFocus } = load();
  assert.equal(dayFocus(['Pecho', 'Pecho', 'Tríceps', 'Hombros']), 'Foco en pecho');
  assert.equal(dayFocus(['Pierna', 'Glúteos', 'Pierna']), 'Foco en piernas');
  // Empate: los dos grupos, en el orden en que aparecen en el día.
  assert.equal(dayFocus(['Espalda', 'Pecho', 'Pecho', 'Espalda', 'Bíceps']), 'Foco en espalda y pecho');
  // Ejercicios fuera de la biblioteca no cuentan.
  assert.equal(dayFocus(['', undefined, 'Core']), 'Foco en core');
  assert.equal(dayFocus([]), '');
  assert.equal(dayFocus(null), '');
});

test('rest times show as a clock and come from the client, then the coach, then 2:00', () => {
  const { clock, restFor } = load();
  assert.equal(clock(120), '2:00');
  assert.equal(clock(95), '1:35');
  assert.equal(clock(5), '0:05');
  assert.equal(clock(-3), '0:00');
  assert.equal(restFor(90, 180, 120), 90);
  assert.equal(restFor(NaN, 180, 120), 180);
  assert.equal(restFor(undefined, 0, 120), 120);
  // Valores fuera de 0:15–10:00 o con decimales se ignoran.
  assert.equal(restFor(5, 900, 120), 120);
  assert.equal(restFor(90.5, 150, 120), 150);
  assert.equal(restFor(NaN, NaN, NaN), 120);
});

test('the rest is adjusted in 15 second steps between 0:15 and 10:00', () => {
  const { stepRest } = load();
  assert.equal(stepRest(120, 1), 135);
  assert.equal(stepRest(120, -1), 105);
  // Un descanso del entrenador fuera de la cuadrícula se alinea al primer toque.
  assert.equal(stepRest(100, 1), 105);
  assert.equal(stepRest(100, -1), 90);
  assert.equal(stepRest(15, -1), 15);
  assert.equal(stepRest(600, 1), 600);
  assert.equal(stepRest(undefined, 1), 135);
});
