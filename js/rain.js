// Regen und Schnee: Risiko und Menge an allen Tagen nach einer Regel. (Hier heißt alles Regen; ob Regen oder Schnee fällt,
// entscheidet js/settle.js nach der Temperatur.)
//
// Zutaten (withRain): Risiko und mittlere Menge je Stunde aus derselben Quelle, dazu der Anteil mit mindestens
// ENSEMBLE.wetMm je Abschnitt und Tag. Heute und morgen Ensemble und Feinmodelle gemischt (HIRES), danach das Ensemble;
// fehlt es, einzelne Wettermodelle (js/spread.js), und bis die geladen sind, die Vorhersage selbst.
//
// Regel (rainDay, geprüft in tests/rules.mjs):
//  - Eine Stunde ist nass ab RAIN_FROM Risiko. Ihre Menge ist das Mittel aller Läufe, mindestens MIN_PRECIP – so beginnt
//    sie an der Grenze klein und wächst mit dem Risiko. Darunter: 0 mm.
//  - Erreicht ein Abschnitt oder der Tag RAIN_FROM (die Läufe erwarten Regen, sind aber beim Zeitpunkt uneins), ohne dass
//    eine Stunde nass ist, werden die wahrscheinlichsten zusammenhängenden Stunden nass: so viele, wie die Läufe dort im
//    Mittel erwarten (Summe der Risiken), mindestens eine. Die Menge ist dann mindestens wetMm.
//  - Ab MEDIAN_FROM_DAY ist der Zeitpunkt fast immer offen. Dort hat jeder Abschnitt mit Regen mindestens so viele nasse
//    Stunden, und die Menge eines Regentags ist das Mittel aller Läufe für den ganzen Tag: Was sie für die trockenen Stunden
//    rechnen, kommt zu den nassen dazu (Tag und Nacht davor getrennt) – sonst fehlte rund ein Drittel.
//  - Das Risiko eines Abschnitts ist der Anteil ab wetMm, aber nie kleiner als das seiner höchsten Stunde; das des Tages
//    nie kleiner als das seiner Abschnitte ab 6 Uhr (rainRisk). Die Nacht davor zählt nicht zum Tag, nur zur Menge
//    (heute auch zum Risiko, solange sie läuft).
// So steht ab RAIN_FROM überall ein Regensymbol mit Menge und darunter nirgends – ob Stunde, Abschnitt oder Tag.
import { HIRES, MIN_PRECIP, RAIN_FROM, ENSEMBLE, DRY_DAY_FROM, MEDIAN_FROM_DAY } from './config/thresholds.js';
import { mixShare, stormLevel } from './hires.js';
import { heavyHours } from './runs.js';
import { SEGMENTS, dayHours, segmentHours, fromNow, isRainHour, isRunning } from './days.js';
import { max } from './stats.js';

const percent = (share) => (share == null ? null : Math.round(share * 100));

/**
 * Zutaten der Tage from … to (ausschließlich): hourly.pop (Risiko in %), hourly.precip (mittlere Menge), hourly.storm
 * (Gewitterstufe der Feinmodelle, js/hires.js), hourly.heavy (Anteil der Läufe mit Starkregen) und daily.wetShare
 * [{ day, segs }]: Anteile ab wetMm in %, null ohne Quelle. Gemessene Stunden (hourly.rainSeen, js/sunobs.js) bleiben.
 * ens: Kennzahlen des Ensembles oder der einzelnen Modelle ({ hours, days }, js/ensemble.js) oder null; hires: der
 * Feinmodelle (js/hires.js) oder null. Gibt eine Kopie zurück.
 */
export function withRain(d, ens, hires, { from = 0, to = Infinity } = {}) {
  const h = d.hourly, days = dayHours(d);
  const index = (time) => new Map(time?.map((t, i) => [t, i]));
  const eAt = index(ens?.hours.time), fAt = index(hires?.time);
  const eDay = new Map(ens?.days.map((x) => [x.t, x])), fDay = new Map(hires?.days.map((x) => [x.t, x]));
  const pop = [...h.pop], precip = [...h.precip], storm = h.storm ? [...h.storm] : h.time.map(() => 0);
  const alone = heavyHours(h.precip), heavy = h.heavy ? [...h.heavy] : h.time.map(() => 0);
  const wetShare = d.daily.wetShare ? [...d.daily.wetShare] : d.daily.time.map(() => null);
  days.forEach(({ hours }, i) => {
    if (i < from || i >= to) return;
    for (const { i: k } of hours) {
      if (h.rainSeen?.[k]) continue;
      const e = eAt.get(h.time[k]), f = fAt.get(h.time[k]);
      const risk = h.pop[k] == null ? null : h.pop[k] / 100, own = { p: risk, mean: h.precip[k], heavy: alone[k] ? risk : 0 };
      const known = e != null && ens.hours.p[e] != null;
      const mix = (key) => mixShare(known ? ens.hours[key][e] : own[key], hires?.[key][f], hires?.n[f] ?? 0);
      const p = mix('p');
      if (p == null) continue; // kein Risiko bekannt: die Menge der Vorhersage entscheidet
      pop[k] = percent(p);
      precip[k] = mix('mean');
      heavy[k] = mix('heavy');
      const level = f == null ? 0 : stormLevel(hires.cape[f], hires.lpi[f]);
      storm[k] = level >= HIRES.stormLevel ? level : 0;
    }
    // Der Anteil gilt für den ganzen Zeitraum: Ist davon schon etwas vorbei, zählen nur noch die Stunden
    const open = (h0) => { const first = hours.find((x) => x.h >= h0); return first && first.i >= (d.hourIndex ?? 0); };
    const e = eDay.get(d.daily.time[i]), f = fDay.get(d.daily.time[i]);
    const mix = (a, b) => percent(mixShare(a?.p, b?.p, b?.n ?? 0));
    wetShare[i] = {
      day: open(DRY_DAY_FROM) ? mix(e?.day, f?.day) : null,
      segs: SEGMENTS.map((s, j) => (open(s.from) ? mix(e?.segs[j], f?.segs[j]) : null)),
    };
  });
  return { ...d, hourly: { ...h, pop, precip, storm, heavy }, daily: { ...d.daily, wetShare } };
}

