// Import des Altium-Designer-Formats (.PcbDoc): Binärdatei (OLE-Container) oder Textfassung („PCB ASCII File").
// Gelesen wird in Stufen: Datei (pcbFile) → Zeichenobjekte (pcbObjects), Lagenaufbau (pcbStack), Regeln (pcbRules) → hier
// entsteht daraus die Platine.
import { viaSpan } from '../model'
import type { Ban, Board, Cutout, Footprint, Graphic, Model3D, Pad, Pour, Shape, SolidBody, TextItem, Track, Vec2, Zone } from '../model'
import { add, boardOutline, chainLoops, circlePoints, customPad, distToSegment, emptyBBox, keyhole, padOutline, pointInPoly, polyArea, rotate, shapeAreas, shapeBBox, uniteAreas } from '../geom'
import { trimRings } from '../edit/barrels'
import { turn360 } from '../import/number'
import { dropUnusable } from '../import/usable'
import { orderByFills, refillZones } from '../edit/pour'
import { LCSC_KEY } from '../export/jlc'
import { besideNote, mainsNote } from '../import/boardNotes'
import { looseEdge } from '../import/looseEdge'
import { isAltiumAscii, num, openPcbFile, truthy, unit, type PcbFile, type Props } from './pcbFile'
import { contour, layerId, readObjects, type PBase, type PForm, type PPad } from './pcbObjects'
import { readRules, type RuleObj } from './pcbRules'
import { readStack } from './pcbStack'
import { placeAltiumText } from './pcbText'

export function isAltiumPcbDoc(bytes: Uint8Array): boolean {
  return bytes.length > 8 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0 || isAltiumAscii(bytes)
}

const isCu = (l: string) => l.endsWith('.Cu')
const KEEPOUT = 56, MULTI = 74
/** Angaben, die für die Platine nichts sagen: Links, Preise, Kennungen der Datenbanken */
const NOISE = /^(componentlink\d|octopart|customcomponentid|homepage|snapeda|check_prices|purchase|price|availability|latestrevision|published|packagereference|note$|radiation|.*\burl$|.*(price|stock)\b)/i
const real = (v: string | undefined): v is string => !!v && v.trim() !== '' && !/^[=*?-]/.test(v.trim())

