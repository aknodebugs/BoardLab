// Skizzieren wie in Inventor/Fusion im Layout: Linien, Rechtecke, Kreise, Bögen, Abrunden, Abhängigkeiten und
// Bemaßungen (R/Ø umschaltbar), Projizieren von Umriss und Bohrungen, Fertigstellen als Umriss oder Druck.
import { useMemo, useRef, useState, type MutableRefObject } from 'react'
import { P } from './palette'
import { toScreen as vToScreen, viewLinear, type View } from './viewXform'
import type { Board, Vec2 } from '@core/model'
import { addConstraint, addEntity, addPoint, arcAngles, drag, emptySketch, ent, entPoints, isDim, measure, mergePoints, parseValue, pt, radiusOf, remove, setDimension, status, type NewConstraint, type SkConstraint, type SkEntity, type Sketch } from '@core/sketch/sketch'
import { addRect, filletPoint, inferConstraints, outlineToSketch, plainSketch, profiles, projectBoard, sketchToGraphics, sketchToOutline } from '@core/sketch/build'
import { addFeature, featEnts, featTag, removeFeature, syncFeatures, type SkFeature } from '@core/sketch/features'
import { chainOf, circPattern, extend, mirror, offset, rectPattern, trim, trimPiece } from '@core/sketch/modify'
import { deleteParam, dimName, lookupFor, paramValues, setDimInput, setParam, toggleShowExpr, type ParamResult } from '@core/sketch/params'

export type SkTool = 'select' | 'line' | 'rect' | 'rectC' | 'circle' | 'arc' | 'point' | 'fillet' | 'dim'
  | 'trim' | 'extend' | 'offset' | 'mirror' | 'rpattern' | 'cpattern'
  | 'horizontal' | 'vertical' | 'parallel' | 'perpendicular' | 'tangent' | 'equal' | 'concentric' | 'coincident' | 'midpoint' | 'collinear' | 'symmetric' | 'fix'
type ConsTool = Exclude<SkTool, 'select' | 'line' | 'rect' | 'rectC' | 'circle' | 'arc' | 'point' | 'fillet' | 'dim' | ModTool>
type ModTool = 'trim' | 'extend' | 'offset' | 'mirror' | 'rpattern' | 'cpattern'
const GROUP_TOOLS: SkTool[] = ['mirror', 'rpattern', 'cpattern']
type Hit = { k: 'pt' | 'ent' | 'cons'; id: number }
interface Sel { pts: number[]; ents: number[]; cons: number[] }
const noSel: Sel = { pts: [], ents: [], cons: [] }

/** Eingabefeld zuverlässig fokussieren: ein Klick auf die Zeichenfläche nimmt den Fokus sonst gleich wieder weg */
export function grabFocus(el: HTMLInputElement, select = true) {
  el.focus(); if (select) el.select()
  let n = 0
  const t = setInterval(() => { if (!el.isConnected || ++n > 12) { clearInterval(t); return } if (document.activeElement !== el) { el.focus(); if (select) el.select() } else if (n > 3) clearInterval(t) }, 40)
}

export const SKETCH_LAYERS: Record<string, string> = { 'Edge.Cuts': 'Umriss', 'F.SilkS': 'Druck oben', 'B.SilkS': 'Druck unten' }

const CONS_TOOLS: { t: ConsTool; label: string; sym: string; title: string }[] = [
  { t: 'horizontal', label: 'Waagerecht', sym: 'H', title: 'Linie waagerecht oder zwei Punkte auf gleicher Höhe (H)' },
  { t: 'vertical', label: 'Senkrecht', sym: 'V', title: 'Linie senkrecht oder zwei Punkte übereinander (V)' },
  { t: 'coincident', label: 'Koinzident', sym: '●', title: 'Zwei Punkte zusammenlegen oder Punkt auf Linie/Kreis' },
  { t: 'parallel', label: 'Parallel', sym: '∥', title: 'Zwei Linien parallel' },
  { t: 'perpendicular', label: 'Rechtwinklig', sym: '⊥', title: 'Zwei Linien rechtwinklig zueinander' },
  { t: 'tangent', label: 'Tangential', sym: 'T', title: 'Linie und Bogen/Kreis oder zwei Bögen berühren sich tangential (T)' },
  { t: 'equal', label: 'Gleich', sym: '=', title: 'Zwei Linien gleich lang oder zwei Kreise/Bögen gleicher Radius (=)' },
  { t: 'concentric', label: 'Konzentrisch', sym: '◎', title: 'Kreise/Bögen mit gemeinsamem Mittelpunkt' },
  { t: 'midpoint', label: 'Mittelpunkt', sym: 'M', title: 'Punkt auf die Mitte einer Linie' },
  { t: 'collinear', label: 'Kollinear', sym: '≡', title: 'Zwei Linien auf einer Geraden' },
  { t: 'symmetric', label: 'Symmetrie', sym: 'S', title: 'Zwei Punkte symmetrisch zu einer Linie' },
  { t: 'fix', label: 'Fixieren', sym: '⚓', title: 'Punkt oder Element an seiner Stelle festhalten' }
]
const SYM: Record<string, string> = { horizontal: 'H', vertical: 'V', parallel: '∥', perpendicular: '⊥', tangent: 'T', equal: '=', concentric: '◎', onCurve: '●', midpoint: 'M', collinear: '≡', symmetric: 'S', fix: '⚓', equalOffset: '≐' }

const nf = (v: number) => String(Math.round(v * 100) / 100).replace('.', ',')
export function dimText(s: Sketch, c: Extract<SkConstraint, { v: number }>): string {
  const v = c.driven ? measure(s, c) : c.v
  const t = c.t === 'radius' ? (c.show === 'd' ? 'Ø' + nf(2 * v) : 'R' + nf(v)) : c.t === 'angle' ? nf(v) + '°' : nf(v)
  return c.driven ? `(${t})` : c.expr ? 'fx: ' + t : t
}
/** Text im Eingabefeld eines Maßes: Formel, sonst Zahl (Ø-Maße als Durchmesser) */
export function editText(s: Sketch, c: Extract<SkConstraint, { v: number }>): string {
  if (c.expr && !c.driven) return c.expr
  const v = c.driven ? measure(s, c) : c.v
  return c.t === 'radius' ? nf(c.show === 'd' ? 2 * v : v) : nf(v)
}

interface Opts {
  board: Board; layer: string
  onChange(b: Board): void; commit(b: Board): void; setMsg(m: string): void
  view: MutableRefObject<View>
  canvas: MutableRefObject<HTMLCanvasElement | null>
  requestDraw(): void; snapG(p: Vec2): Vec2
}

/** Anzeigemaß ↔ festlegendes Maß: Wird es festlegend, gilt das Maß, das gerade zu sehen ist – sonst spränge die Skizze auf einen alten Wert */
export function switchDriven(s: Sketch, c: SkConstraint): SkConstraint {
  if (!isDim(c)) return c
  if (!c.driven) return { ...c, driven: true }
  const { expr: _, ...rest } = c
  return { ...rest, driven: false, v: measure(s, c) } as SkConstraint
}

