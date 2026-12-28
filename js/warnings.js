// Warnungen: amtlich (DWD, nur Deutschland) + selbst berechnete Hinweise aus der Vorhersage.
// computeWarnings() ist rein (ohne DOM) und lässt sich isoliert testen.
import { WARN_CONFIG, WARN_HOURS, MIN_LEVEL, WARN_GAP_H, WARN_RAIN_SUM_H, WARN_SNOW_SUM_H, WARN_DWD_COVERS } from './config/thresholds.js';
import { fetchJSON } from './api.js';
import { inGermany } from './math.js';
import { snowShare, precipKind, isBlackIce } from './wx.js';
import { DRIZZLE_CODES, isFreezing } from './weathercodes.js';
import { DWD_URL, DWD_LAYER, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { HOUR_S, DAY_S } from './time.js';
import { coord, coordKey, clampText, finite } from './util.js';
import { placeCache } from './place-cache.js';

export const LEVEL_NAMES = { 1: 'Gering', 2: 'Markant', 3: 'Schwer', 4: 'Extrem' };

/**
 * Berechnete Hinweise für die nächsten WARN_HOURS Stunden (js/config/thresholds.js).
 * @param d  normalisierte Vorhersage (api.normalizeForecast)
 * @returns  [{ id, source:'calc', kind, title, level, start, end, open, peak:{type,value} }] – open: Er reicht bis an den Rand der
 *           WARN_HOURS Stunden, das wahre Ende ist nicht bekannt
 */
export function computeWarnings(d, cfg = WARN_CONFIG, hours = WARN_HOURS) {
  const h = d?.hourly;
  if (!h || !h.time?.length) return [];
  const s = Math.max(0, d.hourIndex ?? 0);
  const e = Math.min(h.time.length, s + hours);
  const val = (arr, i) => (arr?.[i] == null ? null : arr[i]);
  /** Genug Läufe und Feinmodelle mit Starkregen (js/rain.js: heavy)? Schnee hat seinen eigenen Hinweis */
  const maybeHeavy = (i) => val(h.heavy, i) >= cfg.rainMaybe.share && precipKind(val(h.precip, i), val(h.snow, i), val(h.code, i), val(h.temp, i)) !== 'snow';
  const out = [];

  // Starkregen (Summe über WARN_RAIN_SUM_H) und Schneefall (über WARN_SNOW_SUM_H): Stunden, die dazu beitragen
  // Starkregen zählt nur, was flüssig fällt: Schnee hat seinen eigenen Hinweis
  const rainMm = h.precip?.map((mm, k) => (mm == null ? mm : mm * (1 - snowShare(mm, h.snow?.[k]))));
  const rainSum = sumHits(rainMm, s, e, WARN_RAIN_SUM_H, cfg.rain);
  const snowSum = sumHits(h.snow, s, e, WARN_SNOW_SUM_H, cfg.snow);

  // Für jede Art: pro Stunde {level, title, peak}; danach zu Zeiträumen zusammenfassen
  const kinds = {
    gust(i) {
      const g = val(h.gust, i);
      if (g == null) return null;
      return pickMin(cfg.gust, g, { type: 'wind', value: g });
    },
    frost(i) {
      const t = val(h.temp, i);
      if (t == null) return null;
      let hit = null;
      for (const c of cfg.frost) if (t <= c.max) hit = { level: c.level, title: c.title, peak: { type: 'tempMin', value: t } };
      return hit;
    },
    ice(i) {
      const c = cfg.ice;
      const t = val(h.temp, i), p = val(h.precip, i) || 0, code = val(h.code, i);
      if (isFreezing(code)) {
        const hard = isBlackIce(code, p);
        return { level: hard ? c.blackIceLevel : c.level, title: hard ? 'Glatteis' : 'Glätte', peak: { type: 'temp', value: t, ...(hard ? {} : { cause: `Durch gefrierenden ${DRIZZLE_CODES.has(code) ? 'Niesel' : 'Regen'}` }) } };
      }
      if (t == null || p < c.precipMin) return null;
      const snowing = (val(h.snow, i) || 0) > 0;
      if (snowing && t <= c.snowTempMax) return { level: c.level, title: 'Glätte', peak: { type: 'temp', value: t, cause: 'Durch Schnee' } };
      if (!snowing && t >= c.rainTempMin && t <= c.rainTempMax) return { level: c.level, title: 'Glätte', peak: { type: 'temp', value: t, cause: 'Durch überfrierende Nässe' } };
      return null;
    },
    rain(i) {
      const p = val(rainMm, i) || 0;
      const w = rainSum[i];
      let hit = w ? { level: w.level, title: w.title } : null;
      for (const c of cfg.rain) if (p >= c.hour && (!hit || c.level > hit.level)) hit = { level: c.level, title: c.title };
      if (hit) return { ...hit, peak: { type: 'rate', value: Math.max(p, 0), sum: w?.sum ?? 0 } };
      // die angezeigte Menge ist das Mittel aller Läufe: Einzelne Güsse zeigt nur ihr Anteil
      const { level, title } = cfg.rainMaybe, { hour, sum } = cfg.rain[0];
      return maybeHeavy(i) ? { level, title, plain: true, peak: { type: 'heavy', hour, sum } } : null;
    },
    heat(i) {
      const a = val(h.feels, i);
      if (a == null) return null;
      return pickMin(cfg.heat, a, { type: 'tempMax', value: a });
    },
    thunder(i) {
      const c = cfg.thunder;
      const code = val(h.code, i);
      if (!c.codes.includes(code)) return null;
      const g = val(h.gust, i) || 0, p = val(h.precip, i) || 0;
      let hit = c.hail[code] ? { ...c.hail[code] } : null;
      for (const l of c.levels) {
        if ((g >= l.gust || p >= l.rain) && (!hit || l.level > hit.level)) hit = { level: l.level, title: l.title };
      }
      if (!hit && maybeHeavy(i)) hit = { level: c.levels[0].level, title: c.levels[0].title };
      // ohne Begleiterscheinung nur, wenn die Feinmodelle es für wahrscheinlich halten (js/hires.js: hourly.storm)
      if (!hit && val(h.storm, i) >= c.likely.storm) hit = { level: c.likely.level, title: c.likely.title, plain: true };
      return hit && { ...hit, peak: { type: 'wind', value: g } };
    },
    snow(i) {
      const w = snowSum[i];
      return w ? { level: w.level, title: w.title, peak: { type: 'snow', value: w.sum } } : null;
    },
  };

  for (const [kind, fn] of Object.entries(kinds)) {
    let cur = null;
    let plain = false; // bisher nur ein einfaches Gewitter bzw. „möglich“, die Angabe mit Werten geht bei gleicher Stufe vor
    let min = 0;       // erreichte Schwelle: Bei gleicher Stufe gibt die höhere den Titel („Schwere Sturmböen“)
    let gap = 0;
    const flush = () => {
      if (cur) out.push(cur);
      cur = null;
    };
    for (let i = s; i < e; i++) {
      const r = fn(i);
      if (r && r.level >= MIN_LEVEL) {
        gap = 0;
        if (!cur) {
          cur = { id: `calc-${kind}-${h.time[i]}`, source: 'calc', kind, title: r.title, level: r.level,
            start: h.time[i], end: h.time[i] + HOUR_S, peak: r.peak };
          plain = !!r.plain; min = r.min ?? 0;
        } else {
          cur.end = h.time[i] + HOUR_S;
          if (r.level > cur.level || (r.level === cur.level && ((plain && !r.plain) || (r.min ?? 0) > min))) {
            cur.level = r.level; cur.title = r.title;
            plain = !!r.plain; min = r.min ?? 0;
          }
          cur.peak = mergePeak(cur.peak, r.peak);
        }
      } else if (cur && ++gap > WARN_GAP_H) {
        flush(); // mehr als eine Stunde Pause => neuer Zeitraum
      }
    }
    if (cur && !gap) cur.open = true;
    flush();
  }
  return out.sort(byLevel);
}
const byLevel = (a, b) => b.level - a.level || a.start - b.start;

function pickMin(list, v, peak) {
  let hit = null;
  for (const c of list) if (v >= c.min) hit = { level: c.level, title: c.title, min: c.min, peak };
  return hit;
}

/**
 * Summen-Hinweis über ein gleitendes Fenster von n Stunden: Erreicht ein Fenster eine Stufe (levels[].sum,
 * aufsteigend), bekommt jede Stunde darin mit Niederschlag diese Stufe – die höchste aller Fenster, zu denen sie
 * gehört, dazu die größte Summe. So beginnt der Hinweis mit der ersten Stunde, die zur Summe beiträgt, und endet
 * mit der letzten, statt erst bei erreichter Summe zu beginnen oder vor dem Ende aufzuhören.
 * @returns je Stunde { level, title, sum } oder undefined
 */
function sumHits(arr, s, e, n, levels) {
  const hits = [];
  if (!arr) return hits;
  for (let a = s; a < e; a++) {
    const b = Math.min(e, a + n);
    let sum = 0;
    for (let k = a; k < b; k++) sum += arr[k] || 0;
    let lv = null;
    for (const c of levels) if (sum >= c.sum) lv = c;
    if (!lv) continue;
    for (let k = a; k < b; k++) {
      if (!((arr[k] || 0) > 0)) continue;
      const x = hits[k];
      if (!x) hits[k] = { level: lv.level, title: lv.title, sum };
      else {
        if (lv.level > x.level) Object.assign(x, { level: lv.level, title: lv.title });
        x.sum = Math.max(x.sum, sum);
      }
    }
  }
  return hits;
}

function mergePeak(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.type === 'tempMin' || a.type === 'temp') return b.value < a.value ? b : a;
  if (a.type === 'heavy' || b.type === 'heavy') return a.type === 'heavy' ? b : a; // „möglich“: angezeigte Mengen gehen vor
  if (a.type === 'rate') return { ...a, value: Math.max(a.value, b.value), sum: Math.max(a.sum || 0, b.sum || 0) };
  return b.value > a.value ? b : a;
}

