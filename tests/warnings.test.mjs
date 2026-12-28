// Test der berechneten Warnungen mit simulierten Daten.  Aufruf: node tests/warnings.test.mjs
import { createRequire } from 'node:module';
import { normalizeForecast } from '../js/api.js';
import { computeWarnings, mergeWarnings, eventTitle, fetchDwdWarnings, warnedAt, warnedGust, windWarning, daySpan, warningsIn } from '../js/warnings.js';
import { warningBanner, dayWarnings } from '../js/ui-warnings.js';
import { tilesOf } from '../js/ui-tiles.js';
import { dayText } from '../js/day-text.js';
import { viewData } from '../js/view-data.js';
import { SNOW_CM_PER_MM } from '../js/config/thresholds.js';

const require = createRequire(import.meta.url);
const mock = require('./mock.cjs');

let fail = 0;
const check = (name, cond, info = '') => {
  console.log(`${cond ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`);
  if (!cond) fail++;
};
const run = (scenario, lat = 52.52, lon = 13.41) => computeWarnings(normalizeForecast(mock.forecast(lat, lon, scenario)));
const kinds = (ws) => ws.map((w) => `${w.kind}:${w.level}:${w.title}`).join(', ');

// Berechnet aus den Stundenwerten („Jetzt“ zählt nicht); Radar und Median kommen über js/view-data.js hinein
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const before = kinds(computeWarnings(d));
  const now = { ...d, current: { ...d.current, gust: 150, wind: 90, temp: -20, code: 95 } };
  check('Berechnet: nur Stundenwerte („Jetzt“ ändert nichts)', kinds(computeWarnings(now)) === before, kinds(computeWarnings(now)));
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
  check('Sturm erkannt', g && g.level === 2 && g.title === 'Schwere Sturmböen', kinds(ws));
  check('Sturm: Spitzenwert 95 km/h', g?.peak?.value === 95);
  check('Sturm: ein zusammenhängender Zeitraum', ws.filter((w) => w.kind === 'gust' && w.level === 2).length === 1);
}

// Grenzen nach DWD: Sturmböen ab 65, schwere ab 90, orkanartige ab 105 km/h, starker Schneefall ab 15 cm in 12 h
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const gusts = (list) => { const x = structuredClone(d); list.forEach((v, k) => { x.hourly.gust[x.hourIndex + 3 + k] = v; }); return kinds(computeWarnings(x).filter((w) => w.kind === 'gust')); };
  const gustAt = (v) => gusts([v, v, v]);
  const want = [[64, ''], [65, 'gust:2:Sturmböen'], [89, 'gust:2:Sturmböen'], [90, 'gust:2:Schwere Sturmböen'], [104, 'gust:2:Schwere Sturmböen'], [105, 'gust:3:Orkanartige Böen']];
  check('Böen: Sturmböen ab 65, schwere ab 90, orkanartige ab 105 km/h', want.every(([v, t]) => gustAt(v) === t), want.map(([v]) => `${v} ${gustAt(v)}`).join(' | '));
  check('Böen nehmen zu und wieder ab: ein Hinweis mit dem stärksten Titel', gusts([70, 95, 70]) === 'gust:2:Schwere Sturmböen' && gusts([70, 95, 110, 95]) === 'gust:3:Orkanartige Böen', gusts([70, 95, 70]));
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

