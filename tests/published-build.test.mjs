// Guards the published build (docs/): what it may contain, how it is wired for the home screen
// and offline use, and that it keeps to its own storage key.
import assert from 'assert';
import { readFileSync, existsSync } from 'fs';
import { createHash } from 'crypto';
import { inflateSync } from 'zlib';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
let checks = 0;
function ok(cond, msg) { assert.ok(cond, msg); checks++; }

const pub = readFileSync(path.join(root, 'docs', 'index.html'), 'utf8');
const plain = readFileSync(path.join(root, 'app.html'), 'utf8');
const appSrc = readFileSync(path.join(root, 'src', 'app.js'), 'utf8');

// Nothing personal in the published page, or in the source (the repository may be public).
// The training maxes in the programme are neutral starting numbers; the real ones come from the
// lifter's own data.
const FORBIDDEN = ['Garry', 'Gardner', 'tm: 155', 'tm: 180', 'bodyweight: 83', 'maintenance: 2800'];
const SOURCES = ['src/app.js', 'src/engine.js', 'src/programme.js', 'src/template.html', 'src/look.html', 'src/sw.js', 'build.mjs'];
for (const term of FORBIDDEN) {
  ok(!pub.includes(term), `the published page contains no "${term}"`);
  for (const f of SOURCES) { ok(!readFileSync(path.join(root, f), 'utf8').includes(term), `${f} contains no "${term}"`); }
}
ok(pub.includes("{ name: 'Squat', tm: 100"), 'the programme ships neutral starting maxes');
for (const leaked of ['CLAUDE.md', 'package.json']) {
  ok(!existsSync(path.join(root, 'docs', leaked)), `${leaked} is not in docs/`);
}

// The name.
ok(pub.includes('<title>Validus Training</title>') && pub.includes('<h1>Validus Training</h1>'), 'the page is Validus Training');
ok(pub.includes('<meta name="apple-mobile-web-app-title" content="Validus">'), 'and is Validus under the home-screen icon');
const manifest = JSON.parse(readFileSync(path.join(root, 'docs', 'manifest.webmanifest'), 'utf8'));
ok(manifest.name === 'Validus Training' && manifest.short_name === 'Validus', 'the manifest names it, short enough for the icon label');
ok(manifest.start_url === './index.html' && manifest.scope === './', 'and launches this page, in its own folder');
ok(manifest.display === 'standalone' && manifest.icons.length === 2, 'standalone, with both icon sizes');

// Offline and home-screen wiring.
ok(pub.includes('rel="manifest" href="./manifest.webmanifest"'), 'manifest linked');
ok(pub.includes('serviceWorker') && pub.includes("register('./sw.js')"), 'service worker registered');
ok(pub.includes('apple-mobile-web-app-capable'), 'runs standalone from the home screen');
const sw = readFileSync(path.join(root, 'docs', 'sw.js'), 'utf8');
ok(!sw.includes('__VERSION__') && /validus-\d{12}/.test(sw), 'the cache name carries a build stamp');
ok(/k !== CACHE && k\.indexOf\('validus-'\) === 0/.test(sw), 'it deletes only its own old caches (other apps on the same site keep theirs)');

// The look is in the published page only; the plain build is what the logic tests drive.
ok(pub.includes('id="look-style"') && pub.includes('id="look-script"'), 'the published page carries the look');
ok(!plain.includes('id="look-script"') && !plain.includes('serviceWorker'), 'the plain build has neither the look nor the service worker');

