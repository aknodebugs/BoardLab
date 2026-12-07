# BoardLab – Konzept: Schwerpunkte gegenüber Altium, KiCad und EasyEDA

> **Interne Planungsnotiz aus der Entwicklung (Dezember 2026), teils überholt.** Der aktuelle Stand steht in der [README](../../README.md#stand).

Stand 04.12.2026. Die Spalte „Stand" sagt, was davon gebaut ist.

> **Nächste Ausbaustufe (Ende 2026):** [AUSBAUKONZEPT.md](AUSBAUKONZEPT.md) – Ziele, fünf Hebel und Reihenfolge, um Profis von Altium und KiCad abzuholen.

## Leitgedanke

Altium in der ganzen Breite nachzubauen ist für ein Ein-Personen-Werkzeug nicht erreichbar und auch nicht nötig. BoardLab soll dort besser sein, wo die großen Programme für kleine Projekte und Einzelpersonen schwach sind:

1. **Fehler finden, bevor bestellt wird** – nicht nur Abstände, sondern Schaltungs-, Strom-, Wärme- und Fertigungsfehler in einer Prüfung.
2. **Vom Entwurf zur JLC-Bestellung ohne Umwege** – Preis, Bestand und Fertigungsgrenzen sind beim Entwerfen sichtbar, nicht erst danach.
3. **Verlegen, das mitdenkt** – das Werkzeug hält Regeln selbst ein, statt Verstöße nur zu melden.
4. **Alles in einer Datei, ohne Lizenz, ohne Cloud-Zwang** – und Platinen aus KiCad, Altium und EasyEDA gleichermaßen lesbar.

## Features und Umsetzung

### A. EasyEDA-Unterstützung

| Was | Wie | Stand |
|---|---|---|
| EasyEDA **Pro** öffnen (`.epro2`, `.epru`, Zip-Sicherung) | `src/core/easyeda/importPro.ts`: Zip entpacken, je Zeile ein Objekt; Lagen, Bauteile mit LCSC-Nummer, Pads, Netze, Leiterbahnen, Vias, Flächen, Umriss, Regeln | **fertig**, an einer echten EasyEDA-Pro-Platine (nicht im Repo) geprüft (69 Bauteile, 0 offene Verbindungen, DRC ohne Fehler). Ungeprüft: Bauteile auf der Unterseite, Kupferflächen (keine Beispieldatei) |
| EasyEDA **Standard** öffnen (`.json`, Zip) | `src/core/easyeda/importStd.ts`: Formsprache wie bei den LCSC-Footprints; Bauteile, Netze, Leiterbahnen, Vias, Kupferflächen (werden neu gefüllt), Aussparungen, Regeln | **fertig**, mit nachgebauter Platine und echten LCSC-Footprints getestet – eine echte Standard-Platine fehlt noch als Gegenprobe |
| Arbeitsdatei `.eprj/.eprj2` | ist eine Datenbank; BoardLab erklärt, wie man daraus eine `.epro2` bekommt | **fertig** (Hinweis) |
| Schaltplan aus EasyEDA Pro mitlesen | Symbole und Netze in das vorhandene Schaltplanmodell | offen |

### B. Layout wie bei EasyEDA: freie Formen, Beschriftung, Feinschliff

| Was | Wie | Stand |
|---|---|---|
| **Umriss aus SVG oder DXF** – Platine in beliebiger Form fräsen lassen | `src/core/import/outlineFile.ts`: größte geschlossene Kontur wird Umriss, Konturen darin werden Ausschnitte; Kurven werden fein zerlegt; Zielbreite einstellbar. Werkzeug „Umriss" → „Umriss aus SVG oder DXF …" | **fertig** (Beispiel `beispiele/Umriss-Herz.svg`) |
| **Logo aus SVG/DXF** auf Bestückungsdruck oder Kupfer | `logoGraphics` in `src/core/edit/finish.ts`: zeilenweise gefüllt, Innenkonturen bleiben frei; unten gespiegelt | **fertig** |
| **Beschriftung** (Text setzen, ändern, löschen) | Texte im Layout sichtbar, Liste mit Position/Höhe/Drehung, Warnung unter 0,8 mm | **fertig** |
| **Teardrops** | Keil von der Leiterbahn auf Pad/Via als feste Kupferform; entfällt, wo er den Regelabstand verletzen würde | **fertig** |
| **Via-Stitching** | Vias im Raster, wo Flächen des Netzes auf zwei Lagen übereinanderliegen und auf jeder Lage der Abstand passt | **fertig** |
| Paralleles Verlegen, Mäander mit Ziellänge, Verschieben ohne Abreißen vom Pad | `src/core/edit/routeTools.ts`, `moveItems` | **fertig** |
| Bögen im Umriss als echte Bögen, Texte mit der Maus ziehen | Umriss ist ein Vieleck; Texte werden über Felder verschoben | offen |

### C. Verlegen, das Regeln selbst einhält

| Was | Wie | Stand |
|---|---|---|
| **Abstand halten beim Verlegen**: Leiterbahn weicht fremdem Kupfer aus | `src/core/edit/pathfind.ts`: Wegsuche (A*) im Sperrraster je Lage (Abstand + halbe Breite), auf 45°-Stücke geglättet; Haken „Hindernissen ausweichen" im Leiterbahn-Werkzeug, gesperrter Weg wird rot gezeigt | **fertig** |
| **Netz fertig verlegen** | eigene Wegsuche mit Lagenwechsel über Vias; Layout → „Offene Verbindungen" → „verlegen" je Netz oder „Alle … verlegen" (`routeAll.ts`: breite Netze zuerst, Masse-Pads an die Fläche anbinden, Signale schmal genug für Feinraster, Reste der Masse; was offen bleibt, rückt nach vorn und wird neu verlegt). Was keinen freien Weg hat, bleibt offen (dann von Hand oder Freerouting) | **fertig** – die Demo-Platine ist damit gebaut (0 Fehler, 0 Hinweise, `tools/build-demo.ts`). Rechtsklick auf die Luftlinie fehlt noch |
| **Sauber bauen statt hinterher prüfen** | Leiterbahn-Werkzeug setzt keine gesperrten Stücke (Strg+Klick erzwingt), Via-Werkzeug prüft Abstand (`viaFits`), „Pads an Fläche anbinden" (`fanoutPads`) hält die Fluchtwege der Nachbarpins frei, an Feinraster-Pads wird die Bahn schmaler | **fertig** (`tests/clean.ts`) |
| **Nur 0°, 45° und 90°** | Standard für alle Werkzeuge; Regelprüfung meldet schräge Stücke als Hinweis, beim Verschieben bekommen gedehnte Bahnen einen 45°-Knick; abschaltbar unter „Regeln" („Beliebige Winkel zulassen") | **fertig** |
| Bündel rastet auf Zielpads, Mäander prüft gegen Nachbarkupfer | Erweiterung von `routeTools.ts` | offen |
| **Längenabgleich** und **Differenzpaare** | `src/core/edit/lengths.ts`: Längengruppen und Paare in den Regeln, Länge je Netz (Bahnen + Vias), Paare werden am Namen erkannt (_P/_N, D+/D−, DP/DM, H/L …), „Angleichen" setzt Mäander nur dort, wo sie den Regelabstand halten; Paare laufen beim Verlegen gemeinsam; Regelprüfung „Länge und Paare" | **fertig** – Impedanz rechnet BoardLab nicht |

