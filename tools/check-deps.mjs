// Wartungs-Check: Sind Leaflet und die Datenquellen noch so, wie die App sie erwartet?
// Läuft wöchentlich als GitHub-Action (.github/workflows/wartung.yml) und meldet Befunde
// als Issue im Repository – GitHub benachrichtigt dann den Besitzer.
//
// Lokal:  node tools/check-deps.mjs            (nur Bericht ausgeben)
// Action: node tools/check-deps.mjs --issue    (Issue anlegen/aktualisieren/schließen)
//
// Die Abfragen werden mit denselben Bausteinen gebaut wie in der App (js/*.js),
// damit der Check genau das prüft, was die App tatsächlich abfragt.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { normalizeForecast, geoUrl, reverseUrl } from '../js/api.js';
import { forecastUrl, CURRENT, HOURLY, DAILY, MINUTELY_15 } from '../js/forecast-url.js';
import { FORECAST_URL, FORECAST_DAYS, SPREAD_MODELS, DATEN_URL, DWD_URL, DWD_LAYER, OSM_URL, RV_URL } from '../js/config/sources.js';
import { spreadUrl } from '../js/spread.js';
import { dwdUrl, DWD_FIELDS, SEVERITY } from '../js/warnings.js';
import { sunObsUrl, parseSunObs } from '../js/sunobs.js';
import { modelPointsUrl } from '../js/radar-model.js';
import { RV_HOST, RV_PATH, rvTileUrl, coverageUrl } from '../js/radar-source.js';
import { TILE } from '../js/radar-tiles.js';
import { paletteCheck } from '../js/rv-palette.js';
import { lon2px, lat2px } from '../js/math.js';
import { airUrl, computeAir, POLLEN, AQI_FIELDS } from '../js/air.js';
import { staleParts } from './daten/alter.mjs';
import { decodePng } from './png.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = process.env.GITHUB_REPOSITORY || 'rainbow-radar';
// OSM/Nominatim verlangen eine erkennbare Kennung statt der Standardkennung von Node
const UA = `rainbow-radar-wartung (+https://github.com/${REPO})`;
const FRANKFURT = { lat: 50.1109, lon: 8.6821 };

const findings = []; // { area, text }
const ok = [];       // kurze Erfolgsmeldungen für das Protokoll
const find = (area, text) => findings.push({ area, text });

async function get(url, { json = true, headers = {}, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, ...headers }, signal: AbortSignal.timeout(30000) });
      if (res.status >= 500 || res.status === 429) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return { status: res.status, body: await res.text().catch(() => '') };
      return { status: res.status, type: res.headers.get('content-type') || '', body: json ? await res.json() : await res.arrayBuffer() };
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 5000 * (i + 1)));
    }
  }
  throw last;
}

async function check(area, fn) {
  try {
    await fn();
  } catch (e) {
    find(area, `Abfrage fehlgeschlagen: ${e.cause?.message || e.message}`);
  }
}

// ---------------- Leaflet ----------------

