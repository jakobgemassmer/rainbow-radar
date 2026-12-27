// Simulierte API-Antworten im Format von Open-Meteo / Nominatim für die E2E-Tests.
// Deterministisch, mit echter Zeitzonen-Logik (Intl), damit Ortszeiten prüfbar sind.

const PLACES = [
  { id: 2950159, name: 'Berlin', latitude: 52.52437, longitude: 13.41053, country: 'Deutschland', country_code: 'DE', admin1: 'Land Berlin', timezone: 'Europe/Berlin' },
  { id: 1850147, name: 'Tokio', latitude: 35.6895, longitude: 139.69171, country: 'Japan', country_code: 'JP', admin1: 'Tokio', timezone: 'Asia/Tokyo' },
  { id: 5368361, name: 'Los Angeles', latitude: 34.05223, longitude: -118.24368, country: 'Vereinigte Staaten', country_code: 'US', admin1: 'Kalifornien', timezone: 'America/Los_Angeles' },
  { id: 2147714, name: 'Sydney', latitude: -33.86785, longitude: 151.20732, country: 'Australien', country_code: 'AU', admin1: 'New South Wales', timezone: 'Australia/Sydney' },
  { id: 2867714, name: 'München', latitude: 48.13743, longitude: 11.57549, country: 'Deutschland', country_code: 'DE', admin1: 'Bayern', admin3: 'Kreisfreie Stadt München', admin4: 'München', timezone: 'Europe/Berlin' },
];
/** Zweites München: nur in der Suche */
const NAMESAKE = { id: 2867713, name: 'München', latitude: 48.66, longitude: 13.47, country: 'Deutschland', country_code: 'DE', admin1: 'Bayern', admin3: 'Landkreis Passau', admin4: 'Hutthurm, Markt', timezone: 'Europe/Berlin' };

function tzFor(lat, lon) {
  let best = null, bd = Infinity;
  for (const p of PLACES) {
    const d = Math.hypot(p.latitude - lat, p.longitude - lon);
    if (d < bd) { bd = d; best = p; }
  }
  return bd < 3 ? best.timezone : 'UTC';
}

function offsetSec(ts, tz) {
  const s = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
    .formatToParts(new Date(ts * 1000)).find((p) => p.type === 'timeZoneName').value; // "GMT+09:00"
  const m = s.match(/GMT([+-])(\d{2}):?(\d{2})?/);
  if (!m) return 0;
  return (m[1] === '-' ? -1 : 1) * (+m[2] * 3600 + +(m[3] || 0) * 60);
}

// Viertelstunden (18 h zurück, 48 h voraus): Sonne nach Wetter der Stunde, bei Wolkenlücken wechselnd
function quarters(H, mid, nowTs) {
  const PAT = { 0: [1, 1, 1, 1], 1: [1, 1, 0.4, 1], 2: [0.8, 0, 0.5, 0] };
  const t0 = Math.floor((nowTs - 18 * 3600) / 900) * 900;
  const time = [], sunshine_duration = [];
  for (let k = 0; k < 264; k++) {
    const t = t0 + k * 900;
    const hi = Math.floor((t - 1 - mid) / 3600) + 1; // Stunde, deren Wert dieses Viertel enthält
    const code = H.weather_code[Math.max(0, Math.min(H.weather_code.length - 1, hi))];
    const dd = Math.floor((t - 1 - mid) / 86400), rise = mid + dd * 86400 + 7 * 3600 + 12 * 60, set = rise + 9.6 * 3600;
    const light = Math.max(0, Math.min(t, set) - Math.max(t - 900, rise));
    const q = ((Math.floor((t - 1) / 900) % 4) + 4) % 4;
    time.push(t);
    sunshine_duration.push(Math.round(light * (PAT[code]?.[q] ?? 0)));
  }
  return { time, sunshine_duration };
}

function localMidnight(nowTs, tz) {
  const off = offsetSec(nowTs, tz);
  const local = nowTs + off;
  return local - (local % 86400) - off;
}

