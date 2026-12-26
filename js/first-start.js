// Erster Start (noch kein Ort gewählt): Im Hintergrund läuft das Radar über Deutschland, davor ein Blatt mit den beiden Wegen zum
// Ort – Standort (die Karte fliegt hin) oder Suche. Beide enden in „Heute“. Danach kommt diese Ansicht nicht wieder.
import { uiIcon } from './icons.js';
import { APP_ICON } from './config/sources.js';
import { openSheet } from './sheet.js';
import { privacyHtml } from './ui-info.js';
import { radarStartPad, radarFlyTo } from './radar.js';
import { reducedMotion } from './util.js';

let el = null, ro = null;

/** Blatt zeigen (on) oder entfernen. o: { onGps, onSearch } */
export function firstStart(on, { onGps, onSearch } = {}) {
  document.documentElement.classList.toggle('start-mode', on);
  if (!on) { ro?.disconnect(); el?.remove(); el = ro = null; return; }
  if (el) return;
  el = document.createElement('div');
  el.className = 'start no-swipe';
  el.innerHTML = `<p class="start-brand"><img src="${APP_ICON}" alt="" width="38" height="38">Rainbow Radar</p>
    <p class="start-live" hidden><i></i><span></span></p>
    <section class="start-sheet" aria-labelledby="start-t">
      <h1 id="start-t">Schirm oder Sonnenbrille?</h1>
      <p class="start-sub">Wetter, Regenradar und Klima für deinen Ort</p>
      <button type="button" class="btn btn-primary" data-start="gps">${uiIcon('location-fill')}<span>Meinen Standort verwenden</span></button>
      <button type="button" class="btn start-second" data-start="search">${uiIcon('search')}<span>Ort suchen</span></button>
      <p class="start-note" role="alert" hidden></p>
      <p class="start-priv">${uiIcon('shield')}<span>Kein Konto, kein Tracking. Dein Ort wird nur für die Wetterabfrage genutzt. <button type="button" data-start="privacy">Datenschutz</button></span></p>
    </section>`;
  document.body.append(el);
  const sheet = el.querySelector('.start-sheet'), pad = () => radarStartPad(sheet.offsetHeight);
  ro = new ResizeObserver(pad);
  ro.observe(sheet);
  pad();
  el.addEventListener('click', (e) => {
    const what = e.target.closest('[data-start]')?.dataset.start;
    if (what === 'gps') onGps();
    if (what === 'search') onSearch();
    if (what === 'privacy') openSheet({ title: 'Datenschutz', render: (body) => { body.innerHTML = `<div class="info-text"><div class="method start-info">${privacyHtml()}</div></div>`; } });
  });
}

/** Standort wird gerade bestimmt: Knopf zeigt es */
export function startBusy(on) {
  const b = el?.querySelector('[data-start="gps"]');
  if (!b || b.disabled === on) return;
  b.disabled = on;
  b.lastElementChild.textContent = on ? 'Standort wird bestimmt …' : 'Meinen Standort verwenden';
}

/** Warum der Standort nicht ging, unter den Knöpfen ('' blendet aus). @returns gezeigt? (false: kein erster Start) */
export function startNote(text) {
  const p = el?.querySelector('.start-note');
  if (!p) return false;
  p.textContent = text;
  p.hidden = !text;
  return true;
}

/** Zeit des Bilds, das im Hintergrund läuft */
export function startFrame({ time, kind }) {
  const l = el?.querySelector('.start-live');
  if (!l) return;
  l.hidden = false;
  l.lastElementChild.textContent = time;
  l.classList.toggle('ahead', !kind.startsWith('Radar'));
}

/** Ort steht fest: Blatt gleitet weg, die Karte fliegt hin; Promise, erfüllt, wenn „Heute“ kommen kann */
export function startLeave(place) {
  if (!el || reducedMotion()) return Promise.resolve();
  el.classList.add('out');
  document.documentElement.classList.add('start-out');
  return radarFlyTo(place).finally(() => document.documentElement.classList.remove('start-out'));
}
