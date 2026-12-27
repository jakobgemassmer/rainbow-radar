// Ansicht „Klima“: typisches Wetter im aktuellen Monat, Klimadiagramm und Klimatabelle für den gewählten Ort.
// Umschalter zwischen dem Mittel 1991–2020 und dem letzten vollen Jahr. Daten: js/climate.js.
import { wxIcon, THERMO } from './icons.js';
import * as U from './units.js';
import { getSettings, placeKey } from './state.js';
import { esc, placeSubtitle } from './util.js';
import { errorCard, pickPlaceCard } from './ui-parts.js';
import { retryAt } from './api.js';
import { sourceLine } from './credits.js';
import { tempColor, tempInk, autoResize } from './charts.js';
import { smoothPath } from './math.js';
import { mean } from './stats.js';
import { MONTHS, MONTHS_SHORT, localParts, MIN_MS } from './time.js';
import { TTL_MIN } from './config/timing.js';
import { SKELETON } from './config/display.js';
import { frozen } from './config/freeze.js';
import { cssPx, growOf } from './css-vars.js';
import { CLIMATE_TEMP, TEMP_GRADIENT_STOPS } from './config/palette.js';
import {
  getClimate, peekClimate, climateComplete, hasSnow, yearAnomaly, forecastAnomaly, monthIcon,
} from './climate.js';
import { NORMAL_FROM, NORMAL_TO } from './config/sources.js';
import { CLIMATE_ANOMALY } from './config/thresholds.js';

/** Klimadiagramm: Maße in px (Höhe: --climate-chart-h in css/tokens.css) */
const CLIMATE_CHART = frozen({
  width: { min: 260, fallback: 320 }, // mindestens so breit; fallback, solange die Breite noch unbekannt ist
  pad: { l: 28, r: 26, t: 14, b: 22 }, // Ränder: links Temperatur-, rechts Tage-Achse
  tempStep: { c: 5, f: 10 },  // ° – Abstand der Temperaturachse je Einheit
  maxDays: 35, dayStep: 5,    // Tage mit Niederschlag: überall gleich skaliert (ein Monat hat höchstens 31)
  bar: { share: 0.56, radius: 2.5 }, // Balkenbreite als Anteil der Monatsbreite, Eckenradius
  highlight: { pad: 6, radius: 6 }, // Markierung des aktuellen bzw. gewählten Monats
  text: { axis: 4, month: 5 }, // Abstand der Achsenwerte zur Achse, der Monatsnamen zum Unterrand
  // Blase zum Monat: Abstände (px)
  tip: { gap: 12, overTop: 10, side: 16, sideTop: 8, sideBottom: 24, arrowMin: 12 },
  icon: { tile: 13, tip: 12, sub: 10, precip: { h: 12.5, w: 18 } }, // Symbolgrößen: Kachel, Blase, Unterzeile, Regen+Schnee
  // Vergleichszeile einzeilig: Schrift verkleinern bis minPx
  fitFont: { minPx: 11, step: 0.5 },
  // Tabelle: Hintergrundbalken voll bei so vielen Tagen bzw. Sonnenstunden
  tableFull: { days: 18, sun: 11 },
});
const CC = CLIMATE_CHART;

// Farben aus css/tokens.css (wie Schnee in den Niederschlagsbalken der App, Wasser, Thermometer)
const SNOW = 'var(--snow)';
const WATER = 'var(--water)';

const YEAR_PAUSE_MS = TTL_MIN.climateYearFail * MIN_MS;
const st = { key: null, data: null, error: null, busy: false, mode: 'normal', sel: null, yearAgain: 0 }; // yearAgain: frühestens dann wieder nach dem Vorjahr fragen (ms)
let refresh = () => {};
let stopResize = null;

/** Rückruf, der die Ansicht neu zeichnet, sobald Daten angekommen sind */
export function setClimateRefresh(fn) { refresh = fn; }