/** scenario: 'normal' | 'storm' | 'frost' | 'heat' | 'snow' | 'thunder' | 'gaps' (lückenhafte Antwort) */
function forecast(lat, lon, scenario = 'normal', nowTs = Math.floor(Date.now() / 1000)) {
  const tz = tzFor(lat, lon);
  const mid = localMidnight(nowTs, tz);
  const off = offsetSec(nowTs, tz);
  const N = 14 * 24;
  const base = 22 - Math.abs(lat) * 0.3 + (scenario === 'heat' ? 16 : scenario === 'frost' || scenario === 'snow' ? -14 : 0);
  const H = { time: [], temperature_2m: [], apparent_temperature: [], relative_humidity_2m: [], dew_point_2m: [],
    precipitation_probability: [], precipitation: [], snowfall: [], weather_code: [], pressure_msl: [], cloud_cover: [],
    wind_speed_10m: [], wind_direction_10m: [], wind_gusts_10m: [], uv_index: [], is_day: [], sunshine_duration: [], visibility: [] };
  for (let i = 0; i < N; i++) {
    const t = mid + i * 3600;
    const hr = i % 24, day = Math.floor(i / 24);
    const temp = base + 6 * Math.sin(((hr - 9) / 24) * 2 * Math.PI) + 3 * Math.sin(day / 2.3);
    const wetPhase = Math.sin(i / 7 + lat) > 0.55 || (day % 5 === 2 && hr >= 13 && hr <= 18);
    let code = wetPhase ? (day % 3 === 0 ? 63 : 61) : [0, 1, 2, 3][(i + day) % 4];
    let precip = wetPhase ? +(0.3 + ((i * 7) % 10) / 4).toFixed(1) : 0;
    let snow = 0, gust = 18 + 10 * Math.abs(Math.sin(i / 5)), wind = gust * 0.55;
    if (scenario === 'storm' && t >= nowTs + 2 * 3600 && t <= nowTs + 8 * 3600) { gust = 95; wind = 60; }
    if (scenario === 'thunder' && day <= 1 && hr >= 15 && hr <= 18) { code = 95; precip = 6; gust = 70; }
    if (scenario === 'snow' && wetPhase) { code = 73; snow = 1.4; }
    if (scenario === 'frost' && i < 48) { code = hr % 6 === 0 ? 61 : 3; precip = hr % 6 === 0 ? 0.4 : 0; }
    const dew = temp - (wetPhase ? 1 : 6);
    const isDay = hr >= 7 && hr < 17 ? 1 : 0;
    H.time.push(t);
    H.temperature_2m.push(+temp.toFixed(1));
    H.apparent_temperature.push(+(temp - wind / 12).toFixed(1));
    H.relative_humidity_2m.push(wetPhase ? 94 : 62);
    H.dew_point_2m.push(+dew.toFixed(1));
    H.precipitation_probability.push(wetPhase ? 80 : (i * 13) % 30);
    H.precipitation.push(precip);
    H.snowfall.push(snow);
    H.weather_code.push(code);
    H.pressure_msl.push(+(1013 + 6 * Math.sin(i / 30)).toFixed(1));
    H.cloud_cover.push(code >= 3 ? 100 : code * 20);
    H.wind_speed_10m.push(+wind.toFixed(1));
    H.wind_direction_10m.push((200 + i * 3) % 360);
    H.wind_gusts_10m.push(+gust.toFixed(1));
    H.uv_index.push(isDay ? +(Math.max(0, 6 * Math.sin(((hr - 7) / 10) * Math.PI))).toFixed(2) : 0);
    H.visibility.push(wetPhase ? 3400 : 14000 + 600 * (i % 24));
    H.is_day.push(isDay);
    // Sonne der VORHERGEHENDEN Stunde (wie Open-Meteo), nur zwischen Auf- (7:12) und Untergang (16:48)
    const dd = Math.floor((t - 1 - mid) / 86400), rise = mid + dd * 86400 + 7 * 3600 + 12 * 60, set = rise + 9.6 * 3600;
    const light = Math.max(0, Math.min(t, set) - Math.max(t - 3600, rise));
    H.sunshine_duration.push(Math.round(light * ([1, 0.75, 0.4][code] ?? 0)));
  }
  const D = { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], apparent_temperature_max: [],
    apparent_temperature_min: [], sunrise: [], sunset: [], sunshine_duration: [], uv_index_max: [],
    precipitation_sum: [], precipitation_hours: [], precipitation_probability_max: [], snowfall_sum: [],
    wind_speed_10m_max: [], wind_gusts_10m_max: [], wind_direction_10m_dominant: [] };
  for (let d = 0; d < 14; d++) {
    const sl = (k) => H[k].slice(d * 24, d * 24 + 24);
    const sum = (a) => +a.reduce((x, y) => x + y, 0).toFixed(1);
    D.time.push(mid + d * 86400);
    D.weather_code.push(Math.max(...sl('weather_code')));
    D.temperature_2m_max.push(Math.max(...sl('temperature_2m')));
    D.temperature_2m_min.push(Math.min(...sl('temperature_2m')));
    D.apparent_temperature_max.push(Math.max(...sl('apparent_temperature')));
    D.apparent_temperature_min.push(Math.min(...sl('apparent_temperature')));
    D.sunrise.push(mid + d * 86400 + 7 * 3600 + 12 * 60);
    D.sunset.push(mid + d * 86400 + 16 * 3600 + 48 * 60);
    D.sunshine_duration.push(H.sunshine_duration.slice(d * 24 + 1, d * 24 + 25).reduce((x, y) => x + y, 0));
    D.uv_index_max.push(Math.max(...sl('uv_index')));
    D.precipitation_sum.push(sum(sl('precipitation')));
    D.precipitation_hours.push(sl('precipitation').filter((x) => x > 0).length);
    D.precipitation_probability_max.push(Math.max(...sl('precipitation_probability')));
    D.snowfall_sum.push(sum(sl('snowfall')));
    D.wind_speed_10m_max.push(Math.max(...sl('wind_speed_10m')));
    D.wind_gusts_10m_max.push(Math.max(...sl('wind_gusts_10m')));
    D.wind_direction_10m_dominant.push(240);
  }
  // Wie die echte API: letzter Tag ohne Tageswerte, die letzten Stunden fehlen
  for (const k of Object.keys(D)) if (k !== 'time') D[k][13] = null;
  for (const k of Object.keys(H)) if (k !== 'time') for (let i = N - 4; i < N; i++) H[k][i] = null;
  const ci = Math.min(N - 1, Math.floor((nowTs - mid) / 3600));
  const curT = nowTs - (nowTs % 900);
  if (scenario === 'gaps') {
    // lückenhafte Antwort: jede zweite Temperatur, kein Sonnenschein, keine Bewölkung, kein Wind, keine UV-Werte,
    // kein Auf-/Untergang (Polarnacht), keine Werte „jetzt“, keine Viertelstunden, nur drei Tage
    H.temperature_2m = H.temperature_2m.map((v, i) => (i % 2 ? null : v));
    for (const k of ['apparent_temperature', 'sunshine_duration', 'visibility', 'cloud_cover', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'uv_index', 'precipitation_probability', 'dew_point_2m', 'relative_humidity_2m', 'pressure_msl'])
      H[k] = H[k].map(() => null);
    for (const k of Object.keys(D)) D[k] = D[k].slice(0, 3);
    for (const k of ['sunrise', 'sunset', 'sunshine_duration', 'uv_index_max', 'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant', 'apparent_temperature_max', 'apparent_temperature_min'])
      D[k] = D[k].map(() => null);
    return { latitude: lat, longitude: lon, utc_offset_seconds: off, timezone: tz, hourly: H, daily: D };
  }
  return {
    latitude: lat, longitude: lon, generationtime_ms: 1, utc_offset_seconds: off, timezone: tz,
    timezone_abbreviation: '', elevation: 40,
    // Augenblickswerte weichen wie bei der echten API etwas von der Stundenspalte ab (andere Datenreihe)
    current: {
      time: curT, interval: 900,
      temperature_2m: H.temperature_2m[ci] == null ? null : H.temperature_2m[ci] + 1.6, relative_humidity_2m: H.relative_humidity_2m[ci],
      dew_point_2m: H.dew_point_2m[ci] == null ? null : H.dew_point_2m[ci] + 1.4,
      apparent_temperature: H.apparent_temperature[ci] == null ? null : H.apparent_temperature[ci] - 1.3, is_day: H.is_day[ci], precipitation: H.precipitation[ci],
      weather_code: H.weather_code[ci], cloud_cover: H.cloud_cover[ci] == null ? null : Math.max(0, H.cloud_cover[ci] - 8), pressure_msl: H.pressure_msl[ci],
      wind_speed_10m: H.wind_speed_10m[ci], wind_direction_10m: H.wind_direction_10m[ci],
      visibility: H.visibility[ci],
      wind_gusts_10m: H.wind_gusts_10m[ci] == null ? null : H.wind_gusts_10m[ci] + 7,
    },
    hourly: H,
    minutely_15: quarters(H, mid, nowTs),
    daily: D,
  };
}

