// Run: node --test tests/exercise-detail-regression.cjs
// Ficha del ejercicio: marcas del cliente, músculos por zona y equipamiento.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
test('narrated tutorials include a streamable movie, Spanish captions, and an external fallback', async () => {
  const { appAsset } = await import('../pilot/assets.mjs');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const examples = html.split('\n').filter(line => line.includes('tutorial: {file:'));
  assert.ok(examples.some(line => line.includes("nombre: 'Peso muerto'")));
  for (const entry of examples) {
    const [, key] = entry.match(/tutorial: \{file: '([a-z0-9-]+)'/);
    const base = '/assets/videos/' + key;
    const video = appAsset(base + '.mp4');
    const track = appAsset(base + '.vtt');
    assert.equal(video.contentType, 'video/mp4');
    assert.match(track.contentType, /^text\/vtt/);
    assert.match(entry, /videoUrl: 'https:\/\//);
    const bytes = fs.readFileSync(path.join(root, video.key));
    assert.equal(bytes.toString('ascii', 4, 8), 'ftyp');
    assert.ok(bytes.includes('soun') && bytes.includes('vide'));
    assert.ok(bytes.indexOf('moov') < bytes.indexOf('mdat'));
    assert.match(fs.readFileSync(path.join(root, track.key), 'utf8'), /^WEBVTT[\s\S]+-->/);
  }
});

test('each exercise links to the video of that same exercise', () => {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const videos = Object.fromEntries([...html.matchAll(/^\s*\{ nombre: '([^']+)'[^\n]*?videoUrl: '[^']*?([\w-]{11})'/gm)].map(match => [match[1], match[2]]));
  // Estos estaban corridos un puesto o mostraban otra variante. Se revisaron uno a uno.
  const reviewed = {
    'Peso muerto': '7BdVi5qJ7E4', 'Peso muerto rumano': 'EiyvxSP-keA', Hiperextensiones: 'yA1PxiwLABg',
    'Prensa de piernas': '4k8GkDBTrXE', 'Extensión de cuádriceps': 'uM86QE59Tgc', 'Curl femoral': 'XG2XVE_VcTM',
    Zancadas: 'y8zPm7gJR_E', 'Sentadilla en Smith': 'iKCJCydYYrE', 'Muscle up': '75wy_Nk6nBQ',
    'Aperturas pecho': '1VgEuf-z5Jg', 'Press militar': 'WREUHExSxDc', 'Curl bíceps predicador': '0AJueE--SMw'
  };
  for (const [name, id] of Object.entries(reviewed)) assert.equal(videos[name], id, name);
  // Los que no tenían video: se miró cada uno contra la foto del ejercicio.
  const added = {
    'Mantención isométrica de dominadas australianas': 'xQrk5ZG_vS4', 'Negativa de dominadas asistida': '-gWX9XacAl0',
    'JM Press en Smith': 'b-nyTZBLpWo', 'Step Up con mancuernas': 'RYk4G6ibcu4',
    'Step Up en máquina': 'v7sKByhveaA', 'Step Up en polea': 'wDviO9RYBII',
    'Remo unilateral en polea': 'sNXQOwL28uU', 'Crunch abdominal en máquina': 'AkyF4rGHhqg',
    'Curl bíceps predicador con mancuerna': 'B9vO75D5mZw', 'Curl bíceps predicador unilateral con mancuernas': '9eMb1AfMafM',
    'Curl bíceps en polea con cajón bajo': 'h7U1MkLY6s8', 'Curl bíceps en polea': 'M6O2A4t3P9U',
    'Remo T': 'JLvoftF6t_M', 'Curl predicador en máquina': 'Hg93EDN1eto',
    'Dominadas lastradas': 'qd78mqvHQ2w', 'Remo agarre abierto': '9B7dYd-1sBg',
    'Remo en polea': 'v7-oOnwdzU0', 'Fondos lastrados': '7Amh1osyXlk',
    'Elevación de talones en prensa': '_lQQSKnFD_s', 'Elevación de rodillas en fondera': '7KDDZtaUaxw',
    'Plancha lateral': 'kyOeSuh7LLo', 'Rueda abdominal': '3D0gH8OYrAI',
    'Dead bug': 'HN3wyEcYC2g', 'Crunch en el suelo': 'ZBasmWeF6W8',
    'Bicicleta estática': 'uIhuvUCRF9I', 'Caminata inclinada en cinta': 'uTWg6-ug7es',
    'Trote en cinta': 'mQSnptuyyWk', 'Elíptica': 'RakIFxUmSpA',
    'Remo ergómetro': '7HmiYD4diBc', 'Escaladora': 'sfMUO5Robac',
    'Caminata': 'RrphLKih470', 'Trote': 'GvVKL_7PxiQ',
    'Saltar la cuerda': 'I8XemIi122c', 'Jumping jacks': 'CcSADh4EbXc',
    'Peso muerto con mancuernas': 'jLmZCDBqzx0', 'Extensión de cuádriceps unilateral': 'KYAs22BHuMs',
    'Curl femoral acostado': 'dgC_vfiXVHg', 'Puente de glúteos con carga': 'pbqYDNHBWj4',
    'Elevación de talones en máquina': 'XvHhG4E4tDo', 'Aducción de cadera en polea': 'DAF8tFwzJCg',
    'Abducción de cadera en polea': 'xEgP9MRtNlg', 'Patada de glúteo en máquina': 'X6cqiB6wFCA',
    'Jalón al pecho en máquina': 'IYVK1-DXBBg', 'Remo invertido en TRX': '4xkcDUwj-Oo',
    'Mantención isométrica de dominadas con banda': 'G6yC5_S9NqI', 'Jalón unilateral en máquina': 'tBw6EVTTpmI',
    'Pull over en máquina': 'TZ8P7YKsqUU', 'Muscle up asistido con banda': 'KErk_AIAAhg',
    'Press inclinado en máquina': 'CDAOnnvmD54', 'Fondos asistidos en máquina': 'BmUhbJR11SE',
    'Elevaciones laterales en máquina': '7Q4czuxD9qk', 'Curl martillo con cuerda en polea': 'gL428OTY9Bo',
    'Tríceps en máquina de fondos': '-tnYdPDikMw', 'Extensión de tríceps con cuerda': 'Fv7v6IAHc0I',
    'Press banca con agarre cerrado': 'v8z-nqlNfaE', 'Extensión de tríceps sobre la cabeza en polea': 'bYdklJB74UU',
    'Plancha con antebrazos sobre banco': 'jiovn6XEDdI', 'Peso muerto rumano con mancuernas': 'uHjmzu_JRXk',
    'Peso muerto rumano en máquina': 'G_6_oqqsrlg', 'Curl inverso': 'G1sPWP1Pxe0'
  };
  for (const [name, id] of Object.entries(added)) assert.equal(videos[name], id, name);
  const catalog = [...html.matchAll(/^\s*\{ nombre: '([^']+)'[^\n]*?musculo:/gm)].map(match => match[1]);
  assert.ok(catalog.length >= 137);
  assert.deepEqual(catalog.filter(name => !videos[name]), [], 'every exercise has a video');
  const owners = {};
  for (const [name, id] of Object.entries(videos)) (owners[id] ||= []).push(name);
  assert.deepEqual(Object.values(owners).filter(names => names.length > 1), [['Fondos', 'Fondos en paralelas']]);
});

test('video playback handles mobile probes, seeking, suffixes and invalid offsets', async () => {
  const { videoResponse } = await import('../pilot/assets.mjs');
  const get = range => videoResponse(new Response('0123456789'), 'GET', new Headers({ range }));
  for (const [range, content] of [['bytes=0-1','01'], ['bytes=6-','6789'], ['bytes=-2','89'], ['bytes=8-12','89']]) {
    const response = await get(range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('accept-ranges'), 'bytes');
    assert.equal(await response.text(), content);
  }
  assert.equal((await get('bytes=0-1')).headers.get('content-range'), 'bytes 0-1/10');
  assert.equal((await get('bytes=10-')).status, 416);
  assert.equal((await get('')).status, 200);
});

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

test('renamed Step Up finds saved sessions without changing their names or mixing equipment', () => {
  const D = load();
  const plans = { 1: { gimnasio: {
    m1w1d1: [{ nombre: 'Step Up', series: [set('', '8')] }],
    m1w1d2: [{ nombre: 'Step‑up', series: [set('10', '8')] }],
    m1w1d3: [{ nombre: 'Step Up con mancuernas', series: [set('14', '6')] }],
    m1w1d4: [{ nombre: 'Step Up en máquina', series: [set('25', '8')] }],
    m1w1d5: [{ nombre: 'Step Up en polea', series: [set('16', '8')] }],
  } } };
  const original = structuredClone(plans);
  const renamed = D.history(plans, 'Step Up con mancuernas');
  assert.deepEqual(renamed.map(session => session.sets[0].kg), [null, 10, 14]);
  assert.deepEqual(D.history(plans, 'Step-up'), renamed);
  assert.deepEqual(D.history(plans, 'Step‑up en maquina').map(session => session.day), [4]);
  assert.deepEqual(D.history(plans, 'Step Up en polea').map(session => session.day), [5]);
  assert.deepEqual(plans, original);
});

test('JM Press barbell retains legacy sessions and has a separate Smith history', () => {
  const D = load();
  const plans = { 1: { gimnasio: {
    m1w1d1: [{ nombre: 'JM Press', series: [set('40', '8')] }],
    m1w1d2: [{ nombre: 'JM Press barra', series: [set('45', '8')] }],
    m1w1d3: [{ nombre: 'JM Press con barra', series: [set('50', '6')] }],
    m1w1d4: [{ nombre: 'JM Press Smith', series: [set('35', '8')] }],
    m1w1d5: [{ nombre: 'JM Press en Smith', series: [set('38', '7')] }],
  } } };
  const original = structuredClone(plans);
  const barbell = D.history(plans, 'JM Press con barra');
  const smith = D.history(plans, 'JM Press en Smith');
  assert.deepEqual(barbell.map(session => session.sets[0].kg), [40, 45, 50]);
  assert.deepEqual(smith.map(session => session.sets[0].kg), [35, 38]);
  assert.deepEqual(D.history(plans, 'JM Press'), barbell);
  assert.deepEqual(D.history(plans, 'JM Press Smith'), smith);
  assert.deepEqual(plans, original);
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
  assert.equal(D.regionFor('Deltoides posterior'), 'hombros-posteriores');
  assert.equal(D.regionFor('Deltoides anterior'), 'hombros');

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
  assert.deepEqual(labels('Mantención isométrica de dominadas australianas'), ['Barra baja en rack o Smith']);
  assert.deepEqual(labels('Negativa de dominadas asistida'), ['Máquina de dominadas asistidas']);
  assert.deepEqual(labels('Press banca'), ['Barra y discos', 'Banco con soportes']);
  assert.deepEqual(labels('Press banca inclinado'), ['Barra y discos', 'Banco inclinado con soportes']);
  assert.deepEqual(labels('Sentadilla'), ['Peso corporal']);
  assert.deepEqual(labels('Elevación de talones'), ['Mancuernas', 'Escalón']);
  assert.deepEqual(labels('Step Up'), ['Escalón de gimnasio o cajón bajo']);
  assert.deepEqual(labels('Step-up'), labels('Step Up'));
  assert.deepEqual(labels('Step‑up'), labels('Step Up'));
  assert.deepEqual(labels('Remo en polea baja'), ['Polea']);
  assert.deepEqual(labels('Patada de glúteo'), ['Polea baja', 'Tobillera para polea']);
  assert.deepEqual(labels('Movilidad de cadera'), []);
  assert.deepEqual(labels('constructor'), []);
});

test('the new variations list the specific gym equipment they use', () => {
  const D = load();
  const labels = name => D.equipmentFor(name).map(entry => entry[1]);
  const platform = 'Escalón de gimnasio o cajón bajo';
  const handle = 'Manilla individual para polea';
  const shortBar = 'Barra corta recta para polea';
  assert.deepEqual(labels('Remo unilateral en polea'), ['Polea baja', handle]);
  assert.deepEqual(labels('Crunch abdominal en máquina'), ['Máquina de crunch abdominal']);
  assert.deepEqual(labels('Step Up con mancuernas'), ['Mancuernas', platform]);
  assert.deepEqual(labels('Step-up en máquina'), ['Máquina Smith', platform]);
  assert.deepEqual(labels('Step Up en polea'), ['Polea baja', handle, platform]);
  assert.deepEqual(labels('Curl bíceps predicador con mancuerna'), ['Banco predicador', 'Mancuerna']);
  assert.deepEqual(labels('Curl bíceps en polea con cajón bajo'), ['Polea baja', shortBar, 'Cajón bajo']);
  assert.deepEqual(labels('Jalón al pecho agarre supino'), ['Polea alta', shortBar]);
  assert.deepEqual(labels('JM Press con barra'), ['Barra y discos', 'Banco con soportes']);
  assert.deepEqual(labels('JM Press'), labels('JM Press con barra'));
  assert.deepEqual(labels('JM Press barra'), labels('JM Press con barra'));
  assert.deepEqual(labels('JM Press en Smith'), ['Máquina Smith', 'Banco plano']);
  assert.deepEqual(labels('JM Press Smith'), labels('JM Press en Smith'));
  assert.deepEqual(labels('Remo T'), ['Máquina de remo T con apoyo de pecho']);
});

test('every physical piece of equipment used by the catalog has its own image', () => {
  const D = load();
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const start = html.indexOf('  var EXERCISE_DB = [');
  const names = [...html.slice(start, html.indexOf('  // Casa: ejercicios', start)).matchAll(/nombre: '([^']+)'/g)].map(m => m[1]);
  assert.ok(names.length >= 88);
  assert.ok(names.includes('Step Up con mancuernas'));
  assert.ok(names.includes('JM Press con barra'));
  assert.ok(names.includes('JM Press en Smith'));
  assert.ok(!names.includes('JM Press'));
  assert.deepEqual(names.filter(name => !D.equipmentFor(name).length), []);
  const equipment = new Set(names.flatMap(name => D.equipmentFor(name).map(entry => entry[0])));
  equipment.delete('corporal');
  const photos = [...equipment].map(type => ({ type, file: D.equipmentPhotoPath(type) }));
  assert.deepEqual(photos.filter(photo => !photo.file || !fs.existsSync(path.join(root, photo.file))), []);
  for (const file of new Set(photos.map(photo => photo.file))) {
    const encoded = fs.readFileSync(path.join(root, file));
    assert.equal(encoded.toString('ascii', 0, 4), 'RIFF', file);
    assert.equal(encoded.toString('ascii', 8, 12), 'WEBP', file);
  }
  const photoFor = (name, label) => D.equipmentPhotoPath(D.equipmentFor(name).find(entry => entry[1] === label)?.[0]);
  assert.equal(photoFor('Press banca', 'Banco con soportes'), 'assets/equipment/banco-con-soportes.webp');
  assert.equal(photoFor('Curl predicador en máquina', 'Máquina de curl predicador'), 'assets/equipment/maquina-curl-predicador.webp');
  assert.equal(photoFor('Caminata inclinada en cinta', 'Cinta de correr'), 'assets/equipment/cinta-de-correr.webp');
  assert.equal(photoFor('Remo en polea', 'Agarre en V para polea'), 'assets/equipment/agarre-v-polea.webp');
  assert.equal(photoFor('Remo agarre abierto', 'Barra larga para polea'), 'assets/equipment/barra-larga-polea.webp');
  assert.equal(photoFor('Step Up con mancuernas', 'Escalón de gimnasio o cajón bajo'), 'assets/equipment/escalon-gimnasio.webp');
  assert.equal(photoFor('Crunch abdominal en máquina', 'Máquina de crunch abdominal'), 'assets/equipment/maquina-crunch-abdominal.webp');
  assert.equal(photoFor('Remo unilateral en polea', 'Manilla individual para polea'), 'assets/equipment/manilla-individual-polea.webp');
  assert.equal(photoFor('Curl bíceps en polea con cajón bajo', 'Barra corta recta para polea'), 'assets/equipment/barra-corta-polea.webp');
  assert.equal(photoFor('Curl bíceps en polea con cajón bajo', 'Cajón bajo'), 'assets/equipment/cajon-bajo-gimnasio.webp');
  assert.equal(photoFor('Remo T', 'Máquina de remo T con apoyo de pecho'), 'assets/equipment/maquina-remo-t-con-apoyo.webp');
  assert.equal(photoFor('JM Press con barra', 'Banco con soportes'), 'assets/equipment/banco-con-soportes.webp');
  assert.equal(photoFor('JM Press en Smith', 'Máquina Smith'), 'assets/equipment/maquina-smith.webp');
  assert.equal(photoFor('JM Press en Smith', 'Banco plano'), 'assets/equipment/banco-plano-gimnasio.webp');
});