export function useSketch(o: Opts) {
  const { board, layer } = o
  const saved = board.sketches?.[layer] ?? emptySketch()
  // auch als Ref: Beim schnellen Loslassen ist die letzte Bewegung noch nicht gezeichnet, gespeichert werden muss sie trotzdem
  const [live, setLiveS] = useState<Sketch | null>(null), liveNow = useRef<Sketch | null>(null)
  const setLive = (s: Sketch | null) => { liveNow.current = s; setLiveS(s) }
  const sk = live ?? saved
  const [tool, setToolS] = useState<SkTool>('line')
  const [sel, setSel] = useState<Sel>(noSel)
  const [picks, setPicks] = useState<Hit[]>([])
  const [pend, setPend] = useState<Vec2[]>([])          // Klickpunkte des laufenden Werkzeugs (Rechteck, Kreis, Bogen)
  const chain = useRef<{ first: number; last: number } | null>(null)
  const [edit, setEdit] = useState<{ id: number; text: string } | null>(null)
  const [filletR, setFilletR] = useState(2)
  const focused = useRef(-1)
  if (!edit && focused.current !== -1) focused.current = -1
  const [showCons, setShowCons] = useState(true)
  // Ändern-Werkzeuge: gewählte Elemente (Spiegeln, Muster) und nächster Schritt
  const [objs, setObjs] = useState<number[]>([])
  const [phase, setPhase] = useState<'objs' | 'axis' | 'center'>('objs')
  const [offD, setOffD] = useState(1)
  const [pat, setPat] = useState({ nx: 2, ny: 2, dx: 10, dy: 10, n: 6, ang: 360 })
  const [silkW, setSilkW] = useState(0.15)
  const hoverHit = useRef<Hit | null>(null)
  const boxes = useRef<{ dims: { id: number; x0: number; y0: number; x1: number; y1: number }[]; glyphs: { id: number; x: number; y: number }[] }>({ dims: [], glyphs: [] })
  const dragS = useRef<{ kind: 'pts' | 'dim'; ids: number[]; from: Vec2; base: Sketch; starts: Vec2[]; moved: boolean } | null>(null)
  const st = useMemo(() => status(sk), [sk])
  // Kennungen zählen je Lage ab 1: Nach einem Lagenwechsel träfe eine alte Auswahl fremde Elemente
  const lastLayer = useRef(layer)
  if (lastLayer.current !== layer) {
    lastLayer.current = layer; dragS.current = null; chain.current = null; hoverHit.current = null
    setLive(null); setSel(noSel); setPicks([]); setPend([]); setObjs([]); setPhase('objs'); setEdit(null)
  }

  /** Platine übernehmen; hängen Bohrungen/Flächen an der Skizze, werden sie nachgeführt (und Flächen neu gefüllt) */
  const pushBoard = (b: Board) => { const r = syncFeatures(b); if (r.board !== b) o.commit(r.board); else o.onChange(b) }
  const save = (next: Sketch) => { setLive(null); pushBoard({ ...board, sketches: { ...(board.sketches ?? {}), [layer]: next } }) }
  const setTool = (t: SkTool) => {
    setToolS(t); setPicks([]); setPend([]); chain.current = null; o.setMsg(''); o.requestDraw()
    // vorher gewählte Elemente gelten als Auswahl für Spiegeln/Muster
    const pre = sel.ents
    setObjs(GROUP_TOOLS.includes(t) ? pre : []); setPhase(pre.length && t === 'mirror' ? 'axis' : pre.length && t === 'cpattern' ? 'center' : 'objs')
  }
  const tolW = (px: number) => px / o.view.current.s

  // ---------------------------------------------------------------- Treffer
  const distSeg = (p: Vec2, a: Vec2, b: Vec2) => { const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy; const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0; return Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) }
  function entDist(s: Sketch, e: SkEntity, p: Vec2): number {
    if (e.t === 'line') return distSeg(p, pt(s, e.a), pt(s, e.b))
    const c = pt(s, e.c), r = radiusOf(s, e), d = Math.abs(Math.hypot(p.x - c.x, p.y - c.y) - r)
    if (e.t === 'circle') return d
    const { a0, sw } = arcAngles(s, e)
    let a = Math.atan2(p.y - c.y, p.x - c.x) - a0; while (a < 0) a += 2 * Math.PI
    return a <= sw ? d : Math.min(Math.hypot(p.x - pt(s, e.a).x, p.y - pt(s, e.a).y), Math.hypot(p.x - pt(s, e.b).x, p.y - pt(s, e.b).y))
  }
  const toScreen = (p: Vec2) => { const c = o.canvas.current!; return vToScreen(o.view.current, p, c.clientWidth, c.clientHeight) }
  function hitAt(p: Vec2, s = sk): Hit | null {
    const sp = toScreen(p)
    for (const b of boxes.current.dims) if (sp.x >= b.x0 - 3 && sp.x <= b.x1 + 3 && sp.y >= b.y0 - 3 && sp.y <= b.y1 + 3) return { k: 'cons', id: b.id }
    if (showCons) for (const g of boxes.current.glyphs) if (Math.abs(sp.x - g.x) <= 8 && Math.abs(sp.y - g.y) <= 8) return { k: 'cons', id: g.id }
    const tol = tolW(8)
    let best: Hit | null = null, bd = tol
    for (const q of s.points) { const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = { k: 'pt', id: q.id } } }
    if (best) return best
    bd = tolW(6)
    for (const e of s.entities) { const d = entDist(s, e, p); if (d <= bd) { bd = d; best = { k: 'ent', id: e.id } } }
    return best
  }

  /** nächstes Element unter der Maus (Punkte werden übergangen – fürs Stutzen nahe einem Ende) */
  function entAt(p: Vec2, s = sk): number | null {
    let bd = tolW(7), best: number | null = null
    for (const e of s.entities) { const d = entDist(s, e, p); if (d <= bd) { bd = d; best = e.id } }
    return best
  }

  // ---------------------------------------------------------------- Ändern: Stutzen, Dehnen, Versatz, Spiegeln, Muster
  const applyMod = (r: { ok: boolean; sketch: Sketch; why?: string; text?: string }) => { if (r.ok) { save(r.sketch); o.setMsg(r.text ?? '') } else o.setMsg(r.why ?? 'Nicht möglich.'); return r.ok }
  function modDown(p: Vec2): void {
    const eid = entAt(p)
    if (tool === 'trim' || tool === 'extend') {
      if (eid === null) { o.setMsg(tool === 'trim' ? 'Auf das Stück klicken, das weg soll.' : 'Linie nahe dem Ende anklicken, das verlängert werden soll.'); return }
      applyMod(tool === 'trim' ? trim(sk, eid, p) : extend(sk, eid, p)); return
    }
    if (tool === 'offset') {
      const ids = sel.ents.length ? sel.ents : eid !== null ? chainOf(sk, eid) : []
      if (!ids.length) { o.setMsg('Kontur, Linie oder Kreis anklicken.'); return }
      if (applyMod(offset(sk, ids, offD))) setSel(noSel)
      return
    }
    if (phase === 'objs') {
      if (eid === null) return
      setObjs(objs.includes(eid) ? objs.filter(x => x !== eid) : [...objs, eid]); o.requestDraw(); return
    }
    if (tool === 'mirror' && phase === 'axis') {
      const e = eid !== null ? ent(sk, eid) : null
      if (!e || e.t !== 'line') { o.setMsg('Spiegelachse: eine Linie anklicken (gern eine Konstruktionslinie).'); return }
      if (applyMod(mirror(sk, objs, e.id))) { setObjs([]); setPhase('objs'); setSel(noSel) }
      return
    }
    if (tool === 'cpattern' && phase === 'center') {
      const h = hitAt(p)
      const e = h?.k === 'ent' ? ent(sk, h.id) : null
      const c = h?.k === 'pt' ? h.id : e && e.t !== 'line' ? e.c : null
      if (c === null) { o.setMsg('Mittelpunkt anklicken: einen Punkt oder einen Kreis (dessen Mitte).'); return }
      if (applyMod(circPattern(sk, objs, c, pat.n, pat.ang))) { setObjs([]); setPhase('objs'); setSel(noSel) }
    }
  }
  const nextPhase = () => {
    if (!objs.length) { o.setMsg('Erst Elemente anklicken.'); return }
    if (tool === 'mirror') setPhase('axis')
    else if (tool === 'cpattern') setPhase('center')
    else if (tool === 'rpattern') { if (applyMod(rectPattern(sk, objs, pat.nx, pat.ny, pat.dx, pat.dy))) { setObjs([]); setSel(noSel) } }
  }

  // ---------------------------------------------------------------- Fangen beim Zeichnen
  /** Punkt fangen: vorhandener Punkt, sonst auf einem Element, sonst Raster. */
  function snap(p: Vec2, s = sk, except?: number): { at: Vec2; pt?: number; on?: number } {
    let bd = tolW(9), best: number | undefined
    for (const q of s.points) { if (q.id === except) continue; const d = Math.hypot(q.x - p.x, q.y - p.y); if (d <= bd) { bd = d; best = q.id } }
    if (best !== undefined) { const q = pt(s, best); return { at: { x: q.x, y: q.y }, pt: best } }
    let be: SkEntity | undefined; bd = tolW(6)
    for (const e of s.entities) { const d = entDist(s, e, p); if (d <= bd) { bd = d; be = e } }
    if (be) {
      if (be.t === 'line') { const a = pt(s, be.a), b = pt(s, be.b), dx = b.x - a.x, dy = b.y - a.y, t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1); return { at: { x: a.x + dx * t, y: a.y + dy * t }, on: be.id } }
      const c = pt(s, be.c), r = radiusOf(s, be), an = Math.atan2(p.y - c.y, p.x - c.x)
      return { at: { x: c.x + r * Math.cos(an), y: c.y + r * Math.sin(an) }, on: be.id }
    }
    return { at: o.snapG(p) }
  }
  /** waagerecht/senkrecht erkennen (bis 4°) */
  function hv(a: Vec2, b: Vec2): { at: Vec2; c?: 'horizontal' | 'vertical' } {
    const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy)
    if (l < 1e-9) return { at: b }
    if (Math.abs(dy) / l < Math.sin(4 * Math.PI / 180)) return { at: { x: b.x, y: a.y }, c: 'horizontal' }
    if (Math.abs(dx) / l < Math.sin(4 * Math.PI / 180)) return { at: { x: a.x, y: b.y }, c: 'vertical' }
    return { at: b }
  }
  /** Punkt anlegen oder vorhandenen nehmen; liegt er auf einem Element, kommt „Punkt auf Kurve" dazu. */
  function placePoint(s: Sketch, sn: ReturnType<typeof snap>): { s: Sketch; id: number } {
    if (sn.pt !== undefined) return { s, id: sn.pt }
    const r = addPoint(s, sn.at); let next = r.sketch
    if (sn.on !== undefined) { const c = addConstraint(next, { t: 'onCurve', p: r.id, e: sn.on }); if (c.ok) next = c.sketch }
    return { s: next, id: r.id }
  }

  // ---------------------------------------------------------------- Abhängigkeiten anwenden
  function applyCons(t: ConsTool, hs: Hit[], s: Sketch): { done: boolean; s?: Sketch; why?: string } {
    const P = hs.filter(h => h.k === 'pt').map(h => h.id), E = hs.filter(h => h.k === 'ent').map(h => h.id)
    const kind = (id: number) => ent(s, id)?.t
    const lines = E.filter(id => kind(id) === 'line'), curves = E.filter(id => kind(id) === 'circle' || kind(id) === 'arc')
    const add = (c: NewConstraint) => { const r = addConstraint(s, c); return r.ok ? { done: true, s: r.sketch } : { done: true, why: r.why } }
    switch (t) {
      case 'horizontal': case 'vertical':
        if (lines.length) return add({ t, l: lines[0] })
        if (P.length >= 2) return add({ t, p: P[0], q: P[1] })
        return { done: false }
      case 'parallel': case 'perpendicular': case 'collinear':
        return lines.length >= 2 ? add({ t, l1: lines[0], l2: lines[1] }) : { done: false }
      case 'tangent':
        if (E.length < 2) return { done: false }
        if (lines.length === 2) return { done: true, why: 'Tangential braucht mindestens einen Bogen oder Kreis.' }
        return add({ t, e1: E[0], e2: E[1] })
      case 'equal':
        if (lines.length >= 2) return add({ t, e1: lines[0], e2: lines[1] })
        if (curves.length >= 2) return add({ t, e1: curves[0], e2: curves[1] })
        return E.length >= 2 ? { done: true, why: 'Gleich geht für zwei Linien oder für zwei Kreise/Bögen.' } : { done: false }
      case 'concentric': return curves.length >= 2 ? add({ t, e1: curves[0], e2: curves[1] }) : { done: false }
      case 'coincident':
        if (P.length >= 2) { const r = mergePoints(s, P[0], P[1]); return r.ok ? { done: true, s: r.sketch } : { done: true, why: r.why } }
        if (P.length && E.length) return add({ t: 'onCurve', p: P[0], e: E[0] })
        return { done: false }
      case 'midpoint': return P.length && lines.length ? add({ t, p: P[0], l: lines[0] }) : { done: false }
      case 'symmetric': return P.length >= 2 && lines.length ? add({ t, p: P[0], q: P[1], l: lines[0] }) : { done: false }
      case 'fix': {
        const ids = [...P, ...E.flatMap(id => entPoints(ent(s, id)!))].filter(id => !pt(s, id).proj)
        if (!ids.length) return hs.length ? { done: true, why: 'Projizierte Geometrie ist schon fest.' } : { done: false }
        let n = s, why: string | undefined
        for (const id of ids) { const q = pt(n, id); const r = addConstraint(n, { t: 'fix', p: id, x: q.x, y: q.y }); if (r.ok) n = r.sketch; else why = r.why }
        return { done: true, s: n, why: n === s ? why : undefined }
      }
    }
  }
  const pickCons = (t: SkTool) => {
    if (!CONS_TOOLS.some(c => c.t === t)) { setTool(t); return }
    const pre: Hit[] = [...sel.pts.map(id => ({ k: 'pt' as const, id })), ...sel.ents.map(id => ({ k: 'ent' as const, id }))]
    if (pre.length) {
      const r = applyCons(t as ConsTool, pre, sk)
      if (r.done) { if (r.s) save(r.s); o.setMsg(r.why ?? `${CONS_TOOLS.find(c => c.t === t)!.label} gesetzt.`); setSel(noSel); return }
    }
    setTool(t)
  }

  // ---------------------------------------------------------------- Bemaßung
  function dimFromPicks(hs: Hit[], at: Vec2, s: Sketch): NewConstraint | null {
    const P = hs.filter(h => h.k === 'pt').map(h => h.id), E = hs.filter(h => h.k === 'ent').map(h => h.id)
    const off = { x: at.x, y: at.y }
    if (E.length === 1 && !P.length) {
      const e = ent(s, E[0])!
      if (e.t === 'circle' || e.t === 'arc') return { t: 'radius', e: e.id, v: radiusOf(s, e), show: e.t === 'circle' ? 'd' : 'r', off }
      const a = pt(s, e.a), b = pt(s, e.b)
      const dir = Math.abs(a.y - b.y) < 1e-6 ? 'h' : Math.abs(a.x - b.x) < 1e-6 ? 'v' : 'a'
      return { t: 'distance', p: e.a, q: e.b, dir, v: 0, off }
    }
    if (E.length === 2) {
      const [e1, e2] = [ent(s, E[0])!, ent(s, E[1])!]
      if (e1.t === 'line' && e2.t === 'line') {
        const d1 = { x: pt(s, e1.b).x - pt(s, e1.a).x, y: pt(s, e1.b).y - pt(s, e1.a).y }, d2 = { x: pt(s, e2.b).x - pt(s, e2.a).x, y: pt(s, e2.b).y - pt(s, e2.a).y }
        const cr = Math.abs(d1.x * d2.y - d1.y * d2.x) / (Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y) || 1)
        if (cr < 1e-4) return { t: 'pointLine', p: e2.a, l: e1.id, v: 0, off }
        return { t: 'angle', l1: e1.id, l2: e2.id, v: 0, off }
      }
      // zwei Kreise/Bögen: Abstand der Mittelpunkte
      const c1 = e1.t === 'line' ? null : e1.c, c2 = e2.t === 'line' ? null : e2.c
      if (c1 !== null && c2 !== null) return dimPts(s, c1, c2, at)
      const [l, c] = e1.t === 'line' ? [e1, c2!] : [e2 as Extract<SkEntity, { t: 'line' }>, c1!]
      return { t: 'pointLine', p: c, l: l.id, v: 0, off }
    }
    if (P.length === 2) return dimPts(s, P[0], P[1], at)
    if (P.length === 1 && E.length === 1) {
      const e = ent(s, E[0])!
      if (e.t === 'line') return { t: 'pointLine', p: P[0], l: e.id, v: 0, off }
      return dimPts(s, P[0], e.c, at)
    }
    return null
  }
  /** Abstand zweier Punkte: über/unter den Punkten waagerecht, links/rechts senkrecht, dazwischen schräg */
  function dimPts(s: Sketch, p: number, q: number, at: Vec2): NewConstraint {
    const a = pt(s, p), b = pt(s, q)
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
    const out = at.y < y0 || at.y > y1, side = at.x < x0 || at.x > x1
    const dir = x1 - x0 < 1e-6 ? 'v' : y1 - y0 < 1e-6 ? 'h' : out && !side ? 'h' : side && !out ? 'v' : 'a'
    return { t: 'distance', p, q, dir, v: 0, off: { x: at.x, y: at.y } }
  }
  function placeDim(c: NewConstraint) {
    const v = measure(sk, { ...c, id: -1 } as SkConstraint)
    const r = addConstraint(sk, { ...c, v } as NewConstraint, { asDriven: true })
    if (!r.ok) { o.setMsg(r.why ?? 'Nicht möglich.'); return }
    save(r.sketch)
    o.setMsg(r.driven ? (r.why ?? '') : 'Wert eingeben, Enter übernimmt. „Ø" oder „R" davor schaltet die Anzeige um.')
    if (!r.driven && r.id) { const k = r.sketch.constraints.find(x => x.id === r.id) as Extract<SkConstraint, { v: number }>; setEdit({ id: r.id, text: editText(r.sketch, k) }) }
  }
  /** Platine mit der aktuellen Skizze (für Parameter, die über alle Skizzen rechnen) */
  const boardNow = (): Board => ({ ...board, sketches: { ...(board.sketches ?? {}), [layer]: sk } })
  const commitBoard = (r: ParamResult, okMsg = '') => { if (r.ok) { setLive(null); pushBoard(r.board); o.setMsg(okMsg) } else o.setMsg(r.why ?? 'Nicht möglich.'); return r.ok }
  function commitEdit(text: string) {
    if (!edit) return
    const c = sk.constraints.find(k => k.id === edit.id)
    setEdit(null)
    if (!c || !isDim(c)) return
    commitBoard(setDimInput(boardNow(), layer, edit.id, text))
  }
  const toggleRD = (id: number) => {
    const c = sk.constraints.find(k => k.id === id)
    if (c?.t === 'radius') save({ ...sk, constraints: sk.constraints.map(k => k.id === id ? toggleShowExpr(c) : k) })
  }

  // ---------------------------------------------------------------- Maus
  function down(p: Vec2, e: { shiftKey: boolean; button: number }): boolean {
    if (e.button !== 0) return false
    if (edit) { commitEdit(edit.text); return true }
    const h = hitAt(p)
    if (tool === 'select') {
      if (!h) { setSel(noSel); return false }
      const key = h.k === 'pt' ? 'pts' : h.k === 'ent' ? 'ents' : 'cons'
      const has = sel[key].includes(h.id)
      setSel(e.shiftKey ? { ...sel, [key]: has ? sel[key].filter(x => x !== h.id) : [...sel[key], h.id] } : has ? sel : { ...noSel, [key]: [h.id] })
      // Ziehen vorbereiten
      if (h.k === 'pt' && !pt(sk, h.id).proj) dragS.current = { kind: 'pts', ids: [h.id], from: p, base: sk, starts: [pt(sk, h.id)], moved: false }
      else if (h.k === 'ent') { const en = ent(sk, h.id)!; const ids = en.t === 'line' ? [en.a, en.b] : [en.c]; if (!ids.some(id => pt(sk, id).proj)) dragS.current = { kind: 'pts', ids, from: p, base: sk, starts: ids.map(id => pt(sk, id)), moved: false } }
      else if (h.k === 'cons' && isDim(sk.constraints.find(c => c.id === h.id)!)) dragS.current = { kind: 'dim', ids: [h.id], from: p, base: sk, starts: [], moved: false }
      return true
    }
    if (tool === 'fillet') {
      if (h?.k !== 'pt') { o.setMsg('Auf den Eckpunkt klicken, an dem sich zwei Linien treffen.'); return true }
      const r = filletPoint(sk, h.id, filletR)
      if (r.ok) { save(r.sketch); o.setMsg(`Ecke mit R ${nf(filletR)} mm abgerundet. Doppelklick auf das Maß ändert den Radius.`) } else o.setMsg(r.why ?? 'Nicht möglich.')
      return true
    }
    if (tool === 'dim') {
      if (picks.length && (!h || h.k === 'cons' || (h.k === 'ent' && picks.some(x => x.k === 'ent' && x.id === h.id)))) {
        const c = dimFromPicks(picks, p, sk); setPicks([])
        if (c) placeDim(c); else o.setMsg('Diese Auswahl lässt sich nicht bemaßen.')
        return true
      }
      if (h && h.k !== 'cons') {
        const np = [...picks, h]
        const en = h.k === 'ent' ? ent(sk, h.id) : null
        // Kreis/Bogen allein: sofort Radius/Durchmesser, Maßzahl an der Klickstelle
        if (!picks.length && en && en.t !== 'line') { const c = dimFromPicks(np, p, sk); if (c) placeDim(c); return true }
        setPicks(np); o.setMsg(np.length === 1 ? (h.k === 'ent' ? 'Linie gewählt: Klick ins Leere setzt die Länge; oder zweite Linie/Punkt wählen.' : 'Zweiten Punkt, eine Linie oder einen Kreis wählen.') : 'Klick setzt die Maßzahl (über/unter = waagerecht, links/rechts = senkrecht, dazwischen = schräg).')
        return true
      }
      return true
    }
    if (tool === 'trim' || tool === 'extend' || tool === 'offset' || GROUP_TOOLS.includes(tool)) { modDown(p); return true }
    if (CONS_TOOLS.some(c => c.t === tool)) {
      if (!h || h.k === 'cons') return true
      const np = [...picks, h]
      const r = applyCons(tool as ConsTool, np, sk)
      if (r.done) { if (r.s) save(r.s); setPicks([]); o.setMsg(r.why ?? `${CONS_TOOLS.find(c => c.t === tool)!.label} gesetzt – nächste wählen oder Esc.`) }
      else { setPicks(np); o.setMsg('Weiteres Element wählen.') }
      return true
    }
    // Zeichnen
    const sn = snap(p)
    if (tool === 'point') { const r = placePoint(sk, sn); save(r.s); return true }
    if (tool === 'line') {
      if (!chain.current) { const r = placePoint(sk, sn); save(r.s); chain.current = { first: r.id, last: r.id }; return true }
      const last = pt(sk, chain.current.last)
      const g = sn.pt === undefined && sn.on === undefined ? hv(last, sn.at) : { at: sn.at }
      const r = placePoint(sk, { ...sn, at: g.at })
      if (r.id === chain.current.last) return true
      const l = addEntity(r.s, { t: 'line', a: chain.current.last, b: r.id })
      let s = l.sketch
      if ('c' in g && g.c) { const k = addConstraint(s, { t: g.c, l: l.id }); if (k.ok) s = k.sketch }
      save(s)
      if (r.id === chain.current.first) { chain.current = null; o.setMsg('Kontur geschlossen.') } else chain.current = { ...chain.current, last: r.id }
      return true
    }
    if (tool === 'rect' || tool === 'rectC') {
      if (!pend.length) { setPend([sn.at]); return true }
      const R = addRect(sk, pend[0], sn.at, tool === 'rectC'); setPend([])
      let s = R.sketch
      // Ecke auf vorhandenem Punkt: zusammenlegen
      if (sn.pt !== undefined) { const corner = s.points.find(q => Math.hypot(q.x - sn.at.x, q.y - sn.at.y) < 1e-9 && q.id !== sn.pt && entPoints(s.entities.find(e => e.id === R.ents[1])!).includes(q.id)); if (corner) { const m = mergePoints(s, sn.pt, corner.id); if (m.ok) s = m.sketch } }
      save(s); return true
    }
    if (tool === 'circle') {
      if (!pend.length) { setPend([sn.at]); chain.current = sn.pt !== undefined ? { first: sn.pt, last: sn.pt } : null; return true }
      const c0 = pend[0], r = Math.hypot(sn.at.x - c0.x, sn.at.y - c0.y); setPend([])
      if (r < 1e-6) return true
      let s = sk, cid: number
      if (chain.current) cid = chain.current.first; else { const q = addPoint(s, c0); s = q.sketch; cid = q.id }
      chain.current = null
      const ce = addEntity(s, { t: 'circle', c: cid, r }); s = ce.sketch
      // gleich den Durchmesser abfragen wie im CAD
      const d = addConstraint(s, { t: 'radius', e: ce.id, v: r, show: 'd', off: { x: c0.x + r * 0.9, y: c0.y - r * 0.9 } })
      if (d.ok) { save(d.sketch); setEdit({ id: d.id!, text: nf(2 * r) }); o.setMsg('Durchmesser eingeben, Enter übernimmt („R…" für Radius).') } else save(s)
      return true
    }
    if (tool === 'arc') {
      if (pend.length < 2) { setPend([...pend, sn.at]); return true }
      const [a, b] = pend, m = sn.at; setPend([])
      const d = 2 * (a.x * (b.y - m.y) + b.x * (m.y - a.y) + m.x * (a.y - b.y))
      if (Math.abs(d) < 1e-9) { o.setMsg('Die drei Punkte liegen auf einer Geraden.'); return true }
      const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, m2 = m.x * m.x + m.y * m.y
      const c = { x: (a2 * (b.y - m.y) + b2 * (m.y - a.y) + m2 * (a.y - b.y)) / d, y: (a2 * (m.x - b.x) + b2 * (a.x - m.x) + m2 * (b.x - a.x)) / d }
      let s = sk
      const pa = placePoint(s, snap(a, s)); s = pa.s
      const pb = placePoint(s, snap(b, s)); s = pb.s
      const pc = addPoint(s, c); s = pc.sketch
      const ang = (q: Vec2) => Math.atan2(q.y - c.y, q.x - c.x), nrm = (x: number) => { while (x <= 0) x += 2 * Math.PI; return x }
      const pos = nrm(ang(m) - ang(a)) < nrm(ang(b) - ang(a))
      const ae = addEntity(s, pos ? { t: 'arc', c: pc.id, a: pa.id, b: pb.id } : { t: 'arc', c: pc.id, a: pb.id, b: pa.id }); s = ae.sketch
      s = inferConstraints(s, [ae.id])
      save(s); return true
    }
    return true
  }
  function move(p: Vec2) {
    hoverHit.current = hitAt(p)
    const d = dragS.current
    if (d && tool === 'select') {
      if (!d.moved && Math.hypot(p.x - d.from.x, p.y - d.from.y) < tolW(3)) return
      d.moved = true
      if (d.kind === 'dim') { setLive({ ...d.base, constraints: d.base.constraints.map(c => c.id === d.ids[0] && isDim(c) ? { ...c, off: { x: p.x, y: p.y } } : c) }); return }
      const dx = p.x - d.from.x, dy = p.y - d.from.y
      setLive(drag(d.base, d.ids.map((id, i) => ({ id, to: { x: d.starts[i].x + dx, y: d.starts[i].y + dy } }))))
    }
  }
  function up() {
    const d = dragS.current; dragS.current = null
    if (d?.moved && liveNow.current) save(liveNow.current)
  }
  function dbl(p: Vec2): boolean {
    const h = hitAt(p)
    if (h?.k === 'cons') { const c = sk.constraints.find(k => k.id === h.id); if (c && isDim(c)) { setEdit({ id: c.id, text: editText(sk, c) }); return true } }
    if (tool === 'line') { chain.current = null; return true }
    return false
  }
  function context(p: Vec2): boolean {
    const h = hitAt(p)
    if (h?.k === 'cons' && sk.constraints.find(k => k.id === h.id)?.t === 'radius') { toggleRD(h.id); return true }
    if (chain.current || pend.length || picks.length) { chain.current = null; setPend([]); setPicks([]); o.requestDraw(); return true }
    return false
  }
  function del() {
    if (!sel.pts.length && !sel.ents.length && !sel.cons.length) return
    save(remove(sk, sel)); setSel(noSel)
  }
  function construction() {
    if (!sel.ents.length) { o.setMsg('Erst Linien/Kreise wählen, dann X schaltet Konstruktion um.'); return }
    save({ ...sk, entities: sk.entities.map(e => sel.ents.includes(e.id) && !e.proj ? { ...e, cons: !e.cons } as SkEntity : e) })
  }
  /** Tasten im Skizzenmodus; true = verarbeitet */
  function key(k: string): boolean {
    if (edit) return false
    if (k === 'escape' && GROUP_TOOLS.includes(tool) && (objs.length || phase !== 'objs')) { setObjs([]); setPhase('objs'); o.requestDraw(); return true }
    if (k === 'escape') { if (chain.current || pend.length || picks.length) { chain.current = null; setPend([]); setPicks([]) } else if (tool !== 'select') setTool('select'); else setSel(noSel); return true }
    if (k === 'enter') { if (GROUP_TOOLS.includes(tool) && phase === 'objs') nextPhase(); chain.current = null; return true }
    if (k === 'delete' || k === 'backspace') { del(); return true }
    const map: Record<string, SkTool> = { l: 'line', r: 'rect', c: 'circle', a: 'arc', d: 'dim', s: 'select', h: 'horizontal', v: 'vertical', t: 'tangent', '=': 'equal', k: 'trim', e: 'extend', o: 'offset', m: 'mirror' }
    if (k === 'x') { construction(); return true }
    if (map[k]) { pickCons(map[k]); return true }
    return false
  }

  // ---------------------------------------------------------------- Zeichnen (in Bildschirmkoordinaten)
  function draw(ctx: CanvasRenderingContext2D, dpr: number, hover: Vec2 | null) {
    const c = o.canvas.current!, v = o.view.current, W = c.clientWidth, H = c.clientHeight
    const S = (p: Vec2) => vToScreen(v, p, W, H)
    /** Winkel auf der Platine → Winkel auf dem Bildschirm (Ansicht gedreht/gespiegelt) */
    const [la, lb, lc, ld] = viewLinear(v), SA = (a: number) => Math.atan2(lb * Math.cos(a) + ld * Math.sin(a), la * Math.cos(a) + lc * Math.sin(a))
    ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    const s = sk
    const selE = new Set([...sel.ents, ...objs]), selP = new Set(sel.pts), selC = new Set(sel.cons), pk = new Set(picks.map(h => h.k + h.id))
    const hh = hoverHit.current
    const featOf = new Map<number, SkFeature>(); for (const f of s.features ?? []) for (const id of featEnts(f)) featOf.set(id, f)
    const FCOL = { hole: P.sk.hole, pour: P.sk.pour, keepout: P.sk.keepout }
    const col = (e: SkEntity) => selE.has(e.id) || pk.has('ent' + e.id) ? P.sk.pt : hh?.k === 'ent' && hh.id === e.id ? P.hi : featOf.has(e.id) ? FCOL[featOf.get(e.id)!.kind] : e.proj ? P.sk.proj : e.cons ? P.sk.cons : st.fixedEnts.has(e.id) ? P.sk.fixed : P.sk.free
    for (const e of s.entities) {
      ctx.strokeStyle = col(e); ctx.lineWidth = e.proj ? 1.4 : 1.8; ctx.setLineDash(e.cons ? [6, 4] : [])
      ctx.beginPath()
      if (e.t === 'line') { const a = S(pt(s, e.a)), b = S(pt(s, e.b)); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y) }
      else { const cc = S(pt(s, e.c)), r = radiusOf(s, e) * v.s; if (e.t === 'circle') ctx.arc(cc.x, cc.y, r, 0, 2 * Math.PI); else { const { a0, sw } = arcAngles(s, e); ctx.arc(cc.x, cc.y, r, SA(a0), SA(a0 + sw), !!v.flip !== (sw < 0)) } }
      ctx.stroke()
    }
    ctx.setLineDash([])
    // Verknüpfungen zur Platine beschriften
    ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
    for (const f of s.features ?? []) {
      const e0 = ent(s, featEnts(f)[0]); if (!e0) continue
      let at: Vec2
      if (e0.t === 'circle') { const c0 = pt(s, e0.c); at = { x: c0.x + e0.r * 0.75, y: c0.y - e0.r * 0.75 } } else { const q = pt(s, e0.t === 'line' ? e0.a : e0.a); at = { x: q.x, y: q.y } }
      const A = S(at)
      const txt = featLabel(f)
      const w = ctx.measureText(txt).width + 8
      ctx.fillStyle = P.sk.tagBg; ctx.fillRect(A.x + 4, A.y - 18, w, 15)
      ctx.fillStyle = FCOL[f.kind]; ctx.fillText(txt, A.x + 8, A.y - 10.5)
    }
    ctx.textAlign = 'center'
    // Punkte: Mittelpunkte als Kreuz, Endpunkte als Quadrat, freie Punkte (z. B. gedachte Eckspitze) als kleines x
    const centers = new Set(s.entities.flatMap(e => e.t === 'line' ? [] : [e.c]))
    const ends = new Set(s.entities.flatMap(e => e.t === 'line' ? [e.a, e.b] : e.t === 'arc' ? [e.a, e.b] : []))
    for (const q of s.points) {
      const p = S(q), on = selP.has(q.id) || pk.has('pt' + q.id), hv2 = hh?.k === 'pt' && hh.id === q.id
      ctx.strokeStyle = ctx.fillStyle = on ? P.sk.pt : hv2 ? P.hi : q.proj ? P.sk.proj : st.fixedPts.has(q.id) ? P.sk.fixed : P.sk.free
      ctx.lineWidth = 1.5
      if (centers.has(q.id)) { ctx.beginPath(); ctx.moveTo(p.x - 5, p.y); ctx.lineTo(p.x + 5, p.y); ctx.moveTo(p.x, p.y - 5); ctx.lineTo(p.x, p.y + 5); ctx.stroke() }
      else if (ends.has(q.id)) { const r = hv2 || on ? 4 : 2.5; ctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r) }
      else { ctx.beginPath(); ctx.moveTo(p.x - 3, p.y - 3); ctx.lineTo(p.x + 3, p.y + 3); ctx.moveTo(p.x + 3, p.y - 3); ctx.lineTo(p.x - 3, p.y + 3); ctx.stroke() }
    }
    // Bemaßungen
    ctx.font = '12px system-ui, sans-serif'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center'
    const dims: typeof boxes.current.dims = []
    const arrow = (tip: { x: number; y: number }, from: { x: number; y: number }) => { const dx = tip.x - from.x, dy = tip.y - from.y, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l; ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(tip.x - ux * 8 - uy * 3, tip.y - uy * 8 + ux * 3); ctx.lineTo(tip.x - ux * 8 + uy * 3, tip.y - uy * 8 - ux * 3); ctx.closePath(); ctx.fill() }
    const line = (a: { x: number; y: number }, b: { x: number; y: number }) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke() }
    for (const k of s.constraints) {
      if (!isDim(k)) continue
      const on = selC.has(k.id) || (hh?.k === 'cons' && hh.id === k.id)
      ctx.strokeStyle = ctx.fillStyle = on ? P.sk.pt : k.driven ? P.sk.driven : P.sk.text; ctx.lineWidth = 1
      const T = S(k.off)
      if (k.t === 'distance') {
        const a = S(pt(s, k.p)), b = S(pt(s, k.q))
        let A: { x: number; y: number }, B: { x: number; y: number }
        if (k.dir === 'h') { A = { x: a.x, y: T.y }; B = { x: b.x, y: T.y } }
        else if (k.dir === 'v') { A = { x: T.x, y: a.y }; B = { x: T.x, y: b.y } }
        else { const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l, d = (T.x - a.x) * nx + (T.y - a.y) * ny; A = { x: a.x + nx * d, y: a.y + ny * d }; B = { x: b.x + nx * d, y: b.y + ny * d } }
        ctx.globalAlpha = 0.6; line(a, A); line(b, B); ctx.globalAlpha = 1
        line(A, B); arrow(A, B); arrow(B, A)
      } else if (k.t === 'pointLine') {
        const l = ent(s, k.l) as Extract<SkEntity, { t: 'line' }>, la = pt(s, l.a), lb = pt(s, l.b), p = pt(s, k.p)
        const dx = lb.x - la.x, dy = lb.y - la.y, t = ((p.x - la.x) * dx + (p.y - la.y) * dy) / (dx * dx + dy * dy || 1)
        const F = S({ x: la.x + dx * t, y: la.y + dy * t }), Pp = S(p)
        line(Pp, F); arrow(F, Pp); arrow(Pp, F); ctx.globalAlpha = 0.5; line({ x: (Pp.x + F.x) / 2, y: (Pp.y + F.y) / 2 }, T); ctx.globalAlpha = 1
      } else if (k.t === 'radius') {
        const e = ent(s, k.e)!; if (e.t === 'line') continue
        const cc = pt(s, e.c), r = radiusOf(s, e), an = Math.atan2(k.off.y - cc.y, k.off.x - cc.x)
        const A = S({ x: cc.x + r * Math.cos(an), y: cc.y + r * Math.sin(an) }), C = S(cc)
        if (k.show === 'd') { const B = S({ x: cc.x - r * Math.cos(an), y: cc.y - r * Math.sin(an) }); line(B, A); arrow(A, C); arrow(B, C) }
        else { line(C, A); arrow(A, C) }
        ctx.globalAlpha = 0.5; line(A, T); ctx.globalAlpha = 1
      } else if (k.t === 'angle') {
        const l1 = ent(s, k.l1) as Extract<SkEntity, { t: 'line' }>, l2 = ent(s, k.l2) as Extract<SkEntity, { t: 'line' }>
        const a1 = pt(s, l1.a), b1 = pt(s, l1.b), a2 = pt(s, l2.a), b2 = pt(s, l2.b)
        const d1 = { x: b1.x - a1.x, y: b1.y - a1.y }, d2 = { x: b2.x - a2.x, y: b2.y - a2.y }, den = d1.x * d2.y - d1.y * d2.x
        if (Math.abs(den) > 1e-9) {
          const u = ((a2.x - a1.x) * d2.y - (a2.y - a1.y) * d2.x) / den, X = S({ x: a1.x + d1.x * u, y: a1.y + d1.y * u })
          const rr = Math.hypot(T.x - X.x, T.y - X.y)
          let s1 = SA(Math.atan2(d1.y, d1.x)), s2 = SA(Math.atan2(d2.y, d2.x))
          // Schenkel auf die Seite der Maßzahl drehen
          const ta = Math.atan2(T.y - X.y, T.x - X.x), near = (a: number) => Math.abs(Math.atan2(Math.sin(a - ta), Math.cos(a - ta))) < Math.PI / 2
          if (!near(s1)) s1 += Math.PI; if (!near(s2)) s2 += Math.PI
          let sw = s2 - s1; while (sw > Math.PI) sw -= 2 * Math.PI; while (sw < -Math.PI) sw += 2 * Math.PI
          ctx.beginPath(); ctx.arc(X.x, X.y, rr, s1, s1 + sw, sw < 0); ctx.stroke()
        }
      }
      const txt = dimText(s, k), w = ctx.measureText(txt).width + 8
      ctx.fillStyle = P.sk.tagBg2; ctx.fillRect(T.x - w / 2, T.y - 9, w, 18)
      ctx.fillStyle = on ? P.sk.pt : k.driven ? P.sk.driven : P.hi; ctx.fillText(txt, T.x, T.y)
      dims.push({ id: k.id, x0: T.x - w / 2, y0: T.y - 9, x1: T.x + w / 2, y1: T.y + 9 })
    }
    // Abhängigkeits-Symbole
    const glyphs: typeof boxes.current.glyphs = []
    if (showCons) {
      const count = new Map<string, number>()
      const anchor = (k: SkConstraint): { x: number; y: number }[] => {
        const refs = k.t === 'horizontal' || k.t === 'vertical' ? (k.l ? { ents: [k.l], pts: [] as number[] } : { ents: [] as number[], pts: [k.p!, k.q!] }) : { ents: 'e1' in k ? [k.e1, k.e2] : 'l1' in k ? [k.l1, k.l2] : 'l' in k && k.l ? [k.l] : 'e' in k ? [k.e] : [], pts: 'p' in k && k.p !== undefined && !('l1' in k) ? [k.p] : [] }
        const out: { x: number; y: number }[] = []
        for (const id of refs.ents) {
          const e = ent(s, id); if (!e) continue
          let p: Vec2, nx = 0, ny = -1
          if (e.t === 'line') { const a = pt(s, e.a), b = pt(s, e.b); p = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; nx = -(b.y - a.y) / l; ny = (b.x - a.x) / l }
          else { const cc = pt(s, e.c), r = radiusOf(s, e); const an = e.t === 'arc' ? arcAngles(s, e).a0 + arcAngles(s, e).sw / 2 : -Math.PI / 4; p = { x: cc.x + r * Math.cos(an), y: cc.y + r * Math.sin(an) }; nx = Math.cos(an); ny = Math.sin(an) }
          const key = 'e' + id, n = count.get(key) ?? 0; count.set(key, n + 1)
          const sp = S(p); out.push({ x: sp.x + nx * 13 + (n * 16) * -ny, y: sp.y + ny * 13 + (n * 16) * nx })
        }
        if (!refs.ents.length) for (const id of refs.pts) { const q = pt(s, id); if (!q) continue; const key = 'p' + id, n = count.get(key) ?? 0; count.set(key, n + 1); const sp = S(q); out.push({ x: sp.x + 12 + n * 16, y: sp.y - 12 }) }
        return out
      }
      ctx.font = 'bold 11px system-ui, sans-serif'
      for (const k of s.constraints) {
        if (isDim(k)) continue
        const sym = SYM[k.t]; if (!sym) continue
        const on = selC.has(k.id) || (hh?.k === 'cons' && hh.id === k.id)
        for (const a of anchor(k)) {
          ctx.fillStyle = on ? P.sk.symBgOn : P.sk.symBg; ctx.fillRect(a.x - 7, a.y - 7, 14, 14)
          ctx.fillStyle = on ? P.sk.symInkOn : P.sk.symInk; ctx.fillText(sym, a.x, a.y + 0.5)
          glyphs.push({ id: k.id, x: a.x, y: a.y })
        }
      }
    }
    boxes.current = { dims, glyphs }
    // Vorschau des laufenden Werkzeugs
    if (hover && tool === 'trim') {
      const id = entAt(hover), piece = id !== null ? trimPiece(s, id, hover) : null
      if (piece && piece.length > 1) { ctx.strokeStyle = P.sk.piece; ctx.lineWidth = 3.5; ctx.beginPath(); piece.forEach((q, i) => { const a = S(q); if (i) ctx.lineTo(a.x, a.y); else ctx.moveTo(a.x, a.y) }); ctx.stroke() }
    }
    if (hover) {
      const sn = snap(hover)
      ctx.strokeStyle = P.hi; ctx.fillStyle = P.hi; ctx.lineWidth = 1.2; ctx.setLineDash([5, 4])
      const H2 = S(sn.at)
      if (tool === 'line' && chain.current) {
        const last = pt(s, chain.current.last), g = sn.pt === undefined && sn.on === undefined ? hv(last, sn.at) : { at: sn.at }, A = S(last), B = S(g.at)
        line(A, B); ctx.setLineDash([])
        const len = Math.hypot(g.at.x - last.x, g.at.y - last.y)
        ctx.font = '11px system-ui'; ctx.fillText(nf(len) + ' mm' + ('c' in g && g.c ? (g.c === 'horizontal' ? '  H' : '  V') : ''), B.x + 30, B.y - 14)
      } else if ((tool === 'rect' || tool === 'rectC') && pend.length) {
        const a = tool === 'rectC' ? { x: 2 * pend[0].x - sn.at.x, y: 2 * pend[0].y - sn.at.y } : pend[0], A = S(a)
        ctx.strokeRect(Math.min(A.x, H2.x), Math.min(A.y, H2.y), Math.abs(H2.x - A.x), Math.abs(H2.y - A.y)); ctx.setLineDash([])
        ctx.font = '11px system-ui'; ctx.fillText(`${nf(Math.abs(sn.at.x - a.x))} × ${nf(Math.abs(sn.at.y - a.y))}`, H2.x + 40, H2.y + 14)
      } else if (tool === 'circle' && pend.length) {
        const C = S(pend[0]), r = Math.hypot(sn.at.x - pend[0].x, sn.at.y - pend[0].y)
        ctx.beginPath(); ctx.arc(C.x, C.y, r * v.s, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([])
        ctx.font = '11px system-ui'; ctx.fillText('Ø' + nf(2 * r), H2.x + 30, H2.y - 14)
      } else if (tool === 'arc' && pend.length) {
        const A = S(pend[0]); if (pend.length === 1) line(A, H2); else { const B = S(pend[1]); ctx.beginPath(); ctx.moveTo(A.x, A.y); ctx.quadraticCurveTo(2 * H2.x - (A.x + B.x) / 2, 2 * H2.y - (A.y + B.y) / 2, B.x, B.y); ctx.stroke() }
      }
      ctx.setLineDash([])
      if (tool !== 'select' && tool !== 'dim' && tool !== 'fillet' && !CONS_TOOLS.some(c => c.t === tool) && !(['trim', 'extend', 'offset', ...GROUP_TOOLS] as SkTool[]).includes(tool)) {
        ctx.fillStyle = sn.pt !== undefined ? P.sk.pt : sn.on !== undefined ? P.glow : P.hi
        ctx.beginPath(); ctx.arc(H2.x, H2.y, sn.pt !== undefined ? 5 : 3, 0, 2 * Math.PI); ctx.fill()
      }
    }
    ctx.restore()
  }

  // ---------------------------------------------------------------- Seitenleiste
  const isOutline = layer === 'Edge.Cuts'
  const mine = sk.entities.filter(e => !e.proj).length
  const finish = () => {
    if (isOutline) { const r = sketchToOutline(board, sk); o.setMsg(r.text); if (r.ok) o.commit({ ...r.board, sketches: { ...(board.sketches ?? {}), [layer]: sk } }) }
    else { const r = sketchToGraphics(board, sk, layer, silkW); o.onChange({ ...r.board, sketches: { ...(board.sketches ?? {}), [layer]: sk } }); o.setMsg(`${r.count} Elemente auf ${SKETCH_LAYERS[layer] ?? layer} übernommen.`) }
  }
  const selDim = sel.cons.length === 1 ? sk.constraints.find(c => c.id === sel.cons[0]) : undefined
  const pr = useMemo(() => profiles(plainSketch(sk)), [sk])
  const btn = (t: SkTool, label: string, title: string) => <button className={tool === t ? 'on' : ''} title={title} onClick={() => pickCons(t)}>{label}</button>
  // ---------------------------------------------------------------- Verknüpfungen: Bohrung, Fläche, Sperrbereich
  const [fo, setFo] = useState({ plated: false, ring: 0.6, hnet: 'GND', layer: board.copperLayers[board.copperLayers.length - 1] ?? 'B.Cu', net: 'GND', klayer: '*' })
  const cuName = (l: string) => l === '*' ? 'alle Kupferlagen' : l === 'F.Cu' ? 'Kupfer oben' : l === 'B.Cu' ? 'Kupfer unten' : l.replace(/^In(\d+)\.Cu$/, 'Innenlage $1')
  const fpOf = (f: SkFeature) => board.footprints.find(x => x.props.sketchFeat === featTag(layer, f.id))
  function featLabel(f: SkFeature): string {
    if (f.kind === 'hole') { const e = ent(sk, f.ent); const d = e?.t === 'circle' ? 2 * e.r : 0; return `${fpOf(f)?.ref ?? 'Bohrung'} Ø${nf(d)}${f.plated ? ' DK ' + (f.net ?? '') : ''}` }
    if (f.kind === 'pour') return `Fläche ${f.net} · ${cuName(f.layer)}`
    return `Sperrbereich · ${cuName(f.layer)}`
  }
  const netNames = useMemo(() => [...new Set(board.nets.filter(n => n))].sort((a, b) => a.localeCompare(b)), [board.nets])
  const selCircles = sel.ents.filter(id => ent(sk, id)?.t === 'circle')
  const contourEnts = () => [...new Set(sel.ents.flatMap(id => chainOf(sk, id)))]
  const link = (f: Parameters<typeof addFeature>[1], msg: string) => {
    const r = addFeature(sk, f)
    if (!r.ok) { o.setMsg(r.why ?? 'Nicht möglich.'); return }
    save(r.sketch); setSel(noSel); o.setMsg(msg)
  }
  const linkHoles = () => {
    let s = sk, n = 0, why = ''
    for (const id of selCircles) { const r = addFeature(s, { kind: 'hole', ent: id, ...(fo.plated ? { plated: true, ring: fo.ring, net: fo.hnet } : {}) }); if (r.ok) { s = r.sketch; n++ } else why = r.why ?? '' }
    if (!n) { o.setMsg(why || 'Erst Kreise wählen.'); return }
    save(s); setSel(noSel); o.setMsg(`${n} Bohrung${n === 1 ? '' : 'en'} auf der Platine – Maße und Parameter bewegen sie mit.`)
  }
  const selOpts = (v: string, list: string[], on: (v: string) => void, label: (x: string) => string = x => x) => <select value={v} onChange={e => on(e.target.value)}>{list.map(x => <option key={x} value={x}>{label(x)}</option>)}</select>
  const featPanel = (
    <div data-help="sketch-features">
      {!sel.ents.length && !(sk.features ?? []).length && <div className="hint">Mit „Auswählen" einen Kreis oder eine geschlossene Kontur anklicken – dann hier als Bohrung, Kupferfläche oder Sperrbereich auf die Platine bringen. Die Verknüpfung bleibt: Maße und Parameter bewegen alles mit.</div>}
      {selCircles.length > 0 && selCircles.length === sel.ents.length && <>
        <label className="check line"><input type="checkbox" checked={fo.plated} onChange={e => setFo({ ...fo, plated: e.target.checked })} />Durchkontaktiert (mit Kupferring)</label>
        {fo.plated && <label className="field"><span>Ring / Netz</span><span className="pair"><input type="number" min={0.15} step={0.05} value={fo.ring} onChange={e => { const n = parseFloat(e.target.value); if (n > 0) setFo({ ...fo, ring: n }) }} />{selOpts(fo.hnet, netNames, v => setFo({ ...fo, hnet: v }))}</span></label>}
        <div className="row"><button className="wide primary" onClick={linkHoles}>{selCircles.length === 1 ? 'Als Bohrung' : `${selCircles.length} Kreise als Bohrungen`}</button></div>
      </>}
      {sel.ents.length > 0 && <>
        <label className="field"><span>Fläche</span><span className="pair">{selOpts(fo.net, netNames, v => setFo({ ...fo, net: v }))}{selOpts(fo.layer, board.copperLayers, v => setFo({ ...fo, layer: v }), cuName)}</span></label>
        <div className="row"><button onClick={() => link({ kind: 'pour', ents: contourEnts(), layer: fo.layer, net: fo.net }, `Kupferfläche ${fo.net} auf ${cuName(fo.layer)} angelegt und gefüllt.`)}>Als Kupferfläche</button>
          <button onClick={() => link({ kind: 'keepout', ents: contourEnts(), layer: fo.klayer }, `Sperrbereich auf ${cuName(fo.klayer)} – die Regelprüfung meldet Kupfer darin.`)}>Als Sperrbereich</button></div>
        <label className="field"><span>Sperrbereich auf</span>{selOpts(fo.klayer, ['*', ...board.copperLayers], v => setFo({ ...fo, klayer: v }), cuName)}</label>
      </>}
      {(sk.features ?? []).map(f => <div key={f.id} className="featrow">
        <button className="flink" title="Elemente auswählen" onClick={() => { setSel({ ...noSel, ents: featEnts(f) }); o.requestDraw() }}><i className={'fdot ' + f.kind} />{featLabel(f)}</button>
        <button className="px" title="Verknüpfung lösen – Bohrung bzw. Fläche verschwindet von der Platine, die Skizze bleibt" onClick={() => { save(removeFeature(sk, f.id)); o.setMsg('Verknüpfung gelöst.') }}>×</button>
      </div>)}
    </div>
  )

  const params = board.params ?? []
  const pv = useMemo(() => paramValues(params), [params])
  const rowVals = (el: HTMLElement) => [...(el.closest('tr')?.querySelectorAll('input') ?? [])].map(i => i.value)
  const onParamBlur = (i: number) => (e: React.FocusEvent<HTMLInputElement>) => {
    const [name, expr] = rowVals(e.currentTarget)
    if (name === params[i].name && expr === params[i].expr) return
    if (!commitBoard(setParam(boardNow(), i, { name, expr }), `${name} = ${expr}`)) { const ins = e.currentTarget.closest('tr')!.querySelectorAll('input'); ins[0].value = params[i].name; ins[1].value = params[i].expr }
  }
  const addParam = (row: HTMLElement) => {
    const ins = row.closest('tr')!.querySelectorAll('input'), name = ins[0].value.trim(), expr = ins[1].value.trim()
    if (!name && !expr) return
    if (commitBoard(setParam(boardNow(), -1, { name, expr }), `Parameter ${name} angelegt – in jedem Maß als Formel nutzbar.`)) { ins[0].value = ''; ins[1].value = ''; ins[0].focus() }
  }
  const enterBlur = (e: React.KeyboardEvent<HTMLInputElement>) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur() }
  const dims = sk.constraints.filter(isDim)
  const look = useMemo(() => lookupFor(boardNow(), sk), [board, sk])
  const paramPanel = (
    <div data-help="sketch-params">
      <table className="ptable"><tbody>
        {params.map((p, i) => <tr key={i + '|' + p.name + '|' + p.expr}>
          <td><input defaultValue={p.name} onBlur={onParamBlur(i)} onKeyDown={enterBlur} /></td>
          <td><input defaultValue={p.expr} onBlur={onParamBlur(i)} onKeyDown={enterBlur} /></td>
          <td className="pv" title={pv.errors.get(p.name)}>{pv.errors.has(p.name) ? '⚠' : nf(pv.values.get(p.name) ?? 0)}</td>
          <td><button className="px" title="Parameter löschen" onClick={() => commitBoard(deleteParam(boardNow(), i))}>×</button></td>
        </tr>)}
        <tr className="pnew">
          <td><input placeholder="Name" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') (e.currentTarget.closest('tr')!.querySelectorAll('input')[1] as HTMLInputElement).focus() }} /></td>
          <td><input placeholder="Wert / Formel" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') addParam(e.currentTarget) }} /></td>
          <td />
          <td><button className="px" title="Parameter anlegen" onClick={e => addParam(e.currentTarget)}>+</button></td>
        </tr>
      </tbody></table>
      {dims.length > 0 && <details className="pdims"><summary>Maße dieser Skizze ({dims.length})</summary>
        <table className="ptable"><tbody>
          {dims.map(c => <tr key={c.id + '|' + (c.expr ?? '') + '|' + c.v} className={sel.cons.includes(c.id) ? 'on' : ''} onClick={() => { setSel({ ...noSel, cons: [c.id] }); o.requestDraw() }}>
            <td className="pn">{dimName(c)}</td>
            <td><input defaultValue={editText(sk, c)} disabled={c.driven} onKeyDown={enterBlur} onBlur={e => { if (e.currentTarget.value !== editText(sk, c)) commitBoard(setDimInput(boardNow(), layer, c.id, e.currentTarget.value)) }} /></td>
            <td className="pv">{c.expr && !c.driven ? nf(look(dimName(c)) ?? 0) : ''}</td>
            <td />
          </tr>)}
        </tbody></table>
      </details>}
    </div>
  )
  const panel = (
    <>
      <h3 data-help="sketch">Skizze auf {SKETCH_LAYERS[layer] ?? layer}</h3>
      <div className={st.dof === 0 && mine ? 'hint ok' : 'hint'} data-help="sketch-constraints">{!mine ? 'Noch leer – zeichnen oder Umriss übernehmen.' : st.dof === 0 ? '✓ Vollständig bestimmt (weiß). Alles ist durch Abhängigkeiten und Maße festgelegt.' : `${st.dof} Freiheitsgrad${st.dof === 1 ? '' : 'e'} offen – blaue Elemente lassen sich noch verschieben.`}</div>
      <div className="sktools" data-help="sketch">
        {btn('select', 'Auswählen', 'Auswählen, Punkte und Linien ziehen (S)')}
        {btn('line', 'Linie', 'Linienzug: Klick setzt Punkte, Klick auf den Anfang schließt, Doppelklick/Enter beendet (L)')}
        {btn('rect', 'Rechteck', 'Rechteck über zwei Ecken (R)')}
        {btn('rectC', 'Rechteck Mitte', 'Rechteck um einen Mittelpunkt')}
        {btn('circle', 'Kreis', 'Kreis: Mittelpunkt, dann Rand – Durchmesser direkt eintippen (C)')}
        {btn('arc', 'Bogen', 'Bogen durch drei Punkte: Anfang, Ende, Punkt auf dem Bogen (A)')}
        {btn('point', 'Punkt', 'Einzelner Skizzenpunkt')}
        {btn('fillet', 'Abrunden', 'Ecke zweier Linien mit Radius abrunden')}
      </div>
      <div className="sktools" data-help="sketch-modify">
        {btn('trim', 'Stutzen', 'Stück zwischen zwei Schnittpunkten entfernen – rot zeigt, was wegfällt (K)')}
        {btn('extend', 'Dehnen', 'Linie bis zur nächsten Kante verlängern (E)')}
        {btn('offset', 'Versatz', 'Kontur im Abstand parallel kopieren, z. B. Fräsrand (O)')}
        {btn('mirror', 'Spiegeln', 'Elemente an einer Linie spiegeln – bleibt symmetrisch (M)')}
        {btn('rpattern', 'Rechteckmuster', 'Elemente in Reihen und Spalten vervielfältigen')}
        {btn('cpattern', 'Kreismuster', 'Elemente rund um einen Mittelpunkt vervielfältigen')}
      </div>
      {tool === 'offset' && <label className="field" data-help="sketch-modify"><span>Abstand</span><span className="pair"><input type="number" step={0.1} value={offD} onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n !== 0) setOffD(n) }} /><em>mm</em></span></label>}
      {tool === 'offset' && <div className="hint">Positiv = nach außen, negativ = nach innen. Danach ändert ein Doppelklick auf das Versatzmaß die ganze Kontur.</div>}
      {GROUP_TOOLS.includes(tool) && <div className="hint" data-help="sketch-modify">{phase === 'objs' ? `${objs.length} Element${objs.length === 1 ? '' : 'e'} gewählt.` : tool === 'mirror' ? `${objs.length} gewählt – jetzt die Spiegelachse anklicken.` : `${objs.length} gewählt – jetzt den Mittelpunkt anklicken.`}</div>}
      {tool === 'rpattern' && <div className="patgrid" data-help="sketch-modify">
        <span>Anzahl</span><input type="number" min={1} max={20} value={pat.nx} onChange={e => setPat({ ...pat, nx: Math.max(1, parseInt(e.target.value) || 1) })} /><em>×</em><input type="number" min={1} max={20} value={pat.ny} onChange={e => setPat({ ...pat, ny: Math.max(1, parseInt(e.target.value) || 1) })} />
        <span>Abstand</span><input type="number" step={0.5} value={pat.dx} onChange={e => setPat({ ...pat, dx: parseFloat(e.target.value) || 0 })} /><em>/</em><input type="number" step={0.5} value={pat.dy} onChange={e => setPat({ ...pat, dy: parseFloat(e.target.value) || 0 })} />
      </div>}
      {tool === 'cpattern' && <div className="patgrid" data-help="sketch-modify">
        <span>Anzahl</span><input type="number" min={2} max={100} value={pat.n} onChange={e => setPat({ ...pat, n: Math.max(2, parseInt(e.target.value) || 2) })} /><em>über</em><input type="number" step={15} value={pat.ang} onChange={e => setPat({ ...pat, ang: parseFloat(e.target.value) || 360 })} />
      </div>}
      {GROUP_TOOLS.includes(tool) && phase === 'objs' && <div className="row"><button className="wide primary" disabled={!objs.length} onClick={nextPhase}>{tool === 'mirror' ? 'Weiter: Achse wählen' : tool === 'cpattern' ? 'Weiter: Mittelpunkt wählen' : 'Muster anlegen'}</button></div>}
      {tool === 'fillet' && <label className="field"><span>Radius</span><span className="pair"><input type="number" min={0.05} step={0.5} value={filletR} onChange={e => { const n = parseFloat(e.target.value); if (n > 0) setFilletR(n) }} /><em>mm</em></span></label>}
      <div className="sktools" data-help="sketch-dims"><button className={tool === 'dim' ? 'on wide' : 'wide'} title="Bemaßen wie im CAD: Linie, zwei Punkte, Punkt–Linie, zwei Linien (Winkel), Kreis/Bogen (R/Ø) (D)" onClick={() => setTool('dim')}>Bemaßung (D)</button></div>
      {selDim?.t === 'radius' && <div className="row"><button onClick={() => toggleRD(selDim.id)}>{selDim.show === 'd' ? 'Als Radius R zeigen' : 'Als Durchmesser Ø zeigen'}</button></div>}
      {selDim && isDim(selDim) && <div className="row"><button onClick={() => setEdit({ id: selDim.id, text: editText(sk, selDim) })}>Maß ändern …</button><button onClick={() => save({ ...sk, constraints: sk.constraints.map(c => c.id === selDim.id ? switchDriven(sk, selDim) : c) })} title="Getriebene Maße zeigen nur an, festlegende Maße bestimmen die Geometrie">{selDim.driven ? 'Festlegend machen' : 'Nur anzeigen (getrieben)'}</button></div>}
      <h3 data-help="sketch-constraints">Abhängigkeiten</h3>
      <div className="skcons" data-help="sketch-constraints">{CONS_TOOLS.map(c => <button key={c.t} className={tool === c.t ? 'on' : ''} title={c.title} onClick={() => pickCons(c.t)}><b>{c.sym}</b>{c.label}</button>)}</div>
      <label className="check line"><input type="checkbox" checked={showCons} onChange={e => { setShowCons(e.target.checked); o.requestDraw() }} />Abhängigkeiten anzeigen</label>
      <div className="row">
        <button disabled={!sel.ents.length} onClick={construction} title="Gewählte Elemente zu Konstruktionslinien (gestrichelt, zählen nicht zur Kontur) (X)">Konstruktion (X)</button>
        <button disabled={!sel.pts.length && !sel.ents.length && !sel.cons.length} onClick={del} title="Auswahl löschen (Entf)">Löschen</button>
      </div>
      <h3 data-help="sketch-params">Parameter</h3>
      {paramPanel}
      <h3 data-help="sketch-features">Auf die Platine</h3>
      {featPanel}
      <h3 data-help="sketch-project">Platine</h3>
      <div className="row"><button className="wide" title="Umriss, Ausschnitte und Bohrungen als feste Bezugsgeometrie (lila) – Bögen mit Mittelpunkt" onClick={() => { const r = projectBoard(sk, board); save(r.sketch); o.setMsg(`${r.count} Elemente projiziert (lila, fest). Daran lässt sich bemaßen und fangen.`) }}>Umriss und Bohrungen projizieren</button></div>
      {isOutline && <div className="row"><button className="wide" title="Den heutigen Umriss als bearbeitbare Skizze übernehmen – mit waagerecht/senkrecht und Tangenten" onClick={() => { const base = remove(sk, { ents: sk.entities.filter(e => !e.proj).map(e => e.id) }); save(outlineToSketch(board, base)); o.setMsg('Umriss übernommen. Jetzt bemaßen – weiß = vollständig bestimmt.') }}>Umriss in Skizze übernehmen</button></div>}
      {!isOutline && <label className="field"><span>Linienbreite</span><span className="pair"><input type="number" min={0.1} step={0.05} value={silkW} onChange={e => { const n = parseFloat(e.target.value); if (n >= 0.1) setSilkW(n) }} /><em>mm</em></span></label>}
      {pr.why && mine > 0 && isOutline && <div className="advice">{pr.why} Gelb markierte Enden schließen (Koinzident).</div>}
      <div className="row"><button className="wide primary" disabled={!mine} onClick={finish} title={isOutline ? 'Größte geschlossene Kontur wird der Platinenumriss, Konturen darin Ausschnitte' : 'Linien, Bögen und Kreise auf diese Lage übernehmen'}>{isOutline ? 'Skizze als Umriss übernehmen' : `Auf ${SKETCH_LAYERS[layer] ?? layer} übernehmen`}</button></div>
      <div className="hint">Blau = noch beweglich, weiß = vollständig bestimmt, lila = projiziert, orange gestrichelt = Konstruktion. Doppelklick auf ein Maß ändert es, Rechtsklick auf ein Radiusmaß schaltet R/Ø. Rechte Maustaste ins Leere bricht ab, Esc wechselt zur Auswahl.</div>
    </>
  )
  const hint = tool === 'line' ? (chain.current ? 'Linie: nächsten Punkt klicken. Nahe waagerecht/senkrecht rastet ein (H/V). Klick auf den Anfang schließt, Doppelklick oder Enter beendet.' : 'Linie: Anfangspunkt klicken. Gelb = fängt einen Punkt, hellblau = auf Linie/Kreis.')
    : tool === 'rect' ? (pend.length ? 'Zweite Ecke klicken.' : 'Erste Ecke klicken.') : tool === 'rectC' ? (pend.length ? 'Ecke klicken.' : 'Mittelpunkt klicken.')
      : tool === 'circle' ? (pend.length ? 'Rand klicken – danach Durchmesser eintippen.' : 'Mittelpunkt klicken (auch auf einen Punkt, z. B. eine projizierte Bohrung).')
        : tool === 'arc' ? ['Anfangspunkt des Bogens klicken.', 'Endpunkt klicken.', 'Punkt auf dem Bogen klicken.'][pend.length]
          : tool === 'trim' ? 'Stutzen: auf das Stück klicken, das weg soll (rot). Ohne Schnittpunkt verschwindet das ganze Element.'
          : tool === 'extend' ? 'Dehnen: Linie nahe dem Ende anklicken – sie wächst bis zur nächsten Kante.'
          : tool === 'offset' ? `Versatz ${nf(offD)} mm: Kontur anklicken (der ganze zusammenhängende Zug wird versetzt) – oder vorher Elemente wählen.`
          : GROUP_TOOLS.includes(tool) && phase === 'objs' ? 'Elemente anklicken (nochmal = abwählen), dann Enter oder den Knopf rechts.'
          : tool === 'mirror' ? 'Spiegelachse anklicken (Linie).' : tool === 'cpattern' ? 'Mittelpunkt des Musters anklicken (Punkt oder Kreis).'
          : tool === 'fillet' ? `Abrunden mit R ${nf(filletR)} mm: Eckpunkt zweier Linien anklicken.`
            : tool === 'dim' ? (picks.length ? 'Weiteres Element wählen oder ins Leere klicken, um die Maßzahl zu setzen.' : 'Bemaßen: Linie, Punkt, Kreis oder Bogen anklicken.')
              : tool === 'select' ? 'Auswählen (Umschalt = mehrere), Punkte und Linien ziehen. Entf löscht, X = Konstruktion. Doppelklick auf ein Maß ändert es.'
                : `${CONS_TOOLS.find(c => c.t === tool)?.title ?? ''} – Elemente nacheinander anklicken.`
  const overlay = edit ? (() => {
    const c = sk.constraints.find(k => k.id === edit.id); if (!c || !isDim(c) || !o.canvas.current) return null
    const p = toScreen(c.off)
    return <><span className="skname" style={{ left: p.x - 45, top: p.y - 31 }}>{dimName(c)} =</span><input className="skedit" title="Zahl oder Formel mit Parametern, z. B. breite/2 - rand" ref={el => { if (el && focused.current !== edit.id) { focused.current = edit.id; grabFocus(el) } }} value={edit.text} style={{ left: p.x - 45, top: p.y - 13 }}
      onChange={e => setEdit({ ...edit, text: e.target.value })} 
      onKeyDown={e => { if (e.key === 'Enter') commitEdit(edit.text); else if (e.key === 'Escape') setEdit(null); e.stopPropagation() }} /></>
  })() : null
  return { sk, tool, setTool, draw, down, move, up, dbl, context, key, panel, hint, overlay, dragging: () => !!dragS.current }
}