function geocode(name) {
  const q = name.toLowerCase();
  const results = [...PLACES, NAMESAKE].filter((p) => p.name.toLowerCase().startsWith(q.slice(0, 3)));
  return results.length ? { results } : { generationtime_ms: 0.1 };
}

function reverse() {
  return { name: 'Potsdam', address: { city: 'Potsdam', state: 'Brandenburg', country: 'Deutschland', country_code: 'de' } };
}

/** Bright Sky /weather über 11 Tage ab gestern: gemessene und vorhergesagte Stunden; marks: Zeitpunkte mit 2 mm Regen und 0,4 mm Schnee */
function brightForecast(nowTs) {
  const iso = (t) => new Date(t * 1000).toISOString(), hour = Math.floor(nowTs / 3600) * 3600;
  const day0 = Math.floor((nowTs + 3600) / 86400) * 86400 - 3600; // 0 Uhr MEZ
  const marks = { rain: hour + 30 * 3600, snow: hour + 40 * 3600 }, weather = [];
  for (let t = day0 - 86400; t < day0 + 11 * 86400; t += 3600) {
    const wet = t === marks.rain ? ['rain', 2] : t === marks.snow ? ['snow', 0.4] : ['dry', 0], h = ((t + 3600) / 3600) % 24;
    weather.push({ timestamp: iso(t), source_id: t <= hour ? 1 : 2, condition: wet[0], precipitation: wet[1], precipitation_probability: t <= hour ? null : wet[1] ? 80 : 5,
      temperature: (t === marks.snow ? -2 : 4) + (h > 8 && h < 17 ? 1 : 0), dew_point: -3, relative_humidity: null, cloud_cover: 90, sunshine: h === 12 ? 30 : 0,
      pressure_msl: 1015, wind_speed: 12, wind_direction: 240, wind_gust_speed: 25 });
  }
  return { weather, marks, sources: [{ id: 1, observation_type: 'current', distance: 5600, height: 50, station_name: 'BERLIN-TEMPELHOF' },
    { id: 2, observation_type: 'forecast', distance: 700, height: 37, station_name: 'BERLIN-ALEX.' }, { id: 3, observation_type: 'forecast', distance: 9000, height: 40, station_name: 'FERN' }] };
}

