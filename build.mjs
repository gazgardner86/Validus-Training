// Inlines src/*.js into the template and writes the self-contained app.
//
// Two outputs from the same source:
//   app.html          plain build, no look layer: what the logic tests drive
//   docs/index.html the published app: the look (src/look.html), offline cache, home-screen metadata
import { readFile, writeFile, mkdir } from 'fs/promises';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import path from 'path';

const root = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => path.join(root, 'src', ...p);

// Cache name changes with each build so a redeploy invalidates stale copies.
const VERSION = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

// Validus Training v1. Its own storage key: the only one the app ever writes or reads. (GitHub
// Pages serves every project of an account from one origin, so other apps' data can sit in the same
// browser storage; Validus never touches it, and reads no other app's backups.) A later Validus
// version that cannot read this one's data gets a key of its own too.
export const CONFIG = {
  app: 'validus', key: 'validus-v1',
  title: 'Validus Training', label: 'v1',
  file: 'validus-v1'
};

const SCRIPTS = ['engine.js', 'programme.js', 'app.js'];
const TARGETS = [
  { out: 'app.html' },
  { out: 'docs/index.html', web: true, inject: 'look.html' }
];

// A short fingerprint of an icon file. The home-screen icon is linked as icon.png?v=<fingerprint>,
// because iOS keeps the icon it fetched for an address and reuses it.
const iconVersion = (file) => createHash('sha1').update(readFileSync(path.join(root, 'docs', file))).digest('hex').slice(0, 8);

const head = () => `
<link rel="manifest" href="./manifest.webmanifest">
<meta name="theme-color" content="#0f1113">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Validus">
<link rel="apple-touch-icon" href="./apple-touch-icon.png?v=${iconVersion('apple-touch-icon.png')}">
<link rel="icon" href="./icon-192.png?v=${iconVersion('icon-192.png')}">
</head>`;

const swRegister = `
<script>
if ('serviceWorker' in navigator) {
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  });
}
</script>
</body>`;

await mkdir(path.join(root, 'docs'), { recursive: true });

for (const target of TARGETS) {
  let html = await readFile(src('template.html'), 'utf8');
  const first = `<!--SCRIPT:${SCRIPTS[0]}-->`;
  if (!html.includes(first)) throw new Error(`marker ${first} missing from template.html`);
  html = html.replace(first, `<script>window.JG_CONFIG = ${JSON.stringify(CONFIG)};</script>\n${first}`);
  for (const name of SCRIPTS) {
    const marker = `<!--SCRIPT:${name}-->`;
    if (!html.includes(marker)) throw new Error(`marker ${marker} missing from template.html`);
    const body = await readFile(src(name), 'utf8');
    html = html.replace(marker, () => `<script>\n${body}\n</script>`);
  }
  if (target.web) {
    html = html.replace('</head>', head());
    html = html.replace('</body>', swRegister);
  }
  // The look: a block of markup just above the closing body tag.
  if (target.inject) {
    const block = await readFile(src(target.inject), 'utf8');
    const at = html.lastIndexOf('</body>');
    if (at < 0) throw new Error(`no </body> in ${target.out}`);
    html = html.slice(0, at) + block + '\n' + html.slice(at);
  }
  await writeFile(path.join(root, target.out), html);
  console.log(`Built ${target.out}`);
}

const sw = (await readFile(src('sw.js'), 'utf8')).replace('__VERSION__', VERSION);
await writeFile(path.join(root, 'docs', 'sw.js'), sw);

// Its own manifest: launches index.html, named Validus under the icon (iOS cuts labels at about
// 12 characters, so the full name would show as "Validus Trai...").
await writeFile(path.join(root, 'docs', 'manifest.webmanifest'), JSON.stringify({
  name: 'Validus Training',
  short_name: 'Validus',
  start_url: './index.html',
  scope: './',
  display: 'standalone',
  background_color: '#0f1113',
  theme_color: '#0f1113',
  icons: [
    { src: './icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
  ]
}, null, 2));

console.log(`Built docs/sw.js + manifest (cache ${VERSION})`);
