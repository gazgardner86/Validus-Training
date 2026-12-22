// End-to-end browser test of the plain build (app.html): the logic of Validus Training, without
// the look layer (tests/look.e2e.mjs covers that). Validus stands alone: it reads and writes one
// storage key and restores only its own backups.
import http from 'http';
import assert from 'assert';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let checks = 0;
function ok(c, m) { assert.ok(c, m); checks++; console.log('  ✓ ' + m); }

// The source ships neutral starting maxes; these tests were written for a test lifter with the
// numbers below, so the page is served with them swapped in (the source stays neutral).
const v3html = (await readFile(path.join(root, 'app.html'), 'utf8'))
  .replace("{ name: 'Squat', tm: 100, inc: 2.5 }", "{ name: 'Squat', tm: 155, inc: 2.5 }")
  .replace("{ name: 'Bench press', tm: 70, inc: 1.25 }", "{ name: 'Bench press', tm: 120, inc: 1.25 }")
  .replace("{ name: 'Deadlift', tm: 120, inc: 2.5 }", "{ name: 'Deadlift', tm: 180, inc: 2.5 }")
  .replace("{ name: 'Overhead press', tm: 45, inc: 1.25 }", "{ name: 'Overhead press', tm: 65, inc: 1.25 }")
  .replace('bodyweight: 80,', 'bodyweight: 83,').replace('maintenance: 2500,', 'maintenance: 2800,').replace('surplus: 300', 'surplus: 350');
