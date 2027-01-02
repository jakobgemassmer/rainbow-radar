// Zusammenspiel der Ansichten (ohne Browser): Zeitbasis bei offener App, Tagessymbol passend zu Tropfen und
// Tagesabschnitten, Radarabgleich nur für die nächsten RADAR_SPAN_MIN Minuten (gleich in Heute und Vorschau),
// einheitliche Fachregeln, Ratenlimit und Zwischenspeicher, App-Gerüst (Offline-Liste, Version). Aufruf: node tests/app.test.mjs
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { LEAFLET_DIR, ENSEMBLE_URL, FORECAST_DAYS } from '../js/config/sources.js';
import { fileURLToPath } from 'node:url';
import { join, dirname, posix } from 'node:path';
import { ensembleUrl } from '../js/ensemble.js';
import { fmtHMin } from '../js/time.js';
import { normalizeForecast, atNow, isFresh, FORECAST_TTL, toHourStart, getSpread, cachedRaw, getForecast, searchPlaces, backgroundPaused, quotaError, quotaUsed, quotaToday, minuteWait, callWeight, fetchJSON, peekForecast, limitScope, retryAt, errorText, placeHeight, dayLimit, placeArea } from '../js/api.js';
import { forecastUrl } from '../js/forecast-url.js';
import { initPreload, preload } from '../js/preload.js';
import { computeWarnings } from '../js/warnings.js';
import { daySegments, dayHours, dayDrops, nowColumn, fromToday, todayIndex } from '../js/days.js';
import { withRadar, currentCode, nowCode, STEP, validRain } from '../js/rain-soon.js';
import { computeAir } from '../js/air.js';
import { viewData } from '../js/view-data.js';
import { settle, closeSky } from '../js/settle.js';
import { withRain } from '../js/rain.js';
import * as ST from '../js/stats.js';
import { blendForecast, computeSpread } from '../js/spread.js';
import { codeForRate, isPrecipCode, precipKind, cloudCode, dryCode, effectiveCloud } from '../js/wx.js';
import { WET_CODES, SNOW_CODES, CLOUD_CODES, MOSTLY_CLOUDY, isCloudCode, wxText } from '../js/weathercodes.js';
import { RAIN_FROM, MIN_PRECIP, GPS_SAME_M, RADAR_SPAN_MIN, MEDIAN_FROM_DAY, DRY_DAY_FROM, GUST_ROUGH, STATION, MOSMIX } from '../js/config/thresholds.js';
import * as U from '../js/units.js';
import { asyncSlot } from '../js/util.js';
import { parseStation, stationDelta, withStation, withSight, stationUrl } from '../js/station.js';
import { widthFix } from '../js/viewport.js';
import { parseMosmix, withMosmix, mosmixUrl, mosmixWeight, fetchMosmix } from '../js/mosmix.js';
import { distKm } from '../js/math.js';
import { rankPlaces } from '../js/typo.js';
import { weatherAt } from '../js/place-weather.js';
import { gpsPlace, placeKey, cachePut, cacheGet, storage, on, setSetting, getSettings } from '../js/state.js';
import { radarFrames, tomorrowFrames, sameFrames, nearestFrame, timelineUnit, NC_LEADS } from '../js/radar-frames.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Nach Mitternacht ohne neuen Abruf: Vorschau beginnt mit heute ----------
{
  const t0 = Math.floor(Date.now() / 1000);
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', t0), t0 * 1000);
  const later = t0 + 86400;
  const f = fromToday(d, later);
  check('Gleicher Tag: fromToday unverändert', fromToday(d, t0) === d && todayIndex(d, t0) === 0);
  check('Nächster Tag: gestern fällt aus den Tageswerten, Stunden bleiben', todayIndex(d, later) === 1 && f.daily.time[0] === d.daily.time[1]
    && f.daily.tmax.length === d.daily.tmax.length - 1 && f.hourly === d.hourly && d.daily.time.length === f.daily.time.length + 1);
  check('Nächster Tag: viewData zeigt ab heute', viewData(d, null, null, null, later).shown.daily.time[0] === d.daily.time[1]);
}

// ---------- Zeitbasis: App bleibt offen ----------
{
  const t0 = Math.floor(Date.now() / 3600e3) * 3600e3 + 20 * 60e3; // xx:20 – „30 s später“ bleibt in der Stunde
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
  // Abruf xx:50 (Werte „jetzt“ von xx:45), angezeigt nach dem Stundenwechsel: „Jetzt“ ist die neue Stunde
  const f = t0 + 30 * 60e3;
  const d2 = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', Math.floor(f / 1000)), f);
  const next = atNow(d2, f + 14 * 60e3);
  const hourOf = (x) => x.hourly.time[x.hourIndex];
  check('Nach dem Stundenwechsel: „Jetzt“ ist die neue Stunde, nicht die der Werte „jetzt“ (xx:45)',
    d2.liveUsed && next.hourIndex === d2.hourIndex + 1 && hourOf(next) <= (f + 14 * 60e3) / 1000 && !next.liveUsed,
    `${d2.hourIndex} -> ${next.hourIndex}, live ${next.liveUsed}`);
  check('Nach dem Stundenwechsel: Werte der neuen Stunde, Zeit von jetzt',
    next.current.temp === d2.hourly.temp[next.hourIndex] && next.current.time === Math.floor((f + 14 * 60e3) / 1000));
}

// ---------- Speicher voll: nur die ältesten Vorhersagen weichen ----------
{
  /** localStorage-Attrappe mit Platz für `quota` Zeichen (Schlüssel + Wert) */
  const store = new Map(), quota = 500;
  const used = (skip) => [...store].reduce((n, [k, v]) => n + (k === skip ? 0 : k.length + v.length), 0);
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem(k, v) { if (used(k) + k.length + v.length > quota) throw new DOMException('voll', 'QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k) => store.delete(k),
  };
  const val = (n) => ({ raw: 'x'.repeat(100), n });
  storage.write('favorites', [{ id: 1, name: 'Favorit' }]);
  for (const k of ['a', 'b', 'c']) cachePut(k, val(k));
  const before = ['a', 'b', 'c'].every((k) => cacheGet(k)?.n === k);
  cachePut('d', val('d'));
  const kept = ['a', 'b', 'c', 'd'].map((k) => cacheGet(k)?.n || '-').join('');
  check('Speicher voll: nur der älteste Eintrag weicht, der neue ist gespeichert', before && kept === '-bcd', kept);
  check('Speicher voll: Index ohne den geräumten Eintrag', JSON.stringify(storage.read('cacheIndex', [])) === '["d","c","b"]', JSON.stringify(storage.read('cacheIndex', [])));
  check('Speicher voll: Favoriten bleiben', storage.read('favorites', [])[0]?.name === 'Favorit');
  cachePut('e', { raw: 'x'.repeat(quota) });
  check('Eintrag größer als der Speicher: nicht im Index', !storage.read('cacheIndex', []).includes('e') && cacheGet('e') === null);
  delete globalThis.localStorage;
}

// ---------- Gespeicherte Vorhersage: einmal je Abruf aufbereiten (Favoritenliste zeichnet oft neu) ----------
{
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const place = { lat: 48.1, lon: 11.6 }, t0 = Date.now();
  cachePut('fc:' + placeKey(place), { raw: mock.forecast(48.1, 11.6, 'normal', Math.floor(t0 / 1000)), fetchedAt: t0 });
  const a = peekForecast(place), b = peekForecast(place);
  cachePut('fc:' + placeKey(place), { raw: mock.forecast(48.1, 11.6, 'normal', Math.floor(t0 / 1000)), fetchedAt: t0 + 1 });
  const c = peekForecast(place);
  check('Gespeicherte Vorhersage: zweites Zeichnen ohne neues Aufbereiten, neuer Abruf wird neu aufbereitet', a.data === b.data && c.data !== a.data && c.fetchedAt === t0 + 1);
  // Unveränderter Speicher wird nicht erneut gelesen (Abrufzeit im Index), zu alte Einträge gar nicht
  let reads = 0;
  const get = globalThis.localStorage.getItem;
  globalThis.localStorage.getItem = (k) => { if (k.includes(':c:fc:')) reads++; return get(k); };
  const d1 = peekForecast(place), d2 = peekForecast(place);
  const none = peekForecast(place, { maxAgeMs: -1 });
  check('Gespeicherte Vorhersage: unverändert -> nicht erneut aus dem Speicher gelesen, zu alt -> gar nicht gelesen',
    reads === 0 && d1.data === c.data && d2.fetchedAt === t0 + 1 && none === null, `${reads} Lesevorgänge`);
  // Höhe des Orts für die Bergwarnungen: gespeicherte Vorhersage, sonst Sammelabfrage der Favoriten, sonst unbekannt
  const fav = { lat: 47.829, lon: 7.945 };
  storage.write('favcur', { ids: 'x', at: t0, map: { [placeKey(fav)]: { temp: 5, elevation: 647 } } });
  check('Höhe des Orts: aus der Vorhersage, der Favoritenliste oder unbekannt', placeHeight(place) === 40 && placeHeight(fav) === 647 && placeHeight({ lat: 50, lon: 8 }) === null, [placeHeight(place), placeHeight(fav)].join());
  delete globalThis.localStorage;
}

// ---------- Robustheit: beschädigter Speicher, hängende Abrufe, Fehler beim Anstoßen ----------
{
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  store.set('rr:v1:rain', 'null'); store.set('rr:v1:climate', '[1,2]'); store.set('rr:v1:favcur', '"x"');
  check('Gespeicherte Hochrechnung in falscher Form wird verworfen, gültige bleibt', !validRain(5) && !validRain({ t0: 1, steps: [null] })
    && validRain({ t0: 1, steps: [{ lead: 0, cover: 0 }], near: 0 }));
  check('Luftdaten in unerwarteter Form: kein Absturz', (() => { try { computeAir({ hourly: { time: [NaN, 'x'], grass_pollen: 'kaputt' }, current: 'x' }); computeAir('x'); return true; } catch { return false; } })());
  check('Speicher: Eintrag in falscher Form -> Vorgabewert', JSON.stringify(storage.read('rain', {})) === '{}' && JSON.stringify(storage.read('climate', {})) === '{}'
    && storage.read('favcur', null) === 'x' && JSON.stringify(storage.read('missing', [])) === '[]');
  const place = { lat: 47.1, lon: 9.6 }, key = 'fc:' + placeKey(place);
  cachePut(key, { raw: { kaputt: true }, fetchedAt: Date.now() });
  check('Gespeicherte Vorhersage beschädigt: wie nicht gespeichert (kein Absturz)', peekForecast(place) === null);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ hourly: { time: [1, 2] }, daily: { time: [] } }), { status: 200 });
  const res = await getForecast(place, { force: true }).then(() => 'ok', (e) => e.kind);
  check('Vorhersage ohne einen Tag: als „keine Daten“ abgelehnt (die Ansichten brauchen Tageswerte)', res === 'empty', res);
  // Antwortkopf kommt, der Inhalt stockt: das Zeitlimit greift trotzdem
  globalThis.fetch = async (url, { signal }) => new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(new DOMException('abgebrochen', 'AbortError'))); } }), { status: 200 });
  const t0 = Date.now();
  const hang = await fetchJSON('https://example.org/x', { timeout: 200 }).then(() => 'ok', (e) => e.kind);
  check('Abruf: stockender Inhalt endet nach dem Zeitlimit (statt für immer offen)', hang === 'timeout' && Date.now() - t0 < 2000, `${hang}, ${Date.now() - t0} ms`);
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
  let err = null;
  const slot = asyncSlot({ load: () => { throw new Error('kaputt'); }, onError: (_, e) => { err = e; }, onUpdate: () => {} });
  let v;
  try { v = slot.get(1, 'a'); } catch { v = 'geworfen'; }
  await new Promise((r) => setTimeout(r, 0));
  check('asyncSlot: Fehler beim Anstoßen -> onError, das Zeichnen läuft weiter', v === null && err?.message === 'kaputt');
  const seen = [], realErr = console.error;
  const off1 = on('settings', () => { throw new Error('Empfänger kaputt'); }), off2 = on('settings', (x) => seen.push(x));
  console.error = () => {};
  try { setSetting('theme', getSettings().theme); } catch { seen.push('geworfen'); }
  console.error = realErr; off1(); off2();
  check('Ereignisse: ein fehlerhafter Empfänger hält die übrigen nicht auf', seen.length === 1 && seen[0] !== 'geworfen');
}

