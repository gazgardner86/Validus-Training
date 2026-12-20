// The home-screen icons. docs/icon-512.png is the master (the artwork: the volt tick-V on the
// moss ground, drawn from tools/icon.svg); the other two sizes are made from it so they cannot
// drift apart. Replace the 512 and run: node tools/make-icons.mjs
//
// Every icon must be an opaque full square. iOS rounds the corners itself and paints any
// transparent pixel black, and a wrongly exported 180 / 192 once shipped with a white
// background and a dark patch in one corner. tests/published-build.test.mjs checks the corners.
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, 'docs');
const master = 'data:image/png;base64,' + readFileSync(path.join(out, 'icon-512.png')).toString('base64');

let browser;
try { browser = await chromium.launch(); }
catch { browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }
const page = await browser.newPage();

for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192]]) {
  const url = await page.evaluate(async ({ src, size }) => {
    const img = new Image(); img.src = src; await img.decode();
    const c = document.createElement('canvas'); c.width = size; c.height = size;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/png');
  }, { src: master, size });
  writeFileSync(path.join(out, name), Buffer.from(url.split(',')[1], 'base64'));
  console.log(`Wrote docs/${name} (${size}x${size}) from icon-512.png`);
}
await browser.close();
