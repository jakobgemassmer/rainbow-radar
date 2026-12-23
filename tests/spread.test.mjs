// Unsicherheit aus mehreren Modellen (ohne Browser). Aufruf: node tests/spread.test.mjs
import { MEDIAN_FROM_DAY, SPREAD_RAIN_MODELS, SNOW_CM_PER_MM, BLEND, ENSEMBLE, SPREAD_LEVEL } from '../js/config/thresholds.js';
import { daySegments } from '../js/days.js';
import { relHumidity, dewPoint } from '../js/math.js';
import { computeSpread, median, blendForecast, blendRamp, daySpreads, hourBand, spreadUrl } from '../js/spread.js';
import { SPREAD_MODELS, ENSEMBLE_MODELS } from '../js/config/sources.js';
import * as SETTLE from '../js/settle.js';
import { withRain } from '../js/rain.js';
import { heavyHours } from '../js/runs.js';
import { wQuantile, reduceEnsemble, validEnsemble, ensembleSpread, ensembleUrl, levelFor } from '../js/ensemble.js';
import { isPrecipCode } from '../js/wx.js';

/** Abschließen wie in js/view-data.js: Stunden und Tageswerte, dann Himmel und Tagessymbol */
const settle = (d, base, days) => SETTLE.closeSky(SETTLE.settle(d, base, days), days);

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

check('Modellvergleich fragt Tageswerte je Modell ab', new URL(spreadUrl('https://x/v1/forecast', 50, 8, 14)).searchParams.get('daily').split(',').includes('precipitation_sum'));
check('Einstufung: einig, Regen strittig, große Spanne, mittlere Spanne mit strittigem Regen', levelFor([12, 14], [2, 3], 0) === 'hi' && levelFor([12, 14], [2, 3], 0.5) === 'mid'
  && levelFor([9, 16], [1, 3], 0) === 'lo' && levelFor([10, 14.5], [1, 3], 0.5) === 'lo' && levelFor([12, 14], [2, 3], 0.5, false) === 'hi');

