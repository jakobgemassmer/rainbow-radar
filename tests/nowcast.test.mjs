// Rechenkern der Radar-Hochrechnung: Bewegung schätzen und Bild verschieben (ohne Browser).
// Aufruf: node tests/nowcast.test.mjs
import { intensityGrid, estimateMotion, trajectory, forecastFrame, snowGrid, SNOW_MASK, prepareNowcast, nowcastFrame, renderNowcastFrame, interpolateFrame, renderInterFrame, pointSeries, shortWeight, tileSpan, pickPairs, CELL, pointNowcast } from '../js/nowcast.js';
import { workerClient } from '../js/worker-client.js';
import { lon2px, lat2px, px2lon, px2lat } from '../js/math.js';
import { modelImage, gridSnowShare, textureFactor, meanWind, windOffsets, modelLattice, pointEntry, assembleModel, cloudAt, cloudImage } from '../js/model-render.js';
import { enc, dec, isSnow, decodeRGBA, paintSmooth, dbzColor, rateToDbz, tileWait, tilePause, quarter, cpuRun, hurry, TILE } from '../js/radar-tiles.js';
import { TILE_RATE } from '../js/config/sources.js';
import { WET_DBZ, RAIN_RATE, SNOW_RATE } from '../js/config/thresholds.js';
import { ubToDbz, knownColor, paletteCheck } from '../js/rv-palette.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

const W = 512, H = 512;
/** Bild (kodierte dBZ) mit zwei Regengebieten (mäßige Fläche mit starkem Kern), verschoben um (ox, oy); boost = dBZ-Zuschlag */
function scene(ox, oy, boost = 0) {
  const d = new Uint8Array(W * H);
  const blob = (cx, cy, rx, ry) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const q = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2;
      if (q > 1) continue;
      // unregelmäßige Struktur, damit die Zuordnung eindeutig ist
      const tex = Math.sin((x - cx) * 0.21) * Math.cos((y - cy) * 0.17);
      d[y * W + x] = enc((q < 0.15 + 0.1 * tex ? 50 : 22 + 10 * (1 - q) + 3 * tex) + boost);
    }
  };
  blob(180 + ox, 220 + oy, 70, 40);
  blob(330 + ox, 330 + oy, 45, 60);
  return d;
}
const centroid = (d) => {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[y * W + x] > 0) { sx += x; sy += y; n++; }
  return [sx / n, sy / n, n];
};

// Bewegung um (+24, −12) Pixel zwischen zwei Bildern
const A0 = scene(0, 0), B0 = scene(24, -12);
const A = intensityGrid(A0, W, H), B = intensityGrid(B0, W, H);
check('Intensitätsraster', A.gw === W / CELL && A.g.some((v) => v > 2), `${A.gw}×${A.gh}`);
const f = estimateMotion(A.g, B.g, B.gw, B.gh, { maxShift: 20 });
const ex = 24 / CELL, ey = -12 / CELL;
check('Globale Bewegung erkannt', Math.abs(f.global.dx - ex) < 0.6 && Math.abs(f.global.dy - ey) < 0.6, `${f.global.dx.toFixed(2)}, ${f.global.dy.toFixed(2)} (soll ${ex}, ${ey})`);
const mid = f.u.length >> 1;
const meanU = f.u.reduce((a, b) => a + b, 0) / f.u.length, meanV = f.v.reduce((a, b) => a + b, 0) / f.v.length;
check('Bewegungsfeld stimmt im Mittel', Math.abs(meanU - ex) < 0.8 && Math.abs(meanV - ey) < 0.8, `${meanU.toFixed(2)}, ${meanV.toFixed(2)}; Mitte ${f.u[mid].toFixed(2)}, ${f.v[mid].toFixed(2)}`);

// Hochrechnung: ein Bildabstand weiter => weitere (+24, −12) Pixel
const tr12 = trajectory(f, B.gw, B.gh, 1 / 3), disp1 = tr12.to(1), disp2 = tr12.to(2);
const P1 = forecastFrame({ vals: B0, W, H, gw: B.gw, gh: B.gh, disp: disp1 }), P2 = forecastFrame({ vals: B0, W, H, gw: B.gw, gh: B.gh, disp: disp2 });
const [bx, by, bn] = centroid(B0), [x1, y1, n1] = centroid(P1), [x2, y2] = centroid(P2);
check('Hochrechnung +1 verschiebt korrekt', Math.abs(x1 - bx - 24) < 4 && Math.abs(y1 - by + 12) < 4, `Δ ${(x1 - bx).toFixed(1)}, ${(y1 - by).toFixed(1)}`);
check('Hochrechnung +2 verschiebt korrekt', Math.abs(x2 - bx - 48) < 6 && Math.abs(y2 - by + 24) < 6, `Δ ${(x2 - bx).toFixed(1)}, ${(y2 - by).toFixed(1)}`);
check('Form bleibt erhalten (Fläche)', Math.abs(n1 - bn) / bn < 0.08, `${bn} → ${n1}`);

// Reine Verschiebung: Stärke bleibt, nichts wird aufgebläht
{
  const mx = (v) => v.reduce((a, b) => Math.max(a, b & 127), 0);
  check('Hochrechnung übertreibt nicht (Stärke wie im neuesten Bild)', mx(P2) <= mx(B0), `${dec(mx(B0)).toFixed(0)} → ${dec(mx(P2)).toFixed(0)} dBZ`);
}

