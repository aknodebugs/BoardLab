// MCP-Werkzeuge für den Bau von Hand (Logik in hand.ts und handPlace.ts): vieles in einem Aufruf, ganz oder gar nicht.
import { z } from 'zod'
import type { Session } from './session'
import type { ToolFn } from './calcTools'
import { addHoleTool, placePartsTool, rerouteTool, schematicApply, setNetRulesTool, setOutlineTool } from './hand'

/** Einzelwerkzeuge, die die Handwerkzeuge ersetzen: weiter aufrufbar, aber nicht mehr in der Liste */
export const REPLACED: Record<string, string> = {
  schematic_add_part: 'schematic_apply', schematic_connect: 'schematic_apply', schematic_disconnect: 'schematic_apply', schematic_mark_unconnected: 'schematic_apply', schematic_set_part: 'schematic_apply', schematic_remove_part: 'schematic_apply',
  move_component: 'place_parts', set_board_size: 'set_outline', add_inner_planes: 'add_pour',
  sim_spice: 'sim_run', sim_montecarlo: 'sim_analyze', sim_faults: 'sim_analyze', datasheet_list: 'datasheets', datasheet_search: 'datasheets',
  set_net_class: 'set_net_rules', set_net_current: 'set_net_rules', set_diff_pair: 'set_net_rules', set_net_color: 'set_net_rules',
  guided_review: 'review_board'
}
/** In der App bleiben diese sichtbar: Die kompakte Werkzeugauswahl der lokalen Modelle (assistant/local.ts) arbeitet mit ihnen */
export const KEEP_LIVE = new Set(['move_component', 'set_net_class', 'set_net_color'])