// ---------------- Amtliche Warnungen: DWD ----------------

export const DWD_FIELDS = ['IDENTIFIER', 'EVENT', 'SEVERITY', 'ONSET', 'EXPIRES', 'HEADLINE', 'DESCRIPTION', 'INSTRUCTION',
  'SENDERNAME', 'EC_GROUP', 'STATUS', 'MSGTYPE', 'ALTITUDE', 'PARAMETERNAME', 'PARAMETERVALUE'];
export const SEVERITY = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
const severity = (s) => (typeof s === 'string' && Object.hasOwn(SEVERITY, s) ? SEVERITY[s] : 1);
/** Text aus der DWD-Antwort: nur Strings, Länge begrenzt */
const txt = (v, max = LIMITS.warnText) => clampText(v, max);
const short = (v) => txt(v, LIMITS.warnShort);
/** Zeitangabe (ISO) in Sekunden; fehlt sie oder ist sie ungültig: null */
const seconds = (v) => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t / 1000 : null; };

/** Untergrenze der Warnung in m über dem Meer: Der DWD nennt sie in Fuß (4921,26 = 1500 m), 0: ganze Gemeinde */
const M_PER_FT = 0.3048;
const lowest = (ft) => Math.round((finite(ft) ?? 0) * M_PER_FT);
/** Böen einer Windwarnung [von, bis] in km/h: „60-70 [km/h]“, „~65“ (gleiche Werte), „<85“ (von: null), „>140“ (bis: null); sonst null */
function gusts(q) {
  if (short(q.EC_GROUP).toLowerCase() !== 'wind') return null;
  const v = txt(q.PARAMETERVALUE).split(';')[txt(q.PARAMETERNAME).split(';').indexOf('gusts')];
  const m = v?.match(/^([<>~]?)\s*(\d+)(?:-(\d+))? \[km\/h\]$/);
  if (!m) return null;
  const [, sign, a, b = a] = m;
  return [sign === '<' ? null : +a, sign === '>' ? null : +b];
}