// Bewegung aus mehreren Bildpaaren (10, 20, 30 min), Einheit Zellen je 10 min
{
  const kmPx = 0.7; // ≈ Zoom 7 in Mitteleuropa
  const cur = scene(24, -12), olds = [{ vals: scene(16, -8), ago: 10 }, { vals: scene(8, -4), ago: 20 }, { vals: scene(0, 0), ago: 30 }];
  const p = prepareNowcast({ cur, olds, W, H, kmPx });
  check('Mehrere Bildpaare: Bewegung je 10 min', Math.abs(p.field.global.dx - 2) < 0.3 && Math.abs(p.field.global.dy + 1) < 0.3, `${p.field.global.dx.toFixed(2)}, ${p.field.global.dy.toFixed(2)} (soll 2, −1)`);
  check('Langfristige Bewegung aus dem 30-min-Paar, je 10 min', Math.abs(p.fieldLong.global.dx - 2) < 0.3 && Math.abs(p.fieldLong.global.dy + 1) < 0.3, `${p.fieldLong.global.dx.toFixed(2)}, ${p.fieldLong.global.dy.toFixed(2)}`);
  check('Übergang kurz -> lang zwischen +10 und +30 min', shortWeight(5) === 1 && shortWeight(10) === 1 && shortWeight(20) === 0.5 && shortWeight(30) === 0 && shortWeight(90) === 0);
  check('Nur 10-min-Paar: keine langfristige Schätzung', prepareNowcast({ cur, olds: olds.slice(0, 1), W, H, kmPx }).trajLong === null);
  const [cx, cy] = centroid(cur);
  const F30 = nowcastFrame(p, 30), [fx, fy] = centroid(F30);
  check('Hochrechnung +30 min verschiebt korrekt', Math.abs(fx - cx - 24) < 4 && Math.abs(fy - cy + 12) < 4, `Δ ${(fx - cx).toFixed(1)}, ${(fy - cy).toFixed(1)}`);
  // Bilder auf Abruf: Reihenfolge der Abfrage ändert nichts
  nowcastFrame(p, 60);
  const again = nowcastFrame(p, 30);
  check('Bild auf Abruf unabhängig von der Reihenfolge', again.every((v, i) => v === F30[i]));
  const r = renderNowcastFrame(p, 30);
  // Zwischenbild 5 min nach der Messung von vor 10 min (scene(16, -8)) und vor der neuesten (scene(24, -12))
  const a = scene(16, -8), b = scene(24, -12), [ax, ay, an] = centroid(a), [bx2, by2] = centroid(b);
  const im = interpolateFrame(p, a, b), [mx2, my2, mn] = centroid(im);
  check('Zwischenbild: liegt in der Mitte zwischen beiden Messungen', Math.abs(mx2 - (ax + bx2) / 2) < 2 && Math.abs(my2 - (ay + by2) / 2) < 2, `${mx2.toFixed(1)}, ${my2.toFixed(1)} (soll ${((ax + bx2) / 2).toFixed(1)}, ${((ay + by2) / 2).toFixed(1)})`);
  check('Zwischenbild: Fläche wie gemessen, Stärke nicht über den Messungen', Math.abs(mn - an) / an < 0.1 && im.reduce((m, v) => Math.max(m, v & 127), 0) <= Math.max(a.reduce((m, v) => Math.max(m, v & 127), 0), b.reduce((m, v) => Math.max(m, v & 127), 0)), `${an} → ${mn}`);
  const ri = renderInterFrame(p, a, b);
  check('Zwischenbild: eingefärbt mit Schnee-Maske', ri.rgba.length === W * H * 4 && ri.mask.w === W / SNOW_MASK);
  check('Eingefärbtes Bild und Schnee-Maske', r.rgba.length === W * H * 4 && r.mask.w === W / SNOW_MASK && !r.mask.data.some(Boolean));
  // Verlauf an einem Punkt („Regen in X Minuten“): östlich vor dem ersten Gebiet jetzt trocken, in 30 min nass
  const [s0] = pointSeries(p, 204, 208, [0], 3), [t0, t30] = pointSeries(p, 290, 196, [0, 30], 3);
  check('Punktverlauf: Regen zieht heran', s0.cover > 0.9 && s0.rate > 0 && s0.peak >= s0.rate - 1e-9 && t0.cover === 0 && t30.cover > 0.9,
    JSON.stringify([s0, t0, t30].map((x) => +x.cover.toFixed(2))));
  check('Punktverlauf: weit weg trocken', pointSeries(p, 2, 2, [0, 60], 3).every((x) => x.cover === 0 && !x.snow));
  const still = prepareNowcast({ cur, olds: [], W, H, kmPx });
  check('Ohne Vergleichsbild: keine Bewegung', nowcastFrame(still, 60).every((v, i) => v === cur[i]));
  const tr = trajectory(f, B.gw, B.gh, 1 / 3), a1 = tr.to(2).dx[mid], t2 = trajectory(f, B.gw, B.gh, 1 / 3); t2.to(1); const b1 = t2.to(2).dx[mid];
  check('Trajektorie schrittweise = auf einmal', Math.abs(a1 - b1) < 1e-5);
}

