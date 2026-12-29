# BoardLab-Grundbibliothek

Diese Bibliothek liefert BoardLab im Installer mit, damit „Neue Platine entwerfen", die Bausteine, Prüfpunkte und
Passermarken ohne weiteren Download funktionieren. Sie enthält nur die Teile, die BoardLab selbst verwendet:
232 Symbole und 110 Footprints (die volle Bibliothek hat 22.933 Symbole und 15.471 Footprints).
3D-Modelle sind nicht enthalten – die 3D-Ansicht zeigt dafür vereinfachte Gehäuse.

Die Ordnerstruktur und der Suchindex (`index/symbols.json`, `index/footprints.json`) entsprechen der vollen
Bibliothek. Die Datei `grundbibliothek.json` kennzeichnet den Ordner als Grundbibliothek.

## Herkunft

Werk: die offiziellen KiCad-Bibliotheken kicad-symbols und kicad-footprints, Urheber: KiCad Libraries Team
(https://gitlab.com/kicad/libraries). Verwendeter Quellstand:
- kicad-symbols: Commit 5ebf9b121dae58139ad8c1040a5fc1b230ad0f85 (laut Archiv `_zip/kicad-symbols.zip`) – https://gitlab.com/kicad/libraries/kicad-symbols/-/tree/5ebf9b121dae58139ad8c1040a5fc1b230ad0f85
- kicad-footprints: Commit 359d578ab97b719cc0f4b295801458b9f8d25352 (laut Archiv `_zip/kicad-footprints.zip`) – https://gitlab.com/kicad/libraries/kicad-footprints/-/tree/359d578ab97b719cc0f4b295801458b9f8d25352

Die Symbol-Dateien (`*.kicad_sym`) und Footprint-Dateien (`*.kicad_mod`) sind unverändert übernommen; es fehlen nur die nicht benötigten Dateien.
Den Suchindex (`index/symbols.json`, `index/footprints.json`) hat BoardLab aus den Metadaten dieser Dateien erzeugt:
gefiltert auf die enthaltenen Symbole und Footprints und ohne 3D-Angaben. `grundbibliothek.json` und diese
Datei stammen von BoardLab. Erzeugt wird der Ordner mit `npx tsx tools/grundbibliothek.ts [Ordner der vollen Bibliothek]`.

## Lizenz

Die KiCad-Bibliotheken stehen unter der Creative-Commons-Lizenz CC-BY-SA 4.0
(https://creativecommons.org/licenses/by-sa/4.0/) mit einer Ausnahme: Wer mit ihnen Schaltpläne und Platinen
entwirft, darf diese Entwürfe ohne Einschränkung weitergeben und verwenden. Diese Grundbibliothek als Ganzes (auch der
daraus erzeugte Suchindex) wird unter derselben Lizenz weitergegeben. Der vollständige Lizenztext liegt bei:
- `kicad-symbols-master/LICENSE.md`
- `kicad-footprints-master/LICENSE.md`

## Volle Bibliothek verwenden

Für alle KiCad-Bauteile und die 3D-Modelle die volle Bibliothek einrichten: den Ordner „BoardLab-Bibliothek" mit den
entpackten KiCad-Bibliotheken (kicad-symbols, kicad-footprints, kicad-packages3D von https://gitlab.com/kicad/libraries)
und dem BoardLab-Suchindex. Er liegt dem Installer wegen seiner Größe (rund 3,4 GB mit 3D-Modellen) nicht bei. Einrichten:
die KiCad-Bibliotheken in den Ordner klonen (Anleitung im README von BoardLab, Abschnitt „Bauteilbibliothek"),
danach baut `npx tsx tools/build-library.ts <Ordner>` aus dem BoardLab-Quelltext den Suchindex. In BoardLab den Ordner im Bibliotheksfenster mit „Ordner der vollen Bibliothek wählen …" auswählen.
BoardLab findet sie auch von selbst unter „Dokumente\BoardLab-Bibliothek" oder über die Umgebungsvariable BOARDLAB_LIB.
Erst wenn keine volle Bibliothek gefunden wird, verwendet BoardLab diese Grundbibliothek.
