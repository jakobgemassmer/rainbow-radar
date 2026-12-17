// Zeitleiste der Radarkarte: Regler (nach Uhrzeit), Markierung „jetzt“, Beschriftung und Abspielen.
// Was ein Bild auf der Karte zeigt, entscheidet die Karte (show); hier liegt nur, welches Bild gewählt ist.
import { uiIcon } from './icons.js';
import { nearestFrame, timelineUnit } from './radar-frames.js';
import { RV_STEP_S } from './config/sources.js';
import { TIMELINE } from './config/display.js';
import { cssPx } from './css-vars.js';

const FRAME_MS = TIMELINE.frameMs; // je Bild im Abstand der Radarbilder (RV_STEP_S)

/**
 * @param els  { tl (input range), now (Markierung), play (Knopf), time, kind (Beschriftung) }
 * @param o.show   (frame) => void – Bild auf der Karte zeigen
 * @param o.label  (frame, newest) => { time, kind, model } – Beschriftung
 * @param o.onPlay () => void – vor dem Abspielen (z. B. Daten vorladen)
 */
export function createTimeline(els, { show, label, onPlay }) {
  let frames = [], idx = 0, nowIdx = -1, unit = 1, playing = false, timer = 0;

  /** Reglerposition eines Bildes */
  const pos = (i) => Math.round((frames[i].t - frames[0].t) / unit);
  /** Anzeigedauer je Bild: gleiche Geschwindigkeit in Echtzeit (5-min-Bilder halb so lang wie 10-min-Bilder) */
  const delay = (i) => {
    const dt = frames[i + 1] ? frames[i + 1].t - frames[i].t : RV_STEP_S;
    return Math.round(Math.max(FRAME_MS / 2, Math.min(FRAME_MS, (FRAME_MS * dt) / RV_STEP_S)));
  };

  function select(i) {
    if (!frames.length) { els.time.textContent = '–'; els.kind.textContent = ''; return; }
    idx = Math.max(0, Math.min(frames.length - 1, i));
    els.tl.value = String(pos(idx));
    const f = frames[idx];
    const l = label(f, idx === nowIdx);
    els.time.textContent = l.time;
    els.kind.textContent = l.kind;
    els.kind.className = 'tl-kind ' + (l.model ? 'k-model' : 'k-measured');
    els.tl.setAttribute('aria-valuetext', `${l.time}, ${l.kind}`);
    show(f);
  }

  function tick() {
    if (!playing) return;
    if (idx >= frames.length - 1) { select(0); timer = setTimeout(tick, delay(0)); return; }
    select(idx + 1);
    // am Ende kurz halten
    timer = setTimeout(tick, idx >= frames.length - 1 ? FRAME_MS * TIMELINE.endPause : delay(idx));
  }

  function play() {
    if (frames.length < 2) return;
    playing = true;
    els.play.setAttribute('aria-pressed', 'true');
    els.play.setAttribute('aria-label', 'Pause');
    els.play.innerHTML = uiIcon('pause');
    onPlay?.();
    if (idx >= frames.length - 1) select(0);
    clearTimeout(timer);
    timer = setTimeout(tick, delay(idx));
  }

  function stop() {
    if (!playing) return;
    playing = false;
    clearTimeout(timer);
    els.play.setAttribute('aria-pressed', 'false');
    els.play.setAttribute('aria-label', 'Abspielen');
    els.play.innerHTML = uiIcon('play');
  }

  els.tl.addEventListener('input', () => {
    if (!frames.length) return; // noch keine Radarbilder
    stop(); select(nearestFrame(frames, frames[0].t + +els.tl.value * unit));
  });

  return {
    get frames() { return frames; },
    get idx() { return idx; },
    get nowIdx() { return nowIdx; },
    /** gewähltes Bild (oder undefined) */
    get current() { return frames[idx]; },
    get playing() { return playing; },
    /** Neue Bilderfolge; nowIdx: neuestes gemessenes Bild (−1: keins), i: zu zeigendes Bild */
    set(next, nextNow, i) {
      frames = next;
      nowIdx = nextNow;
      unit = timelineUnit(frames);
      const max = frames.length ? pos(frames.length - 1) : 0;
      els.tl.max = String(max);
      if (nowIdx >= 0 && max > 0) {
        const r = pos(nowIdx) / max;
        els.now.hidden = false;
        els.now.style.left = `calc(${r * 100}% + ${(0.5 - r) * cssPx('--range-thumb')}px)`;
      } else els.now.hidden = true;
      if (frames.length < 2) stop(); // nichts mehr abzuspielen
      select(i);
    },
    select,
    play,
    stop,
    toggle() { (playing ? stop : play)(); },
  };
}
