// „Regen in X Minuten“ auf „Heute“: die eigene Radar-Hochrechnung (js/nowcast.js) am gewählten Ort – im DWD-Gebiet
// aus DWD-Messungen mit der Vorhersage des DWD (js/dwd-radar.js), sonst aus RainViewer,
// als kurzer Satz und Balken für die nächsten RADAR_SPAN_MIN Minuten. Bis RADAR_SURE_MIN (ab dem neuesten Radarbild)
// gilt die Hochrechnung als verlässlich, danach heißt es „möglich“ / „unsicher“ – wie im Radar.
// Wo RainViewer kein Radar hat (Abdeckungskarte), bleibt die Zeile weg, statt „trocken“ zu melden – außer das neueste Bild
// zeigt Echos in der Nähe: Die Abdeckungskarte ist nicht überall aktuell (Indonesien fehlt dort, obwohl es Radarbilder gibt).
import { dryCode, typeCode, isPrecipCode, precipType, snowToMm, snowShare, snowByTemp, keepCode, codeForRate, withRate, isHeavy, isSnowy, snowMajority } from './wx.js';
import { WET_CODES, SNOW_CODES, MIXED_CODES, DRIZZLE_CODES, SLEET, FEW, FEW_CODES, TO_STEADY, RATE_ROWS, wxText } from './weathercodes.js';
import { tilePixels, urgeSlot, warmTiles, TILE, dec } from './radar-tiles.js';
import { pointNowcast, nowcastZoom, warmNowcast } from './nowcast.js';
import { berlinPoint, dwdCoverage, dwdCovers, warmDwd } from './dwd-radar.js';
import { pointTiles } from './dwd-point.js';
import { lon2px, lat2px, kmPerPx } from './math.js';
import { fmtTime, HOUR_S, MIN_S } from './time.js';
import { lru } from './util.js';
import { fmtNumShort } from './units.js';
import { dayHours, nowColumn } from './days.js';
import { closeRadar, closeDays } from './settle.js';
import { RADAR, radarList } from './radar-source.js';
import {
  MIN_PRECIP, SNOW_CM_PER_MM, RADAR_WET as WET, RADAR_NEAR as NEAR, RADAR_PATCHY as PATCHY, RADAR_CLEAR_SKY as CLEAR_SKY,
  RADAR_SPAN_MIN as SPAN, RADAR_SURE_MIN as SURE, RADAR_MAX_AGE_MIN, RAIN_GAP_MIN, SHOWER_MAX_MIN, RAIN_GOES_ON_MIN,
  RADAR_WEIGHT, RADAR_HOUR_SURE_MIN, RAIN_FROM, RAIN_SAME_HOUR_MIN, RAIN_LONG_MIN, WET_DBZ,
} from './config/thresholds.js';
import { NOWCAST_STEP_MIN, CLOCK_SKEW_S } from './config/timing.js';
import { STORE, NOWCAST } from './config/tuning.js';
import { RAIN_BARS, POP_STEP } from './config/display.js';

export const STEP = NOWCAST_STEP_MIN; // Minuten zwischen zwei Punkten
// angezeigter Zeitraum SPAN, verlässlich bis SURE (ab dem neuesten Radarbild), wie im Radar (js/config/thresholds.js)
const MAX_AGE = RADAR_MAX_AGE_MIN * MIN_S; // ältere Radarbilder: keine Aussage
// 0 … RADAR_SPAN_MIN + RADAR_MAX_AGE_MIN ab Radarbild: das Bild darf bis RADAR_MAX_AGE_MIN alt sein, gezeigt wird ab jetzt
const LEADS = Array.from({ length: (SPAN + RADAR_MAX_AGE_MIN) / STEP + 1 }, (_, k) => k * STEP);

// ---------------- Daten (Browser) ----------------

