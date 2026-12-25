// Ansicht "Heute": aktueller Zustand, 24-Stunden-Leiste, Verlaufsdiagramm, Detailkacheln.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { wxText, wxIconKey, skyClass, WMO } from './weathercodes.js';
import * as U from './units.js';
import { canInstall, standalone } from './install.js';
import { shareIconKey } from './share.js';
import { LOGO_MARK } from './logo-mark.js';
import { heroFx, precipFx, swayStyle } from './fx.js';
import { sunArc, compassRose } from './dials.js';
import { HOUR_COUNT, SKELETON, RAIN_BARS, PRECIP_SUM_H } from './config/display.js';
import { fmtHour, fmtTime, fmtHM, fmtAgo } from './time.js';
import { hourChart, autoResize, precipLegend } from './charts.js';
import { esc, placeSubtitle } from './util.js';
import { morph } from './morph.js';
import { dayText, dayRange } from './day-text.js';
import { moonTile, openMoon } from './ui-moon.js';
import { readTiles, tileSpans, tileColumns, tileOf, isDefaultOrder } from './tiles.js';
import { editingTiles, watchHold, tileHint } from './tiles-edit.js';
import { isWide, TILE_COLS } from './wide.js';
import { tile, errorCard, simpleNote } from './ui-parts.js';
import { sourceLine } from './credits.js';
import { errorText } from './api.js';
import { precipKind, isPrecipCode } from './wx.js';
import { maybeStorm, todayIndex } from './days.js';
import { PRESSURE_TREND, SKY_GLOW_MIN, TWILIGHT_MIN, UV_LEVEL, RADAR_SPAN_MIN } from './config/thresholds.js';
import { warningBanner } from './ui-warnings.js';
import { rainText, barHeight } from './rain-soon.js';
import { pollenSelection, POLLEN_LEVELS } from './air.js';
import { sunDay, sunRuns } from './sun.js';
import { getSettings, placeKey } from './state.js';
import { frozen } from './config/freeze.js';

// Aktualisieren-Knopf, sobald eine Maus/ein Trackpad da ist (auch Laptops mit Touchscreen); reine Touch-Geräte
// aktualisieren per Herunterziehen (ptr.js)
const finePointer = () => matchMedia('(any-pointer: fine)').matches;

let stopResize = null;
// Scrollstand der Stundenleiste: Heute wird jede Minute und bei jedem nachgeladenen Datensatz neu gezeichnet,
// die Leiste soll dabei nicht an den Anfang springen (nur bei einem anderen Ort)
const stripPos = { place: null, left: 0, el: null }; // el: die Leiste, für die left gilt