// Ausschnitt und Bildauswahl für die Hochrechnung
{
  const [a0, a1] = tileSpan(100, 900, 10), [b0, b1] = tileSpan(0, 256 * 20, 6), [c0, c1] = tileSpan(-300, 256 * 3, 6, 4);
  check('Kachelbereich: passt', a0 === 0 && a1 === 4, `${a0}–${a1}`);
  check('Kachelbereich: zu groß -> mittig gekürzt', b1 - b0 === 6 && b0 === 7, `${b0}–${b1}`);
  check('Kachelbereich: am Kartenrand begrenzt', c0 === 0 && c1 === 4, `${c0}–${c1}`);
  const past = Array.from({ length: 13 }, (_, k) => ({ time: 6000 + k * 600, path: '/p' + k }));
  const pp = pickPairs(past);
  check('Vergleichsbilder: 10, 20, 30 min', pp.map((x) => x.ago).join() === '30,20,10', pp.map((x) => x.ago).join());
  check('Vergleichsbilder: Lücke in der Liste', pickPairs([{ time: 0 }, { time: 3000 }]).length === 0 && pickPairs([{ time: 0 }, { time: 1800 }])[0].ago === 30);
}

// Modus „Morgen“: Modellbild im Radar-Look
{
  const nx = 8, ny = 8, rate = Array(64).fill(0);
  for (let j = 2; j < 6; j++) for (let i = 2; i < 6; i++) rate[j * nx + i] = 4;
  const img = (c) => modelImage({ rate, conv: Array(64).fill(c), nx, ny, W: 400, H: 400 });
  const wet = (x) => x.reduce((a, b) => a + (b ? 1 : 0), 0);
  const strat = img(0), conv = img(1);
  check('Modellbild: Regengebiet sichtbar, Rand trocken', wet(strat) > 15000 && !strat[0] && !strat[399], String(wet(strat)));
  check('Modellbild: Schauer zellig, Landregen flächig', wet(conv) < 0.75 * wet(strat), `${wet(conv)} vs ${wet(strat)}`);
  const vals = [...conv].filter(Boolean).map(dec);
  check('Modellbild: Schauerzellen mit kräftigem Kern', Math.max(...vals) > 38, Math.max(...vals).toFixed(0) + ' dBZ');
  const [u, v] = meanWind([36, 36], [270, 270]);
  check('Höhenwind aus West = Zug nach Ost', u > 35 && Math.abs(v) < 1e-6);
  const off = windOffsets([[36, 0], [36, 0]], 0, 1);
  check('Muster zieht mit dem Wind (36 km ≈ 29 px bei Zoom 7)', Math.abs(off[1].ox - 29.4) < 1 && off[1].oy === 0, off[1].ox.toFixed(0) + ' px');
  const moved = modelImage({ rate, conv: Array(64).fill(1), nx, ny, W: 400, H: 400, ox: 40 });
  let same = 0; for (let i = 0; i < conv.length; i++) if (conv[i] === moved[i]) same++;
  check('Verschobenes Muster unterscheidet sich', same < conv.length * 0.97);
  check('Texturfaktor im Mittel ≈ mengentreu', (() => { let a = 0, b = 0; for (let n = 0; n <= 1; n += 0.01) { const w = Math.exp(-((n - 0.5) ** 2) / 0.02); a += w * textureFactor(n, 0); b += w; } return Math.abs(a / b - 1) < 0.15; })());
}

// Festes Punktgitter: beim Verschieben werden vorhandene Punkte weiterverwendet
{
  const a = modelLattice({ s: 49, n: 52.5, w: 7.5, e: 11.5 }, 240);
  const b = modelLattice({ s: 49.2, n: 52.7, w: 7.8, e: 11.8 }, 240);   // etwas verschoben
  const c = modelLattice({ s: 49.05, n: 52.45, w: 7.55, e: 11.45 }, 240); // leicht anders gezoomt
  const ka = new Set(a.points.map((p) => p.key));
  const reuse = (x) => x.points.filter((p) => ka.has(p.key)).length / x.points.length;
  check('Gitter: Punktzahl im Rahmen', a.points.length <= 276 && a.points.length >= 100, String(a.points.length));
  check('Gitter: deckt den Ausschnitt ab', a.bounds.s <= 49 && a.bounds.n >= 52.5 && a.bounds.w <= 7.5 && a.bounds.e >= 11.5);
  check('Gitter: nach Verschieben großteils vorhanden', reuse(b) > 0.7, `${Math.round(reuse(b) * 100)} % wiederverwendet`);
  check('Gitter: nach leichtem Zoomen alles vorhanden', reuse(c) === 1, `${Math.round(reuse(c) * 100)} %`);
  const w = modelLattice({ s: -30, n: -26, w: 178, e: 182 }, 120);
  check('Gitter: Datumsgrenze', w.points.every((p) => p.lon >= -180 && p.lon < 180));
  // Zusammensetzen mit unterschiedlich alten Einträgen (Zeitachsen um eine Stunde versetzt)
  const loc = (h0, v) => ({ minutely_15: { time: [h0, h0 + 900], precipitation: [v / 4, v / 4] }, hourly: { time: [h0, h0 + 3600, h0 + 7200], precipitation: [v, v + 1, v + 2], showers: [0, 0, 0], wind_speed_700hPa: [10, 10, 10], wind_direction_700hPa: [270, 270, 270] } });
  const lat = { nx: 2, ny: 1, bounds: { s: 0, n: 1, w: 0, e: 1 } };
  const m = assembleModel(lat, [pointEntry(loc(3600, 1), 1000), pointEntry(loc(0, 5), 500)]);
  check('Zusammensetzen nach Zeitstempel', m.hourly.t[0] === 3600 && m.hourly.v[0][0] === 1 && m.hourly.v[0][1] === 6 && m.hourly.v[2][1] === 0 && m.at === 500,
    JSON.stringify(m.hourly.v));
}