const covCache = lru(STORE.coverage); // Kachel-URL -> Promise<Pixel|null>
/** Hat die Radarquelle am Ort Radar? Abdeckungskarte: schwarz = kein Radar, durchsichtig = abgedeckt. Unbekannt (Fehler) zählt als ja */
async function covered(list, lat, lon, urgent) {
  const z = RADAR.coverageZoom, px = lon2px(lon, z), py = lat2px(lat, z);
  const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
  const url = RADAR.coverageUrl(list, z, tx, ty);
  // eilig: Sonst wartet die Antwort auf „Heute“ bis zu einer Minute, wenn Karte und Vorladen das Kontingent gerade verbraucht haben
  if (urgent) urgeSlot(url);
  const p = covCache.get(url) ?? covCache.set(url, tilePixels(url, urgent).catch(() => null));
  const d = await p;
  if (!d) return true;
  const i = (Math.floor(py - ty * TILE) * TILE + Math.floor(px - tx * TILE)) * 4; // RGBA
  return d[i + 3] < 255 / 2; // eher durchsichtig als schwarz
}

/** Echos ab WET_DBZ im neuesten Bild im Umkreis NOWCAST.point.nearKm (nur die Kachel des Orts): beweisen Radar dort */
async function echoNear(list, src, lat, lon, urgent) {
  const z = nowcastZoom(NOWCAST.point.zoom), px = lon2px(lon, z), py = lat2px(lat, z);
  const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
  const t = await src.load(list, list.past.at(-1).path, z, tx, ty, urgent).catch(() => null);
  if (!t) return false;
  const r = NOWCAST.point.nearKm / kmPerPx(lat, z), x0 = px - tx * TILE, y0 = py - ty * TILE;
  for (let y = Math.max(0, Math.ceil(y0 - r)); y <= Math.min(TILE - 1, y0 + r); y++) {
    for (let x = Math.max(0, Math.ceil(x0 - r)); x <= Math.min(TILE - 1, x0 + r); x++) {
      const v = t[y * TILE + x];
      if (v && (x - x0) ** 2 + (y - y0) ** 2 <= r * r && dec(v) >= WET_DBZ) return true;
    }
  }
  return false;
}

/** Gespeichertes Ergebnis von rainSoon brauchbar? (beschädigter Speicher bringt sonst Heute zum Absturz) */
export const validRain = (r) => !!r && typeof r === 'object' && Number.isFinite(r.t0) && Array.isArray(r.steps)
  && r.steps.every((s) => s && typeof s === 'object' && Number.isFinite(s.lead));

/** Vorarbeit, solange die Radarbilder laden: Worker starten; im DWD-Gebiet die Kacheln für Regen oder Schnee schon holen */
async function warmUp({ lat, lon }) {
  warmTiles();
  await dwdCoverage();
  if (dwdCovers(lat, lon)) await warmDwd(await RADAR.frames(), RADAR, pointTiles(lat, lon));
  else warmNowcast();
}

/**
 * Hochrechnung am Ort. null, wenn es dort kein Radar gibt; Fehler, wenn es keine oder nur zu alte Bilder gibt.
 * In Berlin zuerst aus dem Vorrat des Servers (js/berlin.js), wenn der ein neueres Radarbild als than (s) hat. draft: auch ein Ergebnis mit
 * open: true nehmen, bei dem Regen oder Schnee noch offen ist (js/dwd-point.js) – wer das erlaubt, fragt danach noch einmal.
 * @returns { t0, steps:[{ lead, cover, rate, peak, snow }], near, src } (siehe pointNowcast; src: Kennung der Radarquelle)
 */
export async function rainSoon(place, { signal, urgent = false, than = 0, draft = false } = {}) {
  const ready = await berlinPoint(place.lat, place.lon, LEADS, than).catch(() => null);
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  if (ready && (draft || !ready.open)) return { ...ready, src: 'dwd' };
  if (urgent) warmUp(place).catch(() => {}); // Fehler zeigt der eigentliche Abruf
  // im DWD-Gebiet DWD (mit seiner Vorhersage), sonst RainViewer (Liste gemeinsam mit der Radar-Ansicht und den übrigen Orten)
  const list = await radarList({ lat: place.lat, lon: place.lon });
  const { past, src } = list;
  if (signal?.aborted) throw new DOMException('abgebrochen', 'AbortError');
  if (!past.length || Date.now() / 1000 - past.at(-1).time > MAX_AGE) throw new Error('Radarbilder zu alt');
  if (src === RADAR && !(await covered(list, place.lat, place.lon, urgent)) && !(await echoNear(list, src, place.lat, place.lon, urgent))) return null;
  const quick = await src.point?.(list, place.lat, place.lon, LEADS, urgent).catch(() => null); // sonst der lange Weg
  const nc = quick && !quick.open ? quick : await pointNowcast({
    loadTile: (path, z, x, y) => src.load(list, path, z, x, y, urgent),
    past, lat: place.lat, lon: place.lon, leads: LEADS, signal, ext: src.ext ? src.ext(list, urgent) : null,
  });
  return nc && { ...nc, src: src.id }; // Quelle: bestimmt, wann neu gerechnet wird (js/radar-source.js: sourceDue)
}