// Einzelne Modelle (Größe_Modell) statt des Ensembles: dieselbe Rechnung, jedes Modell ein Dienst mit einem Lauf
const some = (reach) => {
  // 3 Tage (UTC). Tag 2: 12 bis 15 Uhr je 1 mm in vier von sieben Modellen; ab dem dritten Modell reichen sie reach Stunden
  const time = Array.from({ length: 72 }, (_, k) => k * 3600), raw = { timezone: 'UTC', hourly: { time } };
  SPREAD_MODELS.forEach((m, j) => {
    const ends = j < 2 ? 72 : reach;
    raw.hourly[`temperature_2m_${m}`] = time.map((_, k) => (k < ends ? 5 + j + ((k % 24) === 14 ? 3 : 0) : null));
    raw.hourly[`precipitation_${m}`] = time.map((_, k) => (k >= ends ? null : j < 4 && k >= 24 + 13 && k <= 24 + 15 ? 1 : 0));
  });
  return computeSpread(raw);
};
const s = some(72), d0 = s.daily.get(0), d1 = s.daily.get(86400);
check('Einzelne Modelle: Median und Spanne je Tag', d0.mid.tmax === 11 && d0.mid.tmin === 8 && d0.tmax[0] < 11 && d0.tmax[1] > 11 && d0.ens.models === 7, JSON.stringify(d0.tmax));
check('Einzelne Modelle: Risiko = Anteil der Modelle (4 von 7), Menge = Mittel aller', s.ens.hours.p[24 + 13] === 0.57 && s.ens.hours.mean[24 + 13] === 0.57 && d1.ens.day.p === 0.57 && d1.ens.segs[2].p === 0.57 && d1.ens.segs[1].p === 0, JSON.stringify(d1.ens.segs));
check('Einzelne Modelle: Tag mit nur zwei Modellen', some(48).daily.get(2 * 86400)?.ens.models === 2);
{
  // So weit voraus reichen nur zwei Modelle: Temperatur ja, Regen nein („eins von beiden“ wären schon 50 %)
  const x = some(48), few = x.daily.get(2 * 86400).ens, k = x.ens.hours.n.findIndex((n) => n === 2);
  check(`Weniger als ${SPREAD_RAIN_MODELS} Modelle: Median der Temperatur, aber kein Regenrisiko`, few.tmax[1] != null && few.p === null && few.day.p === null && few.wetSpan === null && few.segs.every((s) => s.p === null)
    && k > 0 && x.ens.hours.p[k] === null && x.ens.hours.mean[k] === null && x.ens.hours.mid[k] != null && x.ens.hours.p[k - 1] != null, JSON.stringify(few));
}
check('Leere Antwort: kein Fehler', computeSpread(null) === null && computeSpread({ hourly: { time: [0] } }) === null);
{
  // Reicht ein Dienst nicht so weit wie die anderen, läuft sein Gewicht vorher aus, statt zu springen
  const time = Array.from({ length: 10 * 24 }, (_, k) => k * 3600), raw = { timezone: 'UTC', hourly: { time } };
  SPREAD_MODELS.slice(0, 6).forEach((m, x) => {
    const j = x >= SPREAD_RAIN_MODELS; // zwei von sechs enden früher und melden bis dahin Regen
    raw.hourly[`temperature_2m_${m}`] = time.map((_, k) => (j && k >= 7 * 24 ? null : 5));
    raw.hourly[`precipitation_${m}`] = time.map((_, k) => (j ? (k >= 7 * 24 ? null : 1) : 0));
  });
  const p = computeSpread(raw).ens.hours.p, end = 7 * 24;
  const steps = p.slice(1).map((v, k) => Math.abs(v - p[k]));
  check('Ein Dienst endet nach 7 Tagen: sein Anteil läuft über zwei Tage aus', p[end - ENSEMBLE.fadeH - 2] === 0.33 && p[end - ENSEMBLE.fadeH / 2] > 0.17 && p[end - ENSEMBLE.fadeH / 2] < 0.23 && p[end] === 0 && Math.max(...steps) < 0.05, `größter Schritt ${Math.max(...steps).toFixed(3)}`);
}
{
  const hours = (list) => Array.from({ length: 12 }, (_, k) => list[k] ?? 0);
  const on = (a) => a.map((v, k) => (v ? k : null)).filter((k) => k != null).join();
  check('Starkregen in einem Lauf: Stundenmenge oder Summe in sechs Stunden, nur nasse Stunden', on(heavyHours(hours({ 3: 15, 9: 1 }))) === '3' && on(heavyHours(hours({ 1: 7, 3: 7, 6: 7 }))) === '1,3,6' && on(heavyHours(hours({ 1: 7, 3: 7, 7: 7 }))) === '', on(heavyHours(hours({ 1: 7, 3: 7, 6: 7 }))));
}
check('Median', median([13, 0.5, 4.9, 2.9, 8.7]) === 4.9 && median([2, 4]) === 3 && median([]) === null);
check('Median je Stunde', s.hourlyMid.get(0) === 8 && JSON.stringify(s.hourly.get(0).map(Math.round)) === '[5,11]');

// Ab Tag 3 Median statt automatischer Modellwahl (Berlin, 15.12.2026: ICON 13° gegen 0,5–8,7°)
{
  const day = 86400, T = [0, 1, 2, 3].map((k) => k * day);
  const d = {
    daily: { time: T, tmax: [7, 7, 13, 2], tmin: [0, 0, 3, -3], feelsMax: [5, 5, 11, 0], feelsMin: [-2, -2, 1, -5] },
    hourly: { time: [day + 3600, 2 * day + 12 * 3600, 3 * day + 3600], temp: [6, 12.9, -1], feels: [4, 11, -3] },
  };
  const sp = {
    daily: new Map([[T[1], { mid: { tmax: 99, tmin: 99 } }], [T[2], { mid: { tmax: 4.9, tmin: 0.5 } }]]),
    hourly: new Map(), hourlyMid: new Map([[day + 3600, 99], [2 * day + 12 * 3600, 3.3]]),
  };
  const b = blendForecast(d, sp);
  check('Tag 1–2: automatische Modellwahl bleibt', MEDIAN_FROM_DAY === 2 && b.daily.tmax[1] === 7 && b.hourly.temp[0] === 6);
  check('Ab Tag 3: Median, gefühlt mitverschoben', b.daily.tmax[2] === 4.9 && b.daily.tmin[2] === 0.5 && Math.abs(b.daily.feelsMax[2] - 2.9) < 1e-9 && b.daily.feelsMin[2] === -1.5, JSON.stringify(b.daily));
  check('Stunden ab Tag 3: Median (Tag mit einer Stunde: ohne Einpassen)', b.hourly.temp[1] === 3.3 && Math.abs(b.hourly.feels[1] - 1.4) < 1e-9);
  check('Stunden mit Median, Tag ohne: alles bleibt beim einzelnen Modell', (() => {
    const x = blendForecast(d, { daily: new Map(), hourly: new Map(), hourlyMid: new Map([[2 * day + 12 * 3600, 3.3]]) });
    return x.hourly.temp[1] === 12.9 && x.daily.tmax[2] === 13;
  })());
  check('Ohne Modellvergleich: unverändert', b.daily.tmax[3] === 2 && b.hourly.temp[2] === -1 && blendForecast(d, null) === d);
  check('Ab Tag 3 bleibt die Spanne der Modelle, sonst reicht sie bis zum angezeigten Wert', JSON.stringify(daySpreads(b.daily, { daily: new Map(T.map((t) => [t, { tmax: [2.9, 5.7], tmin: [0, 1], ens: {} }])) }).map((x) => x.tmax)) === '[[2.9,7],[2.9,7],[2.9,5.7],[2,5.7]]');
}

