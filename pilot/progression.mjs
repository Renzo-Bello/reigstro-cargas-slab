// Progresión sugerida: qué peso usar la próxima vez en cada serie, según lo que
// registró el cliente la última vez. La usan el servidor (ficha del cliente) y el
// panel del entrenador (editor de rutinas), así que no depende de nada más.
//
// Doble progresión con autorregulación por esfuerzo (RIR = repeticiones en reserva;
// RPE 8 = RIR 2). Primero se llevan las repeticiones al esfuerzo pautado: 8 reps a
// RIR 0 con meta de RIR 2 cuentan como 6 reps a RIR 2.
// - Sube: llegó al tope de repeticiones pautadas.
// - Baja: no llegó al mínimo (con una repetición de margen si la meta es un número fijo).
// - Mantiene: quedó dentro del rango; la próxima vez busca más repeticiones.
// El peso nuevo se estima con 1RM ≈ peso × (1 + (reps + RIR) / 30) apuntando al
// mínimo del rango, y se limita: al subir, al menos un salto de peso y como mucho
// +5 % (+10 % si le sobraron 2 repeticiones o más); al bajar, al menos un salto y
// como mucho −10 %.

const repsPattern = /^(\d{1,3})(?:\s*[–-]\s*(\d{1,3}))?(?:\/lado)?$/;

// «8–10» → {low: 8, high: 10}; «12» o «12/lado» → {low: 12, high: 12}. Tiempo, AMRAP o al fallo: null.
export function repsRange(value) {
  const match = repsPattern.exec(String(value ?? '').trim());
  if (!match) return null;
  const low = Number(match[1]);
  const high = Number(match[2] ?? match[1]);
  return low >= 1 && high >= low && high <= 50 ? { low, high } : null;
}

function amount(value) {
  const raw = String(value ?? '').trim().replace(',', '.');
  return /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : null;
}

// Esfuerzo en RIR; `scale` es la escala en que viene el valor ('rir' o 'rpe').
function rirOf(value, scale) {
  const effort = amount(value);
  if (effort === null || effort > 10) return null;
  return scale === 'rir' ? effort : 10 - effort;
}

// Salto de peso: 2,5 kg desde 20 kg; 1 kg entre 10 y 20; 0,5 kg por debajo.
export function weightStep(weight) {
  return weight >= 20 ? 2.5 : weight >= 10 ? 1 : 0.5;
}

export function formatWeight(value) {
  return String(Math.round(value * 100) / 100);
}

// Al subir se redondea hacia abajo y al bajar hacia arriba: siempre el cambio más prudente.
const floorTo = (value, step) => Math.floor(value / step + 1e-9) * step;
const ceilTo = (value, step) => Math.ceil(value / step - 1e-9) * step;
const capacity = (reps, rir) => 1 + (reps + rir) / 30;

// Una serie: lo que hizo (peso, reps, RIR) frente a la meta de la próxima vez.
function judgeSet(done, goal) {
  const target = goal.rir ?? done.rir ?? 2;
  // Repeticiones que habría hecho dejando en reserva justo lo pautado.
  const reps = done.reps + ((done.rir ?? target) - target);
  const { low, high } = goal.range;
  const decision = reps >= high ? 'up' : reps <= low - (high === low ? 2 : 1) ? 'down' : 'keep';
  const from = done.weight;
  const step = weightStep(from);
  let weight = from;
  if (decision !== 'keep') {
    const ideal = from * capacity(reps, target) / capacity(low, target);
    if (decision === 'up') {
      const ceiling = from * (reps - high >= 2 ? 1.10 : 1.05);
      weight = floorTo(Math.max(from + step, Math.min(ideal, ceiling)), step);
      if (weight <= from) weight = from + step;
    } else {
      weight = ceilTo(Math.min(from - step, Math.max(ideal, from * 0.9)), step);
      if (weight >= from) weight = from - step;
      if (weight <= 0) return null;
    }
  }
  return {
    decision,
    weight: formatWeight(weight),
    from: formatWeight(from),
    reps: done.reps,
    rir: done.rir,
    goal: { low, high, rir: goal.rir },
  };
}