if (!v3html.includes("tm: 155, inc")) { throw new Error('the test lifter\'s numbers did not go in'); }
// Both apps on one origin, as on GitHub Pages: that is the situation that makes a shared storage key dangerous.
const server = http.createServer((q, r) => {
  r.writeHead(200, { 'Content-Type': 'text/html' });
  r.end(v3html);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;
const V3 = base + '/';

let browser;
try { browser = await chromium.launch(); }
catch { browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
const newPage = async (ctx) => {
  const pg = await (ctx || await browser.newContext({ acceptDownloads: true })).newPage();
  pg.on('pageerror', e => { throw new Error('Page error: ' + e.message); });
  pg.on('dialog', d => d.accept());
  pg.setDefaultTimeout(8000);
  return pg;
};
// Hidden editor inputs are set directly, firing the events a real edit does.
{
  const probe = await newPage();
  const proto = Object.getPrototypeOf(probe.locator('body'));
  const origFill = proto.fill;
  proto.fill = async function (v, o) {
    if (await this.isVisible()) {
      const r = await origFill.call(this, v, o);
      // as below: filling the reps stands in for pressing Log set
      await this.evaluate((el, val) => { if (el.classList.contains('in-reps') && el.closest('.editor')) { el.closest('.editor').dataset.logged = val === '' ? '0' : '1'; } }, String(v));
      return r;
    }
    return this.evaluate((el, val) => {
      el.value = val;
      // A set is logged by Log set, not by typing: setting reps here stands in for pressing it.
      if (el.classList.contains('in-reps') && el.closest('.editor')) { el.closest('.editor').dataset.logged = val === '' ? '0' : '1'; }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, String(v));
  };
  
  // Block's cards start folded; the tests that edit them open them first, as a person would.
  {
    const pageProto = Object.getPrototypeOf(probe);
    const origClick = pageProto.click;
    pageProto.click = async function (sel, o) {
      // These tests were written for the plan in full (3 days, no time limit), so Start block takes
      // that unless a test chose its own days and length first (page.ownPlan).
      if (typeof sel === 'string' && /begin-block|start-cycle/.test(sel) && !this.ownPlan) { await fullPlan(this); }
      else if (typeof sel === 'string' && /begin-block/.test(sel)) { await toMaxes(this, true); }
      else if (typeof sel === 'string' && /test-week/.test(sel)) { await toMaxes(this); }
      const r = await origClick.call(this, sel, o);
      if (typeof sel === 'string' && /tab-block|block-day/.test(sel)) {
        await this.evaluate(() => { const b = document.querySelector('[data-action="block-all"][data-mode="expand"]'); if (b) { b.click(); } });
      }
      return r;
    };
  }
  
  await probe.close();
}
// The set-up up to its last step, for the tests that are about what comes after it: the test
// lifter's bodyweight, and (fill) a starting max for each lift that has none yet.
const LIFTER = { Squat: '155', 'Bench press': '120', Deadlift: '180', 'Overhead press': '65' };
async function toMaxes(pg, fill, plan) {
  await pg.evaluate(([lifter, fill, plan]) => {
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    const next = () => document.querySelector('[data-action="wiz-next"]');
    const bw = document.getElementById('wiz-bw');
    if (bw) { if (!bw.value) { set(bw, '83'); } next().click(); }
    if (next()) {
      if (plan) { for (const s of ['[data-action="plan-days"][data-v="3"]', '[data-action="plan-min"][data-v="0"]']) { const b = document.querySelector(s); if (b && !b.classList.contains('on')) { b.click(); } } }
      next().click();
    }
    if (fill) { document.querySelectorAll('.nc-row').forEach(r => { const t = r.querySelector('.nc-tm'); if (!t.value) { set(t, lifter[r.dataset.lift]); } }); }
  }, [LIFTER, fill, plan]);
}
async function fullPlan(pg) {
  if (await pg.evaluate(() => { const s = JSON.parse(localStorage.getItem('validus-v1') || 'null'); return !!s && s.started; })) {
    await pg.evaluate(() => {
      const d = document.querySelector('[data-action="plan-days"][data-v="3"]'); if (d && !d.classList.contains('on')) { d.click(); }
      const m = document.querySelector('[data-action="plan-min"][data-v="0"]'); if (m && !m.classList.contains('on')) { m.click(); }
    });
    return;
  }
  // A test that stopped on the last step chose its plan before the lengths were set here.
  await pg.evaluate(() => { while (document.querySelector('[data-action="wiz-back"]') && !document.querySelector('.plan-pick')) { document.querySelector('[data-action="wiz-back"]').click(); } });
  await toMaxes(pg, true, true);
}
const st3 = (pg) => pg.evaluate(() => JSON.parse(localStorage.getItem('validus-v1')));
const tmOf = (pg, lift) => pg.locator('.nc-row[data-lift="' + lift + '"] .nc-tm').inputValue();
const srcOf = (pg, lift) => pg.locator('.nc-row[data-lift="' + lift + '"] .nc-src').textContent();
const tapTab = (pg, t) => pg.click('#tab-' + t);
// A file chooser is read asynchronously, so its message arrives a moment later: wait for it.
const toastHas = async (pg, text) => { await pg.waitForSelector('.toast:has-text("' + text + '")', { timeout: 5000 }); return true; };

// ---------------------------------------------------------------- a first start
console.log('A fresh start');
const page = await newPage();
await page.goto(V3);
ok((await page.title()) === 'Validus Training v1', 'the page is titled Validus Training v1');
ok((await page.locator('header .sub').textContent()) === '16-week block · v1', 'and its header says v1');
ok((await page.locator('.sess-title').textContent()) === 'Set up your block', 'it opens on a set-up screen, not on a session');
ok((await page.locator('.sess-kicker').textContent()) === 'Step 1 of 3' && (await page.locator('.wiz h2').textContent()) === 'About you', 'one step at a time, starting with you');
ok((await page.locator('.card.slot').count()) === 0, 'and no session to log yet');
ok((await page.locator('[data-action="upload-legacy"], [data-action="legacy-browser"]').count()) === 0, 'and nothing to bring in from another app');
ok((await page.locator('#wiz-bw').inputValue()) === '', 'bodyweight is blank, not a made-up 80');
await page.click('[data-action="wiz-next"]');
ok((await page.locator('.wiz-msg').textContent()) === 'Type your bodyweight to go on.', 'and it has to be given');
await page.fill('#wiz-bw', '8');
await page.click('[data-action="wiz-next"]');
ok((await page.locator('.wiz-msg').textContent()).includes('does not look right in kilograms'), 'a slip like 8 kg is caught');
await page.fill('#wiz-bw', '83');
await page.reload();
ok((await page.locator('#wiz-bw').inputValue()) === '83', 'closing the app half way loses nothing');
await page.click('[data-action="wiz-next"]');
ok((await page.locator('.wiz h2').textContent()) === 'Your training week' && (await page.locator('.plan-pick .pp-day').count()) === 3, 'step 2 is the days and time, with the preview');
await page.click('[data-action="wiz-back"]');
ok((await page.locator('#wiz-bw').inputValue()) === '83', 'Back keeps what was typed');
await page.click('[data-action="wiz-next"]');
await page.click('[data-action="wiz-next"]');
ok((await page.locator('.nc-row').evaluateAll(els => els.map(e => e.dataset.lift))).join() === 'Squat,Overhead press,Bench press,Deadlift',
  'step 3 has four main lifts to set — no fifth max for a lift nothing is a percentage of');
ok((await page.locator('.nc-tm').evaluateAll(els => els.map(e => e.value))).join('') === '', 'all blank: the example maxes are never offered as yours');
await page.evaluate(() => document.querySelector('[data-action="begin-block"]').click());
ok((await page.locator('.wiz-msg').textContent()).startsWith('Still needed: squat, overhead press, bench press, deadlift.'), 'and the block does not start without them');
ok(!(await st3(page)).started, 'nothing has started');
await tapTab(page, 'setup');
ok((await page.locator('.newcycle').count()) === 0 && (await page.locator('.pending-card').count()) === 1 && (await page.locator('#start-week').count()) === 0 && (await page.locator('.in-tm').count()) === 0, 'Setup points back to the set-up, with no maxes or jump-to-week before the block has started');
await tapTab(page, 'progress');
ok((await page.locator('main').textContent()).includes('Nothing to show yet'), 'and so does Progress');
await tapTab(page, 'block');
ok((await page.locator('.card.slotedit').count()) === 6, 'Block previews the template: Day 1 has six slots');
ok((await page.locator('main').textContent()).includes('Overhead press') && !(await page.locator('main').textContent()).includes('Hack squat'), 'overhead press in, hack squat out');
await tapTab(page, 'today');

// a typed result sets the start; a single is its own 1RM
const row = (lift) => page.locator('.nc-row[data-lift="' + lift + '"]');
await row('Squat').locator('.nc-kg').fill('140');
await row('Squat').locator('.nc-reps').fill('3');
ok((await tmOf(page, 'Squat')) === '138.5', 'squat 140 × 3 (e1RM 154) → 138.5');
await row('Bench press').locator('.nc-kg').fill('115');
await row('Bench press').locator('.nc-reps').fill('1');
ok((await tmOf(page, 'Bench press')) === '103.5', 'a single of 115 is the 1RM itself → 103.5');
await row('Bench press').locator('.nc-reps').fill('12');
ok((await srcOf(page, 'Bench press')).includes('over 10 reps'), 'over 10 reps is refused as a max');
await row('Bench press').locator('.nc-reps').fill('1');
await page.click('[data-action="begin-block"]');
ok((await page.locator('.sess-kicker').textContent()) === 'Week 1 of 16 · Day 1', 'Start block opens week 1, Day 1 — no cycle prefix on a first block');
ok((await page.locator('.sess-title').textContent()) === 'Squat + Overhead press day', 'a squat and overhead press day');
const cards = await page.locator('.card.slot .slot-name').allTextContents();
ok(cards.join('|') === 'Squat|Overhead press|Romanian deadlift|Seated cable row|Cable lateral raise|Neutral-grip pulldown', 'six slots, no hack squat (' + cards.join(', ') + ')');
ok((await page.locator('.card.slot.main').count()) === 2, 'two main lifts');
ok((await page.locator('.card.slot.main').nth(0).locator('.in-kg').first().inputValue()) === '82.5', 'squat off its new max: 60% of 138.5 → 82.5');
let s3 = await st3(page);
ok(s3.started === true && s3.archive.length === 0 && s3.cycle === 1 && Object.keys(s3.cycleResults).length === 0, 'started, nothing archived, results cleared');
ok((await page.evaluate(() => Object.keys(localStorage).join())) === 'validus-v1', 'Validus writes one storage key, its own');
// the shared progression works on v3's template
const rdl = page.locator('.card.slot', { hasText: 'Romanian deadlift' });
for (let i = 0; i < 3; i++) { await rdl.locator('.in-kg').nth(i).fill('80'); await rdl.locator('.in-reps').nth(i).fill('12'); }   // 3 × 8-12
ok((await rdl.locator('.bump-note').textContent()).includes('next session 82.5'), 'reaching the top of a range on every set moves the weight up for next session (80 → 82.5)');
// Every exercise is a fixed weight: the first full session writes a number into the plan.
ok(!/your call/i.test(await page.locator('#app').textContent()), 'nothing in v3 says "your call"');
s3 = await st3(page);
const slotLoad = (st, w, day, id) => (((st.programme.weekOverrides[w] || {})[day] || { slots: {} }).slots[id] || {}).load;
ok(JSON.stringify(slotLoad(s3, 2, 'Day 1', 'a1')) === '{"kind":"weight","kg":82.5}' && JSON.stringify(slotLoad(s3, 16, 'Day 1', 'a1')) === '{"kind":"weight","kg":82.5}', 'and it is written into the weeks to come as a fixed 82.5');
await rdl.locator('.in-reps').nth(2).fill('10');
s3 = await st3(page);
ok(JSON.stringify(slotLoad(s3, 2, 'Day 1', 'a1')) === '{"kind":"weight","kg":80}', 'a set corrected down takes the bump back: the plan holds the 80 that was lifted');
ok(!(await rdl.locator('.bump-note').textContent()).trim(), 'with no "weight goes up" note');
await rdl.locator('.in-reps').nth(2).fill('12');
s3 = await st3(page);
ok(JSON.stringify(slotLoad(s3, 2, 'Day 1', 'a1')) === '{"kind":"weight","kg":82.5}', 'and corrected back up it is 82.5 again');
// An exercise not taken to the top of its range still gets a fixed number: what was lifted.
const cableRow = page.locator('.card.slot', { hasText: 'Seated cable row' });
for (let i = 0; i < 3; i++) { await cableRow.locator('.in-kg').nth(i).fill('40'); await cableRow.locator('.in-reps').nth(i).fill('13'); }
s3 = await st3(page);
ok(JSON.stringify(slotLoad(s3, 2, 'Day 1', 'a2')) === '{"kind":"weight","kg":40}', 'seated cable row, 3 × 13 at 40 (range 12–15): next week is a fixed 40');
ok(!(await cableRow.locator('.bump-note').textContent()).trim(), 'and says nothing about a bump, because none was earned');
// A swap starts the new exercise on a blank fixed weight, not "your call".
const pull = page.locator('.card.slot', { hasText: 'Neutral-grip pulldown' });
await pull.locator('summary').click();
await pull.locator('[data-action="swap-open"]').click();
await page.locator('.swap-select').selectOption({ index: 0 });
await page.click('[data-action="swap-today"]');
s3 = await st3(page);
ok(JSON.stringify(slotLoad(s3, 1, 'Day 1', 'a5')) === '{"kind":"weight","kg":null}', 'a swapped-in exercise is a blank fixed weight, which fills from its own history');
await page.reload();
ok((await page.locator('.sess-kicker').textContent()) === 'Week 1 of 16 · Day 1', 'and it survives a reload');
// the library
await tapTab(page, 'library');
const lib = await page.locator('main').textContent();
ok(['Nordic curl', 'Front squat', 'Bayesian cable curl', 'Hang power clean', 'Box jump', 'Ski erg'].every(n => lib.includes(n)), 'the updated library is in Library');
ok(!lib.includes('Spanish squat') && !lib.includes('Assisted pull-up'), 'and the two removed exercises are not offered');
const benchRow = page.locator('.lib-item[data-movement="Bench press"]');
ok((await benchRow.locator('a.vidlink').getAttribute('href')) === 'https://www.youtube.com/results?search_query=' + encodeURIComponent('Bench press exercise form'), 'a main lift\'s form link is a YouTube search, like every other exercise');
ok(!lib.includes('Bench Press') && !lib.includes('Overhead Press') && !lib.includes('Incline Bench'), 'no Title Case lift names left in the Library');
ok(lib.toUpperCase().includes('POWER'), 'with a Power group');
await page.close();

// ---------------------------------------------------------------- test week
console.log('A test week to start with');
const tw = await newPage();
await tw.goto(V3);
await toMaxes(tw, true);
await tw.click('[data-action="test-week"]');
ok((await tw.locator('.sess-kicker').textContent()) === 'Test week · Day 1 of 3', 'the test week runs on Today');
ok((await tw.locator('.tags .pill').first().textContent()) === 'Before your block', 'and says it comes before the block');
ok((await tw.locator('.sess-title').textContent()) === 'Squat + Overhead press test', 'Day 1 tests squat and overhead press');
ok((await tw.locator('.card.slot').count()) === 0 && (await tw.locator('.testlift').count()) === 2, 'no accessories, just the two tests');
const twSq = tw.locator('.testlift[data-lift="Squat"]');
ok((await twSq.locator('.slot-meta').textContent()).includes('aim about 157.5 × 3'), 'aims a triple at about 91% of the estimate going in (a 155 max → e1RM 172)');
ok((await twSq.locator('.warm .chip').count()) >= 4, 'with a warm-up ramp to it');
await twSq.locator('.tw-kg').fill('140');
await twSq.locator('.tw-reps').fill('3');
ok((await twSq.locator('.tw-out').textContent()) === 'Estimated 1RM 154 → starting TM 138.5', 'the starting max shows as you type');
await tw.click('[data-action="tw-next"]');
ok((await tw.locator('.sess-title').textContent()) === 'Bench press test', 'Day 2 is bench');
await tw.click('[data-action="tw-next"]');
ok((await tw.locator('.sess-title').textContent()) === 'Deadlift test', 'Day 3 is deadlift');
await tw.click('[data-action="tw-done"]');
ok((await tw.locator('section.card').first().getAttribute('class')).includes('newcycle'), 'Done goes back to the maxes');
ok((await tmOf(tw, 'Squat')) === '138.5' && (await srcOf(tw, 'Squat')).startsWith('test week'), 'squat starts from the test result');
ok((await tmOf(tw, 'Deadlift')) === '180', 'and the untested lifts keep what was typed');
ok(Object.keys((await st3(tw)).logs).length === 0, 'the test week never writes into the log');
await tw.click('[data-action="begin-block"]');
s3 = await st3(tw);
ok(s3.lifts.find(l => l.name === 'Squat').tm === 138.5 && s3.started && s3.testWeek === null, 'the block starts from it, with the test week cleared');
await tw.close();
const twc = await newPage();
await twc.goto(V3);
await twc.click('[data-action="test-week"]');
await twc.click('[data-action="tw-cancel"]');
ok((await twc.locator('.sess-title').textContent()) === 'Set up your block', 'a test week can be cancelled');
await twc.close();

// ---------------------------------------------------------------- results from a CSV
console.log('Results from an uploaded log');
const up = await newPage();
await up.goto(V3);
await toMaxes(up);
const logCsv = ['Week,Day,Movement,Set,kg,Reps',
  '3,Day 1,Squat,5,130,8', '7,Day 3,Deadlift,5,127.5,15', '9,Day 1,Overhead Press,1,50,8', '9,Day 3,Deadlift,6,125,10',
  '10,Day 1,Squat,6,122.5,7', '10,Day 2,Bench Press,6,100,6', '10,Day 2,Hanging knee raise,1,,12', '10,Day 1,Hack squat,skipped,,,Out of time'].join('\n');
await up.locator('#results-file').setInputFiles({ name: 'training-log.csv', mimeType: 'text/csv', buffer: Buffer.from(logCsv) });
await up.waitForSelector('.nc-row[data-lift="Squat"] .nc-src:has-text("CSV")');
ok((await tmOf(up, 'Squat')) === '136' && (await srcOf(up, 'Squat')).startsWith('CSV, wk 10'), 'squat 122.5 × 7 (e1RM 151.1) → 136, from week 10');
ok((await tmOf(up, 'Deadlift')) === '150', 'deadlift 125 × 10 → 150; the 15-rep set is too loose to count');
ok((await tmOf(up, 'Bench press')) === '108' && (await tmOf(up, 'Overhead press')) === '57', 'bench 100 × 6 → 108, press 50 × 8 → 57');
await up.locator('#results-file').setInputFiles({ name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('not,a,log\n1,2,3') });
ok(await toastHas(up, 'Not a log this app exported'), 'a file that is not an exported log is refused with a reason');
ok((await tmOf(up, 'Squat')) === '136', 'and nothing already filled in is lost');
await up.close();

// ---------------------------------------------------------------- only its own backups
console.log('Only its own backups');
{
  const ic = await newPage(await browser.newContext({ acceptDownloads: true }));
  await ic.goto(V3);
  ok((await ic.locator('[data-action="upload-legacy"]').count()) === 0 && (await ic.locator('#legacy-file').count()) === 0, 'the start screen offers no other app\'s backup to read');
  ok(!/v3 backup|v2 backup/.test(await ic.locator('#app').innerText()), 'and names no other app');
  await ic.click('[data-action="begin-block"]');
  await tapTab(ic, 'setup');
  // Another app's backup (same shape, another app's name) is refused through Import JSON.
  const other = JSON.stringify(Object.assign(await st3(ic), { app: 'v3' }));
  await ic.locator('#import-file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(other) });
  ok(await toastHas(ic, 'not a Validus backup'), 'another app\'s backup is refused');
  ok((await st3(ic)).app === 'validus' && (await st3(ic)).started, 'and nothing changes');
  const exp = ic.waitForEvent('download');
  await ic.click('[data-action="export"]');
  const vbackup = await readFile(await (await exp).path(), 'utf8');
  ok(JSON.parse(vbackup).app === 'validus', 'an export says it was written by Validus');
  await ic.locator('#import-file').setInputFiles({ name: 'validus.json', mimeType: 'application/json', buffer: Buffer.from(vbackup) });
  ok(await toastHas(ic, 'Imported'), 'and restores');
  await ic.close();
}

// ---------------------------------------------------------------- logging
console.log('Logging a session');
const lg = await newPage();
await lg.goto(V3);
await lg.click('[data-action="begin-block"]');
const bar = lg.locator('.actionbar');
const cardOf = (name) => lg.locator('.card.slot', { hasText: name });
const cellOf = (card, i) => card.locator('.setcell').nth(i);
const kgOf = (card, i) => card.locator('.in-kg').nth(i).inputValue();
ok(await bar.isVisible(), 'the Back / Save / Finish bar is there when nothing is being entered');
const row3 = cardOf('Seated cable row');
await cellOf(row3, 0).click();
ok(!(await bar.isVisible()), 'it is hidden while a set is being entered, so it cannot be hit in place of Log set');
ok(await row3.locator('.editor:visible [data-action="log-set"]').isVisible(), 'and Log set is not covered by anything');
await cellOf(row3, 0).click();
ok(await bar.isVisible(), 'closing the set brings it back');

// a first-time exercise has no weight prefilled: the first set's weight carries to the next
ok((await kgOf(row3, 0)) === '' && (await kgOf(row3, 1)) === '', 'a first-time exercise starts with empty weight boxes');
await cellOf(row3, 0).click();
await row3.locator('.editor:visible .in-kg').fill('45');
await row3.locator('.editor:visible [data-action="log-set"]').click();
ok((await row3.locator('.editor:visible').getAttribute('data-i')) === '1', 'logging a set opens the next');
ok((await kgOf(row3, 1)) === '45', 'and its weight already says 45 — carried from the set before');
ok(!(await bar.isVisible()), 'the bar stays out of the way while the next set is open');
await row3.locator('.editor:visible [data-action="log-set"]').click();
ok((await kgOf(row3, 2)) === '45', 'logging set 2 as it stands carries 45 on to set 3');
// a weight you changed is carried; one you typed yourself for a later set is not overwritten
await row3.locator('.editor:visible .in-kg').fill('47.5');
await row3.locator('.editor:visible [data-action="log-set"]').click();
ok(await bar.isVisible(), 'with every set logged no editor is open, so the bar is back');
ok((await row3.locator('.setcell.done').count()) === 3, 'all three sets logged');
const row3kgs = await row3.locator('.in-kg').evaluateAll(els => els.map(e => e.value));
ok(row3kgs.join() === '45,45,47.5', 'each set kept its own weight (' + row3kgs.join(', ') + ')');
// a typed weight on a later set survives a carry
const pd = cardOf('Neutral-grip pulldown');
await cellOf(pd, 1).click();
await pd.locator('.editor:visible .in-kg').fill('40');
await cellOf(pd, 0).click();
await pd.locator('.editor:visible .in-kg').fill('55');
await pd.locator('.editor:visible [data-action="log-set"]').click();
ok((await kgOf(pd, 1)) === '40', 'a weight typed for the next set is not overwritten by the carry');
// a weight changed on a set becomes the later sets' weight at once, before anything is logged
const rdlF = cardOf('Romanian deadlift');
await cellOf(rdlF, 0).click();
await rdlF.locator('.editor:visible .in-kg').fill('87.5');
ok((await rdlF.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).join() === '87.5,87.5,87.5', 'changing set 1 to 87.5 sets every set after it to 87.5, with nothing logged');
ok((await rdlF.locator('.setcell.done').count()) === 0, 'and logs none of them');
await rdlF.locator('.editor:visible [data-action="step"]').last().click();
ok((await rdlF.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).join() === '90,90,90', 'the stepper does the same');
await cellOf(rdlF, 2).click();
await rdlF.locator('.editor:visible .in-kg').fill('92.5');
await cellOf(rdlF, 0).click();
await rdlF.locator('.editor:visible .in-kg').fill('85');
ok((await rdlF.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).join() === '85,85,92.5', 'a weight typed by hand on a later set is left alone');
await cellOf(rdlF, 0).click();
await lg.click('#tab-block'); await lg.click('#tab-today');
ok((await cardOf('Romanian deadlift').locator('.in-kg').evaluateAll(els => els.map(e => e.value))).join() === '85,85,92.5', 'the followed weights survive a tab switch');
const sqF = lg.locator('.card.slot[data-slot="main"]');
const sqBefore = await sqF.locator('.in-kg').evaluateAll(els => els.map(e => e.value));
await sqF.locator('.setcell').first().click();
await sqF.locator('.editor:visible .in-kg').fill('100');
ok((await sqF.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).slice(1).join() === sqBefore.slice(1).join(), 'a main lift keeps its ramp: changing one set leaves the others as prescribed');
await sqF.locator('.editor:visible .in-kg').fill(sqBefore[0]);
await sqF.locator('.setcell').first().click();
// the carry survives a reload: an unlogged set starts from the last logged one
await lg.reload();
const row3b = cardOf('Seated cable row');
ok((await row3b.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).join() === '45,45,47.5', 'logged weights survive a reload');
await cardOf('Cable lateral raise').locator('.setcell').first().click();
await cardOf('Cable lateral raise').locator('.editor:visible .in-kg').fill('6.8');
await cardOf('Cable lateral raise').locator('.editor:visible [data-action="log-set"]').click();
await lg.reload();
ok((await kgOf(cardOf('Cable lateral raise'), 1)) === '6.8', 'after a reload the next unlogged set still starts from the last logged weight');
// main-lift ramps are prescribed per set, so nothing is carried there
await lg.click('#tab-setup');
await lg.selectOption('#start-week', '3');
await lg.click('[data-action="start-week"]');
const sq = lg.locator('.card.slot.main').first();
const ramp0 = await sq.locator('.in-kg').evaluateAll(els => els.map(e => e.value));
ok(new Set(ramp0).size > 1, 'a Realization ramp has a different weight on each set (' + ramp0.join(', ') + ')');
await sq.locator('.setcell').first().click();
await sq.locator('.editor:visible .in-kg').fill('77.5');
await sq.locator('.editor:visible [data-action="log-set"]').click();
ok((await sq.locator('.in-kg').evaluateAll(els => els.map(e => e.value))).slice(1).join() === ramp0.slice(1).join(), 'logging a ramp set leaves the other sets\' prescribed weights alone');
await lg.close();

// ---------------------------------------------------------------- plates
console.log('Plates');
const pp = await newPage();
await pp.goto(V3);
await pp.click('[data-action="begin-block"]');
const sqc = pp.locator('.card.slot.main').first();
await sqc.locator('.setcell').first().click();
const platesOf = (card) => card.locator('.editor:visible .ed-plates').textContent();
const setKg = async (card, v) => { await card.locator('.editor:visible .in-kg').fill(String(v)); };
const kg0 = Number(await sqc.locator('.editor:visible .in-kg').inputValue());
ok(/^Per side: |^Bar only|^Less than/.test(await platesOf(sqc)), 'a barbell lift shows its plates as soon as the set opens (' + kg0 + ' kg: ' + (await platesOf(sqc)) + ')');
await setKg(sqc, 100);
ok((await platesOf(sqc)) === 'Per side: 25 + 15', '100 kg: 25 + 15 a side');
const chipsOf = async (card) => card.locator('.editor:visible .ed-plates .plate').evaluateAll(els => els.map(e => e.textContent + ':' + (e.className.match(/pc-\w+/) || ['none'])[0]));
ok((await chipsOf(sqc)).join() === '25:pc-red,15:pc-yellow', 'each plate is a chip in its standard colour: the 25 red, the 15 yellow');
ok((await sqc.locator('.editor:visible .ed-plates').evaluate(el => Number(getComputedStyle(el).fontWeight))) >= 700, 'and the line is bold');
await setKg(sqc, 62.5);
ok((await platesOf(sqc)) === 'Per side: 20 + 1.25', 'it follows what is typed: 62.5 kg is 20 + 1.25');
ok((await chipsOf(sqc)).join() === '20:pc-blue,1.25:pc-chrome', '20 blue, 1.25 silver');
await setKg(sqc, 90);
ok((await chipsOf(sqc)).join() === '25:pc-red,10:pc-green', '25 red, 10 green (90 kg)');
await setKg(sqc, 80);
ok((await chipsOf(sqc)).join() === '25:pc-red,5:pc-white', '25 red, 5 white (80 kg)');
await setKg(sqc, 55);
ok((await chipsOf(sqc)).join() === '15:pc-yellow,2.5:pc-red', '15 yellow, 2.5 red (55 kg)');
await setKg(sqc, 62.5);
await setKg(sqc, 20);
ok((await platesOf(sqc)) === 'Bar only', '20 kg is the bar');
await setKg(sqc, 15);
ok((await platesOf(sqc)) === 'Less than the 20 kg bar', 'less than the bar says so');
await setKg(sqc, 21);
ok((await platesOf(sqc)) === 'Bar only · loads 1 kg light', 'a weight the plates cannot make says how far out it loads (' + (await platesOf(sqc)) + ')');
await setKg(sqc, 103);
ok((await platesOf(sqc)) === 'Per side: 25 + 15 + 1.25 · loads 0.5 kg light', 'also with plates on (103 kg)');
await setKg(sqc, 100);
await sqc.locator('.editor:visible [data-action="step"][data-d="2.5"]').first().click();
ok((await platesOf(sqc)) === 'Per side: 25 + 15 + 1.25', 'the + button updates it too (102.5 kg)');
await sqc.locator('.setcell').first().click();
// Nothing else shows plates.
ok((await pp.locator('.editor[data-plates]').count()) > 0, 'barbell sets carry the flag');
const cable = pp.locator('.card.slot', { hasText: 'Seated cable row' });
await cable.locator('.setcell').first().click();
ok((await cable.locator('.ed-plates').count()) === 0, 'a cable exercise shows no plates');
const sup = pp.locator('.card.slot').filter({ has: pp.locator('.editor[data-plates]') });
const platedNames = await sup.evaluateAll(cs => cs.map(c => c.dataset.movement));
ok(platedNames.every(n => /squat|press|deadlift|row|lunge|thrust|curl|raise|clean|good morning/i.test(n)) && !platedNames.some(n => /cable|machine|DB |dumbbell|smith|trap|EZ/i.test(n)), 'only straight-barbell exercises show it (' + platedNames.join(', ') + ')');
// Setup: the bar and plates are the gym's.
await tapTab(pp, 'setup');
ok((await pp.inputValue('#in-bar')) === '20' && (await pp.inputValue('#in-plates')) === '25, 20, 15, 10, 5, 2.5, 1.25', 'Setup starts with a 20 kg bar and the usual plates');
await pp.fill('#in-plates', 'abc');
await pp.press('#in-plates', 'Tab');
ok(await toastHas(pp, 'Type at least one plate'), 'a plate list with no numbers is refused');
ok((await pp.inputValue('#in-plates')) === '25, 20, 15, 10, 5, 2.5, 1.25', 'and the box goes back to the plates it had');
await pp.fill('#in-bar', '15');
await pp.fill('#in-plates', '1.25, 20, 5, 2.5, 10, 20');
await pp.press('#in-plates', 'Tab');
const sset = await st3(pp);
ok(sset.settings.barWeight === 15 && JSON.stringify(sset.settings.plates) === '[20,10,5,2.5,1.25]', 'a 15 kg bar and plates saved sorted, heaviest first, without repeats');
await tapTab(pp, 'today');
const sqc2 = pp.locator('.card.slot.main').first();
await sqc2.locator('.setcell').first().click();
await sqc2.locator('.editor:visible .in-kg').fill('100');
ok((await sqc2.locator('.editor:visible .ed-plates').textContent()) === 'Per side: 20 + 20 + 2.5', 'and the calculator uses them: 100 kg on a 15 kg bar is 20 + 20 + 2.5');
// a blank fixed weight says what to do, not nothing
const rdlp = pp.locator('.card.slot', { hasText: 'Romanian deadlift' });
ok((await rdlp.locator('.ed-plates').first().textContent()) === 'Set a weight to see the plates.', 'a barbell exercise with no weight yet says to set one');
// EZ bar, and a belt, on Day 3
await tapTab(pp, 'setup');
await pp.selectOption('#start-week', '1'); await pp.selectOption('#start-day', '2'); await pp.click('[data-action="start-week"]');
await tapTab(pp, 'today');
const ezc = pp.locator('.card.slot', { hasText: 'EZ-bar curl' });
await ezc.locator('.setcell').first().click();
ok((await ezc.locator('.editor:visible .ed-plates').textContent()) === 'Set a weight to see the plates.', 'the EZ-bar curl shows the plate line too');
await ezc.locator('.editor:visible .in-kg').fill('29');
ok((await ezc.locator('.editor:visible .ed-plates').textContent()) === 'Per side: 10', 'EZ bar: 29 kg on a 9 kg EZ bar is a 10 a side');
await ezc.locator('.editor:visible .in-kg').fill('8');
ok((await ezc.locator('.editor:visible .ed-plates').textContent()) === 'Less than the 9 kg EZ bar', 'and under the EZ bar says so');
await ezc.locator('.editor:visible .in-kg').fill('9');
ok((await ezc.locator('.editor:visible .ed-plates').textContent()) === 'EZ bar only', 'and the EZ bar alone');
const bwt = (await st3(pp)).settings.bodyweight;
const chin = pp.locator('.card.slot', { hasText: 'Weighted chin-up' });
await chin.locator('.setcell').first().click();
ok((await chin.locator('.editor:visible .ed-plates').textContent()).startsWith('No added weight'), 'a weighted chin-up at bodyweight has nothing on the belt');
await chin.locator('.editor:visible .in-kg').fill(String(bwt + 7.5));
ok((await chin.locator('.editor:visible .ed-plates').textContent()) === 'On the belt: 5 + 2.5', 'with 7.5 added it shows the plates for the belt: 5 + 2.5 (one stack, not a pair)');
await tapTab(pp, 'setup');
await pp.fill('#in-ez', '7.5');
await pp.press('#in-ez', 'Tab');
const ezs = await st3(pp);
ok(ezs.settings.ezBarWeight === 7.5 && ezs.settings.trapBarWeight === undefined, 'the EZ bar weight is a setting, saved when changed (the trap bar, untouched, is not stored)');
await tapTab(pp, 'today');
const ezc2 = pp.locator('.card.slot', { hasText: 'EZ-bar curl' });
await ezc2.locator('.setcell').first().click();
await ezc2.locator('.editor:visible .in-kg').fill('30');
ok((await ezc2.locator('.editor:visible .ed-plates').textContent()) === 'Per side: 10 + 1.25', 'and it is used: 30 kg on a 7.5 kg bar is 10 + 1.25 a side');
ok((await pp.locator('.card.slot', { hasText: 'Leg extension' }).locator('.ed-plates').count()) === 0, 'a machine still shows no plates');
await pp.close();
// pounds: no standard colours, so the plates are bold but plain
const lbp = await newPage();
await lbp.goto(V3);
await lbp.click('[data-action="begin-block"]');
await tapTab(lbp, 'setup');
await lbp.selectOption('#in-unit', 'lb');
await tapTab(lbp, 'today');
const lbs = lbp.locator('.card.slot.main').first();
await lbs.locator('.setcell').first().click();
await lbs.locator('.editor:visible .in-kg').fill('135');
ok((await st3(lbp)).settings.barWeight === undefined && (await st3(lbp)).settings.plates === undefined, 'switching to pounds and saving does not store the kg bar and plates as pounds');
ok((await lbs.locator('.editor:visible .ed-plates').textContent()) === 'Per side: 45', 'in pounds the bar is 45 and 135 is a 45 a side');
ok((await lbs.locator('.editor:visible .ed-plates .plate').evaluateAll(els => els.map(e => /pc-/.test(e.className)))).join() === 'false', 'with no colour, since pound plates have no one standard');
await lbp.close();

// ---------------------------------------------------------------- 1RM calculator
console.log('1RM calculator');
const rmp = await newPage();
await rmp.goto(V3);
await toMaxes(rmp);
ok((await rmp.locator('.newcycle').textContent()).includes('1RM calculator'), 'the start card points to the 1RM calculator');
await rmp.locator('.newcycle button', { hasText: '1RM calculator' }).click();
ok(await rmp.locator('.rm-card').isVisible(), 'which opens Setup, where the calculator is');
ok((await rmp.locator('.rm-auto').count()) === 4 && (await rmp.locator('.rm-auto').first().textContent()).includes('No all-out set to read yet'), 'a fresh start has no test or AMRAP set to read, and says so');
ok(!(await rmp.locator('.rm-row .rm-kg').first().isVisible()), 'the hand entry is tucked away until it is wanted');
await rmp.locator('.rm-manual summary').click();
ok((await rmp.locator('.rm-row').count()) === 4, 'one row for each main lift');
ok((await rmp.locator('.rm-mode button[aria-pressed="true"]').textContent()) === 'I know my 1RM', 'it starts on "I know my 1RM"');
const rmRow = (n) => rmp.locator('.rm-row[data-lift="' + n + '"]');
await rmRow('Squat').locator('.rm-kg').fill('150');
const rmOut = async (n) => (await rmRow(n).locator('.rm-out').textContent()).replace(/\s+/g, ' ').trim();
ok((await rmOut('Squat')).startsWith('1RM 150 kg · training max 135 kg'), 'a known 1RM of 150 gives a training max of 135 (90%) — ' + (await rmOut('Squat')).slice(0, 40));
ok((await rmOut('Squat')).includes('95% 142.5') && (await rmOut('Squat')).includes('85% 127.5') && (await rmOut('Squat')).includes('70% 105'), 'with the weights at 95% down to 70%');
await rmRow('Squat').locator('.rm-kg').fill('');
ok((await rmOut('Squat')) === '', 'clearing the box clears the answer');
await rmRow('Squat').locator('.rm-kg').fill('150');
await rmRow('Squat').locator('button').click();
ok((await rmRow('Squat').locator('.tm-now').textContent()) === 'Start at 135', 'Use as start sets the squat to start at 135');
await tapTab(rmp, 'today');
ok((await tmOf(rmp, 'Squat')) === '135' && (await srcOf(rmp, 'Squat')).startsWith('your 1RM'), 'the set-up shows it, and says it came from a 1RM you gave');
await tapTab(rmp, 'setup');
let rms = await st3(rmp);
ok(JSON.stringify(rms.cycleResults.Squat) === '{"kg":150,"reps":1,"source":"your 1RM"}', 'stored as a single, which is its own 1RM (no Epley on top)');
ok(rms.started === false, 'the block has not started — it only filled in the result');
// estimate from a set
await rmp.locator('.rm-mode button', { hasText: 'Estimate from a set' }).click();
ok((await rmp.locator('.rm-reps').count()) === 4, 'estimate mode adds a reps box to each lift');
await rmRow('Bench press').locator('.rm-kg').fill('100');
await rmRow('Bench press').locator('.rm-reps').fill('5');
ok((await rmOut('Bench press')).startsWith('1RM 116.7 kg · training max 105 kg'), '100 × 5 → e1RM 116.7, training max 105');
await rmRow('Bench press').locator('.rm-reps').fill('12');
ok((await rmOut('Bench press')).includes('Over 10 reps is too loose'), 'over 10 reps is refused as a basis for a max');
await rmRow('Bench press').locator('button').click();
ok(await toastHas(rmp, 'Over 10 reps'), 'and Use says so instead of saving it');
await rmRow('Bench press').locator('.rm-reps').fill('5');
await rmRow('Bench press').locator('button').click();
await tapTab(rmp, 'today');
ok((await tmOf(rmp, 'Bench press')) === '105', 'a valid set goes to the set-up: 105');
ok((await srcOf(rmp, 'Bench press')).startsWith('calculator'), 'labelled as from the calculator');
await tapTab(rmp, 'setup');
await rmRow('Deadlift').locator('button').click();
ok(await toastHas(rmp, 'Enter the weight'), 'Use with nothing typed asks for the weight');
await rmp.locator('.rm-mode button', { hasText: 'I know my 1RM' }).click();
await tapTab(rmp, 'today');
await rmp.click('[data-action="begin-block"]');
rms = await st3(rmp);
ok(rms.started && rms.lifts.find(l => l.name === 'Squat').tm === 135 && rms.lifts.find(l => l.name === 'Bench press').tm === 105, 'Start block begins with the training maxes the calculator gave');
// once the block is running it changes the training max directly
await tapTab(rmp, 'setup');
ok((await rmRow('Deadlift').locator('button').textContent()) === 'Set TM', 'with the block running the button reads Set TM');
ok((await rmp.locator('.rm-card .hint').first().textContent()).includes('changes that lift\'s training max now'), 'and the card says it changes the max now');
await rmRow('Deadlift').locator('.rm-kg').fill('200');
await rmRow('Deadlift').locator('button').click();
rms = await st3(rmp);
ok(rms.lifts.find(l => l.name === 'Deadlift').tm === 180, 'a 200 kg 1RM sets the deadlift training max to 180');
ok(Object.keys(rms.cycleResults || {}).length === 0, 'without leaving a result behind for the next cycle');
ok((await rmp.locator('.in-tm').evaluateAll(els => els.map(e => e.value))).includes('180'), 'and the Training maxes table shows it');
await rmp.close();
// ---------------------------------------------------------------- the calculator reads your log
console.log('The calculator reads the last test set or AMRAP');
const goTo = async (pg, week, dayIdx) => {
  await tapTab(pg, 'setup');
  await pg.selectOption('#start-week', String(week));
  await pg.selectOption('#start-day', String(dayIdx));
  await pg.click('[data-action="start-week"]');
  await tapTab(pg, 'today');
};
// log every set of the first main lift on the page: the last (the AMRAP) at kg × reps, the rest lighter
const logMain = async (pg, kg, reps, rir) => {
  const card = pg.locator('.card.slot.main').first();
  const n = await card.locator('.setcell').count();
  for (let i = 0; i < n; i++) {
    await card.locator('.in-kg').nth(i).fill(String(i === n - 1 ? kg : Math.round(kg * 0.7)));
    await card.locator('.in-reps').nth(i).fill(String(i === n - 1 ? reps : 3));
  }
  if (rir !== undefined) { await card.locator('.in-rir[type="number"]').last().fill(String(rir)); }
};
const auto = async (pg, n) => (await pg.locator('.rm-auto[data-lift="' + n + '"]').textContent()).replace(/\s+/g, ' ').trim();
const ra = await newPage();
await ra.goto(V3);
await ra.click('[data-action="begin-block"]');
await goTo(ra, 3, 0);
await logMain(ra, 120, 8);
await tapTab(ra, 'setup');
let at = await auto(ra, 'Squat');
ok(at.includes('120 × 8') && at.includes('AMRAP, week 3'), 'the week 3 AMRAP is read straight from the log (' + at.slice(0, 60) + ')');
ok(at.includes('1RM 152 kg') && at.includes('training max 137 kg'), '120 × 8 is a 152 kg 1RM and a 137 kg training max, with nothing typed');
ok((await auto(ra, 'Bench press')).includes('No all-out set to read yet'), 'a lift with no AMRAP yet says so');
// a later AMRAP over 10 reps is too loose to use
await goTo(ra, 7, 0);
await logMain(ra, 100, 14);
await tapTab(ra, 'setup');
at = await auto(ra, 'Squat');
ok(at.includes('120 × 8') && at.includes('over 10 reps is too loose'), 'a newer 14-rep AMRAP is not used; the 8-rep one stands, and it says why');
// an Intensification AMRAP is not a full-effort set: with no RIR logged it is not read, and no reserve is assumed
await goTo(ra, 10, 2);
await logMain(ra, 100, 6);
await tapTab(ra, 'setup');
at = await auto(ra, 'Deadlift');
ok(at.includes('No all-out set to read yet') && !at.includes('100 × 6'), 'an Intensification AMRAP (100 × 6) with no RIR logged is not read: it is not all out, and no reserve is guessed');
// logged with 1 left it is still not read: reps left are a record of effort, never added to the reps
await goTo(ra, 10, 2);
await logMain(ra, 100, 6, 1);
await tapTab(ra, 'setup');
at = await auto(ra, 'Deadlift');
ok(at.includes('No all-out set to read yet') && !at.includes('100 × 6'), 'with 1 rep left logged it is still not read: not all out');
// taken to failure (0 left) it is read, from the reps alone
await goTo(ra, 10, 2);
await logMain(ra, 100, 6, 0);
await tapTab(ra, 'setup');
at = await auto(ra, 'Deadlift');
ok(at.includes('100 × 6') && at.includes('Intensification AMRAP, week 10') && !at.includes('in reserve'), 'logged with 0 left, the week 10 set (100 × 6) is all out: read and labelled');
ok(at.includes('Logged with 0 reps left: all out.'), 'and it says why it counts');
ok(at.includes('1RM 120 kg') && at.includes('training max 108 kg'), '100 × 6 → 1RM 120, training max 108');
// bench AMRAP, then set both at once
await goTo(ra, 3, 1);
await logMain(ra, 90, 10);
await tapTab(ra, 'setup');
ok((await auto(ra, 'Bench press')).includes('training max 108 kg'), 'bench 90 × 10 → 1RM 120, training max 108');
ok((await ra.locator('[data-action="rm-auto-all"]').textContent()) === 'Set all training maxes', 'with the block running there is one button to set them all');
await ra.locator('[data-action="rm-auto-all"]').click();
let rs = await st3(ra);
ok(rs.lifts.find(l => l.name === 'Squat').tm === 137 && rs.lifts.find(l => l.name === 'Bench press').tm === 108 && rs.lifts.find(l => l.name === 'Deadlift').tm === 108, 'every lift with something to read is set from the log: squat 137, bench 108, deadlift 111');
ok(rs.lifts.find(l => l.name === 'Overhead press').tm === 65, 'and a lift with nothing to read is left alone');
// the same log, as a finished cycle, plus a test result at the end of it
await ra.evaluate(() => {
  const st = JSON.parse(localStorage.getItem('validus-v1'));
  st.archive = [{ cycle: 1, endedAt: '2026-01-01', logs: st.logs, programme: st.programme, lifts: st.lifts, tracker: {}, trackerBase: {},
    results: { Deadlift: { kg: 170, reps: 3, source: 'test week' } } }];
  st.logs = {}; st.cycle = 2; st.cursor = { week: 1, day: 0 };
  localStorage.setItem('validus-v1', JSON.stringify(st));
});
await ra.reload();
await tapTab(ra, 'setup');
ok((await auto(ra, 'Squat')).includes('AMRAP, week 3 of cycle 1'), 'a finished cycle is read too: "week 3 of cycle 1"');
at = await auto(ra, 'Deadlift');
ok(at.includes('170 × 3') && at.includes('test week') && at.includes('training max 168.5 kg'), 'and so is a test week result: 170 × 3 → training max 168.5 (' + at.slice(0, 70) + ')');
await ra.close();
// best of the last six weeks, counting only the reserve you logged
console.log('Best of the last six weeks');
const rc = await newPage();
await rc.goto(V3);
await rc.click('[data-action="begin-block"]');
await goTo(rc, 1, 0); await logMain(rc, 100, 8, 0);   // Accumulation, taken to failure: 100 × 8
await goTo(rc, 2, 0); await logMain(rc, 100, 9, 2);   // Intensification, 2 left: not read
await goTo(rc, 3, 0); await logMain(rc, 100, 6);      // Realization: all out, 100 × 6
await tapTab(rc, 'setup');
at = await auto(rc, 'Squat');
ok(at.includes('100 × 8') && at.includes('Accumulation AMRAP, week 1'), 'the newest set is the lowest (a Realization 100 × 6), so the best of the six weeks is used: week 1, 100 × 8 to failure');
ok(at.includes('best of your last six weeks'), 'and it says it is the best of the last six weeks');
ok(at.includes('1RM 126.7 kg') && at.includes('training max 114 kg'), '100 × 8 → 1RM 126.7, training max 114');
ok(!at.includes('100 × 9') && !at.includes('in reserve'), 'the week 2 set with 2 left was not a candidate, and no reserve is added anywhere');
// a set from more than six weeks back drops out
await goTo(rc, 9, 0); await logMain(rc, 100, 6, 0);   // Accumulation again, to failure: 100 × 6
await tapTab(rc, 'setup');
at = await auto(rc, 'Squat');
ok(at.includes('week 9') && at.includes('1RM 120 kg') && at.includes('training max 108 kg'), 'by week 9 the week 1-3 sets are more than six weeks old, so week 9 (100 × 6) is used: training max 108');
await goTo(rc, 10, 0); await logMain(rc, 100, 9, 1);  // Intensification, 1 left: not read
await goTo(rc, 11, 0); await logMain(rc, 100, 10);    // Realization: 100 × 10, valid
await tapTab(rc, 'setup');
at = await auto(rc, 'Squat');
ok(at.includes('week 11') && at.includes('1RM 133.3 kg'), 'a Realization 100 × 10 (valid, ten reps) is used');
await rc.close();
// reps plus the reserve may not pass ten
const rd = await newPage();
await rd.goto(V3);
await rd.click('[data-action="begin-block"]');
await goTo(rd, 3, 0); await logMain(rd, 100, 12);    // Realization, all out, but 12 reps: over ten
await tapTab(rd, 'setup');
at = await auto(rd, 'Squat');
ok(at.includes('over 10 reps is too loose') && at.includes('No all-out set to read yet'), '12 reps is over ten, so the AMRAP is not used (and says why), and nothing lighter is guessed at');
await goTo(rd, 2, 0); await logMain(rd, 100, 10, 0);    // Intensification to failure: 100 × 10, valid
await tapTab(rd, 'setup');
at = await auto(rd, 'Squat');
ok(at.includes('100 × 10') && at.includes('1RM 133.3 kg'), 'an all-out 10 is used: 1RM 133.3');
await rd.locator('[data-action="rm-auto-use"]').first().click();
rs = await st3(rd);
ok(rs.lifts.find(l => l.name === 'Squat').tm === 120, 'and it sets the training max from it: 120');
await rd.close();

// Realization's AMRAP is all out by definition: no RIR is asked, and it always counts
const rf = await newPage();
await rf.goto(V3);
await rf.click('[data-action="begin-block"]');
await goTo(rf, 3, 0);
const rfCard = rf.locator('.card.slot.main').first();
ok((await rfCard.locator('input.in-rir[type="number"]').count()) === 0, 'the Realization AMRAP asks for no RIR: it is all out');
await logMain(rf, 100, 6);
await tapTab(rf, 'setup');
at = await auto(rf, 'Squat');
ok(at.includes('100 × 6') && at.includes('1RM 120 kg') && !at.includes('RIR'), 'it is read as all out, from the reps, with no note asking for a RIR');
await goTo(rf, 1, 0);
ok((await rf.locator('.card.slot.main').first().locator('input.in-rir[type="number"]').count()) === 1, 'Accumulation\'s final set still has the RIR box, as a record of effort');
await rf.close();

// ---------------------------------------------------------------- progress from the better weight
console.log('Progress builds on the better weight');
const rp = await newPage();
await rp.goto(V3);
await rp.click('[data-action="begin-block"]');
const goTo2 = async (pg, week, dayIdx) => {
  await tapTab(pg, 'setup');
  await pg.selectOption('#start-week', String(week));
  await pg.selectOption('#start-day', String(dayIdx));
  await pg.click('[data-action="start-week"]');
  await tapTab(pg, 'today');
};
const logAcc = async (pg, name, kgs, reps) => {
  const card = pg.locator('.card.slot', { hasText: name });
  for (let i = 0; i < kgs.length; i++) {
    await card.locator('.in-kg').nth(i).fill(String(kgs[i]));
    await card.locator('.in-reps').nth(i).fill(String(reps));
  }
};
const planKg = async (pg, week, dayName, id) => { const st = await st3(pg); return (((st.programme.weekOverrides[week] || {})[dayName] || { slots: {} }).slots[id] || {}).load; };
const r2 = (n) => Math.round(n * 100) / 100;
const incs = (await st3(rp)).settings.increments;
const cs = incs.cable, bs = incs.belt;   // the steps the build is set to, whatever they are
await goTo2(rp, 1, 0);
await logAcc(rp, 'Seated cable row', [40, 40, 40], 15);
const w2 = r2(40 + cs);
ok((await planKg(rp, 2, 'Day 1', 'a2')).kg === w2, `a first full session at the top of the range: next week is 40 + ${cs} = ${w2}`);
await goTo2(rp, 2, 0);
await logAcc(rp, 'Seated cable row', [50, 50, 50], 15);
const w3 = r2(50 + cs);
ok((await planKg(rp, 3, 'Day 1', 'a2')).kg === w3, `doing 50 against a plan of ${w2} builds on the 50: next is ${w3} (it was ${r2(w2 + cs)}, below what was lifted)`);
await goTo2(rp, 5, 0);   // a full-volume week (Realization weeks cut the accessory sets)
await logAcc(rp, 'Seated cable row', [w3, 60, 60], 15);
const w6 = r2(w3 + cs);
ok((await planKg(rp, 6, 'Day 1', 'a2')).kg === w6, `mixed weights: it builds on the weight every set reached (${w3}), not the heaviest: ${w6}`);
await logAcc(rp, 'Seated cable row', [w3, 60, 60], 12);
ok((await planKg(rp, 6, 'Day 1', 'a2')).kg !== w6, 'a set corrected below the top takes the increase back');
// a belt: the number is what hangs from it
const bw = (await st3(rp)).settings.bodyweight;
await goTo2(rp, 1, 2);
await logAcc(rp, 'Weighted chin-up', [r2(bw + 5), r2(bw + 5), r2(bw + 5), r2(bw + 5)], 8);
const belt = await planKg(rp, 2, 'Day 3', 'a1');
ok(belt.kind === 'bodyweight' && belt.added === r2(5 + bs), `a chin-up done with 5 kg on the belt at the top of the range: next week 5 + ${bs} = ${r2(5 + bs)} added`);
await rp.close();

// while the start card is up, a result already in it is not offered twice
const rb = await newPage();
await rb.goto(V3);
await toMaxes(rb);
await rb.locator('.nc-row[data-lift="Squat"] .nc-kg').fill('150');
await rb.locator('.nc-row[data-lift="Squat"] .nc-reps').fill('3');
await tapTab(rb, 'setup');
at = await auto(rb, 'Squat');
ok(at.includes('150 × 3') && at.includes('in your set-up') && (await rb.locator('.rm-auto[data-lift="Squat"] button').count()) === 0, 'a result already typed into the start card is shown, with no second button');
ok((await rb.locator('[data-action="rm-auto-all"]').count()) === 0, 'and with nothing else to read there is no "use all"');
await rb.close();

// ---------------------------------------------------------------- a set is logged by Log set only
console.log('A set is only logged by Log set');
const dr = await newPage();
await dr.goto(V3);
await dr.click('[data-action="begin-block"]');
const sl = '.card.slot[data-slot="a1"]';
const sets1 = async () => ((await st3(dr)).logs['1|0'] || { slots: {} }).slots.a1;
const draftVal = (sel, v) => dr.evaluate(([q, val]) => {   // typing, as a person does, without pressing Log set
  const el = document.querySelector(q); el.value = val;
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, [sel, String(v)]);
await dr.locator(sl + ' .setcell').first().click();
await dr.locator(sl + ' .editor:visible .ed-field:has(.in-reps) [data-action="step"]').last().click();   // reps +
const cls0 = await dr.locator(sl + ' .setcell').first().getAttribute('class');
ok(!cls0.includes('done') && cls0.includes('draft'), 'stepping the reps up shows on the set but leaves it open (a draft)');
ok((await dr.locator(sl + ' .in-reps').first().inputValue()) === '9', 'the editor shows the new reps (9, one above the bottom of 8–12)');
ok((await dr.locator(sl + ' .setcell').first().textContent()).includes('9'), 'and so does the set');
ok((await dr.locator(sl + ' .editor:visible .ed-hint').textContent()).includes('not logged yet'), 'the editor says it is not logged yet');
ok(!(await sets1()), 'nothing has reached the log');
await draftVal(sl + ' .in-reps[data-i="0"]', 12);
await draftVal(sl + ' .in-kg[data-i="0"]', 50);
ok(!(await dr.locator(sl + ' .setcell').first().getAttribute('class')).includes('done') && !(await sets1()), 'typing reps and a weight does not log it either');
// a progression cannot be earned by drafts: every set typed to the top, none logged
for (let i = 0; i < 3; i++) { await draftVal(sl + ` .in-kg[data-i="${i}"]`, 50); await draftVal(sl + ` .in-reps[data-i="${i}"]`, 12); }
ok(!(await sets1()) && (await dr.locator(sl + ' .bump-note').isHidden()), 'every set typed to the top of the range earns nothing until they are logged');
// Log set logs it
await dr.locator(sl + ' .editor:visible [data-action="log-set"]').click();
const cls1 = await dr.locator(sl + ' .setcell').first().getAttribute('class');
ok(cls1.includes('done') && !cls1.includes('draft'), 'Log set makes the set done');
let e1 = await sets1();
ok(e1 && e1.sets[0] && e1.sets[0].reps === 12 && e1.sets[0].kg === 50, 'and it is in the log with what was typed (12 × 50)');
ok(!e1.sets[1], 'the other sets, which only have drafts, are not');
// a logged set can be adjusted: that updates it
await dr.locator(sl + ' .setcell').first().click();
await dr.locator(sl + ' .editor:visible .ed-field:has(.in-reps) [data-action="step"]').first().click();   // reps −
e1 = await sets1();
ok(e1.sets[0].reps === 11 && (await dr.locator(sl + ' .setcell').first().getAttribute('class')).includes('done'), 'changing a logged set updates it and it stays logged');
// emptying the reps takes it back out; typing a number again is a draft, not a log
await draftVal(sl + ' .in-reps[data-i="0"]', '');
ok(!(await dr.locator(sl + ' .setcell').first().getAttribute('class')).includes('done') && !((await sets1()) || { sets: [] }).sets[0], 'emptying the reps of a logged set un-logs it');
await draftVal(sl + ' .in-reps[data-i="0"]', 9);
ok(!(await dr.locator(sl + ' .setcell').first().getAttribute('class')).includes('done') && !(await sets1()), 'typing a number back in is a draft again');
// Clear
await dr.locator(sl + ' .editor:visible [data-action="log-set"]').click();
await dr.locator(sl + ' .setcell').first().click();
await dr.locator(sl + ' .editor:visible [data-action="clear-set"]').click();
ok(!(await dr.locator(sl + ' .setcell').first().getAttribute('class')).includes('done') && (await dr.locator(sl + ' .in-reps').first().inputValue()) === '', 'Clear empties a set and takes it out of the log');
// a draft does not survive leaving the session; a logged set does
await draftVal(sl + ' .in-reps[data-i="1"]', 12);
await dr.locator(sl + ' .setcell').nth(2).click();
await dr.locator(sl + ' .editor:visible [data-action="log-set"]').click();   // logs set 3 at the bottom of the range
await dr.reload();
ok((await dr.locator(sl + ' .setcell').nth(1).getAttribute('class')).includes('done') === false && (await dr.locator(sl + ' .setcell').nth(2).getAttribute('class')).includes('done'),
  'after a reload the logged set is still logged and the draft is gone');
// Log set on the last set of a range, at the top, with every set logged: now the weight goes up
for (let i = 0; i < 3; i++) {
  if (await dr.locator(sl + ` .editor[data-i="${i}"]`).isHidden()) { await dr.locator(sl + ` .setcell`).nth(i).click(); }   // logging a set opens the next
  await draftVal(sl + ` .in-kg[data-i="${i}"]`, 50); await draftVal(sl + ` .in-reps[data-i="${i}"]`, 12);
  await dr.locator(sl + ' .editor:visible [data-action="log-set"]').click();
}
ok(!(await dr.locator(sl + ' .bump-note').isHidden()), 'with every set logged at the top of the range, the weight goes up');
await dr.close();

// ---------------------------------------------------------------- reordering the exercises
console.log('Reordering a day');
const ro = await newPage();
await ro.goto(V3);
await ro.click('[data-action="begin-block"]');
const order = async (pg) => pg.locator('.card.slot').evaluateAll(els => els.map(e => e.dataset.slot));
const o0 = await order(ro);
ok(o0[0] === 'main' && o0[1] === 'main2', 'Day 1 opens with its two main lifts');
const a1 = o0[2], a2 = o0[3];
const openMore = (pg, id) => pg.evaluate(i => { var c = document.querySelector('.card.slot[data-slot="' + i + '"] details.info'); if (c) { c.open = true; } }, id);
// the first accessory cannot move above a main lift, the main lifts have no arrows
ok((await ro.locator('.card.slot[data-slot="main"] [data-action="move-slot"]').count()) === 0, 'a main lift has no move buttons');
ok(await ro.locator('.card.slot[data-slot="' + a1 + '"] [data-action="move-slot"][data-dir="-1"]').isDisabled(), 'the first accessory cannot move up past a main lift');
ok(await ro.locator('.card.slot[data-slot="' + a2 + '"] [data-action="move-slot"][data-dir="1"]').isEnabled(), 'but it can move down');
// log a set on the second accessory, then move it up: the set goes with it
await ro.locator('.card.slot[data-slot="' + a2 + '"] .in-reps').first().fill('9');
await ro.locator('.card.slot[data-slot="' + a2 + '"] .in-kg').first().fill('42');
await openMore(ro, a2);
await ro.click('.card.slot[data-slot="' + a2 + '"] [data-action="move-slot"][data-dir="-1"]');
const o1 = await order(ro);
ok(o1[2] === a2 && o1[3] === a1 && o1[0] === 'main' && o1[1] === 'main2', 'moved up one place; the main lifts stay on top');
ok((await ro.locator('.card.slot[data-slot="' + a2 + '"] details.info').getAttribute('open')) !== null, 'More stays open so it can be moved again');
ok((await ro.locator('.card.slot[data-slot="' + a2 + '"] .in-reps').first().inputValue()) === '9', 'the logged set stayed with its exercise');
ok(await ro.locator('.card.slot[data-slot="' + a2 + '"] [data-action="move-slot"][data-dir="-1"]').isDisabled(), 'and it is now at the top of the accessories');
let stRo = await st3(ro);
ok(stRo.programme.days[0].slots.map(x => x.id).join() === o1.join(), 'the order is saved in the plan');
ok(Object.keys(stRo.logs['1|0'].slots).includes(a2), 'the log is keyed by slot, so nothing was lost');
await ro.reload();
ok((await order(ro)).join() === o1.join(), 'the order survives a reload');
// move down through the whole list and back: it never goes past the last slot or into the main lifts
for (let k = 0; k < 12; k++) {
  await openMore(ro, a2);
  const dn = ro.locator('.card.slot[data-slot="' + a2 + '"] [data-action="move-slot"][data-dir="1"]');
  if (await dn.isDisabled()) { break; }
  await dn.click();
}
const o2 = await order(ro);
ok(o2[o2.length - 1] === a2 && o2.slice(0, 2).join() === 'main,main2', 'moved to the bottom of the day, main lifts still first');
// the Block tab moves them too, without touching the main lifts' cards
await tapTab(ro, 'block');
ok((await ro.locator('.card.slotedit[data-slot="main"] [data-action="block-move"]').count()) === 0, 'Block: no buttons on a main lift');
await ro.click('.card.slotedit[data-slot="' + a2 + '"] [data-action="block-move"][data-dir="-1"]');
const blockOrder = await ro.locator('.card.slotedit').evaluateAll(els => els.map(e => e.dataset.slot));
ok(blockOrder[blockOrder.length - 2] === a2, 'Block: moved up one place');
await tapTab(ro, 'today');
ok((await order(ro)).join() === blockOrder.join(), 'Today shows the order set in Block');
// a day not touched keeps the template's order
await goTo2(ro, 1, 1);
const day2 = await order(ro);
ok(day2[0] === 'main' && !(await st3(ro)).programme.days[1].userOrder, 'Day 2 was not reordered');
// the order carries into the next block
await ro.evaluate(() => { var s = JSON.parse(localStorage.getItem('validus-v1')); localStorage.setItem('validus-v1', JSON.stringify(s)); });
await goTo2(ro, 16, 0);
const wantOrder = (await st3(ro)).programme.days[0].slots.map(x => x.id);
await tapTab(ro, 'setup');
await ro.click('[data-action="start-cycle"]');
const afterCycle = (await st3(ro)).programme.days[0].slots.map(x => x.id);
ok(afterCycle.join() === wantOrder.join(), 'the next block keeps the order you chose');
await ro.close();

// ---------------------------------------------------------------- Block cards fold
console.log('Block cards fold');
const bf = await newPage();
await bf.goto(V3);
await bf.click('[data-action="begin-block"]');
await bf.evaluate(() => document.getElementById('tab-block').click());   // not through the helper that opens them
const bodiesHidden = () => bf.locator('.card.slotedit .slot-body').evaluateAll(els => els.map(e => e.hidden));
ok((await bodiesHidden()).every(Boolean), 'every Block card starts folded');
const names = await bf.locator('.card.slotedit .sum-name').allTextContents();
ok(names.length === 6 && names[0] === 'Squat', 'each folded card shows the exercise name, in order');
const metas = await bf.locator('.card.slotedit .sum-meta').allTextContents();
ok(metas.slice(2).every(m => /\d × \d/.test(m)), 'and its sets, reps and load: ' + metas[2]);
ok(/wave/.test(metas[0]), 'a main lift shows its wave instead');
ok((await bf.locator('.card.slotedit .sum-move').count()) === names.length - 2, 'the order buttons show on the folded cards, not on main lifts');
await bf.click('.card.slotedit[data-slot="a2"] [data-action="block-toggle"]');
ok(!(await bodiesHidden())[3] && (await bodiesHidden()).filter(h => !h).length === 1, 'tapping one card opens just that one');
await bf.locator('.card.slotedit[data-slot="a2"] .s-sets').fill('5');
await bf.click('.card.slotedit[data-slot="a2"] [data-action="block-toggle"]');
await bf.click('.card.slotedit[data-slot="a2"] [data-action="block-toggle"]');
ok((await bf.locator('.card.slotedit[data-slot="a2"] .s-sets').inputValue()) === '5', 'folding and unfolding keeps what was typed');
await bf.click('[data-action="block-all"]');
ok((await bodiesHidden()).every(h => !h) && (await bf.locator('[data-action="block-all"]').textContent()) === 'Collapse all', 'Expand all opens every card and the button says Collapse all');
await bf.click('[data-action="block-all"]');
ok((await bodiesHidden()).every(Boolean), 'Collapse all folds them again');
// moving a card keeps open cards open and the new order shows in the list
await bf.click('.card.slotedit[data-slot="a2"] [data-action="block-toggle"]');
await bf.click('.card.slotedit[data-slot="a2"] [data-action="block-move"][data-dir="-1"]');
const nm2 = await bf.locator('.card.slotedit .sum-name').allTextContents();
ok(nm2[2] === names[3] && nm2[3] === names[2], 'moving a card changes the order of the folded list');
ok(!(await bf.locator('.card.slotedit[data-slot="a2"] .slot-body').evaluate(e => e.hidden)), 'and an open card stays open');
await bf.close();

// ---------------------------------------------------------------- rest timer, records, summary, charts
console.log('Rest timer');
const rt = await newPage();
await rt.goto(V3);
await rt.click('[data-action="begin-block"]');
const A1 = '.card.slot[data-slot="a1"]';
const logOne = async (pg, sel, i, kg, reps) => {
  if (await pg.locator(sel + ` .editor[data-i="${i}"]`).isHidden()) { await pg.locator(sel + ' .setcell').nth(i).click(); }
  await pg.evaluate(([q, k, r]) => {
    const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
    set(document.querySelector(q + ' .editor:not([hidden]) .in-kg'), k); set(document.querySelector(q + ' .editor:not([hidden]) .in-reps'), r);
  }, [sel, String(kg), String(reps)]);
  await pg.locator(sel + ' .editor:visible [data-action="log-set"]').click();
};
ok(await rt.locator('#rest-bar').count() === 0 || await rt.locator('#rest-bar').isHidden(), 'no timer before a set is logged');
await logOne(rt, A1, 0, 40, 10);
ok(await rt.locator('#rest-bar').isVisible(), 'logging a set starts the rest timer');
ok((await rt.locator('#rest-bar .rest-label').textContent()).includes('Romanian deadlift'), 'it names the exercise');
let rtime = await rt.locator('#rest-bar .rest-time').textContent();
ok(/^1:(30|29|28)$/.test(rtime), 'an accessory rests 90 seconds by default (' + rtime + ')');
await rt.click('#rest-bar [data-rest="15"]');
rtime = await rt.locator('#rest-bar .rest-time').textContent();
ok(/^1:(45|44|43)$/.test(rtime), '+15 adds fifteen seconds (' + rtime + ')');
await rt.reload();
ok(await rt.locator('#rest-bar').isVisible() && /^1:4\d$/.test(await rt.locator('#rest-bar .rest-time').textContent()), 'it keeps counting across a reload');
await rt.click('#rest-bar [data-rest="skip"]');
ok(await rt.locator('#rest-bar').isHidden(), 'Skip stops it');
// a main-lift set rests three minutes
await logOne(rt, '.card.slot[data-slot="main"]', 0, 60, 10);
rtime = await rt.locator('#rest-bar .rest-time').textContent();
ok(/^(3:00|2:59|2:58)$/.test(rtime), 'a main-lift set rests 3 minutes (' + rtime + ')');
// finished: says so; a minute after, it goes
await rt.evaluate(() => { const s = JSON.parse(localStorage.getItem('validus-v1')); s.restTimer.end = Date.now() - 2000; localStorage.setItem('validus-v1', JSON.stringify(s)); });
await rt.reload();
ok((await rt.locator('#rest-bar .rest-time').textContent()) === 'Go' && (await rt.locator('#rest-bar .rest-label').textContent()).startsWith('Rest done'), 'when the time is up it says Go');
await rt.evaluate(() => { const s = JSON.parse(localStorage.getItem('validus-v1')); s.restTimer.end = Date.now() - 70000; localStorage.setItem('validus-v1', JSON.stringify(s)); });
await rt.reload();
ok(await rt.locator('#rest-bar').count() === 0 || await rt.locator('#rest-bar').isHidden(), 'a rest that ended over a minute ago is not shown');
// the defaults are set in Setup
await tapTab(rt, 'setup');
await rt.locator('#in-rest-acc').fill('120');
await rt.locator('#in-rest-main').fill('240');
await rt.locator('#in-rest-main').press('Tab');
const rtSet = (await st3(rt)).settings;
ok(rtSet.restAcc === 120 && rtSet.restMain === 240 && rtSet.restSound === true, 'Setup saves the two rest times and the sound setting');
await tapTab(rt, 'today');
await logOne(rt, A1, 1, 40, 10);
ok(/^(2:00|1:59|1:58)$/.test(await rt.locator('#rest-bar .rest-time').textContent()), 'and the timer uses them');
await rt.close();

console.log('Personal records');
const pr = await newPage();
await pr.goto(V3);
await pr.click('[data-action="begin-block"]');
for (let i = 0; i < 3; i++) { await logOne(pr, A1, i, 40, 10); }
ok((await pr.locator(A1 + ' .c-pr').count()) === 0, 'the first time an exercise is done, nothing is a record');
await pr.click('[data-action="finish-session"]');
ok(await pr.locator('#sess-summary').isVisible(), 'Finish shows a session summary');
let sum = await pr.locator('#sess-summary').textContent();   // textContent: headings are upper-cased by CSS
ok(sum.includes('Session done') && sum.includes('Week 1') && /Sets3 \/ \d+/.test(sum), 'it says which session and how many sets of the plan were logged');
ok(sum.includes('1,200 kg'), 'and the volume moved (3 × 40 × 10 = 1,200 kg)');
ok(sum.includes('None this time'), 'no records on a first session');
await pr.click('#sess-summary [data-summary-close]');
ok(await pr.locator('#sess-summary').count() === 0, 'Close puts it away');
await goTo2(pr, 2, 0);
await logOne(pr, A1, 0, 45, 10);
ok((await pr.locator(A1 + ' .setcell').first().locator('.c-pr').count()) === 1, 'a heavier set than ever before gets a PR badge');
ok(await pr.locator('.toast:has-text("PR")').count() >= 1, 'and a message says so');
ok((await pr.locator(A1 + ' .setcell').first().locator('.c-pr').getAttribute('title')).includes('heaviest, 45'), 'the badge says what the record is');
await logOne(pr, A1, 1, 40, 8);
ok((await pr.locator(A1 + ' .setcell').nth(1).locator('.c-pr').count()) === 0, 'a lighter, shorter set is not a record');
await logOne(pr, A1, 2, 40, 12);
ok((await pr.locator(A1 + ' .setcell').nth(2).locator('.c-pr').getAttribute('title')).includes('12 reps at 40'), 'more reps at a weight than ever before is a rep record');
await pr.click('[data-action="finish-session"]');
sum = await pr.locator('#sess-summary').textContent();
ok(sum.includes('Romanian deadlift') && sum.includes('PR'), 'the summary lists the records');
ok(/on week 1/.test(sum), 'and compares with the same day the week before');
await pr.click('#sess-summary [data-summary-close]');

console.log('Progress charts');
await tapTab(pr, 'progress');
ok(await pr.locator('.chart-card').count() === 1, 'Progress has a chart card');
ok((await pr.locator('#chart-ex option').allTextContents()).includes('Romanian deadlift'), 'it lists the exercises done');
await pr.selectOption('#chart-ex', 'Romanian deadlift');
ok((await pr.locator('.chart-card h2').textContent()).includes('Top set · Romanian deadlift'), 'an accessory shows its top set');
ok(await pr.locator('.chart-card .ch-dot').count() === 2 && await pr.locator('.chart-card .ch-line').count() === 1, 'one line, a point per session');
ok((await pr.locator('.chart-card .ch-end').textContent()) === '45', 'the latest value is labelled');
await pr.locator('.chart-card .ch-hit').first().dispatchEvent('click');
ok((await pr.locator('.chart-card .chart-tip').textContent()).includes('W1: top set 40'), 'tapping a point reads it out');
await pr.click('[data-action="chart-metric"][data-metric="e1rm"]');
ok((await pr.locator('.chart-card h2').textContent()).includes('Estimated 1RM'), 'it can show the estimated 1RM instead');
ok(await pr.locator('.bodymap [data-bm]').count() > 20 && (await pr.locator('.bm-list').innerText()).includes('/'), 'sets this week as a body map, with every number listed under it');
ok(await pr.locator('.meter-row').count() === 0, 'and the bars it replaced are gone');
{
  const hams = pr.locator('.bodymap [data-bm="Hinge_Hamstring"]');
  ok(await hams.count() === 3, 'hamstrings and lower back share a group (two legs and the lower back)');
  ok(!(await hams.first().getAttribute('class')).includes('bm-zero'), 'a group with sets logged is shaded');
  ok((await pr.locator('.bodymap [data-bm="Horizontal_Push"]').first().getAttribute('class')).includes('bm-zero'), 'one with none is the empty grey');
  await hams.first().dispatchEvent('click');
  ok(/^Hamstrings and lower back: \d+ of \d+ planned sets$/.test(await pr.locator('.bm-read').textContent()), 'tapping a muscle reads out its count (' + await pr.locator('.bm-read').textContent() + ')');
  ok(await pr.locator('.bm-list li.on').count() === 1, 'and marks it in the list');
}
const bests = await pr.locator('section:has(h2:text("Personal bests"))').innerText();
ok(bests.includes('Romanian deadlift') && bests.includes('45 × 10'), 'personal bests lists the heaviest set');
await pr.close();

console.log('Estimated 1RM reads a main lift\'s final set');
const e1p = await newPage();
await e1p.goto(V3);
await e1p.click('[data-action="begin-block"]');
const ohpLogs = (withFinal) => e1p.evaluate((wf) => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  const r = (kg, reps, n) => Array.from({ length: n }, () => ({ kg, reps }));
  s.logs['1|0'] = { date: '2026-11-01', slots: { main2: { movement: 'Overhead press', sets: r(40, 10, 5) } } };
  s.logs['2|0'] = { date: '2026-11-08', slots: { main2: { movement: 'Overhead press', sets: [{ kg: 35, reps: 5 }, { kg: 40, reps: 5 }].concat(r(42.5, 10, 3)) } } };
  // Realization: the ramp (50%, 60%, a 70% single), then the AMRAP
  s.logs['3|0'] = { date: '2026-11-15', slots: { main2: { movement: 'Overhead press', sets: [{ kg: 32.5, reps: 5 }, { kg: 40, reps: 3 }, { kg: 45, reps: 1 }].concat(wf ? [{ kg: 50, reps: 15 }] : []) } } };
  s.cursor = { week: 3, day: 1 };
  localStorage.setItem('validus-v1', JSON.stringify(s));
}, withFinal);
await ohpLogs(true);
await e1p.reload();
await tapTab(e1p, 'progress');
await e1p.selectOption('#chart-ex', 'Overhead press');
ok((await e1p.locator('.chart-card h2').textContent()).includes('Estimated 1RM · Overhead press'), 'a main lift charts its estimated 1RM');
ok((await e1p.locator('.chart-card .ch-end').textContent()) === '75', 'week 3 reads the 50 × 15 AMRAP (75), not the 45 × 1 ramp single before it');
await e1p.locator('.chart-card .ch-hit').last().dispatchEvent('click');
ok((await e1p.locator('.chart-card .chart-tip').textContent()).includes('from the final set, 50 × 15 (over 10 reps, reads high)'), 'the point says which set, and that over 10 reps reads high');
await e1p.locator('.chart-card .ch-hit').first().dispatchEvent('click');
ok((await e1p.locator('.chart-card .chart-tip').textContent()).includes('from the final set, 40 × 10') && !(await e1p.locator('.chart-card .chart-tip').textContent()).includes('in reserve') && (await e1p.locator('.chart-card .chart-tip').textContent()).includes('not an all-out set, so this reads low'), 'an Accumulation final set with no RIR logged counts only the reps done (no reserve is assumed) and says it reads low');
const ohpBest = (await e1p.locator('section:has(h2:text("Personal bests")) tr', { hasText: 'Overhead press' }).innerText());
ok(ohpBest.includes('75*'), 'personal bests reads the final set too, marked as over 10 reps (' + ohpBest.replace(/\s+/g, ' ') + ')');
// half a session (the AMRAP not logged yet) gives no reading rather than a ramp set's
await ohpLogs(false);
await e1p.reload();
await tapTab(e1p, 'progress');
await e1p.selectOption('#chart-ex', 'Overhead press');
ok(await e1p.locator('.chart-card .ch-dot').count() === 2, 'with the final set not logged, week 3 has no point at all');
const ohpE1 = (await e1p.locator('section:has(h2:text("Personal bests")) tr', { hasText: 'Overhead press' }).locator('td').nth(2).innerText()).trim();
ok(ohpE1 === '–', 'and with no all-out set it shows no personal best 1RM, not one read off a lighter set or the 45 single (' + ohpE1 + ')');
await tapTab(e1p, 'setup');
ok(!(await e1p.locator('#app').innerText()).includes('45 × 1'), 'nor does the 1RM calculator');
await e1p.close();

console.log('Chart labels do not overlap');
const cl = await newPage();
await cl.goto(V3);
await cl.click('[data-action="begin-block"]');
for (const n of [7, 10, 13, 14, 15]) {
  await cl.evaluate((count) => {
    const s = JSON.parse(localStorage.getItem('validus-v1'));
    s.logs = {};
    for (let w = 1; w <= count; w++) { s.logs[w + '|0'] = { date: '2026-11-01', slots: { a1: { movement: 'Romanian deadlift', sets: [{ kg: 40 + w, reps: 10 }, { kg: 40 + w, reps: 10 }, { kg: 40 + w, reps: 10 }] } } }; }
    s.cursor = { week: Math.min(count, 16), day: 0 };
    localStorage.setItem('validus-v1', JSON.stringify(s));
  }, n);
  await cl.reload();
  await tapTab(cl, 'progress');
  await cl.selectOption('#chart-ex', 'Romanian deadlift');
  const xs = await cl.locator('.chart-card svg text.ch-tick[text-anchor="middle"]').evaluateAll(els => els.map(e => ({ x: Number(e.getAttribute('x')), t: e.textContent })));
  const gaps = xs.slice(1).map((a, i) => a.x - xs[i].x);
  ok(xs.length >= 2 && Math.min(...gaps) >= 28, n + ' sessions: ' + xs.length + ' labels, the closest ' + Math.round(Math.min(...gaps)) + ' apart (a label is about 28 wide)');
  ok(xs[xs.length - 1].t === 'W' + n, 'and the last session is always labelled (' + xs[xs.length - 1].t + ')');
}
await cl.close();

console.log('Only all-out sets join the 1RM line');
const so = await newPage();
await so.goto(V3);
await so.click('[data-action="begin-block"]');
const soLogs = (rirW1, rirW3) => so.evaluate(([a, b]) => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  const set = (kg, reps, n, rir) => Array.from({ length: n }, (_, i) => (i === n - 1 && rir !== null ? { kg, reps, rir } : { kg, reps }));
  s.logs = {
    '1|1': { date: '2026-11-02', slots: { main: { movement: 'Bench press', sets: set(72.5, 10, 5, a) } } },
    '2|1': { date: '2026-11-09', slots: { main: { movement: 'Bench press', sets: set(80, 12, 5, null) } } },
    '3|1': { date: '2026-11-16', slots: { main: { movement: 'Bench press', sets: set(90, 14, 4, b) } } },
  };
  s.cursor = { week: 3, day: 1 };
  localStorage.setItem('validus-v1', JSON.stringify(s));
}, [rirW1, rirW3]);
const soChart = async () => {
  await so.reload();
  await tapTab(so, 'progress');
  await so.selectOption('#chart-ex', 'Bench press');
  return { dots: await so.locator('.chart-card .ch-dot').evaluateAll(els => els.map(e => e.classList.contains('faint') ? 'faint' : 'solid')),
    path: await so.locator('.chart-card .ch-line').count() ? await so.locator('.chart-card .ch-line').getAttribute('d') : '',
    end: await so.locator('.chart-card .ch-end').textContent() };
};
await soLogs(null, null);
let sc1 = await soChart();
ok(sc1.dots.join() === 'faint,faint,solid', 'an Accumulation and an Intensification set with no RIR logged are faint, the Realization AMRAP is solid (' + sc1.dots.join() + ')');
ok(sc1.path === '' && sc1.end === '132', 'one solid point is not a line, and the end label is the AMRAP\'s 132, not a lighter set\'s');
ok((await so.locator('.chart-card').innerText()).includes('Faint points had reps left'), 'and the card explains the faint points');
await so.locator('.chart-card .ch-hit').first().dispatchEvent('click');
ok((await so.locator('.chart-card .chart-tip').textContent()).includes('not an all-out set, so this reads low'), 'tapping one says it reads low');
await soLogs(2, 0);
sc1 = await soChart();
ok(sc1.dots.join() === 'faint,faint,solid', 'an Accumulation set logged with 2 left stays faint: only 0 left is all out (' + sc1.dots.join() + ')');
await soLogs(0, 0);
sc1 = await soChart();
ok(sc1.dots.join() === 'solid,faint,solid', 'logged with 0 left, the Accumulation set is all out and solid (' + sc1.dots.join() + ')');
ok(sc1.path.split('L').length === 2, 'and the line joins the two solid points, skipping the lighter set between');
await soLogs(null, 5);
sc1 = await soChart();
ok(sc1.dots.join() === 'faint,faint,solid', 'a Realization AMRAP is all out whatever was saved on it: solid (' + sc1.dots.join() + ')');
await soLogs(null, null);
await so.reload();
await tapTab(so, 'progress');
if (await so.locator('[data-action="prog-view"][data-view="climb"]').count()) { await so.click('[data-action="prog-view"][data-view="climb"]'); }
const tbl = await so.locator('section:has(h2:text("Estimated 1RM"))').filter({ has: so.locator('table') }).innerText();
ok(tbl.includes('wk3') && !tbl.includes('wk1') && !tbl.includes('wk2'), 'the Climb table lists only the all-out week (' + tbl.replace(/\s+/g, ' ').slice(0, 120) + ')');
await so.evaluate(() => {   // an 8-rep Realization AMRAP
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  s.logs['3|1'].slots.main.sets = Array.from({ length: 4 }, () => ({ kg: 105, reps: 8 }));
  localStorage.setItem('validus-v1', JSON.stringify(s));
});
await so.reload();
await tapTab(so, 'setup');
ok((await so.locator('#app').innerText()).includes('105 × 8') && !(await so.locator('#app').innerText()).includes('No RIR was logged'), 'the 1RM calculator reads the Realization AMRAP with no note asking for a RIR');
await so.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  s.logs['3|1'].slots.main.sets[3].rir = 2;
  localStorage.setItem('validus-v1', JSON.stringify(s));
});
await so.reload();
await tapTab(so, 'setup');
const soSetup = await so.locator('#app').innerText();
ok(soSetup.includes('105 × 8'), 'a RIR saved on a Realization AMRAP changes nothing: it is still read as all out');
await so.close();

console.log('The Realization AMRAP fills in the training-max ledger');
const lg2 = await newPage();
await lg2.goto(V3);
await lg2.click('[data-action="begin-block"]');
const seedReal = (rir) => lg2.evaluate((r) => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  const last = r === null ? { kg: 120, reps: 13 } : { kg: 120, reps: 13, rir: r };
  s.logs = { '3|0': { date: '2026-11-16', slots: { main: { movement: 'Squat', sets: [{ kg: 50, reps: 5 }, { kg: 60, reps: 3 }, { kg: 70, reps: 1 }, last] } } } };
  s.cursor = { week: 5, day: 1 };
  localStorage.setItem('validus-v1', JSON.stringify(s));
}, rir);
const ledgerRow = async () => {
  await lg2.reload();
  await tapTab(lg2, 'progress');
  await lg2.click('[data-action="prog-view"][data-view="amrap"]');
  return lg2.locator('table.table tbody tr', { hasText: 'Squat' }).filter({ hasText: 'Wk 1–4' }).first();
};
await seedReal(null);
let lrow = await ledgerRow();
ok((await lrow.locator('.tr-reps').inputValue()) === '13' && (await lrow.innerText()).includes('from your week 3 log'), 'the Realization AMRAP\'s 13 reps fill in the ledger: it is all out');
await seedReal(2);   // a RIR saved before the box was taken away is ignored
lrow = await ledgerRow();
ok((await lrow.locator('.tr-reps').inputValue()) === '13', 'and a RIR saved on it earlier changes nothing');
ok((await lg2.locator('.not-all-out').count()) === 0, 'with no "not all out" note');
await lg2.close();

console.log('A main lift trained as a support');
const sp2 = await newPage();
await sp2.goto(V3);
await sp2.click('[data-action="begin-block"]');
await sp2.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  s.logs = {
    '1|2': { date: '2026-11-04', slots: { support: { movement: 'Bench press', sets: [{ kg: 95, reps: 6 }, { kg: 95, reps: 6 }] } } },
    '2|2': { date: '2026-11-11', slots: { support: { movement: 'Bench press', sets: [{ kg: 95, reps: 6, rir: 0 }, { kg: 95, reps: 6, rir: 0 }] } } },
  };
  s.cursor = { week: 5, day: 0 };   // elsewhere, so Today's own cards do not rewrite these sessions
  localStorage.setItem('validus-v1', JSON.stringify(s));
});
await sp2.reload();
await tapTab(sp2, 'progress');
await sp2.selectOption('#chart-ex', 'Bench press');
const spDots = await sp2.locator('.chart-card .ch-dot').evaluateAll(els => els.map(e => e.classList.contains('faint') ? 'faint' : 'solid'));
ok(spDots.join() === 'faint,solid', 'as a support, a set with no RIR logged is faint and one logged with 0 left is all out (' + spDots.join() + ')');
ok((await sp2.locator('.chart-card .ch-end').textContent()) === '114', 'read from the reps alone: 95 × 6 → 114');
await sp2.locator('.chart-card .ch-hit').first().dispatchEvent('click');
ok((await sp2.locator('.chart-card .chart-tip').textContent()).includes('as a support lift — not an all-out set'), 'and the faint one says why');
const spBest = (await sp2.locator('section:has(h2:text("Personal bests")) tr', { hasText: 'Bench press' }).locator('td').nth(2).innerText()).trim();
ok(/^114/.test(spBest), 'personal bests reads the all-out support set (' + spBest + ')');
await sp2.close();

