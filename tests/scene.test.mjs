// Landschaft in der Sichtweite-Kachel (js/scene.js) und Barometer. Aufruf: node tests/scene.test.mjs
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { ringPoints, citySize, sceneKind, sceneSvg } = await import('../js/scene.js');
const { barometer } = await import('../js/dials.js');
const { loadCities } = await import('../js/towns.js');
const { distKm } = await import('../js/math.js');
const { PRESSURE_LEVEL } = await import('../js/config/thresholds.js');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };

const lists = await loadCities(), size = (lat, lon) => citySize(lists, { lat, lon });
check('Stadtgröße: Berlin und Kiel groß, Celle und Westerland keine', size(52.52, 13.41) === 2 && size(54.32, 10.13) === 2 && size(52.62, 10.08) === 0 && size(54.91, 8.31) === 0, [size(52.52, 13.41), size(54.32, 10.13), size(52.62, 10.08), size(54.91, 8.31)].join());

const at = { lat: 52.62, lon: 10.08 }, pts = ringPoints(at), far = pts.map((p) => distKm(at, p));
check('Punkte: der Ort und drei Ringe in 2, 5 und 10 km', pts.length === 25 && far.every((d, i) => Math.abs(d - (i < 1 ? 0 : i < 7 ? 2 : i < 15 ? 5 : 10)) < 0.1), far.map((d) => d.toFixed(1)).join());
check('Punkte bleiben auf der Erde (Datumsgrenze, Pol)', [...ringPoints({ lat: 10, lon: 179.99 }), ...ringPoints({ lat: 89.99, lon: 0 })].every((p) => Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180));

// Höhen vom Dienst (Dezember 2026), äußerer Ring vereinfacht
const outer = (lo, hi) => [lo, hi, ...Array(8).fill(lo)];
const cuxhaven = [6, 0, 0, 11, 1, 1, 1, 0, 0, 0, 1, 8, 25, 7, 0], leer = [6, 4, 16, 3, 2, 1, 0, -1, 5, 0, -1, -1, -1, -1, 0], husum = [25, 8, 15, 29, 0, 3, 0, 3, 24, 15, 0, -1, 0, 0, 3];
check('Küste: Cuxhaven und Husum am Meer, Leer in der Marsch nicht', sceneKind(0, [...cuxhaven, ...outer(0, 20)]) === 'sea' && sceneKind(0, [...husum, ...outer(0, 20)]) === 'sea' && sceneKind(0, [...leer, ...outer(-1, 20)]) === 'land');
const ring = (h, lo, hi) => [h, lo, hi, ...Array(12).fill(h), ...outer(lo, hi)];
check('Berge: Garmisch und Oberhof (hoch gelegen), nicht Kassel oder die Heide', sceneKind(0, ring(710, 650, 2400)) === 'hills' && sceneKind(0, ring(786, 500, 904)) === 'hills' && sceneKind(0, ring(188, 140, 400)) === 'land' && sceneKind(0, ring(41, 30, 57)) === 'land');
check('Stadt: Großstadt immer; kleinere nur ohne Berge und Meer (Innsbruck: Berge)', sceneKind(2, [...cuxhaven, ...outer(0, 20)]) === 'city' && sceneKind(1, ring(590, 560, 2470)) === 'hills' && sceneKind(1, ring(80, 60, 120)) === 'city');
check('Ohne Netz: nach Stadt und Höhe des Orts', sceneKind(0, [1200]) === 'hills' && sceneKind(0, [300]) === 'land' && sceneKind(2, [30]) === 'city' && sceneKind(0, [0]) === 'land');

const clear = (svg) => [...svg.matchAll(/style="opacity:([\d.]+)"/g)].map((x) => +x[1]);
const good = clear(sceneSvg('land', 25000)), mid = clear(sceneSvg('land', 4000)), fog = clear(sceneSvg('land', 200));
check('Sicht: gut alles klar, dann verschwindet zuerst die Ferne', good.join() === '1,1,1' && mid[0] < mid[1] && mid[1] < 1 && mid[2] === 1 && fog[0] < 0.1 && fog[1] < 0.2 && fog[2] >= 0.5, JSON.stringify([good, mid, fog]));
check('Alle Landschaften ohne ungültige Zahlen, breit doppelt so weit', ['city', 'sea', 'hills', 'land'].every((k) => !/NaN|undefined/.test(sceneSvg(k, 9000, true)) && sceneSvg(k, 9000, true).includes('0 0 320 70') && sceneSvg(k, 9000).includes('0 0 160 70')));

const hand = (hpa) => barometer(hpa, PRESSURE_LEVEL, 'x').match(/baro-hand" d="M50 46L([\d.]+) ([\d.]+)"/).slice(1).map(Number);
check('Barometer: Zeiger bei normal oben, tief links, hoch rechts, an den Enden fest', Math.abs(hand(1013)[0] - 50) < 0.1 && hand(990)[0] < 40 && hand(1035)[0] > 60 && hand(900).join() === hand(980).join() && hand(1100).join() === hand(1046).join(), [990, 1013, 1035].map(hand).join(' | '));

process.exit(fail ? 1 : 0);
