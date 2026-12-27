// Regelbuch: Was die App zeigt, darf sich nie widersprechen. rules(v, …) prüft ein Ergebnis von viewData und nennt jeden
// Verstoß. tests/settle.test.mjs wendet es auf viele zufällige Lagen an. Neue Funktion, neue Datenquelle? Dann gehört
// ihre Regel hierher und ihre Daten in die Zufallslagen.
import { MIN_PRECIP, RAIN_FROM, RAIN_SUN_MIN, CLOUD_CODE, ENSEMBLE, HIRES, KIND_SHARE, SNOW_CM_PER_MM, SNOW_TEMP, RAIN_TEMP, RAIN_MIN_TEMP, SNOW_MAX_TEMP, MEDIAN_FROM_DAY, SPREAD_LEVEL,
  DRIZZLE_MAX, LONG_RAIN, SHOWER_SUN, DRY_DAY_FROM,
  WARN_CONFIG, WARN_HOURS, WARN_RAIN_SUM_H } from '../js/config/thresholds.js';
import { LIMITS } from '../js/config/sources.js';
import { WET_CODES, SNOW_CODES, FEW_CODES, MIXED_CODES, DRIZZLE_CODES, DAY, isThunder, isCloudCode, isFreezing } from '../js/weathercodes.js';
import { isPrecipCode, withRate, cloudCode, codeKind, precipKind } from '../js/wx.js';
import { dayHours, daySegments, dayDrops } from '../js/days.js';
import { daySpreads, hourBand } from '../js/spread.js';
import { relHumidity } from '../js/math.js';

