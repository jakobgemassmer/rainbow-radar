// Kacheln von „Heute“ (js/ui-today.js setzt sie ins Raster, js/tiles.js sagt, welche breit sind). Breite zeigen neben dem Wert den
// Verlauf des Tages (0 bis 24 Uhr), schmale drehen sich beim Antippen um und zeigen ihn dann, auch wenn er den ganzen Tag bei 0 bleibt.
// Das Tagesdetail der Vorschau (js/day-tiles.js) nutzt dieselben Bausteine.
import * as U from './units.js';
import { esc } from './util.js';
import { fmtHourShort, fmtTime, fmtHMin } from './time.js';
import { dayHours, SEGMENTS } from './days.js';
import { precipFx, swayStyle } from './fx.js';
import { daySpan, warningsIn, windWarning } from './warnings.js';
import { sunArc, sunMark, sunDot, compassRose, dayCurve, barometer } from './dials.js';
import { sceneSvg } from './scene.js';
import { skyClass, isFog } from './weathercodes.js';
import { precipKind } from './wx.js';
import { pollenSelection, inPollenDomain, POLLEN_LEVELS } from './air.js';
import { sunDay, sunRuns } from './sun.js';
import { getSettings } from './state.js';
import { isWide } from './wide.js';
import { frozen } from './config/freeze.js';
import { PRECIP_SUM_H, MIN_SPAN } from './config/display.js';
import { AQI_LEVELS, PRESSURE_LEVEL, PRESSURE_TREND, SKY_GLOW_MIN, TWILIGHT_MIN, UV_LEVEL } from './config/thresholds.js';

// ---------- Verlauf und Umdrehen ----------

/** h – Abstand der Zeitmarken unter dem Verlauf: 0, 6, 12, 18 */
const MARK_H = 6;
/** Feste Skalen der Verläufe, Farben wie auf den Balken der Kacheln (css/app.css: .uv-bar, .aq-bar): [Wert, Farbe] */
const UV_SCALE = frozen({ ticks: [0, UV_LEVEL.high, UV_LEVEL.extreme], colors: [[0, 'var(--lv-low)'], [0.3, 'var(--lv-mod)'], [0.55, 'var(--lv-high)'], [0.78, 'var(--lv-vhigh)'], [1, 'var(--lv-ext)']].map(([x, c]) => [x * UV_LEVEL.extreme, c]) });
const AQ_SCALE = frozen({ ticks: [0, 50, 100], colors: AQI_LEVELS.map(([x]) => [x, `var(--aq-${x})`]) });
const flipped = new Set(); // umgedrehte Kacheln
/** Titel mit Zusatz, wofür der Wert gilt: „Wind aktuell“, „Luftdruck im Mittel“ */
const noted = (name, note) => `${esc(name)}${note ? ` <span class="tt-n">${note}</span>` : ''}`;
/** Alle wieder mit der Vorderseite zeigen, deren Kennung mit start beginnt */
export const resetFlips = (start = '') => { for (const id of flipped) if (id.startsWith(start)) flipped.delete(id); };

/** Kachel umdrehen (el: ihr .flip) */
export function flipTile(el) {
  const id = el.dataset.flip, on = !flipped.has(id);
  if (on) flipped.add(id); else flipped.delete(id);
  setFlip(el, on);
}
/** Vorder- oder Rückseite zeigen, ohne es sich zu merken */
export function setFlip(el, on) {
  el.classList.toggle('on', on);
  el.querySelector('.tile').setAttribute('aria-hidden', String(on));
  el.querySelector('.tile-back').setAttribute('aria-hidden', String(!on));
  el.querySelector('.flip-btn').setAttribute('aria-pressed', String(on));
}

/**
 * Verlauf von Tag i (js/days.js: dayHours): of(Reihe) – ihre Werte von 0 bis 24 Uhr, chart(Werte, o) – Kurve mit Achsen (dayCurve),
 * own(Werte) – ohne die Stunde ab 24 Uhr, die nur die Kurve schließt (sie gehört zum nächsten Tag), clock(k) – „15 Uhr“, when(k) – „um 15 Uhr“,
 * part(k) – „am Abend“. now: Zeit (s) für den Punkt auf der Kurve
 */