// ---------- Ortssuche mit Tippfehlern ----------
{
  // Ortssuche wie bei Open-Meteo: findet Wortanfänge (ohne Akzente), größere Orte zuerst, keine Tippfehler
  const P = [['Berlin', 'DE', 3426354], ['Berlin', 'US', 2100], ['Bern', 'CH', 133883], ['Brelingen', 'DE', 5000], ['Hamburg', 'DE', 1845229],
    ['Dresden', 'DE', 556227], ['Leipzig', 'DE', 587857], ['Köln', 'DE', 1084795], ['Kolm', 'CZ', 0], ['München', 'DE', 1505005],
    ['Münchnerau', 'DE', 0], ['Dortmund', 'DE', 588462], ['Stuttgart', 'DE', 630305], ['Frankfurt am Main', 'DE', 650000]]
    .map(([name, country_code, population], id) => ({ id, name, country_code, population, latitude: 50 + id / 10, longitude: 10 }));
  const fold = (x) => x.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    const q = fold(new URL(url).searchParams.get('name'));
    const results = P.filter((p) => fold(p.name).startsWith(q)).sort((a, b) => b.population - a.population).slice(0, 10);
    return new Response(JSON.stringify(results.length ? { results } : {}), { status: 200 });
  };
  const cases = { Berlni: 'Berlin', Berln: 'Berlin', Brelin: 'Berlin', Bberlin: 'Berlin', Hamburk: 'Hamburg', Drseden: 'Dresden', Lepizig: 'Leipzig',
    Kölm: 'Köln', Münchne: 'München', Dortmnud: 'Dortmund', Stuttgrat: 'Stuttgart', Frankfrut: 'Frankfurt am Main' };
  const wrong = [];
  for (const [typo, want] of Object.entries(cases)) {
    const top = (await searchPlaces(typo))[0];
    if (top?.name !== want || top.cc !== 'DE') wrong.push(`${typo} → ${top ? `${top.name} (${top.cc})` : 'nichts'}`);
  }
  calls = 0;
  const exact = await searchPlaces('Berlin');
  if (calls !== 1 || exact.map((p) => p.cc).join() !== 'DE,US') wrong.push(`Berlin: ${calls} Abrufe, ${exact.map((p) => p.cc).join()}`);
  globalThis.fetch = realFetch;
  check('Ortssuche: Vertipper (vertauscht, fehlend, doppelt, falsch, Akzent) finden den naheliegendsten Ort; richtige Eingabe unverändert mit einem Abruf',
    !wrong.length, wrong.join(' | '));
}

// Feste Uhrzeit (Dienstag, 13:10 Uhr in Berlin), wo das Ergebnis von der Tageszeit abhängt: Nachts zählt Regen nicht zum Tag
const MIDDAY = Date.UTC(2026, 11, 15, 12, 10) / 1000;

// ---------- Tagessymbol passend zu Tropfen und Abschnitten ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const day = 5;
  // Tage 5 und 6 trocken, je eine Stunde mit 0,5 mm und Code „Leichter Regen“ (auch als Tageswert): an Tag 5 zu
  // unwahrscheinlich, an Tag 6 an der Grenze. Open-Meteo-Werte gelten für die Stunde davor, also bis einschließlich 0 Uhr an Tag 7
  const t0 = raw.daily.time[day] + 3600, t1 = raw.daily.time[day + 2], H = raw.hourly;
  H.time.forEach((t, k) => {
    if (t < t0 || t > t1) return;
    H.precipitation[k] = 0; H.snowfall[k] = 0; H.weather_code[k] = 2; H.cloud_cover[k] = 50; H.precipitation_probability[k] = 10;
  });
  const wetHour = H.time.findIndex((t) => t >= t0 + 14 * 3600), wet6 = H.time.findIndex((t) => t >= raw.daily.time[day + 1] + 14 * 3600);
  for (const [k, i, pop] of [[wetHour, day, RAIN_FROM - 1], [wet6, day + 1, RAIN_FROM]]) {
    H.precipitation[k] = 0.5; H.weather_code[k] = 61; H.precipitation_probability[k] = pop;
    raw.daily.precipitation_sum[i] = 0.5; raw.daily.weather_code[i] = 61;
  }
  const raw5 = normalizeForecast(raw), d = viewData(raw5, null, null, null, nowTs).shown;
  const segCodes = daySegments(d, day).map((s) => s.agg?.code);
  check(`Unter ${RAIN_FROM} % Risiko: Tagessymbol trocken wie Tropfen und Abschnitte, keine Menge`,
    !WET_CODES.has(d.daily.code[day]) && dayDrops(d.daily, day) === 0 && d.daily.precip[day] === 0 && segCodes.every((c) => !WET_CODES.has(c)), `${d.daily.code[day]} | ${segCodes.join()}`);
  check('Darunter: trockenes Tagessymbol aus den Stunden (Bewölkung)', d.daily.code[day] === 2, String(d.daily.code[day]));
  // Regen am sonnigen Tag: Die Stunde heißt „Leichter Regen“, das Tagessymbol zeigt den Schauer mit Sonne (SHOWER_SUN)
  check(`Ab ${RAIN_FROM} %: Regensymbol, Menge und ein Tropfen`, d.daily.code[day + 1] === 80 && d.hourly.code[wet6 - 1] === 61 && d.daily.precip[day + 1] === 0.5 && dayDrops(d.daily, day + 1) === 1
    && daySegments(d, day + 1).some((sg) => isPrecipCode(sg.agg?.code)), String(d.daily.code[day + 1]));
  // Open-Meteo: Wert um 14:00 = 13–14 Uhr -> Stundenleiste „13“
  check('Menge steht unter der Stunde, in der sie fällt', raw5.hourly.code[wetHour - 1] === 61 && raw5.hourly.precip[wetHour - 1] === 0.5 && raw5.hourly.code[wetHour] !== 61
    && d.hourly.precip[wet6 - 1] === 0.5);
}

// ---------- Radarabgleich: nur die nächsten RADAR_SPAN_MIN Minuten, gleich für Heute und Vorschau ----------
{
  const nowTs = MIDDAY;
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  // Modell: heute komplett trocken
  raw.hourly.precipitation = raw.hourly.precipitation.map(() => 0);
  raw.hourly.weather_code = raw.hourly.weather_code.map(() => 2);
  raw.hourly.precipitation_probability = raw.hourly.precipitation_probability.map(() => 0);
  raw.hourly.cloud_cover = raw.hourly.cloud_cover.map(() => 80);
  raw.current = { ...raw.current, weather_code: 2, precipitation: 0, cloud_cover: 80, time: nowTs - (nowTs % 900) };
  const d = normalizeForecast(raw, nowTs * 1000);
  // Radar: Regen am Ort für die ganzen 2 Stunden der Hochrechnung (4 mm/h)
  const t0 = nowTs - (nowTs % 300);
  const rain = { t0, near: 0.5, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0.9, rate: 4, peak: 4, snow: false })) };
  const dry = withRadar(d, null, nowTs);
  check('Ohne Radar: nur die Stunde „Jetzt“ trägt die Werte von jetzt, sonst Modell', dry.p === null
    && JSON.stringify(dry.data) === JSON.stringify(nowColumn(d)));
  // Modell: Stunde „Jetzt“ anders als „jetzt“ (Viertelstunde) -> die Stunde trägt das Symbol von jetzt
  const mixed = { ...d, hourly: { ...d.hourly, code: d.hourly.code.map((c, k) => (k === d.hourIndex ? 3 : c)) } };
  const m = withRadar(mixed, null, nowTs).data;
  check('Ohne Radar: Stunde „Jetzt“ trägt das Symbol von jetzt (Hero, Leiste, Vorschau)', m.hourly.code[d.hourIndex] === d.current.code && m.current.code === d.current.code);
  const shower = { ...d, current: { ...d.current, code: 80 } };
  const sh = withRadar(shower, null, nowTs).data;
  check('Ohne Radar: Schauer heißen „jetzt“ wie Regen, auch in der Stunde „Jetzt“', sh.current.code === 61 && sh.hourly.code[d.hourIndex] === 61);
  const { data, p } = withRadar(d, rain, nowTs), r = closeSky(data); // erst der Himmel setzt das Tagessymbol
  const s = d.hourIndex;
  check(`Zeitleiste deckt ${RADAR_SPAN_MIN} Minuten ab`, p && (p.at(-1).t - p[0].t) / 60 === RADAR_SPAN_MIN, p && String((p.at(-1).t - p[0].t) / 60));
  check('„jetzt“: Regen laut Radar', WET_CODES.has(r.current.code) && r.current.code === nowCode(d.current, p, rain.near), String(r.current.code));
  check('Stunde „Jetzt“ trägt das Symbol von jetzt (auch für die Vorschau)', r.hourly.code[s] === r.current.code);
  check('„Jetzt“: Menge vom Radar', r.hourly.precip[s] > 0, String(r.hourly.precip[s]));
  const later = r.hourly.time.map((_, k) => k).filter((k) => k > s + 1);
  check('Ab der übernächsten Stunde: unverändert Modell (außerhalb der Hochrechnung)',
    later.every((k) => r.hourly.precip[k] === d.hourly.precip[k] && r.hourly.code[k] === d.hourly.code[k] && r.hourly.pop[k] === d.hourly.pop[k]));
  check('Vergangene Stunden unverändert', r.hourly.time.every((_, k) => k >= s || r.hourly.precip[k] === d.hourly.precip[k]));
  // Vorschau „Heute“: Tageswerte folgen dem Radarabgleich (Menge, Symbol), die anderen Tage bleiben Modell
  const today = dayHours(r).findIndex((x) => x.hours.some((h) => h.i === s));
  const nextDay = dayHours(r).findIndex((x) => x.hours.some((h) => h.i === s + 1));
  check('Vorschau „Heute“: Tagessymbol Niederschlag wie „jetzt“, mit Tropfen',
    !isPrecipCode(d.daily.code[today]) && isPrecipCode(r.daily.code[today]) && dayDrops(r.daily, today) > 0, `${d.daily.code[today]} -> ${r.daily.code[today]}`);
  check('Übrige Tage bleiben Modell', r.daily.time.every((_, i) => i === today || i === nextDay || (r.daily.precip[i] === d.daily.precip[i] && r.daily.code[i] === d.daily.code[i])));
  const seg = daySegments(r, today).find((x) => x.idx.includes(s));
  const segModel = daySegments(d, today).find((x) => x.idx.includes(s));
  const mm = seg.idx.reduce((a, k) => a + (r.hourly.precip[k] || 0), 0);
  check('Vorschau-Abschnitt von jetzt: Regen (Symbol und Menge) wie in der Heute-Ansicht (vorher trocken)',
    !WET_CODES.has(segModel.agg.code) && mm >= MIN_PRECIP && isPrecipCode(seg.agg.code) && seg.agg.code === r.daily.code[today]
    && seg.agg.precip > 0 && segModel.agg.precip === 0, `${segModel.agg.code} -> ${seg.agg.code}, ${mm.toFixed(1)} mm`);
}

