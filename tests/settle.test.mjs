// Abschluss (js/settle.js): das Regelbuch (tests/rules.mjs) über viele zufällige Lagen mit und ohne Radar, Ensemble,
// Feinmodelle, MOSMIX und Messwert, dazu die Fälle, die es ausgelöst haben. Aufruf: node tests/settle.test.mjs
import { createRequire } from 'node:module';
import { normalizeForecast } from '../js/api.js';
import { viewData } from '../js/view-data.js';
import { ensembleSpread } from '../js/ensemble.js';
import { computeSpread } from '../js/spread.js';
import { dayHours } from '../js/days.js';
import { isPrecipCode, cloudCode } from '../js/wx.js';
import { SNOW_CODES, WET_CODES, isThunder } from '../js/weathercodes.js';
import { SHOW_POP, RISK_WET, MIN_PRECIP, HIRES, STATION, MEDIAN_FROM_DAY, SNOW_CM_PER_MM, SNOW_TEMP } from '../js/config/thresholds.js';
import { STEP } from '../js/rain-soon.js';
import { rules } from './rules.mjs';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const r2 = (v) => Math.round(v * 100) / 100;

// ---------- Bausteine: eine Vorhersage und passende Zusatzdaten ----------
const T0 = Date.UTC(2026, 11, 22, 9) / 1000; // 10 Uhr in Berlin
/** Vorhersage: trocken, bedeckt, 8 °C, 5 % Risiko; edit(H) ändert die Rohstunden */
function forecast(edit, nowTs = T0, current = {}) {
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs), H = raw.hourly;
  H.time.forEach((_, k) => { H.precipitation[k] = 0; H.snowfall[k] = 0; H.weather_code[k] = 3; H.cloud_cover[k] = 100; H.precipitation_probability[k] = 5; H.temperature_2m[k] = 8; H.dew_point_2m[k] = 4; });
  edit(H);
  // Tageswerte wie Open-Meteo aus denselben Stunden
  raw.daily.time.forEach((t, i) => {
    const v = H.time.map((x, k) => [x, H.temperature_2m[k]]).filter(([x, y]) => x >= t && x < t + 86400 && y != null).map(([, y]) => y);
    raw.daily.temperature_2m_max[i] = v.length ? Math.max(...v) : null; raw.daily.temperature_2m_min[i] = v.length ? Math.min(...v) : null;
  });
  raw.current = { ...raw.current, time: nowTs - (nowTs % 900), weather_code: 3, precipitation: 0, cloud_cover: 100, temperature_2m: H.temperature_2m[H.time.findLastIndex((t) => t <= nowTs)], ...current };
  return { elevation: 40, ...normalizeForecast(raw, nowTs * 1000) };
}
const mosmix = (d, f) => ({ station: 'X', km: 3, height: d.elevation, temps: new Map(d.hourly.time.map((t, k) => [t, f(d.hourly.temp[k], k)])) });
const fine = (d, f) => { const x = d.hourly.time.map((_, k) => ({ p: 0, cape: 0, lpi: 0, ...f(k) })); return { time: d.hourly.time, n: x.map(() => 8), p: x.map((v) => v.p), cape: x.map((v) => v.cape), lpi: x.map((v) => v.lpi) }; };
/** Ensemble-Kennzahlen (Form von reduceEnsemble): hour(k) -> { p, mean }, day(i) -> { segs:[Anteil je Abschnitt] } */
function ensemble(d, hour = () => ({}), day = () => ({})) {
  const time = d.hourly.time, x = time.map((_, k) => ({ p: 0.05, mean: 0, ...hour(k) })), mid = d.hourly.temp.map((t) => t ?? 8);
  return ensembleSpread({ tz: d.tz, hours: { time, mid, lo: mid.map((t) => t - 2), hi: mid.map((t) => t + 2), p: x.map((v) => v.p), mean: x.map((v) => v.mean) },
    days: d.daily.time.map((t, i) => {
      const { segs = [0.05, 0.05, 0.05, 0.05], p = Math.max(...segs), shift = 0 } = day(i);
      const hi = d.daily.tmax[i] + shift, lo = d.daily.tmin[i] + shift;
      return { t, runs: 161, models: 5, tmax: [hi - 2, hi, hi + 2], tmin: [lo - 2, lo, lo + 2], p, wetSpan: [1, 6], wetMid: 3, segs: segs.map((s) => ({ p: s, mid: s ? 2 : null })) };
    }) });
}
const radar = (nowTs, f, near = 0) => ({ t0: nowTs - (nowTs % 300), near, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0, rate: 0, peak: 0, snow: false, ...f(k) })) });
const hourAt = (v, d, k) => ({ code: v.shown.hourly.code[k], mm: v.shown.hourly.precip[k], cm: v.shown.hourly.snow[k], pop: v.shown.hourly.pop[k], t: v.shown.hourly.temp[k] });
const show = (x) => JSON.stringify(x);

