// Zusammenspiel der Ansichten (ohne Browser): Zeitbasis bei offener App, Tagessymbol passend zu Tropfen und
// Tagesabschnitten, Radarabgleich nur für die nächsten 90 Minuten (gleich in Heute und Vorschau),
// einheitliche Fachregeln, App-Gerüst (Offline-Liste, Version). Aufruf: node tests/app.test.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { normalizeForecast, atNow, isFresh, FORECAST_TTL, precipKind } from '../js/api.js';
import { daySegments, dayHours, dropCount } from '../js/days.js';
import { withRadar, nowCode, STEP } from '../js/rain-soon.js';
import { WET_CODES, SNOW_CODES, codeForRate, SHOW_PRECIP } from '../js/wx.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Zeitbasis: App bleibt offen ----------
{
  const t0 = Date.now();
  const raw = mock.forecast(52.52, 13.41, 'normal', Math.floor(t0 / 1000));
  const d = normalizeForecast(raw, t0);
  const same = atNow(d, t0 + 30 * 1000);
  check('Gleiche Stunde: atNow liefert dasselbe Objekt (nichts neu zu zeichnen)', same === d);
  const later = atNow(d, t0 + 3 * 3600 * 1000);
  check('3 Stunden später: aktuelle Stunde rückt mit', later !== d && later.hourIndex === d.hourIndex + 3, `${d.hourIndex} -> ${later.hourIndex}`);
  check('3 Stunden später: „jetzt“ aus den Stundenwerten (Messwerte älter als 1 h verworfen)',
    later.current.temp === d.hourly.temp[later.hourIndex] && !later.liveUsed);
  check('atNow ändert die Vorhersage selbst nicht', later.hourly === d.hourly && later.daily === d.daily && d.hourIndex !== later.hourIndex);
  const fc = { data: d, fetchedAt: t0, stale: false };
  check('Vorhersage gilt FORECAST_TTL lang als aktuell', isFresh(fc, t0 + FORECAST_TTL - 1) && !isFresh(fc, t0 + FORECAST_TTL + 1));
  check('Nicht aktualisierbare Vorhersage gilt nicht als aktuell', !isFresh({ ...fc, stale: true }, t0));
}

// ---------- Tagessymbol passend zu Tropfen und Abschnitten ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const day = 5;
  // Tag 5: trocken bis auf eine Stunde mit 0,15 mm (Code „Leichter Regen“), auch als Tageswert
  const t0 = raw.daily.time[day], t1 = raw.daily.time[day + 1];
  raw.hourly.time.forEach((t, k) => {
    if (t < t0 || t >= t1) return;
    raw.hourly.precipitation[k] = 0; raw.hourly.snowfall[k] = 0; raw.hourly.weather_code[k] = 2; raw.hourly.cloud_cover[k] = 50;
  });
  const wetHour = raw.hourly.time.findIndex((t) => t >= t0 + 14 * 3600);
  raw.hourly.precipitation[wetHour] = 0.15; raw.hourly.weather_code[wetHour] = 61;
  raw.daily.precipitation_sum[day] = 0.15; raw.daily.weather_code[day] = 61;
  // Tag 6: dieselbe Stunde mit 0,5 mm
  const wet6 = raw.hourly.time.findIndex((t) => t >= raw.daily.time[day + 1] + 14 * 3600);
  raw.daily.precipitation_sum[day + 1] = 0.5; raw.daily.weather_code[day + 1] = 61; raw.hourly.precipitation[wet6] = 0.5; raw.hourly.weather_code[wet6] = 61;
  const d = normalizeForecast(raw);
  const segCodes = daySegments(d, day).map((s) => s.agg?.code);
  check('Wenig Regen (0,15 mm): Tagessymbol trocken wie Tropfen und Abschnitte',
    !WET_CODES.has(d.daily.code[day]) && dropCount(d.daily.precip[day]) === 0 && segCodes.every((c) => !WET_CODES.has(c)), `${d.daily.code[day]} | ${segCodes.join()}`);
  check('Wenig Regen: trockenes Tagessymbol aus den Stunden (Bewölkung)', d.daily.code[day] === 2, String(d.daily.code[day]));
  check(`Ab ${SHOW_PRECIP} mm: Regensymbol und ein Tropfen`, d.daily.code[day + 1] === 61 && dropCount(d.daily.precip[day + 1]) === 1, String(d.daily.code[day + 1]));
  check('Stundenwert bleibt (Stundenleiste zeigt 0,15 mm als leichten Regen)', d.hourly.code[wetHour] === 61);
}

