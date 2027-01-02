// Texte der Einstellungen unter „Über die App“ (Blatt: js/ui-settings.js): Methodik, Datenquellen, Datenschutz, Version. Hier steht nur der
// Inhalt; Zahlen kommen aus der Konfiguration, damit der Text stimmt.
import * as U from './units.js';
import { link, OPEN_METEO, CC_BY, DWD, BRIGHTSKY, RAINVIEWER, CAMS, C3S, SAT } from './credits.js';
import { RADAR_SPAN_MIN, RADAR_SURE_MIN, ENSEMBLE, MEDIAN_FROM_DAY, STATION, HIRES, BLEND, MOSMIX, CLOUD_CODE, HIGH_CLOUD_WEIGHT,
  RAIN_SUN_MIN, RAIN_MIN_TEMP, SNOW_MAX_TEMP, SPREAD_RAIN_MODELS, KIND_SHARE,
  SPREAD_LEVEL, GUST_ROUGH } from './config/thresholds.js';
import { APP_VERSION, ENSEMBLE_MODELS, SPREAD_MODELS, MODEL_PROVIDERS, NORMAL_FROM, NORMAL_TO, SEA_FROM, DWD_RADAR, RV_STEP_S } from './config/sources.js';
import { NOWCAST, SAT_CLOUDS } from './config/tuning.js';

const REPO = 'https://github.com/jakobgemassmer/rainbow-radar';
const MAIL = 'gem-apps@proton.me';