// Ab Tag 3: Stundenkurve in die Tagesspanne eingepasst, Regen/Schnee passend zur Median-Temperatur
{
  const day = 86400, days = 4, T = Array.from({ length: days }, (_, k) => k * day);
  const time = Array.from({ length: days * 24 }, (_, k) => k * 3600);
  const curve = (k) => 4 - 3 * Math.cos(((k % 24) - 3) / 24 * 2 * Math.PI); // Median je Stunde: 1 … 7 °C, Spitze 15 Uhr
  const model = time.map((_, k) => curve(k) - 4); // Einzelmodell 4 °C kälter: −3 … 3 °C
  const W = 2 * 24 + 8, R = 2 * 24 + 16; // Stunden mit 2 mm: Tag 3 um 8 und um 16 Uhr
  const d = {
    tz: 'UTC',
    daily: { time: T, tmax: T.map(() => 3), tmin: T.map(() => -3), feelsMax: T.map(() => 1), feelsMin: T.map(() => -5), code: T.map(() => 3), precip: T.map(() => 0), snow: T.map(() => 0), popMax: T.map(() => 50) },
    hourly: { time, temp: model, feels: model.map((v) => v - 2), code: time.map(() => 3), precip: time.map((_, k) => (k === W || k === R ? 2 : 0)),
      snow: time.map((_, k) => (k === W || k === R ? 2 * SNOW_CM_PER_MM : 0)), cloud: time.map(() => 100), pop: time.map((_, k) => (k === W || k === R ? 60 : 10)), wind: time.map(() => 10), gust: time.map(() => 20), windDir: time.map(() => 270), uv: time.map(() => 0), rh: time.map(() => 80), pressure: time.map(() => 1013), dew: model.map((v) => dewPoint(v, 80)), isDay: time.map((_, k) => +((k % 24) >= 8 && (k % 24) < 17)) },
  };
  d.hourly.code[W] = 73; d.hourly.code[R] = 73; // Einzelmodell: mäßiger Schneefall
  const orig = JSON.stringify(d);
  const sp = {
    daily: new Map(T.slice(MEDIAN_FROM_DAY).map((t) => [t, { mid: { tmax: 8, tmin: 0 } }])),
    hourly: new Map(), hourlyMid: new Map(time.filter((t) => t >= T[MEDIAN_FROM_DAY]).map((t, k) => [t, curve(k)])),
  };
  const late = { from: MEDIAN_FROM_DAY }; // Abschluss der Tage ab MEDIAN_FROM_DAY wie in js/view-data.js
  const b = settle(blendForecast(d, sp), d, late);
  const hrs = (i) => b.hourly.temp.slice(i * 24, i * 24 + 24);
  const hi = Math.max(...hrs(2)), lo = Math.min(...hrs(2));
  check('Ab Tag 3: Stundenkurve erreicht genau Höchst- und Tiefstwert des Tages', Math.abs(hi - b.daily.tmax[2]) < 1e-9 && Math.abs(lo - b.daily.tmin[2]) < 1e-9, `${lo.toFixed(2)} … ${hi.toFixed(2)}`);
  check('Ab Tag 3: Form der Kurve bleibt (Spitze 15 Uhr)', hrs(2).indexOf(hi) === 15);
  const aft = daySegments(b, 2).find((x) => x.key === 'afternoon')?.agg;
  check('Ab Tag 3: Tageszeile (Nachmittag) zeigt das Tageshoch', aft && Math.abs(aft.tmax - b.daily.tmax[2]) < 1e-9, String(aft?.tmax));
  check('Ab Tag 3: gefühlt mitverschoben', Math.abs(b.hourly.feels[2 * 24 + 15] - (b.hourly.temp[2 * 24 + 15] - 2)) < 1e-9);
  check('Tag 1–2: Stunden unverändert', b.hourly.temp.slice(0, 48).every((v, k) => v === model[k]));
  {
    // Übergang (Schalter BLEND): letzte 12 Stunden von Tag 2 gleiten zum Median
    const sp3 = { ...sp, hourlyMid: new Map(time.map((t, k) => [t, curve(k)])) };
    const g = blendForecast(blendRamp(d, sp3, { on: true, hours: 12 }), sp3);
    const t0 = 2 * 24, w = (k) => 1 - (t0 - k) / 12;
    check('Übergang aus: Stunden vor Tag 3 unverändert', blendRamp(d, sp3, { ...BLEND, on: false }) === d && blendForecast(d, sp3).hourly.temp.slice(0, 48).every((v, k) => v === model[k]));
    check('Übergang an: bis 12 Uhr Modell, danach linear zum Median', g.hourly.temp.slice(0, t0 - 12).every((v, k) => v === model[k])
      && Math.abs(g.hourly.temp[t0 - 6] - (model[t0 - 6] + w(t0 - 6) * (curve(t0 - 6) - model[t0 - 6]))) < 1e-9
      && Math.abs(g.hourly.temp[t0 - 1] - curve(t0 - 1)) < 4 / 12 + 1e-9, g.hourly.temp.slice(t0 - 13, t0 + 1).map((v) => v.toFixed(1)).join(' '));
    const hrs2 = g.hourly.temp.slice(24, 48);
    check('Übergang an: Tagesspanne von Tag 2 passt zur Kurve, gefühlt mitverschoben', g.daily.tmax[1] === Math.max(3, ...hrs2) && g.daily.tmin[1] === Math.min(-3, ...hrs2)
      && Math.abs(g.daily.feelsMax[1] - g.daily.tmax[1] + 2) < 1e-9 && d.daily.tmax[1] === 3, `${g.daily.tmin[1]} … ${g.daily.tmax[1]}`);
  }
  {
    const k = 2 * 24 + 15; // andere Luft als im einzelnen Modell: 80 % bleiben, der Taupunkt steigt mit
    check('Ab Tag 3: relative Feuchte bleibt, Taupunkt passt zur neuen Temperatur', b.hourly.rh[k] === 80 && b.hourly.dew[k] > d.hourly.dew[k] + 3 && Math.abs(relHumidity(b.hourly.temp[k], b.hourly.dew[k]) - 80) < 1e-6
      && b.hourly.dew.slice(0, 48).every((v, i) => v === d.hourly.dew[i]), `${d.hourly.dew[k].toFixed(1)} -> ${b.hourly.dew[k].toFixed(1)} °C`);
  }
  // 16 Uhr: Modell +2,9 °C mit Schnee, Median +7,9 °C – so warm fällt kein Schnee
  check('Regen/Schnee: ab 3 °C Regen, auch wenn das Modell Schnee rechnet', b.hourly.snow[R] === 0 && b.hourly.code[R] === 61, `${b.hourly.temp[R].toFixed(1)} °C, Code ${b.hourly.code[R]}`);
  // 8 Uhr: Modell −0,8 °C (ganz Schnee), Median +3,0 °C (ganz Regen): Regen
  check('Regen/Schnee: Median über +2 °C macht aus Schnee Regen (2 mm: leicht)', b.hourly.snow[W] === 0 && b.hourly.code[W] === 61, `${b.hourly.temp[W].toFixed(1)} °C, ${b.hourly.snow[W]} cm, Code ${b.hourly.code[W]}`);
  check('blendForecast ändert das Original nicht (Temperaturen, Codes, Schnee)', JSON.stringify(d) === orig);
  // umgekehrt: 8 Uhr Modell +5,2 °C Regen, Median −3,8 °C: Schnee
  const d2 = { ...d, hourly: { ...d.hourly, temp: d.hourly.temp.map((v) => v + 6), code: d.hourly.code.map((c) => (c === 73 ? 63 : c)), snow: d.hourly.snow.map(() => 0) } };
  const sp2 = { ...sp, daily: new Map(T.slice(MEDIAN_FROM_DAY).map((t) => [t, { mid: { tmax: 0, tmin: -6 } }])) };
  const b2 = settle(blendForecast(d2, sp2), d2, late);
  check('Regen/Schnee: Median unter 0 °C macht aus Regen Schnee', b2.hourly.code[W] === 73 && Math.abs(b2.hourly.snow[W] - 2 * SNOW_CM_PER_MM) < 1e-9, `${b2.hourly.temp[W].toFixed(1)} °C, Code ${b2.hourly.code[W]}`);
  check('Regen/Schnee: Tagessumme Schnee aus den Stunden', Math.abs(b2.daily.snow[2] - b2.hourly.snow.slice(48, 72).reduce((x, y) => x + y, 0)) < 1e-9 && b2.daily.snow[2] > 0, String(b2.daily.snow[2]));
  check('Regen/Schnee: Tagessymbol folgt (Schnee)', [71, 73, 75, 85, 86].includes(b2.daily.code[2]), String(b2.daily.code[2]));
}