// ---------- „Vereinzelt …“ von jetzt verdrängt keinen späteren Regen im selben Abschnitt ----------
{
  const mid = new Date(); mid.setUTCHours(12, 10, 0, 0); // 13:10 bzw. 14:10 Uhr in Berlin: Abschnitt Nachmittag
  const nowTs = Math.floor(mid.getTime() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const H = raw.hourly;
  H.time.forEach((_, k) => { H.precipitation[k] = 0; H.weather_code[k] = 3; H.cloud_cover[k] = 90; H.precipitation_probability[k] = 10; H.snowfall[k] = 0; });
  const late = (h) => H.time.findIndex((t) => t === raw.daily.time[0] + h * 3600);
  raw.current = { ...raw.current, weather_code: 3, precipitation: 0, cloud_cover: 90, time: nowTs - (nowTs % 900) };
  const t0 = nowTs - (nowTs % 300);
  // Radar: lückenhaft am Ort für 30 min, danach trocken -> „Vereinzelt Regen“ jetzt
  const rain = { t0, near: 0.3, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: k < 6 ? 0.45 : 0, rate: k < 6 ? 0.8 : 0, peak: 1, snow: false })) };
  const dayOf = (r) => dayHours(r).findIndex((x) => x.hours.some((h) => h.i === r.hourIndex));
  {
    // Modell: 17–19 Uhr Starkregen (Open-Meteo stempelt das Ende der Stunde)
    for (const h of [18, 19]) { H.precipitation[late(h)] = 8; H.weather_code[late(h)] = 65; }
    const r = closeSky(withRadar(normalizeForecast(raw, nowTs * 1000), rain, nowTs).data);
    const di = dayOf(r), seg = daySegments(r, di).find((x) => x.idx.includes(r.hourIndex));
    check('Jetzt vereinzelt, später Starkregen: Tag und Abschnitt zeigen den Starkregen (passend zu den Tropfen)',
      r.current.code === 161 && r.daily.code[di] === 65 && seg.agg.code === 65 && dayDrops(r.daily, di) >= 2,
      `jetzt ${r.current.code}, Tag ${r.daily.code[di]}, Abschnitt ${seg.agg.code}, Tropfen ${dayDrops(r.daily, di)}`);
    for (const h of [18, 19]) { H.precipitation[late(h)] = 0; H.weather_code[late(h)] = 3; }
  }
  {
    const r = closeSky(withRadar(normalizeForecast(raw, nowTs * 1000), rain, nowTs).data);
    const di = dayOf(r);
    check('Sonst kein Regen im Abschnitt: „Vereinzelt Regen“ bleibt Tagessymbol', r.daily.code[di] === 161, String(r.daily.code[di]));
  }
}

// ---------- Statistik-Helfer (js/stats.js): leere Liste ergibt null ----------
check('Statistik: Werte und leere Liste', ST.max([1, 3]) === 3 && ST.min([1, 3]) === 1 && ST.mean([1, 3]) === 2 && ST.sum([1, 3]) === 4
  && ST.max([]) === null && ST.min([]) === null && ST.mean([]) === null && ST.sum([]) === 0
  && ST.pick([5, null, 7, undefined], [0, 1, 2, 3]).join() === '5,7');

// ---------- Eine Datenbasis: Hinweise sehen dasselbe wie Heute und Vorschau ----------
{
  const nowTs = Math.floor(Date.now() / 3600e3) * 3600 + 10 * 60; // xx:10
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const H = raw.hourly;
  H.time.forEach((_, k) => { H.precipitation[k] = 0; H.weather_code[k] = 3; H.cloud_cover[k] = 90; H.snowfall[k] = 0; });
  raw.current = { ...raw.current, weather_code: 3, precipitation: 0, cloud_cover: 90, time: nowTs - (nowTs % 900) };
  const d0 = normalizeForecast(raw, nowTs * 1000);
  // Modell: kräftiger Schauer in der laufenden Stunde (Starkregen ab 15 mm/h), Radar: verlässlich trocken
  const s = d0.hourIndex;
  const d = { ...d0, hourly: { ...d0.hourly, precip: d0.hourly.precip.map((v, k) => (k === s ? 16 : v)), code: d0.hourly.code.map((c, k) => (k === s ? 82 : c)) } };
  const dry = { t0: nowTs - (nowTs % 300), near: 0, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0, rate: 0, peak: 0, snow: false })) };
  const v = viewData(d, dry, null, null, nowTs), near = { to: MEDIAN_FROM_DAY }, far = { from: MEDIAN_FROM_DAY };
  check('Eine Datenbasis: Heute = Radarabgleich, Vorschau = dessen Median-Fassung, Hinweise daraus',
    JSON.stringify(v.today.data) === JSON.stringify(closeSky(withRadar(settle(withRain(d, null, null, near), d, near), dry, nowTs).data, near))
    && JSON.stringify(v.shown) === JSON.stringify(closeSky(settle(withRain(blendForecast(v.today.data, null), null, null, far), d, far), far))
    && JSON.stringify(v.calc) === JSON.stringify(computeWarnings(v.shown)));
  check('Modell Starkregen jetzt, Radar trocken: kein Starkregen-Hinweis (Heute zeigt keinen Regen)',
    computeWarnings(d).some((w) => w.kind === 'rain') && !v.calc.some((w) => w.kind === 'rain') && !WET_CODES.has(v.today.data.current.code),
    `${v.today.data.hourly.precip[s]} mm`);
  check('Gleiche Eingaben in derselben Minute: nicht neu gerechnet', viewData(d, dry, null, null, nowTs + 20) === v && viewData(d, dry, null, null, nowTs + 60) !== v);
}

// ---------- Favorit = Hero: Bewölkung von jetzt entscheidet über Störecho oder Regen ----------
{
  const nowTs = MIDDAY;
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  // Stunden fast klar (unter RADAR_CLEAR_SKY: Echo wäre Störecho), jetzt teils bewölkt
  raw.hourly.precipitation = raw.hourly.precipitation.map(() => 0);
  raw.hourly.precipitation_probability = raw.hourly.precipitation_probability.map(() => 0);
  raw.hourly.weather_code = raw.hourly.weather_code.map(() => 0);
  raw.hourly.cloud_cover = raw.hourly.cloud_cover.map(() => 5);
  raw.current = { ...raw.current, weather_code: 2, precipitation: 0, cloud_cover: 40, time: nowTs - (nowTs % 900) };
  const d = normalizeForecast(raw, nowTs * 1000);
  const t0 = nowTs - (nowTs % 300);
  const rain = { t0, near: 0, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0.9, rate: 1, peak: 1, snow: false })) };
  const warnBefore = JSON.stringify(computeWarnings(d)), codes = d.hourly.code.join();
  const hero = withRadar(d, rain, nowTs).data.current.code, fav = viewData(d, rain, null, null, nowTs).today.data.current.code;
  check('Der Radarabgleich arbeitet auf einer Kopie: Modellwerte (und Hinweise daraus) unverändert',
    JSON.stringify(computeWarnings(d)) === warnBefore && d.hourly.code.join() === codes);
  check('Favorit zeigt dasselbe Symbol wie der Hero (Bewölkung jetzt 40 %, Stunden 5 %, Radar nass)',
    fav === hero && WET_CODES.has(hero), `${fav} / ${hero}`);
  // Favorit ohne geladene Vorhersage (nur Sammelabfrage: code, cloud): dieselbe Regel
  const only = (c, r) => currentCode({ code: d.current.code, cloud: c }, r, nowTs);
  const patchy = { ...rain, steps: rain.steps.map((x) => ({ ...x, cover: 0.45 })) };
  const cases = [[rain, 40], [patchy, 40], [null, 40], [rain, 5]].map(([r, c]) => {
    const dd = { ...d, current: { ...d.current, cloud: c } };
    return [only(c, r), viewData(dd, r, null, null, nowTs).today.data.current.code, withRadar(dd, r, nowTs).data.current.code];
  });
  check('Favorit nur aus der Sammelabfrage: dasselbe Symbol wie der Hero (nass, lückenhaft, ohne Radar, Störecho)',
    cases.every(([a, b, h]) => a === b && b === h), JSON.stringify(cases));
}

// ---------- Alle Ansichten stimmen überein: zufällige Wetterlagen mit und ohne Radar ----------
// Hero, Favorit (mit geladener Vorhersage und nur aus der Sammelabfrage), Stundenleiste „Jetzt“, Tageszeile,
// Tagesabschnitte und Vorschau müssen dasselbe sagen – für jede Lage, nicht nur für ausgesuchte Beispiele.
{
  let seed = 20261215;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const DRY = [0, 1, 2, 3, 45], RAIN = [51, 53, 61, 63, 65, 80, 81, 82], SNOW = [71, 73, 75, 85, 86], STORM = [95];
  const sum1 = (v) => Math.round(v.reduce((a, b) => a + (b || 0), 0) * 10) / 10;
  const nowTs0 = MIDDAY;
  const fails = [];
  let withRadarN = 0, wetHero = 0, bulkN = 0;
  for (let n = 0; n < 150 && fails.length < 5; n++) {
    const nowTs = nowTs0 + Math.floor(rnd() * 86400);
    const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
    const H = raw.hourly;
    const wetness = rnd();               // Anteil nasser Stunden
    const cold = rnd() < 0.3;            // Schneelage
    H.time.forEach((_, k) => {
      const wet = rnd() < wetness * 0.6;
      const storm = wet && rnd() < 0.05;
      H.weather_code[k] = storm ? pick(STORM) : wet ? pick(cold ? SNOW : RAIN) : pick(DRY);
      H.precipitation[k] = wet ? Math.round((0.1 + rnd() * 8) * 10) / 10 : rnd() < 0.1 ? 0.05 : 0;
      H.snowfall[k] = wet && cold ? Math.round(H.precipitation[k] * 0.7 * 100) / 100 : 0;
      H.cloud_cover[k] = wet ? 60 + Math.floor(rnd() * 41) : Math.floor(rnd() * 101);
      if (cold) H.temperature_2m[k] -= 10;
    });
    const nowWet = rnd() < wetness;
    raw.current = { ...raw.current, time: nowTs - (nowTs % 900), weather_code: nowWet ? pick(cold ? SNOW : RAIN) : pick(DRY),
      precipitation: nowWet ? Math.round(rnd() * 30) / 10 : 0, cloud_cover: Math.floor(rnd() * 101) };
    const d = atNow(normalizeForecast(raw, nowTs * 1000), nowTs * 1000);
    // Radar: keins (außerhalb der Abdeckung), trocken, nass, lückenhaft – Regen oder Schnee
    const kind = pick(['none', 'dry', 'wet', 'patchy']);
    const t0 = nowTs - (nowTs % 300) - Math.floor(rnd() * 3) * 300;
    const rate = Math.round(rnd() * 120) / 10, snow = cold && rnd() < 0.8;
    const rain = kind === 'none' ? null : { t0, near: kind === 'dry' ? 0 : rnd(), steps: Array.from({ length: 25 }, (_, k) => ({
      lead: k * STEP, cover: kind === 'dry' ? 0 : kind === 'wet' ? 0.6 + rnd() * 0.4 : rnd() * 0.5,
      rate: kind === 'dry' ? 0 : rate * (0.5 + rnd()), peak: kind === 'dry' ? 0 : rate * 1.5, snow })) };
    if (rain) withRadarN++;
    const spread = rnd() < 0.7 ? computeSpread(mock.spread(52.52, 13.41, 'normal', nowTs)) : null;
    const v = viewData(d, rain, spread, null, nowTs);
    const today = v.today.data, shown = v.shown, i = today.hourIndex;
    const hero = today.current.code;
    if (isPrecipCode(hero)) wetHero++;
    const bad = (what, info) => fails.push(`#${n} (${kind}${cold ? ', kalt' : ''}): ${what} ${info}`);
    // Hero = Favorit = Stundenleiste „Jetzt“
    const bulk = currentCode({ code: d.current.code, cloud: d.current.cloud, temp: d.current.temp }, rain, nowTs);
    // Die Sammelabfrage kennt weder Regenrisiko noch Ensemble: vergleichbar, wo beides am Modell nichts ändert
    const plain = viewData(d, null, spread, null, nowTs).today.data.current.code === d.current.code;
    if (plain) bulkN++;
    if (isCloudCode(hero) && hero !== cloudCode(d.current.cloud)) bad('Stufe ≠ Bewölkung jetzt', `${hero} bei ${d.current.cloud} %`);
    if (!((!plain || bulk === hero) && today.hourly.code[i] === hero)) bad('Hero/Sammelabfrage/Jetzt', `${hero}/${bulk}/${today.hourly.code[i]}`);
    if (today.hourly.temp[i] !== today.current.temp) bad('Temperatur Jetzt', `${today.hourly.temp[i]} vs ${today.current.temp}`);
    const di0 = dayHours(today).findIndex((day) => day.hours.some((x) => x.i === i));
    if (!(today.daily.tmin[di0] <= today.current.temp && today.current.temp <= today.daily.tmax[di0])) bad('Tagesspanne schließt jetzt ein', `${today.daily.tmin[di0]} ≤ ${today.current.temp} ≤ ${today.daily.tmax[di0]}`);
    // Vorschau: vor MEDIAN_FROM_DAY genau Heute; jede vollständige Tageszeile passt zu Abschnitten und Stunden
    const days = dayHours(shown);
    for (let di = 0; di < days.length; di++) {
      if (days[di].hours.length < 24) continue;
      if (di < MEDIAN_FROM_DAY && !['code', 'tmax', 'tmin', 'precip'].every((k) => shown.daily[k][di] === today.daily[k][di])) bad(`Vorschau Tag ${di} ≠ Heute`, '');
      const segWet = daySegments(shown, di).some((s) => (s.key !== 'night' || (di === di0 && s.idx.at(-1) >= i)) && isPrecipCode(s.agg?.code)); // die Nacht zählt nicht zum Tag, außer sie läuft gerade
      if (isPrecipCode(shown.daily.code[di]) !== segWet) bad(`Tag ${di}: Symbol ${shown.daily.code[di]} passt nicht zu den Abschnitten`, `(nass: ${segWet})`);
      const mm = sum1(days[di].hours.map((x) => shown.hourly.precip[x.i]));
      if (Math.abs(shown.daily.precip[di] - mm) > 0.051) bad(`Tag ${di}: Tagesmenge ≠ Summe der Stunden`, `${shown.daily.precip[di]} vs ${mm}`);
      if (dayDrops(shown.daily, di) > 0 && !segWet) bad(`Tag ${di}: Tropfen ohne nassen Abschnitt`, '');
    }
  }
  check('Alle Ansichten stimmen überein: 150 zufällige Wetterlagen (Hero, Favorit, Stundenleiste, Tageszeile, Abschnitte, Vorschau)',
    !fails.length && withRadarN > 50 && wetHero > 20 && bulkN > 50, fails.length ? fails.join(' | ') : `${withRadarN} mit Radar, ${wetHero} nass jetzt, ${bulkN} mit Sammelabfrage verglichen`);
}

