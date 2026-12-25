// Kacheln im Tagesdetail der Vorschau (js/ui-forecast.js): Werte des ganzen Tages, jede mit ihrem kleinen Bild. Sonne, Mond, Wind und
// Sichtweite sehen aus wie in „Heute“ (js/ui-tiles.js, js/ui-moon.js), die Bewölkung trägt den Himmel aus dem Wetterkopf.
import * as U from './units.js';
import { esc } from './util.js';
import { heroFx, precipFx, swayStyle } from './fx.js';
import { compassRose, dayCurve } from './dials.js';
import { tempInk } from './charts.js';
import { hills, sunCard, skyPhase, MIN_SPAN } from './ui-tiles.js';
import { moonTile } from './ui-moon.js';
import { DAY_MID, isRainHour } from './days.js';
import { skyClass } from './weathercodes.js';
import { cloudCode, isPrecipCode, precipKind } from './wx.js';
import { mean, min, pick } from './stats.js';
import { GUST_ROUGH, MIN_PRECIP, UV_LEVEL } from './config/thresholds.js';

/** Der Tag heute: Seine Regenangaben gelten ab jetzt (daily.left, js/days.js: rainLeft) und heißen „noch“ */
export const isToday = (i) => i === 0; // die Tage beginnen immer mit heute (js/days.js: fromToday)

/** Böe an Tag i, daneben der Wind: weit voraus nur grob */
export const gustText = (i, gust, wind, withUnit) => (i >= GUST_ROUGH.fromDay ? U.gustRough(gust, wind, GUST_ROUGH.step, withUnit) : U.wind(gust, withUnit));

const NB = '\u00a0';
/** Spanne zweier Mengen: „1,2 bis 6,6 mm“, gleich gerundet nur ein Wert */
export const mmSpan = ([lo, hi]) => (U.precip(lo, false) === U.precip(hi, false) ? U.precip(hi) : `${U.precip(lo, false)} bis ${U.precip(hi)}`);

/** Zeitpunkt (ms) des Mondes an Tag i: heute jetzt (wie in „Heute“), sonst mittags */
export const moonTime = (d, i) => (isToday(i) ? Date.now() : (d.daily.time[i] + DAY_MID) * 1000);

/**
 * Niederschlagskachel [Wert, Fußtext]: groß die Menge, darunter das Risiko und bei Schnee dessen Höhe. Heute steht groß, was
 * noch kommt („6 mm noch“), und unten, was bisher fiel. Ab morgen steht neben der Menge die ungefähre Dauer („6 mm / ~3 Std.“),
 * an einem trockenen Tag unten die Menge der Läufe, die doch Regen rechnen. Regen nur in der Nacht (vor DRY_DAY_FROM Uhr) zählt
 * zur Menge, aber nicht zum Tag.
 */
function precipText(d, i, ds) {
  const dl = d.daily, today = isToday(i), { mm, cm, hours } = dl.left[i], wet = mm >= MIN_PRECIP, night = wet && !isPrecipCode(dl.code[i]);
  const past = dl.precip[i] - mm, dry = past < MIN_PRECIP / 2;
  // „Bisher: 0 mm“ stimmt nicht, wenn es in der laufenden Stunde regnet: Sie zählt noch zu dem, was kommt
  const so = today ? (dry && isRainHour(d, d.hourIndex) ? '' : `Bisher:${NB}${U.precip(dry ? 0 : past)}`)
    : !wet && dl.wetShare?.[i]?.day != null && ds?.ens?.wetSpan ? `ggf. ${mmSpan(ds.ens.wetSpan)}` : '';
  const sub = today ? 'noch' : wet && hours > 0 ? `/${NB}~${U.fmtNum(hours)}${NB}Std.` : '';
  const foot = [night ? 'Nur nachts' : '', dl.popMax[i] != null ? `Risiko${night ? ' tagsüber' : ''}:${NB}${Math.round(dl.popMax[i])}${NB}%` : '', cm > 0 ? `${U.fmtNum(cm, 1)}${NB}cm${NB}Schnee` : '', so];
  return [`${U.precip(mm)}${sub && ` <span class="tile-sub">${sub}</span>`}`, foot.filter(Boolean).join('<br>')];
}

/** mm – so viel in einem Tagesabschnitt füllt die Höhe mindestens: Wenig Regen soll nicht wie viel aussehen */
const BAR_FULL_MM = 2;
/** Menge je Tagesabschnitt (Reihenfolge wie die vier Spalten oben), vergangene blass */
function rainBars(segs) {
  const mm = segs.map((s) => s.agg?.precip ?? 0), top = Math.max(BAR_FULL_MM, ...mm);
  return `<div class="day-bars" aria-hidden="true">${segs.map((s, k) => {
    const wet = mm[k] >= MIN_PRECIP, snow = wet && precipKind(mm[k], s.agg.snow, s.agg.code, s.agg.tmean) === 'snow';
    return `<i class="${wet ? (snow ? 'snow' : 'rain') : 'dry'}${s.past ? ' past' : ''}" style="height:${wet ? Math.round((mm[k] / top) * 100) : 0}%"></i>`;
  }).join('')}</div>`;
}

const deg = (v) => (v == null ? U.temp(v) : `<span style="${tempInk(v)}">${U.temp(v)}</span>`);

const ARROW = '<path d="M12 17V7.4M7.5 11.6 12 7.1l4.5 4.5"/>', SAME = '<path d="M7.5 10h9M7.5 14h9"/>';
/**
 * Höchstwert gegen den Vortag, für heute gegen morgen (von gestern gibt es keine Vorhersage): { mid: Zeichen mit „3° wärmer“,
 * foot: womit verglichen wird }. Gerechnet mit den gerundeten Werten, wie sie überall stehen
 */
