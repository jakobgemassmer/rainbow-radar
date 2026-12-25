// Wetterkopf von „Heute“: links jetzt, rechts Lage und Spanne, darunter das Tagesfazit (js/day-text.js). Waagerecht darüber wischen
// führt durch die nächsten 24 Stunden – Himmel, Zahl, Symbol und Text gehen mit, beim Loslassen läuft er zurück auf jetzt.
// (Für Tastatur und Bildschirmleser stehen dieselben Stunden in der Leiste darunter.)
import { wxIcon } from './icons.js';
import { wxText, wxIconKey, skyClass } from './weathercodes.js';
import * as U from './units.js';
import { heroFx } from './fx.js';
import { fmtHour, dayKey } from './time.js';
import { esc, reducedMotion } from './util.js';
import { morph } from './morph.js';
import { dayText, dayRange } from './day-text.js';
import { frozen } from './config/freeze.js';
import { HOUR_COUNT } from './config/display.js';

/** x: { temp, feels, code, isDay }, text: Sätze als HTML, at: Anteil des Wegs durch die Stunden (0 = jetzt) */
function inner(d, now, x, text, at = 0) {
  const { hi, lo } = dayRange(d, now), cond = wxText(x.code, x.isDay);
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
      <i class="hero-way" style="--at:${at.toFixed(3)}" aria-hidden="true"></i>`;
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

/** Wetterkopf: höchstens zwei Zeilen Fazit (sonst fallen die unwichtigeren Sätze weg, zuletzt wird die Schrift kleiner), und
 *  lange Wetterwörter neben großen Zahlen („Gefrierender Nieselregen“) rücken Zahl und Symbol zusammen */
const HERO_FIT = frozen({ lines: 2, minPx: 13 });
export function fitHero(root) {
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
let hour = 0, raf = 0; // gezeigte Stunde ab jetzt

/** Kopf auf Stunde k ab jetzt stellen (0: jetzt). Das berührte Element bleibt stehen, nur sein Inhalt ändert sich */
function showHour(root, d, now, k) {
  const el = root.querySelector('.hero-now');
  if (!el || k === hour) return;
  const h = d.hourly, i = d.hourIndex + k, was = el.dataset.fx ?? `${d.current.code}|${!!d.current.isDay}`;
  const x = k ? { temp: h.temp[i], feels: h.feels[i], code: h.code[i], isDay: h.isDay[i] === 1 } : d.current, is = `${x.code}|${!!x.isDay}`;
  hour = k;
  const day = dayKey(h.time[i], d.tz) === dayKey(now, d.tz) ? 'Heute' : 'Morgen', at = k / (HOUR_COUNT - 1);
  const text = `<b>${day}, ${fmtHour(h.time[i], d.tz)}</b><br>${[h.pop[i] != null && `Niederschlag ${U.percent(h.pop[i])}`, h.wind[i] != null && `Wind ${U.wind(h.wind[i])}`].filter(Boolean).join(' · ')}`;
  const fx = el.querySelector('.hero-fx'), fxHtml = is === was ? fx.innerHTML : heroFx(x.code, x.isDay);
  el.dataset.fx = is;
  el.className = skyOf(x);
  morph(el, `<div class="hero-fx">${fxHtml}</div>${(k ? inner(d, now, x, text, at) : nowInner(d, now))}`);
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
    const { d, now } = get(), last = Math.min(HOUR_COUNT, d.hourly.time.length - d.hourIndex) - 1;
    showHour(root, d, now, Math.max(0, Math.min(last, k0 + Math.round((x0 - e.touches[0].clientX) / SCRUB.hourPx))));
  }, { passive: true });
  const end = () => {
    if (state !== 'drag') return;
    state = '';
    const { d, now } = get(), from = hour, t0 = performance.now();
    if (reducedMotion()) { showHour(root, d, now, 0); return; }
    const step = (t) => {
      const k = Math.max(0, from - Math.floor((t - t0) / SCRUB.backMs));
      showHour(root, d, now, k);
      if (k) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  };
  root.addEventListener('touchend', end);
  root.addEventListener('touchcancel', end);
}
