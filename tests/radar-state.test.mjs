// Zustand der Radarkarte (js/radar-state.js) und ihrer Hochrechnung (js/radar-nowcast.js): was bei neuer Bildliste, anderem
// Ausschnitt, Abbruch und Fehlern gilt, dazu das Modellraster (js/radar-model.js) – ohne Karte und Netz. Aufruf: node tests/radar-state.test.mjs
import { createRequire } from 'node:module';
import { modelFor } from '../js/radar-model.js';
import { MODEL_GRID } from '../js/config/tuning.js';
import { MODEL_MIN_INTERVAL_MS } from '../js/config/timing.js';
import { radarState, takeList, nextFrames, ncListKey } from '../js/radar-state.js';
import { createNowcast } from '../js/radar-nowcast.js';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const T0 = 1_800_000_000, STEP = 600;
/** Bildliste: Quelle id, neuestes Bild n Schritte nach T0; store: geladener DWD-Ausschnitt */
const list = (id = 'rainviewer', n = 0, { store = 1, coarse = null } = {}) => ({
  src: { id, stepS: STEP, coarse, load: async () => null, fetches: () => null }, store: { id: store },
  past: Array.from({ length: 13 }, (_, i) => ({ time: T0 + (n - 12 + i) * STEP, path: `/v2/${n - 12 + i}` })),
});
const NONE = { frames: [], current: null, atNow: false };

// ---------- Bildliste ----------
{
  const st = radarState();
  let r = takeList(st, list());
  check('Erste Bildliste: alles neu', r.other && r.stale && st.listChanged && st.rv.src.id === 'rainviewer');
  st.listChanged = false; st.ncFailed = true;
  r = takeList(st, list());
  check('Dieselbe Liste noch einmal: nichts ändert sich, eine gescheiterte Hochrechnung bleibt es', !r.other && !r.stale && !st.listChanged && st.ncFailed);
  r = takeList(st, list('rainviewer', 1));
  check('Neues Radarbild derselben Quelle: Ebenen bleiben, Hochrechnung wird erneut versucht', !r.other && !r.stale && !st.ncFailed && !st.listChanged);
  st.ncFailed = true;
  r = takeList(st, list('dwd', 1));
  check('Andere Quelle: Ebenen und Hochrechnung gelten nicht mehr', r.other && r.stale && st.listChanged && !st.ncFailed);
  st.listChanged = false; st.ncFailed = true;
  r = takeList(st, list('dwd', 1, { store: 2 }));
  check('Größerer DWD-Ausschnitt, gleiches Bild: neue Ebenen, die Hochrechnung gilt weiter', r.other && !r.stale && st.listChanged && st.ncFailed);
  check('Schlüssel der Hochrechnung: Quelle und neuestes Bild', ncListKey(null) === '' && ncListKey(list('dwd', 1)) !== ncListKey(list('dwd', 2)) && ncListKey(list('dwd', 1)) === ncListKey(list('dwd', 1, { store: 9 })));
}

// ---------- Bilderfolge ----------
{
  const st = radarState(), now = T0 + 120;
  takeList(st, list());
  const a = nextFrames(st, NONE, now);
  check('Bilderfolge: „jetzt“ ist das neueste Messbild und gewählt', a.idx === a.nowIdx && a.frames[a.idx].kind === 'radar' && a.frames[a.idx].t === T0 && !st.listChanged);
  const shown = (i) => ({ frames: a.frames, current: a.frames[i], atNow: i === a.nowIdx });
  check('Auffrischen ohne neues Bild: nichts tun', nextFrames(st, shown(a.nowIdx), now + 60, true) === null);
  check('… ohne „behalten“ (von Hand): neu aufbauen', nextFrames(st, shown(3), now + 60) !== null);
  takeList(st, list('rainviewer', 0, { store: 2 }));
  const same = nextFrames(st, shown(5), now, true);
  check('Gleiche Zeiten, aber andere Kacheln: neu zeigen, gewählte Zeit bleibt', same?.idx === 5 && nextFrames(st, shown(5), now, true) === null);
  takeList(st, list('rainviewer', 1));
  const b = nextFrames(st, shown(a.nowIdx), now + STEP, true), c = (takeList(st, list('rainviewer', 1)), nextFrames(st, shown(a.nowIdx - 2), now + STEP, true));
  check('Neues Bild: „jetzt“ wandert mit, eine andere gewählte Zeit bleibt', b.frames[b.idx].t === T0 + STEP && c.frames[c.idx].t === a.frames[a.nowIdx - 2].t);
  st.ncFailed = true;
  const m = nextFrames(st, NONE, now);
  check('Hochrechnung gescheitert: Modell statt Hochrechnung, keine Zwischenbilder', m.frames.some((f) => f.kind === 'model') && !m.frames.some((f) => f.kind === 'nowcast' || f.kind === 'inter'));
  st.mode = 'tomorrow'; st.tz = 'Europe/Berlin';
  const t = nextFrames(st, NONE, now);
  check('Morgen: Modellbilder ab dem ersten, kein „jetzt“', t.nowIdx === -1 && t.idx === 0 && t.frames.every((f) => f.series === 'hourly'));
  st.mode = 'radar'; st.rv = null;
  check('Ohne Bildliste: kein Fehler', Array.isArray(nextFrames(st, NONE, now).frames));
}

