// DWD-Radar über Bright Sky (js/dwd-grid.js, js/dwd-radar.js) und das Einmischen der DWD-Vorhersage in die
// Hochrechnung (js/nowcast.js), ohne Browser. Aufruf: node tests/dwd.test.mjs
import { deflateSync } from 'node:zlib';
import { toGrid, gridBox, boxCells, coverageDist, weightAt, distAt, mixRegion, upscaleTile, fullyDwd, anyCovered } from '../js/dwd-grid.js';
import { radarUrl, parseRadar, unpack, dwdSource, dwdCoverage, dwdDue, dwdWants } from '../js/dwd-radar.js';
import { pickPairs, mixCoded } from '../js/nowcast.js';
import { enc, rateToDbz, rateOf, SNOW, TILE } from '../js/radar-tiles.js';
import { px2lat, px2lon, lon2px, lat2px } from '../js/math.js';
import { DWD_GRID as G, DWD_RADAR as D } from '../js/config/sources.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ---------- Projektion ----------
{
  // Eckpunkte des Rasters (äußere Ränder) nach DWD, RADOLAN-Kompositformat
  const corners = [
    ['NW', 55.86208711, 1.463301510, -0.5, -0.5], ['NE', 55.84543856, 18.73161645, G.w - 0.5, -0.5],
    ['SE', 45.68460578, 16.58086935, G.w - 0.5, G.h - 0.5], ['SW', 45.69642538, 3.566994635, -0.5, G.h - 0.5],
  ];
  for (const [n, lat, lon, c, r] of corners) {
    const [gc, gr] = toGrid(lat, lon);
    check(`Projektion: Ecke ${n} (${gc.toFixed(2)}, ${gr.toFixed(2)})`, near(gc, c, 0.1) && near(gr, r, 0.1));
  }
  const [c, r] = toGrid(49.7596, 6.6439); // Trier, Bright Sky nennt Zelle 287/738
  check('Projektion: Trier in Zelle 287/738', Math.round(c) === 287 && Math.round(r) === 738, `${c.toFixed(1)}/${r.toFixed(1)}`);
}

// ---------- Ausschnitte ----------
{
  const trier = { s: 49.6, n: 49.9, w: 6.5, e: 6.8 };
  const b = gridBox(trier), bp = gridBox(trier, D.pad);
  check('Ausschnitt: enthält Trier', b && b.left <= 287 && b.right >= 288 && b.top <= 738 && b.bottom >= 739);
  check('Ausschnitt: mit Rand größer', boxCells(bp) > boxCells(b) * 1.5 && bp.left < b.left && bp.bottom > b.bottom);
  check('Ausschnitt: außerhalb des Rasters (Madrid) -> null', gridBox({ s: 40.3, n: 40.5, w: -3.8, e: -3.6 }) === null);
  const all = gridBox({ s: 40, n: 60, w: -5, e: 25 });
  check('Ausschnitt: auf das Raster begrenzt', all.left === 0 && all.top === 0 && all.right === G.w - 1 && all.bottom === G.h - 1);
}

// ---------- Abdeckung und Gewicht ----------
{
  // Quadrat Zeilen 500–699, Spalten 400–699 abgedeckt (Lauflänge base36)
  const run = `${(400).toString(36)}+${(300).toString(36)}`;
  const rle = Array.from({ length: 700 }, (_, y) => (y >= 500 ? run : '')).join(';');
  const d = coverageDist(rle);
  const at = (x, y) => d[y * G.w + x];
  check('Abdeckung: außerhalb 0', at(399, 600) === 0 && at(550, 499) === 0 && at(550, 700) === 0);
  check('Abdeckung: Randzelle 1 km', at(400, 600) === 1 && at(699, 600) === 1);
  check('Abdeckung: 10 Zellen innen ≈ 10 km', near(at(409, 600), 10, 1));
  check('Abdeckung: tief innen gekappt (bandKm + 1)', at(550, 600) === D.bandKm + 1);
  check('Abdeckung: bilinear zwischen Zellen', near(distAt(d, 409.5, 600), 10.5, 1) && distAt(d, -3, 5) === 0);
  check('Abdeckung im Ausschnitt: berührt / nicht', anyCovered(d, { top: 300, left: 300, bottom: 500, right: 400 }) && !anyCovered(d, { top: 300, left: 300, bottom: 499, right: 900 }));
  check('Gewicht: 0 am Rand, ½ in der Mitte, 1 ab bandKm', weightAt(0) === 0 && near(weightAt(D.bandKm / 2), 0.5, 1e-9) && weightAt(D.bandKm) === 1 && weightAt(D.bandKm * 2) === 1);
  check('Gewicht: steigt stetig', weightAt(5) < weightAt(10) && weightAt(10) < weightAt(20));
}

