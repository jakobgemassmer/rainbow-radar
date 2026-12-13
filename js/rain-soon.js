// „Regen in X Minuten“ auf „Heute“: die eigene Radar-Hochrechnung (js/nowcast.js) am gewählten Ort,
// als kurzer Satz und Balken für die nächsten 90 Minuten. Bis +50 min (ab dem neuesten Radarbild)
// gilt die Hochrechnung als verlässlich, danach heißt es „möglich“ / „unsicher“ – wie im Radar.
// Wo RainViewer kein Radar hat (Abdeckungskarte), bleibt die Zeile weg, statt „trocken“ zu melden.
import { dryCode, typeCode, precipType } from './api.js';
import { WET_CODES, SNOW_CODES, DRIZZLE_CODES, MIN_PRECIP, SNOW_CM_PER_MM, snowToMm, keepCode, codeForRate, withRate, isHeavy } from './wx.js';
import { loadDbzTile, tilePixels, TILE } from './radar-tiles.js';
import { pointNowcast, lon2px, lat2px } from './nowcast.js';
import { fmtTime } from './time.js';
import { FEW } from './weathercodes.js';
import { dayHours, dayCode } from './days.js';
import { getRadarList, rvTileUrl } from './radar-source.js';

// Abdeckung: schwarz = kein Radar, durchsichtig = abgedeckt
export const coverageUrl = (host, z, x, y) => `${host}/v2/coverage/0/256/${z}/${x}/${y}/0/0_0.png`;

export const STEP = 5;           // Minuten zwischen zwei Punkten
export const SPAN = 90;          // angezeigter Zeitraum (Minuten)
const SURE = 50;          // bis hierher (ab dem neuesten Radarbild) verlässlich, wie im Radar
const MAX_AGE = 30 * 60;         // ältere Radarbilder: keine Aussage
const LEADS = Array.from({ length: (SPAN + 30) / STEP + 1 }, (_, k) => k * STEP); // 0…120 min ab Radarbild
const WET = 0.35;         // nasser Anteil des Kreises um den Ort, ab dem es dort regnet
export const TTL = 5 * 60 * 1000; // so oft neu (RainViewer liefert alle 10 min ein Bild)

// ---------------- Daten (Browser) ----------------

const covCache = new Map();
/** Hat RainViewer am Ort Radar? Unbekannt (Fehler) zählt als ja */
async function covered(host, lat, lon) {
  const z = 6, px = lon2px(lon, z), py = lat2px(lat, z);
  const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
  const url = coverageUrl(host, z, tx, ty);
  let p = covCache.get(url);
  if (!p) {
    p = tilePixels(url).catch(() => null);
    covCache.set(url, p);
    if (covCache.size > 16) covCache.delete(covCache.keys().next().value);
  }
  const d = await p;
  if (!d) return true;
  const i = (Math.floor(py - ty * TILE) * TILE + Math.floor(px - tx * TILE)) * 4;
  return d[i + 3] < 128;
}

/**
 * Hochrechnung am Ort. null, wenn es dort kein Radar gibt oder das neueste Bild zu alt ist.
 * @returns { t0, steps:[{ lead, cover, rate, peak, snow }], near } (siehe pointNowcast)
 */
export async function rainSoon(place, { signal } = {}) {
  const { host, past } = await getRadarList(); // gemeinsam mit der Radar-Ansicht und den übrigen Orten
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  if (!past.length || Date.now() / 1000 - past.at(-1).time > MAX_AGE) return null;
  if (!(await covered(host, place.lat, place.lon))) return null;
  return pointNowcast({
    loadTile: (path, z, x, y) => loadDbzTile(rvTileUrl(host, path, z, x, y)),
    past, lat: place.lat, lon: place.lon, leads: LEADS, signal,
  });
}

// ---------------- Auswertung (rein, ohne Browser testbar) ----------------

const CLEAR_SKY = 15; // % Bewölkung laut Modell, darunter gelten Radarechos als Störung
const MODEL_WET = MIN_PRECIP; // mm/h laut Modell: Stunde mit Niederschlag (wie in der Stundenleiste)

/**
 * Wettermodell zu einem Zeitpunkt: { cloud, wet } oder null.
 * cloud: größerer Wert der beiden umgebenden Stunden – Echos bei wolkenlosem Himmel sind meist
 *        Störungen (Bodenechos im Gebirge, Überreichweite).
 * wet:   Niederschlag in der Stunde, unter der der Zeitpunkt in der Stundenleiste steht (10:05 -> „10 Uhr“).
 */
