# BoardLab

Desktop-Anwendung (Windows) für Leiterplatten: ansehen, prüfen, simulieren, bearbeiten und bis zu den
Fertigungsdaten für JLCPCB bringen. Platinen aus KiCad, Altium, EAGLE, Fusion, EasyEDA, PADS und P-CAD werden
eingelesen; neue Platinen entstehen im eigenen Schaltplan- und Layout-Editor oder per Assistent aus einem Satz.

![BoardLab: Schrittleiste links, Platine in der Mitte, Assistent unten links](docs/img/start.jpg)

Für einen schnellen fachlichen Eindruck: [Aufbau des Codes](#aufbau) (Fachlogik getrennt von der Oberfläche, mit
Tests), [Stand und Grenzen](#stand) und der [Härtetest des Entwurfs](docs/HAERTETEST.md).

📖 **[Anleitung mit Bildern](docs/ANLEITUNG.md)** – alle Funktionen Schritt für Schritt, mit nummerierten Bildern aus der App
(dieselben Texte wie die F1-Hilfe in der App).

## Ausprobieren

1. **Installer laden:** [BoardLab-Releases → neueste Version](https://github.com/aknodebugs/BoardLab-Releases/releases/latest),
   Datei `BoardLab-Setup-<Version>.exe`. Windows 10/11 (64 Bit). Im Installer *Nur für mich* (Vorgabe) lassen –
   dann braucht er keine Administratorrechte. Der Installer ist nicht signiert – Windows SmartScreen fragt nach: *Weitere Informationen* →
   *Trotzdem ausführen*. Deinstallieren über *Einstellungen → Apps*.
2. **Demo in fünf Minuten:** Startseite → *Beispielplatinen* → *Motortreiber* → *Ansicht* (3D, drehen mit der Maus) →
   *Strom & Wärme* (Ströme, Erwärmung) → *Prüfung* (Fertigung, Schaltung, Strom) →
   *Stückliste & Export* (Gerber-ZIP, Stückliste mit Preisen). **F1** erklärt jederzeit, was unter der Maus liegt.
3. **Neue Platine aus einem Satz:** im Assistenten unten links das Platinen-Symbol in seiner Kopfzeile anklicken –
   mit eingerichteter KI steht dort auch der Knopf *Neue Platine entwerfen …*. Zum Ausprobieren am einfachsten
   **ohne KI** (der Auftrag wird dann nach Stichworten gelesen, z. B. „ESP32 mit CAN-Bus, zwei Relais-Ausgängen und
   24 V“); alternativ mit einem lokalen Modell (Ollama, Einrichtung per Klick) oder einem Claude-Abo. Es entstehen
   Schaltplan, Platine, Bewertung und Fertigungsordner; bestellt wird nichts.
4. **Eigene Platinen:** *Platine öffnen …* liest die Formate aus der [Tabelle unten](#lesbare-formate).

Was ohne Zusatz läuft und was nicht: Mitgeliefert ist eine **Grundbibliothek** mit den Bauteilen der Schaltungsbausteine
und des Entwurfs. Für die ganze KiCad-Bibliothek (rund 23.000 Symbole, 15.000 Footprints, 3D-Modelle) siehe
[Bauteilbibliothek](#bauteilbibliothek-srccorelibrarykicadlibts) (braucht Git und den Quellcode). Der Assistent mit
Claude braucht ein Claude-Abo und Claude Code (steckt in der Claude-Desktop-App oder einzeln installiert); ein
Gespräch mit echter Anmeldung ist nicht Teil der automatischen Tests. Das lokale Modell läuft am besten ab etwa
8 GB Grafikspeicher (Qwen3 8B), mit weniger geht Qwen3 4B, ohne Grafikkarte nur langsam auf dem Prozessor; die
Messwerte unten gelten für Qwen3 14B (rund 11 GB) auf einer RTX 5080.

Weiter: [Stand und Grenzen](#stand) · [Aufbau des Codes](#aufbau) · [Aus dem Quellcode starten](#aus-dem-quellcode-starten) ·
[Entstehung und Lizenz](#entstehung-und-lizenz)

## Funktionen im Überblick

Die Abschnitte stehen in der Reihenfolge, in der sie entstanden sind – neueste zuerst.

### Version 0.8: mehr Formate, geprüfte Rechnungen, „nicht geprüft“ als eigener Zustand

| Strom & Wärme: Kennzahl mit Bereich, Grenze und dem, was fehlt | Dateien für die Fertigung: jede zurückgelesen und verglichen |
|---|---|
| ![Wärmebild der Demo-Platine mit Schildern an den wärmsten Bauteilen und Temperaturbereich](docs/img/heat.jpg) | ![Dateiliste mit Zustand, Größe, Vorschau und Speichern](docs/img/fab-files.jpg) |

- **Kopfleiste:** Freigaben für fünf Arbeitsschritte, vier Häkchen (Verbindungen, Schaltung, Regeln, Fertigung) und die Karte „Elektrik“ mit Strom, Spannungsabfall, Erwärmung und Differenzpaaren.
- **Ehrliche Ergebnisse:** Rechenwerte tragen Bereich, Verfahren und Herkunft der Eingaben. Fehlt eine Angabe, steht „nicht geprüft“ da und BoardLab fragt nach.
- **Prüfstand** im Schritt Messen: Befunde, Einschalten, Lastsprung, Zeitverlauf, Kennlinie, Frequenzgang, Streuung, Einzelfehler. Änderungen erst ausprobieren, dann behalten. Bericht als PDF.
- **Mehr Prüfungen:** Startpins und Beschaltung der Controller, Auslastung der Bauteile, Energiepfad, dazu 20 Prüfungen für Fertiger und Bestücker.
- **Pakete prüfen:** ein ZIP aus einem beliebigen Layoutprogramm mit der offenen Platine vergleichen. Das Freigabebündel legt einen Stand mit Prüfbericht und Prüfsummen ab.
- **3D-Ansicht:** Röntgenbild, Lagen auseinander, Messen, Bestücken Schritt für Schritt.

**Wer mit 0.7.3 oder älter bestellt oder ein Gehäuse gebaut hat:** bitte die Liste oben im [Änderungsverlauf](CHANGELOG.md) lesen. Sie nennt behobene Fehler, die fertige Platinen betreffen können, und was zu prüfen ist.

### Lesbare Formate

| Programm | Datei | Hinweise |
|---|---|---|
| KiCad | `.kicad_pcb` | bis KiCad 10; `.kicad_pro` daneben wird mitgelesen, `.kicad_dru` nur genannt |
| Altium Designer | `.PcbDoc` | „nicht bestücken“ steht in den Varianten des Projekts und fehlt |
| EAGLE | `.brd` | ab Version 6; Kupferflächen füllt BoardLab selbst |
| Fusion Electronics | `.fbrd` | |
| EasyEDA Pro | `.epro2`, `.epro`, `.epru`, `.eprj3`, `.eprj2`, `.eprj`, `.epcb2` | mit Schaltplan, soweit enthalten |
| EasyEDA Standard | `.json` | |
| PADS Layout | `.asc` | Textausgabe mit allen Abschnitten, geprüft mit Version 5 bis 10 |
| P-CAD | `.pcb` | nur Textdatei, geprüft mit P-CAD 2000 und 2004 |
| Zip-Archiv | `.zip` | mit einer oder mehreren dieser Platinen |

Geschrieben werden `.boardlab`, KiCad (`.kicad_pcb` und `.kicad_pro`), Gerber und Excellon, IPC-D-356A, Jobdatei, Stück- und
Bestückungsliste, STEP, PDF und 3MF/STL für Gehäuse.

### Wie genau die Rechnungen sind

| Rechnung | Verglichen mit | Ergebnis |
|---|---|---|
| Wärme der Platine | 53 veröffentlichte Werte aus Datenblättern und Messungen | 87 % liegen im angezeigten Bereich |
| Einzelne Leiterbahnen | Messungen der IPC-2152 | 5 % zu warm bis 12 % zu kühl |
| Große Innenflächen, viele Vias | Datenblattwerte | bis 16 % zu kühl; ein Regler im TO-252 auf vier vollen Lagen noch deutlich mehr |
| Luft im Gehäuse | vier gemessene Kunststoffgehäuse | 32 % zu niedrig bis 19 % zu hoch |
| Strom im Kupfer | exakte Lösungen | meist unter 1,5 %, einzelnes gefülltes Loch bis 7 % |
| Impedanz | exakte Lösungen, Rechner von JLCPCB | unter 0,1 % bzw. 2 %; die Fertigung streut ohne Kontrolle um ± 13 bis 16 % |
| Schaltungssimulation | geschlossene Lösungen | unter 0,1 %, Welligkeit bis 1 % zu klein; die Bauteilwerte sind ungenauer |
| Induktivität der Schaltschleife | exakte Formeln | 0,5 %, mit Massefläche etwa 10 %; keine Messung zum Vergleich |
| Abstrahlung (EMV) | – | nur Größenordnung zum Vergleichen von Varianten |

Was jede Rechnung und jede Prüfung nicht erfasst, steht in der Anleitung:
[Wie genau sind die Rechnungen?](docs/ANLEITUNG.md#t-accuracy) · [Nicht geprüft](docs/ANLEITUNG.md#t-check-open).

### Verlegen im Hintergrund, Speichern direkt in die Datei, Sperre auf dem Netzlaufwerk

| Fortschrittsfenster: „Alle 23 Netze verlegen“ im zweiten Durchgang | Hinweis: Das Projekt ist schon auf einem anderen Rechner geöffnet |
|---|---|
| ![Fortschrittsfenster beim Verlegen mit Balken, Netz, Durchgang und offene Verbindungen des besten Durchgangs, Knöpfe Stoppen und behalten und Abbrechen](docs/img/layout-routejob.jpg) | ![Hinweisleiste unten: Projekt ist schon anderswo geöffnet, mit Rechner, Benutzer und Uhrzeit, Knöpfe Speichern unter und Ausblenden](docs/img/open-lock.jpg) |

- **Verlegen im Hintergrund:** „Alle Netze verlegen“, „verlegen“ je Netz und „Lagen übernehmen + neu verlegen“ rechnen in einem eigenen Faden (Web Worker), die Oberfläche bleibt bedienbar. Ein Fenster zeigt Schritt, Netz, Durchgang und den bisher besten Durchgang. **Abbrechen** (Esc) lässt die Platine unverändert, **Stoppen und behalten** übernimmt den besten Zwischenstand. Die Platine ist so lange gesperrt; Hilfe, Befehlspalette, Rechner und Assistent bleiben bedienbar. Gemessen: Demo-Platine ohne Bahnen, 23 Netze, 2 Durchgänge, 3,3 s, danach keine Regelverletzung.
- **Strg+S speichert direkt** in die geöffnete oder einmal gespeicherte `.boardlab`-Datei, **Speichern unter …** (Strg+Umschalt+S) wählt einen neuen Ort. Geschrieben wird erst in eine Zwischendatei, auf den Datenträger gezwungen und dann getauscht – bricht Netz oder Strom mittendrin ab, bleibt die alte Datei heil. Dauert das Schreiben, steht „Speichert …“ neben dem Knopf; ein weiteres Strg+S wird vorgemerkt.
- **Sperrdatei auf dem Netzlaufwerk:** Neben dem geöffneten Projekt liegt `.~<Dateiname>.lock` mit Rechner, Benutzer und Zeit. Ist dasselbe Projekt schon auf einem anderen Rechner offen, erscheint ein Hinweis; Strg+S fragt dann nach, „Speichern unter …“ schlägt eine Kopie vor. Die Sperre warnt nur, sie verhindert nichts. Fremde Sperren werden nie gelöscht; liegengebliebene übernimmt BoardLab auf demselben Rechner sofort, von anderen Rechnern nach 24 Stunden ohne Lebenszeichen.
- **Schneller:** Die Regelprüfung braucht auf einer großen Altium-Platine etwa 100 statt 820 ms (Demo-Platine 20 ms) bei gleichem Ergebnis.

Mehr: [Anleitung → Offene Verbindungen fertig verlegen lassen](docs/ANLEITUNG.md#t-layout-open) · [Öffnen und Speichern](docs/ANLEITUNG.md#t-open).

### Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten – fragt nach, baut, bewertet sich selbst

| Fertig: Urteil, Layoutnote, Abdeckung des Auftrags, Fertigungsdaten (Lauf ohne Sprachmodell, das gewünschte Ethernet fehlt im Baukasten) | Das Ergebnis im Layout (anderer Lauf, mit lokalem Modell: 4 Lagen, GND innen) |
|---|---|
| ![Entwurfsfenster mit acht Phasen, Urteil „Fast fertig“, Layoutnote, Teilnoten und „Auftrag abgedeckt“ mit dem nicht umgesetzten Ethernet](docs/img/assistant-entwurf.jpg) | ![Vom Assistenten entworfene ESP32-Platine mit CAN und zwei Lastausgängen](docs/img/assistant-entwurf-board.jpg) |

- **Ein Satz genügt:** „ESP32-Steuerung mit CAN-Bus und zwei Relais-Ausgängen, 24 V von der Hutschiene, eine Status-LED“. Der Assistent fragt nach, was fehlt (z. B. die Versorgung), zeigt den Plan zur Freigabe und arbeitet dann allein bis zum Fertigungsordner: **Anforderungen → Mitdenken → Architektur → Schaltplan und Platzierung → Verlegen → Bewerten → Verbessern → Fertigungsdaten mit Bericht**.
- **Das Sprachmodell zeichnet nicht:** Claude oder ein lokales Modell versteht den Auftrag, fragt und beurteilt. Bausteine, GPIO-Belegung, Platzierung (Stecker an die Kante, ESP32-Antenne nach außen mit Sperrfläche), Bahnbreiten aus den Strömen, GND-Flächen, Verlegen in 0°/45°/90° und die Bewertung macht geprüfter BoardLab-Code. Ein Stichwort-Parser gleicht ab, was das Modell verstanden hat – eindeutige Angaben im Text gehen vor.
- **Layoutnote 0–100** aus Messwerten am Layout: Versorgung, Stützkondensatoren, Differenzpaare, Rückstrom, Leitungsführung und Anordnung, eingestellt an von Menschen gezeichneten Platinen; dazu harte Sperren (offen, Kurzschluss, DRC-Fehler, Pinbelegung, Netzliste, Fertigung). Daneben **„Auftrag abgedeckt: x von y“** – was vom Wunsch wirklich gebaut wurde. „Bestellfertig“ (im Sinne dieser eigenen Bewertung, keine Freigabe durch eine Fachperson) erst ab 75 Punkten ohne Sperre und bei vollständig abgedecktem Auftrag; sonst verbessert er in Runden und behält die beste.
- **Ehrlich statt still:** Der Baukasten kennt elf Controller (ESP32-S3, ESP32-C3, ESP32-C6, ESP32 (WROOM-32E), ESP8266, Raspberry Pi Pico, Pico W, RP2040 als Chip, ATmega328P, STM32F103, STM32G431) oder eine reine Versorgungsplatine, Versorgung mit Versorgungsbaum, 3,3/5 V, LEDs, Lastausgänge (gegen Masse oder Plus schalten, PWM, Leistungsflächen bis mehrere Ampere je Kanal), DC-Motoren, Relais, Li-Ion-Zelle mit Laderegler, CAN, RS-485, I²C-Stecker, Klima- und Lagesensor, microSD-Karte, Taster und Optokoppler-Eingänge. Wünsche darüber hinaus (Ethernet, Mikrocontroller außerhalb des Baukastens, Raspberry Pi als Steuerung, Aufsteckplatinen, NE555, LoRa, GPS, Audio, Netzspannung …) meldet er und hält an, statt etwas anderes zu bauen; „Ohne das weiterbauen“ vermerkt den Punkt im Bericht als nicht umgesetzt. Fehlt eine Angabe, fragt er nach – etwa nach der Ausgangsspannung eines Reglers oder der Anzahl der LEDs eines Lauflichts – und setzt keinen ESP32 ein, den niemand verlangt hat.
- **Im Ordner:** Gerber-ZIP für JLCPCB (Gerber, Bohrdaten, IPC-356, gbrjob, BOM/CPL), Projektdatei und `Bericht.md` mit Architektur, Begründungen, GPIO-Tabelle und Bewertung. Bestellt wird nichts.
- **Gemessen** (RTX 5080): mit Qwen3 14B in der App 21 s vom Satz bis zum Ordner, eine Rückfrage, 92,6 von 100 Punkten. Auftragsverständnis auf den 12 Entwicklungsaufträgen: Modell allein 66/72 Prüfpunkte, mit Parser 72/72 – der Parser wurde an diesen Aufträgen entwickelt, die Zahl sagt über fremde Aufträge also wenig. Aussagekräftiger ist der [Härtetest](docs/HAERTETEST.md) mit 40 Aufträgen, die beim Entwickeln nicht bekannt waren, darunter absichtlich unklare und nicht baubare. Einschränkung: Nach dem ersten Lauf wurde auch an diesen 40 Fällen nachgebessert – die „vorher“-Zahlen sind unabhängig, die „nachher“-Zahlen nicht mehr ganz.
- Auch über MCP nutzbar: `plan_design`, `suggest_design`, `build_design`, `auto_place`, `score_design`, `export_fab`.

Mehr: [Anleitung → Neue Platine entwerfen](docs/ANLEITUNG.md#t-assistant-entwurf).

### Mitdenken mit Kosten, Nachträge nach dem Ende, Stückliste mit Preisen

| Mitgedacht: Ergänzungen mit Nutzen und Mehrkosten | Stückliste: Stückpreis, je Platine, Bestellung |
|---|---|
| ![Auswahl der vorgeschlagenen Ergänzungen mit Kennzeichen, Mehrkosten und aufgeklappter Begründung](docs/img/assistant-mitdenken.jpg) | ![Stückliste der Demo-Platine mit Preisen für 50 Platinen](docs/img/bom-prices.jpg) |

- **Er denkt mit:** Zum Auftrag passende Ergänzungen – bei 24 V Eingangsschutz (PTC + TVS), bei CAN/RS-485 Busschutz, bei Schaltern Optokoppler-Eingänge, dazu Spannungsmessung, Betriebs-LED, Taster, Schmitt-Trigger-Eingang, Vorverstärker, SMA-Buchse. Jede mit Begründung, Nutzen, „wann weglassen“ und Mehrkosten je Platine. Die Kosten rechnet BoardLab aus dem Plan mit und ohne Ergänzung mit den JLC-Preisen der Bauteile – inklusive Rüstgebühr für neue Extended-Teile. Hinweise ohne fertigen Baustein (galvanische Trennung, TCXO, 16-Bit-ADC …) landen als Merkpunkt im Bericht.
- **Nachträge nach dem Ende:** „noch zwei Taster und ohne Relais“ ins Feld unter dem fertigen Entwurf – er baut die Änderung ein, zeigt im Protokoll `+ 2 Taster, − Lastausgänge` und schlägt nur noch neue Ergänzungen vor. Klingt eine Chatnachricht nach Änderung, bietet der Assistent an, sie in den Entwurf einzuarbeiten.
- **Stückliste mit Preisen:** je Position Stückpreis mit der Staffel der ganzen Bestellung, Summe je Platine (Anzahl × Stückpreis) und Summe der Bestellung; oben die Gesamtsummen mit Rüstgebühr, Stückzahl wählbar. Preise aus der eingebauten JLC-Tabelle, dem JLC-Sortiment oder auf Knopfdruck von LCSC; Basic/Extended und knapper Lagerbestand sind markiert.

Mehr: [Mitdenken](docs/ANLEITUNG.md#t-assistant-mitdenken) · [Stückliste mit Preisen](docs/ANLEITUNG.md#t-bom-prices).

### Beschriftung, Ecken und Koordinaten wie im CAD

| Ecken runden: anklicken, Radius tippen, Strg+Klick wählt ab | Bezeichner anklicken, ziehen, drehen, skalieren |
|---|---|
| ![Alle Ecken gewählt, Maßfeld R 6 mm an der Ecke, eine Ecke abgewählt](docs/img/layout-fillet.jpg) | ![Bezeichner U1 gewählt mit Eckgriff, rechts seine Eigenschaften](docs/img/layout-labels.jpg) |

- **Ecken runden mit Maßfeld:** Ecke der Platine anklicken, „nur diese" oder „alle". An der Ecke steht ein Maßfeld: Radius eintippen oder den Griff an der Bogenmitte schräg ziehen. Weitere Ecken dazuklicken, **Strg+Klick** wählt ab, Enter übernimmt alles in einem Schritt. Der Höchstwert berücksichtigt Nachbarecken.
- **Beschriftung direkt bearbeiten:** Texte, Bezeichner und Logos anklicken, ziehen, mit dem Eckgriff skalieren, **R** dreht (Umschalt+R: freier Winkel), **W** wechselt die Seite (unten gespiegelt), Doppelklick schreibt um. Rechts Höhe, Strich, Lage (Druck, Kupfer, Lötstopp frei), Ausrichtung und Sperre, auch für viele zugleich. **Bezeichner ordnen** setzt alle neben ihr Bauteil, ohne Pads zu überdecken.
- **Genaue Koordinaten:** Bauteile, Vias, Texte und Logos per X/Y und Drehung setzen oder um einen festen Weg verschieben; Nullpunkt links unten, links oben oder absolut.

Mehr: [Ecken abrunden](docs/ANLEITUNG.md#t-layout-fillet) · [Beschriftung bearbeiten](docs/ANLEITUNG.md#t-layout-labels) · [Koordinaten](docs/ANLEITUNG.md#t-layout-coords).

### Lokale KI: der Assistent ohne Internet – Grafikkarte prüfen, Modell vorschlagen, ein Klick

| Einrichten: Rechner, Empfehlung, Installieren | Auftrag an das lokale Modell (Qwen3 14B, offline) |
|---|---|
| ![Dialog „Lokale KI einrichten" mit Grafikkarte, Modellen und Empfehlung](docs/img/assistant-local.jpg) | ![Lokales Modell färbt das Netz GND und zählt die Pads](docs/img/assistant-local-chat.jpg) |

- **Umschalter auf Lokal** unten im Assistenten. Lokal rechnet ein freies Modell auf dem eigenen Rechner: im Flugzeug, ohne Anmeldung, ohne Kosten, Projekte verlassen den Rechner nicht. Werkzeuge, Live-Änderungen und Strg+Z sind dieselben wie bei Claude.
- **Rechner prüfen:** BoardLab liest Grafikkarte und Grafikspeicher (Windows-Registry, nvidia-smi; Mac: gemeinsamer Speicher), Arbeitsspeicher und freien Platz und sagt je Modell, ob es ganz auf die Grafikkarte passt, teils in den Arbeitsspeicher muss oder nur auf dem Prozessor läuft. Empfohlen wird das größte Modell, das flüssig läuft (gpt-oss 20B, Qwen3 14B/8B/4B).
- **Ein Klick installiert:** Ollama wird von ollama.com geladen, die Signatur geprüft, ohne Administratorrechte installiert und gestartet; danach lädt das Modell mit Fortschrittsbalken und ein Test misst die Geschwindigkeit. Schon vorhandene Modelle werden ohne Download verwendet.
- **Auch LM Studio, llama.cpp und Jan** werden gefunden, wenn ihr Server läuft.

![Modell einlernen: Fortschritt, Restzeit und Zwischenergebnis je Einstellung](docs/img/assistant-tune.jpg)

- **Modell einlernen:** Ein Klick lässt das lokale Modell im Hintergrund 20 Aufgaben lösen (färben, verschieben, Regeln, Prüfpunkte, Rechnen, Prüfen und urteilen) – auf einer Kopie der Demo-Platine. BoardLab probiert Einstellungen durch und behält, was auf *diesem* Rechner mit *diesem* Modell am meisten löst; gelöste Aufgaben werden zu Beispielen fürs Gespräch. Das Ergebnis vorher/nachher zeigt der Dialog für den eigenen Rechner.
- **Nachfragen, Zwischenstand, Alles prüfen:** Der Assistent fragt bei Unklarem mit Antwort-Knöpfen nach, sichert auf Wunsch einen Zwischenstand und prüft die ganze Platine in einem Schritt.

Mehr: [Anleitung → Lokale KI](docs/ANLEITUNG.md#t-assistant-local), [Modell einlernen](docs/ANLEITUNG.md#t-assistant-tune).

### Wissen des Assistenten: Fachwissen nachschlagen, eigene Unterlagen, anlernen bis ins Detail

| Wissen und Anlernen | Entscheidungsfrage an das lokale Modell |
|---|---|
| ![Dialog Wissen des Assistenten mit Bestand und laufendem Anlernen](docs/img/assistant-wissen.jpg) | ![Gegliederte Antwort: Empfehlung, Warum, Alternativen, Risiken, nächster Schritt](docs/img/assistant-wissen-chat.jpg) |

- **24 geprüfte Themen Grundwissen** – von MLCC-Dielektrika, TVS-Auswahl und LDO gegen Schaltregler über USB, CAN, Motortreiber bis zu Leiterbahnbreite, Kriechstrecken, Lagenaufbau, Rückstrom, EMV, Thermik, Vias, Fertigungsgrenzen und Bestückung. KI-gestützt geschrieben und in einem zweiten, unabhängigen KI-Durchgang fachlich gegengeprüft (nicht von einer Fachperson abgenommen), dazu 162 Prüffragen.
- **Nachschlagen bei jeder Frage:** Wortsuche plus Bedeutungssuche (nomic-embed-text, lokal). Bei den eigenen Prüffragen landet das richtige Thema in 98 % der Fälle unter den ersten vier Treffern (Selbsttest, kein unabhängiger Maßstab). Claude nutzt im Assistenten der Anwendung dieselbe Wissensbasis über das Werkzeug `search_knowledge`.
- **Eigene Unterlagen und Korrekturen:** PDF-Datenblätter, Notizen, Hausregeln aufnehmen; falsche Antworten mit *Korrigieren und merken* berichtigen – die Korrektur hat künftig Vorrang.
- **Anlernen kurz, gründlich oder im Dauerlauf:** Was nicht sitzt, wird als *Frageweg* an den richtigen Abschnitt gehängt; der Dauerlauf formuliert Fragen immer neu um, bis man stoppt. Eigener Lauf mit Qwen3 14B auf einer RTX 5080: 48 von 48 Prüffragen bei „Kurz“ in rund 2 Minuten, 2–3 s je Frage (die Prüffragen stammen aus derselben Entwicklung, kein unabhängiger Test).
- **Übersteht Updates:** Die Wissensbasis liegt im Benutzerordner. Ein Update ersetzt nur das Grundwissen; Eigenes, Korrekturen und Gelerntes bleiben. Danach bietet der Assistent an, kurz nachzulernen.
- **Entscheidungen gegliedert:** Empfehlung, Warum (mit Zahlen), Alternativen, Risiken und Prüfen, nächster Schritt.

Mehr: [Anleitung → Wissen des Assistenten](docs/ANLEITUNG.md#t-assistant-wissen).

### Strg+K, Befunde anklicken, KiCad-Export, vollständige Fertigungsdaten

- **Befehlspalette (Strg+K):** Ansichten, Befehle und Hilfethemen tippen statt suchen; „?" davor fragt den Assistenten.
- **Befunde anklicken:** Ein Klick in der Prüfung springt zur Stelle im Layout, **F8** zum nächsten Befund.
- **Als KiCad-Platine speichern:** .kicad_pcb im KiCad-8-Format (liest auch KiCad 9), mit Bericht, was übernommen, angenähert oder nicht übertragbar ist. Geprüft im Rundlauf: Schreiben, Wiedereinlesen, Vergleichen.
- **Vollständige Fertigungsdaten:** Prüfnetzliste IPC-D-356A für den elektrischen Test beim Fertiger, Gerber-Jobdatei (.gbrjob), X2-Attribute, Pastenfenster-Gitter für Wärmepads – und alles wird nach dem Erzeugen wieder eingelesen und gegen das Layout geprüft.

### Netzübersicht, Bauteiltabelle, Rechner, Prüfpunkte

| Netzübersicht: alle Netze, eines hervorgehoben | Bauteiltabelle: Stückliste direkt bearbeiten |
|---|---|
| ![Netzübersicht mit hervorgehobenem Netz +12V](docs/img/layout-nets.jpg) | ![Bauteiltabelle aus der Bestellampel geöffnet](docs/img/sch-fields.jpg) |

- **Netzübersicht** (Layout, Knopf *Netze* oder Taste **N**): jedes Netz mit Klasse, Pads, Bahnlänge (auf Wunsch je Lage), Vias und Stand – *fertig*, *2 offen*, *nur ein Anschluss*. Suchen mit Muster (`D*`), nach Klasse und Stand filtern, nach jeder Spalte sortieren.
- **Klick auf ein Netz** hebt es hervor: Der Rest der Platine wird dunkel, die Ansicht springt hin, offene Verbindungen leuchten gelb. Von dort *Bahnen wählen*, *Verlegen* oder *In 3D zeigen* – das Netz bleibt dann auch in der 3D-Ansicht hervorgehoben.
- **Netz- und Klassenfarben:** Bahnen, Flächen und Luftlinien eines Netzes oder einer ganzen Klasse in eigener Farbe; Vorschau, solange die Maus über der Palette steht. Farben stehen im Projekt, ändern aber keine Fertigungsdaten.
- **Bauteiltabelle:** alle Bauteile mit Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer, Hersteller, *nicht bestücken* und eigenen Feldern. Viele Zeilen auf einmal setzen, gleiche Bauteile zusammengefasst, geänderte Zellen hinterlegt – *Übernehmen* schreibt alles in einem Rückgängig-Schritt in Schaltplan und Platine.
- **Drei Wege hinein:** aus dem Schaltplan (*Gewählte in der Tabelle bearbeiten*), an der Stückliste (*Bearbeiten …*) und aus der Bestellampel (*In der Tabelle eintragen* – die Bauteile ohne LCSC-Nummer sind dann schon gewählt).
- **Nicht bestücken** nimmt ein Bauteil aus Stückliste, Bestückungsliste und Preis; ein neuer Footprint tauscht die Bauform auf der Platine an derselben Stelle.

| Rechner: Ergebnis als Regel übernehmen | Prüfpunkt an Netz: Vorschlag mit freien Plätzen |
|---|---|
| ![Rechner, Reiter Leiterbahn, mit dem Netz +12V](docs/img/calc.jpg) | ![Vorschlag für einen Prüfpunkt an +3V3](docs/img/layout-testpoints.jpg) |

- **Rechner** (Knopf oben neben *Bibliothek*): Leiterbahnbreite für einen Strom (IPC-2221), was ein Via trägt, Breite für eine Impedanz oder ein Differenzpaar (mit den JLCPCB-Lagenaufbauten), Abstand nach Spannung (IPC-2221A), E-Reihen und Spannungsteiler.
- **Ein Klick zur Regel:** Ergebnis als Netzklasse, Grundregel, Strom am Netz oder Differenzpaar übernehmen – mit Vorschau, was sich ändert, und auf Wunsch der Regelprüfung vorher/nachher. Ein Abstand nach Spannung wird dabei nur angehoben, nie gesenkt.
- **Prüfpunkte:** *Prüfpunkt an Netz* sucht freie Plätze auf einer Leiterbahn, in der Kupferfläche des Netzes oder am Ende einer kurzen Stichleitung (nur 0°/45°/90°), mit Regelabstand zu allem anderen. Gemessen wird automatisch von der Seite ohne Bauteile.
- **Passermarken:** drei je bestückter Seite als unsymmetrisches L nah an den Ecken, mit freiem Hof um jede Marke. Flächen, Autorouter und Regelprüfung halten den Hof frei.
- **Nur auf der Platine:** Prüfpunkte und Passermarken stehen nicht in Stückliste und Bestückungsliste und werden beim Abgleich mit dem Schaltplan nicht gelöscht. Aus KiCad eingelesene Prüf- und Passer-Pads werden erkannt.
- **Für den Assistenten:** `net_overview`, `set_net_color`, `parts_table`, `set_part_fields`, `calc_trace`, `calc_impedance`, `calc_clearance`, `calc_resistors`, `set_stackup`, `set_net_rules`, `add_test_point`, `add_fiducials` sowie `sim_run` und `sim_analyze` (Schaltungssimulation, auch Streuung und Einzelfehler) – dieselben Funktionen wie in der Oberfläche.

Mehr: [Netzübersicht](docs/ANLEITUNG.md#t-layout-nets) · [Bauteiltabelle](docs/ANLEITUNG.md#t-sch-fields) · [Rechner](docs/ANLEITUNG.md#t-calc) · [Prüfpunkte und Passermarken](docs/ANLEITUNG.md#t-layout-testpoints).

### Updates von GitHub: Meldung beim Start, Fortschritt, Neustart

| Beim Start: neue Version mit allen Änderungen | Update läuft: Schritte, Fortschritt, Protokoll |
|---|---|
| ![Meldung „BoardLab 0.2.0 ist da" mit Changelog](docs/img/update-offer.jpg) | ![Update läuft mit Schrittliste und Fortschrittsbalken](docs/img/update.jpg) |

- **Bei jedem Start** fragt BoardLab im Hintergrund auf GitHub nach einer neueren Version – nur, wenn Internet da ist; ohne Verbindung erscheint nichts. Mit ausgeschalteten Online-Abfragen (Klick auf die Versionsnummer) fragt es gar nicht.
- **Kurze Meldung mit Changelog:** neue Version, Größe und die Änderungen aller Versionen seit der installierten. *Jetzt aktualisieren*, *Später*, *Beim Beenden installieren* oder *Diese Version überspringen*.
- **Vier sichtbare Schritte:** Herunterladen (mit MB, Geschwindigkeit, Restzeit; abgebrochene Downloads werden fortgesetzt) → Prüfen (Größe, SHA-512 aus der Prüfdatei des Releases und die SHA-256, die GitHub selbst berechnet) → Arbeit sichern (ungespeicherte Änderungen in die automatische Sicherung) → still installieren und neu starten. Darunter ein Protokoll, was gerade passiert.
- **Danach** zeigt BoardLab einmal, was neu ist. Lief das Update nicht durch, sagt BoardLab das beim nächsten Start und bietet den Installer mit Oberfläche an.
- **Quelle der Updates:** das öffentliche Repository [aknodebugs/BoardLab-Releases](https://github.com/aknodebugs/BoardLab-Releases) – ohne Konto und ohne Schlüssel. Wahlweise lässt sich ein nur lesender GitHub-Zugangsschlüssel hinterlegen (Windows speichert ihn verschlüsselt, er geht nur an `api.github.com`); nötig ist er nur bei einem privaten Update-Repository.
- **Neue Version veröffentlichen:** Abschnitt in [`CHANGELOG.md`](CHANGELOG.md) schreiben, dann `npm run release -- <Version>` – baut, prüft, taggt und legt das Release mit Installer und Prüfdatei an.

Mehr: [Anleitung → Updates](docs/ANLEITUNG.md#t-update).

### Neue Oberfläche und Assistent – ohne API-Schlüssel

| Schrittleiste links, Arbeitsfläche und Seitenleiste als Karten | Assistent: in Worten sagen, was gebaut werden soll |
|---|---|
| ![Hauptfenster mit Schrittleiste und Assistent](docs/img/start.jpg) | ![Assistent im Layout](docs/img/assistant.jpg) |

- **Schrittleiste:** Die Arbeitsschritte stehen links in ihrer Reihenfolge – *Entwurf* (Schaltplan, Layout, Ansicht), *Prüfen und simulieren* (Prüfung, Messen, Thermik, Strom, EMV), *Fertigen* (Stückliste & Export). Unter jedem Namen steht der Stand; die Leiste lässt sich zu einer Nummernspalte zusammenklappen.
- **Assistent:** Chatfenster unter der Schrittleiste. Claude arbeitet mit <!--werkzeuge:app-->80<!--/--> BoardLab-Werkzeugen direkt am offenen Projekt (Bausteine setzen, verbinden, auf die Platine übernehmen, alle Verbindungen verlegen, prüfen). Jeder Schritt erscheint sofort und ist ein Rückgängig-Schritt (Strg+Z).
- **Keine API-Kosten:** Der Assistent startet das Programm *Claude Code* (steckt in der Claude-Desktop-App), das mit dem **Claude-Abo** angemeldet ist. Es gibt keinen API-Schlüssel und keine Abrechnung je Aufruf. BoardLab entfernt API-Schlüssel aus der Umgebung, bricht ab, sobald Claude Code eine API-Abrechnung meldet, und startet bei einer API-Anmeldung gar nicht erst.
- **Bereit ohne Einrichten:** Ist Claude Code auf dem Rechner schon mit dem Abo angemeldet, erkennt BoardLab das, und der Punkt neben „Assistent" ist grün. Sonst führt das Feld zu **KI verbinden (MCP)** oder zur lokalen KI.
- **Nur BoardLab-Werkzeuge:** kein freier Dateizugriff, kein Internet, keine Programme. Geschrieben wird im Gespräch nur in Ordner, die du freigegeben hast. Die Verbindung läuft nur auf dem eigenen Rechner (127.0.0.1) mit einem Schlüssel, der bei jedem Start neu ist.

Mehr: [Anleitung → Überblick](docs/ANLEITUNG.md#t-start) · [Assistent](docs/ANLEITUNG.md#t-assistant).

### Schaltplan-Prüfung, Nummerieren, Sicherung

| Prüfung nach Pin-Arten und „Neu nummerieren" | Nicht gespeicherte Arbeit wiederherstellen |
|---|---|
| ![Schaltplan-Prüfung meldet Versorgung ohne Quelle](docs/img/sch-erc.jpg) | ![Startbildschirm mit Sicherung](docs/img/backup.jpg) |

- **Schaltplan-Prüfung (ERC):** Pin-Arten gegeneinander (zwei Ausgänge, Ausgang gegen Versorgung, zwei Regler auf einem Netz …), Versorgung ohne Quelle, Netze nur aus Eingängen, beschaltete NC-Pins. **Ohne `PWR_FLAG`:** Stecker, Batterien und alles hinter Sicherung, Drossel, Diode oder Transistor gilt von selbst als gespeist.
- **Neu nummerieren:** je Buchstabe von 1 an, zeilen- oder spaltenweise, mit Vorschau. Die Platine zieht mit (Lage und Kupfer bleiben), auch Netznamen wie `Net-(R7-2)`, Netzklassen und Stromangaben.
- **Automatische Sicherung:** oranger Punkt am Projektnamen bei ungespeicherten Änderungen; der Stand wird Sekunden nach jeder Änderung und beim Schließen gesichert und beim nächsten Start angeboten.
- Der vollständige Abgleich mit KiCad (was dort drin ist, was bei uns fehlt, in welcher Reihenfolge es kommt) steht in [KONZEPT.md, Abschnitt H10](docs/entwicklung/KONZEPT.md) (Planungsstand 05.12.2026, seither teils umgesetzt).

Mehr: [Anleitung → Schaltplan-Prüfung](docs/ANLEITUNG.md#t-sch-erc) · [Neu nummerieren](docs/ANLEITUNG.md#t-sch-number) · [Sicherung](docs/ANLEITUNG.md#t-backup).

### Kupferlagen wählen und ändern

| Neuer Entwurf: 1, 2, 4 oder 6 Lagen | Mitten im Projekt umstellen |
|---|---|
| ![Neuer Entwurf mit Lagenwahl](docs/img/layers-new.jpg) | ![Von 2 auf 4 Lagen](docs/img/layers-change.jpg) |

Beim **Neu**-Anlegen zeigt jede Karte Querschnitt, Zweck und Preis. Im Layout ändert ein Klick auf **1 · 2 · 4 · 6** in der
Lagenleiste die Lagenzahl – vorher ist zu sehen, was dazukommt (grün) oder wegfällt (rot), was dort liegt, den Preis vorher → nachher
und eine Empfehlung. Neue Innenlagen bekommen Flächen (GND, Versorgung), Bahnen wegfallender Lagen werden verschoben, wo Platz ist,
der Rest neu verlegt. Strg+Z macht alles rückgängig. Mehr: [Anleitung → Kupferlagen](docs/ANLEITUNG.md#t-layers).

### Schaltplan schneller: verbinden per Text, ×N, Fähnchen

| Verbinden per Text, Live-Prüfung am Bauteil | Gruppe ×3 vervielfältigen |
|---|---|
| ![Verbinden per Text und Fähnchen](docs/img/sch-connect.jpg) | ![LED mit Vorwiderstand ×3](docs/img/sch-dup.jpg) |

- **Vom Pin ziehen:** im Werkzeug „Auswahl" vom freien Pin-Ende zum Ziel ziehen – der Draht läuft von selbst um Bauteile und fremde Pins herum.
- **Verbinden per Text:** `R1.2 > D1.A`, `GND: D1.K, U1.GND`, `SDA: U1.IO8` – jede Zeile wird einzeln ausgeführt und mit ✓ oder ✗ samt Grund gemeldet.
- **×N:** Gruppe mit dem Rahmen wählen, Anzahl und Richtung, „Kopieren". Neue Bezeichner; Netze nur innerhalb der Gruppe bekommen je Kopie einen eigenen Namen, GND und gemeinsame Signale bleiben verbunden.
- **Fähnchen:** LED ohne Vorwiderstand, I²C ohne Pull-up, Versorgung ohne Quelle, IC ohne Abblockkondensator – sofort am Bauteil, nicht erst in der Prüfung.
- **Layout ohne Via-Setzen:** Beim Verlegen ein Ziel auf der anderen Lage anklicken – das Via entsteht automatisch am nächsten freien Platz.

Mehr: [Anleitung → Schaltplan schneller](docs/ANLEITUNG.md#t-sch-connect).

### Leiterbahnen: ganzer Pfad, Breite, Einschnürung, Ansicht von unten

| Klick wählt den ganzen Pfad, Breite per Knopf | Ansicht gedreht und von unten (gespiegelt) |
|---|---|
| ![Layout-Editor mit Werkzeugen links und Tafel rechts](docs/img/layout-editor.jpg) | ![Koordinaten und Maße im Layout](docs/img/layout-coords.jpg) |

- **Ganzer Pfad:** Ein Klick auf eine Leiterbahn wählt alles von Pad zu Pad – auch über Vias auf die andere Lage. Umschalt+Klick wählt einzelne Stücke.
- **Breite:** rechts 0,15 … 3 mm anklicken, eigene Breite eintippen oder **+ / −**. Beim Verlegen ändert + / − die Breite ab dem nächsten Knick.
- **Einschnürung:** Eine breite Bahn läuft in ein kleines Pad mit einem schmalen letzten Stück (höchstens 80 % der Pad-Seite) – schon in der Vorschau sichtbar.
- **Via direkt auf die Bahn:** Liegt das Ziel als Bahnende auf der anderen Lage, sitzt das Via genau dort; die Vorschau zeigt Via und beide Stücke vor dem Klick.
- **Ansicht:** ⟳ 90° dreht, „Ansicht: unten" zeigt die Platine gespiegelt wie umgedreht – untere Lage obenauf, unterer Druck violett. Die Platine selbst bleibt unverändert.

Mehr: [Anleitung → Leiterbahnbreite](docs/ANLEITUNG.md#t-layout-width) · [Ansicht drehen](docs/ANLEITUNG.md#t-layout-view).

## Aus dem Quellcode starten

**Voraussetzungen:** Windows 10/11, Git, **Node.js 22.12 oder neuer**. Electron lädt seine Laufzeit nicht mehr bei `npm ci`,
sondern mit dem eigenen Befehl `npx install-electron`.

```powershell
git clone https://github.com/aknodebugs/BoardLab.git
cd BoardLab
npm ci
npx install-electron
npm run dev        # Desktop-App mit Neuladen bei Änderungen
npm test           # alle Tests (je Datei ein Prozess, parallel)
```

- **`BoardLab starten.bat`** doppelklicken (baut beim ersten Mal, danach direkt). Nach Code-Änderungen: `BoardLab starten.bat --build`.
- Mit Datei starten: `electron.exe <Projektordner> <datei.PcbDoc|.kicad_pcb>` – die Platine wird sofort geladen.
- Die Oberfläche läuft in der Desktop-App unter `app://boardlab` (eigenes Protokoll), damit Hintergrund-Threads den
  STEP-Leser (`occt-import-js`, WebAssembly) nachladen dürfen. Prüfen lässt sich das mit `--enable-logging`:
  im Log erscheint `[BoardLab] n 3D-Modelle aus der Datei`.
- Entwicklung im Browser (ohne Electron-Fenster): `npm run web` → http://localhost:5183
- Tests: `npm test` startet alle Testdateien unter `tests/`, je in einem eigenen Prozess, höchstens 12 gleichzeitig (halbe
  Kernzahl) und mit Zeitlimit (`tools/test-all.ts`; einzelne per Name: `npm test -- drc project`). `--alle` nimmt Tests mit
  Internet dazu, `--streng` wertet übersprungene Teile als Fehler, `--nur-projekt` tut so, als gäbe es nur den Projektordner,
  `--prozesse <Zahl>` legt die Zahl fest, `--json <Datei>` schreibt das Ergebnis.
- Referenztests vergleichen mit exakten Lösungen, Normen und veröffentlichten Messungen statt mit früheren Ausgaben:
  `currentRef`, `thermalRef`, `thermalTracks`, `thermalJedec`, `impedanceRef`, `loopL`, `simRef`, `caseHeatRef`.
- `npx tsx tests/golden.ts` prüft 13 selbst gebaute Platinen ohne Fehler und baut 205 Fehler ein. Am Ende stehen die
  Erkennungsrate, die bekannten Lücken und die Prüfungen ohne Gegenprobe.
  Die schnellen Kern-Tests allein: `npm run test:kern` (optional mit Pfaden zu `.kicad_pcb`-Dateien). Jede Testdatei
  ist auch einzeln mit `npx tsx tests/<name>.ts` aufrufbar. Zeiten für Regelprüfung, Flächen und Verlegen misst
  `npm run perf -- <Platine>`. GitHub Actions (`.github/workflows/tests.yml`) führt Typprüfung und Tests bei jedem Push
  und Pull Request aus, `npm run release` vor dem Veröffentlichen. Ein Teil braucht die volle Bauteilbibliothek
  (`BOARDLAB_LIB`), Freerouting oder eigene Platinendateien als Argument; fehlt das, wird der jeweilige Teil mit
  Meldung übersprungen statt als Fehler gezählt. Die Belege mit den Altium-Platinen *WS2812B-Controller* und
  *Sternenhimmel V3* (siehe unten) beziehen sich auf private Dateien, die nicht im Repository liegen.
- Altium-Import prüfen: `npx tsx tests/altium.ts <datei.PcbDoc> …`
- Stromlöser gegen Handrechnungen: `npx tsx tests/current.ts [datei.PcbDoc [netz quelle last strom]]` (ohne Netz listet es die Netze)
- Bauteildatenbank, Kühlkörper, Plausibilität: `npx tsx tests/parts.ts [datei.PcbDoc]`
- Im Browser eine Datei direkt laden: nach `src/renderer/public/_dev/` kopieren (nicht eingecheckt) und `?file=/_dev/<name>` anhängen

Hinweis für Netzlaufwerke: Electron startet nicht von einem Netzlaufwerk (Chromium-Sandbox). Die Batch-Datei
kopiert die Laufzeit deshalb einmalig nach `%LOCALAPPDATA%\BoardLab`; `npm run dev` / `npm start` brauchen eine
lokale Platte. Vite beobachtet Dateien per Polling, damit Änderungen auch auf Netzlaufwerken ankommen.

## Installer selbst bauen

- Fertige Installer gibt es unter [BoardLab-Releases](https://github.com/aknodebugs/BoardLab-Releases/releases/latest).
  Selbst gebaut landet er unter `release\BoardLab-Setup-<Version>.exe` (ca. 90 MB). Installiert ohne Adminrechte für den
  aktuellen Benutzer nach `%LOCALAPPDATA%\Programs\BoardLab`, legt Startmenü- und Desktop-Verknüpfung an und
  verknüpft `.boardlab`-Projektdateien (Doppelklick öffnet sie). Deinstallieren über „Apps" in Windows;
  Einstellungen und Bibliothek bleiben dabei erhalten.
- Neu bauen: `npm run dist` (baut die Anwendung und danach den Installer; `tools/dist.mjs`, electron-builder/NSIS).
  Gebaut wird lokal unter `%LOCALAPPDATA%\BoardLab\build`, dort liegt unter `win-unpacked` auch die entpackte Anwendung.
- Ab 0.2.0 aktualisiert sich die installierte Anwendung selbst von GitHub (siehe oben). Ablauf und Prüfungen:
  `src/main/update.ts` (Hauptprozess), `src/update/core.ts` (Releases lesen, laden, prüfen), `src/renderer/src/updateDialog.tsx`.
  Der Installer wird still mit `--updated /S --force-run /currentuser` gestartet: derselbe Ordner, Verknüpfungen
  bleiben, nie eine Admin-Abfrage, Einstellungen und Sicherung in `%APPDATA%\BoardLab` bleiben erhalten.
  Jeder Schritt steht auch in `%APPDATA%\BoardLab\update.log` – so lässt sich ein Update über den Neustart hinweg
  nachvollziehen. Der GitHub-Schlüssel erscheint dort nie.
- **Veröffentlichen:** `npm run release -- <Version>` (`tools/release.ts`, volle Nummer wie `0.2.0`). Braucht den
  Abschnitt `## <Version>` in `CHANGELOG.md` und eine angemeldete GitHub-Kommandozeile. Mit `--dry` nur bauen und
  Prüfdatei schreiben (package.json bleibt unverändert). Bricht es nach dem Tag ab (z. B. Netz weg beim Hochladen),
  setzt derselbe Befehl das Release fort.
- **Tests der Update-Funktion:** `npx tsx tests/update.ts` (Kern gegen nachgestellten GitHub-Server: Weiterleitung,
  Schlüssel nie am Dateispeicher, Fortsetzen, Abbrechen, Hängen, falsche Prüfsummen), `npx tsx tools/update-smoke.ts`
  (gebaute App, Probelauf ohne Installation, erzeugt die Hilfe-Bilder) und `npx tsx tools/update-install-test.ts`
  (echte stille Installation und Updates einer getrennten Testvariante „BoardLabUpdateTest", danach deinstalliert).
- Für die Entwicklung bleibt `BoardLab starten.bat`.
- Der Installer ist nicht signiert: Auf einem fremden Rechner warnt Windows SmartScreen („Weitere Informationen" →
  „Trotzdem ausführen").
- Bauteilbibliothek: Die installierte Anwendung sucht den gemerkten Ordner (`libraryDir` in
  `%APPDATA%\BoardLab\settings.json`), sonst `BoardLab-Bibliothek` neben dem Programm oder unter Dokumente.
  Fehlt er, arbeitet sie mit der mitgelieferten Grundbibliothek; das Bibliotheksfenster bietet „Ordner der vollen
  Bibliothek wählen …", dort lässt er sich auch später ändern.
  Achtung: Jedes Update ersetzt den Programmordner vollständig – eine Bibliothek *im* Programmordner ginge verloren.
  Liegt sie dort, hält die Update-Funktion an und bittet, sie vorher zu verschieben.
- Falle beim ersten Bau ohne Adminrechte: electron-builder kann sein Hilfspaket `winCodeSign` nicht entpacken
  (zwei macOS-Symlinks). Abhilfe: das `.7z` aus `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign` mit
  `7za x -x!darwin` nach `…\winCodeSign\winCodeSign-2.6.0` entpacken (einmalig je Rechner).

## Stand

Stand der Version 0.6 (Dezember 2026). „Fertig“ heißt: gebaut und mit Tests belegt; wo nur an nachgebauten Daten
oder ohne echte Gegenstelle geprüft wurde, steht es dabei. Offene Punkte stehen am Ende der Tabelle.

| Bereich | Stand |
| --- | --- |
| Import KiCad `.kicad_pcb` (v5–v9) | fertig |
| 3D-Ansicht: Lötstopp, Kupfer, Pads, Bestückungsdruck, Bohrungen, parametrische Bauteile (auch Relais, RJ45, Hohlbuchse, microSD, Summer, Poti, Batteriehalter, WS2812B); beim Hineinzoomen scharf (Ausschnitt in Bildschirmauflösung) | fertig |
| Wärme: Zeitverlauf und Endzustand, je Kupferlage eine eigene Temperatur, gekoppelt mit dem Strom, Konvektion/Strahlung, Lüfter, Gehäuse | fertig |
| Prüfung: Fertigungsregeln von JLCPCB, Bestückbarkeit, Strombelastbarkeit (IPC-2221), Datenqualität | fertig |
| Export: JLCPCB-BOM und -CPL (CSV) | fertig |
| Export: Gerber RS-274X und Excellon als ZIP, mit Gegenprüfung (zurücklesen, mit Layout vergleichen) und Vergleich gegen Referenz-Gerber aus dem Layoutprogramm | fertig |
| Import Altium `.PcbDoc` (binär): Kontur, Lagenaufbau, Leiterbahnen, Vias, Pads, Polygonfüllungen mit Aussparungen, Texte, Körperhöhen | fertig |
| Bauteilbibliothek (Reiter „Bibliothek"): KiCad-Bibliotheken mit 22.933 Bauteilen (Symbol, Pinbelegung, Datenblatt-Link, Footprint) und 15.471 Footprints, Suche, 3D-Vorschau; KiCad-STEP-Modelle werden für KiCad-Platinen automatisch verwendet | fertig |
| Bibliothek online: LCSC/JLCPCB-Suche mit Kennwerten, Preisstaffel, Bestand, Datenblatt-PDF (lokal abgelegt), EasyEDA-Footprint, Pinbelegung und 3D-Modell | fertig |
| Bibliothek online: DigiKey-Suche (eigener API-Zugang nötig) | gebaut, mangels Zugang nicht gegen echte Daten geprüft |
| Datenblatt-Vorschau im Programm (PDF nur im Arbeitsspeicher; abgelegt oder gespeichert wird erst auf Klick) | fertig |
| Layout-Editor (Reiter „Layout"): 2D-Ansicht je Lage, Bauteile verschieben/drehen/löschen, Leiterbahnen löschen und mit 45°-Führung neu verlegen, Vias, Rückgängig/Wiederholen, offene Verbindungen (Luftlinien), Abstands- und Kurzschlussprüfung, Projektdatei `.boardlab` | fertig (Ausbau in den Zeilen darunter) |
| Layout-Editor: Kupferflächen neu füllen (Umriss, Abstände je Netz, Wärmefallen, Sperrbereiche und Inselentfernung aus den Regeln der Quelldatei) | fertig |
| Layout-Editor: Bauteile aus der Bibliothek platzieren (KiCad-Footprints und LCSC/EasyEDA), Netz je Pad zuweisen, neue Netze anlegen; eine Leiterbahn auf ein Pad ohne Netz weist es zu | fertig |
| Schaltplan-Editor (Reiter „Schaltplan"): Bauteile aus der KiCad-Bibliothek setzen, Drähte, Netznamen, Versorgungssymbole, Netzliste mit Prüfung, Footprint-Zuweisung, Übernahme auf die Platine, neuer Entwurf ohne Importdatei | fertig (ein Blatt je Schaltplan) |
| Regeln und DRC: Fertigungsprofile JLCPCB (Werte mit Quelle), Entwurfsregeln, Netzklassen, Übernahme der Regeln aus Altium, volle Regelprüfung, Regel-Editor, MCP-Werkzeuge | fertig, an zwei echten Platinen geprüft |
| Entwurfsprüfung: Beschaltung, Startpins, Auslastung und Energiepfad mit Quellenangabe, Prüfauftrag als Text, MCP-Werkzeug | fertig |
| Layout-Editor: Rahmenauswahl, gemeinsames Verschieben (angrenzende Leiterbahnen ziehen mit), Seitenwechsel, Platinenumriss (Ecken ziehen, Rechteck mit Eckenradius, frei zeichnen, Ausschnitte), Kupferflächen zeichnen und einstellen, Sprung Schaltplan ↔ Layout | fertig |
| Eigene Bauteile (Reiter „Eigene"): Symbole aus einer Pin-Tabelle, Footprints aus Maßen (zweipolig, zweireihig, vierseitig, Stiftleiste, freie Pad-Tabelle); LCSC-Teile mit EasyEDA-Symbol, Footprint und LCSC-Nummer in den Schaltplan setzen | fertig |
| Autorouter: Übergabe an Freerouting als Specctra-DSN, Ergebnis (SES) zurücklesen; direkter Aufruf der Freerouting-CLI (liegt unter `BoardLab-Bibliothek/tools`, braucht kein Java) | fertig, mit Freerouting 2.6.0 an drei Platinen geprüft |
| Bibliothek: JLCPCB-Sortiment (alle Basic- und Preferred-Teile, rund 1.600) offline durchsuchbar, wöchentlich aktualisiert | fertig |
| MCP-Server: Projekte öffnen/speichern, Bibliothek durchsuchen, Schaltplan anlegen und verbinden, auf die Platine übernehmen, Bauteile setzen, Leiterbahnen/Vias, Layout und Regeln prüfen, Rechner, ganzer Entwurf bis zu den Fertigungsdaten (Werkzeugliste im Abschnitt „MCP-Server") | fertig |
| Speichern für KiCad (`.kicad_pcb` und `.kicad_pro` mit Regeln und Netzklassen, Format KiCad 8; was dabei nur angenähert wird, nennt der Knopf) | fertig |
| Assistent mit lokalem Modell (Ollama) statt Claude: Modellwahl nach Grafikspeicher, Wissensbasis, Anlernen | fertig |
| Assistent in der Anwendung: Chatfenster über das Claude-Abo (Claude Code, kein API-Schlüssel), Live-Verbindung zum offenen Projekt, Bausteine setzen (`place_block`) und alle Verbindungen verlegen (`route_all`) als Werkzeuge, jeder Schritt mit Strg+Z rücknehmbar | fertig (Gespräch mit echter Anmeldung noch nicht erprobt) |
| Oberfläche: Schrittleiste links in drei Abschnitten mit Stand je Schritt, Karten, Kupfer-Akzent | fertig |
| Schaltplan-Prüfung nach Pin-Arten (ERC-Matrix, Versorgung ohne Quelle ohne `PWR_FLAG`, nur Eingänge, NC-Pins), Bezeichner neu nummerieren mit Vorschau (Platine zieht mit), automatische Sicherung mit Wiederherstellen | fertig |
| Updates von GitHub: Suche beim Start, Meldung mit Changelog, Download mit Fortschritt und Fortsetzen, Prüfung (SHA-512 + SHA-256 von GitHub), Sicherung, stille Installation mit Neustart oder beim Beenden, Rückmeldung danach; Veröffentlichen mit `npm run release` | fertig |
| Netzübersicht im Layout (Länge, Vias, Stand je Netz; Suchen, Filtern, Sortieren; Hervorheben in 2D und 3D), Netz- und Klassenfarben | fertig |
| Bauteiltabelle: Wert, Footprint, LCSC, Hersteller-Teilenummer, Hersteller, eigene Felder und „nicht bestücken“ für viele Bauteile auf einmal, in Schaltplan und Platine zugleich | fertig |
| Rechner: Leiterbahnbreite, Via-Strom, Impedanz und Differenzpaar mit JLCPCB-Lagenaufbau, Abstand nach Spannung, E-Reihen, Spannungsteiler – Ergebnis als Regel übernehmen | fertig |
| Prüfpunkte an Netz (freier Platz auf Bahn, Fläche oder Stich) und Passermarken (Vorschlag je bestückter Seite, freier Hof, Regelprüfung) | fertig |
| EasyEDA Pro im Wechsel: offene Projekte auf der Startseite, Nachladen beim Speichern, Runden mit behoben/neu/offen, Stelle in EasyEDA zeigen, Änderungen im Bild; Nachladen auch für KiCad, Altium, EAGLE | fertig; erprobt mit EasyEDA Pro 4.1.128 unter Windows |
| Import EasyEDA Pro (alle Formen) und EasyEDA Standard, mit Schaltplan bei Pro | fertig; Standard an acht, Pro an sechs öffentlichen Platinen und eigenen Projekten mit eigenen Lesern verglichen |
| Import EAGLE, Fusion Electronics, PADS und P-CAD | fertig; Lage, Netze und Bohrungen mit eigenen Lesern verglichen (14 EAGLE-, 23 PADS-, 1 P-CAD-Platine) |
| Fertigungspaket prüfen (auch aus anderen Programmen) und Freigabebündel | fertig |
| Schaltplan drucken und als PDF speichern (A4, A3) | fertig |
| Layout: Umriss aus SVG/DXF (freie Platinenform mit Ausschnitten), Logo aus SVG/DXF, Beschriftung, Teardrops, Via-Stitching | fertig |
| Bestellampel, Bestückungsvorschau mit Pin 1, Bauteilkosten aus der LCSC-Preisstaffel, Stückliste mit Stückpreis, Summe je Platine und Bestellung (Reiter „Stückliste & Export", `src/core/export/bomPrice.ts`, Test `tests/suggest.ts`) | fertig |
| 15 Schaltungsbausteine im Schaltplan (USB-C, LDO, Abwärtsregler 3,3 V und 5 V, ESP32-S3, LED, I²C, Verpolschutz, Lastschalter, Li-Ion-Lader, Motortreiber, USB-Seriell, CAN, RS-485, Quarz) mit JLC-Teilen | fertig |
| Hilfe mit F1 (bezogen auf die Stelle unter der Maus), Bilder mit Markierungen, geführte Tutorials in der App | fertig |
| Echte 3D-Modelle: in Altium eingebettete STEP-Modelle; eigene Modellbibliothek (STEP je Footprint zuweisen, drehen, verschieben); XT30/60/90 mit ansteckbarem Gegenstecker und Kabeln | fertig |
| STEP-Export für Fusion 360 & Co. (Reiter „Ansicht"): Platine als exakter Volumenkörper mit allen Bohrungen und Ausschnitten, jedes Bauteil als eigene Komponente – geladene STEP-Modelle unverändert eingebettet, sonst Ersatzkörper in Gehäusegröße | fertig |
| Ecken abrunden: Ecke anklicken, „nur diese" oder „alle", Radius ins Maßfeld tippen oder am Griff ziehen, weitere Ecken dazuklicken, Strg+Klick wählt ab; Radius später ändern oder mit 0 wieder spitz; Innenecken als Hohlkehle | fertig |
| Beschriftung direkt bearbeiten: Texte, Bezeichner und Logos ziehen, skalieren, drehen (frei), Seite wechseln, sperren, mehrere zugleich; „Bezeichner ordnen" | fertig |
| Genaue Koordinaten für Bauteile, Vias, Texte, Logos; Verschieben um einen festen Weg; Nullpunkt wählbar | fertig |
| Skizzieren mit Maßen und Abhängigkeiten (Werkzeug „Skizze"): Linie, Rechteck, Kreis, Bogen, Punkt, Abrunden; Abhängigkeiten (waagerecht, senkrecht, koinzident, parallel, rechtwinklig, tangential, gleich, konzentrisch, Mittelpunkt, kollinear, Symmetrie, fixieren); Bemaßung für Länge, Abstand, Winkel, R/Ø (umschaltbar), getriebene Maße; Freiheitsgrade farbig; Umriss und Bohrungen projizieren (Bogenmittelpunkte sichtbar); Skizze als Umriss mit Ausschnitten oder als Bestückungsdruck übernehmen | fertig |
| Skizze ändern: Stutzen (rote Vorschau), Dehnen, Versatz (ein Maß für die ganze Kontur), Spiegeln (bleibt symmetrisch), Rechteck- und Kreismuster (Abstand bzw. Teilung als Maß) | fertig |
| Parameter: Tabelle im Skizzen-Panel (`breite = 72`, `hoehe = breite*0,64`), jedes Maß als Formel (`breite/2 - rand`, `Ø loch`, `d12/2`, sqrt/min/max/sin …), Änderung zieht alle Maße nach; Umbenennen ändert alle Formeln | fertig |
| Skizze → Platine, fest verknüpft: Kreis → Bohrung (NPTH oder durchkontaktiert mit Ring und Netz, H1 …), geschlossene Kontur → Kupferfläche (Netz, Lage) oder Sperrbereich (eine/alle Kupferlagen); Maße und Parameter bewegen alles mit, Regelprüfung meldet Kupfer im Sperrbereich | fertig |
| Kupferlagen 1/2/4/6: Wahl beim neuen Entwurf (Karten mit Querschnitt, Zweck, Preis), Umstellen im Projekt über die Lagenleiste mit Vorschau (neu/wegfallend, Inhalt, Preis, Empfehlung aus den Bauteilen), Flächen auf neuen Innenlagen, Bahnen verschieben wo Platz ist oder neu verlegen, Innenlagen lückenlos nummeriert; MCP `set_layers`, `add_pour`, `new_project` mit `layers` (`src/core/edit/layers.ts`, Test `tests/layers.ts`) | fertig |
| Lagenleiste im Layout (immer sichtbar): Klick auf Kupfer macht die Lage aktiv, auf Druck startet die Beschriftung (klicken, tippen, Enter), auf Umriss die Skizze; Häkchen blendet aus | fertig |
| 3D: startet senkrecht von oben, Schrägansicht passt ins Fenster, Schatten nur unter der Platine, Bohrungswände von unten korrekt | fertig |
| Push-and-Shove beim Verlegen: fremde Leiterbahnen weichen im Regelabstand aus (45°, kaskadierend bis 4 Bahnen); Pads, Vias und Kante bleiben fest, sonst Ausweichen | fertig |
| Leiterbahnen: Klick wählt den ganzen Pfad über Vias (`trackPath`), Breite per Knopf/Zahl/+ −, Breitenwechsel beim Verlegen, Einschnürung an kleinen Pads (`src/core/edit/neck.ts`, Test `tests/neck.ts`), Via direkt auf ein Bahnende der anderen Lage mit Vorschau; Ansicht drehen (90°) und von unten gespiegelt (`viewXform.ts`) | fertig |
| Spannungen durch die Schaltung verfolgen (USB-VBUS, Akku, Reglerausgänge aus der Typbezeichnung, Sicherung/Ferrit/Diode, Teiler) für alle Grenzwertprüfungen; ESP32-Pinregeln (Strapping, Flash/PSRAM, nur Eingang, ADC2/WLAN, USB, Pegel > 3,6 V, EN) für ESP32/-S2/-S3/-C3/-C6 | fertig |
| ECO-Abgleich Schaltplan ↔ Platine: Änderungsliste mit Auswahl, Wert/Bauform in beide Richtungen, Netz-Umbenennung behält das Kupfer, umverdrahtete Pads nehmen ihre Leiterbahn mit (Konflikte werden gemeldet) | fertig |
| Anschlussbelegung gegen Datenblatt (G/S/D, B/C/E, IN/OUT/GND je Gehäuse), Netzspannungs-Kriechstrecken nach IEC 60664-1 in der Regelprüfung, automatische JLC-Drehkorrektur in der CPL (eigene Korrektur per Klick) | fertig |
| Bauteildatenbank (181 gängige Typen – MOSFETs, Transistoren, Dioden, Regler, Lader, Motor- und Gate-Treiber, OPVs, Schnittstellen, Sensoren, Mikrocontroller, Funkmodule: Rth, Tj max, Rds(on), Grenzspannungen), eigene überschreibbare Bibliothek, Datenblatt-Suchlinks | fertig |
| Wärmepfad je Bauteil (Platine oder Luft über RθJA), Kühlkörper-Vorschlag mit Neuberechnung und Vorher/Nachher | fertig |
| Bauteilprüfung: Spannungsfestigkeit, Widerstandsauslastung, N-/P-Kanal-Beschaltung gegen Versorgungsnetze | fertig |
| Stromfluss im Kupfer je Netz: Stromdichte, Spannungsabfall, Verlust, Engstelle, Flussanimation; Leiterbahn-Erwärmung in die Thermik gekoppelt; Laufzeitschätzung | fertig |
| EMV-Analyse aus der Geometrie: Bezugsfläche/Rückstrompfad je Bahn, Schleifenflächen, Abblockkondensatoren, Lagenaufbau mit 4-Lagen-Vergleich, Überschlag der Abstrahlung, Abstand Netzspannung ↔ Kleinspannung | fertig |
| Schaltungssimulation aus der Platine (ohne Schaltplandatei): R, C, L, Dioden, LEDs, Transistoren, MOSFETs, Regler, Netzteile, Taster, einstellbare Controller-Pins, externe Quellen/Lasten | fertig |
| Messen: Oszilloskop (Momentaufnahme und laufende Aufnahme) mit Mittelwert, Spitze-Spitze, Frequenz, Tastgrad; Multimeter; Belastungsprüfung; Verlustleistungen in die Thermik übernehmen | fertig |
| Firmware: Arduino-Sketch (Quelltext) oder fertiges Programm (AVR, RP2040) läuft gekoppelt mit der Schaltung – GPIO, PWM/LEDC, tone, Interrupts, delay/millis, Serial, Zahlenregeln je Controller; WLAN & Co. als Leerlauf-Attrappen; serieller Monitor; GPIO-Zuordnung | fertig |
| Neue Platine entwerfen aus einem Satz (Anforderungen, Mitdenken mit Kosten, Schaltplan, Platzierung, Verlegen, Selbstbewertung, Fertigungsordner), Nachträge nach dem Ende | fertig; auf 40 fremden Aufträgen geprüft, nicht jeder Entwurf ist bestellfertig ([Härtetest](docs/HAERTETEST.md)) |
| Mitgelieferte Grundbibliothek (Bauteile der Bausteine und des Entwurfs) | fertig |
| Verlegen im Hintergrund (Web Worker) mit Fortschrittsfenster, Abbrechen und „Stoppen und behalten“ (`src/renderer/src/routeWorker.ts`, Test `tests/routeall-progress.ts`) | fertig |
| Projektdatei: Strg+S direkt in die Datei, „Speichern unter …“, sicheres Schreiben über Zwischendatei, Sperrdatei auf dem Netzlaufwerk, Formatversion mit Umstellung älterer Dateien (`src/main/atomic.ts`, `src/main/lock.ts`, `src/core/edit/project.ts`, Test `tests/project.ts`) | fertig |
| **Offen:** Emulation fertiger Binärdateien (ESP32 .bin, AVR .hex), I²C/SPI/UART-Geräte, adressierbare LEDs | offen |
| **Offen:** Schaltplan mit mehreren Blättern, Bussen und Hierarchie; Import fremder Schaltpläne aus KiCad und Altium; Rückweg Platine → Schaltplan | offen |
| **Offen:** Datenblattwerte automatisch aus PDF/Distributor in Bauteildatenbank und Simulation übernehmen | offen |
| **Offen:** Widerstandsmessung zwischen zwei Punkten im Kupfer; Logik-ICs in der Simulation | offen |
| **Offen:** Gehäuse aus Fusion (STEP/STL) in Ansicht und Thermik; Altium-ASCII-PcbDoc | offen |
| **Offen:** Netzspannungs-Bausteine (230/400 V), Motortreiber 12–24 V, Weitbereichs-Abwärtsregler, STEP-Export mit allen echten 3D-Modellen | offen |

## Aufbau

Grundsatz: Die ganze Fachlogik steckt in `src/core` – reines TypeScript ohne Oberfläche, deterministisch, läuft in
Node, im Worker und im Browser und ist dort mit Tests abgedeckt. Electron und React sind nur die Hülle. Ein
Sprachmodell (Claude oder lokal) versteht Aufträge, fragt nach und urteilt; gerechnet, gebaut und geprüft wird
immer im Code. Alle Bearbeitungsfunktionen sind rein (neue Platine statt Änderung), daraus folgt das Rückgängig.

| Ordner | Aufgabe | Wichtige Dateien | Tests |
| --- | --- | --- | --- |
| `src/core` | Board-Modell, Gehäuseerkennung, Regeln, Regelprüfung | `model.ts`, `packages.ts`, `rules.ts`, `drc.ts`, `checks.ts` | `run.ts`, `drc.ts` |
| `src/core/kicad`, `altium`, `eagle`, `easyeda`, `pads`, `pcad`, `import` | Einlesen aller Formate, Zip-Archive, SVG/DXF; KiCad-Platine und -Projekt schreiben | `importPcb.ts`, `importPcbDoc.ts`, `importPro.ts`, `archive.ts`, `exportPcb.ts`, `exportProject.ts` | `altium.ts`, `eagle.ts`, `easyeda.ts`, `pads.ts`, `pcad.ts`, `archive.ts`, `kicad-export.ts` |
| `src/core/edit` | Layout-Editor: Bearbeiten, Kupferprüfung, Flächen füllen, Wegsuche, Verlegen, Shove, Lagen, Prüfpunkte | `edit.ts`, `copper.ts`, `pour.ts`, `pathfind.ts`, `routeAll.ts`, `shove.ts` | `edit.ts`, `pour.ts`, `pathfind.ts`, `shove.ts` |
| `src/core/schematic` | Schaltplan, Netzliste, ERC, Bausteine, Abgleich mit der Platine | `schematic.ts`, `toBoard.ts`, `blocks.ts`, `erc.ts`, `eco.ts` | `schematic.ts`, `blocks.ts` |
| `src/core/design` | Neue Platine aus einem Satz: Anforderungen, Plan, Mitdenken, Bauen, Platzieren, Bewerten, Nachträge | `requirements.ts`, `plan.ts`, `suggest.ts`, `build.ts`, `place.ts`, `layout/` (Anordnung: Rollen, Teile am Pin, Verteilung, Pintausch), `score.ts`, `revise.ts` | `design.ts`, `layout.ts`, `suggest.ts`, `revise.ts` |
| `src/core/thermal`, `current`, `circuit`, `sim`, `emc`, `firmware` | Wärme je Lage, Gleichstrom im Kupfer, Schaltungssimulation und Untersuchungen, EMV aus der Geometrie, Arduino-Sketch gekoppelt | `solver.ts`, `engine.ts`, `studies.ts`, `analyze.ts`, `cosim.ts` | `thermalRef.ts`, `currentRef.ts`, `simRef.ts`, `emc.ts`, `firmware.ts` |
| `src/core/export` | Gerber/Excellon mit Gegenprüfung, BOM/CPL, IPC-356, STEP, Specctra-DSN, Preise | `gerber.ts`, `verify.ts`, `jlc.ts`, `step.ts`, `dsn.ts`, `bomPrice.ts` | `gerber.ts`, `step.ts`, `dsn.ts` |
| `src/core/review`, `dfm`, `parts`, `calc`, `sketch`, `library` | Schaltungsregeln, Freigaben, Fertigbarkeit, Bauteildatenbank, Rechner, Skizzen-Löser, KiCad-Bibliothek | `review.ts`, `db.ts`, `sketch.ts`, `kicadLib.ts` | `review.ts`, `parts.ts`, `sketch.ts`, `library.ts` |
| `src/assistant` | Assistent: Claude Code als Unterprozess (Abo, kein API-Schlüssel), lokale Modelle, Wissensbasis, Entwurfsablauf | `claude.ts`, `local.ts`, `live.ts`, `entwurf.ts`, `knowledge.ts` | `assistant.ts`, `local.ts`, `entwurf.ts` |
| `src/mcp` | MCP-Server und gemeinsame Werkzeugliste für Assistent und externe KI | `session.ts`, `tools.ts`, `server.ts` | `mcp.ts` |
| `src/net`, `src/update` | Online-Bauteilquellen und ihr Ausschalter; Updates aus GitHub-Releases | `ext.ts`, `offline.ts`, `core.ts` | `online.ts`, `offline.ts`, `update.ts` |
| `src/main`, `src/preload` | Electron-Hauptprozess, Fenster, Dateizugriff | `index.ts`, `assistant.ts`, `update.ts`, `atomic.ts`, `lock.ts` | `project.ts` |
| `src/renderer` | Oberfläche (React) und 3D (three.js), Hilfe mit F1 | `App.tsx`, `layoutView.tsx`, `layout/`, `routeWorker.ts`, `schematicView.tsx`, `three/viewer.ts`, `help/topics.ts` | `help.ts` |
| `tools` | Skripte: Bibliothek indizieren, Demo erzeugen, Installer, Release, Hilfebilder, Härtetest | `build-library.ts`, `build-demo.ts`, `dist.mjs`, `release.ts`, `haertetest.ts` | – |

Planungsnotizen aus der Entwicklung (teils überholt): [docs/entwicklung/](docs/entwicklung/).

## Stromfluss (`src/core/current/solver.ts`)

Gleichstromfeld im Kupfer eines Netzes: jede Lage als leitfähiges Blech, Lagen über Vias und Durchsteck-Pads
gekoppelt, gelöst mit konjugierten Gradienten. Quellen-Pads liegen auf 0 V, Last-Pads entnehmen ihren Strom.
Geprüft gegen exakte Lösungen (gerade Bahn, Trapez, Ecke, Kreisring, Via-Kette; `tests/currentRef.ts`), meist unter 1,5 %.
Zwei Raster ergeben die angezeigte Genauigkeit; ab 3 % wird feiner nachgerechnet.
Grenzen: nur Gleichstrom (kein Skin-Effekt, keine Induktivität), ein Netz je Lauf, Ströme gibt man vor,
Rechenzeit wächst mit der Länge des Netzes;
lange dünne Netze brauchen einige Sekunden.

## Schaltungssimulation (`src/core/circuit/`)

- `sim.ts` – modifizierte Knotenanalyse, implizites Euler-Verfahren, Newton-Iteration mit Sperrschicht-Begrenzung.
  Geprüft gegen Handrechnungen (`tests/circuit.ts`): Spannungsteiler, RC, RL, Diode/LED, NPN-Schalter,
  P-Kanal-High-Side, PWM-Mittelwert, Linear- und Schaltregler, Taster.
- `build.ts` – leitet die Schaltung aus Bauteilen, Pads und Netzen der Platine ab. Modelle aus Wert, Gehäuse
  und Bauteildatenbank. MOSFETs treffen Rds(on) aus dem Datenblatt (nie besser). Annahmen werden ausgewiesen:
  Pinbelegung dreipoliger Halbleiter nach Gehäusestandard, Diodenpolung aus der Pad-Nummer (KiCad 1 = Kathode,
  sonst 1 = Anode) – beides in der Oberfläche umstellbar.
- `src/core/sim/` – die Untersuchungen des Prüfstands (Arbeitspunkt, Zeitverlauf mit Trapezregel und Fehlersteuerung, Kennlinie,
  Frequenzgang, Streuung, Einzelfehler). Rust-Kern mit bitgleichem TypeScript-Zwilling, geprüft in `tests/simRef.ts`,
  `simModels.ts`, `simAnalyses.ts` und `simPraxis.ts`.
- `measure.ts` – Messwerte aus Signalverläufen, Belastungsprüfung gegen Datenblatt-Grenzwerte.
- Ganze Platine prüfen: `npx tsx tests/circuit-board.ts <datei> [pin=U1.5:pwm@1000@0.3] [last=OUT1:6] [quelle=+5V:5] [taster=SW1]`
- Nicht enthalten: Logik-ICs und Treiber (Ausgänge offen), Transformatoren, Sättigung von Spulen,
  Innenwiderstand von Kondensatoren und Temperaturabhängigkeit der Halbleiter.

## Fertigungsdaten (`src/core/export/`)

- `gerber.ts` – schreibt je Lage eine Gerber-Datei (Format 4.6, mm, X2-Attribute) und Excellon-Bohrdaten.
  Kupferflächen mit Aussparungen als dunkle Fläche plus helle Aussparungen (Polarität), darüber Bahnen, Vias, Pads.
  `fabBlockers()` sperrt den Export, wenn er falsche Platinen ergäbe (ungefüllte Zonen, Internal Planes, geschätzte Kontur).
- `gerberRead.ts` – eigener Leser für Gerber (inkl. Kreisbögen, Blenden-Makros, Polarität) und Excellon
  (Dezimal sowie führende/nachfolgende Nullen); liest auch Dateien aus Altium, KiCad und EasyEDA.
- `verify.ts` – `verifyFab()` liest jede erzeugte Datei zurück und vergleicht sie gerastert (0,05 mm) mit dem
  Soll-Bild aus dem Layout. Maß ist die Kernabweichung: Pixel, die samt allen acht Nachbarn abweichen.
  `compareWithReference()` legt Fertigungsdateien des Layoutprogramms über den eigenen Export.
- `strokeFont.ts` – Strichschrift für Texte, identisch in 3D-Ansicht und Export.
- Lötstopp-Aufweitung und Via-Abdeckung kommen aus der Quelldatei (Altium-Regeln, KiCad `pad_to_mask_clearance`).
- Prüfen: `npx tsx tests/gerber.ts [datei.PcbDoc [Ordner mit Referenz-Gerbern]]`
- Stand der Belege: Selbstprüfung besteht bei Demo, WS2812B und Sternenhimmel. WS2812B wurde gegen einen
  frischen Altium-Export vom exakt gleichen Stand geprüft (Vorlage `Fabrication.OutJob`, Zoll 2:5):
  Kupfer oben/unten, Lötstopp oben/unten, Kontur und alle 73 Bohrungen sind identisch. Die älteren
  Referenzen im Projektordner weichen nur ab, weil das Layout danach geändert wurde. Noch nicht so
  belegt: Sternenhimmel (EasyEDA-Referenz ist älter als die PcbDoc), Lotpaste, Bestückungsdruck.
- Sacklöcher und verdeckte Vias bekommen je Lagenspanne eine eigene Bohrdatei.
- `packageCheck.ts` liest ein ganzes Paket, auch aus anderen Programmen, und ermittelt die Verbindungen neu (`tests/packageCheck.ts`).
- Nicht enthalten: Bestückungsdruck wird nicht an Pads freigestellt, eigene Schrift statt
  der des Layoutprogramms.

## Bauteilbibliothek (`src/core/library/kicadLib.ts`)

- **Grundbibliothek (mitgeliefert):** `resources/grundbibliothek` enthält nur die KiCad-Symbole und -Footprints, die
  Schaltungsbausteine und der Entwurf verwenden. Damit laufen Bausteine, Schaltplan und „Neue Platine entwerfen“
  ohne weiteren Download. Erzeugt mit `npx tsx tools/grundbibliothek.ts` aus der vollen Bibliothek.
- **Volle Bibliothek (optional):** liegt außerhalb des Programms im Ordner `BoardLab-Bibliothek` – neben dem
  Projektordner, unter *Dokumente*, über die Umgebungsvariable `BOARDLAB_LIB` oder im Bibliotheksfenster gewählt.
  Inhalt: `kicad-footprints-master`, `kicad-symbols-master`, `kicad-packages3D-master` (nur `.step`) und `index/`.
  Einrichten:
  ```powershell
  mkdir ..\BoardLab-Bibliothek; cd ..\BoardLab-Bibliothek
  git clone --depth 1 https://gitlab.com/kicad/libraries/kicad-symbols.git kicad-symbols-master
  git clone --depth 1 https://gitlab.com/kicad/libraries/kicad-footprints.git kicad-footprints-master
  cd ..\BoardLab; npx tsx tools/build-library.ts    # Suchindex bauen, ca. 1 Minute
  ```
  Die 3D-Modelle (`kicad-packages3D`, mehrere GB) sind optional. Lizenz der KiCad-Bibliotheken: CC-BY-SA 4.0 mit
  Ausnahme für damit erstellte Platinen.
- Das Programm holt die Dateien über `/lib/…` – im Entwicklungsserver über `libPlugin.ts`, in der
  Desktop-Anwendung über das `app://`-Protokoll im Hauptprozess.
- „In 3D ansehen" setzt den Footprint auf eine kleine Vorschau-Platine und zeigt sie in der normalen Ansicht;
  die zuvor geladene Platine bleibt erhalten („Zurück zu …").
- Prüfen: `npx tsx tests/library.ts [Bibliotheksordner]`
- Grenzen: Nur etwa die Hälfte der Footprints hat ein STEP-Modell (7.522); für den Rest erzeugt BoardLab die
  Bauform aus den Maßen. Datenblätter sind Links der Bibliothek, nicht geprüft und nicht lokal gespeichert.
  In der Bibliotheksvorschau wird bei Symbolen mit mehreren Teilen nur Teil 1 gezeichnet. Platziert wird über den
  Layout-Editor („Bauteil …“) oder den Schaltplan.

## Layout-Editor (`src/core/edit/`, `src/renderer/src/layoutView.tsx`, `src/renderer/src/layout/`)

Der Reiter „Layout" zeigt die Platine in 2D und lässt sie ändern. Jede Änderung erzeugt einen neuen Stand der Platine (die Funktionen in `edit.ts` sind rein), Rückgängig ist eine Liste früherer Stände. Rechenergebnisse (Thermik, Strom, EMV, Messen) werden bei jeder Änderung verworfen, weil sie für die alte Platine gelten.

- **Bedienung:** S Auswahl, L Leiterbahn, V Via (beim Verlegen: Via und Lagenwechsel), K Knick wechseln, R drehen, Entf löschen, F einpassen, Bild↑/↓ Lage, Strg+Z/Y, Strg+S. Mausrad zoomt, Ziehen im Leeren verschiebt die Ansicht, Doppelklick wählt einen ganzen Leiterbahnzug.
- **Prüfung (`copper.ts`):** Alle Kupferteile (Leiterbahnen, Vias, Pads, gefüllte Flächen) werden je Lage in ein Raster einsortiert. Gleiches Netz und Berührung → verbunden; daraus entstehen die Luftlinien (kürzeste Verbindungen zwischen den Kupferinseln eines Netzes, an denen Pads hängen). Verschiedene Netze näher als der Mindestabstand → Fund, bei Berührung Kurzschluss.
- **Beleg:** WS2812B-Controller und Sternenhimmel V3 (beide Altium) ergeben unverändert 0 offene Verbindungen und 0 Kurzschlüsse; `npx tsx tests/edit.ts [Dateien]` prüft das und die Bearbeitungsfunktionen.
- **Kupferflächen neu füllen (`pour.ts`):** Die Importer lesen zu jeder gegossenen Fläche Umriss und Regeln (`Board.pours`): bei Altium aus `Polygons6`, `Rules6` (Clearance, PolygonConnect, BoardOutlineClearance) und den Netzklassen, bei KiCad aus der Zone selbst. Gefüllt wird mit Polygonoperationen (clipper-lib): Umriss auf die Platine beschneiden, Sperrbereiche abziehen, eigene Pads freistellen und über Stege anschließen, fremdes Kupfer samt Abstand ausstanzen, zu schmale Stege und Inseln ohne Anschluss entfernen. Nach jeder Änderung im Editor geschieht das automatisch (abschaltbar).
- **Beleg fürs Füllen:** Gegen die Altium-Füllung derselben Datei deckungsgleich zu 99,6–99,7 % (WS2812B, beide Lagen) und 99,8 % (Sternenhimmel); der Regelabstand ist überall eingehalten, auch der 240-mil-Abstand zu den Netzspannungsnetzen. `npx tsx tests/pour.ts <Dateien>` gibt den Vergleich aus.
- **Grenzen beim Füllen:** Regeln, die sich nicht allein am Netz entscheiden lassen (z. B. `InComponent('J1')`), werden vorsichtshalber mit dem größeren Abstand gerechnet – die Fläche hält dort mehr Abstand als im Original. Bögen im Umriss werden als Geraden gelesen, schraffierte Flächen und Versorgungsebenen nicht neu gefüllt, Vias immer direkt angeschlossen. Bei KiCad gilt der Abstand der Zone, Netzklassen-Abstände werden nicht ausgewertet. Flächen ohne Umriss in der Datei (freie Kupferformen) bleiben unverändert.
- **Bauteile platzieren:** „Bauteil …" in der Werkzeugleiste (oder „Auf Platine platzieren" in der Bibliothek) hängt den Footprint an den Mauszeiger; R dreht, Klick setzt. Das Bauteil bekommt den nächsten freien Bezeichner, seine Pads haben zunächst kein Netz. Netze weist man rechts je Pad zu oder indem man eine Leiterbahn auf das Pad zieht. Bequemer kommt die Netzliste aus dem Schaltplan (siehe unten).
- **Projektdatei `.boardlab`:** die Platine im eigenen Modell als JSON (eingebettete STEP-Modelle als Base64), dazu der Schaltplan, eine Formatversion und die BoardLab-Version, die sie geschrieben hat (`app`). Ältere Formate stellt das Laden schrittweise um, eine Datei aus einer neueren Version wird mit Meldung abgelehnt. Die Originaldatei einer eingelesenen Platine wird nie überschrieben; als `.kicad_pcb` (KiCad 8) speichern geht, zurück nach Altium nicht.

## Editor-Grundlagen, eigene Bauteile, Autorouter

- **Auswahl und Verschieben** (`src/core/edit/edit.ts`): Ziehen im Leeren spannt einen Rahmen auf (gewählt wird, was ganz darin liegt; Umschalt ergänzt, Strg+A wählt alles). Ziehen verschiebt die ganze Auswahl; Leiterbahnen, die an einer verschobenen Leiterbahn oder einem verschobenen Via hängen, wandern mit ihrem Endpunkt mit. Die Ansicht schiebt man mit der rechten oder mittleren Maustaste. `W` setzt Bauteile auf die andere Seite (gespiegelt, Lagen getauscht).
- **Umriss**: Werkzeug „Umriss" zeigt die Ecken als Griffe (ziehen, Doppelklick auf eine Kante fügt ein, Rechtsklick entfernt), dazu Rechteck mit Eckenradius, freies Zeichnen und Ausschnitte. Der Umriss ist ein Vieleck; Rundungen (`src/core/edit/fillet.ts`, Test `npx tsx tests/fillet.ts`) sind tangentiale Bögen aus Stücken ≤ 0,15 mm. Eine schon runde Ecke wird an ihren kleinen Knicken wiedererkannt, so lässt sich der Radius ändern.
- **Skizze** (`src/core/sketch/sketch.ts`, `build.ts`, Oberfläche `src/renderer/src/sketchMode.tsx`, Test `npx tsx tests/sketch.ts`): Unbekannte sind x/y jedes freien Punkts und die Kreisradien. Gelöst wird mit Gauß-Newton in Minimalnorm (dx = Jᵀ(JJᵀ+μI)⁻¹(−r)), damit nur so wenig wie nötig wandert. Freiheitsgrade und vollständig bestimmte Punkte kommen aus Rang und Nullraum der Jacobi-Matrix; eine Abhängigkeit, die den Rang nicht erhöht, ist überzählig und wird abgelehnt (Maß stattdessen getrieben). Radien ohne eigenes Maß bleiben beim Umbemaßen als weiche Vorgabe erhalten. Projektion erkennt Rundungen im Umriss (`cornerInfo`) und legt Bögen mit Mittelpunkt an. Skizzen liegen je Lage in `Board.sketches`; Druckgrafik aus der Skizze trägt `sketch: true` und wird beim erneuten Übernehmen ersetzt. Ändern-Werkzeuge in `modify.ts` (Test `npx tsx tests/sketch-modify.ts`): Schnittpunkte aus Gerade/Kreis-Grundformen, begrenzt auf Strecke bzw. Bogenwinkel; neue Enden liegen per „Punkt auf Kurve" auf der schneidenden Kante; Versatz koppelt alle Seiten über die Abhängigkeit `equalOffset`. Parameter (`params.ts`, Test `npx tsx tests/sketch-params.ts`): `Board.params` hält Name und Formel, Maße tragen optional `expr` (bei Radiusmaßen im angezeigten R/Ø); `applyParams` rechnet alle Formeln aller Skizzen in mehreren Durchgängen und löst über `setDimension` – schlägt das fehl, bleibt die Platine unverändert.
- **Kupferflächen**: Werkzeug „Fläche" zeichnet einen Umriss auf der aktiven Lage, „Ganze Lage" füllt die Platine. Netz, Lage, Abstände, Anschlussart, Vorrang und Inselentfernung sind je Fläche einstellbar; gefüllt wird mit `pour.ts`.
- **Sprung Schaltplan ↔ Layout**: Ein gewähltes Bauteil wird beim Wechsel des Reiters im anderen Editor ausgewählt und in die Mitte geholt („Im Schaltplan" bzw. „Im Layout zeigen").
- **Eigene Bauteile** (`src/core/library/symgen.ts`, `fpgen.ts`, `ownParts.tsx`): Symbole und Footprints werden beschrieben, nicht gezeichnet – ein Symbol ist eine Pin-Tabelle (auch aus Text eingefügt), ein Footprint ein Satz Maße oder eine Pad-Tabelle. Gespeichert wird die Beschreibung unter `BoardLab-Bibliothek/eigene`; Footprint-Kürzel sind `Eigene:Name`, `LCSC:C1234` oder `Bibliothek:Name` (`partSource.ts`). Freies Zeichnen von Symbolgrafik gibt es nicht.
- **Verschieben hält Verbindungen** (`moveItems` in `src/core/edit/edit.ts`): Ein Leiterbahnende auf einem Pad oder Via, das nicht mitwandert, bleibt dort (die Bahn wird gedehnt, mit 45°-Knick, solange „Beliebige Winkel zulassen" aus ist); Leiterbahnen auf Pads eines verschobenen Bauteils wandern mit.
- **Paralleles Verlegen und Mäander** (`src/core/edit/routeTools.ts`, Test `npx tsx tests/routetools.ts`): Im Leiterbahn-Werkzeug sammelt Umschalt+Klick mehrere Startpunkte; danach führen Klicks das ganze Bündel mit gleichem Abstand (Gehrung in den Knicken, gestaffelter Einlauf), Enter übernimmt. Eine einzelne gerade Leiterbahn lässt sich unter „Mäander (Zickzack)" durch einen Mäander ersetzen (Ausschlag, Schenkelabstand, Seite, Ziellänge). Das Bündel endet frei, nicht auf Zielpads; Kollisionen zeigt die Regelprüfung.
- **Freie Platinenform** (`src/core/import/outlineFile.ts`, Test `npx tsx tests/outline.ts`): Im Werkzeug „Umriss" übernimmt „Umriss aus SVG oder DXF …" die größte geschlossene Kontur als Umriss und die Konturen darin als Ausschnitte; „Zeichnung: Breite" skaliert. Beispiel: `beispiele/Umriss-Herz.svg`.
- **Feinschliff** (`src/core/edit/finish.ts`, Test `npx tsx tests/finish.ts`): Teardrops sind feste Kupferformen mit Kennung (`Zone.tear`) und werden nach dem Verschieben von Bahnen neu gesetzt; Stitching-Vias tragen `Via.stitch` und entstehen nur, wo das Netz auf zwei Lagen Fläche hat und auf jeder Lage der Regelabstand passt. Text wird per Klick gesetzt und in der Liste bearbeitet, ein Logo wird zeilenweise aus Strichen gefüllt (Innenkonturen bleiben frei).
- **EasyEDA** (`src/core/easyeda/importPro.ts`, `importStd.ts`, Tests `tests/easyeda.ts`, `tests/easyeda-std.ts`): Pro rechnet in mil mit y nach oben, Standard in 10 mil mit y nach unten und fertig gedrehten Bauteilteilen. Kupferflächen aus Standard-Dateien werden mit Umriss und Abstand übernommen und neu gefüllt. Die Arbeitsdateien `.eprj` und `.eprj2` sind Datenbanken und werden direkt gelesen (`tests/easyedaDb.ts`).
- **Ausweichen und Netz fertig verlegen** (`src/core/edit/pathfind.ts`, Test `npx tsx tests/pathfind.ts [Platinen]`): Sperrraster je Lage aus fremdem Kupfer plus Regelabstand und halber Bahnbreite, A*-Suche in acht Richtungen, danach auf wenige 45°-Stücke gezogen. Im Leiterbahn-Werkzeug weicht die Bahn damit aus (Haken „Hindernissen ausweichen"); unter „Offene Verbindungen" verlegt „verlegen" ein Netz samt Vias. Gegossene Flächen gelten nicht als Hindernis (sie werden neu gefüllt). An Feinraster-Pads wird die Bahn auf die Padbreite verschmälert. Kein Ersatz für Freerouting bei dichten Platinen – es wird Netz für Netz verlegt, nichts verdrängt.
- **Sauber bauen** (`pathfind.ts`, `routeAll.ts`, Test `npx tsx tests/clean.ts`): `fanoutPads` bindet SMD-Pads eines Netzes mit Fläche über Stichleitung und Via an (nur mit Regelabstand, Fluchtwege der Nachbarpins bleiben frei, bereits angebundene Pads bleiben); `routeAll` verlegt alle Netze in der Reihenfolge Leistung → Anbinden → Signale → Masse-Reste und versucht es mit umgestellter Reihenfolge erneut, wenn etwas offen bleibt; `viaFits` prüft ein Via vor dem Setzen. Das Leiterbahn-Werkzeug setzt einen gesperrten Weg nicht (Strg+Klick erzwingt).
- **Demo-Platine** (`src/core/demo.ts`, `demoRoutes.ts`): Bauteile und Umriss stehen im Code, die Verdrahtung erzeugt `npx tsx tools/build-demo.ts` mit genau diesen Werkzeugen und schreibt nur ein Ergebnis ohne Fehler in der Regelprüfung. Nach Änderungen an Bauteilen der Demo das Skript neu laufen lassen.
- **Strom je Leiterbahn** (`src/core/current/ampacity.ts`, Test `npx tsx tests/ampacity.ts [Platinen]`): Stromangabe je Netz (`rules.netCurrent`) oder je Netzklasse (`current`); bewertet jedes Stück nach IPC-2221 für 10/20/30 K Erwärmung mit dem vollen Netzstrom (strenger Fall, keine Verzweigung). Vias zählen als abgewickelte Hülse mit 18 µm; ein zu schwaches Via ist nur ein Hinweis, weil mehrere sich den Strom teilen. „verbreitern" ändert nur die Breite – ob der Platz reicht, zeigt danach die Regelprüfung.
- **Preisschätzung und günstigere Teile** (`src/core/export/price.ts`, Test `npx tsx tests/price.ts`; Teilevorschläge siehe JLC-Optimierer): Die Preise stehen als Tabelle `JLC_PRICES` im Code (Stand im Feld `checked`) und sind eine grobe Schätzung – bei Preisänderungen dort anpassen. Teilevorschläge kommen nur aus `src/core/export/jlcOptimize.ts` (Test `npx tsx tests/jlcOptimize.ts`): Ersatz für Extended-Teile, Nummernvorschlag für SMD-R/C ohne LCSC-Nummer und günstigere gleichwertige Teile ohne Klassenwechsel – alles mit denselben strengen Kriterien auf dem wöchentlich gespeicherten Basic-/Preferred-Sortiment (`/ext/jlc/stock`). Werte lesen (`parseOhms`, `parseFarads`): `passiveValues.ts`.
- **Bestellampel** (`src/core/export/order.ts`, `orderPanel.tsx`, Test `npx tsx tests/order.ts`): rechnet ohne Netz; „Bestand und Preise abrufen" fragt je LCSC-Nummer die öffentliche Teileseite ab. Die Bestückungsliste nennt die Mitte der gelöteten Pads und die auf die Katalog-Nulllage umgerechnete Drehung; nicht belegte Drehungen werden einzeln genannt (`cplZero.ts`, Test `tests/cpl.ts`).
- **Autorouter** (`src/core/export/dsn.ts`, `routePanel.tsx`, Route `/ext/route/*`): schreibt Specctra-DSN (je Bauteil ein Bild mit fertig gedrehten Pads, Netzklassen aus den Regeln, vorhandene Verdrahtung auf Wunsch geschützt, Kupferflächen auf Wunsch als Versorgungsflächen – der Router führt deren Pins dann nur kurz an die Fläche; Abstand innerhalb einer Netzklasse als eigene Paare der Abstandstabelle) und liest die Session zurück. Freerouting wird unter `BoardLab-Bibliothek/tools`, am eingetragenen Pfad oder an den üblichen Installationsorten gesucht; die .jar braucht Java, die `freerouting-cli.exe` (Windows-Paket der Freerouting-Releases) nicht. Hat die Platine keine eigenen Regeln, wird mit den Maßen verlegt, die sie schon hat (häufigste Breite und Via-Größe), nicht an der Fertigungsgrenze. Geprüft: Schreiben und Lesen (`tests/dsn.ts`) und der echte Lauf mit Freerouting 2.6.0 (`npx tsx tests/freerouting.ts [Platinen]`, nicht Teil von `npm test`): Demo-Platine und beide Altium-Platinen werden ohne ihre Verdrahtung vollständig neu verlegt, die Regelprüfung meldet danach nichts, was das Original nicht auch hat. Ohne Einrichtung geht es über „DSN speichern" und „SES einlesen".
- **JLCPCB-Sortiment** (Route `/ext/jlc/stock`): alle Basic- und Preferred-Teile in einer Datei (`online/jlc-sortiment.json`, rund 1,5 MB), im Reiter „LCSC" ohne Netz filterbar; Preise und Bestand tragen das Datum des Abrufs.
- Tests: `npx tsx tests/edit.ts`, `tests/ownparts.ts`, `tests/dsn.ts`.

## Regeln und Regelprüfung (`src/core/rules.ts`, `src/core/drc.ts`)

- **Fertigungsprofil** (`FAB_PROFILES`): JLCPCB für 1–2 Lagen und Multilayer, je 1 oz und 2 oz. Die Zahlen stammen von jlcpcb.com/capabilities/pcb-capabilities (abgelesen 12/2026) und stehen mit Quelle im Profil. Das passende Profil wird aus Lagenzahl und Kupferdicke gewählt.
- **Entwurfsregeln** (`Board.rules`): Kupferabstand, Mindestbreite, Via-Maße, Kantenabstand, dazu **Netzklassen** (Netze oder Muster wie `V*` mit eigenem Abstand, internem Abstand und Mindestbreite) und eigener Abstand an einzelnen Bauteilen (Feinraster). Neue Entwürfe starten mit Reserve (0,15 mm), eingelesene Platinen an der Fertigungsgrenze.
- **Aus Altium** werden übernommen: Grundregeln (Clearance, Width, RoutingVias, BoardOutlineClearance mit Geltungsbereich All), Netzklassen samt Klassenregeln (`InNetClass`), Regeln über aufgezählte Netze (`InNet('A') or InNet('B')` wird zur Klasse mit dem Regelnamen), Abstand innerhalb einer Klasse und `InComponent`-Abstände. KiCad-Regeln und -Netzklassen kommen aus der `.kicad_pro` neben der Platine.
- **DRC** (`runDrc`): Kurzschlüsse, offene Verbindungen, Kupferabstand je Netzpaar (auch netzloses Kupfer), Leiterbahnbreite, Via-Bohrung/-Durchmesser/-Restring, Restring an Durchsteckpads (Minimum = Fehler, Empfehlung = Hinweis), Bohrungsgrößen, Bohrabstand, Bohrung zu fremder Leiterbahn, Kantenabstand von Bahnen/Vias/Pads/Flächen, Bauteile neben der Platine, Bauteilkollision (Courtyard, sonst Hülle der Pads), Lötstoppsteg zwischen Pads, Bestückungsdruck (auf Pads, Linienbreite, Schrifthöhe), Platinengröße, Längengruppen und Differenzpaare, Leiterbahnen außerhalb des 45°-Rasters (Hinweis, abschaltbar mit `rules.anyAngle`). Läuft auf den Testplatinen in 40–180 ms und deshalb nach jeder Änderung.
- **Oberfläche**: Reiter Layout → „Regelprüfung" (nach Art gruppiert, Klick springt zur Stelle, Markierung in der Zeichnung) und „Regeln und Netzklassen". Der Reiter Prüfung zeigt je Art eine Zeile. MCP: `run_drc`, `get_rules`, `set_rules`, `set_net_class`.
- **Grenzen**: Schlitze zählen beim Bohrabstand mit ihrer schmalen Seite; Kollision ohne Courtyard nur über die Pads; Druck-zu-Druck und Stichleitungen fehlen (spitze Winkel prüft `src/core/dfm`); die Regelprüfung prüft keine Impedanz (die Breite dafür liefert der Rechner).

## Entwurfsprüfung (`src/core/review/`)

- **Regelbasis** (`designReview`): arbeitet auf der Netzliste der Platine (Bezeichner, Werte, Pad-Nummern, Netznamen; Pin-Namen aus dem Schaltplan, wenn vorhanden). Regeln: USB-C-Abschluss an CC1/CC2, I²C-Pull-ups samt Mindestwert, LED-Vorwiderstand und Strom, adressierbare LEDs (Stützkondensator, 3,3-V-Signal an 5-V-LEDs), Quarz-Lastkondensatoren, Reglerkondensatoren, MOSFET-Gate ohne Ableitwiderstand, Reset/Enable ohne Pull, benannte Netze mit nur einem Anschluss. Jeder Befund trägt seine **Quelle** (Spezifikation oder Datenblattstelle) und erscheint im Reiter Prüfung.
- **MCP**: `design_review` liefert Regelbefunde, Schaltungstext und Auftrag – damit prüft Claude in Claude Code ohne eigenen API-Schlüssel.
- **Stand**: Regelbasis mit Tests (`tests/review.ts`) und an 15 echten Platinen auf Fehlalarme angesehen. Von 40 absichtlich eingebauten Schaltungsfehlern meldete sie zuletzt 26 (`tests/pruefung-fehlerbilder.ts` hält die gefundenen fest). Einen eigenen KI-Aufruf gibt es bewusst nicht (er würde Geld kosten); im Reiter Prüfung lässt sich der Prüfauftrag als Text kopieren.
- **Grenzen**: Was die Prüfung grundsätzlich nicht sieht, steht als Liste in `blind.ts` und erscheint in der Hilfe. Ohne Pinnamen (Altium, EasyEDA Standard, EAGLE-Platine allein) greifen viele Regeln nicht und melden „nicht geprüft“.

## Schaltplan-Editor (`src/core/schematic/`, `src/renderer/src/schematicView.tsx`)

- **Einstieg:** „Neu" in der Kopfzeile legt eine leere Platine (80 × 60 mm, zwei Lagen, Größe im Schaltplan-Reiter änderbar) an und öffnet den Reiter „Schaltplan". Der Reiter steht auch bei importierten Platinen zur Verfügung; dort werden Bauteile am Bezeichner erkannt.
- **Bedienung:** „Bauteil …" (B) öffnet die Bibliothek, „In den Schaltplan setzen" hängt das Symbol an den Mauszeiger (R dreht, X spiegelt, Klick setzt, mehrfach bis Esc; bei mehrteiligen Bauteilen folgen die Teile B, C … nacheinander). Draht (W) mit rechtwinkliger Führung, K wechselt die Knickrichtung. Netzname (L), Versorgung (P: Masse-Symbol oder Versorgungspfeil mit frei wählbarem Namen), „✕ offen" (Q) markiert bewusst unbeschaltete Pins. Auswahl (S): ziehen verschiebt, Drahtenden und Versorgungssymbole an den Pins gehen mit. Strg+Z/Y, Entf, F wie im Layout.
- **Verbindungsregeln (`buildNetlist`):** Was sich an einem Punkt trifft, ist verbunden – auch ein Drahtende, Pin oder Netzname mitten auf einem Draht. Zwei Drähte, die sich nur kreuzen, sind nicht verbunden. Gleiche Netznamen und gleich benannte Versorgungssymbole verbinden über das ganze Blatt; verdeckte Versorgungspins hängen am Netz ihres Pin-Namens. Netze ohne Namen heißen nach ihrem ersten Pin, z. B. `Net-(R1-2)`.
- **Prüfung:** offene Pins, Netze mit nur einem Anschluss, Drähte und Netznamen ohne Anschluss, doppelte oder fehlende Bezeichner, Bauteile ohne Footprint, mehrere Ausgänge auf einem Netz, verschieden benannte Netze, die verbunden sind. Ein Klick auf den Eintrag springt hin.
- **Footprint:** kommt aus der Bibliothek, wenn das Bauteil einen festen hat; sonst rechts eintragen (`Bibliothek:Name`) oder mit „Footprint aus der Bibliothek wählen …" suchen und zuweisen.
- **Auf Platine übernehmen (`syncToBoard`):** Bauteile, die auf der Platine fehlen, werden mit ihrem KiCad-Footprint rechts neben die Platine gelegt; vorhandene bleiben liegen. Die Pads aller Schaltplan-Bauteile bekommen das Netz ihres Pins (Pin-Nummer = Pad-Nummer), offene Verbindungen erscheinen im Layout als Luftlinien. Erneutes Übernehmen nach Änderungen passt nur die betroffenen Pads an. Gemeldet werden fehlende Footprints, Pins ohne passendes Pad und Bauteile, die nur auf der Platine vorkommen.
- **Schaltungsbausteine** (`src/core/schematic/blocks.ts`, Test `npx tsx tests/blocks.ts`): „Baustein …" setzt eine fertige Teilschaltung unter den vorhandenen Schaltplan – Bauteile mit Werten nach Datenblatt-Grundschaltung und LCSC-Nummern aus dem JLC-Basic-Sortiment, verbunden über Netznamen. Die Anschlussnetze sind umbenennbar (gleiche Namen verbinden Bausteine), interne Netze werden bei mehrfachem Einsetzen eindeutig nummeriert. Beim Übernehmen landen die Bauteile eines Bausteins als vorplatzierte Gruppe neben der Platine.
- **Grenzen:** ein Blatt, keine Busse, keine hierarchischen Blätter, keine freien Texte oder Linien. Footprints für die Übernahme nur aus der KiCad-Bibliothek (LCSC/EasyEDA-Bauteile haben noch kein Schaltsymbol). Leiterbahnen auf der Platine behalten ihr altes Netz, wenn der Schaltplan ein Netz ändert – die Layout-Prüfung zeigt das als Kurzschluss bzw. offene Verbindung. Kein Rückweg Platine → Schaltplan, kein Import von KiCad-/Altium-Schaltplänen, die Schaltungssimulation rechnet weiter aus der Platine. Prüfen: `npx tsx tests/schematic.ts`.

## Hilfe und Tutorials (`src/renderer/src/help/`)

- **Inhalte:** `topics.ts` (Themen mit Absätzen, Schrittfolgen, Tipps, Tastentabellen und Bildern), `tours.ts` (Tutorials). Neue Bedienelemente bekommen `data-help="<Themen-Kennung>"`; in Seitenleisten genügt die Marke an der Abschnittsüberschrift (`h3`), alles darunter gehört dazu.
- **F1:** `context.ts` sucht vom Element unter dem Mauszeiger nach außen die nächste Marke, sonst die des fokussierten Feldes, sonst das Thema des offenen Reiters. Esc oder F1 schließt.
- **Bilder:** `npm run help:shots [Name …]` baut die Oberfläche in einen temporären Ordner, erzeugt eigene Beispieldaten, stellt je Bild die Ansicht in einem unsichtbaren Electron-Fenster her (Skript `tools/help-shots.cjs`), vermisst die markierten Elemente und legt `src/renderer/public/help/<Name>.jpg` und `shots.json` ab. Nummern, Rahmen und Pfeile zeichnet die Hilfe darüber – Legendentexte lassen sich ohne neues Bild ändern. Mit `--stand=<Ordner>` bleibt der Bau für weitere Läufe liegen.
- **Tutorials:** Jeder Schritt zeigt auf ein Element (`find`), gilt als erledigt, wenn `done()` wahr wird oder das Ziel angeklickt wurde; Erklärschritte (`info`) gehen mit „Weiter". Das Overlay lässt alle Klicks zur App durch; liegt das Ziel außerhalb des sichtbaren Bereichs, wird einmal hingescrollt.
- **Woher die Zahlen stammen:** Genauigkeitsangaben in Hilfe und README kommen aus den Referenztests; ändert sich dort etwas, beide Stellen anpassen.
- **Prüfen:** `npx tsx tests/help.ts` – alle Marken, Verweise, Tutorials und Bildmarkierungen gehören zu vorhandenen Themen.

## Assistent in der Anwendung (`src/assistant/`, `src/main/assistant.ts`, `src/renderer/src/assistantPanel.tsx`)

Das Chatfenster spricht mit Claude, ohne dass BoardLab einen API-Schlüssel kennt:

- **Claude Code als Unterprozess** (`claude.ts`): BoardLab sucht `claude.exe` (PATH, Claude-Desktop-App, npm, eigene Angabe `claudePath` in den Einstellungen) und startet es je Frage mit `-p --output-format stream-json`. Die Frage geht über die Standardeingabe, die Antwort kommt zeilenweise als JSON zurück (`parseLine`). Das Gespräch wird mit `--resume` fortgesetzt.
- **Schutz vor Kosten:** `cleanEnv` entfernt `ANTHROPIC_*`, `CLAUDE_CODE_USE_*` und verwandte Variablen. Meldet der Start `apiKeySource` ≠ `none`, wird der Prozess sofort beendet. `claude auth status` entscheidet vorab, ob die Anmeldung ein Abo ist (`billedMethod`).
- **Nur BoardLab-Werkzeuge:** `--tools ""`, `--strict-mcp-config`, `--allowedTools mcp__boardlab`, `--setting-sources ""` – keine eingebauten Werkzeuge (Dateien, Shell, Web), keine fremden MCP-Server, keine Nutzer-Einstellungen.
- **Live-Brücke** (`live.ts`): Der Hauptprozess öffnet einen MCP-Server über HTTP auf 127.0.0.1 mit zufälligem Port und Einmal-Schlüssel. Vor jedem Werkzeug holt er das offene Projekt aus der Oberfläche (nur wenn es sich geändert hat), nach einer Änderung schiebt er es als einen Rückgängig-Schritt zurück. Aufrufe laufen nacheinander. `open_project`/`save_project` gibt es hier nicht – gespeichert wird vom Nutzer.
- **Werkzeuge** (`src/mcp/tools.ts`): dieselbe Liste wie der MCP-Server unten, nur ohne `open_project` und `save_project` (öffnen und speichern tut die Anwendung selbst).
- **Prüfen:** `npx tsx tests/assistant.ts` (Schutz, Ausgabe lesen, Brücke) und `npx electron-vite build && npx tsx tools/assistant-smoke.ts` (startet die gebaute Anwendung und ruft die Werkzeuge so auf wie Claude Code; ohne Anmeldung, es wird kein Gespräch geführt).
- **Lokale Modelle** (`local.ts`, `hardware.ts`, `ollamaSetup.ts`, `src/renderer/src/localSetup.tsx`): Im Modus *Lokal* führt der Hauptprozess die Gesprächsschleife selbst – gegen Ollama (`/api/chat`, NDJSON, `num_ctx` 32768) oder einen OpenAI-kompatiblen Server (LM Studio :1234, llama.cpp :8080, Jan :1337; eigene Adresse nur im lokalen Netz). Die Werkzeuge kommen über einen MCP-Client von derselben Live-Brücke, also mit Abgleich und Rückgängig-Schritten. Denkmodus wird je Modell gedrosselt (`thinkFor`: Qwen3 aus, gpt-oss niedrig), Werkzeugaufrufe im Antworttext werden erkannt (`callsInText`), Wiederholungen abgebrochen. `hardware.ts` erkennt Grafikkarten und empfiehlt ein Modell; `ollamaSetup.ts` lädt, prüft (Authenticode) und installiert Ollama und lädt Modelle mit Fortschritt.
- **Prüfen (lokal):** `npx tsx tests/local.ts` (Schleife gegen nachgebaute Server, Empfehlungen für verschiedene Rechner) und mit laufendem Ollama `npx tsx tools/local-smoke.ts [modell]` bzw. `npx electron-vite build && npx tsx tools/local-app-smoke.ts [modell]` (Umschalter, Einrichtungsdialog, Auftrag über die Oberfläche).
- **Grenzen:** Die Anbindung an Claude Code ist mit nachgebauten Antworten getestet; ein Gespräch mit echter Anmeldung gehört nicht zu den automatischen Tests (die Anmeldung macht jeder selbst). Rückfragen mit Antwort-Knöpfen (`ask_user`) und der Entwurf mit Phasen und Freigabe sind gebaut.

## MCP-Server (`src/mcp/`)

BoardLab lässt sich von jeder KI bedienen, deren Programm MCP kann (ChatGPT-Desktop-App und Codex, Claude, Antigravity, Gemini CLI, VS Code mit Copilot, Cursor, LM Studio und andere). Der Server arbeitet ohne Fenster direkt auf Projektdateien und nutzt denselben Kern wie die Anwendung.

- **Einrichten:** in der installierten App unter **KI verbinden (MCP)** mit einem Klick (`src/net/kiProgramme.ts`, `src/main/claudeConnect.ts`, `src/main/tomlEdit.ts`). Programme, die eine Adresse verlangen, bekommen eine auf 127.0.0.1 mit Zugangskennung, von Haus aus aus (`src/main/httpAnschluss.ts`). Aus dem Quelltext von Hand, hier für Claude Code: `claude mcp add boardlab -- cmd /c <Projektordner>\boardlab-mcp.cmd` (einmalig; danach stehen die Werkzeuge in jeder Sitzung bereit). Für andere Programme: Befehl `cmd`, Argumente `/c <Projektordner>\boardlab-mcp.cmd`, Übertragung stdio.
- **Arbeitsweise:** Es ist immer ein Projekt im Speicher geöffnet (`open_project` für alle lesbaren Formate oder `new_project`). Erst `save_project` schreibt eine `.boardlab`-Datei; KiCad-/Altium-Dateien werden nie überschrieben. Die laufende Anwendung sieht Änderungen dieses Servers nicht live (dafür gibt es den Assistenten in der Anwendung, siehe oben) – die Datei wird dort geöffnet.
- **EasyEDA Pro im Wechsel:** `easyeda_project` (anlegen, öffnen, Teile suchen), `easyeda_schematic` (Teile per LCSC-Nummer, Netze), `easyeda_board` (Schaltplan übernehmen, Umriss auch als freie Form, Lagen, Anordnung, Sperrflächen, Löcher, Texte, Flächen, mit dem Autorouter von EasyEDA verlegen, einzelne Bahnen und Vias), `easyeda_check` (beide Prüfungen, Vergleich mit der letzten Runde, passende Änderung in EasyEDA) und `easyeda_push` (nur auf ausdrücklichen Wunsch: Anordnung und Kupfer aus BoardLab übertragen). Solange ein EasyEDA-Projekt offen ist, sind BoardLabs ändernde Werkzeuge gesperrt. BoardLab spricht dafür mit dem MCP-Server, den EasyEDA Pro selbst mitbringt (`easyeda-pro.exe --mcp stdio`), und arbeitet im Projektordner (`.eprj3`). Sicherungen liegen unter `%USERPROFILE%\.boardlab\easyeda`. Ohne EasyEDA Pro steht nur `easyeda_project` in der Liste. Code: `src/mcp/easyedaTools.ts`, `src/mcp/easyeda/`, `src/core/easyeda/wechsel.ts`, `src/core/easyeda/kupfer.ts`.
- **Werkzeuge:** Projekt (`new_project`, `open_project`, `save_project`, `project_summary`, `set_layers`, `snapshot`), Bibliothek (`search_library`, `get_symbol`, `get_footprint`, `list_blocks`, `place_block`), Schaltplan (`schematic_apply`, `schematic_netlist`, `renumber_refs`, `sync_to_board`), Bauteiltabelle (`parts_table`, `set_part_fields`), Platine (`list_components`, `list_nets`, `net_overview`, `set_outline`, `add_hole`, `place_parts`, `route_all`, `reroute_nets`, `add_track`, `add_via`, `add_pour`, `add_test_point`, `add_fiducials`, `check_layout`), Prüfung und Regeln (`run_checks`, `design_review`, `run_drc`, `get_rules`, `set_rules`, `set_net_rules`, `set_stackup`), Rechner (`calc_trace`, `calc_impedance`, `calc_clearance`, `calc_resistors`), Simulation (`sim_run`, `sim_analyze`; darin auch Streuung und Einzelfehler), Entwurf (`plan_design`, `suggest_design`, `build_design`, `auto_place`, `score_design`, `export_fab`, `check_fab_package`), Bild (`view_board`), Gehäuse (`enclosure`: einstellen, prüfen, ansehen, 3MF/STL/STEP ausgeben; `src/mcp/caseTool.ts`, Test `tests/gehaeuseMcp.ts`). Die Wissenssuche (`search_knowledge`) gibt es nur im Assistenten der Anwendung, nicht im eigenständigen Server. Von Hand baut Claude in wenigen Aufrufen: `schematic_apply` (alle Bauteile und Netze, ganz oder gar nicht), `set_outline` (Rechteck, Kreis, Vieleck, Rahmen mit Armen), `place_parts` (viele Bauteile, auch „neben U1:VDD" oder an der Kante) und `set_net_rules`. Die früheren Einzelwerkzeuge (`schematic_connect`, `move_component` …) nimmt der Server weiter an, bietet sie aber nicht mehr an (`src/mcp/handTools.ts`, Test `tests/hand.ts`). Die Liste ist kurz gehalten (unter 45.000 Zeichen, `src/mcp/toolList.ts`, Test `tests/werkzeugliste.ts`): In Beschreibungen steht hinter `¦`, was nur `tool_help` und die Meldung bei falschen Angaben zeigen.
- **Schaltplan per KI:** `schematic_connect` zeichnet keine langen Drähte, sondern gibt jedem Pin eine kurze Stichleitung mit Netznamen bzw. bei GND, +5V usw. ein Versorgungssymbol – das bleibt lesbar und lässt sich im Reiter „Schaltplan" von Hand weiterbearbeiten. Ein Pin, der schon an einem benannten Netz hängt, wird nicht stillschweigend an ein zweites gelegt.
- **Schreiben** darf der Server nur in freigegebene Ordner (`BOARDLAB_MCP_DIRS`, mit `;` getrennt), in `Dokumente\BoardLab` und in den Ordner des offenen Projekts.
- **Prüfen mit jedem Modell:** `review_board` führt Schritt für Schritt durch die Schaltung (`src/core/review/boardSteps.ts`), prüft jede Antwort gegen die Platine (`src/core/review/evidence.ts`) und schreibt den Bericht. Ohne Schrittfolge liest `read` Bausteine oder die ganze Platine (`src/core/review/boardRead.ts`), `findings` nimmt Funde gesammelt an. `BOARDLAB_PROFIL=pruefen` oder `--profil=pruefen` bietet nur die 15 Werkzeuge dafür an (`src/mcp/profil.ts`). Bricht ein Programm lange Aufrufe ab, laufen sie als Auftrag weiter, das Ergebnis holt `get_result` (`src/mcp/auftrag.ts`, `BOARDLAB_AUFTRAG_MS`). Test: `tests/pruefenJedeKi.ts`.
- **Erweiterung für die Claude-Desktop-App:** `npm run mcpb` baut `dist/BoardLab-Claude-<Version>.mcpb` mit Selbstprüfung; `npm run dist` erzeugt sie mit.
- **Grenzen:** Bauteile nur aus der KiCad-Bibliothek, keine Verbindung zur laufenden Anwendung (dafür gibt es den Assistenten in der Anwendung).
- **Gemeinsam im Fenster:** Beginnt die KI ein Projekt, öffnet der Server BoardLab und arbeitet nach der Zustimmung des Nutzers am Projekt des Fensters (`src/net/gemeinsam.ts`, `src/mcp/mitarbeit.ts`, `src/mcp/oeffnen.ts`); sonst an einer eigenen Kopie. `BOARDLAB_APP=aus` schaltet das Öffnen ab. Test: `tests/gemeinsam.ts`.
- **Prüfen:** `npx tsx tests/mcp.ts` spielt über das echte Protokoll einen kleinen Entwurf durch (mit `cmd` als Argument über das Startskript).

## Online-Bauteilquellen (`src/net/ext.ts`, `src/core/library/online.ts`)

- Der Abruf läuft nur in Node (Hauptprozess bzw. Entwicklungsserver) unter `/ext/…`, weil die Server keine
  Browser-Anfragen zulassen. Gesendet werden nur Suchbegriff und Bauteilnummer.
- Quellen: `jlcpcb.com` (Suche), `wmsc.lcsc.com` (Kennwerte, Preise, Datenblatt), `easyeda.com` /
  `modules.easyeda.com` (Footprint, Symbol-Pins, STEP-Modell). **Das sind keine dokumentierten Schnittstellen**
  – sie können sich jederzeit ändern. Footprints und Modelle gehören EasyEDA/JLCEDA: nur für eigene Entwürfe.
  BoardLab ist mit JLCPCB, LCSC, EasyEDA, DigiKey, KiCad, Altium oder Autodesk nicht verbunden; die Namen dienen nur
  zur Beschreibung, mit welchen Daten und Programmen BoardLab zusammenarbeitet.
- Zwischenspeicher im Bibliotheksordner: `online/parts/<C-Nummer>.json` (7 Tage), `online/models/<uuid>.step`,
  `datasheets/<C-Nummer>.pdf`. Fällt das Netz aus, wird der alte Stand verwendet.
- EasyEDA-Footprints: Einheit 10 mil. Das 3D-Modell wird gedreht (`c_rotation`, R = Rz·Ry·Rx), mit der
  Grundflächenmitte auf die Mitte des mitgelieferten Umrisses und mit der Unterkante auf `z` gesetzt – an
  SOT-223, USB-C und einer Stiftleiste nachgemessen. `c_origin` taugt dafür nicht (beim SOT-223 4 mm daneben).
  Annahme: Drehsinn mathematisch positiv; ließ sich nur für 0°/180° belegen, bei 90° und unsymmetrischen
  Teilen ist eine um 180° verdrehte Darstellung möglich. Pads mit freier Form werden als Rechteck genähert.
- DigiKey: offizielle Product Information API v4 mit eigenem Zugang (Client-ID/-Secret, in der Oberfläche
  einzutragen, gespeichert unter `%APPDATA%\BoardLab\settings.json`). Ohne Zugang nicht gegen echte Antworten
  geprüft – der Auswerter folgt der Dokumentation.
- Prüfen: `npx tsx tests/online.ts` (mit `--live` zusätzlich gegen die echten Server).

## Firmware (`src/core/firmware/`)

- `lexer.ts`, `parser.ts`, `compile.ts` – lesen eine C++-Teilmenge (Arduino-Sketch) und führen sie in einem eigenen Interpreter
  aus. Es entsteht kein JavaScript, ein Sketch kann nichts außerhalb der Simulation erreichen (`tests/firmwareSafe.ts`).
- `target.ts` – Zahlenregeln je Controller (ESP32 32 Bit, ATmega 16 Bit).
- `api.ts`, `runtime.ts` – Arduino-Funktionen, Uhr, Interrupts; Bibliotheken sind Attrappen mit festen Werten.
- `cosim.ts` – koppelt Firmware und Schaltung. Zeitschritte liegen auf den PWM-Flanken (Tastgrad exakt),
  aufgezeichnet werden Mittelwerte je Abtastintervall (grobe Zeitfenster zeigen die Dimmkurve statt Aliasing).
- Beim **Quelltext** ist die Dauer reiner Rechenbefehle ein Richtwert. Nicht unterstützt: template, Vererbung, eigene
  Tasks, Hardware-Timer, direkte Register, Busse.
- `kern.ts` – gemeinsame Schnittstelle aller Rechenkerne: Quelltext (`runtime.ts`), AVR (`avr.ts`, `avrChips.ts`) und RP2040
  (`rp2040.ts`). `kerne.ts` wählt den passenden. `Busse` ist der Platz für nachgebildete Bausteine an I²C, SPI und UART.
- `avr.ts` und `rp2040.ts` führen **fertige Programme** aus, auf Grundlage von avr8js und rp2040js (beide MIT). PWM entsteht aus
  den Registern, Eingänge und Wandler lesen die Schaltung zum richtigen Zeitpunkt. Das Bootrom des RP2040 liegt nicht bei;
  `rpBootrom.ts` bildet die im Datenblatt beschriebenen Funktionen nach.
- `lader.ts`, `dateien.ts` – HEX, ELF, UF2, BIN, Ordner und Zip lesen, prüfen und einordnen; `ablage.ts` merkt sie sich.
- `src/net/arduinoCli.ts` – übersetzt auf Wunsch mit einer vorhandenen Arduino IDE. Nichts wird mitgeliefert oder nachgeladen.
- Prüfen: `npx tsx tests/firmware.ts [datei.PcbDoc]`, `npx tsx tests/firmwareKern.ts`; in der gebauten App
  `npx tsx tools/firmware-app-smoke.ts [bildordner]`

## EMV (`src/core/emc/analyze.ts`)

Keine Feldsimulation. Je Bahnstück wird der Abstand zum nächsten Bezugskupfer (Masse- und große Versorgungsflächen)
bestimmt – Lagenabstand und seitlicher Versatz – und daraus Status und Schleifenfläche abgeleitet. Geprüft gegen
konstruierte Fälle (volle Fläche, Schlitz, keine Fläche, Kondensator nah/fern/fehlend, Netzspannungsabstand).
Dazu Weg der Abblockkondensatoren im Kupfer, Schlitze und die Induktivität der Schaltschleife (`tests/hotLoop.ts`, `loopL.ts`).
Lagenhöhen kommen aus dem Lagenaufbau; ist keiner gewählt, gilt ein Richtwert mit Rückfrage. Rückleiter am Netznamen (GND …) erkannt;
Netzspannung am Namen oder an Bauteilwerten („230V", „L/N") erkannt und über Sicherungen/Varistoren fortgesetzt.
Der Abstrahlungs-Überschlag (Ott, kleine Schleife, 3 m, Klasse B) dient nur zum Vergleichen von Varianten.
Prüfen: `npx tsx tests/emc.ts [datei.PcbDoc …]`

## Grenzen des thermischen Modells

Jede Kupferlage hat eine eigene Temperatur, verbunden durch FR4 und Via-Hülsen. FR4 leitet in der Ebene mit angenommen
0,6 W/(m·K), wirklich je nach Laminat 0,45 bis 0,8. Geprüft in `tests/thermalRef.ts` (exakte Lösungen), `thermalTracks.ts`
(IPC-2152) und `thermalJedec.ts` (53 veröffentlichte Werte); Zahlen siehe [oben](#wie-genau-die-rechnungen-sind). Jedes Bauteil hat zwei
Wärmepfade ab der Sperrschicht: zur Platine und zur Luft (`src/core/parts/resolve.ts`). Die Werte kommen aus der
eingebauten Datenbank (`src/core/parts/db.ts`, typische Datenblattwerte – gegenprüfen), aus der eigenen Bibliothek
(im Programm je Bauteiltyp editierbar) oder als Schätzung je Gehäusetyp. Kühlkörper sind Richtwerte je Bauform bei
freier Konvektion; Kollisionen benachbarter Kühlkörper werden nicht geprüft. Wärmeabgabe über Kabel und Stecker ist
nicht modelliert. Verlustleistungen werden aus Schaltung und Datenblattwerten vorbelegt; was fehlt, wird erfragt und
nicht eingerechnet. Beim unteren Transistor synchroner Wandler fehlen Totzeit und Sperrverzug.

## Entstehung und Lizenz

- **Entstehung:** BoardLab ist im Dezember 2026 entstanden. Programmiert wurde mit Unterstützung von
  [Claude Code](https://claude.com/claude-code) (KI-Programmierassistent von Anthropic); Anforderungen, Konzept,
  fachliche Vorgaben, Tests an echten Platinen und Abnahme kommen vom Autor. Der Code ist weitgehend von Claude Code
  nach diesen Vorgaben erzeugt; Commits tragen deshalb die Zeile `Co-Authored-By: Claude` (die automatischen
  Versions-Commits nicht).
- **Git-Historie:** Die öffentliche Historie beginnt mit dem Gesamtstand vom 07.12.2026 (Version 0.6.0). Die
  Entwicklung davor (Versionen 0.2 bis 0.5, siehe [CHANGELOG](CHANGELOG.md)) lief in einem privaten Repository.
- **Lizenz:** © 2026 aknodebugs. Alle Rechte vorbehalten – siehe [LICENSE](LICENSE). Ansehen, Ausprobieren und
  Begutachten (auch in Lehre und Prüfung) sind ausdrücklich erlaubt; Weitergabe und Weiterverwendung des Codes nur
  nach Absprache.
- **Inhalte Dritter:** Die mitgelieferte Grundbibliothek stammt aus den KiCad-Bibliotheken (CC-BY-SA 4.0 mit
  Ausnahme, Lizenztext in `resources/grundbibliothek`). Footprints, Modelle und Datenblätter von LCSC/EasyEDA
  werden zur Laufzeit abgerufen und gehören den Anbietern; im Repository liegen davon nur eine erzeugte
  Preis-/Kennwerttabelle (`src/core/design/prices.gen.ts`) und einige Testdaten (`tests/fixtures`).
  Verwendete Open-Source-Pakete stehen in `package.json` bzw. `package-lock.json`; die im Installer gebündelten
  mit Lizenztext in [`resources/THIRD-PARTY-NOTICES.txt`](resources/THIRD-PARTY-NOTICES.txt)
  (erzeugt von `tools/notices.mjs`).
