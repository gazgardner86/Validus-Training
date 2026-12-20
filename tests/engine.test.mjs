// The Validus block: its template and its exercise library. The wave tables and the progression
// formula are covered by methodology-lock; this checks the programme.
import assert from 'assert';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const E = require('../src/engine.js');
const P = require('../src/programme.js');

const key = n => n.trim().replace(/\s+/g, ' ').toLowerCase();
let checks = 0;
function ok(c, m) { assert.ok(c, m); checks++; }
function eq(a, b, m) { assert.deepStrictEqual(a, b, m); checks++; }

const ctx = { lifts: P.defaults.lifts, rounding: 2.5, bodyweight: 83, waveSlots: P.waveSlots };
const day = (w, d) => E.prescribeDay(P, w, d, ctx);
const total = w => Object.values(E.weeklyVolume(P, w, ctx)).reduce((a, b) => a + b, 0);

/* ---------------- it is a block of its own ---------------- */

eq(P.weeks, 16, 'sixteen weeks');
eq(P.waveSlots, ['10s', '8s', '5s', '3s'], 'all four waves');
eq(P.weekOverrides, {}, 'no week overrides: the block is the same shape every week');
eq(P.nextCycle.days, P.days, 'a following cycle is the same block again');
eq(P.phaseRules, { Deload: { scale: 1 / 2 } }, 'Realization keeps every accessory set (two sets left the day too light); only the deload is cut, by half as in the first block');
eq(P.defaults.increments, { barbell: 2.5, dumbbell: 2, machine: 1.13, cable: 1.13, belt: 1.25, kettlebell: 4 }, 'the default weight steps');

/* ---------------- main lifts ---------------- */

eq(E.progressingLifts(P), ['Squat', 'Overhead press', 'Bench press', 'Deadlift'], 'four main lifts');
eq(P.defaults.lifts.map(l => l.name), ['Squat', 'Bench press', 'Deadlift', 'Overhead press'], 'four training maxes — nothing is a percentage of a fifth');
for (let w = 1; w <= P.weeks; w++) {
  eq(day(w, 0).filter(p => p.slot.load.kind === 'wave').map(p => p.movement), ['Squat', 'Overhead press'], `wk${w}: Day 1 is squat then overhead press`);
  eq(day(w, 1).filter(p => p.slot.load.kind === 'wave').map(p => p.movement), ['Bench press'], `wk${w}: Day 2 is bench`);
  eq(day(w, 2).filter(p => p.slot.load.kind === 'wave').map(p => p.movement), ['Deadlift'], `wk${w}: Day 3 is deadlift`);
}
[3, 7, 11, 15].forEach(w => {
  P.days.forEach((d, i) => day(w, i).filter(p => p.slot.load.kind === 'wave').forEach(m => {
    ok(m.sets.some(s => s.amrap), `wk${w} ${m.movement}: Realization AMRAP`);
  }));
});
// the two Day 1 mains are different slots, so each logs and progresses separately
eq(P.days[0].slots.filter(s => s.load.kind === 'wave').map(s => s.id), ['main', 'main2'], 'slot ids main and main2');

/* ---------------- supports and accessories ---------------- */

for (let w = 1; w <= P.weeks; w++) {
  for (let d = 0; d < 3; d++) {
    day(w, d).forEach(p => {
      ok(p.slot.load.kind !== 'pctTM', `wk${w} ${p.movement}: no percentage-of-a-max loads outside the main lifts`);
      if (p.slot.kind === 'support') { eq(p.slot.load.kind, 'weight', `wk${w} ${p.movement}: supports are fixed weights`); }
      if (p.slot.load.kind !== 'wave') { ok(p.repsTop > p.sets[0].reps, `wk${w} ${p.movement}: has a rep range, so it can progress on reps`); }
    });
  }
}
eq(P.days[1].slots.find(s => s.id === 'support').movement, 'Chest-supported row', 'the row stays the Day 2 support');
eq(P.days[2].slots.find(s => s.id === 'support').load, { kind: 'weight', kg: null }, 'incline is a fixed weight, filled in at the start from what was being lifted');
P.days.forEach(d => eq(new Set(d.slots.map(s => s.id)).size, d.slots.length, `${d.name}: slot ids are unique`));

/* ---------------- what changed in the template, and why ---------------- */

