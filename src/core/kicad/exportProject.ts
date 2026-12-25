// Schreibt die KiCad-Projektdatei (.kicad_pro) zur Platine: Entwurfsregeln, Netzklassen mit ihren Netzen, Differenzpaare,
// Farben und Textvariablen. Sie muss neben der .kicad_pcb liegen und denselben Namen tragen, sonst gelten in KiCad die Vorgaben.
// Stand der Einträge wie KiCad 8; neuere Fassungen stellen sie beim Öffnen selbst um. Gegenstück: pcbRules.ts.
import type { Board } from '../model'
import { fabOf, isNetColor, pattern, rulesOf, type DesignRules, type NetClass } from '../rules'
import { busMembers, netPattern, twin } from './pcbRules'

interface ProjectReport { written: string[]; approximated: string[]; missing: string[] }
/** Netzklasse, wie KiCad sie kennt: alle Werte ausgeschrieben, weil KiCad 8 fehlende nicht aus „Default" ergänzt */
interface OutClass { name: string; nets: string[]; clearance: number; track: number; via: { d: number; drill: number }; gap: number; pairW: number; color?: string; /** enthält Differenzpaare */ paired?: boolean }

const r6 = (v: number) => Math.round(v * 1e6) / 1e6
const rgb = (c: string) => `rgb(${[1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)).join(', ')})`
const NONE = 'rgba(0, 0, 0, 0.000)'
/** Paarmaße, die KiCad jeder neuen Klasse mitgibt */
const PAIR = { gap: 0.25, width: 0.2 }

