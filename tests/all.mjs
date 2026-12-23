// Alle Node-Tests nebeneinander; zeigt von jedem das Ergebnis und bei Fehlern die ganze Ausgabe (npm test).
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const run = (file) => new Promise((done) => {
  let out = '';
  const p = spawn(process.execPath, [dir + file]);
  for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ file, code, out }));
});
const results = await Promise.all(readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).map(run));
for (const { file, code, out } of results) {
  console.log(`${code ? '✘' : '✔'} ${file} (${out.match(/^✔/gm)?.length ?? 0} Prüfungen)`);
  if (code) console.log(out);
}
const bad = results.filter((r) => r.code).length;
console.log(bad ? `\n${bad} Testdatei(en) fehlgeschlagen` : '\nAlle Node-Tests bestanden');
process.exit(bad ? 1 : 0);
