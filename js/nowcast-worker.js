// Rechnet die Radar-Hochrechnung (js/nowcast.js) im Hintergrund, damit die Karte flüssig bleibt.
// Nachrichten: prepare (Bewegungsfeld schätzen), frame (ein Bild auf Abruf), inter (Zwischenbild zwischen
// zwei Messungen), series (Verlauf an einem Ort),
// drop (Speicher freigeben).
import { prepareNowcast, renderNowcastFrame, renderInterFrame, pointSeries } from './nowcast.js';

const jobs = new Map();
const canEncode = typeof OffscreenCanvas !== 'undefined' && typeof OffscreenCanvas.prototype.convertToBlob === 'function';

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'prepare') {
      const p = prepareNowcast(m);
      jobs.set(m.id, p);
      self.postMessage({ req: m.req, field: { global: p.field.global, valid: p.field.valid } });
    } else if (m.type === 'frame' || m.type === 'inter') {
      const p = jobs.get(m.id);
      if (!p) throw new Error('Hochrechnung nicht mehr vorhanden');
      const { rgba, mask } = m.type === 'inter' ? renderInterFrame(p, m.a, m.b) : renderNowcastFrame(p, m.lead, m.ext);
      if (canEncode) {
        const cv = new OffscreenCanvas(p.W, p.H);
        cv.getContext('2d').putImageData(new ImageData(rgba, p.W, p.H), 0, 0);
        const blob = await cv.convertToBlob({ type: 'image/png' });
        self.postMessage({ req: m.req, blob, mask }, [mask.data.buffer]);
      } else {
        // ohne OffscreenCanvas: Pixel zurückgeben, der Hauptthread macht das PNG
        self.postMessage({ req: m.req, rgba, mask }, [rgba.buffer, mask.data.buffer]);
      }
    } else if (m.type === 'series') {
      const p = jobs.get(m.id);
      if (!p) throw new Error('Hochrechnung nicht mehr vorhanden');
      self.postMessage({ req: m.req, series: pointSeries(p, m.x, m.y, m.leads, m.r, m.ext) });
    } else if (m.type === 'drop') {
      jobs.delete(m.id);
    }
  } catch (e) {
    if (m.req) self.postMessage({ req: m.req, error: String(e?.message || e) });
  }
};
