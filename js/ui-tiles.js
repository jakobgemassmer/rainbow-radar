// Kacheln von „Heute“ (js/ui-today.js setzt sie ins Raster, js/tiles.js sagt, welche breit sind). Breite zeigen neben dem Wert den
// Verlauf der nächsten 24 Stunden, schmale drehen sich beim Antippen um und zeigen ihn dann – nur Werte, die einen haben.
import * as U from './units.js';
import { esc } from './util.js';
import { fmtHour, fmtHourShort, fmtTime, fmtHM } from './time.js';
import { precipFx, swayStyle } from './fx.js';
import { sunArc, sunMark, sunDot, compassRose, dayCurve } from './dials.js';
import { precipKind } from './wx.js';
import { pollenSelection, POLLEN_LEVELS } from './air.js';
import { sunDay, sunRuns } from './sun.js';
import { getSettings } from './state.js';
import { frozen } from './config/freeze.js';
import { PRECIP_SUM_H } from './config/display.js';
import { PRESSURE_TREND, SKY_GLOW_MIN, TWILIGHT_MIN, UV_LEVEL } from './config/thresholds.js';

// ---------- Verlauf und Umdrehen ----------

/** h – Zeitmarken unter dem Verlauf */
const MARKS_H = frozen([0, 8, 16]);
/** Kleinste Spanne der Kurven: Wenige Prozent oder Hektopascal sollen nicht wie ein Sprung aussehen */
export const MIN_SPAN = frozen({ humidity: 20, pressure: 6, aqi: 30, uv: 3, wind: 20, vis: 10000 });
const flipped = new Set(); // umgedrehte Kacheln
export const resetFlips = () => flipped.clear();

/** Kachel umdrehen (el: ihr .flip) */
export function flipTile(el) {
  const id = el.dataset.flip, on = !flipped.has(id);
  if (on) flipped.add(id); else flipped.delete(id);
  setFlip(el, on);
}
function setFlip(el, on) {
  el.classList.toggle('on', on);
  el.querySelector('.tile').setAttribute('aria-hidden', String(on));
  el.querySelector('.tile-back').setAttribute('aria-hidden', String(!on));
  el.querySelector('.flip-btn').setAttribute('aria-pressed', String(on));
}

/** Verlauf mit Uhrzeiten; hours: { time, tz }, v: Werte ab jetzt, o: siehe dayCurve */
function curveHtml({ time, tz }, v, o) {
  const svg = dayCurve(v, o);
  if (!svg) return '';
  return `<div class="cv" aria-hidden="true">${svg}<div class="cv-ax">${MARKS_H.map((k) => `<span style="left:${(k / (v.length - 1)) * 100}%">${k ? fmtHourShort(time[k], tz) : 'Jetzt'}</span>`).join('')}</div></div>`;
}

/**
 * Kachel in beiden Größen: { id, name, title, left, extra, foot, wideFoot, back, curve, fx, own }.
 * left: Wert (und Wort), extra: nur schmal (Skala), back: Satz unter dem Verlauf, own: eigene schmale Vorderseite
 */
const flat = (t, big) => `<section class="tile${big ? ' tile-w' : ''}${t.fx ? ' has-fx' : ''}"${t.id ? ` id="${t.id}"` : ''} aria-labelledby="${t.tid}">${t.fx || ''}
      <h3 class="tile-title" id="${t.tid}">${esc(t.title || t.name)}</h3>
      ${big ? `<div class="tw"><div class="tw-l">${t.left}</div>${t.curve}</div>` : `${t.left}${t.extra || ''}`}
      <p class="tile-foot">${(big && t.wideFoot) || t.foot || ''}</p>
    </section>`;
function curved(key, t, big) {
  if (big && t.curve) return flat(t, true);
  const front = t.own || flat(t, false);
  if (!t.curve) return front;
  const on = flipped.has(key);
  return `<div class="flip${on ? ' on' : ''}" data-flip="${key}">${front.replace('<section ', `<section aria-hidden="${on}" `)}
      <div class="tile-back" aria-hidden="${!on}"><p class="bk-t">${esc(t.name)}</p>${t.curve}<p class="bk-f">${t.back}</p></div>
      <button type="button" class="flip-btn" aria-pressed="${on}" aria-label="${esc(t.name)}: Verlauf der nächsten ${PRECIP_SUM_H} Stunden, ${esc(t.back)}"></button>
    </div>`;
}

/** Höchster und tiefster Wert einer Reihe mit Stelle; null ohne Werte */
function peaks(v) {
  const list = v.map((x, i) => ({ x, i })).filter((p) => p.x != null);
  if (list.length < 2) return null;
  return { hi: list.reduce((a, b) => (b.x > a.x ? b : a)), lo: list.reduce((a, b) => (b.x < a.x ? b : a)) };
}