function load(place, { retry = false } = {}) {
  const key = placeKey(place);
  if (st.error && Date.now() >= st.again) st.error = null; // Tageslimit vorbei
  if (st.key === key && !retry && (st.busy || st.error || st.data?.year || Date.now() < st.yearAgain)) return;
  if (st.key !== key) { st.key = key; st.data = peekClimate(place); st.error = null; st.sel = null; st.yearAgain = 0; }
  if (!retry && climateComplete(place)) return; // schon vollständig (z. B. im Hintergrund vorgeladen)
  st.busy = true;
  getClimate(place)
    .then((data) => {
      if (st.key !== key) return;
      st.data = data; st.error = null;
      // Ohne Vorjahr nicht gleich wieder fragen: refresh() zeichnet neu und käme sonst sofort hierher zurück
      const e = data.yearError;
      st.yearAgain = e ? Math.max(Date.now() + YEAR_PAUSE_MS, e.kind === 'ratelimit' ? retryAt(e) : 0) : 0;
    })
    .catch((err) => { if (st.key === key && err.kind !== 'aborted') { st.error = err; st.again = err.scope === 'day' ? retryAt(err) : Infinity; } })
    .finally(() => { if (st.key === key) { st.busy = false; refresh(); } });
}

// ---------- Formatierung ----------

const deg = (c) => U.temp(c);
const f1 = (v) => U.fmtNum(v, 1);
const days = (n) => `${n} ${n === 1 ? 'Tag' : 'Tage'}`;
const inch = () => getSettings().precip === 'in';
const mmPerDay = (mm) => (inch() ? `${U.fmtNum(U.mmToIn(mm), 2)} in/Tag` : `${f1(mm)} mm/Tag`);
const cmPerDay = (cm) => `${U.snowDepth(cm)}/Tag`;
const precipSum = (mm) => (inch() ? U.fmtNum(U.mmToIn(mm), 1) : String(Math.round(mm)));
/** Temperaturdifferenz in der eingestellten Einheit */
const diffValue = (d) => (getSettings().temp === 'f' ? U.cToFDiff(d) : d);
const rgbVar = (c) => tempColor(c).replace(/rgb\((\d+),(\d+),(\d+)\)/, '$1 $2 $3');

// kleine Symbole (Tropfen, Sonne, Mond, Welle, Schneeflocke, Thermometer)
const ico = (inner, color, size = CC.icon.tile, vb = '0 0 64 64', w = size) =>
  `<svg class="clim-ic" viewBox="${vb}" width="${w}" height="${size}" aria-hidden="true" focusable="false" style="color:${color}">${inner}</svg>`;
const P_DROP = '<path d="M32 6S14 28 14 40a18 18 0 0 0 36 0C50 28 32 6 32 6Z" fill="currentColor"/>';
const P_SUN = '<circle cx="32" cy="32" r="12" fill="currentColor"/><path d="M32 6v8M32 50v8M6 32h8M50 32h8M13.6 13.6l5.7 5.7M44.7 44.7l5.7 5.7M13.6 50.4l5.7-5.7M44.7 19.3l5.7-5.7" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/>';
const P_MOON = '<path d="M38 10.6A22 22 0 1 0 53.4 42 17 17 0 0 1 38 10.6Z" fill="currentColor"/>';
const P_WAVE = '<path d="M6 24c6.5-7 13-7 19.5 0s13 7 19.5 0 13-7 13 0M6 42c6.5-7 13-7 19.5 0s13 7 19.5 0 13-7 13 0" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>';
const P_FLAKE = '<path d="M32 6v52M9.5 19l45 26M9.5 45l45-26" stroke="currentColor" stroke-width="5.5" stroke-linecap="round"/><path d="M24 10l8 7 8-7M24 54l8-7 8 7M7 29l10 3-3 10M57 35l-10-3 3-10M14 22l3 10M50 42l-3-10" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>';
const P_THERMO = THERMO;
const IC = {
  drop: (s) => ico(P_DROP, 'var(--chart-rain)', s),
  sun: (s) => ico(P_SUN, 'var(--ic-sun)', s),
  moon: (s) => ico(P_MOON, 'var(--ic-moon)', s),
  wave: (s) => ico(P_WAVE, WATER, s),
  flake: (s) => ico(P_FLAKE, SNOW, s),
  thermo: (s) => ico(P_THERMO, 'var(--thermo)', s),
  precip: () => ico(`<path d="M22 6S4 28 4 40a18 18 0 0 0 36 0C40 28 22 6 22 6Z" fill="var(--chart-rain)"/><g transform="translate(46 12) scale(.68)">${P_FLAKE}</g>`, SNOW, CC.icon.precip.h, '0 0 92 64', CC.icon.precip.w),
};

