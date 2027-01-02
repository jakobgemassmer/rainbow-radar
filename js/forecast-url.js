// Abruf der Vorhersage bei Open-Meteo: welche Werte und die Adresse. Eigene Datei ohne Browser-Teile, weil auch der
// Server sie benutzt (cloudflare/vorrat.js): Beide fragen so dasselbe ab.
import { FORECAST_URL, FORECAST_DAYS, M15_PAST_H, M15_AHEAD_H } from './config/sources.js';
import { coord } from './util.js';

export const CURRENT = ['temperature_2m', 'relative_humidity_2m', 'dew_point_2m', 'apparent_temperature', 'is_day', 'precipitation',
  'weather_code', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid', 'pressure_msl', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'visibility'];
export const HOURLY = ['temperature_2m', 'apparent_temperature', 'relative_humidity_2m', 'dew_point_2m',
  'precipitation_probability', 'precipitation', 'snowfall', 'weather_code', 'pressure_msl', 'cloud_cover', 'cloud_cover_low', 'cloud_cover_mid',
  'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'uv_index', 'is_day', 'sunshine_duration', 'visibility'];
/** Viertelstunden: Sonnenschein für die Sonnenkachel (heute seit Aufgang bis Ende morgen) */
export const MINUTELY_15 = ['sunshine_duration'];
export const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'apparent_temperature_max',
  'apparent_temperature_min', 'sunrise', 'sunset', 'sunshine_duration', 'uv_index_max',
  'precipitation_sum', 'precipitation_hours', 'precipitation_probability_max', 'snowfall_sum',
  'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant'];

const QUARTERS_PER_H = 4;

export function forecastUrl(lat, lon) {
  const p = new URLSearchParams({
    latitude: coord(lat),
    longitude: coord(lon),
    current: CURRENT.join(','),
    hourly: HOURLY.join(','),
    daily: DAILY.join(','),
    timezone: 'auto',
    timeformat: 'unixtime',
    forecast_days: String(FORECAST_DAYS),
    minutely_15: MINUTELY_15.join(','),
    past_minutely_15: String(M15_PAST_H * QUARTERS_PER_H),     // heute ab Sonnenaufgang
    forecast_minutely_15: String(M15_AHEAD_H * QUARTERS_PER_H), // bis Ende morgen
    wind_speed_unit: 'kmh',
  });
  return `${FORECAST_URL}?${p}`;
}
