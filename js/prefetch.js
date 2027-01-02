// Was im Hintergrund vorgeladen wird (Ablauf: js/preload.js): alle Reiter für die Favoriten und jeden neu gewählten Ort,
// damit ein Wechsel sofort fertig ist. Jeder Schritt lässt aus, was noch frisch gespeichert ist.
import * as S from './state.js';
import { getForecast, getSpread, getEnsemble } from './api.js';
import { getAirRaw } from './air.js';
import { getHires } from './hires.js';
import { fetchMosmix } from './mosmix.js';
import { fetchStation } from './station.js';
import { fetchDwdWarnings } from './warnings.js';
import { getClimate, climateComplete } from './climate.js';
import { preloadRain, rainDone } from './extras.js';
import { prepareRadar } from './radar.js';
import { initPreload, preload } from './preload.js';
import { isSelected, isTop, dwellLeft, afterDwell } from './selected.js';
import { ENSEMBLE } from './config/thresholds.js';
import { PRELOAD_MS } from './config/timing.js';
import { STORE } from './config/tuning.js';

let app = null;

// Klima kostet bei Open-Meteo pro Ort einmalig rund 900 Abrufe (30 Jahre Tageswerte; frei sind etwa
// 5000 pro Stunde): darum nur für die obersten Favoriten und den gewählten Ort (gesucht oder in der
// Favoritenliste angetippt) vorladen – diesen erst, wenn er PRELOAD_MS.climateDwell lang gewählt bleibt.
// Wer schnell weiterwechselt, lädt das Klima der übersprungenen Orte nicht (die Klima-Ansicht lädt es sofort).
async function climateStep(p) {
  if (!isTop(p, STORE.climatePreload)) {
    if (!isSelected(p)) return null;
    if (dwellLeft(PRELOAD_MS.climateDwell) > 0) {
      // Nicht hier warten – das hielte das Vorladen aller übrigen Orte auf. Stattdessen nach Ablauf nur diesen
      // Schritt erneut anmelden, falls der Ort dann noch gewählt ist
      afterDwell('climate', p, PRELOAD_MS.climateDwell, () => preload([p], { first: true, key: S.placeKey, from: STEPS.indexOf(climateStep) }));
      return null;
    }
  }
  return climateComplete(p) ? null : getClimate(p);
}
const STEPS = [
  async (p) => {                                           // Heute, Vorschau
    const res = await getForecast(p);
    if (res?.error?.kind === 'ratelimit') throw res.error;
  },
  async (p) => {                                           // Vorschau: Ensemble (oberste Favoriten), sonst Modellvergleich
    if (ENSEMBLE.on && isTop(p, STORE.ensemblePreload) && await getEnsemble(p, { after: rainDone(p) })) return;
    await getSpread(p);
  },
  (p) => getAirRaw(p),                                     // Heute: Luft und Pollen
  (p) => getHires(p),                                      // Heute/morgen: Feinmodelle (nur mit HIRES.on)
  (p) => fetchMosmix(p.lat, p.lon),                        // Heute und Favoriten: Stationsvorhersage (nur Deutschland)
  (p) => fetchStation(p.lat, p.lon),                       // Heute und Favoriten: Messwert der Station (nur Deutschland)
  (p) => fetchDwdWarnings(p.lat, p.lon),                   // Heute, Vorschau und Favoriten: amtliche Warnungen
  preloadRain,                                             // Heute: Regen in X Minuten (Radar)
  () => app.favsReady(),                                   // Favoriten: alles für „Jetzt“ ist da
  climateStep,                                             // Klima (oberste Favoriten, gewählter Ort)
];

// Radar des gewählten Orts (Messungen und Hochrechnung) bereitlegen, damit es beim Öffnen sofort flüssig abspielt
// (js/radar.js: prepareRadar) – gleich nach dem Start bzw. der Wahl des Orts: erst Heute (höchstens PRELOAD_MS.radarWait
// darauf warten), dann das Radar; solange die App offen ist, regelmäßig (lädt nur, wenn ein neues Radarbild fällig ist).
let radarPrepTimer = 0;
export function prepRadar() {
  clearTimeout(radarPrepTimer);
  const p = S.currentPlace();
  if (!p || app.radarOpen() || document.visibilityState !== 'visible') return;
  const left = dwellLeft(PRELOAD_MS.radarWait);
  if (left > 0 && app.loading()) { radarPrepTimer = setTimeout(prepRadar, Math.min(left, PRELOAD_MS.readyPoll)); return; }
  // alles fürs Radar erst nach der Hochrechnung für Heute (ncAfter: auch, wenn inzwischen eine neue läuft – sie teilen sich den Worker)
  rainDone(p).then(() => {
    const now = S.currentPlace();
    if (now && S.placeKey(now) === S.placeKey(p) && !app.radarOpen()) prepareRadar(p, { ncAfter: () => rainDone(p) });
  });
}

/** Gewählter Ort zuerst, dann alle Favoriten */
export function preloadAll() {
  preload([S.currentPlace(), ...S.getFavorites()], { key: S.placeKey });
}

/** Neu gewählter Ort: vor allen wartenden */
export function preloadSelected() {
  preload([S.currentPlace()], { first: true, key: S.placeKey });
}

/** a: { ready(), loading(), radarOpen(), favsReady() } – Auskunft und Rückmeldung an js/app.js */
export function initPrefetch(a) {
  app = a;
  // erst vorladen, wenn die sichtbare Ansicht ihre Vorhersage hat
  initPreload({ steps: STEPS, isReady: a.ready, late: STEPS.indexOf(climateStep) });
}