/** layout: 'heute' oder (nur im breiten Fenster) 'uebersicht' – beide zeigen Kopf und Stunden an derselben Stelle */
export function renderToday(root, ctx, layout = 'heute') {
  if (editingTiles()) return; // beim Sortieren steht dort js/tiles-edit.js
  stopResize?.();
  stopResize = null;
  const { place, fc, loading, error, isGps, isFav } = ctx;

  if (!place && !isGps) {
    morph(root, `
      <div class="empty-state">
        ${LOGO_MARK}
        <h1>Willkommen bei Rainbow Radar</h1>
        <p>Wähle einen Ort, um das Wetter zu sehen.</p>
        <button type="button" class="btn btn-primary" data-action="goto-places">Ort suchen</button>
      </div>`);
    return;
  }

  const title = place?.name || (isGps ? 'Aktueller Standort' : '');
  // Ortszeit wie in der Favoritenliste („Orte“)
  // (die Uhrzeit bleibt immer sichtbar, gekürzt wird nur der Text davor)
  const clock = fc?.data?.tz ? `<span class="loc-time">&nbsp;· ${fmtTime(Math.floor(Date.now() / 1000), fc.data.tz)}</span>` : '';
  const sub = `<span class="loc-sub-t">${isGps
    ? `${uiIcon('location-fill', 'ui-ic ui-ic-inline')} Mein Standort${place && placeSubtitle(place) ? ' · ' + esc(placeSubtitle(place)) : ''}`
    : esc(placeSubtitle(place))}</span>${clock}`;

  const header = `
    <header class="loc-header">
      <button type="button" class="loc-name" data-action="fav-menu" aria-haspopup="menu" aria-label="Ort wechseln, aktuell ${esc(title)}">
        <span class="loc-line"><h1 id="today-title">${esc(title)}</h1><span class="loc-chev" aria-hidden="true">${uiIcon('chevron')}</span></span>
        <span class="loc-sub">${sub}</span>
      </button>
      <div class="hdr-actions">
        ${canInstall() ? `<button type="button" class="install-pill" data-action="install" aria-label="App installieren">${uiIcon('install', 'ui-ic')}<span aria-hidden="true">Installieren</span></button>` : ''}
        ${place ? `<button type="button" class="icon-btn" data-action="toggle-fav" aria-pressed="${isFav}" aria-label="${isFav ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'}">${uiIcon(isFav ? 'star-fill' : 'star')}</button>` : ''}
        ${standalone() ? `<button type="button" class="icon-btn" data-action="share" aria-label="App teilen">${uiIcon(shareIconKey())}</button>` : ''}
        ${!finePointer() ? '' : `<button type="button" class="icon-btn ${loading ? 'spinning' : ''}" data-action="refresh" aria-label="Aktualisieren" ${loading ? 'aria-busy="true"' : ''}>${uiIcon('refresh')}</button>`}
      </div>
    </header>
    <div id="warn-slot"></div>`;

  if (!fc) {
    if (error) {
      morph(root, header + errorCard(error));
    } else {
      morph(root, header + skeleton());
    }
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  // Radar-Hochrechnung am Ort, abgeglichen mit dem Modell: „jetzt“ (wie in der Favoritenliste), „Jetzt“ und die
  // nächste Stunde (Menge, Regenrisiko, Symbol) – dieselben Daten zeigt die Vorschau (js/view-data.js)
  const { data: d, p: rainP } = ctx.today;
  const c = d.current;
  const tz = d.tz;
  const iconKey = wxIconKey(c.code, c.isDay);
  const cond = wxText(c.code, c.isDay);
  const todayIdx = todayIndex(d, c.time);

  const status = statusLine(fc, error);

  // anderer Ort: Stundenleiste von vorn („Jetzt“), keine Stunde aufgeklappt. Leiste neu anlegen statt zurücksetzen:
  // „Heute“ ist beim Ortswechsel noch ausgeblendet, beim Einblenden stellt der Browser sonst ihren alten Stand her
  const stripKey = place ? placeKey(place) : '';
  if (stripPos.place !== stripKey) {
    Object.assign(stripPos, { place: stripKey, left: 0 });
    openHour = null;
    root.querySelector('.hourly')?.remove();
  }

  const wide = isWide(), over = wide && layout === 'uebersicht';
  const saved = readTiles();
  const html = {
    hours: `<section class="card h24-card" aria-label="Nächste ${HOUR_COUNT - 1} Stunden">
      ${rainBlock(rainP, tz, c.code, wide && !isPrecipCode(c.code))}
      <ol class="hourly" tabindex="0" aria-label="Stündliche Vorhersage, horizontal scrollbar">${hourlyItems(d)}</ol>
      <div class="hour-detail" id="hour-detail" data-own="detail" aria-live="polite" hidden></div>
    </section>`,
    chart: `<section class="card" aria-labelledby="chart-title">
      <h2 class="card-title" id="chart-title">Temperatur &amp; Niederschlag</h2>
      <div class="chart" id="chart24" data-own="chart" role="img" aria-label="${esc(chartLabel(d))}"></div>
      <div class="legend" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, d.hourIndex, HOUR_COUNT)}
      </div>
    </section>`,
    sun: sunTile(d, todayIdx, nowSec),
    wind: windTile(c),
    ...smallTiles(d, todayIdx, ctx.air),
    moon: moonTile(tz, place?.lat ?? 0),
  };
  const ids = saved.order.filter((id) => html[id] && !saved.hidden.includes(id));
  const box = (id, span) => `<div class="tb${span ? '' : ' tb-all'}" id="tb-${id}" data-tile="${id}"${span ? ` style="${span}"` : ''}>${html[id]}</div>`;
  // Raster: im schmalen Fenster je nach Breite zwei oder drei Spalten (css/app.css: --s2, --s3), sonst zwei je Spalte
  const grid = (list) => {
    const [s2, s3] = TILE_COLS.map((n) => tileSpans(list, n));
    return `<div class="tiles tiles-today">${list.map((id, k) => box(id, tileOf(id).wide ? '' : `--s2:${s2[k].span};--s3:${s3[k].span}`)).join('')}</div>`;
  };
  const hero = heroHtml(d, nowSec, cond, iconKey);
  const adjust = `<button type="button" class="tiles-edit-btn" data-action="edit-tiles"><span>${uiIcon('sliders')}Kacheln anpassen</span></button>`;
  let body;
  if (over) {
    body = `<div class="wide-cols wide-over"><div>${hero}${grid(['hours'])}</div><div class="radar-slot" id="radar-slot" data-own="radar"></div></div>
      <section class="card daychart-card" aria-labelledby="over-t"><div class="over-head"><h2 class="card-title" id="over-t">${d.daily.time.length}-Tage-Vorschau</h2><span>Tag antippen für mehr</span></div><div class="daychart" id="over-chart" data-own="chart"></div></section>`;
  } else if (wide) {
    const rest = ids.filter((id) => id !== 'hours'), h = ids.includes('hours');
    const [l, r] = tileColumns(rest, !isDefaultOrder(saved), { first: WIDE_PX.top, height: (id) => (tileOf(id).wide ? WIDE_PX.wide : WIDE_PX.small) });
    body = `<div class="wide-cols"><div>${hero}${grid(h ? ['hours', ...l] : l)}</div><div>${grid(r)}</div></div>${adjust}`;
  } else body = `${hero}${grid(ids)}${adjust}`;

  // Abgleichen statt ersetzen (js/morph.js): Heute wird jede Minute und bei jedem nachgeladenen Datensatz neu
  // gezeichnet – Fokus, Vorleseposition, Scrollstand der Leiste und laufende Animationen bleiben so erhalten
  morph(root, header.replace('<div id="warn-slot"></div>', () => `<div id="warn-slot">${warningBanner(ctx.warnings, tz)}</div>`) + `
    ${status}
    ${body}
    ${sourceLine('heute', place)}`);

  const strip = root.querySelector('.hourly');
  // Stand setzen, wenn die Leiste neu angelegt ist oder ihn verloren hat (ausgeblendete Ansicht). Sonst kennt sie
  // ihren Stand selbst: stripPos.left folgt ihr erst mit dem nächsten scroll-Ereignis, ein Neuzeichnen dazwischen
  // setzte sie sonst zurück
  if (strip) {
    const lost = !strip.scrollLeft && stripPos.left > 0;
    if ((lost || stripPos.el !== strip) && strip.scrollLeft !== stripPos.left) strip.scrollLeft = stripPos.left;
    stripPos.el = strip;
  }

  const chartEl = root.querySelector('#chart24');
  const draw = () => chartEl && hourChart(chartEl, { hourly: d.hourly, tz, start: d.hourIndex, count: HOUR_COUNT });
  draw();
  const stopChart = chartEl ? autoResize(chartEl, draw) : () => {};
  const fit = () => { fitHero(root); fitTiles(root); };
  fit();
  document.fonts?.ready.then(fit);
  const stopFit = autoResize(root.querySelector('.hero'), fit);
  stopResize = () => { stopChart(); stopFit(); };

  lastData = d;
  lastPlace = place;
  if (openHour != null) showHourDetail(root, openHour, false);
  else closeHourDetail(root);
  if (layout === 'heute') tileHint();
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    root.addEventListener('scroll', (e) => { if (e.target.classList?.contains('hourly')) stripPos.left = e.target.scrollLeft; }, { capture: true, passive: true });
    watchHold(root); // Kachel gedrückt halten: sortieren
    root.addEventListener('click', (e) => {
      const moon = e.target.closest('[data-moon]');
      if (moon) { openMoon(moon, { tz: lastData.tz, lat: lastPlace?.lat ?? 0 }); return; }
      const b = e.target.closest('[data-hour]');
      if (!b) return;
      const i = +b.dataset.hour;
      if (openHour === i) closeHourDetail(root);
      else showHourDetail(root, i, true);
    });
  }
}

