// Unsicherheit aus mehreren Modellen (ohne Browser). Aufruf: node tests/spread.test.mjs
import { MEDIAN_FROM_DAY, SNOW_CM_PER_MM } from '../js/config/thresholds.js';
import { daySegments } from '../js/days.js';
import { relHumidity } from '../js/math.js';
import { computeSpread, range, level, median, blendForecast, daySpreads, hourBand, spreadUrl } from '../js/spread.js';
import { SPREAD_MODELS } from '../js/config/sources.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

check('Spanne ohne Ausreißer ab 5 Modellen', JSON.stringify(range([10, 12, 13, 14, 25])) === '[12,14]');
check('Modellvergleich fragt die Schneemenge je Modell ab', new URL(spreadUrl('https://x/v1/forecast', 50, 8, 14)).searchParams.get('daily').split(',').includes('snowfall_sum'));
check('Spanne mit 2 Modellen', JSON.stringify(range([10, 13])) === '[10,13]');
check('Ein Modell: keine Spanne', range([10]) === null);
check('Einig: sicher', level([12, 14], [2, 3], 0, 6) === 'hi');
check('Regen in der Hälfte: nicht sicher', level([12, 14], [2, 3], 3, 6) === 'mid');
check('Große Spanne: unsicher', level([9, 16], [1, 3], 0, 6) === 'lo');
check('Mittlere Spanne + Regen strittig: unsicher', level([10, 14.5], [1, 3], 3, 6) === 'lo');

