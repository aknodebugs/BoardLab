// STEP-Export (ISO 10303-21, AP214) für Fusion 360, SolidWorks, FreeCAD & Co.
// Platine als exakter Volumenkörper (Kontur, Ausschnitte, Bohrungen als echte Zylinder),
// Bauteile als eigene Komponenten: vorhandene STEP-Modelle werden unverändert eingebettet und nur platziert,
// sonst entsteht ein Ersatzkörper (Quader oder Zylinder) mit den Maßen aus der Gehäuseerkennung.
// Koordinaten im STEP: x nach rechts, y nach oben (= −y der Platine), z nach oben; Oberseite der Platine bei z = 0.
import type { Board, Footprint, Vec2 } from '../model'
import { drillAxis, drillOutline, drillPos } from '../geom'
import { segSeg } from '../edit/copper'
import { classify } from '../packages'
import { bodyPrisms } from '../partBody'

/** Starre Platzierung: Spalten von R und Verschiebung t, alles in mm im STEP-System. */
export interface Placement3 { r: [number, number, number, number, number, number, number, number, number]; t: [number, number, number] }
/** Eingebettetes Modell: STEP-Text und Lage im Platinensystem. */
export interface StepInstance {
  ref: string; key: string; name: string; place: Placement3
  /** Index des Bauteils in board.footprints. Ohne ihn entscheidet der Bezeichner und bei mehreren gleichen Bezeichnern die Lage. */
  fp?: number
}
export interface StepExportInput {
  /** STEP-Text je Modellschlüssel (unkomprimiert). */
  models?: Record<string, string>
  instances?: StepInstance[]
  /** Bauteile ohne Modell als Ersatzkörper (Standard: ja). */
  boxes?: boolean
  /** Durchkontaktierungen bohren (Standard: nein – für Gehäusekonstruktion unnötig und viele Flächen). */
  vias?: boolean
}
export interface StepExportResult { text: string; parts: number; embedded: number; boxes: number; holes: number; skipped: string[] }

type Loop = { poly: Vec2[] } | { c: Vec2; r: number }

export const num = (v: number) => { const s = (Math.abs(v) < 1e-12 ? 0 : v).toPrecision(12); const t = s.includes('e') ? s.replace(/0+e/, 'e') : s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '.') : s + '.'; return t.replace('e', 'E') }
export const str = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "''").replace(/[^\x20-\x7e]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ß: 'ss', '°': 'deg', 'Ω': 'Ohm', 'µ': 'u' } as Record<string, string>)[c] ?? '_')}'`

/** Matrix (Spalten von R, Verschiebung) aus Drehungen in Grad: R = Rz·Ry·Rx. */
export function rotZYX(rx: number, ry: number, rz: number): Placement3['r'] {
  const [a, b, c] = [rx, ry, rz].map(d => d * Math.PI / 180), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c)
  // Zeilen: [cc·cb, cc·sb·sa − sc·ca, cc·sb·ca + sc·sa], [sc·cb, sc·sb·sa + cc·ca, sc·sb·ca − cc·sa], [−sb, cb·sa, cb·ca]
  return [cc * cb, sc * cb, -sb, cc * sb * sa - sc * ca, sc * sb * sa + cc * ca, cb * sa, cc * sb * ca + sc * sa, sc * sb * ca - cc * sa, cb * ca]
}
const mulR = (a: Placement3['r'], b: Placement3['r']): Placement3['r'] => {
  const o = new Array(9).fill(0) as Placement3['r']
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) o[col * 3 + row] = a[row] * b[col * 3] + a[3 + row] * b[col * 3 + 1] + a[6 + row] * b[col * 3 + 2]
  return o
}
const apply = (r: Placement3['r'], v: [number, number, number]): [number, number, number] => [r[0] * v[0] + r[3] * v[1] + r[6] * v[2], r[1] * v[0] + r[4] * v[1] + r[7] * v[2], r[2] * v[0] + r[5] * v[1] + r[8] * v[2]]
/** a ∘ b */
export const compose = (a: Placement3, b: Placement3): Placement3 => { const t = apply(a.r, b.t); return { r: mulR(a.r, b.r), t: [t[0] + a.t[0], t[1] + a.t[1], t[2] + a.t[2]] } }
export const IDENT: Placement3 = { r: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] }