export function modelAt(hourly) {
  return (t) => {
    const i = hourly?.time?.findIndex((x) => x > t) ?? -1;
    if (i <= 0) return null;
    const a = hourly.cloud?.[i - 1], b = hourly.cloud?.[i], pr = hourly.precip?.[i - 1];
    return {
      cloud: a == null && b == null ? null : Math.max(a ?? 0, b ?? 0),
      wet: pr == null ? null : pr >= MODEL_WET,
      col: hourly.time[i - 1],
    };
  };
}

/**
 * Punkte ab jetzt im 5-min-Raster des Radarbildes: [{ t, wet, rate, snow, sure, later }], der erste ≤ jetzt.
 * Mit Modell (modelAt): keine Echos bei klarem Himmel; im unsicheren Bereich (ab +50 min) zählt Radar-
 * Niederschlag nur, wenn auch das Modell für diese Stunde Niederschlag hat. later: Modell hat Niederschlag.
 */
export function timeline(nc, now = Date.now() / 1000, model = null) {
  const age = now - nc.t0;
  if (age < -300 || age > MAX_AGE) return null;
  const first = Math.max(0, Math.floor(age / 60 / STEP) * STEP);
  const byLead = new Map(nc.steps.map((s) => [s.lead, s]));
  const out = [];
  for (let lead = first; lead <= first + SPAN; lead += STEP) {
    const s = byLead.get(lead);
    if (!s) return null;
    const t = nc.t0 + lead * 60, m = model?.(t), sure = lead <= SURE;
    const clutter = m?.cloud != null && m.cloud < CLEAR_SKY;
    out.push({ t, wet: s.cover >= WET && !clutter && (sure || m?.wet !== false), rate: s.rate, cover: s.cover, snow: s.snow, sure, model: m?.wet ?? null, col: m?.col ?? null });
  }
  return out;
}

const WORDS = {
  rain: { n: 'Regen', long: 'Regen', heavy: 'Kräftiger Regen', more: 'kräftiger', shower: 'Kurzer Schauer' },
  snow: { n: 'Schnee', long: 'Schneefall', heavy: 'Starker Schneefall', more: 'stärker', shower: 'Kurzer Schneeschauer' },
};
const GAP = 4; // so viele trockene Punkte (20 min) braucht ein Ende; kürzere Lücken gehören dazu
/** Ende einer nassen Phase ab Index i: erster Punkt einer Lücke von mind. 20 min (oder bis zum Ende), sonst -1 */
function dryFrom(p, i) {
  for (let k = i; k < p.length; k++) {
    if (p[k].wet) continue;
    let n = 0;
    while (k + n < p.length && !p[k + n].wet) n++;
    if (n >= GAP || k + n === p.length) return k;
    k += n - 1;
  }
  return -1;
}
const minutes = (a, b) => Math.round((b - a) / 60 / STEP) * STEP;
function duration(min) {
  return min >= 60 ? 'Über 1 Stunde' : `Etwa ${min} Min.`;
}

/**
 * Satz für „Heute“: { title, sub, kind:'rain'|'snow', code } – nur wenn in den nächsten 90 Minuten Regen oder
 * Schnee fällt (oder aufhört); sonst null (dann zeigt die App nichts an).
 * Meldet das Modell nach dem Ende weiter Niederschlag (Stundenleiste), heißt es „lässt nach“ statt „hört auf“.
 * „Kräftig“ ab derselben Stärke wie das Symbol „Starker Regen“ (wx.js: isHeavy); regnet es schon, nur wenn
 * es jetzt kräftig ist – wie das Symbol von „jetzt“ (nowCode). Wird es erst später kräftig, steht das darunter.
 * code: Symbol zum Satz nach derselben Stärke (leicht / mäßig / stark wie Hero und Stundenleiste): fällt schon
 * etwas, die Stärke jetzt, sonst die stärkste der kommenden Phase.
 */