export function registerHandTools(tool: ToolFn, s: Session) {
  const n = () => z.number(), pos = () => z.number().positive().max(1500), pt = z.object({ x: n(), y: n() }), edge = z.enum(['left', 'right', 'top', 'bottom'])
  const dry = z.boolean().optional().describe('nur vorrechnen, nichts ändern'), pins = z.array(z.string())
  const corner = z.object({ x: n(), y: n(), via: pt.optional() })
  tool('schematic_apply', 'Schaltplan in einem Aufruf bauen oder ändern: Bauteile, Werte, LCSC, Netze. Ganz oder gar nicht, mit Liste aller Fehler; legt die Teile neben die Platine. Pins "U1.3" (Nummer) oder "U1:SDA" (Name, alle gleichnamigen); Pinnamen vorher mit get_symbol lesen.',
    {
      parts: z.array(z.object({ refs: z.array(z.string()).describe('["R1-R4", "R7"]¦; vorhandene werden geändert'), symbol: z.string().optional().describe('"Bibliothek:Name"; kurz R, C, L, LED, D'), value: z.string().optional(), footprint: z.string().optional().describe('"Bibliothek:Name" oder "0603"'), lcsc: z.string().optional(), mpn: z.string().optional(), dnp: z.boolean().optional().describe('¦nicht bestücken'), new_ref: z.string().max(40).optional() }).strict()).max(500).optional(),
      nets: z.record(z.string(), pins).optional().describe('Netz → Pins, z. B. {"GND": ["U1:GND", "C1.2"]}; ergänzt vorhandene Netze'),
      nc: pins.optional().describe('bewusst offen¦; "U1.*" = alle übrigen von U1'), disconnect: pins.optional().describe('¦Pins lösen (vor nets)'),
      remove: z.array(z.string()).optional().describe('¦Bauteile entfernen, auch Löcher und Prüfpunkte der Platine'), to_board: z.boolean().optional().describe('¦false = Platine nicht nachziehen'), dry_run: dry
    }, a => schematicApply(s, a), 'replace')
  tool('place_parts', 'Bauteile setzen, viele auf einmal. Je Eintrag ein Ziel: next_to (nächster freier Platz am Pin, richtig gedreht), edge (Stecker mit der Öffnung nach außen), x/y oder dx/dy; mit arrange als Reihe, Raster, Gruppe. Erst Stecker und ICs, dann Kleinteile. Ohne Platz: failed, der Rest gilt.¦ Meldet Kollisionen mit Abhilfe und löst Bahnen an bewegten Teilen.',
    {
      items: z.array(z.object({
        refs: z.array(z.string()).describe('¦["C1"] oder ["R1-R4"]'), next_to: z.string().optional().describe('"U1.3", "U1:VDD" oder "U1"'), side: edge.optional().describe('¦nur diese Seite von next_to'),
        edge: edge.optional(), along: n().optional().describe('¦Mitte entlang der Kante in mm, sonst frei gesucht'),
        x: n().optional().describe('Ursprung¦; bei row, column, grid Mitte des ersten Teils, bei group Mitte'), y: n().optional(), dx: n().optional(), dy: n().optional().describe('¦nach unten'),
        rotation: n().min(-360).max(360).optional().describe('Grad gegen den Uhrzeigersinn¦, absolut; bei group relativ'), arrange: z.enum(['row', 'column', 'grid', 'group']).optional().describe('¦group = Lage zueinander behalten'),
        columns: z.number().min(1).max(100).optional(), pitch: pos().optional().describe('¦Mitte zu Mitte'), gap: n().min(-100).max(100).optional().describe('¦Luft zu Nachbar oder Kante; bei edge negativ = Überstand (Poti-Achse)'),
        board_side: z.enum(['top', 'bottom']).optional(), lock: z.boolean().optional().describe('¦true = festsetzen, false = lösen')
      }).strict()).min(1).max(500), keep_tracks: z.boolean().optional().describe('¦true = Bahnen liegen lassen'), dry_run: dry
    }, a => placePartsTool(s, a))
  tool('set_outline', 'Umriss der Platine: Rechteck, Kreis, Vieleck oder Rahmen (Mittelteil mit Armen, z. B. Drohne; nennt die Motorachsen). Ohne shape nur Ausschnitte ändern.¦ Rundungen bleiben echte Bögen.',
    {
      shape: z.enum(['rect', 'circle', 'polygon', 'frame']).optional(), width: pos().optional().describe('¦rect; frame: Mittelteil'), height: pos().optional(), radius: n().min(0).max(700).optional().describe('¦Eckradius'), diameter: pos().optional().describe('¦circle'),
      points: z.array(corner).max(500).optional().describe('polygon¦: Ecken der Reihe nach; via = Punkt auf dem Bogen von der vorigen Ecke'),
      frame: z.object({ span: pos().describe('Abstand gegenüberliegender Motorachsen'), arms: z.number().min(2).max(8).optional().describe('¦Standard 4 (X)'), arm_width: pos().optional().describe('¦Standard 8'), motor_hole: n().min(0).max(100).optional().describe('¦Lochdurchmesser für den Motor'), pad_diameter: pos().optional().describe('¦Scheibe am Armende'), angle: n().optional().describe('¦erster Arm in Grad'), fillet: n().min(0).max(50).optional() }).strict().optional().describe('▸span = Motorachse zu Motorachse (Pflicht), arms, arm_width, motor_hole, pad_diameter, angle, fillet'),
      origin: pt.optional().describe('¦linke obere Ecke, Standard wie bisher'), cutouts: z.array(z.object({ x: n().optional().describe('¦Mitte'), y: n().optional(), diameter: pos().optional(), width: pos().optional(), height: pos().optional(), radius: n().min(0).optional(), points: z.array(pt).optional() }).strict()).max(100).optional().describe('▸ersetzt alle; je x, y (Mitte) mit diameter oder width, height, radius, oder points [{x, y}]¦, [] entfernt sie'), dry_run: dry
    }, a => setOutlineTool(s, a), 'replace')
  tool('add_hole', 'Befestigungslöcher (M2 bis M4) ohne Kupfer setzen, ¦mit Sperrzone für Schraubenkopf und Scheibe, festgesetzt.',
    { size: z.enum(['M2', 'M2.5', 'M3', 'M4']), at: z.array(pt).max(50).optional().describe('¦Lochmitten in mm'), corners: n().min(1).max(100).optional().describe('vier Ecken¦, Abstand der Lochmitte von beiden Kanten'), keepout: pos().optional().describe('¦Durchmesser der Sperrzone, Standard Scheibe'), dry_run: dry }, a => addHoleTool(s, a))
  tool('set_net_rules', 'Layoutregeln für ein oder viele Netze: Dauerstrom in A (stellt die Breite nach IPC-2221 ein), Breite, Abstand, Vias, Differenzpaar, Kupferfläche. Vor route_all.',
    {
      currents: z.record(z.string(), z.number().positive().max(1000)).optional().describe('nur Ströme: {VIN: 3}'),
      rules: z.array(z.object({
        nets: z.array(z.string()).min(1).describe('Namen oder Muster "V*"; Paar: [Plus, Minus]'), current: n().positive().max(1000).optional().describe('A'), width: pos().optional(), clearance: pos().optional(), via_drill: pos().optional(), via_diameter: pos().optional(),
        pair_gap: pos().optional().describe('macht die zwei Netze zum Paar ¦mit diesem Spalt (Breite und Spalt aus calc_impedance)'), pair_skew: n().min(0).optional().describe('¦erlaubter Längenunterschied'), pour: z.array(z.string()).optional().describe('Lagen¦, z. B. ["top", "bottom"]'),
        name: z.string().max(80).optional().describe('¦Name der Netzklasse'), inner_clearance: pos().optional().describe('¦Abstand innerhalb der Klasse'), color: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional().describe('¦#rrggbb'), remove: z.boolean().optional()
      }).strict()).min(1).max(200).optional().describe('▸nets [Namen oder Muster "V*"; Paar: [Plus, Minus]] (Pflicht), current (A), width, clearance, via_drill, via_diameter, pair_gap (macht zwei Netze zum Paar), pour [Lagen], color, name, remove'), dry_run: dry
    }, a => setNetRulesTool(s, a))
  tool('reroute_nets', 'Netze lösen und neu verlegen, alles andere bleibt liegen¦; Paare zusammen. Wird es schlechter, bleibt die alte (changed false). Nach place_parts oder für Umwege.',
    { nets: z.array(z.string()).min(1).max(200), width: pos().optional().describe('¦andere Breite in mm'), dry_run: dry }, a => rerouteTool(s, a))
}
