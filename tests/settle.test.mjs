// Abschluss (js/settle.js): das Regelbuch (tests/rules.mjs) über viele zufällige Lagen mit und ohne Radar, Ensemble,
// Feinmodelle, MOSMIX, Messwert und gemessene vergangene Stunden, dazu die Fälle, die es ausgelöst haben. Aufruf: node tests/settle.test.mjs
import { viewData } from '../js/view-data.js';
import { dayHours, daySegments, maybeStorm } from '../js/days.js';
import { isPrecipCode, cloudCode } from '../js/wx.js';
import { SNOW_CODES, WET_CODES, SLEET, DAY, wxText, isThunder } from '../js/weathercodes.js';
import { RAIN_FROM, RAIN_SUN_MIN, CLOUD_CODE, ENSEMBLE, MIN_PRECIP, HIRES, MEDIAN_FROM_DAY, SNOW_CM_PER_MM, SNOW_TEMP, LONG_RAIN } from '../js/config/thresholds.js';
import { dayPhrase } from '../js/day-phrase.js';
import { rules } from './rules.mjs';
import { T0, forecast, mosmix, fine, ensemble, past, radar, lagen } from './lagen.mjs';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

const hourAt = (v, d, k) => ({ code: v.shown.hourly.code[k], mm: v.shown.hourly.precip[k], cm: v.shown.hourly.snow[k], pop: v.shown.hourly.pop[k], t: v.shown.hourly.temp[k] });
const show = (x) => JSON.stringify(x);