/**
 * Lage eines platzierten Modells wie in der 3D-Ansicht: Modell um rx/ry/rz drehen, auf der Unterseite um 180° um die
 * x-Achse wenden, dann um rot (Platinendrehung); at in Platinenkoordinaten (y nach unten), dz = Abstand von der Oberfläche.
 * So rechnen KiCad (dort 180° um y und um z, das ist dasselbe) und Altium (Drehung des Körpers in der Platinenebene).
 * norm: Vorbehandlung des Modells (z. B. EasyEDA: drehen und auf die Grundflächenmitte schieben).
 */
export function modelPlacement(pl: { at: Vec2; rot: number; rx: number; ry: number; rz: number; dz: number; side: 'top' | 'bottom' }, thickness: number, norm?: Placement3): Placement3 {
  const inner: Placement3 = { r: rotZYX(pl.rx, pl.ry, pl.rz), t: [0, 0, 0] }
  let holder: Placement3 = { r: rotZYX(0, 0, pl.rot), t: [pl.at.x, -pl.at.y, pl.dz] }
  if (pl.side === 'bottom') holder = { r: mulR(rotZYX(0, 0, pl.rot), rotZYX(180, 0, 0)), t: [pl.at.x, -pl.at.y, -thickness - pl.dz] }
  return compose(compose(holder, inner), norm ?? IDENT)
}

export class Writer {
  lines: string[] = []
  n = 0
  add(e: string) { this.n++; this.lines.push(`#${this.n}=${e};`); return '#' + this.n }
  pt(x: number, y: number, z: number) { return this.add(`CARTESIAN_POINT('',(${num(x)},${num(y)},${num(z)}))`) }
  dir(x: number, y: number, z: number) { const l = Math.hypot(x, y, z) || 1; return this.add(`DIRECTION('',(${num(x / l)},${num(y / l)},${num(z / l)}))`) }
  axis(o: [number, number, number], z: [number, number, number] = [0, 0, 1], x: [number, number, number] = [1, 0, 0]) { return this.add(`AXIS2_PLACEMENT_3D('',${this.pt(...o)},${this.dir(...z)},${this.dir(...x)})`) }
}

const area = (p: Vec2[]) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q.x * r.y - r.x * q.y } return a / 2 }
/** Punkte bereinigen: doppelte und fast gleiche Nachbarn entfernen, Schlusspunkt nicht doppelt. */
function cleanPoly(p: Vec2[]): Vec2[] {
  const o: Vec2[] = []
  for (const q of p) if (!o.length || Math.hypot(q.x - o[o.length - 1].x, q.y - o[o.length - 1].y) > 1e-4) o.push(q)
  while (o.length > 2 && Math.hypot(o[0].x - o[o.length - 1].x, o[0].y - o[o.length - 1].y) <= 1e-4) o.pop()
  // kollineare Zwischenpunkte entfernen
  for (let i = 0; o.length > 3 && i < o.length;) {
    const a = o[(i + o.length - 1) % o.length], b = o[i], c = o[(i + 1) % o.length]
    if (Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < 1e-9) o.splice(i, 1); else i++
  }
  return o
}

/**
 * Prismatischer Volumenkörper zwischen z0 und z1 mit einer äußeren Kontur und Löchern.
 * Polygone im STEP-System (y nach oben). Liefert den MANIFOLD_SOLID_BREP.
 */
