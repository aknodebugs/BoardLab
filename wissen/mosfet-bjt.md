---
id: mosfet-bjt
titel: MOSFET und Bipolartransistor als Schalter
stand: 1
---
# MOSFET und Bipolartransistor als Schalter

## MOSFET-Auswahl: die wichtigsten Kennwerte
Bei der Auswahl eines MOSFET als Schalter zählen vier Kennwerte:

- **V_DS (Drain-Source-Sperrspannung):** mindestens 1,5- bis 2-fach über der höchsten Betriebsspannung. Bei induktiven Lasten und Leitungsinduktivität entstehen Spannungsspitzen; bei 12 V Versorgung sind 30 V oder 40 V üblich, bei 24 V eher 60 V.
- **R_DS(on) bei der tatsächlichen V_GS:** der Durchlasswiderstand steht im Datenblatt für bestimmte Gatespannungen, z. B. 10 V und 4,5 V. Maßgeblich ist der Wert bei der Gatespannung, die deine Ansteuerung wirklich liefert. Außerdem steigt R_DS(on) mit der Temperatur, bei 100–125 °C Sperrschichttemperatur auf etwa das 1,4- bis 1,8-Fache des Werts bei 25 °C (Kurve im Datenblatt).
- **Q_g (Gate-Ladung):** bestimmt, wie viel Strom und Zeit zum Umschalten nötig sind. Bei PWM über einigen kHz wichtig, bei reinem Ein/Aus unkritisch.
- **V_GS(th) (Schwellspannung):** ab hier beginnt der MOSFET minimal zu leiten (oft bei 250 µA spezifiziert). Sie sagt nicht, dass er bei dieser Spannung voll durchschaltet.

Verlustleistung im eingeschalteten Zustand: P = I² · R_DS(on). Beispiel: 3 A bei 30 mΩ ergibt 0,27 W, bei warmem Chip eher 0,4 W. Das muss das Gehäuse samt Kupferfläche abführen können.

## Logic-Level-MOSFET und die Falle mit V_GS(th)
Ein Logic-Level-MOSFET ist ein MOSFET, dessen R_DS(on) bereits bei niedriger Gatespannung spezifiziert ist, typisch bei 4,5 V oder 2,5 V. Nur dann ist er für die direkte Ansteuerung aus einem Mikrocontroller geeignet.

Die häufigste Falle: Der Entwickler sieht im Datenblatt V_GS(th) = 1–2 V und hält den MOSFET für 3,3-V-tauglich. Die Schwellspannung bedeutet aber nur, dass ein winziger Strom fließt. Voll durchgeschaltet ist er erst bei deutlich höherer Spannung. Ein Standard-MOSFET mit R_DS(on) nur bei 10 V angegeben, an 3,3 V betrieben, leitet halb, wird heiß und kann ausfallen.

Faustregeln:
- Bei 3,3-V-Ansteuerung einen MOSFET wählen, dessen R_DS(on) bei 2,5 V oder höchstens bei 3,3 V garantiert ist (nicht nur typisch).
- Bei 5-V-Ansteuerung reicht eine Spezifikation bei 4,5 V.
- Reicht die Logikspannung nicht, einen Gatetreiber oder eine Transistorstufe einsetzen, die das Gate auf 10–12 V bringt.
- Verbreitete Kleinsignal-Beispiele für Logikpegel sind AO3400 (N-Kanal) und AO3401 (P-Kanal); die Werte immer im aktuellen Datenblatt prüfen.

## Bipolartransistor als Schalter
Ein Bipolartransistor (BJT) eignet sich als Schalter für kleine Lasten bis etwa einige hundert mA, z. B. LEDs, Relais oder als Pegelwandler. Er wird über den Basisstrom gesteuert, nicht über eine Spannung.

Dimensionierung als Schalter:
- Der Transistor soll in Sättigung gehen. Dafür den Basisstrom so wählen, dass I_B etwa I_C / 10 bis I_C / 20 beträgt (erzwungene Stromverstärkung 10–20), unabhängig von der deutlich höheren Kleinsignalverstärkung h_FE.
- Basiswiderstand: R_B = (U_Steuer − 0,7 V) / I_B. Beispiel: 100 mA Relais, I_B = 5 mA, 3,3-V-Ausgang: R_B = 2,6 V / 5 mA ≈ 520 Ω, also 470 Ω.
- Sättigungsspannung U_CE(sat) liegt meist bei 0,1–0,3 V, bei hohen Strömen auch höher. Verlust P ≈ U_CE(sat) · I_C.
- Ein Widerstand von Basis nach Emitter (z. B. 10 kΩ) hält den Transistor sicher aus, wenn der Steuerpin hochohmig ist.

Verbreitete Beispiele sind BC847/BC857 (SMD) oder 2N3904/2N3906. Nachteil gegenüber MOSFETs: dauernder Steuerstrom und höhere Verluste bei großen Strömen.

## Entscheidung: MOSFET oder Bipolartransistor?
Ob du einen MOSFET oder einen BJT als Schalter nimmst, hängt vom Laststrom und der Ansteuerung ab.

