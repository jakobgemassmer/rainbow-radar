// "App teilen": Blatt mit Vorschaubild, "Teilen …" (System-Teilen) und "Link kopieren".
// Geteilt wird nur der Link zur App – kein Ort, keine Einstellung. Die Vorschau im Chat
// (Bild, Titel, Beschreibung) kommt aus den og:-Angaben in index.html.
import { openSheet, closeSheet } from './sheet.js';
import { uiIcon } from './icons.js';
import { toast } from './util.js';
import { FORECAST_DAYS } from './config/sources.js';

const TITLE = 'Rainbow Radar';
const TEXT = `Wetter, ${FORECAST_DAYS}-Tage-Vorschau, Regenradar und Klimadiagramm – ohne Konto und ohne Tracker.`;

/** Öffentliche Adresse der App (aus <link rel="canonical">, sonst die aktuelle). */
function appUrl() {
  return document.querySelector('link[rel="canonical"]')?.href || new URL('./', location.href).href;
}

/** Teilen-Symbol passend zur Plattform: Android drei Punkte, sonst Kästchen mit Pfeil. */
export const shareIconKey = () => (/Android/i.test(navigator.userAgent) ? 'share-android' : 'share');

export function openShare() {
  const canShare = typeof navigator.share === 'function';
  openSheet({
    title: 'Rainbow Radar teilen',
    render(body) {
      body.innerHTML = `
        <img class="share-preview" src="icons/og-image.jpg" width="1200" height="630"
          alt="Vorschau: Rainbow-Radar-Logo mit Name und den wichtigsten Funktionen">
        <p class="share-text">Empfehle die App weiter – im Chat erscheint diese Vorschau mit Link. Es wird kein Ort und keine Einstellung mitgeschickt.</p>
        ${canShare ? `<button type="button" class="btn btn-primary share-btn" data-share="system">${uiIcon(shareIconKey(), 'ui-ic')}<span>Teilen …</span></button>` : ''}
        <button type="button" class="btn ${canShare ? 'btn-secondary' : 'btn-primary'} share-btn" data-share="copy">Link kopieren</button>`;
      // onclick statt addEventListener: das Sheet wird wiederverwendet, sonst sammelten sich die Handler
      body.onclick = (e) => {
        const b = e.target.closest('[data-share]');
        if (b) (b.dataset.share === 'system' ? shareSystem : copyLink)();
      };
    },
  });
}

async function shareSystem() {
  try {
    await navigator.share({ title: TITLE, text: TEXT, url: appUrl() });
    closeSheet();
  } catch (e) {
    if (e?.name !== 'AbortError') copyLink(); // Abbruch durch Nutzer: Blatt bleibt offen
  }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(appUrl());
    closeSheet();
    toast('Link kopiert');
  } catch {
    toast('Kopieren nicht möglich');
  }
}
