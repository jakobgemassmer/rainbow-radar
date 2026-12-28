// Vertrag mit dem Repo „Rainbow Radar Messung“: Es rechnet täglich mit diesen Funktionen der App (immer Stand main).
// Umbenennen oder Entfernen fiele hier sonst nicht auf, dort fehlte ein Messtag. Bewusst ändern: beide Repos zugleich.
// Aufruf: node tests/messung.test.mjs
import { createRequire } from 'node:module';
import { normalizeForecast } from '../js/api.js';
import { viewData } from '../js/view-data.js';
import { MEDIAN_FROM_DAY } from '../js/config/thresholds.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

const USED = {
  'config/sources.js': ['SPREAD_MODELS', 'ENSEMBLE_MODELS', 'APP_VERSION', 'FORECAST_URL', 'ENSEMBLE_URL', 'FORECAST_DAYS'],
  'config/thresholds.js': ['ENSEMBLE', 'HIRES', 'STATION', 'MOSMIX', 'MEDIAN_FROM_DAY', 'SPREAD_LEVEL', 'RADAR_WET', 'RADAR_SURE_MIN', 'RADAR_NEAR',
    'RADAR_CLEAR_SKY', 'RADAR_WEIGHT', 'WET_DBZ', 'MIN_PRECIP'],
  'config/tuning.js': ['NOWCAST'],
  'spread.js': ['median', 'computeSpread', 'spreadUrl', 'tempSnow', 'LEVEL_DETAIL'],
  'hires.js': ['mixShare', 'stormLevel', 'hiresModels', 'hiresUrl', 'reduceHires'],
  'ensemble.js': ['ensembleSpread', 'ensembleUrl', 'reduceEnsemble', 'wQuantile'],
  'api.js': ['getForecast'], 'view-data.js': ['viewData'], 'station.js': ['fetchStation'], 'mosmix.js': ['fetchMosmix'],
  'rain-soon.js': ['timeline', 'rainSoon'], 'radar-source.js': ['radarList'], 'nowcast.js': ['nowcastZoom'],
  'dwd-radar.js': ['radarUrl', 'parseRadar'], 'radar-tiles.js': ['TILE', 'dec', 'dbzToRate'], 'math.js': ['lon2px', 'lat2px', 'kmPerPx'],
};
const missing = [];
for (const [file, names] of Object.entries(USED)) {
  const mod = await import(`../js/${file}`);
  for (const n of names) if (mod[n] === undefined) missing.push(`${file}: ${n}`);
}
check('Alle von der Messung benutzten Funktionen und Werte sind da', !missing.length, missing.join(', '));

// Aufruf und Ergebnis wie in record.mjs: viewData(data, null, spread, { obs, hires, mos }) -> { today, shown }
{
  const now = Math.floor(Date.now() / 1000), raw = createRequire(import.meta.url)('./mock.cjs').forecast(52.52, 13.41, 'normal', now);
  const d = { elevation: 40, ...normalizeForecast(raw) };
  const obs = { t: now - 600, temp: d.current.temp + 4, station: 'X', km: 1, height: 40 };
  const mos = { station: 'Y', km: 1, height: 40, temps: new Map(d.hourly.time.map((t, k) => [t, d.hourly.temp[k] + 2])) };
  const { today, shown } = viewData(d, null, null, { obs, hires: null, mos }, now);
  check('viewData nennt die Anpassungen (stationAdj, mosmixAdj)', !!today.data.stationAdj && !!today.data.mosmixAdj);
  const DAILY = ['time', 'code', 'tmax', 'tmin', 'precip', 'popMax', 'snow', 'gustMax', 'windMax', 'sunshine'], HOURLY = ['time', 'code', 'temp', 'precip', 'pop', 'snow', 'cloud'];
  check('Tages- und Stundenwerte heißen wie bisher', [today.data, shown].every((x) => DAILY.every((k) => x.daily[k]?.length === shown.daily.time.length)
    && HOURLY.every((k) => x.hourly[k]?.length === shown.hourly.time.length)));
  check('today.data zeigt ab Tag 3 das einzelne Modell, nicht die Vorschau', d.daily.time.every((_, i) => i < MEDIAN_FROM_DAY
    || ['code', 'precip', 'popMax', 'snow'].every((k) => today.data.daily[k][i] === d.daily[k][i])));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nVertrag mit der Messung eingehalten');
process.exit(fail ? 1 : 0);