// ---------------- Auswertung (rein, ohne Browser testbar) ----------------

const MODEL_WET = MIN_PRECIP; // mm/h laut Modell: Stunde mit Niederschlag (wie in der Stundenleiste)

/**
 * Wettermodell zu einem Zeitpunkt: { cloud, wet, mix, temp } oder null.
 * cloud: größerer Wert der beiden umgebenden Stunden – Echos bei wolkenlosem Himmel sind meist
 *        Störungen (Bodenechos im Gebirge, Überreichweite).
 * wet:   Niederschlag in der Stunde, unter der der Zeitpunkt in der Stundenleiste steht (10:05 -> „10 Uhr“).
 * mix:   dort Schneeregen
 */
export function modelAt(hourly) {
  return (t) => {
    const i = hourly?.time?.findIndex((x) => x > t) ?? -1;
    if (i <= 0) return null;
    const a = hourly.cloud?.[i - 1], b = hourly.cloud?.[i], pr = hourly.precip?.[i - 1];
    return {
      cloud: a == null && b == null ? null : Math.max(a ?? 0, b ?? 0),
      wet: pr == null ? null : pr >= MODEL_WET,
      mix: MIXED_CODES.has(hourly.code?.[i - 1]),
      temp: hourly.temp?.[i - 1],
      col: hourly.time[i - 1],
    };
  };
}

/**
 * Punkte ab jetzt im 5-min-Raster des Radarbildes: [{ t, wet, echo, rate, cover, snow, mix, sure, model, col }], der erste ≤ jetzt.
 * Mit Modell (modelAt): keine Echos bei klarem Himmel; im unsicheren Bereich (ab RADAR_SURE_MIN) zählt Radar-
 * Niederschlag nur, wenn auch das Modell für diese Stunde Niederschlag hat. Regen oder Schnee laut Radar, solange die
 * Temperatur beides zulässt. mix: Schneeregen laut Modell (das Radar misst nur die Menge). model: Modell hat Niederschlag, col: dessen Stunde.
 */
export const timeline = (nc, now = Date.now() / 1000, model = null) => radarTrack(nc, now, model)?.p ?? null;

/** { track, p } – track: alle Punkte ab dem Radarbild (Balken der Radarkarte), p: die ab jetzt (timeline); null ohne brauchbares Bild */
function radarTrack(nc, now, model) {
  const age = now - nc.t0;
  if (age < -CLOCK_SKEW_S || age > MAX_AGE) return null;
  const first = Math.max(0, Math.floor(age / 60 / STEP) * STEP);
  const byLead = new Map(nc.steps.map((s) => [s.lead, s]));
  const all = [];
  for (let lead = 0; lead <= first + SPAN; lead += STEP) {
    const s = byLead.get(lead);
    if (s) { const t = nc.t0 + lead * 60; all.push(judge({ t, rate: s.rate, cover: s.cover, snow: s.snow, sure: lead <= SURE }, model?.(t))); } else if (lead >= first) return null;
  }
  // Unsicherer Bereich: einzelne nasse 5-min-Punkte sind Rauschen der Hochrechnung
  const track = all.map((x, k) => (x.wet && !x.sure && !all[k - 1]?.wet && !all[k + 1]?.wet ? { ...x, wet: false, echo: true } : x));
  return { track, p: track.filter((x) => x.t >= nc.t0 + first * MIN_S) };
}

