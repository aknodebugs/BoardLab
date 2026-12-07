---
id: motor-leistung
titel: Motoransteuerung und Leistungselektronik
stand: 1
---
# Motoransteuerung und Leistungselektronik

## H-Brücke: Aufbau und Betriebsarten
Eine H-Brücke steuert einen Gleichstrommotor in beide Drehrichtungen. Sie besteht aus zwei Halbbrücken mit je einem oberen (High-Side) und einem unteren (Low-Side) Schalter, meist N-Kanal-MOSFETs. Der Motor liegt zwischen den beiden Mittelpunkten der Halbbrücken.

Betriebsarten:
- Vorwärts: oben links und unten rechts leiten.
- Rückwärts: oben rechts und unten links leiten.
- Bremsen (Kurzschlussbremse): beide unteren oder beide oberen Schalter leiten, der Motor wird über sich selbst kurzgeschlossen.
- Freilauf: alle Schalter aus, der Strom fließt über die Dioden ab.

Die Drehzahl wird per Pulsweitenmodulation (PWM) eingestellt, typisch mit 20 kHz bis 30 kHz, damit kein hörbares Pfeifen entsteht (unter etwa 20 kHz ist die PWM oft hörbar). Höhere Frequenzen erhöhen die Schaltverluste. Niemals dürfen beide Schalter derselben Halbbrücke gleichzeitig leiten: Das ergibt einen Kurzschluss der Versorgung (Shoot-Through), der die MOSFETs in Mikrosekunden zerstören kann.

Für Schrittmotoren werden zwei H-Brücken eingesetzt, für bürstenlose Motoren (BLDC) drei Halbbrücken.

## Freilauf und Abklingverhalten
Freilauf ist der Strompfad, über den der Motorstrom weiterfließt, wenn die PWM die Schalter abschaltet. Ein Motor ist eine Induktivität und lässt seinen Strom nicht sprunghaft enden; ohne Freilaufpfad entsteht eine Spannungsspitze, die Schalter zerstört.

In einer MOSFET-H-Brücke übernehmen die internen Body-Dioden den Freilauf. Möglichkeiten:
- Diodenfreilauf: Strom fließt durch die Body-Dioden. Einfach, aber die Dioden haben etwa 0,7 V bis 1 V Flussspannung und erwärmen sich.
- Synchroner Freilauf: der passende MOSFET wird während der Freilaufphase eingeschaltet. Der Spannungsabfall ist viel kleiner, die Verluste sinken deutlich.

Abklingarten:
- Langsames Abklingen (Slow Decay): Motor wird über beide unteren oder oberen Schalter kurzgeschlossen. Der Strom bleibt lange erhalten, der Motor läuft ruhig.
- Schnelles Abklingen (Fast Decay): Strom fließt gegen die Versorgung zurück und baut sich schnell ab. Energie wird in den Pufferkondensator zurückgespeist.

Bei einem einzelnen Schalter (Low-Side-MOSFET für einen Motor in nur einer Richtung) ist eine externe Freilaufdiode parallel zum Motor Pflicht, am besten eine Schottky-Diode für den vollen Motorstrom.

## Entscheidung: Integrierter Motortreiber oder diskrete H-Brücke?
Die Wahl zwischen einem integrierten Motortreiber-IC und einer diskreten H-Brücke aus Treiber und einzelnen MOSFETs hängt von Strom und Spannung ab. Empfehlung: Bis etwa 3 A bis 5 A Dauerstrom und unter 40 V einen integrierten Treiber nehmen; darüber eine diskrete Brücke mit Gate-Treiber.

Begründung: Integrierte Treiber enthalten MOSFETs, Totzeit, Bootstrap, Strombegrenzung, Übertemperatur- und Unterspannungsschutz. Das spart Entwicklungszeit und Fehlerquellen. Ihre Grenzen liegen in der Verlustwärme auf kleiner Fläche.

Alternativen:
- Gate-Treiber-IC mit integrierter Ladungspumpe und externen MOSFETs: Mittelweg, skaliert bis viele zehn Ampere.
- Fertige Halbbrückenmodule bei sehr hohen Strömen.
- Relais für einfache Richtungsumkehr ohne PWM.

