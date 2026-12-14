// Test der berechneten Warnungen mit simulierten Daten.  Aufruf: node tests/warnings.test.mjs
import { createRequire } from 'node:module';
import { normalizeForecast } from '../js/api.js';
import { computeWarnings, mergeWarnings, eventTitle, fetchDwdWarnings } from '../js/warnings.js';

const require = createRequire(import.meta.url);
const mock = require('./mock.cjs');

let fail = 0;
const check = (name, cond, info = '') => {
  console.log(`${cond ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`);
  if (!cond) fail++;
};
const run = (scenario, lat = 52.52, lon = 13.41) => computeWarnings(normalizeForecast(mock.forecast(lat, lon, scenario)));
const kinds = (ws) => ws.map((w) => `${w.kind}:${w.level}:${w.title}`).join(', ');

// Berechnet aus den Stundenwerten des Modells (so steht es in der Info): „Jetzt“ und Radar zählen nicht
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const before = kinds(computeWarnings(d));
  const now = { ...d, current: { ...d.current, gust: 150, wind: 90, temp: -20, code: 95 } };
  check('Berechnet: nur Stundenwerte des Modells („Jetzt“ ändert nichts)', kinds(computeWarnings(now)) === before, kinds(computeWarnings(now)));
}

// Normalwetter (Mitteleuropa, ~5–15 °C, mäßiger Wind): keine markanten Hinweise
{
  // je nach Tageszeit streift der Mock die 0 °C – für "normal" deutlich darüber legen
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  for (const k of ['temp', 'feels', 'dew']) d.hourly[k] = d.hourly[k].map((v) => (v == null ? v : v + 8));
  const ws = computeWarnings(d);
  check('Normal: keine Warnung ab Stufe 2', !ws.some((w) => w.level >= 2), kinds(ws));
}

// Sturm: Böen 95 km/h für 6 Stunden ab +3 h (zeitunabhängig gesetzt)
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  for (let k = 3; k < 9; k++) d.hourly.gust[d.hourIndex + k] = 95;
  const ws = computeWarnings(d);
  const g = ws.find((w) => w.kind === 'gust');
  check('Sturm erkannt', g && g.level === 2 && g.title === 'Sturmböen', kinds(ws));
  check('Sturm: Spitzenwert 95 km/h', g?.peak?.value === 95);
  check('Sturm: ein zusammenhängender Zeitraum', ws.filter((w) => w.kind === 'gust' && w.level === 2).length === 1);
}

// Grenzen nach DWD: orkanartige Böen ab 103 km/h, starker Schneefall ab 15 cm in 12 h
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const gustAt = (v) => { const x = structuredClone(d); for (let k = 3; k < 6; k++) x.hourly.gust[x.hourIndex + k] = v; return Math.max(0, ...computeWarnings(x).filter((w) => w.kind === 'gust').map((w) => w.level)); };
  check('Böen 102 km/h → Stufe 2, 103 km/h → Stufe 3', gustAt(102) === 2 && gustAt(103) === 3, `${gustAt(102)} / ${gustAt(103)}`);
  const snowAt = (cm) => { const x = structuredClone(d); for (let k = 3; k < 15; k++) { x.hourly.snow[x.hourIndex + k] = cm / 12; x.hourly.temp[x.hourIndex + k] = -2; } return Math.max(0, ...computeWarnings(x).filter((w) => w.kind === 'snow').map((w) => w.level)); };
  check('Schnee 14 cm / 12 h → Stufe 2, 15 cm → Stufe 3', snowAt(14) === 2 && snowAt(15.1) === 3, `${snowAt(14)} / ${snowAt(15.1)}`);
}

// Frost + Glätte: -10 bis -2 °C, zeitweise leichter Regen
{
  const ws = run('frost');
  check('Frost erkannt', ws.some((w) => w.kind === 'frost'), kinds(ws));
  check('Glätte erkannt', ws.some((w) => w.kind === 'ice' && w.level >= 2), kinds(ws));
}

// Hitze: erst ab gefühlt 35 °C
{
  const d = normalizeForecast(mock.forecast(40, 15, 'normal'));
  const at = (v) => { const x = structuredClone(d); for (let k = 2; k < 6; k++) x.hourly.feels[x.hourIndex + k] = v; return computeWarnings(x).filter((w) => w.kind === 'heat'); };
  check('Hitze: gefühlt 34 °C → keine Warnung', at(34).length === 0);
  check('Hitze: gefühlt 36 °C → Starke Hitze', at(36)[0]?.title === 'Starke Hitze' && at(36)[0].level === 2);
  check('Hitze: gefühlt 39 °C → Extreme Hitze', at(39)[0]?.level === 3);
}

// Keine berechneten Hinweise der Stufe 1
{
  const all = ['normal', 'storm', 'frost', 'heat', 'snow', 'thunder'].flatMap((sc) => run(sc));
  check('Berechnet: nie Stufe 1', all.every((w) => w.level >= 2), kinds(all.filter((w) => w.level < 2)));
}

// Schnee
{
  const ws = run('snow');
  check('Schneefall erkannt', ws.some((w) => w.kind === 'snow'), kinds(ws));
}

// Gewitter (Code 95, CAPE 1800) + Starkregen 6 mm/h
{
  const ws = run('thunder');
  check('Gewitter erkannt', ws.some((w) => w.kind === 'thunder' && w.level >= 2), kinds(ws));
}