function prism(w: Writer, name: string, outer: Loop, holes: Loop[], z0: number, z1: number): string {
  const faces: string[] = []
  const topBounds: string[] = [], botBounds: string[] = []
  const loopEdges = (lp: Loop, isHole: boolean) => {
    if ('poly' in lp) {
      let p = lp.poly
      // Außenkontur gegen den Uhrzeigersinn, Löcher im Uhrzeigersinn (von +z gesehen)
      if ((area(p) > 0) === isHole) p = [...p].reverse()
      const n = p.length
      const T = p.map(q => w.add(`VERTEX_POINT('',${w.pt(q.x, q.y, z1)})`)), B = p.map(q => w.add(`VERTEX_POINT('',${w.pt(q.x, q.y, z0)})`))
      const line = (a: [number, number, number], b: [number, number, number]) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, l = Math.hypot(...d); return w.add(`LINE('',${w.pt(...a)},${w.add(`VECTOR('',${w.dir(d[0], d[1], d[2])},${num(l)})`)})`) }
      const Et: string[] = [], Eb: string[] = [], Ev: string[] = []
      for (let i = 0; i < n; i++) {
        const a = p[i], b = p[(i + 1) % n]
        Et.push(w.add(`EDGE_CURVE('',${T[i]},${T[(i + 1) % n]},${line([a.x, a.y, z1], [b.x, b.y, z1])},.T.)`))
        Eb.push(w.add(`EDGE_CURVE('',${B[i]},${B[(i + 1) % n]},${line([a.x, a.y, z0], [b.x, b.y, z0])},.T.)`))
        Ev.push(w.add(`EDGE_CURVE('',${B[i]},${T[i]},${line([a.x, a.y, z0], [a.x, a.y, z1])},.T.)`))
      }
      const oe = (e: string, s: boolean) => w.add(`ORIENTED_EDGE('',*,*,${e},${s ? '.T.' : '.F.'})`)
      const tl = w.add(`EDGE_LOOP('',(${Et.map(e => oe(e, true)).join(',')}))`)
      const bl = w.add(`EDGE_LOOP('',(${[...Eb].reverse().map(e => oe(e, false)).join(',')}))`)
      topBounds.push(w.add(`${isHole ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${tl},.T.)`))
      botBounds.push(w.add(`${isHole ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${bl},.T.)`))
      for (let i = 0; i < n; i++) {
        const a = p[i], b = p[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y
        const lp4 = w.add(`EDGE_LOOP('',(${oe(Eb[i], true)},${oe(Ev[(i + 1) % n], true)},${oe(Et[i], false)},${oe(Ev[i], false)}))`)
        const pl = w.add(`PLANE('',${w.axis([a.x, a.y, z0], [dy, -dx, 0], [dx, dy, 0])})`)
        faces.push(w.add(`ADVANCED_FACE('',(${w.add(`FACE_OUTER_BOUND('',${lp4},.T.)`)}),${pl},.T.)`))
      }
    } else {
      const { c, r } = lp
      const vt = w.add(`VERTEX_POINT('',${w.pt(c.x + r, c.y, z1)})`), vb = w.add(`VERTEX_POINT('',${w.pt(c.x + r, c.y, z0)})`)
      const ct = w.add(`EDGE_CURVE('',${vt},${vt},${w.add(`CIRCLE('',${w.axis([c.x, c.y, z1])},${num(r)})`)},.T.)`)
      const cb = w.add(`EDGE_CURVE('',${vb},${vb},${w.add(`CIRCLE('',${w.axis([c.x, c.y, z0])},${num(r)})`)},.T.)`)
      const seam = w.add(`EDGE_CURVE('',${vb},${vt},${w.add(`LINE('',${w.pt(c.x + r, c.y, z0)},${w.add(`VECTOR('',${w.dir(0, 0, 1)},${num(z1 - z0)})`)})`)},.T.)`)
      const oe = (e: string, s: boolean) => w.add(`ORIENTED_EDGE('',*,*,${e},${s ? '.T.' : '.F.'})`)
      topBounds.push(w.add(`${isHole ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${w.add(`EDGE_LOOP('',(${oe(ct, !isHole)}))`)},.T.)`))
      botBounds.push(w.add(`${isHole ? 'FACE_BOUND' : 'FACE_OUTER_BOUND'}('',${w.add(`EDGE_LOOP('',(${oe(cb, isHole)}))`)},.T.)`))
      // Mantel: Außenkontur zeigt nach außen (gleichsinnig zur Zylinderfläche), Loch nach innen
      const lpC = isHole
        ? w.add(`EDGE_LOOP('',(${oe(cb, false)},${oe(seam, true)},${oe(ct, true)},${oe(seam, false)}))`)
        : w.add(`EDGE_LOOP('',(${oe(cb, true)},${oe(seam, true)},${oe(ct, false)},${oe(seam, false)}))`)
      const cyl = w.add(`CYLINDRICAL_SURFACE('',${w.axis([c.x, c.y, z0])},${num(r)})`)
      faces.push(w.add(`ADVANCED_FACE('',(${w.add(`FACE_OUTER_BOUND('',${lpC},.T.)`)}),${cyl},${isHole ? '.F.' : '.T.'})`))
    }
  }
  loopEdges(outer, false)
  for (const h of holes) loopEdges(h, true)
  faces.unshift(w.add(`ADVANCED_FACE('',(${topBounds.join(',')}),${w.add(`PLANE('',${w.axis([0, 0, z1])})`)},.T.)`))
  faces.unshift(w.add(`ADVANCED_FACE('',(${botBounds.join(',')}),${w.add(`PLANE('',${w.axis([0, 0, z0])})`)},.F.)`))
  return w.add(`MANIFOLD_SOLID_BREP(${str(name)},${w.add(`CLOSED_SHELL('',(${faces.join(',')}))`)})`)
}

