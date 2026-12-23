// Heute und morgen: Feinmodelle und Ensemble (ohne Browser). Aufruf: node tests/hires.test.mjs
import { hiresModels, hiresUrl, reduceHires, validHires, stormLevel, mixShare } from '../js/hires.js';
import { withRain } from '../js/rain.js';
import { reduceEnsemble } from '../js/ensemble.js';
import { HIRES } from '../js/config/thresholds.js';
import { settle, closeSky } from '../js/settle.js';
import { isThunder } from '../js/weathercodes.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// Gebiete: nur Modelle, die den Ort abdecken
{
  const berlin = hiresModels(52.52, 13.41), ny = hiresModels(40.71, -74.01), sydney = hiresModels(-33.87, 151.21);
  check('Feinmodelle: Berlin mit ICON-D2, ohne USA-Modell', berlin.includes('dwd_icon_d2') && !berlin.includes('ncep_hrrr_conus'), berlin.join(','));
  check('Feinmodelle: New York mit HRRR, Sydney ohne', ny.includes('ncep_hrrr_conus') && !ny.includes('dwd_icon_d2') && sydney.length === 0, ny.join(','));
  const u = new URL(hiresUrl(52.52, 13.41, berlin));
  check('Feinmodelle: Abfrage mit Modellen, Niederschlag, CAPE, Blitz, zwei Tagen', u.searchParams.get('models') === berlin.join(',')
    && u.searchParams.get('hourly') === 'precipitation,cape,lightning_potential' && u.searchParams.get('forecast_days') === String(HIRES.days));
}

// Verdichten: Niederschlag ab Stundenbeginn, CAPE Median, Blitz höchster Wert
{
  const raw = { hourly: { time: [0, 3600, 7200],
    precipitation_dwd_icon_d2: [0, 0.5, 0], precipitation_meteofrance_arome_france_hd: [0, 0, 0.2],
    cape_dwd_icon_d2: [100, 800, 50], cape_meteofrance_arome_france_hd: [200, 1200, 0],
    lightning_potential_dwd_icon_d2: [0, 6, 0] } };
  const r = reduceHires(raw, ['dwd_icon_d2', 'meteofrance_arome_france_hd', 'knmi_harmonie_arome_europe']);
  check('Feinmodelle verdichtet: Anteil nass und mittlere Menge je Stunde (ab Stundenbeginn)', JSON.stringify(r.n) === '[2,2,2]' && JSON.stringify(r.p.slice(0, 2)) === '[0.5,0.5]' && JSON.stringify(r.mean.slice(0, 2)) === '[0.25,0.1]', JSON.stringify(r));
  check('Feinmodelle verdichtet: CAPE Median, Blitz höchster Wert der Stunde', JSON.stringify(r.cape) === '[1000,1000,25]' && JSON.stringify(r.lpi) === '[6,6,0]');
  check('Feinmodelle verdichtet: gültig; Modell ohne Werte zählt nicht', validHires(r) && !validHires({ time: [0], n: [] }));
  const one = reduceHires({ hourly: { time: [0, 3600], precipitation: [0, 1] } }, ['dwd_icon_d2']);
  check('Feinmodelle: ein Modell (Werte ohne Modellnamen)', one && one.n[0] === 1 && one.p[0] === 1);
  check('Feinmodelle: ohne Werte null', reduceHires({ hourly: { time: [0] } }, ['dwd_icon_d2']) === null && reduceHires(null, []) === null);
}

check('Gewitterstufe nach CAPE und Blitzpotenzial', stormLevel(null, null) === 0 && stormLevel(HIRES.cape[0], null) === 1
  && stormLevel(null, HIRES.lpi[1]) === 2 && stormLevel(HIRES.cape[1] - 1, HIRES.lpi[0] - 0.5) === 1);
check('Regenrisiko gemischt; Feinmodelle erst ab minModels', mixShare(0.2, 0.6, HIRES.minModels) === (1 - HIRES.weight) * 0.2 + HIRES.weight * 0.6
  && mixShare(0.2, 0.6, HIRES.minModels - 1) === 0.2 && mixShare(null, 0.6, HIRES.minModels) === 0.6 && mixShare(null, null, 0) === null && mixShare(0.3, null, 0) === 0.3);