// ---------- Die Fälle, die das Regelbuch ausgelöst haben ----------
const inside = (k, [a, b]) => k >= a && k < b;
{
  const d = forecast((H) => { for (let k = 30; k < 44; k++) { H.temperature_2m[k] = -0.5; H.precipitation[k] = 1; H.snowfall[k] = 0.7; H.weather_code[k] = 73; H.precipitation_probability[k] = 50; } });
  const x = hourAt(viewData(d, null, null, { mos: mosmix(d, (t) => t + 4) }, T0), d, 34);
  check('Schnee bei −0,5 °C, mit MOSMIX +2,7 °C: Regen, kein Neuschnee', x.t > 2 && x.code === 63 && x.cm === 0, show(x));
}
{
  const d = forecast((H) => { for (let k = 30; k < 44; k++) { H.temperature_2m[k] = 2.2; H.precipitation[k] = 1; H.weather_code[k] = 61; H.precipitation_probability[k] = 50; } });
  const v = viewData(d, null, null, { mos: mosmix(d, (t) => t - 4) }, T0), x = hourAt(v, d, 34);
  check('Regen bei +2,2 °C, mit MOSMIX −1 °C: Schnee mit Neuschnee, Hinweis „Glätte“', x.t < 0 && SNOW_CODES.has(x.code) && Math.abs(x.cm - SNOW_CM_PER_MM) < 1e-9 && v.calc.some((w) => w.title === 'Glätte'), show(x));
  const f = forecast((H) => { for (let k = 30; k < 44; k++) { H.temperature_2m[k] = -0.5; H.precipitation[k] = 1; H.weather_code[k] = 66; H.precipitation_probability[k] = 50; } });
  const w = viewData(f, null, null, { mos: mosmix(f, (t) => t + 4) }, T0);
  check('Gefrierender Regen, mit MOSMIX +2,7 °C: Regen, kein Glatteis-Hinweis', hourAt(w, f, 34).code === 61 && !w.calc.some((x) => x.kind === 'ice') && viewData(f, null, null, null, T0).calc.some((x) => x.title === 'Glatteis'));
}
{
  const d = forecast((H) => { for (let k = 36; k < 42; k++) { H.precipitation[k] = 1.2; H.weather_code[k] = 61; } });
  const v = viewData(d, null, ensemble(d), { hires: fine(d, () => ({})) }, T0), dl = v.shown.daily;
  check('Einzelmodell 7,2 mm, Risiko 3 %: trocken', !isPrecipCode(dl.code[1]) && dl.precip[1] === 0 && dl.popMax[1] < SHOW_POP, `${dl.code[1]}, ${dl.precip[1]} mm, ${dl.popMax[1]} %`);
}
{
  const d = forecast(() => {}), wet = (k) => inside(k, [34, 40]);
  const v = viewData(d, null, ensemble(d, (k) => (wet(k) ? { p: 0.9, mean: 0.6 } : {})), { hires: fine(d, (k) => ({ p: wet(k) ? 0.86 : 0 })) }, T0), dl = v.shown.daily;
  check('Einzelmodell trocken, Risiko 88 %: Regen mit der Menge des Ensembles', isPrecipCode(dl.code[1]) && dl.precip[1] === 3.6 && dl.popMax[1] === 88, `${dl.code[1]}, ${dl.precip[1]} mm, ${dl.popMax[1]} %`);
  const mid = viewData(d, null, ensemble(d, () => ({ p: 0.5, mean: 0.6 })), null, T0).shown.daily;
  check(`Zwischen ${SHOW_POP} und ${RISK_WET} % gilt das Modell`, !isPrecipCode(mid.code[1]) && mid.precip[1] === 0 && mid.popMax[1] === 50);
}
{
  const d = forecast(() => {}), on = (k) => inside(k, [38, 42]);
  const storm = (cape) => viewData(d, null, ensemble(d, (k) => (on(k) ? { p: 0.4 } : {})), { hires: fine(d, (k) => (on(k) ? { p: 0.5, cape } : {})) }, T0);
  const likely = storm(HIRES.cape[1]), possible = storm(HIRES.cape[0]);
  check('Gewitter laut Feinmodellen: immer mit Menge', [likely, possible].every((v) => isThunder(v.shown.daily.code[1]) && v.shown.hourly.precip[39] >= MIN_PRECIP));
  check('Hinweis „Gewitter“ nur, wenn es wahrscheinlich ist (Stufe 2)', likely.calc.find((w) => w.kind === 'thunder')?.title === 'Gewitter' && !possible.calc.some((w) => w.kind === 'thunder'), show(likely.calc));
  const gusty = forecast((H) => { H.wind_gusts_10m[40] = 80; });
  const g = viewData(gusty, null, ensemble(gusty, (k) => (on(k) ? { p: 0.4 } : {})), { hires: fine(gusty, (k) => (on(k) ? { p: 0.5, cape: HIRES.cape[1] } : {})) }, T0);
  check('Böen dazu: „Starkes Gewitter“ geht vor', g.calc.filter((w) => w.kind === 'thunder').map((w) => w.title).join() === 'Starkes Gewitter', show(g.calc));
}
{
  const d = forecast((H) => { for (let k = 9; k < 16; k++) { H.precipitation[k] = 1; H.weather_code[k] = 61; } }, T0, { weather_code: 3 }), on = (k) => inside(k, [8, 14]);
  const sp = ensemble(d, (k) => (on(k) ? { p: 0.8, mean: 1 } : {})), hires = fine(d, (k) => (on(k) ? { p: 0.9, cape: 1500, lpi: 8 } : {}));
  const now = (rain) => viewData(d, rain, sp, { hires }, T0).today.data;
  const free = now(null), near = now(radar(T0, () => ({}), 0.3)), dry = now(radar(T0, () => ({})));
  check('Gewitter jetzt: Kopf, Stunde „Jetzt“ und Tag gleich', [free, near].every((x) => [x.current.code, x.hourly.code[x.hourIndex], x.daily.code[0]].every(isThunder)));
  check('Gewitter jetzt, Radar sieht weit und breit nichts: Kopf folgt dem Radar', dry.current.code === cloudCode(100) && dry.hourly.pop[dry.hourIndex] < RISK_WET, `${dry.current.code}, ${dry.hourly.pop[dry.hourIndex]} %`);
}