/** Was ein Radarpunkt x ({ t, cover, rate, snow, sure }) neben dem Modell m (modelAt) bedeutet. echo: Das Radar sieht etwas, es zählt aber nicht als Regen */
function judge(x, m) {
  const seen = x.cover >= WET, clutter = m?.cloud != null && m.cloud < CLEAR_SKY;
  const wet = seen && !clutter && (x.sure || m?.wet !== false);
  return { ...x, wet, echo: seen && !wet, snow: snowByTemp(x.snow, m?.temp), mix: !!m?.mix, model: m?.wet ?? null, col: m?.col ?? null };
}
/** Radarmessungen der letzten Stunden am Ort ({ t, cover, rate, snow, sure }) nach denselben Regeln wie die Hochrechnung */
export function judgePast(pts, hourly) {
  const model = modelAt(hourly);
  return pts.map((x) => judge(x, model(x.t)));
}

const WORDS = {
  rain: { n: 'Regen', shower: 'Kurzer Schauer' },
  snow: { n: 'Schnee', shower: 'Kurzer Schneeschauer' },
};
const GAP = RAIN_GAP_MIN / STEP; // so viele trockene Punkte braucht ein Ende; kürzere Lücken gehören dazu
/** Ende einer nassen Phase ab Index i: erster Punkt einer Lücke von mind. RAIN_GAP_MIN, sonst -1. Auch am Ende der
 *  Hochrechnung zählt nur eine so lange Lücke – sonst hieße es „hört gegen 11:00 auf, danach trocken bis mind. 11:00“ */
function dryFrom(p, i) {
  for (let k = i; k < p.length; k++) {
    if (p[k].wet) continue;
    let n = 0;
    while (k + n < p.length && !p[k + n].wet) n++;
    if (n >= GAP) return k;
    k += n - 1;
  }
  return -1;
}
const minutes = (a, b) => Math.round((b - a) / 60 / STEP) * STEP;
/** Zeitspanne in Worten: „45 Minuten“, „1 Stunde“, „2 Stunden“, „1,5 Stunden“ */
export function spanWords(min) {
  if (min < 60) return `${min} Minuten`;
  const h = Math.round((min / 60) * 100) / 100;
  return `${fmtNumShort(h)} ${h === 1 ? 'Stunde' : 'Stunden'}`;
}
const LONG = spanWords(RAIN_LONG_MIN); // „Über 1 Stunde“, „Danach über 1 Stunde trocken“ – folgt RAIN_LONG_MIN

function duration(min) {
  return min >= RAIN_LONG_MIN ? `Über ${LONG}` : `Etwa ${min} Min.`;
}

/**
 * Satz für „Heute“: { title, sub, code } – nur wenn in den nächsten RADAR_SPAN_MIN Minuten Regen oder
 * Schnee fällt (oder aufhört); sonst null (dann zeigt die App nichts an).
 * Meldet das Modell nach dem Ende weiter Niederschlag (Stundenleiste), heißt es „lässt nach“ statt „hört auf“.
 * code: Symbol zum Satz. Fällt schon etwas, dasselbe wie im Hero (nowCode, als now übergeben: auch Niesel,
 * gefrierender Regen, „Vereinzelt …“, Regen oder Schnee); zeigt der Hero dabei ein Gewitter,
 * die Stärke jetzt (wx.js: codeForRate). Kommt erst etwas, die stärkste der kommenden Phase. Der Satz
 * nennt es mit demselben Wort wie das Symbol („Leichter Schneefall hält an“, „Starker Regen ab ca. 12:20“).
 * Was sich danach ändert, steht darunter: stärker, schwächer (Stufe stark, wx.js: isHeavy), Wechsel zu Schnee
 * bzw. Regen, nach einer Pause „wieder starker Regen“.
 * Regel: Titel = jetzt (oder die kommende Phase), Untertitel = was folgt. Jede Zeile nennt Regen oder Schnee nach
 * ihrem eigenen Abschnitt, nicht nach dem ganzen Zeitraum.
 */
