// Import von P-CAD-Platinen als ASCII (.pcb, „Save As → PCB ASCII", Kopf ACCEL_ASCII; P-CAD 2000 bis 2006). Die Datei ist
// eine verschachtelte Klammerliste; Längen stehen in der Einheit des Kopfs oder mit eigener Einheit dahinter, y zeigt nach oben.
// Bauteile oben werden gedreht, Bauteile unten zuerst gedreht und dann an der senkrechten Achse gespiegelt.
import { parseSExpr, child, children, isList, type SExpr } from '../sexpr'
import { viaSpan } from '../model'
import type { Ban, Board, Cutout, Footprint, Graphic, Pad, Pour, Shape, TextItem, Track, Vec2, Via, Zone } from '../model'
import { add, arcPoints, boardOutline, capsule, chainLoops, circlePoints, emptyBBox, offsetLoops, pointInPoly, polyArea, rotate, shapeBBox, uniteAreas } from '../geom'
import { INNER_CU, OUTER_CU, stackNames } from '../edit/layers'
import { besideNote, mainsNote } from '../import/boardNotes'
import { realOf, wildTurn } from '../import/number'
import { looseEdge } from '../import/looseEdge'
import { overbar, PinTable } from '../pinNames'
import { textWidthUnits } from '../export/strokeFont'
import { fileRules, type NetClass } from '../rules'
import { matchStackup, type Dielectric } from '../stackup'
import { fillEmpty, fillPlanes, pouredAreas, tieCopper, tieNote } from '../pads/padsCopper'
import { asUtf8, rawBytes } from '../pads/padsFile'
import { padsOf, type Form, type PadLayers, type Place, type Resolved } from '../pads/padsStacks'

export const isPcadAscii = (head: string): boolean => /^\uFEFF?\s*ACCEL_ASCII\b/i.test(head)
/** Binärdatei aus P-CAD: „II", wenige Bytes, dann im Klartext „P-CAD 2002 PCB V17…" */
export const isPcadBinary = (head: string): boolean => /^II[\s\S]{2,24}P-CAD[ \w.]{0,12} PCB\b/.test(head)
export const PCAD_BINARY = 'Diese P-CAD-Platine ist im Binärformat gespeichert, das BoardLab nicht lesen kann. Bitte in P-CAD PCB über „File → Save As" mit dem Typ „ASCII Files" speichern und diese Datei öffnen.'

type Node = SExpr[]
type Map2 = (p: Vec2) => Vec2
const UNIT: Record<string, number> = { mil: 0.0254, mm: 1, in: 25.4, inch: 25.4, um: 0.001 }
const norm = (a: number) => { if (wildTurn(a)) return a; const r = ((a % 360) + 360) % 360; return Math.abs(r - 360) < 1e-6 ? 0 : Math.round(r * 1000) / 1000 }
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })
const flat = (p: Vec2): Vec2 => ({ x: p.x, y: -p.y })
/** Schlüsselwörter dürfen groß oder klein geschrieben sein */
const lower = (e: Node) => { if (typeof e[0] === 'string') e[0] = e[0].toLowerCase(); for (const x of e) if (isList(x)) lower(x) }
const word = (e: Node | undefined, name: string): string => { const v = e && child(e, name)?.[1]; return typeof v === 'string' ? v : '' }
const yes = (e: Node | undefined, name: string) => /^true$/i.test(word(e, name))
const val = (e: Node | undefined, name: string) => realOf(word(e, name))
/** Der Text selbst: der erste Eintrag, der keine Klammer ist */
const say = (e: Node): string => (e.find((x, i) => i > 0 && typeof x === 'string') as string | undefined) ?? ''

/** Ohne Angabe im Kopf: Kyrillische Texte (Windows-1251) erkennt man daran, dass die hohen Zeichen ganze Wörter bilden */
function decode(text: string): string {
  const bytes = /[\x80-\uffff]/.test(text) ? rawBytes(text) : undefined; if (!bytes) return text
  const run = (text.match(/[\u00c0-\u00ff]{3,}/g) ?? []).join('').length, all = (text.match(/[\u00c0-\u00ff]/g) ?? []).length
  return asUtf8(bytes) ?? (run > all / 2 ? new TextDecoder('windows-1251').decode(bytes) : text)
}

/** Gehen die Klammern auf? Sonst ist die Datei abgeschnitten */
const complete = (t: string): boolean => {
  let depth = 0, quote = false
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); if (quote) { if (c === 92) i++; else if (c === 34) quote = false } else if (c === 34) quote = true; else if (c === 40) depth++; else if (c === 41) depth-- }
  return depth === 0 && !quote
}

interface Lay { no: number; name: string; plane: boolean; nets: string[]; attrs: Map<string, string> }
/** Form eines Pads oder Vias auf einer Lage: on = Lagennummer oder „signal", „plane", „nonsignal" */
interface StyleShape { on: string; kind: string; w: number; h: number; out: number; in: number; spoke: number; poly: Vec2[] }
interface Style { hole: number; plated: boolean; from: number; to: number; /** eigene Lötstopp-Aufweitung statt der Platinenvorgabe */ swell?: number; shapes: StyleShape[]; /** Angaben, die BoardLab nicht auswertet */ extra: string[] }
interface Font { ttf: boolean; h: number; w: number; bold: boolean; italic: boolean }

/** Feste Lagennummern: 1 oben, 2 unten, 3 Platinenumriss, darüber je Paar oben/unten */
const FIX: Record<number, string> = { 4: 'F.Mask', 5: 'B.Mask', 6: 'F.SilkS', 7: 'B.SilkS', 8: 'F.Paste', 9: 'B.Paste', 10: 'F.Fab', 11: 'B.Fab' }
const swap = (no: number) => no === 3 || no > 11 || no < 1 ? no : no < 3 ? 3 - no : no % 2 ? no - 1 : no + 1
/** Schriftmaße je Schrifthöhe (an einer Platine mit Hilfslinien abgelesen): Großbuchstabe, Grundlinie über dem unteren Rand
 *  des Textkastens, Höhe des Kastens (dazu die Strichbreite), Zeilenabstand, Breite gegenüber der BoardLab-Schrift */
const STROKE = { cap: 0.71, base: 0.19, box: 1.25, pitch: 1.375, wide: 0.955 }, OUTLINE = { cap: 0.65, base: 0.185, box: 1.1875, pitch: 1.1875, wide: 1 }

