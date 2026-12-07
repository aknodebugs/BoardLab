---
id: schnittstellen
titel: Serielle Schnittstellen (I2C, SPI, UART, CAN, RS-485)
stand: 1
---
# Serielle Schnittstellen (I2C, SPI, UART, CAN, RS-485)

## I2C-Grundlagen
I2C ist ein Zweidraht-Bus für kurze Strecken auf der Platine, mit einer Taktleitung (SCL) und einer Datenleitung (SDA). Beide Leitungen sind Open-Drain: Die Teilnehmer ziehen die Leitung nur aktiv auf Low, den High-Pegel stellen Pull-up-Widerstände her. Deshalb funktioniert ein I2C-Bus ohne Pull-ups nicht.

Übliche Geschwindigkeiten:
- Standard Mode: 100 kHz, maximale Anstiegszeit 1000 ns.
- Fast Mode: 400 kHz, maximale Anstiegszeit 300 ns.
- Fast Mode Plus: 1 MHz, maximale Anstiegszeit 120 ns, mit stärkeren Treibern (20 mA).

Die Buskapazität (Summe aus Leiterbahnen, Kabeln und allen Pin-Kapazitäten) darf im Standard und Fast Mode höchstens 400 pF betragen. Jeder Baustein bringt typisch 5 pF bis 10 pF je Pin mit, eine Leiterbahn auf FR4 grob 0,5 pF bis 1 pF je Zentimeter. Jeder Teilnehmer braucht eine eindeutige Adresse; vor dem Entwurf prüfen, ob zwei Sensoren dieselbe feste Adresse haben. Pegelwandlung zwischen 3,3 V und 5 V gelingt mit je einem MOSFET pro Leitung oder einem dafür gebauten Pegelwandler-IC.

## I2C-Pull-up berechnen
Der Pull-up-Widerstand für einen I2C-Bus liegt zwischen einem Mindest- und einem Höchstwert. Der Mindestwert folgt aus dem zulässigen Low-Strom der Treiber, der Höchstwert aus der erlaubten Anstiegszeit bei der vorhandenen Buskapazität.

Mindestwert: Rmin = (VDD − VOL) / IOL. Mit VDD = 3,3 V, VOL = 0,4 V und IOL = 3 mA ergibt sich Rmin = 2,9 V / 3 mA ≈ 970 Ω.

Höchstwert: Rmax = tr / (0,8473 × Cb). Der Faktor 0,8473 beschreibt den Anstieg von 30 % auf 70 % der Versorgung bei einer RC-Kurve.

Rechenbeispiele bei Cb = 100 pF:
- Fast Mode (tr = 300 ns): Rmax = 300 ns / (0,8473 × 100 pF) ≈ 3,5 kΩ.
- Standard Mode (tr = 1000 ns): Rmax ≈ 11,8 kΩ.

Gewählt wird ein Normwert dazwischen, mit Abstand zu beiden Grenzen: für Fast Mode bei 100 pF etwa 2,2 kΩ, für Standard Mode 4,7 kΩ. Bei 200 pF halbiert sich Rmax, dann sind für 400 kHz eher 1,5 kΩ nötig. Die Buskapazität ist meist nur geschätzt; im Zweifel die Anstiegszeit mit dem Oszilloskop messen.

## Entscheidung: Welcher I2C-Pull-up-Wert?
Die Wahl des I2C-Pull-up-Widerstands ist ein Kompromiss zwischen Geschwindigkeit und Stromverbrauch. Empfehlung: 4,7 kΩ bei 100 kHz, 2,2 kΩ bei 400 kHz, jeweils für 3,3 V und einen Bus mit wenigen Teilnehmern auf einer Platine.

Begründung: Kleinere Widerstände laden die Buskapazität schneller und machen die Flanken steiler, erhöhen aber den Strom bei Low-Pegel. Größere Widerstände sparen Strom, verschleifen aber die Flanken, bis Bits falsch gelesen werden.

