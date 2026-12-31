// Persistenter App-Zustand + einfacher Pub/Sub.
// Einstellungen, Orte und Favoriten liegen in localStorage (klein, sofort lesbar, auch für js/theme-boot.js).
// Große Daten (Vorhersagen, Hochrechnungen, Klima) liegen in IndexedDB: kein 5-MB-Limit, Schreiben blockiert
// die Oberfläche nicht. Ein Spiegel im Arbeitsspeicher hält das Lesen synchron; die App startet erst, wenn
// storeReady ihn gefüllt hat. Ohne IndexedDB (alter Browser, gesperrt, Tests in Node) bleibt alles in localStorage.
import { GPS_SAME_M } from './config/thresholds.js';
import { KEY_DECIMALS } from './config/sources.js';
import { DEFAULT_SETTINGS } from './config/display.js';
import { STORE, STORAGE_NS, CACHE_NS } from './config/tuning.js';
import { TIMEOUT_MS } from './config/timing.js';
import { distKm } from './math.js';
import { coordKey, report } from './util.js';

const NS = STORAGE_NS;

/** Große Einträge: Datencache je Ort (c:…) mit Verzeichnis, Zusatzdaten (x:…, js/place-cache.js), Hochrechnungen, Klima, Favoriten-Wetter */
const BIG = new Set(['cacheIndex', 'cacheAt', 'rain', 'climate', 'favcur']);
const isBig = (key) => /^[cx]:/.test(key) || BIG.has(key);
let db = null;              // offene IndexedDB, sonst null (dann localStorage)
const mirror = new Map();   // Schlüssel -> JSON-Text (wie in localStorage: jedes Lesen gibt eine frische Kopie)
const dirty = new Map();    // noch nicht geschriebene Änderungen (undefined = löschen)
let flushing = null, written = Promise.resolve();
let wiped = false;          // nach wipeDevice(): nichts mehr schreiben

/** Gleiche Form wie der Vorgabewert? (Objekt, Liste, Zahl …) – beschädigte Einträge sollen nichts zum Absturz bringen */
const sameShape = (v, def) => def == null || (typeof v === typeof def && v !== null && Array.isArray(v) === Array.isArray(def));
function read(key, def) {
  try {
    const raw = db && isBig(key) ? mirror.get(key) : localStorage.getItem(NS + key);
    if (raw == null) return def;
    const v = JSON.parse(raw);
    return sameShape(v, def) ? v : def;
  } catch {
    return def;
  }
}
function write(key, val) {
  if (wiped) return false;
  try {
    if (db && isBig(key)) {
      if (val === undefined) mirror.delete(key);
      else mirror.set(key, JSON.stringify(val));
      dirty.set(key, mirror.get(key));
      flushing ??= Promise.resolve().then(flush);
    } else if (val === undefined) localStorage.removeItem(NS + key);
    else localStorage.setItem(NS + key, JSON.stringify(val));
    return true;
  } catch {
    return false; // Speicher voll / privat – App läuft trotzdem weiter
  }
}

/** Ein Schreibvorgang; erfüllt mit true, wenn er in IndexedDB steht */
function put(batch) {
  return new Promise((done) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite'), os = tx.objectStore(STORE_NAME);
      for (const [k, v] of batch) if (v === undefined) os.delete(k); else os.put(v, k);
      tx.oncomplete = () => done(true);
      tx.onerror = tx.onabort = () => done(false);
    } catch { done(null); } // Verbindung geschlossen (Safari nach langer Pause, neue Version in anderem Tab)
  });
}
/** Gesammelte Änderungen in einem Rutsch nach IndexedDB schreiben; erfüllt mit true, wenn sie dort stehen */
function flush() {
  const batch = [...dirty];
  dirty.clear();
  flushing = null;
  written = written.then(async () => {
    const ok = await put(batch);
    if (ok !== null) return ok;
    // geschlossene Verbindung: einmal neu öffnen und wiederholen (der Spiegel hat alle Werte)
    const idb = await openDb();
    if (!idb) return false;
    db = idb;
    return (await put(batch)) === true;
  });
  return written;
}
/** Wartet, bis alle Änderungen in IndexedDB stehen (vor dem Neuladen, in Tests) */
export const storeFlush = () => (flushing || Promise.resolve()).then(() => written);