// ---------- Mischen ----------
const Z = 8;
/** Kachel (z, x, y) um einen Ort, mit DWD-Bild (konstante Rate) über die ganze Kachel */
function tileAround(lat, lon, rate, z = Z) {
  const x = Math.floor(lon2px(lon, z) / TILE), y = Math.floor(lat2px(lat, z) / TILE);
  const view = { s: px2lat((y + 1) * TILE, z), n: px2lat(y * TILE, z), w: px2lon(x * TILE, z), e: px2lon((x + 1) * TILE, z) };
  const box = gridBox(view);
  const frame = box && { box, vals: new Uint16Array(boxCells(box)).fill(Math.round(rate / D.unit)) };
  return { z, x, y, px0: x * TILE, py0: y * TILE, frame };
}
const full = (v) => new Uint8Array(G.w * G.h).fill(v);
{
  const N = TILE * TILE, t = tileAround(50.1, 8.7, 6); // Frankfurt
  const rvSnow = new Uint8Array(N).fill(enc(30, true));
  const inside = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(D.bandKm + 1), rv: null });
  const want = enc(rateToDbz(6));
  check('Mischen: im DWD-Gebiet DWD-Wert', inside.every((v) => v === want), `${inside[0]} statt ${want}`);
  const outside = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(0), rv: rvSnow });
  check('Mischen: außerhalb RainViewer unverändert (mit Schnee)', outside.every((v, i) => v === rvSnow[i]));
  const rvRain = new Uint8Array(N).fill(enc(rateToDbz(2)));
  const half = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(D.bandKm / 2), rv: rvRain });
  const r = rateOf(half[N >> 1]);
  check('Mischen: am Rand Regenstärke gemittelt (≈ 4 mm/h)', near(r, 4, 0.4), r.toFixed(2));
  const snowy = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(D.bandKm + 1), rv: rvSnow });
  check('Mischen: Schnee kommt aus RainViewer', snowy.every((v) => v & SNOW));
  const dry = mixRegion({ ...t, W: TILE, H: TILE, frame: { box: t.frame.box, vals: new Uint16Array(boxCells(t.frame.box)) }, dist: full(D.bandKm + 1), rv: rvSnow });
  check('Mischen: DWD trocken -> trocken, auch wenn RainViewer Regen hat', dry.every((v) => v === 0));
  const small = { box: { ...t.frame.box, right: t.frame.box.left + 2 }, vals: null };
  small.vals = new Uint16Array(boxCells(small.box)).fill(50);
  const cut = mixRegion({ ...t, W: TILE, H: TILE, frame: small, dist: full(D.bandKm + 1), rv: rvRain });
  check('Mischen: wo der Ausschnitt nicht reicht, RainViewer', cut[N - 1] === rvRain[N - 1]);
  const ext = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(D.bandKm / 2), ext: true });
  check('Vorhersage: DWD-Werte mit Gewicht', ext.vals[0] === want && near(ext.w[0], 128, 1));
  const ext0 = mixRegion({ ...t, W: TILE, H: TILE, frame: t.frame, dist: full(0), ext: true });
  check('Vorhersage: außerhalb Gewicht 0', ext0.w.every((w) => w === 0) && ext0.vals.every((v) => v === 0));
  check('Ganz DWD: im Gebiet', fullyDwd(full(D.bandKm + 1), t.z, t.px0, t.py0, TILE, TILE));
  check('Ganz DWD: nicht im Randstreifen', !fullyDwd(full(D.bandKm / 2), t.z, t.px0, t.py0, TILE, TILE));
  const st = mixRegion({ ...t, W: TILE, H: TILE, frame: small, dist: full(D.bandKm + 1), rv: rvRain, stale: true });
  check('Ganz DWD mit älterem RainViewer-Bild: außerhalb des Ausschnitts keine Daten', st[N - 1] === 0 && st.some((v) => v === enc(rateToDbz(50 * D.unit))), `${st[0]} ${st[N - 1]} ${enc(rateToDbz(50 * D.unit))}`);
  const base = new Uint8Array(N).map((_, i) => i);
  check('Vergrößern: gleicher Zoom unverändert', upscaleTile(base, 7, 7, 3, 4) === base);
  const up = upscaleTile(base, 7, 8, 7, 8); // rechte obere Viertelkachel
  check('Vergrößern: Viertel der Kachel, verdoppelt', up[0] === base[TILE / 2] && up[1] === base[TILE / 2] && up[TILE * 2] === base[TILE + TILE / 2]);
}

