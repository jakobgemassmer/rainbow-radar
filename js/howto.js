// „Gesten ausprobieren“ (Einstellungen): vier Übungen an echten Teilen der App – Stunde antippen, Kachel umdrehen,
// Kachel verschieben, auf die Karte tippen. Jede geschaffte bekommt einen Haken. Gezeigt wird das Wetter am gewählten Ort,
// verstellt wird dabei nichts: Wetterkopf, Kacheln und Karte haben hier ihren eigenen Stand.
import { createHero, fitHero } from './hero.js';
import { hourlyItems } from './ui-today.js';
import { tilesOf, setFlip } from './ui-tiles.js';
import { watchHold, wireDrag, rects, glide, DRAG } from './tiles-edit.js';
import { tileOf } from './tiles.js';
import { createRadarPlace } from './radar-place.js';
import { loadLeaflet } from './radar.js';
import { fitTiles } from './fit.js';
import { todayIndex } from './days.js';
import { MAP_BASE, OPEN_METEO } from './credits.js';
import { OSM_URL, OSM_MAX_ZOOM } from './config/sources.js';
import { RADAR_MAP as RM } from './config/display.js';
import { frozen } from './config/freeze.js';
import { uiIcon } from './icons.js';
import { placeKey } from './state.js';
import { $, $$, report } from './util.js';

/** Übungen: Kennung, Überschrift, Satz davor und danach (touch: mit dem Finger, sonst mit der Maus) */
const TASKS = [
  { id: 'hour', title: 'Tippe auf eine Stunde', text: 'Oben steht dann das Wetter zu dieser Zeit.', done: 'Geht auch: oben über das Wetter wischen.', doneMouse: 'Geht auch: oben über das Wetter ziehen.' },
  { id: 'flip', title: 'Tippe auf eine Kachel', text: 'Sie dreht sich um und zeigt den Verlauf.', done: 'Noch einmal antippen dreht sie zurück.' },
  { id: 'move', title: 'Halte eine Kachel gedrückt', text: 'Zieh sie dann auf die andere Seite.', done: 'In „Heute“ tippst du danach auf „Fertig“.' },
  { id: 'map', title: 'Tippe auf die Karte', text: 'Zum Beispiel neben deinen Ort.', done: 'Im Radar wechselst du mit dem Pfeil dorthin.' },
];
const MOVE_NOW = 'Zieh sie jetzt auf die andere Seite.';
/** Kacheln je Übung, die ersten beiden mit Werten zählen */
const FLIP = ['vis', 'aqi', 'humidity', 'uv', 'pressure'], MOVE = ['uv', 'precip', 'humidity', 'pressure'];
/** So weit bleibt der angetippte Punkt vom Rand der kleinen Karte (oben die Blase, in rem: Sie wächst mit der Schrift) */
const MAP_PAD = frozen({ side: 26, topRem: 7, bottom: 34 });

let get = () => null; // () => Daten der Ansichten (js/app.js: lastData)
let map = null, size = null; // Karte der Übung und ihr ResizeObserver
const done = new Set();

export function initHowto(data) { get = data; }
/** Seite neu geöffnet: von vorn */
export function startHowto() { done.clear(); }

