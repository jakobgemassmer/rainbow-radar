// Testabdeckung der Rechenkerne als Markdown-Tabelle (für das Job-Summary in CI).
// Erwartet coverage/coverage-summary.json von c8 (siehe .github/workflows/tests.yml):
//   npx c8 --all --src js --include 'js/**/*.js' --reporter=text --reporter=json-summary npm test
//   node tools/coverage.mjs >> "$GITHUB_STEP_SUMMARY"
// Gemessen werden nur die Node-Tests; was nur der Browser ausführt (Karte, Ansichten), zählt hier als
// nicht abgedeckt – das prüfen die E2E-Tests.
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

const sum = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf8'));
const pct = (m) => `${m.pct.toFixed(0)} %`;
const row = (name, s) => `| ${name} | ${pct(s.lines)} | ${pct(s.branches)} | ${pct(s.functions)} |`;

const files = Object.entries(sum)
  .filter(([k]) => k !== 'total')
  .map(([k, s]) => [relative(process.cwd(), k), s])
  .sort((a, b) => b[1].lines.pct - a[1].lines.pct || a[0].localeCompare(b[0]));

console.log([
  '## Testabdeckung (Node-Tests)',
  '',
  '| Datei | Zeilen | Verzweigungen | Funktionen |',
  '|---|--:|--:|--:|',
  row('**gesamt**', sum.total),
  ...files.map(([f, s]) => row(`\`${f}\``, s)),
  '',
  'Dateien, die nur im Browser laufen, deckt die E2E-Suite ab.',
].join('\n'));
