// Konfiguration (js/config/): Werte, die zusammenhängen, passen zueinander; im übrigen Code stehen keine
// losen Zahlen; jeder Konfigurationswert wird benutzt, jeder Export importiert, jeder Import findet seinen Export. Aufruf: node tests/config.test.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname, posix } from 'node:path';
import { numbers } from './number-lexer.mjs';
import * as TH from '../js/config/thresholds.js';
import * as SRC from '../js/config/sources.js';
import * as TM from '../js/config/timing.js';
import * as DSP from '../js/config/display.js';
import * as PAL from '../js/config/palette.js';
import * as TUN from '../js/config/tuning.js';
import { FX } from '../js/fx.js';
import { SNOWFALL } from '../js/snowfall.js';
import { TEMP_COLORS } from '../js/temp-color.js';
import { rgbToLab, luminance } from '../js/math.js';
import { CLOUD_CODES, skyClass, skyWord, wxIconKey, wxText } from '../js/weathercodes.js';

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
  check('Niederschlag: eine Grenze für alle Tage und Quellen, „Gewitter möglich“ und %-Angabe darunter', TH.ENSEMBLE.minShare * 100 === TH.RAIN_FROM && TH.SHOW_POP < TH.RAIN_FROM && TH.HIRES.stormShare * 100 < TH.RAIN_FROM);
  check('Dieselbe Stunde ist überall gleich nass', TH.ENSEMBLE.hourMm === TH.MIN_PRECIP && TH.HIRES.wetMm === TH.MIN_PRECIP);
  check('Tropfen: 2 < 3', TH.DROPS_MM.two < TH.DROPS_MM.three);
  check('Stufen aufsteigend (Beaufort, UV, Bewölkung, Luft)',
    ascending(TH.BEAUFORT_KMH) && ascending(Object.values(TH.UV_LEVEL)) && ascending(Object.values(TH.CLOUD_CODE))
    && ascending(TH.AQI_LEVELS.map(([v]) => v)));
  check('Klima-Farbpunkte aufsteigend', ascending(Object.values(PAL.CLIMATE_TEMP)));
  check('Temperaturfarben aufsteigend, hell und dunkel für denselben Bereich', Object.values(PAL.TEMP_STOPS).every((s) => ascending(s.map(([t]) => t)))
    && PAL.TEMP_STOPS.light[0][0] === PAL.TEMP_STOPS.dark[0][0] && PAL.TEMP_STOPS.light.at(-1)[0] === PAL.TEMP_STOPS.dark.at(-1)[0]);
  check('Radarfarben: Regen und Schnee beginnen bei derselben Stärke', PAL.RADAR_SNOW[0][0] === PAL.RADAR_RAIN[0][0]);
  check('Radarfarben aufsteigend', ascending(PAL.RADAR_RAIN.map(([d]) => d)) && ascending(PAL.RADAR_SNOW.map(([d]) => d)));
  check('Tagesabschnitte decken 0–24 Uhr lückenlos', DSP.DAY_SEGMENTS[0].from === 0 && DSP.DAY_SEGMENTS.at(-1).to === 24
    && DSP.DAY_SEGMENTS.every((s, i) => i === 0 || s.from === DSP.DAY_SEGMENTS[i - 1].to));
  check('Tagesmitte liegt im ersten Abschnitt', DSP.DAY_MID_H > 0 && DSP.DAY_MID_H < DSP.DAY_SEGMENTS[0].to);
  check('Karte: Zoom beim Öffnen im erlaubten Bereich', DSP.RADAR_MAP.minZoom <= DSP.RADAR_MAP.zoom && DSP.RADAR_MAP.zoom <= DSP.RADAR_MAP.maxZoom);
  check('Karte: Hochrechnung ab Mindestzoom, Radar-Kacheln bis maxZoom', TUN.NOWCAST.minZoom <= SRC.RV_TILE.maxZoom);
  check('Pollen-Voreinstellung passt in die Kachel', DSP.DEFAULT_SETTINGS.pollen.length <= DSP.POLLEN_MAX);
  check('Effekte: Bereiche [von, bis] aufsteigend', [FX.particle.dur, FX.cloud.dur, FX.star.dur, FX.streaks.dur,
    FX.sway.dur, SNOWFALL.speed, SNOWFALL.sway].every(([a, b]) => a < b));
}