const STORE_NAME = 'kv';
/** Verbindung zur Datenbank öffnen (null bei Fehler oder nach TIMEOUT_MS.store) */
function openDb() {
  return new Promise((resolve) => {
    let done = false;
    const finish = (idb) => { if (done) { idb?.close(); return; } done = true; resolve(idb); };
    setTimeout(() => finish(null), TIMEOUT_MS.store); // hängt IndexedDB, bleibt es bei localStorage
    let req;
    try { req = indexedDB.open(NS + 'daten', 1); } catch { finish(null); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onerror = req.onblocked = () => finish(null);
    req.onsuccess = () => {
      const idb = req.result;
      // eine neuere Version der Datenbank (anderer Tab) braucht die Verbindung: freigeben, beim Schreiben neu öffnen
      idb.onversionchange = () => idb.close();
      finish(idb);
    };
  });
}
/** Alle Einträge lesen: Map Schlüssel -> JSON-Text, null bei Fehler */
function readAll(idb) {
  return new Promise((resolve) => {
    const out = new Map();
    let all;
    try { all = idb.transaction(STORE_NAME).objectStore(STORE_NAME).openCursor(); } catch { resolve(null); return; }
    all.onerror = () => resolve(null);
    all.onsuccess = () => {
      const cur = all.result;
      if (!cur) { resolve(out); return; }
      if (typeof cur.value === 'string') out.set(cur.key, cur.value);
      cur.continue();
    };
  });
}
/** Öffnet IndexedDB, füllt den Spiegel und übernimmt einmalig die großen Einträge aus localStorage */
async function openStore() {
  if (typeof indexedDB === 'undefined') return;
  const timeout = new Promise((r) => setTimeout(() => r(null), TIMEOUT_MS.store));
  const idb = await openDb();
  const all = idb && (await Promise.race([readAll(idb), timeout]));
  if (!all) { idb?.close(); return; } // hängt oder scheitert IndexedDB: diese Sitzung mit localStorage
  for (const [k, v] of all) mirror.set(k, v);
  db = idb;
  migrate();
  dropOrphans();
}
/**
 * Große Einträge aus localStorage übernehmen und dort löschen, sobald sie sicher in IndexedDB stehen. Sie stammen
 * aus einer früheren Version oder aus einer Sitzung, in der IndexedDB nicht bereit war – sind also neuer.
 */
function migrate() {
  const moved = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full?.startsWith(NS) || !isBig(full.slice(NS.length))) continue;
      const key = full.slice(NS.length);
      mirror.set(key, localStorage.getItem(full));
      dirty.set(key, mirror.get(key));
      moved.push(full);
    }
  } catch { return; }
  if (!moved.length) return;
  flush().then((ok) => { if (ok) try { for (const k of moved) localStorage.removeItem(k); } catch { /* gesperrt */ } });
}
/**
 * Einträge ohne Verzeichniseintrag löschen: Zwei offene Tabs führen je ein eigenes Verzeichnis (cacheIndex); was
 * dabei herausfällt, räumte sonst niemand mehr weg und der Speicher wüchse.
 */
function dropOrphans() {
  const idx = new Set(read('cacheIndex', []));
  for (const k of [...mirror.keys()]) if (k.startsWith('c:') && !idx.has(k.slice(2))) write(k, undefined);
}
/**
 * Alles löschen, was die App auf diesem Gerät gespeichert hat (Info → Datenschutz): Einstellungen und Favoriten
 * (localStorage), Datenspeicher (IndexedDB), App-Dateien und Radarbilder (Cache), Service Worker und die Anmeldung des Geräts. Danach lädt der Aufrufer neu.
 * Nur Eigenes: Andere Apps unter derselben Adresse (…github.io/andere-app/) teilen sich diesen Speicher und behalten ihre Daten.
 * Einzelne Fehler (gesperrt, nicht vorhanden) halten den Rest nicht auf.
 */