// Ensemble: Anteil der Läufe mit Niederschlag je Stunde
{
  const time = Array.from({ length: 26 }, (_, k) => k * 3600), id = 'ecmwf_ifs025_ensemble';
  const raw = { timezone: 'UTC', hourly: { time, [`temperature_2m_${id}`]: time.map(() => 5), [`temperature_2m_member01_${id}`]: time.map(() => 6),
    [`precipitation_${id}`]: time.map(() => 0.5), [`precipitation_member01_${id}`]: time.map(() => 0) } };
  const e = reduceEnsemble(raw);
  check('Ensemble: Regenrisiko je Stunde (Anteil der Läufe ab hourMm)', e?.hours.p[0] === 0.5 && e.hours.p.length === time.length, JSON.stringify(e?.hours.p.slice(0, 3)));
}

// Anwenden auf heute und morgen
{
  const day = 86400, T = [0, 1, 2].map((k) => k * day), time = Array.from({ length: 72 }, (_, k) => k * 3600);
  const d = {
    tz: 'UTC',
    daily: { time: T, code: T.map(() => 3), popMax: T.map(() => 5), precip: T.map(() => 0), snow: T.map(() => 0) },
    hourly: { time, code: time.map(() => 3), pop: time.map(() => 5), precip: time.map((_, k) => (k === 30 ? 2 : 0)), snow: time.map(() => 0),
      cloud: time.map(() => 100), isDay: time.map((_, k) => +((k % 24) >= 8 && (k % 24) < 17)), temp: time.map(() => 20) },
  };
  d.hourly.code[30] = 63;
  const orig = JSON.stringify(d);
  const flat = (v) => time.map(() => v), near = { to: 2 };
  const ens = { hours: { time, p: flat(0.2), mean: flat(0.1), heavy: flat(0) }, days: [] };
  const hires = { time, n: flat(3), days: [], p: time.map((_, k) => (k === 30 ? 1 : 0)), mean: time.map((_, k) => (k === 30 ? 3 : 0)), heavy: flat(0), cape: time.map((_, k) => (k === 30 ? HIRES.cape[1] : 0)), lpi: time.map(() => null) };
  const parts = withRain(d, ens, hires, near), w = closeSky(settle(parts, d, near), near);
  check('Feinmodelle liefern nur Zutaten (Risiko, Gewitterstufe), kein Symbol', parts.hourly.storm[30] === 2 && parts.hourly.storm[5] === 0
    && parts.hourly.code === d.hourly.code && parts.daily.code === d.daily.code);
  check('Menge gemischt wie das Risiko', w.hourly.precip[30] === Math.round(((1 - HIRES.weight) * 0.1 + HIRES.weight * 3) * 10) / 10 && w.hourly.precip[5] === 0, `${w.hourly.precip[30]} mm`);
  check('Regenrisiko heute: Ensemble und Feinmodelle gemischt', w.hourly.pop[5] === Math.round(((1 - HIRES.weight) * 0.2) * 100), String(w.hourly.pop[5]));
  check('Morgen 6 Uhr: nass und labil -> Gewitter, Tagessymbol und Tagesrisiko folgen', isThunder(w.hourly.code[30]) && isThunder(w.daily.code[1])
    && w.daily.popMax[1] === Math.round(((1 - HIRES.weight) * 0.2 + HIRES.weight) * 100), `${w.hourly.code[30]} ${w.daily.code[1]} ${w.daily.popMax[1]}`);
  check('Labil, aber trocken: kein Gewitter', !isThunder(settle(withRain(d, null, { ...hires, p: flat(0), cape: flat(HIRES.cape[1]) }, near), d, near).hourly.code[5]));
  check('Übermorgen bleibt, Original unverändert', w.hourly.pop[50] === 5 && w.daily.popMax[2] === 5 && w.daily.code[2] === 3 && JSON.stringify(d) === orig);
  check('Nur Ensemble (ohne Feinmodelle): dessen Anteil', withRain(d, ens, null).hourly.pop[5] === 20);
  check('Ohne Ensemble: Feinmodelle mit dem Regenrisiko der Vorhersage gemischt', withRain(d, null, hires).hourly.pop[30] === Math.round(((1 - HIRES.weight) * 0.05 + HIRES.weight) * 100)
    && withRain(d, null, hires).hourly.pop[5] === Math.round((1 - HIRES.weight) * 5));
}

if (fail) { console.log(`\n${fail} Prüfung(en) fehlgeschlagen`); process.exit(1); }
console.log('\nAlle Prüfungen bestanden');