/** WFS-Abfrage der Warnungen für einen Punkt */
export function dwdUrl(lat, lon) {
  const p = new URLSearchParams({
    service: 'WFS', version: '2.0.0', request: 'GetFeature', typeName: DWD_LAYER,
    outputFormat: 'application/json',
    propertyName: DWD_FIELDS.join(','),
    CQL_FILTER: `INTERSECTS(THE_GEOM,POINT(${coord(lat)} ${coord(lon)}))`,
  });
  return `${DWD_URL}?${p}`;
}

/** Warnungen aus der WFS-Antwort: gültig, ab Stufe MIN_LEVEL, ohne Doppelte */
function parseDwd(res) {
  const now = Date.now() / 1000;
  const seen = new Set();
  const list = [];
  for (const f of Array.isArray(res?.features) ? res.features : []) {
    const q = f?.properties;
    if (!q || typeof q !== 'object') continue;
    if (q.STATUS && q.STATUS !== 'Actual') continue;
    if (q.MSGTYPE === 'Cancel') continue;
    // fehlende oder ungültige Zeit: null (gilt von jeher bzw. bis auf Weiteres, s. mergeWarnings) – nie NaN
    const start = seconds(q.ONSET), end = seconds(q.EXPIRES);
    if (end != null && end < now) continue;
    const from = lowest(q.ALTITUDE), k = `${q.EVENT}|${q.ONSET}|${q.EXPIRES}|${from}`;
    if (severity(q.SEVERITY) < MIN_LEVEL) continue; // "gering" (Minor) wie bei den berechneten weglassen
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({
      id: 'dwd-' + (short(q.IDENTIFIER) || k), source: 'dwd', kind: short(q.EC_GROUP).toLowerCase(),
      title: eventTitle(short(q.EVENT)) || short(q.HEADLINE) || 'Amtliche Warnung', headline: short(q.HEADLINE), event: short(q.EVENT),
      level: severity(q.SEVERITY), start, end, from, gust: gusts(q),
      description: txt(q.DESCRIPTION), instruction: txt(q.INSTRUCTION), sender: short(q.SENDERNAME) || 'Deutscher Wetterdienst',
    });
  }
  list.sort((a, b) => b.level - a.level || (a.start ?? -Infinity) - (b.start ?? -Infinity) || 0);
  return list;
}

