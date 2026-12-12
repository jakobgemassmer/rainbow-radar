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
import * as U from '../js/units.js';
import { asyncSlot } from '../js/util.js';
import { detectBrowser, installMode, openInUrl } from '../js/platform.js';
import { radarFrames, tomorrowFrames, sameFrames, nearestFrame, timelineUnit, NC_LEADS } from '../js/radar-frames.js';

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

// ---------- Darstellung: ein Minuszeichen überall ----------
check('Minus einheitlich: −3° (Kachel) wie −3 °C (Bereich)', U.temp(-2.6) === '−3°' && U.tempRange(-3, -3) === '−3 °C' && U.tempRange(-5, 2) === '−5 bis 2 °C', `${U.temp(-2.6)} / ${U.tempRange(-5, 2)}`);
check('Minus auch bei Kommazahlen, keine „−0“', U.fmtNum(-1.25, 1) === '−1,3' && U.fmtNum(-0.04, 1) === '0,0' && U.fmtNum(-0.4) === '0', `${U.fmtNum(-1.25, 1)} / ${U.fmtNum(-0.04, 1)} / ${U.fmtNum(-0.4)}`);

// ---------- Nachladen (asyncSlot): überholte Antworten verwerfen, Wert bis zur Antwort behalten ----------
{
  const pend = [];
  let updates = 0, errors = 0;
  const slot = asyncSlot({
    initial: (k) => 'start-' + k,
    load: (me, k) => (k === 'off' ? null : new Promise((res, rej) => pend.push({ res, rej }))),
    onUpdate: () => updates++,
    onError: () => errors++,
  });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const v1 = slot.get('fc1', 'A', 'A');
  const v2 = slot.get('fc1', 'A', 'A');
  check('asyncSlot: gleicher Stand fragt nicht erneut', v1 === 'start-A' && v2 === 'start-A' && pend.length === 1, String(pend.length));
  slot.get('fc2', 'A', 'A'); // neue Vorhersage: zweite Anfrage
  pend[0].res('alt'); await tick();
  check('asyncSlot: Antwort einer überholten Anfrage wird verworfen', slot.get('fc2', 'A', 'A') === 'start-A' && updates === 0);
  pend[1].res('neu'); await tick();
  check('asyncSlot: gültige Antwort übernommen und neu gezeichnet', slot.get('fc2', 'A', 'A') === 'neu' && updates === 1);
  slot.get('fc3', 'A', 'A');
  check('asyncSlot: bis zur neuen Antwort gilt der Wert desselben Ortes', slot.get('fc3', 'A', 'A') === 'neu' && slot.current.busy);
  pend[2].res(undefined); await tick();
  check('asyncSlot: „undefined“ behält den Wert', slot.get('fc3', 'A', 'A') === 'neu' && updates === 1 && !slot.current.busy);
  check('asyncSlot: anderer Ort beginnt mit initial', slot.get('fc3', 'B', 'B') === 'start-B');
  pend[3].rej(new Error('x')); await tick();
  slot.renew(); slot.get('fc3', 'B', 'B');
  check('asyncSlot: Fehler meldet onError, renew fragt neu an', errors === 1 && pend.length === 5, `${errors} / ${pend.length}`);
  check('asyncSlot: nichts zu laden (null) ist nicht „busy“', slot.get('fc4', 'off', 'off') === 'start-off' && !slot.current.busy);
}