// Aus echten Vorhersagen (23.12.2026)
{
  const d = forecast((H) => { H.precipitation[33] = 0.35; H.precipitation[90] = 0.2; for (const k of [33, 90]) { H.weather_code[k] = 3; H.precipitation_probability[k] = 50; } });
  const h = viewData(d, null, null, null, T0).shown.hourly; // Open-Meteo nennt die Menge der vorhergehenden Stunde
  check('Trockene Modellstunde mit kleiner Menge: Regen statt unserer Bewölkungsstufe', isPrecipCode(h.code[32]) && h.precip[32] === 0.35 && isPrecipCode(h.code[89]), `${h.code[32]} / ${h.code[89]}`);
}
{
  const d = forecast((H) => { for (let k = 0; k < 40; k++) H.temperature_2m[k] = -7; for (let k = 28; k < 36; k++) { H.precipitation[k] = 4; H.weather_code[k] = 63; H.precipitation_probability[k] = 90; } }, T0);
  const v = viewData(d, null, null, null, T0), h = v.shown.hourly, kinds = v.calc.map((w) => w.kind);
  check('Regen bei −7 °C (Berg): Schnee mit Neuschnee', SNOW_CODES.has(h.code[30]) && Math.abs(h.snow[30] - 4 * SNOW_CM_PER_MM) < 1e-6, `${h.code[30]}, ${h.snow[30]} cm`);
  check('Dazu der Hinweis Schneefall, nicht Starkregen', kinds.includes('snow') && !kinds.includes('rain'), kinds.join());
  const now = viewData(forecast((H) => { H.temperature_2m.fill(-7); H.precipitation.fill(0.5); H.weather_code.fill(61); H.precipitation_probability.fill(80); }, T0, { weather_code: 61, precipitation: 0.5, temperature_2m: -7 }), null, null, null, T0).today.data;
  check('… auch „jetzt“', SNOW_CODES.has(now.current.code) && now.current.code === now.hourly.code[now.hourIndex], `${now.current.code}`);
}
{
  // „Jetzt“ übernimmt ab RISK_WET das Symbol der Stunde. Kaltfront: um 10 Uhr +4 °C (Regen), um 11 Uhr Frost, jetzt ist 10:55 Uhr
  const at = T0 + 55 * 60, d = forecast((H) => H.temperature_2m.fill(1.2), at, { temperature_2m: 1.2 }), i = d.hourIndex;
  const now = viewData(d, null, ensemble(d, () => ({ p: 0.8, mean: 0.9 })), { mos: mosmix(d, (t, k) => (k <= i ? 4 : -6)) }, at).today.data;
  check('Kaltfront: „Jetzt“ zeigt Schnee nach der Temperatur von jetzt', now.current.temp < SNOW_TEMP && SNOW_CODES.has(now.current.code), `${now.current.temp.toFixed(1)} °C, ${now.current.code}`);
}