export async function wipeDevice() {
  wiped = true; // ab jetzt nichts mehr schreiben (laufende Abrufe würden sonst Einträge neu anlegen)
  try { db?.close(); } catch { /* schon zu */ }
  db = null; mirror.clear(); dirty.clear();
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(NS)) localStorage.removeItem(k); } catch { /* gesperrt */ }
  await new Promise((done) => {
    try { const r = indexedDB.deleteDatabase(NS + 'daten'); r.onsuccess = r.onerror = r.onblocked = () => done(); } catch { done(); }
  });
  try { await Promise.all((await caches.keys()).filter((k) => k.startsWith(CACHE_NS)).map((k) => caches.delete(k))); } catch { /* kein Cache */ }
  try {
    const own = new URL('./', location.href).href; // Geltungsbereich der eigenen sw.js (js/app-update.js)
    await Promise.all((await navigator.serviceWorker.getRegistrations()).filter((r) => r.scope === own).map((r) => r.unregister()));
  } catch { /* kein Service Worker */ }
  // Gerät abmelden: Server und Cookie (cloudflare/router.js). Offline bleibt es angemeldet
  try { await fetch('./zugang/abmelden', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch { /* offline */ }
}

/** Erfüllt, sobald der Datenspeicher bereit ist (nie abgelehnt: notfalls bleibt es bei localStorage) */
export const storeReady = openStore();

const listeners = new Map();
export function on(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt).delete(fn);
}
function emit(evt, data) {
  // ein fehlerhafter Empfänger hält die übrigen nicht auf
  listeners.get(evt)?.forEach((fn) => { try { fn(data); } catch (e) { report(e); } });
}

// ---------- Einstellungen ----------
// nur Werte in der Form der Vorgaben übernehmen (beschädigter Speicher, ältere Versionen)
let settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(read('settings', {}))
  .filter(([k, v]) => Object.hasOwn(DEFAULT_SETTINGS, k) && sameShape(v, DEFAULT_SETTINGS[k]))) };
export const getSettings = () => settings;
export function setSetting(key, value) {
  settings = { ...settings, [key]: value };
  write('settings', settings);
  emit('settings', settings);
}

// ---------- Orte ----------
// Ort: { id, name, admin, country, cc, lat, lon, tz }
// Auswahl: { type: 'place', place } | { type: 'gps', place|null }

export const placeKey = (p) => coordKey(p.lat, p.lon, KEY_DECIMALS.place);
/** Koordinate des eigenen Standorts, auf rund 100 m gerundet: Genauer braucht sie keine Vorhersage, und genauer verlässt sie das Gerät nicht */
export const gpsCoord = (v) => +(+v).toFixed(KEY_DECIMALS.place);
/** Gespeicherter Standort: Ältere App-Versionen behielten ihn genauer */
const gpsStored = (p) => ({ ...p, lat: gpsCoord(p.lat), lon: gpsCoord(p.lon) });

/** Ort aus dem Speicher brauchbar? (Koordinaten als Zahlen) */
const validPlace = (p) => !!p && typeof p === 'object' && Number.isFinite(p.lat) && Number.isFinite(p.lon);
let favorites = read('favorites', []).filter(validPlace);
export const getFavorites = () => favorites;
export const isFavorite = (p) => !!p && favorites.some((f) => placeKey(f) === placeKey(p));

export function addFavorite(p) {
  if (!p || isFavorite(p)) return;
  favorites = [...favorites, slim(p)];
  write('favorites', favorites);
  emit('favorites', favorites);
}
export function removeFavorite(p) {
  favorites = favorites.filter((f) => placeKey(f) !== placeKey(p));
  write('favorites', favorites);
  emit('favorites', favorites);
}
export function moveFavorite(from, to) {
  const n = favorites.length;
  if (!(from >= 0 && from < n && to >= 0 && to < n) || from === to) return;
  const arr = [...favorites];
  const [x] = arr.splice(from, 1);
  arr.splice(to, 0, x);
  favorites = arr;
  write('favorites', favorites);
  emit('favorites', favorites);
}

