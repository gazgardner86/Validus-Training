// Bugs found in the December review, each driven in a browser the way it was found: a stored
// number, name or session time must never be changed by looking at, or saving, an old session.
import http from 'http';
import assert from 'assert';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const FILE = 'app.html', KEY = 'validus-v1', DAY2 = 'Day 2';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let checks = 0;
const ok = (c, m) => { assert.ok(c, m); checks++; console.log('  ✓ ' + m); };
const html = await readFile(path.join(root, ...FILE.split('/')), 'utf8');
const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(html); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const URL = `http://127.0.0.1:${server.address().port}/`;
let browser;
try { browser = await chromium.launch(); }
catch { browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }

const st = (p) => p.evaluate(k => JSON.parse(localStorage.getItem(k)), KEY);
const act = (p, a, x = '') => p.evaluate(([a, x]) => { const e = document.querySelector(`[data-action="${a}"]${x}`); if (!e) { return false; } e.click(); return true; }, [a, x]);
const tab = (p, t) => p.evaluate(t => document.querySelector('#tab-' + t).click(), t);
// Change the saved data, then open the app on it again.
const seed = async (p, body, arg) => {
  await p.evaluate(([k, f, a]) => { const s = JSON.parse(localStorage.getItem(k)); (new Function('s', 'a', f))(s, a); localStorage.setItem(k, JSON.stringify(s)); }, [KEY, body, arg]);
  await p.reload();
};
const go = (p, w, d) => seed(p, "s.cursor={week:a[0],day:a[1]};s.ui.tab='today'", [w, d]);
const kg = (p, slot) => p.evaluate(s => document.querySelector(`.card.slot[data-slot="${s}"] .in-kg`).value, slot);
const logSet = (p, slot, i, w, reps) => p.evaluate(([s, i, w, r]) => {
  const ed = document.querySelector(`.card.slot[data-slot="${s}"] .editor[data-i="${i}"]`);
  const set = (c, v) => { const e = ed.querySelector(c); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); };
  if (w !== null) { set('.in-kg', w); }
  set('.in-reps', r);
  ed.querySelector('[data-action="log-set"]').click();
}, [slot, i, w, reps]);
const logAll = async (p, slot, w, reps) => { const n = await p.locator(`.card.slot[data-slot="${slot}"] .editor`).count(); for (let i = 0; i < n; i++) { await logSet(p, slot, i, w, reps); } };
const pick = (p, name) => p.evaluate(n => { const s = document.querySelector('.slotedit[data-slot="a1"] .s-move'); s.value = n; s.dispatchEvent(new Event('change', { bubbles: true })); }, name);

// The set-up, step by step: bodyweight, days and time (minutes 0 is no limit), the four maxes.
const setUp = (pg, minutes) => pg.evaluate((minutes) => {
  const set = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
  const next = () => document.querySelector('[data-action="wiz-next"]').click();
  set(document.getElementById('wiz-bw'), '80'); next();
  if (minutes !== undefined) { document.querySelector('[data-action="plan-min"][data-v="' + minutes + '"]').click(); }
  next();
  const tm = { Squat: 100, 'Bench press': 70, Deadlift: 120, 'Overhead press': 45 };
  document.querySelectorAll('.nc-tm').forEach(t => set(t, tm[t.dataset.lift]));
}, minutes);
const fresh = async (begin = true) => {
  const p = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  p.said = [];
  p.on('pageerror', e => { throw new Error('Page error: ' + e.message); });
  p.on('dialog', d => { p.said.push(d.message()); d.accept(); });
  await p.goto(URL);
  if (begin) {
    await setUp(p);
    await act(p, 'begin-block');
    if (!(await st(p)).started) { throw new Error('the block did not start'); }
    // The row has a weight in the plan, as it would after a first session.
    await seed(p, "s.programme.days[1].slots.find(x=>x.id==='support').load.kg=60");
  }
  return p;
};

