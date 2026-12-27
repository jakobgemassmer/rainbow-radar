// „Was zeigt die Karte?“ (Infoknopf unten rechts in der Radarkarte): Farben der Karte mit ihren Wörtern und Mengen,
// genau wie „Regen in X Minuten“ sie nennt. Alle Grenzen kommen aus der Konfiguration (Schwellen der Regenzeile, Farbskala der Karte) – so passen Sheet, Karte und Banner zusammen.
import { openSheet } from './sheet.js';
import { mapSources } from './credits.js';
import { dbzColor, dbzToRate, rateToDbz } from './radar-tiles.js';
import { fmtNumShort } from './units.js';
import { WET_DBZ, RAIN_RATE, SNOW_RATE, SNOW_CM_PER_MM } from './config/thresholds.js';
import { RADAR_THUNDER_DBZ, RADAR_RAIN, RADAR_LEGEND } from './config/palette.js';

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
      [mid(lo, WET_DBZ), 'Niesel (max. einzelne Tropfen)', `unter ${amount(wet)}`],
      [mid(WET_DBZ, r1), 'Leichter Regen', span(wet, RAIN_RATE.moderate)],
      [mid(r1, r2), 'Regen', span(RAIN_RATE.moderate, RAIN_RATE.heavy)],
      [mid(r2, RADAR_THUNDER_DBZ), 'Starker Regen', span(RAIN_RATE.heavy, thunder)],
      [mid(RADAR_THUNDER_DBZ, top), 'Gewitterkern, sehr starker Regen', `ab ${amount(thunder)}`],
    ],
    snow: [
      [mid(lo, WET_DBZ), 'Griesel (max. einzelne Flocken)', `unter ${amount(cm(wet))}`],
      [mid(WET_DBZ, s1), 'Leichter Schneefall', span(cm(wet), cm(SNOW_RATE.moderate))],
      [mid(s1, s2), 'Schneefall', span(cm(SNOW_RATE.moderate), cm(SNOW_RATE.heavy))],
      [mid(s2, top), 'Starker Schneefall', `ab ${amount(cm(SNOW_RATE.heavy))}`],
    ],
  };
}

/** Legende unten rechts in der Karte: Niesel/Griesel, leicht, mittel, stark als gleich breite Stufen in den Farben des Infoblatts */
export function legendBar(snow) {
  const steps = rows()[snow ? 'snow' : 'rain'].slice(0, 4);
  return `<span class="scale-bar">${steps.map(([dbz]) => {
    const c = dbzColor(dbz, snow);
    return `<i style="background:${rgba([...c.slice(0, 3), Math.max(RADAR_LEGEND.minAlpha, c[3])])}"></i>`;
  }).join('')}</span>`;
}

const list = (items, snow) => `<ul class="ri-list">${items.map(([dbz, word, value]) =>
  `<li>${swatch(dbz, snow)}<span class="ri-word">${word}</span><span class="ri-val">${value}</span></li>`).join('')}</ul>`;
const head = (title, unit) => `<div class="ri-head"><h3 class="tile-title">${title}</h3><span>${unit}</span></div>`;

/** Inhalt des Sheets (ohne Browser testbar) */
export function radarInfoHtml() {
  const { rain, snow } = rows();
  return `${head('Regen', 'mm pro Stunde')}${list(rain, false)}
    ${head('Schnee', 'cm Neuschnee pro Stunde')}${list(snow, true)}
    <p class="ri-src">${mapSources()}</p>`;
}

/** Bricht der Text des Elements um? (verschiedene Unterkanten seiner Textstücke) */
function wraps(e) {
  const r = document.createRange();
  r.selectNodeContents(e);
  return new Set([...r.getClientRects()].map((x) => Math.round(x.bottom))).size > 1;
}

/** Jede Zeile einzeilig, auch mit breiter Systemschrift: so lange eine Stufe kleiner, bis nichts mehr umbricht */
function fitRows(box) {
  for (const step of ['ri-tight', 'ri-tighter']) {
    if (![...box.querySelectorAll('.ri-word')].some(wraps)) return;
    box.classList.add(step);
  }
}

/** Infoblatt der Karte; dwdDown: der DWD-Radar fehlt gerade (oben ein Hinweis, dass RainViewer einspringt) */
export function openRadarInfo({ dwdDown = false } = {}) {
  const notice = dwdDown ? '<p class="ri-notice"><span><b>DWD-Radar gerade nicht erreichbar</b>Radar von RainViewer (gröber)</span></p>' : '';
  openSheet({ title: 'Was zeigt die Karte?', render: (body) => {
    body.innerHTML = `<div class="ri">${notice}${radarInfoHtml()}</div>`;
    requestAnimationFrame(() => fitRows(body.firstElementChild));
  } });
}
