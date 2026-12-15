// Gemeinsame Radarquelle für die Radar-Ansicht (js/radar.js) und „Regen in X Minuten“ (js/rain-soon.js):
// die Liste der RainViewer-Radarbilder wird einmal geladen und von allen genutzt (auch beim Vorladen
// mehrerer Orte), laufende Abrufe werden geteilt. Die Kacheln selbst lädt js/radar-tiles.js (mit Cache).
import { fetchJSON } from './api.js';
import { RV_URL, RV_DEFAULT_HOST, RV_STEP_S as RV_STEP, RV_TILE, TILE_PX, LIMITS } from './config/sources.js';
import { TTL_MIN, RV_POLL, TIMEOUT_MS } from './config/timing.js';
import { MIN_MS } from './time.js';

// Antwortfelder nur in erwarteter Form übernehmen (Kacheln nur von RainViewer)
export const RV_HOST = /^https:\/\/([a-z0-9-]+\.)*rainviewer\.com$/;
export const RV_PATH = new RegExp(`^/[\\w/.-]{1,${LIMITS.rvPath}}$`);
/** Kachel im Farbschema aus RV_TILE (radar-tiles.js rechnet Regen- und Schneefarben zurück) */
const { scheme, smooth, snow } = RV_TILE;
export const rvTileUrl = (host, path, z, x, y) => `${host}${path}/${TILE_PX}/${z}/${x}/${y}/${scheme}/${smooth}_${snow}.png`;

export const RV_TTL = TTL_MIN.radarList * MIN_MS; // Radarliste höchstens so alt
// RainViewer liefert alle RV_STEP s ein Bild, meist schon unter einer Minute nach seiner Uhrzeit (js/config/timing.js: RV_POLL)
const { grace: RV_GRACE, retryMs: RV_RETRY, late: RV_LATE } = RV_POLL;

/**
 * Radarliste neu laden? Richtet sich nach dem 10-min-Takt statt nach dem Alter der Liste:
 * vor dem nächsten fälligen Bild nicht (spätestens nach RV_POLL.safety × RV_TTL zur Sicherheit doch),
 * ab RV_GRACE nach der Bilduhrzeit alle RV_RETRY, bis es da ist; bleibt es lange aus, nur noch alle RV_TTL.
 * newest: Uhrzeit (s) des neuesten Bildes oder null; fetchedAt: letzter Abruf (ms).
 */
export function radarDue(newest, fetchedAt, now = Date.now()) {
  const age = now - fetchedAt;
  if (!newest) return age > RV_TTL;
  const late = now / 1000 - (newest + RV_STEP + RV_GRACE);
  if (late < 0) return age > RV_POLL.safety * RV_TTL;
  return age > (late > RV_LATE ? RV_TTL : RV_RETRY);
}

let list = null;     // { host, past:[{ time, path }], at }
let pending = null;

/** Muss die gemeinsame Liste neu geladen werden? */
const radarListDue = () => !list || radarDue(list.past.at(-1)?.time, list.at);

/**
 * Radarliste { host, past, at } – aus dem Speicher, solange laut radarDue kein neues Bild fällig ist,
 * sonst neu geladen. past enthält nur gültige Einträge (kann leer sein). Fehler werden geworfen.
 */
export function getRadarList() {
  if (!radarListDue()) return Promise.resolve(list);
  return (pending ||= fetchJSON(RV_URL, { timeout: TIMEOUT_MS.radarList })
    .then((j) => {
      const past = (j.radar?.past || []).filter((f) => RV_PATH.test(f?.path) && Number.isFinite(f.time));
      const res = { host: RV_HOST.test(j.host) ? j.host : RV_DEFAULT_HOST, past, at: Date.now() };
      if (past.length) list = res; // leere Liste nicht merken: beim nächsten Mal gleich wieder fragen
      return res;
    })
    .finally(() => { pending = null; }));
}