// ---------- Temperaturfarben ----------
// Wärmeres darf nie heller, blasser oder weniger rot sein als Kühleres (ab 18 °C), Kälteres nie heller (bis 8 °C); Schrift bleibt lesbar
{
  const t0 = PAL.TEMP_STOPS.light[0][0], bad = [], tokens = read('css/tokens.css').split(':root[data-theme="dark"] {');
  const rgb = (css, name) => new RegExp(`--${name}: #([0-9a-f]{6});`).exec(css)[1].match(/../g).map((h) => parseInt(h, 16));
  const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const [name, { fill, ink }] of Object.entries(TEMP_COLORS)) {
    const css = tokens[name === 'dark' ? 1 : 0], grounds = name === 'dark' ? [rgb(css, 'card'), rgb(css, 'tip')] : [rgb(css, 'card')];
    ink.forEach((c, i) => { if (grounds.some((g) => contrast(c, g) < 4.5)) bad.push(`${name} ${t0 + i}°: Kontrast`); });
    for (const [kind, colors] of Object.entries({ fill, ink })) {
      const lab = colors.map((c) => { const [l, a, b] = rgbToLab(c); return { l, y: luminance(c), c: Math.hypot(a, b), h: Math.atan2(b, a) }; }), at = (t) => lab[t - t0];
      for (let b = 19; b < t0 + lab.length; b++) for (let a = 18; a < b; a++) {
        const x = at(a), y = at(b), why = y.y > x.y * 1.05 ? 'heller' : y.h > x.h + 0.02 ? 'weniger rot' : y.l > 0.5 && y.c < x.c - 0.02 ? 'blasser' : '';
        if (why) bad.push(`${name} ${kind}: ${b}° ${why} als ${a}°`);
      }
      for (let t = t0 + 1; t <= 8; t++) if (at(t - 1).y > at(t).y * 1.05) bad.push(`${name} ${kind}: ${t - 1}° heller als ${t}°`);
    }
  }
  check('Temperaturfarben: Wärmeres nie heller, blasser oder weniger rot, Kälteres nie heller, Schrift mit Kontrast ab 4,5', !bad.length, bad.slice(0, 8).join(' | '));
}

