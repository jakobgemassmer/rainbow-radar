// Zusatzdaten zur Vorhersage des gewählten Orts, nachgeladen und alle optional: Warnungen, Messwerte, Stationsvorhersage,
// Feinmodelle, Regen in X Minuten, Luft, Ensemble. Bis zur Antwort gilt der bisherige Wert desselben Ortes (nach einem Neustart der gespeicherte, js/place-cache.js), eine neue
// Vorhersage stößt jeweils einen neuen Abruf an (js/util.js: asyncSlot).
import * as S from './state.js';
import { getSpread, getEnsemble, peekEnsemble, peekRuns } from './api.js';
import { ensembleSpread } from './ensemble.js';
import { fetchDwdWarnings, peekDwdWarnings, dwdSays, inForce } from './warnings.js';
import { fetchSunObs, peekSunObs } from './sunobs.js';
import { fetchStation, peekStation } from './station.js';
import { fetchMosmix, peekMosmix } from './mosmix.js';
import { fetchScene, peekScene } from './scene.js';
import { getHires, peekHires } from './hires.js';
import { getAirRaw, peekAir, computeAir } from './air.js';
import { rainSoon, validRain } from './rain-soon.js';
import { sourceDue } from './radar-source.js';
import { todayIndex } from './days.js';
import { MIN_S, MIN_MS } from './time.js';
import { asyncSlot, isOffline, lru } from './util.js';
import { isSelected, isTop, dwellLeft, afterDwell, dwelling } from './selected.js';
import { RADAR_MAX_AGE_MIN, ENSEMBLE } from './config/thresholds.js';
import { GATHER_MS, PRELOAD_MS, TTL_MIN } from './config/timing.js';
import { STORE } from './config/tuning.js';

let draw = () => {};
/** render: zeichnet neu, sobald ein Wert eintrifft */
export function initExtras(render) { draw = render; }

// Nach dem Start treffen die Werte kurz nacheinander ein. Zusammen gezeichnet springt die Ansicht einmal statt bei jedem: sobald
// keiner mehr aussteht, spätestens GATHER_MS nach dem ersten. „Regen in X Minuten“ wartet nicht (rerender) und nimmt alles mit
const slots = [];
let gather = 0;
const rerender = () => { clearTimeout(gather); gather = 0; draw(); };
const rerenderSoon = () => {
  gather ||= setTimeout(rerender, GATHER_MS);
  setTimeout(() => { if (gather && !slots.some((s) => s.current?.busy)) rerender(); }); // erst danach ist der eigene Abruf beendet
};
/** asyncSlot, auf dessen Wert die anderen beim Zeichnen warten */
const gathered = (o) => { const s = asyncSlot({ onUpdate: rerenderSoon, ...o }); slots.push(s); return s; };

/** Stempel einer Vorhersage: der Abruf selbst, auch nach dem Nachführen von „jetzt“ (js/app.js: render) */
export const stampOf = (fc) => fc.stamp ?? fc;

/** Ein Wert je Vorhersage und Ort: load(place, fc, slot) -> Promise (undefined = bisherigen behalten), offline kein Abruf */
function perForecast(load, initial = () => null) {
  const slot = gathered({ initial, load: (me, place, fc) => (isOffline() ? null : load(place, fc, me)) });
  return (fc, place) => slot.get(stampOf(fc), S.placeKey(place), place, fc);
}
/** nichts Neues: bisherigen Wert behalten */
const orKeep = (x) => x || undefined;

// Amtliche Warnungen (DWD, nur Deutschland); null: Er sagt nichts (noch keine Antwort, Ausland). Leer bleibt leer, dann nicht neu zeichnen
let warnForce = false;
/** Manuelles Aktualisieren umgeht den Zwischenspeicher der Warnungen */
export function forceWarnings() { warnForce = true; }
const officialFor = perForecast((place, fc, slot) => {
  const p = fetchDwdWarnings(place.lat, place.lon, { force: warnForce });
  warnForce = false;
  return p.then((list) => (list?.length || (list && !slot.value) || slot.value?.length ? list : undefined));
}, (place) => peekDwdWarnings(place.lat, place.lon));
// Messwerte der vergangenen Stunden von heute (nur Deutschland): Sonne, Wolken, Regen
const today0 = (fc) => fc.data.daily.time[todayIndex(fc.data)];
const pastFor = perForecast((place, fc) => fetchSunObs(place.lat, place.lon, today0(fc)).then(orKeep), (place, fc) => peekSunObs(place.lat, place.lon, today0(fc)));
// aktuelle Temperatur der nächsten DWD-Station und Stationsvorhersage MOSMIX (beides nur Deutschland)
const stationFor = perForecast((place) => fetchStation(place.lat, place.lon).then(orKeep), (place) => peekStation(place.lat, place.lon));
const mosmixFor = perForecast((place) => fetchMosmix(place.lat, place.lon).then(orKeep), (place) => peekMosmix(place.lat, place.lon));
// Landschaft in der Sichtweite-Kachel; bis zur ersten Antwort nur der Himmel
const sceneFor = perForecast((place, fc) => fetchScene(place, fc.data.elevation), (place) => peekScene(place));
// Heute und morgen: Feinmodelle (Regenrisiko mit dem Ensemble, Gewitter; Schalter HIRES.on)
const hiresFor = perForecast((place) => getHires(place).then(orKeep), (place) => peekHires(place));

