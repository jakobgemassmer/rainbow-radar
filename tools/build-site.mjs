// Seite für die Veröffentlichung zusammenstellen: nur die App (ohne tests/, tools/, Testdaten), JavaScript gebündelt, CSS und
// klassische Skripte minimiert. Variablennamen bleiben wie im Quelltext (lesbare Fehlermeldungen).
//   js/app.js                  alle Module der App in einer Datei; TEST_MODULES gibt sie als Export weiter
//   js/config/sources.js       eigene Datei: Hier fragen laufende Apps – auch ältere – nach einer neuen Version (js/app-update.js)
//   js/dwd-coverage.js, js/cities.js   eigene Dateien: werden erst bei Bedarf geladen (js/dwd-radar.js, js/radar-place.js)
//   js/splash.js               eigene Datei: das Startbild läuft, bevor app.js geladen ist
//   js/nowcast-worker.js, js/tile-worker.js   je ein Bündel (eigener Kontext)
//   js/files.js                Liste der Dateien entsprechend gekürzt
//   zugang/                    Startseite und Verwaltung der Einladungen (cloudflare/seiten); radar.js darin ist ein eigenes Bündel, weil Gäste js/ nicht abrufen können
// Danach prüft das Skript, dass jede Datei der Offline-Liste da ist und kein Bündel eine fehlende Datei importiert.
// Die E2E-Tests laufen in CI gegen genau diesen Stand (E2E_SITE), der Quelltext im Repository bleibt unverändert.
// Aufruf: node tools/build-site.mjs [Ziel, Vorgabe _site]   (braucht esbuild: npm install --no-save esbuild@0.25.12)
import { appendFileSync, cpSync, mkdirSync, rmSync, existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import vm from 'node:vm';
import * as esbuild from 'esbuild';

const OUT = process.argv[2] || '_site';
const PARTS = ['index.html', 'sw.js', 'manifest.webmanifest', 'LICENSE', '.nojekyll', 'css', 'icons', 'vendor'];
const CLASSIC = ['js/theme-boot.js', 'js/files.js', 'js/start-guard.js'];
const APART = ['js/config/sources.js', 'js/dwd-coverage.js', 'js/cities.js'];
/** Startbild: eigenes Modul neben app.js, läuft vor ihm (index.html) */
const SPLASH = 'js/splash.js';
const WORKERS = ['js/nowcast-worker.js', 'js/tile-worker.js'];
/** Module, in die die E2E-Tests hineinsehen (tests/e2e.cjs): Export von js/app.js unter diesem Namen */
const TEST_MODULES = { state: 'state', sheet: 'sheet', charts: 'charts', 'rain-soon': 'rainSoon', station: 'station', hero: 'hero' };

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
for (const f of PARTS) cpSync(f, `${OUT}/${f}`, { recursive: true });
cpSync('cloudflare/seiten', `${OUT}/zugang`, { recursive: true });

const shell = (file) => { const ctx = { self: {} }; vm.runInNewContext(readFileSync(file, 'utf8'), ctx); return ctx.self.RR_FILES; };
const walk = (d) => readdirSync(d).flatMap((n) => { const p = `${d}/${n}`; return statSync(p).isDirectory() ? walk(p) : [p]; });
const kb = (n) => `${Math.round(n / 1024)} KB`;

const minify = { minifyWhitespace: true, minifySyntax: true, charset: 'utf8', legalComments: 'none', logLevel: 'warning' };
const plain = (files, o) => esbuild.build({ entryPoints: files, outdir: OUT, outbase: '.', ...minify, ...o });
/** Importe der eigenen Dateien (APART) stehen lassen, mit dem Pfad ab js/ */
const apart = { name: 'eigene Dateien', setup(b) {
  b.onResolve({ filter: /(sources|dwd-coverage|cities)\.js$/ }, (a) => (a.kind === 'entry-point' ? null : { path: `./${/sources/.test(a.path) ? 'config/sources.js' : a.path.split('/').pop()}`, external: true }));
} };
const bundle = (o) => esbuild.build({ bundle: true, format: 'esm', target: 'es2022', ...minify, ...o });

await Promise.all([
  plain([...walk('css').filter((f) => f.endsWith('.css')), 'sw.js']),
  plain(CLASSIC, { target: 'es2020' }), // auch auf Geräten, die für die App selbst zu alt sind
  bundle({ stdin: { resolveDir: 'js', contents: `import './app.js';\n${Object.entries(TEST_MODULES).map(([f, n]) => `export * as ${n} from './${f}.js';`).join('\n')}` }, outfile: `${OUT}/js/app.js`, plugins: [apart] }),
  bundle({ entryPoints: ['cloudflare/seiten/radar.js'], outfile: `${OUT}/zugang/radar.js` }),
  bundle({ entryPoints: [...APART, ...WORKERS, SPLASH], outdir: OUT, outbase: '.' }),
]);

// Offline-Liste: statt der einzelnen Module die Bündel
const src = shell('js/files.js'), start = ['js/app.js', 'js/config/sources.js'];
const listed = readFileSync(`${OUT}/js/files.js`, 'utf8').replace(/start:\s*\[[^\]]*\]/, `start:${JSON.stringify(start)}`);
writeFileSync(`${OUT}/js/files.js`, listed);
const site = shell(`${OUT}/js/files.js`), all = [...site.more, ...site.start].filter(Boolean);
const missing = all.filter((f) => !existsSync(`${OUT}/${f}`));
// jeder Import und jeder Worker eines Bündels muss in der Offline-Liste stehen
for (const f of walk(`${OUT}/js`)) {
  const js = readFileSync(f, 'utf8');
  for (const [, , p] of js.matchAll(/(from|import|import\(|new URL\()\s*["'](\.[^"'?]+\.js)["']/g)) {
    const target = join(dirname(f), p).slice(join(OUT).length + 1);
    if (!all.includes(target)) missing.push(`${target} (in ${f})`);
  }
}
if (site.start.join() !== start.join()) missing.push('js/files.js: „start“ nicht ersetzt');
if (missing.length) { console.error('Fehlt in der Seite:', missing.join(', ')); process.exit(1); }

// Kennung des Inhalts am Ende von sw.js: Wird dieselbe Version neu ausgeliefert, ist sw.js damit eine andere Datei – die App
// bemerkt das beim nächsten Öffnen und lädt alle Dateien neu (js/app-update.js)
const hash = createHash('sha256');
for (const f of [...all].sort()) hash.update(f).update(readFileSync(`${OUT}/${f}`));
appendFileSync(`${OUT}/sw.js`, `// ${hash.digest('hex')}\n`);

const sum = (files, size) => files.reduce((s, f) => s + size(readFileSync(f)), 0);
const before = [...src.start, ...WORKERS], after = [...start.map((f) => `${OUT}/${f}`), ...WORKERS.map((f) => `${OUT}/${f}`)];
console.log(`JavaScript: ${src.start.length} Module beim Start -> ${start.length} Dateien; ${kb(sum(before, (b) => b.length))} -> ${kb(sum(after, (b) => b.length))}, gepackt ${kb(sum(before, (b) => gzipSync(b).length))} -> ${kb(sum(after, (b) => gzipSync(b).length))}`);
console.log(`${all.length} Dateien der Offline-Liste vorhanden`);
