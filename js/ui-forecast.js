// Ansicht "Vorschau": Diagramm über FORECAST_DAYS Tage + Tagesliste mit vier Abschnitten; Detail-Sheet je Tag.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { wxText, wxIconKey, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { fmtWeekday, fmtDateLong, fmtTime, fmtHM } from './time.js';
import { dayChart, hourChart, autoResize, precipLegend } from './charts.js';
import { SEGMENTS, daySegments, dayHours, aggregate, DAY_MID } from './days.js';
import { openSheet, updateSheetTitle, sheetBody, isSheetOpen } from './sheet.js';
import { esc, placeSubtitle } from './util.js';
import { precipKind } from './wx.js';
import { daySunshine } from './sun.js';
import { morph } from './morph.js';
import { tile as partTile, errorCard, pickPlaceCard, relDay } from './ui-parts.js';
import { FORECAST_DAYS } from './config/sources.js';
import { SHOW_PRECIP, SHOW_POP, MIN_PRECIP, UV_SHOW, UV_LEVEL, MEDIAN_FROM_DAY } from './config/thresholds.js';
import { LEVEL_TEXT, LEVEL_DETAIL, daySpreads, hourBand } from './spread.js';
import { SKELETON } from './config/display.js';

let stopResize = null;
let current = null; // { d: Vorhersage, sp: Modellvergleich, days: Spannen je Tag, sunObs: gemessener Sonnenschein }
let openDay = null;

export function renderForecast(root, { place, fc, error, isGps, spread = null, shown = null, sunObs = null }) {
  stopResize?.();
  stopResize = null;
  const title = place?.name || (isGps ? 'Aktueller Standort' : 'Vorschau');
  const head = `<header class="large-title large-title-sub">
      <div><h1 id="vorschau-title">${FORECAST_DAYS}-Tage-Vorschau</h1><p class="lt-sub">${esc(title)}${place && !isGps && placeSubtitle(place) ? ', ' + esc(placeSubtitle(place)) : ''}</p></div>
    </header>`;
  if (!place && !isGps) {
    morph(root, head + pickPlaceCard());
    return;
  }
  if (!fc) {
    morph(root, head + (error
      ? errorCard(error)
      : `<section class="card"><div class="sk sk-chart sk-day-chart"></div></section><section class="card">${`<div class="sk sk-text" style="display:block;height:${SKELETON.dayRowPx}px;margin:${SKELETON.dayRowGapPx}px 0"></div>`.repeat(SKELETON.dayRows)}</section>`));
    return;
  }
  // Dieselben Daten wie Heute und die berechneten Hinweise (js/view-data.js): „Heute“ mit Radarabgleich,
  // ab Tag MEDIAN_FROM_DAY Median der Modelle statt eines einzelnen Modells
  const d = shown;
  const days = daySpreads(d.daily, spread);
  current = { d, sp: spread, days, sunObs };
  const n = d.daily.time.length;

  // morph statt innerHTML: Fokus, Scrollstand und Bildschirmleser-Position bleiben beim Neuzeichnen erhalten
  morph(root, head + `
    <section class="card daychart-card" aria-label="Temperatur und Niederschlag der nächsten ${n} Tage">
      <div class="daychart" id="daychart" data-own="chart"></div>
    </section>
    <section class="card daylist-card" aria-label="Tage im Überblick">
      <div class="seg-head" aria-hidden="true">${SEGMENTS.map((s) => `<span>${s.label}</span>`).join('')}</div>
      <ol class="daylist">${Array.from({ length: n }, (_, i) => dayRow(d, i, days?.[i])).join('')}</ol>
    </section>`);

  const chartEl = root.querySelector('#daychart');
  const draw = () => dayChart(chartEl, { daily: d.daily, tz: d.tz, onPick: (i) => showDay(i), spread: days, days: n });
  draw();
  stopResize = autoResize(chartEl, draw);

  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day-row]');
      if (b) showDay(+b.dataset.dayRow);
    });
  }
  // offenes Sheet mit neuen Daten aktualisieren
  if (openDay != null && isSheetOpen()) showDay(Math.min(openDay, n - 1), true);
}

