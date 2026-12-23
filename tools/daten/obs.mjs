// Messwerte der Stationen (DWD „POI“): je Station eine CSV-Datei mit den letzten 25 Stunden (Temperatur, Bewölkung,
// Sonnenscheindauer und Niederschlag der Stunde u. a.), stündlich neu. Geholt werden nur die Stationen aus stationen.json (Gebiet der
// DWD-Dienste, Lage und Höhe aus MOSMIX). Ablage: obs/<Zelle>.json mit einer gemeinsamen Stundenachse.
import { rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DATEN } from './config.mjs';
import { getText, pool, cells, readJSON, writeJSON } from './lib.mjs';

const C = DATEN.obs;
const HOUR_S = 3600;
const COL = { date: 'Datum', time: 'Uhrzeit (UTC)', temp: 'Temperatur (2m)', sun: 'Sonnenscheindauer (letzte Stunde)',
  cloud: 'Wolkenbedeckung', rain: 'Niederschlag (letzte Stunde)' };
const VALUES = ['temp', 'sun', 'cloud', 'rain'];
const CENTURY = 2000;
const FORMAT = 2; // geänderte Felder: höher zählen, dann baut der nächste Lauf neu

/** Zahl aus der CSV („6,7“; „---“ = fehlt) */
const num = (s) => (s == null || s === '---' || s === '' ? null : Number(s.replace(',', '.')));

/**
 * CSV einer Station lesen.
 * @returns [{ t (s, Ende der Stunde), temp (°C), sun (min in der Stunde), cloud (%), rain (mm in der Stunde) }], älteste zuerst
 */
export function parsePoi(csv) {
  const rows = csv.trim().split(/\r?\n/).map((l) => l.split(';'));
  const head = rows.find((r) => r[0] === COL.date);
  if (!head) return [];
  const at = Object.fromEntries(Object.entries(COL).map(([k, name]) => [k, head.indexOf(name)]));
  const out = [];
  for (const r of rows.slice(rows.indexOf(head) + 1)) {
    const d = /^(\d\d)\.(\d\d)\.(\d\d)$/.exec(r[at.date] || ''), h = /^(\d\d):(\d\d)$/.exec(r[at.time] || '');
    if (!d || !h) continue;
    const t = Date.UTC(CENTURY + +d[3], +d[2] - 1, +d[1], +h[1], +h[2]) / 1000;
    const read = (k) => { const v = at[k] >= 0 ? num(r[at[k]]) : null; return Number.isFinite(v) ? v : null; };
    out.push({ t, ...Object.fromEntries(VALUES.map((k) => [k, read(k)])) });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Dateien der Liste beim DWD: Station -> Zeitpunkt der letzten Änderung (s) */
export function parseListing(html) {
  const out = new Map();
  for (const m of html.matchAll(/href="([^"]+)-BEOB\.csv"[^\n]*?(\d\d-\w{3}-\d{4} \d\d:\d\d(?::\d\d)?)/g)) {
    const t = Date.parse(`${m[2]} UTC`);
    if (Number.isFinite(t)) out.set(decodeURIComponent(m[1]).replace(/_+$/, ''), t / 1000);
  }
  return out;
}

/** Werte der Stationen auf die gemeinsame Achse (n Stunden bis end, s) legen */
export function onAxis(series, end, n = C.hours) {
  const t0 = end - (n - 1) * HOUR_S, out = Object.fromEntries(VALUES.map((k) => [k, new Array(n).fill(null)]));
  for (const x of series) {
    const i = (x.t - t0) / HOUR_S;
    if (Number.isInteger(i) && i >= 0 && i < n) for (const k of VALUES) out[k][i] = x[k];
  }
  return { t0, ...out };
}

/**
 * Messwerte neu holen, wenn der DWD neuere Dateien hat.
 * @returns { src, t1 (s, neueste Stunde), stations } – unverändert prev, wenn nichts neu ist
 */
export async function buildObs(dir, prev) {
  const known = readJSON(join(dir, 'stationen.json'));
  if (!known?.length) throw new Error('Messwerte: keine Stationsliste (stationen.json fehlt)');
  const listing = parseListing(await getText(C.url, { tries: C.tries, timeoutMs: C.timeoutMs }));
  const ours = known.filter((s) => listing.has(s.id));
  if (!ours.length) throw new Error('Messwerte: keine Station der Liste beim DWD');
  const src = Math.max(...ours.map((s) => listing.get(s.id)));
  if (prev?.src === src && prev.v === FORMAT) return prev;
  const id = (s) => (s.id.length < 5 ? s.id.padEnd(5, '_') : s.id); // Dateinamen kurzer Kennungen mit „_“ aufgefüllt
  const got = await pool(ours, C.parallel, async (s) => {
    try { return { s, rows: parsePoi(await getText(`${C.url}${id(s)}-BEOB.csv`, { tries: C.tries, timeoutMs: C.timeoutMs })) }; }
    catch { return { s, rows: [] }; } // einzelne Station fehlt: die anderen trotzdem
  });
  const ok = got.filter((g) => g.rows.length);
  if (!ok.length) throw new Error('Messwerte: keine Station lesbar');
  const end = Math.max(...ok.map((g) => g.rows.at(-1).t));
  const stations = ok.map(({ s, rows }) => {
    const { temp, sun, cloud, rain } = onAxis(rows, end);
    return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, h: s.h, temp, sun, cloud, rain };
  });
  const t0 = end - (C.hours - 1) * HOUR_S;
  rmSync(join(dir, 'obs'), { recursive: true, force: true });
  for (const [cell, list] of cells(stations)) writeJSON(join(dir, 'obs', `${cell}.json`), { t0, step: HOUR_S, stations: list });
  return { v: FORMAT, src, t1: end, stations: stations.length, missing: ours.length - ok.length, cells: readdirSync(join(dir, 'obs')).length };
}
