// App-Update: Der Service Worker (sw.js) liefert die App aus seinem Speicher – der Start braucht kein Netz.
// Ob es eine neue Version gibt, fragt die App mit einer einzigen Anfrage nach: js/config/sources.js am Speicher
// vorbei laden (?probe) und APP_VERSION vergleichen. Gibt es eine neue, registriert sie sw.js?v=<neu>; dieser
// Worker lädt alle Dateien der neuen Version und wartet. Übernommen wird er, wenn die App gerade nicht bedient
// wird – gleich beim Start, solange noch nichts angetippt wurde, sonst beim nächsten Wechsel aus der App heraus –
// und die Seite lädt dann einmal neu. So laufen nie alte und neue Dateien gemischt.

import { APP_VERSION } from './config/sources.js';
import { TTL_MIN } from './config/timing.js';
import { MIN_MS } from './time.js';

let reg = null;
let registered = null;  // Version, mit der sw.js zuletzt registriert wurde
let used = false;       // seit dem Laden angetippt oder getippt: nicht mehr ungefragt neu laden
let lastCheck = 0;

const swUrl = (v) => `./sw.js?v=${encodeURIComponent(v)}`;

/** Wartende neue Version übernehmen lassen (sw.js: 'activate'); die Seite lädt dann neu (controllerchange) */
function activate() {
  reg?.waiting?.postMessage('activate');
}

function activateIfIdle() {
  if (!used || document.visibilityState === 'hidden') activate();
}

const versionOf = (w) => new URL(w.scriptURL).searchParams.get('v');

function watch(r) {
  if (reg === r) return;
  reg = r;
  r.addEventListener('updatefound', () => {
    const w = r.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && r.waiting === w) activateIfIdle(); });
  });
}

async function register(version) {
  if (registered === version) return;
  registered = version; // sofort merken: kein zweiter Aufruf, solange dieser läuft
  try {
    watch(await navigator.serviceWorker.register(swUrl(version), { updateViaCache: 'none' }));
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

/** Neue Version auf dem Server? Dann im Hintergrund laden (register) */
async function check() {
  lastCheck = Date.now();
  try {
    const { APP_VERSION: latest } = await import(`./config/sources.js?probe=${lastCheck}`);
    // neue Version laden; ist die Registrierung dieser Version beim Start gescheitert, sie nachholen.
    // Nichts, wenn die Version schon geladen wird oder wartet
    if (latest && latest !== APP_VERSION) await register(latest);
    else if (!registered) await register(APP_VERSION);
  } catch {
    /* offline, Server nicht erreichbar oder Registrierung gescheitert: beim nächsten Mal */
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
  for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, markUsed, { capture: true, passive: true, once: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') activate();
    else if (Date.now() - lastCheck > TTL_MIN.appUpdate * MIN_MS) check();
  });
  start().catch(() => {}).then(check);
}
