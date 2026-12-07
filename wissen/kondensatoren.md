---
id: kondensatoren
titel: Kondensatoren: MLCC-Dielektrika, DC-Bias, Elko, Polymer, Tantal, ESR/ESL
stand: 1
---
# Kondensatoren: MLCC-Dielektrika, DC-Bias, Elko, Polymer, Tantal, ESR/ESL

## MLCC-Dielektrika: C0G, X7R, X5R, Y5V
Keramische Vielschichtkondensatoren (MLCC) werden nach ihrem Dielektrikum unterschieden, und das bestimmt ihr Verhalten stärker als die Bauform.
- C0G (auch NP0), Klasse 1: Kapazität praktisch unabhängig von Temperatur (0 ± 30 ppm/K), Spannung und Alterung. Sehr verlustarm. Nur kleine Werte, typisch von pF bis einige 10 nF, in größeren Bauformen bis etwa 0,1 µF, vereinzelt bis etwa 1 µF.
- X7R, Klasse 2: Kapazitätsänderung höchstens ±15 % von −55 °C bis +125 °C, aber zusätzlich spannungs- und alterungsabhängig. Standard für Abblockung.
- X5R, Klasse 2: ±15 % von −55 °C bis +85 °C. Höhere Kapazität pro Bauform als X7R, dafür kleinerer Temperaturbereich und meist stärkerer DC-Bias-Verlust.
- Y5V und Z5U: Kapazität kann über die Temperatur um bis zu −82 % (Y5V) bzw. −56 % (Z5U) fallen, dazu sehr starker DC-Bias-Verlust. Für ernsthafte Entwicklungen meiden.

Der Code der Klasse-2-Typen lässt sich lesen: Erster Buchstabe und Ziffer geben den Temperaturbereich an (X7 = −55 bis +125 °C, X5 = −55 bis +85 °C), der letzte Buchstabe die erlaubte Änderung (R = ±15 %, V = +22/−82 %). Die Angabe sagt nichts über den Spannungseinfluss.

## DC-Bias-Verlust bei Keramikkondensatoren
Der DC-Bias-Effekt bezeichnet den Kapazitätsverlust von Klasse-2-MLCCs (X7R, X5R, Y5V), wenn eine Gleichspannung anliegt. Das ferroelektrische Dielektrikum wird durch das Feld teilweise „eingefroren“ und trägt weniger zur Kapazität bei. C0G ist davon praktisch nicht betroffen.

Größenordnung (stark abhängig von Hersteller, Bauform und Nennspannung, Herstellertools prüfen): Ein 10-µF-X5R in 0603 mit 6,3 V Nennspannung kann bei 5 V nur noch 2 bis 4 µF haben, also 60 bis 80 % Verlust. Derselbe Wert in 1206 mit 25 V Nennspannung behält bei 5 V oft etwa 60 bis 85 % seiner Kapazität.

Faustregeln:
- Je kleiner die Bauform und je höher die Kapazität pro Volumen, desto stärker der Verlust.
- Eine höhere Nennspannung bei gleicher Bauform hilft nur, wenn die Dielektrikumschichten tatsächlich dicker sind; Datenblattkurve prüfen.
- Größere Bauform wählen oder mehrere Kondensatoren parallel schalten.
- Für Regler-Ausgangskondensatoren immer die effektive Kapazität bei Betriebsspannung mit der Mindestanforderung des Regler-Datenblatts vergleichen.

Zusätzlich altern Klasse-2-Keramiken: Sie verlieren je Zeitdekade einige Prozent Kapazität, was durch Erhitzen über die Curie-Temperatur (z. B. beim Löten) zurückgesetzt wird.

## Aluminium-Elektrolytkondensatoren
Aluminium-Elektrolytkondensatoren (Elkos) bieten viel Kapazität pro Preis, bis in den Millifarad-Bereich, und hohe Spannungen bis einige hundert Volt. Sie sind gepolt; falsch herum angeschlossen erwärmen sie sich, gasen aus und können aufplatzen.

Wichtige Eigenschaften:
- ESR deutlich höher als bei Keramik oder Polymer, typisch einige 10 mΩ bis einige Ω, stark steigend bei Kälte.
- Begrenzter Rippelstrom: Der Wechselstrom erwärmt den Kondensator über den ESR. Der zulässige Rippelstrom steht im Datenblatt, meist bei 100 kHz oder 120 Hz.
- Begrenzte Lebensdauer durch Austrocknen des flüssigen Elektrolyts. Angabe etwa 2000 h bei 105 °C. Als Faustregel verdoppelt sich die Lebensdauer je 10 K niedrigerer Kerntemperatur; bei 65 °C wären das rechnerisch etwa 32 000 h. Herstellerformeln verwenden.

