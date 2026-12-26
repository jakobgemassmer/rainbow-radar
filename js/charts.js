// Leichte SVG-Diagramme ohne Bibliothek. Werden nur bei Datenwechsel bzw.
// Größenänderung (gedrosselt) neu gezeichnet.
import { cmToIn, tempValue, precipUnit, temp as fmtTemp, precip as fmtPrecip, fmtNumShort } from './units.js';
import { fmtHour, fmtHourShort, fmtWeekdayShort, dayKey, HOUR_S } from './time.js';
import { wxIconKey } from './weathercodes.js';
import { dayDrops, DAY_MID } from './days.js';
import { snowToMm, codeKind, snowMostly } from './wx.js';
import { WAY, fitMarks } from './way.js';
import { LEGEND_MM, MIN_PRECIP, RAIN_RATE, SNOW_RATE } from './config/thresholds.js';
import { TEMP_STOPS, TEMP_STEP, TEMP_GRADIENT_STOPS } from './config/palette.js';
import { HOUR_COUNT, LOCALE } from './config/display.js';
import { frozen } from './config/freeze.js';
import { cssPx, growOf } from './css-vars.js';
import { sum } from './stats.js';
import { FORECAST_DAYS } from './config/sources.js';
import { smoothPath, bandPath, rgbToLch, lchToRgb, mixLch } from './math.js';

/** Stundendiagramm: Maße in px (Höhe: --hour-chart-h in css/tokens.css) */
const HOUR_CHART = frozen({
  width: { min: 260, fallback: 320 }, // mindestens so breit; fallback, solange die Breite noch unbekannt ist
  pad: { l: 30, r: 36, t: 22, b: 24 }, // links Temperatur-, rechts Niederschlagsachse
  // ° – Abstand der Temperaturachse: der kleinste, mit dem der Verlauf in LEVELS.length gleiche Schritte passt. So liegen
  // die Linien genau auf den Grenzen der Regenstufen
  tempSteps: [5, 6, 8, 10, 12, 15, 20, 25, 30, 40, 50],
  full: { rain: 20, snow: 10 }, // mm/h – ab hier ist der Balken so hoch wie das Diagramm
  bar: { share: 0.56, minPx: 2.5, radius: 1.5 }, // Balkenbreite als Anteil der Stundenbreite
  // Zeitachse: Abstand der Beschriftung (Stunden), Mindestabstände (px)
  labels: { every: 3, narrowEvery: 6, narrowPx: 34, px: 14, gap: 4, charPx: 6 },
  // Versatz der Texte (px)
  text: { xAxis: 7, yAxis: 6, pAxis: 6, baseline: 4, above: 9, below: 17, valChar: 7.5, valOver: 4, top: 6 },
  legendInset: 10,        // Legende beginnt so weit links vom Diagrammanfang
  hideTipMs: 1000,        // Anzeige der Stunde nach dem Loslassen so lange stehen lassen
});
/** Stufen der Niederschlagsachse von unten nach oben, jede gleich hoch */
const LEVELS = ['leicht', 'mittel', 'stark'];
/** Höhe eines Balkens (0…1) nach mm/h: in jeder Stufe ein Drittel, mit den Grenzen für Wetterwort und Symbol (RAIN_RATE, SNOW_RATE;
 *  js/wx.js). Ganz unten gestaucht (Wurzel), damit wenig Regen sichtbar bleibt. snow: Schneeanteil (0…1) */
export function levelHeight(mm, snow = 0) {
  const s = snowMostly(snow), { moderate, heavy } = s ? SNOW_RATE : RAIN_RATE, full = s ? HOUR_CHART.full.snow : HOUR_CHART.full.rain;
  if (mm < moderate) return Math.sqrt(Math.max(0, mm) / moderate) / LEVELS.length;
  if (mm < heavy) return (1 + (mm - moderate) / (heavy - moderate)) / LEVELS.length;
  return (2 + Math.min(1, (mm - heavy) / (full - heavy))) / LEVELS.length;
}
/** Tagesdiagramm der Vorschau: Maße in px (Höhe: --day-chart-h in css/tokens.css) */
const DAY_CHART = frozen({
  widthFallback: 358,     // Breite, solange sie noch unbekannt ist
  padR: 6,                // Rand rechts
  top: 62, bandBottom: 76, // Temperaturkurven zwischen top (oben) und bandBottom über dem Unterrand
  minSpan: 6,             // ° – mindestens diese Spanne zwischen höchstem und tiefstem Wert
  iconPx: 22,             // Wettersymbol je Tag (höchstens; bei schmalen Spalten kleiner)
  dropGap: { rain: 5.5, snow: 7 }, // waagerechter Abstand der Tropfen bzw. Flocken (unter dem Symbol)
  // Versatz der Texte und Symbole (px)
  text: { day: 15, date: 29, max: 7, min: 14, icon: 52, drop: 22, flake: 18.75 }, // Tropfen: Spitze, Flocke: Mitte (beide gleich hoch auf einer Linie)
});
/** px – Mindesthöhe eines Farbverlaufs (ein Verlauf der Höhe 0 wird nicht gezeichnet) */
const GRADIENT_MIN_PX = 0.01;

