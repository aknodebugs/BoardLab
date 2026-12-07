---
id: usb
titel: USB 2.0 und USB-C auf der Leiterplatte
stand: 1
---
# USB 2.0 und USB-C auf der Leiterplatte

## USB-2.0-Geschwindigkeiten
USB 2.0 kennt drei Geschwindigkeitsklassen, die das Layout unterschiedlich stark fordern: Low-Speed mit 1,5 Mbit/s (Tastaturen, Mäuse), Full-Speed mit 12 Mbit/s (die meisten Mikrocontroller mit eingebautem USB) und High-Speed mit 480 Mbit/s (externe PHYs, schnellere Controller, Speicher, Kameras). Alle drei nutzen dasselbe Leitungspaar D+ und D− sowie VBUS (nominal 5 V) und GND.

Welche Klasse ein Gerät nutzt, entscheidet der Controller beziehungsweise der PHY, nicht der Stecker. Ein USB-C-Stecker macht aus einem Full-Speed-Controller kein schnelleres Gerät. Die Geschwindigkeit wird beim Anstecken über einen Pull-up-Widerstand von 1,5 kΩ an D+ (Full-Speed) oder D− (Low-Speed) signalisiert. Bei den meisten Mikrocontrollern ist dieser Widerstand intern vorhanden und wird per Software zugeschaltet; nur bei älteren oder einfachen Bausteinen muss er extern bestückt werden. High-Speed-Geräte melden sich zuerst als Full-Speed und handeln dann die höhere Geschwindigkeit aus.

Für das Layout bedeutet das: Full-Speed verzeiht kurze, nicht impedanzkontrollierte Leitungen auf einer zweilagigen Platine. High-Speed verlangt eine echte 90-Ω-Differenzleitung über durchgehender Bezugsfläche.

## D+/D− als 90-Ω-Differenzpaar führen
Die USB-Datenleitungen D+ und D− bilden ein differenzielles Paar mit einer Soll-Impedanz von 90 Ω differenziell, Toleranz typisch ±10 % bis ±15 %. Für High-Speed ist diese Impedanz Pflicht, für Full-Speed eine gute Praxis.

Regeln für die Verlegung:
- Beide Leitungen parallel mit konstantem Abstand führen, gleiche Breite, gleiche Lage.
- Längenunterschied innerhalb des Paares klein halten, für High-Speed unter etwa 1 mm bis 2 mm.
- Durchgehende Massefläche direkt darunter, keine Schlitze, keine Lagenwechsel der Bezugsfläche.
- Möglichst keine Durchkontaktierungen; wenn nötig, beide Leitungen gemeinsam wechseln und Masse-Vias daneben setzen.
- Richtungswechsel in BoardLab nur mit 0°, 45° und 90°, bevorzugt als zwei 45°-Knicke.
- Abstand zu anderen Signalen mindestens etwa das Dreifache der Leiterbahnbreite.
- Stichleitungen vermeiden: Testpads und ESD-Bauteil direkt im Leitungszug, nicht über Abzweig.

Leitungsbreite und Abstand hängen vom Lagenaufbau ab und werden mit dem Impedanzrechner des Fertigers bestimmt. Auf einer vierlagigen Platine mit dünnem Dielektrikum zur Bezugslage ergeben sich typisch Breiten um 0,15 mm bis 0,2 mm; genaue Werte beim Fertiger prüfen.

## Entscheidung: Zwei- oder vierlagige Platine für USB?
Ob eine Platine mit USB zwei oder vier Lagen braucht, hängt von der Geschwindigkeit und der Leitungslänge ab. Empfehlung: Full-Speed mit kurzer Leitung (unter etwa 5 cm vom Stecker zum Controller) geht auf zwei Lagen; High-Speed gehört auf vier Lagen mit impedanzkontrolliertem Aufbau.

Begründung: Bei einer 1,6 mm dicken zweilagigen Platine liegt die Bezugsfläche rund 1,5 mm unter der Leiterbahn. Für 90 Ω differenziell wären dann sehr breite Leitungen nötig, die nicht mehr an die Pins passen. Bei Full-Speed mit Flankenzeiten von einigen Nanosekunden ist eine kurze Leitung trotzdem elektrisch unkritisch. High-Speed hat Flanken im Bereich von einigen hundert Pikosekunden, da wirken Impedanzsprünge sofort.

Alternativen:
- Zweilagig mit dünnerem Substrat (etwa 0,8 mm oder weniger) bringt die Bezugsfläche näher, ist aber mechanisch weniger stabil.
- Koplanare Führung mit Masse daneben senkt die Impedanz auf zwei Lagen etwas.

Risiken: Eine zu lange, falsch dimensionierte High-Speed-Leitung fällt oft erst im Augenmuster-Test oder als Rückfall auf Full-Speed auf. Bei Bestellung impedanzkontrollierte Fertigung angeben, sonst garantiert der Fertiger den Wert nicht.