// Summen-Hinweise decken genau die Stunden ab, in denen es fällt (nicht erst ab erreichter Summe, nicht kürzer)
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const h = d.hourly, a = d.hourIndex + 4;
  for (const k of ['precip', 'snow']) h[k] = h[k].map(() => 0);
  h.code = h.code.map(() => 3);
  for (let k = a; k < a + 6; k++) { h.precip[k] = 4; h.code[k] = 63; } // 6 × 4 mm = 24 mm in 6 h
  const rain = computeWarnings(d).filter((w) => w.kind === 'rain');
  check('Starkregen (24 mm in 6 h): genau die 6 Regenstunden', rain.length === 1 && rain[0].start === h.time[a] && rain[0].end === h.time[a + 5] + 3600
    && rain[0].peak.sum === 24, JSON.stringify(rain.map((w) => [(w.start - h.time[a]) / 3600, (w.end - h.time[a]) / 3600, w.peak])));
  for (let k = a; k < a + 6; k++) { h.precip[k] = 2; h.snow[k] = 2; h.code[k] = 73; } // 6 × 2 cm = 12 cm in 6 h
  const snow = computeWarnings(d).filter((w) => w.kind === 'snow');
  check('Schneefall (12 cm in 6 h): genau die 6 Schneestunden', snow.length === 1 && snow[0].start === h.time[a] && snow[0].end === h.time[a + 5] + 3600
    && snow[0].peak.value === 12, JSON.stringify(snow.map((w) => [(w.start - h.time[a]) / 3600, (w.end - h.time[a]) / 3600, w.peak])));
  for (let k = a; k < a + 6; k++) { h.precip[k] = 4; h.snow[k] = 4 * SNOW_CM_PER_MM; } // 24 mm Wasser, aber alles Schnee
  const kinds6 = computeWarnings(d).map((w) => w.kind);
  check('24 mm als Schnee: Schneefall, kein Starkregen', kinds6.includes('snow') && !kinds6.includes('rain'), kinds6.join());
  for (let k = a; k < a + 6; k++) { h.precip[k] = 0; h.snow[k] = 0; h.code[k] = 3; }
  h.precip[a] = 12; h.precip[a + 2] = 12; h.code[a] = 63; h.code[a + 2] = 63; // zwei Güsse, eine trockene Stunde dazwischen
  const two = computeWarnings(d).filter((w) => w.kind === 'rain');
  check('Zwei Güsse mit kurzer Pause: ein Hinweis von Beginn des ersten bis Ende des zweiten', two.length === 1
    && two[0].start === h.time[a] && two[0].end === h.time[a + 2] + 3600, JSON.stringify(two.map((w) => [(w.start - h.time[a]) / 3600, (w.end - h.time[a]) / 3600])));
}

// Gefrierender Regen => Glatteis (Stufe 3)
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const ice = (code, mm) => { d.hourly.code[d.hourIndex + 2] = code; d.hourly.precip[d.hourIndex + 2] = mm; return computeWarnings(d).filter((w) => w.kind === 'ice').map((w) => `${w.title} ${w.level}`).join(); };
  const got = [ice(66, 0.2), ice(67, 3), ice(66, 0.1), ice(56, 1), ice(57, 0.2)];
  check('Gefrierender Regen ab 0,2 mm: Glatteis (Stufe 3); Niesel und kleinere Mengen: Glätte (Stufe 2)', got.join(' | ') === 'Glatteis 3 | Glatteis 3 | Glätte 2 | Glätte 2 | Glätte 2', got.join(' | '));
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
  // Zeitraum zählt: amtlich Frost heute Nacht, berechnet Frost heute Nacht und morgen Nacht
  const H = 3600, frost = (start) => ({ source: 'calc', kind: 'frost', level: 2, title: 'Frost', start, end: start + 8 * H });
  const night1 = frost(20 * H), night2 = frost(44 * H);
  const dwd = { source: 'dwd', kind: 'frost', level: 2, title: 'Frost', start: 18 * H, end: 32 * H };
  const m2 = mergeWarnings([dwd], [night1, night2]);
  check('Amtliche Warnung ersetzt nur den berechneten Hinweis, den sie zeitlich überschneidet', !m2.includes(night1) && m2.includes(night2));
  const hail = { source: 'dwd', kind: 'thunderstorm;hail', level: 3, title: 'Unwetter', start: 18 * H, end: 32 * H };
  const storm = { source: 'calc', kind: 'thunder', level: 2, title: 'Starkes Gewitter', start: 20 * H, end: 22 * H };
  check('Mehrere DWD-Gruppen („thunderstorm;hail“) werden erkannt', !mergeWarnings([hail], [storm]).includes(storm)
    && !mergeWarnings([{ ...hail, kind: 'hail' }], [storm]).includes(storm));
}