// Storage. Validus stands alone: it reads and writes one key, its own, and touches no other app's
// storage (other apps on gazgardner86.github.io share the same browser storage). The only thing it
// restores is its own backup file.
ok(pub.includes('"key":"validus-v1"'), 'Validus is configured with its own storage key');
ok(!/legacyKey|carryFrom|gym-coach-jg|trainer3\.html/.test(pub), 'it names no other app\'s key, page or site');
// No other programme's brand anywhere: the method is described, never named. (This check is the
// one place the name appears, spelled out so the test can look for it.)
const BRAND = new RegExp(['jugger' + 'naut', 'chad wesley', 'jts' + 'strength', 'training sys' + 'tems'].join('|'), 'i');
for (const f of SOURCES.concat(['README.md', 'CLAUDE.md', 'package.json', 'tests/app.e2e.mjs', 'tests/look.e2e.mjs', 'tests/engine.test.mjs', 'tests/methodology-lock.test.mjs'])) {
  ok(!BRAND.test(readFileSync(path.join(root, f), 'utf8')), `${f} names no other programme or coach`);
}
ok(!BRAND.test(pub) && !/youtube\.com\/watch/.test(pub), 'nor does the published page, and it links to no hand-picked videos');
const writes = appSrc.match(/localStorage\.(setItem|removeItem|clear)\(/g) || [];
ok(writes.length === 1 && /localStorage\.setItem\(KEY,/.test(appSrc), 'the app writes to exactly one storage key, its own, and never removes or clears');
const reads = appSrc.match(/localStorage\.getItem\(([^)]*)\)/g) || [];
ok(reads.length > 0 && reads.every(r => r === 'localStorage.getItem(KEY)'), 'and reads only that key (' + reads.join(', ') + ')');
ok(!/'plain'|\bPLAIN\b|V1KEY|measureSites|canCarryOn|legacyAvailable/.test(appSrc), 'none of the older apps\' modes are left in the code');
ok(!/importLegacy|legacy-file|upload-legacy|legacyMovements|LEGACY_NAME|migrateV3|migrateRepRanges/.test(appSrc + readFileSync(path.join(root, 'src', 'programme.js'), 'utf8')), 'and nothing reads or upgrades another app\'s data');

// --- the home-screen icons are opaque full squares ---
// iOS rounds the corners itself and paints any transparent pixel black, so the corners of every
// icon must be one opaque colour. Read from the PNG itself.
function pngPixels(file) {
  const d = readFileSync(file);
  let o = 8, w = 0, h = 0, ct = 0; const idat = [];
  while (o < d.length) {
    const len = d.readUInt32BE(o), type = d.toString('latin1', o + 4, o + 8), body = d.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = body.readUInt32BE(0); h = body.readUInt32BE(4); ct = body[9]; }
    if (type === 'IDAT') { idat.push(body); }
    o += 12 + len;
  }
  const bpp = ct === 6 ? 4 : ct === 2 ? 3 : 0;
  if (!bpp) { throw new Error(file + ': expected an RGB or RGBA png'); }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[y * stride + x - bpp] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= bpp && y ? px[(y - 1) * stride + x - bpp] : 0;
      let v = row[x];
      if (f === 1) { v += a; } else if (f === 2) { v += b; } else if (f === 3) { v += (a + b) >> 1; }
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[y * stride + x] = v & 255;
    }
  }
  return { w, h, bpp, at: (x, y) => Array.from(px.subarray(y * stride + x * bpp, y * stride + x * bpp + bpp)) };
}
for (const [name, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
  const img = pngPixels(path.join(root, 'docs', name));
  ok(img.w === size && img.h === size, `${name} is ${size} by ${size}`);
  const corners = [[0, 0], [img.w - 1, 0], [0, img.h - 1], [img.w - 1, img.h - 1], [img.w >> 1, 0], [0, img.h >> 1]].map(([x, y]) => img.at(x, y));
  ok(corners.every(c => c.join() === corners[0].join()), `${name}: the corners and edges are one colour (${corners.map(c => c.join('.')).join(' | ')})`);
  ok(img.bpp === 3 || corners[0][3] === 255, `${name}: the corners are opaque`);
}


// --- the icon links carry a fingerprint of the file, so a corrected icon is fetched, not reused ---
const fp = (f) => createHash('sha1').update(readFileSync(path.join(root, 'docs', f))).digest('hex').slice(0, 8);
ok(pub.includes(`<link rel="apple-touch-icon" href="./apple-touch-icon.png?v=${fp('apple-touch-icon.png')}">`), 'the touch icon link carries the fingerprint of the current icon file');
ok(pub.includes(`<link rel="icon" href="./icon-192.png?v=${fp('icon-192.png')}">`), 'and so does the tab icon');

console.log(`published-build.test.mjs: ${checks} checks passed`);
