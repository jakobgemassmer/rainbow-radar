// Startsicherung: Startet die installierte App nicht (Fehler in einer veröffentlichten Version, beschädigter Speicher),
// sucht auch niemand mehr nach einer neuen Version – das macht sonst die App selbst (js/app-update.js) –, und sie bliebe
// für immer leer. Darum prüft dieses kleine Skript von außen, ob die App läuft (Klasse „ready“ am <html>). Wenn nicht, holt es
// die Dateien der veröffentlichten Version frisch vom Server und lädt einmal neu. Einstellungen und Favoriten bleiben.
// Klassisches Skript ohne Importe: Es läuft auch, wenn die Module der App nicht laden.
const WAIT_MS = 8000;        // so lange darf der Start dauern …
const AFTER_ERROR_MS = 1000; // … nach einem Fehler nur noch so lange
const ASK_MS = 1000;         // neue Version um Übernahme bitten: Abstand …
const ASKS = 5;              // … und Anzahl, dann trotzdem neu laden

(function () {
  const TRIED = 'rr:start-repair'; // sessionStorage: Version, die in dieser Sitzung schon frisch geholt wurde (keine Schleife)
  const sw = navigator.serviceWorker;
  const root = document.documentElement;
  const started = () => root.classList.contains('ready');
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  let running = false;

  /** Dateien der installierten Version have frisch laden (alle oder keine), z. B. wenn der Speicher beschädigt ist */
  async function refresh(have) {
    const files = [...self.RR_FILES.more, ...self.RR_FILES.start].map((f) => './' + f);
    const fresh = await Promise.all(files.map((f) => fetch(`${f}?probe=${Date.now()}`, { cache: 'reload' }))); // ?probe: am Speicher vorbei (sw.js)
    if (fresh.some((r) => !r.ok)) throw new Error('Dateien nicht vollständig');
    const cache = await caches.open(`rr-shell-v${have}`); // Name wie in sw.js
    await Promise.all(files.map((f, i) => cache.put(f, fresh[i])));
  }

  /** Neue Version laden und übernehmen lassen (sw.js: 'activate') */
  async function install(version) {
    const reg = await sw.register(`./sw.js?v=${encodeURIComponent(version)}`);
    const w = reg.installing || reg.waiting;
    if (!w) return;
    while (w.state === 'installing') await new Promise((done) => w.addEventListener('statechange', done, { once: true }));
    if (w.state === 'redundant') throw new Error('Neue Version nicht geladen');
    for (let i = 0; i < ASKS && w.state === 'installed'; i++) { w.postMessage('activate'); await wait(ASK_MS); }
  }

  async function repair() {
    // ohne Service Worker kommt die Seite ohnehin vom Server (und braucht im langsamen Netz auch länger)
    if (running || started() || !sw?.controller) return;
    running = true;
    try {
      const res = await fetch(`js/config/sources.js?probe=${Date.now()}`, { cache: 'no-store' });
      const latest = /APP_VERSION\s*=\s*["']([^"']+)["']/.exec(await res.text())[1];
      if (sessionStorage.getItem(TRIED) === latest) throw new Error('Schon versucht');
      sessionStorage.setItem(TRIED, latest);
      const have = new URL(sw.controller.scriptURL).searchParams.get('v');
      await (latest === have ? refresh(have) : install(latest));
      if (!started()) location.reload();
    } catch {
      if (!started()) showHelp(); // offline, Server nicht erreichbar oder auch frisch geladen kein Start
    }
  }

  function showHelp() {
    const p = Object.assign(document.createElement('p'), { className: 'noscript', textContent: 'Rainbow Radar startet gerade nicht. ' });
    p.setAttribute('role', 'alert');
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-primary', textContent: 'Erneut versuchen' });
    b.addEventListener('click', () => { try { sessionStorage.removeItem(TRIED); } catch { /* gesperrt */ } location.reload(); });
    p.append(document.createElement('br'), b);
    document.getElementById('main').prepend(p);
    // startet die App doch noch (sehr langsames Gerät), verschwindet der Hinweis
    new MutationObserver((_, o) => { if (started()) { p.remove(); o.disconnect(); } }).observe(root, { attributeFilter: ['class'] });
  }

  setTimeout(repair, WAIT_MS);
  for (const type of ['error', 'unhandledrejection']) window.addEventListener(type, () => { if (!started()) setTimeout(repair, AFTER_ERROR_MS); }, { once: true });
})();
