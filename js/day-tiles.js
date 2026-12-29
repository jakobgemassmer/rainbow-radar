// Kacheln im Tagesdetail der Vorschau (js/ui-forecast.js): Werte des ganzen Tages, jede mit ihrem kleinen Bild. Sonne, Mond, Wind,
// Sichtweite und Luftdruck sehen aus wie in „Heute“ (js/ui-tiles.js, js/ui-moon.js), die Bewölkung trägt den Himmel aus dem Wetterkopf.
import * as U from './units.js';
import { heroFx, precipFx } from './fx.js';
import { tempInk } from './temp-color.js';
import { isRoomy } from './wide.js';
import { visTile, pressureTile, sunCard, skyPhase, dayCourse, curved, windSmall, uvBack, visBack, windBack, rhBack, peaks, range, pressureTrend } from './ui-tiles.js';
import { moonTile } from './ui-moon.js';
import { DAY_MID, isRainHour, dayRain, fromNow, skyHours } from './days.js';
import { skyClass } from './weathercodes.js';
import { cloudCode, precipKind } from './wx.js';
import { mean, pick } from './stats.js';
import { GUST_ROUGH, MIN_PRECIP, PRESSURE_LEVEL, PRESSURE_TREND, UV_LEVEL } from './config/thresholds.js';
import { BAR_FULL_MM } from './config/display.js';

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
  const dl = d.daily, today = isToday(i), { mm, cm, hours } = dl.left[i], wet = mm >= MIN_PRECIP, { night, risk } = dayRain(d, i);
  const past = dl.precip[i] - mm, dry = past < MIN_PRECIP / 2;
  // „Bisher: 0 mm“ stimmt nicht, wenn es in der laufenden Stunde regnet: Sie zählt noch zu dem, was kommt
  const so = today ? (dry && isRainHour(d, d.hourIndex) ? '' : `Bisher:${NB}${U.precip(dry ? 0 : past)}`)
    : !wet && dl.wetShare?.[i]?.day != null && ds?.ens?.wetSpan ? `ggf. ${mmSpan(ds.ens.wetSpan)}` : '';
  const sub = today ? 'noch' : wet && hours > 0 ? `/${NB}~${U.fmtNum(hours)}${NB}Std.` : '';
  const foot = [night ? 'Nur nachts' : '', risk != null ? `Risiko${night ? ' tagsüber' : ''}:${NB}${Math.round(risk)}${NB}%` : '', cm > 0 ? `${U.snowDepth(cm).replace(' ', NB)}${NB}Schnee` : '', so];
  return [`${U.precip(mm)}${sub && ` <span class="tile-sub">${sub}</span>`}`, foot.filter(Boolean).join('<br>')];
}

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
 * Höchstwert gegen den Vortag, für heute gegen morgen (von gestern gibt es keine Vorhersage): Zeichen mit „3° wärmer“, dicht darunter,
 * womit verglichen wird. Gerechnet mit den gerundeten Werten, wie sie überall stehen
 */
function versus(d, i) {
  const { tmax } = d.daily, today = isToday(i), a = tmax[today ? 0 : i - 1], b = tmax[today ? 1 : i];
  if (a == null || b == null) return '';
  const diff = Math.round(U.tempValue(b)) - Math.round(U.tempValue(a)), down = diff < 0;
  const text = diff ? `${Math.abs(diff)}° ${diff > 0 ? 'wärmer' : 'kälter'}` : 'Gleich';
  return `<p class="temp-vs"><svg${down ? ' class="down"' : ''} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11"/>${diff ? ARROW : SAME}</svg><b>${text}</b></p><p class="temp-than">${today ? (diff ? 'wird es morgen' : 'bleibt es morgen') : `${diff ? 'als' : 'wie'} ${i === 1 ? 'heute' : 'am Vortag'}`}</p>`;
}