module.exports = { brightForecast, forecast, geocode, reverse };

// Modellraster (Mehrfachkoordinaten) für die Radar-Prognose: ein Regenband, das nach Osten zieht
function grid(lats, lons, nowTs = Math.floor(Date.now() / 1000), past = 0) {
  const q0 = Math.floor(nowTs / 900) * 900, h0 = Math.floor(nowTs / 3600) * 3600 - past * 3600;
  return lats.map((la, i) => {
    const lo = lons[i];
    const band = (t) => {
      const center = 10 + ((t - nowTs) / 3600) * 0.8; // Längengrad des Bandes
      const d = Math.abs(lo - center);
      const moving = d < 1.5 ? Math.max(0, (1.5 - d) * 3) * (1 + 0.3 * Math.sin(la)) : 0;
      // dazu ein ortsfestes, leichtes Gebiet um Berlin (südlich von 52,8° Schnee, siehe snowfall)
      const still = la > 51.6 && la < 53.6 && lo > 11.5 && lo < 15.5 ? 1.2 : 0;
      return +Math.max(moving, still).toFixed(2);
    };
    const mt = Array.from({ length: 12 }, (_, k) => q0 + k * 900);
    const ht = Array.from({ length: 50 + past }, (_, k) => h0 + k * 3600);
    // Wolken: breites Band um den Regen, westlich davon aufgelockert
    const cloud = (t) => { const d = lo - (10 + ((t - nowTs) / 3600) * 0.8); return Math.round(Math.max(d < 0 ? 15 : 0, 100 - Math.abs(d) * (d < 0 ? 45 : 22))); };
    return {
      latitude: la, longitude: lo, utc_offset_seconds: 0, timezone: 'GMT',
      minutely_15: { time: mt, precipitation: mt.map((t) => +(band(t) / 4).toFixed(2)) },
      hourly: { time: ht, precipitation: ht.map((t) => band(t)), showers: ht.map((t) => +(band(t) * (la > 51 ? 0.8 : 0.2)).toFixed(2)),
        snowfall: ht.map((t) => (la < 52.8 ? +(band(t) * 0.7).toFixed(2) : 0)), // südlich Schnee
        wind_speed_700hPa: ht.map(() => 45), wind_direction_700hPa: ht.map(() => 250), cloud_cover: ht.map(cloud) },
    };
  });
}

function rainviewer(nowTs = Math.floor(Date.now() / 1000)) {
  const last = Math.floor(nowTs / 600) * 600;
  const past = Array.from({ length: 13 }, (_, k) => ({ time: last - (12 - k) * 600, path: `/v2/radar/mock${k}` }));
  return { version: '2.0', generated: nowTs, host: 'https://tilecache.rainviewer.com', radar: { past, nowcast: [] }, satellite: { infrared: [] } };
}

/** withWarning: true Glätte; 'wind' Sturmböen am Ort und, wie der DWD sie in den Bergen ausgibt, stärkere ab 1500 m (4921,26 Fuß); 'berg' nur diese */
function dwd(withWarning) {
  if (!withWarning) return { type: 'FeatureCollection', features: [] };
  const now = Date.now();
  const f = (ev, sev, grp, h0, h1) => ({ type: 'Feature', geometry: null, properties: {
    IDENTIFIER: `mock-${ev}`, EVENT: ev, SEVERITY: sev, EC_GROUP: grp, STATUS: 'Actual', MSGTYPE: 'Alert',
    ONSET: new Date(now + h0 * 3600e3).toISOString(), EXPIRES: new Date(now + h1 * 3600e3).toISOString(),
    HEADLINE: `Amtliche WARNUNG vor ${ev}`, DESCRIPTION: 'Es tritt Glätte auf.', INSTRUCTION: 'Hinweis auf: Rutschgefahr.',
    SENDERNAME: 'Deutscher Wetterdienst' } });
  const wind = (ev, sev, ft, gusts, h0, h1) => { const x = f(ev, sev, 'WIND', h0, h1); Object.assign(x.properties, { ALTITUDE: ft, PARAMETERNAME: 'gusts;wind direction', PARAMETERVALUE: `${gusts};west`, DESCRIPTION: `Es treten Böen mit ${gusts} auf.`, INSTRUCTION: '' }); return x; };
  const high = wind('SCHWERE STURMBÖEN', 'Severe', 4921.25985, '<100 [km/h]', -1, 30);
  if (withWarning === 'berg') return { type: 'FeatureCollection', features: [high] };
  if (withWarning === 'wind') return { type: 'FeatureCollection', features: [high, wind('STURMBÖEN', 'Moderate', 0, '60-70 [km/h]', -1, 30)] };
  // doppelt (mehrere Gemeinden) -> muss dedupliziert werden
  return { type: 'FeatureCollection', features: [f('GLÄTTE', 'Moderate', 'SLIPPERINESS', -1, 10), f('GLÄTTE', 'Moderate', 'SLIPPERINESS', -1, 10), f('FROST', 'Minor', 'FROST', -1, 10), f('NEBEL', 'Minor', 'FOG', 0, 5)] };
}

