// Klima: Monatswerte aus Tagesdaten, Meerestemperatur, Abweichungen, Monatssymbol (ohne Browser).
// Aufruf: node tests/climate.test.mjs
import {
  monthlyFromDaily, seaFromDaily, hasSnow, yearAnomaly, normalOnDay, forecastAnomaly, monthIcon,
  archiveUrl, marineUrl, lastYear, storedFor,
} from '../js/climate.js';
import { WET_DAY_MM, CLIMATE_SAME_KM } from '../js/config/thresholds.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const near = (a, b, eps = 1e-6) => a != null && Math.abs(a - b) < eps;

/** Tagesdaten für die Jahre y0..y1; fn(iso, monat 0–11, tag im monat) liefert die Werte eines Tages */
function days(y0, y1, fn) {
  const d = { time: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_sum: [], snowfall_sum: [], sunshine_duration: [] };
  for (let t = Date.UTC(y0, 0, 1); t < Date.UTC(y1 + 1, 0, 1); t += 864e5) {
    const x = new Date(t), iso = x.toISOString().slice(0, 10);
    const v = fn(iso, x.getUTCMonth(), x.getUTCDate());
    d.time.push(iso);
    d.temperature_2m_max.push(v.hi); d.temperature_2m_min.push(v.lo);
    d.precipitation_sum.push(v.p ?? 0); d.snowfall_sum.push(v.s ?? 0); d.sunshine_duration.push(v.sun ?? 0);
  }
  return d;
}

// ---------- Monatswerte ----------
// Januar: Tage 1–10 Schnee (7 mm, 7 cm), 11–15 Regen (5 mm), 16 nur 0,5 mm (kein Niederschlagstag), Rest trocken
const jan = (dd) => (dd <= 10 ? { p: 7, s: 7 } : dd <= 15 ? { p: 5 } : dd === 16 ? { p: 0.5 } : {});
const d1 = days(2001, 2002, (iso, m, dd) => ({ hi: m === 0 ? 2 : 20, lo: m === 0 ? -4 : 10, sun: 6 * 3600, ...(m === 0 ? jan(dd) : {}) }));
const n1 = monthlyFromDaily(d1);
check('Zwölf Monate', n1.length === 12);
check('Temperatur: Mittel der Höchst- und Tiefstwerte', near(n1[0].tmax, 2) && near(n1[0].tmin, -4) && near(n1[6].tmax, 20));
check('Schneetage und Regentage getrennt', near(n1[0].snowDays, 10) && near(n1[0].rainDays, 5), `${n1[0].snowDays} / ${n1[0].rainDays}`);
check(`Unter ${WET_DAY_MM} mm kein Niederschlagstag`, near(n1[0].snowDays + n1[0].rainDays, 15));
check('Niederschlag im Monat (mm)', near(n1[0].precip, 10 * 7 + 5 * 5 + 0.5));
check('Menge je Regentag und Schnee je Schneetag', near(n1[0].rainMm, 5) && near(n1[0].snowCm, 7));
check('Sonnenstunden je Tag', near(n1[3].sun, 6));
check('Trockener Monat: keine Menge je Regentag', n1[6].rainDays === 0 && n1[6].rainMm === null);

// Mischtag: weniger als die Hälfte als Schnee -> Regentag; mindestens die Hälfte -> Schneetag
const mix = days(2001, 2001, (iso, m, dd) => ({ hi: 1, lo: -1, ...(m === 1 && dd === 1 ? { p: 10, s: 3 } : m === 1 && dd === 2 ? { p: 10, s: 3.5 } : {}) }));
const nm = monthlyFromDaily(mix);
check('Mischtag: Hälfte Schnee entscheidet', near(nm[1].rainDays, 1) && near(nm[1].snowDays, 1), `${nm[1].rainDays} / ${nm[1].snowDays}`);

// Mittel über Jahre: in einem Jahr 4, im anderen 2 Regentage -> 3
const two = days(2001, 2002, (iso, m, dd) => ({ hi: 10, lo: 0, ...(m === 4 && dd <= (iso.startsWith('2001') ? 4 : 2) ? { p: 3 } : {}) }));
check('Mittel über mehrere Jahre', near(monthlyFromDaily(two)[4].rainDays, 3));

// Unvollständiger letzter Monat zählt bei den Summen nicht
const part = days(2001, 2001, (iso, m) => ({ hi: 10, lo: 0, p: 2 }));
const cut = { ...part };
for (const k of Object.keys(cut)) cut[k] = part[k].slice(0, part.time.indexOf('2001-12-10'));
const np = monthlyFromDaily(cut);
check('Angebrochener Monat: keine Summen', np[11].precip === null && np[11].rainDays === null && near(np[10].rainDays, 30));

// ---------- Schnee zeigen? ----------
check('Schnee ab fünf Schneetagen im Jahr', hasSnow(n1) && !hasSnow(monthlyFromDaily(days(2001, 2001, () => ({ hi: 20, lo: 10, p: 5 })))));

