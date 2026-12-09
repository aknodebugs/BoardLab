// Die Werkzeuge des BoardLab-MCP-Servers. Zwei Arten, sie anzubieten:
//  – eigenständig über stdio (server.ts): arbeitet auf einer eigenen Kopie, gespeichert wird in eine Datei;
//  – in der laufenden App (main/assistant.ts, „live"): vor jedem Aufruf wird das offene Projekt geholt,
//    nach jeder Änderung zurückgegeben – sie erscheint sofort und ist mit Strg+Z rückgängig.
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { Session } from './session'
import { registerCalcTools } from './calcTools'
import { MCU_IDS } from '../core/design/controllers'

export interface ToolHooks {
  /** läuft in der App: Speichern und Öffnen macht der Nutzer dort */
  live?: boolean
  /** umschließt jeden Aufruf (z. B. Projekt aus der App holen, danach zurückgeben); changes = das Werkzeug kann das Projekt ändern */
  around?: <T>(name: string, changes: boolean, run: () => T) => Promise<T>
  /** Rückfrage an den Nutzer (nur in der App): Frage und Antwortvorschläge, liefert seine Antwort */
  ask?: (question: string, options: string[]) => Promise<string>
  /** Wissensbasis der App (nur in der App) */
  knowledge?: (query: string) => Promise<{ title: string; source: string; text: string }[]>
}

export const INSTRUCTIONS = (live: boolean) => [
  live
    ? 'BoardLab: Du arbeitest direkt am Projekt, das der Nutzer gerade in BoardLab geöffnet hat. Jede Änderung erscheint sofort in der App und lässt sich dort mit Strg+Z zurücknehmen. Gespeichert wird in der App (Strg+S), nicht über ein Werkzeug.'
    : 'BoardLab: Leiterplatten-Projekte bearbeiten. Es ist immer genau ein Projekt im Speicher geöffnet (open_project oder new_project); Änderungen landen erst mit save_project in einer .boardlab-Datei, die der Nutzer in BoardLab öffnet.',
  'Ganze Platine aus einem Wunsch: plan_design (offene Fragen mit ask_user klären) → build_design → score_design → bei Bedarf auto_place mit mehr Abstand, set_layers, route_all → score_design → export_fab.',
  'Was der Baukasten kann (Controller, Bausteine, Grenzwerte, was nicht geht), steht in list_capabilities – nur das nennen und anbieten, nichts aus dem Gedächtnis. Meldet plan_design blocking oder open_questions: jede Frage dem Nutzer mit ask_user stellen (field mitgeben) und plan_design erneut aufrufen; seine Antwort gilt, auch eine eigene. build_design nie wiederholen, solange blocking nicht leer ist. Lässt sich ein Wunsch nicht bauen, das ehrlich sagen, statt etwas anderes zu bauen.',
  'Üblicher Ablauf für einen neuen Entwurf von Hand: new_project → list_blocks/place_block für fertige Teilschaltungen oder search_library/get_symbol → schematic_add_part je Bauteil → schematic_connect je Netz (Pins als "R1.2") → schematic_netlist prüfen → sync_to_board → move_component → route_all → check_layout → run_drc' + (live ? '.' : ' → save_project.'),
  'Stückliste: parts_table zeigt alle Bauteile mit Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer und „nicht bestücken" (dnp); set_part_fields setzt diese Felder für viele Bauteile auf einmal, in Schaltplan und Platine zugleich.',
  'Einheiten: Millimeter und Grad, y zeigt auf der Platine nach unten. Kennungen der Bibliothek haben die Form "Bibliothek:Name" (z. B. "Device:R", "Resistor_SMD:R_0603_1608Metric").',
  'Pin- und Pad-Nummern stammen aus der KiCad-Bibliothek; vor der Fertigung gehören Pinbelegung und Footprint mit dem Datenblatt abgeglichen.'
].join('\n')