const names = P.days.map(d => d.slots.map(s => s.movement));
ok(!names.flat().includes('Hack squat'), 'hack squat is out of the template: with a second main lift Day 1 runs long');
ok(!names.flat().includes('Hanging knee raise'), 'the hanging knee raise is out — it could never progress with no weight to add to');
ok(!names.flat().includes('Cable fly') && !names.flat().includes('Cable face pull'), 'cable fly and face pull are out for the machine versions');
eq(P.days[1].slots.find(s => s.id === 'a1').movement, 'Pec fly machine', 'Day 2 a1 is the pec fly machine');
eq(P.days[1].slots.find(s => s.id === 'a3').movement, 'Rear delt machine', 'Day 2 a3 is the rear delt machine');
eq(P.days[1].slots.find(s => s.id === 'a5').movement, 'DB hammer curl', 'Day 2 a5 is the hammer curl: a second biceps session a week');
ok(names[2].includes('Cable crunch'), 'direct trunk flexion stays in the week via the cable crunch');
// slot ids that still mean the same exercise keep their id, so a carried-over swap lands in the right slot
eq(P.days[0].slots.map(s => s.id), ['main', 'main2', 'a1', 'a2', 'a4', 'a5'], 'Day 1 keeps a1, a2, a4, a5 — the gap where a3 was is deliberate');

/* ---------------- volume ---------------- */

ok(total(1) <= 74, `week 1 is 74 sets or fewer (${total(1)})`);
ok(total(13) <= total(1) * 1.25, `the 3s wave adds no more than a quarter (${total(13)} vs ${total(1)} sets)`);
ok(total(13) / total(1) <= 1.15, 'the heaviest wave is not the highest-volume one by much');
ok(total(4) < total(3) && total(8) < total(7) && total(16) < total(15), 'deload weeks are lighter than the Realization week before them');
const day1w13 = day(13, 0).reduce((a, p) => a + p.sets.length, 0);
ok(day1w13 <= 28, `Day 1 in the 3s wave is the longest session (${day1w13} sets) and stays under 28`);

/* ---------------- the library ---------------- */

eq(new Set(P.movements.map(m => key(m.name))).size, P.movements.length, 'no two exercises share a name once case and spacing are ignored');
P.movements.forEach(m => {
  ok(P.equipment.indexOf(m.equip) !== -1, `${m.name}: has a valid equipment type`);
  ok(P.groups.indexOf(m.group) !== -1, `${m.name}: belongs to a real group`);
  ok(!/\bor\b/i.test(m.kit) && m.kit.indexOf('/') === -1, `${m.name}: kit text names one piece of equipment ("${m.kit}")`);
});
P.groups.forEach(g => ok(P.movements.some(m => m.group === g), `${g} has exercises`));
P.days.forEach(d => d.slots.forEach(s => ok(P.movements.some(m => m.name === s.movement), `${s.movement} is in the library`)));
ok(P.legacyMovements === undefined, 'no exercises are kept for an older app\'s history');
['Incline DB press', 'Machine incline press', 'Push press', 'Pendlay row', 'Single-arm cable row', 'Reverse cable fly', 'Single-arm lat pulldown',
  'Front squat', 'Nordic curl', 'Good morning', 'Hip adduction machine', 'Dead bug', 'Incline DB curl', 'Bayesian cable curl',
  'Cross-body cable extension', 'Suitcase carry', 'Ski erg', 'Hang power clean', 'Box jump'].forEach(n =>
  ok(P.movements.some(m => m.name === n), `${n} was added`));
// the second pass: what a large commercial gym's floor allows, added after the first nineteen
const GYM_ADDS = ['Smith machine bench press', 'Smith machine incline press', 'Push-up', 'Cable chest press', 'High-to-low cable fly', 'Low-to-high cable fly',
  'Arnold press', 'Standing DB shoulder press', 'Smith machine shoulder press', 'One-arm DB row', 'Inverted row', 'Wide-grip cable row', 'Band pull-apart',
  'Pull-up', 'Chin-up', 'Weighted pull-up', 'Wide-grip lat pulldown', 'Underhand lat pulldown', 'Goblet squat', 'Smith machine squat', 'Reverse lunge',
  'Split squat', 'Single-leg leg press', 'Pause squat', 'Box squat', 'Trap bar deadlift', 'Deficit deadlift', 'Single-leg RDL', 'Glute bridge',
  'Banded lateral walk', 'DB calf raise', 'Single-leg calf raise', 'Hanging leg raise', 'Cable woodchop', 'Side plank', 'EZ-bar preacher curl',
  'Cable rope hammer curl', 'Reverse EZ-bar curl', 'Single-arm triceps pushdown', 'Wrist curl', 'Sled push', 'Cross trainer intervals', 'Stair climber',
  'Treadmill intervals', 'Battle rope waves', 'Jump squat', 'Broad jump', 'Medicine ball slam'];
