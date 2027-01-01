// Ansicht "Vorschau": Diagramm über FORECAST_DAYS Tage, darunter eine Zeile je Tag; Detail-Sheet je Tag.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { wxText, wxIconKey, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { fmtWeekday, fmtWeekdayShort, fmtDateLong, fmtDay, HOUR_S } from './time.js';
import { dayChart, hourChart, autoResize, precipLegend } from './charts.js';
import { tempInk } from './temp-color.js';
import { dayPhrase } from './day-phrase.js';
import { dayStory, rainWord } from './day-story.js';
import { buildDayChart } from './day-build.js';
import { placeKey } from './state.js';
import { daySegments, dayHours, aggregate, dayRain, DAY_MID } from './days.js';
import { openSheet, updateSheetTitle, sheetBody, isSheetOpen } from './sheet.js';
import { cap, esc, placeSubtitle } from './util.js';
import { precipKind, isHeavyCode } from './wx.js';
import { morph } from './morph.js';
import { errorCard, pickPlaceCard, relDay, simpleNote, headActions } from './ui-parts.js';
import { sourceLine } from './credits.js';
import { FORECAST_DAYS } from './config/sources.js';
import { SHOW_POP, MIN_PRECIP, UV_SHOW, MEDIAN_FROM_DAY } from './config/thresholds.js';
import { LEVEL_TEXT, LEVEL_DETAIL, daySpreads, hourBand } from './spread.js';
import { dayTiles, isToday, gustText, mmSpan, moonTime } from './day-tiles.js';
import { openMoon } from './ui-moon.js';
import { daySpan, warnedGust, warningsIn, windWarning } from './warnings.js';
import { dayWarnings, warnName } from './ui-warnings.js';
import { flipTile, resetFlips } from './ui-tiles.js';
import { RAIN_WORDS, SKELETON } from './config/display.js';

let stopResize = null, stopOver = null;
let current = null; // { d: Vorhersage, sp: Modellvergleich, days: Spannen je Tag, pending: Ensemble steht noch aus, lat: Breite des Orts, scene: seine Landschaft, warnings: Warnungen am Ort }
let openDay = null;

/** Diagramm der 14 Tage in der Übersicht (breites Fenster); Tippen öffnet die Tagesansicht. el null: Übersicht verlassen */
export function daysChart(el, { place, spread = null, spreadPending = false, shown = null, scene = null, warnings = [] } = {}) {
  stopOver?.();
  stopOver = null;
  if (!el || !shown) return;
  const days = daySpreads(shown.daily, spread), n = shown.daily.time.length;
  current = { d: shown, sp: spread, days, pending: spreadPending, lat: place?.lat ?? 0, scene, warnings };
  const draw = () => buildDayChart(el, place ? placeKey(place) : 'gps', dayChart(el, { daily: shown.daily, tz: shown.tz, onPick: (i) => showDay(i), spread: days, days: n }));
  draw();
  stopOver = autoResize(el, draw);
  if (openDay != null && isSheetOpen()) showDay(Math.min(openDay, n - 1), true);
}

