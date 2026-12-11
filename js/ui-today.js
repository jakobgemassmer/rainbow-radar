// Ansicht "Heute": aktueller Zustand, 24-Stunden-Leiste, Verlaufsdiagramm, Detailkacheln.
import { wxIcon, uiIcon, popIcon } from './icons.js';
import { fitTiles } from './fit.js';
import { wxText, wxIconKey, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { canInstall, standalone } from './install.js';
import { shareIconKey } from './share.js';
import { LOGO_MARK } from './logo-mark.js';
import { heroFx, precipFx, windStreaks, swayStyle, fxPhase } from './fx.js';
import { fmtHour, fmtTime, fmtHM, fmtAgo, dayKey } from './time.js';
import { hourChart, autoResize, precipLegend } from './charts.js';
import { esc, placeSubtitle } from './util.js';
import { errorText, precipKind } from './api.js';
import { warningBanner } from './ui-warnings.js';
import { timeline, rainText, barHeight, modelAt, heroCode, radarHours } from './rain-soon.js';
import { pollenSelection, POLLEN_LEVELS } from './air.js';
import { getSettings } from './state.js';

// Aktualisieren-Knopf nur ohne Touch: auf Handy/Tablet geht das per Nach-unten-Ziehen (js/ptr.js)
const hasTouch = 'ontouchstart' in window;

let stopResize = null;

export function renderToday(root, ctx) {
  stopResize?.();
  stopResize = null;
  const { place, fc, loading, error, isGps, isFav } = ctx;

  if (!place && !isGps) {
    root.innerHTML = `
      <div class="empty-state">
        ${LOGO_MARK}
        <h1>Willkommen bei Rainbow Radar</h1>
        <p>Wähle einen Ort, um das Wetter zu sehen.</p>
        <button type="button" class="btn btn-primary" data-action="goto-places">Ort suchen</button>
      </div>`;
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
        ${hasTouch ? '' : `<button type="button" class="icon-btn ${loading ? 'spinning' : ''}" data-action="refresh" aria-label="Aktualisieren" ${loading ? 'aria-busy="true"' : ''}>${uiIcon('refresh')}</button>`}
      </div>
    </header>
    <div id="warn-slot"></div>`;

  if (!fc) {
    if (error) {
      root.innerHTML = header + errorCard(error);
    } else {
      root.innerHTML = header + skeleton();
    }
    return;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  // Radar-Hochrechnung am Ort, abgeglichen mit dem Modell (Stundenleiste); „jetzt“ stimmt mit dem Radar überein
  const rainP = ctx.rain ? timeline(ctx.rain, nowSec, modelAt(fc.data.hourly)) : null;
  const code = heroCode(fc.data, ctx.rain, nowSec); // wie in der Favoritenliste („Orte“)
  // „Jetzt“ und die nächste Stunde (Menge, Regenrisiko, Symbol) ebenfalls mit dem Radar abgeglichen
  const hourly = radarHours(fc.data.hourly, fc.data.hourIndex, rainP, nowSec);
  const d = code === fc.data.current.code && hourly === fc.data.hourly ? fc.data : { ...fc.data, current: { ...fc.data.current, code }, hourly };
  const c = d.current;
  const tz = d.tz;
  const iconKey = wxIconKey(c.code, c.isDay);
  const cond = wxText(c.code, c.isDay);
  const todayIdx = Math.max(0, d.daily.time.findIndex((t) => dayKey(t, tz) === dayKey(c.time, tz)));

  const status = statusLine(fc, error);

  root.innerHTML = header.replace('<div id="warn-slot"></div>', () => `<div id="warn-slot">${warningBanner(ctx.warnings, tz)}</div>`) + `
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

    <section class="card h24-card" aria-label="Nächste 24 Stunden">
      ${rainBlock(rainP, tz)}
      <ol class="hourly" tabindex="0" aria-label="Stündliche Vorhersage, horizontal scrollbar">${hourlyItems(d)}</ol>
      <div class="hour-detail" id="hour-detail" aria-live="polite" hidden></div>
    </section>

    <section class="card" aria-labelledby="chart-title">
      <h2 class="card-title" id="chart-title">Temperatur &amp; Niederschlag</h2>
      <div class="chart" id="chart24" role="img" aria-label="${esc(chartLabel(d))}"></div>
      <div class="legend" aria-hidden="true">
        <span><i class="lg-line lg-temp"></i>Temperatur</span>
        ${precipLegend(d.hourly, d.hourIndex, 25)}
      </div>
    </section>

    ${sunTile(d, todayIdx, nowSec, ctx.sunObs)}
    ${windTile(c)}
    <div class="tiles tiles-today">${tiles(d, todayIdx, ctx.air)}</div>`;

  const chartEl = root.querySelector('#chart24');
  const draw = () => hourChart(chartEl, { hourly: d.hourly, tz, start: d.hourIndex, count: 25 });
  draw();
  const stopChart = autoResize(chartEl, draw);
  const fit = () => fitTiles(root);
  fit();
  document.fonts?.ready.then(fit);
  const stopFit = autoResize(root.querySelector('.tiles'), fit);
  stopResize = () => { stopChart(); stopFit(); };

  lastData = d;
  if (openHour != null) showHourDetail(root, openHour, false);
  if (!root.dataset.wired) {
    root.dataset.wired = '1';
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
  if (panel) { panel.hidden = true; panel.innerHTML = ''; }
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
  const code = isNow ? d.current.code : h.code[i];
  const label = isNow ? 'Jetzt' : fmtHour(h.time[i], d.tz);
  const snow = h.snow[i] || 0;
  const cell = (k, v) => `<div class="hd-cell"><span class="hd-k">${k}</span><span class="hd-v">${v}</span></div>`;
  panel.innerHTML = `
    <p class="hd-title"><strong>${esc(label)}</strong> · ${esc(wxText(code, isDay))}</p>
    <div class="hd-grid">
      ${cell(`${popIcon(precipKind(h.precip[i], h.snow[i], code, h.temp[i]))} Risiko`, h.pop[i] != null ? Math.round(h.pop[i]) + ' %' : '–')}
      ${cell('Menge', U.precip(h.precip[i] || 0))}
      ${snow > 0 ? cell('Neuschnee', U.fmtNum(snow, 1) + ' cm') : cell('Bewölkung', U.percent(h.cloud[i]))}
      ${cell('Temperatur', `${U.temp(isNow ? d.current.temp : h.temp[i])} <span class="muted">(gef. ${U.temp(h.feels[i])})</span>`)}
      ${cell('Wind/Böen', `${U.wind(h.wind[i], false)}/${U.wind(h.gust[i], false)} <span class="muted">${U.windUnit()}</span>`)}
      ${cell('Luftfeuchte', U.percent(h.rh[i]))}
    </div>`;
  panel.hidden = false;
  if (userAction) {
    const strip = btn.closest('.hourly');
    const li = btn.parentElement;
    const target = li.offsetLeft - strip.clientWidth / 2 + li.offsetWidth / 2;
    if (target < strip.scrollLeft || li.offsetLeft + li.offsetWidth > strip.scrollLeft + strip.clientWidth) {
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
      <p class="hero-cond"><span class="sk sk-text" style="width:8em"></span></p>
      <p class="hero-sub"><span class="sk sk-text" style="width:12em"></span></p>
    </section>
    <section class="card h24-card">
      <div class="hourly sk-row">${'<span class="sk sk-hour"></span>'.repeat(7)}</div></section>
    <section class="card"><div class="sk sk-chart"></div></section>`;
}

function errorCard(err) {
  return `
    <section class="card error-card" role="alert">
      ${uiIcon(err.kind === 'offline' ? 'offline' : 'info', 'ui-ic ui-ic-xl')}
      <p>${esc(errorText(err))}</p>
      <button type="button" class="btn btn-primary" data-action="refresh">Erneut versuchen</button>
    </section>`;
}

/** „Regen in X Minuten“: Satz und Balken (5-min-Schritte, 90 min) aus der Radar-Hochrechnung am Ort */
/** „Regen in X Minuten“: nur wenn in den nächsten 90 Minuten Regen oder Schnee fällt oder aufhört */
function rainBlock(p, tz) {
  const txt = rainText(p, tz);
  if (!txt) return '';
  const icon = txt.kind === 'snow' ? 'snow' : p.some((x) => x.wet && x.rate >= 5) ? 'heavy-rain' : 'rain';
  return `
    <div class="nc" id="rain-soon">
      <div class="nc-head">${wxIcon(icon, 'wx nc-ic')}
        <p class="nc-txt"><strong>${esc(txt.title)}</strong><span>${esc(txt.sub)}</span></p>
      </div>
      <div class="nc-bars" aria-hidden="true">${p.map((x) => `<i class="${x.wet ? (x.snow ? 'snow' : '') : 'dry'}${x.sure ? '' : ' unsure'}" style="height:${x.wet ? Math.round(barHeight(x) * 100) : 6}%"></i>`).join('')}</div>
      <div class="nc-axis" aria-hidden="true"><span>Jetzt</span><span>+30 min</span><span>+60 min</span><span>+90 min</span></div>
    </div>`;
}

function hourlyItems(d) {
  const h = d.hourly;
  const tz = d.tz;
  const start = d.hourIndex;
  const end = Math.min(h.time.length, start + 25);
  const out = [];
  for (let i = start; i < end; i++) {
    const isNow = i === start;
    const isDay = h.isDay[i] === 1;
    const code = isNow ? d.current.code : h.code[i];
    const tmp = isNow ? d.current.temp : h.temp[i];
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
  const s = d.hourIndex, e = Math.min(h.time.length, s + 25);
  let tmin = Infinity, tmax = -Infinity, sum = 0;
  for (let i = s; i < e; i++) {
    if (h.temp[i] != null) { tmin = Math.min(tmin, h.temp[i]); tmax = Math.max(tmax, h.temp[i]); }
    sum += h.precip[i] || 0;
  }
  return `Temperaturverlauf der nächsten 24 Stunden zwischen ${U.temp(tmin, true)} und ${U.temp(tmax, true)}, Niederschlag gesamt ${U.precip(sum)}.`;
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
        ${compassRose(dir, c.wind, c.gust)}
      </div>
    </section>`;
}

// Tageszeit für die Himmelsfarbe der Sonnenkachel
const TWILIGHT = 30 * 60, GLOW = 90 * 60;
function skyPhase(now, rise, set, isDay) {
  if (!rise || !set || set <= rise) return isDay ? 'day' : 'night'; // Polartag/-nacht
  if (now < rise - TWILIGHT || now > set + TWILIGHT) return 'night';
  if (now < rise + GLOW) return 'dawn';
  if (now > set - GLOW) return 'dusk';
  return 'day';
}

// Sonne mit Strahlen (SVG, um cx/cy)
function sunGlyph(cx, cy) {
  let rays = '';
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    const x1 = cx + Math.cos(a) * 10.5, y1 = cy + Math.sin(a) * 10.5, x2 = cx + Math.cos(a) * 14, y2 = cy + Math.sin(a) * 14;
    rays += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  return `<g class="sa-sun"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="12" class="sa-glow"/><path d="${rays}" class="sa-rays"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7.5" class="sa-core"/></g>`;
}

const STARS = [[18, 12, 1.1], [44, 26, 0.8], [70, 8, 1.2], [96, 20, 0.7], [128, 10, 0.9], [150, 30, 0.7], [186, 14, 1], [112, 36, 0.6], [30, 44, 0.6], [176, 46, 0.7]];

/** Welcher Sonnentag gezeigt wird: heute, ab 30 Min. nach Sonnenuntergang der nächste */
export function sunDay(d, ti, now) {
  const set = d.daily.sunset[ti];
  if (set && now > set + TWILIGHT && ti + 1 < d.daily.time.length) return { i: ti + 1, label: 'Morgen' };
  return { i: ti, label: 'Heute' };
}

/**
 * Sonnenanteil je Zeitschritt zwischen Auf- und Untergang: [{ a, b, s }], s = 0…1.
 * Open-Meteo liefert die Sekunden Sonne des VORHERGEHENDEN Schritts; angeschnittene
 * Schritte (Auf-/Untergang) werden auf ihren hellen Teil bezogen. Lücken → [].
 */
export function sunSteps(series, step, rise, set) {
  const out = [];
  const { time, sunshine } = series || {};
  if (!time || !sunshine) return out;
  for (let k = 0; k < time.length; k++) {
    const a = Math.max(time[k] - step, rise), b = Math.min(time[k], set);
    if (b <= a) continue;
    if (sunshine[k] == null) return [];
    out.push({ a, b, s: Math.min(1, sunshine[k] / (b - a)) });
  }
  // nur verwenden, wenn der ganze helle Tag abgedeckt ist
  return out.length && out[0].a === rise && out.at(-1).b === set ? out : [];
}
const sunLevel = (s) => (s >= 0.6 ? 'sun' : s >= 0.25 ? 'part' : 'cloud');

/**
 * Gemessene Sekunden Sonne auf Zeitschritte verteilen: im Verhältnis des Modells
 * (ohne Modellsonne gleichmäßig), kein Schritt über seine eigene Länge.
 */
export function spread(steps, sec) {
  const len = steps.map((st) => st.b - st.a);
  const val = new Array(steps.length).fill(0);
  let left = Math.min(sec, len.reduce((a, l) => a + l, 0));
  let open = steps.map((_, k) => k);
  while (left > 0.5 && open.length) {
    const w = open.map((k) => steps[k].s * len[k]);
    const sw = w.reduce((a, x) => a + x, 0);
    const weights = sw > 0 ? w : open.map((k) => len[k]);
    const tot = weights.reduce((a, x) => a + x, 0);
    let used = 0;
    const next = [];
    open.forEach((k, j) => {
      const add = Math.min(len[k] - val[k], (left * weights[j]) / tot);
      val[k] += add; used += add;
      if (len[k] - val[k] > 0.5) next.push(k);
    });
    left -= used;
    if (used < 0.5) break;
    open = next;
  }
  return steps.map((st, k) => ({ a: st.a, b: st.b, s: val[k] / len[k] }));
}

/**
 * Gemessene Stunden (DWD-Station) zwischen Auf- und Untergang: [{ a, b, s, t, sec }].
 * t = Ende der Stunde, sec = gemessene Sekunden Sonne.
 */
export function obsSteps(obs, rise, set) {
  const out = [];
  for (const o of obs?.hours || []) {
    const a = Math.max(o.t - 3600, rise), b = Math.min(o.t, set);
    if (b > a) out.push({ a, b, s: Math.min(1, o.sec / (b - a)), t: o.t, sec: Math.min(o.sec, b - a) });
  }
  return out;
}

/** Abschnitte für den Bogen: Viertelstunden (sonst Stunden), vergangene Stunden gemessen, gleiche Stufen zusammengefasst */
export function sunRuns(d, rise, set, obs = null) {
  let steps = sunSteps(d.m15, 900, rise, set);
  if (!steps.length) steps = sunSteps(d.hourly, 3600, rise, set);
  const meas = steps.length ? obsSteps(obs, rise, set) : [];
  for (const m of meas) {
    // gemessene Stunde: Summe aus der Messung, Verteilung auf die Viertelstunden nach dem Modell
    const inside = steps.filter((st) => st.a >= m.a && st.b <= m.b);
    const rest = steps.filter((st) => !(st.a >= m.a && st.b <= m.b));
    steps = [...rest, ...(inside.length ? spread(inside, m.sec) : [m])].sort((x, y) => x.a - y.a);
  }
  const runs = [];
  for (const st of steps) {
    const lv = sunLevel(st.s), last = runs.at(-1);
    if (last && last.lv === lv) last.b = st.b;
    else runs.push({ a: st.a, b: st.b, lv });
  }
  return runs;
}

/**
 * Sonnenstunden des Tages; mit Messwerten: gemessen (vergangene Stunden) + Vorhersage (Rest).
 * Die Vorhersage für den Rest stammt aus denselben Stundenwerten wie der Tageswert.
 */
export function sunTotal(d, i, meas) {
  const sh = d.daily.sunshine[i];
  if (sh == null || !meas.length) return sh;
  let model = 0;
  for (const m of meas) {
    const k = d.hourly.time.indexOf(m.t);
    if (k < 0 || d.hourly.sunshine?.[k] == null) return sh;
    model += d.hourly.sunshine[k];
  }
  return Math.max(0, sh - model + meas.reduce((a, m) => a + m.sec, 0));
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
  const sh = sunTotal(d, day.i, meas);
  const sunTxt = sh != null ? `${fmtHM(sh)} Sonnenstunden` : '';
  let arc = '';
  if (rise && set && set > rise) {
    const frac = (t) => Math.max(0, Math.min(1, (t - rise) / (set - rise)));
    const pt = (t) => { const a = Math.PI * (1 - frac(t)); return `${(100 + Math.cos(a) * 80).toFixed(1)} ${(70 - Math.sin(a) * 56).toFixed(1)}`; };
    const up = now >= rise && now <= set;
    const a = Math.PI * (1 - frac(now));
    const cx = 100 + Math.cos(a) * 80, cy = 70 - Math.sin(a) * 56;
    const night = phase === 'night';
    // Bogen stückweise (Viertelstunden): gelb = sonnig, hellgelb = teils sonnig, grau = bewölkt
    // durchgehender Bogen: Abschnitte stoßen aneinander (minimal überlappend, keine Haarlinien);
    // nur die Enden am Horizont sind rund – deshalb diese zuerst, die übrigen darüber
    const runs = sunRuns(d, rise, set, meas.length ? obs : null);
    const ov = 0.002 * (set - rise);
    const seg = (r, cls) => `<path d="M${pt(r.a > rise ? r.a - ov : r.a)}A80 56 0 0 1 ${pt(r.b)}" class="sa-seg ${cls} lv-${r.lv}"/>`;
    const segs = runs.length ? seg(runs[0], 'sa-end') + (runs.length > 1 ? seg(runs.at(-1), 'sa-end') : '')
      + runs.slice(1, -1).map((r) => seg(r, '')).join('') : '';
    arc = `<svg class="sun-arc" viewBox="0 0 200 84" aria-hidden="true">
      ${night ? `<g class="sa-stars">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" style="--d:${fxPhase(3.6, (x * 7 + y) % 10 / 10)}"/>`).join('')}</g>
        <path class="sa-moon" d="M170 8a11 11 0 1 0 9 17a9 9 0 1 1-9-17z"/>` : ''}
      ${segs || `<path d="M20 70A80 56 0 0 1 180 70" class="sa-path"/>
      ${up ? `<path d="M20 70A80 56 0 0 1 ${cx.toFixed(1)} ${cy.toFixed(1)}" class="sa-done"/>` : ''}`}
      <path d="M6 70H194" class="sa-horizon"/>
      ${sunTxt ? `<text x="100" y="62" class="sa-txt">${sunTxt}</text>` : ''}
      ${up ? sunGlyph(cx, cy) : ''}
    </svg>`;
  }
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

  // UV
  const uv = c.uv;
  const uvMax = d.daily.uvMax[ti];
  const uvPos = Math.min(100, ((c.isDay ? uv || 0 : 0) / 11) * 100);
  const uvFoot = uvMax != null ? `Max. ${U.fmtNum(Math.round(uvMax))} – ${U.uvLevel(uvMax).label.toLowerCase()}` : '';

  // Niederschlag
  let sum24 = 0;
  let snow24 = 0;
  for (let i = s; i < Math.min(h.time.length, s + 24); i++) { sum24 += h.precip[i] || 0; snow24 += h.snow?.[i] || 0; }
  // Animation nur, wenn der angezeigte Wert über 0 liegt (nicht bei "0 mm" oder gerundet "0,0")
  const shownPrecip = parseFloat(U.precip(c.precip ?? 0, false).replace(',', '.')) || 0;
  const snowy = [71, 73, 75, 77, 85, 86, 171].includes(c.code) || (snow24 > 0 && snow24 / 0.7 >= sum24 * 0.5); // 1 mm ≈ 0,7 cm Schnee

  // Druck-Tendenz (3 h)
  const p0 = h.pressure[s], pPrev = h.pressure[s - 3] ?? null, pNext = h.pressure[s + 3] ?? null;
  const ref = pPrev != null ? p0 - pPrev : pNext != null ? pNext - p0 : 0;
  const trend = ref > 1 ? 'steigend' : ref < -1 ? 'fallend' : 'konstant';


  // Pollen: Heute bzw. ab 30 Min. nach Sonnenuntergang Morgen – wie die Sonnenkachel
  const pollenDay = sunDay(d, ti, Math.floor(Date.now() / 1000));

  return `
    ${tile('Luftfeuchtigkeit', U.percent(c.rh), c.dew != null ? `Taupunkt ${U.temp(c.dew)}` : '')}
    <section class="tile" aria-labelledby="t-uv">
      <h3 class="tile-title" id="t-uv">UV-Index</h3>
      <p class="tile-big">${c.isDay && uv != null ? U.fmtNum(Math.round(uv)) : '0'}</p>
      <div class="uv-bar" aria-hidden="true"><i style="left:${uvPos}%"></i></div>
      <p class="tile-foot">${esc(uvFoot)}</p>
    </section>
    ${aqiTile(air?.aqi)}
    ${pollenTile(pollenDay.label === 'Morgen' ? air?.pollenTomorrow : air?.pollen, pollenDay.label)}
    ${tile('Niederschlag', U.precip(c.precip ?? 0), `Nächste 24 h: ${U.precip(sum24)}`, precipFx(shownPrecip, snowy))}
    ${tile('Luftdruck', U.pressure(c.pressure), `Tendenz ${trend}`)}`;
}

// Europäischer Luftqualitätsindex: Zahl, Stufe, Skala 0…100, Hauptschadstoff
const AQI_POLLUTANT = { Stickstoffdioxid: 'NO₂' };
function aqiTile(aqi) {
  if (!aqi) return '';
  const pos = Math.min(100, Math.max(0, aqi.value));
  const foot = aqi.main ? `Vor allem ${AQI_POLLUTANT[aqi.main] || aqi.main}` : 'Saubere Luft';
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

function tile(title, value, foot, fx = '') {
  const id = 't-' + title.toLowerCase().replace(/[^a-zäöü]/g, '');
  return `<section class="tile${fx ? ' has-fx' : ''}" aria-labelledby="${id}">${fx}
    <h3 class="tile-title" id="${id}">${esc(title)}</h3>
    <p class="tile-big">${value}</p>
    <p class="tile-foot">${esc(foot)}</p>
  </section>`;
}

/** Kompass: Zifferblatt mit Teilstrichen und Himmelsrichtungen, Navigationspfeil in Windrichtung */
function compassRose(dir, wind, gust) {
  let minor = '', major = '';
  for (let i = 0; i < 72; i++) {
    if (i % 18 === 0) continue; // Platz für N/O/S/W
    const a = (i * 5 * Math.PI) / 180;
    const mid = i % 6 === 0;
    const r1 = mid ? 46 : 49;
    const seg = `M${(60 + Math.sin(a) * r1).toFixed(1)} ${(60 - Math.cos(a) * r1).toFixed(1)}L${(60 + Math.sin(a) * 54).toFixed(1)} ${(60 - Math.cos(a) * 54).toFixed(1)}`;
    if (mid) major += seg; else minor += seg;
  }
  // Pfeil zeigt, wohin der Wind weht; Punkt am Rand markiert, woher er kommt
  const rot = dir == null ? 0 : (dir + 180) % 360;
  const fromA = dir == null ? 0 : (dir * Math.PI) / 180;
  return `<svg class="compass" viewBox="0 0 120 120" aria-hidden="true">
    <circle cx="60" cy="60" r="58" class="c-face"/>
    <path d="${minor}" class="c-minor"/><path d="${major}" class="c-major"/>
    <text x="60" y="11" class="c-lbl c-n">N</text><text x="109" y="60" class="c-lbl">O</text>
    <text x="60" y="109" class="c-lbl">S</text><text x="11" y="60" class="c-lbl">W</text>
    <defs><clipPath id="c-clip"><circle cx="60" cy="60" r="33"/></clipPath></defs>
    <circle cx="60" cy="60" r="34" class="c-inner"/>
    ${dir == null ? '' : `
    <circle cx="${(60 + Math.sin(fromA) * 40).toFixed(1)}" cy="${(60 - Math.cos(fromA) * 40).toFixed(1)}" r="3.2" class="c-from"/>
    <g transform="rotate(${rot.toFixed(0)} 60 60)">
      ${windStreaks(wind)}
      <g class="c-sway" style="${swayStyle(wind, gust)}">
        <path d="M60 33 78 84 60 74 42 84Z" class="c-arrow"/>
        <path d="M60 33 60 74 42 84Z" class="c-arrow-shade"/>
      </g>
    </g>`}
  </svg>`;
}
