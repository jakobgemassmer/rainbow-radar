// Datums-/Zeit-Helfer. Alle Zeitstempel sind Unix-Sekunden (UTC); angezeigt wird
// immer in der Zeitzone des Ortes (IANA-Name aus Open-Meteo, timezone=auto).

import { LOCALE } from './config/display.js';
import { LIMITS } from './config/sources.js';

/** ms je Minute – zum Umrechnen der Angaben in Minuten (TTL_MIN, RATE_RETRY_MIN …) */
export const MIN_MS = 60 * 1000;
/** Sekunden je Minute, Stunde und Tag (Zeitstempel sind Unix-Sekunden) */
export const MIN_S = 60;
export const HOUR_S = 3600;
export const DAY_S = 86400;

/** Gültige IANA-Zeitzone? (ungültige ließen Intl werfen) */
export function isZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try { new Intl.DateTimeFormat(LOCALE, { timeZone: tz }); return true; } catch { return false; }
}

/** Zeitzone aus einer fremden Antwort: nur gültige übernehmen, sonst UTC */
export const validTz = (tz) => (isZone(tz) && tz.length <= LIMITS.tz ? tz : 'UTC');
/** Zeitachse einer Antwort brauchbar? (höchstens max Zeitpunkte) */
export const validTimes = (t, max = LIMITS.hours) => Array.isArray(t) && t.length > 0 && t.length <= max && t.every(Number.isFinite);

const cache = new Map();
function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(LOCALE, { timeZone: tz, ...opts });
    } catch {
      f = new Intl.DateTimeFormat(LOCALE, opts); // unbekannte Zeitzone -> Gerätezeit
    }
    cache.set(key, f);
  }
  return f;
}

const ms = (ts) => ts * 1000;

/** Monatsnamen (Januar …) und Kürzel mit drei Buchstaben (Jan …) */
export const MONTHS = Array.from({ length: 12 }, (_, i) => fmt('UTC', { month: 'long' }).format(Date.UTC(2000, i, 15)));
export const MONTHS_SHORT = MONTHS.map((m) => m.slice(0, 3));

export const fmtTime = (ts, tz) => fmt(tz, { hour: '2-digit', minute: '2-digit' }).format(ms(ts));
export const fmtHour = (ts, tz) => fmt(tz, { hour: '2-digit' }).format(ms(ts)).replace(/\D/g, '') + ' Uhr';
export const fmtHourShort = (ts, tz) => fmt(tz, { hour: '2-digit' }).format(ms(ts)).replace(/\D/g, '');
export const fmtWeekday = (ts, tz) => fmt(tz, { weekday: 'long' }).format(ms(ts));
export const fmtWeekdayShort = (ts, tz) => fmt(tz, { weekday: 'short' }).format(ms(ts)).replace('.', '');
/** Tag im Monat: „25.“ */
export const fmtDay = (ts, tz) => `${fmt(tz, { day: 'numeric' }).format(ms(ts)).replace(/\D/g, '')}.`;
export const fmtDateLong = (ts, tz) => fmt(tz, { weekday: 'long', day: 'numeric', month: 'long' }).format(ms(ts));

/** Lokale Kalenderteile eines Zeitstempels in tz: {y,m,d,h,min} */
export function localParts(ts, tz) {
  const parts = fmt(tz, {
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(ms(ts));
  const o = {};
  for (const p of parts) if (p.type !== 'literal') o[p.type] = +p.value;
  return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, min: o.minute };
}

/** "YYYY-MM-DD" in tz – als Tagesschlüssel */
export function dayKey(ts, tz) {
  const p = localParts(ts, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Relative Angabe für "Stand": "vor 3 Min." / "um 14:05" (Gerätezeit) */
export function fmtAgo(ms0) {
  const diff = (Date.now() - ms0) / MIN_MS; // Minuten
  if (diff < 1) return 'gerade eben';
  if (diff < 60) return `vor ${Math.round(diff)} Min.`;
  const d = new Date(ms0);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay
    ? `um ${d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })} Uhr`
    : d.toLocaleString(LOCALE, { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** Dauer in Sekunden ausgeschrieben: „1 Std. 46 Min.“ (als „01:46“ sähe sie aus wie eine Uhrzeit) */
export const fmtHMin = (sec) => {
  const m = Math.round(sec / 60), h = Math.floor(m / 60);
  return [h && `${h} Std.`, (m % 60 || !h) && `${m % 60} Min.`].filter(Boolean).join(' ');
};
