---
id: leiterbahnbreite-strom
titel: Leiterbahnbreite und Strombelastbarkeit
stand: 1
---
# Leiterbahnbreite und Strombelastbarkeit

## Grundlagen der Strombelastbarkeit von Leiterbahnen
Die Strombelastbarkeit einer Leiterbahn wird nicht durch das Kupfer selbst begrenzt, sondern durch die Erwärmung, die der Strom im Widerstand der Bahn erzeugt. Die Verlustleistung steigt mit dem Quadrat des Stroms (P = I² · R). Eine Bahn ist dann "ausreichend breit", wenn ihre Temperatur bei Dauerstrom nur um einen festgelegten Wert über die Umgebung steigt, typisch 10 °C, bei unkritischen Aufbauten auch 20 °C. Entscheidend sind drei Größen:
- der Querschnitt (Breite mal Kupferdicke),
- die Lage (Außenlage gibt Wärme an Luft ab, Innenlage ist im Laminat eingebettet),
- die Umgebung (Kupferflächen in der Nähe, Plattendicke, Luftstrom, Nachbarbahnen mit Strom).
Zwei Normen liefern Richtwerte: die ältere IPC-2221 mit einer einfachen Formel und die neuere IPC-2152 mit messdatenbasierten Diagrammen. Beide geben Richtwerte, keine Garantie: Die tatsächliche Temperatur hängt vom ganzen Aufbau ab. Bei engen Auslegungen gehört eine Messung mit Wärmebildkamera oder Thermoelement am Muster dazu.

## Richtwerte nach IPC-2221 für Außenlagen
Die IPC-2221 beschreibt die Strombelastbarkeit mit einer Näherungsformel, in die Querschnitt und zulässige Erwärmung eingehen; für Innenlagen nimmt sie nur halb so viel Strom an wie für Außenlagen. Richtwerte für eine Außenlage mit 35 µm Kupfer (1 oz) und 10 °C Erwärmung, nach dieser Formel gerechnet:
- 0,5 A: ca. 0,12–0,15 mm
- 1 A: ca. 0,3 mm
- 2 A: ca. 0,8 mm
- 3 A: ca. 1,4 mm
- 5 A: ca. 2,8 mm
Bei 70 µm Kupfer (2 oz) genügt für denselben Strom ungefähr die halbe Breite, weil der Querschnitt gleich bleibt. Bei 20 °C zulässiger Erwärmung darf die Bahn etwa 30–40 % schmaler sein. Die Werte gelten für eine einzelne Bahn ohne benachbarte Wärmequellen. Liegen mehrere stromführende Bahnen dicht nebeneinander oder sitzt die Bahn neben einem heißen Bauteil, solltest du großzügiger auslegen. Für Bastler gilt eine einfache Faustregel bis ca. 3 A: auf 35 µm Außenlage mindestens 1 mm Breite je 2 A, und Versorgungsbahnen nicht unter 0,25 mm. Darüber wächst die nötige Breite schneller als der Strom (5 A brauchen ca. 2,8 mm, nicht 2,5 mm).

## Innenlagen und IPC-2152
Innenlagen sind im Laminat eingebettet und geben Wärme nur über das umgebende Material ab. Die IPC-2221 setzt deshalb für Innenlagen pauschal nur den halben Strom an, was bei gleichem Strom etwa die 2,5- bis 2,6-fache Breite einer Außenlage bedeutet: 1 A auf 35 µm innen und 10 °C Erwärmung braucht nach IPC-2221 ca. 0,8 mm. Die neuere IPC-2152 hat diesen Ansatz anhand von Messungen überarbeitet. Sie zeigt, dass Innenlagenbahnen in üblichen Mehrlagenplatten oft kaum schlechter sind als Außenlagen, weil Kupferebenen in der Nähe die Wärme sehr gut verteilen. Andererseits berücksichtigt sie, dass dünne Platten ohne Kupferflächen schlechter kühlen. Für die Praxis heißt das:
- IPC-2221 für Innenlagen ist konservativ und auf der sicheren Seite.
- Wer mit IPC-2152 rechnet, muss Plattendicke, Abstand zu Kupferebenen und Kupferanteil angeben; ein guter Rechner fragt danach.
- Die Innenlagen-Kupferdicke ist beim Fertiger oft geringer (z. B. 17 µm oder 35 µm), das beim Fertiger prüfen.

