// Der Abschluss: Hier – und nur hier – entsteht aus den Zutaten, was die App zeigt. Alle Schritte davor liefern
// Zutaten je Stunde: Temperatur (js/temps.js), Risiko, mittlere Menge und Gewitterstufe (js/rain.js), Bewölkung und
// Sonne, Messwerte (js/sunobs.js). Der Abschluss leitet daraus Menge, Regen oder Schnee, Symbol und Tageswerte ab, damit
// sie immer zueinander passen. Danach kommt nur noch das Radar (js/rain-soon.js): Es misst und hat für „Jetzt“ und die
// nächste Stunde das letzte Wort; closeRadar und closeDays ziehen Risiko, Menge und Tageswerte nach. Ganz zuletzt richtet
// closeSky den Himmel nach den fertigen Symbolen.
//
// Regeln (geprüft über viele zufällige Lagen in tests/settle.test.mjs; Schwellen: js/config/thresholds.js):
//  - ab RAIN_FROM Risiko Symbol und Menge, darunter keins von beidem – in Stunde, Abschnitt und Tag (js/rain.js: rainDay)
//  - Stärke im Symbol („leicht“, „stark“) nach der angezeigten Menge
//  - Gewitter nur mit Niederschlag; zwischen HIRES.stormShare und RAIN_FROM bleibt die Stufe (storm): „Gewitter möglich“
//  - Regen oder Schnee folgt der angezeigten Temperatur; unter RAIN_MIN_TEMP kein Regen mehr (außer gefrierendem), ab
//    SNOW_MAX_TEMP kein Schnee
//  - mit Niederschlag mindestens CLOUD_CODE.overcast Bewölkung und höchstens RAIN_SUN_MIN Sonne in der Stunde, sonst
//    höchstens so viel Sonne, wie zur Bewölkung passt (SUN_LIMIT)
// Neue Datenquellen: nur Zutaten liefern, nie code, snow oder Tageswerte setzen (tests/config.test.mjs prüft das).
import { MIN_PRECIP, RAIN_FROM, RAIN_TEMP, SNOW_CM_PER_MM, CLOUD_CODE, RAIN_SUN_MIN, SUN_LIMIT } from './config/thresholds.js';
import { WMO, WET_CODES, SNOW_CODES, FEW_CODES, TO_THAWED, isThunder } from './weathercodes.js';
import { snowShare, snowMostly, snowByTemp, cloudCode, dryCode, isPrecipCode, withRate, precipType, codeForRate } from './wx.js';
import { dayHours, dayCode, dailyFromHours, isRainHour, stormAt } from './days.js';
import { rainDay, rainRisk } from './rain.js';
import { tempSnow } from './spread.js';
import { HOUR_S } from './time.js';

/** Schneeanteil (0…1): wie das Modell (ohne dessen Menge nach der Temperatur), verschoben um die neue Temperatur */
function shareFor(code, mm, cm, t0, t1) {
  // zu kalt für Regen (gefrierender Regen und Gewitter bleiben), zu warm für Schnee
  if (!snowByTemp(true, t1)) return 0;
  if (snowByTemp(false, t1) && !(code in TO_THAWED) && !isThunder(code)) return 1;
  const model = mm >= MIN_PRECIP && cm != null ? snowShare(mm, cm) : tempSnow(t0 ?? t1);
  const shift = t0 != null && t1 != null ? tempSnow(t1) - tempSnow(t0) : 0;
  return Math.min(1, Math.max(0, model + shift));
}

/** Regen- oder Schnee-Code nach Schneeanteil; gefrierender Regen nur, solange es dafür kalt genug ist */
function typeFor(code, share, temp) {
  return precipType(temp >= RAIN_TEMP ? TO_THAWED[code] ?? code : code, snowMostly(share));
}

/** Trockenes Symbol: Nebel bleibt, sonst die Stufe der Bewölkung */
const drySky = (code, cloud) => (isPrecipCode(code) ? cloudCode(cloud) : dryCode(code, 0, cloud));