// ---------- Hochrechnung ----------
{
  const st = radarState();
  st.rv = list();
  const view = { s: 50, n: 52, w: 10, e: 12 }, wide = { s: 40, n: 60, w: 0, e: 25 };
  let q = { view, zoom: 7 }, loading = 0;
  const jobs = [];
  /** Rechnung von Hand beenden: jobs[i].ok() bzw. .fail() */
  const build = (o) => new Promise((res, rej) => {
    const nc = { t0: o.past.at(-1).time, z: Math.round(o.zoom), region: { s: 49, n: 53, w: 9, e: 13 }, view: o.view, gone: 0,
      dispose() { this.gone++; }, frame: async () => 'x', between: async () => 'x' };
    jobs.push({ o, nc, ok: () => res(nc), fail: () => rej(new Error('Kacheln fehlen')) });
  });
  const nc = createNowcast(st, { query: () => q, busy: (d) => { loading += d; }, build });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const aborted = (p) => p.then(() => false, (e) => e.name === 'AbortError');

  check('Hochrechnung: am Anfang keine', !nc.covers() && nc.current === null && nc.pending === null);
  const p1 = nc.load(), p2 = nc.load();
  check('Zwei Aufrufe für dieselbe Zoomstufe teilen sich eine Rechnung', p1 === p2 && jobs.length === 1 && loading === 1);
  jobs[0].ok(); await p1;
  check('Fertig: deckt den Ausschnitt, „lädt“ ist aus', nc.covers() && nc.pending === null && loading === 0);
  await nc.load();
  check('Schon da: nicht noch einmal rechnen', jobs.length === 1);
  q = { view: { ...view, e: 20 }, zoom: 7 };
  check('Karte über den Rand geschoben: gilt nicht mehr', !nc.covers());
  q = { view, zoom: 6 };
  check('Andere Zoomstufe: gilt nicht', !nc.covers());

  // beim Durchzoomen: nur die letzte zählt
  const p3 = nc.load(); q = { view, zoom: 5 }; const p4 = nc.load();
  check('Andere Zoomstufe während der Rechnung: die alte wird abgebrochen', jobs[1].o.signal.aborted && !jobs[2].o.signal.aborted);
  const late = aborted(p3);
  jobs[1].ok(); jobs[2].ok(); await p4;
  check('… und verworfen, auch wenn sie noch fertig wird', await late && jobs[1].nc.gone === 1 && nc.current === jobs[2].nc && jobs[0].nc.gone === 1 && loading === 0);

  // sehr großer Ausschnitt: der gebaute gilt, sonst würde endlos neu gebaut
  q = { view: wide, zoom: 4 }; const p5 = nc.load(); jobs[3].ok(); await p5;
  check('Sehr großer Ausschnitt: gilt für den, für den er gebaut wurde', nc.covers());

  // neues Radarbild bzw. andere Quelle
  takeList(st, list('rainviewer', 1));
  check('Neues Radarbild: die alte Hochrechnung gilt nicht mehr', !nc.covers());
  const p6 = nc.load(), old = aborted(p6);
  if (takeList(st, list('dwd', 1)).stale) nc.reset();
  check('Quelle gewechselt: verworfen', nc.current === null && nc.pending === null && jobs[4].o.signal.aborted);
  const p7 = nc.load();
  check('… und der nächste Aufruf baut neu, statt auf die abgebrochene zu warten', p7 !== p6 && jobs.length === 6 && jobs[5].o.past === st.rv.past);
  jobs[4].fail(); await old; await settle();
  check('Ende der abgebrochenen stört die neue nicht', nc.pending === p7 && loading === 1);
  jobs[5].ok(); await p7;
  check('Danach gilt die neue', nc.covers() && loading === 0);

  // Fehler
  nc.drop();
  const p8 = nc.load().then(() => '', (e) => e.message); jobs[6].fail();
  check('Rechnung scheitert: Fehler kommt an, danach ist ein neuer Versuch möglich', await p8 === 'Kacheln fehlen' && nc.pending === null && loading === 0 && nc.load() !== null && jobs.length === 8);

  // grob zuerst
  const st2 = radarState(), jobs0 = jobs.length;
  st2.rv = list('rainviewer', 0, { coarse: () => null });
  q = { view, zoom: 7 };
  const g = createNowcast(st2, { query: () => q, busy: () => {}, build });
  g.coarseZoom = 7;
  const c1 = g.load(); jobs[jobs0].ok(); await c1;
  check('Grob zuerst: eine Zoomstufe gröber, gilt vorerst – aber nicht als fein', jobs[jobs0].o.zoom === 6 && g.current.coarse && g.covers() && !g.covers(q, true));
  g.coarseZoom = -1;
  const c2 = g.load(); jobs[jobs0 + 1].ok(); await c2;
  check('… danach fein', jobs[jobs0 + 1].o.zoom === 7 && !g.current.coarse && g.covers(q, true) && jobs[jobs0].nc.gone === 1);
}