// Amtlich: Stufe "gering" (Minor) entfällt, doppelte Meldungen zusammengefasst
{
  globalThis.fetch = async () => new Response(JSON.stringify(mock.dwd(true)), { status: 200, headers: { 'content-type': 'application/json' } });
  const list = await fetchDwdWarnings(52.52, 13.41, { force: true });
  check('DWD: nur ab Stufe markant (Frost/Nebel "gering" entfallen)', list.length === 1 && list[0].title === 'Glätte' && list[0].level === 2, list.map((w) => w.title + ':' + w.level).join(', '));
}

// Höhe und Stärke: Was am Ort gilt, kommt zuerst; eine Warnung nur für die Höhe verdeckt im Tal nichts
{
  const answer = (body) => { globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const names = (l) => l.map((w) => `${w.title}${w.above ? ` ab ${w.from}` : ''}`).join(' | ');
  answer(mock.dwd('wind'));
  const both = await fetchDwdWarnings(47.49, 11.1, { force: true }), valley = mergeWarnings(both, [], 700), top = mergeWarnings(both, [], 1600);
  check('DWD: Untergrenze in Fuß wird zu Metern, Böen zu km/h', both.map((w) => `${w.from}:${w.gust}`).sort().join() === '0:60,70,1500:,100', both.map((w) => `${w.from}:${w.gust}`).join(' | '));
  check('Tal (700 m): Talwarnung vor der stärkeren ab 1500 m', names(valley) === 'Sturmböen | Schwere Sturmböen ab 1500', names(valley));
  check('Berg (1600 m): beide gelten, die stärkere zuerst', names(top) === 'Schwere Sturmböen | Sturmböen', names(top));
  check('Höhe des Orts unbekannt: keine Warnung wird zurückgestellt', !mergeWarnings(both, []).some((w) => w.above));
  check('Stärkste Böe, vor der gewarnt wird: der obere Wert; die für die Berge zählt im Tal nicht', warnedGust(valley) === 70 && warnedGust(top) === 100 && warnedGust([{ gust: [140, null] }, { gust: null }]) === 140 && warnedGust([{ gust: null }]) === null && warnedGust([]) === null);
  const wind = windWarning([{ gust: [60, 70], level: 2, start: 100, end: 200 }, { gust: [90, 100], level: 3, start: 180, end: 300 }, { gust: [120, 130], level: 4, above: true }]);
  check('Windwarnung: stärkste Böe mit ihrer Stufe, je Zeit die gültige, davor und danach keine', wind.kmh === 100 && wind.level === 3 && [99, 100, 190, 300, 301].map(wind.at).join() === ',70,100,100,' && windWarning([]) === null);
  const t = Date.now() / 1000, storm = { source: 'calc', kind: 'gust', level: 2, title: 'Sturmböen', start: t, end: t + 3600 }, high = both.filter((w) => w.from);
  check('Nur eine Bergwarnung: Der berechnete Hinweis im Tal bleibt und steht davor', names(mergeWarnings(high, [storm], 700)) === 'Sturmböen | Schwere Sturmböen ab 1500' && mergeWarnings(high, [storm], 1600).length === 1);
  check('Favorit: Dreieck für die Talwarnung', warnedAt({ lat: 47.49, lon: 11.1 }, 700));
  answer(mock.dwd('berg'));
  await fetchDwdWarnings(47.49, 11.1, { force: true });
  check('Favorit: Bergwarnung zählt nur oberhalb ihrer Grenze', !warnedAt({ lat: 47.49, lon: 11.1 }, 700) && warnedAt({ lat: 47.49, lon: 11.1 }, 1500) && warnedAt({ lat: 47.49, lon: 11.1 }));
  check('Favorit ohne gespeicherte Warnungen: kein Dreieck', !warnedAt({ lat: 40.4, lon: -3.7 }, 600));
  // dasselbe Ereignis zur selben Zeit in zwei Höhen ist nicht doppelt
  const twice = mock.dwd('wind');
  for (const f of twice.features) f.properties.EVENT = 'STURMBÖEN';
  answer(twice);
  check('Gleiches Ereignis in zwei Höhen: beide bleiben', (await fetchDwdWarnings(47.49, 11.1, { force: true })).length === 2);
  const gust = async (v, name = 'gusts;wind direction', group = 'WIND') => {
    const b = mock.dwd('berg');
    Object.assign(b.features[0].properties, { PARAMETERNAME: name, PARAMETERVALUE: v, EC_GROUP: group });
    answer(b);
    return JSON.stringify((await fetchDwdWarnings(47.49, 11.1, { force: true }))[0].gust);
  };
  check('Böen: um, über, an anderer Stelle, unlesbar, fehlend, nicht bei Gewitter', await gust('~65 [km/h];west') === '[65,65]' && await gust('>140 [km/h];west') === '[140,null]'
    && await gust('west;65-85 [km/h]', 'wind direction;gusts') === '[65,85]' && await gust('stark') === 'null' && await gust(undefined, undefined) === 'null' && await gust('<85 [km/h]', 'gusts', 'THUNDERSTORM') === 'null');
}

// Vorschau: Warnungen je Tag
{
  const D = 86400, time = [0, 1, 2].map((k) => k * D), w = (start, end) => ({ start, end });
  const days = (x, now) => time.map((_, i) => warningsIn([x], daySpan(time, i, now)).length).join('');
  check('Warnung über Mitternacht steht an beiden Tagen', days(w(20 * 3600, D + 6 * 3600), 3600) === '110');
  check('Endet sie um Mitternacht, gehört sie nicht mehr zum nächsten Tag', days(w(20 * 3600, D), 3600) === '100');
  check('Heute zählt nur, was noch kommt', days(w(0, 6 * 3600), 7 * 3600) === '000');
  check('Ohne Beginn und Ende: jeder Tag', days(w(null, null), 3600) === '111');
}

// Windkachel in „Heute“: Rückseite mit dem Wert der Warnung, solange sie heute noch gilt
{
  const now = Math.floor(Date.now() / 1000), d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', now)), next = d.daily.time[1];
  const back = (start, end) => tilesOf(d, 0, { place: { lat: 52.52, lon: 13.41 }, warnings: [{ source: 'dwd', gust: [60, 70], level: 2, start, end }] }, now).wind(false).match(/<p class="bk-f">([^<]*)/)[1];
  check('Heute, Rückseite Wind: Wert der Warnung von heute, nicht der von morgen', back(now - 60, next + 3600) === 'Bis 70 km/h laut DWD' && /^Böen /.test(back(next + 3600, next + 7200)), `${back(now - 60, next + 3600)} | ${back(next + 3600, next + 7200)}`);
}

// … und Vorderseite: auch bei Warnung die Werte von jetzt, schmal, breit und in „Weitere Werte“; den Wert der Warnung nennt das Fazit
{
  const now = Math.floor(Date.now() / 1000), d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', now)), next = d.daily.time[1];
  Object.assign(d.current, { wind: 29, gust: 49 });
  const show = (gustMax, warnings) => {
    d.daily.gustMax[0] = gustMax;
    const t = tilesOf(d, 0, { place: { lat: 52.52, lon: 13.41 }, warnings }, now), small = t.wind(false), big = t.wind(true), foot = (html) => html.match(/<p class="tile-foot">([^<]*)/)[1];
    return [small.match(/<b>([^<]*)<\/b><span>[^<]*<br>Böen/)[1], foot(small), [...big.matchAll(/<span class="tile-big">([^<]*)/g)][1][1], foot(big), t.short.wind].join(' | ');
  };
  const w = (o = {}) => [{ source: 'dwd', gust: [60, 70], level: 2, start: now - 60, end: next, ...o }], calm = '49 | Frische Brise | 49 | Frische Brise | 29 km/h, Böen 49';
  const is = (name, got, want) => check(`Heute, Windkachel: ${name}`, got === want, got);
  is('ohne Warnung die Böen von jetzt', show(52, []), calm);
  is('mit Warnung auch', show(52, w()), calm);
  d.hourly.gust = d.hourly.gust.map(() => 52);
  const shown = viewData(d, null, null, null, now).today.data, gusts = (warnings) => dayText(shown, now, warnings).filter((x) => /^Böen/.test(x)).join(' ').replaceAll('\u00a0', ' ');
  const says = (name, warnings, want) => check(`Fazit: ${name}`, gusts(warnings) === want, gusts(warnings));
  says('ohne Warnung die Böen der Vorhersage', [], 'Böen um 50 km/h.');
  says('Warnt der DWD vor stärkeren, gilt sein Wert', w(), 'Böen bis 70 km/h.');
  says('Ist die Vorhersage stärker, gilt sie', w({ gust: [40, 50] }), 'Böen um 50 km/h.');
  says('Die Warnung für übermorgen zählt nicht', w({ start: d.daily.time[2], end: d.daily.time[2] + 3600 }), 'Böen um 50 km/h.');
  says('Die abgelaufene zählt nicht', w({ start: now - 7200, end: now - 3600 }), 'Böen um 50 km/h.');
  says('Die für die Berge zählt nicht', w({ above: true }), 'Böen um 50 km/h.');
}

// Berechnete Hinweise reichen WARN_HOURS Stunden weit: Hält das Wetter an, ist ihr Ende offen
{
  const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const frost = (hours) => { const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal')); for (const k of ['temp', 'feels', 'dew']) d.hourly[k] = d.hourly[k].map((_, i) => (i < d.hourIndex + hours ? -12 : 5)); return { d, list: computeWarnings(d).filter((w) => w.kind === 'frost') }; };
  const on = frost(99), off = frost(30), days = ({ d, list }) => d.daily.time.slice(0, 4).map((_, i) => { const span = daySpan(d.daily.time, i); return text(dayWarnings(warningsIn(list, span), span, i === 0, d.tz)); });
  check('Frost über die 48 Stunden hinaus: „bis mindestens …“', on.list[0]?.open === true && /Jetzt bis mindestens \S+ \d\d:\d\d/.test(text(warningBanner(on.list, on.d.tz))), text(warningBanner(on.list, on.d.tz)));
  check('… endet er vorher, steht das Ende da', !off.list[0]?.open && /Jetzt – /.test(text(warningBanner(off.list, off.d.tz))), text(warningBanner(off.list, off.d.tz)));
  check('Tagesdetail: „Mindestens bis“ nur am letzten Tag', days(on).filter((x) => /Mindestens bis/.test(x)).length === (days(on)[2] ? 1 : 0) && !days(off).some((x) => /mindestens/i.test(x)), days(on).join(' | '));
}

// Amtlich ohne Beginn oder mit ungültigem Ende: keine NaN-Zeiten; die Warnung gilt von jeher bzw. bis auf Weiteres
{
  const body = mock.dwd(true);
  const p = body.features[0].properties;
  delete p.ONSET; p.EXPIRES = 'kein Datum';
  body.features = [body.features[0]];
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  const [w] = await fetchDwdWarnings(52.52, 13.41, { force: true });
  check('DWD ohne ONSET/gültiges EXPIRES: Zeiten null statt NaN', w && w.start === null && w.end === null, w && `${w.start}/${w.end}`);
  const calc = { source: 'calc', kind: 'ice', level: 2, title: 'Glätte', start: Date.now() / 1000 + 3600, end: Date.now() / 1000 + 7200 };
  check('DWD ohne Zeiten ersetzt den berechneten Hinweis derselben Art', !mergeWarnings([w], [calc]).includes(calc));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Warn-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