const FREEZING = [...WET_CODES].filter(isFreezing);
const SHOWERS = new Set([80, 81, 82, 85, 86]), LONG = [...DAY.rain, ...DAY.snow], HOUR = 3600;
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
  /** Was heute über Regen da steht, gilt ab jetzt; ist der Zeitraum vorbei, für den ganzen */
  const ahead = (idx) => (idx.some((k) => k >= now) ? idx.filter((k) => k >= now) : idx), over = (idx) => idx.at(-1) < now;
  /** Die Art im Symbol (Regen, Schnee oder beides) muss zur Menge passen */
  const wrongKind = (code, mm, cm) => {
    const share = (cm || 0) / SNOW_CM_PER_MM / mm, kind = codeKind(code);
    if (!isPrecipCode(code) || !kind || FREEZING.includes(code) || FEW_CODES.has(code) || !(mm >= MIN_PRECIP)) return false;
    return kind === 'snow' ? share < KIND_SHARE.snow - 0.01 : kind === 'rain' ? share > KIND_SHARE.rain + 0.01 : share < KIND_SHARE.rain - 0.01 || share > KIND_SHARE.snow + 0.01;
  };
  /** „Nieselregen“ neben „Leichter Regen“: falsches Wort zur mittleren Menge der nassen der Stunden idx (auch gefrierend) */
  const wrongLight = (code, idx) => {
    const wet = idx.map((k) => h.precip[k]).filter((x) => x >= MIN_PRECIP), drizzle = sum(wet) / wet.length <= DRIZZLE_MAX + EPS;
    return wet.length > 0 && (DRIZZLE_CODES.has(code) ? !drizzle : (code === 61 || FREEZING.includes(code)) && drizzle);
  };
  /** Anteil der möglichen Sonne in den Stunden idx am Tag di; null: kaum Tageslicht */
  const sunPart = (di, idx) => {
    const [rise, set] = [dl.sunrise[di], dl.sunset[di]], light = sum(idx.map((k) => (rise && set ? Math.max(0, Math.min(h.time[k] + HOUR, set) - Math.max(h.time[k], rise)) : h.isDay[k] * HOUR)));
    return light < SHOWER_SUN.minH * HOUR ? null : sum(idx.map((k) => h.sunshine[k + 1] ?? 0)) / light;
  };
  /** Sonne im Regensymbol genau dann, wenn sie lange genug scheint */
  const wrongSun = (code, part) => part != null && WET_CODES.has(code) && !FREEZING.includes(code) && !MIXED_CODES.has(code) && !LONG.includes(code) && Math.abs(part - SHOWER_SUN.share) > EPS && SHOWERS.has(code) !== part > SHOWER_SUN.share;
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
      if (wrongKind(code, mm, h.snow[k])) bad('Symbol und Neuschnee uneins', `${at}, ${h.snow[k]} cm`);
      if (FREEZING.includes(code) && h.snow[k] > 0) bad('Gefrierender Regen mit Neuschnee', `${at}, ${h.snow[k]} cm`);
      if (k !== now && wrongLight(code, [k])) bad(`„Nieselregen“ gilt genau bis ${DRIZZLE_MAX} mm`, at);
      if (k !== now && !measured(k) && WET_CODES.has(code) && !FREEZING.includes(code)) {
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
    // Der Rest der laufenden Nacht zählt zu heute: Regnet es nur noch in ihm (late), zeigt der Tag diesen Regen
    const running = hours.some((x) => x.i === now), due = (running ? segs : daytime).filter((s) => !over(s.idx));
    const late = running && due.some((s) => s.key === 'night') && !daytime.some((s) => isPrecipCode(s.agg.code));
    if (due.length) {
      if (due.some((s) => isPrecipCode(s.agg.code)) !== wetDay) bad('Tagessymbol passt nicht zu den Abschnitten', day);
      if (dl.popMax[di] != null && dl.popMax[di] < Math.max(...due.map((s) => s.agg.pop))) bad('Tagesrisiko kleiner als das eines Abschnitts', day);
    }
    // Tagesmenge = schon gefallen + was noch kommt (daily.left); Regen, der noch kommt, steht in einem Abschnitt
    const all = hours.map((x) => x.i), rest = ahead(all), left = dl.left[di], gone = sum(all.filter((k) => !rest.includes(k)).map((k) => h.precip[k]));
    if (Math.abs(left.mm + gone - dl.precip[di]) > 2 * ROUND || left.mm > dl.precip[di] + EPS || left.cm > dl.snow[di] + EPS || left.hours !== rest.filter((k) => h.precip[k] >= MIN_PRECIP).length) bad('Gefallen und kommend ergeben nicht die Tagesmenge', `${day}, gefallen ${gone.toFixed(1)}, kommt ${JSON.stringify(left)}`);
    if (!wetDay && left.mm >= MIN_PRECIP && !segs.some((s) => s.key === 'night' && !over(s.idx) && isPrecipCode(s.agg.code)) && !(radar && di === 0)) bad('Regen kommt noch, steht aber in keinem Abschnitt', `${day}, ${JSON.stringify(left)}`);
    if (dayDrops(dl, di) > 0 !== wetDay) bad('Tropfen und Tagessymbol uneins', day);
    // Das Tagessymbol: Art nach der Menge am Tag, Sonne nach den Sonnenstunden, „Dauerregen“ nach Menge und Dauer
    const light = hours.filter((x) => x.h >= DRY_DAY_FROM && rest.includes(x.i) && !late).map((x) => x.i), of = (f) => sum((light.length ? light : rest).map((k) => h[f][k] || 0));
    if (wrongKind(dl.code[di], of('precip'), of('snow'))) bad('Art im Tagessymbol passt nicht zur Menge', `${day}, ${of('snow').toFixed(1)} cm`);
    if (wrongLight(dl.code[di], light.length ? light : rest)) bad(`Tag: „Nieselregen“ gilt genau bis ${DRIZZLE_MAX} mm im Mittel`, `${day}, ${of('precip').toFixed(1)} mm`);
    const part = sunPart(di, rest);
    if (wrongSun(dl.code[di], late ? 0 : part ?? 0)) bad('Sonne im Tagessymbol passt nicht zu den Sonnenstunden', `${day}, ${Math.round(part * 100)} %`);
    if (WET_CODES.has(dl.code[di]) && !FREEZING.includes(dl.code[di]) && !MIXED_CODES.has(dl.code[di])) {
      // … von DRY_DAY_FROM bis 24 Uhr (Nachtregen zählt nicht zum Tag), heute samt den vergangenen Stunden, wenn alles von einer Art ist
      const tag = hours.filter((x) => x.h >= DRY_DAY_FROM).map((x) => x.i), mm = sum(tag.map((k) => h.precip[k] || 0)) + EPS, cm = sum(tag.map((k) => h.snow[k] || 0));
      const long = mm >= LONG_RAIN.mm && tag.filter((k) => h.precip[k] >= MIN_PRECIP).length >= LONG_RAIN.hours && !wrongKind(dl.code[di], mm, cm);
      const share = (cm / SNOW_CM_PER_MM) / mm, near = Object.values(KIND_SHARE).some((x) => Math.abs(share - x) < 0.01); // genau an der Grenze ist beides richtig
      if ((long !== LONG.includes(dl.code[di]) && !(long && near)) || (LONG.includes(dl.code[di]) && [DAY.rain[1], DAY.snow[1]].includes(dl.code[di]) !== mm >= LONG_RAIN.darkMm)) bad('„Dauerregen“ passt nicht zu Menge und Dauer', `${day}, tagsüber ${mm.toFixed(1)} mm, ${(share * 100).toFixed(1)} % Schnee`);
    }
    // „Uhrzeit noch offen“ nur, wenn keine Stunde für sich wahrscheinlich ist
    const rainy = rest.filter((k) => isPrecipCode(h.code[k]));
    if (dl.timeOpen[di] ? !rainy.length || rainy.some((k) => h.pop[k] !== RAIN_FROM || measured(k)) : rainy.length && rainy.every((k) => h.pop[k] === RAIN_FROM && lot(k).pop < RAIN_FROM && !measured(k)) && di >= MEDIAN_FROM_DAY) bad('„Uhrzeit noch offen“ passt nicht zu den Stunden', `${day}, ${rainy.map((k) => h.pop[k])}`);
    // Der Tag soll mit mind. RAIN_FROM Risiko Regen bringen: dann zeigt er ihn auch, selbst wenn kein Abschnitt allein so weit kommt
    if (dl.wetShare?.[di]?.day >= RAIN_FROM && !hours.some((x) => measured(x.i)) && !wetDay) bad(`Tag mit wahrscheinlich ${ENSEMBLE.wetMm} mm ohne Regen`, day);
    segs.forEach((s) => {
      const a = s.agg, j = ['night', 'morning', 'afternoon', 'evening'].indexOf(s.key), at = `${day}, ${s.label}: Code ${a.code}, ${a.pop} %, ${a.precip.toFixed(1)} mm`;
      const open = ahead(s.idx), top = Math.max(...open.map((k) => h.pop[k]).filter((x) => x != null));
      if (Math.abs(sum(open.map((k) => h.precip[k])) - a.precip) > EPS) bad('Menge des Abschnitts passt nicht zu seinen Stunden', at);
      if (wrongKind(a.code, a.precip, a.snow)) bad('Art im Symbol des Abschnitts passt nicht zur Menge', `${at}, ${a.snow.toFixed(1)} cm`);
      const kind = codeKind(a.code), sign = precipKind(a.precip, a.snow, a.code, a.tmean);
      if (isPrecipCode(a.code) && kind && !FREEZING.includes(a.code) && !FEW_CODES.has(a.code) && sign !== kind) bad('Tropfen oder Flocke neben anderem Symbol', `${at}, ${sign}`);
      if (wrongLight(a.code, open)) bad(`Abschnitt: „Nieselregen“ gilt genau bis ${DRIZZLE_MAX} mm im Mittel`, at);
      const sun = sunPart(di, open);
      if (wrongSun(a.code, sun)) bad('Sonne im Symbol des Abschnitts passt nicht zu den Sonnenstunden', `${at}, ${Math.round(sun * 100)} %`);
      if (sun != null && sun < SHOWER_SUN.share - EPS && open.some((k) => SHOWERS.has(h.code[k]))) bad('Schauer mit Sonne in einem trüben Abschnitt', at);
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
      if (ds.rain ? !wetDay || ds.rain[0] > dl.precip[di] + EPS || ds.rain[1] < dl.precip[di] - EPS : wetDay && dl.precip[di] >= MIN_PRECIP && own?.ens.wetSpan) bad('Spanne der Regenmenge passt nicht zur Tagesmenge', `${day}, ${ds.rain}`);
      const [lo, hi] = ds.rain ?? [0, 0], times = hi - lo >= SPREAD_LEVEL.gapMm ? hi / Math.max(MIN_PRECIP, lo) : 1;
      if (ds.level === 'hi' && times >= SPREAD_LEVEL.factor[0]) bad('„Einig“ trotz mehrfacher Regenmenge', `${day}, ${lo} bis ${hi} mm`);
      if (ds.level === 'hi' && dl.popMax[di] > SPREAD_LEVEL.rainSplit[0] * 100 && dl.popMax[di] < SPREAD_LEVEL.rainSplit[1] * 100) bad('„Einig“ bei offenem Regenrisiko', day);
      hourBand(h, hours.map((x) => x.i), spread, ds).forEach((b, n) => { const t = h.temp[hours[n].i]; if (b && (t < b[0] - EPS || t > b[1] + EPS)) bad('Band der Stunde enthält den angezeigten Wert nicht', `${day}, ${t}, ${b}`); });
    }
    if (di < MEDIAN_FROM_DAY) {
      if (['code', 'precip', 'snow', 'popMax', 'timeOpen', 'tmax', 'tmin', 'sunshine'].some((k) => today.daily[k][di] !== dl[k][di])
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
    if (sum(rain(around)) < w.peak.sum - 0.05 || Math.max(...rain(0)) < w.peak.value - 0.05) bad('Starkregen zählt Schnee mit', JSON.stringify(w.peak));
  }
  for (const key of ['code', 'temp', 'cloud', 'rh', 'dew']) {
    if (today.current[key] !== today.hourly[key]?.[now]) bad(`Kopf und Stunde „Jetzt“ verschieden (${key})`, `${today.current[key]} / ${today.hourly[key]?.[now]}`);
  }
  return out;
}