export function dayCourse(d, i, now) {
  const { tz } = d, all = d.hourly.time, idx = dayHours(d)[i].hours.map((x) => x.i), end = idx.at(-1) + 1;
  const full = end < all.length ? [...idx, end] : idx; // bis 24 Uhr
  const hourOf = (k) => +fmtHourShort(all[k], tz), from = all[full[0]], share = (now - from) / (all[full.at(-1)] - from);
  const clock = (j) => `${hourOf(full[j])}\u00a0Uhr`;
  const marks = (n) => idx.flatMap((k, j) => (hourOf(k) % MARK_H ? [] : [{ at: j / n, text: String(hourOf(k)) }]));
  return {
    idx, of: (arr) => full.map((k) => arr?.[k] ?? null), own: (v) => v.slice(0, idx.length), clock, when: (j) => `um\u00a0${clock(j)}`,
    part: (j) => SEGMENTS.find((s) => hourOf(full[j]) < s.to).at,
    chart: (v, o) => dayCurve(v, { marks: marks(o.bars ? v.length : v.length - 1), now: share >= 0 && share <= 1 ? share : null, label: (x) => U.fmtNum(x, x % 1 ? 1 : 0), ...o }),
  };
}

/**
 * Kachel in beiden Größen: { id, name, unit, title, note, backTitle, left, extra, foot, wideFoot, back, curve, fx, own }.
 * note: Zusatz zum Titel (noted), backTitle: Titel der Rückseite, wenn er nicht name ist,
 * left: Wert (und Wort), extra: nur schmal (Skala), back: Satz unter dem Verlauf, unit: Einheit seiner Achse,
 * zeroAll: den ganzen Tag 0 – nur auf der Rückseite gezeigt, nicht in der breiten Kachel, own: eigene schmale Vorderseite
 */
const flat = (t, big) => `<section class="tile${big ? ' tile-w' : ''}${t.fx ? ' has-fx' : ''}"${t.id ? ` id="${t.id}"` : ''} aria-labelledby="${t.tid}">${t.fx || ''}
      <h3 class="tile-title" id="${t.tid}">${noted(t.title || t.name, t.note)}</h3>
      ${big ? `<div class="tw"><div class="tw-l">${t.left}</div>${t.curve}</div>` : `${t.left}${t.extra || ''}`}
      <p class="tile-foot">${(big && t.wideFoot) || t.foot || ''}</p>
    </section>`;
export function curved(key, t, big = false) {
  if (big && t.curve && !t.zeroAll) return flat(t, true);
  const front = t.own || flat(t, false);
  if (!t.curve || big) return front;
  const on = flipped.has(key);
  return `<div class="flip${on ? ' on' : ''}" data-flip="${key}">${front.replace('<section ', `<section aria-hidden="${on}" `)}
      <div class="tile-back" aria-hidden="${!on}"><p class="bk-t">${esc(t.backTitle || t.name)}${t.unit ? ` <span>${t.unit}</span>` : ''}</p>${t.curve}<p class="bk-f">${t.back}</p></div>
      <button type="button" class="flip-btn" aria-pressed="${on}" aria-label="${esc(t.backTitle || t.name)}: Verlauf des Tages, ${esc(t.back)}"></button>
    </div>`;
}

/** Höchster und tiefster Wert einer Reihe mit Stelle; null ohne Werte */
export function peaks(v) {
  const list = v.map((x, i) => ({ x, i })).filter((p) => p.x != null);
  if (list.length < 2) return null;
  return { hi: list.reduce((a, b) => (b.x > a.x ? b : a)), lo: list.reduce((a, b) => (b.x < a.x ? b : a)) };
}

/** „1008 bis 1016 hPa“, gleich: „Bleibt bei 62 %“ */
export const range = (lo, hi) => (lo === hi ? `Bleibt bei ${hi}` : `${lo.split(/\s/)[0]} bis ${hi}`);