/** „Heute“ / „Morgen“ nach dem Datum in Ortszeit (auch wenn die App über Mitternacht offen bleibt), sonst Wochentag */
function dayName(d, i) {
  const t = d.daily.time[i] + DAY_MID;
  return relDay(t, d.tz, fmtWeekday);
}

/** Einigkeit der Modelle als drei Punkte (●●● sicher … ●○○ unsicher) */
function confBadge(lv, text) {
  const on = lv === 'hi' ? 3 : lv === 'mid' ? 2 : 1;
  return `<span class="conf conf-${lv}"><i aria-hidden="true">${[0, 1, 2].map((k) => `<b${k < on ? ' class="on"' : ''}></b>`).join('')}</i>${esc(text)}</span>`;
}

function dayRow(d, i, ds) {
  const t = d.daily.time[i] + DAY_MID;
  const segs = daySegments(d, i);
  const lv = ds?.level;
  const aria = `${dayName(d, i)}, ${fmtDateLong(t, d.tz)}: ${wxText(d.daily.code[i])}, ${U.temp(d.daily.tmin[i], true)} bis ${U.temp(d.daily.tmax[i], true)}` +
    (lv && lv !== 'hi' ? `, Vorhersage ${LEVEL_TEXT[lv]}` : '') +
    (d.daily.precip[i] >= SHOW_PRECIP ? `, ${U.precip(d.daily.precip[i])} Niederschlag` : '') + '. Details öffnen';
  return `<li>
    <button type="button" class="day-row" data-day-row="${i}" aria-label="${esc(aria)}">
      <span class="dr-day"><span class="dr-name">${esc(dayName(d, i))}</span><span class="dr-date">${fmtDateLong(t, d.tz).replace(/^[^,]+, /, '')}</span>${lv && lv !== 'hi' ? confBadge(lv, LEVEL_TEXT[lv]) : ''}</span>
      ${segs.map((s) => segCell(s)).join('')}
    </button>
  </li>`;
}

function segCell(s, full = false, range = null) {
  const a = s.agg;
  if (!a) return `<span class="seg-cell empty"></span>`;
  const temp = s.key === 'night' ? a.tmin : a.tmax;
  const showRain = (a.pop != null && a.pop >= SHOW_POP) || a.precip >= SHOW_PRECIP;
  const kind = precipKind(a.precip, a.snow, a.code, a.tmean);
  const dayTime = s.key === 'morning' || s.key === 'afternoon';
  const uv = dayTime && a.uv != null && a.uv >= UV_SHOW ? Math.round(a.uv) : null;
  return `<span class="seg-cell${s.past && !full ? ' past' : ''}">
    ${full ? `<span class="sc-label">${s.label}</span>` : ''}
    ${wxIcon(wxIconKey(a.code, s.key === 'night' ? false : a.isDay), 'wx sc-icon')}
    <span class="sc-temp">${U.temp(temp)}</span>
    ${range ? `<span class="sc-range">${U.tempRange(range[0], range[1])}</span>` : ''}
    <span class="sc-rain${kind === 'snow' ? ' is-snow' : ''}">${showRain ? `${popIcon(kind)}${a.pop != null ? Math.round(a.pop) + ' %' : ''}` : ''}</span>
    ${full ? `<span class="sc-mm">${a.precip >= MIN_PRECIP ? U.precip(a.precip) : '–'}</span>` : ''}
    <span class="sc-wind">${windArrow(a.windDir)}${U.wind(a.wind, false)}<small> ${U.windUnit()}</small></span>
    ${full ? `<span class="sc-gust">Böen ${U.wind(a.gust, false)}</span>` : ''}
    <span class="sc-uv">${uv != null ? `<i class="uv-badge ${U.uvLevel(uv).cls}">UV ${uv}</i>` : ''}</span>
  </span>`;
}

