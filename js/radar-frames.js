// Bilderfolge der Radarkarte (ohne DOM, testbar): welche Bilder die Zeitleiste zeigt und wie der Regler
// auf der Zeitachse liegt. Modus „Radar“: Messungen der letzten RADAR_PAST_MIN, dazwischen je ein Zwischenbild, danach
// die Hochrechnung bis +RADAR_SPAN_MIN (ohne Hochrechnung: Modell). Modus „Morgen“: stündlich bis Ende des nächsten Tages.
import { dayKey, HOUR_S, DAY_S } from './time.js';
import { RADAR_SPAN_MIN, RADAR_PAST_MIN } from './config/thresholds.js';
import { RV_STEP_S, M15_S } from './config/sources.js';
import { NOWCAST_STEP_MIN as STEP } from './config/timing.js';
import { RADAR_TOMORROW_MAX_H, TIMELINE } from './config/display.js';

/** Vorlaufzeiten der Hochrechnung (Minuten nach dem neuesten Radarbild): STEP … RADAR_SPAN_MIN */
export const NC_LEADS = Array.from({ length: RADAR_SPAN_MIN / STEP }, (_, k) => STEP * (k + 1));
const PAST_SPAN = RADAR_PAST_MIN * 60; // angezeigte Vergangenheit (s); für die Hochrechnung werden alle Bilder genutzt

/**
 * Modus „Radar“. past: Radarbilder [{ time, path }] aufsteigend; ncFailed: Hochrechnung nicht möglich
 * (dann weder Zwischenbilder noch Hochrechnung, stattdessen Modell in 15-min-Schritten).
 * @returns { frames: [{ t, kind:'radar'|'inter'|'nowcast'|'model', path?, a?, b?, lead?, series? }], nowIdx }
 */
export function radarFrames(past, { now, ncFailed = false }) {
  const frames = [];
  const newest = past.at(-1)?.time ?? 0;
  let prevP = null;
  for (const p of past) {
    if (newest - p.time > PAST_SPAN) continue;
    // Zwischenbild in der Mitte zweier Messungen im regulären Abstand (braucht das Rechenwerk der Hochrechnung)
    if (prevP && p.time - prevP.time === RV_STEP_S && !ncFailed) frames.push({ t: prevP.time + RV_STEP_S / 2, kind: 'inter', a: prevP, b: p });
    frames.push({ t: p.time, kind: 'radar', path: p.path });
    prevP = p;
  }
  const nowIdx = Math.max(0, frames.length - 1);
  const last = frames.length ? frames[frames.length - 1].t : now;
  if (past.length >= 2 && !ncFailed) {
    for (const lead of NC_LEADS) frames.push({ t: last + lead * 60, kind: 'nowcast', lead });
  } else {
    // Modell-Viertelstunden ab jetzt (mindestens STEP nach dem letzten Radarbild) bis RADAR_SPAN_MIN (+ TIMELINE.modelSlackS Spiel)
    let t = Math.ceil(Math.max(last, now) / M15_S) * M15_S;
    if (t - last < STEP * 60) t += M15_S;
    for (; t <= now + RADAR_SPAN_MIN * 60 + TIMELINE.modelSlackS; t += M15_S) frames.push({ t, kind: 'model', series: 'minutely' });
  }
  return { frames, nowIdx };
}

/** Modus „Morgen“: stündlich bis zum Ende des nächsten Tages (Ortszeit tz), höchstens RADAR_TOMORROW_MAX_H Bilder */
export function tomorrowFrames(now, tz) {
  const frames = [];
  const today = dayKey(now, tz), tomorrow = dayKey(now + DAY_S, tz);
  for (let t = Math.ceil(now / HOUR_S) * HOUR_S; frames.length < RADAR_TOMORROW_MAX_H; t += HOUR_S) {
    const k = dayKey(t, tz);
    if (k !== today && k !== tomorrow) break;
    frames.push({ t, kind: 'model', series: 'hourly' });
  }
  return frames;
}

const frameKey = (f) => `${f.kind}|${f.t}|${f.path || ''}`;
/** Gleiche Bilderfolge (dann bleibt alles, wie es ist) */
export const sameFrames = (a, b) => a.length === b.length && a.every((f, i) => frameKey(f) === frameKey(b[i]));

/** Index des Bildes, das der Zeit t am nächsten liegt (bei Gleichstand das frühere) */
export function nearestFrame(frames, t) {
  let best = 0;
  frames.forEach((f, i) => { if (Math.abs(f.t - t) < Math.abs(frames[best].t - t)) best = i; });
  return best;
}

/** Sekunden je Reglerschritt: kleinster Bildabstand (der Regler läuft nach der Uhrzeit, in der Regel 5 min) */
export function timelineUnit(frames) {
  const u = frames.slice(1).reduce((m, f, i) => Math.min(m, f.t - frames[i].t), Infinity);
  return Number.isFinite(u) && u > 0 ? u : 1;
}
