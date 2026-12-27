// Rundlauf KiCad: lesen → schreiben → lesen ergibt dieselbe Platine, Feld für Feld.  npx tsx tests/kicadRoundtrip.ts
// Eine selbst gebaute Platine mit allen Eigenheiten des Formats, dazu Fälle, die nur aus BoardLab, Altium oder EasyEDA kommen.
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { exportKicadPcb, exportKicadReport } from '../src/core/kicad/exportPcb'
import { exportKicadProject } from '../src/core/kicad/exportProject'
import { child, children, num, parseSExpr, str, type SExpr } from '../src/core/sexpr'
import { drillPos, padOutline, pointInPoly, polyArea } from '../src/core/geom'
import { refillZones } from '../src/core/edit/pour'
import { textStrokes } from '../src/core/export/strokeFont'
import type { Board, Footprint, Pad, TextItem, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, t = 1e-5) => a !== undefined && Math.abs(a - b) <= t

/** Alle Unterschiede zweier Werte als „Pfad: alt → neu"; Zahlen auf 10 nm gleich (KiCad speichert sechs Nachkommastellen) */
function diff(a: unknown, b: unknown, path = ''): string[] {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-5 ? [] : [`${path}: ${a} → ${b}`]
  if (a === b || (a ?? undefined) === (b ?? undefined)) return []
  if (a instanceof Uint8Array && b instanceof Uint8Array) return Buffer.from(a).equals(Buffer.from(b)) ? [] : [`${path}: Daten anders`]
  if (Array.isArray(a) && Array.isArray(b)) return a.length !== b.length ? [`${path}: ${a.length} → ${b.length} Einträge`] : a.flatMap((v, i) => diff(v, b[i], `${path}[${i}]`))
  if (a && b && typeof a === 'object' && typeof b === 'object') return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap(k => diff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], path ? `${path}.${k}` : k))
  return [`${path}: ${JSON.stringify(a)?.slice(0, 60)} → ${JSON.stringify(b)?.slice(0, 60)}`]
}
const head = (t: string) => num(child(parseSExpr(t)[0] as SExpr[], 'version')?.[1])

// ---------- Grammatik: KiCad lehnt eine Datei ab, sobald ein Wort darin steht, das die Fassung nicht kennt ----------
/** Erlaubte Unterpunkte je Element in Format 8; hinter dem Strich, was erst Format 9 kennt */
const GRAMMAR: Record<string, string> = Object.fromEntries(`
kicad_pcb: version generator generator_version general paper title_block layers setup property net footprint gr_line gr_arc gr_circle gr_rect gr_poly gr_curve gr_text segment arc via zone group | embedded_fonts embedded_files table
general: thickness legacy_teardrops
setup: stackup pad_to_mask_clearance solder_mask_min_width pad_to_paste_clearance pad_to_paste_clearance_ratio pcbplotparams | tenting
stackup: layer copper_finish dielectric_constraints
stackup/layer: type color thickness material epsilon_r loss_tangent
pcbplotparams: viasonmask
footprint: locked layer uuid at descr property attr clearance net_tie_pad_groups fp_text fp_line fp_arc fp_circle fp_poly pad zone model | embedded_files
property: at unlocked layer hide uuid effects render_cache
fp_text: at unlocked layer uuid effects render_cache
gr_text: locked at layer uuid effects render_cache
line: start end stroke layer uuid net
circle: center end stroke fill layer uuid net
poly: pts stroke fill layer uuid net width
arc shape: start mid end stroke layer uuid net
effects: font justify
font: face size line_spacing thickness bold italic
pad: at size drill layers remove_unused_layers keep_end_layers roundrect_rratio net property solder_mask_margin solder_paste_margin solder_paste_margin_ratio clearance zone_connect thermal_bridge_width thermal_gap options primitives uuid | padstack
drill: offset
options: clearance anchor
primitives: gr_poly
padstack: mode layer
padstack/layer: shape size offset roundrect_rratio options primitives
segment: start end width layer net uuid
arc: start mid end width layer net uuid
via: at size drill layers remove_unused_layers keep_end_layers net uuid | tenting
zone: net net_name layer layers uuid hatch priority attr connect_pads min_thickness filled_areas_thickness keepout fill polygon filled_polygon
fill: thermal_gap thermal_bridge_width island_removal_mode island_area_min
connect_pads: clearance
keepout: tracks vias pads copperpour footprints
attr: teardrop
teardrop: type
filled_polygon: layer pts
polygon: pts
pts: xy
offset: xyz
scale: xyz
rotate: xyz
model: hide offset scale rotate
embedded_files: file
file: name type data checksum
render_cache: polygon
stroke: width type
`.trim().split('\n').map(l => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1)] }))
/** Wörter der Datei, die KiCad an dieser Stelle nicht kennt; auch ein Element mit Unterpunkten, das hier fehlt */
function unknownWords(text: string, nine: boolean): string[] {
  const out = new Set<string>()
  const walk = (e: SExpr[], parent: string) => {
    const h = str(e[0]), shape = /^(gr|fp)_(line|circle|poly|arc)$/.exec(h)?.[2]
    if (parent === 'kicad_pcb' && h === 'layers') return
    const key = `${parent}/${h}` in GRAMMAR ? `${parent}/${h}` : shape ? (shape === 'arc' ? 'arc shape' : shape) : h, [old, late = ''] = (GRAMMAR[key] ?? '').split('|'), all = (nine ? old + ' ' + late : old).split(/\s+/)
    for (const c of e) if (Array.isArray(c)) { if (!all.includes(str(c[0]))) out.add(`${key} → ${str(c[0])}`); walk(c, h) }
  }
  walk(parseSExpr(text)[0] as SExpr[], '')
  return [...out]
}