export function rainText(p, tz) {
  if (!p?.length) return null;
  // Unsicherer Bereich: einzelne nasse 5-min-Punkte sind Rauschen der Hochrechnung
  p = p.map((x, k) => (x.wet && !x.sure && !p[k - 1]?.wet && !p[k + 1]?.wet ? { ...x, wet: false } : x));
  const hm = (t) => fmtTime(t, tz);
  const end = p.at(-1).t;
  const wets = p.filter((x) => x.wet);
  if (!wets.length) return null;
  const W = WORDS[wets.filter((x) => x.snow).length * 2 >= wets.length ? 'snow' : 'rain'];
  const kind = W === WORDS.snow ? 'snow' : 'rain';
  // Modell sieht nach dem Ende weiter Niederschlag – so steht es in der Stundenleiste: in einer späteren
  // Stunde, oder in derselben, wenn das Ende in deren erster Hälfte liegt (sonst passt „hört auf“ zur Spalte)
  const goesOn = (k) => p.some((x) => x.t >= p[k].t + 15 * 60 && x.model === true
    && (x.col !== p[k].col || p[k].t - p[k].col < 30 * 60));
  const strong = (x) => x.wet && isHeavy(x.rate, x.snow);
  const icon = (pts) => codeForRate(Math.max(...pts.filter((x) => x.wet).map((x) => x.rate)), kind === 'snow');
  if (p[0].wet) {
    const code = icon([p[0]]);
    const stop = dryFrom(p, 1);
    if (stop < 0) {
      if (strong(p[0])) return { kind, code, title: `${W.heavy} hält an`, sub: `Mindestens bis ${hm(end)}` };
      const more = p.find(strong);
      return { kind, code, title: `${W.long} hält an`, sub: more ? `Ab ca. ${hm(more.t)} ${more.sure ? '' : 'evtl. '}${W.more}` : `Mindestens bis ${hm(end)}` };
    }
    const again = p.findIndex((x, k) => k > stop && x.wet);
    if (again >= 0) return { kind, code, title: `${W.long} hört gegen ${hm(p[stop].t)} auf`, sub: `Ab ca. ${hm(p[again].t)} ${p[again].sure ? '' : 'evtl. '}wieder ${W.n}` };
    if (goesOn(stop)) return { kind, code, title: `${W.long} lässt gegen ${hm(p[stop].t)} nach`, sub: `Später zeitweise wieder ${W.n}` };
    return { kind, code, title: `${W.long} hört gegen ${hm(p[stop].t)} auf`, sub: end - p[stop].t >= 3600 ? 'Danach über 1 Stunde trocken' : `Danach trocken bis mind. ${hm(end)}` };
  }
  const start = p.findIndex((x) => x.wet);
  const stop = dryFrom(p, start + 1);
  const phase = p.slice(start, stop < 0 ? undefined : stop);
  const heavy = phase.some(strong), code = icon(phase);
  if (!p[start].sure) {
    return { kind, code, title: `${W.n} möglich ab ca. ${hm(p[start].t)}`, sub: 'Zeitpunkt noch unsicher' };
  }
  const dur = stop < 0 ? null : minutes(p[start].t, p[stop].t);
  if (dur != null && dur <= 15 && heavy && !goesOn(stop)) {
    return { kind, code, title: `${W.shower} gegen ${hm(p[start].t)}`, sub: `Kräftig, nach ca. ${dur} Min. vorbei` };
  }
  return {
    kind, code,
    title: `${heavy ? W.heavy : W.n} ab ca. ${hm(p[start].t)}`,
    sub: dur == null ? `Hält mindestens bis ${hm(end)} an` : goesOn(stop) ? `${duration(dur)}, später zeitweise mehr` : `${duration(dur)}, danach trocken`,
  };
}

const NEAR = 0.05;   // nasser Anteil im Umkreis (~30 km), ab dem „in der Nähe“ Niederschlag fällt
const PATCHY = 0.6;  // nasser Anteil am Ort darunter: lückenhaft

/**
 * Wetter-Code für „jetzt“, abgestimmt auf das Radar (es misst, das Modell rechnet). Wo beide nicht
 * recht zusammenpassen, heißt es „Vereinzelt …“ (ein paar Tropfen möglich):
 * - Modell Niederschlag, Radar am Ort nicht: Echos am Ort oder in der Nähe -> vereinzelt Regen/Schnee;
 *   Modell Niesel (vom Radar schlecht erfasst) -> vereinzelt Niesel; sonst Bewölkung
 * - Radar Niederschlag, Modell nicht: lückenhaft -> vereinzelt, sonst Regen/Schnee nach Stärke
 * - beide Niederschlag: Art laut Modell (Schauer, Niesel …), Regen/Schnee und Stärke laut Radar
 * Ohne Radar bleibt der Modell-Code.
 * @param near nasser Anteil im Umkreis (~30 km) im neuesten Radarbild
 */
