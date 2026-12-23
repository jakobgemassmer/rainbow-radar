// Ein Datenlauf (.github/workflows/daten.yml): Satellitenkacheln, MOSMIX und Messwerte im Ordner des Datenzweigs
// erneuern, soweit der DWD Neues hat, und meta.json schreiben. Jeder Teil für sich: Scheitert einer, bleibt sein
// voriger Stand, die anderen laufen weiter. Fehlschlag (Exit 1) nur, wenn ein Teil zu alt ist – dann meldet GitHub
// den roten Lauf. meta.json ändert sich nur mit den Daten (keine Prüfzeit), sonst gäbe es bei jedem Lauf einen Commit.
// Aufruf: node tools/daten/run.mjs <Ordner>
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSat } from './sat.mjs';
import { buildMosmix } from './mosmix.mjs';
import { buildObs } from './obs.mjs';
import { DATEN } from './config.mjs';
import { readJSON, writeJSON, writeFile } from './lib.mjs';

const HOUR_S = 3600;
const README = `# Daten für Rainbow Radar

Dieser Zweig wird automatisch geschrieben (Workflow „Daten“, \`tools/daten/\` im Zweig main) und bei jedem Lauf
ersetzt. Bitte nichts von Hand ändern.

| Pfad | Inhalt | Quelle |
|---|---|---|
| \`sat/<Unixzeit>/<z>/<x>/<y>.jpg\` | Die zwei neuesten Satellitenbilder Meteosat (tagsüber Farbbild, nachts Infrarot) als Kacheln 256 × 256, Web-Mercator | © EUMETSAT, Deutscher Wetterdienst (Geodienst) |
| \`mosmix/<Zelle>.json\` | Stationsvorhersage MOSMIX_S: Temperatur je Stunde | Deutscher Wetterdienst |
| \`obs/<Zelle>.json\` | Messwerte der Stationen: Temperatur, Bewölkung, Sonnenscheindauer und Niederschlag je Stunde | Deutscher Wetterdienst |
| \`stationen.json\` | Stationen (Kennung, Name, Lage, Höhe) | Deutscher Wetterdienst |
| \`meta.json\` | Stand der einzelnen Teile (Unixzeit in Sekunden) | |

Zelle: Südwestecke eines Gebiets von 1° × 1°, z. B. \`52_13\`; jede Datei enthält auch die Stationen bis 0,25° um die Zelle.

Daten des Deutschen Wetterdienstes (Open Data, https://opendata.dwd.de), aufbereitet (Auswahl, Einheiten, Kacheln).
`;

const parts = [
  { key: 'sat', build: (dir, prev) => buildSat(dir, prev), age: (m) => m.t, staleH: DATEN.sat.staleH },
  { key: 'mosmix', build: (dir, prev, tmp) => buildMosmix(dir, prev, tmp), age: (m) => m.issued, staleH: DATEN.mosmix.staleH },
  { key: 'obs', build: (dir, prev) => buildObs(dir, prev), age: (m) => m.t1, staleH: DATEN.obs.staleH },
];

const dir = process.argv[2];
if (!dir) { console.error('Aufruf: node tools/daten/run.mjs <Ordner>'); process.exit(2); }
const prev = readJSON(join(dir, 'meta.json')) || {};
const meta = { v: 1 }, tmp = mkdtempSync(join(tmpdir(), 'daten-'));
const now = Date.now() / 1000;
let stale = 0;
for (const p of parts) {
  const t = Date.now();
  try {
    meta[p.key] = await p.build(dir, prev[p.key], tmp);
    console.log(`${p.key}: ${meta[p.key] === prev[p.key] ? 'unverändert' : 'neu'} (${((Date.now() - t) / 1000).toFixed(1)} s) ${JSON.stringify({ ...meta[p.key], ranges: undefined })}`);
  } catch (e) {
    meta[p.key] = prev[p.key] ?? null;
    console.log(`${p.key}: Fehler, voriger Stand bleibt – ${e.message}`);
  }
  const at = meta[p.key] && p.age(meta[p.key]), ageH = at ? (now - at) / HOUR_S : Infinity;
  if (ageH > p.staleH) { stale++; console.log(`${p.key}: zu alt (${Number.isFinite(ageH) ? ageH.toFixed(1) + ' h' : 'keine Daten'}, Grenze ${p.staleH} h)`); }
}
rmSync(tmp, { recursive: true, force: true });
writeJSON(join(dir, 'meta.json'), meta);
writeFile(join(dir, 'README.md'), README);
process.exit(stale ? 1 : 0);
