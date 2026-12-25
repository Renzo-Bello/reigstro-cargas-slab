/* Récords: las mejores marcas del cliente, calculadas con las series que marcó como hechas.
   Recorre todos los trimestres y los dos modos (gimnasio y casa). No guarda nada. */
(function(root) {
  'use strict';
  function number(value) {
    var text = String(value === undefined || value === null ? '' : value).trim().replace(',', '.');
    return /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : null;
  }
  // 1RM estimado (Epley). Con más de 12 repeticiones la estimación deja de servir.
  function oneRep(weight, reps) {
    if (!weight || !reps || reps > 12) return null;
    return Math.round((reps === 1 ? weight : weight * (1 + reps / 30)) * 10) / 10;
  }
  function best(quarters, options) {
    options = options || {};
    var skip = options.skip || function() { return false; };
    var marks = {};
    Object.keys(quarters || {}).forEach(function(quarter) {
      var modes = quarters[quarter] || {};
      Object.keys(modes).forEach(function(mode) {
        var plan = modes[mode] || {};
        Object.keys(plan).forEach(function(key) {
          var day = /^m([1-3])w([1-4])d([1-5])$/.exec(key);
          if (!day || !Array.isArray(plan[key])) return;
          var week = (Number(quarter) - 1) * 12 + (Number(day[1]) - 1) * 4 + Number(day[2]);
          plan[key].forEach(function(exercise) {
            var name = exercise && typeof exercise.nombre === 'string' ? exercise.nombre.trim() : '';
            if (!name || skip(exercise)) return;
            (exercise.series || []).forEach(function(set) {
              if (!set || set.warmup || !(set.done || exercise.hecho)) return;
              var reps = Math.floor(number(set.reps) || 0);
              var weight = number(set.peso) || 0;
              if (!reps) return;
              var id = name.toLocaleLowerCase('es');
              var mark = marks[id] || (marks[id] = {name: name, weight: 0, reps: 0, week: week, max: null});
              if (weight > mark.weight || (weight === mark.weight && reps > mark.reps)) {
                mark.weight = weight; mark.reps = reps; mark.week = week;
              }
              var max = oneRep(weight, reps);
              if (max && (mark.max === null || max > mark.max)) mark.max = max;
            });
          });
        });
      });
    });
    // Primero las cargas más altas; los ejercicios sin peso, al final por repeticiones.
    return Object.keys(marks).map(function(id) { return marks[id]; }).sort(function(a, b) {
      return (b.max || b.weight) - (a.max || a.weight) || b.reps - a.reps || a.name.localeCompare(b.name, 'es');
    });
  }
  root.SLABRecords = {best: best, oneRep: oneRep};
})(typeof window !== 'undefined' ? window : globalThis);
