# BoardLab – Anleitung mit Bildern

Diese Seite wird aus der eingebauten Hilfe erzeugt (in der App: **F1** über jedem Bedienelement). Die Bilder stammen aus der laufenden App; die orangen Nummern gehören zur Legende unter dem Bild.

## Inhalt

**Einstieg:** [Überblick: so ist BoardLab aufgebaut](#t-start) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Mitdenken: Ergänzungen mit Nutzen und Kosten](#t-assistant-mitdenken) · [Lokales Modell einlernen](#t-assistant-tune) · [Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen](#t-assistant-wissen) · [Platine öffnen, neu beginnen, speichern](#t-open) · [Automatische Sicherung und Wiederherstellen](#t-backup) · [Updates: neue Versionen von GitHub](#t-update) · [Hilfe und Tutorials benutzen](#t-help) · [Befehlspalette (Strg+K)](#t-palette) · [Tastenkürzel](#t-shortcuts)

**Ansicht:** [3D-Ansicht](#t-view) · [Echte 3D-Modelle automatisch zuordnen](#t-auto-models) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Gehäuse zum Drucken](#t-case)

**Schaltplan:** [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins](#t-sch-erc) · [Bezeichner neu nummerieren](#t-sch-number) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields) · [Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung](#t-sch-connect) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Vom Schaltplan auf die Platine](#t-sch-sync) · [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco)

**Layout:** [Layout: Überblick](#t-layout) · [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route) · [Leiterbahnbreite ändern, ganzen Pfad wählen, Einschnürung](#t-layout-width) · [Ansicht drehen und von unten ansehen](#t-layout-view) · [Fremde Bahnen wegschieben (Push-and-Shove)](#t-layout-shove) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open) · [Kupferflächen und Vias](#t-layout-pour) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [Ecken abrunden – mit Radius wie im CAD](#t-layout-fillet) · [Auf genaue Koordinaten setzen](#t-layout-coords) · [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Lagen – Kupfer, Druck und Umriss per Klick wählen](#t-layout-layers) · [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Abhängigkeiten](#t-sketch-constraints) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Bohrungen, Kupferflächen, Sperrbereiche](#t-sketch-features) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project) · [Regelprüfung im Layout](#t-layout-drc) · [Regeln und Netzklassen](#t-layout-rules) · [Strom je Leiterbahn](#t-layout-current) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc) · [Längenabgleich und Differenzpaare](#t-layout-length) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Prüfpunkte und Passermarken](#t-layout-testpoints) · [Hülse: Kupferdicke in Vias](#t-via-plating)

**Prüfen und Simulieren:** [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [ESP32-Pinregeln](#t-check-esp32) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics) · [Messen: Schaltung simulieren](#t-measure) · [Inbetriebnahme-Checkliste](#t-bringup) · [Datenblätter lesen und zitieren](#t-datasheets) · [Prüfungen: Soll gegen Ist](#t-expect) · [Schaltungsanalyse: Verlauf, Streuung, Fehler](#t-circuit-sim) · [Warnungen freigeben](#t-waivers) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Strom je Via](#t-current-vias) · [Wärme je Lage: Ober- und Unterseite](#t-thermal-layers) · [EMV-Analyse](#t-emc) · [Wärme: Messung gegen Rechnung](#t-thermal-measure) · [Schaltregler: heiße Schleife](#t-hot-loop) · [Steckverbinder zwischen Platinen](#t-connector-mate)

**Bestellen:** [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Preisschätzung und günstigere Teile](#t-bom-price) · [Fertiger vergleichen (Preis-Richtwert)](#t-bom-compare) · [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Bestückungsvorschau und Pin 1](#t-bom-assembly) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab)

**Bibliothek:** [Bibliothek: Symbole, Footprints, Online-Teile](#t-library)

## Einstieg

<a id="t-start"></a>
### Überblick: so ist BoardLab aufgebaut

*Links die Arbeitsschritte in ihrer Reihenfolge und darunter der Assistent, in der Mitte die Platine, rechts die Einstellungen zum gewählten Schritt.*

BoardLab führt eine Platine von der Idee bis zur Bestellung: **Schaltplan** zeichnen, auf die **Platine** übernehmen, **verlegen**, **prüfen** und die **Fertigungsdaten** für JLCPCB erzeugen. Fertige Platinen aus KiCad, Altium oder EasyEDA lassen sich genauso öffnen und prüfen.

![Das Hauptfenster mit geladener Demo-Platine](img/start.jpg)
*Das Hauptfenster mit geladener Demo-Platine*

**1** Datei öffnen, neuen Entwurf beginnen, Demo-Platine laden, Bibliothek · **2** Schrittleiste: die Arbeitsschritte von oben nach unten, mit Stand unter jedem Namen · **3** Arbeitsfläche – hier die 3D-Ansicht · **4** Seitenleiste: gehört immer zum gewählten Schritt · **5** Hilfe (auch mit F1) · **6** Assistent: in Worten sagen, was gebaut oder geprüft werden soll

#### Die Schritte

Die Leiste links ist in drei Abschnitte geteilt. Unter jedem Namen steht der Stand – zum Beispiel die Zahl der Bauteile, der offenen Verbindungen oder der Befunde. Der Pfeil oben in der Leiste klappt sie zu einer schmalen Nummernspalte zusammen; in schmalen Fenstern (unter etwa 1180 Pixel) geschieht das von selbst.

Rechts neben dem Namen zeigt ein **Punkt** den Stand der Prüfungen: **grün** in Ordnung, **gelb** Warnung, **rot** Fehler, **Ring** noch offen (zum Beispiel noch nicht gerechnet). Fährst du mit der Maus darüber, steht der Grund im Tooltip. Die Punkte rechnen kurz nach jeder Änderung neu.

#### Seitenleiste, Hell und Dunkel

Das Symbol mit dem geteilten Rechteck oben rechts (oder **Strg+B**) blendet die rechte Seitenleiste aus, wenn die Platine mehr Platz braucht. Daneben wechselt das Sonnen-/Mondsymbol das Design: **System** (folgt dem Betriebssystem), **Hell** oder **Dunkel**. Die Platinenansichten (Layout, Schaltplan, 3D, Zeichnungen und Datenblattvorschau) folgen dem Design: In Hell sind Hintergrund, Druck, Hervorhebungen und Beschriftung abgedunkelt, damit sie auf hellem Grund gut lesbar sind; Kupfer, Lötstopplack und 3D-Bauteile behalten ihre Farben. Das Umschalten gilt sofort, auch bei „System“. Die Wahl steht auch in der Befehlspalette unter „Design“.

- **Entwurf** – **Schaltplan** (Bauteile setzen, verdrahten, auf die Platine übernehmen), **Layout** (platzieren, Leiterbahnen verlegen, Regelprüfung) und **Ansicht** (die bestückte Platine in 3D).
- **Prüfen und simulieren** – **Prüfung** (alle Befunde in einer Liste), **Messen** (Oszilloskop, Multimeter, Firmware), **Strom & Wärme** (Ströme, Verluste, Erwärmung) und **EMV**.
- **Fertigen** – **Stückliste & Export**: Bestellampel, Preis, Gerber, Stückliste und Bestückungsdaten.

> 💡 **Tipp:** F1 öffnet die Hilfe immer zu dem, worüber die Maus gerade steht oder was gerade ausgewählt ist. Unter „Tutorials" führt dich BoardLab Schritt für Schritt durch die App.

Siehe auch: [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Platine öffnen, neu beginnen, speichern](#t-open) · [Hilfe und Tutorials benutzen](#t-help) · [Tastenkürzel](#t-shortcuts)

<a id="t-assistant"></a>
### Assistent: in Worten sagen, was gebaut werden soll

*Chatfenster links unten. Claude arbeitet über dein Claude-Abo direkt am offenen Projekt – ohne API-Schlüssel und ohne Abrechnung je Aufruf.*

Der Assistent sitzt links unter der Schrittleiste. Du schreibst, was du brauchst – „Baue eine Platine mit ESP32-S3, USB-C und 3,3-V-Regler", „Prüfe Schaltplan und Layout", „Verlege alle offenen Verbindungen" – und Claude erledigt es mit denselben Werkzeugen, die du auch von Hand bedienst. Jeder Schritt erscheint sofort in der App.

![Der Assistent, angemeldet und bereit](img/assistant.jpg)
*Der Assistent, angemeldet und bereit*

**1** Kopfzeile: grüner Punkt = mit dem Abo angemeldet; „Neu" beginnt ein neues Gespräch, der Pfeil macht das Fenster groß · **2** Vorschläge zum Anklicken · **3** Eingabe: Enter sendet, Umschalt+Enter macht eine neue Zeile · **4** Welches Claude-Modell arbeitet · **5** Senden – während der Arbeit steht hier „Anhalten" · **6** Die Änderungen erscheinen hier, während Claude arbeitet

#### Einmal einrichten

1. Die **Claude-Desktop-App** oder **Claude Code** muss installiert sein. BoardLab findet das Programm von selbst.
2. Im Assistenten auf **Mit Claude-Abo anmelden** klicken. Es öffnet sich ein Fenster, das dich im Browser mit deinem Claude-Konto anmeldet.
3. Nach der Anmeldung wird der Punkt neben „Assistent" grün. Das bleibt so, auch nach einem Neustart.

#### Was kostet das?

Nichts extra. Der Assistent benutzt **kein API-Konto**, sondern dein vorhandenes Claude-Abo – genauso, als würdest du in der Claude-App schreiben. Die Nutzung zählt zu deinem Abo-Kontingent.

- BoardLab entfernt vor jedem Start alle API-Schlüssel aus der Umgebung des Programms.
- Meldet Claude Code trotzdem eine Abrechnung über einen API-Schlüssel, bricht BoardLab das Gespräch sofort ab.
- Ist Claude Code mit einem API-Konto statt mit dem Abo angemeldet, startet BoardLab gar kein Gespräch und sagt dir das.

#### So arbeitet er

- Jeder Werkzeugaufruf steht als Zeile im Gespräch (grün = erledigt, rot = abgelehnt). Ein Klick darauf zeigt das Ergebnis.
- Jede Änderung ist **ein Rückgängig-Schritt**: mit **Strg+Z** nimmst du sie einzeln zurück.
- Du kannst währenddessen selbst weiterarbeiten – der Assistent sieht vor jedem Schritt den aktuellen Stand.
- Er kennt den offenen Schritt und das gewählte Bauteil. „Dreh das um 90°" genügt.
- Liegt eine Entscheidung bei dir (welche Variante, welcher Strom, darf etwas weg?), **fragt er nach**: Die Frage steht im Chat mit Antwortknöpfen, du kannst auch frei antworten.
- Vor riskanten Versuchen merkt er sich einen **Zwischenstand** und kann ihn zurückholen; **Alles prüfen** fasst Layout, Regelprüfung, Schaltplan und Entwurfsprüfung in einem Urteil zusammen.
- Er hat nur die BoardLab-Werkzeuge: kein Zugriff auf Dateien, kein Internet, keine Programme auf deinem Rechner. Gespeichert wird weiter von dir mit **Strg+S**.

#### Auf dem Startbildschirm

Ohne geöffnetes Projekt steht auf dem Startbildschirm ein Feld **Bauen lassen**: Beschreibe die Platine in einem Satz, der Assistent legt Projekt, Schaltplan und Platine an.

> ⚠️ **Achtung:** Der Assistent nimmt dir Arbeit ab, nicht die Verantwortung: Pinbelegung, Bauteilwerte und Footprints vor der Bestellung mit dem Datenblatt abgleichen und **Prüfung** sowie **Regelprüfung** ansehen.

> 💡 **Tipp:** Ohne Internet oder ohne Abo: oben im Assistenten auf **Lokal** umschalten – dann rechnet ein Modell auf deinem eigenen Rechner (siehe „Lokale KI").

> 💡 **Tipp:** Wer lieber im Claude-Fenster arbeitet: BoardLab bringt weiterhin einen eigenen MCP-Server mit, der `.boardlab`-Dateien bearbeitet. Der Assistent in der App ist bequemer, weil er am offenen Projekt arbeitet.

Siehe auch: [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Überblick: so ist BoardLab aufgebaut](#t-start) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Leiterbahnen verlegen](#t-layout-route) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-assistant-local"></a>
### Lokale KI: Assistent ohne Internet

*Der Assistent läuft auf Wunsch ganz auf deinem Rechner – im Flugzeug, ohne Anmeldung, ohne Kosten. BoardLab prüft die Grafikkarte, schlägt ein passendes Modell vor und richtet alles mit einem Klick ein.*

Oben im Assistenten schaltest du zwischen **Claude** (über dein Abo, braucht Internet) und **Lokal** um. Lokal rechnet ein freies Sprachmodell auf deiner Grafikkarte; Projekte und Gespräche verlassen den Rechner nicht. Die Werkzeuge sind dieselben, jede Änderung bleibt ein Rückgängig-Schritt.

![Einrichten: Rechner prüfen, Modell wählen, installieren](img/assistant-local.jpg)
*Einrichten: Rechner prüfen, Modell wählen, installieren*

**1** Was BoardLab über deinen Rechner weiß: Grafikkarte mit Grafikspeicher, Arbeitsspeicher, freier Platz, ob Ollama schon läuft · **2** Modelle von groß nach klein. „Empfohlen" ist das größte, das ganz auf deine Grafikkarte passt; „vorhanden" ist schon geladen · **3** Ein Klick installiert Ollama (falls nötig), lädt das Modell und misst die Geschwindigkeit · **4** Umschalter Claude / Lokal

#### Einmal einrichten

1. Im Assistenten auf **Lokal** umschalten und **Rechner prüfen und einrichten …** anklicken (oder in der Modellauswahl **Weiteres Modell einrichten …**).
2. Das empfohlene Modell ist schon gewählt. Auf **… installieren** klicken.
3. BoardLab lädt das Programm **Ollama** von ollama.com, prüft dessen Signatur, installiert es ohne Administratorrechte und lädt das Modell. Der Balken zeigt den Fortschritt; **Abbrechen** hält an.
4. Zum Schluss rechnet das Modell einen kurzen Test und meldet, wie schnell es antwortet. **Loslegen** – fertig.

Für die Einrichtung braucht es einmal Internet (das Modell ist 2,5 bis 14 GB groß). Danach geht alles offline.

![Ein Auftrag an das lokale Modell](img/assistant-local-chat.jpg)
*Ein Auftrag an das lokale Modell*

**1** „Lokal" ist gewählt · **2** Werkzeugaufrufe wie bei Claude – grün heißt erledigt · **3** Gewähltes Modell; „offline" zeigt, dass nichts ins Internet geht

#### Welches Modell?

- **gpt-oss 20B** (ab 16 GB Grafikspeicher): ruft Werkzeuge am zuverlässigsten auf.
- **Qwen3 14B** (ab 12 GB): gutes Deutsch, folgt Anweisungen.
- **Qwen3 8B** (ab 8 GB): für Laptops mit Grafikkarte.
- **Qwen3 4B**: läuft fast überall, für einfache Aufträge.
- Auf dem Mac mit Apple-Chip zählt der gemeinsame Speicher; ohne Grafikkarte rechnet der Prozessor – das geht, ist aber langsam.

#### Andere Programme

Statt Ollama findet BoardLab auch **LM Studio**, **llama.cpp** und **Jan**, wenn sie mit eingeschaltetem Server laufen. Deren Modelle stehen dann ebenfalls in der Auswahl.

> 💡 **Tipp:** Lokale Modelle sind langsamer und ungenauer als Claude. Kurze, klare Aufträge klappen am besten: „Gib dem Netz GND die Farbe Blau", „Verlege alle offenen Verbindungen", „Wie viele Pads hat +3V3?". Für ganze Entwürfe lieber Claude nehmen.

> ⚠️ **Achtung:** Ein lokales Modell kann sich leichter irren. Ergebnisse wie immer mit **Prüfung** und **Regelprüfung** kontrollieren.

Siehe auch: [Lokales Modell einlernen](#t-assistant-tune) · [Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen](#t-assistant-wissen) · [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Überblick: so ist BoardLab aufgebaut](#t-start)

<a id="t-assistant-entwurf"></a>
### Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten

*Du beschreibst in eigenen Worten, was die Platine können soll. Der Assistent fragt nach, plant, baut Schaltplan und Platine, verlegt, bewertet sich selbst, verbessert in Runden und legt am Ende geprüfte Fertigungsdaten mit Bericht ab.*

Im Assistenten öffnet **Neue Platine entwerfen …** (oder das Platinen-Symbol oben im Assistenten) das Entwurfsfenster. Das geht mit Claude und mit einem lokalen Modell; ohne Sprachmodell liest BoardLab den Auftrag nach Stichworten und fragt mehr nach.

1. Auftrag eintippen, z. B. „ESP32 mit CAN und 2 Relais, 24 V Versorgung“, oder ein Beispiel anklicken.
2. **Entwerfen.** Fehlt etwas Wichtiges (z. B. die Versorgung), fragt der Assistent nach – Antwort anklicken oder selbst schreiben.
3. **Mitdenken:** Er schlägt Ergänzungen vor, die zum Auftrag passen – Eingangsschutz, Busschutz, Taster, Testpunkte … – jede mit Nutzen und Mehrkosten. Anhaken, was du willst, und **Übernehmen** (siehe „Mitdenken: Ergänzungen mit Nutzen und Kosten“).
4. Vor dem Bauen zeigt er den Plan: Bausteine, Größe, Lagen. **So bauen** gibt ihn frei.
5. Danach läuft alles selbst: Schaltplan, Platzierung, Verlegen, Bewertung, Verbesserungsrunden, Fertigungsdaten.
6. Am Ende **Ordner mit Fertigungsdaten öffnen**: Gerber-ZIP für JLCPCB, Projektdatei und Bericht.
7. **Nachträge nach dem Ende:** unten ins Feld schreiben, z. B. „noch zwei Taster und ohne Relais“, und **Änderung einarbeiten**. Der Entwurf wird mit der Änderung neu gebaut, ohne erneute Freigabe; er schlägt nur noch neue Ergänzungen vor. Für eine andere Platine **Neuer Auftrag …** – das untere Feld ändert immer nur den fertigen Entwurf.

![Der Auftrag in eigenen Worten](img/assistant-entwurf-start.jpg)
*Der Auftrag in eigenen Worten*

**1** Was die Platine können soll – Versorgung, Schnittstellen, Lasten, Stückzahl · **2** Beispiele zum Anklicken · **3** Entwerfen startet den Ablauf

![Rückfrage während des Entwurfs](img/assistant-entwurf-ask.jpg)
*Rückfrage während des Entwurfs*

**1** Die Phasen mit Stand · **2** Protokoll: jede Entscheidung aufklappbar mit Begründung · **3** Rückfrage – der Ablauf wartet auf deine Antwort

#### Wer was macht

- Das **Sprachmodell** versteht den Auftrag, stellt Fragen und schreibt am Ende eine Einschätzung. Es setzt keine Koordinaten und keine Leiterbahnen.
- Ein **Stichwort-Parser** prüft, was das Modell verstanden hat: Spannungen, Anzahlen und Funktionen, die eindeutig im Text stehen, gehen vor. So dichtet auch ein kleines Modell nichts dazu.
- **Geprüfter BoardLab-Code** wählt die Bausteine (Versorgung, Verpolschutz, Regler, Controller, CAN, RS-485, Lastausgänge, Motortreiber, Steckverbinder), verteilt die GPIOs, platziert (Stecker an die Kante, Antenne nach außen mit Sperrfläche), legt GND-Flächen an, verlegt nur in 0°/45°/90° und berechnet Bahnbreiten aus den Strömen.

#### Selbstbewertung: Layout-Qualität und Auftrag

![Fertig: Layout-Qualität, Abdeckung des Auftrags, Fertigungsdaten – hier ein Lauf ohne Sprachmodell, bei dem die gewünschte SD-Karte im Baukasten fehlt](img/assistant-entwurf.jpg)
*Fertig: Layout-Qualität, Abdeckung des Auftrags, Fertigungsdaten – hier ein Lauf ohne Sprachmodell, bei dem die gewünschte SD-Karte im Baukasten fehlt*

**1** Alle Phasen erledigt – darunter je eine Zeile, was herauskam · **2** Layout-Qualität (0–100) und Stufe · **3** Die Teilnoten: verlegt, Regelprüfung, Entwurfsprüfung, Bestellampel/LCSC, EMV, Kompaktheit/Kosten, Strombelastbarkeit · **4** Auftrag abgedeckt: 8 von 9 – darunter, was nicht umgesetzt ist; „umgesetzt“ klappt den Rest auf · **5** Ergebnis in einem Satz: Layout bestellfertig, Auftrag nur teilweise umgesetzt. Mit Sprachmodell steht darüber dessen Einschätzung · **6** Ordner mit Gerber-ZIP, Projekt und Bericht

- **Harte Sperren:** offene Verbindungen, Kurzschlüsse, Fehler der Regelprüfung, falsche Pinbelegung, Netzlistenfehler und alles, was die Fertigung ablehnt. Ist eine verletzt, ist der Entwurf nie „bestellfertig“.
- **Layout-Qualität** (0–100) bewertet nur das Layout: verlegt, Regeln, EMV, Bestellbarkeit. Ob die Platine tut, was du beschrieben hast, zeigt daneben **Auftrag abgedeckt: x von y** mit der Liste, was umgesetzt ist und was nicht.
- **Bestellfertig** heißt: keine Sperre, mindestens 85 Punkte und der Auftrag ist vollständig abgedeckt – sonst heißt es z. B. „Layout bestellfertig, Auftrag nur teilweise umgesetzt (fehlt: SD-Karte)“. Darunter heißt es „fast fertig“ oder „nicht fertig“, mit den wichtigsten Punkten zum Nachbessern.
- **Verbessern:** Fehlt etwas, probiert der Assistent andere Abstände und Anordnungen und fragt bei Bedarf, ob 4 Lagen in Ordnung sind. Behalten wird die beste Runde.
- Bei 4 Lagen liegt GND auf beiden Innenlagen, die Signale außen; Strompfade bleiben auf den dickeren Außenlagen.

![Das Ergebnis im Layout – jeder Schritt ist mit Strg+Z rückgängig zu machen](img/assistant-entwurf-board.jpg)
*Das Ergebnis im Layout – jeder Schritt ist mit Strg+Z rückgängig zu machen*

#### Was der Entwurf baut – und was er meldet

- **Baut:** ESP32-S3, ESP32-C3, ESP32 (WROOM-32E), ESP8266, Raspberry Pi Pico/Pico W, ATmega328P oder eine reine Versorgungsplatine ohne Controller (z. B. „5-V-Regler von 12 V“), Versorgung mit Verpolschutz, 3,3 V und 5 V, LEDs, Lastausgänge (gegen Masse oder Plus schalten, auch PWM-Dimmer mit mehreren Ampere je Kanal), DC-Motortreiber, CAN, RS-485, I²C-Stecker für Sensoren, Taster, Optokoppler-Eingänge, Signaleingang.
- **Meldet statt still zu bauen:** SD-Karte, Ethernet, Solar, E-Paper, Mikrocontroller außerhalb des Baukastens (STM32, Arduino-Steckmodule, ATtiny, RP2350 …), ein Raspberry Pi als Steuerung, Aufsteckplatinen (Shield, HAT), NE555 und Transistorstufen, LoRa, GPS, RFID/NFC, Audio, Netzspannung und andere Punkte, die der Baukasten nicht kann. Der Entwurf hält dann an: **Anforderung ändern …**, **Abbrechen** oder **Ohne das weiterbauen** – der Punkt steht danach als „nicht umgesetzt“ im Bericht.
- Fehlen mehrere Punkte, lassen sie sich einzeln oder mit **Ohne alle … Punkte weiterbauen** auf einmal weglassen. Als nicht umgesetzt bleibt nur stehen, was so weggelassen wurde; wer den Wunsch per Änderung zurücknimmt („ohne Display“), bekommt wieder volle Abdeckung.
- Ein Raspberry Pi oder Arduino als Verbraucher („5 V für den Raspberry Pi“) ist kein Hindernis – gemeldet wird er nur, wenn er die Steuerung auf der Platine sein soll.
- Sagt der Auftrag nicht, ob ein Mikrocontroller gebraucht wird, fragt der Assistent nach, statt still einen ESP32 einzusetzen.

#### Rückfragen, Abbruch, neuer Auftrag

- Beschreibt der Auftrag einen Spannungsregler ohne Ausgangsspannung, fragt der Entwurf danach (5 V, 3,3 V oder beides).
- Stehen 5 V im Auftrag, ohne dass klar ist, wozu, fragt er, ob die Platine eine 5-V-Versorgung bereitstellen soll.
- Bei „Lauflicht“ oder „Blinklicht“ ohne Zahl fragt er nach der Anzahl der LEDs.
- Nach Abbruch oder Fehler startet **Auftrag erneut starten** denselben Auftrag noch einmal; **Neuer Auftrag** zeigt ihn zum Ändern wieder an.

#### Im Ordner

- `…_Fertigung.zip` – Gerber, Bohrdaten, IPC-356-Netzliste, Lagenaufbau (gbrjob), Stückliste und Bestückungsdatei im JLCPCB-Format
- `….boardlab` – das Projekt zum Weiterbearbeiten
- `Bericht.md` – Anforderungen, Auftragserfüllung, Architektur mit Begründung, GPIO-Belegung, Layout-Qualität, Runden und Einschätzung

> ⚠️ **Achtung:** Bestellt wird nichts. Pinbelegung, Footprints und Werte vor der Fertigung gegen die Datenblätter prüfen. Der Entwurf nutzt nur die Bausteine aus BoardLab – Relais selbst, Netzspannung oder Funkzulassung gehören nicht dazu.

> 💡 **Tipp:** Das geöffnete Projekt wird ersetzt. Mit Strg+Z holst du es zurück. Schließen während des Entwurfs lässt ihn im Hintergrund weiterlaufen; eine Leiste im Assistenten zeigt den Stand.

Siehe auch: [Mitdenken: Ergänzungen mit Nutzen und Kosten](#t-assistant-mitdenken) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab) · [Strom je Leiterbahn](#t-layout-current)

<a id="t-assistant-mitdenken"></a>
### Mitdenken: Ergänzungen mit Nutzen und Kosten

*Nach dem Klären der Anforderungen schlägt der Entwurf Ergänzungen vor, an die man leicht nicht denkt – jede mit Begründung, Nutzen, „wann weglassen“ und Mehrkosten je Platine. Du hakst an, was gebaut wird.*

Die Vorschläge kommen aus festen Regeln, die zum Auftrag passen: **Netzteil-Versorgung** → Eingangsschutz (PTC und TVS-Diode), empfohlen über 14 V, mit Lasten, Motoren, Bus oder im Fahrzeug; **Schalter, Endschalter, Eingänge** → Digitaleingänge mit Optokoppler; **CAN oder RS-485** → Busschutz und der Hinweis auf galvanische Trennung; **ein Mikrocontroller** → Versorgungs- bzw. Akkuspannung messen, Betriebs-LED, Status-LED und Taster; **Frequenz, Impulse, schwache Signale** → Schmitt-Trigger-Eingang, Vorverstärker, SMA-Buchse und Hinweise auf Vorteiler, TCXO oder 16-Bit-ADC.

![Mitgedacht bei „ESP32 mit CAN und zwei Relais an 24 V“](img/assistant-mitdenken.jpg)
*Mitgedacht bei „ESP32 mit CAN und zwei Relais an 24 V“*

**1** Ergänzungen nach Thema: Schutz, Signal, Messen, Bedienung, Später … · **2** Kennzeichen: empfohlen, von dir gewünscht, Sprachmodell, ohne Baustein · **3** Mehrkosten je Platine, dazu einmalige Rüstgebühr für neue Extended-Teile · **4** Aufgeklappt: was es bringt, wann man es weglässt, welche Bauteile

- **empfohlen** ist vorab angehakt – Schutz, den man fast immer will. **von dir gewünscht** steht im Auftrag und bleibt drin, auch bei „Nur Gewünschtes“.
- **ohne Baustein** baut der Entwurf noch nicht. Angehakt landet es als Merkpunkt unter „Vorgemerkt“ im Bericht, mit Richtwert für die Kosten.
- **Sprachmodell**: Vorschläge, die das Modell aus dem Auftrag gelesen hat. Es darf nur Einträge aus der Liste ankreuzen; freie Ideen stehen darunter als „ungeprüft“ und werden nicht gebaut.
- **Mehrwert, wann weglassen, Kosten** klappt die Begründung auf: was es bringt, wann es überflüssig ist, welche Bauteile dazukommen und wie viel Platz sie brauchen.

#### Wie die Kosten entstehen

- BoardLab plant den Entwurf einmal mit und einmal ohne die Ergänzung und zählt die Bauteile, die dazukommen oder wegfallen. Ein Tausch (z. B. SMA-Buchse statt Stiftleiste) kostet also nur den Unterschied.
- Stückpreise aus der JLC-Preistabelle in BoardLab, Staffel passend zur Stückzahl. Fehlt ein Preis, steht ein Richtwert da und „teils geschätzt“.
- Jedes neue Extended-Teil kostet einmalig etwa 3 $ Rüstgebühr; dazu kommen die Lötstellen. Die Leiterplatte selbst ist nicht eingerechnet.
- Die Leiste unten zählt alles Angehakte zusammen: je Platine und für die ganze Bestellung.

![Unten in der Auswahl](img/assistant-mitdenken-sum.jpg)
*Unten in der Auswahl*

**1** Sonstiges: freier Nachtrag wie „noch zwei Taster“ oder „ohne Status-LED“ · **2** Summe der Auswahl: je Platine und für die ganze Stückzahl, mit Rüstgebühr · **3** Übernehmen, ohne Ergänzungen bauen oder die Empfehlung wiederherstellen

1. Anhaken oder abwählen.
2. Unter **Sonstiges** Freitext ergänzen, z. B. „noch zwei Taster“ oder „ohne Status-LED“ – das wird wie ein Nachtrag gelesen.
3. **Übernehmen** baut die Auswahl ein. **Ohne Ergänzungen** baut nur den Auftrag; **Empfehlung wiederherstellen** setzt die Haken zurück.

> 💡 **Tipp:** Nach dem Ende kannst du unten im Entwurfsfenster oder im Chat einen Nachtrag schreiben. Der Entwurf baut die Änderung ein und schlägt nur noch Ergänzungen vor, die vorher nicht angeboten waren.

> ⚠️ **Achtung:** Werte und Bauteile der Ergänzungen sind Vorschläge für typische Fälle (z. B. Eingänge nach Typ 1 für 24 V). Schwellen, Spannungsfestigkeit und Lasten vor der Fertigung gegen deinen Fall und die Datenblätter prüfen.

Siehe auch: [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Preisschätzung und günstigere Teile](#t-bom-price)

<a id="t-assistant-tune"></a>
### Lokales Modell einlernen

*BoardLab findet im Hintergrund heraus, wie ein lokales Modell auf deinem Rechner am besten arbeitet – mit Fortschritt und Restzeit.*

Jedes Modell arbeitet anders, und jeder Rechner ist anders schnell. Beim **Einlernen** löst das Modell 20 feste Aufgaben – Netz färben, Bauteil verschieben, Regeln setzen, Regelprüfung, Bahnbreite rechnen, dazu schwerere mit mehreren Schritten wie „Klasse anlegen und färben" oder „ändern, dann prüfen und urteilen" – auf einer Kopie der Demo-Platine. Dein Projekt bleibt unberührt.

1. Im Assistenten auf **Lokal** umschalten und das Modell wählen.
2. In der Modellauswahl **Dieses Modell einlernen …** wählen (oder im Hinweis über dem Chat **Modell einlernen …** anklicken).
3. **Einlernen starten.** Der Balken zeigt, wie weit es ist und wie lange es noch braucht; die Restzeit steht nach der ersten Aufgabe fest.
4. Das Fenster darf zu – das Einlernen läuft weiter, eine schmale Leiste oben im Assistenten zeigt den Stand. Ein Klick darauf öffnet das Fenster wieder.

![Einlernen läuft: Stand, Restzeit und Zwischenergebnis](img/assistant-tune.jpg)
*Einlernen läuft: Stand, Restzeit und Zwischenergebnis*

**1** Was gerade läuft, wie viele Läufe fertig sind und wie lange es noch dauert · **2** Jede ausprobierte Einstellung mit gelösten Aufgaben und Zeit je Aufgabe; die beste ist markiert · **3** Aufgaben der laufenden Einstellung – Maus darüber zeigt Werkzeuge bzw. warum es nicht geklappt hat · **4** Abbrechen oder schließen – das Einlernen läuft dann im Hintergrund weiter · **5** Schmale Leiste im Assistenten, solange es läuft; Klick öffnet das Fenster wieder

#### Was dabei passiert

- **Grundmessung:** Wie viele Aufgaben löst das Modell, wie lange braucht es je Aufgabe?
- **Weniger Werkzeuge, knappe Ergebnisse:** Kleine Modelle verlieren bei vielen Werkzeugen und langen Antworten den Überblick.
- **Mit Beispielen:** Gelöste Aufgaben werden zu Beispielen, die das Modell später mitbekommt. Gemessen wird dabei nur mit Beispielen aus *anderen* Aufgaben – das Ergebnis ist also ehrlich.
- **Erst nachdenken** und **ohne Zufall:** gründlicher bzw. gleichmäßiger, aber oft langsamer.
- Jeder Schritt baut auf dem bisher besten auf. Behalten wird, was am meisten Aufgaben löst; bei Gleichstand das Schnellere.

Danach gilt die gefundene Einstellung in jedem Gespräch mit diesem Modell; im Chat steht „Eingelernt: löst … von 20 Testaufgaben". Für Entwurfsaufträge (Schaltplan, Bibliothek, neue Platine) bekommt das Modell trotzdem alle Werkzeuge.

> 💡 **Tipp:** Die Gewichte des Modells ändern sich dabei nicht – es lernt die Arbeitsweise, die auf deinem Rechner am besten klappt. Das geht in Minuten statt Stunden und braucht keine zusätzliche Software.

> ⚠️ **Achtung:** Während des Einlernens ist der Chat mit demselben Modell langsamer, weil sich beide die Grafikkarte teilen. **Zurücksetzen** im Fenster löscht die gespeicherte Einstellung wieder.

Siehe auch: [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen](#t-assistant-wissen)

<a id="t-assistant-wissen"></a>
### Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen

*Der Assistent schlägt in einer Wissensbasis zu Elektronik, Bauteilen, Layout und Fertigung nach. Du kannst eigene Unterlagen ergänzen, Antworten korrigieren und ein lokales Modell beliebig lange anlernen – das Gelernte übersteht Updates.*

Der Knopf **Wissen** oben im Assistenten öffnet die Wissensbasis. Darin stehen 24 geprüfte Themen Grundwissen – von Widerständen, Kondensatoren und Spannungsreglern über Entkopplung, USB, CAN und Motortreiber bis zu Leiterbahnbreite, Abständen, Lagenaufbau, Masseführung, EMV, Thermik, Vias, Fertigungsgrenzen und Bestückung – dazu die ganze BoardLab-Hilfe, deine eigenen Unterlagen und deine Korrekturen.

Bei jeder Frage sucht BoardLab die passenden Abschnitte heraus und legt sie dem Modell vor. So kann auch ein kleines lokales Modell schwierige Fachfragen beantworten oder ein ganzes Projekt verstehen, das du schilderst. Claude nutzt dieselbe Wissensbasis über das Werkzeug „search_knowledge“.

![Wissen des Assistenten: Bestand, Anlernen mit Fortschritt](img/assistant-wissen.jpg)
*Wissen des Assistenten: Bestand, Anlernen mit Fortschritt*

**1** Was in der Wissensbasis steht: Themen, Hilfe, eigene Unterlagen, Korrekturen, gelernte Fragewege und ob die Bedeutungssuche läuft · **2** Stand des Anlernens: Frage, Fortschritt und Restzeit · **3** Zwischenergebnis: richtig, beim ersten Fragen richtig, dazugelernt · **4** Die letzten Fragen – ✓ richtig, „gelernt“ erst nach dem Nachlernen, ✗ sitzt noch nicht (Maus darüber zeigt, was fehlte)

#### Anlernen: kurz, gründlich oder Dauerlauf

- **Kurz:** nur, was seit dem letzten Update neu oder geändert ist, was bisher nicht saß, und eine Stichprobe. Dauert wenige Minuten.
- **Gründlich:** alle 162 Prüffragen zu allen Themen; die Suche wird dabei komplett neu aufgebaut.
- **Dauerlauf:** erst gründlich, danach Runde um Runde mit Fragen, die das Modell selbst umformuliert. Jede Umformulierung, die nicht gleich zum richtigen Abschnitt führt, wird als neuer Frageweg gelernt. Läuft, bis du **Stoppen** drückst – auch über Nacht.

Beim Anlernen beantwortet das Modell jede Prüffrage mit der Wissensbasis als Nachschlagewerk. Ist die Antwort falsch, sucht BoardLab den Abschnitt, in dem die Antwort steht, hängt die Frage dort als **Frageweg** an und fragt noch einmal. Fragewege bleiben dauerhaft – die Suche findet das Wissen danach auch bei anders gestellten Fragen.

#### Was ein Update ändert – und was nicht

- Die Wissensbasis liegt in deinem Benutzerordner (Ordner `wissen`), nicht im Programm. Ein Update ersetzt nur das **Grundwissen**; eigene Unterlagen, Korrekturen, Fragewege und Lernstände bleiben.
- Ändert ein Update einen Abschnitt, behält er seine Fragewege.
- Nach einem Update steht im Assistenten **Neues Grundwissen seit dem Update – Kurz nachlernen …**. „Kurz“ lernt nur das Neue nach, „Gründlich“ alles bis ins Detail.
- Vor jedem Speichern wird die vorige Fassung als `wissen.json.bak` gesichert.

#### Eigene Unterlagen und Korrekturen

- **Eigene Unterlagen:** Text einfügen oder Dateien hinzufügen (PDF-Datenblätter, TXT, Markdown). Lange Texte werden in Abschnitte geteilt. Der Assistent sagt dazu, dass es deine Unterlage ist.
- **Korrigieren und merken …** unter der letzten Antwort: Schreib, was richtig ist. Die Korrektur hat bei ähnlichen Fragen künftig Vorrang – bei Claude und beim lokalen Modell.
- **Nachschlagen ausprobieren** zeigt, welche Abschnitte der Assistent zu einer Frage bekäme.

#### Entscheidungen klar und gegliedert

Fragst du nach einer Entscheidung – welches Bauteil, LDO oder Schaltregler, welche Lage, wie verlegen –, antwortet der Assistent immer gleich gegliedert: **Empfehlung**, **Warum** (mit Zahlen), **Alternativen**, **Risiken und Prüfen** und **Nächster Schritt**. Rechenwerte holt er aus den Rechnern statt sie zu schätzen.

![Entscheidungsfrage an das lokale Modell: gegliederte Antwort, darunter „Korrigieren und merken“](img/assistant-wissen-chat.jpg)
*Entscheidungsfrage an das lokale Modell: gegliederte Antwort, darunter „Korrigieren und merken“*

> 💡 **Tipp:** Die **Bedeutungssuche** braucht das kleine Suchmodell nomic-embed-text (274 MB). Fehlt es, bietet der Dialog an, es zu laden; bis dahin sucht BoardLab nach Wörtern – das trifft bei den Prüffragen schon 98 %.

> ⚠️ **Achtung:** Die Gewichte des Modells ändern sich beim Anlernen nicht. Das ist Absicht: So geht nichts verloren, wenn du das Modell wechselst oder Ollama es aktualisiert, und das Wissen bleibt nachprüfbar. Wo es um Sicherheit geht (Netzspannung, Isolation), gilt trotzdem: Norm und Datenblatt prüfen.

Siehe auch: [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Lokales Modell einlernen](#t-assistant-tune) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant)

<a id="t-open"></a>
### Platine öffnen, neu beginnen, speichern

*KiCad, Altium, EasyEDA und BoardLab-Projekte öffnen – per Knopf oder durch Hineinziehen der Datei.*

1. **Öffnen…** wählen oder die Datei ins Fenster ziehen.
2. Die Platine erscheint in 3D im Schritt „Ansicht". Hinweise aus dem Einlesen stehen unter „Prüfung".
3. **Neu** beginnt einen leeren Entwurf mit Schaltplan und einer Platine von 80 × 60 mm.
4. Gespeichert wird mit **Strg+S**, **Speichern** oben in der Kopfzeile oder „Projekt speichern" im Schaltplan und im Layout – als eine Datei `.boardlab` mit Schaltplan und Platine.

#### Speichern und Speichern unter

- Ist das Projekt aus einer `.boardlab`-Datei geöffnet oder schon einmal gespeichert, schreibt **Strg+S** ohne Nachfrage in genau diese Datei. Der Tooltip von **Speichern** zeigt, wohin.
- Eine eingelesene KiCad-, Altium- oder EasyEDA-Platine, ein neuer Entwurf und die Demo fragen beim ersten Speichern nach Ort und Namen.
- **Speichern unter …** (**Strg+Umschalt+S**) fragt immer – für eine Kopie oder einen neuen Stand. Danach speichert Strg+S in die neue Datei.
- Gespeichert wird sicher: erst vollständig daneben schreiben und auf den Datenträger zwingen, dann tauschen. Bricht Netz oder Strom mittendrin ab, bleibt die alte Datei heil; liegengebliebene Zwischendateien räumt das nächste Speichern weg.
- Dauert das Schreiben (Netzlaufwerk), steht neben Speichern **Speichert …**; ein weiteres Strg+S wird vorgemerkt und danach nachgeholt. Hängt das Laufwerk, sichert **Speichern unter …** sofort an einen anderen Ort.
- Ersetzt der Assistent das Projekt durch ein neues, gehört die bisherige Datei nicht mehr dazu – Strg+S fragt dann nach dem Ort. Strg+Z zurück zum alten Projekt stellt auch dessen Datei wieder her.

#### Projekt auf dem Netzlaufwerk

Neben einem geöffneten Projekt legt BoardLab eine kleine Sperrdatei `.~<Name>.boardlab.lock` an und löscht sie beim Schließen wieder. Öffnet jemand die Datei ein zweites Mal – auf einem anderen Rechner oder in einem zweiten BoardLab-Fenster –, erscheint unten ein Hinweis: seit wann, auf welchem Rechner und von wem sie schon geöffnet ist. Wer zuletzt speichert, überschreibt den Stand des anderen. Darum fragt Strg+S dort einmal nach; **Speichern unter …** legt stattdessen eine eigene Datei an und schlägt dafür den bisherigen Namen mit „(Kopie)“ vor. Ist das gewählte Ziel selbst anderswo geöffnet, fragt BoardLab vor dem Überschreiben. Eine fremde Sperre löscht BoardLab nie.

![Dasselbe Projekt ist schon auf einem anderen Rechner geöffnet](img/open-lock.jpg)
*Dasselbe Projekt ist schon auf einem anderen Rechner geöffnet*

**1** Der Hinweis: seit wann, auf welchem Rechner und von wem die Datei geöffnet ist · **2** Speichern unter … legt den eigenen Stand als neue Datei ab · **3** Ausblenden schließt nur den Hinweis – die Sperre bleibt · **4** Solange die Sperre besteht, steht es auch hier; ein Klick holt den Hinweis zurück

> 💡 **Tipp:** Solange das Projekt offen ist, frischt BoardLab seine Sperre bei jedem Speichern und etwa stündlich auf. Bleibt eine Sperre liegen (z. B. nach einem Absturz), übernimmt BoardLab sie von selbst: auf demselben Rechner sofort, von einem anderen Rechner aus erst nach 24 Stunden ohne Lebenszeichen – bis dahin erscheint dort weiter der Hinweis. Ist der Ordner schreibgeschützt, entfällt die Sperre still – Öffnen und Speichern gehen trotzdem.

#### Lesbare Formate

- KiCad `.kicad_pcb`
- Altium Designer `.PcbDoc`
- EasyEDA Pro `.epro2`, `.epru` und Zip-Sicherungen – mit Schaltplan
- EasyEDA Pro im älteren Format `.epro` („V2") – Schaltplan samt Bauformen; eine Platine darin wird noch nicht gelesen, dafür als `.epro2` speichern
- EasyEDA-Pro-Arbeitsdatei `.eprj2` (die Datenbank der Desktop-App, mit Schaltplan)
- EasyEDA-Pro-Ordnerprojekt `.eprj3` (Desktop-App: liest die Platine aus dem Unterordner `pcb` und die Blätter aus `sch`), einzelne `.epcb2` oder der Projektordner als Zip
- EasyEDA Standard `.json`
- BoardLab-Projekt `.boardlab`

> ⚠️ **Achtung:** Eine eingelesene Platine wird nie in ihrer Ursprungsdatei verändert. Änderungen landen nur im BoardLab-Projekt.

#### Schaltplan aus EasyEDA Pro

Projekte aus EasyEDA Pro bringen ihren Schaltplan mit: Bauteile mit ihrer Symbolzeichnung, Pins mit Nummer und Name, Drähte, Netznamen, Netzports, Versorgungs- und Massesymbole, „nicht angeschlossen“-Marken und die Felder Wert, LCSC-Nummer, Hersteller-Teilenummer, Footprint und „nicht bestücken“. Mehrere Blätter liegen nebeneinander, jedes mit Rahmen und Namen; freie Texte erscheinen als Notiz. Enthält das Projekt nur einen Schaltplan, öffnet BoardLab ihn mit leerer Platine.

- Nach dem Einlesen vergleicht BoardLab die Netze des Schaltplans Pin für Pin mit den Pads der Platine. Das Ergebnis steht unter „Prüfung“ in den Hinweisen („Abgleich Schaltplan ↔ Platine“): stimmen alle Pins oder welches Pad in einem anderen Netz liegt. Eine Abweichung heißt meist, dass die Platine in EasyEDA nicht mehr aus dem aktuellen Schaltplan aktualisiert wurde.
- Netznamen, die EasyEDA selbst vergibt (`$1N34`), zählen nicht als Abweichung – nur die Verbindungen.
- Was BoardLab nicht übernimmt (Busse als Grafik, Zeichnungen und Grafik auf dem Blatt), steht mit Anzahl in den Hinweisen; Busverbindungen selbst laufen über die Netznamen und bleiben erhalten.
- Mit Schaltplan gelten dessen Pinnamen: Die Polung von Dioden und LEDs (A/K, A/C) nehmen Simulation, Spannungsverfolgung und Inbetriebnahme aus dem Schaltplan statt aus der Annahme „Pad 1 = Kathode“ – die stimmt bei EasyEDA-Bauteilen nicht immer.

> 💡 **Tipp:** `.eprj`/`.eprj2` sind Datenbanken mit verschlüsseltem Änderungsprotokoll. BoardLab liest sie direkt (ohne Internet). Schreibt EasyEDA gerade noch an der Datei, fehlen eventuell die letzten Änderungen – EasyEDA vorher schließen. Lässt sich eine Datei nicht lesen, in EasyEDA über „Datei → Exportieren → EasyEDA Pro" eine `.epro2` erzeugen und die öffnen.

Siehe auch: [Überblick: so ist BoardLab aufgebaut](#t-start) · [3D-Ansicht](#t-view) · [Automatische Sicherung und Wiederherstellen](#t-backup)

<a id="t-backup"></a>
### Automatische Sicherung und Wiederherstellen

*BoardLab sichert ungespeicherte Arbeit im Hintergrund. Nach Absturz oder versehentlichem Schließen holst du den letzten Stand zurück.*

Sobald du etwas änderst, erscheint neben dem Projektnamen ein **oranger Punkt**: es gibt ungespeicherte Änderungen. Wenige Sekunden nach jeder Änderung – und noch einmal beim Schließen – legt BoardLab den Stand als Sicherung ab. Du musst dafür nichts tun.

![Startbildschirm nach einem Schließen ohne Speichern](img/backup.jpg)
*Startbildschirm nach einem Schließen ohne Speichern*

**1** Die Sicherung mit Projektname und Zeitpunkt · **2** Wiederherstellen öffnet den Stand – er gilt weiter als ungespeichert, bis du speicherst · **3** Verwerfen löscht die Sicherung

1. BoardLab starten. Gibt es eine Sicherung, steht sie oben auf dem Startbildschirm.
2. **Wiederherstellen** öffnet Schaltplan und Platine so, wie sie zuletzt waren.
3. Mit **Strg+S** als `.boardlab` speichern. Der Punkt verschwindet, die Sicherung wird gelöscht.

- Es gibt **eine** Sicherung für das zuletzt geänderte Projekt. Dazu kommt ein eigener Platz für ein **beiseitegelegtes** Projekt: Startest du ein Tutorial mit ungespeicherten Änderungen, liegt dein Projekt dort, bis das Tutorial endet – Änderungen an der Demo und das Speichern berühren es nicht. Stürzt BoardLab vorher ab, steht es als „Beiseitegelegtes Projekt“ auf dem Startbildschirm.
- Die Sicherung ersetzt das Speichern nicht – sie fängt nur den Unfall ab. Rückgängig-Schritte stehen nach dem Wiederherstellen nicht mehr zur Verfügung.
- In der installierten Anwendung liegt sie im Benutzerordner von BoardLab (Ordner `sicherung`), im Browser im Speicher der Seite.

> 💡 **Tipp:** Eine geöffnete KiCad-, Altium- oder EasyEDA-Datei gilt als unverändert, solange du nichts an ihr änderst. Die Ursprungsdatei wird nie überschrieben.

Siehe auch: [Platine öffnen, neu beginnen, speichern](#t-open) · [Tastenkürzel](#t-shortcuts)

<a id="t-update"></a>
### Updates: neue Versionen von GitHub

*BoardLab sucht bei jedem Start nach einer neuen Version. Gibt es eine, siehst du die Änderungen und entscheidest, ob aktualisiert wird.*

Kurz nach dem Start fragt BoardLab auf GitHub nach einer neueren Version – nur, wenn Internet da ist. Ohne Verbindung passiert nichts, und der Start wartet nie darauf. Oben rechts neben „Hilfe" steht die installierte Version, zum Beispiel `v0.2.0`.

![Meldung beim Start, wenn es eine neue Version gibt](img/update-offer.jpg)
*Meldung beim Start, wenn es eine neue Version gibt*

**1** Neue Version, installierte Version und Größe des Downloads · **2** Die Änderungen – bei mehreren übersprungenen Versionen alle, neueste zuerst · **3** „Jetzt aktualisieren" lädt und installiert, „Später" fragt beim nächsten Start wieder · **4** Diese Version nicht mehr anbieten (bis eine neuere kommt) · **5** Einstellungen: beim Start suchen, Vorabversionen, GitHub-Zugang

#### Was beim Aktualisieren passiert

![Update läuft: Schritte, Fortschritt und was gerade passiert](img/update.jpg)
*Update läuft: Schritte, Fortschritt und was gerade passiert*

**1** Die Kopfzeile zeigt den Fortschritt auch bei geschlossenem Fenster · **2** Die Arbeitsschritte: Herunterladen → Prüfen → Arbeit sichern → Installieren und neu starten · **3** Fortschritt mit geladener Menge, Geschwindigkeit und Restzeit · **4** Protokoll: was gerade passiert, mit Uhrzeit · **5** „Abbrechen" hält den Download an, „Im Hintergrund weiter" schließt nur das Fenster

1. **Herunterladen:** der Installer kommt direkt von GitHub. Bricht die Verbindung ab oder brichst du ab, bleibt das Geladene liegen – der nächste Versuch macht dort weiter.
2. **Prüfen:** Größe und SHA-512 müssen zur Prüfdatei des Releases passen, dazu die SHA-256, die GitHub beim Hochladen selbst berechnet hat. Passt etwas nicht, wird die Datei verworfen und nichts installiert.
3. **Arbeit sichern:** ungespeicherte Änderungen landen in der automatischen Sicherung. Nach dem Neustart bietet die Startseite sie zum Wiederherstellen an.
4. **Installieren und neu starten:** BoardLab schließt sich, der Installer läuft ohne Fenster in denselben Ordner, Verknüpfungen bleiben. Danach startet BoardLab von selbst neu und zeigt einmal, was neu ist.

![Nach dem Neustart: was neu ist](img/update-done.jpg)
*Nach dem Neustart: was neu ist*

**1** Neue und vorige Version · **2** Die Änderungen dieser Version

#### Später installieren

- **Beim Beenden installieren** lädt und prüft jetzt, installiert aber erst, wenn du BoardLab schließt – ohne Neustart. In der Kopfzeile steht dann „Update bereit"; ein Klick darauf startet sofort neu.
- **Später** schließt die Meldung. Über den Knopf in der Kopfzeile kommst du jederzeit zurück.
- **Diese Version überspringen:** BoardLab bietet sie nicht mehr von selbst an. Erst eine neuere Version meldet sich wieder.

#### Wenn etwas nicht klappt

- **Kein Internet / GitHub nicht erreichbar:** keine Meldung. In den Einstellungen des Update-Fensters steht der letzte Versuch; „Jetzt nach Updates suchen" fragt erneut.
- **Update wurde nicht installiert:** läuft nach dem Neustart noch die alte Version, sagt BoardLab das und bietet an, den Installer mit Oberfläche zu starten – der zeigt dann, woran es hängt (z. B. ein Virenscanner).
- **Bauteilbibliothek im Programmordner:** der Installer ersetzt den Programmordner vollständig. Liegt die Bibliothek dort, hält BoardLab das Update an – Bibliothek vorher an einen anderen Ort verschieben.

#### GitHub-Zugang

Die Installer liegen öffentlich im Repository `aknodebugs/BoardLab-Releases` – jede installierte BoardLab-Anwendung findet Updates dort ohne Konto und ohne Schlüssel. Den Quellcode enthält es nicht. Nur falls GitHub die Abfragen begrenzt, lässt sich in den Einstellungen des Update-Fensters ein **fein eingeschränkter Zugangsschlüssel** eintragen (nur „Contents: Read"); er wird von Windows verschlüsselt gespeichert und geht nur an `api.github.com`.

> 💡 **Tipp:** Neue Versionen veröffentlicht `npm run release -- <Version>` (z. B. `0.6.0`). Den Text für das Update-Fenster nimmt das Werkzeug aus dem passenden Abschnitt in `CHANGELOG.md`.

Siehe auch: [Automatische Sicherung und Wiederherstellen](#t-backup) · [Überblick: so ist BoardLab aufgebaut](#t-start)

<a id="t-help"></a>
### Hilfe und Tutorials benutzen

*F1 zeigt die Hilfe zum aktuellen Ort; Tutorials zeigen in der App, wohin du klicken sollst.*

- **F1** öffnet die Hilfe zu dem Bereich, über dem die Maus steht – z. B. über „Strom je Leiterbahn" im Layout oder über der Bestellampel.
- Ist ein Werkzeug gewählt (Leiterbahn, Draht …) oder ein Bauteil markiert, zeigt F1 über der Arbeitsfläche das Thema dazu.
- Links stehen alle Themen, darüber die **Suche**.
- **Esc** oder F1 schließt die Hilfe wieder.

#### Tutorials

Ein Tutorial läuft in der echten App. Ein heller Rahmen mit Pfeil zeigt das Bedienelement, ein Kärtchen daneben erklärt den Schritt. Wo etwas zu tun ist, **klickst du selbst** – sobald der Schritt erledigt ist, geht es von allein weiter. „Tutorial beenden" bricht jederzeit ab.

**Erste Schritte** lädt die Demo-Platine selbst und wechselt in jedem Schritt in die passende Ansicht: Ansicht in 3D, Schaltplan, Layout, Prüfung, Strom & Wärme, Stückliste & Export und der Assistent. Ein offenes Projekt wird dafür beiseitegelegt – hat es ungespeicherte Änderungen, fragt BoardLab vorher und sichert es – und kommt beim Beenden des Tutorials zurück.

> 💡 **Tipp:** Die übrigen Tutorials arbeiten mit der Demo-Platine oder einem neuen Entwurf, den du selbst öffnest – dafür vorher speichern, wenn gerade eine eigene Platine offen ist.

Siehe auch: [Überblick: so ist BoardLab aufgebaut](#t-start) · [Tastenkürzel](#t-shortcuts)

<a id="t-palette"></a>
### Befehlspalette (Strg+K)

*Ein Suchfeld für alles: Arbeitsschritte, Befehle, Hilfethemen – und mit „?" am Anfang ein Auftrag an den Assistenten.*

Mit **Strg+K** öffnet sich mitten im Fenster ein Suchfeld. Ein paar Buchstaben genügen: „lay" findet das Layout, „rech" den Rechner, „spei" das Speichern. Pfeiltasten wählen, **Enter** führt aus, **Esc** schließt.

- **Schritte und Befehle:** alle Arbeitsschritte der Leiste, Öffnen, Neu, Demo, Speichern, Rückgängig, Bibliothek, Rechner, Assistent, Design (Hell, Dunkel, System) und die Seitenleiste.
- **Hilfe:** ab zwei Buchstaben stehen passende Hilfethemen darunter – Enter öffnet das Thema.
- **Assistent:** Beginnt der Text mit **?**, geht der Rest als Auftrag an den Assistenten, z. B. „? Prüfe die Platine und nenne die drei wichtigsten Probleme".

> 💡 **Tipp:** Wer von KiCad oder Altium kommt und eine Funktion sucht, tippt einfach ihren Namen – die Palette findet auch Hilfethemen mit diesem Wort.

Siehe auch: [Tastenkürzel](#t-shortcuts) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant)

<a id="t-shortcuts"></a>
### Tastenkürzel

*Die wichtigsten Tasten in Schaltplan und Layout.*

#### Überall

| Taste | Wirkung |
|---|---|
| `F1` | Hilfe zum aktuellen Ort |
| `Strg+K` | Befehlspalette: jeden Befehl, Schritt und jedes Hilfethema suchen |
| `F8` | in der Prüfung: zum nächsten Befund im Layout springen (Umschalt+F8 zurück) |
| `Strg+S` | Projekt speichern |
| `Strg+B` | rechte Seitenleiste ein- oder ausblenden |
| `Strg+Z / Strg+Y` | Rückgängig / Wiederholen |
| `F` | Alles zeigen (Einpassen) |
| `Esc` | Werkzeug oder Vorgang abbrechen – im Layout zuletzt auch die Netz-Hervorhebung aufheben |
| `Rechte oder mittlere Maustaste ziehen` | Ansicht verschieben |
| `Mausrad` | Zoomen |

#### Layout

| Taste | Wirkung |
|---|---|
| `S` | Auswahl |
| `L` | Leiterbahn |
| `V` | Via – beim Verlegen: Via setzen und Lage wechseln |
| `K` | Knickrichtung beim Verlegen wechseln |
| `R` | Bauteil drehen |
| `W` | Bauteil auf die andere Seite |
| `Entf` | Auswahl löschen |
| `Umschalt+Klick` | beim Verlegen: weitere Startpunkte für parallele Bahnen |
| `N` | Netzübersicht ein/aus |

#### Schaltplan

| Taste | Wirkung |
|---|---|
| `S` | Auswahl |
| `B` | Bauteil aus der Bibliothek |
| `W` | Draht |
| `L` | Netzname |
| `P` | Versorgung (GND, +3V3 …) |
| `Q` | Pin als „nicht angeschlossen" markieren |
| `R / X` | Drehen / Spiegeln |
| `Entf` | Auswahl löschen |

Siehe auch: [Hilfe und Tutorials benutzen](#t-help)

## Ansicht

<a id="t-view"></a>
### 3D-Ansicht

*Die bestückte Platine drehen, Bauteile anklicken, Darstellung umschalten.*

1. Mit der **linken Maustaste** drehen, mit der **rechten** verschieben, mit dem **Mausrad** zoomen.
2. Die Knöpfe über der Platine springen auf feste Blickrichtungen (3D, Oben, Unten, Flach) und blenden die Bauteile aus.
3. Ein **Klick auf ein Bauteil** zeigt rechts Wert, Gehäuse, Netze und Wärmedaten.
4. „Bild" speichert die Ansicht als PNG.

> 💡 **Tipp:** Ohne eigenes 3D-Modell erzeugt BoardLab das Bauteil aus Gehäusetyp und Pads – von Chip-Widerständen über SOIC, QFN, TO-220 und Elkos bis zu Stecker, RJ45, Hohlbuchse, microSD, Relais, Summer, Poti, Knopfzellen- und 18650-Halter und RGB-LEDs (WS2812B). Nur bei völlig unbekannten Bauformen steht ein Klotz in Gehäusegröße. Unter „Auswahl → Lage des Modells" lässt sich ein eigenes STEP-Modell zuweisen und ausrichten.

> 💡 **Tipp:** Für die Gehäusekonstruktion: „Als STEP speichern" gibt Platine und Bauteile an Fusion 360 & Co. weiter.

> 💡 **Tipp:** Ein Netz in 3D zeigen: im Layout in der **Netzübersicht** (Taste N) das Netz anklicken und **In 3D zeigen** wählen. Das Netz bleibt hell, alles andere wird dunkel. Ein Klick auf Kupfer wechselt zu dessen Netz, **Netz … ✕** oben hebt die Markierung auf.

Siehe auch: [Platine öffnen, neu beginnen, speichern](#t-open) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Echte 3D-Modelle automatisch zuordnen](#t-auto-models) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets)

<a id="t-auto-models"></a>
### Echte 3D-Modelle automatisch zuordnen

*Bauteile ohne 3D-Modell (z. B. aus EasyEDA Pro) bekommen ohne Knopfdruck das Modell des Herstellerteils oder einer passenden KiCad-Bauform.*

1. Projekt öffnen oder Schaltplan auf die Platine übernehmen. Im Hintergrund sucht BoardLab für jedes Bauteil ohne Modell eines – je Bauteiltyp einmal.
2. Zuerst die **KiCad-Bibliothek** (offline): gesucht wird die Bauform mit denselben Pads, unabhängig vom Namen (EasyEDA „C0603" findet KiCad „C_0603_1608Metric").
3. Danach über die **LCSC-Nummer** das Modell des Herstellerteils bei EasyEDA (Internet nötig). Fehlt die Nummer, sucht BoardLab sie über die Hersteller-Teilenummer – nur bei eindeutigem Treffer. Ein Herstellermodell ersetzt das KiCad-Modell.
4. Unter **Ansicht → Je Bauteil** steht für jedes Bauteil die Quelle und der Grund, falls keins passte.

- Ein Modell wird nur genommen, wenn seine **Pads auf die des Bauteils passen**: alle Pads höchstens 0,4 mm daneben, mindestens 80 % höchstens 0,15 mm (große Kühlflächen dürfen kleiner oder größer sein). Drehung und Lage des Modells folgen aus den Pads.
- Nennen beide Bauform-Namen Gehäusemaße (EasyEDA „L3.0-W3.0", KiCad „3x3mm"), müssen sie übereinstimmen.
- Passt nichts, erzeugt BoardLab den Körper aus Gehäusetyp und Pads – lieber das als ein schief sitzendes Modell.
- Die Zuordnung wird mit dem Projekt gespeichert; KiCad-Modelle und geladene EasyEDA-Modelle liegen danach im Bibliotheksordner und gehen auch offline.

> 💡 **Tipp:** Bremst EasyEDA nach vielen Abfragen (Meldung „online nicht erreichbar"), später **Erneut suchen** klicken. BoardLab fragt höchstens zwei Teile gleichzeitig und pausiert nach einer Sperre selbst.

> ⚠️ **Achtung:** Eigene Modelle (Auswahl → Lage des Modells) und in die Datei eingebettete Modelle bleiben immer unberührt.

Siehe auch: [3D-Ansicht](#t-view) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Platine öffnen, neu beginnen, speichern](#t-open)

<a id="t-step-export"></a>
### 3D-Modell für Fusion 360 & Co. (STEP)

*Platine mit allen Bauteilen als STEP-Datei – für Gehäusekonstruktion in Fusion 360, SolidWorks, FreeCAD.*

1. Schritt **Ansicht** öffnen und warten, bis die echten 3D-Modelle geladen sind (Zeile unter „Echte 3D-Modelle verwenden").
2. Unter **Für die Gehäusekonstruktion** auf **Als STEP speichern (Fusion 360)** klicken und einen Dateinamen wählen.
3. In Fusion 360: **Datei → Hochladen** (eigenes Design) oder in einem offenen Design **Einfügen → In aktuelles Design einfügen**.

- Die **Leiterplatte** ist ein exakter Volumenkörper: Kontur, Ausschnitte, Befestigungs- und Bauteilbohrungen als echte Zylinder, Langlöcher als Langloch. Maße lassen sich in Fusion direkt abgreifen.
- Jedes **Bauteil** ist eine eigene Komponente mit seinem Bezeichner. Ist ein echtes 3D-Modell geladen (KiCad-Bibliothek, aus der Altium-Datei, EasyEDA, eigene Bibliothek), steckt genau dieses Modell unverändert drin – sonst ein Quader oder Zylinder in Gehäusegröße und -höhe.
- Lage: x nach rechts, y nach oben, **Oberseite der Platine bei z = 0**, die Platine reicht nach unten bis −Dicke. Bauteile der Unterseite hängen nach unten.

> 💡 **Tipp:** Für die Gehäusekonstruktion zählen Höhen und Bohrungen: Die Ersatzquader nutzen die Höhe aus der Quelldatei oder dem Footprint-Namen. Bei hohen Bauteilen ohne Modell lohnt es, unter „Auswahl" ein STEP zuzuweisen.

> ⚠️ **Achtung:** Vias sind nicht gebohrt (das wären tausende Flächen ohne Nutzen fürs Gehäuse). Bohrungen, die sich überschneiden oder die Kante schneiden, lässt der Export weg und nennt ihre Anzahl.

Siehe auch: [3D-Ansicht](#t-view) · [Gehäuse zum Drucken](#t-case)

<a id="t-case"></a>
### Gehäuse zum Drucken

*Unterschale und Deckel aus der Platine ableiten, Öffnungen und Dome setzen, prüfen und als 3MF oder STL ausgeben.*

![Der Schritt „Gehäuse"](img/gehaeuse.jpg)
*Der Schritt „Gehäuse"*

**1** Merkmale: was aus der Platine kommt, was du hinzufügst, Ausgabe · **2** 3D-Ansicht des Gehäuses · **3** Geschlossen, Offen (Deckel abgehoben) oder Platine (Gehäuse durchsichtig) · **4** Prüfungen

1. Platine laden oder entwerfen, dann Schritt **Gehäuse** wählen. BoardLab rechnet Unterschale und Deckel aus Umriss, Befestigungslöchern und Bauteilhöhen – auch bei runden oder frei geformten Platinen.
2. Links ein **Merkmal** anklicken: rechts stehen seine Einstellungen. Das Häkchen schaltet es ein oder aus.
3. Rechts unter **Prüfungen** nachsehen, ob alles passt. Grün heißt geprüft und in Ordnung, Gelb ist ein Hinweis, Rot ein Fehler, Grau „konnte nicht prüfen".
4. Unter **Ausgabe** das Gehäuse als **3MF** (alle Teile in Drucklage) oder je Teil als **STL** speichern.

#### Was aus der Platine kommt

- **Schale:** Wand 2,25 mm (5 Linien à 0,45 mm), Boden und Deckel 2 mm, 0,5 mm Spiel zur Platine, 2 mm Luft über dem höchsten Bauteil. Das sind Startwerte für FDM mit 0,4-mm-Düse – die Punkte neben den Feldern markieren sie.
- **Dome:** Jedes Befestigungsloch bekommt einen Dom. Die Platine liegt darauf, die Schraube geht von oben durch die Platine in einen Gewindeeinsatz oder als gewindeformende Schraube direkt in den Kunststoff. Rippen zum Boden sind abschaltbar.
- **Öffnungen:** USB, Hohlbuchse, RJ45, Stiftleisten und Klemmen an der Kante bekommen eine Öffnung in der Wand, LEDs ein Lichtloch oder einen Lichtleiter, Taster einen Durchbruch oder eine Tastenkappe. Jede Öffnung ist einzeln schaltbar und hat eine eigene Beschriftung.
- **Folgt der Platine:** Verschiebst du ein Bauteil im Layout, wandert seine Öffnung mit. Eigene Einstellungen bleiben am Bezeichner (z. B. J1) bzw. an der Lage des Lochs hängen und werden mit dem Projekt gespeichert.

![Offen: Deckel abgehoben, Öffnung J4 gewählt](img/gehaeuse-offen.jpg)
*Offen: Deckel abgehoben, Öffnung J4 gewählt*

**1** gewählte Öffnung · **2** Unterschale mit Platine, Deckel darüber · **3** Einstellungen der Öffnung: an/aus, Beschriftung, Spiel

#### Deckel

- **Verschraubt:** vier Schraubsäulen in den Ecken, Deckelschrauben von oben mit Senkung für den Kopf; Einsatz oder Kernloch wie bei den Domen.
- **Schnapphaken:** Haken innen an der Deckellippe, Fenster in der Wand. Ohne Stützmaterial druckbar; Spiel des Falzes einstellbar.
- Deckel und Unterschale greifen mit einem **Falz** ineinander; der Deckel wird umgedreht gedruckt.

![Platine: Gehäuse durchsichtig, Dom gewählt](img/gehaeuse-platine.jpg)
*Platine: Gehäuse durchsichtig, Dom gewählt*

**1** gewählter Dom · **2** Platine im durchsichtigen Gehäuse · **3** Loch, Dom und Aufnahme mit Maßen

#### Gewindeeinsätze und Schrauben

Unter **Befestigungslöcher → Dome** steht die Tabelle der Einsätze. Bohrung, Länge und Mindestwand der CNC-Kitchen-Einsätze (M2, M2,5, M3, M3 kurz) stammen aus der Maßtabelle des Herstellers; die Bohrungen für Ruthex-Einsätze sind als **Startwert** markiert. Tasche unter dem Einsatz (1 mm), Fase (0,5 mm) und Boden unter dem Dom (0,8 mm) sind ebenfalls Startwerte. Schraubenköpfe nach ISO 4762, Durchgangslöcher nach ISO 273 (fein/mittel), Schraubenlänge aus den Normlängen 3 … 30 mm.

> 💡 **Tipp:** Erst **Passstück drucken** (unter „Ausgabe"): ein kleines Stück mit Dom, Einsatzbohrung und dem Ausschnitt des ersten Steckers. Passt es, passt auch das Gehäuse – sonst Spiel oder Bohrung anpassen und das Passstück neu drucken.

#### Prüfungen

- **Körper gültig und geschlossen** – jedes Teil ist ein dichter Volumenkörper.
- **Abstand Bauteile ↔ Wand, Deckel, Dome** – Bauteile als Quader aus Footprint und Höhe.
- **Platine passt** und **wird gehalten** – Spiel ringsum, genug Dome.
- **Wandstärke ≥ Minimum** (1,2 mm Wand, 0,8 mm Boden) und **Druckbarkeit** (Brücken und Überhänge in Drucklage, grob).
- **Loch, Kopf, Schraube** – das Platinenloch passt zur Schraube, Schraubenkopf und Dom halten Abstand zu Bauteilen und Kupfer, die Schraubenlänge reicht.
- **Öffnung frei** – ein Stecker an der Kante ohne Öffnung wird gemeldet.

#### Merkmale hinzufügen

- **Lüftungsschlitze:** schlägt Reihen über warmen Bauteilen vor (aus der Thermik, sonst aus den Gehäusen der Leistungsbauteile). **Lüfter:** Ausschnitt mit Schraublöchern für 25, 30, 40, 50 oder 60 mm, mit Richtung, Spannung, Drehzahlklasse oder eigenen Datenblattwerten.
- **Beschriftung:** Strichschrift erhaben oder vertieft, wahlweise als eigener Körper für den Mehrfarbdruck.
- **Gummifuß-Mulden**, **Wandlaschen** zum Anschrauben, **Clip für Hutschiene TS 35** (eigenes Teil), **Zugentlastung** unter Klemmen.
- **Anbauteil aus STEP:** laden, mit „Fläche anklicken" auf eine Gehäusefläche setzen, verschieben, in 90°-Schritten drehen; vereinigt oder als eigenes Teil. Kollisionen mit Platine und Bauteilen erscheinen unter „Prüfungen".
- **Eigenes Gehäuse (STEP) prüfen:** ein fertiges Gehäuse über die Platine legen; Bauteile, die es schneiden, werden rot markiert.

#### Wärme im Gehäuse

![Wärme im Gehäuse: Ergebnis, Vergleich und Wärmekarte](img/gehaeuse-waerme.jpg)
*Wärme im Gehäuse: Ergebnis, Vergleich und Wärmekarte*

**1** Merkmal „Wärme im Gehäuse" mit Innenlufttemperatur · **2** Wärmekarte: Platine aus der Platinen-Thermik, Gehäuse je Fläche mit heißen Stellen an Domen · **3** Ergebnissatz · **4** Vergleich geschlossen / mit Schlitzen / mit Lüfter

BoardLab schätzt, wie warm es im geschlossenen Gehäuse wird – mit einem einfachen, nachvollziehbaren Wärmenetz statt einer Strömungssimulation. Die Leistung je Bauteil kommt aus dem Schritt **Thermik** (bzw. der Strom-/Lastrechnung, „Leistungen übernehmen"); fehlt sie, fragt die Tafel danach, statt zu raten.

1. Merkmal **Wärme im Gehäuse** anklicken. Die Ansicht springt auf „Offen" und färbt Platine und Gehäuse nach Temperatur.
2. **Betriebsfall** wählen: Volllast (Leistungen aus der Thermik) oder typisch (eigener Wert je Bauteil; fehlende Werte werden erfragt und bis dahin mit Volllast gerechnet).
3. **Umgebung** einstellen: 25 °C (Raum) oder 40 °C (Schaltschrank) oder eigener Wert. **Material** wählen – PLA, PETG, ABS, ASA, PC mit Wärmeleitfähigkeit und Erweichung samt Quelle.
4. Oben steht der **Ergebnissatz**, darunter der **Vergleich** geschlossen / mit Schlitzen / mit Lüfter (Vorschläge, wenn noch nichts gesetzt ist), die Temperaturen jedes warmen Bauteils mit seiner Grenze, die Wand- und Deckeltemperaturen und die Lüftung.
5. Unter **Vorschläge** steht, wie viel Öffnungsfläche für das **Ziel Innenluft** nötig ist und welcher Lüfter reicht.

- **Wärmeweg:** Bauteil → Platine (vorhandene Platinen-Thermik, Innenluft statt Umgebung) → Innenluft → Wand innen → Leitung durch den Kunststoff → Wand außen → Umgebung (freie Konvektion je Fläche und Lage, Strahlung mit ε = 0,9). Dazu Strahlung der Platine an Deckel und Boden, Leitung über die Dome zum Boden und ein direkter Weg Bauteil → Wand bei höchstens 5 mm Luftspalt.
- **Schlitze:** Kamineffekt Q = Cd·A*·√(2·g·H·ΔT/Ti) mit wirksamer Fläche aus Zu- und Abluft, Höhenunterschied und Ausflusszahl 0,6 (Annahme, einstellbar). Schlitze nur auf einer Höhe bringen kaum etwas – Zuluft unten, Abluft oben.
- **Lüfter:** Kennlinie linear zwischen Q_max und p_max. Ohne Datenblatt aus einer Tabelle je Baugröße (25–60 mm, je ein belegter Lüfter, andere Drehzahlklassen über die Ähnlichkeitsgesetze geschätzt); mit Datenblatt eigene Werte. Der Arbeitspunkt ergibt sich mit dem Widerstand der übrigen Öffnungen. Warnungen bei Kurzschluss-Strömung (Schlitze direkt neben dem Lüfter), Lüfter ohne Zu-/Abluft und zu kleinen Öffnungen.
- **Erweichung:** Warnung, wenn Wand, Deckel oder ein Dom näher als der eingestellte Abstand (Standard 15 K) an die Erweichung kommt (kleinerer Wert aus Glasübergang und HDT bei 0,45 MPa). Der Domkopf liegt an der Platine und wird so warm wie sie an der Stelle – oft die heißeste Kunststoffstelle.

![Gehäuse, Lüftung und Prüfungen](img/gehaeuse-waerme-details.jpg)
*Gehäuse, Lüftung und Prüfungen*

**1** Wände innen/außen, Wärme je Fläche, heiße Stellen (Dome an der Platine) · **2** Lüftung: Durchsatz mit Formel bzw. Lüfter-Arbeitspunkt · **3** Prüfungen: Erweichung, Bauteilgrenzen, Lüftungsfehler

> ⚠️ **Achtung:** Die Rechnung ist grob (Größenordnung ±20–30 % auf die Erwärmung): stationärer Endzustand, gut durchmischte Innenluft, Gehäuse frei stehend mit dem Deckel oben, Wände massiv (Füllgrad einstellbar), sonst dicht. Alle Annahmen stehen aufklappbar unter **Annahmen**, alle Kennwerte mit Quelle unter **Kennwerte und Quellen**. Für Grenzfälle am fertigen Gerät nachmessen.

#### Ausgabe

- **3MF:** alle Teile mit Namen und Farbe, in Drucklage auf einer 256-mm-Druckplatte verteilt; Schrift-Einlagen als eigener Körper im Teil.
- **STL** je Teil.
- In **Stückliste & Export** stehen die Gehäuseteile mit Schrauben, Einsätzen, Füßen und geschätztem Filamentgewicht.

> ⚠️ **Achtung:** Alle Maße sind Startwerte für FDM-Drucker mit 0,4-mm-Düse. Drucker, Filament und Einstellungen streuen – das Passstück zeigt, ob Spiel und Bohrungen am eigenen Drucker passen.

Siehe auch: [3D-Ansicht](#t-view) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

## Schaltplan

<a id="t-sch-basics"></a>
### Schaltplan: Bauteile setzen und verschieben

*Bauteile aus der Bibliothek holen, platzieren, drehen und mit Werten versehen.*

![Der Schaltplan-Editor](img/schematic.jpg)
*Der Schaltplan-Editor*

**1** Werkzeuge: Auswahl, Bauteil, Baustein, Draht, Netzname, Versorgung · **2** Zeichenfläche – Raster 1,27 mm · **3** Prüfung und Netze des Schaltplans · **4** Übernahme auf die Platine

1. **Bauteil …** (B) öffnet die Bibliothek. Symbol suchen, „In den Schaltplan setzen" wählen.
2. Das Symbol hängt am Mauszeiger: **R** dreht, **X** spiegelt, ein Klick setzt es ab. Esc beendet.
3. Mit **Auswahl** (S) ein Bauteil anklicken: rechts stehen Bezeichner, Wert und Footprint zum Ändern.
4. Ziehen verschiebt – angeschlossene Drähte gehen mit.
5. Ziehen auf freier Fläche spannt einen **Rahmen** auf und wählt alles darin. Die Ansicht verschiebst du mit der rechten oder mittleren Maustaste.

> 💡 **Tipp:** Ohne Footprint kann ein Bauteil nicht auf die Platine. Rechts unter „Auswahl" steht ein Knopf, der die Bibliothek zur Footprint-Wahl öffnet.

Siehe auch: [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Vom Schaltplan auf die Platine](#t-sch-sync) · [Bibliothek: Symbole, Footprints, Online-Teile](#t-library)

<a id="t-sch-wire"></a>
### Schaltplan: verdrahten, Netze benennen, Versorgung

*Drähte ziehen oder Pins über gleiche Netznamen verbinden.*

1. **Am schnellsten:** im Werkzeug **Auswahl** vom freien Ende eines Pins (grüner Ring beim Darüberfahren) zum Ziel ziehen. Der Draht verlässt den Pin in seiner Richtung und läuft von selbst um Bauteile und fremde Pins herum.
2. **Draht** (W): auf einen Pin klicken, dann auf das Ziel. Dazwischen setzt jeder Klick einen Knick; Doppelklick oder Rechtsklick beendet.
3. **Netzname** (L): Namen eintippen und auf ein Drahtende oder einen Pin klicken. Alles mit demselben Namen ist verbunden – auch ohne Draht quer übers Blatt.
4. **Versorgung** (P): GND, +3V3, +5V … auswählen und an den Pin setzen.
5. **✕ offen** (Q) markiert Pins, die absichtlich frei bleiben – sonst meldet die Prüfung sie.

> ⚠️ **Achtung:** Zwei Drähte, die sich nur kreuzen, sind **nicht** verbunden. Verbunden ist, was an einem Punkt endet – erkennbar am Punkt auf der Kreuzung.

> 💡 **Tipp:** Rechts unter „Netze" steht jedes Netz mit seinen Pins. Ein Klick hebt es im Schaltplan hervor. Unter „Prüfung" stehen offene Pins, doppelte Bezeichner und alles, was elektrisch nicht zusammenpasst.

Siehe auch: [Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins](#t-sch-erc) · [Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung](#t-sch-connect) · [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Vom Schaltplan auf die Platine](#t-sch-sync)

<a id="t-sch-erc"></a>
### Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins

*Die Prüfung läuft beim Zeichnen mit und meldet, was elektrisch nicht zusammenpasst – ohne Zusatzsymbole wie in KiCad.*

Rechts unter **Prüfung** steht jede Auffälligkeit als Zeile; ein Klick springt zur Stelle. Rot ist ein Fehler, gelb ein Hinweis. Die Liste aktualisiert sich bei jeder Änderung.

![USB-C-Eingang und 3,3-V-Regler, noch nicht miteinander verbunden](img/sch-erc.jpg)
*USB-C-Eingang und 3,3-V-Regler, noch nicht miteinander verbunden*

**1** Prüfung: der Regler-Eingang +5V hat keine Quelle – die Buchse liefert VBUS · **2** Bezeichner neu nummerieren · **3** Die Stelle im Schaltplan: Klick auf die Zeile springt dorthin

#### Was geprüft wird

- **Pin-Arten gegeneinander:** zwei Ausgänge auf einem Netz, Ausgang gegen Versorgung, zwei Regler-Ausgänge zusammen, Gegentakt-Ausgang an einer Open-Collector-Leitung (Fehler); Ausgang mit bidirektionalem oder Tri-State-Pin (Hinweis). Je Netz erscheint eine Zeile mit den beiden Pins und ihrer Art.
- **Versorgung ohne Quelle:** Ein Versorgungspin (VCC, VIN, GND …) hängt an einem Netz, an dem weder ein Regler-Ausgang noch ein Stecker, eine Batterie oder ein Prüfpunkt sitzt.
- **Nur Eingänge:** Ein Netz verbindet ausschließlich Eingänge – niemand legt den Pegel fest.
- **Beschalteter NC-Pin:** Ein Pin, der laut Symbol frei bleiben muss, ist angeschlossen.
- **Offene Pins, einzelne Anschlüsse, lose Drähte, doppelte oder fehlende Bezeichner, fehlende Footprints.**

#### Kein PWR_FLAG nötig

KiCad verlangt an jedem Versorgungsnetz ein Hilfssymbol, sonst gibt es Fehlermeldungen. BoardLab erkennt die Quelle selbst: **Stecker, Klemmen, Batterien und Prüfpunkte** speisen ihr Netz, und die Versorgung gilt als weitergereicht über **Sicherung, Drossel, Ferrit, Diode, Widerstand, Schalter, Brücke und Transistor** – also auch hinter einem Verpolschutz oder der Drossel eines Schaltreglers.

> 💡 **Tipp:** Ein Pin, der absichtlich frei bleibt, bekommt mit **✕ offen** eine Marke – dann meldet ihn die Prüfung nicht mehr.

> ⚠️ **Achtung:** Die Prüfung stützt sich auf die Pin-Arten aus der Bibliothek. Sind sie dort falsch eingetragen (häufig bei „passiv" gezeichneten Reglern), kann eine Meldung fehlen. Das Datenblatt bleibt maßgeblich.

Siehe auch: [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung](#t-sch-connect) · [Bezeichner neu nummerieren](#t-sch-number) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-sch-number"></a>
### Bezeichner neu nummerieren

*R1, R2, R3 … wieder fortlaufend und in Leserichtung – die Platine zieht mit.*

Nach Löschen, Kopieren und Umbauen haben die Bezeichner Lücken und springen über das Blatt. **Neu nummerieren** zählt je Buchstabe (R, C, U …) wieder von 1 an.

1. Im Schaltplan rechts unter **Bezeichner** auf **Neu nummerieren …** klicken.
2. **zeilenweise** (von oben, in jeder Zeile von links nach rechts) oder **spaltenweise** wählen.
3. Die Liste zeigt jede Änderung (`R7 → R2`). Ein Klick auf eine Zeile springt zum Bauteil.
4. **Übernehmen** – oder **Abbrechen**, dann bleibt alles, wie es war.

- Die **Platine zieht mit**: Bauteile behalten Lage, Seite und Kupfer, nur der Name ändert sich. Ein Abgleich ist danach nicht nötig.
- Mehrteilige Bauteile (U1A, U1B) zählen als eines.
- Netznamen, die aus einem Bezeichner gebildet sind (`Net-(R7-2)`), werden mit umbenannt – auch in Netzklassen, Längengruppen und Stromangaben.
- Versorgungssymbole haben keinen Bezeichner und bleiben unberührt.
- Ein Schritt in **Rückgängig** (Strg+Z) nimmt alles zurück.

> 💡 **Tipp:** Erst die Bauteile auf dem Blatt ordnen, dann nummerieren – so findet man R12 später auch neben R11.

Siehe auch: [Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins](#t-sch-erc) · [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco) · [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics)

<a id="t-sch-fields"></a>
### Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"

*Alle Bauteile in einer Tabelle bearbeiten – viele auf einmal, mit Vorschau, in Schaltplan und Platine zugleich.*

Die **Bauteiltabelle** zeigt jedes Bauteil mit Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer, Hersteller, **nicht bestücken** und eigenen Feldern. Bauteile aus Schaltplan und Platine stehen in einer Liste – auch bei importierten Platinen ohne Schaltplan.

![Bauteiltabelle aus der Bestellampel geöffnet – die Bauteile ohne LCSC-Nummer sind schon gewählt](img/sch-fields.jpg)
*Bauteiltabelle aus der Bestellampel geöffnet – die Bauteile ohne LCSC-Nummer sind schon gewählt*

**1** Anzahl der Bauteile, Positionen der Stückliste und nicht bestückte Teile · **2** Suchen, Gleiche zusammenfassen, Filter · **3** Ein Feld für alle gewählten Zeilen auf einmal setzen, nicht bestücken, LCSC-Daten holen · **4** Die Tabelle: Klick in eine Zelle ändert den Wert, geänderte Zellen sind hinterlegt · **5** „Übernehmen“ schreibt alles in einem Schritt in Schaltplan und Platine

1. Öffnen: im Schaltplan rechts unter **Bauteile** auf **Alle Bauteile als Tabelle …** – oder im Schritt **Stückliste & Export** neben „Stückliste" auf **Bearbeiten …**. In der Bestellampel springt **In der Tabelle eintragen** direkt zu den Bauteilen ohne LCSC-Nummer.
2. In eine Zelle schreiben; **Enter** oder Verlassen trägt den Wert in den Entwurf ein. Geänderte Zellen sind hinterlegt.
3. Für viele Bauteile auf einmal: Zeilen wählen und oben in der Setzleiste Feld und Wert angeben, dann **Setzen**.
4. Unten steht, was sich ändert – Werte, Nummern, getauschte Bauformen.
5. **Übernehmen** schreibt alles in einem Schritt. **Strg+Z** nimmt es wieder zurück.

- **Gleiche zusammenfassen**: Bauteile mit gleichem Wert und gleicher Bauform stehen in einer Zeile (`R1–R4, R7`). Eine Eingabe gilt dann für alle. Weichen Werte innerhalb ab, steht „(verschieden)" in der Zelle.
- **Positionen** in der Kopfzeile zählen wie die Stückliste: bestückte Bauteile mit gleichem Wert, gleicher Bauform und gleicher LCSC-Nummer sind eine Position. Eine zusammengefasste Zeile mit verschiedenen Nummern sind also mehrere Positionen.
- **ohne LCSC-Nr.** zeigt wie die Bestellampel auch Bauteile, deren Nummer nur im Schaltplan steht: Stückliste und Bestellung lesen die Platine.
- **Auswahl**: Klick wählt eine Zeile, Umschalt+Klick einen Bereich, Strg+Klick schaltet einzelne Zeilen dazu. Strg+A wählt alle sichtbaren.
- **Sortieren**: Klick auf eine Spaltenüberschrift, ein zweiter Klick dreht die Reihenfolge um.
- **Strg+V** mit mehreren Zeilen verteilt die Werte ab der Zelle nach unten, mit Tabulatoren auch nach rechts.
- **Nicht bestücken**: Das Bauteil bleibt in Schaltplan und Platine, fehlt aber in Stückliste (BOM), Bestückungsliste (CPL), Bestellampel und Preisschätzung. In der 3D-Ansicht ist es ausgeblendet, im Schaltplan blass. Der STEP-Export, die Schaltungssimulation und die Entwurfsprüfung rechnen es weiter mit.
- **Die Platine zieht mit**: Wert, Nummern und „nicht bestücken" stehen danach im Schaltplan und auf der Platine gleich.
- **Footprint tauschen**: Ein anderer Footprint sitzt auf der Platine an derselben Stelle, mit gleicher Drehung und Seite; die Pads behalten ihre Netze. Ein LCSC-Footprint bringt seine Nummer, Hersteller-Teilenummer und Hersteller mit. Ein eigenes 3D-Modell bleibt an seinem Platz – passt es nicht zur neuen Bauform, in der 3D-Ansicht ein anderes zuweisen.
- **Schaltplan ≠ Platine**: Stehen auf beiden Seiten verschiedene Angaben, ist die Zeile markiert. Zeilen wählen und **Schaltplan gilt** oder **Platine gilt** drücken. Hat nur eine Seite eine Angabe (etwa die Nummer eines LCSC-Footprints), trägt **Fehlende Seite ergänzen** sie für die gewählten Zeilen auch auf der anderen Seite ein; ändert man das Feld, geschieht das von selbst.
- **LCSC-Daten holen** fragt für die gewählten Zeilen die öffentliche LCSC-Teileseite ab – kostenlos, ohne Anmeldung – und trägt Hersteller-Teilenummer und Hersteller in den Entwurf ein.
- Im Schaltplan lassen sich Wert, LCSC-Nummer und „nicht bestücken" auch rechts in der Auswahl setzen. Der Wert gilt dann für alle Teile eines mehrteiligen Bauteils und auch auf der Platine.

> 💡 **Tipp:** Teilenummern aus einer Tabellenkalkulation übernehmen: dort die Spalte kopieren, hier in die erste Zelle klicken und Strg+V drücken.

> ⚠️ **Achtung:** Nach einem Footprint-Tausch die Leiterbahnen im Layout prüfen: Bahnen an den alten Pads bleiben liegen. Der Wert auf dem Bestückungsdruck wird nicht nachgezogen.

Siehe auch: [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Preisschätzung und günstigere Teile](#t-bom-price) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab) · [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco)

<a id="t-sch-connect"></a>
### Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung

*Verbindungen eintippen statt ziehen, eine Gruppe ×N kopieren, typische Fehler sofort als Fähnchen am Bauteil sehen.*

![Verbinden per Text und Fähnchen der Live-Prüfung](img/sch-connect.jpg)
*Verbinden per Text und Fähnchen der Live-Prüfung*

**1** Verbindungen eintippen, Strg+Enter führt aus · **2** Ergebnis je Zeile: ✓ erledigt, ✗ mit Grund · **3** Fähnchen am Bauteil: gelb = Hinweis, nah herangezoomt mit Text · **4** Auswahl ×N vervielfältigen

#### Verbinden per Text

Rechts unter **Verbinden per Text** eine Zeile je Verbindung eintippen. Pins heißen `Bauteil.Pin` – mit Nummer (`R1.2`) oder Namen (`U1.SDA`, `D1.A`, `D1.K`).

- `R1.2 > D1.A` – Draht zwischen zwei Pins (auch `-`, `->` oder Leerzeichen). Der Weg wird automatisch um Bauteile herum geführt.
- `GND: D1.K, U1.GND` – alle Pins an ein Netz. Bei GND, +3V3, +5V, VBUS … setzt BoardLab ein Versorgungssymbol, sonst einen Netznamen.
- Mehrere Zeilen oder mit `;` getrennt. Liegen zwei Pins weit auseinander, verbindet BoardLab sie über Netznamen statt über einen langen Draht.

> 💡 **Tipp:** Ein Tippfehler bricht nichts ab: Jede Zeile wird einzeln ausgeführt und unten mit ✓ oder ✗ samt Grund gemeldet – bei einem unbekannten Pin stehen die vorhandenen Pins dabei.

#### Vervielfältigen (×N)

![Eine LED mit Vorwiderstand ×3](img/sch-dup.jpg)
*Eine LED mit Vorwiderstand ×3*

**1** Anzahl und Richtung, dann „Kopieren" · **2** Kopien mit neuen Bezeichnern R2…R4, D2…D4 · **3** Jede Kopie hat ihr eigenes Netz (LED_2, LED_A_2 …), GND bleibt gemeinsam

1. Mit **Auswahl** auf freier Fläche einen **Rahmen** um die Gruppe ziehen (Umschalt fügt hinzu).
2. Rechts unter „Auswahl" die **Anzahl** eintragen und **→** (nebeneinander) oder **↓** (untereinander) wählen.
3. **Kopieren** – Bauteile bekommen neue Bezeichner, Drähte, Netznamen und Versorgung kommen mit.

Netznamen, die nur innerhalb der Gruppe vorkommen, bekommen je Kopie eine Nummer – sonst wären alle Kopien miteinander verbunden. Netze, die aus der Gruppe hinausführen (ein Bus, ein gemeinsames Signal), bleiben gemeinsam.

#### Live-Prüfung am Bauteil

Während du zeichnest, prüft BoardLab typische Fehler und zeigt sie als **Fähnchen** direkt am Bauteil. Sie stehen auch in der Liste „Prüfung" (mit ⚑) – ein Klick springt hin.

- LED an einer Versorgung **ohne Vorwiderstand**.
- I²C-Leitung (SDA/SCL) **ohne Pull-up** zur Versorgung.
- Netz mit Versorgungspins, aber **ohne Quelle** (kein Regler, kein Versorgungssymbol, kein Stecker).
- IC-Versorgungspin **ohne Abblockkondensator** zu GND.

Siehe auch: [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltungsbausteine einsetzen](#t-sch-blocks)

<a id="t-sch-blocks"></a>
### Schaltungsbausteine einsetzen

*Fertige Teilschaltungen – USB-C, Spannungsregler, ESP32 – mit einem Klick samt Werten, Footprints und Teilenummern.*

![Baustein auswählen und einsetzen](img/blocks.jpg)
*Baustein auswählen und einsetzen*

**1** „Baustein …" öffnet die Auswahl rechts · **2** Baustein wählen; darunter stehen die Bauteile mit Wert und LCSC-Nummer · **3** Netznamen der Anschlüsse – gleiche Namen verbinden Bausteine miteinander · **4** Einsetzen · **5** Hinweise für das Layout

1. Im Schaltplan **Baustein …** wählen.
2. Rechts den Baustein aussuchen.
3. Bei Bedarf die **Netznamen** anpassen: Soll der Längsregler an der USB-Buchse hängen, bei „Eingang" statt `+5V` den Namen `VBUS` eintragen.
4. **In den Schaltplan setzen**. Der Baustein landet unter dem, was schon da ist.
5. Mit **Mit der Platine abgleichen** kommen die Bauteile als zusammenhängende Gruppe neben die Platine – Kondensatoren stehen schon dort, wo sie hingehören.

#### Vorhandene Bausteine

- USB-C-Eingang (USB 2.0) mit CC-Widerständen und ESD-Schutz
- 3,3 V Längsregler (AMS1117, 1 A)
- 3,3 V Abwärtsregler (AP63203, 2 A, bis 32 V Eingang)
- ESP32-S3 Grundbeschaltung mit Reset, Boot-Taster und USB
- Status-LED
- I²C-Pull-ups
- 5 V Abwärtsregler (AP63205, 2 A, bis 32 V Eingang)
- Verpolschutz mit P-Kanal-MOSFET
- Lastschalter mit Freilaufdiode (Relais, Ventil, Motor, LED-Streifen)
- Li-Ion-Laderegler (MCP73831, 500 mA) mit Lade-LED
- Motortreiber DRV8833 (2 × 1,5 A)
- USB-Seriell-Wandler CH340C (ohne Quarz, mit DTR/RTS)
- CAN-Bus 3,3 V (SN65HVD230) mit 120-Ω-Abschluss
- RS-485 3,3 V (SP3485) für Modbus
- Quarz mit Lastkondensatoren

> ⚠️ **Achtung:** Die Werte folgen den Grundschaltungen der Datenblätter. Vor der Bestellung trotzdem gegen das Datenblatt und die eigene Anwendung prüfen – etwa die Spannungsfestigkeit der Kondensatoren.

> 💡 **Tipp:** Interne Netze eines Bausteins (z. B. SW beim Schaltregler) bekommen beim zweiten Einsetzen automatisch eine Nummer, damit zwei gleiche Bausteine nicht versehentlich verbunden sind.

Siehe auch: [Vom Schaltplan auf die Platine](#t-sch-sync) · [Bauteile platzieren und verschieben](#t-layout-move) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open)

<a id="t-sch-sync"></a>
### Vom Schaltplan auf die Platine

*„Mit der Platine abgleichen" zeigt alle Unterschiede und übernimmt nur, was du auswählst.*

1. Rechts unten bei „Platine" die **Größe** einstellen (solange die Platine ein Rechteck ist).
2. **Mit der Platine abgleichen …** drücken. Es erscheint die Änderungsliste (siehe „Abgleich Schaltplan ↔ Platine").
3. Häkchen setzen oder entfernen, dann **Übernehmen**.
4. Neue Bauteile liegen rechts neben der Platine. Vorhandene bleiben, wo sie sind.
5. **Zum Layout** wechseln und die Bauteile auf die Platine ziehen.

> 💡 **Tipp:** Der Abgleich lässt sich beliebig oft wiederholen. Bauteile werden am Bezeichner erkannt.

Siehe auch: [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco) · [Bauteile platzieren und verschieben](#t-layout-move) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open)

<a id="t-sch-eco"></a>
### Abgleich Schaltplan ↔ Platine (Änderungsliste)

*Änderungen sauber übertragen: neue und überzählige Bauteile, Werte, Bauformen, umbenannte Netze, Pads in anderen Netzen.*

Statt blind zu überschreiben, zeigt BoardLab zuerst jede Abweichung als eigene Zeile. Nur angehakte Zeilen werden übernommen.

- **hinzufügen** – Bauteil steht im Schaltplan, fehlt auf der Platine. Es landet rechts neben der Platine.
- **entfernen** – Bauteil liegt nur auf der Platine. Standardmäßig **nicht** angehakt, weil das oft Absicht ist (Befestigungslöcher, Testpunkte, Logos).
- **Wert** und **Bauform** – mit **→ Platine** gilt der Schaltplan, mit **→ Schaltplan** wird der Schaltplan an die Platine angepasst (Rückannotation). Eine getauschte Bauform sitzt an derselben Stelle, mit gleicher Drehung und Seite.
- **Netz umbenennen** – alle Pads eines Netzes heißen jetzt anders. Leiterbahnen, Vias und Flächen bleiben angeschlossen, nichts muss neu verlegt werden.
- **Pads in ein anderes Netz** – einzelne Pins wurden umverdrahtet. Hängt an einem solchen Pad eine Leiterbahn, die sonst nirgends hinführt, wandert sie mit. Verbindet sie dagegen noch Pads des alten Netzes, ist die Zeile rot markiert: Das Kupfer bleibt, wie es ist, und die Regelprüfung zeigt die Stelle als Kurzschluss – diese Bahn neu führen.

> 💡 **Tipp:** Strg+Z im Layout oder Schaltplan nimmt den ganzen Abgleich in einem Schritt zurück.

> ⚠️ **Achtung:** Pins ohne passendes Pad (z. B. Symbol mit Pins A/K, Footprint mit 1/2) stehen unter der Liste. Dann passt Symbol und Footprint nicht zusammen – im Schaltplan den richtigen Footprint wählen.

Siehe auch: [Vom Schaltplan auf die Platine](#t-sch-sync) · [Regelprüfung im Layout](#t-layout-drc) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

## Layout

<a id="t-layout"></a>
### Layout: Überblick

*Werkzeuge oben, Lagen und Regelprüfung rechts, Hinweiszeile unten.*

![Der Layout-Editor](img/layout.jpg)
*Der Layout-Editor*

**1** Werkzeuge: Auswahl, Leiterbahn, Via, Fläche, Umriss, Bauteil · **2** Platine: rot = oben, blau = unten, weiße Linien = offene Verbindungen · **3** Lagen ein- und ausblenden, aktive Lage wählen · **4** Regelprüfung – ein Klick springt zur Stelle · **5** Hinweiszeile: sagt, was das Werkzeug gerade erwartet

- Die **aktive Lage** (rechts mit „aktiv" markiert) ist die, auf der neu verlegt wird.
- Weiße dünne Linien sind **offene Verbindungen** (Luftlinien): Diese Pads gehören zusammen, sind aber noch nicht verbunden.
- Kreise mit Strich markieren **Regelverstöße**.
- Die Zeile unten erklärt immer das gewählte Werkzeug.
- Netze und Netzklassen können eine eigene **Farbe** bekommen; dann sind ihre Bahnen, Flächen und Luftlinien in dieser Farbe gezeichnet. Alle Netze auf einen Blick zeigt die **Netzübersicht** (Knopf „Netze" oder N).

Siehe auch: [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route) · [Regelprüfung im Layout](#t-layout-drc) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Tastenkürzel](#t-shortcuts)

<a id="t-layout-move"></a>
### Bauteile platzieren und verschieben

*Mit „Auswahl" anklicken und ziehen; R dreht, W wechselt die Seite.*

1. Werkzeug **Auswahl** (S).
2. Bauteil anklicken und ziehen. Die Luftlinien zeigen, wohin es verbunden wird – so platzieren, dass sie kurz sind und sich wenig kreuzen.
3. **R** dreht um 90°, **W** setzt das Bauteil auf die andere Seite.
4. Ziehen im Leeren spannt einen **Rahmen** auf und wählt mehrere Teile.
5. Rechts unter „Auswahl" lassen sich Position, Drehung und die Netze der Pads eintragen.

> 💡 **Tipp:** Schon verlegte Leiterbahnen bleiben beim Verschieben am Pad hängen und werden mitgezogen.

> 💡 **Tipp:** Zuerst Stecker und alles mit fester Lage setzen, dann die großen ICs, zuletzt die Kleinteile dicht an ihre Pins.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Vom Schaltplan auf die Platine](#t-sch-sync)

<a id="t-layout-route"></a>
### Leiterbahnen verlegen

*Auf ein Pad klicken, Knicke setzen, auf dem Ziel beenden – die Bahn weicht fremdem Kupfer aus.*

![Einstellungen zum Verlegen](img/route.jpg)
*Einstellungen zum Verlegen*

**1** Werkzeug „Leiterbahn" · **2** Raster und Leiterbahnbreite · **3** Größe neuer Vias · **4** „Hindernissen ausweichen" – die Bahn hält den Regelabstand von selbst

1. Werkzeug **Leiterbahn** (L).
2. Auf ein **Pad**, ein Via oder eine vorhandene Bahn klicken. Die Ziele desselben Netzes bekommen einen weißen Ring. Oder einfach **frei auf die Platine** klicken – siehe unten „Frei ziehen“.
3. Jeder Klick setzt einen **Knick**. **K** wechselt, ob erst gerade oder erst schräg gelaufen wird.
4. **V** setzt ein Via und wechselt die Lage.
5. **Ohne Via-Setzen:** Liegt das Ziel auf der anderen Lage (z. B. ein SMD-Pad unten oder das Ende einer Bahn unten), einfach darauf klicken. Die Vorschau zeigt vorher, wo das Via hinkommt: bei einer Bahn direkt auf ihr Ende, sonst nahe am Ziel auf einem freien Platz. Ein roter Ring heißt: kein Platz für ein Via.
6. **+ / −** ändert die Breite ab dem nächsten Knick – so kann eine Bahn unterwegs breiter oder schmaler werden.
7. Ein Klick auf ein **Ziel** beendet die Bahn. Esc oder Rechtsklick bricht ab.

**Frei ziehen (ohne Netz beginnen):** Ein Klick ins Freie, auf ein Pad ohne Netz oder auf eine Bahn ohne Netz beginnt eine Bahn mit eigenem Netz **„Frei-1“**, „Frei-2“ … So prüft die Regelprüfung sie schon jetzt gegen alles andere Kupfer. Endet die Bahn auf einem Pad, Via oder einer Bahn **mit Netz**, übernimmt der ganze Zug dieses Netz. Umgekehrt geht eine frei gezogene Bahn, auf der eine normale Bahn endet, im Netz dieser Bahn auf. Strg+Z nimmt jeden Schritt zurück.

Endet oder beginnt eine breite Bahn in einem **kleinen Pad**, wird das letzte Stück von selbst schmal (Einschnürung, siehe „Leiterbahnbreite ändern").

Mit **Fremde Bahnen wegschieben** (Push-and-Shove) räumt die neue Bahn fremde Leiterbahnen im Regelabstand zur Seite – siehe eigenes Thema. Geht das nicht, greift **Hindernissen ausweichen**.

Mit **Hindernissen ausweichen** sucht BoardLab den kürzesten Weg um fremdes Kupfer herum. Wird die Vorschau **rot**, gibt es auf dieser Lage keinen Weg: Ein Klick setzt die Bahn dann **nicht**, damit kein Kurzschluss entsteht. Mit V die Lage wechseln – oder mit **Strg+Klick** bewusst trotzdem setzen.

Bahnen laufen nur **waagerecht, senkrecht oder im 45°-Winkel**. Wird ein Bauteil verschoben, bekommt eine gedehnte Bahn einen 45°-Knick statt eines schiefen Stücks. Andere Winkel lassen sich unter „Regeln und Netzklassen" freischalten.

Ein **Via** setzt BoardLab nur dort, wo es den Abstand zu fremdem Kupfer, zu Bohrungen und zur Kante hält; sonst steht unten der Grund. Strg+Klick setzt es trotzdem.

#### Mehrere Bahnen parallel

Mit **Umschalt+Klick** mehrere Startpads sammeln, dann ohne Umschalt weiterklicken: Die Bahnen laufen als Bündel im eingestellten Abstand.

> 💡 **Tipp:** Die Breite „wie im Netz üblich" übernimmt die Breite, die das Netz schon hat – oder die der Netzklasse.

Siehe auch: [Fremde Bahnen wegschieben (Push-and-Shove)](#t-layout-shove) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open) · [Regeln und Netzklassen](#t-layout-rules) · [Strom je Leiterbahn](#t-layout-current) · [Kupferflächen und Vias](#t-layout-pour)

<a id="t-layout-width"></a>
### Leiterbahnbreite ändern, ganzen Pfad wählen, Einschnürung

*Klick auf eine Bahn wählt den ganzen Pfad bis zu den Pads; Breite per Knopf, Zahl oder + / −.*

![Ein Klick hat den ganzen Pfad gewählt](img/layout-width.jpg)
*Ein Klick hat den ganzen Pfad gewählt*

**1** Gewählter Pfad – weiß, über Vias hinweg · **2** Stücke, Länge und Breite des Pfads · **3** Breite mit einem Klick setzen · **4** Eigene Breite eintippen (Enter)

1. Werkzeug **Auswahl** (S), dann auf eine Leiterbahn klicken. Gewählt wird der **ganze Pfad** von Pad zu Pad – auch über Vias auf die andere Lage, solange er sich nicht verzweigt.
2. Rechts unter „Auswahl" einen Wert anklicken (0,15 bis 3 mm) oder eine eigene Breite eintippen.
3. **+ / −** macht die gewählten Bahnen eine Stufe breiter oder schmaler.
4. Nur ein Stück ändern: mit **Umschalt+Klick** einzelne Stücke wählen.

Beim **Verlegen** ändert **+ / −** die Breite ab dem nächsten Knick. Eine Bahn kann so unterwegs breiter oder schmaler werden, z. B. breit am Stecker und schmal zwischen den IC-Pins.

#### Einschnürung am kleinen Pad

Endet eine breite Bahn in einem Pad, das schmaler ist als sie, läuft sie bis kurz vor das Pad in voller Breite und das **letzte Stück schmal** hinein (höchstens 80 % der kleineren Pad-Seite, nie unter der Mindestbreite). Das gilt auch am Anfang. Die Vorschau zeigt es schon vor dem Klick, unten steht, wie schmal es wird.

> 💡 **Tipp:** Ob der Abstand nach dem Verbreitern noch reicht, zeigt die Regelprüfung rechts sofort. Strg+Z nimmt jede Breitenänderung zurück.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Strom je Leiterbahn](#t-layout-current) · [Regeln und Netzklassen](#t-layout-rules)

<a id="t-layout-view"></a>
### Ansicht drehen und von unten ansehen

*⟳ 90° dreht die Ansicht, „Ansicht: unten" zeigt die Platine gespiegelt von unten – die Platine selbst bleibt unverändert.*

![Gedreht und von unten gesehen](img/layout-view.jpg)
*Gedreht und von unten gesehen*

**1** Ansicht um 90° drehen · **2** Von unten ansehen (gespiegelt) · **3** Untere Lage oben, unterer Druck violett · **4** Aktive Lage wechselt auf unten

1. **⟳ 90°** dreht die Ansicht im Uhrzeigersinn, z. B. um Beschriftung bequem zu setzen. Daneben steht der Winkel.
2. **Ansicht: oben/unten** dreht die Platine um wie in der Hand: alles erscheint **gespiegelt**, die untere Kupferlage und der untere Bestückungsdruck liegen obenauf, die untere Lage wird aktiv.
3. Zurück mit denselben Knöpfen. **Einpassen** passt die gedrehte Ansicht ins Fenster.

Es ändert sich nur die **Ansicht** – Koordinaten, Gerber-Daten und Bestückung bleiben gleich. Verlegen, Auswählen, Ziehen und Zoomen funktionieren in jeder Lage der Ansicht wie gewohnt.

> 💡 **Tipp:** Der untere Bestückungsdruck ist violett, der obere weiß – so sieht man auch in der Ansicht von unten sofort, auf welcher Seite ein Text steht.

Siehe auch: [Lagen – Kupfer, Druck und Umriss per Klick wählen](#t-layout-layers) · [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route)

<a id="t-layout-shove"></a>
### Fremde Bahnen wegschieben (Push-and-Shove)

*Beim Verlegen weichen vorhandene Leiterbahnen anderer Netze im Regelabstand zur Seite – immer im 45°-Raster.*

1. Werkzeug **Leiterbahn** (L), rechts **Fremde Bahnen wegschieben** einschalten (Standard).
2. Einfach durch eine Gasse ziehen, in der schon Bahnen liegen: Die Vorschau zeigt, wohin sie ausweichen (gestrichelt), ihre alte Lage wird ausgeblendet.
3. Klick setzt die neue Bahn **und** übernimmt die verschobenen. **Strg+Z** nimmt beides in einem Schritt zurück.

- Geschoben werden ganze **Leiterbahnzüge** zwischen Pads, Vias und Abzweigen. Ihre Enden bleiben an den Pads, nur das Stück neben der neuen Bahn macht einen 45°-Bogen.
- Wer geschoben wird, schiebt weiter (bis zu vier Bahnen hintereinander).
- **Pads, Vias und die Platinenkante** bewegen sich nie. Müsste eine Bahn dorthin ausweichen, quer über die neue Bahn springen oder sitzt ihr Pad direkt daneben, wird nicht geschoben – dann gilt „Hindernissen ausweichen" (Weg außen herum) oder die Vorschau wird rot.
- Der Abstand richtet sich nach den Regeln und Netzklassen beider Netze.

> 💡 **Tipp:** Kreuzt die neue Bahn eine vorhandene, lässt sich das durch Schieben nicht lösen – mit V die Lage wechseln.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Regeln und Netzklassen](#t-layout-rules)

<a id="t-layout-open"></a>
### Offene Verbindungen fertig verlegen lassen

*„verlegen" führt ein Netz automatisch zu Ende; der Autorouter erledigt ganze Platinen.*

1. Rechts den Abschnitt **Offene Verbindungen** aufklappen. Er listet die Netze, denen noch etwas fehlt.
2. **verlegen** neben einem Netz verlegt genau dieses – auf dem kürzesten freien Weg, bei Bedarf mit Vias.
3. **Alle … Netze verlegen** geht vor wie von Hand: breite Netze zuerst, dann die Masse-Pads an die Fläche anbinden, dann die Signale, zuletzt die Reste der Masse. Bleibt etwas offen, rücken diese Netze nach vorn und es wird bis zu dreimal neu verlegt.
4. Was danach offen bleibt, hat keinen freien Weg: von Hand verlegen, Bauteile umstellen oder den Autorouter nehmen.

#### Fortschritt, Abbrechen, Stoppen und behalten

**verlegen**, **Alle … Netze verlegen** und „Lagen übernehmen + neu verlegen“ rechnen im Hintergrund. Ein Fenster zeigt den Schritt, das Netz, den Durchgang und wie viele Verbindungen im bisher besten Durchgang offen blieben. Die Platine ist so lange gesperrt.

![„Alle 23 Netze verlegen“ auf der Demo-Platine ohne Leiterbahnen, im zweiten Durchgang](img/layout-routejob.jpg)
*„Alle 23 Netze verlegen“ auf der Demo-Platine ohne Leiterbahnen, im zweiten Durchgang*

**1** Was gerechnet wird, darunter der Fortschritt über alle Durchgänge · **2** Schritt, gerade verlegtes Netz und die Zeit seit dem Start · **3** Durchgang und wie viele Verbindungen im bisher besten offen blieben · **4** Stoppen und behalten übernimmt den besten Zwischenstand · **5** Abbrechen (Esc) lässt die Platine, wie sie war

- **Abbrechen** oder **Esc** beendet die Rechnung – die Platine bleibt unverändert.
- **Stoppen und behalten** übernimmt den besten Zwischenstand. Der Knopf wird frei, sobald es einen gibt.
- Während der Rechnung bleiben Rechner, Assistent, Hilfe und Befehlspalette bedienbar.
- Wer das Layout verlässt, bricht die Rechnung ab – die Platine bleibt unverändert, eine Meldung weist darauf hin.

#### Pads an die Fläche anbinden

Hat ein Netz eine Kupferfläche auf der anderen Lage (typisch: Masse unten), bekommt mit **…-Pads an Fläche anbinden** jedes SMD-Pad eine kurze Zuleitung und ein Via. Gesetzt wird nur, wo beides den Regelabstand hält – und möglichst so, dass die Nachbarpins ihren Weg nach außen behalten. Pads ohne Platz werden genannt.

> 💡 **Tipp:** Alles, was BoardLab selbst verlegt, hält den Regelabstand und bleibt im 45°-Raster. Die Demo-Platine ist genau so entstanden.

#### Autorouter (Freerouting)

Der Abschnitt **Autorouter** übergibt die ganze Platine an Freerouting und liest das Ergebnis zurück. Er ist gründlicher, weil er Bahnen auch wieder verdrängt, braucht aber länger.

> ⚠️ **Achtung:** Versorgungsnetze vorher über Netzklassen breiter einstellen – sonst werden sie so schmal verlegt wie Signale.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Regeln und Netzklassen](#t-layout-rules) · [Kupferflächen und Vias](#t-layout-pour) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets)

<a id="t-layout-pour"></a>
### Kupferflächen und Vias

*Masseflächen zeichnen oder über die ganze Platine gießen; Vias verbinden die Lagen.*

1. Werkzeug **Fläche**. Rechts Netz (meist GND) und Lage wählen.
2. **Ganze Lage** legt die Fläche über die ganze Platine – oder die Ecken einzeln anklicken und mit Doppelklick schließen.
3. Die Fläche hält von selbst Abstand zu fremdem Kupfer und füllt sich nach jeder Änderung neu.
4. Werkzeug **Via**: Klick auf eine Bahn, ein Pad oder in eine Fläche setzt eine Durchkontaktierung.

> 💡 **Tipp:** Eine durchgehende Massefläche auf der Unterseite ist der einfachste Weg zu einer ruhigen Platine. Unter „Feinschliff → Via-Stitching" verbindet BoardLab Flächen auf zwei Lagen im Raster.

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [EMV-Analyse](#t-emc)

<a id="t-layout-outline"></a>
### Platinenumriss – auch frei geformt aus SVG oder DXF

*Rechteck, abgerundet, frei gezeichnet oder aus einer Zeichnung übernommen.*

1. Werkzeug **Umriss**.
2. Rechts Breite, Höhe und Eckenradius eintragen – oder die **Ecken ziehen**. Doppelklick auf eine Kante fügt eine Ecke ein, Rechtsklick entfernt sie.
3. **Umriss aus SVG oder DXF …** übernimmt eine Zeichnung: Die größte geschlossene Kontur wird der Umriss, alle Konturen darin werden Ausschnitte.
4. Bei „Zeichnung: Breite" die gewünschte Breite in mm eintragen; 0 übernimmt die Größe aus der Datei.

> 💡 **Tipp:** So lässt sich die Platine passend zum Gehäuse fräsen lassen: Umriss im CAD als DXF ausgeben und hier einlesen.

> ⚠️ **Achtung:** Kurven werden in kurze Geradenstücke zerlegt. Für die Fertigung ist das ohne Belang.

Siehe auch: [Ecken abrunden – mit Radius wie im CAD](#t-layout-fillet) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab)

<a id="t-layout-fillet"></a>
### Ecken abrunden – mit Radius wie im CAD

*Jede Ecke von Umriss und Ausschnitten mit einem Radius runden, ändern oder wieder spitz machen.*

1. Im Werkzeug **Auswahl** auf eine Ecke der Platine klicken – am Umriss oder an einem Ausschnitt. Ein kleines Fenster fragt: **Nur diese Ecke** oder **Alle Ecken**.
2. An der Ecke erscheint ein Maßfeld wie in Fusion: **Radius eintippen** – die Rundung ist sofort gestrichelt zu sehen. Oder den **Griff** an der Bogenmitte schräg nach innen ziehen, wie eine Bildecke in Word.
3. Solange noch nicht bestätigt ist: **weitere Ecken anklicken**, sie bekommen denselben Radius. **Strg+Klick** auf eine gewählte Ecke wählt sie wieder ab – wie beim Abrunden in Fusion und Inventor.
4. **Enter** oder ✓ übernimmt alles in einem Schritt, **Esc** bricht ab. Strg+Z nimmt es zurück.

![Alle Ecken gewählt, Radius 6 mm eingetippt, die Ecke unten rechts mit Strg+Klick abgewählt](img/layout-fillet.jpg)
*Alle Ecken gewählt, Radius 6 mm eingetippt, die Ecke unten rechts mit Strg+Klick abgewählt*

**1** Maßfeld an der Ecke: Radius, Zahl der Ecken, größter möglicher Radius, ✓ übernimmt · **2** Abgewählte Ecke (Strg+Klick) – sie bleibt, wie sie ist · **3** Vorschau der neuen Kontur, gestrichelt; Griffe an den Bogenmitten zum Ziehen

Rechts unter **Ecken abrunden** gibt es weiter **Alle Ecken runden** mit einem festen Radius. Der Höchstwert im Maßfeld berücksichtigt, dass sich zwei gewählte Nachbarecken die Kante dazwischen teilen.

- **Radius ändern:** Klick auf eine schon runde Ecke ersetzt die alte Rundung durch den neuen Radius – auch bei Rundungen aus „Rechteck setzen" oder aus einer DXF.
- **Wieder spitz:** runde Ecke anklicken und Radius 0 eintippen.
- **Innenecken** (L-Form, Ausschnitte) werden als Hohlkehle gerundet – nötig, weil der Fräser ohnehin nur runde Innenecken schafft.
- **Zu großer Radius:** Ist eine anschließende Kante zu kurz, nennt BoardLab den größten möglichen Radius. „Alle Ecken runden" überspringt solche Ecken und sagt, wie viele.

> 💡 **Tipp:** Innenecken mit mindestens 0,5 mm Radius (besser 1 mm) runden: Der kleinste Fräser bei JLCPCB hat 1 mm Durchmesser – eine spitze Innenecke wird ohnehin mit 0,5 mm Radius gefräst.

Die Rundung ist tangential an beide Kanten und wird in Stücken von höchstens 0,15 mm gespeichert – in Gerber, Fräskontur und STEP-Export für Fusion ist sie glatt. Strg+Z nimmt jede Rundung zurück.

Siehe auch: [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Skizzieren wie in Inventor und Fusion](#t-sketch)

<a id="t-layout-coords"></a>
### Auf genaue Koordinaten setzen

*Bauteile, Vias, Texte und Logos per Zahl an eine Stelle setzen oder um einen festen Weg verschieben – mit wählbarem Nullpunkt.*

1. Ein Bauteil, ein Via, einen Text oder ein Logo anklicken.
2. Rechts unter **Auswahl** (bzw. bei der Beschriftung) **Position X / Y** eintippen – das Teil springt sofort dorthin. Bei Bauteilen gehen angeschlossene Leiterbahnen mit.
3. Bei Bauteilen auch die **Drehung** als Zahl, z. B. 45°.
4. Mehrere Teile gewählt: Weg in X und Y eintragen und **Verschieben um** – alles wandert genau so weit.

![Kondensator C1 gewählt: Position und Drehung als Zahl](img/layout-coords.jpg)
*Kondensator C1 gewählt: Position und Drehung als Zahl*

**1** Position X / Y und Drehung – eintippen, das Bauteil springt hin · **2** Nullpunkt der Koordinaten · **3** Das gewählte Bauteil

- **Nullpunkt** wählen: *Platine links unten* mit y nach oben (wie Fusion und Altium, Standard), *links oben* mit y nach unten, oder *absolut* wie in der KiCad-Datei.
- Die Statuszeile unten rechts zeigt die Mausposition im selben Bezug – so lassen sich Maße aus der Gehäusezeichnung direkt übernehmen.
- Das Bauteil sitzt mit seinem **Ursprung** auf der Koordinate (bei KiCad-Footprints meist die Mitte), Texte mit ihrem Ankerpunkt, Logos mit der Mitte.

> 💡 **Tipp:** Für Befestigungslöcher, Stecker an der Gehäusekante oder Taster unter einer Frontplatte: Maß aus Fusion ablesen, Nullpunkt „links unten" wählen und eintippen.

Siehe auch: [Bauteile platzieren und verschieben](#t-layout-move) · [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline)

<a id="t-layout-labels"></a>
### Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren

*Jeden Text, jeden Bezeichner und jedes Logo direkt auf der Platine anklicken und ändern – Lage, Größe, Winkel, Seite, Sperre.*

1. Werkzeug **Auswahl**, dann auf einen Text, einen Bezeichner (R1, U3 …) oder ein Logo klicken. Ein gestrichelter Rahmen zeigt die Auswahl, rechts erscheinen die Eigenschaften.
2. **Ziehen** verschiebt im Raster, die **Pfeiltasten** ebenso (mit Umschalt in 1-mm-Schritten).
3. Der **Eckgriff** unten rechts ändert die Größe; die Mitte bleibt stehen. Die Statuszeile zeigt die neue Höhe.
4. **R** dreht um 90°, **Umschalt+R** fragt einen freien Winkel ab. **W** wechselt die Seite – unten wird gespiegelt, damit es von unten lesbar ist.
5. **Doppelklick** auf einen Text ändert ihn direkt an der Stelle. **Entf** löscht.

![Bezeichner U1 angeklickt, rechts seine Eigenschaften](img/layout-labels.jpg)
*Bezeichner U1 angeklickt, rechts seine Eigenschaften*

**1** Gewählter Bezeichner mit Rahmen und Eckgriff – ziehen, drehen, Größe ändern · **2** Eigenschaften: Höhe und Strich, freier Winkel, Seite, Lage (Druck, Kupfer, Lötstopp frei), Ausrichtung, Sperre · **3** Bezeichner ordnen: alle neben ihr Bauteil, ohne Pads zu überdecken

- **Mehrere zugleich:** Umschalt+Klick oder Rahmen aufziehen – Höhe, Strich, Seite oder Winkel gelten dann für alle. **Alle Bezeichner wählen** macht z. B. alle auf einmal 1 mm hoch.
- **Bezeichner** gehören zum Bauteil: verschiebst du das Bauteil, wandert der Bezeichner mit. Allein verschoben bleibt das Bauteil stehen. Den Namen selbst änderst du am Bauteil.
- **Bezeichner ordnen** setzt jeden Bezeichner über, unter oder neben sein Bauteil – dort, wo er kein Pad, keine andere Beschriftung und nicht die Kante trifft. **Neben Bauteil setzen** macht das nur für die gewählten.
- **Logos** behalten ihre Vorlage: Breite, Drehung und Seite werden neu berechnet, die Füllung bleibt lückenlos.
- **Gesperrt** schützt vor versehentlichem Verschieben, Drehen und Löschen; ein oranger Rahmen zeigt es an.

> 💡 **Tipp:** Unter 0,8 mm Höhe oder 0,15 mm Strich wird Bestückungsdruck bei den meisten Fertigern unleserlich – das Eigenschaftsfeld warnt dann. Die Regelprüfung meldet Druck, der auf einem Pad liegt.

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Bauteile platzieren und verschieben](#t-layout-move) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab)

<a id="t-layers"></a>
### Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern

*Beim Anlegen die Lagenzahl wählen – und mitten im Projekt per Klick ändern, mit Vorschau, Preis und Rückgängig.*

Eine Platine besteht aus Kupferlagen mit Isolierstoff dazwischen. **2 Lagen** (oben und unten) sind der günstige Standard. **4 Lagen** haben zwei innere Lagen, meist eine durchgehende **GND-Fläche** und eine **Versorgungsfläche** – das macht Funk, USB und dichte Platinen ruhiger und leichter zu verlegen. **1 Lage** passt für ganz einfache Platinen, **6 Lagen** für sehr dichte mit BGA.

#### Beim neuen Entwurf

1. Oben **Neu** klicken.
2. Name und Größe eintragen.
3. Eine der vier Karten wählen – jede zeigt den Querschnitt, wofür sie gedacht ist und was 5 Platinen bei JLC ungefähr kosten.
4. **Entwurf mit … Lagen anlegen**.

![Neuer Entwurf mit Lagenwahl](img/layers-new.jpg)
*Neuer Entwurf mit Lagenwahl*

**1** Name und Größe · **2** Die vier Möglichkeiten mit Querschnitt, Zweck und Preis · **3** Anlegen

#### Im laufenden Projekt ändern

1. Schritt **Layout**: links oben in der Lagenleiste auf die gewünschte Zahl klicken (**1 · 2 · 4 · 6**).
2. Das Fenster zeigt den neuen Querschnitt (grün = kommt dazu, rot durchgestrichen = fällt weg), den Preis vorher → nachher und eine **Empfehlung** für deine Platine.
3. Bei neuen Innenlagen wählen, welche Fläche drauf kommt (Vorschlag: oben GND, darunter die Versorgung) – oder „frei für Leiterbahnen".
4. Fallen Lagen weg, steht da, was dort liegt. Leiterbahnen werden auf die nächste Lage **verschoben, wo Platz ist** – der Rest wird gleich **neu verlegt**. Alternativ alles neu verlegen oder nur löschen.
5. **Auf … Lagen umstellen**. Gefällt es nicht: **Strg+Z**.

![Von 2 auf 4 Lagen](img/layers-change.jpg)
*Von 2 auf 4 Lagen*

**1** Lagenzahl in der Lagenleiste – Klick öffnet die Vorschau · **2** Neue Lagenzahl · **3** Querschnitt: grün umrandet = neu · **4** Preis für 5 Platinen vorher → nachher · **5** Fläche je neuer Innenlage

![Nach der Umstellung](img/layers-bar.jpg)
*Nach der Umstellung*

**1** Die Innenlagen mit ihrer Aufgabe – Klick macht sie zur Arbeitslage · **2** GND-Fläche auf Innenlage 1 (grün), schon gefüllt

- **Bedrahtete Pads und Vias** reichen automatisch durch alle Lagen.
- **Innenlagen** werden immer lückenlos durchnummeriert (Innen 1, Innen 2 …). Fällt eine mittlere weg, rücken die anderen nach.
- Flächen auf wegfallenden Innenlagen verschwinden mit der Lage – die Platine hat dann ja keine solche Fläche mehr.
- Hat eine Innenlage noch keine Fläche, erscheint in der Lagenleiste ein Knopf **„+ GND / … -Fläche innen"** – z. B. nachdem der Schaltplan auf die Platine übernommen wurde.
- Bei **1 Lage** gibt es keine Vias und keine Bauteile unten; BoardLab sagt vorher, was dem im Weg steht.

> 💡 **Tipp:** Unsicher? Mit 2 Lagen anfangen. Wird es beim Verlegen zu eng, auf 4 umstellen – die bisherigen Leiterbahnen bleiben, und „Alle verlegen" hat dann viel mehr Platz.

Siehe auch: [Lagen – Kupfer, Druck und Umriss per Klick wählen](#t-layout-layers) · [Leiterbahnen verlegen](#t-layout-route) · [Kupferflächen und Vias](#t-layout-pour) · [Preisschätzung und günstigere Teile](#t-bom-price)

<a id="t-layout-layers"></a>
### Lagen – Kupfer, Druck und Umriss per Klick wählen

*Die Lagenleiste oben links ist immer da: Klick auf eine Lage, und du arbeitest dort weiter.*

- **1 · 2 · 4 · 6** ganz oben: Anzahl der Kupferlagen – Klick zeigt vorher, was sich ändert (siehe „Kupferlagen").
- **Kupfer oben / unten (und Innenlagen):** Klick macht die Lage aktiv – neue Leiterbahnen, Flächen und Vias landen dort.
- **Druck oben / unten:** Klick startet das Textwerkzeug. Auf die Platine klicken, Text tippen, Enter – fertig. Weitere Stellen klicken, Esc beendet.
- **Umriss:** Klick öffnet die Skizze auf dem Umriss.
- **Häkchen** blendet eine Lage aus oder ein, ohne sie zu wählen.

> 💡 **Tipp:** Taste **T** startet die Beschriftung auf der zuletzt gewählten Druck-Lage. Texte und Linien auf dem Druck lassen sich auch skizzieren – siehe „Skizzieren".

Siehe auch: [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Leiterbahnen verlegen](#t-layout-route) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish)

<a id="t-sketch"></a>
### Skizzieren wie in Inventor und Fusion

*Linien, Rechtecke, Kreise und Bögen zeichnen, mit Abhängigkeiten festlegen, bemaßen – und als Umriss oder Bestückungsdruck übernehmen.*

1. Werkzeug **Skizze** (oder in der Lagenleiste auf **Umriss** klicken). Oben rechts wählen: Skizze auf Umriss, Druck oben oder Druck unten.
2. Zeichnen: **Linie (L)** zeichnet einen Linienzug, Klick auf den Startpunkt schließt ihn. **Rechteck (R)** über zwei Ecken oder von der Mitte, **Kreis (C)** fragt gleich den Durchmesser, **Bogen (A)** über drei Punkte, **Abrunden** mit Radius auf eine Ecke klicken.
3. Fast waagerechte und senkrechte Linien bekommen die Abhängigkeit von selbst; Punkte und Kurven rasten ein.
4. **Bemaßen (D)** und Abhängigkeiten setzen, bis oben „vollständig bestimmt" steht.
5. **Skizze als Umriss übernehmen** – die größte geschlossene Kontur wird die Platine, Konturen darin werden Ausschnitte. Auf dem Druck wird die Skizze zu Linien.

- **Blau** = noch beweglich, **weiß** = vollständig bestimmt, **lila** = projiziert (fest), **orange gestrichelt** = Konstruktionslinie (Taste X).
- Blaue Punkte und Linien lassen sich ziehen – alle Abhängigkeiten bleiben erhalten.
- Rechtsklick oder Esc bricht ab, Entf löscht die Auswahl, Strg+Z nimmt zurück.

> 💡 **Tipp:** Wie im CAD: erst grob zeichnen, dann bemaßen. Die Form folgt den Maßen.

Siehe auch: [Skizze: Abhängigkeiten](#t-sketch-constraints) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project) · [Ecken abrunden – mit Radius wie im CAD](#t-layout-fillet)

<a id="t-sketch-constraints"></a>
### Skizze: Abhängigkeiten

*Geometrische Bedingungen wie waagerecht, tangential oder gleich – genau wie in Inventor und Fusion.*

1. Abhängigkeit rechts wählen (oder Taste).
2. Die passenden Elemente nacheinander anklicken – die Skizze rechnet sofort nach.
3. Gesetzte Abhängigkeiten stehen als kleine Symbole an der Geometrie. Symbol anklicken und Entf löscht sie.

- **Waagerecht (H) / Senkrecht (V):** eine Linie oder zwei Punkte.
- **Koinzident:** zwei Punkte zusammenlegen.
- **Parallel / Rechtwinklig / Kollinear:** zwei Linien.
- **Tangential (T):** Linie und Bogen oder zwei Kreise/Bögen.
- **Gleich (=):** zwei Linien gleich lang oder zwei Kreise/Bögen gleicher Radius.
- **Konzentrisch:** gleicher Mittelpunkt.
- **Mittelpunkt:** Punkt auf die Mitte einer Linie.
- **Symmetrie:** zwei Punkte spiegelbildlich zu einer Linie.
- **Fixieren:** Punkt festhalten.

> ⚠️ **Achtung:** Würde eine Abhängigkeit der Skizze widersprechen oder sie überbestimmen, lehnt BoardLab sie ab und sagt warum – statt die Geometrie zu verbiegen.

Siehe auch: [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims)

<a id="t-sketch-dims"></a>
### Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø

*Ein Werkzeug für alle Maße. Das Maß treibt die Geometrie.*

1. **Bemaßung (D)** wählen.
2. Element anklicken: Linie → Länge, Kreis → Ø, Bogen → R. Zwei Punkte → Abstand; je nachdem, wohin du das Maß ziehst, waagerecht, senkrecht oder schräg. Zwei Linien → Winkel oder Abstand (parallel). Punkt und Linie → Abstand.
3. Wert eintippen, Enter. Rechnen geht auch: „20/2+3", „12,5", „Ø6", „R3", „45°".

- **Doppelklick** auf ein Maß ändert es.
- **Rechtsklick auf ein Radiusmaß** schaltet zwischen **R** und **Ø** um.
- Wäre ein Maß zu viel, bietet BoardLab ein **getriebenes Maß** an (in Klammern) – es zeigt nur an.
- Andere Radien bleiben beim Ändern eines Maßes erhalten.

Siehe auch: [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Abhängigkeiten](#t-sketch-constraints)

<a id="t-sketch-modify"></a>
### Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster

*Die täglichen CAD-Werkzeuge – alle mit Abhängigkeiten, damit das Ergebnis bemaßbar bleibt.*

- **Stutzen (K):** Mit der Maus über ein Element fahren – rot ist das Stück bis zu den nächsten Schnittpunkten. Klick entfernt es. Ohne Schnittpunkt verschwindet das ganze Element, ein Kreis wird zum Bogen. Die neuen Enden bleiben auf der schneidenden Kante.
- **Dehnen (E):** Linie nahe dem Ende anklicken, das wachsen soll – sie verlängert sich bis zur nächsten Kante.
- **Versatz (O):** Abstand rechts eintragen, dann eine Kontur anklicken; der ganze zusammenhängende Zug wird parallel kopiert. Positiv = nach außen, negativ = nach innen. Ecken werden verlängert, Rundungen bleiben konzentrisch. **Ein** Versatzmaß treibt die ganze Kontur – Doppelklick ändert alle Seiten zugleich.
- **Spiegeln (M):** Elemente anklicken, Enter, dann die Spiegelachse (eine Linie, gern eine Konstruktionslinie). Das Spiegelbild bleibt symmetrisch: Änderungen am Original wandern mit.
- **Rechteckmuster:** Elemente anklicken, Anzahl und Abstand in x/y eintragen, „Muster anlegen". Je Richtung trägt ein Maß den Abstand; alle Kopien haben die Größe des Originals.
- **Kreismuster:** Elemente anklicken, Anzahl und Winkel (360° = rundum) eintragen, Enter, dann den Mittelpunkt (Punkt oder Kreis) anklicken. Teilkreis und Teilung sind bemaßbar.

> 💡 **Tipp:** Typisch: Befestigungsloch Ø 3,2 einmal zeichnen und bemaßen, dann Rechteckmuster 2 × 2 – ändert sich die Platinengröße, nur die beiden Abstandsmaße anpassen. Für einen Fräsrand den Umriss projizieren und mit −0,5 mm versetzen.

> ⚠️ **Achtung:** Vorher gewählte Elemente (Auswählen, Umschalt) übernimmt jedes dieser Werkzeuge direkt.

Siehe auch: [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project)

<a id="t-sketch-params"></a>
### Skizze: Parameter und Formeln

*Benannte Größen wie in Fusion – jedes Maß darf eine Formel sein, eine Änderung zieht alles nach.*

1. Rechts unter **Parameter** in die leere Zeile Name und Wert eintragen, z. B. `breite` und `72`, dann Enter oder **+**.
2. Ein Maß doppelklicken und statt einer Zahl eine Formel tippen: `breite - 6`, `breite/2`, `Ø loch`, `max(rand; 2)`. Das Maß zeigt dann **fx:** vor dem Wert.
3. Wert eines Parameters in der Tabelle ändern – alle Maße, die ihn verwenden, rechnen nach und die Skizze folgt.

- **Formeln:** + − * / ^ und Klammern, Komma oder Punkt als Dezimalzeichen, Funktionen sqrt, abs, min, max, round, floor, ceil, sin, cos, tan (Grad), Konstante pi. Mehrere Werte in Funktionen mit **;** trennen.
- **Parameter auf Parameter:** `hoehe = breite*0,64` ist erlaubt; Zirkelbezüge meldet BoardLab.
- **Maße als Größe:** Jedes Maß hat einen Namen **d** + Nummer (steht beim Bearbeiten über dem Feld und unter „Maße dieser Skizze"). `d12/2` setzt ein Loch mittig zu einem anderen Maß.
- **Umbenennen** in der Tabelle ändert alle Formeln mit. **Löschen** geht erst, wenn nichts mehr den Parameter verwendet.
- **Zahl statt Formel** in ein Maß tippen löst die Bindung wieder.
- Ergibt ein neuer Wert eine unmögliche Skizze, bleibt alles beim Alten und BoardLab sagt, welches Maß nicht passt.

> 💡 **Tipp:** Typisch: `breite`, `hoehe`, `rand`, `loch` anlegen; Umriss, Lochabstände und Lochdurchmesser daran binden. Danach ändert eine Zeile die ganze Platine – „Skizze als Umriss übernehmen" macht daraus den neuen Umriss.

Siehe auch: [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Bohrungen, Kupferflächen, Sperrbereiche](#t-sketch-features)

<a id="t-sketch-features"></a>
### Skizze: Bohrungen, Kupferflächen, Sperrbereiche

*Kreise werden Bohrungen, geschlossene Konturen Kupferflächen oder Sperrbereiche – fest verknüpft, Maße bewegen sie mit.*

1. Mit **Auswählen** einen Kreis anklicken (Umschalt = mehrere).
2. Rechts unter **Auf die Platine** wählen: ohne Haken eine Bohrung ohne Kupfer (NPTH), mit **Durchkontaktiert** eine Bohrung mit Kupferring und Netz, z. B. GND. **Als Bohrung** legt sie an (H1, H2 …).
3. Für Flächen eine Kante einer geschlossenen Kontur anklicken – die ganze Kontur gehört dazu. Netz und Lage wählen, dann **Als Kupferfläche**. **Als Sperrbereich** hält stattdessen Kupfer heraus: auf einer Lage oder auf allen.

Die Verknüpfung bleibt bestehen: Ein geändertes Maß oder ein Parameter verschiebt Bohrungen und Flächen sofort mit, Flächen werden neu gefüllt. In der Liste rechts zeigt ein Klick, was wohin gehört, **×** löst die Verknüpfung (das Teil auf der Platine verschwindet, die Skizze bleibt).

> ⚠️ **Achtung:** Leiterbahnen, Vias und Pads in einem Sperrbereich meldet die Regelprüfung als Fehler. Verknüpfte Elemente zählen nicht mehr zum Umriss oder zum Druck.

Siehe auch: [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims)

<a id="t-sketch-project"></a>
### Skizze: Umriss und Bohrungen projizieren

*Bestehende Geometrie fest in die Skizze holen – mit Mittelpunkten der Radien.*

- **Umriss und Bohrungen projizieren** holt Umriss, Ausschnitte und Bohrungen als lila Geometrie in die Skizze. Runde Ecken werden zu echten Bögen mit sichtbarem Mittelpunkt, Bohrungen zu Kreisen.
- An Projiziertes lässt sich bemaßen und einrasten – z. B. „Text 3 mm vom Rand" oder „Ausschnitt mittig zur Bohrung".
- **Umriss in Skizze übernehmen** holt den Umriss dagegen **bearbeitbar** – mit Abhängigkeiten (waagerecht, senkrecht, tangential) und einfach umzubemaßen.

Siehe auch: [Skizzieren wie in Inventor und Fusion](#t-sketch) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [Ecken abrunden – mit Radius wie im CAD](#t-layout-fillet)

<a id="t-layout-drc"></a>
### Regelprüfung im Layout

*Prüft laufend Abstände, Breiten, Bohrungen, Kanten und offene Verbindungen gegen die Grenzen von JLCPCB.*

Die Regelprüfung läuft bei jeder Änderung mit. Oben steht die Summe, darunter jede Art von Befund zum Aufklappen. **Ein Klick auf einen Eintrag springt zur Stelle.**

- **Rot (Fehler)**: so nicht fertigbar oder elektrisch falsch – Kurzschluss, zu kleiner Abstand, offene Verbindung.
- **Gelb (Hinweis)**: fertigbar, aber ansehen – etwa knapper Restring, Druck über einem Pad oder eine Leiterbahn, die nicht waagerecht, senkrecht oder 45° läuft.

#### Netzspannung

Führt die Platine 230 V (Netze wie L, N, AC_L oder über Sicherung und Varistor erkannt), prüft BoardLab die **Kriechstrecken** nach IEC 60664-1 (250 V, Verschmutzungsgrad 2, FR4):

- Unter **2,5 mm** zur Kleinspannung (GND, +5V, 3V3, Signale): **Fehler** – nicht einmal Basisisolierung.
- Unter **5 mm**: **Hinweis** – reicht nur, wenn die Kleinspannungsseite nicht berührbar ist (kein USB, kein Stecker, kein Taster nach außen).
- Liegt ein **Frässchlitz** (mindestens 1 mm breit) dazwischen, zählt die Luftstrecke: 1,5 mm Basis-, 3 mm verstärkte Isolierung.
- Zwischen L und N wird ab 2,5 mm nicht mehr gemeldet; darunter ein Hinweis.
- Netze, die nicht eindeutig Kleinspannung sind (z. B. hinter dem Gleichrichter), bekommen nur einen Hinweis. Eindeutige Netznamen machen die Prüfung genauer.

> ⚠️ **Achtung:** Die Prüfung ist eine Hilfe mit Normstelle, keine Sicherheitsfreigabe. Für Geräte am Netz gelten zusätzlich die Produktnormen (z. B. EN 62368-1) – im Zweifel prüfen lassen.

> 💡 **Tipp:** Geprüft wird gegen das Fertigungsprofil unter „Regeln und Netzklassen". Dort stehen die Grenzen des Herstellers und woher sie stammen.

Siehe auch: [Regeln und Netzklassen](#t-layout-rules) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-layout-rules"></a>
### Regeln und Netzklassen

*Mindestabstand, Bahnbreite und Via-Größe festlegen – allgemein und für einzelne Netze.*

1. Im Layout rechts **Regeln und Netzklassen** aufklappen.
2. Oben die **Fertigung** wählen (Lagenzahl, Kupferdicke). Darunter stehen die Grenzen des Herstellers.
3. **Kupferabstand**, **Leiterbahnbreite ab**, **Via** und **Abstand zur Kante** gelten für alle Netze.
4. **Beliebige Winkel zulassen** ist normalerweise aus: Leiterbahnen nur in 0°, 45° und 90°.
5. **Netzklasse anlegen**: Namen vergeben, Netze eintragen (z. B. `+5V, GND, V*`), dann Abstand, Breite und Strom für diese Netze.

> 💡 **Tipp:** Das Sternchen steht für beliebige Zeichen: `V*` trifft VBUS und VIN. Trifft ein Netz mehrere Klassen, gilt die obere.

> 💡 **Tipp:** „Mit Reserve" setzt bequeme Werte (0,15 mm), „Fertigungsgrenze" das, was der Hersteller gerade noch kann. Klassen, Farben, Netzströme und Längengruppen bleiben dabei stehen.

> 💡 **Tipp:** Das Kästchen vor dem Klassennamen gibt der Klasse eine **Farbe** im Layout – praktisch, um Versorgung und Signale auseinanderzuhalten.

Siehe auch: [Regelprüfung im Layout](#t-layout-drc) · [Strom je Leiterbahn](#t-layout-current) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-layout-current"></a>
### Strom je Leiterbahn

*Zeigt, welche Leiterbahnen für den angegebenen Strom zu schmal sind, und verbreitert sie.*

![Strom je Leiterbahn im Layout](img/current.jpg)
*Strom je Leiterbahn im Layout*

**1** Netz wählen, Strom in Ampere eintragen, „A setzen" · **2** Ergebnis: nötige Breite und was die schmalste Stelle trägt · **3** Zu schmale Stücke sind rot mit hellem Rand · **4** „verbreitern" setzt die nötige Breite

**Klick auf ein Netz in der Liste** wählt seine zu schmalen Stücke (sonst die knappen, sonst alle) – sie leuchten im Layout dreimal hell auf, und die Ansicht schwenkt hin, falls sie außerhalb liegen. Das gilt für jede Auswahl: Bauteile, Bahnen, Vias, Beschriftung, Befunde der Regelprüfung und Netze aus der Netzübersicht blinken kurz, damit du sofort siehst, wo sie sind.

1. Im Layout rechts **Strom je Leiterbahn** aufklappen.
2. Netz wählen, den **Dauerstrom** in Ampere eintragen und **A setzen** drücken.
3. Zu schmale Stücke werden **rot mit hellem Rand** gezeichnet, knappe (unter 25 % Reserve) **gelb**.
4. **verbreitern** setzt die zu schmalen Stücke auf die nötige Breite. Die Meldung darunter sagt, ob dabei Abstände verletzt wurden.

Gerechnet wird nach IPC-2221 für die eingestellte Erwärmung (üblich +10 °C). Angenommen ist der volle Netzstrom in jedem Stück – wo sich der Strom verzweigt, ist das streng. Die genaue Verteilung zeigt der Schritt **Strom**.

**Vias:** Ist das Netz in **Strom & Wärme** gerechnet (und die Platine seither unverändert), zählt der tatsächliche Strom je Via. Sonst steht dort „ohne Stromverteilung: Abschätzung, Worst Case" – ein einzelnes Via müsste den ganzen Netzstrom tragen. Als **zu schwach** gilt es dann nur, wenn auch alle Vias des Netzes im Umkreis von 2,5 mm zusammen nicht reichen.

> 💡 **Tipp:** Der Strom lässt sich auch in einer Netzklasse angeben – dann gilt er für alle Netze der Klasse.

Siehe auch: [Regeln und Netzklassen](#t-layout-rules) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-calc"></a>
### Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände

*Bahnbreite für einen Strom, was ein Via trägt, Breite für 50 Ω oder ein Differenzpaar, Abstand nach Spannung, Normwerte und Spannungsteiler – das Ergebnis mit einem Klick als Regel.*

Der Knopf **Rechner** oben neben **Bibliothek** öffnet eine Schublade am rechten Rand. Sie bleibt offen, während im Layout oder Schaltplan weitergearbeitet wird; **Esc** oder **✕** schließt sie. Die Eingaben bleiben bis zum nächsten Mal erhalten. Im Layout öffnen auch **Rechner …** unter **Strom je Leiterbahn** und **Breite für Ω …** bei einem Differenzpaar den passenden Reiter.

![Der Rechner, Reiter Leiterbahn, mit dem Netz +12V](img/calc.jpg)
*Der Rechner, Reiter Leiterbahn, mit dem Netz +12V*

**1** Die sechs Rechner · **2** Eingaben: Netz, Strom, Erwärmung, Kupfer, Länge, Umgebung · **3** Ergebnis: nötige Breite und der aufgerundete Wert für die Regel · **4** Als Regel übernehmen: Ziel wählen, Vorschau ansehen, ein Klick

#### Leiterbahn

1. **Dauerstrom** und erlaubte **Erwärmung** eintragen (üblich +10 °C).
2. Kupferdicke und Außen-/Innenlage kommen aus dem Projekt, lassen sich aber ändern.
3. Oben steht die nötige Breite und der Regelwert, auf 0,05 mm aufgerundet. Mit einer **Länge** kommen Widerstand, Spannungsabfall und Verlustleistung dazu.

#### Via

1. **Bohrung** und Hülsendicke eintragen (JLC: mindestens 18 µm).
2. Der Rechner zeigt, was ein Via dauerhaft trägt, und mit einem Strom, wie viele Vias nebeneinander nötig sind.

#### Impedanz

1. Den **Lagenaufbau** wählen – bei 4 und 6 Lagen die JLC-Aufbauten, bei 2 Lagen FR4 1,6 mm. Die Liste der Schichten zeigt Dicke und Dielektrizitätszahl.
2. **Lage** der Leiterbahn wählen. Außen rechnet der Rechner als Mikrostreifen über der nächsten Fläche, innen als Streifenleiter zwischen zwei Flächen. Fehlt die Fläche darunter, steht ein Hinweis da.
3. **Ziel** in Ohm eintragen (50 einzeln, 90 für USB, 100 für Ethernet oder LVDS) oder umgekehrt eine Breite und den Wert ablesen.
4. Für ein **Differenzpaar** zusätzlich den Spalt eintragen oder ein Paar aus dem Projekt wählen.

Ein anderer Aufbau zeigt erst eine Vorschau; **Lagenaufbau übernehmen** setzt ihn ins Projekt. Das Innenkupfer bekommt dabei den Wert aus der Tabelle, Außenkupfer mit 2 oz bleibt. Bei der Bestellung erinnert ein Punkt daran, genau diesen Aufbau mit Impedanzkontrolle zu wählen.

#### Abstand nach Spannung

1. **Spannung** zwischen den Leitern eintragen, bei Wechselspannung den Haken setzen (gerechnet wird mit der Spitze).
2. Die Tabelle zeigt den Mindestabstand außen ohne Lack, außen mit Lack, innen und außen über 3050 m Höhe. Ein Klick wählt die Zeile, deren Wert übernommen wird.
3. Bei Netzspannung steht darunter zusätzlich die Kriech- und Luftstrecke.
4. Der Wert ist ein Mindestabstand: Gilt im Projekt schon ein größerer Abstand, bleibt er beim Übernehmen stehen – kleiner wird ein Abstand dadurch nie.

#### E-Reihen und Spannungsteiler

1. **E-Reihen**: einen Wert wie `4k7` oder `5,1 k` eintragen – der Rechner nennt den nächsten Normwert darunter und darüber. Ein Klick auf einen Wert der Dekade kopiert ihn.
2. **Teiler**: Eingangs- und Ausgangsspannung eintragen, oder bei einem Regler die Referenzspannung. Die Liste zeigt passende Paare R1 (oben) und R2 (unten) mit Abweichung und Querstrom.

#### Als Regel übernehmen

Unter Leiterbahn, Via, Impedanz und Abstand steht **Als Regel übernehmen**: Ziel wählen – ein Netz, eine vorhandene Netzklasse, eine **neue Netzklasse** oder die Grundregel. Die Liste darunter zeigt vorher, was sich ändert; **Regelprüfung vorher/nachher** zählt die Befunde mit den alten und den neuen Regeln. Erst **als Regel übernehmen** ändert das Projekt.

> 💡 **Tipp:** **als Regel übernehmen** setzt den Wert in Netz, Netzklasse oder Differenzpaar – **Rückgängig** im Rechner oder Strg+Z im Layout macht es wieder weg. **Rückgängig** im Rechner steht nur da, solange danach nichts anderes geändert wurde. Bei einem Differenzpaar legt der Rechner die Klasse „Paar <Name>" an, damit der Spalt im Paar kleiner sein darf als der Grundabstand; **Entfernen** beim Paar im Layout nimmt sie wieder mit.

> ⚠️ **Achtung:** Die Formeln sind Näherungen: Impedanz etwa ±5 %, die Lötstoppmaske senkt außen den Wert noch um einige Ohm. Für eine bestellte Impedanzkontrolle zählt der Rechner des Herstellers.

Quellen: IPC-2221A (Strom und Abstand), IPC-2141A (Differenzpaare), Hammerstad und Jensen 1980 (Mikrostreifen), Wheeler 1978 und Wadell 1991 (Streifenleiter), IEC 60063 (E-Reihen), JLC-Lagenaufbau abgelesen am 05.12.2026.

Siehe auch: [Strom je Leiterbahn](#t-layout-current) · [Regeln und Netzklassen](#t-layout-rules) · [Längenabgleich und Differenzpaare](#t-layout-length)

<a id="t-layout-length"></a>
### Längenabgleich und Differenzpaare

*Netze auf gleiche Länge bringen (Datenbus, Takt) und Paare wie USB D+/D− gemeinsam verlegen und angleichen.*

![Längen und Paare im Layout](img/length.jpg)
*Längen und Paare im Layout*

**1** Längengruppe: jedes Netz mit Länge und Abstand zum Ziel · **2** „Angleichen" verlängert zu kurze Netze mit Mäandern · **3** Differenzpaar mit Abstand, Breite und erlaubtem Längenunterschied · **4** Neue Gruppe anlegen: Netznamen oder Muster mit *

#### Längengruppe anlegen

1. Im Layout rechts **Längen und Paare** aufklappen.
2. Unten einen **Namen** für die Gruppe eintragen und die **Netze** – einzeln mit Komma (`D0, D1, D2`) oder als Muster (`D*`). Sind Leiterbahnen ausgewählt, trägt **Auswahl** deren Netze ein.
3. **Toleranz** angeben (wie weit die Längen abweichen dürfen) und optional ein festes **Ziel** in mm. Ohne Ziel gilt das längste Netz der Gruppe.
4. **Gruppe anlegen**. Jedes Netz erscheint mit seiner Länge; ein Klick darauf zeigt es im Layout.

#### Angleichen

**Angleichen** ersetzt gerade Stücke der zu kurzen Netze durch **Mäander** (Zickzack), bis die Länge stimmt – die längsten Stücke zuerst. Jeder Mäander wird gegen fremdes Kupfer und die Platinenkante geprüft; passt er nicht, wird der Ausschlag kleiner oder die andere Seite genutzt. **Mäander bis** begrenzt den Ausschlag.

> ⚠️ **Achtung:** Zu lange Netze kann BoardLab nicht kürzen – die müssen kürzer verlegt werden. Die Meldung darunter nennt sie.

#### Differenzpaare

1. Heißen Netze wie `USB_DP`/`USB_DM`, `D+`/`D−`, `CANH`/`CANL` oder `…_P`/`…_N`, bietet BoardLab sie als **Paar** an – **übernehmen** drücken.
2. **Abstand** ist der freie Spalt zwischen den beiden Bahnen, **Breite** die Bahnbreite im Paar (0 = wie eingestellt). Beides kommt aus dem Datenblatt bzw. dem Impedanzrechner des Herstellers.
3. Mit dem Werkzeug **Leiterbahn** auf ein Pad des Paars klicken: Der Partner startet am Nachbarpad mit, beide laufen im festen Abstand. Kurz vor dem Ziel mit Doppelklick beenden und die letzten Stücke einzeln verlegen.
4. **Unterschied bis** ist der erlaubte Längenunterschied; **Angleichen** verlängert das kürzere Netz.

> 💡 **Tipp:** Die Länge zählt alle Leiterbahnstücke des Netzes und je Via die Platinendicke. Bei Netzen mit mehr als zwei Anschlüssen ist es die Summe aller Äste.

Abweichungen erscheinen auch in der **Regelprüfung** unter „Länge und Paare".

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Regelprüfung im Layout](#t-layout-drc) · [Regeln und Netzklassen](#t-layout-rules) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-layout-nets"></a>
### Netzübersicht: alle Netze mit Länge, Vias und Stand

*Tabelle aller Netze zum Suchen, Sortieren und Hervorheben – dazu eigene Farben für Netze und Netzklassen.*

1. Im Layout oben auf **Netze** klicken oder **N** drücken. Rechts erscheint die Netzübersicht; ✕ oder N schließt sie wieder.
2. Oben steht, wie viele Netze es gibt, wie viele noch **offen** sind und wie viele nur **einen Anschluss** haben.
3. Im **Suchfeld** einen Teil des Namens tippen (`VCC`) oder ein Muster mit * (`D*`). Daneben nach **Klasse** und **Stand** filtern (Alle, Offen, Fertig, Einzeln).
4. Ein Klick auf eine **Spaltenüberschrift** sortiert, ein zweiter Klick dreht die Richtung.
5. **Klick auf eine Zeile** hebt das Netz hervor: Alles andere wird dunkel, die Ansicht springt zum Netz, seine offenen Verbindungen leuchten gelb. **Esc** hebt die Markierung auf.
6. **Doppelklick** auf eine Zeile oder **Bahnen wählen** wählt alle Bahnen und Vias des Netzes. Danach greifen Entf, + / − und die Breite rechts. **Verlegen** führt ein offenes Netz zu Ende.
7. Das **Farbkästchen** vorn öffnet die Palette. Fährt die Maus über eine Farbe, zeigt das Layout das Netz probeweise darin; ein Klick übernimmt sie, Strg+Z nimmt sie zurück.
8. **In 3D zeigen** wechselt zur 3D-Ansicht. Dort bleibt das Netz hervorgehoben, bis du oben auf **Netz … ✕** klickst.

![Netzübersicht mit hervorgehobenem Netz +12V](img/layout-nets.jpg)
*Netzübersicht mit hervorgehobenem Netz +12V*

**1** Knopf „Netze“ (Taste N) · **2** Suchen, nach Klasse und Stand filtern, Längen je Lage · **3** Klick auf einen Spaltenkopf sortiert · **4** Das gewählte Netz · **5** Angaben zum Netz: Bahnen wählen, in 3D zeigen, Farbe · **6** Das Netz leuchtet, der Rest der Platine ist abgedunkelt

#### Was die Spalten bedeuten

- **Pads**: so viele Pads hängen am Netz.
- **Länge**: alle Leiterbahnstücke des Netzes zusammen. Bei mehr als zwei Pads ist das die **Summe aller Äste**, nicht ein einzelner Weg. Der Tooltip nennt die Länge mit Vias – je Via zählt die Platinendicke. Mit **je Lage** kommt je Kupferlage eine Spalte dazu.
- **Vias**: Anzahl der Durchkontaktierungen des Netzes.
- **Stand**: **fertig** = alle Pads verbunden; **fertig · Fläche** = verbunden nur über eine Kupferfläche; **2 offen** = so viele Verbindungen fehlen noch; **nur ein Anschluss** = nur ein Pad am Netz; **frei** = Pin absichtlich nicht angeschlossen (KiCad-Netze „unconnected-…"); **ohne Anschluss** = kein Pad.

#### Netzfarben

Ein Netz oder eine ganze Netzklasse kann eine Farbe bekommen. Bahnen, Flächen, SMD-Pads und Luftlinien werden dann in dieser Farbe statt in der Lagenfarbe gezeichnet; die Helligkeit zeigt weiter, welche Lage aktiv ist. Durchsteckpads (gold) und Vias (grau) bleiben, wie sie sind.

- Farbe eines Netzes: Kästchen in seiner Zeile oder in der Detailzeile unter der Tabelle.
- Farbe einer Klasse: unter **Regeln und Netzklassen** das Kästchen vor dem Klassennamen. Eine eigene Netzfarbe geht der Klassenfarbe vor.
- **Klassen einfärben** gibt jeder Klasse ohne Farbe eine eigene aus der Palette.
- In der Lagenleiste schaltet **Netzfarben** die Farben aus und wieder an.

> 💡 **Tipp:** Farben sind reine Anzeige. Sie werden im Projekt gespeichert, ändern aber weder Gerber noch Bestückungsdaten, und eine Farbänderung verwirft keine Simulationsergebnisse. Der Assistent kann die Übersicht ebenso lesen und Farben setzen.

In der 3D-Ansicht sind nur die Außenlagen zu sehen; Bahnen auf Innenlagen zeigt die Hervorhebung dort nicht.

Siehe auch: [Offene Verbindungen fertig verlegen lassen](#t-layout-open) · [Regeln und Netzklassen](#t-layout-rules) · [Längenabgleich und Differenzpaare](#t-layout-length) · [3D-Ansicht](#t-view)

<a id="t-layout-finish"></a>
### Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo

*Übergänge verstärken, Flächen vernähen, Prüfpunkte und Passermarken setzen, Text und Logo auf den Bestückungsdruck setzen.*

- **Teardrops** legen einen Keil an den Übergang von der Leiterbahn auf Pad oder Via. Das macht die Stelle robuster. Wo der Keil den Regelabstand verletzen würde, entfällt er.
- **Via-Stitching** setzt Vias im Raster, wo ein Netz (meist GND) auf zwei Lagen Fläche hat.
- **Prüfpunkte und Passermarken**: Messpunkte an ein Netz setzen und Marken für den Bestücker – mit Vorschau, siehe eigenes Thema.
- **Beschriftung und Logo**: Text eintippen und in die Platine klicken – oder eine SVG/DXF-Datei als Logo wählen. Danach lässt sich alles direkt anklicken und ändern, siehe „Beschriftung bearbeiten".

> ⚠️ **Achtung:** Schrift unter 0,8 mm Höhe wird im Druck unleserlich; BoardLab warnt dann.

Siehe auch: [Kupferflächen und Vias](#t-layout-pour) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [Prüfpunkte und Passermarken](#t-layout-testpoints)

<a id="t-layout-testpoints"></a>
### Prüfpunkte und Passermarken

*Messpunkte an ein Netz setzen und Passermarken für den Bestückungsautomaten – erst Vorschau, dann ein Klick.*

Ein **Prüfpunkt** ist ein rundes Kupfer-Pad an einem Netz, an das später eine Messspitze oder ein Prüfadapter greift. Er steht nur auf der Platine – nicht in Stückliste und Bestückungsliste.

![Vorschlag für einen Prüfpunkt an +3V3](img/layout-testpoints.jpg)
*Vorschlag für einen Prüfpunkt an +3V3*

**1** Netz, Größe und Seite · **2** „Prüfpunkt an Netz“ sucht freie Plätze · **3** Der Vorschlag mit Ort und Nummer – Setzen, Anderer Platz oder Verwerfen · **4** Ringe zeigen freie Plätze, der gefüllte ist gewählt · **5** Passermarken für den Bestückungsautomaten vorschlagen

1. Im Layout unter **Feinschliff → Prüfpunkte und Passermarken** das **Netz** wählen (oder vorher eine Leiterbahn des Netzes anklicken), dazu Größe und Seite.
2. **Prüfpunkt an Netz** drücken. Freie Plätze erscheinen als Ringe; der beste ist gefüllt.
3. Klick auf einen anderen Ring wählt ihn, Klick an eine andere Stelle sucht dort. **Anderer Platz** geht die Vorschläge durch.
4. **Setzen** (oder Enter) übernimmt. Die Kupferflächen werden neu gefüllt. Esc verwirft den Vorschlag.

- Gesucht wird **auf einer Leiterbahn** des Netzes, **in seiner Kupferfläche** oder am Ende einer **kurzen Stichleitung** (1 bis 3 mm, nur 0°, 45° oder 90°).
- Jeder Platz hält den Regelabstand zu fremdem Kupfer, den Abstand zur Kante und bleibt außerhalb anderer Bauteile, Sperrbereiche und des Bestückungsdrucks.
- **Seite automatisch**: gemessen wird von der Seite ohne Bauteile (meist unten). Ist dort kein Platz, schlägt BoardLab die andere Seite vor und sagt es.
- Größen: **1,0 mm** für die Messspitze, **1,5 mm**, **2,0 mm** für Prüfadapter mit Federstiften.

#### Passermarken

**Passermarken** sind blanke Kupferpunkte (1 mm, Lötstopp-Öffnung 2 mm), an denen der Bestückungsautomat die Platine ausrichtet. **Passermarken vorschlagen** setzt je bestückter Seite drei Stück als unsymmetrisches L nah an die Ecken – violett in der Vorschau, **Übernehmen** setzt sie.

- Um jede Marke bleibt ein Hof frei von Kupfer und Druck; Flächen halten dort Abstand, und die Regelprüfung meldet zu nahes Kupfer.
- Vorhandene Marken zählen mit. Ist an einer Ecke kein Platz, nennt der Vorschlag den Grund und nimmt die nächste Ecke.

> 💡 **Tipp:** Ob ein Fertiger Passermarken verlangt, hängt vom Auftrag ab. Die Bestellampel weist nur bei feinem Raster (z. B. 0,5 mm) darauf hin.

> ⚠️ **Achtung:** Prüfpunkte in einer Kupferfläche sind erst nach dem Neufüllen angeschlossen. „Setzen" füllt deshalb immer neu. Eine Fläche mit **Pads anschließen: gar nicht** schließt auch den Prüfpunkt nicht an – dort schlägt BoardLab nur Plätze auf Leiterbahnen und Stichleitungen vor.

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau und Pin 1](#t-bom-assembly) · [Regelprüfung im Layout](#t-layout-drc)

<a id="t-via-plating"></a>
### Hülse: Kupferdicke in Vias

*Ein Wert für die Kupferwand in Vias und Durchsteck-Pads – für Strom je Via, Belastbarkeit und Wärme durch die Platine.*

Unter **Regeln und Netzklassen** im Feld **Hülse (Via-Kupfer)** in µm. Leer bleibt der Wert des Fertigungsprofils: bei JLCPCB **18 µm** („Average Hole Plating Thickness", jlcpcb.com/capabilities/pcb-capabilities, abgelesen 09.12.2026). Zum Vergleich verlangt IPC-6012 im Mittel mindestens 20 µm (Klasse 2) bzw. 25 µm (Klasse 3).

Derselbe Wert gilt für die Stromverteilung (Widerstand jeder Hülse), für **Strom je Leiterbahn** (was ein Via trägt) und für die Wärmerechnung (Wärmeleitung durch die Hülse von oben nach unten). Projekte ohne eigenen Wert rechnen mit dem Profilwert.

> 💡 **Tipp:** Bis Version 0.7.1 rechnete die Stromverteilung mit 25 µm und die Belastbarkeit mit 20 µm. Seit 0.7.2 ist es ein gemeinsamer Wert.

Siehe auch: [Regeln und Netzklassen](#t-layout-rules) · [Strom je Via](#t-current-vias) · [Wärme je Lage: Ober- und Unterseite](#t-thermal-layers)

## Prüfen und Simulieren

<a id="t-checks"></a>
### Prüfung: alle Befunde auf einen Blick

*Sammelt Regelprüfung, Strombelastbarkeit, Bauteildaten, Wärme und EMV in einer Liste.*

Der Schritt **Prüfung** ist die Zusammenfassung vor der Bestellung. Jede Zeile hat eine Stufe (Fehler, Warnung, Hinweis, in Ordnung), eine Kategorie und eine Erklärung, was zu tun ist. Befunde mit Ort lassen sich **anklicken**: BoardLab springt ins Layout, zoomt auf die Stelle und wählt das Bauteil. **F8** geht zum nächsten Befund.

- **Fertigung** – Ergebnis der Regelprüfung, Platinengröße.
- **Strom** – Versorgungsnetze mit schmalen Engstellen.
- **Wärme** – Bauteile über ihrer Grenztemperatur (nach einer Thermik-Rechnung).
- **EMV** – Befunde aus der EMV-Analyse.
- **Schaltung** – Entwurfsprüfung mit Quelle, u. a. die **Anschlussbelegung**: Passt die Pin-Reihenfolge des Schaltplansymbols zum Bauteil laut Datenblatt (z. B. AO3400 im SOT-23 = Gate, Source, Drain)? Eine falsche Belegung sperrt die Bestellung.

> 💡 **Tipp:** Die einzelnen Stellen der Regelprüfung stehen im Layout, wo man sie anklicken kann.

Siehe auch: [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [ESP32-Pinregeln](#t-check-esp32) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics) · [Regelprüfung im Layout](#t-layout-drc) · [Wärme: wie warm wird die Platine?](#t-thermal) · [EMV-Analyse](#t-emc) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-check-voltages"></a>
### Spannungen durch die Schaltung verfolgen

*BoardLab leitet die Spannung jedes Netzes her – auch wenn es nicht „3V3" heißt – und prüft alle Grenzwerte damit.*

Viele Netze tragen keinen Spannungsnamen („SYS", „VDDIO", „Net-(D1-K)"). Damit Spannungsfestigkeit, Pegel und Grenzwerte trotzdem geprüft werden, verfolgt BoardLab die Spannung von den Quellen aus:

- **Netznamen** wie +5V, 3V3, 12V, GND.
- **USB**: VBUS = 5 V. **Akku**: Li-Ion 4,2 V je Zelle (voll geladen – für Grenzwerte zählt der Höchstwert).
- **Reglerausgänge** aus der Typbezeichnung: AMS1117-3.3, LM7805, HT7333, XC6206P332, ME6211C33, MCP1700-3302, LM2596-5.0 … Welcher Pin der Ausgang ist, kommt aus dem Schaltplan oder der Anschlussbelegung der Datenbank.
- weiter über **Sicherungen, Ferrite, Spulen und 0-Ω-Brücken** (gleiche Spannung) und **Dioden** (Anode → Kathode, −0,3 V Schottky, −0,7 V Silizium).
- **Spannungsteiler**: zwei Widerstände zwischen bekannter Spannung und Masse.

In der Prüfung steht eine Zeile „Spannung an n Netzen hergeleitet" mit jedem Wert und seiner Herkunft. Diese Werte nutzen die Bauteilprüfung (z. B. 6,3-V-Kondensator an 7 V), die Entwurfsprüfung (LED-Strom, I²C-Pull-ups) und die ESP32-Regeln.

> 💡 **Tipp:** Stimmt eine hergeleitete Spannung nicht, das Netz eindeutig benennen – ein Name wie „+5V" hat immer Vorrang.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [ESP32-Pinregeln](#t-check-esp32)

<a id="t-check-esp32"></a>
### ESP32-Pinregeln

*Strapping-Pins, Flash-Pins, reine Eingänge, ADC2 mit WLAN, USB-Pins und Pegel über 3,6 V – für ESP32, -S2, -S3, -C3 und -C6.*

Sitzt ein ESP32 oder ein ESP32-Modul auf der Platine, prüft BoardLab jede Beschaltung gegen das Espressif-Datenblatt. Die Pin-Namen kommen aus dem Schaltplan; ohne Schaltplan gelten die Pad-Tabellen von ESP32-WROOM-32/-32E, ESP32-S3-WROOM-1 und ESP32-C3-WROOM-02.

- **Strapping-Pins** bestimmen beim Einschalten Startart und Flash-Spannung. Fehler etwa: Pull-up an **GPIO12** (ESP32 – Flash bekommt 1,8 V, Modul startet nicht), Pull-up an **GPIO45/46** (S3), fester Pull-down an **GPIO0** oder **GPIO9** (C3). Ein BOOT-Taster nach GND ist in Ordnung.
- **Flash-/PSRAM-Pins** (ESP32: GPIO6–11 bzw. SD0–SD3/CMD/CLK am Modul, S3 mit Octal-PSRAM: GPIO35–37) dürfen nicht beschaltet sein.
- **Nur Eingang**: GPIO34–39 beim ESP32 können keine LED und keinen Transistor treiben und haben keine internen Pull-ups.
- **ADC2** liefert bei aktivem WLAN keine Messwerte – Hinweis, wenn ein Mess-Netz (ADC, VBAT, NTC, Poti …) an ADC2 hängt.
- **Pegel**: Liegt an einem GPIO mehr als 3,6 V (z. B. 5-V-Signal ohne Teiler), ist das ein Fehler. Die Spannung kommt aus der Spannungsverfolgung.
- **EN** braucht 10 kΩ nach 3,3 V und 1 µF nach GND, die **Versorgung** 3,0–3,6 V.
- **Strapping beim Reset**: Zählt auch Pulls über einen Serienwiderstand (z. B. Gate-Vorwiderstand plus 10-kΩ-Ableitwiderstand eines MOSFETs an GPIO8 des C3). Hängen Pull-up und Pull-down zugleich am Pin, rechnet BoardLab den Teiler aus und vergleicht mit den Schwellen 0,75 · VDD (High) und 0,25 · VDD (Low) – dazwischen ist der Startmodus Zufall.
- **ADC-Bereich**: Liegt an einem ADC-Pin ein Spannungsteiler, wird seine Höchstspannung gegen den nutzbaren Bereich der höchsten Dämpfung geprüft (ESP32 2,45 V, ESP32-S3 3,1 V, ESP32-C3 2,5 V laut ESP-IDF-Dokumentation). Darüber wird der Messwert nichtlinear und sättigt; die Meldung schlägt einen passenden unteren Widerstand vor.

> 💡 **Tipp:** Jede Meldung nennt das zuständige Datenblatt-Kapitel, damit sich der Befund nachprüfen lässt.

Siehe auch: [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics)

<a id="t-check-physics"></a>
### Bauteil-Physik: was der Schaltplan nicht zeigt

*Keramikkondensatoren unter Gleichspannung, Rückspeisung über Schutzdioden, Logikpegel, 0-Ω-Brücken, Widerstandslast, Schottky-Sperrstrom und Tantal am Stecker.*

Diese Regeln laufen in der Entwurfsprüfung mit (Kategorie **Schaltung**). Sie melden nur, was sich aus Wert, Footprint, Feldern (z. B. Hersteller-Teilenummer), Pin-Namen und den hergeleiteten Netzspannungen sicher ableiten lässt – fehlt etwas, wird die Stelle übersprungen. Jede Meldung nennt ihre Quelle; Schätzungen stehen als **Richtwert** im Text.

- **Keramikkondensatoren (MLCC) unter Gleichspannung**: X5R/X7R verlieren Kapazität, je kleiner das Gehäuse und je höher Kapazität und Spannung, desto mehr. Gerechnet wird ein Richtwert aus einem an Murata- und AVX-Kennlinien angepassten Modell (Bauform 0402–1210, ab 100 nF). Bleiben unter 50 %, gibt es eine **Warnung** am Reglerein- oder -ausgang, sonst einen Hinweis. Das Dielektrikum kommt aus Wert, Feldern oder Teilenummer (Murata GRM…R6/R7, Samsung CL…A/B, TDK C…X5R); fehlt es, wird X5R angenommen und das steht dabei. C0G/NP0 verliert nichts.
- **Rückspeisung über Schutzdioden**: Ein IC hängt nur an einer schaltbaren Versorgung (Regler mit vom Controller getriebenem EN, P-Kanal-MOSFET mit getriebenem Gate), aber an seinen Pins treibt ein dauerhaft versorgter Baustein oder zieht ein Pull-up an die Dauerversorgung. Im Aus-Zustand fließt dann Strom über die Eingangsdioden in die abgeschaltete Schiene. Braucht Pin-Namen aus dem Schaltplan.
- **Logikpegel**: Ein Ausgang kann nie höher liegen als seine Versorgung. Liegt die unter der Eingangsschwelle VIH des Empfängers, wird High nicht sicher erkannt (z. B. 3,3-V-Controller an 74HC bei 5 V: VIH 3,5 V). Geprüft werden nur Empfänger mit bekannten Schwellen: 74HC, 74HCT, 74AHC, 74AHCT, 74LVC, CMOS 4000B und ATmega328P-Familie; umgekehrt auch Eingänge, die höchstens VCC + 0,5 V vertragen.
- **0-Ω-Brücken**: Nennstrom je Bauform nach Yageo RC (0402/0603: 1 A, 0805/1206: 2 A) gegen den Netzstrom – nur wenn für beide Netze ein Strom angegeben ist (am Netz oder über die Netzklasse).
- **Widerstandslast**: P = U²/R, wenn beide Netze eine bekannte Spannung haben, sonst P = I²·R aus dem Netzstrom; gegen die Nennleistung der Bauform bei 70 °C. Über 100 % Fehler, über 50 % Warnung (Richtwert für Dauerbetrieb).
- **Schottky-Sperrstrom**: Schottky-Dioden an einem hochohmigen MOSFET-Gate-Knoten (Selbsthaltung) oder mit der Kathode am Akku. Der Sperrstrom steigt mit der Temperatur stark (Richtwert: Verdopplung alle 10 K); den genauen Wert aus dem Datenblatt nachrechnen.
- **Tantal am Stecker**: MnO2-Tantal direkt hinter einer Buchse ohne Polymer-Kennung und mit mehr als 50 % der Nennspannung – beim Einstecken droht ein Kurzschluss-Ausfall (KEMET, AVX).

> 💡 **Tipp:** Eine Warnung zur MLCC-Kapazität ist ein Richtwert. Für die genaue Zahl die Teilenummer beim Hersteller nachschlagen (Murata SimSurfing, TDK SEAT, Samsung) und dort die Gleichspannungskennlinie ablesen.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [ESP32-Pinregeln](#t-check-esp32)

<a id="t-measure"></a>
### Messen: Schaltung simulieren

*Oszilloskop, Multimeter und Firmware-Simulation auf der eigenen Schaltung.*

BoardLab baut aus der Platine eine Schaltung und rechnet sie durch. Oben steht, wie viele Bauteile ein Modell haben.

- **Oszilloskop**: Netz wählen, der Verlauf erscheint über der Zeit.
- **Multimeter**: zwei Punkte wählen – Spannung, Strom oder Widerstand.
- **Taster und Schalter** lassen sich während der Simulation betätigen.
- **Firmware**: ein kleines Programm für den Controller eintragen; die Pins schalten in der Simulation, der serielle Monitor zeigt Ausgaben.

#### Anschlüsse

Unter **Anschlüsse** steht jeder Stecker als Schnittstelle mit seinen Pins nach Rolle: bei USB-C zum Beispiel VBUS, CC1/CC2, D+/D−, SBU und GND, bei Stiftleisten und Klemmen die Versorgung oder das Signal dahinter („über F2 an PWR_IN_RAW"). Die Rolle kommt aus dem Pad-Namen (A4B9 = VBUS, A5 = CC1), dem Netznamen oder der USB-Standardbelegung. Je Netz wählst du offen, Quelle in V oder Last in Ω gegen Masse.

- **USB:** VBUS wird als Einspeisung mit 5 V vorbelegt (USB 2.0 Spec 7.2.1: 4,75–5,25 V am Host-Port). An CC1/CC2 sucht BoardLab das Rd von 5,1 kΩ gegen GND (USB Type-C Spec 4.11.1, ±20 %); fehlt es, erscheint ein Hinweis – eine USB-C-Quelle schaltet VBUS sonst nicht ein. D+/D− und SBU bleiben offen, Daten werden nicht simuliert.
- **Versorgung aus dem Netznamen:** Heißt das Netz (oder das Netz hinter einer Sicherung) z. B. +12V, wird es mit 12 V eingespeist. Ein Netz hinter einer Sicherung, deren Eingang schon versorgt wird, bekommt keine zweite Einspeisung.
- **Batterie:** Knopfzelle CR… mit 3,0 V (IEC 60086-1), Li-Ionen-Zelle mit 3,7 V (geschätzt).
- Jede Vorgabe trägt ihre Begründung; ein eigener Wert ersetzt sie.

#### Expertenmodus: jeden Steckerpin einzeln

Mit **Expertenmodus: jeden Steckerpin einzeln** stellst du jeden Pin für sich ein: **Spannungsquelle** (Spannung und Innenwiderstand), **Last** als Widerstand in Ω oder als Konstantstrom in A, **Signal** als Rechteck (Low- und High-Pegel, Frequenz, Tastgrad, Innenwiderstand) oder **mit GND verbunden**. „wie Netz" übernimmt die Vorgabe des Netzes.

- Eine Pin-Einstellung gilt vor der Vorgabe seines Netzes; die Netzzeile zeigt dann „Netz-Vorgabe ruht".
- Stehen an Pins desselben Netzes verschiedene Quellen, Signale oder GND (z. B. A4B9 mit 5 V und B4A9 mit 9 V), erscheint eine Warnung, und die Pins sind markiert.
- Die Konstantstromlast zieht ihren Strom ab 0,5 V; darunter verhält sie sich wie ein Widerstand (geschätzt, typisch für elektronische Lasten) – an einem unversorgten Netz zieht sie die Spannung nicht ins Negative.
- Die Rp-Pull-ups einer USB-C-Quelle bildest du so nach: CC1 als Spannungsquelle 5 V mit 56 kΩ Innenwiderstand (Standard-USB-Strom, USB Type-C Spec 4.11.1).
- **in Ansicht zeigen** rückt den Stecker in der 3D-Ansicht in die Mitte. Ein Klick auf ein Pad setzt weiterhin die Messspitzen.
- Ausgeschaltet bleiben die Pin-Einstellungen gespeichert, wirken aber nicht.

> ⚠️ **Achtung:** Bauteile ohne Modell werden ausgelassen. Unter „Bauteilmodelle" steht, welche das sind – das Ergebnis gilt dann nur für den Rest. Schutzdioden (TVS, ESD) leiten im Normalbetrieb nicht und werden nicht simuliert.

Siehe auch: [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Inbetriebnahme-Checkliste](#t-bringup)

<a id="t-bringup"></a>
### Inbetriebnahme-Checkliste

*Schritt für Schritt vom Sichtprüfen bis zu den Schnittstellen: was tun, wo messen, Sollwert mit Toleranz und Herkunft – abhaken, drucken, als PDF oder Markdown speichern.*

Im Schritt **Messen** oben auf **Inbetriebnahme** umschalten. BoardLab stellt aus dem, was es über die Platine weiß, eine Liste für das erste Einschalten der bestückten Platine zusammen – in sechs Abschnitten:

1. **Sichtprüfung vor dem Einschalten:** Polung jeder Diode, LED, jedes Elkos und Tantals, Pin 1 jedes Bausteins und Steckers (mit Lage, z. B. „links oben"), Lötbrücken an Bausteinen mit feinem Raster (0,65 mm und enger) oder verdecktem Masse-Pad, nicht bestückte Teile aus der Stückliste.
2. **Widerstand ohne Spannung:** jedes Versorgungsnetz gegen GND. Als Richtwert steht der Widerstand, den allein die Widerstände der Platine ergeben – ICs, LEDs und Kondensatoren senken den Messwert. Ohne Widerstandspfad: „> einige kΩ (geschätzt)".
3. **Erstes Einschalten mit Strombegrenzung:** Einspeisung, Spannung und Strombegrenzung für das Labornetzteil, mit Herleitung: Strom der Simulation und Summe der Verbraucher aus Strom & Wärme (je Verbraucher I = P / U, über die Regler bis zur Einspeisung getragen, bei Schaltreglern über den Wirkungsgrad). Begrenzung = 2 × erwarteter Strom, mindestens 50 mA (Richtwert), höchstens der Netzstrom der Netzklasse.
4. **Spannungen, Regler für Regler:** in Versorgungsreihenfolge (Einspeisung, dann jede Stufe), je Netz an einem Prüfpunkt oder am Pin eines Kondensators gegen GND, mit Toleranz und Herkunft – Spannungsteiler am Regler (U = Uref · (1 + Roben/Runten), Uref aus dem Datenblatt), Festspannungsregler, Netzname wie +3V3, USB-Spezifikation oder Simulation.
5. **Wärmeprüfung nach einigen Minuten:** die Bauteile mit der höchsten erwarteten Verlustleistung, mit Temperatur aus der Wärmesimulation (falls gelaufen) oder aus P · RθJA.
6. **Funktion je Schnittstelle:** USB (VBUS 4,75–5,25 V, Rd an CC1/CC2, Anmeldung am PC), Programmierschnittstellen (SWD, JTAG, UART, USB am Controller – an den Netznamen erkannt), Taster (Pegel gedrückt und losgelassen), LEDs (Betriebsanzeige leuchtet, gesteuerte nur mit Firmware) und übrige Stecker. Ohne Annahmen über die Firmware.

- Je Schritt **✓** in Ordnung, **!** Abweichung, **–** übersprungen; noch einmal klicken nimmt den Haken zurück. **Messwert eintragen** hält den gemessenen Wert fest. Alles wird im Projekt gespeichert.
- Ein Klick auf einen **Messort** (z. B. „C12 Pin 1") zeigt das Bauteil in der Ansicht.
- **Markdown** speichert die Liste mit Kästchen, **Drucken** öffnet den Druckdialog, **PDF** speichert sie als A4-PDF – mit Spalte „Ist" zum Eintragen auf Papier.
- Die Liste rechnet mit den Einstellungen unter Simulation (Einspeisungen an den Steckern) und den Leistungen aus Strom & Wärme. Wer dort etwas ändert, bekommt eine passende Liste.

> ⚠️ **Achtung:** Jeder Sollwert nennt seine Herkunft. Was nicht aus dem Projekt oder einer genannten Quelle stammt, ist als **geschätzt** bzw. **Richtwert** markiert – etwa ± 5 % auf eine Spannung aus dem Netznamen, Widerstände im Teiler mit ± 1 % oder der Wirkungsgrad eines Schaltreglers ohne Datenbankeintrag (85 %). Die Toleranz des eigenen Reglers steht im Datenblatt.

Siehe auch: [Messen: Schaltung simulieren](#t-measure) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Prüfungen: Soll gegen Ist](#t-expect)

<a id="t-datasheets"></a>
### Datenblätter lesen und zitieren

*PDF-Datenblatt lokal einlesen: Absolute-Maximum-Werte, Betriebsbedingungen, Pins und Referenzspannung mit Seite und Zitat – automatisch gelesen, immer zu prüfen.*

Im Schritt **Messen** oben auf **Datenblätter** umschalten. BoardLab liest ein PDF-Datenblatt **auf diesem Rechner** nach Textregeln – ohne KI, ohne Internet, ohne Konto. Gefunden werden die Tabelle der Absolute Maximum Ratings, die empfohlenen Betriebsbedingungen, die Pinbeschreibung, die Referenzspannung (VREF/VFB) sowie Ein-/Ausgangsspannung, Ruhestrom und Schaltfrequenz.

1. **Teilenummer eintragen** (oder unter „Ohne Datenblatt“ ein Bauteil anklicken) und **PDF wählen …**.
2. **Auszug ansehen:** Jede Zeile nennt Seite, Lesung (hoch, mittel, niedrig) und – per Klick – das gelesene Zitat. Mit dem Suchfeld findet man Begriffe im Datenblatt (deutsch oder englisch, Umlaute und Einheiten egal), mit „Seite ansehen“ die Originalseite.
3. **Prüfen:** Alle Werte sind **automatisch gelesen – bitte prüfen**. Was BoardLab nicht sicher lesen kann, bleibt weg und steht unter „Nicht gefunden“.

- **Entwurfsprüfung:** Die Absolute-Maximum-Spannungen werden gegen die Netzspannung am Pin geprüft (Warnung ab 80 % als Faustregel, Fehler über der Grenze). Nur bei sicher passendem Pinnamen im Schaltplan, sonst „Zuordnung prüfen“.
- **Inbetriebnahme-Checkliste:** Eine eindeutig gelesene Referenzspannung ersetzt den Tabellenwert samt Toleranz; Herkunft „Datenblatt <Datei> S. n, automatisch gelesen – bitte prüfen“.
- **Im Projekt** steht nur der Auszug mit Dateiname und Prüfsumme, nicht das PDF. Die Volltextsuche geht, solange das PDF in dieser Sitzung geöffnet ist; danach über „PDF erneut wählen“.
- **Für dein Wiki (Markdown):** speichert den Auszug mit Quelle und Seitenangaben als Datei; ablegen musst du sie selbst.
- **Grenzen:** Gescannte PDFs (nur Bild) bleiben leer, es gibt keine Texterkennung. Tabellen mit mehreren Bauteilvarianten übernehmen die strengste Grenze mit Lesung „niedrig“. Strom- und Temperaturgrenzen werden angezeigt, aber noch nicht geprüft.
- **Technik:** PDF-Lesen mit pdf.js (Apache-2.0), läuft komplett lokal.

<a id="t-expect"></a>
### Prüfungen: Soll gegen Ist

*Sollwert mit Toleranz für eine Spannung, einen Strom oder eine Leistung festlegen – BoardLab rechnet nach jeder Änderung neu und zeigt ✓ oder ✗.*

Im Schritt **Messen** oben auf **Prüfungen** umschalten. Eine Prüfung sagt: „Das Netz +3V3 soll 3,3 V ± 5 % haben" oder „durch F1 sollen höchstens 2 A fließen". BoardLab vergleicht das mit dem Ergebnis der Schaltungssimulation und zeigt je Prüfung ✓ oder ✗, den Ist-Wert und den Abstand zur nächsten Grenze.

1. **Größe wählen:** Spannung (Netz oder Pin gegen Masse; an einem Bauteil mit zwei Anschlüssen der Spannungsabfall), Strom (Bauteil, Pin eines Bauteils mit zwei Anschlüssen oder ein Netz mit Einspeisung) oder Leistung (Bauteil).
2. **Ort wählen:** Netz, Bauteil oder Bauteil + Pin. Die Schnellwahl unter dem Formular bietet die Prüfpunkte der Platine an.
3. **Sollwert eintragen:** entweder Sollwert mit Toleranz (absolut oder in Prozent) oder Untergrenze und Obergrenze. Name und Quelle (z. B. Datenblatt) sind freiwillig.
4. **Hinzufügen.** Die Prüfung steht im Projekt und rechnet von selbst neu – kurz nach jeder Änderung an Platine oder Schaltung, ohne die Bedienung zu blockieren.

- **Ist-Wert:** Mittelwert über das letzte Viertel des Simulationsfensters (eingeschwungener Zustand). Leistung kommt aus der Simulation, sonst aus Strom & Wärme; fehlt beides, steht „unbekannt" mit Grund – BoardLab erfindet keine Werte.
- **Abstand zur Grenze:** positiv ist die Reserve, negativ die Überschreitung, jeweils in der Einheit der Größe.
- **veraltet:** Wurde etwas geändert und die Prüfung noch nicht neu gerechnet, steht „veraltet – neu prüfen" statt eines alten Ergebnisses. Dieselbe Kennzeichnung gilt für Strom & Wärme und EMV.
- **Aus der Inbetriebnahme-Checkliste übernehmen** legt für jede Sollspannung mit Toleranzband eine Prüfung an – mit denselben Grenzen und Herkunft. Der erwartete Ruhestrom an der Einspeisung hat in der Checkliste keine Toleranz; er kommt als Obergrenze „2 × erwarteter Strom“ (Richtwert der Checkliste: ab Faktor 2 sofort ausschalten) und ist ausdrücklich als **geschätzt** gekennzeichnet. Nicht übernommen werden Labornetzteil-Einstellung, Strombegrenzung, Temperaturen und Widerstände – dafür gibt es keine belegte Toleranz bzw. keine Größe bei den Prüfungen.
- **Bearbeiten:** Herkunft und „geschätzt“ aus der Checkliste bleiben nur, solange Größe, Ziel und Band unverändert sind. Wer einen davon ändert, bekommt eine Prüfung ohne diese Kennzeichnung – sie gilt dann als eigene.
- **Bestellampel:** Eine nicht erfüllte Prüfung erscheint dort als Warnung, nie als Fehler. Sie lässt sich wie jede Warnung freigeben.
- Auch per MCP: `list_checks` und `set_check`; `run_checks` meldet nicht erfüllte Prüfungen.

> ⚠️ **Achtung:** Die Simulation ist ein Modell: Ströme von ICs ohne Modell fehlen, Regler sind ideal. Ein ✓ ersetzt die Messung an der bestückten Platine nicht – dafür gibt es die Inbetriebnahme-Checkliste.

Siehe auch: [Messen: Schaltung simulieren](#t-measure) · [Inbetriebnahme-Checkliste](#t-bringup) · [Warnungen freigeben](#t-waivers)

<a id="t-circuit-sim"></a>
### Schaltungsanalyse: Verlauf, Streuung, Fehler

*Die Schaltung aus dem Schaltplan als Modell rechnen: Spannungen und Ströme über der Zeit, Streuung durch Bauteiltoleranzen und was bei Unterbrechung oder Kurzschluss passiert.*

Im Schritt **Messen** auf **Schaltungsanalyse** umschalten. BoardLab übersetzt den Schaltplan in ein Rechenmodell (Widerstände, Kondensatoren, Spulen, Dioden und LEDs, MOSFET als Schalter, Linear- und Schaltregler, Einspeisungen) und rechnet es lokal – ohne Zusatzprogramm und ohne Internet.

1. **Messgröße wählen:** Spannung an einem Netz oder Strom durch ein Bauteil. Zeitbereich 0 ms ergibt den Gleichstrom-Arbeitspunkt, sonst einen Verlauf mit angepasster Schrittweite.
2. **Einspeisung und Lasten prüfen:** Einspeisungen werden aus Steckern mit benannten Netzen (z. B. +5V) abgeleitet und als angenommen gekennzeichnet; Spannung änderbar. ICs haben kein Modell – ihren Strom als Last (Strom oder Widerstand) nachtragen.
3. **Rechnen:** Kurven, Mittelwert, Effektivwert und Spitze-Spitze erscheinen mit einem Konvergenzbericht. **Toleranzen streuen lassen** zeigt Verteilung, Perzentile und die Bauteile mit dem größten Anteil; **Einzelfehler durchspielen** listet, welche Unterbrechung, welcher Kurzschluss oder welche Wertabweichung die Messgröße aus dem Sollband bringt.
4. **SPICE-Netzliste (.cir)** speichert das Modell als Textdatei für andere Programme.

- **Toleranzen:** Steht im Wert „1%“, gilt das. Sonst ist es je Bauteilart **geschätzt**: Widerstand 1 %, Kondensator 5–20 %, Spule 20 %, Regler 2 %, Einspeisung 5 %. Das Band zählt als ±3σ (Annahme). Gleicher Seed, gleiches Ergebnis.
- **Nicht simuliert** (ausklappbare Liste im Panel): ICs, Schutzdioden (TVS, Z), Bipolartransistoren, Stecker und Mehrpol-Bauteile. Geschätzte Werte (z. B. Durchlassspannung einer LED nach Farbe, Schwellspannung eines MOSFET) sind je Bauteil aufgeführt.
- **Rechenkern:** Rust (WebAssembly) mit identischem TypeScript-Ersatz; beide liefern bitgleiche Ergebnisse.
- Auch per MCP: `sim_run`, `sim_montecarlo`, `sim_faults`, `sim_spice`.

> ⚠️ **Achtung:** Ein Modell mit idealisierten Bauteilen (Kondensatoren und Spulen ohne ESR und Sättigung, Regler ohne Anlaufverhalten, MOSFET ohne Kapazitäten). Es ersetzt weder die Messung an der bestückten Platine noch eine SPICE-Simulation mit Herstellermodellen.

Siehe auch: [Messen: Schaltung simulieren](#t-measure) · [Prüfungen: Soll gegen Ist](#t-expect) · [Inbetriebnahme-Checkliste](#t-bringup)

<a id="t-waivers"></a>
### Warnungen freigeben

*Eine Warnung mit Begründung bewusst hinnehmen: Sie zählt nicht mehr gegen „bestellfertig", bleibt aber sichtbar und steht im Bericht.*

Nicht jede Warnung ist ein Fehler: ein Quarz ohne Lastkondensatoren, weil der Chip sie eingebaut hat, ein Bauteil ohne LCSC-Nummer, das du selbst bestückst. Mit **Freigeben …** neben der Warnung nimmst du sie bewusst hin.

1. **Freigeben …** klicken – in der Prüfung, in der Regelprüfung, in der Schaltplanprüfung (ERC) oder in der Bestellampel.
2. **Begründung eintragen** (Pflicht, mindestens ein paar Wörter) und mit Enter bestätigen.
3. Die Warnung wandert in den grauen Bereich „Freigegeben" – mit Begründung und **Rückgängig**.

- **Fehler lassen sich nie freigeben.** Auch eine von Hand in die Projektdatei geschriebene Freigabe ändert daran nichts.
- Freigegebene Warnungen zählen nicht mehr gegen „bestellfertig", gegen die Bewertung und gegen `run_checks`, bleiben aber sichtbar.
- **Zuordnung:** Die Freigabe merkt sich Art und betroffene Bauteile bzw. Netze, ohne solche die auf 0,1 mm gerundete Position (Toleranz 1 mm). Sie überlebt kleine Verschiebungen und erneute Prüfläufe.
- **Verwaist:** Verschwindet der Befund (Bauteil gelöscht, Problem behoben) oder wird er zum Fehler, wird die Freigabe als verwaist angezeigt und lässt sich entfernen.
- **Sammelzeilen** der Regelprüfung (z. B. „12 × Abstand knapp") geben die einzelnen Verstöße frei, jeden mit eigener Zuordnung, mit einer gemeinsamen Begründung.
- **Bericht:** Die Freigaben stehen im Exportbericht (Stückliste & Export → Freigaben) und, über MCP `export_fab`, in Bericht.md und Freigaben.md.
- Auch per MCP: `accept_warning` (list, accept mit Begründung, remove).

> 💡 **Tipp:** Strg+Z nimmt eine Freigabe wie jede andere Änderung zurück.

Siehe auch: [Prüfungen: Soll gegen Ist](#t-expect) · [Regelprüfung im Layout](#t-layout-drc) · [Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins](#t-sch-erc) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-flow"></a>
### Strom & Wärme: Ströme, Verluste, Erwärmung

*Ein Schritt für beides: festlegen, wo Strom herein- und abfließt und welche Leistung die Bauteile verheizen – dann Stromdichte je Leiterbahn und Temperatur der Platine sehen.*

Thermik und Strom brauchen dieselbe Angabe: was wo fließt und wo Leistung entsteht. Darum stehen beide in einem Schritt. Eine Angabe speist beides – der Strom wird zur Last im Kupfer, die Verlustleistung zur Wärmequelle.

1. Unter **Was fließt wo → Anschlüsse** die Steckerpins festlegen: **Quelle** (hier kommt der Strom herein, optional mit Spannung) oder **Last** mit Strom in A. Pins anderer Netze holt „Pads eines weiteren Netzes zeigen" in die Liste. Ein Klick auf ein Pad in der Ansicht öffnet dieselbe Auswahl: Quelle … V, Last … A, Leistung des Bauteils in W oder A, offen.
2. Unter **Bauteile** steht die Leistung je Bauteil schon geschätzt (siehe Wärme). Hängt ein Bauteil an einem Netz mit Quelle, wird sein Strom dort zur Last – die Zeile zeigt „→ Last … A an …".
3. **Ströme und Wärme berechnen** rechnet zuerst alle Netze mit Quelle und Last, dann die Temperatur. Die Kupferwärme der Bahnen geht von selbst ein („Kupferwärme einrechnen", Standard an).
4. Oben unter **Ansicht** zwischen **Ströme**, **Wärme** und **Beides** wechseln. Bei Beides liegt das Wärmebild unter den farbigen Bahnen; die Deckkraft stellt der Regler in der Zeitleiste ein.

#### Bahnen lesen

- Jede Leiterbahn eines gerechneten Netzes ist ein farbiges Band – nach **Stromdichte** (A/mm²), **Strom** (A) oder **Spannungsabfall** (ΔU); die Skala steht rechts oben. Flächen und Pads zeigen die Stromdichte aus dem Rechenraster.
- Die **Lage** wählt Außenlagen (oben/unten) oder eine einzelne Lage, auch Innenlagen.
- Maus über einer Bahn: Netz, Strom, Stromdichte, Breite und Kupferdicke, was die Bahn nach IPC-2221 bei 10 K Erwärmung trägt, die geschätzte Erwärmung und die Auslastung. Maus über einem Pad: seine Rolle.
- Klick auf eine Bahn wählt das Netz und hebt es hervor (heller Rand), die übrigen werden blass. Noch ein Klick hebt die Auswahl auf.
- Grüne Ringe sind Quellen, orange Ringe Lasten, hellorange Ringe Bauteillasten aus der Leistungsliste.

> ⚠️ **Achtung:** Der Strom je Bahn ist aus dem Rechenraster längs der Bahn gemittelt (Stromdichte · Breite · Kupferdicke) – eine Näherung, bei sehr schmalen oder schrägen Bahnen ungenauer. Erwärmung und Auslastung nach IPC-2221 sind Richtwerte und als geschätzt gekennzeichnet. Bauteilströme werden nur am Versorgungsnetz angesetzt; den Rückstrom über Masse rechnet BoardLab nur, wenn dort selbst Quelle und Lasten festgelegt sind.

Siehe auch: [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Strom je Leiterbahn](#t-layout-current)

<a id="t-thermal"></a>
### Wärme: wie warm wird die Platine?

*Im Schritt Strom & Wärme: Verlustleistung je Bauteil – automatisch geschätzt oder eingetragen – und die Temperaturverteilung berechnen.*

1. Im Schritt **Strom & Wärme** unter **Bauteile** steht die Liste schon gefüllt (siehe unten). Werte prüfen, fehlende („offen") eintragen – in W oder, per Klick auf die Einheit, in A.
2. Unter **Umgebung und Kühlung** Temperatur und Kühlung (freie Luft, Lüfter, Gehäuse) einstellen.
3. **Simulation starten** bzw. **Ströme und Wärme berechnen**. Mit der Ansicht **Wärme** färbt sich die Platine nach Temperatur; rechts stehen die heißesten Bauteile.
4. Nach einer Änderung zeigt **Vorher / Nachher** den Unterschied.

#### Automatisch vorbelegt

- Jede Zeile trägt ihre Herkunft: **Simulation** (wenn im Schritt Messen simuliert wurde), **berechnet** aus der Schaltung, **typisch** aus der Bauteildatenbank oder **offen**. Alle automatischen Werte sind **geschätzt**; die Maus über der Zeile bzw. ein Klick aufs Bauteil zeigt den Rechenweg.
- Formeln: Linearregler (Uein − Uaus) · I · Schaltregler/Netzteil Paus · (1/η − 1) · Widerstand U²/R, wenn beide Spannungen bekannt sind, sonst I²·R · LED und Diode Uf · I (LED-Strom aus dem Vorwiderstand) · MOSFET I² · Rds(on), mit × 1,5 für die heiße Sperrschicht, ohne Schaltverluste.
- Spannungen kommen aus der Spannungsverfolgung (Netznamen, Reglerausgänge, Teiler), Ströme aus den Vorgaben je Netz in den Regeln (Layout, **Strom je Leiterbahn**) bzw. der Netzklasse. Gerechnet wird ungünstig: der ganze Netzstrom fließt durch das Bauteil.
- **offen** heißt: Strom oder Spannung sind unbekannt, oder das Bauteil hängt an einem Stecker ohne Lastvorgabe. Dann den Netzstrom unter **Strom je Leiterbahn** im Layout vorgeben oder den Wert hier eintragen.
- Ein **eigener Wert** gilt vor dem geschätzten und bleibt gespeichert (auch 0). **↺** setzt eine Zeile auf berechnet zurück, „Alle … auf berechnet zurücksetzen" alle.
- **W/A** je Zeile: In Ampere rechnet BoardLab über die bekannte Spannung, den Widerstand bzw. Uf in Watt um und zeigt beides.
- Liegt ein Wert über der **Grenze** aus den Datenblattwerten – Ptot, Nennleistung des Widerstands (aus dem Wert, sonst typisch für die Baugröße), RθJA · (Tj,max − Tumgebung) –, steht die Zeile rot markiert und oben eine Warnung.

> 💡 **Tipp:** Kupferfläche unter dem Bauteil und Vias zur Rückseite sind die wirksamsten Mittel gegen Wärme. Was die Vias bringen, zeigt die Rechnung je Lage (siehe „Wärme je Lage").

Siehe auch: [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Wärme je Lage: Ober- und Unterseite](#t-thermal-layers)

<a id="t-current"></a>
### Ströme: Spannungsabfall und Stromdichte

*Im Schritt Strom & Wärme: wie sich der Strom in allen Netzen mit Vorgaben verteilt und wo es eng wird.*

1. Im Schritt **Strom & Wärme** unter **Anschlüsse** je Netz mindestens eine **Quelle** und eine **Last** festlegen – an den Steckerpins, über „Pads eines weiteren Netzes zeigen" oder per Klick auf ein Pad. Bauteile mit Leistung an diesem Netz zählen als Last mit.
2. **Ströme und Wärme berechnen**. Gerechnet werden alle Netze mit Quelle und Last.
3. Ansicht **Ströme**: Bahnen und Flächen nach Stromdichte, Strom oder Spannungsabfall gefärbt; Maus über einer Bahn zeigt die Werte.
4. Unter **Ströme** stehen je Netz Strom, größter Spannungsabfall, Verlust im Kupfer und Stromdichte. Ein Netz anklicken zeigt Abfall und Widerstand je Last und hebt es hervor; darunter die am stärksten belasteten Bahnen nach IPC-2221.

> 💡 **Tipp:** Für die schnelle Frage „ist die Bahn breit genug?" reicht **Strom je Leiterbahn** im Layout. Dieser Schritt rechnet die tatsächliche Verteilung.

Siehe auch: [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Strom je Leiterbahn](#t-layout-current) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Strom je Via](#t-current-vias)

<a id="t-current-vias"></a>
### Strom je Via

*Wie viel Strom durch jedes Via und jedes Durchsteck-Pad fließt, was es verheizt und ob es das trägt.*

Nach **Ströme und Wärme berechnen** steht unter dem Ergebnis die Tabelle **Strom je Via**: die am stärksten ausgelasteten Vias zuerst, dahinter Durchsteck-Pads. Klick auf eine Zeile wählt ihr Netz. In der 3D-Ansicht hat jedes Via mit Strom einen Ring – **grün** bis 80 %, **gelb** knapp, **rot** über der Grenze; das höchstbelastete trägt ein Schild mit Strom und Auslastung.

- **Strom** ist der größte Strom zwischen zwei benachbarten Lagen in der Hülse (bei Innenlagen kann der Strom unterwegs ab- oder zufließen; die Maus über der Zeile zeigt jeden Lagenübergang).
- **Verlust** ist I²·R der Hülse über alle Lagenübergänge. Er geht als Wärme auf die beiden Lagen des Übergangs in die Wärmerechnung ein.
- **IPC 10 K** ist der Strom geteilt durch das, was das Via nach IPC-2221 (Querschnitt der Hülse wie eine Innenlage) bei 10 K Erwärmung trägt. Über 80 % erscheint eine Warnung über der Tabelle.
- Durchsteck-Pads haben keine IPC-Grenze: Lot und Anschlussdraht tragen mit. Für den Widerstand ist die Hülse mit Faktor 4 gerechnet (**geschätzt**).

Die Wanddicke der Hülse stellt **Hülse (Via-Kupfer)** unter **Regeln und Netzklassen** ein; leer gilt der Wert des Fertigungsprofils (JLCPCB: 18 µm Durchschnitt).

> ⚠️ **Achtung:** Gerechnet ist Gleichstrom in einer Hülse mit gleichmäßiger Wand. Gefüllte oder verschlossene Vias, Übergangswiderstand am Restring und Stromverdrängung bei hohen Frequenzen sind nicht enthalten.

Siehe auch: [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Hülse: Kupferdicke in Vias](#t-via-plating) · [Strom je Leiterbahn](#t-layout-current)

<a id="t-thermal-layers"></a>
### Wärme je Lage: Ober- und Unterseite

*Die Wärmerechnung führt Ober- und Unterseite (und die Innenlagen) getrennt – verbunden durch FR4 und Via-Hülsen. So zeigt sich, was Thermal-Vias bringen.*

Bei Platinen ab zwei Lagen rechnet BoardLab für die Oberseite, die Unterseite und – ab vier Lagen – die Innenlagen gemeinsam je eine eigene Temperatur. Zwischen ihnen leitet das FR4 quer zur Platine mit 0,3 W/(m·K) (**geschätzt**, typischer Wert für FR4 in Dickenrichtung) und jede Via-Hülse mit Kupfer; Durchsteck-Pads mit Lot und Draht leiten geschätzt viermal so gut. Die Wärme eines Bauteils kommt auf seiner Bestückungsseite an, Luft und Abstrahlung kühlen beide Seiten.

- **Lage wählen:** In der Zeitleiste des Wärmebilds wählt das Feld neben „Endzustand" **heißeste Lage** (je Stelle der höchste Wert), **Oberseite**, **Innenlagen** oder **Unterseite**.
- **Thermal-Vias unter …** im Ergebnis zeigt am heißesten Bauteil die Temperatur seiner Seite gegen die Gegenseite und wie viele Vias unter ihm sitzen. Ist der Unterschied groß und sind es wenige Vias, kommt die Wärme kaum zur Rückseite.
- In der Bauteiltabelle zeigt die Maus über **Platine** dieselben Werte für jedes Bauteil.
- **Wärmemodell** unter **Umgebung und Kühlung**: „2D (Dicke gleich warm)" ist das Modell bis 0.7.1 – zum Vergleich.

> ⚠️ **Achtung:** Grenzen: Die Innenlagen sind ein gemeinsames Feld; Vias zählen als durchgehende Hülsen ohne Füllung; Lötstopplack, Bestückungsdruck und Bauteilkörper leiten nicht quer; die Luft ist auf beiden Seiten gleich warm. Ohne Thermal-Vias wird es im Lagenmodell deutlich wärmer als im 2D-Modell – das ist der Zweck: das 2D-Modell nahm an, die Rückseite sei so warm wie die Vorderseite.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Strom je Via](#t-current-vias) · [Hülse: Kupferdicke in Vias](#t-via-plating)

<a id="t-emc"></a>
### EMV-Analyse

*Schleifenflächen, Abblockkondensatoren, Rückstrompfade und Abstände bei Netzspannung.*

- **Netze nach Schleifenfläche**: große Schleifen strahlen ab und fangen Störungen ein. Anklicken hebt das Netz hervor.
- **Abblockkondensatoren**: Abstand jedes Kondensators zu seinem Versorgungspin.
- **Netzspannung**: Kriech- und Luftstrecken zwischen Netz- und Kleinspannungsseite.
- **Befunde** fasst zusammen, was auffällt – sie erscheinen auch unter „Prüfung".

> 💡 **Tipp:** Die wirksamste Einzelmaßnahme ist eine durchgehende Massefläche direkt unter den Signalleitungen.

Siehe auch: [Kupferflächen und Vias](#t-layout-pour) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-thermal-measure"></a>
### Wärme: Messung gegen Rechnung

*Gemessene Temperaturen der echten Platine eintragen, mit der Rechnung vergleichen und das Wärmemodell daran kalibrieren.*

1. Im Schritt **Strom & Wärme** rechnen (Simulation starten).
2. Unter **Messung gegen Rechnung** je Messpunkt ein **Bauteil** (Gehäuse oder Platine daneben) oder einen **Punkt** (x/y in mm) wählen, Seite, gemessene Temperatur und Umgebung eintragen. Dazu Betriebsdauer (leer = eingeschwungen), Zeitpunkt, Betrieb (z. B. „12 V, 2 A") und den an der Kamera eingestellten Emissionsgrad.
3. Die Tabelle zeigt je Punkt gemessen, gerechnet und die Abweichung in K und in Prozent der gemessenen Erwärmung, darunter eine **Gesamtbewertung**.
4. Bei mehreren Punkten **Kalibrierung vorschlagen**: BoardLab sucht die drei Modellgrößen, mit denen die Rechnung am besten zur Messung passt, und zeigt die Abweichung vorher und nachher. **Übernehmen** gilt nur für dieses Projekt.

#### Was verglichen wird

- Die Rechnung wird auf die Umgebung der Messung verschoben (gleiche Erwärmung über der Umgebung). War die Umgebung bei der Messung 22 °C statt 25 °C, zählt das nicht als Abweichung.
- **Bauteil – Gehäuse** vergleicht mit der gerechneten Sperrschicht; der Unterschied Gehäuse–Sperrschicht ist vernachlässigt (geschätzt, bei kleinen Leistungen wenige K). **Platine daneben** und Punkte vergleichen mit dem Feld der gewählten Seite.
- Mit Betriebsdauer wird mit dem Bild der Rechnung zu dieser Zeit verglichen (zwischen zwei Bildern gemittelt); länger als die gerechnete Dauer zählt als eingeschwungen.
- Bewertung (geschätzte Richtwerte): gut bis 3 K oder 10 % der Erwärmung, ansehen bis 8 K oder 25 %, darüber passt das Modell nicht – meist Verlustleistung, Kühlung oder Emissionsgrad prüfen.

> ⚠️ **Achtung:** **Blankes Kupfer und Zinn** strahlen kaum (Emissionsgrad etwa 0,05–0,3). Eine Wärmebildkamera zeigt dort viel zu niedrige Temperaturen. Auf Lötstopplack, Bauteilgehäuse oder ein Stück Kaptonband/matten Lack messen und an der Kamera ε ≈ 0,95 einstellen.

#### Wärmebild

**Wärmebild importieren** (JPG/PNG) legt das Bild als Hintergrund über die Platine: vier Ecken anklicken (gleicht auch eine schräge Aufnahme aus) oder zwei (oben links, unten rechts – nur Verschieben, Drehen, Maßstab). Danach setzt ein Klick ins Bild den Messort. **Temperaturen liest BoardLab nicht aus den Farben ab** – ohne die Farbskala und Einstellungen der Kamera wäre das geraten; den Wert aus der Kamera-Software eintragen.

#### Kalibrierung

- **FR4 quer (k_z)**: Wärmeleitung durch das Basismaterial (Standard 0,3 W/(m·K), geschätzt). Wirkt auf den Unterschied Ober-/Unterseite (Modell „Lagen getrennt").
- **Faktor Durchsteck-Pad**: wie viel besser ein Durchsteck-Pad Wärme durch die Platine leitet als seine Kupferhülse allein (Lot, Pin). Ohne Durchsteck-Pads ohne Einfluss – bleibt dann unverändert.
- **Konvektion ×**: Faktor auf die Wärmeabgabe an die Luft (Einbaulage, Luftzug, Gehäuse).
- Gesucht wird nach der Methode der kleinsten Quadrate (Levenberg–Marquardt) mit leichtem Zug zum Standardwert, innerhalb fester Grenzen. Jeder Schritt ist eine ganze Wärmerechnung – das dauert einige Sekunden. Stößt eine Größe an die Grenze, steckt der Fehler meist woanders.
- Übernommen steht im Wärmeschritt **kalibriert an n Messpunkten**; **Auf Standard zurücksetzen** nimmt es zurück. Messpunkte, Wärmebild und Kalibrierung werden mit dem Projekt gespeichert.

> 💡 **Tipp:** Mindestens drei Punkte an verschiedenen Stellen messen (heißes Bauteil, Platine daneben, Rückseite, ein Punkt weiter weg) – sonst lassen sich die drei Größen nicht auseinanderhalten.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Wärme je Lage: Ober- und Unterseite](#t-thermal-layers) · [Ströme: Spannungsabfall und Stromdichte](#t-current)

<a id="t-hot-loop"></a>
### Schaltregler: heiße Schleife

*Fläche und Länge der Schleife mit dem schnell geschalteten Strom bei Abwärts- und Aufwärtswandlern – aus dem echten Layout.*

In einem Schaltregler gibt es eine Schleife, in der der Strom bei jedem Schaltvorgang in wenigen Nanosekunden springt: beim **Abwärtswandler** Eingangskondensator → Schalter (VIN–SW) → unterer Schalter oder Freilaufdiode → Masse zurück zum Eingangskondensator; beim **Aufwärtswandler** Schaltknoten → Diode bzw. oberer Schalter → Ausgangskondensator → Masse → Regler. Ihre Fläche bestimmt die abgestrahlte Störung und die Spannungsspitzen am Schaltknoten.

#### Wie BoardLab sie findet

- Regler aus der Bauteildatenbank oder am Typnamen (z. B. TPS54…, TLV62…, TPS61088, MT3608), fertige Module zählen nicht. Pins nach Namen (SW/LX/PH, VIN/PVIN, GND); fehlt der Name, gilt das Netz mit der Spule als Schaltknoten.
- Eingangs- bzw. Ausgangskondensator: der am nächsten liegende Kondensator zwischen dem Netz und Masse. Diode am Schaltknoten = asynchron, sonst synchron (Schalter im IC).
- Jeder Abschnitt folgt dem kürzesten Weg durchs Kupfer seines Netzes – Leiterbahnen, Vias, Flächen (als gerade Verbindung zwischen ihren Anschlüssen) –, auch über die Masselage auf der Rückseite. Lagenwechsel werden gezählt. Nicht verlegte Abschnitte zählen als Luftlinie und sind markiert; im IC zählt die Luftlinie zwischen den Pins.
- Fläche aus dem Umlauf der Wege (Schnürsenkelformel), Länge als Summe der Wege.

#### Bewertung (geschätzt)

Grün bis 25 mm², gelb bis 75 mm², darüber orange; ab 150 mm² deutlich zu groß. Diese Grenzen sind **geschätzte Richtwerte** – die Quelle (TI AN-1149 „Layout Guidelines for Switching Power Supplies", SNVA021C, Abschnitte 3 und 5) fordert die Schleife so klein wie möglich, nennt aber keine Zahl. Daraus übernommen: Eingangskondensator direkt an VIN und GND des Reglers (BoardLab meldet mehr als 3 mm, geschätzt), Masse des Leistungsteils eng zusammen, mehrere Vias bei Lagenwechseln im Leistungsweg (Richtwert aus AN-1149: etwa 200 mA je Via bei 0,3-mm-Bohrung).

Die Schleife erscheint in der **EMV-Analyse** (Tabelle, Hervorhebung im Layout: durchgezogen auf der eigenen Lage, gestrichelt auf anderen Lagen bzw. im IC) und als Befund in der **Prüfung**. Lässt sie sich nicht bestimmen (Schaltknoten oder Kondensator nicht erkennbar), steht der Grund dabei.

Siehe auch: [EMV-Analyse](#t-emc) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Kupferflächen und Vias](#t-layout-pour)

<a id="t-connector-mate"></a>
### Steckverbinder zwischen Platinen

*Zwei (oder mehr) Platinen über ihre Stecker abgleichen: Pin für Pin Netz, Spannung, Masse, Strom und Mechanik.*

1. Im Schritt **Prüfung** unter **Steckverbinder zu anderen Platinen** auf **Gegenplatine hinzufügen …** klicken und die Datei der anderen Platine wählen (jedes Format, das BoardLab öffnet). Das eigene Projekt bleibt offen.
2. Stecker hier und Stecker dort wählen; BoardLab schlägt einen Gegenstecker mit gleicher Pinzahl vor.
3. **Zuordnung** wählen: **gerade** (Pin 1 auf Pin 1, z. B. Stiftleiste in Buchse, gleich ausgerichtet), **gespiegelt** (Gegenplatine um die Längsachse gewendet, Reihen getauscht – Platinen gegenüber, Sandwich), **umgekehrt** (um die Querachse gewendet, 1 ↔ letzter Pin) oder **eigene** (je Pin eintragen, z. B. für ein gekreuztes Kabel).
4. Die Tabelle zeigt je Pin Funktion hier und dort und die Bewertung. **Bericht speichern** legt sie als Markdown ab.

#### Was geprüft wird

- **Fehler**: Masse auf Versorgung (Kurzschluss), zwei verschiedene Spannungen aufeinander (z. B. 5 V auf 3V3), Raster verschieden.
- **Warnungen**: zwei Quellen gegeneinander (zwei Reglerausgänge oder Akkus), Versorgung auf Signal, TX auf TX bzw. RX auf RX, Versorgung offen am Stecker (Gegenseite unbelegt), Strom je Pin über dem Richtwert, Pinzahl oder Reihen verschieden, Stift auf Stift bzw. Buchse auf Buchse.
- **Hinweise**: verschiedene Netznamen ohne Konflikt, auf einer Seite unbelegte Pins.
- Spannungen kommen aus Netznamen und der Spannungsverfolgung, Quellen aus Reglerausgängen und Akkus. Strom je Pin = Dauerstrom des Netzes (Netzklasse bzw. Strom je Leiterbahn) geteilt durch die Pins des Netzes am Stecker; der Richtwert hängt vom Raster ab (unter 1,5 mm 1 A, bis 2,2 mm 2 A, bis 3,2 mm 3 A, darüber 5 A – **geschätzt**, das Datenblatt des Steckers gilt).
- Stift oder Buchse aus Footprint-Namen und Wert (PinHeader/Male bzw. PinSocket/Female/Buchse); unsicher heißt Hinweis.

Im Projekt steht nur der **Verweis** auf die Gegenplatine (Dateipfad, beide Stecker, Zuordnung). Beim nächsten Öffnen liest die Desktop-Anwendung die Gegenplatine neu; ist sie verschoben (oder im Browser), **Datei wählen …**.

> 💡 **Tipp:** Die Funktion je Pin bitte am Schaltplan bestätigen: Netznamen wie „VCC" ohne Spannung lassen sich nicht sicher einordnen.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Ströme: Spannungsabfall und Stromdichte](#t-current)

## Bestellen

<a id="t-bom-order"></a>
### Bestellampel: kann das so zu JLCPCB?

*Eine Ampel mit allen Punkten, die vor der Bestellung zu klären sind.*

![Bestellampel und Preisschätzung](img/order.jpg)
*Bestellampel und Preisschätzung*

**1** Ampel: grün = bestellbar, gelb = ansehen, rot = so nicht · **2** Jeder Punkt mit Erklärung; „Im Layout zeigen" springt zur Stelle · **3** Stückzahl und Abruf von Bestand und Preisen · **4** Preisschätzung für Platine, Bestückung und Bauteile

- **Rot – so noch nicht bestellen**: Fehler in der Regelprüfung, gesperrte Fertigungsdaten, doppelte Bezeichner, Bauteile ohne Bestand.
- **Gelb – vorher ansehen**: fehlende LCSC-Nummern, Bauteile auf beiden Seiten, Gehäuse mit anderer Nulllage, zu schmale Leiterbahnen.
- **Grün**: Alle Punkte sind erledigt.

**Bestand und Preise abrufen** fragt für jede LCSC-Nummer die öffentliche Teileseite ab – kostenlos, ohne Anmeldung. Danach zeigt die Ampel auch fehlenden Bestand und „Extended"-Teile.

**Hinweis – Feinraster ohne Passermarken**: Bauteile mit sehr feinem Raster (Pad-Mitten 0,65 mm und enger, BGA) lassen sich mit Passermarken genauer setzen. **Passermarken vorschlagen** zeigt den Vorschlag in der Bestückungsvorschau.

Siehe auch: [Preisschätzung und günstigere Teile](#t-bom-price) · [Bestückungsvorschau und Pin 1](#t-bom-assembly) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab) · [Regelprüfung im Layout](#t-layout-drc) · [Prüfpunkte und Passermarken](#t-layout-testpoints) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

<a id="t-bom-price"></a>
### Preisschätzung und günstigere Teile

*Was Platine, Bestückung und Bauteile ungefähr kosten – und wo ein Basic-Teil die Rüstpauschale spart.*

Die Tabelle unter der Ampel schätzt **Platine**, **Bestückung** (Einrichten, Schablone, Lötstellen) und nach dem Abruf die **Bauteile** für die gewählte Stückzahl.

> ⚠️ **Achtung:** Das ist eine grobe Schätzung aus abgelesenen Werten. JLCPCB ändert Preise und Aktionen laufend; Versand, Zoll und Steuern fehlen. Verbindlich ist nur der Preis im Bestellformular.

#### Günstigere Teile

Vorschläge für andere Teile gibt es an einer einzigen Stelle: unter der Stückliste im Abschnitt **Rüstgebühr sparen und günstigere Teile** (der JLC-Optimierer, Beschreibung im Thema „Stückliste mit Preisen"). Er macht dort alles in einem Zug, mit denselben strengen Kriterien: Ersatz für Extended-Teile, ein Nummernvorschlag für Widerstände und Kondensatoren ohne LCSC-Nummer und gleichwertige, deutlich günstigere Teile ohne Klassenwechsel.

> 💡 **Tipp:** „Basic"-Teile liegen bei JLCPCB fest in den Automaten. Für jedes „Extended"-Teil fällt eine Rüstpauschale an – bei kleinen Stückzahlen oft mehr als das Bauteil kostet.

Siehe auch: [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Fertiger vergleichen (Preis-Richtwert)](#t-bom-compare) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau und Pin 1](#t-bom-assembly) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

<a id="t-bom-compare"></a>
### Fertiger vergleichen (Preis-Richtwert)

*Was dieselbe Platine bei JLCPCB, PCBWay, einem europäischen Fertiger und OSH Park ungefähr kostet – als Spanne, mit Prüfung der Fertigungsgrenzen.*

Unter der Stückliste zeigt **Fertiger vergleichen** für 1, 5, 10, 50 und 100 Stück je Fertiger **Platine**, **Bestückung**, **Versand** und die **Summe** – als Spanne von–bis in US-Dollar, ohne Bauteile. Oberfläche (HASL/ENIG), Lieferzeit-Klasse und Bestückung lassen sich umschalten.

> ⚠️ **Achtung:** Richtwert, ersetzt kein Angebot. Nur die Preise, die mit Quelle und Stand gekennzeichnet („belegt“) sind, stammen aus einer öffentlichen Seite des Fertigers; alles mit der Marke „geschätzt“ ist eine Spanne aus Erfahrung. Preise und Aktionen ändern sich laufend – verbindlich ist nur das Angebot des Fertigers.

#### Fertigungsgrenzen

BoardLab prüft die Platine gegen die Grenzen jedes Fertigers: dünnste Leiterbahn, Regelabstand (aus den Entwurfsregeln, nicht gemessen), kleinste Bohrung, Ringbreite, Lagenzahl, Größe, Dicke und 2-oz-Kupfer. Passt etwas nicht, steht der Fertiger mit „passt nicht“ und dem Grund da – zum Beispiel braucht OSH Park Bohrungen ab 0,254 mm.

#### Eigene Preise

Unter **Preise und Grenzen bearbeiten** steht die ganze Tabelle eines Fertigers: von–bis je Zeile mit Herkunft („belegt“ mit Stand, „geschätzt“). Trägst du einen Wert aus einem Angebot ein, gilt er als „eigener Wert“, wird mit dem Projekt gespeichert und lässt sich je Zeile oder für den ganzen Fertiger zurücksetzen.

#### Zoll und Steuer

Bei Lieferung aus China oder den USA nennt BoardLab nur einen Text (geschätzt): Einfuhrumsatzsteuer, Zoll meist 0 % auf Leiterplatten. Eingerechnet wird das nicht.

> 💡 **Tipp:** Auch als KI-Werkzeug `price_compare` (mit Markdown-Ausgabe) und als Markdown-Datei unter der Tabelle.

Siehe auch: [Preisschätzung und günstigere Teile](#t-bom-price) · [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-bom-prices"></a>
### Stückliste mit Preisen: je Bauteil und gesamt

*Die Stückliste zeigt zu jeder Position den Stückpreis, die Summe je Platine und die Summe für die ganze Bestellung – oben zusammengefasst mit Rüstgebühr.*

Im Schritt **Stückliste & Export** steht über der Stückliste eine Zusammenfassung, in der Tabelle hat jede Position drei Preisspalten. Gleiche Bauteile (gleicher Wert, gleiche Bauform, gleiche LCSC-Nummer) sind eine Position.

![Stückliste der Demo-Platine mit Preisen für 50 Platinen](img/bom-prices.jpg)
*Stückliste der Demo-Platine mit Preisen für 50 Platinen*

**1** Zusammenfassung: Bauteile je Platine, ganze Bestellung, Rüstgebühr, Summe · **2** Für wie viele Platinen gerechnet wird · **3** Je Position: Stückpreis mit Staffel, Summe je Platine (Anzahl × Stückpreis), Summe der Bestellung

- **Stückpreis**: Preis eines einzelnen Bauteils, mit der Staffel, die für die ganze Bestellung gilt („ab 100 St.“). Wer 4 Widerstände je Platine braucht und 50 Platinen bestellt, bekommt den Preis für 200 Stück.
- **Summe je Platine**: Anzahl auf einer Platine × Stückpreis, z. B. „4 × 0,0005 $“.
- **Bestellung**: alle Bauteile dieser Position für die gewählte Zahl Platinen. Unter der Zahl steht die Stückzahl; reicht der Lagerbestand nicht, steht er orange daneben.
- Die Kästen oben: **Bauteile je Platine**, **Bestellung**, die einmalige **Rüstgebühr** für Extended-Teile (etwa 3 $ je Teil) und die **Summe Bauteile** – ohne Leiterplatte und Bestückung.
- **Preise für** wählt die Zahl der Platinen; alle Staffeln rechnen sofort neu.
- Die Fußzeile zählt nach, wie viele Positionen einen Preis haben.

#### Woher die Preise kommen

- **Preistabelle BoardLab**: JLC-Preise der gängigen Teile, mit Stand – sofort da, ohne Internet.
- **JLC-Sortiment der Bibliothek**: wenn der Abgleich mit dem JLC-Sortiment heruntergeladen ist, auch Lagerbestand und Basic/Extended.
- **Online, automatisch**: Positionen, die Sortiment und Preistabelle nicht kennen, fragt die Stückliste beim Öffnen selbst ab – zuerst **JLCPCB** (JLC-Staffel, Lager, Klasse), gebündelt zu je 10 Nummern und Nummer für Nummer mit Pause, dann **LCSC** nur für den Rest. Kostenlos, ohne Anmeldung; Antworten bleiben eine Woche zwischengespeichert. Ein LCSC-Händlerpreis ersetzt nie einen JLC-Preis.
- Bleibt eine Position ohne Preis, steht der **Grund** in der Zeile: keine LCSC-Nummer, Nummer unbekannt, JLCPCB und LCSC nennen keinen Preis oder Abfrage ohne Antwort (dann **erneut online abfragen**).
- Ist das JLC-Sortiment nicht geladen, gilt die Klasse aus dem Import (EasyEDA: „JLCPCB Part Class"), bis JLCPCB online sie nennt.
- Die Maus über einem Stückpreis zeigt die Quelle und den Lagerbestand. **Basic** (grün), **Preferred** (blau) und **Extended** (orange) stehen unter der LCSC-Nummer.

> ⚠️ **Achtung:** Positionen ohne LCSC-Nummer oder ohne Preis fehlen in der Summe; die Zeile über der Tabelle sagt, wie viele es sind. Preise ändern sich laufend, verbindlich ist der Warenkorb bei JLCPCB.

> 💡 **Tipp:** Für eine Kostenschätzung mit Leiterplatte und Bestückung: Bestellampel und **Preisschätzung** darüber.

#### Rüstgebühr sparen und günstigere Teile (JLC-Optimierer)

Der Optimierer ist die einzige Stelle für Teilevorschläge; die Bestellampel hat keine eigene Suche mehr. Er arbeitet mit dem JLC-Sortiment der Bibliothek und kennt drei Fälle, alle mit denselben Kriterien (unten): **Extended** → gleichwertiges Basic-/Preferred-Teil; **ohne Nummer** → bei SMD-Widerständen und -Kondensatoren ohne LCSC-Nummer ein passendes Teil (immer „prüfen", denn Toleranz und Belastbarkeit des gewünschten Teils sind unbekannt; Spannung im Wert wie „10µF/16V" wird eingehalten); **günstiger** → bei Basic-/Preferred-Teilen ein belegt gleichwertiges Teil, das für die Bestellung mindestens 0,10 $ und 10 % der Position billiger ist und nicht in eine schlechtere Klasse führt (Basic wird nie durch Preferred ersetzt). Die Schwelle ist eine eigene Festlegung gegen Rauschen, kein JLC-Wert.

Für Extended-Teile sucht BoardLab einen Ersatz aus dem Basic- und Preferred-Sortiment von JLCPCB. So entfällt die einmalige Rüstgebühr von etwa 3 $ je Extended-Teil und Bestellung. Je Vorschlag stehen bisher → neu, der Status, die Begründung je Kriterium (✓ erfüllt, ? Angabe fehlt, ✗ schlechter) und die Ersparnis für die gewählte Zahl Platinen: Preisunterschied je Stück × Stückzahl plus die wegfallende Rüstgebühr.

- **Widerstände**: gleicher Wert, gleiche Baugröße (0402, 0603 …), Toleranz gleich oder enger, Leistung gleich oder höher.
- **Keramikkondensatoren**: gleicher Wert und gleiche Baugröße, Nennspannung mindestens wie bisher, Dielektrikum gleich oder besser (C0G vor X7R vor X5R); Y5V nie. Ist die bisherige Nennspannung unbekannt, muss der Ersatz die Spannung am Netz × 1,5 aushalten (Tantal × 2) – der Vorschlag heißt dann „prüfen".
- **Tantal, Spulen, Ferrite**: gleicher Wert und gleiches Gehäuse; dazu Strom, Gleichstromwiderstand bzw. ESR, soweit die Daten sie nennen.
- **Halbleiter, ICs und alles Übrige**: nur dieselbe Teilenummer im selben Gehäuse. Gleichwertig nur beim selben Hersteller; ein anderer Hersteller oder nur derselbe Grundtyp heißt „prüfen". Ohne gleiche Teilenummer gibt es keinen Vorschlag.

1. **Tauschen** je Zeile übernimmt LCSC-Nummer, Hersteller-Teilenummer, Hersteller und JLC-Klasse – in Schaltplan und Platine, rückgängig mit Strg+Z. Bei Positionen ohne Nummer heißt der Knopf **Nummer eintragen**.
2. **Alle gleichwertigen tauschen** nimmt je Position den besten gleichwertigen Ersatz (Extended und günstiger). „prüfen"-Vorschläge bleiben dabei außen vor; einzeln getauscht fragt BoardLab vorher nach.
3. **Alle fehlenden Nummern eintragen** setzt für jede Position ohne Nummer den ersten Vorschlag – Toleranz und Belastbarkeit danach selbst prüfen.
4. Unter **Ohne Vorschlag** steht je Position, warum nichts passt.

> ⚠️ **Achtung:** „gleichwertig" heißt: jedes Kriterium ist aus den Beschreibungen bei JLCPCB belegt. Die Daten des bisherigen Teils kommen mit der Online-Abfrage der Preise; ohne sie vergleicht BoardLab mit Wert, Footprint und Feldern des Bauteils, und fehlende Angaben machen den Vorschlag zu „prüfen". Vor der Bestellung bei „prüfen" das Datenblatt vergleichen.

Siehe auch: [Preisschätzung und günstigere Teile](#t-bom-price) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields) · [Mitdenken: Ergänzungen mit Nutzen und Kosten](#t-assistant-mitdenken)

<a id="t-bom-assembly"></a>
### Bestückungsvorschau und Pin 1

*Zeigt, was der Bestücker setzt, und wo Pin 1 liegt.*

- **Grün**: wird bestückt. **Orange**: SMD ohne LCSC-Nummer. **Blau**: bedrahtet, bleibt Handarbeit. **Grau**: nicht bestückt. **Violett**: Passermarke (gestrichelt = Vorschlag, noch nicht gesetzt).
- Der **weiße Punkt** markiert Pin 1.
- Die Maus über einem Bauteil zeigt Wert und Drehung.

#### Drehung für JLCPCB

JLCPCB zählt die Nulllage mancher Gehäuse anders als die KiCad-Bibliothek (SOT-23, SOT-223, SOIC, QFN, Elkos, WS2812B …). BoardLab rechnet das in der **Bestückungsliste (CPL)** automatisch um; die **blaue Gradzahl** an einem Bauteil zeigt die Korrektur.

1. Bei der Bestellung die Bestückungsvorschau von JLCPCB mit dieser Vorschau vergleichen.
2. Sitzt der Pin-1-Punkt dort an einer anderen Ecke: hier das Bauteil **anklicken**. Die Korrektur dreht sich um 90° weiter – für alle Bauteile mit diesem Gehäuse – und erscheint **gelb**.
3. Die Bestückungsliste neu herunterladen. Die eigenen Korrekturen werden mit dem Projekt gespeichert.

> ⚠️ **Achtung:** Auf der Unterseite rechnet BoardLab nur eigene Korrekturen ein, keine Tabellenwerte – dafür gibt es keine verlässliche Umrechnung. Die Bestellampel weist darauf hin.

Siehe auch: [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)](#t-bom-fab) · [Prüfpunkte und Passermarken](#t-layout-testpoints)

<a id="t-bom-fab"></a>
### Fertigungsdaten erzeugen (Gerber, Stückliste, Bestückung)

*Ein Zip mit Gerber- und Bohrdaten, dazu BOM und CPL als CSV für JLCPCB.*

1. Schritt **Stückliste & Export** öffnen.
2. Unter **Fertigungsdaten für JLCPCB** die Dateien erzeugen. Jede Datei wird dabei gegen das Layout gegengeprüft.
3. Das Zip bei JLCPCB hochladen. Für die Bestückung zusätzlich **BOM (CSV)** und **Bestückung / CPL (CSV)** unter „Einzeldateien".

> 💡 **Tipp:** Unter „Gegenprobe mit dem Layoutprogramm" lassen sich Gerber aus KiCad oder Altium daneben legen und vergleichen.

> ⚠️ **Achtung:** Ist die Bestellampel rot, sind die Fertigungsdaten gesperrt oder fehlerhaft. Erst die roten Punkte erledigen.

Siehe auch: [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau und Pin 1](#t-bom-assembly) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

## Bibliothek

<a id="t-library"></a>
### Bibliothek: Symbole, Footprints, Online-Teile

*KiCad-Bibliothek durchsuchen, Teile von LCSC holen, eigene Bauteile anlegen.*

1. **Bibliothek** in der Kopfzeile öffnen.
2. Oben die Quelle wählen: Symbole, Footprints, eigene Bauteile oder die Online-Suche (LCSC).
3. Suchbegriff eingeben – mehrere Wörter grenzen ein (`0603 widerstand`).
4. Rechts die Vorschau; darunter **In den Schaltplan setzen** oder **Auf Platine platzieren**.

> 💡 **Tipp:** Ein Teil von LCSC bringt Footprint, Schaltsymbol, 3D-Modell und Teilenummer gleich mit.

> 💡 **Tipp:** Eigene Bauteile entstehen aus wenigen Angaben (Pinzahl, Raster, Padgröße) – sinnvoll, wenn es das Gehäuse nirgends gibt.

Siehe auch: [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Bauteile platzieren und verschieben](#t-layout-move)