async function checkLeaflet() {
  const dir = readdirSync(join(ROOT, 'vendor')).find((d) => d.startsWith('leaflet-'));
  const head = readFileSync(join(ROOT, 'vendor', dir, 'leaflet.js'), 'utf8').slice(0, 300);
  const local = head.match(/Leaflet (\d+\.\d+\.\d+)/)?.[1];
  if (!local) return find('Leaflet', `Version der eingebundenen Kopie (vendor/${dir}) nicht erkennbar.`);

  const { body: latest } = await get('https://registry.npmjs.org/leaflet/latest');
  if (latest.version !== local) {
    find('Leaflet', `Neue Version **${latest.version}** verfügbar (eingebunden: ${local}). `
      + 'Ein Pull Request mit der neuen Version und dem Testergebnis wird automatisch angelegt.');
  } else ok.push(`Leaflet ${local} ist aktuell`);

  // Bekannte Sicherheitslücken (GitHub Advisory Database)
  const headers = { Accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const { status, body: adv } = await get(`https://api.github.com/advisories?ecosystem=npm&affects=leaflet@${local}&per_page=20`, { headers });
  if (status !== 200) return find('Leaflet', `Sicherheitsmeldungen nicht abrufbar (HTTP ${status}).`);
  for (const a of adv) find('Leaflet', `⚠️ Sicherheitslücke in ${local}: **${a.summary}** (${a.severity}) – ${a.html_url}`);
  if (!adv.length) ok.push(`keine bekannten Sicherheitslücken in Leaflet ${local}`);
}

// ---------------- DWD-Warnungen ----------------

async function checkDwd() {
  // 1) Gibt es alle Felder noch, die die App abfragt?
  const p = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'DescribeFeatureType', typeName: DWD_LAYER, outputFormat: 'application/json' });
  const { status, body: desc } = await get(`${DWD_URL}?${p}`);
  if (status !== 200) return find('DWD', `Ebene ${DWD_LAYER} nicht abrufbar (HTTP ${status}).`);
  const props = new Set((desc.featureTypes?.[0]?.properties || []).map((x) => x.name));
  const missing = DWD_FIELDS.filter((f) => !props.has(f));
  if (missing.length) find('DWD', `Felder fehlen in ${DWD_LAYER}: ${missing.join(', ')}`);

  // 2) Funktioniert genau die Abfrage der App?
  const r = await get(dwdUrl(FRANKFURT.lat, FRANKFURT.lon));
  if (r.status !== 200 || !Array.isArray(r.body?.features)) return find('DWD', `Abfrage der App liefert kein gültiges Ergebnis (HTTP ${r.status}).`);

  // 3) Stichprobe aller aktuellen Warnungen: Werte im erwarteten Format?
  const q = new URLSearchParams({ service: 'WFS', version: '2.0.0', request: 'GetFeature', typeName: DWD_LAYER,
    outputFormat: 'application/json', propertyName: DWD_FIELDS.join(','), count: '200' });
  const { body: all } = await get(`${DWD_URL}?${q}`);
  const feats = (all.features || []).map((f) => f.properties || {});
  const sev = [...new Set(feats.map((f) => f.SEVERITY))].filter((s) => !Object.hasOwn(SEVERITY, s));
  if (sev.length) find('DWD', `Unbekannte Warnstufen (SEVERITY): ${sev.join(', ')} – die App wertet sie als „gering“.`);
  const badDate = feats.filter((f) => !Number.isFinite(Date.parse(f.ONSET)) || (f.EXPIRES && !Number.isFinite(Date.parse(f.EXPIRES))));
  if (badDate.length) find('DWD', `${badDate.length} Warnung(en) mit unlesbarem Zeitformat, z. B. ONSET=„${badDate[0].ONSET}“.`);
  ok.push(`DWD: Felder vollständig, ${feats.length} aktuelle Warnungen geprüft`);
}

// ---------------- Open-Meteo ----------------

async function checkOpenMeteo() {
  // Vorhersage: alle angeforderten Größen vorhanden und auswertbar?
  const { status, body: raw } = await get(forecastUrl(FRANKFURT.lat, FRANKFURT.lon));
  if (status !== 200) return find('Open-Meteo', `Vorhersage: HTTP ${status} – ${String(raw).slice(0, 200)}`);
  const miss = [
    ...CURRENT.filter((k) => !(k in (raw.current || {}))).map((k) => `current.${k}`),
    ...HOURLY.filter((k) => !(k in (raw.hourly || {}))).map((k) => `hourly.${k}`),
    ...MINUTELY_15.filter((k) => !(k in (raw.minutely_15 || {}))).map((k) => `minutely_15.${k}`),
    ...DAILY.filter((k) => !(k in (raw.daily || {}))).map((k) => `daily.${k}`),
  ];
  if (miss.length) find('Open-Meteo', `Vorhersage: Größen fehlen in der Antwort: ${miss.join(', ')}`);
  try {
    const d = normalizeForecast(raw);
    if (d.daily.time.length < FORECAST_DAYS - 1) find('Open-Meteo', `Vorhersage reicht nur ${d.daily.time.length} statt ${FORECAST_DAYS} Tage.`);
  } catch (e) {
    find('Open-Meteo', `Vorhersage nicht auswertbar: ${e.message}`);
  }

  // Unsicherheit: liefert jedes Modell Werte?
  const sp = await get(spreadUrl(FORECAST_URL, FRANKFURT.lat, FRANKFURT.lon, FORECAST_DAYS));
  if (sp.status !== 200) find('Open-Meteo', `Modellvergleich: HTTP ${sp.status} – ${String(sp.body).slice(0, 200)}`);
  else {
    const dead = SPREAD_MODELS.filter((m) => !(sp.body.daily?.[`temperature_2m_max_${m}`] || []).some((v) => v != null));
    if (dead.length) find('Open-Meteo', `Modellvergleich: keine Werte von ${dead.join(', ')} (Modell umbenannt oder eingestellt?)`);
  }

  // Radar „Morgen“ und Wolken: Modellpunkte
  const mp = await get(modelPointsUrl([FRANKFURT]));
  if (mp.status !== 200) find('Open-Meteo', `Radar-Modell: HTTP ${mp.status} – ${String(mp.body).slice(0, 200)}`);
  else {
    const m = Array.isArray(mp.body) ? mp.body[0] : mp.body;
    const need = ['minutely_15.precipitation', 'hourly.precipitation', 'hourly.showers', 'hourly.snowfall', 'hourly.wind_speed_700hPa', 'hourly.wind_direction_700hPa', 'hourly.cloud_cover'];
    const gone = need.filter((k) => { const [b, v] = k.split('.'); return !Array.isArray(m[b]?.[v]); });
    if (gone.length) find('Open-Meteo', `Radar-Modell: Größen fehlen: ${gone.join(', ')}`);
  }

  // Ortssuche
  const g = await get(geoUrl('Berlin'));
  const hit = g.body?.results?.[0];
  if (g.status !== 200 || !hit || !Number.isFinite(hit.latitude) || typeof hit.name !== 'string') find('Open-Meteo', 'Ortssuche liefert für „Berlin“ kein gültiges Ergebnis.');
  if (!findings.some((f) => f.area === 'Open-Meteo')) ok.push('Open-Meteo: Vorhersage, Modellvergleich, Radar-Modell und Ortssuche vollständig');
}