/** Kennungen umbenennen: Dieselben Kacheln stehen auch in „Heute“ */
const own = (html) => html.replace(/\b(id|aria-labelledby)="/g, '$1="ue-').replace(/url\(#/g, 'url(#ue-');
const said = () => (done.size === TASKS.length ? 'Alles ausprobiert' : done.size ? `${done.size} von ${TASKS.length} ausprobiert` : 'Probiere es aus, du verstellst nichts.');

export function howtoHtml() {
  const ctx = get(), d = ctx?.today?.data;
  if (!d || !ctx.place) return '<div class="set"><div class="group"><div class="set-text"><p>Sobald die App das Wetter für einen Ort geladen hat, kannst du hier alles ausprobieren.</p></div></div></div>';
  const now = Math.floor(Date.now() / 1000), tiles = tilesOf(d, todayIndex(d, d.current.time), ctx, now);
  const touch = matchMedia('(any-pointer: coarse)').matches;
  const flips = FLIP.filter((id) => /class="flip/.test(tiles[id]?.(false) || '')).slice(0, 2), moves = MOVE.filter((id) => !flips.includes(id) && tiles[id]?.(false)).slice(0, 2);
  const grid = (ids, cls) => `<div class="tiles tiles-today ${cls}" style="--cols:2">${ids.map((id) => `<div class="tb" data-tile="${id}" style="--s:1">${own(tiles[id](false))}</div>`).join('')}</div>`;
  const what = {
    hour: `<div class="no-drag">${createHero().html(d, now).replace('aria-labelledby="today-title"', 'aria-label="Wetterkopf zum Ausprobieren"')}</div>
      <div class="card h24-card"><ol class="hourly" tabindex="0" aria-label="Stunden zum Ausprobieren, horizontal scrollbar">${hourlyItems(d, d.hourIndex, '')}</ol></div>`,
    flip: grid(flips, ''),
    move: `<div class="ue-move no-drag" tabindex="0" role="group" aria-label="Kacheln, mit der Eingabetaste verschiebbar machen">${grid(moves, '')}</div>`,
    map: '<div class="ue-map no-drag"><div class="ue-canvas" role="application" aria-label="Karte zum Ausprobieren"></div></div>',
  };
  return `<div class="ue"><p class="ue-said" role="status">${said()}</p><div class="ue-bar" aria-hidden="true"><i></i></div>
    ${TASKS.map((t) => `<section class="ue-task" data-task="${t.id}" aria-labelledby="ue-${t.id}">
      <header><span class="ue-ck" aria-hidden="true">${uiIcon('check')}</span><div><h3 id="ue-${t.id}">${t.title}<span class="sr-only ue-ok" hidden>, geschafft</span></h3>
        <p class="ue-txt"><span>${t.text}</span><span>${(!touch && t.doneMouse) || t.done}</span></p></div></header>
      ${what[t.id]}</section>`).join('')}</div>`;
}

export function wireHowto(body) {
  size?.disconnect();
  map?.remove();
  map = size = null;
  const root = $('.ue', body), ctx = get(), d = ctx?.today?.data;
  if (!root || !d) return;
  const now = Math.floor(Date.now() / 1000), task = (id) => $(`[data-task="${id}"]`, root);
  const paint = () => {
    $('.ue-said', root).textContent = said();
    $('.ue-bar i', root).style.width = `${(done.size / TASKS.length) * 100}%`;
    for (const t of TASKS) { task(t.id).classList.toggle('ok', done.has(t.id)); $('.ue-ok', task(t.id)).hidden = !done.has(t.id); }
  };
  const ok = (id) => { if (!done.has(id)) { done.add(id); paint(); } };
  paint();
  wireHour(task('hour'), d, now, () => ok('hour'));
  // Kachel umdrehen
  for (const f of $$('.flip', task('flip'))) setFlip(f, false);
  task('flip').addEventListener('click', (e) => {
    const f = e.target.closest('.flip-btn')?.parentElement;
    if (f) { setFlip(f, !f.classList.contains('on')); ok('flip'); }
  });
  wireMove(task('move'), () => ok('move'));
  wireMap($('.ue-map', root), ctx, () => ok('map')).catch(report);
  fitTiles(root);
}

function wireHour(el, d, now, ok) {
  const hero = createHero(), hours = $$('.hr-btn', el);
  let open = d.hourIndex;
  hero.watch(el, () => ({ d, now }), ok);
  fitHero(el);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-hour]');
    if (!b) return;
    open = open === +b.dataset.hour ? d.hourIndex : +b.dataset.hour;
    for (const x of hours) x.setAttribute('aria-pressed', String(+x.dataset.hour === open));
    hero.hold(el, d, now, open - d.hourIndex);
    if (open !== d.hourIndex) ok();
  });
}

