// Ein Satz je Tag für die Tagesliste der Vorschau: wann es regnet oder schneit, sonst wie der Himmel ist. Er liest dieselben
// Abschnitte und Symbole wie das Tagesdetail (js/days.js: daySegments), erfindet also nichts dazu.
import { WET_CODES, MIXED_CODES, SNOW_CODES, DRIZZLE_CODES, MOSTLY_CLOUDY, WMO, isThunder, isFreezing, wxText } from './weathercodes.js';
import { isPrecipCode } from './wx.js';

const HEAVY = new Set([65, 82, 75, 86]);
const isWet = (s) => !!s?.agg && !s.past && (WET_CODES.has(s.agg.code) || isThunder(s.agg.code));

/** Was in den nassen Abschnitten fällt */
function word(codes) {
  if (codes.some(isThunder)) return 'Gewitter';
  if (codes.some(isFreezing)) return 'Eisregen';
  const snow = codes.filter((c) => SNOW_CODES.has(c)).length;
  if (codes.some((c) => MIXED_CODES.has(c)) || (snow && snow < codes.length)) return 'Schneeregen';
  if (snow) return codes.some((c) => HEAVY.has(c)) ? 'starker Schneefall' : 'Schnee';
  return codes.some((c) => HEAVY.has(c)) ? 'starker Regen' : codes.every((c) => DRIZZLE_CODES.has(c)) ? 'Nieselregen' : 'Regen';
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Himmel an trockenen Tagen, wie im Wetterkopf (js/day-text.js) */
const SKY = { [WMO.partly]: 'Sonne und Wolken', [MOSTLY_CLOUDY]: 'Viele Wolken' };

/**
 * @param segs  Abschnitte des Tages: Nacht, Vormittag, Nachmittag, Abend (daySegments)
 * @param code  Symbol des Tages (daily.code)
 */
export function dayPhrase(segs, code) {
  const [n, v, m, a] = segs.map(isWet), codes = segs.filter(isWet).map((s) => s.agg.code);
  if (!codes.length) return isPrecipCode(code) && WET_CODES.has(code) ? `${cap(word([code]))}, Uhrzeit offen` : SKY[code] ?? wxText(code);
  const w = word(v || m || a ? segs.slice(1).filter(isWet).map((s) => s.agg.code) : codes);
  if (v && m && a) return `Ganztags ${w}`;
  if (v && m) return `Tagsüber ${w}`;
  if (m && a) return `Ab mittags ${w}`;
  if (v && a) return `${cap(w)}, mittags Pause`;
  if (v) return `Vormittags ${w}`;
  if (m) return `Nachmittags ${w}`;
  if (a) return `Abends ${w}`;
  return n ? `Nur nachts ${w}` : wxText(code);
}