/** Methodik nach Themen: [{ id, title, text, items: [[Überschrift, Text]] }] – erst, was überall gilt, dann je Ansicht */
export function methodTopics() {
  const pct = (x) => `${Math.round(x * 100)}\u00a0%`;
  const [lo, hi] = ENSEMBLE.band;
  return [
    {
      id: 'm-regeln', title: 'Allgemeine Regeln',
      items: [
        ['Regen oder Schnee', `Folgt der angezeigten Temperatur, auch wenn Messung oder Stationsvorhersage sie verschieben. Unter ${U.fmtNum(RAIN_MIN_TEMP)}\u00a0°C zeigt die App keinen Regen (außer gefrierendem), ab ${SNOW_MAX_TEMP}\u00a0°C keinen Schnee. Sind mehr als ${KIND_SHARE.rain * 100} und weniger als ${pct(KIND_SHARE.snow)} der Menge Schnee, heißt es „Schneeregen“, am Tag „Regen und Schnee“.`],
        ['Regel für Regen', `Ab ${pct(ENSEMBLE.minShare)} Risiko zeigt die App Regensymbol und Menge. Das Risiko einer Stunde ist der Anteil der Rechnungen mit mind. ${U.precip(ENSEMBLE.hourMm)}, das von Tagesabschnitt und Tag (6 bis 24 Uhr) der Anteil mit mind. ${U.precip(ENSEMBLE.wetMm)}. Die Menge ist das Mittel aller Rechnungen. Ist nur der Zeitpunkt offen, regnet es in den wahrscheinlichsten Stunden. In den nächsten ${RADAR_SPAN_MIN} Minuten hat das Radar Vorrang.`],
        ['Bewölkung', `In fünf Stufen, überall gleich: unter ${CLOUD_CODE.mostlyClear}\u00a0% sonnig, darüber heiter, ab ${CLOUD_CODE.partly}\u00a0% wolkig, ab ${CLOUD_CODE.mostlyCloudy}\u00a0% stark bewölkt, ab ${CLOUD_CODE.overcast}\u00a0% bedeckt. Hohe Schleierwolken, durch die die Sonne scheint, zählen nur zu ${pct(HIGH_CLOUD_WEIGHT)}.`],
        ['Sonnenstunden', `Passen zur Bewölkung: Bei ${CLOUD_CODE.overcast}\u00a0% Wolken zählt höchstens eine halbe Stunde Sonne je Stunde, mit Regen höchstens ${RAIN_SUN_MIN} Minuten.`],
        ['Schauer mit Sonne im Symbol', `Zeigen Tage und Tagesabschnitte ab einem Drittel der möglichen Sonnenstunden.`],
      ],
    },
    {
      id: 'm-heute', title: 'Heute',
      items: [
        ['Wetter und Stundenleiste', `Aus dem fein aufgelösten Wettermodell, das Open-Meteo für den Ort wählt.`],
        ['Temperatur in Deutschland', `${MOSMIX.on ? `Die nächsten ${MOSMIX.fullH} Stunden zu ${pct(MOSMIX.weight)} aus der DWD-Stationsvorhersage (MOSMIX), bis ${MOSMIX.endH} Stunden auslaufend; die` : 'Die'} aktuelle Messung der Station gleicht die nächsten ${STATION.decayH} Stunden an.`],
        ['Regen in X Minuten', `Radar-Hochrechnung im Umkreis von ${U.fmtNum(NOWCAST.point.radiusKm)}\u00a0km, ab ${RADAR_SURE_MIN} Minuten zusammen mit dem Wettermodell.`],
        ['Heute gilt ab jetzt', `Symbol, Text, Risiko und große Mengenangabe nennen nur, was noch kommt, ebenso der laufende Tagesabschnitt. Was schon fiel, steht als „Bisher“ darunter.`],
        ['Vergangene Stunden von heute', `Sonne, Wolken und Regen gemessen an DWD-Stationen in der Nähe (nur Deutschland).`],
        ['Luftqualität und Pollen', `Copernicus CAMS (Pollen nur Europa).`],
      ],
    },
    {
      id: 'm-vorschau', title: 'Vorschau',
      text: `Heute und morgen nach dem besten Modell von Open-Meteo. Ab Tag ${MEDIAN_FROM_DAY + 1} aus Ensembles von ${Object.keys(ENSEMBLE_MODELS).length} Wetterdiensten (ECMWF, DWD, NOAA, Kanada, UK Met Office).${BLEND.on ? ` Die Temperatur geht in den ${BLEND.hours} Stunden davor gleitend dorthin über.` : ''}`,
      items: [
        HIRES.on && ['Heute und morgen', `Zu ${pct(1 - HIRES.weight)} die Läufe der Ensembles, zu ${pct(HIRES.weight)} fein aufgelöste Wettermodelle (1–5\u00a0km; Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, wird aus dem Regensymbol ein Gewitter; ab ${pct(HIRES.stormShare)} Regenrisiko heißt es „Gewitter möglich“.`],
        ['Temperatur', `Gewichteter Median der Läufe; die Spanne umfasst die mittleren ${pct(hi - lo)}.`],
        ['Niederschlag', `Dieselbe Regel wie heute und morgen, aus allen Läufen. Weil der Zeitpunkt so weit voraus offen ist, bekommen die Regenstunden zusammen das Mittel für den ganzen Tag.`],
        ['Böen', `Ab Tag ${GUST_ROUGH.fromDay + 1} nur gerundet („~70“). Warnt der DWD vor stärkeren Böen, steht im Fazit und im Tagesdetail sein höchster Wert, auf der Rückseite der Windkachel gestrichelt.`],
        ['Einigkeit (●●● bis ●○○)', `Temperatur bis ${SPREAD_LEVEL.sure}\u00a0°C Spanne einig, ab ${SPREAD_LEVEL.unsure}\u00a0°C uneinig; ein Regenrisiko zwischen ${SPREAD_LEVEL.rainSplit[0] * 100} und ${pct(SPREAD_LEVEL.rainSplit[1])} senkt das Urteil. An Regentagen zählt auch die Menge, wenn sie mind. ${U.precip(SPREAD_LEVEL.gapMm)} auseinanderliegt: ab dem ${SPREAD_LEVEL.factor[0]}-Fachen höchstens „weitgehend einig“, ab dem ${SPREAD_LEVEL.factor[1]}-Fachen eine Stufe schlechter.`],
        ['Ohne Ensemble', `Dieselbe Rechnung aus ${SPREAD_MODELS.length} einzelnen Wettermodellen, Regen nur, wo mindestens ${SPREAD_RAIN_MODELS} so weit reichen.`],
      ].filter(Boolean),
    },
    {
      id: 'm-radar', title: 'Radar',
      text: `Letzte ${RADAR_SPAN_MIN} Minuten gemessen, nächste ${RADAR_SPAN_MIN} Minuten hochgerechnet (ab ${RADAR_SURE_MIN} Minuten „unsicher“). Die Ansicht „Bis morgen“ zeigt ein einzelnes Wettermodell.`,
      items: [
        ['Deutschland und Umgebung', `Radar und Hochrechnung des DWD (über Bright Sky), alle ${DWD_RADAR.stepS / 60} Minuten, 1\u00a0km genau.`],
        ['Übrige Welt', `RainViewer, alle ${RV_STEP_S / 60} Minuten; die App schiebt das neueste Bild in Zugrichtung weiter.`],
        ['Am Rand des DWD-Gebiets', `Gehen beide über ${DWD_RADAR.bandKm}\u00a0km ineinander über. Regen oder Schnee erkennt überall RainViewer.`],
        ['Ist das DWD-Radar nicht erreichbar', `Zeigt die Karte RainViewer und daneben „DWD-Radar nicht erreichbar“.`],
        ['Wolken', `Meteosat-Bild des DWD (alle 3 Stunden, Europa), mit dem Höhenwind an ${SAT_CLOUDS.windGrid ** 2} Punkten weitergeschoben. Nachts zählt das Wettermodell zu ${pct(SAT_CLOUDS.modelShare)} mit; ab +${SAT_CLOUDS.blendFromMin} Minuten geht das Bild bis +${SAT_CLOUDS.blendToMin} Minuten ganz ins Wettermodell über. In der Ansicht „Bis morgen“, außerhalb Europas oder ohne Satellitenbild nur das Wettermodell.`],
      ],
    },
    {
      id: 'm-klima', title: 'Klima',
      text: `Mittel ${NORMAL_FROM}–${NORMAL_TO} und letztes volles Jahr aus der ERA5-Reanalyse (Copernicus C3S/ECMWF), Meerestemperatur aus Open-Meteo Marine (ab ${SEA_FROM}).`,
    },
    {
      id: 'm-warnungen', title: 'Warnungen',
      text: `Amtlich vom DWD (nur Deutschland). Gilt eine Warnung erst oberhalb deines Orts, steht die Höhe dabei („ab 1500 m“) und sie kommt nach allen, die am Ort gelten. Dazu berechnet die App Warnungen aus der Vorhersage selbst – Hinweise sind als nicht amtlich markiert.`,
    },
  ];
}

