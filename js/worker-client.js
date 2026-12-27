// Anfragen an einen Web Worker mit Zeitlimit und Rückfall auf den Hauptthread (Hochrechnung, Radarkacheln).

export const workerFailure = () => Object.assign(new Error('Hintergrundberechnung ausgefallen'), { worker: true });

/**
 * Anfragen an einen Worker mit Zeitlimit. Das Limit gilt nur für die älteste offene Anfrage (die übrigen warten
 * dahinter) und beginnt neu, wenn die Seite wieder sichtbar wird (Ruhezustand, gedrosselter Hintergrund).
 * Ausfall (Fehler, Zeitlimit): Worker beenden, offene Anfragen mit { worker: true } ablehnen, beim nächsten Mal
 * neu starten; nach `strikes` Ausfällen gibt es keinen Worker mehr (ask liefert dann null).
 */
export function workerClient(spawn, strikes) {
  let worker = null, broken = false, fails = 0, seq = 0, timer = 0, paused = false;
  const pending = new Map(); // req -> { resolve, reject, timeout }
  function arm() {
    clearTimeout(timer);
    timer = 0;
    const head = pending.values().next().value;
    if (head?.timeout && !paused) timer = setTimeout(fail, head.timeout);
  }
  function fail() {
    clearTimeout(timer);
    timer = 0;
    if (++fails >= strikes) broken = true;
    worker?.terminate();
    worker = null;
    const ps = [...pending.values()];
    pending.clear();
    for (const p of ps) p.reject(workerFailure());
  }
  function get() {
    if (broken) return null;
    if (!worker) {
      try { worker = spawn(); } catch { broken = true; return null; }
      if (!worker) { broken = true; return null; }
      worker.onmessage = ({ data }) => {
        const p = pending.get(data.req);
        if (!p) return;
        pending.delete(data.req);
        arm();
        if (data.error) p.reject(new Error(data.error)); else p.resolve(data);
      };
      // z. B. Browser ohne Module im Worker: nach `strikes` Versuchen rechnet der Hauptthread
      worker.onerror = (e) => { e.preventDefault?.(); fail(); };
      worker.onmessageerror = fail;
    }
    return worker;
  }
  return {
    /** Anfrage; null, wenn es keinen (funktionierenden) Worker gibt */
    ask(msg, transfer = [], timeout = 0) {
      const w = get();
      if (!w) return null;
      const req = ++seq;
      return new Promise((resolve, reject) => {
        pending.set(req, { resolve, reject, timeout });
        w.postMessage({ ...msg, req }, transfer);
        if (pending.size === 1) arm();
      });
    },
    /** Worker schon starten, bevor die erste Anfrage kommt */
    warm() { get(); },
    post(msg) { worker?.postMessage(msg); },
    /** Zeitlimit anhalten (Seite verborgen) … */
    pause() { paused = true; clearTimeout(timer); timer = 0; },
    /** … und neu beginnen (Seite wieder sichtbar) */
    resume() { paused = false; arm(); },
  };
}