export function rainText(p, tz, now = null) {
  if (!p?.length) return null;
  const hm = (t) => fmtTime(t, tz);
  const end = p.at(-1).t;
  const wets = p.filter((x) => x.wet);
  if (!wets.length) return null;
  const lastWet = wets.at(-1).t; // „mindestens bis“: der letzte nasse Punkt (danach höchstens eine kurze Lücke)
  // Regen oder Schnee nach der Mehrheit der nassen Punkte eines Abschnitts
  const snowy = (pts) => { const w = pts.filter((x) => x.wet); return snowMajority(w.filter((x) => x.snow).length, w.length); };
  const phaseOf = (a) => { const b = dryFrom(p, a + 1); return p.slice(a, b < 0 ? undefined : b); };
  // Modell sieht nach dem Ende weiter Niederschlag – so steht es in der Stundenleiste: in einer späteren
  // Stunde, oder in derselben, wenn das Ende in deren erster Hälfte liegt (sonst passt „hört auf“ zur Spalte)
  const goesOn = (k) => p.some((x) => x.t >= p[k].t + RAIN_GOES_ON_MIN * 60 && x.model === true
    && (x.col !== p[k].col || p[k].t - p[k].col < RAIN_SAME_HOUR_MIN * 60));
  const strong = (x) => x.wet && isHeavy(x.rate, x.snow);
  const icon = (pts) => { const w = pts.filter((x) => x.wet); return w.filter((x) => x.mix).length * 2 > w.length ? SLEET : codeForRate(Math.max(...w.map((x) => x.rate)), snowy(w)); };
  const at = (x) => `Ab ca. ${hm(x.t)} ${x.sure ? '' : 'evtl. '}`;
  if (p[0].wet) {
    const code = WET_CODES.has(now) || FEW_CODES.has(now) ? now : codeForRate(p[0].rate, p[0].snow), what = wxText(code);
    const stop = dryFrom(p, 1);
    if (stop < 0) {
      // Später anders: erst Wechsel Regen/Schnee (bleibt bis zum Ende), sonst stärker bzw. schwächer (Stufe stark)
      const turn = p.findIndex((x, k) => k > 0 && x.wet && !x.mix && !p[0].mix && x.snow !== p[0].snow && p.slice(k).every((y) => !y.wet || y.snow === x.snow));
      const more = strong(p[0]) ? null : p.find(strong);
      const less = strong(p[0]) ? p.findIndex((x, k) => k > 0 && p.slice(k).every((y) => !strong(y))) : -1;
      const sub = turn > 0 ? `${at(p[turn])}${WORDS[p[turn].snow ? 'snow' : 'rain'].n}`
        : more ? `${at(more)}stärker` : less > 0 ? `${at(p[less])}schwächer` : `Mindestens bis ${hm(lastWet)}`;
      return { code, title: `${what} hält an`, sub };
    }
    const again = p.findIndex((x, k) => k > stop && x.wet);
    if (again >= 0) {
      // nächste Phase stark: so benennen („wieder starker Regen“); „wieder“ nur, wenn es dasselbe ist wie jetzt
      const next = phaseOf(again), sn = snowy(next);
      const word = next.some(strong) ? wxText((sn ? RATE_ROWS.snow : RATE_ROWS.rain).at(-1)).replace(/^./, (c) => c.toLowerCase()) : WORDS[sn ? 'snow' : 'rain'].n;
      // „wieder“ nur, wenn die nächste Phase dasselbe ist wie im Titel (Regen bzw. Schnee)
      return { code, title: `${what} hört gegen ${hm(p[stop].t)} auf`, sub: `${at(p[again])}${sn === SNOW_CODES.has(code) ? 'wieder ' : ''}${word}` };
    }
    // danach nur das Modell (ohne Regen/Schnee): weiter wie zuletzt
    if (goesOn(stop)) return { code, title: `${what} lässt gegen ${hm(p[stop].t)} nach`, sub: `Später zeitweise wieder ${WORDS[SNOW_CODES.has(code) ? 'snow' : 'rain'].n}` };
    return { code, title: `${what} hört gegen ${hm(p[stop].t)} auf`, sub: end - p[stop].t >= RAIN_LONG_MIN * 60 ? `Danach über ${LONG} trocken` : `Danach trocken bis mind. ${hm(end)}` };
  }
  const start = p.findIndex((x) => x.wet);
  const stop = dryFrom(p, start + 1);
  const phase = phaseOf(start);
  const heavy = phase.some(strong), code = icon(phase), what = wxText(code);
  if (!p[start].sure) {
    return { code, title: `${what} möglich ab ca. ${hm(p[start].t)}`, sub: 'Zeitpunkt noch unsicher' };
  }
  const dur = stop < 0 ? null : minutes(p[start].t, p[stop].t);
  if (dur != null && dur <= SHOWER_MAX_MIN && heavy && !goesOn(stop)) {
    return { code, title: `${WORDS[snowy(phase) ? 'snow' : 'rain'].shower} gegen ${hm(p[start].t)}`, sub: `Stark, nach ca. ${dur} Min. vorbei` };
  }
  return {
    code,
    title: `${what} ab ca. ${hm(p[start].t)}`,
    sub: dur == null ? `Hält mindestens bis ${hm(lastWet)} an` : goesOn(stop) ? `${duration(dur)}, später zeitweise mehr` : `${duration(dur)}, danach trocken`,
  };
}

