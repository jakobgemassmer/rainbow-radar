// Warn-Banner in "Heute" und Detail-Sheet.
import { uiIcon } from './icons.js';
import * as U from './units.js';
import { fmtTime, fmtWeekdayShort, dayKey } from './time.js';
import { openSheet } from './sheet.js';
import { LEVEL_NAMES } from './warnings.js';
import { WARN_SNOW_SUM_H, WARN_RAIN_SUM_H } from './config/thresholds.js';
import { cap, esc } from './util.js';
import { relDay } from './ui-parts.js';

/** Warnstufe nur als Zahl 1–4 in Klassennamen/Texte übernehmen */
const MAX_LEVEL = Math.max(...Object.keys(LEVEL_NAMES).map(Number));
const lvl = (l) => Math.min(MAX_LEVEL, Math.max(1, Math.round(+l) || 1));

function when(ts, tz) {
  if (!ts) return '';
  return `${relDay(ts, tz, fmtWeekdayShort)} ${fmtTime(ts, tz)}`;
}

function fmtRange(w, tz) {
  const now = Math.floor(Date.now() / 1000);
  const a = w.start && w.start > now ? when(w.start, tz) : 'Jetzt';
  const b = w.end ? when(w.end, tz) : 'auf Weiteres';
  const sameDay = w.start > now && w.end && dayKey(w.start, tz) === dayKey(w.end, tz);
  if (w.open) return `${a} bis mindestens ${sameDay ? fmtTime(w.end, tz) : b}`;
  // gleicher Tag: "Heute 14:00–20:00"
  if (sameDay) return `${a}–${fmtTime(w.end, tz)}`;
  return `${a} – ${b}`;
}

/** Uhrzeiten einer Warnung an einem Tag: „03:00–18:00“, „ab 18:00“, „bis 06:00“, bei offenem Ende „mindestens bis 06:00“; from, to: Zeitraum (js/warnings.js: daySpan) */
function dayRange(w, [from, to], today, tz) {
  const a = w.start > from && fmtTime(w.start, tz), b = w.end != null && w.end < to && fmtTime(w.end, tz);
  if (a) return b ? `${a}${w.open ? ' bis mindestens ' : '–'}${b}` : `ab ${a}`;
  return b ? `${w.open ? 'mindestens ' : ''}bis ${b}` : today ? 'ab jetzt' : 'ganztägig';
}

/** Name der Warnung; gilt sie erst oberhalb des Orts, mit der Höhe: „Sturmböen ab 1500 m“ */
export const warnName = (w) => (w.above ? `${w.title} ab ${w.from} m` : w.title);
/** … dazu, wie stark: „Sturmböen, 60–70 km/h“ */
const warnTitle = (w) => (w.above || !w.gust ? warnName(w) : `${w.title}, ${U.windSpan(...w.gust)}`);
const source = (w) => (w.source === 'dwd' ? 'DWD' : 'berechnet');

function peakText(p) {
  if (!p) return '';
  switch (p.type) {
    case 'wind': return `Böen bis ${U.wind(p.value)}`;
    case 'tempMin': return `Tiefstwert ${U.temp(p.value)}`;
    case 'tempMax': return `Gefühlt bis ${U.temp(p.value)}`;
    case 'temp': return `${p.cause ? p.cause + ', t' : 'T'}emperatur um ${U.temp(p.value)}`;
    case 'rate': return `Bis ${U.precip(p.value)} pro Stunde${p.sum ? `, ${U.precip(p.sum)} in ${WARN_RAIN_SUM_H} Std.` : ''}`;
    case 'heavy': return `Örtlich mehr als ${U.precip(p.hour)} in einer Stunde oder ${U.precip(p.sum)} in ${WARN_RAIN_SUM_H} Std. möglich`;
    case 'snow': return `Ca. ${U.snowDepth(p.value, p.value < 10 ? 1 : 0)} Neuschnee in ${WARN_SNOW_SUM_H} Std.`;
    default: return '';
  }
}

export function warningBanner(list, tz) {
  if (!list?.length) return '';
  const top = list[0];
  const official = top.source === 'dwd';
  const more = list.length - 1;
  const title = warnTitle(top);
  const sub = `${fmtRange(top, tz)} · ${source(top)}`;
  const aria = `${list.length === 1 ? '1 Warnung' : `${list.length} Warnungen`}: ${title}, ${sub}. Details öffnen`;
  return `<button type="button" class="warn-banner lvl-${lvl(top.level)}${official ? '' : ' calc'}" data-action="warnings" aria-label="${esc(aria)}">
    <span class="wb-icon">${uiIcon('warning')}</span>
    <span class="wb-text"><strong>${esc(title)}</strong><span>${esc(sub)}</span></span>
    ${more > 0 ? `<span class="wb-more">+${more}</span>` : ''}
    ${uiIcon('chevron', 'ui-ic wb-chev')}
  </button>`;
}

/** Warnungen eines Tages im Tagesdetail, nur zum Lesen. span: Zeitraum des Tages (js/warnings.js: daySpan), today: der laufende Tag */
export const dayWarnings = (list, span, today, tz) => list.map((w) => `<div class="warn-banner lvl-${lvl(w.level)}${w.source === 'dwd' ? '' : ' calc'}">
    <span class="wb-icon">${uiIcon('warning')}</span>
    <span class="wb-text"><strong><span class="sr-only">Warnung: </span>${esc(warnTitle(w))}</strong><span>${cap(dayRange(w, span, today, tz))} · ${source(w)}</span></span>
  </div>`).join('');

export function openWarnings(list, tz) {
  openSheet({
    title: list.length === 1 ? 'Warnung' : `${list.length} Warnungen`,
    render(body) {
      body.innerHTML = list.map((w) => {
        const official = w.source === 'dwd';
        return `<article class="warn-item lvl-${lvl(w.level)}${official ? '' : ' calc'}">
          <header class="wi-head">
            <span class="wb-icon">${uiIcon('warning')}</span>
            <div><h3>${esc(warnTitle(w))}</h3>
            <p class="wi-meta"><span class="wi-level">${LEVEL_NAMES[lvl(w.level)] || ''}</span> · ${esc(fmtRange(w, tz))}</p></div>
          </header>
          ${official
            ? `${w.description ? `<p>${esc(w.description)}</p>` : ''}${w.instruction ? `<p class="wi-instr">${esc(w.instruction).replace(/\n/g, '<br>')}</p>` : ''}
               <p class="wi-src">Quelle: ${esc(w.sender)} (amtlich)</p>`
            : `${peakText(w.peak) ? `<p>${esc(peakText(w.peak))}.</p>` : ''}
               <p class="wi-src">Berechnet – nicht amtlich.</p>`}
        </article>`;
      }).join('');
    },
  });
}
