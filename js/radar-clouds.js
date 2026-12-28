// Wolkenebene der Radarkarte, mit eigenem Zustand (aus js/radar.js gelöst). Im Modus „Aktuell“ im Gebiet des Satelliten
// das Satellitenbild des DWD (js/radar-satellite.js): mit dem Höhenwind mitgezogen, nachts und ab
// +SAT_CLOUDS.blendFromMin mit dem Modell gemischt. Sonst, bei „Bis morgen“, außerhalb Europas oder wenn das Bild nicht zu
// haben ist, die Bedeckung des Modells (js/radar-model.js, stündlich, zeitlich interpoliert).
// radar.js gibt Karte, Modell-Raster und Zeitleiste herein und nutzt nur show(f), stale(f), source und note; Hinweis neben
// den Ebenen und Quellenangabe setzt radar.js daraus zusammen (changed).
import { fmtTime } from './time.js';
import { cloudAt } from './model-render.js';
import { renderClouds } from './radar-model.js';
import { satArea, satCovers, loadSat, renderSat, driftField, satWarps, blendWeight, shifted } from './radar-satellite.js';
import { isDark } from './theme.js';
import { NOWCAST_STEP_MIN, SAT_MS } from './config/timing.js';
import { SAT_CLOUDS } from './config/tuning.js';

const STEP_S = NOWCAST_STEP_MIN * 60;
const BLEND_STEPS = 10; // Anteil des Modells im Schlüssel der Bilder: auf Zehntel gerundet

/**
 * @param o.L, o.map   Leaflet und Karte (mit der Fläche „clouds“)
 * @param o.imgs       Bildspeicher, mit den Modellbildern geteilt (radar-model.js: imageCache)
 * @param o.model      { get(), covers(need), load(what, need) } – das Modell-Raster der Karte
 * @param o.frame      () => gezeigtes Bild der Zeitleiste
 * @param o.span       () => [erste, letzte Zeit] der Zeitleiste (s)
 * @param o.radarMode  () => Modus „Aktuell“ (sonst „Bis morgen“)
 * @param o.on         () => Wolkenebene eingeschaltet
 * @param o.tz         () => Zeitzone des Orts
 * @param o.busy       (delta) => Ladeanzeige
 * @param o.changed    () => Quelle oder Uhrzeit der Wolken haben gewechselt (Hinweis, Quellenangabe, Zeitleiste ohne Regen)
 */
