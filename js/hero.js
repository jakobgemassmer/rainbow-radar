// Wetterkopf von „Heute“: links jetzt, rechts Lage und Spanne, darunter das Tagesfazit (js/day-text.js). Waagerecht darüber wischen
// führt durch die Stunden, nach rechts bis 24 Stunden voraus, nach links zurück bis zum Anfang des Tages – Himmel, Zahl, Symbol und
// Text gehen mit, beim Loslassen läuft er zurück auf jetzt. Die Zeitleiste am unteren Rand zeigt, dass das geht und wo man ist.
// Ab sehr großer Schrift (js/wide.js: big-text) steht alles untereinander, ohne Fazit.
// (Für Tastatur und Bildschirmleser stehen dieselben Stunden in der Leiste darunter.)
import { wxIcon } from './icons.js';
import { wxText, wxIconKey, skyClass, SNOW_CODES } from './weathercodes.js';
import { isRainHour } from './days.js';
import * as U from './units.js';
import { heroFx } from './fx.js';
import { fmtHour, dayKey, localParts } from './time.js';
import { esc, reducedMotion } from './util.js';
import { morph } from './morph.js';
import { dayText, dayRange } from './day-text.js';
import { frozen } from './config/freeze.js';
import { HOUR_COUNT } from './config/display.js';

/** Zeitleiste: weitere Uhrzeiten alle everyH Stunden, Abstand der Beschriftungen, Rand (%), ab dem sie bündig steht statt mittig */
const WAY = frozen({ everyH: 6, gapPx: 10, edgePct: 6 });
/** Stunden ab jetzt, durch die man wischen kann: [früheste (≤ 0), späteste] */
const reach = (d) => [-Math.min(HOUR_COUNT - 1, d.hourIndex), Math.min(HOUR_COUNT, d.hourly.time.length - d.hourIndex) - 1];

/** x: { temp, feels, code, isDay }, text: Sätze als HTML, k: gezeigte Stunde ab jetzt */
function inner(d, now, x, text, k = 0) {
  const { hi, lo } = dayRange(d, now), cond = wxText(x.code, x.isDay), [first, last] = reach(d), at = last > first ? (k - first) / (last - first) : 0;
  return `<div class="hero-main">
        <div class="hero-temp" aria-label="Temperatur ${U.temp(x.temp, true)}">${U.temp(x.temp)}</div>
        ${wxIcon(wxIconKey(x.code, x.isDay), 'wx wx-hero', cond)}
        <div class="hero-side">
          <p class="hero-cond" lang="de">${esc(cond)}</p>
          ${hi != null && lo != null ? `<p class="hero-range"><span aria-label="Höchstwert ${U.temp(hi)}">↑ ${U.temp(hi)}</span> <span aria-label="Tiefstwert ${U.temp(lo)}">↓ ${U.temp(lo)}</span></p>` : ''}
          <p class="hero-sub">Gefühlt ${U.temp(x.feels)}</p>
        </div>
      </div>
      <p class="hero-text"><span>${text}</span></p>
      ${way(d, at, k)}`;
}
/** Zeitleiste am unteren Rand: Regen- und Schneestunden farbig, der Griff steht auf der gezeigten Stunde. Die Beschriftungen stehen
 *  nach Wichtigkeit: Was einer früheren zu nah kommt, blendet fitHero aus. now: gezeigte Uhrzeit, nur bei sehr großer Schrift */
function way(d, at, k) {
  const h = d.hourly, i0 = d.hourIndex, [first, last] = reach(d), pct = (x) => ((x - first) / Math.max(1, last - first)) * 100;
  let rain = '';
  for (let a = first; a < last; a++) {
    if (!isRainHour(d, i0 + a)) continue;
    const snow = SNOW_CODES.has(h.code[i0 + a]);
    let b = a + 1;
    while (b < last && isRainHour(d, i0 + b) && SNOW_CODES.has(h.code[i0 + b]) === snow) b++;
    rain += `<i class="hw-wet${snow ? ' snow' : ''}" style="left:${pct(a).toFixed(1)}%;width:${(pct(b) - pct(a)).toFixed(1)}%"></i>`;
    a = b - 1;
  }
  const clock = (x) => fmtHour(h.time[i0 + x], d.tz), mark = (x, text, cls = '') => {
    const p = pct(x), side = p < WAY.edgePct ? ' hw-l' : p > 100 - WAY.edgePct ? ' hw-r' : '';
    return `<span class="hw-t${cls}${side}" style="left:${p.toFixed(1)}%">${text}</span>`;
  };
  const marks = [mark(0, 'Jetzt')], more = [];
  if (first < 0) marks.push(mark(first, clock(first)));
  marks.push(mark(last, clock(last)));
  for (let x = first + 1; x < last; x++) {
    const { h: hour24 } = localParts(h.time[i0 + x], d.tz);
    if (!hour24) marks.push(mark(x, 'Morgen'));
    else if (x && hour24 % WAY.everyH === 0) more.push(mark(x, clock(x)));
  }
  return `<div class="hero-way" style="--at:${at.toFixed(3)}" aria-hidden="true">${rain}<i class="hw-knob"></i>${marks.join('')}${more.join('')}${k ? mark(k, clock(k), ' hw-now') : ''}</div>`;
}
const nowInner = (d, now) => inner(d, now, d.current, dayText(d, now).map((t) => `<span class="ht">${esc(t)}</span>`).join(' '));
const skyOf = (x) => `hero hero-now ${skyClass(x.code, x.isDay)}`;