Alternativen und Sonderfälle:
- Batteriebetrieb mit wenig Verkehr: 10 kΩ bei 100 kHz, wenn die Kapazität klein ist.
- Langer Bus oder viele Teilnehmer: kleineren Widerstand nach der Formel bestimmen, gegebenenfalls einen I2C-Puffer einsetzen.
- Interne Pull-ups des Controllers (30 kΩ bis 50 kΩ) sind für I2C fast immer zu groß.

Risiken: Pull-ups auf mehreren Modulen liegen parallel. Drei Breakout-Module mit je 4,7 kΩ ergeben zusammen etwa 1,6 kΩ; bei 5 V und 3 mA liegt der Mindestwert schon bei rund 1,5 kΩ, mit einem vierten Modul oder 2,2-kΩ-Modulen wird er unterschritten. Daher nur einen Satz Pull-ups pro Bus vorsehen und die auf Modulen überzählige abschalten.

## SPI
SPI ist ein schneller, synchroner Bus mit getrennten Leitungen für Takt (SCK), Daten vom Master zum Slave (MOSI, auch SDO/COPI), Daten zurück (MISO, auch SDI/CIPO) und je Slave einer Chip-Select-Leitung (CS, meist aktiv-low). Die Ausgänge sind Push-Pull, Pull-ups für die Datenleitungen sind deshalb nicht nötig. Typische Taktraten liegen zwischen 1 MHz und 50 MHz, je nach Baustein.

Hinweise für den Entwurf:
- Jede CS-Leitung bekommt einen Pull-up von 10 kΩ, damit der Slave während Reset und Programmierung inaktiv bleibt.
- Den SPI-Modus (Taktpolarität und Phase, Modus 0 bis 3) jedes Slaves im Datenblatt prüfen.
- MISO von Slaves, die ihren Ausgang bei inaktivem CS nicht hochohmig schalten, braucht einen Puffer oder eigenen Bus.
- Bei Taktraten über etwa 20 MHz oder Leitungen über 10 cm einen Serienwiderstand von 22 Ω bis 47 Ω direkt am Treiberausgang von SCK und MOSI vorsehen. Er dämpft Überschwinger durch Reflexionen.

SPI ist für die Platine gedacht. Über Kabel funktioniert es nur bei niedrigen Taktraten und kurzen Strecken von wenigen Dezimetern zuverlässig.

## UART
UART ist eine asynchrone serielle Schnittstelle mit einer Sendeleitung (TX) und einer Empfangsleitung (RX), ohne gemeinsamen Takt. Sender und Empfänger müssen sich vorher auf die Baudrate einigen, verbreitet sind 9600, 115200 und bis zu einigen Mbit/s. Die Taktabweichung zwischen beiden Seiten sollte zusammen unter etwa 2 % liegen.

Hinweise für den Entwurf:
- TX des einen Teilnehmers gehört an RX des anderen. Die Bezeichnung im Schaltplan aus Sicht des jeweiligen Bausteins eindeutig vergeben, etwa "MCU_TX" statt nur "TX".
- Die RX-Leitung eines Controllers mit einem Pull-up (10 kΩ bis 100 kΩ) versehen, wenn sie offen bleiben kann, sonst erzeugt Rauschen falsche Zeichen.
- Optional Flusskontrolle mit RTS und CTS für hohe Datenraten.
- Pegel: Mikrocontroller arbeiten mit Logikpegeln (3,3 V oder 5 V). Die klassische RS-232-Schnittstelle nutzt invertierte Pegel von etwa ±5 V bis ±12 V und braucht einen Treiber-IC.

Auf der Platine und über kurze Kabel bis etwa 1 m bei Logikpegeln ist UART unkritisch. Für längere Strecken wird UART auf RS-485 oder RS-232 umgesetzt.

## CAN-Bus: Terminierung und Transceiver
CAN ist ein differenzieller Feldbus für Fahrzeuge und Industrie mit zwei Leitungen, CANH und CANL. Der Mikrocontroller enthält den CAN-Controller und gibt TX und RX als Logiksignal aus; ein CAN-Transceiver setzt diese auf die Busleitungen um. Bekannte Transceiver sind zum Beispiel TJA1051 oder MCP2562. Viele CAN-Transceiver brauchen 5 V Versorgung; für einen 3,3-V-Controller eine Variante mit eigenem Logikpegel-Pin (VIO) wählen.

