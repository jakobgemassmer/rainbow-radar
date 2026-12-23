// Regelbuch: Was die App zeigt, darf sich nie widersprechen. rules(v, …) prüft ein Ergebnis von viewData und nennt jeden
// Verstoß. tests/settle.test.mjs wendet es auf viele zufällige Lagen an. Neue Funktion, neue Datenquelle? Dann gehört
// ihre Regel hierher und ihre Daten in die Zufallslagen.
import { MIN_PRECIP, RAIN_FROM, RAIN_SUN_MIN, CLOUD_CODE, ENSEMBLE, HIRES, SNOW_SHARE, SNOW_CM_PER_MM, SNOW_TEMP, RAIN_TEMP, RAIN_MIN_TEMP, SNOW_MAX_TEMP, MEDIAN_FROM_DAY, SPREAD_LEVEL,
  WARN_CONFIG, WARN_HOURS, WARN_RAIN_SUM_H } from '../js/config/thresholds.js';
import { LIMITS } from '../js/config/sources.js';
import { WET_CODES, SNOW_CODES, FEW_CODES, isThunder } from '../js/weathercodes.js';
import { isPrecipCode, withRate, cloudCode } from '../js/wx.js';
import { isCloudCode } from '../js/weathercodes.js';
import { dayHours, daySegments } from '../js/days.js';
import { daySpreads, hourBand } from '../js/spread.js';
import { relHumidity } from '../js/math.js';

const FREEZING = WARN_CONFIG.ice.freezingCodes;
const EPS = 1e-6;
const ROUND = 0.05 + EPS; // mm: auf Zehntel gerundet

/**
 * @param v      Ergebnis von viewData
 * @param data   Vorhersage, wie das Modell sie liefert (Eingabe von viewData)
 * @param radar  Radar-Hochrechnung vorhanden?
 * @param spread Ensemble oder einzelne Modelle (Eingabe von viewData) oder null
 * @param past   Messwerte der vergangenen Stunden (Eingabe von viewData) oder null
 * @returns Verstöße [{ rule, info }]
 */