/** px – geschätzte Höhen im breiten Fenster (Kopf mit Stunden, breite und schmale Kachel): verteilt selbst sortierte Kacheln */
const WIDE_PX = frozen({ top: 473, wide: 230, small: 144 });

// ---------- Wetterkopf: links jetzt, rechts Lage und Spanne, darunter das Tagesfazit (js/day-text.js) ----------

function heroHtml(d, now, cond, iconKey) {
  const c = d.current, { hi, lo } = dayRange(d, now);
  return `<section class="hero hero-now ${skyClass(c.code, c.isDay)}" aria-labelledby="today-title">
      ${heroFx(c.code, c.isDay)}
      <div class="hero-main">
        <div class="hero-temp" aria-label="Temperatur ${U.temp(c.temp, true)}">${U.temp(c.temp)}</div>
        ${wxIcon(iconKey, 'wx wx-hero', cond)}
        <div class="hero-side">
          <p class="hero-cond" lang="de">${esc(cond)}</p>
          ${hi != null && lo != null ? `<p class="hero-range"><span aria-label="Höchstwert ${U.temp(hi)}">↑ ${U.temp(hi)}</span> <span aria-label="Tiefstwert ${U.temp(lo)}">↓ ${U.temp(lo)}</span></p>` : ''}
          <p class="hero-sub">Gefühlt ${U.temp(c.feels)}</p>
        </div>
      </div>
      <p class="hero-text"><span>${dayText(d, now).map((t) => `<span class="ht">${esc(t)}</span>`).join(' ')}</span></p>
    </section>`;
}