// Fortführung: Tage ohne Modellwerte übernehmen die letzte Unsicherheit
{
  const sp = { daily: new Map([[1, { tmax: [10, 14], tmin: [1, 3], mid: { tmax: 12, tmin: 2 }, level: 'mid', ens: {} }]]), hourly: new Map(), hourlyMid: new Map() };
  const daily = { time: [1, 2, 3], tmax: [12, 15, 20], tmin: [2, 4, 6] };
  const ds = daySpreads(daily, sp);
  check('Tag mit Modellen unverändert', JSON.stringify(ds[0].tmax) === '[10,14]' && !ds[0].carried);
  check('Folgetage fortgeführt (gleiche Abstände)', JSON.stringify(ds[1].tmax) === '[13,17]' && JSON.stringify(ds[2].tmin) === '[5,7]' && ds[2].carried && ds[2].level === 'mid', JSON.stringify(ds[2]));
  const at = (tmax) => daySpreads({ time: [1], tmax: [tmax], tmin: [2] }, { daily: new Map([[1, { tmax: [8, 11], tmin: [1, 3], level: 'hi', ens: {} }]]) })[0];
  check('Angezeigt 7°, Modelle 8 bis 11°: Spanne 7 bis 11°, nicht mehr „einig“', JSON.stringify(at(7).tmax) === '[7,11]' && at(7).level === 'mid' && at(4.9).level === 'lo');
  // Regenmenge: Tag mit Regen, Temperatur einig, Spanne der Läufe wetSpan
  const rain = (wetSpan, mm = 3, { pop = 95, code = 61, wide = 1 } = {}) => daySpreads({ time: [1], tmax: [10], tmin: [2], precip: [mm], popMax: [pop], code: [code] }, { daily: new Map([[1, { tmax: [10 - wide, 10], tmin: [1, 3], level: 'hi', ens: { p: 1, models: 5, wetSpan } }]]) })[0];
  const { gapMm, factor: [some, much] } = SPREAD_LEVEL;
  check(`Einigkeit nach Regenmenge: ab ${gapMm} mm Abstand zählt, ob sie das ${some}- oder ${much}-Fache erreicht`, rain([4, 4 * some - 0.1], 5).level === 'hi' && rain([4, 4 * some], 5).level === 'mid' && rain([4, 4 * much], 5).level === 'mid'
    && rain([4, 4 * much], 5, { wide: 4 }).level === 'lo' && rain([4, 4 * some], 5, { wide: 4 }).level === 'mid' && rain([4, 4 * much], 5, { wide: 7 }).level === 'lo');
  check('… kleine Mengen und trockene Tage nicht', rain([0.5, 0.5 + gapMm - 0.1], 1).level === 'hi' && rain([1, 40], 0, { pop: 10, code: 3 }).level === 'hi' && rain([1, 40], 0, { pop: 10, code: 3 }).rain === null);
  check('Spanne der Menge reicht bis zum angezeigten Wert', rain([4, 8], 2).rain.join() === '2,8' && rain([4, 8], 11).rain.join() === '4,11');
  check('Offenes Risiko, wie es dasteht: nicht „einig“, auch ohne genug Modelle', rain([1, 2], 1.5, { pop: 60 }).level === 'mid' && rain([1, 2], 1.5, { pop: 80 }).level === 'hi');
  check('Angezeigter Wert innerhalb der Modelle: Spanne und Einigkeit unverändert', JSON.stringify(at(9).tmax) === '[8,11]' && at(9).level === 'hi');
  const hb = hourBand({ time: [0, 1], temp: [10, null] }, [0, 1], sp, ds[2]);
  check('Stundenband aus Tagesspanne', hb[0][0] < 10 && hb[0][1] > 10 && hb[1] === null, JSON.stringify(hb));
}

