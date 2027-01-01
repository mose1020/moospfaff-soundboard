# Moospfaff Soundboard

**Windows-Programm:** [neueste Version herunterladen](https://github.com/mose1020/moospfaff-soundboard/releases/latest)

**Docker:** `docker pull ghcr.io/mose1020/moospfaff-soundboard:latest`, siehe [Mit Docker](#mit-docker)

Kleine Website mit Knöpfen, die Töne abspielen. Sie läuft auf dem eigenen Rechner, braucht kein Internet und außer Node.js (ab Version 20) keine weiteren Pakete.

## Starten

```bash
npm start
```

Danach im Browser <http://localhost:8095> öffnen.

## Eigene Töne

Tondateien in den Ordner `sounds/` legen und die Seite neu laden. Es gehen MP3, WAV, OGG, OPUS, M4A, AAC und FLAC.

- **Name:** Der Dateiname steht auf dem Knopf. Aus `_` wird ein Leerzeichen.
- **Reihenfolge:** Eine Zahl vorne sortiert und wird nicht angezeigt, z. B. `01_Huhn.mp3`.
- **Kategorien:** Jeder Unterordner wird zu einer eigenen Kategorie. Auch hier sortiert die Zahl vorne und wird nicht angezeigt. Zurzeit gibt es `1_Wald_und_Hof`, `2_Geist`, `3_Quatsch` und `4_Lied`.
- **Fassungen:** Unterordner in einer Kategorie sind verschiedene Fassungen derselben Töne, z. B. `2_Geist/1_Tiefer` und `2_Geist/2_Höher`. Neben dem Namen der Kategorie erscheint dann ein Schalter. Töne mit gleichem Namen teilen sich einen Knopf.
- **Lieder:** Dateien über 1 MB gelten als Lied. Sie werden erst beim Abspielen geladen, und erneutes Antippen stoppt sie. Alle kürzeren Töne lädt die Seite gleich am Anfang in den Speicher.

### Herkunft der Töne

| Ton | Quelle | Lizenz |
|---|---|---|
| Huhn | [Chicken clucking](https://freesound.org/people/Breviceps/sounds/456803/) von Breviceps, gekürzt | CC0 |
| Baum fällen | Axtschläge: [timber.wav](https://freesound.org/people/hazure/sounds/23709/) von hazure, gekürzt, langsamer und lauter gemacht. Fallender Baum: [Big Tree Fall in Forest](https://freesound.org/people/Kinoton/sounds/494071/) von Kinoton, gekürzt | [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) (Namensnennung nötig) und CC0 |
| Johannes, Rosina, Jakob | Eigene Aufnahmen, zugeschnitten | – |
| Aufgescheuchte Hühner | [Agitated Chickens in Hen House](https://freesound.org/people/craigsmith/sounds/479594/) und [Chickens Agitated and Excited](https://freesound.org/people/craigsmith/sounds/479584/) von craigsmith, gekürzt, gemischt und lauter gemacht | CC0 |
| Kategorie Lied: „Moospfaff“ | Das ganze Lied „Moospfaff“, leiser gemacht | Veröffentlichung erlaubt |
| Erdmann | Ausschnitt aus dem Lied „Moospfaff“, zugeschnitten | Veröffentlichung erlaubt |
| Kategorie Geist: „Grund und Boden“, die drei Wörter einzeln und „Moos“ | Eigene Aufnahmen, tiefer und langsamer gemacht, mit Hall, in zwei Tonhöhen | – |
| Kategorie Geist: „Muderboden“ | Ausschnitt aus dem Lied „Moospfaff“, tiefer und langsamer gemacht, mit tiefem Grundton und wenig Hall, in zwei Tonhöhen | Veröffentlichung erlaubt |
| Pinkeln | Am Rechner selbst erzeugt, gemischt mit Tropfen aus [Peeing outside.WAV](https://freesound.org/s/346674/) (Nutzerkonto dort gelöscht) | CC0 |

Das Bild `public/moospfaff.svg` ist für dieses Projekt gezeichnet.

## Bedienung

- Antippen spielt ab, erneutes Antippen startet von vorne. Mehrere Töne können gleichzeitig laufen. Ein Lied stoppt beim erneuten Antippen.
- „Tiefer/Höher“ bei „Geist“ legt fest, welche Stimme beim nächsten Antippen kommt. Der Schalter startet und stoppt nichts, ein laufender Ton spielt zu Ende. Die Wahl bleibt gespeichert.
- „Regler“ bei „Geist“ öffnet die Regler für die Geist-Töne: Lautstärke, Tonhöhe, Tempo, Doppelstimme, Zittern, Hall, Echo, Bass und Klarheit. Änderungen hört man sofort, auch während ein Ton läuft. Eine andere Tonhöhe macht die Stimme auch schneller oder langsamer, das Tempo ändert nur die Geschwindigkeit. „Mehr Hall“ kommt zu dem Hall dazu, der schon in den Tönen steckt. Der Punkt am Knopf zeigt, dass etwas verstellt ist. Welche Kategorien Regler haben, steht in `public/app.js` bei `MIXER_FOR`.
- Oben in den Reglern wählt man, wofür sie gelten: „Alle“ oder ein einzelner Ton. Was man bei einem Ton verstellt, gilt nur für ihn, in beiden Fassungen. Er bekommt einen Punkt und folgt „Alle“ nicht mehr, bis man „Wieder wie ‚Alle‘“ drückt. Alles bleibt automatisch auf dem Gerät gespeichert. „Anhören“ spielt den gewählten Ton, bei „Alle“ den zuletzt benutzten.
- „Schleife aus/an“ unter einem Knopf legt fest, ob der Ton endlos läuft. Der Schalter startet und stoppt nichts: Gestartet wird mit dem Knopf, nochmal antippen stoppt die Schleife. Wird sie während des Abspielens ausgeschaltet, spielt der Ton noch zu Ende. Der Schalter bleibt an, bis man ihn ausschaltet oder die Seite neu lädt.
- Tasten `1` bis `9` spielen die ersten neun Töne, `Umschalt` + Zahl schaltet deren Schleife an oder aus. `Esc` stoppt alles.

## Einstellungen

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `8095` | Port der Website |
| `HOST` | `127.0.0.1` | Nur dieser Rechner. Mit `0.0.0.0` auch für andere Geräte im Netz |

Es gibt keine Anmeldung: Wer die Adresse erreicht, kann die Töne abrufen.

## Am Handy

Im gleichen WLAN, dann für jeden im Netz: `HOST=0.0.0.0 npm start`. Sicherer ist eine Freigabe nur für eigene Geräte, zum Beispiel mit Tailscale Serve.

Neue Töne und Änderungen in `public/` sind ohne Neustart da, es reicht, die Seite neu zu laden.

## Mit Docker

Das Image enthält die Website mit allen Tönen und läuft auf normalen PCs (amd64) und auf ARM-Geräten wie Raspberry Pi oder Mac (arm64).

```bash
docker run -d --name moospfaff-soundboard --restart unless-stopped -p 8095:8095 ghcr.io/mose1020/moospfaff-soundboard:latest
```

Danach im Browser <http://localhost:8095> öffnen. So ist die Seite auch für andere Geräte im Netz erreichbar. Mit `-p 127.0.0.1:8095:8095` geht sie nur auf diesem Rechner. Ohne https fehlt auf anderen Geräten der Regler „Tempo“.

Auf die neueste Version wechseln:

```bash
docker pull ghcr.io/mose1020/moospfaff-soundboard:latest
docker rm -f moospfaff-soundboard
```

Danach den Befehl zum Starten noch einmal ausführen. Wer eine feste Version möchte, nimmt statt `latest` zum Beispiel `1.8.0`. Eigene Töne statt der mitgelieferten: `-v /pfad/zu/den/toenen:/app/sounds:ro` ergänzen.

GitHub baut das Image bei jeder neuen Version selbst (`.github/workflows/docker.yml`), probiert es aus und stellt es dann als `latest` bereit.

## Windows-Programm

Das Programm enthält alle Töne und läuft ohne Internet. Gibt es eine neue Version, erscheint oben ein Hinweis. Geladen und installiert wird erst nach einem Klick.

Neue Version veröffentlichen:

```bash
npm version patch
git push --follow-tags
```

GitHub baut daraufhin das Programm (`.github/workflows/windows.yml`), installiert es zur Probe, spielt jeden Ton einmal ab und stellt es erst dann unter „Releases“ bereit. Danach wird noch geprüft, ob sich eine ältere Version darauf aktualisieren lässt. Ein Probebau ohne Veröffentlichung geht mit `gh workflow run windows.yml`. Das Docker-Image entsteht gleichzeitig.

`npm run desktop` startet das Programm zum Ausprobieren auf diesem Rechner, vorher einmal `npm install`.

## Entwicklung

```bash
npm run dev    # startet bei Änderungen am Server neu
npm test
```