// ---------- Ansicht ----------

export function renderClimate(root, { place, fc, shown, isGps }) {
  stopResize?.();
  stopResize = null;
  const name = place?.name || (isGps ? 'Aktueller Standort' : '');
  const sub = place && !isGps && placeSubtitle(place) ? ', ' + esc(placeSubtitle(place)) : '';
  const head = `<header class="large-title large-title-sub">
      <div><h1 id="klima-title">Klima</h1>${name ? `<p class="lt-sub">${esc(name)}${sub}</p>` : ''}</div>
    </header>`;
  if (!place) {
    root.innerHTML = head + pickPlaceCard();
    return;
  }
  load(place);
  wire(root, place);
  const d = st.data;
  if (!d?.normal) {
    root.innerHTML = head + (st.error && !st.busy
      ? errorCard(st.error, { attr: 'data-climate="retry"', what: 'Klimadaten', saved: false })
      : `<section class="card sk-note" role="status"><i class="dot-spin" aria-hidden="true"></i><div><b>${NORMAL_TO - NORMAL_FROM + 1} Jahre Wetterdaten werden geladen</b><p>Beim ersten Mal kann das einige Sekunden dauern.</p></div></section>
         <section class="card"><div class="sk sk-text" style="display:block;height:${SKELETON.climateHeroPx}px"></div></section>
         <section class="card"><div class="sk sk-chart" style="height:${SKELETON.climateChartPx}px"></div></section>`);
    return;
  }

  const yr = d.yearNo;
  const oneYear = st.mode === 'year' && !!d.year;
  const ms = oneYear ? d.year : d.normal;
  const sea = d.sea ? (oneYear ? d.sea.year : d.sea.normal) : null;
  const snowy = hasSnow(d.normal);
  const tz = fc?.data?.tz || place.tz;
  const cur = curMonth(tz);

  const seg = `<div class="seg clim-seg" role="radiogroup" aria-label="Zeitraum">
      <label class="seg-opt"><input type="radio" name="klima-mode" value="normal" ${!oneYear ? 'checked' : ''}><span>Ø ${NORMAL_FROM}–${NORMAL_TO}</span></label>
      <label class="seg-opt"><input type="radio" name="klima-mode" value="year" ${oneYear ? 'checked' : ''} ${d.year ? '' : 'disabled'}><span>${yr}</span></label>
    </div>`;

  root.innerHTML = head + '<div class="clim-col">' + seg + hero(ms, d, { oneYear, yr, cur, sea, snowy, lat: place.lat, fc, shown, tz })
    + `<section class="card" aria-labelledby="clim-chart-t"><h2 class="card-title" id="clim-chart-t">Klimadiagramm${oneYear ? ' · ' + yr : ''}</h2>
        <div class="clim-chart" id="clim-chart"></div>${legend(ms, sea, snowy)}</section></div>`
    + table(ms, { oneYear, yr, cur, sea, snowy, seaFrom: d.sea?.from })
    + sourceLine('klima', place);

  const el = root.querySelector('#clim-chart');
  const draw = () => {
    fitLine(root);
    el.innerHTML = chart(ms, { cur, sea, snowy, w: el.clientWidth, grow: growOf(el), sel: st.sel });
    if (st.sel != null) placeTip(el, ms, st.sel, { sea, snowy });
  };
  root._drawChart = draw;
  draw();
  stopResize = autoResize(el, draw);
}

