// Wetterkopf von „Heute“: links jetzt, rechts Lage und Spanne, darunter das Tagesfazit (js/day-text.js). Waagerecht darüber wischen
// führt durch die Stunden, nach rechts bis 24 Stunden voraus, nach links zurück bis zum Anfang des Tages – Himmel, Zahl, Symbol und
// Text gehen mit, beim Loslassen läuft er zurück. Eine angetippte Stunde der Leiste darunter (js/ui-today.js) hält er fest.
// Die Zeitleiste am unteren Rand zeigt, dass das geht und wo man ist.
// Ab sehr großer Schrift (js/wide.js: big-text) steht alles untereinander, das Fazit unter den Werten.
// (Tastatur und Bildschirmleser wählen die Stunden in der Leiste.)
import { wxIcon } from './icons.js';
import { wxText, wxIconKey, skyClass, SNOW_CODES } from './weathercodes.js';
import { isRainHour } from './days.js';
import { precipKind } from './wx.js';
import * as U from './units.js';
import { heroFx } from './fx.js';
import { fmtHour, dayKey } from './time.js';
import { esc, reducedMotion } from './util.js';
import { morph } from './morph.js';
import { dayText, dayRange } from './day-text.js';
import { frozen } from './config/freeze.js';
import { WAY, reach, wayMarks, fitMarks } from './way.js';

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
      ${way(d, at)}`;
}
/** Zeitleiste am unteren Rand: Regen- und Schneestunden farbig, der Griff steht auf der gezeigten Stunde. Die Beschriftungen stehen
 *  nach Wichtigkeit: Was einer früheren zu nah kommt, blendet fitHero aus */
function way(d, at) {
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
  const mark = ({ x, text }) => {
    const p = pct(x), edge = WAY.edge * 100, side = p < edge ? ' hw-l' : p > 100 - edge ? ' hw-r' : '';
    return `<span class="hw-t${side}" style="left:${p.toFixed(1)}%">${text}</span>`;
  };
  return `<div class="hero-way" style="--at:${at.toFixed(3)}" aria-hidden="true">${rain}<i class="hw-knob"></i>${wayMarks(d).map(mark).join('')}</div>`;
}
const nowInner = (d, now, warnings) => inner(d, now, d.current, dayText(d, now, warnings).map((t) => `<span class="ht">${esc(t)}</span>`).join(' '));
const skyOf = (x) => `hero hero-now ${skyClass(x.code, x.isDay)}`;
const fxKey = (x) => `${x.code}|${!!x.isDay}`;

/** Nach vorn das Risiko, zurück die Menge: beides „Niederschlag“ zu nennen, hieße zwei Dinge gleich */
const RISK = frozen({ rain: 'Regenrisiko', mix: 'Niederschlagsrisiko', snow: 'Schneerisiko' });

/** Werte und Inhalt für Stunde k ab jetzt (0: jetzt, mit Fazit); warnings: Warnungen am Ort für das Fazit */
function hourOf(d, now, k, warnings) {
  if (!k) return { x: d.current, html: nowInner(d, now, warnings) };
  const h = d.hourly, i = d.hourIndex + k, x = { temp: h.temp[i], feels: h.feels[i], code: h.code[i], isDay: h.isDay[i] === 1 };
  const day = dayKey(h.time[i], d.tz) === dayKey(now, d.tz) ? 'Heute' : 'Morgen';
  const text = `<b>${day}, ${fmtHour(h.time[i], d.tz)}</b><br>${[k < 0 ? h.precip[i] != null && `Niederschlag ${U.precip(h.precip[i])}` : h.pop[i] != null && `${RISK[precipKind(h.precip[i], h.snow[i], h.code[i], h.temp[i])]} ${U.percent(h.pop[i])}`, h.wind[i] != null && `Wind ${U.wind(h.wind[i])}`].filter(Boolean).join(' · ')}`;
  return { x, html: inner(d, now, x, text, k) };
}

/** Beschriftung der Zeitleiste: Was eine wichtigere (weiter vorn) berührt, fällt weg */
function fitWay(root) {
  const el = root.querySelector('.hero-way');
  if (!el?.offsetParent) return;
  const marks = [...el.querySelectorAll('.hw-t')];
  for (const m of marks) m.hidden = false;
  const fits = fitMarks(marks.map((m) => m.getBoundingClientRect()));
  marks.forEach((m, i) => { m.hidden = !fits[i]; });
}

/** Wetterkopf: höchstens zwei Zeilen Fazit, bei sehr großer Schrift bigLines (sonst fallen die unwichtigeren Sätze weg, zuletzt wird
 *  die Schrift kleiner), und lange Wetterwörter neben großen Zahlen („Gefrierender Nieselregen“) rücken Zahl und Symbol zusammen.
 *  Umbrochen wird die Wetterlage nur zwischen den Wörtern: Passt eins nicht, wird ihre Schrift kleiner (bis condPx) */
const HERO_FIT = frozen({ lines: 2, bigLines: 5, minPx: 13, condPx: 11 });
export function fitHero(root) {
  fitWay(root);
  const el = root.querySelector('.hero-text'), side = root.querySelector('.hero-side');
  if (!el?.offsetParent) return;
  const span = el.firstElementChild, parts = [...el.querySelectorAll('.ht')];
  el.style.fontSize = '';
  for (const p of parts) p.hidden = false;
  const lines = () => span.offsetHeight / parseFloat(getComputedStyle(el).lineHeight);
  const max = (document.documentElement.classList.contains('big-text') ? HERO_FIT.bigLines : HERO_FIT.lines) + 0.5;
  for (let k = parts.length - 1; k > 0 && lines() > max; k--) parts[k].hidden = true;
  for (let px = parseFloat(getComputedStyle(el).fontSize) - 1; px >= HERO_FIT.minPx && lines() > max; px--) el.style.fontSize = `${px}px`;
  const hero = side.closest('.hero'), row = side.parentElement, cond = side.querySelector('.hero-cond');
  hero.classList.remove('hero-tight', 'hero-tighter');
  cond.style.fontSize = '';
  const full = row.querySelector('.wx-hero').getBoundingClientRect().height + 4;
  for (const cls of ['hero-tight', 'hero-tighter']) if (side.scrollWidth > side.clientWidth || side.offsetHeight > (cls === 'hero-tight' ? full : row.offsetHeight)) hero.classList.add(cls);
  for (let px = parseFloat(getComputedStyle(cond).fontSize) - 1; px >= HERO_FIT.condPx && cond.scrollWidth > cond.clientWidth; px--) cond.style.fontSize = `${px}px`;
}

// ---------- Durch den Tag wischen ----------

// ab lockPx zählt es als Wischen; Weg je Stunde (mindestens hourPx, auf breiten Köpfen so weit wie auf der Zeitleiste); Zeit je Stunde,
// wenn er von selbst läuft; Rand um die Zeitleiste, der noch zu ihr zählt (Maus); Pause, nach der Schieben auf dem Trackpad zu Ende ist
const SCRUB = frozen({ lockPx: 9, hourPx: 10, backMs: 28, wayPx: 8, wheelMs: 260 });

/** Ein Wetterkopf mit eigenem Stand (in „Heute“ und zum Üben in js/howto.js): { html, hold, watch } */
export function createHero() {
  let hour = 0, held = 0, raf = 0; // gezeigte und festgehaltene Stunde ab jetzt (negativ: vorher)
  let warned = []; // Warnungen am Ort, gelten bis zum nächsten html()

  /** k: festgehaltene Stunde ab jetzt, warnings: Warnungen am Ort */
  function html(d, now, k = 0, warnings = []) {
    warned = warnings;
    const { x, html: body } = hourOf(d, now, k, warned);
    hour = held = k;
    cancelAnimationFrame(raf);
    return `<section class="${skyOf(x)}" data-fx="${fxKey(x)}" aria-labelledby="today-title">
        <div class="hero-fx">${heroFx(x.code, x.isDay)}</div>
        ${body}
      </section>`;
  }

  /** Kopf auf Stunde k ab jetzt stellen (0: jetzt). Das berührte Element bleibt stehen, nur sein Inhalt ändert sich */
  function showHour(root, d, now, k) {
    const el = root.querySelector('.hero-now');
    if (!el || k === hour) return;
    // Bei sehr großer Schrift ist der Kopf so hoch wie sein Text: beim Wischen nicht schrumpfen, sonst springt alles darunter
    if (!hour) el.style.minHeight = `${el.offsetHeight}px`;
    const { x, html: next } = hourOf(d, now, k, warned), is = fxKey(x);
    hour = k;
    const fx = el.querySelector('.hero-fx'), fxHtml = is === el.dataset.fx ? fx.innerHTML : heroFx(x.code, x.isDay);
    el.dataset.fx = is;
    el.className = skyOf(x);
    morph(el, `<div class="hero-fx">${fxHtml}</div>${next}`);
    if (!k) el.style.minHeight = '';
    fitHero(root);
  }

  /** Kopf Stunde für Stunde auf k laufen lassen */
  function runTo(root, d, now, k) {
    cancelAnimationFrame(raf);
    if (reducedMotion()) { showHour(root, d, now, k); return; }
    const from = hour, dir = Math.sign(k - from), t0 = performance.now();
    const step = (t) => {
      const done = Math.min(Math.abs(k - from), Math.max(0, Math.floor((t - t0) / SCRUB.backMs)));
      showHour(root, d, now, from + dir * done);
      if (hour !== k) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  /** Stunde k ab jetzt festhalten (0: wieder jetzt), bis eine andere kommt; auch nach dem Wischen läuft der Kopf dorthin zurück */
  function hold(root, d, now, k) {
    held = k;
    runTo(root, d, now, k);
  }

  /** get: () => { d, now } – die gezeigten Daten; done: gewischt und losgelassen */
  function watch(root, get, done = () => {}) {
    let x0 = 0, y0 = 0, k0 = 0, state = '', step = SCRUB.hourPx;
    const begin = (x, y, as = 'wait') => {
      const [first, last] = reach(get().d), way = root.querySelector('.hero-way');
      cancelAnimationFrame(raf);
      step = Math.max(SCRUB.hourPx, (way?.offsetWidth || 0) / Math.max(1, last - first));
      [x0, y0, k0, state] = [x, y, hour, as];
    };
    /** Kopf auf die Stunde stellen, die zur Lage x gehört */
    const to = (x) => {
      const { d, now } = get(), [first, last] = reach(d);
      showHour(root, d, now, Math.max(first, Math.min(last, k0 + Math.round((x - x0) / step))));
    };
    /** @returns zieht er durch die Stunden? */
    const move = (x, y) => {
      const dx = x - x0, dy = y - y0;
      if (state === 'wait') {
        if (Math.hypot(dx, dy) < SCRUB.lockPx) return false;
        if (Math.abs(dx) <= Math.abs(dy)) { state = ''; return false; }
        state = 'drag';
        x0 += Math.sign(dx) * SCRUB.lockPx;
      }
      if (state) to(x);
      return !!state;
    };
    root.addEventListener('touchstart', (e) => {
      state = '';
      if (e.touches.length === 1 && e.target.closest('.hero-now') && get().d) begin(e.touches[0].clientX, e.touches[0].clientY);
    }, { passive: true });
    root.addEventListener('touchmove', (e) => {
      if (state && move(e.touches[0].clientX, e.touches[0].clientY)) e.stopPropagation(); // Ziehen zum Aktualisieren (js/ptr.js) bleibt aus
    }, { passive: true });
    const end = () => {
      if (state === 'drag') done();
      state = '';
      if (hour === held) return;
      const { d, now } = get();
      runTo(root, d, now, held);
    };
    root.addEventListener('touchend', end);
    root.addEventListener('touchcancel', end);
    // Maus: ziehen wie mit dem Finger; auf die Zeitleiste gedrückt springt der Griff gleich dorthin
    root.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button || !e.target.closest('.hero-now') || !get().d) return;
      begin(e.clientX, e.clientY);
      const way = root.querySelector('.hero-way')?.getBoundingClientRect();
      if (way?.width && e.clientY >= way.top - SCRUB.wayPx) {
        [state, x0, k0] = ['drag', way.left, reach(get().d)[0]];
        to(e.clientX);
      }
      const drag = (ev) => move(ev.clientX, ev.clientY);
      const up = () => {
        window.removeEventListener('pointermove', drag);
        for (const t of ['pointerup', 'pointercancel']) window.removeEventListener(t, up);
        end();
      };
      window.addEventListener('pointermove', drag);
      for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, up);
    });
    // Trackpad: mit zwei Fingern waagerecht schieben
    let wheel = 0, x = 0;
    root.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaX) <= Math.abs(e.deltaY) || !e.target.closest('.hero-now') || !get().d) return;
      e.preventDefault(); // sonst blättert der Browser zurück
      if (!wheel) { begin(0, 0, 'drag'); x = 0; }
      x -= e.deltaX;
      to(x);
      clearTimeout(wheel);
      wheel = setTimeout(() => { wheel = 0; end(); }, SCRUB.wheelMs);
    }, { passive: false });
  }

  return { html, hold, watch };
}