/**
 * Wetter-Code für „jetzt“, abgestimmt auf das Radar (es misst, das Modell rechnet). Wo beide nicht
 * recht zusammenpassen, heißt es „Vereinzelt …“ (ein paar Tropfen möglich):
 * - Modell Niederschlag, Radar am Ort nicht: Echos am Ort oder in der Nähe -> vereinzelt Regen/Schnee;
 *   Modell Niesel (vom Radar schlecht erfasst) -> vereinzelt Niesel; sonst Bewölkung
 * - Radar Niederschlag, Modell nicht: lückenhaft -> vereinzelt, sonst Regen/Schnee nach Stärke
 * - beide Niederschlag: Art laut Modell (Niesel, gefrierend, Schneeregen …), Regen/Schnee und Stärke laut Radar
 * Ohne Radar bleibt der Modell-Code. Schauer heißen „jetzt“ immer wie Dauerregen bzw. -schnee gleicher
 * Stärke (TO_STEADY) – passend zum Satz und Symbol der Hochrechnung (rainText).
 * @param near nasser Anteil im Umkreis (~30 km) im neuesten Radarbild
 */
export function nowCode(cur, p, near = 0) {
  // Stufe der Bewölkung auch für gespeicherte Werte (Favoriten offline) aus den Prozenten, nicht aus dem Code
  const code = dryCode(TO_STEADY[cur.code] ?? cur.code, null, cur.cloud);
  // Gewitter in dieser Stunde (js/settle.js: storm, sein Code): nicht, wenn das Radar weit und breit nichts sieht
  if (cur.storm && (!p?.length || p[0].cover > 0 || near >= NEAR)) return cur.storm;
  if (!p?.length || keepCode(code)) return code;
  const x = p[0];
  if (WET_CODES.has(code)) {
    if (x.wet) return MIXED_CODES.has(code) ? code : withRate(precipType(code, x.snow), x.rate, x.snow); // Stärke wie im Satz darüber
    const snow = x.cover > 0 ? x.snow : SNOW_CODES.has(code);
    if (x.cover > 0 || near >= NEAR) return snow ? FEW.snow : FEW.rain;
    if (DRIZZLE_CODES.has(code)) return FEW.drizzle;
    return dryCode(code, 0, cur.cloud);
  }
  if (!x.wet) return code;
  if (x.cover < PATCHY) return x.snow ? FEW.snow : FEW.rain;
  return codeForRate(x.rate, x.snow);
}

/** „Jetzt“ mit Radar: Spalte „jetzt“ des Modells, Hochrechnung am Ort (p) und das Symbol von jetzt */
function radarNow(model, rain, now) {
  const data = nowColumn(model);
  // Punkte bis jetzt: ob ein Echo Störecho ist, entscheidet die Bewölkung von jetzt (wie in der Favoritenliste,
  // currentCode) – nicht die höhere der beiden Stunden, zwischen denen der Punkt liegt
  const at = modelAt(data.hourly), { cloud, temp } = data.current;
  const { track = null, p = null } = (rain && radarTrack(rain, now, (t) => (t <= now ? { ...at(t), cloud, temp } : at(t)))) || {};
  return { data, p, track, code: nowCode(data.current, p, rain?.near) };
}

