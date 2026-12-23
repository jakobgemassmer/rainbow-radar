// Regelbuch: Was die App zeigt, darf sich nie widersprechen. rules(v, …) prüft ein Ergebnis von viewData und nennt jeden
// Verstoß. tests/settle.test.mjs wendet es auf viele zufällige Lagen an. Neue Funktion, neue Datenquelle? Dann gehört
// ihre Regel hierher und ihre Daten in die Zufallslagen.
import { MIN_PRECIP, SHOW_POP, RISK_WET, SNOW_SHARE, SNOW_CM_PER_MM, SNOW_TEMP, RAIN_TEMP, RAIN_MIN_TEMP, MEDIAN_FROM_DAY, WARN_CONFIG, WARN_HOURS, WARN_RAIN_SUM_H } from '../js/config/thresholds.js';
import { WET_CODES, SNOW_CODES, FEW_CODES, isThunder, isFog } from '../js/weathercodes.js';
import { isPrecipCode } from '../js/wx.js';
import { dayHours, daySegments } from '../js/days.js';

const FREEZING = WARN_CONFIG.ice.freezingCodes;
const EPS = 1e-6;

/**
 * @param v     Ergebnis von viewData
 * @param data  Vorhersage, wie das Modell sie liefert (Eingabe von viewData)
 * @param ens   Tage ab MEDIAN_FROM_DAY aus dem Ensemble? Dort gilt das Risiko je Abschnitt, nicht je Stunde
 * @param radar Radar-Hochrechnung vorhanden?
 * @returns Verstöße [{ rule, info }]
 */
