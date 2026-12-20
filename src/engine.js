/*
 * Validus Training — engine: the wave tables, loading and training-max maths.
 *
 * One idea instead of three: every prescribed piece of work is a SLOT.
 *   { movement, load, sets, reps, rir }   (+ repsTop for a rep range)
 *
 * A slot's load is typed, which is what lets a chin-up, a machine row and a
 * barbell squat all live in the same structure:
 *   { kind:'wave' }                      main lift — sets/reps/% from the wave table
 *   { kind:'pctTM', lift, pct }          a percentage of some tracked lift's TM
 *   { kind:'weight', kg }                a plain load
 *   { kind:'bodyweight', added }         bodyweight plus whatever is on the belt
 *   { kind:'open' }                      you decide in the gym
 *
 * Only wave slots take an AMRAP and drive the training max. Everything else is
 * prescription plus logging. The wave tables and the progression formula are
 * the method and are locked by tests/methodology-lock.test.mjs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.JG2 = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PHASES = ['Accumulation', 'Intensification', 'Realization', 'Deload'];

  // The method. Percentages of the training max, reps, and where the AMRAP sits.
  var WAVES = {
    '10s': {
      Accumulation: [[0.6, 10], [0.6, 10], [0.6, 10], [0.6, 10], [0.6, 10, 'A']],
      Intensification: [[0.55, 5], [0.625, 5], [0.675, 10], [0.675, 10], [0.675, 10, 'A']],
      Realization: [[0.5, 5], [0.6, 3], [0.7, 1], [0.75, 10, 'A']],
      Deload: [[0.4, 5], [0.5, 5], [0.6, 5]]
    },
    '8s': {
      Accumulation: [[0.65, 8], [0.65, 8], [0.65, 8], [0.65, 8], [0.65, 8, 'A']],
      Intensification: [[0.6, 3], [0.675, 3], [0.725, 8], [0.725, 8], [0.725, 8, 'A']],
      Realization: [[0.5, 5], [0.6, 3], [0.7, 2], [0.75, 1], [0.8, 8, 'A']],
      Deload: [[0.4, 5], [0.5, 5], [0.6, 5]]
    },
    '5s': {
      Accumulation: [[0.7, 5], [0.7, 5], [0.7, 5], [0.7, 5], [0.7, 5], [0.7, 5, 'A']],
      Intensification: [[0.65, 2], [0.725, 2], [0.775, 5], [0.775, 5], [0.775, 5], [0.775, 5, 'A']],
      Realization: [[0.5, 5], [0.6, 3], [0.7, 2], [0.75, 1], [0.8, 1], [0.85, 5, 'A']],
      Deload: [[0.4, 5], [0.5, 5], [0.6, 5]]
    },
    '3s': {
      Accumulation: [[0.75, 3], [0.75, 3], [0.75, 3], [0.75, 3], [0.75, 3], [0.75, 3], [0.75, 3, 'A']],
      Intensification: [[0.7, 1], [0.775, 1], [0.825, 3], [0.825, 3], [0.825, 3], [0.825, 3], [0.825, 3, 'A']],
      Realization: [[0.5, 5], [0.6, 3], [0.7, 2], [0.75, 1], [0.8, 1], [0.85, 1], [0.9, 3, 'A']],
      Deload: [[0.4, 5], [0.5, 5], [0.6, 5]]
    }
  };

  // Excel MROUND semantics: halves away from zero. Kept so v1 and v2 agree.
  function mround(value, step) {
    if (!step || step <= 0) { return value; }
    var q = Math.abs(value) / step;
    var r = Math.floor(q + 0.5) * step * (value < 0 ? -1 : 1);
    return Math.round(r * 1000) / 1000;
  }

  function phaseFor(week) { return PHASES[(week - 1) % 4]; }
  function waveSlotFor(week) { return Math.floor((week - 1) / 4); }
  function waveFor(week, waveSlots) { return waveSlots[waveSlotFor(week) % waveSlots.length]; }
  function standardReps(wave) { return parseInt(wave, 10); }

  // Exercise names match ignoring case and spacing (see nameKey in app.js), so
  // "Bench press" and "Bench Press" are the same lift.
  function nameKey(n) { return String(n === null || n === undefined ? '' : n).trim().replace(/\s+/g, ' ').toLowerCase(); }
  function tracked(name, lifts) {
    for (var i = 0; i < lifts.length; i++) { if (nameKey(lifts[i].name) === nameKey(name)) { return lifts[i]; } }
    return null;
  }

  /* ---------------- load resolution ---------------- */

  // Returns kg, or null when the app can't know it (open loads, missing TM).
  function resolveLoad(load, movement, ctx) {
    if (!load) { return null; }
    var lift;
    switch (load.kind) {
      case 'wave':
        lift = tracked(movement, ctx.lifts);
        return lift ? lift.tm : null;                     // caller applies the %
      case 'pctTM':
        lift = tracked(load.lift || movement, ctx.lifts);
        return lift ? mround(lift.tm * load.pct, ctx.rounding) : null;
      case 'weight':
        return load.kg === null || load.kg === undefined ? null : load.kg;
      case 'bodyweight':
        // Bodyweight is not a plate load — don't round it to the plate step.
        return ctx.bodyweight ? Math.round((ctx.bodyweight + (load.added || 0)) * 10) / 10 : null;
      default:
        return null;                                       // 'open'
    }
  }

  function loadLabel(load, movement, ctx) {
    if (!load) { return ''; }
    if (load.kind === 'pctTM') { return Math.round(load.pct * 1000) / 10 + '% ' + (load.lift || movement); }
    if (load.kind === 'bodyweight') {
      var a = load.added || 0;
      return a ? 'bodyweight + ' + a : 'bodyweight';
    }
    if (load.kind === 'open') { return 'your call'; }
    return '';
  }

  /* ---------------- prescription ---------------- */

  // Volume scaling per phase, applied to everything except the main lift —
  // the wave table already varies the main work.
  function phaseScale(phase, rules) {
    var r = (rules || {})[phase];
    return r && r.scale ? r.scale : 1;
  }

  // Scaling is per phase only. A per-wave bonus was tried and removed: the main
  // lift's rep volume falls across the waves but its SET count rises (15 a week
  // in the 10s, 21 in the 3s), so weekly totals already climb into the 3s wave
  // without help. See the note in CLAUDE.md before adding one back.
  function scaleSets(sets, phase, rules) {
    var s = phaseScale(phase, rules);
    if (s === 1) { return sets; }
    return Math.max(1, Math.ceil(sets * s));
  }

  // Warm-up ramp into the first working set. Realization ramps itself through
  // ascending singles, and a deload opens at 40% which is already a warm-up.
  function warmups(firstKg, phase, ctx) {
    if (phase === 'Realization' || phase === 'Deload' || !firstKg) { return []; }
    return [
      { reps: 5, kg: mround(firstKg * 0.5, ctx.rounding) },
      { reps: 3, kg: mround(firstKg * 0.75, ctx.rounding) }
    ];
  }

  // A slot with a rep range is prescribed as `reps` (the bottom) to `repsTop`
  // and progresses by double progression: reps climb at a fixed weight until
  // every set reaches the top, then the weight goes up and reps drop back.
  // A top at or below the bottom is no range at all — fixed reps.
  function repTop(slot) {
    return slot && slot.repsTop && slot.reps && slot.repsTop > slot.reps ? slot.repsTop : null;
  }
  function repsLabel(reps, top) {
    return top ? reps + '–' + top : String(reps);
  }

  // Expand one slot into the sets you actually perform.
  function prescribe(slot, week, ctx) {
    var phase = phaseFor(week);
    var out = { movement: slot.movement, kind: slot.kind, rir: slot.rir, note: slot.note, sets: [], warmups: [] };
    // A programme can ask for a different stopping point in each block of four
    // weeks (rirByWave: how many reps to leave in the tank) instead of one number
    // for the whole plan. Only slots that already name a target are touched.
    if (ctx.rirByWave && slot.rir !== undefined && !(slot.load && slot.load.kind === 'wave')) {
      var rw = ctx.rirByWave[waveFor(week, ctx.waveSlots)];
      if (rw !== undefined) { out.rir = rw; }
    }

    if (slot.load && slot.load.kind === 'wave') {
      var wave = waveFor(week, ctx.waveSlots);
      var table = (WAVES[wave] || {})[phase] || [];
      var tm = resolveLoad(slot.load, slot.movement, ctx);
      out.wave = wave;
      out.standard = standardReps(wave);
      out.sets = table.map(function (row, i) {
        return {
          n: i + 1,
          pct: row[0],
          reps: row[1],
          amrap: row[2] === 'A',
          kg: tm === null ? null : mround(tm * row[0], ctx.rounding)
        };
      });
      if (out.sets.length) {
        out.warmups = warmups(out.sets[0].kg, phase, { rounding: ctx.rounding });
      }
      return out;
    }

    var n = scaleSets(slot.sets || 1, phase, ctx.phaseRules);
    var kg = resolveLoad(slot.load, slot.movement, ctx);
    var reps = slot.reps;
    var top = repTop(slot);
    out.repsTop = top;
    // A support lift eases off in the realization week for the same reason the
    // accessories do: that week's AMRAP sets the next training max.
    if (slot.kind === 'support' && phase === 'Realization' && slot.load && slot.load.kind === 'pctTM') {
      kg = resolveLoad({ kind: 'pctTM', lift: slot.load.lift, pct: 0.6 }, slot.movement, ctx);
    }
    for (var i = 0; i < n; i++) {
      out.sets.push({ n: i + 1, reps: reps, top: top, kg: kg, amrap: false });
    }
    out.label = loadLabel(slot.load, slot.movement, ctx);
    return out;
  }

  /* ---------------- the day ---------------- */

  function slotsFor(programme, week, dayIndex) {
    var day = programme.days[dayIndex];
    var slots = day.slots.map(function (s) { return JSON.parse(JSON.stringify(s)); });
    var ov = (programme.weekOverrides || {})[week];
    var dayOv = ov && ov[day.name];
    if (dayOv && dayOv.slots) {
      Object.keys(dayOv.slots).forEach(function (id) {
        for (var i = 0; i < slots.length; i++) {
          if (slots[i].id === id) {
            var patch = dayOv.slots[id];
            Object.keys(patch).forEach(function (k) { slots[i][k] = patch[k]; });
          }
        }
      });
    }
    return slots;
  }

  function prescribeDay(programme, week, dayIndex, ctx) {
    var c = {
      lifts: ctx.lifts, rounding: ctx.rounding, bodyweight: ctx.bodyweight,
      waveSlots: ctx.waveSlots || programme.waveSlots, phaseRules: programme.phaseRules, rirByWave: programme.rirByWave
    };
    return slotsFor(programme, week, dayIndex).map(function (s) {
      var p = prescribe(s, week, c);
      p.id = s.id;
      p.slot = s;
      return p;
    });
  }

  /* ---------------- progression ---------------- */

  // "[(Reps Performed - Standard) x Increment per rep] + Working Max = New Working Max",
  // capped: only 10 reps beyond the standard count. Very high rep
  // sets are common early on and would otherwise inflate the max past what the
  // lift has earned.
  var REP_CAP_OVER_STANDARD = 10;
  function nextTM(oldTM, amrapReps, standard, incPerRep) {
    if (amrapReps === null || amrapReps === undefined || amrapReps === '') { return null; }
    var over = Math.min(amrapReps - standard, REP_CAP_OVER_STANDARD);
    return Math.round((oldTM + over * incPerRep) * 100) / 100;
  }

  function estimate1RM(kg, reps) {
    if (!kg || !reps || reps < 1) { return 0; }
    return Math.round(kg * (1 + reps / 30) * 10) / 10;
  }

  // Which lifts take an AMRAP anywhere in the programme — the TM Tracker's rows.
  function progressingLifts(programme) {
    var seen = [];
    for (var w = 1; w <= programme.weeks; w++) {
      for (var d = 0; d < programme.days.length; d++) {
        slotsFor(programme, w, d).forEach(function (s) {
          if (s.load && s.load.kind === 'wave' && seen.indexOf(s.movement) === -1) { seen.push(s.movement); }
        });
      }
    }
    return seen;
  }

  /* ---------------- volume ---------------- */

  function weeklyVolume(programme, week, ctx) {
    var totals = {};
    for (var d = 0; d < programme.days.length; d++) {
      prescribeDay(programme, week, d, ctx).forEach(function (p) {
        var m = programme.movements.filter(function (x) { return nameKey(x.name) === nameKey(p.movement); })[0];
        var group = m ? m.group : 'Other';
        totals[group] = (totals[group] || 0) + p.sets.length;
      });
    }
    return totals;
  }

  /* ---------------- plates ---------------- */

  // What goes on each end of a bar for a total weight. Plates are taken heaviest
  // first with as many of each as needed (a gym has plenty). If the total cannot be
  // made exactly from the plates there are, `off` is how far short it lands, in
  // total, so the screen can say so instead of quietly loading the wrong weight.
  function platesPerSide(total, bar, plates) {
    if (!(total > 0) || !(bar >= 0)) { return null; }
    if (total < bar) { return { under: true, plates: [], off: 0 }; }
    var rem = Math.round((total - bar) / 2 * 1000) / 1000, out = [];
    (plates || []).filter(function (p) { return p > 0; }).sort(function (a, b) { return b - a; }).forEach(function (p) {
      while (rem + 1e-9 >= p) { out.push(p); rem = Math.round((rem - p) * 1000) / 1000; }
    });
    return { under: false, plates: out, off: Math.round(rem * 2 * 1000) / 1000 };
  }

  return {
    platesPerSide: platesPerSide,
    PHASES: PHASES, WAVES: WAVES,
    mround: mround, phaseFor: phaseFor, waveFor: waveFor, waveSlotFor: waveSlotFor,
    standardReps: standardReps, tracked: tracked,
    resolveLoad: resolveLoad, loadLabel: loadLabel,
    prescribe: prescribe, prescribeDay: prescribeDay, slotsFor: slotsFor,
    nextTM: nextTM, REP_CAP_OVER_STANDARD: REP_CAP_OVER_STANDARD, estimate1RM: estimate1RM, progressingLifts: progressingLifts,
    weeklyVolume: weeklyVolume, scaleSets: scaleSets, repTop: repTop, repsLabel: repsLabel
  };
});