/** Datenquellen: [Überschrift, Text] */
export const dataSources = () => [ // in der Reihenfolge der Ansichten
  ['Vorhersage', `${OPEN_METEO} (${CC_BY}, von der App aufbereitet) mit Modelldaten u.\u00a0a. von ${MODEL_PROVIDERS.join(', ')}`],
  [MOSMIX.on ? 'Warnungen, Messwerte und Stationsvorhersage' : 'Warnungen und Messwerte', `${DWD} (teils über ${BRIGHTSKY})`],
  ['Luftqualität und Pollen', `${CAMS} (Pollenstufen nach ${link('https://www.meteoschweiz.admin.ch/', 'MeteoSchweiz')})`],
  ['Radar', `Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben (über ${BRIGHTSKY}), und ${RAINVIEWER}`],
  ['Wolken', `Satellitenbild ${DWD}, enthält veränderte Meteosat-Daten von ${SAT()}`],
  ['Karte und Ortsname beim Standort', `© ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}-Mitwirkende (Nominatim), ${link('https://leafletjs.com/', 'Leaflet')}`],
  ['Klima', `ERA5-Reanalyse von ${C3S}/ECMWF, Meerestemperatur aus Open-Meteo Marine`],
  ['Ortssuche', `${link('https://www.geonames.org/', 'GeoNames')} (${CC_BY})`],
];
/** Hinweise, die die Lizenzen verlangen */
export const licenceNotes = () => [
  `Höhendaten: Copernicus DEM, © DLR e. V. 2010 bis 2014 und © Airbus Defence and Space GmbH 2014 bis 2018, bereitgestellt im Rahmen von Copernicus durch die Europäische Union und die ESA; alle Rechte vorbehalten.`,
  `Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine) ${new Date().getFullYear()}. Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes unter ${CC_BY} (Quelle: Deutscher Wetterdienst), von der App aufbereitet.`,
];