// ---------- Regelbuch über zufällige Lagen ----------
{
  let seed = +process.argv[3] || 20261222; // weitere Lagen: node tests/settle.test.mjs <Anzahl> <Startwert>
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)], chance = (p) => rnd() < p;
  const RAIN = [51, 53, 55, 61, 63, 65, 80, 81, 82], SNOW = [71, 73, 75, 77, 85, 86], ICY = [56, 57, 66, 67];
  const N = +process.argv[2] || 600, broken = new Map(), seen = { radar: 0, ensemble: 0, hires: 0, mosmix: 0, messwert: 0, nass: 0, schnee: 0, gewitter: 0, angehoben: 0, gestrichen: 0 };
  let mutated = 0, model = 0;
  for (let n = 0; n < N; n++) {
    const nowTs = T0 + Math.floor(rnd() * 86400), level = -6 + rnd() * 18, wetness = rnd(), sure = rnd();
    const d = forecast((H) => H.time.forEach((_, k) => {
      const t = H.temperature_2m[k] = Math.round((level + 4 * Math.sin((k % 24 - 9) / 24 * 2 * Math.PI)) * 10) / 10;
      const wet = chance(wetness * 0.7), storm = wet && chance(0.05);
      const frozen = t < 0.5 || (t < 2 && chance(0.5));
      H.dew_point_2m[k] = t - 1;
      H.precipitation[k] = wet ? Math.round((0.1 + rnd() ** 3 * 8) * 10) / 10 : 0;
      H.weather_code[k] = storm ? 95 : wet ? pick(frozen ? (chance(0.1) ? ICY : SNOW) : RAIN) : pick([0, 1, 2, 3, 45]);
      // wie in echten Antworten von Open-Meteo: kleine Menge trotz trockenem Code, Regen im Frost (Berge)
      if (wet && !storm && chance(0.06)) { H.weather_code[k] = pick([2, 3, 45]); H.precipitation[k] = pick([0.1, 0.2, 0.35]); }
      else if (wet && frozen && !storm && chance(0.05)) H.weather_code[k] = pick(RAIN);
      H.snowfall[k] = SNOW.includes(H.weather_code[k]) ? r2(H.precipitation[k] * 0.7) : 0;
      H.cloud_cover[k] = Math.floor(rnd() * 101);
      H.precipitation_probability[k] = chance(0.02) ? null : Math.round(100 * (chance(sure) ? (wet ? 0.5 + rnd() / 2 : rnd() / 2) : rnd()));
      H.wind_gusts_10m[k] = 10 + rnd() * 80;
    }), nowTs, chance(0.5) ? { weather_code: pick(level < 1 ? SNOW : RAIN), precipitation: r2(rnd() * 2), cloud_cover: 90 } : { cloud_cover: Math.floor(rnd() * 101) });
    const kind = pick(['keins', 'trocken', 'nass', 'lückenhaft']), cold = level < 1;
    const rain = kind === 'keins' ? null : radar(nowTs - pick([0, 300, 600, 1500]), (k) => (kind === 'trocken' || (kind === 'nass' && k > 20 * rnd() + 4) ? {}
      : { cover: kind === 'nass' ? 0.6 + rnd() * 0.4 : rnd() * 0.7, rate: rnd() * 6, peak: 8, snow: cold }), kind === 'trocken' ? 0 : rnd());
    const source = pick(['ensemble', 'modelle', 'nichts']);
    const spread = source === 'ensemble' ? ensemble(d, () => { const p = r2(rnd()); return { p, mean: r2(p * rnd() * 2) }; },
      () => { const segs = [0, 1, 2, 3].map(() => r2(rnd() ** 2)); return { segs, p: r2(Math.min(1, Math.max(...segs) + rnd() * 0.3)), shift: rnd() * 6 - 3 }; })
      : source === 'modelle' ? computeSpread(mock.spread(52.52, 13.41, 'normal', nowTs)) : null;
    const hires = chance(0.6) ? fine(d, () => ({ p: r2(rnd()), cape: rnd() ** 3 * 3000, lpi: chance(0.9) ? 0 : rnd() * 8 })) : null;
    const mos = chance(0.6) ? mosmix(d, (t) => (t == null ? NaN : t + rnd() * 10 - 5)) : null;
    const obs = chance(0.6) ? { t: nowTs - 600, temp: level + rnd() * 8 - 4, station: 'X', km: STATION.maxKm / 2, height: d.elevation } : null;
    const before = JSON.stringify(d);
    const v = viewData(d, rain, spread, { obs, hires, mos }, nowTs), h = v.shown.hourly;
    if (JSON.stringify(d) !== before) mutated++;
    for (const { rule, info } of rules(v, d, { ens: source === 'ensemble', radar: !!rain })) if (!broken.has(rule)) broken.set(rule, `#${n} (Radar ${kind}, ${source}${hires ? ', Feinmodelle' : ''}${mos ? ', MOSMIX' : ''}${obs ? ', Messwert' : ''}) ${info}`);
    // Ab MEDIAN_FROM_DAY zeigt today.data weiter das einzelne Modell: Damit vergleicht die Messung
    const late = dayHours(d).slice(MEDIAN_FROM_DAY).flatMap((x) => x.hours.map((y) => y.i));
    if (late.some((k) => ['code', 'precip', 'snow', 'pop'].some((f) => v.today.data.hourly[f][k] !== d.hourly[f][k]))) model++;
    seen.radar += !!rain; seen.ensemble += source === 'ensemble'; seen.hires += !!hires; seen.mosmix += !!v.today.data.mosmixAdj; seen.messwert += !!v.today.data.stationAdj;
    h.code.forEach((c, k) => { seen.nass += WET_CODES.has(c); seen.schnee += SNOW_CODES.has(c); seen.gewitter += isThunder(c);
      seen.angehoben += isPrecipCode(c) && !isPrecipCode(d.hourly.code[k]); seen.gestrichen += !isPrecipCode(c) && isPrecipCode(d.hourly.code[k]); });
  }
  check(`Regelbuch: ${N} zufällige Lagen ohne Widerspruch`, !broken.size, broken.size ? [...broken].map(([r, i]) => `\n   ${r}: ${i}`).join('') : Object.entries(seen).map(([k, x]) => `${k} ${x}`).join(', '));
  check('Die Zufallslagen decken alle Quellen und Wetterarten ab', Object.values(seen).every((x) => x > N / 10), show(seen));
  check('Die Eingaben bleiben unverändert', !mutated, String(mutated));
  check('Ab Tag 3 behält today.data das einzelne Modell (für die Messung)', !model, String(model));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Abschluss bestanden');
process.exit(fail ? 1 : 0);