/** Wetterkopf: höchstens zwei Zeilen Fazit (sonst fallen die unwichtigeren Sätze weg, zuletzt wird die Schrift kleiner), und
 *  lange Wetterwörter neben großen Zahlen („Gefrierender Nieselregen“) rücken Zahl und Symbol zusammen */
const HERO_FIT = frozen({ lines: 2, minPx: 13 });
function fitHero(root) {
  const el = root.querySelector('.hero-text'), side = root.querySelector('.hero-side');
  if (!el?.offsetParent) return;
  const span = el.firstElementChild, parts = [...el.querySelectorAll('.ht')];
  el.style.fontSize = '';
  for (const p of parts) p.hidden = false;
  const lines = () => span.offsetHeight / parseFloat(getComputedStyle(el).lineHeight);
  const max = HERO_FIT.lines + 0.5;
  for (let k = parts.length - 1; k > 0 && lines() > max; k--) parts[k].hidden = true;
  for (let px = parseFloat(getComputedStyle(el).fontSize) - 1; px >= HERO_FIT.minPx && lines() > max; px--) el.style.fontSize = `${px}px`;
  const hero = side.closest('.hero'), row = side.parentElement;
  hero.classList.remove('hero-tight');
  if (side.scrollWidth > side.clientWidth || side.offsetHeight > row.querySelector('.wx-hero').getBoundingClientRect().height + 4) hero.classList.add('hero-tight');
}

let lastData = null, lastPlace = null;
let openHour = null;

