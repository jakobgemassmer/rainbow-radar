// Wolken aus dem Satellitenbild (js/radar-satellite.js): Zeitachse, Gebiet, Höhenwind, Bedeckung, Mischung mit dem
// Modell – ohne Browser. Aufruf: node tests/satellite.test.mjs
import { satLatestTime, shifted, satRegion, satCovers, satArea, satSize, satUrl, windUrl, windSeries, drift, satCover, modelOnGrid, satPaint } from '../js/radar-satellite.js';
import { sunElevation, KM_PER_DEG } from '../js/math.js';
import { SAT, SAT_WIND_H } from '../js/config/sources.js';
import { SAT_CLOUDS } from '../js/config/tuning.js';
import { CLOUDS } from '../js/config/palette.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---------- Zeitachse der Capabilities ----------
{
  const t = satLatestTime('<Layer><Dimension name="time" default="current" units="ISO8601">2026-12-19T06:00:00.000Z/2026-12-20T15:00:00.000Z/PT3H\n</Dimension></Layer>');
  check('Zeitachse „Anfang/Ende/PT3H“: neueste Uhrzeit ist das Ende', t === Date.UTC(2026, 11, 20, 15) / 1000, String(t));
  check('Zeitachse als Liste: letzter Eintrag', satLatestTime('<Dimension name="time">2026-12-20T09:00:00Z,2026-12-20T12:00:00Z</Dimension>') === Date.UTC(2026, 11, 20, 12) / 1000);
  check('Ohne Zeitachse: null', satLatestTime('<WMS_Capabilities/>') === null && satLatestTime('') === null);
}

// ---------- Sonnenhöhe ----------
{
  const t = (m, d, h) => Date.UTC(2026, m, d, h) / 1000;
  check('Sonnenhöhe Berlin, 20.12. mittags ≈ 14°', near(sunElevation(52.52, 13.4, t(11, 20, 11)), 14, 1.5));
  check('Sonnenhöhe Berlin, 21.6. mittags ≈ 61°', near(sunElevation(52.52, 13.4, t(5, 21, 11)), 61, 1.5));
  check('Sonnenhöhe Berlin, 20.12. 16 Uhr (Ortszeit) unter dem Horizont', sunElevation(52.52, 13.4, t(11, 20, 15)) < 0);
}

// ---------- Gebiet und Verschieben ----------
{
  const view = { s: 52, n: 53, w: 13, e: 14 };
  const up = shifted(view, { e: 0, n: KM_PER_DEG });
  check('Verschieben um 1 Breitengrad nach Norden', near(up.s, 53) && near(up.n, 54) && near(up.w, 13));
  const right = shifted(view, { e: KM_PER_DEG * Math.cos((52.5 * Math.PI) / 180), n: 0 });
  check('Verschieben nach Osten: Längengrade schrumpfen mit der Breite', near(right.w, 14, 1e-9));
  const ds = [{ e: 0, n: 0 }, { e: 0, n: 100 }];
  const r = satRegion(view, ds);
  check('Gebiet deckt den Ausschnitt für jeden Weg (vorgeschoben)', ds.every((d) => satCovers({ region: r }, view, d)));
  check('Gebiet hat einen Rand und reicht dem Wind entgegen nach Süden', r.n > view.n && r.s < view.s - 100 / KM_PER_DEG + 1e-9 && r.w < view.w && r.e > view.e);
  check('Weiter geschoben als vorbereitet: deckt nicht mehr', !satCovers({ region: r }, view, { e: 0, n: 400 }));
  check('Ohne Bild deckt nichts', !satCovers(null, view, { e: 0, n: 0 }));
  check('Gebiet: Berlin ja, Tokio und Los Angeles nein', satArea(view) && !satArea({ s: 35, n: 36, w: 139, e: 140 }) && !satArea({ s: 34, n: 35, w: -119, e: -118 }));
  const big = satSize({ s: 30, n: 70, w: -30, e: 40 }, 8);
  check('Bildgröße begrenzt', Math.max(big.W, big.H) <= SAT_CLOUDS.maxPx && Math.min(big.W, big.H) >= SAT_CLOUDS.minPx, JSON.stringify(big));
  const small = satSize(view, 8);
  check('Bildgröße: 1/scale der Kartenpixel', near(small.W, Math.round((256 * 2 ** 8) / 360 / SAT_CLOUDS.scale), 1), JSON.stringify(small));
  const u = new URL(satUrl(view, 300, 400, Date.UTC(2026, 11, 20, 12) / 1000));
  const bb = u.searchParams.get('bbox').split(',').map(Number);
  check('WMS-Abfrage: Ebene, Web-Mercator, Zeit, Größe', u.origin + u.pathname === SAT.url && u.searchParams.get('layers') === SAT.layer && u.searchParams.get('crs') === 'EPSG:3857'
    && u.searchParams.get('time') === '2026-12-20T12:00:00.000Z' && u.searchParams.get('width') === '300' && u.searchParams.get('height') === '400', u.search);
  check('WMS-Abfrage: bbox in Metern (Berlin ≈ 1,45 Mio. m Ost, 6,8 Mio. m Nord)', near(bb[0], 1447153, 2) && bb[1] > 6.79e6 && bb[1] < 6.82e6 && bb[2] > bb[0] && bb[3] > bb[1], bb.join(','));
}