// ---------- Modellraster: nur fehlende Gitterpunkte laden, Mindestabstand zwischen zwei Abfragen ----------
{
  const realFetch = globalThis.fetch, realTimeout = globalThis.setTimeout, asked = [], waits = [];
  globalThis.fetch = async (url) => {
    const q = new URL(url).searchParams, nums = (k) => q.get(k).split(',').map(Number), lats = nums('latitude');
    asked.push(lats.length);
    return new Response(JSON.stringify(mock.grid(lats, nums('longitude'))), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  // Mindestabstand (MODEL_MIN_INTERVAL_MS) nicht abwarten, nur festhalten
  globalThis.setTimeout = (fn, ms, ...a) => { const long = ms > MODEL_MIN_INTERVAL_MS / 2 && ms <= MODEL_MIN_INTERVAL_MS; if (long) waits.push(ms); return realTimeout(fn, long ? 0 : ms, ...a); };
  const view = { s: 51.5, w: 12, n: 53.5, e: 14.5 }, moved = { ...view, w: 12.5, e: 15 };
  const m = await modelFor(view, MODEL_GRID.maxPoints, 7), first = asked[0];
  check('Modellraster: ein Abruf für den ganzen Ausschnitt', asked.length === 1 && first === m.nx * m.ny && first <= MODEL_GRID.maxPoints * MODEL_GRID.slack && !waits.length, `${asked.join()} Punkte`);
  await modelFor(view, MODEL_GRID.maxPoints, 7);
  check('Modellraster: derselbe Ausschnitt ohne neue Abfrage', asked.length === 1);
  await modelFor(moved, MODEL_GRID.maxPoints, 7);
  check('Modellraster: Verschieben lädt nur neue Punkte, mit Mindestabstand', asked.length === 2 && asked[1] > 0 && asked[1] < 0.5 * first && waits.length === 1, `${asked[1]} neu, ${first} vorher`);
  await modelFor(view, MODEL_GRID.maxPoints, 7);
  check('Modellraster: Zurückschieben ohne neue Abfrage', asked.length === 2);
  globalThis.fetch = realFetch; globalThis.setTimeout = realTimeout;
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen des Radarzustands bestanden');
process.exit(fail ? 1 : 0);
