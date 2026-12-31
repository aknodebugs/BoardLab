// Schreibt das Board-Modell als KiCad-Platine (.kicad_pcb). Format KiCad 8, das auch neuere Fassungen lesen; Format KiCad 9
// nur, wenn die Platine etwas enthält, das KiCad 8 nicht speichern kann (Lötstopp je Via, Pads je Lage verschieden geformt,
// eingebettete 3D-Modelle). Entwurfsregeln und Netzklassen gehören in die Projektdatei daneben (exportProject.ts).
// Gegenstück zu importPcb.ts: lesen → schreiben → lesen ergibt dieselbe Platine (Rundlauf-Tests tests/kicadRoundtrip.ts und
// tests/kicad-export.ts). Was KiCad nicht abbilden kann, steht im Bericht (übernommen / angenähert / fehlt).
import { isBanned, type Ban, type Board, type Cutout, type Footprint, type Pad, type Shape, type TextItem, type Vec2, type Zone } from '../model'
import { chainLoops, distToLoop, drillPos, keyhole, padOutline, pointInPoly, rotate, splitKeyhole } from '../geom'
import { stackupOf } from '../stackup'
import { netRules, rulesOf } from '../rules'
import { textWidthUnits } from '../export/strokeFont'
import { EMBED } from './pcbModels'
import { ASSUMED } from './pcbRules'
import { kicadProjectReport } from './exportProject'
import { anchorShift, PITCH } from './pcbShapes'

export interface KicadExportReport { written: string[]; approximated: string[]; missing: string[] }