/**
 * Vorhersage mit Radarabgleich – dieselbe Grundlage für „Heute“ (Hero, Stundenleiste, Diagramm) und die
 * Vorschau (Zeile „Heute“, Tagesdetail). Abgeglichen wird nur, was die Hochrechnung abdeckt (RADAR_SPAN_MIN):
 * „jetzt“ nach nowCode (auch als Symbol der laufenden Stunde), „Jetzt“ und die folgende Stunde nach
 * radarHours. Alle späteren Stunden bleiben, wie sie sind. Die Stunde „Jetzt“ trägt die Augenblickswerte (nowColumn).
 * @returns { data, p, track } – data: fc.data selbst, wenn das Radar nichts ändert; p: Zeitleiste (timeline) oder null; track: dieselbe
 *   schon ab dem Radarbild (radarTrack)
 */
export function withRadar(model, rain, now = Date.now() / 1000) {
  const { data, p, track, code } = radarNow(model, rain, now);
  const i = data.hourIndex;
  let hourly = radarHours(data.hourly, i, p, now);
  // Die Stunde „Jetzt“ trägt immer das Symbol von jetzt – so zeigen Hero, Stundenleiste und Vorschau dasselbe
  const same = code === data.current.code && code === data.hourly.code[i];
  if (code !== hourly.code[i]) hourly = { ...hourly, code: hourly.code.map((c, k) => (k === i ? code : c)) };
  if (same && hourly === data.hourly) return { data, p, track };
  hourly = closeRadar(hourly, [i, i + 1]);
  const out = { ...data, current: { ...data.current, code }, hourly };
  // Tageswerte der Tage mit abgeglichenen Stunden; Böen bleiben Modell (das Radar kennt keine)
  const days = dayHours(out);
  out.daily = closeDays(out, new Set([i, i + 1].map((k) => days.findIndex((x) => x.hours.some((h) => h.i === k))).filter((di) => di >= 0)));
  return { data: out, p, track };
}

/**
 * Symbol für „jetzt“ ohne Vorhersage, nur aus den Werten „jetzt“ ({ code, cloud, temp }, Sammelabfrage der Favoriten): Für
 * „jetzt“ zählt nur der erste Punkt der Hochrechnung, und ob ein Echo dort Störecho ist, entscheidet die
 * Bewölkung von jetzt.
 */
export function currentCode(cur, rain, now = Date.now() / 1000) {
  const p = rain ? timeline(rain, now, () => ({ cloud: cur.cloud, temp: cur.temp })) : null;
  return nowCode(cur, p, rain?.near);
}

/** Balkenhöhe 0…1: Anteil × Stärke (logarithmisch zwischen RAIN_BARS.rate, js/config/display.js); auch für Echos, die nicht als Regen zählen */
export function barHeight(x) {
  if (!x.wet && !x.echo) return 0;
  const { rate: [lo, hi], min, base, fullCover } = RAIN_BARS;
  const f = Math.log(Math.max(lo, x.rate) / lo) / Math.log(hi / lo);
  return Math.min(1, Math.max(min, (base + (1 - base) * Math.min(1, f)) * Math.min(1, x.cover / fullCover)));
}

// ---------------- Stundenleiste: „Jetzt“ und nächste Stunde ans Radar angleichen ----------------

const RADAR_W = RADAR_WEIGHT.sure;   // Gewicht des Radars, wenn es die (restliche) Stunde verlässlich abdeckt
const UNSURE_W = RADAR_WEIGHT.unsure; // Punkte nach SURE zählen weniger
const SURE_MIN = RADAR_HOUR_SURE_MIN / STEP; // so viele verlässliche Punkte braucht das Symbol der nächsten Stunde

