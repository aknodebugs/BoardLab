---
id: mikrocontroller-beschaltung
titel: Mikrocontroller-Beschaltung
stand: 1
---
# Mikrocontroller-Beschaltung

## Versorgung eines Mikrocontrollers
Die Versorgung eines Mikrocontrollers besteht meist aus mehreren getrennten Pins: digitale Versorgung (VDD, oft mehrfach vorhanden), analoge Versorgung (VDDA) für ADC, DAC und Oszillatoren, manchmal eine Referenzspannung (VREF+), eine Batterieversorgung für die Echtzeituhr (VBAT) und bei manchen Typen Anschlüsse für einen internen Spannungsregler (VCAP oder VCORE). Alle VDD-Pins müssen angeschlossen werden, auch wenn das Gehäuse mehrere davon hat: Die Pins versorgen unterschiedliche Bereiche des Chips, und ein fehlender Pin führt zu Instabilität oder Ausfall unter Last.

Faustregeln für die Versorgung:
- Alle Masse-Pins (VSS, GND, das freiliegende Pad bei QFN) mit einer durchgehenden Massefläche verbinden.
- VDDA nie offen lassen, auch wenn kein ADC benutzt wird; die meisten Controller verlangen VDDA im gleichen Bereich wie VDD.
- VBAT ohne Batterie direkt an VDD legen, sofern das Datenblatt nichts anderes vorschreibt.
- VCAP-Pins brauchen genau den im Datenblatt verlangten Kondensator (Wert und ESR), sonst schwingt der interne Regler.

Die Versorgungsspannung muss innerhalb des Datenblattbereichs liegen, typisch 1,8 V bis 3,6 V bei modernen 32-Bit-Controllern.

## Entkopplung je Versorgungspin
Entkopplungskondensatoren an einem Mikrocontroller liefern den kurzen Strombedarf beim Schalten der internen Logik, bevor die Versorgung über die Leiterbahn nachkommt. Die bewährte Regel lautet: an jeden VDD-Pin ein 100-nF-Keramikkondensator (X7R oder X5R, 0402 oder 0603), so nah wie möglich am Pin, dazu ein größerer Kondensator von 4,7 µF bis 10 µF pro Chip als Puffer.

Für die Platzierung gilt:
- Der kleine Kondensator sitzt direkt am Pin, ideal unter 2 mm Leiterbahnlänge.
- Die Verbindung führt vom Versorgungsanschluss zuerst zum Kondensator-Pad und dann zum Controller-Pin, nicht als Stichleitung daneben.
- Die Masseseite des Kondensators bekommt eine eigene Durchkontaktierung zur Massefläche, möglichst direkt am Pad.
- VDDA erhält typisch 1 µF plus 100 nF oder 10 nF; ein Ferrit oder ein kleiner Widerstand (etwa 10 Ω) zwischen VDD und VDDA filtert Störungen der Digitalseite.

Die genauen Werte, besonders für VDDA, VREF und VCAP, stehen im Datenblatt oder im Hardware-Applikationsdokument des Herstellers und haben Vorrang vor Faustregeln.

## Entscheidung: Wie viele und welche Entkopplungskondensatoren?
Die Entscheidung über die Entkopplung eines Mikrocontrollers fällt fast immer so aus: je VDD-Pin ein 100-nF-Keramikkondensator plus ein Sammelkondensator von 4,7 µF bis 10 µF. Das ist die Empfehlung, wenn das Datenblatt nichts Genaueres verlangt.

Begründung: 100 nF in 0402 oder 0603 hat eine niedrige Eigeninduktivität; seine Eigenresonanz liegt grob bei 10 MHz bis 30 MHz, darüber bestimmen Bauform und Anbindung (Leiterbahn, Durchkontaktierung) die Wirkung. Der größere Kondensator deckt niedrigere Frequenzen und Lastsprünge ab. Mehrere 100-nF-Kondensatoren verteilt an den Pins sind wirksamer als ein einziger großer Kondensator, weil die Leiterbahninduktivität zum Pin entscheidet.

Alternativen:
- 1 µF in 0402 statt 100 nF ist bei vielen modernen Controllern zulässig und deckt einen breiteren Bereich ab; beim Hersteller prüfen.
- Zusätzlich 10 nF parallel bringt meist wenig, weil die Anbindung und nicht der Wert die Wirkung bei hohen Frequenzen begrenzt; gemischte Werte können sogar eine Parallelresonanz bilden. Nur einsetzen, wenn der Hersteller es empfiehlt.

Risiken: Keramikkondensatoren verlieren unter Gleichspannung Kapazität (DC-Bias), ein 10-µF-Typ in 0402 bei 3,3 V kann real nur noch einen Bruchteil haben. Größere Bauform oder höhere Nennspannung wählen. Weit entfernte Kondensatoren wirken kaum, egal wie groß.

