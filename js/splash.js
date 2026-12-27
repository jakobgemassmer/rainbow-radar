// Startbild: der Regenbogen des Logos baut sich auf, während dahinter die App startet. Eigenes Modul neben js/app.js,
// damit es sofort läuft und nie auf Daten wartet: Nach RAINBOW_S und HOLD_S ist es vorbei, ob geladen ist oder nicht. Antippen
// beendet es gleich. Ob es überhaupt erscheint (nur beim allerersten Öffnen, nicht bei „Bewegung reduzieren“), entscheidet
// js/theme-boot.js vor dem ersten Zeichnen; dort steht auch die Sicherung, falls dieses Modul nicht läuft.
import { rainbow, RAINBOW_S, RAINBOW_FROM_S, RAINBOW_THEME } from './rainbow.js';
import { splashOn, paintStatusBar } from './stage.js';
import { cssMs } from './css-vars.js';

const NAME_AT_S = 1;       // ab hier erscheint der Name
const STEP_MAX_S = 0.05;   // stockt ein Bild (die App startet gleichzeitig), geht es hier weiter statt zu springen …
const HOLD_S = 0.25;       // so lange steht das fertige Logo
const LATEST_S = 2.25;     // … aber höchstens bis hier

const box = document.getElementById('splash');

function run() {
  const draw = rainbow(box.querySelector('canvas'), RAINBOW_THEME.splash);
  let t = RAINBOW_FROM_S, first = 0, last = 0, over = false;
  const end = () => {
    if (over) return;
    over = true;
    box.classList.add('out');
    setTimeout(() => {
      document.documentElement.classList.remove('splash-on');
      paintStatusBar();
      box.remove();
    }, cssMs('--splash-fade-ms'));
  };
  box.addEventListener('pointerdown', end, { once: true });
  const frame = (now) => {
    if (!box.isConnected) return;
    first ||= now;
    t += Math.min(STEP_MAX_S, (now - (last || now)) / 1000);
    last = now;
    draw(t);
    if (t >= NAME_AT_S) box.classList.add('named');
    if (t >= RAINBOW_S + HOLD_S || now - first > LATEST_S * 1000) end();
    requestAnimationFrame(frame);
  };
  paintStatusBar();
  requestAnimationFrame(frame);
}

if (box && splashOn()) run();
else box?.remove();