console.log('RIR on a main lift\'s final set');
const mr = await newPage();
await mr.goto(V3);
await mr.click('[data-action="begin-block"]');
const mrSq = '.card.slot[data-slot="main"]';
const nSq = await mr.locator(mrSq + ' .editor').count();
ok((await mr.locator(mrSq + ' .editor[data-i="' + (nSq - 1) + '"] input.in-rir[type="number"]').count()) === 1, 'the final set of a main lift has a RIR box');
ok((await mr.locator(mrSq + ' input.in-rir[type="number"]').count()) === 1, 'and only the final set: the ramp has none');
ok((await mr.locator(mrSq + ' .editor[data-i="' + (nSq - 1) + '"]').getAttribute('data-trir-txt')) === '2–3', 'with Accumulation\'s target, 2-3');
await mr.evaluate(([s, i]) => {
  const ed = document.querySelector(s + ' .editor[data-i="' + i + '"]');
  const reps = ed.querySelector('.in-reps'), rir = ed.querySelector('.in-rir');
  reps.value = '8'; rir.value = '1'; ed.dataset.logged = '1';
  [reps, rir].forEach(el => { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
}, [mrSq, nSq - 1]);
ok((await mr.locator(mrSq + ' .setcell[data-i="' + (nSq - 1) + '"] .c-reps').textContent()) === '8 @ 1', 'the set shows the reps and the RIR logged');
const mrFlag = () => mr.locator(mrSq + ' .setcell[data-i="' + (nSq - 1) + '"] .c-flag').textContent();
const mrRir = (v) => mr.evaluate(([s, i, val]) => {
  const el = document.querySelector(s + ' .editor[data-i="' + i + '"] .in-rir');
  el.value = val; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}, [mrSq, nSq - 1, String(v)]);
ok((await mrFlag()) === 'harder', '1 left in an Accumulation week (2-3) is marked harder than planned on the set');
await mrRir(4);
ok((await mrFlag()) === 'easier', '4 left is marked easier than planned');
ok((await mr.locator(mrSq + ' .editor[data-i="' + (nSq - 1) + '"] .ed-hint').textContent()).includes('easier than planned'), 'and the set says so');
await mrRir(2);
ok((await mrFlag()) === '', '2 left is what the week asks for: no mark');
await mrRir(3);
ok((await mrFlag()) === '', 'nor is 3, the top of the range');
await mrRir(1);
const mrLog = (await st3(mr)).logs['1|0'].slots.main.sets[nSq - 1];
ok(mrLog.reps === 8 && mrLog.rir === 1, 'and it is saved with the set');
await tapTab(mr, 'setup');
const rmText = await mr.locator('#app').innerText();
ok(rmText.includes('No all-out set to read yet') && !rmText.includes('8 + 1'), 'an Accumulation set logged with 1 left is a record of effort only: the 1RM calculator does not read it');
await mr.close();

console.log('Setup guide');
const gd = await newPage();
await gd.goto(V3);
ok(await gd.locator('[data-action="open-guide"]').isVisible(), 'the first-run screen offers the guide');
await gd.click('[data-action="open-guide"]');
ok((await gd.locator('[data-action="setup-view"][data-view="guide"]').getAttribute('aria-selected')) === 'true' && (await gd.locator('.guide').count()) === 7, 'it opens Setup on the Guide');
const guideText = await gd.locator('#app').innerText();
ok(['How this app works', 'Setting up for the first time', 'Logging a session', 'How you progress', 'The tabs', 'Keeping your data safe', 'At the end of the block']
  .every(h => guideText.toLowerCase().includes(h.toLowerCase())), 'it covers the app, setting up, a session, progress, the tabs, backups and the end of the block');
ok(guideText.includes('Add it to your home screen') && guideText.includes('Start block'), 'setting up runs from the home screen to Start block');
ok((await gd.locator('.newcycle').count()) === 0 && (await gd.locator('#save-setup').count()) === 0, 'the guide shows no settings');
ok(guideText.includes('2.5 kg for squat and deadlift, 1.25 kg for bench and press'), 'the increments it quotes are in the unit in use');
await gd.click('[data-action="setup-view"][data-view="settings"]');
ok((await gd.locator('.settings-card').count()) === 1 && (await gd.locator('.guide').count()) === 0, 'Settings shows the settings again');
await gd.reload();
await tapTab(gd, 'setup');
ok((await gd.locator('[data-action="setup-view"][data-view="settings"]').getAttribute('aria-selected')) === 'true', 'and Setup stays on the view last chosen');
await gd.close();

console.log('Interface');
const ui = await newPage();
await ui.goto(V3);
await ui.click('[data-action="begin-block"]');
await ui.evaluate(() => {
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  s.logs['1|0'] = { date: '2026-11-01', slots: { a1: { movement: 'Romanian deadlift', sets: [{ kg: 60, reps: 10 }, { kg: 60, reps: 11 }, { kg: 62.5, reps: 9 }, { kg: 62.5, reps: 8 }] },
    main: { movement: 'Squat', sets: [{ kg: 65, reps: 10 }] } } };
  s.cursor = { week: 2, day: 0 };
  localStorage.setItem('validus-v1', JSON.stringify(s));
});
await ui.reload();
ok((await ui.locator(A1 + ' .setcell').nth(1).locator('.c-prev').textContent()) === '60×11', 'each set shows what it was last time, inside the cell');
ok((await ui.locator(A1 + ' .setcell').nth(2).locator('.c-prev').textContent()) === '62.5×9', 'set by set');
ok((await ui.locator('.card.slot[data-slot="main"] .c-prev').count()) === 0 && (await ui.locator('.card.slot[data-slot="main"] .lasttime').count()) === 0,
  'a main lift shows only the prescribed weight: no last-time numbers, which read as going backwards on a lighter week');
ok((await ui.locator('.card.slot[data-slot="main"] .warm .w-pl').count()) > 0, 'warm-up steps on a barbell lift carry their plates');
ok((await ui.locator('.card.slot[data-slot="main"] .warm .chip').first().textContent()).includes('+') || (await ui.locator('.card.slot[data-slot="main"] .warm .w-pl').first().textContent()).length > 0, 'such as "2.5 + 1.25"');
ok(await ui.locator('.card.sess .sess-clock').isHidden(), 'no session clock before a set is logged');
ok((await ui.locator('.card.sess .jg-sets').textContent()).startsWith('0 / '), 'the header counts the sets done');
await ui.locator(A1 + ' .setcell').first().click();
const uiKg0 = Number(await ui.locator(A1 + ' .in-kg[data-i="0"]').inputValue() || 0);
await ui.locator(A1 + ' .editor:visible [data-action="kg-add"][data-d="5"]').click();
await ui.locator(A1 + ' .editor:visible [data-action="kg-add"][data-d="10"]').click();
ok(Number(await ui.locator(A1 + ' .in-kg[data-i="0"]').inputValue()) === uiKg0 + 15, `+5 and +10 add to the weight (${uiKg0} → ${uiKg0 + 15})`);
await ui.locator(A1 + ' .editor:visible [data-action="kg-add"][data-d="-10"]').click();
ok(Number(await ui.locator(A1 + ' .in-kg[data-i="0"]').inputValue()) === uiKg0 + 5, '−10 takes it off');
for (let k = 0; k < 12; k++) { await ui.locator(A1 + ' .editor:visible [data-action="kg-add"][data-d="-10"]').click(); }
ok((await ui.locator(A1 + ' .in-kg[data-i="0"]').inputValue()) === '0', 'and never below zero');
ok(!(await ui.locator(A1 + ' .setcell').first().getAttribute('class')).includes('done'), 'changing the weight does not log the set');
await ui.evaluate(() => { const el = document.querySelector('.card.slot[data-slot="a1"] .in-kg[data-i="0"]'); el.value = '60'; el.dispatchEvent(new Event('input', { bubbles: true })); });
await ui.locator(A1 + ' .editor:visible [data-action="log-set"]').click();
ok((await ui.locator('.card.sess .jg-sets').textContent()).startsWith('1 / '), 'logging it moves the count');
ok(await ui.locator('.card.sess .sess-clock').isVisible() && /^⏱ 0:0\d$/.test(await ui.locator('.card.sess .sess-clock').textContent()), 'and starts the session clock (' + await ui.locator('.card.sess .sess-clock').textContent() + ')');
await ui.waitForTimeout(2100);
ok(/^⏱ 0:0[2-9]$/.test(await ui.locator('.card.sess .sess-clock').textContent()), 'which ticks');
// an old session shows how long it took instead
await ui.evaluate(() => { const s = JSON.parse(localStorage.getItem('validus-v1')); s.logs['2|0'].startedAt = Date.now() - 5 * 3600000; s.logs['2|0'].lastAt = Date.now() - 4 * 3600000; localStorage.setItem('validus-v1', JSON.stringify(s)); });
await ui.reload();
ok((await ui.locator('.card.sess .sess-clock').textContent()) === '60 min', 'a session finished hours ago shows its length (60 min)');
// Setup: keep the screen on, and no theme choice without the dark look
await tapTab(ui, 'setup');
ok(await ui.locator('#in-awake').isChecked(), 'keeping the screen on is on by default');
ok(await ui.locator('#in-theme').count() === 0, 'the plain build has no theme choice (the look brings it)');
await ui.locator('#in-awake').uncheck();
ok((await st3(ui)).settings.keepAwake === false, 'and it can be turned off');
// history comes in the order of the plan
await tapTab(ui, 'progress');
const histNames = await ui.locator('section:has(h2:text("Movement history")) tbody tr td:first-child').allTextContents();
ok(histNames.indexOf('Squat') < histNames.indexOf('Romanian deadlift'), 'movement history is in the order of the plan (' + histNames.join(', ') + ')');
await ui.close();

console.log('Plan review: swaps and a running block');
// a swap takes the plan's own range for the exercise coming in
const sw3 = await newPage();
await sw3.goto(V3);
await sw3.click('[data-action="begin-block"]');
const lat = '.card.slot[data-slot="a4"]';
ok((await sw3.locator(lat + ' .slot-meta').textContent()).includes('3 × 15–20'), 'Day 1 cable lateral raise is 3 × 15-20');
await sw3.locator(lat + ' details.info summary').click();
await sw3.locator(lat + ' [data-action="swap-open"]').click();
await sw3.locator(lat + ' .swap-select').selectOption('DB lateral raise');
await sw3.locator(lat + ' [data-action="swap-today"]').click();
await sw3.waitForTimeout(200);
const swMeta = await sw3.locator(lat + ' .slot-meta').textContent();
ok((await sw3.locator(lat).getAttribute('data-movement')) === 'DB lateral raise' && swMeta.includes('3 × 12–20'), 'a swap takes the plan\'s own range for the exercise coming in: the DB lateral raise\'s 12-20, not the cable one\'s 15-20 (' + swMeta + ')');
ok((await sw3.locator(lat + ' details.info').textContent()).includes('big jump on a light weight'), 'and its note');
await sw3.close();


console.log('Each exercise carries its own rep scheme');
const sc = await newPage();
await sc.goto(V3);
await sc.click('[data-action="begin-block"]');
// a swap to an exercise the plan does not have takes the library's scheme for it
const a4 = '.card.slot[data-slot="a4"]';
await sc.locator(a4 + ' details.info summary').click();
await sc.locator(a4 + ' [data-action="swap-open"]').click();
await sc.locator(a4 + ' .swap-select').selectOption('Arnold press');
await sc.locator(a4 + ' [data-action="swap-today"]').click();
await sc.waitForTimeout(200);
ok((await sc.locator(a4 + ' .slot-meta').textContent()).includes('3 × 8–12') && !(await sc.locator(a4 + ' .slot-meta').textContent()).includes('RIR'), 'a lateral raise swapped for an Arnold press takes the press\'s 8-12 (no RIR shown), not 15-20');
// Block: picking a different exercise brings its scheme into that week
await sc.evaluate(() => document.getElementById('tab-block').click());
await sc.click('[data-action="block-all"][data-mode="expand"]');
await sc.locator('.card.slotedit[data-slot="a5"] .s-move').selectOption('Lat pulldown');
await sc.waitForTimeout(200);
const blk = (await st3(sc)).programme.weekOverrides[1]['Day 1'].slots.a5;
ok(blk.movement === 'Lat pulldown' && blk.reps === 8 && blk.repsTop === 12 && blk.rir === 1, 'changing the exercise in Block gives that week the new exercise\'s 8-12, not the old 12-15');
ok((await sc.locator('.card.slotedit[data-slot="a5"] .s-reps').inputValue()) === '8' && (await sc.locator('.card.slotedit[data-slot="a5"] .s-reps-top').inputValue()) === '12', 'and the boxes show it');
// changing a range by hand still sticks
await sc.locator('.card.slotedit[data-slot="a5"] .s-reps-top').fill('10');
await sc.locator('.card.slotedit[data-slot="a5"] .s-reps-top').press('Tab');
ok((await st3(sc)).programme.weekOverrides[1]['Day 1'].slots.a5.repsTop === 10, 'a range typed in Block is kept');
await sc.close();


console.log('Reps in the Library');
const lb = await newPage();
await lb.goto(V3);
await lb.click('[data-action="begin-block"]');
await tapTab(lb, 'library');
const repsRow = (n) => lb.locator(`.lib-reps-row[data-movement="${n}"]`);
const ph = async (n) => [await repsRow(n).locator('.lib-lo').getAttribute('placeholder'), await repsRow(n).locator('.lib-hi').getAttribute('placeholder')].join('/');
ok((await ph('DB hammer curl')) === '10/15' && (await repsRow('DB hammer curl').locator('xpath=..').locator('.reps-src').textContent()) === 'from the plan', 'Library lists each exercise\'s reps: the hammer curl\'s 10-15, from the plan');
ok((await ph('Arnold press')) === '8/12' && (await repsRow('Arnold press').locator('xpath=..').locator('.reps-src').textContent()) === 'from the library', 'an exercise not in the plan shows the library\'s scheme (Arnold press 8-12)');
ok((await lb.locator('.lib-rir').count()) === 0, 'and no RIR box: a range progresses on reps alone');
ok((await repsRow('Front plank').locator('xpath=..').locator('.reps-src').textContent()).startsWith('no scheme'), 'a timed exercise says it has none');
// your own scheme, written through the plan
await lb.evaluate(() => {   // a week you set by hand in Block: kept
  const s = JSON.parse(localStorage.getItem('validus-v1'));
  s.programme.weekOverrides = { 5: { 'Day 2': { slots: { a5: { reps: 9, repsTop: 11 } } } } };
  localStorage.setItem('validus-v1', JSON.stringify(s));
});
await lb.reload();
await repsRow('DB hammer curl').locator('.lib-lo').fill('8');
await repsRow('DB hammer curl').locator('.lib-hi').fill('12');
await repsRow('DB hammer curl').locator('.lib-hi').dispatchEvent('change');
await lb.waitForTimeout(200);
let lst = await st3(lb);
ok(JSON.stringify(lst.movementSchemes['DB hammer curl']) === '[8,12,1]', 'typing 8 to 12 saves it against the exercise, keeping its RIR');
const hc = lst.programme.days.find(d => d.name === 'Day 2').slots.find(x => x.id === 'a5');
ok(hc.reps === 8 && hc.repsTop === 12, 'and the plan\'s hammer curl is now 8-12');
ok(lst.programme.weekOverrides[5]['Day 2'].slots.a5.reps === 9, 'except a week you set by hand');
ok((await repsRow('DB hammer curl').locator('xpath=..').locator('.reps-src').textContent()) === 'set by you', 'and the Library says it is yours');
await tapTab(lb, 'block');
await lb.click('[data-action="block-day"][data-day="1"]');
ok((await lb.locator('.card.slotedit[data-slot="a5"] .sum-meta').textContent()).includes('3 × 8–12'), 'Block shows it');
// a scheme of your own goes with the exercise into another slot
await tapTab(lb, 'library');
await repsRow('Machine lateral raise').locator('.lib-lo').fill('10');
await repsRow('Machine lateral raise').locator('.lib-hi').fill('15');
await repsRow('Machine lateral raise').locator('.lib-hi').dispatchEvent('change');
await tapTab(lb, 'today');
await lb.locator('.card.slot[data-slot="a4"] details.info summary').click();
await lb.locator('.card.slot[data-slot="a4"] [data-action="swap-open"]').click();
await lb.locator('.card.slot[data-slot="a4"] .swap-select').selectOption('Machine lateral raise');
await lb.locator('.card.slot[data-slot="a4"] [data-action="swap-today"]').click();
await lb.waitForTimeout(200);
ok((await lb.locator('.card.slot[data-slot="a4"] .slot-meta').textContent()).includes('3 × 10–15'), 'your own scheme goes with the exercise when it is swapped in (10-15)');
ok(!(await lb.locator('.card.slot[data-slot="a4"] .slot-meta').textContent()).includes('RIR'), 'with no RIR on the card');
ok(!(await lb.locator('.card.slot[data-slot="a4"] .ed-target').first().textContent()).includes('RIR'), 'or in the set\'s target');
// clearing it goes back, in the plan too
await tapTab(lb, 'library');
for (const c of ['.lib-lo', '.lib-hi']) { await repsRow('DB hammer curl').locator(c).fill(''); }
await repsRow('DB hammer curl').locator('.lib-hi').dispatchEvent('change');
lst = await st3(lb);
const hc2 = lst.programme.days.find(d => d.name === 'Day 2').slots.find(x => x.id === 'a5');
ok(!lst.movementSchemes['DB hammer curl'] && hc2.reps === 10 && hc2.repsTop === 15, 'clearing the boxes goes back to the plan\'s 10-15, in the plan too');
// a top below the bottom is refused
await repsRow('Cable curl').locator('.lib-lo').fill('15');
await repsRow('Cable curl').locator('.lib-hi').fill('10');
await repsRow('Cable curl').locator('.lib-hi').dispatchEvent('change');
ok(!(await st3(lb)).movementSchemes['Cable curl'], 'a top that is not above the bottom is refused');
await lb.close();

// ---------------------------------------------------------------- protecting what is stored
console.log('Protecting stored data');
// a page whose confirm boxes we answer ourselves
const guarded = async (init) => {
  const ctx = await browser.newContext({ acceptDownloads: true });
  if (init) { await ctx.addInitScript(init); }
  const pg = await ctx.newPage();
  pg.on('pageerror', e => { throw new Error('Page error: ' + e.message); });
  pg.asked = []; pg.answer = true;
  pg.on('dialog', d => { pg.asked.push(d.message()); return pg.answer ? d.accept() : d.dismiss(); });
  await pg.goto(V3);
  await pg.click('[data-action="begin-block"]');
  return pg;
};
const typeDraft = (pg, sel, i, kg, reps) => pg.evaluate(([q, i, k, r]) => {
  const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  set(document.querySelector(q + ` .in-kg[data-i="${i}"]`), k); set(document.querySelector(q + ` .in-reps[data-i="${i}"]`), r);
}, [sel, i, String(kg), String(reps)]);

// drafts survive a tab switch, and Finish warns before dropping them
const dp = await guarded();
await logOne(dp, A1, 0, 40, 10);
await typeDraft(dp, A1, 1, 42.5, 9);
await tapTab(dp, 'block'); await tapTab(dp, 'today');
ok((await dp.locator(A1 + ' .in-reps[data-i="1"]').inputValue()) === '9' && (await dp.locator(A1 + ' .in-kg[data-i="1"]').inputValue()) === '42.5', 'a set typed but not logged is still there after switching tabs');
ok((await dp.locator(A1 + ' .setcell').nth(1).getAttribute('class')).includes('draft'), 'still as a draft, not a logged set');
ok(!((await st3(dp)).logs['1|0'].slots.a1.sets[1]), 'and still not in the log');
dp.answer = false;
await dp.click('[data-action="finish-session"]');
ok(dp.asked.some(m => m.includes('1 set is typed but not logged')), 'Finish warns that a typed set is not logged');
ok((await st3(dp)).cursor.day === 0 && (await dp.locator(A1 + ' .in-reps[data-i="1"]').inputValue()) === '9', 'saying no stays on the session with the draft intact');
dp.answer = true;
await dp.click('[data-action="finish-session"]');
ok((await st3(dp)).cursor.day === 1, 'saying yes finishes');
await dp.click('#sess-summary [data-summary-close]');
await dp.click('[data-action="skip-back"]');
ok((await dp.locator(A1 + ' .in-reps[data-i="1"]').inputValue()) === '', 'and the draft was dropped, as the warning said');
// a week with something logged asks for a backup (it used to wait for a Realization week)
ok(await dp.locator('#tab-setup .backup-dot').count() === 1, 'a logged week 1 puts the backup dot on Setup');
await tapTab(dp, 'setup');
ok((await dp.locator('.backup-banner').textContent()).includes('Week 1 is logged but not backed up'), 'and Setup says week 1 is not backed up');
const dl1 = dp.waitForEvent('download');
await dp.click('.card [data-action="export"]');
ok(/^validus-v1-\d{4}-\d{2}-\d{2}\.json$/.test((await dl1).suggestedFilename()), 'Export saves a backup file named for Validus v1 (' + (await dl1).suggestedFilename() + ')');
ok(await dp.locator('#tab-setup .backup-dot').count() === 0, 'and the reminder goes');
ok(/keep the app's data|keep a backup/.test(await dp.locator('#storage-status').textContent()), 'Setup says whether the browser has agreed to keep the data');
// Reset: in a section of its own, a backup first, and undoable
ok(await dp.locator('section:has(h2:text("Data")) [data-action="reset"]').count() === 0 && await dp.locator('.danger-zone [data-action="reset"]').count() === 1, 'Reset is in a section of its own, not next to Export');
dp.asked.length = 0;
const dl2 = dp.waitForEvent('download');
await dp.click('.danger-zone [data-action="reset"]');
ok(/^validus-v1-before-reset-\d{4}-\d{2}-\d{2}\.json$/.test((await dl2).suggestedFilename()), 'Reset saves a backup first (' + (await dl2).suggestedFilename() + ')');
ok(JSON.parse(await readFile(await (await dl2).path(), 'utf8')).logs['1|0'].slots.a1.sets[0].reps === 10, 'holding what was logged');
ok(dp.asked[0].includes('A backup file is saved first'), 'after saying so');
ok(Object.keys((await st3(dp)).logs).length === 0 && (await st3(dp)).started === false, 'then everything is wiped');
ok(await dp.locator('.undo-banner').isVisible(), 'and an Undo is offered');
await dp.click('[data-action="undo-replace"]');
ok((await st3(dp)).logs['1|0'].slots.a1.sets[0].reps === 10 && (await st3(dp)).started !== false, 'Undo brings the block back');
ok(await dp.locator('.undo-banner').count() === 0, 'and the banner goes');
// Import: what was there can be brought back
const other = JSON.stringify(Object.assign(await st3(dp), { logs: {} }));
await tapTab(dp, 'setup');
await dp.locator('#import-file').setInputFiles({ name: 'other.json', mimeType: 'application/json', buffer: Buffer.from(other) });
await toastHas(dp, 'Imported');
ok(Object.keys((await st3(dp)).logs).length === 0 && (await dp.locator('.undo-banner').textContent()).includes('replaced by the imported file'), 'an import that replaces logged data offers an Undo');
await dp.click('[data-action="undo-replace"]');
ok((await st3(dp)).logs['1|0'].slots.a1.sets[0].reps === 10, 'which brings it back');
await dp.locator('#import-file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"lifts":[],"programme":null}') });
await toastHas(dp, 'Import failed');
ok((await st3(dp)).logs['1|0'].slots.a1.sets[0].reps === 10, 'a bad file changes nothing');
await dp.close();

// on a phone the backup goes to the Share sheet, and counts only if it was really shared
const shareStub = (ok) => `navigator.canShare = () => true; window.__shared = []; navigator.share = (d) => { window.__shared.push(d.files[0].name); return ${ok ? 'Promise.resolve()' : "Promise.reject(Object.assign(new Error('x'), { name: 'AbortError' }))"}; };`;
const sh = await guarded(shareStub(true));
await logOne(sh, A1, 0, 40, 10);
await tapTab(sh, 'setup');
await sh.click('.card [data-action="export"]');
await toastHas(sh, 'Backup saved');
ok(/\.json$/.test((await sh.evaluate(() => window.__shared))[0]) && !!(await st3(sh)).lastExportAt, 'where files can be shared, Export opens the Share sheet with the backup file');
await sh.close();
const sh2 = await guarded(shareStub(false));
await logOne(sh2, A1, 0, 40, 10);
await tapTab(sh2, 'setup');
await sh2.click('.card [data-action="export"]');
await toastHas(sh2, 'No backup was saved');
ok(!(await st3(sh2)).lastExportAt && await sh2.locator('#tab-setup .backup-dot').count() === 1, 'a cancelled Share sheet is not counted as a backup');
// Reset with the Share sheet cancelled asks before wiping without a backup
sh2.answer = false; sh2.asked.length = 0;
let first = true;
sh2.removeAllListeners('dialog');
sh2.on('dialog', d => { sh2.asked.push(d.message()); if (first) { first = false; return d.accept(); } return d.dismiss(); });
await sh2.click('.danger-zone [data-action="reset"]');
await toastHas(sh2, 'Nothing was reset');
ok(sh2.asked[1] === 'No backup was saved. Reset anyway?' && Object.keys((await st3(sh2)).logs).length === 1, 'Reset without a saved backup asks again, and No leaves everything alone');
await sh2.close();

// ---------------------------------------------------------------- section buttons
console.log('Section buttons on the long tabs');
{
  const sn = await newPage();
  await sn.goto(V3);
  await sn.click('[data-action="begin-block"]');
  await tapTab(sn, 'today');
  ok(await sn.locator('.subnav').count() === 0, 'Today has no section row: it is one session');
  await tapTab(sn, 'library');
  const libNav = await sn.locator('.subnav button').allTextContents();
  ok(libNav[0] === 'Exercise library' && libNav.includes('Horizontal Push') && libNav.includes('Power') && libNav.length === 13, 'Library: a button for every muscle group (' + libNav.length + ')');
  ok(await sn.locator('.subnav').evaluate(el => getComputedStyle(el).position) === 'sticky', 'and the row stays at the top as you scroll');
  await sn.click('.subnav [data-subnav="12"]');
  await sn.waitForTimeout(400);
  const top = await sn.locator('[data-sec="12"]').evaluate(el => el.getBoundingClientRect().top);
  ok(top > 0 && top < 140, 'a tap goes straight to that section, just under the row (' + Math.round(top) + 'px)');
  ok((await sn.locator('.subnav button.on').textContent()) === 'Power', 'and lights its button');
  await tapTab(sn, 'setup');
  ok(await sn.evaluate(() => scrollY) === 0, 'another tab opens at its top, not where the last one was scrolled to');
  const setNav = await sn.locator('.subnav button').allTextContents();
  ok(['1RM calculator', 'Training maxes', 'Weight jumps', 'Bar and plates', 'Rest timer', 'Data', 'Reset'].every(x => setNav.includes(x)), 'Setup: every settings section (' + setNav.join(', ') + ')');
  await tapTab(sn, 'block');
  const blockNav = await sn.locator('.subnav button').allTextContents();
  ok(blockNav[0] === 'Week & day' && blockNav.includes('Romanian deadlift') && blockNav[blockNav.length - 1] === 'Sets by group', 'Block: the week and day, each exercise of the day, and the sets by group');
  await tapTab(sn, 'progress');
  const progNav = await sn.locator('.subnav button').allTextContents();
  ok(progNav[0] === 'Training maxes' && progNav.includes('Sets this week'), 'Progress: the training maxes and every card below (' + progNav.join(', ') + ')');
  const order = () => sn.evaluate(() => [...document.querySelector('#app main').children].slice(0, 2).map(e => e.matches('.seg[role="tablist"]') ? 'switch' : e.className).join(' then '));
  ok((await order()) === 'switch then subnav', 'the view switch comes first and the sections sit under it (' + await order() + ')');
  await sn.click('[data-action="prog-view"][data-view="amrap"]');
  const amrapNav = await sn.locator('.subnav button').allTextContents();
  ok(amrapNav.join('|') === 'What your AMRAP buys|Training max', 'AMRAP & ledger has its own section buttons (' + amrapNav.join(', ') + ')');
  ok((await order()) === 'switch then subnav', 'laid out the same way as Climb');
  const segs = await sn.evaluate(() => {
    const a = document.querySelector('.seg[role="tablist"] button'), b = document.querySelector('.subnav button');
    return [a, b].map(x => getComputedStyle(x)).map(c => [c.minHeight, c.fontSize, c.borderTopLeftRadius].join(' '));
  });
  ok(segs[0] === segs[1], 'the section buttons are the same segmented control as the switch (' + segs.join(' / ') + ')');
  await sn.click('.subnav [data-subnav="1"]');
  await sn.waitForTimeout(500);
  ok((await sn.locator('.subnav button.on').textContent()) === 'Training max', 'a tap there goes to the ledger and lights its button');
  await sn.click('[data-action="prog-view"][data-view="climb"]');
  await sn.close();
}

// ---------------------------------------------------------------- the December additions
console.log('Readiness, pinned notes, Clear exercise, Copy session');
{
  const ctx = await browser.newContext();
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const rd = await newPage(ctx);
  await rd.goto(V3);
  await rd.click('[data-action="begin-block"]');
  ok(await rd.locator('.card.ready .ready-open').count() === 1 && await rd.locator('.card.ready .ready-b').count() === 0, 'before the session there is one line, and the questions are behind it');
  await rd.click('[data-action="ready-open"]');
  ok(await rd.locator('.card.ready').count() === 1 && (await rd.locator('.card.ready h2').textContent()) === 'How are you today?', 'Today asks how you are before the session');
  ok(await rd.locator('.card.ready .ready-b').count() === 20, 'four questions, 1 to 5 each');
  for (const [q, v] of [['sleep', 2], ['stress', 1], ['sore', 3]]) { await rd.click(`[data-action="ready"][data-q="${q}"][data-v="${v}"]`); }
  ok(await rd.locator('.card.ready .ready-b[aria-pressed="true"]').count() === 3 && await rd.locator('.ready-line').count() === 0, 'it stays open until all four are in');
  await rd.click('[data-action="ready"][data-q="drive"][data-v="2"]');
  ok((await rd.locator('.ready-line').innerText()).includes('2') && (await rd.locator('.ready-line b').textContent()) === '2', 'then folds to one line with the score (2 / 5)');
  ok(await rd.locator('.ready-low').count() === 1, 'a low score says the plan stands and to go by the reps in reserve');
  let s = await st3(rd);
  ok(s.readiness && s.readiness['1|1|0'] && s.readiness['1|1|0'].sleep === 2, 'it is stored by cycle, week and day');
  ok(!(s.logs['1|0'] && (s.logs['1|0'].date || s.logs['1|0'].readiness)), 'and is not in the session log, so the session does not count as trained');
  await rd.click('[data-action="ready-edit"]');
  await rd.click('[data-action="ready"][data-q="sleep"][data-v="4"]');
  ok(await rd.locator('[data-action="ready-done"]').count() === 1, 'Change reopens it, with Done');
  await rd.click('[data-action="ready-done"]');
  ok((await rd.locator('.ready-line b').textContent()) === '2.5', 'and the score follows the change');

  // pinned note
  const a1 = rd.locator('.card.slot[data-slot="a1"]');
  ok(await a1.locator('.pin-note').isHidden(), 'no pinned note shows until one is written');
  await a1.locator('details.info summary').click();
  await a1.locator('.pin-in').fill('Grip just outside the knees');
  await a1.locator('.pin-in').press('Tab');
  ok((await a1.locator('.pin-note').innerText()).includes('Grip just outside the knees') && await a1.locator('.pin-note').isVisible(), 'a pinned note shows on the card');
  s = await st3(rd);
  ok(s.movementNotes['romanian deadlift'] === 'Grip just outside the knees', 'and is kept with the exercise, by name');
  await tapTab(rd, 'block'); await tapTab(rd, 'today');
  ok((await rd.locator('.card.slot[data-slot="a1"] .pin-note').innerText()).includes('Grip just outside'), 'it is still there after a re-render');

  // clear exercise
  const clearEx = async () => {
    const d = a1.locator('details.info');
    if ((await d.getAttribute('open')) === null) { await d.locator('summary').click(); }
    await a1.locator('[data-action="clear-exercise"]').click();
  };
  ok(await a1.locator('[data-action="clear-exercise"]').count() === 1, 'More has Clear exercise');
  await clearEx();
  ok(await toastHas(rd, 'Nothing logged for Romanian deadlift yet'), 'with nothing logged it says so');
  for (let i = 0; i < 3; i++) {
    await a1.locator('.in-kg[data-i="' + i + '"]').fill('60');
    await a1.locator('.in-reps[data-i="' + i + '"]').fill('12');
  }
  s = await st3(rd);
  ok(s.logs['1|0'].slots.a1.sets.length === 3, 'three sets logged');
  const bumpBefore = s.logs['1|0'].slots.a1.bump;
  ok(bumpBefore && bumpBefore.to > 60, 'the top of the range on every set earned the weight increase (' + (bumpBefore && bumpBefore.to) + ')');
  const w2 = () => rd.evaluate(() => {
    const st = JSON.parse(localStorage.getItem('validus-v1'));
    const ov = (st.programme.weekOverrides || {})['2'];
    const d = ov && (ov['Day 1'] || ov[Object.keys(ov)[0]]);
    const a = d && d.slots && d.slots.a1;
    return a && a.load ? a.load.kg : null;
  });
  ok(await w2() === bumpBefore.to, 'week 2 holds the raised weight');
  await clearEx();
  ok(await a1.locator('.setcell.done').count() === 0, 'Clear exercise empties every set of it');
  s = await st3(rd);
  ok(!s.logs['1|0'] || !s.logs['1|0'].slots.a1, 'and takes it out of the log');
  ok(await w2() !== bumpBefore.to, 'the weight increase is taken back from the weeks to come');
  ok(await rd.locator('#clear-undo:not([hidden])').count() === 1, 'an Undo is offered');
  await rd.click('#clear-undo [data-action="clear-undo"]');
  ok(await rd.locator('.card.slot[data-slot="a1"] .setcell.done').count() === 3, 'Undo brings the sets back');
  s = await st3(rd);
  ok(s.logs['1|0'].slots.a1.bump && s.logs['1|0'].slots.a1.bump.to === bumpBefore.to && await w2() === bumpBefore.to, 'and the increase they earned');

  // copy session
  await rd.click('[data-action="finish-session"]');
  ok((await rd.locator('#sess-summary').innerText()).includes('Readiness'), 'the summary shows readiness');
  await rd.click('[data-copy-session]');
  ok(await toastHas(rd, 'Session copied'), 'Copy for coaching copies the session');
  const txt = await rd.evaluate(() => navigator.clipboard.readText());
  ok(txt.startsWith('Week 1 · Day 1 · Accumulation'), 'as plain text, headed by the week and day');
  ok(txt.includes('Readiness (5 = good): sleep 4/5, stress 1/5, soreness 3/5, motivation 2/5 (score 2.5/5)'), 'with readiness');
  ok(txt.includes('Romanian deadlift (3 × 8-12): 60×12, 60×12, 60×12'), 'and every set done');
  await rd.close();
  await ctx.close();
}

console.log('Bars pinned to what is visible (iOS keyboard bug)');
{
  const vp = await newPage();
  await vp.goto(V3);
  await vp.click('[data-action="begin-block"]');
  ok(await vp.evaluate(() => getComputedStyle(document.querySelector('.tabs')).bottom) === '0px', 'the tab bar sits at the bottom when Safari behaves');
  // Safari leaving the visible part offset after the keyboard closes, as iOS 26 can.
  await vp.evaluate(() => {
    const f = new EventTarget(); f.height = innerHeight; f.offsetTop = 250; f.offsetLeft = 0; f.scale = 1;
    Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => f });
    window.dispatchEvent(new Event('scroll'));
  });
  await vp.waitForTimeout(100);
  ok(await vp.evaluate(() => getComputedStyle(document.querySelector('.tabs')).bottom) === '-250px', 'with the view left offset, the tab bar follows it down to the visible bottom');
  ok(await vp.evaluate(() => document.documentElement.style.getPropertyValue('--vv-t')) === '250px', 'and the rest timer at the top is moved to the visible top');
  await vp.evaluate(() => { window.visualViewport.offsetTop = 0; window.dispatchEvent(new Event('scroll')); });
  await vp.waitForTimeout(100);
  ok(await vp.evaluate(() => getComputedStyle(document.querySelector('.tabs')).bottom) === '0px', 'and goes back once Safari puts it right');
  await vp.close();
}