// ---------- Meer ----------
const seaDaily = { time: ['2023-01-01', '2023-01-02', '2023-07-01', '2024-07-01'], sea_surface_temperature_mean: [null, 14, 25, 27] };
const sea = seaFromDaily(seaDaily);
check('Meerestemperatur je Monat, fehlende Tage übersprungen', near(sea[0], 14) && near(sea[6], 26) && sea[3] === null);
check('Kein Meer: null', seaFromDaily({ time: ['2023-01-01'], sea_surface_temperature_mean: [null] }) === null);

// ---------- Abweichungen ----------
const flat = (t) => Array.from({ length: 12 }, () => ({ tmax: t + 4, tmin: t - 4 }));
check('Jahr wärmer als das Mittel', near(yearAnomaly(flat(11.3), flat(10)), 1.3));
const normal = Array.from({ length: 12 }, (_, m) => ({ tmax: m * 2, tmin: m * 2 - 8 }));
check('Üblicher Wert zur Monatsmitte', near(normalOnDay(normal, 45).tmax, 2));
check('Üblicher Wert zwischen zwei Monatsmitten', near(normalOnDay(normal, (45 + 74.5) / 2).tmax, 3));
check('Jahreswechsel: Dezember → Januar', near(normalOnDay(normal, 0).tmax, 11, 0.01));
const t0 = Date.UTC(2026, 6, 10, 0) / 1000; // 10. Juli (Monatsmitte Juli ~ Tag 196,5)
const fcDaily = { time: Array.from({ length: 7 }, (_, i) => t0 + i * 86400), tmax: Array(7).fill(17), tmin: Array(7).fill(9) };
const julyNormal = Array.from({ length: 12 }, () => ({ tmax: 15, tmin: 7 }));
check('Nächste 7 Tage: 2° wärmer als üblich', near(forecastAnomaly(fcDaily, julyNormal, 'Europe/Berlin'), 2));
check('Ohne Vorhersage keine Aussage', forecastAnomaly(null, julyNormal, 'UTC') === null);

// ---------- Monatssymbol ----------
check('Viel Schnee: Schneesymbol', monthIcon({ snowDays: 9, rainDays: 2, sun: 2 }, 60, 0) === 'snow');
check('Sonnig: klar', monthIcon({ snowDays: 0, rainDays: 2, sun: 13 }, 39.5, 6) === 'clear-day');
check('Trüb: bewölkt', monthIcon({ snowDays: 0, rainDays: 8, sun: 1.5 }, 52.5, 11) === 'cloudy');

// ---------- Abfragen ----------
const a = new URL(archiveUrl(52.52, 13.41, '1991-01-01', '2020-12-31'));
check('Archiv: Zeitraum und Tageswerte', a.host === 'archive-api.open-meteo.com' && a.searchParams.get('start_date') === '1991-01-01'
  && ['temperature_2m_max', 'precipitation_sum', 'snowfall_sum', 'sunshine_duration'].every((v) => a.searchParams.get('daily').includes(v)));
const mu = new URL(marineUrl(39.57, 2.65, '2023-01-01', '2025-12-31'));
check('Meer: nächste Meereszelle', mu.host === 'marine-api.open-meteo.com' && mu.searchParams.get('cell_selection') === 'sea'
  && mu.searchParams.get('daily') === 'sea_surface_temperature_mean');
check('Letztes volles Jahr', lastYear(new Date(2026, 11, 10)) === 2025 && lastYear(new Date(2027, 0, 1)) === 2026);

// ---------- Nahe Orte teilen sich gespeicherte Klimadaten ----------
{
  const e = (tag) => ({ v: 1, normal: [tag], year: null, yearNo: 2025, sea: null });
  const all = { '50.110,8.682': e('Frankfurt'), '50.000,8.270': e('Mainz'), '48.137,11.575': e('München'), '50.200,8.700': { v: 0, normal: ['alt'] } };
  const own = storedFor({ lat: 50.1101, lon: 8.6821 }, all);
  check('Eigener Schlüssel zuerst', own.key === '50.110,8.682' && own.entry.normal[0] === 'Frankfurt');
  const off = storedFor({ lat: 50.14, lon: 8.75 }, all); // ~6 km von Frankfurt, ~37 km von Mainz
  check(`Naher Ort (≤ ${CLIMATE_SAME_KM} km) wird mitbenutzt, unter seinem Schlüssel`, off.key === '50.110,8.682' && off.entry.normal[0] === 'Frankfurt');
  const far = storedFor({ lat: 50.25, lon: 8.95 }, all); // ~24 km
  check(`Weiter als ${CLIMATE_SAME_KM} km: nichts gespeichert, eigener Schlüssel`, far.entry === null && far.key === '50.250,8.950');
  const old = storedFor({ lat: 50.2, lon: 8.7 }, { '50.200,8.700': { v: 0, normal: ['alt'] } });
  check('Einträge alter Version zählen nicht', old.entry === null);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Klima bestanden');
process.exit(fail ? 1 : 0);