/** Niederschlagskachel im Tagesdetail: Menge, klein daneben die Stunden mit Niederschlag („6 mm / 3 Std.“) */
function precipBig(dl, i, mm) {
  const h = dl.precipHours[i];
  return `${U.precip(mm)}${h > 0 ? ` <span class="tile-sub">/ ${U.fmtNum(h)}\u00a0Std.</span>` : ''}`;
}
/** Fußtext: „Risiko: 80 %“, bei Schnee „· 1,5 cm Schnee“ (Zahl und Einheit nicht getrennt) */
function precipFoot(dl, i) {
  const parts = [];
  if (dl.popMax[i] != null) parts.push(`Risiko:${NB}${Math.round(dl.popMax[i])}${NB}%`);
  if ((dl.snow[i] || 0) > 0) parts.push(`${U.fmtNum(dl.snow[i], 1)}${NB}cm${NB}Schnee`);
  return parts.join(' · ');
}

function windArrow(dir) {
  if (dir == null) return '';
  const rot = (dir + 180) % 360;
  return `<svg class="w-arrow" viewBox="0 0 16 16" aria-hidden="true"><path transform="rotate(${rot.toFixed(0)} 8 8)" d="M8 1.5 12.5 13 8 10.4 3.5 13Z"/></svg>`;
}

// ---------------- Detail-Sheet ----------------

function showDay(i, refresh = false) {
  const d = current?.d;
  if (!d) return;
  const n = d.daily.time.length;
  i = Math.max(0, Math.min(n - 1, i));
  const wasDay = openDay != null && isSheetOpen();
  openDay = i;
  const t = d.daily.time[i] + DAY_MID;
  const title = `${dayName(d, i)}, ${fmtDateLong(t, d.tz).replace(/^[^,]+, /, '')}`;
  const extra = `
    <button type="button" class="icon-btn" data-nav="-1" aria-label="Vorheriger Tag" ${i === 0 ? 'disabled' : ''}>${uiIcon('chevron', 'ui-ic rot180')}</button>
    <button type="button" class="icon-btn" data-nav="1" aria-label="Nächster Tag" ${i === n - 1 ? 'disabled' : ''}>${uiIcon('chevron')}</button>`;
  const render = (body) => renderDayBody(body, d, i, current.sp, current.days?.[i] || null, current.sunObs);
  if (wasDay || (refresh && isSheetOpen())) {
    updateSheetTitle(title, extra);
    const body = sheetBody();
    render(body);
  } else {
    openSheet({
      title, extra, render, onClose: () => { openDay = null; },
      // seitlich wischen: nächster / vorheriger Tag
      onSwipe: (dir) => {
        const j = (openDay ?? i) + dir;
        if (!current?.d || j < 0 || j >= current.d.daily.time.length) return false;
        showDay(j);
        return true;
      },
    });
  }
  const sheet = document.querySelector('.sheet');
  if (sheet && !sheet.dataset.navWired) {
    sheet.dataset.navWired = '1';
    sheet.addEventListener('click', (e) => {
      const b = e.target.closest('[data-nav]');
      if (!b || openDay == null) return;
      const dir = b.dataset.nav;
      showDay(openDay + +dir);
      // Fokus auf dem (neu gerenderten) Knopf halten; am Rand auf den anderen
      const nb = sheet.querySelector(`[data-nav="${dir}"]:not([disabled])`) || sheet.querySelector('[data-nav]:not([disabled])');
      nb?.focus({ preventScroll: true });
    });
  }
}

let stopSheetResize = null;

/** Spanne der Modelle für ein Tagesviertel: Nacht = Tiefstwert, sonst Höchstwert */
function segRange(d, sp, ds, seg) {
  const rs = (hourBand(d.hourly, seg.idx, sp, ds) || []).filter(Boolean);
  if (!rs.length) return null;
  const f = seg.key === 'night' ? Math.min : Math.max;
  return [f(...rs.map((r) => r[0])), f(...rs.map((r) => r[1]))];
}

const NB = '\u00a0';
const pct = (share) => `${Math.round(share * 100)}${NB}%`;
/** Spanne zweier Mengen: „1,2 bis 6,6 mm“, gleich gerundet nur ein Wert */
const mmSpan = ([lo, hi]) => (U.precip(lo, false) === U.precip(hi, false) ? U.precip(hi) : `${U.precip(lo, false)} bis ${U.precip(hi)}`);

