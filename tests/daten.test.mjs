// Datenläufe (tools/daten/): Lesen von MOSMIX, Messwerten und Dateiliste, Zellen, Kacheln – ohne Netz.
// Aufruf: node tests/daten.test.mjs
import { parseMosmixKml, withPast } from '../tools/daten/mosmix.mjs';
import { parsePoi, parseListing, onAxis } from '../tools/daten/obs.mjs';
import { tileRange, tileRanges, tileList, tileUrl } from '../tools/daten/sat.mjs';
import { cells, inArea, round, pool } from '../tools/daten/lib.mjs';
import { DATEN } from '../tools/daten/config.mjs';
import { staleParts } from '../tools/daten/alter.mjs';
import { SAT } from '../js/config/sources.js';
import { DWD_AREA } from '../js/config/thresholds.js';
import { lon2m, lat2m, cellName } from '../js/math.js';

let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

// ---------- Alter der Daten (Wartungs-Check) ----------
{
  const now = 1.8e9, H = 3600, meta = { mosmix: { issued: now - 2 * H }, obs: { t1: now - H }, sat: { t: now - 5 * H } };
  check('Datenlauf aktuell: kein Befund', staleParts(meta, now).length === 0);
  check('Datenlauf steht oder ein Teil fehlt: mit Alter gemeldet', staleParts({ ...meta, obs: { t1: now - 30 * H }, sat: null }, now).join() === 'Messwerte (30 h alt),Satellit (fehlt)' && staleParts(null, now).length === 3);
}

// ---------- MOSMIX (KML als Zeilen) ----------
{
  const place = (id, name, lon, lat, h, ttt) => [
    '        <kml:Placemark>', `            <kml:name>${id}</kml:name>`, `            <kml:description>${name}</kml:description>`,
    '            <kml:ExtendedData>', '                <dwd:Forecast dwd:elementName="TX">', '                    <dwd:value>   -   280.15</dwd:value>',
    '                </dwd:Forecast>', '                <dwd:Forecast dwd:elementName="TTT">', `                    <dwd:value>      ${ttt}</dwd:value>`,
    '                </dwd:Forecast>', '                <dwd:Forecast dwd:elementName="Td">', '                    <dwd:value>   270.00   271.00   272.00</dwd:value>',
    '                </dwd:Forecast>', '            </kml:ExtendedData>', '            <kml:Point>', `                <kml:coordinates>${lon},${lat},${h}</kml:coordinates>`,
    '            </kml:Point>', '        </kml:Placemark>'];
  const lines = [
    '<dwd:IssueTime>2026-12-21T11:00:00.000Z</dwd:IssueTime>',
    '<dwd:TimeStep>2026-12-21T12:00:00.000Z</dwd:TimeStep>', '<dwd:TimeStep>2026-12-21T13:00:00.000Z</dwd:TimeStep>',
    ...place('10384', 'BERLIN-TEMPELHOF', 13.4, 52.47, 50, '279.15     279.25          -'),
    ...place('01025', 'TROMSOE', 18.92, 69.68, 10, '277.25     277.05     276.85'),
    ...place('A191', 'MÜNSTER', 7.6, 51.9, 60, '273.15     272.15     271.15'),
  ];
  const m = await parseMosmixKml(lines, (lat, lon) => inArea(lat, lon, DWD_AREA, DATEN.areaMargin), 2);
  check('MOSMIX: Ausgabe- und erste Vorhersagezeit', m.issued === Date.UTC(2026, 11, 21, 11) / 1000 && m.t0 === Date.UTC(2026, 11, 21, 12) / 1000);
  check('MOSMIX: nur Stationen im Gebiet, in Reihenfolge', m.stations.map((s) => s.id).join() === '10384,A191', m.stations.map((s) => s.id).join());
  const b = m.stations[0];
  check('MOSMIX: Temperatur in °C (0,1), nur TTT, auf hours gekürzt', JSON.stringify(b.temp) === '[6,6.1]', JSON.stringify(b.temp));
  check('MOSMIX: Lage, Höhe und Name', b.lat === 52.47 && b.lon === 13.4 && b.h === 50 && b.name === 'BERLIN-TEMPELHOF' && m.stations[1].name === 'MÜNSTER');
  const gaps = await parseMosmixKml(lines, () => true, 3);
  check('MOSMIX: fehlender Wert („-“) wird null', gaps.stations[0].temp[2] === null && gaps.stations.length === 3);
  // neue Ausgabe ab 12 Uhr, vorige ab 11 Uhr: 11 Uhr bleibt, 10 Uhr fehlt, unbekannte Station ohne Vergangenheit
  const kept = withPast(m, new Map([['10384', { t0: m.t0 - 3600, temp: [4.4, 5] }]]), 2);
  check('MOSMIX: laufende Stunde kommt aus der vorigen Ausgabe', kept.t0 === m.t0 - 7200 && JSON.stringify(kept.stations.map((s) => s.temp)) === '[[null,4.4,6,6.1],[null,null,0,-1]]',
    JSON.stringify(kept.stations.map((s) => s.temp)));
  let threw = false;
  try { await parseMosmixKml(lines.slice(0, 3), () => true); } catch { threw = true; }
  check('MOSMIX: Datei ohne Stationen ist ein Fehler (alter Stand bleibt)', threw);
}

