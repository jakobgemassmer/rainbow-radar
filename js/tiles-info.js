// Unterseite „Was die Kacheln zeigen“ in den Einstellungen (js/ui-settings.js): für welche Zeit jede Kachel in „Heute“ gilt, als Balken über
// heute und morgen. Ändert sich der Zeitraum einer Kachel (js/ui-tiles.js), gehört es auch hierher.
import { HOUR_COUNT } from './config/display.js';
import { RADAR_SPAN_MIN, TWILIGHT_MIN } from './config/thresholds.js';

const DAY_H = 24, SPAN_H = 2 * DAY_H; // die Leiste reicht über heute und morgen
/** Zeiträume in Stunden seit 0 Uhr (now: jetzt): [von, bis, für Vorleseprogramme]; ein Punkt, wo von = bis */
const SPANS = {
  now: (now) => [now, now, 'jetzt'],
  rain: (now) => [now, now + RADAR_SPAN_MIN / 60, `die nächsten ${RADAR_SPAN_MIN} Minuten`],
  next: (now) => [now, now + HOUR_COUNT - 1, `die nächsten ${HOUR_COUNT - 1} Stunden`],
  course: (now) => [0, now + HOUR_COUNT - 1, `von 0 Uhr bis in ${HOUR_COUNT - 1} Stunden`],
  today: () => [0, DAY_H, 'heute von 0 bis 24 Uhr'],
  tomorrow: () => [DAY_H, SPAN_H, 'abends morgen'],
};
/** [Kachel, Vorderseite, Rückseite, abends] */
const TILES = [
  ['Wetterkopf', 'course'], ['Regensatz', 'rain'], ['Nächste Stunden', 'next'], ['Diagramm', 'course'], ['Niederschlag', 'next', 'today'],
  ['Wind', 'now', 'today'], ['Sichtweite', 'now', 'today'], ['Luftfeuchtigkeit', 'now', 'today'], ['Luftqualität', 'now', 'today'],
  ['Luftdruck', 'now'], ['Mond', 'now'], ['UV', 'now', 'today', 'tomorrow'], ['Sonne', 'today', '', 'tomorrow'], ['Pollen', 'today', '', 'tomorrow'],
];
const pos = (h) => `${+((Math.min(h, SPAN_H) / SPAN_H) * 100).toFixed(2)}%`;

/** at: Uhrzeit für die Linie „Jetzt“ (die des Geräts, die Seite gilt für alle Orte) */
export function tilesInfoHtml(at = new Date()) {
  const now = at.getHours() + at.getMinutes() / 60;
  const bar = (cls, span, text = '') => {
    if (!span) return '';
    const [from, to] = SPANS[span](now);
    return `<i class="${cls}${from === to ? ' ti-dot' : ''}" style="left:${pos(from)};width:${pos(to - from)}">${text}</i>`;
  };
  const row = ([name, front, back, eve]) => {
    const said = [front, back, eve].map((x, i) => x && `${i === 1 ? 'Rückseite ' : ''}${SPANS[x](now)[2]}`).filter(Boolean).join(', ');
    return `<li class="ti-row${back ? ' ti-two' : ''}"><span class="ti-name">${name}<span class="sr-only">: ${said}</span></span>
      <div class="ti-track" aria-hidden="true">${bar('ti-front', front)}${bar('ti-back', back)}${bar('ti-eve', eve, '<b>Morgen</b>')}</div></li>`;
  };
  return `<div class="set"><p class="set-lead">Zeitraum der Kacheln in „Heute“</p>
    <div class="group"><div class="ti"><div class="ti-fig" style="--now:${pos(now)}">
      <p class="ti-key"><span><i class="ti-front"></i>Vorderseite</span><span><i class="ti-back"></i>Rückseite</span><span><i class="ti-eve"></i>Morgen (ab ${TWILIGHT_MIN} Min. nach Sonnenuntergang)</span></p>
      <div class="ti-axis" aria-hidden="true"><div><b>Jetzt</b><span>0 Uhr</span><span>Morgen</span></div></div>
      <ul>${TILES.map(row).join('')}</ul>
    </div></div></div>
    <h3 class="group-title">Tag in der Vorschau</h3>
    <div class="group"><div class="set-text"><p>Die Kacheln gelten für den ganzen Tag, von 0 bis 24 Uhr, die Bewölkung bei Tageslicht. Beim heutigen Tag zählen Niederschlag und Bewölkung erst ab jetzt.</p></div></div></div>`;
}