/** Regen- und Schneeanteil (mm) einer Stunde (Schneehöhe in Schmelzwasser umgerechnet) */
function splitPrecip(mm, snowCm) {
  const snow = mm > 0 && snowCm > 0 ? Math.min(mm, snowToMm(snowCm)) : 0;
  return [mm - snow, snow];
}

/** Legendeneintrag zu den Niederschlagsbalken: „Regen“, „Schnee“ oder „Regen / Schnee“ – je nachdem, was im Zeitraum fällt */
export function precipLegend(hourly, start, count) {
  let rain = false, snow = false;
  for (let i = start; i < start + count && i < (hourly.precip?.length || 0); i++) {
    const [r, s] = splitPrecip(hourly.precip[i] || 0, hourly.snow?.[i] || 0);
    rain ||= r >= LEGEND_MM; snow ||= s >= LEGEND_MM;
  }
  const R = '<span class="clim-c-rain">Regen</span>', S = '<span class="clim-c-snow">Schnee</span>';
  if (rain && snow) return `<span><i class="lg-bar lg-split"></i><span>${R} / ${S}</span></span>`;
  if (snow) return `<span><i class="lg-bar lg-snow"></i>${S}</span>`;
  if (rain) return `<span><i class="lg-bar"></i>${R}</span>`;
  return '<span><i class="lg-bar"></i>Niederschlag</span>';
}

let gradId = 0;

// Temperatur-Farbskala (°C, js/config/palette.js): dunkelblau (Frost) – blau – Flieder – Rosa – Orange – Rot – Dunkelrot.
// Interpoliert in OKLCH (wahrnehmungsgleich), damit es keinen grauen oder harten Übergang
// zwischen Blau und Orange gibt. Einmalig als Tabelle in TEMP_STEP-Schritten berechnet.
const T_MIN = TEMP_STOPS[0][0], T_MAX = TEMP_STOPS[TEMP_STOPS.length - 1][0];
const TEMP_LUT = (() => {
  const lch = TEMP_STOPS.map(([t, c]) => [t, rgbToLch(c)]);
  const out = [];
  for (let t = T_MIN; t <= T_MAX; t += TEMP_STEP) {
    let i = 1;
    while (i < lch.length - 1 && t > lch[i][0]) i++;
    const [t0, a] = lch[i - 1], [t1, b] = lch[i];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    out.push(`rgb(${lchToRgb(mixLch(a, b, f)).join(',')})`);
  }
  return out;
})();
/** Farbe für eine Temperatur in °C */
export function tempColor(c) {
  const i = Math.round((Math.max(T_MIN, Math.min(T_MAX, +c || 0)) - T_MIN) / TEMP_STEP);
  return TEMP_LUT[i];
}
/** Dieselbe Farbe als Schrift (Stil-Angabe; css/app.css wählt nach Design): je Farbe nur so weit abgedunkelt (hell) oder
 *  aufgehellt (dunkel), dass sie sich gut lesen lässt – Rosa und Orange brauchen im hellen Design viel, Blau im dunklen */