/** Mehrere Modelle (Parameter "models"): Abweichungen wachsen mit der Vorlaufzeit, Tag 4 besonders uneinig */
const SPREAD_MODELS = ['ecmwf_ifs025', 'gfs_seamless', 'icon_seamless', 'gem_seamless', 'jma_seamless', 'ukmo_seamless', 'meteofrance_seamless'];
function spread(lat, lon, scenario = 'normal', nowTs = Math.floor(Date.now() / 1000)) {
  const f = forecast(lat, lon, scenario, nowTs);
  const reach = [12, 13, 7, 10, 11, 7, 4]; // Tage je Modell
  const dev = (m, day) => (m - 3) * (0.25 + day * 0.22) * (day === 4 ? 2.2 : 1);
  const out = { latitude: f.latitude, longitude: f.longitude, timezone: f.timezone, utc_offset_seconds: f.utc_offset_seconds,
    hourly: { time: f.hourly.time }, daily: { time: f.daily.time } };
  SPREAD_MODELS.forEach((name, m) => {
    out.hourly[`temperature_2m_${name}`] = f.hourly.time.map((t, k) => {
      const day = Math.floor(k / 24);
      return day < reach[m] ? +(f.hourly.temperature_2m[k] + dev(m, day)).toFixed(1) : null;
    });
    out.daily[`temperature_2m_max_${name}`] = f.daily.time.map((_, d) => (d < reach[m] ? +(f.daily.temperature_2m_max[d] + dev(m, d)).toFixed(1) : null));
    out.daily[`temperature_2m_min_${name}`] = f.daily.time.map((_, d) => (d < reach[m] ? +(f.daily.temperature_2m_min[d] + dev(m, d) * 0.6).toFixed(1) : null));
    // Regentage: Mengen je Modell verschieden (alle ab 1 mm); übermorgen ein Hauch Niesel in einem Modell (unter 1 mm)
    out.daily[`precipitation_sum_${name}`] = f.daily.time.map((_, d) => (d < reach[m] ? ((d < 3 ? d === 1 : d === 4 ? m % 2 : (d + m) % 3 === 0) ? +(1.2 + m * 0.9).toFixed(1) : d === 2 && m === 0 ? 0.3 : 0) : null));
    // Stunden dazu: dort, wo die Vorhersage an diesem Tag Niederschlag hat, sonst nachmittags (Wert am Ende der Stunde)
    out.hourly[`precipitation_${name}`] = f.hourly.time.map((t, k) => {
      const day = Math.floor(k / 24), sum = out.daily[`precipitation_sum_${name}`][day];
      if (sum == null) return null;
      const own = Array.from({ length: 24 }, (_, h) => h).filter((h) => f.hourly.precipitation[day * 24 + h] > 0), hours = own.length ? own : [14, 15, 16];
      return hours.includes(k % 24) ? +(sum / hours.length).toFixed(2) : 0;
    });
  });
  return out;
}

/**
 * Ensemble (Parameter "models", ensemble-api): je Modell wenige Läufe (die App nimmt, was da ist). Temperatur um die
 * Vorhersage gestreut, Niederschlag dort, wo die Vorhersage welchen hat – je Lauf mal ja, mal nein (Anteil je nach Tag
 * verschieden, so gibt es Tage über und unter der Symbolschwelle). ICON-EPS reicht 7, MOGREPS-G 8 Tage.
 */