/** Parameter der Bauteile (neuere Dateien): Kennung des Bauteils → Name und Wert in der Reihenfolge der Datei */
function readParams(file: PcbFile): Map<string, { name: string; value: string }[]> {
  const out = new Map<string, { name: string; value: string }[]>()
  let cur: { name: string; value: string }[] | undefined
  for (const p of file.props('PrimitiveParameters')) {
    if (p.PRIMITIVEID !== undefined) { cur = out.get(p.PRIMITIVEID); if (!cur) out.set(p.PRIMITIVEID, cur = []) }
    else if (cur && p.NAME) cur.push({ name: p.NAME.trim(), value: (p.VALUE ?? '').trim() })
  }
  return out
}
/** Zusatzangaben eines Bauteils unter den Namen, die BoardLab kennt (MPN, Manufacturer, LCSC); der Rest bleibt, wie er heißt */
function partProps(c: Props, params: { name: string; value: string }[]): Record<string, string> {
  const out: Record<string, string> = {}
  const get = (re: RegExp) => params.find(p => re.test(p.name) && real(p.value))?.value ?? ''
  if (c.SOURCEDESCRIPTION) out.Description = c.SOURCEDESCRIPTION
  if (c.SOURCELIBREFERENCE) out.LibRef = c.SOURCELIBREFERENCE
  if (c.FOOTPRINTDESCRIPTION) out.Footprint = c.FOOTPRINTDESCRIPTION
  const mpn = get(/^(mpn|mp|manufacturer[ _]?part([ _]?(number|no\.?|#))?([ _]?1)?|mfr[ _.]?(part|p\/?n|no\.?|#).*|part[ _]?number)$/i), man = get(/^(manufacturer([ _]?(name|1))?|mfr|mf|hersteller)$/i)
  if (mpn) out.MPN = mpn
  if (man) out.Manufacturer = man
  let lcsc = params.find(p => /^C\d{3,}$/i.test(p.value) && (LCSC_KEY.test(p.name) || /lcsc|jlc|supplier/i.test(p.name)))?.value
  for (let i = 1; i < 6 && !lcsc; i++) if (/lcsc|jlc|立创/i.test(get(new RegExp(`^supplier[ _]?${i}$`, 'i')))) lcsc = get(new RegExp(`^supplier[ _]?part[ _]?number[ _]?${i}$`, 'i'))
  if (lcsc && /^C\d+$/i.test(lcsc)) out.LCSC = lcsc.toUpperCase()
  for (const p of params) if (Object.keys(out).length < 40 && !(p.name in out) && real(p.value) && p.value.length <= 200 && !NOISE.test(p.name)) out[p.name] = p.value
  return out
}
/** „Nicht bestücken" steht in Altium im Projekt (Varianten), nicht in der Platine. Manche führen es als Parameter am Bauteil. */
const unfitted = (params: { name: string; value: string }[]): boolean => params.some(p => /^(dnp|dni|dnf|do[ _-]?not[ _-]?(populate|place|install|fit|mount))$/i.test(p.name) ? /^(1|x|y|yes|ja|true|dnp|dni|dnf)$/i.test(p.value) : /^(fitted|populated?|mounted|bestückt)$/i.test(p.name) && /^(0|n|no|nein|false|not fitted|dnp|dni|dnf)$/i.test(p.value))
const colorOf = (v: string | undefined): string | undefined => { const n = Math.round(num(v, -1)); return n >= 0 && n <= 0xffffff ? '#' + [n & 255, n >> 8 & 255, n >> 16 & 255].map(x => x.toString(16).padStart(2, '0')).join('') : undefined }

type Form = Pick<Pad, 'shape' | 'size' | 'rratio' | 'poly'>
function formOf(f: PForm): Form {
  const size = { x: f.w, y: f.h }
  if (f.shape === 3) { const a = f.w / 2, b = f.h / 2, c = Math.min(f.w, f.h) / 4; return { rratio: 0, ...customPad([{ x: -a + c, y: -b }, { x: a - c, y: -b }, { x: a, y: -b + c }, { x: a, y: b - c }, { x: a - c, y: b }, { x: -a + c, y: b }, { x: -a, y: b - c }, { x: -a, y: -b + c }]) } }
  return { shape: f.shape === 2 ? 'rect' : f.shape === 9 ? 'roundrect' : Math.abs(f.w - f.h) < 1e-4 ? 'circle' : 'oval', size, rratio: f.shape === 9 ? f.rr : 0.25 }
}
/** Umriss der Form im Pad-System (auch wenn ein ganzes Pad übergeben wird) */
const outlineOf = ({ shape, size, rratio, poly }: Form, grow = 0) => padOutline({ at: { x: 0, y: 0 }, rot: 0, shape, size, rratio, poly }, grow)
const inside = (a: PForm, b: PForm) => { const o = outlineOf(formOf(b), 0.002); return outlineOf(formOf(a)).every(p => pointInPoly(p.x, p.y, o)) }

export function importAltiumPcbDoc(bytes: Uint8Array, name = 'Board'): Board {
  const file = openPcbFile(bytes), recs = file.props('Board6')
  if (!recs.length) throw new Error('In der Datei wurde kein Board gefunden (Stream „Board6" fehlt). Ist es wirklich eine PcbDoc?')
  const bp: Props = Object.assign({}, ...recs)
  const st = readStack(bp), warnings: string[] = [...(file.cut ? ['Die Datei ist abgeschnitten, sie endet mitten in einem Satz. Alles danach fehlt. Bitte neu kopieren oder in Altium noch einmal speichern.'] : []), ...st.warnings], allCu = st.copperLayers
  const planeSet = st.planes.map(p => p.layer), signal = allCu.filter(l => !planeSet.includes(l))
  /** Lagen eines Objekts; Objekte auf „Multi-Layer" liegen auf allen Signallagen, unbenutzte Lagen entfallen */
  const layersOf = (id: number): string[] => { if (id === MULTI) return signal; const n = st.name(id); return /^(Mid|Plane|Multi)/.test(n) ? [] : [n] }
  const cuIds = Array.from({ length: 54 }, (_, i) => i + 1).filter(id => allCu.includes(st.name(id)))

  // ---------- Netze, Regeln, Bauteile ----------
  const nets: string[] = ['']
  // Die Kennung kommt aus der Datei und ist keine Feldnummer: Eine beschädigte (1e308) legte sonst Milliarden leerer Netze an
  const netAt = new Map<number, number>()
  file.props('Nets6').forEach((n, i) => { const id = file.ascii ? Math.round(num(n.ID, i)) : i, k = netAt.get(id); if (k !== undefined) nets[k] = n.NAME ?? ''; else { netAt.set(id, nets.length); nets.push(n.NAME ?? '') } })
  const net = (v: number) => netAt.get(v) ?? 0
  const polys = file.props('Polygons6'), polyNet = polys.map(p => net(Math.round(num(p.NET, -1)))), polyAt = new Map(polys.map((p, i) => [file.ascii ? Math.round(num(p.ID, i)) : i, i]))
  const rules = readRules(file, nets, st.byName), ob = readObjects(file), params = readParams(file)

  const comps = file.props('Components6'), byComp = new Map<number, { f: Footprint; c: Props; par: { name: string; value: string }[] }>()
  const footprints: Footprint[] = comps.map((c, i) => {
    const par = params.get(c.UNIQUEID ?? '') ?? [], kind = [c.COMPONENTKINDVERSION3, c.COMPONENTKINDVERSION2, c.COMPONENTKIND].map(v => Math.round(num(v))).find(k => k > 0) ?? 0
    const f: Footprint = {
      ref: c.SOURCEDESIGNATOR ?? '', value: '', lib: c.PATTERN ?? '', at: { x: unit(c.X), y: -unit(c.Y) }, rot: turn360(num(c.ROTATION)), side: /BOTTOM/i.test(c.LAYER ?? '') ? 'bottom' : 'top',
      pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: partProps(c, par),
      // Bauteilart: 1 mechanisch, 2 nur Zeichnung, 3/4 Netzbrücke mit/ohne Stückliste, 5 normal ohne Stückliste, 6 Drahtbrücke
      dnp: unfitted(par), excludeFromBom: kind === 2 || kind === 4 || kind === 5, excludeFromPos: kind >= 2 && kind <= 4, tht: false, ...(/^true$/i.test(c.LOCKED ?? '') ? { locked: true } : {}), ...(kind === 3 || kind === 4 ? { netTie: true } : {})
    }
    byComp.set(file.ascii ? Math.round(num(c.ID, i)) : i, { f, c, par })
    return f
  })
  const fpOf = (ci: number): Footprint | undefined => byComp.get(ci)?.f
  const toLocal = (f: Footprint, p: Vec2): Vec2 => rotate({ x: p.x - f.at.x, y: p.y - f.at.y }, -f.rot)
  const localShape = (f: Footprint, s: Shape): Shape => {
    const T = (p: Vec2) => toLocal(f, p)
    if (s.t === 'line') return { ...s, a: T(s.a), b: T(s.b) }
    if (s.t === 'arc') return { ...s, a: T(s.a), m: T(s.m), b: T(s.b) }
    if (s.t === 'circle') return { ...s, c: T(s.c) }
    return { ...s, pts: s.pts.map(T) }
  }

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Board['vias'] = [], zones: Zone[] = [], pourCutouts: Cutout[] = [], cutouts: Vec2[][] = []
  const addGraphic = (ci: number, layer: string, shape: Shape) => {
    const f = fpOf(ci)
    if (!f) { graphics.push({ layer, shape }); return }
    f.graphics.push({ layer, shape })
    // Mechanik-Lagen der Bibliothek beschreiben meist den Körper → für die Gehäuseerkennung nutzen
    f.localGraphics.push({ layer: layer.startsWith('Mech') ? `${f.side === 'top' ? 'F' : 'B'}.Mech` : layer, shape: localShape(f, shape) })
  }
  /** Sperrobjekte; line = Mittellinie bei Strichen (Striche entlang der Kante sind nur der Umriss) */
  const keeps: { layers: string[]; poly: Vec2[]; bans: Ban[]; line?: Vec2[] }[] = []
  /** Zeichnung in einer Versorgungsebene = dort ist kein Kupfer */
  const carved: { layer: string; poly: Vec2[] }[] = []
  const bansOf = (o: PBase): Ban[] => {
    const r = o.restrict, all: [boolean, Ban][] = [[(r & 2) !== 0, 'track'], [(r & 1) !== 0, 'via'], [(r & 4) !== 0, 'pour'], [(r & 24) !== 0 && o.comp < 0, 'pad']]
    return all.filter(([on]) => on).map(([, b]) => b)
  }
  const keep = (o: PBase, areas: Vec2[][], line?: Vec2[]) => { const layers = o.layer === KEEPOUT || o.layer === MULTI ? ['*'] : layersOf(o.layer).filter(isCu), bans = bansOf(o); if (layers.length && bans.length) for (const poly of areas) keeps.push({ layers, poly, bans, line }) }
  /** Kupferzeichnung ohne Netz an einem Bauteil (Netzbrücke, Antenne, Firmenzeichen) bleibt Teil des Bauteils */
  const ofPart = (o: PBase) => !net(o.net) && !!fpOf(o.comp)
  const draw = (o: PBase, shape: Shape, copper: (layer: string) => void, line?: Vec2[]) => {
    if (o.keep || o.layer === KEEPOUT) { keep(o, shapeAreas(shape, 0.01), line); if (o.layer === KEEPOUT) addGraphic(o.comp, 'Keepout', shape); return }
    for (const layer of layersOf(o.layer)) {
      if (planeSet.includes(layer)) for (const poly of shapeAreas(shape, 0.01)) carved.push({ layer, poly })
      else if (isCu(layer) && !ofPart(o)) copper(layer)
      else addGraphic(o.comp, layer, shape)
    }
  }

  // ---------- Leiterbahnen, Bögen, Füllungen ----------
  for (const t of ob.tracks) draw(t, { t: 'line', a: t.a, b: t.b, w: t.w }, layer => tracks.push({ layer, a: t.a, b: t.b, w: t.w, net: net(t.net) }), [t.a, t.b])
  for (const a of ob.arcs) {
    const ea = a.ea <= a.sa ? a.ea + 360 : a.ea, full = ea - a.sa >= 359.99
    const pt = (deg: number): Vec2 => ({ x: a.c.x + a.r * Math.cos(deg * Math.PI / 180), y: a.c.y - a.r * Math.sin(deg * Math.PI / 180) }), n = Math.max(4, Math.ceil((ea - a.sa) / 15))
    const cu = (layer: string) => { for (const [s, e] of full ? [[a.sa, a.sa + 180], [a.sa + 180, a.sa + 360]] : [[a.sa, ea]]) tracks.push({ layer, a: pt(s), m: pt((s + e) / 2), b: pt(e), w: a.w, net: net(a.net) }) }
    draw(a, full ? { t: 'circle', c: a.c, r: a.r, w: a.w, fill: false } : { t: 'arc', a: pt(a.sa), m: pt((a.sa + ea) / 2), b: pt(ea), w: a.w }, cu, Array.from({ length: n + 1 }, (_, i) => pt(a.sa + (ea - a.sa) * i / n)))
  }
  for (const q of ob.fills) {
    const c = { x: (q.p1.x + q.p2.x) / 2, y: (q.p1.y + q.p2.y) / 2 }, hw = Math.abs(q.p2.x - q.p1.x) / 2, hh = Math.abs(q.p2.y - q.p1.y) / 2
    const pts = [{ x: -hw, y: -hh }, { x: hw, y: -hh }, { x: hw, y: hh }, { x: -hw, y: hh }].map(p => add(rotate(p, q.rot), c))
    draw(q, { t: 'poly', pts, w: 0, fill: true }, layer => zones.push({ layer, net: net(q.net), polys: [pts], filled: true }))
  }

  // ---------- Vias ----------
  let blind = 0, mixedVia = 0
  for (const v of ob.vias) {
    if (!(v.d > 0) || !(v.drill > 0)) continue
    // durchgehend von oben (1) bis unten (32); 39 bis 54 sind Versorgungsebenen, dort endet ein Sackloch
    const lo = Math.min(v.from, v.to), hi = Math.max(v.from, v.to), through = hi === MULTI || (lo <= 1 && hi === 32)
    const span = through ? {} : viaSpan(st.name(v.from), st.name(v.to), allCu)
    if (!through && !(allCu.includes(st.name(v.from)) && allCu.includes(st.name(v.to)))) blind++
    const shut = (tent: boolean, rule: boolean, mask: number | undefined) => tent || (mask !== undefined ? v.d + 2 * mask <= 0.01 : rule)
    let d = v.d, bare: string[] = []
    if (v.sizes) {
      const at = cuIds.filter(id => id <= 32).map(id => ({ l: st.name(id), d: v.sizes![id - 1] })), ring = at.filter(x => x.d > v.drill + 0.002)
      bare = at.filter(x => x.d <= v.drill + 0.002).map(x => x.l)
      if (ring.length) { d = Math.min(...ring.map(x => x.d)); if (Math.max(...ring.map(x => x.d)) - d > 0.005) mixedVia++ } else bare = []
    }
    vias.push({ at: v.at, d, drill: v.drill, net: net(v.net), tentTop: shut(v.tentTop, rules.viaTented.top, v.maskTop), tentBottom: shut(v.tentBottom, rules.viaTented.bottom, v.maskBottom), ...span, ...(bare.length ? { bare } : {}) })
  }
  if (blind) warnings.push(`Bei ${blind} Via(s) ist die Lagenspanne nicht lesbar. BoardLab rechnet sie als durchgehend – Verbindung und Fertigungsdaten bitte prüfen.`)
  if (mixedVia) warnings.push(`${mixedVia} Via(s) haben je Lage einen anderen Durchmesser. BoardLab nimmt überall den kleinsten.`)

  // ---------- Pads ----------
  let square = 0, oddForm = 0
  const padsOf = (p: PPad, f?: Footprint): Pad[] => {
    const thru = p.hole > 0, single = p.layer !== MULTI, own = single ? layersOf(p.layer) : []
    if (single && !own.length) return []
    const base = (form: PForm, layers: string[], type: Pad['type'], shift = p.off(1)): Pad => {
      const at = add(p.at, rotate(shift, p.rot)), rot = turn360(p.rot)
      return { num: p.num, type, ...formOf(form), at, local: f ? toLocal(f, at) : { x: 0, y: 0 }, rot, layers, net: net(p.net), ...(p.mask !== undefined ? { maskGrow: p.mask } : {}) }
    }
    const masks = (sides: string[]) => sides.filter(s => s === 'F' ? !p.tentTop : !p.tentBottom).map(s => s + '.Mask')
    if (!thru) {
      const id = single ? p.layer : 1, form = p.form(id); if (!(form.w > 0 && form.h > 0)) return []
      const side = id === 32 ? 'B' : 'F', outer = single && isCu(own[0]) && (id === 1 || id === 32)
      const pm = p.paste ?? (rules.paste || undefined), stencil = outer && !(pm !== undefined && (form.w + 2 * pm <= 0 || form.h + 2 * pm <= 0))
      const layers = !single ? [...signal, ...masks(['F', 'B'])] : outer ? [own[0], ...masks([side]), ...(stencil ? [side + '.Paste'] : [])] : own
      // auf einer Innenlage oder auf allen Lagen zugleich ist es kein SMD-Anschluss; nur in Lotpaste oder Lack bleibt es einer
      return [{ ...base(form, layers, outer || (single && !isCu(own[0])) ? 'smd' : 'connect', p.off(id)), ...(stencil && pm !== undefined ? { pasteMargin: pm } : {}) }]
    }
    if (p.holeShape === 1) square++
    // Bohrung im Pad-System; schräg stehende Langlöcher drehen das Pad-System mit
    const long = p.holeShape === 2 && p.slot > p.hole + 1e-3, ang = ((p.slotRot % 180) + 180) % 180, flat = ang < 0.5 || ang > 179.5, up = Math.abs(ang - 90) < 0.5
    const drilled = (q: Pad, shift: Vec2): Pad => {
      const off = Math.hypot(shift.x, shift.y) > 1e-6 ? { off: { x: -shift.x, y: -shift.y } } : {}
      if (!long) return { ...q, drill: { d: p.hole, ...off } }
      if (flat || up) return { ...q, drill: flat ? { d: p.slot, w: p.hole, ...off } : { d: p.hole, w: p.slot, ...off } }
      const poly = outlineOf(q).map(v => rotate(v, -ang))
      return { ...q, ...customPad(poly), rot: (q.rot + ang) % 360, drill: { d: p.slot, w: p.hole, ...(off.off ? { off: rotate(off.off, -ang) } : {}) } }
    }
    const on = single && isCu(own[0]) ? cuIds.filter(id => st.name(id) === own[0]) : cuIds, forms = on.map(id => ({ l: st.name(id), f: p.form(id > 32 ? 2 : id) }))
    const key = (f: PForm) => [f.w.toFixed(3), f.h.toFixed(3), f.shape, f.shape === 9 ? f.rr.toFixed(2) : ''].join('|')
    const sides = ['F', 'B'].filter(s => !single || own[0] === s + '.Cu'), reach = long ? p.slot : p.hole
    // Kein Kupfer um das Loch und kein Netz (Abbruchlöcher, Schraublöcher): Der Haken „plated" ändert daran nichts
    const bald = !net(p.net) && forms.every(x => x.f.w <= (long && flat ? p.slot : p.hole) + 0.01 && x.f.h <= (long && up ? p.slot : p.hole) + 0.01)
    if (!p.plated || bald) {
      // nicht durchkontaktiert: Bohrung ohne Kupfer; ein Kupferring bleibt als eigenes Pad erhalten, bei verschiedenen Formen je Lage
      const hole = drilled({ ...base({ w: long && !up ? p.slot : p.hole, h: long && up ? p.slot : p.hole, shape: 1, rr: 0 }, [...allCu, ...masks(['F', 'B'])], 'np_thru', { x: 0, y: 0 }), net: 0 }, { x: 0, y: 0 })
      const top = p.form(1), rings = new Map<string, { f: PForm; on: string[] }>()
      for (const x of forms) if (!planeSet.includes(x.l) && x.f.w > (long && !flat ? p.hole : reach) + 0.1 && x.f.h > (long && !up ? p.hole : reach) + 0.1) { const k = key(x.f), r = rings.get(k); if (r) r.on.push(x.l); else rings.set(k, { f: x.f, on: [x.l] }) }
      if (!rings.size) return [{ ...hole, size: { x: Math.max(hole.size.x, top.w), y: Math.max(hole.size.y, top.h) } }]
      return [hole, ...[...rings.values()].map(r => base(r.f, [...r.on, ...masks(['F', 'B'].filter(s => r.on.includes(s + '.Cu')))], 'connect', p.off(r.on[0] === 'B.Cu' ? 32 : 1)))]
    }
    // je Lage eine eigene Form: Das Pad selbst bekommt die kleinste, größere Lagen zusätzlich ein eigenes Pad ohne Bohrung
    const kinds = [...new Map(forms.map(x => [key(x.f), x.f])).values()].sort((a, b) => a.w * a.h - b.w * b.h)
    const core = kinds.find(k => kinds.every(o => o === k || inside(k, o))) ?? { w: Math.min(...kinds.map(k => k.w)), h: Math.min(...kinds.map(k => k.h)), shape: 1, rr: 0 }
    const main = drilled(base(core, [...forms.map(x => x.l), ...masks(sides)], 'thru'), p.off(1)), missing = allCu.filter(l => !forms.some(x => x.l === l))
    return [missing.length ? { ...main, bare: missing } : main, ...forms.filter(x => key(x.f) !== key(core) && !planeSet.includes(x.l)).map(x => base(x.f, [x.l, ...masks(x.l === 'F.Cu' ? ['F'] : x.l === 'B.Cu' ? ['B'] : [])], 'connect', p.off(x.l === 'B.Cu' ? 32 : 1)))]
  }
  const usedRefs = new Set(footprints.map(f => f.ref)), freePads: Footprint[] = []
  let freeNo = 0
  for (const p of ob.pads) {
    // Mancher zeichnet Mittenmarken als Pad auf eine Mechanik- oder Drucklage: Das ist eine Zeichnung, kein Anschluss
    const marks = p.hole > 0 || p.layer === MULTI ? [] : layersOf(p.layer).filter(l => !/\.(Cu|Mask|Paste)$/.test(l))
    if (marks.length) {
      const form = p.form(1), at = add(p.at, rotate(p.off(1), p.rot))
      if (form.w > 0 && form.h > 0) for (const l of marks) addGraphic(p.comp, l, { t: 'poly', pts: outlineOf(formOf(form)).map(v => add(at, rotate(v, p.rot))), w: 0, fill: true })
      continue
    }
    const f = fpOf(p.comp), list = padsOf(p, f); if (!list.length) continue
    if ([1, 2, 32].some(l => ![0, 1, 2, 3, 9].includes(p.form(p.layer === MULTI ? l : p.layer).shape))) oddForm++
    if (f) { f.pads.push(...list); if (list.some(q => q.type === 'thru')) f.tht = true; continue }
    // einzelnes Pad ohne Bauteil: Befestigungsloch oder Lötpad als eigenes kleines Bauteil
    let ref = /^[A-Za-z]{1,6}\d+$/.test(p.num) && !usedRefs.has(p.num) ? p.num : ''; while (!ref || usedRefs.has(ref)) ref = `PAD${++freeNo}`
    usedRefs.add(ref)
    const q = list[0], hole = q.type === 'np_thru' || (q.drill?.d ?? 0) >= 2.5
    freePads.push({
      ref, value: hole ? 'Befestigungsloch' : 'Lötpad', lib: 'Altium:' + (hole ? 'MountingHole' : 'SolderPad'), at: p.at, rot: 0, side: p.layer === 32 ? 'bottom' : 'top',
      pads: list.map(x => ({ ...x, num: x.type === 'np_thru' ? '' : '1', local: { x: x.at.x - p.at.x, y: x.at.y - p.at.y } })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: !!q.drill
    })
  }
  if (oddForm) warnings.push(`${oddForm} Pad(s) haben eine Form, die BoardLab nicht kennt. Gezeigt und geprüft wird ein Oval mit ihren Außenmaßen.`)
  if (square) warnings.push(`${square} eckige Bohrung(en) werden rund mit derselben Weite übernommen.`)

  // ---------- Texte ----------
  const oddFonts = new Set<string>(); let codes = 0
  for (const t of ob.texts) {
    const part = byComp.get(t.comp), f = part?.f, c = part?.c
    let text = t.text
    const param = (n: string) => /^designator$/i.test(n) ? f?.ref ?? '' : /^comment$/i.test(n) ? f?.value ?? '' : part?.par.find(p => p.name.toLowerCase() === n.toLowerCase())?.value ?? ''
    if (f && c) {
      if (t.designator) { if (!f.ref) f.ref = text; if (!truthy(c.NAMEON, true)) continue; text = f.ref }
      else if (t.comment) { if (/^=/.test(text)) text = param(text.slice(1).trim()); f.value = text; if (!truthy(c.COMMENTON, false)) continue }
    }
    const special = /^[.=](\w[\w ]*)$/.exec(text.trim()); if (special) text = param(special[1])
    if (!text.trim() || text.startsWith('.')) continue
    if (t.barcode) { codes++; continue }
    if (t.trueType && /logo|symbol|icon|dings|webd|marlett|awesome|glyph/i.test(t.font)) { oddFonts.add(t.font); continue }
    for (const layer of layersOf(t.layer)) {
      if (!layer.endsWith('.SilkS') && !layer.endsWith('.Mask') && !(isCu(layer) && !planeSet.includes(layer))) continue
      const x = placeAltiumText({ text, layer, at: t.at, rot: t.rot, mirror: t.mirror, height: t.height, stroke: t.stroke, trueType: t.trueType, font: t.font, bold: t.bold, inverted: t.inverted, margin: t.margin, box: t.box })
      if (x.item) (f ? f.texts : texts).push(x.item)
      for (const a of x.areas ?? []) addGraphic(t.comp, layer, { t: 'poly', pts: keyhole(a.outer, a.holes), w: 0, fill: true })
    }
  }
  if (oddFonts.size) warnings.push(`Zeichen aus Symbolschriften lassen sich nicht darstellen und fehlen: ${[...oddFonts].slice(0, 4).join(', ')}.`)
  if (codes) warnings.push(`${codes} Strichcode(s) im Druck werden nicht dargestellt.`)

  // ---------- Kupferflächen: Umriss und Regeln (zum Neufüllen im Layout-Editor) ----------
  const pours: Pour[] = [], pourObj: RuleObj[] = [], polyToPour: (number | undefined)[] = [], planePours: Pour[] = [], planeDone = new Set<string>()
  const other = '\u0000'
  // gezeichnet ist in einer Ebene nur, was fehlt: Kupfer ohne Anschluss bleibt dort stehen
  const planePour = (layer: string, id: number, pn: number, outline: Vec2[]): Pour => {
    const nm = nets[pn] ?? '', con = rules.connect({ kind: 'pad', smd: false, net: nm, layer }), back = unit(bp[`PLANE${id}PULLBACK`], 0.508), clearance = rules.planeClearance(other), netClearance: Record<number, number> = {}
    nets.forEach((n, i) => { if (i && i !== pn) { const c = rules.planeClearance(n); if (Math.abs(c - clearance) > 1e-6) netClearance[i] = c } })
    planeDone.add(layer)
    return { layer, net: pn, outline, clearance, ...(Object.keys(netClearance).length ? { netClearance } : {}), edgeClearance: back, minWidth: 0.1, connect: con.connect, thermalGap: con.gap, spokeWidth: con.spoke, removeIslands: false, priority: -Math.abs(polyArea(outline)) }
  }
  polys.forEach((p, k) => {
    if (truthy(p.KEEPOUT) || truthy(p.SHELVED)) return
    const outline = contour(p); if (outline.length < 3) return
    const pn = polyNet[k], nm = nets[pn] ?? '', id = layerId(p.LAYER)
    if (/^Split Plane$/i.test(p.POLYGONTYPE ?? '')) { const pl = st.planes.find(x => x.id === id - 38); if (pl) planePours.push(planePour(pl.layer, pl.id, pn, outline)); return }
    const layer = layersOf(id)[0]
    if (!layer || !signal.includes(layer) || !/^Polygon$/i.test(p.POLYGONTYPE ?? 'Polygon') || !/^Solid$/i.test(p.HATCHSTYLE ?? 'Solid')) return
    const o: RuleObj = { kind: 'poly', net: nm, layer, poly: p.NAME }, clearance = rules.pourClearance(o, other), netClearance: Record<number, number> = {}
    nets.forEach((n, i) => { if (i && i !== pn) { const c = rules.pourClearance(o, n); if (Math.abs(c - clearance) > 1e-6) netClearance[i] = c } })
    const tht = rules.connect({ kind: 'pad', smd: false, net: nm, layer }, o), smd = rules.connect({ kind: 'pad', smd: true, net: nm, layer }, o)
    polyToPour[k] = pours.length; pourObj.push(o)
    pours.push({
      layer, net: pn, outline, clearance, ...(Object.keys(netClearance).length ? { netClearance } : {}), edgeClearance: rules.pourEdge, minWidth: truthy(p.REMOVENECKS, true) ? unit(p.NECKWIDTHTHRESHOLD, 0.127) : 0.1,
      connect: tht.connect, ...(smd.connect !== tht.connect ? { connectSmd: smd.connect } : {}), thermalGap: tht.connect === 'relief' ? tht.gap : smd.gap, spokeWidth: tht.connect === 'relief' ? tht.spoke : smd.spoke, removeIslands: truthy(p.REMOVEDEAD, true), priority: -num(p.POURINDEX, k)
    })
  })

  // ---------- Regionen (Polygonfüllungen, freie Flächen, Ausschnitte) ----------
  const parts = new Map<number, { outer: Vec2[]; holes: Vec2[][] }[]>()
  for (const r of ob.regions) {
    if (r.cutout) { cutouts.push(r.outline); continue }
    if (r.kind === 1) { for (const layer of r.layer === MULTI || r.layer === KEEPOUT ? ['*'] : layersOf(r.layer).filter(isCu)) pourCutouts.push({ layer, poly: r.outline }); continue }
    if (r.kind !== 0) continue
    draw(r, { t: 'poly', pts: keyhole(r.outline, r.holes), w: 0, fill: true }, layer => {
      // Gegossene Flächen tragen ihr Netz oft nicht selbst, sondern über das zugehörige Polygon
      const pi = polyAt.get(r.poly) ?? -1, nn = net(r.net) || (polyNet[pi] ?? 0), pour = polyToPour[pi]
      // Die Textfassung nennt das Polygon nicht: gleiche Lage, gleiches Netz und ganz in seinem Umriss
      if (file.ascii && pour === undefined && nn && r.comp < 0) {
        const i = pours.findIndex(q => q.layer === layer && q.net === nn && r.outline.every(v => pointInPoly(v.x, v.y, q.outline) || q.outline.some((a, k) => distToSegment(v, a, q.outline[(k + 1) % q.outline.length]) < 0.02)))
        if (i >= 0) { if (!parts.has(i)) parts.set(i, []); parts.get(i)!.push({ outer: r.outline, holes: r.holes }); return }
      }
      zones.push({ layer, net: nn, polys: [r.outline], holes: [r.holes], filled: true, ...(pour !== undefined ? { pour } : {}) })
    })
  }
  // Zu wenig Fläche für eine Füllung: dann sind es nur Übergänge an Pads (EasyEDA schreibt die Flächen ungefüllt)
  for (const [i, list] of parts) {
    const as = uniteAreas(list, []), full = as.reduce((s, a) => s + Math.abs(polyArea(a.outer)) - a.holes.reduce((h, l) => h + Math.abs(polyArea(l)), 0), 0) > 0.2 * Math.abs(polyArea(pours[i].outline))
    if (as.length) zones.push({ layer: pours[i].layer, net: pours[i].net, polys: as.map(a => a.outer), holes: as.map(a => a.holes), filled: true, ...(full ? { pour: i } : {}) })
  }
  if (ob.lostHoles) warnings.push(`${ob.lostHoles} Aussparung(en) in Kupferflächen nennt die Textdatei nicht lesbar. Dort zeigt BoardLab zu viel Kupfer – Flächen neu füllen oder die Datei in Altium als Binärdatei speichern.`)
  // Der POURINDEX der Datei passt nicht immer zu dem, was wirklich zuerst gefüllt wurde: Das Neufüllen würde Netze auftrennen
  const sorted = orderByFills(pours, zones)
  const empty = pours.map((_, i) => i).filter(i => !zones.some(z => z.pour === i))
  if (empty.length) warnings.push(file.ascii ? `${empty.length} Kupferfläche(n) stehen ohne Füllung in der Datei. BoardLab hat sie nach ihren Regeln gefüllt.` : `${empty.length} Kupferfläche(n) haben in der Datei keine Füllung (nicht gegossen oder ohne Anschluss entfernt). In Altium „Tools » Polygon Pours » Repour All" ausführen oder die Flächen hier neu füllen.`)

  // ---------- 3D-Körper: Umriss und Höhe je Bauteil, eingebettete STEP-Modelle ----------
  const models3d: Model3D[] = [], stepData: Record<string, Uint8Array> = {}
  file.props('Models').forEach((p, k) => { const c = p.ID ? file.model(k) : undefined; if (c?.length) stepData[p.ID] = c })
  for (const r of ob.bodies) {
    const f = fpOf(r.comp), p = r.props, id = p.MODELID, type = Math.round(num(p['MODEL.MODELTYPE'], id && stepData[id] ? 1 : 0)), at = { x: unit(p['MODEL.2D.X']), y: -unit(p['MODEL.2D.Y']) }
    if (id && stepData[id]) models3d.push({
      key: id, name: p['MODEL.NAME'] ?? '', at, rot: num(p['MODEL.2D.ROTATION']), rx: num(p['MODEL.3D.ROTX']), ry: num(p['MODEL.3D.ROTY']), rz: num(p['MODEL.3D.ROTZ']), dz: unit(p['MODEL.3D.DZ']), side: f?.side ?? 'top', ...(f?.ref ? { ref: f.ref } : {})
    })
    if (!f) continue
    const h = unit(p.OVERALLHEIGHT, 0)
    if (h > (f.height ?? 0)) f.height = h
    if (type === 0 || type === 1) if (r.outline.length >= 3) f.localGraphics.push({ layer: `${f.side === 'top' ? 'F' : 'B'}.Fab`, shape: { t: 'poly', pts: r.outline.map(q => toLocal(f, q)), w: 0, fill: false } })
    // Einfache Körper: hochgezogener Umriss (0) oder Zylinder (2)
    const rad = unit(p['MODEL.CYLINDER.RADIUS'], 0), dz = unit(p['MODEL.3D.DZ'], 0)
    const solid: { pts: Vec2[]; z0: number; z1: number } | undefined = type === 0 && r.outline.length >= 3 ? { pts: r.outline, z0: unit(p.STANDOFFHEIGHT, 0), z1: h } : type === 2 && rad > 0 ? { pts: circlePoints(at, rad, 24), z0: dz, z1: dz + unit(p['MODEL.CYLINDER.HEIGHT'], 0) } : undefined
    if (!solid || !(solid.z1 - solid.z0 > 0.005)) continue
    // Körper auf der Gegenseite (Anschlussdrähte): Höhe zählt von dort nach außen
    const back = (Math.round(num(p.BODYPROJECTION, 0)) === 1) !== (f.side === 'bottom'), z = back ? [-st.thickness - solid.z1, -st.thickness - solid.z0] : [solid.z0, solid.z1]
    const color = colorOf(p.BODYCOLOR3D), opacity = num(p.BODYOPACITY3D, 1)
    const s: SolidBody = { pts: solid.pts.map(q => toLocal(f, q)), z0: z[0], z1: z[1], ...(color ? { color } : {}), ...(opacity < 0.99 && opacity > 0 ? { opacity } : {}) }
    ;(f.solids ??= []).push(s)
  }
  for (const { f, c } of byComp.values()) {
    if (!f.height) { const h = unit(c.HEIGHT, 0); if (h > 0) f.height = h }
    if (!f.value) f.value = byComp.size && real(f.props.Value) ? f.props.Value : f.props.LibRef ?? ''
  }

  // ---------- Platinenkontur ----------
  const shapePts = contour(bp), allFps = [...footprints, ...freePads], content = emptyBBox()
  for (const f of allFps) for (const p of f.pads) for (const q of padOutline(p)) shapeBBox({ t: 'line', a: q, b: q, w: 0 }, content)
  for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, content)
  for (const v of vias) shapeBBox({ t: 'circle', c: v.at, r: v.d / 2, w: 0, fill: true }, content)
  const hasContent = Number.isFinite(content.minX), padCenters = allFps.flatMap(f => f.pads.map(p => p.at))
  const coverage = (loop: Vec2[]) => padCenters.length ? padCenters.filter(p => pointInPoly(p.x, p.y, loop)).length / padCenters.length : 1
  let outline: Vec2[][] = shapePts.length >= 3 ? [shapePts] : []
  // Häufig (z. B. nach EasyEDA-Import) ist die Board-Form nicht gesetzt und die Kontur nur auf einer
  // Mechanik-/Keepout-Lage gezeichnet. Dann die kleinste geschlossene Kontur nehmen, die alle Pads umschließt.
  {
    const cur = outline[0], curArea = cur ? Math.abs(polyArea(cur)) : Infinity, curOk = cur ? coverage(cur) > 0.98 : false
    let best: Vec2[] | undefined, bestArea = curOk ? curArea * 0.8 : Infinity, bestLayer = ''
    const byLayer = new Map<string, Shape[]>()
    for (const g of graphics) if (/^(Mech\d+|Keepout)$/.test(g.layer) && g.shape.t !== 'poly') { if (!byLayer.has(g.layer)) byLayer.set(g.layer, []); byLayer.get(g.layer)!.push(g.shape) }
    for (const [layer, shapes] of byLayer) for (const loop of chainLoops(shapes, 0.05)) {
      const a = Math.abs(polyArea(loop))
      if (a > 4 && a < bestArea && coverage(loop) > 0.98) { best = loop; bestArea = a; bestLayer = layer }
    }
    if (best) {
      outline = [best]
      // Innenkonturen derselben Lage als Ausschnitte
      const loose: Vec2[][] = [], area = best
      for (const loop of chainLoops(byLayer.get(bestLayer)!, 0.05, loose)) if (loop !== best && Math.abs(polyArea(loop)) < bestArea * 0.5 && loop.every(p => pointInPoly(p.x, p.y, best!))) cutouts.push(loop)
      // Striche neben der Platine gehören zu Bemaßung und Zeichnung
      warnings.push(...looseEdge(loose.filter(l => l.every(p => pointInPoly(p.x, p.y, area))), `auf der Lage des Umrisses („${bestLayer.replace('Mech', 'Mechanical ')}")`))
      if (cur) warnings.push(`Board-Form in Altium nicht gesetzt oder zu groß – Kontur von Lage „${bestLayer.replace('Mech', 'Mechanical ')}" übernommen.`)
    } else if (!curOk && hasContent) {
      outline = [[{ x: content.minX - 2, y: content.minY - 2 }, { x: content.maxX + 2, y: content.minY - 2 }, { x: content.maxX + 2, y: content.maxY + 2 }, { x: content.minX - 2, y: content.maxY + 2 }]]
      warnings.push('Keine passende Platinenkontur gefunden – Rechteck um alle Elemente angenommen. In Altium „Design » Board Shape » Define from selected objects" ausführen.')
    }
  }
  if (!outline.length) throw new Error(file.props('EmbeddedBoards6').length ? 'Die Datei ist ein Fertigungsnutzen ohne eigene Platine. Bitte die eingebettete .PcbDoc öffnen.' : 'Die Datei enthält weder eine Board-Form noch Kupfer – nichts darzustellen.')
  // Ausschnitte, die über den Rand reichen, sind eine Kerbe; übereinanderliegende eine gemeinsame Öffnung
  if (cutouts.length) { const size = Math.abs(polyArea(outline[0])); outline = boardOutline([outline[0], ...cutouts.filter(c => Math.abs(polyArea(c)) < size)]).outline }
  const bbox = emptyBBox()
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
  if (!allFps.some(f => f.pads.length) && !tracks.length) warnings.push('Die Platine ist leer: keine Bauteile und keine Leiterbahnen gefunden.')

  // Sperrbereiche. Striche auf der Sperrlage, die nur dem Rand folgen, sind der alte Weg, den Umriss zu zeichnen.
  const edgeDist = (p: Vec2) => { let d = Infinity; for (const l of outline) for (let i = 0; i < l.length; i++) d = Math.min(d, distToSegment(p, l[i], l[(i + 1) % l.length])); return d }
  for (const k of keeps) {
    if (k.line?.every(p => !pointInPoly(p.x, p.y, outline[0]) || edgeDist(p) < 0.6)) continue
    for (const layer of k.layers) pourCutouts.push({ layer, poly: k.poly, bans: k.bans })
  }

  // Versorgungsebenen ohne eigene Teilflächen: ganze Platine abzüglich Rand
  for (const pl of st.planes) if (!planeDone.has(pl.layer)) { const pn = nets.indexOf(bp[`PLANE${pl.id}NETNAME`] ?? other); planePours.push(planePour(pl.layer, pl.id, Math.max(0, pn), outline[0])) }
  for (const c of carved) if (planePours.some(p => p.layer === c.layer && c.poly.some(v => pointInPoly(v.x, v.y, p.outline)))) pourCutouts.push(c)

  // Regeln für den Anschluss an Flächen können einzelne Bauteile nennen: Was von der Vorgabe der Fläche abweicht, steht am Pad.
  // Verlangen zwei Flächen am selben Pad Verschiedenes, bleibt es bei ihren Vorgaben – ein Pad kennt nur eine Angabe.
  const joined = [...pours.map((q, i) => ({ q, o: pourObj[i] as RuleObj | undefined })), ...planePours.map(q => ({ q, o: undefined }))], off = (a: number, b: number) => Math.abs(a - b) > 1e-6
  for (const f of allFps) for (const p of f.pads) if (p.net && p.type !== 'np_thru') {
    const on = joined.filter(({ q }) => q.net === p.net && p.layers.includes(q.layer) && pointInPoly(p.at.x, p.at.y, q.outline)); if (!on.length) continue
    const [c, ...more] = on.map(({ q, o }) => rules.connect({ kind: 'pad', smd: !p.drill, net: nets[p.net], layer: q.layer, ref: f.ref, lib: f.lib }, o))
    if (more.some(m => m.connect !== c.connect || (c.connect === 'relief' && (off(m.gap, c.gap) || off(m.spoke, c.spoke))))) continue
    const how = on.some(({ q }) => ((p.drill ? undefined : q.connectSmd) ?? q.connect) !== c.connect), size = c.connect === 'relief' && on.some(({ q }) => off(c.gap, q.thermalGap) || off(c.spoke, q.spokeWidth))
    if (how || size) p.join = { ...(how ? { how: c.connect } : {}), ...(size ? { gap: c.gap, width: c.spoke } : {}) }
  }

  // Freie 3D-Körper (ohne Bauteilbezug) dem Bauteil zuordnen, in dessen Pad-Bereich sie liegen
  for (const m of models3d) {
    if (m.ref) continue
    let best: Footprint | undefined, bestA = Infinity
    for (const f of footprints) {
      if (!f.pads.length) continue
      const xs = f.pads.map(p => p.at.x), ys = f.pads.map(p => p.at.y)
      const x0 = Math.min(...xs) - 1.5, x1 = Math.max(...xs) + 1.5, y0 = Math.min(...ys) - 1.5, y1 = Math.max(...ys) + 1.5
      if (m.at.x < x0 || m.at.x > x1 || m.at.y < y0 || m.at.y > y1) continue
      const a = (x1 - x0) * (y1 - y0)
      if (a < bestA && !models3d.some(o => o.ref === f.ref && o.key !== m.key)) { bestA = a; best = f }
    }
    if (best) { m.ref = best.ref; m.side = best.side }
  }

  let board: Board = {
    maskExpansion: rules.mask, models3d: models3d.length ? models3d : undefined, stepData: models3d.length ? stepData : undefined,
    name, source: 'altium', thickness: st.thickness, copperLayers: allCu, copperThickness: st.copperThickness, ...(st.stackup ? { stackup: st.stackup } : {}), outline, bbox,
    graphics, texts, tracks, vias, zones, pours: sorted.length ? sorted : undefined, pourCutouts: pourCutouts.length ? pourCutouts : undefined, footprints: allFps, nets, warnings
  }
  board.rules = rules.design(board)
  warnings.push(...rules.warnings, ...besideNote(board, 0), ...mainsNote(board))
  dropUnusable({ ...board, pours: [...sorted, ...planePours] })
  if (file.ascii && empty.length) {
    const keep = zones.map(({ pour: _, ...z }) => z), b = refillZones({ ...board, pours: empty.map(i => sorted[i]), zones: keep }).board
    board = { ...board, zones: [...zones, ...b.zones.slice(keep.length).map(z => ({ ...z, pour: empty[z.pour!] }))] }
  }
  if (!planePours.length) return board
  // Versorgungsebenen stehen in Altium als Negativ in der Datei (gezeichnet ist, was fehlt) → hier füllen. Pads und Vias
  // ohne Anschluss an die Ebene haben dort keinen Restring, der Abstand zählt ab der Bohrung.
  const filled = refillZones(trimRings({ ...board, zones: [], pours: planePours }, { via: () => planeSet, pad: () => planeSet })).board
  return { ...board, vias: filled.vias, footprints: filled.footprints, pours: [...sorted, ...planePours], zones: [...board.zones, ...filled.zones.map(z => ({ ...z, pour: pours.length + z.pour! }))] }
}
