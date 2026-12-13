// Schwellenwerte für die BERECHNETEN (nicht amtlichen) Hinweise.
// Grundlage: Stundenwerte von Open-Meteo für die nächsten 48 Stunden.
// Stufen: 2 = markant (orange), 3 = schwer (rot). Stufe 1 (gering) gibt es bei
// berechneten Hinweisen bewusst nicht – zu häufig, zu wenig aussagekräftig.
// Orientierung an den Warnkriterien des Deutschen Wetterdienstes (DWD), vereinfacht.
// Die Schwellen für Niederschlag (Starkregen, Schnee, Gewitterregen, Glätte) stehen in js/thresholds.js.
import { WARN_RAIN, WARN_SNOW, WARN_THUNDER_RAIN, WARN_ICE } from './thresholds.js';

export const WARN_HOURS = 48;

// Kleinste angezeigte Stufe – gilt für berechnete UND amtliche (DWD "Minor" = Stufe 1 entfällt)
export const MIN_LEVEL = 2;

export const WARN_CONFIG = {
  // Windböen in km/h (wind_gusts_10m)
  gust: [
    { min: 75, level: 2, title: 'Sturmböen' },          // DWD: Sturmböen / schwere Sturmböen
    { min: 100, level: 3, title: 'Orkanartige Böen' },  // DWD: orkanartige Böen ab ~103 km/h
  ],

  // Frost: Lufttemperatur in °C (temperature_2m)
  frost: [
    { max: -10, level: 2, title: 'Strenger Frost' },
    { max: -20, level: 3, title: 'Extremer Frost' },
  ],

  // Glätte (Schwellen in js/thresholds.js); Wettercodes für gefrierenden Regen/Niesel (56, 57, 66, 67) => immer Glatteis
  ice: { ...WARN_ICE, freezingCodes: [56, 57, 66, 67] },

  // Starkregen: Stundensumme (mm/h) bzw. 6-Stunden-Summe (mm)
  rain: WARN_RAIN,

  // Hitze: gefühlte Temperatur in °C (apparent_temperature), angelehnt an die DWD-Hitzewarnung
  heat: [
    { min: 35, level: 2, title: 'Starke Hitze' },
    { min: 38, level: 3, title: 'Extreme Hitze' },
  ],

  // Gewitter: nur mit Begleiterscheinung, wie beim DWD (ein einfaches Gewitter ist dort
  // nur Stufe 1 und wird daher nicht angezeigt). Wettercode 95 = Gewitter, 96/99 = mit Hagel.
  // Böen in km/h, Regen in mm/h (Modell-Stundenwerte glätten Gewitterschauer, daher 10 statt 15).
  thunder: {
    codes: [95, 96, 99],
    levels: [
      { gust: 65, rain: WARN_THUNDER_RAIN.strong, level: 2, title: 'Starkes Gewitter' },
      { gust: 100, rain: WARN_THUNDER_RAIN.severe, level: 3, title: 'Schweres Gewitter' },
    ],
    hail: { 96: { level: 2, title: 'Gewitter mit Hagel' }, 99: { level: 3, title: 'Schweres Gewitter mit Hagel' } },
  },

  // Schnee: Neuschnee in cm (snowfall) über 12 Stunden
  snow: WARN_SNOW,
};