// ---------- Antworten von Bright Sky ----------
{
  const t0 = Date.UTC(2026, 11, 17, 9, 0) / 1000, iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
  const src = (t) => `RADCOMP::RV::${iso(t)}`;
  const j = { radar: [
    { timestamp: iso(t0 - 300), source: src(t0 - 300), precipitation_5: 'AA' },
    { timestamp: iso(t0), source: src(t0), precipitation_5: 'BB' },
    { timestamp: iso(t0 + 300), source: src(t0), precipitation_5: 'CC' },
    { timestamp: iso(t0 + 60), source: src(t0), precipitation_5: 'DD' },   // nicht im 5-min-Takt
    { timestamp: iso(t0 + 600), source: src(t0), precipitation_5: 42 },    // keine Zeichenkette
    { timestamp: 'kaputt', source: src(t0), precipitation_5: 'EE' },
    null,
  ] };
  const p = parseRadar(j);
  check('Antwort: gemessen (Lauf = Uhrzeit)', p.past.length === 2 && p.past[1][0] === t0 && p.past[1][1] === 'BB');
  check('Antwort: Vorhersage mit Lauf', p.fc.length === 1 && p.fc[0][0] === t0 + 300 && p.run === t0);
  check('Antwort: Unsinn -> leer', parseRadar({ radar: 'x' }).past.length === 0 && parseRadar(null).fc.length === 0);
  const url = radarUrl({ top: 1, left: 2, bottom: 3, right: 4 }, t0, t0 + 300);
  check('Abfrage: Ausschnitt, Zeitraum, gepackt', url === `https://api.brightsky.dev/radar?bbox=1,2,3,4&date=2026-12-17T09:00:00Z&last_date=2026-12-17T09:05:00Z&format=compressed`, url);

  const box = { top: 10, left: 20, bottom: 12, right: 23 }, vals = new Uint16Array(boxCells(box)).map((_, i) => i * 300);
  const b64 = deflateSync(Buffer.from(vals.buffer)).toString('base64');
  const u = await unpack(b64, box);
  check('Entpacken: Werte wie gepackt', u && u.vals.length === vals.length && u.vals.every((v, i) => v === vals[i]));
  check('Entpacken: falsche Größe -> null', (await unpack(b64, { ...box, right: 24 })) === null);
}

