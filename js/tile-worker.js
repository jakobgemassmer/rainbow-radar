// Dekodiert RainViewer-Kacheln und malt Radarkacheln im Hintergrund (js/radar-tiles.js): so bleibt die Karte flüssig,
// und ein weiterer Prozessorkern rechnet mit. Nachrichten: decode (Kachelbild -> kodierte dBZ), paint (kodierte dBZ ->
// geglättetes Bild als ImageBitmap).
import { decodeRGBA, paintSmooth } from './radar-tiles.js';

let cv = null, ctx = null;

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'decode') {
      const bmp = await createImageBitmap(m.blob), S = m.size;
      if (!cv || cv.width !== S) {
        cv = new OffscreenCanvas(S, S);
        ctx = cv.getContext('2d', { willReadFrequently: true });
      }
      ctx.clearRect(0, 0, S, S);
      ctx.drawImage(bmp, 0, 0, S, S);
      bmp.close();
      const vals = decodeRGBA(ctx.getImageData(0, 0, S, S).data);
      self.postMessage({ req: m.req, vals }, [vals.buffer]);
    } else if (m.type === 'paint') {
      const { vals, S, crop } = m;
      const bmp = await createImageBitmap(new ImageData(paintSmooth(vals, S, S, crop), crop.w, crop.h));
      self.postMessage({ req: m.req, bmp }, [bmp]);
    }
  } catch (e) {
    self.postMessage({ req: m.req, error: String(e?.message || e) });
  }
};