function wire(root, place) {
  root._place = place;
  if (root.dataset.wired) return;
  root.dataset.wired = '1';
  root.addEventListener('change', (e) => {
    if (e.target.name !== 'klima-mode') return;
    st.mode = e.target.value;
    const y = window.scrollY;
    refresh();
    window.scrollTo(0, y);
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-climate="retry"]') && root._place) { st.error = null; load(root._place, { retry: true }); refresh(); return; }
    // Klimadiagramm: Monat antippen → Werte als Blase; erneut antippen, Blase oder daneben → schließen
    const hit = e.target.closest('.clim-hit');
    const next = hit && +hit.dataset.m !== st.sel ? +hit.dataset.m : null;
    if (next === st.sel) return;
    st.sel = next;
    root._drawChart?.();
  });
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && st.sel != null) { st.sel = null; root._drawChart?.(); }
  });
}

/** Vergleichszeile einzeilig halten: auf schmalen Handys Schrift schrittweise verkleinern (bis fitFont.minPx). Bei sehr großer Schrift bricht sie um */
function fitLine(root) {
  const span = root.querySelector('.clim-line span');
  if (!span) return;
  span.style.fontSize = '';
  if (document.documentElement.classList.contains('big-text')) return;
  let size = parseFloat(getComputedStyle(span).fontSize);
  while (span.scrollWidth > span.clientWidth + CC.fitFont.step && size > CC.fitFont.minPx) {
    size -= CC.fitFont.step;
    span.style.fontSize = `${size}px`;
  }
}

/** Aktueller Monat (0–11) in der Zeitzone des Ortes */
function curMonth(tz) {
  return localParts(Date.now() / 1000, tz).m - 1;
}

function tile(label, icon, value, sub) {
  return `<div class="clim-tile"><div class="clim-tile-l">${icon}<span>${label}</span></div>
    <div class="clim-tile-v">${value}</div><div class="clim-tile-s">${sub}</div></div>`;
}

function hero(ms, d, { oneYear, yr, cur, sea, snowy, lat, fc, shown, tz }) {
  const c = ms[cur];
  const tiles = [];
  tiles.push(tile('Regen', IC.drop(CC.icon.tile), days(Math.round(c.rainDays || 0)), c.rainMm && Math.round(c.rainDays) ? `Ø ${mmPerDay(c.rainMm)}` : ''));
  if (snowy) tiles.push(tile('Schnee', IC.flake(CC.icon.tile), days(Math.round(c.snowDays || 0)), c.snowCm && Math.round(c.snowDays) ? `Ø ${cmPerDay(c.snowCm)}` : ''));
  tiles.push(tile('Sonne', IC.sun(CC.icon.tile), c.sun != null ? `${f1(c.sun)} Std.` : '–', 'pro Tag'));
  if (sea) tiles.push(tile('Wasser', IC.wave(CC.icon.tile), sea[cur] != null ? deg(sea[cur]) : '–', 'im Meer'));
  const cols = tiles.length === 4 ? 2 : tiles.length;

  let line = '';
  // mit denselben Temperaturen wie die Vorschau (heute mit „Jetzt“, ab Tag MEDIAN_FROM_DAY Median der Modelle)
  const fd = fc && shown;
  const anomaly = oneYear ? yearAnomaly(d.year, d.normal) : forecastAnomaly(fd?.daily, d.normal, tz);
  if (anomaly != null) {
    const v = diffValue(anomaly), r = oneYear ? Math.round(Math.abs(v) * 10) / 10 : Math.round(Math.abs(v));
    const amount = oneYear ? f1(r) : String(r);
    const what = r === 0 ? 'so warm wie' : `Ø <b>${amount}° ${v > 0 ? 'wärmer' : 'kälter'}</b> als`;
    const txt = oneYear ? `${yr} war ${what} ${NORMAL_FROM}–${NORMAL_TO}` : `Nächste ${CLIMATE_ANOMALY.days} Tage: ${r === 0 ? '<b>so warm wie üblich</b>' : what + ' üblich'}`;
    line = `<p class="clim-line"><i style="background:${tempColor(anomaly > 0 ? CLIMATE_TEMP.warm : anomaly < 0 ? CLIMATE_TEMP.cold : CLIMATE_TEMP.normal)}"></i><span>${txt}</span></p>`;
  }

  return `<section class="card clim-hero" aria-labelledby="clim-hero-t">
      <h2 class="card-title" id="clim-hero-t">${oneYear ? `${MONTHS[cur]} ${yr}` : `${MONTHS[cur]} · üblicherweise`}</h2>
      <div class="clim-now">
        ${wxIcon(monthIcon(c, lat, cur), 'wx clim-wx', '')}
        <div><div class="clim-temps"><span style="${tempInk(c.tmax)}">${deg(c.tmax)}</span><span class="clim-sl"> / </span><span class="clim-lo" style="${tempInk(c.tmin)}">${deg(c.tmin)}</span></div>
        <div class="clim-tn">Tag / Nacht</div></div>
      </div>
      <div class="clim-tiles" style="--cols:${cols}">${tiles.join('')}</div>
      ${line}
    </section>`;
}