function versus(d, i) {
  const { tmax } = d.daily, today = isToday(i), a = tmax[today ? 0 : i - 1], b = tmax[today ? 1 : i];
  if (a == null || b == null) return { mid: '', foot: '' };
  const diff = Math.round(U.tempValue(b)) - Math.round(U.tempValue(a)), kind = diff > 0 ? 'warmer' : diff < 0 ? 'colder' : 'same';
  const text = diff ? `${Math.abs(diff)}° ${diff > 0 ? 'wärmer' : 'kälter'}` : 'Gleich';
  return { mid: `<p class="temp-vs"><svg class="${kind}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/>${diff ? ARROW : SAME}</svg><b>${text}</b></p>`,
    foot: `${today ? (diff ? 'wird es morgen' : 'bleibt es morgen') : `${diff ? 'als' : 'wie'} ${i === 1 ? 'heute' : 'am Vortag'}`}<br>` };
}

/** Alle Kacheln des Tages i. o: { idx: Stunden, agg: ihre Werte, segs: Tagesabschnitte, ds: Spannen der Modelle, lat, now (s) } */
export function dayTiles(d, i, { idx, agg, segs, ds, lat, now }) {
  const dl = d.daily, h = d.hourly;
  const tile = (id, title, big, foot, { mid = '', cls = '', fx = '', word = '' } = {}) => `<section class="tile${cls ? ` ${cls}` : ''}${fx ? ' has-fx' : ''}" aria-labelledby="d-${id}">${fx}
      <h3 class="tile-title" id="d-${id}">${title}</h3>${word ? `<div class="aq-row"><p class="tile-big">${big}</p><span class="aq-word">${word}</span></div>` : `<p class="tile-big">${big}</p>`}${mid}<p class="tile-foot">${foot}</p></section>`;
  const curve = (key, o) => dayCurve(idx.map((k) => h[key][k]), { minSpan: MIN_SPAN[key === 'rh' ? 'humidity' : key], ...o });
  const MID = 'Tagesmittel';

  const wind = dl.windMax[i] ?? agg.wind, gust = dl.gustMax[i] ?? agg.gust, dir = dl.windDir[i];
  const uv = dl.uvMax[i], sky = agg.cloud == null ? null : cloudCode(agg.cloud);
  const vis = pick(h.vis || [], idx), visMid = mean(vis), left = dl.left[i], dew = mean(pick(h.dew || [], idx));
  const vs = versus(d, i);
  const rise = dl.sunrise[i], set = dl.sunset[i];
  return `<div class="tiles day-tiles">
      ${tile('temp', 'Temperatur', `${deg(dl.tmax[i])} <span class="tile-sub">/</span> ${deg(dl.tmin[i])}`, `${vs.foot}Gefühlt ${U.temp(dl.feelsMax[i])} / ${U.temp(dl.feelsMin[i])}`, { mid: vs.mid })}
      ${tile('regen', 'Niederschlag', ...precipText(d, i, ds), { mid: rainBars(segs), fx: precipFx(U.precipShown(left.mm), precipKind(left.mm, left.cm, dl.code[i])) })}
      <section class="tile wind-s" aria-labelledby="d-wind"><h3 class="tile-title" id="d-wind">Wind</h3>
        ${dir != null ? `<span class="sr-only">Wind aus ${esc(U.compassLong(dir))}</span>` : ''}
        <div class="ws">${compassRose(dir, wind, swayStyle(wind, gust), true, 'd-clip')}<div class="ws-n"><p><b>${U.wind(wind, false)}</b> ${U.windUnit()}</p><p><b>${gustText(i, gust, wind, false)}</b> Böen</p></div></div>
        <p class="tile-foot">${esc(U.beaufortText(wind))}</p></section>
      ${tile('uv', 'UV-Index', uv != null ? U.fmtNum(Math.round(uv)) : '–', uv != null ? U.uvLevel(uv).label : '',
    { mid: uv != null ? `<div class="uv-bar" aria-hidden="true"><i style="left:${Math.min(100, (uv / UV_LEVEL.extreme) * 100).toFixed(0)}%"></i></div>` : '' })}
      ${sunCard(d, i, { id: 'd-sun', title: 'Sonne', now: isToday(i) ? now : null, phase: isToday(i) ? skyPhase(now, rise, set, d.current.isDay) : 'day' })}
      ${moonTile(d.tz, lat, moonTime(d, i), 'd-moon')}
      ${tile('cloud', 'Bewölkung', U.percent(agg.cloud), MID, sky == null ? {} : { cls: `cloud-tile ${skyClass(sky, true)}`, fx: heroFx(sky, true) })}
      ${visMid == null ? tile('vis', 'Sichtweite', '–', 'Keine Angabe') : tile('vis', 'Sichtweite', U.visibility(visMid), `Ganzer Tag: ab ${U.visibility(min(vis))}`, { word: U.visWord(visMid), mid: hills(visMid) })}
      ${tile('rh', 'Luftfeuchtigkeit', `${U.percent(agg.rh)}${dew == null ? '' : ' <span class="tile-sub">im Mittel</span>'}`, dew == null ? MID : `Taupunkt ${U.temp(dew)}`, { mid: curve('rh') })}
      ${tile('druck', 'Luftdruck', U.pressure(agg.pressure), MID, { mid: curve('pressure', { cls: 'cv-press' }) })}
    </div>`;
}
