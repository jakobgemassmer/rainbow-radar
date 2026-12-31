# Zugang mit Einladung (Cloudflare)

Ein Cloudflare Worker liefert die App nur an eingeladene Geräte aus. Alle anderen sehen die Startseite mit einem Feld für den Einladungscode.

## Einmal einrichten

**1. Konto bei Cloudflare**

1. Auf [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) mit E-Mail und Passwort registrieren und die E-Mail bestätigen.
2. Fragt Cloudflare nach einer Domain oder einem bezahlten Tarif: überspringen. Der Gratis-Tarif genügt, eine Domain ist nicht nötig.
3. Unter „My Profile“ → „Authentication“ die Zwei-Faktor-Anmeldung einschalten.

**2. Adresse und Konto-ID**

1. Links „Workers & Pages“ (unter „Compute“) öffnen.
2. Beim ersten Mal legt Cloudflare eine Subdomain fest (`….workers.dev`), oder du wählst sie. Sie ist öffentlich und wird Teil der Adresse: `https://rainbow-radar.<subdomain>.workers.dev`. Ändern kann man sie auf derselben Seite, am besten vor der ersten Einladung.
3. Auf derselben Seite die „Account ID“ kopieren.

**3. API-Token**

1. Oben rechts Profil → „My Profile“ → „API Tokens“ → „Create Token“.
2. Bei „Edit Cloudflare Workers“ auf „Use template“.
3. „Account Resources“: das eigene Konto. „Zone Resources“: „All zones“. Rest so lassen.
4. „Continue to summary“ → „Create Token“ und das Token kopieren. Cloudflare zeigt es nur einmal.

**4. Drei Secrets bei GitHub**

Im Repository: Settings → Secrets and variables → Actions → „New repository secret“.

| Name | Inhalt |
|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Konto-ID aus Schritt 2 |
| `CLOUDFLARE_API_TOKEN` | Token aus Schritt 3 |
| `ADMIN_KEY` | selbst gewählter Schlüssel für die Verwaltung, mindestens 20 zufällige Zeichen, am besten aus dem Passwortmanager |

**5. Veröffentlichen**

Actions → „Tests“ → „Run workflow“ → Branch wählen. Sind die Tests grün, veröffentlicht der Job „cloudflare“; die Adresse steht am Ende seines Protokolls. Danach geschieht das bei jedem Push auf `main` von selbst.

Ein Lauf von einem anderen Branch lässt GitHub Pages unberührt. Erst ein Push auf `main` ersetzt die App dort durch den Umzugshinweis (`umzug/`).

## Einladen

1. `https://rainbow-radar.<subdomain>.workers.dev/verwaltung` öffnen und mit `ADMIN_KEY` anmelden (gilt 7 Tage).
2. Zuerst eine Einladung für dich selbst anlegen: Die Verwaltung allein öffnet die App nicht.
3. Name oder Kürzel eintragen und „Freunde“ (ohne Ablauf, 3 Geräte) oder „Bewerbung“ (3 Monate, beliebig viele Geräte) wählen. Datum und Geräte lassen sich ändern.
4. „Link kopieren“ und verschicken.

- **Sperren** wirkt auf dem Server sofort. Eine installierte App prüft das beim Öffnen, sobald sie online ist, und zeigt dann die Startseite.
- **Geräte abmelden** macht alle Plätze frei, die Einladung gilt weiter.
- **Löschen** entfernt Einladung, Namen und Geräte.
- **Neuer Schlüssel:** Secret `ADMIN_KEY` ändern und neu veröffentlichen. Bestehende Anmeldungen laufen nach höchstens 7 Tagen ab.

## Was gespeichert wird

Eine Datenbank bei Cloudflare in der EU: Einladungen (Name, Code, Ablauf, Zahl der Geräte) und je Gerät der Hash einer Zufallskennung mit dem ungefähren Monat der letzten Nutzung. Keine IP-Adressen, Orte oder Favoriten; Protokolle der Aufrufe sind aus. Abgelaufene Einladungen werden nach 30 Tagen, ungenutzte Geräte nach 400 Tagen gelöscht, jeweils beim nächsten Einlösen oder Öffnen der Verwaltung.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `router.js` | prüft jede Anfrage |
| `einladungen.js` | Regeln und Datenbank |
| `worker.js`, `wrangler.jsonc` | Verbindung zu Cloudflare |
| `seiten/` | Startseite und Verwaltung |

Geprüft von `tests/zugang.test.mjs` (in `npm test`). Lokal ausprobieren:

```
node tools/build-site.mjs _site
printf 'LOKAL=1\nADMIN_KEY=mindestens-zwanzig-zeichen\n' > cloudflare/.dev.vars
npx wrangler dev --config cloudflare/wrangler.jsonc
```