// ---------- Platine mit allem ----------
const E = (size = 1, more = '', just = '') => `(effects (font (size ${size} ${size}) (thickness ${size * 0.15}) ${more}) ${just})`
const S = (w: number) => `(stroke (width ${w}) (type solid))`
const pts = (...p: number[][]) => `(pts ${p.map(([x, y]) => `(xy ${x} ${y})`).join(' ')})`
const sq = (x0: number, y0: number, x1: number, y1: number) => pts([x0, y0], [x1, y0], [x1, y1], [x0, y1])
const prop = (k: string, v: string, at: string, layer: string, more = '') => `(property "${k}" "${v}" (at ${at}) (layer "${layer}") ${more} ${E()})`
const RAW = Buffer.from('28b52ffd2008410000426f6172644c6162', 'hex').toString('base64')
const keep = (layers: string, bans: string, poly: string) => { const b = bans.split(' '); return `(zone (net 0) (net_name "") ${layers} (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no) (keepout ${['tracks', 'vias', 'pads', 'copperpour', 'footprints'].map(k => `(${k} ${b.includes(k) ? 'not_allowed' : 'allowed'})`).join(' ')}) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon ${poly}))` }
const L = [[-1, -0.5], [1, -0.5], [1, 0.5], [0.2, 0.5], [0.2, 1.5], [-1, 1.5]]

const U1 = `(footprint "Lib:Gemischt" (layer "F.Cu") (at 30 20 30) (descr "Teil mit allen Pads") ${prop('Reference', 'U1', '0 -4 30', 'F.SilkS')} ${prop('Value', 'MIX', '0 4 30', 'F.Fab')} ${prop('LCSC', 'C12345', '0 0 0', 'F.Fab', '(hide yes)')} ${prop('Hinweis', 'nur 5 V', '3 3 -60', 'F.SilkS')} (attr smd exclude_from_bom)
  (fp_text user "\${REFERENCE}" (at 0 0 30) (layer "F.Fab") ${E(0.5)}) (fp_text user "kopfüber" (at 2 2 210) (unlocked yes) (layer "F.SilkS") ${E(1, '(italic yes)', '(justify left bottom)')})
  (pad "1" smd rect (at -3 0 30) (size 1 2) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A") (solder_mask_margin 0.07) (solder_paste_margin -0.04) (solder_paste_margin_ratio -0.05))
  (pad "2" smd roundrect (at -1 0 75) (size 1 2) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.2) (net 2 "B") (clearance 0.4) (zone_connect 2))
  (pad "3" smd trapezoid (at 1 0 30) (size 2 1) (rect_delta 0.4 0) (layers "F.Cu" "F.Mask") (net 3 "GND") (thermal_bridge_width 0.6) (thermal_gap 0.35))
  (pad "4" smd roundrect (at 4 0 30) (size 2 1) (layers "F.Cu" "F.Mask") (roundrect_rratio 0.1) (chamfer_ratio 0.25) (chamfer top_left bottom_right) (net 3 "GND") (zone_connect 0))
  (pad "5" smd custom (at -3 4 30) (size 0.5 0.5) (layers "F.Cu" "F.Paste" "F.Mask") (net 1 "A") (options (clearance outline) (anchor circle)) (primitives (gr_poly ${pts(...L)} (width 0) (fill yes))))
  (pad "6" smd custom (at 1 4 30) (size 0.8 0.8) (layers "F.Cu" "F.Mask") (net 2 "B") (options (clearance outline) (anchor rect)) (primitives (gr_poly ${sq(1.5, -0.5, 2.5, 0.5)} (width 0) (fill yes))))
  (pad "" smd rect (at 6 4 30) (size 0.6 0.6) (layers "F.Paste"))
  (fp_line (start -4 -2) (end 4 -2) ${S(0.12)} (layer "F.SilkS")) (fp_arc (start -4 2) (mid -5 0) (end -4 -2) ${S(0.12)} (layer "F.SilkS")) (fp_circle (center -3.5 -2.5) (end -3.3 -2.5) ${S(0)} (fill solid) (layer "F.SilkS")) (fp_rect (start -5 -3) (end 5 3) ${S(0.05)} (fill none) (layer "F.CrtYd")) (fp_poly ${sq(-2, -1, 2, 1)} ${S(0.1)} (fill none) (layer "F.Fab")) (fp_line (start 0 6) (end 3 6) ${S(1)} (layers "F.Cu" "F.Mask") (solder_mask_margin 0.1))
  (fp_text_box "Kasten" (start 6 -4) (end 12 -1) (margins 0.5 0.5 0.5 0.5) (layer "F.Fab") (border yes) ${S(0.1)} ${E(0.8, '', '(justify left top)')})
  (dimension (type aligned) (layer "Dwgs.User") (pts (xy 25 30) (xy 35 30)) (height 3) (style (thickness 0.1) (arrow_length 1) (text_position_mode 0) (extension_height 0.5) (extension_offset 0.5)) (gr_text "10 mm" (at 30 31.5) (layer "Dwgs.User") ${E()}))
  ${keep('(layers "*.Cu")', 'tracks vias copperpour footprints', sq(28, 5, 34, 9))}
  (model "\${KICAD9_3DMODEL_DIR}/Teil.step" (offset (xyz 0.5 1 0.2)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90))))`
const J1 = `(footprint "Lib:Stecker" (layer "B.Cu") (at 60 20 90) ${prop('Reference', 'J1', '0 -4 90', 'B.SilkS').replace(E(), E(1, '', '(justify mirror)'))} ${prop('Value', 'Klemme', '0 4 90', 'B.Fab', '(hide yes)')} (attr through_hole dnp exclude_from_pos_files)
  (pad "1" thru_hole rect (at 0 0 90) (size 2 3) (drill 1.2 (offset 0 0.5)) (layers "*.Cu" "*.Mask") (net 1 "A"))
  (pad "2" thru_hole oval (at 4 0 90) (size 2 3) (drill oval 1 1.8) (layers "*.Cu" "*.Mask") (remove_unused_layers yes) (keep_end_layers yes) (net 2 "B"))
  (pad "3" thru_hole circle (at 8 0 90) (size 2 2) (drill 1) (layers "*.Cu" "*.Mask") (remove_unused_layers yes) (keep_end_layers no) (net 3 "GND"))
  (pad "" np_thru_hole circle (at 12 0) (size 3.2 3.2) (drill 3.2) (layers "*.Cu" "*.Mask")) (pad "" np_thru_hole circle (at 12 6) (size 5 5) (drill 3) (layers "*.Cu" "*.Mask"))
  (fp_line (start 0 0) (end 1 1) ${S(0.12)} (layer "B.SilkS")) (model "x.wrl" (hide yes) (offset (xyz 0 0 0)) (scale (xyz 0.4 0.4 0.4)) (rotate (xyz 0 0 0))))`