/**
 * Menge, Regenrisiko und Symbol der Stunden „Jetzt“ und der folgenden Stunde mit der Hochrechnung
 * abgleichen (das Modell rechnet nur alle paar Stunden neu, das Radar misst alle 5 bis 10 min).
 * Gemischt wird nach Gewicht w = RADAR_WEIGHT.sure × abgedeckter Anteil der (restlichen) Stunde × Verlässlichkeit
 * (Punkte ab RADAR_SURE_MIN zählen RADAR_WEIGHT.unsure): „Jetzt“ ≈ 80 % Radar, die nächste Stunde meist 30–60 %.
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
    const to = hourly.time[i + 1] ?? T + HOUR_S, from = i === start ? Math.max(T, now) : T;
    const pts = p.filter((x) => x.t < to && (i === start || x.t >= T));
    if (!pts.length || to <= from) continue;
    const covered = Math.min(1, (pts.length * STEP * 60) / (to - from));
    const trust = pts.reduce((s, x) => s + (x.sure ? 1 : UNSURE_W), 0) / pts.length;
    const w = RADAR_W * covered * trust;
    const wet = pts.filter((x) => x.wet);
    const radarMm = wet.reduce((s, x) => s + x.rate * x.cover, 0) / pts.length;
    const model = hourly.precip[i] || 0;
    const mix = (1 - w) * model + w * radarMm;
    let mm = Math.round(mix * 10) / 10;
    if (mm < MIN_PRECIP) mm = 0;
    // Schnee ebenso mischen: Modell nach seiner Schneehöhe, Radar nach seiner Art (bei Schneeregen nach dem Anteil des Modells)
    const modelSnowMm = Math.min(model, snowToMm(hourly.snow[i] || 0));
    const radarSnowMm = MIXED_CODES.has(hourly.code[i]) ? radarMm * snowShare(model, hourly.snow[i])
      : wet.reduce((s, x) => s + (x.snow ? x.rate * x.cover : 0), 0) / pts.length;
    const cm = mm && Math.min(1, ((1 - w) * modelSnowMm + w * radarSnowMm) / mix) * mm * SNOW_CM_PER_MM;
    out.precip[i] = mm;
    out.snow[i] = Math.round(cm * 100) / 100;
    if (hourly.pop[i] != null) out.pop[i] = Math.round(((1 - w) * hourly.pop[i] + w * (100 * wet.length) / pts.length) / POP_STEP) * POP_STEP;
    if (i === start) continue;
    const code = hourCode(hourly.code[i], hourly.cloud?.[i], pts, mm, out.snow[i]);
    // gemischt weiter wahrscheinlich, aber ohne Menge: „Vereinzelt …“ statt eines trockenen Symbols
    out.code[i] = out.pop[i] >= RAIN_FROM && !isPrecipCode(code) ? (SNOW_CODES.has(hourly.code[i]) || wet.some((x) => x.snow) ? FEW.snow : FEW.rain) : code;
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
  // Modell trocken, das Radar bringt aber eine Menge in die Stunde: „Vereinzelt …“, sonst stünde sie neben „Bedeckt“
  const some = mm >= MIN_PRECIP && !WET_CODES.has(code) ? (isSnowy(mm, cm) ? FEW.snow : FEW.rain) : null;
  if (sure.length < SURE_MIN) return some ?? typeCode(dryCode(code, mm, cloud), mm, cm);
  const wet = sure.filter((x) => x.wet);
  const radarWet = wet.length * 2 >= sure.length;
  const snow = wet.length ? snowMajority(wet.filter((x) => x.snow).length, wet.length) : SNOW_CODES.has(code);
  if (WET_CODES.has(code)) {
    if (radarWet) return MIXED_CODES.has(code) ? code : withRate(precipType(code, snow), mm, snow);
    return DRIZZLE_CODES.has(code) ? FEW.drizzle : snow ? FEW.snow : FEW.rain;
  }
  if (!radarWet) return some ?? dryCode(code, mm, cloud);
  if (Math.max(...wet.map((x) => x.cover)) < PATCHY) return snow ? FEW.snow : FEW.rain;
  return codeForRate(mm, snow);
}