// ---------------------------------------------------------------- days and session length
console.log('A new training max is offered');
{
  const am = await newPage();
  await am.goto(V3);
  await am.click('[data-action="begin-block"]');
  const goAm = async (w, d) => { await am.evaluate(([w, d]) => { const s = JSON.parse(localStorage.getItem('validus-v1')); s.cursor = { week: w, day: d }; s.ui.tab = 'today'; localStorage.setItem('validus-v1', JSON.stringify(s)); }, [w, d]); await am.reload(); };
  const logMain = (extra) => am.evaluate((extra) => document.querySelectorAll('.card.slot.main').forEach(c => c.querySelectorAll('.editor').forEach(ed => {
    const el = ed.querySelector('.in-reps'); el.value = Number(ed.dataset.treps) + (ed.dataset.amrap === '1' ? extra : 0);
    el.dispatchEvent(new Event('input', { bubbles: true })); ed.querySelector('[data-action="log-set"]').click();
  })), extra);
  await goAm(2, 0); await logMain(3);
  await am.click('[data-action="finish-session"]');
  ok(!(await am.locator('#sess-summary .sum-tm').isVisible()), 'an ordinary week offers none');
  await goAm(3, 0); await logMain(3);
  ok(await am.locator('.tm-card').count() === 0, 'nor does Today while that session is still open: the set could be corrected');
  await am.click('[data-action="finish-session"]');
  const rows = am.locator('#sess-summary .tm-due');
  const inc = (await st3(am)).lifts.find(l => l.name === 'Squat').inc;
  ok((await rows.count()) === 2 && (await rows.first().innerText()).replace(/\s+/g, ' ').includes('Squat 155 → ' + (155 + 3 * inc)), 'finishing a Realization session offers both: ' + (await rows.first().innerText()).replace(/\s+/g, ' '));
  ok((await am.locator('.tm-card .tm-due').count()) === 2, 'and Today offers them too, if the summary is closed first');
  await rows.first().locator('button').click();
  let as = await st3(am);
  ok(as.lifts.find(l => l.name === 'Squat').tm === 155 + 3 * inc && as.trackerBase['0|Squat'] === 155, 'one tap applies it, the same as the ledger');
  ok((await am.locator('#sess-summary .tm-due').first().innerText()).includes('applied') && (await am.locator('#sess-summary .tm-due button').count()) === 1, 'the summary says so, and the other is still there');
  ok((await am.locator('.tm-card .tm-due').count()) === 1, 'Today drops the one applied');
  await am.evaluate(() => document.querySelector('#sess-summary').remove());
  await am.click('[data-action="tm-later"]');
  ok((await am.locator('.tm-card').count()) === 0 && (await st3(am)).lifts.find(l => l.name === 'Overhead press').tm === 65, 'Not now puts it away and changes nothing');
  await am.reload();
  ok((await am.locator('.tm-card').count()) === 0, 'and it stays away');
  await am.setViewportSize({ width: 390, height: 844 });
  await tapTab(am, 'progress');
  await am.click('[data-action="prog-view"][data-view="amrap"]');
  const box = await am.locator('.ledger [data-action="apply-tm"][data-lift="Overhead press"]').first().boundingBox();
  ok(box.x >= 0 && box.x + box.width <= 390, 'the ledger still has it, with Apply on the screen of a phone (' + Math.round(box.x) + ' to ' + Math.round(box.x + box.width) + ' of 390)');
  // The calculator reads the same all-out set, so using it settles the offer instead of adding to it.
  await am.evaluate(() => { const s = JSON.parse(localStorage.getItem('validus-v1')); delete s.tmLater; s.cursor = { week: 3, day: 1 }; s.ui.tab = 'today'; localStorage.setItem('validus-v1', JSON.stringify(s)); });
  await am.reload();
  ok((await am.locator('.tm-card .tm-due').count()) === 1, 'the press is on offer again');
  await tapTab(am, 'setup');
  const pressBox = am.locator('.in-tm[data-i="' + (await st3(am)).lifts.findIndex(l => l.name === 'Overhead press') + '"]');
  await pressBox.fill('70'); await pressBox.press('Tab');
  await tapTab(am, 'today');
  ok((await am.locator('.tm-card').count()) === 0, 'a training max set by hand settles it: the same set is not added twice');
  await am.close();
}