/** Eine Stunde nach der Regenregel: { cm, code, storm }. h: Menge und Risiko stehen fest, b: wie das Modell sie liefert */
function settleHour(h, b, k) {
  const mm = h.precip[k], t1 = h.temp[k], was = b.code[k];
  const storm = stormAt(Math.max(h.storm?.[k] ?? 0, +isThunder(was)), h.pop?.[k]);
  if (mm == null) return { cm: b.snow?.[k], code: was, storm: 0 };
  if (!(mm >= MIN_PRECIP)) return { cm: 0, code: drySky(was, h.cloud?.[k]), storm };
  const share = shareFor(was, b.precip[k], b.snow?.[k], b.temp[k], t1), snowy = snowMostly(share);
  const code = storm ? (isThunder(was) ? was : WMO.thunder)
    : WET_CODES.has(was) ? withRate(typeFor(was, share, t1), mm, snowy) : codeForRate(mm, snowy);
  return { cm: share * mm * SNOW_CM_PER_MM, code, storm };
}

/**
 * „Jetzt“ wie die laufende Stunde: ihr Niederschlag, Regen oder Schnee nach der Temperatur von jetzt (Messwert), sonst die
 * Bewölkung von jetzt. Ihr Schnee (cm, in h.snow) folgt derselben Temperatur.
 * storm: Code des Gewitters oder 0 – ob es schon da ist, prüft erst das Radar (js/rain-soon.js: nowCode).
 */
function settleNow(d, h) {
  const c = d.current, i = d.hourIndex, code = h.code[i], mm = h.precip[i];
  if (!(mm >= MIN_PRECIP)) return { ...c, code: mm == null ? c.code : drySky(c.code, c.cloud), storm: 0 };
  const rain = isThunder(code) ? codeForRate(mm, snowMostly(snowShare(mm, h.snow[i]))) : code;
  const share = shareFor(rain, mm, h.snow[i], h.temp[i], c.temp);
  h.snow[i] = share * mm * SNOW_CM_PER_MM;
  return { ...c, code: typeFor(rain, share, c.temp), storm: isThunder(code) ? code : 0 };
}

/**
 * Tage from … to (ausschließlich) abschließen.
 * @param d     Vorhersage mit allen Zutaten (js/rain.js: withRain)
 * @param base  dieselbe Vorhersage, wie das Modell sie liefert (gleiche Stunden): Art des Niederschlags zu dessen Temperatur
 */
export function settle(d, base, { from = 0, to = Infinity } = {}) {
  const days = dayHours(d), h = d.hourly;
  const hourly = { ...h, pop: [...h.pop], precip: [...h.precip], snow: [...h.snow], code: [...h.code], storm: h.storm ? [...h.storm] : [] };
  const mine = new Set(days.map((_, i) => i).filter((i) => i >= from && i < to));
  for (const i of mine) {
    rainDay(days[i].hours, hourly.pop, hourly.precip, d.daily.wetShare?.[i], i);
    for (const { i: k } of days[i].hours) {
      const x = settleHour(hourly, base.hourly, k);
      hourly.snow[k] = x.cm; hourly.code[k] = x.code; hourly.storm[k] = x.storm;
    }
  }
  const out = { ...d, hourly };
  if (d.current && from === 0) out.current = settleNow(d, hourly);
  out.daily = closeDays(out, mine);
  return out;
}

/** Tageswerte der Tage `which` aus ihren Stunden: Menge, Schnee, Stunden mit Niederschlag, Symbol, Risiko des Tages
 *  (popMax) und seiner Abschnitte (segPop) */
export function closeDays(d, which) {
  const daily = dailyFromHours(d, which, ['precip', 'snow', 'precipHours']), days = dayHours(d), h = d.hourly;
  Object.assign(daily, { code: [...daily.code], popMax: [...daily.popMax], segPop: daily.segPop ? [...daily.segPop] : daily.time.map(() => null) });
  for (const i of which) {
    const risk = rainRisk(days[i].hours, h.pop, daily.wetShare?.[i], (k) => isRainHour(d, k));
    daily.segPop[i] = risk.segs;
    if (days[i].hours.length) daily.popMax[i] = risk.day;
    daily.code[i] = dayCode(d, i) ?? daily.code[i];
  }
  return daily;
}

