// Warn-Banner in "Heute" und Detail-Sheet.
import { uiIcon } from './icons.js';
import * as U from './units.js';
import { fmtTime, fmtWeekdayShort, dayKey } from './time.js';
import { openSheet } from './sheet.js';
import { LEVEL_NAMES } from './warnings.js';
import { WARN_SNOW_SUM_H, WARN_RAIN_SUM_H } from './config/thresholds.js';
import { esc } from './util.js';

/** Warnstufe nur als Zahl 1–4 in Klassennamen/Texte übernehmen */
const MAX_LEVEL = Math.max(...Object.keys(LEVEL_NAMES).map(Number));
const lvl = (l) => Math.min(MAX_LEVEL, Math.max(1, Math.round(+l) || 1));

function when(ts, tz) {
  if (!ts) return '';
  const now = Math.floor(Date.now() / 1000);
  const k = dayKey(ts, tz);
  const d = k === dayKey(now, tz) ? 'Heute' : k === dayKey(now + 86400, tz) ? 'Morgen' : fmtWeekdayShort(ts, tz);
  return `${d} ${fmtTime(ts, tz)}`;
}

function fmtRange(w, tz) {
  const now = Math.floor(Date.now() / 1000);
  const a = w.start && w.start > now ? when(w.start, tz) : 'Jetzt';
  const b = w.end ? when(w.end, tz) : 'auf Weiteres';
  // gleicher Tag: "Heute 14:00–20:00"
  if (w.start > now && w.end && dayKey(w.start, tz) === dayKey(w.end, tz)) return `${a}–${fmtTime(w.end, tz)}`;
  return `${a} – ${b}`;
}

function peakText(p) {
  if (!p) return '';
  switch (p.type) {
    case 'wind': return `Böen bis ${U.wind(p.value)}`;
    case 'tempMin': return `Tiefstwert ${U.temp(p.value)}`;
    case 'tempMax': return `Gefühlt bis ${U.temp(p.value)}`;
    case 'temp': return `${p.cause ? p.cause + ', t' : 'T'}emperatur um ${U.temp(p.value)}`;
    case 'rate': return `Bis ${U.precip(p.value)} pro Stunde${p.sum6 ? `, ${U.precip(p.sum6)} in ${WARN_RAIN_SUM_H} Std.` : ''}`;
    case 'snow': return `Ca. ${U.fmtNum(p.value, p.value < 10 ? 1 : 0)} cm Neuschnee in ${WARN_SNOW_SUM_H} Std.`;
    default: return '';
  }
}

export function warningBanner(list, tz) {
  if (!list?.length) return '';
  const top = list[0];
  const official = top.source === 'dwd';
  const more = list.length - 1;
  const title = top.title;
  const sub = `${fmtRange(top, tz)} · ${official ? 'DWD' : 'berechnet'}`;
  const aria = `${list.length === 1 ? '1 Warnung' : `${list.length} Warnungen`}: ${title}, ${sub}. Details öffnen`;
  return `<button type="button" class="warn-banner lvl-${lvl(top.level)}${official ? '' : ' calc'}" data-action="warnings" aria-label="${esc(aria)}">
    <span class="wb-icon">${uiIcon('warning')}</span>
    <span class="wb-text"><strong>${esc(title)}</strong><span>${esc(sub)}</span></span>
    ${more > 0 ? `<span class="wb-more">+${more}</span>` : ''}
    ${uiIcon('chevron', 'ui-ic wb-chev')}
  </button>`;
}

export function openWarnings(list, tz) {
  openSheet({
    title: list.length === 1 ? 'Warnung' : `${list.length} Warnungen`,
    render(body) {
      body.innerHTML = list.map((w) => {
        const official = w.source === 'dwd';
        return `<article class="warn-item lvl-${lvl(w.level)}${official ? '' : ' calc'}">
          <header class="wi-head">
            <span class="wb-icon">${uiIcon('warning')}</span>
            <div><h3>${esc(w.title)}</h3>
            <p class="wi-meta"><span class="wi-level">${LEVEL_NAMES[lvl(w.level)] || ''}</span> · ${esc(fmtRange(w, tz))}</p></div>
          </header>
          ${official
            ? `${w.description ? `<p>${esc(w.description)}</p>` : ''}${w.instruction ? `<p class="wi-instr">${esc(w.instruction).replace(/\n/g, '<br>')}</p>` : ''}
               <p class="wi-src">Quelle: ${esc(w.sender)} (amtlich)</p>`
            : `${peakText(w.peak) ? `<p>${esc(peakText(w.peak))}.</p>` : ''}
               <p class="wi-src">Berechnet aus der Vorhersage, wie die App sie zeigt (mit Radarabgleich und Mittel der Modelle) – nicht amtlich.</p>`}
        </article>`;
      }).join('');
    },
  });
}