// ---------- Eine Quelle für gleiche Aussagen ----------
// Tagessymbol, Tageszeile, Tagesdetail und Fazit sollen sich nicht widersprechen können: Was fällt, wie der Himmel ist, welches
// Risiko gilt, rechnet nur js/days.js aus, die Wörter stehen nur in js/config/display.js. Die Ansichten fragen dort nach
{
  const views = ['day-text', 'day-phrase', 'day-tiles', 'day-build', 'ui-forecast', 'ui-tiles', 'ui-today', 'hero'].map((m) => [m, read(`js/${m}.js`).replace(/\/\*[\s\S]*?\*\/|(^|\s)\/\/.*$/gm, '')]);
  const only = (name, re, skip = []) => { const own = views.filter(([m, src]) => !skip.includes(m) && re.test(src)).map(([m]) => m); check(`Eine Quelle: ${name}`, !own.length, own.join(', ')); };
  only('Art des Niederschlags eines Tages (js/days.js: rainCode, dayRain)', /\b(kindOf|snowShare|isSnowy|codeKind|kindCode)\(/);
  only('Regenrisiko eines Tages (js/days.js: dayRain)', /\b(popMax|segPop)\b/);
  only('Schauer und Dauerregen nur nach dem Symbol (js/days.js: dayCode)', /\b(sunny\(|LONG_RAIN|SHOWER_SUN)/);
  only('ganzzahliger UV-Index (js/units.js: uvIndex)', /Math\.round\([^()]*\buv/i);
  only('Beginn des Tages (js/days.js: byDay)', /DRY_DAY_FROM|\.h >= \d/);
  only('Wohin der Luftdruck geht (js/ui-tiles.js: pressureTrend)', /'steigt'|'fällt'/, ['ui-tiles']);
  only('Wörter für Himmel (js/weathercodes.js: skyWord) und Niederschlag (js/config/display.js: RAIN_WORDS)', /['\s](sonnig|heiter|wolkig|(stark )?bewölkt|viele Wolken|Sonne und Wolken|bedeckt|Nieselregen|Schneeregen|Schauer|gefrierender Regen|Eisregen|(zeitweise|teils stark|kräftig)\S* \S+)['\s,.]/i);
  only('Art, Stärke und Dauer eines Tages (js/day-story.js)', /\b(isHeavy|isHeavyHour|rainCode)\(/);
  only('Schneehöhe in der eingestellten Einheit (js/units.js: snowDepth)', /[\s}]cm(`|'|\$\{NB\})/);
  only('Frost und Hitze gerundet wie die Zahl daneben (js/units.js: tempBelow)', /\b(lo|hi) [<>]=? /);
  const days = read('js/days.js');
  check('Eine Quelle: Tageswerte für Wind, Böen und UV sind der Höchstwert ihrer Stunden, wie die Kurve dahinter', ['windMax', 'gustMax', 'uvMax'].every((k) => new RegExp(`\\['${k}', '\\w+', \\(v\\) => Math\\.max`).test(days)));
  check('Eine Quelle: Das Fazit stellt die Böen vor, sobald der Hinweis „Sturmböen“ kommt', TH.DAY_TEXT.stormKmh === TH.STORM_GUST_KMH && TH.WARN_CONFIG.gust[0].min === TH.STORM_GUST_KMH);
  check('Himmel in Worten: fünf Stufen, fünf Wörter, dieselben wie am Symbol', CLOUD_CODES.map((c) => skyWord(c)).join() === 'sonnig,heiter,wolkig,stark bewölkt,bedeckt' && CLOUD_CODES.every((c) => skyWord(c, false) === wxText(c, false).toLowerCase()));
}

// ---------- Adressen ↔ CSP (index.html) ----------
{
  const html = read('index.html');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = (name) => (csp.split(';').map((s) => s.trim().split(/\s+/)).find((p) => p[0] === name) || []).slice(1);
  const origin = (u) => new URL(u.replace(/\{[a-z]\}/g, '0')).origin;
  const connect = [SRC.FORECAST_URL, SRC.GEO_URL, SRC.AIR_URL, SRC.ARCHIVE_URL, SRC.MARINE_URL, SRC.REVERSE_URL, SRC.DWD_URL, SRC.SAT.url, SRC.SAT.caps,
    SRC.BRIGHTSKY_URL, SRC.RV_URL, SRC.RV_DEFAULT_HOST].map(origin);
  const missing = connect.filter((o) => !dir('connect-src').includes(o));
  check('CSP connect-src erlaubt jede Datenquelle', !missing.length, missing.join(', '));
  check('CSP img-src erlaubt die Grundkarte', dir('img-src').includes(origin(SRC.OSM_URL)));
}

// ---------- Werte, die CSS und JavaScript beide brauchen: nur in css/tokens.css ----------
{
  const css = read('css/tokens.css');
  // jede Variable, die JavaScript über js/css-vars.js liest, steht in tokens.css – mit passender Einheit
  const js = readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js')).map((n) => read(`js/${n}`)).join('\n');
  const reads = [...js.matchAll(/css(Px|Ms)\('(--[\w-]+)'\)/g)];
  const bad = reads.filter(([, kind, name]) => !new RegExp(`${name}:\\s*[\\d.]+(${kind === 'Px' ? 'px' : 'ms|s'})\\s*;`).test(css))
    .map(([, , name]) => name);
  check('JavaScript liest nur CSS-Variablen, die in tokens.css stehen (mit Einheit)', reads.length > 0 && !bad.length, bad.join(', '));
  // Farbe der Browserleiste = Hintergrund --bg; index.html und Manifest brauchen eine feste Kopie
  const block = (sel) => css.slice(css.indexOf(sel + ' {'), css.indexOf('}', css.indexOf(sel + ' {')));
  const bg = { light: /--bg:\s*(#[0-9a-fA-F]+)/.exec(block(':root'))?.[1], dark: /--bg:\s*(#[0-9a-fA-F]+)/.exec(block(':root[data-theme="dark"]'))?.[1] };
  const html = read('index.html');
  const meta = (scheme) => new RegExp(`theme-color" media="\\(prefers-color-scheme: ${scheme}\\)" content="([^"]+)"`).exec(html)?.[1];
  check('index.html theme-color = --bg (hell, dunkel)', !!bg.light && meta('light') === bg.light && meta('dark') === bg.dark,
    `${meta('light')} / ${meta('dark')} ↔ ${bg.light} / ${bg.dark}`);
  const man = JSON.parse(read('manifest.webmanifest'));
  check('Manifest: Leiste = --bg, Hintergrund = Startbild (--splash-bg)', Object.values(bg).includes(man.theme_color)
    && man.background_color === /--splash-bg:\s*(#[0-9a-f]+)/.exec(css)?.[1], `${man.theme_color} / ${man.background_color}`);
}

// ---------- Wetterkopf: Farben für jede Wetterlage, Schrift lesbar ----------
{
  const tokens = read('css/tokens.css'), app = read('css/app.css');
  const CODES = [0, 1, 2, 102, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99, 151, 161, 171];
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const rule = (sel) => app.split('\n' + sel + ' {')[1]?.split('}')[0] ?? '';
  const bad = [];
  for (const code of CODES) for (const day of [true, false]) {
    const [time, sky] = skyClass(code, day).split(' ');
    const own = rule(`.${time}.${sky}`), sky2 = /--sky: var\((--[\w-]+)\)/.exec(own)?.[1];
    const stops = new RegExp(`${sky2}: linear-gradient\\(([^;]+)\\);`).exec(tokens)?.[1].match(/#[0-9a-f]{6}/g);
    if (!stops) { bad.push(`${code}: kein Himmel für .${time}.${sky}`); continue; }
    const text = day ? '#000000' : '#ffffff', sub = (/--label2: (#[0-9a-f]{6})/.exec(own) || /--label2: (#[0-9a-f]{6})/.exec(rule(`.${time}`)))[1];
    // Überschrift (groß) auf dem ganzen Verlauf, Nebentext an seinem unteren Ende
    if (stops.some((c) => contrast(c, text) < 4.5) || contrast(stops.at(-1), sub) < 4.5) bad.push(`${code} ${time}: Kontrast ${contrast(stops.at(-1), sub).toFixed(1)}`);
  }
  check('Wetterkopf: jede Wetterlage hat einen Himmel (Tag, Nacht), Schrift mit Kontrast ab 4,5', !bad.length, bad.join(' | '));
  // Aktiver Menüpunkt der Seitenleiste (Fläche aus 15 % Akzent auf der Karte) und „OK“ im Tipp, hell und dunkel
  const themes = Object.fromEntries(['hell', 'dunkel'].map((k, i) => [k, tokens.split(':root[data-theme="dark"] {')[i]])), low = [];
  const mix = (a, b, share) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
  const share = +/\.side \[aria-current="page"\][^{]*\{ background: color-mix\(in srgb, var\(--accent\) (\d+)%, transparent\); color: var\(--accent-on-fill\)/.exec(app)?.[1] / 100;
  for (const [name, css] of Object.entries(themes)) {
    const v = (k) => { const x = new RegExp(`--${k}: ([^;]+);`).exec(css)[1]; return x.startsWith('var(') ? v(x.slice(6, -1)) : x; };
    const menu = contrast(v('accent-on-fill'), mix(v('accent'), v('card'), share)), ok = contrast(v('accent'), v('accent-contrast'));
    if (!(menu >= 4.5) || !(ok >= 4.5)) low.push(`${name}: Menü ${menu.toFixed(2)}, OK ${ok.toFixed(2)}`);
  }
  check('Aktiver Menüpunkt und „OK“ im Tipp: Kontrast ab 4,5, hell und dunkel', !low.length && /\.tile-hint button \{[^}]*background: var\(--accent-contrast\); color: var\(--accent\)/.test(app), low.join(' | '));
  // Schneeflocken sind überall lila wie Balken und Risiko (nur der Ton wechselt mit dem Himmel), Regen überall blau
  const violet = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return b > r && r > g + 20; };
  const flakes = [...(tokens + app).matchAll(/--ic-snow: ([^;]+);/g)].map((m) => m[1]);
  check('Schneeflocken: in jedem Symbol lila', flakes.length > 1 && flakes.every((c) => c === 'var(--snow)' || violet(c)), flakes.join(', '));
  check('Wolkig, stark bewölkt: ein Wolkenton für Kopf und Listen, hell und dunkel', (tokens + app).match(/--ic-cloud-mid:/g).length === 1);
  const icons = read('js/icons.js');
  // Regen und Schnee: Die Flocke sitzt genau zwischen den schrägen Strichen (js/icons.js: drop läuft 2,4 nach links und 7 nach unten)
  const [x1, y1, fx, fy, x2, y2] = /^ {2}sleet: drop\(([\d.]+), ([\d.]+)\) \+ flake\(([\d.]+), ([\d.]+)\) \+ drop\(([\d.]+), ([\d.]+)\)/m.exec(icons).slice(1).map(Number);
  check('Regen und Schnee: Flocke mittig zwischen den Strichen', Math.abs(fx - ((x1 + x2) / 2 - 1.2)) < 0.05 && Math.abs(fy - ((y1 + y2) / 2 + 3.5)) < 0.05, `${fx}/${fy}`);
  const sizes = ['drop', 'flake'].map((k) => new RegExp(`\\.${k}-ic \\{ width: ([\\d.]+em); height: ([\\d.]+em)`).exec(app)?.slice(1).join());
  check('Tropfen und Flocke vor der Risiko-Angabe gleich groß', !!sizes[0] && sizes[0] === sizes[1], sizes.join(' | '));
  const noIcon = CODES.flatMap((c) => [wxIconKey(c, true), wxIconKey(c, false)]).filter((k) => !new RegExp(`^  '?${k}'?:`, 'm').test(icons));
  check('Jeder Code hat Text und Symbol', !noIcon.length && CODES.every((c) => wxText(c) !== 'Unbekannt'), noIcon.join());
}

// ---------- Feste Texte außerhalb von js/ nennen dieselben Zeiträume wie die Konfiguration ----------
// index.html, Manifest, Vorschaubild (tools/og-image.cjs) und README können js/config/ nicht lesen
{
  const files = ['index.html', 'manifest.webmanifest', 'tools/og-image.cjs', 'README.md'];
  const wrong = [];
  for (const f of files) {
    const t = read(f);
    for (const m of t.matchAll(/(\d+)(-Tage-Vorschau| Tage mit Diagramm)/g)) if (+m[1] !== SRC.FORECAST_DAYS) wrong.push(`${f}: ${m[0]}`);
    for (const m of t.matchAll(/\b(\d{4})–(\d{4})\b/g)) if (+m[1] !== SRC.NORMAL_FROM || +m[2] !== SRC.NORMAL_TO) wrong.push(`${f}: ${m[0]}`);
  }
  check(`Feste Texte: ${SRC.FORECAST_DAYS}-Tage-Vorschau, Klima ${SRC.NORMAL_FROM}–${SRC.NORMAL_TO}`, !wrong.length, wrong.join(' | '));
}

// ---------- Kopien in klassischen Skripten (können nicht importieren) ----------
{
  const boot = read('js/theme-boot.js');
  check('theme-boot.js liest STORAGE_NS + settings', boot.includes(`'${TUN.STORAGE_NS}settings'`));
  const { s, w, n, e } = SRC.BERLIN.area;
  check('theme-boot.js fragt den Vorrat für Berlin wie js/berlin.js ab', boot.includes(`'${TUN.STORAGE_NS}selection'`) && boot.includes(`const BERLIN_AREA = { s: ${s}, w: ${w}, n: ${n}, e: ${e} };`)
    && boot.includes(`fetch('${SRC.BERLIN.url}', { cache: 'no-store', signal: AbortSignal.timeout(PACK_TIMEOUT_MS) })`) && boot.includes(`const PACK_TIMEOUT_MS = ${TM.TIMEOUT_MS.daten};`));
  check('theme-boot.js merkt sich das Startbild unter STORAGE_NS (App zurücksetzen löscht es mit)', boot.split(`'${TUN.STORAGE_NS}splash'`).length === 3);
  check('Alle Caches beginnen mit CACHE_NS (nur daran erkennt „Daten löschen“ die eigenen)', [SRC.SAT_STORE.name, SRC.TILE_STORE.name].every((n) => n.startsWith(TUN.CACHE_NS))
    && read('sw.js').includes(`const VERSION = \`${TUN.CACHE_NS}shell-v`));
  check('theme-boot.js: Voreinstellung = DEFAULT_SETTINGS.theme', boot.includes(`var pref = '${DSP.DEFAULT_SETTINGS.theme}'`) && boot.includes(`.theme || '${DSP.DEFAULT_SETTINGS.theme}'`));
}

// ---------- Keine losen Zahlen im Code ----------
// Jede Zahl steht an genau einer, benannten Stelle: in js/config/ (fachliche Stellschrauben und Werte, die mehrere
// Module brauchen) oder als Konstante oben im einzigen Modul, das sie braucht (const GROSS_GESCHRIEBEN = …;,
// z. B. Abstände in einer Zeichnung). Mitten im Code erlaubt sind nur: 0–4, 0.5 (Hälfte), 10/100/1000
// (Dezimalstellen, Prozent, ms), Zeit (60, 24, 3600, 86400), Kalender (12, 31, 365), Winkel (180, 360),
// 255 (Farbkanal). Ausgenommen sind reine Zeichnungen und Datentabellen.
// Grenze: Eine erlaubte Zahl mit fachlicher Bedeutung (z. B. „3 Stunden“) fällt hier nicht auf.
{
  const ALLOWED = new Set(['0', '1', '2', '3', '4', '0.5', '10', '100', '1000', '60', '24', '3600', '86400', '12', '31', '365', '180', '360', '255']);
  const EXEMPT = new Set([
    'icons.js', 'logo-mark.js', 'dials.js', 'rainbow.js', // Zeichnungen (SVG/Canvas-Geometrie)
    'moon.js',                              // Mondphasen (astronomische Formel) und Mondbild
    'weathercodes.js',                      // WMO-Tabelle und Code-Gruppen
    'math.js',                              // Formeln (Mercator, OKLCH, Interpolation)
    'rv-palette.js',                        // Farbtabelle von RainViewer (Daten der Quelle)
    'cities.js',                            // erzeugte Städteliste (tools/build-cities.py)
    'dwd-coverage.js',                      // erzeugte Abdeckungskarte des DWD (tools/dwd-coverage.py)
  ]);
  const found = [];
  for (const f of readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js') && !EXEMPT.has(n))) {
    const src = read(`js/${f}`);
    for (const x of numbers(src)) if (!ALLOWED.has(x.v) && !x.named) found.push(`js/${f}:${x.line} ${x.v}`);
  }
  check('Keine losen Zahlen mitten im Code (nur in js/config/ oder benannten Modulkonstanten)', !found.length, found.slice(0, 12).join(' | ') + (found.length > 12 ? ` … (${found.length})` : ''));
}

// ---------- Eine Stelle entscheidet: Symbol, Regen oder Schnee und Tageswerte nur im Abschluss ----------
// Neue Datenquellen liefern Zutaten (Temperatur, Menge, Risiko, Gewitterstufe) an js/view-data.js. Setzt eine von ihnen
// selbst ein Symbol, passt es nach dem nächsten Schritt nicht mehr – so entstanden „Bedeckt, Risiko 88 %“ oder Schnee bei +3 °C.
{
  const plain = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const imports = (f) => [...plain(f).matchAll(/from\s+'\.\/([^']+)'/g)].map((m) => m[1]);
  // Entscheiden dürfen: Eingang (api.js), Abschluss (settle.js), Radar (rain-soon.js), Zusammenfassen (days.js)
  const DECIDE = new Set(['settle.js', 'rain-soon.js', 'days.js', 'warnings.js', 'time.js', 'config/thresholds.js']);
  const parts = [...new Set([...imports('js/view-data.js').filter((f) => !DECIDE.has(f)), 'temps.js'])];
  const bad = [];
  for (const f of parts) {
    if (/\b(code|snow|precipHours)\b/.test(plain(`js/${f}`))) bad.push(`${f} fasst Symbol oder Schnee an`);
    for (const m of imports(`js/${f}`)) if (['wx.js', 'weathercodes.js', 'settle.js'].includes(m)) bad.push(`${f} importiert ${m}`);
  }
  check('Zutaten setzen weder Symbol noch Schnee (nur js/settle.js und das Radar)', parts.length >= 6 && !bad.length, bad.join(' | ') || parts.join(', '));
  const sets = (keys) => new RegExp(`(?:\\.|\\b)(?:hourly|daily|h|dl|hl|out)\\.(?:${keys})(?:\\[[^\\]]+\\])?\\s*=(?!=)`);
  const all = readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js'));
  const outside = (keys, ...also) => all.filter((f) => !['api.js', 'settle.js', 'rain-soon.js', 'days.js', ...also].includes(f) && sets(keys).test(plain(`js/${f}`)));
  // Menge und Risiko als Zutat: die Mischung der Rechnungen (rain.js) und die Messwerte vergangener Stunden (sunobs.js)
  const writes = [...outside('code|snow|popMax|segPop|precipHours'), ...outside('precip|pop', 'rain.js', 'sunobs.js')];
  check('Keine andere Datei ändert Symbol, Menge oder Risiko', !writes.length, writes.join(', '));
  // Die Grenze für Regen steht in einer Regel: Wer sie sonst liest, würde eine zweite aufmachen
  const limit = all.filter((f) => /\bRAIN_FROM\b/.test(plain(`js/${f}`)) && !['rain.js', 'settle.js', 'days.js', 'rain-soon.js'].includes(f));
  check('Nur Regenregel, Abschluss, Zusammenfassen und Radar kennen die Grenze für Regen', !limit.length, limit.join(', '));
  // Ansichten lesen die abgeglichenen Daten (ctx.today, ctx.shown), nie die Rohdaten der Vorhersage
  const views = all.filter((f) => /^(ui-|charts|fx|share)/.test(f));
  const raw = views.filter((f) => /\bfc\??\.data\??\.(?!tz\b)/.test(plain(`js/${f}`)) || imports(`js/${f}`).some((m) => m === 'settle.js')
    || /\b(?:normalizeForecast|withRadar|withRain|withPast|closeSky|withStation|withMosmix|blendForecast|blendRamp)\b/.test(plain(`js/${f}`)));
  check('Keine Ansicht liest Rohdaten der Vorhersage', views.length > 5 && !raw.length, raw.join(', '));
  // Wetter an einem Ort zu einer Zeit: nur aus js/place-weather.js und js/rain-answer.js. Radarkarte, Favoriten und Übung zeichnen bloß
  const own = ['radar-place.js', 'radar.js', 'howto.js', 'ui-favs.js', 'ui-today.js', 'side.js', 'fav-menu.js', 'app.js']
    .flatMap((f) => (plain(`js/${f}`).match(/\b(?:timeline|rainText|codeForRate|nowCode|weatherAt|judgePast|rainSoon)\(/g) || []).map((x) => `${f}: ${x}`));
  check('Radarkarte und Listen rechnen kein eigenes Wetter', !own.length, own.join(', '));
}

// ---------- Jeder Konfigurationswert wird benutzt ----------
{
  const code = [...readdirSync(join(ROOT, 'js')).filter((n) => n.endsWith('.js')).map((n) => `js/${n}`), 'sw.js'].map(read).join('\n');
  const configs = readdirSync(join(ROOT, 'js/config')).filter((n) => n.endsWith('.js'));
  const configSrc = configs.map((n) => read(`js/config/${n}`)).join('\n');
  const mods = { thresholds: TH, sources: SRC, timing: TM, display: DSP, palette: PAL, tuning: TUN };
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

// ---------- Jeder Export wird irgendwo importiert (App, Tests oder Werkzeuge) ----------
{
  const files = (dir, ext) => readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(ext)).map((n) => `${dir}/${n}`);
  const mods = files('js', '.js');
  const users = [...mods, ...files('js/config', '.js'), ...files('tests', '.mjs'), ...files('tests', '.cjs'), ...files('tools', '.mjs'), ...files('tools', '.cjs')];
  const imported = new Map(); // Modul -> Namen ('*': alles)
  const add = (from, file, names) => {
    const mod = posix.normalize(posix.join(posix.dirname(file), from));
    if (!imported.has(mod)) imported.set(mod, new Set());
    for (const n of names) imported.get(mod).add(n);
  };
  for (const f of users) {
    const src = read(f);
    for (const [, list, from] of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)) add(from, f, list.split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean));
    for (const [, list, from] of src.matchAll(/const\s*\{([^}]*)\}\s*=\s*await import\('([^']+)'\)/g)) add(from.replace(/^\.\/js\//, '../js/'), f, list.split(',').map((x) => x.trim().split(/\s*:\s*/)[0]).filter(Boolean));
    for (const [, alias, from] of src.matchAll(/import\s*\*\s*as\s*(\w+)\s*from\s*'([^']+)'/g)) add(from, f, [...src.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, 'g'))].map((m) => m[1]));
  }
  const unused = mods.flatMap((m) => [...read(m).matchAll(/^export\s+(?:async\s+)?(?:const|let|function\*?|class)\s+(\w+)/gm)]
    .map(([, n]) => n).filter((n) => !imported.get(m)?.has(n)).map((n) => `${m}: ${n}`));
  check('Jeder Export wird irgendwo importiert (sonst „export“ weglassen oder löschen)', !unused.length, unused.join(', '));
}

// ---------- Jeder Import findet seinen Export (auch in tests/ und tools/, die die App selbst nie lädt) ----------
{
  const files = (dir, ext) => readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(ext)).map((n) => `${dir}/${n}`);
  const users = [...files('js', '.js'), ...files('js/config', '.js'), ...files('tests', '.mjs'), ...files('tests', '.cjs'),
    ...files('tools', '.mjs'), ...files('tools', '.cjs')];
  const exportsOf = new Map(); // Modul -> exportierte Namen (null: Datei fehlt)
  const names = (mod) => {
    if (!exportsOf.has(mod)) {
      let src = null;
      try { src = read(mod); } catch { /* Datei fehlt */ }
      exportsOf.set(mod, src && new Set([
        ...[...src.matchAll(/^export\s+(?:async\s+)?(?:const|let|function\*?|class)\s+([\w$]+)/gm)].map((m) => m[1]),
        ...[...src.matchAll(/^export\s*\{([^}]*)\}/gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()).filter(Boolean)),
      ]));
    }
    return exportsOf.get(mod);
  };
  const broken = [];
  const need = (file, from, list) => {
    if (!from.startsWith('.') || !from.endsWith('.js')) return;
    const mod = posix.normalize(posix.join(posix.dirname(file), from));
    const have = names(mod);
    if (!have) { broken.push(`${file}: ${from} fehlt`); return; }
    for (const n of list) if (!have.has(n)) broken.push(`${file}: ${n} aus ${from}`);
  };
  for (const f of users) {
    const src = read(f);
    for (const [, list, from] of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'([^']+)'/g)) need(f, from, list.split(',').map((x) => x.trim().split(/\s+as\s+/)[0]).filter(Boolean));
    for (const [, list, from] of src.matchAll(/const\s*\{([^}]*)\}\s*=\s*await import\('([^']+)'\)/g)) need(f, from.replace(/^\.\/js\//, '../js/'), list.split(',').map((x) => x.trim().split(/\s*:\s*/)[0]).filter(Boolean));
    for (const [, alias, from] of src.matchAll(/import\s*\*\s*as\s*(\w+)\s*from\s*'([^']+)'/g)) need(f, from, [...new Set([...src.matchAll(new RegExp(`\\b${alias}\\.(\\w+)`, 'g'))].map((m) => m[1]))]);
  }
  check('Jeder Import findet seinen Export (sonst bricht z. B. der Wartungs-Check beim Start ab)', !broken.length, broken.join(', '));
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Prüfungen zur Konfiguration bestanden');
process.exit(fail ? 1 : 0);
