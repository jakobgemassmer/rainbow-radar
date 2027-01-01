// App-Update: Der Service Worker (sw.js) liefert die App aus seinem Speicher – der Start braucht kein Netz.
// Ob es eine neue Version gibt, fragt die App mit einer einzigen Anfrage nach: js/config/sources.js am Speicher
// vorbei laden (?probe) und APP_VERSION vergleichen. Gibt es eine neue, registriert sie sw.js?v=<neu>; dieser
// Worker lädt alle Dateien der neuen Version und wartet. Übernommen wird er, wenn die App gerade nicht bedient
// wird – gleich beim Start oder bei der Rückkehr nach längerer Zeit, solange noch nichts angetippt wurde, sonst beim
// nächsten Wechsel aus der App heraus –
// und die Seite lädt dann einmal neu. So laufen nie alte und neue Dateien gemischt.
// Ist die Version gleich, fragt die App nach einer geänderten sw.js (tools/build-site.mjs: Kennung des Inhalts). Der Browser täte das
// auch, aber erst Sekunden später oder wenn der Worker zur Ruhe kommt.

import { APP_VERSION } from './config/sources.js';
import { CACHE_NS } from './config/tuning.js';
import { SW_ACTIVATE_RETRY_MS, SW_ACTIVATE_TRIES, TTL_MIN } from './config/timing.js';
import { MIN_MS } from './time.js';

let reg = null;
let registered = null;  // Version, mit der sw.js zuletzt registriert wurde
let used = false;       // seit dem Laden oder der Rückkehr (mit Versions-Abfrage) angetippt oder getippt: nicht mehr ungefragt neu laden
let lastCheck = 0;
let justLoaded = false; // sw.js kam gerade erst vom Server (register)
let retry = 0;          // erneute Bitte um Übernahme (activate)
let asked = null;       // Worker, der gebeten wird …
let tries = 0;          // … und wie oft schon vergeblich (zählt weiter, wenn die App zwischendurch neu bittet)

const RELOAD_KEY = 'rr:update-reload'; // sessionStorage: Version, für die schon neu geladen wurde
const swUrl = (v) => `./sw.js?v=${encodeURIComponent(v)}`;

const idle = () => !used || document.visibilityState === 'hidden';

/**
 * Wartende neue Version übernehmen lassen (sw.js: 'activate'); die Seite lädt dann neu (controllerchange).
 * Startet die alte Version dabei für Anfragen der Seite neu, wechselt Chrome erst, nachdem sie wieder ein Ereignis
 * abgearbeitet hat – kommt keins, bleibt die neue liegen. Darum, solange die App nicht bedient wird: der alten eine
 * Nachricht schicken (sw.js ignoriert sie) und erneut bitten. Manchmal bleibt der Wechsel trotzdem hängen: Dann hilft
 * einmal neu laden (reloadOnce); beim Seitenwechsel gibt Chrome die alte Version frei
 */
function activate(w = reg?.waiting) {
  if (!w) return;
  if (asked !== w) { asked = w; tries = 0; }
  w.postMessage('activate');
  clearTimeout(retry);
  retry = setTimeout(() => {
    if (reg?.waiting !== w || !idle()) return;
    if (++tries >= SW_ACTIVATE_TRIES && reloadOnce(versionOf(w))) return;
    navigator.serviceWorker.controller?.postMessage('nudge');
    activate(w);
  }, SW_ACTIVATE_RETRY_MS);
}

/** Neu laden, je neuer Version höchstens einmal in dieser Sitzung (keine Schleife); false: schon versucht */
function reloadOnce(version) {
  try {
    if (sessionStorage.getItem(RELOAD_KEY) === version) return false;
    sessionStorage.setItem(RELOAD_KEY, version);
  } catch { return false; } // kein Speicher: lieber warten als womöglich endlos neu laden
  location.reload();
  return true;
}

function activateIfIdle(w) {
  if (idle()) activate(w);
}

const versionOf = (w) => new URL(w.scriptURL).searchParams.get('v');