export function rules(v, data, { radar = false, spread = null, past = null } = {}) {
  const out = [], bad = (rule, info) => out.push({ rule, info });
  const { data: today } = v.today, shown = v.shown, h = shown.hourly, dl = shown.daily, now = shown.hourIndex;
  const measured = (k) => radar && (k === now || k === now + 1); // das Radar hat das letzte Wort
  const rains = (code) => isPrecipCode(code) && !FEW_CODES.has(code); // „Vereinzelt …“ braucht keine Menge und keine Wolkendecke
  const spans = daySpreads(dl, spread), sum = (a) => a.reduce((x, y) => x + y, 0);
  const runs = spread?.ens.hours, runAt = new Map(runs?.time.map((t, i) => [t, i]));
  /** Zutaten einer Stunde ab MEDIAN_FROM_DAY: Risiko (%) und Mittel aller Läufe; ohne sie die der Vorhersage */
  const lot = (k) => { const e = runAt.get(h.time[k]); return runs?.p[e] == null ? { pop: data.hourly.pop[k], mm: data.hourly.precip[k] } : { pop: Math.round(runs.p[e] * 100), mm: runs.mean[e] }; };
  dayHours(shown).forEach(({ hours }, di) => {
    if (!hours.length) return;
    for (const { i: k } of hours) {
      const code = h.code[k], pop = h.pop[k], mm = h.precip[k], t0 = data.hourly.temp[k], t1 = h.temp[k];
      if (code == null || mm == null) continue;
      const at = `Tag ${di}, Stunde ${k - now}: Code ${code}, ${mm} mm, ${pop} %, ${t0?.toFixed(1)} → ${t1?.toFixed(1)} °C`;
      const wet = isPrecipCode(code);
      // Gewollte Ausnahme mit Radar: „Jetzt“ ist jetzt trocken, Regen kommt aber noch in dieser Stunde (das sagt der Satz über den Balken)
      const later = radar && k === now;
      if (wet && pop != null && pop < RAIN_FROM) bad(`Niederschlagssymbol unter ${RAIN_FROM} % Risiko`, at);
      if (!wet && pop >= RAIN_FROM && !later) bad(`Trockenes Symbol ab ${RAIN_FROM} % Risiko`, at);
      if (rains(code) && !(mm >= MIN_PRECIP)) bad('Niederschlagssymbol ohne Menge', at);
      if (!wet && mm > 0 && !later) bad('Menge ohne Niederschlagssymbol', at);
      if (isCloudCode(code) && k !== now && h.cloud[k] != null && code !== cloudCode(h.cloud[k])) bad('Trockenes Symbol passt nicht zur Bewölkung', `${at}, ${h.cloud[k]} %`);
      if (k !== now && WET_CODES.has(code) && !FREEZING.includes(code) && withRate(code, mm, SNOW_CODES.has(code)) !== code) bad('Stärke im Symbol passt nicht zur Menge', at);
      if (h.storm?.[k] > 0 && pop != null && pop < HIRES.stormShare * 100) bad('„Gewitter möglich“ bei geringem Risiko', `${at}, Stufe ${h.storm[k]}`);
      if (rains(code) && !h.skySeen?.[k]) {
        if (h.cloud[k] < CLOUD_CODE.overcast) bad('Regen bei lockerer Bewölkung', `${at}, ${h.cloud[k]} %`);
        if (h.sunshine?.[k + 1] > RAIN_SUN_MIN * 60) bad('Regen bei Sonne', `${at}, ${h.sunshine[k + 1]} s`);
      }
      // „Bedeckt“ verträgt höchstens eine halbe Stunde Sonne (gemessene Stunden: js/sunobs.js)
      if (!h.skySeen?.[k] && h.cloud[k] >= CLOUD_CODE.overcast && h.sunshine?.[k + 1] > 1800 + EPS) bad('Bedeckt neben viel Sonne', `${at}, ${h.cloud[k]} %, ${h.sunshine[k + 1]} s`);
      if (h.dew?.[k] > t1 + EPS) bad('Taupunkt über der Temperatur', `${at}, ${h.dew[k]}`);
      if (h.dew && h.rh[k] != null && t0 !== t1 && Math.abs(relHumidity(t1, h.dew[k]) - h.rh[k]) > 1) bad('Feuchte passt nicht zu Temperatur und Taupunkt', `${at}, ${h.rh[k]} %, ${h.dew[k]}`);
      if (k !== now && !measured(k) && WET_CODES.has(code) && !FREEZING.includes(code)) {
        const share = h.snow[k] / SNOW_CM_PER_MM / mm;
        if (Math.abs(share - SNOW_SHARE) > EPS && SNOW_CODES.has(code) !== share > SNOW_SHARE) bad('Symbol und Neuschnee uneins', `${at}, ${h.snow[k]} cm`);
        if (SNOW_CODES.has(code) && t0 <= SNOW_TEMP && t1 >= RAIN_TEMP) bad('Schnee trotz Anpassung ins Warme', at);
        if (!SNOW_CODES.has(code) && t0 >= RAIN_TEMP && t1 <= SNOW_TEMP) bad('Regen trotz Anpassung ins Kalte', at);
      }
      if (t1 >= SNOW_MAX_TEMP && (SNOW_CODES.has(code) || h.snow[k] > 0)) bad('Schnee im Warmen', at);
      if (t1 < RAIN_MIN_TEMP && WET_CODES.has(code) && !SNOW_CODES.has(code) && !FREEZING.includes(code) && !isThunder(code)) bad('Regen im Frost', at);
      if (FREEZING.includes(code) && !measured(k) && k !== now && t0 !== t1 && t1 >= RAIN_TEMP) bad('Gefrierender Regen im Warmen', at);
      if (isThunder(code) && h.storm?.[k] >= WARN_CONFIG.thunder.likely.storm && k >= now && k < now + WARN_HOURS
        && !v.calc.some((w) => w.kind === 'thunder' && w.start <= h.time[k] && w.end > h.time[k])) bad('Wahrscheinliches Gewitter ohne Hinweis', at);
    }
    const vals = (key) => hours.map((x) => h[key][x.i]).filter((x) => x != null);
    if (vals('precip').length < LIMITS.dayHours || vals('pop').length < LIMITS.dayHours) return; // angebrochener letzter Tag: Tageswerte von Open-Meteo
    const day = `Tag ${di}: Code ${dl.code[di]}, ${dl.precip[di]} mm, ${dl.popMax[di]} %`;
    const wetDay = isPrecipCode(dl.code[di]);
    if (dl.popMax[di] != null && wetDay !== dl.popMax[di] >= RAIN_FROM) bad(`Tagessymbol passt nicht zum Risiko (Grenze ${RAIN_FROM} %)`, day);
    if (rains(dl.code[di]) && !(dl.precip[di] >= MIN_PRECIP)) bad('Tagessymbol mit Niederschlag ohne Menge', day);
    const segs = daySegments(shown, di).filter((s) => s.agg);
    const daytime = segs.filter((s) => s.key !== 'night');
    if (daytime.length) {
      if (daytime.some((s) => isPrecipCode(s.agg.code)) !== wetDay) bad('Tagessymbol passt nicht zu den Abschnitten', day);
      if (dl.popMax[di] != null && dl.popMax[di] < Math.max(...daytime.map((s) => s.agg.pop))) bad('Tagesrisiko kleiner als das eines Abschnitts', day);
      if (!wetDay && dl.precip[di] >= MIN_PRECIP && daytime.length === 3 && !segs.some((s) => s.key === 'night' && isPrecipCode(s.agg.code)) && !(radar && di === 0)) bad('Tagesmenge ohne Regen am Tag oder in der Nacht', day);
    }
    // Der Tag soll mit mind. RAIN_FROM Risiko Regen bringen: dann zeigt er ihn auch, selbst wenn kein Abschnitt allein so weit kommt
    if (dl.wetShare?.[di]?.day >= RAIN_FROM && !hours.some((x) => measured(x.i)) && !wetDay) bad(`Tag mit wahrscheinlich ${ENSEMBLE.wetMm} mm ohne Regen`, day);
    segs.forEach((s) => {
      const a = s.agg, j = ['night', 'morning', 'afternoon', 'evening'].indexOf(s.key), at = `${day}, ${s.label}: Code ${a.code}, ${a.pop} %, ${a.precip.toFixed(1)} mm`;
      const top = Math.max(...s.idx.map((k) => h.pop[k]).filter((x) => x != null));
      if (a.pop != null && a.pop < top) bad('Risiko des Abschnitts kleiner als ein Stundenrisiko', `${at}, Stunde ${top} %`);
      if (a.pop != null && isPrecipCode(a.code) !== a.pop >= RAIN_FROM) bad(`Symbol des Abschnitts passt nicht zum Risiko (Grenze ${RAIN_FROM} %)`, at);
      if (rains(a.code) && !(a.precip >= MIN_PRECIP)) bad('Abschnitt mit Niederschlag ohne Menge', at);
      if (!isPrecipCode(a.code) && a.precip > 0) bad('Trockener Abschnitt mit Menge', at);
      if (dl.wetShare?.[di]?.segs[j] >= RAIN_FROM && !s.idx.some(measured) && a.precip < ENSEMBLE.wetMm - ROUND * s.idx.length) bad(`Abschnitt mit wahrscheinlich ${ENSEMBLE.wetMm} mm zeigt weniger`, at);
    });
    if (di >= MEDIAN_FROM_DAY) {
      // So weit voraus zählt das Mittel aller Läufe für den ganzen Tag (die Nacht davor für sich), auch das der trockenen Stunden
      for (const part of [segs.filter((s) => s.key === 'night'), daytime]) {
        const idx = part.flatMap((s) => s.idx), shows = sum(idx.map((k) => h.precip[k])), mean = sum(idx.map((k) => lot(k).mm ?? 0));
        if (shows > 0 && shows < mean - 2 * ROUND) bad('Ab Tag 3 weniger Regen als im Mittel aller Läufe', `${day}: ${shows.toFixed(1)} statt ${mean.toFixed(1)} mm`);
      }
      // Der Zeitpunkt ist offen: mindestens so viele Regenstunden, wie die Läufe im Mittel erwarten; ist keine für sich wahrscheinlich, genau so viele am Stück
      for (const s of segs) {
        const wet = s.idx.filter((k) => isPrecipCode(h.code[k])), pops = s.idx.map((k) => lot(k).pop);
        if (!wet.length || pops.some((p) => p == null)) continue;
        const n = Math.max(1, Math.round(sum(pops) / 100)), open = pops.every((p) => p < RAIN_FROM);
        if (open ? wet.length !== n || wet.at(-1) - wet[0] !== n - 1 : wet.length < n) bad('Regenstunden passen nicht zur erwarteten Dauer', `${day}, ${s.label}: ${wet.length} statt ${n}`);
      }
    }
    if (Math.abs(dl.precip[di] - sum(vals('precip'))) > ROUND) bad('Tagesmenge ist nicht die Summe der Stunden', day);
    if (Math.max(...vals('temp')) > dl.tmax[di] + EPS || Math.min(...vals('temp')) < dl.tmin[di] - EPS) bad('Temperatur außerhalb der Tagesspanne', day);
    if (h.sunshine && dl.sunshine?.[di] > 0) { // Sonnenstunden des Tages wandern mit den Stunden mit
      const total = (x) => sum(hours.map(({ i: k }) => x.hourly.sunshine[k + 1] ?? 0)) - x.daily.sunshine[di];
      if (Math.abs(total(shown) - total(data)) > 1) bad('Sonnenstunden des Tages passen nicht zu den Stunden', `${day}, ${total(shown)} / ${total(data)} s`);
    }
    const ds = spans?.[di];
    if (ds) {
      for (const key of ['tmax', 'tmin']) if (dl[key][di] < ds[key][0] - EPS || dl[key][di] > ds[key][1] + EPS) bad('Spanne enthält den angezeigten Wert nicht', `${day}, ${key} ${dl[key][di]}, ${ds[key]}`);
      const own = spread.daily.get(dl.time[di]);
      if (own && ['tmax', 'tmin'].some((key) => ds[key][0] > own[key][0] + EPS || ds[key][1] < own[key][1] - EPS)) bad('Spanne lässt Läufe weg', `${day}, ${JSON.stringify([ds.tmax, own.tmax, ds.tmin, own.tmin])}`);
      if (ds.level === 'hi' && Math.max(ds.tmax[1] - ds.tmax[0], ds.tmin[1] - ds.tmin[0]) > SPREAD_LEVEL.sure + EPS) bad('„Einig“ trotz breiter Spanne', `${day}, ${ds.tmax}, ${ds.tmin}`);
      hourBand(h, hours.map((x) => x.i), spread, ds).forEach((b, n) => { const t = h.temp[hours[n].i]; if (b && (t < b[0] - EPS || t > b[1] + EPS)) bad('Band der Stunde enthält den angezeigten Wert nicht', `${day}, ${t}, ${b}`); });
    }
    if (di < MEDIAN_FROM_DAY) {
      if (['code', 'precip', 'snow', 'popMax', 'tmax', 'tmin', 'sunshine'].some((k) => today.daily[k][di] !== dl[k][di])
        || hours.some(({ i: k }) => ['code', 'precip', 'snow', 'pop', 'temp', 'cloud'].some((f) => today.hourly[f][k] !== h[f][k]))) bad('Heute und Vorschau verschieden', day);
    }
  });
  // Vergangene Stunden: Gemessen ist gemessen, keine Vorhersage und keine Regel ändert die Menge (Rundungsrest: ein Zehntel)
  for (const { t, mm } of past?.hours ?? []) {
    const k = h.time.indexOf(t - 3600);
    if (mm == null || k < 0 || k >= now) continue;
    if (Math.abs(h.precip[k] - mm) > 2 * ROUND || isPrecipCode(h.code[k]) !== mm >= MIN_PRECIP) bad('Vergangene Stunde weicht von der Messung ab', `Stunde ${k - now}: ${h.precip[k]} statt ${mm} mm, Code ${h.code[k]}`);
  }
  // Hinweis Starkregen: nur flüssiger Niederschlag zählt, Schnee hat seinen eigenen Hinweis
  for (const w of v.calc.filter((x) => x.kind === 'rain')) {
    const idx = h.time.map((t, k) => k).filter((k) => h.time[k] >= w.start && h.time[k] < w.end);
    if (w.peak.type === 'heavy') {
      const { share } = WARN_CONFIG.rainMaybe, top = idx.filter((k) => h.heavy[k] >= share);
      if (!top.length || top.some((k) => h.pop[k] < share * 100)) bad('„Starkregen möglich“ bei geringem Risiko', `${w.start}: ${idx.map((k) => `${h.heavy[k]}/${h.pop[k]}`)}`);
      continue;
    }
    const rain = (pad) => h.time.map((t, k) => (t >= w.start - pad && t < w.end + pad ? Math.max(0, h.precip[k] - (h.snow[k] || 0) / SNOW_CM_PER_MM) : 0));
    const around = WARN_RAIN_SUM_H * 3600; // die Summe kann über eine Pause in den nächsten Zeitraum reichen
    if (sum(rain(around)) < w.peak.sum6 - 0.05 || Math.max(...rain(0)) < w.peak.value - 0.05) bad('Starkregen zählt Schnee mit', JSON.stringify(w.peak));
  }
  for (const key of ['code', 'temp', 'cloud', 'rh', 'dew']) {
    if (today.current[key] !== today.hourly[key]?.[now]) bad(`Kopf und Stunde „Jetzt“ verschieden (${key})`, `${today.current[key]} / ${today.hourly[key]?.[now]}`);
  }
  return out;
}
