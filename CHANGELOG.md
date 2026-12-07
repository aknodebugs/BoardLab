# Änderungen

Jede Version steht hier unter „## <Version>". Der Abschnitt wird beim Veröffentlichen (`npm run release -- <Version>`)
zum Text des Releases auf GitHub – und erscheint so im Update-Fenster der installierten BoardLab-Anwendungen.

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
