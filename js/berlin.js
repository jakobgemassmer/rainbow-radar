// Vorrat des Servers für Berlin (cloudflare/vorrat.js): Radar des DWD mit Vorhersage, Regen oder Schnee und die Vorhersage für
// „Berlin“, alle 5 bis 10 Minuten im Voraus geholt. So steht „Regen in X Minuten“ beim Öffnen gleich da. Das Radar gilt für
// jeden Ort in BERLIN.area – gerechnet wird auf dem Gerät, der Server erfährt nur, dass der Ort in Berlin liegt.
// Fehlt der Vorrat, ist er zu alt oder zu langsam, liefern alle Funktionen hier null: Dann fragt die App die Dienste selbst.
import { BERLIN } from './config/sources.js';
import { BERLIN_PACK as T, TIMEOUT_MS } from './config/timing.js';
import { MIN_MS } from './time.js';
import { forecastUrl } from './forecast-url.js';

const { area } = BERLIN;
const inBerlin = (lat, lon) => lat >= area.s && lat <= area.n && lon >= area.w && lon <= area.e;

/** Abruf des Vorrats; beim Start hat ihn js/theme-boot.js schon angestoßen, bevor die App geladen ist */
function ask() {
  const early = globalThis.rrBerlin;
  delete globalThis.rrBerlin;
  return early ?? fetch(BERLIN.url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS.daten) });
}

let last = null; // { until (ms), p: Promise<Vorrat|null> }
/** Der Vorrat oder null, spätestens nach BERLIN_PACK.waitMs */
function pack() {
  const now = Date.now();
  if (!last || now >= last.until || last.until - now > T.failMs) {
    const me = (last = { until: now + T.reuseMs, p: null });
    me.p = ask()
      .then((r) => (r.ok ? r.json() : null)).then((j) => (j?.radar || j?.wetter ? j : null)).catch(() => null)
      .then((j) => { if (!j) me.until = Date.now() + T.failMs; return j; });
  }
  let timer;
  return Promise.race([last.p, new Promise((done) => { timer = setTimeout(done, T.waitMs, null); })]).finally(() => clearTimeout(timer));
}

/** Gespeicherte Antwort part des Vorrats ({ at (ms), … }), wenn sie höchstens maxAgeMs alt ist, sonst null. Zeiten in der Zukunft
 *  (Uhr des Geräts geht nach) gelten als jetzt */
function fresh(part, maxAgeMs, now = Date.now()) {
  return Number.isFinite(part?.at) && now - part.at < maxAgeMs ? { ...part, at: Math.min(part.at, now) } : null;
}

/** Vorhersage aus dem Vorrat: { raw, at }, wenn url genau sie abfragt und sie neuer ist als newerThan (ms), sonst null */
export async function berlinForecast(url, { newerThan = 0, maxAgeMs }) {
  if (url !== forecastUrl(BERLIN.place.lat, BERLIN.place.lon)) return null;
  const w = fresh((await pack())?.wetter, maxAgeMs);
  return w?.url === url && w.at > newerThan ? { raw: w.j, at: w.at } : null;
}

/** Radar für einen Ort in Berlin: { radar: Antwort von Bright Sky für BERLIN.box, snow: PNG der Kachel BERLIN.snow als Blob }, sonst null */
export async function berlinRadar(lat, lon) {
  if (!inBerlin(lat, lon)) return null;
  const p = await pack(), box = p?.radar?.box, snow = fresh(p?.schnee, T.snowMin * MIN_MS);
  if (!snow || ['top', 'left', 'bottom', 'right'].some((k) => box?.[k] !== BERLIN.box[k])) return null;
  return { radar: p.radar.j, snow: new Blob([Uint8Array.from(atob(snow.png), (c) => c.charCodeAt(0))], { type: 'image/png' }) };
}
