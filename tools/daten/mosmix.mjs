// Stationsvorhersage MOSMIX_S: Die stündliche Datei mit allen Stationen (KMZ = gezipptes KML, entpackt rund 700 MB)
// wird als Strom gelesen; behalten werden die Stationen im Gebiet der DWD-Dienste (mit Rand) und von ihnen nur die
// Temperatur der nächsten DATEN.mosmix.hours Stunden. Ablage: mosmix/<Zelle>.json (Stationen je 1°-Zelle mit Rand)
// und stationen.json (alle behaltenen Stationen mit Lage und Höhe – die Messwerte nutzen dieselbe Liste).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DWD_AREA } from '../../js/config/thresholds.js';
import { DATEN } from './config.mjs';
import { get, cells, inArea, round, writeJSON, writeFile } from './lib.mjs';

const KELVIN = 273.15;
const tag = (line, name) => { const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(line); return m ? m[1].trim() : null; };

/**
 * KML-Zeilen (async iterierbar) lesen.
 * @param keep (lat, lon) -> boolean: welche Stationen bleiben
 * @returns { issued (s), t0 (s, erste Stunde), stations: [{ id, name, lat, lon, h, temp: [°C | null] }] }
 */
export async function parseMosmixKml(lines, keep, hours = DATEN.mosmix.hours) {
  let issued = null, t0 = null, cur = null, want = null;
  const stations = [];
  for await (const line of lines) {
    if (issued == null && line.includes('<dwd:IssueTime>')) issued = Date.parse(tag(line, 'dwd:IssueTime')) / 1000;
    else if (t0 == null && line.includes('<dwd:TimeStep>')) t0 = Date.parse(tag(line, 'dwd:TimeStep')) / 1000;
    else if (line.includes('<kml:Placemark>')) cur = {};
    else if (!cur) continue;
    else if (line.includes('<kml:name>')) cur.id = tag(line, 'kml:name');
    else if (line.includes('<kml:description>')) cur.name = tag(line, 'kml:description');
    else if (line.includes('dwd:elementName=')) want = /dwd:elementName="TTT"/.test(line) ? 'TTT' : null;
    else if (want && line.includes('<dwd:value>')) {
      cur.temp = tag(line, 'dwd:value').split(/\s+/).slice(0, hours).map((v) => (v === '-' ? null : round(+v - KELVIN)));
      want = null;
    } else if (line.includes('<kml:coordinates>')) {
      const [lon, lat, h] = tag(line, 'kml:coordinates').split(',').map(Number);
      Object.assign(cur, { lat, lon, h });
    } else if (line.includes('</kml:Placemark>')) {
      if (cur.id && cur.temp && Number.isFinite(cur.lat) && keep(cur.lat, cur.lon)) {
        stations.push({ id: cur.id, name: cur.name || '', lat: cur.lat, lon: cur.lon, h: cur.h, temp: cur.temp });
      }
      cur = null;
    }
  }
  if (!issued || !t0 || !stations.length) throw new Error('MOSMIX: Datei unvollständig');
  return { issued, t0, stations };
}

/** Stand der Datei beim DWD (Last-Modified, s) */
export async function mosmixStamp() {
  const lm = (await get(DATEN.mosmix.url, { method: 'HEAD' })).headers.get('last-modified');
  const t = Date.parse(lm || '');
  if (!Number.isFinite(t)) throw new Error('MOSMIX: kein Last-Modified');
  return t / 1000;
}

/** Datei holen und entpackt als Zeilen lesen (unzip -p; die KMZ enthält genau eine KML) */
async function download(tmp) {
  const res = await get(DATEN.mosmix.url);
  writeFile(tmp, Buffer.from(await res.arrayBuffer()));
  const unzip = spawn('unzip', ['-p', tmp]);
  const done = new Promise((ok, no) => unzip.on('close', (c) => (c ? no(new Error(`unzip: ${c}`)) : ok())));
  unzip.stdout.setEncoding('latin1'); // die KML ist ISO-8859-1 (Umlaute in Stationsnamen)
  return { lines: createInterface({ input: unzip.stdout, crlfDelay: Infinity }), done };
}

/**
 * MOSMIX neu aufbereiten, wenn es eine neue Datei gibt.
 * @returns { src, issued, t0, stations } – unverändert prev, wenn die Datei dieselbe ist
 */
export async function buildMosmix(dir, prev, tmpDir) {
  const src = await mosmixStamp();
  if (prev?.src === src) return prev;
  const tmp = join(tmpDir, 'mosmix.kmz');
  const { lines, done } = await download(tmp);
  const keep = (lat, lon) => inArea(lat, lon, DWD_AREA, DATEN.areaMargin);
  const [m] = await Promise.all([parseMosmixKml(lines, keep), done]);
  rmSync(tmp, { force: true });
  rmSync(join(dir, 'mosmix'), { recursive: true, force: true });
  for (const [cell, list] of cells(m.stations)) {
    writeJSON(join(dir, 'mosmix', `${cell}.json`), { issued: m.issued, t0: m.t0, stations: list });
  }
  writeJSON(join(dir, 'stationen.json'), m.stations.map(({ id, name, lat, lon, h }) => ({ id, name, lat, lon, h })));
  return { src, issued: m.issued, t0: m.t0, stations: m.stations.length, cells: readdirSync(join(dir, 'mosmix')).length };
}