// ---------- Höhenwind ----------
{
  const w = new URL(windUrl(52.52, 13.41));
  check('Wind: ein Punkt, auf ganze Grad gerundet, 700 hPa', w.searchParams.get('latitude') === '53' && w.searchParams.get('longitude') === '13'
    && /wind_speed_700hPa/.test(w.searchParams.get('hourly')) && w.searchParams.get('past_hours') === String(SAT_WIND_H.past));
  const t0 = 1_800_000_000;
  const series = windSeries({ hourly: { time: [t0, t0 + 3600, t0 + 7200], wind_speed_700hPa: [36, 36, null], wind_direction_700hPa: [270, 270, 270] } });
  check('Wind aus West zieht nach Ost; Lücken fallen weg', series.length === 2 && near(series[0].e, 36) && near(series[0].n, 0, 1e-9));
  const d = drift(series, t0, t0 + 2 * 3600);
  check('Weg in 2 h bei 36 km/h: 72 km nach Ost', near(d.e, 72, 1e-6) && near(d.n, 0, 1e-6), JSON.stringify(d));
  const back = drift(series, t0, t0 - 1800);
  check('Rückwärts (Bild jünger als die Zeit): negativer Weg', near(back.e, -18, 1e-6));
  const turn = windSeries({ hourly: { time: [t0, t0 + 3600], wind_speed_700hPa: [36, 36], wind_direction_700hPa: [270, 180] } });
  const dt = drift(turn, t0, t0 + 3600);
  check('Drehender Wind (West -> Süd in 1 h): dazwischen linear, halb Ost, halb Nord', near(dt.e, 18, 1e-6) && near(dt.n, 18, 1e-6), JSON.stringify(dt));
  check('Ohne Wind: kein Weg', drift([], t0, t0 + 3600).e === 0);
}

// ---------- Bild -> Bedeckung ----------
{
  const W = 4, H = 2;
  const px = [[60, 90, 40], [250, 245, 220], [150, 150, 150], [80, 80, 80], [250, 245, 220], [120, 130, 110], [200, 200, 200], [70, 70, 70]];
  const rgba = new Uint8ClampedArray(px.flatMap((c) => [...c, 255]));
  const berlin = { s: 52, n: 53, w: 13, e: 14 };
  const day = satCover(rgba, W, H, berlin, Date.UTC(2026, 5, 21, 11) / 1000);
  check('Tag: dunkles Land klar, helle Wolke dicht', day.cc[0] === 0 && day.cc[1] > 0.9 && day.nightShare === 0, Array.from(day.cc).map((x) => x.toFixed(2)).join(' '));
  const night = satCover(rgba, W, H, berlin, Date.UTC(2026, 11, 20, 3) / 1000);
  check('Nacht: graue Pixel aus dem Infrarotbild, eigene Skala', night.night[2] === 1 && night.night[3] === 1 && night.night[0] === 0 && night.nightShare === 4 / 8
    && night.cc[3] === 0 && night.cc[2] > 0.7 && night.cc[6] === 1, Array.from(night.cc).map((x) => x.toFixed(2)).join(' '));
  // Mischung: nachts der stärkere Wert aus Satellit und Modell (zu modelShare), tagsüber nur der Satellit
  const model = new Float32Array(W * H).fill(1);
  const mix = satPaint(night, true, model), alone = satPaint(night, true, null);
  const a = (img, i) => img[i * 4 + 3];
  const amax = CLOUDS.dark.maxAlpha * 255;
  check('Nachts klarer Infrarot-Pixel: Modell zählt (zu 70 %)', a(alone, 3) === 0 && near(a(mix, 3), Math.round(amax * SAT_CLOUDS.modelShare), 1), `${a(mix, 3)}`);
  check('Nachts dichter Satellit bleibt (stärkerer Wert)', a(mix, 6) === a(alone, 6) && near(a(mix, 6), Math.round(amax), 1));
  check('Tag-Pixel (Farbbild) bekommen kein Modell', a(mix, 0) === a(alone, 0) && a(mix, 0) === 0);
  const light = satPaint(day, false, null);
  check('Heller Modus: dichte Wolke dunkler und deckender', light[4] < CLOUDS.light.lo[0] && light[7] > a(satPaint(day, true, null), 1));
}

// ---------- Modell auf dem Raster des Satellitenbilds ----------
{
  const m = { bounds: { s: 50, n: 55, w: 10, e: 17 }, W: 600, H: 600, nx: 3, ny: 3 };
  const full = { cover: new Array(9).fill(1), off: { ox: 0, oy: 0 } }, none = { cover: new Array(9).fill(0), off: { ox: 0, oy: 0 } };
  const region = { s: 51, n: 54, w: 11, e: 16 };
  const g1 = modelOnGrid(m, full, region, 20, 20, true), g0 = modelOnGrid(m, none, region, 20, 20, true);
  check('Modell ganz bedeckt -> 1, klar -> 0', g1.every((v) => v > 0.9) && g0.every((v) => v === 0), `${g1[0].toFixed(2)}`);
  const outside = modelOnGrid(m, full, { s: 60, n: 62, w: 30, e: 32 }, 10, 10, true);
  check('Außerhalb des Modell-Rasters: 0', outside.every((v) => v === 0));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zu den Satellitenwolken bestanden');
process.exit(fail ? 1 : 0);