// Farben: Universal Blue -> dBZ -> eigene Skala
// Werte laut offizieller Tabelle (rainviewer.com/api/color-schemes.html)
check('Universal Blue dekodiert', ubToDbz(136, 221, 238, 255) === 15 && ubToDbz(255, 170, 0, 255) === 40 && ubToDbz(193, 0, 0, 255) === 50 && ubToDbz(206, 192, 135, 150) === 10 && ubToDbz(170, 158, 121, 120) === 7);
check('Leichter Regen gut sichtbar (blau, deckend genug)', (() => { const c = dbzColor(13); return c[2] > c[0] && c[3] >= 0.6; })());
// Kartenfarben passen zur Regenzeile: unter WET_DBZ nur durchsichtig (Niesel/Griesel), Stufen genau an den Grenzen der Wörter
// („Leichter Regen“ / „Regen“ / „Starker Regen“, ebenso Schnee), innerhalb eines Wortes keine Stufe
{
  const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const veil = [false, true].every((sn) => dbzColor(WET_DBZ - 0.2, sn)[3] < 0.7 && dbzColor(WET_DBZ, sn)[3] >= 0.9);
  const steps = [[RAIN_RATE, false], [SNOW_RATE, true]].flatMap(([R, sn]) => [R.moderate, R.heavy].map((r) => {
    const z = rateToDbz(r), lo = dbzColor(z - 0.15, sn), hi = dbzColor(z + 0.15, sn);
    return { z: +z.toFixed(2), sn, jump: dist(lo, hi), inside: dist(dbzColor(z + 0.15, sn), dbzColor(z + 0.6, sn)) };
  }));
  check('Kartenfarben: durchsichtig unter WET_DBZ, deckend ab WET_DBZ', veil);
  // farbig genug, um nicht im Grau der Wolkenebene unterzugehen (Blau deutlich über Grün)
  check('Kartenfarben: Niesel und Griesel heben sich vom Wolkengrau ab', [false, true].every((sn) => [4, WET_DBZ - 0.2].every((z) => { const c = dbzColor(z, sn); return c[3] >= 0.4 && c[2] - c[1] >= 60; })));
  check('Kartenfarben: Stufe genau an den Grenzen der Wörter der Regenzeile', steps.every((x) => x.jump > 40 && x.inside < 15), JSON.stringify(steps));
}
check('RGBA -> dBZ -> RGBA', decodeRGBA(new Uint8Array([0, 145, 202, 255, 0, 0, 0, 0]))[0] === enc(22));
// Wartungs-Check: geänderte Palette fällt auf
check('Palette: bekannte Farben', knownColor(0, 145, 202, 255) && knownColor(206, 192, 135, 150) && knownColor(127, 191, 255, 255) && knownColor(0, 0, 0, 0));
check('Palette: fremde Farben erkannt', !knownColor(0, 200, 0, 255) && !knownColor(120, 60, 200, 255) && !knownColor(80, 200, 80, 120));
{
  const img = new Uint8Array([0, 145, 202, 255, 0, 200, 0, 255, 0, 0, 0, 0, 255, 170, 0, 255]);
  const pc = paletteCheck(img);
  check('Palette: Anteil unbekannter Farben', pc.colored === 3 && pc.unknown === 1, JSON.stringify(pc));
}

// Schnee: eigene RainViewer-Paletten (cyan, rosa) -> dBZ + Schnee-Merker -> Violett-Skala
{
  const px = (...c) => decodeRGBA(new Uint8Array(c))[0];
  const cyan25 = px(127, 191, 255, 255), pink25 = px(255, 145, 178, 255), lilac20 = px(190, 150, 250, 255), light = px(193, 255, 255, 216), rain25 = px(0, 163, 224, 255);
  check('Schnee erkannt (cyan, rosa, flieder, halbtransparent)', isSnow(cyan25) && isSnow(pink25) && isSnow(lilac20) && Math.abs(dec(lilac20) - 20) < 0.7 && isSnow(light) && !isSnow(rain25));
  check('Schnee in dBZ zurückgerechnet', Math.abs(dec(cyan25) - 20) < 0.7 && Math.abs(dec(pink25) - 20) < 0.7 && Math.abs(dec(light) - 7) < 0.7,
    `${dec(cyan25)} / ${dec(pink25)} / ${dec(light)}`);
  check('Regenfarben nie als Schnee', [[136, 221, 238], [0, 71, 104], [255, 238, 0], [193, 0, 0], [255, 170, 255], [255, 79, 255], [255, 255, 255]]
    .every((c) => !isSnow(px(...c, 255))) && !isSnow(px(170, 158, 121, 150)));
  const cs = dbzColor(20, true), cr = dbzColor(20);
  check('Schnee violett, Regen blau', cs[0] > cs[1] && cs[2] > cs[1] && cr[1] > cr[0]);
  const v = new Uint8Array(4 * 4).fill(cyan25);
  const F = forecastFrame({ vals: v, W: 4, H: 4, gw: 1, gh: 1, C: 4, disp: { dx: new Float32Array(1), dy: new Float32Array(1) } });
  check('Hochrechnung behält Schnee', F.every((x) => x === cyan25));
  // Schnee hängt am Ort: verschobenes Gebiet nimmt die Einordnung des Zielortes an
  {
    const W = 128, H = 32, C = 4, gw = W / C, gh = H / C, v = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) v[y * W + x] = enc(25, x < 64);
    const disp = { dx: new Float32Array(gw * gh).fill(8), dy: new Float32Array(gw * gh) }; // 32 px nach Osten
    const F2 = forecastFrame({ vals: v, W, H, gw, gh, C, disp, snow: snowGrid(v, W, H) });
    const F3 = forecastFrame({ vals: v, W, H, gw, gh, C, disp });
    check('Hochrechnung: Schnee ortsfest', !isSnow(F2[16 * W + 80]) && isSnow(F2[16 * W + 40]) && isSnow(F3[16 * W + 80]));
  }
}

