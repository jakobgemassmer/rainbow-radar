// „Info“ in der Ansicht Orte: Quellen, Methodik, Datenschutz, Version. Zahlen kommen aus der Konfiguration, damit der Text stimmt.
import { uiIcon } from './icons.js';
import * as U from './units.js';
import { link, OPEN_METEO, CC_BY, DWD, BRIGHTSKY, RAINVIEWER, CAMS, C3S, SAT } from './credits.js';
import { RADAR_SPAN_MIN, RADAR_SURE_MIN, ENSEMBLE, MEDIAN_FROM_DAY, STATION, HIRES, BLEND, MOSMIX, FALLBACK, WET_DBZ, CLOUD_CODE, HIGH_CLOUD_WEIGHT,
  RAIN_SUN_MIN, RAIN_MIN_TEMP, SNOW_MAX_TEMP, SPREAD_RAIN_MODELS, KIND_SHARE, RAIN_RATE, SNOW_RATE, DRIZZLE_MAX, LONG_RAIN, DRY_DAY_FROM,
  SPREAD_LEVEL, GUST_ROUGH } from './config/thresholds.js';
import { dbzToRate } from './radar-tiles.js';
import { APP_VERSION, ENSEMBLE_MODELS, SPREAD_MODELS, MODEL_PROVIDERS, NORMAL_FROM, NORMAL_TO, SEA_FROM, DWD_RADAR, RV_STEP_S } from './config/sources.js';
import { NOWCAST, SAT_CLOUDS } from './config/tuning.js';

const REPO = 'https://github.com/jakobgemassmer/rainbow-radar';