/** Gedrückt halten: Die Kachel hebt sich ab und folgt gleich demselben Finger, die andere rückt nach */
function wireMove(el, ok) {
  const box = $('.ue-move', el), grid = $('.tiles', box), items = $$('.tb', box), order = items.map((e) => e.dataset.tile), first = order.join();
  for (const b of $$('.flip-btn', box)) b.remove();
  const move = (id, target) => { const at = order.indexOf(target); order.splice(order.indexOf(id), 1); order.splice(at, 0, id); };
  const placed = () => { if (order.join() !== first) { box.classList.add('ue-calm'); ok(); } };
  // Die gezogene Kachel schwebt über dem Blatt (im Inhalt würde sein Rand sie abschneiden), mit den Schriftgrößen dieser Seite
  const over = el.closest('.ue').cloneNode(false), float = Object.assign(document.createElement('div'), { className: 'tiles tiles-today ue-float' });
  over.setAttribute('aria-hidden', 'true');
  over.append(float);
  const host = { append: (ghost) => { over.style.cssText = el.closest('.ue').style.cssText; float.replaceChildren(ghost); el.closest('.sheet').append(over); } };
  let take = null;
  const start = () => {
    if (take) return;
    $('.ue-txt span', el).textContent = MOVE_NOW;
    box.removeAttribute('tabindex');
    for (const e of items) {
      e.classList.add('te-item');
      e.tabIndex = 0;
      e.setAttribute('role', 'group');
      e.setAttribute('aria-label', `${tileOf(e.dataset.tile).name}. Pfeiltasten verschieben`);
    }
    take = wireDrag(grid, { host, spans: () => order.map((id) => ({ id, span: 1 })), move, done: () => { over.remove(); placed(); }, scroll: () => {}, still: () => false });
  };
  watchHold(box, (id, x, y) => { start(); return take($(`[data-tile="${id}"]`, grid), x, y, true); });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === box) { e.preventDefault(); start(); items[0].focus({ preventScroll: true }); return; }
    const li = e.target.closest('.te-item'), id = li?.dataset.tile, dir = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key], target = order[order.indexOf(id) + dir];
    if (!dir || !target) return;
    e.preventDefault();
    const was = rects(grid, '.te-item'), other = $(`[data-tile="${target}"]`, grid);
    move(id, target);
    if (dir > 0) li.before(other); else li.after(other);
    glide(grid, '.te-item', was, DRAG.moveMs);
    placed();
  });
}

/** Kleine Karte wie im Radar: Der gewählte Ort steht schon darauf, Tippen öffnet die Blase mit dem Wetter dort */
async function wireMap(box, ctx, ok) {
  const { place } = ctx, canvas = $('.ue-canvas', box);
  let L;
  try { L = await loadLeaflet(); } catch { canvas.innerHTML = '<p>Die Karte lässt sich gerade nicht laden.</p>'; return; }
  if (!canvas.isConnected || map) return;
  // Sie lässt sich nicht verschieben oder zoomen: Darüber wischen rollt die Seite
  map = L.map(canvas, { center: [place.lat, place.lon], zoom: RM.zoom, zoomControl: false, dragging: false, touchZoom: false, doubleClickZoom: false,
    scrollWheelZoom: false, boxZoom: false, keyboard: false, trackResize: false, fadeAnimation: false, tapTolerance: RM.tapTolerance });
  map.attributionControl.setPrefix(false);
  L.tileLayer(OSM_URL, { maxZoom: OSM_MAX_ZOOM, className: 'base-tiles', attribution: `${MAP_BASE} · ${OPEN_METEO}` }).addTo(map);
  const pad = { ...MAP_PAD, top: MAP_PAD.topRem * parseFloat(getComputedStyle(document.documentElement).fontSize) };
  const shown = createRadarPlace({ map, L, tl: { frames: [], idx: 0, current: null }, root: box, pad, place: () => place, shown: (p) => (placeKey(p) === placeKey(place) ? { today: ctx.today, radar: ctx.rainState } : null), tz: () => ctx.today.data.tz,
    enabled: () => true, changed: () => { if (shown?.open) ok(); } });
  shown.draw();
  size = new ResizeObserver(() => { if (canvas.clientWidth) map?.invalidateSize({ animate: false }); });
  size.observe(canvas);
}