const VAL = prop('Value', '', '0 0', 'F.Fab', '(hide yes)')
const SMALL = `(footprint "" (layer "F.Cu") (at 80 60) ${VAL} (attr exclude_from_bom exclude_from_pos_files) (net_tie_pad_groups "1, 2") (pad "1" smd rect (at 0 0) (size 1 1) (layers "F.Cu") (net 1 "A")) (pad "2" smd rect (at 1 0) (size 1 1) (layers "F.Cu") (net 2 "B")))
  (footprint "Lib:Pruefpunkt" (layer "F.Cu") (at 85 60) ${prop('Reference', 'TP1', '0 0', 'F.SilkS', '(hide yes)')} ${VAL} (attr smd) (pad "1" smd circle (at 0 0) (size 1.5 1.5) (layers "F.Cu" "F.Mask") (property pad_prop_testpoint) (net 1 "A")))
  (footprint "Lib:Marke" (layer "F.Cu") (at 90 60) ${prop('Reference', 'FID1', '0 0', 'F.SilkS', '(hide yes)')} ${VAL} (attr smd) (pad "" smd circle (at 0 0) (size 1 1) (layers "F.Cu" "F.Mask") (property pad_prop_fiducial_glob) (solder_mask_margin 0.5) (clearance 0.6)))`
const pour = (net: number, name: string, layers: string, conn: string, fill: string, body: string, rank = 0) => `(zone (net ${net}) (net_name "${name}") ${layers} (hatch edge 0.5) ${rank ? `(priority ${rank})` : ''} (connect_pads ${conn} (clearance 0.25)) (min_thickness 0.2) (filled_areas_thickness no) (fill yes (thermal_gap 0.4) (thermal_bridge_width 0.45) ${fill}) ${body})`
const PLAIN = `${U1} ${J1} ${SMALL}
  (gr_line (start 5 0) (end 95 0) ${S(0.1)} (layer "Edge.Cuts")) (gr_arc (start 95 0) (mid 98.535534 1.464466) (end 100 5) ${S(0.1)} (layer "Edge.Cuts")) (gr_line (start 100 5) (end 100 80) ${S(0.1)} (layer "Edge.Cuts")) (gr_line (start 100 80) (end 0 80) ${S(0.1)} (layer "Edge.Cuts")) (gr_line (start 0 80) (end 0 5) ${S(0.1)} (layer "Edge.Cuts")) (gr_arc (start 0 5) (mid 1.464466 1.464466) (end 5 0) ${S(0.1)} (layer "Edge.Cuts")) (gr_circle (center 90 70) (end 92 70) ${S(0.1)} (fill none) (layer "Edge.Cuts"))
  (gr_rect (start 5 65) (end 15 75) ${S(0.2)} (fill none) (radius 1) (layer "F.SilkS")) (gr_poly ${sq(20, 65, 25, 70)} ${S(0)} (fill solid) (layer "B.SilkS")) (gr_curve (pts (xy 30 65) (xy 32 60) (xy 34 70) (xy 36 65)) ${S(0.15)} (layer "F.SilkS")) (gr_line (start 5 60) (end 9 60) ${S(0.1)} (layer "User.3"))
  (gr_line (start 5 50) (end 15 50) ${S(0.5)} (layer "F.Cu") (net 1)) (gr_poly ${sq(5, 52, 10, 56)} ${S(0)} (fill solid) (layer "F.Cu") (net 3)) (gr_poly ${sq(12, 52, 14, 56)} ${S(0)} (fill solid) (layer "B.Cu")) (gr_line (start 5 58) (end 9 58) ${S(1)} (layer "F.Mask"))
  (gr_text "Zeile 1\\nZeile 2" (at 50 70) (layer "F.SilkS") ${E(2)}) (gr_text "Unten" (at 60 70 90) (layer "B.SilkS") ${E(1.5, '', '(justify left mirror)')}) (gr_text "NEGATIV" (at 70 70) (layer "F.SilkS" knockout) ${E(1.5, '', '(justify right top)')}) (gr_text "Cu ~{RST} 5\\"" (at 50 75) (layer "F.Cu") ${E(1, '(italic yes)')}) (gr_text "schmal" (at 60 75) (layer "F.SilkS") (effects (font (size 2 1) (thickness 0.2) (line_spacing 1.2))))
  (gr_text "O" (at 71 76 90) (layer "F.SilkS") (effects (font (face "Arial") (size 2 2) (thickness 0.3))) (render_cache "O" 90 (polygon (pts (xy 70 77) (xy 70 75) (xy 72 75) (xy 72 77)) (pts (xy 70.5 76.5) (xy 70.5 75.5) (xy 71.5 75.5) (xy 71.5 76.5)))))
  (segment (start 10 10) (end 20 10) (width 0.3) (layer "F.Cu") (net 1)) (arc (start 20 10) (mid 22.12132 10.87868) (end 23 13) (width 0.3) (layer "In1.Cu") (net 1)) (segment (start 60 20) (end 60 30) (width 0.3) (layer "In1.Cu") (net 1)) (segment (start 60 16) (end 70 16) (width 0.3) (layer "In2.Cu") (net 2)) (segment (start 1 1) (end 2 2) (width 0.3) (layer "B.Cu"))
  (via (at 20 10) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (net 1)) (via blind (at 25 10) (size 0.5) (drill 0.2) (layers "F.Cu" "In1.Cu") (net 1)) (via blind (at 27 10) (size 0.5) (drill 0.2) (layers "In1.Cu" "In2.Cu") (net 2)) (via (at 40 10) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") (remove_unused_layers yes) (keep_end_layers yes) (net 2))
  ${pour(3, 'GND', '(layers "F.Cu" "B.Cu")', '', '(island_removal_mode 1)', `(polygon ${sq(40, 40, 70, 60)}) (polygon ${sq(50, 45, 60, 55)}) (filled_polygon (layer "F.Cu") ${pts([40, 40], [70, 40], [70, 60], [40, 60], [40, 45], [50, 45], [50, 55], [60, 55], [60, 45], [50, 45], [40, 45])}) (filled_polygon (layer "B.Cu") ${sq(40, 40, 49, 60)}) (filled_polygon (layer "B.Cu") ${sq(61, 40, 70, 60)})`, 3)}
  ${pour(2, 'B', '(layer "In2.Cu")', 'thru_hole_only', '(island_removal_mode 2) (island_area_min 4)', `(polygon ${sq(5, 20, 20, 35)}) (filled_polygon (layer "In2.Cu") ${sq(5, 20, 20, 35)})`)} ${pour(1, 'A', '(layer "In1.Cu")', 'no', '', `(polygon ${sq(5, 20, 20, 35)})`, 1)} ${pour(1, 'A', '(layer "F.Cu")', 'yes', '', `(polygon ${sq(5, 20, 20, 35)}) (filled_polygon (layer "F.Cu") ${sq(5, 20, 20, 35)})`, 2)}
  (zone (net 1) (net_name "A") (layer "F.Cu") (hatch edge 0.5) (attr (teardrop (type padvia))) (connect_pads yes (clearance 0)) (min_thickness 0.0254) (filled_areas_thickness no) (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 1)) (polygon ${sq(19, 9.8, 20, 10.2)}) (filled_polygon (layer "F.Cu") ${sq(19, 9.8, 20, 10.2)}))
  ${keep('(layers "*.Cu")', 'copperpour', sq(72, 40, 76, 44))} ${keep('(layer "B.Cu")', 'tracks pads', sq(72, 46, 76, 50))}`