console.log('Block and Setup save themselves');
{
  const sv = await newPage();
  await sv.goto(V3);
  await sv.click('[data-action="begin-block"]');
  await tapTab(sv, 'block');
  await sv.selectOption('#block-week', '9');
  await sv.click('[data-action="block-day"][data-day="2"]');
  await tapTab(sv, 'today');
  await tapTab(sv, 'block');
  ok((await sv.inputValue('#block-week')) === '1' && (await st3(sv)).ui.blockDay === 0, 'Block opens on the session being trained, not where it was left');
  ok((await sv.locator('.block-state').textContent()).startsWith('This is your next session.'), 'and says so');
  ok((await sv.locator('[data-action="save-slots"]').count()) === 0, 'there is no Save button to miss');
  const card = sv.locator('.card.slotedit[data-slot="a1"]');
  const volBefore = await sv.locator('.block-vol').textContent();
  await card.locator('.s-sets').fill('5');
  await card.locator('.s-sets').press('Tab');
  const wk1 = (await st3(sv)).programme.weekOverrides[1]['Day 1'].slots;
  ok(wk1.a1.sets === 5, 'a changed box is saved');
  ok(Object.keys(wk1).join() === 'a1', 'and only that exercise: the others are not pinned to this week');
  ok((await card.locator('.sum-load').textContent()).startsWith('5 × ') && (await sv.locator('.block-vol').textContent()) !== volBefore, 'the summary and the sets by group follow');
  // iOS can keep the focus in the box when a button is tapped: no change event comes first.
  await sv.evaluate(() => {
    const el = document.querySelector('.card.slotedit[data-slot="a2"] .s-sets');
    el.value = '4'; el.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#tab-setup').click();
  });
  ok((await st3(sv)).programme.weekOverrides[1]['Day 1'].slots.a2.sets === 4, 'an edit still in its box is saved when a tab is tapped');
  await sv.fill('#in-bw', '91');
  await sv.press('#in-bw', 'Tab');
  ok((await st3(sv)).settings.bodyweight === 91 && (await sv.locator('#nutrition-out').textContent()).includes('182 – 200 g/day'), 'Setup saves a box as it is changed, and the protein target follows');
  await sv.fill('#in-bw', '');
  await sv.press('#in-bw', 'Tab');
  ok((await st3(sv)).settings.bodyweight === 91 && (await sv.inputValue('#in-bw')) === '91', 'a box left blank goes back to what it was');
  ok((await sv.locator('#save-setup').count()) === 0, 'and Setup has no Save button either');
  await sv.close();
}