// ---------------- Luftqualität und Pollen (Open-Meteo Air Quality) ----------------

async function checkAir() {
  const { status, body: raw } = await get(airUrl(FRANKFURT.lat, FRANKFURT.lon));
  if (status !== 200) return find('Luftqualität', `HTTP ${status} – ${String(raw).slice(0, 200)}`);
  const miss = [
    ...AQI_FIELDS.filter((k) => !(k in (raw.current || {}))).map((k) => `current.${k}`),
    ...POLLEN.filter((p) => !Array.isArray(raw.hourly?.[p.v])).map((p) => `hourly.${p.v}`),
  ];
  if (miss.length) find('Luftqualität', `Größen fehlen in der Antwort: ${miss.join(', ')}`);
  const a = computeAir(raw);
  if (!a?.aqi) find('Luftqualität', 'Kein aktueller Luftqualitätsindex für Frankfurt.');
  if (!a?.pollen) find('Luftqualität', 'Keine Pollenwerte für Frankfurt (Modell geändert?).');
  if (!findings.some((f) => f.area === 'Luftqualität')) ok.push(`Luftqualität: Index ${a.aqi.value} (${a.aqi.label}), ${Object.keys(a.pollen).length} Pollenarten`);
}

// ---------------- Bright Sky (gemessener Sonnenschein, DWD) ----------------

async function checkBrightSky() {
  const now = Math.floor(Date.now() / 1000);
  const { status, body } = await get(sunObsUrl(FRANKFURT.lat, FRANKFURT.lon, now - 12 * 3600, now));
  if (status !== 200) return find('Bright Sky', `Abfrage fehlgeschlagen (HTTP ${status}).`);
  const obs = parseSunObs(body);
  if (!obs || obs.hours.length < 3) return find('Bright Sky', 'Keine Sonnenschein-Messwerte einer Station in der Nähe von Frankfurt (Format geändert?).');
  ok.push(`Bright Sky: ${obs.hours.length} Stunden gemessen (${obs.station})`);
}

// ---------------- Zweig „data“ (Datenlauf alle 15 min) ----------------

// Den Datenlauf startet cron-job.org, diesen Check der Zeitplan von GitHub: Fällt der eine aus, meldet es der andere.
async function checkDaten() {
  const { status, body: meta } = await get(`${DATEN_URL}meta.json`);
  if (status !== 200) return find('Datenlauf', `meta.json im Zweig „data“ nicht abrufbar (HTTP ${status}).`);
  const old = staleParts(meta, Math.floor(Date.now() / 1000));
  if (old.length) find('Datenlauf', `Daten im Zweig „data“ sind veraltet: ${old.join(', ')}. Läuft der Workflow „Daten“ noch (Auslöser: cron-job.org)? Bis dahin fragt die App Bright Sky und den DWD direkt.`);
  else ok.push('Datenlauf: Stationsvorhersage, Messwerte und Satellit aktuell');
}