eq(GYM_ADDS.length, 48, 'forty-eight exercises in the second pass');
GYM_ADDS.forEach(n => ok(P.movements.some(m => m.name === n), `${n} was added`));
eq(P.movements.length, 142, 'the library has 142 exercises');
eq(P.movements.filter(m => m.group === 'Power').map(m => m.equip).sort(), ['barbell', 'bodyweight', 'bodyweight', 'bodyweight', 'bodyweight'], 'a Power group: a barbell clean and four bodyweight jumps and slams');
// the kit a commercial gym is built from: no exercise needs anything stranger
const KIT = ['barbell', 'dumbbell', 'machine', 'cable', 'belt', 'kettlebell', 'band', 'bodyweight', 'cardio'];
GYM_ADDS.forEach(n => ok(KIT.includes(P.movements.find(m => m.name === n).equip), `${n}: equipment class is one a gym has`));
// a version on different kit is its own exercise
eq(P.movements.find(m => m.name === 'Single-arm cable row').equip, 'cable', 'the single-arm row is a cable exercise, so it steps like one');
eq(P.movements.find(m => m.name === 'Pendlay row').equip, 'barbell', 'the Pendlay row is a barbell exercise');
eq(P.movements.find(m => m.name === 'Nordic curl').equip, 'bodyweight', 'the Nordic curl has no weight to step');

/* ---------------- one house style for every exercise ---------------- */

// The request was text and grammar that read the same across the whole list.
// Without a check the first exercise added later would drift from it again.
const BANNED_SPELLINGS = ['selectorized', 'stabiliz', 'organiz', 'optimiz', 'center', 'program ', 'color', 'gray'];
P.movements.forEach(m => {
  const where = m.name;
  // names: no stray spaces, a capital first letter, DB and KB always capitalised
  ok(m.name === m.name.trim() && !/\s{2,}/.test(m.name), `${where}: no stray spaces in the name`);
  ok(/^[A-Z0-9]/.test(m.name), `${where}: the name starts with a capital`);
  (m.name.match(/\b(db|kb)\b/gi) || []).forEach(t => ok(t === t.toUpperCase(), `${where}: "${t}" is written DB or KB`));
  // kit: one apparatus, "+" for what goes with it
  ok(m.kit.length > 0, `${where}: has a kit line`);
  ok(/^[A-Z]/.test(m.kit), `${where}: kit starts with a capital ("${m.kit}")`);
  ok(!/[.!?]$/.test(m.kit), `${where}: kit has no full stop`);
  ok(!/\S\+|\+\S|\+\s*$/.test(m.kit) && !/\s{2,}/.test(m.kit), `${where}: kit uses " + " with a space each side ("${m.kit}")`);
  ok(!/[—–]/.test(m.kit), `${where}: kit has no dashes`);
  ok((m.kit.match(/\+/g) || []).length <= 1, `${where}: kit names an apparatus and at most one thing with it ("${m.kit}")`);
  // note: one or two short sentences, capital first, full stop, no dashes
  ok(m.note.length > 0, `${where}: has a note`);
  ok(/^[A-Z]/.test(m.note), `${where}: note starts with a capital`);
  ok(/\.$/.test(m.note), `${where}: note ends with a full stop ("${m.note}")`);
  ok(!/[—–]|\s-\s|!/.test(m.note), `${where}: note has no dashes or exclamation marks`);
  ok(!/\s{2,}/.test(m.note) && m.note === m.note.trim(), `${where}: no stray spaces in the note`);
  ok(m.note.length <= 120, `${where}: note is short enough to read on a phone (${m.note.length} characters)`);
  ok((m.note.match(/[.;](\s|$)/g) || []).length <= 2, `${where}: note is one or two sentences`);
  BANNED_SPELLINGS.forEach(w => ok(!(m.kit + ' ' + m.note).toLowerCase().includes(w), `${where}: British spelling (no "${w}")`));
});
/* ---------------- capitals ---------------- */