export function rules(v, data, { ens = false, radar = false } = {}) {
  const out = [], bad = (rule, info) => out.push({ rule, info });
  const { data: today } = v.today, shown = v.shown, h = shown.hourly, dl = shown.daily, now = shown.hourIndex;
  const measured = (k) => radar && (k === now || k === now + 1); // das Radar hat das letzte Wort
  dayHours(shown).forEach(({ hours }, di) => {
    if (!hours.length) return;
    const byHour = di < MEDIAN_FROM_DAY || !ens;
    for (const { i: k } of hours) {
      const code = h.code[k], pop = h.pop[k], mm = h.precip[k], t0 = data.hourly.temp[k], t1 = h.temp[k];
      if (code == null || mm == null) continue;
      const at = `Tag ${di}, Stunde ${k - now}: Code ${code}, ${mm} mm, ${pop} %, ${t0?.toFixed(1)} → ${t1?.toFixed(1)} °C`;
      const wet = isPrecipCode(code);
      if (wet && pop != null && pop < SHOW_POP) bad(`Niederschlagssymbol unter ${SHOW_POP} % Risiko`, at);
      // Zwei gewollte Ausnahmen mit Radar: „Jetzt“ ist jetzt trocken, Regen kommt aber noch in dieser Stunde (das sagt
      // der Satz über den Balken); Nebel bleibt Nebel, auch wenn das Radar etwas misst (js/wx.js: keepCode)
      const known = (radar && k === now) || (measured(k) && isFog(code));
      if (!wet && byHour && pop >= RISK_WET && !known) bad(`Trockenes Symbol ab ${RISK_WET} % Risiko`, at);
      if (wet && !FEW_CODES.has(code) && !(mm >= MIN_PRECIP)) bad('Niederschlagssymbol ohne Menge', at);
      if (!wet && mm >= MIN_PRECIP && k !== now && !known) bad('Menge ohne Niederschlagssymbol', at);
      if (k !== now && !measured(k) && WET_CODES.has(code) && !FREEZING.includes(code)) {
        const share = h.snow[k] / SNOW_CM_PER_MM / mm;
        if (Math.abs(share - SNOW_SHARE) > EPS && SNOW_CODES.has(code) !== share > SNOW_SHARE) bad('Symbol und Neuschnee uneins', `${at}, ${h.snow[k]} cm`);
        if (SNOW_CODES.has(code) && t0 <= SNOW_TEMP && t1 >= RAIN_TEMP) bad('Schnee trotz Anpassung ins Warme', at);
        if (!SNOW_CODES.has(code) && t0 >= RAIN_TEMP && t1 <= SNOW_TEMP) bad('Regen trotz Anpassung ins Kalte', at);
      }
      if (!measured(k) && t1 < RAIN_MIN_TEMP && WET_CODES.has(code) && !SNOW_CODES.has(code) && !FREEZING.includes(code) && !isThunder(code)) bad('Regen im Frost', at);
      if (FREEZING.includes(code) && !measured(k) && k !== now && t0 !== t1 && t1 >= RAIN_TEMP) bad('Gefrierender Regen im Warmen', at);
      if (isThunder(code) && h.storm?.[k] >= WARN_CONFIG.thunder.likely.storm && k >= now && k < now + WARN_HOURS
        && !v.calc.some((w) => w.kind === 'thunder' && w.start <= h.time[k] && w.end > h.time[k])) bad('Wahrscheinliches Gewitter ohne Hinweis', at);
    }
    const vals = (key) => hours.map((x) => h[key][x.i]).filter((x) => x != null);
    if (vals('precip').length < 24 || vals('pop').length < 24) return; // angebrochener letzter Tag: Tageswerte von Open-Meteo
    const day = `Tag ${di}: Code ${dl.code[di]}, ${dl.precip[di]} mm, ${dl.popMax[di]} %`;
    const top = Math.max(...vals('pop'));
    if (dl.popMax[di] < top) bad('Tagesrisiko kleiner als ein Stundenrisiko', `${day}, Stunde ${top} %`);
    if (isPrecipCode(dl.code[di]) && dl.popMax[di] < SHOW_POP) bad(`Tagessymbol mit Niederschlag unter ${SHOW_POP} % Risiko`, day);
    if (!isPrecipCode(dl.code[di]) && dl.popMax[di] >= RISK_WET) bad(`Trockenes Tagessymbol ab ${RISK_WET} % Risiko`, day);
    const segs = daySegments(shown, di).map((s) => s.agg).filter(Boolean);
    if (segs.some((s) => isPrecipCode(s.code)) !== isPrecipCode(dl.code[di])) bad('Tagessymbol passt nicht zu den Abschnitten', day);
    for (const s of segs) {
      if (isPrecipCode(s.code) && s.pop < SHOW_POP) bad(`Abschnitt mit Niederschlag unter ${SHOW_POP} % Risiko`, `${day}, ${s.pop} %`);
      if (!isPrecipCode(s.code) && s.pop >= RISK_WET) bad(`Trockener Abschnitt ab ${RISK_WET} % Risiko`, `${day}, ${s.pop} %`);
    }
    if (Math.abs(dl.precip[di] - vals('precip').reduce((a, b) => a + b, 0)) > 0.05 + EPS) bad('Tagesmenge ist nicht die Summe der Stunden', day);
    if (Math.max(...vals('temp')) > dl.tmax[di] + EPS || Math.min(...vals('temp')) < dl.tmin[di] - EPS) bad('Temperatur außerhalb der Tagesspanne', day);
    if (di < MEDIAN_FROM_DAY) {
      if (['code', 'precip', 'snow', 'popMax', 'tmax', 'tmin'].some((k) => today.daily[k][di] !== dl[k][di])
        || hours.some(({ i: k }) => ['code', 'precip', 'snow', 'pop', 'temp'].some((f) => today.hourly[f][k] !== h[f][k]))) bad('Heute und Vorschau verschieden', day);
    }
  });
  // Hinweis Starkregen: nur flüssiger Niederschlag zählt, Schnee hat seinen eigenen Hinweis
  for (const w of v.calc.filter((x) => x.kind === 'rain')) {
    const rain = (pad) => h.time.map((t, k) => (t >= w.start - pad && t < w.end + pad ? Math.max(0, h.precip[k] - (h.snow[k] || 0) / SNOW_CM_PER_MM) : 0));
    const around = WARN_RAIN_SUM_H * 3600; // die Summe kann über eine Pause in den nächsten Zeitraum reichen
    if (rain(around).reduce((a, b) => a + b, 0) < w.peak.sum6 - 0.05 || Math.max(...rain(0)) < w.peak.value - 0.05) bad('Starkregen zählt Schnee mit', JSON.stringify(w.peak));
  }
  if (today.current.code !== today.hourly.code[now]) bad('Kopf und Stunde „Jetzt“ verschieden', `${today.current.code} / ${today.hourly.code[now]}`);
  if (today.current.temp !== today.hourly.temp[now]) bad('Temperatur im Kopf und in „Jetzt“ verschieden', `${today.current.temp} / ${today.hourly.temp[now]}`);
  return out;
}
