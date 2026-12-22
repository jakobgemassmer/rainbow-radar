// Ansicht "Heute": aktueller Zustand, 24-Stunden-Leiste, Verlaufsdiagramm, Detailkacheln.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { wxText, wxIconKey, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { canInstall, standalone } from './install.js';
import { shareIconKey } from './share.js';
import { LOGO_MARK } from './logo-mark.js';
import { heroFx, precipFx, swayStyle } from './fx.js';
import { sunArc, compassRose } from './dials.js';
import { HOUR_COUNT, SKELETON, RAIN_BARS, PRECIP_SUM_H } from './config/display.js';
import { fmtHour, fmtTime, fmtHM, fmtAgo, dayKey } from './time.js';
import { hourChart, autoResize, precipLegend } from './charts.js';
import { esc, placeSubtitle } from './util.js';
import { morph } from './morph.js';
import { tile, errorCard, sourceLine } from './ui-parts.js';
import { errorText } from './api.js';
import { isSnowy, precipKind } from './wx.js';
import { SNOW_CODES } from './weathercodes.js';
import { PRESSURE_TREND, SKY_GLOW_MIN, TWILIGHT_MIN, UV_LEVEL, RADAR_SPAN_MIN } from './config/thresholds.js';
import { warningBanner } from './ui-warnings.js';
import { rainText, barHeight } from './rain-soon.js';
import { pollenSelection, POLLEN_LEVELS } from './air.js';
import { sunDay, sunRuns, daySunshine, obsSteps } from './sun.js';
import { getSettings, placeKey } from './state.js';

// Aktualisieren-Knopf, sobald eine Maus/ein Trackpad da ist (auch Laptops mit Touchscreen); reine Touch-Geräte
// aktualisieren per Herunterziehen (ptr.js)
const finePointer = () => matchMedia('(any-pointer: fine)').matches;

let stopResize = null;
// Scrollstand der Stundenleiste: Heute wird jede Minute und bei jedem nachgeladenen Datensatz neu gezeichnet,
// die Leiste soll dabei nicht an den Anfang springen (nur bei einem anderen Ort)
const stripPos = { place: null, left: 0, el: null }; // el: die Leiste, für die left gilt

export function renderToday(root, ctx) {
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
      <button type="button" class="loc-name" data-action="goto-places" aria-label="Ort wechseln, aktuell ${esc(title)}">
        <h1 id="today-title">${esc(title)}</h1>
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
  const todayIdx = Math.max(0, d.daily.time.findIndex((t) => dayKey(t, tz) === dayKey(c.time, tz)));

  const status = statusLine(fc, error);

  // anderer Ort: Stundenleiste von vorn („Jetzt“), keine Stunde aufgeklappt. Leiste neu anlegen statt zurücksetzen:
  // „Heute“ ist beim Ortswechsel noch ausgeblendet, beim Einblenden stellt der Browser sonst ihren alten Stand her
  const stripKey = place ? placeKey(place) : '';
  if (stripPos.place !== stripKey) {
    Object.assign(stripPos, { place: stripKey, left: 0 });
    openHour = null;
    root.querySelector('.hourly')?.remove();
  }

  // Abgleichen statt ersetzen (js/morph.js): Heute wird jede Minute und bei jedem nachgeladenen Datensatz neu
  // gezeichnet – Fokus, Vorleseposition, Scrollstand der Leiste und laufende Animationen bleiben so erhalten
  morph(root, header.replace('<div id="warn-slot"></div>', () => `<div id="warn-slot">${warningBanner(ctx.warnings, tz)}</div>`) + `
    ${status}
    <section class="hero ${skyClass(c.code, c.isDay)}" aria-labelledby="today-title">
      ${heroFx(c.code, c.isDay)}
      <div class="hero-main">
        ${wxIcon(iconKey, 'wx wx-hero', cond)}
        <div class="hero-temp" aria-label="Temperatur ${U.temp(c.temp, true)}">${U.temp(c.temp)}</div>
      </div>
      <p class="hero-cond">${esc(cond)}</p>
      <p class="hero-sub">
        <span>Gefühlt ${U.temp(c.feels)}</span>
      </p>
    </section>

    <section class="card h24-card" aria-label="Nächste ${HOUR_COUNT - 1} Stunden">
      ${rainBlock(rainP, tz, c.code)}
      <ol class="hourly" tabindex="0" aria-label="Stündliche Vorhersage, horizontal scrollbar">${hourlyItems(d)}</ol>
      <div class="hour-detail" id="hour-detail" data-own="detail" aria-live="polite" hidden></div>
    </section>

    <section class="card" aria-labelledby="chart-title">
      <h2 class="card-title" id="chart-title">Temperatur &amp; Niederschlag</h2>
      <div class="chart" id="chart24" data-own="chart" role="img" aria-label="${esc(chartLabel(d))}"></div>
      <div class="legend" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, d.hourIndex, HOUR_COUNT)}
      </div>
    </section>

    ${sunTile(d, todayIdx, nowSec, ctx.sunObs)}
    ${windTile(c)}
    <div class="tiles tiles-today">${tiles(d, todayIdx, ctx.air)}</div>
    ${sourceLine('heute', place)}`);

  const strip = root.querySelector('.hourly');
  // Stand setzen, wenn die Leiste neu angelegt ist oder ihn verloren hat (ausgeblendete Ansicht). Sonst kennt sie
  // ihren Stand selbst: stripPos.left folgt ihr erst mit dem nächsten scroll-Ereignis, ein Neuzeichnen dazwischen
  // setzte sie sonst zurück
  const lost = !strip.scrollLeft && stripPos.left > 0;
  if ((lost || stripPos.el !== strip) && strip.scrollLeft !== stripPos.left) strip.scrollLeft = stripPos.left;
  stripPos.el = strip;

  const chartEl = root.querySelector('#chart24');
  const draw = () => hourChart(chartEl, { hourly: d.hourly, tz, start: d.hourIndex, count: HOUR_COUNT });
  draw();
  const stopChart = autoResize(chartEl, draw);
  const fit = () => fitTiles(root);
  fit();
  document.fonts?.ready.then(fit);
  const stopFit = autoResize(root.querySelector('.tiles'), fit);
  stopResize = () => { stopChart(); stopFit(); };

  lastData = d;
  if (openHour != null) showHourDetail(root, openHour, false);
  else closeHourDetail(root);
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
    root.addEventListener('scroll', (e) => { if (e.target.classList?.contains('hourly')) stripPos.left = e.target.scrollLeft; }, { capture: true, passive: true });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-hour]');
      if (!b) return;
      const i = +b.dataset.hour;
      if (openHour === i) closeHourDetail(root);
      else showHourDetail(root, i, true);
    });
  }
}