function legend(ms, sea, snowy) {
  const grad = `linear-gradient(90deg, ${Object.values(CLIMATE_TEMP).map(tempColor).join(', ')})`;
  const item = (sw, txt) => `<span class="clim-leg-i">${sw}<span>${txt}</span></span>`;
  // Nur nennen, was die Balken zeigen: Regen, Schnee oder beides
  const rain = ms.some((m) => (m.rainDays || 0) > 0);
  const snow = snowy && ms.some((m) => (m.snowDays || 0) > 0);
  const R = '<span class="clim-c-rain">Regen</span>', S = '<span class="clim-c-snow">Schnee</span>';
  const days = rain && snow ? item('<i class="clim-sw-days clim-sw-split"></i>', `Tage mit ${R} / ${S}`)
    : snow ? item('<i class="clim-sw-days clim-sw-snow"></i>', `Tage mit ${S}`)
    : rain ? item('<i class="clim-sw-days"></i>', `Tage mit ${R}`) : '';
  return `<div class="clim-leg">
      ${item(`<i class="clim-sw-temp" style="background:${grad}"></i>`, 'Temperatur')}
      ${sea ? item(`<i class="clim-sw-water"></i>`, 'Wasser') : ''}
      ${days}
    </div>`;
}

function chart(ms, { cur, sea, snowy, w, grow = 0, sel = null }) {
  const W = Math.max(CC.width.min, w || CC.width.fallback), H = cssPx('--climate-chart-h') + grow; // Höhe steht in css/tokens.css
  const { l: L, r: R, t: T, b: B } = CC.pad;
  const cw = (W - L - R) / 12;
  const tv = (c) => U.tempValue(c);
  const temps = ms.flatMap((m, i) => [m.tmax, m.tmin, sea?.[i]]).filter((v) => v != null).map(tv);
  if (!temps.length) temps.push(tv(0)); // ohne Temperaturen: Achse um 0° statt NaN
  const step = CC.tempStep[getSettings().temp === 'f' ? 'f' : 'c'];
  const tmin = Math.floor(Math.min(...temps, tv(0)) / step) * step, tmax = Math.ceil(Math.max(...temps) / step) * step;
  const pmax = CC.maxDays; // Tage mit Niederschlag: überall gleich skaliert
  const y = (t) => T + (H - T - B) * (1 - (t - tmin) / (tmax - tmin || 1));
  const yp = (p) => H - B - (H - T - B) * (p / pmax);
  const x = (i) => L + cw * i + cw / 2;
  const n = TEMP_GRADIENT_STOPS.climate;
  let stops = '';
  for (let i = 0; i <= n; i++) {
    const t = tmax - ((tmax - tmin) * i) / n;
    stops += `<stop offset="${(i / n).toFixed(3)}" stop-color="${tempColor(getSettings().temp === 'f' ? U.fToC(t) : t)}"/>`;
  }
  let s = `<svg class="clim-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Klimadiagramm: Temperatur und Tage mit Niederschlag je Monat"><defs><linearGradient id="clim-g" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y(tmax)}" y2="${y(tmin)}">${stops}</linearGradient></defs>`;
  const hl = CC.highlight;
  const band = (i, cls) => `<rect x="${L + cw * i}" y="${T - hl.pad}" width="${cw}" height="${H - T - B + hl.pad}" rx="${hl.radius}" class="${cls}"/>`;
  s += band(cur, 'clim-cur');
  if (sel != null) s += band(sel, 'clim-sel');
  for (let t = tmin; t <= tmax; t += step) s += `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="clim-grid"/><text x="${L - CC.text.axis}" y="${y(t) + CC.text.axis}" text-anchor="end" class="clim-ax">${U.fmtNumShort(t)}°</text>`;
  for (let p = 0; p < pmax; p += CC.dayStep) s += `<text x="${W - R + CC.text.axis}" y="${yp(p) + CC.text.axis}" class="clim-ax clim-ax-r">${p}</text>`;
  // Balken: Regentage unten, Schneetage darauf; abgerundet nur oben und unten
  ms.forEach((m, i) => {
    const rd = m.rainDays || 0, sd = snowy ? m.snowDays || 0 : 0;
    if (rd + sd <= 0) return;
    const bw = cw * CC.bar.share, bx = x(i) - bw / 2;
    s += `<clipPath id="clim-b${i}"><rect x="${bx}" y="${yp(rd + sd)}" width="${bw}" height="${H - B - yp(rd + sd)}" rx="${CC.bar.radius}"/></clipPath><g clip-path="url(#clim-b${i})">`;
    s += `<rect x="${bx}" y="${yp(rd)}" width="${bw}" height="${H - B - yp(rd)}" class="clim-bar-rain"/>`;
    if (sd) s += `<rect x="${bx}" y="${yp(rd + sd)}" width="${bw}" height="${yp(rd) - yp(rd + sd)}" class="clim-bar-snow"/>`;
    s += '</g>';
  });
  const pts = (k) => ms.map((m, i) => [x(i), y(tv(m[k]))]);
  const hi = smoothPath(pts('tmax')), lo = pts('tmin');
  const loBack = smoothPath([...lo].reverse()).replace(/^M/, 'L');
  s += `<path d="${hi}${loBack}Z" fill="url(#clim-g)" opacity=".18"/>`;
  s += `<path d="${hi}" fill="none" stroke="url(#clim-g)" stroke-width="3" stroke-linecap="round"/>`;
  s += `<path d="${smoothPath(lo)}" fill="none" stroke="url(#clim-g)" stroke-width="2.25" stroke-linecap="round"/>`;
  if (sea && sea.every((v) => v != null)) s += `<path class="clim-water" d="${smoothPath(sea.map((v, i) => [x(i), y(tv(v))]))}" fill="none" style="stroke:${WATER}" stroke-width="1.5" stroke-dasharray="4 3" stroke-linecap="round"/>`;
  ms.forEach((_, i) => { s += `<text x="${x(i)}" y="${H - CC.text.month}" text-anchor="middle" class="clim-ax${i === sel ? ' clim-ax-sel' : i === cur ? ' clim-ax-cur' : ''}">${MONTHS_SHORT[i][0]}</text>`; });
  if (sel != null) {
    const m = ms[sel], dot = (k, c) => `<circle cx="${x(sel)}" cy="${y(tv(m[k]))}" r="4.5" fill="${tempColor(m[k])}" class="clim-dot ${c}"/>`;
    s += dot('tmin', 'clim-dot-lo') + dot('tmax', 'clim-dot-hi');
  }
  // Tippflächen je Monat (ganze Spaltenhöhe)
  ms.forEach((_, i) => { s += `<rect x="${L + cw * i}" y="0" width="${cw}" height="${H}" class="clim-hit" data-m="${i}"/>`; });
  return s + '</svg>';
}