function build(board: Board): { json: string; report: ProjectReport } {
  const rules = rulesOf(board), fab = fabOf(rules, board), approximated: string[] = [], missing: string[] = []
  const nets = board.nets.filter(Boolean), byLower = new Map(nets.map(n => [n.replace(/^\//, '').toLowerCase(), n] as const)), real = (n: string) => byLower.get(n.replace(/^\//, '').toLowerCase())
  const viaStd = rules.viaStd ?? { d: rules.viaDia, drill: rules.viaDrill }, trackStd = Math.max(rules.trackStd ?? 0, rules.trackWidth)
  const std: OutClass = { name: 'Default', nets: [], clearance: rules.clearance, track: trackStd, via: viaStd, gap: PAIR.gap, pairW: PAIR.width }

  // ---------- Klassen: Jedes Netz kommt in genau die Klasse, die hier für es gilt (die erste passende) ----------
  // ein Komma trennt in KiCad mehrere Klassen, im Namen einer einzelnen hat es nichts verloren
  const names = new Set(['Default']), unique = (n: string) => { const base = n.replace(/\s*,\s*/g, ' + ') || 'Klasse'; let k = base; for (let i = 2; names.has(k); i++) k = `${base} ${i}`; names.add(k); return k }
  const viaOf = (c: NetClass): OutClass['via'] => { return c.viaStd ?? (c.viaDia !== undefined || c.viaDrill !== undefined ? { d: c.viaDia ?? rules.viaDia, drill: c.viaDrill ?? rules.viaDrill } : viaStd) }
  const list = rules.classes.map(c => ({ c, hits: c.nets.filter(n => n.trim()).map(pattern), o: { name: unique(c.name), nets: [], clearance: c.clearance ?? rules.clearance, track: Math.max(c.trackWidth ?? rules.trackWidth, c.trackStd ?? (c.trackWidth === undefined ? trackStd : 0)), via: viaOf(c), gap: PAIR.gap, pairW: PAIR.width, ...(isNetColor(c.color) ? { color: c.color } : {}) } as OutClass }))
  const classOf = new Map<string, OutClass>()
  for (const n of nets) { const k = list.find(x => x.hits.some(h => h.test(n.replace(/^\//, '')))); if (k) { k.o.nets.push(n); classOf.set(n, k.o) } }
  const classes = list.map(x => x.o)

  // ---------- Differenzpaare: In KiCad gehören Abstand und Breite zur Klasse, das Paar selbst erkennt KiCad am Namen ----------
  const odd: string[] = [], groups = new Map<OutClass | undefined, Map<string, { gap: number; width?: number; nets: string[]; names: string[] }>>()
  const declared = new Set<string>()
  let pairs = 0
  for (const d of rules.diffPairs ?? []) {
    const p = real(d.p), n = real(d.n); if (!p || !n) continue
    if (twin(p)?.other !== n) { odd.push(d.name); continue }
    pairs++; declared.add(p); declared.add(n)
    const c = classOf.get(p), g = groups.get(c) ?? new Map(), key = `${d.gap}|${d.width ?? ''}`, e = g.get(key) ?? { gap: d.gap, width: d.width, nets: [] as string[], names: [] as string[] }
    e.nets.push(p, n); e.names.push(d.name); g.set(key, e); groups.set(c, g)
  }
  for (const [c, g] of groups) for (const e of g.values()) {
    const pair = { gap: e.gap, pairW: e.width ?? Math.max(rules.trackWidth, PAIR.width), paired: true }
    if (c && g.size === 1) { Object.assign(c, pair); continue }
    // Netze ohne Klasse oder verschiedene Maße in einer Klasse: eigene Klasse für diese Paare
    const base = c ?? std, k: OutClass = { ...base, ...pair, name: unique(`${c ? c.name + ' ' : ''}Paar ${e.names[0]}`), nets: e.nets }
    if (c) c.nets = c.nets.filter(n => !e.nets.includes(n))
    for (const n of e.nets) classOf.set(n, k)
    classes.push(k)
  }

  // KiCad hält auch Netze wie DC+ und DC− für ein Paar und ließe sie auf den Paarabstand zusammen – gleich, welchen Abstand ihre
  // Klasse verlangt. Netze, die hier kein Paar sind, kommen deshalb in Klassen, deren Paarabstand nicht kleiner ist.
  const known = new Set(nets), noPairs: string[] = [], lone = nets.filter(n => { const t = twin(n); return !!t && known.has(t.other) && !declared.has(n) })
  const guard = (c: OutClass) => { c.gap = Math.max(PAIR.gap, c.clearance); noPairs.push(c.name) }
  for (const c of [std, ...classes]) {
    const mine = lone.filter(n => (classOf.get(n) ?? std) === c); if (!mine.length) continue
    if (!c.paired) { guard(c); continue }
    const k: OutClass = { ...c, name: unique(`${c.name} ohne Paar`), nets: mine, pairW: PAIR.width, paired: false }
    c.nets = c.nets.filter(n => !mine.includes(n)); for (const n of mine) classOf.set(n, k)
    guard(k); classes.push(k)
  }

  // ---------- Zuordnung: Netznamen als Muster (so stehen sie im Dialog); trifft ein Name als Muster noch andere Netze, fest zugewiesen ----------
  const patterns: { netclass: string; pattern: string }[] = [], fixed: Record<string, string> = {}
  for (const c of classes) for (const n of c.nets) {
    const m = netPattern(n), alone = busMembers(n).length === 1 && busMembers(n)[0] === n && m.test(n) && !nets.some(x => x !== n && m.test(x))
    if (alone) patterns.push({ netclass: c.name, pattern: n }); else fixed[n] = c.name
  }

  // Der Mindestabstand der Platine geht in KiCad über alles: nie höher als der kleinste Abstand, der hier irgendwo erlaubt ist
  const least = Math.min(fab.space, rules.clearance, ...classes.map(c => c.clearance), ...(rules.diffPairs ?? []).map(d => d.gap), ...Object.values(rules.partClearance ?? {}), ...board.footprints.flatMap(f => f.pads.map(p => p.clearanceOnly && p.clearance ? p.clearance : Infinity)))
  const out = (c: OutClass) => ({
    bus_width: 12, clearance: r6(c.clearance), diff_pair_gap: r6(c.gap), diff_pair_via_gap: 0.25, diff_pair_width: r6(c.pairW), line_style: 0, microvia_diameter: 0.3, microvia_drill: 0.1, name: c.name,
    pcb_color: c.color ? rgb(c.color) : NONE, schematic_color: NONE, track_width: r6(c.track), via_diameter: r6(c.via.d), via_drill: r6(c.via.drill), wire_width: 6
  })
  const colors = Object.fromEntries(Object.entries(rules.netColors ?? {}).filter(([, v]) => isNetColor(v)).map(([k, v]) => [real(k) ?? k, rgb(v)]))
  const json = {
    board: {
      design_settings: {
        meta: { version: 2 },
        rules: {
          min_clearance: r6(least), min_copper_edge_clearance: r6(rules.edge), min_hole_clearance: r6(rules.holeToCopper ?? Math.min(fab.viaToTrack, fab.npthToTrack)), min_hole_to_hole: r6(rules.holeToHole ?? fab.holeToHoleVia),
          min_through_hole_diameter: r6(rules.viaDrill), min_track_width: r6(rules.trackWidth), min_via_annular_width: r6(rules.viaRing ?? fab.viaRing), min_via_diameter: r6(rules.viaDia)
        }
      }
    },
    boards: [],
    ...(noPairs.length ? { boardlab: { no_pairs: noPairs } } : {}),
    meta: { filename: `${board.name}.kicad_pro`, version: 1 },
    net_settings: { classes: [out(std), ...classes.map(out)], meta: { version: 3 }, net_colors: Object.keys(colors).length ? colors : null, netclass_assignments: Object.keys(fixed).length ? fixed : null, netclass_patterns: patterns },
    text_variables: board.textVars ?? {}
  }

  // ---------- Bericht ----------
  const written = [`Projektdatei (.kicad_pro): Entwurfsregeln, ${classes.length} Netzklasse(n)${pairs ? `, ${pairs} Differenzpaar(e)` : ''}`]
  const some = (what: (c: NetClass) => unknown) => rules.classes.filter(what).map(c => `„${c.name}"`)
  const min = some(c => c.trackWidth !== undefined && c.trackWidth > rules.trackWidth), viaMin = some(c => (c.viaDia ?? 0) > rules.viaDia || (c.viaDrill ?? 0) > rules.viaDrill), inner = some(c => c.inner !== undefined), load = some(c => c.current !== undefined)
  if (min.length) approximated.push(`Mindestbreite der Klasse(n) ${min.join(', ')}: in KiCad nur Vorschlag für neue Bahnen, geprüft wird dort ${String(rules.trackWidth).replace('.', ',')} mm`)
  if (viaMin.length) approximated.push(`Mindestmaße der Vias der Klasse(n) ${viaMin.join(', ')}: in KiCad nur Vorschlag`)
  if (odd.length) missing.push(`Differenzpaar(e) ${odd.join(', ')}: KiCad erkennt Paare nur an Namen, die auf P und N oder + und − enden`)
  if (inner.length) missing.push(`Eigener Abstand innerhalb der Klasse(n) ${inner.join(', ')} (KiCad nimmt den Abstand der Klasse)`)
  if (load.length || Object.keys(rules.netCurrent ?? {}).length) missing.push('Stromangaben zu Netzen')
  if (rules.lengthGroups?.length) missing.push(`${rules.lengthGroups.length} Längengruppe(n)`)
  if (rules.diffPairs?.some(d => d.skew !== undefined)) missing.push('Erlaubter Längenunterschied der Differenzpaare')
  if (rules.clearanceStd) missing.push(`Abstand ${String(rules.clearanceStd).replace('.', ',')} mm beim Verlegen (KiCad verlegt mit dem geprüften Abstand)`)
  return { json: JSON.stringify(json, null, 2) + '\n', report: { written, approximated, missing } }
}

/** KiCad-Projektdatei zur Platine. Sie muss denselben Namen tragen wie die .kicad_pcb und daneben liegen. */
export const exportKicadProject = (board: Board): string => build(board).json
/** Was von den Regeln in die Projektdatei übernommen, angenähert oder weggelassen wird */
export const kicadProjectReport = (board: Board): ProjectReport => build(board).report