// ---------- Takt ----------
{
  const n = 1_800_000_000, at = (s) => (n + s) * 1000;
  check('DWD: vor dem nächsten Bild (+5 min, Bright Sky braucht ~4 min) kein Abruf', !dwdDue(n, at(60), at(8 * 60)));
  check('DWD: Bild fällig (+9.5 min) -> neu', dwdDue(n, at(60), at(9 * 60 + 30)));
  check('DWD: fällig, gerade nachgesehen -> erst nach retryMs', !dwdDue(n, at(9 * 60 + 30), at(9 * 60 + 40)) && dwdDue(n, at(9 * 60 + 30), at(9 * 60 + 55)));
  const past = Array.from({ length: 9 }, (_, i) => ({ time: n - (8 - i) * 300, path: 'd' + i }));
  check('Bewegung: aus 5-min-Bildern nur Paare im 10-min-Takt', pickPairs(past).map((p) => p.ago).sort((a, b) => a - b).join() === '10,20,30');
}

// ---------- Einmischen in die Hochrechnung ----------
{
  const ours = enc(rateToDbz(1)), theirs = enc(rateToDbz(9));
  check('Hochrechnung: Gewicht 0 -> eigene', mixCoded(ours, theirs, 0, -1) === ours);
  check('Hochrechnung: Gewicht voll -> DWD', near(rateOf(mixCoded(ours, theirs, 255, -1)), 9, 0.6));
  check('Hochrechnung: halb -> dazwischen', near(rateOf(mixCoded(ours, theirs, 128, -1)), 5, 0.6));
  check('Hochrechnung: beide trocken -> trocken', mixCoded(0, 0, 255, -1) === 0);
  check('Hochrechnung: Schnee bleibt Schnee', (mixCoded(ours | SNOW, theirs, 255, -1) & SNOW) !== 0);
}

// ---------- Radarquelle (mit echter Abdeckung, ohne Netz) ----------
{
  const dist = await dwdCoverage();
  const at = (lat, lon) => { const [c, r] = toGrid(lat, lon); return distAt(dist, c, r); };
  check('Abdeckung (echt): Frankfurt, Berlin, Sylt im DWD-Gebiet', at(50.1, 8.7) > D.bandKm && at(52.5, 13.4) > D.bandKm && at(54.9, 8.3) > 0);
  check('Abdeckung (echt): Paris und Madrid nicht', at(48.86, 2.35) === 0 && at(40.4, -3.7) === 0);
  const barLeDuc = { s: 48.3, n: 49.2, w: 4.6, e: 5.8 }; // Mitte außerhalb, Rand im DWD-Gebiet
  check('Karte: DWD, sobald der Ausschnitt das DWD-Gebiet berührt (Bar-le-Duc)', at(48.77, 5.16) < 1 && dwdWants({ view: barLeDuc, lat: 48.77, lon: 5.16 }));
  check('Karte: Paris ohne DWD; Ort außerhalb ohne DWD', !dwdWants({ view: { s: 48.6, n: 49.1, w: 2, e: 2.7 }, lat: 48.86, lon: 2.35 }) && !dwdWants({ lat: 48.77, lon: 5.16 }));
  check('Karte: zu großer Ausschnitt -> RainViewer', !dwdWants({ view: { s: 46, n: 56, w: 3, e: 17 }, lat: 51, lon: 10 }));

  const t = tileAround(50.1, 8.7, 3), T0 = Date.UTC(2026, 11, 17, 9, 0) / 1000;
  const packed = deflateSync(Buffer.from(t.frame.vals.buffer)).toString('base64');
  const store = { id: 'test', box: t.frame.box, past: new Map([[T0 - 1200, packed], [T0, packed]]), fc: new Map([[T0 + 600, packed]]), fcRun: T0 };
  let rvCalls = 0;
  const rvPaths = [];
  const rvSrc = { maxZoom: 7, load: async (l, path) => { rvCalls++; rvPaths.push(path); return new Uint8Array(TILE * TILE).fill(enc(20, true)); } };
  const list = { src: dwdSource, past: [{ time: T0 - 1200, path: 'd' + (T0 - 1200) }, { time: T0, path: 'd' + T0 }], at: Date.now(), store,
    rv: { past: [{ time: T0 - 1200, path: '/a' }, { time: T0 - 600, path: '/x' }] }, rvSrc };
  // ganz im Ausschnitt: gleicher Schlüssel in jedem Ausschnitt (nichts neu rechnen); ragt sie hinaus: je Ausschnitt
  const kIn = dwdSource.key(list, 'd' + T0, Z, t.x, t.y), kOut = dwdSource.key(list, 'd' + T0, Z, t.x + 9, t.y);
  check('Quelle: Schlüssel je Bild, über Ausschnitte hinweg nur ganz innen', kIn === `dwd::d${T0}/${Z}/${t.x}/${t.y}`
    && kOut === `dwd:test:d${T0}/${Z}/${t.x + 9}/${t.y}`, `${kIn} ${kOut}`);
  const vals = await dwdSource.load(list, 'd' + T0, Z, t.x, t.y);
  check('Quelle: Kachel aus DWD, Schnee aus RainViewer (Zoom 7 vergrößert)', vals && vals[0] === (enc(rateToDbz(3)) | SNOW) && rvCalls === 1);
  await dwdSource.load(list, 'd' + (T0 - 1200), Z, t.x, t.y);
  check('Quelle: ganz im DWD-Gebiet für ältere Bilder das neueste RainViewer-Bild (schont die Abrufgrenze)', rvPaths.join() === '/x,/x', rvPaths.join());
  const ext = dwdSource.ext(list);
  const f = await ext(10, { z: Z, px0: t.px0, py0: t.py0, W: 4, H: 4 });
  check('Quelle: Vorhersage des DWD für +10 min, volles Gewicht', f && f.vals[0] === enc(rateToDbz(3)) && f.w[0] === 255);
  check('Quelle: ohne Vorhersage für +15 min -> null', (await ext(15, { z: Z, px0: t.px0, py0: t.py0, W: 4, H: 4 })) === null);
}

