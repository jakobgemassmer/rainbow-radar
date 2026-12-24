// Schwebende Ebene über der Seite (Favoritenmenü, großer Mond): dunkler Hintergrund, schließt mit Tippen daneben, Escape und
// der Zurück-Geste; der Fokus bleibt darin und kehrt danach zurück. Das Blatt von unten hat eigene Regeln (js/sheet.js).
let open = null; // { root, onClose, focus, state }

const onKey = (e) => {
  if (!open) return;
  if (e.key === 'Escape') { e.preventDefault(); closeLayer(); return; }
  if (e.key !== 'Tab') return;
  const f = [...open.root.querySelectorAll('button, [href], [tabindex="0"]')].filter((x) => x.offsetParent);
  if (!f.length) { e.preventDefault(); return; }
  const at = f.indexOf(document.activeElement), next = e.shiftKey ? at - 1 : at + 1;
  if (at < 0 || next < 0 || next >= f.length) { e.preventDefault(); f[next < 0 && at >= 0 ? f.length - 1 : 0].focus(); }
};

export const isLayerOpen = () => !!open;

/**
 * Ebene öffnen: root (role=dialog oder menu) liegt schon fertig gefüllt vor.
 * onClose: () => Promise|void – Ausblenden; danach wird root entfernt. Der Fokus geht auf focusEl (sonst auf root).
 */
export function openLayer(root, { onClose, focusEl } = {}) {
  if (open) finish(true);
  open = { root, onClose, focus: document.activeElement };
  root.classList.add('layer');
  document.body.append(root);
  document.documentElement.classList.add('layer-open');
  root.addEventListener('click', (e) => { if (e.target === root || e.target.closest('.layer-back')) closeLayer(); });
  history.pushState({ layer: true }, '', location.hash || '#');
  document.addEventListener('keydown', onKey);
  window.addEventListener('popstate', onPop);
  (focusEl || root).focus({ preventScroll: true });
}

function onPop() { if (open) finish(false); }

/** Schließen; then läuft, wenn der Verlaufseintrag weg ist (dann darf die App die Ansicht wechseln) */
export function closeLayer(then = null) {
  if (!open) { then?.(); return; }
  if (history.state?.layer) {
    window.addEventListener('popstate', () => then?.(), { once: true });
    finish(false);
    history.back();
  } else { finish(false); then?.(); }
}

function finish(now) {
  const { root, onClose, focus } = open;
  open = null;
  document.removeEventListener('keydown', onKey);
  window.removeEventListener('popstate', onPop);
  document.documentElement.classList.remove('layer-open');
  root.inert = true;
  const done = () => root.remove();
  if (now) done(); else Promise.resolve(onClose?.()).then(done, done);
  if (focus?.isConnected) focus.focus({ preventScroll: true });
}