### D. Prüfung, die mehr findet als eine DRC

| Was | Wie | Stand |
|---|---|---|
| **Bestellampel**: „So kann es zu JLC" | `src/core/export/order.ts`: Fertigungssperren, Regelprüfung, Fertigungsgrenzen, LCSC-Nummern, beidseitige Bestückung, Gehäuse mit anderer JLC-Nulllage, doppelte Bezeichner; mit Abruf auch Bestand und Extended-Teile | **fertig** (Reiter „Stückliste & Export") |
| **Bestückungsvorschau** mit Pin-1-Punkt | zeigt, was bestückt wird, was von Hand bleibt, was keine Nummer hat – oben und unten | **fertig** |
| **Strom je Leiterbahn**: zu schmale Stücke rot | `src/core/current/ampacity.ts`: Strom je Netz (Layout → „Strom je Leiterbahn") oder je Netzklasse; IPC-2221 mit dem vollen Netzstrom in jedem Stück, zu schmale Stücke rot, knappe gelb, schwache Vias markiert; „verbreitern" setzt die nötige Breite; die Bestellampel meldet es | **fertig** – rechnet streng (ohne Stromverzweigung), die genaue Verteilung bleibt im Reiter „Strom" |
| Spannungsabfall und Wärme als Überlagerung im Layout | vorhandene Simulationen in den Layout-Reiter holen | offen |
| **Netzspannung automatisch**: Kriech- und Luftstrecken | Netze mit Netzspannung erkennen, Abstände vorschlagen, Schlitze anregen | fertig (Prüfung nach IEC 60664-1 in der Regelprüfung, Schlitz zählt als Luftstrecke; Vorschlagen/Schlitz anregen noch offen) |
| Abkündigungs-Warnung, Testpunkte, Inbetriebnahme-Blatt | aus Stückliste und Netzliste erzeugen | offen |

### E. Vom Entwurf zur Bestellung

| Was | Wie | Stand |
|---|---|---|
| **Bauteilkosten** für 2–100 Platinen | LCSC-Preisstaffel je Position, Rüstpauschale für Extended-Teile | **fertig** |
| Platinen- und Bestückungspreis dazu | `src/core/export/price.ts`: abgelesene Staffel- und Gebührenwerte (Kleinformat-Preise, Flächenpreis, Einrichten, Schablone, Lötstellen, Extended-Pauschale) als Tabelle `JLC_PRICES` | **fertig** als grobe Schätzung – JLCPCB hat 2026 mehrfach Preise geändert; Werte für 4/6 Lagen und große Formate sind nicht gegen ein echtes Angebot geprüft |
| **Günstigere Alternative vorschlagen** | `src/core/export/alternatives.ts`: für Widerstände und Keramikkondensatoren ohne Nummer oder mit Extended-Teil ein Basic-/Preferred-Teil gleicher Bauform und gleichen Werts aus dem lokalen Sortiment; „Nummer übernehmen" trägt es ein | **fertig** für R und C – andere Bauteilarten lassen sich nicht sicher am Wert erkennen |
| **Nutzen (Panel)** | Platine n×m mit Stegen/V-Nut als neue Platine | offen |
| Kosten als Angebotsposition exportieren | Bauteil- und Platinenkosten für eine Kalkulation | offen |

### F. Versionen, Gehäuse, Wiederverwendung

| Was | Wie | Stand |
|---|---|---|
| **Stände vergleichen** | Stände in der `.boardlab`-Datei, Vergleich als Liste und farbig im Layout | offen |
| **Gehäuse-Abgleich** (3D-Druck) | STEP des Gehäuses laden, Kollisionen mit Bauteilhöhen, Umriss und Bohrungen aus dem Gehäuse | offen (Gegenrichtung fertig: Platine als STEP nach Fusion) |
| **Schaltungsbausteine** | geprüfte Teilschaltungen (15 Stück: USB-C-Eingang, LDO 3,3 V, Abwärtsregler 3,3 V und 5 V, ESP32-S3-Minimum, Status-LED, I²C-Pull-ups, Verpolschutz, Lastschalter, Li-Ion-Lader, Motortreiber DRV8833, USB-Seriell CH340C, CAN, RS-485, Quarz) mit JLC-Basic-Teilen einsetzen; Netznamen der Anschlüsse wählbar, im Layout als vorplatzierte Gruppe | fertig |
| **Hilfe und Tutorials** | F1 öffnet die Hilfe zu der Stelle unter der Maus bzw. zum Werkzeug und Reiter; Bilder mit nummerierten Markierungen aus der laufenden App (`npm run help:shots`); geführte Tutorials zeigen in der echten App, wohin geklickt wird – geklickt wird vom Nutzer | fertig |
| Mehrlagen-Aufbau, KiCad-Export | Lagenaufbau wählen; Platine als `.kicad_pcb` schreiben | offen |

### G. Platine konstruieren wie ein Bauteil im CAD (Erweiterung der Skizze)

Stand heute: Skizze mit Abhängigkeiten, Bemaßung (R/Ø), Projektion von Umriss und Bohrungen, Übernahme als Umriss oder Druck. Ziel: Die Platine wird **parametrisch** konstruiert – ändert sich ein Maß, folgen Umriss, Bohrungen, Ausschnitte, Flächen und Bauteilpositionen. Nach eigener Einschätzung macht das kaum ein Leiterplattenprogramm durchgängig.

| Was | Wie | Stand |
|---|---|---|
| **Skizzierwerkzeuge vervollständigen** | Stutzen mit roter Vorschau (Kreis → Bogen), Dehnen bis zur nächsten Kante, Versatz (Ecken verlängert, Rundungen konzentrisch, ein Maß treibt über „gleicher Versatz" die ganze Kontur), Spiegeln (Symmetrie je Punktpaar), Rechteck- und Kreismuster (ein Abstands- bzw. Teilungsmaß, Kopien gleich groß); `src/core/sketch/modify.ts`, Test `tests/sketch-modify.ts` | **fertig** – Langloch, Polygon und Fase noch offen |
| **Parameter-Tabelle** | Benannte Größen wie in Fusion (`breite = 72`, `rand = 3`, `loch = 3.2`); jedes Maß darf eine Formel sein (`breite/2 - rand`). Tabelle im Skizzen-Panel, Parameter auf Parameter mit Zirkelprüfung, Maße als `d<Nummer>` in Formeln, Umbenennen zieht alle Formeln mit, unmögliche Werte werden ohne Änderung abgelehnt; `src/core/sketch/params.ts`, Test `tests/sketch-params.ts` | **fertig** – Parameter liegen auf der Platine (`Board.params`), Umriss folgt nach „Skizze als Umriss übernehmen" |
| **Bohrungen aus der Skizze** | Kreis in der Skizze → „als Bohrung": Befestigungsloch (NPTH/PTH, Kupferring wählbar) mit dem Kreis als Lage. Maß ändern verschiebt die Bohrung | **fertig** |
| **Bauteile an die Skizze binden** | Projizierter Bauteil-Ursprung oder Pad-Mitte als Skizzenpunkt; Abhängigkeiten wie „USB-Buchse bündig mit Kante", „LED 5 mm von Bohrung", „Stecker mittig". Beim Ändern des Umrisses wandern die Bauteile mit. Umsetzung: Bauteilposition als Variable im Löser, Drehung fest | offen – größter Hebel für Gehäuseprojekte |
| **Flächen und Sperrbereiche aus der Skizze** | Geschlossene Kontur auf Kupfer → Kupferfläche (Netz wählen) oder Sperrbereich (Kupfer/Bauteile/Vias). Bleibt mit der Skizze verknüpft: Maß ändern füllt neu; Regelprüfung meldet Kupfer im Sperrbereich | **fertig** |
| **Skizze auf Kupfer** | Lage „Kupfer oben/unten" als Skizzenebene: Antennen-Leiterbahnen, Spulen, Heizflächen exakt bemaßt; Ergebnis wird Kupfergrafik mit Netz und läuft durch die Regelprüfung | offen |
| **Maße an Bauteilen** | Bemaßung darf Pads, Bohrungen und Bauteilkanten fangen; „Bemaßung zeigen" schreibt Maße auf die Mechanik-Lage für die Fertigungszeichnung | offen |
| **Gehäuse ↔ Platine** | STEP des Gehäuses laden, Schnitt in Platinenhöhe als projizierte Kontur in die Skizze (lila, mit Mittelpunkten der Dome). Umriss „Abstand 0,3 mm zum Gehäuse", Bohrungen „konzentrisch zu Dom". Danach Kollisionsprüfung Bauteilhöhe ↔ Deckel | offen – ergänzt Punkt F „Gehäuse-Abgleich" |
| **Skizze ausgeben** | DXF und SVG mit echten Bögen (nicht in Stücken), dazu Maße als Bemaßungsobjekte – für Gehäusekonstrukteur oder Frontplatte | offen |
| **Echte Bögen im Umriss** | Umriss intern als Linien + Bögen statt Vieleck halten; Gerber schreibt G02/G03, STEP echte Zylinderflächen. Das vereinfacht Projektion und Rundungserkennung | offen – heute Stücke ≤ 0,15 mm |
| **Feature-Verlauf** | Kleine Zeitleiste wie in Fusion: „Skizze 1 → Umriss → Bohrungen → Fläche GND". Zurückspringen, Skizze bearbeiten, Rest rechnet nach | später – erst, wenn Bindung Bauteil ↔ Skizze steht |

**Vorgeschlagene Reihenfolge:** 1. ~~Stutzen/Versatz/Muster/Spiegeln~~ (fertig), 2. ~~Parameter-Tabelle~~ (fertig), 3. ~~Bohrungen und Flächen aus der Skizze~~ (fertig), 4. Bauteile an die Skizze binden, 5. Gehäuse-Schnitt als Projektion, 6. echte Bögen im Umriss und DXF-Ausgabe, 7. Feature-Verlauf.

**Bewusst einfach halten:** Ein Löser für alles (der vorhandene), keine 3D-Skizzen, keine Splines. Jede neue Funktion bekommt einen Test in `tests/sketch.ts` und wird an der Demo-Platine mit der Regelprüfung gegengeprüft.

### H. Einfacher Einstieg, KI-Entwurf mit nachvollziehbarer Prüfung (Konzept 04.12.2026)

Ausgangslage, ehrlich: KI-Entwurfsdienste in der Cloud machen aus einem Satz Spezifikation, Schaltplan, Platzierung, Verlegung, Gehäuse, Simulation und Firmware – mit eigener KI in der Cloud, gegen Abo. BoardLab hat schon das meiste Handwerkszeug dafür (Bausteine, Schaltplan → Platine, „Alle verlegen", Regelprüfung, Strom, Wärme, EMV, Bestellampel, MCP-Server). Was fehlt, ist der **rote Faden**: ein Ort, an dem man sagt, was man will, und dann zusieht, wie es entsteht – und an jeder Stelle eingreifen kann.

#### H1. Lagen: verständlich wählen, jederzeit ändern

**Heute:** Die Lagenzahl kommt nur aus einer importierten Datei; ein neues Projekt hat immer 2 Lagen, ändern geht nirgends. Das ist die größte Lücke für den Alltag.

| Was | Wie | Stand |
|---|---|---|
| **Lagen beim Anlegen wählen** | „Neues Projekt" fragt mit Bildern: **1 Lage** (nur Kupfer unten, z. B. LED-Streifen), **2 Lagen** (Standard, günstig), **4 Lagen** (Signal · GND · Versorgung · Signal – für ESP32/USB/Funk), **6 Lagen** (dicht, schnelle Signale). Unter jedem Bild: wofür, typischer JLC-Preis für 5 Stück, Fertigungsgrenzen. Darunter eine Empfehlung aus dem Schaltplan („ESP32 mit Antenne + USB → 4 Lagen empfohlen, weil …") | **fertig** (Empfehlung steht im Umstell-Fenster) |
| **Lagen im laufenden Projekt ändern** | Neuer Knopf in der Lagenleiste links: **„Lagen …"**. Zeigt den Aufbau als Querschnitt (wie ein Schnitt durch die Platine, mit Dicken) und zwei Knöpfe: **„+2 Innenlagen"** und **„−2 Innenlagen"**. Beim Hinzufügen schlägt BoardLab vor, was drauf kommt (meist: Innenlage 1 = GND-Fläche, Innenlage 2 = Versorgung) und legt die Flächen gleich an. Beim Entfernen zeigt es vorher, was dort liegt („14 Leiterbahnen, 2 Flächen") und bietet an: auf andere Lage verschieben, neu verlegen oder löschen. Preisunterschied steht sofort daneben. Alles mit Strg+Z rückgängig | **fertig** – als Umschalter **1 · 2 · 4 · 6** oben in der Lagenleiste, Bahnen werden nur verschoben, wo Platz ist, sonst neu verlegt |
| **Lage pro Leiterbahn wechseln** | Auswahl → Taste **L** oder Rechtsklick → „Auf Lage …": Bahn wechselt die Lage, fehlende Vias an den Enden setzt BoardLab selbst | offen |
| **Lagen-Ansicht** | Jede Lage einzeln oder „durchleuchtet" (Röntgen), aktive Lage oben, Innenlagen in eigenen Farben; im 3D-Bild der Querschnitt | teils (Farben, Sichtbarkeit fertig; **Ansicht von unten gespiegelt** und **90° drehen** fertig, unterer Druck violett) |
| Hilfe mit Bildern | F1-Thema „Kupferlagen" mit drei Bildern; README-Abschnitt; dazu `docs/ANLEITUNG.md` mit allen Hilfethemen und nummerierten Bildern (`tools/docs.ts`) | **fertig** |

#### H2. Schaltplan so einfach wie EasyEDA – oder einfacher (fertig bis auf „Ordnen" und Kacheln)

EasyEDA ist einfach, weil man **vom Pin zum Pin zieht** und fertig ist (beim beliebten Herz-Projekt: LEDs, Vorwiderstände, ein Taktgeber – kein Netzname, keine Vorbereitung). BoardLab soll dazu noch mitdenken:

| Was | Wie | Stand |
|---|---|---|
| **Ziehen vom Pin** | In jedem Werkzeug: Maus auf einen Pin → Draht wird automatisch gezogen, rechtwinklig verlegt, Knotenpunkt entsteht selbst. Kein Werkzeugwechsel, kein Via, kein Netzname nötig | **fertig** – im Werkzeug „Auswahl" vom Pin-Ende ziehen (grüner Ring); Weg um Bauteile und fremde Pins herum (`routeWire`) |
| **Verbinden per Tippen** | Feld „Verbinden": `R1.2 > LED1.A`, `GND: C1.2 C2.2 U1.8`, `I2C an U1` – BoardLab zieht die Drähte selbst und ordnet sie sauber an | **fertig** – Feld „Verbinden per Text" (`connect.ts`: `connectByText`), Pins per Nummer oder Name, Meldung je Zeile; „I2C an U1" noch offen |
| **Muster vervielfältigen** | Wie beim Herz: „LED + Widerstand" markieren → „×12 im Kreis" → im Schaltplan als Reihe, auf der Platine im Herzbogen (Kreismuster der Skizze) | **fertig** im Schaltplan (×N nebeneinander/untereinander, innere Netze je Kopie umbenannt) – Kreisanordnung auf der Platine offen |
| **Bausteine zum Ziehen** | Die 15 Bausteine als Kacheln mit Vorschaubild; beim Ablegen verbinden sie sich über die Netznamen mit dem Rest | teils (fertig über Dialog) |
| **Schaltplan aufräumen** | Knopf „Ordnen": Bauteile nach Funktion gruppieren, Drähte entwirren, Versorgung oben, Masse unten | offen |
| **Live-Prüfung beim Zeichnen** | offener Pin, LED ohne Vorwiderstand, I²C ohne Pull-up, Kondensator mit zu kleiner Spannungsfestigkeit erscheinen sofort als kleines Fähnchen am Bauteil – nicht erst im Prüfreiter | **fertig** für LED ohne Vorwiderstand, I²C ohne Pull-up, Versorgung ohne Quelle, IC ohne Abblock-C; Spannungsfestigkeit offen |

**Vias von Hand – nie mehr nötig:** Im Layout setzt „Alle verlegen" Vias selbst. Ergänzung: Beim Verlegen von Hand wechselt ein Klick auf ein Pad der anderen Seite automatisch die Lage (Via entsteht am besten Platz) – **fertig**; Masse-Pads bekommen ihr Via zur Fläche automatisch beim Platzieren.

**Leiterbahnen von Hand (fertig 04.12.2026):** Klick auf eine Bahn wählt den ganzen Pfad von Pad zu Pad über Vias; Breite per Knopf (0,15–3 mm), Zahl oder + / −, auch mitten beim Verlegen ab dem nächsten Knick; breite Bahnen werden an kleinen Pads von selbst eingeschnürt (Vorschau zeigt es vorher); Ziel als Bahnende auf der anderen Lage bekommt das Via genau dort, mit Vorschau von Via und beiden Stücken.

#### H3. Ein Textfeld für den ganzen Entwurf – über MCP, ohne bezahlte API

**Idee:** In BoardLab gibt es oben ein Feld **„Was soll gebaut werden?"**. Was man dort schreibt, wird ein **Auftrag**. Abgearbeitet wird er von der KI, die man ohnehin hat (Claude Code/Claude Desktop mit eigenem Abo) – sie verbindet sich über den vorhandenen BoardLab-MCP-Server mit der **laufenden App** und baut Schritt für Schritt. Kein API-Schlüssel, keine Abrechnung pro Aufruf; es zählt zur normalen Nutzung des Abos.

| Baustein | Wie | Stand |
|---|---|---|
| **Live-Brücke App ↔ MCP** | Heute arbeitet der MCP-Server auf einer eigenen Kopie und speichert eine Datei. Neu: die App öffnet lokal einen Kanal (nur 127.0.0.1, mit Einmal-Schlüssel); der MCP-Server arbeitet direkt am offenen Projekt. Jede Änderung erscheint sofort und ist mit Strg+Z rückgängig. Umgesetzt in `src/assistant/live.ts`: MCP über HTTP im Hauptprozess, Projekt nur bei Änderung übertragen, Aufrufe nacheinander | **fertig** |
| **Auftrags-Feld** | Feld + Knopf „Auftrag übergeben". Zwei Wege: (a) BoardLab startet `claude` im Hintergrund mit dem Auftrag und der MCP-Verbindung (wenn Claude Code installiert ist); (b) „Auftrag kopieren" für Claude Desktop. Fortschritt und Rückfragen kommen über MCP zurück in die App. Umgesetzt als **Assistent** (Chatfenster links unten, Feld „Bauen lassen" auf dem Startbildschirm): BoardLab startet Claude Code mit dem Abo, ohne API-Schlüssel (dreifach abgesichert), nur mit den BoardLab-Werkzeugen. Offen: Weg (b) und Rückfragen als Dialog; Gespräch mit echter Anmeldung noch nicht erprobt | **erste Stufe fertig** |
| **Phasen, aber prüfbar** | (Die linke Schrittleiste gibt es seit dem Umbau der Oberfläche; Freigaben und Anforderungen fehlen noch.) Linke Leiste: **Anforderungen → Plan → Schaltplan → Platzierung → Verlegen → Prüfung → Bestellung**. Jede Phase endet mit **„Freigeben"** durch den Nutzer; erst dann geht es weiter. Anforderungen stehen als Liste („12–24 V Eingang – muss") und werden am Ende einzeln abgehakt – durch BoardLabs eigene Prüfungen, nicht durch die KI | offen |
| **Neue MCP-Werkzeuge** | `set_layers`, `place_block`, `route_all` (mit Fortschritt), `run_checks` (alle Prüfungen), `set_requirement`/`check_requirements`, `ask_user` (Rückfrage erscheint in der App), `snapshot` (Stand merken). Vorhanden: `set_layers`, `list_blocks`, `place_block`, `route_all`; der Rest fehlt | **teilweise** |
| **Abgrenzung zu KI-Entwurfsdiensten** | Läuft lokal, Datei bleibt beim Nutzer; jeder Schritt ist ein normaler, editierbarer BoardLab-Schritt (keine Blackbox); die Prüfung ist deterministisch und nachvollziehbar; JLC-Basic-Teile und eigene Bausteine bevorzugt; man kann mitten drin übernehmen und die KI später weitermachen lassen | – |

#### H4. Autorouter mit Animation

| Was | Wie | Stand |
|---|---|---|
| **Zusehen beim Verlegen** | „Alle verlegen" läuft in Häppchen (je Netz) statt am Stück; jede neue Bahn blendet kurz hell auf, Zähler rechts **„223 von 267 Verbindungen"** mit Balken, darunter die Netzklassen mit Breite und Anzahl und „Zuerst verlegt: …" | offen |
| **Anhalten, eingreifen, weiter** | Pause-Knopf; während der Pause Bahnen ändern oder Netze sperren, dann weiter | offen |
| **Zeitleiste** | Nach dem Lauf zurückspulen und den Aufbau noch einmal ansehen (gut für Erklärvideos und die README) | offen |
| Schneller | Wegsuche in einem Worker-Thread, damit die Oberfläche flüssig bleibt | offen |
| **Besserer Autorouter** (Ziel 04.12.2026) | Ziel: nahe an guten Profi-Routern. Ideen: Rip-up-and-Reroute mit Verhandlung (PathFinder-Verfahren), Kostenkarte je Lage mit Vorzugsrichtung, Push-and-Shove im Autorouter, Fanout für BGA/QFN, Längen/Paare beachten, mehrere Läufe parallel auf allen CPU-Kernen (Worker), Rechenlast wo sinnvoll auf der Grafikkarte (WebGPU) – Ergebnis immer durch die eigene Regelprüfung, nie ein Kurzschluss | offen – als Nächstes nach H2 |

#### H5. Prüfung: was Profi-Werkzeuge haben – und was wir erfinden

Altium/KiCad prüfen Abstände und offene Pins. BoardLab prüft schon Strom, Netzspannung, EMV, Fertigung und Bestellbarkeit. Neu, nach Nutzen sortiert:

| Prüfung | Was sie findet | Haben Profis das? |
|---|---|---|
| **Spannungs-Domänen** | Jedes Netz bekommt seine Spannung (aus Reglern und Versorgungssymbolen); BoardLab meldet 5 V an einem 3,3-V-Pin, Kondensator 6,3 V an 12 V, LED ohne Vorwiderstand | nur teuer (Altium mit Zusatz) – **Erfindung im Kleinen** |
| **Entkopplung** | Jeder Versorgungspin eines ICs braucht einen Kondensator in < 3 mm mit kurzem Weg zur Masse; meldet zu weit oder über Via-Kette | nein |
| **Rückstrom-Weg** | Signal läuft über einen Schlitz in der Massefläche oder wechselt die Lage ohne Masse-Via daneben | nur Spezialwerkzeuge |
| **Antenne und Quarz** | Kupfer/Bauteile im Antennen-Freiraum (aus dem Datenblatt-Baustein), Quarz weit vom Controller | nein |
| **Bestückbarkeit** | Grabsteineffekt (ungleiche Kupferanbindung an 0402/0603), Wärmefallen, zu dichte Bauteile für Lötkolben, Polarität aller Dioden/Elkos in gleicher Richtung | teils (DFM-Werkzeuge extra) |
| **Testbarkeit** | Hat jedes wichtige Netz einen Testpunkt oder ein erreichbares Pad? Erzeugt das Inbetriebnahme-Blatt (Spannungen messen in Reihenfolge) | nein |
| **Anforderungen abhaken** | Aus H3: „20 A Dauerstrom" wird gegen Strom-Simulation geprüft, „USB-C" gegen Stückliste, „55 × 55 mm" gegen Umriss | **nein – nach eigener Einschätzung selten** |
| **Freigabe-Protokoll** | Ein PDF: welche Prüfungen gelaufen sind, was bewusst akzeptiert wurde (mit Begründung), Stand der Datei | nur in teuren PLM-Systemen |

#### H6. Sechs Simulationen nebeneinander (nach dem Rest)

Ein Dashboard mit den Rechenkernen, die BoardLab schon hat:

| Kachel | Grundlage | Stand |
|---|---|---|
| **Wärme mit Lupe** | `thermal/solver.ts`; Lupe über die Platine zeigt °C, heißeste Bauteile beschriftet | Rechnung fertig, Lupe offen |
| **Leistung (Energiefluss)** | Versorgungsbaum aus den Spannungs-Domänen (H5): Eingang → Regler (Wirkungsgrad, Verlust) → Verbraucher, als Fluss-Bild | offen |
| **Kupfer/Strom** | `current/solver.ts`: Stromdichte mit Pfeilen; „ein Masse-Via trägt 5,3 A, Nennwert 1 A" | Rechnung fertig, Darstellung ausbauen |
| **Schaltung** | Gleichstrom-Arbeitspunkt einfacher Netze (Spannungsfall Verpolschutz, Teiler, LED-Strom) | offen |
| **Firmware** | ehrlich: echte Emulation ist zu groß. Stattdessen: Pinbelegung als C-Header aus dem Schaltplan (`#define LED_ROT PA5`), damit Firmware mit Namen arbeitet | offen |
| **Gehäuse** | Innentemperatur im geschlossenen Gehäuse aus Verlustleistung und Gehäusefläche; Warnung bei PLA/PETG-Erweichung | offen |

#### H7. Mehr Demo-Platinen

Alle werden mit den Werkzeugen gebaut (Bausteine, Schaltplan → Platine, „Alle verlegen") und müssen die Regelprüfung ohne Fehler bestehen – keine von Hand gemalten Daten.

| Demo | Zeigt |
|---|---|
| **LED-Herz** (Herz-Umriss, 12 LEDs im Bogen, Blinker) | Skizze, Kreismuster, einfacher Schaltplan – der Einstieg |
| **ESP32-S3 Klimasensor** (USB-C, LDO, I²C-Sensor, 4 Lagen) | Lagen, Antennen-Freiraum, Bausteine |
| **USB-C Netzteil 5 V/3 A** | Strom je Leiterbahn, Wärme, breite Bahnen |
| **Makro-Tastatur 3×3** (RP2040) | Muster, Matrix, Bestückung beidseitig |
| Motortreiber (vorhanden) | Leistung, Netzklassen |

Auswahl über eine Galerie mit Vorschaubild statt eines einzelnen Knopfs.

#### H8. GitHub-Doku mit Bildern

Jeder Abschnitt der README bekommt Bilder aus der echten App, erzeugt vom vorhandenen Bildwerkzeug (`npm run help:shots`): **Lagen wählen und ändern, Schaltplan zeichnen, Verlegen (als GIF der Animation), Prüfung, Skizze, Bestellung**. Aufbau je Thema: ein Satz wofür → Bild mit nummerierten Markierungen → 3–5 Schritte. Die Bilder werden bei jeder Version neu erzeugt, damit sie nie veralten.

#### H9. Ideen aus Flux (flux.ai) – was sich lohnt, ohne Abo und lokal

Flux ist ein Browser-Werkzeug mit eigener KI (Abrechnung über „Agent Compute Units"). Was dort stark ist und zu BoardLab passt:

| Idee | Wie bei uns | Nutzen |
|---|---|---|
| **Gehäuse aus der Platine** (andere Werkzeuge machen es) | Aus Umriss, Bohrungen, Bauteilhöhen und Steckern ein 3D-druckbares Gehäuse erzeugen: Boden mit Domen für die Bohrungen, Deckel, Ausschnitte genau an USB-C/Buchsen/LEDs, Wandstärke und Spiel einstellbar → STL/STEP. Stecker verschieben = Ausschnitt wandert mit (Skizzen-Verknüpfung aus G) | **sehr hoch** – Platine und Gehäuse aus einem Guss |
| **Lagenaufbau mit Impedanz** | Zu den 4/6 Lagen die echten JLC-Aufbauten (Dicken, Material) hinterlegen; Rechner für Leiterbahnbreite bei 50 Ω / USB 90 Ω differenziell (geschlossene Formeln, kein Feldlöser); Netzklasse „USB" bekommt die Breite automatisch | hoch, baut direkt auf H1 auf |
| **SPICE-Simulation im Schaltplan** | ngspice ist frei und läuft als WebAssembly im Programm. Erst einfache Fälle: Spannungsteiler, LED-Strom, RC-Filter, Lastsprung am Regler, Temperatur-Durchlauf, Monte-Carlo über Toleranzen | hoch, deckt H6 „Schaltung" ab |
| **Datenblatt-Prüfung** | Eingebaut: Grenzwerte der Bauteile aus der Datenbank (Spannung, Strom, Leistung) gegen die Spannungs-Domänen aus H5. Mit KI (über MCP, eigenes Abo): Datenblatt lesen lassen, Ergebnis als geprüfte Regel in die Bauteildatenbank übernehmen | hoch |
| **Ausgabe ODB++ / IPC-2581** | IPC-2581 ist ein offenes XML-Format, das viele Fertiger lieber nehmen als Gerber | mittel |
| **Preise von mehreren Händlern** | LCSC ist da, DigiKey-Schlüssel liegt in den Einstellungen; Mouser dazu; „günstigster Händler je Position" | mittel |
| **Vorlagen je Fachgebiet** | Startprojekte „Funk-Sensor", „Motorsteuerung", „Netzteil" mit passender Lagenzahl, Netzklassen und Bausteinen – zugleich die Demo-Galerie aus H7 | mittel, wenig Aufwand |

Nicht übernehmen: Team-/Cloud-Funktionen, Strömungs- und Festigkeitssimulation (zu groß, kaum Nutzen für typische Platinen).

#### H10. Abgleich mit KiCad – was dort drin ist und bei uns noch fehlt (Stand 05.12.2026)

**Rechtlich:** KiCad ist frei, aber unter **GPL-3** und in C++ geschrieben. Programmcode von dort zu kopieren würde BoardLab ebenfalls unter die GPL zwingen und passt technisch nicht (BoardLab ist TypeScript). Übernommen werden deshalb **Funktionen und Dateiformate**, nicht Code: jede Funktion wird neu geschrieben, in unserem Stil (ein Klick statt Dialogkette, Vorschau vor der Änderung, deutsche Klartexte). Die KiCad-**Bibliotheken** (Symbole, Footprints, 3D-Modelle; CC-BY-SA mit Ausnahme für eigene Entwürfe) nutzen wir bereits.

**Was BoardLab hat und KiCad nicht:** Thermik, Stromdichte, EMV, Firmware-Mitsimulation, Entwurfsprüfung mit Schaltungsregeln, Bestellampel und Preis für JLCPCB, Schaltungsbausteine, Lagenwechsel mit Vorschau, Skizze mit Abhängigkeiten und Parametern, Assistent.

| Bereich | In KiCad | Bei uns heute | Vorhaben in unserem Stil | Größe |
|---|---|---|---|---|
| **Sicherheit der Arbeit** | Automatische Sicherung, Wiederherstellen nach Absturz, Nachfrage beim Schließen | fehlt | Sicherung im Hintergrund alle paar Sekunden nach einer Änderung; beim Start „Nicht gespeicherte Arbeit wiederherstellen"; Punkt am Namen zeigt ungespeicherte Änderungen | klein – **fertig** |
| **Schaltplan: ERC** | Pin-Matrix (Ausgang gegen Ausgang, Versorgung nicht gespeist, Eingang ohne Treiber …), `PWR_FLAG` | nur: offene Pins, doppelte Bezeichner, mehrere Ausgänge | volle Pin-Matrix; **ohne** `PWR_FLAG` – Stecker, Batterien und Reglerausgänge gelten von selbst als Quelle | klein – **fertig** |
| **Schaltplan: Durchnummerieren** | Annotation nach Position, Rück-Annotation von der Platine | Bezeichner nur beim Setzen | „Neu nummerieren" nach Lage auf dem Blatt, Platine zieht mit, Vorschau der Änderungen | klein – **fertig** |
| **Schaltplan: mehrere Blätter** | Hierarchische Blätter, Blattpins, globale/lokale Namen | ein Blatt | flache Blätter als Karteireiter zuerst (gleiche Netznamen verbinden), Hierarchie mit Wiederholung danach – ersetzt zusammen mit „×N" die KiCad-Kanäle | groß |
| **Schaltplan: Busse** | Busse, Bus-Aliase, Auffächern | fehlt | Bus = Namensmuster (`D[0..7]`) im Verbinden-per-Text und als dicke Linie | mittel |
| **Schaltplan: Feldtabelle** | Alle Bauteile als Tabelle bearbeiten (Wert, Footprint, LCSC, DNP) | Stückliste nur zum Lesen | Stückliste editierbar, mehrere Zeilen auf einmal | klein – **fertig** |
| **Schaltplan: Ausgabe** | PDF/SVG-Plot, Schriftfeld, Zeichnungsrahmen | fehlt | PDF mit Rahmen und Schriftfeld (Name, Stand, Datum), ein Klick | mittel |
| **Schaltplan lesen** | `.kicad_sch`, Eagle, Altium-Schaltplan | nur Platinen werden gelesen | `.kicad_sch` einlesen (Format ist offen dokumentiert), dann gehören Schaltplan und Platine eines KiCad-Projekts zusammen | groß |
| **SPICE** | ngspice mit Modellen, Kennlinien | eigener Rechenkern (Messen), keine SPICE-Modelle | siehe H9 | groß |
| **Platine: Differenzpaare verlegen** | beide Bahnen zusammen, Abstand gekoppelt | Paare als Regel, Längen- und Versatzprüfung, Mäander | Paar-Werkzeug: zweite Bahn folgt im Regelabstand | groß |
| **Platine: Via-Arten** | Blind, Buried, Micro, Via-in-Pad mit Füllung | nur durchgehend | Via mit Start-/Endlage; Preisfolge bei JLCPCB vorher zeigen | mittel |
| **Platine: Regeln als Text** | Eigene Regeln (`condition "A.NetClass == …"`) | Netzklassen, Fertigungsprofil | Regel-Zeilen zum Zusammenklicken („zwischen Klasse A und B mindestens …", „in Bereich X …"), kein Dialekt zum Lernen | mittel |
| **Platine: Flächen** | Priorität, Wärmefallen, Sperrbereiche, schraffierte Füllung | alles außer Schraffur | Schraffur als Füllart | klein |
| **Platine: Netzübersicht** | Net Inspector (Länge, Vias, Pads je Netz), Netzfarben | Längen nur für Gruppen | Tabelle aller Netze, Klick markiert, Farbe je Netz/Klasse | klein – **fertig** |
| **Platine: Bemaßung** | Maße auf der Platine (ausgerichtet, radial, Hinweislinie) | nur in der Skizze | Skizzenmaße auf eine Zeichnungslage übernehmen | klein |
| **Platine: Gruppen, Wiederholen** | Gruppen, Layout mehrfach verwenden | sperren ja, Gruppen nein | „Anordnung übernehmen": Platzierung und Bahnen eines Schaltungsteils auf seine Kopien | mittel |
| **Platine: Prüfpunkte, Passermarken** | als Pad-Eigenschaft | fehlt | Knopf „Prüfpunkt an Netz", Passermarken beim Bestücken automatisch vorschlagen | klein – **fertig** |
| **Fertigung: weitere Ausgaben** | IPC-2581, ODB++, IPC-D-356, Bohrplan, PDF je Lage, DXF, VRML | Gerber, Bohrdaten, BOM, CPL, STEP | Bohrplan und Lagen-PDF (Fertigungszeichnung), IPC-D-356; IPC-2581 siehe H9 | mittel |
| **Fertigung: Gerber ansehen** | GerbView | Gerber werden nur gegengeprüft | fremde Gerber als Lagen in der 2D-Ansicht zeigen | mittel |
| **KiCad schreiben** | – | fehlt | `.kicad_pcb` und `.kicad_sch` schreiben: Weg zurück zu KiCad, kein Einsperren | mittel |
| **Bibliothek: Editoren** | Symbol- und Footprint-Editor zum Zeichnen | Erzeuger aus Pin-Tabelle bzw. Maßen | Footprint in der Skizze zeichnen (Abhängigkeiten gibt es schon), Symbol-Pins ziehen | groß |
| **Rechner** | Leiterbahnbreite, Via-Strom, Impedanz, E-Reihen, Spannungsteiler, Abstände nach Spannung | Leiterbahnbreite (IPC-2221) | Rechner als Seitenleiste, Ergebnis mit einem Klick als Regel übernehmen | klein – **fertig** |
| **Bedienung** | Tastenkürzel ändern, Auswahlfilter, Darstellungs-Vorlagen | feste Kürzel | Kürzel-Tabelle in den Einstellungen, Auswahlfilter als Knopfreihe | klein |
| **Varianten** | Bestückungsvarianten (KiCad 10) | fehlt | siehe F | mittel |

Reihenfolge: erst die kleinen Dinge, die täglich nützen (Sicherung, ERC, Nummerieren, Netzübersicht, Feldtabelle, Rechner, Prüfpunkte – erledigt), dann die Brücken zu KiCad (`.kicad_sch` lesen, KiCad schreiben), dann die großen Brocken (mehrere Blätter, Differenzpaare, Editoren).

#### H – vorgeschlagene Reihenfolge

1. ~~**Lagen wählen und ändern** (H1)~~ (fertig; offen: Lage je Leiterbahn per Taste wechseln)
2. **Schaltplan: Ziehen vom Pin, Verbinden per Tippen, Live-Fähnchen** (H2).
3. **Autorouter-Animation** (H4) – sichtbarer Gewinn, Grundlage für H3.
4. **Live-Brücke + Auftrags-Feld über MCP** (H3).
5. **Prüfungen: Spannungs-Domänen, Entkopplung, Anforderungen** (H5).
6. **Demo-Galerie** (H7) und **README mit Bildern** (H8) – laufend mit jedem Schritt.
7. **Simulations-Übersicht** (H6).
8. Aus H9: **Gehäuse aus der Platine** und **Lagenaufbau mit Impedanz** – nach Wunsch auch vorziehen.

## Reihenfolge der offenen Punkte (Vorschlag)

1. **H** Lagen, Schaltplan, Autorouter-Animation, Auftrags-Feld über MCP, neue Prüfungen (Reihenfolge siehe H)
2. **G** Bauteile an Maße binden, Gehäuse-Schnitt
3. **F** Stände vergleichen, Gehäuse-Abgleich; Layoutstücke zu den Bausteinen
4. Panel, Netzspannungs-Regeln, EasyEDA-Schaltplan

## Was bewusst nicht geplant ist

- Platinen über 6 Lagen mit Impedanzrechner, Rigid-Flex, Teamfunktionen – dafür bleibt Altium das richtige Werkzeug.
- Kostenpflichtige Schnittstellen (auch keine KI-API).
