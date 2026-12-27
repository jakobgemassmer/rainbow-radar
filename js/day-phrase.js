// Ein Satz je Tag für die Tagesliste der Vorschau: wann es regnet oder schneit, sonst wie der Himmel ist. Er liest dieselben
// Abschnitte und Symbole wie das Tagesdetail (js/days.js: daySegments), erfindet also nichts dazu.
import { WET_CODES, SNOW_CODES, DRIZZLE_CODES, FEW_CODES, CLOUD_CODES, isThunder, wxText } from './weathercodes.js';
import { codeSort } from './wx.js';
import { RAIN_WORDS, SKY_WORDS } from './config/display.js';

const HEAVY = new Set([65, 82, 75, 86]);
const isWet = (s) => !!s?.agg && !s.past && (WET_CODES.has(s.agg.code) || isThunder(s.agg.code));

/** Was fällt, in Worten: die Art aus dem Symbol des Tages (nur nachts: des Abschnitts Nacht), „stark“ aus den nassen Abschnitten codes */
function word(symbol, codes) {
  const sort = codeSort(symbol), snow = sort === 'snow';
  if ((snow || sort === 'rain') && codes.some((c) => HEAVY.has(c) && SNOW_CODES.has(c) === snow)) return snow ? 'starker Schneefall' : 'starker Regen';
  return RAIN_WORDS[DRIZZLE_CODES.has(symbol) && sort === 'rain' ? 'drizzle' : sort];
}
const cap = (s) => s[0].toUpperCase() + s.slice(1);

/** Himmel an trockenen Tagen: das Symbol in Worten */
const sky = (code) => SKY_WORDS[CLOUD_CODES.indexOf(code)]?.row ?? wxText(code);

/**
 * @param segs  Abschnitte des Tages: Nacht, Vormittag, Nachmittag, Abend (daySegments)
 * @param code  Symbol des Tages (daily.code)
 */
export function dayPhrase(segs, code) {
  const [n, v, m, a] = segs.map(isWet), codes = segs.filter(isWet).map((s) => s.agg.code);
  if (!codes.length) return WET_CODES.has(code) ? `${cap(word(code, []))}, Uhrzeit offen` : sky(code);
  const w = word(codeSort(code) && !FEW_CODES.has(code) ? code : codes[0], v || m || a ? segs.slice(1).filter(isWet).map((s) => s.agg.code) : codes);
  if (v && m && a) return `Ganztags ${w}`;
  if (v && m) return `Tagsüber ${w}`;
  if (m && a) return `Ab mittags ${w}`;
  if (v && a) return `${cap(w)}, mittags Pause`;
  if (v) return `Vormittags ${w}`;
  if (m) return `Nachmittags ${w}`;
  if (a) return `Abends ${w}`;
  return n ? `Nur nachts ${w}` : wxText(code);
}