// Geglättete Darstellung: weiche Ränder, kurzer Übergang Regen/Schnee, Ränder aus Nachbarkacheln
{
  const W = 60, H = 20, v = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 10; x < 50; x++) v[y * W + x] = enc(25, x >= 30);
  const img = paintSmooth(v, W, H);
  const A = (x) => img[(10 * W + x) * 4 + 3], R = (x) => img[(10 * W + x) * 4];
  check('Glättung: Rand weich statt hart', A(8) > 0 && A(8) < A(12) && A(12) <= 255 && A(4) === 0, `${A(4)} ${A(8)} ${A(10)} ${A(12)}`);
  check('Glättung: Regen geht in Schnee über', R(20) < R(29) && R(29) < R(31) && R(31) < R(40), `${R(20)} ${R(29)} ${R(31)} ${R(40)}`);
  check('Glättung: Regen und Schnee sichtbar getrennt (schon 5 px neben der Grenze reine Farben)', R(24) === R(20) && R(35) === R(40), `${R(20)} ${R(24)} ${R(35)} ${R(40)}`);
  const crop = paintSmooth(v, W, H, { x: 10, y: 5, w: 20, h: 10 });
  check('Glättung: Ausschnitt', crop.length === 20 * 10 * 4 && crop[3] === img[(5 * W + 10) * 4 + 3]);
}

// Ruhendes Wetter => keine Bewegung
const S = estimateMotion(A.g, A.g, A.gw, A.gh, { maxShift: 20 });
check('Keine Bewegung bei gleichen Bildern', Math.abs(S.global.dx) < 0.3 && Math.abs(S.global.dy) < 0.3);

// Trocken => keine Ausnahme, kein Regen
const E = new Uint8Array(W * H), Eg = intensityGrid(E, W, H);
const Ef = estimateMotion(Eg.g, Eg.g, Eg.gw, Eg.gh);
const Ed = [trajectory(Ef, Eg.gw, Eg.gh, 1 / 3).to(1)];
check('Trockenes Bild: leer, ohne Fehler', !forecastFrame({ vals: E, W, H, gw: Eg.gw, gh: Eg.gh, disp: Ed[0] }).some((v) => v));

// Mercator hin und zurück
const z = 7, lat = 51.3, lon = 9.7;
check('Mercator-Umrechnung', Math.abs(px2lat(lat2px(lat, z), z) - lat) < 1e-6 && Math.abs(px2lon(lon2px(lon, z), z) - lon) < 1e-6);

// Laufzeit in realistischer Größe (5×6 Kacheln): nur Messwert, hängt von der Maschine ab
{
  const W2 = 1280, H2 = 1536;
  const big = (ox) => { const d = new Uint8Array(W2 * H2); for (let y = 300; y < 1100; y++) for (let x = 200 + ox; x < 900 + ox; x++) d[y * W2 + x] = enc(20 + ((x * 7 + y * 13) % 25)); return d; };
  const t0 = performance.now();
  const p = prepareNowcast({ cur: big(21), olds: [{ vals: big(14), ago: 10 }, { vals: big(7), ago: 20 }, { vals: big(0), ago: 30 }], W: W2, H: H2, kmPx: 0.7 });
  const t1 = performance.now();
  for (let l = 5; l <= 90; l += 5) nowcastFrame(p, l);
  const t2 = performance.now();
  console.log(`ℹ Laufzeit: Bewegung ${Math.round(t1 - t0)} ms, je Bild ${Math.round((t2 - t1) / 18)} ms`);
}

// ---------- Wolken ----------
{
  const h = { t: [0, 3600], cloud: [[0, 100], [100, 0]], off: [{ ox: 0, oy: 0 }, { ox: 10, oy: 0 }] };
  const mid = cloudAt(h, 1800);
  check('Wolken: zeitlich interpoliert (0…1)', mid.cover[0] === 0.5 && mid.cover[1] === 0.5 && mid.off.ox === 5, JSON.stringify(mid));
  check('Wolken: außerhalb der Zeitachse nichts', cloudAt(h, 9000) === null && cloudAt({ t: [0], off: [] }, 0) === null);
  const nx = 4, ny = 4, W = 40, H = 40;
  const alpha = (cover, dark = false) => { const px = cloudImage({ cover, nx, ny, W, H, dark }); let a = 0; for (let k = 3; k < px.length; k += 4) a += px[k]; return a / (W * H); };
  const clear = alpha(Array(16).fill(0)), half = alpha(Array(16).fill(0.5)), full = alpha(Array(16).fill(1));
  check('Wolken: klar = durchsichtig, bedeckt = dichter', clear === 0 && half > 20 && full > half && full < 255, `${clear} ${half.toFixed(0)} ${full.toFixed(0)}`);
  check('Wolken: dunkler Modus zurückhaltender', alpha(Array(16).fill(1), true) < full);
  const loc = { minutely_15: { time: [0], precipitation: [0] }, hourly: { time: [0, 3600], precipitation: [0, 0], showers: [0, 0], wind_speed_700hPa: [0, 0], wind_direction_700hPa: [0, 0], cloud_cover: [20, 80] } };
  const m = assembleModel({ nx: 1, ny: 1, bounds: { s: 0, n: 1, w: 0, e: 1 } }, [pointEntry(loc, 1)]);
  check('Wolken: Bedeckung im Modellraster', JSON.stringify(m.hourly.cloud) === '[[20],[80]]', JSON.stringify(m.hourly.cloud));
}

