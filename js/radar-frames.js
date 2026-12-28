// Bilderfolge der Radarkarte (ohne DOM, testbar): welche Bilder die Zeitleiste zeigt und wie der Regler
// auf der Zeitachse liegt. Modus „Aktuell“: Messungen der letzten RADAR_PAST_MIN, dazwischen je ein Zwischenbild, danach
// die Hochrechnung bis +RADAR_SPAN_MIN (ohne Hochrechnung: Modell). Modus „Bis morgen“: stündlich bis Ende des nächsten Tages.
import { dayKey, HOUR_S, DAY_S } from './time.js';
import { RADAR_SPAN_MIN, RADAR_PAST_MIN } from './config/thresholds.js';
import { RV_STEP_S, M15_S } from './config/sources.js';
import { NOWCAST_STEP_MIN as STEP } from './config/timing.js';
import { RADAR_TOMORROW_MAX_H, TIMELINE } from './config/display.js';

/** Vorlaufzeiten der Hochrechnung (Minuten nach dem neuesten Radarbild): STEP … RADAR_SPAN_MIN */
export const NC_LEADS = Array.from({ length: RADAR_SPAN_MIN / STEP }, (_, k) => STEP * (k + 1));
const PAST_SPAN = RADAR_PAST_MIN * 60; // angezeigte Vergangenheit (s); für die Hochrechnung werden alle Bilder genutzt

/**
 * Bildliste neu laden? Richtet sich nach dem Takt der Quelle statt nach dem Alter der Liste:
 * vor dem nächsten fälligen Bild nicht (spätestens nach poll.safety × poll.ttl zur Sicherheit doch),
 * ab poll.grace nach der Bilduhrzeit alle poll.retryMs, bis es da ist; bleibt es lange aus, nur noch alle poll.ttl.
 * newest: Uhrzeit (s) des neuesten Bildes oder null; fetchedAt: letzter Abruf (ms).
 * poll: { stepS, grace, retryMs, late, safety, ttl } (js/radar-source.js: RainViewer, js/dwd-radar.js: DWD)
 */
export function frameDue(newest, fetchedAt, now, poll) {
  const age = now - fetchedAt;
  if (!newest) return age > poll.ttl;
  const late = now / 1000 - (newest + poll.stepS + poll.grace);
  if (late < 0) return age > poll.safety * poll.ttl;
  return age > (late > poll.late ? poll.ttl : poll.retryMs);
}

/**
 * Modus „Aktuell“. past: Radarbilder [{ time, path }] aufsteigend (stepS: Takt der Quelle); ncFailed: Hochrechnung nicht möglich
 * (dann weder Zwischenbilder noch Hochrechnung, stattdessen Modell in 15-min-Schritten).
 * @returns { frames: [{ t, kind:'radar'|'inter'|'nowcast'|'model', path?, a?, b?, lead?, series? }], nowIdx }
 */
export function radarFrames(past, { now, ncFailed = false, stepS = RV_STEP_S }) {
  const frames = [];
  const newest = past.at(-1)?.time ?? 0;
  let prevP = null;
  for (const p of past) {
    if (newest - p.time > PAST_SPAN) continue;
    // Zwischenbild in der Mitte zweier Messungen im regulären Abstand (braucht das Rechenwerk der Hochrechnung)
    // (nur bei Quellen, die seltener als im Takt der Zeitleiste messen; DWD liefert alle 5 min selbst)
    if (prevP && stepS > STEP * 60 && p.time - prevP.time === stepS && !ncFailed) frames.push({ t: prevP.time + stepS / 2, kind: 'inter', a: prevP, b: p });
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

/** Modus „Bis morgen“: stündlich bis zum Ende des nächsten Tages (Ortszeit tz), höchstens RADAR_TOMORROW_MAX_H Bilder */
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