/** „1008 bis 1016 hPa“, gleich: „Bleibt bei 62 %“ */
const range = (lo, hi) => (lo === hi ? `Bleibt bei ${hi}` : `${lo.split(/\s/)[0]} bis ${hi}`);

// ---------- Alle Kacheln ----------

/** { id: (breit) => HTML }, '' ohne Daten. ti: heutiger Tag, now: Zeit (s) */
export function tilesOf(d, ti, air, now) {
  const c = d.current, h = d.hourly, s = d.hourIndex, tz = d.tz;
  const from = (arr) => (arr || []).slice(s, s + PRECIP_SUM_H + 1), time = from(h.time), at = { time, tz };
  const when = (i) => (i ? `um ${fmtHour(time[i], tz).replace(/^0(?=\d)/, '')}` : 'jetzt');
  const line = (key, v, o = {}) => curveHtml(at, v, { minSpan: MIN_SPAN[key], ...o });

  // UV und Pollen: Heute bzw. ab 30 Min. nach Sonnenuntergang Morgen – wie die Sonnenkachel
  const day = sunDay(d, ti, now), tomorrow = day.label === 'Morgen';

  // Luftfeuchtigkeit
  const rh = from(h.rh), rhP = peaks(rh);
  const humidity = { name: 'Luftfeuchtigkeit', tid: 't-luftfeuchtigkeit', left: `<p class="tile-big">${U.percent(c.rh)}</p>`, foot: c.dew != null ? `Taupunkt ${U.temp(c.dew)}` : '',
    curve: rhP && line('humidity', rh) };
  if (rhP) { humidity.back = range(U.percent(rhP.lo.x), U.percent(rhP.hi.x)); humidity.wideFoot = [humidity.foot, humidity.back].filter(Boolean).join(' · '); }

  // UV: heute der Wert von jetzt (nachts 0) und der Höchstwert, morgen der Höchstwert
  const uvMax = d.daily.uvMax[day.i], uvShown = tomorrow ? uvMax : c.isDay ? c.uv : 0;
  const uvPos = Math.min(100, ((uvShown || 0) / UV_LEVEL.extreme) * 100);
  const uvBig = uvShown != null ? U.fmtNum(Math.round(uvShown)) : tomorrow ? '–' : '0';
  const uvLabel = uvMax != null ? U.uvLevel(uvMax).label.toLowerCase() : '';
  const uvs = from(h.uv), uvP = peaks(uvs);
  const uv = { name: 'UV-Index', title: `UV · ${day.label}`, tid: 't-uv', left: `<p class="tile-big">${uvBig}</p>`, extra: `<div class="uv-bar" aria-hidden="true"><i style="left:${uvPos}%"></i></div>`,
    foot: esc(uvMax == null ? '' : tomorrow ? `Höchstwert – ${uvLabel}` : `Max. ${U.fmtNum(Math.round(uvMax))} – ${uvLabel}`),
    curve: uvP && Math.round(uvP.hi.x) > 0 && line('uv', uvs, { zero: true, cls: 'cv-uv' }), back: uvP && `Max. ${U.fmtNum(Math.round(uvP.hi.x))} ${when(uvP.hi.i)}` };

  // Niederschlag: Menge der laufenden Stunde mit Radarabgleich – dieselbe Zahl wie „Jetzt“ in der Stundenleiste
  const mm = from(h.precip).slice(0, PRECIP_SUM_H), sum24 = mm.reduce((a, x) => a + (x || 0), 0), hourPrecip = h.precip[s] ?? c.precip ?? 0;
  // Animation nur, wenn der angezeigte Wert über 0 liegt (nicht bei "0 mm" oder gerundet "0,0"); Regen, Schnee oder beides wie
  // der angezeigte Wert: die laufende Stunde (nicht die nächsten 24 h)
  const kind = precipKind(hourPrecip, h.snow?.[s], c.code), mmP = peaks(mm);
  const precip = { name: 'Niederschlag', tid: 't-niederschlag', left: `<p class="tile-big">${U.precip(hourPrecip)}</p>`, foot: `Nächste ${PRECIP_SUM_H}h: ${U.precip(sum24)}`, fx: precipFx(U.precipShown(hourPrecip), kind),
    curve: mmP?.hi.x > 0 && curveHtml(at, mm, { bars: mm.map((x, i) => (precipKind(x || 0, h.snow?.[s + i], h.code[s + i]) === 'snow' ? 'cv-snow' : 'cv-rain')), zero: true, minSpan: 1 }), back: mmP && `Spitze ${when(mmP.hi.i)}` };

  // Sichtweite: Wert, Wort, drei Hügelketten und der niedrigste Wert der nächsten 24 h
  const vis = from(h.vis).slice(0, PRECIP_SUM_H), visLo = peaks([c.vis, ...vis.slice(1)])?.lo;
  const view = c.vis != null && { id: 'vis-tile', name: 'Sichtweite', tid: 't-vis', left: `<div class="aq-row"><p class="tile-big">${U.visibility(c.vis)}</p><span class="aq-word">${U.visWord(c.vis)}</span></div>`, extra: hills(c.vis),
    foot: `Nächste ${PRECIP_SUM_H}h: ab ${U.visibility(visLo?.x ?? c.vis)}`, curve: visLo && line('vis', vis, { zero: true }), back: visLo && `Ab ${U.visibility(visLo.x)} ${when(visLo.i)}` };

  // Druck-Tendenz der nächsten PRESSURE_TREND.hours Stunden
  const pr = from(h.pressure), prP = peaks(pr), next = pr[PRESSURE_TREND.hours], ref = next != null && pr[0] != null ? next - pr[0] : 0;
  const pressure = { name: 'Luftdruck', tid: 't-luftdruck', left: `<p class="tile-big">${U.pressure(c.pressure)}</p>`, foot: `Tendenz ${ref > PRESSURE_TREND.hpa ? 'steigend' : ref < -PRESSURE_TREND.hpa ? 'fallend' : 'konstant'}`, curve: prP && line('pressure', pr) };
  if (prP) { pressure.back = range(U.pressure(prP.lo.x), U.pressure(prP.hi.x)); pressure.wideFoot = `${pressure.foot} · ${pressure.back}`; }

  // Europäischer Luftqualitätsindex: Zahl, Stufe, Skala 0…100, Hauptschadstoff
  const aqi = air?.aqi, aq = aqi ? time.map((t) => aqi.hours?.get(t) ?? null) : [], aqP = peaks(aq);
  const airTile = aqi && { id: 'aqi-tile', name: 'Luftqualität', tid: 't-aqi', left: `<div class="aq-row"><p class="tile-big">${aqi.value}</p><span class="aq-word">${esc(aqi.label)}</span></div>`,
    extra: `<div class="aq-bar" aria-hidden="true"><i style="left:${Math.min(100, Math.max(0, aqi.value))}%"></i></div>`, foot: esc(aqi.main ? `Vor allem ${aqi.main}` : 'Saubere Luft'),
    curve: aqP && line('aqi', aq, { zero: true }), back: aqP && `Max. ${U.fmtNum(Math.round(aqP.hi.x))} ${when(aqP.hi.i)}` };

  // Wind: breit mit großem Kompass, schmal mit kleinem; Rückseite mit Wind und Böen
  const wd = from(h.wind), gusts = from(h.gust), gustP = peaks(gusts);
  const wind = { name: 'Wind', own: windSmall(c), curve: gustP && line('wind', gusts, { zero: true, second: wd }), back: gustP && `Böen ${U.wind(gustP.hi.x, false)} ${when(gustP.hi.i)}` };

  const make = (key, t) => (big) => (t ? curved(key, t, big) : '');
  return {
    sun: (big) => sunTile(d, day, now, big),
    wind: (big) => (big ? windWide(c) : curved('wind', wind, false)),
    humidity: make('humidity', humidity), uv: make('uv', uv), aqi: make('aqi', airTile), precip: make('precip', precip), vis: make('vis', view), pressure: make('pressure', pressure),
    pollen: () => pollenTile(tomorrow ? air?.pollenTomorrow : air?.pollen, day.label),
  };
}