const TESTS = {
  async 'The ledger: a wave behind a later one cannot be applied again'() {
    const p = await fresh();
    for (const [w, r] of [[3, 14], [7, 12]]) {
      await go(p, w, 0); await logAll(p, 'main', null, r);
      await tab(p, 'progress'); await act(p, 'prog-view', '[data-view="amrap"]');
      ok(await act(p, 'apply-tm', `[data-k="${(w - 3) / 4}|Squat"]`), `the week ${w} result can be applied`);
    }
    const tm = (await st(p)).lifts.find(l => l.name === 'Squat').tm;
    ok(await p.locator('[data-action="apply-tm"][data-k="0|Squat"]').count() === 0, 'wave 1 has no Apply once wave 2 is applied');
    const row = p.locator('tr', { has: p.locator('.tr-reps[data-k="0|Squat"]') });
    ok((await row.locator('.apply-cell').textContent()).includes('applied'), 'its row says applied');
    await p.evaluate(() => { const e = document.querySelector('.tr-reps[data-k="0|Squat"]'); e.value = '11'; e.dispatchEvent(new Event('input', { bubbles: true })); });
    ok(await row.locator('[data-action="apply-tm"]').count() === 0, 'and typing in it does not bring Apply back');
    ok((await st(p)).lifts.find(l => l.name === 'Squat').tm === tm, 'the training max stays where wave 2 put it');
  },
  async 'Saving an old session leaves later weights alone'() {
    const p = await fresh();
    for (const w of [1, 2, 3]) { await go(p, w, 1); await logAll(p, 'support', null, 10); }
    await go(p, 5, 1);
    const at5 = await kg(p, 'support');
    await go(p, 1, 1);
    ok(Number(at5) > Number(await kg(p, 'support')), 'the row has gone up by week 5 (' + at5 + ')');
    await act(p, 'save-session');
    await go(p, 5, 1);
    ok(await kg(p, 'support') === at5, 'opening week 1 and pressing Save does not take it back');
    await seed(p, "for(let w=6;w<=16;w++){const d=s.programme.weekOverrides[w]&&s.programme.weekOverrides[w]['Day 2'];if(d&&d.slots.support){d.slots.support.load={kind:'weight',kg:70}}}");
    await go(p, 3, 1); await act(p, 'save-session'); await go(p, 6, 1);
    ok(await kg(p, 'support') === '70', 'nor does it replace a weight typed in Block');
  },
  async 'A corrected set still takes its own increase back'() {
    const p = await fresh();
    await go(p, 1, 1); await logAll(p, 'support', null, 10);
    await go(p, 2, 1); const up = Number(await kg(p, 'support'));
    await go(p, 1, 1); const was = Number(await kg(p, 'support'));
    ok(up > was, 'the increase was written forward');
    await logSet(p, 'support', 0, null, 7);
    await go(p, 2, 1);
    ok(Number(await kg(p, 'support')) === was, 'correcting a set below the top takes it back');
    await go(p, 1, 1); await logSet(p, 'support', 0, null, 10);
    await go(p, 2, 1);
    ok(Number(await kg(p, 'support')) === up, 'and putting it right earns it again');
  },
  async 'Logged sets keep the exercise they were done on'() {
    const p = await fresh();
    await go(p, 1, 1); await logAll(p, 'a1', 40, 12);
    const was = (await st(p)).logs['1|1'].slots.a1;
    await seed(p, "s.ui.tab='block';s.ui.blockWeek=1;s.ui.blockDay=1");
    await pick(p, 'Cable fly');
    await tab(p, 'today'); await act(p, 'save-session'); await tab(p, 'progress');
    let slots = (await st(p)).logs['1|1'].slots;
    ok(!slots.a1 && slots['a1~1'].movement === was.movement && slots['a1~1'].sets.length === was.sets.length, 'changing the exercise in Block keeps the sets under ' + was.movement);
    await seed(p, "s.ui.tab='block';s.ui.blockWeek=1;s.ui.blockDay=1");
    await pick(p, was.movement); await tab(p, 'today');
    slots = (await st(p)).logs['1|1'].slots;
    ok(slots.a1 && slots.a1.movement === was.movement && !slots['a1~1'], 'and changing it back brings them back');
  },
  async 'Apply to all weeks does not undo progress'() {
    const p = await fresh();
    for (const w of [1, 2, 3]) { await go(p, w, 1); await logAll(p, 'support', null, 10); }
    await go(p, 5, 1); const at5 = await kg(p, 'support');
    await go(p, 2, 1); const at2 = await kg(p, 'support');
    await seed(p, "s.ui.tab='block';s.ui.blockWeek=1;s.ui.blockDay=1");
    await act(p, 'push-all');
    await go(p, 5, 1); ok(await kg(p, 'support') === at5, 'from week 1, week 5 keeps its weight (' + at5 + ')');
    await go(p, 2, 1); ok(await kg(p, 'support') === at2, 'and a week already trained keeps the plan it was done on');
    await seed(p, "s.ui.tab='block';s.ui.blockWeek=5;s.ui.blockDay=1");
    await p.evaluate(() => { const e = document.querySelector('.slotedit[data-slot="support"] .s-kg'); e.value = '55'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(p, 'push-all');
    await go(p, 9, 1); ok(await kg(p, 'support') === '55', 'from the week in hand, a new weight still reaches the weeks to come, lower ones too');
  },
  async 'Fixing an old session leaves its time alone'() {
    const p = await fresh();
    await go(p, 1, 1); await logAll(p, 'support', 60, 8);
    await seed(p, "const l=s.logs['1|1'];l.startedAt=Date.now()-2*86400000;l.lastAt=l.startedAt+70*60000;delete s.restTimer;s.cursor={week:1,day:1}");
    const log = (await st(p)).logs['1|1'];
    await logSet(p, 'support', 0, null, 9); await logSet(p, 'a1', 0, 40, 12);
    const now = (await st(p)).logs['1|1'];
    ok(now.slots.support.sets[0].reps === 9 && now.slots.a1, 'the correction is saved');
    ok(now.lastAt === log.lastAt && now.startedAt === log.startedAt, 'the session is still 70 minutes long');
    ok(!(await st(p)).restTimer, 'and no rest timer starts');
    ok((await p.textContent('.sess-clock')) === '70 min', 'its clock says so');
    await seed(p, "s.logs['1|1'].lastAt=Date.now()");
    ok(await p.locator('.sess-clock').isHidden(), 'a time stretched to days by the old bug is not shown');
    await go(p, 1, 2); await logSet(p, 'main', 0, null, 10);
    ok((await st(p)).restTimer && (await st(p)).logs['1|2'].startedAt, 'a new session still starts its clock and its rest');
  },
  async 'Saved data that cannot be read is never written over'() {
    const p = await fresh();
    await go(p, 1, 1); await logAll(p, 'support', 60, 8);
    await seed(p, 's.settings.increments=null');
    const raw = await p.evaluate(k => localStorage.getItem(k), KEY);
    ok((await p.textContent('.unread-banner')).includes('could not be read'), 'it says so');
    for (const t of ['progress', 'block', 'library', 'setup', 'today']) { await tab(p, t); }
    ok(await p.evaluate(k => localStorage.getItem(k), KEY) === raw, 'using the app leaves the stored copy exactly as it was');
    await act(p, 'unread-fresh');
    ok(p.said.some(m => m.startsWith('Start fresh?')) && Object.keys((await st(p)).logs).length === 0, 'Start fresh asks, then starts again');
  },
  async 'The last session of the block'() {
    const p = await fresh();
    await go(p, 16, 2); await act(p, 'finish-session');
    ok((await p.textContent('.toast')) === 'Block finished', 'does not promise a next one');
  }
};
Object.assign(TESTS, {
  async 'A swap from now on reaches every week, left-out ones too'() {
    const p = await fresh();
    await go(p, 1, 0); await act(p, 'swap-open', '[data-slot="a2"]');
    const to = await p.evaluate(() => { const s = document.querySelector('.swap-select'); s.selectedIndex = 0; return s.value; });
    await act(p, 'swap-forward', '[data-slot="a2"]');
    const ov = (await st(p)).programme.weekOverrides;
    ok(Array.from({ length: 16 }, (_, i) => ov[i + 1]['Day 1'].slots.a2.movement).every(m => m === to), 'all 16 weeks have it, though 75 minutes leaves the exercise out of some');
    await go(p, 16, 2); await tab(p, 'setup'); await act(p, 'start-cycle');
    ok((await st(p)).programme.days[0].slots.find(x => x.id === 'a2').movement === to, 'and the next block starts with it');
  },
  async 'Choosing the next block leaves the running one alone'() {
    const p = await fresh();
    await go(p, 16, 0); await tab(p, 'setup');
    await act(p, 'plan-days', '[data-v="4"]'); await act(p, 'plan-min', '[data-v="45"]');
    let s = await st(p);
    ok(s.settings.days === 3 && s.settings.minutes === 75, 'the running block still says 3 days, 75 minutes');
    await p.reload();
    ok(await p.locator('[data-action="plan-days"][data-v="4"].on').count() === 1, 'the choice is remembered');
    await act(p, 'start-cycle'); s = await st(p);
    ok(s.programme.days.length === 4 && s.settings.days === 4 && s.settings.minutes === 45 && !s.nextPlan, 'and the next block is built from it');
  },
  async 'The first test week'() {
    const p = await fresh(false);
    await setUp(p); await act(p, 'test-week');
    for (let i = 0; i < 5; i++) { if (!(await act(p, 'tw-next'))) { break; } }
    await act(p, 'tw-done');
    ok((await p.textContent('.toast')).endsWith('then start your block'), 'ends with "start your block", not cycle 2');
  }
});
const only = process.argv[2];
const failed = [];
// Each test has its own browser context, so they run side by side.
await Promise.all(Object.entries(TESTS).filter(([n]) => !only || n.includes(only)).map(async ([n, f]) => {
  try { await f(); } catch (e) { failed.push(n + ': ' + e.message.split('\n').slice(0, 3).join(' | ')); }
}));
await browser.close();
server.close();
if (failed.length) { console.error('\nFAILED\n' + failed.join('\n')); process.exit(1); }
console.log(`\nfixes.e2e.mjs: ${checks} checks passed`);