const INK = { contrast: 4.6, step: 0.02, light: { bg: [255, 255, 255], to: 0 }, dark: { bg: [44, 44, 46], to: 255 } };
/** Leuchtdichte nach WCAG 2 */
const WCAG = { linear: 0.04045, low: 12.92, off: 0.055, gamma: 2.4, rgb: [0.2126, 0.7152, 0.0722], flare: 0.05 };
const inks = new Map();
export function tempInk(c) {
  const color = tempColor(c);
  if (!inks.has(color)) {
    const rgb = color.match(/\d+/g).map(Number);
    const ink = ({ bg, to }) => {
      let part = 0, out = rgb;
      while (contrast(out, bg) < INK.contrast && part < 1) { part += INK.step; out = rgb.map((v) => Math.round(v + (to - v) * part)); }
      return `rgb(${out.join()})`;
    };
    inks.set(color, `--ink-l:${ink(INK.light)};--ink-d:${ink(INK.dark)}`);
  }
  return inks.get(color);
}
const luminance = (rgb) => sum(rgb.map((v) => v / 255).map((x, i) => WCAG.rgb[i] * (x <= WCAG.linear ? x / WCAG.low : ((x + WCAG.off) / (1 + WCAG.off)) ** WCAG.gamma)));
/** Kontrast zweier Farben nach WCAG */
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + WCAG.flare) / (Math.min(x, y) + WCAG.flare); }
/** Waagerechter CSS-Verlauf von tMinC (links) bis tMaxC (rechts) – Legende passend zur gezeigten Linie */
function tempRangeGradient(tMinC, tMaxC) {
  const n = TEMP_GRADIENT_STOPS.legend;
  return `linear-gradient(90deg, ${Array.from({ length: n }, (_, i) => `${tempColor(tMinC + ((tMaxC - tMinC) * i) / (n - 1))} ${((i / (n - 1)) * 100).toFixed(1)}%`).join(', ')})`;
}

/** Senkrechter Farbverlauf (userSpace) passend zum Temperaturbereich tMinC..tMaxC */
function tempGradient(id, yTop, yBot, tMaxC, tMinC, opacity = 1) {
  const n = TEMP_GRADIENT_STOPS.line;
  let stops = '';
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    stops += `<stop offset="${f.toFixed(2)}" stop-color="${tempColor(tMaxC - (tMaxC - tMinC) * f)}" stop-opacity="${opacity}"/>`;
  }
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${yTop.toFixed(1)}" y2="${yBot.toFixed(1)}">${stops}</linearGradient>`;
}

/**
 * Verlauf Temperatur (Linie, temperaturabhängig eingefärbt) + Niederschlag (Balken: Regen blau, Schnee lila),
 * mit Temperaturachse links (dezente waagerechte Hilfslinien) und Stufen für den Niederschlag rechts (leicht, mittel, stark).
 * Antippen/Wischen zeigt Uhrzeit, Temperatur und Niederschlag der Stunde.
 * opts: { hourly, tz, start, count, band ([u,o] °C je Stunde), now (Jetzt-Strich, Unix-s) }; auf „Heute“ statt now:
 * at (Stunde von jetzt; was davor liegt, ist blasser) und marks (Beschriftung der Zeitachse, js/way.js)
 */