// ---------- Wind ----------

const windDir = (c) => `<span class="sr-only" id="t-wind-dir">${c.windDir != null ? `Wind aus ${esc(U.compassLong(c.windDir))}` : ''}</span>`;
const compass = (c, small) => compassRose(c.windDir, c.wind, swayStyle(c.wind, c.gust), small);
function windWide(c) {
  return `
    <section class="card wind-card" aria-labelledby="t-wind" aria-describedby="t-wind-dir">
      ${windDir(c)}
      <h2 class="card-title" id="t-wind">Wind</h2>
      <div class="wind-wrap">
        <div class="wind-rows">
          <div class="wind-row"><span class="tile-big">${U.wind(c.wind, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Wind</span></span></div>
          <div class="wind-row"><span class="tile-big">${U.wind(c.gust, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Böen</span></span></div>
          <p class="tile-foot">${esc(U.beaufortText(c.wind))}</p>
        </div>
        ${compass(c, false)}
      </div>
    </section>`;
}
/** Kompass und Zahlen teilen sich die Breite: Die Zahlen brechen nie um, der Kompass bekommt, was übrig bleibt */
const windSmall = (c) => `<section class="tile wind-s" aria-labelledby="t-wind" aria-describedby="t-wind-dir">
      ${windDir(c)}<h3 class="tile-title" id="t-wind">Wind</h3>
      <div class="ws">${compass(c, true)}<div class="ws-n"><p><b>${U.wind(c.wind, false)}</b> ${U.windUnit()}</p><p><b>${U.wind(c.gust, false)}</b> Böen</p></div></div>
      <p class="tile-foot">${esc(U.beaufortText(c.wind))}</p>
    </section>`;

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

