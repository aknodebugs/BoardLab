# Stufe 4 – Autonomer Entwurf: Bauplan

> **Interne Planungsnotiz aus der Entwicklung (Dezember 2026), teils überholt.** Der aktuelle Stand steht in der [README](../../README.md#stand).

Ziel: Vom Satz „Was soll die Platine können?" bis zu den Fertigungsdaten. Der Assistent fragt an
Entscheidungspunkten nach, entscheidet sonst selbst und bewertet sich am Ende.
Grundsatz aus AUSBAUKONZEPT: **Das LLM legt keine Koordinaten und keine Bahnen fest.** Es versteht
den Auftrag, fragt nach, begründet und bewertet. Schaltung, Platzierung, Routing und Bewertung
sind deterministischer Code und damit prüfbar. So schaffen das auch kleine lokale Modelle.

## Phasen

| Phase | Wer | Ergebnis |
|---|---|---|
| 1 Anforderungen | LLM (strukturierte Ausgabe) + Stichwort-Parser als Rückfall; fehlende Pflichtangaben fragt der Ablauf beim Nutzer nach | `Requirements` |
| 1b Mitdenken | `suggest(req, text)`: Regeln je Thema, Kosten aus `planDesign` mit/ohne Ergänzung; LLM darf nur Einträge der Liste ankreuzen; Nutzer hakt an | `Requirements` mit `extras` und `todo` |
| 2 Architektur | `planDesign(req)`, Regeln | `DesignPlan` mit Blöcken, GPIO-Belegung, Entscheidungen im Entscheidungsformat |
| 3 Schaltplan | `buildFromPlan` = Blöcke einsetzen (insertBlock, selbstprüfend) + ERC | Schaltplan, Netzliste |
| 4 Platzierung | `syncToBoard` + `autoPlace` | Bauteile auf der Platine, Größe passend |
| 5 Verlegen | GND-Fläche unten (und oben) anlegen, `routeAll` | verlegte Platine |
| 6 Bewerten | `scoreDesign` | Punkte 0–100, harte Sperren, Hinweise |
| 7 Verbessern | Runden: größere Platine / andere Anordnung / 4 Lagen, bestes behalten | bester Stand |
| 8 Freigabe | `fabPackage` (Gerber, Bohr, IPC-356, gbrjob, BOM, CPL, ZIP), Bericht | Ordner mit Fertigungsdaten |

## Module (Dateien)

- `src/core/design/requirements.ts`
- `src/core/design/plan.ts`
- `src/core/design/suggest.ts`: Mitdenken – Themen, Kandidaten, Kosten (`costOf`), `applySuggestions`, Modell-Abgleich
- `src/core/design/revise.ts`: Nachträge nach dem Ende (`reviseRequirements`, `diffRequirements`, `looksLikeChange`)
- `src/core/design/extras.ts`: Bausteine der Ergänzungen (Eingangsschutz, Busschutz, Optokoppler-Eingänge, Spannungsmessung, Betriebs-LED, Taster, Schmitt-Trigger, Vorverstärker, SMA)
- `src/core/design/prices.gen.ts`: JLC-Preisstaffeln der verwendeten Teile (erzeugt von `tools/preise.ts`)
- `src/core/export/bomPrice.ts`: Stückliste mit Preisen (`priceBom`, `tierPrice`)
- `src/core/design/build.ts`
- `src/core/design/place.ts`
- `src/core/design/score.ts`
- `src/core/export/fabPackage.ts`
- `src/mcp/session.ts` / `src/mcp/tools.ts`: Werkzeuge `plan_design`, `suggest_design`, `build_design`, `auto_place`, `add_pour`, `score_design`, `export_fab`
- `src/assistant/entwurf.ts`: Ablaufsteuerung (Phasen, Fragen, Runden, Fortschritt)
- `src/main/assistant.ts` + Oberfläche `src/renderer/src/entwurfDialog.tsx`

## Verträge

```ts
// requirements.ts
export type PowerSource = 'usb' | 'dc' | 'battery'
export type Feature = 'wifi' | 'usb-serial' | 'can' | 'rs485' | 'i2c' | 'motor' | 'led' | 'load' | 'lipo' | 'crystal'
export interface Requirements {
  name: string                       // Projektname, kurz
  summary: string                    // Satz des Nutzers
  power: { source: PowerSource; vMin: number; vMax: number }   // Eingangsspannung
  rails: number[]                    // gewünschte Versorgungen, z. B. [3.3] oder [5, 3.3]
  mcu: 'esp32s3' | 'none'
  features: Feature[]
  counts: { led: number; load: number; motor: number }       // wie viele
  loadCurrent?: number               // A je Lastausgang
  motorVoltage?: number
  board: { w?: number; h?: number; layers?: 2 | 4 }
  qty: number                        // Stückzahl für Preis
}
export interface Question { field: string; question: string; options: string[] }
export function defaultRequirements(summary?: string): Requirements
export function parseRequirements(text: string): { req: Requirements; known: string[] }  // known = sicher erkannte Felder
export function openQuestions(req: Requirements, known: string[]): Question[]           // höchstens ~4, nur Pflichtentscheidungen
export function applyAnswer(req: Requirements, field: string, answer: string): Requirements
export function validateRequirements(req: Requirements): string[]                     // Widersprüche / unmögliche Werte
export const REQUIREMENTS_SCHEMA: object   // JSON-Schema für Ollama `format` / strukturierte Ausgabe
export function coerceRequirements(raw: unknown, fallback: Requirements): Requirements // LLM-JSON säubern

// plan.ts
export interface PlannedBlock { block: CircuitBlock; rename: Record<string, string>; why: string }
export interface Decision { topic: string; choice: string; why: string; alternatives: string[]; risks: string[] }
export interface DesignPlan {
  req: Requirements
  blocks: PlannedBlock[]
  gpio: { signal: string; pin: string; why: string }[]   // ESP32-Belegung
  decisions: Decision[]
  board: { w: number; h: number; layers: 2 | 4 }          // Startgröße (Schätzung aus Bauteilfläche)
  netCurrents: Record<string, number>                     // A je Netz (Versorgung, Lasten) → Leiterbahnbreite
  warnings: string[]
}
export function planDesign(req: Requirements): DesignPlan
export function decisionText(d: Decision): string          // Empfehlung/Warum/Alternativen/Risiken

// build.ts
export function buildFromPlan(s: Schematic, plan: DesignPlan, defs: Map<string, LibSymbol>): { sch: Schematic; refs: Record<string, Record<string, string>>; issues: SchIssue[] }

// place.ts
export interface PlaceOptions { gap?: number; margin?: number; fit?: boolean; aspect?: number; seed?: number }
export interface PlaceResult { board: Board; w: number; h: number; groups: { id: string; refs: string[]; x: number; y: number; edge?: string }[]; outside: string[] }
export function placeGroups(board: Board): Map<string, string[]>   // Gruppen aus board.schematic (place.group), Einzelteile einzeln
export function autoPlace(board: Board, o?: PlaceOptions): PlaceResult

// score.ts
export interface ScorePart { key: string; label: string; points: number; max: number; detail: string }
export interface DesignScore { score: number; grade: 'bestellfertig' | 'fast fertig' | 'nicht fertig'; gates: { ok: boolean; title: string; detail: string }[]; parts: ScorePart[]; hints: string[]; facts: Record<string, number> }
export function scoreDesign(board: Board, o?: { qty?: number }): DesignScore

// fabPackage.ts
export interface FabPackage { ok: boolean; blockers: string[]; checks: LayerCheck[]; files: string[]; zip: Uint8Array; order: OrderResult; price: PriceEstimate; board: Board }
export async function fabPackage(board: Board, o?: { qty?: number; dx?: number }): Promise<FabPackage>
```

## Regeln für die Architektur (plan.ts)

- **Versorgung:**
  - `usb` → `usbc` (VBUS 5 V).
  - `dc` → Schraubklemme (generierter Block `pwr_in`) + `revpol`.
  - `battery` → `lipo` und USB zum Laden.
- **3,3 V:**
  - Eingang ≤ 5,5 V: `ldo3v3` mit `+5V` → Eingangsnetz umbenannt.
  - Eingang darüber: `buck3v3` an VIN.
  - Wird 5 V verlangt und VIN > 5,5 V: `buck5v`, danach `ldo3v3` aus +5V – oder `buck3v3` direkt aus VIN; der Plan begründet die Wahl im Entscheidungsformat.
- **MCU:** `esp32s3` mit generierten Port-Netzen für die Signale.
  - GPIO-Belegung aus einer sicheren Liste: IO4–IO18, IO21, IO38–IO42, IO1, IO2. Keine Strapping-Pins (IO0/3/45/46) und nicht IO19/20 (USB).
  - Der Block wird dafür kopiert und um Netze `{ kind: 'port', pins: ['U.IO4'] }` erweitert.
- **Funktionen:**
  - `led` × n: Ports umbenannt `LED1`, `LED2` ….
  - `can` / `rs485` mit Klemme.
  - `i2c` mit 4-pol. Stiftleiste (`J_I2C`: 3V3, GND, SDA, SCL).
  - `usb-serial` → `usbuart` (nur, wenn USB-Eingang und MCU **nicht** direkt USB nutzt; beim ESP32-S3 standardmäßig nicht nötig – Entscheidung begründen).
  - `motor` → `motor` + 2 Klemmen.
  - `load` → `lowside` + Klemme.
  - `lipo` → `lipo` + 2-pol. Klemme für Zelle.
- **Steckverbinder** als generierte Blöcke (Klemme `Connector:Screw_Terminal_01x0N` mit `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-N-5.08_1x0N_P5.08mm_Horizontal`, Stiftleiste `Connector_Generic:Conn_01x0N` mit `Connector_PinHeader_2.54mm:PinHeader_1x0N_P2.54mm_Vertical`). Pins über Nummer.
- **Ströme:** VIN/VBUS = max(Laststrom, 0,5 A), Motorversorgung 1,5 A je Kanal, Last-Netz = loadCurrent → `netCurrents`.
- **Größe:** Summe der Footprint-Flächen × 2,5 (+ Rand), Seitenverhältnis ~1,4, auf 5 mm gerundet, min 30 × 25.
- **Lagen:** 2; 4, wenn > 60 Bauteile.

## Platzierung (place.ts)

1. Gruppen aus `board.schematic` (`place.group`), Einzelteile als eigene Gruppe.
2. Steckverbinder-Gruppen (Ref J…, Klemmen, USB) an die Kante, die Antenne des ESP32 an die Oberkante:
   - Der Block hat die Antenne bei y<0 des Moduls.
   - Das Modul kommt an die obere Kante, die Antenne ragt bis an die Kante.
3. Rest per Rechteckpacken, Reihenfolge nach Verbindungen zwischen Gruppen.
   - Stromkette links → rechts: Eingang, Schutz, Regler, MCU, Peripherie.
   - Danach Gruppen einzeln neu setzen und Paare tauschen, solange die Gesamtbewertung sinkt: Fläche (mit Zug zum
     Seitenverhältnis) + 8 × gewichtete Summe der Halbumfänge (HPWL, Flächennetze wie GND nur ¼) + Zug der Stromkette
     nach links; bei `fit: false` zusätzlich eine Strafe für jeden mm, um den der Platzbedarf samt Rand die Platine überschreitet.
   - Steckseite der Kantenteile aus einer Tabelle (Phoenix MKDS, USB-C-Buchsen, Hohlstecker-Buchsen, ESP32-Antenne),
     sonst aus dem Überstand des Fab-Körpers über die Pads.
4. Mit `fit` passt sich die Platinengröße an (Rand `margin`, Standard 3 mm); `setBoardRect`. Ohne `fit` bleibt die
   Kontur; `outside` prüft gegen die echte Kontur (Außenkontur und Ausschnitte).
5. Keine Überlappung von `footprintBox` + `gap` (Standard 1,5 mm; Kantenteile mit dem Platzbedarf bis zu ihrem Körper
   an der Steckseite). Alles innerhalb der Kontur abzüglich Rand.
6. Unter der Antenne des ESP32 (Fab-Feld bis zur Trennlinie) entsteht ein Sperrbereich auf allen Kupferlagen
   (`pourCutouts`, `layer: '*'`, `keepout: true`); ein erneutes `autoPlace` ersetzt ihn.
7. Passermarken und Prüfpunkte werden nicht mitgepackt: Sie behalten den Abstand zu ihrer nächsten Platinenecke und
   stehen in `outside`, wenn sie danach außerhalb liegen oder ein Bauteil berühren.

## Bewertung (score.ts)

- **Harte Sperren:**
  - offene Verbindungen;
  - Kurzschlüsse;
  - DRC-Fehler;
  - Pinbelegungsfehler aus der Entwurfsprüfung;
  - Netzlistenfehler;
  - `fabBlockers`.
- **Punkte (Summe 100):**
  - Vollständig verlegt: 30
  - DRC sauber: 20
  - Entwurfsprüfung: 15
  - Bestellampel und LCSC-Abdeckung: 10
  - EMV (Anteil Bahnen ohne Bezugsfläche, Schleifen): 10
  - Kompaktheit und Kosten (Fläche, Vias): 10
  - Strombelastbarkeit (`trackLoads` weak): 5
- **Ergebnis:**
  - `bestellfertig`: alle Sperren frei und mindestens 85 Punkte.
  - `fast fertig`: alle Sperren frei.
  - `nicht fertig`: sonst.

## Mitdenken (suggest.ts)

- **Themen** aus Auftrag und Anforderungen: Frequenz, schwache/HF-Signale, schnell (> 10 / > 20 MHz), Genauigkeit, Signalerzeugung, Messen, analog, Strom, Industrie (24 V, Hutschiene), Fahrzeug, Akku, Zeit, Bedienung, Sensoren, Eingänge, lange Kabel/Bus.
- **Kandidaten** je Thema: `extra` (fertiger Baustein in `extras.ts`), `feature` (vorhandene Funktion, z. B. Status-LED, I²C) oder `hint` (noch kein Baustein: landet in `req.todo` und im Bericht unter „Vorgemerkt“, mit Richtwert).
- **Kosten** = Unterschied zweier Pläne (`planDesign` mit und ohne Ergänzung): Bauteile mit Staffelpreis aus `prices.gen.ts` (sonst Richtwert, `estimated`), 3 $ Rüstgebühr je neuem Extended-/unbekanntem SMD-Teil, Lötstellen, Fläche aus den Footprints × 2,5. Ein Tausch kostet nur den Unterschied, Wegfall ist negativ.
- **Empfohlen** nach festen Regeln (z. B. Eingangsschutz bei über 14 V, Lasten, Motoren, Bus, Fahrzeug oder Industrie; Busschutz bei CAN/RS-485); was der Nutzer selbst genannt hat, ist `asked` und bleibt bei „Nur Gewünschtes“.
- **Sprachmodell:** bekommt die Liste (`suggestPrompt`, Schema `suggestSchema(ids)`), darf nur vorhandene Kennungen empfehlen und freie Ideen nennen; freie Ideen werden nicht gebaut (`mergeModel`).
- **Antwort** als JSON `{ pick, other }` oder Text („Empfohlene übernehmen“, „Ohne Ergänzungen“, „Abbrechen“); `other` läuft durch `reviseRequirements`.

## Nachträge nach dem Ende (revise.ts)

- `reviseRequirements(req, note)`: Sätze zerlegen; „ohne/kein/weg/brauch ich nicht“ entfernt, „noch/zusätzlich/dazu“ zählt hoch, „statt X lieber Y“ tauscht (auch die Versorgung). Ändert sich nichts, deutet das Sprachmodell den Nachtrag (`revisePrompt`) und der Nutzer bestätigt; sonst wird nachgefragt und der Entwurf bleibt.
- Der neue Lauf startet mit den geänderten Anforderungen (`resume: { last, note }`), überspringt die Plan-Freigabe, schreibt `diffRequirements` ins Protokoll und bietet nur Ergänzungen an, die vorher nicht angeboten waren.
- Im Chat erkennt `looksLikeChange` Änderungswünsche und bietet „In den Entwurf einarbeiten“ an.

