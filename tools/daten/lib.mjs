// Gemeinsame Helfer der Datenläufe: Abruf mit Wiederholung, begrenzt parallele Arbeit, Dateien schreiben, Zellen.
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { DATEN } from './config.mjs';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const RETRY_MS = 2000;

/** Abruf mit Zeitgrenze und Wiederholung (mit wachsender Pause); wirft beim letzten Fehlschlag */
export async function get(url, { tries = DATEN.tries, timeoutMs = DATEN.timeoutMs, method = 'GET' } = {}) {
  let err;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep(RETRY_MS * 2 ** (i - 1));
    try {
      const res = await fetch(url, { method, signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'rainbow-radar-daten' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      err = e;
    }
  }
  throw new Error(`${url}: ${err?.message || err}`);
}

/** fn für alle Einträge, höchstens n gleichzeitig; Ergebnisse in der Reihenfolge der Einträge. Beim ersten Fehler
 *  beginnt nichts Neues mehr; nach dem Ende der laufenden kommt der Fehler (danach schreibt keiner mehr) */
export async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0, err = null;
  const worker = async () => {
    while (!err && next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); } catch (e) { err ||= e; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  if (err) throw err;
  return out;
}

export function writeFile(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
}

/** JSON ohne Leerzeichen (die App lädt es, klein halten) */
export const writeJSON = (path, obj) => writeFile(path, JSON.stringify(obj));

export const readJSON = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null);

/** Name der Zelle (1° × 1°, Südwestecke) eines Punkts, z. B. „52_13“; negative Werte mit „m“ */
export const cellName = (lat, lon) => `${Math.floor(lat)}_${Math.floor(lon)}`.replaceAll('-', 'm');

/**
 * Stationen auf Zellen verteilen: jede Station in ihre Zelle und in jede Nachbarzelle, der sie näher als margin
 * Grad liegt – so findet ein Ort in seiner eigenen Zelle alle Stationen in der Nähe.
 * @returns Map(Zellname -> [Station])
 */
export function cells(stations, margin = DATEN.cellMargin) {
  const out = new Map();
  for (const s of stations) {
    const names = new Set();
    for (const dLat of [-margin, 0, margin]) for (const dLon of [-margin, 0, margin]) names.add(cellName(s.lat + dLat, s.lon + dLon));
    for (const n of names) {
      if (!out.has(n)) out.set(n, []);
      out.get(n).push(s);
    }
  }
  return out;
}

/** Liegt der Punkt im Gebiet a ({ lat: [s, n], lon: [w, e] }) mit Rand m (Grad)? */
export const inArea = (lat, lon, a, m = 0) => lat >= a.lat[0] - m && lat <= a.lat[1] + m && lon >= a.lon[0] - m && lon <= a.lon[1] + m;

/** Zahl auf d Nachkommastellen */
export const round = (v, d = 1) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