## Reset-Beschaltung
Der Reset-Pin eines Mikrocontrollers (NRST, RESET, EN) setzt den Chip in den Anfangszustand. Er ist meist aktiv-low: Liegt er auf Masse, bleibt der Controller im Reset. Viele Controller haben einen internen Pull-up (typisch 30 kΩ bis 50 kΩ) und eine interne Power-on-Reset-Schaltung.

Bewährte Beschaltung:
- 100 nF vom Reset-Pin nach Masse, nah am Pin. Er filtert Störimpulse, die sonst ungewollte Resets auslösen.
- Ein externer Pull-up von 10 kΩ nach VDD, wenn der Controller keinen internen hat oder die Leitung lang ist.
- Optional ein Taster nach Masse für manuellen Reset.
- Den Reset-Pin zusätzlich auf den Debug-Stecker führen, damit der Programmer den Chip zurücksetzen kann.

Bei manchen Controllern dient das RC-Glied am Enable-Pin als Einschaltverzögerung, damit die Versorgung stabil ist, bevor der Chip startet. Hier gibt der Hersteller Werte vor (zum Beispiel 10 kΩ und 1 µF bei einigen WLAN-Modulen). Ein zu großer Kondensator verlangsamt den Reset-Anstieg und kann mit dem Debugger kollidieren; Werte deshalb aus dem Datenblatt übernehmen. Bei unsicherer Versorgung (langsamer Anstieg, Spannungseinbrüche) hilft ein externer Spannungswächter (Reset-IC).

## Boot-Pins und Strapping-Pins
Boot-Pins (auch Strapping-Pins) legen beim Start eines Mikrocontrollers fest, woher er sein Programm lädt: aus dem internen Flash, aus einem Bootloader im ROM (zum Beispiel für Programmierung über UART oder USB) oder aus externem Speicher. Der Pegel wird nur im Moment des Resets gelesen, danach ist der Pin oft normal nutzbar.

Regeln für die Beschaltung:
- Jeden Boot-Pin mit einem definierten Pegel versehen, typisch 10 kΩ nach Masse oder VDD, je nach gewünschtem Normalstart. Nie offen lassen.
- Für den Bootloader-Modus einen Taster oder Jumper vorsehen, der den Pin gegen den Widerstand umschaltet.
- Wird ein Strapping-Pin später als normaler I/O genutzt, darf die angeschlossene Schaltung den Startpegel nicht verfälschen (etwa eine LED mit Vorwiderstand nach Masse oder ein Pull-up eines Sensors).

Beispiele: Bei vielen STM32 wählt BOOT0 auf Masse den Start aus dem Flash. Beim ESP32 startet GPIO0 auf Low den Download-Modus. Beim RP2040 aktiviert ein auf Low gezogener Flash-Chip-Select beim Start den USB-Bootloader. Die genaue Logik steht im Datenblatt und unterscheidet sich zwischen Familien.

## Quarz und Lastkapazitäten berechnen
Ein Quarz am Mikrocontroller schwingt nur auf seiner Nennfrequenz, wenn er die im Quarzdatenblatt angegebene Lastkapazität CL sieht. Die beiden Kondensatoren C1 und C2 von den Quarzanschlüssen nach Masse liegen aus Sicht des Quarzes in Reihe, dazu kommt die Streukapazität von Leiterbahnen und Controller-Pins (Cstray, typisch 2 pF bis 5 pF).

Formel: CL = (C1 × C2) / (C1 + C2) + Cstray. Bei C1 = C2 ergibt sich C1 = C2 = 2 × (CL − Cstray).

Rechenbeispiel: Quarz mit CL = 12 pF, angenommene Streukapazität 4 pF. Dann C1 = C2 = 2 × (12 pF − 4 pF) = 16 pF, gewählt wird der nächste Normwert 15 pF oder 18 pF. Ein häufiger Fehler ist, einfach CL als Wert für beide Kondensatoren einzusetzen; dann schwingt der Quarz etwas zu hoch.

Layout-Regeln: Quarz und Kondensatoren direkt an die Oszillator-Pins, Leiterbahnen kurz und gleich lang, darunter durchgehende Masse, keine anderen Signale unter oder neben dem Quarz. NP0/C0G-Kondensatoren verwenden. Für 32,768-kHz-Uhrenquarze die sehr kleinen CL-Werte (oft 6 pF bis 12,5 pF) und den zulässigen Quarz-ESR des Controllers beachten.