// ---------- Fünf Stufen der Bewölkung, überall aus den Prozentwerten ----------
{
  const say = (p, day = true) => wxText(cloudCode(p), day);
  check('Stufen: unter 12, 12, 30, 60, 85 %', [0, 11.9, 12, 29.9, 30, 59.9, 60, 84.9, 85, 100].map((p) => say(p)).join('|')
    === 'Sonnig|Sonnig|Heiter|Heiter|Wolkig|Wolkig|Stark bewölkt|Stark bewölkt|Bedeckt|Bedeckt');
  check('Nachts: Klar, Meist klar, sonst wie am Tag', [5, 20, 45, 70, 95].map((p) => say(p, false)).join('|') === 'Klar|Meist klar|Wolkig|Stark bewölkt|Bedeckt');
  check('Trockene Codes weichen der Bewölkung; ohne Angabe bleiben sie, Nebel und Regen auch',
    dryCode(3, 0, 70) === MOSTLY_CLOUDY && dryCode(0, 0, 90) === 3 && dryCode(2, 0, null) === 2 && dryCode(45, 0, 10) === 45 && dryCode(61, 1, 10) === 61);
  check('Favorit: gespeicherter Code der früheren vier Stufen folgt der Bewölkung', currentCode({ code: 2, cloud: 70 }, null) === MOSTLY_CLOUDY
    && currentCode({ code: 2, cloud: 20 }, null) === 1 && currentCode({ code: 61, cloud: 20 }, null) === 61 && currentCode({ code: 45, cloud: 20 }, null) === 45);
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const H = raw.hourly;
  // Open-Meteo meldet durchgehend „bedeckt“ (3), die Bewölkung sagt je Tag etwas anderes
  const pct = (t) => [5, 20, 45, 70, 95][Math.floor((t - raw.daily.time[0]) / 86400) % 5];
  H.time.forEach((t, k) => { H.weather_code[k] = 3; H.precipitation[k] = 0; H.snowfall[k] = 0; H.cloud_cover[k] = pct(t); });
  raw.current = { ...raw.current, weather_code: 0, precipitation: 0, cloud_cover: 70, time: nowTs - (nowTs % 900) };
  const d = normalizeForecast(raw);
  check('Stunden: Stufe aus der Bewölkung', d.hourly.code.every((c, k) => c === cloudCode(d.hourly.cloud[k])));
  check('Jetzt: Stufe aus der Bewölkung', d.current.code === MOSTLY_CLOUDY, String(d.current.code));
  check('Tage und Abschnitte: Stufe der mittleren Bewölkung', [1, 2, 3, 4, 5].every((i) => d.daily.code[i] === CLOUD_CODES[i % 5]
    && daySegments(d, i).every((s) => s.agg.code === cloudCode(s.agg.cloud))), d.daily.code.join());
}

// ---------- Effektive Bewölkung: hohe Schleierwolken zählen halb (wie DWD „Neff“) ----------
{
  check('Effektive Bewölkung: Beispiele des DWD (8/8 Cirrus -> 4/8, 8/8 Stratus -> 8/8)', effectiveCloud(100, 0, 0) === 50 && effectiveCloud(100, 100, 0) === 100
    && effectiveCloud(100, 0, 100) === 100 && effectiveCloud(0, 0, 0) === 0);
  check('Effektive Bewölkung: tief und mittel überlappen, nie mehr als gesamt', effectiveCloud(100, 50, 50) === 88 && effectiveCloud(60, 50, 50) === 60 && effectiveCloud(80, 40, 0) === 60);
  check('Effektive Bewölkung: ohne Schichten gilt die Gesamtbewölkung', effectiveCloud(98, null, 0) === 98 && effectiveCloud(98, 0, undefined) === 98 && effectiveCloud(null, 0, 0) === null
    && effectiveCloud(undefined) === null);
  // Dakar, 22.12.2026: Gesamtbewölkung 98 %, nur hohe Wolken, volle Sonne
  const nowTs = Math.floor(Date.now() / 1000);
  const veil = (layers) => {
    const raw = mock.forecast(14.69, -17.45, 'normal', nowTs), H = raw.hourly;
    H.time.forEach((_, k) => { H.weather_code[k] = 3; H.precipitation[k] = 0; H.snowfall[k] = 0; H.cloud_cover[k] = 98; });
    raw.current = { ...raw.current, weather_code: 3, precipitation: 0, cloud_cover: 98, time: nowTs - (nowTs % 900) };
    if (layers) {
      for (const k of ['cloud_cover_low', 'cloud_cover_mid']) { H[k] = H.time.map(() => 0); raw.current[k] = 0; }
    }
    return normalizeForecast(raw);
  };
  const d = veil(true), old = veil(false);
  check('Nur Schleierwolken: Wolkig statt Bedeckt in Kopf, Stunden, Tagen und Abschnitten', d.current.code === 2 && d.current.cloud === 49
    && d.hourly.code.every((c) => c === 2) && d.hourly.cloud.every((c) => c === 49) && d.daily.code.slice(1, 6).every((c) => c === 2)
    && daySegments(d, 1).every((s) => s.agg.code === 2 && s.agg.cloud === 49), `${d.current.code} ${d.current.cloud} ${d.daily.code.join()}`);
  check('Gespeicherte Vorhersage ohne Wolkenschichten: wie bisher', old.current.code === 3 && old.hourly.cloud.every((c) => c === 98));
  const q = new URL(forecastUrl(14.69, -17.45)).searchParams;
  check('Abfrage enthält die Wolkenschichten (jetzt und stündlich)', ['current', 'hourly'].every((k) => ['cloud_cover', 'cloud_cover_low', 'cloud_cover_mid'].every((v) => q.get(k).split(',').includes(v))));
}

// ---------- Einheitliche Fachregeln ----------
check('„Vereinzelt Schnee“ (171) zählt überall als Schnee', SNOW_CODES.has(171) && precipKind(0, 0, 171, 3) === 'snow');
check('Stärke -> Code: Regen 61/63/65, Schnee 71/73/75', [1, 3, 8].map((r) => codeForRate(r, false)).join() === '61,63,65' && [0.5, 2, 5].map((r) => codeForRate(r, true)).join() === '71,73,75');

// ---------- Darstellung: ein Minuszeichen überall ----------
check('Minus einheitlich: −3° (Kachel) wie −3 °C (Bereich)', U.temp(-2.6) === '−3°' && U.tempRange(-3, -3) === '−3 °C' && U.tempRange(-5, 2) === '−5 bis 2 °C', `${U.temp(-2.6)} / ${U.tempRange(-5, 2)}`);
{
  // Böen weit voraus: gerundet mit „~“, aber nie unter dem Wind daneben
  const by = GUST_ROUGH.step, was = getSettings().wind;
  const kmh = [U.gustRough(47, 20, by), U.gustRough(47, 20, by, false), U.gustRough(23, 22, by), U.gustRough(null, 5, by)].join('|');
  setSetting('wind', 'ms');
  const ms = U.gustRough(47, 20, by);
  setSetting('wind', was);
  setSetting('wind', 'mph');
  const mph = U.windSpan(60, 70);
  setSetting('wind', was);
  check('Böen einer Warnung: Spanne, um, bis, über – in der gewählten Einheit', [U.windSpan(60, 70), U.windSpan(65, 65), U.windSpan(null, 85), U.windSpan(140, null), mph].join('|') === '60–70 km/h|um 65 km/h|bis 85 km/h|über 140 km/h|37–43 mph', mph);
  check('Böen weit voraus gerundet, nie unter dem Wind', kmh === '~50 km/h|~50|~30 km/h|–' && ms === '~14 m/s', `${kmh} | ${ms}`);
}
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