// ---------- Die Fälle, die das Regelbuch ausgelöst haben ----------
const inside = (k, [a, b]) => k >= a && k < b;
{
  const d = forecast((H) => { for (let k = 30; k < 44; k++) { H.temperature_2m[k] = -0.5; H.precipitation[k] = 1; H.snowfall[k] = 0.7; H.weather_code[k] = 73; H.precipitation_probability[k] = 50; } });
  const x = hourAt(viewData(d, null, null, { mos: mosmix(d, (t) => t + 4) }, T0), d, 34);
  check('Schnee bei −0,5 °C, mit MOSMIX +2,7 °C: leichter Regen (1 mm), kein Neuschnee', x.t > 2 && x.code === 61 && x.cm === 0, show(x));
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
  check('Einzelmodell 7,2 mm, Risiko 3 %: trocken', !isPrecipCode(dl.code[1]) && dl.precip[1] === 0 && dl.popMax[1] < RAIN_FROM, `${dl.code[1]}, ${dl.precip[1]} mm, ${dl.popMax[1]} %`);
}
{
  const d = forecast(() => {}), wet = (k) => inside(k, [34, 40]);
  const v = viewData(d, null, ensemble(d, (k) => (wet(k) ? { p: 0.9, mean: 0.6 } : {})), { hires: fine(d, (k) => (wet(k) ? { p: 0.86, mean: 0.6 } : {})) }, T0), dl = v.shown.daily;
  check('Einzelmodell trocken, Risiko 88 %: Regen mit der Menge des Ensembles', isPrecipCode(dl.code[1]) && dl.precip[1] === 3.6 && dl.popMax[1] === 88, `${dl.code[1]}, ${dl.precip[1]} mm, ${dl.popMax[1]} %`);
  const at = (p) => viewData(d, null, ensemble(d, (k) => (wet(k) ? { p, mean: 0.6 } : {})), null, T0).shown;
  const [below, from] = [at((RAIN_FROM - 1) / 100), at(RAIN_FROM / 100)];
  check(`Unter ${RAIN_FROM} % trocken und 0 mm, ab ${RAIN_FROM} % Regen mit Menge`, !isPrecipCode(below.daily.code[1]) && below.daily.precip[1] === 0 && below.daily.popMax[1] === RAIN_FROM - 1
    && isPrecipCode(from.daily.code[1]) && from.daily.precip[1] === 3.6 && from.hourly.code.slice(34, 40).every(isPrecipCode), `${below.daily.code[1]} / ${from.daily.code[1]}`);
  // dieselbe Regel an Tag 2 und an Tag 9, mit Ensemble, einzelnen Modellen und Vorhersage allein
  const far = viewData(d, null, ensemble(d, (k) => (wet(k) || wet(k - 7 * 24) ? { p: 0.6, mean: 0.6 } : {})), null, T0).shown;
  check('Morgen und an Tag 9 dieselbe Regel', ['code', 'precip', 'popMax', 'snow'].every((k) => far.daily[k][1] === far.daily[k][8]), `${far.daily.code[8]}, ${far.daily.precip[8]} mm, ${far.daily.popMax[8]} %`);
}
{
  // Alle Läufe erwarten nachmittags Regen, sind aber über die Stunde uneins: keine Stunde über 30 %, der Abschnitt bei 70 %
  const d = forecast(() => {}), day = (i) => (i === 4 ? { segs: [0, 0.1, 0.7, 0.2], p: 0.75 } : {}), v = viewData(d, null, ensemble(d, (k) => (inside(k, [4 * 24 + 12, 4 * 24 + 18]) ? { p: k === 4 * 24 + 15 ? 0.3 : 0.2, mean: 0.3 } : {}), day), null, T0).shown;
  const wet = v.hourly.code.map((c, k) => k).filter((k) => isPrecipCode(v.hourly.code[k])), seg = daySegments(v, 4)[2].agg;
  check('Zeitpunkt offen: Regen in der wahrscheinlichsten Stunde, Abschnitt 70 %, Tag 75 %', wet.join() === String(4 * 24 + 15) && seg.pop === 70 && isPrecipCode(seg.code) && v.daily.popMax[4] === 75 && v.hourly.pop[wet[0]] === RAIN_FROM, `Stunden ${wet}, ${seg.pop} %, ${v.daily.popMax[4]} %`);
  check('… mit der mittleren Menge des ganzen Tages', v.daily.precip[4] === 1.8, `${v.daily.precip[4]} mm`);
  // Sechs Stunden mit je 40 %: Die Läufe erwarten im Mittel 2,4 Regenstunden, also zwei am Stück – morgen wie an Tag 9
  const at = (i, p, mean) => viewData(d, null, ensemble(d, (k) => (inside(k, [i * 24 + 12, i * 24 + 18]) ? { p: p[k - i * 24 - 12], mean } : inside(k, [i * 24 + 6, i * 24 + 12]) ? { p: 0.2, mean: 0.1 } : {}), (x) => (x === i ? { segs: [0, 0.2, 0.7, 0], p: 0.75 } : {})), null, T0).shown;
  const rainy = (x, i) => x.hourly.code.map((c, k) => k - i * 24).filter((h) => isPrecipCode(x.hourly.code[h + i * 24])).join();
  const p = [0.3, 0.4, 0.45, 0.45, 0.4, 0.4], near = at(1, p, 0.1), far = at(8, p, 0.1);
  check('Mehrere Stunden möglich: so viele am Stück, wie die Läufe im Mittel erwarten', rainy(near, 1) === '14,15' && rainy(far, 8) === '14,15', `${rainy(near, 1)} / ${rainy(far, 8)} Uhr`);
  check(`Kleine Mengen: morgen mindestens ${ENSEMBLE.wetMm} mm, ab Tag 3 dazu das Mittel der trockenen Stunden`, near.daily.precip[1] === ENSEMBLE.wetMm && far.daily.precip[8] === 1.2, `${near.daily.precip[1]} / ${far.daily.precip[8]} mm`);
  // Bergen, 5.1.2027: Nur um 6 Uhr 56 %, danach 44 %. Eine Stunde allein trüge die Menge des ganzen Tages (8 mm: „Starker Schneefall“)
  const lone = viewData(d, null, ensemble(d, (k) => (inside(k, [8 * 24 + 6, 9 * 24]) ? { p: k === 8 * 24 + 6 ? 0.56 : 0.44, mean: 0.45 } : {}), (x) => (x === 8 ? { segs: [0, 0.45, 0.41, 0.39], p: 0.54 } : {})), null, T0).shown;
  check('Ab Tag 3 trägt keine einzelne Stunde den ganzen Tag', rainy(lone, 8) === '6,7,8' && lone.daily.precip[8] === 8.1 && Math.max(...lone.hourly.precip.slice(8 * 24, 9 * 24)) < 3, `${rainy(lone, 8)} Uhr, ${lone.daily.precip[8]} mm`);
  const segs = daySegments(far, 8);
  check('Die Menge verteilt sich auf die Regenstunden, trockene Abschnitte bleiben bei 0 mm', segs[1].agg.precip === 0 && !isPrecipCode(segs[1].agg.code) && Math.abs(segs[2].agg.precip - 1.2) < 1e-9, segs.map((s) => s.agg.precip).join());
}
{
  // Uhrzeit offen: alle Regenstunden nur angehoben; ist eine für sich wahrscheinlich, steht sie fest
  const d = forecast(() => {}), day = (i) => (i === 4 ? { segs: [0, 0, 0.7, 0], p: 0.75 } : {}), at = (p) => viewData(d, null, ensemble(d, (k) => (inside(k, [4 * 24 + 12, 4 * 24 + 18]) ? { p, mean: 0.3 } : {}), day), null, T0).shown.daily;
  check('„Uhrzeit noch offen“ nur, wenn keine Stunde für sich wahrscheinlich ist', at(0.45).timeOpen[4] === true && at(0.55).timeOpen[4] === false && at(0.45).timeOpen[3] === false);
  // Dauerregen: viele Stunden, viel Menge – jede Stunde für sich ist „Leichter Regen“
  const long = (hours, mean, t = 8, from = 6) => { const x = forecast((H) => H.temperature_2m.fill(t)); return viewData(x, null, ensemble(x, (k) => (inside(k, [24 + from, 24 + from + hours]) ? { p: 0.9, mean } : {})), null, T0).shown; };
  const text = (x) => wxText(x.daily.code[1]), { mm, hours, darkMm } = LONG_RAIN;
  check(`Dauerregen ab ${mm} mm in ${hours} Stunden, dunkle Wolke ab ${darkMm} mm`, long(hours, 1.1).daily.code[1] === DAY.rain[0] && long(hours + 2, 2.2).daily.code[1] === DAY.rain[1] && text(long(hours, 0.9)) === 'Leichter Regen' && text(long(hours - 1, 1.2)) === 'Leichter Regen'
    && text(long(hours, 1.1, -5)) === 'Anhaltender Schneefall' && long(hours, 1.1).hourly.code[34] === 61, `${text(long(hours, 1.1))}, ${long(hours, 1.1).daily.precip[1]} mm`);
  const overnight = long(hours + 4, 1, 8, 0); // 0 bis 14 Uhr: genug am ganzen Tag, aber nur acht Stunden davon ab 6 Uhr
  check('Nachtregen zählt nicht zum „Dauerregen“', overnight.daily.precip[1] === hours + 4 && text(overnight) === 'Leichter Regen' && text(long(hours + 6, 1, 8, 0)) === 'Dauerregen', `${text(overnight)}, ${overnight.daily.precip[1]} mm`);
  // Heute zählen die vergangenen Stunden mit: 17 Uhr, Regen seit 7 Uhr; kommt keiner mehr, ist es auch kein „Dauerregen“
  const today = (end, t = () => 8) => { const now = T0 + 7 * 3600, x = forecast((H) => H.time.forEach((u, k) => { H.temperature_2m[k] = t(k); if (k > 7 && k <= end) Object.assign(H.precipitation, { [k]: 1.2 }), (H.snowfall[k] = t(k) < 0 ? 0.84 : 0), (H.weather_code[k] = t(k) < 0 ? 73 : 61), (H.precipitation_probability[k] = 90); }), now); return wxText(viewData(x, null, null, null, now).shown.daily.code[0]); };
  const days = [today(20), today(17), today(20, (k) => (k > 16 ? -4 : 8))];
  check('Dauerregen heute zählt ab 6 Uhr, solange noch Regen kommt', days[0] === 'Dauerregen' && days[1] === 'Bedeckt' && !/Dauerregen|Anhaltend/.test(days[2]), days.join(' | '));
  // Stunde, Abschnitt und Tag heißen nach der Menge, egal ob das Modell Niesel oder Regen meldet
  const drizzle = (strong) => { const x = forecast((H) => [32, 33, 34, 35, 36].forEach((k, j) => { H.weather_code[k] = j % 2 ? 61 : 51; H.precipitation[k] = j < 2 && strong ? 1.5 : j < 4 ? 0.2 : 0.1; H.precipitation_probability[k] = 90; })), v = viewData(x, null, null, null, T0).shown; return [v.daily.code[1], daySegments(v, 1)[1].agg.code, ...v.hourly.code.slice(31, 33)].map((c) => wxText(c)); };
  check('„Nieselregen“ genau bis 0,2 mm in der Stunde, auch für Abschnitt und Tag', drizzle(false).every((x) => x === 'Nieselregen') && drizzle(true).every((x) => x === 'Leichter Regen'), `${drizzle(false)} | ${drizzle(true)}`);
  // Regen und Schnee: bei 1 °C halb und halb
  const mixed = long(4, 1, 1);
  check('Halb Schnee, halb Regen: „Schneeregen“, am Tag „Regen und Schnee“', mixed.hourly.code[31] === SLEET && mixed.daily.code[1] === DAY.mixed && Math.abs(mixed.daily.snow[1] - mixed.daily.precip[1] * SNOW_CM_PER_MM / 2) < 0.02, show([mixed.hourly.code[31], mixed.daily.code[1], mixed.daily.snow[1]]));
  // Sonne im Regensymbol nach den Sonnenstunden, nicht nach dem Modell
  const sky = (sec, code) => { const x = forecast((H) => { H.sunshine_duration = H.time.map(() => sec); H.cloud_cover.fill(sec ? 40 : 100); H.precipitation[36] = 0.5; H.weather_code[36] = code; H.precipitation_probability[36] = 80; }); return viewData(x, null, null, null, T0).shown; };
  const bright = sky(3000, 61), dull = sky(0, 80);
  check('Sonne im Regensymbol genau dann, wenn sie lange genug scheint', bright.daily.code[1] === 80 && daySegments(bright, 1)[1].agg.code === 80 && dull.daily.code[1] === 61 && dull.hourly.code[35] === 61 && daySegments(dull, 1)[1].agg.code === 61, show([bright.daily.code[1], dull.daily.code[1], dull.hourly.code[35]]));
}
{
  const d = forecast(() => {}), night = (k) => inside(k, [3 * 24, 3 * 24 + 5]), v = viewData(d, null, ensemble(d, (k) => (night(k) ? { p: 0.9, mean: 1 } : {}), (i) => (i === 3 ? { segs: [0.9, 0.1, 0, 0], p: 0.1 } : {})), null, T0).shown;
  const [n, ...rest] = daySegments(v, 3).map((s) => s.agg);
  check('Regen nur nachts: trockener Tag, Abschnitt „Nacht“ nass, Tagesmenge enthält ihn', !isPrecipCode(v.daily.code[3]) && v.daily.popMax[3] === 10 && isPrecipCode(n.code) && n.pop === 90 && rest.every((s) => !isPrecipCode(s.code)) && v.daily.precip[3] === 5, `${v.daily.code[3]}, ${v.daily.popMax[3]} %, ${v.daily.precip[3]} mm`);
}
{
  const d = forecast((H) => { H.cloud_cover.fill(20); H.sunshine_duration = H.time.map(() => 3000); }), wet = (k) => inside(k, [34, 37]);
  const v = viewData(d, null, ensemble(d, (k) => (wet(k) ? { p: 0.8, mean: 0.6 } : {})), null, T0).shown;
  check('Regen aus dem Ensemble, einzelnes Modell sonnig: bedeckt, kaum Sonne', [34, 35, 36].every((k) => v.hourly.cloud[k] === CLOUD_CODE.overcast && v.hourly.sunshine[k + 1] === RAIN_SUN_MIN * 60)
    && v.hourly.cloud[33] === 20 && v.daily.sunshine[1] === Math.max(0, d.daily.sunshine[1] - 3 * (3000 - RAIN_SUN_MIN * 60)), `${v.daily.sunshine[1]} s`);
  const sky = (cloud) => { const x = forecast((H) => { H.cloud_cover.fill(cloud); H.sunshine_duration = H.time.map(() => 3600); }); return [x, viewData(x, null, null, null, T0).shown]; };
  const sun = [0, 60, 80, 85, 100].map((c) => Math.round(sky(c)[1].hourly.sunshine[34])), [x, y] = sky(100);
  check('Sonne passt zur Bewölkung: bis 60 % Wolken wie das Modell, bei „Bedeckt“ höchstens 30 Minuten je Stunde, bei 100 % neun', show(sun) === '[3600,3600,2250,1800,540]', show(sun));
  check('Sonnenstunden des Tages folgen, heute wie an Tag 5', [1, 4].every((i) => Math.abs(y.daily.sunshine[i] - Math.max(0, x.daily.sunshine[i] - 24 * (3600 - 540))) < 1), `${y.daily.sunshine[4]} s`);
}
{
  // Eine von vier Rechnungen mit Starkregen: Das Mittel zeigt 5 mm, der Hinweis sagt „möglich“
  const d = forecast((H) => H.temperature_2m.fill(20)), on = (k) => inside(k, [38, 41]), cold = forecast((H) => H.temperature_2m.fill(-5)), heavy = (x) => ensemble(x, (k) => (on(k) ? { p: 0.7, mean: 5, heavy: 0.3 } : {}));
  const maybe = viewData(d, null, heavy(d), null, T0).calc.filter((w) => w.kind === 'rain'), snow = viewData(cold, null, heavy(cold), null, T0).calc.filter((w) => w.kind === 'rain');
  const less = viewData(d, null, ensemble(d, (k) => (on(k) ? { p: 0.7, mean: 5, heavy: 0.2 } : {})), null, T0).calc.filter((w) => w.kind === 'rain');
  check('Starkregen in 30 % der Läufe: Hinweis „möglich“, nicht bei Schnee oder 20 %', maybe.length === 1 && maybe[0].title === 'Starkregen möglich' && !snow.length && !less.length && maybe[0].peak.type === 'heavy', show({ maybe, snow, less }));
  const sure = viewData(d, null, ensemble(d, (k) => (on(k) ? { p: 0.9, mean: 9, heavy: 0.6 } : {})), null, T0).calc.filter((w) => w.kind === 'rain');
  check('Angezeigte Menge erreicht die Schwelle: „Starkregen“ mit Menge', sure.length === 1 && sure[0].title === 'Starkregen' && sure[0].peak.sum === 27, show(sure));
}
{
  // Vergangene Stunden: gemessen 2 mm und keine Sonne, die Vorhersage war trocken und sonnig
  const d = forecast((H) => { H.cloud_cover.fill(10); H.sunshine_duration = H.time.map(() => 3600); }), v = viewData(d, null, null, { past: past(d, (t) => (t >= T0 - 2 * 3600 ? { sec: 0, cloud: 100, mm: 2 } : { sec: 0, cloud: 100, mm: 0 })) }, T0).shown;
  const k = d.hourIndex - 1;
  check('Gemessener Regen der letzten Stunden: Symbol, Menge, Risiko, Wolken und Sonne von heute folgen', isPrecipCode(v.hourly.code[k]) && v.hourly.pop[k] === 100 && v.hourly.precip[k] === 2 && v.hourly.cloud[k] === 100 && v.hourly.sunshine[k + 1] === 0
    && v.hourly.pop[k - 3] === 0 && v.daily.precip[0] === 6 && v.daily.sunshine[0] < d.daily.sunshine[0], `${v.hourly.code[k]}, ${v.daily.precip[0]} mm`);
  check('Heute gilt ab jetzt: Gefallener Regen zählt zur Tagesmenge, aber nicht zu Symbol, Risiko und Rest', !isPrecipCode(v.daily.code[0]) && v.daily.popMax[0] === 5 && v.daily.left[0].mm === 0 && isPrecipCode(daySegments(v, 0)[1].agg.code) === false,
    show({ code: v.daily.code[0], pop: v.daily.popMax[0], left: v.daily.left[0] }));
}
{
  const d = forecast(() => {}), on = (k) => inside(k, [38, 42]);
  const storm = (cape, p = 0.6) => viewData(d, null, ensemble(d, (k) => (on(k) ? { p, mean: 0.5 } : {})), { hires: fine(d, (k) => (on(k) ? { p, mean: 0.5, cape } : {})) }, T0);
  const likely = storm(HIRES.cape[1]), possible = storm(HIRES.cape[0]);
  check('Gewitter laut Feinmodellen: immer mit Menge', [likely, possible].every((v) => isThunder(v.shown.daily.code[1]) && v.shown.hourly.precip[39] >= MIN_PRECIP));
  check('Hinweis „Gewitter“ nur, wenn es wahrscheinlich ist (Stufe 2)', likely.calc.find((w) => w.kind === 'thunder')?.title === 'Gewitter' && !possible.calc.some((w) => w.kind === 'thunder'), show(likely.calc));
  const maybe = storm(HIRES.cape[1], 0.4), low = storm(HIRES.cape[1], 0.2);
  check('Gewitter bei 40 %: kein Symbol, kein Hinweis, aber „Gewitter möglich“; bei 20 % nichts', !isThunder(maybe.shown.daily.code[1]) && !maybe.calc.length && maybeStorm(maybe.shown.hourly, [39], maybe.shown.hourly.code[39])
    && !maybeStorm(low.shown.hourly, [39], 3) && !maybeStorm(likely.shown.hourly, [39], likely.shown.hourly.code[39]));
  const gusty = forecast((H) => { H.wind_gusts_10m[40] = 80; });
  const g = viewData(gusty, null, ensemble(gusty, (k) => (on(k) ? { p: 0.6 } : {})), { hires: fine(gusty, (k) => (on(k) ? { p: 0.6, cape: HIRES.cape[1] } : {})) }, T0);
  check('Böen dazu: „Starkes Gewitter“ geht vor', g.calc.filter((w) => w.kind === 'thunder').map((w) => w.title).join() === 'Starkes Gewitter', show(g.calc));
}
{
  const d = forecast((H) => { for (let k = 9; k < 16; k++) { H.precipitation[k] = 1; H.weather_code[k] = 61; } }, T0, { weather_code: 3 }), on = (k) => inside(k, [8, 14]);
  const sp = ensemble(d, (k) => (on(k) ? { p: 0.8, mean: 1 } : {})), hires = fine(d, (k) => (on(k) ? { p: 0.9, cape: 1500, lpi: 8 } : {}));
  const now = (rain) => viewData(d, rain, sp, { hires }, T0).today.data;
  const free = now(null), near = now(radar(T0, () => ({}), 0.3)), dry = now(radar(T0, () => ({})));
  check('Gewitter jetzt: Kopf, Stunde „Jetzt“ und Tag gleich', [free, near].every((x) => [x.current.code, x.hourly.code[x.hourIndex], x.daily.code[0]].every(isThunder)));
  check('Gewitter jetzt, Radar sieht weit und breit nichts: Kopf folgt dem Radar', dry.current.code === cloudCode(100) && dry.hourly.pop[dry.hourIndex] < RAIN_FROM, `${dry.current.code}, ${dry.hourly.pop[dry.hourIndex]} %`);
}