/** Blase mit den Werten des angetippten Monats: über dem Tag-Punkt, sonst unter dem Nacht-Punkt */
function placeTip(el, ms, i, { sea, snowy }) {
  const m = ms[i];
  const rd = Math.round(m.rainDays || 0), sd = snowy ? Math.round(m.snowDays || 0) : 0;
  const wetTxt = [rd || !sd ? `${IC.drop(CC.icon.tip)}${rd}` : '', sd ? `${IC.flake(CC.icon.tip)}${sd}` : ''].filter(Boolean).join('<span class="clim-tip-s"> · </span>');
  const more = [m.sun != null ? `${IC.sun(CC.icon.tip)}${f1(m.sun)} Std./Tag` : '', sea?.[i] != null ? `${IC.wave(CC.icon.tip)}${deg(sea[i])}` : '']
    .filter(Boolean).join('<span class="clim-tip-s"> · </span>');
  const tip = document.createElement('div');
  tip.className = 'clim-tip';
  tip.setAttribute('role', 'status');
  tip.innerHTML = `<b>${MONTHS[i]}</b>
    <div class="clim-tip-t"><span style="${tempInk(m.tmax)}">${deg(m.tmax)}</span><span class="clim-tip-s"> / </span><span style="${tempInk(m.tmin)}">${deg(m.tmin)}</span></div>
    <div><span class="clim-tip-s">Tage: </span>${wetTxt}</div>${more ? `<div>${more}</div>` : ''}`;
  el.append(tip);
  const svg = el.querySelector('.clim-svg');
  const hi = el.querySelector('.clim-dot-hi'), lo = el.querySelector('.clim-dot-lo');
  const cx = +hi.getAttribute('cx'), yHi = +hi.getAttribute('cy'), yLo = +lo.getAttribute('cy');
  const w = tip.offsetWidth, h = tip.offsetHeight, bw = svg.clientWidth || el.clientWidth;
  const left = Math.max(0, Math.min(bw - w, cx - w / 2));
  const TP = CC.tip;
  const top = yHi - h - TP.gap;
  if (top >= -TP.overTop) {
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    tip.style.setProperty('--ax', `${cx - left}px`);
    return;
  }
  // Kein Platz darüber: seitlich neben den Punkten, zur Mitte des Diagramms hin
  const right = cx < bw / 2, mid = (yHi + yLo) / 2;
  const t = Math.max(-TP.sideTop, Math.min(svg.clientHeight - TP.sideBottom - h, mid - h / 2));
  tip.classList.add(right ? 'clim-tip-right' : 'clim-tip-left');
  tip.style.left = `${right ? cx + TP.side : cx - TP.side - w}px`;
  tip.style.top = `${t}px`;
  tip.style.setProperty('--ay', `${Math.max(TP.arrowMin, Math.min(h - TP.arrowMin, mid - t))}px`);
}