// ---------- Tageswerte aus denselben Stunden wie Stundenleiste und Diagramm (0–24 Uhr) ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  // Regen nur 23–24 Uhr an Tag 4 (Open-Meteo: Zeitstempel 0 Uhr an Tag 5); Tag 4 und 5 sonst trocken
  const t4 = raw.daily.time[4], t6 = raw.daily.time[6];
  raw.hourly.time.forEach((t, k) => { if (t > t4 && t <= t6) { raw.hourly.precipitation[k] = 0; raw.hourly.snowfall[k] = 0; raw.hourly.precipitation_probability[k] = 0; } });
  const late = raw.hourly.time.indexOf(raw.daily.time[5]);
  raw.hourly.precipitation[late] = 1.2; raw.hourly.precipitation_probability[late] = 70; raw.hourly.weather_code[late] = 61;
  const d = normalizeForecast(raw);
  const days = dayHours(d);
  const sumOf = (k, di) => Math.round(days[di].hours.reduce((s, { i }) => s + (d.hourly[k][i] || 0), 0) * 100) / 100;
  const full = days.map((x, di) => di).filter((di) => days[di].hours.filter(({ i }) => d.hourly.precip[i] != null).length >= 18);
  const bad = full.filter((di) => Math.abs(d.daily.precip[di] - sumOf('precip', di)) > 0.05 || Math.abs(d.daily.snow[di] - sumOf('snow', di)) > 0.005
    || d.daily.precipHours[di] !== days[di].hours.filter(({ i }) => d.hourly.precip[i] >= 0.1).length
    || d.daily.popMax[di] !== Math.max(...days[di].hours.map(({ i }) => d.hourly.pop[i]).filter((v) => v != null))
    || d.daily.gustMax[di] !== Math.max(...days[di].hours.map(({ i }) => d.hourly.gust[i]).filter((v) => v != null)));
  check('Tageswerte = Stunden desselben Tages (Menge, Schnee, Stunden, Risiko, Böen)', full.length >= 13 && !bad.length, `Tage ${bad.join(', ')}`);
  check('Regen nur 23–24 Uhr zählt zum selben Tag (Menge, Stunden, Risiko)', d.daily.precip[4] === 1.2 && d.daily.precipHours[4] === 1
    && d.daily.popMax[4] === 70 && d.daily.precip[5] === 0 && d.daily.popMax[5] === 0, `${d.daily.precip[4]} / ${d.daily.precip[5]}`);
  check('Regen nur 23–24 Uhr: Tagessymbol und Tropfen am selben Tag', WET_CODES.has(d.daily.code[4]) && dayDrops(d.daily, 4) >= 1 && !WET_CODES.has(d.daily.code[5]),
    `${d.daily.code[4]} / ${d.daily.code[5]}`);
  // Heute mit Radarabgleich: Menge, Stunden und Risiko aus denselben (abgeglichenen) Stunden
  const d0 = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', nowTs), nowTs * 1000);
  const t0 = nowTs - (nowTs % 300);
  const rain = { t0, near: 0.5, steps: Array.from({ length: 25 }, (_, k) => ({ lead: k * STEP, cover: 0.9, rate: 4, peak: 4, snow: false })) };
  const r = withRadar(d0, rain, nowTs).data;
  const ti = dayHours(r).findIndex((x) => x.hours.some(({ i }) => i === r.hourIndex));
  const hrs = dayHours(r)[ti].hours.map(({ i }) => i);
  const rSum = Math.round(hrs.reduce((s, i) => s + (r.hourly.precip[i] || 0), 0) * 10) / 10;
  check('Heute mit Radar: Menge, Stunden und Risiko aus denselben Stunden', r.daily.precip[ti] === rSum
    && r.daily.precipHours[ti] === hrs.filter((i) => r.hourly.precip[i] >= 0.1).length
    && r.daily.popMax[ti] === Math.max(...dayHours(r)[ti].hours.filter((x) => x.h >= DRY_DAY_FROM).map(({ i }) => r.hourly.pop[i]).filter((v) => v != null)),
    `${r.daily.precip[ti]} mm (${rSum}), ${r.daily.precipHours[ti]} Std., ${r.daily.popMax[ti]} %`);
}

// ---------- Eine Spalte „Jetzt“: Augenblickswerte (current) in der Stunde „Jetzt“ ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal');
  // wie im Alltag: Augenblickswerte weichen von der Stundenspalte ab
  Object.assign(raw.current, { temperature_2m: raw.current.temperature_2m + 1.6, apparent_temperature: raw.current.apparent_temperature - 1.2,
    relative_humidity_2m: 41, dew_point_2m: -4.2, cloud_cover: 7, wind_speed_10m: 23, wind_direction_10m: 95, wind_gusts_10m: 61, pressure_msl: 1003.4, time: nowTs - (nowTs % 900) });
  const d = normalizeForecast(raw);
  const s = d.hourIndex, before = JSON.stringify(d.hourly);
  const n = nowColumn(d);
  const keys = ['temp', 'feels', 'rh', 'dew', 'cloud', 'wind', 'windDir', 'gust', 'pressure'];
  check('„Jetzt“: Stundenspalte = Augenblickswerte (Temperatur, gefühlt, Feuchte, Taupunkt, Bewölkung, Wind, Richtung, Böen, Druck)',
    d.current.dew === -4.2 && keys.every((k) => n.hourly[k][s] === d.current[k]), keys.map((k) => `${k} ${n.hourly[k][s]}/${d.current[k]}`).join(', '));
  check('„Jetzt“: übrige Stunden unverändert', keys.every((k) => n.hourly[k].every((v, i) => i === s || v === d.hourly[k][i])));
  check('„Jetzt“: Modell selbst unverändert (Warnungen und Tageswerte rechnen damit)', JSON.stringify(d.hourly) === before && n !== d);
  const w = withRadar(d, null, nowTs).data;
  check('„Jetzt“: auch nach dem Radarabgleich (Heute und Vorschau)', keys.every((k) => w.hourly[k][s] === d.current[k]));
}

// ---------- Tageseinteilung: einmal je Zeitachse, nicht je Kopie ----------
{
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const a = dayHours(d);
  check('Tageseinteilung: Kopien (atNow, Radarabgleich, Median) teilen das Ergebnis', dayHours({ ...d }) === a && dayHours(withRadar(d, null).data) === a && dayHours(atNow(d, Date.now() + 3 * 3600e3)) === a);
  const ny = dayHours({ ...d, tz: 'America/New_York' });
  check('Tageseinteilung: andere Zeitzone wird neu berechnet', ny !== a && dayHours({ ...d, tz: 'America/New_York' }) === ny);
  const fresh = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  check('Tageseinteilung: neue Vorhersage wird neu berechnet', dayHours(fresh) !== a && JSON.stringify(dayHours(fresh)) === JSON.stringify(a));
}

// ---------- Tageshöchst- und -tiefstwert schließen „Jetzt“ ein ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal'));
  const di = dayHours(d).findIndex((day) => day.hours.some((x) => x.i === d.hourIndex));
  const warm = nowColumn({ ...d, current: { ...d.current, temp: d.daily.tmax[di] + 2, feels: d.daily.feelsMin[di] - 3 } });
  check('„Jetzt“ wärmer als alle Stunden: Tageshoch = „Jetzt“, Tief bleibt',
    warm.daily.tmax[di] === d.daily.tmax[di] + 2 && warm.daily.tmin[di] === d.daily.tmin[di] && warm.daily.tmax[di + 1] === d.daily.tmax[di + 1],
    `${d.daily.tmax[di]} -> ${warm.daily.tmax[di]}`);
  check('„Jetzt“ gefühlt kälter: gefühlter Tiefstwert = „Jetzt“', warm.daily.feelsMin[di] === d.daily.feelsMin[di] - 3 && warm.daily.feelsMax[di] === d.daily.feelsMax[di]);
  const cold = nowColumn({ ...d, current: { ...d.current, temp: d.daily.tmin[di] - 1 } });
  check('„Jetzt“ kälter als alle Stunden: Tagestief = „Jetzt“', cold.daily.tmin[di] === d.daily.tmin[di] - 1 && cold.daily.tmax[di] === d.daily.tmax[di]);
  const mid = (a, b) => (a + b) / 2;
  const inside = nowColumn({ ...d, current: { ...d.current, temp: mid(d.daily.tmin[di], d.daily.tmax[di]), feels: mid(d.daily.feelsMin[di], d.daily.feelsMax[di]), wind: 0, gust: 0 } });
  const peakOf = (x, k) => Math.max(...dayHours(x)[di].hours.map((y) => x.hourly[k][y.i]));
  check('„Jetzt“ innerhalb der Spanne: Temperaturen des Tages unverändert, Wind und Böen genau die stärkste Stunde', ['tmax', 'tmin', 'feelsMax', 'feelsMin'].every((k) => inside.daily[k][di] === d.daily[k][di])
    && inside.daily.windMax[di] === peakOf(inside, 'wind') && inside.daily.gustMax[di] === peakOf(inside, 'gust'));
  // Die laufende Stunde war die stärkste, gerade ist es ruhiger: Der Tageswert folgt, sonst stünde vorn mehr als im Verlauf dahinter
  const top = { ...d, hourly: { ...d.hourly, gust: d.hourly.gust.map((v, i) => (i === d.hourIndex ? 99 : v)) }, daily: { ...d.daily, gustMax: d.daily.gustMax.map((v, i) => (i === di ? 99 : v)) } }, calm = nowColumn(top);
  check('„Jetzt“ schwächer als die eigene Stunde: Tageswert = stärkste gezeigte Stunde', calm.daily.gustMax[di] === peakOf(calm, 'gust') && calm.daily.gustMax[di] < 99, `${calm.daily.gustMax[di]}`);
  const windy = nowColumn({ ...d, current: { ...d.current, wind: d.daily.windMax[di] + 8, gust: d.daily.gustMax[di] + 10 } });
  check('„Jetzt“ windiger als alle Stunden: stärkster Wind und stärkste Böe des Tages = „Jetzt“',
    windy.daily.windMax[di] === d.daily.windMax[di] + 8 && windy.daily.gustMax[di] === d.daily.gustMax[di] + 10 && windy.daily.windMax[di + 1] === d.daily.windMax[di + 1],
    `${d.daily.windMax[di]}/${d.daily.gustMax[di]} -> ${windy.daily.windMax[di]}/${windy.daily.gustMax[di]}`);
  check('Tageshoch ≥ „Jetzt“ auch in der Vorschau (nach dem Radarabgleich)', withRadar({ ...d, current: { ...d.current, temp: d.daily.tmax[di] + 2 } }, null, nowTs).data.daily.tmax[di] === d.daily.tmax[di] + 2);
  check('Modell selbst unverändert', d.daily.tmax[di] !== warm.daily.tmax[di] && warm.daily !== d.daily);
}

