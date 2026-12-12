// Bilderfolge der Radarkarte (ohne DOM, testbar): welche Bilder die Zeitleiste zeigt und wie der Regler
// auf der Zeitachse liegt. Modus „Radar“: Messungen der letzten 90 min, dazwischen je ein Zwischenbild, danach
// die Hochrechnung bis +90 min (ohne Hochrechnung: Modell). Modus „Morgen“: stündlich bis Ende des nächsten Tages.
import { dayKey } from './time.js';

export const NC_LEADS = Array.from({ length: 18 }, (_, k) => 5 * (k + 1)); // 5…90 Minuten nach dem neuesten Radarbild
// Bis hierher (Minuten) trifft die Hochrechnung laut Nachprüfung noch gut; danach Hinweis „unsicher“
export const NC_SURE = 50;
export const PAST_SPAN = 90 * 60; // angezeigte Vergangenheit (s); für die Hochrechnung werden alle Bilder genutzt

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
    // Zwischenbild in der Mitte zweier Messungen im 10-min-Abstand (braucht das Rechenwerk der Hochrechnung)
    if (prevP && p.time - prevP.time === 600 && !ncFailed) frames.push({ t: prevP.time + 300, kind: 'inter', a: prevP, b: p });
    frames.push({ t: p.time, kind: 'radar', path: p.path });
    prevP = p;
  }
  const nowIdx = Math.max(0, frames.length - 1);
  const last = frames.length ? frames[frames.length - 1].t : now;
  if (past.length >= 2 && !ncFailed) {
    for (const lead of NC_LEADS) frames.push({ t: last + lead * 60, kind: 'nowcast', lead });
  } else {
    let t = Math.ceil(Math.max(last, now) / 900) * 900;
    if (t - last < 300) t += 900;
    for (; t <= now + 1.5 * 3600 + 60; t += 900) frames.push({ t, kind: 'model', series: 'minutely' });
  }
  return { frames, nowIdx };
}

/** Modus „Morgen“: stündlich bis zum Ende des nächsten Tages (Ortszeit tz), höchstens 48 Bilder */
export function tomorrowFrames(now, tz) {
  const frames = [];
  const today = dayKey(now, tz), tomorrow = dayKey(now + 86400, tz);
  for (let t = Math.ceil(now / 3600) * 3600; frames.length < 48; t += 3600) {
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