// Antwortformat von Open-Meteo mit "models": Größe_Modell
const raw = { daily: { time: [100, 200] }, hourly: { time: [100, 103600] } };
SPREAD_MODELS.forEach((m, k) => {
  raw.daily[`temperature_2m_max_${m}`] = [12 + k * 0.3, k < 2 ? 15 + k * 5 : null];
  raw.daily[`temperature_2m_min_${m}`] = [2, k < 2 ? 3 : null];
  raw.daily[`precipitation_sum_${m}`] = [0, k < 2 ? k * 2 : null];
  raw.hourly[`temperature_2m_${m}`] = [5 + k, null];
});
const s = computeSpread(raw);
const d0 = s.daily.get(100), d1 = s.daily.get(200);
check('Tag mit allen Modellen', d0 && d0.n === 7 && d0.level === 'hi' && Math.abs(d0.tmax[0] - 12.3) < 1e-9 && Math.abs(d0.tmax[1] - 13.5) < 1e-9, JSON.stringify(d0));
check('Tag nur mit 2 Modellen', d1 && d1.n === 2 && d1.rainN === 1 && d1.level === 'mid', JSON.stringify(d1));
check('Stunden: Spanne bzw. keine Werte', JSON.stringify(s.hourly.get(100)) === '[6,10]' && !s.hourly.has(103600));
check('Leere Antwort: kein Fehler', computeSpread(null).daily.size === 0);
{
  // Regen in der Anzeige ab MIN_PRECIP mit Spanne, für die Einstufung erst ab SPREAD_RAIN_MM
  const r2 = { daily: { time: [300] }, hourly: { time: [] } };
  const mm = [0, 0.05, 0.1, 0.4, 2.5, 12, null];
  SPREAD_MODELS.forEach((m, k) => {
    r2.daily[`temperature_2m_max_${m}`] = [10 + k * 0.1];
    r2.daily[`temperature_2m_min_${m}`] = [2];
    r2.daily[`precipitation_sum_${m}`] = [mm[k]];
  });
  const t = computeSpread(r2).daily.get(300);
  check('Modelle mit Regen ab 0,1 mm, Spanne der Mengen ohne Ausreißer wegzulassen; Einstufung ab 1 mm',
    t.n === 6 && t.nT === 7 && t.wetN === 4 && JSON.stringify(t.wetMm) === '[0.1,12]' && t.rainN === 2, JSON.stringify(t));
  // Regen oder Schnee je Modell nach dem Schneeanteil (SNOW_SHARE), angezeigt wird die Mehrheit (Banff, 18.12.2026: 5 Schnee, 2 Regen)
  const typ = (pairs) => {
    const r3 = { daily: { time: [400] }, hourly: { time: [] } };
    SPREAD_MODELS.forEach((m, k) => {
      const [mm, cm] = pairs[k] ?? [0, 0];
      Object.assign(r3.daily, { [`temperature_2m_max_${m}`]: [1], [`temperature_2m_min_${m}`]: [-3], [`precipitation_sum_${m}`]: [mm], [`snowfall_sum_${m}`]: [cm] });
    });
    const x = computeSpread(r3).daily.get(400);
    return `${x.wetKind} ${x.kindN} ${JSON.stringify(x.kindRange)}`;
  };
  check('Mehrheit Schnee -> „Schnee“ mit Spanne in cm der Schnee-Modelle (Modelle ohne Niederschlag zählen nicht)',
    typ([[2, 1.4], [4, 2.8], [0.5, 0.35], [0, 0]]) === 'snow 3 [0.35,2.8]' && typ([[2.1, 1.61], [1.2, 0.84], [5, 0.28]]) === 'snow 2 [0.84,1.61]',
    typ([[2.1, 1.61], [1.2, 0.84], [5, 0.28]]));
  check('Mehrheit Regen -> „Regen“ mit Spanne in mm der Regen-Modelle; Gleichstand -> „Regen/Schnee“; Schneeanteil unter der Hälfte zählt als Regen',
    typ([[2, 0], [4, 0.5], [3, 2.1]]) === 'rain 2 [2,4]' && typ([[2, 1.4], [4, 0]]) === 'mix 0 null' && typ([[2, 0.6], [4, 0.2]]) === 'rain 2 [2,4]',
    [typ([[2, 0], [4, 0.5], [3, 2.1]]), typ([[2, 1.4], [4, 0]]), typ([[2, 0.6], [4, 0.2]])].join(' | '));
  check('Modelle ohne Schneeangabe zählen bei Regen oder Schnee nicht mit; ganz ohne: unbekannt (Anzeige „Niederschlag“)',
    typ([[2, 1.4], [3, null], [1, 0.7]]) === 'snow 2 [0.7,1.4]' && typ([[2, null]]) === 'null 0 null');
  check('Ohne Regen in den Modellen: keine Spanne', d0.wetN === 0 && d0.wetMm === null && d1.wetN === 1 && JSON.stringify(d1.wetMm) === '[2,2]');
}
check('Median', median([13, 0.5, 4.9, 2.9, 8.7]) === 4.9 && median([2, 4]) === 3 && median([]) === null);
check('Median je Tag und Stunde', Math.abs(d0.mid.tmax - 12.9) < 1e-9 && d1.mid.tmax === 17.5 && s.hourlyMid.get(100) === 8);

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
  check('Ohne Modellvergleich: unverändert', b.daily.tmax[3] === 2 && b.hourly.temp[2] === -1 && blendForecast(d, null) === d);
  check('Band enthält den Median', JSON.stringify(daySpreads(b.daily, { daily: new Map([[T[2], { tmax: [2.9, 8.7], tmin: [0, 1], level: 'lo', rainN: 0, n: 5 }]]) })[2].tmax) === '[2.9,8.7]');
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
    daily: { time: T, tmax: T.map(() => 3), tmin: T.map(() => -3), feelsMax: T.map(() => 1), feelsMin: T.map(() => -5), code: T.map(() => 3), precip: T.map(() => 0), snow: T.map(() => 0) },
    hourly: { time, temp: model, feels: model.map((v) => v - 2), code: time.map(() => 3), precip: time.map((_, k) => (k === W || k === R ? 2 : 0)),
      snow: time.map((_, k) => (k === W || k === R ? 2 * SNOW_CM_PER_MM : 0)), cloud: time.map(() => 100), pop: time.map(() => 0), wind: time.map(() => 10), gust: time.map(() => 20), windDir: time.map(() => 270), uv: time.map(() => 0), rh: time.map(() => 80), pressure: time.map(() => 1013), dew: time.map(() => 0), isDay: time.map((_, k) => +((k % 24) >= 8 && (k % 24) < 17)) },
  };
  d.hourly.code[W] = 73; d.hourly.code[R] = 73; // Einzelmodell: mäßiger Schneefall
  const orig = JSON.stringify(d);
  const sp = {
    daily: new Map(T.slice(MEDIAN_FROM_DAY).map((t) => [t, { mid: { tmax: 8, tmin: 0 } }])),
    hourly: new Map(), hourlyMid: new Map(time.filter((t) => t >= T[MEDIAN_FROM_DAY]).map((t, k) => [t, curve(k)])),
  };
  const b = blendForecast(d, sp);
  const hrs = (i) => b.hourly.temp.slice(i * 24, i * 24 + 24);
  const hi = Math.max(...hrs(2)), lo = Math.min(...hrs(2));
  check('Ab Tag 3: Stundenkurve erreicht genau Höchst- und Tiefstwert des Tages', Math.abs(hi - b.daily.tmax[2]) < 1e-9 && Math.abs(lo - b.daily.tmin[2]) < 1e-9, `${lo.toFixed(2)} … ${hi.toFixed(2)}`);
  check('Ab Tag 3: Form der Kurve bleibt (Spitze 15 Uhr)', hrs(2).indexOf(hi) === 15);
  const aft = daySegments(b, 2).find((x) => x.key === 'afternoon')?.agg;
  check('Ab Tag 3: Tageszeile (Nachmittag) zeigt das Tageshoch', aft && Math.abs(aft.tmax - b.daily.tmax[2]) < 1e-9, String(aft?.tmax));
  check('Ab Tag 3: gefühlt mitverschoben', Math.abs(b.hourly.feels[2 * 24 + 15] - (b.hourly.temp[2 * 24 + 15] - 2)) < 1e-9);
  check('Tag 1–2: Stunden unverändert', b.hourly.temp.slice(0, 48).every((v, k) => v === model[k]));
  {
    const k = 2 * 24 + 15; // Taupunkt 0 °C bleibt: wärmer -> trockener, und genau nach der Magnus-Formel
    check('Ab Tag 3: Luftfeuchte passt zur neuen Temperatur (Taupunkt bleibt)', b.hourly.rh[k] === Math.round(relHumidity(b.hourly.temp[k], 0)) && b.hourly.rh[k] < 80
      && b.hourly.rh.slice(0, 48).every((v) => v === 80), String(b.hourly.rh[k]));
  }
  // 16 Uhr: Modell +2,9 °C, Median +7,9 °C – beide über der Regengrenze: bleibt, wie das Modell es sagt
  check('Regen/Schnee: beide Temperaturen über der Regengrenze, Modell entscheidet', b.hourly.snow[R] === d.hourly.snow[R] && b.hourly.code[R] === 73);
  // 8 Uhr: Modell −0,8 °C (ganz Schnee), Median +3,0 °C (ganz Regen): Regen
  check('Regen/Schnee: Median über +2 °C macht aus Schnee Regen', b.hourly.snow[W] === 0 && b.hourly.code[W] === 63, `${b.hourly.temp[W].toFixed(1)} °C, ${b.hourly.snow[W]} cm, Code ${b.hourly.code[W]}`);
  check('Regen/Schnee: Tagessumme Schnee aus den Stunden', Math.abs(b.daily.snow[2] - d.hourly.snow[R]) < 1e-9, String(b.daily.snow[2]));
  check('blendForecast ändert das Original nicht (Temperaturen, Codes, Schnee)', JSON.stringify(d) === orig);
  // umgekehrt: 8 Uhr Modell +5,2 °C Regen, Median −3,8 °C: Schnee
  const d2 = { ...d, hourly: { ...d.hourly, temp: d.hourly.temp.map((v) => v + 6), code: d.hourly.code.map((c) => (c === 73 ? 63 : c)), snow: d.hourly.snow.map(() => 0) } };
  const sp2 = { ...sp, daily: new Map(T.slice(MEDIAN_FROM_DAY).map((t) => [t, { mid: { tmax: 0, tmin: -6 } }])) };
  const b2 = blendForecast(d2, sp2);
  check('Regen/Schnee: Median unter 0 °C macht aus Regen Schnee', b2.hourly.code[W] === 73 && Math.abs(b2.hourly.snow[W] - 2 * SNOW_CM_PER_MM) < 1e-9, `${b2.hourly.temp[W].toFixed(1)} °C, Code ${b2.hourly.code[W]}`);
  check('Regen/Schnee: Tagessymbol folgt (Schnee)', [71, 73, 75, 85, 86].includes(b2.daily.code[2]), String(b2.daily.code[2]));
}