export function createClouds({ L, map, imgs, model, frame, span, radarMode, on, tz, busy, changed }) {
  const overlay = L.imageOverlay('data:,', [[0, 0], [1, 1]], { pane: 'clouds', className: 'cloud-overlay', interactive: false });
  let sat = null;          // Satellitenbild { id, t, region, W, H, zoom, wind, cov, at } (js/radar-satellite.js)
  let satPromise = null, satFailedAt = 0;
  // was die Ebene zeigt: 'sat', 'mix' (Satellit + Modell), 'model', 'loading' (noch nichts), 'none' (nichts zu haben)
  // oder '' (aus); srcT: Uhrzeit des gezeigten Satellitenbilds
  let src = '', srcT = '';

  const view = () => { const b = map.getBounds(); return { s: b.getSouth(), w: b.getWest(), n: b.getNorth(), e: b.getEast() }; };
  const fieldAt = (s, t) => driftField(s.wind, s.t, t);
  /** Satellitenbild nutzbar: Ausschnitt im Gebiet und kein Fehler in letzter Zeit */
  const satUsable = () => Date.now() - satFailedAt > SAT_MS.retry && satArea(view());

  function hide() { if (map.hasLayer(overlay)) overlay.remove(); }
  function place(b, url) {
    overlay.setBounds(L.latLngBounds([b.s, b.w], [b.n, b.e]));
    overlay.setUrl(url);
    if (!map.hasLayer(overlay)) overlay.addTo(map);
  }

  /** Woher die gezeigten Wolken kommen (radar.js liest source und note) */
  function setSource(next) {
    const t = next === 'sat' || next === 'mix' ? String(sat?.t ?? '') : '';
    if (next === src && t === srcT) return;
    src = next;
    srcT = t;
    changed();
  }

  /** Satellitenbild für den Ausschnitt laden; ein Fehler schaltet für SAT_MS.retry auf das Modell */
  function loadSatView() {
    if (satPromise) return satPromise;
    busy(+1);
    // erst grob, dann scharf: das scharfe ersetzt das grobe, solange es noch dasselbe Gebiet ist
    const sharp = (s) => {
      if (!sat?.coarse || sat.region !== s.region) return;
      sat = s;
      const f = frame();
      if (f) show(f);
    };
    satPromise = loadSat(view(), map.getZoom(), span(), sat, sharp)
      .then((s) => { sat = s; return s; })
      .catch((err) => { satFailedAt = Date.now(); throw err; })
      .finally(() => { satPromise = null; busy(-1); });
    return satPromise;
  }

  /** Deckt das Satellitenbild, für das Bild f gezogen, die Karte (bei passendem Zoom, nicht zu lange her)? */
  function satFits(f) {
    if (!sat || Math.abs(map.getZoom() - sat.zoom) >= 1 || Date.now() - sat.at > SAT_MS.caps) return false;
    return satCovers(sat, view(), fieldAt(sat, f.t).mean);
  }

  function showSat(f) {
    if (!satFits(f)) {
      if (!map.hasLayer(overlay)) setSource('loading');
      loadSatView().then(() => { if (frame() === f) show(f); }, () => { if (frame() === f) showModel(f); });
      if (!sat || !satCovers(sat, view(), fieldAt(sat, f.t).mean)) return;
    }
    const s = sat, field = fieldAt(s, f.t), dark = isDark();
    // Modell dazu: nachts (Infrarot) und ab +blendFromMin – mit dem gröberen Raster, ein feineres (Regen) tut es auch
    const blend = blendWeight(f.t, Date.now() / 1000);
    const need = SAT_CLOUDS.nightPoints, wantModel = s.cov.nightShare >= SAT_CLOUDS.nightMin || blend > 0;
    if (wantModel && !model.covers(need)) model.load('Wolken', need).then(() => { if (frame() === f) show(f); }).catch(() => {});
    const m = wantModel && model.covers(need) ? model.get() : null, c = m ? cloudAt(m.hourly, f.t) : null;
    // ein Bild für alle Zeiten, solange nur die Lage wandert; mit Modell oder unterschiedlich ziehenden Feldern eines
    // je Zeitschritt
    const mixed = !!(m && c), perStep = mixed || satWarps(s, field);
    const key = `sat|${s.id}|${dark ? 1 : 0}|${perStep ? `${mixed ? `${m.at}|${Math.round(blend * BLEND_STEPS)}` : '-'}|${Math.round(f.t / STEP_S)}` : 'day'}`;
    imgs.get(key, () => renderSat(s, field, dark, m, c, blend)).then((img) => {
      if (frame() !== f || sat !== s || !on() || isDark() !== dark || !img?.url) return;
      place(shifted(s.region, fieldAt(s, f.t).mean), img.url);
      setSource(mixed ? 'mix' : 'sat');
    }, () => {});
  }

  function showModel(f) {
    const cur = model.get();
    if (!cur || !model.covers()) {
      if (!cur && !map.hasLayer(overlay)) setSource('loading');
      // scheitert auch das Modell (offline, Kontingent), steht da „nicht verfügbar“ statt „lädt …“; nächstes Bild: neuer Versuch
      model.load('Wolken').then(() => { if (frame() === f) showModel(f); }, () => { if (frame() === f && !model.get() && on()) setSource('none'); });
      if (!cur) return;
    }
    const m = model.get(), c = cloudAt(m.hourly, f.t);
    if (!c) { hide(); return; }
    const dark = isDark();
    imgs.get(`${m.at}|cloud|${Math.round(f.t / STEP_S)}|${dark ? 1 : 0}`, () => renderClouds(m, c, dark)).then((img) => {
      if (frame() !== f || model.get() !== m || !on() || isDark() !== dark || !img?.url) return;
      place(m.bounds, img.url);
      setSource('model');
    }, () => {});
  }

  /** Wolken zum Bild f der Zeitleiste zeigen (oder entfernen, wenn die Ebene aus ist) */
  function show(f) {
    if (!on()) { hide(); setSource(''); return; }
    if (radarMode() && satUsable()) showSat(f);
    else showModel(f);
  }

  return {
    show,
    /** Nach Verschieben oder Zoomen: deckt das gezeigte Bild (Satellit oder Modell) die Karte nicht mehr? */
    stale: (f) => (radarMode() && satUsable() ? !satFits(f) : !model.covers()),
    /** Quelle der gezeigten Wolken: 'sat', 'mix', 'model', 'loading', 'none' oder '' */
    get source() { return src; },
    /** Hinweis neben den Ebenen-Schaltern („Wolken: Satellit 12:00 + Modell“) */
    get note() {
      return src === 'sat' || src === 'mix' ? `Wolken: Satellit ${fmtTime(sat.t, tz())}${src === 'mix' ? ' + Modell' : ''}`
        : src === 'model' ? 'Wolken: Modell' : src === 'none' ? 'Wolken: nicht verfügbar' : 'Wolken: lädt …';
    },
  };
}
