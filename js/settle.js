// Der Abschluss: Hier – und nur hier – entsteht aus den Zutaten, was die App zeigt. Alle Schritte davor liefern
// Zutaten je Stunde: Temperatur (js/temps.js), Menge, Regenrisiko (Vorhersage, Ensemble, Feinmodelle), Bewölkung und
// Gewitterstufe (js/hires.js). Der Abschluss leitet daraus Menge, Regen oder Schnee, Symbol und Tageswerte ab, damit
// sie immer zueinander passen. Danach kommt nur noch das Radar (js/rain-soon.js): Es misst und hat für „Jetzt“ und die
// nächste Stunde das letzte Wort; closeRadar und closeDays ziehen Risiko, Menge und Tageswerte nach.
//
// Regeln (geprüft über viele zufällige Lagen in tests/settle.test.mjs; Schwellen: js/config/thresholds.js):
//  - unter SHOW_POP Risiko: kein Niederschlag, weder Symbol noch Menge
//  - ab RISK_WET Risiko: mindestens leichter Niederschlag, Menge aus dem Ensemble
//  - dazwischen gilt das Wettermodell
//  - Gewitter nur mit Niederschlag
//  - eine Menge hat immer ein Niederschlagssymbol (Open-Meteo nennt 0,1 bis 0,4 mm auch in trockenen
//    Stunden; unsere Stufe der Bewölkung, etwa „Bedeckt“, stünde sonst daneben)
//  - Regen oder Schnee folgt der angezeigten Temperatur; unter RAIN_MIN_TEMP kein Regen mehr (außer gefrierendem)
// Ab MEDIAN_FROM_DAY legt das Ensemble Menge und Risiko je Tagesabschnitt fest (js/ensemble.js); dort bleibt die Menge.
// Neue Datenquellen: nur Zutaten liefern, nie code, snow oder Tageswerte setzen (tests/config.test.mjs prüft das).
import { MIN_PRECIP, SHOW_POP, RISK_WET, RAIN_TEMP, RAIN_MIN_TEMP, SNOW_CM_PER_MM } from './config/thresholds.js';
import { WMO, WET_CODES, SNOW_CODES, FEW_CODES, TO_THAWED, isThunder } from './weathercodes.js';
import { snowShare, snowMostly, cloudCode, isPrecipCode, withRate, precipType, codeForRate } from './wx.js';
import { dayHours, dayCode, dailyFromHours } from './days.js';
import { tempSnow } from './spread.js';

/** Menge der Stunde passend zum Risiko (%); mean: mittlere Menge der Ensemble-Läufe */
function amountFor(mm, pop, storm, mean) {
  if (pop != null && pop < SHOW_POP) return mm == null ? mm : 0;
  if ((storm || pop >= RISK_WET) && !(mm >= MIN_PRECIP)) return Math.max(MIN_PRECIP, Math.round((mean || 0) * 10) / 10);
  return mm;
}

/** Zu kalt für Regen: nur noch Schnee (gefrierender Regen und Gewitter bleiben) */
const onlySnow = (code, temp) => temp != null && temp < RAIN_MIN_TEMP && !(code in TO_THAWED) && !isThunder(code);

/** Schneeanteil (0…1): wie das Modell (ohne dessen Menge nach der Temperatur), verschoben um die neue Temperatur */
function shareFor(code, mm, cm, t0, t1) {
  if (onlySnow(code, t1)) return 1;
  const model = mm >= MIN_PRECIP && cm != null ? snowShare(mm, cm) : tempSnow(t0 ?? t1);
  const shift = t0 != null && t1 != null ? tempSnow(t1) - tempSnow(t0) : 0;
  return Math.min(1, Math.max(0, model + shift));
}

/** Regen- oder Schnee-Code nach Schneeanteil; gefrierender Regen nur, solange es dafür kalt genug ist */
function typeFor(code, share, temp) {
  return precipType(temp >= RAIN_TEMP ? TO_THAWED[code] ?? code : code, snowMostly(share));
}

/** Eine Stunde: { mm, cm, code }. fixed: Menge steht schon fest (Ensemble) */
function settleHour(h, b, k, mean, fixed) {
  const pop = h.pop?.[k], t0 = b.temp[k], t1 = h.temp[k], cloud = h.cloud?.[k];
  const storm = !fixed && h.storm?.[k] > 0;
  const code = storm && !isThunder(b.code[k]) ? WMO.thunder : b.code[k];
  const mm = fixed ? h.precip[k] : amountFor(h.precip[k], pop, isThunder(code), mean);
  if (mm == null) return { mm, cm: b.snow?.[k], code };
  // andere Menge oder Temperatur als im Modell, oder dessen Regen passt nicht zum Frost
  const other = mm !== b.precip[k], touched = other || t0 !== t1 || onlySnow(code, t1);
  if (!(mm >= MIN_PRECIP)) return { mm, cm: 0, code: isPrecipCode(code) ? cloudCode(cloud) : code };
  const share = shareFor(code, b.precip[k], b.snow?.[k], t0, t1), snowy = snowMostly(share);
  const cm = touched ? share * mm * SNOW_CM_PER_MM : b.snow?.[k];
  if (isThunder(code)) return { mm, cm, code };
  if (WET_CODES.has(code)) return { mm, cm, code: touched ? typeFor(other ? withRate(code, mm, snowy) : code, share, t1) : code };
  return { mm, cm, code: codeForRate(mm, snowy) };
}

