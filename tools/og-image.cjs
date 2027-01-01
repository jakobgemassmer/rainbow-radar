// Aufruf: node tools/og-image.cjs
// Erzeugt icons/og-image.jpg (1200×630, JPEG: klein genug für WhatsApp): Vorschaubild für geteilte Links
// (WhatsApp, Signal, Telegram, iMessage, soziale Netzwerke). Name und Beschreibung
// kommen aus manifest.webmanifest – nach einer Umbenennung einfach neu erzeugen.
// Braucht Playwright (wie die App-Tests).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));
const icon = fs.readFileSync(path.join(ROOT, 'icons/favicon.svg'), 'utf8');
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Was die App von anderen Wetter-Apps abhebt (die Zeile darüber nennt schon Wetter, Vorschau, Radar, Klimadiagramm)
// Punkte in Regenbogenfarben aus dem Logo (tools/logo-gen.cjs), gleichmäßig verteilt in Regenbogen-Reihenfolge
const DOTS = ['#ff9500', '#ffcc00', '#34c759', '#007aff', '#af52de'];
const FEATURES = ['Zeigt, wie sicher die Vorhersage ist', 'Regen in X Minuten für deinen Ort', 'Warnungen, UV, Pollen und Luftqualität', 'Klimadiagramm 1991–2020 und letztes Jahr', 'Keine Werbung, kein Tracking'];

const html = `<!doctype html><meta charset="utf-8"><style>
  * { margin: 0; box-sizing: border-box; }
  body { width: 1200px; height: 630px; overflow: hidden; font-family: Inter, -apple-system, "Segoe UI", Roboto, sans-serif; color: #fff;
    background: radial-gradient(900px 520px at 78% 18%, #2a4f8f 0%, rgba(42,79,143,0) 70%),
                radial-gradient(700px 420px at 10% 110%, #3a1f5c 0%, rgba(58,31,92,0) 70%),
                linear-gradient(160deg, #0b1630 0%, #060a18 100%); }
  .wrap { display: flex; align-items: center; height: 100%; padding: 0 84px 0 76px; gap: 56px; }
  .logo { flex: none; width: 380px; height: 380px; border-radius: 88px; overflow: hidden;
    box-shadow: 0 30px 80px rgba(0,0,0,.55), 0 0 0 1px rgba(255,255,255,.08); }
  .logo svg { width: 100%; height: 100%; display: block; }
  .text { min-width: 0; }
  h1 { font-size: 84px; font-weight: 800; letter-spacing: -2.5px; line-height: 1; }
  .sub { margin-top: 18px; font-size: 32px; color: #c9d6f2; line-height: 1.25; text-wrap: balance; }
  .nb { white-space: nowrap; }
  ul { list-style: none; padding: 0; margin-top: 34px; display: flex; flex-direction: column; gap: 14px; }
  li { display: flex; align-items: center; gap: 14px; font-size: 27px; font-weight: 600; color: #eef3ff; }
  li i { width: 14px; height: 14px; border-radius: 50%; flex: none; }
</style>
<div class="wrap">
  <div class="logo">${icon.replace(/<\?xml[^>]*>/, '')}</div>
  <div class="text">
    <h1>${esc(manifest.name)}</h1>
    <p class="sub">${esc(manifest.description.replace(/\s*[–-]\s*ohne Tracking\.?$/i, '')).replace(/\S+-\S+/g, (w) => `<span class="nb">${w}</span>`)}</p>
    <ul>${FEATURES.map((f, i) => `<li><i style="background:${DOTS[i]}"></i>${esc(f)}</li>`).join('')}</ul>
  </div>
</div>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  const out = path.join(ROOT, 'icons/og-image.jpg');
  await page.screenshot({ path: out, type: 'jpeg', quality: 88 });
  await browser.close();
  console.log('geschrieben:', path.relative(ROOT, out), Math.round(fs.statSync(out).size / 1024) + ' KB');
})();