// Fortführung: Tage ohne Modellwerte übernehmen die letzte Unsicherheit
{
  const sp = { daily: new Map([[1, { tmax: [10, 14], tmin: [1, 3], level: 'mid', rainN: 2, n: 5 }]]), hourly: new Map() };
  const daily = { time: [1, 2, 3], tmax: [12, 15, 20], tmin: [2, 4, 6] };
  const ds = daySpreads(daily, sp);
  check('Tag mit Modellen unverändert', JSON.stringify(ds[0].tmax) === '[10,14]' && !ds[0].carried);
  check('Folgetage fortgeführt (gleiche Abstände)', JSON.stringify(ds[1].tmax) === '[13,17]' && JSON.stringify(ds[2].tmin) === '[5,7]' && ds[2].carried && ds[2].level === 'mid', JSON.stringify(ds[2]));
  const sp2 = { daily: new Map([[1, { tmax: [13, 14], tmin: [1, 3], level: 'hi', rainN: 0, n: 5 }]]), hourly: new Map() };
  check('Spanne enthält den angezeigten Wert', daySpreads({ time: [1], tmax: [12], tmin: [2] }, sp2)[0].tmax[0] === 12);
  const hb = hourBand({ time: [0, 1], temp: [10, null] }, [0, 1], sp, ds[2]);
  check('Stundenband aus Tagesspanne', hb[0][0] < 10 && hb[0][1] > 10 && hb[1] === null, JSON.stringify(hb));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Unsicherheits-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