/** Datenschutz in Teilen: für das Blatt „Datenschutz“ und den ersten Start */
export function privacy() {
  const pol = (href) => ` · ${link(href, 'Datenschutz')}`;
  return {
    short: 'Keine Tracker, kein Konto. Gespeichert wird auf dem Server nur, dass dein Gerät eingeladen ist, nicht deine Orte oder deine Nutzung.',
    device: ['Auf deinem Gerät', `Favoriten, Einstellungen und zwischengespeicherte Wetterdaten im Browser, bis du sie löschst, dazu ein Cookie mit einer Zufallskennung für den Zugang (höchstens 400\u00a0Tage); technisch erforderlich (§\u00a025 Abs.\u00a02 TDDDG).`],
    services: [ // Name, Anbieter und Land, was gesendet wird
      ['Open-Meteo', 'OpenMeteo GmbH, Schweiz', `Wetter, Ensemble, Luftqualität, Klima, Ortssuche${pol('https://open-meteo.com/en/terms')}`],
      ['RainViewer', 'MeteoLab Inc., USA', `Radarbilder um den Ort und für den Kartenausschnitt${pol('https://www.rainviewer.com/privacy.html')}`],
      ['OpenStreetMap', 'OpenStreetMap Foundation, Großbritannien', `Kartenkacheln, Ortsname beim aktuellen Standort und bei Orten, die du auf der Radarkarte antippst${pol('https://osmfoundation.org/wiki/Privacy_Policy')}`],
      ['Deutscher Wetterdienst', 'Deutschland', `Warnungen (nur Deutschland), Satellitenbilder für den Kartenausschnitt, wenn sie nicht bei GitHub liegen${pol('https://www.dwd.de/DE/service/datenschutz/datenschutz_node.html')}`],
      ['Bright Sky', 'Open-Source-Projekt, Server in Deutschland', `Messwerte${MOSMIX.on ? ' und ersatzweise die Vorhersage' : ''} des DWD (nur Deutschland), DWD-Radar um den Ort und für den Kartenausschnitt. Ohne eigene Datenschutzerklärung, ${link('https://github.com/jdemaeyer/brightsky-infrastructure', 'Serveraufbau öffentlich')}.`],
      ['Cloudflare', 'Cloudflare Inc., USA', `Auslieferung der App und Prüfung der Einladung. Für Orte in Berlin liefert der Server auch das Radar, für „Berlin“ aus der Suche die Vorhersage; er erfährt dabei nur, dass der Ort in Berlin liegt${pol('https://www.cloudflare.com/de-de/privacypolicy/')}`],
      ['GitHub', 'GitHub Inc., USA', `Aufbereitete DWD-Daten (Satellitenbild${MOSMIX.on ? ', Stationsvorhersage' : ''}, Messwerte), abgefragt nur nach Gebiet (rund 100\u00a0km), nicht nach dem genauen Ort${pol('https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement')}`],
    ],
    sends: `Die Dienste sehen deine IP-Adresse und die Koordinaten des Ortes (auf etwa 10\u00a0m gerundet, deinen Standort auf etwa 100\u00a0m) bzw. den Kartenausschnitt und sind für ihre Verarbeitung selbst verantwortlich.`,
    details: [
      ['Einladung', `Zu deinem Gerät sind ein Prüfwert der Zufallskennung, die Einladung (mit einem Namen oder Kürzel) und der ungefähre Monat der letzten Nutzung gespeichert, in einer Datenbank bei Cloudflare in der EU. Ein nicht mehr genutztes Gerät wird nach 400\u00a0Tagen gelöscht, eine abgelaufene Einladung nach 30\u00a0Tagen, spätestens wenn danach wieder jemand eine Einladung nutzt oder verwaltet.`],
      ['Suche und Standort', `Der Suchbegriff geht nur an Open-Meteo. Den Standort fragt die App nur ab, wenn du „Aktueller Standort“ oder „Mein Standort“ antippst und es erlaubst.`],
      ['Speicherdauer', `Auf dem Gerät bis zum Löschen. Open-Meteo löscht Server-Protokolle nach 90 Tagen, sonst gilt die Erklärung des Dienstes.`],
      ['Rechtsgrundlage', `Art.\u00a06 Abs.\u00a01 lit.\u00a0f DSGVO (berechtigtes Interesse, die gewünschten Wetterdaten anzuzeigen und den Zugang auf Eingeladene zu beschränken). Für die Schweiz und Großbritannien gilt ein Angemessenheitsbeschluss der EU; bei Diensten in den USA ist ein Zugriff von US-Behörden nicht auszuschließen.`],
      ['Deine Rechte', `Auskunft (Art.\u00a015), Berichtigung (Art.\u00a016), Löschung (Art.\u00a017), Einschränkung (Art.\u00a018) und Widerspruch (Art.\u00a021) und Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art.\u00a077 DSGVO). Gerätedaten löschst du mit dem Knopf oben, Protokolle beim jeweiligen Dienst.`],
    ],
  };
}
/** Datenschutz am Stück (erster Start) */
export function privacyHtml() {
  const { short, device, services, sends, details } = privacy(), p = ([t, x]) => `<p><strong>${t}:</strong> ${x}</p>`;
  return `<p>${short}</p>${p(device)}${p(['Was die App sendet', `Dein Gerät ruft diese Dienste direkt ab. ${sends}`])}
    <ul>${services.map(([n, who, what]) => `<li><em>${n}</em> (${who}): ${what}</li>`).join('')}</ul>${details.map(p).join('')}`;
}

export const DISCLAIMER = 'Alle Angaben ohne Gewähr. Berechnete Hinweise ersetzen keine amtlichen Warnungen.';
/** Wer die App verantwortet */
export const contactHtml = () => `Verantwortlich: Jakob Gemassmer, <a href="mailto:${MAIL}">${MAIL}</a>`;
/** Fußzeile: Version, Quelltext, Lizenz */
export const aboutHtml = () => `Rainbow Radar · Version ${APP_VERSION}<br>Open-Source-Projekt auf ${link(REPO, 'GitHub')}, Lizenz: AGPL-3.0`;