Derating: Betriebsspannung höchstens etwa 80 % der Nennspannung, Kerntemperatur so niedrig wie möglich, Abstand zu warmen Bauteilen. Für lange Lebensdauer 105-°C-Typen mit hoher Stundenangabe wählen.

Elkos eignen sich als Bulk- oder Pufferkondensatoren an Eingängen und Ausgängen von Netzteilen. Für hochfrequente Abblockung nahe an ICs sind sie wegen ESR und ESL ungeeignet; dort ergänzt man Keramik.

## Polymer-Kondensatoren
Polymer-Kondensatoren verwenden statt eines flüssigen Elektrolyts oder Mangandioxid einen leitfähigen Kunststoff als Kathode. Es gibt Aluminium-Polymer (SMD-Becher oder flache Bauform) und Tantal-Polymer.

Vorteile:
- Sehr niedriger ESR, oft im Bereich von 5 bis 50 mΩ, und hoher zulässiger Rippelstrom.
- Kapazität praktisch ohne DC-Bias-Verlust und über die Temperatur deutlich stabiler als bei Elkos.
- Kein Austrocknen wie bei flüssigem Elektrolyt; Lebensdauer bei niedrigen Temperaturen sehr hoch (Herstellerfaustregel bei Alu-Polymer: etwa Faktor 10 je 20 K weniger).
- Gutmütigere Ausfallart als Tantal mit MnO2, kaum Brandneigung.

Nachteile: Höherer Leckstrom als bei Keramik, begrenzte Spannung (meist bis etwa 25 bis 35 V, einzelne Alu-Polymer-Typen bis etwa 100 V und mehr), höherer Preis als Standard-Elkos. Gepolt.

Derating: Typisch 80 bis 90 % der Nennspannung als Höchstwert für den Betrieb; manche Hersteller empfehlen bei Tantal-Polymer unter 10 V etwa 10 % und darüber etwa 20 % Abstand. Herstellerangaben prüfen.

Einsatz: Ausgangskondensatoren von Schaltreglern, Bulk-Kondensatoren für Prozessoren und FPGAs, Stellen mit hohem Rippelstrom. Achtung: Der sehr niedrige ESR kann die Regelschleife älterer Linearregler instabil machen, die einen gewissen ESR erwarten.

## Tantalkondensatoren: Ausfallart und Derating
Tantalkondensatoren mit Mangandioxid-Kathode (MnO2) bieten hohe Kapazität in kleiner Bauform und stabile Werte ohne DC-Bias-Verlust. Ihr großer Nachteil ist die Ausfallart.

Ausfallart: Tantal mit MnO2 fällt typischerweise als Kurzschluss aus. Wird der Kurzschluss von einer niederohmigen Quelle gespeist, kann sich der Kondensator stark erhitzen, entzünden und abbrennen. Auslöser sind Überspannung, Verpolung, Spannungsspitzen und hohe Einschaltströme beim schnellen Aufladen.

Derating:
- Betriebsspannung höchstens etwa 50 % der Nennspannung, an niederohmigen Versorgungen mit hohen Einschaltströmen eher noch weniger.
- Einschaltstrom begrenzen, etwa durch Softstart oder einen kleinen Serienwiderstand, wo es die Schaltung erlaubt.
- Nie verpolen, auch nicht kurzzeitig.

Tantal-Polymer verhält sich deutlich gutmütiger: geringeres Brandrisiko, kleinerer ESR, Derating meist 10 bis 20 % statt 50 %.

Einsatzgebiete von MnO2-Tantal sind heute vor allem Altdesigns und Anwendungen, in denen stabile Kapazität über Temperatur ohne DC-Bias gefragt ist. In neuen Designs ersetzen große MLCCs oder Polymer-Kondensatoren sie meist.

## ESR, ESL und Eigenresonanz
Jeder reale Kondensator hat neben der Kapazität einen Ersatzserienwiderstand (ESR) und eine Ersatzserieninduktivität (ESL). Zusammen bilden sie einen Reihenschwingkreis mit der Eigenresonanzfrequenz f = 1 / (2π · √(L · C)). Unterhalb dieser Frequenz verhält sich das Bauteil kapazitiv, oberhalb induktiv; die Impedanz steigt dann wieder an. Genau bei der Resonanz ist die Impedanz minimal und gleich dem ESR.