// Gewitter-Regel synthetisch: nur mit Böen/Starkregen/Hagel (DWD-Stufe 1 entfällt)
{
  const thunderAt = (code, gust, precip) => {
    const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
    const i = d.hourIndex + 6;
    for (let k = d.hourIndex; k < d.hourly.time.length; k++) if ([95, 96, 99].includes(d.hourly.code[k])) d.hourly.code[k] = 3;
    d.hourly.code[i] = code; d.hourly.gust[i] = gust; d.hourly.precip[i] = precip;
    return computeWarnings(d).filter((w) => w.kind === 'thunder');
  };
  check('Gewitter ohne Begleiterscheinung: keine Warnung', thunderAt(95, 30, 0.1).length === 0);
  const strong = thunderAt(95, 70, 2);
  check('Gewitter mit Böen 70 km/h: markant', strong.length === 1 && strong[0].level === 2 && strong[0].title === 'Starkes Gewitter', JSON.stringify(strong));
  check('Gewitter mit 12 mm/h: markant', thunderAt(95, 30, 12)[0]?.level === 2);
  check('Gewitter mit Böen 105 km/h: schwer', thunderAt(95, 105, 3)[0]?.title === 'Schweres Gewitter');
  check('Gewitter mit Hagel (96): markant', thunderAt(96, 30, 1)[0]?.title === 'Gewitter mit Hagel' && thunderAt(96, 30, 1)[0]?.level === 2);
  check('Schweres Gewitter mit Hagel (99): schwer', thunderAt(99, 30, 1)[0]?.level === 3);
}

// Glätte-Regel synthetisch
{
  const iceAt = (temp, precip, snow) => {
    const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
    for (let k = 0; k < d.hourly.time.length; k++) { d.hourly.temp[k] = 8; d.hourly.precip[k] = 0; d.hourly.snow[k] = 0; }
    const i = d.hourIndex + 4;
    d.hourly.temp[i] = temp; d.hourly.precip[i] = precip; d.hourly.snow[i] = snow;
    return computeWarnings(d).filter((w) => w.kind === 'ice');
  };
  check('Regen bei +1 °C: keine Glätte', iceAt(1, 1, 0).length === 0);
  check('Regen bei −1 °C: Glätte (überfrierende Nässe)', iceAt(-1, 1, 0)[0]?.peak?.cause === 'Durch überfrierende Nässe');
  check('Schnee bei +0,5 °C: Glätte (Schnee)', iceAt(0.5, 1, 0.7)[0]?.peak?.cause === 'Durch Schnee');
  check('Nur 0,1 mm: keine Glätte', iceAt(-1, 0.1, 0).length === 0);
}

// Starkregen direkt synthetisch: 20 mm in einer Stunde
{
  const raw = mock.forecast(52.52, 13.41, 'normal');
  const d = normalizeForecast(raw);
  d.hourly.precip[d.hourIndex + 5] = 20;
  const ws = computeWarnings(d);
  const r = ws.find((w) => w.kind === 'rain');
  check('Starkregen erkannt (20 mm/h)', r && r.level === 2, kinds(ws));
}

// Gefrierender Regen => Glatteis (Stufe 3)
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  d.hourly.code[d.hourIndex + 2] = 66;
  const ws = computeWarnings(d);
  check('Glatteis bei Code 66', ws.some((w) => w.kind === 'ice' && w.level === 3 && w.title === 'Glatteis'), kinds(ws));
}

// Nur die nächsten 48 h werden betrachtet
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  d.hourly.gust[d.hourIndex + 60] = 140;
  check('Ereignis nach 48 h ignoriert', !computeWarnings(d).some((w) => w.kind === 'gust' && w.level === 3));
}

// Titel amtlicher Warnungen lesbar machen
check('DWD-Ereignisname lesbar', eventTitle('SCHWERES GEWITTER mit ORKANBÖEN') === 'Schweres Gewitter mit Orkanböen' && eventTitle('GLÄTTE') === 'Glätte');

// Leere/fehlende Daten
check('Leere Daten: keine Ausnahme', computeWarnings({ hourly: { time: [] } }).length === 0);

// Zusammenführen: amtliche Glätte-Warnung ersetzt berechnete Glätte
{
  const calc = run('frost');
  const merged = mergeWarnings([{ source: 'dwd', kind: 'slipperiness', level: 2, title: 'Amtliche WARNUNG vor GLÄTTE' }], calc);
  check('Amtlich zuerst', merged[0].source === 'dwd');
  check('Berechnete Glätte entfällt bei amtlicher', !merged.some((w) => w.source === 'calc' && w.kind === 'ice'));
  check('Andere berechnete Hinweise bleiben', merged.some((w) => w.source === 'calc' && w.kind === 'frost'));
}

// Amtlich: Stufe "gering" (Minor) entfällt, doppelte Meldungen zusammengefasst
{
  globalThis.fetch = async () => new Response(JSON.stringify(mock.dwd(true)), { status: 200, headers: { 'content-type': 'application/json' } });
  const list = await fetchDwdWarnings(52.52, 13.41, { force: true });
  check('DWD: nur ab Stufe markant (Frost/Nebel "gering" entfallen)', list.length === 1 && list[0].title === 'Glätte' && list[0].level === 2, list.map((w) => w.title + ':' + w.level).join(', '));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Warn-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