function table(ms, { oneYear, yr, cur, sea, snowy, seaFrom }) {
  // Einheit je Wert: Bei sehr großer Schrift steht jeder Monat in zwei Zeilen ohne Spaltenköpfe (css/app.css: .big-text .clim-table)
  const pu = U.precipUnit(), wetUnit = 'Tage';
  const unit = (cell, u) => cell.replace('<td', `<td data-u="${u}"`);
  // die gerundeten Tage, wie sie in Kachel und Blase stehen: 12 Regen- und 4 Schneetage sind 16
  const wet = (m) => Math.round(m.rainDays || 0) + (snowy ? Math.round(m.snowDays || 0) : 0);
  const g = (t, span, icon = '') => `<th colspan="${span}" scope="colgroup" class="clim-g"><span>${icon}${t}</span></th>`;
  const h = (t, icon = '', label = t) => `<th scope="col" class="clim-h" aria-label="${esc(label)}"><span>${t}${icon}</span></th>`;
  const td = (v, cls = '', style = '') => `<td${cls ? ` class="${cls}"` : ''}${style ? ` style="${style}"` : ''}>${v}</td>`;
  const tcell = (c) => (c == null ? td('–') : td(deg(c), 'clim-t', `--c:${rgbVar(c)}`));
  const dayCell = (m) => {
    const n = wet(m), sd = snowy ? m.snowDays || 0 : 0, all = (m.rainDays || 0) + sd;
    const p = all ? Math.round((sd / all) * 100) : 0;
    return td(n, 'clim-d', `--k:${Math.min(1, n / CC.tableFull.days).toFixed(2)};--p:${p}%`);
  };
  const rows = ms.map((m, i) => `<tr${i === cur ? ' class="clim-cur-row" aria-current="date"' : ''}>
      <th scope="row" class="clim-m">${MONTHS_SHORT[i]}</th>${tcell(m.tmax)}${tcell(m.tmin)}${sea ? unit(tcell(sea[i]), 'Meer') : ''}
      ${unit(td(m.precip != null ? precipSum(m.precip) : '–'), pu)}${unit(dayCell(m), wetUnit)}${unit(td(m.sun != null ? f1(m.sun) : '–', 'clim-s', `--k:${Math.min(1, (m.sun || 0) / CC.tableFull.sun).toFixed(2)}`), 'Std.')}</tr>`).join('');
  const avg = (arr) => mean(arr.filter((x) => x != null));
  const yt = (k) => avg(ms.map((m) => m[k]));
  const seaAvg = sea ? avg(sea) : null;
  const foot = `<tr class="clim-year"><th scope="row" class="clim-m">Jahr</th>${td(deg(yt('tmax')))}${td(deg(yt('tmin')))}${sea ? unit(td(seaAvg != null ? deg(seaAvg) : '–'), 'Meer') : ''}
      ${unit(td(precipSum(ms.reduce((a, m) => a + (m.precip || 0), 0))), pu)}${unit(td(ms.reduce((a, m) => a + wet(m), 0)), wetUnit)}${unit(td(f1(yt('sun') || 0)), 'Std.')}</tr>`;
  const tempCols = sea ? 3 : 2; // Spalten: Monat, Temperatur (Tag, Nacht, Meer), Niederschlag (Menge, Tage), Sonne
  const src = oneYear
    ? `Jahr ${yr}`
    : `Mittel ${NORMAL_FROM}–${NORMAL_TO}${sea ? ` · Meer: Ø ${seaFrom}–${yr}` : ''}`;
  return `<section class="card" id="clim-table" aria-labelledby="clim-table-t">
      <h2 class="card-title" id="clim-table-t">Klimatabelle${oneYear ? ' · ' + yr : ''}</h2>
      <div class="clim-tw"><table class="clim-table">
        <thead>
          <tr><td></td>${g('Temperatur', tempCols, IC.thermo(CC.icon.tile))}${snowy ? g('Niederschlag', 2, IC.precip()) : g('Regen', 2, IC.drop(CC.icon.tile))}${g('Sonne', 1, IC.sun(CC.icon.tile))}</tr>
          <tr><td></td>${h('Tag', IC.sun(CC.icon.sub), 'Höchstwert am Tag')}${h('Nacht', IC.moon(CC.icon.sub), 'Tiefstwert in der Nacht')}${sea ? h('Meer', IC.wave(CC.icon.sub), 'Meerestemperatur') : ''}${h(pu, '', `Niederschlag in ${pu}`)}${h('Tage', '', snowy ? 'Tage mit Regen oder Schnee' : 'Tage mit Regen')}${h('Std./Tag', '', 'Sonnenstunden pro Tag')}</tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot><tr class="clim-gap"><td colspan="${1 + tempCols + 2 + 1}"></td></tr>${foot}</tfoot>
      </table></div>
      <p class="clim-src">${src}</p>
    </section>`;
}