Richtwerte für ESL von MLCCs (stark abhängig von Bauform und Einbau): etwa 0,3 bis 0,6 nH bei 0402 und 0,5 bis 1 nH bei 0603 und 0805. Beispiel: 100 nF mit 1 nH resonieren bei etwa 16 MHz, 10 nF mit 0,5 nH bei etwa 71 MHz.

Wichtiger als die Bauteil-ESL ist oft die Einbauinduktivität: Leiterbahnen zu den Pads und Vias zur Massefläche fügen leicht 1 bis 2 nH hinzu. Deshalb kurze, breite Anbindung, Vias direkt am Pad, Massefläche in der Nachbarlage.

Der ESR bestimmt die Verluste bei Rippelstrom (P = I² · ESR) und die Dämpfung von Resonanzen. Keramik hat einen sehr kleinen ESR, was in Kombination mit Leitungsinduktivitäten zu ausgeprägten Resonanzen führen kann. Ein Elko oder Polymer im selben Netz dämpft solche Spitzen.

## Spannungsfestigkeit und Spannungsreserve von Kondensatoren
Die Spannungsfestigkeit eines Kondensators ist die Nennspannung, die er dauerhaft verträgt. Je nach Technologie sind unterschiedliche Reserven nötig, und Spannungsspitzen zählen immer mit.

Richtwerte für die Wahl der Nennspannung:
- Keramik (MLCC, Klasse 2): Nennspannung mindestens das Doppelte der Betriebsspannung, vor allem wegen des DC-Bias-Verlusts. Elektrisch sind MLCCs oft robuster, aber die Kapazität bricht ein.
- Keramik C0G: 1,5-fache Reserve genügt meist.
- Aluminium-Elko: Betrieb bei höchstens 80 % der Nennspannung.
- Polymer: Betrieb bei höchstens 80 bis 90 % der Nennspannung, Herstellerangabe beachten.
- Tantal mit MnO2: Betrieb bei höchstens 50 % der Nennspannung.

Spannungsspitzen entstehen beim Einstecken von Netzteilen mit langen Kabeln: Die Kabelinduktivität und ein Keramikkondensator mit kleinem ESR bilden einen Schwingkreis, die Spannung kann kurzzeitig bis fast zum Doppelten der Versorgungsspannung überschwingen. An Eingängen mit Steckverbindern deshalb Reserve einplanen, einen Elko zur Dämpfung oder eine TVS-Diode vorsehen.

Direkt am Netz (zwischen den Leitern oder gegen Schutzleiter bzw. berührbare Teile) sind sicherheitszugelassene Kondensatoren der Klassen X bzw. Y nötig. Gewöhnliche MLCCs ohne diese Zulassung sind dort nicht erlaubt; es gibt aber eigens zugelassene X/Y-MLCCs und -Folienkondensatoren.

## Entscheidung: Welcher Kondensatortyp für welche Aufgabe?
Die Wahl des Kondensatortyps richtet sich nach Funktion, Spannung und Frequenz.

Empfehlung:
- Abblockung an IC-Versorgungspins: X7R- oder X5R-MLCC, typisch 100 nF in 0402 oder 0603, direkt am Pin mit kurzer Anbindung zur Masse. Dazu 1 bis 10 µF pro Versorgungsgruppe.
- Timing, Filter, Oszillator-Lastkapazität, Präzisions-Abtast-Halte-Glieder: C0G, weil Wert und Verluste stabil sind.
- Ausgang von Schaltreglern: MLCC X7R/X5R mit ausreichender effektiver Kapazität bei Betriebsspannung, bei hohem Rippelstrom oder Platzmangel ergänzt durch Polymer.
- Bulk an Eingängen, Puffer für Lastsprünge mit großer Kapazität: Aluminium-Elko oder Polymer; ein Elko dämpft zusätzlich Eingangsresonanzen.
- Hohe Spannung über etwa 100 V mit viel Kapazität: Elko oder Folienkondensator.

Begründung: Keramik ist klein, günstig und hat kleinen ESR und ESL, verliert aber bei Klasse 2 Kapazität. C0G ist präzise, aber nur für kleine Werte. Elkos sind billig für große Werte, aber träge und alterungsanfällig.

Risiken: Y5V meiden; Tantal mit MnO2 nur mit 50 % Derating; Regler-Datenblatt zu ESR-Anforderungen lesen.

## Entscheidung: Tantal, Polymer oder große Keramik?
Die Frage stellt sich, wenn 10 bis 100 µF auf kleiner Fläche gebraucht werden.