Empfehlung:
- **Ab etwa 300–500 mA Laststrom: MOSFET.** Begründung: Verlust I² · R_DS(on) ist bei Milliohm-Werten viel kleiner als U_CE(sat) · I, und es fließt kein Dauersteuerstrom.
- **PWM mit hohen Frequenzen: MOSFET** mit passender Gate-Ansteuerung.
- **Kleine Lasten bis ca. 100–200 mA, einfache Pegelwandlung, robuste Billiglösung: BJT** ist völlig in Ordnung. Er ist am Steuereingang robuster gegen ESD als ein MOSFET-Gate und braucht nur etwa 0,7 V Basis-Emitter-Spannung, funktioniert also auch an 1,8-V-Logik, solange der Basisstrom reicht.
- **Batteriebetrieb mit Dauerlast:** MOSFET, weil er im eingeschalteten Zustand keinen Steuerstrom braucht.

Risiken: Ein MOSFET ohne Logic-Level-Spezifikation an 3,3 V schaltet nur halb durch. Ein BJT mit zu kleinem Basisstrom geht nicht in Sättigung und wird heiß. Beide brauchen bei induktiven Lasten (Relais, Motor) eine Freilaufdiode parallel zur Last.

## Low-Side oder High-Side schalten
Ein Low-Side-Schalter liegt zwischen Last und Masse, ein High-Side-Schalter zwischen Versorgung und Last.

**Low-Side mit N-Kanal-MOSFET:** Source an Masse, Gate direkt vom Mikrocontroller ansteuerbar. Einfach, günstig, N-Kanal-MOSFETs haben bei gleicher Größe den kleineren R_DS(on). Nachteil: Die Last hängt immer an der Versorgung, ihr Minuspol ist nicht Masse. Das ist problematisch, wenn die Last eine eigene Masseverbindung hat (z. B. Sensor mit Datenleitung) oder bei Kfz-Kabelbäumen.

**High-Side mit P-Kanal-MOSFET:** Source an der Versorgung, zum Einschalten muss das Gate unter die Versorgung gezogen werden. Bei Versorgung über der Logikspannung braucht es eine Hilfsstufe: ein kleiner N-MOSFET oder NPN-Transistor zieht das Gate über einen Widerstand nach Masse, ein Pull-up-Widerstand (z. B. 10 kΩ) von Gate zu Source hält ihn aus. Liegt die Versorgung über der zulässigen V_GS (oft ±20 V, bei Kleinsignaltypen wie AO3401 nur ±12 V), einen Spannungsteiler oder eine Zener zur Begrenzung von V_GS einsetzen.

**High-Side mit N-Kanal-MOSFET:** braucht eine Gatespannung über der Versorgung (Bootstrap oder Ladungspumpe, z. B. in High-Side-Treiber-ICs). Lohnt sich bei hohen Strömen.

## Entscheidung: Low-Side oder High-Side?
Für die Frage, ob eine Last Low-Side oder High-Side geschaltet wird, gilt:

- **Low-Side mit N-MOSFET ist Standard**, wenn die Last nur zwei Anschlüsse hat und keine weitere Verbindung zur Schaltungsmasse besitzt: LEDs, Lüfter, Relaisspulen, Heizwiderstände, Magnetventile. Begründung: einfachste Ansteuerung direkt vom Logikpin, geringster R_DS(on) pro Preis.
- **High-Side ist nötig**, wenn die Last eine eigene Masseverbindung hat (Module mit Datenleitungen, Sensoren), wenn eine Last im Fehlerfall gegen Masse kurzschließen kann und dabei abgeschaltet sein soll, oder wenn Vorschriften im Fahrzeug das verlangen. Bis einige Ampere ist ein P-MOSFET mit Hilfstransistor die einfachste Lösung, darüber ein N-MOSFET mit High-Side-Treiber.

Risiken: Schaltet man ein Modul mit Datenleitung Low-Side ab, fließt der Strom über die Datenleitung und die Schutzdioden der ICs zurück (Phantomspeisung). Beim P-MOSFET High-Side ohne V_GS-Begrenzung wird das Gate bei hohen Spannungen zerstört.

## Gatewiderstand und Pull-down am Gate
Der Gatewiderstand ist ein Widerstand in Serie zum Gate, typisch 10–100 Ω, bei direkter Ansteuerung vom Mikrocontroller auch bis einige hundert Ohm. Er hat zwei Aufgaben: Er begrenzt den Umladestrom der Gatekapazität, der sonst als Spitze aus dem Treiber kommt, und er dämpft Schwingungen, die aus Gatekapazität und Leiterbahninduktivität entstehen. Größerer Widerstand bedeutet langsameres Schalten, weniger Störaussendung, aber mehr Schaltverluste. Beispiel: Q_g = 10 nC über 100 Ω bei 5 V Treiberspannung braucht grob 200 ns zum Umschalten (t ≈ Q_g · R / U). Real dauert es eher länger, weil am Miller-Plateau nur die Differenz aus Treiber- und Plateauspannung am Widerstand anliegt.

