// Persistenter App-Zustand + einfacher Pub/Sub.
// Einstellungen, Orte und Favoriten liegen in localStorage (klein, sofort lesbar, auch für js/theme-boot.js).
// Große Daten (Vorhersagen, Hochrechnungen, Klima) liegen in IndexedDB: kein 5-MB-Limit, Schreiben blockiert
// die Oberfläche nicht. Ein Spiegel im Arbeitsspeicher hält das Lesen synchron; die App startet erst, wenn
// storeReady ihn gefüllt hat. Ohne IndexedDB (alter Browser, gesperrt, Tests in Node) bleibt alles in localStorage.
import { GPS_SAME_M } from './config/thresholds.js';
import { KEY_DECIMALS } from './config/sources.js';
import { DEFAULT_SETTINGS } from './config/display.js';
import { STORE, STORAGE_NS } from './config/tuning.js';
import { TIMEOUT_MS } from './config/timing.js';
import { coordKey } from './util.js';

/** km – mittlerer Erdradius (Abstand zweier Orte) */
const EARTH_RADIUS_KM = 6371;

const NS = STORAGE_NS;

/** Große Einträge: Datencache je Ort (c:…) mit Verzeichnis, Hochrechnungen, Klima, Favoriten-Wetter */
const BIG = new Set(['cacheIndex', 'cacheAt', 'rain', 'climate', 'favcur']);
const isBig = (key) => key.startsWith('c:') || BIG.has(key);
let db = null;              // offene IndexedDB, sonst null (dann localStorage)
const mirror = new Map();   // Schlüssel -> JSON-Text (wie in localStorage: jedes Lesen gibt eine frische Kopie)
const dirty = new Map();    // noch nicht geschriebene Änderungen (undefined = löschen)
let flushing = null, written = Promise.resolve();

function read(key, def) {
  try {
    const raw = db && isBig(key) ? mirror.get(key) : localStorage.getItem(NS + key);
    return raw == null ? def : JSON.parse(raw);
  } catch {
    return def;
  }
}
function write(key, val) {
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

/** Gesammelte Änderungen in einem Rutsch nach IndexedDB schreiben */
function flush() {
  const batch = [...dirty];
  dirty.clear();
  flushing = null;
  written = written.then(() => new Promise((done) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite'), os = tx.objectStore(STORE_NAME);
      for (const [k, v] of batch) if (v === undefined) os.delete(k); else os.put(v, k);
      tx.oncomplete = tx.onerror = tx.onabort = () => done();
    } catch { done(); }
  }));
  return written;
}
/** Wartet, bis alle Änderungen in IndexedDB stehen (vor dem Neuladen, in Tests) */
export const storeFlush = () => (flushing || Promise.resolve()).then(() => written);

const STORE_NAME = 'kv';
/** Öffnet IndexedDB, füllt den Spiegel und übernimmt einmalig die großen Einträge aus localStorage */
function openStore() {
  if (typeof indexedDB === 'undefined') return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    setTimeout(finish, TIMEOUT_MS.store); // hängt IndexedDB, startet die App mit localStorage
    let req;
    try { req = indexedDB.open(NS + 'daten', 1); } catch { finish(); return; }
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME);
    req.onerror = req.onblocked = finish;
    req.onsuccess = () => {
      const idb = req.result;
      if (done) { idb.close(); return; }
      let all;
      try {
        all = idb.transaction(STORE_NAME).objectStore(STORE_NAME).openCursor();
      } catch { idb.close(); finish(); return; }
      all.onerror = () => { idb.close(); finish(); };
      all.onsuccess = () => {
        const cur = all.result;
        if (cur) { if (typeof cur.value === 'string') mirror.set(cur.key, cur.value); cur.continue(); return; }
        if (done) { mirror.clear(); idb.close(); return; }
        db = idb;
        migrate();
        finish();
      };
    };
  });
}
/** Große Einträge aus localStorage übernehmen (frühere Versionen) und dort löschen, sobald sie in IndexedDB stehen */
function migrate() {
  const moved = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full?.startsWith(NS) || !isBig(full.slice(NS.length))) continue;
      const key = full.slice(NS.length);
      if (!mirror.has(key)) { mirror.set(key, localStorage.getItem(full)); dirty.set(key, mirror.get(key)); }
      moved.push(full);
    }
  } catch { return; }
  if (!moved.length) return;
  flush().then(() => { try { for (const k of moved) localStorage.removeItem(k); } catch { /* gesperrt */ } });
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
  listeners.get(evt)?.forEach((fn) => fn(data));
}

// ---------- Einstellungen ----------
let settings = { ...DEFAULT_SETTINGS, ...read('settings', {}) };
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

/** Abstand zweier Orte ({ lat, lon }) in km (Großkreis) */
export function distKm(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

let favorites = read('favorites', []);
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
export const lastGpsPlace = () => (selection?.type === 'gps' && selection.place) || read('gpsLast', null);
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
