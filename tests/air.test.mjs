// Luftqualität und Pollen (ohne Browser). Aufruf: node tests/air.test.mjs
import { computeAir, pollenLevel, pollenSelection, airUrl, POLLEN } from '../js/air.js';
import { DEFAULT_SETTINGS } from '../js/config/display.js';
const POLLEN_DEFAULT = DEFAULT_SETTINGS.pollen;

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Pollen ----------
const grass = POLLEN.find((p) => p.id === 'grass'), birch = POLLEN.find((p) => p.id === 'birch'), ragweed = POLLEN.find((p) => p.id === 'ragweed');
check('Pollenstufen Gräser (MeteoSchweiz)', [0, 1, 19, 20, 49, 50, 300].map((v) => pollenLevel(grass, v)).join() === '0,1,1,2,2,3,3');
check('Pollenstufen Birke', [0.5, 10, 11, 69, 70].map((v) => pollenLevel(birch, v)).join() === '0,1,2,2,3');
check('Pollenstufen Ambrosia', [5, 6, 10, 11].map((v) => pollenLevel(ragweed, v)).join() === '1,2,2,3');
check('Pollen: keine Angabe', pollenLevel(grass, null) === null);
check('Auswahl: Voreinstellung Gräser, Birke, Erle', pollenSelection(undefined).map((p) => p.id).join() === POLLEN_DEFAULT.join() && POLLEN_DEFAULT.join() === 'grass,birch,alder');
check('Auswahl: höchstens drei, Unbekanntes ignoriert, leer bleibt leer',
  pollenSelection(['olive', 'x', 'grass', 'birch', 'alder']).length === 3 && !pollenSelection(['x']).length && !pollenSelection([]).length);

// ---------- Luftqualität und Tagesmittel ----------
const off = 3600, day0 = Date.UTC(2026, 3, 20) / 1000 - off; // 20.04. 00:00 Ortszeit (UTC+1)
const time = Array.from({ length: 48 }, (_, i) => day0 + i * 3600);
const raw = {
  utc_offset_seconds: off, latitude: 52.5, longitude: 13.4,
  current: { european_aqi: 46.4, european_aqi_pm2_5: 30, european_aqi_pm10: 20, european_aqi_ozone: 46, european_aqi_nitrogen_dioxide: 10 },
  hourly: {
    time,
    birch_pollen: time.map((_, i) => (i < 24 ? (i % 2 ? 100 : 40) : 0)), // heute im Mittel 70 -> stark, morgen nichts
    grass_pollen: time.map(() => 3), alder_pollen: time.map(() => null),
  },
};
const a = computeAir(raw, day0 + 10 * 3600);
check('EAQI: Wert, Stufe, Hauptschadstoff', a.aqi.value === 46 && a.aqi.label === 'Mäßig' && a.aqi.main === 'Ozon', JSON.stringify(a.aqi));
check('EAQI: gute Luft ohne Hauptschadstoff', computeAir({ current: { european_aqi: 12, european_aqi_ozone: 12 } }).aqi.main === null);
check('EAQI: Stufengrenzen', [0, 19.9, 20, 60, 80, 100, 140].map((v) => computeAir({ current: { european_aqi: v } }).aqi.label).join()
  === 'Gut,Gut,Ordentlich,Schlecht,Sehr schlecht,Extrem schlecht,Extrem schlecht');
check('Pollen: Tagesmittel von heute (Ortszeit)', a.pollen.birch.level === 3 && Math.abs(a.pollen.birch.value - 70) < 1e-9 && a.pollen.grass.level === 1, JSON.stringify(a.pollen));
check('Pollen: Art ohne Werte in Europa = kein Pollenflug', a.pollen.alder.level === 0 && a.pollen.olive.level === 0);
check('Pollen: Europa außerhalb der Saison (nur leere Werte)', Object.values(computeAir({ latitude: 50, longitude: 8, hourly: { time, birch_pollen: time.map(() => null) } }).pollen).every((x) => x.level === 0));
check('Pollen: Tagesmittel für morgen', a.pollenTomorrow.birch.level === 0 && a.pollenTomorrow.grass.level === 1, JSON.stringify(a.pollenTomorrow));
check('Pollen: morgen gilt der neue Tag', computeAir(raw, day0 + 30 * 3600).pollen.birch.level === 0);
check('Außerhalb Europas: keine Pollen', computeAir({ latitude: 20, longitude: 78, current: { european_aqi: 30 }, hourly: { time, birch_pollen: time.map(() => null) } }).pollen === null);
check('Keine Daten', computeAir(null) === null && computeAir({}).aqi === null);
// Zeitumstellung (29.03.2026, 2 -> 3 Uhr): Abruf am Vortag mit Versatz +1 h, um 00:30 Ortszeit gilt schon der 30.03.
{
  const s0 = Date.UTC(2026, 2, 28, 23) / 1000; // 29.03. 00:00 MEZ
  const t = Array.from({ length: 72 }, (_, i) => s0 + i * 3600);
  const dst = { timezone: 'Europe/Berlin', utc_offset_seconds: 3600, latitude: 52.5, longitude: 13.4,
    hourly: { time: t, birch_pollen: t.map((x) => (x < Date.UTC(2026, 2, 29, 22) / 1000 ? 100 : 0)) } }; // nur am 29.03.
  const at = Date.UTC(2026, 2, 29, 22, 30) / 1000; // 30.03. 00:30 MESZ
  const r = computeAir(dst, at);
  check('Pollen am Tag nach der Zeitumstellung: kurz nach Mitternacht schon der neue Tag', r.pollen.birch.level === 0 && r.pollenTomorrow.birch.level === 0, JSON.stringify(r.pollen.birch));
  check('Pollen: Vortag der Zeitumstellung (23 Stunden) vollständig', computeAir(dst, s0 + 3600).pollen.birch.level === 3);
}
const u = new URL(airUrl(52.52, 13.41));
check('Abfrage: aktueller Index und alle Pollenarten', u.host === 'air-quality-api.open-meteo.com' && u.searchParams.get('current').startsWith('european_aqi,')
  && POLLEN.every((p) => u.searchParams.get('hourly').includes(p.v)) && u.searchParams.get('timeformat') === 'unixtime');

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zu Luft und Pollen bestanden');
process.exit(fail ? 1 : 0);
