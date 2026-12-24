# Darts-App

Eigene Dart-Web-App für unsere Freundesgruppe. Ein iPhone an der Scheibe erkennt die Würfe per Kamera und zählt automatisch. Turniere, Accounts per Einladung und die Saison-Rangliste kommen auf diesem Fundament dazu (siehe Konzeptdokument).

**Adresse:** https://nuechtern-darts.github.io/ (Repo `nuechtern-darts/nuechtern-darts.github.io`, online bei jedem Merge auf `main`). Bis zum 24.12.2026 lief die App unter `jonas77x.github.io/Darts-App/`. Das alte Repo `Jonas77x/Darts-App` baut denselben Code mit `NEXT_PUBLIC_MOVED_TO` und zeigt nur noch den Weg zur neuen Adresse, nachdem es hochgeladen hat, was nur auf dem Handy lag (`src/ui/Moved.tsx`).

## Stand: Kamera-Erkennung

Die Erkennung läuft komplett im Browser (Safari auf dem iPhone), ohne Server und ohne Autodarts.

1. **Scheibe finden (automatisch):** Die App sucht die roten und grünen Ringe, rechnet aus Doppelring und Bull die Perspektive aus und passt dann das ganze Muster der Scheibe (Ringe, schwarze und helle Felder) genau an das Bild an (`src/vision/autocalib.ts`). Weil sich die Farben alle 36° wiederholen, wird die 20 nach oben gelegt; falls das Handy schief hängt, kann man die Zahlen drehen. Dazu prüft sie Licht, Abstand und Winkel. Von Hand (vier Punkte am äußeren Doppelring) geht es nur noch als Notlösung. Verrutscht die Kamera, sucht die Station die Scheibe selbst neu. Das Finden allein ist nur auf etwa 2 mm genau, und das hat am 23.12. aus manchem Triple ein einfaches Feld gemacht. Deshalb misst `src/vision/snap.ts` danach nach, wo die farbigen Ringe und die Grenzen der Felder wirklich liegen, und zieht die Ansicht genau darauf (an echten Bildern auf etwa 0,2 mm). Das passiert beim Start, nach jedem Stoß ans Handy und immer, wenn die Scheibe leer ist.
2. **Neuer Dart:** Ein Bewegungsmelder auf einem kleinen Bild merkt, wann sich etwas bewegt hat und wann das Bild wieder still ist. Dann wird das scharfe Bild „flach“ entzerrt und mit dem vorherigen verglichen. Vorher wird es genau auf das Bild der leeren Scheibe ausgerichtet (`src/vision/align.ts`): Im ersten echten Testvideo sackte das Handy in der Halterung langsam ab, nach einer Minute um gut 2 mm, und ohne Nachführung leuchteten alle Drähte und Zahlen als „Änderung“ auf. Ein „Dart“, der schon im nächsten Bild wieder weg ist, ohne dass jemand zieht, wird als Flackern verworfen. Wird das Handy angestoßen, richtet die Station das Bild selbst neu aus (erst weiter suchen, sonst die Scheibe neu finden), ohne die laufende Aufnahme zu verlieren. Auch ohne Würfe wird die Lage alle paar Sekunden geprüft. Dreht sich das Bild, sucht die Station die Scheibe selbst neu. Friert das Kamerabild ein (Safari auf dem iPhone schaltet die Kamera stumm, während die Ansage spricht, [WebKit-Fehler 218815](https://bugs.webkit.org/show_bug.cgi?id=218815)), merkt das die Station (es vergleicht zweimal pro Sekunde ein kleines Bild: bleibt es 4 s exakt gleich, oder 1 s bei stummer Kamera, hängt die Kamera; `CameraWatch` in `src/lib/camera.ts`) und startet die Kamera neu. Lage, Aufnahme und Spielstand bleiben erhalten. Wird die Scheibe von Grund auf neu gesucht, behält die Station die Drehung der Zahlen bei, die beim Einrichten galt (`closestTurn` in `src/vision/pipeline.ts`). Im Menü erstellt „Bericht für Claude“ (wie alles Technische nur für Admins sichtbar) eine Zip mit Kamerabild, entzerrten Standbildern, Leerbild, Einstellungen und Protokoll (`src/lib/report.ts`, `src/lib/stationLog.ts`), die man im Chat teilen kann. Mit „Bilder zum Lernen schicken“ (Menü, standardmäßig an) schickt die Station jeden Dart (Fenster davor und danach, etwa 45 kB), Korrekturen und das Protokoll in die Tabelle `station_reports` (`src/lib/stationUpload.ts`, `supabase/migrations/0002_station_reports.sql`). Große Bilder der ganzen Scheibe gehen nur mit, wenn eine Aufnahme unklar war, dazu jede zehnte klare Aufnahme und alle zehn Minuten ein Kamerabild (`src/lib/reportSpace.ts`). Lesen kann sie nur, wer den Leseschlüssel hat (`scripts/station-reports.mjs`), in der Datenbank steht nur dessen Hash. Berichte werden nach 14 Tagen gelöscht, und mehr als 200 MB belegen sie nie: Dann gehen zuerst die ältesten großen Bilder, zuletzt die Darts (`supabase/migrations/0003_station_space.sql`).
3. **Spitze finden:** In der entzerrten Ansicht ist jeder Dart entlang einer Linie vom Handy weg „verschmiert“. Die Spitze ist das Ende, das dem Handy am nächsten liegt. Eine robuste Linienanpassung (RANSAC) kommt mit schräg steckenden Darts klar, die dünne Stahlspitze wird bis zum Ende verfolgt. Das ist nur die erste Schätzung: Danach misst das eigene KI-Modell (`src/vision/tipModel.ts`) die Spitze im ganzen veränderten Bereich nach. Es sieht das Bild vor und nach dem Wurf mit angehobenen dunklen Tönen, denn auf schwarzen Feldern hebt sich die Stahlspitze kaum ab. Es verwirft auch Schatten und Bewegungen des Zahlenrings, die wie ein Dart aussehen.
4. **Aufnahme:** Nach drei Darts heißt es „Darts ziehen“. Verschwinden Darts oder greift eine Hand ins Bild, beginnt das Ziehen. Ist die Scheibe wieder leer, ist die Aufnahme fertig.
5. **Verdeckte Darts:** Wird beim Ziehen ein bisher verdeckter Dart sichtbar, wird er still nachgetragen. Liegt die Spitze eines Darts hinter einem anderen (KI unsicher und Spitze direkt am anderen Dart), misst die Station beim Ziehen selbst nach (`hiddenBy` und `peek` in `src/vision/tracker.ts` und `pipeline.ts`). Dafür schaut sie auch zwischen zwei Standbildern nach und glaubt nur zwei Blicken, die übereinstimmen. Bis dahin, und wenn alle Darts auf einmal gezogen werden, gilt ihre beste Schätzung: Sieht der Dart deutlich kürzer aus als die anderen, liegt die Spitze dort, wo ein Dart der üblichen Länge enden würde (`pointBehind` in `src/vision/tracker.ts`). Taucht ein fehlender Dart nicht mehr auf, zählt er 0. Die Station fragt nie nach und weist auf nichts davon hin (Wunsch vom 23.12.2026).
6. **Üben mit 501:** Die Station zählt die erkannten Darts als 501-Leg mit Doppel-Aus (Restpunkte, Überworfen, Weg zum Finish, Schnitt, fertige Legs) und sagt die Aufnahmen an (`src/game/practice.ts`). Beim Einrichten läuft das Kamerabild live, und die gefundenen Linien folgen der Kamera, damit man das Handy gut ausrichten kann. Wo das iPhone es der Webseite erlaubt, zoomt die Kamera beim Einrichten selbst so weit an die Scheibe heran, dass die ganze Scheibe mit etwas Rand das Bild füllt (`src/vision/zoom.ts`), mit Knöpfen für mehr oder weniger Zoom. Die Ansage lässt sich an der Station ausschalten.
7. **Korrigieren:** Jeder Dart lässt sich antippen und im entzerrten Bild an die richtige Stelle ziehen oder per Tastenfeld eingeben. Die App zählt mit, wie viele Aufnahmen ohne Korrektur richtig waren (Ziel: 100 %). Es gibt keine Nachfragen und keine Markierung für unsichere Darts: Die KI entscheidet selbst, und wer einen Fehler sieht, tippt den Dart an.
8. **Trainingsdaten:** Zu jeder Aufnahme werden Bild und endgültige Dart-Positionen auf dem Handy gespeichert (die letzten 100 Aufnahmen) und lassen sich als Zip herunterladen. Damit wird das eigene KI-Modell trainiert (Ordner `training/`).

## Stand: Turnier-App

- **Heute:** laufender Turnierabend mit allen Scheiben, „Match starten“, was als Nächstes kommt. Ein Handy kann als **Station** einer Scheibe laufen (`/scheibe/?t=…&b=1`): Es zählt alle Matches dieser Scheibe nacheinander.
- **Zählen:** 501 (301/701), Legs und Sets, Double/Single/Master Out, Double In. Checkout-Wege, Korrektur jedes Darts über „Verlauf“, Eingabe als einzelne Darts oder als Summe. Hoch- und Querformat.
- **Turnier:** K.-o. (mit Freilosen), Gruppen + K.-o., Jeder gegen Jeden. Oder **mit eigenen Worten beschreiben** („eine Gruppe, jeder 4 Spiele, dann K.-o. ab Viertelfinale, Platz 8 gegen 9 spielen ein Entscheidungsspiel“): `src/tournament/describe.ts` liest den Text direkt auf dem Handy (ohne Server, nach Regeln, mit Tippfehlern), `src/tournament/plan.ts` baut daraus den Spielplan, und jede Angabe lässt sich danach mit Plus und Minus ändern. Versteht die App einen Satz falsch, gehört er als Beispiel in `describe.test.ts`. Spiele werden automatisch auf 1–3 Scheiben verteilt, niemand spielt zweimal gleichzeitig. Turnierbaum live.
- **Rangliste:** Saison mit 10 Abenden, Punkte 5 / 3 / 2 / 0, Gleichstand nach Leg-Differenz, danach Play-offs der besten vier. Statistiken (Average, 180er, höchstes Finish, Checkout-Quote).
- **Profil:** Hell/Dunkel, Spieler, Einladungscodes, Mitteilungen für den Turnier-Host.

Ohne Server-Einstellungen läuft alles **lokal auf einem Gerät**. Für mehrere Handys, Konten und Mitteilungen braucht es Supabase:

1. Projekt auf supabase.com anlegen, `supabase/migrations/0001_init.sql` im SQL-Editor ausführen (mehrfaches Ausführen schadet nicht).
2. Authentication → Sign In / Providers → Email: „Confirm email“ ausschalten (die App verschickt keine Mails).
3. Projekt-URL und Publishable Key in `src/data/config.ts` eintragen (öffentliche Werte, die Datenbank-Regeln schützen die Daten).
4. Für Mitteilungen: Edge Function `supabase/functions/notify` deployen, Secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` setzen, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` beim Build.
5. Die erste Person registriert sich mit dem Code `START` (wird Admin). Alle weiteren brauchen eine Einladung aus dem Profil (Link mit Code).

**Konten und Rechte:** Jeder ändert nur seinen eigenen Spieler (Name, Foto, Farbe, Flagge), sein Passwort und kann sein Konto löschen (der Spieler bleibt dann als Gast in alten Spielen). Gäste ändert, wer sie angelegt hat, oder ein Admin. Turniere, Spiele und Saisons sind gemeinsam. Wer schon als Gast gespielt hat und sich mit genau diesem Namen registriert, übernimmt den Gast samt Spielen. Passwort vergessen: Ein Admin setzt im Profil unter „Mitglieder“ ein neues. Die Regeln prüft `scripts/test-db.sh` auf einem normalen Postgres (läuft in der CI).

## Entwicklung

```bash
npm install
npm run dev        # http://localhost:3000/station/
npm test           # Unit-Tests inkl. Erkennung auf einer künstlichen Wurfserie
npm run build      # statische Seite in out/
```

Erkennung an vielen künstlichen Wurfserien messen:

```bash
python -m venv .venv && .venv/bin/pip install -r training/requirements.txt
.venv/bin/python training/make_sequences.py /tmp/seqs --count 20 --no-shadows
npm run eval -- /tmp/seqs
```

Automatische Kalibrierung an schweren Testbildern messen (schlechtes Licht, Unschärfe, bunte Umrandung, Gegenstände im Bild):

```bash
.venv/bin/python training/make_calib_set.py /tmp/calset --count 60
npx tsx scripts/eval-autocalib.ts /tmp/calset
```

Echtes Testvideo vom Handy (Menüpunkt „Testvideo aufnehmen“) so auswerten, wie es die Station tun würde:

```bash
npx tsx scripts/run-video.ts video.mp4 --model public/models/tip.onnx --out /tmp/video-debug
```

Ganze Station im Browser mit künstlichem Kamerabild testen: `npm run build`, dann ein Video mit `training/make_video.py` erzeugen und `npm run e2e -- video.y4m sequence.json` starten.

### KI-Modell

Die Station und alle Spiele mit Kamera schicken zu jedem Dart das Bild davor und danach (Berichte der Art `dart`). Daraus lernt das Modell für die Spitze weiter. Die Sammlung liegt außerhalb des Repos (`LEARN_HOME`), denn die Bilder sind privat. Ein Durchgang (`training/learn.sh`, macht Claude jede Nacht, wenn genug neue Darts da sind):

```bash
training/learn.sh get       # neue Darts holen, Bögen zum Ansehen zeichnen (/tmp/learn/look)
python training/learn.py label "$LEARN_HOME" 213=ok 317=103.4,88 305=no rest=ok   # jede Spitze am Bild prüfen
training/learn.sh test      # zweimal lernen, jeweils an den Aufnahmen testen, die das Modell nie gesehen hat
training/learn.sh result    # Vergleich mit dem Modell, das online ist
training/learn.sh final     # mit allen Darts lernen
training/learn.sh ship 4    # ins Projekt übernehmen, neue Versionsnummer
```

Regeln:

- Gelernt wird nur aus angesehenen Darts. Die eigene Antwort der KI ist kein Beweis, sonst lernt sie ihre Fehler auswendig. Bei Korrekturen stimmt das Feld, die Stelle oft nur ungefähr.
- Es zählt nur das Ergebnis an neuen Darts (`new darts`), die das Modell von heute und das Probemodell beide nie gesehen haben. Das fertige Modell hat alle Darts gesehen, seine Trefferzahl daran sagt nichts.
- Online geht ein neues Modell nur, wenn es an neuen Darts mehr Felder richtig hat und in den gezeichneten Spielen (`learn.sh drawn`) nicht mehr als 1 % verliert (weniger ist Zufall).
- Die Sammlung behält höchstens 6000 Darts, schwierige zuerst (`learn.py tidy`).

Einzelne Schritte von Hand:

```bash
STATION_READER_KEY=... node scripts/station-reports.mjs /tmp/station-reports
python training/reports_to_pairs.py /tmp/station-reports /tmp/pairs   # danach check.jpg ansehen
python training/canon_scene.py /tmp/synth.npz --backgrounds LEERE_SCHEIBEN
npx tsx scripts/eval-pairs.ts /tmp/pairs --model public/models/tip.onnx
```

## Aufbau

- `src/vision/` – Erkennung ohne Browser-Abhängigkeiten (Geometrie, Kalibrierung, Bildvergleich, Spitzen, Aufnahme-Logik)
- `src/components/station/` – Station-Seite: Kamera, Kalibrierung, Korrektur
- `src/lib/` – Kamera, Einstellungen, Trainingsdaten (IndexedDB)
- `training/` – künstliche Testbilder (Python), Training des eigenen Modells
- `src/game/` – 501-Regeln, Checkout-Wege, Statistiken
- `src/tournament/` – Turnierformen, Scheiben-Verteilung, Saison-Tabelle
- `src/data/` – Speicher (lokal oder Supabase), Anmeldung
- `src/app/(app)/`, `src/ui/` – App-Seiten und Bausteine
- `supabase/` – Datenbank-Schema und Funktion für Mitteilungen