// ---------- Radarkarte: Bilderfolge (js/radar-frames.js) ----------
{
  const T = 1765000800; // volle 10 Minuten
  const past = Array.from({ length: 13 }, (_, k) => ({ time: T - (12 - k) * 600, path: '/p' + k }));
  const r = radarFrames(past, { now: T + 120 });
  const kinds = r.frames.map((f) => f.kind[0]).join('');
  check('Radar: 90 min gemessen (10 Bilder, 9 Zwischenbilder), dann 18 Hochrechnungs-Bilder', kinds === 'r' + 'ir'.repeat(9) + 'n'.repeat(18) && r.frames[r.nowIdx].t === T, kinds);
  check('Radar: alle Bilder im 5-min-Abstand bis +90 min', timelineUnit(r.frames) === 300 && r.frames.at(-1).t === T + NC_LEADS.at(-1) * 60);
  const f = radarFrames(past, { now: T + 120, ncFailed: true });
  check('Ohne Hochrechnung: keine Zwischenbilder, Modell in 15-min-Schritten bis +1,5 h', f.frames.every((x) => x.kind === 'radar' || x.kind === 'model') && f.frames.filter((x) => x.kind === 'model').every((x) => x.t % 900 === 0) && f.frames.at(-1).t <= T + 120 + 5460);
  check('Gleiche Liste ergibt gleiche Bilderfolge (dann bleibt die Auswahl)', sameFrames(r.frames, radarFrames(past, { now: T + 400 }).frames) && !sameFrames(r.frames, radarFrames([...past.slice(1), { time: T + 600, path: '/p13' }], { now: T + 700 }).frames));
  check('Nächstes Bild zur Zeit (bei Gleichstand das frühere)', nearestFrame(r.frames, T + 30 * 60) === r.nowIdx + 6 && nearestFrame(r.frames, T + 150) === r.nowIdx);
  const tm = tomorrowFrames(Date.parse('2026-12-12T21:20:00+01:00') / 1000, 'Europe/Berlin');
  check('Morgen-Modus: stündlich von 22 Uhr bis 23 Uhr morgen', tm.length === 26 && tm.every((x) => x.series === 'hourly'), String(tm.length));
}

// ---------- App-Gerüst ----------
{
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  const shell = new Set([...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]));
  const need = [...readdirSync(join(ROOT, 'js')).map((f) => 'js/' + f), ...readdirSync(join(ROOT, 'css')).map((f) => 'css/' + f)];
  const missing = need.filter((f) => !shell.has(f));
  check('Offline: jede Datei aus js/ und css/ steht in der Liste des Service Workers', !missing.length, missing.join(', '));
  const swVersion = sw.match(/VERSION = 'rr-shell-v([\d.]+)'/)?.[1];
  const appVersion = readFileSync(join(ROOT, 'js/ui-places.js'), 'utf8').match(/APP_VERSION = '([\d.]+)'/)?.[1];
  // Startpfad: jedes Modul, das app.js (auch über Umwege) statisch importiert, wird vorgeladen – und nur diese
  const seen = new Set();
  (function walk(f) {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of readFileSync(join(ROOT, f), 'utf8').matchAll(/^\s*import\s[^;]*?from\s+'\.\/([^']+)'/gm)) walk('js/' + m[1]);
  })('js/app.js');
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  const pre = new Set([...html.matchAll(/rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]));
  const lack = [...seen].filter((f) => !pre.has(f)), extra = [...pre].filter((f) => !seen.has(f));
  check('Start: alle Module des Startpfads per modulepreload, keine überzähligen', !lack.length && !extra.length && seen.size > 30, `fehlt: ${lack.join(', ')} · zu viel: ${extra.join(', ')}`);
  check('Version in „Orte“ = Version des Service Workers', swVersion && swVersion === appVersion, `${appVersion} / ${swVersion}`);
}