// ---------- App-Gerüst ----------
{
  const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
  // eine Dateiliste (js/files.js) für Offline-Speicher und Vorladen
  const ctx = { self: {} };
  runInNewContext(readFileSync(join(ROOT, 'js/files.js'), 'utf8'), ctx);
  const { start, more } = ctx.self.RR_FILES;
  const shell = new Set([...start, ...more]);
  check('Dateiliste: keine Datei doppelt (sonst scheitert cache.addAll)', shell.size === start.length + more.length);
  check('Dateiliste: jede Datei existiert', [...shell].every((f) => !f || existsSync(join(ROOT, f))), [...shell].filter((f) => f && !existsSync(join(ROOT, f))).join(', '));
  check('Service Worker und Seite lesen die Dateiliste', sw.includes("importScripts('./js/files.js')") && readFileSync(join(ROOT, 'index.html'), 'utf8').includes('<script src="js/files.js"></script>'));
  check('Dateiliste: Leaflet-Ordner wie LEAFLET_DIR', more.filter((f) => f.startsWith('vendor/')).every((f) => f.startsWith(LEAFLET_DIR)));
  const files = (d) => readdirSync(join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const need = [...files('js'), ...files('css')];
  const missing = need.filter((f) => !shell.has(f));
  check('Offline: jede Datei aus js/ und css/ steht in der Liste des Service Workers', !missing.length, missing.join(', '));
  // Startpfad: jedes Modul, das app.js (auch über Umwege) statisch importiert, wird vorgeladen – und nur diese
  const seen = new Set();
  (function walk(f) {
    if (seen.has(f)) return;
    seen.add(f);
    for (const m of readFileSync(join(ROOT, f), 'utf8').matchAll(/^\s*import\s[^;]*?from\s+'(\.\.?\/[^']+)'/gm)) walk(posix.join(posix.dirname(f), m[1]));
  })('js/app.js');
  const pre = new Set(start);
  const lack = [...seen].filter((f) => !pre.has(f)), extra = [...pre].filter((f) => !seen.has(f));
  check('Start: alle Module des Startpfads per modulepreload, keine überzähligen', !lack.length && !extra.length && seen.size > 30, `fehlt: ${lack.join(', ')} · zu viel: ${extra.join(', ')}`);
  // Version steht nur in js/config/ – die App gibt sie sw.js beim Registrieren mit; ihre Versions-Abfrage (?probe)
  // reicht sw.js am Speicher vorbei durch, sonst sähe die App nie eine neue Version
  const upd = readFileSync(join(ROOT, 'js/app-update.js'), 'utf8');
  check('Service Worker bekommt die Version von der App (keine Kopie in sw.js), Versions-Abfrage geht ans Netz',
    upd.includes('sw.js?v=${encodeURIComponent(v)}') && upd.includes("probe = `./config/sources.js?probe=") && upd.includes('import(probe)')
    && !/rr-shell-v\d/.test(sw) && /searchParams/.test(sw) && sw.includes("url.searchParams.has('probe')) return;"));
  check('Service Worker: neue Version wartet, bis die App sie übernehmen lässt',
    !sw.includes('skipWaiting();\n  e.waitUntil') && sw.includes("if (e.data === 'activate') e.waitUntil(self.skipWaiting());") && upd.includes("postMessage('activate')"));
}

// ---------- Tagessymbol folgt den Abschnitten ----------
{
  const nowTs = Math.floor(Date.now() / 1000);
  const raw = mock.forecast(52.52, 13.41, 'normal', nowTs);
  const H = raw.hourly;
  const dayIdx = (day) => H.time.map((t, k) => k).filter((k) => H.time[k] >= raw.daily.time[day] && H.time[k] < raw.daily.time[day + 1]);
  const setDay = (day, fn) => dayIdx(day).forEach((k, n) => { const v = fn(n); H.precipitation_probability[k] = v.r ?? 40; H.precipitation[k] = v.p ?? 0; H.snowfall[k] = 0; H.weather_code[k] = v.c; H.cloud_cover[k] = v.cl; });
  // Tag 7: 0,1 mm in einer Stunde am Nachmittag (Rohwert um n+1 Uhr = Stunde n)
  setDay(7, (n) => (n - 1 === 15 ? { p: 0.1, c: 61, cl: 100 } : { c: 3, cl: 100 }));
  // Tag 8: 23 Stunden klar, eine bedeckt
  setDay(8, (n) => (n === 10 ? { c: 3, cl: 100 } : { c: 0, cl: 0 }));
  // Tag 9: nur nachts Regen (3 mm), tagsüber leicht bewölkt: der Tag beginnt um 6 Uhr
  setDay(9, (n) => (n >= 2 && n <= 4 ? { p: 1, c: 61, cl: 100 } : { c: 1, cl: 20 }));
  raw.daily.weather_code[7] = 61; raw.daily.precipitation_sum[7] = 0.1;
  raw.daily.weather_code[8] = 3; raw.daily.weather_code[9] = 61; raw.daily.precipitation_sum[9] = 3;
  const d = normalizeForecast(raw);
  const seg = (day) => daySegments(d, day).map((x) => x.agg?.code);
  check('Eine nasse Stunde genügt: Abschnitt und Tag mit Regen, ein Tropfen',
    d.daily.code[7] === 51 && dayDrops(d.daily, 7) === 1 && seg(7).join() === '3,3,51,3', `${d.daily.code[7]} | ${seg(7).join()}`);
  check('23 h klar, 1 h bedeckt: Tag „Sonnig“ wie die Abschnitte (nicht die schlechteste Stunde)', d.daily.code[8] === 0, `${d.daily.code[8]} | ${seg(8).join()}`);
  check('Regen nur nachts: Tag trocken ohne Tropfen, der Abschnitt Nacht zeigt ihn, die Tagesmenge enthält ihn', d.daily.code[9] === 1 && seg(9)[0] === 61 && dayDrops(d.daily, 9) === 0 && d.daily.precip[9] === 3, `${d.daily.code[9]} | ${seg(9).join()}`);
  const bad = d.daily.time.map((_, i) => i).filter((i) => {
    const codes = seg(i).slice(1);
    if (!codes.some((c) => c != null)) return false;
    const wet = isPrecipCode(d.daily.code[i]);
    return codes.some(isPrecipCode) !== wet || (dayDrops(d.daily, i) > 0) !== wet;
  });
  check('Alle Tage: Niederschlags-Symbol genau dann, wenn ein Abschnitt eins zeigt, Tropfen nur mit Niederschlags-Symbol', !bad.length, bad.join());
}

// ---------- Zeitbasis: Open-Meteo-Stundenwerte gelten für die vorhergehende Stunde ----------
{
  const T = 1_800_000_000 - (1_800_000_000 % 3600);
  const time = [0, 1, 2, 3, 4].map((k) => T + k * 3600);
  const h = {
    time, temp: [5, 5, 5, 5, 5], cloud: [100, 100, 20, 0, 100],
    precip: [0, 0, 1.2, 0, 0], snow: [0, 0, 0, 0, 0], pop: [0, 10, 80, 10, 5], gust: [20, 25, 60, 30, 20],
    code: [3, 3, 61, 1, 95], sunshine: [0, 0, 0, 3600, 0],
  };
  const o = toHourStart(h);
  // Regen 1,2 mm um T+2h gemeldet = Stunde T+1h…T+2h
  check('Niederschlag, Regenrisiko und Böen stehen unter der Stunde, in der sie fallen', o.precip[1] === 1.2 && o.precip[2] === 0 && o.pop[1] === 80 && o.gust[1] === 60);
  check('Regen- und Gewitter-Code wandern mit; ohne Niederschlag gilt der Code der Bewölkung', o.code[1] === 61 && o.code[2] === 1 && o.code[3] === 95 && o.code[0] === 3, o.code.join());
  check('Letzte Stunde ohne Folgewert: keine Menge, Code nach Bewölkung', o.precip[4] === null && o.code[4] === 3);
  check('Temperatur, Bewölkung und Sonnenschein bleiben', o.temp === h.temp && o.cloud === h.cloud && o.sunshine === h.sunshine);
  check('Lücke in der Zeitachse: kein Verschieben über die Lücke', toHourStart({ ...h, time: [T, T + 3600, T + 7200, T + 14400, T + 18000] }).precip[2] === null);
}

// ---------- GPS-Zittern: kleiner Versatz bleibt derselbe Ort ----------
{
  const m2deg = (m) => m / 111195; // Meter in Grad Breite
  check('Abstand: 1° Breite ≈ 111 km', Math.abs(distKm({ lat: 50, lon: 8 }, { lat: 51, lon: 8 }) - 111.2) < 0.1);
  const prev = { id: 'gps', name: 'Frankfurt', admin: 'Hessen', country: 'Deutschland', cc: 'DE', lat: 50.11049, lon: 8.68210, tz: 'Europe/Berlin' };
  // 120 m nach Norden: die 3. Nachkommastelle springt (früher: neuer Schlüssel, alles neu geladen)
  const near = gpsPlace(prev, prev.lat + m2deg(120), prev.lon);
  check('Versatz 120 m (andere 3. Nachkommastelle): derselbe Ort, gleicher Schlüssel, Name bleibt',
    !near.moved && placeKey(near.place) === placeKey(prev) && near.place.name === 'Frankfurt' && near.place.lat === prev.lat);
  const edge = gpsPlace(prev, prev.lat + m2deg(GPS_SAME_M - 5), prev.lon);
  const far = gpsPlace(prev, prev.lat + m2deg(GPS_SAME_M + 5), prev.lon);
  check(`Grenze ${GPS_SAME_M} m: knapp darunter derselbe Ort, knapp darüber ein neuer ohne Namen`,
    !edge.moved && far.moved && far.place.name === '' && far.place.lat === prev.lat + m2deg(GPS_SAME_M + 5));
  // viele kleine Schritte in dieselbe Richtung: der Bezugspunkt wandert nicht mit
  let cur = prev, lat = prev.lat, n = 0;
  for (let k = 0; k < 6; k++) { lat += m2deg(100); const r = gpsPlace(cur, lat, prev.lon); cur = r.place; if (r.moved) n++; }
  check('6 × 100 m in eine Richtung: erst nach über 500 m ein neuer Ort (kein Mitwandern)', n === 1 && cur.lat === lat);
  check('Ohne bisherigen GPS-Ort: neuer Ort', gpsPlace(null, 50, 8).moved);
}

// ---------- Ratenlimit: welches Kontingent, ab wann wieder ----------
{
  check('Limit: Minute/Stunde/Tag/Monat erkannt', ['Minutely API request limit exceeded. Please try again in one minute.',
    'Hourly API request limit exceeded. Please try again in the next hour.', 'Daily API request limit exceeded. Please try again tomorrow.',
    'Monthly API request limit exceeded.', 'rate limit'].map(limitScope).join() === 'minute,hour,day,month,');
  const now = Date.UTC(2026, 11, 11, 13, 42);
  const h = new Date(retryAt({ scope: 'hour' }, now));
  check('Limit: Stunde -> nächste volle Stunde', h.getMinutes() === 0 && h - now > 0 && h - now <= 3600e3, h.toISOString());
  check('Limit: Tag -> Mitternacht UTC', retryAt({ scope: 'day' }, now) === Date.UTC(2026, 11, 12));
  check('Limit: Meldung nennt das Kontingent', /Stundenlimit\). Ab ca\. \d\d:00 Uhr/.test(errorText({ kind: 'ratelimit', scope: 'hour' })) && /Tageslimit\). Ab \d\d:00 Uhr/.test(errorText({ kind: 'ratelimit', scope: 'day' })));
  check('Tageslimit: Uhrzeit nur dort', /^\d\d:00$/.test(dayLimit({ kind: 'ratelimit', scope: 'day' })) && !dayLimit({ kind: 'ratelimit', scope: 'hour' }) && !dayLimit(null));
  check('Dauer ausgeschrieben', [6360, 28800, 2700, 0, 45000].map(fmtHMin).join() === '1 Std. 46 Min.,8 Std.,45 Min.,0 Min.,12 Std. 30 Min.', [6360, 28800, 2700, 0, 45000].map(fmtHMin).join());
}

// ---------- Suche: gleiche Namen unterscheiden (echte Antworten der Ortssuche) ----------
{
  const r = (name, admin1, admin2, admin3, admin4) => ({ name, admin1, admin2, admin3, admin4 });
  const list = [r('München', 'Bayern', 'Regierungsbezirk Oberbayern', 'Kreisfreie Stadt München', 'München'), r('München', 'Brandenburg', undefined, 'Landkreis Elbe-Elster', 'Uebigau-Wahrenbrück'),
    r('München', 'Bayern', 'Regierungsbezirk Niederbayern', 'Landkreis Passau', 'Hutthurm, Markt'), r('Münchendorf', 'Niederösterreich', 'Politischer Bezirk Mödling', 'Münchendorf')];
  const got = list.map((x) => placeArea(x, list));
  check('Suche: Gemeinde und Kreis nur bei gleichen Namen, die Stadt selbst ohne', got.join('|') === '|Uebigau-Wahrenbrück, Landkreis Elbe-Elster|Hutthurm, Landkreis Passau|', got.join('|'));
  const us = [r('Berlin', 'Land Berlin', undefined, 'Berlin, Stadt', 'Berlin'), r('Berlin', 'New Hampshire', 'Coös County', 'City of Berlin'), r('Berlin', 'Georgia', 'Colquitt County')];
  check('Suche: außerhalb Deutschlands der Kreis', us.map((x) => placeArea(x, us)).join('|') === '|Coös County|Colquitt County', us.map((x) => placeArea(x, us)).join('|'));
}