export function nowCode(cur, p, near = 0) {
  const code = cur.code;
  if (!p?.length || keepCode(code)) return code;
  const x = p[0];
  if (WET_CODES.has(code)) {
    if (x.wet) return withRate(precipType(code, x.snow), x.rate, x.snow); // Stärke wie im Satz darüber
    const snow = x.cover > 0 ? x.snow : SNOW_CODES.has(code);
    if (x.cover > 0 || near >= NEAR) return snow ? FEW.snow : FEW.rain;
    if (DRIZZLE_CODES.has(code)) return FEW.drizzle;
    return dryCode(code, 0, cur.cloud);
  }
  if (!x.wet) return code;
  if (x.cover < PATCHY) return x.snow ? FEW.snow : FEW.rain;
  return codeForRate(x.rate, x.snow);
}

/**
 * Wetter-Code für „jetzt“ genau wie im Hero von „Heute“: aktuelles Wetter des Modells (data.current),
 * abgeglichen mit der (gespeicherten) Radar-Hochrechnung am Ort. Auch für die Favoritenliste in „Orte“.
 */
export function heroCode(data, rain, now = Date.now() / 1000) {
  const p = rain ? timeline(rain, now, modelAt(data.hourly)) : null;
  return nowCode(data.current, p, rain?.near);
}

/**
 * Vorhersage mit Radarabgleich – dieselbe Grundlage für „Heute“ (Hero, Stundenleiste, Diagramm) und die
 * Vorschau (Zeile „Heute“, Tagesdetail). Abgeglichen wird nur, was die Hochrechnung abdeckt (90 Minuten):
 * „jetzt“ nach nowCode (auch als Symbol der laufenden Stunde), „Jetzt“ und die folgende Stunde nach
 * radarHours. Alle späteren Stunden bleiben Modell.
 * @returns { data, p } – data: fc.data selbst, wenn das Radar nichts ändert; p: Zeitleiste (timeline) oder null
 */
export function withRadar(data, rain, now = Date.now() / 1000) {
  const p = rain ? timeline(rain, now, modelAt(data.hourly)) : null;
  const code = nowCode(data.current, p, rain?.near);
  let hourly = radarHours(data.hourly, data.hourIndex, p, now);
  if (code === data.current.code && hourly === data.hourly) return { data, p };
  if (code !== data.current.code) {
    if (hourly === data.hourly) hourly = { ...hourly, code: hourly.code.slice() };
    hourly.code[data.hourIndex] = code;
  }
  const out = { ...data, current: { ...data.current, code }, hourly };
  out.daily = radarDays(out, data.hourly, data.hourIndex);
  return { data: out, p };
}

const round = (x, f) => Math.round(x * f) / f;
/**
 * Tageswerte der Tage mit abgeglichenen Stunden („Jetzt“ und die nächste) nachziehen: Menge und Schnee um
 * die Änderung der Stunden, Symbol neu aus den Abschnitten (js/days.js: dayCode) – so zeigt die Vorschau
 * „Heute“ dasselbe wie die Heute-Ansicht.
 */
function radarDays(d, before, start) {
  const days = dayHours(d);
  const touched = new Set();
  const daily = { ...d.daily, precip: d.daily.precip.slice(), snow: d.daily.snow.slice(), code: d.daily.code.slice() };
  for (const i of [start, start + 1]) {
    const di = days.findIndex((x) => x.hours.some((h) => h.i === i));
    if (di < 0) continue;
    touched.add(di);
    const dp = (d.hourly.precip[i] || 0) - (before.precip[i] || 0), ds = (d.hourly.snow[i] || 0) - (before.snow[i] || 0);
    if (daily.precip[di] != null) daily.precip[di] = Math.max(0, round(daily.precip[di] + dp, 10));
    if (daily.snow[di] != null) daily.snow[di] = Math.max(0, round(daily.snow[di] + ds, 100));
  }
  const next = { ...d, daily };
  for (const di of touched) daily.code[di] = dayCode(next, di) ?? daily.code[di];
  return daily;
}

/** Balkenhöhe 0…1: Anteil × Stärke (logarithmisch, 0,2 … 30 mm/h) */
export function barHeight(x) {
  if (!x.wet) return 0;
  const f = Math.log(Math.max(0.2, x.rate) / 0.2) / Math.log(30 / 0.2);
  return Math.min(1, Math.max(0.15, (0.25 + 0.75 * Math.min(1, f)) * Math.min(1, x.cover / 0.7)));
}

// ---------------- Stundenleiste: „Jetzt“ und nächste Stunde ans Radar angleichen ----------------

const RADAR_W = 0.8;  // Gewicht des Radars, wenn es die (restliche) Stunde verlässlich abdeckt
const UNSURE_W = 0.5; // Punkte ab +50 min zählen nur halb
const SURE_MIN = 3;   // so viele verlässliche Punkte (15 min) braucht das Symbol der nächsten Stunde

