// Alle Ansichten sind sich einig: Kopf, Stundenleiste, Regensatz, Ortsschild, Blase, Favoriten und Vorschau sagen für denselben
// Ort dasselbe – geprüft über viele zufällige Lagen (tests/lagen.mjs). Neue Ansicht, neuer Satz? Dann gehört der Vergleich hierher.
// Was davon im Browser steht, prüft tests/e2e.cjs. Aufruf: node tests/einig.test.mjs [Anzahl] [Startwert]
import { createRequire } from 'node:module';
import { getForecast, getShortForecast } from '../js/api.js';
import { viewData } from '../js/view-data.js';
import { placeWeather, placeRadar, placeToday } from '../js/place-weather.js';
import { rainAnswer } from '../js/rain-answer.js';
import { dayText } from '../js/day-text.js';
import { dayPhrase } from '../js/day-phrase.js';
import { daySegments } from '../js/days.js';
import { isPrecipCode } from '../js/wx.js';
import { FEW_CODES, isThunder, wxText } from '../js/weathercodes.js';
import { MIN_PRECIP, WARN_CONFIG } from '../js/config/thresholds.js';
import { mergeWarnings, dwdSays } from '../js/warnings.js';
import { lagen, radar, T0 } from './lagen.mjs';

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const realNow = Date.now, HOUR = 3600, MIN5 = 300;

// ---------- Zufällige Lagen ----------
{
  const N = +process.argv[2] || 600, broken = new Map(), seen = { regen: 0, trocken: 0, vorhersage: 0, echo: 0, schild: 0, morgen: 0, nachts: 0 };
  for (const { n, nowTs, d, kind, rain, spread, hires, mos, obs, seenHours } of lagen(N, +process.argv[3] || 20261227)) {
    Date.now = () => nowTs * 1000;
    const bad = (rule, info) => { const b = broken.get(rule); if (b) b.n++; else broken.set(rule, { n: 1, info: `#${n} (Radar ${kind}) ${info}` }); };
    const v = viewData(d, rain, spread, { obs, hires, mos, past: seenHours }, nowTs), { data: today, p } = v.today, h = today.hourly, i = today.hourIndex;
    const past = Array.from({ length: 24 }, (_, k) => ({ t: (rain?.t0 ?? nowTs) - (24 - k) * MIN5, cover: k % 5 ? 0 : 1, rate: 1, snow: false, sure: true }));
    const pts = placeRadar(v.today, past), at = (t, on = pts) => placeWeather(v.today, t, on), wet = (w) => isPrecipCode(w.code);

    // Kopf = Stunde „Jetzt“ = Schild und Blase am neuesten Radarbild = Favorit
    const now = at(null);
    if (now.code !== h.code[i] || now.temp !== h.temp[i] || now.word !== wxText(today.current.code, today.current.isDay)) bad('Jetzt überall gleich', `${now.code}/${h.code[i]}, ${now.temp}/${h.temp[i]}`);

    // Regler auf der vollen Stunde = Stundenleiste
    for (const k of [i + 1, i + 2]) {
      const w = at(h.time[k]), of = p?.filter((x) => x.t >= h.time[k] && x.t < h.time[k] + HOUR) ?? [];
      seen.schild += !!of.length;
      if (Math.abs(w.temp - h.temp[k]) > 1e-9) bad('Volle Stunde: Temperatur wie in der Stundenleiste', `${w.temp} / ${h.temp[k]}`);
      // Schild: der Augenblick; Stunde: sechzig Minuten. Trocken bleibt sie nur bei einem kurzen, schwachen Schauer
      if (wet(w) && !isPrecipCode(h.code[k]) && !(of.filter((x) => x.wet).length * 2 < of.length && h.precip[k] < MIN_PRECIP)) bad('Volle Stunde: Schild nass, also auch die Stunde', `${w.code} / ${h.code[k]}, ${of.map((x) => +x.wet).join('')}, ${h.precip[k]} mm`);
    }
    // Modus „Morgen“: ohne Radar, jede Stunde wie in der Stundenleiste
    for (let k = i + 1; k < Math.min(h.time.length, i + 36); k++) {
      const w = at(h.time[k], []);
      seen.morgen++;
      if (w.code !== h.code[k] || Math.abs(w.temp - h.temp[k]) > 1e-9) bad('„Morgen“: Schild wie Stundenleiste', `${w.code}/${h.code[k]}, ${w.temp}/${h.temp[k]}`);
    }

    // Regensatz gegen Kopf, Regler und Stunden
    if (p) {
      const say = rainAnswer(today, p, 'ok'), said = `${say.title} | ${say.sub}`, soon = p.filter((x) => x.t > nowTs), clock = (t) => new Date(t * 1000).toLocaleTimeString('de-DE', { timeZone: today.tz, hour: '2-digit', minute: '2-digit' });
      const dry = /trocken bis/i.test(say.title);
      if (dry) {
        const hours = h.time.map((t, k) => k).filter((k) => k > i && h.time[k] < p.at(-1).t && isPrecipCode(h.code[k]));
        if (wet(now)) bad('„Trocken bis …“: Kopf trocken', said);
        if (soon.some((x) => wet(at(x.t)))) bad('„Trocken bis …“: Regler überall trocken', said);
        if (hours.length > 0 !== say.title.startsWith('Laut Radar')) bad('„Trocken bis mindestens …“ nur neben trockenen Stunden', said);
        seen.trocken++; seen.vorhersage += !!hours.length; seen.echo += /Echo/.test(say.sub);
      } else if (say.state === 'rain') {
        const from = say.title.match(/(?:ab ca\.|gegen) (\d\d:\d\d)$/)?.[1], x = from && p.find((y) => clock(y.t) === from);
        seen.regen++;
        // Vor dem Regen darf der Kopf nur ein Gewitter der Umgebung oder vereinzelte Tropfen nennen
        if (/hält an|hört gegen|lässt gegen/.test(say.title) ? !wet(now) : wet(now) && !FEW_CODES.has(now.code) && !isThunder(now.code)) bad('Regensatz nennt, was der Kopf zeigt', `${said} / ${now.word}`);
        if (x && !/Schauer|Schneeschauer/.test(say.title) && x.t > nowTs && !wet(at(x.t))) bad('Regen ab …: Regler dort nass', said);
      }
      // Balken: farbig nur, was auch der Satz zählt
      if (say.state === 'dry' && p.some((x) => x.wet)) bad('Farbige Balken nur neben einem Regensatz', said);
    }

    // Fazit im Kopf gegen den Satz der Tageszeile
    const text = dayText(today, nowTs).join(' '), row = dayPhrase(daySegments(v.shown, 0), v.shown.daily.code[0]), first = text.split('.')[0];
    if (/^Nur nachts /.test(row)) { seen.nachts++; if (/trocken/.test(first)) bad('Regen nur nachts: Das Fazit nennt ihn', `${first} / ${row}`); }
  }
  Date.now = realNow;
  check(`Ansichten einig: ${N} zufällige Lagen ohne Widerspruch`, !broken.size, [...broken].map(([r, b]) => `\n   ${r}: ${b.n}×, z. B. ${b.info}`).join('') || Object.entries(seen).map(([k, x]) => `${k} ${x}`).join(', '));
  check('Die Lagen decken alle Aussagen ab', Object.values(seen).every((x) => x > 0), JSON.stringify(seen));
}

