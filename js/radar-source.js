// Gemeinsame Radarquelle für die Radar-Ansicht (js/radar.js) und „Regen in X Minuten“ (js/rain-soon.js):
// die Liste der RainViewer-Radarbilder wird einmal geladen und von allen genutzt (auch beim Vorladen
// mehrerer Orte), laufende Abrufe werden geteilt. Die Kacheln selbst lädt js/radar-tiles.js (mit Cache).
import { fetchJSON } from './api.js';

export const RV_URL = 'https://api.rainviewer.com/public/weather-maps.json';
// Antwortfelder nur in erwarteter Form übernehmen (Kacheln nur von RainViewer)
export const RV_HOST = /^https:\/\/([a-z0-9-]+\.)*rainviewer\.com$/;
export const RV_PATH = /^\/[\w\/.-]{1,200}$/;
const RV_DEFAULT_HOST = 'https://tilecache.rainviewer.com';
/** Farbschema 2 (Universal Blue), geglättet, mit eigenen Schneefarben (radar-tiles.js rechnet beide zurück) */
export const rvTileUrl = (host, path, z, x, y) => `${host}${path}/256/${z}/${x}/${y}/2/1_1.png`;

export const RV_TTL = 5 * 60 * 1000;     // Radarliste höchstens so alt
// RainViewer liefert alle 10 min ein Bild, meist schon unter einer Minute nach seiner Uhrzeit.
const RV_STEP = 600, RV_GRACE = 30;      // s: Bildabstand, Wartezeit nach der Bilduhrzeit
const RV_RETRY = 10 * 1000;              // ms: so oft nachsehen, solange das fällige Bild noch fehlt
const RV_LATE = 10 * 60;                 // s: fehlt es länger, nur noch alle RV_TTL (Störung bei RainViewer)

/**
 * Radarliste neu laden? Richtet sich nach dem 10-min-Takt statt nach dem Alter der Liste:
 * vor dem nächsten fälligen Bild nicht (spätestens nach 2 × RV_TTL zur Sicherheit doch),
 * ab 30 s nach der Bilduhrzeit alle 10 s, bis es da ist; bleibt es lange aus, nur noch alle RV_TTL.
 * newest: Uhrzeit (s) des neuesten Bildes oder null; fetchedAt: letzter Abruf (ms).
 */
export function radarDue(newest, fetchedAt, now = Date.now()) {
  const age = now - fetchedAt;
  if (!newest) return age > RV_TTL;
  const late = now / 1000 - (newest + RV_STEP + RV_GRACE);
  if (late < 0) return age > 2 * RV_TTL;
  return age > (late > RV_LATE ? RV_TTL : RV_RETRY);
}

let list = null;     // { host, past:[{ time, path }], at }
let pending = null;

/** Muss die gemeinsame Liste neu geladen werden? */
export const radarListDue = () => !list || radarDue(list.past.at(-1)?.time, list.at);

/**
 * Radarliste { host, past, at } – aus dem Speicher, solange laut radarDue kein neues Bild fällig ist,
 * sonst neu geladen. past enthält nur gültige Einträge (kann leer sein). Fehler werden geworfen.
 */
export function getRadarList() {
  if (!radarListDue()) return Promise.resolve(list);
  return (pending ||= fetchJSON(RV_URL, { timeout: 10000 })
    .then((j) => {
      const past = (j.radar?.past || []).filter((f) => RV_PATH.test(f?.path) && Number.isFinite(f.time));
      const res = { host: RV_HOST.test(j.host) ? j.host : RV_DEFAULT_HOST, past, at: Date.now() };
      if (past.length) list = res; // leere Liste nicht merken: beim nächsten Mal gleich wieder fragen
      return res;
    })
    .finally(() => { pending = null; }));
}