// ---------------- Nominatim (Ortsname für GPS) ----------------

async function checkNominatim() {
  const { status, body } = await get(reverseUrl(FRANKFURT.lat, FRANKFURT.lon), { tries: 2 });
  const a = body?.address || {};
  if (status !== 200 || !(a.city || a.town || a.village || a.municipality)) find('Nominatim', `Ortsname für GPS nicht ermittelbar (HTTP ${status}).`);
  else ok.push(`Nominatim: „${a.city || a.town || a.village || a.municipality}“`);
}

// ---------------- RainViewer + Kartenkacheln ----------------

async function checkTiles() {
  const { status, body: j } = await get(RV_URL);
  if (status !== 200) return find('RainViewer', `Radarliste nicht abrufbar (HTTP ${status}).`);
  if (!RV_HOST.test(j.host)) find('RainViewer', `Kachel-Server „${j.host}“ wird von der App nicht akzeptiert (erwartet: *.rainviewer.com) – Radar zeigt sonst evtl. nichts.`);
  const past = j.radar?.past || [];
  if (!past.length) find('RainViewer', 'Keine aktuellen Radarbilder in der Liste.');
  const bad = past.filter((f) => !RV_PATH.test(f.path) || !Number.isFinite(f.time));
  if (bad.length) find('RainViewer', `${bad.length} Radarbild(er) in unerwartetem Format, z. B. path=„${bad[0].path}“.`);
  const last = past.at(-1);
  if (last && RV_HOST.test(j.host)) {
    const t = await get(rvTileUrl(j.host, last.path, 6, 33, 21), { json: false });
    if (t.status !== 200 || !t.type.startsWith('image/png')) find('RainViewer', `Radarkachel im Format der App nicht ladbar (HTTP ${t.status}, ${t.type || '–'}).`);
    else await checkPalette(j.host, last.path);
    await checkCoverage(j.host);
  }
  const o = await get(OSM_URL.replace('{z}', 6).replace('{x}', 33).replace('{y}', 21), { json: false, tries: 2 });
  if (o.status !== 200 || !o.type.startsWith('image/')) find('OpenStreetMap', `Kartenkachel nicht ladbar (HTTP ${o.status}).`);
  if (!findings.some((f) => f.area === 'RainViewer' || f.area === 'OpenStreetMap')) ok.push(`RainViewer: ${past.length} Radarbilder, Kacheln und Karte ladbar`);
}

/**
 * Abdeckungskarte für „Regen in X Minuten“: durchsichtig = Radar vorhanden, schwarz = keins (js/rain-soon.js).
 * Frankfurt muss abgedeckt sein, der offene Atlantik nicht.
 */
async function checkCoverage(host) {
  const alpha = async (lat, lon) => {
    const z = 6, px = lon2px(lon, z), py = lat2px(lat, z), tx = Math.floor(px / TILE), ty = Math.floor(py / TILE);
    const t = await get(coverageUrl(host, z, tx, ty), { json: false, tries: 2 });
    if (t.status !== 200 || !t.type.startsWith('image/png')) return null;
    const { rgba } = decodePng(t.body);
    return rgba[(Math.floor(py - ty * TILE) * TILE + Math.floor(px - tx * TILE)) * 4 + 3];
  };
  const [fra, sea] = [await alpha(FRANKFURT.lat, FRANKFURT.lon), await alpha(35, -40)];
  if (fra == null || sea == null) find('RainViewer', 'Abdeckungskarte nicht ladbar – „Regen in X Minuten“ erscheint dann überall, auch ohne Radar.');
  else if (!(fra < 128 && sea >= 128)) find('RainViewer', `Abdeckungskarte anders als erwartet (Frankfurt Alpha ${fra}, Atlantik ${sea}) – „Regen in X Minuten“ prüfen (js/rain-soon.js).`);
  else ok.push('RainViewer-Abdeckungskarte wie erwartet');
}

/**
 * Farbpalette: Die App rechnet die Farben der Kacheln in Regenstärken zurück (js/radar-tiles.js).
 * Ändert RainViewer die Palette, wären viele Farben unbekannt – Radar und Hochrechnung zeigten falsche Stärken.
 */
