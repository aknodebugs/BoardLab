// Schreibt das Board-Modell als KiCad-Platine (.kicad_pcb, Format KiCad 8 – KiCad 9 liest es ebenso).
// Gegenstück zu importPcb.ts: lesen → schreiben → lesen ergibt dieselbe Platine (Rundlauf-Test tests/kicad-export.ts).
// Was KiCad nicht abbilden kann, wird übersprungen und im Bericht genannt (übernommen / angenähert / fehlt).
import type { Board, Footprint, Pad, Pour, Shape, TextItem, Vec2, Zone } from '../model'
import { chainLoops, rotate } from '../geom'
import { stackupOf } from '../stackup'

export interface KicadExportReport { written: string[]; approximated: string[]; missing: string[] }

/** KiCad-8-Lagennummern der Nicht-Kupferlagen */
const USER_LAYERS: [number, string, string][] = [
  [32, 'B.Adhes', 'B.Adhesive'], [33, 'F.Adhes', 'F.Adhesive'], [34, 'B.Paste', ''], [35, 'F.Paste', ''],
  [36, 'B.SilkS', 'B.Silkscreen'], [37, 'F.SilkS', 'F.Silkscreen'], [38, 'B.Mask', ''], [39, 'F.Mask', ''],
  [40, 'Dwgs.User', 'User.Drawings'], [41, 'Cmts.User', 'User.Comments'], [42, 'Eco1.User', 'User.Eco1'], [43, 'Eco2.User', 'User.Eco2'],
  [44, 'Edge.Cuts', ''], [45, 'Margin', ''], [46, 'B.CrtYd', 'B.Courtyard'], [47, 'F.CrtYd', 'F.Courtyard'], [48, 'B.Fab', ''], [49, 'F.Fab', ''],
  ...Array.from({ length: 9 }, (_, i): [number, string, string] => [50 + i, `User.${i + 1}`, ''])
]
const USER_NAMES = new Set(USER_LAYERS.map(l => l[1]))

/** Zahl ohne überflüssige Nullen, höchstens 6 Nachkommastellen, nie „-0". */
const n = (v: number): string => {
  if (!Number.isFinite(v)) return '0'
  const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '')
  return s === '-0' ? '0' : s
}
const q = (s: string) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'
const xy = (p: Vec2) => `${n(p.x)} ${n(p.y)}`
const sameLoop = (a: Vec2[], b: Vec2[]) => a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i].x) < 1e-6 && Math.abs(p.y - b[i].y) < 1e-6)
const cuNum = (l: string) => l === 'F.Cu' ? 0 : l === 'B.Cu' ? 31 : Number(l.replace(/\D/g, '')) || 0

const signedArea = (p: Vec2[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a.x * b.y - b.x * a.y }, 0) / 2

/** Löcher per Schlitz an die Außenkontur hängen – so speichert KiCad Füllungen mit Aussparungen. */
function fracture(outer: Vec2[], holes: Vec2[][] | undefined): Vec2[] {
  let poly = outer.slice()
  for (let h of holes ?? []) {
    if (h.length < 3) continue
    // Loch gegen den Umlaufsinn der Außenkontur, sonst zählt der Schlitz die Fläche doppelt
    if (Math.sign(signedArea(h)) === Math.sign(signedArea(outer))) h = h.slice().reverse()
    let bi = 0, bj = 0, bd = Infinity
    for (let i = 0; i < poly.length; i++) for (let j = 0; j < h.length; j++) {
      const d = (poly[i].x - h[j].x) ** 2 + (poly[i].y - h[j].y) ** 2
      if (d < bd) { bd = d; bi = i; bj = j }
    }
    poly = [...poly.slice(0, bi + 1), ...h.slice(bj), ...h.slice(0, bj + 1), ...poly.slice(bi)]
  }
  return poly
}

