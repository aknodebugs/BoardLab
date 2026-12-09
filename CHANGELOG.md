# Änderungen

Jede Version steht hier unter „## <Version>". Der Abschnitt wird beim Veröffentlichen (`npm run release -- <Version>`)
zum Text des Releases auf GitHub – und erscheint so im Update-Fenster der installierten BoardLab-Anwendungen.

## 0.7.1

### Neu
- **Echte 3D-Modelle für EasyEDA-Projekte:** In der Ansicht lädt „Echte Modelle von EasyEDA laden“ zu jedem Bauteil mit LCSC-Nummer das 3D-Modell aus der EasyEDA-Bibliothek (Internet nötig, einmal geladene Modelle bleiben zwischengespeichert). Das Modell wird nur übernommen, wenn die Pads des Bibliotheks-Footprints zum Bauteil passen – auch um 90° gedreht –, und über die Padmitte ausgerichtet. Die Zuordnung wird im Projekt gespeichert. Die Modellkennungen aus EasyEDA Pro selbst kennt der Modellserver nicht, daher der Weg über die LCSC-Nummer.
- **Verlustleistung automatisch vorbelegt:** Die Bauteilliste im Schritt Strom & Wärme ist aus der Schaltung gefüllt und je Zeile nach Herkunft gekennzeichnet – Simulation (falls gelaufen), berechnet oder typisch, alles als geschätzt markiert. Gerechnet wird Linearregler (Uein − Uaus) · I, Schaltregler/Netzteil Paus · (1/η − 1), Widerstand U²/R bei bekannten Spannungen sonst I²·R, LED und Diode Uf · I, MOSFET I² · Rds(on) (heiß, × 1,5). Spannungen kommen aus der Spannungsverfolgung, Ströme aus den Stromvorgaben je Netz in den Regeln; der LED-Strom aus dem Vorwiderstand. Wo Strom oder Spannung fehlen oder ein Bauteil an einem Stecker ohne Lastvorgabe hängt, bleibt der Wert „offen“ mit Grund. Ein eigener Eintrag gilt vor dem geschätzten und bleibt gespeichert; „auf berechnet zurücksetzen“ je Zeile oder für alle. Je Zeile umschaltbar zwischen W und A – BoardLab rechnet über Spannung, Widerstand oder Uf in W um und zeigt beides. Liegt ein Wert über der Grenze aus den Datenblattwerten (Ptot, Nennleistung des Widerstands, RθJA · (Tj,max − Tamb)), erscheint eine Warnung.
- **Strom & Wärme in einem Schritt:** Thermik und Strom sind zu einem Schritt „Strom & Wärme“ (Ströme, Verluste, Erwärmung) zusammengelegt; die Schritte danach rücken eine Nummer vor. Alte Sitzungen, Befehle und Hilfe-Verweise auf Thermik oder Strom landen dort in der passenden Ansicht. Eine Liste „Was fließt wo“ nimmt alles auf: je Bauteil W oder A, je Pin Quelle (V) oder Last (A). Eine Angabe speist beides – der Strom eines Bauteils wird Last in seinem Versorgungsnetz (bei Schaltreglern Eingangsstrom Uaus · I / (η · Uein)), seine Leistung geht in die Wärmerechnung; Ströme aus P/U oder typischen Werten sind als „geschätzt“ markiert. Ein Pad in der Ansicht anklicken öffnet dieselbe Auswahl (Quelle V / Last A / Bauteil-Leistung W oder A / offen). Gerechnet werden alle Netze mit Quelle und Last auf einmal, die Kupferwärme (I²R) fließt standardmäßig in die Wärme ein. Umschalter Ströme / Wärme / Beides; Bahnen je Netz nach A/mm², A oder Spannungsabfall gefärbt, mit Legende; Lagenwahl einschließlich Innenlagen. Mit der Maus über einer Bahn: Netz, Strom, Stromdichte, Breite und IPC-2221-Belastbarkeit bei 10 K samt geschätzter Erwärmung; ein Klick hebt das Netz hervor. Die Tabelle zeigt je Netz Strom, größten Abfall und Kupferverlust sowie die am stärksten belasteten Bahnen. Gespeicherte Projekte bleiben lesbar (Leistungen und Pinvorgaben im bisherigen Format).

### Behoben
- **Stückliste: nicht alle Preise erkannt:** Teile, die weder im JLC-Sortiment noch in der Preistabelle stehen (typisch: Extended-Teile), blieben ohne Preis, bis man „bei LCSC online abfragen“ klickte – und einige auch danach, weil der LCSC-Katalog sie nicht liefert und sie dann sogar als „unbekannt bei LCSC“ galten. Jetzt fragt die Stückliste beim Öffnen selbst: zuerst JLCPCB (JLC-Staffel, Lager, Klasse), gebündelt und Nummer für Nummer mit Pause, eine Woche zwischengespeichert; LCSC nur noch für den Rest. Ein Teil, das JLCPCB führt, gilt nie als unbekannt. Bleibt eine Position ohne Preis, steht der Grund in der Zeile. Ohne JLC-Sortiment gilt die Klasse aus dem Import („JLCPCB Part Class“ von EasyEDA) statt „unbekannt“. Beim EasyEDA-Pro-Projekt mit 135 Bauteilen: vorher 25 von 45 Positionen mit Preis, jetzt 45 von 45.
- **EasyEDA-Import: nicht bestückte Teile:** Was in EasyEDA am Bauteil mit „Add into BOM: no“ aus der Stückliste genommen ist, gilt jetzt als nicht bestückt – es fehlt in Stückliste, Bestückungsdaten und in der 3D-Ansicht der fertigen Platine (nur Pads und Bohrungen bleiben). Bisher wurde nur die Angabe am Bauteiltyp gelesen.
- **EasyEDA-Import: 3D-Körper:** Kleine Gehäuse wie SOT-23 saßen schief über den Pads (ungleich lange Beine) oder wurden als QFN ohne Beine gezeigt, weil die EasyEDA-Kontur die Pin-1-Markierung enthält. Jetzt gelten die Maße aus dem Footprint-Namen, mittig über den Pads. WiFi-Module erscheinen als Modul mit Abschirmblech, Tantal-Gehäuse (CASE-A…E) als Tantal, USB-Buchsen nicht mehr 7 mm hoch. Auf dem Bauteil steht die Teilenummer statt der chinesischen LCSC-Beschreibung.
- **Lokale KI einrichten:** Der rund 2 GB große Ollama-Installer wird nach einem Verbindungsabbruch fortgesetzt statt neu begonnen, und am Ende wird die Größe geprüft. Die Signaturprüfung darf jetzt bis zu 10 Minuten dauern (Windows und der Virenscanner lesen dafür die ganze Datei); vorher brach sie nach 15 Sekunden ab und meldete fälschlich „nicht signiert“. Scheitert die automatische Installation, zeigt BoardLab den Weg über ollama.com/download – ein von Hand installiertes Ollama wird erkannt.
- **Update-Suche:** bleibt nicht mehr endlos bei „Suche nach Updates …“ stehen, wenn der Zugangsschlüssel nicht gelesen werden kann.

