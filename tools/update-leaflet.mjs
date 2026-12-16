// Leaflet auf die neueste Version (oder --version X.Y.Z) aktualisieren.
// Wird von der Wartungs-Action benutzt, die daraus einen Pull Request macht – nichts geht ungeprüft live.
//
//   node tools/update-leaflet.mjs                  neueste Version von npm
//   node tools/update-leaflet.mjs --version 1.9.5  bestimmte Version
//
// Ablauf: Paket von npm laden → Prüfsumme (sha512) gegen die Registry prüfen → dist/leaflet.js,
// dist/leaflet.css und LICENSE nach vendor/leaflet-<neu>/ → alten Ordner entfernen →
// Verweise in js/config/sources.js (LEAFLET_DIR) und js/files.js umstellen → App-Version (Patch) erhöhen.
// In GitHub Actions werden old/new/major nach $GITHUB_OUTPUT geschrieben.
import { readFileSync, writeFileSync, readdirSync, mkdirSync, copyFileSync, rmSync, appendFileSync, mkdtempSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = { 'dist/leaflet.js': 'leaflet.js', 'dist/leaflet.css': 'leaflet.css', LICENSE: 'LICENSE' };

const out = (k, v) => { if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };
const fail = (msg) => { console.error(`✘ ${msg}`); process.exit(1); };

function edit(rel, fn) {
  const p = join(ROOT, rel);
  const before = readFileSync(p, 'utf8');
  const after = fn(before);
  if (after === before) fail(`${rel}: erwartete Stelle nicht gefunden`);
  writeFileSync(p, after);
}

const oldDir = readdirSync(join(ROOT, 'vendor')).find((d) => /^leaflet-\d+\.\d+\.\d+$/.test(d));
if (!oldDir) fail('vendor/leaflet-<version> nicht gefunden');
const oldV = oldDir.slice('leaflet-'.length);

const want = process.argv[process.argv.indexOf('--version') + 1];
const tag = process.argv.includes('--version') ? want : 'latest';
const meta = await (await fetch(`https://registry.npmjs.org/leaflet/${tag}`)).json();
const newV = meta.version;
if (!/^\d+\.\d+\.\d+$/.test(newV || '')) fail(`Keine stabile Version gefunden (${tag} → ${newV})`);
if (newV === oldV) { console.log(`Leaflet ${oldV} ist aktuell – nichts zu tun.`); process.exit(0); }
// Ältere Version nur, wenn sie ausdrücklich verlangt wird (--version), nie automatisch
const cmp = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };
const downgrade = cmp(newV, oldV) < 0;
if (downgrade && tag === 'latest') fail(`npm meldet ${newV} als neueste Version, eingebunden ist aber ${oldV} – keine automatische Rückstufung.`);

// Paket laden und Prüfsumme kontrollieren
const tgz = Buffer.from(await (await fetch(meta.dist.tarball)).arrayBuffer());
const [algo, want64] = String(meta.dist.integrity).split('-');
if (algo !== 'sha512') fail(`Unerwartetes Prüfsummenverfahren: ${algo}`);
if (createHash('sha512').update(tgz).digest('base64') !== want64) fail('Prüfsumme des Downloads stimmt nicht mit npm überein – Abbruch.');
console.log(`✔ Paket leaflet-${newV}.tgz geladen, Prüfsumme (sha512) stimmt`);

const tmp = mkdtempSync(join(tmpdir(), 'leaflet-'));
writeFileSync(join(tmp, 'pkg.tgz'), tgz);
mkdirSync(join(tmp, 'x'));
execFileSync('tar', ['-xzf', join(tmp, 'pkg.tgz'), '-C', join(tmp, 'x')]);

const newDir = `leaflet-${newV}`;
mkdirSync(join(ROOT, 'vendor', newDir), { recursive: true });
for (const [src, dst] of Object.entries(FILES)) {
  try { copyFileSync(join(tmp, 'x', 'package', src), join(ROOT, 'vendor', newDir, dst)); } catch { fail(`Datei ${src} fehlt im Paket ${newV} (Aufbau geändert?)`); }
}
rmSync(join(ROOT, 'vendor', oldDir), { recursive: true, force: true });
rmSync(tmp, { recursive: true, force: true });

// Verweise umstellen
for (const f of ['js/config/sources.js', 'js/files.js']) edit(f, (s) => s.replaceAll(`${oldDir}/`, `${newDir}/`));
// App-Version (Patch) erhöhen, damit der Service Worker die neue Datei lädt (der Speicher heißt nach der Version)
let appV;
edit('js/config/sources.js', (s) => s.replace(/APP_VERSION = '(\d+)\.(\d+)\.(\d+)'/, (_, a, b, c) => { appV = `${a}.${b}.${+c + 1}`; return `APP_VERSION = '${appV}'`; }));

const major = oldV.split('.')[0] !== newV.split('.')[0];
console.log(`✔ Leaflet ${oldV} → ${newV}${downgrade ? ' (Rückstufung)' : ''}${major ? ' (NEUE HAUPTVERSION)' : ''}, App-Version ${appV}`);
out('old', oldV); out('new', newV); out('major', major); out('downgrade', downgrade); out('app', appV);
