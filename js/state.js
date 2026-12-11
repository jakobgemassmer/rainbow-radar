// Persistenter App-Zustand in localStorage + einfacher Pub/Sub.

const NS = 'rr:v1:';
const DEFAULT_SETTINGS = { temp: 'c', wind: 'kmh', pressure: 'hpa', precip: 'mm', theme: 'auto', pollen: ['grass', 'birch', 'alder'] };

function read(key, def) {
  try {
    const raw = localStorage.getItem(NS + key);
    return raw == null ? def : JSON.parse(raw);
  } catch {
    return def;
  }
}
function write(key, val) {
  try {
    if (val === undefined) localStorage.removeItem(NS + key);
    else localStorage.setItem(NS + key, JSON.stringify(val));
    return true;
  } catch {
    return false; // Speicher voll / privat – App läuft trotzdem weiter
  }
}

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

export const placeKey = (p) => `${(+p.lat).toFixed(3)},${(+p.lon).toFixed(3)}`;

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
  emit('selection', selection);
}
/** Aktualisiert GPS-Koordinaten/Name ohne Auswahl-Event-Kaskade zu verlieren */
export function updateGpsPlace(place) {
  if (selection?.type !== 'gps') return;
  selection = { type: 'gps', place: slim(place) };
  write('selection', selection);
  emit('selection', selection);
}
export const currentPlace = () => selection?.place || null;

// ---------- Daten-Cache (Vorhersagen) ----------
// je Ort Vorhersage, Modellvergleich und Luftdaten (zusammen etwa 80 KB): Platz für alle Favoriten
// (sie werden im Hintergrund vorgeladen), den gewählten Ort und einen gerade gesuchten
const cacheMax = () => 3 * Math.max(3, favorites.length + 2);
export function cacheGet(key) {
  return read('c:' + key, null);
}
export function cachePut(key, value) {
  const idx = read('cacheIndex', []).filter((k) => k !== key);
  idx.unshift(key);
  while (idx.length > cacheMax()) write('c:' + idx.pop(), undefined);
  write('cacheIndex', idx);
  if (!write('c:' + key, value)) {
    // Quota: alles außer diesem Eintrag räumen und erneut versuchen
    idx.slice(1).forEach((k) => write('c:' + k, undefined));
    write('cacheIndex', [key]);
    write('c:' + key, value);
  }
}

export const storage = { read, write };