const inPoly = (x: number, y: number, p: Vec2[]) => { let c = false; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i].y > y) !== (p[j].y > y) && x < (p[j].x - p[i].x) * (y - p[i].y) / (p[j].y - p[i].y) + p[i].x) c = !c; return c }

/** Konturen und Bohrungen der Platine im STEP-System; ungültige (sich überschneidende) Löcher werden ausgelassen. */
export function boardLoops(board: Board, vias = false): { outer: Vec2[]; holes: Loop[]; skipped: number } {
  const flip = (p: Vec2[]) => cleanPoly(p.map(q => ({ x: q.x, y: -q.y })))
  const outer = flip(board.outline[0] ?? [])
  const cut = board.outline.slice(1).map(flip).filter(p => p.length >= 3)
  const holes: Loop[] = cut.map(poly => ({ poly }))
  // a–b: Mittellinie des Fräswegs (beim Rundloch derselbe Punkt), r: halbe schmale Seite. Mit dem halben Längsmaß als Umkreis
  // fielen Langlöcher weg, neben denen noch reichlich Material steht.
  type H = { a: Vec2; b: Vec2; r: number; loop: Loop }
  const want: H[] = []
  for (const f of board.footprints) for (const p of f.pads) {
    if (!p.drill || p.drill.d <= 0) continue
    const q = drillPos(p), c = { x: q.x, y: -q.y }, w = p.drill.w ?? p.drill.d
    if (Math.abs(w - p.drill.d) < 1e-3) { want.push({ a: c, b: c, r: p.drill.d / 2, loop: { c, r: p.drill.d / 2 } }); continue }
    // Langloch als Polygon (Stadion), Lage folgt der Pad-Drehung
    const x = drillAxis(p)
    want.push({ a: { x: x.a.x, y: -x.a.y }, b: { x: x.b.x, y: -x.b.y }, r: x.r, loop: { poly: drillOutline(p, 0, 24).map(v => ({ x: v.x, y: -v.y })).reverse() } })
  }
  if (vias) for (const v of board.vias) if (!v.span) { const c = { x: v.at.x, y: -v.at.y }; want.push({ a: c, b: c, r: v.drill / 2, loop: { c, r: v.drill / 2 } }) }
  const taken: H[] = []
  let skipped = 0
  const half = (h: H) => h.r + Math.hypot(h.a.x - h.b.x, h.a.y - h.b.y) / 2, free = (h: H, p: Vec2[]) => p.every((q, i) => segSeg(h.a, h.b, q, p[(i + 1) % p.length]).d > h.r + 0.01)
  for (const h of want.sort((a, b) => half(b) - half(a))) {
    const ok = outer.length >= 3 && inPoly(h.a.x, h.a.y, outer) && free(h, outer)
      && cut.every(p => !inPoly(h.a.x, h.a.y, p) && free(h, p))
      && taken.every(t => segSeg(t.a, t.b, h.a, h.b).d > t.r + h.r + 0.01)
    if (ok) { taken.push(h); holes.push(h.loop) } else skipped++
  }
  return { outer, holes, skipped }
}