/** Methodik (aufklappbar) */
function methodText() {
  const runs = Object.values(ENSEMBLE_MODELS);
  const total = runs.reduce((n, r) => n + r, 0);
  const pct = (x) => `${Math.round(x * 100)}\u00a0%`;
  const [lo, hi] = ENSEMBLE.band;
  return `<details class="method"><summary>Methodik${uiIcon('chevron', 'ui-ic pl-chev')}</summary>
      <p><strong>Heute</strong></p>
      <ul>
        <li><em>Wetter und Stunden:</em> das fein aufgelöste Wettermodell, das Open-Meteo für den Ort wählt.</li>
        <li><em>Regen in X Minuten:</em> Radar-Hochrechnung im Umkreis von ${U.fmtNum(NOWCAST.point.radiusKm)}\u00a0km, ab ${RADAR_SURE_MIN} Minuten zusammen mit dem Wettermodell.</li>
        <li><em>Regen, an allen Tagen nach einer Regel:</em> Ab ${pct(ENSEMBLE.minShare)} Risiko zeigt die App Regensymbol und Menge, darunter keins von beidem. Das Risiko einer Stunde ist der Anteil der Rechnungen mit mind. ${U.precip(ENSEMBLE.hourMm)}, das von Tagesabschnitt und Tag (6 bis 24 Uhr) der Anteil mit mind. ${U.precip(ENSEMBLE.wetMm)}, nie kleiner als das der höchsten Stunde. Die Menge ist das Mittel aller Rechnungen. Ist nur der Zeitpunkt offen, regnet es in den wahrscheinlichsten Stunden. In den nächsten ${RADAR_SPAN_MIN} Minuten hat das Radar Vorrang.</li>
        ${HIRES.on ? `<li><em>Rechnungen für heute und morgen:</em> zu ${pct(1 - HIRES.weight)} die Läufe der Ensembles, zu ${pct(HIRES.weight)} fein aufgelöste Modelle (1–5\u00a0km; Europa, Nordamerika, Japan). Zeigen diese labile Luft oder Blitzgefahr, wird aus dem Regensymbol ein Gewitter; ab ${pct(HIRES.stormShare)} Regenrisiko heißt es „Gewitter möglich“.</li>` : ''}
        <li><em>Heute gilt ab jetzt:</em> Symbol, Text, Risiko und große Mengenangabe nennen nur, was noch kommt, ebenso der laufende Tagesabschnitt. Was schon fiel, steht als „Bisher“ darunter.</li>
        <li><em>Bewölkung</em> in fünf Stufen, überall gleich: unter ${CLOUD_CODE.mostlyClear}\u00a0% sonnig, darüber überwiegend sonnig, ab ${CLOUD_CODE.partly}\u00a0% wolkig, ab ${CLOUD_CODE.mostlyCloudy}\u00a0% stark bewölkt, ab ${CLOUD_CODE.overcast}\u00a0% bedeckt. Hohe Schleierwolken, durch die die Sonne scheint, zählen nur zu ${pct(HIGH_CLOUD_WEIGHT)}.</li>
        <li><em>Sonnenstunden</em> passen zur Bewölkung: Open-Meteo zählt sie nach der Strahlung und liegt oft zu hoch. Bei ${CLOUD_CODE.overcast}\u00a0% Wolken zählt höchstens eine halbe Stunde Sonne je Stunde, mit Regen höchstens ${RAIN_SUN_MIN} Minuten.</li>
        <li><em>Regen oder Schnee</em> folgt der angezeigten Temperatur, auch wenn Messung oder Stationsvorhersage sie verschieben. Unter ${U.fmtNum(RAIN_MIN_TEMP)}\u00a0°C zeigt die App keinen Regen (außer gefrierendem), ab ${SNOW_MAX_TEMP}\u00a0°C keinen Schnee. Sind mehr als ${KIND_SHARE.rain * 100} und weniger als ${pct(KIND_SHARE.snow)} der Menge Schnee, heißt es „Schneeregen“, am Tag „Regen und Schnee“.</li>
        <li><em>Wörter für Regen und Schnee</em> nach der Menge je Stunde: „Nieselregen“ bis ${U.precip(DRIZZLE_MAX)}, darüber „Leichter Regen“, „Regen“ ab ${U.precip(RAIN_RATE.moderate)}, „Starker Regen“ ab ${U.precip(RAIN_RATE.heavy)}, „Leichter Schneefall“ unter ${U.precip(SNOW_RATE.moderate)}, „Starker Schneefall“ ab ${U.precip(SNOW_RATE.heavy)} Schmelzwasser. Für Abschnitt und Tag entscheidet zwischen „Nieselregen“ und „Leichter Regen“ das Mittel der Regenstunden. Fallen von ${DRY_DAY_FROM} bis 24\u00a0Uhr mind. ${U.precip(LONG_RAIN.mm)} in mind. ${LONG_RAIN.hours} Stunden (heute zählen die vergangenen mit), heißt der Tag „Dauerregen“ bzw. „Anhaltender Schneefall“, ab ${U.precip(LONG_RAIN.darkMm)} mit dunkler Wolke.</li>
        <li><em>Schauer mit Sonne im Symbol</em> zeigen Tage und Tagesabschnitte ab einem Drittel der möglichen Sonnenstunden.</li>
        <li><em>Temperatur (nur Deutschland, mit DWD-Station in der Nähe und auf ähnlicher Höhe):</em> ${MOSMIX.on ? `die nächsten ${MOSMIX.fullH} Stunden zu ${pct(MOSMIX.weight)} aus ihrer Stationsvorhersage (MOSMIX), bis ${MOSMIX.endH} Stunden auslaufend; ` : ''}ihre aktuelle Messung gleicht die nächsten ${STATION.decayH} Stunden an.</li>
        <li><em>Wenn Open-Meteo ausfällt (nur Deutschland):</em> Ist die gespeicherte Vorhersage älter als ${FALLBACK.afterH} Stunden oder fehlt sie, zeigt die App nach ${FALLBACK.waitS} Sekunden ohne Antwort (bei einem Fehler sofort) die Stationsvorhersage des DWD: rund 10 Tage, ohne UV-Index, als „Vereinfacht“ gekennzeichnet.</li>
        <li><em>Vergangene Stunden von heute:</em> Sonne, Wolken und Regen gemessen an DWD-Stationen in der Nähe (nur Deutschland). <em>Luftqualität und Pollen:</em> Copernicus CAMS (Pollen nur Europa).</li>
      </ul>
      <p><strong>Vorschau:</strong> Heute und morgen wie „Heute“. Ab Tag ${MEDIAN_FROM_DAY + 1} aus Ensembles von ${runs.length} Wetterdiensten (ECMWF, DWD, NOAA, Kanada, UK Met Office), zusammen ${total} Läufe; jeder Dienst zählt gleich viel.${BLEND.on ? ` Die Temperatur geht in den ${BLEND.hours} Stunden davor gleitend dorthin über.` : ''}</p>
      <ul>
        <li><em>Temperatur:</em> gewichteter Median der Läufe; die Spanne umfasst die mittleren ${pct(hi - lo)}.</li>
        <li><em>Niederschlag:</em> dieselbe Regel wie heute und morgen, aus allen Läufen. Weil der Zeitpunkt so weit voraus offen ist, bekommen die Regenstunden zusammen das Mittel für den ganzen Tag. Ist keine einzelne Stunde für sich wahrscheinlich, steht „Uhrzeit noch offen“ dabei. Die Spanne nennt die Menge, falls es regnet.</li>
        <li><em>Einigkeit (●●● bis ●○○):</em> Temperatur bis ${SPREAD_LEVEL.sure}\u00a0°C Spanne einig, ab ${SPREAD_LEVEL.unsure}\u00a0°C uneinig; ein Regenrisiko zwischen ${SPREAD_LEVEL.rainSplit[0] * 100} und ${pct(SPREAD_LEVEL.rainSplit[1])} senkt das Urteil. An Regentagen zählt auch die Menge, wenn sie mind. ${U.precip(SPREAD_LEVEL.gapMm)} auseinanderliegt: ab dem ${SPREAD_LEVEL.factor[0]}-Fachen höchstens „weitgehend einig“, ab dem ${SPREAD_LEVEL.factor[1]}-Fachen eine Stufe schlechter.</li>
        <li><em>Böen</em> ab Tag ${GUST_ROUGH.fromDay + 1} nur gerundet („~70“): Nach sieben Tagen liegen sie im Mittel ${GUST_ROUGH.errKmh}\u00a0km/h daneben.</li>
        <li><em>Ohne Ensemble:</em> dieselbe Rechnung aus ${SPREAD_MODELS.length} einzelnen Wettermodellen, Regen nur, wo mindestens ${SPREAD_RAIN_MODELS} so weit reichen.</li>
      </ul>
      <p><strong>Radar:</strong> letzte ${RADAR_SPAN_MIN} Minuten gemessen, nächste ${RADAR_SPAN_MIN} Minuten hochgerechnet (ab ${RADAR_SURE_MIN} Minuten „unsicher“). „Morgen“ zeigt ein einzelnes Wettermodell; die Stundenleiste mischt viele und kann abweichen.</p>
      <ul>
        <li><em>Deutschland und Umgebung:</em> Radar und Hochrechnung des DWD (über Bright Sky), alle ${DWD_RADAR.stepS / 60} Minuten, 1\u00a0km genau.</li>
        <li><em>Übrige Welt:</em> RainViewer, alle ${RV_STEP_S / 60} Minuten; die App schiebt das neueste Bild in Zugrichtung weiter.</li>
        <li><em>Am Rand des DWD-Gebiets</em> gehen beide über ${DWD_RADAR.bandKm}\u00a0km ineinander über. Regen oder Schnee erkennt überall RainViewer.</li>
        <li><em>Ist der DWD-Radar nicht erreichbar,</em> zeigt die Karte RainViewer und daneben „DWD-Radar nicht erreichbar“.</li>
        <li><em>Farben:</em> Hell-, Mittel-, Dunkelblau = leichter Regen, Regen, starker Regen; Violett = Schnee; Gelb = Gewitterkern. Blasses Blau-Lila = Niesel, blasses Rosa-Lila = Griesel: unter etwa ${U.fmtNum(Math.round(dbzToRate(WET_DBZ) * 10) / 10)}\u00a0mm/h, zählt nicht als Regen.</li>
        <li><em>Wolken:</em> Meteosat-Bild des DWD (alle 3 Stunden, Europa), mit dem Höhenwind an ${SAT_CLOUDS.windGrid ** 2} Punkten weitergeschoben. Nachts zählt das Wettermodell mit (zu ${pct(SAT_CLOUDS.modelShare)}, der stärkere Wert gilt); ab +${SAT_CLOUDS.blendFromMin} Minuten geht das Bild bis +${SAT_CLOUDS.blendToMin} Minuten ganz ins Wettermodell über. Bei „Morgen“, außerhalb Europas oder ohne Bild nur das Wettermodell.</li>
      </ul>
      <p><strong>Klima:</strong> Mittel ${NORMAL_FROM}–${NORMAL_TO} und letztes volles Jahr aus der ERA5-Reanalyse (Copernicus C3S/ECMWF), Meerestemperatur aus Open-Meteo Marine (ab ${SEA_FROM}).</p>
      <p><strong>Warnungen:</strong> amtlich vom DWD (nur Deutschland), dazu aus der Vorhersage berechnete, als nicht amtlich markierte Hinweise.</p>
    </details>`;
}