let lastData = null;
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
    <p class="hd-title"><strong>${esc(label)}</strong> · ${esc(wxText(code, isDay))}</p>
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
  if (!(fc.stale && error)) return '';
  const badge = `<span class="badge badge-offline">${uiIcon('offline', 'ui-ic ui-ic-inline')} ${esc(error.kind === 'offline' ? 'Offline' : 'Nicht aktuell')}</span>`;
  return `<div class="status-line" role="status">${badge}<span aria-hidden="true"> · </span><span>Stand: ${esc(fmtAgo(fc.fetchedAt))}</span></div>
    <p class="status-msg">${esc(errorText(error))}</p>`;
}

function skeleton() {
  return `
    <section class="hero" aria-busy="true" aria-label="Wetter wird geladen">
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
function rainBlock(p, tz, now) {
  const txt = rainText(p, tz, now); // fällt schon etwas: Wort und Symbol wie im Hero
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

/** Messwerte, die die Sonnenkachel gerade verwendet (nur für „Heute“) */
function sunObsUsed(d, ti, now, obs) {
  const day = sunDay(d, ti, now);
  const rise = d.daily.sunrise[day.i], set = d.daily.sunset[day.i];
  return day.label === 'Heute' && rise && set > rise ? obsSteps(obs, rise, set) : [];
}

function sunTile(d, ti, now, obs) {
  const tz = d.tz;
  const day = sunDay(d, ti, now);
  const rise = d.daily.sunrise[day.i], set = d.daily.sunset[day.i];
  const phase = skyPhase(now, rise, set, d.current.isDay);
  const meas = sunObsUsed(d, ti, now, obs);
  const sh = daySunshine(d, day.i, obs); // dieselbe Zahl wie im Tagesdetail der Vorschau
  const sunTxt = sh != null ? `${fmtHM(sh)} Sonnenstunden` : '';
  // Bogen stückweise (Viertelstunden) aus Messung bzw. Vorhersage der Sonnenscheindauer
  const arc = rise && set && set > rise
    ? sunArc({ rise, set, now, runs: sunRuns(d, rise, set, meas.length ? obs : null), night: phase === 'night', text: sunTxt })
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

function tiles(d, ti, air) {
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
  // Regen oder Schnee wie der angezeigte Wert: jetzt bzw. die laufende Stunde (nicht die nächsten 24 h)
  const hourSnow = h.snow?.[s] || 0;
  // Schnee ohne Menge (gerundet 0 mm) zählt als Schnee
  const snowy = SNOW_CODES.has(c.code) || (hourSnow > 0 && (hourPrecip <= 0 || isSnowy(hourPrecip, hourSnow)));

  // Druck-Tendenz (PRESSURE_TREND.hours)
  const dh = PRESSURE_TREND.hours;
  const p0 = h.pressure[s], pPrev = h.pressure[s - dh] ?? null, pNext = h.pressure[s + dh] ?? null;
  const ref = pPrev != null ? p0 - pPrev : pNext != null ? pNext - p0 : 0;
  const trend = ref > PRESSURE_TREND.hpa ? 'steigend' : ref < -PRESSURE_TREND.hpa ? 'fallend' : 'konstant';

  return `
    ${tile('Luftfeuchtigkeit', U.percent(c.rh), c.dew != null ? `Taupunkt ${U.temp(c.dew)}` : '')}
    <section class="tile" aria-labelledby="t-uv">
      <h3 class="tile-title" id="t-uv">UV · ${day.label}</h3>
      <p class="tile-big">${uvBig}</p>
      <div class="uv-bar" aria-hidden="true"><i style="left:${uvPos}%"></i></div>
      <p class="tile-foot">${esc(uvFoot)}</p>
    </section>
    ${aqiTile(air?.aqi)}
    ${pollenTile(tomorrow ? air?.pollenTomorrow : air?.pollen, day.label)}
    ${tile('Niederschlag', U.precip(hourPrecip), `Nächste ${PRECIP_SUM_H}h: ${U.precip(sum24)}`, { fx: precipFx(shownPrecip, snowy) })}
    ${tile('Luftdruck', U.pressure(c.pressure), `Tendenz ${trend}`)}`;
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


