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
import { aggregate, dayHours, daySegments } from '../js/days.js';
import { isPrecipCode } from '../js/wx.js';
import { FEW_CODES, TO_STEADY, isThunder, wxText } from '../js/weathercodes.js';
import { localParts } from '../js/time.js';
import { MIN_PRECIP, WARN_CONFIG, DAY_TEXT, DRY_DAY_FROM } from '../js/config/thresholds.js';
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

// ---------- Heute, Tageszeile und Tagesdetail: Texte der fertigen Ansichten ----------
{
  // Die Module der Ansichten fragen beim Laden nach dem Browser
  const own = { document: { documentElement: { style: {} }, querySelector: () => null, addEventListener() {} }, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const was = Object.fromEntries(Object.keys(own).map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, own);
  const { dayRow } = await import('../js/ui-forecast.js');
  const { dayTiles } = await import('../js/day-tiles.js');
  const { tilesOf } = await import('../js/ui-tiles.js');
  const { uvLevel } = await import('../js/units.js');
  const plain = (html) => html.replace(/<svg.*?<\/svg>/gs, ' ').replace(/<[^>]+>/g, ' ').replace(/[\s\u00a0]+/g, ' ').trim();
  const KINDS = [['Gewitter', /gewitter/i], ['Eis', /gefrierend|eisregen/i], ['beides', /schneeregen|regen und schnee/i], ['Schnee', /schnee/i], ['Regen', /regen|regn|niesel|schauer|tropfen/i]];
  const kindIn = (s) => KINDS.find(([, re]) => re.test(s))?.[0] ?? 'trocken';
  const SKY = { sonnig: 'Sonnig', 'überwiegend sonnig': 'Heiter', 'Sonne und Wolken': 'Sonne und Wolken', 'viele Wolken': 'Viele Wolken', 'überwiegend bedeckt': 'Bedeckt' };
  const NEXT = { sonnig: 'Sonnig', heiter: 'Heiter', wolkig: 'Sonne und Wolken', bewölkt: 'Viele Wolken', bedeckt: 'Bedeckt' };
  const N = Math.round((+process.argv[2] || 600) / 2), broken = new Map(), seen = { risiko: 0, nachts: 0, art: 0, boeen: 0, grob: 0, uv: 0, himmel: 0, regen: 0, noch: 0, sturm: 0, gleich: 0, schauer: 0, schnee: 0, morgen: 0, morgenHimmel: 0 };
  for (const { n, nowTs, d, rain, spread, hires, mos, obs, seenHours } of lagen(N, (+process.argv[3] || 20261227) + 1)) {
    Date.now = () => nowTs * 1000;
    const test = (rule, key, ok, info) => { seen[key]++; if (ok) return; const b = broken.get(rule); if (b) b.n++; else broken.set(rule, { n: 1, info: `#${n} ${info}` }); };
    const v = viewData(d, rain, spread, { obs, hires, mos, past: seenHours }, nowTs), { shown } = v, { data: today } = v.today, { daily } = shown, hour = localParts(nowTs, today.tz).h;
    const segs = daily.time.map((_, i) => daySegments(shown, i)), says = segs.map((s, i) => dayPhrase(s, daily.code[i]));
    for (const i of [0, 1, 2, 5, 8]) {
      const idx = dayHours(shown)[i].hours.map((x) => x.i), row = plain(dayRow(shown, i, null, false)), nightly = says[i].startsWith('Nur nachts');
      const tiles = plain(dayTiles(shown, i, { idx, agg: aggregate(shown, idx), segs: segs[i], ds: null, lat: 52, scene: null, now: nowTs })), at = `Tag ${i}: ${row}`;
      const pop = row.match(/(\d+) %/)?.[1], risk = tiles.match(/Risiko(?: tagsüber)?: (\d+) %/)?.[1];
      if (pop != null) test('Risiko: Tageszeile = Kachel', nightly ? 'nachts' : 'risiko', nightly ? /Risiko tagsüber/.test(tiles) || i === 0 : pop === risk, `${at} / ${risk} %`);
      if (isPrecipCode(daily.code[i])) test('Regen oder Schnee: Satz = Symbol', 'art', kindIn(says[i]) === kindIn(wxText(daily.code[i])), `${at} / ${wxText(daily.code[i])}`);
      const front = tiles.match(/Wind (~?\d+) km\/h Böen/)?.[1], back = tiles.match(/Böen (?:bis )?(~?\d+) km\/h (?:um|am|nachts)/)?.[1];
      test('Böen: Vorder- = Rückseite', i >= 5 ? 'grob' : 'boeen', !!front && front === back && front.startsWith('~') === i >= 5, `${at}: ${front} / ${back}`);
      const uv = Math.max(...segs[i].map((s) => s.agg?.uv ?? 0));
      if (Math.round(uv) === Math.round(daily.uvMax[i])) test('UV: Stufe des Abschnitts = Stufe der Kachel', 'uv', tiles.includes(`UV-Index ${Math.round(uv)} ${uvLevel(Math.round(uv)).label}`), `${at}: ${uv}`);
      test('Sichtweite: im Tagesdetail ein Mittel', 'uv', /Sichtweite \S+( \S+)? km im Mittel/.test(tiles), at);
    }
    // Fazit gegen die Zeile „Heute“: solange beide über denselben Tag reden (nicht am Abend und in der Nacht)
    const text = dayText(today, nowTs).map((x) => x.replaceAll('\u00a0', ' ')), [first] = text, row = says[0], both = `${first} / ${row}`, kind = kindIn(first), wet = kind !== 'trocken';
    if (hour >= DRY_DAY_FROM && /^(Heute|Noch|Immer)/.test(first)) {
      test('Fazit und Tageszeile: beide nass oder beide trocken', 'regen', wet === (kindIn(row) !== 'trocken'), both);
      const sky = first.match(/^Heute (?:noch )?(.+?),? (?:und |aber )?trocken\.$/)?.[1];
      if (sky in SKY) test('Fazit und Tageszeile: derselbe Himmel', 'himmel', SKY[sky] === row, both);
    }
    // Nennt das Fazit den ganzen Regen des Tages in einem Satz, ist es dieselbe Art; „Schauer“ genau dann, wenn das Symbol sie zeigt
    if (hour >= DRY_DAY_FROM && /^(Heute|Immer|Dauer)/.test(first) && wet) {
      test('Fazit und Tageszeile: dieselbe Art Niederschlag', 'gleich', kind === kindIn(row), both);
      if (/schauer/i.test(first)) test('Fazit „Schauer“ nur neben dem Schauersymbol', 'schauer', daily.code[0] in TO_STEADY, `${both} / ${wxText(daily.code[0])}`);
      test('Fazit „Dauerregen“ nur neben dem Symbol „Dauerregen“', 'gleich', !/Dauerregen/.test(first) || wxText(daily.code[0]) === 'Dauerregen', both);
    }
    const snow = text.join(' ').match(/Rund (\d+) cm/)?.[1];
    if (snow && /^(Heute|Noch|Immer|Winterlich)/.test(first) && hour >= DRY_DAY_FROM && hour < DAY_TEXT.halfFrom) test('Neuschnee im Fazit = Kachel', 'schnee', +snow === Math.round(daily.left[0].cm), `${text.join(' ')} / ${daily.left[0].cm}`);
    if (first.startsWith('Noch ')) test('„Noch …“ nennt, was der Kopf zeigt', 'noch', kindIn(first.split(',')[0]) === kindIn(wxText(today.current.code)), `${first} / ${wxText(today.current.code)}`);
    const gust = v.calc.find((w) => w.kind === 'gust' && w.start < daily.time[1]), windy = text.find((x) => /Böen um/.test(x));
    if (gust && hour < DAY_TEXT.halfFrom) test('Hinweis „Sturmböen“: Fazit sagt „Stürmisch“', 'sturm', !!windy?.startsWith('Stürmisch'), `${gust.title} / ${windy}`);
    const next = text.find((x) => x.startsWith('Morgen '));
    if (next && !says[1].startsWith('Nur nachts')) {
      test('Blick auf morgen und Tageszeile: dasselbe', 'morgen', kindIn(next) === kindIn(says[1]), `${next} / ${says[1]}`);
      const sky = next.match(/^Morgen (?:auch |eher )?(\S+),/)?.[1];
      if (sky in NEXT && /^(Sonn|Heiter|Viele|Bedeckt)/.test(says[1])) test('Blick auf morgen und Tageszeile: derselbe Himmel', 'morgenHimmel', NEXT[sky] === says[1], `${next} / ${says[1]}`);
    }
    test('Luftdruck in „Heute“ nennt seinen Zeitraum', 'uv', /(steigt|fällt|konstant) \(\d Std\.\)$/.test(plain(tilesOf(today, 0, { air: null, scene: null, place: { lat: 52, lon: 13 } }, nowTs).pressure(false))), '');
  }
  Date.now = realNow;
  Object.assign(globalThis, was);
  check(`Heute, Tageszeile und Tagesdetail einig: ${N} zufällige Lagen ohne Widerspruch`, !broken.size, [...broken].map(([r, b]) => `\n   ${r}: ${b.n}×, z. B. ${b.info}`).join('') || Object.entries(seen).map(([k, x]) => `${k} ${x}`).join(', '));
  check('… und jede Aussage kam vor', Object.values(seen).every((x) => x > 0), JSON.stringify(seen));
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