## USB-C: CC-Widerstände und Pinbelegung für USB 2.0
Ein USB-C-Gerät, das als Verbraucher (Sink) nur USB 2.0 und 5 V nutzt, braucht an den beiden Pins CC1 und CC2 je einen eigenen Widerstand von 5,1 kΩ nach Masse (Rd). Erst diese Widerstände zeigen einer USB-C-Quelle, dass ein Verbraucher angeschlossen ist. Ohne sie schaltet ein normgerechtes USB-C-Netzteil oder ein Laptop VBUS gar nicht ein. Mit Kabeln von USB-A auf USB-C funktioniert es trotzdem, was den Fehler beim Test verschleiert.

Wichtig ist: zwei getrennte Widerstände, einer an CC1, einer an CC2. Ein gemeinsamer Widerstand für beide CC-Pins ist falsch und wird von manchen Quellen nicht erkannt.

Weitere Regeln für die Buchse:
- USB-C-Buchsen haben D+ und D− doppelt (A6/B6 für D+, A7/B7 für D−), damit der Stecker in beiden Richtungen passt. Beide D+ verbinden, beide D− verbinden, die Verbindungsstücke kurz halten.
- Alle VBUS-Pins und alle GND-Pins anschließen.
- Die SBU-Pins und die SuperSpeed-Paare bleiben bei reinem USB 2.0 offen.
- Wer mehr als 5 V oder mehr Strom per Power Delivery will, braucht einen PD-Controller-IC statt fester Widerstände.

## ESD-Schutz an USB
ESD-Schutz an einem USB-Anschluss leitet elektrostatische Entladungen beim Anstecken ab, bevor sie den Controller erreichen. Eingesetzt werden TVS-Dioden-Arrays mit sehr kleiner Kapazität, die D+, D− und meist auch VBUS schützen. Ein verbreitetes Beispiel ist der USBLC6-2.

Regeln:
- Die Kapazität je Datenleitung muss klein sein: für High-Speed möglichst unter etwa 1 pF bis 3 pF und vom Hersteller ausdrücklich für USB 2.0 High-Speed freigegeben, für Full-Speed sind einige pF unkritisch.
- Das Schutzbauteil sitzt direkt hinter dem Stecker, vor allen anderen Bauteilen. Die Entladung soll den kürzesten Weg nach Masse finden.
- Die Datenleitungen laufen durch die Pads des Schutzbauteils hindurch, ohne Stichleitung.
- Die Masseanbindung des Schutzbauteils ist kurz und breit, mit mehreren Durchkontaktierungen in die Massefläche.
- Die Klemmspannung muss unter der Belastbarkeit des Controllers liegen; Datenblätter von Schutzbaustein und Controller vergleichen.

Viele Mikrocontroller haben an den USB-Pins nur einen geringen internen Schutz, der für Laborbedingungen reicht, nicht für ein Gerät, das Endkunden in die Hand nehmen. Prüfanforderungen für ESD ergeben sich aus der Produktnorm, etwa IEC 61000-4-2.

## Entscheidung: Wie schütze ich VBUS?
VBUS-Schutz bei einem USB-Gerät schützt die Platine vor Überstrom, Überspannung und Störungen beim Anstecken. Empfehlung für ein typisches Gerät mit bis zu 500 mA: eine rücksetzbare Sicherung (PTC) oder eine elektronische Sicherung (eFuse) in VBUS, dahinter eine TVS-Diode nach Masse und eine begrenzte Eingangskapazität.

Begründung: Beim Einstecken trifft die Kabelinduktivität auf die Keramikkondensatoren des Geräts. Dabei entsteht ein Überschwingen, das kurzzeitig deutlich über 5 V liegen kann, im ungünstigen Fall über 10 V. Eine unidirektionale TVS-Diode, deren Sperrspannung (VRWM) knapp über der höchsten VBUS-Spannung liegt (etwa 5,5 V bis 6 V, da VBUS bis rund 5,5 V erreichen darf), begrenzt diese Spitzen, ohne im Normalbetrieb zu leiten. Die USB-Spezifikation begrenzt die Kapazität direkt an VBUS beim Anstecken auf 10 µF, damit der Einschaltstrom die Quelle nicht überlastet.

Alternativen:
- eFuse mit einstellbarer Strombegrenzung und Überspannungsabschaltung: am saubersten, aber teurer.
- PTC-Sicherung: billig, aber langsam und mit Spannungsabfall.
- Größere Pufferkondensatoren hinter einer Einschaltstrombegrenzung oder einem Lastschalter mit Soft-Start.

Risiken: Ohne Rückstromschutz kann ein Gerät mit eigener Versorgung Spannung zurück in den PC speisen. Wenn das Gerät auch aus einer anderen Quelle versorgt wird, VBUS über eine Diode oder einen idealen Dioden-Baustein entkoppeln.

## Schirm der USB-Buchse anschließen
Der Schirm einer USB-Buchse (das Metallgehäuse mit seinen Befestigungslaschen) leitet Störungen und Entladungen ab, die über den Kabelschirm kommen. Wie er mit der Schaltungsmasse verbunden wird, beeinflusst EMV und ESD-Festigkeit.