export function hourChart(el, { hourly, tz, start, count = HOUR_COUNT, band = null, now = null, at = null, marks = null }) {
  const C = HOUR_CHART, TX = C.text, LB = C.labels;
  const W = Math.max(C.width.min, Math.round(el.clientWidth || C.width.fallback));
  const H = cssPx('--hour-chart-h') + growOf(el); // Höhe steht in css/tokens.css
  const pad = C.pad;
  const end = Math.min(hourly.time.length, start + count);
  const idx = [];
  for (let i = start; i < end; i++) idx.push(i);
  if (idx.length < 2) { el.innerHTML = ''; return; }

  const tempsC = idx.map((i) => hourly.temp[i]);
  const temps = tempsC.map((v) => (v == null ? null : tempValue(v)));
  const precsMm = idx.map((i) => hourly.precip[i] || 0);
  const snowCm = idx.map((i) => hourly.snow?.[i] || 0);
  // Schneeanteil am Niederschlag: Schneehöhe (cm) = SNOW_CM_PER_MM × Schmelzwasser (mm)
  const snowShare = precsMm.map((p, k) => (p > 0 ? splitPrecip(p, snowCm[k])[1] / p : 0));
  const valid = temps.filter((v) => v != null);
  const validC = tempsC.filter((v) => v != null);
  if (valid.length < 2) { el.innerHTML = ''; return; } // ohne Temperaturen keine Kurve (statt eines Absturzes)
  // Spannbreite der Modelle (optional, nur im Tagesdetail): [unten, oben] in °C je Stunde
  const bandV = band ? idx.map((_, k) => (band[k] ? band[k].map(tempValue) : null)) : null;
  const bandVals = bandV ? bandV.flat().filter((v) => v != null) : [];
  const tMin = Math.min(...valid, ...bandVals), tMax = Math.max(...valid, ...bandVals);

  // Temperaturachse: LEVELS.length gleiche Schritte; über dem höchsten und unter dem tiefsten Wert (inkl. Band) steht je noch ein
  // Achsenwert. Bleibt ein Schritt übrig, kommt er auf die Seite, auf der die Kurve dem Randwert näher ist. Die Achse nutzt die volle
  // Höhe (Kurve und Regenbalken dürfen sich überschneiden).
  const lowest = (s) => Math.ceil(tMin / s) * s - s, highest = (s) => Math.floor(tMax / s) * s + s, spanOf = (s) => highest(s) - lowest(s);
  const stepT = C.tempSteps.find((s) => spanOf(s) <= LEVELS.length * s) ?? C.tempSteps.at(-1);
  let axTop = highest(stepT), axBot = lowest(stepT);
  while (axTop - axBot < LEVELS.length * stepT) {
    if (tMin - axBot <= axTop - tMax) axBot -= stepT; else axTop += stepT;
  }

  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const x = (k) => pad.l + (k / (idx.length - 1)) * plotW;
  const baseY = pad.t + plotH;
  const pxPerDeg = (baseY - pad.t) / (axTop - axBot);
  const y = (v) => pad.t + (axTop - v) * pxPerDeg;

  // Niederschlagsachse: Wörter statt Zahlen, jede Stufe zwischen zwei Linien; auch an trockenen Tagen, passend zur Legende
  const inch = precipUnit() === 'in';
  const pAxis = LEVELS.map((word, i) =>
    `<text x="${W - pad.r + TX.pAxis}" y="${(baseY - ((i + 0.5) / LEVELS.length) * plotH + TX.baseline).toFixed(1)}">${word}</text>`).join('');
  const bw = Math.max(C.bar.minPx, (plotW / idx.length) * C.bar.share);

  const pts = [];
  temps.forEach((v, k) => v != null && pts.push([x(k), y(v)]));
  const line = smoothPath(pts);
  const gid = 'tg' + ++gradId;
  let spreadPath = '';
  if (bandV) {
    const up = [], dn = [];
    bandV.forEach((r, k) => { if (r) { up.push([x(k), y(r[1])]); dn.push([x(k), y(r[0])]); } });
    if (up.length > 1) spreadPath = `<path d="${smoothPath(up)}L${smoothPath(dn.reverse()).slice(1)}Z" fill="url(#${gid})" class="spread-band"/>`;
  }
  const area = `${line}L${pts[pts.length - 1][0].toFixed(1)} ${baseY}L${pts[0][0].toFixed(1)} ${baseY}Z`;
  const cMaxC = Math.max(...validC), cMinC = Math.min(...validC);
  const yTop = y(Math.max(...valid)), yBot = y(Math.min(...valid)) + GRADIENT_MIN_PX;

  // Balken: Regen unten, Schnee darüber; abgerundet nur oben und unten
  let bars = '';
  precsMm.forEach((p, k) => {
    if (p <= 0) return;
    const bx = (x(k) - bw / 2).toFixed(1), w = bw.toFixed(1);
    const yt = Math.min(baseY - C.bar.radius, baseY - levelHeight(p, snowShare[k]) * plotH), ys = baseY - (baseY - yt) * (1 - snowShare[k]);
    bars += `<clipPath id="${gid}b${k}"><rect x="${bx}" y="${yt.toFixed(1)}" width="${w}" height="${(baseY - yt).toFixed(1)}" rx="${C.bar.radius}"/></clipPath>` +
      `<g data-k="${k}"${at != null && idx[k] < at ? ' class="past"' : ''} clip-path="url(#${gid}b${k})">` +
      (snowShare[k] < 1 ? `<rect class="b-rain" x="${bx}" y="${ys.toFixed(1)}" width="${w}" height="${(baseY - ys).toFixed(1)}"/>` : '') +
      (snowShare[k] > 0 ? `<rect class="b-snow" x="${bx}" y="${yt.toFixed(1)}" width="${w}" height="${(ys - yt).toFixed(1)}"/>` : '') + '</g>';
  });

  // Zeitachse: Beschriftungen wie im Kopf (marks), sonst alle 3 Stunden
  let ticks = '';
  const tick = (k, text, anchor = 'middle') => { ticks += `<text x="${x(k).toFixed(1)}" y="${H - TX.xAxis}" text-anchor="${anchor}" class="xt">${text}</text>`; };
  if (marks) for (const m of marks) {
    const k = at + m.x - start, p = k / (idx.length - 1);
    if (p >= 0 && p <= 1) tick(k, m.text, p < WAY.edge ? 'start' : p > 1 - WAY.edge ? 'end' : 'middle');
  } else {
    const step = x(LB.every) - x(0) < LB.narrowPx ? LB.narrowEvery : LB.every; // bei schmalen Diagrammen weniger Beschriftungen
    // Zu nah am Anfang? Grobe Vorauswahl; ob der Text wirklich passt, wird nach dem Zeichnen gemessen
    idx.forEach((i, k) => { if (k % step === 0 && (!k || x(k) - pad.l >= LB.px)) tick(k, fmtHourShort(hourly.time[i], tz)); });
  }

  // Aktuelle Uhrzeit (optional): senkrechter Strich wie beim Antippen, auf „Heute“ genau auf der Stunde „Jetzt“
  let nowMark = '';
  if (at != null) now = hourly.time[at];
  if (now != null) {
    const t0 = hourly.time[idx[0]], tN = hourly.time[idx[idx.length - 1]];
    const dt = idx.length > 1 ? (tN - t0) / (idx.length - 1) : HOUR_S;
    // bis zum Ende der letzten Stunde (23:00–24:00): Strich am rechten Rand, nicht verschwunden
    if (now >= t0 && now < tN + dt) {
      const kf = Math.min(idx.length - 1, (now - t0) / dt);
      const k0 = Math.floor(kf), f = kf - k0;
      const v0 = temps[k0], v1 = temps[Math.min(idx.length - 1, k0 + 1)];
      const nx = x(kf).toFixed(1);
      const dot = v0 != null && v1 != null ? `<circle cx="${nx}" cy="${y(v0 + (v1 - v0) * f).toFixed(1)}" r="4"/>` : '';
      nowMark = `<g class="now-mark"><line x1="${nx}" x2="${nx}" y1="${pad.t - TX.top}" y2="${baseY}"/>${dot}</g>`;
    }
  }

  let yAxis = '';
  for (let v = axTop; v >= axBot; v -= stepT) {
    const yy = y(v).toFixed(1);
    yAxis += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" class="ygrid"/>` +
      `<text x="${pad.l - TX.yAxis}" y="${(+yy + TX.baseline).toFixed(1)}" text-anchor="end" class="yt">${v < 0 ? '−' : ''}${Math.abs(v)}°</text>`;
  }

  // Höchst- und Tiefstpunkt markieren
  const kMax = temps.indexOf(Math.max(...valid));
  const kMin = temps.indexOf(Math.min(...valid));
  const mark = (k, above) => {
    const px = x(k), py = y(temps[k]);
    if (!above && py + TX.below > baseY - 2) above = true; // unten kein Platz bis zur Zeitachse
    // am Rand nach innen rücken: Links stehen die Temperaturen der Achse, rechts die Regenmengen
    const half = (fmtTemp(tempsC[k]).length * TX.valChar) / 2, tx = Math.max(pad.l + half, Math.min(W - pad.r - half + TX.valOver, px));
    return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.5" class="pt" style="stroke:${tempColor(tempsC[k])}"/>` +
      `<text x="${tx.toFixed(1)}" y="${(above ? py - TX.above : py + TX.below).toFixed(1)}" text-anchor="middle" class="val">${fmtTemp(tempsC[k])}</text>`;
  };

  el.innerHTML = `<svg class="chart-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true">
    <defs>${tempGradient(gid, yTop, yBot, cMaxC, cMinC)}
      <linearGradient id="${gid}f" x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
      <mask id="${gid}m"><rect x="0" y="0" width="${W}" height="${H}" fill="url(#${gid}f)"/></mask></defs>
    <g class="ticks">${ticks}</g>
    <g class="yaxis">${yAxis}</g>
    <line x1="${pad.l}" x2="${W - pad.r}" y1="${baseY}" y2="${baseY}" class="base"/>
    <g class="bars">${bars}</g>
    <g class="paxis">${pAxis}</g>
    ${spreadPath ? '' : `<path d="${area}" fill="url(#${gid})" mask="url(#${gid}m)"/>`}
    ${spreadPath}
    <path d="${line}" class="tline" style="stroke:url(#${gid})"/>
    ${nowMark}
    <g class="marks">${mark(kMax, true)}${kMin !== kMax ? mark(kMin, false) : ''}</g>
    <g class="cursor" style="display:none"><line y1="${pad.t - TX.top}" y2="${baseY}"/><circle r="5"/></g>
  </svg><div class="chart-tip" hidden></div>`;

  const svg = el.querySelector('svg');
  dropOverlappingTicks(svg, LB);
  // Legende in derselben Karte (falls vorhanden) zeigt genau den Farbbereich der Linie
  el.parentElement?.style.setProperty('--temp-legend', tempRangeGradient(cMinC, cMaxC));
  // Legende beginnt unter dem Diagrammanfang ("Jetzt"), auch wenn links eine Achse steht
  el.parentElement?.style.setProperty('--chart-inset', `${pad.l - C.legendInset}px`);

  // ---- Interaktion: Stunde unter dem Finger/Zeiger anzeigen ----
  const cur = svg.querySelector('.cursor');
  const cl = cur.querySelector('line'), cc = cur.querySelector('circle');
  const tip = el.querySelector('.chart-tip');
  const points = svg.querySelector('.marks');
  let lastK = -1;
  const showAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    const k = Math.max(0, Math.min(idx.length - 1, Math.round(((clientX - r.left - pad.l) / plotW) * (idx.length - 1))));
    if (k === lastK) return;
    lastK = k;
    const px = x(k);
    cur.style.display = '';
    points.style.opacity = '0';
    cl.setAttribute('x1', px); cl.setAttribute('x2', px);
    if (temps[k] != null) { cc.setAttribute('cx', px); cc.setAttribute('cy', y(temps[k])); cc.style.fill = tempColor(tempsC[k]); }
    svg.querySelectorAll('.bars g.on').forEach((b) => b.classList.remove('on'));
    svg.querySelector(`.bars g[data-k="${k}"]`)?.classList.add('on');
    const t = idx[k] === at ? 'Jetzt' : fmtHour(hourly.time[idx[k]], tz);
    // immer gleich: Menge in mm blau, bei Schnee dahinter die Schneehöhe lila
    const sn = snowCm[k];
    // Schneehöhe immer nennen, wenn der Balken einen Schneeanteil zeigt – auch kleine Mengen („< 0,1 cm“)
    const sv = Math.round((inch ? cmToIn(sn) : sn) * 10) / 10; // eine Nachkommastelle
    const cm = `${sv < MIN_PRECIP ? `< ${fmtNumShort(MIN_PRECIP)}` : '≈ ' + fmtNumShort(sv)} ${inch ? 'in' : 'cm'}`;
    tip.innerHTML = `<b>${t}</b> · <span class="tip-temp" style="${tempInk(tempsC[k])}">${fmtTemp(tempsC[k])}</span>` +
      (precsMm[k] > 0 ? ` · <span class="tip-rain">${fmtPrecip(precsMm[k])}</span>` : '') +
      (snowShare[k] > 0 ? ` <span class="tip-snow">(${cm} Schnee)</span>` : '');
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.transform = `translateX(${Math.max(0, Math.min(W - tw, px - tw / 2)).toFixed(0)}px)`;
  };
  const hide = () => {
    lastK = -1; cur.style.display = 'none'; tip.hidden = true; points.style.opacity = '';
    svg.querySelectorAll('.bars g.on').forEach((b) => b.classList.remove('on'));
  };
  // Nach dem Loslassen bzw. Verlassen kehrt die Ansicht nach spätestens hideTipMs zurück
  const HIDE_MS = C.hideTipMs;
  let hideTimer = 0;
  const hideSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, HIDE_MS); };
  svg.addEventListener('pointerdown', (e) => { clearTimeout(hideTimer); showAt(e.clientX); });
  svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) { clearTimeout(hideTimer); showAt(e.clientX); } });
  svg.addEventListener('pointerleave', hideSoon);
  svg.addEventListener('pointercancel', hideSoon);
  svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') hideSoon(); });
}