function closeHourDetail(root) {
  openHour = null;
  const panel = root.querySelector('#hour-detail');
  if (panel) { panel.hidden = true; if (panel.firstChild) panel.textContent = ''; }
  root.querySelectorAll('.hr-btn[aria-expanded="true"]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}

/** Detailbereich unter der Stundenleiste (v. a. Regen) für Stunde i */
function showHourDetail(root, i, userAction) {
  const d = lastData;
  const panel = root.querySelector('#hour-detail');
  const btn = root.querySelector(`.hr-btn[data-hour="${i}"]`);
  if (!d || !panel || !btn) { openHour = null; return; }
  openHour = i;
  root.querySelectorAll('.hr-btn').forEach((b) => b.setAttribute('aria-expanded', String(b === btn)));
  const h = d.hourly;
  const isNow = i === d.hourIndex;
  const isDay = h.isDay[i] === 1;
  const code = h.code[i]; // Stunde „Jetzt“: Werte von jetzt (withRadar)
  const label = isNow ? 'Jetzt' : fmtHour(h.time[i], d.tz);
  const snow = h.snow[i] || 0;
  const cell = (k, v) => `<div class="hd-cell"><span class="hd-k">${k}</span><span class="hd-v">${v}</span></div>`;
  const html = `
    <p class="hd-title"><strong>${esc(label)}</strong> · ${esc(wxText(code, isDay))}${maybeStorm(h, [i], code) ? ' · Gewitter möglich' : ''}</p>
    <div class="hd-grid">
      ${cell(`${popIcon(precipKind(h.precip[i], h.snow[i], code, h.temp[i]))} Risiko`, h.pop[i] != null ? Math.round(h.pop[i]) + ' %' : '–')}
      ${cell('Menge', U.precip(h.precip[i] || 0))}
      ${snow > 0 ? cell('Neuschnee', U.fmtNum(snow, 1) + ' cm') : cell('Bewölkung', U.percent(h.cloud[i]))}
      ${cell('Temperatur', `${U.temp(h.temp[i])} <span class="muted">(gef. ${U.temp(h.feels[i])})</span>`)}
      ${cell('Wind/Böen', `${U.wind(h.wind[i], false)}/${U.wind(h.gust[i], false)} <span class="muted">${U.windUnit()}</span>`)}
      ${cell('Luftfeuchte', U.percent(h.rh[i]))}
    </div>`;
  // Angetippt: neu vorlesen lassen; beim Neuzeichnen nur Geändertes anpassen (sonst liest der Bildschirmleser
  // den Bereich jede Minute erneut vor)
  if (userAction) panel.innerHTML = html;
  else morph(panel, html);
  panel.hidden = false;
  if (userAction) {
    const strip = btn.closest('.hourly');
    const li = btn.parentElement;
    // die äußerste ganz sichtbare Stunde (Nachbar angeschnitten oder draußen) in die Mitte holen, links wie rechts;
    // eine angeschnittene erst recht
    const target = li.offsetLeft - strip.clientWidth / 2 + li.offsetWidth / 2;
    const cut = (el) => !!el && (el.offsetLeft < strip.scrollLeft || el.offsetLeft + el.offsetWidth > strip.scrollLeft + strip.clientWidth);
    if (cut(li) || cut(li.previousElementSibling) || cut(li.nextElementSibling)) {
      strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
    }
  }
}

function statusLine(fc, error) {
  // Nur ein Hinweis, wenn die Daten nicht aktuell geladen werden konnten (offline, Ratenlimit …)
  if (fc.simple) return simpleNote(fc);
  if (!(fc.stale && error)) return '';
  const badge = `<span class="badge badge-offline">${uiIcon('offline', 'ui-ic ui-ic-inline')} ${esc(error.kind === 'offline' ? 'Offline' : 'Nicht aktuell')}</span>`;
  return `<div class="status-line" role="status">${badge}<span aria-hidden="true"> · </span><span>Stand: ${esc(fmtAgo(fc.fetchedAt))}</span></div>
    <p class="status-msg">${esc(errorText(error))}</p>`;
}

function skeleton() {
  return `
    <section class="hero hero-load" aria-busy="true" aria-label="Wetter wird geladen">
      <div class="hero-main"><span class="sk sk-circle"></span><span class="sk sk-temp"></span></div>
      <p class="hero-cond"><span class="sk sk-text" style="width:${SKELETON.heroEm[0]}em"></span></p>
      <p class="hero-sub"><span class="sk sk-text" style="width:${SKELETON.heroEm[1]}em"></span></p>
    </section>
    <section class="card h24-card">
      <div class="hourly sk-row">${'<span class="sk sk-hour"></span>'.repeat(SKELETON.hours)}</div></section>
    <section class="card"><div class="sk sk-chart"></div></section>`;
}

/** „Regen in X Minuten“: Satz und Balken (5-min-Schritte) aus der Radar-Hochrechnung am Ort – nur wenn in den nächsten RADAR_SPAN_MIN Minuten Regen oder Schnee fällt oder aufhört */
// Achse: Jetzt und gleiche Abstände bis zum Ende der Hochrechnung (RADAR_SPAN_MIN; bei 90 min und 3 Marken: +30 / +60 / +90 min)
const NC_AXIS = ['Jetzt', ...Array.from({ length: RAIN_BARS.axisMarks }, (_, i) =>
  `+${Math.round((RADAR_SPAN_MIN * (i + 1)) / RAIN_BARS.axisMarks)} min`)];
/** always: auch ohne Regen in Sicht (breites Fenster: der Platz ist da, und die Karte behält ihre Höhe) */
function rainBlock(p, tz, now, always = false) {
  const dry = always && p?.length ? { title: 'Kein Regen in Sicht', sub: `Mindestens bis ${fmtTime(p.at(-1).t, tz)} trocken`, code: WMO.overcast } : null;
  const txt = rainText(p, tz, now) || dry; // fällt schon etwas: Wort und Symbol wie im Hero
  if (!txt) return '';
  const icon = wxIconKey(txt.code);
  return `
    <div class="nc" id="rain-soon">
      <div class="nc-head">${wxIcon(icon, 'wx nc-ic')}
        <p class="nc-txt"><strong>${esc(txt.title)}</strong><span>${esc(txt.sub)}</span></p>
      </div>
      <div class="nc-bars" aria-hidden="true">${p.map((x) => `<i class="${x.wet ? (x.snow ? 'snow' : '') : 'dry'}${x.sure ? '' : ' unsure'}" style="height:${x.wet ? Math.round(barHeight(x) * 100) 
        : RAIN_BARS.dryPct}%"></i>`).join('')}</div>
      <div class="nc-axis" aria-hidden="true">${NC_AXIS.map((t) => `<span>${t}</span>`).join('')}</div>
    </div>`;
}

function hourlyItems(d) {
  const h = d.hourly;
  const tz = d.tz;
  const start = d.hourIndex;
  const end = Math.min(h.time.length, start + HOUR_COUNT);
  const out = [];
  for (let i = start; i < end; i++) {
    const isNow = i === start;
    const isDay = h.isDay[i] === 1;
    const code = h.code[i], tmp = h.temp[i]; // Stunde „Jetzt“: Werte von jetzt (withRadar)
    const label = isNow ? 'Jetzt' : fmtHour(h.time[i], tz);
    const aria = `${label}, ${wxText(code, isDay)}, ${U.temp(tmp, true)}. Details anzeigen`;
    out.push(`<li class="hr${isNow ? ' hr-now' : ''}">
      <button type="button" class="hr-btn" data-hour="${i}" aria-expanded="${openHour === i}" aria-controls="hour-detail" aria-label="${esc(aria)}">
        <span class="hr-t">${label}</span>
        ${wxIcon(wxIconKey(code, isDay), 'wx wx-sm')}
        <span class="hr-temp">${U.temp(tmp)}</span>
      </button>
    </li>`);
  }
  return out.join('');
}

function chartLabel(d) {
  const h = d.hourly;
  const s = d.hourIndex, e = Math.min(h.time.length, s + HOUR_COUNT);
  let tmin = Infinity, tmax = -Infinity, sum = 0;
  for (let i = s; i < e; i++) {
    if (h.temp[i] != null) { tmin = Math.min(tmin, h.temp[i]); tmax = Math.max(tmax, h.temp[i]); }
    sum += h.precip[i] || 0;
  }
  return `Temperaturverlauf der nächsten ${HOUR_COUNT - 1} Stunden zwischen ${U.temp(tmin, true)} und ${U.temp(tmax, true)}, Niederschlag gesamt ${U.precip(sum)}.`;
}

function windTile(c) {
  const dir = c.windDir;
  return `
    <section class="card wind-card" aria-labelledby="t-wind" aria-describedby="t-wind-dir">
      <span class="sr-only" id="t-wind-dir">${dir != null ? `Wind aus ${esc(U.compassLong(dir))}` : ''}</span>
      <h2 class="card-title" id="t-wind">Wind</h2>
      <div class="wind-wrap">
        <div class="wind-rows">
          <div class="wind-row"><span class="tile-big">${U.wind(c.wind, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Wind</span></span></div>
          <div class="wind-row"><span class="tile-big">${U.wind(c.gust, false)}</span><span class="wind-unit">${U.windUnit()}<br><span class="muted">Böen</span></span></div>
          <p class="tile-foot">${esc(U.beaufortText(c.wind))}</p>
        </div>
        ${compassRose(dir, c.wind, swayStyle(c.wind, c.gust))}
      </div>
    </section>`;
}

// Tageszeit für die Himmelsfarbe der Sonnenkachel
const GLOW = SKY_GLOW_MIN * 60, TWILIGHT = TWILIGHT_MIN * 60;
function skyPhase(now, rise, set, isDay) {
  if (!rise || !set || set <= rise) return isDay ? 'day' : 'night'; // Polartag/-nacht
  if (now < rise - TWILIGHT || now > set + TWILIGHT) return 'night';
  if (now < rise + GLOW) return 'dawn';
  if (now > set - GLOW) return 'dusk';
  return 'day';
}

function sunTile(d, ti, now) {
  const tz = d.tz;
  const day = sunDay(d, ti, now);
  const rise = d.daily.sunrise[day.i], set = d.daily.sunset[day.i];
  const phase = skyPhase(now, rise, set, d.current.isDay);
  const sh = d.daily.sunshine?.[day.i]; // dieselbe Zahl wie im Tagesdetail der Vorschau
  const sunTxt = sh != null ? `${fmtHM(sh)} Sonnenstunden` : '';
  // Bogen stückweise (Viertelstunden) aus Messung bzw. Vorhersage der Sonnenscheindauer
  const arc = rise && set && set > rise
    ? sunArc({ rise, set, now, runs: sunRuns(d, rise, set), night: phase === 'night', text: sunTxt })
    : '';
  return `
    <section class="card sun-card sky-${phase}" aria-labelledby="t-sun">
      <h2 class="card-title" id="t-sun">Sonne · ${day.label}</h2>
      ${arc}
      <div class="sun-row">
        <div><span class="muted">Aufgang</span><p class="tile-big">${rise ? fmtTime(rise, tz) : '–'}</p></div>
        <div class="sun-right"><span class="muted">Untergang</span><p class="tile-big">${set ? fmtTime(set, tz) : '–'}</p></div>
      </div>
    </section>`;
}

/** Schmale Kacheln: { id: HTML }, leer ohne Daten */
function smallTiles(d, ti, air) {
  const c = d.current;
  const h = d.hourly;
  const s = d.hourIndex;

  // UV und Pollen: Heute bzw. ab 30 Min. nach Sonnenuntergang Morgen – wie die Sonnenkachel
  const day = sunDay(d, ti, Math.floor(Date.now() / 1000));
  const tomorrow = day.label === 'Morgen';

  // UV: heute der Wert von jetzt (nachts 0) und der Höchstwert, morgen der Höchstwert
  const uvMax = d.daily.uvMax[day.i];
  const uvShown = tomorrow ? uvMax : c.isDay ? c.uv : 0;
  const uvPos = Math.min(100, ((uvShown || 0) / UV_LEVEL.extreme) * 100);
  const uvBig = uvShown != null ? U.fmtNum(Math.round(uvShown)) : tomorrow ? '–' : '0';
  const uvLabel = uvMax != null ? U.uvLevel(uvMax).label.toLowerCase() : '';
  const uvFoot = uvMax == null ? '' : tomorrow ? `Höchstwert – ${uvLabel}` : `Max. ${U.fmtNum(Math.round(uvMax))} – ${uvLabel}`;

  // Niederschlag
  let sum24 = 0;
  for (let i = s; i < Math.min(h.time.length, s + PRECIP_SUM_H); i++) sum24 += h.precip[i] || 0;
  // Menge der laufenden Stunde mit Radarabgleich – dieselbe Zahl wie „Jetzt“ in der Stundenleiste
  const hourPrecip = h.precip[s] ?? c.precip ?? 0;
  // Animation nur, wenn der angezeigte Wert über 0 liegt (nicht bei "0 mm" oder gerundet "0,0")
  const shownPrecip = U.precipShown(hourPrecip);
  // Regen, Schnee oder beides wie der angezeigte Wert: die laufende Stunde (nicht die nächsten 24 h)
  const kind = precipKind(hourPrecip, h.snow?.[s], c.code);

  // Druck-Tendenz der nächsten PRESSURE_TREND.hours Stunden
  const next = h.pressure[s + PRESSURE_TREND.hours], ref = next != null && h.pressure[s] != null ? next - h.pressure[s] : 0;
  const trend = ref > PRESSURE_TREND.hpa ? 'steigend' : ref < -PRESSURE_TREND.hpa ? 'fallend' : 'konstant';

  return {
    humidity: tile('Luftfeuchtigkeit', U.percent(c.rh), c.dew != null ? `Taupunkt ${U.temp(c.dew)}` : ''),
    uv: `<section class="tile" aria-labelledby="t-uv">
      <h3 class="tile-title" id="t-uv">UV · ${day.label}</h3>
      <p class="tile-big">${uvBig}</p>
      <div class="uv-bar" aria-hidden="true"><i style="left:${uvPos}%"></i></div>
      <p class="tile-foot">${esc(uvFoot)}</p>
    </section>`,
    aqi: aqiTile(air?.aqi),
    pollen: pollenTile(tomorrow ? air?.pollenTomorrow : air?.pollen, day.label),
    precip: tile('Niederschlag', U.precip(hourPrecip), `Nächste ${PRECIP_SUM_H}h: ${U.precip(sum24)}`, { fx: precipFx(shownPrecip, kind) }),
    vis: visTile(c.vis, h.vis.slice(s + 1, s + PRECIP_SUM_H)),
    pressure: tile('Luftdruck', U.pressure(c.pressure), `Tendenz ${trend}`),
  };
}

// Sichtweite: Wert, Wort, drei Hügelketten (je weiter die Sicht, desto mehr sind zu sehen) und der niedrigste Wert der nächsten 24 h
const VIS_FULL = frozen([1500, 8000, 24000]); // m – ab dieser Sicht steht die nahe, mittlere, ferne Kette klar da
const VIS_FAINT = 0.08;
function visTile(vis, next) {
  if (vis == null) return '';
  const lo = Math.min(vis, ...next.filter((v) => v != null)), [near, mid, far] = VIS_FULL.map((m) => Math.min(1, Math.max(VIS_FAINT, vis / m)).toFixed(2));
  return `<section class="tile" id="vis-tile" aria-labelledby="t-vis">
      <h3 class="tile-title" id="t-vis">Sichtweite</h3>
      <div class="aq-row"><p class="tile-big">${U.visibility(vis)}</p><span class="aq-word">${U.visWord(vis)}</span></div>
      <svg class="vis-hills" viewBox="0 0 160 34" preserveAspectRatio="none" aria-hidden="true"><path style="opacity:${far}" d="M0 34V17l22-9 20 8 26-13 24 12 22-7 24 9 22-6v23z"/><path style="opacity:${mid}" d="M0 34V24c18-8 34-6 52-1s34 4 54-3 38-5 54 1v13z"/><path style="opacity:${near}" d="M0 34v-5c30-5 54-4 84-1s52 1 76-4v10z"/></svg>
      <p class="tile-foot">Nächste ${PRECIP_SUM_H}h: ab ${U.visibility(lo)}</p>
    </section>`;
}

// Europäischer Luftqualitätsindex: Zahl, Stufe, Skala 0…100, Hauptschadstoff
function aqiTile(aqi) {
  if (!aqi) return '';
  const pos = Math.min(100, Math.max(0, aqi.value));
  const foot = aqi.main ? `Vor allem ${aqi.main}` : 'Saubere Luft';
  return `<section class="tile" id="aqi-tile" aria-labelledby="t-aqi">
      <h3 class="tile-title" id="t-aqi">Luftqualität</h3>
      <div class="aq-row"><p class="tile-big">${aqi.value}</p><span class="aq-word">${esc(aqi.label)}</span></div>
      <div class="aq-bar" aria-hidden="true"><i style="left:${pos}%"></i></div>
      <p class="tile-foot">${esc(foot)}</p>
    </section>`;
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