async function checkPalette(host, path) {
  let colored = 0, unknown = 0;
  // Zoom 4: Europa und Nordamerika – irgendwo regnet es fast immer
  for (const [x, y] of [[8, 5], [8, 4], [7, 5], [9, 5], [4, 6], [3, 5]]) {
    const t = await get(rvTileUrl(host, path, 4, x, y), { json: false, tries: 2 });
    if (t.status !== 200) continue;
    const c = paletteCheck(decodePng(t.body).rgba);
    colored += c.colored; unknown += c.unknown;
  }
  if (colored < 500) return ok.push('RainViewer-Farbpalette nicht prüfbar (kaum Niederschlag in den Probekacheln)');
  const share = unknown / colored;
  if (share > 0.05) find('RainViewer', `Farbpalette geändert? ${(share * 100).toFixed(1)} % der Radarpixel haben unbekannte Farben (${unknown} von ${colored}) – Regenstärken in Radar und Hochrechnung wären falsch. Tabellen in js/radar-tiles.js prüfen.`);
  else ok.push(`RainViewer-Farbpalette unverändert (${(share * 100).toFixed(2)} % unbekannte Farben)`);
}

// ---------------- Bericht & Issue ----------------

const MARK = '<!-- wartung-check -->';
const TITLE = 'Wartung: Abhängigkeiten oder Datenquellen haben sich geändert';

function report() {
  const areas = [...new Set(findings.map((f) => f.area))];
  return areas.map((a) => `### ${a}\n${findings.filter((f) => f.area === a).map((f) => `- ${f.text}`).join('\n')}`).join('\n\n');
}

async function gh(path, method = 'GET', body) {
  const res = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    method,
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': UA },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: HTTP ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function syncIssue(text) {
  const open = (await gh('/issues?state=open&labels=wartung&per_page=50')).find((i) => !i.pull_request && i.body?.includes(MARK));
  const owner = REPO.split('/')[0];
  const run = process.env.GITHUB_RUN_ID ? `\n\n[Protokoll des Laufs](https://github.com/${REPO}/actions/runs/${process.env.GITHUB_RUN_ID})` : '';
  if (!text) {
    if (open) {
      await gh(`/issues/${open.number}/comments`, 'POST', { body: `✅ Beim letzten Check ist alles wieder in Ordnung.${run}` });
      await gh(`/issues/${open.number}`, 'PATCH', { state: 'closed', state_reason: 'completed' });
      console.log(`Issue #${open.number} geschlossen.`);
    }
    return;
  }
  const body = `${MARK}\n@${owner} – der wöchentliche Wartungs-Check hat Folgendes gefunden:\n\n${text}\n\n`
    + '_Die App läuft trotzdem weiter; bitte prüfen, ob eine Anpassung nötig ist. '
    + 'Dieses Issue wird automatisch aktualisiert und geschlossen, sobald der Check wieder ohne Befund ist._';
  if (!open) {
    await gh('/labels', 'POST', { name: 'wartung', color: 'fbca04', description: 'Automatischer Wartungs-Check' }).catch(() => {});
    const i = await gh('/issues', 'POST', { title: TITLE, body: body + run, labels: ['wartung'] });
    console.log(`Issue #${i.number} angelegt.`);
  } else if (!open.body.startsWith(body)) {
    // Neue/andere Befunde: Text ersetzen und kommentieren (der Kommentar löst eine Benachrichtigung aus)
    await gh(`/issues/${open.number}`, 'PATCH', { body: body + run });
    await gh(`/issues/${open.number}/comments`, 'POST', { body: `🔄 Die Befunde haben sich geändert:\n\n${text}${run}` });
    console.log(`Issue #${open.number} aktualisiert.`);
  } else {
    console.log(`Issue #${open.number} unverändert – keine neue Benachrichtigung.`);
  }
}

await check('Leaflet', checkLeaflet);
await check('DWD', checkDwd);
await check('Open-Meteo', checkOpenMeteo);
await check('Luftqualität', checkAir);
await check('Bright Sky', checkBrightSky);
await check('Datenlauf', checkDaten);
await check('Nominatim', checkNominatim);
await check('RainViewer', checkTiles);

for (const o of ok) console.log(`✔ ${o}`);
const text = report();
console.log(text ? `\nBefunde:\n${text}` : '\nKeine Befunde.');
if (process.argv.includes('--issue')) await syncIssue(text);