// „Regen in X Minuten“: Radar-Hochrechnung am Ort; neu, sobald ein neues Radarbild fällig ist
// (angestoßen durch das minütliche Neuzeichnen von „Heute“).
// Letztes Ergebnis je Ort gespeichert: beim Start sofort sichtbar (solange das Radarbild jung genug ist),
// die neue Hochrechnung ersetzt es dann
const tapped = lru(STORE.memPlaces); // Ort -> Hochrechnung angetippter Orte; nur im Arbeitsspeicher, sonst verdrängten sie die der Favoriten
/** Letztes Ergebnis am Ort oder null (gespeichert oder auf der Karte angetippt, das neuere) */
function rainSaved(key) {
  const r = S.storage.read('rain', {})[key], t = tapped.peek(key);
  return t && !(validRain(r) && r.t0 >= t.t0) ? t : validRain(r) ? r : null;
}
/** Ist das Radarbild der Hochrechnung r zu alt, um sie zu zeigen (oder fehlt sie)? */
const tooOld = (r) => Date.now() / 1000 - (r?.t0 || 0) > RADAR_MAX_AGE_MIN * MIN_S;
/** … nur, solange kein neueres Radarbild fällig ist */
const current = (r) => (r && !sourceDue(r.src, r.t0, r.t0 * MIN_MS / MIN_S) ? r : null);
function saveRain(key, data) {
  const all = S.storage.read('rain', {});
  delete all[key];
  if (data) all[key] = data;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - STORE.rain))) delete all[k];
  S.storage.write('rain', all);
}
const rainSlot = asyncSlot({
  initial: (place) => rainSaved(S.placeKey(place)),
  // gewählter Ort: Heute zeigt es gleich, also vor dem Vorladen des Radars rechnen (urgent; prepRadar wartet darauf)
  load: (slot, place) => (isOffline() ? null : (rainBusy = { key: slot.key, p: Promise.resolve(current(tapped.peek(slot.key)) ?? rainSoon(place, { urgent: true, than: slot.value?.t0, draft: true })) }).p
    .then((data) => { saveRain(slot.key, data); if (slot === rainSlot.current) rainWas = { key: slot.key, state: data ? 'ok' : 'none' }; return data; })),
  // open: gleich noch einmal zeichnen – erst dann ist dieser Abruf beendet, und rainFor fragt genauer
  onUpdate: () => { rerender(); if (rainSlot.current?.value?.open) setTimeout(rerender); },
  // ohne neue Hochrechnung: ein Ergebnis, dessen Radarbild älter als RADAR_MAX_AGE_MIN ist, nicht mehr zeigen
  onError: (slot) => {
    if (!tooOld(slot.value)) return;
    const known = rainWas.key === slot.key && rainWas.state === 'error' && !slot.value;
    slot.value = null;
    rainWas = { key: slot.key, state: 'error' };
    if (!known) rerender();
  },
});
let rainWas = { key: '', state: '' }; // wie der letzte Abruf ausging – gilt, bis der nächste fertig ist
/** Stand des Radars am Ort: 'ok', 'none' (hier misst keins), 'error' (nicht erreichbar) oder 'busy' (zum ersten Mal gefragt) */
function rainState(place) {
  if (isOffline()) return 'error';
  const cur = rainSlot.current, key = S.placeKey(place);
  // nach einer langen Pause gilt das letzte Ergebnis nicht mehr, das neue ist unterwegs
  const renewing = cur?.key === key && cur.busy && cur.value && tooOld(cur.value);
  return rainWas.key === key && !renewing ? rainWas.state : 'busy';
}
let rainBusy = null; // laufende Hochrechnung für Heute: { key, p }
/** Fertig mit „Regen in X Minuten“ für den Ort (sofort, wenn nichts läuft) */
export const rainDone = (place) => (rainBusy?.key === S.placeKey(place) ? rainBusy.p.then(() => {}, () => {}) : Promise.resolve());
/** Hochrechnung für einen angetippten Ort der Radarkarte. Ist er ein Favorit, bekommt sie auch dessen Liste, sonst stünde dort etwas anderes */
export async function rainAt(place) {
  const key = S.placeKey(place), saved = current(rainSaved(key));
  if (saved) return saved;
  const data = await rainSoon(place, { urgent: true });
  if (data) tapped.set(key, data); // „Heute“ übernimmt sie, wenn man dorthin wechselt
  if (S.isFavorite(place)) { saveRain(key, data); rerender(); }
  return data;
}
/** Zuletzt gespeicherte Hochrechnung am Ort oder null */
export const peekRain = (place) => rainSaved(S.placeKey(place));
function rainFor(place) {
  const key = S.placeKey(place), cur = rainSlot.current;
  // open: Regen oder Schnee steht noch nicht fest, gleich genauer fragen (js/rain-soon.js)
  if (cur?.key === key && !cur.busy && (cur.value?.open || sourceDue(cur.value?.src, cur.value?.t0, cur.at))) rainSlot.renew();
  return rainSlot.get(key, key, place);
}