Terminierung: Ein CAN-Bus bekommt an beiden physischen Enden je einen 120-Ω-Widerstand zwischen CANH und CANL, nicht an jedem Teilnehmer. Ohne Strom gemessen ergeben sich zwischen CANH und CANL dann etwa 60 Ω. Eine Variante ist die Split-Terminierung: zwei 60-Ω-Widerstände in Reihe, ihr Mittelpunkt über etwa 4,7 nF nach Masse. Sie verbessert das EMV-Verhalten.

Weitere Regeln:
- Verdrillte Zweidrahtleitung mit etwa 120 Ω Wellenwiderstand verwenden.
- Stichleitungen zu den Teilnehmern kurz halten, bei 1 Mbit/s unter etwa 30 cm.
- Auf der Platine CANH und CANL als eng gekoppeltes Paar führen.
- ESD-Schutzdiode für CAN nahe am Stecker vorsehen.
- Richtwerte für die Buslänge: 1 Mbit/s bis etwa 40 m, 500 kbit/s bis etwa 100 m, 125 kbit/s bis etwa 500 m.

## RS-485
RS-485 ist eine differenzielle Schnittstelle für lange Leitungen und mehrere Teilnehmer, oft für UART-Daten und Protokolle wie Modbus. Die Leitungen heißen A und B; ein Transceiver setzt die Logiksignale um. Im verbreiteten Halbduplex-Betrieb teilen sich alle Teilnehmer ein Leitungspaar, der Controller schaltet den Sender über DE (Driver Enable) und den Empfänger über /RE ein.

Regeln für den Entwurf:
- An beiden Enden des Busses je 120 Ω zwischen A und B, nicht an jedem Teilnehmer.
- Fail-safe-Vorspannung: Ein Pull-up an A und ein Pull-down an B (an einer Stelle im Bus, typisch 560 Ω bis 1 kΩ, nach Datenblatt des Transceivers) sorgen dafür, dass ein ruhender Bus einen definierten Pegel hat. Viele moderne Transceiver haben einen eingebauten Fail-safe.
- DE und /RE werden oft zusammengelegt und von einem Pin gesteuert; dieser Pin braucht einen Pull-down, damit der Sender im Reset aus ist.
- Verdrillte Leitung, Masse mitführen, ESD- und Überspannungsschutz am Stecker.

Richtwert für die Reichweite: bis etwa 1200 m bei 100 kbit/s. Als Faustregel gilt Datenrate in bit/s mal Länge in m unter etwa 10^8, also bei 1 Mbit/s rund 100 m. Die Bezeichnung von A und B ist zwischen Herstellern nicht einheitlich; bei Problemen zuerst vertauschte Adern prüfen.

## Entscheidung: Welche Schnittstelle für welche Strecke?
Die Wahl der Schnittstelle hängt vor allem von Leitungslänge, Störumgebung und Teilnehmerzahl ab. Empfehlung:

- Auf derselben Platine, langsame Sensoren: I2C. Wenige Leitungen, viele Teilnehmer, bis 400 kHz problemlos.
- Auf derselben Platine, hohe Datenrate (Displays, Speicher, ADC): SPI.
- Zwischen zwei Geräten, kurze Strecke: UART mit Logikpegel bis etwa 1 m, darüber RS-232 oder RS-485; zum PC über einen USB-UART-Wandler.
- Mehrere Geräte über Meter bis hunderte Meter in Industrieumgebung: RS-485.
- Mehrere gleichberechtigte Steuergeräte mit Fehlererkennung und Priorität, Fahrzeug oder Maschine: CAN.

Begründung: I2C und SPI sind unsymmetrische Signale ohne Störabstand für Kabel; schon wenige Dezimeter Kabel in der Nähe von Motoren können zu Fehlern führen. RS-485 und CAN arbeiten differenziell und unterdrücken Gleichtaktstörungen.