## 0.7.0

Weniger Warten, sichereres Speichern, ehrlichere Entwürfe.

### Neu
- **EasyEDA-Pro-Ordnerprojekte (`.eprj3`):** BoardLab öffnet die `.eprj3` direkt aus dem Projektordner und liest die Platine aus dem Unterordner `pcb` (`.epcb2`). Einzelne `.epcb2`-Dateien und der ganze Projektordner als Zip lassen sich ebenfalls öffnen. Der Schaltplan wird – wie bei `.epro2` – noch nicht übernommen.
- **Verlegen im Hintergrund:** „Alle Netze verlegen“, „verlegen“ je Netz und „Lagen übernehmen + neu verlegen“ rechnen jetzt im Hintergrund; die Oberfläche friert nicht mehr ein. Ein Fenster zeigt Schritt, Netz, Durchgang und den bisher besten Durchgang. **Abbrechen** (auch Esc) lässt die Platine unverändert. **Stoppen und behalten** übernimmt den besten Zwischenstand, sobald es einen gibt. Die Platine ist während der Rechnung gesperrt; Hilfe, Befehlspalette, Rechner und Assistent bleiben bedienbar. Wer das Layout verlässt, bricht die Rechnung ab – die Platine bleibt unverändert, eine Meldung weist darauf hin. Gemessen: Demo-Platine ohne Bahnen, 23 Netze, 2 Durchgänge, 3,3 s, danach keine Regelverletzung.
- **Strg+S speichert direkt:** Ein geöffnetes oder einmal gespeichertes `.boardlab`-Projekt wird ohne Dialog in seine Datei geschrieben. Der Tooltip am Speichern-Knopf zeigt, wohin. **Speichern unter …** (Strg+Umschalt+S, in der Kopfzeile und in der Seitenleiste von Schaltplan und Layout) wählt einen neuen Ort; danach speichert Strg+S dorthin.
- **Sicher auch auf langsamen Laufwerken:** Geschrieben wird wie bisher erst in eine Zwischendatei, jetzt zusätzlich auf den Datenträger gezwungen und dann getauscht. Bricht Netz oder Strom mittendrin ab, bleibt die alte Datei heil; liegengebliebene Zwischendateien räumt das nächste Speichern weg. Dauert das Schreiben, steht neben dem Knopf „Speichert …“; ein weiteres Strg+S wird vorgemerkt und danach nachgeholt. Hängt das Laufwerk, sichert „Speichern unter …“ sofort an einen anderen Ort.
- **Sperrdatei für Netzlaufwerke:** Neben einem geöffneten Projekt liegt eine kleine `.~<Dateiname>.lock` mit Rechner, Benutzer und Zeit; sie wird beim Speichern und stündlich aufgefrischt und beim Schließen entfernt. Ist dasselbe Projekt schon auf einem anderen Rechner offen, erscheint ein Hinweis. Strg+S fragt dann nach, „Speichern unter …“ schlägt den bisherigen Namen mit „(Kopie)“ vor und fragt, bevor es eine anderswo geöffnete Datei überschreibt. Eine fremde Sperre wird nie gelöscht. Liegengebliebene Sperren übernimmt BoardLab auf demselben Rechner sofort, von anderen Rechnern nach 24 Stunden ohne Lebenszeichen.
- **Assistent und Dateibezug:** Ersetzt der Assistent das Projekt durch ein neues, gehört die bisherige Datei nicht mehr dazu – Strg+S fragt dann nach dem Ort, statt die alte Datei zu überschreiben. Strg+Z zurück zum alten Projekt stellt auch den Dateibezug wieder her.
- **Projektformat mit Versionierung:** Projektdateien tragen die App-Version mit (Feld `app`), und das Laden kann ältere Formate Schritt für Schritt umstellen. Dateien aus einer neueren BoardLab-Version und beschädigte Dateien melden einen verständlichen deutschen Fehler.