// ---------- Angetippter Ort: kurze Vorhersage, gleiches Ergebnis wie „Heute“ nach dem Wechsel dorthin ----------
{
  const store = new Map(), was = { fetch: globalThis.fetch, ls: globalThis.localStorage };
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  /** Open-Meteo wie im Netz: nur die gefragten Werte und Tage */
  const answer = (raw, q) => {
    const list = (k) => (q.get(k) || '').split(',').filter(Boolean), days = +q.get('forecast_days'), out = { ...raw };
    for (const [k, n] of [['hourly', days * 24], ['daily', days]]) out[k] = Object.fromEntries(['time', ...list(k)].map((f) => [f, raw[k][f]?.slice(0, n)]));
    out.current = Object.fromEntries(['time', ...list('current')].map((f) => [f, raw.current[f]]));
    if (!q.get('minutely_15')) delete out.minutely_15;
    return out;
  };
  const diff = [];
  let place = 0;
  for (const mode of ['normal', 'snow', 'storm', 'frost', 'thunder']) for (const h of [0, 3, 8, 15, 23]) {
    const now = T0 - 9 * HOUR + h * HOUR + 1000, p = { lat: 50 + ++place / 10, lon: 9 }, raw = mock.forecast(p.lat, p.lon, mode, now);
    raw.current.time = now - (now % 900);
    Date.now = () => now * 1000;
    globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => answer(raw, new URL(url).searchParams), text: async () => JSON.stringify(answer(raw, new URL(url).searchParams)), headers: new Map() });
    const rain = radar(now, (k) => (k > 5 && k < 9 ? { cover: 0.8, rate: 1 } : {})), says = (data) => {
      const t = placeToday(p, data, rain), pts = placeRadar(t);
      return JSON.stringify([placeWeather(t), rainAnswer(t.data, t.p, 'ok'), ...t.p.map((x) => placeWeather(t, x.t, pts))]);
    };
    const [short, full] = [says(await getShortForecast(p)), says((await getForecast(p)).data)];
    if (short !== full) diff.push(`${mode} ${h} Uhr: ${short.slice(0, 160)} / ${full.slice(0, 160)}`);
  }
  check('Angetippter Ort sagt dasselbe wie „Heute“ dort: Temperatur, Symbol, Regensatz, jeder Schritt des Reglers', !diff.length, diff.length ? `${diff.length}: ${diff[0]}` : `${place} Lagen`);
  Object.assign(globalThis, { fetch: was.fetch, localStorage: was.ls });
  Date.now = realNow;
}

// ---------- Glatteis: eigener Hinweis neben dem DWD ----------
{
  const { level, blackIceLevel } = WARN_CONFIG.ice, ice = { source: 'calc', kind: 'ice', title: 'Glatteis', level: blackIceLevel, start: 0, end: HOUR }, storm = { ...ice, kind: 'gust', title: 'Sturm' };
  const of = (official) => mergeWarnings(official, [ice, storm]).map((w) => `${w.kind}${w.level}`).join();
  check('Glatteis: schweigt der DWD, eine Stufe niedriger; ohne DWD (Ausland, nicht erreichbar) nicht', of(null) === `ice${blackIceLevel},gust${blackIceLevel}` && of([]) === `gust${blackIceLevel},ice${level}`, `${of(null)} | ${of([])}`);
  check('… auch in Salzburg oder Straßburg nicht: Dort sagt eine leere Antwort des DWD nichts', dwdSays('AT', []) === null && dwdSays('', []) === null && dwdSays('DE', [])?.length === 0 && dwdSays('DE', null) === null && dwdSays('AT', [storm]).length === 1);
}

console.log(fail ? `\n${fail} Prüfung(en) fehlgeschlagen` : '\nAlle Ansichten einig');
process.exit(fail ? 1 : 0);