## Entscheidung: Quarz, Resonator oder interner Oszillator?
Die Wahl der Taktquelle für einen Mikrocontroller richtet sich nach der benötigten Genauigkeit. Empfehlung: interner RC-Oszillator, solange keine genaue Zeitbasis gebraucht wird; externer Quarz, sobald USB, CAN, Ethernet oder eine genaue Uhr im Spiel sind.

Begründung: Interne RC-Oszillatoren sind ab Werk bei Raumtemperatur auf etwa ±1 % abgeglichen, driften aber mit Temperatur und Spannung, über den vollen Temperaturbereich oft auf ±2 % bis ±3 % (Datenblatt prüfen). Für UART bis 115200 Baud reicht das meist, bei weiten Temperaturbereichen knapp. USB Full-Speed verlangt etwa ±0,25 %, CAN je nach Bit-Timing höchstens etwa 0,5 % bis 1,5 % (bei 500 kbit/s und mehr praktisch immer Quarz), Ethernet ±50 ppm. Ein Quarz liegt typisch bei ±10 ppm bis ±50 ppm.

Alternativen:
- Keramikresonator: billiger, ungefähr ±0,5 %, reicht für UART, nicht für USB.
- Quarzoszillator (aktiv, mit eigener Versorgung): kein Abgleich der Lastkapazität nötig, robuster, aber teurer und stromhungriger.
- USB ohne Quarz: manche Controller gleichen ihren internen Oszillator über die USB-Start-of-Frame-Pakete nach (Clock Recovery); nur nutzen, wenn das Datenblatt es ausdrücklich unterstützt.

Risiken: Ein Quarz mit falschen Lastkondensatoren schwingt ungenau oder startet bei Kälte nicht. Für den 32,768-kHz-Uhrenquarz ist eine hohe Treiberstärke des Controllers bei kleinem Quarz oft unpassend; Herstellerhinweise zur Quarzauswahl beachten.

## SWD- und JTAG-Debugstecker
Der Debugstecker eines Mikrocontrollers dient zum Programmieren und zum Debuggen im laufenden Betrieb. Bei ARM-Cortex-M ist SWD (Serial Wire Debug) üblich und braucht nur zwei Signale: SWDIO und SWCLK. Dazu kommen Masse, eine Referenzspannung (VTref, damit der Programmer seine Pegel anpasst), sinnvollerweise NRST und optional SWO für Trace-Ausgaben.

Verbreitete Stecker:
- 10-poliger Cortex-Debugstecker im Raster 1,27 mm: kompakt, von vielen Programmern direkt unterstützt, enthält SWD und JTAG.
- 20-poliger JTAG-Stecker im Raster 2,54 mm: groß, aber robust, in älteren Werkzeugen verbreitet.
- Steckerlose Nadeladapter (Pads auf der Platine, Kabel mit Federkontakten): spart Bauteil und Kosten, braucht aber passende Löcher und Pads.
- Eigene Stiftleiste mit 2,54 mm für Bastelaufbauten.

Regeln: VTref auf die Controller-Versorgung legen, nicht an eine Versorgung, die der Programmer speisen soll. Die Leitungen kurz halten und nicht unter Schaltreglern führen. Viele Controller haben interne Pull-ups an SWDIO; ein externer Pull-up von 10 kΩ bis 100 kΩ schadet selten, ist aber nur nötig, wenn das Datenblatt es empfiehlt. Debug-Pins im Programm nicht umkonfigurieren, sonst ist der Chip nur noch über einen Reset-Trick erreichbar.

## Pull-up- und Pull-down-Widerstände
Pull-up- und Pull-down-Widerstände geben einem Eingang einen definierten Ruhepegel, wenn die treibende Quelle hochohmig ist. Typische Fälle am Mikrocontroller sind Taster, Open-Drain-Ausgänge (I2C, Interrupt-Leitungen von Sensoren), Chip-Select-Leitungen, Enable-Eingänge von Treibern und die Gates von MOSFETs.

Faustwerte:
- Taster und langsame Signale: 10 kΩ bis 100 kΩ. Kleinere Werte sind störfester, größere sparen Strom.
- Chip-Select von SPI-Bausteinen: 10 kΩ nach VDD, damit der Baustein beim Start und während der Programmierung deaktiviert ist.
- MOSFET-Gate am Mikrocontroller-Pin: 10 kΩ bis 100 kΩ nach Source, damit der Transistor im Reset sicher aus ist.
- Enable-Eingänge von Leistungsstufen: definierten Aus-Zustand per Widerstand erzwingen.

Interne Pull-ups des Controllers (typisch 30 kΩ bis 50 kΩ) reichen für Taster, sind aber erst nach dem Start der Software aktiv und streuen stark. Alles, was schon während Reset und Bootvorgang einen sicheren Zustand braucht, bekommt einen externen Widerstand. Das gilt besonders für Motoren, Heizungen und Relais.

