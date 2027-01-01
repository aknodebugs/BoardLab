# BoardLab – Anleitung mit Bildern

Diese Seite wird aus der eingebauten Hilfe erzeugt (in der App: **F1** über jedem Bedienelement). Die Bilder stammen aus der laufenden App; die orangen Nummern gehören zur Legende unter dem Bild.

## Inhalt

**Einstieg:** [Überblick: so ist BoardLab aufgebaut](#t-start) · [Arbeitsmodi: weniger Schritte in der Leiste](#t-modes) · [Kopfleiste: Freigaben, vier Häkchen und Elektrik](#t-head-bar) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen](#t-claude-connect) · [Mit der KI gemeinsam arbeiten: Erlauben, Hinweis, Pause, Anhalten](#t-claude-live) · [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Mitdenken: Ergänzungen mit Nutzen und Kosten](#t-assistant-mitdenken) · [Lokales Modell einlernen](#t-assistant-tune) · [Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen](#t-assistant-wissen) · [Platine öffnen, neu beginnen, speichern](#t-open) · [Eigene Eingaben: was mit der Platine gespeichert wird](#t-inputs) · [Automatische Sicherung und Wiederherstellen](#t-backup) · [Updates: neue Versionen von GitHub](#t-update) · [Online-Abfragen ausschalten](#t-offline) · [Hilfe und Tutorials benutzen](#t-help) · [Befehlspalette (Strg+K)](#t-palette) · [Tastenkürzel](#t-shortcuts)

**EasyEDA:** [EasyEDA + BoardLab: so arbeiten sie zusammen](#t-easyeda) · [EasyEDA von Hand: prüfen, zeigen, nachbessern](#t-easyeda-hand) · [EasyEDA mit KI: Die KI entwirft, BoardLab prüft](#t-easyeda-ki) · [EasyEDA: Fragen und Probleme](#t-easyeda-fragen)

**Ansicht:** [Mehrere Platinen zusammenstecken](#t-system) · [3D-Ansicht](#t-view) · [Aussehen und Aufbau der Platine](#t-view-board) · [Beschriftung in der Ansicht: alle Texte in einer Liste](#t-view-labels) · [Echte 3D-Modelle automatisch zuordnen](#t-auto-models) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Gehäuse zum Drucken](#t-case)

**Schaltplan:** [Rechtsklick-Menü und geteilte Ansicht](#t-split-view) · [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Schaltplan ansehen, drucken und als PDF speichern](#t-sch-print) · [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltplan-Prüfung: Pin-Arten, Versorgung, offene Pins](#t-sch-erc) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names) · [Bezeichner neu nummerieren](#t-sch-number) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields) · [Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung](#t-sch-connect) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Vom Schaltplan auf die Platine](#t-sch-sync) · [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco)

**Layout:** [Layout: Überblick](#t-layout) · [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route) · [Leiterbahnbreite ändern, ganzen Pfad wählen, Einschnürung](#t-layout-width) · [Ansicht drehen und von unten ansehen](#t-layout-view) · [Fremde Bahnen wegschieben (Push-and-Shove)](#t-layout-shove) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open) · [Kupferflächen und Vias](#t-layout-pour) · [Sacklöcher und verdeckte Vias](#t-blind-vias) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [Ecken abrunden](#t-layout-fillet) · [Auf genaue Koordinaten setzen](#t-layout-coords) · [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Lagen und Anzeige](#t-layout-layers) · [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Abhängigkeiten](#t-sketch-constraints) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Bohrungen, Kupferflächen, Sperrbereiche](#t-sketch-features) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project) · [Regelprüfung im Layout](#t-layout-drc) · [Regeln und Netzklassen](#t-layout-rules) · [Strom je Leiterbahn](#t-layout-current) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc) · [Längenabgleich und Differenzpaare](#t-layout-length) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Prüfpunkte und Passermarken](#t-layout-testpoints) · [Hülse: Kupferdicke in Vias](#t-via-plating)

**Prüfen und Simulieren:** [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Geführte Prüfung mit einer KI](#t-guided-review) · [Layoutnote: wie gut ist die Platine gezeichnet?](#t-score-layout) · [Gutachten: Ist die Anordnung sinnvoll?](#t-layout-opinion) · [Kritik: die schlechtesten Stellen mit Nummern](#t-critique) · [Offene Punkte an die KI geben](#t-fix-brief) · [Auftrag und Annahmen: ist gebaut, was du wolltest?](#t-design-wish) · [Spannung an einem Netz eintragen](#t-net-volts) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Beschaltung, Auslastung und Energiepfad](#t-check-wiring) · [Belastungsprobe: hält die Platine an ihren Grenzen?](#t-stress-test) · [Chip für Chip: jeder Anschluss einzeln geprüft](#t-chip-review) · [Fertigung und Bestückung: was der Fertiger beanstanden würde](#t-check-dfm) · [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [ESP32-Pinregeln](#t-check-esp32) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics) · [Woher ein Wert kommt und was der Bereich bedeutet](#t-basis) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Messen: der Prüfstand](#t-measure) · [Prüfstand: Befunde, Vorschläge und Bericht](#t-bench-findings) · [Firmware: Sketch oder fertiges Programm auf der eigenen Schaltung](#t-firmware) · [Inbetriebnahme-Checkliste](#t-bringup) · [Datenblätter lesen und zitieren](#t-datasheets) · [Prüfungen: Soll gegen Ist](#t-expect) · [Untersuchen: Einschalten, Verlauf, Kennlinie, Streuung, Fehler](#t-circuit-sim) · [Warnungen freigeben](#t-waivers) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Verlustleistung: woher sie kommt und was fehlt](#t-losses) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Strom je Via](#t-current-vias) · [Wärme je Lage: Ober- und Unterseite, Innenlagen](#t-thermal-layers) · [EMV-Analyse](#t-emc) · [Wärme: Messung gegen Rechnung](#t-thermal-measure) · [Schaltregler: heiße Schleife](#t-hot-loop) · [Steckverbinder zwischen Platinen](#t-connector-mate)

**Bestellen:** [Für KiCad speichern: Platine und Regeln](#t-kicad-export) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Preisschätzung und günstigere Teile](#t-bom-price) · [Fertiger vergleichen (Preis-Richtwert)](#t-bom-compare) · [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Fertigungspaket prüfen: Passen die Dateien zur Platine?](#t-package-check) · [Freigabeseite: alles auf einen Blick, bevor es hinausgeht](#t-release-page) · [Interaktive Stückliste: von Hand bestücken](#t-bom-page) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle)

**Bibliothek:** [Bibliothek: Symbole, Footprints, Online-Teile](#t-library)

## Einstieg

<a id="t-start"></a>
### Überblick: so ist BoardLab aufgebaut

*Links die Arbeitsschritte in ihrer Reihenfolge und darunter der Assistent, in der Mitte die Platine, rechts die Einstellungen zum gewählten Schritt.*

BoardLab führt eine Platine von der Idee bis zur Bestellung: **Schaltplan** zeichnen, auf die **Platine** übernehmen, **verlegen**, **prüfen** und die **Fertigungsdaten** für JLCPCB erzeugen. Fertige Platinen aus KiCad, Altium, EAGLE, Fusion, EasyEDA, PADS oder P-CAD lassen sich genauso öffnen und prüfen. Über Ansicht, Layout und Schaltplan steht die **Kopfleiste** mit Freigaben, vier Häkchen und „Elektrik".

![Das Hauptfenster mit geladener Demo-Platine](img/start.jpg)
*Das Hauptfenster mit geladener Demo-Platine*

**1** Öffnen und Speichern, neuen Entwurf beginnen (Plus), Demo-Platine laden (Würfel), Bibliothek · **2** Schrittleiste: die Arbeitsschritte von oben nach unten, mit Stand unter jedem Namen · **3** Arbeitsfläche – hier die 3D-Ansicht · **4** Seitenleiste: gehört immer zum gewählten Schritt · **5** Hilfe (auch mit F1) · **6** Assistent: in Worten sagen, was gebaut oder geprüft werden soll

#### Die Schritte

Die Leiste links ist in drei Abschnitte geteilt. Unter jedem Namen steht der Stand – zum Beispiel die Zahl der Bauteile, der offenen Verbindungen oder der Befunde. Der Pfeil oben in der Leiste klappt sie zu einer schmalen Nummernspalte zusammen; in schmalen Fenstern (unter etwa 1180 Pixel) geschieht das von selbst.

Rechts neben dem Namen zeigt ein **Punkt** den Stand der Prüfungen: **grün** in Ordnung, **gelb** Warnung, **rot** Fehler, **Ring** noch offen (zum Beispiel noch nicht gerechnet). Fährst du mit der Maus darüber, steht der Grund im Tooltip. Die Punkte rechnen kurz nach jeder Änderung neu.

#### Seitenleiste, Hell und Dunkel

Das Symbol mit dem geteilten Rechteck oben rechts (oder **Strg+B**) blendet die rechte Seitenleiste aus, wenn die Platine mehr Platz braucht. Daneben wechselt das Sonnen-/Mondsymbol das Design: **System** (folgt dem Betriebssystem), **Hell** oder **Dunkel**. Die Platinenansichten (Layout, Schaltplan, 3D, Zeichnungen und Datenblattvorschau) folgen dem Design: In Hell sind Hintergrund, Druck, Hervorhebungen und Beschriftung abgedunkelt, damit sie auf hellem Grund gut lesbar sind; Kupfer, Lötstopplack und 3D-Bauteile behalten ihre Farben. Das Umschalten gilt sofort, auch bei „System“. Die Wahl steht auch in der Befehlspalette unter „Design“.

- **Entwurf** – **Schaltplan** (Bauteile setzen, verdrahten, auf die Platine übernehmen), **Layout** (platzieren, Leiterbahnen verlegen, Regelprüfung) **Ansicht** (die bestückte Platine in 3D) und **Gehäuse** (zum Drucken, mit Öffnungen).
- **Prüfen und simulieren** – **Prüfung** (alle Befunde in einer Liste), **Messen** (Prüfstand, Oszilloskop, Firmware), **Strom & Wärme** (Ströme, Verluste, Erwärmung) und **EMV**.
- **Fertigen** – **Stückliste & Export**: Bestellampel, Preis, Gerber, Stückliste und Bestückungsdaten.

> 💡 **Tipp:** F1 öffnet die Hilfe immer zu dem, worüber die Maus gerade steht oder was gerade ausgewählt ist. Unter „Tutorials" führt dich BoardLab Schritt für Schritt durch die App.

Siehe auch: [EasyEDA + BoardLab: so arbeiten sie zusammen](#t-easyeda) · [Kopfleiste: Freigaben, vier Häkchen und Elektrik](#t-head-bar) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Platine öffnen, neu beginnen, speichern](#t-open) · [Hilfe und Tutorials benutzen](#t-help) · [Tastenkürzel](#t-shortcuts)

<a id="t-modes"></a>
### Arbeitsmodi: weniger Schritte in der Leiste

*Oben in der linken Leiste wählst du, welche Schritte zu sehen sind.*

- **Prüfen & Bestellen**: Ansicht, Prüfung, Messen, Stückliste & Export. Für eine fertige Platine.
- **Entwickeln & Layout**: dazu Schaltplan, Layout, Gehäuse und Strom & Wärme.
- **Experte / Alles**: alle Schritte, auch EMV.

Ein Modus blendet nur aus. Am Projekt ändert sich nichts, und geprüft wird immer alles. Meldet ein ausgeblendeter Schritt einen **Fehler**, erscheint er trotzdem in der Leiste. Ein Sprung zu einer Stelle und die Suche (**Strg+K**) erreichen weiter jeden Schritt.

Die Nummern der Schritte bleiben in jedem Modus gleich. Die Auswahl merkt sich BoardLab auf diesem Rechner.

Siehe auch: [Kopfleiste: Freigaben, vier Häkchen und Elektrik](#t-head-bar) · [Befehlspalette (Strg+K)](#t-palette) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-head-bar"></a>
### Kopfleiste: Freigaben, vier Häkchen und Elektrik

*Die Zeile über der Platine zeigt, was freigegeben ist, was die Prüfungen sagen und ob die Leiterbahnen ihren Strom tragen.*

Die Zeile steht in jedem Schritt über der Arbeitsfläche. Sie zeigt nur den Stand. Ein Klick auf ein Häkchen oder **Elektrik** öffnet den Schritt **Prüfung** an der passenden Stelle. Die **Freigaben** öffnen eine Karte.

![Die Kopfleiste, rechts der Reiter „Elektrik" im Schritt Prüfung](img/head-bar.jpg)
*Die Kopfleiste, rechts der Reiter „Elektrik" im Schritt Prüfung*

**1** Freigaben · **2** Vier Häkchen, daneben der Knopf „Elektrik" · **3** Ströme und Differenzpaare; ein „?" heißt: Angabe fehlt

#### Vier Häkchen

- **Verbindungen**: offene Verbindungen und Kurzschlüsse.
- **Schaltung**: Schaltplan und typische Beschaltungsfehler.
- **Regeln**: Abstände, Leiterbahnen, Sperrbereiche, Netzspannung.
- **Fertigung**: Bohren, Fräsen, Lötstopp, Druck und Bestücken.

**Grün** heißt: alles geprüft, kein Befund. **Gelb** heißt Warnung, **Rot** heißt Fehler. Ein **Strich** heißt: kein Befund, aber mindestens eine Prüfung ist unvollständig, weil eine Angabe fehlt. Ein **leerer Kreis** heißt: noch nicht geprüft oder nichts zu prüfen. In der Prüfung springt ein Klick auf den Befund zur Stelle, **← Prüfung** in der Kopfleiste führt zurück.

#### Elektrik

Der Reiter zeigt je Netz Dauerstrom, Spannungsabfall und Erwärmung, dazu die Spannungen und die Differenzpaare mit ihrer Impedanz. Fehlt ein Strom, trägst du ihn direkt in der Zeile ein.

- **≤** vor einem Wert heißt Obergrenze: Gerechnet ist mit dem vollen Netzstrom in jedem Stück, bei gerechneten Leistungsflächen mit dem Strom je Stück. Den wirklichen Verlauf rechnet **Strom & Wärme**.
- Neben dem Strom steht seine Herkunft: am Netz eingetragen, aus Strom & Wärme, aus der Simulation oder aus der Netzklasse. Es gilt der größere Wert.
- Bei einer zu schmalen Bahn steht die nötige Breite dabei.
- „Nichts zu beheben" steht nur da, wenn jedes Netz und jedes Paar bewertet ist.

#### Freigaben

**Vorgabe**, **Schaltplan**, **Platzierung**, **Leiterbahnen** und **Fertigung** kannst du einzeln bestätigen. BoardLab merkt sich den Stand. Ändert sich daran später etwas, steht da, welches Bauteil, welches Netz oder welche Regel anders ist. Freigeben kannst nur du, der Assistent nicht. Eine Freigabe sperrt nichts, sie ist eine Gedächtnisstütze. Sie wird mit dem Projekt gespeichert.

| Taste | Wirkung |
|---|---|
| `Strg+Umschalt+E` | Elektrik |
| `Strg+Umschalt+F` | Freigaben |
| `Strg+Umschalt+1 bis 4` | Verbindungen, Schaltung, Regeln, Fertigung |

> ⚠️ **Achtung:** Ein grünes Häkchen gilt nur für das, was geprüft wird. Was die Prüfungen nicht sehen, steht unter „Nicht geprüft: was das heißt und was offen bleibt".

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Spannung an einem Netz eintragen](#t-net-volts) · [Strom je Leiterbahn](#t-layout-current) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle)

<a id="t-assistant"></a>
### Assistent: in Worten sagen, was gebaut werden soll

*Feld links unten. Von hier verbindest du deine KI (ChatGPT, Claude, Gemini, Copilot und andere), oder du chattest mit einer KI auf deinem Rechner. Ohne API-Schlüssel und ohne Abrechnung je Aufruf.*

Der Assistent sitzt links unter der Schrittleiste. Du schreibst, was du brauchst – „Baue eine Platine mit ESP32-S3, USB-C und 3,3-V-Regler", „Prüfe Schaltplan und Layout", „Verlege alle offenen Verbindungen" – und die KI erledigt es mit denselben Werkzeugen, die du auch von Hand bedienst. Jeder Schritt erscheint sofort in der App.

![Der Assistent, bereit für Aufträge](img/assistant.jpg)
*Der Assistent, bereit für Aufträge*

**1** Kopfzeile: grüner Punkt = bereit oder über MCP verbunden; „Neu" beginnt ein neues Gespräch, der Pfeil macht das Fenster groß · **2** Vorschläge zum Anklicken · **3** Eingabe: Enter sendet, Umschalt+Enter macht eine neue Zeile · **4** Wer antwortet: ein verbundenes Programm oder eine lokale KI, daneben das Modell · **5** Senden – während der Arbeit steht hier „Anhalten" · **6** Die Änderungen erscheinen hier, während die KI arbeitet

#### Zwei Wege

- **In deinem KI-Programm schreiben:** **KI verbinden (MCP) …** trägt BoardLab dort einmal ein. Danach schreibst du dort, und BoardLab arbeitet hier sichtbar mit. Ist das Programm verbunden, steht das im Feld.
- **Hier schreiben:** Unten auf **Lokal** umschalten, dann antwortet ein Modell auf deinem Rechner. Mit Claude geht der Chat hier nur, wenn das Programm **Claude Code** auf diesem Rechner schon mit deinem Abo angemeldet ist. BoardLab erkennt das von selbst, der Punkt neben „Assistent" wird grün.

#### Was kostet das?

Nichts extra. Lokale Modelle kosten nichts, ein verbundenes Programm benutzt dein Konto dort. Antwortet hier **Claude**, benutzt der Assistent **kein API-Konto**, sondern dein vorhandenes Claude-Abo. Die Nutzung zählt zu deinem Abo-Kontingent.

- BoardLab entfernt vor jedem Start alle API-Schlüssel aus der Umgebung des Programms.
- Meldet Claude Code trotzdem eine Abrechnung über einen API-Schlüssel, bricht BoardLab das Gespräch sofort ab.
- Ist Claude Code mit einem API-Konto statt mit dem Abo angemeldet, startet BoardLab gar kein Gespräch.

#### So arbeitet er

- Jeder Werkzeugaufruf steht als Zeile im Gespräch (grün = erledigt, rot = abgelehnt). Ein Klick darauf zeigt das Ergebnis.
- Jede Änderung ist **ein Rückgängig-Schritt**: mit **Strg+Z** nimmst du sie einzeln zurück.
- Du kannst währenddessen selbst weiterarbeiten – der Assistent sieht vor jedem Schritt den aktuellen Stand.
- Er kennt den offenen Schritt und das gewählte Bauteil. „Dreh das um 90°" genügt.
- Liegt eine Entscheidung bei dir (welche Variante, welcher Strom, darf etwas weg?), **fragt er nach**: Die Frage steht im Chat mit Antwortknöpfen, du kannst auch frei antworten.
- Vor riskanten Versuchen merkt er sich einen **Zwischenstand** und kann ihn zurückholen; **Alles prüfen** fasst Layout, Regelprüfung, Schaltplan und Entwurfsprüfung in einem Urteil zusammen.
- Er hat nur die BoardLab-Werkzeuge und startet keine Programme. Damit kann er Fertigungsdaten, Gehäuse und Projekte in **Dokumente/BoardLab** und in den Ordner des offenen Projekts schreiben und dort Platinen und PDF-Datenblätter lesen. Für andere Orte fragt BoardLab dich vorher. Fremde Dateien ersetzt er nicht von sich aus.
- Ins Internet geht nur die Abfrage von Bestand und Preisen, wenn er sie für die Schlussprüfung braucht. Dabei gehen nur die Bestellnummern an JLCPCB. Dein offenes Projekt speicherst weiter du mit **Strg+S**.

#### Auf dem Startbildschirm

Ohne geöffnetes Projekt steht auf dem Startbildschirm ein Feld **Bauen lassen**: Beschreibe die Platine in einem Satz, der Assistent legt Projekt, Schaltplan und Platine an. Ohne Claude Code und ohne lokales Modell öffnet sich mit deinem Text das Fenster **Neue Platine entwerfen**; das kommt ohne Sprachmodell aus.

> ⚠️ **Achtung:** Der Assistent nimmt dir Arbeit ab, nicht die Verantwortung: Pinbelegung, Bauteilwerte und Footprints vor der Bestellung mit dem Datenblatt abgleichen und **Prüfung** sowie **Regelprüfung** ansehen.

> 💡 **Tipp:** Ohne Internet oder ohne Abo: unten im Assistenten auf **Lokal** umschalten – dann rechnet ein Modell auf deinem eigenen Rechner (siehe „Lokale KI").

> 💡 **Tipp:** Wer lieber in seinem KI-Programm schreibt, verbindet es mit einem Klick (siehe „KI verbinden“). Die KI arbeitet dann ebenfalls hier im Fenster.

Siehe auch: [KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen](#t-claude-connect) · [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Überblick: so ist BoardLab aufgebaut](#t-start) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Leiterbahnen verlegen](#t-layout-route) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-claude-connect"></a>
### KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen

*Ein Klick trägt BoardLab in dein KI-Programm ein, egal von welchem Anbieter. Danach schreibst du dort, was du brauchst, BoardLab geht auf, und die KI arbeitet sichtbar darin.*

Auf dem Startbildschirm **KI verbinden (MCP) …**, bei offener Platine denselben Punkt im Assistenten oder **Strg+K** → „KI verbinden". Es gilt dein Konto bei dem Programm, einen API-Schlüssel verlangt BoardLab nicht. Node oder andere Zusatzprogramme brauchst du nicht.

#### So geht es

1. Bei deinem Programm auf **Verbinden** klicken, oder oben auf **Alle verbinden**. Unter **Was wird geändert?** steht vorher genau, was eingetragen wird.
2. Das Programm ganz beenden – manche laufen neben der Uhr weiter, dort mit Rechtsklick **Beenden** – und neu starten.
3. Dort schreiben: „Öffne in BoardLab die Beispielplatine demo und prüfe sie."

- BoardLab ändert nur den Eintrag „boardlab". Andere Server, eigene Angaben und Kommentare bleiben stehen. Die alte Datei wird vorher mit Datum daneben gesichert; ist sie beschädigt, ändert BoardLab nichts und nennt die Stelle.
- Unter dem Eintrag steht, ob sich das Programm schon gemeldet hat: „Wartet auf …“ oder „hat sich gemeldet, 15:04“. „verbunden“ steht erst da, wenn die Sitzung sicher aus diesem Eintrag kommt. Bei Einträgen früherer Fassungen hilft dafür „Eintrag ergänzen“.
- **Verbindung prüfen** startet genau den eingetragenen Befehl und nennt die Zahl der Werkzeuge.
- **Trennen** entfernt nur den Eintrag von BoardLab.
- Ein vorhandener anderer Eintrag „boardlab" wird angezeigt und nur nach einem Klick ersetzt.
- **Verbindung haltbar machen**: Ein Update beendet alle Teile von BoardLab, auch den, mit dem die KI arbeitet. Ein kleines Hilfsprogramm in deinem Benutzerordner hält die Verbindung und öffnet das Projekt danach wieder. Neue Verbindungen haben es von Anfang an; bei älteren fragt BoardLab einmal. Lässt Windows das Hilfsprogramm nicht zu, sagt BoardLab das – dann nach jedem Update das KI-Programm neu starten. Steht dort „Hilfsprogramm fehlt“, legt **Verbindung reparieren** es wieder hin.
- Was die KI ändert, wird nach jedem Schritt gesichert. Nach einem Absturz geht es dort weiter; aus einem beendeten Gespräch holt sie den Stand auf Wunsch zurück („öffne den letzten nicht gespeicherten Stand"). Aufgehoben wird er 14 Tage.
- Speichern darf die KI im Ordner der geöffneten Platine und in „Dokumente\BoardLab". Weitere Ordner gibst du bei dem Programm unter **Ordner und Eintrag** frei.

**Steht dein Programm nicht dabei:** **Auftrag an die KI kopieren** und dort in eine Unterhaltung einfügen. Die KI liest in ihrer eigenen Anleitung nach, zeigt dir die Änderung und trägt BoardLab nach deinem Ja selbst ein. **Nur den Eintrag** kopiert den Abschnitt zum Einfügen von Hand. Danach das Programm neu starten. Mit solchen Programmen ist BoardLab nicht erprobt.

#### Welche Programme

- **ChatGPT und Codex:** die ChatGPT-App für den Rechner, die Kommandozeile Codex und die Codex-Erweiterung im Editor. Alle drei lesen laut Anleitung von OpenAI dieselbe Datei.
- **Antigravity, Claude-Desktop-App, Claude Code, Gemini CLI.**
- **VS Code mit Copilot:** auch die Kommandozeile von Copilot.
- **Cursor.**
- **LM Studio:** Modelle auf deinem Rechner, ohne Konto. Das Modell muss Werkzeuge benutzen können und ein großes Kontextfenster haben. Für Ollama gibt es den Assistenten hier unter **Lokal**.

Erprobt ist BoardLab mit den Programmen von Claude und mit Antigravity. Bei den übrigen stehen Ort und Form des Eintrags so in der Anleitung des Herstellers (nachgelesen am 31.12.2026). Ob es klappt, siehst du an „hat sich gemeldet“.

**ChatGPT im Browser und am Handy** geht nicht: Dort kann kein Programm auf deinem Rechner gestartet werden. Es bräuchte eine Adresse im Internet, über die deine Platinendaten liefen. Das richtet BoardLab nicht ein.

#### Adresse statt Programmstart

Verlangt ein Programm eine Adresse (MCP über HTTP), schaltest du unten im Fenster **Adresse auf diesem Rechner** ein und kopierst den Eintrag. Von Haus aus ist sie aus. Sie gilt nur auf diesem Rechner, nur mit der Zugangskennung und nur, solange BoardLab offen ist. **Neue Adresse und Kennung** macht alte Einträge ungültig. Gib den Eintrag nicht weiter.

#### Was die KI damit kann

- Platinen in allen Formaten öffnen, die BoardLab liest, und sie als Bild ansehen: Lagen, Bezeichner, offene Verbindungen, mit Maßstab.
- Prüfen, rechnen, simulieren, verlegen und Fertigungsdaten schreiben.
- Deine Originaldateien bleiben unverändert. Änderungen landen erst beim Speichern in einer `.boardlab`-Datei. Hast du diese inzwischen in BoardLab gespeichert, überschreibt die KI sie nicht ungefragt. Umgekehrt fragt **Strg+S**, wenn die KI die offene Datei inzwischen gespeichert hat: als Kopie speichern, neu laden oder überschreiben.
- PDF-Datenblätter liest die KI nur aus freigegebenen Ordnern.
- Einen Arduino-Sketch auf der Schaltung prüfen: Pins gegen Netze, Fehler, serielle Ausgabe. Den Sketch in deinem Fenster liest die KI nicht, weil darin oft Zugangsdaten stehen; gib ihn im Gespräch oder als Datei. Auf den Controller überträgt sie nichts.
- Netzwerkpfade der Form `\\Rechner\Freigabe` öffnet es nicht. Als Laufwerk verbundene Ordner gehen.

> 💡 **Tipp:** Ist EasyEDA Pro installiert, arbeitet die KI auf Wunsch dort und prüft mit BoardLab. Wie das geht, steht unter „EasyEDA mit KI“.

#### Nur für die Claude-Desktop-App: Datei zum Doppelklicken

Die Datei `BoardLab-Claude-….mcpb` installiert die Claude-Desktop-App als Erweiterung, auch auf einem Rechner ohne BoardLab. Auf einem Rechner nur einen der beiden Wege benutzen, sonst erscheinen alle Werkzeuge doppelt.

Beginnt die KI ein Projekt und BoardLab ist zu, geht es von selbst auf. Ist dein Projekt schon offen, fragt die Leiste oben, ob sie daran mitarbeiten darf (siehe „Mit der KI gemeinsam arbeiten“).

> ⚠️ **Achtung:** Gerechnet wird auf deinem Rechner. Was die KI von einer Platine liest, wird aber wie jede Nachricht im Gespräch an ihren Anbieter übertragen. Nur Modelle auf deinem Rechner behalten alles hier.

Siehe auch: [EasyEDA mit KI: Die KI entwirft, BoardLab prüft](#t-easyeda-ki) · [Mit der KI gemeinsam arbeiten: Erlauben, Hinweis, Pause, Anhalten](#t-claude-live) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Überblick: so ist BoardLab aufgebaut](#t-start)

<a id="t-claude-live"></a>
### Mit der KI gemeinsam arbeiten: Erlauben, Hinweis, Pause, Anhalten

*Du schreibst in deinem KI-Programm, und die KI arbeitet an der Platine in diesem Fenster. Du siehst jeden Schritt und kannst gleichzeitig selbst ändern.*

Ist noch kein Projekt offen, legt die KI sofort los. Ist schon eines offen, fragt die Leiste oben: **Erlauben** lässt sie daran mitarbeiten, es also lesen, ändern und in seine Datei speichern. Möchte sie nur ein anderes Projekt öffnen, gilt das Ja einmal und nur dafür: Das offene Projekt liest und ändert sie damit nicht. Mit **Eigene Kopie** bleibt dein Projekt unberührt, und die KI arbeitet daneben. Ohne deinen Klick liest und ändert sie nichts. In der Leiste steht der Name des Programms, das gerade arbeitet.

- Jede Änderung der KI ist ein Schritt, den **Strg+Z** zurücknimmt.
- Bei langen Schritten siehst du die Platine wachsen. Das ist nur eine Anzeige: **Strg+S** speichert deinen Stand, und ein Klick oder eine Taste im Layout oder Schaltplan blendet sie aus.
- Änderst du etwas, während die KI rechnet, gilt deine Änderung. Sie rechnet dann mit deinem Stand noch einmal.
- Öffnest du ein anderes Projekt, hört die KI auf und fragt neu.
- Möchte die KI dein Projekt durch ein anderes ersetzen, fragt sie jedes Mal eigens, auch wenn sie schon mitarbeitet. Ein Projekt, das sie selbst angelegt oder geöffnet hat, ersetzt sie ohne Frage. Danach steht rechts oben **Zurückholen**.
- Speichert die KI, schreibt sie in die Datei dieses Projekts. **Strg+S** schreibt in dieselbe. **Strg+Z** holt eine Datei nicht zurück, darum hebt BoardLab vor ihrem ersten Speichern die Fassung davor auf. Du findest sie in der **Ablage** oben neben „Öffnen“ und auf der Startseite. Die zehn jüngsten bleiben. Lässt sie sich nicht aufheben, speichert die KI nicht.
- Sind mehrere Fenster offen, fragt die KI in dem, das du zuletzt benutzt hast.
- Schließt du das Fenster, arbeitet die KI mit dem letzten Stand als eigene Kopie weiter.
- Ist die Mitarbeit vorbei, schreibt die KI nicht mehr in deine Datei. Ihre Kopie bekommt beim Speichern einen neuen Namen.
- Wartet auf der Startseite noch nicht gespeicherte Arbeit, fragt die KI ebenfalls. Setzt sie ein anderes Projekt an die Stelle eines nicht gespeicherten, liegt das bisherige danach auf der Startseite zum Zurückholen bereit.

Die Erlaubnis gilt für dieses Projekt, bis du **Mitarbeit beenden** klickst, das Fenster schließt oder das Gespräch dort endet. Im KI-Programm genügt: „Arbeite an meiner offenen Platine“ oder, mit einem ausgewählten Bauteil, „Dreh dieses Bauteil“.

![Die KI baut eine Platine, das Fenster zeigt jeden Schritt](img/claude-live.jpg)
*Die KI baut eine Platine, das Fenster zeigt jeden Schritt*

**1** Welche KI arbeitet und was sie gerade tut · **2** Hinweis an die KI, Pause, Anhalten · **3** Die zehn Stufen: Haken heißt fertig, hervorgehoben ist die laufende

#### Stufen

Ein Entwurf aus einem Wunsch läuft durch zehn Stufen, von den Anforderungen bis zur Freigabe für die Fertigung. Arbeitet die KI an einer geöffneten Platine, fehlt die Leiste. Er kann auch zurückspringen, zum Beispiel wenn die Kritik eine neue Anordnung verlangt. In schmalen Fenstern steht nur der Name der laufenden Stufe da, die übrigen zeigt die Maus. Wächst die Platine, passt sich der Ausschnitt an.

#### Eingreifen

- **Hinweis an die KI**: eintippen und mit Enter senden. Sie liest ihn vor dem nächsten Schritt. Was du in Layout oder Schaltplan ausgewählt hast, geht mit. Öffnest du ein anderes Projekt, verschwindet das Feld, bis du die KI auch dort erlaubst.
- **Pause** lässt den laufenden Schritt zu Ende gehen und hält den nächsten an.
- **Anhalten** bricht sofort ab. Die Platine steht dann wie vor diesem Schritt. Eine Rückfrage, die dort gerade offen steht, wird zurückgezogen.
- Pause und Anhalten gelten, bis du **Fortsetzen** klickst, auch wenn die Verbindung dazwischen neu startet. Schließt du vorher das Fenster, kann dort niemand mehr fortsetzen: Die KI soll dich dann erst im Gespräch fragen, bevor sie weitermacht.

#### Nur zusehen

Arbeitet die KI an einer eigenen Kopie, erscheint ein Hinweis mit **Live ansehen**. Änderst du dabei selbst etwas oder klickst auf **Nicht mehr folgen**, gehört der gezeigte Stand dir. Die KI übernimmt deine Änderung dann nicht.

> ⚠️ **Achtung:** Der gezeigte Stand ist erst in einer Datei, wenn die KI oder du ihn speicherst. Endet die Sitzung vorher, bietet BoardLab **Stand speichern** an.

> 💡 **Tipp:** Fenster und Verbindung brauchen beide die neue Fassung, sonst kann das Fenster nur zusehen. Mit haltbarer Verbindung geht das von selbst, sonst nach einem Update das KI-Programm neu starten.

Siehe auch: [KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen](#t-claude-connect) · [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict)

<a id="t-assistant-local"></a>
### Lokale KI: Assistent ohne Internet

*Der Assistent läuft auf Wunsch ganz auf deinem Rechner – im Flugzeug, ohne Anmeldung, ohne Kosten. BoardLab prüft die Grafikkarte, schlägt ein passendes Modell vor und richtet alles mit einem Klick ein.*

Unten im Assistenten schaltest du auf **Lokal** um; daneben steht der Weg über ein verbundenes KI-Programm. Lokal rechnet ein freies Sprachmodell auf deiner Grafikkarte; Projekte und Gespräche verlassen den Rechner nicht. Die Werkzeuge sind dieselben, jede Änderung bleibt ein Rückgängig-Schritt.

![Einrichten: Rechner prüfen, Modell wählen, installieren](img/assistant-local.jpg)
*Einrichten: Rechner prüfen, Modell wählen, installieren*

**1** Was BoardLab über deinen Rechner weiß: Grafikkarte mit Grafikspeicher, Arbeitsspeicher, freier Platz, ob Ollama schon läuft · **2** Modelle von groß nach klein. „Empfohlen" ist das größte, das ganz auf deine Grafikkarte passt; „vorhanden" ist schon geladen · **3** Ein Klick installiert Ollama (falls nötig), lädt das Modell und misst die Geschwindigkeit · **4** Umschalter auf Lokal

#### Einmal einrichten

1. Im Assistenten auf **Lokal** umschalten und **Rechner prüfen und einrichten …** anklicken (oder in der Modellauswahl **Weiteres Modell einrichten …**).
2. Das empfohlene Modell ist schon gewählt. Auf **… installieren** klicken.
3. BoardLab lädt das Programm **Ollama** von ollama.com, prüft dessen Signatur, installiert es ohne Administratorrechte und lädt das Modell. Der Balken zeigt den Fortschritt; **Abbrechen** hält an.
4. Zum Schluss rechnet das Modell einen kurzen Test und meldet, wie schnell es antwortet. **Loslegen** – fertig.

Für die Einrichtung braucht es einmal Internet (das Modell ist 2,5 bis 14 GB groß). Danach geht alles offline.

![Ein Auftrag an das lokale Modell](img/assistant-local-chat.jpg)
*Ein Auftrag an das lokale Modell*

**1** „Lokal" ist gewählt · **2** Werkzeugaufrufe – grün heißt erledigt · **3** Gewähltes Modell. Es rechnet auf deinem Rechner, nichts geht ins Internet

#### Welches Modell?

- **gpt-oss 20B** (ab 16 GB Grafikspeicher): ruft Werkzeuge am zuverlässigsten auf.
- **Qwen3 14B** (ab 12 GB): gutes Deutsch, folgt Anweisungen.
- **Qwen3 8B** (ab 8 GB): für Laptops mit Grafikkarte.
- **Qwen3 4B**: läuft fast überall, für einfache Aufträge.
- Auf dem Mac mit Apple-Chip zählt der gemeinsame Speicher; ohne Grafikkarte rechnet der Prozessor – das geht, ist aber langsam.

#### Andere Programme

Statt Ollama findet BoardLab auch **LM Studio**, **llama.cpp** und **Jan**, wenn sie mit eingeschaltetem Server laufen. Deren Modelle stehen dann ebenfalls in der Auswahl.

> 💡 **Tipp:** Lokale Modelle sind langsamer und ungenauer als die großen Modelle im Internet. Kurze, klare Aufträge klappen am besten: „Gib dem Netz GND die Farbe Blau", „Verlege alle offenen Verbindungen", „Wie viele Pads hat +3V3?". Für ganze Entwürfe lieber eines der großen verbinden.

> ⚠️ **Achtung:** Ein lokales Modell kann sich leichter irren. Ergebnisse wie immer mit **Prüfung** und **Regelprüfung** kontrollieren.

Siehe auch: [Lokales Modell einlernen](#t-assistant-tune) · [Wissen des Assistenten: Fachwissen, eigene Unterlagen, anlernen](#t-assistant-wissen) · [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Überblick: so ist BoardLab aufgebaut](#t-start)

<a id="t-assistant-entwurf"></a>
### Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten

*Du beschreibst in eigenen Worten, was die Platine können soll. Der Assistent fragt nach, plant, baut Schaltplan und Platine, verlegt, bewertet sich selbst, verbessert in Runden und legt am Ende geprüfte Fertigungsdaten mit Bericht ab.*

Im Assistenten öffnet **Neue Platine entwerfen …** (oder das Platinen-Symbol oben im Assistenten) das Entwurfsfenster. Das geht mit einem lokalen Modell und mit Claude Code; ohne Sprachmodell liest BoardLab den Auftrag nach Stichworten und fragt mehr nach.

1. Auftrag eintippen, z. B. „ESP32 mit CAN und 2 Relais, 24 V Versorgung“, oder ein Beispiel anklicken.
2. **Entwerfen.** Fehlt etwas Wichtiges (z. B. die Versorgung), fragt der Assistent nach. Dabei steht, warum er fragt und was jede Antwort bewirkt; sein Vorschlag ist markiert. Antwort anklicken oder selbst schreiben.
3. **Mitdenken:** Er schlägt Ergänzungen vor, die zum Auftrag passen – Eingangsschutz, Busschutz, Taster, Testpunkte … – jede mit Nutzen und Mehrkosten. Anhaken, was du willst, und **Übernehmen** (siehe „Mitdenken: Ergänzungen mit Nutzen und Kosten“).
4. Vor dem Bauen zeigt er den Plan: Bausteine, Größe, Lagen, seine **Annahmen** und was er nicht umsetzt. Stimmt etwas nicht, unten eintragen, was anders sein soll. **So bauen** gibt den Plan frei und bestätigt die Annahmen.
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

#### Selbstbewertung: Urteil, Layoutnote und Auftrag

![Fertig: Urteil, Layoutnote, Abdeckung des Auftrags, Fertigungsdaten – hier ein Lauf ohne Sprachmodell, bei dem das gewünschte Ethernet im Baukasten fehlt](img/assistant-entwurf.jpg)
*Fertig: Urteil, Layoutnote, Abdeckung des Auftrags, Fertigungsdaten – hier ein Lauf ohne Sprachmodell, bei dem das gewünschte Ethernet im Baukasten fehlt*

**1** Die Phasen – darunter je eine Zeile, was herauskam. Rot bei den Fertigungsdaten heißt: Die Dateien sind geschrieben, die Bestellampel meldet aber noch etwas, das vor dem Bestellen zu klären ist · **2** Gesamturteil und Layoutnote (0–100) · **3** Die Teilnoten: Versorgung, Stützkondensatoren, Differenzpaare, Rückstrom, Leitungsführung, Anordnung · **4** Auftrag abgedeckt: 8 von 9 – darunter, was nicht umgesetzt ist; „umgesetzt“ klappt den Rest auf · **5** Ergebnis in einem Satz: Layout bestellfertig, Auftrag nur teilweise umgesetzt. Mit Sprachmodell steht darüber dessen Einschätzung · **6** Ordner mit Gerber-ZIP, Projekt und Bericht

- **Harte Sperren:** offene Verbindungen, Kurzschlüsse, Fehler der Regelprüfung, falsche Pinbelegung, Netzlistenfehler und alles, was die Fertigung ablehnt. Ist eine verletzt, ist der Entwurf nie „bestellfertig“.
- **Layoutnote** (0–100) misst nur das Layout: Versorgung, Stützkondensatoren, Differenzpaare, Rückstrom, Leitungsführung und Anordnung. Eingestellt ist sie an von Menschen gezeichneten Platinen; deren Mitte liegt bei etwa 65 bis 70 Punkten. Was sich nicht messen lässt, zählt nicht mit und steht als „nicht geprüft“ da. Ob die Platine tut, was du beschrieben hast, zeigt daneben **Auftrag abgedeckt: x von y** mit der Liste, was umgesetzt ist und was nicht.
- **Bestellfertig** heißt: keine Sperre, mindestens 75 Punkte, kein Teil unter 45, der Auftrag ist vollständig abgedeckt und jedes Teil hat eine Bestellnummer. Sonst heißt es „fast fertig“ oder „nicht fertig“, mit den wichtigsten Punkten zum Nachbessern. Dasselbe Urteil steht in der **Prüfung** und über der Bestellampel.
- **Verbessern:** Fehlt etwas, probiert der Assistent andere Abstände und Anordnungen und fragt bei Bedarf, ob 4 Lagen in Ordnung sind. Behalten wird die beste Runde.
- Bei 4 Lagen liegt GND auf beiden Innenlagen, die Signale außen; Strompfade bleiben auf den dickeren Außenlagen.

![Das Ergebnis im Layout – jeder Schritt ist mit Strg+Z rückgängig zu machen](img/assistant-entwurf-board.jpg)
*Das Ergebnis im Layout – jeder Schritt ist mit Strg+Z rückgängig zu machen*

#### Was der Entwurf baut – und was er meldet

- **Controller:** ESP32-S3, ESP32-C3, ESP32-C6 (auch Zigbee und Thread), ESP32 (WROOM-32E), ESP8266, Raspberry Pi Pico/Pico W, RP2040 als einzelner Chip, ATmega328P, STM32F103, STM32G431 oder eine reine Versorgungsplatine ohne Controller (z. B. „5-V-Regler von 12 V“).
- **Versorgung:** USB-C, 5 bis 30 V Gleichspannung mit Verpolschutz oder eine Li-Ion-Zelle mit Laderegler; daraus 3,3 V und 5 V.
- **Lasten:** Ausgänge gegen Masse oder Plus, auch als PWM-Dimmer, Relais auf der Platine (Kleinspannung bis 30 V, bis 7 A), bis zu vier DC-Motoren, Datenleitung für LED-Streifen.
- **Signale und Fühler:** CAN, RS-485, I²C-Stecker, USB-Seriell-Wandler, Klima- und Lagesensor, OLED-Anschluss, microSD-Karte, Anschluss für ein RC522-Lesemodul, Strommessung, Taster, Optokoppler-Eingänge.
- **Kleine Drohne:** Die Platine kann selbst der Rahmen sein, mit Armen und Motorhaltern. Die Flugsteuerung ist Sache der Firmware.
- **Meldet statt still zu bauen:** Netzspannung, Ethernet, LoRa, GPS, Solar, E-Paper und andere Displays als OLED mit I²C, Lautsprecher, Schrittmotoren und bürstenlose Motoren, andere Mikrocontroller (RP2350, ATtiny, übrige STM32 …), Aufsteckplatinen und andere Punkte, die der Baukasten nicht kann. Der Entwurf hält dann an: **Anforderung ändern …**, **Abbrechen** oder **Ohne das weiterbauen** – der Punkt steht danach als „nicht umgesetzt“ im Bericht.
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
- `Bericht.md` – Anforderungen, Auftragserfüllung, Architektur mit Begründung, GPIO-Belegung, Layoutnote, Runden und Einschätzung

> ⚠️ **Achtung:** Bestellt wird nichts. Pinbelegung, Footprints und Werte vor der Fertigung gegen die Datenblätter prüfen. Der Entwurf nutzt nur die Bausteine aus BoardLab – Netzspannung und Funkzulassung gehören nicht dazu.

> 💡 **Tipp:** Das geöffnete Projekt wird ersetzt. Mit Strg+Z holst du es zurück. Schließen während des Entwurfs lässt ihn im Hintergrund weiterlaufen; eine Leiste im Assistenten zeigt den Stand.

Siehe auch: [Mitdenken: Ergänzungen mit Nutzen und Kosten](#t-assistant-mitdenken) · [Auftrag und Annahmen: ist gebaut, was du wolltest?](#t-design-wish) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant) · [Lokale KI: Assistent ohne Internet](#t-assistant-local) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab)

<a id="t-assistant-mitdenken"></a>
### Mitdenken: Ergänzungen mit Nutzen und Kosten

*Nach dem Klären der Anforderungen schlägt der Entwurf Ergänzungen vor, an die man leicht nicht denkt – jede mit Begründung, Nutzen, „wann weglassen“ und Mehrkosten je Platine. Du hakst an, was gebaut wird.*

**Was du nennst, wird so gelesen:** „Autobatterie“ und „Bleiakku“ ohne Zahl gelten als 12 V Blei (10,5–14,7 V), „3 AA“ als drei Batterien in Reihe; beide kommen an die Klemme, nie an einen Lader. Steht nur „Batterie“ da, fragt BoardLab nach der Art. Der Lader im Baukasten passt nur zu Li-Ion und LiPo (4,2 V): Bei **LiFePO4** hält der Entwurf an, und ohne diesen Punkt entsteht die Platine ohne Lader und Akkustecker. Nennt der Wunsch keine Aufgabe, kommt zuerst die Frage „Was soll die Platine tun?“.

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

Bei jeder Frage sucht BoardLab die passenden Abschnitte heraus und legt sie dem Modell vor. So kann auch ein kleines lokales Modell schwierige Fachfragen beantworten oder ein ganzes Projekt verstehen, das du schilderst. Der Assistent mit Claude nutzt dieselbe Wissensbasis über das Werkzeug „search_knowledge“.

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
- Zwei BoardLab-Fenster teilen sich die Wissensbasis: Was eines dazulernt, geht im anderen nicht verloren.

#### Eigene Unterlagen und Korrekturen

- **Eigene Unterlagen:** Text einfügen oder Dateien hinzufügen (PDF-Datenblätter, TXT, Markdown). Lange Texte werden in Abschnitte geteilt. Der Assistent sagt dazu, dass es deine Unterlage ist.
- **Korrigieren und merken …** unter der letzten Antwort: Schreib, was richtig ist. Die Korrektur hat bei ähnlichen Fragen künftig Vorrang, egal welches Modell hier antwortet.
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

*KiCad, Altium, EAGLE, Fusion, EasyEDA, PADS, P-CAD und BoardLab-Projekte öffnen – per Knopf oder durch Hineinziehen der Datei.*

1. **Öffnen…** wählen oder die Datei ins Fenster ziehen.
2. Die Platine erscheint in 3D im Schritt „Ansicht". Hinweise aus dem Einlesen stehen oben im Schritt „Ansicht" und unter „Prüfung", gegliedert in „Wichtig", „Bitte beachten" und „Zur Kenntnis".
3. Liegen mehrere Platinen in einer Datei, fragt BoardLab, welche geöffnet werden soll. Pfeiltasten wählen, Enter öffnet.
4. Große Dateien liest BoardLab im Hintergrund. **Abbrechen** oder Esc beendet das Lesen, die bisherige Platine bleibt offen.
5. **Neu** beginnt einen leeren Entwurf mit Schaltplan und einer Platine von 80 × 60 mm.
6. Gespeichert wird mit **Strg+S**, **Speichern** oben in der Kopfzeile oder „Projekt speichern" im Schaltplan und im Layout – als eine Datei `.boardlab` mit Schaltplan und Platine.

#### Beispielplatinen

**Demo-Platinen** oben in der Kopfzeile zeigt fertige Entwürfe zum Ausprobieren, vom kleinen WLAN-Sensorknoten bis zur Industriesteuerung mit Ethernet, Relais und getrennten Eingängen. Ein Klick öffnet sie mit Schaltplan und Platine, ein weiterer wechselt zur nächsten. Geänderte Beispiele speicherst du wie jedes Projekt, das Original bleibt erhalten. Auch über **Strg+K** zu finden: „Beispiel öffnen". Eine verbundene KI öffnet sie mit „Öffne die Beispielplatine Industriesteuerung".

> 💡 **Tipp:** Alle Beispiele sind am Rechner geprüft, aber nie gebaut worden. Vor einer Bestellung die Pinbelegungen mit den Datenblättern vergleichen.

#### Speichern und Speichern unter

- Ist das Projekt aus einer `.boardlab`-Datei geöffnet oder schon einmal gespeichert, schreibt **Strg+S** ohne Nachfrage in genau diese Datei. Der Tooltip von **Speichern** zeigt, wohin.
- Eine eingelesene Platine aus einem anderen Programm, ein neuer Entwurf und die Demo fragen beim ersten Speichern nach Ort und Namen.
- **Speichern unter …** (**Strg+Umschalt+S**) fragt immer – für eine Kopie oder einen neuen Stand. Danach speichert Strg+S in die neue Datei.
- Gespeichert wird sicher: erst vollständig daneben schreiben und auf den Datenträger zwingen, dann tauschen. Bricht Netz oder Strom mittendrin ab, bleibt die alte Datei heil; liegengebliebene Zwischendateien räumt das nächste Speichern weg.
- Dauert das Schreiben (Netzlaufwerk), steht neben Speichern **Speichert …**; ein weiteres Strg+S wird vorgemerkt und danach nachgeholt. Hängt das Laufwerk, sichert **Speichern unter …** sofort an einen anderen Ort.
- Ersetzt der Assistent das Projekt durch ein neues, gehört die bisherige Datei nicht mehr dazu – Strg+S fragt dann nach dem Ort. Strg+Z zurück zum alten Projekt stellt auch dessen Datei wieder her.

#### Projekt auf dem Netzlaufwerk

Neben einem geöffneten Projekt legt BoardLab eine kleine Sperrdatei `.~<Name>.boardlab.lock` an und löscht sie beim Schließen wieder. Öffnet jemand die Datei ein zweites Mal – auf einem anderen Rechner oder in einem zweiten BoardLab-Fenster –, erscheint unten ein Hinweis: seit wann, auf welchem Rechner und von wem sie schon geöffnet ist. Wer zuletzt speichert, überschreibt den Stand des anderen. Darum fragt Strg+S dort einmal nach; **Speichern unter …** legt stattdessen eine eigene Datei an und schlägt dafür den bisherigen Namen mit „(Kopie)“ vor. Ist das gewählte Ziel selbst anderswo geöffnet, fragt BoardLab vor dem Überschreiben. Ersetzt du den Stand eines anderen, hebt BoardLab dessen Fassung vorher in der **Ablage** auf. Eine fremde Sperre löscht BoardLab nie.

![Dasselbe Projekt ist schon auf einem anderen Rechner geöffnet](img/open-lock.jpg)
*Dasselbe Projekt ist schon auf einem anderen Rechner geöffnet*

**1** Der Hinweis: seit wann, auf welchem Rechner und von wem die Datei geöffnet ist · **2** Speichern unter … legt den eigenen Stand als neue Datei ab · **3** Ausblenden schließt nur den Hinweis – die Sperre bleibt · **4** Solange die Sperre besteht, steht es auch hier; ein Klick holt den Hinweis zurück

> 💡 **Tipp:** Solange das Projekt offen ist, frischt BoardLab seine Sperre bei jedem Speichern und etwa stündlich auf. Bleibt eine Sperre liegen (z. B. nach einem Absturz), übernimmt BoardLab sie von selbst: auf demselben Rechner sofort, von einem anderen Rechner aus erst nach 24 Stunden ohne Lebenszeichen – bis dahin erscheint dort weiter der Hinweis. Ist der Ordner schreibgeschützt, entfällt die Sperre still – Öffnen und Speichern gehen trotzdem.

#### Lesbare Formate

- **KiCad** `.kicad_pcb` bis KiCad 10. Die `.kicad_pro` mit gleichem Namen daneben wird mitgelesen: Entwurfsregeln und Netzklassen.
- **Altium Designer** `.PcbDoc`
- **EAGLE** `.brd` ab Version 6 und **Fusion Electronics** `.fbrd`
- **EasyEDA Pro** `.epro2`, `.epro`, `.epru`, `.eprj3`, `.eprj2`, `.eprj` und `.epcb2`, mit Schaltplan, soweit enthalten
- **EasyEDA Standard** `.json`
- **PADS** Layout als Textdatei `.asc`. In PADS: Datei → Exportieren, Format ASCII, alle Abschnitte ankreuzen.
- **P-CAD** als Textdatei `.pcb`. In P-CAD: Speichern unter, Typ ASCII.
- **Zip-Archiv** mit einer dieser Platinen, bis 800 MB ausgepackt. RAR und 7z vorher entpacken.
- **BoardLab-Projekt** `.boardlab`

#### Was je Format zu beachten ist

- **EAGLE** speichert bei Kupferflächen nur Umriss und Regeln. BoardLab füllt sie selbst, am Rand können Feinheiten abweichen. Dateien vor Version 6 erst in EAGLE oder Fusion neu speichern.
- **EAGLE und PADS**: Stehen Kupferdicke oder Lagenaufbau noch auf den Vorgabewerten, nimmt BoardLab übliche Werte an und sagt es. Die echten Werte gehören in den Lagen-Dialog.
- **PADS**: Regeln zwischen zwei Netzklassen gelten nur beim Füllen. Die Regelprüfung kennt sie nicht, ein Hinweis nennt sie. Eine PADS-Netzliste endet auch auf `.asc`, enthält aber keine Platine.
- **Altium**: „Nicht bestücken" steht in den Varianten des Projekts und fehlt darum. Regeln nur zwischen zwei Netzklassen stehen als Hinweis da und werden nicht geprüft.
- **Zu große oder beschädigte Dateien** meldet BoardLab, statt sie still mit weniger Bauteilen zu öffnen.
- **Nutzen aus mehreren Platinen**: Übernommen wird der Umriss einer Platine. Der Hinweis nennt, wie viele Bauteile daneben liegen. Stückliste und Preise zählen sie mit. Besser die einzelne Platine öffnen.

In KiCad, Altium, EAGLE, EasyEDA Pro, PADS oder P-CAD **gesperrte Bauteile** bleiben in BoardLab festgesetzt: Der Assistent und das automatische Anordnen verschieben sie nicht. Mit der Maus lassen sie sich weiter bewegen. In der KiCad-Ausgabe steht die Sperre wieder.

> ⚠️ **Achtung:** Der **kleinste Abstand** aus EAGLE-, PADS- und P-CAD-Dateien gilt für Leiterbahnen, Vias und Durchsteckpads. Erlaubt die Datei zwischen SMD-Pads weniger, prüft BoardLab dort strenger und sagt es im Hinweis.

> ⚠️ **Achtung:** Eine eingelesene Platine wird nie in ihrer Ursprungsdatei verändert. Änderungen landen nur im BoardLab-Projekt.

#### Schaltplan aus EasyEDA Pro

Projekte aus EasyEDA Pro bringen ihren Schaltplan mit: Bauteile mit ihrer Symbolzeichnung, Pins mit Nummer und Name, Drähte, Netznamen, Netzports, Versorgungs- und Massesymbole, „nicht angeschlossen“-Marken und die Felder Wert, LCSC-Nummer, Hersteller-Teilenummer, Footprint und „nicht bestücken“. Mehrere Blätter liegen nebeneinander, jedes mit Rahmen und Namen; freie Texte erscheinen als Notiz. Enthält das Projekt nur einen Schaltplan, öffnet BoardLab ihn mit leerer Platine.

- Nach dem Einlesen vergleicht BoardLab die Netze des Schaltplans Pin für Pin mit den Pads der Platine. Das Ergebnis steht unter „Prüfung“ in den Hinweisen („Abgleich Schaltplan ↔ Platine“): stimmen alle Pins oder welches Pad in einem anderen Netz liegt. Eine Abweichung heißt meist, dass die Platine in EasyEDA nicht mehr aus dem aktuellen Schaltplan aktualisiert wurde.
- Netznamen, die EasyEDA selbst vergibt (`$1N34`), zählen nicht als Abweichung – nur die Verbindungen.
- Was BoardLab nicht übernimmt (Busse als Grafik, Zeichnungen und Grafik auf dem Blatt), steht mit Anzahl in den Hinweisen; Busverbindungen selbst laufen über die Netznamen und bleiben erhalten.
- Mit Schaltplan gelten dessen Pinnamen: Die Polung von Dioden und LEDs (A/K, A/C) nehmen Simulation, Spannungsverfolgung und Inbetriebnahme aus dem Schaltplan statt aus der Annahme „Pad 1 = Kathode“ – die stimmt bei EasyEDA-Bauteilen nicht immer.

> 💡 **Tipp:** Die Arbeitsdatei `.eprj2` öffnet BoardLab auch, während EasyEDA läuft. Geöffnet wird der in EasyEDA gewählte Speicherstand. Gibt es neuere, steht das in den Hinweisen. Lässt sich eine Datei nicht lesen, in EasyEDA eine `.epro2` exportieren.

- Drähte an einem Bus ohne eigenen Netznamen sind nicht verbunden. Sie werden mit ihrer Anzahl genannt.
- Bauteilwerte stehen so da, wie sie am Bauteil eingetragen sind, nicht wie in der Bibliothek.

Siehe auch: [Eigene Eingaben: was mit der Platine gespeichert wird](#t-inputs) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names) · [Für KiCad speichern: Platine und Regeln](#t-kicad-export) · [3D-Ansicht](#t-view) · [Automatische Sicherung und Wiederherstellen](#t-backup)

<a id="t-inputs"></a>
### Eigene Eingaben: was mit der Platine gespeichert wird

*Leistungen, Ströme, Kühlkörper und Schalterstellungen gehören zum Inhalt der Platine, nicht zu ihrem Dateinamen.*

Manche Angaben stehen nicht in einer Platinendatei: wie viel Watt ein Bauteil verheizt, wo der Strom herkommt, welcher Kühlkörper sitzt. BoardLab merkt sich diese Eingaben auf diesem Rechner und schreibt sie in die Projektdatei `.boardlab`.

- Erkannt wird die Platine an ihren Bauteilen (Bezeichner, Wert, Bauform) und Netznamen. Zwei verschiedene Dateien mit dem Namen `main.kicad_pcb` vererben sich also keine Werte.
- Verschieben und Verlegen ändern die Zuordnung nicht. Auch eine umbenannte Datei findet ihre Eingaben wieder.
- Gespeichert werden Leistungen und Ströme für **Typische Last** und **Volllast**, Kühlkörper und die Einstellungen aus dem Schritt Messen.
- Gibt es auf dem Rechner und in der Projektdatei verschiedene Stände, gilt der jüngere.
- Sind mehrere BoardLab-Fenster offen, kennen alle dieselben Eingaben.
- Werte aus älteren Versionen hingen nur am Namen. BoardLab übernimmt sie einmal und bittet dich, sie zu prüfen.

> ⚠️ **Achtung:** Der **Quelltext der Firmware** bleibt auf diesem Rechner, weil dort oft Zugangsdaten stehen (WLAN, Passwörter). In die Projektdatei kommt er nur, wenn du das bei der Firmware mit dem Haken erlaubst.

Siehe auch: [Platine öffnen, neu beginnen, speichern](#t-open) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Messen: der Prüfstand](#t-measure) · [Firmware: Sketch oder fertiges Programm auf der eigenen Schaltung](#t-firmware)

<a id="t-backup"></a>
### Automatische Sicherung und Wiederherstellen

*BoardLab sichert ungespeicherte Arbeit im Hintergrund. Nach einem Absturz oder „Nicht speichern“ holst du den letzten Stand zurück.*

Sobald du etwas änderst, erscheint neben dem Projektnamen ein **oranger Punkt**: es gibt ungespeicherte Änderungen. Kurz nach jeder Änderung legt BoardLab den Stand als Sicherung ab. Du musst dafür nichts tun. Geht das einmal nicht, steht rechts oben eine Meldung, bis es wieder klappt.

![Startbildschirm nach einem Absturz](img/backup.jpg)
*Startbildschirm nach einem Absturz*

**1** Die Sicherung mit Projektname und Zeitpunkt · **2** Wiederherstellen öffnet den Stand – er gilt weiter als ungespeichert, bis du speicherst · **3** Verwerfen löscht die Sicherung

1. BoardLab starten. Gibt es eine Sicherung, steht sie oben auf dem Startbildschirm.
2. **Wiederherstellen** öffnet Schaltplan und Platine so, wie sie zuletzt waren.
3. Mit **Strg+S** als `.boardlab` speichern. Der Punkt verschwindet, die Sicherung wird gelöscht.

- Es gibt **eine** Sicherung für das zuletzt geänderte Projekt. Dazu kommt ein eigener Platz für ein **beiseitegelegtes** Projekt: Startest du ein Tutorial mit ungespeicherten Änderungen, liegt dein Projekt dort, bis das Tutorial endet – Änderungen an der Demo und das Speichern berühren es nicht. Stürzt BoardLab vorher ab, steht es als „Beiseitegelegtes Projekt“ auf dem Startbildschirm. Setzt eine KI ein anderes Projekt an die Stelle eines nicht gespeicherten, bleibt das bisherige ebenfalls dort, bis du es zurückholst oder verwirfst. Von Projekten, an denen nur eine KI gearbeitet hat, bleiben die fünf jüngsten; fällt eines weg, sagt BoardLab es. An alles kommst du auch bei offenem Projekt: **Ablage** oben neben „Öffnen“ oder mit **Strg+K**. Dort steht auch **Projekt schließen**. Lässt sich ein nicht gespeichertes Projekt nicht beiseitelegen, ersetzt die KI es nicht.
- Öffnest du etwas Neues oder schließt du BoardLab, während Änderungen noch nicht gespeichert sind, fragt es: speichern, nicht speichern oder abbrechen. Läuft gerade noch ein Speichern, wartet BoardLab darauf. Antwortet das Laufwerk nicht, sagt BoardLab es nach ein paar Sekunden: Dann kannst du weiter warten, den Stand in die Ablage legen oder abbrechen. Auch bei **Nicht speichern** liegt der Stand danach in der Ablage; die zehn jüngsten davon bleiben.
- Du kannst BoardLab mehrfach öffnen: Jedes Fenster hat seine **eigene** Sicherung. Schließt oder stürzt eines ab, findet der nächste Start seinen Stand.
- Stürzt die Oberfläche ab, fragt BoardLab: **Oberfläche neu starten** lädt das Fenster neu, danach steht die Sicherung auf dem Startbildschirm. Von selbst startet nichts neu.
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

<a id="t-offline"></a>
### Online-Abfragen ausschalten

*Ein Schalter, mit dem BoardLab selbst nichts mehr ins Internet schickt, zum Beispiel für vertrauliche Projekte.*

1. Oben rechts auf die Versionsnummer klicken.
2. **Online-Abfragen ausschalten** ankreuzen. Es gilt sofort und bleibt nach einem Neustart so.
3. In der Kopfzeile steht jetzt **Offline**. Ein Klick darauf führt zurück zum Schalter.

Schneller geht es mit **Strg+K** und dem Wort `offline`.

#### Was dann nicht mehr abgefragt wird

- Teiledaten, Preise, Bestand, Datenblätter und 3D-Modelle bei LCSC, JLCPCB, EasyEDA und DigiKey
- Updates bei GitHub
- Ollama und Modelle für die lokale KI

Was schon geladen ist, bleibt nutzbar, Preise und Bestand mit ihrem Datum. Was fehlt, steht als nicht geprüft oder ohne Preis da. Der Schalter gilt auch für die KI-Programme, die mit BoardLab arbeiten. Sie können ihn nicht selbst umlegen. Ist dort noch ein älteres BoardLab eingetragen, steht ein Hinweis am Schalter: unter **KI verbinden (MCP)** den Eintrag erneuern.

> ⚠️ **Achtung:** Nicht erfasst sind andere Programme: Der Assistent mit Claude, die verbundenen KI-Programme, EasyEDA und dein Browser nutzen das Internet weiter. Soll auch der Assistent offline arbeiten, oben auf **Lokal** umschalten.

> 💡 **Tipp:** Ohne die Suche nach Updates bekommst du auch Fehlerkorrekturen nicht mit. Ab und zu einschalten und nachsehen.

Siehe auch: [Updates: neue Versionen von GitHub](#t-update) · [Bibliothek: Symbole, Footprints, Online-Teile](#t-library) · [Lokale KI: Assistent ohne Internet](#t-assistant-local)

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

Mit **Strg+K** oder **Strg+F** öffnet sich mitten im Fenster ein Suchfeld. Ein paar Buchstaben genügen: „lay" findet das Layout, „rech" den Rechner, „spei" das Speichern. Pfeiltasten wählen, **Enter** führt aus, **Esc** schließt.

- **Netze und Bauteile** der offenen Platine. In Schaltplan und Ansicht werden sie dort hervorgehoben, sonst springt BoardLab ins Layout.
- **Schritte und Befehle:** alle Arbeitsschritte der Leiste, Öffnen, Neu, Demo, Speichern, Rückgängig, Bibliothek, Rechner, Assistent, Design (Hell, Dunkel, System) und die Seitenleiste.
- **Hilfe:** ab zwei Buchstaben stehen passende Hilfethemen darunter – Enter öffnet das Thema.
- **Assistent:** Beginnt der Text mit **?**, geht der Rest als Auftrag an den Assistenten, z. B. „? Prüfe die Platine und nenne die drei wichtigsten Probleme".

> 💡 **Tipp:** Wer eine Funktion sucht, tippt einfach ihren Namen – die Palette findet auch Hilfethemen mit diesem Wort.

Siehe auch: [Tastenkürzel](#t-shortcuts) · [Assistent: in Worten sagen, was gebaut werden soll](#t-assistant)

<a id="t-shortcuts"></a>
### Tastenkürzel

*Die wichtigsten Tasten in Kopfleiste, Layout, Schaltplan und 3D-Ansicht.*

#### Überall

| Taste | Wirkung |
|---|---|
| `F1` | Hilfe zum aktuellen Ort |
| `Strg+K oder Strg+F` | Suche: Befehle, Schritte, Hilfethemen, dazu Netze und Bauteile der offenen Platine |
| `F8` | in der Prüfung: zum nächsten Befund im Layout springen (Umschalt+F8 zurück) |
| `Strg+S` | Projekt speichern |
| `Strg+Umschalt+S` | Speichern unter … |
| `Strg+B` | rechte Seitenleiste ein- oder ausblenden |
| `Strg+Z / Strg+Y` | Rückgängig / Wiederholen |
| `Strg+Umschalt+E` | Karte „Elektrik" öffnen |
| `Strg+Umschalt+F` | Freigaben öffnen |
| `Strg+Umschalt+1 bis 4` | Verbindungen, Schaltung, Regeln, Fertigung |
| `F` | Alles zeigen (Einpassen) |
| `Esc` | Werkzeug oder Vorgang abbrechen |
| `Rechte oder mittlere Maustaste ziehen` | Ansicht verschieben |
| `Mausrad` | Zoomen |

#### Layout: Werkzeuge

| Taste | Wirkung |
|---|---|
| `S` | Auswahl |
| `L` | Leiterbahn |
| `V` | Via; beim Verlegen: Via setzen und Lage wechseln |
| `P` | Kupferfläche |
| `U` | Umriss |
| `X` | Skizze |
| `T` | Text |
| `B` | Bauteil aus der Bibliothek |
| `K` | Knickrichtung beim Verlegen wechseln |
| `+ / −` | Breite der gewählten Bahnen oder der neuen Bahn |
| `R / Umschalt+R` | Auswahl drehen |
| `W` | Bauteil auf die andere Seite |
| `Entf` | Auswahl löschen |
| `Umschalt+Klick` | beim Verlegen: weitere Startpunkte für parallele Bahnen |

#### Layout: Anzeige

| Taste | Wirkung |
|---|---|
| `1 bis 9` | Kupferlage aktiv machen |
| `Umschalt+Ziffer` | Kupferlage ein- oder ausblenden |
| `Bild ↑ / Bild ↓` | vorige oder nächste Kupferlage |
| `G` | Raster |
| `H` | Netznamen auf den Bahnen |
| `D` | inaktive Lagen abdunkeln |
| `E / A / N` | Tafel Eigenschaften, Anzeige oder Netze; dieselbe Taste schließt sie |
| `J / Umschalt+J` | zur nächsten oder vorigen offenen Verbindung |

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
| `K` | Knickrichtung des Drahts wechseln |
| `+ / −` | Zoomen |
| `Pfeiltasten` | Ausschnitt verschieben; mit gewähltem Bauteil das Bauteil |
| `Punkt / Komma` | nächstes oder voriges Bauteil |
| `G` | gewähltes Bauteil im Layout zeigen |
| `V` | Zeichnung über das ganze Fenster (Esc zurück) |
| `M` | Übersichtskarte ein oder aus |
| `Strg+P` | Drucken oder als PDF speichern |
| `Entf` | Auswahl löschen |

Siehe auch: [Hilfe und Tutorials benutzen](#t-help) · [Befehlspalette (Strg+K)](#t-palette) · [Layout: Überblick](#t-layout) · [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics)

## EasyEDA

<a id="t-easyeda"></a>
### EasyEDA + BoardLab: so arbeiten sie zusammen

*Gezeichnet wird in EasyEDA Pro, geprüft in BoardLab. Exportieren und importieren musst du dafür nichts.*

BoardLab findet EasyEDA Pro auf diesem Rechner von selbst und liest das Projekt direkt aus seinem Ordner. Speicherst du in EasyEDA, steht der neue Stand kurz darauf in BoardLab, mit einer Zählung, was behoben, neu und noch offen ist.

![Der Kreislauf: ändern, speichern, prüfen, zeigen](img/bild/easy-kreislauf.svg)
*Der Kreislauf: ändern, speichern, prüfen, zeigen*

#### Zwei Wege

- **Von Hand:** Du änderst in EasyEDA, BoardLab prüft mit. Siehe „EasyEDA von Hand“.
- **Mit KI:** Dein verbundenes KI-Programm entwirft in EasyEDA, lässt BoardLab prüfen und bessert nach. Siehe „EasyEDA mit KI“.

![Wer spricht mit wem](img/bild/easy-wer.svg)
*Wer spricht mit wem*

#### In einer Minute ausprobieren

1. Dein Projekt in **EasyEDA Pro** öffnen.
2. BoardLab starten. Auf der Startseite steht die Kachel **EasyEDA Pro** mit deinem Projekt.
3. Auf **Prüfen** klicken.

![Die Startseite mit der Kachel „EasyEDA Pro“](img/easy-start.jpg)
*Die Startseite mit der Kachel „EasyEDA Pro“*

**1** Projekte, die gerade in EasyEDA offen sind. **Prüfen** öffnet sie hier · **2** Zuletzt geprüfte Projekte, auch wenn EasyEDA zu ist · **3** Ein anderes Projekt wählen: die Datei `.eprj3` im Projektordner

> 💡 **Tipp:** Nötig ist die kostenlose Windows-Fassung **EasyEDA Pro ab Version 4.1.128**. Die ältere EasyEDA Standard und die Fassung im Browser haben keine Verbindung; exportierte Dateien von dort öffnet BoardLab trotzdem.

Siehe auch: [EasyEDA von Hand: prüfen, zeigen, nachbessern](#t-easyeda-hand) · [EasyEDA mit KI: Die KI entwirft, BoardLab prüft](#t-easyeda-ki) · [EasyEDA: Fragen und Probleme](#t-easyeda-fragen) · [Platine öffnen, neu beginnen, speichern](#t-open)

<a id="t-easyeda-hand"></a>
### EasyEDA von Hand: prüfen, zeigen, nachbessern

*Klick auf Prüfen, Befund in EasyEDA zeigen lassen, dort ändern und speichern. BoardLab zählt die Runden.*

1. Auf der Startseite in der Kachel **EasyEDA Pro** auf **Prüfen** klicken. Hat das Projekt mehrere Platinen, fragt BoardLab einmal, welche.
2. Im Schritt **Prüfung** stehen die Befunde. **In EasyEDA zeigen** holt EasyEDA nach vorn, springt an die Stelle und kreist sie ein.
3. Dort ändern und mit **Strg+S** speichern.
4. Zurück zu BoardLab: Der neue Stand ist geladen, die Leiste oben zeigt das Ergebnis der Runde.

![Erste Runde: ein Befund mit dem Knopf „In EasyEDA zeigen“](img/easy-finding.jpg)
*Erste Runde: ein Befund mit dem Knopf „In EasyEDA zeigen“*

**1** Leiste der Verbindung: Runde, Uhrzeit des gelesenen Stands, Neu laden · **2** Der Befund mit seinen Stellen. Ein Klick darauf zeigt sie hier im Layout · **3** Springt in EasyEDA an dieselbe Stelle

![So sieht es danach in EasyEDA aus: herangezoomt, die Stelle weiß eingekreist](img/bild/easy-ring.jpg)
*So sieht es danach in EasyEDA aus: herangezoomt, die Stelle weiß eingekreist*

#### Runden

Jedes Speichern mit einer Änderung ist eine neue Runde. **Behoben** sind Befunde, die es nicht mehr gibt, **neu** solche, die vorher nicht da waren, **offen** ist alles, was jetzt noch dasteht. Im Schritt **Prüfung** stehen sie einzeln, unter **Verlauf** auch die Runden davor.

![Nächste Runde: Zählung und Änderungen im Bild](img/easy-round.jpg)
*Nächste Runde: Zählung und Änderungen im Bild*

**1** Behoben, neu und offen · **2** **Änderungen im Bild** schaltet die Einzeichnung an und aus · **3** Farben: grün neu, rot gestrichelt entfernt, Pfeil verschoben

#### Was BoardLab dabei nicht tut

- BoardLab schreibt nie in dein EasyEDA-Projekt.
- Änderst du etwas im Layout **von BoardLab**, bleibt das hier und kommt nicht nach EasyEDA. Die Leiste sagt es. Speicherst du danach in EasyEDA, lädt BoardLab nicht ungefragt nach, sondern bietet **Neuen Stand laden** an; **Strg+Z** holt deine Fassung zurück.
- Angaben, die es nur in BoardLab gibt, bleiben beim Nachladen erhalten: Freigaben, Spannungen und Ströme, eigene Regeln, Gehäuse und gefundene 3D-Modelle.

#### KiCad, Altium, EAGLE

Auch eine geöffnete Platine aus einem anderen Programm lädt BoardLab nach dem Speichern dort selbst nach und zählt die Runden. **In EasyEDA zeigen** gibt es nur für EasyEDA. Bei exportierten Dateien wie `.epro2` oder einem Zip musst du neu exportieren und öffnen.

Siehe auch: [EasyEDA + BoardLab: so arbeiten sie zusammen](#t-easyeda) · [EasyEDA: Fragen und Probleme](#t-easyeda-fragen) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [EasyEDA mit KI: Die KI entwirft, BoardLab prüft](#t-easyeda-ki)

<a id="t-easyeda-ki"></a>
### EasyEDA mit KI: Die KI entwirft, BoardLab prüft

*Du schreibst in deinem KI-Programm, was du brauchst. Die KI arbeitet in EasyEDA und bessert nach, bis die Prüfungen nichts mehr finden.*

#### Einmal einrichten

1. **EasyEDA Pro** installieren und einmal starten.
2. In BoardLab auf der Startseite **KI verbinden (MCP) …** und bei deinem Programm auf **Verbinden** klicken.
3. Das KI-Programm ganz beenden und neu starten. Ein zweiter Eintrag für EasyEDA ist nicht nötig.

#### So schreibst du es

- „Entwirf in EasyEDA einen Temperatursensor mit ESP32, prüfe ihn mit BoardLab und bessere nach, bis beide keine Fehler melden.“
- „Öffne mein EasyEDA-Projekt Lüftersteuerung, prüfe es mit BoardLab und sag mir, was falsch ist. Ändere noch nichts.“
- „Zeig mir in EasyEDA, wo der Kurzschluss liegt.“

![Die Leiste im BoardLab-Fenster, während die KI in EasyEDA arbeitet](img/easy-ki.jpg)
*Die Leiste im BoardLab-Fenster, während die KI in EasyEDA arbeitet*

**1** Welche KI arbeitet und welche Runde läuft: behoben, neu, offen · **2** Was gerade geschieht, hier der Fortschritt des Autorouters · **3** Hinweis schreiben, Pause, Anhalten

#### Wie es abläuft

- **EasyEDA verlegt** mit seinem eigenen Autorouter. BoardLab bindet danach Masse über Vias an die Kupferfläche an und macht Versorgungsleitungen breiter, wo Platz ist.
- **Dauer:** Kleine Platinen sind in Sekunden verlegt, eine mit Funkmodul und USB in ein bis zwei Minuten. Bei großen legt EasyEDA erst alles schnell und danach nur die fehlerhaften Netze gründlich. Gemessen an zwei Platinen mit vier Lagen und 100 bis 230 offenen Verbindungen: etwa anderthalb bis drei Minuten. Nach 20 Minuten ist Schluss, dann stehen die offenen Netze da.
- Auf diesem schnellen Weg liegen **Paare** wie USB oder HDMI als einzelne Bahnen. BoardLab nennt sie; Abstand und Länge dann nachsehen.
- **Einzelne Stellen** bessert die KI in EasyEDA nach. Schräge Bahnen und alles, was die Regelprüfung verletzt, lehnt BoardLab vorher ab.
- **BoardLab ändert nichts selbst,** solange ein EasyEDA-Projekt offen ist. Soll es doch einmal anordnen oder verlegen, sag es ausdrücklich: „Lass BoardLab verlegen.“ Übertragen werden dann Lage der Teile, Leiterbahnen, Vias und neue Kupferflächen.
- Jede Runde nennt, was behoben, neu und offen ist, und zu jedem Befund die passende Änderung. „Nicht geprüft“ zählt nie als fertig.
- Vor jeder Änderung legt BoardLab eine Sicherung des EasyEDA-Projekts an (Ordner `.boardlab\easyeda` in deinem Benutzerordner).
- In EasyEDA **gesperrte** Leiterbahnen und Vias bleiben stehen.
- Große Schaltpläne entstehen in mehreren Schritten: Nach etwa 40 Sekunden meldet BoardLab den Zwischenstand, die KI setzt dort fort.
- Auf Wunsch fragt die KI Bestand und Preis der Teile bei JLCPCB ab. Gesendet werden nur die LCSC-Nummern. Bestellt wird nichts.

#### KI-Modelle vergleichen

Gib zwei Modellen dieselbe Aufgabe, jedem in einem neuen Projekt. Öffnest du die Projekte danach über **Prüfen**, steht im Schritt **Prüfung** unter **Verlauf der KI** je Runde: Modell (wenn die KI es nennt), Dauer, Fehler, Warnungen und die Note für das Layout. Ein einzelner Versuch sagt wenig; mehrere Aufgaben sind aussagekräftiger.

Siehe auch: [KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen](#t-claude-connect) · [Mit der KI gemeinsam arbeiten: Erlauben, Hinweis, Pause, Anhalten](#t-claude-live) · [EasyEDA von Hand: prüfen, zeigen, nachbessern](#t-easyeda-hand) · [EasyEDA: Fragen und Probleme](#t-easyeda-fragen)

<a id="t-easyeda-fragen"></a>
### EasyEDA: Fragen und Probleme

*Wenn die Kachel nichts findet, nicht nachgeladen wird oder EasyEDA die Stelle nicht zeigt.*

#### Die Kachel sagt „Auf diesem Rechner nicht gefunden“

BoardLab sucht in den üblichen Programmordnern, unter den installierten Programmen und auf den anderen Laufwerken dieses Rechners. Gebraucht wird das Programm **EasyEDA Pro ab 4.1.128**. Ein Projekt von einem anderen Rechner öffnest du auch ohne EasyEDA mit **Projekt wählen …**.

#### Mein Projekt steht nicht in der Kachel

- Es muss in EasyEDA geöffnet und einmal gespeichert sein. Wechselst du zurück zu BoardLab, fragt es neu nach.
- Es muss ein Projekt als **Ordner** auf der Festplatte sein (Datei `.eprj3`). Ältere Projekte in einer einzelnen Datei `.eprj2` öffnest du über **Öffnen…**; auch sie lädt BoardLab nach dem Speichern nach, nur das Zeigen geht dort nicht.

#### BoardLab lädt nicht nach

- In EasyEDA mit **Strg+S** speichern. Ungespeichertes kann BoardLab nicht lesen. Beim Zeigen vergleicht es die Zahl der Teile, Bahnen und Vias und weist auf Ungespeichertes hin; ein nur verschobenes Teil fällt dabei nicht auf.
- BoardLab sieht alle fünf Sekunden nach und immer, wenn du ins Fenster wechselst. **Neu laden** in der Leiste holt den Stand sofort.
- Hast du hier selbst etwas geändert, wartet BoardLab auf deinen Klick auf **Neuen Stand laden**.
- Arbeitet gerade eine KI in diesem Fenster, zählt nur sie die Runden.

#### EasyEDA zeigt die Stelle nicht

- EasyEDA zeichnet nur, solange sein Fenster zu sehen ist. BoardLab holt es nach vorn; lässt Windows das nicht zu, blinkt es unten in der Leiste. Einmal darauf klicken und noch einmal zeigen lassen.
- Der Kreis verschwindet, wenn du die nächste Stelle zeigen lässt oder die Platine in EasyEDA schließt. Gespeichert wird er nicht.

#### Geht dabei etwas ins Internet?

Nein. BoardLab spricht mit EasyEDA auf diesem Rechner. EasyEDA selbst kann seine eigenen Dienste nutzen, je nach deiner Einstellung dort.

#### Die KI sieht EasyEDA nicht

BoardLab sucht EasyEDA beim Start der Verbindung. Nach einer Installation oder einem Update das KI-Programm deshalb ganz beenden und neu starten.

Siehe auch: [EasyEDA + BoardLab: so arbeiten sie zusammen](#t-easyeda) · [EasyEDA von Hand: prüfen, zeigen, nachbessern](#t-easyeda-hand) · [EasyEDA mit KI: Die KI entwirft, BoardLab prüft](#t-easyeda-ki) · [Online-Abfragen ausschalten](#t-offline)

## Ansicht

<a id="t-system"></a>
### Mehrere Platinen zusammenstecken

*Mehrere Platinen in einer 3D-Ansicht hinstellen, über ihre Steckverbinder verbinden und prüfen, welche Pins aufeinander treffen.*

1. Unten in der linken Leiste oder über **Strg+K** die Ansicht **Mehrere Platinen** öffnen.
2. Mit **Platine hinzufügen …** zwei oder mehr Platinen laden. Jede bleibt eine eigene Datei.
3. Unter **Verbindungen** einen Stecker wählen, dann sein Gegenstück. Was nach Pinzahl und Raster zusammengehört, steht oben und ist mit **passt** markiert.
4. **Zusammenstecken** richtet die zweite Platine aus. Danach folgt sie der ersten.

#### Was BoardLab dabei prüft

- Ob die Pins in Raster und Reihen wirklich aufeinander liegen.
- Welcher Pin welchen trifft. Verdrehte Leisten und vertauschte Reihen fallen so auf, samt Kurzschluss und vertauschter Versorgung.
- Ob eine zweite Steckverbindung zwischen denselben Platinen ebenfalls sitzt, sonst steht der Versatz in Millimetern dabei.

Der **Abstand** zwischen den Platinen ist ein geschätzter Richtwert nach dem Raster. Der genaue Wert steht im Datenblatt der Steckverbinder und lässt sich eintragen.

Ist eine Stiftleiste oben gezeichnet, aber von unten durchgesteckt, unter **Sitz** die Gegenseite wählen. **Um 180° gedreht** dreht die Platine auf dem Stecker.

#### Speichern und ändern

Der Verbund wird als eigene Datei (.boardsys) gespeichert. Darin stehen nur Verweise und Lagen. Änderst du eine Platine, zieht die Ansicht von selbst nach. Fehlt ihre Datei plötzlich, steht das oben, und gezeigt wird der zuletzt gelesene Stand. Am einfachsten liegen alle Dateien in einem Ordner, dann lässt er sich als Ganzes verschieben.

![Zwei Platinen gesteckt, eine dritte am Kabel](img/system.jpg)
*Zwei Platinen gesteckt, eine dritte am Kabel*

**1** Aufbau, Stückliste und Messen · **2** Platine anklicken und ziehen, daneben ziehen dreht das Bild · **3** Die Platinen mit Datei und Zahl der echten 3D-Modelle · **4** Steckverbindung mit Ergebnis der Pinprüfung

Zwei **abgewinkelte** Leisten legt BoardLab Kante an Kante in eine Ebene. Statt des Platinenabstands steht dort der Abstand der vordersten Pinreihen, ebenfalls als Richtwert. Steckt eine abgewinkelte Leiste in einer senkrechten, stünde eine Platine hochkant. Das kann BoardLab nicht zeigen: solche Platinen nebeneinander stellen und zum Rechnen mit einem kurzen Kabel verbinden.

#### Kabel

**Mit Kabel verbinden** verbindet zwei Stecker über eine Leitung. Länge, Querschnitt und Belegung lassen sich ändern. BoardLab rechnet den Spannungsabfall für Hin- und Rückweg samt zwei Steckkontakten je Ader (je 20 mΩ, Richtwert) und warnt ab 3 %. Speisen beide Platinen eine Spannung, fließt in der Masse nur der Unterschied zurück. Fehlt der Querschnitt, fragt BoardLab danach, statt einen anzunehmen. Der Strom kommt aus den Netzen der Platinen; fehlt er dort, steht „nicht geprüft“ da. Der zulässige Strom je Ader ist ein Richtwert.

#### Zusammenstöße und gemeinsame Netze

**Zusammenstöße** vergleicht die Hüllquader der Bauteile mit den anderen Platinen und deren Bauteilen. Ein Klick zeigt die Stelle. Durchgesteckte Leisten zählen auf der Seite, auf der sie wirklich sitzen. Bei Ersatzdarstellungen, geschätzten Bauhöhen oder geschätztem Platinenabstand heißt der Fund „vermutet“. Dann den Abstand aus dem Datenblatt eintragen.

**Netze über alle Platinen** zeigt, was über Stecker und Kabel zusammenhängt. Hier fallen Kurzschlüsse, Spannungskonflikte und doppelte Quellen auf, die erst über eine dritte Platine entstehen, und Platinen ohne gemeinsame Masse.

#### Gemeinsame Stückliste und Archiv

Der Reiter **Stückliste** fasst gleiche Bestellnummern aller Platinen zusammen und rechnet mit der eingetragenen Zahl der Geräte. Ist dieselbe Datei zweimal im Verbund, zählt sie doppelt. Teile mit derselben Hersteller-Teilenummer stehen auch dann in einer Zeile, wenn nur eine Platine die LCSC-Nummer kennt. Die Preise sind eine grobe Schätzung ohne Bestückung und Versand.

**Archiv erstellen …** speichert alles in einem ZIP: den Verbund mit allen Platinen, die gemeinsame Stückliste, einen Bericht und je Platine einen Ordner mit ihrem Bestellpaket. Lässt sich eine Platine so nicht bestellen, steht der Grund darunter und im Bericht. Entpackt lässt sich der Verbund daraus wieder öffnen.

#### Alles zusammen messen

![Prüfstand über alle Platinen](img/system-bench.jpg)
*Prüfstand über alle Platinen*

**1** Bereiche des Prüfstands · **2** Urteil · **3** Strom, Leistung und wärmstes Bauteil des ganzen Geräts · **4** Spannungen, vorne die Platine

Der Reiter **Messen** rechnet alle Platinen als eine Schaltung, zum Beispiel den Regler der einen mit der Last auf der anderen. Jeder Steckkontakt zählt mit 20 mΩ, ein Kabel mit seiner Länge und Ader. Der Strom je Kontakt und je Ader wird gegen einen Richtwert geprüft. Namen tragen die Platine hinten: **R1@Modul** ist R1 auf „Modul“.

Was eine andere Platine schon speist, bekommt keine zweite Einspeisung. Einspeisung, Lasten und Umgebung lassen sich behalten und stehen dann in der Verbund-Datei. Bauteilwerte sind hier nur zum Ausprobieren, geändert werden sie in der Platine selbst. Leiterbahnen prüft jede Platine für sich im Schritt **Messen**.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Prüfstand: Befunde, Vorschläge und Bericht](#t-bench-findings) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle) · [Befehlspalette (Strg+K)](#t-palette)

<a id="t-view"></a>
### 3D-Ansicht

*Die bestückte Platine ansehen, durchleuchten, ausmessen und als Bild speichern.*

1. Mit der **linken Maustaste** drehen, mit der **rechten** verschieben, mit dem **Mausrad** zoomen.
2. **3D**, **Oben**, **Unten** und **Flach** springen auf feste Blickrichtungen. Von unten ist die Platine gewendet wie in der Hand.
3. Ein **Klick auf ein Bauteil** wählt es. Rechts unter **Modelle** stehen Bauform, Datenblattwerte und 3D-Modell.

![Der Schritt Ansicht](img/view-tools.jpg)
*Der Schritt Ansicht*

**1** Kopfleiste mit Freigaben und Häkchen · **2** Feste Blickrichtungen · **3** Werkzeuge der Ansicht, von oben: Röntgenbild bis Bild speichern · **4** Reiter Platine, Beschriftung und Modelle

#### Werkzeuge links in der Ansicht

- **Röntgenbild**: Das Trägermaterial wird durchsichtig, die Kupferlagen erscheinen in ihren Farben. Lagen und Vias lassen sich einzeln wählen. Violette Hülsen sind Sacklöcher und verdeckte Vias.
- **Lagen auseinander**: Ein Schieberegler zieht Lack, Kupfer und Träger auseinander, in der Reihenfolge und Dicke des Lagenaufbaus. „angenommen" steht dabei, wenn die Dicke nicht aus der Datei stammt.
- **Messen**: zwei Punkte anklicken. Gefangen werden Pad-Mitten, Bohrungen, Vias, Ecken und Kanten. Du siehst Abstand, waagerechten und senkrechten Anteil. Umschalt misst durch Bauteile hindurch, Esc löscht das Maß. Ein Klick auf ein Bauteil zeigt seine Bauhöhe und woher sie stammt: 3D-Modell, Datei oder geschätzt.
- **Sperrbereiche**: eingefärbt nach Verbot, mit Legende. Ein gestrichelter Rand gilt nur auf Innenlagen.
- **Bauteile abblenden**: macht Bauteile durchscheinend, damit du die Bahnen darunter siehst.
- **Beschriften**: Schilder mit Bezeichner und Wert. Näher heranzoomen zeigt mehr davon.
- **Bestücken**: Reihenfolge beim Löten Schritt für Schritt. Flache SMD-Teile zuerst, dann hohe, danach die Unterseite, bedrahtete Teile zuletzt. Nicht bestückte Teile fehlen.
- **Bild speichern**: 1-, 2- oder 4-fache Größe, Hintergrund durchsichtig oder weiß. Schilder und Maße kommen mit aufs Bild.

> 💡 **Tipp:** Alle Werkzeuge findest du auch über Strg+K, zum Beispiel mit „röntgen", „messen" oder „löten".

> ⚠️ **Achtung:** Die Bauhöhe eines gezeichneten Körpers ist eine Schätzung aus Bauform und Name. Für ein enges Gehäuse die Höhe mit dem Datenblatt vergleichen.

> 💡 **Tipp:** Ein Netz in 3D zeigen: im Layout in der **Netzübersicht** (Taste N) das Netz anklicken und **In 3D zeigen** wählen. Das ✕ am Netznamen über der Platine hebt die Markierung auf.

Siehe auch: [Aussehen und Aufbau der Platine](#t-view-board) · [Beschriftung in der Ansicht: alle Texte in einer Liste](#t-view-labels) · [Echte 3D-Modelle automatisch zuordnen](#t-auto-models) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets)

<a id="t-view-board"></a>
### Aussehen und Aufbau der Platine

*Lack, Oberfläche, Plattendicke und Kupfer wählen, Differenzpaare ansehen und die Bestellangaben kopieren.*

Im Schritt **Ansicht** hat die Seitenleiste drei Reiter: **Platine**, **Beschriftung** und **Modelle**. Dieses Thema beschreibt den Reiter **Platine**.

- **Lötstopplack** und **Oberfläche** (HASL oder ENIG). Steht nichts in der Datei, sagt BoardLab, was es nur zur Anzeige gewählt hat. Die Druckfarbe folgt aus dem Lack.
- **Vias** mit Lack abgedeckt oder offen.
- **Plattendicke** und **Kupfer außen**, bei vier und mehr Lagen auch der Lagenaufbau. Änderst du die Dicke einer solchen Platine, musst du den Lagenaufbau neu wählen.
- **Differenzpaare, wie gebaut**: Impedanz aus den verlegten Bahnen mit Spanne. „im Ziel" steht nur da, wenn die ganze Spanne im Ziel liegt. Für USB gilt 90 Ω ± 15 %. Ein eigenes Ziel von 20 bis 250 Ω gilt mit ± 10 %. „kein Paar" heißt: Weniger als die Hälfte des Wegs läuft gleichmäßig nebeneinander, die Zahl gilt nur für dieses Stück.
- **Preis und Bestellung**: grobe Schätzung ohne Versand, Zoll und Steuern.

**Bestellangaben kopieren** legt alle Angaben als Text in die Zwischenablage und nennt, was noch offen ist. Jede Wahl wird mit der Platine gespeichert, Strg+Z nimmt sie zurück.

Siehe auch: [3D-Ansicht](#t-view) · [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-view-labels"></a>
### Beschriftung in der Ansicht: alle Texte in einer Liste

*Alle aufgedruckten Texte finden, ausblenden, sperren und auf Lesbarkeit prüfen.*

Der Reiter **Beschriftung** im Schritt **Ansicht** führt jeden Text und jeden Bezeichner auf. Zum Verschieben den Text wählen und **Im Layout** drücken.

| Taste | Wirkung |
|---|---|
| `Pfeile, Bild ↑ / Bild ↓, Pos1, Ende` | durch die Liste gehen; mit Umschalt oder Strg mehrere wählen |
| `Strg+A` | alle wählen |
| `H oder Leertaste` | drucken oder ausblenden |
| `L` | sperren |
| `F2 oder Eingabe` | Text ändern |
| `/` | zur Suche springen |
| `Esc` | Auswahl aufheben |

**Achtung** steht bei einem Text, der auf einem Pad oder offenen Via liegt, kleiner ist als der Fertiger verlangt, über die Kante ragt, unter einem Bauteil liegt oder einen anderen Text überdeckt.

> ⚠️ **Achtung:** Ausgeblendete Texte werden nicht gedruckt und stehen nicht in den Fertigungsdaten. In einer exportierten KiCad-Datei liegen sie auf einer Benutzerlage.

Siehe auch: [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [Aussehen und Aufbau der Platine](#t-view-board) · [3D-Ansicht](#t-view)

<a id="t-auto-models"></a>
### Echte 3D-Modelle automatisch zuordnen

*BoardLab sucht für jedes Bauteil ein passendes 3D-Modell. Passt keines, zeichnet es einen Körper aus Bauform und Maßen.*

Die Suche läuft nach dem Öffnen im Hintergrund, in dieser Reihenfolge:

1. Modelle aus der Platinendatei selbst, auch gepackte aus KiCad.
2. Modelle aus dem Ordner der Platine. Das geht nur in der Desktop-Anwendung, nur unterhalb dieses Ordners und nur für `.step`, `.stp` und `.stpz` bis 100 MB.
3. Die **KiCad-Bibliothek**, falls eingerichtet. Gesucht wird die Bauform mit denselben Pads, der Name darf anders sein.
4. Über die **LCSC-Nummer** das Modell bei EasyEDA (Internet nötig). Bremst EasyEDA die Abfragen, macht die Suche von selbst Pause.

Unter **Ansicht → Modelle** steht „x von y mit echtem Modell". Nicht bestückte Teile, Prüfpunkte, Passermarken, Löcher, Lötbrücken und Logos zählen nicht mit.

#### Woran man eine Ersatzdarstellung erkennt

- Eine **Ersatzdarstellung** ist ein gezeichneter Körper mit orangem Rahmen auf der Platine und orangen Winkeln an der Oberkante. Form und Höhe kommen aus Bauform, Pads und den Angaben der Datei, nicht aus einem Modell.
- Solange ein Modell gesucht oder geladen wird, scheint der Körper durch und hat einen grauen Rahmen.
- Drosseln, Übertrager und Stromschienen, die nur im Bestückungsdruck stehen, bekommen auch einen Ersatzkörper. Bedingung: Umriss, Bezeichner und Kernform (oder „Cu 12 x 3“) passen zusammen. Abschalten unter **Ansicht → Modelle**. In Stückliste und Prüfung fehlen sie trotzdem, darauf weist die Prüfung hin.
- Das Schild unten rechts zählt echte Modelle und Ersatzdarstellungen. **Nur Ersatzdarstellungen hervorheben** blendet die echten ab, auch in **Mehrere Platinen**.
- Vor dem Speichern als STEP oder Bild steht dort, wie viele Ersatzdarstellungen dabei sind.

#### Wenn ein Modell fehlt

- Die Liste der Bauteile ohne echtes Modell nennt je Bauform den Grund.
- **Datei zuweisen …** gilt für alle Bauteile mit dieser Bauform, auch auf anderen Platinen.
- **Gezeichneter Körper genügt** beendet die Suche für diese Bauform. Der Körper sieht dann wieder normal aus, zählt aber weiter als Ersatzdarstellung. Das wird mit dem Projekt gespeichert.
- **Erneut suchen** fragt Bibliothek und EasyEDA noch einmal.

Ein Modell wird nur genommen, wenn Pads, Art des Bauteils und Maße passen: alle Pads höchstens 0,4 mm daneben, mindestens 80 % höchstens 0,15 mm. Nach dem Laden vergleicht BoardLab das Modell noch einmal mit Bohrungen, Bauhöhe und den Maßen der Platinendatei. Was deutlich abweicht, wird nicht gezeigt.

Gezeichnete Körper gibt es für die üblichen Bauformen, zum Beispiel USB, HDMI, RJ45, D-Sub, JST, Klemmen, Relais, Batteriehalter und Funkmodule. Aufdruck und Farbringe erscheinen nur, wenn der Wert lesbar ist.

> ⚠️ **Achtung:** Die Höhe eines nur über die Pads gefundenen Modells kann abweichen. Modelle aus Bibliotheken sind manchmal 0,1 bis 0,5 mm niedriger als das Höchstmaß im Datenblatt. Wichtige Teile vergleichen, bevor du ein Gehäuse druckst.

> 💡 **Tipp:** VRML-Modelle (`.wrl`) enthalten nur Flächen und werden nicht gezeigt. BoardLab nimmt die STEP-Datei gleichen Namens, wenn es sie gibt.

Siehe auch: [3D-Ansicht](#t-view) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Gehäuse zum Drucken](#t-case) · [Platine öffnen, neu beginnen, speichern](#t-open)

<a id="t-step-export"></a>
### 3D-Modell für Fusion 360 & Co. (STEP)

*Platine mit allen Bauteilen als STEP-Datei – für Gehäusekonstruktion in Fusion 360, SolidWorks, FreeCAD.*

1. Schritt **Ansicht** öffnen und rechts den Reiter **Modelle** wählen und warten, bis die echten 3D-Modelle geladen sind.
2. Unter **Für die Gehäusekonstruktion** auf **Als STEP speichern (Fusion 360)** klicken und einen Dateinamen wählen.
3. In Fusion 360: **Datei → Hochladen** (eigenes Design) oder in einem offenen Design **Einfügen → In aktuelles Design einfügen**.

- Die **Leiterplatte** ist ein exakter Volumenkörper: Kontur, Ausschnitte, Befestigungs- und Bauteilbohrungen als echte Zylinder, Langlöcher als Langloch. Maße lassen sich in Fusion direkt abgreifen.
- Jedes **Bauteil** ist eine eigene Komponente mit seinem Bezeichner. Ist ein echtes 3D-Modell geladen (KiCad-Bibliothek, aus der Altium-Datei, EasyEDA, eigene Bibliothek), steckt genau dieses Modell unverändert drin – sonst ein Quader oder Zylinder in Gehäusegröße und -höhe.
- Lage: x nach rechts, y nach oben, **Oberseite der Platine bei z = 0**, die Platine reicht nach unten bis −Dicke. Bauteile der Unterseite hängen nach unten.
- Teile mit „nicht bestücken" sind enthalten. Die Dateiliste weist darauf hin.

> 💡 **Tipp:** Für die Gehäusekonstruktion zählen Höhen und Bohrungen: Die Ersatzquader nutzen die Höhe aus der Quelldatei oder dem Footprint-Namen. Bei hohen Bauteilen ohne Modell lohnt es, unter „Auswahl" ein STEP zuzuweisen.

> ⚠️ **Achtung:** STEP-Dateien aus Version 0.7.3 und älter zeigten Modelle auf der **Unterseite** falsch gedreht, wenn das Bauteil um 90° oder schräg saß. Wer danach ein Gehäuse gebaut hat, sollte die Datei neu erzeugen und vergleichen.

> ⚠️ **Achtung:** Vias sind nicht gebohrt (das wären tausende Flächen ohne Nutzen fürs Gehäuse). Bohrungen, die sich überschneiden oder die Kante schneiden, lässt der Export weg und nennt ihre Anzahl.

Siehe auch: [3D-Ansicht](#t-view) · [Gehäuse zum Drucken](#t-case)

<a id="t-case"></a>
### Gehäuse zum Drucken

*Unterschale und Deckel aus der Platine ableiten, Öffnungen und Dome setzen, prüfen und als 3MF, STL oder STEP ausgeben.*

![Der Schritt „Gehäuse"](img/gehaeuse.jpg)
*Der Schritt „Gehäuse"*

**1** Merkmale: was aus der Platine kommt, was du hinzufügst, Ausgabe · **2** 3D-Ansicht des Gehäuses · **3** Geschlossen, Offen (Deckel abgehoben) oder Platine (Gehäuse durchsichtig) · **4** Prüfungen

1. Platine laden oder entwerfen, dann Schritt **Gehäuse** wählen. BoardLab rechnet Unterschale und Deckel aus Umriss, Befestigungslöchern und Bauteilhöhen – auch bei runden oder frei geformten Platinen.
2. Links ein **Merkmal** anklicken: rechts stehen seine Einstellungen. Das Häkchen schaltet es ein oder aus.
3. Rechts unter **Prüfungen** nachsehen, ob alles passt. Grün heißt geprüft und in Ordnung, Gelb ist ein Hinweis, Rot ein Fehler, Grau „konnte nicht prüfen".
4. Unten rechts im Bild auf **Ausgeben …** klicken und das Gehäuse als **3MF** (alle Teile in Drucklage), je Teil als **STL** oder als **STEP** speichern. Solange Fehler offen sind, steht das dort rot.

#### Was aus der Platine kommt

- **Schale:** Wand 2,25 mm (5 Linien à 0,45 mm), Boden und Deckel 2 mm, 0,5 mm Spiel zur Platine, 2 mm Luft über dem höchsten Bauteil. Das sind Startwerte für FDM mit 0,4-mm-Düse – die Punkte neben den Feldern markieren sie.
- **Dome:** Jedes Befestigungsloch bekommt einen Dom. Die Platine liegt darauf, die Schraube geht von oben durch die Platine in einen Gewindeeinsatz oder als gewindeformende Schraube direkt in den Kunststoff. Rippen zum Boden sind abschaltbar.
- **Öffnungen:** USB, Hohlbuchse, RJ45, Stiftleisten und Klemmen an der Kante bekommen eine Öffnung in der Wand, LEDs ein Lichtloch oder einen Lichtleiter, Taster einen Durchbruch oder eine Tastenkappe, Drehgeber ein Loch für die Achse. Stecker, die mehrere Millimeter hinter der Kante sitzen, nennt BoardLab mit Namen; ihre Öffnung schaltest du selbst ein. Liegende Schalter, Taster und LEDs und abgewinkelte Stiftleisten am Rand bekommen eine Öffnung in der Wand, Schiebe- und DIP-Schalter einen Ausschnitt in ihrer Größe, Anzeigen ein Fenster im Deckel. Für Leisten auf der Unterseite lässt sich eine Öffnung im Boden einschalten. Jede Öffnung ist einzeln schaltbar und hat eine eigene Beschriftung.
- **Folgt der Platine:** Verschiebst du ein Bauteil im Layout, wandert seine Öffnung mit. Eigene Einstellungen bleiben am Bezeichner (z. B. J1) bzw. an der Lage des Lochs hängen und werden mit dem Projekt gespeichert.

![Offen: Deckel abgehoben, Öffnung J4 gewählt](img/gehaeuse-offen.jpg)
*Offen: Deckel abgehoben, Öffnung J4 gewählt*

**1** gewählte Öffnung · **2** Unterschale mit Platine, Deckel darüber · **3** Einstellungen der Öffnung: an/aus, Beschriftung, Spiel

#### Grundriss, Auflagen und Schrift

- **Grundriss**: automatisch, Rechteck oder Kontur der Platine. **Kantenfase** und Eckenradius sind einstellbar.
- **Platinen ohne Befestigungslöcher** liegen auf Rippen am Rand. Gegenstücke im Deckel halten sie unten. Ist am Rand zu wenig Platz, sagt BoardLab es.
- **Geschätzte Bauhöhen**: Ist die Höhe des höchsten Bauteils nur geschätzt, nennt die Prüfung **Bauhöhen belegt** es mit Namen. Unter **Höchstes Bauteil** steht die Tabelle der Höhen, dort lässt sich der Wert aus dem Datenblatt eintragen.
- **Schrift neben den Öffnungen**: BoardLab graviert Namen wie USB-C oder den Netznamen in den Deckel, bei Klemmen je Pol einen. Jede Schrift lässt sich ändern oder abschalten. Fehlt der Platz, steht der Grund da.
- **Taschen für Gegenstecker**: Aussparungen außen für den Steckerkörper von USB und Hohlbuchse. Bei USB-C sind es 12,85 × 7 mm, der Mindestabstand benachbarter Buchsen aus der USB-C-Spezifikation; das eigene Kabel nachmessen. Bleibt bei USB zwischen Buchse und Stecker mehr als etwa 1 mm (Richtwert), warnt BoardLab, weil der Stecker dann womöglich nicht einrastet. Bliebe neben einer Tasche nur eine dünne Wand, lässt BoardLab sie weg und sagt es.

> ⚠️ **Achtung:** Die Schraubsäulen des Deckels stehen jetzt außerhalb der Platinenecken. Ein Deckel aus einer älteren Version passt nicht auf eine neu gespeicherte Unterschale: beide Teile neu ausgeben und drucken.

#### Deckel

- **Verschraubt:** vier Schraubsäulen außerhalb der Platinenecken, Deckelschrauben von oben mit Senkung für den Kopf; Einsatz oder Kernloch wie bei den Domen.
- **Schnapphaken:** Haken innen an der Deckellippe, Fenster in der Wand. BoardLab setzt sie neben die Öffnungen. Ist dort nirgends Platz, etwa bei runden Platinen, wird der Deckel verschraubt und ein Hinweis nennt den Grund.
- Deckel und Unterschale greifen mit einem **Falz** ineinander; der Deckel wird umgedreht gedruckt.

![Platine: Gehäuse durchsichtig, Dom gewählt](img/gehaeuse-platine.jpg)
*Platine: Gehäuse durchsichtig, Dom gewählt*

**1** gewählter Dom · **2** Platine im durchsichtigen Gehäuse · **3** Loch, Dom und Aufnahme mit Maßen

#### Gewindeeinsätze und Schrauben

Unter **Befestigungslöcher → Dome** steht die Tabelle der Einsätze. Bohrung, Länge und Mindestwand der CNC-Kitchen-Einsätze (M2, M2,5, M3, M3 kurz) stammen aus der Maßtabelle des Herstellers; die Bohrungen für Ruthex-Einsätze sind als **Startwert** markiert. Tasche unter dem Einsatz (1 mm), Fase (0,5 mm) und Boden unter dem Dom (0,8 mm) sind ebenfalls Startwerte. Schraubenköpfe nach ISO 4762, Durchgangslöcher nach ISO 273 (fein/mittel), Schraubenlänge aus den Normlängen 3 … 30 mm.

> 💡 **Tipp:** Erst **Passstück drucken** (unter „Ausgabe"): ein kleines Stück mit Dom, Einsatzbohrung und dem Ausschnitt des ersten Steckers. Passt es, passt auch das Gehäuse – sonst Spiel oder Bohrung anpassen und das Passstück neu drucken.

#### Prüfungen

- **Körper gültig und geschlossen**, **jedes Teil ist ein Stück**.
- **Deckel und Platine lassen sich einsetzen** – der Deckel wird rechnerisch von oben bis in die Endlage abgesenkt; stößt er an einen Stecker, die Platine oder die Unterschale, ist das ein Fehler.
- **Schnapphaken halten**, **Wandstärke am fertigen Teil** (mindestens 0,8 mm) **Öffnungen frei**, **Boden und Deckel ohne fremde Löcher** und **Schrauben sitzen im Material** – am fertigen Körper gemessen, nicht aus den Einstellungen.
- **Netzspannung** – liegt sie auf der Platine, steht hier eine Warnung. Den Schutz gegen Berühren prüft BoardLab nicht, auch nicht an Lüftungsschlitzen.
- **Wärme im Gehäuse** – zählt mit, sobald sie gerechnet ist; vorher steht sie als „nicht geprüft“ da.
- **Abstand Bauteile ↔ Wand, Deckel, Dome** – Bauteile als Quader aus Footprint und Höhe.
- **Platine passt** und **wird gehalten** – Spiel ringsum, genug Dome.
- **Wandstärke ≥ Minimum** (1,2 mm Wand, 0,8 mm Boden) und **Druckbarkeit** (Brücken und Überhänge in Drucklage, grob).
- **Loch, Kopf, Schraube** – das Platinenloch passt zur Schraube, Schraubenkopf und Dom halten Abstand zu Bauteilen und Kupfer, die Schraubenlänge reicht.
- **Öffnung frei** – ein Stecker an der Kante ohne Öffnung wird gemeldet.

#### Merkmale hinzufügen

- **Lüftungsschlitze:** schlägt Reihen über warmen Bauteilen vor (aus der Thermik, sonst aus den Gehäusen der Leistungsbauteile). **Lüfter:** Ausschnitt mit Schraublöchern für 25, 30, 40, 50 oder 60 mm, mit Richtung, Spannung, Drehzahlklasse oder eigenen Datenblattwerten.
- **Freier Ausschnitt:** Rechteck oder Kreis an beliebiger Stelle in Deckel, Boden oder Wand, zum Beispiel für ein Kabel. BoardLab prüft, dass er auf der Fläche bleibt und nichts anderes zerschneidet.
- **Beschriftung:** Strichschrift erhaben oder vertieft, wahlweise als eigener Körper für den Mehrfarbdruck.
- **Gummifuß-Mulden**, **Wandlaschen** zum Anschrauben, **Clip für Hutschiene TS 35** (eigenes Teil), **Zugentlastung** unter Klemmen.
- **Anbauteil aus STEP:** laden, mit „Fläche anklicken" auf eine Gehäusefläche setzen, verschieben, in 90°-Schritten drehen; vereinigt oder als eigenes Teil. Kollisionen mit Platine und Bauteilen erscheinen unter „Prüfungen".
- **Eigenes Gehäuse (STEP) prüfen:** ein fertiges Gehäuse über die Platine legen; Bauteile, die es schneiden, werden rot markiert.

#### Wärme im Gehäuse

![Wärme im Gehäuse: Ergebnis, Vergleich und Wärmekarte](img/gehaeuse-waerme.jpg)
*Wärme im Gehäuse: Ergebnis, Vergleich und Wärmekarte*

**1** Merkmal „Wärme im Gehäuse" mit Innenlufttemperatur · **2** Wärmekarte: Platine aus der Platinen-Thermik, Gehäuse je Fläche mit heißen Stellen an Domen · **3** Ergebnissatz · **4** Vergleich geschlossen / mit Schlitzen / mit Lüfter

BoardLab schätzt, wie warm es im Gehäuse wird, mit einem Wärmenetz statt einer Strömungssimulation. Die Leistung je Bauteil kommt aus dem Schritt **Strom & Wärme**. Fehlt sie, fragt die Tafel danach. 0 W heißt „gibt keine Wärme ab", ein leeres Feld heißt „nicht bekannt". „hält" steht nur da, wenn für alle üblicherweise warmen Bauteile eine Leistung bekannt ist.

1. Merkmal **Wärme im Gehäuse** anklicken. Die Ansicht springt auf „Offen" und färbt Platine und Gehäuse nach Temperatur.
2. **Betriebsfall** wählen: Volllast (Leistungen aus Strom & Wärme) oder typisch (eigener Wert je Bauteil; fehlende Werte werden erfragt und bis dahin mit Volllast gerechnet).
3. **Aufstellung** wählen: Tisch, Wand, Hutschiene oder frei. Auf dem Tisch gibt das Gehäuse weniger Wärme ab als frei hängend.
4. **Umgebung** einstellen: 25 °C (Raum) oder 40 °C (Schaltschrank) oder eigener Wert. **Material** wählen – PLA, PETG, ABS, ASA, PC mit Wärmeleitfähigkeit und Erweichung samt Quelle.
5. Oben steht der **Ergebnissatz**, darunter der **Vergleich** geschlossen / mit Schlitzen / mit Lüfter (Vorschläge, wenn noch nichts gesetzt ist), die Temperaturen jedes warmen Bauteils mit seiner Grenze, die Wand- und Deckeltemperaturen und die Lüftung.
6. Unter **Vorschläge** steht, wie viel Öffnungsfläche für das **Ziel Innenluft** nötig ist und welcher Lüfter reicht.

- **Wärmeweg:** Bauteil → Platine (vorhandene Platinen-Thermik, Innenluft statt Umgebung) → Innenluft → Wand innen → Leitung durch den Kunststoff → Wand außen → Umgebung (freie Konvektion je Fläche und Lage, Strahlung mit ε = 0,9). Dazu Strahlung der Platine an Deckel und Boden, Leitung über die Dome zum Boden und ein direkter Weg Bauteil → Wand bei höchstens 5 mm Luftspalt.
- **Schlitze:** Kamineffekt Q = Cd·A*·√(2·g·H·ΔT/Ti) mit wirksamer Fläche aus Zu- und Abluft, Höhenunterschied und Ausflusszahl 0,6 (Annahme, einstellbar). Schlitze nur auf einer Höhe bringen kaum etwas – Zuluft unten, Abluft oben.
- **Lüfter:** Kennlinie linear zwischen Q_max und p_max. Ohne Datenblatt aus einer Tabelle je Baugröße (25–60 mm, je ein belegter Lüfter, andere Drehzahlklassen über die Ähnlichkeitsgesetze geschätzt); mit Datenblatt eigene Werte. Der Arbeitspunkt ergibt sich mit dem Widerstand der übrigen Öffnungen. Warnungen bei Kurzschluss-Strömung (Schlitze direkt neben dem Lüfter), Lüfter ohne Zu-/Abluft und zu kleinen Öffnungen.
- **Erweichung:** Warnung, wenn Wand, Deckel oder ein Dom näher als der eingestellte Abstand (Standard 15 K) an die Erweichung kommt (kleinerer Wert aus Glasübergang und HDT bei 0,45 MPa). Der Domkopf liegt an der Platine und wird so warm wie sie an der Stelle – oft die heißeste Kunststoffstelle.

![Gehäuse, Lüftung und Prüfungen](img/gehaeuse-waerme-details.jpg)
*Gehäuse, Lüftung und Prüfungen*

**1** Wände innen/außen, Wärme je Fläche, heiße Stellen (Dome an der Platine) · **2** Lüftung: Durchsatz mit Formel bzw. Lüfter-Arbeitspunkt · **3** Prüfungen: Erweichung, Bauteilgrenzen, Lüftungsfehler

> ⚠️ **Achtung:** Gegen vier gemessene Kunststoffgehäuse lag die Erwärmung zwischen 32 % zu niedrig und 19 % zu hoch. Die Innenluft ist ein Mittelwert, nahe an einem heißen Teil ist sie wärmer. Für warme Bauteile die Höchsttemperatur aus dem Datenblatt eintragen, sonst ist die Grenze nur geschätzt. Schmale gedruckte Schlitze lassen viel weniger Luft durch, als ihre Fläche vermuten lässt. Für Grenzfälle am fertigen Gerät nachmessen.

#### Ausgabe

- **3MF:** alle Teile mit Namen und Farbe, in Drucklage auf einer 256-mm-Druckplatte verteilt; was nicht auf eine Platte passt, kommt in eine weitere Datei. Schrift-Einlagen stecken als eigener Körper im Teil.
- **STL** je Teil.
- **STEP** für Fusion 360 und andere CAD-Programme: alle Teile in Einbaulage, mit demselben Nullpunkt wie der STEP der Platine. Vor dem Speichern misst BoardLab die Datei nach. Rundungen sind ebene Facetten; zum Drucken 3MF nehmen.
- Über eine **verbundene KI** geht das auch im Gespräch („Mach die Wand 3 mm dick", „Gib das Gehäuse als 3MF aus"). Es sind dieselben Einstellungen, das Fenster zeigt sie sofort, Strg+Z nimmt sie zurück. Anbauteile und fremde Gehäuse aus STEP lädt nur das Fenster.
- In **Stückliste & Export** stehen die Gehäuseteile mit Schrauben, Einsätzen, Füßen und geschätztem Filamentgewicht.

> ⚠️ **Achtung:** Alle Maße sind Startwerte für FDM-Drucker mit 0,4-mm-Düse. Drucker, Filament und Einstellungen streuen – das Passstück zeigt, ob Spiel und Bohrungen am eigenen Drucker passen.

Siehe auch: [3D-Ansicht](#t-view) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

## Schaltplan

<a id="t-split-view"></a>
### Rechtsklick-Menü und geteilte Ansicht

*Mit der rechten Maustaste zwischen Schaltplan und Layout springen oder beide nebeneinander zeigen.*

#### Rechtsklick

1. Werkzeug **Auswahl** (S) nehmen und im Layout oder Schaltplan mit der rechten Maustaste auf ein Bauteil, einen Pin, eine Leiterbahn oder einen Draht klicken.
2. **… im Schaltplan zeigen** und **… im Layout zeigen** springen zum selben Teil oder Netz.
3. **Netz hervorheben** lässt das Netz in allen Ansichten leuchten.
4. Ist schon ein zweites Netz gewählt oder am Namen erkannt, lässt sich beides **als Differenzpaar eintragen**.

Ziehen mit der rechten Maustaste verschiebt weiter die Ansicht. Beim Verlegen und Zeichnen bricht der Rechtsklick ab wie bisher.

#### Nebeneinander

1. **Geteilt** in der Leiste des Schaltplans oder das geteilte Fenster in der Leiste des Layouts drücken.
2. Bearbeitet wird im gewählten Schritt. Die andere Ansicht **läuft mit**: Ein Klick dort wählt aus und zeigt dasselbe Teil oder Netz auf beiden Seiten.
3. **Hier bearbeiten** oder ein Doppelklick tauscht die Rollen.

Siehe auch: [Layout: Überblick](#t-layout) · [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Längenabgleich und Differenzpaare](#t-layout-length)

<a id="t-sch-basics"></a>
### Schaltplan: Bauteile setzen und verschieben

*Bauteile aus der Bibliothek holen, platzieren, drehen und mit Werten versehen.*

![Der Schaltplan-Editor](img/schematic.jpg)
*Der Schaltplan-Editor*

**1** Werkzeuge: Auswahl, Bauteil, Baustein, Draht, Netzname, Versorgung · **2** Zeichenfläche – Raster 1,27 mm · **3** Prüfung und Netze des Schaltplans · **4** Übernahme auf die Platine

1. **Bauteil …** (B) öffnet die Bibliothek. Symbol suchen, „In den Schaltplan setzen" wählen.
2. Das Symbol hängt am Mauszeiger: **R** dreht, **X** spiegelt, ein Klick setzt es ab. Esc beendet.
3. Mit **Auswahl** (S) ein Bauteil anklicken: rechts stehen Bezeichner, Wert und Footprint zum Ändern.
4. Ziehen (oder die Pfeiltasten) verschiebt. Die Verbindungen bleiben, wie sie waren: Angeschlossene Drähte gehen mit und werden bei Bedarf neu geführt. Würde ein Zug Netze verbinden oder trennen, bleibt das Bauteil stehen, und unten steht warum.
5. Ziehen auf freier Fläche spannt einen **Rahmen** auf und wählt alles darin. Die Ansicht verschiebst du mit der rechten oder mittleren Maustaste.

> 💡 **Tipp:** Ohne Footprint kann ein Bauteil nicht auf die Platine. Rechts unter „Auswahl" steht ein Knopf, der die Bibliothek zur Footprint-Wahl öffnet.

Siehe auch: [Schaltplan ansehen, drucken und als PDF speichern](#t-sch-print) · [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltungsbausteine einsetzen](#t-sch-blocks) · [Vom Schaltplan auf die Platine](#t-sch-sync) · [Bibliothek: Symbole, Footprints, Online-Teile](#t-library)

<a id="t-sch-print"></a>
### Schaltplan ansehen, drucken und als PDF speichern

*Netze hervorheben, durch die Bauteile blättern und den Plan auf A4 oder A3 ausgeben.*

#### Ansehen

- Ein Klick auf Draht, Fähnchen oder Versorgungszeichen hebt das Netz überall hervor. Esc hebt es auf.
- Die Maus über einem Bauteil zeigt seine Angaben: Toleranz, Spannung, Dielektrikum, Leistung. Sie stammen aus Wert, Feldern oder Bestellnummer. Fehlt etwas, steht dort „unbekannt". Widersprechen sich Wert und Bestellnummer, wird das gemeldet.
- **G** oder Doppelklick auf ein Bauteil zeigt es im Layout. **V** zeigt die Zeichnung über das ganze Fenster. **M** schaltet die Übersichtskarte, die es ab 25 Symbolen gibt.
- Zeichen: Ring = Pin nicht angeschlossen, Kreuz = bewusst offen, Punkt = verbunden, Fähnchen = Netzname.

#### Drucken

1. **Strg+P** oder den Druckknopf im Schaltplan drücken.
2. Papier **A4** oder **A3** wählen und die Aufteilung: **Je Blatt**, **Alles auf eine Seite** oder in Originalgröße auf mehrere Seiten.
3. **Farbig** oder **Schwarz** wählen und das Schriftfeld ausfüllen: Projekt, Bearbeiter, Datum, Revision. Es wird im Projekt gespeichert.
4. **Drucken …** oder **Als PDF speichern …**. Das PDF enthält Linien, keine Bildpunkte, und bleibt beim Vergrößern scharf.

> ⚠️ **Achtung:** Der Dialog nennt die kleinste Schrift auf dem Papier und warnt unter 0,75 mm. Große Pläne passen dann nicht lesbar auf eine Seite A4: A3 nehmen oder je Blatt drucken. Für 1 : 1 am Drucker „Tatsächliche Größe" einstellen.

Siehe auch: [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Tastenkürzel](#t-shortcuts) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle)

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

*Die Prüfung läuft beim Zeichnen mit und meldet, was elektrisch nicht zusammenpasst – ohne Zusatzsymbole.*

Rechts unter **Prüfung** steht jede Auffälligkeit als Zeile; ein Klick springt zur Stelle. Rot ist ein Fehler, gelb ein Hinweis. Die Liste aktualisiert sich bei jeder Änderung.

![USB-C-Eingang und 3,3-V-Regler, noch nicht miteinander verbunden](img/sch-erc.jpg)
*USB-C-Eingang und 3,3-V-Regler, noch nicht miteinander verbunden*

**1** Prüfung: der Regler-Eingang +5V hat keine Quelle – die Buchse liefert VBUS · **2** Bezeichner neu nummerieren · **3** Die Stelle im Schaltplan: Klick auf die Zeile springt dorthin

#### Was geprüft wird

- **Pin-Arten gegeneinander:** zwei Ausgänge auf einem Netz, Ausgang gegen Versorgung, zwei Regler-Ausgänge zusammen, Gegentakt-Ausgang an einer Open-Collector-Leitung (Fehler); Ausgang mit bidirektionalem oder Tri-State-Pin (Hinweis). Je Netz erscheint eine Zeile mit den beiden Pins und ihrer Art.
- **Versorgung ohne Quelle:** Ein Versorgungspin (VCC, VIN, GND …) hängt an einem Netz, an dem weder ein Regler-Ausgang noch ein Stecker, eine Klemme oder eine Batterie sitzt. Ein Prüfpunkt ist keine Quelle.
- **Nur Eingänge:** Ein Netz verbindet ausschließlich Eingänge – niemand legt den Pegel fest. Prüfpunkte zählen nicht als Quelle. Hängt ein Kondensator daran, bleibt die Prüfung still.
- **Kurzschluss über Netznamen:** Masse an einer Versorgung oder zwei verschiedene Spannungen an einem Draht (Fehler). Zwei Namen für dasselbe Netz, etwa AGND und GND, sind ein Hinweis.
- **Fester Ausgang:** Ein Gegentakt-Ausgang liegt direkt an Masse oder an der eigenen Versorgung (Hinweis).
- **Beschalteter NC-Pin:** Ein Pin, der laut Symbol frei bleiben muss, ist angeschlossen.
- **Offene Pins, einzelne Anschlüsse, lose Drähte, doppelte oder fehlende Bezeichner, fehlende Footprints.**

#### Kein PWR_FLAG nötig

Ein Hilfssymbol an der Versorgung brauchst du nicht. BoardLab erkennt die Quelle selbst: **Stecker, Klemmen und Batterien** speisen ihr Netz, und die Versorgung gilt als weitergereicht über **Sicherung, Drossel, Ferrit, Diode, Widerstand, Schalter, Brücke und Transistor** – also auch hinter einem Verpolschutz oder der Drossel eines Schaltreglers.

> 💡 **Tipp:** Ein Pin, der absichtlich frei bleibt, bekommt mit **✕ offen** eine Marke – dann meldet ihn die Prüfung nicht mehr.

> ⚠️ **Achtung:** Die Prüfung stützt sich auf die Pin-Arten aus der Bibliothek. Sind sie dort falsch eingetragen kann eine Meldung fehlen. Regler, deren Pins alle „passiv" gezeichnet sind, erkennt sie an Typ und Pinnamen. Das Datenblatt bleibt maßgeblich.

Siehe auch: [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names) · [Schaltplan: verdrahten, Netze benennen, Versorgung](#t-sch-wire) · [Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung](#t-sch-connect) · [Bezeichner neu nummerieren](#t-sch-number) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-pin-names"></a>
### Pinnamen: woher sie kommen und warum sie zählen

*Viele Prüfungen brauchen die Namen der Anschlüsse (VIN, SW, GND). Nicht jede Datei enthält sie.*

Mit Schaltplan gelten dessen Pinnamen. Ohne Schaltplan nimmt BoardLab die Namen aus der Platinendatei, soweit sie darin stehen.

- **Enthalten** in KiCad, EasyEDA Pro, PADS und P-CAD, wenn das Programm sie mitgeschrieben hat.
- **Nicht enthalten** in Altium-Platinen, EasyEDA Standard und einer EAGLE-Platine allein.
- Beim KiCad-Export stehen die Pinnamen wieder an den Pads.

Fehlt ein Name, bleibt er leer. Dann helfen nur Bauteile, deren Belegung in BoardLab hinterlegt ist. Alles andere steht in der Prüfung als „nicht geprüft".

> ⚠️ **Achtung:** Die Polung von Dioden ohne Pinnamen ist eine Annahme und als solche gekennzeichnet. „Pad 1 = Kathode" stimmt bei EasyEDA-Bauteilen nicht immer. Im Zweifel die Belegung im Datenblatt nachsehen.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Messen: der Prüfstand](#t-measure) · [Platine öffnen, neu beginnen, speichern](#t-open)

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
- **Freigaben und Eingaben ziehen mit**: hingenommene Meldungen, Leistungen, Kühlkörper, Ströme, Schalter der Simulation, Prüfstand und Inbetriebnahme.
- Dasselbe gilt, wenn du ein **einzelnes Bauteil umbenennst** (rechts unter „Auswahl"). Liegt der neue Name auf der Platine schon, ändert sich nur der Schaltplan, und das wird gesagt.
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
- **Positionen** in der Kopfzeile zählen wie die Stückliste: bestückte Bauteile mit gleichem Wert, gleicher Bauform und gleicher LCSC-Nummer sind eine Position. Die Schreibweise zählt nicht (`10k`, `10 kΩ`). Eine zusammengefasste Zeile mit verschiedenen Nummern sind also mehrere Positionen.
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

Siehe auch: [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Preisschätzung und günstigere Teile](#t-bom-price) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Abgleich Schaltplan ↔ Platine (Änderungsliste)](#t-sch-eco)

<a id="t-sch-connect"></a>
### Schaltplan schneller: per Text verbinden, vervielfältigen, Live-Prüfung

*Verbindungen eintippen statt ziehen, eine Gruppe ×N kopieren, typische Fehler sofort als Fähnchen am Bauteil sehen.*

![Verbinden per Text und Fähnchen der Live-Prüfung](img/sch-connect.jpg)
*Verbinden per Text und Fähnchen der Live-Prüfung*

**1** Verbindungen eintippen, Strg+Enter führt aus · **2** Ergebnis je Zeile: ✓ erledigt, ✗ mit Grund · **3** Fähnchen am Bauteil: gelb = Hinweis, nah herangezoomt mit Text · **4** Auswahl ×N vervielfältigen

#### Verbinden per Text

Rechts unter **Verbinden per Text** eine Zeile je Verbindung eintippen. Pins heißen `Bauteil.Pin` – mit Nummer (`R1.2`) oder Namen (`U1.SDA`, `D1.A`, `D1.K`).

- `R1.2 > D1.A` – Draht zwischen zwei Pins (auch `-`, `->`, `→` oder Leerzeichen). Der Weg wird automatisch um Bauteile herum geführt.
- `GND: D1.K, U1.GND` – alle Pins an ein Netz. Heißen mehrere Pins gleich, kommen alle dran; das Ergebnis nennt sie. Netznamen dürfen einen Punkt oder ein Komma enthalten (`+3.3V: …`). Bei GND, +3V3, +5V, VBUS … setzt BoardLab ein Versorgungssymbol, sonst einen Netznamen.
- Mehrere Zeilen oder mit `;` getrennt. Liegen zwei Pins weit auseinander, verbindet BoardLab sie über Netznamen statt über einen langen Draht.

> 💡 **Tipp:** Ein Tippfehler bricht nichts ab: Jede Zeile wird einzeln ausgeführt und unten mit ✓ oder ✗ samt Grund gemeldet – bei einem unbekannten Pin stehen die vorhandenen Pins dabei.

#### Vervielfältigen (×N)

![Eine LED mit Vorwiderstand ×3](img/sch-dup.jpg)
*Eine LED mit Vorwiderstand ×3*

**1** Anzahl und Richtung, dann „Kopieren" · **2** Kopien mit neuen Bezeichnern R2…R4, D2…D4 · **3** Jede Kopie hat ihr eigenes Netz (LED_2, LED_A_2 …), GND bleibt gemeinsam

1. Mit **Auswahl** auf freier Fläche einen **Rahmen** um die Gruppe ziehen (Umschalt fügt hinzu).
2. Rechts unter „Auswahl" die **Anzahl** eintragen und **→** (nebeneinander) oder **↓** (untereinander) wählen.
3. **Kopieren** – Bauteile bekommen neue Bezeichner, Drähte, Netznamen und Versorgung kommen mit.

Netznamen, die nur innerhalb der Gruppe vorkommen, bekommen je Kopie eine Nummer – sonst wären alle Kopien miteinander verbunden. Versorgung und Netze, die aus der Gruppe hinausführen (ein Bus, ein gemeinsames Signal), bleiben gemeinsam. Nach dem Kopieren steht da, welche Netze gemeinsam sind und welche getrennt.

#### Live-Prüfung am Bauteil

Während du zeichnest, prüft BoardLab typische Fehler und zeigt sie als **Fähnchen** direkt am Bauteil. Sie stehen auch in der Liste „Prüfung" (mit ⚑) – ein Klick springt hin.

- LED an einer Versorgung **ohne Vorwiderstand** – auch hinter einem Transistor oder in einer Reihe von LEDs.
- I²C-Leitung (SDA/SCL) **ohne Pull-up** zur Versorgung. Widerstandsnetzwerke zählen mit; ist ihre Belegung unbekannt, steht dort „nicht geprüft“.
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
- 3,3 V Abwärtsregler (AP63200, 2 A, bis 32 V Eingang)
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
- **Pads in ein anderes Netz** – einzelne Pins wurden umverdrahtet. Hängt an einem solchen Pad eine Leiterbahn, die sonst nirgends hinführt, wandert sie mit. Verbindet sie dagegen noch Pads des alten Netzes, ist die Zeile rot markiert: Bahnen, Vias und Flächen gehen mit der Mehrheit ihrer Pads. Wo Kupfer danach zwei Netze verbindet, nennt es ein Hinweis, und die Regelprüfung zeigt einen Kurzschluss. Diese Bahn neu führen.
- Netzklasse, Strom, Farbe, Längengruppe und Differenzpaar ziehen beim Umbenennen mit. Zwei vertauschte Netze lassen sich nur zusammen übernehmen.

Verbindet der Schaltplan Masse mit einer Versorgung oder zwei Spannungen miteinander, steht das rot über der Liste. Übernehmen geht dann erst mit dem Häkchen **Das ist Absicht**.

> 💡 **Tipp:** Strg+Z im Layout oder Schaltplan nimmt den ganzen Abgleich in einem Schritt zurück.

> ⚠️ **Achtung:** Pins ohne passendes Pad (z. B. Symbol mit Pins A/K, Footprint mit 1/2) stehen unter der Liste. Dann passt Symbol und Footprint nicht zusammen – im Schaltplan den richtigen Footprint wählen.

Siehe auch: [Vom Schaltplan auf die Platine](#t-sch-sync) · [Regelprüfung im Layout](#t-layout-drc) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

## Layout

<a id="t-layout"></a>
### Layout: Überblick

*Links die Tafel mit Eigenschaften, Anzeige und Netzen, unten die Werkzeuge, rechts die Regelprüfung.*

![Das Layout mit der Demo-Platine](img/layout-editor.jpg)
*Das Layout mit der Demo-Platine*

**1** Tafel links: Eigenschaften (E), Anzeige (A), Netze (N) · **2** Aktive Lage, Bahnbreite mit Herkunft, Verhalten beim Verlegen, Raster · **3** Werkzeuge mit ihren Tasten · **4** Statuszeile: Werkzeug, Auswahl, Hinweis, offene Verbindungen, Speicherstand · **5** Regelprüfung, Feinschliff und Kupferflächen

- **Eigenschaften** zeigt die Daten der Auswahl. **Anzeige** schaltet Lagen und Objekte ein und aus. **Netze** ist die Netzübersicht. Dieselbe Taste schließt die Tafel. Ihre Breite ziehst du am Rand; Doppelklick stellt sie zurück.
- Oben stehen die **aktive Lage**, die **Bahnbreite**, das **Verhalten beim Verlegen** und das **Raster**.
- Rot ist Kupfer oben, Blau ist Kupfer unten. Weiße dünne Linien sind **offene Verbindungen**.
- **J** springt zur nächsten offenen Verbindung, Umschalt+J zur vorigen. Ein Klick auf „n offen" in der Statuszeile tut dasselbe.
- Ausgeblendetes und Gesperrtes nennt die Statuszeile in Gelb. Offene Verbindungen werden auch gezählt, wenn die Luftlinien ausgeschaltet sind.

#### Auswählen

- Rahmen nach **rechts** ziehen: gewählt wird nur, was ganz darin liegt. Rahmen nach **links** ziehen: auch, was er berührt.
- Ein Klick auf eine Bahn wählt die **ganze Bahn** oder nur einen **Abschnitt**, je nach Einstellung unter **Anzeige**. Alt+Klick tut das jeweils andere.
- Der **Auswahlfilter** legt fest, was sich überhaupt anklicken lässt.

Siehe auch: [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route) · [Regelprüfung im Layout](#t-layout-drc) · [Lagen und Anzeige](#t-layout-layers) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Tastenkürzel](#t-shortcuts)

<a id="t-layout-move"></a>
### Bauteile platzieren und verschieben

*Mit „Auswahl" anklicken und ziehen; R dreht, W wechselt die Seite.*

1. Werkzeug **Auswahl** (S).
2. Bauteil anklicken und ziehen. Die Luftlinien zeigen, wohin es verbunden wird – so platzieren, dass sie kurz sind und sich wenig kreuzen.
3. **R** dreht um 90°, **W** setzt das Bauteil auf die andere Seite.
4. Ziehen im Leeren spannt einen **Rahmen** auf: nach rechts nur, was ganz darin liegt, nach links auch, was er berührt.
5. In der Tafel **Eigenschaften** (E) lassen sich Position, Drehung und die Netze der Pads eintragen.

> 💡 **Tipp:** Schon verlegte Leiterbahnen bleiben beim Verschieben, Drehen und Wenden am Pad hängen und werden mitgezogen. Ginge ein Endstück beim Drehen nur durch fremdes Kupfer, löst BoardLab es und zeigt die Verbindung als offen.

- **Ausrichten:** mehrere Bauteile wählen, dann in den Eigenschaften **links**, **rechts**, **oben**, **unten** oder eine **Mitte** anklicken. Ein festgesetztes Bauteil gibt die Linie vor.
- **Verteilen:** ab drei Bauteilen gleicht **Lücken** die Abstände zwischen dem ersten und dem letzten an.
- **Festgesetzt:** Der Haken in den Eigenschaften hält ein Bauteil an seinem Platz, z. B. einen Stecker, der zum Gehäuse passen muss. Es trägt dann ein kleines Schloss und lässt sich nicht verschieben, drehen oder löschen, bis der Haken weg ist.

> 💡 **Tipp:** Zuerst Stecker und alles mit fester Lage setzen, dann die großen ICs, zuletzt die Kleinteile dicht an ihre Pins.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Vom Schaltplan auf die Platine](#t-sch-sync)

<a id="t-layout-route"></a>
### Leiterbahnen verlegen

*Auf ein Pad klicken, Knicke setzen, auf dem Ziel beenden – die Bahn weicht fremdem Kupfer aus.*

1. Werkzeug **Leiterbahn** (L).
2. Auf ein **Pad**, ein Via oder eine vorhandene Bahn klicken. Die Ziele desselben Netzes bekommen einen weißen Ring. Oder einfach **frei auf die Platine** klicken – siehe unten „Frei ziehen“.
3. Jeder Klick setzt einen **Knick**. **K** wechselt, ob erst gerade oder erst schräg gelaufen wird.
4. **V** setzt ein Via und wechselt die Lage.
5. **Ohne Via-Setzen:** Liegt das Ziel auf der anderen Lage (z. B. ein SMD-Pad unten oder das Ende einer Bahn unten), einfach darauf klicken. Die Vorschau zeigt vorher, wo das Via hinkommt: bei einer Bahn direkt auf ihr Ende, sonst nahe am Ziel auf einem freien Platz. Ein roter Ring heißt: kein Platz für ein Via.
6. **+ / −** ändert die Breite ab dem nächsten Knick – so kann eine Bahn unterwegs breiter oder schmaler werden.
7. Ein Klick auf ein **Ziel** beendet die Bahn. Esc oder Rechtsklick bricht ab.

**Frei ziehen (ohne Netz beginnen):** Ein Klick ins Freie, auf ein Pad ohne Netz oder auf eine Bahn ohne Netz beginnt eine Bahn mit eigenem Netz **„Frei-1“**, „Frei-2“ … So prüft die Regelprüfung sie schon jetzt gegen alles andere Kupfer. Endet die Bahn auf einem Pad, Via oder einer Bahn **mit Netz**, übernimmt der ganze Zug dieses Netz. Umgekehrt geht eine frei gezogene Bahn, auf der eine normale Bahn endet, im Netz dieser Bahn auf. Strg+Z nimmt jeden Schritt zurück.

Endet oder beginnt eine breite Bahn in einem **kleinen Pad**, wird das letzte Stück von selbst schmal (Einschnürung, siehe „Leiterbahnbreite ändern").

Oben steht das **Verhalten beim Verlegen**: **Wegschieben** räumt fremde Bahnen zur Seite und läuft sonst außen herum. **Ausweichen** läuft nur außen herum. **Nur wegschieben** weicht nicht aus. **Frei** nimmt den direkten Weg ohne Rücksicht auf fremdes Kupfer, Verstöße meldet dann nur die Regelprüfung.

Beim Ausweichen sucht BoardLab den kürzesten Weg um fremdes Kupfer herum. Wird die Vorschau **rot**, gibt es auf dieser Lage keinen Weg: Ein Klick setzt die Bahn dann **nicht**, damit kein Kurzschluss entsteht. Mit V die Lage wechseln – oder mit **Strg+Klick** bewusst trotzdem setzen.

Bahnen laufen nur **waagerecht, senkrecht oder im 45°-Winkel**. Wird ein Bauteil verschoben, bekommt eine gedehnte Bahn einen 45°-Knick statt eines schiefen Stücks. Andere Winkel lassen sich unter „Regeln und Netzklassen" freischalten.

Ein **Via** setzt BoardLab nur dort, wo es den Abstand zu fremdem Kupfer, zu Bohrungen und zur Kante hält; sonst steht unten der Grund. Strg+Klick setzt es trotzdem.

#### Mehrere Bahnen parallel

Mit **Umschalt+Klick** mehrere Startpads sammeln, dann ohne Umschalt weiterklicken: Die Bahnen laufen als Bündel im eingestellten Abstand. Rot heißt: Hier kämen sie sich oder fremdem Kupfer zu nah; so übernimmt Enter sie nicht (Umschalt+Enter setzt sie trotzdem).

> 💡 **Tipp:** Oben neben der Breite steht ihre Herkunft: eigene, wie Netz, Netzklasse, wie Platine, Regel, Standard oder diese Bahn.

Siehe auch: [Fremde Bahnen wegschieben (Push-and-Shove)](#t-layout-shove) · [Offene Verbindungen fertig verlegen lassen](#t-layout-open) · [Regeln und Netzklassen](#t-layout-rules) · [Strom je Leiterbahn](#t-layout-current) · [Kupferflächen und Vias](#t-layout-pour)

<a id="t-layout-width"></a>
### Leiterbahnbreite ändern, ganzen Pfad wählen, Einschnürung

*Klick auf eine Bahn wählt den ganzen Pfad bis zu den Pads; Breite per Knopf, Zahl oder + / −.*

1. Werkzeug **Auswahl** (S), dann auf eine Leiterbahn klicken. Steht unter **Anzeige** die Auswahl auf **Ganze Bahn**, ist der ganze Pfad von Pad zu Pad gewählt, auch über Vias, solange er sich nicht verzweigt. Bei **Abschnitte und Ecken** ist es nur das Stück. Alt+Klick tut das jeweils andere.
2. In der Tafel **Eigenschaften** (E) einen Wert anklicken (0,15 bis 3 mm) oder eine eigene Breite eintippen.
3. **+ / −** macht die gewählten Bahnen eine Stufe breiter oder schmaler.
4. Nur ein Stück ändern: mit **Umschalt+Klick** einzelne Stücke wählen.

Beim **Verlegen** ändert **+ / −** die Breite ab dem nächsten Knick. Eine Bahn kann so unterwegs breiter oder schmaler werden, z. B. breit am Stecker und schmal zwischen den IC-Pins.

#### Einschnürung am kleinen Pad

Endet eine breite Bahn in einem Pad, das schmaler ist als sie, läuft sie bis kurz vor das Pad in voller Breite und das **letzte Stück schmal** hinein (höchstens 80 % der kleineren Pad-Seite, nie unter der Mindestbreite). Das gilt auch am Anfang. Die Vorschau zeigt es schon vor dem Klick, unten steht, wie schmal es wird.

> 💡 **Tipp:** Ob der Abstand nach dem Verbreitern noch reicht, zeigt die Regelprüfung rechts sofort. Strg+Z nimmt jede Breitenänderung zurück.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Strom je Leiterbahn](#t-layout-current) · [Regeln und Netzklassen](#t-layout-rules)

<a id="t-layout-view"></a>
### Ansicht drehen und von unten ansehen

*Die Knöpfe oben links drehen die Ansicht oder zeigen die Platine von unten. Die Platine selbst bleibt unverändert.*

1. Der Drehpfeil oben links dreht die Ansicht um 90° im Uhrzeigersinn.
2. **Von unten ansehen** wendet die Platine wie in der Hand: Alles erscheint gespiegelt, die untere Kupferlage liegt obenauf und wird aktiv.
3. Zurück mit denselben Knöpfen. **Einpassen** (F) zeigt wieder die ganze Platine.

Es ändert sich nur die **Ansicht**. Koordinaten, Gerber-Daten und Bestückung bleiben gleich. Verlegen, Auswählen und Zoomen funktionieren in jeder Lage.

> 💡 **Tipp:** Der untere Bestückungsdruck ist violett, der obere weiß. So siehst du auch von unten, auf welcher Seite ein Text steht.

Siehe auch: [Lagen und Anzeige](#t-layout-layers) · [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route)

<a id="t-layout-shove"></a>
### Fremde Bahnen wegschieben (Push-and-Shove)

*Beim Verlegen weichen vorhandene Leiterbahnen anderer Netze im Regelabstand zur Seite – immer im 45°-Raster.*

1. Werkzeug **Leiterbahn** (L), oben beim Verhalten **Wegschieben** wählen (Standard).
2. Einfach durch eine Gasse ziehen, in der schon Bahnen liegen: Die Vorschau zeigt, wohin sie ausweichen (gestrichelt), ihre alte Lage wird ausgeblendet.
3. Klick setzt die neue Bahn **und** übernimmt die verschobenen. **Strg+Z** nimmt beides in einem Schritt zurück.

- Geschoben werden ganze **Leiterbahnzüge** zwischen Pads, Vias und Abzweigen. Ihre Enden bleiben an den Pads, nur das Stück neben der neuen Bahn macht einen 45°-Bogen.
- Wer geschoben wird, schiebt weiter (bis zu vier Bahnen hintereinander).
- **Pads, Vias und die Platinenkante** bewegen sich nie. Müsste eine Bahn dorthin ausweichen, quer über die neue Bahn springen oder sitzt ihr Pad direkt daneben, wird nicht geschoben – dann läuft die Bahn außen herum (Weg außen herum) oder die Vorschau wird rot.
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

![„Alle 26 Netze verlegen“ auf der Demo-Platine ohne Leiterbahnen, im zweiten Durchgang](img/layout-routejob.jpg)
*„Alle 26 Netze verlegen“ auf der Demo-Platine ohne Leiterbahnen, im zweiten Durchgang*

**1** Was gerechnet wird, darunter der Fortschritt über alle Durchgänge · **2** Schritt, gerade verlegtes Netz und die Zeit seit dem Start · **3** Durchgang und wie viele Verbindungen im bisher besten offen blieben · **4** Stoppen und behalten übernimmt den besten Zwischenstand · **5** Abbrechen (Esc) lässt die Platine, wie sie war

- **Abbrechen** oder **Esc** beendet die Rechnung – die Platine bleibt unverändert.
- **Stoppen und behalten** übernimmt den besten Zwischenstand. Der Knopf wird frei, sobald es einen gibt.
- Während der Rechnung bleiben Rechner, Assistent, Hilfe und Befehlspalette bedienbar.
- Wer das Layout verlässt, bricht die Rechnung ab – die Platine bleibt unverändert, eine Meldung weist darauf hin.

#### Pads an die Fläche anbinden

Hat ein Netz eine Kupferfläche auf der anderen Lage (typisch: Masse unten), bekommt mit **…-Pads an Fläche anbinden** jedes SMD-Pad eine kurze Zuleitung und ein Via. Gesetzt wird nur, wo beides den Regelabstand hält – und möglichst so, dass die Nachbarpins ihren Weg nach außen behalten. Pads ohne Platz werden genannt.

> 💡 **Tipp:** Alles, was BoardLab selbst verlegt, hält den Regelabstand und bleibt im 45°-Raster. Die Demo-Platine ist genau so entstanden.

#### Innere Masseebenen bleiben frei

Trägt eine Innenlage eine Massefläche über mindestens 40 % der Platine, legt BoardLab dort keine anderen Netze hinein: Jede Bahn schnitte einen Schlitz in den Rückweg der Signale darüber. Vias gehen weiter hindurch. Versorgungsflächen nutzt der Router nur, wenn es sonst keinen Weg gibt. Bleibt deshalb etwas offen, steht es in der Meldung. Bahnen von Hand sind weiter erlaubt; unter **Regeln** gibt **Router darf durch innere Masseebenen** die Ebenen frei.

Eine Versorgungsfläche auf einer Innenlage, zu der noch kein Via führt, bekommt beim Verlegen Vias an den Pads ihres Netzes. Antennenleitungen (Netzklasse **RF** oder am Antennenanschluss erkannt) halten mehr Abstand, wo Platz ist, und bekommen neben sich eine Reihe Masse-Vias.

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
4. Eine kleine Fläche, die du in eine größere eines anderen Netzes zeichnest, füllt zuerst; unter **Vorrang** lässt sich das ändern. Bleibt eine Fläche leer, steht dort der Grund.
5. Werkzeug **Via**: Klick auf eine Bahn, ein Pad oder in eine Fläche setzt eine Durchkontaktierung.

> 💡 **Tipp:** Eine durchgehende Massefläche auf der Unterseite ist der einfachste Weg zu einer ruhigen Platine. Unter „Feinschliff → Via-Stitching" verbindet BoardLab Flächen auf zwei Lagen im Raster.

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Beschriftung bearbeiten: Texte, Bezeichner und Logos verschieben, drehen, skalieren](#t-layout-labels) · [EMV-Analyse](#t-emc)

<a id="t-blind-vias"></a>
### Sacklöcher und verdeckte Vias

*Vias, die nicht durch die ganze Platine gehen: Einlesen, Rechnen und Fertigungsdaten beherrscht BoardLab, bestellen kannst du sie nur als HDI-Auftrag.*

Ein **Sackloch** verbindet eine Außenlage mit einer Innenlage. Ein **verdecktes Via** verbindet nur Innenlagen. BoardLab übernimmt sie aus KiCad, Altium und den anderen lesbaren Formaten mit ihren Lagen.

- Regelprüfung, Kriechstrecken, Strom und Wärme rechnen das Via nur auf den Lagen, die es wirklich verbindet.
- Im **Röntgenbild** der 3D-Ansicht sind sie violett.
- In den Fertigungsdaten bekommt jede Lagenspanne eine eigene Bohrdatei.

> ⚠️ **Achtung:** JLCPCB fertigt sie nur im HDI-Auftrag: Sacklöcher mit 0,075 bis 0,15 mm, verdeckte Vias mit 0,1 bis 0,55 mm Bohrung (abgelesen am 25.12.2026). Die Bestellampel weist darauf hin. Für normale Platinen bis vier Lagen sind durchgehende Vias billiger und genügen fast immer.

Siehe auch: [Kupferflächen und Vias](#t-layout-pour) · [Strom je Via](#t-current-vias) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [3D-Ansicht](#t-view)

<a id="t-layout-outline"></a>
### Platinenumriss – auch frei geformt aus SVG oder DXF

*Rechteck, abgerundet, frei gezeichnet oder aus einer Zeichnung übernommen.*

1. Werkzeug **Umriss**.
2. Rechts Breite, Höhe und Eckenradius eintragen – oder die **Ecken ziehen**. Doppelklick auf eine Kante fügt eine Ecke ein, Rechtsklick entfernt sie.
3. **Umriss aus SVG oder DXF …** übernimmt eine Zeichnung: Die größte geschlossene Kontur wird der Umriss, alle Konturen darin werden Ausschnitte. Ausgeblendete Ebenen und Elemente zählen nicht mit, BoardLab nennt ihre Zahl.
4. Bei „Zeichnung: Breite" die gewünschte Breite in mm eintragen; 0 übernimmt die Größe aus der Datei.

> 💡 **Tipp:** So lässt sich die Platine passend zum Gehäuse fräsen lassen: Umriss im CAD als DXF ausgeben und hier einlesen.

> ⚠️ **Achtung:** Kurven werden in kurze Geradenstücke zerlegt. Für die Fertigung ist das ohne Belang.

Siehe auch: [Ecken abrunden](#t-layout-fillet) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab)

<a id="t-layout-fillet"></a>
### Ecken abrunden

*Jede Ecke von Umriss und Ausschnitten mit einem Radius runden, ändern oder wieder spitz machen.*

1. Im Werkzeug **Auswahl** auf eine Ecke der Platine klicken – am Umriss oder an einem Ausschnitt. Ein kleines Fenster fragt: **Nur diese Ecke** oder **Alle Ecken**.
2. An der Ecke erscheint ein Maßfeld: **Radius eintippen** – die Rundung ist sofort gestrichelt zu sehen. Oder den **Griff** an der Bogenmitte schräg nach innen ziehen, wie eine Bildecke in Word.
3. Solange noch nicht bestätigt ist: **weitere Ecken anklicken**, sie bekommen denselben Radius. **Strg+Klick** auf eine gewählte Ecke wählt sie wieder ab.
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

Siehe auch: [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [3D-Modell für Fusion 360 & Co. (STEP)](#t-step-export) · [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch)

<a id="t-layout-coords"></a>
### Auf genaue Koordinaten setzen

*Bauteile, Vias, Texte und Logos per Zahl an eine Stelle setzen oder um einen festen Weg verschieben – mit wählbarem Nullpunkt.*

1. Ein Bauteil, ein Via, einen Text oder ein Logo anklicken.
2. Rechts unter **Auswahl** (bzw. bei der Beschriftung) **Position X / Y** eintippen, Komma oder Punkt ist gleich. Mit **Enter** oder beim Verlassen des Felds springt das Teil dorthin, Esc verwirft die Eingabe. Bei Bauteilen gehen angeschlossene Leiterbahnen mit.
3. Bei Bauteilen auch die **Drehung** als Zahl, z. B. 45°.
4. Mehrere Teile gewählt: Weg in X und Y eintragen und **Verschieben um** – alles wandert genau so weit.

![Kondensator C1 gewählt: Position und Drehung als Zahl](img/layout-coords.jpg)
*Kondensator C1 gewählt: Position und Drehung als Zahl*

**1** Position X / Y und Drehung – eintippen, Enter setzt das Bauteil dorthin · **2** Nullpunkt der Koordinaten · **3** Das gewählte Bauteil

- **Nullpunkt** wählen: *Platine links unten* mit y nach oben (Standard), *links oben* mit y nach unten, oder *absolut* wie in der KiCad-Datei.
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

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Bauteile platzieren und verschieben](#t-layout-move) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab)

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

1. Schritt **Layout**: links die Tafel **Anzeige** (A) öffnen und bei **Kupferlagen** auf die gewünschte Zahl klicken.
2. Das Fenster zeigt den neuen Querschnitt (grün = kommt dazu, rot durchgestrichen = fällt weg), den Preis vorher → nachher und eine **Empfehlung** für deine Platine.
3. Bei neuen Innenlagen wählen, welche Fläche drauf kommt (Vorschlag: oben GND, darunter die Versorgung) – oder „frei für Leiterbahnen".
4. Fallen Lagen weg, steht da, was dort liegt. Leiterbahnen werden auf die nächste Lage **verschoben, wo Platz ist** – der Rest wird gleich **neu verlegt**. Alternativ alles neu verlegen oder nur löschen.
5. **Auf … Lagen umstellen**. Gefällt es nicht: **Strg+Z**.

![Von 2 auf 4 Lagen](img/layers-change.jpg)
*Von 2 auf 4 Lagen*

**1** Lagenzahl – Klick öffnet die Vorschau · **2** Neue Lagenzahl · **3** Querschnitt: grün umrandet = neu · **4** Preis für 5 Platinen vorher → nachher · **5** Fläche je neuer Innenlage

- **Bedrahtete Pads und Vias** reichen automatisch durch alle Lagen.
- **Innenlagen** werden immer lückenlos durchnummeriert (Innen 1, Innen 2 …). Fällt eine mittlere weg, rücken die anderen nach.
- Flächen auf wegfallenden Innenlagen verschwinden mit der Lage – die Platine hat dann ja keine solche Fläche mehr.
- Hat eine Innenlage noch keine Fläche, erscheint bei den Lagen ein Knopf **„+ GND / … -Fläche innen"** – z. B. nachdem der Schaltplan auf die Platine übernommen wurde.
- Bei **1 Lage** gibt es keine Vias und keine Bauteile unten; BoardLab sagt vorher, was dem im Weg steht.

> 💡 **Tipp:** Unsicher? Mit 2 Lagen anfangen. Wird es beim Verlegen zu eng, auf 4 umstellen – die bisherigen Leiterbahnen bleiben, und „Alle verlegen" hat dann viel mehr Platz.

Siehe auch: [Lagen und Anzeige](#t-layout-layers) · [Leiterbahnen verlegen](#t-layout-route) · [Kupferflächen und Vias](#t-layout-pour) · [Preisschätzung und günstigere Teile](#t-bom-price)

<a id="t-layout-layers"></a>
### Lagen und Anzeige

*In der Tafel „Anzeige" (Taste A) Lagen aktiv machen, ausblenden und Objekte ein- und ausschalten.*

- Ein Klick auf eine Kupferlage macht sie **aktiv**: Neue Bahnen und Flächen landen dort. Die Tasten **1 bis 9** tun dasselbe.
- Das **Auge** blendet eine Lage aus oder ein, ebenso Umschalt+Ziffer. **Nur aktive** blendet die anderen Kupferlagen aus.
- Ein Klick auf **Druck oben** oder **Druck unten** startet das Textwerkzeug. Ein Klick auf **Umriss** öffnet die Skizze auf dem Umriss.
- Unter **Objekte** schaltest du Raster (G), Pads, Vias, Flächen, Luftlinien, Sperrflächen und Netznamen (H). **Inaktive Lagen abdunkeln** (D) hebt die aktive Lage hervor.
- **Kupferlagen 1 · 2 · 4 · 6** ändert die Lagenzahl. BoardLab zeigt vorher, was sich ändert.

> 💡 **Tipp:** Taste **T** startet die Beschriftung auf der Druck-Lage der aktiven Seite.

Siehe auch: [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Layout: Überblick](#t-layout) · [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish)

<a id="t-sketch"></a>
### Skizzieren mit Maßen und Abhängigkeiten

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

Siehe auch: [Skizze: Abhängigkeiten](#t-sketch-constraints) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project) · [Ecken abrunden](#t-layout-fillet)

<a id="t-sketch-constraints"></a>
### Skizze: Abhängigkeiten

*Geometrische Bedingungen wie waagerecht, tangential oder gleich.*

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

Siehe auch: [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims)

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
- Ein Maß, mit dem sich die Kontur selbst kreuzen oder umklappen würde, wird abgelehnt.

Siehe auch: [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Abhängigkeiten](#t-sketch-constraints)

<a id="t-sketch-modify"></a>
### Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster

*Die täglichen CAD-Werkzeuge – alle mit Abhängigkeiten, damit das Ergebnis bemaßbar bleibt.*

- **Stutzen (K):** Mit der Maus über ein Element fahren – rot ist das Stück bis zu den nächsten Schnittpunkten. Klick entfernt es. Ohne Schnittpunkt verschwindet das ganze Element, ein Kreis wird zum Bogen. Die neuen Enden bleiben auf der schneidenden Kante.
- **Dehnen (E):** Linie nahe dem Ende anklicken, das wachsen soll – sie verlängert sich bis zur nächsten Kante.
- **Versatz (O):** Abstand rechts eintragen, dann eine Kontur anklicken; der ganze zusammenhängende Zug wird parallel kopiert. Positiv = nach außen, negativ = nach innen. Ecken werden verlängert, Rundungen bleiben konzentrisch. Ist der Abstand größer, als die Kontur nach innen hergibt, lehnt BoardLab ihn ab. **Ein** Versatzmaß treibt die ganze Kontur – Doppelklick ändert alle Seiten zugleich.
- **Spiegeln (M):** Elemente anklicken, Enter, dann die Spiegelachse (eine Linie, gern eine Konstruktionslinie). Das Spiegelbild bleibt symmetrisch: Änderungen am Original wandern mit.
- **Rechteckmuster:** Elemente anklicken, Anzahl und Abstand in x/y eintragen, „Muster anlegen". Je Richtung trägt ein Maß den Abstand; alle Kopien haben die Größe des Originals.
- **Kreismuster:** Elemente anklicken, Anzahl und Winkel (360° = rundum) eintragen, Enter, dann den Mittelpunkt (Punkt oder Kreis) anklicken. Teilkreis und Teilung sind bemaßbar.

> 💡 **Tipp:** Typisch: Befestigungsloch Ø 3,2 einmal zeichnen und bemaßen, dann Rechteckmuster 2 × 2 – ändert sich die Platinengröße, nur die beiden Abstandsmaße anpassen. Für einen Fräsrand den Umriss projizieren und mit −0,5 mm versetzen.

> ⚠️ **Achtung:** Vorher gewählte Elemente (Auswählen, Umschalt) übernimmt jedes dieser Werkzeuge direkt.

Siehe auch: [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze: Umriss und Bohrungen projizieren](#t-sketch-project)

<a id="t-sketch-params"></a>
### Skizze: Parameter und Formeln

*Benannte Größen – jedes Maß darf eine Formel sein, eine Änderung zieht alles nach.*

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

Siehe auch: [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims) · [Skizze ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster](#t-sketch-modify) · [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Bohrungen, Kupferflächen, Sperrbereiche](#t-sketch-features)

<a id="t-sketch-features"></a>
### Skizze: Bohrungen, Kupferflächen, Sperrbereiche

*Kreise werden Bohrungen, geschlossene Konturen Kupferflächen oder Sperrbereiche – fest verknüpft, Maße bewegen sie mit.*

1. Mit **Auswählen** einen Kreis anklicken (Umschalt = mehrere).
2. Rechts unter **Auf die Platine** wählen: ohne Haken eine Bohrung ohne Kupfer (NPTH), mit **Durchkontaktiert** eine Bohrung mit Kupferring und Netz, z. B. GND. **Als Bohrung** legt sie an (H1, H2 …).
3. Für Flächen eine Kante einer geschlossenen Kontur anklicken – die ganze Kontur gehört dazu. Netz und Lage wählen, dann **Als Kupferfläche**. **Als Sperrbereich** hält stattdessen Kupfer heraus: auf einer Lage oder auf allen.

Die Verknüpfung bleibt bestehen: Ein geändertes Maß oder ein Parameter verschiebt Bohrungen und Flächen sofort mit, Flächen werden neu gefüllt. In der Liste rechts zeigt ein Klick, was wohin gehört, **×** löst die Verknüpfung (das Teil auf der Platine verschwindet, die Skizze bleibt).

> ⚠️ **Achtung:** Leiterbahnen, Vias und Pads in einem Sperrbereich meldet die Regelprüfung als Fehler. Verknüpfte Elemente zählen nicht mehr zum Umriss oder zum Druck.

Siehe auch: [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Skizze: Parameter und Formeln](#t-sketch-params) · [Skizze: Bemaßen – Länge, Abstand, Winkel, R und Ø](#t-sketch-dims)

<a id="t-sketch-project"></a>
### Skizze: Umriss und Bohrungen projizieren

*Bestehende Geometrie fest in die Skizze holen – mit Mittelpunkten der Radien.*

- **Umriss und Bohrungen projizieren** holt Umriss, Ausschnitte und Bohrungen als lila Geometrie in die Skizze. Runde Ecken werden zu echten Bögen mit sichtbarem Mittelpunkt, Bohrungen zu Kreisen.
- An Projiziertes lässt sich bemaßen und einrasten – z. B. „Text 3 mm vom Rand" oder „Ausschnitt mittig zur Bohrung".
- **Umriss in Skizze übernehmen** holt den Umriss dagegen **bearbeitbar** – mit Abhängigkeiten (waagerecht, senkrecht, tangential) und einfach umzubemaßen.

Siehe auch: [Skizzieren mit Maßen und Abhängigkeiten](#t-sketch) · [Platinenumriss – auch frei geformt aus SVG oder DXF](#t-layout-outline) · [Ecken abrunden](#t-layout-fillet)

<a id="t-layout-drc"></a>
### Regelprüfung im Layout

*Prüft laufend Abstände, Breiten, Bohrungen, Kanten und offene Verbindungen gegen die Grenzen von JLCPCB.*

Die Regelprüfung läuft bei jeder Änderung mit. Oben steht die Summe, darunter jede Art von Befund zum Aufklappen. **Ein Klick auf einen Eintrag springt zur Stelle.**

- **Rot (Fehler)**: so nicht fertigbar oder elektrisch falsch – Kurzschluss, zu kleiner Abstand, offene Verbindung.
- **Gelb (Hinweis)**: fertigbar, aber ansehen – etwa knapper Restring, Druck über einem Pad oder eine Leiterbahn, die nicht waagerecht, senkrecht oder 45° läuft.
- **Vorgabe der Datei**: Die eingelesene Datei verlangt mehr als der Fertiger. Das ist ein Hinweis, solange der Fertiger es bauen kann.
- Gemeldet werden auch: Löcher ohne Hülse, die fremdes Kupfer anschneiden, Kupfer neben der Platine oder in einem Ausschnitt, Lötpads ohne Öffnung im Lötstopp, ein Umriss, der sich selbst kreuzt, und zwei Vias an einer Stelle.
- **Fräskontur**: Ausschnitte, die über den Rand ragen oder sich überlappen, Schlitze schmaler als der Fräser (1 mm), Stege der Platine unter 0,5 mm und Löcher ohne Kupfer, die weniger als 0,5 mm vor der Kante sitzen oder sie anschneiden. Die 0,5 mm sind ein Richtwert, keine Angabe des Fertigers.
- **Abstand zur Kante** hat zwei Werte: den kleinsten erlaubten und den empfohlenen für Leiterbahnen (EasyEDA gibt oft beide vor). Bahnen dazwischen stehen als Hinweis da.
- Bekommt ein Pad in einer Kupferfläche keinen Steg, steht der Grund dabei.

**Abstand für die Spannung:** Ab mehr als 30 V zwischen zwei Netzen rechnet BoardLab den nötigen Abstand nach IPC-2221 Ausgabe A, Tabelle 6-1, selbst, auch wenn deine Regel weniger verlangt. Die Spannung kommt aus dem Netznamen, der Schaltung oder deiner Angabe. Ist nur eine Seite bekannt, zählt die andere als 0 V, und es bleibt bei einer Warnung. Pads desselben Bauteils sind Sache des Gehäuses und zählen nicht, ebenso die Leiter bis 0,5 mm hinter dem Pad; der Rest jeder Bahn und Fläche zählt. Stehen die Pads selbst enger als nötig, sagt das ein Hinweis je Bauteil: Dann hilft nur ein anderes Gehäuse, eine Vergussmasse oder ein Schutzlack. Damit auch das Verlegen den Abstand einhält, leg für das Netz eine Netzklasse an.

**Welche Spalte gilt:** Innen gilt B1, für blanke Pads verschiedener Teile ab 50 V A6, außen B4. B4 meint in Ausgabe A einen dauerhaften Schutzlack. Ausgabe C verlangt unter normalem Lötstopplack mehr: 0,3 statt 0,13 mm bis 100 V, 0,8 statt 0,4 mm bis 300 V (Zahlen aus zweiter Hand). Liegt ein Abstand dazwischen, steht dort ein Hinweis „je nach Ausgabe der Norm zu knapp“, keine Warnung. Er ändert das Urteil im Gutachten nicht. Bei Feuchte, Schmutz oder wenn du nach Ausgabe C bauen musst, nimm den größeren Wert.

#### Netzspannung

Führt die Platine 230 V (Netze wie L, N, AC_L oder über Sicherung und Varistor erkannt), prüft BoardLab die **Kriechstrecken** nach IEC 60664-1 (250 V, Verschmutzungsgrad 2, FR4):

- Unter **2,5 mm** zur Kleinspannung (GND, +5V, 3V3, Signale): **Fehler** – nicht einmal Basisisolierung.
- Unter **5 mm**: **Hinweis** – reicht nur, wenn die Kleinspannungsseite nicht berührbar ist (kein USB, kein Stecker, kein Taster nach außen).
- Liegt ein **Frässchlitz** (mindestens 1 mm breit) dazwischen, wird der Kriechweg um den Schlitz herum gemessen; dazu kommt die Luftstrecke quer darüber: 1,5 mm Basis-, 3 mm verstärkte Isolierung.
- Die Zahlen gelten für Geräte mit Stecker. Bei **fest verdrahteten** Geräten (Regeln und Netzklassen → Netzanschluss) sind es 3 mm und 5,5 mm Luftstrecke.
- Zwischen L und N wird ab 2,5 mm nicht mehr gemeldet; darunter ein Hinweis.
- Hinter einem Gleichrichter gilt die Spannung aus dem Netznamen, zum Beispiel +325V. Fehlt sie, wird mit 250 V geprüft und eine offene Frage gestellt. An 230 V mit Elko sind es rund 325 V, hinter einer Leistungsfaktorkorrektur etwa 400 V, an Drehstrom etwa 565 V. Darum das Netz nach seiner Spannung benennen.

#### Kupfer ohne Netz, Lotpaste, Sperrbereiche

- **Kupferzeichnungen, Texte und Flächen ohne Netz** zählen mit: Verbinden sie zwei Netze, ist das ein Kurzschluss. Liegt so ein Teil nur auf einem Netz, kommt der Hinweis, es dem Netz zuzuweisen.
- **Lotpaste**: SMD-Pads ohne Öffnung in der Schablone werden genannt – dort fehlt im Reflow-Ofen das Lot.
- **Sperrbereiche** aus KiCad und EasyEDA gelten je Art: Bahnen, Vias, Pads, Flächen oder Bauteile.

> ⚠️ **Achtung:** Die Prüfung ist eine Hilfe mit Normstelle, keine Sicherheitsfreigabe. Für Geräte am Netz gelten zusätzlich die Produktnormen (z. B. EN 62368-1) – im Zweifel prüfen lassen.

> 💡 **Tipp:** Geprüft wird gegen das Fertigungsprofil unter „Regeln und Netzklassen". Dort stehen die Grenzen des Herstellers und woher sie stammen.

> ⚠️ **Achtung:** Nennt kein Netzname Netzspannung, prüft BoardLab auch keine Kriechstrecken. Steht auf der Platine zum Beispiel „AC_LINE", weist der Import darauf hin.

Siehe auch: [Fertigung und Bestückung: was der Fertiger beanstanden würde](#t-check-dfm) · [Regeln und Netzklassen](#t-layout-rules) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-layout-rules"></a>
### Regeln und Netzklassen

*Mindestabstand, Bahnbreite und Via-Größe festlegen – allgemein und für einzelne Netze.*

1. Im Layout rechts **Regeln und Netzklassen** aufklappen.
2. Oben die **Fertigung** wählen (Lagenzahl, Kupferdicke). Darunter stehen die Grenzen des Herstellers.
3. **Kupferabstand**, **Leiterbahn ab / neu**, **Via Ø / Bohrung ab** und **Abstand zur Kante** gelten für alle Netze. Bei der Leiterbahn steht links die schmalste erlaubte Breite (gegen sie prüft die Regelprüfung), rechts die Breite für neue Bahnen. Beim Kupferabstand fragt BoardLab ab 2 mm nach, ob das wirklich für alle Netze gelten soll.
4. **Restring Via ab**, **Bohrung zu Bohrung** und **Kupfer zu Bohrung** leer lassen, dann gilt die Grenze des Fertigers.
5. Unter jeder Regel steht, woher der Wert kommt: aus der Datei, vom Fertiger, als Vorgabe oder von Hand. Fehlt bei KiCad die Projektdatei `.kicad_pro`, erscheint ein Hinweis.
6. **Beliebige Winkel zulassen** ist normalerweise aus: Leiterbahnen nur in 0°, 45° und 90°.
7. **Netzklasse anlegen**: Namen vergeben, Netze eintragen (z. B. `+5V, GND, V*`), dann Abstand, Breite, Strom und Größe neuer Vias für diese Netze. **intern** ist der Abstand zwischen den Netzen der Klasse, etwa L gegen N.
8. Führt die Platine Netzspannung, steht hier auch der **Netzanschluss**: „mit Stecker“ (Überspannungskategorie II) oder „fest verdrahtet“ (Kategorie III, größere Luftstrecken).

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

Gerechnet wird nach IPC-2221 für die eingestellte Erwärmung (üblich +10 °C). Angenommen ist der volle Netzstrom in jedem Stück – wo sich der Strom verzweigt, ist das streng. Die genaue Verteilung rechnet der Schritt **Strom & Wärme**.

**Vias:** Ist das Netz in **Strom & Wärme** gerechnet (und die Platine seither unverändert), zählt der tatsächliche Strom je Via. Sonst steht dort „ohne Stromverteilung: Abschätzung, Worst Case" – ein einzelnes Via müsste den ganzen Netzstrom tragen. Als **zu schwach** gilt es dann nur, wenn auch alle Vias des Netzes im Umkreis von 5 mm zusammen nicht reichen (Richtwert).

> ⚠️ **Achtung:** Liegt unter einer breiten Außenbahn keine Kupferfläche, wird sie deutlich wärmer, als die Norm IPC-2221 vermuten lässt. Der Rechner berücksichtigt das mit dem Häkchen **Unter der Bahn liegt keine Kupferfläche**. „nicht bewertet" steht bei Bahnen und Vias neben einer Leistungsfläche: Die rechnet erst **Strom & Wärme**.

> 💡 **Tipp:** Der Strom lässt sich auch in einer Netzklasse angeben – dann gilt er für alle Netze der Klasse.

Siehe auch: [Regeln und Netzklassen](#t-layout-rules) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-calc"></a>
### Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände

*Bahnbreite für einen Strom, was ein Via trägt, Breite für 50 Ω, Abstand nach Spannung, Normwerte und Spannungsteiler – mit Bereich und als Regel übernehmbar.*

Der Knopf **Rechner** in der Kopfzeile öffnet eine Tafel am rechten Rand. Sie bleibt offen, während du weiterarbeitest. **Esc** schließt sie. Die Eingaben bleiben bis zum nächsten Mal erhalten.

![Der Rechner mit dem Netz +12V](img/calc.jpg)
*Der Rechner mit dem Netz +12V*

**1** Die sechs Rechner · **2** Eingaben: Netz, Strom, Erwärmung, Kupfer, Länge, Umgebung · **3** Ergebnis: nötige Breite und der aufgerundete Wert für die Regel · **4** Als Regel übernehmen: Ziel wählen, Vorschau ansehen, ein Klick

#### Leiterbahn

- **Dauerstrom** und erlaubte **Erwärmung** eintragen, üblich sind 10 °C. Mit einer **Länge** kommen Widerstand, Spannungsabfall und Verlust dazu.
- Liegt unter der Bahn keine Kupferfläche, das Häkchen **Unter der Bahn liegt keine Kupferfläche** setzen. BoardLab rechnet dann auch nach den Messungen der IPC-2152 und nimmt die größere Breite.

#### Via

**Bohrung** und Wanddicke eintragen. Der Rechner zeigt, was ein Via dauerhaft trägt und wie viele du für deinen Strom brauchst. Vorbelegt ist die Wanddicke, die für diese Platine gilt.

#### Impedanz

1. Den **Lagenaufbau** wählen, bei vier und sechs Lagen die Aufbauten von JLCPCB.
2. **Lage** und **Ziel** eintragen: 50 Ω einzeln, 90 Ω für USB, 100 Ω für Ethernet. Oder umgekehrt eine Breite eingeben und den Wert ablesen.
3. Für ein **Differenzpaar** den Abstand der Bahnen eintragen oder ein Paar aus dem Projekt wählen.
4. **Masse daneben im Abstand** immer eintragen, wenn auf derselben Lage Massefläche neben der Bahn liegt.

Gerechnet wird das elektrische Feld im Querschnitt, mit Lötstopplack und schrägen Ätzkanten. Der Bereich zeigt, was die üblichen Fertigungstoleranzen ausmachen.

> ⚠️ **Achtung:** Auf zwei Lagen ändert die Masse daneben sehr viel. Beispiel: eine 1 mm breite Bahn hat 82 Ω ohne und 48 Ω mit Masse im Abstand von 0,2 mm.

#### Abstand nach Spannung

- **Spannung** eintragen, bei Wechselspannung den Haken setzen. Die Tabelle zeigt den Mindestabstand für Bahnen ohne Lack, blanke Pads und Anschlüsse, Lötstopplack, Schutzlack, Innenlagen und große Höhe. Ein Klick wählt die Zeile.
- Für blanke Pads gilt mehr als für Bahnen unter Lack: bei 24 V zum Beispiel 0,25 mm. Unter Lötstopplack verlangt die neuere Ausgabe C von 2023 bei 230 V Wechselspannung 1,6 mm. Diese Spalte stützt sich auf eine Zweitquelle, die Norm selbst lag nicht vor.
- Bei Netzspannung stehen darunter Kriech- und Luftstrecke für Basis- und verstärkte Isolierung: Gerät mit Stecker an 230 V Kriechstrecke 2,5 / 5,0 mm und Luftstrecke 1,5 / 3,0 mm. Fest angeschlossen, zum Beispiel im Schaltschrank, 3,0 / 5,5 mm für beide. Zwischen Außenleitern mit 400 V beträgt die Kriechstrecke 4,0 / 8,0 mm. Das gilt für FR4, Verschmutzungsgrad 2, bis 2000 m Höhe.
- Als Regel übernimmt BoardLab bei Netzspannung mindestens die Kriechstrecke. **verstärkt** gilt, wenn die andere Seite berührbar ist, sonst reicht **Basisisolierung**. Gleichspannung bis 120 V zählt noch als Kleinspannung; ihre Netzklasse heißt nach der Spannung.

#### E-Reihen und Spannungsteiler

Unter **E-Reihen** einen Wert wie `4k7` eintragen, der Rechner nennt den nächsten Normwert darunter und darüber. Unter **Teiler** stehen passende Paare R1 und R2 mit Abweichung und Querstrom, auch für die Rückführung eines Reglers. Auch sehr ungleiche Teilungen wie 400 V auf 2,5 V gehen. Trifft kein Paar das Ziel oder wird der Teiler warm, steht das darunter.

#### Als Regel übernehmen

Ziel wählen: ein Netz, eine Netzklasse oder die Grundregel. Die Liste zeigt vorher, was sich ändert. **Regelprüfung vorher/nachher** zählt die Befunde. Strg+Z im Layout macht es rückgängig.

Quellen: IPC-2221A und IPC-2221C (Strom und Abstand), IPC-2152 (Messungen an Bahnen), IEC 60664-1 (Kriech- und Luftstrecken), IEC 60063 (E-Reihen), Lagenaufbauten von JLCPCB.

Siehe auch: [Strom je Leiterbahn](#t-layout-current) · [Regeln und Netzklassen](#t-layout-rules) · [Längenabgleich und Differenzpaare](#t-layout-length) · [Woher ein Wert kommt und was der Bereich bedeutet](#t-basis) · [Wie genau sind die Rechnungen?](#t-accuracy)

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

1. Heißen Netze wie `USB_DP`/`USB_DM`, `D+`/`D−`, `CANH`/`CANL` oder `…_P`/`…_N`, steht das Paar unter **Am Namen erkannt** – **Übernehmen** drücken. Bekannt sind USB, Ethernet, HDMI, PCI Express, MIPI, LVDS, SATA, CAN und RS-485. An einem HDMI-Stecker genügen auch die kurzen Namen wie `CK_P`/`CK_N` und `D0_P`/`D0_N`.
2. Tragen die Netze keine sprechenden Namen, sucht BoardLab nach Pinnamen an Buchse, Übertrager, PHY und Transceiver. Das steht unter **Vermutet, bitte prüfen** und wird nie von allein übernommen.
3. Von Hand: im Layout je eine Leiterbahn beider Netze auswählen, dann **… als Differenzpaar eintragen**.
4. **Schnittstelle** und **Zielimpedanz** lassen sich je Paar ändern. Die meisten Zielwerte sind Richtwerte; das Datenblatt des Bausteins geht vor. CAN und RS-485 sind langsam: Länge und Impedanz sind dort auf der Platine unkritisch.
5. **Abstand** ist der freie Spalt zwischen den beiden Bahnen, **Breite** die Bahnbreite im Paar (0 = wie eingestellt). Beides liefert der **Rechner** unter Impedanz. Masse neben dem Paar misst BoardLab an der Platine und rechnet sie mit.
6. Mit dem Werkzeug **Leiterbahn** auf ein Pad des Paars klicken: Der Partner startet am Nachbarpad mit, beide laufen im festen Abstand. Kurz vor dem Ziel mit Doppelklick beenden und die letzten Stücke einzeln verlegen.
7. **Unterschied bis** ist der erlaubte Längenunterschied; **Angleichen** verlängert das kürzere Netz.

> 💡 **Tipp:** Gemessen wird der **Signalweg** von Bauteil zu Bauteil, in Vias der Höhenunterschied der benutzten Lagen. Stichleitungen zu Prüfpunkten, Widerständen und Kondensatoren zählen nicht mit. Hängen mehr als zwei Bauteile am Netz, gilt der längste Weg; der Zeiger auf dem Eintrag zeigt, von wo nach wo. Lässt sich kein eindeutiger Weg bestimmen, steht dort „Summe aller Bahnen“. Ansicht, Prüfung und Layoutnote nehmen denselben Wert.

Abweichungen erscheinen auch in der **Regelprüfung** unter „Länge und Paare". Sie misst dort auch den **Abstand der beiden Bahnen** und meldet, wenn er auf mehr als 2 mm vom eingetragenen Wert abweicht. An Pads und Vias darf das Paar auffächern. Bei langsamen Bussen wie CAN zählt der Abstand nur, wenn du ihn selbst eingetragen hast.

Siehe auch: [Leiterbahnen verlegen](#t-layout-route) · [Regelprüfung im Layout](#t-layout-drc) · [Regeln und Netzklassen](#t-layout-rules) · [Netzübersicht: alle Netze mit Länge, Vias und Stand](#t-layout-nets) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-layout-nets"></a>
### Netzübersicht: alle Netze mit Länge, Vias und Stand

*Tabelle aller Netze zum Suchen, Sortieren und Hervorheben – dazu eigene Farben für Netze und Netzklassen.*

1. Im Layout **N** drücken oder links den Reiter **Netze** wählen. Doppelklick auf den Rand macht die Tafel breit genug für die ganze Tabelle.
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
- In der Tafel **Anzeige** schaltet **Netzfarben** die Farben aus und wieder an.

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

> 💡 **Tipp:** Ob ein Fertiger Passermarken verlangt, hängt vom Auftrag ab. Die Bestellampel weist nur bei feinem Raster (z. B. 0,5 mm) darauf hin. Unter **Prüfung → Befunde** setzt sie dann auch ein Klick beim Befund.

> ⚠️ **Achtung:** Prüfpunkte in einer Kupferfläche sind erst nach dem Neufüllen angeschlossen. „Setzen" füllt deshalb immer neu. Eine Fläche mit **Pads anschließen: gar nicht** schließt auch den Prüfpunkt nicht an – dort schlägt BoardLab nur Plätze auf Leiterbahnen und Stichleitungen vor.

Siehe auch: [Feinschliff: Teardrops, Via-Stitching, Prüfpunkte, Beschriftung, Logo](#t-layout-finish) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Regelprüfung im Layout](#t-layout-drc)

<a id="t-via-plating"></a>
### Hülse: Kupferdicke in Vias

*Ein Wert für die Kupferwand in Vias und Durchsteck-Pads – für Strom je Via, Belastbarkeit und Wärme durch die Platine.*

Unter **Regeln und Netzklassen** im Feld **Hülse (Via-Kupfer)** in µm. Leer bleibt der Wert des Fertigungsprofils: bei JLCPCB **18 µm** („Average Hole Plating Thickness", jlcpcb.com/capabilities/pcb-capabilities, abgelesen 09.12.2026). Zum Vergleich verlangt IPC-6012 im Mittel mindestens 20 µm (Klasse 2) bzw. 25 µm (Klasse 3).

Derselbe Wert gilt für die Stromverteilung (Widerstand jeder Hülse), für **Strom je Leiterbahn** (was ein Via trägt) und für die Wärmerechnung (Wärmeleitung durch die Hülse von oben nach unten). Projekte ohne eigenen Wert rechnen mit dem Profilwert.

> 💡 **Tipp:** Die Bohrung in der Datei gilt als fertiges Loch. Die Kupferwand liegt außen herum.

Siehe auch: [Regeln und Netzklassen](#t-layout-rules) · [Strom je Via](#t-current-vias) · [Wärme je Lage: Ober- und Unterseite, Innenlagen](#t-thermal-layers)

## Prüfen und Simulieren

<a id="t-checks"></a>
### Prüfung: alle Befunde auf einen Blick

*Sammelt Regelprüfung, Fertigung, Schaltung, Strom, Wärme und EMV in einer Liste – mit Grenze, Quelle und Abhilfe.*

Der Schritt hat vier Reiter: **Urteil** (kann die Platine so bestellt werden?), **Befunde** (die Liste), **Belastung** (die Belastungsprobe) und **Chips** (jeder Anschluss einzeln). Fang mit dem Urteil an.

![Schritt „Prüfung" mit dem Gesamturteil](img/verdict.jpg)
*Schritt „Prüfung" mit dem Gesamturteil*

**1** Die vier Reiter · **2** Das Gesamturteil · **3** Was dafür noch fehlt

Bei großen Platinen rechnet die Prüfung im Hintergrund. Solange steht **Wird geprüft …** da, und du kannst weiterarbeiten.

Liegt Bestückungsdruck auf Pads, nimmt ihn **Druck auf Pads aufräumen** beim Befund herunter: Die Zeichnungen der Bauformen enden vor den Pads, Bezeichner rücken neben ihr Bauteil. Zeichen für Pin 1 und Polung bleiben stehen und werden genannt.

Unter **Befunde** stehen oben vier Zahlen: **Fehler**, **Warnungen**, **Hinweise** und **nicht geprüft**. Darunter steht jeder Befund mit Erklärung. **Grenze und Quelle** klappt auf, wogegen geprüft wurde. Trifft derselbe Befund mehrere Bauteile, steht er einmal da, die übrigen dahinter unter „Ebenso". Stehen Bezeichner auf Pads, setzt **Bezeichner ordnen** sie gleich dort neben ihr Bauteil. Befunde mit Ort lassen sich **anklicken**: BoardLab springt ins Layout und zoomt auf die Stelle. **F8** geht zum nächsten.

- **Fehler**: muss vor der Bestellung weg. Fehler lassen sich nicht freigeben.
- **Warnung**: vor der Bestellung klären. Mit Begründung kannst du sie freigeben.
- **Hinweis**: viele Platinen werden so gebaut, ansehen lohnt sich.
- **nicht geprüft**: Eine Angabe fehlt. Das ist weder „in Ordnung" noch ein Fehler.
- **In Ordnung** steht nur bei Prüfungen, die wirklich gelaufen sind.

#### Was zusammenkommt

- **Fertigung**: Regelprüfung im Layout und die Prüfungen für Fertiger und Bestücker.
- **Schaltung**: Entwurfsprüfung mit Beschaltung, Auslastung der Bauteile und Energiepfad.
- **Strom**: Versorgungsnetze mit schmalen Engstellen. Dafür brauchen die Netze eine Stromangabe.
- **Wärme** und **EMV**: erst nachdem du dort gerechnet hast.

Unten steht die Tabelle **Netze und Strombelastbarkeit**: Dauerstrom, den die schwächste Bahn des Netzes bei 10 °C Erwärmung trägt. Das ist nicht immer die schmalste Bahn, denn innen ist das Kupfer oft dünner.

> ⚠️ **Achtung:** Eine Liste ohne Fehler ist keine Zusage, dass die Platine funktioniert. Was die Prüfungen nicht sehen, steht im Thema „Nicht geprüft: was das heißt und was offen bleibt".

Siehe auch: [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Kritik: die schlechtesten Stellen mit Nummern](#t-critique) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Belastungsprobe: hält die Platine an ihren Grenzen?](#t-stress-test) · [Chip für Chip: jeder Anschluss einzeln geprüft](#t-chip-review) · [Fertigung und Bestückung: was der Fertiger beanstanden würde](#t-check-dfm) · [Beschaltung, Auslastung und Energiepfad](#t-check-wiring) · [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [Warnungen freigeben](#t-waivers) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-verdict"></a>
### Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig

*Ein Satz für die ganze Platine. Er steht in der Prüfung, bei Stückliste & Export, im Entwurfsfenster und bei einer verbundenen KI gleich.*

- **Nicht fertig**: Etwas sperrt, zum Beispiel eine offene Verbindung, ein Fehler der Regelprüfung oder zu schmales Kupfer für den Strom. So nicht bestellen.
- **Schaltung nicht beurteilt**: Nichts sperrt, aber zu den Leistungsteilen oder zu Schaltern für hohe Spannung fehlen Ströme und Spannungen. Geprüft ist dann nur die Fertigung. Das Urteil nennt die Netze, deren Angaben am meisten klären. Trag sie unter „Strom & Wärme“ ein.
- **Fast fertig**: Nichts sperrt, aber es sind Punkte offen. Sie stehen darunter. Ohne abgeschlossene Prüfung durch eine KI bleibt es dabei, auch wenn sonst alles stimmt.
- **Bestellfertig**: Alles, was BoardLab prüfen kann, ist in Ordnung, und eine KI hat den jetzigen Stand geprüft. Was du selbst ansehen musst, steht unter **Vor dem Bestellen selbst bestätigen**.

Was **Strom & Wärme** gerechnet hat, zählt mit: Fließt der Strom an einer Stelle viel zu dicht, sperrt das. Änderst du das Kupfer dieses Netzes, bleibt der Punkt offen, bis du neu rechnest. Dasselbe gilt für Bauteile, die in der Schaltungssimulation überlastet sind, und für Änderungen an ihrer Schaltung.

**Prüfung durch eine KI:** Unter dem Urteil steht, ob sie fehlt, was noch offen ist oder wer geprüft hat. Mit **KI verbinden …** und **Prüfauftrag kopieren** geht es los; die KI beantwortet die Schaltung Zeile für Zeile. Änderst du danach etwas, ist nur die geänderte Stelle neu zu prüfen; Beschriftung, Farben und neue Nummern der Teile zählen nicht. Wegklicken lässt sich der Punkt nicht. Dateien speichern geht trotzdem, darin steht dann, dass keine KI fertig geprüft hat. Nimm ein starkes, aktuelles Modell: BoardLab sieht nur den gemeldeten Namen und kann nicht feststellen, wie gut eine KI ist.

**Hier nicht geprüft** nennt, nach Thema zusammengefasst, wozu BoardLab nichts sagen kann. Lies die Liste, bevor du bestellst: Ein gutes Urteil gilt nur für das Geprüfte.

Offene Punkte nimmst du mit Begründung hin, mehrere gleichartige auch zusammen. Schutz geht nur einzeln: Not-Aus, Verpolung, Sicherung, offene Versorgung und eine ausgefallene Belastungsprobe. Auch auslaufende Teile, Widersprüche bei der Teilenummer und abgebrochene Prüfungen halten „bestellfertig" auf.

Nach einer Änderung rechnet das Urteil kurz neu. Auf großen Platinen dauert das einige Sekunden. Du kannst solange weiterarbeiten.

> ⚠️ **Achtung:** Auch „bestellfertig" ist keine Zusage, dass das Gerät funktioniert. Pinbelegung und Werte mit den Datenblättern vergleichen.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Geführte Prüfung mit einer KI](#t-guided-review) · [Layoutnote: wie gut ist die Platine gezeichnet?](#t-score-layout) · [Kritik: die schlechtesten Stellen mit Nummern](#t-critique) · [Auftrag und Annahmen: ist gebaut, was du wolltest?](#t-design-wish) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-guided-review"></a>
### Geführte Prüfung mit einer KI

*BoardLab legt Schritt für Schritt vor, was zu beurteilen ist. Eine verbundene KI antwortet, BoardLab prüft ihre Belege und schreibt den Bericht.*

Feste Regeln finden nur, wofür es eine Regel gibt. Einen falschen Widerstand, einen vertauschten Anschluss oder die falsche Variante eines Bausteins erkennt eher, wer das Datenblatt daneben legt. Dafür ist dieser Durchgang da.

1. Dein KI-Programm mit BoardLab verbinden und die Platine öffnen.
2. Schreiben: „Prüf die Platine mit review_board bis zum Bericht." Programme, die Vorlagen anzeigen (MCP-Prompts), bieten dafür **gefuehrte_pruefung** an.
3. Die KI bekommt wenige Zeilen auf einmal: Anschluss, Werte, von BoardLab gerechnete Spannungen und Zeiten, dazu eine Frage. Sie antwortet je Zeile mit in Ordnung, Fehler, Risiko oder unklar.
4. Zu einem Mangel nennt die KI Stelle und Soll. Den Ist-Wert setzt BoardLab selbst aus dem Projekt ein, falsche Angaben weist es zurück. Jeder Fund kommt einmal zur Gegenprobe zurück, berichtigte Urteile bleiben sichtbar. Am Ende steht der Bericht.

Die Antworten stehen im Gesamturteil und in der Freigabe unter **Von der KI beurteilt**, getrennt von den Befunden von BoardLab. Findet die KI einen Fehler oder ein Risiko, bleibt die Platine „fast fertig", bis du ihn behebst oder mit Begründung hinnimmst.

Große Modelle lesen die Platine lieber im Ganzen und nennen danach ihre Funde. Auch das geht, mit denselben Prüfungen durch BoardLab. Der Bericht sagt dann dazu, dass niemand Zeile für Zeile geprüft hat. Antwortet die KI fast überall mit „unklar", steht ganz oben, dass nichts beurteilt ist.

Änderst du ein Teil, seine Beschaltung, eine Spannung, einen Strom oder das Kupfer daran, ist die Frage wieder offen. Ein Fehler oder Risiko der KI bleibt dann als „Stelle geändert, neu beurteilen" stehen, bis die KI ihn neu beurteilt oder mit Grund zurücknimmt. Widersprechen sich zwei Urteile, bleibt das frühere daneben stehen, und du entscheidest. Fehlt der Durchgang, steht er unter „Hier nicht geprüft". Verlangt wird er nicht.

> ⚠️ **Achtung:** Geprüft ist nur der Ist-Wert, der mit „laut BoardLab" dasteht. Vorgaben „laut KI" und alles unter „Aussage der KI, nicht geprüft" musst du selbst nachsehen. Ein „ok" der KI zählt nicht, wenn BoardLab an diesem Teil oder Netz einen Mangel meldet.

Für kleine Modelle gibt es ein Werkzeugprofil mit nur 15 Werkzeugen: beim Eintrag in deinem KI-Programm die Umgebungsvariable BOARDLAB_PROFIL auf pruefen setzen oder --profil=pruefen anhängen. Ohne Angabe bleiben alle Werkzeuge.

> 💡 **Tipp:** BoardLab ruft dafür selbst keine KI auf. Es geht mit jedem Programm, das sich mit BoardLab verbinden lässt, auch mit lokalen Modellen.

Siehe auch: [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Warnungen freigeben](#t-waivers) · [Freigabeseite: alles auf einen Blick, bevor es hinausgeht](#t-release-page)

<a id="t-score-layout"></a>
### Layoutnote: wie gut ist die Platine gezeichnet?

*Eine Note von 0 bis 100 aus sechs Teilen. Sie bewertet nur Anordnung und Verlegung, nicht die Schaltung.*

- **Versorgung**: breite, kurze Wege für den Strom und genug Verbindungen zur Masse.
- **Stützkondensatoren**: Sie sitzen dicht am Pin, den sie versorgen.
- **Differenzpaare**: USB und CAN laufen als Paar nebeneinander, ohne Umweg.
- **Rückstrom und Schleifen**: Unter den Signalen liegt Masse, die Stromkreise der Regler sind klein.
- **Leitungsführung**: wenig Umwege, keine Bahn zwischen den Pads kleiner Bauteile.
- **Anordnung**: Zusammengehöriges steht beisammen, Stecker an der Kante.

Für „bestellfertig" braucht es 75 Punkte, und kein Teil darf unter 45 liegen. Ein sehr schlechter Teil begrenzt die ganze Note, ebenso Bahnen in einer inneren Masseebene und schnelle Signale über einem Spalt der Fläche darunter. Die Maus auf einem Teil zeigt, was gemessen wurde.

Die Note ist an von Menschen gezeichneten Platinen eingestellt, deren Mitte bei etwa 65 bis 70 Punkten liegt. Was sich nicht messen lässt, zählt nicht mit und steht als „nicht geprüft" da.

Siehe auch: [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Gutachten: Ist die Anordnung sinnvoll?](#t-layout-opinion) · [Kritik: die schlechtesten Stellen mit Nummern](#t-critique) · [Längenabgleich und Differenzpaare](#t-layout-length) · [Schaltregler: heiße Schleife](#t-hot-loop)

<a id="t-layout-opinion"></a>
### Gutachten: Ist die Anordnung sinnvoll?

*Ein kurzes Urteil über Anordnung und Verlegung, wie es ein erfahrener Entwickler abgeben würde: was gut gelöst ist, was sich zu ändern lohnt und warum.*

Im Schritt **Prüfung** unter **Urteil** steht **Anordnung und Verlegung** mit einem Urteil: **sinnvoll**, **mit Schwächen** oder **überarbeiten**. Fehlen noch Leitungen, steht dort **noch nicht fertig verlegt**. **Wichtiges offen** heißt: kein Mangel gefunden, aber Versorgung, Schaltschleifen und Wärme eines Leistungsteils ließen sich nicht beurteilen. Darunter folgen höchstens zehn Punkte, der folgenschwerste zuerst. Eine gute Platine hat keinen oder wenige.

- **Was geprüft wird:** Kondensatoren am Pin und am Schaltregler, Quarz, Stecker an der Kante, Weg der Versorgung vom Stecker bis zum Regler, Fühler neben warmen Teilen, Kupfer an der Antenne, Messleitungen am Schaltknoten, Schutzbauteile, Platz um die Schrauben, Umwege, Masseflächen, Paare und die Sauberkeit der Leitungen.
- **Aus den übrigen Prüfungen** kommen elektrische Verstöße dazu: Kurzschluss, zu kleiner Abstand für die Spannung, Kupfer über oder an der Platinenkante (eine Massefläche dort ist nur eine Empfehlung), Kupfer an der Antenne, zu schwache Bahnen, Messabgriff neben dem Messwiderstand. Ist nur eine der beiden Spannungen bekannt, zählt die andere als 0 V. Damit ist „sinnvoll“ ausgeschlossen. Den Schaltplan beurteilt das Gutachten nicht.
- **Fertigung** zählt in einer eigenen Zeile, was unter den Maßen des Fertigers liegt, etwa Restring, Bohrabstand oder Abstand zur Kante. Das ändert das Urteil nicht, solange es mehr als die Hälfte des Maßes ist. Die Regelprüfung im Layout zeigt die Stellen.
- **Jeder Punkt** nennt die Stelle, die Folge und einen Vorschlag. Die Nummer springt ins Layout.
- **Kleinigkeiten** sind gesammelt und eingeklappt. Sie lohnen nur, wenn du ohnehin daran arbeitest.
- **Gut gelöst** nennt nur, was gemessen wurde.
- **Nicht beurteilt** nennt, was auf der Platine vorhanden ist, sich hier aber nicht prüfen ließ, mit dem Grund. Oft fehlt der Strom: Trag ihn im Layout unter „Strom je Leiterbahn“ ein, dann wird die Versorgung gerechnet.

> ⚠️ **Achtung:** Die Grenzen sind Richtwerte, geeicht an guten Platinen, keine Norm. Manches hat einen Grund, den BoardLab nicht kennt, etwa das Gehäuse. Das Gutachten sperrt die Bestellung nie, und „sinnvoll“ ist keine Bestellfreigabe.

> 💡 **Tipp:** Über „KI verbinden“ bekommt jede KI dasselbe Gutachten und kann die Punkte mit dir durchgehen.

Siehe auch: [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Layoutnote: wie gut ist die Platine gezeichnet?](#t-score-layout) · [Kritik: die schlechtesten Stellen mit Nummern](#t-critique) · [Bauteile platzieren und verschieben](#t-layout-move) · [Schaltregler: heiße Schleife](#t-hot-loop)

<a id="t-critique"></a>
### Kritik: die schlechtesten Stellen mit Nummern

*Eine Liste der Stellen, an denen sich Nacharbeit am meisten lohnt. Jede hat eine Nummer, die auch im Layout steht.*

![Die Nummern der Kritik im Layout](img/critique.jpg)
*Die Nummern der Kritik im Layout*

**1** Eine Stelle im Layout · **2** Nummern ausblenden

1. Im Schritt **Prüfung** unter **Urteil** auf eine Nummer klicken. BoardLab springt ins Layout zur Stelle.
2. Der Text sagt, was stört und warum. Darunter steht, was du tun kannst, oft mit einem freien Platz in Millimetern.
3. Nach der Änderung rechnet die Liste neu. Behobenes verschwindet.

**Rot** heißt: Die Stelle sperrt die Bestellung. **Gelb** heißt: Sie drückt nur die Layoutnote; diese Stellen stehen eingeklappt unter **Was die Layoutnote drückt**. Der Haken **Nummern im Layout zeigen** blendet alle ein oder aus.

> 💡 **Tipp:** **Nicht durchgerechnet** heißt: Der Weg liegt nahe, seine Wirkung auf die Layoutnote ist nicht geprüft. Eine verbundene KI rechnet Vorschläge vorher auf einer Kopie der Platine durch und empfiehlt nur, was hilft. Mit **Strg+Z** nimmst du jeden Versuch zurück.

Siehe auch: [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Gutachten: Ist die Anordnung sinnvoll?](#t-layout-opinion) · [Layoutnote: wie gut ist die Platine gezeichnet?](#t-score-layout) · [Bauteile platzieren und verschieben](#t-layout-move) · [Leiterbahnen verlegen](#t-layout-route)

<a id="t-fix-brief"></a>
### Offene Punkte an die KI geben

*Ein Klick macht aus den offenen Punkten einen kurzen Auftrag für dein KI-Programm.*

Unter **Prüfung** und unter **Stückliste & Export** steht bei offenen Punkten **An die KI geben**. Ist gerade eine KI verbunden, schickt **An … senden** den Auftrag direkt hin. **Für die KI kopieren** legt ihn in die Zwischenablage, für jedes andere Programm.

Der Auftrag trennt vier Dinge: was die Bestellung sperrt, was anzusehen ist, was hier nicht geprüft ist und was nur du bestätigen kannst. Die KI soll nachfragen, bevor sie Teile oder Funktionen ändert, und keine Warnung ohne dein Ja hinnehmen.

- Die KI liest den Auftrag beim nächsten Schritt. Wartet sie gerade auf dich, schreib dort kurz „weiter“.
- Gehört die Platine zu EasyEDA, steht im Auftrag, dass dort geändert wird und BoardLab nur prüft.
- Beim Senden ist die Länge begrenzt. Sperren werden zuletzt gekürzt, und was fehlt, ist gezählt.

> ⚠️ **Achtung:** Gesendet wird nur auf deinen Klick. Was die KI danach ändert, prüft BoardLab neu.

Siehe auch: [KI verbinden (MCP): BoardLab aus ChatGPT, Claude, Gemini und anderen benutzen](#t-claude-connect) · [Mit der KI gemeinsam arbeiten: Erlauben, Hinweis, Pause, Anhalten](#t-claude-live) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict)

<a id="t-design-wish"></a>
### Auftrag und Annahmen: ist gebaut, was du wolltest?

*Bei Platinen aus dem Entwurf vergleicht BoardLab den Wunsch mit dem, was wirklich auf der Platine ist.*

#### Annahmen

Was der Auftrag offen lässt, nimmt der Entwurf an, zum Beispiel „innen, trocken" oder „Fertiger bestückt". Hat die KI solche Annahmen selbst getroffen, steht das Urteil höchstens auf „fast fertig", bis du sie gelesen hast. Unter **Prüfung**, **Urteil** bestätigt **Annahmen stimmen** sie. Stimmt etwas nicht, den Entwurf ändern.

#### Abweichung vom Wunsch

BoardLab zählt nach: zwei gewünschte Relais, zwei gebaute Relais. Passt es nicht, sperrt das die Bestellung. Zwei Wege führen weiter:

- Die Platine ändern, bis es passt.
- **So lassen …** anklicken und kurz begründen, zum Beispiel „ein Relais reicht". Die Begründung steht danach bei den Annahmen, im Projekt und im Bericht.

#### Mehr, als der Baukasten kann

Entwirfst du über eine verbundene KI, bekommt sie bei solchen Wünschen eine Aufteilung: was BoardLab selbst baut, was sie danach mit Teilen aus der Bibliothek ergänzt, was sie dich fragen soll und was nicht geht. 6 Lagen entstehen nachträglich, 8 Lagen gehen nicht. Von der KI Ergänztes kennt BoardLab nicht aus dem Baukasten; vergleiche es mit den Datenblättern.

> ⚠️ **Achtung:** Gezählt wird nur, was BoardLab aus deinem Text sicher lesen konnte. Wünsche ohne Zahl oder klaren Namen prüfst du selbst.

Siehe auch: [Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten](#t-assistant-entwurf) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict) · [Warnungen freigeben](#t-waivers)

<a id="t-net-volts"></a>
### Spannung an einem Netz eintragen

*Der Reiter „Elektrik" im Schritt Prüfung zeigt je Netz die Spannung und woher sie kommt. Eine eigene Angabe geht vor.*

Viele Prüfungen brauchen die Spannung: Hält der Kondensator sie aus, wird der Widerstand zu warm, passt der Pegel? BoardLab leitet sie aus Netznamen, Reglern und Steckern her. Wo das nicht geht, bleibt die Prüfung offen.

![Spannungen im Reiter „Elektrik"](img/net-volts.jpg)
*Spannungen im Reiter „Elektrik"*

**1** Netz, Spannung und Herkunft · **2** Spannung für ein weiteres Netz eintragen

1. In der Kopfleiste auf **Elektrik** klicken (**Strg+Umschalt+E**) und zu **Spannungen** gehen.
2. Bei einem Netz auf **ändern** klicken oder unten ein weiteres Netz wählen.
3. Den Nennwert in Volt eintragen. Schwankt die Spannung, auch kleinsten und größten Wert, zum Beispiel 3 und 4,2 V bei einem Akku.
4. **Eintragen.** Alle Prüfungen rechnen neu.

**löschen** nimmt den Eintrag zurück, dann gilt wieder die Herleitung. Der Eintrag wird mit dem Projekt gespeichert und gilt auch für Belastungsprobe, Strom & Wärme, Simulation und Inbetriebnahme.

Siehe auch: [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [Kopfleiste: Freigaben, vier Häkchen und Elektrik](#t-head-bar) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Belastungsprobe: hält die Platine an ihren Grenzen?](#t-stress-test)

<a id="t-check-open"></a>
### Nicht geprüft: was das heißt und was offen bleibt

*BoardLab unterscheidet „in Ordnung" von „nicht geprüft". Hier steht, wie du offene Punkte füllst und was keine Prüfung sieht.*

Fehlt eine Angabe, rechnet BoardLab nicht einfach mit einer Annahme weiter. Der Punkt steht dann als **nicht geprüft** da, mit dem Grund.

#### So wird mehr geprüft

- Versorgungsnetze mit ihrer Spannung benennen: `+12V`, `3V3`.
- Den Dauerstrom je Netz eintragen, im Reiter **Elektrik** der Prüfung oder unter **Strom je Leiterbahn**.
- Die Nennspannung in den Wert schreiben: „10 µF 25 V".
- Mit Schaltplan arbeiten oder eine Datei öffnen, die Pinnamen enthält.
- Datenblattwerte eintragen oder das Datenblatt einlesen.

#### Was die Entwurfsprüfung grundsätzlich nicht sieht

- Ob die Schaltung tut, was sie soll: Geprüft werden bekannte Fehlerbilder, nicht die Funktion.
- Ob Pins und Schnittstellen zur Software passen, zum Beispiel welcher GPIO welche Aufgabe hat.
- Vertauschte Anschlüsse an Bausteinen, deren Pinnamen weder in der Datei stehen noch hinterlegt sind.
- Falsche Pinnamen in der Datei selbst: Das Datenblatt wird nur bei bekannten Typen und Gehäusen verglichen.
- Die Belegung an der Gegenseite eines Steckers: Kabel, Akku, Display oder Modul können anders belegt sein als die Platine.
- Vertauschtes TXD und RXD, außer zwischen einem USB-Seriell-Wandler und einem Controller mit bekannten Pinnamen.
- Vertauschte Leitungen A und B bei RS-485: Die Hersteller benennen sie nicht einheitlich.
- Ob der Akku den eingestellten Ladestrom verträgt, solange seine Kapazität nicht im Wert steht; andere Ladebausteine als TP4056, TP4054, MCP73831/2 und bq21040.
- Gate-Widerstände: Ob das Schalten zu schnell, zu langsam oder für den Ausgang zu stromstark ist.
- Zu große Basiswiderstände: Dafür müsste der Laststrom bekannt sein. Gemeldet werden nur zu kleine und fehlende.
- Ob Sicherung, Regler und Leiterbahn zum wirklichen Strom passen, wenn für das Netz kein Strom eingetragen ist.
- Offene Freigabe-Eingänge von Reglern, wenn nicht hinterlegt ist, ob der Baustein sie selbst hochzieht.
- Regelschleifen: Kompensation von Schaltreglern, Anlaufzeit, Schwingneigung, Wahl der Drossel.
- Verstärker, Filter und Messschaltungen: Verstärkung, Arbeitspunkt, Offset und Rauschen.
- Zeitverhalten: Reihenfolge der Versorgungen, Takt- und Laufzeiten, Watchdog.
- Schutz gegen elektrischen Schlag und Brand: Abstände prüft die Regelprüfung, die Auslegung nach Norm bleibt Aufgabe einer Fachkraft.
- Abweichende Grenzwerte und Belegungen von Nachbauten mit gleicher Typenbezeichnung.

#### Wie viel sie findet

In einem eigenen Versuch wurden 40 Schaltungsfehler in Kopien von sieben echten Platinen eingebaut. Die Entwurfsprüfung meldete zuerst 14 davon, nach Verbesserungen 26. **14 von 40 blieben also unbemerkt.** Danach kamen weitere Regeln dazu. Wie viele Fehler jetzt noch durchrutschen, ist nicht neu gemessen. Rechne damit, dass es einige sind, vor allem auf Platinen ohne Schaltplan und ohne Pinnamen.

> ⚠️ **Achtung:** Den Schaltplan darum immer selbst mit den Datenblättern vergleichen: Versorgung, Masse, Polung, Reihenfolge der Leitungen und Steckerbelegung.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Inbetriebnahme-Checkliste](#t-bringup)

<a id="t-check-wiring"></a>
### Beschaltung, Auslastung und Energiepfad

*Was die Entwurfsprüfung an Controllern, Reglern, Kondensatoren, Transistoren und der Einspeisung nachsieht.*

#### Controller

Geprüft werden Pegel der Startpins, Reset, Versorgungspins mit Kondensatoren, Quarz und Programmieranschluss. Regeln gibt es für STM32 (F0, F1, F3, F4, G0, G4, L4, H74x/H75x), RP2040, RP2350, nRF52832, nRF52840, die üblichen ATmega, CH32V003 und SAMD21. Der ESP32 hat eigene Regeln.

- Beim Start zählen Taster, Brücken und Stecker als offen. Nur Widerstände und feste Verbindungen bestimmen den Pegel.
- Bei der Pegelprüfung zählen Taster als gedrückt: Ein Taster nach 5 V an einem 3,3-V-Pin ist ein Fehler.
- RP2040, RP2350, STM32, nRF52 und ESP32 brauchen einen Weg zum Programmieren: Debug-Leitungen an Stecker oder Testpunkt oder einen erreichbaren Bootloader. Ist auch der Reset nicht erreichbar, steht das als Hinweis da.
- Am Quarz von RP2040 und RP2350 gehört 1 kΩ in die Leitung XOUT.
- Relais, Motoren und Summer mit Spule brauchen einen Transistor oder Treiber zwischen sich und dem Controller.
- Befunde zu BOOT0 gelten nicht, wenn du die Option-Bytes des STM32 geändert hast. Das steht dabei.

#### Funk und Baugröße

- Der Weg vom Funkbaustein zur Antenne wird für Senden und Empfangen getrennt verfolgt. Ein Verstärker lässt nur eine Richtung durch.
- HF-Verstärker brauchen ihre Versorgung über eine Drossel, eine Einspeisung in die Antennenleitung dahinter einen Kondensator nach Masse.
- Nennt der Wert eine andere Baugröße als der Footprint (5032 auf 3225), wird das gemeldet.
- Motortreiber: Gemeldet wird, wenn an der Motorversorgung weniger als ein Zehntel der üblichen Kapazität steht.

#### Auslastung der Bauteile

- Kondensatoren: Spannung bis 80 % der Nennspannung bei Keramik und Elko, bis 50 % bei Tantal mit Braunstein. Dazu die Polung.
- Widerstände: Spannung und Leistung. Die Leistung nur, wenn beide Spannungen bekannt sind oder ein Messwiderstand in einer Leitung mit Stromangabe sitzt.
- Transistoren und Dioden: Sperrspannung und Gate-Spannung. Dazu Ströme von Spulen und Reglern.

#### Energiepfad

- Kapazität direkt an VBUS (10 µF, geduldet bis 12 µF), Spannungsspitze beim Einstecken, Sicherungen, Strom je Kontakt.
- Zwei Einspeisungen am selben Netz, Verpolschutz, Schutzdiode an Schraubklemmen, Reserve von Linearreglern, niedrigste Spannung des Controllers.

#### Häufige Fehlerbilder

Dazu kommen vertauschte oder offene Versorgungspins, ein Regler mit falscher Ausgangsspannung für das Netz, EN an Masse, verpolte LEDs und Schutzdioden, eine fehlende Freilaufdiode am Relais oder ein offener COM-Pin am ULN2003, Bauteile und Kupfer unter der Antenne eines Funkmoduls, vertauschte USB-Leitungen und falsche Kondensatoren am Quarz. Die meisten davon brauchen Pinnamen.

> ⚠️ **Achtung:** Die Anteile an der Reserve sind Richtwerte, keine Normwerte. Die Leitungsdaten für das Einstecken sind Annahmen und stehen im Befund.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [ESP32-Pinregeln](#t-check-esp32) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names)

<a id="t-stress-test"></a>
### Belastungsprobe: hält die Platine an ihren Grenzen?

*Rechnet Fehlerfälle und volle Last durch. Je Probe steht da: hält, hält nicht oder nicht geprüft.*

Die Probe steht im Schritt **Prüfung** im Reiter **Belastung** und startet auf Knopfdruck. Sie ist eine Rechnung, keine Messung.

- **Kurzschluss**: was den Strom an jeder Schiene begrenzt und ob die Bahnen ihn bis dahin tragen
- **Eingang**: Plus und Minus vertauscht, Spannungsstoß, höchste und niedrigste Eingangsspannung
- **Alles gleichzeitig an**: Strom je Schiene, Stecker und Bahn, Temperatur der Bauteile bei 40 °C Umgebung
- **Last blockiert**, **Einschalten** und **analoge Wege**

Bei **nicht geprüft** fehlt eine Angabe, zum Beispiel der Strom an einem Stecker oder der Kurzschlussstrom des Netzteils. Die Probe nennt sie. Ströme und Spannungen trägst du im Reiter **Elektrik** je Netz ein. Liegt die Eingangsspannung dicht an der Grenze eines Bauteils, brauchst du dort ihren Höchstwert.

Fehlt von einem Baustein, Transistor oder einer Leistungsdiode die Verlustleistung, gibt es keine Entwarnung für die Temperatur der Platine: Sie steht als nicht geprüft da, mit den Namen der fehlenden Teile. Linearregler erkennt BoardLab auch ohne Pinnamen am Typ und rechnet (Uein − Uaus) · Iaus; dafür braucht es den Strom am Ausgangsnetz.

Hält etwas im normalen Betrieb nicht, steht es auch im Gesamturteil als offener Punkt. Bei Fehlerfällen entscheidest du, ob du sie hinnimmst.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Chip für Chip: jeder Anschluss einzeln geprüft](#t-chip-review) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow)

<a id="t-chip-review"></a>
### Chip für Chip: jeder Anschluss einzeln geprüft

*Tabelle aller Bausteine mit der Zahl der Anschlüsse, die in Ordnung, auffällig oder nicht geprüft sind.*

Die Tabelle steht im Schritt **Prüfung** im Reiter **Chips**. Ein Klick auf den Baustein zeigt jeden Anschluss mit Netz und Ergebnis.

- Spannung an der USB-Buchse, solange kein Kabel steckt
- offene Eingänge von Logik, Verstärkern und Gate-Treibern
- Freigabe- und Schlafeingänge, Rückkopplung der Regler, Kondensatoren an Hilfsspannungen
- I²C-Pull-ups an verschiedenen Schienen, 5-V-Ausgänge an 3,3-V-Bausteinen

**In Ordnung** heißt, dass die Regel für diesen Anschluss erfüllt ist. Ohne Regel, Pinnamen oder Grenzwert bleibt er **nicht geprüft**.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Nicht geprüft: was das heißt und was offen bleibt](#t-check-open) · [Belastungsprobe: hält die Platine an ihren Grenzen?](#t-stress-test) · [Beschaltung, Auslastung und Energiepfad](#t-check-wiring) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names)

<a id="t-check-dfm"></a>
### Fertigung und Bestückung: was der Fertiger beanstanden würde

*20 Prüfungen für Leiterplattenfertiger und Bestücker, jede mit Grenze und Quelle.*

Diese Prüfungen laufen im Schritt **Prüfung** mit. Sie gehen über Abstände und Bahnbreiten hinaus. Ein Klick zeigt die erste Stelle im Layout, die Knöpfe darunter zeigen die einzelnen Stellen.

- **Bauteile**: Abstand untereinander, Platz zum Handlöten, Höhe unter überstehenden Teilen, aufgestellte kleine Bauteile durch ungleiche Wärme.
- **Schrauben**: Kopf und Scheibe über Kupfer oder Bauteilen.
- **Lötstellen**: Via im Pad oder nah daran, Lötstoppsteg, Lotpaste, Wärmeanbindung der Pads.
- **Druck**: Beschriftung auf Pads, sichtbare Kennzeichnung von Pin 1 und Polung.
- **Platine**: Langlöcher und Randbohrungen, Kupfer an Kante und V-Nut, spitze Winkel, Bohrung im Verhältnis zur Dicke, Nutzen und Passermarken.

- Bei einer V-Nut braucht JLCPCB 0,4 mm Abstand zum Kupfer, an gefrästen Kanten 0,2 mm. Reicht nur ein **Pad** näher heran, steht das als eigener Befund da: Bei Randsteckern und halben Bohrungen ist es gewollt und lässt sich freigeben.
- Vias im Pad müssen bei zwei und vier Lagen gefüllt bestellt werden, das kostet extra. Ab sechs Lagen füllt JLCPCB sie serienmäßig.
- Der Steg im Lötstopp muss bei schwarzem und weißem Lack 0,13 mm breit sein, sonst 0,10 mm.

Warnungen gibst du je Stelle mit Begründung frei. Kommt eine neue Stelle dazu, meldet sich die Prüfung wieder.

> ⚠️ **Achtung:** Viel zu kleine Pads für ein Bauteil fallen hier nicht auf. Das findet nur der Vergleich mit der Katalog-Bauform nach **Bestand und Preise abrufen**.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Regelprüfung im Layout](#t-layout-drc) · [Warnungen freigeben](#t-waivers) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Prüfpunkte und Passermarken](#t-layout-testpoints)

<a id="t-check-voltages"></a>
### Spannungen durch die Schaltung verfolgen

*BoardLab leitet die Spannung jedes Netzes her – auch wenn es nicht „3V3" heißt – und prüft alle Grenzwerte damit.*

Viele Netze tragen keinen Spannungsnamen („SYS", „VDDIO", „Net-(D1-K)"). Damit Spannungsfestigkeit, Pegel und Grenzwerte trotzdem geprüft werden, verfolgt BoardLab die Spannung von den Quellen aus:

- **Netznamen** wie +5V, 3V3, +3,3V, 12V, GND. Namen wie 5V_PG oder EN1V8 gelten als Steuerleitung, nicht als Versorgung.
- **USB**: VBUS = 5 V. **Akku**: Li-Ion 4,2 V je Zelle (voll geladen – für Grenzwerte zählt der Höchstwert).
- **Reglerausgänge** aus der Typbezeichnung: AMS1117-3.3, LM7805, HT7333, XC6206P332, ME6211C33, MCP1700-3302, LM2596-5.0 … Welcher Pin der Ausgang ist, kommt aus dem Schaltplan oder der Anschlussbelegung der Datenbank.
- weiter über **Sicherungen, Ferrite, Spulen und 0-Ω-Brücken** (gleiche Spannung) und **Dioden** (Anode → Kathode, −0,3 V Schottky, −0,7 V Silizium).
- **Spannungsteiler**: zwei Widerstände zwischen bekannter Spannung und Masse.

In der Prüfung steht eine Zeile „Spannung an n Netzen hergeleitet" mit jedem Wert und seiner Herkunft. Diese Werte nutzen die Bauteilprüfung (z. B. 6,3-V-Kondensator an 7 V), die Entwurfsprüfung (LED-Strom, I²C-Pull-ups) und die ESP32-Regeln.

Ein Netz kann mehrere Quellen haben, zum Beispiel USB und Akku über zwei Dioden. Für Grenzwerte zählt die höchste. Was sich nicht herleiten lässt, bleibt ohne Angabe. Nicht bestückte Bauteile verbinden nichts.

> 💡 **Tipp:** Stimmt eine hergeleitete Spannung nicht, das Netz eindeutig benennen – ein Name wie „+5V" hat immer Vorrang.

Siehe auch: [Prüfung: alle Befunde auf einen Blick](#t-checks) · [ESP32-Pinregeln](#t-check-esp32)

<a id="t-check-esp32"></a>
### ESP32-Pinregeln

*Strapping-Pins, Flash-Pins, reine Eingänge, ADC2 mit WLAN, USB-Pins und Pegel über 3,6 V – für ESP32, S2, S3, C2, C3, C6 und H2.*

Sitzt ein ESP32 oder ein ESP32-Modul auf der Platine, prüft BoardLab jede Beschaltung gegen das Espressif-Datenblatt. Die Pin-Namen kommen aus dem Schaltplan; ohne Schaltplan gelten die Pad-Tabellen von ESP32-WROOM-32/-32E, ESP32-S3-WROOM-1 und -MINI-1, ESP32-C3-WROOM-02 und -MINI-1 sowie ESP32-C6-WROOM-1 und -MINI-1.

- **Strapping-Pins** bestimmen beim Einschalten Startart und Flash-Spannung. Fehler etwa: Pull-up an **GPIO12** (ESP32 – Flash bekommt 1,8 V, Modul startet nicht), Pull-up an **GPIO45/46** (S3), fester Pull-down an **GPIO0** (ESP32, S3) oder an **GPIO8** und **GPIO9** (C3, C6). Ein BOOT-Taster nach GND ist in Ordnung.
- **Flash-/PSRAM-Pins** (ESP32: GPIO6–11 bzw. SD0–SD3/CMD/CLK am Modul, S3 mit Octal-PSRAM: GPIO35–37) dürfen nicht beschaltet sein.
- **Nur Eingang**: GPIO34–39 beim ESP32 können keine LED und keinen Transistor treiben und haben keine internen Pull-ups.
- **ADC2** liefert bei aktivem WLAN keine Messwerte – Hinweis, wenn ein Mess-Netz (ADC, VBAT, NTC, Poti …) an ADC2 hängt.
- **Pegel**: Liegt an einem GPIO mehr als 3,6 V (z. B. 5-V-Signal ohne Teiler), ist das ein Fehler. Die Spannung kommt aus der Spannungsverfolgung.
- **EN** braucht 10 kΩ nach 3,3 V und 1 µF nach GND, die **Versorgung** 3,0–3,6 V.
- **Strapping beim Reset**: Zählt auch Pulls über einen Serienwiderstand (z. B. Gate-Vorwiderstand plus 10-kΩ-Ableitwiderstand eines MOSFETs an GPIO8 des C3). Hängen Pull-up und Pull-down zugleich am Pin, rechnet BoardLab den Teiler aus und vergleicht mit den Schwellen 0,75 · VDD (High) und 0,25 · VDD (Low) – dazwischen ist der Startmodus Zufall.
- **ADC-Bereich**: Liegt an einem ADC-Pin ein Spannungsteiler, wird seine Höchstspannung gegen den nutzbaren Bereich der höchsten Dämpfung geprüft (ESP32 2,45 V, ESP32-S3 3,1 V, ESP32-C3 2,5 V laut ESP-IDF-Dokumentation). Darüber wird der Messwert nichtlinear und sättigt; die Meldung schlägt einen passenden unteren Widerstand vor.

> 💡 **Tipp:** Jede Meldung nennt das zuständige Datenblatt-Kapitel, damit sich der Befund nachprüfen lässt.

Siehe auch: [Beschaltung, Auslastung und Energiepfad](#t-check-wiring) · [Spannungen durch die Schaltung verfolgen](#t-check-voltages) · [Prüfung: alle Befunde auf einen Blick](#t-checks) · [Bauteil-Physik: was der Schaltplan nicht zeigt](#t-check-physics)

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

<a id="t-basis"></a>
### Woher ein Wert kommt und was der Bereich bedeutet

*Rechenwerte tragen einen Bereich und eine Herkunft. Für Entscheidungen zählt der ungünstige Rand.*

Unter einem Rechenwert steht der **Bereich**, in dem der wahre Wert erwartet wird. Daneben steht, ob die Eingaben belegt sind. Aufklappen zeigt Verfahren, Eingaben mit Quelle und Grenzen der Rechnung.

#### Herkunft einer Eingabe, von sicher nach unsicher

- **aus der Platine**: gemessen an der Datei, zum Beispiel eine Bahnbreite.
- **eingegeben**: von dir eingetragen.
- **Datenblatt** oder **Norm**: mit Fundstelle.
- **gerechnet**: aus anderen Werten abgeleitet.
- **Richtwert**: üblicher Wert für diese Art Bauteil.
- **geschätzt**: Annahme von BoardLab.
- **fehlt**: nicht bekannt. Der Punkt ist dann nicht oder nur teilweise gerechnet.

#### Richtig lesen

- Bei Temperaturen das **obere** Ende nehmen, bei der Strombelastbarkeit das **untere**.
- **≥** heißt Mindestwert: Der Strom eines Bausteins fehlt, der wahre Wert liegt höher.
- **≤** heißt Obergrenze: gerechnet mit dem ungünstigsten Fall.
- „bisher ok" heißt: gerechnet nur mit den bekannten Leistungen. „ungenau" heißt: Zu diesem Modell ist kein Bereich bekannt.
- **Veraltet** heißt: Seit der Rechnung hat sich etwas geändert. Neu rechnen.

**Was BoardLab noch wissen möchte** im Schritt Strom & Wärme sammelt die fehlenden Angaben mit einem Eingabefeld, eine Frage je Bauteiltyp, das Wichtigste zuerst. Gefragt wird nur, was die Temperatur dort um mindestens 10 K ändern kann. Deine Antworten gelten ab der nächsten Rechnung.

Die meisten Verluste rechnet BoardLab selbst aus Netzspannungen, Strömen, Datenblatt- und Katalogwerten. „Grob geschätzt" heißt: Fest steht nur eine Obergrenze. Eine Schätzung bestätigt nie, dass die Temperatur hält. Führt ein Ausgang an eine Klemme oder ein unbekanntes Teil, fragt BoardLab nach. Am meisten hilft darum, die Spannung und den Strom der Versorgung einzutragen.

> ⚠️ **Achtung:** Der Bereich deckt bekannte Unsicherheiten ab, keine Fehler im Aufbau: eine falsch eingetragene Leistung, ein falscher Lagenaufbau oder eine schlechte Lötstelle stehen nicht darin.

Siehe auch: [Wie genau sind die Rechnungen?](#t-accuracy) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc)

<a id="t-accuracy"></a>
### Wie genau sind die Rechnungen?

*Der Vergleich mit Messungen, Datenblättern und exakten Lösungen – mit den Fällen, in denen BoardLab danebenliegt.*

#### Wärme der Platine

Verglichen mit 53 veröffentlichten Werten aus Datenblättern und Messungen an Platinen. **87 %** davon liegen im angezeigten Bereich, also etwa jeder achte nicht.

- Einzelne Leiterbahnen gegen die Messungen der IPC-2152: 5 % zu warm bis 12 % zu kühl.
- Große Innenflächen mit vielen Vias unter einer Wärmefläche: bis 16 % zu kühl.
- Kleine Gehäuse mit drei Beinen (SOT-23, SuperSOT-3): eher zu warm, im schlechtesten Fall 42 %.
- Ein Spannungsregler im TO-252 auf vier vollen Kupferlagen: 15 statt gemessener 26 K je Watt, also deutlich **zu kühl**. Dieser Fall liegt außerhalb des Bereichs.
- Eine gemessene Reglerplatine: gerechnet 89 °C mit Bereich 71 bis 108 °C, gemessen 85,8 °C.

#### Wärme im Gehäuse

Gegen vier gemessene Kunststoffgehäuse lag die Erwärmung der Innenluft zwischen 32 % zu niedrig und 19 % zu hoch. Die Zahl ist ein Mittelwert. Direkt neben einem heißen Teil ist die Luft wärmer.

#### Strom und Spannungsabfall

Gegen exakte Lösungen (gerade Bahn, Trapez, Ecke, Ring, Via-Kette) liegt die Rechnung meist unter 1,5 % daneben, bei einem einzelnen gefüllten Loch bis 7 %. Der wirkliche Fehler kommt von Kupferdicke, Klemmen und Steckern.

#### Impedanz

Der Rechenfehler liegt unter 0,1 %. Neun Werte des Impedanzrechners von JLCPCB stimmen auf 2 % überein. Entscheidend ist die Fertigung: Ohne Impedanzkontrolle streut eine einzelne Bahn um etwa ± 13 %, ein Paar um etwa ± 16 %. Mit bestellter Kontrolle sagt JLCPCB ± 10 % zu.

#### Schaltungssimulation

Gegen geschlossene Lösungen liegen Laden, Schwingkreis, Diode und Schaltregler unter 0,1 %, die Welligkeit bis etwa 1 % zu klein. Das gilt für die Rechnung, nicht für die Bauteile. Durchlassspannung, Rds(on) und Innenwiderstände sind oft Richtwerte und bestimmen den wahren Fehler.

#### Heiße Schleife und EMV

Die Induktivität einer Schleife stimmt gegen exakte Formeln auf 0,5 %, mit Massefläche in der Nähe auf etwa 10 %. Einen Vergleich mit einer Messung gibt es nicht. Die Abstrahlung ist nur eine Größenordnung zum Vergleichen von Varianten.

> ⚠️ **Achtung:** Für Entscheidungen, von denen Sicherheit oder Geld abhängt, den ungünstigen Rand des Bereichs nehmen und am Muster nachmessen.

Siehe auch: [Woher ein Wert kommt und was der Bereich bedeutet](#t-basis) · [Wärme: wie warm wird die Platine?](#t-thermal) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Rechner: Leiterbahn, Via, Impedanz, Abstand, Widerstände](#t-calc) · [Untersuchen: Einschalten, Verlauf, Kennlinie, Streuung, Fehler](#t-circuit-sim) · [EMV-Analyse](#t-emc) · [Wärme: Messung gegen Rechnung](#t-thermal-measure)

<a id="t-measure"></a>
### Messen: der Prüfstand

*Die Schaltung im Rechner einschalten: Spannungen, Ströme, Verluste und Befunde – dazu Änderungen ausprobieren, ohne das Projekt zu ändern.*

BoardLab baut aus Platine und Schaltplan ein Rechenmodell und rechnet es auf diesem Rechner. Der Prüfstand hat fünf Bereiche: **Schaltung**, **Versorgung**, **Kupfer**, **Wärme** und **Firmware**. Daneben gibt es **Prüfungen**, **Inbetriebnahme** und **Datenblätter**.

1. Unter **Versorgung** nachsehen, womit die Platine versorgt wird. Erkennt BoardLab keine Einspeisung, schlägt es Netz und Spannung mit Begründung vor. Gerechnet wird erst, wenn du zustimmst.
2. Fehlende Ströme der Bausteine unter **Verbraucher** eintragen (im Datenblatt „Supply Current").
3. **Typische Last** oder **Volllast** wählen und die Umgebungstemperatur einstellen.
4. Oben die Befunde lesen, das Wichtigste steht zuerst.

- **≥** vor einem Strom heißt Mindestwert: Der Strom eines Bausteins fehlt.
- Ein **?** an einer Spannung heißt unsicher: Am Netz hängt ein Baustein ohne Modell, der es treiben kann. „nicht bekannt" heißt: kein Gleichstrompfad.
- Zahlenfelder nehmen `0,25` oder `250 mA`. Enter übernimmt, Esc verwirft.
- Taster, Schiebeschalter und Steckbrücken lassen sich unter **Schaltung** betätigen; ein Umschalter hat **Stellung 1** und **Stellung 2**. Lötbrücken gelten so, wie ihre Bauform sie zeigt.
- Kennt BoardLab ein Teil nicht, steht es bei den Warnungen: Es fehlt dann in der Rechnung.

![Der Prüfstand mit der Demo-Platine: Lastfall, Bereiche und Befunde rechts](img/bench.jpg)
*Der Prüfstand mit der Demo-Platine: Lastfall, Bereiche und Befunde rechts*

#### Ausprobieren

Änderst du am Prüfstand einen Wert, eine Last oder eine Bahnbreite, gilt das zuerst nur dort. **Ausprobiert** zeigt den Vergleich. Erst **behalten** schreibt Bauteilwerte in Schaltplan und Platine und Spannungen, Lasten und Umgebung ins Projekt. Bei breiteren Bahnen läuft vorher die Regelprüfung.

#### Steuert ein Controller einen Transistor?

Die Simulation kennt den Pegel am Pin nicht. Alle Netze dahinter stehen als „unsicher". Für den eingeschalteten Zustand am Steuernetz eine Einspeisung vorgeben, zum Beispiel 3,3 V, oder die Firmware laufen lassen.

> ⚠️ **Achtung:** Ein Rechenmodell ersetzt keine Messung am Muster. Unter **Woher die Zahlen kommen** steht, welche Bauteile kein Modell haben und welche Kennwerte geschätzt sind.

Siehe auch: [Prüfstand: Befunde, Vorschläge und Bericht](#t-bench-findings) · [Untersuchen: Einschalten, Verlauf, Kennlinie, Streuung, Fehler](#t-circuit-sim) · [Firmware: Sketch oder fertiges Programm auf der eigenen Schaltung](#t-firmware) · [Inbetriebnahme-Checkliste](#t-bringup) · [Prüfungen: Soll gegen Ist](#t-expect) · [Wie genau sind die Rechnungen?](#t-accuracy)

<a id="t-bench-findings"></a>
### Prüfstand: Befunde, Vorschläge und Bericht

*Was auffällt, woran die Grenze hängt und wie du das Ergebnis als PDF oder Tabelle ablegst.*

- **Befunde** nennen Wert, Grenze und Herkunft der Grenze. Geprüft werden Versorgungsspannungen, Belastung der Bauteile, Gate-Spannung von MOSFETs, Sperrspannung von Dioden, Leiterbahnen und Temperaturen.
- **Nicht beurteilt** heißt: Angaben fehlen. Diese Punkte zählen nicht als in Ordnung.
- Die Liste wird kürzer, wenn du Ströme der Bausteine, Nennspannungen („10 µF 25 V") und eine Firmware-Aufnahme ergänzt.
- **ausprobieren** an einem Befund setzt den vorgeschlagenen Wert am Prüfstand ein und rechnet nach.

- Fehlt der Datenblattwert für das Gate, gilt ein Richtwert von 20 V, und der Punkt bleibt „nicht beurteilt".
- Widerstände über 70 °C Umgebung werden mit verminderter Belastbarkeit beurteilt.
- Vorschläge für breitere Bahnen enthalten ein Viertel Reserve.

#### Bericht

**Bericht als PDF …** enthält Befunde, Annahmen, offene Fragen, Ergebnisse mit Bereich, Kurven und was nicht geprüft wurde. **Kurven als CSV …** schreibt Strichpunkt und Dezimalkomma, passend für eine deutsche Tabellenkalkulation. Der Knopf wird aktiv, sobald unter **Untersuchen** etwas gerechnet ist.

> ⚠️ **Achtung:** Die Gate-Prüfung sieht nur den Gleichstromzustand, keine Spitzen beim Schalten. Einzelfehler decken Unterbrechung, Kurzschluss zwischen den Hauptanschlüssen und Toleranzgrenzen ab, nicht den Kurzschluss zwischen Nachbarpins.

Siehe auch: [Messen: der Prüfstand](#t-measure) · [Untersuchen: Einschalten, Verlauf, Kennlinie, Streuung, Fehler](#t-circuit-sim) · [Warnungen freigeben](#t-waivers) · [Inbetriebnahme-Checkliste](#t-bringup)

<a id="t-firmware"></a>
### Firmware: Sketch oder fertiges Programm auf der eigenen Schaltung

*Den Controller anklicken, Code einfügen, hineinziehen oder öffnen und laufen lassen. Er schaltet die Pins der Schaltung und schreibt in den seriellen Monitor.*

1. Im Schritt **Messen** den Controller auf der Platine anklicken. Von der **Ansicht** aus führt der Knopf **Firmware …** dorthin.
2. Code auf das Feld ziehen, mit Strg+V einfügen oder mit **Datei öffnen …** und **Ordner öffnen …** holen. Es darf ein einzelner Sketch sein, ein ganzer Ordner, ein Zip oder ein fertiges Programm.
3. **Zuordnung der Pins** ansehen: Die Nummern im Code müssen zu den Netzen der Platine passen.
4. Laufen lassen. **Oszilloskop** und **Multimeter** zeigen Spannungen und Ströme, Taster lassen sich drücken. Der serielle Monitor zeigt die Ausgaben.

#### Fertige Programme

Ein übersetztes Programm läuft Befehl für Befehl, mit Timern, Interrupts und Registern. Unter dem Code steht, womit gerechnet wird.

- **ATmega328P, ATmega2560, ATmega32U4 und ATtiny85**: `.hex` oder `.elf`. In der Arduino IDE entsteht die Datei mit **Sketch → Kompilierte Binärdatei exportieren**. Der Takt kommt vom Quarz der Platine und lässt sich eintragen.
- **RP2040**: `.uf2` oder `.elf`. Der zweite Prozessorkern fehlt; startet ein Programm ihn, hält es mit einer Meldung an.
- **ESP32, ESP8266 und STM32** laufen nur als Quelltext. Zu einer solchen Datei nennt BoardLab den Controller, für den sie gedacht ist.
- Bausteine an I²C und SPI sind nicht nachgebildet. Das Programm bekommt dort keine Antwort, der Monitor nennt die Adresse.
- Benutzt ein Programm etwas anderes, das BoardLab nicht nachbildet, steht im Monitor **Nicht nachgebildet** mit der Folge. Beim AVR sind das zum Beispiel der Analogkomparator, Input Capture und ein Wandler, den ein Timer auslöst. Was daran hängt, ist nicht geprüft.

Ist die Arduino IDE installiert, kann BoardLab mit ihr übersetzen: unter **Übersetzen mit** die **Arduino-Umgebung** wählen. Das geht für ATmega328P, ATmega2560 und ATmega32U4 mit den Kernen und Bibliotheken, die dort schon da sind. Nachgeladen wird nichts.

#### Quelltext

Der Sketch wird gelesen und Schritt für Schritt gerechnet. Er kann rechnen und Pins schalten, aber nichts an deinem Computer verändern. Gerechnet wird mit den Zahlenregeln des Controllers: ESP32 mit 32 Bit, ATmega mit 16 Bit. `1000 * 60` läuft dort über, `1000L * 60` nicht.

- **Unterstützt**: Felder, struct, einfache Klassen, Zeiger, `#define`, `#if`, String, printf, millis, delay, PWM, tone, pulseIn, shiftOut und attachInterrupt.
- **Nicht unterstützt**: goto, union, template, Vererbung, namespace, statische Funktionen in Klassen, eigene Tasks, Hardware-Timer und direkte Register. Es erscheint eine Meldung mit Datei und Zeile. Für AVR und RP2040 hilft dann das fertige Programm.
- delay, millis und PWM stimmen. Die Dauer reiner Rechenbefehle ist ein Richtwert.
- **Analogeingang**: Ein ESP8266 misst nur bis 1,0 V, mit Teiler auf NodeMCU und D1 mini bis 3,3 V. Der ESP32 misst bis 2,45 V genau (C3 2,5 V, S3 3,1 V). Darüber erscheint ein Hinweis im Monitor.
- **Arbeitsspeicher**: Brauchen die Variablen mehr als drei Viertel davon, erscheint ein Hinweis. Ein ATmega328P hat nur 2048 Byte.

> ⚠️ **Achtung:** Bibliotheken sind Attrappen. Ein Sensor liefert feste Werte wie 0,00 oder 255, die im Monitor echt aussehen. WLAN und Bluetooth tun nichts.

Die Firmware merkt sich BoardLab auf diesem Rechner. In die Projektdatei kommt sie nur mit dem Haken **mit dem Projekt speichern**, denn im Quelltext stehen oft Kennwörter.

#### Steckerpins einzeln einstellen

**Expertenmodus: jeden Steckerpin einzeln** gibt jedem Pin eine eigene Rolle: Spannungsquelle mit Innenwiderstand, Last in Ω oder A, Signal als Rechteck oder Verbindung mit GND. Eine Pin-Einstellung gilt vor der Vorgabe des Netzes. An CC1/CC2 einer USB-C-Buchse sucht BoardLab die 5,1 kΩ gegen GND. Fehlen sie, erscheint ein Hinweis.

Siehe auch: [Messen: der Prüfstand](#t-measure) · [Eigene Eingaben: was mit der Platine gespeichert wird](#t-inputs) · [ESP32-Pinregeln](#t-check-esp32) · [Inbetriebnahme-Checkliste](#t-bringup)

<a id="t-bringup"></a>
### Inbetriebnahme-Checkliste

*Schritt für Schritt vom Sichtprüfen bis zu den Schnittstellen: was tun, wo messen, Sollwert mit Toleranz und Herkunft – abhaken, drucken, als PDF oder Markdown speichern.*

Im Schritt **Messen** oben auf **Inbetriebnahme** umschalten. BoardLab stellt aus dem, was es über die Platine weiß, eine Liste für das erste Einschalten der bestückten Platine zusammen – in sechs Abschnitten:

1. **Sichtprüfung vor dem Einschalten:** Polung jeder Diode, LED, jedes Elkos und Tantals, Pin 1 jedes Bausteins und Steckers (mit Lage, z. B. „links oben"), Lötbrücken an Bausteinen mit feinem Raster (0,65 mm und enger) oder verdecktem Masse-Pad, nicht bestückte Teile aus der Stückliste.
2. **Widerstand ohne Spannung:** jedes Versorgungsnetz gegen GND. Als Richtwert steht der Widerstand, den allein die Widerstände der Platine ergeben – ICs, LEDs und Kondensatoren senken den Messwert. Ohne Widerstandspfad: „> einige kΩ (geschätzt)".
3. **Erstes Einschalten mit Strombegrenzung:** Einspeisung, Spannung und Strombegrenzung für das Labornetzteil, mit Herleitung: Strom der Simulation und Summe der Verbraucher aus Strom & Wärme (je Verbraucher I = P / U, über die Regler bis zur Einspeisung getragen, bei Schaltreglern über den Wirkungsgrad). Begrenzung = 2 × erwarteter Strom, mindestens 50 mA (Richtwert), höchstens der Netzstrom der Netzklasse. Gespeist wird nur an echten Eingängen; Reglerausgänge, Messteiler und Netze hinter einer Diode werden gemessen.
4. **Spannungen, Regler für Regler:** in Versorgungsreihenfolge (Einspeisung, dann jede Stufe), je Netz an einem Prüfpunkt oder am Pin eines Kondensators gegen GND, mit Toleranz und Herkunft – Spannungsteiler am Regler (U = Uref · (1 + Roben/Runten), Uref aus dem Datenblatt), Festspannungsregler, Netzname wie +3V3, USB-Spezifikation oder Simulation. Hinter einer Diode ist ihre Flussspannung abgezogen (Richtwert).
5. **Wärmeprüfung nach einigen Minuten:** die Bauteile mit der höchsten erwarteten Verlustleistung, mit Temperatur aus der Wärmesimulation (falls gelaufen) oder aus P · RθJA.
6. **Funktion je Schnittstelle:** USB (VBUS 4,75–5,25 V, Rd an CC1/CC2, Anmeldung am PC), Programmierschnittstellen (SWD, JTAG, UART, USB am Controller – an den Netznamen erkannt, UART nur mit Controller auf der Platine), Taster und Schalter (beide Pegel), LEDs (Betriebsanzeige leuchtet, gesteuerte nur mit Firmware) und übrige Stecker. Ohne Annahmen über die Firmware.

- Je Schritt **✓** in Ordnung, **!** Abweichung, **–** übersprungen; noch einmal klicken nimmt den Haken zurück. **Messwert eintragen** hält den gemessenen Wert fest. Alles wird im Projekt gespeichert.
- Ein Klick auf einen **Messort** (z. B. „C12 Pin 1") zeigt das Bauteil in der Ansicht.
- **Markdown** speichert die Liste mit Kästchen, **Drucken** öffnet den Druckdialog, **PDF** speichert sie als A4-PDF – mit Spalte „Ist" zum Eintragen auf Papier.
- Die Liste rechnet mit den Einstellungen unter Simulation (Einspeisungen an den Steckern) und den Leistungen aus Strom & Wärme. Wer dort etwas ändert, bekommt eine passende Liste.

> ⚠️ **Achtung:** Jeder Sollwert nennt seine Herkunft. Was nicht aus dem Projekt oder einer genannten Quelle stammt, ist als **geschätzt** bzw. **Richtwert** markiert – etwa ± 5 % auf eine Spannung aus dem Netznamen, Widerstände im Teiler mit ± 1 % oder der Wirkungsgrad eines Schaltreglers ohne Datenbankeintrag (85 %). Die Toleranz des eigenen Reglers steht im Datenblatt.

Siehe auch: [Messen: der Prüfstand](#t-measure) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Prüfungen: Soll gegen Ist](#t-expect)

<a id="t-datasheets"></a>
### Datenblätter lesen und zitieren

*BoardLab holt die Datenblätter der verbauten Bauteile selbst und liest Kennwerte mit Seite und Zitat – automatisch gelesen, immer zu prüfen. PDFs lassen sich auch hineinziehen.*

**Von selbst:** Nach dem Öffnen einer Platine sucht BoardLab im Hintergrund die Datenblätter – über die Adresse im Projekt, den Teilekatalog und die Seiten der Hersteller. Von selbst gehen nur Nummern hinaus, die in einem Feld für Teilenummern stehen (Hersteller- oder LCSC-Nummer), und nur an bekannte Hersteller und Händler. Ausschalten geht unter **Messen → Datenblätter** oder mit dem Schalter für alle Online-Abfragen. Geladenes gilt für alle Projekte und auch ohne Internet.

- **Am Bauteil** (Schritt Ansicht, Bauteil anklicken): Stand, Herkunft und gelesene Werte. Ein Klick auf eine Zeile öffnet das Datenblatt an der Seite, auf der der Wert steht.
- **Zuordnung:** Ein PDF zählt nur, wenn es das Teil oder seine Baureihe beschreibt. „erwähnt … nur nebenbei“ heißt: Die Nummer steht dort nur als Gegentyp, Nachfolger oder in einer Vergleichstabelle. „Ausführung im Datenblatt nicht gefunden“ heißt: Es kann das Blatt einer Schwesterausführung sein, darum werden keine Werte übernommen. Gilt nur eine einzelne Zeile für eine andere Ausführung, steht sie mit Grund und Seite unter „nicht übernommen“. Ein besser passendes Blatt ersetzt es von selbst, nie umgekehrt. Ein falsches Blatt lässt sich entfernen, es kommt für dieses Teil nicht wieder.
- **Nicht gefunden:** Manche Seiten geben PDFs nur im Browser heraus. **Im Browser öffnen**, speichern und das PDF hineinziehen – auch mehrere oder einen ganzen Ordner, BoardLab ordnet zu.
- **„Fragt nach“:** Steht am Bauteil nur eine Beschriftung oder im Projekt eine Adresse auf einem unbekannten Rechner, sendet BoardLab nichts. Ein Knopf zeigt genau, was hinausginge; erst ein Klick sucht danach. Besser ist es, die Teilenummer in der Bauteiltabelle einzutragen.
- **Ohne Teilenummer** (nur „10k“) lässt sich nichts suchen. Scans ohne Text und Blätter ganzer Baureihen liefern keine Werte.

**Auszug im Projekt:** Im Schritt **Messen** oben auf **Datenblätter** umschalten. BoardLab liest ein PDF-Datenblatt **auf diesem Rechner** nach Textregeln – ohne KI, ohne Internet, ohne Konto. Gefunden werden die Tabelle der Absolute Maximum Ratings, die empfohlenen Betriebsbedingungen, die Pinbeschreibung, die Referenzspannung (VREF/VFB) sowie Ein-/Ausgangsspannung, Ruhestrom und Schaltfrequenz.

1. **Teilenummer eintragen** (oder unter „Ohne Auszug“ ein Bauteil anklicken) und **PDF wählen …**.
2. **Auszug ansehen:** Jede Zeile nennt Seite, Lesung (hoch, mittel, niedrig) und – per Klick – das gelesene Zitat. Mit dem Suchfeld findet man Begriffe im Datenblatt (deutsch oder englisch, Umlaute und Einheiten egal), mit „Seite ansehen“ die Originalseite.
3. **Prüfen:** Alle Werte sind **automatisch gelesen – bitte prüfen**. Was BoardLab nicht sicher lesen kann, bleibt weg und steht unter „Hinweise“.

- **Entwurfsprüfung:** Die Absolute-Maximum-Spannungen werden gegen die Netzspannung am Pin geprüft (Warnung ab 80 % als Faustregel, Fehler über der Grenze). Nur bei sicher passendem Pinnamen im Schaltplan, sonst „Zuordnung prüfen“.
- **Inbetriebnahme-Checkliste:** Eine eindeutig gelesene Referenzspannung ersetzt den Tabellenwert samt Toleranz; Herkunft „Datenblatt <Datei> S. n, automatisch gelesen – bitte prüfen“.
- **Im Projekt** steht nur der Auszug mit Dateiname und Prüfsumme, nicht das PDF. Die Volltextsuche geht, solange das PDF in dieser Sitzung geöffnet ist; danach über „PDF erneut wählen“.
- **Für dein Wiki (Markdown):** speichert den Auszug mit Quelle und Seitenangaben als Datei; ablegen musst du sie selbst.
- **Umgebung und Strom:** Der Ausgangsstrom eines Reglers wird gegen den Strom des Netzes geprüft, wenn einer angegeben ist. Temperatur und Ströme ohne Angabe stehen als „nicht geprüft" da. Relative Grenzen wie „VIN + 0,3 V" werden mit der bekannten Spannung gerechnet.
- Datenblätter aus älteren Versionen neu einlesen, damit die verbesserte Erkennung greift.
- **Grenzen:** Gescannte PDFs (nur Bild) bleiben leer, es gibt keine Texterkennung. Tabellen mit mehreren Bauteilvarianten übernehmen die strengste Grenze mit Lesung „niedrig“.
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

> ⚠️ **Achtung:** Die Simulation ist ein Modell: Ströme von ICs ohne Modell fehlen, Regler rechnen mit Richtwerten, Kondensatoren ohne Serienwiderstand (ESR) und Spulen ohne Sättigung. Ein ✓ ersetzt die Messung an der bestückten Platine nicht – dafür gibt es die Inbetriebnahme-Checkliste.

Siehe auch: [Messen: der Prüfstand](#t-measure) · [Inbetriebnahme-Checkliste](#t-bringup) · [Warnungen freigeben](#t-waivers)

<a id="t-circuit-sim"></a>
### Untersuchen: Einschalten, Verlauf, Kennlinie, Streuung, Fehler

*Sieben Rechnungen am Prüfstand, vom Einschaltstrom bis zur Frage, was ein defektes Bauteil anrichtet.*

Im Schritt **Messen** unter **Untersuchen** eine Rechnung wählen:

- **Einschalten**: Wie schnell stehen die Spannungen, wie groß ist der Einschaltstrom? Er hängt stark davon ab, wie schnell die Einspeisung ansteigt. Ein Netzteil braucht einige Millisekunden, ein Einstecken unter Spannung weniger als 0,1 ms.
- **Lastsprung**: Wie weit bricht die Spannung ein, wenn eine Last dazukommt?
- **Zeitverlauf**: Spannungen und Ströme über der Zeit. Für Netzteile mit Gleichrichter immer diese Rechnung nehmen, der Ruhezustand gilt dort nicht.
- **Kennlinie**: eine Größe über einem Bauteilwert, der Versorgung oder der Last.
- **Frequenzgang** und Stabilität von Operationsverstärkern. Üblich sind mindestens 45° Phasenreserve, besser 60°. Der gezeigte Wert ist eine Obergrenze.
- **Streuung**: Verteilung durch Bauteiltoleranzen und die Bauteile mit dem größten Einfluss.
- **Einzelfehler**: was eine Unterbrechung, ein Kurzschluss oder ein Wert an der Toleranzgrenze bewirkt.

| Taste | Wirkung |
|---|---|
| `M` | Messlinien im Diagramm |
| `+ / −` | Ausschnitt vergrößern oder verkleinern |
| `Pfeile` | Ausschnitt verschieben |
| `0` | alles zeigen |
| `Strg+Mausrad` | zoomen |
| `Umschalt+Mausrad` | verschieben |

#### Bauteilmodelle

- Modelle gibt es für Widerstände, Kondensatoren, Spulen, Dioden, Z- und Schutzdioden, LEDs, Transistoren, MOSFETs, Operationsverstärker, Komparatoren, Optokoppler, Relais, Regler und Akkus.
- MOSFETs folgen der wirklichen Gate-Spannung. Ein IRFZ44N ist mit 3,3 V nur teilweise eingeschaltet.
- Regler haben Strombegrenzung, Anlauf und Freigabepin. Schaltregler sind Mittelwertmodelle ohne Welligkeit. Einstellbare Regler nehmen ihre Spannung aus dem Teiler im Plan.
- Bausteine ohne Modell zählen mit ihrem Strom, wenn er bekannt ist. Transformatoren haben kein Modell: Die Sekundärspannung als Wechselspannung einspeisen.
- Jeder Wert nennt seine Herkunft: Datenblatt, Richtwert oder geschätzt.

**SPICE-Netzliste …** speichert das Modell für andere Programme. Die Kommentarzeilen darin nennen, was nicht übertragen ist.

> ⚠️ **Achtung:** Kondensatoren rechnen ohne Innenwiderstand und Spannungsverlust, Spulen ohne Sättigung. Findet die Rechnung keine Lösung, steht dort der Grund und keine Zahl.

Siehe auch: [Messen: der Prüfstand](#t-measure) · [Prüfstand: Befunde, Vorschläge und Bericht](#t-bench-findings) · [Prüfungen: Soll gegen Ist](#t-expect) · [Wie genau sind die Rechnungen?](#t-accuracy)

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

*Festlegen, wo Strom herein- und abfließt und was die Bauteile verheizen – dann Ströme und Temperaturen gemeinsam rechnen.*

Oben wählst du den Umfang: **Einfach** fragt nur, was an den Steckern anliegt. **Fortgeschritten** nimmt dazu Betriebsfälle, Ströme je Schiene und die Kühlung. **Experte** zeigt jeden Pin und jedes Bauteil. Beim Umschalten bleibt alles Eingetragene erhalten.

#### Einfach und Fortgeschritten

- **Versorgung**: die Spannung, bei Bedarf als Bereich, dazu freiwillig der Höchststrom der Quelle.
- **Last**: je Ausgang Ohm, Watt oder Ampere. **nichts** heißt, dass dort nichts hängt. Hat BoardLab einen Anschluss falsch eingeordnet, wählst du daneben die richtige Art.
- **Mehrere Ausgänge an einem Stecker** (Schrittmotor, LED-Kanäle): Gilt ein Wert für jeden einzeln, „je 1,5 A“ schreiben.
- **Akku hinter einem Lader oder einer Diode**: Er zählt als Last. Fragt BoardLab nach dem Ladestrom, den höchsten eintragen, den die Schaltung zulässt.
- **Regelt ein Transistor** statt nur zu schalten (Stromsenke, Längsregler, Operationsverstärker am Gate), fragt BoardLab nach der Spannung an der Last. Verlust ist der Rest der Versorgungsspannung mal Strom. Ohne diese Angabe bleibt er offen.
- Daraus entsteht der **Leistungsbaum**: jede Schiene und jeder Wandler mit Strom, Leistung und Verlust. Ein Klick auf eine Zeile zeigt Bereich und Herkunft.
- **mind.** steht vor einem Strom, solange an einem Ausgang die Angabe fehlt oder der Strom eines Teils nicht bekannt ist, etwa bei einem Relaiskontakt, Motor oder fremden Baustein. So ein Strom gilt nie als in Ordnung.
- Hängen mehrere Klemmen an derselben Schiene, hält BoardLab eine für die Einspeisung und fragt bei den übrigen nach. Ist es umgekehrt, stellst du die Art um.
- Weichen Netzklasse und hergeleiteter Strom voneinander ab, steht es unter den Angaben. Gerechnet wird mit dem größeren Wert.
- Lötfahnen, Schraubanschlüsse und Stromschienen stehen unter **Weitere Ausgänge**, weil eine Leitung daran hängen kann. Führen sie nur Strom auf der Platine weiter, wählst du **nichts**.
- Eine Stufe, die BoardLab nicht erkennt, wird nicht geraten, sondern mit einer Frage nach ihrer Leistung gemeldet.
- Lautsprecher rechnet BoardLab mit einem Sinuston bei voller Aussteuerung. Für Musik gibt es unter **Fortgeschritten** einen Betriebsfall mit einem Achtel der Leistung.

#### Experte

1. Unter **Was fließt wo** je Netz mindestens eine **Quelle** und eine **Last** mit Strom festlegen. Das geht in der Liste oder mit einem Klick auf ein Pad.
2. Unter **Bauteile** die Verlustleistungen ansehen. **geschätzt** heißt aus Schaltung oder Datenblatt vorbelegt. **offen** heißt unbekannt und nicht eingerechnet.
3. **Umgebung und Kühlung** einstellen: Temperatur, Einbaulage, Luftstrom, Gehäuse.
4. **Was BoardLab noch wissen möchte** beantworten. Jede Antwort macht das Ergebnis genauer.
5. Rechnen. Der Knopf heißt **Strom und Wärme berechnen**, wenn Quelle und Last festgelegt sind, sonst **Wärme berechnen**. Strg+Eingabe startet, Esc bricht ab.

Bei der gemeinsamen Rechnung wechseln sich Strom und Temperatur ab, bis sich nichts mehr ändert. Warmes Kupfer hat mehr Widerstand, das ist enthalten. **Nur Ströme** rechnet mit überall gleich warmem Kupfer. **Nur Wärme** rechnet mit den Bauteilen und vorhandenen Strömen.

> ⚠️ **Achtung:** Meldet BoardLab keinen Endzustand („So kann die Platine nicht betrieben werden"), wird das Kupfer bei diesem Strom immer heißer. Es nennt dann Netz, Lage und Stelle, aber keine Temperatur.

#### Ergebnis lesen

![Wärmebild der Demo-Platine: U2 ist zu heiß, fünf Bauteile fehlen in der Rechnung](img/heat.jpg)
*Wärmebild der Demo-Platine: U2 ist zu heiß, fünf Bauteile fehlen in der Rechnung*

**1** Kennzahl mit Bereich, erlaubter Temperatur und dem, was fehlt · **2** Verlauf über die Zeit, Lage und Deckkraft · **3** Anschlüsse, Leistungen, Kühlung und offene Fragen

- Die Ansicht wechselt zwischen **Ströme**, **Wärme** und **Beides**. Die Farbe zeigt **Dichte**, **Strom** oder **Abfall**.
- Am Wärmebild stehen Schilder an den wärmsten Bauteilen: Gelb ist grenzwertig, Rot ist zu heiß.
- **ok** steht nur da, wenn auch das obere Ende des Bereichs unter der erlaubten Temperatur liegt und keine Leistung fehlt.
- **Typische Last** und **Volllast** haben eigene Eingaben und Ergebnisse.
- Ändert sich eine Angabe, wird das Ergebnis als **Veraltet** markiert.

> 💡 **Tipp:** Strg+Z nimmt hier auch eingetragene Verlustdaten, Netzströme und den Lagenaufbau zurück.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Verlustleistung: woher sie kommt und was fehlt](#t-losses) · [Woher ein Wert kommt und was der Bereich bedeutet](#t-basis) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Strom je Leiterbahn](#t-layout-current)

<a id="t-thermal"></a>
### Wärme: wie warm wird die Platine?

*Temperatur je Bauteil und je Kupferlage, mit Bereich. Was die Rechnung enthält und worauf du achten musst.*

Jede Kupferlage hat eine eigene Temperatur. Die Wärme eines Bauteils geht an seinen Pads in die Platine, bei Bauteilen mit Wärmefläche vor allem dort. Vias leiten zwischen ihren Lagen. Oberseite, Unterseite und Rand kühlen getrennt.

- Zu jeder Temperatur steht ein Bereich. Für Entscheidungen das **obere** Ende nehmen.
- Bei Lüfter oder stehender Platine lässt sich angeben, längs welcher Seite die Luft strömt. Ohne Angabe gilt die lange Seite, das ist ungünstiger.
- Bauteile mit unbekannter Leistung sind **nicht eingerechnet**. Der Knopf **offen** zeigt nur diese Bauteile.
- Nicht bestückte Bauteile heizen und kühlen nicht.

#### FR4 ist nicht gleich FR4

Je nach Laminat leitet das Trägermaterial in der Ebene mit 0,45 bis 0,8 W/(m·K). BoardLab rechnet mit 0,6. Auf Platinen mit wenig Kupfer ändert das die Temperatur deutlich, bei großen Kupferflächen kaum. Der Bereich enthält das. Einstellen lässt es sich unter **Wärmeleitung des Trägers**.

#### RθJA aus dem Datenblatt

Der Wert gilt nur für die Testplatine des Herstellers. Ein Beispiel: Ein kleiner Spannungsregler ist mit 231 K/W angegeben, auf wirklichen Platinen maß der Hersteller je nach Kupfer 104 bis 227 K/W. Trägst du RθJC (unten) oder RθJB ein, wird das Ergebnis für dieses Bauteil genauer.

#### Vorher und nachher

**Kühlkörper vorschlagen, einsetzen und neu rechnen** probiert einen Kühlkörper aus. **Vorher / Nachher** zeigt den Unterschied.

> 💡 **Tipp:** Kupferfläche unter dem Bauteil und Vias zur Rückseite helfen am meisten.

> ⚠️ **Achtung:** Große Innenflächen mit vielen Vias rechnet BoardLab bis 16 % zu kühl, einen Regler im TO-252 auf vier vollen Lagen noch stärker. Bei knapper Auslegung nachmessen.

Siehe auch: [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Verlustleistung: woher sie kommt und was fehlt](#t-losses) · [Wärme je Lage: Ober- und Unterseite, Innenlagen](#t-thermal-layers) · [Wärme: Messung gegen Rechnung](#t-thermal-measure) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Gehäuse zum Drucken](#t-case)

<a id="t-losses"></a>
### Verlustleistung: woher sie kommt und was fehlt

*Wie BoardLab die Leistung je Bauteil vorbelegt, welche Angaben es braucht und was es nicht rechnet.*

Die Reihenfolge ist: Wert aus der Simulation, dann gerechnet aus Netzspannung, Strom und Datenblatt, zuletzt ein typischer Wert. Dein **eigener Wert** gilt immer vor allen anderen, auch 0. **↺** stellt auf berechnet zurück.

Ist zum Bauteil ein **Datenblatt** geladen, gehen dessen Höchstwerte vor BoardLabs eigenen Daten; Datenblatt und Seite stehen dabei. Typische Werte zählen nie als Grenze. Widersprechen sich beide stark, rechnet BoardLab mit dem ungünstigeren Wert und nennt das unter **Prüfung** als Hinweis.

- Eingeben kannst du Watt oder Ampere. Aus Ampere rechnet BoardLab Watt, wenn die Spannung bekannt ist.
- Ein Netzstrom aus den Regeln gilt für ein Bauteil nur, wenn er wirklich hindurch muss. Für einen Zweig den Strom am Teilnetz vorgeben.
- Ein typischer Wert ohne Bereich zählt im Ergebnis mit halb bis doppelt.

#### Verluste im Betrieb

Klickst du ein Bauteil an, stehen unter **Verluste im Betrieb** Schaltfrequenz, Einschaltanteil, Schaltzeiten, Ruhestrom, Wirkungsgrad und Drahtwiderstand. Die Werte werden im Projekt gespeichert und auf Wunsch für gleiche Bauteile übernommen. Gelesen werden auch die Bauteilfelder „DCR", „Iq", „Wirkungsgrad" und „fsw".

- **Schaltregler**: Den Wirkungsgrad aus dem Diagramm im Datenblatt für deine Spannungen und deinen Strom ablesen. BoardLab setzt keinen Wert von selbst ein.
- **MOSFET mit PWM**: Die Schaltfrequenz allein genügt nicht. Ohne Schaltzeiten steht nur der Durchlassverlust da, der wahre Verlust liegt höher. Aus dem Datenblatt die Schaltladung **Qsw** nehmen, mit Qgd kommt zu wenig heraus.

> ⚠️ **Achtung:** Nicht gerechnet werden beim unteren Transistor eines synchronen Abwärtswandlers Totzeit, Sperrverzug und Ausgangsladung. Der Verlust kann dort etwa doppelt so hoch sein.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Woher ein Wert kommt und was der Bereich bedeutet](#t-basis) · [Strom je Leiterbahn](#t-layout-current)

<a id="t-current"></a>
### Ströme: Spannungsabfall und Stromdichte

*Wie sich der Strom durch Bahnen, Flächen und Vias verteilt, wo es eng wird und was an der Last noch ankommt.*

1. Je Netz eine **Quelle** und eine **Last** festlegen. Bauteile mit Leistung an diesem Netz zählen als Last mit.
2. Rechnen und die Ansicht **Ströme** wählen.
3. Ein Netz in der Liste anklicken: Abfall und Widerstand je Last erscheinen, das Netz wird hervorgehoben.

- Gerechnet wird auf zwei Rastern. Der Unterschied ergibt die angezeigte Genauigkeit. Ist sie schlechter als 3 %, rechnet BoardLab von selbst feiner nach. Große Masseflächen brauchen dann bis etwa 12 Sekunden.
- Der Bereich enthält den Rasterfehler und die zulässige Kupferdicke, aber keine Klemmen und Stecker.
- Vias rechnen mit dem wahren Abstand der Lagen und der Wanddicke der Hülse. Durchsteck-Pads zählen mit Lot im ganzen Loch, nicht bestückte als leeres Loch.
- Ohne gewählten Lagenaufbau nimmt BoardLab Richtwerte und fragt nach dem bestellten Aufbau.

#### Norm und Messung

IPC-2221 ist ein Normwert für eine einzelne Bahn. Breite Bahnen ohne Kupferfläche darunter werden nach den Messungen der IPC-2152 deutlich wärmer: bei 12 A rund 25 K statt 10 K. Für Innenlagen setzt IPC-2221 nur den halben Strom an. Das ist ein Sicherheitsabschlag, keine Messung.

> ⚠️ **Achtung:** Gerechnet ist Gleichstrom. Stromverdrängung bei hohen Frequenzen ist nicht enthalten. Der Rückstrom über Masse zählt nur, wenn dort selbst Quelle und Last festgelegt sind.

Siehe auch: [Strom & Wärme: Ströme, Verluste, Erwärmung](#t-flow) · [Strom je Leiterbahn](#t-layout-current) · [Strom je Via](#t-current-vias) · [Hülse: Kupferdicke in Vias](#t-via-plating) · [Wie genau sind die Rechnungen?](#t-accuracy)

<a id="t-current-vias"></a>
### Strom je Via

*Wie viel Strom durch jedes Via fließt, was es verheizt und ob es das trägt.*

Nach der Stromrechnung steht unter dem Ergebnis die Tabelle **Strom je Via**, das am stärksten ausgelastete zuerst. In der 3D-Ansicht hat jedes Via mit Strom einen Ring: **grün** bis 80 %, **gelb** knapp, **rot** über der Grenze.

- **Strom** ist der größte Strom zwischen zwei benachbarten Lagen.
- **Verlust** ist I²·R der Hülse. Er geht in die Wärmerechnung ein.
- **IPC 10 K** ist der Anteil an dem Strom, den das Via nach IPC-2221 bei 10 K Erwärmung trägt. Das ist ein Richtwert, die Norm hat keine Vias gemessen.
- Bohrungen sind fertige Löcher. Die Kupferwand liegt außen herum.
- Durchsteck-Pads haben keine solche Grenze, weil Lot und Draht mittragen.

Ohne gerechnete Stromverteilung ist eine Aussage nur grob: Dann zählen Vias im Umkreis von 5 mm um eine Stelle zusammen (Richtwert).

Die Wanddicke stellst du mit **Hülse (Via-Kupfer)** unter **Regeln und Netzklassen** ein. Leer gilt der Wert des Fertigers, bei JLCPCB im Mittel 18 µm.

Siehe auch: [Ströme: Spannungsabfall und Stromdichte](#t-current) · [Hülse: Kupferdicke in Vias](#t-via-plating) · [Strom je Leiterbahn](#t-layout-current) · [Sacklöcher und verdeckte Vias](#t-blind-vias)

<a id="t-thermal-layers"></a>
### Wärme je Lage: Ober- und Unterseite, Innenlagen

*Jede Kupferlage hat eine eigene Temperatur. So zeigt sich, was Vias unter einem heißen Bauteil bringen.*

Zwischen den Lagen leitet das Trägermaterial quer zur Platine mit 0,3 W/(m·K) (typischer Wert) und jede Via-Hülse mit Kupfer. Sacklöcher und verdeckte Vias leiten nur zwischen ihren Lagen.

- Im Wärmebild wählst du die Lage: heißeste Lage, Oberseite, eine Innenlage oder Unterseite.
- Die Tabelle **Temperatur je Ebene** nennt heißeste Stelle und Mittel.
- Ist die Seite des Bauteils viel wärmer als die Gegenseite, kommt die Wärme kaum hindurch. Dann helfen mehr Vias.
- Unter **Wärmemodell** steht zum Vergleich das ältere 2D-Modell. Es nimmt beide Seiten gleich warm an und gibt darum keinen Bereich an. Auf der Demo-Platine zeigte es 91 °C statt 137 °C.

> ⚠️ **Achtung:** Vias zählen als leere Hülsen. Lack, Druck und Bauteilkörper leiten in dieser Rechnung nicht quer.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Strom je Via](#t-current-vias) · [Hülse: Kupferdicke in Vias](#t-via-plating) · [Sacklöcher und verdeckte Vias](#t-blind-vias)

<a id="t-emc"></a>
### EMV-Analyse

*Findet im Layout die üblichen Ursachen für Störungen: fehlende Rückwege, Schlitze, große Schleifen, weit entfernte Abblockkondensatoren.*

1. Schritt **EMV** öffnen und **EMV-Analyse starten**.
2. Oben steht die Zahl der Fehler, Warnungen, Hinweise und ungeprüften Punkte. Die Warnungen stehen zuerst.
3. Eine Zeile anklicken zeigt die Stelle mit Ring und Fadenkreuz. Esc hebt die Auswahl auf.

- **Rückweg der Bahnen**: Jede Signalbahn braucht eine Masse- oder große Versorgungsfläche höchstens 1 mm darunter oder darüber, oder Masse höchstens 1 mm daneben. Ringe mit Nummer sind Lücken.
- **Schlitze**: Trennt eine Leiterbahn oder ein Spalt die Fläche unter einem Signal und muss der Rückstrom mehr als 10 mm außen herum, wird die Stelle gemeldet, bei Takten, Bussen und schnellen Paaren als Warnung. Eine zweite Masselage dahinter hilft nur mit Masse-Vias auf beiden Seiten. Rauten mit Nummer sind Schlitze.
- **Abblockkondensatoren**: Gemessen wird der Weg im Kupfer vom ungünstigsten Versorgungspin zum nächsten geeigneten Kondensator und über Masse zurück. Grenze 6 mm, nach dem Datenblatt eines Controllers; für andere Bausteine ist das ein Richtwert.
- **Schaltschleifen der Regler**: siehe „Schaltregler: heiße Schleife".
- **Netze, größte Schleife zuerst**: Große Schleifen strahlen ab und fangen Störungen ein.
- **Lagenaufbau** und Abstand zur Netzspannung.

#### Überschlag der Abstrahlung

Dafür braucht BoardLab Schaltfrequenz, geschalteten Strom und Flankenzeit. Ohne diese Angaben gibt es keine Zahl. Das Ergebnis taugt nur zum Vergleichen von Varianten. Kabel, Gehäuse und Gleichtaktströme fehlen und überwiegen oft.

> 💡 **Tipp:** Die wirksamste Einzelmaßnahme ist eine durchgehende Massefläche direkt unter den Signalleitungen.

> ⚠️ **Achtung:** Das ist keine Feldsimulation und ersetzt keine EMV-Messung. Antennennetze werden genannt, aber nicht beurteilt. Regler, Module und nicht erkannte Bausteine stehen unter „nicht geprüft".

Siehe auch: [Schaltregler: heiße Schleife](#t-hot-loop) · [Kupferflächen und Vias](#t-layout-pour) · [Kupferlagen: 1, 2, 4 oder 6 wählen und jederzeit ändern](#t-layers) · [Wie genau sind die Rechnungen?](#t-accuracy) · [Prüfung: alle Befunde auf einen Blick](#t-checks)

<a id="t-thermal-measure"></a>
### Wärme: Messung gegen Rechnung

*Gemessene Temperaturen der echten Platine eintragen, mit der Rechnung vergleichen und das Wärmemodell daran kalibrieren.*

1. Im Schritt **Strom & Wärme** rechnen.
2. Unter **Messung gegen Rechnung** je Messpunkt ein **Bauteil** (Gehäuse oder Platine daneben) oder einen **Punkt** (x/y in mm) wählen, Seite, gemessene Temperatur und Umgebung eintragen. Dazu Betriebsdauer (leer = eingeschwungen), Zeitpunkt, Betrieb (z. B. „12 V, 2 A") und den an der Kamera eingestellten Emissionsgrad.
3. Die Tabelle zeigt je Punkt gemessen, gerechnet und die Abweichung in K und in Prozent der gemessenen Erwärmung, darunter eine **Gesamtbewertung**.
4. **Messmittel** wählen: **Wärmebildkamera** oder **Thermoelement**. Kamerawerte rechnet BoardLab auf den Emissionsgrad der Fläche um und zeigt ihre Unsicherheit. Auf blankem Metall zählt nur das Thermoelement.
5. Bei mehreren Punkten **Kalibrierung vorschlagen**: BoardLab sucht die drei Modellgrößen, mit denen die Rechnung am besten zur Messung passt, und zeigt die Abweichung vorher und nachher. **Übernehmen** gilt nur für dieses Projekt.

#### Was verglichen wird

- Die Rechnung wird auf die Umgebung der Messung verschoben (gleiche Erwärmung über der Umgebung). War die Umgebung bei der Messung 22 °C statt 25 °C, zählt das nicht als Abweichung.
- **Bauteil – Gehäuse** vergleicht mit der gerechneten Sperrschicht; der Unterschied Gehäuse–Sperrschicht ist vernachlässigt (geschätzt, bei kleinen Leistungen wenige K). **Platine daneben** und Punkte vergleichen mit dem Feld der gewählten Seite.
- Mit Betriebsdauer wird mit dem Bild der Rechnung zu dieser Zeit verglichen (zwischen zwei Bildern gemittelt); länger als die gerechnete Dauer zählt als eingeschwungen.
- Bewertung (geschätzte Richtwerte): gut bis 3 K oder 10 % der Erwärmung, ansehen bis 8 K oder 25 %, darüber passt das Modell nicht – meist Verlustleistung, Kühlung oder Emissionsgrad prüfen.

> ⚠️ **Achtung:** **Blankes Kupfer und Zinn** strahlen kaum (Emissionsgrad etwa 0,05–0,3). Eine Wärmebildkamera zeigt dort viel zu niedrige Temperaturen. Auf Lötstopplack, Bauteilgehäuse oder ein Stück Kaptonband/matten Lack messen und an der Kamera ε ≈ 0,95 einstellen.

#### Wärmebild

**Wärmebild importieren** (JPG/PNG) legt das Bild als Hintergrund über die Platine: vier Ecken anklicken (gleicht auch eine schräge Aufnahme aus) oder zwei (oben links, unten rechts – nur Verschieben, Drehen, Maßstab). Danach setzt ein Klick ins Bild den Messort. **Temperaturen liest BoardLab nicht aus den Farben ab** – ohne die Farbskala und Einstellungen der Kamera wäre das geraten; den Wert aus der Kamera-Software eintragen.

#### Kalibrierung

> ⚠️ **Achtung:** Nur kalibrieren, wenn die Leistungen gemessen sind. Eine falsche Leistung sieht genauso aus wie ein anderer Wärmeübergang. BoardLab nennt den Leistungsfaktor, der die Messung ebenso erklärt. Eine Kalibrierung aus Version 0.7.3 oder älter neu bestimmen, weil sich die Rechnung geändert hat.

- **FR4 quer (k_z)**: Wärmeleitung durch das Basismaterial (Standard 0,3 W/(m·K), geschätzt). Wirkt auf den Unterschied Ober-/Unterseite (Modell „Lagen getrennt").
- **Faktor Durchsteck-Pad**: wie viel besser ein Durchsteck-Pad Wärme durch die Platine leitet als seine Kupferhülse allein (Lot, Pin). Ohne Durchsteck-Pads ohne Einfluss – bleibt dann unverändert.
- **Konvektion ×**: Faktor auf die Wärmeabgabe an die Luft (Einbaulage, Luftzug, Gehäuse).
- Gesucht wird nach der Methode der kleinsten Quadrate (Levenberg–Marquardt) mit leichtem Zug zum Standardwert, innerhalb fester Grenzen. Jeder Schritt ist eine ganze Wärmerechnung – das dauert einige Sekunden. Stößt eine Größe an die Grenze, steckt der Fehler meist woanders.
- Übernommen steht im Wärmeschritt **kalibriert an n Messpunkten**; **Auf Standard zurücksetzen** nimmt es zurück. Messpunkte, Wärmebild und Kalibrierung werden mit dem Projekt gespeichert.

> 💡 **Tipp:** Mindestens drei Punkte an verschiedenen Stellen messen (heißes Bauteil, Platine daneben, Rückseite, ein Punkt weiter weg) – sonst lassen sich die drei Größen nicht auseinanderhalten.

Siehe auch: [Wärme: wie warm wird die Platine?](#t-thermal) · [Wärme je Lage: Ober- und Unterseite, Innenlagen](#t-thermal-layers) · [Ströme: Spannungsabfall und Stromdichte](#t-current)

<a id="t-hot-loop"></a>
### Schaltregler: heiße Schleife

*Fläche und Länge der Schleife mit dem schnell geschalteten Strom bei Abwärts- und Aufwärtswandlern – aus dem echten Layout.*

In einem Schaltregler gibt es eine Schleife, in der der Strom bei jedem Schaltvorgang in wenigen Nanosekunden springt: beim **Abwärtswandler** Eingangskondensator → Schalter (VIN–SW) → unterer Schalter oder Freilaufdiode → Masse zurück zum Eingangskondensator; beim **Aufwärtswandler** Schaltknoten → Diode bzw. oberer Schalter → Ausgangskondensator → Masse → Regler. Ihre Fläche bestimmt die abgestrahlte Störung und die Spannungsspitzen am Schaltknoten.

#### Wie BoardLab sie findet

- Regler aus der Bauteildatenbank oder am Typnamen (z. B. TPS54…, TLV62…, TPS61088, MT3608), fertige Module zählen nicht. Pins nach Namen (SW/LX/PH, VIN/PVIN, GND); fehlt der Name, gilt das Netz mit der Spule als Schaltknoten.
- Eingangs- bzw. Ausgangskondensator: der am nächsten liegende Kondensator zwischen dem Netz und Masse. Diode am Schaltknoten = asynchron, sonst synchron (Schalter im IC).
- Jeder Abschnitt folgt dem kürzesten Weg durch das wirkliche Kupfer, um Schlitze und Freistellungen herum, über Vias auch in die Nachbarlage. Lagenwechsel werden gezählt. Nicht verlegte Abschnitte zählen als Luftlinie und sind markiert; im IC zählt die Luftlinie zwischen den Pins.
- Fläche in der Draufsicht und dazu die Fläche zwischen den Lagen. Kreuzt sich die Schleife, zählen alle Teile.

#### Induktivität

Auf Wunsch rechnet BoardLab die Induktivität der Schleife, das dauert einige Sekunden. Sie bestimmt die Spannungsspitze am Schaltknoten: Bei 1 nH und 1 A in einer Nanosekunde entsteht 1 V. Eine durchgehende Massefläche direkt darunter senkt sie deutlich. Beispiel für eine Schleife von 8 × 4 mm: 13,5 nH ohne Fläche, 7,1 nH mit Fläche 0,21 mm darunter, 9,4 nH mit einem Schlitz in dieser Fläche, 12,2 nH mit der Fläche auf der Rückseite einer 1,6-mm-Platine.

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
5. **Andere Datei …** tauscht die Gegenplatine. Stecker und eigene Zuordnung bleiben nur, wenn es sie dort gibt.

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

<a id="t-kicad-export"></a>
### Für KiCad speichern: Platine und Regeln

*Zwei Dateien mit gleichem Namen: die Platine und die Projektdatei mit Regeln und Netzklassen.*

1. Schritt **Stückliste & Export** öffnen.
2. Unter **Einzeldateien** auf **Für KiCad speichern (Platine und Regeln)** klicken.
3. Beide Dateien, `.kicad_pcb` und `.kicad_pro`, im selben Ordner lassen. Fehlt die Projektdatei, gelten in KiCad die Vorgaben statt deiner Regeln. Gibt es sie schon, fragt BoardLab vor dem Ersetzen.

- Geschrieben wird das Format von KiCad 8. Das Format von KiCad 9 kommt nur, wenn die Platine es braucht, zum Beispiel wegen einzelner offener Vias.
- Pinnamen, Pads mit eigener Form je Lage, Sperrflächen und die Reihenfolge der Kupferflächen gehen mit.
- Lagen, die KiCad nicht kennt, kommen auf User.1 bis User.9 und behalten dort ihren Namen.
- **Es fehlen** eigene STEP-Modelle aus Altium und EasyEDA, Bauteilhöhen, Längengruppen und Stromangaben. Der Bericht am Knopf nennt jede Lücke.

> 💡 **Tipp:** Beim Öffnen einer KiCad-Platine liest BoardLab die `.kicad_pro` mit gleichem Namen mit. Regeln aus einer `.kicad_dru` nennt es, wertet sie aber nicht aus.

Siehe auch: [Platine öffnen, neu beginnen, speichern](#t-open) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Pinnamen: woher sie kommen und warum sie zählen](#t-pin-names) · [Regeln und Netzklassen](#t-layout-rules)

<a id="t-bom-order"></a>
### Bestellampel: kann das so zu JLCPCB?

*Je Bereich: bestanden, nicht bestanden oder nicht geprüft – mit der Zahl der geprüften Dinge.*

- **Rot**: so nicht bestellen. Zum Beispiel Fehler in der Regelprüfung oder Entwurfsprüfung, offene Verbindungen, Bauteile ohne LCSC-Nummer oder eine Datei, die nicht zur Platine passt.
- **Gelb**: vorher ansehen.
- **Grün**: alles geprüft und in Ordnung. **Nicht geprüft ist nie grün.**

Die Tabelle zeigt für Platine und Bestückung, wie viele Dinge geprüft und wie viele offen sind. Damit der Strom geprüft werden kann, für die Versorgungsnetze einen Strom angeben. Damit die Dateien geprüft werden, erst **Dateien erzeugen und prüfen**.

#### Teile ohne LCSC-Nummer

Sie sperren die Bestückung, weil der Fertiger sie sonst weglässt. Es gibt drei Auswege: Nummer eintragen, das Teil auf „nicht bestücken" setzen oder **Nur blanke Platine bestellen**. Dann bleiben Teilenummern, Bestand und Drehung außer Acht.

#### Bestand und Preise abrufen

Fragt für jede LCSC-Nummer die öffentliche Teileseite ab, kostenlos und ohne Anmeldung. Danach vergleicht BoardLab das bestellte Teil mit der Platine: Wert, Baugröße, Nennspannung, Leistung, Reglerspannung, N- oder P-Kanal, Quarzfrequenz und Anschlussbelegung. Es warnt auch bei abgekündigten Teilen.

#### Drehung

Wo die Drehung nicht belegt ist, steht das Bauteil unter „Drehung in der Bestellvorschau prüfen". Das betrifft vor allem Dioden, LEDs, gepolte Kondensatoren, QFN, Buchsen und Module.

**Angaben für die Bestellung**: Lagen, Dicke, Lackfarbe und Oberfläche wählst du hier. Sie sind dieselben wie im Schritt Ansicht.

> ⚠️ **Achtung:** Die Ampel ersetzt nicht den Blick in die Bestellvorschau. Pin 1 und Polung dort immer selbst ansehen.

Siehe auch: [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Fertigungspaket prüfen: Passen die Dateien zur Platine?](#t-package-check) · [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Preisschätzung und günstigere Teile](#t-bom-price) · [Fertigung und Bestückung: was der Fertiger beanstanden würde](#t-check-dfm) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

<a id="t-bom-price"></a>
### Preisschätzung und günstigere Teile

*Was Platine, Bestückung und Bauteile ungefähr kosten – und wo ein Basic-Teil die Rüstpauschale spart.*

Die Tabelle unter der Ampel schätzt **Platine**, **Bestückung** (Einrichten, Schablone, Lötstellen) und nach dem Abruf die **Bauteile** für die gewählte Stückzahl.

> ⚠️ **Achtung:** Das ist eine grobe Schätzung aus abgelesenen Werten. JLCPCB ändert Preise und Aktionen laufend; Versand, Zoll und Steuern fehlen. Verbindlich ist nur der Preis im Bestellformular.

#### Günstigere Teile

Vorschläge für andere Teile gibt es an einer einzigen Stelle: unter der Stückliste im Abschnitt **Rüstgebühr sparen und günstigere Teile** (der JLC-Optimierer, Beschreibung im Thema „Stückliste mit Preisen"). Er macht dort alles in einem Zug, mit denselben strengen Kriterien: Ersatz für Extended-Teile, ein Nummernvorschlag für Widerstände und Kondensatoren ohne LCSC-Nummer und gleichwertige, deutlich günstigere Teile ohne Klassenwechsel.

> 💡 **Tipp:** „Basic"-Teile liegen bei JLCPCB fest in den Automaten. Für jedes „Extended"-Teil fällt eine Rüstpauschale an – bei kleinen Stückzahlen oft mehr als das Bauteil kostet.

Siehe auch: [Aussehen und Aufbau der Platine](#t-view-board) · [Stückliste mit Preisen: je Bauteil und gesamt](#t-bom-prices) · [Fertiger vergleichen (Preis-Richtwert)](#t-bom-compare) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Bauteiltabelle: Werte, Footprints, LCSC-Nummern und „nicht bestücken"](#t-sch-fields)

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

Im Schritt **Stückliste & Export** steht über der Stückliste eine Zusammenfassung, in der Tabelle hat jede Position drei Preisspalten. Gleiche Bauteile (gleicher Wert, gleiche Bauform, gleiche LCSC-Nummer) sind eine Position, auch wenn der Wert verschieden geschrieben ist. Trägt eine Nummer zwei verschiedene Werte, bleiben es zwei Zeilen, und die Bestellampel meldet es.

![Stückliste der Demo-Platine mit Preisen für 50 Platinen](img/bom-prices.jpg)
*Stückliste der Demo-Platine mit Preisen für 50 Platinen*

**1** Zusammenfassung: Bauteile je Platine, ganze Bestellung, Summe; bei Extended-Teilen dazu die Rüstgebühr · **2** Für wie viele Platinen gerechnet wird · **3** Je Position: Stückpreis mit Staffel, Summe je Platine (Anzahl × Stückpreis), Summe der Bestellung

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
- Ist noch gar kein Preis bekannt, steht als Summe „unbekannt“ da. Bleibt eine Position ohne Preis, steht der **Grund** in der Zeile: keine LCSC-Nummer, Nummer unbekannt, JLCPCB und LCSC nennen keinen Preis oder Abfrage ohne Antwort (dann **erneut online abfragen**).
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
### Bestückungsvorschau, Drehung und Pin 1

*Zeigt, was der Bestücker setzt, wo Pin 1 liegt und wo die Drehung nicht belegt ist.*

- Farben: Grün wird bestückt. Weitere Farben zeigen Teile ohne LCSC-Nummer, Handbestückung und nicht bestückte Teile. Die Legende steht darunter.
- Der **weiße Punkt** markiert Pin 1. Er steht nur, wo ein Pad wirklich „1" oder „A1" heißt.
- **Orange gestrichelt** heißt: Drehung nicht belegt.

JLCPCB zählt die Nulllage mancher Gehäuse anders als die Bibliotheken. BoardLab vergleicht die Lage der Pads mit der Nulllage im Katalog, für Ober- und Unterseite und unabhängig davon, aus welchem Programm die Platine stammt. Die **blaue Gradzahl** ist diese Korrektur, die gelbe eine eigene.

1. Bei der Bestellung die Vorschau von JLCPCB mit dieser Vorschau vergleichen.
2. Sitzt der Punkt dort an einer anderen Ecke, hier das Bauteil **anklicken**. Die Korrektur dreht sich um 90° weiter, für alle Bauteile mit diesem Gehäuse.
3. Stimmt sie, **Drehung stimmt** drücken. Das gilt für alle Teile dieser Bauform.
4. Die Bestückungsliste neu speichern.

- Die Bestückungsliste nennt die **Mitte der gelöteten Pads**, nicht den Bezugspunkt der Bibliothek.
- Buchsen mit SMD-Pads und Durchsteck-Laschen stehen in der Liste. Die Laschen musst du eventuell von Hand löten.

> ⚠️ **Achtung:** Auf der **Unterseite** schreiben verschiedene Programme die Drehung verschieden. Bei Teilen mit 0° oder 180° kann das eine halbe Umdrehung ausmachen. Die Bestellampel weist darauf hin. Diese Teile in der Vorschau besonders genau ansehen.

Siehe auch: [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Prüfpunkte und Passermarken](#t-layout-testpoints)

<a id="t-bom-fab"></a>
### Dateien für die Fertigung erzeugen und prüfen

*Alle Dateien in einer Liste, jede nach dem Erzeugen wieder eingelesen und mit der Platine verglichen.*

1. Schritt **Stückliste & Export** öffnen und **Dateien erzeugen und prüfen** drücken.
2. Jede Zeile zeigt Zustand, Grund und Größe. Das Auge öffnet die Vorschau, die Diskette speichert die Datei. Danach steht da, wohin gespeichert wurde.
3. **Alle als ZIP** speichern und bei JLCPCB hochladen. Für die Bestückung braucht JLCPCB zusätzlich Stückliste und Bestückungsliste.

![Dateiliste nach dem Erzeugen](img/fab-files.jpg)
*Dateiliste nach dem Erzeugen*

**1** Je Datei: Zustand, Größe, Vorschau und Speichern

- Erzeugt werden Gerber, Bohrdateien, Prüfnetzliste, Jobdatei, Stückliste, Bestückungsliste, Zeichnungen als PDF, KiCad-Projekt und STEP.
- Runde Ausschnitte bis 6,3 mm (Führungslöcher von Buchsen, Haltelöcher) stehen als Bohrung ohne Hülse in der Bohrdatei, nicht als Fräsung im Umriss.
- Zustände: bereit, mit Hinweis, passt nicht, fehlt etwas, entfällt. Eine Datei, die nicht zur Platine passt, lässt sich nicht speichern.
- Änderst du danach die Platine, gelten die Dateien als veraltet.
- Im ZIP liegen auch die Bestellangaben als Text und, wenn eine Drehung nicht belegt ist, die Liste `…_CPL_bitte_pruefen.txt`.
- Teile mit gleichem Wert, aber verschiedener Hersteller-Teilenummer stehen in getrennten Zeilen der Stückliste.

> 💡 **Tipp:** Die Stückliste trennt mit Komma, weil JLCPCB das verlangt. Eine deutsche Tabellenkalkulation zeigt beim Doppelklick alles in einer Spalte: dort über „Daten importieren" öffnen.

> ⚠️ **Achtung:** Ist die Bestellampel rot, erst die roten Punkte erledigen.

Siehe auch: [Fertigungspaket prüfen: Passen die Dateien zur Platine?](#t-package-check) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Für KiCad speichern: Platine und Regeln](#t-kicad-export)

<a id="t-package-check"></a>
### Fertigungspaket prüfen: Passen die Dateien zur Platine?

*Ein ZIP aus BoardLab oder einem anderen Layoutprogramm wieder einlesen und mit der offenen Platine vergleichen.*

1. Die Platine öffnen, zu der das Paket gehört.
2. In **Stückliste & Export** unter **Fertiges Paket prüfen** auf **ZIP wählen …** klicken.
3. Die Ergebnisse lesen: in Ordnung, Fehler oder nicht geprüft. Mängel der Platine selbst stehen getrennt.

- Verglichen werden Kupfer, Lötstopp, Paste, Druck, Umriss, Bohrungen, Prüfnetzliste, Stückliste und Bestückungsliste.
- Die Verbindungen werden aus den Kupferbildern und Bohrdateien neu ermittelt. Kurzschlüsse und Unterbrechungen in den Dateien fallen so auf.
- Bei Fehlern nennt BoardLab nach Möglichkeit den Grund: Lagen vertauscht, spiegelverkehrt, Zoll statt Millimeter, verschoben.
- Ein eigener Nullpunkt stört nicht, solange er in allen Dateien gleich ist.

#### Grenzen

- Bei Dateien anderer Programme gelten gröbere Grenzen: Kupferkanten 0,05 mm, Öffnungen im Lötstopp 0,1 mm, Bohrungen 0,02 mm. Sehr kleine Abweichungen bleiben unbemerkt.
- Schrift wird nicht verglichen.
- Wie der Bestücker ein Teil in seiner Bibliothek ausrichtet, lässt sich nicht prüfen. Pin 1 und Polung in seiner Vorschau ansehen.

> 💡 **Tipp:** Einzelne Gerber-Dateien aus einem anderen Programm vergleicht **Gegenprobe mit einzelnen Gerber-Dateien**.

Siehe auch: [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order)

<a id="t-release-page"></a>
### Freigabeseite: alles auf einen Blick, bevor es hinausgeht

*Bild, offene Punkte, Teileverfügbarkeit, deine Bestätigungen und die Dateien auf einer Seite.*

1. Unter **Stückliste & Export** die Dateien erzeugen und den Bestand abfragen.
2. Bei **Freigabebündel** auf **Freigabe ansehen …** klicken.
3. Unter **Selbst bestätigen** abhaken, was du nachgesehen hast, zum Beispiel Drehung und Anschlussbelegung, und deinen Namen eintragen.
4. **Bündel speichern …** drücken.

- Die Haken setzt nur du. Keine KI und kein Werkzeug kann das.
- Ein Haken gilt für genau diesen Stand. Änderst du danach Platine, Bauteile oder Stückliste, ist er wieder offen.
- Offene Haken sperren nichts. Im Bündel steht in `Freigabe.txt`, was bestätigt ist, wann, von wem, und was nicht. Gesperrt ist nur, wenn die Dateien nicht zur Platine passen oder der Export gesperrt ist.
- Beim Bestand steht, wann er abgefragt wurde und für wie viele Platinen. „Nicht geprüft“ heißt nicht, dass genug da ist.

> ⚠️ **Achtung:** Der Name wird eingetragen, nicht geprüft. Die Freigabe ist eine Notiz für dich und dein Team, keine Unterschrift.

Siehe auch: [Freigabebündel: ein Stand zum Ablegen](#t-release-bundle) · [Bestellampel: kann das so zu JLCPCB?](#t-bom-order) · [Interaktive Stückliste: von Hand bestücken](#t-bom-page) · [Gesamturteil: nicht fertig, nicht beurteilt, fast fertig oder bestellfertig](#t-verdict)

<a id="t-bom-page"></a>
### Interaktive Stückliste: von Hand bestücken

*Eine HTML-Datei für jeden Browser: Position anklicken, die Stellen leuchten auf der Platine, abhaken.*

1. Unter **Einzeldateien** auf **Interaktive Stückliste (HTML)** klicken und speichern. Im Freigabebündel liegt sie unter `Bestueckung`.
2. Die Datei im Browser öffnen, auch auf dem Tablet an der Werkbank.
3. Eine Position anklicken: Alle Stellen leuchten. Ein Bauteil im Bild anklicken: Die Position steht in der Liste.
4. Abhaken, was sitzt. Oben steht, wie viele Bauteile gesetzt sind.

- Pfeil hoch und runter wechselt die Position, die Leertaste hakt ab. Ein zweiter Klick auf dasselbe Bauteil hakt nur dieses ab.
- Der Punkt markiert Anschluss 1, ein rotes K die Kathode, ein rotes + den Pluspol. Steht die Polung nicht in den Daten, sagt die Seite das.
- Die Unterseite ist von unten gesehen.
- Die Datei braucht kein Internet und sendet nichts. Die Haken bleiben im Browser des Geräts; eine neue Revision beginnt ohne Haken.

> 💡 **Tipp:** Teile, die nicht bestückt werden, stehen nicht auf der Seite.

Siehe auch: [Bestückungsvorschau, Drehung und Pin 1](#t-bom-assembly) · [Freigabeseite: alles auf einen Blick, bevor es hinausgeht](#t-release-page) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab)

<a id="t-release-bundle"></a>
### Freigabebündel: ein Stand zum Ablegen

*Ein ZIP mit allem, was zu einer Revision gehört, samt Prüfbericht, Prüfsummen und Unterschied zum vorigen Stand.*

1. Unter **Freigabebündel** Revision, Projekt und Bearbeiter eintragen.
2. **Bündel speichern …** drücken.

Darin stecken die Fertigungsdaten zum Hochladen, Stück- und Bestückungsliste, die interaktive Stückliste, Bestückungsplan beider Seiten und Schaltplan als PDF, KiCad, STEP, die Freigabe mit deinen Bestätigungen, Prüfbericht, Hinweise aus dem Import, Prüfsummen (SHA-256) und der Unterschied zum vorigen Bündel. Der letzte Stand wird im Projekt gespeichert.

- Gibt es die Revision schon und hat sich etwas geändert, warnt BoardLab. Dann eine neue Revision vergeben.
- Auch eine andere Drehung, ein weggelassenes Teil oder eine andere Teilenummer zählt als Unterschied.
- Das eigene Bündel lässt sich später unter **Fertiges Paket prüfen** wieder prüfen, dort zählen zusätzlich die Prüfsummen.

> 💡 **Tipp:** Das Bündel passt gut zu den **Freigaben** in der Kopfleiste: erst alle Schritte ansehen und freigeben, dann das Bündel ablegen.

Siehe auch: [Freigabeseite: alles auf einen Blick, bevor es hinausgeht](#t-release-page) · [Interaktive Stückliste: von Hand bestücken](#t-bom-page) · [Kopfleiste: Freigaben, vier Häkchen und Elektrik](#t-head-bar) · [Dateien für die Fertigung erzeugen und prüfen](#t-bom-fab) · [Fertigungspaket prüfen: Passen die Dateien zur Platine?](#t-package-check) · [Schaltplan ansehen, drucken und als PDF speichern](#t-sch-print)

## Bibliothek

<a id="t-library"></a>
### Bibliothek: Symbole, Footprints, Online-Teile

*KiCad-Bibliothek durchsuchen, Teile von LCSC holen, eigene Bauteile anlegen.*

1. **Bibliothek** in der Kopfzeile öffnen.
2. Oben die Quelle wählen: Symbole, Footprints, eigene Bauteile oder die Online-Suche (LCSC).
3. Suchbegriff eingeben – mehrere Wörter grenzen ein (`0603 widerstand`). Übliche deutsche Wörter gehen auch, und Bindestriche dürfen fehlen (`SOT23`). Passt nichts ganz, zeigt die Liste Ähnliches.
4. Rechts die Vorschau; darunter **In den Schaltplan setzen** oder **Auf Platine platzieren**.

Baugrößen wie `0603` sind Zollmaße, wie bei JLCPCB. Bei Bauteilen mit beiden Maßen im Namen steht das Zollmaß in der Liste dabei.

**Jetzt aktualisieren** beim JLC-Sortiment ersetzt die gespeicherte Liste erst, wenn die neue da ist. Ohne Netz bleibt der alte Stand, mit Datum.

> 💡 **Tipp:** Ein Teil von LCSC bringt Footprint, Schaltsymbol, 3D-Modell und Teilenummer gleich mit.

> 💡 **Tipp:** Eigene Bauteile entstehen aus wenigen Angaben (Pinzahl, Raster, Padgröße) – sinnvoll, wenn es das Gehäuse nirgends gibt. Zweireihig gehen gerade Zahlen, dazu 3 (wie SOT-23) und 5 (wie SOT-23-5); andere über die freie Pad-Tabelle.

Siehe auch: [Schaltplan: Bauteile setzen und verschieben](#t-sch-basics) · [Bauteile platzieren und verschieben](#t-layout-move)