/**
 * Menge, Regenrisiko und Symbol der Stunden „Jetzt“ und der folgenden Stunde mit der Hochrechnung
 * abgleichen (das Modell rechnet nur alle paar Stunden neu, das Radar misst alle 10 min).
 * Gemischt wird nach Gewicht w = 0,8 × abgedeckter Anteil der (restlichen) Stunde × Verlässlichkeit
 * (Punkte ab +50 min halb): „Jetzt“ ≈ 80 % Radar, die nächste Stunde meist 30–60 %.
 * - Menge: Radar = mm/h am Ort (Stärke × nasser Anteil), gemittelt über die Punkte der Stunde
 * - Regenrisiko: Radar = Anteil der nassen Punkte
 * - Symbol der nächsten Stunde (das von „Jetzt“ bestimmt nowCode): siehe hourCode
 * @returns Kopie von hourly mit angepassten precip/snow/pop/code, oder hourly selbst ohne Radar
 */
export function radarHours(hourly, start, p, now) {
  if (!p?.length || start == null || hourly?.time?.[start] == null) return hourly;
  const out = { ...hourly, precip: hourly.precip.slice(), snow: hourly.snow.slice(), code: hourly.code.slice(), pop: hourly.pop.slice() };
  for (const i of [start, start + 1]) {
    const T = hourly.time[i];
    if (T == null) continue;
    const to = hourly.time[i + 1] ?? T + 3600, from = i === start ? Math.max(T, now) : T;
    const pts = p.filter((x) => x.t < to && (i === start || x.t >= T));
    if (!pts.length || to <= from) continue;
    const covered = Math.min(1, (pts.length * STEP * 60) / (to - from));
    const trust = pts.reduce((s, x) => s + (x.sure ? 1 : UNSURE_W), 0) / pts.length;
    const w = RADAR_W * covered * trust;
    const wet = pts.filter((x) => x.wet);
    const radarMm = wet.reduce((s, x) => s + x.rate * x.cover, 0) / pts.length;
    const model = hourly.precip[i] || 0;
    let mm = Math.round(((1 - w) * model + w * radarMm) * 10) / 10;
    if (mm < MIN_PRECIP) mm = 0;
    // Schnee ebenso mischen: Modell nach seiner Schneehöhe, Radar nach seiner Art
    const modelSnowMm = Math.min(model, snowToMm(hourly.snow[i] || 0));
    const radarSnowMm = wet.reduce((s, x) => s + (x.snow ? x.rate * x.cover : 0), 0) / pts.length;
    const cm = Math.min(mm, (1 - w) * modelSnowMm + w * radarSnowMm) * SNOW_CM_PER_MM;
    out.precip[i] = mm;
    out.snow[i] = Math.round(cm * 100) / 100;
    if (hourly.pop[i] != null) out.pop[i] = Math.round(((1 - w) * hourly.pop[i] + w * (100 * wet.length) / pts.length) / 5) * 5;
    if (i !== start) out.code[i] = hourCode(hourly.code[i], hourly.cloud?.[i], pts, mm, out.snow[i]);
  }
  return out;
}

/**
 * Symbol der nächsten Stunde: wie nowCode, aber nur mit mind. 15 min verlässlicher Radardaten (sonst
 * zählen nur abgeglichene Menge und Schneeanteil), und statt „trocken“ höchstens „Vereinzelt …“ – der Rest der
 * Stunde ist offen. Die Stärke richtet sich nach der abgeglichenen Menge, passend zum Balken.
 */
function hourCode(code, cloud, pts, mm, cm) {
  if (keepCode(code)) return code;
  const sure = pts.filter((x) => x.sure);
  if (sure.length < SURE_MIN) return typeCode(dryCode(code, mm, cloud), mm, cm);
  const wet = sure.filter((x) => x.wet);
  const radarWet = wet.length * 2 >= sure.length;
  const snow = wet.length ? wet.filter((x) => x.snow).length * 2 >= wet.length : SNOW_CODES.has(code);
  if (WET_CODES.has(code)) {
    if (radarWet) return withRate(precipType(code, snow), mm, snow);
    return DRIZZLE_CODES.has(code) ? FEW.drizzle : snow ? FEW.snow : FEW.rain;
  }
  if (!radarWet) return dryCode(code, mm, cloud);
  if (Math.max(...wet.map((x) => x.cover)) < PATCHY) return snow ? FEW.snow : FEW.rain;
  return codeForRate(mm, snow);
}
