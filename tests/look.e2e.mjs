// End-to-end test of the published app (docs/index.html), which carries the dark look and
// one-tap logging from src/look.html. The logic tests drive the plain build (app.html); this one
// is about how the layer behaves on top of the app while a set is being logged.
import http from 'http';
import assert from 'assert';
import { readFile } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let checks = 0;
function ok(c, m) { assert.ok(c, m); checks++; console.log('  ✓ ' + m); }

const html = await readFile(path.join(root, 'docs', 'index.html'), 'utf8');
const server = http.createServer((q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end(html); });
await new Promise(r => server.listen(0, '127.0.0.1', r));
const URL = `http://127.0.0.1:${server.address().port}/`;

let browser;
try { browser = await chromium.launch(); }
catch { browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }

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
const newPage = async () => {
  const pg = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  pg.on('pageerror', e => { throw new Error('Page error: ' + e.message); });
  pg.on('dialog', d => d.accept());
  await pg.goto(URL);
  // This file was written for the plan in full (3 days, no time limit).
  await setUp(pg, 0);
  await pg.click('[data-action="begin-block"]');
  await pg.waitForTimeout(300);
  return pg;
};
// A forced tap goes to the middle of the element; scroll it to the middle of the screen first, as a
// person would, so it cannot land on the tab bar fixed over the bottom of the page.
{
  const probe = await (await browser.newContext()).newPage();
  const proto = Object.getPrototypeOf(probe.locator('body'));
  const orig = proto.click;
  proto.click = async function (o) {
    if (o && o.force) { await this.evaluate(el => el.scrollIntoView({ block: 'center' })).catch(() => {}); }
    return orig.call(this, o);
  };
  await probe.close();
}
// Set an editor's input the way a person's edit does (fires input and change). Typing reps is a draft:
// a set is only logged by Log set, so logVal marks it logged as pressing that does.
const setVal = (pg, sel, v) => pg.evaluate(([s, val]) => {
  const el = document.querySelector(s);
  el.value = val;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [sel, String(v)]);
const logVal = (pg, sel, v) => pg.evaluate(([s, val]) => {
  const el = document.querySelector(s);
  el.value = val;
  const ed = el.closest('.editor'); if (ed && el.classList.contains('in-reps')) { ed.dataset.logged = val === '' ? '0' : '1'; }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, [sel, String(v)]);
// "slot:open|closed:done/total" for every exercise card
const cards = (pg) => pg.evaluate(() => [...document.querySelectorAll('#app .card.slot')].map(c =>
  c.dataset.slot + ':' + (c.classList.contains('jg-collapsed') ? 'closed' : 'open') + ':' + c.querySelectorAll('.setcell.done').length + '/' + c.querySelectorAll('.setcell').length));
const stateOf = async (pg, id) => (await cards(pg)).find(x => x.startsWith(id + ':')).split(':');
// A tab opens at its top, so after a switch the page is scrolled back to where the exercise in
// hand is, as the look does when it moves on to one.
const rerender = async (pg) => {
  await pg.click('#tab-block'); await pg.click('#tab-today'); await pg.waitForTimeout(350);
  await pg.evaluate(() => { const c = [...document.querySelectorAll('#app .card.slot')].find(x => !x.classList.contains('jg-collapsed') && !x.classList.contains('main')) || document.querySelector('#app .card.slot:not(.jg-collapsed)'); if (c) { c.scrollIntoView({ block: 'start' }); } });
};
// Log every main-lift set (the last one is an AMRAP that wants a number), leaving a1 as the exercise to do.
const doMains = async (pg) => {
  await pg.evaluate(() => document.querySelectorAll('#app .card.slot.main .in-reps').forEach(el => {
    el.value = '5'; el.closest('.editor').dataset.logged = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  }));
  await rerender(pg);
};
const logSets = async (pg, id, n, kg, reps) => {
  for (let i = 0; i < n; i++) {
    await logVal(pg, `.card.slot[data-slot="${id}"] .in-kg[data-i="${i}"]`, kg);
    await logVal(pg, `.card.slot[data-slot="${id}"] .in-reps[data-i="${i}"]`, reps);
  }
  await rerender(pg);
};
const editorOpen = (pg) => pg.locator('#app .editor:not([hidden])').count();
const openSet = async (pg, id, i) => {
  await pg.locator(`.card.slot[data-slot="${id}"] .setcell[data-i="${i}"]`).evaluate(el => el.scrollIntoView({ block: 'center' }));
  await pg.locator(`.card.slot[data-slot="${id}"] .setcell[data-i="${i}"]`).click({ force: true });
  await pg.waitForTimeout(150);
};
// The + button of a field's stepper (the weight steps by the equipment's jump, so it is the last button, not data-d="1")
const stepBtn = (pg, id, field) => pg.locator(`.card.slot[data-slot="${id}"] .editor:not([hidden]) .ed-field:has(.${field}) [data-action="step"]`).last();

// ---------------------------------------------------------------- the look itself
console.log('The dark look');
const p0 = await newPage();
const bg = await p0.evaluate(() => getComputedStyle(document.body).backgroundColor);
ok(bg === 'rgb(27, 33, 30)', 'the page is the dark theme (' + bg + ')');
ok((await p0.locator('meta[name="theme-color"]').getAttribute('content')) === '#1b211e', 'the browser bar colour matches');
const wordmark = async () => p0.evaluate(() => { const h = document.querySelector('header h1'); return h.textContent + '|' + h.firstChild.nodeValue + '|' + (h.querySelector('.look-sr') ? 'sr' : 'none'); });
ok((await wordmark()) === 'Validus Training|Validus|sr', 'the header is the VALIDUS wordmark, with Training for screen readers (' + await wordmark() + ')');
await p0.click('#tab-progress'); await p0.click('#tab-today');
ok((await wordmark()) === 'Validus Training|Validus|sr', 'and it stays the wordmark after the app re-renders');
ok((await p0.locator('#look-style').count()) === 1 && (await p0.locator('#look-script').count()) === 1, 'it is built into the page, not pasted in');
const first = await cards(p0);
ok(first[0].startsWith('main:open') && first.slice(1).every(c => c.includes(':closed:')), 'only the exercise to do next is open: ' + first.join(' '));
ok((await p0.locator('.card.slot[data-slot="main"] .jg-next').count()) === 1, 'it shows a Next panel for the next set');
await p0.close();

// ---------------------------------------------------------------- changing the last set
console.log('Changing the last set before logging it');
const p1 = await newPage();
await doMains(p1);
ok((await stateOf(p1, 'a1'))[1] === 'open', 'with the main lifts done, the first accessory is open');
await logSets(p1, 'a1', 2, 40, 10);
await setVal(p1, '.card.slot[data-slot="a1"] .in-kg[data-i="2"]', 40);
await openSet(p1, 'a1', 2);
await stepBtn(p1, 'a1', 'in-reps').click({ force: true });
await p1.waitForTimeout(250);
let st = await cards(p1);
ok(st.find(x => x.startsWith('a1:')) === 'a1:open:2/3' && st.find(x => x.startsWith('a2:')).includes(':closed:'),
  'reps + on the last set changes the box but does not log it: the exercise is still 2 of 3 and the next one stays folded: ' + st.join(' '));
ok((await p1.locator('.card.slot[data-slot="a1"] .setcell').nth(2).getAttribute('class')).includes('draft'), 'the set shows the change as a draft, not as done');
ok((await editorOpen(p1)) === 1, 'and its editor is still open');
await stepBtn(p1, 'a1', 'in-reps').click({ force: true });
await stepBtn(p1, 'a1', 'in-reps').click({ force: true });
ok((await p1.locator('.card.slot[data-slot="a1"] .in-reps[data-i="2"]').inputValue()) === '11', 'it can be stepped again and again (11 reps, three up from the bottom of 8)');
await stepBtn(p1, 'a1', 'in-kg').click({ force: true });
st = await cards(p1);
ok(st.find(x => x.startsWith('a1:')) === 'a1:open:2/3', 'so can the weight, and it is still not logged');
await setVal(p1, '.card.slot[data-slot="a1"] .in-reps[data-i="2"]', 1);
await setVal(p1, '.card.slot[data-slot="a1"] .in-reps[data-i="2"]', 12);
st = await cards(p1);
ok(st.find(x => x.startsWith('a1:')) === 'a1:open:2/3', 'typing the number is not logging it either');
ok((await p1.locator('.card.slot[data-slot="a1"] .jg-next-k').textContent()).includes('set 3 of 3'), 'the Next panel is still on that set');
await p1.locator('.card.slot[data-slot="a1"] .editor:not([hidden]) [data-action="log-set"]').click({ force: true });
await p1.waitForTimeout(400);
st = await cards(p1);
ok((await editorOpen(p1)) === 0 && st.find(x => x.startsWith('a1:')).startsWith('a1:closed:3/3') && st.find(x => x.startsWith('a2:')).startsWith('a2:open'),
  'only Log set logs it, closes the editor and moves on to the next exercise: ' + st.join(' '));
await p1.close();

// ---------------------------------------------------------------- the sheet closed by tapping outside
console.log('Closing the editor without logging');
const p2 = await newPage();
await doMains(p2);
await logSets(p2, 'a1', 2, 40, 10);
await setVal(p2, '.card.slot[data-slot="a1"] .in-kg[data-i="2"]', 40);
await openSet(p2, 'a1', 2);
await stepBtn(p2, 'a1', 'in-reps').click({ force: true });
await p2.locator('#jg-backdrop').click({ force: true, position: { x: 10, y: 10 } });
await p2.waitForTimeout(400);
st = await cards(p2);
ok((await editorOpen(p2)) === 0 && st.find(x => x.startsWith('a1:')) === 'a1:open:2/3' && st.find(x => x.startsWith('a2:')).startsWith('a2:closed'),
  'tapping outside closes the editor without logging: the set is still to do and you stay on the exercise: ' + st.join(' '));
await p2.close();

// ---------------------------------------------------------------- correcting an earlier exercise
console.log('Correcting an earlier exercise');
const p3 = await newPage();
await doMains(p3);
await logSets(p3, 'a1', 3, 40, 10);          // a1 done, a2 is next
st = await cards(p3);
ok(st.find(x => x.startsWith('a1:')).startsWith('a1:closed:3/3') && st.find(x => x.startsWith('a2:')).startsWith('a2:open'), 'a1 is finished and folded, a2 is next');
await p3.locator('.card.slot[data-slot="a1"] .slot-head').click({ position: { x: 20, y: 20 } });
await openSet(p3, 'a1', 0);
await stepBtn(p3, 'a1', 'in-kg').click({ force: true });
await p3.waitForTimeout(250);
st = await cards(p3);
ok(st.find(x => x.startsWith('a1:')).startsWith('a1:open'), 'editing a finished exercise keeps it open: ' + st.join(' '));
const y0 = await p3.evaluate(() => window.scrollY);
await p3.locator('#jg-backdrop').click({ force: true, position: { x: 10, y: 10 } });
await p3.waitForTimeout(700);
ok(Math.abs((await p3.evaluate(() => window.scrollY)) - y0) < 4, 'closing it does not scroll the page away');
st = await cards(p3);
ok(st.find(x => x.startsWith('a2:')).startsWith('a2:open') && st.find(x => x.startsWith('a1:')).startsWith('a1:open'), 'the exercise still to do is the open one again (the one just fixed stays open as it was tapped open)');
await p3.close();

// ---------------------------------------------------------------- clear, done, skip
console.log('Clear, Done and Skip');
const p4 = await newPage();
await doMains(p4);
await logSets(p4, 'a1', 2, 40, 10);
await setVal(p4, '.card.slot[data-slot="a1"] .in-kg[data-i="2"]', 40);
await rerender(p4);
ok((await p4.locator('.card.slot[data-slot="a1"] .jg-done').count()) === 0, 'a rep range has no single Done (it logged the bottom of the range, which never earns the weight increase)');
ok((await p4.locator('.card.slot[data-slot="a1"] .jg-rep:not(.jg-more)').evaluateAll(b => b.map(x => x.dataset.r).join(','))) === '8,9,10,11,12', 'it offers one button per rep across the range');
await p4.locator('.card.slot[data-slot="a1"] .jg-rep[data-r="12"]').click({ force: true });
await p4.waitForTimeout(400);
st = await cards(p4);
ok(st.find(x => x.startsWith('a1:')).includes(':3/3') && st.find(x => x.startsWith('a2:')).startsWith('a2:open'), 'one tap on the reps logs the set and moves on when it was the last');
ok((await p4.locator('.card.slot[data-slot="a1"] .in-reps[data-i="2"]').inputValue()) === '12', 'with the reps tapped');
ok(/Logged set 3 · 40 × 12/.test(await p4.locator('#jg-undo').textContent()) && await p4.locator('#jg-undo').isVisible(), 'and offers Undo');
await p4.locator('.card.slot[data-slot="a1"] .slot-head').click({ position: { x: 20, y: 20 } });
await openSet(p4, 'a1', 2);
await p4.locator('.card.slot[data-slot="a1"] .editor:not([hidden]) [data-action="clear-set"]').click({ force: true });
await p4.waitForTimeout(400);
st = await cards(p4);
ok(st.find(x => x.startsWith('a1:')).includes(':2/3'), 'Clear takes a set back out: ' + st.join(' '));
ok(st.find(x => x.startsWith('a1:')).startsWith('a1:open'), 'and the exercise opens again as the one to finish');
await p4.close();

// Done logs what is shown: reps already typed for the set, not the plan's
const p7 = await newPage();
await doMains(p7);
await logVal(p7, '.card.slot[data-slot="a1"] .in-kg[data-i="0"]', 40);
await setVal(p7, '.card.slot[data-slot="a1"] .in-reps[data-i="0"]', 12);   // a draft
await p7.click('#tab-block'); await p7.click('#tab-today'); await p7.waitForTimeout(300);
await setVal(p7, '.card.slot[data-slot="a1"] .in-kg[data-i="0"]', 40);
await setVal(p7, '.card.slot[data-slot="a1"] .in-reps[data-i="0"]', 12);
await p7.locator('.card.slot[data-slot="a1"] .jg-adjust').first().click({ force: true });   // refreshes the panel
await p7.waitForSelector('#app .editor:not([hidden])');
await p7.keyboard.press('Escape');
await p7.waitForFunction(() => !document.querySelector('#app .editor:not([hidden])'));
await p7.waitForTimeout(300);
ok((await p7.locator('.card.slot[data-slot="a1"] .jg-rep.on').getAttribute('data-r')) === '12', 'with 12 reps typed, the 12 button is marked');
ok((await p7.locator('.card.slot[data-slot="a1"] .jg-next-sub').textContent()).includes('12 reps are typed but not logged'), 'and the panel says they are not logged yet');
await p7.locator('.card.slot[data-slot="a1"] .jg-rep.on').click({ force: true });
await p7.waitForTimeout(300);
ok((await p7.locator('.card.slot[data-slot="a1"] .in-reps[data-i="0"]').inputValue()) === '12', 'and tapping it logs the 12');
await p7.close();

const p5 = await newPage();
await doMains(p5);
await p5.locator('.card.slot[data-slot="a1"] details.info summary').click();
await p5.locator('.card.slot[data-slot="a1"] [data-action="skip-open"]').click();
await p5.locator('.card.slot[data-slot="a1"] [data-action="skip-reason"][data-reason="Out of time"]').click();
await p5.waitForTimeout(400);
st = await cards(p5);
ok(st.find(x => x.startsWith('a2:')).startsWith('a2:open'), 'skipping the exercise in hand opens the next: ' + st.join(' '));
await p5.close();

// ---------------------------------------------------------------- the last set of a main lift
console.log('The AMRAP set');
const p6 = await newPage();
await p6.evaluate(() => document.querySelectorAll('#app .card.slot[data-slot="main"] .in-reps').forEach((el, i) => {
  if (i < 4) { el.value = '5'; el.closest('.editor').dataset.logged = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
}));
await rerender(p6);
ok((await p6.locator('.card.slot[data-slot="main"] .jg-next-k').textContent()).includes('set 5 of 5'), 'the Next panel is on the AMRAP set');
ok(!!(await p6.locator('.card.slot[data-slot="main"] .jg-next-plates').textContent()), 'and still shows the plate line');
ok((await p6.locator('.card.slot[data-slot="main"] .jg-done').count()) === 0, 'there is no one-tap Done for it, because the reps are what the next training max comes from');
ok((await p6.locator('.card.slot[data-slot="main"] .jg-next-actions button').count()) === 1 && (await p6.locator('.card.slot[data-slot="main"] .jg-next-actions .primary').textContent()).trim() === 'Enter reps', 'one button, Enter reps, not two that do the same thing');
await p6.locator('.card.slot[data-slot="main"] .jg-next-actions .primary').click({ force: true });
await p6.waitForTimeout(250);
ok((await editorOpen(p6)) === 1, 'the main button opens the editor to enter them');
const p6sheet = p6.locator('#app .editor:not([hidden])');
ok((await p6sheet.locator('.jg-rir > span').textContent()).includes('target 2–3') && (await p6sheet.locator('.jg-rir-b').count()) === 5, 'with one-tap RIR buttons for the reps left, against the week\'s 2-3');
await p6sheet.locator('.jg-rir-b[data-v="2"]').click();
await p6.waitForTimeout(150);
ok((await p6sheet.locator('input.in-rir').inputValue()) === '2' && (await p6sheet.locator('.jg-rir-b[data-v="2"]').getAttribute('aria-pressed')) === 'true', 'a tap sets it');
await p6.locator('.card.slot[data-slot="main"] .editor:not([hidden]) [data-action="log-set"]').click({ force: true });
await p6.waitForTimeout(300);
ok((await stateOf(p6, 'main'))[2] === '4/5', 'and Log set will not record the AMRAP set without a number');
await p6.close();

// ---------------------------------------------------------------- the Next panel and the sheet
console.log('Next panel and set sheet');
const pn = await newPage();
const mainDone = pn.locator('.card.slot[data-slot="main"] .jg-done');
ok(/Done — [\d.]+ × 10$/.test((await mainDone.textContent()).trim()), 'a main-lift set with fixed reps keeps its one-tap Done');
ok((await pn.locator('.card.slot[data-slot="main"] .jg-next-actions .jg-adjust').textContent()).trim() === 'Edit set', 'beside Edit set, not "Adjust"');
await mainDone.click({ force: true });
await pn.waitForTimeout(300);
ok((await stateOf(pn, 'main'))[2] === '1/5' && await pn.locator('#jg-undo').isVisible(), 'Done logs the set and offers Undo');
ok(await pn.locator('#rest-bar').isVisible(), 'and the rest starts');
await pn.locator('#jg-undo .jg-undo-b').click();
await pn.waitForTimeout(300);
ok((await stateOf(pn, 'main'))[2] === '0/5', 'Undo takes the set back out');
ok(!(await pn.locator('#rest-bar').isVisible()) && !(await pn.locator('#jg-undo').isVisible()), 'and stops the rest it started');
ok((await pn.locator('.card.slot[data-slot="main"] .editor[data-i="0"]').getAttribute('data-logged')) === '0', 'the set is not logged');
await doMains(pn);
ok((await pn.locator('.card.slot[data-slot="a1"] .jg-next-actions button').count()) === 1 && (await pn.locator('.card.slot[data-slot="a1"] .jg-next-actions .primary').textContent()).trim() === 'Enter weight', 'with no weight yet, one button says Enter weight');
ok((await pn.locator('.card.slot[data-slot="a1"] .jg-rep').count()) === 0, 'and there are no rep buttons until there is a weight');
await pn.locator('.card.slot[data-slot="a1"] .jg-next-actions .primary').click({ force: true });
await pn.waitForTimeout(200);
const sheet = pn.locator('#app .editor:not([hidden])');
ok((await sheet.locator('[data-action="log-set"]').textContent()) === 'Log 8 reps', 'the log button says what an empty reps box records (the bottom of the range)');
ok(!(await sheet.locator('[data-action="clear-set"]').isVisible()), 'Clear is not shown with nothing to clear');
ok((await sheet.locator('.ed-field:has(.in-kg) .kg-chips').count()) === 1 && (await sheet.locator('.ed-field:has(.in-reps) .kg-chips').count()) === 0, 'the quick weight buttons sit under the weight box, not under both');
await stepBtn(pn, 'a1', 'in-reps').click();
await pn.waitForTimeout(150);
ok((await sheet.locator('[data-action="log-set"]').textContent()) === 'Log 9 reps', 'stepping the reps changes the label');
ok(await sheet.locator('[data-action="clear-set"]').isVisible(), 'and Clear appears once there is something to clear');
await setVal(pn, '.card.slot[data-slot="a1"] .in-reps[data-i="0"]', 11);
ok((await sheet.locator('[data-action="log-set"]').textContent()) === 'Log 11 reps', 'typing changes it too');
await sheet.locator('.jg-close').click();
await pn.waitForTimeout(200);
ok((await editorOpen(pn)) === 0, 'the ✕ closes the sheet');
ok((await stateOf(pn, 'a1'))[2] === '0/3', 'without logging the set');
await setVal(pn, '.card.slot[data-slot="a1"] .in-kg[data-i="0"]', 40);
ok((await pn.locator('.card.slot[data-slot="a1"] .in-kg').evaluateAll(els => els.map(e => e.value))).join() === '40,40,40', 'a weight set in the sheet becomes every later set\'s weight');
await rerender(pn);
ok((await pn.locator('.card.slot[data-slot="a1"] .setcell .c-kg').evaluateAll(els => els.map(e => e.textContent))).join() === '40,40,40', 'and the set squares show it');
await pn.locator('.card.slot[data-slot="a1"] .jg-more').click({ force: true });
await pn.waitForTimeout(200);
ok((await editorOpen(pn)) === 1 && (await pn.locator('.card.slot[data-slot="a1"] .in-reps[data-i="0"]').inputValue()) === '13', '"13+" opens the set with 13 typed, to step up from');
ok((await stateOf(pn, 'a1'))[2] === '0/3', 'and does not log it');
await pn.close();

// Swipe the sheet down to close it
const pw = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true })).newPage();
pw.on('pageerror', e => { throw new Error('Page error: ' + e.message); });
pw.on('dialog', d => d.accept());
await pw.goto(URL);
await setUp(pw);
await pw.click('[data-action="begin-block"]');
await pw.waitForTimeout(300);
await pw.locator('.card.slot[data-slot="main"] .jg-adjust').first().click({ force: true });
await pw.waitForTimeout(200);
const swipe = (pg, dy) => pg.evaluate((d) => {
  const ed = document.querySelector('#app .editor:not([hidden])');
  const target = ed.querySelector('.ed-head');
  const r = target.getBoundingClientRect();
  const mk = (y) => new Touch({ identifier: 1, target, clientX: r.left + 20, clientY: y });
  target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [mk(r.top + 5)], changedTouches: [mk(r.top + 5)] }));
  target.dispatchEvent(new TouchEvent('touchmove', { bubbles: true, touches: [mk(r.top + 5 + d)], changedTouches: [mk(r.top + 5 + d)] }));
  target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [mk(r.top + 5 + d)] }));
}, dy);
await swipe(pw, 30);
await pw.waitForTimeout(150);
ok((await editorOpen(pw)) === 1, 'a short drag on the sheet leaves it open');
await swipe(pw, 140);
await pw.waitForTimeout(200);
ok((await editorOpen(pw)) === 0, 'a swipe down closes it');
await pw.close();

