// Konfiguration (js/config/): Werte, die zusammenhängen, passen zueinander; im übrigen Code stehen keine
// losen Zahlen; jeder Konfigurationswert wird benutzt. Aufruf: node tests/config.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { numbers } from './number-lexer.mjs';
import * as TH from '../js/config/thresholds.js';
import * as SRC from '../js/config/sources.js';
import * as TM from '../js/config/timing.js';
import * as DSP from '../js/config/display.js';
import * as PAL from '../js/config/palette.js';
import * as TUN from '../js/config/tuning.js';
import * as PHY from '../js/config/physics.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const ascending = (a) => a.every((v, i) => i === 0 || v > a[i - 1]);

// ---------- Zusammenhänge ----------
{
  check('Hochrechnung: Reichweite in ganzen 5-min-Schritten', TH.RADAR_SPAN_MIN % TM.NOWCAST_STEP_MIN === 0);
  check('Hochrechnung: Radarabstand ist ein Vielfaches des Schritts', (SRC.RV_STEP_S / 60) % TM.NOWCAST_STEP_MIN === 0);
  check('Radar-Vergangenheit in ganzen Radarabständen', (TH.RADAR_PAST_MIN * 60) % SRC.RV_STEP_S === 0);
  check('Viertelstunden: Schrittweite 15 min', SRC.M15_S === 15 * 60);
  check('Radar gilt mindestens so lange, wie sein Abruf gültig ist', TH.RADAR_MAX_AGE_MIN >= TM.TTL_MIN.rain);
  check('Vorladen hält mindestens so lange wie der normale Abruf', TM.TTL_MIN.rainPreload >= TM.TTL_MIN.rain);
  check('Sichere Radarzeit liegt in der Reichweite', TH.RADAR_SURE_MIN <= TH.RADAR_SPAN_MIN);
  check('Modell-Viertelstunden reichen über die Hochrechnung', SRC.MODEL_M15_AHEAD * 15 >= TH.RADAR_SPAN_MIN + 15);
  check('Modus „Morgen“: Modellraster reicht bis Ende morgen', DSP.RADAR_TOMORROW_MAX_H <= SRC.MODEL_AHEAD_H);
  check('Modus „Morgen“: Viertelstunden reichen bis Ende morgen', DSP.RADAR_TOMORROW_MAX_H <= SRC.M15_AHEAD_H);
  check('„Heute“: Stunden liegen in der Vorhersage', DSP.HOUR_COUNT <= SRC.FORECAST_DAYS * 24);
  check('Grenzen: Stundenwerte', SRC.LIMITS.hours >= SRC.FORECAST_DAYS * 24);
  check('Grenzen: Tageswerte', SRC.LIMITS.days >= SRC.FORECAST_DAYS);
  check('Grenzen: Viertelstunden', SRC.LIMITS.quarters >= (SRC.M15_PAST_H + SRC.M15_AHEAD_H) * 4);
  check('Warnungen: Vorhersage reicht', TH.WARN_HOURS <= SRC.FORECAST_DAYS * 24);
  check('Regenstärke: mäßig < stark', TH.RAIN_RATE.moderate < TH.RAIN_RATE.heavy && TH.SNOW_RATE.moderate < TH.SNOW_RATE.heavy);
  check('Niederschlag: messbar ≤ angezeigt', TH.MIN_PRECIP <= TH.SHOW_PRECIP);
  check('Tropfen: 2 < 3', TH.DROPS_MM.two < TH.DROPS_MM.three);
  check('Stufen aufsteigend (Beaufort, UV, Bewölkung, Luft)',
    ascending(TH.BEAUFORT_KMH) && ascending(Object.values(TH.UV_LEVEL)) && ascending(Object.values(TH.CLOUD_CODE))
    && ascending(TH.AQI_LEVELS.map(([v]) => v)));
  check('Klima-Farbpunkte aufsteigend', ascending(Object.values(PAL.CLIMATE_TEMP)));
  check('Temperaturfarben aufsteigend', ascending(PAL.TEMP_STOPS.map(([t]) => t)));
  check('Radarfarben: Regen und Schnee beginnen bei derselben Stärke', PAL.RADAR_SNOW[0][0] === PAL.RADAR_RAIN[0][0]);
  check('Radarfarben aufsteigend', ascending(PAL.RADAR_RAIN.map(([d]) => d)) && ascending(PAL.RADAR_SNOW.map(([d]) => d)));
  check('Tagesabschnitte decken 0–24 Uhr lückenlos', DSP.DAY_SEGMENTS[0].from === 0 && DSP.DAY_SEGMENTS.at(-1).to === 24
    && DSP.DAY_SEGMENTS.every((s, i) => i === 0 || s.from === DSP.DAY_SEGMENTS[i - 1].to));
  check('Tagesmitte liegt im ersten Abschnitt', DSP.DAY_MID_H > 0 && DSP.DAY_MID_H < DSP.DAY_SEGMENTS[0].to);
  check('Karte: Zoom beim Öffnen im erlaubten Bereich', DSP.RADAR_MAP.minZoom <= DSP.RADAR_MAP.zoom && DSP.RADAR_MAP.zoom <= DSP.RADAR_MAP.maxZoom);
  check('Karte: Hochrechnung ab Mindestzoom, Radar-Kacheln bis maxZoom', TUN.NOWCAST.minZoom <= SRC.RV_TILE.maxZoom);
  check('Pollen-Voreinstellung passt in die Kachel', DSP.DEFAULT_SETTINGS.pollen.length <= DSP.POLLEN_MAX);
  check('Effekte: Bereiche [von, bis] aufsteigend', [DSP.FX.particle.dur, DSP.FX.cloud.dur, DSP.FX.star.dur, DSP.FX.streaks.dur,
    DSP.FX.sway.dur, DSP.SNOWFALL.speed, DSP.SNOWFALL.sway].every(([a, b]) => a < b));
}

