// Welcher Schritt zeigt, was Claude gerade tut? '' = keiner davon (Nachschlagen, Rechnen): Ansicht so lassen.
export function stepFor(tool: string, b: { footprints: unknown[] } | null): 'schematic' | 'view' | '' {
  if (/^(schematic_(apply|add|connect|disconnect|set|remove|mark)|place_block|renumber_refs)/.test(tool)) return 'schematic'
  if (/^(build_design|open_project|new_project|sync_to_board|auto_place|place_parts|move_component|route_all|reroute_nets|add_(hole|track|via|pour|test_point|fiducials|inner_planes)|remove_|set_(layers|outline|board_size)|snapshot)/.test(tool)) return b && !b.footprints.length ? 'schematic' : 'view'
  return ''
}
