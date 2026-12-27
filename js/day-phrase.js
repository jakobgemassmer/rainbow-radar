// Ein Satz je Tag für die Tagesliste der Vorschau: wann es regnet oder schneit, sonst wie der Himmel ist. Was er sagt, steht in der
// Aussage des Tages (js/day-story.js), aus der auch Fazit und Tagesdetail lesen – hier ist nur die Form.
import { FEW_CODES, wxText } from './weathercodes.js';
import { codeSort, isPrecipCode } from './wx.js';
import { dayStory, rainWord, tellParts } from './day-story.js';
import { cap } from './util.js';

/** Satz zu Tag i: „Ganztags Regen, nachmittags Gewitter“, „Eher ab mittags Schauer“, „Nur nachts Schnee“, „Stark bewölkt“ */
export function dayPhrase(d, i) {
  const { code, rain, night } = dayStory(d, i);
  if (night) return `Nur nachts ${rainWord(rain.all)}`;
  if (rain && !FEW_CODES.has(code)) return cap(tellParts(rain.parts));
  // Letzter Tag ohne Stundenwerte: nur das Tagessymbol
  return isPrecipCode(code) && !FEW_CODES.has(code) ? `${cap(rainWord({ code, sort: codeSort(code) }))}, Uhrzeit unsicher` : wxText(code);
}