// Rückseiten, in „Heute“ und im Tagesdetail gleich: { unit, curve, back }; t: dayCourse
export function rhBack(t, series) {
  const v = t.of(series), p = peaks(t.own(v));
  return p ? { unit: '%', curve: t.chart(v, { minSpan: MIN_SPAN.humidity, top: 100 }), back: range(U.percent(p.lo.x), U.percent(p.hi.x)) } : {};
}
export function uvBack(t, series, id) {
  const v = t.of(series), hi = peaks(t.own(v))?.hi, top = hi && U.uvIndex(hi.x);
  return hi ? { curve: t.chart(v, { scale: UV_SCALE, id }), back: top > 0 ? `Max. ${U.fmtNum(top)} ${t.when(hi.i)}` : 'Bleibt bei 0', zeroAll: !top } : {};
}
export function visBack(t, series) {
  const v = t.of(series), lo = peaks(t.own(v))?.lo;
  return lo ? { unit: U.visUnit(), curve: t.chart(v.map((x) => (x == null ? x : U.visValue(x))), { zero: true, minSpan: U.visValue(MIN_SPAN.vis) }), back: `Ab ${U.visibility(lo.x)} ${t.when(lo.i)}` } : {};
}
/** Böen, dünn darunter der Wind, gestrichelt der Wert der Warnung; say: Satz zur stärksten Böe (km/h) und ihrer Stelle, storm: js/warnings.js: windWarning */
export function windBack(t, h, storm = null, say = (gust, k) => `Böen ${U.wind(gust)} ${t.when(k)}`) {
  const own = (v) => v.map((x) => (x == null ? x : U.windValue(x))), of = (series) => own(t.of(series)), hi = peaks(t.own(t.of(h.gust)))?.hi;
  const limit = storm && { v: own(t.of(h.time).map((x) => (x == null ? x : storm.at(x)))), cls: `lvl-${storm.level}` };
  return hi ? { unit: U.windUnit(), curve: t.chart(of(h.gust), { zero: true, minSpan: U.windValue(MIN_SPAN.wind), second: of(h.wind), limit }), back: storm?.kmh > hi.x ? `Bis ${U.wind(storm.kmh)} laut DWD` : say(hi.x, hi.i) } : {};
}

// ---------- Alle Kacheln ----------

/** Zusatz im Titel der Kacheln, deren Wert für jetzt gilt */
const NOW = 'aktuell';
const NO_VALUE = 'Gerade keine Angabe';
/** Kachel, deren Wert gerade fehlt: Sie bleibt an ihrem Platz und sagt es */
const empty = (tid, name, title = name) => flat({ name, title, tid, left: '<p class="tile-big">–</p>', foot: NO_VALUE }, false);