// ---------- „Regen in X Minuten“: ein Abruf, Ergebnis wie mit Zugrichtung ----------
{
  const { pointNowcast } = await import('../js/nowcast.js');
  const { dwdFrames } = await import('../js/dwd-radar.js');
  const { lon2px, lat2px } = await import('../js/math.js');
  const now = Date.now(), realFetch = globalThis.fetch, urls = [];
  globalThis.fetch = async (u) => {
    if (!String(u).includes('brightsky')) return new Response('{}', { status: 404 });
    const q = new URL(u).searchParams, [top, left, bottom, right] = q.get('bbox').split(',').map(Number);
    urls.push(q);
    const n = (bottom - top + 1) * (right - left + 1), from = Date.parse(q.get('date')) / 1000, to = Date.parse(q.get('last_date')) / 1000;
    const measured = Math.floor(now / 300e3) * 300, iso = (t) => new Date(t * 1000).toISOString().replace('.000', '');
    const radar = [];
    // Stärke wechselt mit der Zeit: jede Vorlaufzeit hat ihren eigenen Wert
    for (let t = from; t <= to; t += 300) radar.push({ timestamp: iso(t), source: `RADOLAN::RV::${iso(Math.min(t, measured))}`,
      precipitation_5: deflateSync(Buffer.from(new Uint16Array(n).fill(5 + ((t / 300) % 7) * 6).buffer)).toString('base64') });
    return new Response(JSON.stringify({ radar }));
  };
  const lat = 50.1, lon = 8.7, leads = [0, 5, 15, 30, 60, 90];
  const list = await dwdFrames({ lat, lon, now }), ext = dwdSource.ext(list);
  // sceneOf: RainViewer-artiges neuestes Bild; ältere sind verschoben (Zug nach Osten, 6 px je Bild)
  const run = async (paint, withAlone) => {
    const seen = new Set();
    const e = withAlone ? ext : (lead, r) => ext(lead, r);
    const loadTile = async (path, z, tx, ty) => {
      seen.add(path);
      const k = list.past.length - 1 - list.past.findIndex((p) => p.path === path), v = new Uint8Array(TILE * TILE);
      for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) v[y * TILE + x] = paint(tx * TILE + x + k * 6 - lon2px(lon, z), ty * TILE + y - lat2px(lat, z));
      return v;
    };
    const res = await pointNowcast({ loadTile, past: list.past, lat, lon, leads, ext: e });
    return { res: JSON.stringify(res), images: seen.size };
  };
  const block = (code, x0, x1) => (dx) => (dx > x0 && dx < x1 ? code : 0);
  const scenes = { 'Regen am Ort': block(enc(25), -90, 60), 'Schnee am Ort': block(enc(25, true), -90, 60), 'trocken': () => 0, 'Schnee zieht von weit heran': block(enc(30, true), -240, -170) };
  for (const [name, paint] of Object.entries(scenes)) {
    const [quick, full] = [await run(paint, true), await run(paint, false)];
    const far = name.includes('weit');
    check(`Regen in X Minuten: ${name} – gleiches Ergebnis ${far ? 'mit' : 'ohne'} ältere${far ? 'n' : ''} Bilder${far ? 'n' : ''}`, quick.res === full.res && full.images > 1 && (far ? quick.images > 1 : quick.images === 1),
      `${quick.images} statt ${full.images} Bilder`);
  }
  globalThis.fetch = realFetch;
  const span = urls.length ? (Date.parse(urls[0].get('last_date')) - Date.parse(urls[0].get('date'))) / 60e3 : 0;
  check('Regen in X Minuten: Messung und Vorhersage in einem einzigen DWD-Abruf', urls.length === 1 && span === D.pointPastMin + D.fcMin, `${urls.length} Abruf(e), ${span} min`);
}