Übliche Varianten:
- Direkt mit GND verbunden: einfach, wirksam bei hohen Frequenzen; für die meisten kleinen Geräte ohne Metallgehäuse die richtige Wahl.
- Über ein RC-Glied, typisch 1 MΩ parallel zu einem Kondensator von 1 nF bis 10 nF (oft 4,7 nF): hochfrequente Störungen gehen nach Masse, Gleichstrom-Masseschleifen zwischen Geräten werden unterbrochen. Der Kondensator muss für die erwartete Entladung spannungsfest sein.
- Über einen Ferrit: dämpft hochfrequente Ströme auf dem Schirm, behindert aber gerade die Ableitung schneller ESD-Ströme; deshalb selten die beste Wahl.
- Mit dem Metallgehäuse des Geräts verbunden, das wiederum an einem Punkt mit GND verbunden ist: in Geräten mit Metallgehäuse oft die beste Lösung.

Empfehlung: Bei Kunststoffgehäusen Schirm direkt an GND, mit mehreren Durchkontaktierungen an den Befestigungslaschen. Bei Geräten mit Netzanschluss oder Metallgehäuse das RC-Glied vorsehen und Bestückungsoptionen offenlassen, damit beim EMV-Test angepasst werden kann. Endgültig entscheidet der Test.

## Serienwiderstände und Controller-Beschaltung bei USB
Serienwiderstände in D+ und D− dienen der Impedanzanpassung zwischen Treiberausgang und Leitung. Ob sie nötig sind, steht im Datenblatt des Controllers. Viele moderne Mikrocontroller haben sie intern; dann werden D+ und D− direkt zur Buchse geführt. Ältere Controller und manche USB-UART-Wandler verlangen extern 22 Ω bis 27 Ω je Leitung, nah am Controller platziert.

Weitere Punkte der Controller-Beschaltung:
- Für USB einen Quarz oder einen Oszillator mit ausreichender Genauigkeit verwenden; Full-Speed verlangt etwa ±0,25 % Taktgenauigkeit. Manche Controller gleichen ihren internen Oszillator über USB nach, das muss das Datenblatt ausdrücklich erlauben.
- Die USB-Versorgung des Controllers (oft VDDUSB oder VUSB, 3,3 V) mit eigenem 100-nF-Kondensator entkoppeln.
- VBUS-Erkennung: Will der Controller wissen, ob ein Kabel steckt, VBUS über einen Spannungsteiler an einen Pin führen, der die 5 V nicht direkt verträgt.
- Bei High-Speed-PHYs sind externe Präzisionswiderstände (etwa für die Referenz) nach Datenblatt nötig.

## Typische Fehler bei USB
Typische Fehler bei USB auf Leiterplatten, die zu nicht erkannten Geräten oder instabilen Verbindungen führen:

- USB-C-Buchse ohne 5,1-kΩ-Widerstände an CC1 und CC2. Mit USB-A-Kabel geht es, mit USB-C-Netzteil nicht.
- Ein gemeinsamer 5,1-kΩ-Widerstand für beide CC-Pins.
- Nur eines der beiden D+/D−-Paare der USB-C-Buchse angeschlossen; das Gerät funktioniert nur in einer Steckrichtung.
- D+ und D− vertauscht.
- High-Speed-Leitungen ohne Impedanzkontrolle oder über einen Schlitz in der Massefläche geführt.
- ESD-Schutz weit vom Stecker entfernt oder über lange Stichleitungen angebunden.
- ESD-Diode mit zu hoher Kapazität an High-Speed-Leitungen.
- Mehr als 10 µF direkt an VBUS ohne Einschaltstrombegrenzung.
- Keine TVS an VBUS, Überschwinger beim Anstecken beschädigt Regler.
- Taktquelle zu ungenau für USB.
- Externe Serienwiderstände zusätzlich zu internen, die Signale werden verschliffen.

```quiz
F: Welche Impedanz soll das USB-2.0-Datenpaar D+/D− haben?
E: 90
F: Wie beschaltest du die CC-Pins einer USB-C-Buchse für ein einfaches 5-V-Gerät?
E: 5,1|5.1|5k1|5100 ; cc1|beide|jeweils|je |getrennt|zwei
F: Warum funktioniert ein USB-C-Gerät ohne CC-Widerstände an einem USB-C-Netzteil nicht?
E: vbus|5 v|5v|spannung ; erkenn|einschalt|schaltet|detekt
F: Wo platzierst du den ESD-Schutz an einem USB-Anschluss, und warum?
E: stecker|buchse ; kürzest|kurz|direkt|zuerst|nah|unmittelbar
F: Brauchst du für ein USB-High-Speed-Gerät eine vierlagige Platine, und warum?
E: vier|4 lag|4-lag|4 layer|4-layer ; impedanz|90|bezug
F: Wie viel Kapazität darf beim Anstecken direkt an VBUS eines USB-Geräts liegen?
E: 10 µf|10µf|10 uf|10uf|10 mikro
F: Wie verbindest du den Schirm einer USB-Buchse bei einem Gerät mit Kunststoffgehäuse?
E: gnd|masse ; direkt|unmittelbar
```