Risiken der diskreten Lösung: Totzeit, Gate-Ansteuerung, Layout und Schutz müssen selbst richtig gemacht werden; Fehler führen schnell zum Totalschaden. Risiko der integrierten Lösung: thermische Überlastung, wenn die Kühlfläche (Exposed Pad mit vielen Durchkontaktierungen in große Kupferflächen) unterschätzt wird. Verlustleistung immer mit dem RDS(on) bei warmem Chip berechnen, der bei 100 °C etwa 1,5-mal so groß ist wie bei 25 °C; genaue Werte im Datenblatt.

## Strommessung mit Shunt-Widerstand
Ein Shunt-Widerstand misst den Motorstrom über den Spannungsabfall: U = I × R. Er wird klein gewählt, damit die Verluste gering bleiben, und das Signal wird von einem Strommessverstärker oder einem Operationsverstärker verstärkt.

Rechenbeispiel: 10 A Strom und 5 mΩ Shunt ergeben 50 mV Messspannung und P = I² × R = 10 A × 10 A × 0,005 Ω = 0,5 W Verlustleistung. Der Shunt sollte mindestens etwa doppelt so viel Leistung vertragen, also hier 1 W Nennleistung.

Regeln:
- Messspannung im Bereich von etwa 50 mV bis 200 mV bei Nennstrom ist ein guter Kompromiss zwischen Verlust und Störabstand.
- Kelvin-Anschluss: Die Messleitungen gehen direkt an den Innenseiten der Shunt-Pads ab, nicht aus der Stromleiterbahn. Sonst misst man den Widerstand der Leiterbahn mit.
- Beide Messleitungen eng nebeneinander als Paar zum Verstärker führen.
- Ein RC-Filter vor dem Verstärker (etwa 100 Ω und 1 nF, nach Datenblatt) dämpft Schaltspitzen.
- Shunt mit niedrigem Temperaturkoeffizienten und niedriger Induktivität wählen.

## Entscheidung: Low-Side- oder High-Side-Shunt?
Die Position des Shunt-Widerstands in einer Motorsteuerung bestimmt, welcher Strom gemessen wird und welcher Verstärker nötig ist. Empfehlung: Low-Side-Shunt zwischen Brücke und Masse für einfache Strombegrenzung und Überstromabschaltung; Inline-Messung im Motorzweig, wenn der echte Motorstrom in jeder PWM-Phase gebraucht wird.

Begründung Low-Side: Die Messspannung liegt nahe Masse, ein einfacher Operationsverstärker oder der Komparator des Treibers reicht. Nachteil: Im langsamen Freilauf (über beide oberen oder beide unteren Schalter) kreist der Strom innerhalb der Brücke und fließt nicht durch den Shunt, im schnellen Abklingen fließt er rückwärts hindurch. Der Motorstrom ist also nur während der Einschaltphase richtig sichtbar. Außerdem hebt der Shunt die Masse der Brücke leicht an.

Alternativen:
- High-Side-Shunt in der Versorgung: erkennt auch Kurzschlüsse des Motors nach Masse, braucht einen Verstärker mit hoher Gleichtaktspannung.
- Inline-Shunt am Motoranschluss: misst immer den Motorstrom samt Richtung, braucht aber einen Verstärker, der schnelle Gleichtaktsprünge von 0 V bis zur Versorgung verträgt (PWM-tauglich).
- Hall-Stromsensor: galvanisch getrennt, verlustarm, aber teurer und mit Offsetdrift.

Risiken: Ein ungeeigneter Verstärker an einem Inline-Shunt liefert bei jeder PWM-Flanke falsche Werte. Bei Low-Side-Shunt die Masse der Signalelektronik am Shunt-Massepunkt anschließen, nicht dazwischen.

## Gate-Treiber und Bootstrap-Versorgung
Ein Gate-Treiber lädt und entlädt die Gate-Kapazität eines MOSFETs schnell mit Spitzenströmen von etwa 0,5 A bis mehreren Ampere. Ein Mikrocontroller-Pin kann das nicht; der MOSFET würde langsam und heiß schalten. Für 10 V Gatespannung ist bei Standard-MOSFETs ein Treiber mit eigener Versorgung von 10 V bis 12 V üblich.

Der obere N-Kanal-MOSFET braucht eine Gatespannung über der Versorgungsspannung. Die Bootstrap-Schaltung erzeugt diese: Eine Diode lädt einen Kondensator aus der Treiberversorgung, während der untere Schalter leitet. Beim Einschalten des oberen Schalters liefert dieser Kondensator die Gate-Ladung.