console.log('Finding an exercise in the Library');
{
  const lq = await newPage();
  await lq.goto(V3);
  await lq.click('[data-action="begin-block"]');
  await tapTab(lq, 'library');
  ok((await lq.locator('.lib-count').textContent()) === '142 exercises' && (await lq.locator('.lib-body:visible').count()) === 0, 'every exercise is one line');
  await lq.fill('#lib-q', 'CHEST dumb');
  const names = await lq.locator('.lib-item:visible .lib-name').allTextContents();
  ok(names.length > 1 && names.length < 10 && names.every(n => /DB|dumbbell/i.test(n)), 'a search by muscle and kit (' + names.join(', ') + ')');
  ok((await lq.locator('.lib-count').textContent()) === names.length + ' of 142 exercises' && !(await lq.locator('.subnav').isVisible()), 'with a count, and no buttons to groups that are hidden');
  await lq.locator('.lib-item:visible .lib-head').first().click();
  ok((await lq.locator('.lib-body:visible').count()) === 1, 'a tap opens it');
  await lq.locator('.lib-item:visible .lib-inc').first().fill('1.5');
  ok((await lq.locator('.lib-item:visible .lib-meta').first().textContent()).includes('+1.5 kg'), 'its line follows a change');
  await tapTab(lq, 'today'); await tapTab(lq, 'library');
  ok((await lq.inputValue('#lib-q')) === 'CHEST dumb' && (await lq.locator('.lib-item:visible').count()) === names.length, 'the search is still there after another tab');
  await lq.fill('#lib-q', 'zzz');
  ok((await lq.locator('.lib-count').textContent()).startsWith('Nothing found'), 'and nothing found says what to do');
  await lq.close();
}