/** Datenschutz; wipe: mit dem Knopf zum Löschen (nur in „Info“) */
export function privacyHtml({ wipe = true } = {}) {
  const pol = (href) => ` · ${link(href, 'Datenschutz')}`;
  return `<p>Keine Tracker, keine Cookies, kein Konto, kein eigener Server: Rainbow Radar erhält keine Daten von dir.</p>
      <p><strong>Auf deinem Gerät:</strong> Favoriten, Einstellungen und zwischengespeicherte Wetterdaten im Browser, bis du sie löschst; technisch erforderlich (§\u00a025 Abs.\u00a02 TDDDG).</p>
      ${wipe ? `<div class="wipe">
        <button type="button" class="btn btn-danger wipe-ask" data-action="wipe-ask">Daten auf diesem Gerät löschen</button>
        <div class="wipe-confirm" hidden>
          <p>Favoriten, Einstellungen und gespeicherte Wetterdaten werden gelöscht. Die App startet danach neu.</p>
          <div class="wipe-btns">
            <button type="button" class="btn wipe-cancel" data-action="wipe-cancel">Abbrechen</button>
            <button type="button" class="btn btn-danger" data-action="wipe">Löschen</button>
          </div>
        </div>
      </div>` : ''}
      <p><strong>Was die App sendet:</strong> Dein Gerät ruft diese Dienste direkt ab. Sie sehen deine IP-Adresse und die Koordinaten des Ortes (auf etwa 10\u00a0m gerundet) bzw. den Kartenausschnitt und sind für ihre Verarbeitung selbst verantwortlich.</p>
      <ul>
        <li><em>Open-Meteo</em> (OpenMeteo GmbH, Schweiz): Wetter, Ensemble, Luftqualität, Klima, Ortssuche${pol('https://open-meteo.com/en/terms')}</li>
        <li><em>RainViewer</em> (MeteoLab Inc., USA): Radarbilder um den Ort und für den Kartenausschnitt${pol('https://www.rainviewer.com/privacy.html')}</li>
        <li><em>OpenStreetMap</em> (OpenStreetMap Foundation, Großbritannien): Kartenkacheln, Ortsname beim aktuellen Standort und bei Orten, die du auf der Radarkarte antippst${pol('https://osmfoundation.org/wiki/Privacy_Policy')}</li>
        <li><em>Deutscher Wetterdienst</em> (Deutschland): Warnungen (nur Deutschland), Satellitenbilder für den Kartenausschnitt, wenn sie nicht bei GitHub liegen${pol('https://www.dwd.de/DE/service/datenschutz/datenschutz_node.html')}</li>
        <li><em>Bright Sky</em> (Open-Source-Projekt, Server in Deutschland): Messwerte${MOSMIX.on ? ' und ersatzweise die Vorhersage' : ''} des DWD (nur Deutschland), DWD-Radar um den Ort und für den Kartenausschnitt. Ohne eigene Datenschutzerklärung, ${link('https://github.com/jdemaeyer/brightsky-infrastructure', 'Serveraufbau öffentlich')}.</li>
        <li><em>GitHub</em> (GitHub Inc., USA): Auslieferung der App; aufbereitete DWD-Daten (Satellitenbild${MOSMIX.on ? ', Stationsvorhersage' : ''}, Messwerte), abgefragt nur nach Gebiet (rund 100\u00a0km), nicht nach dem genauen Ort${pol('https://docs.github.com/de/site-policy/privacy-policies/github-general-privacy-statement')}</li>
      </ul>
      <p><strong>Suche und Standort:</strong> Der Suchbegriff geht nur an Open-Meteo. Den Standort fragt die App nur ab, wenn du „Aktueller Standort“ oder „Mein Standort“ antippst und es erlaubst.</p>
      <p><strong>Speicherdauer:</strong> auf dem Gerät bis zum Löschen. Open-Meteo löscht Server-Protokolle nach 90 Tagen, sonst gilt die Erklärung des Dienstes.</p>
      <p><strong>Rechtsgrundlage:</strong> Art.\u00a06 Abs.\u00a01 lit.\u00a0f DSGVO (berechtigtes Interesse, die gewünschten Wetterdaten anzuzeigen). Für die Schweiz und Großbritannien gilt ein Angemessenheitsbeschluss der EU; bei Diensten in den USA ist ein Zugriff von US-Behörden nicht auszuschließen.</p>
      <p><strong>Deine Rechte:</strong> Auskunft (Art.\u00a015), Berichtigung (Art.\u00a016), Löschung (Art.\u00a017), Einschränkung (Art.\u00a018) und Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art.\u00a077 DSGVO). Gerätedaten löschst du mit dem Knopf oben, Protokolle beim jeweiligen Dienst.</p>
      <p class="callout"><strong>Widerspruchsrecht (Art.\u00a021 DSGVO):</strong> Soweit die Verarbeitung auf berechtigtem Interesse beruht, kannst du ihr aus Gründen, die sich aus deiner besonderen Situation ergeben, jederzeit widersprechen. Eine formlose Nachricht genügt.</p>
      <p><strong>Verantwortlich:</strong> Jakob Gemassmer. Kontakt über GitHub: öffentlich als ${link(`${REPO}/issues`, 'Issue')} oder ${link(`${REPO}/security/advisories/new`, 'vertraulich')}.</p>`;
}

