// Zeitleiste der Radarkarte: Regler (nach Uhrzeit), Markierung „jetzt“, Beschriftung und Abspielen.
// Was ein Bild auf der Karte zeigt, entscheidet die Karte (show); hier liegt nur, welches Bild gewählt ist.
import { uiIcon } from './icons.js';
import { nearestFrame, timelineUnit } from './radar-frames.js';
import { RV_STEP_S } from './config/sources.js';
import { TIMELINE } from './config/display.js';
import { cssPx } from './css-vars.js';

const FRAME_MS = TIMELINE.frameMs; // je Bild im Abstand der Radarbilder (RV_STEP_S)

/**
 * @param els  { tl (input range), now (Markierung), ends (Uhrzeit des ersten und des letzten Bildes), play (Knopf), time, where, kind (Beschriftung) }
 * @param o.show   (frame) => Promise|void – Bild auf der Karte zeigen; erfüllt, sobald es steht (beim Abspielen geht es erst
 *                 dann weiter, höchstens nach TIMELINE.waitMs, damit ein noch ladendes Bild nicht übersprungen wird)
 * @param o.label  (frame, newest) => { time, where, kind, model } – Beschriftung; where: Abstand zu jetzt („in 45 min“) und Ort, wenn dort eine andere Uhrzeit gilt
 * @param o.onPlay () => void – vor dem Abspielen (z. B. Daten vorladen)
 */
export function createTimeline(els, { show, label, onPlay }) {
  let frames = [], idx = 0, nowIdx = -1, unit = 1, playing = false, timer = 0, run = 0;

  /** Reglerposition eines Bildes */
  const pos = (i) => Math.round((frames[i].t - frames[0].t) / unit);
  /** Anzeigedauer je Bild: gleiche Geschwindigkeit in Echtzeit (5-min-Bilder halb so lang wie 10-min-Bilder) */
  const delay = (i) => {
    const dt = frames[i + 1] ? frames[i + 1].t - frames[i].t : RV_STEP_S;
    return Math.round(Math.max(FRAME_MS / 2, Math.min(FRAME_MS, (FRAME_MS * dt) / RV_STEP_S)));
  };

  /** Bild i wählen und zeigen; Promise, erfüllt, sobald es steht */
  function select(i) {
    if (!frames.length) { els.time.textContent = '–'; els.where.textContent = ''; els.kind.textContent = ''; for (const e of els.ends) e.textContent = ''; return Promise.resolve(); }
    idx = Math.max(0, Math.min(frames.length - 1, i));
    els.tl.value = String(pos(idx));
    relabel();
    return Promise.resolve(show(frames[idx])).catch(() => {});
  }

  /** Beschriftung des gewählten Bildes (auch allein, wenn sich nur die Zeitzone ändert) */
  function relabel() {
    if (!frames.length) return;
    const l = label(frames[idx], idx === nowIdx);
    els.time.textContent = l.time;
    // unter den Enden der Leiste, in derselben Zeitzone wie die Uhrzeit darüber
    els.ends.forEach((e, k) => { e.textContent = frames.length > 1 ? label(frames.at(-k)).time : ''; });
    els.where.textContent = l.where;
    els.kind.textContent = l.kind;
    els.kind.className = 'tl-kind ' + (l.model ? 'k-model' : 'k-measured');
    els.tl.setAttribute('aria-valuetext', `${[l.time, l.where].filter(Boolean).join(' ')}, ${l.kind}`);
  }

  /** Nächstes Bild; erst wenn es steht (höchstens TIMELINE.waitMs, Zwischenbild interWaitMs), läuft seine Anzeigedauer – abzüglich der Wartezeit */
  async function tick(r) {
    if (!playing || r !== run) return;
    const i = idx >= frames.length - 1 ? 0 : idx + 1;
    const t0 = performance.now();
    let cap = 0;
    const wait = frames[i].kind === 'inter' ? TIMELINE.interWaitMs : TIMELINE.waitMs;
    await Promise.race([select(i), new Promise((res) => { cap = setTimeout(res, wait); })]);
    clearTimeout(cap);
    if (!playing || r !== run) return;
    // am Ende und bei „jetzt“ kurz halten
    const d = i >= frames.length - 1 ? FRAME_MS * TIMELINE.endPause : i === nowIdx ? Math.round(FRAME_MS * TIMELINE.nowPause) : delay(i);
    timer = setTimeout(() => tick(r), Math.max(0, d - (performance.now() - t0)));
  }

  function play() {
    if (frames.length < 2) return;
    playing = true;
    els.play.setAttribute('aria-pressed', 'true');
    els.play.setAttribute('aria-label', 'Pause');
    els.play.innerHTML = uiIcon('pause');
    onPlay?.();
    // ab dem gewählten Bild, beim Öffnen also ab „jetzt“ in die Hochrechnung; nach dem letzten Bild geht es von vorn weiter
    // (Messungen, dann wieder die Hochrechnung)
    if (idx >= frames.length - 1) select(0);
    clearTimeout(timer);
    const r = ++run;
    timer = setTimeout(() => tick(r), delay(idx));
  }

  function stop() {
    if (!playing) return;
    playing = false;
    run++;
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
        const thumb = cssPx('--range-thumb');
        els.now.style.left = `calc(${r * 100}% + ${(0.5 - r) * thumb}px)`;
        els.now.parentElement.style.setProperty('--now', `calc(5px + (100% - 10px) * ${r.toFixed(4)})`);
      } else { els.now.hidden = true; els.now.parentElement.style.setProperty('--now', '0px'); }
      if (frames.length < 2) stop(); // nichts mehr abzuspielen
      select(i);
    },
    select,
    relabel,
    play,
    stop,
    toggle() { (playing ? stop : play)(); },
  };
}