/** Entfernt Achsbeschriftungen, die eine frühere überlappen – gemessen an der echten Textbreite */
function dropOverlappingTicks(svg, { charPx, gap }) {
  const width = (t) => { try { return t.getComputedTextLength() || t.textContent.length * charPx; } catch { return t.textContent.length * charPx; } };
  const all = [...svg.querySelectorAll('text.xt')];
  const fits = fitMarks(all.map((t) => {
    const w = width(t), a = t.getAttribute('text-anchor'), left = +t.getAttribute('x') - (a === 'start' ? 0 : a === 'end' ? w : w / 2);
    return { left, right: left + w };
  }), gap);
  all.forEach((t, i) => { if (!fits[i]) t.remove(); });
}

/** Zeichnet bei Größenänderung neu (gedrosselt per rAF): andere Breite oder andere Höhe durch fillView (js/wide.js) */
export function autoResize(el, draw) {
  let lastW = el.clientWidth, lastG = growOf(el);
  let raf = 0;
  const ro = new ResizeObserver(() => {
    const w = el.clientWidth;
    // ausgeblendet (Breite 0) bleibt alles stehen: Zurück in der Ansicht zeichnete es sich sonst neu, und ersetzte dabei das
    // Element unter dem Finger, dessen Ziehen dann nicht mehr ankäme
    if (!w) return;
    const g = growOf(el);
    if (Math.abs(w - lastW) < 2 && g === lastG) return;
    [lastW, lastG] = [w, g];
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  });
  ro.observe(el);
  return () => { ro.disconnect(); cancelAnimationFrame(raf); };
}