console.log('Setting up in pounds');
{
  const pd = await newPage();
  pd.ownPlan = true;
  await pd.goto(V3);
  await pd.fill('#wiz-bw', '80');
  await pd.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...(await st3(pd)), started: true })) });
  await pd.waitForSelector('.card.slot');
  ok((await st3(pd)).started, 'a backup from another phone can be brought in on the first step');
  await pd.evaluate(() => localStorage.clear()); await pd.reload();
  await pd.fill('#wiz-bw', '80');
  await pd.click('[data-action="wiz-unit"][data-v="lb"]');
  ok((await pd.inputValue('#wiz-bw')) === '' && (await pd.locator('.wiz-bw').textContent()).includes('(lb)'), 'choosing pounds clears a bodyweight typed in kilograms');
  await pd.fill('#wiz-bw', '180');
  await pd.click('[data-action="wiz-next"]'); await pd.click('[data-action="wiz-next"]');
  for (const [n, v] of [['Squat', 315], ['Overhead press', 135], ['Bench press', 225], ['Deadlift', 405]]) { await pd.fill(`.nc-row[data-lift="${n}"] .nc-tm`, String(v)); }
  await pd.click('[data-action="begin-block"]');
  const ps = await st3(pd);
  ok(ps.started && ps.settings.unit === 'lb' && ps.settings.rounding === 5 && ps.settings.increments.dumbbell === 5 && ps.settings.bodyweight === 180, 'the block starts in pounds, with 5 lb rounding and pound jumps');
  ok(!('startTm' in ps) && !('bwSet' in ps) && !('wizStep' in ps.ui), 'and the set-up leaves nothing behind');
  await pd.close();
}

