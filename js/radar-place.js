// Orte auf der Radarkarte: der gewählte Ort als kleines Schild (Name, dazu Symbol und Temperatur zur gezeigten Uhrzeit) und der angetippte als Blase mit
// Knopf „zum Ort wechseln“; dazu in der Leiste sein Regenverlauf, genau über der Zeitachse des Reglers.
// Einfach oder doppelt getippt: Nach dem ersten Tippen erscheint sofort ein Ring, der Ort öffnet erst, wenn TAP.waitMs lang kein
// zweites folgt – das zweite zoomt wie gewohnt. Der Ring zeigt zugleich, wie genau man treffen muss: Liegt der gewählte Ort, ein
// Favorit oder eine Stadt (je nach Zoom ab einer Größe) darin, gilt er, sonst die Gemeinde an der getippten Stelle.
import { uiIcon, wxIcon } from './icons.js';
import { wxIconKey, WMO, wxText } from './weathercodes.js';
import { isPrecipCode, codeForRate, snowMajority } from './wx.js';
import { getCurrentMany, reverseGeocode } from './api.js';
import { nearTemp } from './mosmix.js';
import { rainSoon, timeline, rainText, barHeight } from './rain-soon.js';
import { dryText } from './rain-answer.js';
import { radarList } from './radar-source.js';
import { TILE, dec, rateOf, isSnow } from './radar-tiles.js';
import { nowcastZoom } from './nowcast.js';
import { lon2px, lat2px, wrapLon, distKm, KM_PER_DEG } from './math.js';
import { getFavorites, placeKey } from './state.js';
import { fmtTime } from './time.js';
import { cssPx } from './css-vars.js';
import { hideHint } from './hint.js';
import { nearPoint } from './at-time.js';
import { esc, lru, reducedMotion } from './util.js';
import * as U from './units.js';
import { WET_DBZ } from './config/thresholds.js';
import { loadCities, nearest } from './towns.js';
import { NOWCAST } from './config/tuning.js';
import { RADAR_TAP as TAP } from './config/display.js';

const names = lru(TAP.names); // Ortsname je Stelle (auf TAP.nameDigits gerundet)

/** Langer Ortsname in zwei möglichst gleich langen Zeilen („Rothenburg ob der Tauber“), damit das Schild so schmal bleibt wie sein Text */
function twoLines(name) {
  if (name.length <= TAP.nameLine) return name;
  const mid = name.length / 2, cut = [...name.matchAll(/ /g)].map((m) => m.index).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0];
  return cut == null ? name : `${name.slice(0, cut)}\n${name.slice(cut + 1)}`;
}

/** Messung am Ort je Bild der Liste: [{ t, wet, rate, cover, snow }] (nur Bilder, deren Kachel lädt) */
async function measured(list, { lat, lon }, times) {
  const z = nowcastZoom(NOWCAST.point.zoom), px = lon2px(lon, z), py = lat2px(lat, z);
  const tx = Math.floor(px / TILE), ty = Math.floor(py / TILE), i = Math.floor(py - ty * TILE) * TILE + Math.floor(px - tx * TILE);
  const all = await Promise.all(list.past.filter((p) => p.time >= times[0] && p.time <= times[1]).map(async (p) => {
    const vals = await list.src.load(list, p.path, z, tx, ty, true).catch(() => null);
    if (!vals) return null;
    const v = vals[i], wet = !!v && dec(v) >= WET_DBZ;
    return { t: p.time, wet, rate: v ? rateOf(v) : 0, cover: 1, snow: isSnow(v), sure: true };
  }));
  return all.filter(Boolean);
}