// Modell: Schnee aus dem Schneefall-Anteil
{
  const sh = gridSnowShare([2, 0, 2, 0, 0, 0], [1.4, 0, 0, 0, 0, 0], 3, 2); // 1,4 cm Schnee aus 2 mm = Schnee
  check('Modell: Schneeanteil, Lücken von Nachbarn', sh[0] === 1 && sh[2] === 0 && Math.abs(sh[1] - 0.5) < 1e-6 && sh[3] === 1, sh.join(' '));
  const rate = [3, 3, 3, 3], W = 40, H = 40;
  const img = (snow) => modelImage({ rate, conv: [0, 0, 0, 0], snow, nx: 2, ny: 2, W, H });
  const a = img([1, 1, 1, 1]), b = img([0, 0, 0, 0]), c = img([0, 1, 0, 1]);
  const share = (v) => v.filter((x) => x && isSnow(x)).length / Math.max(1, v.filter((x) => x).length);
  check('Modell: Schnee kodiert', share(a) === 1 && share(b) === 0 && share(c) > 0.3 && share(c) < 0.7, `${share(a)} ${share(b)} ${share(c).toFixed(2)}`);
  const loc = { minutely_15: { time: [0], precipitation: [0] }, hourly: { time: [0], precipitation: [2], snowfall: [1.4], showers: [0], wind_speed_700hPa: [0], wind_direction_700hPa: [0], cloud_cover: [0] } };
  const m = assembleModel({ nx: 1, ny: 1, bounds: { s: 0, n: 1, w: 0, e: 1 } }, [pointEntry(loc, 1)]);
  check('Modell: Schneeanteil im Raster', m.hourly.snow?.[0]?.[0] === 1, JSON.stringify(m.hourly.snow));
}

// ---------- Hintergrund-Worker: Zeitlimit nur für die laufende Anfrage, Neustart nach Ausfall ----------
{
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Worker-Attrappe: beantwortet Anfragen nacheinander nach je `ms`; hang = antwortet nie */
  function fake({ ms = 30, hang = false } = {}) {
    const q = [];
    let busy = false, dead = false;
    const w = {
      onmessage: null, onerror: null, onmessageerror: null,
      postMessage(m) { q.push(m); next(); },
      terminate() { dead = true; },
    };
    function next() {
      if (busy || hang || !q.length) return;
      busy = true;
      setTimeout(() => { busy = false; if (dead) return; w.onmessage({ data: { req: q.shift().req, ok: true } }); next(); }, ms);
    }
    return w;
  }
  const settle = (p) => p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, worker: !!e.worker }));

  // drei Anfragen hintereinander: zusammen länger als das Zeitlimit, jede einzelne schneller
  let c = workerClient(() => fake({ ms: 30 }), 2);
  let r = await Promise.all([1, 2, 3].map(() => settle(c.ask({ type: 'x' }, [], 50))));
  check('Worker: wartende Anfragen laufen nicht ins Zeitlimit', r.every((x) => x.ok), JSON.stringify(r));

  // hängt einmal: Anfrage scheitert, danach startet ein neuer Worker
  let spawned = 0;
  c = workerClient(() => fake({ hang: ++spawned === 1 }), 2);
  const first = await settle(c.ask({ type: 'x' }, [], 40));
  const second = await settle(c.ask({ type: 'x' }, [], 40));
  check('Worker: nach einem Ausfall startet er neu', !first.ok && first.worker && second.ok && spawned === 2, JSON.stringify({ first, second, spawned }));

  // hängt immer: nach zwei Ausfällen kein Worker mehr (dann rechnet der Hauptthread)
  spawned = 0;
  c = workerClient(() => (spawned++, fake({ hang: true })), 2);
  await settle(c.ask({ type: 'x' }, [], 20));
  await settle(c.ask({ type: 'x' }, [], 20));
  check('Worker: nach zwei Ausfällen bleibt der Hauptthread', c.ask({ type: 'x' }, [], 20) === null && spawned === 2, `gestartet: ${spawned}`);

  // Seite verborgen (Ruhezustand): Zeitlimit steht still und beginnt beim Zurückkehren neu
  c = workerClient(() => fake({ ms: 90 }), 2);
  c.pause();
  const p = settle(c.ask({ type: 'x' }, [], 60));
  await sleep(50);
  c.resume();
  r = await p;
  check('Worker: Zeitlimit beginnt nach dem Ruhezustand neu', r.ok, JSON.stringify(r));
}

{
  // fehlt eine Kachel des neuesten Bildes, sagt „Regen in X Minuten“ nichts (statt scheinbar trocken)
  const past = [{ time: 1000, path: '/a' }, { time: 1600, path: '/b' }];
  let n = 0;
  const loadTile = async () => (n++ === 0 ? null : new Uint8Array(256 * 256));
  const r = await pointNowcast({ loadTile, past, lat: 52.5, lon: 13.4, leads: [0, 5] }).then(() => 'ok', (e) => e.message);
  check('Hochrechnung am Ort: fehlende Kachel -> keine Aussage', r === 'Radarkacheln unvollständig', r);
}