const STACK = `(stackup (layer "F.SilkS" (type "Top Silk Screen")) (layer "F.Mask" (type "Top Solder Mask") (color "Black") (thickness 0.01)) (layer "F.Cu" (type "copper") (thickness 0.035)) (layer "dielectric 1" (type "prepreg") (thickness 0.18) (material "2116") (epsilon_r 4.2) (loss_tangent 0.02)) (layer "In1.Cu" (type "copper") (thickness 0.03)) (layer "dielectric 2" (type "core") (thickness 1.1) (material "FR4") (epsilon_r 4.6) (loss_tangent 0.02)) (layer "In2.Cu" (type "copper") (thickness 0.03)) (layer "dielectric 3" (type "prepreg") (thickness 0.18) (material "2116") (epsilon_r 4.2) (loss_tangent 0.02)) (layer "B.Cu" (type "copper") (thickness 0.035)) (layer "B.Mask" (type "Bottom Solder Mask") (color "Black") (thickness 0.01)) (copper_finish "ENIG") (dielectric_constraints no))`
const wrap = (v: number, setup: string, body: string) => `(kicad_pcb (version ${v}) (generator "test") (general (thickness 1.59)) (paper "A4") (layers (0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (44 "Edge.Cuts" user)) (setup ${STACK} (pad_to_mask_clearance 0.05) ${setup}) (property "KUNDE" "Muster GmbH") (net 0 "") (net 1 "A") (net 2 "B") (net 3 "GND") ${body})`
const PRO = JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0.1, min_track_width: 0.15, min_via_diameter: 0.4, min_through_hole_diameter: 0.2, min_copper_edge_clearance: 0.3, min_via_annular_width: 0.1, min_hole_to_hole: 0.25, min_hole_clearance: 0.2 } } }, net_settings: { meta: { version: 4 }, classes: [{ name: 'Default', priority: 2147483647, clearance: 0.2, track_width: 0.25, via_diameter: 0.8, via_drill: 0.4, diff_pair_width: 0.2, diff_pair_gap: 0.25 }, { name: 'Strom', priority: 0, clearance: 0.5, track_width: 1, via_diameter: 1.2, via_drill: 0.6, diff_pair_width: 0.2, diff_pair_gap: 0.25, pcb_color: 'rgb(200, 52, 52)' }], netclass_patterns: [{ pattern: 'A', netclass: 'Strom' }] } })

/** Ein Rundlauf mit Projektdatei, sofern die Platine Regeln hat; Unterschiede in den Hinweisen und in der Herkunft zählen nicht */
function trip(a: Board, title: string): { b: Board; text: string } {
  const text = exportKicadPcb(a), b = importKicadPcb(text, a.name, a.rules ? { project: exportKicadProject(a) } : {})
  const { warnings: _w, source: _s, ...x } = a, { warnings: _v, source: _q, ...y } = b, bad = diff(x, y)
  ok(!bad.length, `${title}: gelesen, geschrieben, gelesen – ${bad.length ? bad.length + ' Unterschiede: ' + bad.slice(0, 6).join(' | ') : 'gleich'}`)
  ok(exportKicadPcb(b) === text, 'zweites Schreiben ergibt denselben Text')
  ok(!b.warnings.some(w => !a.warnings.includes(w)), `keine neuen Hinweise${b.warnings.filter(w => !a.warnings.includes(w)).map(w => ': ' + w.slice(0, 80)).join('')}`)
  const words = unknownWords(text, head(text) > 20240200)
  ok(!words.length, `nur Wörter, die KiCad ${head(text) > 20240200 ? 9 : 8} an ihrer Stelle kennt${words.length ? ': ' + words.join(', ') : ''}`)
  return { b, text }
}