/**
 * Niederschlag in den Modellen, immer als „Niederschlag“ (ob Regen oder Schnee, zeigen Symbol, Abschnitte und
 * Stundenverlauf – so widerspricht die Zeile nie dem Tagessymbol):
 *  - Ensemble: „Niederschlag 60 % · in 4 von 5 Modellen · 0,4 bis 6 mm“ (Anteil der Läufe ab ENSEMBLE.wetMm, Modelle
 *    mit mindestens ENSEMBLE.minShare nassen Läufen, Spanne der Mengen dieser Läufe; unter der Schwelle „in einzelnen Läufen“)
 *  - einzelne Modelle: „Niederschlag in 3 von 7 Modellen · 1,2 bis 6,6 mm“
 */
function modelRain(ds) {
  if (!ds?.n) return '';
  const who = (k) => (k === ds.n ? `in allen ${ds.n} Modellen` : `in ${k} von ${ds.n} Modellen`);
  const e = ds.ens;
  if (e) {
    if (!e.wetSpan) return '<span>in keinem Modell Niederschlag</span>';
    return `<span>Niederschlag ${pct(e.p)} · ${e.wetModels ? who(e.wetModels) : 'in einzelnen Läufen'} · ${mmSpan(e.wetSpan)}</span>`;
  }
  if (!ds.wetN) return '<span>in keinem Modell Niederschlag</span>';
  return `<span>Niederschlag ${who(ds.wetN)} · ${mmSpan(ds.wetMm)}</span>`;
}

/** Hinweis ab MEDIAN_FROM_DAY: Die Temperatur ist der Median der Modelle bzw. Läufe (js/spread.js: blendForecast) */
function medianChip(i, ds) {
  if (i < MEDIAN_FROM_DAY || !ds || ds.carried || ds.mid?.tmax == null || ds.mid?.tmin == null) return '';
  const [full, short] = ds.ens
    ? [`Temperatur: gewichteter Median aus ${ds.runs} Läufen von ${ds.nT} Wettermodellen`, `Median${NB}·${NB}${ds.runs}${NB}Läufe`]
    : [`Temperatur: Median aus ${ds.nT} Wettermodellen`, 'als Median'];
  // sichtbar kurz, vorgelesen und beim Darüberfahren vollständig
  return `<span class="median-chip" title="${full}">${uiIcon('thermo', 'ui-ic thermo-ic')}<span aria-hidden="true">${short}</span><span class="sr-only">${full}</span></span>`;
}

/**
 * Niederschlagskachel. Ab MEDIAN_FROM_DAY mit Ensemble: an einem trockenen Tag das Risiko groß und „wenn, dann …“
 * (die Menge der nassen Läufe), sonst die Menge und dazu Risiko und Spanne.
 */
function precipTile(dl, i, mm, ds) {
  const e = i >= MEDIAN_FROM_DAY ? ds?.ens : null;
  if (e && !(mm >= SHOW_PRECIP)) {
    return [`${pct(e.p)} <span class="tile-sub">Risiko</span>`, e.wetSpan ? `wenn, dann ${mmSpan(e.wetSpan)}` : ''];
  }
  const foot = precipFoot(dl, i);
  return [precipBig(dl, i, mm), e?.wetSpan ? `${foot} · ${mmSpan(e.wetSpan)}` : foot];
}