/** Info-Abschnitt: Quellen, Methodik, Datenschutz, Version */
export const infoHtml = () => `
    <div class="row row-static info-text">
      <p><strong>Daten:</strong> ${OPEN_METEO} (${CC_BY}, von der App aufbereitet) mit Modelldaten u.\u00a0a. von ${MODEL_PROVIDERS.join(', ')} · Ortssuche und Lage der Städte auf der Karte: ${link('https://www.geonames.org/', 'GeoNames')} (${CC_BY}) · Luftqualität und Pollen: ${CAMS} (Pollenstufen nach ${link('https://www.meteoschweiz.admin.ch/', 'MeteoSchweiz')}) · Klima: ERA5-Reanalyse von ${C3S}/ECMWF, Meerestemperatur aus Open-Meteo Marine · ${MOSMIX.on ? 'Warnungen, Messwerte und Stationsvorhersage' : 'Warnungen und Messwerte'}: ${DWD} (teils über ${BRIGHTSKY}) · Radar: Datenbasis: Deutscher Wetterdienst, Rasterdaten bildlich wiedergegeben (über ${BRIGHTSKY}), und ${RAINVIEWER} · Wolken: Satellitenbild ${DWD}, enthält veränderte Meteosat-Daten von ${SAT()} · Karte und Ortsname beim Standort: © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}-Mitwirkende (Nominatim), ${link('https://leafletjs.com/', 'Leaflet')}</p>
      <p>Enthält veränderte Informationen der Copernicus-Dienste (CAMS, C3S, Marine) ${new Date().getFullYear()}. Weder die Europäische Kommission noch das ECMWF haften für die Nutzung dieser Informationen. Daten des Deutschen Wetterdienstes unter ${CC_BY} (Quelle: Deutscher Wetterdienst), von der App aufbereitet.</p>
      ${methodText()}
      <details class="method"><summary>Datenschutz${uiIcon('chevron', 'ui-ic pl-chev')}</summary>${privacyHtml()}</details>
      <p>Alle Angaben ohne Gewähr. Berechnete Hinweise ersetzen keine amtlichen Warnungen.</p>
      <p><strong>Rainbow Radar</strong> · Version ${APP_VERSION} · © Jakob Gemassmer · Open Source (${link('https://www.gnu.org/licenses/agpl-3.0.de.html', 'GNU AGPL v3')}) · ${link(REPO, 'GitHub')}</p>
    </div>`;
