// Bausteine und zufällige Wetterlagen für die Tests, die Ansichten und Regeln vergleichen (settle.test.mjs, einig.test.mjs):
// eine Vorhersage und passende Zusatzdaten – Radar, Ensemble, Feinmodelle, MOSMIX, Messwert, gemessene vergangene Stunden.
import { createRequire } from 'node:module';
import { normalizeForecast } from '../js/api.js';
import { ensembleSpread } from '../js/ensemble.js';
import { computeSpread } from '../js/spread.js';
import { STATION } from '../js/config/thresholds.js';
import { STEP } from '../js/rain-soon.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
const r2 = (v) => Math.round(v * 100) / 100;

// ---------- Bausteine: eine Vorhersage und passende Zusatzdaten ----------
export const T0 = Date.UTC(2026, 11, 22, 9) / 1000; // 10 Uhr in Berlin
/** Vorhersage: trocken, bedeckt, 8 °C, 5 % Risiko; edit(H) ändert die Rohstunden, off() verschiebt die Tageswerte dagegen */
export function forecast(edit, nowTs = T0, current = {}, off = () => 0) {
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs), H = raw.hourly;
  H.time.forEach((_, k) => { H.precipitation[k] = 0; H.snowfall[k] = 0; H.weather_code[k] = 3; H.cloud_cover[k] = 100; H.precipitation_probability[k] = 5; H.temperature_2m[k] = 8; H.dew_point_2m[k] = 4; });
  edit(H);
  // Tageswerte wie Open-Meteo aus denselben Stunden, in echten Antworten bis gut 1 °C daneben
  raw.daily.time.forEach((t, i) => {
    const v = H.time.map((x, k) => [x, H.temperature_2m[k]]).filter(([x, y]) => x >= t && x < t + 86400 && y != null).map(([, y]) => y);
    raw.daily.temperature_2m_max[i] = v.length ? Math.max(...v) + off() : null; raw.daily.temperature_2m_min[i] = v.length ? Math.min(...v) + off() : null;
  });
  const i = H.time.findLastIndex((t) => t <= nowTs);
  raw.current = { ...raw.current, time: nowTs - (nowTs % 900), weather_code: 3, precipitation: 0, cloud_cover: 100, temperature_2m: H.temperature_2m[i], dew_point_2m: H.dew_point_2m[i], ...current };
  return { elevation: 40, ...normalizeForecast(raw, nowTs * 1000) };
}
export const mosmix = (d, f) => ({ station: 'X', km: 3, height: d.elevation, temps: new Map(d.hourly.time.map((t, k) => [t, f(d.hourly.temp[k], k)])) });
/** Feinmodelle (Form von reduceHires): f(k) -> { p, mean, heavy, cape, lpi }, day(i) -> { p, segs } */
export function fine(d, f, day = () => ({})) {
  const x = d.hourly.time.map((_, k) => ({ p: 0, mean: 0, heavy: 0, cape: 0, lpi: 0, ...f(k) })), col = (key) => x.map((v) => v[key]);
  return { time: d.hourly.time, n: x.map(() => 8), p: col('p'), mean: col('mean'), heavy: col('heavy'), cape: col('cape'), lpi: col('lpi'),
    days: d.daily.time.map((t, i) => { const { segs = [0, 0, 0, 0], p = Math.max(...segs) } = day(i); return { t, day: { n: 8, p }, segs: segs.map((s) => ({ n: 8, p: s, mid: null })) }; }) };
}
/** Ensemble-Kennzahlen (Form von reduceEnsemble): hour(k) -> { p, mean, heavy }, day(i) -> { segs:[Anteil je Abschnitt], p: Anteil 6 bis 24 Uhr } */
export function ensemble(d, hour = () => ({}), day = () => ({})) {
  const time = d.hourly.time, x = time.map((_, k) => ({ p: 0.05, mean: 0, heavy: 0, ...hour(k) })), mid = d.hourly.temp.map((t) => t ?? 8);
  return ensembleSpread({ tz: d.tz, hours: { time, mid, lo: mid.map((t) => t - 2), hi: mid.map((t) => t + 2), n: x.map(() => 5), p: x.map((v) => v.p), mean: x.map((v) => v.mean), heavy: x.map((v) => v.heavy) },
    days: d.daily.time.map((t, i) => {
      const { segs = [0.05, 0.05, 0.05, 0.05], p = Math.max(...segs.slice(1)), shift = 0 } = day(i);
      const hi = d.daily.tmax[i] + shift, lo = d.daily.tmin[i] + shift;
      return { t, runs: 161, models: 5, tmax: [hi - 2, hi, hi + 2], tmin: [lo - 2, lo, lo + 2], p: Math.max(p, segs[0]), day: { n: 5, p }, wetSpan: [1, 6], wetMid: 3, segs: segs.map((s) => ({ n: 5, p: s, mid: s ? 2 : null })) };
    }) });
}
/** Gemessene vergangene Stunden (Form von parseSunObs): f(t) -> { sec, cloud, mm } */
export const past = (d, f) => ({ hours: d.hourly.time.filter((t) => t >= d.daily.time[0] && t <= d.hourly.time[d.hourIndex]).map((t) => ({ t, sec: null, cloud: null, mm: null, ...f(t) })) });
export const radar = (nowTs, f, near = 0) => ({ t0: nowTs - (nowTs % 300), near, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0, rate: 0, peak: 0, snow: false, ...f(k) })) });

