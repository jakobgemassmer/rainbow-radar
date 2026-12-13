// Warnungen: amtlich (DWD, nur Deutschland) + selbst berechnete Hinweise aus der Vorhersage.
// computeWarnings() ist rein (ohne DOM) und lässt sich isoliert testen.
import { WARN_CONFIG, WARN_HOURS, MIN_LEVEL, WARN_GAP_H, DWD_AREA, WARN_RAIN_SUM_H, WARN_SNOW_SUM_H } from './config/thresholds.js';
import { fetchJSON } from './api.js';
import { DWD_URL, DWD_LAYER, KEY_DECIMALS, LIMITS } from './config/sources.js';
import { TTL_MIN, TIMEOUT_MS } from './config/timing.js';
import { coord } from './util.js';

export const LEVEL_NAMES = { 1: 'Gering', 2: 'Markant', 3: 'Schwer', 4: 'Extrem' };

/**
 * Berechnete Hinweise für die nächsten 48 h.
 * @param d  normalisierte Vorhersage (api.normalizeForecast)
 * @returns  [{ id, source:'calc', kind, title, level, start, end, peak:{type,value} }]
 */
export function computeWarnings(d, cfg = WARN_CONFIG, hours = WARN_HOURS) {
  const h = d?.hourly;
  if (!h || !h.time?.length) return [];
  const s = Math.max(0, d.hourIndex ?? 0);
  const e = Math.min(h.time.length, s + hours);
  const val = (arr, i) => (arr?.[i] == null ? null : arr[i]);
  const out = [];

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
      if (c.freezingCodes.includes(code)) return { level: c.freezingLevel, title: 'Glatteis', peak: { type: 'temp', value: t } };
      if (t == null || p < c.precipMin) return null;
      const snowing = (val(h.snow, i) || 0) > 0;
      if (snowing && t <= c.snowTempMax) return { level: c.level, title: 'Glätte', peak: { type: 'temp', value: t, cause: 'Durch Schnee' } };
      if (!snowing && t >= c.rainTempMin && t <= c.rainTempMax) return { level: c.level, title: 'Glätte', peak: { type: 'temp', value: t, cause: 'Durch überfrierende Nässe' } };
      return null;
    },
    rain(i) {
      const p = val(h.precip, i) || 0;
      let sum6 = 0;
      for (let k = Math.max(s, i - (WARN_RAIN_SUM_H - 1)); k <= i; k++) sum6 += h.precip[k] || 0;
      let hit = null;
      for (const c of cfg.rain) if (p >= c.hour || sum6 >= c.sum6) hit = { level: c.level, title: c.title };
      return hit && { ...hit, peak: { type: 'rate', value: Math.max(p, 0), sum6 } };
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
      return hit && { ...hit, peak: { type: 'wind', value: g } };
    },
    snow(i) {
      let sum12 = 0;
      for (let k = i; k < Math.min(e, i + WARN_SNOW_SUM_H); k++) sum12 += h.snow[k] || 0;
      if ((h.snow[i] || 0) <= 0) return null;
      let hit = null;
      for (const c of cfg.snow) if (sum12 >= c.sum12) hit = { level: c.level, title: c.title, peak: { type: 'snow', value: sum12 } };
      return hit;
    },
  };

  for (const [kind, fn] of Object.entries(kinds)) {
    let cur = null;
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
            start: h.time[i], end: h.time[i] + 3600, peak: r.peak };
        } else {
          cur.end = h.time[i] + 3600;
          if (r.level > cur.level) { cur.level = r.level; cur.title = r.title; }
          cur.peak = mergePeak(cur.peak, r.peak);
        }
      } else if (cur && ++gap > WARN_GAP_H) {
        flush(); // mehr als eine Stunde Pause => neuer Zeitraum
      }
    }
    flush();
  }
  return out.sort((a, b) => b.level - a.level || a.start - b.start);
}

function pickMin(list, v, peak) {
  let hit = null;
  for (const c of list) if (v >= c.min) hit = { level: c.level, title: c.title, peak };
  return hit;
}

function mergePeak(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.type === 'tempMin' || a.type === 'temp') return b.value < a.value ? b : a;
  if (a.type === 'rate') return { ...a, value: Math.max(a.value, b.value), sum6: Math.max(a.sum6 || 0, b.sum6 || 0) };
  return b.value > a.value ? b : a;
}

