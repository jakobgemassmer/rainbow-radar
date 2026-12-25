// „Heute anpassen“: Kacheln ziehen, ausblenden und wieder einblenden. Hinein führen Gedrückthalten einer Kachel und der Knopf
// „Kacheln anpassen“; die Kacheln stehen dann klein und wackeln leicht. Ordnung und Auswahl speichert js/tiles.js.
// Dazu der Hinweis auf diese Funktion, einmal je Kanal (Testversion, fertige Version).
import { uiIcon } from './icons.js';
import { esc, reducedMotion } from './util.js';
import { storage } from './state.js';
import { afterSplash } from './stage.js';
import { readTiles, saveTiles, tileOf, tileSpans } from './tiles.js';
import { frozen } from './config/freeze.js';
import { APP_VERSION } from './config/sources.js';

const HOLD = frozen({ ms: 480, slackPx: 9, vibrateMs: 12, clickMs: 900 }); // Gedrückthalten: Dauer, erlaubtes Zittern; danach zählt das Loslassen so lange nicht als Tippen
const DRAG = frozen({ grabMs: 140, slackPx: 8, moveMs: 200, edgePx: 70, scrollPx: 9, lift: 1.05 }); // Ziehen: kurz halten, sonst rollt die Seite; am Rand rollt sie mit
const MORPH_MS = 380; // Übergang zwischen „Heute“ und den kleinen Kacheln
const COLS = 2;

let app = null;  // { root(), render() }
let edit = null; // { order, hidden, root, scroll }
export const editingTiles = () => !!edit;
/** a: { root: () => Ansicht „Heute“, render: () => neu zeichnen, announce: (Text) => vorlesen,
 *       released: () => der Finger ist wieder oben } */
export function initTilesEdit(a) { app = a; }

// ---------- Gedrückthalten ----------

export function watchHold(root) {
  let timer = 0, x0 = 0, y0 = 0, id = '';
  const stop = () => { clearTimeout(timer); timer = 0; };
  root.addEventListener('pointerdown', (e) => {
    stop();
    const tb = e.target.closest('.tb');
    // im Diagramm heißt Gedrückthalten: Werte ablesen
    if (!tb || edit || e.button || !e.isPrimary || e.target.closest('.chart')) return;
    const { target } = e;
    x0 = e.clientX; y0 = e.clientY; id = tb.dataset.tile;
    timer = setTimeout(() => {
      timer = 0;
      if (navigator.vibrate && !reducedMotion()) navigator.vibrate(HOLD.vibrateMs);
      const eat = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), HOLD.clickMs);
      // die gedrückte Kachel verschwindet mit dem Neuzeichnen: Ihr Loslassen kommt dann nur noch bei ihr selbst an
      for (const n of ['touchend', 'touchcancel']) target.addEventListener(n, () => app.released(), { once: true });
      startTilesEdit(id);
    }, HOLD.ms);
  });
  root.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - x0, e.clientY - y0) > HOLD.slackPx) stop(); });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) root.addEventListener(t, stop);
  window.addEventListener('scroll', stop, { passive: true });
  // langes Tippen öffnet sonst das Menü des Browsers
  root.addEventListener('contextmenu', (e) => { if (e.target.closest('.tb') && matchMedia('(pointer: coarse)').matches) e.preventDefault(); });
}

// ---------- Bearbeiten ----------

const rects = (root, sel) => new Map([...root.querySelectorAll(sel)].map((e) => [e.dataset.tile, e.getBoundingClientRect()]));
/** Elemente von ihrer alten Lage (from) an ihre neue gleiten lassen */
function glide(root, sel, from, ms, skip = null) {
  if (reducedMotion()) return;
  for (const e of root.querySelectorAll(sel)) {
    const a = from.get(e.dataset.tile), b = e.getBoundingClientRect();
    if (!a || e === skip || !b.width) continue;
    if (Math.abs(a.left - b.left) + Math.abs(a.top - b.top) + Math.abs(a.width - b.width) + Math.abs(a.height - b.height) < 1) continue;
    e.animate({ transform: [`translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`, 'none'] }, { duration: ms, easing: 'cubic-bezier(.3,.8,.3,1)' });
  }
}

