/*
 * The Validus block as a programme definition: a 16-week block of four strength waves.
 *  - Squat and overhead press are both main lifts on Day 1, each with its own wave, AMRAP and
 *    training max; bench is the Day 2 main lift and deadlift the Day 3 one, all 16 weeks, with
 *    no week overrides.
 *  - Supports are fixed weights on a 6-8 / 8-10 rep range that go up when every set reaches the
 *    top, not a percentage of a max.
 *  - Every exercise carries its own rep scheme (below), and the notes on each slot say why it is
 *    there.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.JG2Programme = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Every exercise has an equipment type, and an exercise that comes in more
  // than one version is a separate entry per version (DB fly, Pec fly machine,
  // Cable fly) — the equipment decides the smallest load jump, and the versions
  // do not jump by the same amount. The class decides the default step; the
  // actual numbers live in settings.increments so they can match the gym.
  // band, bodyweight and cardio have no weight to add, so they carry no default
  // step; a step typed against the exercise in Library still makes it progress.
  var EQUIP = ['barbell', 'dumbbell', 'machine', 'cable', 'belt', 'kettlebell', 'band', 'bodyweight', 'cardio'];

  // Refuses to build an exercise without a valid type, so a library entry can
  // never quietly go untyped.
  var M = function (name, group, kit, equip, note) {
    if (EQUIP.indexOf(equip) === -1) {
      throw new Error('Movement "' + name + '" needs an equipment type from: ' + EQUIP.join(', '));
    }
    return { name: name, group: group, kit: kit || '', equip: equip, note: note || '' };
  };

  // House style for the text below, enforced by tests/engine.test.mjs.
  //  - Names never change once an exercise is in use: history, "Last time" and
  //    saved plans all follow the name. New names are sentence case, with DB for
  //    dumbbell and KB for kettlebell, and the equipment in the name only where
  //    a version on other kit exists (Pec fly machine, Cable fly).
  //  - kit names the one apparatus, then what goes with it: "Barbell + rack",
  //    "Cable + rope", "Dumbbells + incline bench", "Leg extension machine".
  //    Capital first letter, no full stop, never two pieces of equipment.
  //  - note is one or two short sentences saying what the exercise is for or the
  //    one cue that matters: capital first letter, full stop, British spelling,
  //    no dashes. Every exercise has one.
  var MOVEMENTS = [
    // Horizontal push
    M('Bench press', 'Horizontal_Push', 'Barbell + bench', 'barbell', 'The main horizontal press. Pin the shoulder blades back and keep the feet planted.'),
    M('Incline bench', 'Horizontal_Push', 'Barbell + incline bench', 'barbell', 'More upper chest and front delt than the flat bench, at a lighter load.'),
    M('Close-grip bench press', 'Horizontal_Push', 'Barbell + bench', 'barbell', 'Triceps bias, and kinder on the shoulders than a wide grip.'),
    M('Cable fly', 'Horizontal_Push', 'Cable + handles', 'cable', 'A loaded stretch that the press does not give you.'),
    M('High-to-low cable fly', 'Horizontal_Push', 'Cable + handles', 'cable', 'Cables set high, pulling down and in. Biases the lower chest.'),
    M('Low-to-high cable fly', 'Horizontal_Push', 'Cable + handles', 'cable', 'Cables set low, pulling up and in. Biases the upper chest.'),
    M('DB fly', 'Horizontal_Push', 'Dumbbells + flat bench', 'dumbbell', 'Stretch at the bottom but no tension at the top; the cable and machine versions keep it.'),
    M('Pec fly machine', 'Horizontal_Push', 'Pec deck machine', 'machine', 'Fixed path, so the same loaded stretch as the cable fly and easier to load hard.'),
    M('DB bench press', 'Horizontal_Push', 'Dumbbells + flat bench', 'dumbbell', 'A longer range than the barbell, and each arm works on its own.'),
    M('Incline DB press', 'Horizontal_Push', 'Dumbbells + incline bench', 'dumbbell', 'Upper chest without loading the barbell across the shoulders again.'),
    M('Machine chest press', 'Horizontal_Push', 'Chest press machine', 'machine', 'Fixed path, so you can train close to failure without a spotter.'),
    M('Machine incline press', 'Horizontal_Push', 'Incline press machine', 'machine', 'Fixed-path upper chest work that is safe to take close to failure.'),
    M('Cable chest press', 'Horizontal_Push', 'Cable + handles', 'cable', 'A constant-tension press that is easy to load in small steps.'),
    M('Smith machine bench press', 'Horizontal_Push', 'Smith machine + bench', 'barbell', 'A fixed bar path, so no spotter is needed, but it removes the stabilising work.'),
    M('Smith machine incline press', 'Horizontal_Push', 'Smith machine + incline bench', 'barbell', 'A fixed path for heavy upper chest work without a spotter.'),
    M('Push-up', 'Horizontal_Push', 'No equipment', 'bodyweight', 'Chest, triceps and trunk bracing. Add a pause or raise the feet to make it harder.'),
    M('Weighted dip', 'Horizontal_Push', 'Dip station + belt', 'belt', 'Chest and triceps under load. Lean forward to bias the chest.'),
    // Vertical push
    M('Overhead press', 'Vertical_Push', 'Barbell + rack', 'barbell', 'A strict press from the shoulders. Squeeze the glutes and keep the ribs down.'),
    M('Push press', 'Vertical_Push', 'Barbell + rack', 'barbell', 'Leg drive lets you move more than a strict press and trains power. Stop before the bar slows.'),
    M('Seated DB shoulder press', 'Vertical_Push', 'Dumbbells + upright bench', 'dumbbell', 'Back supported, so the shoulders do the work and the lower back does not.'),
    M('Standing DB shoulder press', 'Vertical_Push', 'Dumbbells', 'dumbbell', 'Standing, so the trunk has to brace as well as press.'),
    M('Arnold press', 'Vertical_Push', 'Dumbbells + upright bench', 'dumbbell', 'A rotating press that loads the front and side delts through a longer range.'),
    M('Machine shoulder press', 'Vertical_Push', 'Shoulder press machine', 'machine', 'Fixed path that is safe to take close to failure.'),
    M('Smith machine shoulder press', 'Vertical_Push', 'Smith machine + upright bench', 'barbell', 'A fixed bar path for heavy pressing without a spotter.'),
    M('DB lateral raise', 'Vertical_Push', 'Dumbbells', 'dumbbell', 'Side delts. Lead with the elbows and stop at shoulder height.'),
    M('Machine lateral raise', 'Vertical_Push', 'Lateral raise machine', 'machine', 'Side delts on a fixed path, with steady resistance through the range.'),
    M('Cable lateral raise', 'Vertical_Push', 'Cable + single handle', 'cable', 'Tension is there from the first inch, unlike a dumbbell.'),
    // Horizontal pull
    M('Chest-supported row', 'Horizontal_Pull', 'Chest-supported row machine', 'machine', 'Mid-back work with no lower-back cost.'),
    M('Seated cable row', 'Horizontal_Pull', 'Cable + V-handle', 'cable', 'Mid-back and lats. Drive the elbows back and keep the torso still.'),
    M('Wide-grip cable row', 'Horizontal_Pull', 'Cable + wide bar', 'cable', 'A wide grip moves the work towards the upper back and rear delts.'),
    M('Single-arm cable row', 'Horizontal_Pull', 'Cable + single handle', 'cable', 'Each side works alone, so the weaker lat cannot hide.'),
    M('Chest-supported DB row', 'Horizontal_Pull', 'Dumbbells + incline bench', 'dumbbell', 'Mid-back work with the chest supported, so the torso cannot swing.'),
    M('One-arm DB row', 'Horizontal_Pull', 'Dumbbells + bench', 'dumbbell', 'A long stretch at the bottom, one side at a time. Keep the hips square.'),
    M('T-bar row', 'Horizontal_Pull', 'T-bar row machine', 'barbell', 'Plate-loaded, so it steps in plates like a barbell. A landmine setup works too.'),
    M('Barbell row', 'Horizontal_Pull', 'Barbell', 'barbell', 'Spinally loaded, so it costs erector recovery.'),
    M('Pendlay row', 'Horizontal_Pull', 'Barbell', 'barbell', 'A dead stop on the floor each rep removes momentum, but the lower back pays for it.'),
    M('Machine row', 'Horizontal_Pull', 'Seated row machine', 'machine', 'Fixed path with a chest pad, so it is easy to load.'),
    M('Inverted row', 'Horizontal_Pull', 'Barbell + rack', 'bodyweight', 'A bodyweight horizontal pull. Walk the feet forward to make it harder.'),
    M('Cable face pull', 'Horizontal_Pull', 'Cable + rope', 'cable', 'Rear delts and external rotation, to balance the pressing volume.'),
    M('DB rear delt fly', 'Horizontal_Pull', 'Dumbbells + incline bench', 'dumbbell', 'Rear delts with the chest supported. Keep the load light.'),
    M('Rear delt machine', 'Horizontal_Pull', 'Reverse pec deck machine', 'machine', 'Rear delts on a fixed path, with no rope tension to fight.'),
    M('Reverse cable fly', 'Horizontal_Pull', 'Cable + handles', 'cable', 'Rear delts with tension through the whole range.'),
    M('Band pull-apart', 'Horizontal_Pull', 'Resistance band', 'band', 'High-rep rear delt and upper-back work that costs almost no recovery.'),
    // Vertical pull
    M('Weighted chin-up', 'Vertical_Pull', 'Pull-up bar + belt', 'belt', 'Treat it like a main lift and log the added weight every session.'),
    M('Weighted pull-up', 'Vertical_Pull', 'Pull-up bar + belt', 'belt', 'Overhand grip with added load. Log the added weight.'),
    M('Chin-up', 'Vertical_Pull', 'Pull-up bar', 'bodyweight', 'Underhand grip, so the biceps help more than in a pull-up.'),
    M('Pull-up', 'Vertical_Pull', 'Pull-up bar', 'bodyweight', 'Overhand grip for lats and upper back. Start each rep from a dead hang.'),
    M('Lat pulldown', 'Vertical_Pull', 'Lat pulldown machine', 'machine', 'Lats with an overhand grip. Pull the elbows down, not the hands.'),
    M('Wide-grip lat pulldown', 'Vertical_Pull', 'Lat pulldown machine + wide bar', 'machine', 'A wide grip biases the upper lats. Stop the bar at the collarbone.'),
    M('Underhand lat pulldown', 'Vertical_Pull', 'Lat pulldown machine + straight bar', 'machine', 'Underhand grip with more biceps help, so you can usually lift more.'),
    M('Neutral-grip pulldown', 'Vertical_Pull', 'Lat pulldown machine + V-handle', 'machine', 'A palms-in grip that is usually kinder on the shoulders and elbows.'),
    M('Single-arm lat pulldown', 'Vertical_Pull', 'Cable + single handle', 'cable', 'Each side works alone, with a longer stretch than a two-handed pulldown.'),
    M('Straight-arm pulldown', 'Vertical_Pull', 'Cable + straight bar', 'cable', 'Lats without the biceps helping. Keep the arms straight and the ribs down.'),
    // Quad
    M('Squat', 'Quad', 'Barbell + rack', 'barbell', 'The main lower-body lift. Brace before the descent and keep the whole foot planted.'),
    M('Front squat', 'Quad', 'Barbell + rack', 'barbell', 'More quad and upper back than a back squat, and it forces an upright torso.'),
    M('Pause squat', 'Quad', 'Barbell + rack', 'barbell', 'A pause in the bottom position builds strength out of the hole. Use a lighter load than a normal squat.'),
    M('Box squat', 'Quad', 'Barbell + box', 'barbell', 'Sitting back to a box trains the hips and sets the depth.'),
    M('Smith machine squat', 'Quad', 'Smith machine', 'barbell', 'A fixed bar path lets you put the feet forward and load the quads.'),
    M('Smith squat to box', 'Quad', 'Smith machine + box', 'barbell', 'Depth is set by the box height.'),
    M('Goblet squat', 'Quad', 'One dumbbell', 'dumbbell', 'A counterbalanced squat that teaches depth and an upright torso.'),
    M('Leg press', 'Quad', 'Leg press machine', 'machine', 'Heavy quad and glute loading with the back supported. Keep the hips down.'),
    M('Single-leg leg press', 'Quad', 'Leg press machine', 'machine', 'Each leg works alone, so a weaker side shows up.'),
    M('Hack squat', 'Quad', 'Hack squat machine', 'machine', 'The hardest quad loading available with the torso supported.'),
    M('Leg extension', 'Quad', 'Leg extension machine', 'machine', 'Isolates the quads, including the rectus femoris that squats train poorly.'),
    M('Bulgarian split squat', 'Quad', 'Dumbbells + bench', 'dumbbell', 'Single-leg quad and glute work. Lean forward slightly to bias the glutes.'),
    M('Split squat', 'Quad', 'Dumbbells', 'dumbbell', 'Single-leg quad and glute work from a fixed stance.'),
    M('Reverse lunge', 'Quad', 'Dumbbells', 'dumbbell', 'Easier on the knees than a forward lunge, because the shin stays upright.'),
    M('Walking lunge', 'Quad', 'Dumbbells', 'dumbbell', 'Single-leg work that also trains balance. Take long steps for more glute.'),
    M('Step-up', 'Quad', 'Dumbbells + box', 'dumbbell', 'Single-leg work through a short range. Drive through the heel of the top foot.'),
    // Hinge and hamstring
    M('Deadlift', 'Hinge_Hamstring', 'Barbell', 'barbell', 'The main hinge lift. Take the slack out of the bar before you pull.'),
    M('Trap bar deadlift', 'Hinge_Hamstring', 'Trap bar', 'barbell', 'A neutral grip and an easier setup, with more quad than a straight bar.'),
    M('Deficit deadlift', 'Hinge_Hamstring', 'Barbell + plate', 'barbell', 'Standing on a plate lengthens the pull and builds strength off the floor.'),
    M('Romanian deadlift', 'Hinge_Hamstring', 'Barbell', 'barbell', 'Hip extension only, so pair it with a knee flexion exercise.'),
    M('DB stiff-leg deadlift', 'Hinge_Hamstring', 'Dumbbells', 'dumbbell', 'A straighter-leg hinge that loads the hamstrings at a long length.'),
    M('Single-leg RDL', 'Hinge_Hamstring', 'Dumbbells', 'dumbbell', 'A single-leg hinge for the hamstrings and balance. Keep the hips square.'),
    M('Good morning', 'Hinge_Hamstring', 'Barbell + rack', 'barbell', 'A hinge with the bar on your back. Go light, because it loads the lower back hard.'),
    M('Seated leg curl', 'Hinge_Hamstring', 'Seated leg curl machine', 'machine', 'The knee flexion that a Romanian deadlift never gives you.'),
    M('Lying leg curl', 'Hinge_Hamstring', 'Lying leg curl machine', 'machine', 'Knee flexion with the hips open, so the hamstrings are less stretched than in the seated version.'),
    M('Nordic curl', 'Hinge_Hamstring', 'Anchored pad', 'bodyweight', 'Eccentric hamstring work that protects against strains. Start with a few slow reps.'),
    M('45° back extension', 'Hinge_Hamstring', 'Back extension bench', 'belt', 'Only needed if the lower back limits your squat or pull.'),
    M('Cable pull-through', 'Hinge_Hamstring', 'Cable + rope', 'cable', 'A light hinge pattern that keeps tension on the glutes and hamstrings.'),
    // Glute
    M('Barbell hip thrust', 'Glute', 'Barbell + bench', 'barbell', 'The heaviest glute loading available. Tuck the chin and finish with the ribs down.'),
    M('Hip thrust machine', 'Glute', 'Hip thrust machine', 'machine', 'The same movement as the barbell version, with an easier setup.'),
    M('Glute bridge', 'Glute', 'Mat', 'bodyweight', 'A light hip extension that works as a warm-up or a high-rep finisher.'),
    M('Cable glute kickback', 'Glute', 'Cable + ankle strap', 'cable', 'Glute isolation. Keep the lower back still.'),
    M('Banded lateral walk', 'Glute', 'Resistance band', 'band', 'Glute medius work that is easy to recover from.'),
    M('Abduction machine', 'Glute', 'Hip abduction machine', 'machine', 'Glute medius and minimus, which stabilise the hip in a squat.'),
    M('Hip adduction machine', 'Glute', 'Hip adduction machine', 'machine', 'Adductors, which squat depth leans on.'),
    // Calf
    M('Standing calf raise', 'Calf', 'Standing calf raise machine', 'machine', 'A full stretch at the bottom and a pause at the top.'),
    M('Seated calf raise', 'Calf', 'Seated calf raise machine', 'machine', 'Soleus bias, because the knee is bent.'),
    M('Smith calf raise', 'Calf', 'Smith machine + step', 'barbell', 'Plate-loaded, so it steps in plates like a barbell.'),
    M('Leg press calf raise', 'Calf', 'Leg press machine', 'machine', 'Heavy calf work on the leg press you are already using.'),
    M('DB calf raise', 'Calf', 'Dumbbells + step', 'dumbbell', 'One side at a time with a dumbbell, on a step for the full stretch.'),
    M('Single-leg calf raise', 'Calf', 'Step', 'bodyweight', 'Bodyweight calf work with a full stretch. Move to a dumbbell once it gets easy.'),
    // Core
    M('Cable crunch', 'Core', 'Cable + rope', 'cable', 'Load it and progress it like any other lift.'),
    M('Ab crunch machine', 'Core', 'Ab crunch machine', 'machine', 'A loaded crunch on a fixed path that is easy to progress.'),
    M('Hanging knee raise', 'Core', 'Pull-up bar', 'belt', 'Hanging also works grip and shoulders. Hold a dumbbell between the feet once 15 reps is easy.'),
    M('Hanging leg raise', 'Core', 'Pull-up bar', 'belt', 'A harder version of the knee raise, with straight legs.'),
    M("Captain's chair knee raise", 'Core', "Captain's chair", 'bodyweight', 'Back supported, so easier than hanging and a different exercise rather than a regression.'),
    M('Ab wheel rollout', 'Core', 'Ab wheel', 'bodyweight', 'Anti-extension trunk work. Stop before the lower back sags.'),
    M('Pallof press', 'Core', 'Cable + single handle', 'cable', 'Anti-rotation bracing. Keep the hips and shoulders square.'),
    M('Cable woodchop', 'Core', 'Cable + single handle', 'cable', 'Rotational trunk work, high to low or low to high.'),
    M('Front plank', 'Core', 'Mat', 'bodyweight', 'Bracing work, not growth work.'),
    M('Side plank', 'Core', 'Mat', 'bodyweight', 'Trains the obliques and the hip stabilisers that keep the trunk level.'),
    M('Dead bug', 'Core', 'Mat', 'bodyweight', 'Bracing with the ribs down, the control that heavy lifts need.'),
    // Arms
    M('EZ-bar curl', 'Arms', 'EZ bar', 'barbell', 'A semi-supinated grip that is easier on the wrists than a straight bar.'),
    M('EZ-bar preacher curl', 'Arms', 'EZ bar + preacher bench', 'barbell', 'The upper arm is supported, so there is no swinging. Lower slowly.'),
    M('Reverse EZ-bar curl', 'Arms', 'EZ bar', 'barbell', 'An overhand grip that trains the forearms and brachioradialis.'),
    M('DB curl', 'Arms', 'Dumbbells', 'dumbbell', 'Each arm works alone, and the wrist can rotate freely.'),
    M('Incline DB curl', 'Arms', 'Dumbbells + incline bench', 'dumbbell', 'The long head of the biceps at a full stretch.'),
    M('DB hammer curl', 'Arms', 'Dumbbells', 'dumbbell', 'Brachialis and brachioradialis bias.'),
    M('Preacher curl machine', 'Arms', 'Preacher curl machine', 'machine', 'The upper arm is fixed, so there is no swinging.'),
    M('Cable curl', 'Arms', 'Cable + straight bar', 'cable', 'Constant tension, including at the top where dumbbells go slack.'),
    M('Cable rope hammer curl', 'Arms', 'Cable + rope', 'cable', 'A hammer grip with constant tension.'),
    M('Bayesian cable curl', 'Arms', 'Cable + single handle', 'cable', 'The arm is behind the body, so the biceps are stretched under load.'),
    M('Triceps pushdown', 'Arms', 'Cable + straight bar', 'cable', 'Easy to load in small steps, and any attachment works.'),
    M('Single-arm triceps pushdown', 'Arms', 'Cable + single handle', 'cable', 'Each side works alone, so the weaker arm gets equal work.'),
    M('Overhead cable extension', 'Arms', 'Cable + rope', 'cable', 'The long head, which pressing never trains under stretch.'),
    M('Cross-body cable extension', 'Arms', 'Cable + single handle', 'cable', 'The long head of the triceps, one side at a time.'),
    M('EZ-bar skull crusher', 'Arms', 'EZ bar + bench', 'barbell', 'Heavy triceps work. Lower to just behind the head for more stretch.'),
    M('DB skull crusher', 'Arms', 'Dumbbells + bench', 'dumbbell', 'Each arm works alone, which is kinder on the elbows than a bar.'),
    M('DB overhead extension', 'Arms', 'One dumbbell', 'dumbbell', 'The long head of the triceps under stretch, with two hands on one dumbbell.'),
    M('Triceps extension machine', 'Arms', 'Triceps extension machine', 'machine', 'A fixed path that is easy to load.'),
    M('Wrist curl', 'Arms', 'Dumbbells + bench', 'dumbbell', 'Forearm flexors, useful if grip limits your deadlift.'),
    // Conditioning
    M('Rower intervals', 'Conditioning', 'Rower', 'cardio', 'Full-body work with no impact.'),
    M('Ski erg', 'Conditioning', 'Ski erg', 'cardio', 'Easier on the legs than a rower, so a good choice before a squat or deadlift day.'),
    M('Bike intervals', 'Conditioning', 'Exercise bike', 'cardio', 'Low impact, so it is easy to recover from.'),
    M('Cross trainer intervals', 'Conditioning', 'Cross trainer', 'cardio', 'Low-impact conditioning that is easy to recover from.'),
    M('Stair climber', 'Conditioning', 'Stair climber', 'cardio', 'Steady lower-body conditioning. Stand tall instead of leaning on the rails.'),
    M('Treadmill intervals', 'Conditioning', 'Treadmill', 'cardio', 'Short hard efforts with walking recoveries.'),
    M('Incline treadmill walk', 'Conditioning', 'Treadmill', 'cardio', 'Zero impact, and good on a rest day.'),
    M('Sled push', 'Conditioning', 'Sled', 'barbell', 'Leg drive with almost no eccentric load, so it conditions without much soreness.'),
    M('Battle rope waves', 'Conditioning', 'Battle rope', 'bodyweight', 'Upper-body and trunk conditioning with no impact.'),
    M('KB swing', 'Conditioning', 'Kettlebells', 'kettlebell', 'Hip-hinge power that doubles as conditioning.'),
    M('Farmer carry', 'Conditioning', 'Heavy dumbbells', 'dumbbell', 'Grip, traps and trunk under load. Walk tall.'),
    M('Suitcase carry', 'Conditioning', 'One heavy dumbbell', 'dumbbell', 'One side only, so the trunk fights the lean.'),
    M('Trap bar carry', 'Conditioning', 'Trap bar', 'barbell', 'A heavy carry with a neutral grip.'),
    // Power
    M('Hang power clean', 'Power', 'Barbell', 'barbell', 'Fast and light. Stop while the bar is still moving quickly, and never take it near failure.'),
    M('Box jump', 'Power', 'Plyo box', 'bodyweight', 'Step down, do not jump down. Stop when the jumps get slower.'),
    M('Jump squat', 'Power', 'No equipment', 'bodyweight', 'Fast, light jumps from a quarter squat. Stop when the height drops.'),
    M('Broad jump', 'Power', 'No equipment', 'bodyweight', 'Horizontal power. Stick each landing and reset.'),
    M('Medicine ball slam', 'Power', 'Medicine ball', 'bodyweight', 'Full-body power with no eccentric load. Slam it hard and catch it on the bounce.')
  ];


  // Each exercise's own rep scheme: [bottom, top, RIR]. When an exercise changes in a slot (a swap
  // on Today, a pick in Block), the slot takes the new exercise's scheme, not the old one's: a
  // hammer curl swapped onto a lateral raise's slot used to keep the raise's 15-20. A plan slot
  // uses its exercise's scheme too (checked by tests/engine.test.mjs).
  //
  // What the evidence supports, and so the rules the table follows:
  //  - Growth is much the same anywhere from about 6 to 30 reps when the set ends near failure
  //    (Schoenfeld et al. 2017 meta-analysis), and no muscle group has been shown to need its own
  //    range. So the range is set by the exercise, not the muscle.
  //  - Very light work grows less (Lasevicius et al. 2018: 20% of 1RM grew less than 40-80%, which
  //    were alike), and reps in reserve is judged worst on long, light sets. So nothing for size goes
  //    past 20.
  //  - Strength favours heavy loads, which is the main lifts' job. Their variants (squat, press and
  //    deadlift kinds, Pendlay row, push press) and the Nordic curl may go below 6. Power work stays
  //    at 3-5 reps, three or more short of failure, so every rep is fast.
  //  - Heavy compounds sit lower, because on a long set breathing, grip or the lower back gives out
  //    before the muscle the set is for (the RDL, stiff-leg deadlift, lunges). Machines, cables and
  //    isolation go higher, where the target muscle is what fails.
  //  - Wide enough that the next dumbbell, plate or pin still lands inside the range (at least three
  //    reps, except heavy work starting at 8 or fewer).
  // Timed and carried work (planks, conditioning) has no rep scheme, so a slot keeps its own numbers.
  var SCHEMES = {
    // horizontal push
    'Bench press': [6, 10, 2], 'Incline bench': [6, 8, 3], 'Close-grip bench press': [6, 10, 2],
    'Cable fly': [12, 15, 1], 'High-to-low cable fly': [12, 15, 1], 'Low-to-high cable fly': [12, 15, 1],
    'DB fly': [10, 15, 1], 'Pec fly machine': [12, 15, 1], 'DB bench press': [8, 12, 2], 'Incline DB press': [8, 12, 2],
    'Machine chest press': [8, 12, 1], 'Machine incline press': [8, 12, 1], 'Cable chest press': [10, 15, 1],
    'Smith machine bench press': [6, 10, 2], 'Smith machine incline press': [6, 10, 2], 'Push-up': [10, 20, 1], 'Weighted dip': [6, 10, 1],
    // vertical push
    'Overhead press': [5, 8, 2], 'Push press': [3, 6, 2], 'Seated DB shoulder press': [8, 12, 2], 'Standing DB shoulder press': [8, 12, 2],
    'Arnold press': [8, 12, 2], 'Machine shoulder press': [8, 12, 1], 'Smith machine shoulder press': [6, 10, 2],
    'DB lateral raise': [12, 20, 1], 'Machine lateral raise': [12, 20, 1], 'Cable lateral raise': [15, 20, 1],
    // horizontal pull
    'Chest-supported row': [8, 10, 2], 'Seated cable row': [12, 15, 2], 'Wide-grip cable row': [10, 15, 2], 'Single-arm cable row': [10, 15, 1],
    'Chest-supported DB row': [8, 12, 2], 'One-arm DB row': [8, 12, 2], 'T-bar row': [8, 12, 2], 'Barbell row': [6, 10, 2], 'Pendlay row': [5, 8, 2],
    'Machine row': [10, 15, 1], 'Inverted row': [8, 15, 1], 'Cable face pull': [15, 20, 1], 'DB rear delt fly': [15, 20, 1],
    'Rear delt machine': [15, 20, 1], 'Reverse cable fly': [15, 20, 1], 'Band pull-apart': [15, 20, 1],
    // vertical pull
    'Weighted chin-up': [6, 8, 1], 'Weighted pull-up': [6, 8, 1], 'Chin-up': [6, 10, 1], 'Pull-up': [6, 10, 1], 'Lat pulldown': [8, 12, 1],
    'Wide-grip lat pulldown': [10, 15, 1], 'Underhand lat pulldown': [8, 12, 1], 'Neutral-grip pulldown': [12, 15, 1],
    'Single-arm lat pulldown': [10, 15, 1], 'Straight-arm pulldown': [12, 15, 1],
    // quad
    'Squat': [5, 8, 2], 'Front squat': [5, 8, 2], 'Pause squat': [4, 6, 2], 'Box squat': [5, 8, 2], 'Smith machine squat': [8, 12, 2],
    'Smith squat to box': [8, 12, 2], 'Goblet squat': [10, 15, 2], 'Leg press': [10, 15, 2], 'Single-leg leg press': [10, 15, 2],
    'Hack squat': [8, 12, 2], 'Leg extension': [15, 20, 1], 'Bulgarian split squat': [8, 12, 2], 'Split squat': [8, 12, 2],
    'Reverse lunge': [8, 12, 2], 'Walking lunge': [8, 12, 2], 'Step-up': [8, 12, 2],
    // hinge and hamstrings
    'Deadlift': [3, 6, 2], 'Trap bar deadlift': [5, 8, 2], 'Deficit deadlift': [3, 6, 2], 'Romanian deadlift': [8, 12, 2],
    'DB stiff-leg deadlift': [8, 12, 2], 'Single-leg RDL': [8, 12, 2], 'Good morning': [8, 12, 3], 'Seated leg curl': [10, 15, 1],
    'Lying leg curl': [10, 15, 1], 'Nordic curl': [4, 8, 1], '45° back extension': [10, 15, 1], 'Cable pull-through': [12, 15, 1],
    // glutes
    'Barbell hip thrust': [8, 12, 2], 'Hip thrust machine': [10, 15, 1], 'Glute bridge': [12, 20, 1], 'Cable glute kickback': [12, 15, 1],
    'Banded lateral walk': [15, 20, 1], 'Abduction machine': [15, 20, 1], 'Hip adduction machine': [12, 15, 1],
    // calves
    'Standing calf raise': [10, 15, 1], 'Seated calf raise': [12, 20, 1], 'Smith calf raise': [10, 15, 1], 'Leg press calf raise': [12, 15, 1],
    'DB calf raise': [12, 20, 1], 'Single-leg calf raise': [12, 20, 1],
    // core (the planks are timed, so they have none)
    'Cable crunch': [12, 15, 1], 'Ab crunch machine': [12, 15, 1], 'Hanging knee raise': [10, 15, 1], 'Hanging leg raise': [8, 15, 1],
    "Captain's chair knee raise": [10, 15, 1], 'Ab wheel rollout': [8, 12, 2], 'Pallof press': [10, 15, 2], 'Cable woodchop': [10, 15, 1], 'Dead bug': [8, 12, 2],
    // arms
    'EZ-bar curl': [8, 12, 1], 'EZ-bar preacher curl': [8, 12, 1], 'Reverse EZ-bar curl': [10, 15, 1], 'DB curl': [8, 12, 1], 'Incline DB curl': [8, 12, 1],
    'DB hammer curl': [10, 15, 1], 'Preacher curl machine': [10, 15, 1], 'Cable curl': [10, 15, 1], 'Cable rope hammer curl': [10, 15, 1],
    'Bayesian cable curl': [10, 15, 1], 'Triceps pushdown': [10, 15, 1], 'Single-arm triceps pushdown': [12, 15, 1],
    'Overhead cable extension': [12, 15, 1], 'Cross-body cable extension': [12, 15, 1], 'EZ-bar skull crusher': [8, 12, 1],
    'DB skull crusher': [8, 12, 1], 'DB overhead extension': [10, 15, 1], 'Triceps extension machine': [10, 15, 1], 'Wrist curl': [15, 20, 1],
    // power: low reps, far from failure, so every rep stays fast
    'Hang power clean': [3, 5, 3], 'Box jump': [3, 5, 3], 'Jump squat': [3, 5, 3], 'Broad jump': [3, 5, 3], 'Medicine ball slam': [5, 8, 3]
  };

  var GROUPS = ['Horizontal_Push', 'Vertical_Push', 'Horizontal_Pull', 'Vertical_Pull',
    'Quad', 'Hinge_Hamstring', 'Glute', 'Calf', 'Core', 'Arms', 'Conditioning', 'Power'];

  var wave = function () { return { kind: 'wave' }; };
  var pct = function (lift, p) { return { kind: 'pctTM', lift: lift, pct: p }; };
  var kgs = function (n) { return { kind: 'weight', kg: n }; };

  // reps is a [bottom, top] range: the weight goes up only once every set
  // reaches the top at the target RIR (double progression, see app.js).
  //
  // Every accessory is a fixed weight, blank in the template. A blank weight is
  // filled when a block is brought across from the earlier app (from what was last lifted),
  // or from the first full session of an exercise that has no history; after that
  // it is a number in the plan, which goes up by itself and can be typed over in
  // Block. There is no "your call".
  function acc(id, movement, sets, reps, rir, note) {
    return { id: id, kind: 'accessory', movement: movement, load: kgs(null), sets: sets, reps: reps[0], repsTop: reps[1], rir: rir, note: note || '' };
  }

  // The block. Day 1 is the squat and overhead press day; Day 2 is bench with
  // a pull in the main work; Day 3 is the deadlift. Each slot's reason is in
  // its note or the comment above it.
  var DAYS = [
    {
      name: 'Day 1',
      slots: [
        { id: 'main', kind: 'main', movement: 'Squat', load: wave() },
        { id: 'main2', kind: 'main', movement: 'Overhead press', load: wave(),
          note: 'The second main lift, after the squat, with its own wave and AMRAP.' },
        // Three sets of 8-12, was four of 10-12: Day 1 already carries two main lifts,
        // the deadlift is on Day 3, and long barbell RDL sets fail on grip and back
        // position before the hamstrings. A wider range also absorbs a 2.5 kg jump.
        acc('a1', 'Romanian deadlift', 3, [8, 12], 2, 'Hamstrings at long length. Kept two short of failure, as Day 3 is the deadlift.'),
        acc('a2', 'Seated cable row', 3, [12, 15], 2, 'Day 1 has no other pull, so this balances the pressing.'),
        // No hack squat: with the press now a second main lift, Day 1 runs long
        // and it was the slot that got dropped. The squat, leg extension and
        // the deadlift's quad work cover the legs.
        acc('a4', 'Cable lateral raise', 3, [15, 20], 1, 'Side delts. The cable keeps tension at the bottom, where a dumbbell goes slack.'),
        acc('a5', 'Neutral-grip pulldown', 3, [12, 15], 1, 'The second vertical pull of the week, two days from the chin-up, with a different grip.')
      ]
    },
    {
      name: 'Day 2',
      slots: [
        { id: 'main', kind: 'main', movement: 'Bench press', load: wave() },
        { id: 'support', kind: 'support', movement: 'Chest-supported row', load: kgs(null), sets: 4, reps: 8, repsTop: 10, rir: 2,
          note: 'A pull in the main work, on fresh tissue, with no load on the lower back. It goes up when all four sets reach 10.' },
        // The machine in place of the cable fly and the rear delt machine in place
        // of the face pull: the two substitutions that were made in practice, and
        // both load more consistently.
        acc('a1', 'Pec fly machine', 3, [12, 15], 1, 'Chest at length after the bench. Control the stretch; do not bounce out of it.'),
        // 12-20, was 15-20: the next dumbbell is 2 kg, a big share of a light one, and
        // reps fall well below 15 when you go up. A wider range absorbs the jump.
        acc('a2', 'DB lateral raise', 3, [12, 20], 1, 'Side delts. The range is wide because the next dumbbell is a big jump on a light weight.'),
        acc('a3', 'Rear delt machine', 3, [15, 20], 1, 'Rear delts and upper back, to balance the week of pressing.'),
        acc('a4', 'Overhead cable extension', 3, [12, 15], 1, 'The long head of the triceps, in the stretch the bench never reaches.'),
        // Replaces the hanging knee raise, which could never progress: it was
        // logged at 20 reps with no weight, and a step needs a weight to add to.
        // The cable crunch on Day 3 keeps direct trunk flexion in the week.
        acc('a5', 'DB hammer curl', 3, [10, 15], 1, 'Brachialis and forearm, and a second biceps session a week. The EZ-bar curl is on Day 3.')
      ]
    },
    {
      name: 'Day 3',
      slots: [
        { id: 'main', kind: 'main', movement: 'Deadlift', load: wave() },
        // Null until the block starts, when it is filled from what was being
        // lifted; blank means "enter it and it carries forward".
        { id: 'support', kind: 'support', movement: 'Incline bench', load: kgs(null), sets: 4, reps: 6, repsTop: 8, rir: 3,
          note: 'Upper chest. Kept three short of failure, after the bench day. It goes up when all four sets reach 8.' },
        { id: 'a1', kind: 'accessory', movement: 'Weighted chin-up', load: { kind: 'bodyweight', added: 0 }, sets: 4, reps: 6, repsTop: 8, rir: 1,
          note: 'Your loaded vertical pull. The belt weight goes up when all four sets reach 8.' },
        acc('a2', 'Leg extension', 3, [15, 20], 1, 'The squat trains the rectus femoris poorly, as it is shortened at the hip.'),
        // 10-15, was 10-12: two reps of headroom is too narrow for a stack whose pins
        // are a big share of a hamstring curl's weight.
        acc('a3', 'Seated leg curl', 3, [10, 15], 1, 'Knee flexion to pair with the RDL. Seated works the hamstrings longer than lying.'),
        // 8-12, was 12-15: the heavier biceps day (the hammer curl on Day 2 is the lighter
        // one), and a 2.5 kg jump on a curl needs room below the top to land in.
        acc('a4', 'EZ-bar curl', 3, [8, 12], 1, 'The heavier biceps day. Elbows still, and lower it under control.'),
        acc('a5', 'Cable crunch', 3, [12, 15], 1, 'Weighted trunk flexion. Curl the ribs down to the hips; the arms only hold the rope.')
      ]
    }
  ];

  // ---------------------------------------------------------------- days and session length
  // The athlete chooses how many days a week (2, 3 or 4) and how long a session can be. The main
  // lifts are the method and are never cut: each is trained once a week with its own wave and
  // AMRAP. Two days put two main lifts on each day; three days is the block above; four days give
  // each main lift a day of its own. The accessories are then fitted to the time (engine.js,
  // buildPlan), in a fixed order: pair isolation work into supersets, cut priority 3, trim
  // priority 2 to two sets, cut priority 2, trim priority 1 to two sets, cut priority 1.

  // Each accessory's job. p 1 supports the main lifts, 2 is general muscle, 3 is finishing work.
  // kind decides which pairs sit well in a superset; compound work is never put in one.
  // An exercise swapped in that is not here takes p 2 and a kind from its group (engine roleOf).
  var ROLES = {
    'Romanian deadlift': { p: 1, kind: 'ham', compound: true },
    'Chest-supported row': { p: 1, kind: 'pull', compound: true },
    'Incline bench': { p: 1, kind: 'push', compound: true },
    'Weighted chin-up': { p: 1, kind: 'pull', compound: true },
    'Seated cable row': { p: 2, kind: 'pull' },
    'Neutral-grip pulldown': { p: 2, kind: 'pull' },
    'Pec fly machine': { p: 2, kind: 'push' },
    'Leg extension': { p: 2, kind: 'quad' },
    'Seated leg curl': { p: 2, kind: 'ham' },
    'Overhead cable extension': { p: 2, kind: 'tri' },
    'Cable crunch': { p: 2, kind: 'core' },
    'Cable lateral raise': { p: 3, kind: 'delt' },
    'DB lateral raise': { p: 3, kind: 'delt' },
    'Rear delt machine': { p: 3, kind: 'reardelt' },
    'EZ-bar curl': { p: 3, kind: 'bi' },
    'DB hammer curl': { p: 3, kind: 'bi' }
  };
  // A muscle group's kind, for an exercise with no role above.
  var GROUP_KIND = { Horizontal_Push: 'push', Vertical_Push: 'delt', Horizontal_Pull: 'pull', Vertical_Pull: 'pull',
    Quad: 'quad', Hinge_Hamstring: 'ham', Glute: 'ham', Calf: 'calf', Core: 'core', Arms: 'bi', Conditioning: 'cond', Power: 'power' };
  // Kinds that make a good superset: different muscles, little shared fatigue.
  var PAIRS = [['pull', 'push'], ['quad', 'ham'], ['bi', 'tri'], ['delt', 'core'], ['delt', 'bi'], ['reardelt', 'tri'],
    ['delt', 'ham'], ['reardelt', 'push'], ['core', 'pull'], ['core', 'quad'], ['delt', 'pull'], ['bi', 'push'], ['tri', 'pull'], ['calf', 'pull'], ['calf', 'push']];

  // Two and four days. Every main lift once a week; the accessories of the block above shared out
  // so each day works different muscles. The three-day plan is DAYS itself. On these layouts the
  // slot ids are the exercise's own (below), so a swap or a reorder can follow it from one block
  // to the next; the three-day plan keeps DAYS's ids.
  var LAYOUT_IDS = {
    'Romanian deadlift': 'rdl', 'Chest-supported row': 'row', 'Incline bench': 'incline', 'Weighted chin-up': 'chin',
    'Seated cable row': 'crow', 'Neutral-grip pulldown': 'pulldown', 'Pec fly machine': 'fly', 'Leg extension': 'legext',
    'Seated leg curl': 'legcurl', 'Overhead cable extension': 'ohext', 'Cable crunch': 'crunch', 'Cable lateral raise': 'clat',
    'DB lateral raise': 'dblat', 'Rear delt machine': 'rdelt', 'EZ-bar curl': 'ezcurl', 'DB hammer curl': 'hammer'
  };
  var LAYOUTS = {
    2: [
      { name: 'Day 1', mains: ['Squat', 'Bench press'],
        acc: ['Chest-supported row', 'Seated leg curl', 'Pec fly machine', 'Overhead cable extension', 'Cable lateral raise', 'DB hammer curl'] },
      { name: 'Day 2', mains: ['Deadlift', 'Overhead press'],
        acc: ['Weighted chin-up', 'Incline bench', 'Leg extension', 'Cable crunch', 'Rear delt machine', 'EZ-bar curl'] }
    ],
    4: [
      { name: 'Day 1', mains: ['Squat'], acc: ['Romanian deadlift', 'Leg extension', 'Seated leg curl', 'Cable lateral raise'] },
      { name: 'Day 2', mains: ['Bench press'], acc: ['Chest-supported row', 'Pec fly machine', 'Rear delt machine', 'Overhead cable extension'] },
      { name: 'Day 3', mains: ['Deadlift'], acc: ['Weighted chin-up', 'Seated cable row', 'EZ-bar curl', 'Cable crunch'] },
      { name: 'Day 4', mains: ['Overhead press'], acc: ['Incline bench', 'Neutral-grip pulldown', 'DB lateral raise', 'DB hammer curl'] }
    ]
  };

  // The session lengths offered for each number of days, in minutes; 0 is no limit, the plan in
  // full. Two days need at least 75 (two main lifts a day); three days at 45 cannot fit Day 1, and
  // 60 runs a few minutes over in weeks 13-16 (shown as tight); four days fit every length.
  var SESSION = {
    options: { 2: [75, 90], 3: [60, 75, 90, 0], 4: [45, 60, 75, 90] },
    tight: { 3: [60] },
    recommended: { days: 3, minutes: 75 }
  };

  // The time model, in minutes, set so the full three-day Day 1 in week 1 comes to about 90
  // minutes, which is what it takes in the gym. A main lift: setting up, two warm-ups, a minute a
  // set and three minutes' rest between sets (training with a partner, one lifts while the other
  // rests). An accessory: setting up, a minute and a quarter a set, two minutes' rest. A superset
  // takes both exercises' sets with one rest between rounds.
  var TIME = { general: 5, mainSetup: 2, warmup: 2, warmups: 2, mainSet: 1, mainRest: 3,
    accSetup: 2, accSet: 1.25, accRest: 2, ssSetup: 3 };

  return {
    id: 'jg-v3-block',
    name: '16-Week Block',
    // The full method: four waves of four weeks. The workbook stopped at three
    // waves, which drops the 3s wave — the one that turns the accumulated work
    // into a heavy single-digit top set.
    weeks: 16,
    waveSlots: ['10s', '8s', '5s', '3s'],
    days: DAYS,
    movements: MOVEMENTS,
    groups: GROUPS,
    equipment: EQUIP,
    weekOverrides: {},
    // The template a following cycle starts from. The same block again: the
    // first thing to change between cycles is the training maxes, not the plan.
    nextCycle: { days: DAYS, weekOverrides: {} },
    schemes: SCHEMES,
    roles: ROLES, groupKind: GROUP_KIND, pairs: PAIRS, layouts: LAYOUTS, layoutIds: LAYOUT_IDS,
    session: SESSION, time: TIME,
    // Volume scaling for everything except the main lift, whose wave table
    // already varies. Realization keeps the full sets: it was cut to
    // two thirds to leave him fresh for the AMRAP, but the AMRAP comes first in the
    // session, so the cut bought nothing for it and left the day too light to train.
    // The %TM supports this was also for are fixed weights in this block.
    phaseRules: {
      // Half, not a third: the main lift already carries the deload's real job
      // (3 sets at 40-60%, down in both volume and intensity). Cable/machine
      // accessories cost little systemically, so cutting a 3-set slot to a
      // single set removed the stimulus rather than reducing it.
      Deload: { scale: 1 / 2 }
    },
    defaults: {
      lifts: [
        { name: 'Squat', tm: 100, inc: 2.5 },
        { name: 'Bench press', tm: 70, inc: 1.25 },
        { name: 'Deadlift', tm: 120, inc: 2.5 },
        { name: 'Overhead press', tm: 45, inc: 1.25 }
      ],
      rounding: 2.5,
      unit: 'kg',
      // The smallest jump each kind of equipment allows, in the unit above.
      // Defaults assume 1.25 kg plates, 2 kg dumbbell steps, and machines with
      // 2.5 lb (~1.13 kg) add-ons — set them to whatever your gym actually has.
      // band, bodyweight and cardio have no weight to add, so they have no
      // default and only progress if a step is typed against the exercise.
      increments: {
        barbell: 2.5,
        dumbbell: 2,
        machine: 1.13,
        cable: 1.13,
        belt: 1.25,
        kettlebell: 4
      },
      // The same, for someone who picks pounds in the set-up: 2.5 lb plates each side, 5 lb between
      // dumbbells, 2.5 lb stack add-ons. The increments per rep are the method's in pounds.
      lb: {
        rounding: 5,
        lifts: [{ name: 'Squat', inc: 5 }, { name: 'Bench press', inc: 2.5 }, { name: 'Deadlift', inc: 5 }, { name: 'Overhead press', inc: 2.5 }],
        increments: { barbell: 5, dumbbell: 5, machine: 2.5, cable: 2.5, belt: 2.5, kettlebell: 10 }
      },
      bodyweight: 80,
      maintenance: 2500,
      surplus: 300
    }
  };
});