// ---------- Installieren: Browser × System ----------
{
  const IOS = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${v}`;
  const AND = (v) => `Mozilla/5.0 (Linux; Android 14; K) AppleWebKit/537.36 (KHTML, like Gecko) ${v}`;
  const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15';
  const cases = [
    ['iPhone Safari', IOS('Version/18.5 Mobile/15E148 Safari/604.1'), {}, 'ios', 'safari', 'ios'],
    ['iPad Safari (meldet sich als Mac)', MAC, { platform: 'MacIntel', touchPoints: 5 }, 'ios', 'safari', 'ios'],
    ['iPhone Chrome', IOS('CriOS/138.0.7204.119 Mobile/15E148 Safari/604.1'), {}, 'ios', 'chrome', 'ios'],
    ['iPhone Firefox', IOS('FxiOS/140.0 Mobile/15E148 Safari/605.1.15'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Ecosia (Firefox-Basis)', IOS('FxiOS/11.2.0 Mobile/15E148 Safari/605.1.15'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Ecosia (eigene Kennung)', IOS('Version/18.5 Mobile/15E148 Safari/604.1 Ecosia/11.2'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Edge', IOS('Version/18.0 EdgiOS/138.0.3351.65 Mobile/15E148 Safari/605.1.15'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone DuckDuckGo', IOS('Version/18.5 Mobile/15E148 Safari/604.1 Ddg/18.5'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Opera', IOS('Version/18.0 Mobile/15E148 Safari/604.1 OPT/5.4.0'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Google-App', IOS('GSA/375.0.779890505 Mobile/15E148 Safari/604.1'), {}, 'ios', 'other', 'ios-elsewhere'],
    ['iPhone Instagram', IOS('Mobile/22F76 Instagram 385.0.0.26.84 (iPhone14,5; iOS 18_5; de_DE)'), {}, 'ios', 'inapp', 'ios-elsewhere'],
    ['iPhone Facebook', IOS('Mobile/15E148 [FBAN/FBIOS;FBAV/505.0.0.42.106;FBBV/731283019]'), {}, 'ios', 'inapp', 'ios-elsewhere'],
    ['Android Chrome', AND('Chrome/138.0.0.0 Mobile Safari/537.36'), {}, 'android', 'chrome', 'none'],
    ['Android Samsung Internet', AND('SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36'), {}, 'android', 'other', 'android'],
    ['Android Edge', AND('Chrome/138.0.0.0 Mobile Safari/537.36 EdgA/138.0.3351.65'), {}, 'android', 'other', 'android'],
    ['Android Opera', AND('Chrome/137.0.0.0 Mobile Safari/537.36 OPR/90.0.4750.80'), {}, 'android', 'other', 'android'],
    ['Android Firefox', 'Mozilla/5.0 (Android 14; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0', {}, 'android', 'other', 'android'],
    ['Android Ecosia (eigene Kennung)', AND('Chrome/138.0.0.0 Mobile Safari/537.36 Ecosia/11.0'), {}, 'android', 'other', 'android'],
    ['Android WebView (Fenster in einer App)', 'Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36', {}, 'android', 'inapp', 'android-elsewhere'],
    ['Android Instagram', 'Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36 Instagram 385.0.0.47.74 Android', {}, 'android', 'inapp', 'android-elsewhere'],
    ['Computer Chrome', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36', {}, 'other', 'other', 'none'],
    ['Mac Safari', MAC, { platform: 'MacIntel', touchPoints: 0 }, 'other', 'other', 'none'],
  ];
  const wrong = cases.filter(([, ua, o, os, br, m]) => { const b = detectBrowser(ua, o); return b.os !== os || b.browser !== br || installMode(b) !== m; })
    .map(([n, ua, o]) => `${n}: ${JSON.stringify(detectBrowser(ua, o))} ${installMode(detectBrowser(ua, o))}`);
  check(`Installieren: Browser und Anleitung für ${cases.length} Browser × System richtig erkannt`, !wrong.length, wrong.join(' | '));
  const all = cases.map(([, ua, o]) => detectBrowser(ua, o));
  check('Installieren: mit Installationsdialog immer der Dialog, installiert nie ein Knopf',
    all.every((b) => installMode(b, { prompt: true }) === 'native' && installMode(b, { prompt: true, standalone: true }) === 'none' && installMode(b, { standalone: true }) === 'none'));
  const u = 'https://example.org/rainbow-radar/';
  check('Installieren: „In Safari öffnen“ / „In Chrome öffnen“ (mit Rückfall auf den Link)',
    openInUrl('ios', u) === 'x-safari-https://example.org/rainbow-radar/'
    && openInUrl('android', u) === 'intent://example.org/rainbow-radar/#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=https%3A%2F%2Fexample.org%2Frainbow-radar%2F;end',
    openInUrl('android', u));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Zusammenspiel bestanden');
process.exit(fail ? 1 : 0);