Alternativen: I2C lässt sich mit speziellen Pufferbausteinen über einige Meter verlängern, das bleibt aber eine Notlösung. Risiken: Bei Verbindungen zwischen Geräten mit getrennter Versorgung können Masseverschiebungen auftreten; dann ist eine galvanische Trennung (isolierter Transceiver) sinnvoll.

## Leitungslängen und Verlegung von Busleitungen
Leitungslängen und Verlegung bestimmen bei seriellen Schnittstellen, ob Reflexionen und Übersprechen zum Problem werden. Faustregel: Eine Leitung gilt als elektrisch lang, wenn ihre Länge größer ist als etwa ein Sechstel der Strecke, die das Signal während der Flankenzeit zurücklegt. Auf FR4 läuft ein Signal etwa 15 cm pro Nanosekunde. Bei 1 ns Flankenzeit ist eine Leiterbahn ab etwa 2,5 cm schon "lang", unabhängig von der Taktfrequenz.

Regeln für die Platine:
- Leiterbahnen in BoardLab nur mit 0°, 45° und 90° Richtung führen; Richtungswechsel als zwei 45°-Knicke statt einem 90°-Knick.
- Busleitungen über durchgehender Massefläche führen, keine Schlitze darunter.
- Takt- und Datenleitungen von SPI nicht parallel zu Schaltregler-Knoten oder Motorleitungen.
- Differenzielle Paare (CAN, RS-485) eng nebeneinander und gleich lang führen.
- Abschlusswiderstände direkt am Stecker beziehungsweise am Transceiver platzieren.

Für Kabel: I2C und SPI nur wenige Dezimeter, UART mit Logikpegel etwa 1 m, RS-232 rund 15 m, CAN und RS-485 je nach Datenrate bis mehrere hundert Meter.

## Typische Fehler bei seriellen Schnittstellen
Typische Fehler bei I2C, SPI, UART, CAN und RS-485, die in der Praxis am häufigsten auftreten:

- I2C ohne Pull-ups oder mit zu großen Widerständen, die Flanken sind zu langsam.
- Mehrere Module mit eigenen Pull-ups parallel, der Gesamtwiderstand ist zu klein.
- Zwei I2C-Bausteine mit derselben festen Adresse am selben Bus.
- UART-Leitungen TX an TX und RX an RX verbunden.
- SPI-Chip-Select ohne Pull-up; der Baustein reagiert beim Start auf zufällige Signale.
- CAN- oder RS-485-Terminierung an jedem Teilnehmer statt nur an den beiden Enden. Gemessen sind es dann deutlich weniger als 60 Ω.
- Terminierung ganz vergessen; bei kurzen Testkabeln geht es, im Feld nicht mehr.
- RS-485 ohne Fail-safe-Vorspannung, der ruhende Bus erzeugt falsche Zeichen.
- DE-Pin ohne Pull-down, der Sender blockiert den Bus während des Resets.
- I2C oder SPI über längere Kabel neben Motorleitungen geführt.
- Fehlender ESD-Schutz an Steckern nach außen.

```quiz
F: Wie groß darf ein I2C-Pull-up im Fast Mode höchstens sein, wenn die Buskapazität 100 pF beträgt?
E: 3,5|3.5|3500|3540|3k5
F: Welchen I2C-Pull-up nimmst du für 400 kHz bei 3,3 V und wenigen Teilnehmern, und warum?
E: 2,2|2.2|2k2|2200 ; anstieg|flanke|schnell|300 ns|kompromiss|strom|grenze
F: Wo und mit welchem Wert terminierst du einen CAN-Bus?
E: 120 ; ende|enden
F: Welchen Widerstand misst du ohne Versorgung zwischen CANH und CANL bei korrekt terminiertem Bus?
E: 60
F: Wozu dient die Fail-safe-Vorspannung bei RS-485?
E: ruhe|definiert|leerlauf|kein sender|inaktiv|pegel|zustand|falsch
F: Welche Schnittstelle wählst du für mehrere Geräte über 200 m Leitung in einer Maschinenhalle, und warum?
E: rs-485|rs485|rs 485|can ; differenz|gleichtakt|stör|symmetr
F: Wie hoch ist die maximale Buskapazität im I2C Standard und Fast Mode?
E: 400 pf|400pf|400
```
