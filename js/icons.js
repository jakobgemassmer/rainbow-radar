// Schlanke, einheitliche Wetter-Icons als SVG-Sprite (<symbol>), einmal ins DOM
// eingefügt und per <use href="#wx-…"> referenziert. Farben über CSS-Variablen,
// damit Hell/Dunkel automatisch passt.
import { esc } from './util.js';

const SUN_RAYS = (cx, cy, r1, r2, hidden) => {
  let d = '';
  for (let i = 0; i < 8; i++) {
    if (hidden.includes(i)) continue;
    const a = (Math.PI / 4) * i;
    const x1 = cx + Math.cos(a) * r1, y1 = cy + Math.sin(a) * r1;
    const x2 = cx + Math.cos(a) * r2, y2 = cy + Math.sin(a) * r2;
    d += `M${x1.toFixed(1)} ${y1.toFixed(1)}L${x2.toFixed(1)} ${y2.toFixed(1)}`;
  }
  return d;
};

// hidden: Strahlen, die ganz hinter einer Wolke liegen (0 = rechts, dann im Uhrzeigersinn in 45°-Schritten)
const sun = (cx, cy, s, hidden = []) =>
  `<g><path d="${SUN_RAYS(cx, cy, 15 * s, 21 * s, hidden)}" stroke="var(--ic-sun)" stroke-width="${3.4 * s}" stroke-linecap="round" fill="none"/>` +
  `<circle cx="${cx}" cy="${cy}" r="${10.5 * s}" fill="var(--ic-sun)"/></g>`;

// Sichelmond, auf Kreis mit Radius 20 um (32,32) normiert
const moon = (cx, cy, s) =>
  `<path transform="translate(${cx} ${cy}) scale(${s}) translate(-32 -32)" d="M38 12.6A20 20 0 1 0 51.4 40 16 16 0 0 1 38 12.6Z" fill="var(--ic-moon)"/>`;

// Wolke: Grundform ~ x 6..58, y 16..50
const CLOUD = 'M19 50H46.5A11.5 11.5 0 0 0 48.3 27.2A16 16 0 0 0 18.6 25.4A12.4 12.4 0 0 0 19 50Z';
const cloud = (tx = 0, ty = 0, s = 1, fill = 'var(--ic-cloud)') =>
  `<path transform="translate(${tx} ${ty}) scale(${s})" d="${CLOUD}" fill="${fill}"/>`;

