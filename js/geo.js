// Aktueller Standort: Position holen, Ort wählen, Fehler verständlich melden.
import * as S from './state.js';
import { reverseGeocode } from './api.js';
import { renderGps, setGpsMessage } from './ui-places.js';
import { toast } from './util.js';
import { GEO_MS } from './config/timing.js';
import { TOAST_MS } from './config/display.js';
import { GEO_ERROR } from './config/sources.js';

let app = null;
let busy = false;

/** a: { render(), showToday(), placesOpen(), note(Text): beim ersten Start im Blatt zeigen, sonst false } – js/app.js */
export function initGeo(a) { app = a; }
/** Läuft gerade eine Standortbestimmung? */
export const gpsBusy = () => busy;

const GEO_MSG = {
  blocked: 'Rainbow Radar darf deinen Standort nicht abfragen. Erlaube ihn im Browser in den Einstellungen dieser Seite (Symbol neben der Adresse) oder suche deinen Ort.',
  blockedIos: 'Dein Gerät gibt den Standort nicht frei. So geht es: In den Einstellungen unter „Datenschutz & Sicherheit“ die Ortungsdienste einschalten, dort „Safari-Websites“ auf „Beim Verwenden der App“ stellen und Rainbow Radar neu öffnen. Oder suche einfach deinen Ort.',
  deviceOff: 'Der Standort ist am Gerät ausgeschaltet. Schalte Standort/GPS in den Schnelleinstellungen ein und tippe erneut auf „Aktueller Standort".',
  unavailable: 'Der Standort konnte nicht bestimmt werden. Ist Standort/GPS am Gerät eingeschaltet?',
  timeout: 'Die Standortbestimmung hat zu lange gedauert. Ist Standort/GPS am Gerät eingeschaltet? Bitte erneut versuchen.',
};

const geoPermission = async () => {
  try { return (await navigator.permissions?.query({ name: 'geolocation' }))?.state || 'unknown'; }
  catch { return 'unknown'; }
};

/** Position holen: erst schnell (Netz/Cache), bei Timeout/Fehler einmal mit GPS (hohe Genauigkeit). */
function getPosition() {
  const once = (opts) => new Promise((res, rej) => {
    // ohne Antwort des Browsers (siehe GEO_MS.answer) wie eine Zeitüberschreitung behandeln
    const t = setTimeout(() => rej({ code: GEO_ERROR.timeout }), opts.timeout + GEO_MS.answer);
    navigator.geolocation.getCurrentPosition((p) => { clearTimeout(t); res(p); }, (e) => { clearTimeout(t); rej(e); }, opts);
  });
  return once({ enableHighAccuracy: false, timeout: GEO_MS.quick, maximumAge: GEO_MS.maxAge }).catch(async (err) => {
    // Chrome/Android meldet "verweigert" auch, wenn nur der Geräte-Standort aus ist –
    // dann (und bei Timeout/Fehler) einmal mit GPS erneut versuchen. Echte Ablehnung: sofort aufgeben.
    if (err.code === GEO_ERROR.denied && (await geoPermission()) !== 'granted') throw err;
    return once({ enableHighAccuracy: true, timeout: GEO_MS.precise, maximumAge: 0 });
  });
}

/** Standort bestimmen und als Ort wählen */
export function locate({ userInitiated = true } = {}) {
  setGpsMessage('');
  app.note('');
  if (!('geolocation' in navigator) || !window.isSecureContext) {
    setGpsMessage('Dein Browser unterstützt keine Standortbestimmung (oder die Seite ist nicht per HTTPS geladen).');
    return;
  }
  if (busy) return;
  busy = true;
  renderGps();
  app.render();
  getPosition().then(
    async (pos) => {
      busy = false;
      const lat = S.gpsCoord(pos.coords.latitude), lon = S.gpsCoord(pos.coords.longitude);
      // innerhalb von GPS_SAME_M (js/config/thresholds.js) bleibt der bisherige GPS-Ort (gleiche Daten, kein Neuladen)
      const { place, moved } = S.gpsPlace(S.lastGpsPlace(), lat, lon);
      if (S.getSelection()?.type !== 'gps') S.selectGps(place);
      else if (moved) S.updateGpsPlace(place);
      else app.render(); // Ort unverändert: kein Auswahl-Ereignis, nur die Ladeanzeige beenden
      if (userInitiated) app.showToday();
      renderGps();
      if (moved || !place.name) {
        const info = await reverseGeocode(lat, lon);
        const cur = S.getSelection();
        if (info && cur?.type === 'gps' && S.placeKey(cur.place) === S.placeKey(place)) {
          S.updateGpsPlace({ ...place, ...info });
          renderGps();
        }
      }
    },
    async (err) => {
      busy = false;
      renderGps();
      app.render();
      let msg, blocked = false;
      if (err.code === GEO_ERROR.denied) {
        // "verweigert" trotz erteilter Berechtigung => Ortungsdienst des Geräts ist aus
        const perm = await geoPermission();
        blocked = perm !== 'granted';
        msg = !blocked ? GEO_MSG.deviceOff : 'standalone' in navigator && navigator.maxTouchPoints > 0 ? GEO_MSG.blockedIos : GEO_MSG.blocked;
      } else {
        msg = err.code === GEO_ERROR.timeout ? GEO_MSG.timeout : GEO_MSG.unavailable;
      }
      setGpsMessage(msg);
      if (app.note(msg)) return;
      // die Anleitung braucht Zeit: bleibt stehen, bis sie jemand schließt
      if (!userInitiated || !app.placesOpen()) toast(msg, blocked ? { action: 'OK', duration: 0 } : { duration: TOAST_MS.geoError });
    },
  );
}

/** Beim Start: nur wenn zuletzt "Aktueller Standort" gewählt war, neu bestimmen. */
export async function relocateOnStart() {
  try {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    if (p && p.state === 'denied') {
      toast('Standortzugriff ist blockiert – zeige den zuletzt bekannten Standort.', { duration: TOAST_MS.geoBlocked });
      return;
    }
  } catch { /* Permissions-API fehlt (ältere Safari): einfach versuchen */ }
  locate({ userInitiated: false });
}