// ---------- Radarabgleich: nur die nächsten 90 Minuten, gleich für Heute und Vorschau ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  // Modell: heute komplett trocken
  raw.hourly.precipitation = raw.hourly.precipitation.map(() => 0);
  raw.hourly.weather_code = raw.hourly.weather_code.map(() => 2);
  raw.hourly.precipitation_probability = raw.hourly.precipitation_probability.map(() => 0);
  raw.hourly.cloud_cover = raw.hourly.cloud_cover.map(() => 80);
  raw.current = { ...raw.current, weather_code: 2, precipitation: 0, cloud_cover: 80, time: nowTs - (nowTs % 900) };
  const d = normalizeForecast(raw);
  // Radar: Regen am Ort für die ganzen 2 Stunden der Hochrechnung (4 mm/h)
  const t0 = nowTs - (nowTs % 300);
  const rain = { t0, near: 0.5, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0.9, rate: 4, peak: 4, snow: false })) };
  const dry = withRadar(d, null, nowTs);
  check('Ohne Radar: Daten unverändert (dasselbe Objekt)', dry.data === d && dry.p === null);
  const { data: r, p } = withRadar(d, rain, nowTs);
  const s = d.hourIndex;
  check('Zeitleiste deckt 90 Minuten ab', p && (p.at(-1).t - p[0].t) / 60 === 90, p && String((p.at(-1).t - p[0].t) / 60));
  check('„jetzt“: Regen laut Radar', WET_CODES.has(r.current.code) && r.current.code === nowCode(d.current, p, rain.near), String(r.current.code));
  check('Stunde „Jetzt“ trägt das Symbol von jetzt (auch für die Vorschau)', r.hourly.code[s] === r.current.code);
  check('„Jetzt“: Menge vom Radar', r.hourly.precip[s] > 0, String(r.hourly.precip[s]));
  const later = r.hourly.time.map((_, k) => k).filter((k) => k > s + 1);
  check('Ab der übernächsten Stunde: unverändert Modell (außerhalb der 90 Minuten)',
    later.every((k) => r.hourly.precip[k] === d.hourly.precip[k] && r.hourly.code[k] === d.hourly.code[k] && r.hourly.pop[k] === d.hourly.pop[k]));
  check('Vergangene Stunden unverändert', r.hourly.time.every((_, k) => k >= s || r.hourly.precip[k] === d.hourly.precip[k]));
  check('Tageswerte bleiben Modell', r.daily === d.daily);
  // Vorschau: Abschnitt mit „jetzt“ zeigt den Regen wie Heute (bei mindestens 1 mm bzw. 2 nassen Stunden)
  const today = dayHours(r).findIndex((x) => x.hours.some((h) => h.i === s));
  const seg = daySegments(r, today).find((x) => x.idx.includes(s));
  const segModel = daySegments(d, today).find((x) => x.idx.includes(s));
  const mm = seg.idx.reduce((a, k) => a + (r.hourly.precip[k] || 0), 0);
  check('Vorschau-Abschnitt von jetzt: Regen wie in der Heute-Ansicht (vorher trocken)',
    !WET_CODES.has(segModel.agg.code) && (mm < 1 || WET_CODES.has(seg.agg.code) || seg.agg.code >= 151), `${segModel.agg.code} -> ${seg.agg.code}, ${mm.toFixed(1)} mm`);
  check('Vorschau-Abschnitt von jetzt: Regenmenge aus dem Radarabgleich', seg.agg.precip > 0 && segModel.agg.precip === 0, String(seg.agg.precip));
}

// ---------- Einheitliche Fachregeln ----------
check('„Vereinzelt Schnee“ (171) zählt überall als Schnee', SNOW_CODES.has(171) && precipKind(0, 0, 171, 3) === 'snow');
check('Stärke -> Code: Regen 61/63/65, Schnee 71/73/75', [1, 3, 8].map((r) => codeForRate(r, false)).join() === '61,63,65' && [0.5, 2, 5].map((r) => codeForRate(r, true)).join() === '71,73,75');

// ---------- App-Gerüst ----------
{
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const shell = new Set([...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]));
  const need = [...readdirSync(join(ROOT, 'js')).map((f) => 'js/' + f), ...readdirSync(join(ROOT, 'css')).map((f) => 'css/' + f)];
  const missing = need.filter((f) => !shell.has(f));
  check('Offline: jede Datei aus js/ und css/ steht in der Liste des Service Workers', !missing.length, missing.join(', '));
  const swVersion = sw.match(/VERSION = 'rr-shell-v([\d.]+)'/)?.[1];
  const appVersion = readFileSync(join(ROOT, 'js/ui-places.js'), 'utf8').match(/APP_VERSION = '([\d.]+)'/)?.[1];
  check('Version in „Orte“ = Version des Service Workers', swVersion && swVersion === appVersion, `${appVersion} / ${swVersion}`);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Zusammenspiel bestanden');
process.exit(fail ? 1 : 0);
