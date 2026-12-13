// Dezente Wetter-Animationen (reines CSS, keine Schleife in JS).
// Positionen sind fest (Pseudo-Zufall mit Startwert), die Animationsphase hängt an der Uhrzeit:
// Wird die Ansicht neu gezeichnet (z. B. jede Minute), läuft die Bewegung nahtlos weiter.
// Bei "Bewegung reduzieren" blendet das CSS alle Effekte aus. Mengen und Tempi: FX in js/config/display.js.
import { WIND_FX_KMH } from './config/thresholds.js';
import { FX } from './config/display.js';
import { lcg } from './math.js';
import { FEW, WMO, SNOW_CODES, DRIZZLE_CODES, isFog, isThunder } from './weathercodes.js';

/** Negative Verzögerung passend zur Uhrzeit, damit ein Neuzeichnen die Phase nicht zurücksetzt */
const phase = (dur, off = 0) => `-${(((Date.now() / 1000) + off * dur) % dur).toFixed(2)}s`;
const f1 = (x) => x.toFixed(1);
/** Wert im Bereich [von, bis] an der Stelle u (0…1) */
const span = ([a, b], u) => a + u * (b - a);
const clamp = ([lo, hi], v) => Math.max(lo, Math.min(hi, v));

/** n fallende Teilchen (Tropfen oder Flocken) in einer Ebene */
function particles(kind, n, { seed = 1, dur = FX.particle.dur, size = FX.particle.size } = {}) {
  const r = lcg(seed);
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(dur, r());
    const s = span(size, r());
    out += `<i class="fx-${kind}" style="--x:${f1((i + r() * FX.particle.jitter) * (100 / n))}%;--t:${t.toFixed(2)}s;--d:${phase(t, r())};--s:${s.toFixed(2)};--o:${span(FX.particle.opacity, r()).toFixed(2)}"></i>`;
  }
  return out;
}

function clouds(n, seed = FX.seed.cloud) {
  const r = lcg(seed);
  const c = FX.cloud;
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(c.dur, r());
    out += `<i class="fx-cloud" style="--y:${f1(span(c.top, r()))}%;--w:${Math.round(span(c.widthPx, r()))}px;--t:${t.toFixed(0)}s;--d:${phase(t, i / n + r() * c.jitter)}"></i>`;
  }
  return out;
}

function stars(n, seed = FX.seed.star) {
  const r = lcg(seed);
  const c = FX.star;
  let out = '';
  for (let i = 0; i < n; i++) {
    const t = span(c.dur, r());
    out += `<i class="fx-star" style="--x:${f1(r() * 100)}%;--y:${f1(r() * c.top)}%;--s:${span(c.size, r()).toFixed(2)};--t:${t.toFixed(2)}s;--d:${phase(t, r())}"></i>`;
  }
  return out;
}

/** Hintergrund-Ebene für den Wetterkopf nach WMO-Code */
export function heroFx(code, isDay) {
  if (code == null) return '';
  const H = FX.hero;
  let inner = '', cls = '';
  const rain = (n, dur) => particles('drop', n, { seed: FX.seed.drop, dur });
  if (code === FEW.drizzle || code === FEW.rain) {
    inner = clouds(H.few.clouds) + rain(H.few.drops, H.few.dur); // vereinzelt: wenige Tropfen
    cls = code === FEW.drizzle ? 'fx-drizzle' : '';
  } else if (code === FEW.snow) {
    inner = particles('flake', H.fewSnow.flakes, { seed: FX.seed.flake, dur: H.fewSnow.dur, size: H.fewSnow.size });
  } else if (code <= WMO.mostlyClear) {
    inner = isDay ? '<i class="fx-glow"></i>' : stars(H.stars);
    cls = isDay ? 'fx-sun' : 'fx-night';
  } else if (code <= WMO.overcast) {
    inner = clouds(code === WMO.overcast ? H.clouds.overcast : H.clouds.partly);
  } else if (isFog(code)) {
    inner = '<i class="fx-fog"></i><i class="fx-fog fx-fog2"></i>';
  } else if (isThunder(code)) {
    inner = clouds(H.storm.clouds) + rain(H.storm.drops, H.storm.dur) + '<i class="fx-flash"></i>';
    cls = 'fx-storm';
  } else if (SNOW_CODES.has(code)) {
    inner = particles('flake', H.snow[code] ?? H.snowDefault, { seed: FX.seed.flake, dur: H.snowDur, size: H.snowSize });
  } else {
    // Niesel, Regen, Schauer (inkl. gefrierend)
    const drizzle = DRIZZLE_CODES.has(code);
    inner = rain(H.rain[code] ?? H.rainDefault, drizzle ? H.drizzleDur : H.rainDur);
    cls = drizzle ? 'fx-drizzle' : '';
  }
  return `<div class="fx ${cls}" aria-hidden="true">${inner}</div>`;
}

/** Tropfen/Flocken für die Niederschlagskachel – nur wenn aktuell Niederschlag fällt (> 0) */
export function precipFx(now, snow) {
  if (!(now > 0)) return '';
  const T = FX.tile;
  const n = Math.round(clamp([T.min, T.max], T.base + Math.sqrt(now) * T.perSqrtMm));
  const look = snow ? T.snow : T.rain;
  return `<div class="fx fx-tile" aria-hidden="true">${particles(snow ? 'flake' : 'drop', n, { seed: FX.seed.tile, ...look })}</div>`;
}

/** s je Durchlauf der Windlinien im Kompass (js/dials.js); null = keine Linien */
export function streakTime(kmh) {
  if (!(kmh >= WIND_FX_KMH.streaks)) return null;
  return clamp(FX.streaks.dur, FX.streaks.k / Math.sqrt(kmh));
}

/** Pendeln des Windpfeils: Ausschlag nach Böigkeit, Tempo nach Windstärke */
export function swayStyle(wind, gust) {
  if (!(wind >= WIND_FX_KMH.sway)) return '';
  const S = FX.sway;
  const gusty = Math.max(0, (gust ?? wind) - wind);
  const amp = Math.min(S.maxDeg, S.base + gusty / S.perDeg);
  const t = clamp(S.dur, S.k / Math.sqrt(wind + S.offset));
  return `--amp:${amp.toFixed(1)}deg;--t:${t.toFixed(2)}s;--d:${phase(t)}`;
}

export { phase as fxPhase };