Empfehlung: Bevorzuge große MLCCs (X7R oder X5R in 0805 bis 1210) mit ausreichender Nennspannung, ergänzt durch einen Polymer-Kondensator, wenn hohe Kapazität bei hoher Spannung oder hoher Rippelstrom nötig ist. Tantal mit MnO2 nur dort, wo stabile Kapazität ohne DC-Bias zwingend ist und 50 % Spannungsderating eingehalten werden kann.

Begründung:
- MLCC: kein Brandrisiko, sehr kleiner ESR, günstig. Nachteil ist der DC-Bias-Verlust; deshalb mit effektiver Kapazität rechnen.
- Polymer: stabile Kapazität, kleiner ESR, gutmütiger Ausfall. Nachteil sind Preis und höherer Leckstrom.
- MnO2-Tantal: kompakt, stabil, aber Kurzschluss-Ausfall mit Brandgefahr und strenges Derating.

Risiken bei MLCC: Biegerisse bei Platinenverformung, besonders bei großen Bauformen nahe Platinenkanten oder Schraubpunkten. Abhilfe: Längsachse parallel zur Biege- oder Ritzkante ausrichten (quer dazu ist die Belastung am größten), Abstand zu Kanten, Nutzentrennstellen und Bohrungen, Typen mit flexiblen Anschlüssen (Soft Termination). Zusätzlich können Klasse-2-MLCCs bei Wechselspannung im Hörbereich hörbar „singen“.

## Typische Fehler mit Kondensatoren
Typische Fehler mit Kondensatoren führen oft erst im Betrieb zu Problemen:
- Nennkapazität eines X5R-MLCC eingeplant, obwohl bei Betriebsspannung durch DC-Bias nur ein Bruchteil übrig bleibt. Der Regler schwingt oder der Rippel ist zu groß.
- Y5V-Kondensatoren verwendet und sich über starke Temperaturabhängigkeit gewundert.
- Klasse-2-MLCC als Timing- oder Filterkondensator genutzt statt C0G.
- Tantal mit MnO2 ohne 50 % Derating an einer niederohmigen Versorgung, mit Kurzschluss und Abbrand beim Einschalten.
- Elko neben einem heißen Regler oder Kühlkörper platziert; die Lebensdauer sinkt pro 10 K Mehrtemperatur etwa auf die Hälfte.
- Abblockkondensator weit vom IC entfernt oder über lange, dünne Leiterbahnen angebunden; die Einbauinduktivität macht ihn bei hohen Frequenzen wirkungslos.
- Eingangsüberschwingen beim Einstecken eines Netzteils vergessen; Keramik plus Kabelinduktivität erzeugt Spitzen bis fast zum Doppelten der Spannung.
- Polarität von Elko oder Tantal im Footprint vertauscht oder Bestückungsdruck missverständlich markiert.
- Große MLCCs nahe Platinenkante oder Schraube platziert; Biegerisse führen zu Kurzschlüssen.

```quiz
F: Welches MLCC-Dielektrikum nimmst du für einen Oszillator- oder Timing-Kondensator, und warum?
E: c0g|np0|cog|klasse 1|klasse-1 ; stabil|temperatur|unabhängig|kein dc-bias|klasse 1|klasse-1|drift|genau|präzi
F: Warum hat ein 10-µF-X5R-MLCC in 0603 bei 5 V deutlich weniger Kapazität als angegeben?
E: dc-bias|dc bias|gleichspannung|bias|vorspannung|spannungsabh
F: Wie fällt ein Tantalkondensator mit MnO2 typischerweise aus, und welches Spannungsderating gilt?
E: kurzschl ; 50 %|50%|hälfte|doppel|2-fach|zweifach
F: Wie verändert sich die Lebensdauer eines Aluminium-Elkos mit der Temperatur?
E: verdoppel|doppelt|halbiert|hälfte|faktor 2|faktor zwei ; 10 k|10k|10 °c|10°c|10 grad|zehn
F: Was bestimmt die Eigenresonanzfrequenz eines Kondensators, und wie verhält er sich darüber?
E: esl|induktiv ; kapazit|wurzel|√|lc|l·c|l · c|l*c
F: Was nimmst du für einen Ausgangskondensator mit hohem Rippelstrom an einem Schaltregler, wenn MLCCs allein nicht reichen?
E: polymer
F: Wie viel Nennspannungsreserve planst du bei Klasse-2-MLCCs ein?
E: doppel|2-fach|2fach|zweifach|2x|2×|50 %|50%|hälfte
```
