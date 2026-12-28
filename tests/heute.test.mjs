// Bausteine von „Heute“ und Radar ohne Browser: Mond, Tagesfazit, Kachelordnung, Einrasten auf Städte.
// Aufruf: node tests/heute.test.mjs
import { createRequire } from 'node:module';
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} };
const { moonAt, moonPhaseAt, moonDate, moonSvg } = await import('../js/moon.js');
const { TILES, cleanTiles, tileSpans, tileRows, wideTiles, isDefaultOrder } = await import('../js/tiles.js');
const { dayText, dayRange } = await import('../js/day-text.js');
const { nearest, loadCities } = await import('../js/towns.js');
const { CITY_COUNT, CITY_DATA, CITY_SCALE } = await import('../js/cities.js');
const { normalizeForecast } = await import('../js/api.js');
const { visibility, visWord, snowDepth, tempBelow } = await import('../js/units.js');
const { viewData } = await import('../js/view-data.js');
const { setSetting } = await import('../js/state.js');

const mock = createRequire(import.meta.url)('./mock.cjs');
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? '✔' : '✘'} ${name}${info ? ' — ' + info : ''}`); if (!ok) fail++; };
const TZ = 'Europe/Berlin';

// ---------- Mond (Vergleichswerte: Mondkalender, Berlin) ----------
{
  const dates = [], end = Date.UTC(2027, 1, 25);
  for (let k = Math.floor(moonFrom()); moonPhaseAt(k) < end; k += 0.5) if (moonPhaseAt(k) > Date.UTC(2026, 11, 20)) dates.push(`${k % 1 ? 'V' : 'N'} ${moonDate(moonPhaseAt(k), TZ)}`);
  check('Vollmond und Neumond auf den Tag genau', dates.join() === 'V 24. Dez.,N 7. Jan.,V 22. Jan.,N 6. Feb.,V 21. Feb.', dates.join());
  const a = moonAt(Date.UTC(2026, 11, 24, 11), TZ), b = moonAt(Date.UTC(2026, 11, 31, 12), TZ), c = moonAt(Date.UTC(2027, 0, 14, 12), TZ);
  check('Am Tag des Vollmonds: „Vollmond“, darunter schon der nächste', a.name === 'Vollmond' && moonDate(a.fullMoon, TZ) === '22. Jan.', JSON.stringify(a));
  check('Halbmond: abnehmend, dann zunehmend', b.name === 'Abnehmend' && Math.abs(b.pct - 50) < 9 && c.name === 'Zunehmend' && Math.abs(c.pct - 50) < 13, `${b.pct} ${c.pct}`);
  check('Mondbild: Südhalbkugel steht kopf', /rotate\(180/.test(moonSvg('x', 0.2, { south: true })) && !/rotate/.test(moonSvg('x', 0.2)));
}
function moonFrom() { return ((Date.UTC(2026, 11, 1) - Date.UTC(2000, 0, 6)) / 864e5) / 29.530588861; }

// ---------- Kacheln ----------
{
  const all = TILES.map((t) => t.id);
  const c = cleanTiles({ order: ['wind', 'quatsch', 'wind', 'hours'], hidden: ['uv', 'weg'] });
  check('Gespeicherte Ordnung: Unbekanntes und Doppeltes fällt weg, Neues kommt dazu', c.order.length === all.length && new Set(c.order).size === all.length && c.order.indexOf('wind') < c.order.indexOf('hours') && c.hidden.join() === 'uv', c.order.join());
  check('Ohne oder mit kaputtem Speicher: Grundordnung', [null, 5, { order: 'x' }].every((x) => isDefaultOrder(cleanTiles(x))));
  const old = 'hours,chart,sun,wind,humidity,uv,aqi,moon,precip,pressure,vis,pollen'.split(','), kept = cleanTiles({ order: old, hidden: ['uv'] });
  check('Nie sortiert, nur ausgeblendet: neue Grundordnung, Ausgeblendetes bleibt weg', isDefaultOrder(kept) && kept.hidden.join() === 'uv,humidity,pressure' && !isDefaultOrder(cleanTiles({ order: [...old].reverse() })));
  const auto = [null, { order: old, hidden: [] }, { order: 'hours,chart,sun,wind,moon,uv,aqi,vis,humidity,precip,pressure,pollen'.split(','), hidden: [] }].map(cleanTiles);
  check('Luftfeuchtigkeit und Luftdruck stehen anfangs unter „Weitere Werte“', auto.every((t) => isDefaultOrder(t) && t.hidden.join() === 'humidity,pressure'), JSON.stringify(auto.map((t) => t.hidden)));
  const mine = cleanTiles({ order: [...old].reverse(), hidden: ['uv'] }), all0 = cleanTiles({ order: all, hidden: [] });
  check('Selbst sortiert oder alles eingeblendet: bleibt so', mine.hidden.join() === 'uv' && mine.order.join() === [...old].reverse().join() && !all0.hidden.length);
  const full = (ids, n) => { let col = 0; return tileSpans(ids, n).every(({ span }) => { col += span; if (col > n) return false; if (col === n) col = 0; return true; }) && col === 0; };
  const orders = [all, all.filter((x) => x !== 'uv'), ['humidity', 'wind', 'uv', 'aqi', 'moon', 'sun'], [...all].reverse()];
  check('Raster ohne Lücken, bei jeder Ordnung (2 und 3 Spalten)', orders.every((o) => full(o, 2) && full(o, 3)));
  // Breites Fenster: jede Reihe genau vier Spalten, jede Kachel einmal, bei jeder Anzahl und Ordnung
  const cuts = orders.flatMap((o) => o.map((_, n) => o.slice(n))).concat([[]]), say = (r) => r.map((x) => `${x.id}${x.span}`).join(' ');
  const odd = cuts.filter((o) => { const r = tileRows(o); return !r.every((x) => x.length && x.reduce((a, y) => a + y.span, 0) === 4) || r.flat().map((x) => x.id).sort().join() !== ['hero', ...o].sort().join(); });
  check('Breites Fenster: jede Reihe voll, jede Kachel genau einmal', !odd.length, odd.map((o) => tileRows(o).map(say).join(' | ')).join(' // '));
  const start = cleanTiles(null), show = (t, no = '') => tileRows(t.order.filter((x) => !t.hidden.includes(x) && x !== no)).map(say).join(' | ');
  const base = show(wideTiles(start));
  check('Breites Fenster, Grundordnung: zwei Reihen groß, zwei Reihen zu viert', base === 'hero2 hours2 | chart2 sun2 | wind1 precip1 uv1 aqi1 | vis1 pollen1 moon1 humidity1', base);
  const far = show(wideTiles(start, (x) => x !== 'pollen'), 'pollen');
  check('Ohne Pollen kommt auch der Luftdruck dazu, wer selbst wählt, behält seine Auswahl', far.endsWith('vis1 moon1 humidity1 pressure1') && wideTiles(mine) === mine, far);
}

// ---------- Tagesfazit ----------
{
  const DAY = 86400, day0 = Date.UTC(2026, 11, 24) / 1000 - 3600; // Mitternacht in Berlin
  const make = (hour, f) => {
    const now = day0 + hour * 3600 + 600, raw = mock.forecast(52.52, 13.41, 'normal', now), H = raw.hourly;
    H.time.forEach((t, i) => {
      const v = f((t - day0) / 3600);
      H.precipitation[i] = v.p; H.snowfall[i] = 0; H.weather_code[i] = v.code;
      if (H.precipitation_probability) H.precipitation_probability[i] = v.p ? 95 : 0;
      for (const k of Object.keys(H)) if (/cloud_cover/.test(k)) H[k][i] = v.c;
    });
    Object.assign(raw.current, { weather_code: f(hour).code, precipitation: f(hour).p / 4 });
    for (const k of Object.keys(raw.current)) if (/cloud_cover/.test(k)) raw.current[k] = f(hour).c;
    delete raw.minutely_15?.precipitation;
    return { now, d: viewData(normalizeForecast(raw, now * 1000), null, null, null, now).today.data };
  };
  const dry = { p: 0, c: 98, code: 3 }, wet = { p: 1.2, c: 100, code: 61 };
  const say = (hour, f) => { const { d, now } = make(hour, f); return dayText(d, now).join(' ').replaceAll('\u00a0', ' '); };
  const rain = say(8, () => wet), later = say(8, (h) => (h >= 13 && h < 30 ? wet : dry)), sun = say(9, () => ({ p: 0, c: 3, code: 0 }));
  check('Fazit: Dauerregen, Regen ab Mittag, Sonne', rain === 'Heute Dauerregen.' && /^Heute bedeckt, ab mittags Regen\./.test(later) && /^Heute sonnig und trocken\./.test(sun), [rain, later, sun].join(' | '));
  // Regen von jetzt, der gleich aufhört oder noch zur Nacht gehört, steht vorn; danach das Fazit für den Rest des Tages.
  // „trocken“ sagt es dann nicht: Es stünde neben dem Regensymbol von jetzt
  const drip = { p: 0.2, c: 100, code: 61 }, early = say(3, (h) => (h === 3 || h === 4 ? drip : dry)), noon = say(12, (h) => (h === 12 || h === 13 ? drip : dry));
  const again = say(3, (h) => (h < 5 ? wet : h >= 13 && h < 17 ? wet : dry)), night = say(22, (h) => (h < 24 ? drip : dry)), gone = say(12, (h) => (h === 11 ? wet : dry)), next = say(12, (h) => (h === 14 ? drip : dry));
  check('Fazit bei Regen jetzt: erst er, dann der Rest', [early, noon].every((t) => t.startsWith('Noch Nieselregen, danach bedeckt.')) && /^Noch (etwas )?Regen, danach bedeckt, mittags Regen\./.test(again) && /^Noch Nieselregen, danach bedeckt\./.test(night), [early, noon, again, night].join(' | '));
  check('Fazit ohne Regen jetzt: Kommt noch welcher, steht er da, auch wenn er bald wieder aufhört', /^Heute noch bedeckt, aber trocken\./.test(gone) && /^Heute noch bedeckt, mittags ein paar Tropfen\./.test(next), `${gone} | ${next}`);
  // Der Himmel ist der der hellen, trockenen Stunden: weder die Nacht noch der Regen macht aus Sonne „bedeckt“, Regen am Abend steht trotzdem da
  const clear = { p: 0, c: 3, code: 0 }, short = say(8, (h) => (h === 10 ? wet : clear)), dark = say(8, (h) => (h >= 19 && h < 21 ? wet : h >= 18 ? dry : clear));
  check('Fazit: Himmel nur aus hellen, trockenen Stunden, Regen aus allen', /^Heute (sonnig|heiter), vormittags (etwas Regen|Schauer)\./.test(short) && /^Heute sonnig, abends Schauer\./.test(dark), `${short} | ${dark}`);
  // Wechselt der Regen von jetzt noch, nennt das Fazit erst, was fällt (wie der Kopf), dann, was kommt
  const storm = { p: 3, c: 100, code: 95 }, turns = [3, 4].map((from) => say(1, (h) => (h < from ? wet : h < 6 ? storm : dry))), same = say(1, (h) => (h < 5 ? storm : dry));
  check('Fazit: „Noch Regen, gleich Gewitter“', /^Noch Regen, gleich (starke )?Gewitter, danach /.test(turns[0]) && /^Noch Regen, später (starke )?Gewitter, danach /.test(turns[1]) && /^Noch (starke )?Gewitter, danach /.test(same), [...turns, same].join(' | '));
  const eve = say(22, (h) => (h < 30 ? wet : { p: 0, c: 3, code: 0 }));
  check('Fazit am Abend: Nacht, dann kurz der nächste Tag', /^Nachts regnerisch\. Morgen eher sonnig, bis \S+°\.$/.test(eve), eve);
  // Morgen: erst ab Sonnenuntergang (Dezember, Berlin: kurz vor 16 Uhr), spätestens ab 20 Uhr (Sommer, Sonne geht erst später unter)
  const has = [8, 13, 15, 17, 21].map((h) => /Morgen auch bedeckt, bis \S+°/.test(say(h, () => dry))).join();
  const mid = make(19, () => dry), late = (h) => { const { d, now } = make(h, () => dry); return dayText({ ...d, daily: { ...d.daily, sunset: d.daily.sunset.map((t) => t + 6 * 3600) }, hourly: { ...d.hourly, isDay: d.hourly.isDay.map(() => 1) } }, now).join(' '); };
  check('Morgen erst ab Sonnenuntergang, spätestens ab 20 Uhr', has === 'false,false,false,true,true' && !/Morgen/.test(late(19)) && /Morgen auch bedeckt/.test(late(20)) && mid.now > mid.d.daily.sunset[0], `${has} | ${late(19)} | ${late(20)}`);
  const pour = say(18, (h) => (h >= 32 && h < 44 ? { p: 2.5, c: 100, code: 63 } : dry));
  check('Morgen anders als heute: „viel Regen“', /Morgen viel Regen, bis /.test(pour), pour);
  const texts = [1, 7, 11, 15, 18, 21, 23].flatMap((h) => [() => wet, () => dry, (x) => (x % 5 < 2 ? wet : dry)].map((f) => { const { d, now } = make(h, f); return dayText(d, now); }));
  check('Fazit zu jeder Stunde: Hauptsatz höchstens 75 Zeichen, ohne Uhrzeit und „undefined“', texts.every((t) => t.length && t[0].length <= 75 && !/ Uhr| mm/.test(t.join()) && (t[1] || '').length <= 45 && !/undefined|NaN|null/.test(t.join())), texts.map((t) => t[0].length).join());
  check('Sichtweite: Einheit, Rundung, Wort', [340, 990, 4480, 12340, 80000].map((m) => `${visibility(m)} ${visWord(m)}`).join() === '350 m Sehr gering,1,0 km Sehr gering,4,5 km Mäßig,12 km Gut,über 50 km Sehr gut', [340, 990, 4480, 12340, 80000].map((m) => visibility(m)).join());
  // Zahl und Wort zählen gerundet, Böen ohne eigenes Wort, Glatteis wie der Hinweis, „Gewitter möglich“ ohne „trocken“
  const with_ = (edit, more = () => {}) => { const real = Date.now, { d, now } = make(8, () => dry); Date.now = () => now * 1000; edit(d); more(d); const t = dayText(d, now).join(' ').replaceAll('\u00a0', ' '); Date.now = real; return t; };
  const hi = (v) => with_((d) => { d.daily.tmax = d.daily.tmax.map(() => v); }), gust = (v) => with_((d) => { d.hourly.gust = d.hourly.gust.map(() => v); });
  check('Fazit: Dauerfrost und Hitze gelten für die gerundete Zahl', !/Dauerfrost/.test(hi(-0.3)) && /Dauerfrost/.test(hi(-0.6)) && /Heiß, bis 30°/.test(hi(29.6)) && !/Heiß/.test(hi(29.4)) && tempBelow(-0.6, 0) && !tempBelow(-0.4, 0), [hi(-0.3), hi(-0.6), hi(29.6)].join(' | '));
  check('Fazit: Böen nur als Zahl, ab Sturmböen vor allem Übrigen', /Böen um 55 km\/h\./.test(gust(56)) && !/Windig|Stürmisch/.test(gust(56) + gust(80)) && !/Böen/.test(gust(48)), gust(80));
  const storm0 = with_((d) => { d.hourly.storm = d.hourly.storm.map(() => 1); }), ice = with_((d) => { const k = d.hourIndex + 1; d.hourly.code[k] = 66; d.hourly.precip[k] = 0.5; d.hourly.pop[k] = 90; d.daily.code[0] = 66; });
  check('Fazit: „Gewitter möglich.“ statt „trocken“, „Glatteis.“ wie der Hinweis', storm0.startsWith('Heute bedeckt. Gewitter möglich.') && / Glatteis\./.test(ice) && ice.split('Glatteis').length === 2, `${storm0} | ${ice}`);
  const icyNow = (() => { const real = Date.now, { d, now } = make(3, () => dry); Date.now = () => now * 1000; for (const i of [d.hourIndex, d.hourIndex + 1]) { d.hourly.code[i] = 66; d.hourly.precip[i] = 0.5; d.hourly.pop[i] = 90; } d.current.code = 66; const t = dayText(d, now).join(' '); Date.now = real; return t; })();
  check('Fazit: Hört gefrierender Regen auf, ist das Glatteis noch da', /^Noch gefrierender Regen, danach bedeckt\. Glatteis\./.test(icyNow), icyNow);
  const nextDay = (edit) => { const real = Date.now, { d, now } = make(20, () => dry); Date.now = () => now * 1000; const k = d.hourly.time.map((t, i) => i).filter((i) => d.hourly.time[i] >= d.daily.time[1] && d.hourly.time[i] < d.daily.time[2]); edit(d, k); const t = dayText(d, now).join(' ').replaceAll('\u00a0', ' '); Date.now = real; return t.match(/Morgen .*?°\./)?.[0] ?? t; };
  const mayRain = nextDay((d) => { d.daily.popMax[1] = 45; }), mayStorm = nextDay((d, k) => { k.forEach((i) => { d.hourly.storm[i] = 1; }); }), calm = nextDay((d) => { d.daily.popMax[1] = 30; });
  check('Blick auf morgen: dasselbe Risiko wie die Tageszeile, „Gewitter möglich“ wie das Tagesdetail', /, Schauer möglich, bis /.test(mayRain) && /, Gewitter möglich, bis /.test(mayStorm) && !/möglich/.test(calm), [mayRain, mayStorm, calm].join(' | '));
  check('Sichtweite: bei Nebel kein Lob', visWord(12000, true) === 'Nebel in der Nähe' && visWord(12000) === 'Gut' && visWord(500, true) === 'Sehr gering');
  setSetting('precip', 'in');
  const inch = snowDepth(5.08);
  setSetting('precip', 'mm');
  check('Schneehöhe folgt der Einheit', snowDepth(5.08) === '5,1 cm' && inch === '2,0 in', `${snowDepth(5.08)} / ${inch}`);
  const { d, now } = make(9, () => dry), r = dayRange(d, now);
  check('Spanne: Höchst- über Tiefstwert, mit der Temperatur jetzt', r.hi >= r.lo && r.hi >= Math.round(d.current.temp) - 0.5 && now < day0 + DAY, JSON.stringify(r));
}

// ---------- Städte auf der Radarkarte ----------
{
  const lists = await loadCities(), n = CITY_COUNT.reduce((a, x) => a + x, 0);
  check('Städteliste vollständig entpackt', lists.length === CITY_COUNT.length && Buffer.from(CITY_DATA, 'base64').length === n * 4 && lists[0].length === CITY_COUNT[0] * 2 && 180 * CITY_SCALE.lat < 65536 && 360 * CITY_SCALE.lon < 65536);
  const near = (k, lat, lon, km) => { const l = []; for (let i = 0; i < lists[k].length; i += 2) l.push({ lat: lists[k][i], lon: lists[k][i + 1] }); return nearest(l, { lat, lon }, km); };
  const a = near(0, 48.42, 10.87, 10), g = near(3, 48.42, 10.87, 3);
  check('Neben Augsburg getippt: weit draußen gilt Augsburg, nah dran Gersthofen', Math.abs(a.lat - 48.37) < 0.02 && Math.abs(a.lon - 10.9) < 0.02 && Math.abs(g.lat - 48.42) < 0.02 && Math.abs(g.lon - 10.87) < 0.02, JSON.stringify([a, g]));
  check('Nichts im Umkreis: null', nearest([{ lat: 0, lon: 0 }], { lat: 10, lon: 10 }, 50) === null);
}
// ---------- Kacheln: wofür ihr Wert gilt ----------
{
  const { tilesOf } = await import('../js/ui-tiles.js'), plain = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const noon = Math.floor(Date.UTC(2026, 5, 15, 10) / 1000), d = normalizeForecast(mock.forecast(52.52, 13.41, 'normal', noon), noon * 1000);
  const at = (now) => tilesOf(d, 0, { place: { lat: 52.52, lon: 13.41 } }, now), eve = at(d.daily.sunset[0] + 31 * 60), day = at(noon);
  const uv = (t) => { const h = t.uv(false); return [h.match(/tile-title"[^>]*>(.*?)<\/h3>/)[1], h.match(/bk-t">(.*?)<\/p>/)[1], h.match(/tile-foot">(.*?)<\/p>/)[1]].map(plain).join(' | '); };
  check('UV: tagsüber „aktuell“ mit „Heute max.“, Rückseite „heute“', /^UV aktuell \| UV heute \| Heute max\. \d+ – /.test(uv(day)), uv(day));
  check('UV: ab 30 min nach Sonnenuntergang vorn und hinten „morgen“', /^UV morgen \| UV morgen \| Höchstwert – /.test(uv(eve)), uv(eve));
  check('Niederschlag: Die Rückseite sagt, dass sie heute meint', / (Spitze heute \d+ Uhr|Heute 0 mm)$/.test(plain(day.precip(false))), plain(day.precip(false)));
  check('Wind, Sichtweite, Feuchte und Druck sagen „aktuell“', ['wind', 'vis', 'humidity', 'pressure'].every((k) => plain(day[k](false)).includes('aktuell')) && /aktuell/.test(plain(day.wind(true))), plain(day.humidity(false)));
  // Zusätze stehen klein hinter dem Titel (.tt-n), nie mit Punkt davor
  const titles = (t) => ['sun', 'wind', 'humidity', 'uv', 'aqi', 'precip', 'vis', 'pressure', 'pollen'].flatMap((k) => [false, true].flatMap((big) => [...t[k](big).matchAll(/class="(?:tile-title|card-title|bk-t)"[^>]*>(.*?)<\/(?:h2|h3|p)>/g)].map((m) => m[1])));
  const all = [...titles(day), ...titles(eve)], loud = all.filter((x) => /·/.test(x) || /aktuell|heute|morgen/i.test(x.replace(/<span class="tt-n">(aktuell|heute|morgen)<\/span>/, '')));
  check('Kacheltitel: Zusatz immer klein und ohne Punkt', all.length > 20 && !loud.length && ['Sonne', 'Pollen', 'UV'].every((n) => all.some((x) => plain(x) === `${n} morgen`)), loud.join(' | ') || all.map(plain).join(' | '));
}

process.exit(fail ? 1 : 0);
