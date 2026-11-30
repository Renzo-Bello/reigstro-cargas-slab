function exercise(nombre, sets, targetReps, rpe) {
  return {
    nombre,
    assigned: true,
    nota: '',
    hecho: false,
    rirMode: false,
    series: Array.from({ length: sets }, () => ({
      assigned: true,
      targetReps,
      rpe,
      reps: '',
      peso: '',
      rpeReal: '',
      done: false,
      warmup: false,
    })),
  };
}

export const demoAccounts = [
  {
    id: 'ana',
    email: 'ana@strengthlab.test',
    initialState: {
      'slab-registro-plan': JSON.stringify({
        m1w1d1: [exercise('Sentadilla', 3, '8–10', '7'), exercise('Press banca', 3, '8', '7')],
        m1w1d3: [exercise('Prensa de piernas', 3, '10–12', '7'), exercise('Jalón al pecho', 3, '10', '8')],
        records: [],
      }),
    },
  },
  {
    id: 'diego',
    email: 'diego@strengthlab.test',
    initialState: {
      'slab-registro-plan': JSON.stringify({
        m1w1d1: [exercise('Peso muerto', 3, '6–8', '7'), exercise('Remo con mancuerna', 3, '10', '8')],
        m1w1d3: [exercise('Press militar', 3, '8', '7'), exercise('Curl de bíceps con mancuernas', 2, '12', '7')],
        records: [],
      }),
    },
  },
];