export function heroHtml(d, now) {
  const c = d.current;
  hour = 0;
  cancelAnimationFrame(raf);
  return `<section class="${skyOf(c)}" aria-labelledby="today-title">
      <div class="hero-fx">${heroFx(c.code, c.isDay)}</div>
      ${nowInner(d, now)}
    </section>`;
}

/** Beschriftung der Zeitleiste: Was eine wichtigere (weiter vorn) berührt, fällt weg */
function fitWay(root) {
  const el = root.querySelector('.hero-way');
  if (!el?.offsetParent) return;
  const taken = [], marks = [...el.querySelectorAll('.hw-t:not(.hw-now)')];
  for (const m of marks) m.hidden = false;
  const at = marks.map((m) => m.getBoundingClientRect());
  marks.forEach((m, i) => {
    const r = at[i];
    if (taken.some((t) => r.left < t.right + WAY.gapPx && r.right > t.left - WAY.gapPx)) m.hidden = true; else taken.push(r);
  });
}

/** Wetterkopf: höchstens zwei Zeilen Fazit (sonst fallen die unwichtigeren Sätze weg, zuletzt wird die Schrift kleiner), und
 *  lange Wetterwörter neben großen Zahlen („Gefrierender Nieselregen“) rücken Zahl und Symbol zusammen */
const HERO_FIT = frozen({ lines: 2, minPx: 13 });
export function fitHero(root) {
  fitWay(root);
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

// ---------- Durch den Tag wischen ----------

const SCRUB = frozen({ lockPx: 9, hourPx: 10, backMs: 28 }); // ab hier zählt es als Wischen; Weg je Stunde; Rücklauf je Stunde
let hour = 0, raf = 0; // gezeigte Stunde ab jetzt (negativ: vorher)

/** Kopf auf Stunde k ab jetzt stellen (0: jetzt). Das berührte Element bleibt stehen, nur sein Inhalt ändert sich */
function showHour(root, d, now, k) {
  const el = root.querySelector('.hero-now');
  if (!el || k === hour) return;
  const h = d.hourly, i = d.hourIndex + k, was = el.dataset.fx ?? `${d.current.code}|${!!d.current.isDay}`;
  const x = k ? { temp: h.temp[i], feels: h.feels[i], code: h.code[i], isDay: h.isDay[i] === 1 } : d.current, is = `${x.code}|${!!x.isDay}`;
  hour = k;
  const day = dayKey(h.time[i], d.tz) === dayKey(now, d.tz) ? 'Heute' : 'Morgen';
  const text = `<b>${day}, ${fmtHour(h.time[i], d.tz)}</b><br>${[k < 0 ? h.precip[i] != null && `Niederschlag ${U.precip(h.precip[i])}` : h.pop[i] != null && `Niederschlag ${U.percent(h.pop[i])}`, h.wind[i] != null && `Wind ${U.wind(h.wind[i])}`].filter(Boolean).join(' · ')}`;
  const fx = el.querySelector('.hero-fx'), fxHtml = is === was ? fx.innerHTML : heroFx(x.code, x.isDay);
  el.dataset.fx = is;
  el.className = skyOf(x);
  morph(el, `<div class="hero-fx">${fxHtml}</div>${(k ? inner(d, now, x, text, k) : nowInner(d, now))}`);
  fitHero(root);
}

/** get: () => { d, now } – die gezeigten Daten */
export function watchHero(root, get) {
  let x0 = 0, y0 = 0, k0 = 0, state = '';
  root.addEventListener('touchstart', (e) => {
    state = '';
    if (e.touches.length !== 1 || !e.target.closest('.hero-now') || !get().d) return;
    cancelAnimationFrame(raf);
    [x0, y0, k0, state] = [e.touches[0].clientX, e.touches[0].clientY, hour, 'wait'];
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    if (!state) return;
    const dx = e.touches[0].clientX - x0, dy = e.touches[0].clientY - y0;
    if (state === 'wait') {
      if (Math.hypot(dx, dy) < SCRUB.lockPx) return;
      if (Math.abs(dx) <= Math.abs(dy)) { state = ''; return; }
      state = 'drag';
      x0 += Math.sign(dx) * SCRUB.lockPx;
    }
    e.stopPropagation(); // Ziehen zum Aktualisieren (js/ptr.js) bleibt aus
    const { d, now } = get(), [first, last] = reach(d);
    showHour(root, d, now, Math.max(first, Math.min(last, k0 + Math.round((e.touches[0].clientX - x0) / SCRUB.hourPx))));
  }, { passive: true });
  const end = () => {
    if (state !== 'drag') return;
    state = '';
    const { d, now } = get(), from = hour, t0 = performance.now();
    if (reducedMotion()) { showHour(root, d, now, 0); return; }
    const step = (t) => {
      const k = Math.sign(from) * Math.max(0, Math.abs(from) - Math.floor((t - t0) / SCRUB.backMs));
      showHour(root, d, now, k);
      if (k) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  root.addEventListener('touchend', end);
  root.addEventListener('touchcancel', end);
}
