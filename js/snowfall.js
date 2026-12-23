// Schneeflocken über Schneegebieten (reine Anzeige, ohne Einfluss auf Daten oder Hochrechnung).
//
// Eine Leinwand in einer eigenen Kartenebene (Leaflet-Pane): Sie hängt fest an der Karte und wandert
// beim Verschieben exakt mit den Niederschlagsgebieten mit. Sie ist etwas größer als der sichtbare
// Ausschnitt (Rand PAD) und wird erst nach dem Verschieben neu ausgerichtet; die Flocken behalten
// dabei ihren Ort auf der Karte. Beim Zoomen werden sie kurz ausgeblendet.
// Die Flocken fallen langsam und werden nur dort sichtbar, wo im gerade gezeigten Bild Schnee liegt:
// Dafür wird in einem Raster (CELL Pixel) abgefragt, ob an der Stelle Schnee fällt; zwischen den Rasterpunkten
// wird gemittelt, sichtbar ist eine Flocke erst ab etwa der halben Strecke (≈ Rand des Schneegebiets). So
// reichen die Flocken auch weit herausgezoomt nur ganz knapp über das Violett hinaus. Jede Flocke blendet
// weich ein und aus. Bei „Bewegung reduzieren“ stehen die Flocken still. Ohne Schnee läuft
// keine Animation und kein Zeitgeber: Die Maske wird nur neu bestimmt, wenn sich etwas ändert
// (anderes Bild, Kacheln nachgeladen, Karte verschoben – update() bzw. Kartenereignisse).

import { frozen } from './config/freeze.js';
import { flakeSprite } from './dials.js';

/** Schneeflocken auf der Radarkarte */
export const SNOWFALL = frozen({
  cellPx: 8,                // Raster der Schnee-Maske
  edge: [0.3, 0.7],         // gemittelter Schneeanteil: darunter keine Flocke, darüber volle Deckkraft (0,5 ≈ Rand)
  density: 1 / 1500,        // Flocken je px² (über die ganze Karte verteilt; sichtbar nur im Schnee)
  rebuildMs: 400,           // Maske höchstens so oft neu (Kacheln laden nacheinander nach)
  fps: 30,                  // Bilder je Sekunde
  pad: 0.25,                // Rand um den sichtbaren Ausschnitt (Anteil der Kartengröße je Seite)
  sizes: [1.4, 2.6, 4],     // Radius: Punkt, kleiner Stern, Stern mit Seitenästen
  mix: [0.45, 0.6],         // Anteil Punkte; vom Rest Anteil kleiner Sterne
  speed: [14, 30],          // px/s
  sway: [4, 12],            // px seitliches Pendeln
  swayRate: 0.8, spinRate: 0.4, // je s
  alpha: 0.92, minAlpha: 0.03, fadeRate: 6, // Deckkraft, unsichtbar ab, Ein-/Ausblenden je s (fällt eine Flocke
                            // aus dem Schnee, ist sie nach wenigen Pixeln verschwunden)
  maxDtS: 0.1,              // s – längere Pausen (Tab im Hintergrund) zählen nur so viel, sonst springen die Flocken
  minWaitMs: 16,            // ms – kürzeste Wartezeit bis zum nächsten Neuaufbau der Maske
  edgePx: 4,                // px – Flocken verschwinden erst so weit außerhalb des Randes
  maxDpr: 2,                // Auflösung höchstens doppelt (spart Akku auf hochauflösenden Displays)
  timerMinMs: 4,            // kürzere Wartezeiten gleich mit dem nächsten Bild statt per Zeitgeber
});
const SF = SNOWFALL;

const { cellPx: CELL, density: DENSITY, rebuildMs: REBUILD_MS, fps: FPS, pad: PAD } = SF;

/**
 * @param o.L        Leaflet
 * @param o.map      Leaflet-Karte
 * @param o.pane     Name der Kartenebene für die Leinwand
 * @param o.snowAt   (lat, lon) => true, wenn dort im gezeigten Bild Schnee fällt
 * @param o.reduced  () => true bei „Bewegung reduzieren“
 */
