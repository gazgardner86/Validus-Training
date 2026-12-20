# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

**Validus Training** is a single-file, offline web app for running a 16-week strength block: four waves of rising weight and falling reps, each ending with an all-out set that sets the next training max. This is **Validus v1**, a new app that stands on its own. Its code started from an earlier app of the same author's (in the `gazgardner86/Gym-Coach` repository, December 2026), and **every link to it has been cut**: Validus reads no other app's storage or backup files, carries no other app's modes, migrations or old exercise names, and starts every lifter from scratch: maxes from the test week or typed in, accessory weights from the first session. Nothing in Validus needs another app to exist.

The name: Latin *validus*, strong and healthy. On the home screen it is just **Validus** (iOS cuts icon labels at about 12 characters).

The default branch is `main`. The published app is `docs/` on `main`, served by GitHub Pages at `https://gazgardner86.github.io/validus-training/`.

## Commands

```
npm install            # dev dependency: playwright
npm run build          # node build.mjs: app.html (plain) and docs/ (published)
npm run test:engine    # method lock, programme, published build (no browser, fast)
npm run test:e2e       # Playwright browser tests of the built pages
npm test               # everything
```

Run `npm run build` before the e2e tests after any `src/` change: they drive the built HTML. Chromium is pre-installed in the cloud sessions; the launchers fall back to `/opt/pw-browsers/chromium`.

## Layout

- `src/engine.js`: the maths (UMD, no dependencies). Wave tables, phases, the slot model (`{movement, load, sets, reps, rir}` with typed loads: `wave`, `pctTM`, `weight`, `bodyweight`, `open`), warm-ups, phase scaling, progression, volume tallies, plates.
- `src/programme.js`: the block as a template plus rules (three days of slots, `phaseRules`, the exercise library with equipment classes, notes and rep schemes). Global `JG2Programme`.
- `src/app.js`: UI and state. Global names (`JG2`, `JG_CONFIG`) are kept from the trainer.
- `src/template.html`: the shell and base CSS. `src/look.html`: the dark look and one-tap logging, injected into the published page only.
- `src/sw.js`: offline cache (network-first for the page).
- `build.mjs`: inlines everything into `app.html` (plain, no look, no service worker: what `tests/app.e2e.mjs` drives) and `docs/index.html` (published: the look, manifest, icons, service worker). **`app.html` and everything in `docs/` except the icons are build outputs: never edit them, edit `src/` and rebuild.**
- `tests/methodology-lock.test.mjs`, `engine.test.mjs`, `published-build.test.mjs`, `app.e2e.mjs`, `look.e2e.mjs`.

## Rules that must hold