/** Kacheln, die „Heute“ gerade zeigt, mit ihrem Wert (steht klein in der Kachel) */
function valuesOf(root) {
  return new Map([...root.querySelectorAll('.tb')].map((e) => [e.dataset.tile, (e.querySelector('.tile-big, .pl-head, .moon-now b')?.textContent || '').trim()]));
}

export function startTilesEdit(focusId = '') {
  const root = app?.root();
  if (edit || !root?.querySelector('.tb')) return;
  hideHint();
  const from = rects(root, '.tb'), t = readTiles();
  edit = { ...t, root, scroll: window.scrollY, values: valuesOf(root) };
  document.documentElement.classList.add('tiles-editing');
  root.innerHTML = `<div class="te no-swipe">
      <header class="te-head"><div><h1 id="te-t" tabindex="-1">Heute anpassen</h1><p>Ziehen oder ausblenden</p></div>
        <button type="button" class="btn btn-primary te-done">Fertig</button></header>
      <ul class="te-grid" aria-labelledby="te-t"></ul>
      <div class="te-off"></div>
    </div>`;
  window.scrollTo(0, 0);
  draw();
  glide(root, '.te-item', from, MORPH_MS);
  root.querySelector('.te').addEventListener('click', onClick);
  root.querySelector('.te-grid').addEventListener('keydown', onKey);
  wireDrag(root.querySelector('.te-grid'));
  (root.querySelector(`.te-item[data-tile="${focusId}"]`) || root.querySelector('#te-t')).focus({ preventScroll: true });
  app.announce('Kacheln anpassen. Mit den Pfeiltasten verschieben.');
}

/** Bearbeiten beenden und „Heute“ in der neuen Ordnung zeigen */
export function stopTilesEdit({ render = true } = {}) {
  if (!edit) return;
  const { root, scroll } = edit, from = rects(root, '.te-item');
  edit = null;
  document.documentElement.classList.remove('tiles-editing');
  root.innerHTML = '';
  if (!render) return;
  app.render();
  window.scrollTo(0, Math.min(scroll, document.documentElement.scrollHeight - window.innerHeight));
  glide(root, '.tb', from, MORPH_MS);
}

const visible = () => edit.order.filter((id) => !edit.hidden.includes(id));

function itemHtml({ id, span }) {
  const t = tileOf(id), name = esc(t.name), v = edit.values.get(id);
  return `<li class="te-item${t.wide ? ' te-wide' : ''} te-${id}" data-tile="${id}" tabindex="0" style="grid-column:span ${span}" aria-label="${name}. Pfeiltasten verschieben">
      <div class="te-box"><span class="te-name">${name}</span>${t.wide ? uiIcon(t.icon) : `<b>${esc(v || '')}</b>`}</div>
      <button type="button" class="te-del" data-del="${id}" aria-label="${name} ausblenden">${uiIcon('minus')}</button>
    </li>`;
}

function draw() {
  const grid = edit.root.querySelector('.te-grid'), off = edit.root.querySelector('.te-off');
  grid.innerHTML = tileSpans(visible(), COLS).map(itemHtml).join('');
  const hidden = edit.order.filter((id) => edit.hidden.includes(id));
  off.hidden = !hidden.length;
  off.innerHTML = `<span>Ausgeblendet</span>${hidden.map((id) => `<button type="button" data-add="${id}" aria-label="${esc(tileOf(id).name)} wieder zeigen">${uiIcon('plus')}${esc(tileOf(id).name)}</button>`).join('')}`;
}

/** Änderung übernehmen: speichern, Kacheln gleiten an ihren Platz */
function change(fn, focusSel = '') {
  const from = rects(edit.root, '.te-item');
  fn();
  saveTiles(edit);
  draw();
  glide(edit.root, '.te-item', from, DRAG.moveMs);
  if (focusSel) edit.root.querySelector(focusSel)?.focus({ preventScroll: true });
}