// Sentence case everywhere: a capital starts a name, a kit line or a sentence, and
// nowhere else except an acronym or a proper name from this list. "Bench Press"
// beside "Close-grip bench press" is the inconsistency this exists to prevent.
const CAPS_OK = new Set(['DB', 'KB', 'EZ', 'EZ-bar', 'RDL', 'T-bar', 'V-handle', 'Smith', 'Romanian', 'Bulgarian', 'Nordic', 'Arnold', 'Pallof', 'Pendlay', 'Bayesian', 'Captain\'s']);
const bareWord = w => w.replace(/^[^A-Za-z0-9°]+|[^A-Za-z0-9°\-']+$/g, '');
const stray = (text) => text.split(/(?<=[.!?])\s+/).flatMap(sentence =>
  sentence.split(/\s+/).slice(1).map(bareWord).filter(w => /^[A-Z]/.test(w) && !CAPS_OK.has(w)));
P.movements.forEach(m => {
  eq(stray(m.name), [], `${m.name}: only the first word of the name is capitalised`);
  m.kit.split(' + ').forEach((part, i) => {
    if (i > 0) { ok(!/^[A-Z]/.test(part) || CAPS_OK.has(bareWord(part.split(/\s+/)[0])), `${m.name}: "${part}" in the kit line starts lower case`); }
    eq(stray(part), [], `${m.name}: kit "${part}" has no stray capitals`);
  });
  eq(stray(m.note), [], `${m.name}: note has no stray capitals ("${m.note}")`);
});
// the three main-lift names are written the same way as every other exercise
['Bench press', 'Overhead press', 'Incline bench', 'Close-grip bench press', 'Romanian deadlift', 'Weighted chin-up'].forEach(n =>
  ok(P.movements.some(m => m.name === n), `"${n}" is spelled in sentence case`));
ok(!P.movements.some(m => /^[A-Za-z]+ [A-Z][a-z]+( |$)/.test(m.name) && !CAPS_OK.has(m.name.split(' ')[0]) && !CAPS_OK.has(m.name.split(' ')[1])),
  'no exercise is in Title Case');
eq(P.defaults.lifts.map(l => l.name), ['Squat', 'Bench press', 'Deadlift', 'Overhead press'], 'the training maxes use the same spelling as the library');
P.defaults.lifts.forEach(l => ok(P.movements.some(m => m.name === l.name), `${l.name}: the lift name is exactly a library name`));

// one wording for the same kit wherever it appears
const kitCount = {};
P.movements.forEach(m => { kitCount[m.kit] = (kitCount[m.kit] || 0) + 1; });
['Barbell + bench', 'Cable + rope', 'Dumbbells + incline bench', 'Cable + single handle'].forEach(k => ok(kitCount[k] >= 2, `"${k}" is the one wording used for that kit`));
ok(!P.movements.some(m => /\bstack\b|Selectorised|any attachment|row station|lat pulldown station/i.test(m.kit)), 'kit lines name a machine or a cable attachment, not a stack or a station');
ok(P.movements.filter(m => m.kit.includes('machine') || m.kit.includes('Machine')).every(m => /machine$/i.test(m.kit.split(' + ')[0])), 'a machine\'s kit line ends in the word machine');

/* ---------------- plates ---------------- */

{
  const KG = [25, 20, 15, 10, 5, 2.5, 1.25];
  const side = (t, bar = 20, pl = KG) => E.platesPerSide(t, bar, pl);
  eq(side(100).plates, [25, 15], '100 kg on a 20 kg bar is 25 + 15 a side');
  eq(side(100).off, 0, 'and loads exactly');
  eq(side(62.5).plates, [20, 1.25], '62.5 kg: 20 + 1.25 a side');
  eq(side(20).plates, [], 'the bar alone has no plates');
  eq(side(20).under, false, 'and is not under the bar');
  eq(side(15).under, true, 'less than the bar is flagged');
  eq(side(140).plates, [25, 25, 10], 'plates repeat: 140 kg is 25 + 25 + 10 a side');
  eq(side(21).plates, [], '21 kg cannot be loaded on a 20 kg bar with a 1.25 kg smallest plate');
  eq(side(21).off, 1, 'and the answer says it is 1 kg out, not that it is fine');
  eq(side(102.5).plates, [25, 15, 1.25], '102.5 kg: the smallest plate is used');
  eq(side(103).off, 0.5, 'a weight between plates reports the shortfall in total (103 is 0.5 short)');
  eq(side(100, 15, [20, 10, 5, 2.5, 1.25]).plates, [20, 20, 2.5], 'a different bar and plate set: 15 kg bar, 100 kg is 20 + 20 + 2.5');
  eq(side(135, 45, [45, 35, 25, 10, 5, 2.5]).plates, [45], 'pounds: 135 on a 45 bar is a 45 a side');
  eq(side(225, 45, [45, 35, 25, 10, 5, 2.5]).plates, [45, 45], 'and 225 is two 45s a side');
  eq(side(60, 20, [10, 25, 5, 20]).plates, [20], 'the plate list need not be in order');
  // a belt takes one stack: plates summing to what is added, asked for as a pair of "sides" of that size
  eq(side(15, 0).plates, [5, 2.5], 'a belt with 7.5 added: 5 + 2.5 (asked for as 15 on a 0 bar)');
  eq(side(12, 0).plates, [5], '6 added: 5, then 1 is smaller than the smallest plate');
  eq(side(12, 0).off, 2, 'so the shortfall is reported (2 for the pair, 1 on the belt)');
  eq(side(0), null, 'no weight: nothing to show');
  eq(side(NaN), null, 'not a number: nothing to show');
  // The total is the sum of the parts whenever it is reachable.
  for (let t = 20; t <= 300; t += 1.25) {
    const r = side(t);
    eq(Math.round((20 + 2 * r.plates.reduce((a, b) => a + b, 0) + r.off) * 1000) / 1000, t, `${t} kg: bar + two sides + shortfall adds back to the total`);
  }
}

/* ---------------- every exercise is a fixed weight ---------------- */

for (const [name, days] of [['block', P.days], ['following cycle', P.nextCycle.days]]) {
  days.forEach(d => d.slots.filter(x => x.kind !== 'main').forEach(x => {
    ok(['weight', 'bodyweight'].includes(x.load.kind), `${name}, ${d.name} ${x.id} (${x.movement}): a fixed weight or a belt weight, never "your call" (${x.load.kind})`);
  }));
}
ok(P.days.flatMap(d => d.slots).filter(x => x.kind === 'accessory' && x.load.kind === 'weight').every(x => x.load.kg === null), 'accessories start blank: the number comes from the first full session');


/* ---------------- plan revision 1: every range and note reviewed ---------------- */

const slotOf = (day, id) => P.days.find(d => d.name === day).slots.find(x => x.id === id);
const range = (sl) => [sl.sets, sl.reps, sl.repsTop];
eq(range(slotOf('Day 1', 'a1')), [3, 8, 12], 'RDL 3 × 8-12: a shorter Day 1, and room to absorb a 2.5 kg jump');
eq(range(slotOf('Day 2', 'a2')), [3, 12, 20], 'DB lateral raise 12-20: wide enough for a 2 kg dumbbell jump');
eq(range(slotOf('Day 2', 'a5')), [3, 10, 15], 'DB hammer curl 10-15');
eq(range(slotOf('Day 3', 'a3')), [3, 10, 15], 'seated leg curl 10-15, not a two-rep range');
eq(range(slotOf('Day 3', 'a4')), [3, 8, 12], 'EZ-bar curl 8-12: the heavier biceps day');
// every non-main slot says what it is for, in the library's house style
P.days.forEach(d => d.slots.filter(x => x.load.kind !== 'wave').forEach(sl => {
  const n = sl.note || '', where = `${d.name} ${sl.id} (${sl.movement})`;
  ok(n.length > 0, `${where}: has a note`);
  ok(/^[A-Z]/.test(n) && /\.$/.test(n), `${where}: the note is a sentence`);
  ok(n.length <= 120, `${where}: the note is 120 characters or fewer (${n.length})`);
  ok(!/[—–]/.test(n), `${where}: the note has no dashes`);
}));
// every range leaves room to land in after a weight jump: at least three reps wide, except the
// heavy 6-8 work and the 8-10 row
P.days.forEach(d => d.slots.filter(x => x.load.kind !== 'wave' && x.repsTop).forEach(sl => {
  ok(sl.repsTop - sl.reps >= 3 || sl.reps <= 8, `${d.name} ${sl.movement}: ${sl.reps}-${sl.repsTop} is wide enough for its weight jump`);
}));
// no exercise appears twice in a day
P.days.forEach(d => {
  const names = d.slots.map(x => x.movement.toLowerCase());
  eq(new Set(names).size, names.length, `${d.name}: no exercise twice`);
});

/* ---------------- each exercise carries its own rep scheme ---------------- */

const TIMED = ['Front plank', 'Side plank'];
P.movements.forEach(m => {
  const sch = P.schemes[m.name];
  if (m.group === 'Conditioning' || TIMED.includes(m.name)) { ok(!sch, `${m.name}: timed or carried, so no rep scheme`); return; }
  ok(Array.isArray(sch) && sch.length === 3, `${m.name}: has its own rep scheme`);
  ok(sch[0] >= 1 && sch[1] > sch[0] && sch[2] >= 0 && sch[2] <= 3, `${m.name}: ${sch[0]}-${sch[1]} @ RIR ${sch[2]} is a real range`);
});
Object.keys(P.schemes).forEach(n => ok(P.movements.some(m => m.name === n), `${n}: a scheme is only written for a library exercise`));
// the plan's slots use their exercise's scheme, so a swap and the plan never disagree
P.days.forEach(d => d.slots.filter(x => x.load.kind !== 'wave').forEach(sl => {
  const sch = P.schemes[sl.movement];
  eq([sl.reps, sl.repsTop, sl.rir], sch, `${d.name} ${sl.movement}: the slot is its exercise's scheme`);
}));

/* ---------------- the schemes follow the evidence ---------------- */
// Growth is alike from about 6 to 30 reps near failure, very light work grows less and reps in
// reserve is misjudged on long sets: nothing for size goes past 20. Strength variants and power
// work may go below 6. Every range is wide enough to land a weight jump in.
const STRENGTH = ['Bench press', 'Overhead press', 'Push press', 'Pendlay row', 'Squat', 'Front squat', 'Pause squat', 'Box squat',
  'Deadlift', 'Trap bar deadlift', 'Deficit deadlift', 'Nordic curl'];
Object.entries(P.schemes).forEach(([n, [lo, hi, rir]]) => {
  const g = P.movements.find(m => m.name === n).group;
  if (g === 'Power') { ok(hi <= 8 && rir >= 3, `${n}: power stays low and far from failure (${lo}-${hi} @ ${rir})`); return; }
  ok(hi <= 20, `${n}: ${lo}-${hi} goes no higher than 20`);
  ok(lo >= 6 || STRENGTH.includes(n), `${n}: ${lo}-${hi} starts at 6 or more, or is strength work`);
  ok(hi - lo >= 3 || lo <= 8, `${n}: ${lo}-${hi} is wide enough for its weight jump`);
});

/* ---------------- training days and session length ---------------- */

const progOf = plan => Object.assign({}, P, { days: plan.days, cuts: plan.cuts, weekOverrides: {} });
const mins = (pr, w) => pr.days.map((d, i) => E.dayMinutes(pr, E.prescribeDay(pr, w, i, ctx)));
const MAINS = ['Squat', 'Bench press', 'Deadlift', 'Overhead press'];
eq(P.session.options, { 2: [75, 90], 3: [60, 75, 90, 0], 4: [45, 60, 75, 90] }, 'the lengths offered: 2 days need 75, 3 days start at 60, 4 days fit every length; 0 is no limit');
eq(P.session.recommended, { days: 3, minutes: 75 }, 'three days of 75 minutes is the default');
Object.keys(P.session.options).forEach(days => P.session.options[days].forEach(m => {
  const plan = E.buildPlan(P, Number(days), m), pr = progOf(plan), tag = `${days} days, ${m || 'no limit'}`;
  eq(plan.days.length, Number(days), `${tag}: ${days} days`);
  for (let w = 1; w <= 16; w++) {
    const mainsThisWeek = [];
    pr.days.forEach((d, i) => E.slotsFor(pr, w, i).filter(s => s.load.kind === 'wave').forEach(s => mainsThisWeek.push(s.movement)));
    eq(mainsThisWeek.slice().sort(), MAINS.slice().sort(), `${tag}, week ${w}: every main lift once, never cut`);
  }
  pr.days.forEach(d => {
    eq(new Set(d.slots.map(s => s.id)).size, d.slots.length, `${tag}, ${d.name}: slot ids unique`);
    const nMain = d.slots.filter(s => s.load.kind === 'wave').length;
    ok(Number(days) === 2 ? nMain === 2 : Number(days) === 4 ? nMain === 1 : true, `${tag}, ${d.name}: ${nMain} main lift(s)`);
    d.slots.forEach(s => ok(P.days.some(t => t.slots.some(x => x.movement === s.movement)), `${tag}: ${s.movement} comes from the block's own exercises`));
  });
  if (m > 0) {
    [1, 2, 3, 4, 5, 6, 7, 8].forEach(w => mins(pr, w).forEach((x, i) => ok(x <= m, `${tag}, week ${w} ${pr.days[i].name}: ${x} min fits`)));
    const tight = (P.session.tight[days] || []).includes(m);
    [9, 13, 16].forEach(w => mins(pr, w).forEach((x, i) => ok(x <= m || tight, `${tag}, week ${w} ${pr.days[i].name}: ${x} min fits${tight ? ' (or is marked tight)' : ''}`)));
  }
}));
// The numbers in the review document.
eq(mins(progOf(E.buildPlan(P, 3, 75)), 1), [74, 75, 75], '3 days, 75 min: 74, 75 and 75 minutes in week 1');
eq(mins(progOf(E.buildPlan(P, 3, 75)), 13), [74, 74, 72], 'and 74, 74 and 72 in week 13');
eq(mins(progOf(E.buildPlan(P, 2, 75)), 1), [71, 71], '2 days, 75 min: 71 and 71');
eq(mins(progOf(E.buildPlan(P, 4, 75)), 13), [75, 74, 74, 74], '4 days, 75 min: inside 75 in week 13');
{
  const pr = progOf(E.buildPlan(P, 3, 75));
  const d2 = E.prescribeDay(pr, 1, 1, ctx).map(p => p.movement + (p.slot.ss ? '+' : ''));
  eq(d2, ['Bench press', 'Chest-supported row', 'Pec fly machine+', 'Rear delt machine', 'DB lateral raise', 'Overhead cable extension'], '3 days, 75 min, Day 2: the pec fly and rear delt machine are a superset; the hammer curl is left out');
  eq(E.prescribeDay(pr, 13, 0, ctx).map(p => p.movement + ' ' + p.sets.length), ['Squat 7', 'Overhead press 7', 'Romanian deadlift 2'], 'week 13 Day 1: seven sets of each main lift, so only the RDL stays, at two sets');
  eq(E.slotsFor(pr, 1, 1, { all: true }).filter(s => s.off).map(s => s.movement), ['DB hammer curl'], 'a left-out exercise is still in the day, marked off, so a longer session can bring it back');
  // A change of length from week 5, Day 2: the weeks before keep theirs.
  const later = E.planCuts(pr, 90, 5, 1, pr.cuts);
  eq(later[1], pr.cuts[1], 'weeks before the change keep their cuts');
  eq(later[5]['Day 1'], pr.cuts[5]['Day 1'], 'and so does the session before it in the same week');
  ok(!later[5]['Day 2'] || !Object.keys(later[5]['Day 2'].off).length, 'from the change on, 90 minutes brings the hammer curl back');
  // A session cut: logged work stays.
  const items = E.prescribeDay(pr, 1, 2, ctx).filter(p => p.slot.load.kind !== 'wave').map(p => ({ id: p.id, movement: p.movement, sets: p.sets.length, keep: p.movement === 'Cable crunch' ? 1 : 0 }));
  const f = E.fitDay(pr, [5], items, 30);
  ok(!f.off[items.find(x => x.movement === 'Cable crunch').id], 'a short session never leaves out an exercise with sets logged');
  ok(!f.fits && f.min > 30, 'and says when the main lift alone takes longer than the time');
  const short = Object.assign({}, pr, { short: { '1|2': { off: f.off, sets: f.sets, ss: f.ss } } });
  ok(E.slotsFor(short, 1, 2).length < E.slotsFor(pr, 1, 2).length && E.slotsFor(short, 1, 2).some(s => s.load.kind === 'wave'), 'a session cut applies to that session, main lift kept');
  eq(E.slotsFor(short, 2, 2), E.slotsFor(pr, 2, 2), 'and to no other');
}
{
  const full = E.buildPlan(P, 3, 0);
  eq(full.days, P.days, 'no limit: the block exactly as written');
  eq(full.cuts, {}, 'with nothing cut');
}
ok(E.roleOf(P, 'Barbell hip thrust').p === 2 && E.roleOf(P, 'Barbell hip thrust').compound && !E.roleOf(P, 'Hip thrust machine').compound, 'an exercise swapped in with no role is priority 2, and a barbell one is never put in a superset');

console.log(`engine.test.mjs: ${checks} checks passed`);