// ---------- Ensemble: viele Läufe, jede Modellfamilie gleich gewichtet ----------
{
  check('Gewichtetes Quantil', wQuantile([[1, 1], [2, 1], [3, 1]], 0.5) === 2 && wQuantile([[0, 3], [10, 1]], 0.5) === 2.5 && wQuantile([], 0.5) === null);
  check('Ensemble fragt alle Modelle ab', new URL(ensembleUrl('https://x/v1/ensemble', 52.5, 13.4, 14)).searchParams.get('models').split(',').length === Object.keys(ENSEMBLE_MODELS).length);
  // 4 Tage (UTC); ECMWF mit 10, GEFS mit 4 Läufen. Tag 2 nachmittags 3 mm in 2/10 bzw. 3/4 Läufen (gewichtet 47,5 %),
  // Tag 3 nachmittags 2 mm in 3/10 bzw. 1/4 Läufen (27,5 %)
  const H = 3600, D = 86400, T0 = Date.UTC(2026, 11, 20) / 1000, N = 4 * 24 + 1;
  const time = Array.from({ length: N }, (_, i) => T0 + i * H);
  const raw = { timezone: 'UTC', hourly: { time } };
  const fam = (id, n, off, wet2, wet3) => {
    for (let k = 0; k < n; k++) {
      const sfx = `${k ? `_member${String(k).padStart(2, '0')}` : ''}_${id}`;
      raw.hourly[`temperature_2m${sfx}`] = time.map((t, i) => 5 + off(k) + ((i % 24) >= 12 ? 3 : 0));
      // Niederschlag der vorhergehenden Stunde: Wert bei i + 1 gilt für die Stunde i
      raw.hourly[`precipitation${sfx}`] = time.map((t, i) => ((k < wet2 && i >= 2 * 24 + 14 && i <= 2 * 24 + 16) || (k < wet3 && i >= 3 * 24 + 14 && i <= 3 * 24 + 15) ? 1 : 0));
    }
  };
  fam('ecmwf_ifs025_ensemble', 10, (k) => k * 0.2, 2, 3);
  fam('ncep_gefs_seamless', 4, (k) => 2 + k, 3, 1);
  const e = reduceEnsemble(raw);
  const [, , e2, e3] = e?.days || [];
  check('Ensemble: ganze Tage, Läufe und Modelle', validEnsemble(e) && e.days.length === 4 && e2.runs === 14 && e2.models === 2, JSON.stringify(e?.days?.map((x) => x.t)));
  check('Ensemble: Anteil nasser Läufe je Familie gleich gewichtet', Math.abs(e2.p - 0.48) < 0.006 && Math.abs(e3.p - 0.28) < 0.006, `${e2.p} ${e3.p}`);
  check('Ensemble: Abschnitt Nachmittag mit Anteil und Menge der nassen Läufe', Math.abs(e2.segs[2].p - 0.48) < 0.006 && e2.segs[2].mid === 3 && e2.segs[1].p === 0 && JSON.stringify(e2.wetSpan) === '[3,3]', JSON.stringify(e2.segs));
  check('Ensemble: Höchstwert unten < Median < oben', e2.tmax[0] < e2.tmax[1] && e2.tmax[1] < e2.tmax[2], JSON.stringify(e2.tmax));
  // Die API liefert genau forecast_days × 24 Stunden: der letzten Stunde fehlt der Folgewert des Niederschlags
  const cut = { timezone: 'UTC', hourly: Object.fromEntries(Object.entries(raw.hourly).map(([k, a]) => [k, a.slice(0, N - 1)])) };
  const ec = reduceEnsemble(cut);
  check('Ensemble: letzter Tag auch ohne Folgestunde vollständig', ec?.days.length === 4 && ec.days[3].runs === 14 && ec.days[3].p === e.days[3].p, JSON.stringify(ec?.days?.length));
  check('Ensemble: leere oder kaputte Antwort -> null', reduceEnsemble(null) === null && reduceEnsemble({ hourly: { time } }) === null);
  // Vorhersage: Modell sagt an Tag 3 Regen (8–10 Uhr), an Tag 2 nichts
  const hours = 4 * 24;
  const fc = {
    tz: 'UTC',
    daily: { time: [0, 1, 2, 3].map((k) => T0 + k * D), code: [3, 3, 3, 63], precip: [0, 0, 0, 6], snow: [0, 0, 0, 0], precipHours: [0, 0, 0, 3], popMax: [0, 0, 10, 90], tmax: [8, 8, 8, 8], tmin: [5, 5, 5, 5] },
    hourly: { time: time.slice(0, hours), temp: time.slice(0, hours).map(() => 8), cloud: time.slice(0, hours).map(() => 90), isDay: time.slice(0, hours).map(() => 1),
      precip: time.slice(0, hours).map((t, i) => (i >= 3 * 24 + 8 && i <= 3 * 24 + 10 ? 2 : 0)), snow: time.slice(0, hours).map(() => 0),
      code: time.slice(0, hours).map((t, i) => (i >= 3 * 24 + 8 && i <= 3 * 24 + 10 ? 63 : 3)), pop: time.slice(0, hours).map(() => 10) },
  };
  const sp = ensembleSpread(e), late = { from: MEDIAN_FROM_DAY };
  const out = settle(withRain(fc, sp.ens, null, late), fc, late);
  check('Ensemble: Tag mit 48 % -> trocken, das Risiko steht dabei', !isPrecipCode(out.daily.code[2]) && out.daily.precip[2] === 0 && out.daily.popMax[2] === 48 && out.hourly.pop[2 * 24 + 14] === 48 && out.daily.segPop[2].join() === '0,0,48,0',
    `${out.daily.code[2]} ${out.daily.precip[2]} ${out.daily.popMax[2]}`);
  check('Ensemble: Tag mit 28 % -> trocken, obwohl das Modell Regen sagt', !isPrecipCode(out.daily.code[3]) && out.daily.precip[3] === 0 && out.daily.popMax[3] === 28 && out.hourly.code[3 * 24 + 9] === 3,
    `${out.daily.code[3]} ${out.daily.precip[3]} ${out.daily.popMax[3]}`);
  const more = { timezone: 'UTC', hourly: { ...raw.hourly } };
  for (let k = 2; k < 5; k++) more.hourly[`precipitation_member${String(k).padStart(2, '0')}_ecmwf_ifs025_ensemble`] = raw.hourly['precipitation_ecmwf_ifs025_ensemble'];
  const wet = settle(withRain(fc, reduceEnsemble(more), null, late), fc, late);
  check('Ensemble: 5/10 und 3/4 Läufe -> 63 %, Regen von 13 bis 16 Uhr, Menge = Mittel aller Läufe', isPrecipCode(wet.daily.code[2]) && wet.daily.popMax[2] === 63 && wet.daily.precipHours[2] === 3 && Math.abs(wet.daily.precip[2] - 1.9) < 0.051 && wet.daily.segPop[2].join() === '0,0,63,0',
    `${wet.daily.code[2]} ${wet.daily.precip[2]} mm ${wet.daily.popMax[2]} %`);
  check('Ensemble: heute und morgen bleiben beim Modell; Original unverändert', out.daily.popMax[0] === 0 && out.hourly.pop[5] === 10 && fc.daily.code[3] === 63 && fc.hourly.precip[3 * 24 + 9] === 2);
  check('Ensemble als Spanne: Einstufung und Median je Tag', sp.daily.get(T0 + 2 * D)?.level && sp.daily.get(T0 + 2 * D).mid.tmax === e2.tmax[1] && sp.hourlyMid.size > 0);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Unsicherheits-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