// ---------- Bewölkungsstufen: Sonne, Mond und Wolken durch eine Lücke voneinander getrennt ----------
// Wolke [x, y, s] nach der linken oberen Ecke ihrer Umrissbox
const boxed = ([x, y, s]) => `translate(${(x - 6.6 * s).toFixed(2)} ${(y - 14.6 * s).toFixed(2)}) scale(${s})`;
const cloudAt = (c, fill) => `<path transform="${boxed(c)}" d="${CLOUD}" fill="${fill}"/>`;
// helle Wolke; in Listen auf hellem Grund mit dünnem Rand (--ic-cloud-line, sonst durchsichtig)
const lightCloud = (c, fill) => `<path transform="${boxed(c)}" d="${CLOUD}" fill="${fill}" stroke="var(--ic-cloud-line)" stroke-width="${(1.4 / c[2]).toFixed(2)}" stroke-linejoin="round"/>`;
const GAP = 2.8;
let masks = 0;
/** inner mit einer Lücke rund um die Wolken, die davor liegen */
const behind = (inner, clouds) => {
  const id = `wx-gap-${++masks}`;
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="64"><path d="M0 0H64V64H0Z" fill="#fff"/>` +
    clouds.map((c) => `<path transform="${boxed(c)}" d="${CLOUD}" fill="#000" stroke="#000" stroke-width="${((2 * GAP) / c[2]).toFixed(2)}" stroke-linejoin="round"/>`).join('') +
    `</mask><g mask="url(#${id})">${inner}</g>`;
};
const FEW_CLOUDS = [[37, 7.5, 0.45], [2.5, 36.5, 0.48]], ONE_CLOUD = [14, 27.4, 0.86];
const FRONT = [5, 24, 0.82], BACK = [29.5, 18, 0.61];            // Stark bewölkt
const DEEP_FRONT = [5, 21, 0.88], DEEP_BACK = [24, 9, 0.68];     // Bedeckt
const mostlyClear = (orb) => behind(orb, FEW_CLOUDS) + FEW_CLOUDS.map((c) => lightCloud(c, 'var(--ic-cloud-white)')).join('');
const partly = (orb) => behind(orb, [ONE_CLOUD]) + lightCloud(ONE_CLOUD, 'var(--ic-cloud-mid)');
const mostlyCloudy = (orb) => behind(behind(orb, [BACK]) + cloudAt(BACK, 'var(--ic-cloud-mid-back)'), [FRONT]) + lightCloud(FRONT, 'var(--ic-cloud-mid)');
const overcast = behind(cloudAt(DEEP_BACK, 'var(--ic-cloud-deep-back)'), [DEEP_FRONT]) + cloudAt(DEEP_FRONT, 'var(--ic-cloud-deep)');

const drop = (x, y, len = 7) =>
  `<path d="M${x} ${y}l-2.4 ${len}" stroke="var(--ic-rain)" stroke-width="3.2" stroke-linecap="round"/>`;
const dot = (x, y) => `<circle cx="${x}" cy="${y}" r="1.9" fill="var(--ic-rain)"/>`;
const flake = (x, y, r = 3.6) => {
  let d = '';
  for (let i = 0; i < 3; i++) {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    d += `M${(x - Math.cos(a) * r).toFixed(1)} ${(y - Math.sin(a) * r).toFixed(1)}L${(x + Math.cos(a) * r).toFixed(1)} ${(y + Math.sin(a) * r).toFixed(1)}`;
  }
  return `<path d="${d}" stroke="var(--ic-snow)" stroke-width="2.2" stroke-linecap="round"/>`;
};
/** Eisfläche mit Glanz: Darauf wird Regen zu Glatteis */
const ice = '<path d="M12 59.2H52" stroke="var(--ic-ice)" stroke-width="5.4" stroke-linecap="round"/><path d="M18 58.2h9M32 58.2h4" stroke="var(--ic-ice-shine)" stroke-width="1.7" stroke-linecap="round"/>';
const hail = (x, y) => `<circle cx="${x}" cy="${y}" r="2.6" fill="var(--ic-hail)"/>`;
const bolt = (tx, ty, s = 1) =>
  `<path transform="translate(${tx} ${ty}) scale(${s})" d="M35 36 26 50h7l-3 11 11-16h-7l4-9Z" fill="var(--ic-bolt)" stroke="var(--ic-bolt)" stroke-width="1" stroke-linejoin="round"/>`;

// Wolke nach oben gerückt, damit unten Platz für Niederschlag bleibt
const upperCloud = (fill) => cloud(1, -6, 0.97, fill);

const below = {
  drizzle: dot(22, 52) + dot(32, 55) + dot(42, 52),
  rain2: drop(28, 50) + drop(40, 50),
  rain: drop(23, 49) + drop(33, 51) + drop(43, 49),
  heavy: drop(19, 48) + drop(27, 51) + drop(35, 48) + drop(43, 51) + drop(51, 48),
  sleet: drop(23.2, 49) + flake(33, 52.5) + drop(45.2, 49), // Flocke unter der Wolkenmitte, genau zwischen den schrägen Strichen
  snow2: flake(27, 54) + flake(39, 54),
  snow: flake(22, 53) + flake(33, 57) + flake(44, 53),
  snow4: flake(18, 52) + flake(28, 57) + flake(38, 52) + flake(48, 57),
  snow5: flake(15, 52, 3.1) + flake(24.5, 57, 3.1) + flake(34, 52, 3.1) + flake(43.5, 57, 3.1) + flake(53, 52, 3.1),
  // Hagel neben dem Blitz (Blitz belegt etwa x 26–41)
  hail3: hail(18, 54) + hail(45, 54) + hail(51, 59),
  hail5: hail(14, 52) + hail(21, 58) + hail(40, 58) + hail(46, 52) + hail(52, 58),
};

const ICONS = {
  'clear-day': sun(32, 32, 1),
  'clear-night': moon(32, 32, 1),
  'mostly-clear-day': mostlyClear(sun(32.5, 31, 0.92, [3, 7])),
  'mostly-clear-night': mostlyClear(moon(32.5, 31, 0.92)),
  'partly-day': partly(sun(28.6, 23, 0.82, [1, 2])),
  'partly-night': partly(moon(28.6, 23, 0.82)),
  'mostly-cloudy-day': mostlyCloudy(sun(23, 24, 0.8, [0, 1, 2, 3])),
  'mostly-cloudy-night': mostlyCloudy(moon(23, 24, 0.8)),
  cloudy: overcast,
  fog:
    cloud(4, -6, 0.88) +
    `<path d="M12 46H52M18 53H46M12 60H40" stroke="var(--ic-fog)" stroke-width="3.4" stroke-linecap="round"/>`,
  'fog-freezing':
    cloud(4, -6, 0.88) +
    `<path d="M12 46H46M18 53H42M12 60H36" stroke="var(--ic-fog)" stroke-width="3.4" stroke-linecap="round"/>` +
    flake(53, 50) + flake(48, 59),
  drizzle: upperCloud() + below.drizzle,
  // „Vereinzelt“: einzelner Tropfen bzw. einzelne Flocke
  'few-drizzle': upperCloud() + dot(28, 53) + dot(38, 56),
  'few-rain': upperCloud() + drop(34, 50),
  'few-snow': upperCloud() + flake(33, 55),
  'rain-light': upperCloud() + below.rain2,
  rain: upperCloud() + below.rain,
  'heavy-rain': upperCloud('var(--ic-cloud-dark)') + below.heavy,
  'freezing-rain': upperCloud() + drop(26, 46.5, 5.5) + drop(40, 46.5, 5.5) + ice,
  sleet: upperCloud() + below.sleet, // Regen und Schnee
  'snow-light': upperCloud() + below.snow2,
  snow: upperCloud() + below.snow,
  'heavy-snow': upperCloud('var(--ic-cloud-dark)') + below.snow5,
  'showers-light-day': sun(20, 17, 0.55) + cloud(4, -2, 0.92) + below.rain2,
  'showers-light-night': moon(20, 17, 0.55) + cloud(4, -2, 0.92) + below.rain2,
  'showers-day': sun(20, 17, 0.55) + cloud(4, -2, 0.92) + below.rain,
  'showers-night': moon(20, 17, 0.55) + cloud(4, -2, 0.92) + below.rain,
  'heavy-showers-day': sun(20, 17, 0.55) + cloud(4, -2, 0.92, 'var(--ic-cloud-dark)') + below.heavy,
  'heavy-showers-night': moon(20, 17, 0.55) + cloud(4, -2, 0.92, 'var(--ic-cloud-dark)') + below.heavy,
  'snow-showers-day': sun(20, 17, 0.55) + cloud(4, -2, 0.92) + below.snow2,
  'snow-showers-night': moon(20, 17, 0.55) + cloud(4, -2, 0.92) + below.snow2,
  'heavy-snow-showers-day': sun(20, 17, 0.55) + cloud(4, -2, 0.92, 'var(--ic-cloud-dark)') + below.snow4,
  'heavy-snow-showers-night': moon(20, 17, 0.55) + cloud(4, -2, 0.92, 'var(--ic-cloud-dark)') + below.snow4,
  thunder: upperCloud('var(--ic-cloud-dark)') + bolt(0, -2, 1) + drop(18, 49) + drop(48, 49),
  'thunder-hail': upperCloud('var(--ic-cloud-dark)') + bolt(0, -2, 1) + below.hail3,
  'thunder-hail-heavy': upperCloud('var(--ic-cloud-dark)') + bolt(0, -2, 1) + below.hail5,
  unknown: cloud(0, 4, 0.95) + `<text x="32" y="44" text-anchor="middle" font-size="18" font-weight="700" fill="var(--label2)">?</text>`,
};

/** Thermometer mit farbiger Säule (Farbe: currentColor, im Klima var(--thermo)) */
export const THERMO = '<path d="M25 37V13a7 7 0 0 1 14 0v24a12 12 0 1 1-14 0Z" fill="none" stroke="var(--label2)" stroke-width="5" stroke-linejoin="round"/><path d="M32 46V24" stroke="currentColor" stroke-width="6" stroke-linecap="round"/><circle cx="32" cy="46" r="7" fill="currentColor"/>';

// UI-Symbole (Linien-Icons im SF-Symbols-Stil)
const UI = {
  today: '<path d="M32 10v6M32 48v6M10 32h6M48 32h6M16.4 16.4l4.3 4.3M43.3 43.3l4.3 4.3M16.4 47.6l4.3-4.3M43.3 20.7l4.3-4.3" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="32" r="10" fill="none" stroke="currentColor" stroke-width="4"/>',
  forecast: '<rect x="10" y="14" width="44" height="40" rx="7" fill="none" stroke="currentColor" stroke-width="4"/><path d="M10 26h44M22 9v9M42 9v9" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><path d="M19 35h6M29 35h6M39 35h6M19 44h6M29 44h6" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
  radar: '<circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="4"/><circle cx="32" cy="32" r="12" fill="none" stroke="currentColor" stroke-width="3.5" opacity=".7"/><path d="M32 32 47 17" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="32" r="3.5" fill="currentColor"/>',
  climate: '<path d="M25 37V15a7 7 0 0 1 14 0v22a12 12 0 1 1-14 0Z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><path d="M32 45V24" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="46" r="5.5" fill="currentColor"/>',
  places: '<path d="M32 56s-17-15.6-17-29a17 17 0 0 1 34 0c0 13.4-17 29-17 29Z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/><circle cx="32" cy="27" r="6.5" fill="none" stroke="currentColor" stroke-width="4"/>',
  refresh: '<path d="M50 32a18 18 0 1 1-5.3-12.7" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><path d="M47 9v12H35" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  location: '<path d="M54 10 10 29.5l19 4.5 4.5 19L54 10Z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>',
  'location-fill': '<path d="M54 10 10 29.5l19 4.5 4.5 19L54 10Z" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>',
  star: '<path d="m32 9 6.9 14.6 16 1.9-11.8 11 3.1 15.8L32 44.4l-14.2 7.9 3.1-15.8-11.8-11 16-1.9L32 9Z" fill="none" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>',
  'star-fill': '<path d="m32 9 6.9 14.6 16 1.9-11.8 11 3.1 15.8L32 44.4l-14.2 7.9 3.1-15.8-11.8-11 16-1.9L32 9Z" fill="currentColor" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>',
  search: '<circle cx="28" cy="28" r="15" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="m39 39 13 13" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
  close: '<path d="M18 18l28 28M46 18 18 46" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
  share: '<path d="M22 26h-6v28h32V26h-6" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round" stroke-linecap="round"/><path d="M32 38V8M22 18l10-10 10 10" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  // Android-Variante (drei verbundene Punkte, wie im Material-Design)
  'share-android': '<g fill="none" stroke="currentColor" stroke-width="4.5"><circle cx="46" cy="14" r="7"/><circle cx="18" cy="32" r="7"/><circle cx="46" cy="50" r="7"/><path d="M24 28.5l16-11M24 35.5l16 11"/></g>',
  install: '<path d="M32 10v30M20 28l12 12 12-12" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 44v8h40v-8" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  plus: '<path d="M32 14v36M14 32h36" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
  minus: '<circle cx="32" cy="32" r="22" fill="currentColor"/><path d="M21 32h22" stroke="#fff" stroke-width="5" stroke-linecap="round"/>',
  check: '<path d="m15 33 11 11 23-24" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  chevron: '<path d="m24 14 18 18-18 18" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  arrow: '<path d="M32 8v44M18 38l14 14 14-14" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  warning: '<path d="M32 9 57 53H7L32 9Z" fill="currentColor"/><path d="M32 25v14" stroke="var(--warn-fg, #000)" stroke-width="5" stroke-linecap="round"/><circle cx="32" cy="46" r="3" fill="var(--warn-fg, #000)"/>',
  info: '<circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="4"/><path d="M32 29v14" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="21" r="3" fill="currentColor"/>',
  offline: '<path d="M8 25a35 35 0 0 1 48 0M15 33a25 25 0 0 1 34 0M22 41a15 15 0 0 1 20 0" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="49" r="3.5" fill="currentColor"/><path d="M12 12l40 40" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
  drop: '<path d="M32 8S16 28 16 39a16 16 0 0 0 32 0C48 28 32 8 32 8Z" fill="currentColor"/>',
  // so hoch wie der Tropfen und auf derselben Mitte
  flake: '<path d="M32 11.25v40.5M14.5 21.4l35 20.2M14.5 41.6l35-20.2M26.7 14.8l5.3 4.4 5.3-4.4M26.7 48.2l5.3-4.4 5.3 4.4" fill="none" stroke="currentColor" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M21 12.5v39a2 2 0 0 0 3 1.7l31-19.5a2 2 0 0 0 0-3.4L24 10.8a2 2 0 0 0-3 1.7Z" fill="currentColor"/>',
  pause: '<rect x="15" y="11" width="12" height="42" rx="3" fill="currentColor"/><rect x="37" y="11" width="12" height="42" rx="3" fill="currentColor"/>',
  clock: '<circle cx="32" cy="32" r="22" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M32 19v14l9 6" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  chart: '<path d="M10 10v44h44" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><path d="m18 42 10-13 9 7 14-19" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  gear: '<g fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"><circle cx="32" cy="32" r="8"/><path d="M27.2 14.7L27.9 8.3L36.1 8.3L36.8 14.7L40.9 16.3L45.9 12.4L51.6 18.1L47.7 23.1L49.3 27.2L55.7 27.9L55.7 36.1L49.3 36.8L47.7 40.9L51.6 45.9L45.9 51.6L40.9 47.7L36.8 49.3L36.1 55.7L27.9 55.7L27.2 49.3L23.1 47.7L18.1 51.6L12.4 45.9L16.3 40.9L14.7 36.8L8.3 36.1L8.3 27.9L14.7 27.2L16.3 23.1L12.4 18.1L18.1 12.4L23.1 16.3Z"/></g>',
  sliders: '<g fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"><path d="M11 20h24M51 20h2M11 44h2M29 44h24"/><circle cx="43" cy="20" r="7"/><circle cx="21" cy="44" r="7"/></g>',
  sun: '<circle cx="32" cy="32" r="10" fill="none" stroke="currentColor" stroke-width="4.5"/><path d="M32 9v6M32 49v6M9 32h6M49 32h6M15.7 15.7l4.3 4.3M44 44l4.3 4.3M15.7 48.3l4.3-4.3M44 20l4.3-4.3" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
  wind: '<path d="M8 25h29a8 8 0 1 0-8-8M8 35h41a8 8 0 1 1-8 8M8 45h19" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
  overview: '<g fill="none" stroke="currentColor" stroke-width="4.5"><rect x="9" y="9" width="20" height="46" rx="5"/><rect x="37" y="9" width="18" height="19" rx="5"/><rect x="37" y="36" width="18" height="19" rx="5"/></g>',
  expand: '<path d="M38 11h15v15M26 53H11V38M53 11 36 28M11 53l17-17" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  shield: '<path d="M32 8l19 8v14c0 13-8 22-19 26-11-4-19-13-19-26V16l19-8Z" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linejoin="round"/><path d="m23 32 7 7 12-13" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>',
  'zoom-out': '<path d="M14 32h36" stroke="currentColor" stroke-width="4.5" stroke-linecap="round"/>',
};

export function injectSprite() {
  if (document.getElementById('rr-sprite')) return;
  const sym = (prefix, obj) =>
    Object.entries(obj)
      .map(([k, v]) => `<symbol id="${prefix}${k}" viewBox="0 0 64 64">${v}</symbol>`)
      .join('');
  const wrap = document.createElement('div');
  wrap.innerHTML = `<svg id="rr-sprite" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">${sym('wx-', ICONS)}${sym('ui-', UI)}</svg>`;
  document.body.prepend(wrap.firstChild);
}

/** Wetter-Icon als Inline-SVG-String. label leer => dekorativ. */
export function wxIcon(key, cls = 'wx', label = '') {
  const k = ICONS[key] ? key : 'unknown';
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return `<svg class="${cls}" ${a11y} focusable="false"><use href="#wx-${k}"/></svg>`;
}

export function uiIcon(key, cls = 'ui-ic') {
  return `<svg class="${cls}" aria-hidden="true" focusable="false"><use href="#ui-${key}"/></svg>`;
}

/** Symbol vor der Risiko-Angabe: Tropfen (Regen), Flocke (Schnee) oder beides (gemischt), siehe precipKind */
export function popIcon(kind) {
  const drop = uiIcon('drop', 'ui-ic drop-ic'), flake = uiIcon('flake', 'ui-ic flake-ic');
  return `<span class="pop-ics">${kind === 'snow' ? flake : kind === 'mix' ? drop + flake : drop}</span>`;
}