/** Farbe '#rrggbb'; "" entfernt sie */
const color = z.union([z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Farbe als "#rrggbb", z. B. "#ff8800"'), z.literal('')])
const pinList = z.array(z.string()).describe('Pins in der Form "Bezeichner.Pinnummer", z. B. ["R1.2", "U1.3"]')
type Shape = Record<string, z.ZodTypeAny>

export function registerTools(server: McpServer, s: Session, hooks: ToolHooks = {}): string[] {
  const names: string[] = []
  function tool<T extends Shape>(name: string, description: string, shape: T, run: (a: z.infer<z.ZodObject<T>>) => unknown, readOnly = false) {
    names.push(name)
    server.registerTool(name, { description, inputSchema: shape, annotations: { readOnlyHint: readOnly } }, (async (a: unknown) => {
      try {
        const call = () => run(a as z.infer<z.ZodObject<T>>) ?? {}
        const out = await (hooks.around ? hooks.around(name, !readOnly, call) : call())
        return { content: [{ type: 'text' as const, text: JSON.stringify(out, null, 1) }] }
      } catch (e) { return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] } }
    }) as never)
  }

  // Rückfrage – ohne „around", damit andere Aufrufe nicht auf die Antwort des Nutzers warten
  if (hooks.ask) {
    const ask = hooks.ask
    names.push('ask_user')
    server.registerTool('ask_user', { description: 'Den Nutzer etwas fragen und auf seine Antwort warten – nur, wenn eine Entscheidung wirklich bei ihm liegt (z. B. welche Variante, welcher Strom, ob etwas gelöscht werden darf). Kurze Frage und knappe Antwortvorschläge; er kann auch frei antworten. Für eine Frage aus open_questions von plan_design: field mitgeben – BoardLab stellt dann genau diese Frage mit allen ihren Antwortvorschlägen (question und options von dort übernehmen oder weglassen) und übernimmt die Antwort selbst in den Plan. Die Antwort des Nutzers gilt immer; nicht dieselbe Frage noch einmal stellen.', inputSchema: { question: z.string().optional().describe('die Frage, ein Satz (entfällt, wenn field eine Frage aus open_questions nennt)'), options: z.array(z.string()).optional().describe('Antwortvorschläge zum Anklicken – bei einer Frage aus open_questions alle, nichts weglassen'), field: z.string().optional().describe('Feld der Frage aus open_questions von plan_design (z. B. "mcu", "mcuAlt", "loadCurrent")') }, annotations: { readOnlyHint: true } },
      (async (a: { question?: string; options?: string[]; field?: string }) => {
        // Frage aus open_questions: Wortlaut und Vorschläge kommen von BoardLab – ein Modell kann sie nicht kürzen oder umformulieren
        const own = s.questionFor(a.field)
        const question = own?.question ?? String(a.question ?? '').trim()
        if (!question) return { isError: true, content: [{ type: 'text' as const, text: 'ask_user braucht eine Frage (question) oder das field einer Frage aus open_questions von plan_design.' }] }
        const answer = await ask(question, own?.options ?? a.options ?? [])
        // Antwort festhalten: Sie gilt beim nächsten plan_design/build_design, auch wenn das Modell sie nicht weiterreicht
        let note = ''
        try { note = s.recordAnswer({ field: a.field, question, answer }) } catch { /* ohne Plan nichts zuzuordnen */ }
        return { content: [{ type: 'text' as const, text: 'Antwort des Nutzers: ' + answer + (note ? '\n' + note : '') }] }
      }) as never)
  }

  if (hooks.knowledge) {
    const kn = hooks.knowledge
    names.push('search_knowledge')
    server.registerTool('search_knowledge', { description: 'In der BoardLab-Wissensbasis nachschlagen: geprüftes Fachwissen zu Bauteilen, Schaltungen, Leiterplatten-Layout, EMV, Thermik und Fertigung, die BoardLab-Hilfe, eigene Unterlagen und Korrekturen des Nutzers. Für Fachfragen und Entscheidungen zuerst hier suchen. Frage in eigenen Worten, z. B. "Entkopplung Mikrocontroller" oder "LDO oder Schaltregler".', inputSchema: { query: z.string().describe('Suchfrage') }, annotations: { readOnlyHint: true } },
      (async (a: { query: string }) => {
        const hits = await kn(String(a.query))
        return { content: [{ type: 'text' as const, text: hits.length ? hits.map((h, i) => `[${i + 1}] ${h.title}${h.source === 'korrektur' ? ' (Korrektur des Nutzers – hat Vorrang)' : h.source === 'eigen' ? ' (eigene Unterlage)' : ''}\n${h.text}`).join('\n\n') : 'Nichts Passendes in der Wissensbasis.' }] }
      }) as never)
  }

  // Projekt
  tool('new_project', 'Neuen Entwurf beginnen: leere, rechteckige Platine und leerer Schaltplan, standardmäßig zwei Kupferlagen.' + (hooks.live ? ' Ersetzt das in der App geöffnete Projekt (dort mit Strg+Z zurückholbar) – nur aufrufen, wenn der Nutzer etwas Neues bauen will.' : ' Verwirft das zuvor geöffnete Projekt, falls es nicht gespeichert wurde.'),
    { name: z.string().describe('Projektname'), width: z.number().positive().optional().describe('Breite in mm (Standard 80)'), height: z.number().positive().optional().describe('Höhe in mm (Standard 60)'), layers: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6)]).optional().describe('Kupferlagen: 1, 2 (Standard), 4 oder 6') }, a => s.newProject(a))
  tool('set_layers', 'Kupferlagen im laufenden Projekt ändern (1, 2, 4 oder 6). Mit preview: true nur ansehen, was passiert (neue/wegfallende Lagen, was dort liegt, Flächenvorschlag, Preis, Empfehlung). Neue Innenlagen bekommen standardmäßig Flächen (oben GND, darunter die Versorgung). Bahnen wegfallender Lagen: "move" verschiebt sie, wo Platz ist, und verlegt den Rest neu; "reroute" löscht und verlegt neu; "delete" löscht nur.',
    { count: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(6)]), remove: z.array(z.string()).optional().describe('Welche Innenlagen wegfallen, z. B. ["In2.Cu","In3.Cu"]; Standard: die leersten'), content: z.enum(['move', 'reroute', 'delete']).optional(), planes: z.array(z.string()).optional().describe('Netz je neuer Innenlage von oben nach unten, "" = keine Fläche'), preview: z.boolean().optional() }, a => s.setLayers(a))
  tool('add_inner_planes', 'Flächen über die ganze Platine auf Innenlagen ohne Fläche anlegen. Ohne Angabe: oberste Innenlage GND, unterste die Hauptversorgung. Sinnvoll nach sync_to_board bei 4/6 Lagen.',
    { planes: z.array(z.object({ layer: z.string(), net: z.string() })).optional() }, a => s.addInnerPlanes(a))
  if (!hooks.live) {
    tool('open_project', 'Projekt oder Platine öffnen: .boardlab, KiCad .kicad_pcb oder Altium .PcbDoc. Liefert eine Übersicht.',
      { path: z.string().describe('Absoluter Dateipfad') }, a => s.openProject(a))
    tool('save_project', 'Das geöffnete Projekt als .boardlab speichern. KiCad-/Altium-Dateien werden nie überschrieben – dort entsteht eine .boardlab-Datei daneben.',
      { path: z.string().optional().describe('Zielpfad; ohne Angabe die zuletzt geöffnete oder gespeicherte Datei') }, a => s.saveProject(a))
  }
  tool('project_summary', 'Übersicht des geöffneten Projekts: Platinengröße, Lagen, Anzahl Bauteile/Netze, Stand der Layout-Prüfung und des Schaltplans.', {}, () => s.summary(), true)

  // Bibliothek
  tool('search_library', 'Bauteilbibliothek (KiCad) durchsuchen. kind "symbol" für Schaltplan-Bauteile (z. B. "ldo 3.3v sot-223", "NE555"), "footprint" für Bauformen (z. B. "0603", "SOIC-8").',
    { query: z.string(), kind: z.enum(['symbol', 'footprint']), limit: z.number().int().min(1).max(50).optional() }, a => s.searchLibrary(a), true)
  tool('get_symbol', 'Pinbelegung, vorgesehener Footprint und Datenblatt-Link eines Bibliotheks-Bauteils.', { id: z.string().describe('z. B. "Timer:NE555D"') }, a => s.getSymbol(a), true)
  tool('get_footprint', 'Pads eines Bibliotheks-Footprints mit Lage und Größe (relativ zum Bauteilursprung).', { id: z.string().describe('z. B. "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm"') }, a => s.getFootprint(a), true)

  // Schaltplan
  tool('list_capabilities', 'Was der Baukasten wirklich kann, kurz: verfügbare Mikrocontroller (und welche es noch nicht gibt), Versorgungen, Lastausgänge mit Grenzwerten (Strom, Schaltseite, PWM), Funktionen, Ergänzungen, Bausteine und was nicht baubar ist. Mit controller (Kennung aus controllers_available) stattdessen die Pinbelegung dieses Controllers: freie Pins mit Fähigkeiten (PWM, ADC, nur Eingang), fest belegte Pins mit Grund, Programmierweg. Vor Aussagen darüber, was BoardLab bauen kann, und vor Rückfragen zu Varianten aufrufen – nichts anbieten, was hier nicht steht.', { controller: z.string().optional().describe('Kennung eines verfügbaren Controllers, z. B. esp8266 – liefert dessen Pinbelegung statt der Übersicht') }, a => s.listCapabilities(a), true)
  tool('list_blocks', 'Fertige Teilschaltungen (Bausteine) auflisten: z. B. LDO 3,3 V, USB-C-Buchse, Mikrocontroller, LED mit Vorwiderstand – kurz mit Kennung, Titel und Anschlussnetzen. Mit id einen Baustein ausführlich (Zweck je Anschluss, Hinweise), mit detail: true alle ausführlich (lang). Bausteine sind geprüft und sparen viele Einzelschritte.',
    { id: z.string().optional().describe('nur dieser Baustein, ausführlich'), detail: z.boolean().optional().describe('true = alle ausführlich') }, a => s.listBlocks(a), true)
  tool('place_block', 'Einen Baustein in den Schaltplan setzen: alle Bauteile mit Wert und Footprint, intern fertig verdrahtet. Über rename lassen sich die Anschlussnetze umbenennen (z. B. {"VIN": "+12V"}); gleiche Netznamen sind mit dem Rest der Schaltung verbunden.',
    { id: z.string().describe('Kennung aus list_blocks'), rename: z.record(z.string(), z.string()).optional().describe('Netzname im Baustein → gewünschter Netzname') }, a => s.placeBlock(a))
  tool('schematic_add_part', 'Bauteil in den Schaltplan setzen. Der Platz auf dem Blatt wird automatisch gewählt, der Bezeichner hochgezählt. Ohne footprint gilt der aus der Bibliothek, falls das Bauteil einen festen hat (Widerstände, Kondensatoren usw. haben keinen).',
    { symbol: z.string().describe('Bibliotheks-Kennung, z. B. "Device:R"'), value: z.string().optional().describe('Wert, z. B. "10k"'), footprint: z.string().optional().describe('z. B. "Resistor_SMD:R_0603_1608Metric"'), ref: z.string().optional().describe('Bezeichner, sonst automatisch') }, a => s.schematicAddPart(a))
  tool('schematic_connect', 'Pins zu einem Netz verbinden. Jeder Pin bekommt eine kurze Stichleitung mit dem Netznamen (bei GND, +5V, +3V3, VCC … ein Versorgungssymbol); gleiche Namen sind verbunden. Kann mehrfach für dasselbe Netz aufgerufen werden.',
    { net: z.string().optional().describe('Netzname; ohne Angabe wird ein vorhandener Name der Pins übernommen oder einer vergeben'), pins: pinList }, a => s.schematicConnect(a))
  tool('schematic_disconnect', 'Die Anschlüsse dieser Pins wieder lösen (Stichleitung, Netzname bzw. Versorgungssymbol am Pin entfernen).', { pins: pinList }, a => s.schematicDisconnect(a))
  tool('schematic_mark_unconnected', 'Pins als bewusst nicht angeschlossen markieren, damit die Prüfung sie nicht meldet.', { pins: pinList }, a => s.schematicMarkUnconnected(a))
  tool('schematic_set_part', 'Wert, Footprint oder Bezeichner eines Bauteils ändern (im Schaltplan und auf der Platine; Bauteile nur auf der Platine werden dort geändert). Für viele Bauteile oder LCSC/Hersteller/nicht bestücken: set_part_fields.',
    { ref: z.string(), value: z.string().optional(), footprint: z.string().optional(), new_ref: z.string().optional() }, a => s.schematicSetPart(a))
  tool('parts_table', 'Alle Bauteile als Tabelle aus Schaltplan und Platine: Bezeichner, Wert, Footprint, LCSC-Nummer, Hersteller-Teilenummer (mpn), Hersteller, nicht bestücken (dnp), eigene Felder und Abweichungen zwischen Schaltplan und Platine (one_sided: Angabe steht nur auf einer Seite). positions zählt wie die Stückliste (bestückte Bauteile mit gleichem Wert, Footprint und LCSC-Nummer), smd_without_lcsc wie die Bestellampel (Nummer am Footprint fehlt). group: true fasst gleiche Bauteile (Wert + Footprint) zu Gruppen zusammen.',
    { group: z.boolean().optional() }, a => s.partsTable(a), true)
  tool('set_part_fields', 'Felder für ein oder mehrere Bauteile auf einmal setzen – Schaltplan und Platine zugleich, ein Rückgängig-Schritt. Ein anderer Footprint (nur KiCad-Bibliothek) wird auf der Platine an derselben Stelle getauscht, die Pads behalten ihre Netze. dnp: true = nicht bestücken (fehlt in BOM und Bestückungsliste). Leerer Text löscht ein Feld. preview: true zeigt nur die Änderungsliste.',
    { refs: z.array(z.string()).min(1).describe('Bezeichner, z. B. ["R1", "R2"]'), value: z.string().optional(), footprint: z.string().optional().describe('"Bibliothek:Name"'), lcsc: z.string().optional().describe('z. B. "C25804", "" löscht'), mpn: z.string().optional().describe('Hersteller-Teilenummer'), manufacturer: z.string().optional().describe('Hersteller'), dnp: z.boolean().optional().describe('true = nicht bestücken'), fields: z.record(z.string(), z.string()).optional().describe('eigene Felder, z. B. {"Bemerkung": "von Hand"}'), preview: z.boolean().optional() }, a => s.setPartFields(a))
  tool('schematic_remove_part', 'Bauteil samt seinen Anschlüssen aus dem Schaltplan entfernen.', { ref: z.string() }, a => s.schematicRemovePart(a))
  tool('schematic_netlist', 'Netzliste und Prüfung des Schaltplans: Bauteile, Netze mit ihren Pins, Fehler und Hinweise (offene Pins, fehlende Footprints, doppelte Bezeichner, unverträgliche Pin-Arten, Versorgung ohne Quelle …).', {}, () => s.schematicNetlist(), true)
  tool('renumber_refs', 'Bezeichner neu durchnummerieren: je Buchstabe von 1 an, in Leserichtung über das Blatt (order "rows" = zeilenweise, "columns" = spaltenweise). Die Platine zieht mit, Lage und Kupfer bleiben. Mit preview: true nur die Liste der Änderungen.', { order: z.enum(['rows', 'columns']).optional(), preview: z.boolean().optional() }, a => s.renumberRefs(a))
  tool('sync_to_board', 'Schaltplan auf die Platine übernehmen: fehlende Bauteile mit ihrem Footprint neben die Platine legen und die Netze aller Pads setzen. Vorhandene Bauteile bleiben an ihrem Platz.', {}, () => s.syncToBoard())

  // Platine
  tool('list_components', 'Bauteile auf der Platine mit Lage, Drehung, Seite und (bei bis zu 40 Bauteilen oder mit ref) den Pads samt Netz.', { ref: z.string().optional().describe('nur dieses Bauteil') }, a => s.listComponents(a), true)
  tool('list_nets', 'Netze der Platine mit den angeschlossenen Pads.', { name: z.string().optional() }, a => s.listNets(a), true)
  tool('net_overview', 'Netzübersicht wie in der App: je Netz Klasse, Farbe, Pads, Leiterbahnlänge gesamt und je Lage, Vias, offene Verbindungen und Stand (routed/open/single/empty; intentional=true bei KiCad-Netzen unconnected-… freier Pins). Filter über Namen (genau oder Muster mit *), Klasse oder Stand.',
    { name: z.string().optional().describe('Netzname oder Muster mit *, z. B. "D*"'), net_class: z.string().optional().describe('Klassenname, "" = ohne Klasse'), status: z.enum(['routed', 'open', 'single', 'empty']).optional(), sort: z.enum(['name', 'length', 'vias', 'pads', 'open']).optional().describe('Zahlen absteigend, Namen aufsteigend; Standard name'), limit: z.number().int().positive().optional().describe('Standard 100') },
    a => s.netOverview(a), true)
  tool('move_component', 'Bauteil auf der Platine verschieben und/oder drehen. Absolut mit x/y (Bauteilursprung in mm), relativ mit dx/dy (z. B. dx: 2 = 2 mm nach rechts, dy: -1 = 1 mm nach oben), nur drehen mit rotation allein. Fehlende Angaben behalten die bisherige Lage. Verlegte Leiterbahnen wandern nicht mit.',
    { ref: z.string(), x: z.number().optional().describe('neue Position x in mm (absolut)'), y: z.number().optional().describe('neue Position y in mm (absolut, nach unten)'), dx: z.number().optional().describe('um so viele mm nach rechts (negativ: links)'), dy: z.number().optional().describe('um so viele mm nach unten (negativ: oben)'), rotation: z.number().optional().describe('absolute Drehung in Grad') }, a => s.moveComponent(a))
  tool('set_board_size', 'Größe einer rechteckigen Platine ändern; die linke obere Ecke bleibt.', { width: z.number().positive(), height: z.number().positive() }, a => s.setBoardSize(a))
  tool('route_all', 'Alle offenen Verbindungen automatisch verlegen (wie „Alle verlegen" in der App): breite Netze zuerst, Masse-Pads an die Fläche anbinden, dann die Signale; hält den Regelabstand, nur 0°/45°/90°, setzt Vias selbst. Bleibt etwas offen, Bauteile umstellen oder die Netze einzeln nennen. Vorher alle Bauteile mit move_component auf die Platine setzen.',
    { nets: z.array(z.string()).optional().describe('nur diese Netze (Standard: alle mit offenen Verbindungen)'), passes: z.number().int().min(1).max(5).optional().describe('höchstens so viele Durchgänge, Standard 3') }, a => s.routeAll(a))
  tool('add_track', 'Leiterbahn als Linienzug auf einer Kupferlage verlegen. Es wird nicht automatisch geroutet und nichts ausgewichen – danach check_layout aufrufen. Nur waagerecht, senkrecht oder im 45°-Winkel verlegen.',
    { net: z.string(), layer: z.string().describe('"top", "bottom" oder Lagenname wie "F.Cu"'), points: z.array(z.object({ x: z.number(), y: z.number() })).min(2), width: z.number().positive().optional().describe('mm, Standard 0,25') }, a => s.addTrack(a))
  tool('add_via', 'Durchkontaktierung setzen.', { net: z.string(), x: z.number(), y: z.number(), diameter: z.number().positive().optional(), drill: z.number().positive().optional() }, a => s.addVia(a))
  tool('add_test_point', 'Prüfpunkt (rundes Pad für Messspitze oder Prüfadapter) an ein Netz setzen. Sucht freie Plätze auf der Messseite: auf einer Leiterbahn des Netzes, in seiner Kupferfläche oder am Ende einer kurzen Stichleitung (nur 0°/45°/90°). Mit preview nur die Vorschläge zeigen; choice wählt einen davon. Prüfpunkte stehen nicht in Stückliste und Bestückungsliste.',
    { net: z.string(), side: z.enum(['auto', 'top', 'bottom']).optional().describe('Messseite, Standard auto (Seite ohne Bauteile, meist unten)'), size: z.number().positive().optional().describe('Pad-Durchmesser in mm: 1 (Messspitze, Standard), 1.5 oder 2 (Prüfadapter)'), near: z.object({ x: z.number(), y: z.number() }).optional().describe('Wunschort, Vorschläge in der Nähe zuerst'), choice: z.number().int().min(0).optional().describe('Index aus der Vorschau, Standard der beste'), preview: z.boolean().optional().describe('true = nur Vorschläge, nichts ändern') }, a => s.addTestPoint(a))
  tool('add_fiducials', 'Passermarken für die Bestückung setzen: je bestückter Seite bis zu drei Stück als unsymmetrisches L nah an den Ecken, mit freiem Hof ohne Kupfer und Druck. Vorhandene zählen mit. Mit preview nur zeigen.',
    { count: z.number().int().min(1).max(4).optional().describe('Marken je Seite, Standard 3'), preview: z.boolean().optional().describe('true = nur Vorschlag, nichts ändern') }, a => s.addFiducials(a))
  tool('run_checks', 'Alle Prüfungen auf einen Blick, knapp: offene Verbindungen, Kurzschlüsse, Regelprüfung, Schaltplan, Entwurfsprüfung und ein Urteil („bestellfertig" oder nicht). Nach jeder größeren Änderung aufrufen; für Einzelheiten danach run_drc, check_layout, schematic_netlist oder design_review.', { limit: z.number().int().positive().optional().describe('höchstens so viele Einzelstellen je Bereich, Standard 5') }, a => s.runChecks(a), true)
  tool('snapshot', 'Zwischenstand des Projekts merken (save), zurückholen (restore), auflisten (list) oder löschen (delete). Vor einem Versuch mit unsicherem Ausgang speichern; geht er schief, mit restore zurück.' + (hooks.live ? ' Zurückholen ist in der App ein Rückgängig-Schritt.' : ''), { action: z.enum(['save', 'restore', 'list', 'delete']), name: z.string().optional().describe('Name des Zwischenstands, Standard "vorher"') }, a => s.snapshot(a))
  tool('check_layout', 'Layout prüfen: offene Verbindungen (Luftlinien), Kurzschlüsse und Abstandsverletzungen zwischen Kupfer verschiedener Netze.', { clearance: z.number().positive().optional().describe('Mindestabstand in mm; ohne Angabe gilt der Abstand aus den Projektregeln (wie bei run_drc)') }, a => s.checkLayout(a), true)
  tool('design_review', 'Entwurfsprüfung auf Schaltungsebene: Befunde der eingebauten Regeln (USB-C-Abschluss, I²C-Pull-ups, LED-Vorwiderstände, adressierbare LEDs, Quarze, Regler, Gates, Reset, lose Netze) jeweils mit Quelle, dazu die ganze Schaltung als Text und der Prüfauftrag für eine eigene Durchsicht gegen die Datenblätter.', { brief: z.boolean().optional().describe('false = nur die Regelbefunde, ohne Schaltungstext') }, a => s.designReview(a), true)
  tool('bringup_checklist', 'Inbetriebnahme-Checkliste der bestückten Platine: Sichtprüfung (Polung, Pin 1, Lötbrücken, nicht bestückte Teile), Widerstand der Versorgungsnetze gegen GND, Labornetzteil mit Spannung und Strombegrenzung samt Herleitung, Sollspannungen je Regler in Versorgungsreihenfolge mit Messort und Toleranz, Wärmeprüfung und Funktionsschritte je Schnittstelle. Jeder Sollwert nennt seine Herkunft; estimated=true heißt geschätzt bzw. Richtwert.',
    { format: z.enum(['json', 'markdown']).optional().describe('json (Standard) oder markdown zum Weitergeben') }, a => s.bringupChecklist(a), true)
  tool('run_drc', 'Volle Regelprüfung gegen Entwurfsregeln, Netzklassen und Fertigungsprofil (JLCPCB): Kurzschlüsse, offene Verbindungen, Abstände, Bahnbreiten, Vias, Restringe, Bohrabstände, Kantenabstand, Bauteilkollisionen, Lötstoppstege, Bestückungsdruck. Vor dem Export aufrufen.', { kind: z.string().optional().describe('nur eine Art zeigen, z. B. clearance, short, open, width, ring, edge, silk'), limit: z.number().int().positive().optional().describe('höchstens so viele Einzelstellen, Standard 60') }, a => s.runDrc(a), true)
  tool('get_rules', 'Entwurfsregeln, Netzklassen und die Grenzwerte des gewählten Fertigungsprofils lesen.', {}, () => s.getRules(), true)
  tool('set_rules', 'Grundregeln ändern (mm). Nicht genannte Werte bleiben.', { fab: z.string().optional().describe('Fertigungsprofil, z. B. jlc-2l-1oz, jlc-ml-1oz'), clearance: z.number().positive().optional(), track_width: z.number().positive().optional(), via_drill: z.number().positive().optional(), via_diameter: z.number().positive().optional(), edge: z.number().positive().optional() }, a => s.setRules(a))
  tool('set_net_class', 'Netzklasse anlegen, ändern oder löschen: Netze mit eigenem Abstand und eigener Mindestbreite (z. B. Versorgung, Netzspannung), optional mit Dauerstrom, Via-Größe und einer Farbe im Layout.', { name: z.string(), nets: z.array(z.string()).optional().describe('Netznamen oder Muster mit *, z. B. ["+5V", "V*"]'), clearance: z.number().positive().optional().describe('Abstand zu anderen Netzen'), inner_clearance: z.number().positive().optional().describe('Abstand zwischen Netzen der Klasse'), track_width: z.number().positive().optional().describe('schmalste erlaubte Leiterbahn'), current: z.number().positive().optional().describe('Dauerstrom der Netze in A (für „Strom je Leiterbahn")'), via_drill: z.number().positive().optional(), via_diameter: z.number().positive().optional(), color: color.optional().describe('Farbe der Klasse im Layout, "" entfernt sie'), remove: z.boolean().optional() }, a => s.setNetClass(a))
  tool('set_net_color', 'Farbe eines Netzes im Layout setzen oder mit "" entfernen (z. B. "#ff8800"); geht der Klassenfarbe vor. Reine Anzeige, ändert keine Fertigungsdaten.',
    { net: z.string(), color }, a => s.setNetColor(a))
  // Autonomer Entwurf: vom Wunsch bis zu den Fertigungsdaten
  const reqShape = z.record(z.string(), z.unknown()).optional().describe('Anforderungen als Objekt: name, summary, power {source usb|dc|battery, vMin, vMax}, rails [V], mcu (' + MCU_IDS.join('|') + ' – baubar nur, was list_capabilities unter controllers_available nennt), features [wifi, usb-serial, can, rs485, i2c, motor, led, load, lipo, crystal], counts {led, load, motor, input, button}, extras [protect, vsense, pwrled, button, signal, preamp, sma, inputs, busprotect], loadCurrent (A je Lastausgang), switchSide low|high (low = Minus schalten, high = Plus schalten), pwm true|false, motorVoltage (V), board {w, h, layers}, qty')
  const answersShape = z.record(z.string(), z.string()).optional().describe('Antworten des Nutzers auf Rückfragen: Feld aus open_questions → seine Antwort im Wortlaut, z. B. {"mcuAlt": "ESP32-S3 stattdessen", "loadCurrent": "bis 3 A"}. Bleiben für diesen Wunsch gemerkt.')
  const dropShape = z.array(z.string()).optional().describe('„Fehlt im Baukasten"-Punkte aus blocking, ohne die der Nutzer ausdrücklich bauen will (Stichwort vor dem Doppelpunkt, z. B. ["Display"]); sie bleiben in coverage als nicht umgesetzt stehen.')
  tool('plan_design', 'Neuen Entwurf planen: aus dem Wunsch des Nutzers (text) und/oder Anforderungen (requirements) die Architektur bestimmen – geprüfte Bausteine, GPIO-Belegung, Ströme, Startgröße und Entscheidungen mit Begründung (Empfehlung/Warum/Alternativen/Risiken). Liefert zuerst buildable, blocking (was den Bau verhindert) und open_questions (Rückfragen mit field, question, options – mit ask_user stellen, Antworten über answers zurückgeben); questioned_extras nennt Ergänzungen, die in den Anforderungen stehen, aber nicht zum Wunsch passen (vor build_design klären) – nur mit text; was der Nutzer in suggest_design gewählt hat, gilt als geklärt. supply erklärt, woher jede Spannung kommt (Quelle → Schutz → Regler → Schienen → Verbraucher) – dem Nutzer so wiedergeben, nichts dazuerfinden. Ändert nichts.',
    { text: z.string().optional().describe('Wunsch in Worten, z. B. "ESP32 mit CAN und 2 Relais, 24 V" – der Satz des Nutzers, unverändert'), requirements: reqShape, answers: answersShape, drop_missing: dropShape }, a => s.planDesign(a), true)
  tool('suggest_design', 'Mitdenken: passende Ergänzungen zum Wunsch vorschlagen – Eingangsschutz, Spannungsmessung, Betriebs-LED, Taster, Signaleingang mit Vorverstärker, SMA-Buchse, 24-V-Optokoppler-Eingänge, Busschutz und Hinweise ohne Baustein (TCXO, Vorteiler, LNA, 16-Bit-ADC, Strommessung, RTC …). Je Vorschlag: Warum für dieses Gerät, Mehrwert, wann weglassen und Mehrkosten je Platine aus den JLC-Preisen. Die Kosten der Vorschläge überschneiden sich nicht und lassen sich addieren; was ein Vorschlag braucht (requires, z. B. Vorverstärker → Signaleingang), kommt mit. Mit pick/drop wird die Auswahl übernommen und die ergänzten Anforderungen zurückgegeben – ausdrücklich Gewünschtes (asked) bleibt, außer es steht in drop. Ändert nichts am Projekt.',
    { text: z.string().optional(), requirements: reqShape, answers: answersShape, pick: z.array(z.string()).optional().describe('ids, die dazukommen sollen (asked muss nicht wiederholt werden; Voraussetzungen kommen mit)'), drop: z.array(z.string()).optional().describe('ids, die weg sollen – auch ausdrücklich gewünschte (asked); was davon abhängt, geht mit') }, a => s.suggestDesign(a), true)
  tool('build_design', 'Den geplanten Entwurf vollständig aufbauen: neues Projekt, Schaltplan aus geprüften Bausteinen, Platine, automatische Platzierung (Steckverbinder an die Kante, Antenne frei), Masseflächen, Netzklassen für die Ströme und Verlegen. Ersetzt das geöffnete Projekt. Ohne Angaben gilt der letzte plan_design (mit den seither gegebenen Antworten). Scheitert mit einer Erklärung, solange der Plan blocking-Punkte hat – dann den Nutzer entscheiden lassen, nicht wiederholen.',
    { text: z.string().optional(), requirements: reqShape, answers: answersShape, drop_missing: dropShape, route: z.boolean().optional().describe('false = nicht verlegen (Standard: verlegen)') }, a => s.buildDesign(a))
  tool('auto_place', 'Alle Bauteile automatisch neu platzieren: Bausteine bleiben als Gruppe zusammen, Steckverbinder an die Platinenkante, ESP32-Antenne an die Oberkante, kurze Verbindungen. Hohe Ströme (Netze mit Stromangabe, die als Leiterbahn über 3 mm breit würden): Einspeiseklemme, Schalter und Lastklemmen kommen als eigener Leistungsteil an eine Kante und bekommen Kupferflächen statt Leiterbahnen – das Ergebnis nennt unter power die Strompfade mit nötiger und vorhandener Breite. Entfernt vorhandene Leiterbahnen (danach route_all). fit passt die Platinengröße an.',
    { gap: z.number().positive().optional().describe('Abstand zwischen Gruppen in mm, Standard 1,5 – größer gibt mehr Platz zum Verlegen'), margin: z.number().positive().optional().describe('Rand in mm, Standard 3'), fit: z.boolean().optional().describe('Platinengröße anpassen (Standard true)'), seed: z.number().int().optional().describe('andere Startreihenfolge für eine Variante'), aspect: z.number().positive().optional().describe('Seitenverhältnis Breite/Höhe, Standard 1,4'), power_edge: z.enum(['left', 'right', 'bottom', 'top']).optional().describe('Kante für den Leistungsteil (Standard: die günstigste; oben nur ohne Funkantenne)'), power: z.boolean().optional().describe('false = keinen Leistungsteil bilden (Standard true)') }, a => s.autoPlace(a))
  tool('add_pour', 'Kupferfläche eines Netzes über die ganze Platine auf einer Lage anlegen (z. B. GND auf "bottom"). Vor route_all, damit die Pads angebunden werden.',
    { layer: z.string().describe('"top", "bottom" oder Lagenname'), net: z.string() }, a => s.addPour(a))
  tool('score_design', 'Entwurf bewerten: Punkte 0–100 (verlegt, Regelprüfung, Entwurfsprüfung, Bestellbarkeit, EMV, Kompaktheit/Kosten, Strom), harte Sperren und die wichtigsten Verbesserungen. Nach jeder Änderung zum Vergleichen aufrufen.',
    { qty: z.number().int().positive().optional().describe('Stückzahl für den Preis, Standard aus dem Plan bzw. 5') }, a => s.scoreDesign(a), true)
  tool('export_fab', 'Fertigungsdaten erzeugen und prüfen: Gerber, Bohrdaten, IPC-356, Stückliste und Bestückungsliste für JLCPCB als ZIP, dazu das Projekt und optional ein Bericht – in einen Ordner (Standard: Dokumente/BoardLab/<Name>-<Datum>). Bestellt nichts.',
    { folder: z.string().optional().describe('Zielordner'), qty: z.number().int().positive().optional(), report: z.string().optional().describe('Bericht als Markdown, wird als Bericht.md abgelegt') }, a => s.exportFab(a), true)
  registerCalcTools(tool, s)
  return names
}
