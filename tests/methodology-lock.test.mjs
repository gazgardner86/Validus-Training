// METHODOLOGY LOCK
//
// The method is six things:
//   1. waves 10s -> 8s -> 5s -> 3s
//   2. phases Accumulation -> Intensification -> Realization -> Deload
//   3. the percentage/rep tables for each wave x phase
//   4. loading off a training max, not a 1RM
//   5. progression by Realization AMRAP: newTM = oldTM + (reps - standard) x increment
//   6. the deload as written
//
// Everything else (accessory slots, exercise choice, storage, UI) is not the method and may
// change freely.
//
// The expected values below are written out HERE, deliberately duplicated rather than read
// from src/. If a table in src/engine.js is edited, this test fails. Reading the values from
// the engine would make the test edit itself.
import assert from 'assert';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const E = require('../src/engine.js');

let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks++; }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg); checks++; }

const PHASES = ['Accumulation', 'Intensification', 'Realization', 'Deload'];
const DELOAD = [[40, 5], [50, 5], [60, 5]];
const WAVE_ORDER = ['10s', '8s', '5s', '3s'];

/* ---------------- PROVENANCE ----------------
 *
 * Verified against the method's published source: its percentage table, and its rules for
 * choosing and moving up the working max. The source itself is not kept in this repository.
 *
 * Quoted directly from that table:
 *   Accumulation     60%x5x10   65%x5x8   70%x6x5   75%x7x3
 *   Intensification  55%x5, 62.5%x5, 67.5%x3x10   |  60%x3, 67.5%x3, 72.5%x3x8
 *                    65%x2, 72.5%x2, 77.5%x4x5    |  70%x1, 77.5%x1, 82.5%x5x3
 *   Realization      50/60/70, 75%xAMAP           |  50/60/70/75, 80%xAMAP
 *                    50/60/70/75/80, 85%xAMAP     |  50/60/70/75/80/85, 90%xAMAP
 *   Deload           40/50/60 x5 (worked example, p.16)
 *
 * Also verified:
 *   - working max = 90% of a 1RM done in the last six weeks
 *   - [(Reps - Standard) x Increment] + Working Max = New Working Max
 *   - the adjustment is CAPPED at 10 reps beyond the standard
 *   - final-set effort: Accumulation leave 2-3 in the tank, Intensification 1-2,
 *     Realization none (maximal effort on the AMAP)
 */
const BOOK = {
  '10s': {
    Accumulation: Array(5).fill([60, 10]),
    Intensification: [[55, 5], [62.5, 5], [67.5, 10], [67.5, 10], [67.5, 10]],
    Realization: [[50, 5], [60, 3], [70, 1], [75, 10]],
    Deload: DELOAD
  },
  '8s': {
    Accumulation: Array(5).fill([65, 8]),
    Intensification: [[60, 3], [67.5, 3], [72.5, 8], [72.5, 8], [72.5, 8]],
    Realization: [[50, 5], [60, 3], [70, 2], [75, 1], [80, 8]],
    Deload: DELOAD
  },
  '5s': {
    Accumulation: Array(6).fill([70, 5]),
    Intensification: [[65, 2], [72.5, 2], [77.5, 5], [77.5, 5], [77.5, 5], [77.5, 5]],
    Realization: [[50, 5], [60, 3], [70, 2], [75, 1], [80, 1], [85, 5]],
    Deload: DELOAD
  },
  '3s': {
    Accumulation: Array(7).fill([75, 3]),
    Intensification: [[70, 1], [77.5, 1], [82.5, 3], [82.5, 3], [82.5, 3], [82.5, 3], [82.5, 3]],
    Realization: [[50, 5], [60, 3], [70, 2], [75, 1], [80, 1], [85, 1], [90, 3]],
    Deload: DELOAD
  }
};


/* ---------------- scheduling: 16 weeks, four waves of four phases ---------------- */

for (let w = 1; w <= 16; w++) {
  eq(E.phaseFor(w), PHASES[(w - 1) % 4], `week ${w} phase`);
  eq(E.waveFor(w, WAVE_ORDER), WAVE_ORDER[Math.floor((w - 1) / 4)], `week ${w} wave`);
}

/* ---------------- the engine's tables ---------------- */

const SPEC = BOOK;

eq(E.PHASES, PHASES, 'phase order');
eq(Object.keys(E.WAVES).sort(), ['10s', '3s', '5s', '8s'], 'has all four waves');
for (const wave of WAVE_ORDER) {
  for (const phase of PHASES) {
    const got = E.WAVES[wave][phase].map(r => [Math.round(r[0] * 1000) / 10, r[1]]);
    eq(got, SPEC[wave][phase], `table: ${wave} ${phase}`);
  }
  // AMRAP placement
  for (const phase of PHASES) {
    const rows = E.WAVES[wave][phase];
    const amraps = rows.filter(r => r[2] === 'A');
    if (phase === 'Deload') { eq(amraps.length, 0, `${wave} deload has no AMRAP`); }
    else {
      eq(amraps.length, 1, `${wave} ${phase}: one AMRAP`);
      ok(rows[rows.length - 1][2] === 'A', `${wave} ${phase}: AMRAP is last`);
    }
  }
  eq(E.standardReps(wave), parseInt(wave, 10), `${wave} rep standard`);
  eq(E.WAVES[wave].Realization.slice(-1)[0][1], parseInt(wave, 10),
    `${wave}: realization AMRAP target is the rep standard`);
}
eq(WAVE_ORDER.map(w => Math.round(E.WAVES[w].Realization.slice(-1)[0][0] * 100)), [75, 80, 85, 90],
  'realization top sets ascend 75/80/85/90');

// progression must be the same formula
eq(E.nextTM(150, 13, 10, 2.5), 157.5, '3 reps over adds 3 x increment');
eq(E.nextTM(150, 10, 10, 2.5), 150, 'hitting the standard holds');
eq(E.nextTM(150, 7, 10, 2.5), 142.5, 'under the standard subtracts');
eq(E.nextTM(150, null, 10, 2.5), null, 'no reps means no new TM');
// and the same rounding rule
eq(E.mround(96.1875, 2.5), 95, 'MROUND halves away from zero');



/* ---------------- the 10-rep cap on the TM adjustment ---------------- */

// "This cap should be set at 10 reps above the standard. So if an athlete
//  performed 22 reps during their 10's wave... only 10 of those reps would be
//  considered when adjusting the working max." 
eq(E.REP_CAP_OVER_STANDARD, 10, 'caps the adjustment at 10 reps over');
// the source's own example: 22 reps in the 10s wave counts as 10 over, not 12
eq(E.nextTM(150, 22, 10, 2.5), 175, '22 reps counts as 10 over, not 12');
eq(E.nextTM(150, 20, 10, 2.5), 175, 'exactly at the cap');
eq(E.nextTM(150, 19, 10, 2.5), 172.5, 'one under the cap is uncapped');
// the cap is one-sided: missing the standard is not floored
eq(E.nextTM(150, 0, 10, 2.5), 125, 'a missed standard still subtracts in full');

// the source's worked example: 405 lb, 12 reps, 8s wave, 5 lb/rep
eq(E.nextTM(405, 12, 8, 5), 425, 'reproduces it');

console.log(`methodology-lock.test.mjs: ${checks} checks passed — method is locked`);