## Entscheidung: Was tun mit unbenutzten Pins?
Unbenutzte Pins eines Mikrocontrollers dürfen als Eingang nicht offen schweben. Ein offener CMOS-Eingang nimmt zufällige Pegel an; liegt er im Bereich der Schaltschwelle, leiten beide Eingangstransistoren gleichzeitig, das kostet Strom und kann Störungen verursachen.

Empfehlung: Unbenutzte Pins auf der Platine unbeschaltet lassen und in der Software als Analogeingang konfigurieren oder mit internem Pull-down beziehungsweise Pull-up versehen. Analogmodus schaltet bei vielen Controllern den digitalen Eingangspuffer ab und ist die stromsparendste Lösung.

Alternativen:
- Als Ausgang mit Low-Pegel konfigurieren: sicher, aber nur, wenn der Pin nirgendwo angeschlossen ist.
- Externer Widerstand (10 kΩ bis 100 kΩ) nach Masse: sinnvoll, wenn der Zustand schon vor dem Softwarestart definiert sein muss.
- Pins auf Testpads führen: erleichtert spätere Erweiterungen und Fehlersuche.

Risiko: Unbenutzte Pins direkt ohne Widerstand auf Masse oder VDD zu legen ist gefährlich. Konfiguriert die Software den Pin versehentlich als Ausgang mit dem Gegenpegel, entsteht ein Kurzschluss, der den Pin zerstören kann. Ausnahme: Pins, die das Datenblatt ausdrücklich fest verbunden haben will.

## Typische Fehler bei der Mikrocontroller-Beschaltung
Typische Fehler bei der Beschaltung eines Mikrocontrollers, die immer wieder zu nicht startenden oder instabilen Platinen führen:

- VDDA oder einzelne VDD-Pins nicht angeschlossen, weil der ADC nicht gebraucht wird.
- Entkopplungskondensatoren weit weg vom Pin oder nur ein einziger Kondensator für alle Pins.
- Lastkondensatoren des Quarzes gleich CL gesetzt statt nach der Formel C = 2 × (CL − Cstray) berechnet.
- Lange oder durchgeschleifte Leiterbahnen am Quarz, Signale unter dem Quarz.
- Boot-Pin offen gelassen, der Controller startet dann zufällig im Bootloader.
- Strapping-Pin durch eine angeschlossene LED oder einen Sensor beim Start falsch gezogen.
- Reset-Pin nicht auf den Debugstecker geführt; ein abgestürzter Controller ist dann schlecht erreichbar.
- VCAP-Kondensator mit falschem Wert oder zu hohem ESR, der interne Regler schwingt.
- Freiliegendes Masse-Pad (Exposed Pad) eines QFN nicht verlötet oder ohne Durchkontaktierungen.
- Debug-Pins in der Firmware als GPIO umkonfiguriert.
- MOSFET-Gates ohne Pull-down, Motoren laufen beim Einschalten kurz an.

Vor der Fertigung lohnt ein Abgleich mit dem Hardware-Applikationsdokument des Herstellers, das die Pflichtbeschaltung meist kompakt zusammenfasst.

```quiz
F: Welche Entkopplung gibst du einem Mikrocontroller mit vier VDD-Pins, und warum?
E: 100 nf|100nf|0,1 µf|0,1 uf|100n ; je |jede|pro |vier|4 x|4x|4 ×|alle
F: Ein Quarz hat CL = 12 pF, die Streukapazität wird auf 4 pF geschätzt. Welche Lastkondensatoren wählst du?
E: 16 pf|16pf|16 p|15 pf|15pf|18 pf|18pf
F: Wie beschaltest du einen aktiv-low Reset-Pin eines Mikrocontrollers?
E: 100 nf|100nf|0,1 µf|0,1 uf|100n|kondensator|kapazität ; masse|gnd|vss
F: Was nimmst du als Taktquelle, wenn der Controller USB oder CAN bedienen soll, und warum?
E: quarz ; genau|toleranz|ppm|abweich|präzis|0,25|stabil|drift
F: Was machst du mit unbenutzten Pins eines Mikrocontrollers, und warum nicht direkt auf Masse legen?
E: analog|pull-down|pull down|pulldown|pull-up|pull up|pullup ; kurzschluss|kurzgeschlossen|ausgang
F: Welche Signale gehören mindestens auf einen SWD-Debugstecker?
E: swdio ; swclk ; gnd|masse|vss|ground
F: Warum darf ein Boot-Pin nicht offen bleiben?
E: pegel|zufällig|undefiniert|unbestimmt|schweb|bootloader|falsch
```