// Aus echten Vorhersagen (23.12.2026)
{
  const d = forecast((H) => { H.precipitation[33] = 0.35; H.precipitation[90] = 0.2; for (const k of [33, 90]) { H.weather_code[k] = 3; H.precipitation_probability[k] = 50; } });
  const h = viewData(d, null, null, null, T0).shown.hourly; // Open-Meteo nennt die Menge der vorhergehenden Stunde
  check('Trockene Modellstunde mit kleiner Menge: Regen statt unserer Bewölkungsstufe', isPrecipCode(h.code[32]) && h.precip[32] === 0.4 && isPrecipCode(h.code[89]), `${h.code[32]} / ${h.code[89]}`);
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
  // „Jetzt“ übernimmt das Symbol der Stunde. Kaltfront: um 10 Uhr +4 °C (Regen), um 11 Uhr Frost, jetzt ist 10:55 Uhr
  const at = T0 + 55 * 60, d = forecast((H) => H.temperature_2m.fill(1.2), at, { temperature_2m: 1.2 }), i = d.hourIndex;
  const now = viewData(d, null, ensemble(d, () => ({ p: 0.8, mean: 0.9 })), { mos: mosmix(d, (t, k) => (k <= i ? 4 : -6)) }, at).today.data;
  check('Kaltfront: „Jetzt“ zeigt Schnee nach der Temperatur von jetzt', now.current.temp < SNOW_TEMP && SNOW_CODES.has(now.current.code), `${now.current.temp.toFixed(1)} °C, ${now.current.code}`);
}

