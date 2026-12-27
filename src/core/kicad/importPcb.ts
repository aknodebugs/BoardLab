// KiCad-Platine (.kicad_pcb) lesen, Formate von KiCad 4 bis 10. Zeichnungen und Texte stehen in pcbShapes.ts, Pads in
// pcbPads.ts, Regeln, Netzklassen und Lagenaufbau in pcbRules.ts, 3D-Modelle in pcbModels.ts.
import { viaSpan, type Ban, type Board, type Cutout, type Footprint, type Graphic, type Model3D, type Pad, type Pour, type Shape, type TextItem, type Vec2, type Via, type Zone } from '../model'
import { parseSExpr, child, children, num, str, hasAtom, type SExpr } from '../sexpr'
import { add, rotate, boardOutline, capsule, chainLoops, distToSegment, emptyBBox, evenOdd, keyhole, offsetLoops, shapeAreas, shapeBBox, padOutline, unionPolys } from '../geom'
import { trimRings } from '../edit/barrels'
import { dropUnusable } from '../import/usable'
import { refillZones } from '../edit/pour'
import { flag, isHidden, oldOverbar, parseDimension, parseShape, parseTable, parseText, parseTextBox, ptsOf, transformShape, xy, type TextCtx } from './pcbShapes'
import { ownPins, readPad, type PadCtx } from './pcbPads'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import { addOuterLayer, outerLayerNote } from '../import/outerLayers'
import { classDrill, customRules, kicadLook, kicadRules, kicadStackup, readKicadProject } from './pcbRules'
import { EMBED, embeddedFiles, embeddedSums, kicadPlace, readModels } from './pcbModels'

export interface KicadImportOptions {
  /** Inhalt der Projektdatei (.kicad_pro) neben der Platine: Entwurfsregeln, Netzklassen und Textvariablen */
  project?: string
  /** Inhalt der Datei mit eigenen Regeln (.kicad_dru) neben der Platine; sie wird genannt, aber nicht ausgewertet */
  rules?: string
}
/** Formatstand von KiCad 10 */
export const KICAD_10 = 20260206
/** Formatstände: KiCad 5 (gilt, wenn die Datei keinen nennt) und der erste mit anderer Ablage der Bauteile */
const V5 = 20171130, V_TRANSFORM = 20260616
/** Kleinster Randabstand, mit dem Flächen neu gefüllt werden (Fertigungsgrenze) */
const EDGE_MIN = 0.2
/** Lagen ohne Kupfer im Formatstand 3 (2013), Nummern 16 bis 28; die Namen standen dort teils übersetzt */
const TECH3 = ['B.Adhes', 'F.Adhes', 'B.Paste', 'F.Paste', 'B.SilkS', 'F.SilkS', 'B.Mask', 'F.Mask', 'Dwgs.User', 'Cmts.User', 'Eco1.User', 'Eco2.User', 'Edge.Cuts']

/** Womit eine abgeschnittene Datei aufhört */
const PIECE: Record<string, string> = { footprint: 'einem Bauteil', module: 'einem Bauteil', segment: 'einer Leiterbahn', arc: 'einer Leiterbahn', via: 'einem Via', zone: 'einer Kupferfläche', layers: 'der Lagenliste', setup: 'den Einstellungen', net: 'der Netzliste' }

/** Kleinster Abstand der gefüllten Flächen zum Platinenrand; undefined, wenn alle mehr als 1 mm entfernt sind */
function edgeGap(outline: Vec2[][], polys: Vec2[][]): number | undefined {
  const cells = new Map<number, [Vec2, Vec2][]>(), K = (x: number, y: number) => (x + 32768) * 65536 + y + 32768
  for (const l of outline) l.forEach((a, i) => {
    const b = l[(i + 1) % l.length], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y))), seen = new Set<number>()
    for (let k = 0; k <= n; k++) { const x = Math.floor(a.x + (b.x - a.x) * k / n), y = Math.floor(a.y + (b.y - a.y) * k / n); for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) seen.add(K(x + dx, y + dy)) }
    for (const k of seen) { const c = cells.get(k); if (c) c.push([a, b]); else cells.set(k, [[a, b]]) }
  })
  let best = 1
  for (const p of polys) for (const q of p) for (const [a, b] of cells.get(K(Math.floor(q.x), Math.floor(q.y))) ?? []) best = Math.min(best, distToSegment(q, a, b))
  return best < 1 ? best : undefined
}