/** { id: (breit) => HTML }, '' nur, wo es den Wert nie gibt (Pollen außerhalb Europas); short: { id: Text } für die Zeilen unter „Weitere Werte“. ti: heutiger Tag, now: Zeit (s) */
export function tilesOf(d, ti, { air, scene, place, warnings = [] }, now) {
  const c = d.current, h = d.hourly, s = d.hourIndex, today = dayCourse(d, ti, now), { of, when, clock, chart } = today;
  const from = (arr) => (arr || []).slice(s, s + PRECIP_SUM_H);

  // UV und Pollen: Heute bzw. ab 30 Min. nach Sonnenuntergang Morgen – wie die Sonnenkachel
  const day = sunDay(d, ti, now), tomorrow = day.label === 'Morgen';

  // Luftfeuchtigkeit: Der Titel ist zu lang für den Zusatz, er steht neben dem Wert wie im Tagesdetail
  const humidity = { name: 'Luftfeuchtigkeit', tid: 't-luftfeuchtigkeit', left: `<p class="tile-big">${U.percent(c.rh)}${c.rh == null ? '' : ` <span class="tile-sub">${NOW}</span>`}</p>`, foot: c.dew != null ? `Taupunkt ${U.temp(c.dew)}` : '', ...rhBack(today, h.rh) };
  if (humidity.back) humidity.wideFoot = [humidity.foot, humidity.back].filter(Boolean).join(' · ');

  // UV: heute der Wert von jetzt (nachts 0) und der Höchstwert, morgen der Höchstwert
  const uvMax = d.daily.uvMax[day.i], uvShown = tomorrow ? uvMax : c.isDay ? c.uv : 0;
  const uvPos = Math.min(100, ((uvShown || 0) / UV_LEVEL.extreme) * 100);
  const uvBig = uvShown != null ? U.fmtNum(U.uvIndex(uvShown)) : tomorrow ? '–' : '0';
  const uvLabel = uvMax != null ? U.uvLevel(uvMax).label.toLowerCase() : '';
  const uv = { name: 'UV-Index', title: tomorrow ? 'UV · Morgen' : 'UV', note: tomorrow ? '' : NOW, backTitle: `UV · ${day.label}`, tid: 't-uv', left: `<p class="tile-big">${uvBig}</p>`, extra: `<div class="uv-bar" aria-hidden="true"><i style="left:${uvPos}%"></i></div>`,
    foot: esc(uvMax == null ? '' : tomorrow ? `Höchstwert – ${uvLabel}` : `Heute max. ${U.fmtNum(U.uvIndex(uvMax))} – ${uvLabel}`), ...uvBack(tomorrow ? dayCourse(d, day.i, now) : today, h.uv, 'uv-g') };

  // Niederschlag: Menge der laufenden Stunde mit Radarabgleich – dieselbe Zahl wie „Jetzt“ in der Stundenleiste
  const sum24 = from(h.precip).reduce((a, x) => a + (x || 0), 0), hourPrecip = h.precip[s] ?? c.precip ?? 0;
  // Animation nur, wenn der angezeigte Wert über 0 liegt (nicht bei "0 mm" oder gerundet "0,0"); Regen, Schnee oder beides wie
  // der angezeigte Wert: die laufende Stunde (nicht die nächsten 24 h)
  const kind = precipKind(hourPrecip, h.snow?.[s], c.code), mm = today.idx.map((k) => h.precip[k]), mmP = peaks(mm), dry = !!mmP && !(U.precipShown(mmP.hi.x) > 0);
  const precip = { name: 'Niederschlag', unit: U.precipUnit(), tid: 't-niederschlag', left: `<p class="tile-big">${U.precip(hourPrecip)} <span class="tile-sub">in dieser Stunde</span></p>`, foot: `Nächste ${PRECIP_SUM_H}h: ${U.precip(sum24)}`, fx: precipFx(U.precipShown(hourPrecip), kind),
    curve: mmP && chart(mm.map((x) => U.precipShown(x)), { bars: today.idx.map((k, i) => (precipKind(mm[i] || 0, h.snow?.[k], h.code[k]) === 'snow' ? 'cv-snow' : 'cv-rain')), zero: true, minSpan: U.precipShown(1) }), back: mmP && (dry ? `Heute ${U.precip(0)}` : `Spitze heute ${clock(mmP.hi.i)}`), zeroAll: dry };

  // Sichtweite: schmal wie breit ein Bild (im breiten Fenster immer die breite Landschaft), der Verlauf steht auf der Rückseite
  const view = (big) => (c.vis == null ? empty('t-vis', 'Sichtweite') : curved('vis', { name: 'Sichtweite', ...visBack(today, h.vis), own: visTile({ note: NOW, id: 'vis-tile', tid: 't-vis', vis: c.vis, code: c.code, isDay: c.isDay, scene, big: big || isWide() }) }));

  // Luftdruck mit der Änderung in den nächsten PRESSURE_TREND.hours Stunden
  const way = pressureTrend((h.pressure || []).slice(s, s + PRESSURE_TREND.hours + 1), PRESSURE_TREND.hpa), trend = way && `${way} (${PRESSURE_TREND.hours}\u00a0Std.)`;
  const pressure = (big) => pressureTile({ note: NOW, tid: 't-luftdruck', hpa: c.pressure, trend, big });

  // Europäischer Luftqualitätsindex: Zahl, Stufe, Skala 0…100, Hauptschadstoff
  const aqi = air?.aqi, aq = aqi ? of(h.time).map((t) => aqi.hours?.get(t) ?? null) : [], aqP = peaks(today.own(aq));
  const airTile = aqi && { id: 'aqi-tile', name: 'Luftqualität', note: NOW, tid: 't-aqi', left: `<div class="aq-row"><p class="tile-big">${aqi.value}</p><span class="aq-word">${esc(aqi.label)}</span></div>`,
    extra: `<div class="aq-bar" aria-hidden="true"><i style="left:${Math.min(100, Math.max(0, aqi.value))}%"></i></div>`, foot: esc(aqi.main ? `Vor allem ${aqi.main}` : 'Saubere Luft'),
    curve: aqP && chart(aq, { scale: AQ_SCALE, id: 'aq-g' }), back: aqP && `Max. ${U.fmtNum(Math.round(aqP.hi.x))} ${when(aqP.hi.i)}` };

  // Wind: breit mit großem Kompass, schmal mit kleinem, vorn immer die Werte von jetzt; Rückseite mit Wind und Böen des Tages und dem
  // Wert der Sturmwarnung (die steht auch im Banner und im Fazit)
  const storm = windWarning(warningsIn(warnings, daySpan(d.daily.time, ti, now)));
  const wind = { name: 'Wind', own: windSmall(c, { note: NOW }), ...windBack(today, h, storm) };

  const make = (key, t) => (big) => curved(key, t, big);
  const words = (...list) => list.filter(Boolean).join(', '), plants = tomorrow ? air?.pollenTomorrow : air?.pollen, pollenHere = !!place && inPollenDomain(place.lat, place.lon), sunS = d.daily.sunshine?.[day.i];
  const short = {
    sun: sunS != null ? `${fmtHMin(sunS)}${tomorrow ? ' morgen' : ''}` : '',
    wind: c.wind != null ? words(U.wind(c.wind), c.gust != null && `Böen ${U.wind(c.gust, false)}`) : '',
    precip: `${U.precip(sum24)} in ${PRECIP_SUM_H} Stunden`,
    uv: uvMax != null ? `${tomorrow ? 'morgen bis' : 'bis'} ${U.fmtNum(U.uvIndex(uvMax))}, ${uvLabel}` : '',
    aqi: aqi ? words(aqi.value, aqi.label.toLowerCase()) : NO_VALUE, vis: c.vis != null ? words(U.visibility(c.vis), U.visWord(c.vis, isFog(c.code)).replace(/^[^N]/, (x) => x.toLowerCase())) : NO_VALUE,
    pollen: plants ? pollenHead(plants) : pollenHere ? NO_VALUE : '', humidity: c.rh != null ? U.percent(c.rh) : '',
    pressure: c.pressure != null ? words(U.pressure(c.pressure), trend) : '',
  };
  return {
    short,
    sun: (big) => sunTile(d, day, now, big),
    wind: (big) => (big ? windWide(c) : curved('wind', wind, false)),
    humidity: make('humidity', humidity), uv: make('uv', uv), aqi: airTile ? make('aqi', airTile) : () => empty('t-aqi', 'Luftqualität'), precip: make('precip', precip), vis: view, pressure,
    pollen: () => (plants || !pollenHere ? pollenTile(plants, day.label) : empty('t-pollen', 'Pollen', `Pollen · ${day.label}`)),
  };
}