console.log('Platine mit allen Eigenheiten (Format 8)')
const a8 = importKicadPcb(wrap(20240108, '', PLAIN), 'Alles', { project: PRO })
{
  // die Vorlage enthält wirklich, was geprüft werden soll
  const p = a8.footprints.flatMap(f => f.pads), kinds = [p.some(x => x.poly), p.some(x => x.drill?.off), p.some(x => x.drill?.w), p.some(x => x.bare), p.some(x => x.join?.gap), p.some(x => x.type === 'np_thru'), a8.vias.some(v => v.span), a8.vias.some(v => v.bare), a8.zones.some(z => z.tear), (a8.pours ?? []).some(q => q.connectSmd), (a8.pours ?? []).some(q => q.islandMin), a8.texts.some(t => t.glyphs), a8.texts.some(t => t.knockout !== undefined), a8.texts.some(t => t.pitch), a8.tracks.some(t => t.m), a8.outline.length === 2, a8.footprints.some(f => f.netTie), a8.footprints.some(f => f.role === 'test'), a8.footprints.some(f => f.role === 'fiducial'), a8.pourCutouts?.some(c => c.part === 'U1'), a8.rules?.classes.length === 1]
  ok(kinds.every(Boolean), `Vorlage vollständig (${kinds.filter(Boolean).length} von ${kinds.length})`)
  const { text } = trip(a8, 'alles')
  ok(head(text) === 20240108, 'bleibt im Format von KiCad 8')
  const root = parseSExpr(text)[0] as SExpr[], u1 = children(root, 'footprint').find(f => str(f[1]) === 'Lib:Gemischt')!
  ok(children(u1, 'zone').length === 1 && children(root, 'zone').filter(z => child(z, 'keepout')).length === 2, 'die Sperrfläche des Bauteils steht im Bauteil')
  ok(children(children(root, 'zone')[0], 'polygon').length === 2, 'Aussparung einer Fläche ist ein eigenes Vieleck')
  const r = exportKicadReport(a8, true)
  ok(!r.missing.length, `Bericht: nichts fehlt${r.missing.length ? ' – ' + r.missing.join(' | ') : ''}`)
}

console.log('Format 9, wenn Format 8 nicht reicht')
{
  const v8 = (extra: string, setup = '') => head(exportKicadPcb(importKicadPcb(wrap(20241229, setup, PLAIN + extra), 'x')))
  const open = (own: string) => `(via (at 45 10) (size 0.8) (drill 0.4) (layers "F.Cu" "B.Cu") ${own} (net 1))`
  ok(v8('') === 20240108 && v8('', '(tenting none)') === 20240108, 'alle Vias abgedeckt oder alle offen: Format 8')
  const all = exportKicadPcb(importKicadPcb(wrap(20241229, '(tenting none)', PLAIN), 'x'))
  ok(/\(viasonmask yes\)/.test(all) && importKicadPcb(all).vias.every(v => v.tentTop === false && v.tentBottom === false), 'alle offen: der Haken bei den Fertigungsdaten')
  ok(v8(open('(tenting front)'), '(tenting none)') === 20241229, 'einzelne Vias offen: Format 9')
  const st = '(footprint "Lib:Stapel" (layer "F.Cu") (at 80 20 45) (property "Reference" "X1" (at 0 0) (layer "F.SilkS") (hide yes) ' + E() + ') ' + VAL + ' (attr through_hole) (pad "1" thru_hole circle (at 0 0 45) (size 2 2) (drill 0.8) (layers "*.Cu" "*.Mask") (net 1 "A") (padstack (mode front_inner_back) (layer "Inner" (shape circle) (size 1.4 1.4)) (layer "B.Cu" (shape rect) (size 1.8 1.8)))) (pad "2" thru_hole roundrect (at 5 0 45) (size 3 3) (drill 0.8 (offset 0.3 0)) (layers "*.Cu" "*.Mask") (roundrect_rratio 0.2) (net 2 "B") (padstack (mode custom) (layer "In1.Cu" (shape circle) (size 1.2 1.2)) (layer "In2.Cu" (shape circle) (size 1.6 1.6)) (layer "B.Cu" (shape rect) (size 2 2)))))'
  const s = importKicadPcb(wrap(20241229, '(tenting front back)', PLAIN + st), 'x'), x1 = s.footprints.find(f => f.ref === 'X1')!
  ok(x1.pads.length > 4, `Pads mit eigener Form je Lage: hier ${x1.pads.length} Pads`)
  const t = trip(s, 'Pads mit Form je Lage'), pads = children(children(parseSExpr(t.text)[0] as SExpr[], 'footprint').find(f => str(f[1]) === 'Lib:Stapel')!, 'pad')
  ok(head(t.text) === 20241229 && pads.length === 2 && pads.every(p => child(p, 'padstack')), `in KiCad wieder zwei Pads (${pads.length})`)
  const e = importKicadPcb(wrap(20241229, '(tenting none)', PLAIN.replace('${KICAD9_3DMODEL_DIR}/Teil.step', 'kicad-embed://teil.step') + open('(tenting back)') + `(embedded_fonts no) (embedded_files (file (name "teil.step") (type model) (data |${RAW}|) (checksum "0123456789ABCDEF")))`), 'x')
  ok(e.models3d?.length === 1 && !!e.stepData && Buffer.from(e.stepData[e.models3d[0].key]).toString('base64') === RAW, 'eingebettetes Modell gelesen')
  const { text } = trip(e, 'eingebettetes 3D-Modell, einzelne offene Vias'), f = child(child(parseSExpr(text)[0] as SExpr[], 'embedded_files')!, 'file')!
  ok(['via → tenting', 'setup → tenting', 'kicad_pcb → embedded_files'].every(w => unknownWords(text, false).includes(w)), 'die Prüfung der Wörter schlägt an, wo Format 8 nicht reicht')
  ok(str(child(f, 'checksum')?.[1]) === '0123456789ABCDEF' && (child(f, 'data') ?? []).slice(1).join('').replace(/\|/g, '') === RAW, 'Daten und Prüfsumme unverändert zurück')
  ok(/Format KiCad 9, weil einzelne Vias vom Lötstopp frei sind und die Datei eigene 3D-Modelle enthält/.test(exportKicadReport(e).written.join(' ')), 'der Bericht nennt den Grund')
}