const DNP = /^(dnp|dni|dnf|do not (populate|place|install|fit|mount).*|not (fitted|populated|mounted|installed)|nicht best(ü|ue)ck(t|en))$/i
const MPN = /^(mpn|(mfr|mfg|manufacturer|hersteller)[ _.#]*\d*[ _.]*(part.*|p\/?n)|part[ _]?(number|no\.?|#))$/i, MAN = /^(manufacturer|mfr|mfg|hersteller|изготовитель)$/i
/** Angaben, die nur das Programm braucht */
const NOISE = /^(type|refdes|value|componentheight|simmodel|.*clearance|.*width|maxvias|viastyle|autorout.*|ripup|optimize|refdesprefix)$/i

export function importPcad(text: string, name = 'Board'): Board {
  // Zeilenwechsel in Texten stehen als \r\n; das \r braucht niemand
  const src = decode(text.replace(/^\uFEFF/, '')), root = parseSExpr(src.replace(/\\r/g, '')); root.forEach(e => { if (isList(e)) lower(e) })
  const top = (n: string) => root.find((e): e is Node => isList(e) && e[0] === n), pcb = top('pcbdesign'), lib = top('library') ?? [], list = top('netlist') ?? []
  if (!pcb) throw new Error(top('schematicdesign') ? 'Das ist ein P-CAD-Schaltplan, keine Platine. Bitte im Programmteil „PCB" öffnen und dort als ASCII speichern.' : 'In der P-CAD-Datei steckt keine Platine – vermutlich ist es eine Bibliothek oder nur eine Netzliste.')
  const warnings: string[] = [], lost = new Map<string, number>(), miss = (what: string, n = 1) => { if (n) lost.set(what, (lost.get(what) ?? 0) + n) }
  const unit = UNIT[word(top('asciiheader'), 'fileunits').toLowerCase()] ?? UNIT.mil

  // ---------- Bausteine ----------
  /** Längen eines Eintrags in mm; hinter jeder Zahl darf ihre Einheit stehen */
  const lens = (e: Node | undefined): number[] => {
    const out: number[] = []
    for (const x of e?.slice(1) ?? []) { if (typeof x !== 'string') continue; const m = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z]+)?$/i.exec(x), u = UNIT[(m ? m[2] ?? '' : x).toLowerCase()]; if (m) out.push(realOf(m[1]) * (u ?? unit)); else if (u && out.length) out[out.length - 1] *= u / unit }
    return out
  }
  const len = (e: Node | undefined, n: string) => lens(e && child(e, n))[0] ?? 0
  const pts = (e: Node | undefined): Vec2[] => e ? children(e, 'pt').map(p => { const [x = 0, y = 0] = lens(p); return { x, y } }) : []
  const point = (e: Node | undefined) => pts(e)[0] ?? { x: 0, y: 0 }
  const attrs = (e: Node | undefined): [string, string][] => e ? children(e, 'attr').filter(a => typeof a[1] === 'string').map(a => [(a[1] as string).trim(), typeof a[2] === 'string' ? a[2].trim() : '']) : []
  /** „0.180mm", „12.0mil" */
  const dim = (s: string | undefined) => lens(['', ...(s ?? '').trim().split(/\s+/)])[0] ?? 0

  // ---------- Lagen ----------
  const lays: Lay[] = children(pcb, 'layerdef').map(e => ({ no: val(e, 'layernum'), name: String(e[1]), plane: /^plane$/i.test(word(e, 'layertype')), nets: children(e, 'netnameref').map(n => String(n[1])), attrs: new Map(attrs(e)), type: word(e, 'layertype').toLowerCase() })).filter(l => l.no === 1 || l.no === 2 || l.type !== 'nonsignal')
  const rows = child(pcb, 'layersstackup') ? children(child(pcb, 'layersstackup')!, 'layerstackupdata').map(e => ({ name: word(e, 'layerstackupname'), t: dim(word(e, 'layerstackupthickness')), mat: word(e, 'layerstackupmaterial'), er: Number(word(e, 'layerstackupdielectricconstant')) || 0 })) : []
  const order = (l: Lay) => l.no === 1 ? -1 : l.no === 2 ? 1e6 : (i => i < 0 ? lays.indexOf(l) + 1e3 : i)(rows.findIndex(r => r.name === l.name))
  lays.sort((a, b) => order(a) - order(b))
  if (!lays.length) lays.push({ no: 1, name: 'Top', plane: false, nets: [], attrs: new Map() }, { no: 2, name: 'Bottom', plane: false, nets: [], attrs: new Map() })
  const CU = stackNames(lays.length), cuOf = new Map(lays.map((l, i) => [l.no, CU[i]])), layerOf = (no: number) => cuOf.get(no) ?? FIX[no] ?? (no === 3 ? 'Dwgs.User' : 'Cmts.User')
  const LAY: PadLayers = { plot: { silk: {}, mask: {}, paste: {} }, copper: CU, bottom: 2 }, hasPlanes = lays.some(l => l.plane)

  // ---------- Pad- und Via-Formen, Schriften ----------
  const STYLE = /^(holediam|startrange|endrange|isholeplated|useglobalswell|localswell|(pad|via)shape)$/
  const styles = (kind: 'pad' | 'via') => new Map(children(lib, kind + 'styledef').map((e): [string, Style] => [String(e[1]), {
    extra: e.filter(isList).map(x => String(x[0])).filter(x => !STYLE.test(x)),
    hole: len(e, 'holediam'), plated: !/^false$/i.test(word(e, 'isholeplated')), from: val(e, 'startrange'), to: val(e, 'endrange'), ...(/^false$/i.test(word(e, 'useglobalswell')) || child(e, 'localswell') ? { swell: len(e, 'localswell') } : {}),
    shapes: children(e, kind + 'shape').map(s => ({ on: word(s, 'layernumref') || word(s, 'layertype').toLowerCase(), kind: word(s, kind + 'shapetype').toLowerCase(), w: len(s, 'shapewidth'), h: len(s, 'shapeheight'), out: len(s, 'outsidediam'), in: len(s, 'insidediam'), spoke: len(s, 'spokewidth'), poly: pts(child(s, 'outline') ?? child(s, 'pcbpoly')) }))
  }]))
  const padStyles = styles('pad'), viaStyles = styles('via'), swell = pcb && child(pcb, 'pcbdesignheader'), maskGrow = swell && child(swell, 'solderswell') ? r4(len(swell, 'solderswell')) : undefined, pasteGrow = r4(len(swell, 'pasteswell'))
  let soft = false
  const formOf = (s: StyleShape | undefined, ori: number, back: boolean): Form | undefined => {
    if (!s) return undefined
    const f: Form = { kind: 'round', w: s.w, h: s.h, ori, off: 0, corner: 0, inner: 0 }
    if (s.kind.startsWith('thrm')) return s.in > 0 ? { ...f, w: s.in, h: s.in } : undefined
    if (s.kind === 'polygon') return s.poly.length > 2 ? { ...f, kind: 'poly', poly: s.poly.map(p => back ? p : flat(p)), w: 2 * Math.max(...s.poly.map(p => Math.abs(p.x))), h: 2 * Math.max(...s.poly.map(p => Math.abs(p.y))) } : undefined
    if (!(s.w > 0) || !(s.h > 0) || /^(mthole|target|direct|noconnect)$/.test(s.kind)) return undefined
    // Den Eckenradius runder Rechtecke nennt die Datei nicht. Eine Ellipse liegt ganz im Oval gleicher Maße – mit ihm stimmen die Abstände auf der sicheren Seite.
    if (s.kind === 'rndrect') { soft = true; return { ...f, kind: 'rect', corner: Math.min(s.w, s.h) / 4 } }
    return s.kind === 'rect' ? { ...f, kind: 'rect' } : Math.abs(s.w - s.h) < 1e-6 ? f : { ...f, kind: 'oval' }
  }
  /** Form rundum um g größer (negativ: kleiner); undefined, wenn nichts übrig bleibt */
  const swollen = (f: Form, g: number): Form | undefined => {
    if (f.kind !== 'poly') return f.w + 2 * g > 1e-6 && f.h + 2 * g > 1e-6 ? { ...f, w: f.w + 2 * g, h: f.h + 2 * g } : undefined
    const l = (g ? offsetLoops([f.poly ?? []], g) : [f.poly ?? []]).filter(p => p.length > 2).sort((a, b) => Math.abs(polyArea(b)) - Math.abs(polyArea(a)))[0]
    return l && Math.abs(polyArea(l)) > 1e-6 ? { ...f, poly: l, w: 2 * Math.max(...l.map(p => Math.abs(p.x))), h: 2 * Math.max(...l.map(p => Math.abs(p.y))) } : undefined
  }
  /** Stil auf die Lagen der Platine beziehen. Er beschreibt die Bestückungsseite als Lage 1; unten tauschen die Seiten. */
  const resolve = (st: Style, ori: number, back: boolean): Resolved => {
    for (const x of st.extra.splice(0)) miss(`Angabe(n) „${x}" in Pad- und Via-Formen`)
    const r: Resolved = { cu: new Map(), mask: { F: [], B: [] }, paste: { F: [], B: [] }, odd: [], shut: [] }, at = (no: number, type: string) => st.shapes.find(s => s.on === String(no)) ?? st.shapes.find(s => s.on === type)
    lays.forEach((l, i) => {
      const no = back ? swap(l.no) : l.no, sig = formOf(at(no, 'signal'), ori, back); if (!l.plane) { if (sig) r.cu.set(CU[i], sig); return }
      const s = at(no, 'plane'); if (sig || s?.in) r.cu.set(CU[i], sig ?? formOf(s, ori, back)!)
      if (s?.kind === 'direct') r.how = 'solid'; else if (s?.kind === 'noconnect') r.how = 'none'; else if (s?.kind.startsWith('thrm') && s.out > s.in && s.spoke > 0) r.relief = { gap: (s.out - s.in) / 2, width: s.spoke }
    })
    for (const [no, what, side] of [[4, 'mask', 'F'], [5, 'mask', 'B'], [8, 'paste', 'F'], [9, 'paste', 'B']] as const) {
      const n = back ? swap(no) : no, s = st.shapes.find(x => x.on === String(n)), cu = r.cu.get(side + '.Cu')
      // Ohne eigene Form auf der Lacklage ist die Öffnung das Kupfer mit der allgemeinen Aufweitung, auch bei Vias. Zugedeckte Vias
      // nennt P-CAD ausdrücklich (NoConnect auf Lage 4 und 5): In einer echten Datei stehen solche und Vias ohne Angabe nebeneinander.
      if (!s) {
        if (what !== 'mask' || st.swell === undefined || !cu) continue
        const f = swollen(cu, st.swell)
        // Bleibt nach einer negativen Aufweitung nicht mehr übrig als die Bohrung, ist der Lack dort geschlossen
        if (!f || Math.min(f.w, f.h) <= st.hole + 1e-6) r.shut!.push(`mask ${side}`); else r.mask[side].push({ level: no, f })
        continue
      }
      const f = formOf(s, ori, back); if (f) r[what][side].push({ level: no, f }); else r.shut!.push(`${what} ${side}`)
    }
    return r
  }
  const fonts = new Map(children(lib, 'textstyledef').map((e): [string, Font] => {
    const all = children(e, 'font'), ttf = yes(e, 'textstyledisplayttype') ? all.find(f => /truetype/i.test(word(f, 'fonttype'))) : undefined, f = ttf ?? all.find(f => /stroke/i.test(word(f, 'fonttype'))) ?? all[0]
    return [String(e[1]), { ttf: !!ttf, h: len(f, 'fontheight'), w: len(f, 'strokewidth'), bold: val(f, 'fontweight') > 550, italic: yes(f, 'fontitalic') || val(f, 'fontitalic') > 0 }]
  }))
  /** Text; at und rot wie auf der Platine (y nach oben). Der Anker sitzt am Kasten um den Text, nicht an der Grundlinie. */
  const textItem = (e: Node, s: string, layer: string, at: Vec2, rot: number, flip: boolean): TextItem | undefined => {
    const f = fonts.get(word(e, 'textstyleref')) ?? { ttf: false, h: 2.54, w: 0.254, bold: false, italic: false }, m = f.ttf ? OUTLINE : STROKE, size = f.h * m.cap; if (!s.trim() || !(size > 0)) return undefined
    const j = word(e, 'justify').toLowerCase() || 'lowerleft', up = j.startsWith('upper'), low = j.startsWith('lower'), rows = s.replace(/\n+$/, '').split('\n'), tall = m.box * f.h + (f.ttf ? 0 : f.w), shift = low ? m.base * f.h : up ? (m.base + m.cap) * f.h - tall : (m.base + m.cap / 2) * f.h - tall / 2
    const [ew] = lens(child(e, 'extent')), units = Math.max(...rows.map(textWidthUnits)) * size, wide = ew > 0 && units > 0 ? Math.min(1.4, Math.max(0.4, ew / units)) : m.wide, o = rotate({ x: 0, y: -shift }, rot)
    return {
      layer, text: rows.join('\n'), at: { x: at.x + (flip ? -o.x : o.x), y: -at.y + o.y }, rot: norm(flip ? -rot : rot), size: r4(size), thickness: r4(f.ttf || !(f.w > 0) ? size * (f.bold ? 0.2 : 0.13) : f.w), mirror: flip, wscale: r4(wide),
      justify: j.endsWith('right') ? 'right' : j.endsWith('center') ? 'center' : 'left', vAlign: low ? 'bottom' : up ? 'top' : 'middle', ...(rows.length > 1 ? { pitch: r4(m.pitch / m.cap) } : {}), ...(f.italic ? { italic: true } : {})
    }
  }

  // ---------- Linien und Bögen ----------
  const onArc = (c: Vec2, r: number, a: number): Vec2 => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) })
  /** Bogen um c gegen den Uhrzeigersinn */
  const arcShape = (c: Vec2, r: number, a0: number, sweep: number, w: number, T: Map2): Shape => Math.abs(sweep) > 2 * Math.PI - 1e-3 ? { t: 'circle', c: T(c), r, w, fill: false } : { t: 'arc', a: T(onArc(c, r, a0)), m: T(onArc(c, r, a0 + sweep / 2)), b: T(onArc(c, r, a0 + sweep)), w }
  const strokeOf = (e: Node, T: Map2): Shape | undefined => {
    const w = len(e, 'width'), p = pts(e)
    if (e[0] === 'line') return p.length > 1 && Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) > 1e-6 ? { t: 'line', a: T(p[0]), b: T(p[1]), w } : undefined
    if (e[0] === 'arc') { const r = len(e, 'radius'); return p.length && r > 0 ? arcShape(p[0], r, val(e, 'startangle') * Math.PI / 180, val(e, 'sweepangle') * Math.PI / 180, w, T) : undefined }
    if (e[0] === 'triplepointarc' && p.length > 2) { const [c, a, b] = p, r = Math.hypot(a.x - c.x, a.y - c.y), a0 = Math.atan2(a.y - c.y, a.x - c.x), d = Math.atan2(b.y - c.y, b.x - c.x) - a0, full = Math.hypot(a.x - b.x, a.y - b.y) < 1e-4; return r > 1e-6 ? arcShape(c, r, a0, full ? 2 * Math.PI : (d + 4 * Math.PI) % (2 * Math.PI), w, T) : undefined }
    return undefined
  }
  /** Fläche, die ein Strich bedeckt */
  const voidOf = (s: Shape): Vec2[][] => {
    const p = s.t === 'line' ? [s.a, s.b] : s.t === 'arc' ? arcPoints(s.a, s.m, s.b) : s.t === 'circle' ? (c => [...c, c[0]])(circlePoints(s.c, s.r)) : []
    return p.slice(1).map((b, i) => capsule(p[i], b, Math.max(s.w / 2, 0.01), 6))
  }
  const polyOf = (e: Node, T: Map2) => { const p = pts(child(e, 'pcbpoly') ?? e); return p.map(T) }

  // ---------- Netze ----------
  const nets: string[] = [''], netIdx = new Map<string, number>(), pinNet = new Map<string, number>()
  const net = (n: string): number => { if (!n) return 0; let i = netIdx.get(n); if (i === undefined) { i = nets.length; nets.push(n); netIdx.set(n, i) } return i }
  const netAttrs = new Map<string, [string, string][]>()
  for (const e of children(list, 'net')) { const n = String(e[1]), i = net(n); for (const k of children(e, 'node')) pinNet.set(`${k[1]}|${k[2]}`, i); const a = attrs(e); if (a.length) netAttrs.set(n, a) }
  const netOf = (e: Node) => net(word(e, 'netnameref'))

  const graphics: Graphic[] = [], texts: TextItem[] = [], tracks: Track[] = [], vias: Via[] = [], zones: Zone[] = [], pours: Pour[] = [], cutouts: Cutout[] = [], footprints: Footprint[] = [], planes: Pour[] = [], edge: Shape[] = []
  const ban = (layer: string, poly: Vec2[], bans: Ban[], part?: string) => { if (poly.length > 2) cutouts.push({ layer, poly, bans, ...(part ? { part } : {}) }) }
  /** Sperrflächen und Ausschnitte; true, wenn e eine war */
  const block = (e: Node, layer: string, T: Map2, part?: string): boolean => {
    const cu = layer === '*' || layer.endsWith('.Cu')
    if (e[0] === 'polykeepout') { if (cu) ban(layer, polyOf(e, T), ['track', 'via'], part); return true }
    if (e[0] === 'polycutout') { if (cu) ban(layer, polyOf(e, T), ['pour'], part); return true }
    if (e[0] === 'linekeepout') { const l = child(e, 'line') ?? e, p = pts(l); if (cu && p.length > 1) ban(layer, capsule(T(p[0]), T(p[1]), Math.max(len(l, 'width') / 2, 0.01), 6), ['track', 'via'], part); return true }
    return false
  }

  // ---------- Vias ----------
  const noVia = new Map<string, number>(), viaInfo = new Map<string, Omit<Via, 'at' | 'net'> & { mixed: boolean; square: boolean } | null>()
  let mixed = 0, square = 0
  const viaOf = (n: string) => {
    const hit = viaInfo.get(n); if (hit !== undefined) return hit
    const st = viaStyles.get(n); if (!st || !(st.hole > 0)) { viaInfo.set(n, null); return null }
    const a = cuOf.get(st.from), b = cuOf.get(st.to), span = a && b ? viaSpan(a, b, CU).span : undefined, r = resolve(st, 0, false), i0 = span ? CU.indexOf(span[0]) : 0, i1 = span ? CU.indexOf(span[1]) : CU.length - 1
    // Auf Versorgungslagen nennt der Stil die Wärmefalle, keinen Ring; für den Durchmesser zählen die übrigen Lagen
    const on = lays.map((l, i) => ({ l: CU[i], plane: l.plane, f: r.cu.get(CU[i]) })).slice(i0, i1 + 1).filter(x => !x.plane), rings = on.filter(x => x.f && Math.min(x.f.w, x.f.h) > st.hole + 0.002), sizes = rings.map(x => Math.min(x.f!.w, x.f!.h)), d = sizes.length ? Math.min(...sizes) : st.hole
    const open = (s: 'F' | 'B') => !r.shut!.includes('mask ' + s), bare = rings.length ? on.filter(x => !rings.includes(x)).map(x => x.l) : []
    const info = { d, drill: st.hole, ...(open('F') ? { tentTop: false } : {}), ...(open('B') ? { tentBottom: false } : {}), ...(span ? { span } : {}), ...(bare.length ? { bare } : {}), mixed: sizes.some(x => x - d > 0.005), square: rings.some(x => x.f!.kind === 'rect') }
    viaInfo.set(n, info); return info
  }
  const putVia = (e: Node, at: Vec2, nt: number) => {
    const n = word(e, 'viastyleref'), i = viaOf(n); if (!i) { noVia.set(n, (noVia.get(n) ?? 0) + 1); return }
    const { mixed: m, square: q, ...v } = i; if (m) mixed++; if (q) square++
    vias.push({ at, ...v, net: nt })
  }

  // ---------- Bauteile ----------
  const patterns = new Map([...children(lib, 'patterndefextended'), ...children(lib, 'patterndef')].map(e => [String(e[1]), e])), comps = new Map(children(lib, 'compdef').map(e => [String(e[1]), e])), insts = new Map(children(list, 'compinst').map(e => [String(e[1]), e]))
  /** Grafik einer Bauform; seit 2004 kann es mehrere geben */
  const drawing = (def: Node, want: string): Node => { const all = children(def, 'patterngraphicsdef'); return all.find(g => word(g, 'patterngraphicsnamedef') === (want || word(def, 'patterngraphicsnameref'))) ?? all[0] ?? def }
  const cache = new Map<string, Resolved>(), noPattern: string[] = []
  let bald = 0, noStyle = 0, fixed = 0
  const padOf = (e: Node, num: string, nt: number, place: Place, L: Map2): Pad[] => {
    const n = word(e, 'padstyleref'), st = padStyles.get(n); if (!st) { noStyle++; return [] }
    const ori = norm(val(e, 'rotation')), key = `${n}|${ori}|${place.back}`; let r = cache.get(key); if (!r) cache.set(key, r = resolve(st, ori, place.back))
    // Anschlussart der Versorgungslagen nur nennen, wenn es welche gibt: Gegossene Flächen haben ihre eigene Angabe
    const res = padsOf({ num, net: nt, at: L(point(e)) }, { drill: st.hole, plated: st.plated }, hasPlanes ? r : { ...r, how: undefined, relief: undefined }, LAY, place, maskGrow); if (res.bald) bald++
    return pasteGrow ? res.pads.map(p => p.pasteMargin === undefined && p.layers.some(l => l.endsWith('.Paste')) ? { ...p, pasteMargin: pasteGrow } : p) : res.pads
  }
  const buildPart = (e: Node): Footprint => {
    const ref = word(e, 'refdesref'), def = patterns.get(word(e, 'patternref')), back = yes(e, 'isflipped'), ori = val(e, 'rotation'), pos = point(e), at = flat(pos), rot = norm(back ? 180 - ori : ori), place: Place = { at, rot, back }
    const L: Map2 = back ? p => ({ x: p.x, y: p.y }) : flat, W: Map2 = p => add(at, rotate(L(p), rot)), inst = insts.get(ref), comp = inst && comps.get(word(inst, 'compref')), g = def && drawing(def, word(e, 'patterngraphicsnameref')), own = children(e, 'patterngraphicsref').find(x => word(x, 'patterngraphicsnameref') === word(e, 'patterngraphicsnameref')) ?? child(e, 'patterngraphicsref') ?? e
    if (!def) noPattern.push(ref || '?')
    // Pad-Nummer → Pin des Bauteils; mit ihm rechnet die Netzliste
    const map = new Map<string, string>(), ap = comp && child(comp, 'attachedpattern'), pm = ap && child(ap, 'padpinmap'); let last = ''
    for (const x of pm ?? []) if (isList(x)) { if (x[0] === 'padnum') last = String(x[1]); else if (x[0] === 'comppinref' && last) map.set(last, String(x[1])) }
    const pads: Pad[] = [], gr: Graphic[] = [], local: Graphic[] = [], tx: TextItem[] = [], put = (layer: string, make: (T: Map2) => Shape | undefined) => { const a = make(L), b = make(W); if (a && b) { local.push({ layer, shape: a }); gr.push({ layer, shape: b }) } }
    const ties: Node[] = []
    for (const x of g ? child(g, 'multilayer') ?? [] : []) {
      if (!isList(x)) continue
      if (x[0] === 'pad') { const no = word(x, 'padnum'), num = map.get(no) ?? (word(x, 'defaultpindes') || no); pads.push(...padOf(x, num, pinNet.get(`${ref}|${num}`) ?? 0, place, L)) } else if (x[0] === 'via') ties.push(x)
      else if (!block(x, '*', W, ref) && !/^(pickpoint|gluepoint|testpoint|refpoint|infopoint|layernumref)$/.test(String(x[0]))) miss(`Element(e) „${x[0]}" in Bauformen`)
    }
    // Vias in der Bauform gehören zu dem Pad, in dem sie sitzen
    for (const v of ties) { const p = W(point(v)), hit = pads.find(q => q.net && Math.hypot(q.at.x - p.x, q.at.y - p.y) < Math.max(q.size.x, q.size.y) / 2); putVia(v, p, hit?.net ?? 0) }

    const labels: { e: Node; layer: string }[] = []
    for (const lc of g ? children(g, 'layercontents') : []) {
      const no = val(lc, 'layernumref'), layer = no > 11 && !cuOf.has(no) ? 'Cmts.User' : layerOf(back ? swap(no) : no)
      for (const x of lc) {
        if (!isList(x) || x[0] === 'layernumref') continue
        const k = String(x[0])
        if (/^(line|arc|triplepointarc)$/.test(k)) { if (no === 3) { const s = strokeOf(x, W); if (s) edge.push(s) } else put(layer, T => strokeOf(x, T)) }
        else if (k === 'pcbpoly' || k === 'poly') put(layer, T => { const p = polyOf(x, T); return p.length > 2 ? { t: 'poly', pts: p, w: 0, fill: true } : undefined })
        else if (k === 'attr') labels.push({ e: x, layer })
        else if (k === 'text') { const q = add(at, rotate(L(point(x)), rot)), t = textItem(x, say(x), layer, flat(q), ori + val(x, 'rotation'), back !== yes(x, 'isflipped')); if (t) tx.push(t) }
        else if (!block(x, layer, W, ref)) miss(`Element(e) „${k}" in Bauformen`)
      }
    }
    // ---------- Angaben ----------
    const all = new Map([...attrs(comp), ...attrs(inst), ...attrs(own)].filter(([, v]) => v)), value = word(inst, 'compvalue').trim() || all.get('Value') || word(comp, 'originalname') || '', type = word(inst, 'originalname') || word(comp, 'originalname'), libName = word(def, 'originalname') || word(e, 'patternref')
    const props: Record<string, string> = {}, find = (re: RegExp) => [...all].find(([k]) => re.test(k))?.[1] ?? '', mpn = find(MPN), man = find(MAN), height = dim(all.get('ComponentHeight'))
    if (mpn) props.MPN = mpn
    if (man) props.Manufacturer = man
    const lcsc = [...all].find(([k, v]) => /^C\d{3,}$/i.test(v) && /lcsc|jlc|supplier/i.test(k))?.[1]; if (lcsc) props.LCSC = lcsc.toUpperCase()
    if (type && type !== value) props['Part Type'] = type
    for (const [k, v] of all) if (!NOISE.test(k) && !(k in props) && !MPN.test(k) && !MAN.test(k) && v.length <= 200 && Object.keys(props).length < 40) props[k] = v
    // ---------- Beschriftungen: Ort und Winkel stehen am gesetzten Bauteil schon so, wie sie auf der Platine liegen ----------
    const placed = new Map(children(own, 'attr').map(a => [String(a[1]), a]))
    for (const { e: d, layer } of labels) {
      const k = String(d[1]), a = placed.get(k) ?? d, moved = placed.has(k) && !!child(a, 'pt'), s = /^refdes$/i.test(k) ? ref : /^value$/i.test(k) ? value : /^type$/i.test(k) ? type : all.get(k.trim()) ?? '', shown = yes(a, 'isvisible') || (!placed.has(k) && yes(d, 'isvisible'))
      if (!s || !shown) { if (!s || !/^refdes$/i.test(k)) continue }
      const p = moved ? { x: pos.x + point(a).x, y: pos.y + point(a).y } : flat(add(at, rotate(L(point(d)), rot))), t = textItem(moved ? a : d, s, shown ? layer : `${back ? 'B' : 'F'}.Fab`, p, moved ? val(a, 'rotation') : ori + val(d, 'rotation'), moved ? yes(a, 'isflipped') : back !== yes(d, 'isflipped'))
      if (t) tx.push(t)
    }
    // „compPin" nennt zu jedem Pin seinen Namen, Überstriche stehen zwischen „~"
    const pins = new PinTable(); for (const x of comp ? children(comp, 'comppin') : []) pins.add(String(x[1] ?? ''), overbar(word(x, 'pinname')))
    pins.put(pads)
    const smd = new Set(pads.filter(p => p.type === 'smd' && p.num).map(p => p.num)), thru = new Set(pads.filter(p => p.type === 'thru' && !smd.has(p.num)).map(p => p.num)), fid = pads.length === 1 && pads[0].type === 'smd' && /FIDUC|(^|[^A-Z])FID([^A-Z]|$)/i.test(libName)
    return {
      ref, value, lib: libName, at, rot, side: back ? 'bottom' : 'top', pads, graphics: gr, localGraphics: local, texts: tx, models: [], props, dnp: DNP.test(value) || [...all].some(([k, v]) => DNP.test(v) && !MPN.test(k)), excludeFromBom: fid || !inst, excludeFromPos: fid, ...(yes(e, 'isfixed') ? { locked: true } : {}),
      tht: thru.size > 0 && thru.size >= smd.size, ...(height > 0.02 && height < 200 ? { height: r4(height) } : {}), ...(fid ? { role: 'fiducial' as const } : {})
    }
  }

  // ---------- Entwurf: was auf allen Lagen liegt ----------
  const free: Footprint[] = []
  for (const ml of children(pcb, 'multilayer')) for (const e of ml) {
    if (!isList(e)) continue
    if (e[0] === 'pattern') footprints.push(buildPart(e)); else if (e[0] === 'via') putVia(e, flat(point(e)), netOf(e))
    else if (e[0] === 'pad') {
      // Pad ohne Bauteil: ein eigenes kleines Teil, damit Bohrung und Lack erhalten bleiben
      const back = yes(e, 'isflipped'), at = flat(point(e)), pads = padOf([...e.filter(x => !(isList(x) && x[0] === 'pt'))], '1', netOf(e), { at, rot: back ? 180 : 0, back }, p => p)
      const hole = pads.some(p => p.type === 'np_thru' || (p.drill?.d ?? 0) >= 2.5)
      if (pads.length) free.push({ ref: '', value: hole ? 'Befestigungsloch' : 'Lötpad', lib: 'P-CAD:' + (hole ? 'MountingHole' : 'SolderPad'), at, rot: back ? 180 : 0, side: back ? 'bottom' : 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: true, excludeFromPos: true, tht: pads.some(p => p.type === 'thru') })
    } else if (!block(e, '*', flat) && !/^(pickpoint|gluepoint|testpoint|refpoint|infopoint|fromto)$/.test(String(e[0]))) miss(`Element(e) „${e[0]}"`)
  }
  const refs = new Set(footprints.map(f => f.ref)); let k = 0
  for (const f of free) { do k++; while (refs.has(`PAD${k}`)); footprints.push({ ...f, ref: `PAD${k}` }) }

  // ---------- Entwurf: einzelne Lagen ----------
  /** Striche, Pfeile und Texte aus verschachtelten Einträgen (Bemaßung) */
  const sketch = (e: Node, layer: string) => { for (const x of e) if (isList(x)) {
    const s = strokeOf(x, flat), p = /^(pcb)?poly$/.test(String(x[0])) ? polyOf(x, flat) : [], t = x[0] === 'text' ? textItem(x, say(x), layer, point(x), val(x, 'rotation'), yes(x, 'isflipped')) : undefined
    if (s) graphics.push({ layer, shape: s }); else if (p.length > 2) graphics.push({ layer, shape: { t: 'poly', pts: p, w: 0, fill: true } }); else if (t) texts.push(t); else sketch(x, layer)
  } }
  const nc = new Map(lays.map(l => [l.no, Math.max(...['PadToLineClearance', 'LineToLineClearance', 'ViaToLineClearance', 'PadToPadClearance', 'ViaToPadClearance', 'ViaToViaClearance'].map(n => dim(l.attrs.get(n))), 0)]))
  const edgeGap = dim(attrs(child(list, 'globalattrs')).find(([k]) => /^boardedgeclearance$/i.test(k))?.[1])
  let hatched = 0
  for (const lc of children(pcb, 'layercontents')) {
    const no = val(lc, 'layernumref'), layer = layerOf(no), cu = cuOf.has(no), plane = lays.find(l => l.no === no)?.plane
    for (const e of lc) {
      if (!isList(e) || e[0] === 'layernumref') continue
      const k = String(e[0]); if (yes(e, 'isfixed')) fixed++
      if (/^(line|arc|triplepointarc)$/.test(k)) {
        const s = strokeOf(e, flat); if (!s) continue
        if (no === 3) edge.push(s)
        // Auf einer Versorgungslage zeichnet P-CAD das Negativ: Linien und Flächen sind dort Trennungen im Kupfer
        else if (plane) for (const q of voidOf(s)) ban(layer, q, ['pour'])
        else if (cu && !(s.w > 0)) { if (s.t !== 'line' || Math.hypot(s.a.x - s.b.x, s.a.y - s.b.y) > 0.01) miss('Leiterbahn(en) ohne Breite') }
        else if (cu && s.t === 'line') tracks.push({ layer, a: s.a, b: s.b, w: s.w, net: netOf(e) })
        else if (cu && s.t === 'arc') tracks.push({ layer, a: s.a, m: s.m, b: s.b, w: s.w, net: netOf(e) })
        else if (cu && s.t === 'circle') { const n = netOf(e), q = (a: number) => add(s.c, rotate({ x: s.r, y: 0 }, a)); tracks.push({ layer, a: q(0), m: q(90), b: q(180), w: s.w, net: n }, { layer, a: q(180), m: q(270), b: q(0), w: s.w, net: n }) }
        else graphics.push({ layer, shape: s })
      } else if (k === 'text') { const t = textItem(e, say(e), layer, point(e), val(e, 'rotation'), yes(e, 'isflipped')); if (t) texts.push(t) }
      else if (k === 'pcbpoly' || k === 'poly') { const p = polyOf(e, flat); if (p.length < 3) continue; if (plane) ban(layer, p, ['pour']); else if (cu) zones.push({ layer, net: netOf(e), polys: [p], filled: true }); else graphics.push({ layer, shape: { t: 'poly', pts: p, w: 0, fill: true } }) }
      else if (/^copperpour/.test(k)) {
        const w = len(e, 'width'), outline = polyOf(child(e, 'pcbpoly') ?? child(e, 'pouroutline') ?? [], flat), nt = netOf(e) || net(word(child(e, 'pcbpoly'), 'netnameref')); if (!cu || outline.length < 3) { miss('Kupferfläche(n) außerhalb der Kupferlagen'); continue }
        if (!/solid/i.test(word(e, 'pourtype')) && len(e, 'pourspacing') > w + 0.02) hatched++
        const i = pours.length, how = (t: string): Pour['connect'] => /^(notherm|direct)$/i.test(t) ? 'solid' : 'relief', rem = child(e, 'islandremoval')
        pours.push({
          layer, net: nt, outline, clearance: r4((yes(e, 'usedesignrules') ? nc.get(no) : 0) || len(e, 'pourbackoff') || 0.2), edgeClearance: edgeGap || 0.25, minWidth: Math.max(0.05, r4(w)), connect: how(word(e, 'thermaltype')), thermalGap: r4(len(e, 'pourbackoff') || 0.25), spokeWidth: r4(len(e, 'thermalwidth') || 0.25),
          removeIslands: !!rem && !/^none$/i.test(String(rem[1])), priority: 0
        })
        const areas = children(e, 'island').flatMap(isl => uniteAreas(pouredAreas({ loop: pts(child(isl, 'islandoutline')).map(flat), w }, children(isl, 'cutout').map(c => ({ loop: pts(child(c, 'cutoutoutline')).map(flat), w }))), children(isl, 'thermal').flatMap(t => {
          // ohne eigene Breite gilt die der Fläche, sonst die Strichbreite
          const p = pts(t), b = len(t, 'thermalwidth') || len(e, 'thermalwidth') || w; return p.length > 1 && b > 0 ? [capsule(flat(p[0]), flat(p[1]), b / 2)] : []
        }))).filter(a => Math.abs(polyArea(a.outer)) > 1e-3)
        if (areas.length) zones.push({ layer, net: nt, polys: areas.map(a => a.outer), holes: areas.map(a => a.holes), filled: true, pour: i })
      } else if (k === 'planeobj') {
        const p = polyOf(child(e, 'pcbpoly') ?? child(e, 'planeoutline') ?? [], flat); if (!cu || p.length < 3) continue
        // Der Rand der Teilfläche ist im Negativ ein Strich: Er trennt sie in seiner vollen Breite vom übrigen Kupfer
        p.forEach((a, i) => ban(layer, capsule(a, p[(i + 1) % p.length], Math.max(len(e, 'width') / 2, 0.01), 6), ['pour']))
        planes.push({ layer, net: netOf(e) || net(word(child(e, 'pcbpoly'), 'netnameref')), outline: p, clearance: 0, edgeClearance: edgeGap || 0.25, minWidth: 0.1, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.25, removeIslands: true, priority: 0 })
      } else if (k === 'dimension') sketch(e, cu || no === 3 ? 'Dwgs.User' : layer)
      // Offene Verbindungen findet BoardLab selbst
      else if (k === 'fromto') continue
      else if (k === 'table') miss('Tabelle(n)')
      else if (!block(e, layer, flat)) miss(`Element(e) „${k}"`)
    }
  }

  // Ein Ausschnitt gilt in P-CAD für die Mitte des Strichs, mit dem die Fläche ihren Rand zeichnet: Kupfer reicht um dessen
  // halbe Breite hinein. BoardLab rechnet mit dem Rand des Kupfers, der Ausschnitt wird deshalb so viel kleiner.
  const real = cutouts.flatMap(c => {
    if (c.bans?.join() !== 'pour') return [c]
    // je Lage für sich: Auf Versorgungslagen (Negativ) gibt es keinen Strich, dort gilt der Ausschnitt in voller Größe. Treffen sich in einem
    // Ausschnitt mehrere Flächen, zählt der dünnste Strich – so bleibt eher zu viel frei als zu wenig.
    const over = pours.filter(p => (c.layer === '*' || p.layer === c.layer) && (c.poly.some(q => pointInPoly(q.x, q.y, p.outline)) || p.outline.some(q => pointInPoly(q.x, q.y, c.poly))))
    const pen = (l: string) => { const v = over.filter(p => p.layer === l).map(p => p.minWidth); return v.length ? Math.min(...v) : 0 }
    const cut = (layer: string, w: number) => w ? offsetLoops([c.poly], -w / 2).filter(l => l.length > 2).map(poly => ({ ...c, layer, poly })) : [{ ...c, layer }]
    if (c.layer !== '*') return cut(c.layer, pen(c.layer))
    const w = CU.map(pen); return w.every(v => v === w[0]) ? cut('*', w[0]) : CU.flatMap((l, i) => cut(l, w[i]))
  })

  // ---------- Umriss ----------
  // Doppelt gezeichnete Kanten (dünn und dick übereinander) zählen einmal
  const once = new Map<string, Shape>(), K = (p: Vec2) => `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)}`
  for (const s of edge) once.set(s.t === 'circle' ? `c${K(s.c)},${Math.round(s.r * 1e3)}` : s.t === 'line' ? [K(s.a), K(s.b)].sort().join('|') : s.t === 'arc' ? [K(s.a), K(s.b)].sort().join('|') + K(s.m) : '', s)
  const loose: Vec2[][] = []
  let { outline, other } = boardOutline(chainLoops([...once.values()], 0.02, loose))
  warnings.push(...looseEdge(loose, 'auf der Lage „Board"'))
  if (other) warnings.push(`Die Datei enthält ${other} weitere geschlossene Kontur(en) außerhalb der Platine. BoardLab zeigt und exportiert nur die größte.`)
  const bbox = emptyBBox()
  if (!outline.length) {
    for (const t of tracks) shapeBBox({ t: 'line', a: t.a, b: t.b, w: 0 }, bbox)
    for (const x of footprints) for (const p of x.pads) shapeBBox({ t: 'circle', c: p.at, r: Math.max(p.size.x, p.size.y) / 2, w: 0, fill: false }, bbox)
    for (const l of [...zones.flatMap(z => z.polys), ...texts.map(t => [t.at])]) for (const p of l) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)
    if (!Number.isFinite(bbox.minX)) throw new Error('Die P-CAD-Datei enthält weder einen Platinenumriss noch Bauteile oder Leiterbahnen – nichts darzustellen.')
    outline = [[{ x: bbox.minX - 2, y: bbox.minY - 2 }, { x: bbox.maxX + 2, y: bbox.minY - 2 }, { x: bbox.maxX + 2, y: bbox.maxY + 2 }, { x: bbox.minX - 2, y: bbox.maxY + 2 }]]
    warnings.push('Kein geschlossener Platinenumriss auf der Lage „Board" – Rechteck um alle Elemente angenommen.')
  }
  for (const p of outline[0]) shapeBBox({ t: 'line', a: p, b: p, w: 0 }, bbox)

  // ---------- Dicke und Lagenaufbau ----------
  const copperThickness: Record<string, number> = {}, diel: Dielectric[] = [], at0 = lays.map(l => rows.findIndex(r => r.name === l.name))
  lays.forEach((l, i) => { const t = rows[at0[i]]?.t ?? 0; copperThickness[CU[i]] = t > 0.004 && t < 0.5 ? r4(t) : i === 0 || i === lays.length - 1 ? OUTER_CU : INNER_CU })
  // Kern oder Prepreg: was der Materialname sagt, sonst wie üblich gebaut – außen Prepreg, dann im Wechsel; zwei Lagen sind ein Kern
  const kindOf = (i: number, name: string): Dielectric['kind'] => /prepreg|\b(1080|2116|3313|7628)\b/i.test(name) ? 'prepreg' : /\b(core|kern)\b/i.test(name) ? 'core' : lays.length > 2 && i % 2 === 0 ? 'prepreg' : 'core'
  for (let i = 1; i < lays.length; i++) if (at0[i - 1] >= 0 && at0[i] > at0[i - 1] + 1) { const between = rows.slice(at0[i - 1] + 1, at0[i]); diel.push({ kind: kindOf(i - 1, between.map(r => r.mat + ' ' + r.name).join(' ')), h: r4(between.reduce((s, r) => s + r.t, 0)), er: between.find(r => r.er >= 1.5)?.er ?? 4.5 }) }
  const known = diel.length === lays.length - 1 && diel.every(d => d.h > 0.01), sum = diel.reduce((s, d) => s + d.h, 0) + Object.values(copperThickness).reduce((s, t) => s + t, 0), stackup = known ? matchStackup(CU.length, diel) ?? { id: 'pcad', diel } : undefined
  const thickness = known ? [0.4, 0.6, 0.8, 1, 1.2, 1.6, 2, 2.4, 3.2].find(n => Math.abs(n - sum) <= 0.05 * n) ?? Math.round(sum * 1000) / 1000 : 1.6
  if (!known) warnings.push('Die Datei nennt keine Dicke für den Lagenaufbau. BoardLab nimmt 1,6 mm, 35 µm Kupfer und den üblichen Aufbau an.')

  const tie = tieCopper(zones, footprints); if (tie.refs.length) warnings.push(tieNote(tie.refs))
  let out: Board = {
    ...(maskGrow !== undefined ? { maskExpansion: maskGrow } : {}), name, source: 'pcad', thickness, copperLayers: CU, copperThickness, ...(stackup ? { stackup } : {}), outline, bbox, graphics, texts, tracks, vias, zones: tie.zones,
    pours: pours.length ? pours : undefined, pourCutouts: real.length ? real : undefined, footprints: tie.footprints, nets, warnings
  }

  // ---------- Regeln ----------
  const CLEAR = /(pad|line|via)to(pad|line|via)clearance/i, gaps = lays.flatMap(l => [...l.attrs].filter(([k]) => CLEAR.test(k)).map(([, v]) => dim(v))).filter(v => v > 0)
  // Pad zu Pad zählt nur mit, wenn sonst nichts dasteht: Ein kleiner Wert dort ließe auch zu enge Leiterbahnen als in Ordnung gelten
  const main = lays.flatMap(l => [...l.attrs].filter(([k]) => CLEAR.test(k) && !/padtopad/i.test(k)).map(([, v]) => dim(v))).filter(v => v > 0), low = gaps.length ? r4(Math.min(...gaps)) : 0, base = main.length ? r4(Math.min(...main)) : low
  if (base || edgeGap) {
    const rules = fileRules(out, { clearance: base || undefined, edge: edgeGap || undefined, origin: 'aus der P-CAD-Datei' }), classes: NetClass[] = []
    // auch hier: Pad zu Pad allein senkt den Abstand der Leiterbahnen nicht, größer als sonst zählt es auf der sicheren Seite mit
    const own = (a: [string, string][]): Partial<NetClass> => {
      const of = (pads: boolean) => a.filter(([k]) => CLEAR.test(k) && /padtopad/i.test(k) === pads).map(([, v]) => dim(v)).filter(v => v > 0), rest = of(false), c = rest.length ? rest : of(true).filter(v => v > base), w = dim(a.find(([k]) => /^(min)?width$/i.test(k))?.[1]); return { ...(c.length && Math.abs(Math.min(...c) - base) > 1e-4 ? { clearance: r4(Math.min(...c)) } : {}), ...(w > 0 ? { trackWidth: r4(w) } : {}) }
    }
    for (const [n, a] of netAttrs) { const v = own(a); if (Object.keys(v).length) classes.push({ name: n, nets: [n], ...v }) }
    for (const e of [...children(pcb, 'netclass'), ...children(list, 'netclass')]) { const l = children(e, 'netnameref').map(n => String(n[1])).filter(n => netIdx.has(n)); if (l.length) classes.push({ name: String(e[1]), nets: l, ...own(attrs(e)) }) }
    if (classes.length) rules.classes = classes
    out.rules = rules
    const big = Math.max(...gaps, 0); if (big > base + 1e-3) warnings.push(`Die Datei verlangt je Objektart und Lage verschiedene Abstände (${de(low)} bis ${de(big)} mm). BoardLab prüft alle mit ${de(base)} mm.`)
    if (low < base - 1e-3) warnings.push(`Von Pad zu Pad erlaubt die Datei ${de(low)} mm, sonst mindestens ${de(base)} mm. BoardLab prüft auch die Pads mit ${de(base)} mm und kann dort strenger sein als P-CAD.`)
    const pairsOf = [...children(pcb, 'classtoclass'), ...children(list, 'classtoclass')].length; if (pairsOf) warnings.push(`${pairsOf} Regel(n) zwischen zwei Netzklassen sind nicht übernommen.`)
  }

  // ---------- Fehlende Füllungen und Versorgungslagen ----------
  const fresh = fillEmpty(out); out = fresh.board
  if (fresh.filled) warnings.push(`${fresh.filled} Kupferfläche(n) stehen ohne Füllung in der Datei. BoardLab hat sie nach ihren Regeln gefüllt.`)
  if (hasPlanes && !out.outline[0]) warnings.push('Die Versorgungslagen sind nicht gefüllt: Der Platinenumriss ist unbrauchbar.')
  else if (hasPlanes) {
    const gap = r4(len(swell, 'planeswell') || 0.25), all: Pour[] = []
    for (const l of lays) if (l.plane) {
      const layer = cuOf.get(l.no)!, parts = planes.filter(p => p.layer === layer).sort((a, b) => Math.abs(polyArea(a.outline)) - Math.abs(polyArea(b.outline)))
      // Teilflächen füllen zuerst, die kleinste zuoberst; die Fläche der ganzen Lage nimmt den Rest
      parts.forEach((p, i) => all.push({ ...p, clearance: gap, priority: parts.length - i })); if (l.nets.length) all.push({ layer, net: net(l.nets[0]), outline: outline[0], clearance: gap, edgeClearance: edgeGap || 0.25, minWidth: 0.1, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.25, removeIslands: true, priority: 0 })
    }
    if (all.length) { out = fillPlanes(out, all); warnings.push(`${lays.filter(l => l.plane).length} Versorgungslage(n) stehen als Negativ in der Datei. BoardLab hat sie mit ${all.length} Fläche(n) gefüllt. Abstand zu fremden Bohrungen laut Datei ${de(gap)} mm; wo der Fertiger mehr braucht, ist er größer.`) }
  }

  // ---------- Hinweise ----------
  if (noPattern.length) warnings.push(`${noPattern.length} Bauteil(e) haben keine Bauform in der Datei und fehlen mit ihren Pads: ${noPattern.slice(0, 12).join(', ')}${noPattern.length > 12 ? ' …' : ''}.`)
  if (noStyle) warnings.push(`${noStyle} Pad(s) fehlen: Die Datei beschreibt ihre Form nicht.`)
  for (const [n, c] of noVia) warnings.push(`${c} Via(s) der Art „${n}" fehlen: Die Datei nennt weder Bohrung noch Durchmesser.`)
  if (bald) warnings.push(`${bald} Bohrung(en) ohne Kupferring und ohne Netz gelten als Löcher ohne Hülse (NPTH).`)
  if (mixed) warnings.push(`${mixed} Via(s) haben je Lage einen anderen Durchmesser. BoardLab nimmt überall den kleinsten.`)
  if (square) warnings.push(`${square} eckige Via(s) sind rund mit derselben Weite übernommen.`)
  if (hatched) warnings.push(`${hatched} Kupferfläche(n) sind in P-CAD schraffiert. BoardLab zeigt und rechnet sie voll.`)
  if (soft) warnings.push('Einige Pads haben runde Ecken, deren Radius die Datei nicht nennt. BoardLab nimmt ein Viertel der kürzeren Seite an (geschätzt).')
  if (fixed) warnings.push(`${fixed} Leiterbahn(en) sind in P-CAD gegen Verschieben gesperrt. BoardLab sperrt nur Bauteile – sie lassen sich hier bewegen.`)
  for (const [t, n] of lost) warnings.push(`${n} × ${t} nicht übernommen.`)
  if (!complete(src)) warnings.push('In der Datei gehen die Klammern nicht auf. Vermutlich ist sie abgeschnitten – bitte neu speichern oder kopieren und auf Vollständigkeit prüfen.')
  if (!footprints.some(f => f.pads.length) && !tracks.length) warnings.push('Die Platine ist leer: keine Bauteile mit Pads und keine Leiterbahnen gefunden.')
  warnings.push(...besideNote(out, other), ...mainsNote(out))
  return out
}