### Gehäuse zum Drucken
- **Neuer Schritt „Gehäuse"** nach „Ansicht": Unterschale und Deckel werden aus Umriss (auch rund oder frei geformt), Befestigungslöchern und Bauteilhöhen abgeleitet. Links die Merkmale, in der Mitte das Gehäuse geschlossen, offen oder durchsichtig mit Platine, rechts Einstellungen, Prüfungen und Stückliste. Gerechnet wird im Hintergrund mit einem echten Volumenmodell (manifold-3d, Apache-2.0); die Demo-Platine braucht rund 0,2 s.
- **Startwerte mit Herkunft:** Wand 2,25 mm (5 Linien à 0,45 mm), Boden und Deckel 2 mm, 0,5 mm Spiel. Gewindeeinsätze aus der Maßtabelle von CNC Kitchen (M2, M2,5, M3, M3 kurz); Ruthex-Bohrungen, Tasche, Fase und Bodenstärke sind als Startwert markiert. Schraubenköpfe nach ISO 4762, Durchgangslöcher nach ISO 273, Schraubenlänge aus Normlängen; gewindeformende Schrauben mit Kernloch 0,8 × d als Alternative.
- **Deckel** verschraubt (Säulen in den Ecken, Senkung für den Kopf) oder mit Schnapphaken, beide mit Falz und ohne Stützmaterial druckbar.
- **Öffnungen automatisch:** USB, Hohlbuchse, RJ45, Karten, Klemmen und Stecker an der Kante; Stiftleisten, LEDs (Lichtloch oder Lichtleiter) und Taster (Durchbruch oder Tastenkappe) im Deckel. Jede Öffnung einzeln schaltbar, mit eigener Beschriftung und eigenem Spiel; verschobene Bauteile nehmen ihre Öffnung mit.
- **Merkmale:** Lüftungsschlitze (Vorschlag über warmen Bauteilen), Lüfter-Ausschnitt 25/30/40 mm, Strichschrift erhaben, vertieft oder als Einlage für Mehrfarbdruck, Gummifuß-Mulden, Wandlaschen, Clip für Hutschiene TS 35, Zugentlastung an Klemmen.
- **STEP-Anbauteile** auf eine Gehäusefläche setzen (Fläche anklicken, verschieben, in 90°-Schritten drehen), vereinigt oder als eigenes Teil, mit Kollisionsprüfung. **Eigenes Gehäuse als STEP** über die Platine legen: Bauteile, die es schneiden, werden rot markiert.
- **Prüfungen:** dichter Körper, Abstand der Bauteile zu Wand, Deckel und Domen, Sitz und Halt der Platine, Mindestwand, grobe Druckbarkeit in Drucklage, Platinenloch ↔ Schraube, Kopf und Dom frei von Bauteilen und Kupfer, Schraubenlänge, Stecker ohne Öffnung. Was sich nicht prüfen lässt, steht als „nicht geprüft" da statt als Fehler.
- **Ausgabe:** 3MF mit allen Teilen (Namen, Farben, Drucklage, auf der Druckplatte verteilt), STL je Teil und ein **Passstück** (Dom, Einsatzbohrung, Ausschnitt des ersten Steckers) zum Ausprobieren am eigenen Drucker. Die Stückliste nennt Schrauben, Einsätze, Füße und das geschätzte Filamentgewicht.
- Die Einstellungen werden im Projekt gespeichert; ältere Projektdateien laden unverändert.
- **Wärme im Gehäuse:** neues Merkmal mit einfachem, nachvollziehbarem Wärmenetz (kein CFD): Bauteil → Platine (die vorhandene Platinen-Thermik, mit der Innenluft als Umgebung) → Innenluft → Wand (Wärmeleitung durch den Kunststoff, Wandstärke aus dem Gehäuse) → Umgebung (freie Konvektion je Fläche und Lage, Strahlung mit ε = 0,9); dazu Strahlung der Platine an Deckel und Boden, Leitung über die Dome und ein direkter Weg Bauteil → Wand bei kleinem Luftspalt. Gerechnet im Hintergrund, die Demo braucht rund 0,4 s.
- **Ergebnis:** Satz wie „Mit Deckel und ohne Öffnungen erreicht die Innenluft 64 °C; PETG wird ab ca. 68 °C weich", Temperatur jedes warmen Bauteils mit seiner Grenze (Datenblatt/Bauteilbibliothek oder Schätzwert der Bauform, Quelle steht dabei), Wand-, Deckel- und Domtemperaturen, Vergleich **geschlossen / mit Schlitzen / mit Lüfter** und eine Wärmekarte auf Platine und Gehäuse im 3D-Bild.
- **Material mit Quelle:** PLA, PETG, ABS, ASA und neu PC mit Wärmeleitfähigkeit (Messwerte gedruckter Proben bzw. Datenblatt; ASA als Schätzung gekennzeichnet), Glasübergang und HDT bei 0,45 MPa aus Herstellerdatenblättern. Warnung, wenn Wand, Deckel oder Dom näher als 15 K (einstellbar) an die Erweichung kommen. Wandfüllung einstellbar, Standard massiv.
- **Lüftung:** Durchsatz der Schlitze über den Kamineffekt (wirksame Fläche aus Zu- und Abluft, Höhenunterschied, ΔT, Ausflusszahl 0,6 als Annahme). Lüfter 25/30/40/**50/60 mm** mit Richtung, Spannung und Drehzahlklasse: Kennlinie aus einer Tabelle mit je einem belegten Lüfter pro Baugröße (Noctua-Datenblätter, Sunon-Händlerangaben), andere Klassen über die Ähnlichkeitsgesetze geschätzt, mit Datenblatt eigene Werte; Arbeitspunkt gegen den Widerstand der Öffnungen. Warnungen bei Kurzschluss-Strömung, Lüfter ohne Zu-/Abluft und zu kleinen Öffnungen.
- **Vorschläge:** wie viel Öffnungsfläche (in Schlitzen 1,6 × 14 mm) für ein einstellbares Ziel der Innenluft nötig ist, welcher Lüfter reicht und wo Schlitze am meisten bringen. Umgebung 25 °C oder „Schaltschrank" 40 °C, Betriebsfall Volllast oder typisch – fehlende Leistungen werden erfragt, nicht geraten. Alle Annahmen stehen aufklappbar in der Tafel.
- Gehäuse-Rechnung in der gebauten Desktop-App geprüft: Worker und `manifold.wasm` laden (der Build-Hinweis „node:module externalized" betrifft nur den Node-Zweig von manifold-3d, der im Fenster nicht läuft).

### Entwurf: mehr Controller, echte Leistungsausgänge
- **Sieben Controller statt einem:** ESP32-S3, ESP32-C3 (WROOM-02), ESP32 (WROOM-32E), ESP8266 (ESP-12F), Raspberry Pi Pico und Pico W als Steckmodul sowie ATmega328P (3,3 V, 8 MHz). Jeder mit Boot-, Reset- und Strapping-Beschaltung, Programmierweg (USB im Chip, UART-Stiftleiste oder ISP) und einer Pin-Tabelle nach Fähigkeiten (PWM, ADC, nur Eingang, Strapping). Symbole und Footprints stammen aus der KiCad-Bibliothek und liegen in der Grundbibliothek, gebaut werden kann also auch ohne volle Bibliothek. Was ein Controller nicht kann (CAN am ESP8266, WLAN am Pico/ATmega, zu wenige freie Pins), meldet der Entwurf mit Grund.
- **Controller wählbar, eigene Antworten zählen:** Der Controller steht im Auftrag oder wird erfragt. Freie Antworten wie „esp 8266“ oder „Pico“ werden gelesen; versteht der Entwurf eine Antwort nicht, sagt er das und fragt noch einmal, statt still weiterzumachen. Das Sprachmodell bekommt über das neue Werkzeug `list_capabilities` die echte Liste der Controller und Bausteine.
- **Plus schalten (High-Side) und PWM:** „gemeinsame Masse“, „Plus schalten“, „P-Kanal“, „Dimmer“ und „PWM“ werden verstanden. Bis 3 A je Kanal gibt es wie bisher den N-MOSFET gegen Masse, darüber bzw. für High-Side den P-MOSFET SUD50P04-08 mit Gate-Treiber (PWM) oder NPN-Pegelwandler. Strom pro Kanal, Leit- und Schaltverluste und Erwärmung werden gerechnet und im Entscheidungstext begründet; die Freilaufdiode kommt nur bei induktiver oder unbekannter Last.
- **Leistungsteil an der Kante:** Erkennt der Entwurf hohe Ströme, stehen Schalter und Klemmen als eigene Zone an einer Platinenkante, Schiene und Ausgänge werden Kupferflächen mit Regelabstand statt überlappender Bahnen; bei Bedarf wird 70 µm Kupfer gewählt. Nach dem Bau wird die freie Kupferbreite jedes Strompfads (auch der Masse-Rückweg) nachgemessen. Beispiel 4 × 6 A an 12 V mit Plus schalten: 0 offene Verbindungen, 0 Regelverstöße, „bestellfertig“.
- **Woher kommt welche Spannung:** Jeder Plan hat einen Versorgungsbaum (Quelle → Schutz → Regler → Schienen → Verbraucher) im Dialog, im Bericht und in `plan_design`. Die Spannungsmessung rechnet ihren Teiler aus der echten Höchstspannung und der ADC-Grenze des gewählten Controllers. Wechselspannung („12 V AC“, Trafo) wird erkannt und erfragt, statt sie als Gleichspannung zu behandeln.
- **Bewerten ehrlich:** Die Phase zeigt z. B. „87 Punkte – Layout bestellfertig, Auftrag teilweise (3 von 4)“. Der Knopf „Neuer Auftrag“ erscheint nur noch einmal.

### Entwurf: ehrlich statt still
- **Anhalten statt still bauen:** Wünsche außerhalb des Baukastens – SD-Karte, Ethernet, Solar, E-Paper, Mikrocontroller, die es im Baukasten nicht gibt (STM32, Arduino-Steckmodule, ATtiny, RP2350 …), ein Raspberry Pi als Steuerung, Aufsteckplatinen (Shield, HAT), NE555 und Transistorstufen, LoRa, GPS, RFID/NFC – hält der Entwurf jetzt an, statt eine ESP32-Platine ohne sie zu bauen. Auch das Sprachmodell kann fehlende Punkte melden. Verneinungen („ohne SD-Karte“, „kein STM32, sondern ESP32“) schlagen nicht an.
- **Ohne das weiterbauen:** Neue Antwort auf so eine Meldung, bei mehreren Punkten auch **Ohne alle N Punkte weiterbauen**. Als „nicht umgesetzt“ bleibt nur stehen, was so weggelassen wurde; wer den Wunsch per Änderung zurücknimmt, bekommt wieder volle Abdeckung.
- **Auftrag abgedeckt: x von y** steht im Dialog, im Bericht und in den MCP-Ausgaben, mit der Liste, was umgesetzt ist und was nicht. Die Note heißt jetzt **Layout-Qualität**, denn sie bewertet nur das Layout. „Bestellfertig“ gibt es nur noch bei vollständig abgedecktem Auftrag, sonst z. B. „Layout bestellfertig, Auftrag nur teilweise umgesetzt (fehlt: SD-Karte)“.
- **Kein ESP32 mehr ungefragt:** Sagt das Sprachmodell „kein Mikrocontroller“, bleibt es dabei. Ohne Modell fragt der Assistent nach, statt still einen ESP32 einzusetzen. Funktionen, die nur das Modell erkannt hat, werden übernommen, wenn der Text einen Anhalt gibt, sonst erfragt.
- **Versorgungsplatinen ohne Controller:** „5-V-Regler von 12 V“, „Spannungsregler 5 V“ und Bereiche wie „12-24 V“ werden verstanden. Fehlt die Ausgangsspannung, fragt der Entwurf danach. Stehen 5 V im Auftrag, ohne dass klar ist, wozu, fragt er, ob die Platine eine 5-V-Versorgung bereitstellen soll.
- **Genauer gelesen:** „Lauflicht“ und „Blinklicht“ sind LEDs, keine Lastausgänge (ohne Zahl fragt der Entwurf nach der Anzahl); „Lichtsteuerung“ und „Beleuchtung schalten“ sind Lasten. „W-LAN“ und „Wireless LAN“ gelten als WLAN, nicht als Ethernet. Ein Arduino oder Raspberry Pi als Verbraucher („5 V für den Raspberry Pi“) ist kein Hindernis. Die Lagenzahl kommt nur noch aus dem Text, nicht aus einer Schätzung des Modells.
- **Dialog:** Nach einem fertigen Entwurf steht über dem unteren Feld „Änderung an diesem Entwurf“; für eine andere Platine gibt es den Knopf **Neuer Auftrag …**. Nach Abbruch oder Fehler startet **Auftrag erneut starten** denselben Auftrag noch einmal.
- **Härtetest Auftragsverständnis** (40 unbekannte Aufträge): zusammengeführt 256 → 258 von 260 Prüfpunkten; keiner der 40 Aufträge hält fälschlich an.

### Entwurfsprüfung: Bauteil-Physik
Neue Regeln in der Kategorie „Schaltung“. Sie melden nur, was sich aus Wert, Footprint, Feldern, Pin-Namen und Netzspannungen sicher ableiten lässt; jede nennt ihre Quelle, Schätzungen stehen als „Richtwert“ im Text.
- **MLCC unter Gleichspannung:** wirksame Kapazität von X5R/X7R/X6S/X7S/X7T in 0402–1210 ab 100 nF bei der anliegenden Spannung, nach einem an Murata- und AVX-Kennlinien angepassten Modell (Richtwert). Unter 50 % Warnung am Regler, sonst Hinweis, jeweils mit Wert für die nächstgrößere Bauform. Dielektrikum aus Wert, Feldern oder Teilenummer (Murata, Samsung, TDK); fehlt es, wird X5R angenommen und genannt.
- **Rückspeisung über Schutzdioden:** IC an einer schaltbaren Versorgung (Regler mit getriebenem EN, P-Kanal-High-Side-Schalter), dessen Pins ein dauerversorgter Baustein treibt oder ein Pull-up an die Dauerversorgung zieht – mit oberer Stromgrenze U/R.
- **Logikpegel:** Ausgang, dessen Versorgung unter VIH des Empfängers liegt (z. B. 3,3 V an 74HC bei 5 V), und Eingänge über VCC + 0,5 V. Nur für Empfänger mit Datenblattschwellen: 74HC/HCT/AHC/AHCT/LVC, CMOS 4000B, ATmega328P-Familie.
- **ESP32-ADC-Bereich:** Spannungsteiler an ADC-Pins von ESP32, -S3 und -C3 gegen den nutzbaren Bereich der höchsten Dämpfung (ESP-IDF: 2,45 / 3,1 / 2,5 V), mit Vorschlag für den unteren Widerstand.
- **Strapping beim Reset:** Pulls über einen Serienwiderstand (Gate-Vorwiderstand plus Ableitwiderstand) zählen mit; Pull-up und Pull-down am selben Pin werden als Teiler gegen 0,75/0,25 · VDD bewertet statt pauschal als Fehler.
- **0-Ω-Brücken und Widerstandslast:** Nennstrom der Brücke je Bauform und Verlustleistung U²/R bzw. I²·R gegen die Nennleistung (Yageo RC_L), Auslastung über 50 % als Richtwert-Warnung.
- **Schottky-Sperrstrom:** Schottky an hochohmigem MOSFET-Gate-Knoten (Warnung) oder mit der Kathode am Akku (Hinweis), Temperaturanstieg als Richtwert.
- **Tantal am Stecker:** MnO2-Tantal direkt hinter einer Buchse ohne Polymer-Kennung und mit mehr als 50 % der Nennspannung (KEMET, AVX).
- Hilfe: neues Thema „Bauteil-Physik“, ESP32-Thema ergänzt. Tests: `tests/physics.ts`.

### Verbessert
- **Regelprüfung rund 8× schneller:** Auf einer großen Altium-Platine sinkt die Prüfung von 820 auf etwa 100 ms, die Demo-Platine liegt bei 20 ms. Das Ergebnis ist dasselbe. Das Neu-Verlegen einer großen Platine dauert 17 statt 25 s.
- **Dialoge hängen am Fenster:** Solange „Öffnen“ oder „Speichern unter …“ offen ist, lässt sich BoardLab nicht nebenher bedienen – so kann währenddessen kein anderes Projekt geöffnet werden.
- **Code aufgeräumt:** Der Layout-Editor ist in 16 Dateien unter `src/renderer/src/layout/` aufgeteilt (Hauptdatei 142 → 58 KB), ohne Verhaltensänderung.

### Behoben
- **„Keine Rückmeldung“ beim Entwurf und im Assistenten:** Bauen, Verlegen, Bewerten und „Selbst verbessern“ rechnen jetzt in einem eigenen Thread. Das Fenster bleibt bedienbar (gemessen: Antwortzeit unter 100 ms statt bis zu 11 s), Abbrechen wirkt sofort.
- **Bauteil blinkte beim Öffnen von „Layout“ oder bei Klick daneben:** Das Layout zeigt eine alte Auswahl nicht mehr bei jedem Öffnen neu an, und ein Klick wählt ein Bauteil nur noch über Pads oder Körper – nicht mehr über die Antennen-Sperrfläche eines Funkmoduls, die über die Platine hinausragt.
- **Gestapelte Pins der KiCad-9-Symbole** (z. B. mehrere GND-Pins auf einer Nummer) wurden als ein Pin gelesen; die Masse-Pads des ESP32-WROOM-32E blieben dadurch ohne Netz.
- **„BoardLab starten.bat“ baut neu, wenn die Quellen neuer sind** als der Build – vorher startete die App nach einem Update der Quellen mit altem Stand.
- **Gespeicherte Projekte ließen sich nicht wieder öffnen:** BoardLab schreibt `.boardlab`-Dateien mit UTF-8-Kennung (BOM) am Anfang, die Formaterkennung beim Öffnen übersah sie und meldete „Dieses Format wird noch nicht unterstützt“. Betroffen waren auch mit 0.6.0 gespeicherte Projekte; sie öffnen jetzt wieder. Das gilt ebenso für andere Dateien mit BOM.
- **Regler-Auftrag wurde ESP32-Platine:** „einfacher 5-V-Spannungsregler von 12 V“ ergab eine Platine mit 4,5–5,5 V Eingang, ESP32 und LED. Jetzt entsteht eine Reglerplatine ohne Controller mit Eingang 10,8–13,2 V und Ausgangsklemme.
- **Neuer Auftrag lief als Nachtrag:** Wer nach einem fertigen Entwurf eine andere Platine ins untere Feld schrieb, änderte damit versehentlich den alten Entwurf.
- **Fehlender 3,3-V-Regler:** Sagte das Modell „kein Controller“ und 5 V, und der ESP32 kam doch dazu, fehlte sein 3,3-V-Regler.

### Tests
- `npm test` startet jetzt **alle** rund 75 Testdateien, je in einem eigenen Prozess, 8 gleichzeitig und mit Zeitlimit; Tests, die das Internet brauchen, nur mit `--alle`. Die schnellen Kern-Tests gibt es weiter als `npm run test:kern`, Laufzeiten misst `npm run perf`.
- Vor jedem Release laufen Typprüfung und alle Tests; `npm run release` bricht bei einem Fehler ab.
- GitHub Actions führt Typprüfung und Tests bei jedem Push und Pull Request aus (`.github/workflows/tests.yml`).

## 0.6.0

### Neu
- **Beschriftung direkt bearbeiten:** Texte, Bezeichner (R1, U3 …) und Logos auf der Platine anklicken und ziehen, mit dem Eckgriff skalieren, mit R drehen (Umschalt+R: freier Winkel), mit W auf die andere Seite (gespiegelt), per Doppelklick umschreiben. Rechts Höhe, Strich, Winkel, Seite, Lage (Druck, Kupfer, Lötstopp frei), Ausrichtung und Sperre, auch für mehrere zugleich. **Bezeichner ordnen** setzt alle neben ihr Bauteil, ohne Pads zu überdecken.
- **Ecken runden wie in Fusion:** Ecke anklicken, „nur diese" oder „alle", Radius ins Maßfeld an der Ecke tippen oder am Griff ziehen, weitere Ecken dazuklicken, Strg+Klick wählt ab, Enter übernimmt.
- **Leiterbahnen frei ziehen:** Eine Bahn kann jetzt überall beginnen – im Freien, auf einem Pad oder einer Bahn ohne Netz. Sie bekommt ein eigenes Netz „Frei-1", „Frei-2" … (die Regelprüfung prüft sie sofort gegen alles andere Kupfer). Endet sie auf Kupfer mit Netz, übernimmt der ganze Zug dieses Netz; endet eine normale Bahn auf einer frei gezogenen, geht diese im Netz auf.
- **Genaue Koordinaten:** Bauteile, Vias, Texte und Logos per X/Y (und Drehung) setzen, Gewähltes um einen festen Weg verschieben; Nullpunkt wählbar (Platine links unten wie Fusion, links oben oder absolut).
- **Entwurf denkt mit:** Nach dem Klären der Anforderungen schlägt der Assistent passende Ergänzungen vor – Eingangsschutz (PTC + TVS), Busschutz für CAN/RS-485, Digitaleingänge mit Optokoppler, Spannungs-/Akkumessung, Betriebs-LED, Taster, Schmitt-Trigger-Eingang, Vorverstärker, SMA-Buchse – und Hinweise ohne fertigen Baustein (galvanische Trennung, TCXO, 16-Bit-ADC, Echtzeituhr, Prüfpunkte …). Jede mit Begründung, Nutzen, „wann weglassen“ und **Mehrkosten je Platine** aus den JLC-Preisen der Bauteile (Plan mit und ohne Ergänzung verglichen, inklusive Rüstgebühr für neue Extended-Teile). Anhaken, „Sonstiges“ frei dazuschreiben, übernehmen. Das Sprachmodell darf nur aus der Liste wählen; neue Bausteine sind gebaut, verdrahtet und geprüft.
- **Nachträge nach dem Ende:** Ist der Entwurf fertig, arbeitet ein Nachtrag („noch zwei Taster und ohne Relais“, „statt USB-C lieber 24 V“) die Änderung in den Entwurf ein und baut neu – ohne erneute Plan-Freigabe, mit Änderungsprotokoll, und er schlägt nur noch neue Ergänzungen vor. Auch im Chat: Klingt eine Nachricht nach Änderung, bietet der Assistent „In den Entwurf einarbeiten“ an.
- **Stückliste mit Preisen:** Je Position Stückpreis (mit der Staffel für die ganze Bestellung), Summe je Platine (Anzahl × Stückpreis) und Summe der Bestellung; oben Bauteile je Platine, Bestellung, Rüstgebühr und Gesamtsumme, Stückzahl wählbar. Preise aus der eingebauten JLC-Preistabelle, dem JLC-Sortiment der Bibliothek oder auf Knopfdruck von LCSC; Basic/Extended und zu wenig Lagerbestand sind markiert.
- MCP-Werkzeug `suggest_design` (Ergänzungen mit Kosten vorschlagen und übernehmen); `plan_design` liefert die Vorschläge mit.
- **Grundbibliothek mitgeliefert:** Ohne eingerichtete KiCad-Bibliothek arbeitet BoardLab jetzt mit einer kleinen Grundbibliothek (177 Symbole, 61 Footprints – alles, was Bausteine, „Neue Platine entwerfen", Prüfpunkte und Passermarken brauchen). Damit laufen Entwurf, Bausteine und Schaltplan direkt nach der Installation. Das Bibliotheksfenster zeigt an, wenn nur die Grundbibliothek aktiv ist, und bietet die Wahl der vollen Bibliothek an.

### Dokumentation
- README mit Schnellstart (Installer, Demo in fünf Minuten, Entwurf ohne KI), Stand und Grenzen, Aufbau des Codes als Tabelle, Anleitung für die volle Bauteilbibliothek, Voraussetzungen zum Bauen aus dem Quellcode sowie Entstehung und Lizenz. Planungsnotizen liegen jetzt unter `docs/entwicklung/`.
- Lizenz: Quellcode einsehbar, alle Rechte vorbehalten (`LICENSE`). Der Installer enthält die Lizenz und eine Liste der gebündelten Open-Source-Pakete mit ihren Lizenztexten (`THIRD-PARTY-NOTICES.txt`).

### Verbessert
- **Autonomer Entwurf, Härtetest mit 40 unbekannten Aufträgen:** bestellfertig 11 → 24 (mit Mitdenken und Masse-Fix), Ø 81,5 → 90,9 Punkte, Verständnis 236 → 256 von 260. Verneinungen („ohne Status-LED", „kein CAN"), Zahlwörter („ein Dutzend"), Korrekturen im Satz, Zusammensetzungen (Dosierpumpen, Türöffner) werden erkannt. Was der Baukasten noch nicht kann (230/400 V, Schrittmotoren, BLDC, Audio, Kamera, Display), meldet er, statt still etwas anderes zu bauen. Nachträge während des Laufs planen ab der Architektur neu. Bericht: [docs/HAERTETEST.md](docs/HAERTETEST.md).
- **Breite Strompfade:** Bei 4 Lagen bekommt ein Netz, das über 1 mm Bahn bräuchte, die zweite Innenlage als Fläche; Einschnürung nur noch am Pad; GND ohne Stromklasse (die Fläche trägt den Strom).

### Behoben
- **Masse-Inseln nach dem Verlegen:** Nach dem automatischen Verlegen blieb GND an einzelnen Pads offen (z. B. am EN-Kondensator des ESP32), weil das Verlegen Netze mit Massefläche übersprang, solange die Fläche vor dem Verlegen noch alles verband. Jetzt kommt bei neuen Entwürfen das Fanout zuerst, die Flächen werden vor der Schlussprüfung neu gefüllt, und eine abgeschnittene Insel bekommt ein Via zur Fläche der anderen Lage. Fertige Platinen bekommen dabei keine zusätzlichen Vias; erst wenn die Reparatur nicht reicht, wird für das Netz ein Fanout gesetzt. Mit den empfohlenen Ergänzungen ist der Entwurf jetzt schon in der ersten Runde ohne offene Masse.
- **LCSC-Nummern ergänzt (live bei LCSC geprüft):** CAN-/RS-485-Abschluss 120 Ω (C22787), 5-V-Schaltregler AP63205WU (C2071056) mit Spule 4,7 µH (C354606, wie im Datenblatt empfohlen, statt 6,8 µH mit zu knappem Sättigungsstrom), LDO AP2112K-3.3 (C51118), Schmitt-Trigger 74LVC1G14 (C7835), Quarz 8 MHz X32258MOB4SI (C2682775, CL 12 pF – die Lastkondensatoren sind jetzt passend 18 pF, C1647) und die Kondensatoren am Motortreiber (C23630, C57112). Die PTC-Sicherung bleibt bewusst ohne Nummer. Ein Test prüft jede Nummer gegen das JLC-Sortiment bzw. die LCSC-Daten (Gehäuse, Wert, Spannung, Spulenwert, Lager).
- **Nachträge verstehen mehr:** doppelte Verneinungen („keine LEDs entfernen", „vergiss die Relais nicht", „auf keinen Fall die LEDs und Relais entfernen"), „nicht X, sondern Y entfernen", „nicht alle LEDs weg, sondern nur 2", Begründungen mit „da …" („ohne Relais, da die LEDs reichen"), „keine Relais, nur Taster", gleiche Teile mit „auch" („2 Pumpen dazu, die Pumpen brauchen auch 1 A").
- **Freigabe im Entwurf:** „Ja, bitte bauen", „leg los", „Ja, das sieht gut aus", „Ja 👍" gelten als Freigabe und gehen nicht mehr als Änderungswunsch ans Sprachmodell; ein Wunsch nach dem Ja („Ja, Verpolschutz", „Ja, je 3 A") geht dagegen nicht mehr verloren.
- **Mitdenken bei Frequenzzählern:** „Frequenzzähler für Funkfernbedienungen 433 MHz", „Messung der Frequenz von Quarzen 25 MHz" schlagen wieder Vorteiler und SMA-Buchse vor; der Funk des Geräts selbst („Zähler für Bluetooth-Beacons"), ein CPU-Takt in der Aufzählung oder eine andere Messgröße („Messung der Sendeleistung von Funkgeräten") nicht. „ESP32 erzeugt das Schaltsignal" gilt nicht mehr als Signalgenerator.
- **Einschnürung am Pad als Breitenfehler gemeldet:** Die Regelprüfung hat die erlaubte schmale Stelle einer breiten Bahn direkt am Pad nicht erkannt, wenn Pad-Mitte und Bahnende sich nur im Rechenrauschen unterschieden (z. B. 42,33749999 statt 42,3375 mm), und meldete einen Leiterbahnbreiten-Fehler. Das sperrte breite 24-V-Pfade bei 4 Lagen.
- **USB-Paar am USB-C blieb offen:** Am USB-C-Stecker liegen D+ und D− im Wechsel in einer Reihe; die Verbindung des einen Netzes schloss ein Pad des anderen ein. Das automatische Verlegen setzt in so einem Fall versuchsweise kurze Stichleitungen mit Via auf die andere Lage (versetzt, damit sie nichts einschließen), behält sie nur, wenn danach weniger offen bleibt, und entfernt ungenutzte Vias wieder. Scheitert ein Weg zwischen den nächstgelegenen Punkten zweier Kupferinseln, probiert es andere Punktpaare.

## 0.5.0

### Neu
- **Neue Platine entwerfen – vom Wunsch bis zu den Fertigungsdaten:** Im Assistenten **Neue Platine entwerfen …** öffnen, in eigenen Worten beschreiben, was die Platine können soll. Der Assistent fragt nach, was fehlt, zeigt den Plan zur Freigabe und baut dann selbst Schaltplan und Platine, platziert, verlegt, bewertet sich, verbessert in Runden und legt Gerber-ZIP, Projekt und Bericht in einem Ordner ab. Geht mit Claude, mit einem lokalen Modell und ohne Sprachmodell (dann nach Stichworten).
- **Selbstbewertung 0–100** mit harten Sperren (offen, Kurzschluss, Regelprüfung, Pinbelegung, Netzliste, Fertigung) und Teilnoten für Verlegung, Regelprüfung, Entwurfsprüfung, Bestellampel/LCSC, EMV, Kompaktheit/Kosten und Strombelastbarkeit. „Bestellfertig“ erst ab 85 Punkten ohne Sperre.
- **Automatisch platzieren:** Teilschaltungen bleiben als Gruppe zusammen, Steckverbinder kommen an die passende Kante, die ESP32-Antenne nach außen mit Sperrfläche für Kupfer und Bahnen.
- **Bahnbreiten aus den Strömen:** Netzklassen „Strom X A“ nach IPC-2221; Strompfade bleiben auf den Außenlagen, wenn die Innenlage dafür zu dünn ist. Bei 4 Lagen liegt GND auf beiden Innenlagen.
- MCP-Werkzeuge `plan_design`, `build_design`, `auto_place`, `add_pour`, `score_design` und `export_fab`.

### Behoben
- Sperrflächen werden beim automatischen Verlegen beachtet.
- Bauteile mit gestuftem Bestückungsrahmen (z. B. ESP32-Modul mit Antenne) melden keine Überlappung mehr, wo der Rahmen nur eine Einbuchtung hat.
- Mehrere Pads desselben Netzes, die sich auf einem Bauteil überlappen (z. B. VBUS an USB-C), gelten als verbunden – keine Luftlinie der Länge null mehr.
- Dateinamen in Stückliste und Bestückungsdatei ohne Sonderzeichen.

## 0.4.0

### Neu
- **Lokale KI:** Oben im Assistenten zwischen **Claude** und **Lokal** umschalten. Lokal läuft der Assistent ganz auf deinem Rechner – ohne Internet (z. B. im Flugzeug), ohne Anmeldung, ohne Kosten – mit denselben Werkzeugen und Rückgängig-Schritten.
- **Einrichten mit einem Klick:** BoardLab prüft Grafikkarte, Arbeitsspeicher und freien Platz, zeigt je Modell, ob es flüssig läuft, und empfiehlt das passende (gpt-oss 20B, Qwen3 14B, 8B oder 4B). Ein Klick installiert Ollama (signaturgeprüft, ohne Administratorrechte), lädt das Modell mit Fortschritt und misst die Geschwindigkeit.
- Laufende Server von **LM Studio**, **llama.cpp** und **Jan** werden ebenfalls erkannt.
- **Modell einlernen:** Das lokale Modell löst im Hintergrund 20 feste Aufgaben auf einer Kopie der Demo-Platine, BoardLab probiert dabei Einstellungen durch (weniger Werkzeuge, Beispiele, Nachdenken, Zufall) und behält die beste – je Modell und Rechner. Fortschritt, Restzeit und Ergebnis im Fenster; es darf zu, eine Leiste im Chat zeigt den Stand.
- **Wissen des Assistenten:** 24 geprüfte Themen Grundwissen (Bauteile, Regler, Schnittstellen, Leiterbahnbreite, Abstände, Lagenaufbau, Masse, EMV, Thermik, Vias, Fertigung, Bestückung …) plus die ganze Hilfe. Bei jeder Frage schlägt der Assistent nach – lokal und bei Claude (Werkzeug search_knowledge). Eigene Unterlagen (auch PDF-Datenblätter) aufnehmen, Antworten mit **Korrigieren und merken** dauerhaft berichtigen.
- **Fachwissen anlernen – kurz, gründlich oder im Dauerlauf:** Das lokale Modell beantwortet 162 Prüffragen mit der Wissensbasis; was nicht sitzt, wird als Frageweg gelernt und gleich noch einmal gefragt. Der Dauerlauf formuliert Fragen immer neu um, bis du stoppst. Alles liegt im Benutzerordner und übersteht Updates; nach einem Update lernt „Kurz“ nur das Neue nach.
- **Entscheidungen gegliedert:** Fragen wie „LDO oder Schaltregler?“ beantwortet der Assistent mit Empfehlung, Warum, Alternativen, Risiken und nächstem Schritt.
- **Assistent fragt nach**, wenn etwas unklar ist (Knöpfe zum Antworten), kann einen **Zwischenstand** sichern und zurückholen und mit **Alles prüfen** Regelprüfung, Layout, Schaltplan und Entwurfsprüfung in einem Schritt ausführen.
- **Befehlspalette (Strg+K):** jede Ansicht, jeder Befehl und jedes Hilfethema über die Tastatur; mit „?" davor geht die Frage an den Assistenten.
- **Befunde anklicken:** In der Prüfung springt ein Klick auf einen Befund zur Stelle im Layout; F8 / Umschalt+F8 gehen durch alle Befunde.
- **Als KiCad-Platine speichern (.kicad_pcb):** Lagen, Bauteile mit allen Feldern, Pads, Bahnen (auch Bögen), Vias, Kupferflächen mit Füllung, Sperrflächen und Kontur. Ein Bericht sagt, was übernommen, angenähert oder nicht übertragbar ist.
- **Fertigungsdaten vollständiger:** Prüfnetzliste für den elektrischen Test (IPC-D-356A), Gerber-Jobdatei (.gbrjob) mit Lagenaufbau und Entwurfsregeln, X2-Attribute mit Datum in jeder Gerber-Datei. Große Wärmepads (QFN, DPAK …) bekommen ein Pastenfenster-Gitter mit ca. 57 % Bedeckung. Beides wird wie die übrigen Dateien gegengeprüft.
- Eingabefelder im Assistenten wachsen mit dem Text mit; schmale, unauffällige Bildlaufleisten in der ganzen App.

### Geändert
- **Updates ohne Konto:** Neue Versionen kommen aus dem öffentlichen Repository *BoardLab-Releases* (nur Installer, kein Quellcode). Ein Zugangsschlüssel ist nicht mehr nötig – BoardLab lässt sich so einfach weitergeben.
- Temperaturen (Erwärmung im Rechner, Thermik, Prüfung) stehen jetzt in °C statt in K.

- Bauteile lassen sich vom Assistenten auch relativ verschieben („2 mm nach rechts") und nur drehen; Werte von Bauteilen, die nur auf der Platine stehen, werden dort geändert.

### Behoben
- Speichern schreibt erst in eine Hilfsdatei und ersetzt dann – ein Absturz mitten im Speichern hinterlässt keine halbe Projektdatei.
- Die Layoutprüfung des Assistenten (`check_layout`, Projektübersicht) nahm 0,15 mm als Abstand statt der Projektregeln und meldete so Verletzungen, die die Regelprüfung nicht kennt.

## 0.3.0

### Neu
- **Netzübersicht im Layout** (Knopf *Netze* oder Taste N): alle Netze mit Klasse, Pads, Bahnlänge (auch je Lage), Vias und Stand. Suchen, filtern, sortieren; ein Klick hebt das Netz hervor – auch in der 3D-Ansicht.
- **Netz- und Klassenfarben:** Bahnen, Flächen und Luftlinien eines Netzes oder einer Klasse in eigener Farbe, mit Vorschau in der Palette. Reine Anzeige, wird im Projekt gespeichert.
- **Bauteiltabelle:** Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer, Hersteller, eigene Felder und *nicht bestücken* für viele Bauteile auf einmal bearbeiten – aus Schaltplan, Stückliste oder Bestellampel. Nicht bestückte Teile fehlen in Stückliste, Bestückungsliste und Preis.
- **Rechner:** Leiterbahnbreite, Via-Strom, Impedanz und Differenzpaar (mit JLCPCB-Lagenaufbau), Abstand nach Spannung, E-Reihen und Spannungsteiler. Das Ergebnis lässt sich mit Vorschau als Regel übernehmen.
- **Prüfpunkte und Passermarken:** *Prüfpunkt an Netz* sucht einen freien Platz auf Bahn, Fläche oder kurzem Stich; *Passermarken vorschlagen* setzt drei je bestückter Seite. Beide stehen nur auf der Platine; Flächen, Autorouter und Regelprüfung halten den Hof um Passermarken frei.
- **Assistent:** neue Werkzeuge für alle vier Punkte (Netzübersicht und -farben, Bauteiltabelle, Rechner, Prüfpunkte und Passermarken).

### Behoben
- „Mit Reserve“ im Regel-Editor verwarf Netzströme, Längengruppen und Differenzpaare.
- Beim Übernehmen auf die Platine gewann eine LCSC-Nummer am Footprint unter anderer Schreibweise (z. B. „JLCPCB Part #“) gegen die Nummer im Schaltplan.
- Eigene Abstände und Lötstopp-Ränder an Pads aus KiCad-Dateien werden jetzt eingelesen und beim Füllen, Verlegen und Prüfen beachtet.

## 0.2.0

### Neu
- **Updates von GitHub:** BoardLab sucht bei jedem Start nach einer neuen Version, sofern Internet da ist. Gibt es eine, fragt eine kurze Meldung mit den Änderungen, ob du aktualisieren möchtest. Danach lädt BoardLab den Installer mit Fortschrittsanzeige, prüft ihn (SHA-512 und die Prüfsumme von GitHub), sichert ungespeicherte Arbeit, installiert still und startet neu. Alternativ wird das Update erst beim Beenden installiert, oder du überspringst eine Version.
- **Neue Oberfläche:** Arbeitsschritte links in einer Leiste (Entwurf → Prüfen und Simulieren → Fertigen), Inhalte in Karten.
- **Assistent ohne API-Kosten:** Das Chatfenster arbeitet über Claude Code mit deinem Claude-Abo direkt am offenen Projekt. Jede Änderung ist ein Rückgängig-Schritt.
- **Schaltplan-Prüfung nach Pin-Arten** wie in KiCad: Ausgänge gegeneinander, Versorgung ohne Quelle, Netze nur aus Eingängen. PWR_FLAG-Symbole braucht es dafür nicht.
- **Bezeichner neu nummerieren** (R1, R2 … nach Lage im Schaltplan), mit Vorschau.
- **Automatische Sicherung:** ungespeicherte Arbeit wird im Hintergrund gesichert und nach Absturz oder versehentlichem Schließen zum Wiederherstellen angeboten.
- **Leiterbahnen:** ganzen Pfad markieren, Breite mit +/−, Einschnürung am Pad, Via aufs Bahnende, Ansicht drehen und von unten.
- **Schaltplan:** vom Pin ziehen, Verbinden per Text, Bausteine ×N kopieren, Netz-Fähnchen.

### Behoben
- Das Speichern der DigiKey-Zugangsdaten löschte andere Einstellungen (z. B. den gemerkten Bibliotheksordner).
- Hilfsprogramme (Java für den Autorouter, Claude Code) werden nur noch an festen Orten gesucht, nie im Ordner eines geöffneten Projekts.

## 0.1.0

- Erste Fassung als Windows-Installer.