function build(board: Board): { text: string; report: KicadExportReport } {
  const written: string[] = [], approximated: string[] = [], missing: string[] = []
  const out: string[] = []
  let uid = 0
  const uuid = () => `(uuid "00000000-0000-4000-8000-${(++uid).toString(16).padStart(12, '0')}")`
  const skippedLayers = new Set<string>()
  const cu = new Set(board.copperLayers)
  const layerOk = (l: string) => cu.has(l) || USER_NAMES.has(l)
  const netOk = (i: number) => i > 0 && i < board.nets.length
  const netRef = (i: number) => netOk(i) ? ` (net ${i})` : ''

  // --- Kopf, Lagen, Aufbau ---
  out.push('(kicad_pcb (version 20240108) (generator "boardlab") (generator_version "8.0")')
  out.push(`  (general (thickness ${n(board.thickness)}) (legacy_teardrops no))`)
  out.push('  (paper "A4")')
  out.push('  (layers')
  for (const l of [...board.copperLayers].sort((a, b) => cuNum(a) - cuNum(b))) out.push(`    (${cuNum(l)} ${q(l)} signal)`)
  for (const [num, name, user] of USER_LAYERS) out.push(`    (${num} ${q(name)} user${user ? ' ' + q(user) : ''})`)
  out.push('  )')
  out.push('  (setup')
  const L = board.copperLayers
  if (L.length >= 2) {
    const st = stackupOf(board)
    out.push('    (stackup')
    out.push('      (layer "F.SilkS" (type "Top Silk Screen"))', '      (layer "F.Paste" (type "Top Solder Paste"))', '      (layer "F.Mask" (type "Top Solder Mask") (thickness 0.01))')
    L.forEach((l, i) => {
      out.push(`      (layer ${q(l)} (type "copper") (thickness ${n(board.copperThickness[l] ?? (i === 0 || i === L.length - 1 ? 0.035 : 0.0175))}))`)
      const d = st.diel[i]
      if (i < L.length - 1 && d) out.push(`      (layer "dielectric ${i + 1}" (type ${q(d.kind)}) (thickness ${n(d.h)}) (material ${q(d.material || 'FR4')}) (epsilon_r ${n(d.er)}) (loss_tangent 0.02))`)
    })
    out.push('      (layer "B.Mask" (type "Bottom Solder Mask") (thickness 0.01))', '      (layer "B.Paste" (type "Bottom Solder Paste"))', '      (layer "B.SilkS" (type "Bottom Silk Screen"))')
    out.push('      (copper_finish "None") (dielectric_constraints no)')
    out.push('    )')
    if (st.assumed) approximated.push(`Lagenaufbau angenommen (${st.name})`)
    else written.push(`Lagenaufbau ${st.name}`)
  }
  out.push(`    (pad_to_mask_clearance ${n(board.maskExpansion ?? 0)})`)
  out.push('  )')
  written.push(`${L.length} Kupferlagen, Dicke ${n(board.thickness)} mm`)

  // --- Netze ---
  out.push('  (net 0 "")')
  for (let i = 1; i < board.nets.length; i++) out.push(`  (net ${i} ${q(board.nets[i] || `Net-${i}`)})`)
  written.push(`${Math.max(0, board.nets.length - 1)} Netze`)

  // --- Grafik ---
  const stroke = (w: number) => `(stroke (width ${n(w)}) (type solid))`
  const fill = (f: boolean) => `(fill ${f ? 'solid' : 'none'})`
  const shapeText = (pre: 'gr' | 'fp', s: Shape, layer: string, withUid: boolean): string => {
    const tail = ` (layer ${q(layer)})${withUid ? ' ' + uuid() : ''})`
    if (s.t === 'line') return `(${pre}_line (start ${xy(s.a)}) (end ${xy(s.b)}) ${stroke(s.w)}${tail}`
    if (s.t === 'arc') return `(${pre}_arc (start ${xy(s.a)}) (mid ${xy(s.m)}) (end ${xy(s.b)}) ${stroke(s.w)}${tail}`
    if (s.t === 'circle') return `(${pre}_circle (center ${xy(s.c)}) (end ${xy({ x: s.c.x + s.r, y: s.c.y })}) ${stroke(s.w)} ${fill(s.fill)}${tail}`
    return `(${pre}_poly (pts ${s.pts.map(p => `(xy ${xy(p)})`).join(' ')}) ${stroke(s.w)} ${fill(s.fill)}${tail}`
  }
  const effects = (t: TextItem) => {
    const j = [t.justify && t.justify !== 'center' ? t.justify : '', t.vAlign === 'bottom' ? 'bottom' : '', t.mirror ? 'mirror' : ''].filter(Boolean)
    return `(effects (font (size ${n(t.size)} ${n(t.size)}) (thickness ${n(t.thickness)}))${j.length ? ` (justify ${j.join(' ')})` : ''})`
  }
  const at = (p: Vec2, rot: number) => `(at ${xy(p)}${rot ? ' ' + n(rot) : ''})`

  // Kontur: die gelesenen Edge.Cuts-Elemente, solange sie noch genau die Kontur ergeben (Bögen bleiben Bögen);
  // nach Änderungen am Umriss wird die Kontur als Polygonzug geschrieben.
  const edgeShapes: Shape[] = board.graphics.filter(g => g.layer === 'Edge.Cuts').map(g => g.shape)
  for (const f of board.footprints) for (const g of f.graphics) if (g.layer === 'Edge.Cuts') edgeShapes.push(g.shape)
  const chained = edgeShapes.length ? chainLoops(edgeShapes) : []
  const keepEdge = chained.length === board.outline.length && chained.every((l, i) => sameLoop(l, board.outline[i]))
  let arcsFlattened = false
  for (const g of board.graphics) {
    if (g.layer === 'Edge.Cuts' && !keepEdge) continue
    if (!layerOk(g.layer)) { skippedLayers.add(g.layer); continue }
    out.push('  ' + shapeText('gr', g.shape, g.layer, true))
  }
  if (!keepEdge) {
    for (const loop of board.outline) if (loop.length >= 3) out.push('  ' + shapeText('gr', { t: 'poly', pts: loop, w: 0.1, fill: false }, 'Edge.Cuts', true))
    // dicht liegende Punkte deuten auf geglättete Bögen
    arcsFlattened = board.outline.some(l => l.length > 24)
  }
  if (board.outline.length) {
    const msg = `Platinenkontur (${board.outline.length > 1 ? `Außenkontur + ${board.outline.length - 1} Ausschnitt(e)` : 'Außenkontur'})`
    if (keepEdge || !arcsFlattened) written.push(msg + (keepEdge ? '' : ' als Polygon'))
    else approximated.push(msg + ': Bögen als Linienzug')
  } else missing.push('Platinenkontur (keine vorhanden)')

  let nTexts = 0
  for (const t of board.texts) {
    if (!layerOk(t.layer)) { skippedLayers.add(t.layer); continue }
    out.push(`  (gr_text ${q(t.text)} ${at(t.at, t.rot)} (layer ${q(t.layer)}) ${uuid()} ${effects(t)})`)
    nTexts++
  }
  const nGr = board.graphics.filter(g => g.layer !== 'Edge.Cuts' && layerOk(g.layer)).length
  if (nGr || nTexts) written.push(`${nGr} Grafikelemente, ${nTexts} Texte (Bestückungsdruck u. a.)`)

  // --- Bauteile ---
  let customPads = 0, padCount = 0, heights = 0
  for (const f of board.footprints) {
    const inv = (p: Vec2): Vec2 => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot)
    const lines: string[] = []
    lines.push(`  (footprint ${q(f.lib || 'BoardLab:' + (f.ref || 'Bauteil'))} (layer ${q(f.side === 'bottom' ? 'B.Cu' : 'F.Cu')}) ${uuid()}`)
    lines.push(`    ${at(f.at, f.rot)}`)
    // Bezeichner und Wert: an die sichtbare Beschriftung mit genau diesem Text gebunden, sonst ausgeblendet
    const used = new Set<number>()
    const prop = (key: string, value: string) => {
      const i = f.texts.findIndex((t, k) => !used.has(k) && t.text === value && value !== '' && layerOk(t.layer))
      if (i >= 0) {
        used.add(i); const t = f.texts[i]
        lines.push(`    (property ${q(key)} ${q(value)} ${at(inv(t.at), t.rot)} (layer ${q(t.layer)}) ${uuid()} ${effects(t)})`)
      } else {
        const fab = f.side === 'bottom' ? 'B.Fab' : 'F.Fab'
        lines.push(`    (property ${q(key)} ${q(value)} (at 0 0 ${n(f.rot)}) (layer ${q(fab)}) (hide yes) ${uuid()} (effects (font (size 1 1) (thickness 0.15))))`)
      }
    }
    prop('Reference', f.ref)
    prop('Value', f.value)
    for (const [k, v] of Object.entries(f.props)) if (k !== 'Reference' && k !== 'Value') prop(k, v)
    const flags = [f.tht ? 'through_hole' : f.pads.some(p => p.type === 'smd') ? 'smd' : '', f.excludeFromPos ? 'exclude_from_pos_files' : '', f.excludeFromBom ? 'exclude_from_bom' : '', f.dnp ? 'dnp' : ''].filter(Boolean)
    if (flags.length) lines.push(`    (attr ${flags.join(' ')})`)
    f.texts.forEach((t, k) => {
      if (used.has(k)) return
      if (!layerOk(t.layer)) { skippedLayers.add(t.layer); return }
      lines.push(`    (fp_text user ${q(t.text)} ${at(inv(t.at), t.rot)} (layer ${q(t.layer)}) ${uuid()} ${effects(t)})`)
    })
    for (const g of f.graphics) {
      if (g.layer === 'Edge.Cuts' && !keepEdge) continue
      if (!layerOk(g.layer)) { skippedLayers.add(g.layer); continue }
      lines.push('    ' + shapeText('fp', localShape(g.shape, inv), g.layer, true))
    }
    for (const p of f.pads) { lines.push('    ' + padText(p, inv(p.at), f)); padCount++; if (p.shape === 'custom') customPads++ }
    for (const m of f.models) lines.push(`    (model ${q(m.path)} (offset (xyz ${m.offset.map(n).join(' ')})) (scale (xyz ${m.scale.map(n).join(' ')})) (rotate (xyz ${m.rotate.map(n).join(' ')})))`)
    if (f.height !== undefined) heights++
    lines.push('  )')
    out.push(lines.join('\n'))
  }
  written.push(`${board.footprints.length} Bauteile mit ${padCount} Pads (Lage, Drehung, Werte, Felder wie LCSC/MPN, nicht bestücken)`)
  if (customPads) approximated.push(`${customPads} Sonderform-Pad(s) nur als Grundfläche (ohne Zusatzformen)`)
  if (heights) missing.push(`Bauteilhöhe bei ${heights} Bauteil(en) (KiCad nimmt sie aus dem 3D-Modell)`)

  function padText(p: Pad, local: Vec2, f: Footprint): string {
    const type = p.type === 'thru' ? 'thru_hole' : p.type === 'np_thru' ? 'np_thru_hole' : p.type === 'connect' ? 'connect' : 'smd'
    const parts = [`(pad ${q(p.num)} ${type} ${p.shape} ${at(local, p.rot)} (size ${n(p.size.x)} ${n(p.size.y)})`]
    if (p.drill) parts.push(p.drill.w !== undefined && p.drill.w !== p.drill.d ? `(drill oval ${n(p.drill.d)} ${n(p.drill.w)})` : `(drill ${n(p.drill.d)})`)
    let layers = p.layers.filter(l => layerOk(l))
    // Durchkontaktierte Pads gehen in KiCad immer durch alle Kupferlagen
    if (L.length > 1 && (L.every(l => layers.includes(l)) || (p.type === 'thru' && layers.includes(L[0]) && layers.includes(L[L.length - 1])))) layers = ['*.Cu', ...layers.filter(l => !cu.has(l))]
    if (layers.includes('F.Mask') && layers.includes('B.Mask')) layers = [...layers.filter(l => l !== 'F.Mask' && l !== 'B.Mask'), '*.Mask']
    parts.push(`(layers ${layers.map(q).join(' ')})`)
    if (p.shape === 'roundrect') parts.push(`(roundrect_rratio ${n(p.rratio)})`)
    if (netOk(p.net) && p.type !== 'np_thru') parts.push(`(net ${p.net} ${q(board.nets[p.net] || `Net-${p.net}`)})`)
    const hasCu = p.type === 'thru' || p.layers.some(l => l.endsWith('.Cu'))
    if (f.role === 'fiducial' && p.type !== 'np_thru' && hasCu) parts.push('(property pad_prop_fiducial_glob)')
    else if (f.role === 'test' && p.type !== 'np_thru' && hasCu) parts.push('(property pad_prop_testpoint)')
    if (p.maskGrow) parts.push(`(solder_mask_margin ${n(p.maskGrow)})`)
    if (p.clearance) parts.push(`(clearance ${n(p.clearance)})`)
    if (p.shape === 'custom') parts.push('(options (clearance outline) (anchor rect)) (primitives)')
    parts.push(uuid() + ')')
    return parts.join(' ')
  }

  // --- Leiterbahnen und Vias ---
  let segs = 0, arcs = 0
  for (const t of board.tracks) {
    if (!cu.has(t.layer)) { skippedLayers.add(t.layer); continue }
    if (t.m) { out.push(`  (arc (start ${xy(t.a)}) (mid ${xy(t.m)}) (end ${xy(t.b)}) (width ${n(t.w)}) (layer ${q(t.layer)})${netRef(t.net)} ${uuid()})`); arcs++ }
    else { out.push(`  (segment (start ${xy(t.a)}) (end ${xy(t.b)}) (width ${n(t.w)}) (layer ${q(t.layer)})${netRef(t.net)} ${uuid()})`); segs++ }
  }
  written.push(`${segs} Leiterbahnen${arcs ? ` und ${arcs} Bögen` : ''}`)
  const top = L[0] ?? 'F.Cu', bot = L[L.length - 1] ?? 'B.Cu'
  for (const v of board.vias) out.push(`  (via ${at(v.at, 0)} (size ${n(v.d)}) (drill ${n(v.drill)}) (layers ${q(top)} ${q(bot)})${netRef(v.net)} ${uuid()})`)
  if (board.vias.length) written.push(`${board.vias.length} Vias`)
  const untented = board.vias.filter(v => v.tentTop === false || v.tentBottom === false).length
  if (untented) missing.push(`Lötstopp-Freistellung bei ${untented} Via(s) (in KiCad 8 nur für die ganze Platine einstellbar)`)

  // --- Kupferflächen ---
  // Je Vorgabe (Pour) eine KiCad-Zone mit Regeln und Umriss, dazu die gespeicherte Füllung (Zone mit pour = Index).
  // Weitere Umrisse derselben gelesenen Zone (gleiche Lage, Netz und Regeln, ohne eigene Füllung) kommen als zusätzliche Polygone dazu.
  const pours = board.pours ?? []
  const fillsOf = new Map<number, Zone[]>()
  const loose: Zone[] = []
  for (const z of board.zones) {
    if (z.pour !== undefined && pours[z.pour] && pours[z.pour].layer === z.layer && cu.has(z.layer)) {
      if (!fillsOf.has(z.pour)) fillsOf.set(z.pour, []); fillsOf.get(z.pour)!.push(z)
    } else loose.push(z)
  }
  const sameRules = (a: Pour, b: Pour) => a.layer === b.layer && a.net === b.net && a.clearance === b.clearance && a.minWidth === b.minWidth && a.connect === b.connect && a.thermalGap === b.thermalGap && a.spokeWidth === b.spokeWidth && a.removeIslands === b.removeIslands && a.priority === b.priority
  const groups: { lead: number; outlines: Vec2[][] }[] = []
  for (let i = 0; i < pours.length; i++) {
    const p = pours[i]
    if (!cu.has(p.layer)) { skippedLayers.add(p.layer); continue }
    const last = groups[groups.length - 1]
    if (!fillsOf.has(i) && last && sameRules(pours[last.lead], p) && last.lead + last.outlines.length === i) last.outlines.push(p.outline)
    else groups.push({ lead: i, outlines: [p.outline] })
  }
  const polyText = (pts: Vec2[]) => `(pts ${pts.map(p => `(xy ${xy(p)})`).join(' ')})`
  const zoneHead = (net: number, layer: string) => `  (zone (net ${netOk(net) ? net : 0}) (net_name ${q(netOk(net) ? board.nets[net] : '')}) (layer ${q(layer)}) ${uuid()} (hatch edge 0.5)`
  let nFills = 0, extraClr = 0, edgeClr = 0, sketchPours = 0, holes = 0
  for (const g of groups) {
    const p = pours[g.lead], fills = fillsOf.get(g.lead) ?? []
    const filled = fills.some(z => z.filled)
    const lines = [zoneHead(p.net, p.layer)]
    if (p.priority) lines.push(`    (priority ${Math.round(p.priority)})`)
    lines.push(`    (connect_pads${p.connect === 'solid' ? ' yes' : p.connect === 'none' ? ' no' : ''} (clearance ${n(p.clearance)}))`)
    lines.push(`    (min_thickness ${n(p.minWidth)}) (filled_areas_thickness no)`)
    lines.push(`    (fill${filled ? ' yes' : ''} (thermal_gap ${n(p.thermalGap)}) (thermal_bridge_width ${n(p.spokeWidth)}) (island_removal_mode ${p.removeIslands ? 0 : 1}))`)
    for (const o of g.outlines) lines.push(`    (polygon ${polyText(o)})`)
    for (const z of fills) if (z.filled) z.polys.forEach((poly, k) => { if (z.holes?.[k]?.length) holes++; lines.push(`    (filled_polygon (layer ${q(z.layer)}) ${polyText(fracture(poly, z.holes?.[k]))})`); nFills++ })
    lines.push('  )')
    out.push(lines.join('\n'))
    if (p.netClearance && Object.keys(p.netClearance).length) extraClr++
    if (p.edgeClearance !== 0.3) edgeClr++
    if (p.sketch) sketchPours++
  }
  // Füllungen ohne Vorgabe (z. B. aus Altium/EasyEDA, Teardrops): Umriss = die Füllflächen selbst
  let tears = 0
  for (const z of loose) {
    if (!cu.has(z.layer)) { skippedLayers.add(z.layer); continue }
    if (!z.polys.length) continue
    if (z.tear) tears++
    const lines = [zoneHead(z.net, z.layer), '    (connect_pads yes (clearance 0.2))', '    (min_thickness 0.1) (filled_areas_thickness no)', `    (fill${z.filled ? ' yes' : ''} (thermal_gap 0.5) (thermal_bridge_width 0.5))`]
    for (const poly of z.polys) lines.push(`    (polygon ${polyText(poly)})`)
    if (z.filled) z.polys.forEach((poly, k) => { if (z.holes?.[k]?.length) holes++; lines.push(`    (filled_polygon (layer ${q(z.layer)}) ${polyText(fracture(poly, z.holes?.[k]))})`); nFills++ })
    lines.push('  )')
    out.push(lines.join('\n'))
  }
  const nZones = groups.length + loose.filter(z => cu.has(z.layer) && z.polys.length).length
  if (nZones) written.push(`${nZones} Kupferfläche(n) mit Regeln${nFills ? ` und ${nFills} gespeicherten Füllflächen` : ''}`)
  if (holes) written.push(`${holes} Füllfläche(n) mit Aussparungen (als Schlitz-Polygon wie in KiCad)`)
  if (loose.length) approximated.push(`${loose.length} Füllung(en) ohne Vorgabe: Umriss = Füllfläche, Regeln Standard${tears ? ` (davon ${tears} Teardrops als normale Zone)` : ''}`)
  if (edgeClr) approximated.push(`Randabstand von ${edgeClr} Kupferfläche(n) – in KiCad gilt der Kantenabstand der Platine`)
  if (extraClr) missing.push(`Abweichende Abstände zu einzelnen Netzen bei ${extraClr} Kupferfläche(n)`)
  if (sketchPours) approximated.push(`${sketchPours} Kupferfläche(n) aus Skizzen: nur der Umriss, ohne Skizzenbezug`)

  // Sperrflächen
  for (const c of board.pourCutouts ?? []) {
    const layerE = c.layer === '*' ? '(layers "*.Cu")' : `(layer ${q(c.layer)})`
    if (c.layer !== '*' && !cu.has(c.layer)) { skippedLayers.add(c.layer); continue }
    const na = (b?: boolean) => b ? 'not_allowed' : 'allowed'
    out.push(`  (zone (net 0) (net_name "") ${layerE} ${uuid()} (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)\n    (keepout (tracks ${na(c.keepout)}) (vias ${na(c.keepout)}) (pads ${na(c.keepout)}) (copperpour not_allowed) (footprints allowed))\n    (fill (thermal_gap 0.5) (thermal_bridge_width 0.5))\n    (polygon ${polyText(c.poly)})\n  )`)
  }
  if (board.pourCutouts?.length) written.push(`${board.pourCutouts.length} Sperrfläche(n)`)

  out.push(')')

  // --- Was KiCad nicht kennt ---
  if (skippedLayers.size) missing.push(`Elemente auf Lagen, die KiCad nicht kennt: ${[...skippedLayers].join(', ')}`)
  if (board.models3d?.length) missing.push(`${board.models3d.length} eigene 3D-Modell(e) (STEP) – nur in .boardlab`)
  if (board.schematic) missing.push('Schaltplan (gehört in .kicad_sch, nur in .boardlab)')
  if (board.rules) missing.push('Entwurfsregeln und Netzklassen (gehören in .kicad_pro)')
  if (board.sketches && Object.keys(board.sketches).length) missing.push('Skizzen mit Bemaßungen (nur die erzeugten Linien)')
  if (board.params?.length) missing.push('Benutzerparameter')
  if (board.cplRot && Object.keys(board.cplRot).length) missing.push('Drehkorrekturen der JLC-Bestückungsliste')
  if (board.edited && board.zones.length) approximated.push('Kupferflächen nach Änderungen nicht neu gefüllt – in KiCad „Alle Zonen füllen" (B)')

  return { text: out.join('\n') + '\n', report: { written, approximated, missing } }
}

function localShape(s: Shape, inv: (p: Vec2) => Vec2): Shape {
  if (s.t === 'line') return { ...s, a: inv(s.a), b: inv(s.b) }
  if (s.t === 'arc') return { ...s, a: inv(s.a), m: inv(s.m), b: inv(s.b) }
  if (s.t === 'circle') return { ...s, c: inv(s.c) }
  return { ...s, pts: s.pts.map(inv) }
}

/** KiCad-Platine (.kicad_pcb, Format KiCad 8) aus dem Board-Modell. */
export function exportKicadPcb(board: Board): string {
  return build(board).text
}

/** Was beim Schreiben als .kicad_pcb übernommen, angenähert oder weggelassen wird (kurze deutsche Texte). */
export function exportKicadReport(board: Board): KicadExportReport {
  return build(board).report
}