function slim(p) {
  const { id, name, admin, country, cc, lat, lon, tz } = p;
  return { id, name, admin, country, cc, lat: +lat, lon: +lon, tz };
}

let selection = read('selection', null);
if (selection && (typeof selection !== 'object' || (selection.place != null && !validPlace(selection.place))
  || (selection.type === 'place' && !selection.place))) selection = null;
if (selection?.type === 'gps' && selection.place) selection.place = gpsStored(selection.place);
export const getSelection = () => selection;
export function selectPlace(p) {
  selection = { type: 'place', place: slim(p) };
  write('selection', selection);
  emit('selection', selection);
}
export function selectGps(place = null) {
  selection = { type: 'gps', place: place ? slim(place) : selection?.type === 'gps' ? selection.place : null };
  write('selection', selection);
  if (place) write('gpsLast', selection.place);
  emit('selection', selection);
}
/** Aktualisiert GPS-Koordinaten/Name ohne Auswahl-Event-Kaskade zu verlieren */
export function updateGpsPlace(place) {
  if (selection?.type !== 'gps') return;
  selection = { type: 'gps', place: slim(place) };
  write('selection', selection);
  write('gpsLast', selection.place);
  emit('selection', selection);
}

/**
 * GPS-Ort zu einer neuen Position. Innerhalb von GPS_SAME_M (js/config/thresholds.js) bleibt der bisherige Ort mit seinen Koordinaten
 * der Bezugspunkt: placeKey ändert sich nicht, also wird nichts neu geladen (GPS-/WLAN-Ortung zittert um
 * 10–100 m, und schon das Umspringen der 3. Nachkommastelle hieße sonst: Vorhersage, Luft, Radar und Klima
 * neu). Der Bezugspunkt wandert nicht mit, kleine Abweichungen summieren sich also nicht auf.
 * @returns {{ place, moved: boolean }}
 */
export function gpsPlace(prev, lat, lon, sameM = GPS_SAME_M) {
  const moved = !prev || !(distKm(prev, { lat, lon }) * 1000 <= sameM);
  return moved
    ? { moved, place: { id: 'gps', name: '', admin: '', country: '', cc: '', lat, lon } }
    : { moved, place: { ...prev, id: 'gps' } };
}
/** Letzter GPS-Ort, auch wenn inzwischen ein anderer Ort gewählt ist (Bezugspunkt gegen GPS-Zittern) */
export const lastGpsPlace = () => {
  if (selection?.type === 'gps' && selection.place) return selection.place;
  const p = read('gpsLast', null);
  return validPlace(p) ? gpsStored(p) : null;
};
export const currentPlace = () => selection?.place || null;

// ---------- Daten-Cache (Vorhersagen) ----------
// je Ort Vorhersage, Modellvergleich und Luftdaten: Platz für alle Favoriten (sie werden im Hintergrund
// vorgeladen), den gewählten Ort und einen gerade gesuchten (js/config/tuning.js: STORE)
const cacheMax = () => STORE.perPlace * Math.max(STORE.minPlaces, favorites.length + STORE.extraPlaces);
export function cacheGet(key) {
  return read('c:' + key, null);
}
/** Abrufzeit (fetchedAt) eines gespeicherten Eintrags, ohne den Eintrag selbst zu lesen; undefined, wenn unbekannt */
export const cacheStamp = (key) => read('cacheAt', {})[key];
export function cachePut(key, value) {
  const idx = read('cacheIndex', []).filter((k) => k !== key);
  idx.unshift(key);
  while (idx.length > cacheMax()) write('c:' + idx.pop(), undefined);
  // Speicher voll: den jeweils ältesten Eintrag räumen, bis der neue passt
  let ok = write('c:' + key, value);
  while (!ok && idx.length > 1) {
    write('c:' + idx.pop(), undefined);
    ok = write('c:' + key, value);
  }
  const kept = ok ? idx : idx.slice(1);
  write('cacheIndex', kept);
  const at = read('cacheAt', {});
  if (ok) at[key] = value.fetchedAt;
  write('cacheAt', Object.fromEntries(kept.filter((k) => at[k] != null).map((k) => [k, at[k]])));
}

export const storage = { read, write };
