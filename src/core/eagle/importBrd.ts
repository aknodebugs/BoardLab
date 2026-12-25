// Platine aus EAGLE (.brd ab Version 6) und Fusion Electronics (.fbrd): XML mit Bauformen, Bauteilen, Signalen und
// Entwurfsregeln. Einmaliger Stand, keine Rückschreibung. Aufbau der Dateien hier:
//   xml.ts XML lesen · brdFile.ts Zahlen, Lagen, Zeichenobjekte · brdRules.ts Regeln und Lagenaufbau ·
//   brdParts.ts Bauformen und Bauteile · brdText.ts Texte · brdPour.ts Kupferflächen
import { isBanned, viaSpan, type Board, type Cutout, type Footprint, type Graphic, type Pad, type Pour, type Shape, type TextItem, type Track, type Vec2, type Via, type Zone } from '../model'
import { boardOutline, chainLoops, circlePoints, dist, drillOutline, drillPos, emptyBBox, growPoly, padOutline, pointInPoly, polyArea, rotate, shapeAreas, shapeBBox } from '../geom'
import { LCSC_KEY } from '../export/jlc'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import { mostCommon } from '../rules'
import { covered, count, buildPart, drawLayer, drawn, readPackage, restrictOf, slotsOf, type Notes, type PartCtx, type Pkg, type Slot } from './brdParts'
import { clamp, cuRank, DRAWN, FREE, isNewId, layerId, local, mapShape, num, placeOf, primOf, r4, rotOf, vertices, yes, type Prim } from './brdFile'
import { schPins } from './brdPins'
import { fillPours, type BrdPour } from './brdPour'
import { readRules } from './brdRules'
import { fillText, placeText } from './brdText'
import { all, parseXml, pick, type XmlNode } from './xml'

/** Dateianfang einer EAGLE-Datei im XML-Format (ab Version 6, auch aus Fusion) */
export const isEagleXml = (head: string) => /<!DOCTYPE\s+eagle\b|<eagle[\s>]/i.test(head)
/** Binärformat bis EAGLE 5: Die Datei beginnt mit dem Startblock 0x10 */
export const isEagleBinary = (b: Uint8Array) => b.length > 48 && b[0] === 0x10 && (b[1] === 0x00 || b[1] === 0x80)
export const EAGLE_OLD = 'Diese Platine stammt aus EAGLE vor Version 6 (altes Binärformat), das BoardLab nicht lesen kann. Bitte die Datei mit EAGLE ab Version 6 oder mit Autodesk Fusion öffnen und neu speichern – dann liegt sie als XML vor und lässt sich hier öffnen.'

const T0 = (p: Vec2) => local(p, FREE)
const real = (v: string | undefined): v is string => !!v && v.trim() !== '' && !/^[?-]+$/.test(v.trim())
/** Zusatzangaben der Bauteile, die für die Platine nichts sagen */
const NOISE = /^(spice.*|popularity|snapeda.*|purchase.*|availability|check_prices|octopart.*|.*(price|stock|url)\b.*|tp_signal_name|_?bom)$/i
const NO = /^(0|no|n|false|nein|off)$/i
const DNP_NAME = /^(dnp|dni|dnf|dns|do[ _-]?not[ _-]?(populate|install|fit|place|stuff|mount)|no[ _-]?(pop|populate|stuff|mount))$/i, FIT_NAME = /^(populate|fitted|mounted|assemble|best(ü|ue)cken)$/i
const DNP_VALUE = /^\(?(dnp|dni|dnf|no[ _-]?pop|not (populated|fitted|mounted|placed|installed)|do not (populate|fit|place|install|mount)|nicht best(ü|ue)ck(t|en)|unbest(ü|ue)ckt)\)?$/i