export function createSnowfall({ L, map, pane, snowAt, reduced }) {
  const cv = document.createElement('canvas');
  cv.className = 'snowfall';
  cv.setAttribute('aria-hidden', 'true');
  map.getPane(pane).appendChild(cv);
  const g = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, gw = 0, gh = 0, mask = new Uint8Array(0), anySnow = false;
  let origin = null, hidden = false; // Ebenen-Pixel der linken oberen Ecke der Leinwand
  const flakes = [];
  let running = false, raf = 0, timer = 0, last = 0, lastBuild = 0, drawn = false, dirty = true;
  const sprites = SF.sizes.map(flakeSprite); // Punkt, kleiner Stern, Stern mit Seitenästen

  /** Leinwand auf den aktuellen Ausschnitt (mit Rand) ausrichten; Flocken bleiben an ihrem Kartenort */
  function reset() {
    const size = map.getSize(), px = Math.round(size.x * PAD), py = Math.round(size.y * PAD);
    const o = map.containerPointToLayerPoint([-px, -py]).round();
    const w = size.x + 2 * px, h = size.y + 2 * py, d = Math.min(SF.maxDpr, window.devicePixelRatio || 1);
    if (w !== W || h !== H || d !== dpr) {
      W = w; H = h; dpr = d;
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
      const n = Math.round(W * H * DENSITY);
      while (flakes.length < n) flakes.push(newFlake(Math.random() * H));
      flakes.length = n;
    }
    if (origin) {
      const dx = origin.x - o.x, dy = origin.y - o.y;
      for (const f of flakes) {
        f.x += dx; f.y += dy;
        if (f.x < 0 || f.y < -SF.edgePx || f.x > W || f.y > H + SF.edgePx) Object.assign(f, newFlake(Math.random() * H));
      }
    }
    origin = o;
    L.DomUtil.setPosition(cv, o);
    hidden = false;
    cv.style.visibility = '';
    rebuild();
    wake();
  }
  function hide() { hidden = true; cv.style.visibility = 'hidden'; for (const f of flakes) f.a = 0; }
  map.on('moveend zoomend resize viewreset', () => { if (running) reset(); });
  map.on('zoomstart zoom', () => { if (running) hide(); });

  const span = ([a, b]) => a + Math.random() * (b - a);
  function newFlake(y) {
    return {
      x: Math.random() * W, y, k: Math.random() < SF.mix[0] ? 0 : Math.random() < SF.mix[1] ? 1 : 2, rot: Math.random() * Math.PI,
      v: span(SF.speed), ph: Math.random() * Math.PI * 2, sw: span(SF.sway), a: 0,
    };
  }

  /** Schnee-Maske neu bestimmen: 1, wo am Rasterpunkt (Ecke einer CELL-Zelle) Schnee fällt */
  function rebuild() {
    lastBuild = performance.now();
    dirty = false;
    if (!origin) return;
    gw = Math.ceil(W / CELL) + 2; gh = Math.ceil(H / CELL) + 2;
    // Mercator: Breite hängt nur von y ab, Länge nur von x
    const lats = Array.from({ length: gh }, (_, j) => map.layerPointToLatLng(L.point(origin.x, origin.y + j * CELL)).lat);
    const lngs = Array.from({ length: gw }, (_, i) => map.layerPointToLatLng(L.point(origin.x + i * CELL, origin.y)).lng);
    mask = new Uint8Array(gw * gh);
    anySnow = false;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      if (snowAt(lats[j], lngs[i])) { mask[j * gw + i] = 1; anySnow = true; }
    }
  }

  const [E0, E1] = SF.edge;
  /** Deckkraft (0…1) an einem Punkt der Leinwand: Schneeanteil zwischen den vier Rasterpunkten gemittelt */
  const maskAt = (x, y) => {
    if (!anySnow || x < 0 || y < 0) return 0;
    const fx = x / CELL, fy = y / CELL, i = fx | 0, j = fy | 0;
    if (i >= gw - 1 || j >= gh - 1) return 0;
    const u = fx - i, v = fy - j, k = j * gw + i;
    const s = (mask[k] * (1 - u) + mask[k + 1] * u) * (1 - v) + (mask[k + gw] * (1 - u) + mask[k + gw + 1] * u) * v;
    return Math.min(1, Math.max(0, (s - E0) / (E1 - E0)));
  };

  function draw(dt) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const move = reduced() ? 0 : 1, t = performance.now() / 1000;
    for (const f of flakes) {
      if (move) {
        f.y += f.v * dt;
        if (f.y > H + SF.edgePx) Object.assign(f, newFlake(-SF.edgePx));
      }
      const x = f.x + (move ? Math.sin(t * SF.swayRate + f.ph) * f.sw : 0); // Maske dort, wo die Flocke gezeichnet wird
      f.a += (maskAt(x, f.y) - f.a) * Math.min(1, dt * SF.fadeRate + (move ? 0 : 1));
      if (f.a < SF.minAlpha) continue;
      const s = sprites[f.k];
      g.globalAlpha = Math.min(1, f.a) * SF.alpha;
      if (f.k) { // Sterne drehen sich langsam
        const r = f.rot + (move ? t * SF.spinRate * (f.ph > Math.PI ? 1 : -1) : 0);
        g.setTransform(dpr * Math.cos(r), dpr * Math.sin(r), -dpr * Math.sin(r), dpr * Math.cos(r), dpr * x, dpr * f.y);
        g.drawImage(s.c, -s.size / 2, -s.size / 2, s.size, s.size);
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else g.drawImage(s.c, x - s.size / 2, f.y - s.size / 2, s.size, s.size);
    }
    g.globalAlpha = 1;
  }

  /** Zeichenschleife wieder anstoßen, falls sie ruht */
  function wake() {
    if (running && !raf && !timer) tick(performance.now());
  }

  function tick(now) {
    raf = 0; timer = 0;
    if (!running) return;
    if (dirty && now - lastBuild > REBUILD_MS && !hidden) rebuild();
    const dt = Math.min(SF.maxDtS, (now - (last || now)) / 1000);
    last = now;
    const fading = flakes.some((f) => f.a >= SF.minAlpha);
    if (hidden) { /* Zoom läuft: nichts zeichnen */ } else if (anySnow || fading) { draw(dt); drawn = true; } else if (drawn) { g.clearRect(0, 0, cv.width, cv.height); drawn = false; }
    if ((anySnow || fading) && !hidden && !reduced()) {
      const wait = 1000 / FPS - (performance.now() - now);
      if (wait > SF.timerMinMs) timer = setTimeout(() => { raf = requestAnimationFrame(tick); }, wait);
      else raf = requestAnimationFrame(tick);
    } else if (dirty && !hidden) {
      // Maske noch neu zu bestimmen (zu kurz nach der letzten): gleich noch einmal
      timer = setTimeout(() => tick(performance.now()), Math.max(SF.minWaitMs, REBUILD_MS - (performance.now() - lastBuild)));
    }
    // sonst ruht die Schleife (spart Akku), bis update() oder die Karte sie weckt
  }

  return {
    /** Bild oder Ausschnitt hat sich geändert */
    update() {
      if (!running) return;
      dirty = true;
      if (hidden) return; // nach dem Zoomen richtet reset() alles neu aus
      if (performance.now() - lastBuild > REBUILD_MS) rebuild();
      wake();
    },
    start() { if (running) return; running = true; last = 0; dirty = true; reset(); wake(); },
    stop() {
      running = false;
      cancelAnimationFrame(raf); clearTimeout(timer); raf = timer = 0;
      g.clearRect(0, 0, cv.width, cv.height); drawn = false;
      for (const f of flakes) f.a = 0;
    },
  };
}