/** Alle Kacheln des Tages i. o: { idx: Stunden, agg: ihre Werte, segs: Tagesabschnitte, ds: Spannen der Modelle, lat, scene: Landschaft (js/scene.js), now (s), storm: Windwarnung (js/warnings.js: windWarning) } */
export function dayTiles(d, i, { idx, agg, segs, ds, lat, scene, now, storm = null }) {
  const dl = d.daily, h = d.hourly;
  const tile = (id, title, big, foot, { mid = '', cls = '', fx = '', word = '' } = {}) => `<section class="tile${cls ? ` ${cls}` : ''}${fx ? ' has-fx' : ''}" aria-labelledby="d-${id}">${fx}
      <h3 class="tile-title" id="d-${id}">${title}</h3>${word ? `<div class="aq-row"><p class="tile-big">${big}</p><span class="aq-word">${word}</span></div>` : `<p class="tile-big">${big}</p>`}${mid}<p class="tile-foot">${foot}</p></section>`;
  const course = dayCourse(d, i, now), clouds = course.of(h.cloud), cloudP = peaks(course.own(clouds));
  // Kachel, die sich umdreht und dann den Verlauf dieses Tages zeigt
  const turn = (id, name, own, o) => curved(`d-${id}`, { name, own, ...o });
  const MID = 'Tagesmittel';

  const wind = dl.windMax[i], gust = dl.gustMax[i], dir = dl.windDir[i];
  // Warnt der DWD vor stärkeren Böen, gilt sein Wert: Sonst stünde unter „Sturmböen, 60–70 km/h“ eine kleinere Zahl
  const warned = storm?.kmh > (gust ?? 0);
  // Bewölkung wie im Tagessymbol darüber: die hellen Stunden, heute ab jetzt (js/days.js: skyHours); den ganzen Verlauf zeigt die Rückseite
  const today = isToday(i), ahead = fromNow(d, idx), seen = skyHours(d, ahead), cover = mean(pick(h.cloud || [], seen)), uv = dl.uvMax[i], sky = cover == null ? null : cloudCode(cover);
  const vis = pick(h.vis || [], idx), visMid = mean(vis), left = dl.left[i], dew = mean(pick(h.dew || [], idx));
  // Weit voraus auch auf der Rückseite nur grob, mit Tageszeit statt Uhrzeit
  const back = windBack(course, h, storm, i >= GUST_ROUGH.fromDay ? (x, k) => `Böen bis ${gustText(i, x, wind, true)} ${course.part(k)}` : undefined);
  // Luftdruck: heute von jetzt bis Mitternacht („Heute“ nennt die nächsten Stunden), sonst vom Anfang bis zum Ende des Tages
  const press = pick(h.pressure || [], today ? [...idx, idx.at(-1) + 1].filter((k) => k >= d.hourIndex) : idx).filter((x) => x != null);
  const trend = pressureTrend(press, today ? PRESSURE_TREND.hpa : PRESSURE_LEVEL.dayHpa);
  const rise = dl.sunrise[i], set = dl.sunset[i];
  return `<div class="tiles day-tiles">
      ${tile('temp', 'Temperatur', `${deg(dl.tmax[i])} <span class="tile-sub">/</span> ${deg(dl.tmin[i])}`, `Gefühlt ${U.temp(dl.feelsMax[i])} / ${U.temp(dl.feelsMin[i])}`, { mid: versus(d, i) })}
      ${tile('regen', 'Niederschlag', ...precipText(d, i, ds), { mid: rainBars(segs), fx: precipFx(U.precipShown(left.mm), dayRain(d, i).kind) })}
      ${turn('wind', 'Wind', windSmall({ windDir: dir, wind, gust }, { id: 'd-wind', note: 'max.', ...(warned ? { gustText: U.wind(storm.kmh, false), foot: 'Sturmwarnung (DWD)' } : { gustText: gustText(i, gust, wind, false) }) }), back)}
      ${turn('uv', 'UV-Index', tile('uv', 'UV-Index', uv != null ? U.fmtNum(U.uvIndex(uv)) : '–', uv != null ? U.uvLevel(uv).label : '',
    { mid: uv != null ? `<div class="uv-bar" aria-hidden="true"><i style="left:${Math.min(100, (uv / UV_LEVEL.extreme) * 100).toFixed(0)}%"></i></div>` : '' }), uvBack(course, h.uv, 'd-uv-g'))}
      ${sunCard(d, i, { id: 'd-sun', title: 'Sonne', now: isToday(i) ? now : null, phase: isToday(i) ? skyPhase(now, rise, set, d.current.isDay) : 'day' })}
      ${moonTile(d.tz, lat, moonTime(d, i), 'd-moon')}
      ${turn('cloud', 'Bewölkung', tile('cloud', 'Bewölkung', U.percent(cover), today && ahead.length < idx.length ? 'Mittel ab jetzt' : seen.length < idx.length ? 'Mittel bei Tageslicht' : MID, sky == null ? {} : { cls: `cloud-tile ${skyClass(sky, true)}`, fx: heroFx(sky, true) }), cloudP && { unit: '%', curve: course.chart(clouds, { zero: true, minSpan: 100, top: 100 }), back: range(U.percent(cloudP.lo.x), U.percent(cloudP.hi.x)) })}
      ${visMid == null ? tile('vis', 'Sichtweite', '–', 'Keine Angabe') : turn('vis', 'Sichtweite', visTile({ tid: 'd-vis', vis: visMid, word: 'im Mittel', code: dl.code[i], isDay: true, scene, big: isRoomy() }), visBack(course, h.vis))}
      ${turn('rh', 'Luftfeuchtigkeit', tile('rh', 'Luftfeuchtigkeit', `${U.percent(agg.rh)}${dew == null ? '' : ' <span class="tile-sub">im Mittel</span>'}`, dew == null ? MID : `Taupunkt ${U.temp(dew)}`), rhBack(course, h.rh))}
      ${pressureTile({ note: 'im Mittel', tid: 'd-druck', hpa: agg.pressure, trend, says: today && trend ? `${trend[0].toUpperCase()}${trend.slice(1)} bis Mitternacht` : '' })}
    </div>`;
}
