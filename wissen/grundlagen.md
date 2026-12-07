---
id: grundlagen
titel: Elektrische Grundlagen: Ohm, Kirchhoff, Spannungsteiler, Verlustleistung, Derating
stand: 1
---
# Elektrische Grundlagen: Ohm, Kirchhoff, Spannungsteiler, Verlustleistung, Derating

## Ohmsches Gesetz
Das ohmsche Gesetz beschreibt den Zusammenhang zwischen Spannung, Strom und Widerstand: U = R · I. Daraus folgen die beiden Umstellungen I = U / R und R = U / I. Einheiten: Volt (V), Ampere (A), Ohm (Ω). Praktische Kombinationen, die Rechenfehler vermeiden: Volt geteilt durch Kiloohm ergibt Milliampere, Volt geteilt durch Milliampere ergibt Kiloohm.

Beispiel: Eine LED soll an 5 V mit 10 mA leuchten, ihre Flussspannung beträgt etwa 2,0 V. Am Vorwiderstand fallen 3,0 V ab, also R = 3,0 V / 10 mA = 300 Ω. Aus der E24-Reihe nimmst du 300 Ω oder den nächsthöheren Wert 330 Ω, damit der Strom eher kleiner wird.

Wichtig: Das ohmsche Gesetz gilt streng nur für lineare Bauteile bei konstanter Temperatur. Dioden, LEDs, Glühlampen, Heißleiter (NTC) und Kaltleiter (PTC) haben keinen festen Widerstand; dort rechnest du mit der Kennlinie oder mit dem Arbeitspunkt aus dem Datenblatt. Auch Leiterbahnen ändern ihren Widerstand mit der Temperatur, Kupfer um etwa +0,39 % pro Kelvin.

## Elektrische Leistung und Verlustleistung
Die elektrische Leistung ist das Produkt aus Spannung und Strom: P = U · I, Einheit Watt (W). Mit dem ohmschen Gesetz ergeben sich zwei weitere Formen: P = I² · R und P = U² / R. Die Form mit I² ist praktisch für Bauteile im Strompfad (Shunt, Leiterbahn, Drossel), die Form mit U² für Bauteile an fester Spannung (Pull-up, Heizwiderstand).

Verlustleistung ist die Leistung, die ein Bauteil in Wärme umsetzt statt an die Last weiterzugeben. Bei einem Linearregler gilt P = (U_ein − U_aus) · I_last. Beispiel: 12 V auf 3,3 V bei 200 mA ergibt (12 − 3,3) V · 0,2 A = 1,74 W Verlust im Regler, während die Last nur 0,66 W bekommt. Der Wirkungsgrad liegt damit bei rund 27 %.

Merke: Der Strom geht quadratisch ein. Verdoppelt sich der Strom durch einen Widerstand, vervierfacht sich seine Verlustleistung. Deshalb muss jede Belastbarkeitsrechnung mit dem ungünstigsten Strom oder der höchsten Spannung im Betrieb erfolgen, nicht mit dem typischen Wert.

## Kirchhoffsche Regeln
Die Kirchhoffschen Regeln sind die Grundlage jeder Schaltungsanalyse. Die Knotenregel (1. Kirchhoffsches Gesetz) besagt: In jedem Knoten ist die Summe der zufließenden Ströme gleich der Summe der abfließenden Ströme. Ladung geht nicht verloren. Die Maschenregel (2. Kirchhoffsches Gesetz) besagt: Entlang jeder geschlossenen Masche ist die Summe aller Spannungen null, wenn man die Richtungen konsequent berücksichtigt.

Praktische Folgen für das Platinendesign:
- Jeder Versorgungsstrom fließt über einen Rückleiter zur Quelle zurück. Ein Signal ohne durchdachten Rückstrompfad (Massefläche) erzeugt große Schleifen und damit Störungen.
- Spannungsabfälle auf Masseleitungen addieren sich in der Masche. Fließen 2 A über eine Masseverbindung mit 10 mΩ, verschiebt sich das Massepotenzial um 20 mV, was ein empfindliches Analogsignal verfälschen kann.
- Parallele Zweige teilen den Strom umgekehrt proportional zu ihrem Widerstand auf. Zwei parallele Leiterbahnen ungleicher Länge tragen deshalb ungleich viel Strom.

Wer Knoten- und Maschenregel sauber anwendet, findet auch versteckte Strompfade, etwa über Schutzdioden in ICs, die unbeabsichtigt eine Schaltung aus einem Signalpin versorgen.

## Spannungsteiler und seine Belastung
Ein unbelasteter Spannungsteiler aus R1 (oben) und R2 (unten) liefert U_aus = U_ein · R2 / (R1 + R2). Diese Formel gilt nur, solange am Ausgang praktisch kein Strom entnommen wird. Jede angeschlossene Last liegt parallel zu R2 und senkt die Ausgangsspannung.

Beispiel: 10 kΩ und 10 kΩ an 10 V ergeben unbelastet 5 V. Eine Last von 10 kΩ macht aus R2 effektiv 5 kΩ, die Ausgangsspannung fällt auf 3,33 V, also um ein Drittel.