/** Nicht-Kupferlagen: Nummer in KiCad 8, Name, Klarname */
const USER_LAYERS: [number, string, string][] = [
  [32, 'B.Adhes', 'B.Adhesive'], [33, 'F.Adhes', 'F.Adhesive'], [34, 'B.Paste', ''], [35, 'F.Paste', ''],
  [36, 'B.SilkS', 'B.Silkscreen'], [37, 'F.SilkS', 'F.Silkscreen'], [38, 'B.Mask', ''], [39, 'F.Mask', ''],
  [40, 'Dwgs.User', 'User.Drawings'], [41, 'Cmts.User', 'User.Comments'], [42, 'Eco1.User', 'User.Eco1'], [43, 'Eco2.User', 'User.Eco2'],
  [44, 'Edge.Cuts', ''], [45, 'Margin', ''], [46, 'B.CrtYd', 'B.Courtyard'], [47, 'F.CrtYd', 'F.Courtyard'], [48, 'B.Fab', ''], [49, 'F.Fab', ''],
  ...Array.from({ length: 9 }, (_, i): [number, string, string] => [50 + i, `User.${i + 1}`, ''])
]
const USER_NAMES = new Set(USER_LAYERS.map(l => l[1]))
/** Seit KiCad 9: Vorderseite, Rückseite im Wechsel */
const NUM9: Record<string, number> = Object.fromEntries(['F.Mask', 'B.Mask', 'F.SilkS', 'B.SilkS', 'F.Adhes', 'B.Adhes', 'F.Paste', 'B.Paste', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts', 'Margin', 'B.CrtYd', 'F.CrtYd', 'B.Fab', 'F.Fab', '', ...Array.from({ length: 9 }, (_, i) => `User.${i + 1}`)].map((l, i) => [l, 2 * i + 1]))
const COLOR: Record<string, string> = { green: 'Green', blue: 'Blue', red: 'Red', black: 'Black', white: 'White', yellow: 'Yellow', purple: 'Purple' }

/** Zahl ohne überflüssige Nullen, höchstens 6 Nachkommastellen, nie „-0". */
const n = (v: number): string => {
  if (!Number.isFinite(v)) return '0'
  const s = (Math.round(v * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, '')
  return s === '-0' ? '0' : s
}
const q = (s: string) => '"' + s.replace(/\r\n?/g, '\n').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"'
const xy = (p: Vec2) => `${n(p.x)} ${n(p.y)}`
const sameLoop = (a: Vec2[], b: Vec2[]) => a.length === b.length && a.every((p, i) => Math.abs(p.x - b[i].x) < 1e-6 && Math.abs(p.y - b[i].y) < 1e-6)
const cuNum = (l: string) => l === 'F.Cu' ? 0 : l === 'B.Cu' ? 31 : Number(l.replace(/\D/g, '')) || 0
/** Lötstopp-Aufweitung, mit der BoardLab rechnet, wenn die Platine keine nennt */
const MASK_STD = 0.05

/**
 * Text, wie KiCad ihn zeichnet: Der Strich ist dort höchstens ein Viertel der Schrift breit. Texte in der BoardLab-Schrift mit
 * fester Zeichenbreite (5,4 je 6 Höhe, die letzte ohne Zwischenraum) bekommen die Breite, mit der die Zeile gleich lang bleibt.
 */
function drawn(t: TextItem): TextItem {
  let wscale = t.wscale
  if (wscale === undefined) {
    const row = t.text.replace(/[~^_]\{([^}]*)\}/g, '$1').split('\n').reduce((a, b) => [...b].length > [...a].length ? b : a, ''), own = textWidthUnits(row)
    wscale = own > 0 ? +((5.4 * [...row].length - 1.4) / 6 / own).toFixed(3) : 1
  }
  return { ...t, wscale, thickness: Math.min(t.thickness || t.size * 0.12, t.size * Math.min(1, wscale) / 4) }
}

/**
 * Durchsteckpads, deren Kupfer je Lage anders geformt ist: Hier ist das ein Pad mit dem gemeinsamen Kern und je abweichender Lage
 * ein weiteres ohne Paste (pcbPads.ts), in KiCad 9 ein einziges mit „padstack". Schlüssel: das Pad, Wert: Lage → Form dort.
 */
function padStacks(f: Footprint, copper: string[]): Map<Pad, Map<string, Pad>> {
  const out = new Map<Pad, Map<string, Pad>>(), extra = f.pads.filter(p => p.type === 'connect' && !p.drill)
  if (!extra.length || copper.length < 2) return out
  const holes = f.pads.filter(p => p.type === 'thru' && p.drill)
  for (const e of extra) {
    const cu = e.layers.filter(l => copper.includes(l)), o = padOutline(e), over = holes.filter(h => { const c = drillPos(h); return pointInPoly(c.x, c.y, o) }), h = over[0]
    if (cu.length !== 1 || over.length !== 1 || h.num !== e.num || h.net !== e.net || Math.abs(h.rot - e.rot) > 1e-6 || h.maskGrow !== e.maskGrow || !h.layers.includes(cu[0])) continue
    const side = cu[0].replace('.Cu', '.Mask'); if (h.layers.includes(side) !== e.layers.includes(side)) continue
    const m = out.get(h) ?? new Map<string, Pad>(); if (m.has(cu[0])) continue
    m.set(cu[0], e); out.set(h, m)
  }
  return out
}

function build(board: Board, withProject = false): { text: string; report: KicadExportReport } {
  const written: string[] = [], approximated: string[] = [], missing: string[] = []
  const out: string[] = []
  let uid = 0
  const uuid = () => `(uuid "00000000-0000-4000-8000-${(++uid).toString(16).padStart(12, '0')}")`
  const skippedLayers = new Set<string>()
  const cu = new Set(board.copperLayers)
  // KiCad kennt nur gerade Lagenzahlen ab zwei: fehlt eine, kommt eine leere dazu
  const L = [...board.copperLayers], filler = L.length === 1 ? (L[0] === 'B.Cu' ? 'F.Cu' : 'B.Cu') : L.length % 2 ? `In${Math.max(...L.slice(1, -1).map(cuNum)) + 1}.Cu` : ''
  if (filler) { L.splice(L.length > 1 ? L.length - 1 : 1, 0, filler); approximated.push(`KiCad kennt nur gerade Lagenzahlen – leere Lage ${filler} ergänzt, ohne Lagenaufbau`) }
  // Lagen ohne Gegenstück (Mechanik, Sperrlage …) kommen auf die freien Benutzerlagen und behalten dort ihren Namen
  const foreign = new Set<string>(), taken = new Set<string>()
  for (const l of [...board.graphics, ...board.texts, ...board.footprints.flatMap(f => [...f.graphics, ...f.texts])].map(x => x.layer)) if (cu.has(l) || USER_NAMES.has(l)) taken.add(l); else if (!l.endsWith('.Cu')) foreign.add(l)
  const spare = [...USER_NAMES].filter(l => /^User\.\d$/.test(l) && !taken.has(l)), own = new Map([...foreign].sort((a, b) => a.localeCompare(b, 'de', { numeric: true })).slice(0, spare.length).map((l, i): [string, string] => [l, spare[i]]))
  if (own.size) approximated.push(`Lagen ohne Gegenstück in KiCad auf Benutzerlagen: ${[...own].map(([a, b]) => `${a} → ${b}`).join(', ')}`)
  const lay = (l: string) => q(own.get(l) ?? l)
  const layerOk = (l: string) => cu.has(l) || USER_NAMES.has(l) || own.has(l)
  const netOk = (i: number) => i > 0 && i < board.nets.length
  const netRef = (i: number) => netOk(i) ? ` (net ${i})` : ''
  // Lötstopp über Vias: Bis KiCad 8 gilt eine Angabe für die ganze Platine, danach je Via und Seite
  const open = board.vias.map(v => (v.tentTop === false ? 1 : 0) + (v.tentBottom === false ? 2 : 0)), allOpen = open.length > 0 && open.every(o => o === 3), mixed = !allOpen && open.some(o => o > 0)
  // Eingebettete Modelle gehen unverändert zurück, wenn Daten und Prüfsumme noch da sind
  const embedded = new Map<string, { data: Uint8Array; sum: string }>()
  for (const m of board.models3d ?? []) { const data = board.stepData?.[m.key]; if (m.key.startsWith('embed:') && m.sum && data) embedded.set(m.key.slice(6), { data, sum: m.sum }) }
  const stacks = board.footprints.map(f => padStacks(f, board.copperLayers)), stacked = stacks.reduce((s, m) => s + m.size, 0)
  const nine = mixed || embedded.size > 0 || stacked > 0
  const rules = rulesOf(board), nr = netRules(board, rules)

  // --- Kopf, Lagen, Aufbau ---
  out.push(`(kicad_pcb (version ${nine ? 20241229 : 20240108}) (generator "boardlab") (generator_version "${nine ? '9.0' : '8.0'}")`)
  out.push(`  (general (thickness ${n(board.thickness)}) (legacy_teardrops no))`)
  out.push('  (paper "A4")')
  out.push('  (layers')
  for (const l of [...L].sort((a, b) => cuNum(a) - cuNum(b))) out.push(`    (${!nine ? cuNum(l) : l === 'F.Cu' ? 0 : l === 'B.Cu' ? 2 : 2 * cuNum(l) + 2} ${q(l)} signal)`)
  const named = new Map([...own].map(([a, b]) => [b, a]))
  for (const [num, name, user] of USER_LAYERS) { const title = named.get(name) ?? user; out.push(`    (${nine ? NUM9[name] : num} ${q(name)} user${title ? ' ' + q(title) : ''})`) }
  out.push('  )')
  out.push('  (setup')
  if (!filler) {
    const st = stackupOf(board), color = COLOR[board.look?.mask ?? ''], tint = color ? ` (color ${q(color)})` : ''
    out.push('    (stackup')
    out.push('      (layer "F.SilkS" (type "Top Silk Screen"))', '      (layer "F.Paste" (type "Top Solder Paste"))', `      (layer "F.Mask" (type "Top Solder Mask")${tint} (thickness 0.01))`)
    L.forEach((l, i) => {
      out.push(`      (layer ${q(l)} (type "copper") (thickness ${n(board.copperThickness[l] ?? (i === 0 || i === L.length - 1 ? 0.035 : 0.0175))}))`)
      const d = st.diel[i]
      if (i < L.length - 1 && d) out.push(`      (layer "dielectric ${i + 1}" (type ${q(d.kind)}) (thickness ${n(d.h)}) (material ${q((d.material || 'FR4') + (st.assumed ? ` ${ASSUMED}` : ''))}) (epsilon_r ${n(d.er)}) (loss_tangent 0.02))`)
    })
    out.push(`      (layer "B.Mask" (type "Bottom Solder Mask")${tint} (thickness 0.01))`, '      (layer "B.Paste" (type "Bottom Solder Paste"))', '      (layer "B.SilkS" (type "Bottom Silk Screen"))')
    out.push(`      (copper_finish ${q(board.look?.finish === 'enig' ? 'ENIG' : board.look?.finish === 'hasl' ? 'HAL lead-free' : 'None')}) (dielectric_constraints no)${board.look?.edgePlating ? ' (edge_plating yes)' : ''}`)
    out.push('    )')
    if (st.assumed) approximated.push(`Lagenaufbau angenommen (${st.name})`)
    else written.push(`Lagenaufbau ${st.name}`)
  }
  const mask = board.maskExpansion ?? MASK_STD
  out.push(`    (pad_to_mask_clearance ${n(mask)})`)
  if (nine) out.push(`    (tenting ${allOpen || mixed ? 'none' : 'front back'})`)
  else if (allOpen) out.push('    (pcbplotparams (viasonmask yes))')
  out.push('  )')
  written.push(`${board.copperLayers.length} Kupferlagen, Dicke ${n(board.thickness)} mm`)
  for (const [k, v] of Object.entries(board.textVars ?? {})) if (k.trim()) out.push(`  (property ${q(k)} ${q(v)})`)

  // --- Netze ---
  out.push('  (net 0 "")')
  for (let i = 1; i < board.nets.length; i++) out.push(`  (net ${i} ${q(board.nets[i] || `Net-${i}`)})`)
  written.push(`${Math.max(0, board.nets.length - 1)} Netze`)

  // --- Grafik ---
  const polyText = (pts: Vec2[]) => `(pts ${pts.map(p => `(xy ${xy(p)})`).join(' ')})`
  const stroke = (w: number) => `(stroke (width ${n(w)}) (type solid))`
  const fill = (f: boolean) => `(fill ${f ? 'solid' : 'none'})`
  const shapeText = (pre: 'gr' | 'fp', s: Shape, layer: string, withUid: boolean): string => {
    const tail = ` (layer ${lay(layer)})${withUid ? ' ' + uuid() : ''})`
    if (s.t === 'line') return `(${pre}_line (start ${xy(s.a)}) (end ${xy(s.b)}) ${stroke(s.w)}${tail}`
    if (s.t === 'arc') return `(${pre}_arc (start ${xy(s.a)}) (mid ${xy(s.m)}) (end ${xy(s.b)}) ${stroke(s.w)}${tail}`
    if (s.t === 'circle') return `(${pre}_circle (center ${xy(s.c)}) (end ${xy({ x: s.c.x + s.r, y: s.c.y })}) ${stroke(s.w)} ${fill(s.fill)}${tail}`
    return `(${pre}_poly (pts ${s.pts.map(p => `(xy ${xy(p)})`).join(' ')}) ${stroke(s.w)} ${fill(s.fill)}${tail}`
  }
  /** Umrisse einer TrueType-Schrift; sie gelten nur für den Text, zu dem sie gehören */
  const shapes = (t: TextItem) => t.glyphs?.text === t.text ? t.glyphs : undefined
  let thick = 0
  /** Lage, Winkel, Lagenname und Aussehen eines Textes. pos: Bezugspunkt im System, in dem er steht; more: Angaben zwischen Winkel und Lage */
  const textTail = (t0: TextItem, pos: (p: Vec2) => Vec2, more = '') => { const t = drawn(t0); if (t.thickness < t0.thickness - 1e-6) thick++; return `${at(pos(anchor(t)), t.rot)}${more} ${textLayer(t)} ${uuid()} ${effects(t)}${outlines(t)}` }
  const effects = (t: TextItem) => {
    const j = [t.justify && t.justify !== 'center' ? t.justify : '', t.vAlign === 'bottom' || t.vAlign === 'top' ? t.vAlign : '', t.mirror ? 'mirror' : ''].filter(Boolean), face = shapes(t)?.face, gap = (t.pitch ?? PITCH) / PITCH
    return `(effects (font${face ? ` (face ${q(face)})` : ''} (size ${n(t.size)} ${n(t.size * (t.wscale ?? 1))})${Math.abs(gap - 1) > 0.001 ? ` (line_spacing ${n(gap)})` : ''} (thickness ${n(t.thickness)})${t.italic ? ' (italic yes)' : ''})${j.length ? ` (justify ${j.join(' ')})` : ''})`
  }
  const outlines = (t: TextItem) => {
    const g = shapes(t); if (!g) return ''
    const abs = (p: Vec2) => { const v = rotate({ x: (t.mirror ? -p.x : p.x) * t.size, y: p.y * t.size }, t.rot); return { x: v.x + t.at.x, y: v.y + t.at.y } }
    return ` (render_cache ${q(t.text)} ${n(t.rot)} ${g.polys.map(l => `(polygon (pts ${l.map(p => `(xy ${xy(abs(p))})`).join(' ')}))`).join(' ')})`
  }
  /** KiCad setzt Schrift etwas anders an ihren Bezugspunkt; der Leser rechnet das ein, hier geht es zurück */
  const anchor = (t: TextItem): Vec2 => { const d = anchorShift(t); return { x: t.at.x - d.x, y: t.at.y - d.y } }
  const textLayer = (t: TextItem) => `(layer ${lay(t.layer)}${t.knockout !== undefined ? ' knockout' : ''})`
  /** KiCad dreht Bauteiltexte von selbst in die lesbare Lage; steht der Text anders, muss das abgeschaltet sein */
  const free = (t: TextItem) => t.rot > 90 + 1e-6 || t.rot <= -90 + 1e-6 ? ' (unlocked yes)' : ''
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
    out.push(`  (gr_text ${q(t.text)}${t.locked ? ' (locked yes)' : ''} ${textTail(t, p => p)})`)
    nTexts++
  }
  const nGr = board.graphics.filter(g => g.layer !== 'Edge.Cuts' && layerOk(g.layer)).length
  if (nGr || nTexts) written.push(`${nGr} Grafikelemente, ${nTexts} Texte (Bestückungsdruck u. a.)`)

  // --- Bauteile ---
  // Sperrflächen, die zu einem Bauteil gehören, stehen in KiCad darin (in Platinenkoordinaten)
  const byRef = new Map<string, number>(), zonesIn = new Map<Footprint, Cutout[]>()
  for (const f of board.footprints) byRef.set(f.ref, (byRef.get(f.ref) ?? 0) + 1)
  for (const c of board.pourCutouts ?? []) if (c.part && byRef.get(c.part) === 1) { const f = board.footprints.find(x => x.ref === c.part)!; zonesIn.set(f, [...(zonesIn.get(f) ?? []), c]) }
  // Anbindung, die KiCad nicht an der Fläche speichern kann (voll ab einer Bohrung, SMD anders als durchgesteckt), steht dort am Pad
  const joinOf = new Map<Pad, 'relief' | 'solid' | 'none'>()
  for (const p of board.pours ?? []) {
    const both = p.connect === 'relief' && p.connectSmd === 'solid'
    if (!p.net || (!p.solidDrill && (both || p.connectSmd === undefined || p.connectSmd === p.connect))) continue
    for (const f of board.footprints) for (const d of f.pads) {
      if (d.net !== p.net || d.join?.how || !d.layers.includes(p.layer) || !pointInPoly(d.at.x, d.at.y, p.outline)) continue
      const want = d.drill ? (p.connect === 'relief' && p.solidDrill && d.drill.d >= p.solidDrill - 1e-6 ? 'solid' : p.connect) : p.connectSmd ?? p.connect
      if (want !== (both ? (d.drill ? 'relief' : 'solid') : p.connect)) joinOf.set(d, want)
    }
  }
  const maxClr = Math.max(rules.clearance, ...nr.map(r => r?.clearance ?? 0)); let padClr = 0
  let customPads = 0, padCount = 0, heights = 0, ties = 0, bodies = 0
  board.footprints.forEach((f, fi) => {
    const inv = (p: Vec2): Vec2 => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot)
    const lines: string[] = []
    lines.push(`  (footprint ${q(f.lib)}${f.locked ? ' (locked yes)' : ''} (layer ${q(f.side === 'bottom' ? 'B.Cu' : 'F.Cu')}) ${uuid()}`)
    lines.push(`    ${at(f.at, f.rot)}`)
    // Bezeichner und Wert: an die sichtbare Beschriftung mit genau diesem Text gebunden, sonst ausgeblendet. Die Beschriftungen
    // bleiben in ihrer Reihenfolge (label), gleich ob sie zu einem Feld gehören
    const used = new Set<number>(), label: string[] = []
    const prop = (key: string, value: string, side = /./, only = false) => {
      const fits = (t: TextItem, k: number) => !used.has(k) && t.text === value && value !== '' && layerOk(t.layer), first = f.texts.findIndex((t, k) => fits(t, k) && side.test(t.layer)), i = first >= 0 || only ? first : f.texts.findIndex(fits)
      if (i >= 0) {
        used.add(i); const t = f.texts[i]
        label[i] = `    (property ${q(key)} ${q(value)} ${textTail(t, inv, free(t))})`
      } else {
        const fab = f.side === 'bottom' ? 'B.Fab' : 'F.Fab'
        lines.push(`    (property ${q(key)} ${q(value)} (at 0 0 ${n(f.rot)}) (layer ${q(fab)}) (hide yes) ${uuid()} (effects (font (size 1 1) (thickness 0.15))))`)
      }
    }
    if (f.descr) lines.push(`    (descr ${q(f.descr)})`)
    // Steht der Bezeichner nur auf einer anderen Lage, ist das eine zusätzliche Beschriftung (unten) und nicht das Feld selbst –
    // außer er kommt vor dem Wert: So ordnet KiCad seine Felder
    const lead = f.texts[0]?.text === f.ref && f.texts.slice(1).some(t => t.text === f.value)
    prop('Reference', f.ref, lead ? /./ : /SilkS$/, true)
    prop('Value', f.value, /Fab$/)
    // „Value" ist in KiCad vergeben. In Altium darf ein Parameter so heißen und etwas anderes sagen als der Wert: Der kommt als
    // „Wert" mit. Bei Bauteilen aus KiCad-Bibliotheken steht dort nur der Name der Bauform
    for (const [k, v] of Object.entries(f.props)) if (k === 'Value') { if (v && v !== f.value && board.source === 'altium' && !f.lib.includes(':')) prop('Wert', v) } else if (k.trim() && k !== 'Reference') prop(k, v)
    const flags = [f.tht ? 'through_hole' : f.pads.some(p => p.type === 'smd' || p.type === 'thru') ? 'smd' : '', f.excludeFromPos ? 'exclude_from_pos_files' : '', f.excludeFromBom ? 'exclude_from_bom' : '', f.dnp ? 'dnp' : ''].filter(Boolean)
    if (flags.length) lines.push(`    (attr ${flags.join(' ')})`)
    if (rules.partClearance?.[f.ref] && f.ref) lines.push(`    (clearance ${n(rules.partClearance[f.ref])})`)
    if (f.netTie) { const nums = [...new Set(f.pads.map(p => p.num).filter(Boolean))]; if (nums.length > 1) { lines.push(`    (net_tie_pad_groups ${q(nums.join(', '))})`); if (nums.length > 2) ties++ } }
    f.texts.forEach((t, k) => {
      if (used.has(k)) { lines.push(label[k]); return }
      if (!layerOk(t.layer)) { skippedLayers.add(t.layer); return }
      // weitere Beschriftung mit dem Bezeichner folgt ihm auch in KiCad
      lines.push(`    (fp_text user ${q(t.text === f.ref && f.ref ? '${REFERENCE}' : t.text)} ${textTail(t, inv, free(t))})`)
    })
    for (const g of f.graphics) {
      if (g.layer === 'Edge.Cuts' && !keepEdge) continue
      if (!layerOk(g.layer)) { skippedLayers.add(g.layer); continue }
      lines.push('    ' + shapeText('fp', localShape(g.shape, inv), g.layer, true))
    }
    // Der Kupferring um ein Loch ohne Hülse ist hier ein eigenes Pad, in KiCad gehört er zum Loch. Ohne solches Pad hat das Loch
    // kein Kupfer: In KiCad ist es dann so groß wie die Bohrung, die Öffnung im Lack bleibt dieselbe
    const same = (r: Pad, p: Pad) => Math.abs(r.at.x - p.at.x) < 1e-6 && Math.abs(r.at.y - p.at.y) < 1e-6 && r.shape === p.shape && Math.abs(r.size.x - p.size.x) < 1e-6 && Math.abs(r.size.y - p.size.y) < 1e-6
    const holes = f.pads.filter(p => p.type === 'np_thru' && p.layers.some(l => cu.has(l))), rings = new Map(holes.flatMap(h => { const r = f.pads.find(p => p.type !== 'thru' && p.type !== 'np_thru' && !p.num && !p.net && same(h, p) && h.layers.every(l => p.layers.includes(l))); return r ? [[h, r] as const] : [] }))
    const stack = stacks[fi], inStack = new Set([...stack.values()].flatMap(m => [...m.values()])), inHole = new Set(rings.values())
    for (const p0 of f.pads) {
      if (inStack.has(p0) || inHole.has(p0)) continue
      let p = p0; const w = p.drill?.w ?? p.drill?.d ?? 0
      if (p.type === 'np_thru' && p.drill && !rings.has(p) && (p.size.x > p.drill.d + 1e-6 || p.size.y > w + 1e-6)) p = { ...p, shape: Math.abs(w - p.drill.d) < 1e-6 ? 'circle' : 'oval', poly: undefined, at: drillPos(p), drill: { ...p.drill, off: undefined }, size: { x: p.drill.d, y: w }, maskGrow: Math.max(p.size.x - p.drill.d, p.size.y - w) / 2 + (p.maskGrow ?? mask) }
      lines.push('    ' + padText(p, inv(drillPos(p)), f, stack.get(p0))); padCount++; if (p.shape === 'custom' && !p.poly) customPads++
    }
    for (const c of zonesIn.get(f) ?? []) if (c.layer === '*' || cu.has(c.layer)) lines.push(keepText(c, '    ')); else skippedLayers.add(c.layer)
    const inFile = [...new Set(f.models.filter(m => m.path.startsWith(EMBED)).map(m => m.path.slice(EMBED.length)))].filter(name => embedded.has(name))
    if (inFile.length) lines.push(`    (embedded_files ${inFile.map(name => `(file (name ${q(name)}) (type model) (checksum ${q(embedded.get(name)!.sum)}))`).join(' ')})`)
    for (const m of f.models) lines.push(`    (model ${q(m.path)}${m.hide ? ' (hide yes)' : ''} (offset (xyz ${m.offset.map(n).join(' ')})) (scale (xyz ${m.scale.map(n).join(' ')})) (rotate (xyz ${m.rotate.map(n).join(' ')})))`)
    if (f.height !== undefined) heights++
    if (f.solids?.length) bodies++
    lines.push('  )')
    out.push(lines.join('\n'))
  })
  written.push(`${board.footprints.length} Bauteile mit ${padCount} Pads (Lage, Drehung, Werte, Felder wie LCSC/MPN, nicht bestücken)`)
  if (ties) approximated.push(`${ties} Netzbrücke(n) mit mehr als zwei Anschlüssen: alle Anschlüsse gelten als verbunden`)
  if (customPads) approximated.push(`${customPads} Sonderform-Pad(s) nur als Grundfläche (ohne Zusatzformen)`)
  const heldText = board.footprints.flatMap(f => f.texts).filter(t => t.locked && layerOk(t.layer)).length
  if (heldText) missing.push(`Sperre an ${heldText} Beschriftung(en) von Bauteilen`)
  if (heights) missing.push(`Bauteilhöhe bei ${heights} Bauteil(en) (KiCad nimmt sie aus dem 3D-Modell)`)
  if (bodies) missing.push(`Einfache Körper aus der Quelldatei bei ${bodies} Bauteil(en) (nur in .boardlab)`)
  if (stacked) written.push(`${stacked} Pad(s) mit eigener Form je Lage`)
  if (padClr) missing.push(`Größerer Abstand an ${padClr} Pad(s): In KiCad würde er dort die Netzklassen mit noch größerem Abstand ersetzen`)
  if (joinOf.size) approximated.push(`Anbindung an Kupferflächen bei ${joinOf.size} Pad(s) am Pad selbst gespeichert (KiCad kennt sie an der Fläche nicht)`)
  if (thick) approximated.push(`${thick} Text(e) mit dünnerem Strich (KiCad zeichnet höchstens ein Viertel der Schrifthöhe)`)

  /** Kupferform eines Pads: Name, Größe, Versatz zum Bezugspunkt (in KiCad die Bohrung) und die Angaben, die nur zu dieser Form gehören */
  function formText(p: Pad, hole: Vec2): { shape: string; size: string; off: string; more: string[] } {
    // Eigene Form: kleiner Anker am Bezugspunkt (Kreis, der ganz im Umriss liegt), die Form selbst als gefülltes Vieleck
    const anchor = p.poly && pointInPoly(0, 0, p.poly) ? Math.max(0.01, Math.min(1.8 * distToLoop({ x: 0, y: 0 }, p.poly), 1)) : 0.01
    const v = rotate({ x: p.at.x - hole.x, y: p.at.y - hole.y }, -p.rot), more: string[] = []
    if (p.shape === 'roundrect') more.push(`(roundrect_rratio ${n(p.rratio)})`)
    if (p.shape === 'custom') more.push(p.poly ? `(options (clearance outline) (anchor circle)) (primitives (gr_poly (pts ${p.poly.map(v => `(xy ${xy(v)})`).join(' ')}) (width 0) (fill yes)))` : '(options (clearance outline) (anchor rect)) (primitives)')
    return { shape: p.shape, size: `(size ${p.poly ? `${n(anchor)} ${n(anchor)}` : `${n(p.size.x)} ${n(p.size.y)}`})`, off: Math.hypot(v.x, v.y) > 1e-6 ? `(offset ${n(v.x)} ${n(v.y)})` : '', more }
  }
  function padText(p: Pad, local: Vec2, f: Footprint, stack?: Map<string, Pad>): string {
    const type = p.type === 'thru' ? 'thru_hole' : p.type === 'np_thru' ? 'np_thru_hole' : p.type === 'connect' ? 'connect' : 'smd'
    // Bei einer Form je Lage steht vorne die der Oberseite. KiCad misst andersherum: Bezugspunkt ist die Bohrung
    const hole = p.drill ? drillPos(p) : p.at, form = formText(stack?.get(L[0]) ?? p, hole), off = p.drill && form.off ? ' ' + form.off : ''
    const parts = [`(pad ${q(p.num)} ${type} ${form.shape} ${at(local, p.rot)} ${form.size}`]
    if (p.drill) parts.push(p.drill.w !== undefined && p.drill.w !== p.drill.d ? `(drill oval ${n(p.drill.d)} ${n(p.drill.w)}${off})` : `(drill ${n(p.drill.d)}${off})`)
    let layers = p.layers.filter(l => layerOk(l))
    // Durchkontaktierte Pads gehen in KiCad immer durch alle Kupferlagen, auch wo der Ring fehlt
    if (board.copperLayers.length > 1 && (board.copperLayers.every(l => layers.includes(l)) || (p.type === 'thru' && (p.bare?.length || (layers.includes(L[0]) && layers.includes(L[L.length - 1])))))) layers = ['*.Cu', ...layers.filter(l => !cu.has(l))]
    if (layers.includes('F.Mask') && layers.includes('B.Mask')) layers = layers.flatMap(l => l === 'F.Mask' ? ['*.Mask'] : l === 'B.Mask' ? [] : [l])
    parts.push(`(layers ${layers.map(q).join(' ')})`)
    if (p.bare?.length) parts.push(`(remove_unused_layers yes) (keep_end_layers ${p.bare.includes(L[0]) || p.bare.includes(L[L.length - 1]) ? 'no' : 'yes'})`)
    parts.push(...form.more.filter(x => x.startsWith('(roundrect')))
    if (netOk(p.net) && p.type !== 'np_thru') parts.push(`(net ${p.net} ${q(board.nets[p.net] || `Net-${p.net}`)})`)
    if (p.pin && p.type !== 'np_thru') parts.push(`(pinfunction ${q(p.pin)})`)
    const hasCu = p.type === 'thru' || p.layers.some(l => l.endsWith('.Cu'))
    if (f.role === 'fiducial' && p.type !== 'np_thru' && hasCu) parts.push('(property pad_prop_fiducial_glob)')
    else if (f.role === 'test' && p.type !== 'np_thru' && hasCu) parts.push('(property pad_prop_testpoint)')
    // Bis KiCad 8 hieß 0 „wie die Platine“: Ein eigener Wert 0 wird dort als 1 nm geschrieben
    if (p.maskGrow !== undefined && (p.maskGrow || mask)) parts.push(`(solder_mask_margin ${n(p.maskGrow || (nine ? 0 : 1e-6))})`)
    if (p.pasteMargin) parts.push(`(solder_paste_margin ${n(p.pasteMargin)})`)
    if (p.pasteRatio) parts.push(`(solder_paste_margin_ratio ${n(p.pasteRatio)})`)
    // In KiCad ersetzt der Abstand am Pad die Netzklassen beider Seiten. Verlangt er hier nur „mindestens", darf er deshalb nicht
    // hinaus, wenn irgendein Netz mehr verlangt: Neben diesem Pad gälte sonst der kleinere Wert, auch für 230 V
    if (p.clearance && (p.clearanceOnly || p.clearance > (nr[p.net]?.clearance ?? rules.clearance) + 1e-9)) { if (p.clearanceOnly || p.clearance >= maxClr - 1e-9) parts.push(`(clearance ${n(p.clearance)})`); else padClr++ }
    const how = p.join?.how ?? joinOf.get(p)
    if (how) parts.push(`(zone_connect ${{ none: 0, relief: 1, solid: 2 }[how]})`)
    if (p.join?.width) parts.push(`(thermal_bridge_width ${n(p.join.width)})`)
    if (p.join?.gap) parts.push(`(thermal_gap ${n(p.join.gap)})`)
    parts.push(...form.more.filter(x => !x.startsWith('(roundrect')))
    if (stack) {
      const at = (l: string) => { const g = formText(stack.get(l) ?? p, hole); return [`(shape ${g.shape})`, g.size, g.off, ...g.more].filter(Boolean).join(' ') }, inner = [...new Set(L.slice(1, -1).map(at))]
      parts.push(inner.length < 2 ? `(padstack (mode front_inner_back) (layer "Inner" ${inner[0] ?? at('')}) (layer ${q(L[L.length - 1])} ${at(L[L.length - 1])}))` : `(padstack (mode custom) ${L.slice(1).map(l => `(layer ${q(l)} ${at(l)})`).join(' ')})`)
    }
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
  board.vias.forEach((v, i) => {
    const [a, b] = v.span ?? [top, bot], sides = [open[i] & 1 ? '' : 'front', open[i] & 2 ? '' : 'back'].filter(Boolean).join(' ')
    out.push(`  (via${v.span ? ' blind' : ''} ${at(v.at, 0)} (size ${n(v.d)}) (drill ${n(v.drill)}) (layers ${q(a)} ${q(b)})${v.bare?.length ? ` (remove_unused_layers yes) (keep_end_layers ${v.bare.includes(a) || v.bare.includes(b) ? 'no' : 'yes'})` : ''}${mixed && sides ? ` (tenting ${sides})` : ''}${netRef(v.net)} ${uuid()})`)
  })
  const inner = board.vias.filter(v => v.span).length
  if (board.vias.length) written.push(`${board.vias.length} Vias${inner ? ` (davon ${inner} Sackloch oder verdeckt)` : ''}`)
  if (nine) written.push(`Format KiCad 9, weil ${[mixed ? 'einzelne Vias vom Lötstopp frei sind' : '', stacked ? 'Pads je Lage verschieden geformt sind' : '', embedded.size ? 'die Datei eigene 3D-Modelle enthält' : ''].filter(Boolean).join(' und ')}`)

  // --- Kupferflächen ---
  // Je Vorgabe (Pour) eine KiCad-Zone mit Regeln und Umriss, dazu die gespeicherte Füllung (Zone mit pour = Index).
  // Das erste Vieleck einer Zone ist ihr Umriss, jedes weitere eine Aussparung darin.
  const pours = board.pours ?? []
  const fillsOf = new Map<number, Zone[]>()
  const loose: Zone[] = []
  for (const z of board.zones) {
    if (z.pour !== undefined && pours[z.pour] && pours[z.pour].layer === z.layer && cu.has(z.layer)) {
      if (!fillsOf.has(z.pour)) fillsOf.set(z.pour, []); fillsOf.get(z.pour)!.push(z)
    } else loose.push(z)
  }
  const zoneHead = (net: number, layer: string) => `  (zone (net ${netOk(net) ? net : 0}) (net_name ${q(netOk(net) ? board.nets[net] : '')}) (layer ${q(layer)}) ${uuid()} (hatch edge 0.5)`
  let nFills = 0, extraClr = 0, edgeClr = 0, sketchPours = 0, holes = 0, nPours = 0
  // KiCad zählt den Rang ab null aufwärts. Andere Werte (Altium zählt rückwärts) werden zu Plätzen in derselben Reihenfolge
  const plain = pours.every(p => Number.isInteger(p.priority) && p.priority >= 0), places = [...new Set(pours.map(p => p.priority))].sort((a, b) => a - b)
  // Hat die Platine Füllungen, ist eine Fläche ohne Füllung leer geblieben (alles Inseln) und nicht ungefüllt
  const anyFill = pours.some((_, i) => fillsOf.get(i)?.some(z => z.filled))
  const pourText = (i: number) => {
    const p = pours[i]
    if (!cu.has(p.layer)) { skippedLayers.add(p.layer); return }
    nPours++
    const fills = fillsOf.get(i) ?? []
    const lines = [zoneHead(p.net, p.layer)], rank = plain ? p.priority : places.indexOf(p.priority)
    if (rank) lines.push(`    (priority ${rank})`)
    lines.push(`    (connect_pads${p.connect === 'relief' && p.connectSmd === 'solid' ? ' thru_hole_only' : p.connect === 'solid' ? ' yes' : p.connect === 'none' ? ' no' : ''} (clearance ${n(p.clearance)}))`)
    lines.push(`    (min_thickness ${n(p.minWidth)}) (filled_areas_thickness no)`)
    lines.push(`    (fill${anyFill ? ' yes' : ''} (thermal_gap ${n(p.thermalGap)}) (thermal_bridge_width ${n(p.spokeWidth)}) (island_removal_mode ${!p.removeIslands ? 1 : p.islandMin ? 2 : 0})${p.removeIslands && p.islandMin ? ` (island_area_min ${n(p.islandMin)})` : ''})`)
    for (const o of splitKeyhole(p.outline)) lines.push(`    (polygon ${polyText(o)})`)
    for (const z of fills) if (z.filled) z.polys.forEach((poly, k) => { if (z.holes?.[k]?.length) holes++; lines.push(`    (filled_polygon (layer ${q(z.layer)}) ${polyText(keyhole(poly, z.holes?.[k]))})`); nFills++ })
    lines.push('  )')
    out.push(lines.join('\n'))
    if (p.netClearance && Object.keys(p.netClearance).length) extraClr++
    // ohne Projektdatei gilt in KiCad 0,5 mm
    if (Math.abs(p.edgeClearance - (withProject ? rules.edge : 0.5)) > 1e-6) edgeClr++
    if (p.sketch) sketchPours++
  }
  // Füllungen ohne Vorgabe (z. B. aus Altium/EasyEDA, Teardrops): Umriss = die Füllfläche selbst, je Stück eine Zone
  let tears = 0, nLoose = 0
  const looseText = (z: Zone) => {
    if (!cu.has(z.layer)) { skippedLayers.add(z.layer); return }
    z.polys.forEach((poly, k) => {
      const inside = (z.holes?.[k] ?? []).filter(h => h.length >= 3)
      if (inside.length) holes++
      if (z.tear) tears++; else nLoose++
      // Festes Kupfer ist in KiCad eine gefüllte Form; als Zone würde es beim nächsten Füllen anders aussehen
      if (!z.tear && z.filled) { out.push('  ' + shapeText('gr', { t: 'poly', pts: keyhole(poly, inside), w: 0, fill: true }, z.layer, false).replace(/\)$/, `${netRef(z.net)} ${uuid()})`)); return }
      out.push([
        zoneHead(z.net, z.layer) + (z.tear ? ' (attr (teardrop (type padvia)))' : ''),
        `    (connect_pads yes (clearance ${z.tear ? 0 : 0.2})) (min_thickness ${z.tear ? 0.0254 : 0.1}) (filled_areas_thickness no)`,
        `    (fill${z.filled ? ' yes' : ''} (thermal_gap 0.5) (thermal_bridge_width 0.5) (island_removal_mode 1))`,
        ...(inside.length ? [poly, ...inside] : splitKeyhole(poly)).map(l => `    (polygon ${polyText(l)})`),
        ...(z.filled ? [`    (filled_polygon (layer ${q(z.layer)}) ${polyText(keyhole(poly, inside))})`] : []),
        '  )'
      ].join('\n'))
      if (z.filled) nFills++
    })
  }
  // in der Reihenfolge, in der die Flächen auf der Platine stehen; die Vorgaben behalten dabei ihre Nummern
  const isLoose = new Set(loose); let next = 0
  for (const z of board.zones) if (isLoose.has(z)) looseText(z); else while (next <= z.pour!) pourText(next++)
  while (next < pours.length) pourText(next++)
  const nZones = nPours
  if (nZones) written.push(`${nZones} Kupferfläche(n) mit Regeln${nFills ? ` und ${nFills} gespeicherten Füllflächen` : ''}`)
  if (holes) written.push(`${holes} Füllfläche(n) mit Aussparungen (als Schlitz-Polygon wie in KiCad)`)
  if (tears) written.push(`${tears} Teardrops`)
  if (nLoose) written.push(`${nLoose} feste Kupferform(en)`)
  if (edgeClr) approximated.push(`Randabstand von ${edgeClr} Kupferfläche(n) – in KiCad gilt der Kantenabstand der Platine`)
  if (extraClr) missing.push(`Abweichende Abstände zu einzelnen Netzen bei ${extraClr} Kupferfläche(n)`)
  if (sketchPours) approximated.push(`${sketchPours} Kupferfläche(n) aus Skizzen: nur der Umriss, ohne Skizzenbezug`)
  const firm = pours.filter(p => p.firm).length
  if (firm) approximated.push(`${firm} Leistungsfläche(n) sind in KiCad gewöhnliche Kupferflächen (Leiterbahnen dürfen sie dort zerschneiden)`)

  // Sperrflächen
  function keepText(c: Cutout, pad = '  '): string {
    const na = (w: Ban) => isBanned(c, w) ? 'not_allowed' : 'allowed'
    return `${pad}(zone (net 0) (net_name "") ${c.layer === '*' ? '(layers "*.Cu")' : `(layer ${q(c.layer)})`} ${uuid()} (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.25) (filled_areas_thickness no)\n${pad}  (keepout (tracks ${na('track')}) (vias ${na('via')}) (pads ${na('pad')}) (copperpour ${na('pour')}) (footprints ${na('part')}))\n${pad}  (fill (thermal_gap 0.5) (thermal_bridge_width 0.5))\n${splitKeyhole(c.poly).map(l => `${pad}  (polygon ${polyText(l)})\n`).join('')}${pad})`
  }
  const inParts = new Set([...zonesIn.values()].flat())
  for (const c of board.pourCutouts ?? []) if (!inParts.has(c)) { if (c.layer === '*' || cu.has(c.layer)) out.push(keepText(c)); else skippedLayers.add(c.layer) }
  if (board.pourCutouts?.length) written.push(`${board.pourCutouts.length} Sperrfläche(n)`)

  // Eingebettete 3D-Modelle: dieselben Daten und dieselbe Prüfsumme, mit denen KiCad sie gespeichert hat
  if (embedded.size) {
    const base64 = (d: Uint8Array) => { let s = ''; for (let i = 0; i < d.length; i += 0x6000) s += btoa(String.fromCharCode(...d.subarray(i, i + 0x6000))); return s }
    out.push('  (embedded_fonts no)', '  (embedded_files')
    for (const [name, m] of embedded) out.push(`    (file (name ${q(name)}) (type model) (data |${base64(m.data).replace(/.{76}(?=.)/g, '$&\n      ')}|) (checksum ${q(m.sum)}))`)
    out.push('  )')
    written.push(`${embedded.size} eingebettete 3D-Modell(e)`)
  }

  out.push(')')

  // --- Was KiCad nicht kennt ---
  if (skippedLayers.size) missing.push(`Elemente auf Lagen, die KiCad nicht kennt: ${[...skippedLayers].join(', ')}`)
  const ownModels = (board.models3d ?? []).filter(m => !(m.key.startsWith('embed:') && embedded.has(m.key.slice(6)))).length
  if (ownModels) missing.push(`${ownModels} eigene 3D-Modell(e) (STEP) – nur in .boardlab`)
  if (board.schematic) missing.push('Schaltplan (gehört in .kicad_sch, nur in .boardlab)')
  if (withProject) { const r = kicadProjectReport(board); written.push(...r.written); approximated.push(...r.approximated); missing.push(...r.missing) } else if (board.rules) missing.push('Entwurfsregeln und Netzklassen (gehören in .kicad_pro)')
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

/** Was beim Schreiben als .kicad_pcb übernommen, angenähert oder weggelassen wird (kurze deutsche Texte).
 *  project: Die Projektdatei (exportKicadProject) wird mit gespeichert – dann gehören ihre Regeln dazu. */
export function exportKicadReport(board: Board, project = false): KicadExportReport {
  return build(board, project).report
}
