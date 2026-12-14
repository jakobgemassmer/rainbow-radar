// Unsicherheit aus mehreren Modellen (ohne Browser). Aufruf: node tests/spread.test.mjs
import { MEDIAN_FROM_DAY } from '../js/config/thresholds.js';
import { computeSpread, range, level, median, blendForecast, daySpreads, hourBand } from '../js/spread.js';
import { SPREAD_MODELS } from '../js/config/sources.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

check('Spanne ohne Ausreißer ab 5 Modellen', JSON.stringify(range([10, 12, 13, 14, 25])) === '[12,14]');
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
  check('Stunden ab Tag 3: Median', b.hourly.temp[1] === 3.3 && Math.abs(b.hourly.feels[1] - 1.4) < 1e-9);
  check('Ohne Modellvergleich: unverändert', b.daily.tmax[3] === 2 && b.hourly.temp[2] === -1 && blendForecast(d, null) === d);
  check('Original bleibt unverändert', d.daily.tmax[2] === 13 && d.hourly.temp[1] === 12.9);
  check('Band enthält den Median', JSON.stringify(daySpreads(b.daily, { daily: new Map([[T[2], { tmax: [2.9, 8.7], tmin: [0, 1], level: 'lo', rainN: 0, n: 5 }]]) })[2].tmax) === '[2.9,8.7]');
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
