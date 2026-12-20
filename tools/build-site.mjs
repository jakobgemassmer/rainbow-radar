// Seite für GitHub Pages zusammenstellen: nur die App (ohne tests/, tools/, Testdaten), JavaScript und CSS je Datei
// minimiert – esbuild ohne Bündeln und ohne Umbenennen: Dateinamen, Exporte und Variablennamen bleiben wie im
// Quelltext, nur Kommentare und Leerraum fallen weg. Prüft danach, dass jede Datei der Offline-Liste dabei ist.
// Die E2E-Tests laufen in CI gegen genau diesen Stand (E2E_SITE), der Quelltext im Repository bleibt unverändert.
// Aufruf: node tools/build-site.mjs [Ziel, Vorgabe _site]   (braucht esbuild: npm install --no-save esbuild@0.25.12)
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const OUT = process.argv[2] || '_site';
const PARTS = ['index.html', 'sw.js', 'manifest.webmanifest', 'LICENSE', '.nojekyll', 'js', 'css', 'icons', 'vendor'];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const f of PARTS) cpSync(f, `${OUT}/${f}`, { recursive: true });

const walk = (d) => readdirSync(d).flatMap((n) => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
const files = [...walk(`${OUT}/js`), ...walk(`${OUT}/css`), `${OUT}/sw.js`].filter((f) => /\.(js|css)$/.test(f));
const size = () => files.reduce((s, f) => s + statSync(f).size, 0);
const before = size();
execFileSync('npx', ['--no-install', 'esbuild', ...files, `--outdir=${OUT}`, `--outbase=${OUT}`, '--allow-overwrite',
  '--minify-whitespace', '--minify-syntax', '--charset=utf8', '--log-level=warning'], { stdio: 'inherit' });
console.log(`${files.length} Dateien minimiert: ${Math.round(before / 1024)} KB -> ${Math.round(size() / 1024)} KB`);

// jede Datei der Offline-Liste muss in der Seite sein
const ctx = { self: {} };
vm.runInNewContext(readFileSync(`${OUT}/js/files.js`, 'utf8'), ctx);
const shell = [...ctx.self.RR_FILES.more, ...ctx.self.RR_FILES.start].filter(Boolean);
const missing = shell.filter((f) => !existsSync(`${OUT}/${f}`));
if (missing.length) { console.error('Fehlt in der Seite:', missing.join(', ')); process.exit(1); }
console.log(`${shell.length} Dateien der Offline-Liste vorhanden`);