// ---------- Wind ----------

const windDir = (c) => `<span class="sr-only" id="t-wind-dir">${c.windDir != null ? `Wind aus ${esc(U.compassLong(c.windDir))}` : ''}</span>`;
function windWide(c) {
  return `
    <section class="card wind-card" aria-labelledby="t-wind" aria-describedby="t-wind-dir">
      ${windDir(c)}
      <h2 class="card-title" id="t-wind">${noted('Wind', NOW)}</h2>
      <div class="wind-wrap">
        <div class="wind-rows">
          <div class="wind-row"><span class="tile-big">${U.wind(c.wind, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Wind</span></span></div>
          <div class="wind-row"><span class="tile-big">${U.wind(c.gust, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Böen</span></span></div>
          <p class="tile-foot">${esc(U.beaufortText(c.wind))}</p>
        </div>
        ${compassRose(c.windDir, c.wind, swayStyle(c.wind, c.gust))}
      </div>
    </section>`;
}
/**
 * Kompass und Zahlen teilen sich die Breite: Die Zahlen brechen nie um, der Kompass bekommt, was übrig bleibt.
 * id: Anfang der ids (eindeutig je Kachel auf der Seite), gustText: Böen als Text, wenn sie nur grob gelten oder der DWD vor stärkeren warnt,
 * foot: Zeile darunter, note: Zusatz zum Titel
 */