{
  // Bergen, 29.12.2026: Das einzelne Modell rechnet Schneeschauer bei 2 °C, angezeigt werden 4 °C (Median). Und das Radar meldet Schnee bei 5 °C
  const warm = (t, model = t) => { const d = forecast((H) => { for (const k of [33, 34, 35]) { H.precipitation[k] = 1.8; H.snowfall[k] = 0.98; H.weather_code[k] = 86; H.precipitation_probability[k] = 84; } H.temperature_2m.fill(model); });
    return viewData(d, null, null, { mos: mosmix(d, () => t) }, T0).shown.hourly; };
  const hot = warm(6, 2.3), cool = warm(2.3), k = 33;
  check('Ab 3 °C kein Schnee, darunter wie das Modell', hot.temp[k] > 3 && !SNOW_CODES.has(hot.code[k]) && WET_CODES.has(hot.code[k]) && hot.snow[k] === 0 && cool.code[k] === SLEET && cool.snow[k] > 0, `${hot.temp[k].toFixed(1)} °C: Code ${hot.code[k]}, ${cool.temp[k].toFixed(1)} °C: Code ${cool.code[k]}`);
  const at = (t) => { const d = forecast((H) => H.temperature_2m.fill(t), T0, { temperature_2m: t }); return viewData(d, radar(T0 - 60, () => ({ cover: 1, rate: 3, peak: 3, snow: t > 0 }), 1), null, null, T0).today.data; };
  const mild = at(5), icy = at(-5);
  check('Radar meldet Schnee bei 5 °C oder Regen bei −5 °C: Die Temperatur entscheidet', !SNOW_CODES.has(mild.current.code) && WET_CODES.has(mild.current.code) && SNOW_CODES.has(icy.current.code), `${mild.current.code}, ${icy.current.code}`);
}