const ENSEMBLE = [['ecmwf_ifs025_ensemble', 15], ['dwd_icon_seamless_eps', 7], ['ncep_gefs_seamless', 14], ['gem_global_ensemble', 14], ['ukmo_global_ensemble_20km', 8]];
const MEMBERS = 5;
function ensemble(lat, lon, scenario = 'normal', nowTs = Math.floor(Date.now() / 1000)) {
  const f = forecast(lat, lon, scenario, nowTs);
  const out = { latitude: f.latitude, longitude: f.longitude, timezone: f.timezone, utc_offset_seconds: f.utc_offset_seconds, hourly: { time: f.hourly.time } };
  ENSEMBLE.forEach(([name, reach], j) => {
    for (let m = 0; m < MEMBERS; m++) {
      const sfx = `${m ? `_member${String(m).padStart(2, '0')}` : ''}_${name}`;
      const dev = (day) => (m - 2) * (0.3 + day * 0.2) + (j - 2) * 0.2;
      out.hourly[`temperature_2m${sfx}`] = f.hourly.time.map((t, k) => { const day = Math.floor(k / 24); return day < reach ? +(f.hourly.temperature_2m[k] + dev(day)).toFixed(1) : null; });
      // nass in (Tag + Lauf + Modell) % 5 < 3 Fällen, an Tag 3 (Index 3) nur in einem von fünf
      out.hourly[`precipitation${sfx}`] = f.hourly.time.map((t, k) => {
        const day = Math.floor(k / 24);
        if (day >= reach) return null;
        const wet = day === 3 ? (m + j) % 5 === 0 : (day + m + j) % 5 < 3;
        return wet ? +(f.hourly.precipitation[k] * (0.6 + m * 0.2)).toFixed(1) : 0;
      });
    }
  });
  return out;
}

module.exports.spread = spread;
module.exports.ensemble = ensemble;
module.exports.grid = grid;
module.exports.rainviewer = rainviewer;
module.exports.dwd = dwd;

// ---------- Radarkacheln (PNG) mit Regenbändern, die je Bild 6 px (Zoom 7) nach Osten ziehen ----------
const zlib = require('zlib');
function png(W, H, rgba) {
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) { raw[y * (W * 4 + 1)] = 0; rgba.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4); }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const RAIN_SPEED = 6; // Pixel (Zoom 7) je 10-min-Bild
function radarTile(k, z, tx, ty, N = 256) {
  const buf = Buffer.alloc(N * N * 4), sc = (2 ** (7 - z) * 256) / N; // N = 512: so fein wie 256 eine Stufe höher
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const X = (tx * N + x) * sc - k * RAIN_SPEED, Y = (ty * N + y) * sc;
    const u = (((X + 0.35 * Y) % 420) + 420) % 420;           // schräge Bänder, Abstand 420 px
    const w = 120 + 40 * Math.sin(Y / 37);                   // wechselnde Breite
    if (u > w) continue;
    const i = 1 - Math.abs(u - w / 2) / (w / 2) + 0.15 * Math.sin(X / 9) * Math.cos(Y / 11);
    const o = (y * N + x) * 4;
    // hinterer Teil jedes Bandes als Schnee (Schnee-Palette der Kacheln mit Option „snow“)
    const snow = u > w * 0.6;
    const c = snow ? (i > 0.5 ? [63, 127, 255] : [159, 223, 255])
      : i > 0.85 ? [255, 68, 0] : i > 0.65 ? [255, 238, 0] : i > 0.3 ? [0, 145, 202] : [136, 221, 238];
    buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = 255;
  }
  return png(N, N, buf);
}
module.exports.radarTile = radarTile;
/** Höhen (js/scene.js): um Garmisch Berge, um Westerland Meer, sonst flaches Land */
module.exports.elevation = (lats, lons) => lats.map((la, i) => (Math.abs(la - 47.5) < 0.2 && Math.abs(lons[i] - 11.1) < 0.3 ? 700 + 90 * i : Math.abs(la - 54.9) < 0.2 && Math.abs(lons[i] - 8.3) < 0.3 ? (i % 2 ? 0 : 4) : 40 + (i % 5)));

/** Satellitenbild (Farbbild am Tag, nie grau – gilt unabhängig von der Uhrzeit des Testlaufs als Tag): helle,
 *  gelblich-weiße Wolkenbänder über grünem Land, etwa 40 % bedeckt */
function satImage(W, H) {
  const buf = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = Math.sin(x / 23 + y / 41) + 0.6 * Math.sin(y / 17 - x / 53);
    const c = v > 0.35 ? [242, 236, 205] : v > 0.1 ? [175, 170, 140] : [72, 96, 52];
    const o = (y * W + x) * 4;
    buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = 255;
  }
  return png(W, H, buf);
}
module.exports.satImage = satImage;
/** WMS-Capabilities der Satellitenebene: neuestes Bild zur Zeit t (s) */
module.exports.satCaps = (t) => {
  const iso = (x) => new Date(x * 1000).toISOString();
  return `<?xml version="1.0"?><WMS_Capabilities><Capability><Layer><Layer queryable="1"><Name>Satellite</Name><Dimension name="time" default="current" units="ISO8601">${iso(t - 86400)}/${iso(t)}/PT3H</Dimension></Layer></Layer></Capability></WMS_Capabilities>`;
};
/** Höhenwind (700 hPa) an einem Punkt: 40 km/h aus West, stündlich um t (s) */
module.exports.wind = (t) => {
  const t0 = Math.floor(t / 3600) * 3600 - 6 * 3600, time = Array.from({ length: 13 }, (_, i) => t0 + i * 3600);
  return { latitude: 52, longitude: 13, hourly: { time, wind_speed_700hPa: time.map(() => 40), wind_direction_700hPa: time.map(() => 270) } };
};