// Abrufgrenze je Kachel-Server (RainViewer: 100 je IP und Minute)
{
  const t0 = 1e12, h = 'rate.test';
  let free = 0;
  for (let i = 0; i < TILE_RATE.perMin + 5; i++) if (tileWait(h, t0 + i) === 0) free++;
  const blocked = tileWait(h, t0 + 1000);
  const later = tileWait(h, t0 + 60000 + 1);
  tilePause('pause.test', t0);
  check('Kacheln: höchstens TILE_RATE.perMin Abrufe je Minute, danach wieder frei, Pause nach 429',
    free === TILE_RATE.perMin && blocked > 0 && later === 0 && tileWait('pause.test', t0 + 1000) > 0 && tileWait('pause.test', t0 + TILE_RATE.pauseS * 1000) === 0,
    `${free} frei`);
  // Hintergrund nur bis perMin − reserve, die Karte darüber hinaus
  const hb = 'reserve.test';
  let bg = 0, fg = 0;
  for (let i = 0; i < TILE_RATE.perMin; i++) if (tileWait(hb, t0 + i, false) === 0) bg++;
  for (let i = 0; i < TILE_RATE.perMin; i++) if (tileWait(hb, t0 + 100 + i, true) === 0) fg++;
  check('Kacheln: Vorladen lässt TILE_RATE.reserve Abrufe je Minute für die sichtbare Karte frei',
    bg === TILE_RATE.perMin - TILE_RATE.reserve && fg === TILE_RATE.reserve && tileWait(hb, t0 + 200, false) > 0, `${bg} / ${fg}`);
  // „grob zuerst“ (Film im Voraus) darf in die Reserve, lässt aber die Abrufe für „Regen in X Minuten“ frei
  const hc = 'coarse.test';
  let coarse = 0, answer = 0;
  for (let i = 0; i < TILE_RATE.perMin; i++) if (tileWait(hc, t0 + i, false, TILE_RATE.answer) === 0) coarse++;
  for (let i = 0; i < TILE_RATE.perMin; i++) if (tileWait(hc, t0 + 100 + i, true) === 0) answer++;
  check('Abrufgrenze: Der Film im Voraus lässt Platz für die Regenantwort', coarse === TILE_RATE.perMin - TILE_RATE.answer && answer === TILE_RATE.answer, `${coarse} / ${answer}`);
}

// ---------- Große RainViewer-Kachel (2×TILE, eine Zoomstufe tiefer) in vier Kacheln teilen ----------
{
  const S = 2 * TILE, big = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) big[y * S + x] = (x >= TILE) + 2 * (y >= TILE) + 4 * ((x + y) % 7);
  const ok = [0, 1, 2, 3].every((q) => {
    const t = quarter(big, q), x0 = (q & 1) * TILE, y0 = (q >> 1) * TILE;
    return t.length === TILE * TILE && t[0] === big[y0 * S + x0] && t[TILE * TILE - 1] === big[(y0 + TILE - 1) * S + x0 + TILE - 1]
      && t.every((v) => (v & 3) === q) && t[5 * TILE + 9] === big[(y0 + 5) * S + x0 + 9];
  });
  check('Große Kachel: vier Viertel in der Reihenfolge links oben, rechts oben, links unten, rechts unten', ok);
}

// ---------- Rechenzeit: Sichtbares zuerst ----------
{
  const order = [];
  const jobs = [cpuRun(() => order.push('a')), cpuRun(() => order.push('b'), { key: 'b' }), cpuRun(() => order.push('c')),
    cpuRun(() => order.push('d'), { urgent: true })];
  hurry('b'); // die Karte zeigt b jetzt
  hurry('e'); // e kommt erst noch: sobald es kommt, eilig
  jobs.push(cpuRun(() => order.push('f')), cpuRun(() => order.push('e'), { key: 'e' }));
  const failing = cpuRun(() => { throw new Error('x'); }).then(() => 'ok', () => 'abgelehnt');
  await Promise.all(jobs);
  check('Warteschlange: eilige und vorgezogene Aufgaben vor dem Hintergrund, Fehler lehnen nur die eigene ab',
    order.join('') === 'adbecf' && await failing === 'abgelehnt', order.join(''));
}

// Herauszoomen: RainViewer-Kachel aus den vier schon geladenen Kindern, ohne Abruf
{
  const { RADAR, rvTileUrl } = await import('../js/radar-source.js');
  const { cachedVals } = await import('../js/radar-tiles.js');
  const l = { host: 'https://kids.rainviewer.com', past: [] }, path = '/v2/radar/kids', z = 5, x = 10, y = 7;
  await Promise.all([0, 1, 2, 3].map((q) => cachedVals(rvTileUrl(l.host, path, z + 1, 2 * x + (q & 1), 2 * y + (q >> 1)), () => new Uint8Array(TILE * TILE).fill(10 + q))));
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched++; throw new Error('kein Netz im Test'); };
  const v = await RADAR.load(l, path, z, x, y);
  globalThis.fetch = realFetch;
  const H = TILE / 2;
  check('RainViewer: Kachel aus vier geladenen Kindern zusammengesetzt (kein Abruf)', fetched === 0 && !!v
    && v[0] === 10 && v[H] === 11 && v[H * TILE] === 12 && v[H * TILE + H] === 13, `${fetched} Abrufe`);
}