// ---------- Adressen ↔ CSP (index.html) ----------
{
  const html = read('index.html');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = (name) => (csp.split(';').map((s) => s.trim().split(/\s+/)).find((p) => p[0] === name) || []).slice(1);
  const origin = (u) => new URL(u.replace(/\{[a-z]\}/g, '0')).origin;
  const connect = [SRC.FORECAST_URL, SRC.GEO_URL, SRC.AIR_URL, SRC.ARCHIVE_URL, SRC.MARINE_URL, SRC.REVERSE_URL, SRC.DWD_URL,
    SRC.BRIGHTSKY_URL, SRC.RV_URL, SRC.RV_DEFAULT_HOST].map(origin);
  const missing = connect.filter((o) => !dir('connect-src').includes(o));
  check('CSP connect-src erlaubt jede Datenquelle', !missing.length, missing.join(', '));
  check('CSP img-src erlaubt die Grundkarte', dir('img-src').includes(origin(SRC.OSM_URL)));
}

// ---------- Werte, die auch in CSS, HTML und Manifest stehen ----------
{
  const css = read('css/tokens.css');
  const ms = (name) => { const m = new RegExp(`--${name}:\\s*([\\d.]+)(ms|s)`).exec(css); return m ? +m[1] * (m[2] === 's' ? 1000 : 1) : NaN; };
  const px = (name) => { const m = new RegExp(`--${name}:\\s*([\\d.]+)px`).exec(css); return m ? +m[1] : NaN; };
  check('CSS --sheet-ms = SHEET.slideMs', ms('sheet-ms') === DSP.SHEET.slideMs, `${ms('sheet-ms')}`);
  check('CSS --sheet-fade-ms = SHEET.fadeMs', ms('sheet-fade-ms') === DSP.SHEET.fadeMs, `${ms('sheet-fade-ms')}`);
  check('CSS --ptr-settle-ms = PTR.settleMs', ms('ptr-settle-ms') === DSP.PTR.settleMs, `${ms('ptr-settle-ms')}`);
  check('CSS --ptr-offset = PTR.offsetPx', px('ptr-offset') === DSP.PTR.offsetPx, `${px('ptr-offset')}`);
  check('CSS --range-thumb = Abstand des Jetzt-Strichs in der Zeitleiste', px('range-thumb') === DSP.TIMELINE.nowInsetPx, `${px('range-thumb')}`);
  check('CSS Diagrammhöhen = HOUR_CHART / DAY_CHART / CLIMATE_CHART', px('hour-chart-h') === DSP.HOUR_CHART.height
    && px('day-chart-h') === DSP.DAY_CHART.height && px('climate-chart-h') === DSP.CLIMATE_CHART.height,
    `${px('hour-chart-h')} / ${px('day-chart-h')} / ${px('climate-chart-h')}`);
  // Farbe der Browserleiste = Hintergrund, auch in index.html und im Manifest
  const block = (sel) => css.slice(css.indexOf(sel + ' {'), css.indexOf('}', css.indexOf(sel + ' {')));
  const bg = (sel) => /--bg:\s*(#[0-9a-fA-F]+)/.exec(block(sel))?.[1];
  check('BAR_COLOR = --bg (hell, dunkel)', bg(':root') === PAL.BAR_COLOR.light && bg(':root[data-theme="dark"]') === PAL.BAR_COLOR.dark,
    `${bg(':root')} / ${bg(':root[data-theme="dark"]')}`);
  const hex = /--chart-rain:\s*#([0-9a-fA-F]{6})/.exec(block(':root'))?.[1];
  const rgb = /--rain-rgb:\s*([\d ]+);/.exec(css)?.[1].trim().split(/\s+/).map(Number);
  check('CSS --rain-rgb = --chart-rain (hell)', !!hex && rgb?.join() === [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).join());
  const html = read('index.html');
  const meta = (scheme) => new RegExp(`theme-color" media="\\(prefers-color-scheme: ${scheme}\\)" content="([^"]+)"`).exec(html)?.[1];
  check('index.html theme-color = BAR_COLOR', meta('light') === PAL.BAR_COLOR.light && meta('dark') === PAL.BAR_COLOR.dark);
  const man = JSON.parse(read('manifest.webmanifest'));
  check('Manifest: Farben aus BAR_COLOR', Object.values(PAL.BAR_COLOR).includes(man.theme_color) && Object.values(PAL.BAR_COLOR).includes(man.background_color));
}

// ---------- Kopien in klassischen Skripten (können nicht importieren) ----------
{
  const sw = read('sw.js'), boot = read('js/theme-boot.js');
  check('sw.js NET_TIMEOUT = TIMEOUT_MS.swNetwork', +/const NET_TIMEOUT = (\d+)/.exec(sw)?.[1] === TM.TIMEOUT_MS.swNetwork);
  check('theme-boot.js liest STORAGE_NS + settings', boot.includes(`'${TUN.STORAGE_NS}settings'`));
}

// ---------- Keine losen Zahlen im Code ----------
// Erlaubt: 0–4, 0.5 (Hälfte), 10/100/1000 (Dezimalstellen, Prozent, ms), Zeit (60, 24, 3600, 86400), Kalender
// (12, 31, 365), Winkel (180, 360), 255 (Farbkanal). Ausgenommen sind reine Zeichnungen und Datentabellen.
// Grenze: Eine erlaubte Zahl mit fachlicher Bedeutung (z. B. „3 Stunden“) fällt hier nicht auf.
{
  const ALLOWED = new Set(['0', '1', '2', '3', '4', '0.5', '10', '100', '1000', '60', '24', '3600', '86400', '12', '31', '365', '180', '360', '255']);
  const EXEMPT = new Set([
    'icons.js', 'logo-mark.js', 'dials.js', // Zeichnungen (SVG/Canvas-Geometrie)
    'weathercodes.js',                      // WMO-Tabelle und Code-Gruppen
    'math.js',                              // Formeln (Mercator, OKLCH, Interpolation)
    'rv-palette.js',                        // Farbtabelle von RainViewer (Daten der Quelle)
  ]);
  const found = [];
  for (const f of readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js') && !EXEMPT.has(n))) {
    const src = read(`js/${f}`);
    for (const x of numbers(src)) if (!ALLOWED.has(x.v)) found.push(`js/${f}:${x.line} ${x.v}`);
  }
  check('Keine losen Zahlen außerhalb von js/config/', !found.length, found.slice(0, 12).join(' | ') + (found.length > 12 ? ` … (${found.length})` : ''));
}

// ---------- Jeder Konfigurationswert wird benutzt ----------
{
  const code = [...readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js')).map((n) => `js/${n}`), 'sw.js'].map(read).join('\n');
  const configs = readdirSync(join(ROOT, 'js/config')).filter((n) => n.endsWith('.js'));
  const configSrc = configs.map((n) => read(`js/config/${n}`)).join('\n');
  const mods = { thresholds: TH, sources: SRC, timing: TM, display: DSP, palette: PAL, tuning: TUN, physics: PHY };
  const word = (k) => new RegExp(`\\b${k}\\b`);
  const unused = [];
  for (const [file, mod] of Object.entries(mods)) {
    for (const [name, val] of Object.entries(mod)) {
      // Export: außerhalb von js/config/ benutzt, oder innerhalb (abgeleiteter Wert, z. B. CLOUD_CODES aus WMO)
      const usedOutside = word(name).test(code);
      const usedInside = (configSrc.match(new RegExp(`\\b${name}\\b`, 'g')) || []).length > 1;
      if (!usedOutside && !usedInside) { unused.push(`${file}.${name}`); continue; }
      // Schlüssel eines Objekts (ohne Zahlen-Schlüssel wie WMO-Codes): irgendwo im Code genannt
      // Objekte, deren Werte als Ganzes durchlaufen werden (Object.values/entries), gelten mit allen Schlüsseln als benutzt
      const whole = new RegExp(`Object\\.(values|entries|keys)\\(${name}\\)`).test(code);
      if (!whole && val && typeof val === 'object' && !Array.isArray(val)) {
        const walk = (obj, path) => {
          for (const [k, v] of Object.entries(obj)) {
            if (/^\d+$/.test(k)) continue;
            if (!word(k).test(code)) unused.push(`${path}.${k}`);
            if (v && typeof v === 'object' && !Array.isArray(v)) walk(v, `${path}.${k}`);
          }
        };
        walk(val, `${file}.${name}`);
      }
    }
  }
  check('Jeder Konfigurationswert wird benutzt', !unused.length, unused.join(', '));
  check('Konfiguration ist reine Daten (keine Funktionen)', Object.values(mods).every((m) => Object.values(m).every((v) => typeof v !== 'function')));
  check('Konfigurationswerte sind eingefroren', Object.values(mods).every((m) => Object.values(m).every((v) => v === null || typeof v !== 'object' || Object.isFrozen(v))));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zur Konfiguration bestanden');
process.exit(fail ? 1 : 0);