/**
 * Tagesdiagramm der Vorschau: alle Tage ohne Scrollen nebeneinander. Höchst-/Tiefstwert je Tag als
 * Kurven (mit Spannbreite der Modelle), darunter Wetter-Symbol und 1–3 Tropfen.
 * Antippen eines Tages ruft onPick(i).
 * @returns Maße und Teile für den Aufbau (js/day-build.js), null ohne Tage; bands: Punkte [x, y der Kurve, oben, unten]
 */
export function dayChart(el, { daily, tz, onPick, spread = null, days = FORECAST_DAYS }) {
  const n = Math.min(days, daily.time.length);
  if (!n) { el.innerHTML = ''; return null; }
  const C = DAY_CHART, TX = C.text;
  const W = Math.round(el.clientWidth || C.widthFallback);
  const padR = C.padR, colW = (W - padR) / n;
  const H = cssPx('--day-chart-h') + growOf(el), top = C.top, bandBot = H - C.bandBottom;
  const tmaxs = daily.tmax.slice(0, n), tmins = daily.tmin.slice(0, n);
  const sp = spread ? spread.slice(0, n) : null;
  const hasSpread = !!sp && sp.some(Boolean);
  const all = [...tmaxs, ...tmins, ...(hasSpread ? sp.filter(Boolean).flatMap((s) => [...s.tmax, ...s.tmin]) : [])]
    .filter((v) => v != null).map(tempValue);
  let hi = Math.max(...all), lo = Math.min(...all);
  if (hi - lo < C.minSpan) { const c = (hi + lo) / 2; hi = c + C.minSpan / 2; lo = c - C.minSpan / 2; }
  const cx = (i) => colW * i + colW / 2;
  const y = (c) => bandBot - ((tempValue(c) - lo) / (hi - lo)) * (bandBot - top);
  const ptsMax = [], ptsMin = [];
  for (let i = 0; i < n; i++) {
    if (tmaxs[i] != null) ptsMax.push([cx(i), y(tmaxs[i])]);
    if (tmins[i] != null) ptsMin.push([cx(i), y(tmins[i])]);
  }
  const gid = 'dk' + ++gradId;
  const cHi = Math.max(...tmaxs.filter((v) => v != null)), cLo = Math.min(...tmins.filter((v) => v != null));
  const dayNum = new Intl.DateTimeFormat(LOCALE, { timeZone: tz, day: 'numeric' });
  const is = Math.min(C.iconPx, colW - 2);

  let cols = '', labels = '', icons = '', drops = '';
  const today = dayKey(Math.floor(Date.now() / 1000), tz);
  for (let i = 0; i < n; i++) {
    const t = daily.time[i] + DAY_MID;
    const x = cx(i);
    cols += `<rect class="dc-hit" data-day="${i}" x="${(colW * i).toFixed(1)}" y="0" width="${colW.toFixed(1)}" height="${H}"/>`;
    labels += `<text x="${x.toFixed(1)}" y="${TX.day}" data-col="${i}" class="dc-day${dayKey(t, tz) === today ? ' dc-today' : ''}">${fmtWeekdayShort(t, tz).slice(0, 2)}</text>` +
      `<text x="${x.toFixed(1)}" y="${TX.date}" data-col="${i}" class="dc-date">${dayNum.format(new Date(t * 1000))}.</text>`;
    if (tmaxs[i] != null) labels += `<text x="${x.toFixed(1)}" y="${(y(tmaxs[i]) - TX.max).toFixed(1)}" data-col="${i}" class="dc-val">${fmtTemp(tmaxs[i])}</text>`;
    if (tmins[i] != null) labels += `<text x="${x.toFixed(1)}" y="${(y(tmins[i]) + TX.min).toFixed(1)}" data-col="${i}" class="dc-val dc-min">${fmtTemp(tmins[i])}</text>`;
    icons += `<use data-col="${i}" href="#wx-${wxIconKey(daily.code[i], true)}" x="${(x - is / 2).toFixed(1)}" y="${H - TX.icon}" width="${is.toFixed(1)}" height="${is.toFixed(1)}"/>`;
    const dc = dayDrops(daily, i);
    // Flocken statt Tropfen, wenn das Tagessymbol Schnee zeigt, bei Regen und Schnee im Wechsel
    const kind = codeKind(daily.code[i]), gap = kind === 'rain' || !kind ? C.dropGap.rain : C.dropGap.snow;
    for (let k = 0; k < dc; k++) {
      const snowy = kind === 'snow' || (kind === 'mix' && k % 2 === 1);
      const dx = x - ((dc - 1) * gap) / 2 + k * gap;
      drops += snowy
        ? `<path data-col="${i}" transform="translate(${dx.toFixed(1)} ${H - TX.flake})" d="M0-2.5v5M-2.2-1.25l4.4 2.5M-2.2 1.25l4.4-2.5" class="dc-flake"/>`
        : `<path data-col="${i}" transform="translate(${dx.toFixed(1)} ${H - TX.drop}) scale(.72)" d="M0 0c0 0-3.2 3.8-3.2 5.8a3.2 3.2 0 0 0 6.4 0c0-2-3.2-5.8-3.2-5.8z" class="dc-drop"/>`;
    }
  }
  const bands = [];
  if (hasSpread) {
    for (const key of ['tmax', 'tmin']) {
      const points = [];
      for (let i = 0; i < n; i++) { const r = sp[i]?.[key]; if (r) points.push([cx(i), y(daily[key][i] ?? (r[0] + r[1]) / 2), y(r[1]), y(r[0])]); }
      if (points.length > 1) bands.push({ points });
    }
  }
  const band = ({ points: p }) => `<path d="${bandPath(p.map((q) => [q[0], q[2]]), p.map((q) => [q[0], q[3]]))}" fill="url(#${gid})" class="dc-spread"/>`;

  el.innerHTML = `<svg class="day-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Temperaturverlauf der nächsten ${n} Tage">
    <defs>${tempGradient(gid, y(cHi), y(cLo) + GRADIENT_MIN_PX, cHi, cLo)}<clipPath id="${gid}c"><rect width="${W}" height="${H}"/></clipPath></defs>
    <g class="dc-curves">${bands.map(band).join('')}
    <path d="${smoothPath(ptsMax)}" class="dc-line" style="stroke:url(#${gid})"/>
    <path d="${smoothPath(ptsMin)}" class="dc-line" style="stroke:url(#${gid})"/></g>
    ${labels}${icons}${drops}
    <g class="dc-cols">${cols}</g>
  </svg>`;
  if (onPick) {
    el.querySelector('.dc-cols').addEventListener('click', (e) => {
      const r = e.target.closest('[data-day]');
      if (r) onPick(+r.dataset.day);
    });
  }
  const svg = el.firstElementChild;
  svg.querySelectorAll('.dc-spread').forEach((e, i) => { bands[i].el = e; });
  return { svg, group: svg.querySelector('.dc-curves'), clip: svg.querySelector('clipPath rect'), bands, cx, x0: cx(0), x1: cx(n - 1) };
}
