// "Installieren"-Knopf im Browser.
// Android/Chrome/Edge: nativer Installationsdialog (beforeinstallprompt).
// iPhone/iPad (Safari): keine Schnittstelle – Anleitung "Teilen → Zum Home-Bildschirm".
// In der bereits installierten App (Standalone) erscheint nichts.
import { openSheet, pushSheet, backSheet, isSheetOpen } from './sheet.js';
import { uiIcon } from './icons.js';
import { toast } from './util.js';

let deferred = null;
let onChange = () => {};

export const standalone = () =>
  matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches || navigator.standalone === true;
const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Kann die App hier installiert werden (bzw. gibt es eine Anleitung)? */
export function canInstall() {
  if (standalone()) return false;
  return !!deferred || isIOS();
}

export function initInstall(changed) {
  onChange = changed || onChange;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // eigener Knopf statt Mini-Infoleiste
    deferred = e;
    onChange();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    onChange();
    toast('Rainbow Radar wurde installiert');
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-action="install"]')) install();
  });
}

async function install() {
  if (deferred) {
    const ev = deferred;
    deferred = null; // ein Prompt ist nur einmal verwendbar
    try { await ev.prompt(); await ev.userChoice; } catch { /* abgebrochen oder schon verwendet */ }
    onChange();
    return;
  }
  if (isIOS()) {
    // aus den Einstellungen als Unterseite
    (isSheetOpen() ? pushSheet : openSheet)({
      title: 'App installieren',
      render(body) {
        body.innerHTML = `
          <ol class="install-steps">
            <li><span class="is-num">1</span><span>In Safari auf <b>Teilen</b> ${uiIcon('share', 'ui-ic ui-ic-inline')} tippen – je nach Ansicht unten oder im Menü <b>•••</b></span></li>
            <li><span class="is-num">2</span><span><b>Zum Home-Bildschirm</b> wählen</span></li>
            <li><span class="is-num">3</span><span>Oben rechts auf <b>Hinzufügen</b> tippen</span></li>
          </ol>
          <button type="button" class="btn btn-primary install-ok">Verstanden</button>`;
        body.querySelector('.install-ok').addEventListener('click', () => backSheet());
      },
    });
  }
}
