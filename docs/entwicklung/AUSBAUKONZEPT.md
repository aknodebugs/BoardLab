# BoardLab – Ausbaukonzept (überarbeitet)

> **Interne Planungsnotiz aus der Entwicklung (Dezember 2026), teils überholt.** Der aktuelle Stand steht in der [README](../../README.md#stand).
>
> **Überholt seit Januar 2027: alles zu Modellen auf dem eigenen Rechner** (H1, Bewertungssatz, Einlernen, Anlernen). Sie fanden in der Messung zu wenig Fehler und sind ausgebaut. BoardLab arbeitet mit einer starken KI über MCP.

## 1. Leitbild

Zielbild: BoardLab ist ein PCB-Werkzeug, das jeden Schritt deterministisch prüft und begründet, von der Anforderung bis zur Bestellung. Es läuft vollständig lokal, mit dem eigenen Modell oder dem eigenen Claude-Abo, ohne Credits und ohne Upload. Ein Profi wechselt, weil er nichts riskiert: Er nimmt KiCad- und EAGLE-Projekte verlustfrei mit, kann jederzeit nach KiCad zurück, verliert nie Arbeit und arbeitet mit gewohnten Tastenkürzeln. Dazu bekommt er Strom-, Wärme-, EMV- und Fertigungsprüfung, die nach jeder Änderung live mitlaufen. Auch jede KI-Änderung wird geprüft.

**Zielgruppe (neu):** Hardware-Einzelentwickler und kleine Firmen mit Platinen von 2 bis 4 Lagen, vor allem Power- und Embedded-Platinen. HDI und DDR versprechen wir ausdrücklich nicht.

**Messbare Ziele (neu):**
- 10 öffentliche KiCad-Projekte gehen verlustfrei rein und wieder raus.
- DRC braucht bei 5.000 Pads unter 100 ms (inkrementell).
- Beim Verschieben laufen 60 fps bei 5.000 Pads.
- Lokale KI (qwen3-14B, gpt-oss-20B) löst 70 % eines festen Aufgabensatzes.
- Kein Datenverlust nach einem erzwungenen Absturz.

## 2. Die 5 größten Hebel

**H1 – Lokale KI härten und messen**
- *Problem:* `src/assistant/local.ts` (269 Zeilen) spricht schon Ollama, LM Studio, llama.cpp und Jan über die Live-Brücke an (`probeLocal`, `runLocalChat`). Es fehlen aber Messung und Zuschnitt: 46 Werkzeuge und eingerücktes JSON sprengen den Kontext kleiner Modelle. Eine eigene Server-Adresse ist schon auf Rechner, Heimnetz und Tailscale beschränkt (`isLocalUrl`); Einrichten per Klick mit Grafikkarten-Prüfung steht (`hardware.ts`, `ollamaSetup.ts`).
- *Lösung:*
  - Ein Bewertungssatz mit 20 Aufgaben, der automatisch gegen qwen3-14B und gpt-oss-20B läuft und Erfolgsquote sowie Zeit misst.
  - Werkzeugprofile: „voll“ für Claude, 8–12 Werkzeuge je Phase für lokale Modelle. Dazu kompakte Ausgaben.
  - Makro-Werkzeuge `run_checks`, `ask_user` und `snapshot`. Jede ändernde Aktion meldet den Prüfstand vorher und nachher.
  - Adressen im eigenen Netz (heute stillschweigend erlaubt) nur noch nach ausdrücklicher Freigabe mit Warnung.
  - Leitlinie: Das LLM übersetzt Absicht und Text. Rechnen, Platzieren, Verlegen und Prüfen bleiben deterministisch.
- *Warum besser:* Vergleichbare Dienste laufen in der Cloud und rechnen nach Verbrauch ab.
- *Aufwand:* klein bis mittel. Die Profile werden erst nach der ersten Messung eingeschätzt.

**H2 – Kein Einsperren: Projekte rein und raus, ohne Datenverlust**
- *Problem:* Gelesen werden nur Platinen. `.kicad_sch` wird abgewiesen, Netzklassen aus `.kicad_pro` fehlen, ein Rückweg nach KiCad fehlt. Automatische Sicherung und Wiederherstellen gibt es schon; eine Dateisperre auf dem Netzlaufwerk und atomares Speichern der Projektdatei fehlen.
- *Lösung:*
  - Zuerst `.kicad_pcb` schreiben, mit Rundlauf-Test (lesen, schreiben, lesen, Diff null). Das kommt noch vor Blättern und Bussen.
  - Danach `.kicad_pro` und `.kicad_sch` lesen und schreiben.
  - EAGLE `.brd/.sch/.lbr`: Die Dateien sind XML, also billig zu lesen, und das Zeitfenster nach der Abkündigung ist günstig. Altium `.SchDoc` wird zurückgestellt.
  - Jeder Import endet mit einem Bericht: übernommen, angenähert, fehlt.
  - Sperrdatei und atomares Schreiben der Projektdatei (temporäre Datei, dann umbenennen) – wie es die Sicherung schon tut.
- *Warum besser:* Eine verlorene oder falsch importierte Platine kostet mehr Vertrauen als zehn neue Funktionen. Der Rückweg nach KiCad nimmt die Angst vor dem Wechsel.
- *Aufwand:* groß, aber in kleinen, einzeln lieferbaren Schritten.

**H3 – Profi-Schaltplan und Bibliothek**
- *Problem:* `interface Schematic` hat keine Blattebene, keine Busse, keine Hierarchie und keine freien Texte. Die ERC prüft Pin-Arten schon (`schematic/erc.ts`), aber ohne einstellbare Matrix. Eigene Symbole und Footprints anzulegen ist kaum möglich.
- *Lösung:*
  - `sheets[]` mit Migration über `VERSION`. Zuerst flache Blätter als Karteireiter mit globalen Netznamen, dann Busse `D[0..7]`, später Hierarchie mit Netzpfaden.
  - ERC-Matrix zum Einstellen (Pin-Art gegen Pin-Art), aufbauend auf `erc.ts`.
  - Bibliothekseditor: Symbol, Footprint-Assistent nach IPC-7351 und Pin-Pad-Abgleich als Prüfung.
- *Warum besser:* Das ist Gleichstand, also Pflicht. Der Vorsprung entsteht durch Prüfungen beim Anlegen von Bauteilen und das Textformat für die KI.
- *Aufwand:* groß

**H4 – Layout-Kern: Fundament, Leistung, Handrouting**
- *Problem:*
  - `layoutView.tsx` hat 120 KB, `App.tsx` und `sketchMode.tsx` je rund 60 KB.
  - Rückgängig hält bis zu 200 ganze Board-Kopien.
  - DRC, `refillZones` und `routeAll` laufen im UI-Thread, gezeichnet wird mit Canvas 2D.
  - Interaktives Verlegen mit Push-and-Shove, Längenabgleich und Differenzialpaaren fehlt. Daran misst ein Profi ein Werkzeug in den ersten zehn Minuten.
- *Lösung:*
  - **Änderungsmodell:** Operationen bzw. Patches mit Herkunft (Nutzer oder Assistent). Darauf bauen Rückgängig-Liste, Prüfstand-Delta, inkrementelle DRC und der Rückweg Platine → Schaltplan auf.
  - **Zerlegen** in einen zentralen Store, eine Befehlsliste, Werkzeug-Module und einen Renderer.
  - **Worker-Pool** mit Fortschritt und Abbruch, nach dem Muster von `thermalWorker`/`stepWorker`. Die DRC läuft inkrementell über ein räumliches Raster.
  - **WebGL-Renderer** hinter der Renderer-Schnittstelle, sobald der Benchmark Canvas 2D als Engpass belegt.
  - **Interaktives Routing:** Walkaround, dann Push-and-Shove, Mäander für den Längenabgleich, Differenzialpaare. Alles mit 45°-Zwang als Standard.
  - **Autorouter:** Rip-up und Neuverlegung sowie Fanout auf dem vorhandenen A*. PathFinder kommt nur, wenn der Benchmark-Korpus ihn nötig macht.
  - **`auto_place`:** regelbasiert (Stecker an die Kante, Abblock-C an den Pin, Gruppen). Annealing kommt nur bei Bedarf.
- *Warum besser:* Profis verlegen kritische Netze von Hand. Gutes Handrouting hält sie, ein Autorouter allein überzeugt sie nicht.
- *Aufwand:* Fundament mittel, Handrouting groß, Autorouter-Ausbau mittel.

**H5 – Freigabepaket und Power-Board-Profil**
- *Problem:* Die Kette endet beim JLC-ZIP: ohne Revision, Hash, Protokoll, Pastenauslegung (Paste = Pad 1:1, auch bei Thermalpads), IPC-D-356, Montagezeichnung und neutrale BOM. Ein Lagenaufbau-Editor fehlt, Impedanz gibt es nur als `calc/impedance.ts`.
- *Lösung:*
  - „Zur Fertigung freigeben“ erzeugt Rev-Stempel, SHA-256-Liste, Prüfprotokoll mit akzeptierten Befunden samt Begründung, einen Preis-Snapshot und `board.releases[]` mit Diff.
  - Dazu Pastenregeln, IPC-D-356, `.gbrjob` und X2, Montagezeichnung und Schaltplan-PDF.
  - Lagenaufbau-Editor mit Impedanzprofilen je Fertiger, als Datentabelle mit Stand-Datum.
  - Power-Board-Profil: Kriech- und Luftstrecken nach IEC 60664-1 (Prüfung `mainsChecks` gibt es schon), dazu Stromdichte und Temperatur live beim Verlegen. Es baut auf den vorhandenen Strom- und Wärmelösern auf.
- *Warum besser:* Gerber-Gegenprüfung (`verify.ts`) und Bestellampel gibt es schon. Das sind die zwei Alleinstellungsmerkmale, die zur Zielgruppe passen.
- *Aufwand:* mittel

## 3. Roadmap

### Stufe 0 – Fundament (vor jeder neuen Funktion)

| Punkt | Aufwand | Dateien |
|---|---|---|
| README/KONZEPT zu H1 abgleichen, Werkzeugzahl automatisch erzeugen | klein | `README.md`, `docs/entwicklung/KONZEPT.md` |
| Änderungsmodell (Operationen mit Herkunft), Rückgängig darauf umstellen | mittel | `App.tsx` (Z. 96, 525–536, 605), neu `core/edit/ops.ts` |
| Zerlegen: Store, zentrale Befehlsliste, Werkzeug-Module | mittel | `layoutView.tsx`, `App.tsx`, `sketchMode.tsx`, neu `commands.ts` |
| Sperrdatei und atomares Speichern der Projektdatei (Sicherung gibt es schon) | klein | `project.ts`, `main/` |
| Benchmark-Korpus (große öffentliche Platinen) und Import-Korpus in `npm test` | mittel | Tests |
| Netzadressen für lokale KI nur nach Freigabe | klein | `src/assistant/local.ts` |

### Stufe 1 – sofort spürbar

| Punkt | Aufwand | Dateien |
|---|---|---|
| Bewertungssatz lokale KI, Werkzeugprofile, kompakte Ausgaben, Prüfstand-Delta | mittel | `src/mcp/tools.ts` (Z. 389–394), `live.ts`, `local.ts` |
| `run_checks`, `ask_user`, `snapshot` | mittel | `src/mcp/tools.ts`, Chat-UI |
| Autorouter, DRC und Füllen im Worker, inkrementelle DRC | mittel | `layoutView.tsx`, neu `routeWorker.ts`, `drc.ts` |
| WebGL-Renderer, falls der Benchmark Canvas 2D als Engpass zeigt | mittel–groß | neuer Renderer-Modul |
| Befehlspalette Strg+K, Kürzelprofile BoardLab/KiCad/Altium, Strg+C/V/D, Strg+F, Messwerkzeug, Statusleiste | mittel | `commands.ts`, beide Editoren |
| Befunde anklickbar, Infokarte am Marker, F8 | mittel | `panels.tsx` (Z. 438), `rulesPanel.tsx` |
| `.kicad_pcb` schreiben mit Rundlauf-Test | mittel | neu `src/core/kicad/export*.ts` |
| Pastenauslegung, IPC-D-356, `.gbrjob`, X2 | mittel | neu `export/paste.ts`, `gerber.ts` (Z. 127) |

### Stufe 2 – Wechselhürden abbauen

| Punkt | Aufwand | Dateien |
|---|---|---|
| Interaktives Routing: Walkaround, Push-and-Shove, Mäander, Differenzialpaare | groß | neu `core/edit/interactive/`, `layoutView`-Werkzeugmodul |
| Lagenaufbau-Editor mit Impedanzprofilen je Fertiger | mittel | `calc/impedance.ts`, `model.ts`, neu `export/fabs/*.ts` |
| Blätter und Busse, ERC-Matrix | groß | `schematic/schematic.ts`, `schematicView.tsx` |
| `.kicad_pro` und `.kicad_sch` lesen und schreiben, mit Import-Bericht | groß | `src/core/kicad/`, `importBoard.ts` (Z. 22) |
| EAGLE-Import und Hilfeseite „Von EAGLE zu BoardLab“ | mittel | neu `src/core/eagle/`, `topics.ts` |
| Freigabepaket: Revision, Hash, Protokoll, Snapshot, Diff, Montagezeichnung | mittel | `fabPanel.tsx`, `orderPanel.tsx`, neu `export/drawing.ts` |
| Bibliothekseditor, Footprint-Assistent IPC-7351, Pin-Pad-Abgleich | groß | neu `library/`, `parts/db.ts` |
| Neutrale BOM, Varianten, Regelmatrix Klasse gegen Klasse | mittel | `jlc.ts` (Z. 49), `rules.ts` |

### Stufe 3 – Alleinstellung

| Punkt | Aufwand | Dateien |
|---|---|---|
| Hierarchie mit Blattpins und Netzpfaden | groß | `schematic/` |
| Fanout und Rip-up auf A*, `auto_place` regelbasiert | groß | `pathfind.ts`, `routeAll.ts`, neu `place.ts` |
| Power-Board-Profil (IEC 60664-1, Stromdichte und Temperatur live) | mittel | `rules.ts`, Strom- und Wärmelöser |
| Layout-Prüfgruppe mit Ein-Klick-Fix (Abblock-C-Abstand, Signal über Schlitz, Grabstein) | mittel | `drc.ts`, `review.ts`, neu `dfa.ts` |
| Anforderungen als Datenobjekt, Phasenleiste | mittel–groß | `model.ts`, `tools.ts` |
| Bauteil aus Datenblatt (pdfjs + lokales Modell, Seitenbeleg, Nutzer bestätigt) | mittel–groß | `parts/`, `library/` |

**Ideenliste (nicht geplant):** PathFinder, Annealing, IPC-2581, Panel, Prüfadapter, Altium `.SchDoc`, Textformat für den Schaltplan, semantische Suche, Blind- und Buried-Vias, Bogenmodell.

### Stand Dezember 2026

Stufe 0 (Werkzeugzahl, atomares Speichern) und Stufe 1 (Bewertungssatz und Einlernen, `run_checks`/`ask_user`/`snapshot`, Strg+K, Befunde mit F8, `.kicad_pcb` schreiben, IPC-D-356/.gbrjob/X2/Pastenfenster) sind gebaut. Dazu vorgezogen: **Wissensbasis** mit Grundwissen-Paket (`wissen/*.md`, 24 Themen, 162 Prüffragen), eigenen Unterlagen, Korrekturen und Anlernen kurz/gründlich/Dauerlauf (`src/assistant/knowledge.ts`, `learn.ts`).

### Stufe 4 – Autonomer Entwurf von der Idee bis zur Bestellung

**Stand 2026-12-06: umgesetzt (0.5.0).** Ablauf `src/assistant/entwurf.ts`, Kern `src/core/design/`, Vertrag `docs/entwicklung/ENTWURF-SPEC.md`, Hilfethema „Neue Platine entwerfen“. Grenzen: nur Bausteine aus BoardLab (ESP32-S3, CAN, RS-485, Lastausgänge, DRV8833, Regler, Steckverbinder), keine Relais auf der Platine, keine Netzspannung; der Stichwort-Parser ist auf den Eval-Satz abgestimmt.

Ziel: Claude und lokale Modelle entwickeln eine Platine selbstständig vom Auftrag bis zu den Fertigungsdaten, fragen an Entscheidungspunkten nach und bewerten ihr Ergebnis selbst.

| Phase | Was der Assistent tut | Bausteine |
|---|---|---|
| Anforderungen | gezielt nachfragen (Spannungen, Ströme, Schnittstellen, Gehäuse, Stückzahl), als Datenobjekt ablegen | `ask_user`, neu `requirements` im Modell |
| Architektur und Bauteile | Blockschaltbild, Bauteile mit Verfügbarkeit (LCSC/DigiKey), Begründung im Entscheidungsformat | Wissensbasis, Bestellampel, neu `propose_parts` |
| Schaltplan | aus geprüften Teilschaltungen, Werte aus Datenblatt, ERC | `place_block`, `schematic_*`, ERC |
| Platzierung | Regeln aus dem Grundwissen: Steckverbinder an die Kante, Entkopplung an den Pin, heiße Schleifen klein | neu `auto_place` (Stufe 3) |
| Verlegen | Leistung zuerst, Differenzpaare, nur 0/45/90°, dann Autorouter | `add_track`, `route_all`, Stufe 2 Routing |
| Bewerten | DRC, Entwurfsprüfung, Thermik, EMV-Faustregeln, Kosten → Punktzahl; selbst verbessern in Runden | `run_checks`, neu `score_design` |
| Freigabe | Fertigungsdaten, Bestellampel, Bericht | Fertigungspaket |

Für lokale Modelle: Entwurfs-Aufgabensatz im Einlernen (Teilschaltung bauen, platzieren, bewerten), damit messbar wird, wie weit ein Modell autonom kommt. Kleine Modelle übernehmen Teilschritte, große den ganzen Ablauf.

## 4. Bewusst NICHT tun

- **Keine bezahlten API-Aufrufe und keine Cloud-KI.** Das ist eine feste Randbedingung des Projekts.
- **Das LLM legt weder Koordinaten noch Bahnen fest.** Das übernehmen `auto_place` und der Router.
- **Lokale Modelle stellen keine Befunde und nennen keine Grenzwerte aus dem Gedächtnis.** Das Modell erklärt und priorisiert nur.
- **Keine MCP-Werkzeuge, die beliebigen Code ausführen.** Keine Verbindung zu KI-Servern außerhalb von Loopback ohne ausdrückliche Freigabe.
- **Kein PathFinder und kein GPU-Router ohne Benchmark-Beleg.**
- **Claude Code mit Ollama-Backend nicht als Hauptweg.** Der Schutz gegen bezahlte Nutzung (`cleanEnv`, Abbruch bei `apiKeySource`) bleibt.
- **Keine Team- und Cloud-Funktionen**, kein HDI- oder DDR-Versprechen.
- **Kein Ausfüllen von Formularen bei Fertigern.**

## 5. Risiken

- **Umfang gegen eine Person:** 62.000 Zeilen. Gegenmittel: Stufe 0 vor allem anderen, die Ideenliste wird hart abgegrenzt.
- **Interaktives Routing ist der teuerste Punkt.** Gegenmittel: Walkaround zuerst liefern, Push-and-Shove danach.
- **Vertrauen durch Importe:** Gegenmittel sind Import-Korpus, Import-Bericht und Rundlauf-Tests.
- **Leistung ist nicht gemessen.** Belegt sind nur 40–180 ms auf Testplatinen. Electron auf dem Netzlaufwerk ist ein Zusatzrisiko, das Autosave und Sperrdatei abfedern.
- **Datenmodell-Migrationen** (Operationen, Blätter, Varianten, Releases) brauchen Versionen und Tests.
- **Grenzen kleiner Modelle:** Wir veröffentlichen ehrlich die Zahlen aus dem Bewertungssatz.
- **Gepflegte Tabellen** (Fertiger, Impedanz, Preise) veralten und brauchen ein Stand-Datum.
- **Wettbewerb:** KiCad 10 legt nach (Fix-Vorschläge, Design-Blocks, Varianten, Pin-Tausch). Das gehört in die H10-Tabelle.

## Bewusste Abweichungen von einem KI-Review des Konzepts

- **WebGL in Stufe 1 nur mit Beleg.** Erst der Benchmark aus Stufe 0. Liegt Canvas 2D mit Ebenen-Cache unter dem Ziel von 60 fps, wird gebaut. Die Renderer-Schnittstelle entsteht trotzdem schon beim Zerlegen.
- **Stufe 0 bleibt schlank.** Worker, Kürzel und klickbare Befunde bleiben in Stufe 1, weil sie schnell sichtbaren Nutzen bringen und auf dem zerlegten Code nur einmal angefasst werden müssen.
- **Handrouting wird kein sechster Hebel.** Es geht in H4 auf, weil es dieselben Grundlagen braucht (Operationen, räumliches Raster, Worker). Der Aufbau mit fünf Hebeln bleibt.
- **Geschäftsmodell und Lizenz:** Nicht Teil dieses technischen Konzepts. Stand 12/2026: Quellcode öffentlich einsehbar, alle Rechte vorbehalten (siehe LICENSE); mitgeliefert wird nur ein Auszug der KiCad-Bibliotheken unter deren Lizenz (CC-BY-SA 4.0 mit Ausnahme).