/** Beim Start: „Regen in X Minuten“ sofort anstoßen, neben der Vorhersage statt nach ihr (render nimmt das Ergebnis) */
export const startRain = (place) => { rainFor(place); };

/** Hochrechnung zum Vorladen (Favoriten): nur, wenn die gespeicherte älter als TTL_MIN.rainPreload ist */
export async function preloadRain(place) {
  const key = S.placeKey(place);
  if (rainSlot.current?.key === key) return; // gewählter Ort: rainFor kümmert sich
  const saved = rainSaved(key);
  if (saved && Date.now() / 1000 - (saved.t0 || 0) < TTL_MIN.rainPreload * MIN_S) return;
  saveRain(key, await rainSoon(place));
}

// Luftqualität und Pollen (Zwischenspeicher TTL_MIN.air; gespeicherte Werte sofort zeigen)
const airSlot = gathered({ initial: (place) => peekAir(place), load: (slot, place) => getAirRaw(place).then(orKeep) });
const airFor = (fc, place) => computeAir(airSlot.get(stampOf(fc), S.placeKey(place), place));

// Unsicherheit (bis dahin ohne Spannbreiten): Ensemble mit rund 160 Läufen (js/ensemble.js), sonst – oder wenn es
// fehlt – der Vergleich einzelner Modelle. Das Ensemble kostet bei Open-Meteo rund 32 Abrufe je Ort: sofort für die
// obersten Favoriten (STORE.ensemblePreload) und wenn es noch frisch gespeichert ist; ein anderer gewählter Ort
// bekommt es erst, wenn er PRELOAD_MS.ensembleDwell lang gewählt bleibt.
const ensembleNow = (place) => ENSEMBLE.on && (isTop(place, STORE.ensemblePreload) || !!peekEnsemble(place)
  || (isSelected(place) && dwellLeft(PRELOAD_MS.ensembleDwell) <= 0));
const fromEnsemble = new WeakSet(); // Werte aus dem Ensemble (nicht aus dem Vergleich einzelner Modelle)
const spreadOf = (e, isEnsemble) => { const s = ensembleSpread(e); if (isEnsemble) fromEnsemble.add(s); return s; };
const spreadSlot = gathered({
  initial: (place) => { const e = peekRuns(place); return e && spreadOf(e, !!peekEnsemble(place)); },
  async load(slot, place) {
    try {
      if (ensembleNow(place)) {
        const e = await getEnsemble(place, { after: rainDone(place) });
        if (e) return spreadOf(e, true);
      } else if (ENSEMBLE.on && isSelected(place)) {
        // später erneut anfragen, falls der Ort dann noch gewählt ist
        afterDwell('ensemble', place, PRELOAD_MS.ensembleDwell, () => { if (spreadSlot.current?.key === slot.key) { spreadSlot.renew(); rerender(); } });
      }
      const e = await getSpread(place);
      return e ? spreadOf(e, false) : slot.value; // auch ohne neuen Wert neu zeichnen: „wird abgeglichen“ endet
    } finally {
      slot.done = true;
    }
  },
  onError: rerenderSoon,
});
/** Steht das Ensemble noch aus? Dann ändern sich die Tage ab MEDIAN_FROM_DAY gleich noch (Vorschau: „wird abgeglichen“). */
function spreadPending(place) {
  const cur = spreadSlot.current;
  return ENSEMBLE.on && !isOffline() && !fromEnsemble.has(cur?.value) && (!cur?.done || dwelling('ensemble', place));
}

/** Alles zur Vorhersage fc am Ort (null, solange es fehlt); stößt fehlende Abrufe an */
export function extrasFor(fc, place) {
  const spread = spreadSlot.get(stampOf(fc), S.placeKey(place), place);
  return {
    spread, spreadPending: spreadPending(place), rain: rainFor(place), rainState: rainState(place), obs: stationFor(fc, place), mos: mosmixFor(fc, place),
    hires: hiresFor(fc, place), past: pastFor(fc, place), air: airFor(fc, place), scene: sceneFor(fc, place), official: inForce(dwdSays(place.cc, officialFor(fc, place))), // Land erst hier: Der Standort kennt es oft später
  };
}
