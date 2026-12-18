# Darts-App

Eigene Dart-Web-App für unsere Freundesgruppe. Ein iPhone an der Scheibe erkennt die Würfe per Kamera und zählt automatisch. Turniere, Accounts per Einladung und die Saison-Rangliste kommen auf diesem Fundament dazu (siehe Konzeptdokument).

## Stand: Kamera-Erkennung

Die Erkennung läuft komplett im Browser (Safari auf dem iPhone), ohne Server und ohne Autodarts.

1. **Scheibe finden (automatisch):** Die App sucht die roten und grünen Ringe, rechnet aus Doppelring und Bull die Perspektive aus und passt dann das ganze Muster der Scheibe (Ringe, schwarze und helle Felder) genau an das Bild an (`src/vision/autocalib.ts`). Weil sich die Farben alle 36° wiederholen, wird die 20 nach oben gelegt; falls das Handy schief hängt, kann man die Zahlen drehen. Dazu prüft sie Licht, Abstand und Winkel. Von Hand (vier Punkte am äußeren Doppelring) geht es nur noch als Notlösung. Verrutscht die Kamera, sucht die Station die Scheibe selbst neu.
2. **Neuer Dart:** Ein Bewegungsmelder auf einem kleinen Bild merkt, wann sich etwas bewegt hat und wann das Bild wieder still ist. Dann wird das scharfe Bild „flach“ entzerrt und mit dem vorherigen verglichen.
3. **Spitze finden:** In der entzerrten Ansicht ist jeder Dart entlang einer Linie vom Handy weg „verschmiert“. Die Spitze ist das Ende, das dem Handy am nächsten liegt. Eine robuste Linienanpassung (RANSAC) kommt mit schräg steckenden Darts klar, die dünne Stahlspitze wird bis zum Ende verfolgt.
4. **Aufnahme:** Nach drei Darts heißt es „Darts ziehen“. Verschwinden Darts oder greift eine Hand ins Bild, beginnt das Ziehen. Ist die Scheibe wieder leer, ist die Aufnahme fertig.
5. **Verdeckte Darts:** Fehlen beim Ziehen Darts, zeigt die App „1 Dart fehlt – Darts einzeln ziehen“. Wird beim Ziehen ein bisher verdeckter Dart sichtbar, wird er nachgetragen. Auch eine verdeckte Spitze wird nachgemessen, sobald der verdeckende Dart weg ist. Taucht nichts mehr auf, zählt der Dart 0.
6. **Korrigieren:** Jeder Dart lässt sich antippen und im entzerrten Bild an die richtige Stelle ziehen oder per Tastenfeld eingeben. Die App zählt mit, wie viele Aufnahmen ohne Korrektur richtig waren (Ziel: 90 %).
7. **Trainingsdaten:** Zu jeder Aufnahme werden Bild und endgültige Dart-Positionen auf dem Handy gespeichert und lassen sich als Zip herunterladen. Damit wird das eigene KI-Modell trainiert (Ordner `training/`).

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

Ganze Station im Browser mit künstlichem Kamerabild testen: `npm run build`, dann ein Video mit `training/make_video.py` erzeugen und `npm run e2e -- video.y4m sequence.json` starten.

## Aufbau

- `src/vision/` – Erkennung ohne Browser-Abhängigkeiten (Geometrie, Kalibrierung, Bildvergleich, Spitzen, Aufnahme-Logik)
- `src/components/station/` – Station-Seite: Kamera, Kalibrierung, Korrektur
- `src/lib/` – Kamera, Einstellungen, Trainingsdaten (IndexedDB)
- `training/` – künstliche Testbilder (Python), Training des eigenen Modells