## Spannungsfall auf Leiterbahnen
Der Spannungsfall auf einer Leiterbahn ist oft das strengere Kriterium als die Erwärmung, besonders bei niedrigen Versorgungsspannungen wie 3,3 V oder 1,8 V. Kupfer hat bei 20 °C einen spezifischen Widerstand von ca. 0,0172 Ω·mm²/m. Daraus ergeben sich Richtwerte:
- 35 µm Kupfer: ca. 0,5 mΩ pro Quadrat, also eine 1 mm breite Bahn ca. 0,5 mΩ je mm Länge.
- 70 µm Kupfer: ca. 0,25 mΩ pro Quadrat.
Beispiel: 100 mm lange, 1 mm breite Bahn auf 35 µm Kupfer hat ca. 50 mΩ. Bei 2 A fallen dort ca. 100 mV ab, auf Hin- und Rückleiter zusammen ggf. das Doppelte. Der Widerstand steigt mit ca. 0,4 % je Kelvin, eine warme Bahn hat also mehr Spannungsfall. Faustregel: Der Spannungsfall auf Versorgungsbahnen sollte unter 1–2 % der Versorgungsspannung bleiben. Bei empfindlichen Verbrauchern hilft eine Fühlerleitung (Sense) zum Regler oder eine Kupferfläche statt einer Bahn.

## Pulsströme und Effektivwert
Pulsströme belasten eine Leiterbahn thermisch nach ihrem Effektivwert (RMS), nicht nach dem Spitzenwert, solange die Pulse kurz gegenüber der thermischen Zeitkonstante der Bahn sind. Diese liegt bei üblichen Bahnen im Bereich von Sekunden. Ein Motorstrom mit 10 A Spitze bei 10 % Einschaltdauer hat einen Effektivwert von ca. 3,2 A; für die Erwärmung reicht dann die Breite für etwa 3,2 A. Trotzdem gilt:
- Für den Spannungsfall zählt der Spitzenstrom. Ein kurzer Einbruch kann einen Mikrocontroller zurücksetzen.
- Einschaltströme (z. B. Ladestrom großer Kondensatoren) dauern meist nur Millisekunden und sind für die Bahn thermisch unkritisch, für Steckverbinder und Vias aber nicht immer.
- Bei Kurzschluss muss die Bahn bis zum Auslösen der Sicherung durchhalten. Bei sehr schmalen Bahnen kann die Bahn selbst zur Sicherung werden, was unkontrolliert ist.
- Schnelle Pulsströme brauchen zusätzlich eine kurze, induktivitätsarme Schleife; das ist eine Frage der Führung, nicht der Breite.

## Vias und Engstellen im Strompfad
Engstellen bestimmen die Strombelastbarkeit eines Pfades: Eine breite Bahn nützt wenig, wenn der Strom durch ein einzelnes Via, einen schmalen Pad-Anschluss oder eine Wärmefalle (Thermal Relief) muss. Ein Via mit 0,3 mm Bohrung und üblicher Hülsenkupferdicke von ca. 20–25 µm verträgt konservativ etwa 0,5–1 A Dauerstrom; die genaue Hülsendicke beim Fertiger prüfen. Für höhere Ströme setzt du mehrere Vias parallel, z. B. vier Vias für 3 A, und verteilst sie über die Breite der Bahn. Weitere Engstellen:
- Wärmefallen an Pads in Kupferflächen: die Stege sind oft nur 0,25–0,5 mm breit. Für Leistungspfade Stege verbreitern oder volle Anbindung wählen.
- Hälse am Pad, wo eine breite Bahn auf ein kleines Pad trifft: kurz halten, die Bahn möglichst bis ans Pad breit führen.
- Steckverbinder und Klemmen haben eigene Grenzwerte im Datenblatt.
Breite Bahnen verlegst du in BoardLab wie alle anderen mit 0°-, 45°- und 90°-Segmenten; an Knicken die volle Breite beibehalten.