function onClick(e) {
  if (e.target.closest('.te-done')) { stopTilesEdit(); return; }
  const del = e.target.closest('[data-del]')?.dataset.del, add = e.target.closest('[data-add]')?.dataset.add;
  if (del) { change(() => edit.hidden.push(del), '#te-t'); app.announce(`${tileOf(del).name} ausgeblendet`); }
  if (add) { change(() => { edit.hidden = edit.hidden.filter((x) => x !== add); }, `.te-item[data-tile="${add}"]`); app.announce(`${tileOf(add).name} wieder da`); }
}

/** Kachel id an die Stelle von target setzen (davor bzw. dahinter, je nachdem, woher sie kommt) */
function move(id, target) {
  const o = edit.order, a = o.indexOf(id), b = o.indexOf(target);
  o.splice(a, 1);
  o.splice(o.indexOf(target) + (a < b ? 1 : 0), 0, id);
}

function onKey(e) {
  const id = e.target.closest('.te-item')?.dataset.tile, dir = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key];
  if (!id || !dir || e.target.closest('button')) return;
  e.preventDefault();
  const list = visible(), target = list[list.indexOf(id) + dir];
  if (!target) return;
  change(() => move(id, target), `.te-item[data-tile="${id}"]`);
  app.announce(`${tileOf(id).name}, Platz ${visible().indexOf(id) + 1} von ${list.length}`);
}

// ---------- Ziehen (Finger und Maus) ----------