// ---------- Regelbuch über zufällige Lagen ----------
{
  const N = +process.argv[2] || 600, broken = new Map(), seen = { radar: 0, ensemble: 0, hires: 0, mosmix: 0, messwert: 0, vergangen: 0, nass: 0, schnee: 0, gewitter: 0, angehoben: 0, gestrichen: 0 };
  let mutated = 0, model = 0;
  // weitere Lagen: node tests/settle.test.mjs <Anzahl> <Startwert>
  for (const { n, nowTs, d, kind, rain, source, spread, hires, mos, obs, seenHours } of lagen(N, +process.argv[3] || 20261222)) {
    const before = JSON.stringify(d);
    const v = viewData(d, rain, spread, { obs, hires, mos, past: seenHours }, nowTs), h = v.shown.hourly;
    if (JSON.stringify(d) !== before) mutated++;
    for (const { rule, info } of rules(v, d, { radar: !!rain, spread, past: seenHours })) if (!broken.has(rule)) broken.set(rule, `#${n} (Radar ${kind}, ${source}${hires ? ', Feinmodelle' : ''}${mos ? ', MOSMIX' : ''}${obs ? ', Messwert' : ''}${seenHours ? ', gemessene Stunden' : ''}) ${info}`);
    // Ab MEDIAN_FROM_DAY zeigt today.data weiter das einzelne Modell: Damit vergleicht die Messung
    const late = dayHours(d).slice(MEDIAN_FROM_DAY).flatMap((x) => x.hours.map((y) => y.i));
    if (late.some((k) => ['code', 'precip', 'snow', 'pop'].some((f) => v.today.data.hourly[f][k] !== d.hourly[f][k]))) model++;
    seen.radar += !!rain; seen.ensemble += source === 'ensemble'; seen.hires += !!hires; seen.mosmix += !!v.today.data.mosmixAdj; seen.messwert += !!v.today.data.stationAdj; seen.vergangen += !!seenHours;
    h.code.forEach((c, k) => { seen.nass += WET_CODES.has(c); seen.schnee += SNOW_CODES.has(c); seen.gewitter += isThunder(c);
      seen.angehoben += isPrecipCode(c) && !isPrecipCode(d.hourly.code[k]); seen.gestrichen += !isPrecipCode(c) && isPrecipCode(d.hourly.code[k]); });
  }
  check(`Regelbuch: ${N} zufällige Lagen ohne Widerspruch`, !broken.size, broken.size ? [...broken].map(([r, i]) => `\n   ${r}: ${i}`).join('') : Object.entries(seen).map(([k, x]) => `${k} ${x}`).join(', '));
  check('Die Zufallslagen decken alle Quellen und Wetterarten ab', Object.values(seen).every((x) => x > N / 10), show(seen));
  check('Die Eingaben bleiben unverändert', !mutated, String(mutated));
  check('Ab Tag 3 behält today.data das einzelne Modell (für die Messung)', !model, String(model));
}