/** N zufällige Lagen ab dem Startwert seed; dieselben Zahlen ergeben immer dieselben Lagen */
export function* lagen(N, seed) {
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)], chance = (p) => rnd() < p;
  const RAIN = [51, 53, 55, 61, 63, 65, 80, 81, 82], SNOW = [71, 73, 75, 77, 85, 86], ICY = [56, 57, 66, 67];
  for (let n = 0; n < N; n++) {
    const nowTs = T0 + Math.floor(rnd() * 86400), level = -6 + rnd() * 18, wetness = rnd(), sure = rnd();
    const d = forecast((H) => H.time.forEach((_, k) => {
      const t = H.temperature_2m[k] = Math.round((level + 4 * Math.sin((k % 24 - 9) / 24 * 2 * Math.PI)) * 10) / 10;
      const wet = chance(wetness * 0.7), storm = wet && chance(0.05);
      const frozen = t < 0.5 || (t < 2 && chance(0.5));
      H.dew_point_2m[k] = t - (chance(0.1) ? -0.1 : 1); // beide einzeln gerundet: der Taupunkt liegt auch mal ein Zehntel darüber
      H.precipitation[k] = wet ? Math.round((0.1 + rnd() ** 3 * 8) * 10) / 10 : 0;
      H.weather_code[k] = storm ? 95 : wet ? pick(frozen ? (chance(0.1) ? ICY : SNOW) : RAIN) : pick([0, 1, 2, 3, 45]);
      // wie in echten Antworten von Open-Meteo: kleine Menge trotz trockenem Code, Regen im Frost (Berge)
      if (wet && !storm && chance(0.06)) { H.weather_code[k] = pick([2, 3, 45]); H.precipitation[k] = pick([0.1, 0.2, 0.35]); }
      else if (wet && frozen && !storm && chance(0.05)) H.weather_code[k] = pick(RAIN);
      H.snowfall[k] = SNOW.includes(H.weather_code[k]) ? r2(H.precipitation[k] * 0.7) : 0;
      H.cloud_cover[k] = Math.floor(rnd() * 101);
      H.precipitation_probability[k] = chance(0.02) ? null : Math.round(100 * (chance(sure) ? (wet ? 0.5 + rnd() / 2 : rnd() / 2) : rnd()));
      H.wind_gusts_10m[k] = 10 + rnd() * 80;
    }), nowTs, chance(0.5) ? { weather_code: pick(level < 1 ? SNOW : RAIN), precipitation: r2(rnd() * 2), cloud_cover: 90 } : { cloud_cover: Math.floor(rnd() * 101) }, () => (chance(0.1) ? rnd() * 2 - 1 : 0));
    const kind = pick(['keins', 'trocken', 'nass', 'lückenhaft']), cold = level < 1;
    const rain = kind === 'keins' ? null : radar(nowTs - pick([0, 300, 600, 1500]), (k) => (kind === 'trocken' || (kind === 'nass' && k > 20 * rnd() + 4) ? {}
      : { cover: kind === 'nass' ? 0.6 + rnd() * 0.4 : rnd() * 0.7, rate: rnd() * 6, peak: 8, snow: cold }), kind === 'trocken' ? 0 : rnd());
    const vague = chance(0.4) ? 0.45 : 1; // Regen wahrscheinlich, Zeitpunkt offen: keine Stunde kommt allein an die Grenze
    const lot = () => { const p = r2(vague * rnd() ** 1.5); return { p, mean: r2(p * rnd() ** 3 * 12), heavy: r2(p * rnd() ** 4) }; };
    const parts = () => { const segs = [0, 1, 2, 3].map(() => r2(rnd() ** 2)); return { segs, p: r2(Math.min(1, Math.max(...segs.slice(1)) + rnd() * 0.3)) }; };
    const source = pick(['ensemble', 'modelle', 'nichts']);
    const spread = source === 'ensemble' ? ensemble(d, () => lot(),
      () => ({ ...parts(), shift: rnd() * 6 - 3 }))
      : source === 'modelle' ? computeSpread(mock.spread(52.52, 13.41, 'normal', nowTs)) : null;
    const hires = chance(0.6) ? fine(d, () => ({ ...lot(), cape: rnd() ** 3 * 3000, lpi: chance(0.9) ? 0 : rnd() * 8 }), parts) : null;
    const mos = chance(0.6) ? mosmix(d, (t) => (t == null ? NaN : t + rnd() * 10 - 5)) : null;
    const obs = chance(0.6) ? { t: nowTs - 600, temp: level + rnd() * 8 - 4, station: 'X', km: STATION.maxKm / 2, height: d.elevation } : null;
    const seenHours = chance(0.5) ? past(d, () => ({ sec: chance(0.1) ? null : Math.floor(rnd() * 61) * 60, cloud: chance(0.1) ? null : Math.floor(rnd() * 101), mm: chance(0.2) ? null : chance(0.6) ? 0 : Math.round(rnd() * 40) / 10 })) : null;
    yield { n, nowTs, d, kind, rain, source, spread, hires, mos, obs, seenHours };
  }
}
