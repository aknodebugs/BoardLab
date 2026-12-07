---
id: bestueckung-dfa
titel: Bestückungsgerechtes Design (DFA)
stand: 1
---
# Bestückungsgerechtes Design (DFA)

## Was DFA bei Baugruppen bedeutet
DFA (Design for Assembly) bei Leiterplatten heißt, das Layout so zu gestalten, dass Bauteile zuverlässig gedruckt, bestückt, gelötet, geprüft und bei Bedarf nachgearbeitet werden können. Während DFM die nackte Leiterplatte betrifft, geht es bei DFA um den Weg danach: Pastendruck mit Schablone, Bestückungsautomat, Reflow-Ofen, optische Prüfung (AOI) und elektrischer Test.

Wichtige Themen sind Passermarken für die Lageerkennung, die Pastenmaske, Abstände zwischen Bauteilen, einheitliche Ausrichtung, eindeutige Polaritäts- und Pin-1-Markierungen, Prüfpunkte und die Frage, ob eine oder beide Seiten bestückt werden. Jede dieser Entscheidungen beeinflusst Ausbeute und Kosten. Ein Layout, das elektrisch einwandfrei ist, kann trotzdem viele Lötfehler erzeugen, wenn zum Beispiel ein kleiner Widerstand mit ungleichen Pads beim Löten aufsteht.

Die Vorgaben des Bestückers (etwa Mindestabstände, Passermarken, Nutzen-Rand) sind beim Bestücker zu prüfen; die Werte hier sind verbreitete Richtwerte für Standard-SMD-Bestückung.

## Passermarken (Fiducials)
Passermarken (Fiducials) sind kleine, freie Kupferpunkte, an denen Schablonendrucker und Bestückungsautomat per Kamera die genaue Lage der Leiterplatte erkennen. Ohne sie richtet sich der Automat nur an der Kante aus, was für Feinraster zu ungenau ist.

Richtwerte, beim Bestücker prüfen:
- Form: runde Kupferfläche mit etwa 1 mm Durchmesser.
- Lötstoppöffnung: etwa 2–3 mm Durchmesser, damit die Kamera einen klaren Kontrast sieht; im freien Bereich kein Kupfer, keine Bahnen, kein Druck.
- Anzahl: mindestens zwei, besser drei globale Passermarken je Platine oder Nutzen, möglichst weit auseinander und nicht symmetrisch angeordnet, damit eine verdrehte Platte erkannt wird.
- Abstand zum Rand: einige Millimeter, damit Transportschienen sie nicht verdecken.
- Lokale Passermarken: zusätzlich zwei diagonal an Feinraster-Bauteilen wie QFP oder BGA mit 0,5 mm Raster und feiner.

Bei Panelisierung sitzen die globalen Passermarken meist auf den Randstreifen des Nutzens. Gleiche Oberfläche wie die Pads verwenden, damit sie gut reflektieren.

## Pastenmaske und Fenster für Wärmepads
Die Pastenmaske beschreibt die Öffnungen in der Schablone, durch die Lotpaste auf die Pads gedruckt wird. Sie entspricht meist dem Pad (1:1) oder ist leicht verkleinert. Typische Schablonendicken liegen bei etwa 0,1–0,15 mm; für Feinraster eher 0,1–0,12 mm. Damit sich Paste sauber aus kleinen Öffnungen löst, sollte das Flächenverhältnis aus Öffnungsfläche zu Wandfläche über etwa 0,66 liegen; das betrifft vor allem 0201 und kleine QFN-Pads.

Große Wärmepads, etwa unter QFN, DFN oder Leistungsgehäusen, dürfen nicht vollflächig mit Paste bedruckt werden. Zu viel Paste lässt das Bauteil aufschwimmen, die Signalpins heben ab, und es entstehen große Hohlräume (Voids). Üblich ist eine gefensterte Pastenmaske: mehrere kleine Quadrate mit Stegen dazwischen, die zusammen etwa 50–80 % der Padfläche bedecken. Die Stege lassen Gase entweichen. Thermische Vias im Pad sollten nicht unter einer Pastenöffnung liegen, damit dort keine Paste abfließt. Viele Datenblätter geben ein empfohlenes Pastenmuster an; das hat Vorrang.

## Tombstoning und wie man es vermeidet
Tombstoning (Grabsteineffekt) ist ein Lötfehler, bei dem sich ein kleines Zweipol-Bauteil wie ein Widerstand oder Kondensator beim Reflow auf ein Ende stellt und nur noch an einem Pad hängt. Ursache ist, dass das Lot an einem Pad früher schmilzt und benetzt als am anderen; die Oberflächenspannung zieht das Bauteil dann zur Seite, die schon flüssig ist. Besonders betroffen sind kleine Bauformen wie 0402 und 0201.