// ---------- Messwerte (POI-CSV) ----------
{
  const csv = [
    'surface observations;Parameter description;cloud_cover_total;dry_bulb_temperature_at_2_meter_above_ground;sunshine_duration_last_hour;precipitation_amount_last_hour',
    '10384;Unit;%;Grad C;min',
    'Datum;Uhrzeit (UTC);Wolkenbedeckung;Temperatur (2m);Sonnenscheindauer (letzte Stunde);Niederschlag (letzte Stunde)',
    '21.12.26;11:00;13;5,4;42;0',
    '21.12.26;10:00;0;---;48;0,2',
    '21.12.26;09:00;50;-0,5;---;---',
    'kaputt;;;',
  ].join('\r\n');
  const rows = parsePoi(csv);
  check('Messwerte: drei Stunden, älteste zuerst', rows.length === 3 && rows[0].t === Date.UTC(2026, 11, 21, 9) / 1000 && rows[2].t === Date.UTC(2026, 11, 21, 11) / 1000);
  check('Messwerte: Komma, Minus und „---“', rows[0].temp === -0.5 && rows[0].sun === null && rows[1].temp === null && rows[1].sun === 48 && rows[2].temp === 5.4);
  check('Messwerte: Bewölkung und Niederschlag', rows.map((r) => r.cloud).join() === '50,0,13' && JSON.stringify(rows.map((r) => r.rain)) === '[null,0.2,0]', JSON.stringify(rows));
  check('Messwerte: ohne Kopfzeile leer', parsePoi('a;b\n1;2').length === 0);
  const ax = onAxis(rows, Date.UTC(2026, 11, 21, 11) / 1000, 4);
  check('Messwerte: gemeinsame Stundenachse, fehlende Stunden null', ax.t0 === Date.UTC(2026, 11, 21, 8) / 1000
    && JSON.stringify(ax.temp) === '[null,-0.5,null,5.4]' && JSON.stringify(ax.sun) === '[null,null,48,42]', JSON.stringify(ax));
  const html = '<a href="10384-BEOB.csv">10384-BEOB.csv</a>      21-Dec-2026 11:39:43     7249\n'
    + '<a href="A191_-BEOB.csv">A191_-BEOB.csv</a>      21-Dec-2026 11:43:18     7409\n<a href="../">../</a>';
  const l = parseListing(html);
  check('Dateiliste: Kennung (ohne „_“) und Zeit', l.size === 2 && l.get('10384') === Date.UTC(2026, 11, 21, 11, 39, 43) / 1000 && l.has('A191'), JSON.stringify([...l]));
}

// ---------- Zellen ----------
{
  check('Zellname: Südwestecke, negativ mit „m“', cellName(52.47, 13.4) === '52_13' && cellName(-0.5, -3.2) === 'm1_m4');
  const c = cells([{ id: 'a', lat: 52.5, lon: 13.5 }, { id: 'b', lat: 52.9, lon: 13.1 }, { id: 'c', lat: 52.1, lon: 13.95 }], 0.25);
  check('Zellen: Station mitten in der Zelle nur dort', [...c].filter(([, l]) => l.some((s) => s.id === 'a')).map(([n]) => n).join() === '52_13');
  check('Zellen: Station am Rand auch in den Nachbarzellen', ['52_13', '53_13', '52_12', '53_12'].every((n) => c.get(n)?.some((s) => s.id === 'b')));
  check('Zellen: Ecke nahe Südost auch in der Ecknachbarzelle', ['52_14', '51_14', '51_13'].every((n) => c.get(n)?.some((s) => s.id === 'c')));
  check('Rand der Zelle ≥ 15 km (Suchradius der App)', DATEN.cellMargin * 111 * Math.cos(55 * Math.PI / 180) >= 15);
  check('Runden', round(5.4499) === 5.4 && round(null) === null && round(NaN) === null);
}

// ---------- Satellitenkacheln ----------
{
  check('Kachelbereich Zoom 2 (Europa)', JSON.stringify(tileRange(SAT.area, 2)) === '[1,2,0,1]');
  const r = tileRanges(), list = tileList(r);
  check('Zoomstufen: grob über das ganze Gebiet, fein über Mitteleuropa', Object.keys(r).map(Number).join() === [...DATEN.sat.zoomsAll, ...DATEN.sat.zoomsFine].join());
  check('Anzahl Kacheln überschaubar (< 300)', list.length > 100 && list.length < 300, String(list.length));
  check('Jede Kachel einmal', new Set(list.map((k) => `${k.z}/${k.x}/${k.y}`)).size === list.length);
  const u = new URL(tileUrl({ z: 1, x: 1, y: 0 }, Date.UTC(2026, 11, 21, 9) / 1000));
  const bbox = u.searchParams.get('bbox').split(',').map(Number);
  check('Kachel-Abfrage: Gebiet der Kachel in Metern, 256 px, Zeit', bbox[0] === 0 && Math.abs(bbox[2] - lon2m(180)) < 1 && bbox[1] === 0
    && Math.abs(bbox[3] - lat2m(85.0511)) < 100 && u.searchParams.get('width') === '256' && u.searchParams.get('time') === '2026-12-21T09:00:00.000Z', bbox.join());
}

// ---------- Parallel mit Abbruch ----------
{
  let running = 0, peak = 0;
  const out = await pool([1, 2, 3, 4, 5], 2, async (x) => { running++; peak = Math.max(peak, running); await new Promise((ok) => setTimeout(ok, 5)); running--; return x * 2; });
  check('pool: Reihenfolge und höchstens n gleichzeitig', out.join() === '2,4,6,8,10' && peak === 2);
  const done = [];
  let err = null;
  await pool([1, 2, 3, 4, 5, 6], 2, async (x) => { await new Promise((ok) => setTimeout(ok, 5)); if (x === 2) throw new Error('kaputt'); done.push(x); }).catch((e) => { err = e; });
  check('pool: erster Fehler kommt an, danach beginnt nichts Neues', err?.message === 'kaputt' && !done.includes(5) && !done.includes(6), done.join());
}

if (fail) { console.log(`\n${fail} Prüfung(en) fehlgeschlagen`); process.exit(1); }
console.log('\nAlle Prüfungen der Datenläufe bestanden');