Bootstrap-Kondensator berechnen: Mindestwert C = Qg / ΔU, mit Qg als gesamte Gate-Ladung und ΔU als zulässigem Spannungseinbruch. Beispiel: Qg = 50 nC, ΔU = 0,5 V ergibt 100 nF; mit Reserve für Leckströme wird das Fünf- bis Zehnfache gewählt, also etwa 470 nF bis 1 µF Keramik. Bootstrap-Diode schnell und für die volle Versorgungsspannung ausgelegt.

Wichtig: Bootstrap funktioniert nur, wenn der untere Schalter regelmäßig einschaltet. 100 % Tastgrad oben dauerhaft geht nicht, dafür braucht es eine Ladungspumpe. Gate-Widerstände von etwa 4,7 Ω bis 22 Ω begrenzen die Flankensteilheit und dämpfen Schwingungen; Startwert etwa 10 Ω, im Versuch anpassen.

## Totzeit gegen Brückenkurzschluss
Die Totzeit ist die Pause zwischen dem Abschalten des einen und dem Einschalten des anderen Schalters derselben Halbbrücke. Sie verhindert, dass beide MOSFETs kurz gleichzeitig leiten (Shoot-Through), weil ein MOSFET langsamer ausschaltet als er einschaltet.

Faustregel: Die Totzeit muss größer sein als die Ausschaltverzögerung plus Abfallzeit des abschaltenden MOSFETs, abzüglich der Einschaltverzögerung des anderen, mit Reserve für Temperatur und Exemplarstreuung. Typische Werte liegen bei 100 ns bis 500 ns für kleine MOSFETs mit gutem Treiber, bei großen MOSFETs oder IGBTs bis einige Mikrosekunden.

Abwägung:
- Zu kurze Totzeit: Querstrom bei jedem Schaltvorgang, warme MOSFETs, hohe Störaussendung, im Extremfall Zerstörung.
- Zu lange Totzeit: Strom fließt länger über die Body-Dioden, mehr Verluste, verzerrte Ausgangsspannung bei kleinem Tastgrad.

Die Totzeit kann im Treiber-IC (fest oder per Widerstand einstellbar) oder im Timer des Mikrocontrollers erzeugt werden. Am sichersten ist, wenn beides vorhanden ist. Prüfen lässt sich die Totzeit mit dem Oszilloskop an beiden Gate-Signalen und am Brückenmittelpunkt. Ein Widerstand mit parallel geschalteter Diode am Gate (langsames Einschalten, schnelles Ausschalten) unterstützt die Totzeit zusätzlich.

## Pufferkondensator an der Motorversorgung
Der Pufferkondensator an einer H-Brücke liefert die schnellen Stromimpulse der PWM, die die Versorgungsleitung wegen ihrer Induktivität nicht liefern kann. Er nimmt außerdem Energie auf, die der Motor beim Bremsen oder im schnellen Abklingen zurückspeist.

Aufbau in zwei Stufen:
- Keramikkondensatoren von 1 µF bis 10 µF direkt an jeder Halbbrücke, zwischen Drain des oberen und Source des unteren MOSFETs. Sie decken die schnellen Flanken ab.
- Ein oder mehrere Elektrolytkondensatoren als Energiespeicher, typisch 100 µF bis 1000 µF je nach Strom, nahe an der Brücke.

Auswahlkriterien:
- Nennspannung mindestens das 1,5-Fache, besser das Doppelte der Versorgungsspannung, wegen Rückspeisung und Überschwingern.
- Rippelstrom-Belastbarkeit: Der Effektivwert des Kondensatorstroms erreicht bei 50 % Tastgrad bis etwa die Hälfte des Motorstroms. Der Elko muss diesen Rippelstrom bei der erwarteten Temperatur vertragen; sonst altert er schnell. Mehrere Kondensatoren parallel teilen den Strom.
- Niedriger ESR.

Risiko Rückspeisung: Bremst der Motor, steigt die Spannung am Kondensator, wenn die Quelle keinen Strom aufnehmen kann (Netzteil mit Diode, Batterie mit Schutzschaltung). Dann eine Bremschopper-Schaltung oder eine Überspannungsbegrenzung vorsehen.

## Verlegung der Leistungspfade
Die Verlegung der Leistungspfade einer H-Brücke entscheidet über Störaussendung, Überschwinger und Erwärmung. Wichtigste Regel: Die Kommutierungsschleife (Pufferkondensator, oberer MOSFET, unterer MOSFET, zurück zum Kondensator) muss so klein wie möglich sein. In dieser Schleife springt der Strom bei jedem Schaltvorgang; ihre Induktivität erzeugt Spannungsspitzen.