- **The method is locked.** `tests/methodology-lock.test.mjs` asserts the wave order, phase order, every percentage and rep table, AMRAP placement, the 10-rep cap and `newTM = oldTM + (reps − standard) × increment`, with the expected values written out in the test (quoted from the method's published source, which is not kept here), so editing a table fails the test rather than editing the test. Everything else (slots, exercises, storage, UI) may change.
- **No other programme's name or coach, anywhere.** The app describes the method and never names it, and every exercise's form link is a YouTube search (no hand-picked videos, which would read as a partnership). `tests/published-build.test.mjs` fails if the brand, the author's name or that company's site appears in any source, doc, test or the published page; that check spells the words out in pieces so it is the only place they appear. Why: the method itself cannot be protected, but its brand name is a trademark (registered and applied for by its owner), and using it could suggest an endorsement the app does not have. If a credit line is ever wanted, it belongs in the Guide only, with a clear statement that Validus is independent and not endorsed.
- **Storage key `validus-v1`, and it is the only key the app reads or writes.** GitHub Pages serves every project of the account from one origin (`gazgardner86.github.io`), so other apps' data can sit in the same browser storage; Validus never touches it. `tests/published-build.test.mjs` fails if the app reads or writes any other key, names another app's key, page or site, or carries code that reads or upgrades another app's data. **A later Validus version that cannot read this one's data gets its own key** (`validus-v2`) and imports this one's backup files.
- **Nothing personal in the source or the published page** (the repository may be public). The programme ships neutral starting maxes (100 / 70 / 120 / 45, bodyweight 80); the lifter's real numbers come from their own data. `tests/published-build.test.mjs` has a `FORBIDDEN` list checked against every source file and the published page; extend it rather than relying on review. `tests/app.e2e.mjs` serves `app.html` with a test lifter's numbers swapped in (its tests were written against them), so the source stays neutral.
- **The service worker deletes only its own caches** (`validus-` prefix). Cache Storage is per origin, so deleting every other cache would wipe the trainer's offline copy, and vice versa.
- **Nothing may overwrite the running block's stored data.** A change that would need to is a new version with its own key that imports a backup.

## Starting, and backups

A new lifter starts on the set-up screen: starting maxes from the **test week** (a warm-up ramp to a heavy triple on each main lift, 90% of the estimate as the training max), a typed result (kg × reps, 10 or fewer; a single is its own 1RM), the **1RM calculator**'s "I know my 1RM", or the defaults shown. **Start block** begins week 1. Accessory weights start blank and the first full session writes what was lifted into the weeks ahead. Week 16 offers **Start cycle N**: the finished block is archived whole as history, and the next is built from the template with weights and swaps carried.

**Backups are Validus's own only.** Export writes `validus-v1-DATE.json` (with `app: 'validus'`); Import JSON restores such a file after validating it, offers Undo, and **refuses any file another app wrote** ("That is not a Validus backup, so nothing was changed"). `upgrade()` only fills in defaults for settings added since a backup was saved, and merges exercise names that differ only in case (`mergeDuplicateNames()`); the trainer's old migrations are gone, since no data in an older shape can arrive.

The config the build injects (`CONFIG` in `build.mjs`): `app: 'validus'`, `key: 'validus-v1'`, `title: 'Validus Training'`, `label: 'v1'`, `file: 'validus-v1'`. The feature switches the trainer used (`ONBOARDING`, `PLATES`, `FIXED_WEIGHTS`, `V3_LOGGING`, `NO_RANGE_RIR`, `MAIN_RIR_LOG`) are constants set on in `app.js`; the branches for them off are gone.

## How the app behaves (the parts that are easy to break)

The detailed history of each decision is in Gym-Coach's CLAUDE.md (the v3 sections). The essentials:

- **The block:** Day 1 squat and overhead press (both main lifts, `main` and `main2`), Day 2 bench, Day 3 deadlift, all 16 weeks; four waves (10s, 8s, 5s, 3s) of Accumulation, Intensification, Realization, Deload. Code must not assume one main lift per day or the slot id `main`: use `isWaveSlot()` / `mainSlots()`. Realization keeps every accessory set; only the deload is cut (½).
- **A set is logged only by Log set** (or a one-tap Done / rep button in the look). What is typed first is a draft (`data-logged`, `isLogged()`), kept across re-renders in memory (`draftStore`) but never in the log. Main-lift final sets are AMRAPs in every phase but Deload; how hard to push is the phase's (2-3 in reserve, 1-2, all out).
- **RIR:** asked on a main lift's final set in Accumulation and Intensification only (a record of effort, flagged harder / easier); never in Realization, which is all out by definition. **No RIR is ever added to reps.** Only a true all-out set (a Realization AMRAP, or a set logged with 0 left) counts toward an estimated 1RM or the training max (`allOut()`); others are faint points on the chart.
- **Training max:** moves only through the Realization AMRAP and the ledger's Apply (`nextTM()`), or a hand edit in Setup. The 1RM calculator reads the best all-out set of the last six weeks, 10 reps or fewer, Epley, single = its own 1RM.
- **Accessories:** each exercise carries its own rep scheme (`P0.schemes`, Library can override); double progression on reps (every set at the top of the range raises the weight one step, written into the weeks ahead by `writeForward()`, reversible by `undoBump()`); no RIR on ranged exercises; fixed weights start blank and fill from the first full session. Deload never progresses.
- **Names match ignoring case and spacing** (`nameKey()`): history, Last time, schemes, notes and imported lift names all follow the name; `mergeDuplicateNames()` runs on every load and import.
- **Today:** readiness check (sleep, stress, soreness, motivation, kept in `state.readiness`, apart from the log), rest timer, PR badges, session summary with Copy for coaching, Skip and Swap (not on main lifts), Clear exercise (takes back any bump first, with Undo), pinned notes per exercise, ▲▼ reorder (main lifts stay first).
- **The brand (published page, `src/look.html`):** Grove. Deep moss ground (`#1B211E`, not black), ivory text, stone (`#C8BB9E`) for labels, rules and charts, and volt (`#D7FF3F`) for one job only: the next thing to tap (Done, the active tab, logged sets). VALIDUS in Cinzel 700 beside the tick-V mark; everything else Manrope (800 for numbers and headings, sentence case). A light theme (bone and olive) stays in Setup. Icon artwork: `tools/icon.svg`. The app writes the plain title back into the h1 on every render, so the look puts the wordmark back each time (a `MutationObserver` on the h1).
- **The look (published page):** Next panel with one-tap logging (rep buttons for a range, Done for fixed reps, Enter reps for an AMRAP), Undo, a bottom-sheet editor with its **own number pad** (the iPhone keyboard never opens in it), Clear set at the top left. It reads the app's DOM (`.setcell`, `.editor`, `.in-kg`, `[data-action="log-set"]`, `.ed-plates` innerHTML), so markup changes there need `tests/look.e2e.mjs`.
- **iOS 26 fixed-bar bug:** after the keyboard closes Safari can leave `visualViewport.offsetTop` set, drawing bottom bars mid-screen. `pinBars()` sets `--vv-b` / `--vv-t` from a fixed probe and the bars use them; both are 0 when Safari behaves.
- **Data safety:** backups go to the Share sheet and count only once the file has gone; Reset saves a backup first and can be undone until the app closes; Import validates before replacing anything; `navigator.storage.persist()` is requested.
- **Progress:** Climb (training maxes, wave bars for applied waves only), AMRAP & ledger, exercise charts, the body map of this week's sets, readiness beside the last main set, personal bests.
- **Setup:** settings and a Guide (`guideHtml()`, prose about how the app behaves: change it when a behaviour it describes changes).
- **Section buttons** (`paintSubnav()`, run at the end of every `render()`): Block, Progress, Library and Setup get a sticky row of buttons (`.subnav`) at the top, one per section, read from the page as drawn: every `h2` and `h3` (Setup's settings, Progress's cards, the Library's muscle groups, Block's sets by group), each exercise card of the Block day, the week-and-day picker on Block and the training-max overview on Progress. A tap scrolls there (at once when it is more than three screens away, smoothly otherwise); the button of the section at the top is lit as you scroll (`syncSubnav()`). Targets carry `data-sec` and a `scroll-margin-top` that clears the row (and the rest bar while resting). **The row is the same control as a view switch** (joined segments like Climb | AMRAP & ledger, `.subnav-row`, scrolling sideways when the sections do not fit), and on a tab with a view switch (Progress, Setup) the switch comes first and the row sits under it, so the sections belong to the view shown; the AMRAP & ledger view has its own two (What your AMRAP buys, Training max). Fewer than two sections, no row; Today has none. **Switching to another tab opens it at its top** (it used to keep the previous tab's scroll position).

## Planned next: training days and session length (agreed, not built yet)

Set-up will ask how many days a week (2, 3 or 4) and how long a session can be (45, 60, 75 or 90 minutes). Rules decided with the owner:
- **The main lifts are non-negotiable**: squat, bench press, deadlift and overhead press, each once a week with its own wave and AMRAP. Time only ever changes accessories.
- **More than 3 days: one main lift per day.** **2 days: two main lifts each day** (squat + bench, deadlift + overhead press). 3 days: squat + overhead press, bench, deadlift (the current plan).
- Accessories carry a priority (1 supports the main lifts, 2 general muscle, 3 finishing work). When a day runs long: supersets for non-competing isolation work, then cut priority 3, trim priority 2 to two sets, cut priority 2, trim priority 1, cut priority 1. Planned for the heaviest weeks too (7 main sets in weeks 13-16).
- A combination whose main lifts alone exceed the time is not offered (2 days needs 75+; 3 days at 45 cannot fit Day 1). Changes allowed at set-up and each new cycle.
- The worked examples for every combination are in a Word document reviewed by the owner before the build.

## Deploying

GitHub Pages serves `docs/` from `main`. Build, run the tests, commit `docs/` with the source. The page links its icons with a fingerprint of the file (`?v=…`), because iOS reuses an icon it has fetched for an address; a new icon therefore needs the page rebuilt and published too. Icons must be opaque full squares (iOS paints transparent pixels black); `docs/icon-512.png` is the master and `node tools/make-icons.mjs` makes the 180 and 192 from it.
