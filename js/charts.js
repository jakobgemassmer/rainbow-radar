// Leichte SVG-Diagramme ohne Bibliothek. Werden nur bei Datenwechsel bzw.
// Größenänderung (gedrosselt) neu gezeichnet.
import { tempValue, precipUnit, temp as fmtTemp, precip as fmtPrecip } from './units.js';
import { fmtHourShort, fmtWeekdayShort, dayKey } from './time.js';
import { wxIconKey } from './weathercodes.js';
import { dayDrops, DAY_MID } from './days.js';
import { snowToMm } from './wx.js';
import { LEGEND_MM, SNOW_SHARE } from './config/thresholds.js';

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

/** Monotone kubische Interpolation (Fritsch–Carlson) als SVG-Pfad */
export function smoothPath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  if (n < 3) return 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L');
  const dx = [], dy = [], m = [], t = [];
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1][0] - pts[i][0];
    dy[i] = pts[i + 1][1] - pts[i][1];
    m[i] = dy[i] / dx[i];
  }
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${(pts[i][0] + h).toFixed(1)} ${(pts[i][1] + t[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)} ${(pts[i + 1][1] - t[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)} ${pts[i + 1][1].toFixed(1)}`;
  }
  return d;
}

let gradId = 0;

// Temperatur-Farbskala (°C): dunkelblau (Frost) – blau – Flieder – Rosa – Orange – Rot – Dunkelrot.
// Interpoliert in OKLCH (wahrnehmungsgleich), damit es keinen grauen oder harten Übergang
// zwischen Blau und Orange gibt. Einmalig als Tabelle in 0,5-°C-Schritten berechnet.
const TEMP_STOPS = [
  [-20, [28, 52, 150]], [-5, [40, 100, 215]], [5, [70, 150, 235]], [12, [150, 140, 220]],
  [20, [245, 150, 60]], [28, [230, 75, 45]], [36, [170, 25, 35]], [45, [100, 10, 25]],
];
const toLin = (c) => (c /= 255, c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
function rgbToLch([r, g, b]) {
  r = toLin(r); g = toLin(g); b = toLin(b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const q = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q;
  return [L, Math.hypot(A, B), Math.atan2(B, A) * 180 / Math.PI];
}
function lchToRgb([L, C, H]) {
  const A = C * Math.cos(H * Math.PI / 180), B = C * Math.sin(H * Math.PI / 180);
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const q = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * q),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * q),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * q)];
}
const T_MIN = TEMP_STOPS[0][0], T_MAX = TEMP_STOPS[TEMP_STOPS.length - 1][0];
const TEMP_LUT = (() => {
  const lch = TEMP_STOPS.map(([t, c]) => [t, rgbToLch(c)]);
  const out = [];
  for (let t = T_MIN; t <= T_MAX; t += 0.5) {
    let i = 1;
    while (i < lch.length - 1 && t > lch[i][0]) i++;
    const [t0, a] = lch[i - 1], [t1, b] = lch[i];
    const f = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
    let dh = b[2] - a[2];
    if (dh > 180) dh -= 360; else if (dh < -180) dh += 360;
    out.push(`rgb(${lchToRgb([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + dh * f]).join(',')})`);
  }
  return out;
})();
/** Farbe für eine Temperatur in °C */
export function tempColor(c) {
  const i = Math.round((Math.max(T_MIN, Math.min(T_MAX, +c || 0)) - T_MIN) * 2);
  return TEMP_LUT[i];
}
/** Waagerechter CSS-Verlauf von tMinC (links) bis tMaxC (rechts) – Legende passend zur gezeigten Linie */
function tempRangeGradient(tMinC, tMaxC) {
  const n = 10;
  return `linear-gradient(90deg, ${Array.from({ length: n }, (_, i) => `${tempColor(tMinC + ((tMaxC - tMinC) * i) / (n - 1))} ${((i / (n - 1)) * 100).toFixed(1)}%`).join(', ')})`;
}

/** Senkrechter Farbverlauf (userSpace) passend zum Temperaturbereich tMinC..tMaxC */
function tempGradient(id, yTop, yBot, tMaxC, tMinC, opacity = 1) {
  const n = 14;
  let stops = '';
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    stops += `<stop offset="${f.toFixed(2)}" stop-color="${tempColor(tMaxC - (tMaxC - tMinC) * f)}" stop-opacity="${opacity}"/>`;
  }
  return `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${yTop.toFixed(1)}" y2="${yBot.toFixed(1)}">${stops}</linearGradient>`;
}

/**
 * Verlauf Temperatur (Linie, temperaturabhängig eingefärbt) + Niederschlag (Balken: Regen blau, Schnee lila),
 * mit Temperaturachse links (5°-Schritte, dezente waagerechte Hilfslinien) und Niederschlagsachse rechts.
 * Antippen/Wischen zeigt Uhrzeit, Temperatur und Niederschlag der Stunde.
 * opts: { hourly, tz, start, count, firstLabel, band ([u,o] °C je Stunde), now (Jetzt-Strich, Unix-s) }
 */
export function hourChart(el, { hourly, tz, start, count = 25, firstLabel = 'Jetzt', band = null, now = null }) {
  const W = Math.max(260, Math.round(el.clientWidth || 320));
  const H = 162;
  const pad = { l: 30, r: 32, t: 22, b: 24 }; // links Temperatur-, rechts Niederschlagsachse
  const end = Math.min(hourly.time.length, start + count);
  const idx = [];
  for (let i = start; i < end; i++) idx.push(i);
  if (idx.length < 2) { el.innerHTML = ''; return; }

  const tempsC = idx.map((i) => hourly.temp[i]);
  const temps = tempsC.map((v) => (v == null ? null : tempValue(v)));
  const precsMm = idx.map((i) => hourly.precip[i] || 0);
  const snowCm = idx.map((i) => hourly.snow?.[i] || 0);
  // Schneeanteil am Niederschlag: Schneehöhe (cm) ≈ 0,7 × Schmelzwasser (mm)
  const snowShare = precsMm.map((p, k) => (p > 0 ? splitPrecip(p, snowCm[k])[1] / p : 0));
  const valid = temps.filter((v) => v != null);
  const validC = tempsC.filter((v) => v != null);
  if (valid.length < 2) { el.innerHTML = ''; return; } // ohne Temperaturen keine Kurve (statt eines Absturzes)
  // Spannbreite der Modelle (optional, nur im Tagesdetail): [unten, oben] in °C je Stunde
  const bandV = band ? idx.map((_, k) => (band[k] ? band[k].map(tempValue) : null)) : null;
  const bandVals = bandV ? bandV.flat().filter((v) => v != null) : [];
  const tMin = Math.min(...valid, ...bandVals), tMax = Math.max(...valid, ...bandVals);

  // Temperaturachse: immer 5°-Schritte; über dem höchsten und unter dem tiefsten Wert (inkl. Band)
  // steht je noch ein Achsenwert, insgesamt mindestens 4 – fehlende kommen auf die Seite, auf der
  // die Kurve dem Randwert näher ist. Die Achse nutzt die volle Höhe (Kurve und Regenbalken dürfen
  // sich überschneiden).
  const stepT = 5;
  let axTop = Math.floor(tMax / stepT) * stepT + stepT, axBot = Math.ceil(tMin / stepT) * stepT - stepT;
  while ((axTop - axBot) / stepT + 1 < 4) {
    if (tMin - axBot <= axTop - tMax) axBot -= stepT; else axTop += stepT;
  }

  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;
  const x = (k) => pad.l + (k / (idx.length - 1)) * plotW;
  const baseY = pad.t + plotH;
  const pxPerDeg = (baseY - pad.t) / (axTop - axBot);
  const y = (v) => pad.t + (axTop - v) * pxPerDeg;

  // Niederschlagsachse bis 10 mm/h, gestaucht (Wurzel): wenig Regen bleibt sichtbar, Starkregen passt hinein
  const inch = precipUnit() === 'in';
  // Obergrenze wächst mit, wenn eine Stunde mehr bringt (20, 50, 100 mm bzw. 0,8 / 2 / 4 in)
  const maxMm = Math.max(0, ...precsMm);
  const SCALES = inch
    ? [[0.4, [0.02, 0.1, 0.2]], [0.8, [0.05, 0.2, 0.4]], [2, [0.1, 0.5, 1]], [4, [0.2, 1, 2]]]
    : [[10, [0.5, 2, 5]], [20, [1, 5, 10]], [50, [2, 10, 25]], [100, [5, 20, 50]]];
  const [top, tickVals] = SCALES.find(([t]) => (inch ? t * 25.4 : t) >= maxMm) || SCALES[SCALES.length - 1];
  const pTop = inch ? top * 25.4 : top;
  const yP = (mm) => baseY - Math.sqrt(Math.min(1, mm / pTop)) * plotH;
  const pTicks = tickVals.map((v) => [v, String(v).replace('.', ',')]);
  let pAxis = `<text x="${W - pad.r + 9}" y="${(pad.t + 4).toFixed(1)}" class="pt-ax pt-unit">${inch ? 'in' : 'mm'}</text>`;
  for (const [v, lbl] of pTicks) pAxis += `<text x="${W - pad.r + 9}" y="${(yP(inch ? v * 25.4 : v) + 4).toFixed(1)}" class="pt-ax">${lbl}</text>`;
  const bw = Math.max(3, (plotW / idx.length) * 0.56);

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
  const yTop = y(Math.max(...valid)), yBot = y(Math.min(...valid)) + 0.01;

  // Balken: Regen unten, Schnee darüber; abgerundet nur oben und unten
  let bars = '';
  precsMm.forEach((p, k) => {
    if (p <= 0) return;
    const bx = (x(k) - bw / 2).toFixed(1), w = bw.toFixed(1);
    const yt = Math.min(baseY - 1.5, yP(p)), ys = baseY - (baseY - yt) * (1 - snowShare[k]);
    bars += `<clipPath id="${gid}b${k}"><rect x="${bx}" y="${yt.toFixed(1)}" width="${w}" height="${(baseY - yt).toFixed(1)}" rx="1.5"/></clipPath>` +
      `<g data-k="${k}" clip-path="url(#${gid}b${k})">` +
      (snowShare[k] < 1 ? `<rect class="b-rain" x="${bx}" y="${ys.toFixed(1)}" width="${w}" height="${(baseY - ys).toFixed(1)}"/>` : '') +
      (snowShare[k] > 0 ? `<rect class="b-snow" x="${bx}" y="${yt.toFixed(1)}" width="${w}" height="${(ys - yt).toFixed(1)}"/>` : '') + '</g>';
  });

  // Achsbeschriftung alle 3 Stunden
  let ticks = '';
  const step = x(3) - x(0) < 34 ? 6 : 3; // bei schmalen Diagrammen weniger Beschriftungen
  idx.forEach((i, k) => {
    // Zu nah am Anfang? Grobe Vorauswahl; ob der Text wirklich passt, wird nach dem Zeichnen gemessen
    if (k % step !== 0 || (k > 0 && x(k) - pad.l < (firstLabel ? 24 : 14))) return;
    const lbl = k === 0 && firstLabel ? firstLabel : fmtHourShort(hourly.time[i], tz);
    // Alle Beschriftungen mittig unter ihrer Stunde – auch "Jetzt" unter dem Diagrammanfang
    ticks += `<text x="${x(k).toFixed(1)}" y="${H - 7}" text-anchor="middle" class="xt">${lbl}</text>`;
  });

  // Aktuelle Uhrzeit (optional, im Tagesdetail von heute): senkrechter Strich wie beim Antippen
  let nowMark = '';
  if (now != null) {
    const t0 = hourly.time[idx[0]], tN = hourly.time[idx[idx.length - 1]];
    const dt = idx.length > 1 ? (tN - t0) / (idx.length - 1) : 3600;
    // bis zum Ende der letzten Stunde (23:00–24:00): Strich am rechten Rand, nicht verschwunden
    if (now >= t0 && now < tN + dt) {
      const kf = Math.min(idx.length - 1, (now - t0) / dt);
      const k0 = Math.floor(kf), f = kf - k0;
      const v0 = temps[k0], v1 = temps[Math.min(idx.length - 1, k0 + 1)];
      const nx = x(kf).toFixed(1);
      const dot = v0 != null && v1 != null ? `<circle cx="${nx}" cy="${y(v0 + (v1 - v0) * f).toFixed(1)}" r="4"/>` : '';
      nowMark = `<g class="now-mark"><line x1="${nx}" x2="${nx}" y1="${pad.t - 6}" y2="${baseY}"/>${dot}</g>`;
    }
  }

  let yAxis = '';
  for (let v = axTop; v >= axBot; v -= stepT) {
    const yy = y(v).toFixed(1);
    yAxis += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yy}" y2="${yy}" class="ygrid"/>` +
      `<text x="${pad.l - 6}" y="${(+yy + 4).toFixed(1)}" text-anchor="end" class="yt">${v < 0 ? '−' : ''}${Math.abs(v)}°</text>`;
  }

  // Höchst- und Tiefstpunkt markieren
  const kMax = temps.indexOf(Math.max(...valid));
  const kMin = temps.indexOf(Math.min(...valid));
  const mark = (k, above) => {
    const px = x(k), py = y(temps[k]);
    if (!above && py + 17 > baseY - 2) above = true; // unten kein Platz bis zur Zeitachse
    const anchor = px < 24 ? 'start' : px > W - 24 ? 'end' : 'middle';
    return `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.5" class="pt" style="stroke:${tempColor(tempsC[k])}"/>` +
      `<text x="${px.toFixed(1)}" y="${(above ? py - 9 : py + 17).toFixed(1)}" text-anchor="${anchor}" class="val">${fmtTemp(tempsC[k])}</text>`;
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
    <g class="marks">${mark(kMax, true)}${kMin !== kMax ? mark(kMin, false) : ''}</g>
    ${nowMark}
    <g class="cursor" style="display:none"><line y1="${pad.t - 6}" y2="${baseY}"/><circle r="5"/></g>
  </svg><div class="chart-tip" hidden></div>`;

  const svg = el.querySelector('svg');
  dropOverlappingTicks(svg);
  // Legende in derselben Karte (falls vorhanden) zeigt genau den Farbbereich der Linie
  el.parentElement?.style.setProperty('--temp-legend', tempRangeGradient(cMinC, cMaxC));
  // Legende beginnt unter dem Diagrammanfang ("Jetzt"), auch wenn links eine Achse steht
  el.parentElement?.style.setProperty('--chart-inset', `${pad.l - 10}px`);

  // ---- Interaktion: Stunde unter dem Finger/Zeiger anzeigen ----
  const cur = svg.querySelector('.cursor');
  const cl = cur.querySelector('line'), cc = cur.querySelector('circle');
  const tip = el.querySelector('.chart-tip');
  const marks = svg.querySelector('.marks');
  let lastK = -1;
  const showAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    const k = Math.max(0, Math.min(idx.length - 1, Math.round(((clientX - r.left - pad.l) / plotW) * (idx.length - 1))));
    if (k === lastK) return;
    lastK = k;
    const px = x(k);
    cur.style.display = '';
    marks.style.opacity = '0';
    cl.setAttribute('x1', px); cl.setAttribute('x2', px);
    if (temps[k] != null) { cc.setAttribute('cx', px); cc.setAttribute('cy', y(temps[k])); cc.style.fill = tempColor(tempsC[k]); }
    svg.querySelectorAll('.bars g.on').forEach((b) => b.classList.remove('on'));
    svg.querySelector(`.bars g[data-k="${k}"]`)?.classList.add('on');
    const t = k === 0 && firstLabel ? firstLabel : fmtHourShort(hourly.time[idx[k]], tz) + ' Uhr';
    // immer gleich: Menge in mm blau, bei Schnee dahinter die Schneehöhe lila
    const sn = snowCm[k];
    // Schneehöhe immer nennen, wenn der Balken einen Schneeanteil zeigt – auch kleine Mengen („< 0,1 cm“)
    const sv = Math.round((inch ? sn / 2.54 : sn) * 10) / 10;
    const cm = `${sv < 0.1 ? '< 0,1' : '≈ ' + String(sv).replace('.', ',')} ${inch ? 'in' : 'cm'}`;
    tip.innerHTML = `<b>${t}</b> · <span class="tip-temp" style="color:${tempColor(tempsC[k])}">${fmtTemp(tempsC[k])}</span>` +
      (precsMm[k] > 0 ? ` · <span class="tip-rain">${fmtPrecip(precsMm[k])}</span>` : '') +
      (snowShare[k] > 0 ? ` <span class="tip-snow">(${cm} Schnee)</span>` : '');
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.transform = `translateX(${Math.max(0, Math.min(W - tw, px - tw / 2)).toFixed(0)}px)`;
  };
  const hide = () => {
    lastK = -1; cur.style.display = 'none'; tip.hidden = true; marks.style.opacity = '';
    svg.querySelectorAll('.bars g.on').forEach((b) => b.classList.remove('on'));
  };
  // Nach dem Loslassen bzw. Verlassen kehrt die Ansicht nach spätestens 1 s zurück
  const HIDE_MS = 1000;
  let hideTimer = 0;
  const hideSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, HIDE_MS); };
  svg.addEventListener('pointerdown', (e) => { clearTimeout(hideTimer); showAt(e.clientX); });
  svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || e.buttons) { clearTimeout(hideTimer); showAt(e.clientX); } });
  svg.addEventListener('pointerleave', hideSoon);
  svg.addEventListener('pointercancel', hideSoon);
  svg.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') hideSoon(); });
}

/** Entfernt Achsbeschriftungen, die die vorherige (z. B. "Jetzt") überlappen – gemessen an der echten Textbreite */
function dropOverlappingTicks(svg) {
  const GAP = 4;
  const width = (t) => { try { return t.getComputedTextLength() || t.textContent.length * 6; } catch { return t.textContent.length * 6; } };
  let prevEnd = -Infinity;
  for (const t of svg.querySelectorAll('text.xt')) {
    const w = width(t), x = +t.getAttribute('x');
    const a = t.getAttribute('text-anchor');
    const start = a === 'start' ? x : a === 'end' ? x - w : x - w / 2;
    if (start < prevEnd + GAP) { t.remove(); continue; }
    prevEnd = start + w;
  }
}

/** Zeichnet bei Größenänderung neu (gedrosselt per rAF + Breitenvergleich) */
export function autoResize(el, draw) {
  let lastW = el.clientWidth;
  let raf = 0;
  const ro = new ResizeObserver(() => {
    const w = el.clientWidth;
    if (Math.abs(w - lastW) < 2) return;
    lastW = w;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(draw);
  });
  ro.observe(el);
  return () => ro.disconnect();
}

/**
 * Tagesdiagramm der Vorschau: alle Tage ohne Scrollen nebeneinander. Höchst-/Tiefstwert je Tag als
 * Kurven (mit Spannbreite der Modelle), darunter Wetter-Symbol und 1–3 Tropfen.
 * Antippen eines Tages ruft onPick(i).
 */
export function dayChart(el, { daily, tz, onPick, spread = null, days = 14 }) {
  const n = Math.min(days, daily.time.length);
  if (!n) { el.innerHTML = ''; return; }
  const W = Math.round(el.clientWidth || 358);
  const padR = 6, colW = (W - padR) / n;
  const H = 270, top = 62, bandBot = H - 76;
  const tmaxs = daily.tmax.slice(0, n), tmins = daily.tmin.slice(0, n);
  const sp = spread ? spread.slice(0, n) : null;
  const hasSpread = !!sp && sp.some(Boolean);
  const all = [...tmaxs, ...tmins, ...(hasSpread ? sp.filter(Boolean).flatMap((s) => [...s.tmax, ...s.tmin]) : [])]
    .filter((v) => v != null).map(tempValue);
  let hi = Math.max(...all), lo = Math.min(...all);
  if (hi - lo < 6) { const c = (hi + lo) / 2; hi = c + 3; lo = c - 3; }
  const cx = (i) => colW * i + colW / 2;
  const y = (c) => bandBot - ((tempValue(c) - lo) / (hi - lo)) * (bandBot - top);
  const ptsMax = [], ptsMin = [];
  for (let i = 0; i < n; i++) {
    if (tmaxs[i] != null) ptsMax.push([cx(i), y(tmaxs[i])]);
    if (tmins[i] != null) ptsMin.push([cx(i), y(tmins[i])]);
  }
  const gid = 'dk' + ++gradId;
  const cHi = Math.max(...tmaxs.filter((v) => v != null)), cLo = Math.min(...tmins.filter((v) => v != null));
  const dayNum = new Intl.DateTimeFormat('de-DE', { timeZone: tz, day: 'numeric' });
  const is = Math.min(22, colW - 2);

  let cols = '', labels = '', icons = '', drops = '';
  const today = dayKey(Math.floor(Date.now() / 1000), tz);
  for (let i = 0; i < n; i++) {
    const t = daily.time[i] + DAY_MID;
    const x = cx(i);
    cols += `<rect class="dc-hit" data-day="${i}" x="${(colW * i).toFixed(1)}" y="0" width="${colW.toFixed(1)}" height="${H}"/>`;
    labels += `<text x="${x.toFixed(1)}" y="15" class="dc-day${dayKey(t, tz) === today ? ' dc-today' : ''}">${fmtWeekdayShort(t, tz).slice(0, 2)}</text>` +
      `<text x="${x.toFixed(1)}" y="29" class="dc-date">${dayNum.format(new Date(t * 1000))}.</text>`;
    if (tmaxs[i] != null) labels += `<text x="${x.toFixed(1)}" y="${(y(tmaxs[i]) - 7).toFixed(1)}" class="dc-val">${fmtTemp(tmaxs[i])}</text>`;
    if (tmins[i] != null) labels += `<text x="${x.toFixed(1)}" y="${(y(tmins[i]) + 14).toFixed(1)}" class="dc-val dc-min">${fmtTemp(tmins[i])}</text>`;
    icons += `<use href="#wx-${wxIconKey(daily.code[i], true)}" x="${(x - is / 2).toFixed(1)}" y="${H - 52}" width="${is.toFixed(1)}" height="${is.toFixed(1)}"/>`;
    const dc = dayDrops(daily, i);
    // überwiegend Schnee: Flocken statt Tropfen (wie die lila Balken)
    const snowy = splitPrecip(daily.precip[i] || 0, daily.snow?.[i] || 0)[1] > (daily.precip[i] || 0) * SNOW_SHARE;
    const gap = snowy ? 7 : 5.5;
    for (let k = 0; k < dc; k++) {
      const dx = x - ((dc - 1) * gap) / 2 + k * gap;
      drops += snowy
        ? `<path transform="translate(${dx.toFixed(1)} ${H - 18})" d="M0-2.8v5.6M-2.4-1.4l4.8 2.8M-2.4 1.4l4.8-2.8" class="dc-flake"/>`
        : `<path transform="translate(${dx.toFixed(1)} ${H - 22}) scale(.72)" d="M0 0c0 0-3.2 3.8-3.2 5.8a3.2 3.2 0 0 0 6.4 0c0-2-3.2-5.8-3.2-5.8z" class="dc-drop"/>`;
    }
  }
  let spreadBands = '';
  if (hasSpread) {
    for (const key of ['tmax', 'tmin']) {
      const up = [], dn = [];
      for (let i = 0; i < n; i++) { const r = sp[i]?.[key]; if (r) { up.push([cx(i), y(r[1])]); dn.push([cx(i), y(r[0])]); } }
      if (up.length > 1) spreadBands += `<path d="${smoothPath(up)}L${smoothPath(dn.reverse()).slice(1)}Z" fill="url(#${gid})" class="dc-spread"/>`;
    }
  }

  el.innerHTML = `<svg class="day-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Temperaturverlauf der nächsten ${n} Tage">
    <defs>${tempGradient(gid, y(cHi), y(cLo) + 0.01, cHi, cLo)}</defs>
    ${spreadBands}
    <path d="${smoothPath(ptsMax)}" class="dc-line" style="stroke:url(#${gid})"/>
    <path d="${smoothPath(ptsMin)}" class="dc-line" style="stroke:url(#${gid})"/>
    ${labels}${icons}${drops}
    <g class="dc-cols">${cols}</g>
  </svg>`;
  if (onPick) {
    el.querySelector('.dc-cols').addEventListener('click', (e) => {
      const r = e.target.closest('[data-day]');
      if (r) onPick(+r.dataset.day);
    });
  }
}