Regeln:
- Keramik-Pufferkondensator direkt an die MOSFETs, Hin- und Rückleiter übereinander auf benachbarten Lagen oder dicht nebeneinander.
- Leistungsströme über breite Kupferflächen statt dünner Leiterbahnen, Lagenwechsel mit vielen parallelen Durchkontaktierungen.
- Leiterbahnen in BoardLab nur mit 0°, 45° und 90° führen, Ecken mit 45°-Fasen.
- Leistungsmasse und Signalmasse getrennt führen und an einem Punkt verbinden, typisch am Massepunkt des Shunts oder des Pufferkondensators.
- Gate-Leitungen kurz, jede mit ihrer Rückleitung (Source) als Paar führen.
- Brückenmittelpunkte (schnell schaltende Knoten) klein halten und von empfindlichen Signalen fernhalten.

Strombelastbarkeit als Richtwert nach IPC-2221: Eine Außenlage mit 35 µm Kupfer und 1 mm Breite trägt bei 10 °C Erwärmung etwa 2,4 A. IPC-2152 liefert genauere Werte. Bei hohen Strömen 70 µm Kupfer oder zusätzliche Lagen nutzen; Werte beim Fertiger prüfen.

## Typische Fehler bei Motor- und Leistungsstufen
Typische Fehler bei H-Brücken und Leistungselektronik, die zu zerstörten Bauteilen oder Störungen führen:

- Keine oder zu kurze Totzeit, Querstrom zerstört die MOSFETs beim ersten Test.
- MOSFET-Gates ohne Pull-down, die Brücke schaltet beim Einschalten unkontrolliert.
- Bootstrap-Kondensator zu klein, oder der obere Schalter soll dauerhaft eingeschaltet bleiben.
- Pufferkondensator weit weg von den MOSFETs, große Kommutierungsschleife mit starken Überschwingern.
- Elko nur nach Kapazität gewählt, Rippelstrom und Nennspannung nicht geprüft.
- Rückspeisung beim Bremsen nicht bedacht, die Versorgungsspannung steigt über die Belastbarkeit.
- Shunt-Messleitungen aus der Stromleiterbahn abgegriffen statt per Kelvin-Anschluss.
- Signalmasse mitten durch den Leistungsstrompfad geführt; Messwerte und Logik stören.
- Leistungsleiterbahnen zu schmal, Durchkontaktierungen zu wenige.
- Bei einem Einzelschalter keine Freilaufdiode am Motor.
- Verlustleistung mit dem RDS(on) bei 25 °C statt bei Betriebstemperatur berechnet.
- MOSFETs mit zu knapper Spannungsfestigkeit: VDS wegen Überschwingern und Rückspeisung mit Reserve wählen, bei 24 V Versorgung meist 40-V- bis 60-V-Typen.

```quiz
F: Was verhindert die Totzeit in einer H-Brücke?
E: shoot|querstrom|kurzschluss|gleichzeitig
F: Wie groß ist die Verlustleistung in einem 5-mΩ-Shunt bei 10 A?
E: 0,5 w|0,5w|0.5 w|0.5w|500 mw|500mw|0,5 watt|0.5 watt|halbes watt
F: Wie schließt du die Messleitungen an einen Shunt an, und warum?
E: kelvin|vierleiter|4-leiter|innenseite ; leiterbahn|zuleitung|spannungsabfall|mitgemessen|messfehler
F: Was nimmst du für einen 2-A-Motor mit 12 V, einen integrierten Treiber oder eine diskrete H-Brücke, und warum?
E: integriert|treiber-ic|motortreiber ; schutz|totzeit|einfach|weniger|aufwand|entwicklung
F: Warum funktioniert eine Bootstrap-Versorgung nicht bei 100 % Tastgrad?
E: unter|low-side|low side|masse ; laden|lädt|ladung|entläd
F: Welche Schleife muss bei der Verlegung einer H-Brücke möglichst klein sein?
E: kommutier|kondensator|puffer
F: Welche Nennspannung wählst du für den Pufferkondensator einer 24-V-Motorbrücke, und warum?
E: 36|40|48|50|63|1,5|1.5|doppelt|zweifach ; rückspeis|überschw|spitze|überspann|bremse
```