function wireDrag(grid) {
  let d = null; // { li, ghost, dx, dy, x, y, at: Zeit der letzten Umordnung }
  const begin = (li, x, y) => {
    const r = li.getBoundingClientRect(), ghost = li.cloneNode(true);
    ghost.classList.add('te-ghost');
    Object.assign(ghost.style, { width: `${r.width}px`, height: `${r.height}px` });
    edit.root.querySelector('.te').append(ghost);
    li.classList.add('te-gap');
    d = { li, id: li.dataset.tile, ghost, dx: x - r.left, dy: y - r.top, x, y, at: 0, raf: 0 };
    d.raf = requestAnimationFrame(roll);
    paint();
  };
  const paint = () => { d.ghost.style.transform = `translate(${d.x - d.dx}px, ${d.y - d.dy}px) scale(${DRAG.lift})`; };
  /** am oberen und unteren Rand die Seite mitrollen */
  const roll = () => {
    if (!d) return;
    const by = d.y < DRAG.edgePx ? -DRAG.scrollPx : d.y > window.innerHeight - DRAG.edgePx ? DRAG.scrollPx : 0;
    if (by) window.scrollBy(0, by);
    d.raf = requestAnimationFrame(roll);
  };
  const drag = (x, y) => {
    Object.assign(d, { x, y });
    paint();
    if (performance.now() - d.at < DRAG.moveMs) return; // die anderen gleiten noch
    const over = [...grid.children].find((e) => { const r = e.getBoundingClientRect(); return e !== d.li && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    if (!over) return;
    const from = rects(grid, '.te-item');
    move(d.id, over.dataset.tile);
    d.at = performance.now();
    // umhängen statt neu zeichnen: Die gezogene Kachel muss dasselbe Element bleiben, sonst bricht die Berührung ab
    const list = visible();
    for (const { id, span } of tileSpans(list, COLS)) grid.querySelector(`[data-tile="${id}"]`).style.gridColumn = `span ${span}`;
    orderAround(grid, d.li, list);
    glide(grid, '.te-item', from, DRAG.moveMs, d.li);
  };
  const end = () => {
    if (!d) return;
    const { li, ghost, raf } = d;
    cancelAnimationFrame(raf);
    d = null;
    const g = ghost.getBoundingClientRect(), r = li.getBoundingClientRect();
    ghost.remove();
    li.classList.remove('te-gap');
    if (!reducedMotion()) li.animate({ transform: [`translate(${g.left - r.left}px, ${g.top - r.top}px) scale(${DRAG.lift})`, 'none'] }, { duration: DRAG.moveMs, easing: 'ease-out' });
    saveTiles(edit);
  };

  // Finger: Passt alles auf den Bildschirm, zieht er sofort; sonst erst nach kurzem Halten, damit sich die Seite rollen lässt
  let t = null; // { li, x, y, timer }
  const drop = () => { clearTimeout(t?.timer); t = null; };
  grid.addEventListener('touchstart', (e) => {
    const li = e.target.closest('.te-item');
    if (!li || e.touches.length !== 1 || e.target.closest('button')) return;
    const { clientX: x, clientY: y } = e.touches[0];
    t = { li, x, y, still: document.documentElement.scrollHeight <= window.innerHeight + 1 };
    if (!t.still) t.timer = setTimeout(() => { if (t) { const s = t; t = null; begin(s.li, s.x, s.y); } }, DRAG.grabMs);
    const onMove = (ev) => {
      const p = ev.touches[0];
      if (d) { ev.preventDefault(); drag(p.clientX, p.clientY); return; }
      if (!t || Math.hypot(p.clientX - t.x, p.clientY - t.y) < DRAG.slackPx) { if (t?.still) ev.preventDefault(); return; }
      if (t.still) { ev.preventDefault(); const s = t; t = null; begin(s.li, s.x, s.y); drag(p.clientX, p.clientY); } else drop();
    };
    const onEnd = () => { drop(); end(); for (const [n, f] of L) li.removeEventListener(n, f); };
    const L = [['touchmove', onMove], ['touchend', onEnd], ['touchcancel', onEnd]];
    for (const [n, f] of L) li.addEventListener(n, f, { passive: false });
  }, { passive: true });

  grid.addEventListener('pointerdown', (e) => {
    const li = e.target.closest('.te-item');
    if (e.pointerType === 'touch' || e.button || !li || e.target.closest('button')) return;
    const x0 = e.clientX, y0 = e.clientY;
    const mv = (ev) => {
      if (!d && Math.hypot(ev.clientX - x0, ev.clientY - y0) > DRAG.slackPx) begin(li, x0, y0);
      if (d) { ev.preventDefault(); drag(ev.clientX, ev.clientY); }
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); end(); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  });
}
/** Reihenfolge im Raster herstellen, ohne keep (die gezogene Kachel) selbst umzuhängen */
function orderAround(grid, keep, list) {
  const el = (id) => grid.querySelector(`[data-tile="${id}"]`), k = list.indexOf(keep.dataset.tile);
  for (const id of list.slice(0, k)) keep.before(el(id));
  for (const id of list.slice(k + 1)) grid.append(el(id));
}

// ---------- Hinweis ----------

/** Test- und fertige Version merken sich getrennt, dass der Hinweis da war: Wer testet, sieht ihn in der fertigen noch einmal */
/** Fassung des Hinweises: Eine höhere zeigt ihn allen noch einmal */
const HINT_REV = 2;
const CHANNEL = /-/.test(APP_VERSION) ? 'test' : 'release';
let hint = null;
function hideHint() { hint?.remove(); hint = null; }

/** Einmaliger Hinweis über der Tableiste, sobald „Heute“ Daten zeigt */
export function tileHint() {
  const seen = storage.read('tileHint', {});
  if (hint || edit || seen?.[CHANNEL] === HINT_REV) return;
  storage.write('tileHint', { ...seen, [CHANNEL]: HINT_REV });
  hint = document.createElement('div');
  hint.className = 'tile-hint no-swipe';
  hint.setAttribute('role', 'status');
  afterSplash(() => {
    if (!hint) return;
    hint.innerHTML = '<p>Tipp: Halte eine Kachel gedrückt, um sie zu verschieben oder auszublenden.</p><button type="button">OK</button>';
    hint.querySelector('button').addEventListener('click', hideHint);
    document.body.append(hint);
  });
}
/** nur in „Heute“ zu sehen */
export const showHint = (on) => hint?.classList.toggle('off', !on);
