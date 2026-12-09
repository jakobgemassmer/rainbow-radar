// WMO-Wettercodes (Open-Meteo) -> deutscher Text + Icon-Schlüssel

/** Eigene Codes „Vereinzelt …“ (nicht WMO) */
export const FEW = { drizzle: 151, rain: 161, snow: 171 };

const T = {
  0: ['Sonnig', 'Klar'],
  1: ['Überwiegend sonnig', 'Überwiegend klar'],
  2: ['Teilweise bewölkt'],
  3: ['Bedeckt'],
  45: ['Nebel'],
  48: ['Gefrierender Nebel'],
  // Bewusst wenige Abstufungen: seltene Zwischenstufen werden der nächsten Hauptstufe zugeordnet
  51: ['Nieselregen'],
  53: ['Nieselregen'],
  55: ['Nieselregen'],
  56: ['Gefrierender Nieselregen'],
  57: ['Gefrierender Nieselregen'],
  61: ['Leichter Regen'],
  63: ['Regen'],
  65: ['Starker Regen'],
  66: ['Gefrierender Regen'],
  67: ['Gefrierender Regen'],
  71: ['Leichter Schneefall'],
  73: ['Schneefall'],
  75: ['Starker Schneefall'],
  77: ['Leichter Schneefall'], // Schneegriesel
  80: ['Leichte Regenschauer'],
  81: ['Regenschauer'],
  82: ['Heftige Regenschauer'],
  85: ['Leichte Schneeschauer'],
  86: ['Starke Schneeschauer'],
  95: ['Gewitter'],
  // Eigene Codes (nicht WMO), nur für „jetzt“: Radar und Modell uneins, ein paar Tropfen möglich (js/rain-soon.js)
  151: ['Vereinzelt Nieselregen'],
  161: ['Vereinzelt Regen'],
  171: ['Vereinzelt Schnee'],
  96: ['Gewitter mit Hagel'],
  99: ['Schweres Gewitter mit Hagel'],
};

export function wxText(code, isDay = true) {
  const t = T[code];
  if (!t) return 'Unbekannt';
  return !isDay && t[1] ? t[1] : t[0];
}

export function wxIconKey(code, isDay = true) {
  const dn = isDay ? 'day' : 'night';
  switch (code) {
    case 0: return `clear-${dn}`;
    case 1: return `mostly-clear-${dn}`;
    case 2: return `partly-${dn}`;
    case 3: return 'cloudy';
    case 45: return 'fog';
    case 48: return 'fog-freezing';
    case 51: case 53: case 55: return 'drizzle';
    case 56: case 57: case 66: case 67: return 'sleet';
    case 61: return 'rain-light';
    case 63: return 'rain';
    case 65: case 82: return 'heavy-rain';
    case 71: case 77: return 'snow-light';
    case 73: return 'snow';
    case 75: return 'heavy-snow';
    case 80: return `showers-light-${dn}`;
    case 81: return `showers-${dn}`;
    case 85: return `snow-showers-${dn}`;
    case 86: return 'heavy-snow-showers';
    case 95: return 'thunder';
    case 96: return 'thunder-hail';
    case 99: return 'thunder-hail-heavy';
    case 151: return 'few-drizzle';
    case 161: return 'few-rain';
    case 171: return 'few-snow';
    default: return 'unknown';
  }
}

/** Grobe Himmelsstimmung für den dezenten Hintergrundton */
export function skyClass(code, isDay) {
  if (code == null) return 'sky-none';
  const n = isDay ? '' : '-night';
  if (code === 151 || code === 161) return 'sky-cloud' + n;
  if (code === 171) return 'sky-snow' + n;
  if (code <= 1) return 'sky-clear' + n;
  if (code <= 3 || code === 45 || code === 48) return 'sky-cloud' + n;
  if (code >= 95) return 'sky-storm' + n;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'sky-snow' + n;
  return 'sky-rain' + n;
}
