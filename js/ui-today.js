// Ansicht "Heute": aktueller Zustand, 24-Stunden-Leiste, Verlaufsdiagramm, Detailkacheln.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { createHero, fitHero } from './hero.js';
import { tilesOf, flipTile, resetFlips } from './ui-tiles.js';
import { readValues, rollValues } from './roll.js';
import { hintDue } from './hint.js';
import { watchTileHint } from './tile-hint.js';
import { wxText, wxIconKey } from './weathercodes.js';
import * as U from './units.js';
import { canInstall, installHint, standalone } from './install.js';
import { shareIconKey } from './share.js';
import { LOGO_MARK } from './logo-mark.js';
import { HOUR_COUNT, SKELETON, RAIN_BARS } from './config/display.js';
import { fmtHour, fmtTime, fmtAgo } from './time.js';
import { hourChart, autoResize, precipLegend } from './charts.js';
import { esc, placeSubtitle } from './util.js';
import { morph } from './morph.js';
import { moonTile, moonShort, openMoon } from './ui-moon.js';
import { readTiles, tileOf, tileSpans, tileRows, wideTiles, bigTiles, WIDE_COLS } from './tiles.js';
import { editingTiles, watchHold } from './tiles-edit.js';
import { isWide, tileCols } from './wide.js';
import { errorCard, simpleNote } from './ui-parts.js';
import { sourceLine } from './credits.js';
import { errorText } from './api.js';
import { precipKind } from './wx.js';
import { maybeStorm, todayIndex } from './days.js';
import { RADAR_SPAN_MIN } from './config/thresholds.js';
import { warningBanner } from './ui-warnings.js';
import { barHeight, STEP } from './rain-soon.js';
import { rainAnswer } from './rain-answer.js';
import { reach, wayMarks } from './way.js';
import { placeKey } from './state.js';

/** Ab so vielen Zeichen steht der Ortsname kleiner (css/app.css: .long) */
const LONG_NAME = 18;
// Aktualisieren-Knopf, sobald eine Maus/ein Trackpad da ist (auch Laptops mit Touchscreen); reine Touch-Geräte
// aktualisieren per Herunterziehen (ptr.js)
const finePointer = () => matchMedia('(any-pointer: fine)').matches;