const dwdCache = placeCache('warnings', async (lat, lon) => parseDwd(await fetchJSON(dwdUrl(lat, lon), { timeout: TIMEOUT_MS.warnings })), TTL_MIN.warnings);

const warnKey = (lat, lon) => coordKey(lat, lon, KEY_DECIMALS.warnings);
/** Zuletzt geholte Warnungen ohne Abruf (Start, offline) */
export const peekDwdWarnings = (lat, lon) => dwdCache.peek(warnKey(lat, lon));
/** nur Warnungen, die noch gelten (null bleibt null) */
export const inForce = (list, now = Date.now() / 1000) => list && list.filter((w) => w.end == null || w.end > now);

/** Gilt die amtliche Warnung erst oberhalb des Orts? elevation: seine Höhe (m); unbekannt: nein, lieber einmal zu viel warnen */
const isAbove = (w, elevation) => Number.isFinite(elevation) && w.from > elevation;
/** Amtliche Warnung, die am Ort jetzt oder später gilt, aus dem, was auf dem Gerät liegt (Favoriten) */
export const warnedAt = ({ lat, lon }, elevation) => !!inForce(peekDwdWarnings(lat, lon))?.some((w) => !isAbove(w, elevation));

/** Antwort des DWD für einen Ort im Land cc: Der Abruf deckt nur grob Deutschland ab, auch Salzburg oder Straßburg. Keine Warnung heißt nur
 *  in Deutschland, dass er nicht warnt, sonst null (er sagt dort nichts) */
export const dwdSays = (cc, list) => (list?.length || cc === 'DE' ? list : null);

