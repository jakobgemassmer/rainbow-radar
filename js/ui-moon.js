// Mondkachel in „Heute“ und ihr großes Bild: Antippen vergrößert die Kachel, dann läuft der Mond der nächsten vier Wochen
// einmal ab (Datum und Regler laufen mit) und steht am Ende wieder beim Tag der Kachel. Wer den Regler anfasst, hält den Film an und
// schiebt selbst. Gerechnet wird auf dem Gerät (js/moon.js).
import { moonAt, moonDate, moonSvg, moonStars, MOON_DAYS } from './moon.js';
import { openLayer } from './layer.js';
import { reducedMotion } from './util.js';
import { fmtDateLong, DAY_S, HOUR_S } from './time.js';
import { frozen } from './config/freeze.js';

/** Großer Mond: Vergrößerung höchstens scale (schmale Handys weniger: Rand edgePx), Film: Dauer, Pause bei Vollmond (ms) */
const BIG = frozen({ scale: 1.95, edgePx: 16, growMs: 520, shrinkMs: 300, waitMs: 450, filmMs: 7000, fullMs: 700, homeMs: 350, dateGapPx: 26, rangeGapPx: 22 });

const SPAN_MS = MOON_DAYS * DAY_S * 1000, DAY_H = 24;

/** Inhalt der Kachel zur Zeit ms */
function inner(ms, tz, lat, id) {
  const m = moonAt(ms, tz);
  return `${moonStars()}
    <h3 class="tile-title" id="${id}-t">Mond</h3>
    <div class="moon-now">${moonSvg(id, m.phase, { south: lat < 0 })}<div><b>${m.name}</b><span>${m.pct}&nbsp;% voll</span></div></div>
    <dl class="moon-next"><div><dt><i></i>Neumond</dt><dd>${moonDate(m.newMoon, tz)}</dd></div><div><dt><i class="full"></i>Vollmond</dt><dd>${moonDate(m.fullMoon, tz)}</dd></div></dl>`;
}

/** id trennt die Kachel in „Heute“ von der im Tagesdetail */
export const moonTile = (tz, lat, ms = Date.now(), id = 'moon') =>
  `<button type="button" class="tile moon-tile" data-moon aria-label="Mond: ${moonAt(ms, tz).name}, ${moonAt(ms, tz).pct} % voll. Die nächsten vier Wochen ansehen">${inner(ms, tz, lat, id)}</button>`;

/** Eine Zeile für „Weitere Werte“ */
export const moonShort = (tz, m = moonAt(Date.now(), tz)) => `${m.name}, ${m.pct}\u00a0% voll`;

/** Kachel vergrößern und den Film abspielen; from (ms): Tag, bei dem er beginnt und endet */
export function openMoon(tile, { tz, lat, from: t0 = Date.now() }) {
  const from = tile.getBoundingClientRect(), still = reducedMotion();
  const scale = Math.min(BIG.scale, (window.innerWidth - 2 * BIG.edgePx) / from.width);
  const root = document.createElement('div');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Mond der nächsten vier Wochen');
  root.tabIndex = -1;
  root.innerHTML = '<div class="layer-back"></div><div class="moon-big"><p class="moon-date"></p><div class="tile moon-tile"></div>'
    + `<div class="moon-ctl"><input type="range" class="moon-range" min="0" max="${MOON_DAYS * DAY_H}" step="1" value="0" tabindex="0" aria-label="Tag"><div aria-hidden="true"><span>${moonDate(t0, tz)}</span><span>${moonDate(t0 + SPAN_MS, tz)}</span></div></div></div>`;
  const back = root.firstElementChild, big = root.querySelector('.moon-tile'), date = root.querySelector('.moon-date'), ctl = root.querySelector('.moon-ctl'), range = ctl.firstElementChild;
  Object.assign(big.style, { width: `${from.width}px`, height: `${from.height}px` });
  const show = (ms) => {
    big.innerHTML = inner(ms, tz, lat, 'moon-big');
    date.textContent = fmtDateLong(ms / 1000, tz);
    range.setAttribute('aria-valuetext', `${date.textContent}: ${moonAt(ms, tz).name}, ${moonAt(ms, tz).pct} % voll`);
  };
  show(t0);
  let raf = 0, held = false;
  const hold = () => { held = true; cancelAnimationFrame(raf); };
  range.addEventListener('pointerdown', hold);
  range.addEventListener('input', () => { hold(); show(t0 + range.value * HOUR_S * 1000); });
  tile.style.visibility = 'hidden';
  openLayer(root, { onClose: () => {
    cancelAnimationFrame(raf);
    const back2 = back.animate({ opacity: [getComputedStyle(back).opacity, 0] }, { duration: still ? 1 : BIG.shrinkMs, fill: 'forwards' });
    date.style.opacity = ctl.style.opacity = '0';
    const now = tile.isConnected ? tile.getBoundingClientRect() : from;
    if (!still) big.animate({ transform: [getComputedStyle(big).transform, `translate(${now.left}px, ${now.top}px) scale(1)`] }, { duration: BIG.shrinkMs, easing: 'ease-in-out', fill: 'forwards' });
    return back2.finished.finally(() => { tile.style.visibility = ''; });
  } });
  const x = (window.innerWidth - from.width * scale) / 2, y = (window.innerHeight - from.height * scale) / 2;
  const to = `translate(${x}px, ${y}px) scale(${scale})`;
  big.style.transform = to;
  Object.assign(date.style, { top: `${y - BIG.dateGapPx}px` });
  Object.assign(ctl.style, { top: `${y + from.height * scale + BIG.rangeGapPx}px`, left: `${x}px`, width: `${from.width * scale}px` });
  back.animate({ opacity: [0, 1] }, { duration: still ? 1 : BIG.growMs, fill: 'both' });
  if (still) return; // „Bewegung reduzieren“: großes Bild von heute, kein Film, nur der Regler
  big.animate({ transform: [`translate(${from.left}px, ${from.top}px) scale(1)`, to] }, { duration: BIG.growMs, easing: 'cubic-bezier(.3,.9,.3,1)' });
  for (const e of [date, ctl]) e.animate({ opacity: [0, 1] }, { duration: BIG.growMs, delay: BIG.growMs / 2, fill: 'backwards' });
  // Film: erst bis zum Vollmond (kurz stehen), dann bis wieder zur Phase von heute
  const full = Math.min(1, (moonAt(t0, tz).fullMoon - t0) / SPAN_MS);
  const start = performance.now() + BIG.growMs + BIG.waitMs;
  let shown = 0;
  const step = (now) => {
    if (held || !root.isConnected || root.inert) return;
    const s = Math.max(0, now - start), at = full * BIG.filmMs;
    const run = s < at ? s : Math.max(at, s - BIG.fullMs), k = Math.min(1, run / BIG.filmMs);
    if (k !== shown) { shown = k; show(k === 1 ? t0 : t0 + k * SPAN_MS); }
    // Am Ende zeigt der Mond wieder den Tag der Kachel, der Regler gleitet dorthin zurück
    const home = k < 1 ? 0 : Math.min(1, (run / BIG.filmMs - 1) * (BIG.filmMs / BIG.homeMs));
    range.value = k * (1 - home) * range.max;
    if (home < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