Maßnahmen im Layout:
- Symmetrische Pads: beide Pads gleich groß, gleiche Pastenmenge.
- Gleiche Wärmeabfuhr: Ein Pad an einer großen Kupferfläche erwärmt sich langsamer. Deshalb Pads an Flächen über Wärmefallen (Thermal Relief) mit zwei bis vier schmalen Stegen anschließen oder mit einer kurzen, schmalen Bahn.
- Unterschiedlich breite Zuleitungen an beiden Pads vermeiden.
- Bauteile quer zur Laufrichtung im Ofen ausrichten hilft bei manchen Öfen, ist aber zweitrangig.
- Footprints nach IPC-7351 oder Herstellerempfehlung verwenden, nicht übergroße Pads.

Auch ein unsymmetrischer Pastendruck oder verschobene Bestückung kann Tombstoning auslösen, liegt aber nicht im Layout.

## Bauteilabstand und Ausrichtung
Bauteilabstand und einheitliche Ausrichtung bestimmen, ob ein Bestückungsautomat sauber setzen, die AOI prüfen und ein Mensch nacharbeiten kann. Zu dicht gesetzte Bauteile führen zu Lotbrücken, verdeckten Lötstellen und unmöglicher Reparatur.

Richtwerte für Standard-SMD, beim Bestücker prüfen:
- Zwischen kleinen Passiven (0402, 0603): etwa 0,3–0,5 mm Abstand zwischen den Gehäusen, für AOI und Nacharbeit besser 0,5 mm.
- Um hohe Bauteile wie Elkos oder Steckverbinder: mehr Abstand, grob in der Größenordnung der Bauteilhöhe, damit Lötstellen daneben sichtbar und erreichbar bleiben.
- Um BGAs: einige Millimeter frei für Nacharbeit mit Heißluft.
- Zum Platinenrand: etwa 3–5 mm, wenn die Platte ohne Nutzen-Rand über Transportschienen läuft.
- Keramikkondensatoren (MLCC) nicht dicht an Bruchkanten, Schraublöchern oder Steckverbindern, die Biegung einleiten; dort entstehen Biegerisse.

Ausrichtung: Gleiche Bauteile möglichst in gleicher Richtung platzieren, nur in 0° oder 90°. Gleich ausgerichtete Polarität (zum Beispiel alle Dioden mit Kathode nach links) senkt die Gefahr von Bestückfehlern und macht die Sichtprüfung einfacher. Krumme Winkel wie 30° vermeiden; manche Automaten und AOI-Programme kommen damit schlecht zurecht.

## Polaritäts- und Pin-1-Markierung
Polaritäts- und Pin-1-Markierungen im Bestückungsdruck zeigen, wie ein gepoltes Bauteil oder ein IC eingesetzt werden muss. Sie sind die wichtigste Hilfe gegen verdreht bestückte Bauteile bei Handbestückung, Sichtprüfung und Reparatur.

Gute Praxis:
- Pin 1 von ICs mit einem Punkt oder Dreieck außerhalb des Gehäuseumrisses markieren, damit die Markierung nach dem Bestücken sichtbar bleibt.
- Dioden und LEDs: Kathode mit Strich oder verdickter Umrisslinie kennzeichnen, zusätzlich eventuell "K" oder ein Diodensymbol.
- Elkos und Tantalkondensatoren: Pluspol mit "+" kennzeichnen; bei Tantal ist der markierte Strich am Bauteil der Pluspol, bei Aluminium-Elkos markiert der Streifen meist den Minuspol. Daher im Druck eindeutig "+" verwenden.
- Steckverbinder: Pin 1 kennzeichnen, bei Bedarf Signalnamen dazuschreiben.
- Die Markierung muss zur Pin-1-Lage im Footprint und zur Bestückungsdatei (Pick-and-Place) passen. Gerade bei fremden Footprints die Lage von Pin 1 und die Drehung mit dem Datenblatt abgleichen.

Zusätzlich hilft ein quadratisches Pad für Pin 1 bei bedrahteten Bauteilen.

## Prüfpunkte
Prüfpunkte sind frei zugängliche Kupferflächen, an denen eine Baugruppe nach der Bestückung elektrisch getestet wird, etwa mit einem Nadeladapter, einem Flying-Probe-Tester oder von Hand mit Messspitzen. Ohne Prüfpunkte lassen sich Fehler wie fehlende Bauteile, falsche Werte oder Kurzschlüsse nur schwer finden.