/** „Jetzt“ nach denselben Regeln; h: abgeschlossene Stunden. storm: Feinmodelle zeigen Gewitter (js/rain-soon.js: nowCode) */
function settleNow(d, base, h) {
  const c = d.current, b = base.current, i = d.hourIndex, pop = h.pop?.[i];
  let code = b.code, from = base.hourly, t0 = b.temp;
  if (pop != null && pop < SHOW_POP) { if (isPrecipCode(code)) code = cloudCode(c.cloud); }
  else if (pop >= RISK_WET && !isPrecipCode(code)) {
    // wie die Stunde; ein Gewitter nur der Feinmodelle prüft erst das Radar (storm)
    const own = !isThunder(h.code[i]) || isThunder(base.hourly.code[i]);
    code = own ? h.code[i] : codeForRate(h.precip[i], snowMostly(snowShare(h.precip[i], h.snow[i])));
    from = h; t0 = h.temp[i];
  }
  // Regen oder Schnee nach der Temperatur von jetzt (Messwert), nicht nach der des Modells oder der Stunde
  if (WET_CODES.has(code) && (t0 !== c.temp || onlySnow(code, c.temp))) {
    code = typeFor(code, shareFor(code, from.precip[i], from.snow?.[i], t0, c.temp), c.temp);
  }
  return { ...c, code, storm: h.storm?.[i] > 0 };
}

/**
 * Tage from … to (ausschließlich) abschließen.
 * @param d     Vorhersage mit allen Zutaten; hourly.storm Gewitterstufe (js/hires.js), ensDays Tage, deren Menge und
 *              Risiko das Ensemble festgelegt hat (js/ensemble.js)
 * @param base  dieselbe Vorhersage, wie das Modell sie liefert (gleiche Stunden): Art des Niederschlags zu dessen Temperatur
 * @param ens   Kennzahlen des Ensembles (Menge, wo das Modell trocken ist) oder null
 */
export function settle(d, base, { from = 0, to = Infinity, ens = null } = {}) {
  const { ensDays, ...rest } = d;
  const days = dayHours(d), h = d.hourly;
  const mean = new Map(ens?.hours?.mean ? ens.hours.time.map((t, i) => [t, ens.hours.mean[i]]) : []);
  const hourly = { ...h, precip: [...h.precip], snow: [...h.snow], code: [...h.code] };
  const mine = new Set(days.map((_, i) => i).filter((i) => i >= from && i < to));
  for (const i of mine) {
    for (const { i: k } of days[i].hours) {
      const x = settleHour(h, base.hourly, k, mean.get(h.time[k]), !!ensDays?.has(i));
      hourly.precip[k] = x.mm; hourly.snow[k] = x.cm; hourly.code[k] = x.code;
    }
  }
  const out = { ...rest, hourly };
  if (d.current && from === 0) out.current = settleNow(d, base, hourly);
  out.daily = closeDays(out, mine, ensDays);
  return out;
}

/**
 * Tageswerte der Tage `which` aus ihren Stunden: Menge, Schnee, Stunden mit Niederschlag, höchstes Risiko (außer an
 * Tagen des Ensembles: Anteil der Läufe am ganzen Tag) und Symbol aus den Abschnitten.
 */
export function closeDays(d, which, ensDays = null) {
  const daily = dailyFromHours(d, which, ['precip', 'snow', 'precipHours', 'popMax']);
  daily.code = [...daily.code];
  for (const i of which) {
    if (ensDays?.has(i)) daily.popMax[i] = d.daily.popMax[i];
    daily.code[i] = dayCode(d, i) ?? daily.code[i];
  }
  return daily;
}

/**
 * Stunden mit Radar (idx: „Jetzt“ und die nächste): Das Symbol steht fest, Risiko und Menge folgen ihm – sonst stünde
 * „Regen“ neben 5 % oder 0 mm. „Vereinzelt …“ (ein paar Tropfen) braucht keine Menge. Ändert hourly nur in einer Kopie.
 */
export function closeRadar(hourly, idx) {
  const out = { ...hourly, precip: [...hourly.precip], snow: [...hourly.snow], pop: [...hourly.pop] };
  let changed = false;
  for (const k of idx) {
    const code = hourly.code[k];
    if (!isPrecipCode(code)) continue;
    if (out.pop[k] != null && out.pop[k] < SHOW_POP) { out.pop[k] = SHOW_POP; changed = true; }
    if (FEW_CODES.has(code) || out.precip[k] >= MIN_PRECIP) continue;
    out.precip[k] = MIN_PRECIP;
    out.snow[k] = SNOW_CODES.has(code) ? MIN_PRECIP * SNOW_CM_PER_MM : 0;
    changed = true;
  }
  return changed ? out : hourly;
}