/** Sonnenstunden der schmalen Kachel: „4:18 h“ */
const sunHours = (sec) => `<p class="sun-h">${sunDot}<span>${fmtHM(sec).replace(/^0(?=\d)/, '')} h</span><span class="sr-only"> Sonne</span></p>`;

/**
 * Sonnenkachel für Tag i: Bogen, darin die Sonnenstunden (breit ausgeschrieben, schmal mit kleiner Sonne), Auf- und Untergang als
 * Zeichen mit Uhrzeit. now: Zeit (s) oder null (anderer Tag: keine Sonne auf dem Bogen), phase: Himmelsfarbe (skyPhase)
 */
export function sunCard(d, i, { id, title, now, phase, big = false }) {
  const tz = d.tz, rise = d.daily.sunrise[i], set = d.daily.sunset[i], sh = d.daily.sunshine?.[i];
  // Bogen stückweise (Viertelstunden) aus Messung bzw. Vorhersage der Sonnenscheindauer
  const arc = rise && set && set > rise
    ? sunArc({ rise, set, now, runs: sunRuns(d, rise, set), night: phase === 'night', text: big && sh != null ? `${fmtHM(sh)} Sonnenstunden` : '' })
    : '';
  const mark = (up, t) => `<span class="sun-t">${sunMark(up)}<span class="sr-only">${up ? 'Aufgang' : 'Untergang'} </span><b class="${big ? 'tile-big' : ''}">${t ? fmtTime(t, tz) : '–'}</b></span>`;
  return `
    <section class="${big ? 'card' : 'tile sun-s'} sun-card sky-${phase}" aria-labelledby="${id}">
      <h2 class="${big ? 'card-title' : 'tile-title'}" id="${id}">${title}</h2>
      ${big ? arc : `<div class="sun-in${arc ? '' : ' no-arc'}">${arc}${sh != null ? sunHours(sh) : ''}</div>`}
      <div class="sun-row">${mark(true, rise)}${mark(false, set)}</div>
    </section>`;
}
const sunTile = (d, day, now, big) => sunCard(d, day.i, { id: 't-sun', title: `Sonne · ${day.label}`, now, big, phase: skyPhase(now, d.daily.sunrise[day.i], d.daily.sunset[day.i], d.current.isDay) });

// ---------- Übrige ----------

// Sichtweite: drei Hügelketten (je weiter die Sicht, desto mehr sind zu sehen)
const VIS_FULL = frozen([1500, 8000, 24000]); // m – ab dieser Sicht steht die nahe, mittlere, ferne Kette klar da
const VIS_FAINT = 0.08;
export function hills(vis) {
  const [near, mid, far] = VIS_FULL.map((m) => Math.min(1, Math.max(VIS_FAINT, vis / m)).toFixed(2));
  return `<svg class="vis-hills" viewBox="0 0 160 34" preserveAspectRatio="none" aria-hidden="true"><path style="opacity:${far}" d="M0 34V17l22-9 20 8 26-13 24 12 22-7 24 9 22-6v23z"/><path style="opacity:${mid}" d="M0 34V24c18-8 34-6 52-1s34 4 54-3 38-5 54 1v13z"/><path style="opacity:${near}" d="M0 34v-5c30-5 54-4 84-1s52 1 76-4v10z"/></svg>`;
}

// Pollen: gewählte Arten (höchstens drei), je vier Stufen als drei Balkensegmente
function pollenTile(pollen, label = 'Heute') {
  const sel = pollenSelection(getSettings().pollen);
  if (!pollen || !sel.length) return '';
  const rows = sel.map((p) => ({ p, lv: pollen[p.id]?.level ?? null }));
  const top = rows.reduce((a, r) => (r.lv != null && r.lv > (a?.lv ?? 0) ? r : a), null);
  const head = top ? `${top.p.name} ${POLLEN_LEVELS[top.lv]}` : rows.some((r) => r.lv != null) ? 'Kein Pollenflug' : 'Keine Angabe';
  return `<section class="tile" id="pollen-tile" aria-labelledby="t-pollen">
      <h3 class="tile-title" id="t-pollen">Pollen · ${label}</h3>
      <p class="pl-head">${esc(head)}</p>
      <ul class="pl-rows">${rows.map(({ p, lv }) => `
        <li aria-label="${esc(p.name)}: ${lv == null ? 'keine Angabe' : POLLEN_LEVELS[lv]}">
          <span>${esc(p.name)}</span>
          <b class="pl-seg pl-l${lv ?? 0}" aria-hidden="true"><i></i><i></i><i></i></b>
        </li>`).join('')}
      </ul>
    </section>`;
}


