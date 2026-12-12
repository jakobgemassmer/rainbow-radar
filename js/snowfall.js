// Schneeflocken über Schneegebieten (reine Anzeige, ohne Einfluss auf Daten oder Hochrechnung).
//
// Eine Leinwand in einer eigenen Kartenebene (Leaflet-Pane): Sie hängt fest an der Karte und wandert
// beim Verschieben exakt mit den Niederschlagsgebieten mit. Sie ist etwas größer als der sichtbare
// Ausschnitt (Rand PAD) und wird erst nach dem Verschieben neu ausgerichtet; die Flocken behalten
// dabei ihren Ort auf der Karte. Beim Zoomen werden sie kurz ausgeblendet.
// Die Flocken fallen langsam und werden nur dort sichtbar, wo im gerade gezeigten Bild Schnee liegt:
// Dafür wird in einem groben Raster (CELL Pixel) abgefragt, ob an der Stelle Schnee fällt; jede Flocke
// blendet weich ein und aus. Bei „Bewegung reduzieren“ stehen die Flocken still. Ohne Schnee läuft
// keine Animation und kein Zeitgeber: Die Maske wird nur neu bestimmt, wenn sich etwas ändert
// (anderes Bild, Kacheln nachgeladen, Karte verschoben – update() bzw. Kartenereignisse).