export const windSmall = ({ windDir: dir, wind, gust }, { id = 't-wind', gustText = U.wind(gust, false), foot = U.beaufortText(wind), note = '' } = {}) => {
  const row = (n, what) => `<p><b>${n}</b><span>${U.windUnit()}<br>${what}</span></p>`;
  return `<section class="tile wind-s" aria-labelledby="${id}" aria-describedby="${id}-dir">
      <span class="sr-only" id="${id}-dir">${dir != null ? `Wind aus ${esc(U.compassLong(dir))}` : ''}</span><h3 class="tile-title" id="${id}">${noted('Wind', note)}</h3>
      <div class="ws">${compassRose(dir, wind, swayStyle(wind, gust), true, `${id}-clip`)}<div class="ws-n">${row(U.wind(wind, false), 'Wind')}${row(gustText, 'Böen')}</div></div>
      <p class="tile-foot">${esc(foot)}</p>
    </section>`;
};

// ---------- Sonne ----------

// Tageszeit für die Himmelsfarbe der Sonnenkachel
const GLOW = SKY_GLOW_MIN * 60, TWILIGHT = TWILIGHT_MIN * 60;
export function skyPhase(now, rise, set, isDay) {
  if (!rise || !set || set <= rise) return isDay ? 'day' : 'night'; // Polartag/-nacht
  if (now < rise - TWILIGHT || now > set + TWILIGHT) return 'night';
  if (now < rise + GLOW) return 'dawn';
  if (now > set - GLOW) return 'dusk';
  return 'day';
}

/** Sonnenstunden der schmalen Kachel: „4 Std. 18 Min.“, dot: mit kleiner Sonne davor */
const sunHours = (sec, dot) => `<p class="sun-h">${dot ? sunDot : ''}<span>${fmtHMin(sec)}</span><span class="sr-only"> Sonne</span></p>`;

/**
 * Sonnenkachel für Tag i: Bogen, darin die Sonnenstunden (breit ausgeschrieben, schmal mit kleiner Sonne, solange keine auf dem Bogen steht), Auf- und Untergang als
 * Zeichen mit Uhrzeit. now: Zeit (s) oder null (anderer Tag: keine Sonne auf dem Bogen), phase: Himmelsfarbe (skyPhase)
 */
export function sunCard(d, i, { id, title, now, phase, big = false }) {
  const tz = d.tz, rise = d.daily.sunrise[i], set = d.daily.sunset[i], sh = d.daily.sunshine?.[i];
  // Bogen stückweise (Viertelstunden) aus Messung bzw. Vorhersage der Sonnenscheindauer
  const arc = rise && set && set > rise
    ? sunArc({ rise, set, now, runs: sunRuns(d, rise, set), night: phase === 'night', text: big && sh != null ? `${fmtHMin(sh)} Sonne` : '' })
    : '';
  const mark = (up, t) => `<span class="sun-t">${sunMark(up)}<span class="sr-only">${up ? 'Aufgang' : 'Untergang'} </span><b class="${big ? 'tile-big' : ''}">${t ? fmtTime(t, tz) : '–'}</b></span>`;
  return `
    <section class="${big ? 'card' : 'tile sun-s'} sun-card sky-${phase}" aria-labelledby="${id}">
      <h2 class="${big ? 'card-title' : 'tile-title'}" id="${id}">${title}</h2>
      ${big ? arc : `<div class="sun-in${arc ? '' : ' no-arc'}">${arc}${sh != null ? sunHours(sh, !(arc && now >= rise && now <= set)) : ''}</div>`}
      <div class="sun-row">${mark(true, rise)}${mark(false, set)}</div>
    </section>`;
}
const sunTile = (d, day, now, big) => sunCard(d, day.i, { id: 't-sun', title: `Sonne · ${day.label}`, now, big, phase: skyPhase(now, d.daily.sunrise[day.i], d.daily.sunset[day.i], d.current.isDay) });

// ---------- Übrige ----------