/** Nasse Stunde? ab RAIN_FROM Risiko; ohne Angabe zum Risiko entscheidet die Menge */
const isWet = (pop, mm) => (pop == null ? mm >= MIN_PRECIP : pop >= RAIN_FROM);

const DAY_FROM = SEGMENTS.findIndex((s) => s.from >= DRY_DAY_FROM); // erster Abschnitt, der zum Tag zählt (ohne die Nacht)

/**
 * Die Regel für einen Tag: legt in pop (%) und precip (mm) – Kopien der Zutaten – fest, welche seiner Stunden nass sind.
 * hours: Stunden des Tages i ab heute (js/days.js: dayHours), share: { day, segs } (daily.wetShare) oder null.
 * Gibt die angehobenen Stunden zurück: Für sich allein sind sie nicht wahrscheinlich, ihr Zeitpunkt ist offen.
 */
export function rainDay(hours, pop, precip, share, i) {
  const segs = segmentHours(hours), wet = (k) => isWet(pop[k], precip[k]);
  const day = segs.slice(DAY_FROM).flat();
  const total = (idx, a = precip) => idx.reduce((s, k) => s + (a[k] ?? 0), 0);
  const late = i >= MEDIAN_FROM_DAY, lifted = [];
  /** So viele nasse Stunden, wie die Läufe im Abschnitt erwarten: die wahrscheinlichsten am Stück auf mindestens RAIN_FROM */
  const lift = (idx) => {
    const n = Math.max(1, Math.round(total(idx, pop) / 100));
    if (!idx.length || idx.filter(wet).length >= n) return;
    const spells = idx.slice(n - 1).map((_, a) => idx.slice(a, a + n));
    const likelier = (a, b) => ((total(b, pop) - total(a, pop) || total(b) - total(a)) > 0 ? b : a);
    for (const k of spells.reduce(likelier)) if (!(pop[k] >= RAIN_FROM)) { pop[k] = RAIN_FROM; lifted.push(k); }
  };
  /** Regnet es im Zeitraum, dann zusammen mindestens so viel mm */
  const atLeast = (idx, mm) => {
    const sum = total(idx);
    if (sum > 0 && sum < mm) for (const k of idx) if (precip[k]) precip[k] *= mm / sum;
  };
  const risks = segs.map((_, j) => share?.segs[j] ?? null);
  segs.forEach((idx, j) => { if (idx.some(wet) ? late : risks[j] >= RAIN_FROM) lift(idx); });
  const best = segs.reduce((a, idx, j) => (j >= DAY_FROM && idx.length && (a < 0 || (risks[j] ?? 0) > (risks[a] ?? 0)) ? j : a), -1);
  if (best >= 0 && share?.day >= RAIN_FROM && !day.some(wet)) lift(segs[best]);
  const means = [...segs, day].map((idx) => [idx, total(idx)]);
  for (const { i: k } of hours) if (precip[k] != null || pop[k] != null) precip[k] = wet(k) ? Math.max(precip[k] ?? 0, MIN_PRECIP) : 0;
  if (late) for (const [idx, mm] of means) atLeast(idx, mm);
  segs.forEach((idx, j) => { if (risks[j] >= RAIN_FROM) atLeast(idx, ENSEMBLE.wetMm); });
  if (share?.day >= RAIN_FROM) atLeast(day, ENSEMBLE.wetMm);
  // auf Zehntel gerundet, der Rest geht in die nächste nasse Stunde: Die sichtbaren Stunden ergeben die Tagesmenge
  let rest = 0;
  for (const { i: k } of hours) {
    if (!(precip[k] > 0)) continue;
    const mm = precip[k] + rest;
    precip[k] = Math.max(MIN_PRECIP, Math.round(mm * 10) / 10);
    rest = mm - precip[k];
  }
  return lifted;
}

/**
 * Risiko (%) je Abschnitt und für den Tag, passend zu den Stunden: { segs, day }; heute und im laufenden Abschnitt ab jetzt
 * (js/days.js: fromNow). Der Rest der laufenden Nacht zählt zu heute, wie beim Tagessymbol (dayCode). Zeigt keine Stunde
 * Regen (das Radar hat ihn gestrichen), gilt der Anteil des Zeitraums nicht mehr, wenn er ihn verlangte. null: Regen, dessen Risiko niemand nennt.
 */
export function rainRisk(d, i) {
  const { pop } = d.hourly, share = d.daily.wetShare?.[i];
  const risk = (own, his, wet) => {
    const v = max([...his, wet || own < RAIN_FROM ? own : null].filter((x) => x != null));
    return wet && !(v >= RAIN_FROM) ? null : v;
  };
  const day = dayHours(d)[i], today = isRunning(d, day);
  const idx = segmentHours(day.hours).map((list) => fromNow(d, list)), wet = idx.map((list) => list.some((k) => isRainHour(d, k)));
  const segs = idx.map((list, j) => risk(share?.segs[j], list.map((k) => pop[k]), wet[j]));
  const due = (_, j) => (today || j >= DAY_FROM) && idx[j].at(-1) >= (d.hourIndex ?? 0); // Abschnitte, die noch nicht vorbei sind
  return { segs, day: risk(share?.day, segs.filter(due), wet.filter(due).some(Boolean)) };
}
