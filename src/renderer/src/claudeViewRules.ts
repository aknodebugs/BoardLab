// Welcher Schritt zeigt, was Claude gerade tut? '' = keiner davon (Nachschlagen, Rechnen): Ansicht so lassen.
/** Kurznamen der zehn Stufen aus design_status (mcp/stages.ts) */
export const STAGE_NAMES = ['Anforderungen', 'Rückfragen', 'Annahmen', 'Schaltplan', 'Schaltung prüfen', 'Anordnung', 'Verlegung', 'Kritik', 'Nachbessern', 'Freigabe'] as const
/** Stufe für die Leiste: Während ein Schritt läuft, die Stufe, an der er arbeitet; sonst die, die als Nächstes dran ist. 0 = unbekannt. */
export function stageNow(m: { tool: string; running: boolean; step: string; stage: number }): number {
  if (!m.running || !m.stage && !/^(plan|build)_design$/.test(m.tool)) return m.stage
  switch (m.tool) {
    case 'plan_design': return Math.max(1, Math.min(3, m.stage))
    case 'build_design': return /durchgang|netz|verleg/i.test(m.step) ? 7 : /anordn|platz/i.test(m.step) ? 6 : 4
    case 'schematic_apply': case 'schematic_add_part': case 'schematic_connect': case 'place_block': case 'sync_to_board': return 4
    case 'design_review': case 'guided_review': case 'review_board': return 5
    case 'auto_place': case 'place_parts': case 'move_component': case 'set_outline': return m.stage > 7 ? m.stage : 6
    case 'route_all': case 'reroute_nets': case 'add_track': return m.stage > 7 ? m.stage : 7
    case 'critique_board': return Math.max(8, m.stage)
    case 'score_design': return Math.max(9, m.stage)
    case 'release_check': case 'export_fab': return 10
    default: return m.stage
  }
}
/** Fortschrittstext mit lesbaren Zahlen: „89.9983 mm" wird „90 mm" */
export const stepText = (t: string) => t.replace(/\d+\.\d+/g, n => String(Math.round(Number(n) * 10) / 10).replace('.', ','))
export function stepFor(tool: string, b: { footprints: unknown[] } | null): 'schematic' | 'view' | 'case' | '' {
  if (tool === 'enclosure') return 'case'
  if (/^(schematic_(apply|add|connect|disconnect|set|remove|mark)|place_block|renumber_refs)/.test(tool)) return 'schematic'
  if (/^(build_design|open_project|new_project|sync_to_board|auto_place|place_parts|move_component|route_all|reroute_nets|add_(hole|track|via|pour|test_point|fiducials|inner_planes)|remove_|set_(layers|outline|board_size)|snapshot)/.test(tool)) return b && !b.footprints.length ? 'schematic' : 'view'
  return ''
}