Der Pull-down-Widerstand liegt von Gate nach Source, typisch 10–100 kΩ. Er sorgt dafür, dass der MOSFET sicher sperrt, solange der Steuerpin hochohmig ist, also beim Einschalten, im Reset oder beim Flashen des Mikrocontrollers. Ohne ihn kann das Gate über Leckströme oder kapazitive Kopplung von Drain aufgeladen werden und die Last unkontrolliert einschalten.

Platzierung: Gatewiderstand direkt am Gate-Pin, Pull-down direkt zwischen Gate und Source des MOSFET, nicht am Mikrocontroller.

## Safe Operating Area (SOA) und Linearbetrieb
Die Safe Operating Area (SOA) ist das Diagramm im Datenblatt, das zeigt, welche Kombination aus Spannung U_DS und Strom I_D der MOSFET für eine bestimmte Pulsdauer aushält. Beim reinen Schalten wird der MOSFET schnell durch den Bereich hoher Spannung und hohen Stroms bewegt, dann ist die SOA selten kritisch.

Kritisch wird sie, wenn der MOSFET länger im Linearbereich arbeitet:
- Einschaltstrombegrenzung (Inrush) mit langsam ansteigender Gatespannung beim Laden großer Kondensatoren.
- Lineare Stromquellen, elektronische Lasten.
- Sehr langsames Schalten durch zu großen Gatewiderstand oder schwache Ansteuerung.
- Kurzschluss, bis eine Schutzabschaltung greift.

Vorgehen: Spannung und Strom im ungünstigsten Moment und die Dauer bestimmen, dann im SOA-Diagramm prüfen, ob der Punkt unter der Kurve für diese Pulsdauer liegt. Die Kurven gelten meist bei 25 °C Gehäusetemperatur und müssen bei höheren Temperaturen abgewertet werden. Moderne Trench-MOSFETs mit sehr kleinem R_DS(on) haben oft eine schwache SOA im Linearbetrieb (Spirito-Effekt); für Inrush-Anwendungen gibt es eigens dafür spezifizierte Typen.

## Typische Fehler bei MOSFET- und BJT-Schaltern
Diese Fehler treten bei Transistorschaltern häufig auf:

- MOSFET nach V_GS(th) statt nach R_DS(on) bei der realen Gatespannung ausgewählt: schaltet an 3,3 V nur halb durch und wird heiß.
- Kein Pull-down am Gate: Last schaltet beim Booten oder Programmieren des Mikrocontrollers kurz ein.
- Freilaufdiode bei Relais, Motor oder Magnetventil vergessen: die Abschaltspannungsspitze zerstört den Transistor (Avalanche).
- BJT ohne ausreichenden Basisstrom: nicht gesättigt, hoher Spannungsabfall, Überhitzung.
- P-MOSFET High-Side mit V_GS über der Grenze (oft ±20 V, bei manchen Typen ±12 V oder weniger) bei 24-V-Versorgung ohne Begrenzung.
- Source und Drain beim P-MOSFET vertauscht: die Body-Diode leitet dauerhaft, der Schalter kann nicht abschalten.
- Kühlung vergessen: SOT-23-Gehäuse können je nach Kupferfläche nur etwa 0,3–0,5 W abführen.
- SOA bei Inrush-Begrenzung nicht geprüft: MOSFET fällt beim Laden großer Kondensatoren aus.

```quiz
F: Warum reicht eine Schwellspannung V_GS(th) von 1,5 V nicht als Nachweis, dass ein MOSFET an 3,3 V voll durchschaltet, und welcher Wert ist stattdessen maßgeblich?
E: r_ds(on)|rds(on)|rdson|r_dson|durchlasswiderstand ; gatespannung|v_gs|vgs|2,5 v|2,5v|2.5 v|2.5v|3,3 v|3,3v|3.3 v|3.3v
F: Was nimmst du als Schalter für einen Lüfter mit 1 A an einem 3,3-V-Mikrocontroller, und warum?
E: mosfet|n-kanal|n-fet ; logic|logik|r_ds(on)|rds|verlust|gatespannung|2,5|2.5
F: Wofür dient ein Pull-down-Widerstand vom Gate nach Source?
E: sperr|aus|abschalt ; hochohmig|reset|boot|einschalt|undefiniert|floatend|offen|flash|programmier|leck
F: Wann muss eine Last High-Side statt Low-Side geschaltet werden?
E: masse
F: Wie groß sollte der Basisstrom eines BJT als Schalter im Verhältnis zum Kollektorstrom sein?
E: 1/10|i_c / 10|ic/10|zehntel|10|20 ; sättig|saettig
F: Welche zwei Aufgaben hat ein Gatewiderstand in Serie zum Gate?
E: strom|umlade|begrenz ; schwing|dämpf|daempf|oszill
F: In welchen Betriebsfällen wird die Safe Operating Area eines MOSFET kritisch?
E: linear|inrush|einschaltstrom|kurzschluss|langsam
```