// ---------------- Amtliche Warnungen: DWD ----------------

export const DWD_FIELDS = ['IDENTIFIER', 'EVENT', 'SEVERITY', 'ONSET', 'EXPIRES', 'HEADLINE', 'DESCRIPTION', 'INSTRUCTION',
  'SENDERNAME', 'EC_GROUP', 'STATUS', 'MSGTYPE'];
export const SEVERITY = { Minor: 1, Moderate: 2, Severe: 3, Extreme: 4 };
const severity = (s) => (typeof s === 'string' && Object.hasOwn(SEVERITY, s) ? SEVERITY[s] : 1);
/** Text aus der DWD-Antwort: nur Strings, Länge begrenzt */
const txt = (v, max = LIMITS.warnText) => (typeof v === 'string' ? v.slice(0, max) : '');
const short = (v) => txt(v, LIMITS.warnShort);

/** Grober Rahmen um Deutschland – außerhalb wird der DWD nicht abgefragt */
export const inGermany = (lat, lon) => lat > DWD_AREA.lat[0] && lat < DWD_AREA.lat[1] && lon > DWD_AREA.lon[0] && lon < DWD_AREA.lon[1];

const dwdCache = new Map();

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

export async function fetchDwdWarnings(lat, lon, { signal, force = false } = {}) {
  if (!inGermany(lat, lon)) return [];
  const key = `${(+lat).toFixed(KEY_DECIMALS.warnings)},${(+lon).toFixed(KEY_DECIMALS.warnings)}`;
  const c = dwdCache.get(key);
  if (c && !force && Date.now() - c.at < TTL_MIN.warnings * 60 * 1000) return c.list;
  const res = await fetchJSON(dwdUrl(lat, lon), { signal, timeout: TIMEOUT_MS.warnings });
  const now = Date.now() / 1000;
  const seen = new Set();
  const list = [];
  for (const f of res.features || []) {
    const q = f.properties || {};
    if (q.STATUS && q.STATUS !== 'Actual') continue;
    if (q.MSGTYPE === 'Cancel') continue;
    const start = Date.parse(q.ONSET) / 1000;
    const end = q.EXPIRES ? Date.parse(q.EXPIRES) / 1000 : null;
    if (end && end < now) continue;
    const k = `${q.EVENT}|${q.ONSET}|${q.EXPIRES}`;
    if (severity(q.SEVERITY) < MIN_LEVEL) continue; // "gering" (Minor) wie bei den berechneten weglassen
    if (seen.has(k)) continue;
    seen.add(k);
    list.push({
      id: 'dwd-' + (short(q.IDENTIFIER) || k), source: 'dwd', kind: short(q.EC_GROUP).toLowerCase(),
      title: eventTitle(short(q.EVENT)) || short(q.HEADLINE) || 'Amtliche Warnung', headline: short(q.HEADLINE), event: short(q.EVENT),
      level: severity(q.SEVERITY), start, end,
      description: txt(q.DESCRIPTION), instruction: txt(q.INSTRUCTION), sender: short(q.SENDERNAME) || 'Deutscher Wetterdienst',
    });
  }
  list.sort((a, b) => b.level - a.level || a.start - b.start);
  dwdCache.set(key, { at: Date.now(), list });
  return list;
}

// "SCHWERES GEWITTER mit ORKANBÖEN" -> "Schweres Gewitter mit Orkanböen"
const SMALL = new Set(['mit', 'und', 'oder', 'von', 'vor', 'in', 'durch', 'bis']);
export function eventTitle(ev) {
  if (!ev) return '';
  return ev.toLowerCase().split(/\s+/).map((w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
}

/** Amtliche zuerst; berechnete Hinweise derselben Art entfallen, wenn es eine amtliche Warnung gibt */
export function mergeWarnings(official, calc) {
  const groups = { wind: ['gust'], frost: ['frost'], slipperiness: ['ice'], rain: ['rain'], heat: ['heat'],
    thunderstorm: ['thunder'], snowfall: ['snow'] };
  const covered = new Set(official.flatMap((w) => (w.kind || '').split(/[;,\s]+/).flatMap((k) => groups[k] || [])));
  return [...official, ...calc.filter((w) => !covered.has(w.kind))];
}