/** Amtliche Warnungen am Ort; null außerhalb Deutschlands (dort warnt der DWD nicht); wirft, wenn der Dienst nicht antwortet und nichts gespeichert ist */
export async function fetchDwdWarnings(lat, lon, { force = false } = {}) {
  return inGermany(lat, lon) ? dwdCache.get(warnKey(lat, lon), { force }, lat, lon) : null;
}

// "SCHWERES GEWITTER mit ORKANBÖEN" -> "Schweres Gewitter mit Orkanböen"
const SMALL = new Set(['mit', 'und', 'oder', 'von', 'vor', 'in', 'durch', 'bis']);
export function eventTitle(ev) {
  if (!ev) return '';
  return ev.toLowerCase().split(/\s+/).map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/**
 * Zuerst, was am Ort gilt: amtliche Warnungen, dann berechnete Hinweise. Danach amtliche, die erst oberhalb gelten (above: true;
 * elevation: Höhe des Orts in m) – im Tal ersetzen sie auch keinen Hinweis.
 * Ein berechneter Hinweis entfällt, wenn eine amtliche Warnung derselben Art (WARN_DWD_COVERS)
 * seinen Zeitraum überschneidet – eine Frostwarnung für heute Nacht ersetzt nicht den Hinweis für morgen Nacht.
 * Amtliche Warnungen ohne Beginn oder Ende gelten von jeher bzw. bis auf Weiteres.
 * official: null, wo der DWD nichts sagt (außerhalb Deutschlands, nicht erreichbar). Eine leere Liste heißt dagegen, dass er
 * nicht warnt: Dann ist auch „Glatteis“ nur WARN_CONFIG.ice.level.
 */
const DWD_COVERS = new Map(Object.entries(WARN_DWD_COVERS)); // Schlüssel sind DWD-Gruppen (Daten der Quelle)
export function mergeWarnings(official, calc, elevation = null) {
  const covers = (o, w) => (o.start ?? -Infinity) < w.end && w.start < (o.end ?? Infinity)
    && (o.kind || '').split(/[;,\s]+/).some((k) => DWD_COVERS.get(k)?.includes(w.kind));
  if (!official) return calc;
  const { level } = WARN_CONFIG.ice;
  const here = official.filter((w) => !isAbove(w, elevation));
  const above = official.filter((w) => isAbove(w, elevation)).map((w) => ({ ...w, above: true }));
  const own = calc.filter((w) => !here.some((o) => covers(o, w))).map((w) => (w.kind === 'ice' && w.level > level ? { ...w, level } : w));
  return [...here, ...own.sort(byLevel), ...above];
}

/** Stärkste Böe (km/h), vor der der DWD am Ort warnt („60–70“: 70), oder null */
const gustOf = (w) => (w.gust && !w.above ? w.gust[1] ?? w.gust[0] : 0);
export const warnedGust = (list) => Math.max(0, ...list.map(gustOf)) || null;
/** Windwarnung des DWD am Ort aus list (mergeWarnings) oder null: { kmh: stärkste Böe, level: ihre Stufe, at(t): Böe, vor der zur Zeit t gewarnt wird, oder null } */
export function windWarning(list) {
  const kmh = warnedGust(list);
  return kmh && { kmh, level: list.find((w) => gustOf(w) === kmh).level, at: (t) => warnedGust(list.filter((w) => (w.start ?? -Infinity) <= t && (w.end ?? Infinity) >= t)) };
}

/** Zeitraum des Tages i ab jetzt, für den eine Warnung zählt: [von, bis] (s); time: Tagesanfänge der Vorhersage */
export const daySpan = (time, i, now = Date.now() / 1000) => [Math.max(time[i], now), time[i + 1] ?? time[i] + DAY_S];
/** Warnungen aus list (mergeWarnings), die im Zeitraum [von, bis] gelten */
export const warningsIn = (list, [from, to]) => list.filter((w) => (w.start ?? -Infinity) < to && (w.end ?? Infinity) > from);