## Entscheidung: Breite Bahn, dickeres Kupfer oder Kupferfläche?
Für Ströme bis ca. 2–3 A ist eine ausreichend breite Bahn auf 35 µm Außenlage die einfachste und günstigste Lösung. Darüber stehen drei Möglichkeiten zur Wahl:
- Breitere Bahn: kostet nichts, braucht aber Platz. Gut bis ca. 5 A auf der Außenlage, wenn Platz da ist.
- 70 µm Kupfer: halbiert die nötige Breite, kostet beim Fertiger Aufpreis und verschlechtert die Mindestabstände und Mindestbreiten für feine Strukturen (größere Ätztoleranzen). Sinnvoll, wenn eine Platine überwiegend Leistung führt.
- Kupferfläche (Polygon) oder dieselbe Bahn auf zwei Lagen parallel mit vielen Vias: bestes Verhältnis aus Strom, Spannungsfall und Wärmeverteilung, gut für Leistungspfade ab ca. 5 A.
Empfehlung: Zuerst Bahnbreite nach IPC-2221 mit 10 °C bestimmen, dann den Spannungsfall prüfen und die strengere Anforderung nehmen. Wird die Bahn breiter als ca. 3–4 mm, lieber Kupferfläche oder zwei Lagen parallel nutzen. 70 µm nur wählen, wenn die feinsten Strukturen (z. B. Fine-Pitch-ICs) das zulassen. Risiko aller Varianten: Engstellen an Vias und Pads übersehen.

## Typische Fehler bei der Bahnbreite
Die häufigsten Fehler bei der Auslegung von Leiterbahnbreiten sind:
- Standardbreite (z. B. 0,25 mm) auch für Versorgung und Motorstrom verwenden, weil der Autorouter keine Netzklasse kennt. Abhilfe: Netzklassen für Leistungsnetze mit eigener Mindestbreite anlegen.
- Nur die Erwärmung prüfen und den Spannungsfall vergessen, besonders bei langen Bahnen und Spannungen unter 5 V.
- Den Rückleiter (Masse) schmaler auslegen als die Hinleitung. Der Strom fließt in beiden.
- Innenlagen wie Außenlagen behandeln, obwohl die Innenlage oft dünneres Kupfer hat und nach IPC-2221 schlechter kühlt.
- Ein einzelnes Via in einem 3-A-Pfad.
- Spitzenstrom statt Effektivwert für die Erwärmung ansetzen (zu breit, kein Schaden) oder Effektivwert statt Spitze für den Spannungsfall (Einbrüche).
- Rechner mit falscher Einheit füttern: oz, µm und mil verwechseln; 1 oz entspricht ca. 35 µm, 1 mil = 0,0254 mm.
- Nicht bedenken, dass die Umgebungstemperatur im Gehäuse deutlich über 25 °C liegen kann. Umgebung plus Erwärmung muss deutlich unter der zulässigen Dauertemperatur des Basismaterials bleiben (bei Standard-FR4 typisch ca. 105–130 °C, beim Fertiger prüfen).

```quiz
F: Wie breit sollte eine Leiterbahn auf einer Außenlage mit 35 µm Kupfer für 2 A Dauerstrom bei 10 °C Erwärmung nach IPC-2221 ungefähr sein?
E: 0,8|0.8|0,7|0.7|0,9|0.9
F: Warum braucht eine Innenlagen-Leiterbahn nach IPC-2221 mehr Breite als eine Außenlage?
E: wärme|waerme|therm|kühl|kuehl|halbe|hälfte|haelfte ; laminat|eingebettet|luft|umgeb|material|isolier|innen
F: Welcher Wert eines Pulsstroms ist für die Erwärmung einer Leiterbahn maßgeblich, und welcher für den Spannungsfall?
E: effektiv|rms ; spitze|peak|spitzenstrom
F: Wie groß ist ungefähr der Widerstand einer 1 mm breiten Bahn auf 35 µm Kupfer je Millimeter Länge?
E: 0,5 m|0.5 m|0,5m|0.5m|0,49|0.49
F: Wofür entscheidest du dich bei einem Leistungspfad mit 8 A auf einer normalen Platine, und warum?
E: fläche|flaeche|polygon|zwei lagen|parallel|70 µm|70µm|2 oz ; spannungsfall|wärme|waerme|breit|platz|kühl|kuehl|verteil|widerstand
F: Welche Engstellen begrenzen oft den Strom, obwohl die Leiterbahn breit genug ist?
E: via|durchkontakt|bohrung ; wärmefalle|waermefalle|thermal|steg|pad|anschluss|stecker|klemm
```