// ---------- Heute vor 6 Uhr: Regen im Rest der Nacht ----------
{
  const now = T0 - 7 * 3600; // 3 Uhr in Berlin
  /** Vorhersage um 3 Uhr: bis 5 Uhr Regen, dazu tagsüber more(H, k) */
  const at3 = (more = () => {}) => {
    const f = forecast((H) => H.time.forEach((t, k) => {
      const wet = t > now && t <= now + 2 * 3600; // Werte gelten für die Stunde davor
      if (wet) Object.assign(H, { precipitation: H.precipitation.with(k, 0.6), weather_code: H.weather_code.with(k, 61), precipitation_probability: H.precipitation_probability.with(k, 70) });
      more(H, k, (t - now) / 3600 + 3);
    }), now, { weather_code: 61, precipitation: 0.2 });
    return viewData(f, null, null, null, now).shown;
  };
  const real = Date.now;
  Date.now = () => now * 1000;
  const only = at3(), dl = only.daily;
  check('Regen nur noch in der laufenden Nacht: Symbol, Risiko und Satz von heute nennen ihn, der nächste Tag bleibt trocken', dl.code[0] === 61 && dl.popMax[0] >= RAIN_FROM && dayPhrase(daySegments(only, 0), dl.code[0]) === 'Nur nachts Regen' && !isPrecipCode(dl.code[1]), show([dl.code.slice(0, 2), dl.popMax.slice(0, 2), dayPhrase(daySegments(only, 0), dl.code[0])]));
  const snow = at3((H, k, h) => { if (h > 13 && h <= 17) { H.precipitation[k] = 1; H.snowfall[k] = 0.7; H.weather_code[k] = 73; H.precipitation_probability[k] = 90; } if (h > 12 && h <= 18) { H.temperature_2m[k] = -2; H.dew_point_2m[k] = -3; } });
  check('Fällt am Tag selbst etwas, bestimmt es das Symbol, nicht der Regen der Nacht', SNOW_CODES.has(snow.daily.code[0]) && snow.daily.popMax[0] >= 90, show([snow.daily.code[0], snow.daily.popMax[0]]));
  Date.now = real;
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Abschluss bestanden');
process.exit(fail ? 1 : 0);
