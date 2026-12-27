// Breites Fenster (Tablet quer, Computer): Seitenleiste statt Tableiste, Übersicht und mehrspaltige Ansichten. Hier liegt nur, ob
// das Fenster breit ist (css/app.css nutzt dieselbe Grenze über die Klasse „wide“ am <html>), und die Spaltenzahlen.
import { reducedMotion } from './util.js';
import { frozen } from './config/freeze.js';

/** px – ab dieser Fensterbreite */
const WIDE_FROM = 1000;
/** px – ab dieser Fensterbreite drei Kacheln nebeneinander (im breiten Fenster zwei je Spalte) */
const THREE_FROM = 720;

const media = (px) => (typeof matchMedia === 'function' ? matchMedia(`(min-width: ${px}px)`) : { matches: false, addEventListener() {} });
const mq = media(WIDE_FROM), mq3 = media(THREE_FROM);
export const isWide = () => mq.matches;
/** Spalten des Kachelrasters */
export const tileCols = () => (mq3.matches && !mq.matches ? 3 : 2);
/** Platz für breite Bilder in Kacheln (Tablet, Computer) */
export const isRoomy = () => mq3.matches;
export const onTileCols = (fn) => mq3.addEventListener('change', fn);
/** fn(breit) bei jedem Wechsel; setzt die Klasse gleich */
export function initWide(fn) {
  const set = () => document.documentElement.classList.toggle('wide', mq.matches);
  set();
  mq.addEventListener('change', () => { set(); fn(mq.matches); });
}

// ---------- Sehr große Schrift ----------
/** Ab 150 % Schriftgröße (px am <html>), oder wenn der Browserzoom ein Handy schmaler macht als das kleinste Gerät */
const BIG_FROM = { rem: 24, narrow: 300 };
/** Klasse „big-text“ am <html>: Kopf und Zeilen stehen untereinander (css/app.css). fn() bei jedem Wechsel */
export function initBigText(fn) {
  const html = document.documentElement, probe = document.createElement('i');
  probe.style.cssText = 'position:absolute;width:1rem;height:0;visibility:hidden';
  probe.setAttribute('aria-hidden', 'true');
  document.body.append(probe);
  const set = () => {
    const big = parseFloat(getComputedStyle(html).fontSize) >= BIG_FROM.rem || window.innerWidth < BIG_FROM.narrow;
    return html.classList.contains('big-text') !== big && (html.classList.toggle('big-text', big), true);
  };
  const check = () => { if (set()) fn(); };
  set();
  new ResizeObserver(check).observe(probe); // Schriftgröße im System geändert
  window.addEventListener('resize', check);
}

// ---------- Freie Höhe füllen ----------
/** Was unter dem Inhalt frei bliebe, bekommen Wetterkopf bzw. Regenbalken (Anteil top) und das Diagramm: höchstens so viele px */
const GROW = frozen({ heute: { top: 0.3, maxTop: 60, max: 260 }, uebersicht: { top: 0.4, maxTop: 160, max: 320 }, vorschau: { top: 0, maxTop: 0, max: 320 }, klima: { top: 0, maxTop: 0, max: 320 } });
/** Ansicht name (root) im breiten Fenster so hoch wie das Fenster machen, wenn sie niedriger ist: --grow-top und --grow (css/app.css) */
export function fillView(root, name) {
  const set = (top, chart) => { root.style.setProperty('--grow-top', `${top}px`); root.style.setProperty('--grow', `${chart}px`); };
  const g = GROW[name], detail = root.querySelector('#hour-detail:not([hidden])'), y = window.scrollY;
  if (!g || !mq.matches || root.hidden) { set(0, 0); return; }
  // gemessen wird ohne die aufgeklappte Stunde: Sie verlängert die Seite, statt das Diagramm zu stauchen
  if (detail) detail.hidden = true;
  set(0, 0);
  const room = () => Math.max(0, Math.floor(window.innerHeight - root.getBoundingClientRect().bottom - window.scrollY));
  const free = room(), top = Math.min(g.maxTop, Math.round(free * g.top)), chart = Math.min(g.max, free - top);
  set(top, chart);
  // Klima: War die Tabelle daneben höher, hat das Diagramm erst zu ihr aufgeschlossen, und es bleibt noch etwas frei
  const rest = room();
  if (rest && chart < g.max) set(top, Math.min(g.max, chart + rest));
  if (detail) detail.hidden = false;
  if (window.scrollY !== y) window.scrollTo(0, y);
}

// ---------- Radarkarte in der Übersicht ----------
// Es ist dieselbe Karte wie in der Ansicht „Radar“: In der Übersicht liegt sie über ihrem Platz (#radar-slot), beim Vergrößern
// wächst sie von dort auf die ganze Fläche und schrumpft beim Schließen zurück.
const GROW_MS = 460, GROW_Z = 25; // über der Seitenleiste
const radar = () => document.querySelector('#view-radar .radar');

/** Karte auf ihren Platz in der Übersicht legen (nach jedem Zeichnen und bei neuer Fenstergröße) */
export function placeCard() {
  const el = radar(), slot = document.querySelector('#radar-slot');
  if (!el || !document.documentElement.classList.contains('radar-card')) return;
  el.classList.toggle('no-slot', !slot);
  if (!slot) return;
  const r = slot.getBoundingClientRect();
  for (const [k, v] of Object.entries({ left: r.left + window.scrollX, top: r.top + window.scrollY, width: r.width, height: r.height })) el.style[k] = `${v}px`;
}

/** on: Karte in der Übersicht, sonst ganze Fläche; grow: Übergang zwischen beiden zeigen */
export function radarCard(on, grow = false) {
  const el = radar(), html = document.documentElement, a = el.getBoundingClientRect();
  html.classList.toggle('radar-card', on);
  if (on) placeCard(); else { el.classList.remove('no-slot'); for (const k of ['left', 'top', 'width', 'height']) el.style[k] = ''; }
  const b = el.getBoundingClientRect(), [dx, dy] = on ? [window.scrollX, window.scrollY] : [0, 0];
  if (!grow || reducedMotion() || !a.width || !b.width) return;
  const at = (r, radius) => ({ left: `${r.left + dx}px`, top: `${r.top + dy}px`, width: `${r.width}px`, height: `${r.height}px`, borderRadius: radius, zIndex: GROW_Z });
  const [ra, rb] = on ? ['0px', '14px'] : ['14px', '0px'];
  el.animate([at(a, ra), at(b, rb)], { duration: GROW_MS, easing: 'cubic-bezier(.35, .05, .2, 1)' });
}