console.log('Training days and session length');
{
  const tp = await newPage();
  tp.ownPlan = true;
  await tp.goto(V3);
  await tp.fill('#wiz-bw', '83');
  await tp.click('[data-action="wiz-next"]');
  const segs = async sel => (await tp.locator(sel + ' button').allTextContents()).map(t => t.replace(/\s+/g, ' ').trim());
  const onSeg = async sel => (await tp.locator(sel + ' button.on').textContent()).replace(/\s+/g, ' ').trim();
  ok((await segs('.pp-days')).join('|') === '2 days|3 days|4 days' && (await onSeg('.pp-days')) === '3 days', 'step 2 asks for 2, 3 or 4 days, with 3 chosen');
  ok((await segs('.pp-mins')).join('|') === '60 min tight|75 min|90 min|No limit' && (await onSeg('.pp-mins')) === '75 min', '3 days: 60 (tight), 75, 90 or no limit, with 75 chosen');
  ok((await tp.locator('.pp-day').count()) === 3 && /about 74 min/.test(await tp.locator('.pp-day').first().textContent()), 'the preview shows each day and its time');
  ok(/Pec fly machine 3 × 12–15 \+ Rear delt machine/.test(await tp.locator('.pp-day').nth(1).textContent()), 'and the supersets it needs');
  await tp.click('[data-action="wiz-next"]');
  await tp.fill('.nc-row[data-lift="Squat"] .nc-tm', '130');
  await tp.click('[data-action="wiz-back"]');
  await tp.click('[data-action="plan-days"][data-v="2"]');
  ok((await segs('.pp-mins')).join('|') === '75 min|90 min', '2 days offer 75 or 90 only (two main lifts a day)');
  ok(/Squat \+ Bench press/.test(await tp.locator('.pp-day').first().textContent()) && /Deadlift \+ Overhead press/.test(await tp.locator('.pp-day').nth(1).textContent()), '2 days: squat and bench, then deadlift and press');
  await tp.click('[data-action="plan-days"][data-v="4"]');
  ok((await segs('.pp-mins')).join('|') === '45 min|60 min|75 min|90 min', '4 days fit every length');
  await tp.click('[data-action="plan-min"][data-v="45"]');
  await tp.click('[data-action="wiz-next"]');
  ok((await tmOf(tp, 'Squat')) === '130', 'a max already typed stays when the days and time change');
  await tp.click('[data-action="begin-block"]');
  let s4 = await st3(tp);
  ok(s4.settings.days === 4 && s4.settings.minutes === 45 && s4.programme.days.length === 4, 'Start block builds 4 days of 45 minutes');
  ok(s4.lifts.find(l => l.name === 'Squat').tm === 130, 'with the maxes from the card');
  ok(s4.programme.days.every(d => d.slots.filter(x => x.load.kind === 'wave').length === 1), 'one main lift a day');
  ok((await tp.locator('.sess-title').textContent()) === 'Squat day', 'Day 1 is squat day');
  const est = Number(((await tp.locator('.sess-est').textContent()).match(/\d+/) || [])[0]);
  ok(est > 0 && est <= 45, 'the session says about how long it takes (' + est + ' min)');
  await tapTab(tp, 'block');
  ok((await tp.locator('.daytab').count()) === 4 && /planned for 45/.test(await tp.locator('.block-fit').textContent()), 'Block has four days and says the time it is planned for');
  await tapTab(tp, 'today');

  // Short on time today: log a set of the RDL first, then ask for 30 minutes.
  const rdl = tp.locator('.card.slot[data-slot="rdl"]');
  await rdl.locator('.setcell').first().click();
  await rdl.locator('.editor:visible .in-kg').fill('80');
  await rdl.locator('.editor:visible [data-action="log-set"]').click();
  const cardsNow = async () => tp.evaluate(() => [...document.querySelectorAll('.card.slot')].map(c => c.dataset.slot));
  const before = await cardsNow();
  await tp.click('[data-action="short-open"]');
  ok((await tp.locator('[data-action="short-set"]').allTextContents()).join('|') === '30 min', 'Short on time offers the lengths shorter than the session');
  await tp.click('[data-action="short-set"][data-v="30"]');
  const after = await cardsNow();
  ok(after.length < before.length && after.includes('main') && after.includes('rdl'), 'a short session keeps the main lift and the exercise already started (' + after.join(', ') + ')');
  ok(/Left out today: .*Leg extension/.test(await tp.locator('.short-on').textContent()), 'and says what it left out');
  ok((await rdl.locator('.setcell.done').count()) === 1, 'the logged set is still logged');
  s4 = await st3(tp);
  ok(s4.short['1|1|0'] && s4.short['1|1|0'].mins === 30, 'it is kept for this session only');
  await tapTab(tp, 'block');
  ok(/Leg extension/.test(await tp.locator('.card.slotedit').allTextContents().then(t => t.join(' '))), 'Block still shows the plan in full');
  await tapTab(tp, 'today');
  await tp.click('[data-action="short-clear"]');
  ok((await cardsNow()).join() === before.join(), 'Back to the full session puts it all back');

  // Changing the length mid-block: this session has a set logged, so it keeps its plan.
  await tapTab(tp, 'setup');
  ok((await tp.locator('.training-time h2').textContent()) === 'Training days and time', 'Setup has the training days and time');
  ok((await segs('.tt-mins')).join('|') === '45 min|60 min|75 min|90 min', 'with the lengths for 4 days');
  await tp.click('[data-action="set-length"][data-v="75"]');
  await toastHas(tp, 'from week 1, Day 2');
  s4 = await st3(tp);
  ok(s4.settings.minutes === 75, 'the new length is saved');
  const pr4 = s4.programme;
  const offIn = (w, d) => Object.keys((((pr4.cuts[w] || {})[d] || {}).off) || {});
  ok(offIn(1, 'Day 1').length > 0, 'the session in progress keeps its 45-minute plan');
  ok(offIn(1, 'Day 2').length === 0 && offIn(2, 'Day 1').length === 0, 'and the sessions after it are fitted to 75');
  await tp.close();
}
{
  // Three days of 75: the plan from the review document, supersets included.
  const t3 = await newPage();
  t3.ownPlan = true;
  await t3.goto(V3);
  await t3.click('[data-action="begin-block"]');
  const ids = await t3.evaluate(() => [...document.querySelectorAll('.card.slot')].map(c => c.dataset.slot));
  ok(ids.join() === 'main,main2,a1,a2,a5', '3 days, 75 min, Day 1: squat, press, RDL, cable row and pulldown');
  await t3.click('[data-action="finish-session"]');
  await t3.waitForTimeout(300);
  await t3.evaluate(() => { const d = document.querySelector('#sess-summary'); if (d) { d.remove(); } });
  const pair = await t3.evaluate(() => [...document.querySelectorAll('.card.slot')].map(c => c.dataset.slot + (c.classList.contains('ss-a') ? ':A' : c.classList.contains('ss-b') ? ':B' : '')));
  ok(pair.includes('a1:A') && pair.includes('a3:B'), 'Day 2: the pec fly and rear delt machine are shown as a superset (' + pair.join(' ') + ')');
  await t3.close();
}

console.log(`\napp.e2e.mjs: ${checks} checks passed`);
await browser.close();
server.close();
