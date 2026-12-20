// „Was zeigt die Karte?“ (Infoknopf unten rechts in der Radarkarte): Farben der Karte mit ihren Wörtern und Mengen,
// genau wie „Regen in X Minuten“ sie nennt, und was gemessen, hochgerechnet oder Modell ist. Alle Grenzen kommen aus
// der Konfiguration (Schwellen der Regenzeile, Farbskala der Karte) – so passen Sheet, Karte und Banner zusammen.
import { openSheet } from './sheet.js';
import { dbzColor, dbzToRate, rateToDbz } from './radar-tiles.js';
import { fmtNumShort } from './units.js';
import { WET_DBZ, RAIN_RATE, SNOW_RATE, SNOW_CM_PER_MM, RADAR_SPAN_MIN, RADAR_SURE_MIN } from './config/thresholds.js';
import { RADAR_THUNDER_DBZ, RADAR_RAIN } from './config/palette.js';

/** Menge lesbar: unter 10 mit einer Nachkommastelle (0,2 · 2,5 · 7,6), darüber ganz (36) */
const amount = (x) => fmtNumShort(x < 10 ? Math.round(x * 10) / 10 : Math.round(x));
const mid = (a, b) => (a + b) / 2;
const rgba = (c) => `rgba(${c.slice(0, 3).map(Math.round).join(',')},${c[3]})`;
const swatch = (dbz, snow) => `<span class="ri-sw" aria-hidden="true"><i style="background:${rgba(dbzColor(dbz, snow))}"></i></span>`;

/** Zeilen [dBZ für die Farbprobe, Wort, Menge] – Regen in mm/h, Schnee in cm Neuschnee je Stunde */
function rows() {
  const lo = RADAR_RAIN[0][0], top = RADAR_RAIN.at(-1)[0];
  const wet = dbzToRate(WET_DBZ), thunder = dbzToRate(RADAR_THUNDER_DBZ), cm = (mm) => mm * SNOW_CM_PER_MM;
  const r1 = rateToDbz(RAIN_RATE.moderate), r2 = rateToDbz(RAIN_RATE.heavy);
  const s1 = rateToDbz(SNOW_RATE.moderate), s2 = rateToDbz(SNOW_RATE.heavy);
  const span = (a, b) => `${amount(a)}–${amount(b)}`;
  return {
    rain: [
      [mid(lo, WET_DBZ), 'Spuren (höchstens einzelne Tropfen)', `unter ${amount(wet)}`],
      [mid(WET_DBZ, r1), 'Leichter Regen', span(wet, RAIN_RATE.moderate)],
      [mid(r1, r2), 'Regen', span(RAIN_RATE.moderate, RAIN_RATE.heavy)],
      [mid(r2, RADAR_THUNDER_DBZ), 'Starker Regen', span(RAIN_RATE.heavy, thunder)],
      [mid(RADAR_THUNDER_DBZ, top), 'Gewitterkern, sehr starker Regen', `ab ${amount(thunder)}`],
    ],
    snow: [
      [mid(lo, WET_DBZ), 'Spuren (höchstens einzelne Flocken)', `unter ${amount(cm(wet))}`],
      [mid(WET_DBZ, s1), 'Leichter Schneefall', span(cm(wet), cm(SNOW_RATE.moderate))],
      [mid(s1, s2), 'Schneefall', span(cm(SNOW_RATE.moderate), cm(SNOW_RATE.heavy))],
      [mid(s2, top), 'Starker Schneefall', `ab ${amount(cm(SNOW_RATE.heavy))}`],
    ],
  };
}

const list = (items, snow) => `<ul class="ri-list">${items.map(([dbz, word, value]) =>
  `<li>${swatch(dbz, snow)}<span class="ri-word">${word}</span><span class="ri-val">${value}</span></li>`).join('')}</ul>`;
const head = (title, unit) => `<div class="ri-head"><h3 class="tile-title">${title}</h3><span>${unit}</span></div>`;

/** Inhalt des Sheets (ohne Browser testbar) */
export function radarInfoHtml() {
  const { rain, snow } = rows();
  return `${head('Regen', 'mm pro Stunde')}${list(rain, false)}
    ${head('Schnee', 'cm Neuschnee pro Stunde')}${list(snow, true)}
    ${head('Zeit', '')}
    <p class="ri-text"><strong>Radar</strong>: gemessen, die letzten ${RADAR_SPAN_MIN} Minuten bis zum neuesten Bild.
      <strong>Hochrechnung</strong>: wie es weiterzieht, für die nächsten ${RADAR_SPAN_MIN} Minuten; ab ${RADAR_SURE_MIN} Minuten „Prognose · unsicher“.
      <strong>Morgen</strong> und <strong>Wolken</strong>: aus dem Wettermodell.</p>`;
}

export function openRadarInfo() {
  openSheet({ title: 'Was zeigt die Karte?', render: (body) => { body.innerHTML = radarInfoHtml(); } });
}