Faustregeln:
- Der Querstrom durch den Teiler sollte mindestens zehnmal so groß sein wie der Laststrom, dann bleibt der Fehler unter etwa 10 %. Für 1 % Genauigkeit braucht es etwa den hundertfachen Querstrom.
- Der Innenwiderstand des Teilers ist R1 parallel R2. Diesen Wert muss der Eingang der Folgestufe vertragen. ADC-Eingänge mit Abtastkondensator verlangen oft einen kleinen Quellwiderstand oder einen Puffer-Kondensator am Eingang (Datenblatt prüfen).
- Niederohmige Teiler sind lastfester, verbrauchen aber dauernd Strom. Bei Batteriegeräten ist das ein echter Zielkonflikt.

Spannungsteiler eignen sich zum Messen, zum Einstellen von Reglern (Feedback) und für Pegelanpassung an hochohmige Eingänge, nicht als Versorgung.

## Entscheidung: Spannungsteiler, Puffer oder Regler?
Die Frage, ob ein Spannungsteiler genügt, entscheidet sich am Laststrom und an der geforderten Genauigkeit.

Empfehlung:
- Spannungsteiler allein: wenn die Last hochohmig ist (Komparator, Op-Amp-Eingang, Reglerrückführung, ADC mit ausreichender Abtastzeit) und der Querstrom mindestens das Zehnfache des Laststroms beträgt.
- Spannungsteiler mit Op-Amp-Puffer (Spannungsfolger): wenn eine Referenz- oder Mittenspannung mit wechselnder Last gebraucht wird, etwa als virtuelle Masse für eine Audiostufe. Der Puffer liefert den Strom, der Teiler bleibt unbelastet.
- Spannungsreferenz: wenn die Spannung genau und temperaturstabil sein muss, etwa als ADC-Referenz. Ein Teiler von einer schwankenden Versorgung schwankt mit.
- Linear- oder Schaltregler: sobald eine Schaltung versorgt werden soll. Ein Teiler als Versorgung ist fast immer falsch, weil die Spannung mit dem Laststrom einbricht und der Wirkungsgrad schlecht ist.

Risiken: Ein zu hochohmiger Teiler (Megaohm-Bereich) fängt Störungen ein und reagiert auf Leckströme durch Flussmittelreste oder Feuchtigkeit. Ein kleiner Kondensator parallel zu R2 (z. B. 10 nF bis 100 nF) beruhigt den Messwert, verlangsamt aber die Reaktion.

## Verlustleistung und Erwärmung von Bauteilen
Die Verlustleistung eines Bauteils führt zu einer Temperaturerhöhung, die über den Wärmewiderstand abgeschätzt wird: ΔT = P · R_th. Der Wärmewiderstand R_th hat die Einheit K/W. Die Sperrschichttemperatur eines Halbleiters ergibt sich zu T_j = T_umgebung + P · R_thJA.

Richtwerte für R_thJA auf FR4, stark abhängig von der Kupferfläche und dem Lagenaufbau (Datenblatt und Fertigeraufbau prüfen):
- SOT-23: etwa 200 bis 350 K/W
- SOT-223 mit etwas Kupferfläche: etwa 50 bis 100 K/W
- DPAK (TO-252) mit größerer Kupferfläche: etwa 40 bis 80 K/W
- QFN mit Thermal-Pad und Vias in Innenlagen: oft 30 bis 50 K/W

Beispiel: Ein Linearregler im SOT-223 setzt 1 W um, R_thJA beträgt 70 K/W, die Umgebung im Gehäuse hat 50 °C. Dann liegt T_j bei 50 °C + 70 K = 120 °C. Das ist unter der typischen Grenze von 125 °C oder 150 °C, lässt aber kaum Reserve.

Wärme verlässt die Platine über Kupferflächen, thermische Vias und Luftströmung. Breite Kupferflächen an den Wärmepins und Vias zur Massefläche senken R_th deutlich. Datenblattwerte für R_thJA gelten nur für die dort beschriebene Testplatine.

## Bauteil-Derating
Derating bedeutet, ein Bauteil bewusst unterhalb seiner Grenzwerte zu betreiben. Grenzwerte im Datenblatt (Absolute Maximum Ratings) sind keine Betriebswerte. Wer dauerhaft nahe an ihnen arbeitet, verkürzt die Lebensdauer und riskiert Ausfälle bei Toleranzen, Temperaturspitzen oder Überspannungen.

Übliche konservative Richtwerte für allgemeine Elektronik (Firmenrichtlinien und Normen wie für Luftfahrt oder Automotive können strenger sein):
- Widerstände: höchstens 50 bis 60 % der Nennleistung, Leistungsminderung oberhalb von etwa 70 °C Umgebung beachten.
- Keramikkondensatoren (MLCC): Nennspannung mindestens doppelt so hoch wie die Betriebsspannung wählen, auch wegen des Kapazitätsverlusts durch DC-Bias.
- Aluminium-Elkos: Betriebsspannung höchstens 80 % der Nennspannung, Temperatur möglichst niedrig für lange Lebensdauer.
- Tantal mit MnO2: Betriebsspannung höchstens 50 % der Nennspannung.
- Halbleiter: Sperrschicht im Dauerbetrieb höchstens etwa 100 bis 110 °C bei 150 °C Grenzwert, Spannungen höchstens 75 bis 80 % des Maximalwerts.
- Ströme in Steckverbindern und Leiterbahnen: Reserve von mindestens 20 bis 30 %.