function watch(r) {
  if (reg === r) return;
  reg = r;
  const follow = () => {
    const w = r.installing;
    // „installed“ heißt wartend; r.waiting ist dann in Chromium nicht immer schon gesetzt – also w selbst nehmen
    w?.addEventListener('statechange', () => { if (w.state === 'installed') activateIfIdle(w); });
  };
  r.addEventListener('updatefound', follow);
  // Hat der Browser die neue sw.js schon selbst gefunden, kommt updatefound nicht mehr
  if (r.active) follow();
}

async function register(version) {
  if (registered === version) return;
  registered = version; // sofort merken: kein zweiter Aufruf, solange dieser läuft
  try {
    watch(await navigator.serviceWorker.register(swUrl(version), { updateViaCache: 'none' }));
    justLoaded = true;
  } catch (e) {
    if (registered === version) registered = null; // fehlgeschlagen: beim nächsten check() erneut versuchen
    throw e;
  }
}

/** Beim Start: wartet schon eine neue Version, sie übernehmen; sonst sw.js für diese Version registrieren */
async function start() {
  const r = await navigator.serviceWorker.getRegistration();
  const newest = r && (r.waiting || r.installing || r.active);
  if (newest) {
    watch(r);
    registered = versionOf(newest);
    if (r.waiting) activateIfIdle();
  }
  if (!r?.waiting && registered !== APP_VERSION) await register(APP_VERSION);
}

/**
 * Einladung gesperrt oder abgelaufen (cloudflare/router.js)? Die App liefe sonst aus ihrem Speicher weiter: App-Dateien und
 * Service Worker entfernen und neu laden, dann kommt die Startseite. Favoriten und Einstellungen bleiben für eine neue Einladung
 */
async function leaveIfLocked() {
  const res = await fetch(`./zugang/status?probe=${Date.now()}`, { cache: 'no-store' });
  if (res.ok || !(await res.json()).gesperrt) return;
  for (const k of await caches.keys()) if (k.startsWith(`${CACHE_NS}shell-`)) await caches.delete(k);
  await (await navigator.serviceWorker.getRegistration())?.unregister();
  reloadOnce('gesperrt');
}

/** Neue Version oder dieselbe mit neuem Inhalt auf dem Server? Dann im Hintergrund laden */
async function check() {
  lastCheck = Date.now();
  try {
    const probe = `./config/sources.js?probe=${lastCheck}`; // eigene Datei, auch in der gebündelten Seite (tools/build-site.mjs)
    const { APP_VERSION: latest } = await import(probe);
    // neue Version laden; ist die Registrierung dieser Version beim Start gescheitert, sie nachholen.
    // Nichts, wenn die Version schon geladen wird oder wartet
    if (latest && latest !== APP_VERSION) await register(latest);
    else if (!registered) await register(APP_VERSION);
    else if (!justLoaded) await reg?.update();
    justLoaded = false;
  } catch {
    // offline, Server nicht erreichbar oder Registrierung gescheitert: beim nächsten Mal. Oder der Zugang gilt nicht mehr
    await leaveIfLocked().catch(() => {});
  }
}

export function initAppUpdate() {
  const sw = navigator.serviceWorker;
  if (!sw) return;
  // Die erste Installation übernimmt die Seite ohne Neuladen (sie kam schon vom Server). Jeder weitere Wechsel
  // heißt: neue Version – einmal neu laden. Auch in der ersten Sitzung, wenn die neue Version erscheint,
  // nachdem die erste Installation die Seite übernommen hat
  let controlled = !!sw.controller;
  sw.addEventListener('controllerchange', () => {
    if (controlled) location.reload();
    controlled = true;
  });
  const markUsed = () => { used = true; };
  for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, markUsed, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') activate();
    else if (Date.now() - lastCheck > TTL_MIN.appUpdate * MIN_MS) {
      // Rückkehr nach längerer Zeit gilt wie ein Start: Was vorher angetippt wurde, hält die neue Version nicht mehr auf
      used = false;
      activateIfIdle();
      check();
    }
  });
  start().catch(() => {}).then(check);
}
