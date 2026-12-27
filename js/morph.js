// Ansicht neu zeichnen, ohne sie zu ersetzen: Das neue HTML wird mit dem vorhandenen DOM verglichen, nur
// geänderte Texte und Attribute werden angepasst, nur Elemente anderer Art ersetzt. So bleiben Fokus,
// Vorleseposition, Scrollstände und laufende CSS-Animationen erhalten, wenn sich z. B. jede Minute nur die
// Uhrzeit und die Regen-Hochrechnung ändern.
//
// Verglichen wird der Reihe nach (kein Umsortieren). Zwei Elemente gelten als dasselbe, wenn Tag, id und
// data-own übereinstimmen. Mit data-own markierte Elemente zeichnet der Code selbst (Diagramme, Detailbereich):
// Ihre Attribute werden angeglichen, ihr Inhalt bleibt unangetastet.

const ELEMENT = 1;

function same(a, b) {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  return a.nodeType !== ELEMENT || (a.id === b.id && a.getAttribute('data-own') === b.getAttribute('data-own'));
}

function patchAttrs(old, neu) {
  for (const { name } of [...old.attributes]) if (!neu.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value } of neu.attributes) if (old.getAttribute(name) !== value) old.setAttribute(name, value);
}

function patchChildren(old, neu) {
  const olds = [...old.childNodes];
  const news = [...neu.childNodes];
  news.forEach((n, i) => {
    const o = olds[i];
    if (!o) old.appendChild(n);
    else if (!same(o, n)) old.replaceChild(n, o);
    else if (n.nodeType !== ELEMENT) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; }
    else {
      patchAttrs(o, n);
      if (!o.hasAttribute('data-own')) patchChildren(o, n);
    }
  });
  for (let i = olds.length - 1; i >= news.length; i--) olds[i].remove();
}

/** Inhalt von root auf den Stand von html bringen (siehe oben) */
export function morph(root, html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  patchChildren(root, tpl.content);
}

// Merkmale, an denen sich ein bedienbares Element nach dem Neuzeichnen wiederfinden lässt
const FOCUS_KEYS = ['data-action', 'data-i', 'data-hour', 'data-day-row', 'data-nav', 'data-climate', 'data-m', 'data-go', 'aria-controls'];

function focusSelector(el) {
  if (el.id) return `#${CSS.escape(el.id)}`;
  // Auswahlfelder (Einheiten, Design, Pollen): gleicher Name und Wert
  if (el.name) return `${el.localName}[name="${CSS.escape(el.name)}"]${el.hasAttribute('value') ? `[value="${CSS.escape(el.getAttribute('value'))}"]` : ''}`;
  const attrs = FOCUS_KEYS.filter((k) => el.hasAttribute(k));
  return attrs.length ? el.localName + attrs.map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`).join('') : null;
}

/**
 * draw() zeichnet root neu. Lag der Fokus darin und ist sein Element danach ersetzt, wird das
 * entsprechende neue Element fokussiert (Tastatur und Bildschirmleser landen sonst am Seitenanfang).
 */
export function keepFocus(root, draw) {
  const active = document.activeElement;
  const sel = active && active !== root && root.contains(active) ? focusSelector(active) : null;
  draw();
  if (!sel || active.isConnected) return;
  root.querySelector(sel)?.focus({ preventScroll: true });
}
