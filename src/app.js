/* Validus Training — UI and state. All maths lives in engine.js.
 * The build injects window.JG_CONFIG: the storage key, the name, the backup file name. The app
 * reads and writes that one key and nothing else, and restores only its own backups. */
(function () {
  'use strict';

  var E = window.JG2;
  var P0 = window.JG2Programme;
  var CFG = window.JG_CONFIG || {};
  // Its own storage key: the only one this app ever writes.
  var KEY = CFG.key || 'validus-v1';
  // Feature switches, all on in this app. They are kept as names because they say, where they
  // are used, which behaviour a branch belongs to.
  var ONBOARDING = true;   // the start screen, test week, results and starting a cycle
  var PLATES = true;       // the plate calculator
  var FIXED_WEIGHTS = true; // every exercise on a fixed weight; a blank one adopts what was lifted
  var V3_LOGGING = true;   // the action bar steps aside while a set is entered; a set starts at the last set's weight

  /* ---------------- state ---------------- */

  function defaultState() {
    return {
      version: 2,
      // Which app wrote this state: an Import JSON of any other app's file is refused.
      app: CFG.app || 'validus',
      // A new block starts on a set-up screen.
      started: false,
      settings: {
        rounding: P0.defaults.rounding, unit: P0.defaults.unit,
        increments: JSON.parse(JSON.stringify(P0.defaults.increments)),
        bodyweight: P0.defaults.bodyweight,
        maintenance: P0.defaults.maintenance, surplus: P0.defaults.surplus,
        // How many days a week and how long a session can be (minutes; 0 is no limit, the plan in
        // full). Chosen on the start card; the block is built from them when it starts.
        days: P0.session.recommended.days, minutes: P0.session.recommended.minutes
      },
      lifts: JSON.parse(JSON.stringify(P0.defaults.lifts)),
      // The user's own copy of the programme: template + overrides, not 36 days.
      programme: { days: JSON.parse(JSON.stringify(P0.days)), weekOverrides: JSON.parse(JSON.stringify(P0.weekOverrides)) },
      cursor: { week: 1, day: 0 },
      logs: {},
      tracker: {},
      // Tracker key -> the TM the wave was lifted at, recorded when Apply is
      // clicked. Recomputes always run from this base, so tapping Apply twice
      // (or re-editing the reps later) never compounds — v1 stored preWM on the
      // session log for the same reason.
      trackerBase: {},
      // Highest week that was logged at the last export, and the date of it.
      // Safari can delete a site's stored data after 7 days without a visit,
      // so the app nags once per Realization week until there is a copy.
      backupThrough: 0,
      backupDismissedThrough: 0,
      lastExportAt: null,
      customMovements: [],
      // Movement name -> equipment class, when the built-in classification is
      // wrong for your gym, or for a movement you added yourself.
      equipOverrides: {},
      // Movement name -> its own progression step, set by hand in Library.
      // Beats the equipment class for that one movement.
      movementIncrements: {},
      movementSchemes: {},
      // The 16-week cycle being trained, and every finished one before it,
      // each kept whole ({cycle, endedAt, logs, programme, lifts, tracker,
      // trackerBase}). History reads across them; everything else in the app
      // works on the current cycle's logs and programme.
      cycle: 1,
      archive: [],
      // Results that set the next cycle's starting maxes, by lift:
      // {kg, reps, source} from the test week, an uploaded CSV, or typed in.
      cycleResults: {},
      // {day} while the optional test week before a new cycle is running.
      testWeek: null,
      // "Short on time today": a session's own cut, by "cycle|week|day": {mins, off, sets, ss}.
      short: {},
      ui: { tab: 'today', blockWeek: 1, blockDay: 0 }
    };
  }

  var memoryOnly = false;
  // The saved text, when there is some and it could not be read. While it is set nothing is saved,
  // so the copy on the phone stays exactly as it is until a backup is imported or a fresh start is
  // chosen (it used to be overwritten by the next tap).
  var unread = null;
  // Slot id whose Swap panel is open on Today. Not saved: it is a view state.
  var swapOpen = null;
  // Slot id whose Skip panel is open on Today. View state, like swapOpen.
  var skipOpen = null;
  // Block cards that are expanded, keyed 'day|slot id'. View state; every card starts folded so a
  // day reads as a short list in order. Folded bodies stay in the page, so readSlotEdits() still sees them.
  var blockOpen = {};
  // Slot id just moved on Today, so its More panel stays open for another tap.
  var moveOpen = null;
  // Why an exercise was skipped. Kept short so it is one tap mid-session;
  // the reasons are what the Progress tally groups by.
  var SKIP_REASONS = ['Out of time', 'Too tired', 'Pain or niggle', 'Kit busy', 'Other'];
  // Set by load() when a saved state was read, so the migrations it ran are written back once.
  var loadedSaved = false;
  var state = load();
  // Anything upgrade() filled in on load (a setting added since the data was saved) is written back.
  if (loadedSaved) { save(); }

  function load() {
    var raw = null;
    try {
      raw = localStorage.getItem(KEY);
      // Marked only once the upgrade has worked: a failed load falls back to a fresh state, which
      // must never be written over the saved one.
      if (raw) { var up = upgrade(JSON.parse(raw)); loadedSaved = true; return up; }
      return defaultState();
    } catch (e) { if (raw) { unread = raw; } else { memoryOnly = true; } }
    return defaultState();
  }

  // The plan's own slot for an exercise, from the template (any day), if it has one.
  function templateSlotFor(name) {
    var k = nameKey(name), found = null;
    [P0.days].concat(P0.nextCycle ? [P0.nextCycle.days] : []).forEach(function (days) {
      (days || []).forEach(function (d) {
        d.slots.forEach(function (sl) { if (!found && !isWaveSlot(sl) && nameKey(sl.movement) === k) { found = sl; } });
      });
    });
    return found;
  }

  // An exercise's own rep scheme: the plan's slot for it if the plan has one (its sets and note come
  // too), else the library's scheme for it (P0.schemes, v3 and the machine plan), else null (a
  // timed or carried exercise, or one you added yourself), when the slot keeps its own numbers.
  function exerciseScheme(name) {
    var t = templateSlotFor(name);
    // Numbers typed against the exercise in Library win (state may not exist yet while loading).
    var mine = typeof state !== 'undefined' && state && state.movementSchemes ? ownScheme(name) : null;
    if (mine) { return { sets: t ? t.sets : undefined, reps: mine[0], repsTop: mine[1], rir: mine[2], note: t ? t.note || '' : '' }; }
    if (t && t.repsTop) { return { sets: t.sets, reps: t.reps, repsTop: t.repsTop, rir: t.rir, note: t.note || '' }; }
    var k = nameKey(name), table = P0.schemes || {}, hit = null;
    Object.keys(table).forEach(function (n) { if (!hit && nameKey(n) === k) { hit = table[n]; } });
    return hit ? { reps: hit[0], repsTop: hit[1], rir: hit[2], note: '' } : null;
  }
  // The scheme typed against an exercise in Library, if any: [bottom, top, RIR].
  function ownScheme(name) {
    var k = nameKey(name), hit = null, own = (state && state.movementSchemes) || {};
    Object.keys(own).forEach(function (n) { if (!hit && nameKey(n) === k) { hit = own[n]; } });
    return hit;
  }
  // The scheme an exercise has before anything typed in Library: the plan's slot, else the library's.
  function defaultScheme(name) {
    var t = templateSlotFor(name);
    if (t && t.repsTop) { return [t.reps, t.repsTop, t.rir]; }
    var k = nameKey(name), table = P0.schemes || {}, hit = null;
    Object.keys(table).forEach(function (n) { if (!hit && nameKey(n) === k) { hit = table[n]; } });
    return hit;
  }
  // A new scheme for an exercise, written through the plan: every slot and week holding it that was
  // still on the old scheme takes the new one. A range typed for a week in Block is left alone.
  function propagateScheme(name, from, to) {
    var k = nameKey(name), n = 0, pr = state.programme;
    var same = function (reps, top) { return !!from && reps === from[0] && top === from[1]; };
    (pr.days || []).forEach(function (day) {
      day.slots.forEach(function (sl) {
        if (isWaveSlot(sl)) { return; }
        if (nameKey(sl.movement) === k && same(sl.reps, sl.repsTop)) {
          sl.reps = to[0]; sl.repsTop = to[1]; sl.rir = to[2]; n++;
        }
        Object.keys(pr.weekOverrides || {}).forEach(function (w) {
          var x = (((pr.weekOverrides[w] || {})[day.name] || {}).slots || {})[sl.id];
          if (!x) { return; }
          var holds = x.movement ? nameKey(x.movement) === k : nameKey(sl.movement) === k;
          if (!holds || x.reps === undefined) { return; }
          if (same(x.reps, x.repsTop)) { x.reps = to[0]; x.repsTop = to[1]; x.rir = to[2]; n++; }
        });
      });
    });
    return n;
  }

  // Writes a scheme into a slot or an override patch.
  function applyScheme(target, sc) {
    if (!sc) { return target; }
    if (sc.sets) { target.sets = sc.sets; }
    target.reps = sc.reps; target.repsTop = sc.repsTop;
    if (sc.rir !== undefined) { target.rir = sc.rir; }
    target.note = sc.note || '';
    return target;
  }



  // Brings a saved state up to date. Shared by load and Import, so a backup
  // taken before a change gets the same migrations as the copy on the phone.
  function upgrade(parsed) {
    var base = defaultState();
    // A block started before training days and session length existed runs the plan in full.
    if (parsed.settings && parsed.settings.minutes === undefined && parsed.started) {
      parsed.settings.minutes = 0;
      parsed.settings.days = ((parsed.programme || {}).days || []).length || 3;
    }
    Object.keys(base).forEach(function (k) { if (parsed[k] === undefined) { parsed[k] = base[k]; } });
    // settings gained keys after v2 shipped, so backfill inside it too —
    // a state saved before then has no increments at all.
    Object.keys(base.settings).forEach(function (k) {
      if (parsed.settings[k] === undefined) { parsed.settings[k] = base.settings[k]; }
    });
    Object.keys(base.settings.increments).forEach(function (k) {
      if (parsed.settings.increments[k] === undefined) { parsed.settings.increments[k] = base.settings.increments[k]; }
    });
    mergeDuplicateNames(parsed);
    return parsed;
  }

  // An exercise added under a name that differs from one already in the
  // library only by case or spacing is the same exercise. Fold it into the
  // library's entry (or the first custom one of that name): its logs, its
  // place in the plan, and any step or equipment typed against it follow, so
  // the two halves of its history become one. Runs on every load and import;
  // with nothing to merge it changes nothing.
  function mergeDuplicateNames(s) {
    var key = function (n) { return String(n || '').trim().replace(/\s+/g, ' ').toLowerCase(); };
    var seen = {};
    P0.movements.forEach(function (m) { seen[key(m.name)] = m.name; });
    var rename = {};
    s.customMovements = (s.customMovements || []).filter(function (m) {
      var k = key(m.name);
      if (seen[k] === undefined) { seen[k] = m.name; return true; }
      if (seen[k] !== m.name) { rename[m.name] = seen[k]; }
      return false;
    });
    var allLogs = [s.logs || {}].concat((s.archive || []).map(function (a) { return a.logs || {}; }));
    var eachEntry = function (fn) {
      allLogs.forEach(function (logs) {
        Object.keys(logs).forEach(function (lk) {
          Object.keys(logs[lk].slots || {}).forEach(function (id) { if (logs[lk].slots[id]) { fn(logs[lk].slots[id]); } });
        });
      });
    };
    // Logged names can carry a spelling that no longer has a library entry at all.
    eachEntry(function (e) {
      var to = seen[key(e.movement)];
      if (to !== undefined && to !== e.movement) { rename[e.movement] = to; }
    });
    // The training maxes and everything keyed by a lift's name follow the library's
    // spelling too — a lift is found by name, and a backup from the first app
    // writes "Bench Press" where this library writes "Bench press".
    (s.lifts || []).forEach(function (l) {
      var to = seen[key(l.name)];
      if (to !== undefined && to !== l.name) { rename[l.name] = to; }
    });
    if (!Object.keys(rename).length) { return; }
    var fix = function (n) { return rename[n] === undefined ? n : rename[n]; };
    (s.lifts || []).forEach(function (l) { l.name = fix(l.name); });
    ['tracker', 'trackerBase'].forEach(function (field) {
      var map = s[field] || {};
      Object.keys(map).forEach(function (k) {
        var bar = k.indexOf('|');
        var nk = k.slice(0, bar + 1) + fix(k.slice(bar + 1));
        if (nk !== k) { if (map[nk] === undefined) { map[nk] = map[k]; } delete map[k]; }
      });
    });
    (function () {
      var res = s.cycleResults || {};
      Object.keys(res).forEach(function (k) {
        var nk = fix(k);
        if (nk !== k) { if (res[nk] === undefined) { res[nk] = res[k]; } delete res[k]; }
      });
    })();
    eachEntry(function (e) { e.movement = fix(e.movement); });
    ((s.programme || {}).days || []).forEach(function (d) {
      (d.slots || []).forEach(function (sl) { sl.movement = fix(sl.movement); });
    });
    var ov = (s.programme || {}).weekOverrides || {};
    Object.keys(ov).forEach(function (w) {
      Object.keys(ov[w] || {}).forEach(function (dn) {
        var slots = (ov[w][dn] || {}).slots || {};
        Object.keys(slots).forEach(function (id) {
          if (slots[id].movement !== undefined) { slots[id].movement = fix(slots[id].movement); }
        });
      });
    });
    // A step or equipment typed against the duplicate moves to the real entry,
    // unless that entry already has its own.
    ['equipOverrides', 'movementIncrements'].forEach(function (field) {
      var map = s[field] || {};
      Object.keys(rename).forEach(function (from) {
        if (map[from] === undefined) { return; }
        if (map[rename[from]] === undefined) { map[rename[from]] = map[from]; }
        delete map[from];
      });
    });
  }



  function save() {
    if (unread !== null) { return; }
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { memoryOnly = true; }
  }

  /* ---------------- helpers ---------------- */

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { if (v === '' || v === null || v === undefined) { return null; } var n = Number(v); return isNaN(n) ? null : n; }
  function fmt(n) { return (n === null || n === undefined || isNaN(n)) ? '–' : String(Math.round(n * 100) / 100); }
  function pretty(g) { return String(g || '').replace(/_/g, ' '); }
  var U = function () { return state.settings.unit; };

  // opts.plan leaves out any "Short on time today" cut: Block shows the plan, not one session.
  function programme(opts) {
    return {
      id: P0.id, name: P0.name, weeks: P0.weeks, waveSlots: P0.waveSlots,
      days: state.programme.days, movements: movements(), groups: P0.groups,
      weekOverrides: state.programme.weekOverrides, phaseRules: P0.phaseRules, rirByWave: P0.rirByWave,
      cuts: state.programme.cuts || {}, short: opts && opts.plan ? {} : shortMap(),
      time: P0.time, roles: P0.roles, pairs: P0.pairs, groupKind: P0.groupKind, layouts: P0.layouts, layoutIds: P0.layoutIds
    };
  }
  // This cycle's "Short on time today" cuts, by "week|day" as the engine reads them.
  function shortMap() {
    var out = {}, pre = (state.cycle || 1) + '|';
    Object.keys(state.short || {}).forEach(function (k) { if (k.indexOf(pre) === 0) { out[k.slice(pre.length)] = state.short[k]; } });
    return out;
  }
  function movements() {
    var all = P0.movements.concat(state.customMovements || []);
    var ov = state.equipOverrides || {};
    return all.map(function (m) {
      return ov[m.name] === undefined ? m
        : { name: m.name, group: m.group, kit: m.kit, equip: ov[m.name], note: m.note };
    });
  }

  // The step this movement progresses by. A number typed against the movement
  // itself in Library wins; otherwise it comes from the equipment class. Band,
  // bodyweight and cardio have no weight to add, so they carry no class step
  // and never auto-progress unless you give them a number by hand.
  function incrementFor(movementName) {
    var own = (state.movementIncrements || {})[movementName];
    if (own !== undefined && own !== null && own > 0) { return own; }
    return equipIncrementFor(movementName);
  }

  // Bar and plates: what the gym has, per side, heaviest first. Read with a fallback,
  // so nothing is written to the saved state until they are changed in Setup.
  function barKg() { var b = state.settings.barWeight; return b > 0 ? b : (state.settings.unit === 'lb' ? 45 : 20); }
  function plateList() {
    var l = state.settings.plates;
    return Array.isArray(l) && l.length ? l : (state.settings.unit === 'lb' ? [45, 35, 25, 10, 5, 2.5] : [25, 20, 15, 10, 5, 2.5, 1.25]);
  }
  // What a movement's plates go on, or null where the calculator would only be guessing.
  // A straight barbell, an EZ bar and a trap bar each have a weight, set in Setup; a dip or
  // chin-up belt takes plates (one stack, not a pair) on top of bodyweight. A Smith machine,
  // a T-bar machine and a sled have an empty weight that varies from machine to machine, so
  // they show nothing rather than a wrong number.
  function ezKg() { var b = state.settings.ezBarWeight; return b > 0 ? b : (state.settings.unit === 'lb' ? 20 : 9); }
  function trapKg() { var b = state.settings.trapBarWeight; return b > 0 ? b : (state.settings.unit === 'lb' ? 55 : 25); }
  function plateKind(name, loadKind) {
    var m = movementInfo(name);
    if (!PLATES || !m) { return null; }
    if (m.equip === 'belt') { return loadKind === 'bodyweight' ? 'belt' : null; }
    if (m.equip !== 'barbell') { return null; }
    if (/^barbell/i.test(m.kit || '')) { return 'bar'; }
    if (/^ez bar/i.test(m.kit || '')) { return 'ez'; }
    if (/^trap bar/i.test(m.kit || '')) { return 'trap'; }
    return null;
  }
  var BAR_NAMES = { bar: 'bar', ez: 'EZ bar', trap: 'trap bar' };
  function barFor(kind) { return kind === 'ez' ? ezKg() : kind === 'trap' ? trapKg() : barKg(); }
  // The standard (IWF / IPF) plate colours, by kilogram weight. Pound plates have no one
  // standard, and a plate size you typed that is not on this list has no colour: both are
  // left plain.
  var PLATE_COLOURS = { 25: 'red', 20: 'blue', 15: 'yellow', 10: 'green', 5: 'white', 2.5: 'red', 2: 'blue', 1.5: 'yellow', 1.25: 'chrome', 1: 'green', 0.5: 'white' };
  function plateChip(w) {
    var c = state.settings.unit === 'lb' ? null : PLATE_COLOURS[w];
    return '<span class="plate' + (c ? ' pc-' + c : '') + '">' + esc(fmt(w)) + '</span>';
  }
  function plateChips(list) { return list.map(plateChip).join(' + '); }

  // The line under the weight, as text and as HTML (the HTML has each plate as a coloured
  // chip; its text is exactly the plain text, which tests and the hosted overlay rely on).
  function platesLine(total, kind) {
    var u = ' ' + U(), t, h;
    if (kind === 'belt') {
      // The box holds bodyweight plus what hangs from the belt.
      var added = Math.round((total - (state.settings.bodyweight || 0)) * 100) / 100;
      if (added <= 0) { t = 'No added weight (bodyweight ' + fmt(state.settings.bodyweight) + u + ')'; return { text: t, html: esc(t) }; }
      var b = E.platesPerSide(added * 2, 0, plateList());
      if (!b || !b.plates.length) { t = 'Too light for the plates: ' + fmt(added) + u + ' added'; return { text: t, html: esc(t) }; }
      var bl = b.off ? ' · loads ' + fmt(b.off / 2) + u + ' light' : '';
      return { text: 'On the belt: ' + b.plates.map(fmt).join(' + ') + bl, html: 'On the belt: ' + plateChips(b.plates) + esc(bl) };
    }
    var bar = barFor(kind);
    var r = E.platesPerSide(total, bar, plateList());
    if (!r) { return { text: '', html: '' }; }
    if (r.under) { t = 'Less than the ' + fmt(bar) + u + ' ' + BAR_NAMES[kind]; return { text: t, html: esc(t) }; }
    var light = r.off ? ' · loads ' + fmt(r.off) + u + ' light' : '';
    if (!r.plates.length) {
      t = (kind === 'bar' ? 'Bar only' : BAR_NAMES[kind].replace(/^./, function (c) { return c.toUpperCase(); }) + ' only') + light;
      return { text: t, html: esc(t) };
    }
    return { text: 'Per side: ' + r.plates.map(fmt).join(' + ') + light, html: 'Per side: ' + plateChips(r.plates) + esc(light) };
  }

  function equipIncrementFor(movementName) {
    var equip = (movementInfo(movementName) || {}).equip;
    if (!equip) { return null; }
    var v = (state.settings.increments || {})[equip];
    return v === undefined || v === null || v <= 0 ? null : v;
  }
  function movementsIn(group) { return movements().filter(function (m) { return m.group === group; }); }
  function movementInfo(name) { return movements().filter(function (m) { return nameKey(m.name) === nameKey(name); })[0] || null; }

  // Exercise names are matched ignoring case and spacing. History, "Last
  // time" and suggested weights all follow the name, so "Pec Fly Machine"
  // typed as a new exercise used to start a second, empty history alongside
  // the built-in "Pec fly machine".
  function nameKey(n) { return String(n || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  // The library's own spelling of a typed name, or the tidied name if it is new.
  function canonicalName(n) {
    var hit = movements().filter(function (m) { return nameKey(m.name) === nameKey(n); })[0];
    return hit ? hit.name : String(n || '').trim().replace(/\s+/g, ' ');
  }

  function started() { return state.started !== false; }
  function isWaveSlot(sl) { return !!(sl && sl.load && sl.load.kind === 'wave'); }

  // Changing the order of a day's exercises. The order is the order of the day's base
  // slots, and every log, override and bump is keyed by slot id, so moving a slot
  // loses nothing. Main lifts stay pinned where they are: only a non-main slot
  // moves, and only past another non-main slot. Returns whether anything moved.
  // week: the week being looked at. An exercise the session length leaves out of that week is
  // stepped over, so a tap always moves the card past one you can see.
  function moveSlot(dayIndex, id, dir, week) {
    var day = state.programme.days[dayIndex];
    var at = -1;
    day.slots.forEach(function (sl, i) { if (sl.id === id) { at = i; } });
    var to = moveTarget(dayIndex, at, dir, week);
    if (at < 0 || isWaveSlot(day.slots[at]) || to < 0) { return false; }
    var tmp = day.slots.splice(at, 1)[0];
    day.slots.splice(to, 0, tmp);
    // Remembered so a following block keeps the order the user chose.
    day.userOrder = true;
    // Supersets pair neighbours, so the fit is worked out again from the next session.
    if (state.settings.minutes > 0 && started()) {
      var from = changeFrom();
      state.programme.cuts = E.planCuts(programme({ plan: true }), state.settings.minutes, from.week, from.day, state.programme.cuts || {});
    }
    return true;
  }
  // Where a slot lands moving one visible place up or down, or -1 if it cannot move.
  function moveTarget(dayIndex, at, dir, week) {
    var slots = state.programme.days[dayIndex].slots;
    if (at < 0) { return -1; }
    var shown = {};
    E.slotsFor(programme({ plan: true }), week || state.cursor.week, dayIndex).forEach(function (x) { shown[x.id] = true; });
    for (var i = at + dir; i >= 0 && i < slots.length; i += dir) {
      if (isWaveSlot(slots[i])) { return -1; }
      if (shown[slots[i].id]) { return i; }
    }
    return -1;
  }
  // Keeps the Expand all / Collapse all button in step with the cards.
  function syncBlockAll() {
    var b = document.querySelector('[data-action="block-all"]');
    if (!b) { return; }
    var all = [].slice.call(document.querySelectorAll('.card.slotedit')).every(function (c) { return !c.querySelector('.slot-body').hidden; });
    b.dataset.mode = all ? 'collapse' : 'expand';
    b.textContent = all ? 'Collapse all' : 'Expand all';
  }

  // Whether a slot can move up (-1) or down (1) without passing a main lift or the end.
  function canMoveSlot(dayIndex, id, dir, week) {
    var slots = state.programme.days[dayIndex].slots;
    for (var i = 0; i < slots.length; i++) {
      if (slots[i].id === id) { return !isWaveSlot(slots[i]) && moveTarget(dayIndex, i, dir, week) >= 0; }
    }
    return false;
  }
  // The main-lift slots of a session — Day 1 has two from cycle 2 on.
  function mainSlots(week, day) { return E.slotsFor(programme(), week, day).filter(isWaveSlot); }

  function ctx() {
    return {
      lifts: state.lifts, rounding: state.settings.rounding,
      bodyweight: state.settings.bodyweight, waveSlots: P0.waveSlots
    };
  }

  function logKey(week, day) { return week + '|' + day; }
  function logFor(week, day) {
    var k = logKey(week, day);
    if (!state.logs[k]) { state.logs[k] = { date: null, slots: {} }; }
    return state.logs[k];
  }

  // The most recent logged sets for a movement, before the given session.
  // Before the current session in this cycle, then back through finished
  // cycles newest first — so a new cycle opens with last cycle's weights in
  // Last time and the prefills, not blank boxes.
  function lastTime(movement, week, day) {
    function search(logs, fromWeek, fromDay, nDays) {
      for (var w = fromWeek; w >= 1; w--) {
        for (var d = (w === fromWeek ? fromDay : nDays - 1); d >= 0; d--) {
          var l = logs[logKey(w, d)];
          if (!l) { continue; }
          var hit = null;
          Object.keys(l.slots).forEach(function (id) {
            var s = l.slots[id];
            if (s && nameKey(s.movement) === nameKey(movement) && (s.sets || []).some(function (x) { return x && x.reps; })) { hit = s; }
          });
          if (hit) { return { entry: hit, week: w, day: d }; }
        }
      }
      return null;
    }
    var found = search(state.logs, week, day - 1, programme().days.length);
    if (found) { return found; }
    var arch = state.archive || [];
    for (var a = arch.length - 1; a >= 0; a--) {
      var nd = ((arch[a].programme || {}).days || []).length || programme().days.length;
      var old = search(arch[a].logs || {}, P0.weeks, nd - 1, nd);
      if (old) { old.cycle = arch[a].cycle; return old; }
    }
    return null;
  }

  function toast(msg, ms) {
    // One message at a time: a new one replaces the last (a PR and "Next session" used to overlap).
    document.querySelectorAll('.toast').forEach(function (t) { t.remove(); });
    var el = document.createElement('div');
    el.className = 'toast'; el.textContent = msg;
    document.body.appendChild(el);
    var hold = ms || 2400;
    setTimeout(function () { el.classList.add('show'); }, 10);
    setTimeout(function () { el.classList.remove('show'); }, hold);
    setTimeout(function () { el.remove(); }, hold + 500);
  }

  function maxLoggedWeek() {
    var m = 0;
    Object.keys(state.logs).forEach(function (k) {
      if (state.logs[k] && state.logs[k].date) { m = Math.max(m, Number(k.split('|')[0])); }
    });
    return m;
  }

  // The latest Realization week with anything logged that has not been
  // exported since. Once per wave is often enough to matter and rare enough
  // not to be ignored.
  function unbackedRealization() {
    var latest = 0;
    Object.keys(state.logs).forEach(function (k) {
      var w = Number(k.split('|')[0]);
      // v3 and the machine plan are reminded every week that has something new; v2 once a wave.
      if (state.logs[k] && state.logs[k].date && true) { latest = Math.max(latest, w); }
    });
    if (!latest || latest <= (state.backupThrough || 0) || latest <= (state.backupDismissedThrough || 0)) { return 0; }
    return latest;
  }

  /* ---------------- shell ---------------- */

  var TABS = [
    { id: 'today', label: 'Today' },
    { id: 'block', label: 'Block' },
    { id: 'progress', label: 'Progress' },
    { id: 'library', label: 'Library' },
    { id: 'setup', label: 'Setup' }
  ];

  // Lucide paths, drawn at stroke 1.5.
  var ICONS = {
    today: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    block: '<rect width="18" height="18" x="3" y="4"/><path d="M16 2v4M8 2v4M3 10h18"/>',
    progress: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    library: '<path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/>',
    setup: '<path d="M20 7h-9M14 17H5"/><circle cx="17" cy="17" r="3"/><circle cx="7" cy="7" r="3"/>',
    play: '<polygon points="6 3 20 12 6 21 6 3"/>'
  };
  function icon(paths, size) {
    var s = size || 22;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }
  var CORNERS = '<i class="corner tl"></i><i class="corner tr"></i><i class="corner bl"></i><i class="corner br"></i>';

  function render() {
    collectDrafts();
    var views = { today: viewToday, block: viewBlock, setup: viewSetup, progress: viewProgress, library: viewLibrary };
    var app = document.getElementById('app');
    app.innerHTML =
      (unread !== null ? '<div class="banner unread-banner">Your saved data could not be read. It is still on this phone, and nothing is being saved over it. ' +
        'Save a copy, then import your last backup in Setup, or start fresh.' +
        '<div class="row"><button type="button" class="small primary" data-action="unread-copy">Save a copy</button>' +
        '<button type="button" class="small" data-action="unread-fresh">Start fresh</button></div></div>' : '') +
      (memoryOnly ? '<div class="banner">Browser storage unavailable — this tab only. Export from Setup.</div>' : '') +
      (undoState ? '<div class="banner undo-banner">' + (undoState.what === 'reset' ? 'Everything was reset.' : 'Your data was replaced by the imported file.') +
        ' What was here before is kept until you close the app.' +
        '<div class="row"><button type="button" class="small primary" data-action="undo-replace">Undo, bring it back</button>' +
        '<button type="button" class="small" data-action="undo-dismiss">Keep it as it is</button></div></div>' : '') +
      (state.ui.tab === 'setup' && unbackedRealization() ? '<div class="banner backup-banner">Week ' + unbackedRealization() +
        ' is logged but not backed up. Safari can delete this app\'s data after 7 days without a visit — keep a copy.' +
        '<div class="row"><button type="button" class="small primary" data-action="export">Export now</button>' +
        '<button type="button" class="small" data-action="dismiss-backup">Later</button></div></div>' : '') +
      '<main>' + views[state.ui.tab]() + '</main>' +
      '<nav class="tabs" aria-label="Sections">' + TABS.map(function (t) {
        var on = state.ui.tab === t.id;
        return '<button type="button" id="tab-' + t.id + '" class="tab' + (on ? ' active' : '') + '"' + (on ? ' aria-current="page"' : '') +
          ' data-action="tab" data-tab="' + t.id + '">' + icon(ICONS[t.id]) + '<span>' + t.label + '</span>' +
          (t.id === 'setup' && unbackedRealization() ? '<i class="backup-dot" aria-label="Backup due"></i>' : '') + '</button>';
      }).join('') + '</nav>';
    var sub = document.querySelector('header .sub');
    if (sub) {
      sub.textContent = CFG.label
        ? ((state.cycle || 1) > 1 ? 'Cycle ' + state.cycle + ' · ' : '') + '16-week block · ' + CFG.label
        : 'Cycle ' + (state.cycle || 1) + ' · 16-week block';
    }
    if (CFG.title) { document.title = CFG.title + (CFG.label ? ' ' + CFG.label : ''); }
    var h1 = document.querySelector('header h1');
    if (h1 && CFG.title) { h1.textContent = CFG.title; }
    var foot = document.querySelector('footer');
    if (foot && CFG.footer && !foot.querySelector('a')) { foot.textContent = CFG.footer; }
    app.querySelectorAll('.card').forEach(function (c) { c.insertAdjacentHTML('afterbegin', CORNERS); });
    restoreDrafts();
    app.querySelectorAll('.card.slot').forEach(function (card) {
      card.querySelectorAll('.editor').forEach(function (ed) { refreshCell(card, ed.dataset.i); });
    });
    paintStorage();
    paintSubnav();
    filterLibrary();
    paintPrs();
    paintRest();
    paintSessPills();
    syncWake();
    applyTheme();
    syncEditing();
  }

  /* ---------------- session rendering ---------------- */

  // The last main set is not the same effort every week: push past the
  // prescribed reps in every phase but Deload, while how close to failure you
  // take it is prescribed on its own: RIR 2-3 during Accumulation, RIR 1-2
  // during Intensification, and only Realization is a true RIR 0 (AMRAP).
  // Training to failure every week burns recovery, so the two are not
  // interchangeable. RIR is the
  // same language every other slot's prescribed-effort column already uses.
  var RESERVE_HINT = {
    Accumulation: 'RIR 2-3',
    Intensification: 'RIR 1-2',
    Realization: 'RIR 0 — AMRAP'
  };
  // Short form for the in-row tag — the sets table is narrow on a phone and
  // .sets .target is nowrap, so the full sentence above belongs in the header
  // hint, not squeezed into this column.
  var RESERVE_TAG = {
    Accumulation: 'RIR 2-3',
    Intensification: 'RIR 1-2',
    Realization: 'AMRAP'
  };

  // Target RIR for the last main set, as a number the stepper can start from.
  var MAIN_RIR = { Accumulation: 2, Intensification: 1, Realization: 0 };
  // The top of each range ("RIR 2-3", "1-2"): more left than this on the final set was easier than planned.
  var MAIN_RIR_TOP = { Accumulation: 3, Intensification: 2, Realization: 0 };
  // v3 shows no RIR on an exercise with a rep range: it progresses when every set reaches the top
  // of the range, whatever the RIR, so a "RIR 2" beside the range only read as a second test.
  // The number stays in the data (a fixed-rep slot still needs it). The machine plan keeps its
  // stop-short cue, which is there to teach effort to someone new to lifting.
  var NO_RANGE_RIR = ONBOARDING;
  // v3 asks for the reps left on each main lift's flagged final set (see renderSlot).
  var MAIN_RIR_LOG = ONBOARDING;


  function sessionHeader(week, day) {
    var wave = E.waveFor(week, P0.waveSlots), phase = E.phaseFor(week);
    var d = programme().days[day];
    var mains = mainSlots(week, day);
    var ticks = '';
    for (var w = 1; w <= P0.weeks; w++) { ticks += '<i class="' + (w < week ? 'past' : w === week ? 'now' : '') + '"></i>'; }
    var note = {
      Accumulation: 'Last main set: push past the prescribed reps, but stop at RIR 2–3. Not a true AMRAP.',
      Intensification: 'Last main set: push past the prescribed reps, but stop at RIR 1–2.',
      Realization: 'Last main set is an AMRAP against a standard of ' + E.standardReps(wave) + ', RIR 0. Those reps set your next training max — log them here and apply it when you finish.',
      Deload: 'Main work as written, everything else cut right back. Leave fresh.'
    }[phase];
    return '<div class="card sess">' +
      '<div class="sess-kicker">' + ((state.cycle || 1) > 1 ? 'Cycle ' + state.cycle + ' · ' : '') + 'Week ' + week + ' of ' + P0.weeks + ' · ' + esc(d.name) + '</div>' +
      '<div class="sess-title">' + esc(mains.length ? mains.map(function (m) { return m.movement; }).join(' + ') : d.name) + ' day</div>' +
      '<div class="tags"><span class="pill accent">' + wave + ' wave</span><span class="pill">' + phase + '</span>' + '<span class="pill jg-sets"></span><span class="pill sess-clock" hidden></span>' + '<span class="pill sess-est">about ' + sessionMinutes(week, day) + ' min</span>' + '</div>' +
      '<div class="weekticks" style="grid-template-columns:repeat(' + P0.weeks + ',1fr)" aria-hidden="true">' + ticks + '</div>' +
      (note ? '<p class="phase-note">' + note + '</p>' : '') +
      shortHtml(week, day) +
      '</div>';
  }

  // Every exercise links to a YouTube search for its form, main lifts included. No hand-picked
  // videos: a specific video goes dead or private with no warning, a search never does, and a
  // set of one coach's videos would read as a partnership the app does not have.
  function videoLinkFor(movementName) {
    return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(movementName + ' exercise form');
  }
  function videoLink(movementName) {
    return '<a class="vidlink" href="' + esc(videoLinkFor(movementName)) + '" target="_blank" rel="noopener" title="Watch a form demo">' + icon(ICONS.play, 13) + 'Form</a>';
  }

  function renderSlot(p, week, day, idx) {
    var log = logFor(week, day);
    var entry = log.slots[p.id] || {};
    var logged = entry.sets || [];
    var prev = lastTime(p.movement, week, day);
    var info = movementInfo(p.movement);
    var isMain = p.slot.load.kind === 'wave';
    var phase = E.phaseFor(week);

    var prevLine = '';
    // Not on a main lift: its weight is set by the week's wave, so last session's numbers (another
    // percentage, another rep target) only read as going backwards on a lighter day. The prescription
    // is the number that matters there. History still has them (Progress, the CSV).
    if (prev && !isMain) {
      var txt = (prev.entry.sets || []).filter(function (s) { return s && s.reps; })
        .map(function (s) { return (s.kg === null || s.kg === undefined ? '?' : s.kg) + '×' + (s.reps === null || s.reps === undefined ? '?' : s.reps); }).join('  ');
      var rirs = (prev.entry.sets || []).filter(function (s) { return s && s.reps && s.rir !== null && s.rir !== undefined; })
        .map(function (s) { return s.rir; });
      prevLine = '<div class="lasttime">Last time (' + (prev.cycle ? 'cycle ' + prev.cycle + ', ' : '') + 'wk ' + prev.week + '): ' + esc(txt) + (rirs.length ? ' · RIR ' + esc(rirs.join('/')) : '') + '</div>';
    }
    var warm = p.warmups.length
      ? '<div class="warm">Warm-up ' + p.warmups.map(function (w) {
          // The plates for each warm-up step too, on a barbell lift.
          var wp = PLATES && plateKind(p.movement, p.slot.load.kind) === 'bar' ? platesLine(w.kg, 'bar').text.replace(/^Per side: /, '') : '';
          return '<span class="chip">' + fmt(w.kg) + ' × ' + w.reps + (wp ? '<small class="w-pl">' + esc(wp) + '</small>' : '') + '</span>';
        }).join('') + '</div>'
      : '';

    // Weight steps by the plate rounding for TM-driven loads, otherwise by the
    // movement's own equipment jump.
    var kgStep = (isMain || p.slot.load.kind === 'pctTM') ? state.settings.rounding : (incrementFor(p.movement) || state.settings.rounding);
    function field(label, input, step, wide) {
      return '<div class="ed-field' + (wide ? ' wide' : '') + '"><span>' + label + '</span><div class="stepper">' +
        '<button type="button" data-action="step" data-d="-' + step + '" aria-label="Less ' + label + '">−</button>' + input +
        '<button type="button" data-action="step" data-d="' + step + '" aria-label="More ' + label + '">+</button></div></div>';
    }
    // Bigger weight jumps than the stepper, one tap each (Strong's keypad has these). They sit
    // inside the weight box's own column: spread under both boxes, they read as changing the reps.
    function kgFieldHtml(html) {
      return html.slice(0, -'</div>'.length) + '<div class="kg-chips">' + [-10, -5, 5, 10].map(function (d) {
        return '<button type="button" class="small" data-action="kg-add" data-d="' + d + '" aria-label="' + (d > 0 ? 'Add ' : 'Take off ') + Math.abs(d) + ' ' + U() + '">' + (d > 0 ? '+' : '−') + Math.abs(d) + '</button>';
      }).join('') + '</div></div>';
    }

    // RIR is asked for only where something uses it: a fixed-rep slot, which
    // progresses on a beaten RIR. A rep range progresses on reps alone and the
    // main lift on its AMRAP reps, so there the target RIR stays in the set
    // header as where to stop, and the box is gone. A RIR logged before this
    // rides along in a hidden input so re-saving an old session keeps it.
    var askRir = !isMain && !p.repsTop;
    var cells = '', editors = '', amrapSet = null;
    p.sets.forEach(function (s, i) {
      // v3 also asks on a main lift's flagged final set in Accumulation and Intensification: the
      // method has you note the reps left there to judge the effort (2-3, 1-2). It is a record of
      // effort; only a set logged with 0 left counts towards a 1RM. Not in Realization: that AMRAP
      // is all out by definition, so there is nothing to ask.
      var askHere = askRir || (MAIN_RIR_LOG && isMain && !!s.amrap && phase !== 'Realization');
      var lg = logged[i] || {};
      // Each set's weight starts from the set before it, once that one is logged:
      // a first-time exercise has nothing prefilled, and a weight changed on set 1
      // should not have to be typed again on sets 2 and 3. Main-lift sets are the
      // exception — a ramp prescribes a different weight per set.
      var carried = null;
      if (V3_LOGGING && !isMain && i > 0) {
        var before = logged[i - 1];
        if (before && before.reps && before.kg !== null && before.kg !== undefined) { carried = before.kg; }
      }
      var kgVal = lg.kg !== null && lg.kg !== undefined ? lg.kg
        : carried !== null ? carried
        : (s.kg === null ? fmtBox(suggestedKgFor(p.movement, week, day, i)) : s.kg);
      var repVal = lg.reps !== null && lg.reps !== undefined ? lg.reps : '';
      var rirVal = lg.rir !== null && lg.rir !== undefined ? lg.rir : '';
      var tRir = isMain ? (s.amrap && MAIN_RIR[phase] !== undefined ? MAIN_RIR[phase] : '') : (p.rir === undefined ? '' : p.rir);
      if (s.amrap) { amrapSet = s; }
      var repsTxt = E.repsLabel(s.reps, s.top);
      var target = 'Target ' + repsTxt + (s.amrap ? '+' : '') +
        (s.amrap && isMain ? ' · ' + (RESERVE_TAG[phase] || 'AMRAP') : (tRir !== '' && !(NO_RANGE_RIR && !isMain && s.top) ? ' @ RIR ' + tRir : '')) +
        (isMain ? ' · ' + Math.round(s.pct * 1000) / 10 + '% TM' : '');
      // What this set was last time, faint inside the cell until it is logged (Hevy's "Previous").
      var was = prev && !isMain && prev.entry.sets ? prev.entry.sets[i] : null;
      var prevTxt = was && was.reps ? (was.kg === null || was.kg === undefined ? '?' : fmt(was.kg)) + '×' + was.reps : '';
      cells += '<button type="button" class="setcell' + (s.amrap ? ' amrap' : '') + '" data-action="cell" data-i="' + i + '" aria-label="Set ' + s.n + '">' +
        '<span class="c-kg"></span><span class="c-reps"></span>' + (prevTxt ? '<span class="c-prev" title="Last time">' + esc(prevTxt) + '</span>' : '') + '</button>';
      editors += '<div class="editor" data-i="' + i + '"' + (plateKind(p.movement, p.slot.load.kind) ? ' data-plates="' + plateKind(p.movement, p.slot.load.kind) + '"' : '') + ' data-treps="' + s.reps + '" data-ttop="' + (s.top || '') + '" data-trir="' + tRir + '"' + (askHere && isMain ? ' data-trir-txt="' + esc((RESERVE_TAG[phase] || '').replace(/^RIR /, '').replace('AMRAP', '0').replace('-', '–')) + '" data-trir-top="' + (MAIN_RIR_TOP[phase] === undefined ? '' : MAIN_RIR_TOP[phase]) + '"' : '') + ' data-amrap="' + (s.amrap ? 1 : 0) + '" data-logged="' + (lg.reps !== null && lg.reps !== undefined ? 1 : 0) + '" hidden>' +
        '<div class="ed-head"><span class="ed-title">Set ' + s.n + '</span><span class="ed-target">' + esc(target) + '</span></div>' +
        '<div class="ed-fields">' +
        field('Reps', '<input type="number" inputmode="numeric" step="1" min="0" class="in-reps" data-i="' + i + '" value="' + repVal + '" placeholder="' + repsTxt + '">', 1) +
        (askHere
          ? field('RIR', '<input type="number" inputmode="numeric" step="1" min="0" class="in-rir" data-i="' + i + '" value="' + rirVal + '" placeholder="' + (isMain ? '?' : tRir) + '">', 1)
          : '<input type="hidden" class="in-rir" data-i="' + i + '" value="' + rirVal + '">') +
        kgFieldHtml(field(U(), '<input type="number" inputmode="decimal" step="0.5" min="0" class="in-kg" data-i="' + i + '" value="' + kgVal + '">', kgStep, askHere)) +
        '</div>' +
        '<div class="ed-hint"></div>' + (plateKind(p.movement, p.slot.load.kind) ? '<div class="ed-plates hint sm"></div>' : '') +
        '<div class="ed-actions"><button type="button" data-action="clear-set">Clear</button><button type="button" class="primary" data-action="log-set">Log set</button></div>' +
        '</div>';
    });

    var meta = isMain
      ? p.wave + ' wave · TM ' + fmt((E.tracked(p.movement, state.lifts) || {}).tm) + ' ' + U()
      : [p.label ? esc(p.label) : '', p.sets.length + ' × ' + (p.sets[0] ? E.repsLabel(p.sets[0].reps, p.sets[0].top) : ''), p.rir !== undefined && !(NO_RANGE_RIR && p.sets[0] && p.sets[0].top) ? 'RIR ' + p.rir : ''].filter(Boolean).join(' · ');
    var head = '<div class="slot-head"><div><span class="kindtag ' + p.kind + '">' + esc(p.slot.tag || p.kind) + '</span>' +
      '<div class="slot-name">' + esc(p.movement) + '</div><div class="slot-meta">' + meta + '</div>' +
      // The machine plan puts the swap where it is needed, not inside More.
      '</div>' + videoLink(p.movement) + '</div>';
    // A skipped exercise folds down to its reason. Sets done before the skip
    // stay logged; it can never earn a progression (earnedBump).
    if (entry.skipped && !isMain) {
      var doneSets = logged.filter(function (x) { return x && x.reps; }).length;
      return '<div class="card slot skipped" data-slot="' + esc(p.id) + '" data-movement="' + esc(p.movement) + '" data-skipped="1">' + head +
        '<p class="skip-note">Skipped · ' + esc(entry.skipped.reason) + (entry.skipped.note ? ' — ' + esc(entry.skipped.note) : '') +
        (doneSets ? ' · ' + doneSets + ' of ' + p.sets.length + ' sets done' : '') + '</p>' +
        '<div class="row"><button type="button" class="small" data-action="unskip" data-slot="' + esc(p.id) + '">Undo skip</button></div></div>';
    }
    var swapping = swapOpen === p.id && !isMain;
    var skipping = skipOpen === p.id && !isMain;
    // v3 and the machine plan: start an exercise again (every logged set of it in this session).
    var pin = pinnedNote(p.movement);
    // Always offered (logging a set does not re-render the card); with nothing logged it says so.
    var clearable = !entry.skipped;
    var infoHtml = ((info && info.kit) || p.note || !isMain || clearable || true)
      ? '<details class="info"' + (swapping || skipping || moveOpen === p.id ? ' open' : '') + '><summary>More</summary>' +
        '<label class="pin-edit">Pinned note · shows every time you do it' +
          '<input type="text" class="pin-in" maxlength="120" data-movement="' + esc(p.movement) + '" value="' + esc(pin) + '" placeholder="Seat 4, narrow grip"></label>' +
        (info && info.kit ? '<div>' + esc(info.kit) + (info.note ? ' — ' + esc(info.note) : '') + '</div>' : '') +
        (p.note ? '<div>' + esc(p.note) + '</div>' : '') +
        // The main lift has neither: its wave and AMRAP belong to the lift, and
        // skipping it is a decision about the session, not one exercise.
        (!isMain ? '<div class="row"><button type="button" class="small swap-btn" data-action="swap-open" data-slot="' + esc(p.id) + '">Swap exercise</button>' +
          '<button type="button" class="small skip-btn" data-action="skip-open" data-slot="' + esc(p.id) + '">Skip exercise</button></div>' +
          '<div class="row"><button type="button" class="small move-btn" data-action="move-slot" data-dir="-1" data-slot="' + esc(p.id) + '"' + (canMoveSlot(day, p.id, -1, week) ? '' : ' disabled') + '>▲ Move up</button>' +
          '<button type="button" class="small move-btn" data-action="move-slot" data-dir="1" data-slot="' + esc(p.id) + '"' + (canMoveSlot(day, p.id, 1, week) ? '' : ' disabled') + '>▼ Move down</button></div>' : '') +
        (clearable ? '<div class="row"><button type="button" class="small clear-ex-btn" data-action="clear-exercise" data-slot="' + esc(p.id) + '">Clear exercise</button></div>' : '') +
        '</details>' + (swapping ? swapPanel(p) : '') + (skipping ? skipPanel(p) : '')
      : '';
    var setNote = isMain && amrapSet ? 'Tap a set to log it. Last set: ' + amrapSet.reps + '+ · ' + (RESERVE_HINT[phase] || '') : '';

    return '<div class="card slot' + (isMain ? ' main' : '') + '" data-slot="' + esc(p.id) + '" data-movement="' + esc(p.movement) + '">' +
      head + '<p class="pin-note"' + (pin ? '' : ' hidden') + '><b>Note</b> <span>' + esc(pin) + '</span></p>' + infoHtml + prevLine + warm +
      '<div class="setgrid">' + cells + '</div>' +
      '<p class="bump-note"' + (bumpNoteText(entry) ? '' : ' hidden') + '>' + esc(bumpNoteText(entry)) + '</p>' +
      (setNote ? '<p class="set-note">' + setNote + '</p>' : '') +
      editors +
      '</div>';
  }

  // A set counts as logged only once Log set was pressed (the editor carries data-logged), and only
  // while it still has reps. What is typed or stepped before that is a draft: it shows in the editor and
  // on the cell, but the set stays open and nothing reaches the log.
  function isLogged(ed) {
    return ed.dataset.logged === '1' && num(ed.querySelector('.in-reps').value) !== null;
  }

  // Paints a set cell from its editor's inputs. The inputs hold the values; data-logged says whether
  // they are a logged set or a draft, and readSession() reads them the same way.
  function refreshCell(card, i) {
    var ed = card.querySelector('.editor[data-i="' + i + '"]');
    var cell = card.querySelector('.setcell[data-i="' + i + '"]');
    if (!ed || !cell) { return; }
    var reps = num(ed.querySelector('.in-reps').value), rir = num(ed.querySelector('.in-rir').value), kg = num(ed.querySelector('.in-kg').value);
    var tReps = num(ed.dataset.treps), tTop = num(ed.dataset.ttop), tRir = num(ed.dataset.trir), amrap = ed.dataset.amrap === '1';
    // Only a main lift's final set has a top to its RIR range (data-trir-top); on a fixed-rep
    // accessory, beating the RIR is how the weight goes up, so "easier" is not flagged there.
    var tRirTop = ed.dataset.trirTop === undefined || ed.dataset.trirTop === '' ? null : num(ed.dataset.trirTop);
    var harder = rir !== null && tRir !== null && rir < tRir;
    var easier = rir !== null && tRirTop !== null && rir > tRirTop;
    var done = isLogged(ed), typed = reps !== null;
    var short = done && ((tReps !== null && reps < tReps) || (rir !== null && tRir !== null && rir < tRir));
    cell.classList.toggle('done', done);
    cell.classList.toggle('draft', !done && typed);
    cell.classList.toggle('short', short);
    cell.classList.toggle('easy', done && easier);
    // On a main lift's final set the square says which way the effort went, after the sheet closes.
    if (tRirTop !== null) {
      var flag = cell.querySelector('.c-flag');
      if (!flag) { flag = document.createElement('span'); flag.className = 'c-flag'; cell.appendChild(flag); }
      flag.textContent = done && harder ? 'harder' : done && easier ? 'easier' : '';
      flag.title = done && harder ? 'Harder than planned: fewer reps left than the week asks for'
        : done && easier ? 'Easier than planned: more reps left than the week asks for' : '';
    }
    cell.querySelector('.c-kg').textContent = kg === null ? '–' : fmt(kg);
    cell.querySelector('.c-reps').textContent = typed ? reps + (rir !== null ? ' @ ' + rir : '') : '× ' + E.repsLabel(tReps, tTop) + (amrap ? '+' : '');
    var hints = [];
    if (typed && tReps !== null && reps < tReps) { hints.push((tReps - reps) + ' short of target'); }
    if (typed && amrap && tReps !== null && reps > tReps) { hints.push((reps - tReps) + ' over the standard'); }
    if (typed && tTop !== null && reps >= tTop) { hints.push('top of the range — stop here'); }
    if (typed && !done) { hints.push('not logged yet'); }
    if (harder) { hints.push('harder than planned'); }
    if (easier) { hints.push('easier than planned'); }
    ed.querySelector('.ed-hint').textContent = hints.join(' · ');
    var pl = ed.querySelector('.ed-plates');
    if (pl) { pl.innerHTML = kg === null ? 'Set a weight to see the plates.' : platesLine(kg, ed.dataset.plates).html; }
  }

  // Every logged set re-checks progression, so the weight goes up for next
  // session the moment the last set reaches the top — no Save needed — and a
  // set corrected back down takes it away again (undoBump).
  function persistSession() {
    readSession();
    progressAccessories(state.cursor.week, state.cursor.day);
    save();
    paintBumpNotes();
    paintPrs();
    paintSessPills();
  }

  function bumpNoteText(entry) {
    var b = entry && entry.bump;
    if (!b || b.baseline) { return ''; }
    var up = b.kind === 'pctTM' || b.kind === 'open' ? '+' + fmt(b.inc) + ' ' + U()
      : b.kind === 'bodyweight' ? fmt(b.to) + ' added' : fmt(b.to) + ' ' + U();
    return 'Top of the range on every set — next session ' + up;
  }
  function paintBumpNotes() {
    var log = state.logs[logKey(state.cursor.week, state.cursor.day)];
    document.querySelectorAll('#app .card.slot').forEach(function (card) {
      var el = card.querySelector('.bump-note');
      if (!el) { return; }
      var txt = bumpNoteText(log && log.slots[card.dataset.slot]);
      el.textContent = txt; el.hidden = !txt;
    });
  }

  /* ---------------- rest timer, personal records, session summary (v3 and the machine plan) ---------------- */

  // v2 is left as it was: these appear only where the app is v3 or the machine plan.
  function restMain() { return state.settings.restMain > 0 ? state.settings.restMain : 180; }
  function restAcc() { return state.settings.restAcc > 0 ? state.settings.restAcc : 90; }
  function mmss(s) { s = Math.max(0, Math.round(s)); return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60); }

  // The rest timer starts when a set is logged: about 3 minutes after a main-lift set, 90 seconds
  // after anything else (both set in Setup). It counts from a clock time, not by ticks, so a phone
  // that sleeps or a page that reloads shows the right time. iOS ignores vibration and cannot alert
  // a locked home-screen app, so it is on screen, with a short sound when it ends.
  var restTick = null, audioCtx = null;
  function unlockAudio() {
    if (state.settings.restSound === false) { return; }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { return; }
      if (!audioCtx) { audioCtx = new AC(); }
      if (audioCtx.state === 'suspended') { audioCtx.resume(); }
    } catch (e) { audioCtx = null; }
  }
  function chime() {
    if (state.settings.restSound === false || !audioCtx) { return; }
    try {
      [0, 0.22].forEach(function (at) {
        var o = audioCtx.createOscillator(), g = audioCtx.createGain();
        o.frequency.value = 880; o.connect(g); g.connect(audioCtx.destination);
        var t = audioCtx.currentTime + at;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.3, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
        o.start(t); o.stop(t + 0.18);
      });
    } catch (e) { /* no sound is fine */ }
  }
  function startRest(card) {
    if (!card) { return; }
    var secs = card.classList.contains('main') ? restMain() : restAcc();
    state.restTimer = { end: Date.now() + secs * 1000, total: secs, name: card.dataset.movement || '' };
    save(); paintRest();
  }
  function stopRest() {
    if (state.restTimer) { delete state.restTimer; save(); }
    paintRest();
  }
  function paintRest() {
    var el = document.getElementById('rest-bar');
    var r = state.restTimer;
    var now = Date.now();
    // An old finished rest (a minute past the end) is dropped rather than shown.
    if (r && now - r.end > 60000) { delete state.restTimer; save(); r = null; }
    if (!r) {
      if (el) { el.hidden = true; }
      document.body.classList.remove('resting');
      if (restTick) { clearInterval(restTick); restTick = null; }
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'rest-bar'; el.setAttribute('role', 'timer'); el.setAttribute('aria-live', 'off');
      el.innerHTML = '<div class="rest-main"><span class="rest-label"></span><span class="rest-time"></span></div>' +
        '<div class="rest-track"><i></i></div>' +
        '<div class="rest-btns"><button type="button" data-rest="-15" aria-label="15 seconds less">−15</button>' +
        '<button type="button" data-rest="15" aria-label="15 seconds more">+15</button>' +
        '<button type="button" data-rest="skip">Skip</button></div>';
      document.body.appendChild(el);
    }
    el.hidden = false;
    document.body.classList.add('resting');
    var left = (r.end - now) / 1000, over = left <= 0;
    if (over && !r.rang) {
      r.rang = true; save(); chime();
      try { if (navigator.vibrate) { navigator.vibrate([200, 100, 200]); } } catch (e) { /* not on iOS */ }
    }
    el.classList.toggle('over', over);
    el.querySelector('.rest-label').textContent = (over ? 'Rest done · ' : 'Rest · ') + r.name;
    el.querySelector('.rest-time').textContent = over ? 'Go' : mmss(Math.ceil(left));
    el.querySelector('.rest-track i').style.width = (over ? 100 : Math.max(0, Math.min(100, 100 - (left / r.total) * 100))) + '%';
    if (!restTick) { restTick = setInterval(paintRest, 250); }
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-rest]') : null;
    if (!b || !state.restTimer) { return; }
    var r = state.restTimer, d = b.dataset.rest;
    if (d === 'skip') { stopRest(); return; }
    var now = Date.now();
    if (r.end <= now && Number(d) < 0) { return; }
    r.end = Math.max(now, r.end + Number(d) * 1000);
    r.total = Math.max(15, r.total + Number(d));
    r.rang = r.end <= now;
    save(); paintRest();
  });


  // ---- protecting what is stored (v3 and the machine plan) ----

  // What was here before a Reset or an Import, kept in memory until the app is closed, so either
  // can be undone. { what: 'reset' | 'import', state }
  var undoState = null;
  function hasData(st) { return !!st && (Object.keys(st.logs || {}).length > 0 || (st.archive || []).length > 0); }

  // Sets typed but not logged (drafts) used to vanish on any re-render: a tab switch, Save, a swap.
  // They are collected from the page before a render and put back after it, per session, in
  // memory only: a draft is still not a logged set and never reaches the log.
  var draftStore = {}, shownSession = null;
  // A weight changed on a set becomes the weight of every set after it that is not logged yet and
  // whose weight was not set by hand: change it once (say to 87.5 in Edit set), not set by set.
  // Main-lift sets are exempt, because a wave ramp prescribes a different weight for each.
  function followWeight(card, i) {
    if (!V3_LOGGING || !card || card.classList.contains('main')) { return; }
    var src = card.querySelector('.in-kg[data-i="' + i + '"]');
    if (!src || src.value === '') { return; }
    card.querySelectorAll('.editor').forEach(function (ed) {
      var j = ed.dataset.i;
      if (Number(j) <= Number(i) || isLogged(ed)) { return; }
      var kg = ed.querySelector('.in-kg');
      if (kg.dataset.touched) { return; }
      kg.value = src.value;
      kg.dataset.follow = '1';
      refreshCell(card, j);
    });
  }

  function collectDrafts() {
    if (!shownSession) { return; }
    var cards = document.querySelectorAll('#app .card.slot');
    if (!cards.length) { return; }
    var found = {}, any = false;
    cards.forEach(function (card) {
      card.querySelectorAll('.editor').forEach(function (ed) {
        if (ed.dataset.logged === '1') { return; }
        var reps = ed.querySelector('.in-reps').value, kgEl = ed.querySelector('.in-kg'), rir = ed.querySelector('.in-rir').value;
        if (reps === '' && !kgEl.dataset.touched && !kgEl.dataset.follow) { return; }
        found[card.dataset.slot + '|' + ed.dataset.i] = { m: card.dataset.movement, reps: reps, rir: rir, kg: kgEl.value, touched: !!kgEl.dataset.touched, follow: !!kgEl.dataset.follow };
        any = true;
      });
    });
    if (any) { draftStore[shownSession] = found; } else { delete draftStore[shownSession]; }
  }
  function restoreDrafts() {
    if (state.ui.tab !== 'today' || state.testWeek || !started()) { shownSession = null; return; }
    shownSession = logKey(state.cursor.week, state.cursor.day);
    var d = draftStore[shownSession];
    if (!d) { return; }
    Object.keys(d).forEach(function (k) {
      var slot = k.split('|')[0], i = k.split('|')[1], x = d[k];
      var card = document.querySelector('#app .card.slot[data-slot="' + slot + '"]');
      // Not onto a different exercise (a swap), and not over a set that has since been logged.
      if (!card || nameKey(card.dataset.movement) !== nameKey(x.m)) { return; }
      var ed = card.querySelector('.editor[data-i="' + i + '"]');
      if (!ed || ed.dataset.logged === '1') { return; }
      if (x.reps !== '') { ed.querySelector('.in-reps').value = x.reps; }
      if (x.rir !== '') { ed.querySelector('.in-rir').value = x.rir; }
      var kgEl = ed.querySelector('.in-kg');
      if (x.touched) { kgEl.value = x.kg; kgEl.dataset.touched = '1'; }
      // A weight that followed an earlier set's change, kept as well (it is still not yours by hand).
      else if (x.follow) { kgEl.value = x.kg; kgEl.dataset.follow = '1'; }
    });
  }
  function dropDrafts(week, day) { delete draftStore[logKey(week, day)]; shownSession = null; }

  // Ask the browser to keep the app's data instead of clearing it when space is short or the app
  // has not been opened for a while. It may say no; either way Setup says which.
  var storageKept = null, persistAsked = false;
  function askPersist() {
    if (persistAsked || !navigator.storage || !navigator.storage.persist) { return; }
    persistAsked = true;
    try {
      navigator.storage.persist().then(function (ok) { storageKept = !!ok; paintStorage(); }).catch(function () { /* unknown */ });
    } catch (e) { /* unknown */ }
  }
  function paintStorage() {
    var el = document.getElementById('storage-status');
    if (!el) { return; }
    el.textContent = storageKept === true ? 'This browser has agreed to keep the app\'s data.'
      : storageKept === false ? 'This browser may clear the app\'s data if it is not opened for a while, so keep a backup.' : '';
  }

  // One backup file. On a phone it goes to the Share sheet (Save to Files, iCloud Drive, AirDrop);
  // elsewhere, or if sharing a file is not possible, it downloads. The backup is marked as taken
  // only once the file has actually gone: a cancelled Share sheet saves nothing. then(ok) is told.
  function backupNow(tag, then) {
    var day = new Date().toISOString().slice(0, 10);
    var name = (CFG.file || 'validus-v1') + (tag ? '-' + tag : '') + '-' + day + '.json';
    var json = JSON.stringify(state, null, 2);
    var taken = function () {
      state.backupThrough = maxLoggedWeek(); state.lastExportAt = day; save();
      if (then) { then(true); }
    };
    if (typeof File === 'function' && navigator.canShare && navigator.share) {
      var file = null;
      try { file = new File([json], name, { type: 'application/json' }); } catch (e) { file = null; }
      if (file && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: name }).then(taken).catch(function (err) {
          if (err && err.name === 'AbortError') { if (then) { then(false); } return; }
          download(new Blob([json], { type: 'application/json' }), name); taken();
        });
        return;
      }
    }
    download(new Blob([json], { type: 'application/json' }), name);
    taken();
  }
  // The Data card's Reset, in a section of its own so it is not next to Export.
  function resetSectionHtml() {
    return '<section class="card danger-zone"><h2>Reset</h2>' +
      '<p class="hint">Wipes every logged session, finished cycles and your settings on this phone, back to a fresh start. ' +
      'A backup is saved first, and it can be undone until you close the app.</p>' +
      '<button type="button" class="danger" data-action="reset">Reset everything</button></section>';
  }

  // ---- session clock, sets done, keeping the screen on ----
  // Live while the session is going (a set logged in the last two hours), the session's length after.
  var clockTick = null;
  // Minutes from a session's first logged set to its last, or null if there is no believable time: a
  // set corrected days later used to stretch it to days.
  function sessionSpan(l) {
    if (!l || !l.startedAt || !l.lastAt) { return null; }
    var m = (l.lastAt - l.startedAt) / 60000;
    return m >= 0 && m <= 360 ? m : null;
  }
  // Whether a set logged now belongs to the session's own time: nothing logged in it yet, or the
  // last set was under two hours ago. Filling in or fixing an old session is not training it.
  function sessionOpen(l) {
    if (!l) { return true; }
    if (!l.lastAt) {
      return !Object.keys(l.slots || {}).some(function (id) { return (l.slots[id].sets || []).some(function (x) { return x && x.reps; }); });
    }
    return sessionLive(l);
  }
  function sessionLive(l) { return !!(l && l.startedAt && l.lastAt && Date.now() - l.lastAt < 2 * 3600000); }
  function hms(ms) {
    var t = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = t % 60;
    return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }
  function paintSessPills() {
    var sets = document.querySelector('#app .card.sess .jg-sets');
    if (sets) {
      var all = document.querySelectorAll('#app .card.slot:not([data-skipped]) .setcell').length;
      var done = document.querySelectorAll('#app .card.slot:not([data-skipped]) .setcell.done').length;
      sets.textContent = done + ' / ' + all + ' sets';
      sets.hidden = !all;
    }
    var clock = document.querySelector('#app .card.sess .sess-clock');
    var l = state.logs[logKey(state.cursor.week, state.cursor.day)];
    if (clock) {
      if (sessionSpan(l) !== null) {
        clock.hidden = false;
        clock.textContent = sessionLive(l) ? '⏱ ' + hms(Date.now() - l.startedAt) : Math.max(1, Math.round(sessionSpan(l))) + ' min';
      } else { clock.hidden = true; }
    }
    var live = !!clock && sessionLive(l);
    if (live && !clockTick) { clockTick = setInterval(paintSessPills, 1000); }
    if (!live && clockTick) { clearInterval(clockTick); clockTick = null; }
  }
  // The screen stays on while a session is going (Setup can turn it off). Older iOS ignored this in
  // home-screen apps, so it is a best effort: nothing breaks where it is missing.
  var wakeLock = null;
  function syncWake() {
    if (!('wakeLock' in navigator)) { return; }
    var l = state.logs[logKey(state.cursor.week, state.cursor.day)];
    var want = state.settings.keepAwake !== false && state.ui.tab === 'today' && document.visibilityState === 'visible' && sessionLive(l);
    if (want && !wakeLock) {
      navigator.wakeLock.request('screen').then(function (w) {
        wakeLock = w;
        w.addEventListener('release', function () { if (wakeLock === w) { wakeLock = null; } });
      }).catch(function () { wakeLock = null; });
    } else if (!want && wakeLock) {
      var w0 = wakeLock; wakeLock = null;
      try { w0.release(); } catch (e) { /* already gone */ }
    }
  }
  document.addEventListener('visibilitychange', function () { syncWake(); });
  // Dark, light, or match the phone, for the v3 look (the plain builds have no theme of their own).
  function applyTheme() {
    var t = state.settings.theme === 'light' || state.settings.theme === 'auto' ? state.settings.theme : 'dark';
    document.documentElement.setAttribute('data-theme', t);
  }

  // ---- personal records ----
  // Bests at an exercise from every session before this one, this cycle and the archive. A set of
  // more than 10 reps does not count towards the estimated 1RM (Epley runs high past that).
  function sessionRank(cycle, week, day) { return cycle * 10000 + week * 10 + day; }
  function priorBests(movement, week, day) {
    var key = nameKey(movement), me = sessionRank(state.cycle || 1, week, day);
    var b = { any: false, e1rm: null, kg: null, sets: [] };
    function scan(logs, cycle) {
      Object.keys(logs || {}).forEach(function (k) {
        var w = Number(k.split('|')[0]), d = Number(k.split('|')[1]);
        if (sessionRank(cycle, w, d) >= me) { return; }
        var l = logs[k];
        Object.keys(l.slots || {}).forEach(function (id) {
          var e = l.slots[id];
          if (!e || nameKey(e.movement) !== key) { return; }
          (e.sets || []).forEach(function (x) {
            if (!x || !x.reps || x.kg === null || x.kg === undefined) { return; }
            b.any = true; b.sets.push(x);
            if (x.reps <= 10) { var v = resultE1RM(x.kg, x.reps); if (b.e1rm === null || v > b.e1rm) { b.e1rm = v; } }
            if (b.kg === null || x.kg > b.kg) { b.kg = x.kg; }
          });
        });
      });
    }
    scan(state.logs, state.cycle || 1);
    (state.archive || []).forEach(function (a) { scan(a.logs, a.cycle); });
    return b;
  }
  function mostRepsAt(sets, kg) {
    var best = null;
    sets.forEach(function (x) { if (x.kg >= kg && (best === null || x.reps > best)) { best = x.reps; } });
    return best;
  }
  // For each set in order: the records it sets against everything before this session and the sets
  // before it today. Nothing is a record on the first time an exercise is done.
  function setRecords(b, sets) {
    var seen = [], e1 = b.e1rm, kg = b.kg;
    return (sets || []).map(function (x) {
      if (!x || !x.reps || x.kg === null || x.kg === undefined) { return null; }
      var out = null;
      if (b.any) {
        var kinds = [], v = x.reps <= 10 ? resultE1RM(x.kg, x.reps) : null;
        if (v !== null && (e1 === null || v > e1 + 0.01)) { kinds.push({ k: 'e1rm', text: 'est. 1RM ' + fmt(Math.round(v * 2) / 2) + ' ' + U() + (e1 !== null ? ' (was ' + fmt(Math.round(e1 * 2) / 2) + ')' : '') }); }
        if (kg === null || x.kg > kg) { kinds.push({ k: 'kg', text: 'heaviest, ' + fmt(x.kg) + ' ' + U() + (kg !== null ? ' (was ' + fmt(kg) + ')' : '') }); }
        var before = mostRepsAt(b.sets.concat(seen), x.kg);
        if (!kinds.length && before !== null && x.reps > before) { kinds.push({ k: 'reps', text: x.reps + ' reps at ' + fmt(x.kg) + ' ' + U() + ' (was ' + before + ')' }); }
        if (kinds.length) { out = kinds; }
      }
      if (x.reps <= 10) { var v2 = resultE1RM(x.kg, x.reps); if (e1 === null || v2 > e1) { e1 = v2; } }
      if (kg === null || x.kg > kg) { kg = x.kg; }
      seen.push(x);
      return out;
    });
  }
  // Puts a PR badge on each logged set on Today that set one; returns them by card for the toast.
  function paintPrs() {
    if (state.ui.tab !== 'today' || state.testWeek) { return {}; }
    var week = state.cursor.week, day = state.cursor.day;
    var log = state.logs[logKey(week, day)] || { slots: {} };
    var found = {};
    document.querySelectorAll('#app .card.slot').forEach(function (card) {
      var entry = log.slots[card.dataset.slot];
      var recs = entry && entry.sets ? setRecords(priorBests(card.dataset.movement, week, day), entry.sets) : [];
      card.querySelectorAll('.setcell').forEach(function (cell) {
        var i = Number(cell.dataset.i), r = recs[i];
        var tag = cell.querySelector('.c-pr');
        if (r && cell.classList.contains('done')) {
          if (!tag) { tag = document.createElement('span'); tag.className = 'c-pr'; tag.textContent = 'PR'; cell.appendChild(tag); }
          tag.title = r.map(function (x) { return x.text; }).join(' · ');
        } else if (tag) { tag.remove(); }
      });
      found[card.dataset.slot] = recs;
    });
    return found;
  }

  // ---- session summary, shown when Finish is pressed ----
  function stampSet() {
    var l = state.logs[logKey(state.cursor.week, state.cursor.day)];
    if (!l) { return; }
    var now = Date.now();
    if (!l.startedAt) { l.startedAt = now; }
    l.lastAt = now;
  }
  function sessionStats(week, day) {
    var log = state.logs[logKey(week, day)];
    var pres = E.prescribeDay(programme(), week, day, ctx());
    var planned = pres.reduce(function (t, p) { return t + p.sets.length; }, 0);
    var st = { planned: planned, sets: 0, volume: 0, skipped: [], prs: [], amraps: [], minutes: null };
    if (!log) { return st; }
    pres.forEach(function (p) {
      var e = log.slots[p.id];
      if (!e) { return; }
      if (e.skipped) { st.skipped.push(e.movement || p.movement); }
      var sets = (e.sets || []).filter(function (x) { return x && x.reps; });
      st.sets += sets.length;
      sets.forEach(function (x) { if (x.kg) { st.volume += x.kg * x.reps; } });
      var recs = setRecords(priorBests(e.movement || p.movement, week, day), e.sets);
      var best = null;
      recs.forEach(function (r) { if (r) { best = r; } });
      if (best) { st.prs.push({ name: e.movement || p.movement, text: best.map(function (x) { return x.text; }).join(' · ') }); }
      if (isWaveSlot(p.slot)) {
        var last = p.sets[p.sets.length - 1], got = e.sets && e.sets[p.sets.length - 1];
        if (last && last.amrap && got && got.reps) { st.amraps.push({ name: p.movement, kg: got.kg, reps: got.reps, std: last.reps }); }
      }
    });
    if (sessionSpan(log)) { st.minutes = Math.max(1, Math.round(sessionSpan(log))); }
    st.volume = Math.round(st.volume);
    return st;
  }
  function summaryHtml(week, day) {
    var st = sessionStats(week, day);
    var prev = week > 1 ? sessionStats(week - 1, day) : null;
    var dayName = programme().days[day].name;
    function tile(label, value, delta) {
      return '<div class="sum-tile"><div class="sum-k">' + label + '</div><div class="sum-v">' + value + '</div>' + (delta ? '<div class="sum-d">' + delta + '</div>' : '') + '</div>';
    }
    var volDelta = '';
    if (prev && prev.volume > 0 && st.volume > 0) {
      var pct = Math.round((st.volume / prev.volume - 1) * 100);
      volDelta = (pct > 0 ? '+' : '') + pct + '% on week ' + (week - 1);
    }
    var setsDelta = prev && prev.sets ? (st.sets - prev.sets > 0 ? '+' : '') + (st.sets - prev.sets) + ' on week ' + (week - 1) : '';
    return '<div class="sum-card" role="dialog" aria-modal="true" aria-labelledby="sum-title">' +
      '<div class="sum-kicker">Week ' + week + ' · ' + esc(dayName) + '</div>' +
      '<h2 id="sum-title">Session done</h2>' +
      '<div class="sum-tiles">' +
      tile('Time', st.minutes === null ? '–' : st.minutes + ' min', st.minutes === null ? '' : 'first set to last') +
      tile('Sets', st.sets + ' / ' + st.planned, setsDelta) +
      tile('Volume', st.volume ? st.volume.toLocaleString('en-GB') + ' ' + U() : '–', volDelta) +
      (readinessScore(readinessFor(week, day)) !== null ? tile('Readiness', readinessScore(readinessFor(week, day)) + ' / 5', 'coming in') : '') +
      '</div>' +
      (st.amraps.length ? '<h3>Last sets</h3><ul class="sum-list">' + st.amraps.map(function (a) {
        return '<li><b>' + esc(a.name) + '</b> ' + fmt(a.kg) + ' × ' + a.reps + (a.reps > a.std ? ' · ' + (a.reps - a.std) + ' over the standard' : a.reps < a.std ? ' · ' + (a.std - a.reps) + ' under the standard' : ' · on the standard') + '</li>';
      }).join('') + '</ul>' : '') +
      summaryTmHtml(week, day) +
      '<h3>Personal records</h3>' + (st.prs.length ? '<ul class="sum-list">' + st.prs.map(function (p) {
        return '<li><span class="c-pr">PR</span> <b>' + esc(p.name) + '</b> ' + esc(p.text) + '</li>';
      }).join('') + '</ul>' : '<p class="hint">None this time.</p>') +
      (st.skipped.length ? '<p class="hint">Skipped: ' + esc(st.skipped.join(', ')) + '</p>' : '') +
      '<div class="row sum-btns"><button type="button" data-copy-session="' + week + '|' + day + '">Copy for coaching</button>' +
      '<button type="button" class="primary" data-summary-close>Close</button></div></div>';
  }

  // The session as plain text, to paste into a coaching check-in (or anywhere else): what was
  // planned, what was done set by set, skips with their reasons, records, readiness and time.
  function sessionText(week, day) {
    var log = state.logs[logKey(week, day)];
    var pres = E.prescribeDay(programme(), week, day, ctx());
    var st = sessionStats(week, day);
    var u = U();
    var head = 'Week ' + week + ' · ' + programme().days[day].name + ' · ' + E.phaseFor(week) +
      (log && log.date ? ' · ' + log.date : '') + (st.minutes ? ' · ' + st.minutes + ' min' : '');
    var lines = [head];
    var r = readinessFor(week, day);
    if (r && READINESS.some(function (q) { return r[q.id]; })) {
      lines.push('Readiness (5 = good): ' + READINESS.filter(function (q) { return r[q.id]; }).map(function (q) { return q.short + ' ' + r[q.id] + '/5'; }).join(', ') +
        (readinessScore(r) !== null ? ' (score ' + readinessScore(r) + '/5)' : ''));
    }
    pres.forEach(function (p) {
      var e = log && log.slots[p.id];
      var target = p.sets.length + ' × ' + p.sets[0].reps + (p.sets[0].top ? '-' + p.sets[0].top : '') + (p.sets[p.sets.length - 1].amrap ? '+' : '');
      if (e && e.skipped) {
        lines.push(p.movement + ': skipped (' + e.skipped.reason + (e.skipped.note ? ': ' + e.skipped.note : '') + ')');
        return;
      }
      var done = (e && e.sets || []).map(function (x) {
        if (!x || x.reps === null || x.reps === undefined) { return null; }
        return (x.kg !== null && x.kg !== undefined ? fmt(x.kg) + '×' : '') + x.reps + (x.rir !== null && x.rir !== undefined ? ' @' + x.rir : '');
      }).filter(function (x) { return x; });
      var name = p.movement !== (e && e.movement) && e && e.movement ? e.movement : p.movement;
      lines.push(name + ' (' + target + (isWaveSlot(p.slot) && p.sets[p.sets.length - 1].kg ? ', top ' + fmt(p.sets[p.sets.length - 1].kg) + ' ' + u : '') + '): ' +
        (done.length ? done.join(', ') : 'not done'));
    });
    lines.push('Sets ' + st.sets + '/' + st.planned + (st.volume ? ' · volume ' + st.volume.toLocaleString('en-GB') + ' ' + u : ''));
    if (st.prs.length) { lines.push('Records: ' + st.prs.map(function (x) { return x.name + ' ' + x.text; }).join('; ')); }
    lines.push('(@ = reps left)');
    return lines.join('\n');
  }
  function copyText(text) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      return ok;
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return fallback(); });
    }
    return Promise.resolve(fallback());
  }
  function copySession(week, day) {
    var text = sessionText(week, day);
    copyText(text).then(function (ok) {
      if (ok) { toast('Session copied · paste it into your check-in'); return; }
      // Nothing could reach the clipboard: show the text to copy by hand.
      var box = document.createElement('div');
      box.id = 'sess-summary';
      box.innerHTML = '<div class="sum-card" role="dialog" aria-modal="true"><h2>Copy this</h2><textarea class="copy-box" rows="12" readonly></textarea>' +
        '<div class="row sum-btns"><button type="button" class="primary" data-summary-close>Close</button></div></div>';
      var old = document.getElementById('sess-summary'); if (old) { old.remove(); }
      document.body.appendChild(box);
      box.querySelector('textarea').value = text;
      box.querySelector('textarea').select();
    });
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-copy-session]') : null;
    if (!b) { return; }
    if (state.ui.tab === 'today') { readSession(); }
    var wd = b.dataset.copySession.split('|');
    copySession(Number(wd[0]), Number(wd[1]));
  });
  function showSummary(week, day) {
    var old = document.getElementById('sess-summary');
    if (old) { old.remove(); }
    var el = document.createElement('div');
    el.id = 'sess-summary';
    el.innerHTML = summaryHtml(week, day);
    document.body.appendChild(el);
    document.body.classList.add('summary-open');
  }
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (t.closest && (t.closest('[data-summary-close]') || t.id === 'sess-summary')) {
      var el = document.getElementById('sess-summary');
      if (el) { el.remove(); }
      document.body.classList.remove('summary-open');
    }
  });

  // v3: while a set's editor is open the Back / Save / Finish bar is hidden. It
  // floats just above the tab bar, so it can sit right over an editor's Log set
  // button, and a stray tap on Save or Finish mid-entry re-renders the page or
  // ends the session. Every logged set saves itself, so nothing is lost by it
  // being away; it comes back as soon as the editor closes.
  function syncEditing() {
    if (!V3_LOGGING) { return; }
    document.body.classList.toggle('editing', !!document.querySelector('#app .editor:not([hidden])'));
  }

  function setAction(btn, a) {
    setActionInner(btn, a);
    syncEditing();
  }

  function setActionInner(btn, a) {
    var card = btn.closest('.card.slot');
    if (!card) { return; }
    if (a === 'cell') {
      var ci = btn.dataset.i;
      var target = card.querySelector('.editor[data-i="' + ci + '"]');
      var opening = target.hidden;
      document.querySelectorAll('#app .editor').forEach(function (e) { e.hidden = true; });
      document.querySelectorAll('#app .setcell.open').forEach(function (c) { c.classList.remove('open'); });
      if (opening) { target.hidden = false; btn.classList.add('open'); }
      return;
    }
    var ed = btn.closest('.editor');
    var i = ed.dataset.i;
    var reps = ed.querySelector('.in-reps'), rir = ed.querySelector('.in-rir');
    if (a === 'kg-add') {
      var kgIn = ed.querySelector('.in-kg');
      kgIn.value = Math.max(0, Math.round(((num(kgIn.value) || 0) + Number(btn.dataset.d)) * 100) / 100);
      kgIn.dataset.touched = '1';
      refreshCell(card, i); followWeight(card, i); persistSession();
      return;
    }
    if (a === 'step') {
      var input = btn.parentNode.querySelector('input');
      var cur = num(input.value);
      if (cur === null) {
        // An empty box steps from the target, so "−" on a missed set means one short.
        if (input === reps) { cur = num(ed.dataset.treps) || 0; }
        else if (input === rir) { cur = num(ed.dataset.trir) === null ? 2 : num(ed.dataset.trir); }
        else { cur = 0; }
      }
      input.value = Math.max(0, Math.round((cur + Number(btn.dataset.d)) * 100) / 100);
      if (input.classList.contains('in-kg')) { input.dataset.touched = '1'; }
      refreshCell(card, i);
      if (input.classList.contains('in-kg')) { followWeight(card, i); }
      persistSession();
      return;
    }
    var cell = card.querySelector('.setcell[data-i="' + i + '"]');
    // Saving a set that was already logged, or filling in an old session, is a correction: it does
    // not move the session's clock or start a rest.
    var was = state.logs[logKey(state.cursor.week, state.cursor.day)];
    var inSession = a === 'log-set' && ed.dataset.logged !== '1' && sessionOpen(was);
    // Coming back to a session later the same day still wants its rests, but not the gap in its time.
    var training = inSession || (a === 'log-set' && ed.dataset.logged !== '1' && !!was && !!was.lastAt && new Date(was.lastAt).toDateString() === new Date().toDateString());
    if (a === 'log-set') {
      if (reps.value === '') {
        // The AMRAP set exists to record what you actually got, and on a
        // Realization week that number becomes the next training max, so
        // nothing is assumed for it. Any other set can be "did the plan" —
        // for a rep range that is the bottom, the least the plan asked for,
        // so an untyped set can never be what earns a weight increase.
        if (ed.dataset.amrap === '1') {
          ed.querySelector('.ed-hint').textContent = 'Enter the reps you got — nothing is assumed for this set.';
          return;
        }
        reps.value = ed.dataset.treps;
      }
      // RIR is never filled in: it is a measurement, not a plan. Progression
      // needs the real number, and a made-up one would also silence the
      // "no RIR logged" warning.
      ed.dataset.logged = '1';
    } else if (a === 'clear-set') {
      reps.value = ''; rir.value = ''; ed.dataset.logged = '0';
    }
    refreshCell(card, i);
    ed.hidden = true; cell.classList.remove('open');
    if (a === 'log-set') { unlockAudio(); askPersist(); }
    persistSession();
    if (a === 'log-set') {
      // After the save: the session's log does not exist until its first set is read.
      if (inSession) { stampSet(); save(); }
      paintSessPills();
      var recs = (paintPrs()[card.dataset.slot] || [])[Number(i)];
      if (recs) { toast('PR · ' + card.dataset.movement + ': ' + recs.map(function (x) { return x.text; }).join(' · '), 3500); }
      // Rest after every set but the session's last.
      // No rest between the two halves of a superset: straight on to the partner.
      if (!training) { /* a correction: any rest already running is left alone */ }
      else if (card.classList.contains('ss-a')) { stopRest(); }
      else if (document.querySelector('#app .card.slot:not([data-skipped]) .setcell:not(.done)')) { startRest(card); } else { stopRest(); }
      syncWake();
    }
    if (a === 'log-set') {
      var next = card.querySelector('.setcell:not(.done)');
      // The set that opens next starts from this set's weight — unless you have
      // already typed a weight for it, or it is a main-lift ramp.
      if (next && V3_LOGGING && !card.classList.contains('main')) {
        var ni = next.dataset.i;
        var nextKg = card.querySelector('.in-kg[data-i="' + ni + '"]');
        var thisKg = card.querySelector('.in-kg[data-i="' + i + '"]');
        if (nextKg && thisKg && thisKg.value !== '' && !nextKg.dataset.touched) {
          nextKg.value = thisKg.value;
          refreshCell(card, ni);
        }
      }
      if (next) { setAction(next, 'cell'); }
    }
  }

  function skipPanel(p) {
    return '<div class="swap-panel skip-panel"><div class="hint sm">Why skip it? Any sets you have already logged are kept.</div>' +
      '<input type="text" class="skip-note-in" maxlength="80" placeholder="Note (optional)">' +
      '<div class="skip-reasons">' + SKIP_REASONS.map(function (r) {
        return '<button type="button" class="small" data-action="skip-reason" data-slot="' + esc(p.id) + '" data-reason="' + esc(r) + '">' + esc(r) + '</button>';
      }).join('') + '<button type="button" class="small" data-action="skip-cancel">Cancel</button></div></div>';
  }

  function swapPanel(p) {
    var group = (movementInfo(p.movement) || {}).group;
    // Lifts that take an AMRAP own a training max and a wave, so they are not
    // something an accessory slot can become.
    var mains = E.progressingLifts(programme());
    var options = movementsIn(group).filter(function (m) { return m.name !== p.movement && mains.indexOf(m.name) === -1; });
    var opt = function (m) { return '<option value="' + esc(m.name) + '">' + esc(m.name) + ' · ' + esc(equipName(m.equip)) + '</option>'; };
    var list;
    // The machine plan puts the closest equivalents first (the programme's own list,
    // which can cross muscle groups where the evidence says it is a fair swap), then
    // the rest of the group.
    var near = [];
    if (near.length) {
      var nearKeys = near.map(function (m) { return nameKey(m.name); });
      var rest = options.filter(function (m) { return nearKeys.indexOf(nameKey(m.name)) === -1; });
      list = '<optgroup label="Closest swaps">' + near.map(opt).join('') + '</optgroup>' +
        (rest.length ? '<optgroup label="Same muscle">' + rest.map(opt).join('') + '</optgroup>' : '');
    } else { list = options.map(opt).join(''); }
    return '<div class="swap-panel"><label>' + 'Swap for' + ' <select class="swap-select">' + list +
      '<option value="__add__">+ Add your own…</option></select></label>' +
      '<div class="swap-add" hidden><input type="text" class="swap-name" placeholder="Exercise name"> ' +
      '<select class="swap-equip"><option value="">Equipment…</option>' +
      P0.equipment.map(function (eq) { return '<option value="' + eq + '">' + esc(equipName(eq)) + '</option>'; }).join('') +
      '</select></div>' +
      '<div class="row"><button type="button" class="small primary" data-action="swap-today" data-slot="' + esc(p.id) + '">Just today</button>' +
      '<button type="button" class="small" data-action="swap-forward" data-slot="' + esc(p.id) + '">From now on</button>' +
      '<button type="button" class="small" data-action="swap-cancel">Cancel</button></div>' +
      '<div class="hint sm">' + (FIXED_WEIGHTS ? 'The weight starts blank and fills from the new exercise\'s own history.' : 'The load resets to "your call"; the new exercise brings its own history.') +
      ' It brings its own reps too.</div></div>';
  }

  function fmtBox(n) { return n === null || n === undefined ? '' : n; }

  // Display names for every equipment class, used wherever one is picked or shown.
  var EQUIP_NAMES = {
    barbell: 'Barbell', dumbbell: 'Dumbbell', machine: 'Machine', cable: 'Cable',
    belt: 'Bodyweight + belt', kettlebell: 'Kettlebell', band: 'Band',
    bodyweight: 'Bodyweight', cardio: 'Cardio machine'
  };
  function equipName(id) { return EQUIP_NAMES[id] || id; }

  var EQUIP_LABELS = [
    { id: 'barbell', label: 'Barbell', note: 'Smallest pair of plates — 1.25 kg each side' },
    { id: 'dumbbell', label: 'Dumbbells', note: 'The gap between one dumbbell and the next' },
    { id: 'machine', label: 'Machines', note: 'Selectorised stacks, leg press, hack squat' },
    { id: 'cable', label: 'Cables', note: 'Often the same stack increment as the machines' },
    { id: 'belt', label: 'Bodyweight + belt', note: 'Chin-ups, dips — the plate you hang on' },
    { id: 'kettlebell', label: 'Kettlebells', note: 'The gap between one kettlebell and the next' }
  ];

  // Open loads have no prescribed number, so the box would otherwise start
  // blank every session. Suggest last time's weight for that set instead —
  // it's still just a prefill: a set only logs once reps are entered, so
  // this can't record a set you didn't do. If last time earned a progression
  // bump (see progressAccessories), the suggestion carries that bump forward
  // without rewriting what you actually logged.
  function suggestedKgFor(movement, week, day, i) {
    var prev = lastTime(movement, week, day);
    if (!prev) { return null; }
    var prevSets = prev.entry.sets || [];
    var bump = prev.entry.suggestBump || 0;
    var exact = prevSets[i];
    if (exact && exact.kg !== null && exact.kg !== undefined) { return exact.kg + bump; }
    for (var j = prevSets.length - 1; j >= 0; j--) {
      if (prevSets[j] && prevSets[j].kg !== null && prevSets[j].kg !== undefined) { return prevSets[j].kg + bump; }
    }
    return null;
  }

  // A slot whose exercise was changed in Block after sets were logged in it: the logged sets stay
  // under the exercise they were done with (kept aside under slotId~n, as a swap on Today keeps
  // them), instead of being shown, and then saved, as sets of the new one.
  function keepLoggedNames(week, day) {
    var log = state.logs[logKey(week, day)];
    if (!log || !log.slots) { return; }
    var moved = false;
    E.slotsFor(programme(), week, day, { all: true }).forEach(function (sl) {
      var e = log.slots[sl.id], n = 1;
      if (e && (!e.movement || nameKey(e.movement) === nameKey(sl.movement))) { return; }
      // Changed back again: its own sets come back with it.
      var own = Object.keys(log.slots).filter(function (k) { return k.indexOf(sl.id + '~') === 0 && nameKey(log.slots[k].movement || '') === nameKey(sl.movement); })[0];
      if (!e && !own) { return; }
      var back = own ? log.slots[own] : null;
      if (own) { delete log.slots[own]; }
      if (e) {
        while (log.slots[sl.id + '~' + n]) { n++; }
        log.slots[sl.id + '~' + n] = e;
        delete log.slots[sl.id];
      }
      if (back) { log.slots[sl.id] = back; }
      moved = true;
    });
    if (moved) { save(); }
  }

  function viewToday() {
    // A test week before the first block steps aside while its results are looked over in the set-up.
    if (state.testWeek && (started() || !state.testWeek.aside)) { return viewTest(); }
    if (!started()) { return welcomeView(); }
    var week = state.cursor.week, day = state.cursor.day;
    keepLoggedNames(week, day);
    var prescribed = E.prescribeDay(programme(), week, day, ctx());
    var done = state.logs[logKey(week, day)] && state.logs[logKey(week, day)].date;
    var endNote = week < P0.weeks ? ''
      : '<div class="card"><p class="hint" style="margin:0">Last week of cycle ' + (state.cycle || 1) + '. When the deload is done, start the next cycle from Setup.</p>' +
        '<div class="row"><button type="button" class="small" data-action="tab" data-tab="setup">Go to Setup</button></div></div>';
    return sessionHeader(week, day) + tmDueCard(week, day) + readinessCard(week, day) + endNote +
      prescribed.map(function (p, i) {
        var html = renderSlot(p, week, day, i);
        var startsPair = function (q) { return q && ((q.slot && q.slot.ss) || /superset with/i.test(q.note || (q.slot && q.slot.note) || '')); };
        if (startsPair(p) && prescribed[i + 1]) { return html.replace('class="card slot', 'class="card slot ss-a'); }
        if (startsPair(prescribed[i - 1])) { return html.replace('class="card slot', 'class="card slot ss-b'); }
        return html;
      }).join('') +
      (done ? '<p class="hint">Logged ' + esc(done) + '</p>' : '') +
      '<div class="actionbar">' +
      '<button type="button" data-action="skip-back" aria-label="Previous session">‹ Back</button>' +
      '<button type="button" data-action="save-session">Save</button>' +
      '<button type="button" class="primary" data-action="finish-session">Finish · next ›</button>' +
      '</div>';
  }

  /* ---------------- block editing ---------------- */

  function daysLogged(week) {
    var n = 0;
    for (var d = 0; d < state.programme.days.length; d++) {
      var l = state.logs[logKey(week, d)];
      if (l && l.date) { n++; }
    }
    return n;
  }

  // Shared by the Block browser and the Setup "start here" picker so both
  // list weeks the same way: wave and phase alongside the number, plus how
  // much of the week is already logged.
  function weekOptionsHtml(selectedWeek) {
    var total = state.programme.days.length;
    var opts = '';
    for (var w = 1; w <= P0.weeks; w++) {
      var dl = daysLogged(w);
      var mark = dl === total ? ' ✓' : dl > 0 ? ' · ' + dl + '/' + total : '';
      opts += '<option value="' + w + '"' + (w === selectedWeek ? ' selected' : '') + '>Week ' + w + ' — ' +
        E.waveFor(w, P0.waveSlots) + ' · ' + E.phaseFor(w) + mark + '</option>';
    }
    return opts;
  }

  // A slot in a few words: "3 × 8–12 · 60 kg".
  function slotLoadText(s, week) {
    if (s.load.kind === 'wave') { return E.waveFor(week, P0.waveSlots) + ' wave'; }
    return s.sets + ' × ' + E.repsLabel(s.reps, E.repTop(s)) + ' · ' +
      (s.load.kind === 'weight' ? (s.load.kg === null || s.load.kg === undefined ? 'weight not set' : fmt(s.load.kg) + ' ' + U())
        : s.load.kind === 'pctTM' ? Math.round(s.load.pct * 1000) / 10 + '% of ' + (s.load.lift || s.movement)
        : s.load.kind === 'bodyweight' ? (s.load.added ? '+' + fmt(s.load.added) + ' ' + U() : 'bodyweight')
        : 'your call');
  }
  function blockVolumeHtml(pr, week) {
    var vol = E.weeklyVolume(pr, week, ctx());
    return Object.keys(vol).sort().map(function (g) { return pretty(g) + ' ' + vol[g]; }).join(' · ') +
      ' &nbsp;—&nbsp; <b>' + Object.keys(vol).reduce(function (t, g) { return t + vol[g]; }, 0) + ' sets</b>';
  }
  // Saves one card's boxes and repaints its summary in place: a re-render would take the focus out
  // of the box just tapped, or the button being tapped.
  function saveSlotCard(card) {
    readSlotEdits(card); save();
    var week = state.ui.blockWeek, day = state.ui.blockDay, pr = programme({ plan: true });
    var sl = E.slotsFor(pr, week, day, { all: true }).filter(function (x) { return x.id === card.dataset.slot; })[0];
    var meta = card.querySelector('.sum-load');
    if (sl && meta) { meta.textContent = slotLoadText(sl, week); }
    var vol = document.querySelector('#app .block-vol');
    if (vol) { vol.innerHTML = blockVolumeHtml(pr, week); }
    toast('Week ' + week + ' saved');
  }

  function viewBlock() {
    var week = state.ui.blockWeek, day = state.ui.blockDay;
    var pr = programme({ plan: true });
    var opts = weekOptionsHtml(week);
    var slots = E.slotsFor(pr, week, day);
    var trackedNames = state.lifts.map(function (l) { return l.name; });
    var progressing = E.progressingLifts(pr);

    var rows = slots.map(function (s) {
      var isMain = s.load.kind === 'wave';
      var pool = isMain ? progressing : movementsIn((movementInfo(s.movement) || {}).group || pr.groups[0]).map(function (m) { return m.name; });
      var groupSel = isMain ? '' :
        '<label>Group <select class="s-group">' + pr.groups.map(function (g) {
          var cur = (movementInfo(s.movement) || {}).group;
          return '<option value="' + g + '"' + (g === cur ? ' selected' : '') + '>' + pretty(g) + '</option>';
        }).join('') + '</select></label>';
      var movSel = '<label>Movement <select class="s-move" data-was="' + esc(s.movement) + '">' +
        pool.map(function (n) { return '<option value="' + esc(n) + '"' + (n === s.movement ? ' selected' : '') + '>' + esc(n) + '</option>'; }).join('') +
        (isMain ? '' : '<option value="__add__">+ Add your own…</option>') + '</select></label>';

      var loadCtl = '';
      if (!isMain) {
        loadCtl = '<label>Load <select class="s-loadkind">' +
          ['pctTM', 'weight', 'bodyweight', 'open'].map(function (k) {
            var lbl = { pctTM: '% of a TM', weight: 'fixed weight', bodyweight: 'bodyweight', open: 'your call' }[k];
            return '<option value="' + k + '"' + (k === s.load.kind ? ' selected' : '') + '>' + lbl + '</option>';
          }).join('') + '</select></label>';
        if (s.load.kind === 'pctTM') {
          loadCtl += '<label>of <select class="s-loadlift">' + trackedNames.map(function (n) {
            return '<option value="' + esc(n) + '"' + (n === (s.load.lift || s.movement) ? ' selected' : '') + '>' + esc(n) + '</option>';
          }).join('') + '</select></label>' +
            '<label>% <input type="number" step="0.5" class="s-pct" value="' + (Math.round(s.load.pct * 1000) / 10) + '"></label>' +
            '<span class="hint">Rises one step when it earns a progression — the percentage moves, never the training max.</span>';
        } else if (s.load.kind === 'weight') {
          loadCtl += '<label>' + U() + ' <input type="number" step="0.5" class="s-kg" value="' + (s.load.kg === null || s.load.kg === undefined ? '' : s.load.kg) + '"></label>';
        } else if (s.load.kind === 'bodyweight') {
          loadCtl += '<label>+ <input type="number" step="0.5" class="s-added" value="' + (s.load.added || 0) + '"></label>';
        } else if (s.load.kind === 'open') {
          loadCtl += '<span class="hint">No fixed number — you\'ll still enter what you actually lifted on the Today tab, same as every other slot. This just means the plan doesn\'t prescribe one for you.</span>';
        }
        loadCtl += '<label>Sets <input type="number" min="1" step="1" class="s-sets" value="' + s.sets + '"></label>' +
          '<label>Reps <input type="number" min="1" step="1" class="s-reps" value="' + s.reps + '"></label>' +
          '<label>to <input type="number" min="1" step="1" class="s-reps-top" value="' + (E.repTop(s) || '') + '" placeholder="–"></label>' +
          // A rep range progresses on reps alone, so in v3 its RIR box is hidden (it stays in the
          // page so a save keeps the number); fixed reps still need one.
          '<label' + (NO_RANGE_RIR && E.repTop(s) ? ' hidden' : '') + '>RIR <input type="number" min="0" step="1" class="s-rir" value="' + (s.rir === undefined ? '' : s.rir) + '"></label>' +
          // The equipment class decides the progression step for this exercise.
          '<label>Equipment <select class="s-equip" data-movement="' + esc(s.movement) + '">' +
          P0.equipment.map(function (eq) {
            var cur = (movementInfo(s.movement) || {}).equip;
            return '<option value="' + eq + '"' + (eq === cur ? ' selected' : '') + '>' + esc(equipName(eq)) + '</option>';
          }).join('') + '</select></label>' +
          '<span class="hint">' + (E.repTop(s)
            ? 'Range: keep the weight and add reps. Once every set reaches ' + E.repTop(s) + ', the weight goes up next session and you drop back to ' + s.reps + '.' +
              (NO_RANGE_RIR ? '' : ' RIR ' + (s.rir === undefined ? '?' : s.rir) + ' is where to stop, not a test.')
            : 'Fixed reps: the weight goes up when every set hits ' + s.reps + ' with a higher RIR than asked. Fill in "to" for a range.') + '</span>';
      } else {
        loadCtl = '<span class="hint">Sets, reps and percentages come from the ' + E.waveFor(week, P0.waveSlots) + ' wave table.</span>';
      }

      var open = !!blockOpen[day + '|' + s.id];
      var loadTxt = slotLoadText(s, week);
      return '<div class="card slotedit" data-slot="' + esc(s.id) + '">' +
        '<div class="slot-sum"><button type="button" class="sum-main" data-action="block-toggle" data-slot="' + esc(s.id) + '" aria-expanded="' + open + '">' +
        '<span class="sum-name">' + esc(s.movement) + '</span>' +
        '<span class="sum-meta">' + (s.tag ? '<span class="kindtag ' + s.kind + '">' + esc(s.tag) + '</span> ' : '') + '<span class="sum-load">' + esc(loadTxt) + '</span></span></button>' +
        (isMain ? '' : '<span class="sum-move"><button type="button" class="small move-btn" data-action="block-move" data-dir="-1" data-slot="' + esc(s.id) + '" aria-label="Move up"' + (canMoveSlot(day, s.id, -1, week) ? '' : ' disabled') + '>▲</button>' +
          '<button type="button" class="small move-btn" data-action="block-move" data-dir="1" data-slot="' + esc(s.id) + '" aria-label="Move down"' + (canMoveSlot(day, s.id, 1, week) ? '' : ' disabled') + '>▼</button></span>') +
        '</div>' +
        '<div class="slot-body"' + (open ? '' : ' hidden') + '>' +
        '<div class="row wrap">' + groupSel + movSel + '</div>' +
        '<div class="row wrap">' + loadCtl + '</div></div></div>';
    }).join('');

    var bl = state.logs[logKey(week, day)], trained = bl && bl.date;
    var here = week === state.cursor.week && day === state.cursor.day;
    return '<div class="card weekbar">' +
      '<select id="block-week">' + opts + '</select>' +
      pr.days.map(function (d, i) {
        var dlog = state.logs[logKey(week, i)];
        return '<button type="button" class="daytab' + (i === day ? ' active' : '') + '" data-action="block-day" data-day="' + i + '">' + esc(d.name) + (dlog && dlog.date ? ' ✓' : '') + '</button>';
      }).join('') + '</div>' +
      '<p class="hint block-state">' + (trained ? '<b>You have trained this session.</b> Changes here alter the plan it shows, not the sets you logged.'
        : here ? '<b>This is your next session.</b>' : 'A session to come.') +
      ' Changes save as you make them, for <b>this week only</b> unless you apply them to the whole block. The main lifts\' sets and percentages come from the wave table.</p>' +
      '<div class="row block-tools"><button type="button" class="small" data-action="block-all" data-mode="' + (slots.every(function (x) { return blockOpen[day + '|' + x.id]; }) ? 'collapse' : 'expand') + '">' +
      (slots.every(function (x) { return blockOpen[day + '|' + x.id]; }) ? 'Collapse all' : 'Expand all') + '</button>' +
      '<span class="hint" style="margin:0">Tap an exercise to edit it. ▲▼ change the order.</span></div>' +
      rows + blockFitHtml(pr, week, day) +
      '<div class="card"><div class="row">' +
      '<button type="button" class="primary" data-action="jump-here">Train this session</button>' +
      '<button type="button" data-action="push-all">Apply to all ' + P0.weeks + ' weeks</button></div></div>' +
      '<div class="card"><h3>Week ' + week + ' sets by group</h3><p class="hint block-vol">' + blockVolumeHtml(pr, week) + '</p></div>';
  }

  /* ---------------- setup ---------------- */

  // The rest timer's two defaults and its sound (v3 and the machine plan).
  function restSetupHtml() {
    return '<h2>Rest timer</h2>' +
      '<p class="hint">Starts when you log a set and counts down on screen. About 3 minutes between heavy sets keeps the next one strong; 90 seconds suits most accessories.</p>' +
      '<div class="row wrap">' +
      '<label>Main lifts (sec) <input type="number" step="15" min="15" id="in-rest-main" value="' + restMain() + '"></label>' +
      '<label>Everything else (sec) <input type="number" step="15" min="15" id="in-rest-acc" value="' + restAcc() + '"></label>' +
      '<label class="check"><input type="checkbox" id="in-rest-sound"' + (state.settings.restSound === false ? '' : ' checked') + '> Sound when it ends</label></div>' +
      '<h2>Screen</h2><div class="row wrap">' +
      '<label class="check"><input type="checkbox" id="in-awake"' + (state.settings.keepAwake === false ? '' : ' checked') + '> Keep the screen on during a session</label>' +
      (document.getElementById('look-style') ? '<label>Theme <select id="in-theme">' + [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Match my phone']].map(function (o) {
        return '<option value="' + o[0] + '"' + ((state.settings.theme || 'dark') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select></label>' : '') + '</div>';
  }


  function viewSetup() {
    // v3: Setup has two views, the settings and a guide for a first-time user.
    var sv = state.ui.setupView === 'guide' ? 'guide' : 'settings';
    var sw = '<div class="seg" role="tablist" aria-label="Setup view" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:22px">' +
      [['settings', 'Settings'], ['guide', 'Guide']].map(function (o) {
        return '<button type="button" role="tab" aria-selected="' + (sv === o[0]) + '" class="' + (sv === o[0] ? 'on' : '') + '" data-action="setup-view" data-view="' + o[0] + '">' + o[1] + '</button>';
      }).join('') + '</div>';
    return sw + (sv === 'guide' ? guideHtml() : viewSetupSettings());
  }

  // Settings save as they are changed: there is no Save button to miss. box is the field just changed.
  function saveSetup(box) {
    // What the bar and plate boxes showed, taken before the unit can change: a value is
    // stored only if it was edited, so switching kg to lb does not save the kg bar as pounds.
    var shown = { bar: barKg(), ez: ezKg(), trap: trapKg(), plates: plateList().join(',') };
    // Checked first, so a bad plate list leaves nothing half-saved.
    var plBox = document.getElementById('in-plates'), plateNums = null;
    if (plBox) {
      var list = plBox.value.split(/[,\s]+/).map(Number).filter(function (x) { return x > 0; });
      if (!list.length) { toast('Type at least one plate, like 20, 10, 5, 2.5'); plBox.value = plateList().join(', '); if (box === plBox) { return; } }
      else { plateNums = list.filter(function (x, i) { return list.indexOf(x) === i; }).sort(function (x, y) { return y - x; }); }
    }
    document.querySelectorAll('.in-tm').forEach(function (el) {
      var v = num(el.value), l = state.lifts[Number(el.dataset.i)];
      if (v > 0 && v !== l.tm) { tmSettled(l.name); l.tm = v; }
    });
    document.querySelectorAll('.in-inc').forEach(function (el) {
      var v = num(el.value); if (v !== null) { state.lifts[Number(el.dataset.i)].inc = v; }
    });
    document.querySelectorAll('.in-step').forEach(function (el) {
      var v = num(el.value); if (v !== null && v > 0) { state.settings.increments[el.dataset.equip] = v; }
    });
    // Not every screen has every field (the machine plan has no maxes, bodyweight or nutrition).
    var fieldValue = function (id) { var el = document.getElementById(id); return el ? el.value : null; };
    state.settings.unit = fieldValue('in-unit') || state.settings.unit;
    var r = num(fieldValue('in-round')); if (r > 0) { state.settings.rounding = r; }
    var bw = num(fieldValue('in-bw')); if (bw !== null) { state.settings.bodyweight = bw; }
    var m = num(fieldValue('in-maint')); if (m !== null) { state.settings.maintenance = m; }
    var su = num(fieldValue('in-surplus')); if (su !== null) { state.settings.surplus = su; }
    var bar = num(fieldValue('in-bar')); if (bar !== null && bar >= 0 && bar !== shown.bar) { state.settings.barWeight = bar; }
    if (plateNums && plateNums.join(',') !== shown.plates) { state.settings.plates = plateNums; }
    var ez = num(fieldValue('in-ez')); if (ez !== null && ez >= 0 && ez !== shown.ez) { state.settings.ezBarWeight = ez; }
    var trap = num(fieldValue('in-trap')); if (trap !== null && trap >= 0 && trap !== shown.trap) { state.settings.trapBarWeight = trap; }
    {
      var rm = num(fieldValue('in-rest-main')); if (rm !== null && rm >= 15 && rm !== restMain()) { state.settings.restMain = rm; }
      var ra = num(fieldValue('in-rest-acc')); if (ra !== null && ra >= 15 && ra !== restAcc()) { state.settings.restAcc = ra; }
      var snd = document.getElementById('in-rest-sound'); if (snd) { state.settings.restSound = snd.checked; }
      var awake = document.getElementById('in-awake'); if (awake) { state.settings.keepAwake = awake.checked; }
      var th = fieldValue('in-theme'); if (th === 'dark' || th === 'light' || th === 'auto') { state.settings.theme = th; }
    }
    save();
    // The unit and the theme change what the page says or looks like; the rest is painted in place,
    // because a re-render would take the focus out of the box just tapped.
    if (box && (box.id === 'in-unit' || box.id === 'in-theme')) { render(); } else { paintSetup(); }
    toast('Saved');
  }
  // After a save: a box left blank or with a number that was refused goes back to the stored one, and
  // the figures worked out from the settings follow.
  function paintSetup() {
    var s = state.settings;
    var put = function (el, v) { if (el && el !== document.activeElement && num(el.value) !== num(v)) { el.value = v; } };
    document.querySelectorAll('.in-tm').forEach(function (el) { put(el, state.lifts[Number(el.dataset.i)].tm); });
    document.querySelectorAll('.in-inc').forEach(function (el) { put(el, state.lifts[Number(el.dataset.i)].inc); });
    document.querySelectorAll('.in-step').forEach(function (el) { put(el, s.increments[el.dataset.equip]); });
    [['in-round', s.rounding], ['in-bw', s.bodyweight], ['in-maint', s.maintenance], ['in-surplus', s.surplus], ['in-bar', barKg()], ['in-ez', ezKg()],
      ['in-trap', trapKg()], ['in-rest-main', restMain()], ['in-rest-acc', restAcc()]].forEach(function (x) { put(document.getElementById(x[0]), x[1]); });
    var pl = document.getElementById('in-plates');
    if (pl && pl !== document.activeElement) { pl.value = plateList().join(', '); }
    document.querySelectorAll('#app .tm-now').forEach(function (el) { el.textContent = tmNowText(el.dataset.lift); });
    // The start card on the same page (week 16) suggests from the training max.
    cycleProposals().forEach(function (pp) {
      var row = document.querySelector('.nc-row[data-lift="' + pp.name + '"]');
      if (row && pp.start !== null) { row.querySelector('.nc-tm').value = pp.start; }
    });
    var nut = document.getElementById('nutrition-out');
    if (nut) { nut.innerHTML = nutritionRowsHtml(); }
  }
  function tmNowText(name) {
    var lift = E.tracked(name, state.lifts);
    if (!started()) {
      var pp = cycleProposals().filter(function (x) { return nameKey(x.name) === nameKey(name); })[0];
      return pp && pp.start ? 'Start at ' + fmt(pp.start) : 'Not set yet';
    }
    return 'TM now ' + (lift ? fmt(lift.tm) : '–');
  }
  function nutritionRowsHtml() {
    var s = state.settings;
    // Protein is prescribed per kg of bodyweight; convert when the app is in lb
    // or the maths silently doubles the target.
    var bwKg = s.unit === 'lb' ? s.bodyweight * 0.45359237 : s.bodyweight;
    return '<tr><td>Protein</td><td><b>' + Math.round(bwKg * 2) + ' – ' + Math.round(bwKg * 2.2) + ' g/day</b></td><td class="hint">2.0–2.2 g/kg</td></tr>' +
      '<tr><td>Target calories</td><td><b>' + (s.maintenance + s.surplus) + ' kcal</b></td><td class="hint">Re-estimate maintenance every 2–3 weeks from your weight trend</td></tr>';
  }

  function viewSetupSettings() {
    var s = state.settings;
    var startCard = '<section class="card' + '' + '">' +
      '<h2>Start / jump to a week</h2>' +
      '<p class="hint">Currently set to <b>' + esc(programme().days[state.cursor.day].name) + ', Week ' + state.cursor.week + '</b> ' +
      '(' + E.waveFor(state.cursor.week, P0.waveSlots) + ' · ' + E.phaseFor(state.cursor.week) + ').</p>' +
      '<div class="row wrap">' +
      '<label>Week <select id="start-week">' + weekOptionsHtml(state.cursor.week) + '</select></label>' +
      '<label>Day <select id="start-day">' + programme().days.map(function (d, i) {
        return '<option value="' + i + '"' + (i === state.cursor.day ? ' selected' : '') + '>' + esc(d.name) + '</option>';
      }).join('') + '</select></label>' +
      '<button type="button" class="primary" data-action="start-week">Start here</button>' +
      '</div></section>';
    // The start card (v3 only): until the block has started, during a test
    // week, and in the last week of a block.
    var showStart = startCardShown();
    return (!started() ? '<section class="card pending-card"><h2>Your block has not started</h2><p class="hint">Step ' + wizStep() + ' of ' + WIZ.length + ' of the set-up is waiting on Today.</p>' +
      '<div class="row"><button type="button" class="primary" data-action="tab" data-tab="today">Continue the set-up</button></div></section>'
      : showStart ? newCycleCard() : '') + (started() ? startCard + trainingTimeCard() : '') + rmCalculatorCard() +
      '<section class="card settings-card">' +
      '<p class="hint">Settings save as you change them.</p>' +
      (started() ? '<h2>Training maxes</h2>' +
      '<p class="hint">Every lift here can be used as a percentage-based load. Only lifts used as a <b>main</b> lift take an AMRAP and progress automatically — see Progress.</p>' +
      '<table class="table"><thead><tr><th>Lift</th><th>TM (' + U() + ')</th><th>Per-rep increment</th><th></th></tr></thead><tbody>' +
      state.lifts.map(function (l, i) {
        var prog = E.progressingLifts(programme()).indexOf(l.name) !== -1;
        return '<tr><td>' + esc(l.name) + '</td>' +
          '<td><input type="number" step="0.5" min="0" class="in-tm" data-i="' + i + '" value="' + l.tm + '"></td>' +
          '<td><input type="number" step="0.25" min="0" class="in-inc" data-i="' + i + '" value="' + l.inc + '"></td>' +
          '<td class="hint">' + (prog ? 'progresses' : 'load only') + '</td></tr>';
      }).join('') + '</tbody></table>' : '') +
      '<h2>Block</h2><div class="row wrap">' +
      '<label>Units <select id="in-unit">' + ['kg', 'lb'].map(function (u) {
        return '<option value="' + u + '"' + (u === s.unit ? ' selected' : '') + '>' + u + '</option>';
      }).join('') + '</select></label>' +
      '<label>Round to <input type="number" step="0.25" min="0.25" id="in-round" value="' + s.rounding + '"></label>' +
      '<label>Bodyweight <input type="number" step="0.1" id="in-bw" value="' + s.bodyweight + '"></label>' +
      '</div><p class="hint">Switching units relabels the numbers — nothing is converted. Enter your maxes, steps and bodyweight in the unit you train in.</p>' +
      '<p class="hint">Waves: ' + P0.waveSlots.map(function (w, i) {
        return w + ' (weeks ' + (i * 4 + 1) + '–' + (i * 4 + 4) + ')';
      }).join(' → ') + '</p>' +
      '<h2>Weight jumps</h2>' +
      '<p class="hint">The smallest step each kind of kit allows at <b>your</b> gym. This is what an accessory goes up by when you earn a progression — nothing to do with the rounding above, which is for the main lifts.</p>' +
      '<table class="table"><thead><tr><th>Equipment</th><th>Step (' + U() + ')</th><th></th></tr></thead><tbody>' +
      EQUIP_LABELS.map(function (e) {
        return '<tr><td>' + esc(e.label) + '</td>' +
          '<td><input type="number" step="0.01" min="0.01" class="in-step" data-equip="' + e.id + '" value="' + (s.increments[e.id] === undefined ? '' : s.increments[e.id]) + '"></td>' +
          '<td class="hint">' + esc(e.note) + '</td></tr>';
      }).join('') + '</tbody></table>' +
      (PLATES
        ? '<h2>Bar and plates</h2>' +
          '<p class="hint">Used for the plates shown under the weight on barbell lifts. Set them to what your gym has: the bar, then the plates you can load, heaviest first.</p>' +
          '<div class="row wrap"><label>Bar (' + U() + ') <input type="number" step="0.5" min="0" id="in-bar" value="' + barKg() + '"></label>' +
          '<label>Plates, each side <input type="text" id="in-plates" value="' + plateList().join(', ') + '" placeholder="25, 20, 15, 10, 5, 2.5, 1.25"></label></div>' +
          '<div class="row wrap"><label>EZ bar (' + U() + ') <input type="number" step="0.5" min="0" id="in-ez" value="' + ezKg() + '"></label>' +
          '<label>Trap bar (' + U() + ') <input type="number" step="0.5" min="0" id="in-trap" value="' + trapKg() + '"></label></div>' +
          '<p class="hint sm">The EZ bar starts at 9 kg and the trap bar at 25 kg. The trap bar is a guess: weigh yours, or read it off the bar. A weighted chin-up or dip shows the plates to hang on the belt, from the bodyweight above. A Smith machine, T-bar machine or sled shows nothing, because their empty weight varies.</p>'
        : '') +
      '<h2>Nutrition</h2><div class="row wrap">' +
      '<label>Maintenance (kcal) <input type="number" step="10" id="in-maint" value="' + s.maintenance + '"></label>' +
      '<label>Surplus (kcal) <input type="number" step="10" id="in-surplus" value="' + s.surplus + '"></label>' +
      '</div><table class="table"><tbody id="nutrition-out">' + nutritionRowsHtml() + '</tbody></table>' +
      restSetupHtml() +
      '</section>' +
      '<section class="card"><h2>Data</h2><div class="row">' +
      '<button type="button" data-action="export">Export JSON</button>' +
      '<button type="button" data-action="import">Import JSON</button>' +
      '<input type="file" id="import-file" accept=".json" hidden>' +
      '<button type="button" data-action="export-csv">Export log (CSV)</button>' +
      '' + '</div>' +
      '<p class="hint">Stored in this browser only. ' +
      (state.lastExportAt ? 'Last backup: ' + esc(state.lastExportAt) + '.' : 'Never backed up.') + ' <span id="storage-status"></span></p></section>' +
      resetSectionHtml();
  }

  /* ---------------- progress ---------------- */

  // The realization AMRAP already logged on Today, so Progress can prefill it
  // instead of asking for the same number twice. Looks up the AMRAP by its set
  // index in the prescription — the last *logged* set is not good enough,
  // because a session abandoned before the AMRAP would hand back a ramp single.
  // Does this lift take the Realization AMRAP of this wave? A lift is only the
  // main lift in some waves — in cycle 1, Overhead Press in weeks 1-4 and
  // Bench from week 5 —
  // and a tracker row for a wave where it is only a support lift can never be
  // filled in, because that wave has no AMRAP for it.
  function testedInWave(slot, name) {
    var week = slot * 4 + 3;
    for (var d = 0; d < state.programme.days.length; d++) {
      if (E.slotsFor(programme(), week, d).some(function (x) { return x.load && x.load.kind === 'wave' && nameKey(x.movement) === nameKey(name); })) { return true; }
    }
    return false;
  }

  function loggedAmrapFor(slot, name) {
    var week = slot * 4 + 3;
    for (var d = 0; d < state.programme.days.length; d++) {
      var log = state.logs[logKey(week, d)];
      if (!log || !log.slots) { continue; }
      var pres = E.prescribeDay(programme(), week, d, ctx()).filter(function (p) { return isWaveSlot(p.slot) && nameKey(p.movement) === nameKey(name); })[0];
      var entry = pres && log.slots[pres.id];
      if (!entry || nameKey(entry.movement) !== nameKey(name)) { continue; }
      var ai = -1;
      pres.sets.forEach(function (s, i) { if (s.amrap) { ai = i; } });
      var s = ai === -1 ? null : (entry.sets || [])[ai];
      // The Realization AMRAP is all out by definition, so its reps are what moves the training max.
      if (s && s.reps !== null && s.reps !== undefined) { return s.reps; }
    }
    return null;
  }
  // A lift used as the main lift anywhere from this week on still gets an
  // AMRAP, and its TM must move only through that.
  function mainFrom(lift, fromWeek) {
    for (var w = fromWeek; w <= P0.weeks; w++) {
      for (var d = 0; d < state.programme.days.length; d++) {
        if (E.slotsFor(programme(), w, d).some(function (x) { return x.load && x.load.kind === 'wave' && nameKey(x.movement) === nameKey(lift); })) { return true; }
      }
    }
    return false;
  }

  // %TM support slots whose own percentage has been raised by progression,
  // for lifts that will not be tested by an AMRAP again this block (Overhead
  // Press after week 4, Incline Bench always). Folding converts the raised
  // percentage back into a training max, so the next block starts from what
  // was actually lifted rather than a max set weeks earlier.
  function supportFolds() {
    var out = [];
    state.programme.days.forEach(function (day, d) {
      day.slots.forEach(function (base) {
        if (base.kind === 'main' || !base.load || base.load.kind !== 'pctTM') { return; }
        var lift = base.load.lift || base.movement;
        var last = E.slotsFor(programme(), P0.weeks, d).filter(function (x) { return x.id === base.id; })[0];
        if (!last || !last.load || last.load.kind !== 'pctTM' || (last.load.lift || last.movement) !== lift) { return; }
        if (!(last.load.pct > base.load.pct + 1e-9)) { return; }
        if (mainFrom(lift, state.cursor.week)) { return; }
        var L = E.tracked(lift, state.lifts);
        if (!L || !L.tm) { return; }
        out.push({
          day: d, id: base.id, lift: lift, basePct: base.load.pct, nowPct: last.load.pct, tm: L.tm,
          implied: E.mround(L.tm * last.load.pct / base.load.pct, state.settings.rounding)
        });
      });
    });
    return out;
  }

  // Raise the TM and put the slot's percentage back to its base for the
  // remaining weeks, so what gets prescribed stays the same weight.
  function foldSupport(ds) {
    var d = Number(ds.day), basePct = Number(ds.base), lift = ds.lift;
    state.lifts.forEach(function (l) { if (nameKey(l.name) === nameKey(lift)) { l.tm = Number(ds.tm); } });
    var dayName = state.programme.days[d].name;
    for (var w = state.cursor.week; w <= P0.weeks; w++) {
      var sl = E.slotsFor(programme(), w, d).filter(function (x) { return x.id === ds.id; })[0];
      if (sl && sl.load && sl.load.kind === 'pctTM' && nameKey(sl.load.lift || sl.movement) === nameKey(lift) && sl.load.pct !== basePct) {
        setOverride(w, dayName, ds.id, { load: { kind: 'pctTM', lift: lift, pct: basePct } });
      }
    }
  }

  /* ---------------- progress overview ---------------- */

  // TM after each wave, from what Apply recorded. trackerBase holds the TM the
  // wave was lifted at; the result is recomputed from it, so it never compounds.
  function waveResultsFor(name) {
    var lift = E.tracked(name, state.lifts);
    var out = [], start = null;
    P0.waveSlots.forEach(function (wave, slot) {
      var k = slot + '|' + name;
      // A wave the lift is never the main lift in has no result to wait for.
      if (!testedInWave(slot, name)) { out.push('na'); return; }
      var base = state.trackerBase[k];
      if (base === undefined) { out.push(null); return; }
      if (start === null) { start = base; }
      var reps = state.tracker[k];
      // Waves applied before the reps were remembered: the log still has them.
      if (reps === undefined) { var lr = loggedAmrapFor(slot, name); if (lr !== null) { reps = lr; } }
      var nt = E.nextTM(base, reps === undefined ? null : reps, E.standardReps(wave), lift.inc);
      out.push(nt === null ? null : nt);
    });
    return { waves: out, start: start === null ? lift.tm : start };
  }

  function isMainIn(name, week) {
    for (var d = 0; d < state.programme.days.length; d++) {
      if (mainSlots(week, d).some(function (m) { return nameKey(m.movement) === nameKey(name); })) { return true; }
    }
    return false;
  }

  // The next realization week, from where you are, in which this lift is a
  // main lift and its result hasn't been applied yet.
  function nextRealizationFor(name) {
    var lift = E.tracked(name, state.lifts);
    for (var slot = 0; slot < P0.waveSlots.length; slot++) {
      var week = slot * 4 + 3;
      if (week < state.cursor.week || state.trackerBase[slot + '|' + name] !== undefined || !isMainIn(name, week)) { continue; }
      var wave = P0.waveSlots[slot];
      var rows = E.WAVES[wave].Realization;
      var top = rows[rows.length - 1];
      return { slot: slot, week: week, wave: wave, std: E.standardReps(wave), kg: E.mround(lift.tm * top[0], state.settings.rounding) };
    }
    return null;
  }

  function progressOverview() {
    var names = E.progressingLifts(programme()).filter(function (n) { return E.tracked(n, state.lifts); });
    if (!names.length) { return { climb: '', preview: '' }; }
    var u = U(), total = 0;
    var cards = names.map(function (name) {
      var lift = E.tracked(name, state.lifts);
      var r = waveResultsFor(name);
      var delta = Math.round((lift.tm - r.start) * 100) / 100;
      total += delta;
      var vals = r.waves.filter(function (v) { return typeof v === 'number'; }).concat([r.start, lift.tm]);
      var lo = Math.min.apply(null, vals) * 0.97, hi = Math.max.apply(null, vals) * 1.02;
      var hpx = function (v) { return Math.max(6, Math.round((v - lo) / (hi - lo || 1) * 60)) + 'px'; };
      var bars = P0.waveSlots.map(function (wave, i) {
        var v = r.waves[i];
        if (v === 'na') {
          return '<div><div class="bar na"></div><span class="bar-label" title="' + esc(name) + ' is not the main lift in this wave">' + wave + ' · –</span></div>';
        }
        return '<div><div class="bar' + (v === null ? ' future' : '') + '" style="height:' + hpx(v === null ? lift.tm : v) + '"></div>' +
          '<span class="bar-label">' + wave + (v === null ? '' : ' · <b>' + fmt(v) + '</b>') + '</span></div>';
      }).join('');
      var nx = nextRealizationFor(name);
      return '<div class="card">' +
        '<div class="tm-top"><div><div class="tm-name">' + esc(name) + '</div><div class="tm-val">' + fmt(lift.tm) + '<small>' + u + '</small></div></div>' +
        '<span class="pill' + (delta ? ' accent' : '') + '">' + (delta > 0 ? '+' : '') + fmt(delta) + ' ' + u + '</span></div>' +
        '<div class="bars" aria-hidden="true">' + bars + '</div>' +
        '<p class="tm-next">' + (nx ? 'Next AMRAP · week ' + nx.week + ' · ' + fmt(nx.kg) + ' ' + u + ' × ' + nx.std + '+' : 'No AMRAP left for this lift in the block') + '</p>' +
        '</div>';
    }).join('');

    var withNext = names.filter(function (n) { return nextRealizationFor(n); });
    var preview = '';
    if (withNext.length) {
      var sel = withNext.indexOf(state.ui.progLift) !== -1 ? state.ui.progLift : withNext[0];
      var lift = E.tracked(sel, state.lifts);
      var nx = nextRealizationFor(sel);
      var reps = state.ui.progReps === undefined || state.ui.progReps === null ? nx.std : state.ui.progReps;
      var nt = E.nextTM(lift.tm, reps, nx.std, lift.inc);
      var over = reps - nx.std, capped = Math.min(over, E.REP_CAP_OVER_STANDARD);
      var note = over > 0
        ? over + ' over the standard × ' + fmt(lift.inc) + ' = +' + fmt(capped * lift.inc) + ' ' + u + (over > E.REP_CAP_OVER_STANDARD ? ' (capped at ' + E.REP_CAP_OVER_STANDARD + ' reps over)' : '')
        : over === 0 ? 'Hit the standard: TM holds.' : (-over) + ' under the standard: TM drops ' + fmt(-capped * lift.inc) + ' ' + u + '.';
      preview = '<div class="card prev-card">' +
        (withNext.length > 1 ? '<div class="seg" role="group" aria-label="Lift">' + withNext.map(function (n) {
          return '<button type="button" class="' + (n === sel ? 'on' : '') + '" data-action="prog-lift" data-lift="' + esc(n) + '">' + esc(n.replace(' Press', '')) + '</button>';
        }).join('') + '</div>' : '') +
        '<div class="sess-kicker" style="margin-top:14px">Week ' + nx.week + ' · ' + nx.wave + ' realization</div>' +
        '<div class="slot-name" style="font-size:28px">What your AMRAP buys</div>' +
        '<p class="slot-meta">' + esc(sel) + ' · ' + fmt(nx.kg) + ' ' + u + ' × ' + nx.std + '+ · standard ' + nx.std + '</p>' +
        '<div class="preview-row"><span>Reps</span><div class="stepper">' +
        '<button type="button" data-action="prog-step" data-d="-1" aria-label="Fewer reps">−</button><span>' + reps + '</span>' +
        '<button type="button" data-action="prog-step" data-d="1" aria-label="More reps">+</button></div></div>' +
        '<div class="tm-flow"><div><div class="k">TM now</div><div class="v">' + fmt(lift.tm) + '</div></div>' +
        icon('<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>', 20) +
        '<div style="text-align:right"><div class="k">Next TM</div><div class="v new">' + fmt(nt) + '</div></div></div>' +
        '<p class="hint">' + note + ' A preview only — log the real set on Today and apply it below.</p>' +
        '</div>';
    }

    return {
      climb: '<div class="sess-kicker">Training maxes</div>' +
        '<div class="prog-head">' + (total > 0 ? '+' : '') + fmt(Math.round(total * 100) / 100) + ' ' + u + ' this block</div>' +
        '<p class="hint" style="margin-bottom:22px">Solid bars are applied waves; dashed are waves still to come.</p>' + cards,
      preview: preview
    };
  }

  // Per-movement progression, newest first.
  function historyCardHtml() {
    var hist = {};
    Object.keys(state.logs).forEach(function (k) {
      var l = state.logs[k];
      Object.keys(l.slots || {}).forEach(function (id) {
        var s = l.slots[id];
        if (!s || !s.movement) { return; }
        var sets = (s.sets || []).filter(function (x) { return x && x.reps; });
        if (!sets.length) { return; }
        (hist[s.movement] = hist[s.movement] || []).push({ k: k, week: Number(k.split('|')[0]), sets: sets });
      });
    });
    // In the order the exercises come in the plan, not by name.
    var planOrder = chartExercises().map(nameKey);
    var rank = function (m) { var r = planOrder.indexOf(nameKey(m)); return r < 0 ? 1e6 : r; };
    var histHtml = Object.keys(hist).sort(function (a, b) { return rank(a) - rank(b) || (a < b ? -1 : 1); }).map(function (m) {
      var entries = hist[m].sort(function (a, b) { return b.week - a.week; }).slice(0, 4);
      return '<tr><td>' + esc(m) + '</td><td class="hint">' + entries.map(function (e) {
        return 'wk' + e.week + ': ' + e.sets.map(function (s) { return (s.kg === null || s.kg === undefined ? '?' : s.kg) + '×' + s.reps; }).join(', ');
      }).join(' &nbsp;|&nbsp; ') + '</td></tr>';
    }).join('');

    return '<section class="card"><h2>Movement history</h2>' +
      (histHtml ? '<div class="scroll"><table class="table"><thead><tr><th>Movement</th><th>Recent sessions</th></tr></thead><tbody>' + histHtml + '</tbody></table></div>'
        : '<p class="hint">Nothing logged yet.</p>') + '</section>';
  }

  // Skips by exercise and reason, when there are any.
  function skipTallyHtml() {
        var tally = {};
        Object.keys(state.logs).forEach(function (k) {
          Object.keys(state.logs[k].slots || {}).forEach(function (id) {
            var e = state.logs[k].slots[id];
            if (!e || !e.skipped) { return; }
            var t = tally[e.movement] = tally[e.movement] || { n: 0, why: {} };
            t.n++; t.why[e.skipped.reason] = (t.why[e.skipped.reason] || 0) + 1;
          });
        });
        var names = Object.keys(tally).sort(function (x, y) { return tally[y].n - tally[x].n || (x < y ? -1 : 1); });
        if (!names.length) { return ''; }
        return '<section class="card skip-tally"><h2>Skipped exercises</h2>' +
          '<p class="hint">One skipped for time again and again is a candidate to cut or move earlier in the session. A pain skip that keeps coming back needs looking at, not working around.</p>' +
          '<div class="scroll"><table class="table"><thead><tr><th>Exercise</th><th>Times</th><th>Why</th></tr></thead><tbody>' +
          names.map(function (m) {
            return '<tr><td>' + esc(m) + '</td><td>' + tally[m].n + '</td><td class="hint">' +
              Object.keys(tally[m].why).map(function (r) { return esc(r) + ' ×' + tally[m].why[r]; }).join(', ') + '</td></tr>';
          }).join('') + '</tbody></table></div></section>';
  }





  /* ---------------- the if-then plan (plain mode) ---------------- */

  // Deciding in advance when and where you will train ("when I finish work, on Monday,
  // Wednesday and Friday") makes it far more likely to happen than a plain intention.
  var DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  /* ---------------- Progress: bests, a chart per exercise, sets per muscle this week ---------------- */

  // Every session an exercise was done in, oldest first, across finished cycles and this one.
  // A main lift's estimated 1RM comes from the final set of each session only.
  // The sets before it are the warm-up ramp, and a 70% single read as a 1RM said the lift had
  // dropped to 70% of its max; in Accumulation they are the same weight stopped short. The final
  // set is the flagged AMRAP. Outside Realization it is stopped short by the session notes' RIR
  // (2-3, 1-2), so the lower number is added, as the 1RM calculator does. None from a deload, and
  // none until the final set itself is logged (half a session would read off a ramp set again).
  function wasMainSlot(sp, day, id) {
    var d = sp && sp.days && sp.days[day];
    return !!(d && (d.slots || []).some(function (sl) { return sl.id === id && isWaveSlot(sl); }));
  }
  function mainFinalSet(sp, week, day, id, entry) {
    var n = 0;
    try {
      var pr = E.prescribeDay(programmeOf(sp), week, day, ctx()).filter(function (p) { return p.id === id; })[0];
      n = pr ? pr.sets.length : 0;
    } catch (err) { n = 0; }
    var x = n ? (entry.sets || [])[n - 1] : null;
    return x && x.reps && x.kg ? x : null;
  }
  // Only a true all-out set moves a 1RM or a training max. The formulas are built on
  // reps to failure, and reps in reserve is a guess that lifters get wrong by a rep or more, so it is
  // never added to the reps. All out means: a set logged with 0 reps left, or a Realization AMRAP
  // with no RIR logged (the method takes it to failure). A set logged with reps left is a record of
  // effort only (the "harder" / "easier" marks) and counts for nothing.
  function rirOf(x) { return x && typeof x.rir === 'number' && x.rir >= 0 ? x.rir : null; }
  // A Realization AMRAP is all out by definition (the method takes it to failure, and the app asks
  // for no RIR there); any other set only when it was logged with 0 reps left.
  function allOut(x, phase) { return phase === 'Realization' || rirOf(x) === 0; }
  function mainFinalEffort(x, week) {
    var phase = E.phaseFor(week);
    if (!x || phase === 'Deload') { return null; }
    // Not all out: shown faint, from the reps done, and kept out of the line and the tables.
    return { x: x, kg: x.kg, reps: x.reps, rir: 0, rirLogged: rirOf(x) !== null, solid: allOut(x, phase), eff: x.reps, v: resultE1RM(x.kg, x.reps) };
  }
  // A main lift trained as a support (bench in a v2 press week, say): the same rule. Its best set
  // logged with 0 reps left is all out; otherwise its best set of 10 reps or fewer is shown faint.
  function supportEffort(sets) {
    var best = null, plain = null;
    (sets || []).forEach(function (x) {
      if (!x || !x.kg || !x.reps) { return; }
      if (rirOf(x) === 0) {
        var v = resultE1RM(x.kg, x.reps);
        if (!best || v > best.v) { best = { x: x, kg: x.kg, reps: x.reps, rir: 0, rirLogged: true, solid: true, eff: x.reps, v: v }; }
      } else if (x.reps <= 10) {
        var p = resultE1RM(x.kg, x.reps);
        if (!plain || p > plain.v) { plain = { x: x, kg: x.kg, reps: x.reps, rir: 0, rirLogged: false, solid: false, eff: x.reps, v: p }; }
      }
    });
    return best || plain;
  }
  function effortText(m) {
    var r = m.x ? rirOf(m.x) : null;
    return fmt(m.kg) + ' × ' + m.reps + (r !== null ? ' (' + r + ' left logged)' : '') + (m.eff > 10 ? ' (over 10 reps, reads high)' : '');
  }

  function exerciseSessions(movement) {
    var key = nameKey(movement), out = [];
    function scan(logs, cycle, sp) {
      Object.keys(logs || {}).forEach(function (k) {
        var w = Number(k.split('|')[0]), d = Number(k.split('|')[1]);
        var sets = [], main = false, final = null;
        Object.keys(logs[k].slots || {}).forEach(function (id) {
          var e = logs[k].slots[id];
          if (e && nameKey(e.movement) === key) {
            (e.sets || []).forEach(function (x) { if (x && x.reps && x.kg !== null && x.kg !== undefined) { sets.push(x); } });
            if (wasMainSlot(sp, d, id)) { main = true; final = mainFinalSet(sp, w, d, id, e) || final; }
          }
        });
        if (sets.length) { out.push({ cycle: cycle, week: w, day: d, sets: sets, main: main, effort: main ? mainFinalEffort(final, w) : null, rank: sessionRank(cycle, w, d) }); }
      });
    }
    (state.archive || []).forEach(function (a) { scan(a.logs, a.cycle, a.programme); });
    scan(state.logs, state.cycle || 1, state.programme);
    out.sort(function (a, b) { return a.rank - b.rank; });
    return out;
  }
  function topSet(sets) { var t = null; sets.forEach(function (x) { if (!t || x.kg > t.kg || (x.kg === t.kg && x.reps > t.reps)) { t = x; } }); return t; }
  function bestE1(sets) { var b = null; sets.forEach(function (x) { if (x.reps <= 10) { var v = resultE1RM(x.kg, x.reps); if (!b || v > b.v) { b = { v: v, x: x }; } } }); return b; }
  // Exercises with history, in the order they come in the plan, then any others by name.
  function chartExercises() {
    var seen = {}, list = [];
    function add(n) { var k = nameKey(n); if (!seen[k]) { seen[k] = true; list.push(n); } }
    programme().days.forEach(function (d, di) { E.slotsFor(programme(), state.cursor.week, di).forEach(function (sl) { add(sl.movement); }); });
    var withData = list.filter(function (n) { return exerciseSessions(n).length; });
    var others = {};
    [state.logs].concat((state.archive || []).map(function (a) { return a.logs; })).forEach(function (logs) {
      Object.keys(logs || {}).forEach(function (k) {
        Object.keys(logs[k].slots || {}).forEach(function (id) { var e = logs[k].slots[id]; if (e && e.movement && !seen[nameKey(e.movement)]) { others[e.movement] = true; } });
      });
    });
    return withData.concat(Object.keys(others).sort().filter(function (n) { return exerciseSessions(n).length; }));
  }
  function niceStep(span) {
    var raw = span / 4, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), n = raw / mag;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
  }
  // One series, so no legend: the card title says what is plotted. 2px line, 8px dots with a
  // surface ring, hairline grid, the last value labelled, and a tap on a dot to read it.
  function lineChartSvg(points, unit) {
    var W = 320, H = 168, L = 40, R = 46, T = 12, B = 26;
    var vals = points.map(function (p) { return p.v; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    if (hi === lo) { lo -= 5; hi += 5; }
    var step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    var x = function (i) { return points.length === 1 ? L + (W - L - R) / 2 : L + i * (W - L - R) / (points.length - 1); };
    var y = function (v) { return T + (hi - v) * (H - T - B) / (hi - lo); };
    var grid = '';
    for (var g = lo; g <= hi + 1e-9; g += step) {
      grid += '<line class="ch-grid" x1="' + L + '" x2="' + (W - R) + '" y1="' + y(g) + '" y2="' + y(g) + '"/>' +
        '<text class="ch-tick" x="' + (L - 6) + '" y="' + (y(g) + 4) + '" text-anchor="end">' + fmt(Math.round(g * 10) / 10) + '</text>';
    }
    // A label every few points, and always the last one. A stride label within a stride of the
    // last would sit on top of it ("C2 W6" printed over "C2 W7"), so it is dropped.
    var every = Math.max(1, Math.ceil(points.length / 6)), xl = '', lastI = points.length - 1;
    points.forEach(function (p, i) {
      if ((i % every === 0 && lastI - i >= every) || i === lastI) { xl += '<text class="ch-tick" x="' + x(i) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(p.short) + '</text>'; }
    });
    // The line joins the solid points only; a faint point (a lighter set) is a dot on its own.
    var solidIdx = [];
    points.forEach(function (p, i) { if (!p.faint) { solidIdx.push(i); } });
    var path = solidIdx.length > 1 ? solidIdx.map(function (i, n) { return (n ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(points[i].v).toFixed(1); }).join(' ') : '';
    var dots = points.map(function (p, i) {
      return '<circle class="ch-dot' + (p.faint ? ' faint' : '') + '" cx="' + x(i) + '" cy="' + y(p.v) + '" r="4"/>' +
        '<circle class="ch-hit" cx="' + x(i) + '" cy="' + y(p.v) + '" r="14" data-tip="' + esc(p.tip) + '"><title>' + esc(p.tip) + '</title></circle>';
    }).join('');
    // The end label is the latest solid point, or the last point if every one is faint.
    var lastI = solidIdx.length ? solidIdx[solidIdx.length - 1] : points.length - 1, last = points[lastI];
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(points.length + ' sessions, latest ' + fmt(last.v) + ' ' + unit) + '">' +
      grid + xl + (path ? '<path class="ch-line" d="' + path + '"/>' : '') + dots +
      '<text class="ch-end" x="' + (x(lastI) + 8) + '" y="' + (y(last.v) + 4) + '">' + fmt(last.v) + '</text></svg>';
  }
  function exerciseChartCard() {
    var names = chartExercises();
    if (!names.length) { return ''; }
    var cur = names.filter(function (n) { return nameKey(n) === nameKey(state.ui.chartEx || ''); })[0] || names[0];
    var isMain = E.progressingLifts(programme()).some(function (n) { return nameKey(n) === nameKey(cur); });
    var metric = state.ui.chartMetric === 'top' || state.ui.chartMetric === 'e1rm' ? state.ui.chartMetric : (isMain ? 'e1rm' : 'top');
    var sess = exerciseSessions(cur);
    var cycles = sess.some(function (s) { return s.cycle !== (state.cycle || 1); });
    var pts = [];
    sess.forEach(function (s) {
      var where = (cycles ? 'C' + s.cycle + ' ' : '') + 'W' + s.week;
      var t = topSet(s.sets), b = bestE1(s.sets);
      if (metric === 'e1rm') {
        if (s.main) {
          var m = s.effort;
          if (m) { pts.push({ v: Math.round(m.v * 2) / 2, short: where, faint: !m.solid, tip: where + ': est. 1RM ' + fmt(Math.round(m.v * 2) / 2) + ' ' + U() + ' from the final set, ' + effortText(m) + (m.solid ? '' : ' — not an all-out set, so this reads low') }); }
        } else if (isMain) {
          var se = supportEffort(s.sets);
          if (se) { pts.push({ v: Math.round(se.v * 2) / 2, short: where, faint: !se.solid, tip: where + ': est. 1RM ' + fmt(Math.round(se.v * 2) / 2) + ' ' + U() + ' from ' + effortText(se) + ', as a support lift' + (se.solid ? '' : ' — not an all-out set, so this reads low') }); }
        } else if (b) { pts.push({ v: Math.round(b.v * 2) / 2, short: where, tip: where + ': est. 1RM ' + fmt(Math.round(b.v * 2) / 2) + ' ' + U() + ' from ' + fmt(b.x.kg) + ' × ' + b.x.reps }); }
      } else if (t) { pts.push({ v: t.kg, short: where, tip: where + ': top set ' + fmt(t.kg) + ' ' + U() + ' × ' + t.reps }); }
    });
    var anyFaint = pts.some(function (q) { return q.faint; });
    var body = pts.length ? lineChartSvg(pts, U()) + '<p class="hint sm chart-tip">Tap a point to read it.</p>' +
        (anyFaint ? '<p class="hint sm">Solid points are all-out sets: a Realization AMRAP, or a set logged with 0 reps left. Faint points had reps left, so they read low and are not joined into the line.</p>' : '')
      : '<p class="hint">' + (metric === 'e1rm' ? (isMain ? 'No final set logged yet, so no estimate. Switch to top set.' : 'No set of 10 reps or fewer yet, so no estimate. Switch to top set.') : 'Nothing logged yet.') + '</p>';
    return '<section class="card chart-card"><h2>' + (metric === 'e1rm' ? 'Estimated 1RM' : 'Top set') + ' · ' + esc(cur) + '</h2>' +
      '<div class="row wrap"><label>Exercise <select id="chart-ex">' + names.map(function (n) {
        return '<option value="' + esc(n) + '"' + (n === cur ? ' selected' : '') + '>' + esc(n) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="seg" role="tablist" style="grid-template-columns:repeat(2,minmax(0,1fr))">' +
      '<button type="button" role="tab" aria-selected="' + (metric === 'e1rm') + '" class="' + (metric === 'e1rm' ? 'on' : '') + '" data-action="chart-metric" data-metric="e1rm">Est. 1RM</button>' +
      '<button type="button" role="tab" aria-selected="' + (metric === 'top') + '" class="' + (metric === 'top' ? 'on' : '') + '" data-action="chart-metric" data-metric="top">Top set</button></div></div>' +
      body + '</section>';
  }
  // Sets logged this week against the plan, by muscle group, as a body map: each muscle shaded by
  // the share of its planned sets that are logged (one hue, light to full; empty is the surface
  // grey), front and back. A tap on a muscle reads out its count, and the list under the map keeps
  // every number in view, including Conditioning and Power, which have no muscle to shade.
  // The groups are movement patterns, so each is drawn on the muscles it mainly trains: a press on
  // the chest, a pull-down on the lats, a hinge on the hamstrings and lower back, and Arms on both
  // the biceps (front) and triceps (back).
  var BODY_REGIONS = {
    front: [
      ['Vertical_Push', 'ellipse', 'cx="31" cy="35" rx="8" ry="7"'], ['Vertical_Push', 'ellipse', 'cx="69" cy="35" rx="8" ry="7"'],
      ['Horizontal_Push', 'path', 'd="M49 30 L37 31 Q31 36 33 46 Q41 51 49 48 Z"'], ['Horizontal_Push', 'path', 'd="M51 30 L63 31 Q69 36 67 46 Q59 51 51 48 Z"'],
      ['Arms', 'ellipse', 'cx="25" cy="57" rx="6" ry="12"'], ['Arms', 'ellipse', 'cx="75" cy="57" rx="6" ry="12"'],
      ['Core', 'rect', 'x="42" y="51" width="16" height="37" rx="5"'],
      ['Core', 'path', 'd="M40 52 L35 54 Q34 72 38 88 L41 88 Z"'], ['Core', 'path', 'd="M60 52 L65 54 Q66 72 62 88 L59 88 Z"'],
      ['Quad', 'ellipse', 'cx="41" cy="124" rx="9" ry="22"'], ['Quad', 'ellipse', 'cx="59" cy="124" rx="9" ry="22"']
    ],
    back: [
      ['Horizontal_Pull', 'path', 'd="M50 26 L37 32 L39 50 L50 57 L61 50 L63 32 Z"'],
      ['Vertical_Push', 'ellipse', 'cx="31" cy="35" rx="8" ry="7"'], ['Vertical_Push', 'ellipse', 'cx="69" cy="35" rx="8" ry="7"'],
      ['Vertical_Pull', 'path', 'd="M38 51 Q32 60 35 74 L45 78 L48 58 Z"'], ['Vertical_Pull', 'path', 'd="M62 51 Q68 60 65 74 L55 78 L52 58 Z"'],
      ['Arms', 'ellipse', 'cx="25" cy="57" rx="6" ry="12"'], ['Arms', 'ellipse', 'cx="75" cy="57" rx="6" ry="12"'],
      ['Hinge_Hamstring', 'rect', 'x="44" y="79" width="12" height="11" rx="3"'],
      ['Glute', 'ellipse', 'cx="42" cy="100" rx="8.5" ry="9"'], ['Glute', 'ellipse', 'cx="58" cy="100" rx="8.5" ry="9"'],
      ['Hinge_Hamstring', 'ellipse', 'cx="41" cy="128" rx="8" ry="18"'], ['Hinge_Hamstring', 'ellipse', 'cx="59" cy="128" rx="8" ry="18"'],
      ['Calf', 'ellipse', 'cx="41" cy="164" rx="7" ry="14"'], ['Calf', 'ellipse', 'cx="59" cy="164" rx="7" ry="14"']
    ]
  };
  // The parts with nothing to shade (head, hands, joints): drawn so the figure reads as a body.
  var BODY_BASE = {
    both: '<circle cx="50" cy="13" r="9"/><rect x="46" y="21" width="8" height="6" rx="2"/>' +
      '<ellipse cx="21" cy="85" rx="5" ry="13"/><ellipse cx="79" cy="85" rx="5" ry="13"/>' +
      '<circle cx="19" cy="102" r="4"/><circle cx="81" cy="102" r="4"/>' +
      '<circle cx="41" cy="148" r="4"/><circle cx="59" cy="148" r="4"/>' +
      '<ellipse cx="40" cy="187" rx="6" ry="3"/><ellipse cx="60" cy="187" rx="6" ry="3"/>',
    front: '<path d="M38 90 L62 90 L60 100 L50 104 L40 100 Z"/><ellipse cx="41" cy="166" rx="6" ry="17"/><ellipse cx="59" cy="166" rx="6" ry="17"/>',
    back: ''
  };
  var BODY_NAMES = { Horizontal_Push: 'Chest', Vertical_Push: 'Shoulders', Horizontal_Pull: 'Upper back', Vertical_Pull: 'Lats',
    Quad: 'Quads', Hinge_Hamstring: 'Hamstrings and lower back', Glute: 'Glutes', Calf: 'Calves', Core: 'Abs', Arms: 'Arms' };
  function weekSetsCard() {
    var week = state.cursor.week, pr = programme();
    var plan = E.weeklyVolume(pr, week, ctx()), done = {};
    pr.days.forEach(function (d, di) {
      var l = state.logs[logKey(week, di)];
      if (!l) { return; }
      Object.keys(l.slots || {}).forEach(function (id) {
        var e = l.slots[id];
        if (!e || !e.movement) { return; }
        var g = (movementInfo(e.movement) || {}).group || 'Other';
        done[g] = (done[g] || 0) + (e.sets || []).filter(function (x) { return x && x.reps; }).length;
      });
    });
    var groups = Object.keys(plan).concat(Object.keys(done).filter(function (g) { return plan[g] === undefined; }));
    if (!groups.length) { return ''; }
    groups.sort(function (a, b) { return (plan[b] || 0) - (plan[a] || 0); });
    var totalDone = groups.reduce(function (t, g) { return t + (done[g] || 0); }, 0), totalPlan = groups.reduce(function (t, g) { return t + (plan[g] || 0); }, 0);
    // The movement pattern is named only where the muscle name does not already say it.
    function label(g) { return BODY_NAMES[g] ? BODY_NAMES[g] + (/_(Push|Pull)$/.test(g) ? ' (' + pretty(g).toLowerCase() + ')' : '') : pretty(g); }
    function readout(g) { return label(g) + ': ' + (done[g] || 0) + ' of ' + (plan[g] || 0) + ' planned sets'; }
    // Share of the plan logged, 0 to 1. A group done with nothing planned counts as full.
    function share(g) { var d = done[g] || 0, p = plan[g] || 0; return p ? Math.min(1, d / p) : (d ? 1 : 0); }
    function fig(side) {
      return '<g class="bm-plain">' + BODY_BASE.both + BODY_BASE[side] + '</g>' +
        BODY_REGIONS[side].map(function (r) {
          var g = r[0], f = share(g);
          return '<' + r[1] + ' ' + r[2] + ' class="bm-m' + (f ? '' : ' bm-zero') + '"' + (f ? ' style="fill-opacity:' + (0.28 + 0.72 * f).toFixed(2) + '"' : '') +
            ' data-bm="' + g + '" data-read="' + esc(readout(g)) + '" tabindex="0" role="button" aria-label="' + esc(readout(g)) + '"><title>' + esc(readout(g)) + '</title></' + r[1] + '>';
        }).join('');
    }
    return '<section class="card bodymap-card"><h2>Sets this week · week ' + week + '</h2>' +
      '<p class="hint">' + totalDone + ' of ' + totalPlan + ' planned sets logged. Each muscle fills in as its sets are done; tap one for its count.</p>' +
      '<svg class="bodymap" viewBox="0 0 220 204" role="img" aria-label="Sets logged this week by muscle, front and back">' +
      '<g transform="translate(4,0)">' + fig('front') + '</g><g transform="translate(116,0)">' + fig('back') + '</g>' +
      '<text x="54" y="202" text-anchor="middle" class="bm-t">Front</text><text x="166" y="202" text-anchor="middle" class="bm-t">Back</text></svg>' +
      '<p class="bm-read" aria-live="polite">Tap a muscle</p>' +
      '<div class="bm-key" aria-hidden="true"><span><i class="bm-sw bm-zero"></i>none yet</span><span><i class="bm-sw" style="fill-opacity:.64;opacity:.64"></i>half</span><span><i class="bm-sw"></i>all planned</span></div>' +
      '<ul class="bm-list">' + groups.map(function (g) {
        var d = done[g] || 0, p = plan[g] || 0;
        return '<li data-bm-li="' + esc(g) + '"><span>' + esc(BODY_NAMES[g] || pretty(g)) + '</span><b>' + d + ' / ' + p + '</b></li>';
      }).join('') + '</ul></section>';
  }
  document.addEventListener('click', function (e) {
    var m = e.target.closest ? e.target.closest('[data-bm]') : null;
    if (!m) { return; }
    var card = m.closest('.bodymap-card');
    card.querySelectorAll('[data-bm]').forEach(function (x) { x.classList.toggle('on', x.dataset.bm === m.dataset.bm); });
    card.querySelectorAll('[data-bm-li]').forEach(function (x) { x.classList.toggle('on', x.dataset.bmLi === m.dataset.bm); });
    card.querySelector('.bm-read').textContent = m.dataset.read;
  });
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset && e.target.dataset.bm) { e.preventDefault(); e.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
  });
  // Each exercise's best: heaviest set and best estimated 1RM, with where it was done.
  function bestsCardHtml() {
    var names = chartExercises();
    if (!names.length) { return ''; }
    var cyclesSeen = false;
    var mains = E.progressingLifts(programme());
    var rows = names.map(function (n) {
      var heavy = null, e1 = null;
      var isMainLift = mains.some(function (m) { return nameKey(m) === nameKey(n); });
      exerciseSessions(n).forEach(function (s) {
        if (s.cycle !== (state.cycle || 1)) { cyclesSeen = true; }
        var where = { cycle: s.cycle, week: s.week };
        s.sets.forEach(function (x) {
          if (!heavy || x.kg > heavy.x.kg || (x.kg === heavy.x.kg && x.reps > heavy.x.reps)) { heavy = { x: x, at: where }; }
          if (!s.main && !isMainLift && x.reps <= 10) { var v = resultE1RM(x.kg, x.reps); if (!e1 || v > e1.v) { e1 = { v: v, at: where }; } }
        });
        // A main lift: the final set of each session (see mainFinalEffort), not the ramp.
        var se = s.main ? s.effort : (isMainLift ? supportEffort(s.sets) : null);
        if (se && se.solid && (!e1 || se.v > e1.v)) { e1 = { v: se.v, at: where, high: se.eff > 10 }; }
      });
      return { n: n, heavy: heavy, e1: e1 };
    });
    function at(w) { return (cyclesSeen ? 'C' + w.cycle + ' ' : '') + 'wk ' + w.week; }
    return '<section class="card"><h2>Personal bests</h2><div class="scroll"><table class="table"><thead><tr><th>Exercise</th><th>Heaviest</th><th>Est. 1RM</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td>' + esc(r.n) + '</td><td>' + (r.heavy ? fmt(r.heavy.x.kg) + ' × ' + r.heavy.x.reps + ' <span class="hint sm">' + at(r.heavy.at) + '</span>' : '–') + '</td>' +
          '<td>' + (r.e1 ? '<b>' + fmt(Math.round(r.e1.v * 2) / 2) + '</b>' + (r.e1.high ? '*' : '') + ' <span class="hint sm">' + at(r.e1.at) + '</span>' : '–') + '</td></tr>';
      }).join('') + '</tbody></table></div><p class="hint sm">' + ('Est. 1RM: for a main lift, the all-out final set of each session only (a Realization AMRAP, or a set logged with 0 reps left; not the ramp before it); * means that set was over 10 reps and reads high. For anything else, sets of 10 reps or fewer.') + '</p></section>';
  }
  function progressExtrasHtml() { return exerciseChartCard() + weekSetsCard() + readinessCardProgress() + bestsCardHtml(); }
  document.addEventListener('click', function (e) {
    var hit = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (!hit) { return; }
    var card = hit.closest('.chart-card'), tip = card && card.querySelector('.chart-tip');
    if (tip) { tip.textContent = hit.getAttribute('data-tip'); }
    card.querySelectorAll('.ch-dot.on').forEach(function (d) { d.classList.remove('on'); });
    var dot = hit.previousElementSibling;
    if (dot) { dot.classList.add('on'); }
  });


  // Whether a later wave of this lift has been applied. The training max has moved on from this one
  // then, so its row can only say so: applying it again would take the max back to an old number.
  function laterApplied(slot, name) {
    for (var s = Number(slot) + 1; s < P0.waveSlots.length; s++) { if (state.trackerBase[s + '|' + name] !== undefined) { return true; } }
    return false;
  }
  function applyCellHtml(k, nt, base, reps) {
    var bar = k.indexOf('|'), slot = Number(k.slice(0, bar)), name = k.slice(bar + 1);
    var lift = E.tracked(name, state.lifts), was = state.trackerBase[k] !== undefined;
    if (laterApplied(slot, name)) { return was ? '<span class="hint">applied ✓</span>' : nt === null ? '' : '<span class="hint">a later wave is applied</span>'; }
    if (nt === null) { return ''; }
    if (was && lift.tm === nt) { return '<span class="hint">applied ✓</span>'; }
    return '<button type="button" class="small" data-action="apply-tm" data-lift="' + esc(name) + '" data-tm="' + nt + '" data-k="' + esc(k) + '" data-base="' + base + '" data-reps="' + reps + '">Apply</button>';
  }

  // Every Realization AMRAP that has been logged and not applied yet: the newest wave of each lift.
  // It used to be found only in Progress, so a wave could be run on the old max without a word.
  function tmDue() {
    var out = [];
    E.progressingLifts(programme()).forEach(function (name) {
      var lift = E.tracked(name, state.lifts);
      for (var slot = P0.waveSlots.length - 1; lift && slot >= 0; slot--) {
        var k = slot + '|' + name;
        if (state.trackerBase[k] !== undefined) { return; }
        if (!testedInWave(slot, name)) { continue; }
        var reps = state.tracker[k] === undefined ? loggedAmrapFor(slot, name) : state.tracker[k];
        if (reps === null || reps === undefined) { continue; }
        var std = E.standardReps(P0.waveSlots[slot]);
        out.push({ k: k, slot: slot, week: slot * 4 + 3, name: name, base: lift.tm, reps: reps, std: std, nt: E.nextTM(lift.tm, reps, std, lift.inc) });
        return;
      }
    });
    return out;
  }
  // A training max set some other way (Setup, the 1RM calculator) after the all-out set stands in for
  // applying it: offering it again would add the same set twice. The ledger still has it.
  function tmSettled(name) {
    tmDue().forEach(function (d) {
      if (nameKey(d.name) === nameKey(name)) { state.tmLater = state.tmLater || {}; state.tmLater[d.k] = true; }
    });
  }
  function tmDueRow(d) {
    var over = d.reps - d.std;
    return '<li class="tm-due" data-lift="' + esc(d.name) + '"><div><b>' + esc(d.name) + '</b> ' +
      (d.nt === d.base ? 'stays at ' + fmt(d.base) : fmt(d.base) + ' → <b>' + fmt(d.nt) + '</b>') + ' ' + U() +
      '<div class="hint sm">' + d.reps + ' reps, ' + (over > 0 ? over + ' over' : over < 0 ? -over + ' under' : 'on') + ' the standard of ' + d.std + '</div></div>' +
      '<button type="button" class="small primary" data-action="apply-tm" data-lift="' + esc(d.name) + '" data-tm="' + d.nt + '" data-k="' + esc(d.k) + '" data-base="' + d.base + '" data-reps="' + d.reps + '">Apply</button></li>';
  }
  // In the session summary: the lifts whose all-out set was in that session, offered or done.
  function summaryTmHtml(week, day) {
    if (E.phaseFor(week) !== 'Realization') { return '<div class="sum-tm" hidden></div>'; }
    var slot = Math.floor((week - 1) / 4), due = tmDue();
    var rows = mainSlots(week, day).map(function (ms) {
      var name = E.progressingLifts(programme()).filter(function (n) { return nameKey(n) === nameKey(ms.movement); })[0];
      var k = slot + '|' + name;
      var d = due.filter(function (x) { return x.k === k; })[0];
      if (d) { return tmDueRow(d); }
      var lift = name && E.tracked(name, state.lifts);
      return lift && state.trackerBase[k] !== undefined && !laterApplied(slot, name)
        ? '<li class="tm-due"><div><b>' + esc(name) + '</b> ' + fmt(lift.tm) + ' ' + U() + '</div><span class="hint">applied ✓</span></li>' : '';
    }).join('');
    return '<div class="sum-tm" data-week="' + week + '" data-day="' + day + '"' + (rows ? '' : ' hidden') + '><h3>New training max</h3><ul class="sum-list">' + rows + '</ul>' +
      '<p class="hint sm">Every main-lift weight from here on is worked out from it.</p></div>';
  }
  // On Today until it is applied or put off, for anyone who closed the summary without tapping it.
  function tmDueCard(week, day) {
    var here = mainSlots(week, day).map(function (ms) { return nameKey(ms.movement); });
    var due = tmDue().filter(function (d) {
      // Not while that session is still open: the set could yet be corrected.
      return !(state.tmLater || {})[d.k] && !(d.week === week && here.indexOf(nameKey(d.name)) !== -1);
    });
    if (!due.length) { return ''; }
    return '<div class="card tm-card"><h2>' + (due.length === 1 ? 'New training max' : 'New training maxes') + '</h2>' +
      '<p class="hint">From your all-out set' + (due.length === 1 ? '' : 's') + '. The next wave runs on the old max until you apply it.</p>' +
      '<ul class="sum-list">' + due.map(tmDueRow).join('') + '</ul>' +
      '<div class="row"><button type="button" class="small" data-action="tm-later" data-k="' + esc(due.map(function (d) { return d.k; }).join('~')) + '">Not now</button></div></div>';
  }

  function viewProgress() {
    if (!started()) {
      return '<section class="card pending-card"><h2>Nothing to show yet</h2><p class="hint">Your training maxes, charts and records start with your block.</p>' +
        '<div class="row"><button type="button" class="primary" data-action="tab" data-tab="today">Continue the set-up</button></div></section>';
    }
    var pr = programme();
    var lifts = E.progressingLifts(pr);
    var rows = '';
    P0.waveSlots.forEach(function (wave, slot) {
      var std = E.standardReps(wave);
      lifts.forEach(function (name) {
        var lift = E.tracked(name, state.lifts);
        if (!lift || !testedInWave(slot, name)) { return; }
        var k = slot + '|' + name;
        var reps = state.tracker[k];
        var fromLog = false;
        if (reps === undefined) {
          var lr = loggedAmrapFor(slot, name);
          if (lr !== null) { reps = lr; fromLog = true; }
        }
        // Once applied, the recompute base is the TM the wave was lifted at,
        // not the current TM — otherwise a second Apply compounds.
        var base = state.trackerBase[k] === undefined ? lift.tm : state.trackerBase[k];
        var nt = E.nextTM(base, reps === undefined ? null : reps, std, lift.inc);
        rows += '<tr><td>Wk ' + (slot * 4 + 1) + '–' + (slot * 4 + 4) + '</td><td>' + wave + '</td><td>' + esc(name) + '</td>' +
          '<td>' + fmt(base) + '</td><td>' + std + '</td>' +
          '<td><input type="number" min="0" step="1" class="tr-reps" data-k="' + esc(k) + '" value="' + (reps === undefined || reps === null ? '' : reps) + '">' +
          (fromLog ? '<div class="hint sm">from your week ' + (slot * 4 + 3) + ' log</div>' : '') + '</td>' +
          '<td>' + fmt(lift.inc) + '</td><td class="new-tm"><b>' + (nt === null ? '–' : fmt(nt)) + '</b></td>' +
          '<td class="apply-cell">' + applyCellHtml(k, nt, base, reps) + '</td></tr>';
      });
    });

    // Estimated 1RM per main lift, best set per session. Every accumulation and
    // intensification week ends in an AMRAP; this is what those are for.
    // Deloads are submaximal by design and would only put a fake dip in the
    // trend, so they are skipped.
    var oneRm = {};
    Object.keys(state.logs).forEach(function (k) {
      var l = state.logs[k];
      var wk = Number(k.split('|')[0]), dy = Number(k.split('|')[1]);
      if (!l.slots || E.phaseFor(wk) === 'Deload') { return; }
      mainSlots(wk, dy).forEach(function (ms) {
        var entry = l.slots[ms.id];
        if (!entry || !entry.movement) { return; }
        // The final set only: the ramp before it is not an effort (see mainFinalEffort).
        var m = mainFinalEffort(mainFinalSet(state.programme, wk, dy, ms.id, entry), wk);
        if (m && m.solid) { (oneRm[entry.movement] = oneRm[entry.movement] || []).push({ wk: wk, e: Math.round(m.v * 10) / 10, high: m.eff > 10 }); }
      });
    });
    var oneRmHtml = Object.keys(oneRm).sort().map(function (m) {
      var entries = oneRm[m].sort(function (a, b) { return a.wk - b.wk; }).slice(-6);
      var last = entries[entries.length - 1];
      return '<tr><td>' + esc(m) + '</td><td class="hint">' +
        entries.map(function (e) {
          return 'wk' + e.wk + ' ' + (e === last ? '<b>' + fmt(e.e) + '</b>' : fmt(e.e)) + (e.high ? '*' : '');
        }).join(' → ') + '</td></tr>';
    }).join('');

    var full = '<section class="card"><h2>Training max</h2>' +
      '<p class="hint">New TM = old TM + (AMRAP reps − standard) × increment. A lift gets a row only in the waves where it is a main lift and takes a Realization AMRAP. Miss the standard and the TM drops, which is the method working.</p>' +
      '<div class="scroll"><table class="table ledger"><thead><tr><th>Weeks</th><th>Wave</th><th>Lift</th><th>TM</th><th>Std</th><th>AMRAP</th><th>Inc</th><th>New TM</th><th></th></tr></thead><tbody>' +
      rows + '</tbody></table></div></section>' +
      (oneRmHtml ? '<section class="card"><h2>Estimated 1RM</h2>' +
        '<p class="hint">From the final set of each main-lift session where you went all out: a Realization AMRAP, or a set logged with 0 reps left (sets with reps left and deloads are left out, since they read low; the ramp sets before the final set do not count). * means over 10 reps, which reads high. Flat into a new wave means the TM is about right; falling means it is set too high.</p>' +
        '<div class="scroll"><table class="table"><thead><tr><th>Lift</th><th>Trend (' + U() + ')</th></tr></thead><tbody>' +
        oneRmHtml + '</tbody></table></div></section>' : '') +
      (function () {
        var folds = supportFolds();
        if (!folds.length) { return ''; }
        return '<section class="card"><h2>Support lifts</h2>' +
          '<p class="hint">These support slots have progressed past their base percentage, and the lift will not be tested by an AMRAP again this block. ' +
          'Carry it into the training max before the next block — what you lift stays the same, the max just catches up.</p>' +
          '<div class="scroll"><table class="table"><thead><tr><th>Lift</th><th>TM</th><th>Base</th><th>Now</th><th>New TM</th><th></th></tr></thead><tbody>' +
          folds.map(function (f) {
            return '<tr class="fold-row"><td>' + esc(f.lift) + '</td><td>' + fmt(f.tm) + '</td><td>' + fmt(f.basePct * 100) + '%</td>' +
              '<td>' + fmt(f.nowPct * 100) + '%</td><td class="fold-tm"><b>' + fmt(f.implied) + '</b></td>' +
              '<td><button type="button" class="small" data-action="fold-support" data-lift="' + esc(f.lift) + '" data-tm="' + f.implied +
              '" data-day="' + f.day + '" data-id="' + esc(f.id) + '" data-base="' + f.basePct + '">Apply</button></td></tr>';
          }).join('') + '</tbody></table></div></section>';
      })() +
      skipTallyHtml() +
      historyCardHtml();
    var cut = full.indexOf('</section>') + '</section>'.length;
    var ov = progressOverview();
    var view = state.ui.progView === 'amrap' ? 'amrap' : 'climb';
    var switcher = '<div class="seg" role="tablist" aria-label="Progress view" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:22px">' +
      '<button type="button" role="tab" aria-selected="' + (view === 'climb') + '" class="' + (view === 'climb' ? 'on' : '') + '" data-action="prog-view" data-view="climb">Climb</button>' +
      '<button type="button" role="tab" aria-selected="' + (view === 'amrap') + '" class="' + (view === 'amrap' ? 'on' : '') + '" data-action="prog-view" data-view="amrap">AMRAP &amp; ledger</button>' +
      '</div>';
    return view === 'climb' ? switcher + ov.climb + progressExtrasHtml() + full.slice(cut) : switcher + ov.preview + full.slice(0, cut);
  }

  /* ---------------- library ---------------- */

  // What the Step box says about where a movement's number comes from.
  function incSourceLabel(name) {
    if ((state.movementIncrements || {})[name] > 0) { return 'set by you'; }
    var eq = equipIncrementFor(name);
    return eq === null ? 'no default step (' + equipName((movementInfo(name) || {}).equip) + ')' : 'from ' + ((movementInfo(name) || {}).equip || '');
  }

  // The reps an exercise is done for, and its RIR: what the plan or the library gives, or your own.
  // Shown as placeholders when not your own, so the difference stays visible (like Step).
  function libMeta(name) {
    var sc = ownScheme(name) || defaultScheme(name), inc = incrementFor(name), m = movementInfo(name) || {};
    return [sc ? sc[0] + '–' + sc[1] + ' reps' : '', inc ? '+' + fmt(inc) + ' ' + U() : 'no step', equipName(m.equip)].filter(Boolean).join(' · ');
  }
  function libRepsCell(name) {
    var own = ownScheme(name), base = defaultScheme(name);
    var v = function (i) { return own ? own[i] : ''; }, ph = function (i) { return base ? base[i] : '–'; };
    return '<div class="lib-reps"><span class="lib-lbl">Reps</span><div class="lib-reps-row" data-movement="' + esc(name) + '">' +
      '<input type="number" inputmode="numeric" min="1" step="1" class="lib-r lib-lo" aria-label="Fewest reps" value="' + v(0) + '" placeholder="' + ph(0) + '">' +
      '<span>to</span><input type="number" inputmode="numeric" min="1" step="1" class="lib-r lib-hi" aria-label="Most reps" value="' + v(1) + '" placeholder="' + ph(1) + '">' +
      (NO_RANGE_RIR ? '' : '<span>RIR</span><input type="number" inputmode="numeric" min="0" step="1" class="lib-r lib-rir" aria-label="Reps in reserve" value="' + v(2) + '" placeholder="' + ph(2) + '">') + '</div>' +
      '<div class="hint sm reps-src">' + esc(own ? 'set by you' : !base ? 'no scheme (timed or yours): the slot keeps its numbers' : templateSlotFor(name) ? 'from the plan' : 'from the library') + '</div></div>';
  }

  // One line per exercise, opened to edit it, with a search on top: the full list ran to 46 phone
  // screens. What is open and what is typed in the search are view state, not saved. Folding only
  // hides the boxes, so everything that reads them is unaffected.
  var libOpen = {}, libQuery = '';
  function viewLibrary() {
    return '<section class="card lib-top"><h2>Exercise library</h2>' +
      '<input type="search" id="lib-q" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" placeholder="Name, muscle or kit" aria-label="Search exercises" value="' + esc(libQuery) + '">' +
      '<p class="hint lib-count" aria-live="polite"></p>' +
      '<details class="lib-help"><summary>What you can change here</summary>' +
      '<p class="hint">Tap an exercise to open it. <b>Reps</b> are the exercise\'s own range: it takes them into any slot it is swapped or picked into, and your plan follows a change. ' +
      '<b>Step</b> is how much the weight goes up when you earn it: blank follows the equipment\'s step in Setup. Band, bodyweight and cardio have no step unless you give one here. ' +
      'Clear a box to go back to the default. A version on different kit is its own exercise, because a dumbbell and a machine go up by different amounts.</p></details></section>' +
      '<section>' + P0.groups.map(function (g) {
        var items = movementsIn(g);
        if (!items.length) { return ''; }
        return '<div class="card lib-group"><h3>' + pretty(g) + '</h3>' + items.map(function (m) { return libItemHtml(m, g); }).join('') + '</div>';
      }).join('') + '</section>';
  }
  function libItemHtml(m, g) {
    var mine = (state.customMovements || []).some(function (c) { return c.name === m.name; });
    var own = (state.movementIncrements || {})[m.name];
    var eq = equipIncrementFor(m.name);
    var open = !!libOpen[nameKey(m.name)];
    var find = [m.name, m.kit, pretty(g), BODY_NAMES[g] || '', equipName(m.equip), mine ? 'yours' : ''].join(' ').toLowerCase();
    return '<div class="lib-item" data-find="' + esc(find) + '" data-movement="' + esc(m.name) + '">' +
      '<button type="button" class="lib-head" data-action="lib-toggle" aria-expanded="' + open + '"><span class="lib-name">' + esc(m.name) + (mine ? ' <span class="tag">YOURS</span>' : '') + '</span>' +
      '<span class="hint sm lib-meta">' + esc(libMeta(m.name)) + '</span></button>' +
      '<div class="lib-body"' + (open ? '' : ' hidden') + '>' +
      '<p class="hint">' + esc(m.note || '') + ' ' + videoLink(m.name) + '</p>' +
      (P0.schemes ? libRepsCell(m.name) : '') +
      '<div class="lib-two"><div class="lib-step"><span class="lib-lbl">Step (' + U() + ')</span><input type="number" inputmode="decimal" step="0.01" min="0.01" class="lib-inc" data-movement="' + esc(m.name) + '"' +
      ' value="' + (own === undefined || own === null ? '' : own) + '" placeholder="' + (eq === null ? '—' : eq) + '">' +
      '<div class="hint sm inc-src">' + esc(incSourceLabel(m.name)) + '</div></div>' +
      '<div class="lib-type"><span class="lib-lbl">Equipment</span><select class="lib-equip" data-movement="' + esc(m.name) + '">' +
      P0.equipment.map(function (e) {
        return '<option value="' + e + '"' + (e === m.equip ? ' selected' : '') + '>' + esc(equipName(e)) + '</option>';
      }).join('') + '</select><div class="hint sm">' + esc(m.kit) + '</div></div></div></div></div>';
  }
  // Every word typed has to be in the name, the muscle or the kit. Filters in place, so the search
  // box keeps the focus.
  function filterLibrary() {
    if (state.ui.tab !== 'library') { return; }
    var words = libQuery.toLowerCase().split(/\s+/).filter(Boolean), shown = 0, all = 0;
    document.querySelectorAll('#app .lib-group').forEach(function (g) {
      var any = false;
      g.querySelectorAll('.lib-item').forEach(function (it) {
        var hit = words.every(function (w) { return it.dataset.find.indexOf(w) !== -1; });
        it.hidden = !hit; all++;
        if (hit) { any = true; shown++; }
      });
      g.hidden = !any;
    });
    var c = document.querySelector('#app .lib-count');
    if (c) {
      c.textContent = !words.length ? all + ' exercises' : shown ? shown + ' of ' + all + ' exercises'
        : 'Nothing found. You can add your own from Swap on Today, or in Block.';
    }
    // The section buttons jump to groups; with some hidden by a search they would go nowhere.
    var nav = document.querySelector('#app .subnav');
    if (nav) { nav.hidden = !!words.length; }
  }
  function paintLibMeta(name) {
    document.querySelectorAll('#app .lib-item').forEach(function (it) {
      if (nameKey(it.dataset.movement) === nameKey(name)) { it.querySelector('.lib-meta').textContent = libMeta(name); }
    });
  }

  /* ---------------- reading the DOM ---------------- */

  // A set counts as done when you enter REPS. The weight box is prefilled with
  // the prescription, so recording it on its own would log sets you never did —
  // which then shadows the prescription and pollutes the history.
  function readSession() {
    if (state.testWeek || !started()) { return; }   // the test week logs into cycleResults, not the cycle
    var week = state.cursor.week, day = state.cursor.day;
    var log = logFor(week, day);
    var anything = false;
    document.querySelectorAll('.card.slot').forEach(function (card) {
      // A skipped card has no inputs; its entry (reason, any sets done before
      // the skip) is already in the log and must not be rebuilt as empty.
      if (card.dataset.skipped) { return; }
      var id = card.dataset.slot;
      var sets = [];
      var reps = {}, kgs = {}, rirs = {};
      // Only a set that was logged (Log set pressed, reps still there) is read: a draft stays on the page.
      card.querySelectorAll('.in-reps').forEach(function (el) {
        var ed = el.closest('.editor');
        reps[Number(el.dataset.i)] = ed && !isLogged(ed) ? null : num(el.value);
      });
      card.querySelectorAll('.in-kg').forEach(function (el) { kgs[Number(el.dataset.i)] = num(el.value); });
      card.querySelectorAll('.in-rir').forEach(function (el) { rirs[Number(el.dataset.i)] = num(el.value); });
      Object.keys(reps).forEach(function (k) {
        var i = Number(k);
        sets[i] = reps[i] === null ? null : { kg: kgs[i], reps: reps[i], rir: rirs[i] === undefined ? null : rirs[i] };
        if (sets[i]) { anything = true; }
      });
      if (sets.some(function (x) { return x; })) {
        // readSession() re-runs on every tab switch away from Today, even
        // after an explicit save — rebuilding the entry from the DOM must not
        // silently drop a progression bump a prior save already earned.
        var prevEntry = log.slots[id] || {};
        log.slots[id] = { movement: card.dataset.movement, sets: sets };
        if (prevEntry.suggestBump !== undefined) { log.slots[id].suggestBump = prevEntry.suggestBump; }
        if (prevEntry.bump) { log.slots[id].bump = prevEntry.bump; }
      } else {
        delete log.slots[id];
      }
    });
    if (anything && !log.date) { log.date = new Date().toISOString().slice(0, 10); }
    // Entries archived by a swap live under other keys and are not on screen,
    // so they must keep the session alive even when nothing else is logged.
    if (!anything && !Object.keys(log.slots).length) { delete state.logs[logKey(week, day)]; }
  }

  /* ---------------- starting the next cycle ---------------- */

  // The template the next cycle starts from, as a programme the engine can read.
  function nextProgramme() {
    var t = P0.nextCycle;
    return { id: P0.id, name: P0.name, weeks: P0.weeks, waveSlots: P0.waveSlots, days: t.days,
      movements: movements(), groups: P0.groups, weekOverrides: t.weekOverrides, phaseRules: P0.phaseRules };
  }

  // Suggested starting TMs. The method sets a working max at 90% of a 1RM
  // from the last six weeks; the best estimate comes from this cycle's last
  // six logged weeks, sets of 10 reps or fewer only — Epley runs high past
  // that, and a 16-rep bench set is how cycle 1's bench max overshot. The
  // default is the lower of that and the current TM, because a max carried
  // through four waves of the formula tends to drift above 90% of the lift.
  function cycleProposals() {
    var lastWk = maxLoggedWeek();
    return E.progressingLifts(nextProgramme()).map(function (name) {
      var lift = E.tracked(name, state.lifts);
      var tm = lift ? lift.tm : null;
      var best = null;
      Object.keys(state.logs).forEach(function (k) {
        var wk = Number(k.split('|')[0]);
        if (wk <= lastWk - 6) { return; }
        Object.keys(state.logs[k].slots || {}).forEach(function (id) {
          var e = state.logs[k].slots[id];
          if (!e || nameKey(e.movement) !== nameKey(name)) { return; }
          // As a main lift, the session's final set only: a ramp single is not a heavy set.
          var dy = Number(k.split('|')[1]);
          var sets = wasMainSlot(state.programme, dy, id) ? [mainFinalSet(state.programme, wk, dy, id, e)] : (e.sets || []);
          sets.forEach(function (x) {
            if (!x || !x.kg || !x.reps || x.reps > 10) { return; }
            var v = E.estimate1RM(x.kg, x.reps);
            if (!best || v > best.e) { best = { e: v, kg: x.kg, reps: x.reps, week: wk }; }
          });
        });
      });
      var fromBest = best ? Math.round(best.e * 0.9 * 2) / 2 : null;
      var start = fromBest === null ? tm : (tm === null ? fromBest : Math.min(tm, fromBest));
      // A result from a test, an upload or typed in is a deliberate heavy set,
      // so it sets the max outright: 90% of a recent 1RM.
      var result = (state.cycleResults || {})[name];
      if (validResult(result)) { start = tmFromResult(result); }
      // Before the first block there is no training max yet, only the example numbers the app ships
      // with, and those are never offered as anyone's own.
      if (!started()) {
        tm = null;
        var typed = (state.startTm || {})[name];
        start = typed && typed.on === resultKey(result) ? typed.tm : validResult(result) ? tmFromResult(result) : null;
      }
      return { name: name, tm: tm, best: best, fromBest: fromBest, result: result || null, start: start };
    });
  }

  // A max typed over the suggested one stands until the result under it changes.
  function resultKey(x) { return x ? x.kg + 'x' + x.reps : ''; }
  // A single is its own 1RM; Epley would add 3% to it. Past 10 reps the
  // estimate is too loose to set a max from.
  function resultE1RM(kg, reps) { return reps === 1 ? kg : E.estimate1RM(kg, reps); }
  function validResult(r) { return !!(r && r.kg > 0 && r.reps >= 1 && r.reps <= 10); }
  function tmFromResult(r) { return Math.round(resultE1RM(r.kg, r.reps) * 0.9 * 2) / 2; }

  /* ---------------- 1RM calculator (v3) ---------------- */

  // The start card is on screen: before the block starts, during a test week, and in
  // the last week of a block.
  function startWord() { return started() ? 'the start card' : 'your set-up'; }
  function startCardShown() { return (!started() || !!state.testWeek || state.cursor.week >= P0.weeks); }

  // For anyone who would rather give a 1RM than run the test week. Two ways in: a 1RM
  // already known, or a heavy set (10 reps or fewer) to estimate it from. Either way
  // the training max is 90% of the 1RM, the method's rule, and it is shown before it is used.
  function rmMode() { return state.ui.rmMode === 'set' ? 'set' : 'known'; }
  var RM_LADDER = [0.95, 0.9, 0.85, 0.8, 0.75, 0.7];
  function rmCompute(kg, reps) {
    if (!(kg > 0)) { return { ok: false, msg: 'Enter the weight' }; }
    if (!(reps >= 1) || reps !== Math.round(reps)) { return { ok: false, msg: 'Enter the reps as a whole number (1 if it was your 1RM)' }; }
    if (reps > 10) { return { ok: false, msg: 'Over 10 reps is too loose to set a max from. Use a heavier set.' }; }
    var e = resultE1RM(kg, reps);
    return { ok: true, e1rm: Math.round(e * 10) / 10, tm: tmFromResult({ kg: kg, reps: reps }) };
  }
  function rmOutHtml(kg, reps) {
    var r = rmCompute(kg, reps);
    if (!r.ok) { return esc(r.msg); }
    return '1RM <b>' + fmt(r.e1rm) + ' ' + U() + '</b> · training max <b>' + fmt(r.tm) + ' ' + U() + '</b>' +
      '<div class="rm-ladder">' + RM_LADDER.map(function (p) {
        return '<span>' + Math.round(p * 100) + '% ' + fmt(E.mround(r.e1rm * p, state.settings.rounding)) + '</span>';
      }).join('') + '</div>';
  }
  function rmManualHtml() {
    var mode = rmMode(), start = startCardShown();
    var rows = E.progressingLifts(nextProgramme()).map(function (name) {
      var lift = E.tracked(name, state.lifts);
      return '<tr class="rm-row" data-lift="' + esc(name) + '"><td>' + esc(name) + '<div class="hint sm tm-now" data-lift="' + esc(name) + '">' + tmNowText(name) + '</div></td>' +
        '<td><div class="nc-res"><input type="number" inputmode="decimal" step="0.5" min="0" class="rm-kg" placeholder="' + (mode === 'known' ? '1RM ' : '') + U() + '">' +
        (mode === 'set' ? '<span>×</span><input type="number" inputmode="numeric" step="1" min="1" class="rm-reps" placeholder="reps">' : '') + '</div>' +
        '<div class="hint sm rm-out"></div></td>' +
        '<td><button type="button" class="small" data-action="rm-use" data-lift="' + esc(name) + '">' + (start ? 'Use as start' : 'Set TM') + '</button></td></tr>';
    }).join('');
    return '' +
      '<div class="row rm-mode"><button type="button" class="small" data-action="rm-mode" data-mode="known" aria-pressed="' + (mode === 'known') + '">I know my 1RM</button>' +
      '<button type="button" class="small" data-action="rm-mode" data-mode="set" aria-pressed="' + (mode === 'set') + '">Estimate from a set</button></div>' +
      '<div class="scroll"><table class="table nc-table"><thead><tr><th>Lift</th><th>' + (mode === 'known' ? '1RM (' + U() + ')' : 'Heavy set (' + U() + ' × reps)') + '</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (mode === 'set' ? '<p class="hint sm">Ten reps or fewer: the estimate gets looser as the reps climb, so a heavy triple or five is better than a set of ten.</p>' : '') +
      '';
  }

  // The most recent all-out effort at a lift, so nobody has to type one in: a test
  // result, or the AMRAP set of a Realization week, whichever came last. Looks through
  // the running cycle (or a v2 block that has been brought across but not started) and
  // then each finished cycle, newest first.
  function programmeOf(sp) {
    return { id: P0.id, name: P0.name, weeks: P0.weeks, waveSlots: P0.waveSlots, days: sp.days, movements: movements(),
      groups: P0.groups, weekOverrides: sp.weekOverrides, phaseRules: P0.phaseRules, rirByWave: P0.rirByWave };
  }
  function amrapEfforts(name, sp, logs, cycleNo) {
    var out = [], pr = programmeOf(sp);
    P0.waveSlots.forEach(function (w, slot) {
     // Every week of a wave but its deload carries a flagged final set, but only an all-out one
     // is read (allOut()): the Realization AMRAP unless a RIR says reps were left, or any week's
     // logged with 0 left. A set taken with reps left is not read, and its RIR is never added.
     [1, 2, 3].forEach(function (inWave) {
      var week = slot * 4 + inWave;
      for (var d = 0; d < sp.days.length; d++) {
        var log = (logs || {})[logKey(week, d)];
        if (!log || !log.slots) { continue; }
        var pres = E.prescribeDay(pr, week, d, ctx()).filter(function (p) { return isWaveSlot(p.slot) && nameKey(p.movement) === nameKey(name); })[0];
        var entry = pres && log.slots[pres.id];
        if (!entry || nameKey(entry.movement) !== nameKey(name)) { continue; }
        var ai = -1;
        pres.sets.forEach(function (st, i) { if (st.amrap) { ai = i; } });
        var x = ai === -1 ? null : (entry.sets || [])[ai];
        if (x && x.kg > 0 && x.reps >= 1) {
          var phase = E.phaseFor(week);
          if (allOut(x, phase)) {
            out.push({ cycle: cycleNo, week: week, kg: x.kg, reps: x.reps, rir: 0, eff: x.reps, label: 'AMRAP', phase: phase, short: false, rirLogged: rirOf(x) !== null });
          }
        }
      }
     });
    });
    return out;
  }
  // Where one effort sits in time, for comparing across cycles (a cycle is 16 weeks; 20 leaves a gap).
  function effortAt(c) { return c.cycle * 20 + c.week; }
  function lastMaxEffort(name) {
    var cur = state.cycle || 1, found = [];
    var typed = (state.cycleResults || {})[name];
    if (typed && typed.kg > 0 && typed.reps >= 1) { found.push({ cycle: 1e9, week: 0, kg: typed.kg, reps: typed.reps, rir: 0, eff: typed.reps, label: typed.source, inStart: true }); }
    found = found.concat(amrapEfforts(name, state.programme, state.logs, cur));
    (state.archive || []).forEach(function (a) {
      var ar = (a.results || {})[name];
      if (ar && ar.kg > 0 && ar.reps >= 1) { found.push({ cycle: a.cycle, week: 17, kg: ar.kg, reps: ar.reps, rir: 0, eff: ar.reps, label: ar.source }); }
      found = found.concat(amrapEfforts(name, a.programme, a.logs, a.cycle));
    });
    found.sort(function (x, y) { return effortAt(y) - effortAt(x); });
    // A set counts when it is ten reps or fewer: past that the estimate is too loose to set a max from.
    var valid = found.filter(function (c) { return c.eff <= 10; });
    var pick = null, pool = [];
    var typedValid = valid.filter(function (c) { return c.inStart; })[0];
    if (typedValid) { pick = typedValid; pool = [typedValid]; }
    else if (valid.length) {
      // The best of the last six weeks, not just the newest: a set taken with reps left reads
      // lower than an all-out one, so the newest is often not the best.
      var newest = effortAt(valid[0]);
      pool = valid.filter(function (c) { return effortAt(c) > newest - 6; });
      pool.forEach(function (c) {
        var better = !pick || resultE1RM(c.kg, c.eff) > resultE1RM(pick.kg, pick.eff);
        if (better) { pick = c; }
      });
    }
    // The newest set that was left out for being over ten reps, if it is newer than the one used.
    var loose = found.filter(function (c) { return c.eff > 10 && (!pick || effortAt(c) > effortAt(pick)); })[0] || null;
    if (pick) {
      var seasons = (state.archive || []).length > 0 || cur > 1;
      pick.where = pick.inStart ? pick.label + ', in ' + startWord()
        : pick.label + (pick.week && pick.week <= P0.weeks ? ', week ' + pick.week : ', end of cycle ' + pick.cycle) + (seasons && pick.week && pick.week <= P0.weeks ? ' of cycle ' + pick.cycle : '');
      if (pick.label === 'AMRAP') {
        if (pick.phase !== 'Realization') { pick.where = pick.phase + ' ' + pick.where; }
        // A Realization AMRAP needs no note: it is all out by definition.
        if (pick.phase !== 'Realization') { pick.note = 'Logged with 0 reps left: all out.'; }
      }
      if (pool.length > 1) { pick.where += ' · best of your last six weeks'; }
    }
    // Nothing all-out to read is said so, not guessed from a lighter set: a test week, or a
    // Realization AMRAP, gives one.
    return { effort: pick, loose: loose };
  }
  // What goes into the start card or the training max: the reps include the reserve.
  function effortResult(e) { return { kg: e.kg, reps: e.eff }; }
  function effortSource(e) { return (e.label === 'AMRAP' ? 'last AMRAP' : e.label) + (e.rir ? ' + ' + e.rir + ' RIR' : ''); }
  function looseNote(c) {
    return '<div class="hint sm">Your last ' + esc(c.label) + ' was ' + fmt(c.kg) + ' × ' + c.reps + (c.rir ? ' + ' + c.rir : '') + ' (week ' + c.week + '): over 10 reps is too loose to set a max from.</div>';
  }

  // Apply one lift's result: into the start card while one is showing, otherwise
  // straight onto the training max. Returns the training max it gives.
  function rmApply(name, kg, reps, source) {
    var tm = tmFromResult({ kg: kg, reps: reps });
    if (startCardShown()) {
      state.cycleResults = state.cycleResults || {};
      state.cycleResults[name] = { kg: kg, reps: reps, source: source };
    } else {
      tmSettled(name);
      state.lifts.forEach(function (l) { if (nameKey(l.name) === nameKey(name)) { l.tm = tm; } });
    }
    return tm;
  }

  function rmCalculatorCard() {
    var start = startCardShown();
    var rows = E.progressingLifts(nextProgramme()).map(function (name) {
      var lift = E.tracked(name, state.lifts), f = lastMaxEffort(name), e = f.effort;
      return '<tr class="rm-auto" data-lift="' + esc(name) + '"><td>' + esc(name) + '<div class="hint sm tm-now" data-lift="' + esc(name) + '">' + tmNowText(name) + '</div></td><td>' +
        (e ? '<div><b>' + fmt(e.kg) + ' × ' + e.reps + '</b>' + (e.rir ? ' + ' + e.rir + ' in reserve' : '') + ' <span class="hint sm">' + esc(e.where) + '</span></div><div class="hint sm rm-auto-out">' + rmOutHtml(e.kg, e.eff) + '</div>' +
             (e.note ? '<div class="hint sm">' + esc(e.note) + '</div>' : '')
           : '<div class="hint">No all-out set to read yet</div><div class="hint sm">Only an all-out set counts: a test week, a Realization AMRAP, or a set logged with 0 reps left.</div>') +
        (f.loose && (!e || effortAt(f.loose) > effortAt(e)) ? looseNote(f.loose) : '') + '</td>' +
        '<td>' + (e && !e.inStart ? '<button type="button" class="small" data-action="rm-auto-use" data-lift="' + esc(name) + '">' + (start ? 'Use as start' : 'Set TM') + '</button>'
                  : (e ? '<span class="hint sm">in ' + startWord() + '</span>' : '')) + '</td></tr>';
    }).join('');
    var anyUsable = E.progressingLifts(nextProgramme()).some(function (n) { var e = lastMaxEffort(n).effort; return e && !e.inStart; });
    return '<section class="card rm-card"><h2>1RM calculator</h2>' +
      '<p class="hint">Your training max is 90% of a recent 1RM, the method\'s rule. This reads your last all-out set (a test, a Realization AMRAP, or a set logged with 0 reps left), so there is nothing to type. A set with reps left is not used, and its RIR is never added to the reps. ' +
      (start ? 'Use it and it goes into ' + startWord() + ' as that lift\'s result.'
        : 'Your block is running, so using one changes that lift\'s training max now: the waves and the supports follow it from the next session.') + '</p>' +
      '<div class="scroll"><table class="table nc-table"><thead><tr><th>Lift</th><th>Last test or AMRAP</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      (anyUsable ? '<div class="row"><button type="button" class="primary small" data-action="rm-auto-all">' + (start ? 'Use all as starting maxes' : 'Set all training maxes') + '</button></div>' : '') +
      '<details class="rm-manual"' + (state.ui.rmManual ? ' open' : '') + '><summary data-action="rm-manual-toggle">No test or AMRAP yet? Enter a 1RM or a set by hand</summary>' +
      rmManualHtml() + '</details></section>';
  }

  // Patched in place, not re-rendered, so the box keeps focus.
  function rmInput(el) {
    var row = el.closest('.rm-row');
    var kg = num(row.querySelector('.rm-kg').value);
    var repsEl = row.querySelector('.rm-reps');
    var reps = repsEl ? num(repsEl.value) : 1;
    var out = row.querySelector('.rm-out');
    out.innerHTML = kg === null && (!repsEl || reps === null) ? '' : rmOutHtml(kg, reps);
  }

  /* ---------------- test week ---------------- */

  // The main lifts of the next cycle, grouped by the day they are trained:
  // Squat + Overhead Press, Bench, Deadlift. One heavy test per lift.
  function testDays() {
    return nextProgramme().days.map(function (d) {
      return d.slots.filter(isWaveSlot).map(function (sl) { return sl.movement; });
    }).filter(function (l) { return l.length; });
  }

  // What to aim at: a triple at ~91% of the best estimate going in (3 reps is
  // ~91% of a 1RM by Epley). A heavy triple estimates the max within a few
  // percent; a true single costs more recovery and risk for little more.
  function testPlan(name) {
    var pp = cycleProposals().filter(function (x) { return nameKey(x.name) === nameKey(name); })[0] || {};
    var est = validResult(pp.result) && pp.result.source !== 'test week' ? resultE1RM(pp.result.kg, pp.result.reps)
      : pp.best ? pp.best.e : (pp.tm || pp.start ? (pp.tm || pp.start) / 0.9 : null);
    if (!est) { return { est: null, top: null, ramp: [] }; }
    est = Math.round(est * 10) / 10;
    var r = state.settings.rounding;
    var top = E.mround(est * 0.91, r);
    var ramp = [[0.4, 5], [0.6, 3], [0.75, 2], [0.85, 1], [0.93, 1]].map(function (x) { return { kg: E.mround(top * x[0], r), reps: x[1] }; })
      .filter(function (x, i, a) { return x.kg > 0 && x.kg < top && (i === 0 || x.kg !== a[i - 1].kg); });
    return { est: est, top: top, ramp: ramp };
  }

  function testOutText(r) {
    if (!r || !(r.kg > 0) || !(r.reps >= 1)) { return ''; }
    if (r.reps > 10) { return 'Over 10 reps — add weight; that is too many to estimate a max from.'; }
    return 'Estimated 1RM ' + fmt(resultE1RM(r.kg, r.reps)) + ' → starting TM ' + fmt(tmFromResult(r));
  }

  function viewTest() {
    var days = testDays();
    var d = Math.max(0, Math.min(state.testWeek.day || 0, days.length - 1));
    var lifts = days[d];
    var cards = lifts.map(function (name) {
      var plan = testPlan(name);
      var res = (state.cycleResults || {})[name];
      var mine = res && res.source === 'test week' ? res : null;
      return '<div class="card testlift" data-lift="' + esc(name) + '">' +
        '<div class="slot-head"><div><span class="kindtag main">test</span><div class="slot-name">' + esc(name) + '</div>' +
        '<div class="slot-meta">' + (plan.top ? 'Going in: estimated 1RM ' + fmt(plan.est) + ' · aim about ' + fmt(plan.top) + ' × 3' : 'No estimate yet — work up by feel') + '</div></div>' +
        videoLink(name) + '</div>' +
        (plan.ramp.length ? '<div class="warm">Warm-up ' + plan.ramp.map(function (w) { return '<span class="chip">' + fmt(w.kg) + ' × ' + w.reps + '</span>'; }).join('') + '</div>' : '') +
        '<div class="ed-fields tw-fields">' +
        '<div class="ed-field"><span>' + U() + '</span><input type="number" inputmode="decimal" step="0.5" min="0" class="tw-kg" value="' + (mine ? mine.kg : (plan.top || '')) + '"></div>' +
        '<div class="ed-field"><span>Reps</span><input type="number" inputmode="numeric" step="1" min="1" class="tw-reps" placeholder="3" value="' + (mine ? mine.reps : '') + '"></div>' +
        '</div><p class="bump-note tw-out"' + (testOutText(mine) ? '' : ' hidden') + '>' + esc(testOutText(mine)) + '</p></div>';
    }).join('');
    return '<div class="card sess"><div class="sess-kicker">Test week · Day ' + (d + 1) + ' of ' + days.length + '</div>' +
      '<div class="sess-title">' + esc(lifts.join(' + ')) + ' test</div>' +
      '<div class="tags"><span class="pill accent">' + (!started() ? 'Before your block' : 'Before cycle ' + ((state.cycle || 1) + 1)) + '</span></div>' +
      '<p class="phase-note">Work up to a heavy triple. End the set when the next rep would grind or your position changes — that rep is not worth it. 3–5 minutes between the last few sets, and no accessories this week. Log the heaviest set you got; its estimated 1RM sets the starting max at 90%.</p></div>' +
      cards +
      '<div class="actionbar">' +
      (d > 0 ? '<button type="button" data-action="tw-prev">‹ Back</button>' : '<button type="button" data-action="tw-cancel">Cancel test</button>') +
      (d < days.length - 1 ? '<button type="button" class="primary" data-action="tw-next">Next day ›</button>'
        : '<button type="button" class="primary" data-action="tw-done">Done · set maxes ›</button>') +
      '</div>';
  }

  function twInput(card) {
    var name = card.dataset.lift;
    var kg = num(card.querySelector('.tw-kg').value), reps = num(card.querySelector('.tw-reps').value);
    var cur = (state.cycleResults || {})[name];
    if (kg > 0 && reps >= 1) { state.cycleResults[name] = { kg: kg, reps: reps, source: 'test week' }; }
    else if (cur && cur.source === 'test week') { delete state.cycleResults[name]; }
    save();
    var out = card.querySelector('.tw-out'), txt = testOutText(state.cycleResults[name] && state.cycleResults[name].source === 'test week' ? state.cycleResults[name] : null);
    out.textContent = txt; out.hidden = !txt;
  }

  /* ---------------- results from a CSV ---------------- */

  function parseCsvLine(line) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var c = line[i];
      if (q) {
        if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else { q = false; } } else { cur += c; }
      } else if (c === '"') { q = true; } else if (c === ',') { out.push(cur); cur = ''; } else { cur += c; }
    }
    out.push(cur);
    return out;
  }

  // The best set of 10 reps or fewer per main lift from the last six weeks of
  // the newest cycle in an exported log — the app's own CSV, with or without
  // its Cycle and Note columns. null if it isn't that format.
  function bestFromCsv(text) {
    var lines = String(text || '').replace(/\r/g, '').split('\n').filter(function (l) { return l.trim(); });
    if (lines.length < 2) { return null; }
    var head = parseCsvLine(lines[0]).map(function (h) { return h.trim().toLowerCase(); });
    var at = function (n) { return head.indexOf(n); };
    var ci = at('cycle'), wi = at('week'), mi = at('movement'), si = at('set'), ri = at('reps');
    var ki = at('kg') === -1 ? at('lb') : at('kg');
    if (wi < 0 || mi < 0 || ri < 0 || ki < 0) { return null; }
    var rows = lines.slice(1).map(parseCsvLine).map(function (c) {
      return { cycle: ci < 0 ? 1 : (Number(c[ci]) || 1), week: Number(c[wi]), day: at('day') < 0 ? '' : c[at('day')], m: c[mi], set: si < 0 ? '' : c[si], kg: Number(c[ki]), reps: Number(c[ri]) };
    }).filter(function (r) { return r.set !== 'skipped' && r.kg > 0 && r.reps >= 1; });
    // A main lift's final set of each session only (see mainFinalEffort): drop every row with a
    // later set of the same lift on the same day. Needs the Day and Set columns.
    if (at('day') >= 0 && si >= 0) {
      var lastSet = {};
      rows.forEach(function (r) {
        var key = r.cycle + '|' + r.week + '|' + r.day + '|' + nameKey(r.m);
        if (!(key in lastSet) || Number(r.set) > lastSet[key]) { lastSet[key] = Number(r.set); }
      });
      rows = rows.filter(function (r) { return Number(r.set) === lastSet[r.cycle + '|' + r.week + '|' + r.day + '|' + nameKey(r.m)]; });
    }
    var lastCycle = Math.max.apply(null, rows.map(function (r) { return r.cycle; }).concat([0]));
    rows = rows.filter(function (r) { return r.cycle === lastCycle; });
    var lastWeek = Math.max.apply(null, rows.map(function (r) { return r.week; }).concat([0]));
    var out = {};
    E.progressingLifts(nextProgramme()).forEach(function (name) {
      var best = null;
      rows.forEach(function (r) {
        if (nameKey(r.m) !== nameKey(name) || r.reps > 10 || r.week <= lastWeek - 6) { return; }
        var e = resultE1RM(r.kg, r.reps);
        if (!best || e > best.e) { best = { e: e, kg: r.kg, reps: r.reps, week: r.week }; }
      });
      if (best) { out[name] = best; }
    });
    return out;
  }

  // Typed straight into the Start cycle card: patched in place, not
  // re-rendered, so the box keeps focus.
  function ncResultInput(el) {
    var row = el.closest('.nc-row'), name = row.dataset.lift;
    var kg = num(row.querySelector('.nc-kg').value), reps = num(row.querySelector('.nc-reps').value);
    if (kg > 0 && reps >= 1) { state.cycleResults[name] = { kg: kg, reps: reps, source: 'entered' }; }
    else { delete state.cycleResults[name]; }
    wizSay('');
    save();
    var pp = cycleProposals().filter(function (x) { return nameKey(x.name) === nameKey(name); })[0];
    row.querySelector('.nc-tm').value = pp.start === null ? '' : pp.start;
    row.querySelector('.nc-src').textContent = resultSource(pp);
  }

  function resultSource(pp) {
    var r = pp.result;
    if (r && r.reps > 10) { return 'over 10 reps — too many to set a max from'; }
    if (validResult(r)) { return r.source + ' · e1RM ' + fmt(resultE1RM(r.kg, r.reps)); }
    if (!started()) { return r ? 'enter the weight and the reps' : pp.start ? 'typed in' : 'not set yet'; }
    return pp.best ? 'none yet · your log: ' + fmt(pp.best.kg) + ' × ' + pp.best.reps + ', wk ' + pp.best.week + ' → ' + fmt(pp.fromBest) : 'none yet · no recent set';
  }

  // The number a slot carried at the end of the cycle for this movement:
  // the plan (bumps included) or what was actually logged, whichever is
  // higher, so the new cycle starts from what is really being lifted.
  function carriedNumber(movement, kind) {
    var pr = programme(), c = ctx(), plan = null;
    for (var w = P0.weeks; w >= 1 && plan === null; w--) {
      for (var d = 0; d < pr.days.length && plan === null; d++) {
        E.slotsFor(pr, w, d).forEach(function (sl) {
          if (plan !== null || nameKey(sl.movement) !== nameKey(movement) || !sl.load) { return; }
          if (kind === 'bodyweight' && sl.load.kind === 'bodyweight') { plan = sl.load.added || 0; }
          if (kind === 'weight' && (sl.load.kind === 'weight' || sl.load.kind === 'pctTM')) { plan = E.resolveLoad(sl.load, sl.movement, c); }
        });
      }
    }
    if (kind !== 'weight') { return plan; }
    var prev = lastTime(movement, P0.weeks + 1, 0), logged = null;
    if (prev) {
      (prev.entry.sets || []).forEach(function (x) { if (x && x.reps && x.kg && (logged === null || x.kg > logged)) { logged = x.kg; } });
      if (logged !== null) { logged += prev.entry.suggestBump || 0; }
    }
    if (plan === null) { return logged; }
    return logged === null ? plan : Math.max(plan, logged);
  }

  // Close this cycle and start the next from week 1. The finished cycle is
  // archived whole; Last time, prefills and the CSV keep reading it.
  function startNextCycle(startTms) {
    // The new block is built for the days and session length on the start card. Swaps and a
    // reordered day carry over only when the number of days is the same: on another layout the
    // days hold other exercises.
    var pick = pickedPlan();
    state.settings.days = pick.days; state.settings.minutes = pick.minutes;
    delete state.nextPlan;
    var built = E.buildPlan(P0, state.settings.days, state.settings.minutes);
    var tpl = { days: built.days, weekOverrides: {} };
    var oldPr = programme({ plan: true });
    var sameLayout = oldPr.days.length === tpl.days.length;
    tpl.days.forEach(function (day, d) {
      day.slots.forEach(function (sl, i) {
        if (isWaveSlot(sl)) { return; }
        // An exercise swapped in "from now on" was a standing decision, not a
        // one-week edit: it carries over, with its load kind, in that slot.
        // It counts as a swap only against the OLD block's own template, and
        // only where the new template left that slot alone — a slot the new
        // template changed on purpose keeps the new choice, and a slot id that
        // now means a different exercise must not inherit the old one's swap.
        if (sameLayout && sl.kind === 'accessory' && oldPr.days[d] && oldPr.days[d].name === day.name) {
          var was = E.slotsFor(oldPr, P0.weeks, d, { all: true }).filter(function (x) { return x.id === sl.id; })[0];
          var oldBase = oldPr.days[d].slots.filter(function (x) { return x.id === sl.id; })[0];
          // Not if the swapped-in exercise is already elsewhere in the new template's day: a v2
          // swap to the DB hammer curl, carried into v3, put two on Day 2 (v3 already has one) and
          // lost the lateral raise it replaced. The new template's own choice for the slot stands.
          var alreadyThere = !!was && day.slots.some(function (x) { return x !== sl && nameKey(x.movement) === nameKey(was.movement); });
          if (was && oldBase && !alreadyThere && !isWaveSlot(was) && nameKey(was.movement) !== nameKey(oldBase.movement) && nameKey(sl.movement) === nameKey(oldBase.movement)) {
            sl.movement = was.movement;
            sl.load = JSON.parse(JSON.stringify(was.load));
          }
        }
        if (FIXED_WEIGHTS && sl.kind === 'accessory' && sl.load.kind === 'open') { sl.load = { kind: 'weight', kg: null }; }
        if (sl.load.kind === 'weight' || sl.load.kind === 'bodyweight') {
          var n = carriedNumber(sl.movement, sl.load.kind);
          if (n !== null && n !== undefined) {
            if (sl.load.kind === 'weight') { sl.load.kg = n; } else { sl.load.added = n; }
          }
        }
        day.slots[i] = sl;
      });
    });
    // A day the user reordered keeps that order in the new block (main lifts stay on top):
    // slots the old day had come first in its order, any new ones follow in template order.
    tpl.days.forEach(function (day, d) {
      var was = oldPr.days[d];
      if (!sameLayout || !was || !was.userOrder || was.name !== day.name) { return; }
      var rank = {};
      was.slots.forEach(function (x, i) { rank[x.id] = i; });
      var spots = [], movable = [];
      day.slots.forEach(function (sl, i) { if (!isWaveSlot(sl)) { spots.push(i); movable.push(sl); } });
      movable = movable.map(function (sl, i) { return { sl: sl, i: i }; });
      movable.sort(function (a, b) {
        var ra = rank[a.sl.id] === undefined ? Infinity : rank[a.sl.id], rb = rank[b.sl.id] === undefined ? Infinity : rank[b.sl.id];
        return ra === rb ? a.i - b.i : ra < rb ? -1 : 1;
      });
      movable.forEach(function (m, k) { day.slots[spots[k]] = m.sl; });
      day.userOrder = true;
    });
    state.archive = (state.archive || []).concat([{
      cycle: state.cycle || 1, endedAt: new Date().toISOString().slice(0, 10),
      logs: state.logs, programme: state.programme, lifts: JSON.parse(JSON.stringify(state.lifts)),
      tracker: state.tracker, trackerBase: state.trackerBase,
      results: state.cycleResults || {}
    }]);
    state.cycleResults = {}; state.testWeek = null;
    Object.keys(startTms).forEach(function (name) {
      state.lifts.forEach(function (l) { if (nameKey(l.name) === nameKey(name) && startTms[name] > 0) { l.tm = startTms[name]; } });
    });
    state.programme = { days: tpl.days, weekOverrides: tpl.weekOverrides, layout: built.layout, cuts: {} };
    // Fitted again after the carried swaps and order, so the cuts see the exercises really there.
    state.programme.cuts = E.planCuts(programme({ plan: true }), state.settings.minutes, 1, 0, {});
    state.short = {};
    state.logs = {}; state.tracker = {}; state.trackerBase = {}; delete state.tmLater;
    state.cursor = { week: 1, day: 0 };
    state.backupThrough = 0; state.backupDismissedThrough = 0;
    state.ui.blockWeek = 1; state.ui.blockDay = 0; state.ui.tab = 'today';
    state.cycle = (state.cycle || 1) + 1;
    state.started = true;
  }

  // First start with nothing to bring across: apply the starting maxes and go.
  function beginBlock(startTms) {
    var built = E.buildPlan(P0, state.settings.days, state.settings.minutes);
    state.programme = { days: built.days, weekOverrides: {}, layout: built.layout, cuts: built.cuts };
    state.short = {};
    Object.keys(startTms).forEach(function (name) {
      state.lifts.forEach(function (l) { if (nameKey(l.name) === nameKey(name) && startTms[name] > 0) { l.tm = startTms[name]; } });
    });
    state.cycleResults = {}; state.testWeek = null;
    delete state.startTm; delete state.bwSet; delete state.ui.wizStep;
    state.started = true;
    state.cursor = { week: 1, day: 0 };
    state.ui.blockWeek = 1; state.ui.blockDay = 0; state.ui.tab = 'today';
  }

  /* ---------------- bringing data across from v2 ---------------- */




  // The first start, one thing at a time: you, your week, your maxes. Each step keeps what was
  // typed (state.ui.wizStep, settings, state.startTm), so closing the app half way loses nothing.
  // Nothing is assumed: bodyweight and the four maxes have to be given before the block starts.
  var WIZ = ['About you', 'Your training week', 'Your starting maxes'];
  // Without a bodyweight it is always the first step (a set-up begun in an earlier version).
  function wizStep() { return !state.bwSet ? 1 : Math.max(1, Math.min(WIZ.length, state.ui.wizStep || 1)); }
  function welcomeView() {
    var n = wizStep(), body = n === 1 ? wizYouHtml() : n === 2 ? '<p class="hint">Choose how many days a week you can train and how long a session can be. The four main lifts (squat, bench press, deadlift, overhead press) are each trained once a week; the accessories are fitted to the time.</p>' + planPickHtml() : wizMaxesHtml();
    return '<div class="card sess"><div class="sess-kicker">Step ' + n + ' of ' + WIZ.length + '</div>' +
      '<div class="sess-title">Set up your block</div>' +
      '<div class="wiz-bar" aria-hidden="true">' + WIZ.map(function (x, i) { return '<i class="' + (i < n ? 'on' : '') + '"></i>'; }).join('') + '</div>' +
      (n === 1 ? '<p class="phase-note">A 16-week strength block built around squat, bench press, deadlift and overhead press. Three short steps and you are training.</p>' +
        '<div class="row"><button type="button" class="small" data-action="open-guide">New here? Read the guide</button></div>' : '') + '</div>' +
      '<section class="card wiz' + (n === 3 ? ' newcycle' : '') + '"><h2>' + WIZ[n - 1] + '</h2>' + body +
      '<p class="wiz-msg" role="alert" hidden></p>' +
      '<div class="wiz-nav">' + (n > 1 ? '<button type="button" data-action="wiz-back">‹ Back</button>' : '') +
      (n < WIZ.length ? '<button type="button" class="primary" data-action="wiz-next">Next ›</button>'
        : '<button type="button" class="primary" data-action="begin-block">Start block</button>') + '</div></section>' +
      (n === 1 ? '<p class="hint wiz-import">Moving from another phone? <button type="button" class="small" data-action="import">Import a backup</button>' +
        '<input type="file" id="import-file" accept=".json" hidden></p>' : '');
  }
  function wizYouHtml() {
    var u = state.settings.unit;
    return '<div class="pp-k">Units</div><div class="seg" role="group" aria-label="Units">' + ['kg', 'lb'].map(function (x) {
      return '<button type="button" data-action="wiz-unit" data-v="' + x + '" class="' + (x === u ? 'on' : '') + '" aria-pressed="' + (x === u) + '">' + (x === 'kg' ? 'Kilograms' : 'Pounds') + '</button>';
    }).join('') + '</div>' +
      '<label class="wiz-bw"><span class="pp-k">Bodyweight (' + u + ')</span><input type="number" inputmode="decimal" step="0.1" min="0" id="wiz-bw" value="' + (state.bwSet ? state.settings.bodyweight : '') + '" placeholder="' + (u === 'kg' ? 'e.g. 80' : 'e.g. 175') + '"></label>' +
      '<p class="hint">Chin-ups lift your bodyweight plus whatever hangs from the belt, so the app needs it for the weights. It stays on this phone.</p>';
  }
  function wizMaxesHtml() {
    var tw = state.testWeek;
    return '<p class="hint">Every main-lift weight comes from your <b>training max</b>, which is 90% of your one-rep max. For each lift, type a <b>heavy set you did recently</b> (10 reps or fewer) and the app works it out, or type the training max yourself.</p>' +
      '<p class="hint"><b>Not sure what you can lift?</b> Run the test week: one short session per day, working up to a heavy set of three on each lift.</p>' +
      (tw ? '<p class="hint"><b>Test week in progress</b> — day ' + (Math.min(tw.day || 0, testDays().length - 1) + 1) + ' of ' + testDays().length + '.</p>' : '') +
      startRowsHtml(cycleProposals()) + startToolsHtml();
  }
  // What stops a step from being finished, in words, or ''.
  function wizProblem(n) {
    if (n === 1) {
      var bw = num((document.getElementById('wiz-bw') || {}).value), lb = state.settings.unit === 'lb';
      if (bw === null) { return 'Type your bodyweight to go on.'; }
      if (bw < (lb ? 65 : 30) || bw > (lb ? 660 : 300)) { return 'That bodyweight does not look right in ' + (lb ? 'pounds' : 'kilograms') + '. Check the number and the units.'; }
    }
    if (n === 3) {
      var none = [];
      document.querySelectorAll('.nc-tm').forEach(function (el) { if (!(num(el.value) > 0)) { none.push(el.dataset.lift.toLowerCase()); } });
      if (none.length) { return 'Still needed: ' + none.join(', ') + '. Type a heavy set or a training max for each, or run the test week.'; }
    }
    return '';
  }
  function wizSay(text) {
    var el = document.querySelector('.wiz-msg');
    if (el) { el.textContent = text; el.hidden = !text; if (text) { el.scrollIntoView({ block: 'center' }); } }
  }
  // Pounds are not kilograms relabelled: the rounding, the jumps and the steps are what a gym in
  // pounds has. Only during set-up; a running block's unit is changed in Setup, where nothing converts.
  function setStartUnit(u) {
    if (u === state.settings.unit) { return; }
    var d = u === 'lb' ? P0.defaults.lb : P0.defaults;
    state.settings.unit = u; state.settings.rounding = d.rounding;
    state.settings.increments = JSON.parse(JSON.stringify(d.increments));
    state.lifts.forEach(function (l) { d.lifts.forEach(function (x) { if (nameKey(x.name) === nameKey(l.name)) { l.inc = x.inc; } }); });
    // Numbers typed in the other unit would be wrong in this one.
    state.startTm = {}; state.cycleResults = {}; delete state.bwSet;
  }

  // Setup's Guide: what the app is and how to set it up, for someone opening it for the first time.
  // Plain text about how the app behaves; keep it in step when a behaviour it describes changes.
  function guideHtml() {
    function card(title, body) { return '<section class="card guide"><h2>' + title + '</h2>' + body + '</section>'; }
    function list(tag, items) { return '<' + tag + '>' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</' + tag + '>'; }
    var u = U(), big = u === 'lb' ? '5 lb' : '2.5 kg', small = u === 'lb' ? '2.5 lb' : '1.25 kg';
    return card('How this app works',
        '<p>It runs a <b>16-week strength block</b> in four waves of rising weight and falling reps. Each wave ends with an all-out set, and that set decides your next training max.</p>' +
        list('ul', [
          'You choose <b>2, 3 or 4 days a week</b> and how long a session can be. The four <b>main lifts</b> (squat, bench press, deadlift and overhead press) are each trained once a week: two a day on 2 days; squat and overhead press, then bench, then deadlift on 3 days; one a day on 4. Each day then has accessory exercises, fitted to the time.',
          'The block is <b>four waves of four weeks: 10s, 8s, 5s and 3s</b>. The number is the rep target on the main lifts, so the weight goes up and the reps come down as the block goes on.',
          'Every wave has the same four weeks: <b>Accumulation</b> (more sets, stop 2–3 reps short), <b>Intensification</b> (heavier, stop 1–2 short), <b>Realization</b> (one all-out set that sets your next training max) and <b>Deload</b> (light, to recover).',
          'Main-lift weights come from your <b>training max (TM)</b>, which is 90% of your one-rep max. Get the TM right and every main-lift weight in the block follows from it.'
        ])) +
      card('Setting up for the first time',
        list('ol', [
          '<b>Add it to your home screen.</b> In Safari tap Share, then Add to Home Screen, and open it from there. Your data is kept on this phone only, and Safari can clear a website\'s data after 7 days without a visit; a home-screen app is kept.',
          '<b>Work through the three steps on Today.</b> First your units and bodyweight (chin-ups need it), then how many days a week you train and how long a session can be. The preview shows each day, its exercises and about how long it takes; the heavier weeks at the end of the block trim the lowest-priority work so the session still fits.',
          '<b>Give each main lift a starting max</b>, in one of three ways: type a <b>heavy set</b> you did recently, of 10 reps or fewer; run the <b>test week</b> (a heavy triple on each lift); or type the training max yourself. The app takes 90% of the estimated 1RM. The block does not start until all four are in, because every main-lift weight comes from them.',
          'Press <b>Start block</b>. Week 1, Day 1 opens on Today.',
          'Then, in Settings, set your <b>bar and plates</b>, so the plate line under each set is right, and your <b>weight jumps</b>: how much a weight goes up for each kind of kit. Look at your gym\'s dumbbells and pin stacks. One exercise can have its own jump in Library.'
        ]) +
        '<p class="hint">Accessory weights start blank. In your first session, enter the weight you use; the app writes it into the weeks ahead.</p>') +
      card('Logging a session (Today)',
        list('ul', [
          'Tap <b>How are you today?</b> at the top to answer four quick questions (sleep, stress, soreness, motivation, 1 to 5). It does not change the plan; Progress sets it beside how your sessions went. It is optional: leave it closed and nothing is recorded.',
          'Work down the page. The open card shows <b>Next</b>: the set to do, its weight and the plates on each side. The session title says about how long the session takes.',
          '<b>Short on time today?</b> (under the session title) fits this one session into the time you have: the main lifts stay as written, and the lowest-priority accessories are paired into supersets, trimmed or left out. Anything already logged stays. <b>Back to the full session</b> undoes it, and the rest of the block is unchanged.',
          'Two exercises joined with a bracket are a <b>superset</b>: one set of each in turn, resting after the pair. With a training partner, take one machine each and swap.',
          '<b>Main lift:</b> tap <b>Done</b> to log the set as written. The last set is the <b>AMRAP</b>: tap <b>Enter reps</b> and type what you got. In Accumulation and Intensification also tap how many reps you had left (<b>RIR</b>) to judge the effort; the set is marked <b>harder</b> or <b>easier</b> when that falls outside the week\'s range. Realization is all out, so it asks for the reps only. Only an all-out set (a Realization AMRAP, or a set with 0 left) moves your training max or 1RM: RIR is a record of effort, never added to the reps. How hard to push depends on the week: 2–3 reps short in Accumulation, 1–2 short in Intensification, all out in Realization. The training max moves on the reps alone.',
          '<b>Accessories:</b> tap the number of <b>reps you did</b>. The last button (the top of the range plus one) opens the set to type more.',
          '<b>Edit set</b> opens the set to change its weight or reps first. Tap the reps or weight box to type on the number pad (the phone keyboard never opens), or use − and +. Change the weight on one set and the sets after it follow.',
          'Nothing is logged until you tap a reps button, <b>Done</b> or <b>Log</b>. A set you have typed but not logged shows dashed. <b>Undo</b> appears for a few seconds after a one-tap log.',
          'The <b>rest timer</b> starts after each set: ' + Math.round(restMain() / 60 * 10) / 10 + ' minutes after a main lift, ' + restAcc() + ' seconds after anything else (change them in Settings).',
          'Tap a set\'s square to fix it later; <b>Clear set</b> is at the top left of the set. To start a whole exercise again, use <b>Clear exercise</b> in its More (it asks first, and can be undone).',
          '<b>Finish</b> shows a summary of the session and moves on to the next day. <b>Copy for coaching</b> in the summary copies the session as text to paste into a check-in.'
        ])) +
      card('How you progress',
        list('ul', [
          '<b>Main lifts:</b> when you finish a Realization session, the summary shows your <b>new training max</b>: tap <b>Apply</b>. If you close it first, Today keeps offering it, and it is always in Progress, <b>AMRAP &amp; ledger</b>. New TM = old TM + (AMRAP reps − the standard) × the increment. The standard is the wave\'s number (10, 8, 5 or 3); the increment per rep is in Settings (' + big + ' for squat and deadlift, ' + small + ' for bench and press by default), and only 10 reps over the standard count. Fewer reps than the standard lowers the TM: that is the method correcting itself.',
          '<b>Accessories:</b> once every set reaches the <b>top of its rep range</b>, the weight goes up one jump next time and the reps start again at the bottom. The card tells you when you have earned it.',
          '<b>Deload weeks</b> never move anything.',
          '<b>Progress</b> also charts every exercise, your estimated 1RM (from the final set of each main-lift session) and your personal bests, and shows this week\'s sets on a body map: each muscle fills in as its planned sets are done (tap one for the count).'
        ])) +
      card('The tabs',
        list('ul', [
          '<b>Today</b>: the session to do now.',
          '<b>Block</b>: all 16 weeks. It opens on the session you are training. Change an exercise, its sets, reps or weight and it saves for that week; <b>Apply to all 16 weeks</b> takes it to the rest of the block without touching sessions you have trained. ▲▼ change the order (main lifts stay first).',
          '<b>Progress</b>: training maxes, charts, personal bests, and the AMRAP ledger where you apply a new TM.',
          '<b>Library</b>: every exercise, with a search by name, muscle or kit. Tap one to see its form video and change its weight jump or rep range. A change here follows the exercise wherever it is in the plan.',
          '<b>Setup</b>: training days and session length, training maxes, units, plates, rest timer, theme, and your data. Everything here saves as you change it. This guide is here too. A new session length applies from the next session; the number of days changes at the start of the next block.',
          'Block, Progress, Library and Setup each have a row of <b>section buttons</b> at the top that stays there as you scroll: tap one to go straight to that part.',
          'On a card in Today, <b>More</b> has a <b>pinned note</b> (seat height, grip: it shows every time you do that exercise), <b>Swap</b> (for this session or from now on), <b>Skip</b> with a reason, the order buttons and <b>Clear exercise</b>. Main lifts cannot be swapped or skipped, because their AMRAP sets your max.'
        ])) +
      card('Keeping your data safe',
        list('ul', [
          'Everything is stored on this phone, in this app. Your training data is never sent anywhere.',
          'Each week Setup reminds you to <b>back up</b>. Tap <b>Export</b>, then Save to Files or iCloud Drive.',
          'On a new phone, <b>Import</b> that file in Settings: Data.',
          '<b>Reset</b> asks first, saves a backup, and can be undone until the app is closed.'
        ])) +
      card('At the end of the block',
        '<p>In week 16 a <b>Start cycle 2</b> card appears on Today and in Setup. Choose your days and session length again, run a test week or use the 1RM calculator for new maxes, then start. The finished block is kept in your history, and accessory weights carry over (swaps too, if the number of days stays the same).</p>');
  }


  /* ---------------- training days and session length ---------------- */

  // The lengths offered for a number of days (0 is no limit), and whether one runs tight.
  function lengthOptions(days) { return (P0.session.options[days] || [75]).slice(); }
  function isTight(days, mins) { return ((P0.session.tight || {})[days] || []).indexOf(mins) !== -1; }
  function lengthLabel(mins) { return mins > 0 ? mins + ' min' : 'No limit'; }
  // Keeps a length the days can take: the same one if offered, else the nearest above, else the longest.
  function fitLength(days, mins) {
    var opts = lengthOptions(days);
    if (opts.indexOf(mins) !== -1) { return mins; }
    var timed = opts.filter(function (m) { return m > 0; }).sort(function (a, b) { return a - b; });
    var up = timed.filter(function (m) { return m >= mins; })[0];
    return up || timed[timed.length - 1];
  }
  function exerciseLine(p) {
    return p.movement + ' ' + p.sets.length + ' × ' + E.repsLabel(p.sets[0] ? p.sets[0].reps : p.slot.reps, p.repsTop);
  }

  // What a choice of days and length gives: each day's main lifts, accessories and minutes in
  // weeks 1-8, and what the heavier weeks (13-16) leave out or trim. Built from the same plan
  // Start block will build.
  function planPreviewHtml(days, mins) {
    var built = E.buildPlan(P0, days, mins);
    var pr = programme({ plan: true });
    pr.days = built.days; pr.cuts = built.cuts; pr.weekOverrides = {}; pr.short = {};
    var over = [];
    var html = built.days.map(function (d, i) {
      var w1 = E.prescribeDay(pr, 1, i, ctx()), w13 = E.prescribeDay(pr, 13, i, ctx());
      var m1 = E.dayMinutes(pr, w1), m13 = E.dayMinutes(pr, w13);
      if (mins > 0 && m13 > mins) { over.push(d.name + ' takes about ' + m13 + ' min in weeks 13–16'); }
      var mains = w1.filter(function (p) { return isWaveSlot(p.slot); }).map(function (p) { return p.movement; });
      var acc = w1.filter(function (p) { return !isWaveSlot(p.slot); });
      var parts = [];
      for (var k = 0; k < acc.length; k++) {
        if (acc[k].slot.ss && acc[k + 1]) { parts.push('<span class="pp-ss">' + esc(exerciseLine(acc[k])) + ' + ' + esc(exerciseLine(acc[k + 1])) + '</span>'); k++; }
        else { parts.push(esc(exerciseLine(acc[k]))); }
      }
      var ids13 = {};
      w13.forEach(function (p) { ids13[p.id] = p; });
      var gone = acc.filter(function (p) { return !ids13[p.id]; }).map(function (p) { return p.movement; });
      var less = acc.filter(function (p) { return ids13[p.id] && ids13[p.id].sets.length < p.sets.length; })
        .map(function (p) { return p.movement + ' to ' + ids13[p.id].sets.length + ' sets'; });
      var heavy = gone.length || less.length
        ? '<div class="hint sm">Weeks 13–16: ' + esc([gone.length ? 'leaves out ' + gone.join(', ') : '', less.join(', ')].filter(Boolean).join('; ')) + '.</div>' : '';
      return '<div class="pp-day"><div class="pp-head"><b>' + esc(d.name) + '</b> · ' + esc(mains.join(' + ')) +
        '<span class="pp-min">about ' + m1 + ' min' + (m13 !== m1 ? ' (' + m13 + ' in weeks 13–16)' : '') + '</span></div>' +
        '<div class="pp-acc">' + (parts.length ? parts.join(' · ') : 'Main lifts only') + '</div>' + heavy + '</div>';
    }).join('');
    var note = mins > 0
      ? 'Every main lift is trained once a week with its own wave and AMRAP. Accessories are fitted to the time; the heavier weeks trim the lowest-priority work. A pair joined with + is a superset.' +
        (over.length ? ' Tight: ' + over.join('; ') + '.' : '')
      : 'The plan in full, with nothing fitted to a time.';
    return '<p class="hint">' + esc(note) + '</p>' + html;
  }

  // The days and length chosen on the start card. While a block is running they are kept apart
  // (state.nextPlan) until the next one starts: the running block's own are in settings.
  function pickedPlan() {
    var n = started() && state.nextPlan ? state.nextPlan : state.settings;
    var days = n.days || 3;
    return { days: days, minutes: fitLength(days, n.minutes) };
  }
  function pickPlan(days, minutes) {
    var v = { days: days, minutes: fitLength(days, minutes) };
    if (started()) { state.nextPlan = v; } else { state.settings.days = v.days; state.settings.minutes = v.minutes; }
    save(); paintPlanPick();
  }
  function planPickHtml() {
    var pick = pickedPlan(), days = pick.days, mins = pick.minutes;
    var segBtn = function (action, val, label, on, extra) {
      return '<button type="button" data-action="' + action + '" data-v="' + val + '" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '">' + label + (extra || '') + '</button>';
    };
    return '<div class="plan-pick">' +
      '<div class="pp-k">Days a week</div><div class="seg pp-days" role="group" aria-label="Days a week">' +
      [2, 3, 4].map(function (n) { return segBtn('plan-days', n, n + ' days', n === days); }).join('') + '</div>' +
      '<div class="pp-k">Session length</div><div class="seg pp-mins" role="group" aria-label="Session length">' +
      lengthOptions(days).map(function (m) { return segBtn('plan-min', m, lengthLabel(m), m === mins, isTight(days, m) ? '<small> tight</small>' : ''); }).join('') + '</div>' +
      '<div class="pp-preview">' + planPreviewHtml(days, mins) + '</div></div>';
  }
  // Repaints the picker in place, so the maxes typed in the start card stay as they are.
  function paintPlanPick() {
    var el = document.querySelector('.plan-pick');
    if (el) { el.outerHTML = planPickHtml(); }
  }

  // The session after this one, or this one if nothing is logged in it yet: where a change of
  // length starts, so a session in progress keeps its plan.
  function changeFrom() {
    var w = state.cursor.week, d = state.cursor.day;
    var l = state.logs[logKey(w, d)];
    var touched = l && Object.keys(l.slots || {}).some(function (k) { return ((l.slots[k] || {}).sets || []).some(function (x) { return x && x.reps; }); });
    if (!touched) { return { week: w, day: d }; }
    var n = programme().days.length;
    return d < n - 1 ? { week: w, day: d + 1 } : { week: w + 1, day: 0 };
  }
  // Fits the rest of the block to a new session length. Sessions before the change keep theirs.
  function changeLength(mins) {
    var from = changeFrom();
    state.settings.minutes = mins;
    state.programme.layout = { days: programme().days.length, minutes: mins };
    state.programme.cuts = E.planCuts(programme({ plan: true }), mins, from.week, from.day, state.programme.cuts || {});
    return from;
  }

  // Minutes of the last few sessions, from the first logged set to the last.
  function loggedMinutes(n) {
    var out = [];
    Object.keys(state.logs || {}).forEach(function (k) {
      var l = state.logs[k];
      if (sessionSpan(l)) { out.push({ at: l.lastAt, min: sessionSpan(l) }); }
    });
    out.sort(function (a, b) { return b.at - a.at; });
    out = out.slice(0, n || 3);
    // Up to the last set, so a few minutes more for its rest and packing away.
    return out.length ? { count: out.length, avg: Math.round(out.reduce(function (t, x) { return t + x.min; }, 0) / out.length) + 5 } : null;
  }

  function sessionMinutes(week, day, pr) {
    pr = pr || programme();
    return E.dayMinutes(pr, E.prescribeDay(pr, week, day, ctx()));
  }

  // Setup: the days and length the block runs on. The length can change at any time and applies
  // from the next session; the days change at the start of the next block.
  function trainingTimeCard() {
    var days = programme().days.length, mins = state.settings.minutes || 0;
    var opts = lengthOptions(days);
    if (opts.indexOf(mins) === -1) { opts.push(mins); }
    var est = sessionMinutes(state.cursor.week, state.cursor.day, programme({ plan: true }));
    var lm = loggedMinutes(3);
    return '<section class="card training-time"><h2>Training days and time</h2>' +
      '<p class="hint"><b>' + days + ' days a week, ' + (mins > 0 ? mins + ' minutes' : 'no time limit') + '.</b> ' +
      'The number of days changes at the start of the next block (its start card). The session length can change now: the plan is fitted again from the next session, and the sessions before it keep theirs. The main lifts never change.</p>' +
      '<div class="seg tt-mins" role="group" aria-label="Session length">' + opts.map(function (m) {
        return '<button type="button" data-action="set-length" data-v="' + m + '" class="' + (m === mins ? 'on' : '') + '" aria-pressed="' + (m === mins) + '">' + lengthLabel(m) + (isTight(days, m) ? '<small> tight</small>' : '') + '</button>';
      }).join('') + '</div>' +
      '<p class="hint tt-est">This session is planned at about ' + est + ' min.' +
      (lm ? ' Your last ' + (lm.count === 1 ? 'session' : lm.count + ' sessions') + ' took about ' + lm.avg + ' min' + (lm.count > 1 ? ' on average' : '') + '.' : '') + '</p></section>';
  }

  /* ---------------- short on time today ---------------- */

  var shortOpen = false;
  function shortKey(week, day) { return (state.cycle || 1) + '|' + week + '|' + day; }
  function loggedCount(entry) { return ((entry || {}).sets || []).filter(function (x) { return x && x.reps; }).length; }
  // Fits this one session into the time there is, by the same rules as the plan. Exercises with
  // sets logged stay, and keep at least those sets. The main lifts are never cut.
  function shortSession(week, day, mins) {
    var pres = E.prescribeDay(programme({ plan: true }), week, day, ctx());
    var log = state.logs[logKey(week, day)] || { slots: {} };
    var mains = pres.filter(function (p) { return isWaveSlot(p.slot); }).map(function (p) { return p.sets.length; });
    var items = pres.filter(function (p) { return !isWaveSlot(p.slot); }).map(function (p) {
      return { id: p.id, movement: p.movement, sets: p.sets.length, keep: loggedCount(log.slots[p.id]), ss: !!p.slot.ss };
    });
    var f = E.fitDay(programme(), mains, items, mins);
    // A deload halves the sets again on the way through, so a trim there would cut twice.
    if (E.phaseFor(week) === 'Deload') { f.sets = {}; }
    return { mins: mins, off: f.off, sets: f.sets, ss: f.ss, min: f.min, fits: f.fits };
  }
  function shortHtml(week, day) {
    var cur = (state.short || {})[shortKey(week, day)];
    if (cur) {
      var plan = E.prescribeDay(programme({ plan: true }), week, day, ctx());
      var gone = plan.filter(function (p) { return cur.off[p.id]; }).map(function (p) { return p.movement; });
      var less = plan.filter(function (p) { return cur.sets[p.id] !== undefined; }).map(function (p) { return p.movement + ' to ' + cur.sets[p.id] + ' sets'; });
      return '<div class="short-on"><b>Short session · about ' + sessionMinutes(week, day) + ' min.</b> ' +
        (gone.length ? 'Left out today: ' + esc(gone.join(', ')) + '. ' : '') + (less.length ? esc(less.join(', ')) + '. ' : '') +
        (!gone.length && !less.length ? 'Supersets save the time today. ' : '') +
        (cur.fits ? '' : 'The main lifts alone take longer than ' + cur.mins + ' min, so this is as short as it goes. ') +
        'The plan for the rest of the block is unchanged.' +
        '<div class="row"><button type="button" class="small" data-action="short-clear">Back to the full session</button></div></div>';
    }
    var est = sessionMinutes(week, day);
    var choices = [30, 45, 60, 75].filter(function (m) { return m <= est - 5; });
    if (!choices.length) { return ''; }
    if (!shortOpen) { return '<div class="row"><button type="button" class="small" data-action="short-open">Short on time today?</button></div>'; }
    return '<div class="short-pick"><div class="pp-k">How long have you got?</div><div class="seg" role="group" aria-label="Time today">' +
      choices.map(function (m) { return '<button type="button" data-action="short-set" data-v="' + m + '">' + m + ' min</button>'; }).join('') + '</div>' +
      '<p class="hint">The main lifts stay as written. The lowest-priority accessories are paired, trimmed or left out for today only, and anything you have already logged stays.</p>' +
      '<div class="row"><button type="button" class="small" data-action="short-cancel">Cancel</button></div></div>';
  }

  function startRowsHtml(props) {
    var fresh = !started();
    return '<div class="scroll"><table class="table nc-table"><thead><tr><th>Lift</th><th>Heavy set (' + U() + ' × reps)</th><th>Training max</th></tr></thead><tbody>' +
      props.map(function (pp) {
        var r = pp.result;
        return '<tr class="nc-row" data-lift="' + esc(pp.name) + '"><td>' + esc(pp.name) + (fresh ? '' : '<div class="hint sm">TM now ' + (pp.tm === null ? '–' : fmt(pp.tm)) + '</div>') + '</td>' +
          '<td><div class="nc-res"><input type="number" inputmode="decimal" step="0.5" min="0" class="nc-kg" aria-label="' + esc(pp.name) + ' weight" placeholder="' + U() + '" value="' + (r ? r.kg : '') + '">' +
          '<span>×</span><input type="number" inputmode="numeric" step="1" min="1" class="nc-reps" aria-label="' + esc(pp.name) + ' reps" placeholder="–" value="' + (r ? r.reps : '') + '"></div>' +
          '<div class="hint sm nc-src">' + esc(resultSource(pp)) + '</div></td>' +
          '<td><input type="number" inputmode="decimal" step="0.5" min="0" class="nc-tm" aria-label="' + esc(pp.name) + ' training max" data-lift="' + esc(pp.name) + '" value="' + (pp.start === null ? '' : pp.start) + '"></td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function startToolsHtml() {
    return '<div class="row wrap">' + (state.testWeek
      ? '<button type="button" data-action="tw-back">Back to the test week</button><button type="button" data-action="tw-cancel">Cancel test week</button>'
      : '<button type="button" data-action="test-week">Run a test week first</button>') +
      '<button type="button" data-action="upload-results">Upload results (CSV)</button>' +
      (state.ui.tab !== 'setup' ? '<button type="button" data-action="tab" data-tab="setup">1RM calculator</button>' : '') +
      '<input type="file" id="results-file" accept=".csv,text/csv" hidden></div>';
  }

  // The next cycle's start card (week 16, or a test week before it). The first start is welcomeView().
  function newCycleCard() {
    var props = cycleProposals(), tw = state.testWeek, nextN = (state.cycle || 1) + 1;
    return '<section class="card newcycle"><h2>Start cycle ' + nextN + '</h2>' +
      '<p class="hint">Choose how many days a week you can train and how long a session can be. ' +
      'The four main lifts (squat, bench press, deadlift, overhead press) are trained once a week each: two a day on 2 days, one a day on 4. ' +
      'Accessories are fixed weights that go up when every set reaches the top of its range.' +
      ' Weights carry over from what you are lifting now, and so do exercises you swapped in "from now on" when the number of days stays the same.</p>' +
      planPickHtml() +
      '<p class="hint">Starting training max is 90% of a recent 1RM — the method\'s rule. Give each lift a result: run the <b>test week</b>, <b>upload</b> an exported log, type a heavy set you did recently (10 reps or fewer), or give a 1RM in the <b>1RM calculator</b> in Setup. ' +
      'Without one, it suggests the lower of your current TM and 90% of your best set from the last six logged weeks. You can still change any number before you start.</p>' +
      (tw ? '<p class="hint"><b>Test week in progress</b> — day ' + (Math.min(tw.day || 0, testDays().length - 1) + 1) + ' of ' + testDays().length + '.</p>' : '') +
      startRowsHtml(props) + startToolsHtml() +
      '<div class="row"><button type="button" class="primary" data-action="start-cycle">Start cycle ' + nextN + '</button></div></section>';
  }

  /* ---------------- skipping an exercise ---------------- */

  // Mark one support or accessory slot as skipped for this session, with a
  // reason. Sets already logged stay; the session counts as trained.
  function skipExercise(slotId, reason) {
    var card = document.querySelector('.card.slot[data-slot="' + slotId + '"]');
    if (!card || SKIP_REASONS.indexOf(reason) === -1) { return; }
    var noteEl = card.querySelector('.skip-note-in');
    var note = noteEl ? noteEl.value.trim() : '';
    readSession();
    var week = state.cursor.week, day = state.cursor.day;
    var log = logFor(week, day);
    var entry = log.slots[slotId] || { movement: card.dataset.movement, sets: [] };
    entry.skipped = note ? { reason: reason, note: note } : { reason: reason };
    log.slots[slotId] = entry;
    if (!log.date) { log.date = new Date().toISOString().slice(0, 10); }
    skipOpen = null;
    progressAccessories(week, day);   // takes back any bump this session had earned
    save(); render();
    toast(reason === 'Pain or niggle'
      ? 'Skipped ' + entry.movement + '. If the same thing is still there in two weeks, get it looked at.'
      : 'Skipped ' + entry.movement + ' · ' + reason, reason === 'Pain or niggle' ? 6000 : 0);
  }

  /* ---------------- readiness (v3) ---------------- */

  // Four taps before a session: sleep, stress, soreness and motivation, each 1 to 5 with 5 the good
  // end. It does not change the plan (the method is fixed); it records the state you trained in, so
  // a run of poor sleep or a stressful week can be set beside how the sessions went. Kept apart from
  // the session log (state.readiness, by cycle, week and day), so a session with no sets logged is
  // not made to look trained.
  var READINESS = [
    { id: 'sleep', label: 'Sleep', short: 'sleep', lo: 'poor', hi: 'great' },
    { id: 'stress', label: 'Stress', short: 'stress', lo: 'very high', hi: 'calm' },
    { id: 'sore', label: 'Soreness', short: 'soreness', lo: 'very sore', hi: 'fresh' },
    { id: 'drive', label: 'Motivation', short: 'motivation', lo: 'none', hi: 'keen' }
  ];
  var readyOpen = false;
  // The session whose questions have been opened (view state, not saved).
  var readyShown = null;
  function readinessKey(week, day, cycle) { return (cycle || state.cycle || 1) + '|' + week + '|' + day; }
  function readinessFor(week, day, cycle) { return (state.readiness || {})[readinessKey(week, day, cycle)] || null; }
  function readinessScore(r) {
    if (!r) { return null; }
    var vals = READINESS.map(function (q) { return r[q.id]; }).filter(function (v) { return v; });
    if (!vals.length) { return null; }
    return Math.round(vals.reduce(function (t, v) { return t + v; }, 0) / vals.length * 10) / 10;
  }
  function readinessCard(week, day) {
    var r = readinessFor(week, day) || {};
    if (r.skipped) { return ''; }
    var answered = READINESS.filter(function (q) { return r[q.id]; }).length;
    var score = readinessScore(r);
    var low = score !== null && score <= 2.5 && answered === READINESS.length;
    var lowNote = low ? '<p class="hint ready-low">A low day. The plan stands: warm up slowly, and stop the last main set where this week\'s reps in reserve say. One bad day is a day, not a trend.</p>' : '';
    if (answered === READINESS.length && !readyOpen) {
      return '<div class="card ready ready-done"><p class="ready-line">Readiness <b>' + score + '</b> / 5 · ' +
        READINESS.map(function (q) { return q.short + ' ' + r[q.id]; }).join(' · ') +
        ' <button type="button" class="small" data-action="ready-edit">Change</button></p>' + lowNote + '</div>';
    }
    if (!answered && readyShown !== readinessKey(week, day)) {
      return '<div class="card ready ready-closed"><button type="button" class="ready-open" data-action="ready-open" aria-expanded="false">' +
        '<b>How are you today?</b><span class="hint sm">Four taps, optional</span><span aria-hidden="true">▾</span></button></div>';
    }
    return '<div class="card ready"><h2>How are you today?</h2><p class="hint">Four taps, 5 is the good end of each. It does not change the plan; it lets you see how your sessions track your sleep and stress.</p>' +
      READINESS.map(function (q) {
        return '<div class="ready-q"><div class="ready-k"><b>' + q.label + '</b><span class="hint sm">1 ' + q.lo + ' · 5 ' + q.hi + '</span></div><div class="ready-row">' +
          [1, 2, 3, 4, 5].map(function (v) {
            return '<button type="button" class="ready-b" data-action="ready" data-q="' + q.id + '" data-v="' + v + '" aria-pressed="' + (r[q.id] === v) + '" aria-label="' + q.label + ' ' + v + '">' + v + '</button>';
          }).join('') + '</div></div>';
      }).join('') +
      // The first time through the card folds itself once all four are in; changing an answer
      // keeps it open until Done.
      (answered ? '' : '<div class="row"><button type="button" class="small" data-action="ready-skip">Not today</button></div>') +
      (readyOpen && answered === READINESS.length ? '<div class="row"><button type="button" class="small primary" data-action="ready-done">Done</button></div>' : '') + '</div>';
  }
  function paintReadiness() {
    var el = document.querySelector('#app .card.ready');
    var html = readinessCard(state.cursor.week, state.cursor.day);
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    var fresh = tmp.firstElementChild;
    if (fresh) { fresh.insertAdjacentHTML('afterbegin', CORNERS); }
    if (el && fresh) { el.replaceWith(fresh); }
    else if (el) { el.remove(); }
  }
  function readinessAction(btn, a) {
    if (!state.readiness) { state.readiness = {}; }
    var k = readinessKey(state.cursor.week, state.cursor.day);
    var r = state.readiness[k] || {};
    if (a === 'ready-skip') { r = { skipped: true }; readyOpen = false; }
    else if (a === 'ready-open') { readyShown = k; paintReadiness(); return; }
    else if (a === 'ready-edit') { readyOpen = true; paintReadiness(); return; }
    else if (a === 'ready-done') { readyOpen = false; paintReadiness(); return; }
    else {
      var v = Number(btn.dataset.v);
      r[btn.dataset.q] = r[btn.dataset.q] === v ? undefined : v;
      if (r[btn.dataset.q] === undefined) { delete r[btn.dataset.q]; }
      r.at = new Date().toISOString().slice(0, 10);
    }
    state.readiness[k] = r;
    save();
    paintReadiness();
  }
  // Progress: readiness beside the main lift's final set, session by session (this cycle).
  function readinessCardProgress() {
    if (!state.readiness) { return ''; }
    var rows = [];
    for (var w = 1; w <= P0.weeks; w++) {
      for (var d = 0; d < state.programme.days.length; d++) {
        var r = readinessFor(w, d), sc = readinessScore(r);
        if (sc === null) { continue; }
        var l = state.logs[logKey(w, d)], tops = [];
        if (l) {
          Object.keys(l.slots || {}).forEach(function (id) {
            var e = l.slots[id];
            if (!e || !wasMainSlot(state.programme, d, id)) { return; }
            var f = mainFinalSet(state.programme, w, d, id, e);
            if (f && f.reps) { tops.push(esc(e.movement) + ' ' + fmt(f.kg) + ' × ' + f.reps); }
          });
        }
        rows.push('<tr><td>Wk ' + w + ' · ' + esc(state.programme.days[d].name) + '</td><td><b>' + sc + '</b></td><td>' + (r.sleep || '–') + '</td><td>' + (r.stress || '–') + '</td><td>' + (tops.join('<br>') || '–') + '</td></tr>');
      }
    }
    if (!rows.length) { return ''; }
    return '<section class="card"><h2>Readiness</h2><p class="hint">How you came in, beside the last main set of the session. 5 is the good end of each.</p>' +
      '<div class="scroll"><table class="table"><thead><tr><th>Session</th><th>Score</th><th>Sleep</th><th>Stress</th><th>Last main set</th></tr></thead><tbody>' +
      rows.slice(-12).reverse().join('') + '</tbody></table></div></section>';
  }

  /* ---------------- jumping between the sections of a tab ---------------- */

  // Block, Progress, Library and Setup are long pages (the Library runs to over a hundred
  // exercises). A row of section buttons sits at the top of each and stays there as you scroll:
  // a tap goes straight to that section, and the button of the section you are in is lit. The
  // sections are read from the page as it is drawn (its headings, the exercises of the Block day,
  // the overview at the top of Progress), so the row always matches what the tab shows.
  var SUBNAV_TABS = { block: 'Week & day', progress: 'Training maxes', library: '', setup: '' };
  function subnavTargets(main, tab) {
    var found = [];
    var add = function (el, label) {
      label = String(label || '').replace(/\s+/g, ' ').trim().split(' · ')[0].replace(/^Week \d+ sets by group$/, 'Sets by group');
      if (!el || !label || found.some(function (f) { return f.el === el; })) { return; }
      found.push({ el: el, label: label.length > 24 ? label.slice(0, 23) + '…' : label });
    };
    var first = main.firstElementChild && main.firstElementChild.classList.contains('subnav') ? main.children[1] : main.firstElementChild;
    if (tab === 'block' && first && first.querySelector('select')) { add(first, SUBNAV_TABS.block); }
    if (tab === 'progress') { add(main.querySelector('.prog-head'), SUBNAV_TABS.progress); add(main.querySelector('.prev-card'), 'What your AMRAP buys'); }
    main.querySelectorAll('h2, h3, .card.slotedit').forEach(function (el) {
      if (el.closest('.subnav') || el.closest('.sum-card')) { return; }
      if (el.classList.contains('slotedit')) { add(el, (el.querySelector('.sum-name') || {}).textContent); return; }
      add(el, el.textContent);
    });
    found.sort(function (a, b) { return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1; });
    return found;
  }
  var subnavItems = [];
  function paintSubnav() {
    subnavItems = [];
    var main = document.querySelector('#app main');
    if (!main || !Object.prototype.hasOwnProperty.call(SUBNAV_TABS, state.ui.tab)) { return; }
    var items = subnavTargets(main, state.ui.tab);
    if (items.length < 2) { return; }
    items.forEach(function (it, i) { it.el.setAttribute('data-sec', String(i)); });
    var nav = document.createElement('nav');
    nav.className = 'subnav';
    nav.setAttribute('aria-label', 'Sections in this tab');
    // Joined segments, the same control as a tab's view switch (Climb | AMRAP & ledger), in a row
    // that scrolls sideways when there are more sections than fit.
    nav.innerHTML = '<div class="subnav-row">' + items.map(function (it, i) {
      return '<button type="button" data-subnav="' + i + '">' + esc(it.label) + '</button>';
    }).join('') + '</div>';
    // A tab with a view switch (Progress, Setup) keeps the switch first, as the AMRAP & ledger view
    // lays it out, and its sections come under it: the sections belong to the view chosen.
    var sw = main.firstElementChild && main.firstElementChild.matches('.seg[role="tablist"]') ? main.firstElementChild : null;
    main.insertBefore(nav, sw ? sw.nextSibling : main.firstChild);
    subnavItems = items;
    syncSubnav();
  }
  // Lights the button of the section at the top of the screen, and keeps it in view in the row.
  function syncSubnav() {
    var bar = document.querySelector('#app .subnav');
    var nav = bar && bar.querySelector('.subnav-row');
    if (!nav || !subnavItems.length) { return; }
    var line = bar.getBoundingClientRect().bottom + 24;
    var cur = 0;
    subnavItems.forEach(function (it, i) { if (it.el.getBoundingClientRect().top <= line) { cur = i; } });
    // At the very bottom of the page the last section is the one being read.
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) { cur = subnavItems.length - 1; }
    nav.querySelectorAll('button').forEach(function (b, i) {
      var on = i === cur;
      b.classList.toggle('on', on);
      if (on) { b.setAttribute('aria-current', 'true'); } else { b.removeAttribute('aria-current'); }
      if (on) {
        var l = b.offsetLeft, r = l + b.offsetWidth;
        if (l < nav.scrollLeft) { nav.scrollLeft = l - 16; }
        else if (r > nav.scrollLeft + nav.clientWidth) { nav.scrollLeft = r - nav.clientWidth + 16; }
      }
    });
  }
  var subnavQueued = false;
  window.addEventListener('scroll', function () {
    if (subnavQueued || !subnavItems.length) { return; }
    subnavQueued = true;
    (window.requestAnimationFrame || setTimeout)(function () { subnavQueued = false; syncSubnav(); });
  }, { passive: true });
  document.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-subnav]') : null;
    if (!b) { return; }
    var it = subnavItems[Number(b.dataset.subnav)];
    if (!it) { return; }
    // A long way down (the Library) goes there at once; a smooth scroll that far is slow.
    var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var far = Math.abs(it.el.getBoundingClientRect().top) > window.innerHeight * 3;
    it.el.scrollIntoView({ behavior: reduce || far ? 'auto' : 'smooth', block: 'start' });
  });

  /* ---------------- pinned notes ---------------- */

  // A note that belongs to the exercise, not the session: seat height, grip, a niggle to work round.
  // Kept by name (matched ignoring case and spacing, like history), so it follows the exercise into
  // any slot and any later block. Saved on change and painted in place, no re-render.
  function pinnedNote(name) {
    var notes = state.movementNotes;
    return notes && notes[nameKey(name)] ? notes[nameKey(name)] : '';
  }
  function setPinnedNote(name, text) {
    text = String(text || '').trim().slice(0, 120);
    if (!state.movementNotes) { state.movementNotes = {}; }
    if (text) { state.movementNotes[nameKey(name)] = text; } else { delete state.movementNotes[nameKey(name)]; }
    save();
    document.querySelectorAll('#app .card.slot').forEach(function (card) {
      if (nameKey(card.dataset.movement) !== nameKey(name)) { return; }
      var el = card.querySelector('.pin-note');
      if (el) { el.querySelector('span').textContent = text; el.hidden = !text; }
    });
    toast(text ? 'Note pinned to ' + name : 'Note removed');
  }

  /* ---------------- clearing an exercise ---------------- */

  // Take every logged set of one exercise out of this session, to start it again (a wrong weight
  // carried through, the wrong sets logged). It asks first and can be undone for a few seconds.
  // A weight increase the session had earned is taken back first: it is recorded on the log
  // entry, so deleting the entry alone would leave the raised weight in the weeks to come.
  var clearedUndo = null, clearedTimer = null;
  function clearExercise(slotId) {
    var card = document.querySelector('#app .card.slot[data-slot="' + slotId + '"]');
    if (!card) { return; }
    readSession();
    var week = state.cursor.week, day = state.cursor.day;
    var log = state.logs[logKey(week, day)];
    var entry = log && log.slots[slotId];
    var n = entry ? (entry.sets || []).filter(function (x) { return x && x.reps !== null && x.reps !== undefined; }).length : 0;
    if (!n) { toast('Nothing logged for ' + card.dataset.movement + ' yet'); return; }
    if (!confirm('Clear the ' + n + ' logged set' + (n === 1 ? '' : 's') + ' of ' + entry.movement + ' in this session and start it again?')) { return; }
    var saved = JSON.parse(JSON.stringify(entry));
    delete saved.bump; delete saved.suggestBump;
    var p = E.prescribeDay(programme(), week, day, ctx()).filter(function (x) { return x.id === slotId; })[0];
    if (p && (entry.bump || entry.suggestBump !== undefined)) { undoBump(week, day, p, entry); }
    delete log.slots[slotId];
    if (!Object.keys(log.slots).length) { delete state.logs[logKey(week, day)]; }
    // The page holds the sets too (readSession reads them back), so they are emptied there as well.
    card.querySelectorAll('.editor').forEach(function (ed) {
      ed.querySelector('.in-reps').value = '';
      ed.querySelector('.in-rir').value = '';
      ed.dataset.logged = '0';
    });
    if (state.restTimer && state.restTimer.name === entry.movement) { delete state.restTimer; }
    save(); render(); paintRest();
    clearedUndo = { week: week, day: day, slot: slotId, entry: saved, date: log.date };
    showClearUndo('Cleared ' + entry.movement + ' · ' + n + ' set' + (n === 1 ? '' : 's'));
  }
  function showClearUndo(text) {
    var el = document.getElementById('clear-undo');
    if (!el) {
      el = document.createElement('div');
      el.id = 'clear-undo'; el.className = 'undo-bar'; el.setAttribute('role', 'status');
      el.innerHTML = '<span class="undo-t"></span><button type="button" data-action="clear-undo">Undo</button>';
      document.body.appendChild(el);
    }
    el.querySelector('.undo-t').textContent = text;
    el.hidden = false;
    if (clearedTimer) { clearTimeout(clearedTimer); }
    clearedTimer = setTimeout(function () { el.hidden = true; clearedUndo = null; }, 8000);
  }
  function undoClearExercise() {
    var el = document.getElementById('clear-undo');
    if (el) { el.hidden = true; }
    if (clearedTimer) { clearTimeout(clearedTimer); clearedTimer = null; }
    var u = clearedUndo; clearedUndo = null;
    if (!u) { return; }
    var log = logFor(u.week, u.day);
    if (!log.date && u.date) { log.date = u.date; }
    log.slots[u.slot] = u.entry;
    // The bump, if the sets had earned one, is earned again from the sets themselves.
    progressAccessories(u.week, u.day);
    save();
    if (state.ui.tab === 'today' && state.cursor.week === u.week && state.cursor.day === u.day) {
      // Drafts collected from the emptied card must not be put back over the restored sets.
      delete draftStore[logKey(u.week, u.day)]; shownSession = null;
    }
    render();
    toast('Brought back');
  }

  /* ---------------- swapping an exercise on the fly ---------------- */

  // Replace the exercise in one slot, either for this session only or for the
  // rest of the block. Main lifts are not swappable: the wave and the AMRAP
  // that drives the training max belong to the lift, not the slot.
  function applySwap(slotId, scope) {
    var card = document.querySelector('.card.slot[data-slot="' + slotId + '"]');
    var sel = card && card.querySelector('.swap-select');
    if (!sel) { return; }
    var name = sel.value;
    var week = state.cursor.week, day = state.cursor.day;
    var dayName = state.programme.days[day].name;
    var cur = E.prescribeDay(programme(), week, day, ctx()).filter(function (p) { return p.id === slotId; })[0];
    if (!cur || cur.slot.load.kind === 'wave') { return; }
    var oldMovement = cur.movement;
    var foundExisting = false;

    if (name === '__add__') {
      var grp = (movementInfo(oldMovement) || {}).group || P0.groups[0];
      name = canonicalName(card.querySelector('.swap-name').value);
      var eqSel = card.querySelector('.swap-equip').value;
      if (!name) { toast('Type a name for the new exercise'); return; }
      if (movementInfo(name)) { foundExisting = true; }
      else {
        // Every exercise carries an equipment type, so it cannot be created without one.
        if (!eqSel) { toast('Pick its equipment — it sets how the weight steps up'); return; }
        state.customMovements.push({ name: name, group: grp, kit: '', equip: eqSel, note: '' });
      }
    }
    if (name === oldMovement) { swapOpen = null; skipOpen = null; render(); return; }

    // Anything already typed for the old exercise is kept, under its own name.
    readSession();
    var log = state.logs[logKey(week, day)];
    var entry = log && log.slots[slotId];
    if (entry && (entry.sets || []).some(function (x) { return x && x.reps; })) {
      var n = 1;
      while (log.slots[slotId + '~' + n]) { n++; }
      log.slots[slotId + '~' + n] = entry;
      delete log.slots[slotId];
    }

    // The new exercise is a different load, so the old prescription (a fixed
    // 60 kg, or a percentage of a max that has nothing to do with it) is
    // dropped. Its own history supplies the weight from here.
    // A note belongs to the exercise it was written for ("reps are per leg"), so it goes too.
    var patch = { movement: name, load: FIXED_WEIGHTS ? { kind: 'weight', kg: null } : { kind: 'open' }, note: '' };
    // The exercise coming in brings its own rep scheme (exerciseScheme): a hammer curl swapped into
    // a lateral raise's slot used to keep the raise's 15-20.
    applyScheme(patch, exerciseScheme(name));
    var changed = 0;
    for (var w = week; w <= P0.weeks; w++) {
      if (scope === 'today' && w !== week) { break; }
      // Weeks where the session length leaves the exercise out are included, or it would come back
      // there when the length changes, and be lost at the start of the next block.
      var sl = E.slotsFor(programme(), w, day, { all: true }).filter(function (x) { return x.id === slotId; })[0];
      // "From now on" replaces this exercise, not whatever a later week has
      // deliberately put in the slot.
      if (sl && sl.movement === oldMovement) { setOverride(w, dayName, slotId, JSON.parse(JSON.stringify(patch))); changed++; }
    }
    swapOpen = null; skipOpen = null;
    save(); render();
    toast((foundExisting ? 'Already in the library as ' + name + ' · ' : '') +
      oldMovement + ' → ' + name + (scope === 'today' ? ' for today' : ' for ' + changed + ' week' + (changed === 1 ? '' : 's')));
  }

  // What the session length leaves out of this week's day, and its time.
  function blockFitHtml(pr, week, day) {
    var all = E.slotsFor(pr, week, day, { all: true });
    var gone = all.filter(function (s) { return s.off; }).map(function (s) { return s.movement; });
    var mins = state.settings.minutes || 0;
    return '<p class="hint block-fit">About ' + sessionMinutes(week, day, pr) + ' min' + (mins > 0 ? ', planned for ' + mins : '') + '.' +
      (gone.length ? ' Left out this week to fit the time: ' + esc(gone.join(', ')) + '. Change the session length in Setup.' : '') + '</p>';
  }

  // only: one card (a change to it saves itself); without it, every card of the day.
  function readSlotEdits(only) {
    var week = state.ui.blockWeek, day = state.ui.blockDay;
    var dayName = state.programme.days[day].name;
    (only ? [only] : [].slice.call(document.querySelectorAll('.card.slotedit'))).forEach(function (card) {
      var id = card.dataset.slot;
      var patch = {};
      var mv = card.querySelector('.s-move');
      if (mv && mv.value !== '__add__') { patch.movement = mv.value; }
      // Equipment belongs to the movement, not the week — record it against the
      // movement the select was rendered for, not whatever it has since become.
      var eqSel = card.querySelector('.s-equip');
      if (eqSel) {
        var forMovement = eqSel.dataset.movement;
        var base = (P0.movements.concat(state.customMovements || []))
          .filter(function (m) { return m.name === forMovement; })[0];
        if (base && eqSel.value === base.equip) { delete state.equipOverrides[forMovement]; }
        else if (base) { state.equipOverrides[forMovement] = eqSel.value; }
      }
      var kindSel = card.querySelector('.s-loadkind');
      if (kindSel) {
        var kind = kindSel.value;
        var load = { kind: kind };
        if (kind === 'pctTM') {
          load.lift = card.querySelector('.s-loadlift') ? card.querySelector('.s-loadlift').value : patch.movement;
          var pv = num(card.querySelector('.s-pct') ? card.querySelector('.s-pct').value : null);
          load.pct = pv === null ? 0.6 : pv / 100;
        } else if (kind === 'weight') {
          load.kg = num(card.querySelector('.s-kg') ? card.querySelector('.s-kg').value : null);
        } else if (kind === 'bodyweight') {
          load.added = num(card.querySelector('.s-added') ? card.querySelector('.s-added').value : 0) || 0;
        }
        patch.load = load;
        var sv = num(card.querySelector('.s-sets').value); if (sv) { patch.sets = sv; }
        var rv = num(card.querySelector('.s-reps').value); if (rv) { patch.reps = rv; }
        // A blank or non-rising top is stored as null, not left out, so this
        // week really is fixed reps rather than inheriting the template's range.
        var tv = num(card.querySelector('.s-reps-top').value);
        patch.repsTop = tv !== null && tv > (rv || 0) ? tv : null;
        var rir = num(card.querySelector('.s-rir').value); if (rir !== null) { patch.rir = rir; }
      }
      // A different exercise picked here brings its own scheme; the boxes still show the old one's.
      if (mv && patch.movement && mv.dataset.was && nameKey(patch.movement) !== nameKey(mv.dataset.was)) {
        applyScheme(patch, exerciseScheme(patch.movement));
      }
      // A set count that is just the plan's (the session length may have trimmed it) is not an
      // edit: stored, it would pin the trim even after the length changes.
      var planSl = E.slotsFor({ days: state.programme.days, cuts: state.programme.cuts || {}, weekOverrides: {} }, week, day, { all: true })
        .filter(function (x) { return x.id === id; })[0];
      if (planSl && patch.sets === planSl.sets) {
        delete patch.sets;
        var curOv = (((state.programme.weekOverrides[week] || {})[dayName] || {}).slots || {})[id];
        if (curOv) { delete curOv.sets; }
      }
      setOverride(week, dayName, id, patch);
    });
  }

  function setOverride(week, dayName, slotId, patch) {
    var ov = state.programme.weekOverrides;
    ov[week] = ov[week] || {};
    ov[week][dayName] = ov[week][dayName] || { slots: {} };
    ov[week][dayName].slots = ov[week][dayName].slots || {};
    var cur = ov[week][dayName].slots[slotId] || {};
    Object.keys(patch).forEach(function (k) { cur[k] = patch[k]; });
    ov[week][dayName].slots[slotId] = cur;
  }

  // Autoregulated accessory progression. Every prescribed set has to be done
  // at or above the prescribed weight, with a RIR logged on it. Then:
  //
  //  - A rep range (10-12) is double progression: the weight stays while the
  //    reps climb, and goes up once every set reaches the TOP of the range at
  //    the target RIR or easier. Reaching the top is itself the "easier than
  //    planned" signal, so the RIR only has to hold, not beat the target —
  //    asking for both would make the weight move slower than the reps earn.
  //    After the bump you drop back to the bottom of the range.
  //  - Fixed reps (the %TM supports, or a range cleared in Block) have no rep
  //    headroom to show it, so every set must hit the reps with a RIR strictly
  //    higher than prescribed — genuinely easier, not just "got through it".
  //
  // Fixed-number loads (weight, bodyweight) get a real plan change: the new
  // number is written forward into every remaining week, same mechanism as
  // "Apply to all weeks" in Block, so it shows up there too. Open loads have
  // no plan number to write — the suggested prefill just carries the bump
  // forward from the log (see suggestedKgFor) without touching what you
  // actually logged.
  //
  // Covers every non-main slot. %TM slots (a support lift at 65% of its own
  // max) progress by raising the slot's own percentage, never the training
  // max: Bench's TM has to move only through its Realization AMRAP, and
  // Overhead Press never gets a second AMRAP after week 4, so a support set
  // is the only signal left for it. The main lift is the one exclusion — it
  // follows the wave table and its TM follows the AMRAP, which is the method.
  //
  // The step comes from the movement's equipment, not one global number — a
  // cable stack and a pair of dumbbells do not jump by the same amount.
  // A support set is not a top set: past this share of the max it stops being
  // volume work behind the main lift and starts competing with it.
  var MAX_SUPPORT_PCT = 0.85;

  // Fixed-rep exercises where reps were logged on some set but RIR was left
  // blank. Fixed reps progress on a beaten RIR, so these silently never move.
  // A rep range progresses on reps alone, so its RIR is optional.
  function missingRir(week, day) {
    var log = state.logs[logKey(week, day)];
    if (!log) { return []; }
    var out = [];
    E.prescribeDay(programme(), week, day, ctx()).forEach(function (p) {
      if (p.slot.load.kind === 'wave' || p.repsTop) { return; }
      var entry = log.slots[p.id];
      if (!entry || !entry.sets || entry.skipped) { return; }
      var gap = entry.sets.some(function (x) { return x && x.reps && (x.rir === null || x.rir === undefined); });
      if (gap) { out.push(p.movement); }
    });
    return out;
  }

  function saveMessage(bumped, noRir, fallback) {
    var parts = [];
    if (bumped.length) { parts.push('Progressed: ' + bumped.join(', ')); }
    if (noRir.length) { parts.push('No RIR on ' + noRir.join(', ') + ' — can\'t progress'); }
    return parts.length ? parts.join(' · ') : fallback;
  }

  // The plan number a fixed load carries, and the load that puts it back.
  function loadValue(load) {
    if (!load) { return null; }
    if (load.kind === 'weight') { return load.kg; }
    if (load.kind === 'bodyweight') { return load.added || 0; }
    if (load.kind === 'pctTM') { return load.pct; }
    return null;
  }
  function loadWith(kind, lift, value) {
    if (kind === 'weight') { return { kind: 'weight', kg: value }; }
    if (kind === 'bodyweight') { return { kind: 'bodyweight', added: value }; }
    return { kind: 'pctTM', lift: lift, pct: value };
  }

  // Write a bump forward into every remaining week that still holds this
  // movement — a week reassigned to another exercise keeps its own number.
  // A percentage only replaces a percentage; a weight also fills in weeks
  // left at "your call", but never overwrites a percentage of a max.
  // A week already holding more keeps it: that number came from a later session, or was typed in
  // Block, and saving an old session must not take it back. onlyBlank fills weeks with no number yet.
  function writeForward(week, day, p, kind, value, onlyBlank) {
    var dayName = state.programme.days[day].name;
    for (var w = week + 1; w <= P0.weeks; w++) {
      var fs = E.slotsFor(programme(), w, day, { all: true }).filter(function (x) { return x.id === p.id; })[0];
      if (!fs || nameKey(fs.movement) !== nameKey(p.movement) || !fs.load) { continue; }
      var has = fs.load.kind === kind ? loadValue(fs.load) : null;
      if (has !== null && has !== undefined && (onlyBlank || has > value)) { continue; }
      if (kind === 'pctTM' ? fs.load.kind === 'pctTM' : (fs.load.kind !== 'pctTM' && fs.load.kind !== 'wave')) {
        setOverride(w, dayName, p.id, { load: loadWith(kind, p.slot.load.lift || p.movement, value) });
      }
    }
  }

  // A session re-saved after a correction no longer qualifies: take back the
  // bump it wrote. Only weeks still holding the bumped number are reset, so a
  // later session's own bump, or a number typed in Block since, survives.
  function undoBump(week, day, p, entry) {
    var b = entry.bump;
    delete entry.bump; delete entry.suggestBump;
    if (!b || b.kind === 'open') { return; }
    var dayName = state.programme.days[day].name;
    for (var w = week + 1; w <= P0.weeks; w++) {
      var fs = E.slotsFor(programme(), w, day, { all: true }).filter(function (x) { return x.id === p.id; })[0];
      if (fs && nameKey(fs.movement) === nameKey(p.movement) && fs.load && fs.load.kind === b.kind && loadValue(fs.load) === b.to) {
        setOverride(w, dayName, p.id, { load: loadWith(b.kind, b.lift, b.from) });
      }
    }
  }

  // Writes an earned increase forward, once. Re-saving the same session finds it already written and
  // touches nothing; a corrected one takes its old number back first.
  function rewriteBump(week, day, p, entry, kind, value) {
    var b = entry.bump;
    if (b && b.kind === kind && b.to === value) { return; }
    if (b) { undoBump(week, day, p, entry); }
    writeForward(week, day, p, kind, value);
  }

  // Whether a logged slot earned its bump. Every prescribed set must be done
  // at or above the target weight. A rep range then asks only that every set
  // reached the top — no RIR: the rep count is measured, a RIR is a guess, and
  // reaching the top of the range is the proof the weight got easier. Fixed
  // reps have no headroom to show that, so they still need every set at the
  // target reps with a RIR strictly higher than prescribed.
  function earnedBump(p, entry, week, day) {
    if (!entry || entry.skipped || !entry.sets || entry.sets.length < p.sets.length) { return false; }
    return p.sets.every(function (s, i) {
      var lg = entry.sets[i];
      if (!lg || lg.reps === null || lg.reps === undefined || lg.reps < (s.top || s.reps)) { return false; }
      if (lg.kg === null || lg.kg === undefined) { return false; }
      var target = s.kg === null || s.kg === undefined ? suggestedKgFor(p.movement, week, day, i) : s.kg;
      // First time on an exercise with no plan number: what you lifted is the baseline.
      if (target !== null && target !== undefined && lg.kg < target) { return false; }
      if (s.top) { return true; }
      if (lg.rir === null || lg.rir === undefined || p.rir === undefined) { return false; }
      return lg.rir > p.rir;
    });
  }

  function reset0(p) { return p.repsTop ? ', back to ' + p.sets[0].reps + ' reps' : ''; }

  // The weight every prescribed set was done at: the lowest of them, and only when every set
  // is logged with reps and a weight (and the exercise was not skipped). Mixed weights are
  // normal when you go up part-way through; the weight all of them reached is the one to build on.
  function achievedKg(p, entry) {
    if (!entry || entry.skipped || !entry.sets || entry.sets.length < p.sets.length) { return null; }
    var low = null;
    for (var i = 0; i < p.sets.length; i++) {
      var lg = entry.sets[i];
      if (!lg || !lg.reps || lg.kg === null || lg.kg === undefined) { return null; }
      if (low === null || lg.kg < low) { low = lg.kg; }
    }
    return low;
  }

  function progressAccessories(week, day) {
    var log = state.logs[logKey(week, day)];
    if (!log) { return []; }
    // A deload is meant to leave you fresh — light sets reach the top of any
    // range easily, and each bump writes forward into every remaining week.
    if (E.phaseFor(week) === 'Deload') { return []; }
    var prescribed = E.prescribeDay(programme(), week, day, ctx());
    var bumped = [];

    prescribed.forEach(function (p) {
      if (p.slot.kind !== 'accessory' && p.slot.kind !== 'support') { return; }
      var kind = p.slot.load.kind;
      if (kind !== 'weight' && kind !== 'bodyweight' && kind !== 'open' && kind !== 'pctTM') { return; }
      // A support lift eases to 60% in Realization by design, so the load that
      // was lifted is not the slot's own percentage and cannot earn a bump.
      if (kind === 'pctTM' && E.phaseFor(week) === 'Realization') { return; }
      var blankFixed = kind === 'weight' && (p.slot.load.kg === null || p.slot.load.kg === undefined);
      var entry = log.slots[p.id];
      if (!entry) { return; }
      var inc = incrementFor(p.movement);
      // v3: a fixed weight with no number yet takes what was lifted, once every set
      // is done (or one step more if the sets reached the top of the range), and
      // writes it into the weeks to come, so the exercise is a plain fixed weight
      // from then on. It is reversible like any bump: undoBump puts the blank back.
      if (blankFixed && FIXED_WEIGHTS) {
        var lifted = achievedKg(p, entry), whole = lifted !== null;
        var gets = whole ? (inc !== null && earnedBump(p, entry, week, day) ? Math.round((lifted + inc) * 100) / 100 : lifted) : null;
        var had = entry.bump && entry.bump.kind === 'weight' && entry.bump.from === null ? entry.bump.to : null;
        if (had !== null && had !== gets) { undoBump(week, day, p, entry); }
        if (gets !== null && had !== gets) {
          var rose = gets > lifted;
          writeForward(week, day, p, 'weight', gets, true);
          entry.bump = { kind: 'weight', from: null, to: gets, inc: rose ? inc : 0, baseline: !rose };
          if (rose) { bumped.push(p.movement + ' → ' + fmt(gets) + U() + reset0(p)); }
        }
        return;
      }
      // A fixed weight left blank has no plan number to raise — carry the
      // bump on the log like an open load instead.
      if (blankFixed) { kind = 'open'; }
      if (inc === null || !earnedBump(p, entry, week, day)) {
        if (entry.bump || entry.suggestBump !== undefined) { undoBump(week, day, p, entry); }
        return;
      }
      var reset = p.repsTop ? ', back to ' + p.sets[0].reps + ' reps' : '';

      if (kind === 'pctTM') {
        var basis = E.tracked(p.slot.load.lift || p.movement, state.lifts);
        if (!basis || !basis.tm) { return; }
        // One loadable step above what was prescribed, expressed back as a
        // percentage. The step is never smaller than the rounding, or the bump
        // would round away and the slot would sit still.
        var cur = p.sets[p.sets.length - 1].kg;
        var rounding = state.settings.rounding;
        var stepKg = Math.max(inc, rounding);
        var nextKg = E.mround(cur + stepKg, rounding);
        if (nextKg <= cur) { nextKg = cur + rounding; }
        var nextPct = Math.round(nextKg / basis.tm * 10000) / 10000;
        if (nextPct > MAX_SUPPORT_PCT) { return; }
        rewriteBump(week, day, p, entry, 'pctTM', nextPct);
        entry.bump = { kind: 'pctTM', lift: p.slot.load.lift || p.movement, from: p.slot.load.pct, to: nextPct, inc: nextKg - cur };
        bumped.push(p.movement + ' → ' + fmt(nextKg) + U() + ' (' + fmt(nextPct * 100) + '% TM)' + reset);
      } else if (kind === 'weight' || kind === 'bodyweight') {
        var plan = loadValue(p.slot.load), base = plan;
        // If the day's weights are better than the plan's, the increase builds on them. It used
        // to add the step to the plan weight, so doing 50 against a plan of 42.5 gave 45 next time.
        var did = achievedKg(p, entry);
        if (did !== null) {
          // A belt's number is what hangs from it: the box holds bodyweight plus that.
          var didVal = kind === 'weight' ? did : Math.round((did - (state.settings.bodyweight || 0)) * 100) / 100;
          if (didVal > base) { base = didVal; }
        }
        var next = Math.round((base + inc) * 100) / 100;
        rewriteBump(week, day, p, entry, kind, next);
        entry.bump = { kind: kind, from: plan, to: next, inc: inc };
        bumped.push(p.movement + ' → ' + fmt(next) + (kind === 'weight' ? U() : ' added') + reset);
      } else {
        entry.suggestBump = inc;
        entry.bump = { kind: 'open', inc: inc };
        bumped.push(p.movement + ' → +' + fmt(inc) + U() + ' next time' + reset);
      }
    });

    return bumped;
  }

  /* ---------------- actions ---------------- */

  function advance() {
    var days = state.programme.days.length;
    if (state.cursor.day < days - 1) { state.cursor.day++; }
    else if (state.cursor.week < P0.weeks) { state.cursor.week++; state.cursor.day = 0; }
  }
  function retreat() {
    var days = state.programme.days.length;
    if (state.cursor.day > 0) { state.cursor.day--; }
    else if (state.cursor.week > 1) { state.cursor.week--; state.cursor.day = days - 1; }
  }

  function download(blob, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    // Not at once: Safari may still be opening it.
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 60000);
  }

  function exportCSV() {
    var rows = [['Cycle', 'Week', 'Day', 'Movement', 'Set', U(), 'Reps', 'Note']];
    var cycles = (state.archive || []).map(function (a) { return { n: a.cycle, logs: a.logs || {}, prog: a.programme || state.programme }; })
      .concat([{ n: state.cycle || 1, logs: state.logs, prog: state.programme }]);
    cycles.forEach(function (c) {
      Object.keys(c.logs).sort(function (a, b) {
        return Number(a.split('|')[0]) - Number(b.split('|')[0]) || Number(a.split('|')[1]) - Number(b.split('|')[1]);
      }).forEach(function (k) {
        var parts = k.split('|'), l = c.logs[k];
        var dayName = (c.prog.days[Number(parts[1])] || { name: 'Day ' + (Number(parts[1]) + 1) }).name;
        Object.keys(l.slots || {}).forEach(function (id) {
          var s = l.slots[id];
          (s.sets || []).forEach(function (x, i) {
            if (!x || x.reps === null || x.reps === undefined) { return; }
            rows.push([c.n, parts[0], dayName, s.movement, i + 1, x.kg, x.reps, '']);
          });
          if (s.skipped) {
            rows.push([c.n, parts[0], dayName, s.movement, 'skipped', '', '',
              s.skipped.reason + (s.skipped.note ? ': ' + s.skipped.note : '')]);
          }
        });
      });
    });
    var csv = rows.map(function (r) {
      return r.map(function (c) {
        var v = c === null || c === undefined ? '' : String(c);
        return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
      }).join(',');
    }).join('\n');
    download(new Blob([csv], { type: 'text/csv' }), (CFG.file ? CFG.file + '-log' : 'validus-log') + '.csv');
  }

  // A box typed in and not yet saved. iOS does not always take the focus out of a box when a button
  // is tapped, so its change can come late or never: the tap saves it first.
  var typedBox = null;
  function flushTyped() {
    var t = typedBox;
    typedBox = null;
    if (!t || !t.isConnected) { return; }
    if (t.closest('.slotedit')) { saveSlotCard(t.closest('.slotedit')); } else { saveSetup(t); }
  }
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.tagName === 'INPUT' && t.type !== 'checkbox' && t.closest('.slotedit, .settings-card')) { typedBox = t; }
  });
  document.addEventListener('change', function (e) { if (e.target === typedBox) { typedBox = null; } else { flushTyped(); } }, true);
  document.addEventListener('visibilitychange', function () { if (document.hidden) { flushTyped(); } });

  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-action]') : null;
    if (!btn) { return; }
    flushTyped();
    var a = btn.dataset.action;
    if (a === 'cell' || a === 'step' || a === 'kg-add' || a === 'log-set' || a === 'clear-set') { setAction(btn, a); return; }
    if (a === 'prog-view') { state.ui.progView = btn.dataset.view; save(); render(); return; }
    if (a === 'setup-view') { state.ui.setupView = btn.dataset.view; save(); render(); window.scrollTo(0, 0); return; }
    if (a === 'open-guide') {
      if (state.ui.tab === 'today') { readSession(); }
      swapOpen = null; skipOpen = null; moveOpen = null;
      state.ui.tab = 'setup'; state.ui.setupView = 'guide'; save(); render(); window.scrollTo(0, 0); return;
    }
    if (a === 'chart-metric') { state.ui.chartMetric = btn.dataset.metric; save(); render(); return; }
    if (a === 'prog-lift') { state.ui.progLift = btn.dataset.lift; state.ui.progReps = null; save(); render(); return; }
    if (a === 'prog-step') {
      var pnames = E.progressingLifts(programme()).filter(function (n) { return E.tracked(n, state.lifts) && nextRealizationFor(n); });
      var psel = pnames.indexOf(state.ui.progLift) !== -1 ? state.ui.progLift : pnames[0];
      var pnx = psel ? nextRealizationFor(psel) : null;
      var pbase = state.ui.progReps === undefined || state.ui.progReps === null ? (pnx ? pnx.std : 0) : state.ui.progReps;
      state.ui.progReps = Math.max(0, pbase + Number(btn.dataset.d)); render(); return;
    }
    if (a === 'tab') {
      if (state.ui.tab === 'today') { readSession(); }
      swapOpen = null; skipOpen = null; moveOpen = null;
      // A different tab opens at its top (it used to keep the last tab's scroll, so a long Library
      // left Setup open at its bottom). Tapping the tab you are on leaves you where you are.
      var newTab = btn.dataset.tab !== state.ui.tab;
      // Block opens on the session you are training, not on the week it was last left at.
      if (newTab && btn.dataset.tab === 'block' && started()) { state.ui.blockWeek = state.cursor.week; state.ui.blockDay = state.cursor.day; }
      state.ui.tab = btn.dataset.tab; save(); render();
      if (newTab) { window.scrollTo(0, 0); }
    } else if (a === 'ready' || a === 'ready-open' || a === 'ready-skip' || a === 'ready-edit' || a === 'ready-done') {
      readinessAction(btn, a);
    } else if (a === 'lib-toggle') {
      var item = btn.closest('.lib-item'), lk = nameKey(item.dataset.movement);
      libOpen[lk] = !libOpen[lk];
      item.querySelector('.lib-body').hidden = !libOpen[lk];
      btn.setAttribute('aria-expanded', String(libOpen[lk]));
    } else if (a === 'clear-exercise') {
      clearExercise(btn.dataset.slot);
    } else if (a === 'clear-undo') {
      undoClearExercise();
    } else if (a === 'swap-open') {
      readSession(); save();
      skipOpen = null; swapOpen = btn.dataset.slot; render();
    } else if (a === 'skip-open') {
      readSession(); save();
      swapOpen = null; skipOpen = btn.dataset.slot; render();
    } else if (a === 'move-slot') {
      readSession();
      swapOpen = null; skipOpen = null; moveOpen = btn.dataset.slot;
      moveSlot(state.cursor.day, btn.dataset.slot, Number(btn.dataset.dir), state.cursor.week);
      save(); render();
    } else if (a === 'block-toggle') {
      var bcard = btn.closest('.slotedit'), bkey = state.ui.blockDay + '|' + btn.dataset.slot;
      blockOpen[bkey] = !blockOpen[bkey];
      bcard.querySelector('.slot-body').hidden = !blockOpen[bkey];
      btn.setAttribute('aria-expanded', String(!!blockOpen[bkey]));
      syncBlockAll();
    } else if (a === 'block-all') {
      var openAll = btn.dataset.mode === 'expand';
      document.querySelectorAll('.card.slotedit').forEach(function (c) {
        blockOpen[state.ui.blockDay + '|' + c.dataset.slot] = openAll;
        c.querySelector('.slot-body').hidden = !openAll;
        c.querySelector('.sum-main').setAttribute('aria-expanded', String(openAll));
      });
      syncBlockAll();
    } else if (a === 'block-move') {
      moveSlot(state.ui.blockDay, btn.dataset.slot, Number(btn.dataset.dir), state.ui.blockWeek);
      save(); render();
    } else if (a === 'test-week') {
      state.testWeek = { day: 0 }; state.ui.tab = 'today'; save(); render();
    } else if (a === 'tw-next' || a === 'tw-prev') {
      state.testWeek.day = Math.max(0, (state.testWeek.day || 0) + (a === 'tw-next' ? 1 : -1)); save(); render();
    } else if (a === 'tw-done') {
      if (started()) { state.ui.tab = 'setup'; } else { state.testWeek.aside = true; state.ui.wizStep = 3; }
      save(); render(); window.scrollTo(0, 0);
      toast('Test logged — check the starting maxes, then start ' + (started() ? 'cycle ' + ((state.cycle || 1) + 1) : 'your block'));
    } else if (a === 'tw-back') {
      delete state.testWeek.aside;
      state.ui.tab = 'today'; save(); render();
    } else if (a === 'tw-cancel') {
      state.testWeek = null;
      Object.keys(state.cycleResults || {}).forEach(function (k) { if (state.cycleResults[k].source === 'test week') { delete state.cycleResults[k]; } });
      save(); render();
    } else if (a === 'upload-results') {
      document.getElementById('results-file').click();
    } else if (a === 'plan-days') {
      pickPlan(Number(btn.dataset.v), pickedPlan().minutes);
    } else if (a === 'plan-min') {
      pickPlan(pickedPlan().days, Number(btn.dataset.v));
    } else if (a === 'set-length') {
      var nm = Number(btn.dataset.v);
      if (nm === (state.settings.minutes || 0)) { return; }
      if (!window.confirm('Fit the plan to ' + (nm > 0 ? nm + ' minutes' : 'no time limit') + ' from the next session? Sessions already logged keep theirs, and the main lifts never change.')) { return; }
      var fr = changeLength(nm); save(); render();
      toast('Session length ' + lengthLabel(nm) + ' from week ' + fr.week + ', ' + programme().days[fr.day].name);
    } else if (a === 'short-open') {
      shortOpen = true; render();
    } else if (a === 'short-cancel') {
      shortOpen = false; render();
    } else if (a === 'short-set') {
      readSession();
      state.short = state.short || {};
      var sc = shortSession(state.cursor.week, state.cursor.day, Number(btn.dataset.v));
      state.short[shortKey(state.cursor.week, state.cursor.day)] = sc;
      shortOpen = false; save(); render();
      toast('Short session · about ' + sessionMinutes(state.cursor.week, state.cursor.day) + ' min');
    } else if (a === 'short-clear') {
      readSession();
      delete state.short[shortKey(state.cursor.week, state.cursor.day)];
      save(); render();
      toast('Back to the full session');
    } else if (a === 'wiz-unit') {
      setStartUnit(btn.dataset.v); save(); render();
    } else if (a === 'wiz-next' || a === 'wiz-back') {
      var bad = a === 'wiz-next' ? wizProblem(wizStep()) : '';
      if (bad) { wizSay(bad); return; }
      state.ui.wizStep = wizStep() + (a === 'wiz-next' ? 1 : -1);
      save(); render(); window.scrollTo(0, 0);
    } else if (a === 'begin-block') {
      var short = wizProblem(3);
      if (short) { wizSay(short); return; }
      var btms = {};
      document.querySelectorAll('.nc-tm').forEach(function (el) { var v = num(el.value); if (v !== null) { btms[el.dataset.lift] = v; } });
      beginBlock(btms); save(); render(); window.scrollTo(0, 0);
      toast('Block started — week 1, Day 1');
    } else if (a === 'start-cycle') {
      var tms = {};
      document.querySelectorAll('.nc-tm').forEach(function (el) { var v = num(el.value); if (v !== null) { tms[el.dataset.lift] = v; } });
      if (!window.confirm('Start cycle ' + ((state.cycle || 1) + 1) + ' at week 1? This cycle\'s log is kept, but you can\'t log into it from here any more.')) { return; }
      startNextCycle(tms); save(); render();
      toast('Cycle ' + state.cycle + ' started — week 1, Day 1');
    } else if (a === 'skip-cancel') {
      skipOpen = null; render();
    } else if (a === 'skip-reason') {
      skipExercise(btn.dataset.slot, btn.dataset.reason);
    } else if (a === 'unskip') {
      var ul = state.logs[logKey(state.cursor.week, state.cursor.day)];
      var ue = ul && ul.slots[btn.dataset.slot];
      if (ue) {
        delete ue.skipped;
        if (!(ue.sets || []).some(function (x) { return x && x.reps; })) { delete ul.slots[btn.dataset.slot]; }
      }
      save(); render();
    } else if (a === 'swap-cancel') {
      swapOpen = null; skipOpen = null; render();
    } else if (a === 'swap-today') {
      applySwap(btn.dataset.slot, 'today');
    } else if (a === 'swap-forward') {
      applySwap(btn.dataset.slot, 'forward');
    } else if (a === 'save-session') {
      readSession(); swapOpen = null; skipOpen = null; moveOpen = null;
      var bumped1 = progressAccessories(state.cursor.week, state.cursor.day);
      var noRir1 = missingRir(state.cursor.week, state.cursor.day);
      save(); render();
      toast(saveMessage(bumped1, noRir1, 'Session saved'), noRir1.length ? 5000 : 0);
    } else if (a === 'finish-session') {
      var typed = document.querySelectorAll('#app .card.slot .setcell.draft').length;
      if (typed && !confirm(typed + (typed === 1 ? ' set is' : ' sets are') + ' typed but not logged, and will not be saved. Finish anyway?')) { return; }
      dropDrafts(state.cursor.week, state.cursor.day);
      readSession(); swapOpen = null; skipOpen = null; moveOpen = null;
      var bumped2 = progressAccessories(state.cursor.week, state.cursor.day);
      var noRir2 = missingRir(state.cursor.week, state.cursor.day);
      var doneWk = state.cursor.week, doneDay = state.cursor.day;
      var hadSets = sessionStats(doneWk, doneDay).sets > 0;
      delete state.restTimer; if (wakeLock) { try { wakeLock.release(); } catch (e) { /* gone */ } wakeLock = null; }
      save(); advance(); save(); render();
      if (hadSets) { showSummary(doneWk, doneDay); }
      toast(saveMessage(bumped2, noRir2, doneWk === P0.weeks && doneDay === state.programme.days.length - 1 ? 'Block finished' : 'Next session'), noRir2.length ? 5000 : 0);
    } else if (a === 'skip-back') {
      readSession(); swapOpen = null; skipOpen = null; moveOpen = null; save(); retreat(); save(); render();
    } else if (a === 'block-day') {
      state.ui.blockDay = Number(btn.dataset.day); save(); render();
    } else if (a === 'push-all') {
      readSlotEdits();
      var week = state.ui.blockWeek, dayName = state.programme.days[state.ui.blockDay].name;
      var src = ((state.programme.weekOverrides[week] || {})[dayName] || {}).slots || {};
      // Sessions already trained keep the plan they were done on, and an exercise trained in this
      // week or later keeps its weights where it has moved on: the number in an old week is behind.
      var bd = state.ui.blockDay, keptKg = false;
      var viewed = {};
      E.slotsFor(programme(), week, bd, { all: true }).forEach(function (x) { viewed[x.id] = x; });
      var trained = function (wk, id) {
        var e = ((state.logs[logKey(wk, bd)] || {}).slots || {})[id];
        return !!(e && viewed[id] && nameKey(e.movement) === nameKey(viewed[id].movement) && (e.sets || []).some(function (x) { return x && x.reps; }));
      };
      Object.keys(src).forEach(function (id) {
        var sl = viewed[id], later = false;
        if (!sl) { return; }
        for (var q = week + 1; q <= P0.weeks; q++) { if (trained(q, id)) { later = true; } }
        // This week's own session has already raised the weeks after it, and the number here is unchanged.
        var ent = ((state.logs[logKey(week, bd)] || {}).slots || {})[id];
        if (trained(week, id) && ent.bump && ent.bump.from === loadValue(sl.load)) { later = true; }
        for (var w = 1; w <= P0.weeks; w++) {
          if (w !== week && state.logs[logKey(w, bd)] && state.logs[logKey(w, bd)].date) { continue; }
          var patch = JSON.parse(JSON.stringify(src[id]));
          // set counts stay per-week so the phase rules keep their shape
          delete patch.sets;
          if (later && w !== week && patch.load) {
            var there = E.slotsFor(programme(), w, bd, { all: true }).filter(function (x) { return x.id === id; })[0];
            if (there && nameKey(there.movement) === nameKey(sl.movement) && there.load && there.load.kind === patch.load.kind && loadValue(there.load) !== loadValue(patch.load)) {
              delete patch.load; keptKg = true;
            }
          }
          setOverride(w, dayName, id, patch);
        }
      });
      save(); render();
      toast('Applied to all ' + P0.weeks + ' weeks (set counts kept)' + (keptKg ? '. Weights you have since moved past are kept.' : ''), keptKg ? 5000 : 0);
    } else if (a === 'jump-here') {
      state.cursor = { week: state.ui.blockWeek, day: state.ui.blockDay };
      state.ui.tab = 'today'; save(); render();
    } else if (a === 'start-week') {
      var startWeek = Number(document.getElementById('start-week').value);
      var startDay = Number(document.getElementById('start-day').value);
      state.cursor = { week: startWeek, day: startDay };
      state.ui.blockWeek = startWeek; state.ui.blockDay = startDay;
      state.ui.tab = 'today'; save(); render();
      toast('Starting at ' + programme().days[startDay].name + ', Week ' + startWeek);
    } else if (a === 'apply-tm') {
      var lname = btn.dataset.lift, tm = Number(btn.dataset.tm);
      if (btn.dataset.k !== undefined) {
        state.trackerBase[btn.dataset.k] = Number(btn.dataset.base);
        // Remember the reps the new TM came from. When they were pre-filled from
        // the Today log rather than typed into the tracker, nothing else stored
        // them, and the Climb had no result to draw for a wave that was applied.
        if (btn.dataset.reps !== undefined && btn.dataset.reps !== '') { state.tracker[btn.dataset.k] = Number(btn.dataset.reps); }
      }
      state.lifts.forEach(function (l) { if (nameKey(l.name) === nameKey(lname)) { l.tm = tm; } });
      save(); render();
      var sumTm = document.querySelector('#sess-summary .sum-tm[data-week]');
      if (sumTm) { sumTm.outerHTML = summaryTmHtml(Number(sumTm.dataset.week), Number(sumTm.dataset.day)); }
      toast(lname + ' TM → ' + fmt(tm));
    } else if (a === 'tm-later') {
      state.tmLater = state.tmLater || {};
      btn.dataset.k.split('~').forEach(function (k) { state.tmLater[k] = true; });
      save(); render(); toast('It stays in Progress, under AMRAP & ledger');
    } else if (a === 'export') {
      backupNow('', function (ok) { render(); toast(ok ? 'Backup saved' : 'No backup was saved'); });
    } else if (a === 'rm-manual-toggle') {
      state.ui.rmManual = !btn.parentNode.open; save();
    } else if (a === 'rm-auto-use') {
      var aname = btn.dataset.lift, ae = lastMaxEffort(aname).effort;
      if (!ae || ae.inStart) { return; }
      if (!startCardShown()) {
        var al = state.lifts.filter(function (l) { return nameKey(l.name) === nameKey(aname); })[0];
        if (!al || !window.confirm('Set the ' + aname + ' training max to ' + fmt(tmFromResult(effortResult(ae))) + ' ' + U() + ' (it is ' + fmt(al.tm) + ' now), from your ' + fmt(ae.kg) + ' × ' + ae.reps + (ae.rir ? ' + ' + ae.rir : '') + '? The waves and supports follow it from your next session.')) { return; }
      }
      var atm = rmApply(aname, ae.kg, ae.eff, effortSource(ae));
      save(); render(); toast(aname + (startCardShown() ? ': start at ' : ' training max → ') + fmt(atm) + ' ' + U());
    } else if (a === 'rm-auto-all') {
      var todo = E.progressingLifts(nextProgramme()).map(function (n) { return { n: n, e: lastMaxEffort(n).effort }; }).filter(function (x) { return x.e && !x.e.inStart; });
      if (!todo.length) { return; }
      if (!startCardShown() && !window.confirm('Set ' + todo.map(function (x) {
        var l = state.lifts.filter(function (q) { return nameKey(q.name) === nameKey(x.n); })[0];
        return x.n + ' ' + fmt(l ? l.tm : 0) + ' → ' + fmt(tmFromResult(effortResult(x.e)));
      }).join(', ') + '? The waves and supports follow them from your next session.')) { return; }
      todo.forEach(function (x) { rmApply(x.n, x.e.kg, x.e.eff, effortSource(x.e)); });
      save(); render(); toast(todo.length + ' training max' + (todo.length === 1 ? '' : 'es') + (startCardShown() ? ' set in ' + startWord() : ' updated'));
    } else if (a === 'rm-mode') {
      state.ui.rmMode = btn.dataset.mode; save(); render();
    } else if (a === 'rm-use') {
      var rrow = btn.closest('.rm-row'), rname = btn.dataset.lift;
      var rkg = num(rrow.querySelector('.rm-kg').value);
      var rrepsEl = rrow.querySelector('.rm-reps');
      var rreps = rrepsEl ? num(rrepsEl.value) : 1;
      var rr = rmCompute(rkg, rreps);
      if (!rr.ok) { toast(rr.msg); return; }
      if (startCardShown()) {
        state.cycleResults = state.cycleResults || {};
        state.cycleResults[rname] = { kg: rkg, reps: rreps, source: rrepsEl ? 'calculator' : 'your 1RM' };
        save(); render(); toast(rname + ': start at ' + fmt(rr.tm) + ' ' + U() + ' (in ' + startWord() + ')');
      } else {
        var rl = state.lifts.filter(function (l) { return nameKey(l.name) === nameKey(rname); })[0];
        if (!rl) { return; }
        if (!window.confirm('Set the ' + rname + ' training max to ' + fmt(rr.tm) + ' ' + U() + ' (it is ' + fmt(rl.tm) + ' now)? The waves and supports follow it from your next session.')) { return; }
        rl.tm = rr.tm; save(); render(); toast(rname + ' training max → ' + fmt(rr.tm) + ' ' + U());
      }
    } else if (a === 'dismiss-backup') {
      state.backupDismissedThrough = unbackedRealization();
      save(); render();
    } else if (a === 'fold-support') {
      foldSupport(btn.dataset);
      save(); render(); toast(btn.dataset.lift + ' TM → ' + fmt(Number(btn.dataset.tm)) + ', support back to ' + fmt(Number(btn.dataset.base) * 100) + '%');
    } else if (a === 'export-csv') {
      exportCSV();
    } else if (a === 'import') {
      document.getElementById('import-file').click();
    } else if (a === 'unread-copy') {
      if (unread !== null) { download(new Blob([unread], { type: 'application/json' }), 'unreadable-data-' + new Date().toISOString().slice(0, 10) + '.json'); }
    } else if (a === 'unread-fresh' || (a === 'reset' && unread !== null)) {
      if (!confirm('Start fresh? This replaces the data that could not be read. Save a copy first if you have not.')) { return; }
      unread = null; draftStore = {}; shownSession = null;
      state = defaultState(); save(); render();
    } else if (a === 'reset') {
      var had = hasData(state);
      if (!confirm('Reset wipes every logged session, finished cycles and your settings on this phone.' +
        (had ? ' A backup file is saved first.' : '') + ' Continue?')) { return; }
      var wipe = function () {
        undoState = { what: 'reset', state: state };
        draftStore = {}; shownSession = null;
        state = defaultState(); save(); render();
        toast('Reset. You can undo it until you close the app.', 5000);
      };
      if (!had) { wipe(); return; }
      backupNow('before-reset', function (ok) {
        if (ok || confirm('No backup was saved. Reset anyway?')) { wipe(); } else { toast('Nothing was reset'); }
      });
    } else if (a === 'undo-replace') {
      if (undoState) { state = undoState.state; undoState = null; draftStore = {}; shownSession = null; save(); render(); toast('Brought back'); }
    } else if (a === 'undo-dismiss') {
      undoState = null; render();
    }
  });

  function trackerInput(el) {
    var k = el.dataset.k, v = num(el.value);
    if (v === null) { delete state.tracker[k]; } else { state.tracker[k] = v; }
    save();
    var parts = k.split('|'), name = parts[1];
    var lift = E.tracked(name, state.lifts);
    var wave = P0.waveSlots[Number(parts[0])];
    var base = state.trackerBase[k] === undefined ? lift.tm : state.trackerBase[k];
    var nt = E.nextTM(base, v, E.standardReps(wave), lift.inc);
    var row = el.closest('tr');
    row.querySelector('.new-tm').innerHTML = '<b>' + (nt === null ? '–' : fmt(nt)) + '</b>';
    row.querySelector('.apply-cell').innerHTML = applyCellHtml(k, nt, base, v);
  }

  // iOS Safari: when the keyboard closes, the page can be left offset, so the fixed tab bar sits
  // part-way up the screen until the next scroll settles it. Once the visible area grows back
  // (the keyboard gone) and no box has the focus, a one-pixel nudge and back makes Safari lay the
  // fixed bars out again. It waits half a second so it does not cut short the smooth scroll to the
  // next exercise, and returns to the same spot, so nothing moves you can see.
  function settleViewport() {
    var a = document.activeElement;
    if (a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName)) { return; }
    var y = window.scrollY;
    window.scrollTo(window.scrollX, y + 1);
    window.scrollTo(window.scrollX, y);
  }
  if (window.visualViewport) {
    var vvHeight = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', function () {
      var h = window.visualViewport.height;
      if (h > vvHeight + 100) { setTimeout(settleViewport, 500); }
      vvHeight = h;
    });
  }

  // Safari on iOS 26 does not always put the visible part of the page back where it was after
  // the keyboard closes (visualViewport.offsetTop stays set), and anything fixed to the bottom of
  // the screen is then drawn partway up: the tab bar floating mid-page. The bars are pinned to
  // what is actually visible instead: --vv-b moves the bottom ones (tab bar, set sheet, undo bars)
  // and --vv-t the rest timer at the top. Both are 0 whenever Safari behaves. The probe measures
  // the box fixed elements are placed against; Google's visual viewport sample uses the same sum.
  var vvProbe = null, vvQueued = false, vvLast = '';
  function pinBars() {
    vvQueued = false;
    var vv = window.visualViewport;
    if (!vv || !document.body) { return; }
    if (!vvProbe) {
      vvProbe = document.createElement('div');
      vvProbe.setAttribute('aria-hidden', 'true');
      vvProbe.style.cssText = 'position:fixed;top:0;bottom:0;left:0;width:1px;visibility:hidden;pointer-events:none';
      document.body.appendChild(vvProbe);
    }
    var layoutH = vvProbe.getBoundingClientRect().height;
    var a = document.activeElement;
    var typing = !!a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !a.readOnly;
    var b = 0, t = 0;
    // Pinch zoom moves the visible part on purpose; leave the bars alone then.
    if (Math.abs((vv.scale || 1) - 1) < 0.01) {
      b = Math.round(layoutH - vv.height - vv.offsetTop);
      t = Math.max(0, Math.round(vv.offsetTop));
      if (Math.abs(b) > layoutH * 0.75) { b = 0; }
    }
    // With the keyboard up the tab bar has nothing to offer and would sit on top of it.
    document.body.classList.toggle('kb-open', typing && vv.height < layoutH - 120);
    var key = b + '|' + t;
    if (key === vvLast) { return; }
    vvLast = key;
    document.documentElement.style.setProperty('--vv-b', b + 'px');
    document.documentElement.style.setProperty('--vv-t', t + 'px');
  }
  function queuePin() {
    if (vvQueued) { return; }
    vvQueued = true;
    (window.requestAnimationFrame || setTimeout)(pinBars);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', queuePin);
    window.visualViewport.addEventListener('scroll', queuePin);
    window.addEventListener('scroll', queuePin, { passive: true });
    document.addEventListener('focusin', queuePin);
    document.addEventListener('focusout', function () { setTimeout(queuePin, 300); });
    queuePin();
  }

  document.addEventListener('input', function (e) {
    if (e.target.classList && e.target.classList.contains('tr-reps')) { trackerInput(e.target); }
    else if (e.target.classList && (e.target.classList.contains('nc-kg') || e.target.classList.contains('nc-reps'))) { ncResultInput(e.target); }
    else if (e.target.classList && (e.target.classList.contains('tw-kg') || e.target.classList.contains('tw-reps'))) { twInput(e.target.closest('.testlift')); }
    else if (e.target.classList && (e.target.classList.contains('rm-kg') || e.target.classList.contains('rm-reps'))) { rmInput(e.target); }
    else if (e.target.id === 'wiz-bw') {
      var wbw = num(e.target.value);
      if (wbw > 0) { state.settings.bodyweight = wbw; state.bwSet = true; } else { delete state.bwSet; }
      wizSay(''); save();
    }
    else if (e.target.classList && e.target.classList.contains('nc-tm') && !started()) {
      var tv = num(e.target.value), tn = e.target.dataset.lift;
      state.startTm = state.startTm || {};
      if (tv > 0) { state.startTm[tn] = { tm: tv, on: resultKey((state.cycleResults || {})[tn]) }; } else { delete state.startTm[tn]; }
      wizSay(''); save();
      var tpp = cycleProposals().filter(function (x) { return nameKey(x.name) === nameKey(tn); })[0];
      e.target.closest('tr').querySelector('.nc-src').textContent = resultSource(tpp);
    }
    else if (e.target.id === 'lib-q') { libQuery = e.target.value; filterLibrary(); }
    else if (e.target.classList && e.target.classList.contains('lib-inc')) { libIncInput(e.target); }
    else if (e.target.closest && e.target.closest('.editor')) {
      // A weight you typed for a set is yours: carrying the previous set's weight
      // forward must not overwrite it.
      if (e.target.classList && e.target.classList.contains('in-kg')) { e.target.dataset.touched = '1'; }
      // Emptying the reps takes a logged set back out, so typing a number in again is a draft.
      if (e.target.classList && e.target.classList.contains('in-reps') && e.target.value === '') { e.target.closest('.editor').dataset.logged = '0'; }
      refreshCell(e.target.closest('.card.slot'), e.target.closest('.editor').dataset.i);
      if (e.target.classList && e.target.classList.contains('in-kg')) { followWeight(e.target.closest('.card.slot'), e.target.closest('.editor').dataset.i); }
    }
  });

  // Patched in place rather than re-rendered: a re-render on every keystroke
  // would take the focus out of the box you are typing in.
  function libIncInput(el) {
    var name = el.dataset.movement;
    var v = num(el.value);
    if (v === null || v <= 0) { delete state.movementIncrements[name]; }
    else { state.movementIncrements[name] = v; }
    save();
    var src = el.parentNode.querySelector('.inc-src');
    if (src) { src.textContent = incSourceLabel(name); }
    paintLibMeta(name);
  }

  // A rep scheme typed in Library. Saved on change, not on each key, and patched in place (a
  // re-render would take the focus out of the box).
  function libRepsChange(row) {
    var name = row.dataset.movement;
    var rirBox = row.querySelector('.lib-rir');
    var lo = num(row.querySelector('.lib-lo').value), hi = num(row.querySelector('.lib-hi').value), rir = rirBox ? num(rirBox.value) : null;
    var before = ownScheme(name) || defaultScheme(name), base = defaultScheme(name);
    var src = row.parentNode.querySelector('.reps-src');
    if (lo === null && hi === null && rir === null) {
      Object.keys(state.movementSchemes).forEach(function (n) { if (nameKey(n) === nameKey(name)) { delete state.movementSchemes[n]; } });
      var back = base ? propagateScheme(name, before, base) : 0;
      save();
      if (src) { src.textContent = !base ? 'no scheme (timed or yours): the slot keeps its numbers' : templateSlotFor(name) ? 'from the plan' : 'from the library'; }
      paintLibMeta(name);
      if (back) { toast(name + ': back to ' + base[0] + '–' + base[1] + ' in ' + back + ' place' + (back === 1 ? '' : 's') + ' in your plan'); }
      return;
    }
    var b = base || [null, null, 1];
    // With no RIR box (v3), the number the exercise already had is kept.
    var had = ownScheme(name) || b;
    lo = lo === null ? b[0] : lo; hi = hi === null ? b[1] : hi; rir = rir === null ? (had[2] === undefined ? 1 : had[2]) : rir;
    if (!(lo >= 1) || !(hi > lo)) { toast('The most reps has to be above the fewest'); return; }
    state.movementSchemes[name] = [lo, hi, rir];
    var n = propagateScheme(name, before, [lo, hi, rir]);
    save();
    if (src) { src.textContent = 'set by you'; }
    paintLibMeta(name);
    toast(name + ': ' + lo + '–' + hi + (NO_RANGE_RIR ? '' : ' at RIR ' + rir) + (n ? ', updated in ' + n + ' place' + (n === 1 ? '' : 's') + ' in your plan' : ''));
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.classList && t.classList.contains('lib-r')) { libRepsChange(t.closest('.lib-reps-row')); return; }
    if (t.classList && t.classList.contains('pin-in')) { setPinnedNote(t.dataset.movement, t.value); return; }
    if (t.closest && t.closest('.editor')) { persistSession(); return; }
    if (t.classList.contains('lib-equip')) {
      var lname = t.dataset.movement;
      var baseM = P0.movements.concat(state.customMovements || []).filter(function (m) { return m.name === lname; })[0];
      if (baseM && t.value === baseM.equip) { delete state.equipOverrides[lname]; }
      else { state.equipOverrides[lname] = t.value; }
      save(); render();
    }
    else if (t.classList.contains('swap-select')) {
      var addBox = t.closest('.swap-panel').querySelector('.swap-add');
      if (addBox) { addBox.hidden = t.value !== '__add__'; }
    }
    else if (t.id === 'chart-ex') { state.ui.chartEx = t.value; state.ui.chartMetric = null; save(); render(); }
    else if (t.id === 'block-week') { state.ui.blockWeek = Number(t.value); save(); render(); }
    else if (t.classList.contains('s-group')) {
      var card = t.closest('.slotedit');
      readSlotEdits(card);
      var first = movementsIn(t.value)[0];
      if (first) {
        setOverride(state.ui.blockWeek, state.programme.days[state.ui.blockDay].name, card.dataset.slot, applyScheme({ movement: first.name }, exerciseScheme(first.name)));
      }
      save(); render();
    }
    else if (t.classList.contains('s-move') && t.value === '__add__') {
      var card2 = t.closest('.slotedit');
      var grp = card2.querySelector('.s-group') ? card2.querySelector('.s-group').value : P0.groups[0];
      var name = canonicalName(window.prompt('Add a movement to ' + pretty(grp)));
      if (name && movementInfo(name)) { toast('Already in the library as ' + name + ' — using that'); }
      // Every exercise needs an equipment type, so ask for one before it exists.
      else if (name) {
        var eqAns = (window.prompt('Equipment for ' + name + ': ' + P0.equipment.join(', '), 'machine') || '').trim().toLowerCase();
        if (P0.equipment.indexOf(eqAns) === -1) { toast('Not added — equipment must be one of: ' + P0.equipment.join(', '), 5000); name = ''; }
        else { state.customMovements.push({ name: name, group: grp, kit: '', equip: eqAns, note: '' }); }
      }
      if (name) {
        setOverride(state.ui.blockWeek, state.programme.days[state.ui.blockDay].name, card2.dataset.slot, { movement: name });
      }
      save(); render();
    }
    else if (t.classList.contains('s-move') || t.classList.contains('s-loadkind') ||
      t.classList.contains('s-loadlift') || t.classList.contains('s-equip')) {
      readSlotEdits(t.closest('.slotedit')); save(); render(); toast('Week ' + state.ui.blockWeek + ' saved');
    }
    else if (t.closest('.slotedit')) { saveSlotCard(t.closest('.slotedit')); }
    else if (t.closest('.settings-card')) { saveSetup(t); }
    else if (t.id === 'results-file') {
      var rf = t.files[0];
      if (rf) {
        var rr = new FileReader();
        rr.onload = function () {
          var found = bestFromCsv(rr.result);
          if (!found) { toast('Not a log this app exported — needs Week, Movement, kg and Reps columns', 5000); return; }
          var names = Object.keys(found).filter(function (n) {
            var cur = state.cycleResults[n];
            if (cur && cur.source === 'test week') { return false; }   // a test beats an old log
            state.cycleResults[n] = { kg: found[n].kg, reps: found[n].reps, source: 'CSV, wk ' + found[n].week };
            return true;
          });
          save(); render();
          toast(names.length ? 'Results filled for ' + names.join(', ') : 'No usable sets (10 reps or fewer) for the main lifts', 5000);
        };
        rr.readAsText(rf);
      }
      t.value = '';
    }
    else if (t.id === 'import-file') {
      var f = t.files[0];
      if (f) {
        var reader = new FileReader();
        reader.onload = function () {
          try {
            var parsed = JSON.parse(reader.result);
            if (!parsed || !parsed.lifts || !parsed.programme) { throw new Error('bad'); }
            // Only this app's own backups: anything else is refused and changes nothing.
            if (parsed.app !== (CFG.app || 'validus')) { toast('That is not a Validus backup, so nothing was changed.', 5000); return; }
            // Checked before anything is replaced, so a bad file leaves the data alone; what was
            // here is kept so the import can be undone.
            var incoming = upgrade(parsed);
            if (hasData(state)) { undoState = { what: 'import', state: state }; }
            draftStore = {}; shownSession = null;
            unread = null; state = incoming; save(); render(); toast('Imported');
          } catch (err) { toast('Import failed'); }
        };
        reader.readAsText(f);
      }
      t.value = '';
    }
  });

  // Once there is something to lose, ask the browser to keep it.
  if (hasData(state)) { askPersist(); }
  render();
})();