Richtwerte, beim Prüfdienstleister prüfen:
- Pad-Durchmesser: etwa 1 mm, mindestens etwa 0,8 mm; größer ist einfacher zu treffen.
- Abstand zwischen Prüfpunkten: möglichst 2,54 mm, mindestens etwa 1,27 mm für Nadeladapter.
- Abstand zu Bauteilen: so groß, dass die Nadel kein Bauteil trifft, grob 1 mm und mehr.
- Lage: möglichst alle auf einer Seite, damit der Adapter nur von einer Seite kontaktiert.

Welche Netze Prüfpunkte brauchen: alle Versorgungsspannungen, Masse, Reset, Takt, Programmier- und Debug-Schnittstellen sowie wichtige Signale. Offene Vias können als Prüfpunkt dienen, sind aber kleiner und schlechter zu treffen. Ein Programmieranschluss (zum Beispiel SWD oder JTAG) als Steckverbinder oder Pad-Reihe vereinfacht die Inbetriebnahme sehr.

## Entscheidung: Einseitige oder beidseitige Bestückung?
Wenn es der Platz zulässt, ist einseitige SMD-Bestückung die beste Wahl. Begründung: Es gibt nur einen Pastendruck, einen Bestückungsdurchgang und einen Reflow-Durchgang. Das senkt Kosten, Rüstzeit und Fehlerrisiko, und viele Bestückungsdienste sind für eine Seite deutlich günstiger.

Beidseitige Bestückung ist sinnvoll, wenn:
- die Platinenfläche nicht reicht, etwa bei sehr kleinen Geräten,
- Entkoppelkondensatoren direkt unter einem BGA oder IC auf der Rückseite sitzen sollen,
- Bauteile mechanisch auf der Rückseite liegen müssen (Sensoren, Taster, Steckverbinder).

Regeln für beidseitige Bestückung: Schwere und große Bauteile (große ICs, Spulen, Elkos, Steckverbinder) auf die Oberseite. Auf die Unterseite nur kleine, leichte Teile, die beim zweiten Reflow kopfüber von der Oberflächenspannung gehalten werden. Bedrahtete Bauteile möglichst auf einer Seite sammeln.

Risiken: höhere Kosten, Bauteile der ersten Seite durchlaufen zwei Reflows, schwere Teile können abfallen, und Prüfpunkte sind schwerer zugänglich.

## Typische Fehler
Typische Fehler beim bestückungsgerechten Design von Baugruppen:
- Keine oder nur symmetrisch angeordnete Passermarken, sodass der Automat eine verdrehte Platte nicht erkennt.
- Vollflächige Paste auf großen Wärmepads; das Bauteil schwimmt auf, Pins heben ab, große Hohlräume entstehen.
- Pad eines 0402-Bauteils direkt in eine große Kupferfläche ohne Wärmefalle, Ergebnis ist Tombstoning.
- Pin-1-Markierung unter dem Gehäuse, nach dem Bestücken unsichtbar.
- Elko-Polarität nur als Streifen angedeutet, der mit der Bauteilmarkierung verwechselt wird.
- Bauteile zu dicht an hohen Steckverbindern; Lötstellen sind weder prüfbar noch reparierbar.
- Footprint-Drehung passt nicht zur Pick-and-Place-Datei, Bauteile werden verdreht bestückt.
- Keine Prüfpunkte für Versorgungen und Programmierschnittstelle.
- Schwere Bauteile auf der Unterseite bei beidseitiger Bestückung.
- Offene Vias im Lötpad ohne Füllung, die Lot wegsaugen.

```quiz
F: Wie viele globale Passermarken setzt du je Platine, und wie ordnest du sie an?
E: drei|3 ; unsymmetr|nicht symmetr|asymmetr|ecke|auseinander|verdreh
F: Wie gestaltest du die Pastenmaske für das große Wärmepad eines QFN, und warum?
E: fenster|gitter|quadrat|segment|mehrere|teilfl|50|80 ; aufschwimm|schwimm|void|hohlr|abheb|zu viel|gas
F: Was ist Tombstoning und was hilft im Layout dagegen?
E: aufstell|aufrecht|stellt|steht|grabstein|tombston|hochkant ; symmetr|wärmefalle|waermefalle|thermal|relief|gleich
F: Wo bringst du die Pin-1-Markierung eines ICs im Bestückungsdruck an?
E: außerhalb|ausserhalb|neben|sichtbar
F: Was nimmst du: einseitige oder beidseitige Bestückung, und warum?
E: einseitig|eine seite|einer seite ; kosten|günstig|gunstig|billig|reflow|durchgang|fehler|rüst
F: Welche Bauteile dürfen bei beidseitiger Bestückung auf die Unterseite?
E: klein|leicht
F: Welchen Durchmesser und Abstand sollten Prüfpunkte für einen Nadeladapter etwa haben?
E: 1 mm|1mm|1,0|1.0|0,8|0.8 ; 2,54|2.54|1,27|1.27|100 mil|50 mil
```