// „Grob zuerst“: Viertel der Kachel eine Stufe tiefer, vergrößert und etwas schwächer; trocken -> kein Abruf
{
  const { RADAR, rvTileUrl } = await import('../js/radar-source.js');
  const { cachedVals, coarseQuarter } = await import('../js/radar-tiles.js');
  const { RADAR_COARSE } = await import('../js/config/tuning.js');
  const H = TILE / 2, parent = new Uint8Array(TILE * TILE);
  // rechts oben (Viertel 1): Regen 30 dBZ, ein Pixel Schnee 20 dBZ, ein Pixel knapp über der Grenze; links unten trocken
  for (let j = 0; j < H; j++) for (let i = H; i < TILE; i++) parent[j * TILE + i] = enc(30);
  parent[5 * TILE + H + 7] = enc(20, true);
  parent[6 * TILE + H + 9] = enc(4);
  parent[0] = enc(40);
  const c = coarseQuarter(parent, 1), at = (j, i) => c[j * TILE + i];
  check('Grob: Viertel auf doppelte Größe, um RADAR_COARSE.dbzShift schwächer, Schnee bleibt, Schwaches fällt weg',
    at(0, 0) === enc(30 - RADAR_COARSE.dbzShift) && at(TILE - 1, TILE - 1) === enc(30 - RADAR_COARSE.dbzShift)
    && at(10, 14) === enc(20 - RADAR_COARSE.dbzShift, true) && at(11, 15) === at(10, 14) && at(12, 18) === 0,
    `${dec(at(0, 0))} dBZ`);
  const l = { host: 'https://coarse.rainviewer.com', past: [] }, path = '/v2/radar/grob', z = 6;
  await cachedVals(rvTileUrl(l.host, path, z - 1, 10, 7), () => parent);
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched++; throw new Error('kein Netz im Test'); };
  // (20, 14) liegt links oben in (10, 7): Regen nur im Pixel 0 -> nicht trocken; (20, 15) links unten: trocken
  const dry = await RADAR.load(l, path, z, 20, 15);
  globalThis.fetch = realFetch;
  check('Grob: Kachel ohne Abruf, wenn ihr Viertel eine Stufe tiefer ganz trocken ist', fetched === 0 && !!dry && dry.every((v) => v === 0)
    && RADAR.fetches(l, path, z, 20, 15) === null && RADAR.fetches(l, path, z, 20, 14) !== null, `${fetched} Abrufe`);
  const g = RADAR.coarse(l, path, z, 21, 14);
  check('Grob: Quelle liefert die grobe Fassung, solange die Kachel eine Stufe tiefer geladen ist',
    g?.[0] === enc(30 - RADAR_COARSE.dbzShift) && RADAR.coarse(l, path, z, 40, 40) === null);
}

// Eigener Kachel-Speicher (TILE_STORE): ein Treffer kostet weder Abruf noch Abrufgrenze; alte Bilder werden gelöscht
{
  const { loadDbzTile, pruneTileStore } = await import('../js/radar-tiles.js');
  const shelf = new Map(), puts = [];
  globalThis.caches = { open: async () => ({
    match: async (u) => shelf.get(u)?.clone() || undefined,
    put: async (u, r) => { puts.push(u); shelf.set(u, r); },
    keys: async () => [...shelf.keys()].map((url) => ({ url })),
    delete: async (r) => shelf.delete(r.url),
  }) };
  // Bild lesen ohne Browser: jede Kachel gilt als gleichmäßig 7
  globalThis.createImageBitmap = async () => ({});
  globalThis.OffscreenCanvas = class { constructor(w) { this.width = w; } getContext() { return { clearRect() {}, drawImage() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  const seven = () => new Uint8Array(TILE * TILE).fill(7);
  const host = 'https://store.rainviewer.test', url = (p, n) => `${host}/v2/radar/${p}/256/5/${n}/3/2/1_1.png`;
  shelf.set(url('alt', 1), new Response(new Blob(['png'], { type: 'image/png' })));
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => { fetched++; return new Response(new Blob(['png'], { type: 'image/png' })); };
  const hit = await loadDbzTile(url('alt', 1), seven);
  const hitFetches = fetched;
  const miss = await loadDbzTile(url('neu', 2), seven);
  globalThis.fetch = realFetch;
  await new Promise((r) => setTimeout(r, 10));
  let free = 0;
  for (let i = 0; i < TILE_RATE.perMin; i++) if (tileWait(new URL(host).host, Date.now(), false) === 0) free++;
  check('Kachel-Speicher: Treffer ohne Abruf, neue Kachel wird abgelegt, nur der echte Abruf zählt für die Grenze',
    hit?.[0] === 7 && hitFetches === 0 && miss?.[0] === 7 && fetched === 1 && puts.includes(url('neu', 2))
    && free === TILE_RATE.perMin - TILE_RATE.reserve - 1, `${hitFetches}/${fetched} Abrufe, ${free} frei`);
  await pruneTileStore(['/v2/radar/neu']);
  check('Kachel-Speicher: Kacheln von Bildern außerhalb der Bildliste gelöscht', !shelf.has(url('alt', 1)) && shelf.has(url('neu', 2)));
  delete globalThis.caches; delete globalThis.createImageBitmap; delete globalThis.OffscreenCanvas;
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Hochrechnungs-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