// ---------- Suche: Reihenfolge (Auszug echter Antworten der Ortssuche, in deren Reihenfolge) ----------
{
  const L = (...rows) => rows.map(([name, country_code, population, feature_code = 'PPL']) => ({ name, country_code, population, feature_code }));
  const cases = [
    ['Neustadt', L(['Wejherowo', 'PL', 47000], ['Neustadt', 'CA', 568], ['Bad Neustadt an der Saale', 'DE', 15000], ['Neustadt', 'DE'], ['Neustadt/Süd', 'DE', 38000, 'PPLX'], ['Neustadt an der Weinstraße', 'DE', 54000], ['Neustadt am Rübenberge', 'DE', 45000]), 'Neustadt an der Weinstraße,Neustadt am Rübenberge'],
    ['Bern', L(['Bern', 'CH', 122000], ['Bernau', 'DE', 35000], ['Bern', 'US', 200]), 'Bern,Bernau'],
    ['Rom', L(['Rom', 'IT', 2319000], ['Rumänien', 'RO', 19020000, 'PCLI'], ['Rome', 'US', 36000], ['Rom', 'DE', 1200]), 'Rom,Rumänien'],
    ['Venedig', L(['Venedig', 'IT', 51000], ['Venedig', 'DE']), 'Venedig,Venedig'],
    ['Valencia', L(['Valencia', 'ES', 824000], ['Valencia', 'VE', 1619000]), 'Valencia,Valencia'],
    ['Paris', L(['Paris', 'FR', 2139000], ['Paris 15 Vaugirard', 'FR', 230000, 'PPLX'], ['Paris', 'US', 25000]), 'Paris,Paris'],
    ['Berl', L(['Berlin', 'DE', 3426000], ['Berl', 'IN'], ['Berl', 'DE']), 'Berlin,Berl'],
    ['Ham', L(['Hama', 'SY', 461000], ['Hamburg', 'DE', 1974000], ['Hamm', 'DE', 179000]), 'Hamburg,Hamm'],
  ];
  const bad = cases.map(([q, list, want]) => [q, rankPlaces(q, list, 'DE').slice(0, 2).map((p) => p.name).join(), want]).filter(([, got, want]) => got !== want);
  check('Suche: der gemeinte Ort steht oben – eigenes Land, dann Größe, Weltstädte und ganze Namen vorn', !bad.length, JSON.stringify(bad));
  const cc = (q) => rankPlaces(q, cases.find((c) => c[0] === q)[1], 'DE').map((p) => p.country_code).join();
  check('Suche: Venedig in Italien vor dem Weiler, Valencia in Spanien vor Venezuela, Paris (USA) vor Pariser Bezirken', cc('Venedig') === 'IT,DE' && cc('Valencia') === 'ES,VE' && cc('Paris') === 'FR,US,FR', [cc('Venedig'), cc('Valencia'), cc('Paris')].join(' '));
  check('Suche: eigenes Land zählt (Österreich)', rankPlaces('Neustadt', L(['Neustadt', 'DE', 900], ['Neustadt', 'AT', 800]), 'AT')[0].country_code === 'AT');
}

// ---------- Ortsschild auf der Radarkarte: Wetter zur gezeigten Uhrzeit ----------
{
  const H = 3600, T = 500000 * H, now = T + 2.5 * H;
  // „Heute“ trägt in der laufenden Stunde (2) den Wert von jetzt
  const d = { hourIndex: 2, current: { temp: 12, code: 2, isDay: true }, hourly: { time: [0, 1, 2, 3, 4].map((k) => T + k * H), temp: [8, 10, 12, 14, 10], code: [0, 61, 2, 3, 71], cloud: [0, 90, 50, 100, 100], isDay: [1, 1, 1, 1, 0] } };
  const at = (h, pts = []) => weatherAt(d, pts, T + h * H, now), pt = (h, wet, rate = 1, snow = false) => ({ t: T + h * H, wet, rate, snow });
  const temps = [1, 1.75, 2.25, 2.5, 2.75, 3, 3.5, 4].map((h) => +at(h).temp.toFixed(2));
  check('Ortsschild: Temperatur läuft gerade zwischen den Stunden und über den Wert von jetzt', temps.join() === '10,11,11.67,12,13,14,12,10', temps.join());
  check('Ortsschild: Radar entscheidet über Regen oder trocken, sonst die Stunde', at(3.2).code === 3 && at(3.2, [pt(3.2, true)]).code === codeForRate(1, false) && at(3.2, [pt(3.2, true, 1, true)]).code === codeForRate(1, true)
    && at(1.5).code === 61 && at(1.5, [pt(1.5, false)]).code === cloudCode(90) && at(3.2, [pt(3.4, true)]).code === 3, JSON.stringify([at(3.2, [pt(3.2, true)]), at(1.5, [pt(1.5, false)])]));
  check('Ortsschild: Tag und Nacht nach der Stunde, außerhalb der Vorhersage nichts', at(3.9).isDay && !at(4.1).isDay && at(-1) === null && at(9) === null);
}

// ---------- Vorladen: einzelnen Schritt nachholen (from) ----------
{
  const log = [];
  const until = async (n) => { for (let i = 0; i < 100 && log.length < n; i++) await new Promise((r) => setTimeout(r, 50)); };
  initPreload({ steps: [(p) => { log.push(p.n + '0'); }, (p) => { log.push(p.n + '1'); }] });
  const X = { n: 'X', lat: 1, lon: 1 }, A = { n: 'A', lat: 2, lon: 2 }, B = { n: 'B', lat: 3, lon: 3 };
  preload([X, A]);
  preload([A], { first: true, from: 1 }); // A wartet schon mit allen Schritten: bleibt dabei
  await until(4);
  preload([B], { from: 1 });               // nur der aufgeschobene Schritt
  await until(5);
  await new Promise((r) => setTimeout(r, 400));
  check('Vorladen: wartender Ort behält alle Schritte, nachgeholter Schritt läuft allein', log.join() === 'X0,X1,A0,A1,B1', log.join());
}

// ---------- Vorladen: das teure Klima erst, wenn alle Orte das Übrige haben ----------
{
  const log = [], until = async (n) => { for (let i = 0; i < 100 && log.length < n; i++) await new Promise((r) => setTimeout(r, 50)); };
  initPreload({ steps: ['0', '1', 'K'].map((k) => (p) => { log.push(p.n + k); }), late: 2 });
  preload([{ n: 'A', lat: 11, lon: 1 }, { n: 'B', lat: 12, lon: 1 }, { n: 'C', lat: 13, lon: 1 }]);
  await until(9);
  check('Vorladen: Klima zuletzt, je Ort genau einmal', log.slice(0, 6).join() === 'A0,A1,B0,B1,C0,C1' && [...log.slice(6)].sort().join() === 'AK,BK,CK', log.join());
}

// ---------- Modellvergleich: Gespeichertes aus einer älteren Abfrage wird neu geladen ----------
{
  const realFetch = globalThis.fetch;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const place = { lat: 51.18, lon: -115.57 };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify(mock.spread(place.lat, place.lon, 'normal')), { status: 200, headers: { 'content-type': 'application/json' } }); };
  // frisch gespeichert, aber unverdichtet (Abfrage einer älteren Version)
  cachePut('sp:' + placeKey(place), { raw: { daily: { time: [1] } }, fetchedAt: Date.now() });
  const e = await getSpread(place), again = await getSpread(place);
  check('Einzelne Modelle: Gespeichertes aus einer älteren Version wird neu geladen, danach verdichtet aus dem Speicher',
    calls === 1 && e?.days.length > 0 && e.hours.p.length === e.hours.time.length && JSON.stringify(again) === JSON.stringify(e), `${calls} Abrufe`);
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
}

// ---------- Verdichtete Werte (Ensemble, Feinmodelle): nach einem App-Update neu rechnen ----------
{
  const realFetch = globalThis.fetch;
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ x: 1 }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  const opts = { ttl: 60000, valid: (r) => !!r, reduce: (r) => ({ ...r, neu: true }), sameUrl: true };
  // frisch gespeichert, aber von einer älteren App-Version verdichtet
  cachePut('vt', { raw: { alt: true }, fetchedAt: Date.now(), url: 'u', v: '0.0.0' });
  const a = await cachedRaw('vt', 'u', opts), b = await cachedRaw('vt', 'u', opts);
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  cachePut('vt2', { raw: { alt: true }, fetchedAt: Date.now(), url: 'u' });
  const c = await cachedRaw('vt2', 'u', opts);
  check('Verdichtet: Werte einer älteren App-Version werden neu geholt (danach aus dem Speicher), bei Fehlern nicht mehr gezeigt',
    calls === 1 && a.neu && b.neu && c === null, `${calls} Abrufe`);
  globalThis.fetch = realFetch;
  delete globalThis.localStorage;
}

// ---------- Ratenlimit auch aus optionalen Abrufen: Vorladen ruht ----------
{
  const realFetch = globalThis.fetch;
  let calls = 0, later = 0;
  globalThis.fetch = async () => { calls++; return new Response(JSON.stringify({ error: true, reason: 'Hourly API request limit exceeded. Please try again in the next hour.' }), { status: 429 }); };
  const t0 = Date.now();
  const raw = await getSpread({ lat: 50, lon: 8 });
  const until = quotaError().until;
  check('Modellvergleich im Stundenlimit: keine Daten, kein Fehler, Limit bis zur nächsten vollen Stunde vermerkt',
    raw === null && backgroundPaused() && until > t0 && new Date(until).getMinutes() === 0 && until - t0 <= 3600e3);
  initPreload({ steps: [(p) => getSpread(p), () => { later++; }] });
  preload([{ lat: 51, lon: 9 }, { lat: 52, lon: 10 }]);
  await new Promise((r) => setTimeout(r, 800));
  check('Vorladen ruht nach dem Limit: kein weiterer Abruf, kein weiterer Schritt', calls === 1 && later === 0, `${calls} Abrufe, ${later} Schritte`);
  globalThis.fetch = realFetch;
}