/**
 * @param o.map, o.L     Leaflet-Karte
 * @param o.tl           Zeitleiste (js/radar-timeline.js)
 * @param o.panel        Leiste unter der Karte (.map-panel); ohne sie nur Schild und Blase, ohne Regenverlauf (Übung, js/howto.js)
 * @param o.root         Element um die Karte (ohne Leiste)
 * @param o.pad          so weit bleibt der Punkt vom Kartenrand
 * @param o.place        () => gewählter Ort oder null
 * @param o.now          (t, past) => { temp, code, isDay } des gewählten Orts oder null: jetzt (ohne t) oder zum Zeitpunkt t der
 *                       Zeitleiste; past: Radarmessungen am Ort [{ t, wet, rate, snow }], soweit schon geladen
 * @param o.known        (Ort) => { temp, code, isDay, tz } aus seiner schon geladenen Vorhersage oder null (dann fragt die Blase selbst)
 * @param o.tz           () => Zeitzone der Karte
 * @param o.onPick       (Ort) => void – zum Ort wechseln; fehlt er, ist der Pfeil nur ein Bild
 * @param o.changed      () => void – Ort geöffnet, geschlossen oder neu gezeichnet (Quellenvermerk, Uhrzeit)
 */
export function createRadarPlace({ map, L, tl, panel = null, root = panel?.closest('.radar'), pad = TAP.pad, place, now, known: loaded = () => null, tz, onPick, enabled, changed = () => {} }) {
  const box = panel?.querySelector('.rp'), bars = panel?.querySelector('.rp-bars');
  let pill = null, spot = null, cur = null; // cur: { place, w (Wetter jetzt), series, text (Punkte ab jetzt; null: kein Radar), run }
  let run = 0, timer = 0, openedAt = 0, barsFor = null;

  // ---------- Wetter am gewählten Ort zur gezeigten Uhrzeit ----------
  let back = { key: '', pts: [] }; // Radarmessungen dort: erst geladen, wenn die Zeitleiste zurückgeht
  function measuredBack(p) {
    const first = tl.frames[0].t, newest = tl.frames[tl.nowIdx].t, key = `${placeKey(p)}|${newest}`;
    if (back.key === key) return back.pts;
    const mine = back = { key, pts: [] };
    radarList(p).then((list) => (list ? measured(list, p, [first, newest]) : [])).then((pts) => { mine.pts = pts; if (back === mine) redraw(); }, () => {});
    return mine.pts;
  }
  /** Schon berechnet wie in „Heute“, also sofort und ohne Abruf; am neuesten Radarbild der Wert von jetzt */
  function placeNow(p) {
    if (!tl.current || tl.idx === tl.nowIdx) return now();
    return now(tl.current.t, tl.idx < tl.nowIdx ? measuredBack(p) : []);
  }
  /** … wenn die Blase am gewählten Ort steht; sonst null */
  const ownNow = () => { const p = place(); return p && placeKey(p) === placeKey(cur.place) ? placeNow(p) : null; };
  const redraw = () => (cur ? draw() : drawPill());

  // ---------- Schild des gewählten Orts ----------
  let pillHtml = '';
  function drawPill() {
    const p = place();
    if (!p) { pill?.remove(); pill = null; pillHtml = ''; return; }
    const w = placeNow(p);
    const html = `<span class="loc-dot"></span><b class="loc-pill">${p.name ? `<i>${esc(twoLines(p.name))}</i>` : ''}${w ? `${wxIcon(wxIconKey(w.code, w.isDay), 'wx')}${U.temp(w.temp)}` : ''}</b>`;
    const icon = () => L.divIcon({ className: 'loc-pin', html: (pillHtml = html), iconSize: [TAP.dotPx, TAP.dotPx] });
    if (!pill) pill = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, icon: icon() }).addTo(map);
    else if (html !== pillHtml) pill.setIcon(icon());
    pill.setLatLng([p.lat, p.lon]);
    root.classList.toggle('spot-is-place', !!cur && placeKey(cur.place) === placeKey(p));
  }

  // ---------- Tippen ----------
  const cancel = () => { clearTimeout(timer); timer = 0; };
  function ring({ x, y }) {
    const e = L.DomUtil.create('i', 'tap-ring', map.getContainer());
    Object.assign(e.style, { left: `${x}px`, top: `${y}px`, width: `${2 * TAP.radiusPx}px`, height: `${2 * TAP.radiusPx}px` });
    setTimeout(() => e.remove(), TAP.ringMs);
  }
  map.on('click', (e) => {
    if (!enabled()) return;
    if (timer) { cancel(); return; } // zweites Tippen: gezoomt wird mit „dblclick“
    ring(e.containerPoint);
    if (box) hideHint('mapHint');
    loadCities().catch(() => {});
    timer = setTimeout(() => { timer = 0; tapped(e.latlng.wrap()); }, map.doubleClickZoom.enabled() ? TAP.waitMs : 0);
  });
  // langsamer Doppelklick (Maus): Der Ort ist schon offen, gemeint war der Zoom
  map.on('dblclick', () => { cancel(); if (cur && map.doubleClickZoom.enabled() && performance.now() - openedAt < TAP.slowMs) close(); });
  map.on('zoomstart dragstart', cancel);

  async function tapped(at) {
    const r = ++run, zoom = map.getZoom();
    const p0 = map.latLngToContainerPoint(at), p1 = map.containerPointToLatLng([p0.x + TAP.radiusPx, p0.y]);
    const here = { lat: at.lat, lon: at.lng }, km = distKm(here, { lat: p1.lat, lon: p1.lng });
    const known = nearest([place(), ...getFavorites()].filter(Boolean), here, km);
    if (known) { open(known, r); return; }
    let city = null;
    if (zoom < TAP.cityUntil) {
      const lists = await loadCities().catch(() => []);
      if (r !== run) return;
      const near = [];
      lists.slice(0, 1 + TAP.cityZoom.filter((z) => zoom >= z).length).forEach((a) => {
        for (let i = 0; i < a.length; i += 2) if (Math.abs(a[i] - here.lat) * KM_PER_DEG <= km) near.push({ lat: a[i], lon: a[i + 1] });
      });
      city = nearest(near, here, km);
    }
    const { lat, lon } = city || here;
    open({ lat: +lat.toFixed(TAP.digits), lon: +wrapLon(lon).toFixed(TAP.digits), name: '' }, r);
  }

  /** Ort öffnen: Punkt und Blase sofort, Name, Wetter und Regenverlauf, sobald sie da sind */
  async function open(p, r = ++run) {
    cur = { place: (p = { ...p }), w: null, series: null, text: undefined, named: !!p.name };
    openedAt = performance.now();
    spot?.remove();
    spot = L.marker([p.lat, p.lon], { interactive: false, keyboard: false, zIndexOffset: TAP.zIndex,
      icon: L.divIcon({ className: 'rp-spot', html: `<i class="rp-halo"></i><i class="rp-dot"></i><div class="rp-bubble"><span class="rp-wx"></span><div><b></b><span class="rp-now"></span></div>${onPick ? `<button type="button" class="rp-go">${uiIcon('chevron')}</button>` : `<span class="rp-go" aria-hidden="true">${uiIcon('chevron')}</span>`}</div>`, iconSize: [TAP.dotPx, TAP.dotPx] }) }).addTo(map);
    const bubble = spot.getElement().querySelector('.rp-bubble');
    L.DomEvent.disableClickPropagation(bubble);
    if (onPick) bubble.querySelector('.rp-go').addEventListener('click', () => { const c = cur; if (c) { close(); onPick(c.place); } });
    if (box) {
      root.classList.add('place-open');
      box.inert = false;
    }
    barsFor = null;
    draw();
    changed();
    intoView();
    const live = () => r === run && cur;
    const nameOf = async () => {
      if (p.name) return;
      const k = `${p.lat.toFixed(TAP.nameDigits)},${p.lon.toFixed(TAP.nameDigits)}`;
      const info = names.get(k) || await reverseGeocode(p.lat, p.lon);
      if (info) names.set(k, info);
      if (live()) { Object.assign(cur.place, info || { name: 'Gewählter Punkt', admin: '', country: '', cc: '' }); cur.named = !!info; draw(); shift(); changed(); }
    };
    const weather = async () => {
      // dieselbe Temperatur wie „Heute“, wohin der Pfeil führt: samt Messwert und Stationsvorhersage
      let w = loaded(p) || ownNow(), late = null;
      if (!w) {
        w = (await getCurrentMany([p], { keep: false }).catch(() => null))?.[placeKey(p)] || null;
        const near = w && nearTemp(w.d, p).catch(() => w.temp);
        const temp = near && await Promise.race([near, new Promise((res) => { setTimeout(res, TAP.nearMs); })]);
        if (temp != null) w.temp = temp;
        else late = near;
      }
      if (!live()) return;
      cur.w = w;
      late?.then((temp) => { if (live()) { w.temp = temp; draw(); } });
      if (cur.w?.tz) cur.place.tz = cur.w.tz;
      cur.wDone = true;
      barsFor = null; // auch die Uhrzeiten der Balken
      draw(); shift(); changed();
    };
    const rain = async () => {
      const [nc, list] = await Promise.all([rainSoon(p, { urgent: true }).catch(() => undefined), radarList(p).catch(() => null)]);
      if (!live()) return;
      if (!nc) { cur.text = null; cur.fail = nc === undefined; draw(); return; }
      cur.nc = nc;
      const first = tl.frames[0]?.t ?? nc.t0, past = list ? await measured(list, p, [first, nc.t0]) : [];
      if (!live()) return;
      cur.series = [...past, ...(timeline(nc, nc.t0) || []).filter((x) => !past.some((y) => y.t === x.t))].sort((a, b) => a.t - b.t);
      cur.text = timeline(nc) || [];
      barsFor = null;
      draw();
    };
    nameOf(); weather(); if (box) rain();
  }

  function close() {
    if (!cur) return;
    run++;
    cancel();
    cur = null;
    root.classList.remove('place-open', 'spot-is-place');
    if (box) box.inert = true;
    const s = spot;
    spot = null;
    s.getElement()?.classList.add('out');
    setTimeout(() => s.remove(), reducedMotion() ? 0 : TAP.outMs);
    changed();
  }

  const zone = () => cur?.w?.tz || cur?.place.tz || tz();
  /** Wert zum Bild f: derselbe Zeitpunkt, bei Zwischenbildern der nächste */
  const at = (f) => nearPoint(cur.series, f.t);

  /** Blase, Kopf der Leiste und Balken nach dem Stand der Daten und dem gewählten Bild */
  function draw() {
    if (!cur) return;
    const own = ownNow(); // der gewählte Ort: wie auf seinem Schild
    const w = own ? { ...cur.w, temp: own.temp, code: own.code, isDay: own.isDay } : cur.w, { text } = cur, name = cur.place.name || 'Ort wird gesucht …', f = tl.current, x = f && at(f), el = spot.getElement();
    const dry = w && !isPrecipCode(w.code) ? w.code : WMO.overcast, isDay = w ? w.isDay : true;
    const code = x?.wet ? codeForRate(x.rate, x.snow) : cur.series ? dry : w?.code;
    const word = x ? (x.wet ? (x.snow ? 'Schnee' : 'Regen') : 'trocken') : w && !cur.series ? wxText(w.code, isDay) : '';
    el.querySelector('.rp-wx').innerHTML = code == null ? '' : wxIcon(wxIconKey(code, isDay), 'wx');
    el.querySelector('b').textContent = twoLines(name);
    el.querySelector('.rp-now').textContent = [w && U.temp(w.temp), word].filter(Boolean).join(' · ') || (cur.wDone ? 'Wetter nicht verfügbar' : 'Lädt …');
    if (!box) { drawPill(); return; }
    el.querySelector('.rp-go').setAttribute('aria-label', `Zu ${cur.place.name || 'diesem Ort'} wechseln`);
    const dryTo = cur.series?.at(-1).t;
    // erst hier in Worte fassen: Die Zeitzone des Orts kommt oft später als das Radar
    const words = text && rainText(text, zone());
    const say = text === undefined ? { title: 'Regen wird berechnet …', sub: '' }
      : text === null ? { title: cur.fail ? 'Radar gerade nicht erreichbar' : 'Kein Radar', sub: cur.fail ? 'Bitte später noch einmal antippen' : 'Kein Regenradar verfügbar', code: null }
        : !words ? (dryTo ? { ...dryText(text.length ? text : cur.series, zone()), code: dry } : { title: 'Kein Regen in Sicht', sub: '', code: dry }) : words;
    const head = `<span class="rp-ic">${say.code == null ? '' : wxIcon(wxIconKey(say.code, isDay), 'wx')}</span><div><b>${esc(say.title)}</b><span>${esc(say.sub)}</span></div>`;
    const hd = box.querySelector('.rp-text');
    if (hd.dataset.html !== head) { hd.dataset.html = head; hd.innerHTML = head; }
    if (barsFor !== tl.frames) { barsFor = tl.frames; drawBars(); }
    const idx = String(tl.idx);
    if (bars.dataset.idx !== idx) { bars.dataset.idx = idx; [...bars.children].forEach((b, i) => b.classList.toggle('on', i === tl.idx)); }
    drawPill();
  }

  /** Balken genau über den Stellen des Reglers (wie die Marke „jetzt“, js/radar-timeline.js) */
  function drawBars() {
    const fr = tl.frames, t0 = fr[0]?.t, span = (fr.at(-1)?.t ?? 0) - t0, thumb = cssPx('--range-thumb');
    bars.dataset.idx = '';
    bars.innerHTML = span > 0 ? fr.map((f) => {
      const x = at(f), h = x ? barHeight(x) : 0, r = (f.t - t0) / span;
      return `<i class="${h ? (x.snow ? 'snow' : 'rain') : 'none'}${x && !x.sure ? ' unsure' : ''}" style="left:calc(${r * 100}% + ${(0.5 - r) * thumb}px);height:${h ? Math.round(h * 100) : 0}%"></i>`;
    }).join('') : '';
    bars.style.setProperty('--n', String(Math.max(1, fr.length - 1)));
    const wet = (cur.series || []).filter((x) => x.wet);
    bars.setAttribute('aria-label', wet.length ? `${snowMajority(wet.filter((x) => x.snow).length, wet.length) ? 'Schnee' : 'Regen'} zwischen ${fmtTime(wet[0].t, zone())} und ${fmtTime(wet.at(-1).t, zone())}` : 'Kein Regen im gezeigten Zeitraum');
  }

  /** Karte so schieben, dass Blase und Punkt frei stehen (oben Umschalter, unten die höhere Leiste) */
  function intoView() {
    const p = map.latLngToContainerPoint(spot.getLatLng()), s = map.getSize();
    const x = Math.max(pad.side, Math.min(s.x - pad.side, p.x)), y = Math.max(pad.top, Math.min(s.y - pad.bottom, p.y));
    if (x !== p.x || y !== p.y) map.panBy([p.x - x, p.y - y], { animate: !reducedMotion() });
    shift();
  }
  /** Blase am Kartenrand zur Mitte rücken, ihre Spitze bleibt am Punkt */
  function shift() {
    if (!spot) return;
    const b = spot.getElement().querySelector('.rp-bubble'), x = map.latLngToContainerPoint(spot.getLatLng()).x, half = b.offsetWidth / 2;
    const max = map.getSize().x - TAP.edgePx;
    b.style.setProperty('--dx', `${Math.round(Math.max(TAP.edgePx + half - x, Math.min(max - half - x, 0)))}px`);
  }
  map.on('move', shift);
  box?.querySelector('.rp-x').addEventListener('click', close);
  if (box) document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cur && !e.defaultPrevented) close(); });

  return { draw() { redraw(); changed(); }, close, get open() { return !!cur; },
    /** Zeitzone des angetippten Orts ('' ohne Ort oder solange sie unbekannt ist) und sein Name (nur ein echter) */
    get zone() { return cur?.w?.tz || cur?.place.tz || ''; }, get name() { return cur?.named ? cur.place.name : ''; },
    /** Schild oder Blase zeigt das Wetter am Ort (Open-Meteo) */ get weather() { return /<svg/.test(pillHtml) || !!cur?.w; } };
}