function renderDayBody(body, d, i, sp = null, ds = null, sunObs = null) {
  stopSheetResize?.();
  const dl = d.daily;
  const tz = d.tz;
  const day = dayHours(d)[i];
  const idx = day.hours.map((x) => x.i);
  const agg = aggregate(d, idx) || {};
  const segs = daySegments(d, i);
  const code = dl.code[i];
  const spreadNote = ds ? `<p class="unc-note"><span class="unc-head">${confBadge(ds.level, LEVEL_DETAIL[ds.level])}${medianChip(i, ds)}</span><span>Höchstwert ${U.tempRange(ds.tmax[0], ds.tmax[1])} · Tiefstwert ${U.tempRange(ds.tmin[0], ds.tmin[1])}</span>${modelRain(ds)}</p>` : '';
  const tile = (title, value, foot) => partTile(title, value, foot || null, { scope: 'd' });
  // wie die Sonnenkachel in „Heute“: vergangene Stunden von heute gemessen (DWD), sonst Vorhersage
  const sunshine = daySunshine(d, i, sunObs);

  body.innerHTML = `
    <div class="day-hero ${skyClass(code, true)}">
      ${wxIcon(wxIconKey(code, true), 'wx wx-day', wxText(code))}
      <div>
        <p class="dh-temps"><span>${U.temp(dl.tmax[i])}</span><span class="dh-slash">/</span><span>${U.temp(dl.tmin[i])}</span></p>
        <p class="dh-cond">${esc(wxText(code))}</p>
      </div>
    </div>
    ${spreadNote}

    <div class="seg-grid">${segs.map((s) => segCell(s, true, ds ? segRange(d, sp, ds, s) : null)).join('')}</div>

    <section class="card sheet-card legend-host">
      <h3 class="card-title">Stündlicher Verlauf</h3>
      <div class="chart" id="daychart24" role="img" aria-label="Temperatur und Niederschlag im Tagesverlauf"></div>
      <div class="legend legend-row" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, idx[0], idx.length)}
        ${ds ? '<span><i class="lg-spread"></i>Unsicherheit</span>' : ''}
      </div>
    </section>

    <div class="tiles">
      ${tile('Temperatur', `${U.temp(dl.tmax[i])} <span class="tile-sub">/ ${U.temp(dl.tmin[i])}</span>`, `Gefühlt ${U.temp(dl.feelsMax[i])} / ${U.temp(dl.feelsMin[i])}`)}
      ${tile('Niederschlag', ...precipTile(dl, i, dl.precip[i] ?? agg.precip, ds))}
      ${tile('Wind', `${U.wind(dl.windMax[i] ?? agg.wind, false)} <span class="tile-sub">${U.windUnit()}</span>`, `Böen ${U.wind(dl.gustMax[i] ?? agg.gust)}${dl.windDir[i] != null ? ` · ${windArrow(dl.windDir[i])} ${U.compass(dl.windDir[i])}` : ''}`)}
      <section class="tile"><h3 class="tile-title">UV-Index</h3>
        <p class="tile-big">${dl.uvMax[i] != null ? U.fmtNum(Math.round(dl.uvMax[i])) : '–'}</p>
        ${dl.uvMax[i] != null ? `<div class="uv-bar" aria-hidden="true"><i style="left:${Math.min(100, (dl.uvMax[i] / UV_LEVEL.extreme) * 100).toFixed(0)}%"></i></div>` : ''}
        <p class="tile-foot">${dl.uvMax[i] != null ? U.uvLevel(dl.uvMax[i]).label : ''}</p></section>
      ${tile('Luftdruck', U.pressure(agg.pressure), 'Tagesmittel')}
      ${tile('Luftfeuchtigkeit', U.percent(agg.rh), 'Tagesmittel')}
      ${tile('Bewölkung', U.percent(agg.cloud), 'Tagesmittel')}
      ${tile('Sonne', `${dl.sunrise[i] ? fmtTime(dl.sunrise[i], tz) : '–'} <span class="tile-sub">/ ${dl.sunset[i] ? fmtTime(dl.sunset[i], tz) : '–'}</span>`, sunshine != null ? `${fmtHM(sunshine)} Sonnenstunden` : '')}
    </div>`;

  const chartEl = body.querySelector('#daychart24');
  if (idx.length > 1) {
    const band = hourBand(d.hourly, idx, sp, ds);
    const draw = () => hourChart(chartEl, { hourly: d.hourly, tz, start: idx[0], count: idx.length, firstLabel: null, band, now: Date.now() / 1000 });
    requestAnimationFrame(draw);
    stopSheetResize = autoResize(chartEl, draw);
  }
  requestAnimationFrame(() => fitTiles(body));
}