/** Luftqualität (Open-Meteo Air Quality): EAQI „mäßig“ durch Ozon; Pollen heute Gräser mittel, Birke gering, Erle keine.
 *  Südlich von 30° N (außerhalb des europäischen Pollenmodells) fehlen die Pollenwerte. */
function airQuality(lat, lon, nowTs = Math.floor(Date.now() / 1000)) {
  const f = forecast(lat, lon, 'normal', nowTs);
  const off = f.utc_offset_seconds;
  const d0 = Math.floor((nowTs + off) / 86400) * 86400 - off;
  const time = Array.from({ length: 48 }, (_, i) => d0 + i * 3600);
  const curve = (peak) => time.map((t, i) => (lat < 30 ? null : +(peak * (0.4 + 0.6 * Math.sin(Math.PI * (i % 24) / 24))).toFixed(1)));
  return {
    latitude: lat, longitude: lon, timezone: f.timezone, utc_offset_seconds: off,
    current: { time: nowTs - (nowTs % 3600), european_aqi: 46, european_aqi_pm2_5: 31, european_aqi_pm10: 22, european_aqi_ozone: 46, european_aqi_nitrogen_dioxide: 12 },
    hourly: { time, european_aqi: time.map((t, i) => 30 + Math.round(16 * Math.sin((Math.PI * (i % 24)) / 24))), grass_pollen: curve(40), birch_pollen: curve(8), alder_pollen: curve(0), mugwort_pollen: curve(20), ragweed_pollen: curve(0), olive_pollen: curve(0) },
  };
}
module.exports.airQuality = airQuality;