/**
 * Stunden mit Radar (idx: „Jetzt“ und die nächste): Das Symbol steht fest, Risiko und Menge folgen ihm – sonst stünde
 * „Regen“ neben 5 % oder 0 mm. „Vereinzelt …“ (ein paar Tropfen) braucht keine Menge; ohne Symbol und unter RAIN_FROM
 * Risiko gibt es keine. Gewitterstufe und Starkregen passen danach wieder zum Risiko. Gibt eine Kopie zurück.
 */
export function closeRadar(hourly, idx) {
  const out = { ...hourly };
  for (const key of ['precip', 'snow', 'pop', 'storm', 'heavy']) if (hourly[key]) out[key] = [...hourly[key]];
  for (const k of idx) {
    const code = hourly.code[k], wet = isPrecipCode(code);
    if (code == null) continue;
    if (wet && out.pop[k] != null) out.pop[k] = Math.max(out.pop[k], RAIN_FROM);
    if (wet && !FEW_CODES.has(code) && !(out.precip[k] >= MIN_PRECIP)) {
      out.precip[k] = MIN_PRECIP;
      out.snow[k] = SNOW_CODES.has(code) ? MIN_PRECIP * SNOW_CM_PER_MM : 0;
    }
    if (!wet && !(out.pop[k] >= RAIN_FROM)) { out.precip[k] = 0; out.snow[k] = 0; }
    if (out.storm) out.storm[k] = stormAt(out.storm[k], out.pop[k]);
    if (out.heavy && out.pop[k] != null) out.heavy[k] = Math.min(out.heavy[k], out.pop[k] / 100);
  }
  return out;
}

const RAIN_SUN = RAIN_SUN_MIN * 60; // s
/** So viele Sekunden Sonne passen höchstens in eine trockene Stunde mit so viel Bewölkung (%) */
function sunLimit(cloud) {
  const at = SUN_LIMIT.findIndex(([c]) => cloud <= c);
  if (cloud == null || at === 0) return HOUR_S;
  const [[c0, s0], [c1, s1]] = SUN_LIMIT.slice(at - 1);
  return HOUR_S * (s0 + ((s1 - s0) * (cloud - c0)) / (c1 - c0));
}
/** Himmel zu den fertigen Symbolen der Tage from … to (ausschließlich): Mit Regen oder Schnee ist es bedeckt, die Sonne
 *  scheint höchstens so lange, wie es zu Regen und Bewölkung passt, auch in den Sonnenstunden des Tages. Gemessene Stunden
 *  (skySeen) bleiben; „Vereinzelt …“ zählt wie trocken. */
export function closeSky(d, { from = 0, to = Infinity } = {}) {
  const h = d.hourly, cloud = [...h.cloud], sunshine = h.sunshine && [...h.sunshine];
  const daily = { ...d.daily, ...(d.daily.sunshine ? { sunshine: [...d.daily.sunshine] } : {}) };
  const rains = (code) => isPrecipCode(code) && !FEW_CODES.has(code);
  const covered = (v) => (v == null ? v : Math.max(v, CLOUD_CODE.overcast));
  dayHours(d).slice(from, to).forEach(({ hours }, j) => {
    for (const { i: k } of hours) {
      if (h.skySeen?.[k]) continue;
      const wet = rains(h.code[k]);
      if (wet) cloud[k] = covered(cloud[k]);
      const most = wet ? RAIN_SUN : sunLimit(cloud[k]), more = (sunshine?.[k + 1] ?? 0) - most; // Sonnenschein steht am Ende der Stunde
      if (more <= 0) continue;
      sunshine[k + 1] = most;
      if (daily.sunshine?.[from + j] != null) daily.sunshine[from + j] = Math.max(0, daily.sunshine[from + j] - more);
    }
  });
  const now = from === 0 && rains(d.current?.code);
  return { ...d, hourly: { ...h, cloud, ...(sunshine ? { sunshine } : {}) }, daily, ...(now ? { current: { ...d.current, cloud: covered(d.current.cloud) } } : {}) };
}