const head = createHero(); // der Wetterkopf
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
        <span class="loc-line"><h1 id="today-title"${title.length > LONG_NAME ? ' class="long"' : ''}>${esc(title)}</h1><span class="loc-chev" aria-hidden="true">${uiIcon('chevron')}</span></span>
        <span class="loc-sub">${sub}</span>
      </button>
      <div class="hdr-actions">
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
  const todayIdx = todayIndex(d, c.time);

  const status = statusLine(fc, error);

  // anderer Ort: Stundenleiste von vorn („Jetzt“), keine Stunde aufgeklappt. Leiste neu anlegen statt zurücksetzen:
  // „Heute“ ist beim Ortswechsel noch ausgeblendet, beim Einblenden stellt der Browser sonst ihren alten Stand her
  const stripKey = place ? placeKey(place) : '', samePlace = stripPos.place === stripKey;
  if (stripPos.place !== stripKey) {
    Object.assign(stripPos, { place: stripKey, left: 0 });
    openHour = null;
    resetFlips();
    root.querySelector('.hourly')?.remove();
  }

  const wide = isWide(), over = wide && layout === 'uebersicht';
  const html = {
    hours: `<section class="card h24-card" aria-label="Nächste ${HOUR_COUNT - 1} Stunden">
      ${rainBlock(rainAnswer(d, rainP, ctx.rainState), rainP, c.isDay, wide)}
      <ol class="hourly" tabindex="0" aria-label="Stündliche Vorhersage, horizontal scrollbar">${hourlyItems(d, openHour)}</ol>
      <div class="hour-detail" id="hour-detail" data-own="detail" aria-live="polite" hidden></div>
    </section>`,
    chart: `<section class="card chart-card" aria-labelledby="chart-title">
      <h2 class="card-title" id="chart-title">Temperatur &amp; Niederschlag</h2>
      <div class="chart" id="chart24" data-own="chart" role="img" aria-label="${esc(chartLabel(d))}"></div>
      <div class="legend" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, wayHours(d).start, wayHours(d).count)}
      </div>
    </section>`,
    moon: moonTile(tz, place?.lat ?? 0),
  };
  const tiles = tilesOf(d, todayIdx, ctx, nowSec);
  const has = (id) => !!(html[id] ?? tiles[id]?.(false)), saved = wide ? wideTiles(readTiles(), has) : readTiles();
  const ids = saved.order.filter((id) => has(id) && !saved.hidden.includes(id));
  const big = bigTiles(ids), cols = tileCols();
  // Raster (js/tiles.js: tileSpans): Was mehr als eine Spalte füllt, zeigt seine breite Form
  const box = (all) => ({ id, span }) => `<div class="tb${span === all ? ' tb-all' : ''}" id="tb-${id}" data-tile="${id}" style="--s:${span}">${html[id] ?? tiles[id](span > 1)}</div>`;
  const grid = (list) => `<div class="tiles tiles-today" style="--cols:${cols}">${tileSpans(list, cols, big).map(box(cols)).join('')}</div>`;
  // Offene Stunde: Der Kopf zeigt sie weiter; ist sie vorbei, geht es zurück auf jetzt
  const k = openHour == null ? 0 : openHour - d.hourIndex;
  if (k < 0 || k >= HOUR_COUNT) openHour = null;
  const hero = head.html(d, nowSec, openHour == null ? 0 : k, ctx.warnings);
  const pageBtn = (action, icon, text) => `<button type="button" class="tiles-edit-btn" data-action="${action}"><span>${uiIcon(icon)}${text}</span></button>`;
  // im breiten Fenster stehen die Einstellungen in der Seitenleiste (js/side.js)
  const adjust = pageBtn('edit-tiles', 'sliders', 'Kacheln anpassen') + (wide ? '' : pageBtn('settings', 'gear', 'Einstellungen')), install = canInstall() ? pageBtn('install', 'install', 'App installieren') : '';
  const more = moreCard(saved.order.filter((id) => saved.hidden.includes(id)), { ...tiles.short, moon: moonShort(tz) });
  let body;
  if (over) {
    body = `<div class="wide-cols wide-over"><div>${hero}${grid(['hours'])}</div><div class="radar-slot" id="radar-slot" data-own="radar"></div></div>
      <section class="card daychart-card" aria-labelledby="over-t"><div class="over-head"><h2 class="card-title" id="over-t">${d.daily.time.length}-Tage-Vorschau</h2><span>Tag antippen für mehr</span></div><div class="daychart" id="over-chart" data-own="chart"></div></section>`;
  } else if (wide) {
    const cells = tileRows(ids).flat().map((x) => (x.id === 'hero' ? `<div class="tr-hero" style="--s:${x.span}">${hero}</div>` : box(WIDE_COLS)(x)));
    body = `<div class="tiles tiles-today tiles-rows" style="--cols:${WIDE_COLS}">${cells.join('')}</div>${more}${adjust}${install}`;
  } else body = `${hero}${grid(ids)}${more}${adjust}${install}`;

  // Abgleichen statt ersetzen (js/morph.js): Heute wird jede Minute und bei jedem nachgeladenen Datensatz neu
  // gezeichnet – Fokus, Vorleseposition, Scrollstand der Leiste und laufende Animationen bleiben so erhalten
  const before = samePlace ? readValues(root) : null;
  morph(root, header.replace('<div id="warn-slot"></div>', () => `<div id="warn-slot">${warningBanner(ctx.warnings, tz)}</div>`) + `
    ${status}
    ${wide && !over ? '' : installHint()}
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
  const draw = () => chartEl && hourChart(chartEl, { hourly: d.hourly, tz, ...wayHours(d), at: d.hourIndex, marks: wayMarks(d) });
  draw();
  const stopChart = chartEl ? autoResize(chartEl, draw) : () => {};
  const fit = () => { fitHero(root); fitTiles(root); };
  fit();
  if (before) rollValues(root, before);
  document.fonts?.ready.then(fit);
  const stopFit = autoResize(root.querySelector('.hero'), fit);
  stopResize = () => { stopChart(); stopFit(); };

  lastData = d;
  lastPlace = place;
  if (openHour != null) showHourDetail(root, openHour, false);
  else closeHourDetail(root);
  if (layout === 'heute' && hintDue('tileHint')) watchTileHint(root, ids.filter((id) => !(wide ? bigTiles(ids, true) : big).has(id)));
  lastNow = nowSec;
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    root.addEventListener('scroll', (e) => { if (e.target.classList?.contains('hourly')) stripPos.left = e.target.scrollLeft; }, { capture: true, passive: true });
    watchHold(root); // Kachel gedrückt halten: sortieren
    head.watch(root, () => ({ d: lastData, now: lastNow }));
    root.addEventListener('click', (e) => {
      const moon = e.target.closest('[data-moon]');
      if (moon) { openMoon(moon, { tz: lastData.tz, lat: lastPlace?.lat ?? 0 }); return; }
      const flip = e.target.closest('.flip-btn');
      if (flip) { flipTile(flip.parentElement); return; }
      if (e.target.closest('#more-btn')) { moreOpen = !moreOpen; root.querySelector('#more-btn').setAttribute('aria-expanded', String(moreOpen)); root.querySelector('#more-list').hidden = !moreOpen; return; }
      const b = e.target.closest('[data-hour]');
      if (!b) return;
      const i = +b.dataset.hour;
      if (openHour === i) closeHourDetail(root);
      else showHourDetail(root, i, true);
      head.hold(root, lastData, lastNow, openHour == null ? 0 : openHour - lastData.hourIndex); // der Wetterkopf geht mit
    });
  }
}

let lastData = null, lastPlace = null, lastNow = 0;
let openHour = null;
/** Beim nächsten Zeichnen wieder „jetzt“, keine Stunde offen (Ansicht gewechselt, App wieder geöffnet) */
export function resetHour() { openHour = null; }
/** Stunden, um die die Leiste höchstens weiterrückt, wenn man am Rand eine antippt */
const STRIP_STEP = 4;
let moreOpen = false; // „Weitere Werte“ aufgeklappt

/** „Weitere Werte“: was keine Kachel hat (ids), zugeklappt eine Karte, offen je Wert eine Zeile. text: { id: Wert }; '' ohne Werte */
function moreCard(ids, text) {
  const rows = ids.filter((id) => text[id]);
  if (!rows.length) return '';
  return `<section class="card more-card" id="more">
      <h2><button type="button" id="more-btn" aria-expanded="${moreOpen}" aria-controls="more-list"><span class="more-t">Weitere Werte<small>${rows.map((id) => esc(tileOf(id).name)).join(', ')}</small></span>${uiIcon('chevron', 'ui-ic more-chev')}</button></h2>
      <dl id="more-list"${moreOpen ? '' : ' hidden'}>${rows.map((id) => `<div><dt>${esc(tileOf(id).name)}</dt><dd>${esc(text[id])}</dd></div>`).join('')}</dl>
    </section>`;
}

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
      ${snow > 0 ? cell('Neuschnee', U.snowDepth(snow)) : cell('Bewölkung', U.percent(h.cloud[i]))}
      ${cell('Temperatur', `${U.temp(h.temp[i])} <span class="muted">(gef. ${U.temp(h.feels[i])})</span>`)}
      ${cell('Wind/Böen', `${U.wind(h.wind[i], false)}/${U.wind(h.gust[i], false)} <span class="muted">${U.windUnit()}</span>`)}
      ${cell('Luftfeuchtigkeit', U.percent(h.rh[i]))}
    </div>`;
  // Angetippt: neu vorlesen lassen; beim Neuzeichnen nur Geändertes anpassen (sonst liest der Bildschirmleser
  // den Bereich jede Minute erneut vor)
  if (userAction) panel.innerHTML = html;
  else morph(panel, html);
  panel.hidden = false;
  if (userAction) {
    const strip = btn.closest('.hourly');
    const li = btn.parentElement;
    // die äußerste ganz sichtbare Stunde (Nachbar angeschnitten oder draußen) Richtung Mitte holen, links wie rechts;
    // eine angeschnittene erst recht. Eine breite Leiste rückt dabei nicht weiter als die auf dem Handy
    const box = strip.getBoundingClientRect(), at = (el) => el.getBoundingClientRect();
    const cut = (el) => !!el && (at(el).left < box.left - 1 || at(el).right > box.right + 1);
    if (cut(li) || cut(li.previousElementSibling) || cut(li.nextElementSibling)) {
      const far = STRIP_STEP * li.offsetWidth, by = at(li).left + li.offsetWidth / 2 - box.left - strip.clientWidth / 2;
      strip.scrollTo({ left: Math.max(0, strip.scrollLeft + Math.max(-far, Math.min(far, by))), behavior: 'smooth' });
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

// ---------- „Regnet es gleich?“: Antwort (js/rain-answer.js) und Balken (5-min-Schritte) aus der Radar-Hochrechnung am Ort ----------
// Achse: Jetzt und gleiche Abstände bis zum Ende der Hochrechnung (RADAR_SPAN_MIN; bei 90 min und 3 Marken: +30 / +60 / +90 min)
const NC_AXIS = ['Jetzt', ...Array.from({ length: RAIN_BARS.axisMarks }, (_, i) =>
  `+${Math.round((RADAR_SPAN_MIN * (i + 1)) / RAIN_BARS.axisMarks)} min`)];
const NC_COUNT = RADAR_SPAN_MIN / STEP + 1;
/** Balken bei Regen; bei Trockenheit nur im breiten Fenster (dort behält die Karte ihre Höhe); ohne Radar nur der Hinweis */
function rainBlock(say, p, isDay, wide) {
  const { state } = say, none = state === 'none';
  const icon = say.code == null ? uiIcon(none ? 'info' : 'radar', `ui-ic nc-ic nc-${state}`) : wxIcon(wxIconKey(say.code, isDay), 'wx nc-ic');
  const bar = (x) => `<i class="${x.echo ? 'echo' : x.wet ? (x.snow ? 'snow' : '') : 'dry'}${x.sure ? '' : ' unsure'}" style="height:${Math.round(barHeight(x) * 100) || RAIN_BARS.dryPct}%"></i>`;
  const bars = p?.length ? p.map(bar).join('') : `<i class="dry" style="height:${RAIN_BARS.dryPct}%"></i>`.repeat(NC_COUNT);
  return `
    <div class="nc" id="rain-soon" data-state="${state}">
      <div class="nc-head">${icon}
        <p class="nc-txt"><strong>${esc(say.title)}</strong><span>${esc(say.sub)}</span></p>
      </div>
      ${(wide && !none) || state === 'rain' ? `<div class="nc-bars" aria-hidden="true">${bars}</div>
      <div class="nc-axis" aria-hidden="true">${NC_AXIS.map((t) => `<span>${t}</span>`).join('')}</div>` : ''}
    </div>`;
}

/** open: aufgeklappte Stunde; detail: Antippen klappt sie auf (id des Bereichs) */
export function hourlyItems(d, open, detail = 'hour-detail') {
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
    const aria = `${label}, ${wxText(code, isDay)}, ${U.temp(tmp, true)}${detail ? '. Details anzeigen' : ''}`;
    out.push(`<li class="hr${isNow ? ' hr-now' : ''}">
      <button type="button" class="hr-btn" data-hour="${i}" ${detail ? `aria-expanded="${open === i}" aria-controls="${detail}"` : `aria-pressed="${open === i}"`} aria-label="${esc(aria)}">
        <span class="hr-t">${label}</span>
        ${wxIcon(wxIconKey(code, isDay), 'wx wx-sm')}
        <span class="hr-temp">${U.temp(tmp)}</span>
      </button>
    </li>`);
  }
  return out.join('');
}

/** Stunden des Diagramms: derselbe Zeitraum wie die Zeitleiste im Kopf (js/way.js) */
function wayHours(d) {
  const [first, last] = reach(d);
  return { start: d.hourIndex + first, count: last - first + 1 };
}

function chartLabel(d) {
  const h = d.hourly;
  const { start: s, count } = wayHours(d), e = s + count;
  let tmin = Infinity, tmax = -Infinity, sum = 0;
  for (let i = s; i < e; i++) {
    if (h.temp[i] != null) { tmin = Math.min(tmin, h.temp[i]); tmax = Math.max(tmax, h.temp[i]); }
    sum += h.precip[i] || 0;
  }
  return `Temperaturverlauf von ${s < d.hourIndex ? 'Tagesbeginn' : 'jetzt'} bis in ${HOUR_COUNT - 1} Stunden zwischen ${U.temp(tmin, true)} und ${U.temp(tmax, true)}, Niederschlag gesamt ${U.precip(sum)}.`;
}