// ---------- Was es nur in BoardLab, Altium oder EasyEDA gibt ----------
const pad = (o: Partial<Pad> & { at: Vec2 }): Pad => ({ num: '1', type: 'smd', shape: 'rect', local: { x: 0, y: 0 }, rot: 0, size: { x: 2, y: 2 }, rratio: 0.25, layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 1, ...o })
const fp = (ref: string, x: number, y: number, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: ref, lib: 'Eigen:Teil', at: { x, y }, rot: 0, side: 'top', pads: pads.map(p => ({ ...p, local: { x: p.at.x - x, y: p.at.y - y } })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o })
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const plain = (o: Partial<Board> = {}): Board => ({ name: 'Eigen', source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, outline: [box(0, 0, 50, 40)], bbox: { minX: 0, minY: 0, maxX: 50, maxY: 40 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [], nets: ['', 'GND', 'VCC'], warnings: [], ...o })
const back = (a: Board) => importKicadPcb(exportKicadPcb(a), a.name, { project: exportKicadProject(a) })

console.log('Aus anderen Quellen')
{
  // Altium zählt den Rang rückwärts: In KiCad wäre −3 eine riesige Zahl und die Reihenfolge verdreht
  const P = (priority: number, net: number) => ({ layer: 'F.Cu', net, outline: box(5, 5, 20, 20), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief' as const, thermalGap: 0.3, spokeWidth: 0.4, removeIslands: true, priority })
  const b = back(plain({ pours: [P(-3, 1), P(-1, 2), P(-12.5, 1)] }))
  ok(b.pours!.map(p => p.priority).join() === '1,2,0', `Rang ab null, Reihenfolge bleibt: −3, −1, −12,5 → ${b.pours!.map(p => p.priority).join(', ')}`)
  ok(!/priority -/.test(exportKicadPcb(plain({ pours: [P(-3, 1)] }))), 'nie negativ')
}
{
  // Klemme mit großer Bohrung voll angebunden, SMD-Pads anders als Durchsteckpads
  const thru = pad({ at: { x: 10, y: 10 }, type: 'thru', shape: 'circle', size: { x: 3, y: 3 }, drill: { d: 1.5 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] }), small = pad({ at: { x: 16, y: 10 }, type: 'thru', shape: 'circle', drill: { d: 0.8 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], num: '2' }), smd = pad({ at: { x: 22, y: 10 }, num: '3' })
  const pour = { layer: 'F.Cu', net: 1, outline: box(5, 5, 30, 20), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief' as const, thermalGap: 0.5, spokeWidth: 0.5, removeIslands: false, priority: 0 }
  const A = refillZones(plain({ footprints: [fp('X1', 10, 10, [thru, small, smd], { tht: true })], pours: [{ ...pour, solidDrill: 1.3 }] })).board, B = back(A)
  ok(B.footprints[0].pads.map(p => p.join?.how ?? '–').join() === 'solid,–,–', `„ab 1,3 mm Bohrung voll anbinden" steht am Pad (${B.footprints[0].pads.map(p => p.join?.how ?? '–').join()})`)
  const area = (b: Board) => refillZones(b).board.zones.reduce((s, z) => s + z.polys.reduce((q, p, i) => q + Math.abs(polyArea(p)) - (z.holes?.[i] ?? []).reduce((h, l) => h + Math.abs(polyArea(l)), 0), 0), 0)
  ok(near(area(A), area(B), 0.02), `neu gefüllt ergibt dieselbe Fläche (${area(A).toFixed(3)} / ${area(B).toFixed(3)} mm²)`)
  const C = back(plain({ footprints: A.footprints, pours: [{ ...pour, connect: 'solid', connectSmd: 'relief' }] }))
  ok(C.pours![0].connect === 'solid' && C.footprints[0].pads.map(p => p.join?.how ?? '–').join() === '–,–,relief', 'Fläche voll, SMD mit Wärmefalle: steht am SMD-Pad')
}
{
  // Abstände: „mindestens" zählt in KiCad nur über der Netzklasse, sonst würde er sie ersetzen
  const f = fp('U1', 10, 10, [pad({ at: { x: 10, y: 10 }, clearance: 0.6 }), pad({ at: { x: 15, y: 10 }, clearance: 0.1 }), pad({ at: { x: 20, y: 10 }, clearance: 0.1, clearanceOnly: true })]), g = fp('U2', 10, 25, [pad({ at: { x: 10, y: 25 } })])
  const b = back(plain({ footprints: [f, g], rules: { fab: 'jlc-2l-1oz', clearance: 0.2, trackWidth: 0.15, viaDrill: 0.3, viaDia: 0.6, edge: 0.3, classes: [], partClearance: { U2: 0.12 } } }))
  ok(b.footprints[0].pads.map(p => p.clearance ?? '–').join() === '0.6,–,0.1' && b.footprints[1].pads[0].clearance === 0.12, `Abstand am Pad: ${b.footprints[0].pads.map(p => p.clearance ?? '–').join(' / ')}, am Bauteil ${b.footprints[1].pads[0].clearance}`)
}
{
  // Lagen ohne Gegenstück kommen auf Benutzerlagen und wieder zurück
  const line = (layer: string, x: number) => ({ layer, shape: { t: 'line' as const, a: { x, y: 1 }, b: { x, y: 5 }, w: 0.1 } })
  const a = plain({ graphics: [line('Mech1', 1), line('Keepout', 2), line('F.SilkS', 3), line('User.1', 4)], footprints: [fp('M1', 10, 10, [pad({ at: { x: 10, y: 10 } })], { graphics: [line('Mech13', 11)] })] }), text = exportKicadPcb(a), b = back(a), names = b.graphics.filter(g => g.layer !== 'Edge.Cuts').map(g => g.layer).join()
  ok(names === 'Mech1,Keepout,F.SilkS,User.1' && b.footprints[0].graphics[0].layer === 'Mech13', `Mechanik-Lagen kommen zurück (${names}, ${b.footprints[0].graphics[0].layer})`)
  ok(/"User\.2" user "Keepout"/.test(text) && exportKicadReport(a).approximated.some(t => /Mech1 → User/.test(t)) && !exportKicadReport(a).missing.some(t => /Lagen/.test(t)), 'in KiCad tragen die Benutzerlagen ihren Namen, der Bericht nennt sie')
  const many = plain({ graphics: Array.from({ length: 12 }, (_, i) => line(`Mech${i + 1}`, i)) })
  ok(exportKicadReport(many).missing.some(t => /Mech10, Mech11, Mech12/.test(t)), 'mehr als neun: der Rest wird als fehlend genannt')
}
{
  // Text in der BoardLab-Schrift: gleiche Lage, gleiche Zeilenlänge; zu dicker Strich wird begrenzt, die Lage bleibt
  const T = (o: Partial<TextItem>): TextItem => ({ layer: 'F.SilkS', text: 'BoardLab 230V', at: { x: 10, y: 10 }, rot: 0, size: 1.5, thickness: 0.2, mirror: false, justify: 'left', vAlign: 'middle', ...o })
  const span = (t: TextItem) => { const x = textStrokes(t).lines.flat().map(p => p.x); return [Math.min(...x), Math.max(...x)] }, a = plain({ texts: [T({}), T({ at: { x: 10, y: 20 }, thickness: 0.6, wscale: 1 })] }), b = back(a)
  ok(b.texts.every((t, i) => near(t.at.x, a.texts[i].at.x) && near(t.at.y, a.texts[i].at.y)), 'Bezugspunkt bleibt, auch wenn KiCad den Strich dünner zeichnet')
  // KiCads Schrift hat links und rechts etwas Luft: Der Text darf nie breiter werden als hier, und nur wenig schmaler
  const fits = ['BoardLab 230V', 'R1', 'iiii', 'MMMM', '1', 'L N PE'].map(text => { const t = T({ text }), [x0, x1] = span(t), [y0, y1] = span(back(plain({ texts: [t] })).texts[0]); return { text, ok: y0 > x0 - 0.01 && y1 < x1 + 0.01 && y1 - y0 > 0.8 * (x1 - x0) - 0.1, was: `${(x1 - x0).toFixed(1)}→${(y1 - y0).toFixed(1)}` } })
  ok(fits.every(f => f.ok) && near(b.texts[1].thickness, 0.375), `Zeilen passen an ihre Stelle (${fits.map(f => `${f.text} ${f.was}`).join(', ')} mm), Strich 0,6 → ${b.texts[1].thickness} mm`)
}
{
  // Lagenaufbau, den BoardLab nur angenommen hat, darf nicht als Angabe zurückkommen
  ok(back(plain()).stackup === undefined && back(plain({ stackup: { id: 'fr4-2l' } })).stackup !== undefined, 'angenommener Lagenaufbau bleibt angenommen, ein gewählter bleibt gewählt')
  ok(back(plain()).maskExpansion === 0.05, 'ohne Angabe schreibt BoardLab die Lötstopp-Aufweitung, mit der es rechnet')
  const one = plain({ copperLayers: ['F.Cu'], copperThickness: { 'F.Cu': 0.035 }, footprints: [fp('X1', 10, 10, [pad({ at: { x: 10, y: 10 } })])] }), b = back(one)
  ok(b.copperLayers.join() === 'F.Cu,B.Cu' && b.footprints[0].pads[0].layers.join() === 'F.Cu,F.Paste,F.Mask' && exportKicadReport(one).approximated.some(t => /leere Lage B\.Cu/.test(t)), 'einlagige Platine: KiCad verlangt zwei Lagen, die zweite bleibt leer')
  const three = plain({ copperLayers: ['F.Cu', 'In1.Cu', 'B.Cu'] })
  ok(back(three).copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu', 'drei Lagen: eine leere Innenlage dazu')
}
{
  // Kupfer ohne Netz bleibt festes Kupfer; Felder „Value" und „Reference" aus anderen Programmen
  const a = plain({ zones: [{ layer: 'F.Cu', net: 0, polys: [box(5, 5, 8, 8)], filled: true }, { layer: 'B.Cu', net: 1, polys: [box(5, 5, 15, 15)], holes: [[box(8, 8, 10, 10)]], filled: true }], footprints: [fp('C1', 30, 30, [pad({ at: { x: 30, y: 30 } })], { value: 'T491C107', lib: '', props: { Value: '100uF', MPN: 'T491C107K010AT' } })] }), b = back(a)
  ok(!b.pours && b.graphics.some(g => g.layer === 'F.Cu' && g.shape.t === 'poly' && g.shape.fill) && b.zones.length === 1 && near(Math.abs(polyArea(b.zones[0].polys[0])), 96), 'Kupferform ohne Netz wird keine Kupferfläche, die mit Netz behält ihr Loch')
  const own = back({ ...a, source: 'altium' }).footprints[0]
  ok(own.value === 'T491C107' && own.props.Wert === '100uF' && own.props.MPN === 'T491C107K010AT' && own.lib === '' && b.footprints[0].props.Wert === undefined, `Altium-Parameter „Value" mit anderem Inhalt geht nicht verloren (${JSON.stringify(own.props)})`)
}
{
  // Fläche mit vielen Löchern: KiCad speichert sie als einen Linienzug mit Schlitzen. Kein Schlitz darf durch ein anderes Loch
  // oder über die Einbuchtung laufen, und innen und außen müssen dieselben bleiben
  const outer: Vec2[] = [[0, 0], [40, 0], [40, 30], [22, 30], [22, 8], [18, 8], [18, 30], [0, 30]].map(([x, y]) => ({ x, y })), circle = (x: number, y: number, r: number): Vec2[] => Array.from({ length: 12 }, (_, i) => ({ x: x + r * Math.cos(i * Math.PI / 6), y: y + r * Math.sin(i * Math.PI / 6) }))
  const holes = [[4, 4, 1.5], [9, 4, 1.5], [14, 4, 1.5], [20, 4, 1.5], [26, 4, 1.5], [31, 4, 1.5], [36, 4, 1.5], [36, 12, 2], [31, 12, 1], [26, 12, 2], [26, 20, 2], [4, 20, 3], [11, 20, 2], [11, 12, 2]].map(([x, y, r]) => circle(x, y, r))
  const a = plain({ zones: [{ layer: 'F.Cu', net: 1, polys: [outer], holes: [holes], filled: true }] }), z = back(a).zones[0], l = z.polys[0]
  const side = (p: Vec2, q: Vec2, r: Vec2) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x), cross = (p: Vec2, q: Vec2, r: Vec2, s: Vec2) => side(p, q, r) * side(p, q, s) < -1e-9 && side(r, s, p) * side(r, s, q) < -1e-9
  let hits = 0; for (let i = 0; i < l.length; i++) for (let k = i + 1; k < l.length; k++) if (cross(l[i], l[(i + 1) % l.length], l[k], l[(k + 1) % l.length])) hits++
  let wrong = 0, seen = 0; for (let x = 0.13; x < 40; x += 0.37) for (let y = 0.11; y < 30; y += 0.41) { seen++; if (pointInPoly(x, y, l) !== (pointInPoly(x, y, outer) && !holes.some(h => pointInPoly(x, y, h)))) wrong++ }
  ok(!hits && !wrong && l.length >= outer.length + 14 * 12, `Fläche mit 14 Löchern als ein Linienzug: ${hits} Überschneidungen, ${wrong} von ${seen} Stichproben falsch`)
}
{
  // Loch ohne Hülse: Kupfer drumherum nur, wenn es hier als eigenes Pad steht – KiCad macht sonst aus der Pad-Größe einen Ring
  const hole = (x: number, o: Partial<Pad> = {}) => pad({ at: { x, y: 10 }, num: '', net: 0, type: 'np_thru', shape: 'circle', size: { x: 2, y: 2 }, drill: { d: 1.8 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], ...o }), ring = pad({ at: { x: 20, y: 10 }, num: '', net: 0, type: 'connect', shape: 'circle', size: { x: 2, y: 2 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] })
  const b = back(plain({ footprints: [fp('H1', 10, 10, [hole(10), hole(20), ring, hole(30, { shape: 'oval', size: { x: 2, y: 3 }, drill: { d: 1.8, w: 2.8 } })])] })), p = b.footprints[0].pads
  ok(p.map(q => q.type).join() === 'np_thru,np_thru,connect,np_thru' && near(p[0].size.x, 1.8) && near(p[1].size.x, 2) && near(p[3].size.y, 2.8), `Loch ohne Kupfer bleibt ohne, das mit Ring behält ihn (${p.map(q => q.type).join(', ')})`)
  ok(near(p[0].size.x + 2 * p[0].maskGrow!, 2 + 2 * 0.05) && near(p[3].size.x + 2 * p[3].maskGrow!, 2.1), 'die Öffnung im Lötstopp bleibt gleich groß')
}
{
  // gedrehte, gespiegelte, verschobene Bauteile: Umriss jedes Pads liegt nach dem Rundlauf an derselben Stelle
  const far = a8.footprints.flatMap((f, i) => f.pads.map((p, k) => { const q = back(a8).footprints[i].pads[k], A = padOutline(p), B = padOutline(q), c = drillPos(p), d = drillPos(q); return Math.max(Math.hypot(c.x - d.x, c.y - d.y), ...A.map((v, j) => Math.hypot(v.x - B[j].x, v.y - B[j].y))) }))
  ok(Math.max(...far) < 1e-5, `größte Abweichung eines Pad-Umrisses ${(Math.max(...far) * 1e6).toFixed(1)} nm`)
}

{ // Sperren: in beide Richtungen, auch in der alten Schreibweise; ein Text, der selbst „locked" heißt, ist nicht gesperrt
  const file = (lock: string) => `(kicad_pcb (version 20240108) (generator t) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (44 "Edge.Cuts" user)) (net 0 "") (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
    (footprint "locked" ${lock} (layer "F.Cu") (at 10 10) (property "Reference" "J1" (at 0 0) (layer "F.SilkS") ${E()})) (footprint "locked" (layer "F.Cu") (at 20 10) (property "Reference" "J2" (at 0 0) (layer "F.SilkS") ${E()}))
    (gr_text "locked" (at 5 5) (layer "F.SilkS") ${E()}) (gr_text "fest" ${lock} (at 5 9) (layer "F.SilkS") ${E()}))`
  const state = (b: Board) => [...b.footprints, ...b.texts].map(x => !!x.locked).join()
  for (const l of ['(locked yes)', 'locked']) { const b = importKicadPcb(file(l), 'x'); ok(state(b) === 'true,false,false,true', `Sperre „${l}" gelesen: ${state(b)}`); ok(state(importKicadPcb(exportKicadPcb(b), 'x')) === state(b) && !unknownWords(exportKicadPcb(b), false).length, 'und wieder ausgegeben') }
  const b = importKicadPcb(file('(locked no)'), 'x'); ok(state(b) === 'false,false,false,false' && !/locked yes/.test(exportKicadPcb(b)), '„(locked no)" sperrt nicht')
  b.footprints[0].texts[0].locked = true; ok(exportKicadReport(b).missing.some(t => /Sperre an 1 Beschriftung/.test(t)), 'gesperrte Beschriftung am Bauteil: der Bericht nennt sie')
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