// ---------- Kontingent-Bremse: gewichtete Open-Meteo-Abrufe der letzten Stunde ----------
{
  const archive = 'https://archive-api.open-meteo.com/v1/archive?latitude=52.5&longitude=13.4&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_max,temperature_2m_min';
  check('Gewicht: Vorhersage zählt nach Zahl der Werte, mehrere Orte je Ort, andere Dienste nicht',
    callWeight(forecastUrl(52.5, 13.4)) > 1 && callWeight('https://api.open-meteo.com/v1/forecast?latitude=1,2,3&longitude=1,2,3&hourly=precipitation') === 3
    && callWeight('https://api.rainviewer.com/public/weather-maps.json') === 0, String(callWeight(forecastUrl(52.5, 13.4))));
  check('Gewicht: 30 Jahre Tageswerte zählen wie rund 780 Abrufe', Math.round(callWeight(archive)) === 783, String(callWeight(archive)));
  // Ensemble: jeder Lauf zählt wie ein Modell (161 Läufe × 2 Werte ÷ 10 = rund 32 Abrufe für 14 Tage)
  const ens = ensembleUrl(ENSEMBLE_URL, 52.5, 13.4, FORECAST_DAYS);
  check('Gewicht: Ensemble zählt jeden Lauf (rund 32 Abrufe je Ort)', Math.round(callWeight(ens)) === 32, String(callWeight(ens)));
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('{}', { status: 200 });
  const before = quotaUsed();
  for (let i = 0; i < 4; i++) await fetchJSON(archive);
  check('Bremse: vier Klima-Abrufe zählen, Hintergrund ruht', quotaUsed() - before > 3000 && backgroundPaused());
  const e = quotaError();
  check('Bremse: Hinweis nennt die Pause, Ende in der nächsten Stunde', e.kind === 'ratelimit' && /Pause bis/.test(errorText(e)) && e.until > Date.now() && e.until <= Date.now() + 3600e3,
    errorText(e));
  check('Bremse: nach einer Stunde wieder frei', quotaUsed(Date.now() + 3600e3) === 0 && !backgroundPaused(Date.now() + 3600e3 + 1));
  // Minute: Nach dem Klima eines Orts (783) wartet das Vorladen bis zur nächsten Minute
  const now = Date.now(), left = 60e3 - (now % 60e3);
  check('Minutenbremse: Hintergrund wartet bis zur nächsten Minute', minuteWait(now) === left && minuteWait(now + left) === 0, `${minuteWait(now)} / ${left}`);
  // Tag (UTC): ab 60 % von 10000 ruht der Hintergrund bis Mitternacht UTC, auch wenn die letzte Stunde ruhig war
  for (let i = 0; i < 4; i++) await fetchJSON(archive);
  const midnight = (Math.floor(Date.now() / 864e5) + 1) * 864e5;
  const free = Math.max(midnight, Date.now() + 3600e3 + 1); // in der letzten Stunde des Tages reicht die Stundenbremse über Mitternacht
  check('Tagesbremse: Hintergrund ruht bis Mitternacht UTC', quotaToday() > 6000 && backgroundPaused(midnight - 1) && !backgroundPaused(free)
    && quotaError(midnight - 1).until === midnight, String(quotaToday()));
  globalThis.fetch = realFetch;
}

// ---------- Messwert-Anpassung der ersten Stunden (nächste DWD-Station) ----------
{
  const t0 = Math.floor(Date.now() / 1000);
  const d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', t0), t0 * 1000);
  const k = d.hourIndex, tObs = d.hourly.time[k];
  const raw = (o = {}) => ({ weather: { timestamp: new Date(tObs * 1000).toISOString(), temperature: d.hourly.temp[k] + 2, source_id: 7 },
    sources: [{ id: 7, station_name: 'Berlin-Tempelhof', distance: 4000, height: (d.elevation ?? 40) + 10, observation_type: 'synop', ...o }] });
  const obs = parseStation(raw());
  check('Station: Messwert gelesen, Vorhersage der DWD (observation_type forecast) nicht', obs?.station === 'Berlin-Tempelhof' && obs.km === 4
    && parseStation(raw({ observation_type: 'forecast' })) === null && parseStation({}) === null);
  // Feldberg: die Station oben meldet keine Temperatur, Bright Sky nimmt sie aus dem Tal
  const berg = raw({ station_name: 'Feldberg/Schwarzwald', distance: 200, height: 1486 });
  berg.weather.fallback_source_ids = { temperature: 8 };
  berg.sources.push({ id: 8, station_name: 'Buchenbach', distance: 9760, height: 445, observation_type: 'synop' });
  const tal = parseStation(berg), oben = { ...d, elevation: 1482 };
  check('Station: Temperatur aus einer Ersatzquelle zählt mit deren Entfernung und Höhe, nicht aus der Vorhersage',
    tal?.station === 'Buchenbach' && tal.height === 445 && tal.km === 9.76 && withStation(oben, tal, tObs) === oben
    && parseStation({ ...berg, sources: berg.sources.map((s) => (s.id === 8 ? { ...s, observation_type: 'forecast' } : s)) }) === null);
  // Sicht: fehlt sie in dieser Stunde, gilt die nächstgelegene; fehlt sie ganz, die gemessene
  const sight = (f) => { const r = mock.forecast(52.52, 13.41, 'normal', t0); r.current.visibility = null; r.hourly.visibility = r.hourly.time.map((t, i) => f(i - k)); return normalizeForecast(r, t0 * 1000); };
  const near = sight((n) => (n === 2 ? 9000 : n === -3 ? 5000 : null)), none = sight((n) => (Math.abs(n) > 3 ? 9000 : null)), seen = { ...obs, vis: 12000 };
  check('Sicht ohne Wert: nächstgelegene Stunde, sonst die Messung der Station, nie eine alte', near.current.vis === 9000 && none.current.vis === null && withSight(none, seen, tObs).current.vis === 12000
    && withSight(near, seen, tObs) === near && withSight(none, seen, tObs + 86400) === none && withSight(none, null, tObs) === none, JSON.stringify([near.current.vis, none.current.vis]));
  // iPad 1024 × 1366: Seite in der Breite der alten Lage (js/viewport.js); geteilter Bildschirm und normale Lagen bleiben unberührt
  const screen = { width: 1024, height: 1366 }, fix = (w, h, view, angle) => widthFix({ layout: { w, h }, view, screen, angle });
  check('Seitenbreite: nur korrigiert, wenn sie nicht zur Lage passt', [fix(1024, 1366, 1024, 90), fix(1024, 1366, 1366, -90), fix(1366, 1024, 1366, 90), fix(678, 1024, 678, 90), fix(1024, 1366, 1024, 0), fix(1366, 1024, 1024, 0), fix(507, 1366, 507, 180), fix(1024, 1004, 1366, 90)].join() === '1366,1366,0,0,0,1024,0,1366');
  check('Station: URL mit Umkreis', /current_weather\?lat=52\.52.*max_dist=/.test(stationUrl(52.52, 13.41)));
  const dd = { ...d, elevation: d.elevation ?? 40 };
  const a = withStation(dd, obs, tObs + 600);
  const later = d.hourly.time.findIndex((t) => t >= tObs + STATION.decayH * 3600);
  check('Station: +2 °C beim Messwert voll, nach decayH Stunden 0, „jetzt“ angepasst, Hinweis gesetzt',
    Math.abs(a.hourly.temp[k] - d.hourly.temp[k] - 2) < 1e-9 && a.hourly.temp[later] === d.hourly.temp[later]
    && a.hourly.temp[k - 1] === d.hourly.temp[k - 1] && a.current.temp > d.current.temp && Math.abs(a.stationAdj?.delta - 2) < 1e-9,
    `${d.hourly.temp[k]} → ${a.hourly.temp[k]}`);
  check('Station: zu alt, zu weit, zu große Höhendifferenz oder kleiner Unterschied: unverändert',
    withStation(dd, obs, tObs + (STATION.maxAgeMin + 1) * 60) === dd
    && withStation(dd, { ...obs, km: STATION.maxKm + 1 }, tObs) === dd
    && withStation(dd, { ...obs, height: dd.elevation + STATION.maxDh + 1 }, tObs) === dd
    && withStation(dd, { ...obs, temp: d.hourly.temp[k] + STATION.minDelta / 2 }, tObs) === dd);
  check('Station: großer Unterschied gedeckelt', stationDelta(dd, { ...obs, temp: d.hourly.temp[k] + 20 }, tObs) === STATION.maxDelta);
  check('Station: viewData nimmt den Messwert für „Heute“', Math.abs(viewData(dd, null, null, { obs }, tObs + 600).today.data.stationAdj?.delta - 2) < 1e-9);
}

// ---------- Stationsvorhersage (DWD-MOSMIX über Bright Sky, Entwurf) ----------
{
  const t0 = Math.floor(Date.now() / 1000);
  const d = { ...normalizeForecast(mock.forecast(52.52, 13.41, 'normal', t0), t0 * 1000) };
  d.elevation ??= 40;
  const k = d.hourIndex, now = d.hourly.time[k] + 600;
  // MOSMIX überall 2 °C kälter als das Modell; dazu Messwerte einer Station (dürfen nicht zählen)
  const weather = d.hourly.time.map((t, i) => ({ timestamp: new Date(t * 1000).toISOString(), source_id: 9, temperature: d.hourly.temp[i] - 2 }))
    .concat([{ timestamp: new Date(d.hourly.time[k] * 1000).toISOString(), source_id: 3, temperature: 99 }]);
  const raw = (o = {}) => ({ weather, sources: [
    { id: 3, station_name: 'Messung', distance: 1000, height: 40, observation_type: 'synop' },
    { id: 9, station_name: 'BERLIN-ALEX.', distance: 2600, height: 37, observation_type: 'forecast', ...o }] });
  const mos = parseMosmix(raw());
  check('MOSMIX: nur die Vorhersage-Quelle gelesen', mos?.station === 'BERLIN-ALEX.' && mos.km === 2.6 && ![...mos.temps.values()].includes(99)
    && parseMosmix({ weather, sources: [] }) === null && parseMosmix({}) === null);
  check('MOSMIX: Stunde mit Temperatur aus einer anderen Quelle zählt nicht', parseMosmix({ ...raw(),
    weather: weather.map((w, i) => (i === k ? { ...w, fallback_source_ids: { temperature: 3 } } : w)) }).temps.size === mos.temps.size - 1);
  check('MOSMIX: URL mit Zeitraum und Umkreis', /\/weather\?lat=52\.52.*date=.*last_date=.*max_dist=/.test(mosmixUrl(52.52, 13.41, t0)));
  const m = withMosmix(d, mos, now);
  const at = (h) => d.hourly.time.findIndex((t) => t >= now + h * 3600);
  const iFull = at(MOSMIX.fullH - 1), iEnd = at(MOSMIX.endH + 1);
  check('MOSMIX: Anteil weight bis fullH, danach auslaufend, nach endH 0, Vergangenheit unverändert',
    Math.abs(m.hourly.temp[k] - (d.hourly.temp[k] - 2 * MOSMIX.weight)) < 1e-9
    && Math.abs(m.hourly.temp[iFull] - (d.hourly.temp[iFull] - 2 * MOSMIX.weight)) < 1e-9
    && (iEnd < 0 || m.hourly.temp[iEnd] === d.hourly.temp[iEnd]) && m.hourly.temp[k - 1] === d.hourly.temp[k - 1]
    && m.current.temp < d.current.temp && Math.abs(m.mosmixAdj.max + 2 * MOSMIX.weight) < 1e-9,
    `${d.hourly.temp[k]} → ${m.hourly.temp[k]}`);
  check('MOSMIX: Anteil fällt stetig', mosmixWeight(0) === MOSMIX.weight && mosmixWeight(MOSMIX.endH * 3600) === 0
    && mosmixWeight((MOSMIX.fullH + MOSMIX.endH) / 2 * 3600) > 0 && mosmixWeight((MOSMIX.fullH + MOSMIX.endH) / 2 * 3600) < MOSMIX.weight);
  check('MOSMIX: zu weit oder zu große Höhendifferenz: unverändert',
    withMosmix(d, { ...mos, km: MOSMIX.maxKm + 1 }, now) === d && withMosmix(d, { ...mos, height: d.elevation + MOSMIX.maxDh + 1 }, now) === d
    && withMosmix(d, null, now) === d);
  const big = parseMosmix({ weather: weather.map((w) => ({ ...w, temperature: w.temperature - 20 })), sources: raw().sources });
  check('MOSMIX: großer Unterschied gedeckelt', Math.abs(withMosmix(d, big, now).mosmixAdj.max + MOSMIX.maxDelta * MOSMIX.weight) < 1e-9);
  check('MOSMIX: ausgeschaltet kein Abruf', MOSMIX.on || (await fetchMosmix(52.52, 13.41)) === null);
  const v = viewData(d, null, null, { mos }, now).today.data;
  check('MOSMIX: viewData mischt vor der Messwert-Anpassung', Math.abs(v.hourly.temp[k + 1] - (d.hourly.temp[k + 1] - 2 * MOSMIX.weight)) < 1e-9
    && v.current.temp < d.current.temp && !!v.mosmixAdj);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zum Zusammenspiel bestanden');
process.exit(fail ? 1 : 0);