Derating wird für den ungünstigsten Betriebsfall gerechnet: höchste Umgebungstemperatur, höchste Eingangsspannung, größter Laststrom.

## Entscheidung: Wie viel Reserve bei der Bauteilwahl?
Die Frage nach der richtigen Reserve stellt sich bei jedem Bauteil. Eine klare Empfehlung: Dimensioniere nach Derating-Regeln für den Worst Case, nicht nach typischen Werten, und wähle bei Unsicherheit die nächstgrößere Spannungs- oder Leistungsklasse.

Begründung: Der Aufpreis für einen 0805- statt eines 0603-Widerstands oder einen 25-V- statt eines 16-V-Kondensators ist meist gering. Ein Feldausfall, eine Rücksendung oder ein Brand kostet ein Vielfaches.

Faustregeln:
- Spannung: Nennwert mindestens 1,5- bis 2-fach über der höchsten Betriebsspannung, inklusive Spitzen beim Einschalten und durch Induktivitäten. Technologieregeln gehen vor: Tantal mit MnO2 braucht das 2-Fache, beim Alu-Elko reichen etwa 1,25-fach (80 %).
- Leistung: Nennwert mindestens doppelt so hoch wie die berechnete Verlustleistung.
- Temperatur: Bauteil für mindestens 20 K mehr ausgelegt als die erwartete Höchsttemperatur am Einbauort.

Alternativen: Statt eines größeren Bauteils kann man die Last aufteilen, etwa zwei Widerstände in Reihe für höhere Spannung oder parallel für höhere Leistung.

Risiken zu großer Reserve: mehr Platz, höhere Kosten, bei Kondensatoren eventuell andere Eigenschaften (größere Bauform hat mehr ESL). Überdimensionierung ist dennoch das kleinere Risiko gegenüber Unterdimensionierung.

## Typische Fehler bei Grundlagenrechnungen
Typische Fehler bei elektrischen Grundlagen tauchen in fast jedem Projekt auf und sind leicht vermeidbar:
- Spannungsteiler mit Last gerechnet, als wäre er unbelastet. Die Ausgangsspannung bricht ein, weil die Last parallel zu R2 liegt.
- Spannungsteiler als Versorgung für eine Schaltung missbraucht, statt einen Regler zu nehmen.
- Verlustleistung mit dem typischen statt dem maximalen Strom gerechnet. Wegen P = I² · R führt schon 40 % mehr Strom zu fast doppelter Leistung.
- Einheiten verwechselt: Milliwatt statt Watt, Kiloohm statt Ohm. Immer mit Einheiten rechnen.
- Datenblatt-Grenzwerte (Absolute Maximum Ratings) als Betriebswerte genutzt.
- Wärmewiderstand aus dem Datenblatt übernommen, obwohl die eigene Platine viel weniger Kupferfläche hat.
- Rückstrompfad vergessen: Der Strom muss über Masse zurück, und Spannungsabfälle auf Masse verschieben Messwerte.
- Einschaltspitzen und Überspannungen nicht berücksichtigt, etwa beim Anstecken an ein Netzteil mit langer Leitung.

```quiz
F: Ein Spannungsteiler aus 10 kΩ und 10 kΩ an 10 V wird mit 10 kΩ belastet. Was passiert mit der Ausgangsspannung und warum?
E: sinkt|fällt|bricht ein|niedriger|kleiner|geringer|3,3|3.3 ; parallel
F: Welche Faustregel gilt für den Querstrom eines belasteten Spannungsteilers?
E: zehn|10-fach|10fach|10 fach|10 mal|10-mal|10x|10×
F: Wie berechnest du die Verlustleistung eines Linearreglers?
E: u_ein|uein|u_e|eingang|vin|v_in|differenz|spannungsabfall ; strom|i_last|ilast|i_l|last
F: Was nimmst du zur Versorgung einer Schaltung mit wechselndem Laststrom: Spannungsteiler oder Regler, und warum?
E: regler|ldo ; last|einbr|bricht|sinkt|wirkungsgrad
F: Wie schätzt du die Sperrschichttemperatur eines Halbleiters ab?
E: wärmewiderstand|r_th|rth|rθ|k/w|thermisch ; umgebung|t_umgebung|t_a|ambient
F: Mit welcher Spannungsreserve betreibst du einen Tantalkondensator mit MnO2 laut Derating-Regel?
E: 50 %|50%|hälfte|doppel|2-fach|zweifach|2x|2×
F: Wie hoch darf ein Widerstand nach der Derating-Faustregel dauerhaft belastet werden?
E: 50|60|hälfte
```