// Realization's AMRAP is all out: no RIR buttons, and the panel says so
const pr3 = await newPage();
await pr3.click('#tab-setup');
await pr3.selectOption('#start-week', '3');
await pr3.selectOption('#start-day', '0');
await pr3.click('[data-action="start-week"]');
await pr3.click('#tab-today');
await pr3.waitForTimeout(300);
await pr3.evaluate(() => document.querySelectorAll('#app .card.slot[data-slot="main"] .in-reps').forEach((el, i, all) => {
  if (i < all.length - 1) { el.value = '5'; el.closest('.editor').dataset.logged = '1'; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }
}));
await rerender(pr3);
ok((await pr3.locator('.card.slot[data-slot="main"] .jg-next-sub').textContent()).includes('This set is all out'), 'the Realization AMRAP says it is all out, and asks for the reps only');
await pr3.locator('.card.slot[data-slot="main"] .jg-next-actions .primary').click({ force: true });
await pr3.waitForTimeout(250);
ok((await pr3.locator('#app .editor:not([hidden]) .jg-rir').count()) === 0, 'its sheet has no RIR buttons');
await pr3.close();

// ---------------------------------------------------------------- theme
console.log('Number pad');
{
  const np = await newPage();
  await doMains(np);
  await np.locator('.card.slot[data-slot="a1"] .jg-adjust').first().click();
  await np.waitForTimeout(150);
  const ed = np.locator('#app .editor:not([hidden])');
  ok(await ed.locator('.in-reps').evaluate(el => el.readOnly && el.getAttribute('inputmode') === 'none') &&
     await ed.locator('.in-kg').evaluate(el => el.readOnly), 'the reps and weight boxes never call up the phone keyboard');
  ok(await ed.locator('.jg-pad').isHidden(), 'the pad is shut until a box is tapped');
  await ed.locator('.in-kg').click();
  ok(await ed.locator('.jg-pad').isVisible() && (await ed.locator('.in-kg').getAttribute('class')).includes('jg-pad-on'), 'tapping the weight opens the pad on it');
  for (const k of ['8', '2', '.', '5']) { await ed.locator('.jg-key[data-k="' + k + '"]').click(); }
  ok((await ed.locator('.in-kg').inputValue()) === '82.5', 'keys type the weight, the first key replacing what was there (82.5)');
  ok((await np.locator('.card.slot[data-slot="a1"] .in-kg').evaluateAll(els => els.map(e => e.value))).join() === '82.5,82.5,82.5', 'and the sets after it follow');
  await ed.locator('.jg-key[data-k="del"]').click();
  ok((await ed.locator('.in-kg').inputValue()) === '82', 'delete takes off the last digit');
  await ed.locator('.in-reps').click();
  ok(await ed.locator('.jg-key[data-k="."]').isDisabled(), 'the reps pad has no decimal point');
  await ed.locator('.jg-key[data-k="1"]').click(); await ed.locator('.jg-key[data-k="1"]').click();
  ok((await ed.locator('.in-reps').inputValue()) === '11' && (await ed.locator('[data-action="log-set"]').textContent()) === 'Log 11 reps', 'reps typed on the pad name the log button (Log 11 reps)');
  ok(await np.locator('.card.slot[data-slot="a1"] .setcell[data-i="0"].done').count() === 0, 'typing on the pad does not log the set');
  const clr = await ed.locator('[data-action="clear-set"]').boundingBox();
  const head = await ed.boundingBox();
  ok(clr && clr.y - head.y < 30, 'Clear set sits at the top of the sheet, clear of the pad');
  await ed.locator('.in-reps').click();
  ok(await ed.locator('.jg-pad').isHidden(), 'tapping the same box again shuts the pad');
  await ed.locator('[data-action="log-set"]').click();
  await np.waitForTimeout(200);
  ok(await np.locator('.card.slot[data-slot="a1"] .setcell[data-i="0"].done').count() === 1, 'Log set logs what the pad typed');
  await np.locator('.card.slot[data-slot="a1"] .setcell[data-i="1"]').click({ force: true });
  await np.waitForTimeout(150);
  ok(await np.locator('#app .editor:not([hidden]) .jg-pad').isHidden(), 'the next set opens with the pad shut');
  await np.close();
}

console.log('Theme');
const pt = await newPage();
ok((await pt.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark', 'dark by default');
await pt.click('#tab-setup');
ok(await pt.locator('#in-theme').count() === 1, 'Setup offers a theme');
await pt.selectOption('#in-theme', 'light');
await pt.waitForTimeout(200);
ok((await pt.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(243, 241, 234)', 'Light makes the page light');
ok((await pt.locator('meta[name="theme-color"]').getAttribute('content')) === '#f3f1ea', 'and the browser bar');
await pt.reload();
ok((await pt.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light', 'it is remembered');
await pt.click('#tab-setup');
await pt.selectOption('#in-theme', 'auto');
await pt.emulateMedia({ colorScheme: 'light' });
await pt.waitForTimeout(150);
ok((await pt.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(243, 241, 234)', 'Match my phone is light when the phone is');
await pt.emulateMedia({ colorScheme: 'dark' });
await pt.waitForTimeout(150);
ok((await pt.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(27, 33, 30)', 'and dark when it is dark');
await pt.close();

console.log(`\nlook.e2e.mjs: ${checks} checks passed`);
await browser.close();
server.close();