const CELL = 12;          // Raster für die Schnee-Maske (CSS-Pixel)
const DENSITY = 1 / 1500; // Flocken je CSS-Pixel² (über die ganze Karte verteilt; sichtbar nur im Schnee)
const REBUILD_MS = 400;   // Maske höchstens so oft neu (Kacheln laden nacheinander nach)
const FPS = 30;
const PAD = 0.25;         // Rand um den sichtbaren Ausschnitt (Anteil der Kartengröße je Seite)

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
  let W = 0, H = 0, dpr = 1, gw = 0, gh = 0, mask = new Float32Array(0), anySnow = false;
  let origin = null, hidden = false; // Ebenen-Pixel der linken oberen Ecke der Leinwand
  let flakes = [], running = false, raf = 0, timer = 0, last = 0, lastBuild = 0, drawn = false, dirty = true;
  const sprites = [1.4, 2.6, 4].map(sprite); // Punkt, kleiner Stern, Stern mit Seitenästen

  /** Vorgezeichnete Flocke: klein als Punkt, größer als sechsarmiger Stern (doppelte Auflösung) */
  function sprite(r) {
    const css = Math.ceil(r * 2 + 6), c = document.createElement('canvas');
    c.width = c.height = css * 2;
    const x = c.getContext('2d'), m = css / 2;
    x.scale(2, 2);
    // dunkler Schatten: auch auf hellem Grund und hellem Violett sichtbar
    x.shadowColor = 'rgba(60,30,120,0.55)';
    x.shadowBlur = 1.5;
    x.fillStyle = x.strokeStyle = '#fff';
    if (r < 2) {
      x.beginPath(); x.arc(m, m, r, 0, Math.PI * 2); x.fill();
    } else {
      x.lineWidth = r > 3 ? 1.3 : 1.1;
      x.lineCap = 'round';
      x.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3, cx = Math.cos(a), sy = Math.sin(a);
        x.moveTo(m, m); x.lineTo(m + cx * r, m + sy * r);
        if (r > 3) { // kleine Seitenäste
          const bx = m + cx * r * 0.55, by = m + sy * r * 0.55, b = r * 0.35;
          x.moveTo(bx, by); x.lineTo(bx + Math.cos(a + 0.8) * b, by + Math.sin(a + 0.8) * b);
          x.moveTo(bx, by); x.lineTo(bx + Math.cos(a - 0.8) * b, by + Math.sin(a - 0.8) * b);
        }
      }
      x.stroke();
    }
    return { c, size: css };
  }

  /** Leinwand auf den aktuellen Ausschnitt (mit Rand) ausrichten; Flocken bleiben an ihrem Kartenort */
  function reset() {
    const size = map.getSize(), px = Math.round(size.x * PAD), py = Math.round(size.y * PAD);
    const o = map.containerPointToLayerPoint([-px, -py]).round();
    const w = size.x + 2 * px, h = size.y + 2 * py, d = Math.min(2, window.devicePixelRatio || 1);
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
        if (f.x < 0 || f.y < -4 || f.x > W || f.y > H + 4) Object.assign(f, newFlake(Math.random() * H));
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

  function newFlake(y) {
    return {
      x: Math.random() * W, y, k: Math.random() < 0.45 ? 0 : Math.random() < 0.6 ? 1 : 2, rot: Math.random() * Math.PI,
      v: 14 + Math.random() * 16, ph: Math.random() * Math.PI * 2, sw: 4 + Math.random() * 8, a: 0,
    };
  }

  /** Schnee-Maske im Raster neu bestimmen (leicht geglättet) */
  function rebuild() {
    lastBuild = performance.now();
    dirty = false;
    if (!origin) return;
    gw = Math.ceil(W / CELL) + 1; gh = Math.ceil(H / CELL) + 1;
    const raw = new Uint8Array(gw * gh);
    anySnow = false;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const ll = map.layerPointToLatLng(L.point(origin.x + i * CELL + CELL / 2, origin.y + j * CELL + CELL / 2));
      if (snowAt(ll.lat, ll.lng)) { raw[j * gw + i] = 1; anySnow = true; }
    }
    mask = new Float32Array(gw * gh);
    if (!anySnow) return;
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const y = j + dj, x = i + di;
        if (x >= 0 && y >= 0 && x < gw && y < gh) { s += raw[y * gw + x]; n++; }
      }
      mask[j * gw + i] = s / n;
    }
  }

  const maskAt = (x, y) => {
    const i = Math.min(gw - 1, Math.max(0, (x / CELL) | 0)), j = Math.min(gh - 1, Math.max(0, (y / CELL) | 0));
    return mask[j * gw + i] || 0;
  };

  function draw(dt) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const move = reduced() ? 0 : 1, t = performance.now() / 1000;
    for (const f of flakes) {
      if (move) {
        f.y += f.v * dt;
        if (f.y > H + 4) Object.assign(f, newFlake(-4));
      }
      const target = maskAt(f.x, f.y);
      f.a += (target - f.a) * Math.min(1, dt * 4 + (move ? 0 : 1));
      if (f.a < 0.03) continue;
      const s = sprites[f.k], x = f.x + (move ? Math.sin(t * 0.8 + f.ph) * f.sw : 0);
      g.globalAlpha = Math.min(1, f.a) * 0.92;
      if (f.k) { // Sterne drehen sich langsam
        const r = f.rot + (move ? t * 0.4 * (f.ph > Math.PI ? 1 : -1) : 0);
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
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    const fading = flakes.some((f) => f.a >= 0.03);
    if (hidden) { /* Zoom läuft: nichts zeichnen */ } else if (anySnow || fading) { draw(dt); drawn = true; } else if (drawn) { g.clearRect(0, 0, cv.width, cv.height); drawn = false; }
    if ((anySnow || fading) && !hidden && !reduced()) {
      const wait = 1000 / FPS - (performance.now() - now);
      if (wait > 4) timer = setTimeout(() => { raf = requestAnimationFrame(tick); }, wait);
      else raf = requestAnimationFrame(tick);
    } else if (dirty && !hidden) {
      // Maske noch neu zu bestimmen (zu kurz nach der letzten): gleich noch einmal
      timer = setTimeout(() => tick(performance.now()), Math.max(16, REBUILD_MS - (performance.now() - lastBuild)));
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
    /** Für Tests: Anzahl gerade sichtbarer Flocken */
    visibleCount: () => flakes.filter((f) => f.a >= 0.03).length,
  };
}