const isWarmup = set => set?.type === 'Calentamiento';

// Mismo ejercicio aunque cambien tildes, mayúsculas, espacios o un nombre del catálogo.
export function exerciseKey(name) {
  const key = String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (key === 'jm press' || key === 'jm press barra') return 'jm press con barra';
  if (key === 'jm press smith') return 'jm press en smith';
  return key;
}

// Tiene alguna serie efectiva hecha con peso y repeticiones (algo con qué comparar).
export function hasWorkSets(exercise) {
  return Boolean(exercise && Array.isArray(exercise.sets) && exercise.sets.some(set => !isWarmup(set) &&
    (set.done || exercise.done) && amount(set.actual?.weight) > 0 && amount(set.actual?.reps) > 0));
}

/**
 * Sugerencia para la próxima vez de un ejercicio.
 * last: { scale, done, sets: [{ type, done, target: {weight, reps, effort} | null, actual: {weight, reps, effort} }] }
 *   (como la ficha del cliente: esfuerzos en la escala `scale` del ejercicio).
 * next: { scale, sets: [{ type, reps, effort }] } con las metas de la próxima vez;
 *   sin `next`, se repiten las metas de la última vez.
 * Devuelve null si no hay series con peso, repeticiones y meta para comparar; si no,
 * { decision, weight, from, sets } donde `sets` sigue el orden de `next` (null en
 * calentamientos o series sin meta) y `weight` es el peso único para series iguales.
 */
export function suggestProgression(last, next) {
  if (!last || !Array.isArray(last.sets)) return null;
  const lastScale = last.scale === 'rir' ? 'rir' : 'rpe';
  // Series efectivas que hizo, con peso y repeticiones anotados.
  const work = last.sets.filter(set => !isWarmup(set) && (set.done || last.done)).map(set => ({
    weight: amount(set.actual?.weight),
    reps: amount(set.actual?.reps),
    rir: rirOf(set.actual?.effort, lastScale),
    target: set.target,
  })).filter(set => set.weight > 0 && Number.isInteger(set.reps) && set.reps > 0);
  if (!work.length) return null;

  const nextScale = next ? (next.scale === 'rir' ? 'rir' : 'rpe') : lastScale;
  const goals = next && Array.isArray(next.sets) ? next.sets : last.sets.map(set => ({
    type: set.type, reps: set.target?.reps, effort: set.target?.effort,
  }));
  let index = 0;
  const sets = goals.map(goal => {
    if (isWarmup(goal)) return null;
    const done = work[Math.min(index++, work.length - 1)];
    const range = repsRange(goal?.reps);
    if (!range) return null;
    return judgeSet(done, { range, rir: rirOf(goal.effort, nextScale) });
  });
  const judged = sets.filter(Boolean);
  if (!judged.length) return null;

  // Series iguales llevan un solo peso: sube solo si todas llegaron al tope; baja si
  // la primera o la mayoría se quedaron cortas. Siempre el cambio más prudente.
  const downs = judged.filter(set => set.decision === 'down');
  const decision = judged.every(set => set.decision === 'up') ? 'up'
    : judged[0].decision === 'down' || downs.length * 2 > judged.length ? 'down' : 'keep';
  // El peso único sale de una sola serie (con su peso de partida): al subir, la que sube
  // menos; al bajar, la que baja menos; si se mantiene, la primera.
  const pick = (best, set) => (decision === 'up' ? Number(set.weight) < Number(best.weight)
    : Number(set.weight) - Number(set.from) > Number(best.weight) - Number(best.from)) ? set : best;
  const chosen = decision === 'keep' ? judged[0] : judged.filter(set => set.decision === decision).reduce(pick);
  return { decision, weight: decision === 'keep' ? chosen.from : chosen.weight, from: chosen.from, sets };
}