/**
 * Sichtweite: die ganze Kachel ein Bild – Himmel nach dem Wetter (wie der Kopf), unten die Landschaft des Orts, die bei schlechter
 * Sicht verschwindet. vis: Sicht (m), word: was daneben steht, code und isDay: Himmel, scene: Landschaft (null: noch unbekannt), note: Zusatz zum Titel
 */
export const visTile = ({ id, tid, vis, code, word = U.visWord(vis, isFog(code)), isDay, scene, big = false, note = '' }) => `<section class="tile vis-card${big ? ' vis-wide' : ''} ${skyClass(code, isDay)}"${id ? ` id="${id}"` : ''} aria-labelledby="${tid}">
      <h3 class="tile-title" id="${tid}">${noted('Sichtweite', note)}</h3>
      <div class="vis-line"><p class="tile-big">${U.visibility(vis).replace(/\s(\S+)$/, ' <span>$1</span>')}</p><b>${word}</b></div>
      ${scene ? sceneSvg(scene, vis, big) : ''}
    </section>`;

// ---------- Luftdruck ----------

/** Wohin der Luftdruck vom ersten bis zum letzten Wert der Stunden geht; from (hPa): ab so viel steigt oder fällt er, '' ohne Angabe */
export function pressureTrend(series, from) {
  if (series.length < 2 || series[0] == null || series.at(-1) == null) return '';
  const diff = series.at(-1) - series[0];
  return diff > from ? 'steigt' : diff < -from ? 'fällt' : 'konstant';
}
/** Barometer mit Wert; darunter, was er bedeutet und wohin er geht (trend). says: ganzer Satz statt beidem, note: Zusatz zum Titel */
export function pressureTile({ tid, hpa, trend, says, big = false, note = '' }) {
  const L = PRESSURE_LEVEL, word = hpa == null ? '' : hpa < L.low ? 'Tiefdruck' : hpa > L.high ? 'Hochdruck' : 'Normal';
  const [n, unit = ''] = U.pressure(hpa).split(' '), foot = word && (says || [word, trend].filter(Boolean).join(', '));
  return `<section class="tile press${big ? ' press-wide' : ''}" aria-labelledby="${tid}">
      <h3 class="tile-title" id="${tid}">${noted('Luftdruck', note)}</h3>
      <div class="press-in">${hpa == null ? '' : barometer(hpa, L, `${tid}-g`)}<p class="tile-big">${n}${unit && ` <span>${unit}</span>`}</p></div>
      <p class="tile-foot">${foot}</p>
    </section>`;
}

// Pollen: gewählte Arten (höchstens drei), je vier Stufen als drei Balkensegmente; ohne gewählte Art ein Hinweis (ausblenden
// lässt sich die Kachel unter „Kacheln anpassen“)
const pollenRows = (pollen) => pollenSelection(getSettings().pollen).map((p) => ({ p, lv: pollen[p.id]?.level ?? null }));
/** Stärkste gewählte Art mit ihrer Stufe */
function pollenHead(pollen, rows = pollenRows(pollen)) {
  const top = rows.reduce((a, r) => (r.lv != null && r.lv > (a?.lv ?? 0) ? r : a), null);
  return top ? `${top.p.name} ${POLLEN_LEVELS[top.lv]}` : !rows.length ? 'Keine Art gewählt' : rows.some((r) => r.lv != null) ? 'Kein Pollenflug' : 'Keine Angabe';
}
function pollenTile(pollen, label = 'Heute') {
  if (!pollen) return '';
  const rows = pollenRows(pollen), head = pollenHead(pollen, rows);
  return `<section class="tile" id="pollen-tile" aria-labelledby="t-pollen">
      <h3 class="tile-title" id="t-pollen">Pollen · ${label}</h3>
      <p class="pl-head">${esc(head)}</p>
      ${rows.length ? `<ul class="pl-rows">${rows.map(({ p, lv }) => `
        <li aria-label="${esc(p.name)}: ${lv == null ? 'keine Angabe' : POLLEN_LEVELS[lv]}">
          <span>${esc(p.name)}</span>
          <b class="pl-seg pl-l${lv ?? 0}" aria-hidden="true"><i></i><i></i><i></i></b>
        </li>`).join('')}
      </ul>` : '<p class="tile-foot">Auswahl in den Einstellungen</p>'}
    </section>`;
}