/** Ersatzkörper eines Bauteils (Prismen und Zylinder) gleich an seinem Platz im STEP-System, je mit z-Bereich [z0, z1]. */
export function partBodies(f: Footprint, thickness: number): { loop: Loop; z0: number; z1: number; rgb: [number, number, number] }[] {
  const pk = classify(f)
  // Footprint-lokal (unrotiert, y nach unten) → Platine wie in der 3D-Ansicht (auch auf der Unterseite) → STEP (y nach oben)
  const a = f.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a)
  const place = (x: number, y: number): Vec2 => ({ x: f.at.x + x * c + y * s, y: -(f.at.y - x * s + y * c) })
  const top = f.side !== 'bottom'
  return bodyPrisms(f, pk).map(p => ({
    loop: p.c ? { c: place(p.c.x, p.c.y), r: p.r! } : { poly: p.poly!.map(q => place(q.x, q.y)) },
    z0: top ? p.z0 : -thickness - p.z1, z1: top ? p.z1 : -thickness - p.z0, rgb: p.rgb
  }))
}

// ---------- Einbetten fremder STEP-Dateien ----------

interface Parsed { ents: { id: number; body: string }[]; roots: { pd: number; rep: number }[] }
/** DATA-Abschnitt in Entitäten zerlegen (Zeichenketten beachten) und Wurzel-Produkte mit ihrer Form finden. */
export function parseStepData(text: string): Parsed {
  const start = text.search(/\bDATA\s*;/i), end = text.search(/\bENDSEC\s*;\s*END-ISO-10303-21/i)
  const data = start < 0 ? '' : text.slice(text.indexOf(';', start) + 1, end < 0 ? undefined : end)
  const ents: Parsed['ents'] = []
  let cur = '', inStr = false, inCom = false
  for (let i = 0; i < data.length; i++) {
    const ch = data[i]
    if (inCom) { if (ch === '*' && data[i + 1] === '/') { inCom = false; i++ } continue }
    if (inStr) { cur += ch; if (ch === "'") { if (data[i + 1] === "'") { cur += "'"; i++ } else inStr = false } continue }
    if (ch === '/' && data[i + 1] === '*') { inCom = true; i++; continue }
    if (ch === "'") { inStr = true; cur += ch; continue }
    if (ch === ';') { const m = /^\s*#(\d+)\s*=\s*([\s\S]*)$/.exec(cur); if (m) ents.push({ id: +m[1], body: m[2].replace(/\s*\r?\n\s*/g, ' ').trim() }); cur = ''; continue }
    cur += ch
  }
  const byId = new Map(ents.map(e => [e.id, e.body]))
  const refs = (b: string) => [...stripStrings(b).matchAll(/#(\d+)/g)].map(m => +m[1])
  const kind = (b: string) => /^\s*([A-Z0-9_]+)/i.exec(b)?.[1].toUpperCase() ?? ''
  const children = new Set<number>()
  for (const e of ents) if (kind(e.body) === 'NEXT_ASSEMBLY_USAGE_OCCURRENCE') { const r = refs(e.body); if (r[1]) children.add(r[1]) }
  const pds = ents.filter(e => kind(e.body) === 'PRODUCT_DEFINITION' && !children.has(e.id)).map(e => e.id)
  const roots: Parsed['roots'] = []
  for (const e of ents) if (kind(e.body) === 'SHAPE_DEFINITION_REPRESENTATION') {
    const [pds1, rep] = refs(e.body)
    const shape = byId.get(pds1)
    if (!shape || kind(shape) !== 'PRODUCT_DEFINITION_SHAPE') continue
    const def = refs(shape)[0]
    if (pds.includes(def)) roots.push({ pd: def, rep })
  }
  return { ents, roots }
}
const stripStrings = (b: string) => b.replace(/'(?:[^']|'')*'/g, "''")
/** Verweise #n um off verschieben, Zeichenketten bleiben unberührt. */
function shiftRefs(b: string, off: number): string {
  let out = '', i = 0
  while (i < b.length) {
    const ch = b[i]
    if (ch === "'") { let j = i + 1; while (j < b.length) { if (b[j] === "'") { if (b[j + 1] === "'") { j += 2; continue } break } j++ } out += b.slice(i, j + 1); i = j + 1; continue }
    if (ch === '#') { let j = i + 1; while (j < b.length && b[j] >= '0' && b[j] <= '9') j++; out += '#' + (+b.slice(i + 1, j) + off); i = j; continue }
    out += ch; i++
  }
  return out
}

// ---------- Gesamtdatei ----------

export function boardStep(board: Board, input: StepExportInput = {}): StepExportResult {
  const w = new Writer()
  const T = board.thickness || 1.6
  const name = board.name || 'Platine'
  const app = w.add(`APPLICATION_CONTEXT('core data for automotive mechanical design processes')`)
  w.add(`APPLICATION_PROTOCOL_DEFINITION('international standard','automotive_design',2000,${app})`)
  const pc = w.add(`PRODUCT_CONTEXT('',${app},'mechanical')`), pdc = w.add(`PRODUCT_DEFINITION_CONTEXT('part definition',${app},'design')`)
  const len = w.add(`(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.))`)
  const ang = w.add(`(NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.))`)
  const sol = w.add(`(NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT())`)
  const unc = w.add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-06),${len},'distance_accuracy_value','confusion accuracy')`)
  const ctx = w.add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((${unc})) GLOBAL_UNIT_ASSIGNED_CONTEXT((${len},${ang},${sol})) REPRESENTATION_CONTEXT('Context #1','3D Context with UNIT and UNCERTAINTY'))`)
  const styles: string[] = []
  const colour = (rgb: [number, number, number], item: string) => {
    const c = w.add(`COLOUR_RGB('',${rgb.map(num).join(',')})`)
    const sus = w.add(`SURFACE_STYLE_USAGE(.BOTH.,${w.add(`SURFACE_SIDE_STYLE('',(${w.add(`SURFACE_STYLE_FILL_AREA(${w.add(`FILL_AREA_STYLE('',(${w.add(`FILL_AREA_STYLE_COLOUR('',${c})`)}))`)})`)}))`)})`)
    styles.push(w.add(`STYLED_ITEM('color',(${w.add(`PRESENTATION_STYLE_ASSIGNMENT((${sus}))`)}),${item})`))
  }
  const product = (id: string, rep: string) => {
    const p = w.add(`PRODUCT(${str(id)},${str(id)},'',(${pc}))`)
    w.add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(${p}))`)
    const pd = w.add(`PRODUCT_DEFINITION('design','',${w.add(`PRODUCT_DEFINITION_FORMATION('','',${p})`)},${pdc})`)
    w.add(`SHAPE_DEFINITION_REPRESENTATION(${w.add(`PRODUCT_DEFINITION_SHAPE('','',${pd})`)},${rep})`)
    return pd
  }

  // Baugruppe
  const asmOrigin = w.axis([0, 0, 0])
  const asmItems: string[] = [asmOrigin]
  const asmRepIdx = w.lines.length
  const asmRep = w.add('__ASM__')
  const asmPd = product(name, asmRep)
  let occ = 0
  const attach = (childPd: string, childRep: string, pl: Placement3, label: string) => {
    occ++
    const loc = w.axis(pl.t, apply(pl.r, [0, 0, 1]), apply(pl.r, [1, 0, 0]))
    asmItems.push(loc)
    const nauo = w.add(`NEXT_ASSEMBLY_USAGE_OCCURRENCE(${str('NAUO' + occ)},${str(label)},'',${asmPd},${childPd},$)`)
    const pds = w.add(`PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',${nauo})`)
    const idt = w.add(`ITEM_DEFINED_TRANSFORMATION('','',${w.axis([0, 0, 0])},${loc})`)
    const rel = w.add(`(REPRESENTATION_RELATIONSHIP('','',${childRep},${asmRep}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(${idt}) SHAPE_REPRESENTATION_RELATIONSHIP())`)
    w.add(`CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(${rel},${pds})`)
  }

  // Platine
  const { outer, holes, skipped } = boardLoops(board, !!input.vias)
  const skippedNotes: string[] = []
  if (skipped) skippedNotes.push(`${skipped === 1 ? '1 Bohrung überschneidet eine andere oder liegt' : `${skipped} Bohrungen überschneiden sich oder liegen`} am Rand – im STEP weggelassen`)
  const blind = input.vias ? board.vias.filter(v => v.span).length : 0
  if (blind) skippedNotes.push(`${blind === 1 ? '1 Sackloch-Via geht' : `${blind} Sackloch-Vias gehen`} nicht durch die Platine – im STEP nicht gebohrt`)
  if (outer.length >= 3) {
    const brep = prism(w, 'Leiterplatte', { poly: outer }, holes, -T, 0)
    colour([0.08, 0.35, 0.16], brep)
    const rep = w.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${brep},${w.axis([0, 0, 0])}),${ctx})`)
    attach(product(name + '_PCB', rep), rep, IDENT, 'PCB')
  } else skippedNotes.push('keine geschlossene Platinenkontur – Platine fehlt im STEP')

  // eingebettete Modelle
  const modelPd = new Map<string, { pd: string; rep: string }[]>()
  let embedded = 0
  // Auf einem Nutzen kommt ein Bezeichner mehrmals vor: Gemerkt wird das Bauteil, nicht sein Name
  const withModel = new Set<Footprint>(), named = new Map<string, Footprint[]>()
  for (const f of board.footprints) { const l = named.get(f.ref); if (l) l.push(f); else named.set(f.ref, [f]) }
  const partOf = (i: StepInstance): Footprint | undefined => {
    if (i.fp !== undefined) return board.footprints[i.fp]
    const d = (f: Footprint) => Math.hypot(f.at.x - i.place.t[0], f.at.y + i.place.t[1]), l = named.get(i.ref)
    return l?.reduce((a, b) => d(b) < d(a) ? b : a)
  }
  for (const inst of input.instances ?? []) {
    const text = input.models?.[inst.key]
    if (!text) continue
    let roots = modelPd.get(inst.key)
    if (!roots) {
      const parsed = parseStepData(text)
      if (!parsed.ents.length || !parsed.roots.length) { skippedNotes.push(`${inst.name}: STEP-Modell nicht lesbar`); modelPd.set(inst.key, []); continue }
      const off = w.n
      let max = 0
      for (const e of parsed.ents) { w.lines.push(`#${e.id + off}=${shiftRefs(e.body, off)};`); max = Math.max(max, e.id) }
      w.n = off + max
      roots = parsed.roots.map(r => ({ pd: '#' + (r.pd + off), rep: '#' + (r.rep + off) }))
      modelPd.set(inst.key, roots)
    }
    if (!roots.length) continue
    for (const r of roots) attach(r.pd, r.rep, inst.place, inst.ref)
    embedded++; const of = partOf(inst); if (of) withModel.add(of)
  }

  // Ersatzkörper
  let boxes = 0
  if (input.boxes !== false) for (const f of board.footprints) {
    if (!f.ref || withModel.has(f)) continue
    const bodies = partBodies(f, T)
    if (!bodies.length) continue
    const breps = bodies.map(b => { const id = prism(w, f.ref, b.loop, [], b.z0, b.z1); colour(b.rgb, id); return id })
    const rep = w.add(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(${breps.join(',')},${w.axis([0, 0, 0])}),${ctx})`)
    attach(product(`${f.ref} ${f.value}`.trim(), rep), rep, IDENT, f.ref)
    boxes++
  }

  const left = board.footprints.filter(f => f.dnp && f.ref && (withModel.has(f) || input.boxes !== false)).length
  if (left) skippedNotes.push(`${left} ${left === 1 ? 'Bauteil ist' : 'Bauteile sind'} als „nicht bestücken" markiert, ${left === 1 ? 'steht' : 'stehen'} aber mit im STEP`)

  w.lines[asmRepIdx] = `${asmRep}=SHAPE_REPRESENTATION('',(${asmItems.join(',')}),${ctx});`
  if (styles.length) w.add(`MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.join(',')}),${ctx})`)

  const stamp = new Date().toISOString().slice(0, 19)
  const text = ['ISO-10303-21;', 'HEADER;', `FILE_DESCRIPTION(('BoardLab Leiterplatte'),'2;1');`,
    `FILE_NAME(${str(name + '.step')},'${stamp}',(''),(''),'BoardLab','BoardLab','');`,
    `FILE_SCHEMA(('AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }'));`, 'ENDSEC;', 'DATA;', ...w.lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n')
  return { text, parts: embedded + boxes, embedded, boxes, holes: holes.length, skipped: skippedNotes }
}