export function importKicadPcb(text: string, name = 'Board', opts: KicadImportOptions = {}): Board {
  const end = { open: 0 }, all = parseSExpr(text, end), root = all[0]
  if (!Array.isArray(root) || root[0] !== 'kicad_pcb') throw new Error('Keine gültige .kicad_pcb-Datei')
  const warnings: string[] = []
  // Abgebrochene Kopie: Das angefangene letzte Element hat unvollständige Maße und fällt weg, alles danach fehlt ohnehin
  if (end.open) {
    const last = end.open > 1 ? root.pop() : undefined, what = Array.isArray(last) ? PIECE[str(last[0])] ?? 'einer Zeichnung oder Angabe' : ''
    warnings.push(`Die Datei ist abgeschnitten${what ? `, sie endet mitten in ${what}` : ''} – die Klammern gehen nicht auf. Alles danach fehlt, zum Beispiel Bauteile, Leiterbahnen oder Kupferflächen. Bitte neu kopieren oder in KiCad noch einmal speichern und nicht mit diesem Stand bestellen.`)
  } else if (all.length > 1) warnings.push('In der Datei gehen die Klammern nicht auf: Hinter dem Ende der Platine steht noch etwas, das BoardLab nicht liest. Die Datei ist beschädigt, die Platine kann unvollständig sein. Bitte in KiCad noch einmal speichern.')
  const version = num(child(root, 'version')?.[1], V5)
  if (version >= V_TRANSFORM) throw new Error(`Diese Datei ist in einem neueren Format als KiCad 10 gespeichert (Stand ${String(version).replace(/^(\d{4})(\d\d)(\d\d)$/, '$3.$2.$1')}). Bauteile sind darin anders abgelegt, BoardLab würde sie falsch setzen. Bitte eine Fassung aus KiCad 10 oder älter öffnen.`)
  if (version > KICAD_10) warnings.push('Die Datei stammt aus einer Entwicklungsversion nach KiCad 10. Neue Elemente darin kennt BoardLab möglicherweise nicht.')
  const project = opts.project ? readKicadProject(opts.project) : undefined
  if (opts.project && !project) warnings.push('Die Projektdatei (.kicad_pro) ließ sich nicht lesen – Entwurfsregeln und Netzklassen fehlen.')
  const custom = opts.rules ? customRules(opts.rules) : []
  if (custom.length) warnings.push(`Neben der Platine liegt eine Regeldatei (.kicad_dru) mit ${custom.length} ${custom.length === 1 ? 'eigenen Regel' : 'eigenen Regeln'}: ${custom.slice(0, 6).map(n => `„${n}"`).join(', ')}${custom.length > 6 ? ' …' : ''}. BoardLab wertet sie nicht aus – was nur dort steht (etwa Abstände für Netzspannung), ist hier nicht geprüft.`)

  // ---------- Lagen ----------
  // Bis KiCad 5 dürfen Kupferlagen umbenannt sein („Top" statt F.Cu); dort zählt die Nummer, im Formatstand 3 (2013,
  // Innenlagen „Inner1.Cu" … rückwärts gezählt) die Reihenfolge in der Liste
  const cuNames: string[] = [], alias = new Map<string, string>(), ownFile = str(child(root, 'generator')?.[1]) === 'boardlab'
  const rows = (child(root, 'layers') ?? []).slice(1).filter((l): l is SExpr[] => Array.isArray(l)), cu3 = version < 4 ? rows.filter(l => num(l[0], 99) <= 15) : []
  for (const l of rows) {
    const nr = num(l[0], -1), n = str(l[1]), i = cu3.indexOf(l)
    let c = n
    if (i >= 0) c = i === 0 ? 'F.Cu' : i === cu3.length - 1 ? 'B.Cu' : `In${i}.Cu`
    else if (version < 4) c = TECH3[nr - 16] ?? n
    else if (version < 20200922 && nr >= 0 && nr <= 31) c = nr === 0 ? 'F.Cu' : nr === 31 ? 'B.Cu' : `In${nr}.Cu`
    // Von BoardLab geschrieben: Die Benutzerlage trägt den Namen der Lage, für die KiCad kein Gegenstück hat (exportPcb.ts)
    else if (ownFile && n.startsWith('User.') && str(l[3])) c = str(l[3])
    if (c !== n) alias.set(n, c)
    if (c.endsWith('.Cu') && !cuNames.includes(c)) cuNames.push(c)
  }
  const rank = (n: string) => n === 'F.Cu' ? -1 : n === 'B.Cu' ? 1e6 : Number(n.replace(/\D/g, '')) || 0
  cuNames.sort((a, b) => rank(a) - rank(b))
  if (!cuNames.length) cuNames.push('F.Cu', 'B.Cu')
  const added = addOuterLayer(cuNames)
  if (added) warnings.push(outerLayerNote(added, cuNames))
  const isCu = (l: string) => cuNames.includes(l), lay = (l: SExpr | undefined, d = '') => { const n = str(l, d); return alias.get(n) ?? n }
  const resolveLayers = (e: SExpr[] | undefined): string[] => {
    const out = new Set<string>()
    for (const v of (e ?? []).slice(1)) {
      const l = lay(v)
      if (l === '*.Cu') cuNames.forEach(c => out.add(c))
      else if (l === '*In.Cu') cuNames.forEach(c => { if (/^In/.test(c)) out.add(c) })
      else if (l === 'F&B.Cu') { out.add('F.Cu'); out.add('B.Cu') }
      else if (l.startsWith('*.')) { out.add('F' + l.slice(1)); out.add('B' + l.slice(1)) }
      else if (l && l !== 'knockout') out.add(l)
    }
    return [...out]
  }
  const layersOf = (e: SExpr[]) => resolveLayers(child(e, 'layers') ?? child(e, 'layer'))

  const copperThickness: Record<string, number> = {}
  for (const n of cuNames) copperThickness[n] = n === 'F.Cu' || n === 'B.Cu' ? 0.035 : 0.0175
  const setup = child(root, 'setup') ?? []
  for (const l of children(child(setup, 'stackup') ?? [], 'layer')) { const n = lay(l[1]), t = num(child(l, 'thickness')?.[1]); if (isCu(n) && t > 0) copperThickness[n] = t }
  const thickness = num(child(child(root, 'general') ?? [], 'thickness')?.[1], 1.6) || 1.6

  // ---------- Netze ----------
  // Überstrich in Netznamen: Vor KiCad 6 stand dafür „~RESET", seither „~{RESET}" – beim Öffnen stellt auch KiCad um
  if (version < 20210606 && children(root, 'net').some(n => str(n[2]).includes('~'))) {
    const AT: Record<string, number> = { net: 2, net_name: 1, add_net: 1 }
    const walk = (e: SExpr[]) => { const i = AT[str(e[0])]; if (i && typeof e[i] === 'string') e[i] = oldOverbar(str(e[i])); for (const c of e) if (Array.isArray(c)) walk(c) }
    walk(root)
  }
  const nets: string[] = [''], netByNum = new Map<number, number>([[0, 0]]), netByName = new Map<string, number>([['', 0]]), named = version >= 20251028
  const netNamed = (n: string) => { let i = netByName.get(n); if (i === undefined) { i = nets.length; nets.push(n); netByName.set(n, i) } return i }
  for (const n of children(root, 'net')) {
    if (named && n.length < 3) { netNamed(str(n[1])); continue }
    if (num(n[1]) === 0) continue
    netByNum.set(num(n[1]), nets.length); netByName.set(str(n[2]), nets.length); nets.push(str(n[2]))
  }
  let clash = 0
  /** Netz eines Elements. Passen Nummer und Name nicht zusammen (zusammengeführte Platinen), gilt der Name */
  const netOf = (e: SExpr[]): number => {
    const n = child(e, 'net'); if (!n) return 0
    const a = str(n[1]); if (named || !/^-?\d+$/.test(a)) return netNamed(a)
    const i = netByNum.get(Number(a)), name = n.length > 2 ? str(n[2]) : undefined
    if (name === undefined || (i !== undefined && nets[i] === name)) return i ?? 0
    if (i) clash++
    return netNamed(name)
  }

  // ---------- Textvariablen ----------
  const tb = child(root, 'title_block') ?? [], vars: Record<string, string> = { ...project?.vars }
  for (const p of children(root, 'property')) vars[str(p[1])] = str(p[2])
  const textVars = Object.keys(vars).length ? { ...vars } : undefined
  for (const [k, v] of [['title', 'TITLE'], ['date', 'ISSUE_DATE'], ['rev', 'REVISION'], ['company', 'COMPANY']]) vars[v] = str(child(tb, k)?.[1])
  for (const c of children(tb, 'comment')) vars['COMMENT' + str(c[1])] = str(c[2])
  vars.PROJECTNAME ??= name; vars.FILENAME ??= name + '.kicad_pcb'
  const ctx = (e: SExpr[], own?: (n: string) => string | undefined): TextCtx => ({ version, vars: n => own?.(n) ?? (n === 'LAYER' ? lay(child(e, 'layer')?.[1]) : vars[n]) })

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Board['tracks'] = [], vias: Via[] = [], zones: Zone[] = [], pours: Pour[] = [], pourCutouts: Cutout[] = [], footprints: Footprint[] = []
  const freeRing = new Map<Via | Pad, string[]>()
  /** Flächen ohne Füllung: nie gefüllt bzw. gefüllt, aber ohne Ergebnis (alles nicht angeschlossene Inseln) */
  let empty: number[] = [], cleared: number[] = []
  let barcodes = 0, hatched = 0, grid = 0, mixedVia = 0, tinyVia = 0, bald = 0, doubt = 0, counterbore = 0

  const maskStd = num(child(setup, 'pad_to_mask_clearance')?.[1])
  /** Kupferform mit Fenster im Lötstopp: Dort ist sie um ihren eigenen Rand breiter, ohne Angabe um den der Platine */
  const onMask = (e: SExpr[], layer: string, layers: string[], s: Shape): Shape => layer.endsWith('.Mask') && layers.some(isCu) ? { ...s, w: Math.max(0, s.w + 2 * num(child(e, 'solder_mask_margin')?.[1], maskStd)) } : s
  /** Zeichnung auf Kupfer mit Netz ist eine Leiterbahn bzw. Kupferform, alles andere bleibt Zeichnung */
  const draw = (e: SExpr[], out: Graphic[]) => {
    const layers = layersOf(e), net = netOf(e)
    if (/hatch/.test(str(child(e, 'fill')?.[1])) && layers.some(isCu)) hatched++
    for (const layer of layers) for (const s of parseShape(e, layer === 'Edge.Cuts')) {
      if (net > 0 && isCu(layer)) {
        if (s.t === 'line') tracks.push({ layer, a: s.a, b: s.b, w: s.w, net })
        else if (s.t === 'arc') tracks.push({ layer, a: s.a, m: s.m, b: s.b, w: s.w, net })
        else zones.push({ layer, net, polys: shapeAreas(s), filled: true })
      } else out.push({ layer, shape: onMask(e, layer, layers, s) })
    }
  }

  // ---------- Kupferflächen und Sperrbereiche ----------
  /** part: Bezeichner des Bauteils, in dem die Fläche steht (ihre Koordinaten sind auch dort die der Platine) */
  const readZone = (e: SExpr[], part?: string) => {
    const layers = layersOf(e), ko = child(e, 'keepout') ?? (child(e, 'placement') ? [] : undefined), loops = children(e, 'polygon').map(p => ptsOf(child(p, 'pts'))).filter(p => p.length >= 3)
    // Das erste Vieleck ist der Umriss, alle weiteren sind Aussparungen darin
    const outline = loops.length ? keyhole(loops[0], loops.slice(1)) : []
    if (ko) {
      // Sperrzone: KiCad verbietet Leiterbahnen, Vias, Pads, Kupferflächen und Bauteile einzeln
      const bans = ([['tracks', 'track'], ['vias', 'via'], ['pads', 'pad'], ['copperpour', 'pour'], ['footprints', 'part']] as const).filter(([k]) => str(child(ko, k)?.[1]) === 'not_allowed').map(([, b]) => b as Ban), only = bans.length === 1 && bans[0] === 'pour'
      // „*.Cu" bleibt eine Fläche für alle Kupferlagen, statt je Lage eine
      if (bans.length && outline.length) for (const layer of (child(e, 'layers') ?? []).includes('*.Cu') ? ['*'] : layers.filter(isCu)) pourCutouts.push({ layer, poly: outline, ...(only ? {} : { bans }), ...(part ? { part } : {}) })
      return
    }
    // Nummer und Name können sich nach dem Zusammenführen von Platinen widersprechen: Der Name gilt
    const nn = child(e, 'net_name'), net = nn && str(nn[1]) ? netNamed(str(nn[1])) : netOf(e), min = num(child(e, 'min_thickness')?.[1]) || 0.25
    const cp = child(e, 'connect_pads') ?? [], mode = Array.isArray(cp[1]) ? '' : str(cp[1]), fl = child(e, 'fill') ?? [], of = (k: string) => num(child(fl, k)?.[1]), islands = of('island_removal_mode')
    const tear = !!child(child(e, 'attr') ?? [], 'teardrop')
    if (!tear && layers.some(isCu) && str(child(fl, 'mode')?.[1]) === 'hatch') grid++
    // Bis KiCad 5 ist die Füllung um die halbe Mindestbreite kleiner gespeichert und wird mit dieser Strichbreite umrandet
    const stroked = version < 20250210 && flag(e, 'filled_areas_thickness') !== false
    const fills = new Map<string, { outer: Vec2[]; holes: Vec2[][] }[]>(), put = (l: string, a: { outer: Vec2[]; holes: Vec2[][] }[]) => { const f = fills.get(l); if (f) f.push(...a); else fills.set(l, a) }
    for (const f of children(e, 'filled_polygon')) { const p = ptsOf(child(f, 'pts')); if (p.length >= 3) put(lay(child(f, 'layer')?.[1]) || layers[0], stroked ? evenOdd(offsetLoops([p], min / 2)) : [{ outer: p, holes: [] }]) }
    if (!fills.size) for (const f of children(e, 'fill_segments')) { const seg = children(f, 'pts').map(ptsOf).filter(p => p.length > 1).map(p => capsule(p[0], p[1], min / 2, 16)); if (seg.length) put(lay(child(f, 'layer')?.[1]) || layers[0], evenOdd(unionPolys(seg))) }
    for (const layer of layers) {
      const areas = fills.get(layer)
      if (!isCu(layer)) {
        // Fläche auf Lötstopp, Druck oder Paste: Zeichnung
        for (const poly of areas ? areas.map(a => keyhole(a.outer, a.holes)) : outline.length ? [outline] : []) graphics.push({ layer, shape: { t: 'poly', pts: poly, w: 0, fill: true } })
        continue
      }
      const holes = areas?.some(a => a.holes.length) ? { holes: areas.map(a => a.holes) } : {}
      if (tear) { if (areas) zones.push({ layer, net, polys: areas.map(a => a.outer), ...holes, filled: true, tear: true }); continue }
      if (areas) zones.push({ layer, net, polys: areas.map(a => a.outer), ...holes, filled: true, ...(outline.length ? { pour: pours.length } : {}) })
      else if (outline.length) (flag(fl, 'yes') ? cleared : empty).push(pours.length)
      if (outline.length) pours.push({
        layer, net, outline, clearance: num(child(cp, 'clearance')?.[1]), edgeClearance: 0.3, minWidth: min,
        connect: mode === 'yes' ? 'solid' : mode === 'no' ? 'none' : 'relief', ...(mode === 'thru_hole_only' ? { connectSmd: 'solid' as const } : {}),
        thermalGap: of('thermal_gap') || 0.5, spokeWidth: of('thermal_bridge_width') || 0.5,
        removeIslands: islands !== 1, ...(islands === 2 && of('island_area_min') > 0 ? { islandMin: of('island_area_min') } : {}), priority: num(child(e, 'priority')?.[1])
      })
    }
  }

  // ---------- Vias ----------
  // Lötstopp über Vias: eigene Angabe, sonst die der Platine; vor KiCad 9 ein Haken bei den Fertigungsdaten
  const tentOf = (e: SExpr[] | undefined): { front?: boolean; back?: boolean } => {
    const t = e && child(e, 'tenting'); if (!t) return {}
    // alte Form: nur Genanntes gilt; neue Form: yes, no oder none (= wie die Platine)
    const of = (k: string) => { if (!t.some(Array.isArray)) return hasAtom(t, k) || undefined; const v = str(child(t, k)?.[1]); return v === 'yes' ? true : v === 'no' ? false : undefined }
    return { front: of('front'), back: of('back') }
  }
  const tentAll = tentOf(setup), open = /^(true|yes)$/.test(str(child(child(setup, 'pcbplotparams') ?? [], 'viasonmask')?.[1])), std = child(setup, 'tenting') ? { front: !!tentAll.front, back: !!tentAll.back } : { front: !open, back: !open }
  const drillOf = classDrill(root, project), deeper = (e: SExpr[]) => ['backdrill', 'tertiary_drill', 'front_post_machining', 'back_post_machining'].some(k => child(e, k))
  const readVia = (e: SExpr[]) => {
    const own = tentOf(e), top = own.front ?? std.front, bottom = own.back ?? std.back, ls = resolveLayers(child(e, 'layers')), d = num(child(e, 'size')?.[1])
    // je Lage verschieden große Ringe: überall der kleinste (sichere Seite)
    const sizes = [d, ...children(child(e, 'padstack') ?? [], 'layer').map(l => num(child(l, 'size')?.[1])).filter(v => v > 0)]
    if (sizes.some(v => Math.abs(v - d) > 1e-6)) mixedVia++
    // „tenting none" am Via: KiCad 9 meint damit offen, KiCad 10 liest es als „wie die Platine"
    if (child(e, 'tenting')?.[1] === 'none' && (top || bottom)) doubt++
    // Ohne Angabe der Art geht ein Via immer durch die ganze Platine, gleich welche Lagen dabeistehen
    const micro = e.includes('micro'), part = micro || e.includes('blind') || e.includes('buried'), net = netOf(e), drill = num(child(e, 'drill')?.[1]) || drillOf(nets[net], micro)
    if (drill < 0.05) tinyVia++
    if (deeper(e)) counterbore++
    const v: Via = { at: xy(child(e, 'at')), d: Math.min(...sizes), drill, net, ...(top ? {} : { tentTop: false }), ...(bottom ? {} : { tentBottom: false }), ...(part && ls.length > 1 ? viaSpan(ls[0], ls[ls.length - 1], cuNames) : {}) }
    const ends = flag(e, 'start_end_only')
    if (ends || flag(e, 'remove_unused_layers')) freeRing.set(v, cuNames.filter(l => !(ends || flag(e, 'keep_end_layers')) || (l !== cuNames[0] && l !== cuNames[cuNames.length - 1])))
    vias.push(v)
  }

  // ---------- Bauteile ----------
  const files = embeddedFiles(root), sums = embeddedSums(root), models3d: Model3D[] = [], stepData: Record<string, Uint8Array> = {}
  const boardPaste = { margin: num(child(setup, 'pad_to_paste_clearance')?.[1]), ratio: num(child(setup, 'pad_to_paste_clearance_ratio')?.[1]) }
  const readFootprint = (e: SExpr[]): Footprint => {
    const atE = child(e, 'at'), at = xy(atE), rot = num(atE?.[3]), side = lay(child(e, 'layer')?.[1], 'F.Cu').startsWith('B.') ? 'bottom' : 'top', lib = str(e[1])
    const place = (p: Vec2) => add(rotate(p, rot), at), props: Record<string, string> = {}, fpTexts: TextItem[] = [], fpGraphics: Graphic[] = [], localGraphics: Graphic[] = []
    let ref = '', value = ''
    for (const c of children(e, 'fp_text')) { if (str(c[1]) === 'reference') ref = str(c[2]); else if (str(c[1]) === 'value') value = str(c[2]) }
    // Der Bezeichner steht in ref; als Feld daneben würde er beim Umbenennen veralten. Den Wert hält schematic/fields.ts gleich
    for (const c of children(e, 'property')) { const k = str(c[1]), v = str(c[2]); if (k === 'Reference') ref = v; else { props[k] = v; if (k === 'Value') value = v } }
    const own = (n: string): string | undefined => n === 'REFERENCE' ? ref : n === 'VALUE' ? value : n === 'FOOTPRINT_NAME' ? lib.split(':').pop() : n === 'FOOTPRINT_LIBRARY' ? lib.split(':')[0] : props[n] ?? props[Object.keys(props).find(k => k.toUpperCase() === n) ?? '']
    const showOwn = (e2: SExpr[], raw: string) => { if (isHidden(e2)) return; const t = parseText(e2, raw, ctx(e2, own), place, true); if (t) fpTexts.push(t) }
    const local = (layer: string, shape: Shape) => { localGraphics.push({ layer, shape }); fpGraphics.push({ layer, shape: transformShape(shape, at, rot) }) }
    /** Text aus dem Bauteilsystem auf die Platine setzen (Textkästen, Tabellen, Bemaßungen) */
    const move = (t: TextItem | undefined) => { if (t) { const { glyphs: _, ...rest } = t; fpTexts.push({ ...rest, at: place(t.at), rot: t.rot + rot }) } }
    const pads: Pad[] = [], cuProps: string[] = [], pc: PadCtx = { version, copper: cuNames, net: netOf, layers: resolveLayers, at, rot, fp: e }
    for (const c of e) {
      if (!Array.isArray(c)) continue
      const h = str(c[0])
      if (h === 'fp_text') showOwn(c, str(c[2]).replace(/%R/g, ref).replace(/%V/g, value))
      else if (h === 'property') { if (child(c, 'at') && child(c, 'layer')) showOwn(c, str(c[2])) }
      else if (h === 'pad') {
        const r = readPad(c, pc), q = r.pads[0]
        // Loch mit Hülse, aber ohne Ring und ohne Netz (Schraub- und Rastlöcher): fertigt jeder als Loch ohne Hülse
        if (q.type === 'thru' && q.drill && !q.net && r.pads.length === 1 && q.size.x <= q.drill.d + 0.01 && q.size.y <= (q.drill.w ?? q.drill.d) + 0.01) { q.type = 'np_thru'; bald++ }
        for (const p of r.pads) {
          if ((boardPaste.margin || boardPaste.ratio) && p.layers.some(isCu) && p.layers.some(l => l.endsWith('.Paste'))) { if (p.pasteMargin === undefined && boardPaste.margin) p.pasteMargin = boardPaste.margin; if (p.pasteRatio === undefined && boardPaste.ratio) p.pasteRatio = boardPaste.ratio }
          pads.push(p)
        }
        if (r.unused.length) freeRing.set(q, r.unused)
        if (deeper(c)) counterbore++
        if (q.type !== 'np_thru' && (q.type === 'thru' || q.layers.some(isCu))) cuProps.push(r.prop)
      } else if (h === 'fp_text_box') { const layer = lay(child(c, 'layer')?.[1]), b = parseTextBox(c, str(c[1]), ctx(c, own)); b.shapes.forEach(s => local(layer, s)); if (!isHidden(c)) move(b.text) }
      else if (h === 'table') { const t = parseTable(c, ctx(c, own)); t.shapes.forEach(s => local(lay(t.layer), s)); t.texts.forEach(move) }
      else if (h === 'dimension') {
        // Bemaßungen stehen auch im Bauteil in Platinenkoordinaten
        const t = parseDimension(c, ctx(c, own)), layer = lay(t.layer), back = rotate({ x: -at.x, y: -at.y }, -rot)
        for (const shape of t.shapes) { fpGraphics.push({ layer, shape }); localGraphics.push({ layer, shape: transformShape(shape, back, -rot) }) }
        fpTexts.push(...t.texts)
      } else if (h === 'zone') readZone(c, ref)
      else if (h === 'barcode') barcodes++
      else if (h.startsWith('fp_')) { const ls = layersOf(c); for (const layer of ls) for (const s of parseShape(c, layer === 'Edge.Cuts')) local(layer, onMask(c, layer, ls, s)) }
    }
    ownPins(pads, version)
    // Rolle nur, wenn jedes Kupfer-Pad sie trägt: Ein IC mit eingebetteten lokalen Passermarken oder ein Stecker mit
    // einem Prüf-Pad bleibt ein normales Bauteil (Stückliste, Bestückung)
    const role: Footprint['role'] = !cuProps.length ? undefined : cuProps.every(x => /^pad_prop_fiducial/.test(x)) ? 'fiducial' : cuProps.every(x => x === 'pad_prop_testpoint') ? 'test' : undefined
    const attr = child(e, 'attr') ?? [], descr = str(child(e, 'descr')?.[1]), tags = str(child(e, 'tags')?.[1]), virtual = hasAtom(attr, 'virtual'), models = readModels(e)
    // Ohne Angabe entscheidet, ob die Anschlüsse überwiegend durchgesteckt sind (ein SMD-Teil mit Haltestiften bleibt SMD)
    const smd = new Set(pads.filter(p => p.type === 'smd' && p.num && p.layers.some(isCu)).map(p => p.num)), thru = new Set(pads.filter(p => p.type === 'thru' && !smd.has(p.num)).map(p => p.num))
    const f: Footprint = {
      ref, value, lib, ...(descr || tags ? { descr: [descr, tags].filter(Boolean).join(' | ') } : {}), at, rot, side,
      pads, graphics: fpGraphics, localGraphics, texts: fpTexts, models, props,
      dnp: hasAtom(attr, 'dnp') || flag(e, 'dnp', 2) === true,
      excludeFromBom: virtual || hasAtom(attr, 'exclude_from_bom'), excludeFromPos: virtual || hasAtom(attr, 'exclude_from_pos_files'),
      tht: hasAtom(attr, 'through_hole') || (!hasAtom(attr, 'smd') && thru.size > 0 && thru.size >= smd.size),
      ...(flag(e, 'locked', 2) ? { locked: true } : {}), ...(role ? { role } : {}), ...(child(e, 'net_tie_pad_groups') || (version <= 20220815 && /^net tie/i.test(tags)) ? { netTie: true } : {})
    }
    const inner = models.some(m => m.path.startsWith(EMBED)) ? embeddedFiles(e) : files, innerSums = inner === files ? sums : embeddedSums(e)
    for (const m of models) {
      if (!m.path.startsWith(EMBED) || m.hide) continue
      const n = m.path.slice(EMBED.length), d = files.get(n) ?? inner.get(n), key = 'embed:' + n, sum = sums.get(n) ?? innerSums.get(n)
      if (!d || !/\.(step|stp|stpz)$/i.test(n)) continue
      stepData[key] = d; models3d.push({ key, name: n, ...kicadPlace(f, m), ...(sum ? { sum } : {}) })
    }
    return f
  }

  for (let i = 1; i < root.length; i++) {
    const e = root[i]
    if (!Array.isArray(e)) continue
    const h = str(e[0])
    if (h === 'segment' || h === 'arc') {
      const ls = layersOf(e), layer = ls.find(isCu); if (!layer) continue // von Hand auf eine Lage ohne Kupfer gelegt: liest auch KiCad nicht
      const t = { a: xy(child(e, 'start')), b: xy(child(e, 'end')), w: num(child(e, 'width')?.[1]) }, m = child(e, 'mid')
      tracks.push({ layer, ...t, ...(h === 'arc' && m ? { m: xy(m) } : {}), net: netOf(e) })
      // Leiterbahn mit freigestelltem Lötstopp
      for (const l of ls) if (l.endsWith('.Mask')) graphics.push({ layer: l, shape: onMask(e, l, ls, h === 'arc' && m ? { t: 'arc', a: t.a, m: xy(m), b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w }) })
    } else if (h === 'via') readVia(e)
    else if (h === 'zone') readZone(e)
    else if (h === 'footprint' || h === 'module') footprints.push(readFootprint(e))
    // Texte der Platine sind immer sichtbar, „hide" gibt es nur an Bauteilen
    else if (h === 'gr_text') { const t = parseText(e, str(e[1]).replace(/%R/g, '${REFERENCE}').replace(/%V/g, '${VALUE}'), ctx(e)); if (t) texts.push({ ...t, layer: lay(t.layer) }) }
    else if (h === 'gr_text_box') { const layer = lay(child(e, 'layer')?.[1]), b = parseTextBox(e, str(e[1]), ctx(e)); b.shapes.forEach(shape => graphics.push({ layer, shape })); if (b.text && !isHidden(e)) texts.push(b.text) }
    else if (h === 'table' || h === 'dimension') { const t = (h === 'table' ? parseTable : parseDimension)(e, ctx(e)); t.shapes.forEach(shape => graphics.push({ layer: lay(t.layer), shape })); texts.push(...t.texts) }
    else if (h.startsWith('gr_')) draw(e, graphics)
    else if (h === 'barcode') barcodes++
  }
  if (barcodes) warnings.push(`${barcodes} Strichcode(s) im Aufdruck werden nicht übernommen.`)
  if (hatched) warnings.push(`${hatched} schraffierte Kupferform(en) werden nur als Umriss übernommen.`)
  if (bald) warnings.push(`${bald} Bohrung(en) ohne Kupferring und ohne Netz gelten als Löcher ohne Hülse (NPTH).`)
  if (tinyVia) warnings.push(`${tinyVia} Via(s) haben in der Datei keine echte Bohrung (unter 0,05 mm). So kann sie niemand fertigen, und Strom- und Wärmewerte dieser Vias stimmen nicht. Bitte die Bohrung in den Vias eintragen.`)
  if (mixedVia) warnings.push(`${mixedVia} Via(s) haben je Lage einen anderen Durchmesser. BoardLab nimmt überall den kleinsten.`)
  if (counterbore) warnings.push(`${counterbore} Bohrung(en) sind in der Datei aufgebohrt oder angesenkt (Backdrill, Senkung). BoardLab zeigt und fertigt sie als normale Bohrung – beim Fertiger eigens angeben.`)
  if (doubt) warnings.push(`${doubt} Via(s) tragen beim Lötstopp die Angabe „none". KiCad 9 lässt sie damit offen, KiCad 10 behandelt sie wie die übrigen Vias der Platine. BoardLab macht es wie KiCad 10 (abgedeckt) – bitte prüfen, falls sie offen sein sollen.`)
  if (clash) warnings.push(`Bei ${clash} Pad(s) passen Netznummer und Netzname in der Datei nicht zusammen. BoardLab nimmt den Namen – die Verbindungen dieser Pads bitte prüfen.`)
  if (grid) warnings.push(`${grid} Kupferfläche(n) sind als Gitter gefüllt. BoardLab zeigt sie so, beim Neufüllen werden sie zu vollen Flächen.`)

  // ---------- Kontur ----------
  const edge: Shape[] = graphics.filter(g => g.layer === 'Edge.Cuts').map(g => g.shape)
  for (const f of footprints) for (const g of f.graphics) if (g.layer === 'Edge.Cuts') edge.push(g.shape)
  const loose: Vec2[][] = []
  let { outline, other } = boardOutline(chainLoops(edge, 0.02, loose))
  const bbox = emptyBBox()
  warnings.push(...looseEdge(loose, 'auf Edge.Cuts'))
  if (other) warnings.push(`Die Datei enthält ${other} weitere geschlossene Kontur(en) außerhalb der Platine (mehrere Platinen in einem Blatt?). BoardLab zeigt und exportiert nur die größte.`)
  if (outline.length) {
    for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
  } else {
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, bbox)
    for (const f of footprints) for (const p of f.pads) for (const q of padOutline(p)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, bbox)
    if (!Number.isFinite(bbox.minX)) { bbox.minX = 0; bbox.minY = 0; bbox.maxX = 50; bbox.maxY = 30 }
    bbox.minX -= 2; bbox.minY -= 2; bbox.maxX += 2; bbox.maxY += 2
    outline = [[{ x: bbox.minX, y: bbox.minY }, { x: bbox.maxX, y: bbox.minY }, { x: bbox.maxX, y: bbox.maxY }, { x: bbox.minX, y: bbox.maxY }]]
    warnings.push('Keine geschlossene Platinenkontur (Edge.Cuts) gefunden – Rechteck um alle Elemente angenommen.')
  }

  // ---------- Regeln ----------
  const look = kicadLook(root), stackup = kicadStackup(root, cuNames)
  let board: Board = {
    maskExpansion: child(setup, 'pad_to_mask_clearance') ? num(child(setup, 'pad_to_mask_clearance')?.[1]) : undefined,
    name, source: 'kicad', thickness, copperLayers: cuNames, copperThickness, ...(look ? { look } : {}), ...(stackup ? { stackup } : {}),
    outline, bbox, graphics, texts, tracks, vias, zones, pours: pours.length ? pours : undefined, pourCutouts: pourCutouts.length ? pourCutouts : undefined, footprints, nets, warnings, ...(textVars ? { textVars } : {}),
    ...(models3d.length ? { models3d, stepData } : {})
  }
  // vor den Rechnungen am Umriss: Eine verirrte Ecke in 90 m Entfernung hielte sie minutenlang auf
  dropUnusable(board)
  const rules = kicadRules(root, board, project)
  if (rules) board.rules = rules
  // Der eigene Abstand eines Pads ersetzt den der Netzklasse, nie den Mindestabstand der Platine
  const least = project?.rules.min_clearance ?? num(child(setup, 'clearance_min')?.[1])
  if (least > 0) for (const f of footprints) for (const p of f.pads) if (p.clearanceOnly && p.clearance! < least) p.clearance = least
  if (pours.length) {
    // −0,01 in der Projektdatei heißt „nach der Strichbreite der Kontur" (alte Dateien), also keine Angabe
    const own = project?.rules.min_copper_edge_clearance, gap = (own !== undefined && own >= 0 ? own : undefined) ?? edgeGap(outline, zones.filter(z => z.pour !== undefined).flatMap(z => z.polys)) ?? 0.5
    const edgeClearance = Math.min(Math.max(EDGE_MIN, Math.round(gap * 100) / 100), project ? Infinity : 0.5)
    for (const p of pours) { p.edgeClearance = edgeClearance; if (!(p.clearance > 0)) p.clearance = rules?.clearance ?? 0.2 }
  }
  if (freeRing.size) board = trimRings(board, { via: v => freeRing.get(v) ?? [], pad: p => freeRing.get(p) ?? [] })
  // Hat in der ganzen Datei keine Fläche eine Füllung, wurde sie nie gefüllt – auch wenn „fill yes" dabeisteht
  if (cleared.length && !zones.some(z => z.pour !== undefined)) { empty = [...empty, ...cleared].sort((a, b) => a - b); cleared = [] }
  if (empty.length) {
    // nicht gefüllte Flächen nach den Regeln der Datei füllen, vorhandene Füllungen bleiben, wie sie sind
    const keep = zones.map(({ pour: _, ...z }) => z), r = refillZones({ ...board, pours: empty.map(i => pours[i]), zones: keep }).board
    board = { ...board, zones: [...zones, ...r.zones.slice(keep.length).map(z => ({ ...z, pour: empty[z.pour!] }))] }
    warnings.push(`${empty.length} Kupferfläche(n) waren in der Datei nicht gefüllt. BoardLab hat sie nach den gespeicherten Regeln gefüllt.`)
  }
  warnings.push(...besideNote(board, other), ...mainsNote(board))
  return board

}