// ---------- Klima: Archiv (Tageswerte) und Meerestemperatur ----------
// Jahresgang je nach Breite, Südhalbkugel gespiegelt; Niederschlag an jedem dritten Tag, im Winter
// bei Frost als Schnee. Meer nur an Küstenorten (Sydney, Los Angeles), sonst null wie bei Open-Meteo.
function seasonal(lat, iso) {
  const d = new Date(iso + 'T12:00:00Z');
  const doy = (d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5;
  const s = Math.cos(((doy - 200) / 365) * 2 * Math.PI) * (lat < 0 ? -1 : 1); // 1 = Hochsommer
  const mean = 26 - Math.abs(lat) * 0.32;
  return { s, mean, amp: Math.min(12, Math.abs(lat) * 0.2), doy };
}
function eachDay(start, end) {
  const out = [];
  for (let t = Date.parse(start + 'T00:00:00Z'); t <= Date.parse(end + 'T00:00:00Z'); t += 864e5) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
function archive(lat, lon, start, end) {
  const time = eachDay(start, end);
  const tmax = [], tmin = [], pr = [], sn = [], sun = [];
  time.forEach((iso, i) => {
    const { s, mean, amp } = seasonal(lat, iso);
    const year = +iso.slice(0, 4);
    const warm = year >= 2021 ? 1.2 : 0; // die letzten Jahre wärmer als das Mittel
    const hi = mean + amp * s + 4 + warm, lo = mean + amp * s - 4 + warm;
    const wet = i % 3 === 0 || (s < 0 && i % 5 === 0);
    const p = wet ? 4 + (i % 7) : i % 11 === 0 ? 0.5 : 0;
    tmax.push(+hi.toFixed(1)); tmin.push(+lo.toFixed(1));
    pr.push(p); sn.push(p && hi < 4 ? +(p * 0.7).toFixed(2) : 0);
    sun.push(Math.round((7 + 4 * s) * 3600 * (wet ? 0.4 : 1)));
  });
  return { latitude: lat, longitude: lon, timezone: 'GMT', daily_units: {}, daily: { time, temperature_2m_max: tmax, temperature_2m_min: tmin, precipitation_sum: pr, snowfall_sum: sn, sunshine_duration: sun } };
}
const COASTAL = (lat, lon) => (lat < -30 && lon > 150) || (lat > 30 && lat < 40 && lon < -110);
function marine(lat, lon, start, end) {
  const time = eachDay(start, end);
  const sea = time.map((iso) => {
    if (!COASTAL(lat, lon)) return null;
    const { s, mean } = seasonal(lat, iso);
    return +(mean - 2 + 4 * s).toFixed(1);
  });
  return { latitude: lat, longitude: lon, daily: { time, sea_surface_temperature_mean: sea } };
}
module.exports.archive = archive;
module.exports.marine = marine;

// ---------- DWD-Radar über Bright Sky (/radar): dieselben Regenbänder wie radarTile, auf dem DWD-Raster ----------
// Gemessen bis zum letzten 5-min-Takt (Lauf = Uhrzeit), danach Vorhersage dieses Laufs (Bänder ziehen weiter).
// Werte in 0,01 mm/5 min, gepackt wie bei Bright Sky (zlib, 2 Byte je Zelle, Base64). Schnee kennt der DWD nicht.
const DWD_G = { x0: 543196.83521776402, y0: 3622588.8619310018, a: 6378137, b: 6356752.3142451802, latTs: 60, lon0: 10, cell: 1000 };
const DWD_E = Math.sqrt(1 - (DWD_G.b / DWD_G.a) ** 2);
const dwdTsf = (phi) => Math.tan(Math.PI / 4 - phi / 2) / ((1 - DWD_E * Math.sin(phi)) / (1 + DWD_E * Math.sin(phi))) ** (DWD_E / 2);
const DWD_PC = DWD_G.latTs * Math.PI / 180;
const DWD_K = (DWD_G.a * Math.cos(DWD_PC)) / Math.sqrt(1 - DWD_E ** 2 * Math.sin(DWD_PC) ** 2) / dwdTsf(DWD_PC);
/** Zelle (Spalte, Zeile) -> [Breite, Länge] (Umkehrung von js/dwd-grid.js: toGrid) */
function dwdLatLon(col, row) {
  const X = col * DWD_G.cell - DWD_G.x0, Y = row * DWD_G.cell + DWD_G.y0;
  const t = Math.hypot(X, Y) / DWD_K;
  let phi = Math.PI / 2 - 2 * Math.atan(t);
  for (let k = 0; k < 6; k++) phi = Math.PI / 2 - 2 * Math.atan(t * ((1 - DWD_E * Math.sin(phi)) / (1 + DWD_E * Math.sin(phi))) ** (DWD_E / 2));
  return [phi * 180 / Math.PI, DWD_G.lon0 + Math.atan2(X, Y) * 180 / Math.PI];
}
const dwdPx = {}; // Ausschnitt -> Weltpixel (Zoom 7) je Zelle
function dwdRadar(bbox, from, to, nowTs = Math.floor(Date.now() / 1000)) {
  const [top, left, bottom, right] = bbox.split(',').map(Number);
  const W = right - left + 1, H = bottom - top + 1, n = W * H;
  let px = dwdPx[bbox];
  if (!px) {
    px = { X: new Float32Array(n), Y: new Float32Array(n), w: new Float32Array(n) };
    const world = 256 * 2 ** 7;
    for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
      const [lat, lon] = dwdLatLon(left + c, top + r), s = Math.sin(lat * Math.PI / 180), i = r * W + c;
      px.X[i] = (lon + 180) / 360 * world;
      px.Y[i] = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * world;
      px.w[i] = 120 + 40 * Math.sin(px.Y[i] / 37);
    }
    dwdPx[bbox] = px;
  }
  const last10 = Math.floor(nowTs / 600) * 600, measured = Math.floor(nowTs / 300) * 300;
  const iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
  const radar = [];
  for (let t = Math.ceil(from / 300) * 300; t <= to; t += 300) {
    if (t < measured - 6 * 3600 || t > measured + 2 * 3600) continue;
    const k = 12 - (last10 - t) / 600, v = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
      const X = px.X[i] - k * RAIN_SPEED, u = (((X + 0.35 * px.Y[i]) % 420) + 420) % 420, w = px.w[i];
      if (u > w) continue;
      const q = 1 - Math.abs(u - w / 2) / (w / 2);
      v[i] = Math.round((0.3 + 9 * q * q) / 0.12);
    }
    radar.push({ timestamp: iso(t), source: `RADOLAN::RV::${iso(Math.min(t, measured))}`, precipitation_5: zlib.deflateSync(Buffer.from(v.buffer)).toString('base64') });
  }
  return { radar, geometry: null, bbox: [top, left, bottom, right], latlon_position: null };
}
module.exports.dwdRadar = dwdRadar;

/** Dateien des Zweigs „data“ (js/daten.js): Berlin misst 30 °C und bekommt 30 °C vorhergesagt */
module.exports.daten = (path, now) => {
  const hour = Math.floor(now / 3600) * 3600, st = { id: '10384', name: 'BERLIN-TEMPELHOF', lat: 52.47, lon: 13.4, h: 48 };
  if (path === 'meta.json') {
    const all = [2, 3, 4, 5, 6, 7].map((z) => [z, [0, 2 ** z - 1, 0, 2 ** z - 1]]);
    return { v: 1, sat: { t: Math.floor((now - 3600) / 10800) * 10800, ranges: Object.fromEntries(all), tiles: 1 } };
  }
  if (path.startsWith('mosmix/')) return { issued: hour - 3600, t0: hour - 3600, stations: [{ ...st, temp: Array(72).fill(30) }] };
  if (path.startsWith('obs/')) return { t0: hour - 24 * 3600, step: 3600, stations: [{ ...st, temp: Array(25).fill(30), sun: Array(25).fill(30), cloud: Array(25).fill(50), rain: Array(25).fill(0) }] };
  return null;
};