export function renderForecast(root, { place, fc, error, isGps, spread = null, spreadPending = false, shown = null, scene = null, warnings = [] }) {
  stopResize?.();
  stopResize = null;
  const title = place?.name || (isGps ? 'Aktueller Standort' : 'Vorschau');
  const head = `<header class="large-title large-title-sub">
      <div><h1 id="vorschau-title" class="lt-fit">${fc?.simple ? shown.daily.time.length : FORECAST_DAYS}-Tage-Vorschau</h1><p class="lt-sub">${esc(title)}${place && !isGps && placeSubtitle(place) ? ', ' + esc(placeSubtitle(place)) : ''}</p></div>
      ${headActions(place)}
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
  current = { d, sp: spread, days, pending: spreadPending, lat: place?.lat ?? 0, scene, warnings };
  const n = d.daily.time.length;

  // morph statt innerHTML: Fokus, Scrollstand und Bildschirmleser-Position bleiben beim Neuzeichnen erhalten
  morph(root, head + simpleNote(fc) + `
    <section class="card daychart-card" aria-label="Temperatur und Niederschlag der nächsten ${n} Tage">
      <div class="daychart" id="daychart" data-own="chart"></div>
    </section>
    <section class="card daylist-card" aria-label="Tage im Überblick">
      ${days ? confKey() : ''}
      <ol class="daylist" style="--half:${Math.ceil(n / 2)}">${Array.from({ length: n }, (_, i) => dayRow(d, i, days?.[i], spreadPending && i >= MEDIAN_FROM_DAY, warningsIn(warnings, daySpan(d.daily.time, i)))).join('')}</ol>
    </section>
    ${sourceLine('vorschau', place)}`);

  const chartEl = root.querySelector('#daychart');
  const key = place ? placeKey(place) : 'gps';
  const draw = () => buildDayChart(chartEl, key, dayChart(chartEl, { daily: d.daily, tz: d.tz, onPick: (i) => showDay(i), spread: days, days: n }));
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
const dots = (lv) => { const on = lv === 'hi' ? 3 : lv === 'mid' ? 2 : 1; return `<i aria-hidden="true">${[0, 1, 2].map((k) => `<b${k < on ? ' class="on"' : ''}></b>`).join('')}</i>`; };
const confBadge = (lv, text = '') => `<span class="conf conf-${lv}">${dots(lv)}${esc(text)}</span>`;

const PENDING = 'wird abgeglichen';
/** Was die Punkte in den Zeilen heißen, einmal über der Liste */
const confKey = () => `<p class="conf-key" aria-hidden="true"><span class="ck-t">Vorhersage</span>${Object.entries(LEVEL_TEXT).map(([lv, t]) => confBadge(lv, t)).join('')}</p>`;

/** Eine Zeile der Tagesliste: Tag, Symbol, was der Tag bringt, Regenrisiko mit Sicherheit, Höchst- und Tiefstwert in der Farbe
 *  ihrer Temperatur. pending: Das Ensemble steht noch aus, die Werte dieses Tages ändern sich gleich noch; warns: Warnungen an
 *  diesem Tag, die erste steht in der Zeile */
export function dayRow(d, i, ds, pending, warns = []) {
  const dl = d.daily, t = dl.time[i] + DAY_MID, today = isToday(i), code = dl.code[i];
  const lv = today ? null : ds?.level, name = dayName(d, i), say = dayPhrase(d, i);
  const { kind, shown: risk } = dayRain(d, i), pop = risk != null && Math.round(risk) >= SHOW_POP ? Math.round(risk) : null, mm = dl.left[i].mm;
  const gone = precipKind(dl.precip[i] - mm, dl.snow[i] - dl.left[i].cm);
  const rest = !today || pop != null ? '' : dl.precip[i] >= MIN_PRECIP && mm < MIN_PRECIP ? `Kein ${gone === 'mix' ? 'Niederschlag' : RAIN_WORDS[gone]} mehr` : 'Trocken';
  const second = [pop != null ? `<span class="dr-pop${kind === 'snow' ? ' is-snow' : ''}">${popIcon(kind)}${pop} %</span>` : '',
    pending ? `<span class="conf conf-wait">${PENDING}</span>` : lv ? confBadge(lv) : '', rest].filter(Boolean).join('');
  const date = fmtDateLong(t, d.tz); // beginnt mit dem Wochentag
  const aria = `${date.startsWith(name) ? '' : `${name}, `}${date}: ${say}, ${warns.length ? `Warnung ${warnName(warns[0])}, ` : ''}${U.temp(dl.tmin[i], true)} bis ${U.temp(dl.tmax[i], true)}`
    + (pop != null ? `, Niederschlagsrisiko ${pop} %` : '')
    + (pending ? `, ${PENDING}` : lv && lv !== 'hi' ? `, Vorhersage ${LEVEL_TEXT[lv]}` : '')
    + (mm >= MIN_PRECIP ? `, ${today ? 'noch ' : ''}${U.precip(mm)} Niederschlag` : '') + '. Details öffnen';
  const deg = (v, cls) => `<span class="${cls}"${v == null ? '' : ` style="${tempInk(v)}"`}>${U.temp(v)}</span>`;
  return `<li${i === Math.ceil(dl.time.length / 2) ? ' class="half"' : ''}>
    <button type="button" class="day-row" data-day-row="${i}" aria-label="${esc(aria)}">
      <span class="dr-day"><span class="dr-name">${today ? 'Heute' : esc(fmtWeekdayShort(t, d.tz).slice(0, 2))}</span><span class="dr-date">${fmtDay(t, d.tz)}</span></span>
      ${wxIcon(wxIconKey(code, true), 'wx dr-ic')}
      <span class="dr-text"><span class="dr-say">${esc(say)}</span>${warns.length ? `<span class="dr-warn">${uiIcon('warning')}${esc(warnName(warns[0]))}</span>` : ''}${second ? `<span class="dr-more">${second}</span>` : ''}</span>
      <span class="dr-temps">${deg(dl.tmax[i], 'dr-hi')}${deg(dl.tmin[i], 'dr-lo')}</span>
      ${uiIcon('chevron', 'ui-ic pl-chev')}
    </button>
  </li>`;
}

/** So viele Zeichen Temperaturspanne passen in einen Abschnitt; längere („−17 bis −10 °C“) kleiner */
const RANGE_FITS = 12;

/** Ein Tagesabschnitt im Tagesdetail; day: Index des Tages, range: Spanne der Modelle, warned: Böe, vor der der DWD in dieser Zeit warnt */
function segCell(s, day, range = null, warned = null) {
  const a = s.agg;
  if (!a) return `<span class="seg-cell empty"></span>`;
  const temp = s.key === 'night' ? a.tmin : a.tmax;
  const showRain = (a.pop != null && a.pop >= SHOW_POP) || a.precip >= MIN_PRECIP;
  const kind = precipKind(a.precip, a.snow, a.code, a.tmean);
  const dayTime = s.key === 'morning' || s.key === 'afternoon';
  const span = range ? U.tempRange(range[0], range[1]) : '';
  const uv = dayTime && a.uv != null && U.uvIndex(a.uv) >= UV_SHOW ? U.uvIndex(a.uv) : null;
  return `<span class="seg-cell">
    <span class="sc-label">${s.label}</span>
    ${wxIcon(wxIconKey(a.code, s.key === 'night' ? false : a.isDay), 'wx sc-icon')}
    <span class="sc-temp">${U.temp(temp)}</span>
    ${span ? `<span class="sc-range${span.length > RANGE_FITS ? ' is-long' : ''}">${span}</span>` : ''}
    <span class="sc-rain${kind === 'snow' ? ' is-snow' : ''}">${showRain ? `${popIcon(kind)}${a.pop != null ? Math.round(a.pop) + ' %' : ''}` : ''}</span>
    <span class="sc-mm">${a.precip >= MIN_PRECIP ? U.precip(a.precip) : '–'}</span>
    <span class="sc-wind">${windArrow(a.windDir)}${U.wind(a.wind, false)}<small> ${U.windUnit()}</small></span>
    <span class="sc-gust">Böen ${warned > (a.gust ?? 0) ? U.wind(warned, false) : gustText(day, a.gust, a.wind, false)}</span>
    <span class="sc-uv">${uv != null ? `<i class="uv-badge ${U.uvLevel(uv).cls}">UV ${uv}</i>` : ''}</span>
  </span>`;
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
  if (!refresh) resetFlips('d-'); // jeder Tag beginnt mit den Vorderseiten
  openDay = i;
  const t = d.daily.time[i] + DAY_MID;
  const title = `${dayName(d, i)}, ${fmtDateLong(t, d.tz).replace(/^[^,]+, /, '')}`;
  const extra = `
    <button type="button" class="icon-btn" data-nav="-1" aria-label="Vorheriger Tag" ${i === 0 ? 'disabled' : ''}>${uiIcon('chevron', 'ui-ic rot180')}</button>
    <button type="button" class="icon-btn" data-nav="1" aria-label="Nächster Tag" ${i === n - 1 ? 'disabled' : ''}>${uiIcon('chevron')}</button>`;
  const render = (body) => renderDayBody(body, d, i, current.sp, current.days?.[i] || null);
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

/** Satz unter dem Verlauf, wenn der Regen des Tages wahrscheinlich ist, aber keine seiner Stunden für sich (daily.timeOpen) */
function openNote(d, i) {
  if (!d.daily.timeOpen[i]) return '';
  const { rain, night } = dayStory(d, i), what = rain && rainWord({ ...rain.all, heavy: false });
  return what ? `<p class="chart-note">${night ? 'Nachts ' : ''}${night ? what : cap(what)} wahrscheinlich, Uhrzeit unsicher</p>` : '';
}

/** Spannen des Tages: Höchst- und Tiefstwert, an Regentagen darunter die Menge – immer samt dem angezeigten Wert */
function daySpans(dl, i, ds) {
  const rain = ds.rain ? `<span>Niederschlag ${isToday(i) ? 'am ganzen Tag ' : ''}${mmSpan(ds.rain)}</span>` : '';
  return `<span>Höchstwert ${U.tempRange(ds.tmax[0], ds.tmax[1])} · Tiefstwert ${U.tempRange(ds.tmin[0], ds.tmin[1])}</span>${rain}`;
}

function renderDayBody(body, d, i, sp = null, ds = null) {
  stopSheetResize?.();
  const dl = d.daily;
  const tz = d.tz;
  const day = dayHours(d)[i];
  const idx = day.hours.map((x) => x.i);
  const agg = aggregate(d, idx) || {};
  const segs = daySegments(d, i), story = dayStory(d, i);
  const code = dl.code[i];
  const span = daySpan(dl.time, i), warned = warningsIn(current.warnings, span), warns = dayWarnings(warned, span, isToday(i), tz);
  const waiting = current.pending && i >= MEDIAN_FROM_DAY;
  const spreadNote = waiting ? `<p class="unc-note"><span class="conf conf-wait">Vorhersage ${PENDING}</span></p>` : ds ? `<p class="unc-note"><span class="unc-head">${confBadge(ds.level, LEVEL_DETAIL[ds.level])}</span>${daySpans(dl, i, ds)}</p>` : '';

  body.innerHTML = `
    <div class="day-hero ${skyClass(code, true)}">
      ${wxIcon(wxIconKey(code, true), 'wx wx-day', wxText(code))}
      <div>
        <p class="dh-temps"><span>${U.temp(dl.tmax[i])}</span><span class="dh-slash">/</span><span>${U.temp(dl.tmin[i])}</span></p>
        <p class="dh-cond">${esc(wxText(code))}${story.strong && !isHeavyCode(code) ? ` · ${RAIN_WORDS.heavy}` : ''}${story.maybe ? ' · Gewitter möglich' : ''}</p>
      </div>
    </div>
    ${spreadNote}
    ${warns ? `<div class="day-warns">${warns}</div>` : ''}

    <div class="seg-grid">${segs.map((s) => segCell(s, i, ds ? segRange(d, sp, ds, s) : null, s.idx.length ? warnedGust(warningsIn(warned, [d.hourly.time[s.idx[0]], d.hourly.time[s.idx.at(-1)] + HOUR_S])) : null)).join('')}</div>

    <section class="card sheet-card legend-host">
      <h3 class="card-title">Stündlicher Verlauf</h3>
      <div class="chart" id="daychart24" role="img" aria-label="Temperatur und Niederschlag im Tagesverlauf"></div>
      <div class="legend legend-row" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, idx[0], idx.length)}
        ${ds ? '<span><i class="lg-spread"></i>Unsicherheit</span>' : ''}
      </div>
      ${openNote(d, i)}
    </section>

    ${dayTiles(d, i, { idx, agg, segs, ds, lat: current.lat, scene: current.scene, now: Date.now() / 1000, storm: windWarning(warned) })}`;

  body.onclick = (e) => {
    const flip = e.target.closest('.flip-btn');
    if (flip) { flipTile(flip.parentElement); return; }
    const moon = e.target.closest('[data-moon]');
    if (moon) openMoon(moon, { tz, lat: current.lat, from: moonTime(d, i) });
  };
  const chartEl = body.querySelector('#daychart24');
  if (idx.length > 1) {
    const band = hourBand(d.hourly, idx, sp, ds);
    const draw = () => hourChart(chartEl, { hourly: d.hourly, tz, start: idx[0], count: idx.length, band, now: Date.now() / 1000 });
    requestAnimationFrame(draw);
    stopSheetResize = autoResize(chartEl, draw);
  }
  requestAnimationFrame(() => fitTiles(body));
}