// ---------- Karte: herausgezoomt beim schon geladenen DWD-Ausschnitt bleiben ----------
{
  const { radarList, radarListFits } = await import('../js/radar-source.js');
  const now = Date.now(), t0 = Math.floor(now / 300000) * 300;
  const radar = [0, 1, 2].map((k) => { const ts = new Date((t0 - k * 300) * 1000).toISOString().replace('.000', ''); return { timestamp: ts, source: `x::${ts}`, precipitation_5: 'AAAA' }; });
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u) => (String(u).includes('brightsky') ? new Response(JSON.stringify({ radar })) : new Response('{}', { status: 404 }));
  // Berlin auf dem Handy: Zoom 7 zeigt etwa 3,7° × 6,4°
  const view = { s: 49.3, n: 55.7, w: 11.55, e: 15.25 }, grow = (f) => ({ s: 52.5 - (52.5 - view.s) * f, n: 52.5 + (view.n - 52.5) * f, w: 13.4 - (13.4 - view.w) * f, e: 13.4 + (view.e - 13.4) * f });
  const list = await radarList({ view, zoom: 7, lat: 52.5, lon: 13.4 }).catch((e) => ({ error: e }));
  globalThis.fetch = realFetch;
  check('Karte: Zoom 7 nimmt den DWD', list.src?.id === 'dwd', list.error?.message);
  check('Karte: halbe Stufe heraus bleibt beim geladenen DWD-Ausschnitt (kein Abruf)', !!list.src && radarListFits(list, { view: grow(1.4), zoom: 6.5, lat: 52.5, lon: 13.4 }));
  check('Karte: ganze Stufe heraus reicht der Ausschnitt nicht -> neu fragen', !!list.src && !radarListFits(list, { view: grow(2), zoom: 6, lat: 52.5, lon: 13.4 }));
  check('Karte: unter DWD_RADAR.keepZoom nie DWD', !!list.src && !radarListFits(list, { view: grow(1.1), zoom: D.keepZoom - 0.1, lat: 52.5, lon: 13.4 }));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle DWD-Prüfungen bestanden');
process.exit(fail ? 1 : 0);