/** Attribute eines Bauteils unter den Namen, die BoardLab kennt; der Rest bleibt, wie er heißt */
function partProps(attrs: { name: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {}, get = (re: RegExp) => attrs.find(a => re.test(a.name) && real(a.value))?.value.trim()
  const lcsc = attrs.find(a => /^C\d{3,}$/i.test(a.value.trim()) && (LCSC_KEY.test(a.name.replace(/_/g, ' ')) || /lcsc|jlc|supplier/i.test(a.name)))?.value.trim()
  const mpn = get(/^(mpn|mp|manufacturer[ _-]?part([ _-]?(number|no\.?|#))?|mf(r|g)[ _.-]?(part|p\/?n|no\.?|#).*|part[ _-]?number)$/i), man = get(/^(manufacturer([ _-]?name)?|mf|mfr|mfg|hersteller)$/i)
  if (lcsc) out.LCSC = lcsc.toUpperCase()
  if (mpn) out.MPN = mpn
  if (man) out.Manufacturer = man
  const sheet = get(/^data[ _-]?sheet(s|[ _-]?(url|link))?$/i); if (sheet) out.Datasheet = sheet
  for (const a of attrs) if (Object.keys(out).length < 40 && !(a.name in out) && real(a.value) && a.value.length <= 200 && !NOISE.test(a.name)) out[a.name] = a.value.trim()
  return out
}

/** Farbe des Lötstopplacks aus der Vorschau („0xC8FF0000": Deckkraft, Rot, Grün, Blau) */
function maskColor(v: string | undefined): string | undefined {
  const m = /^0x[0-9a-f]{2}([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v ?? ''); if (!m) return undefined
  const c = [1, 2, 3].map(i => parseInt(m[i], 16)), known: [string, number[]][] = [['green', [0, 128, 0]], ['green', [28, 110, 55]], ['red', [255, 0, 0]], ['red', [160, 30, 30]], ['blue', [0, 0, 255]], ['blue', [18, 70, 145]], ['black', [0, 0, 0]], ['black', [40, 40, 40]], ['white', [255, 255, 255]], ['yellow', [255, 255, 0]], ['yellow', [205, 172, 30]], ['purple', [128, 0, 128]], ['purple', [80, 38, 118]]]
  const far = (k: number[]) => k.reduce((s, x, i) => s + (x - c[i]) ** 2, 0)
  return known.sort((a, b) => far(a[1]) - far(b[1]))[0][0]
}

/** Bemaßung der Datei als Linien und Zahl (nur Zeichnung) */
function dimension(n: XmlNode): { shapes: Shape[]; text?: { at: Vec2; t: string; vertical: boolean } } {
  const P = (k: number): Vec2 => ({ x: num(n.a['x' + k]), y: num(n.a['y' + k]) }), a = P(1), b = P(2), c = P(3), w = 0.1, type = n.a.dtype ?? 'parallel', L = (p: Vec2, q: Vec2): Shape => ({ t: 'line', a: p, b: q, w })
  const l = dist(a, b)
  if (!/^(parallel|horizontal|vertical)$/.test(type) || l < 1e-6) return { shapes: [L(a, b), L(b, c)] }
  const u = type === 'horizontal' ? { x: 1, y: 0 } : type === 'vertical' ? { x: 0, y: 1 } : { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
  const foot = (p: Vec2): Vec2 => { const s = (c.x - p.x) * -u.y + (c.y - p.y) * u.x; return { x: p.x - u.y * s, y: p.y + u.x * s } }, fa = foot(a), fb = foot(b), unit = n.a.unit ?? 'mm'
  const v = dist(fa, fb) / ({ mm: 1, inch: 25.4, mil: 0.0254, mic: 0.001 }[unit] ?? 1), t = v.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: clamp(num(n.a.precision, 2), 0, 4) }) + (unit === 'inch' ? ' Zoll' : unit === 'mic' ? ' µm' : ' ' + unit)
  return { shapes: [L(a, fa), L(b, fb), L(fa, fb)], text: { at: { x: (fa.x + fb.x) / 2, y: (fa.y + fb.y) / 2 }, t, vertical: Math.abs(u.y) > Math.abs(u.x) } }
}

/** Name einer Lötbrücke: Kupferflächen zum Schließen mit Lot, kein Teil für die Stückliste (eine Stiftleiste für Steckbrücken schon) */
const JUMPER = /jumper|solder[-_ ]?(bridge|jumper)|l(ö|oe)tbr(ü|ue)cke|(^|[: _-])SJ[_-]?\d/i

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const names = (l: string[], max = 12) => l.slice(0, max).join(', ') + (l.length > max ? ' …' : '')

/** sch = Text des Schaltplans gleichen Namens. In der Platine stehen keine Pinnamen, dort schon. */
export function importEagleBrd(text: string, name = 'Board', sch?: string): Board {
  const root = pick(parseXml(text), 'eagle'), drawing = pick(root, 'drawing'), brd = pick(drawing, 'board')
  if (!root || !drawing) throw new Error('Keine gültige EAGLE-Datei: Der Abschnitt „drawing" fehlt.')
  if (!brd) throw new Error(pick(drawing, 'schematic') ? 'Das ist ein EAGLE- bzw. Fusion-Schaltplan (.sch), keine Platine. Bitte die .brd (Fusion: .fbrd) öffnen.' : pick(drawing, 'library') ? 'Das ist eine EAGLE-Bibliothek (.lbr), keine Platine. Bitte die .brd öffnen.' : 'Diese EAGLE-Datei enthält keine Platine.')
  const warnings: string[] = []

  // ---------- Lagen und Regeln ----------
  const layerTags = all(pick(drawing, 'layers'), 'layer'), layerName = new Map(layerTags.map(l => [layerId(l.a.number), l.a.name ?? '']))
  // Was gedruckt wird, legt in EAGLE erst der Fertigungsauftrag fest. Einziger Hinweis in der Datei: Wer die Lagen mit den
  // Bezeichnern ausgeblendet hat, druckt sie in der Regel auch nicht (an gekauften Platinen nachgesehen).
  const hidden = ['25', '26'].map(id => layerTags.find(l => layerId(l.a.number) === id)).filter(Boolean), hideNames = hidden.length > 0 && hidden.every(l => l!.a.visible === 'no')
  const notes: Notes = { unknown: new Map(), otherLayer: new Map(), pictures: new Map(), layerName, hideNames }
  if (layerTags.some(l => isNewId(l.a.number ?? ''))) warnings.push('Die Datei nutzt das neue Lagenformat von Fusion. BoardLab setzt es nach der Beschreibung um, eine Prüfplatine dafür gab es noch nicht – bitte Lagen und Sperrflächen genau ansehen.')
  const signals = all(pick(brd, 'signals'), 'signal'), elements = all(pick(brd, 'elements'), 'element'), plain = pick(brd, 'plain')?.kids ?? []
  const usedCu = new Set<string>(); for (const s of signals) for (const n of s.kids) { const id = layerId(n.a.layer); if (Number.isFinite(cuRank(id))) usedCu.add(id) }
  const rules = readRules(brd, [...usedCu]), copper = rules.copper.map(l => l.name), cu = new Map(rules.copper.map(l => [l.id, l.name])), top = copper[0], bottom = copper[copper.length - 1]
  const setting = (k: string) => all(pick(drawing, 'settings'), 'setting').find(s => s.a[k] !== undefined)?.a[k], down = setting('verticaltext') === 'down'

  // ---------- Netze ----------
  const nets: string[] = [''], netClass: string[] = ['0'], padNet = new Map<string, number>(), key = (el: string, pad: string) => el + '\u0000' + pad
  for (const s of signals) {
    nets.push(s.a.name ?? ''); netClass.push(s.a.class ?? '0')
    for (const c of all(s, 'contactref')) padNet.set(key(c.a.element ?? '', c.a.pad ?? ''), nets.length - 1)
  }

  // ---------- Bauformen ----------
  const libs = all(pick(brd, 'libraries'), 'library'), pkgNodes = new Map<string, XmlNode>(), pkgs = new Map<XmlNode, Pkg>()
  // zuerst mit der Kennung der Bibliothek, dann als Rückfall nur nach dem Namen: Zwei Bibliotheken dürfen gleich heißen
  for (const exact of [true, false]) for (const l of libs) for (const p of all(pick(l, 'packages'), 'package')) { const k = `${l.a.name}|${exact ? l.a.urn ?? '' : ''}|${p.a.name}`; if (!pkgNodes.has(k)) pkgNodes.set(k, p) }
  const pkgOf = (el: XmlNode): Pkg | undefined => {
    const n = pkgNodes.get(`${el.a.library}|${el.a.library_urn ?? ''}|${el.a.package}`) ?? pkgNodes.get(`${el.a.library}||${el.a.package}`); if (!n) return undefined
    let p = pkgs.get(n); if (!p) pkgs.set(n, p = readPackage(n, notes)); return p
  }

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], footprints: Footprint[] = [], pourCutouts: Cutout[] = [], edge: Shape[] = [], holes: Vec2[][] = []
  const globals = new Map(all(pick(brd, 'attributes'), 'attribute').map(a => [(a.a.name ?? '').toUpperCase(), a.a.value ?? '']))
  const attr = (n: string) => globals.get(n) ?? (n === 'DRAWING_NAME' ? name : undefined)

  // ---------- Zeichnung der Platine ----------
  const mill: Prim[] = [], keepout: Prim[] = [], boardHoles: XmlNode[] = []
  let openMill = 0
  const graph = (q: Prim) => {
    const c = cu.get(q.id)
    if (c) {
      if (q.cutout) { for (const poly of covered(q, T0)) pourCutouts.push({ layer: c, poly, bans: ['pour'] }) }
      else for (const s of drawn(q, T0)) if (s.w > 0 || s.t === 'poly' || s.t === 'circle') graphics.push({ layer: c, shape: s })
      return
    }
    if (Number.isFinite(cuRank(q.id)) || q.cutout) return
    if (q.id === '20') { edge.push(...drawn({ ...q, hatch: undefined }, T0)); return }
    if (q.id === '46') { mill.push(q); return }
    if (q.id === '39' || q.id === '40') { keepout.push(q); return }
    const bans = restrictOf(q, cu)
    if (bans.length) { for (const poly of covered(q, T0)) for (const b of bans) pourCutouts.push({ ...b, poly }); return }
    const layer = drawLayer(q.id, notes)
    if (layer) for (const s of drawn(q, T0)) graphics.push({ layer, shape: s.w > 0 || s.t === 'poly' || s.t === 'circle' && s.fill ? s : { ...s, w: 0.01 } })
  }
  const free = (n: XmlNode, t: string, id: string) => {
    const layer = cu.get(id) ?? drawLayer(id, notes); if (!layer) return
    const item = placeText(n, t, layer, T0({ x: num(n.a.x), y: num(n.a.y) }), rotOf(n.a.rot), down); if (item) texts.push(item)
  }
  for (const n of plain) {
    if (n.tag === 'text') free(n, fillText(n.text, k => attr(k.toUpperCase())), layerId(n.a.layer))
    else if (n.tag === 'hole') boardHoles.push(n)
    else if (n.tag === 'dimension') {
      const layer = drawLayer(layerId(n.a.layer), notes), d = dimension(n); if (!layer) continue
      for (const s of d.shapes) if (s.t === 'line') graphics.push({ layer, shape: { ...s, a: T0(s.a), b: T0(s.b) } })
      if (d.text) texts.push({ layer, text: d.text.t, at: T0(d.text.at), rot: d.text.vertical ? 90 : 0, size: Math.max(0.3, num(n.a.textsize, 1.27)), thickness: 0.1, mirror: false, justify: 'center', vAlign: 'bottom' })
    } else if (DRAWN.test(n.tag)) { const q = primOf(n); if (q) graph(q); else if (n.tag !== 'polygon' && n.tag.startsWith('poly')) count(notes.unknown, n.tag) }
    else if (n.a.layer !== undefined && n.tag !== 'frame') count(notes.unknown, n.tag)
  }
  // Sperrflächen für Bauteile: geschlossene Linienzüge sind Flächen, einzelne Striche sperren nur sich selbst
  for (const id of ['39', '40']) {
    const list = keepout.filter(q => q.id === id), wires = list.filter(q => q.shape.t === 'line' || q.shape.t === 'arc'), loops = chainLoops(wires.map(q => ({ ...drawn(q, T0)[0] })), 0.02)
    for (const poly of [...loops, ...list.filter(q => loops.length ? !wires.includes(q) : true).flatMap(q => covered(q, T0))]) pourCutouts.push({ layer: id === '39' ? top : bottom, poly, bans: ['part'] })
  }
  const milled = slotsOf(mill.map(q => ({ ...q, shape: drawn(q, T0)[0] }))); openMill += milled.open
  let boardMill: Slot[] = milled.slots

  // ---------- Bestückungsvariante ----------
  const defs = all(pick(brd, 'variantdefs'), 'variantdef'), variant = defs.find(v => yes(v.a.current, false))?.a.name
  if (defs.length) warnings.push(variant ? `Übernommen ist die Bestückungsvariante „${variant}"${defs.length > 1 ? `. Außerdem in der Datei: ${names(defs.filter(v => v.a.name !== variant).map(v => `„${v.a.name}"`))}` : ''}.` : `Die Datei enthält Bestückungsvarianten (${names(defs.map(v => `„${v.a.name}"`))}). Übernommen ist die Grundausführung.`)

  // ---------- Bauteile ----------
  const pc: PartCtx = { rules, cu, down, attr: k => attr(k), notes }, lost: string[] = []
  let noPlace = 0
  for (const el of elements) {
    const ref = el.a.name ?? '', rot = rotOf(el.a.rot), pkg = pkgOf(el), v = variant === undefined ? undefined : all(el, 'variant').find(x => x.a.name === variant)
    if (el.a.x === undefined || el.a.y === undefined) noPlace++
    if (!pkg) lost.push(ref || '?')
    const value = (v?.a.value ?? el.a.value ?? '').trim(), place = placeOf(num(el.a.x), num(el.a.y), rot)
    const o = buildPart({ ref, value, lib: `${el.a.library ?? ''}:${el.a.package ?? ''}`, place, rot, el, pkg: pkg ?? { name: '', descr: '', pads: [], prims: [], texts: [], slots: [], openMill: 0 }, net: pad => padNet.get(key(ref, pad)) ?? 0, mill: boardMill }, pc), f = o.f
    const attrs = all(el, 'attribute').map(a => ({ name: a.a.name ?? '', value: a.a.value ?? a.text })).filter(a => a.name && !/^(name|value)$/i.test(a.name))
    f.props = partProps(attrs)
    f.dnp = !yes(v?.a.populate ?? el.a.populate, true) || DNP_VALUE.test(value) || attrs.some(a => (DNP_NAME.test(a.name) && a.value.trim() !== '' && !NO.test(a.value.trim())) || (FIT_NAME.test(a.name) && NO.test(a.value.trim())))
    const pins = f.pads.filter(p => p.type === 'thru' || (p.type === 'smd' && p.layers.some(l => l.endsWith('.Cu')))), one = new Set(pins.map(p => p.num)).size === 1, what = `${f.lib} ${value}`
    if (pins.length && /fiducial|passermarke/i.test(what) && pins.every(p => !p.net)) f.role = 'fiducial'
    else if (one && (/test[-_ ]?(point|pad)|(^|[: ])TP[-_ \dB]/i.test(what) || /^testpad:/i.test(f.lib))) f.role = 'test'
    if (f.role) f.dnp = false
    f.excludeFromBom = !!f.role || !pins.length || attrs.some(a => /^_?bom$/i.test(a.name) && /^(exclude|no|false|0)/i.test(a.value.trim())); f.excludeFromPos = f.excludeFromBom && (!!f.role || !pins.length)
    if (JUMPER.test(what) && pins.length > 1 && !f.pads.some(p => p.type === 'thru' || p.layers.some(l => l.endsWith('.Paste')))) f.excludeFromBom = f.excludeFromPos = true
    footprints.push(f); pourCutouts.push(...o.cutouts); edge.push(...o.edge); holes.push(...o.holes); openMill += pkg?.openMill ?? 0
    if (o.used.length) boardMill = boardMill.filter(s => !o.used.includes(s))
  }
  holes.push(...boardMill.map(s => s.poly))
  if (sch !== undefined) {
    const s = schPins(sch), other = footprints.filter(f => s.get(f.ref) && s.get(f.ref)!.pkg !== f.lib.split(':').slice(1).join(':')).map(f => f.ref)
    for (const f of footprints) if (!other.includes(f.ref)) s.get(f.ref)?.pins.put(f.pads)
    if (other.length) warnings.push(`Der Schaltplan neben der Platine nennt für ${plural(other.length, 'Bauteil', 'Bauteile')} eine andere Bauform (${names(other)}). Pinnamen sind dort nicht übernommen.`)
  }
  if (lost.length) warnings.push(`Zu ${plural(lost.length, 'Bauteil', 'Bauteilen')} fehlt die Bauform in der Datei: ${names(lost)}. Pads und Umriss sind dort leer.`)
  const locked = elements.filter(e => e.a.locked === 'yes').length
  if (locked) warnings.push(`${plural(locked, 'Bauteil ist', 'Bauteile sind')} in EAGLE gegen Verschieben gesperrt. BoardLab kennt diese Sperre nicht – ${locked === 1 ? 'es lässt' : 'sie lassen'} sich hier bewegen.`)

  // ---------- Löcher und große Vias als kleine Bauteile ----------
  const refs = new Set(footprints.map(f => f.ref)); let holeNo = 0
  const holePart = (at: Vec2, pads: Omit<Pad, 'local'>[]) => {
    let ref = ''; while (!ref || refs.has(ref)) ref = `H${++holeNo}`
    refs.add(ref)
    footprints.push({ ref, value: 'Befestigungsloch', lib: 'EAGLE:' + (pads[0].type === 'np_thru' ? 'MountingHole' : 'MountingHole_Pad'), at, rot: 0, side: 'top', pads: pads.map(p => ({ ...p, local: { x: 0, y: 0 } })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: pads.some(p => p.type === 'thru') })
  }
  for (const h of boardHoles) {
    const at = T0({ x: num(h.a.x), y: num(h.a.y) }), d = num(h.a.drill); if (!(d > 0)) continue
    holePart(at, [{ num: '', type: 'np_thru', shape: 'circle', at, rot: 0, size: { x: d, y: d }, rratio: 0, drill: { d }, layers: [...copper, 'F.Mask', 'B.Mask'], net: 0, maskGrow: rules.stopFrame(d), ...(rules.edge ? { clearance: rules.edge } : {}) }])
  }

  // ---------- Leiterbahnen, Vias, Kupferflächen ----------
  const pours: BrdPour[] = [], gone = new Map<string, number>()
  let oddVia = 0, blindVia = 0
  signals.forEach((s, i) => {
    const net = i + 1
    for (const n of s.kids) {
      const id = layerId(n.a.layer), c = cu.get(id)
      if (n.tag === 'contactref') continue
      if (n.tag === 'via') {
        const at = T0({ x: num(n.a.x), y: num(n.a.y) }), drill = num(n.a.drill); if (!(drill > 0)) continue
        const m = /^\s*(\w+)\s*-\s*(\w+)\s*$/.exec(n.a.extent ?? ''), a = cu.get(layerId(m?.[1])), b = cu.get(layerId(m?.[2])), span = a && b ? viaSpan(a, b, copper) : {}
        if (m && (!a || !b)) blindVia++
        const on = span.span ? copper.slice(copper.indexOf(span.span[0]), copper.indexOf(span.span[1]) + 1) : copper, micro = on.length === 2 && copper.length > 2 && rules.isMicro(drill)
        const size = new Map(on.map(l => [l, rules.viaDia(drill, num(n.a.diameter), l !== top && l !== bottom, micro)])), d = Math.min(...size.values()), more = on.filter(l => size.get(l)! > d + 0.005)
        if (n.a.shape && n.a.shape !== 'round') oddVia++
        const open = drill > rules.viaStopLimit + 1e-9 || yes(n.a.alwaysstop, false)
        if (drill >= 2 && !span.span) {
          // Schraubloch mit Kupferring: als Bauteil, damit es als Befestigungsloch gilt
          const grow = rules.stopFrame(size.get(top)!), pad = (dia: number, layers: string[], type: Pad['type']): Omit<Pad, 'local'> => ({ num: '1', type, shape: 'circle', at, rot: 0, size: { x: dia, y: dia }, rratio: 0, layers: [...layers, ...(open ? layers.flatMap(l => (size.get(l) === dia ? l === top ? ['F.Mask'] : l === bottom ? ['B.Mask'] : [] : [])) : [])], net, maskGrow: grow, ...(rules.thermalVias ? {} : { join: { how: 'solid' as const } }) })
          holePart(at, [{ ...pad(d, copper, 'thru'), drill: { d: drill } }, ...more.map(l => pad(size.get(l)!, [l], 'connect'))])
          continue
        }
        vias.push({ at, d: r4(d), drill, net, ...(open ? { tentTop: false, tentBottom: false } : {}), ...span })
        // größerer Ring auf einzelnen Lagen: als Kupferkreis dazu
        for (const l of more) {
          zones.push({ layer: l, net, polys: [circlePoints(at, size.get(l)! / 2)], filled: true })
          if (open && (l === top || l === bottom)) graphics.push({ layer: l === top ? 'F.Mask' : 'B.Mask', shape: { t: 'circle', c: at, r: size.get(l)! / 2 + rules.stopFrame(size.get(l)!), w: 0, fill: true } })
        }
      } else if (n.tag === 'polygon') {
        const w = Math.max(0, num(n.a.width)), pts = vertices(n).map(T0); if (pts.length < 3) continue
        if (!c) { count(gone, id); continue }
        // Die Eckpunkte liegen auf der Mitte des Randstrichs: Das Kupfer reicht eine halbe Strichbreite weiter
        const outline = growPoly(pts, w / 2)
        if (n.a.pour === 'cutout') { pourCutouts.push({ layer: c, poly: outline, bans: ['pour'] }); continue }
        pours.push({ layer: c, net, outline, w, isolate: num(n.a.isolate), relief: yes(n.a.thermals, true), orphans: yes(n.a.orphans, false), rank: num(n.a.rank) || 1, ...(n.a.pour === 'hatch' ? { hatch: num(n.a.spacing) || 1.27 } : {}) })
      } else if (DRAWN.test(n.tag)) {
        if (id === '19') continue // Luftlinie
        const q = primOf(n); if (!q) { if (n.tag.startsWith('poly')) count(notes.unknown, n.tag); continue }
        if (!c) { if (Number.isFinite(cuRank(id))) count(gone, id); else graph(q); continue }
        for (const g of drawn(q, T0)) {
          if (g.t === 'line') tracks.push({ layer: c, a: g.a, b: g.b, w: Math.max(g.w, 0.01), net })
          else if (g.t === 'arc') tracks.push({ layer: c, a: g.a, m: g.m, b: g.b, w: Math.max(g.w, 0.01), net })
          else zones.push({ layer: c, net, polys: shapeAreas(g), filled: true })
        }
      } else if (n.a.layer !== undefined) count(notes.unknown, n.tag)
    }
  })
  if (blindVia) warnings.push(`Bei ${plural(blindVia, 'Via', 'Vias')} ist die Lagenspanne nicht lesbar. BoardLab rechnet sie als durchgehend – Verbindung und Fertigungsdaten bitte prüfen.`)
  if (oddVia) warnings.push(`${plural(oddVia, 'eckiges Via ist', 'eckige Vias sind')} rund übernommen (Kreis innerhalb der Form).`)
  if (gone.size) warnings.push(`Kupfer auf Lagen, die es laut Lagenaufbau nicht gibt, ist nicht übernommen: ${[...gone].map(([id, n]) => `Lage ${id} (${n})`).join(', ')}.`)

  // ---------- Umriss ----------
  const loose: Vec2[][] = [], loops = chainLoops(edge, 0.05, loose), big = (l: Vec2[]) => Math.abs(polyArea(l)), inner = holes.filter(h => !loops.length || big(h) < 0.9 * big(loops[0])).sort((a, b) => big(b) - big(a))
  let { outline, other } = boardOutline(loops.length ? [loops[0], ...[...loops.slice(1), ...inner].sort((a, b) => big(b) - big(a))] : inner)
  const bbox = emptyBBox()
  warnings.push(...looseEdge(loose, 'auf Lage 20 („Dimension")'))
  if (loops.length || inner.length) {
    if (!loops.length) warnings.push('Der Platinenumriss (Lage 20 „Dimension") fehlt. Genommen ist die größte Fräskontur (Lage 46).')
    if (other) warnings.push(`Die Datei enthält ${plural(other, 'weitere geschlossene Kontur', 'weitere geschlossene Konturen')} außerhalb der Platine (z. B. ein Nutzen oder eine Zeichnung). BoardLab nimmt nur die größte.`)
    for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
  } else {
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, bbox)
    for (const f of footprints) for (const p of f.pads) for (const q of padOutline(p)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, bbox)
    if (!Number.isFinite(bbox.minX)) throw new Error(lost.length || noPlace ? 'Diese EAGLE-Datei enthält nur Bauteilnamen und Netze: Bauformen (Abschnitt „libraries"), Lage der Bauteile und Umriss fehlen. Darzustellen ist damit nichts – bitte die vollständige .brd öffnen.' : 'Die EAGLE-Platine ist leer.')
    bbox.minX -= 2; bbox.minY -= 2; bbox.maxX += 2; bbox.maxY += 2
    outline = [[{ x: bbox.minX, y: bbox.minY }, { x: bbox.maxX, y: bbox.minY }, { x: bbox.maxX, y: bbox.maxY }, { x: bbox.minX, y: bbox.maxY }]]
    warnings.push('Kein geschlossener Platinenumriss auf Lage 20 („Dimension") gefunden – Rechteck um alle Elemente angenommen.')
  }

  // ---------- Teile ohne Anschluss, Vorlagen der ganzen Platine ----------
  const inBoard = (p: Vec2) => pointInPoly(p.x, p.y, outline[0]), W = bbox.maxX - bbox.minX, H = bbox.maxY - bbox.minY
  for (const f of [...footprints]) {
    const box = emptyBBox(); for (const g of f.graphics) shapeBBox(g.shape, box)
    const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }, w = box.maxX - box.minX, h = box.maxY - box.minY
    if (!f.pads.length && !inBoard(f.at)) {
      if (Number.isFinite(box.minX) && inBoard(c)) {
        // Logo oder Beschriftung mit Bezugspunkt neben der Platine: Bezugspunkt in die Mitte der Zeichnung
        const d = rotate({ x: c.x - f.at.x, y: c.y - f.at.y }, -f.rot)
        f.at = c; f.localGraphics = f.localGraphics.map(g => ({ ...g, shape: mapShape(g.shape, p => ({ x: p.x - d.x, y: p.y - d.y })) }))
      } else { footprints.splice(footprints.indexOf(f), 1); graphics.push(...f.graphics); texts.push(...f.texts) } // Zeichnungsrahmen neben der Platine
    } else if (f.pads.filter(p => p.type === 'thru').length > 3 && Math.abs(w - W) < Math.max(1.5, 0.03 * W) && Math.abs(h - H) < Math.max(1.5, 0.03 * H) && Math.hypot(c.x - (bbox.minX + bbox.maxX) / 2, c.y - (bbox.minY + bbox.maxY) / 2) < 1.5) {
      // Die Bauform zeichnet den Umriss dieser Platine: Vorlage eines Modulformats, kein Stecker so groß wie die Platine
      f.noBody = f.excludeFromBom = f.excludeFromPos = true
    }
  }

  // ---------- Hinweise zu Resten ----------
  if (openMill) warnings.push(`${plural(openMill, 'Fräslinie auf Lage 46 hat keine Breite und schließt keine Kontur – sie ist', 'Fräslinien auf Lage 46 haben keine Breite und schließen keine Kontur – sie sind')} nicht als Ausfräsung übernommen.`)
  // Langloch länger als der runde Ring der Innenlage, darunter eine fremde Fläche ohne Aussparung an dieser Stelle
  const risky = footprints.flatMap(f => f.pads).filter(p => p.type === 'thru' && p.drill?.w && p.bare?.some(l => {
    if (l === top || l === bottom) return false
    const c = drillPos(p), hole = drillOutline(p, 0, 24)
    return pours.some(q => q.layer === l && q.net !== p.net && pointInPoly(c.x, c.y, q.outline)) && !pourCutouts.some(k => (k.layer === l || k.layer === '*') && isBanned(k, 'pour') && hole.every(v => pointInPoly(v.x, v.y, k.poly)))
  })).length
  if (risky) warnings.push(`${plural(risky, 'Langloch reicht', 'Langlöcher reichen')} auf den Innenlagen über den Kupferring des Pads hinaus. EAGLE hält Flächen dort nur vom Ring frei, nicht vom gefrästen Loch: In Fertigungsdaten aus EAGLE kann die Fräsung eine Innenfläche anschneiden. BoardLab hält beim Füllen Abstand zum ganzen Loch.`)
  for (const [t, n] of notes.unknown) warnings.push(`${n} × <${t}> nicht übernommen (unbekanntes Zeichenelement).`)
  const named = (m: Map<string, number>, count = false) => { const l = [...m].filter(([id]) => +id < 88 || +id > 99); return l.length ? l.slice(0, 8).map(([id, n]) => `„${layerName.get(id) || id}"${count ? ` (${n})` : ''}`).join(', ') + (l.length > 8 ? ' …' : '') : '' }
  if (named(notes.otherLayer)) warnings.push(`Zeichnungen auf eigenen Lagen der Datei sind nicht übernommen: ${named(notes.otherLayer, true)}.`)
  const printed = footprints.some(f => f.texts.some(t => /^[FB]\.(SilkS|Fab)$/.test(t.layer) && t.text === f.ref))
  if (printed || notes.pictures.size) warnings.push(`Welche Lagen gedruckt werden, steht nicht in der Platinendatei, sondern im Fertigungsauftrag. ${printed ? hideNames ? 'Die Bezeichner der Bauteile (Lagen 25 und 26) sind in der Datei ausgeblendet; BoardLab lässt sie deshalb aus dem Bestückungsdruck und führt sie nur zur Dokumentation.' : 'BoardLab nimmt wie die Vorgabe von EAGLE die Lagen 21 und 22 samt den Bezeichnern (25 und 26).' : ''}${notes.pictures.size ? ` Die Zeichnungen auf ${named(notes.pictures)} stehen auf der Seite ihres Bauteils mit im Druck.` : ''}`)

  // ---------- Lötstopp: häufigster Rand gilt für die Platine, Abweichungen stehen am Pad ----------
  const masked = footprints.flatMap(f => f.pads).filter(p => p.maskGrow !== undefined), mask = mostCommon(masked.map(p => r4(p.maskGrow!))) ?? r4(rules.stopFrame(1))
  for (const p of masked) if (Math.abs(p.maskGrow! - mask) < 1e-4) delete p.maskGrow

  const look = maskColor(all(pick(brd, 'mfgpreviewcolors'), 'mfgpreviewcolor').find(c => c.a.name === 'soldermaskcolor')?.a.color)
  let board: Board = {
    maskExpansion: mask, ...(look ? { look: { mask: look } } : {}), name, source: 'eagle', thickness: rules.stack.thickness, copperLayers: copper, copperThickness: rules.stack.copperThickness, ...(rules.stack.stackup ? { stackup: rules.stack.stackup } : {}),
    outline, bbox, graphics, texts, tracks, vias, zones, ...(pourCutouts.length ? { pourCutouts } : {}), footprints, nets, warnings
  }
  board.rules = rules.design(board, netClass)

  // ---------- Versorgungslagen und Flächen ----------
  // Bis EAGLE 6 ließ sich eine Innenlage „$GND" nennen: Sie ist dann ganz mit diesem Signal gefüllt
  for (const [id, l] of cu) { const m = /^\$(.+)$/.exec(layerName.get(id) ?? ''), net = m ? nets.indexOf(m[1]) : -1; if (net > 0) { pours.push({ layer: l, net, outline: outline[0], w: 0.2, isolate: 0, relief: true, orphans: false, rank: 7 }); warnings.push(`Die Innenlage „${layerName.get(id)}" ist in EAGLE eine Versorgungslage. BoardLab füllt sie ganz mit ${nets[net]}.`) } }
  const lineW = Math.max(0, ...edge.map(s => s.w))
  if (pours.length) board = fillPours(board, pours, rules, lineW / 2)
  warnings.push(...rules.warnings)
  if (!footprints.some(f => f.pads.length) && !tracks.length) warnings.push('Die Platine ist leer: keine Bauteile und keine Leiterbahnen gefunden.')
  warnings.push(...besideNote(board, other), ...mainsNote(board))
  return board
}
