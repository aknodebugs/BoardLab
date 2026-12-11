import { useEffect, useMemo, useRef, useState } from 'react'
import { isFiducial, type Board, type Footprint, type Vec2 } from '@core/model'
import { refillZones } from '@core/edit/pour'
import type { LibSymbol } from '@core/library/kicadLib'
import { loadFootprint, loadSymbol } from './partSource'
import { BLOCKS, blockById, blockPorts, blockSymbols, insertBlock } from '@core/schematic/blocks'
import {
  addLabel, addPower, addSymbol, addWires, buildNetlist, emptySchematic, isPowerDef, mirrorSymbol, moveItems, partProps, patchSymbol, pickSchAt, pinEnd, powerDef,
  removeSchItems, renameSymbol, rotateSymbol, sameSchPick, SCH_GRID, snapGrid, snapSch, symbolBox, symbolPins, toggleNc, toSheet, unitName, unitPins, unitShapes,
  type Schematic, type SchPick, type SchSymbol
} from '@core/schematic/schematic'
import { applyRenumber, renumberPlan } from '@core/schematic/annotate'
import { isRectBoard, setBoardRect } from '@core/schematic/toBoard'
import { applyEco, ecoPlan, type EcoChange, type EcoDir, type EcoPlan } from '@core/schematic/eco'
import { connectByText, duplicate, picksInBox, pinDirAt, routeWire, schematicLint, wireEnd } from '@core/schematic/connect'
import { applyFieldEdits, planFieldEdits, type FieldKey } from '@core/schematic/fields'
import { lcscOf } from '@core/export/jlc'
import { FieldTable, type FieldFilter } from './fieldTable'
import { fmt } from './util'
import { removeWaiver, splitWaived } from '@core/review/waivers'
import { ercWaivable } from '@core/review/waiverReport'
import { WaiveButton } from './waiverUi'
import { P } from './palette'
import { boardOnlyRefs } from '@core/edit/edit'

type Tool = 'select' | 'wire' | 'label' | 'power' | 'nc'
/** Bauteil aus der Bibliothek, das am Mauszeiger hängt. */
export interface PlacingSymbol { id: string; def: LibSymbol; footprint: string }

const EMPTY = emptySchematic()
/** KiCad schreibt invertierte Signale als ~{RST}; hier kurz als /RST. */
const pinLabel = (n: string) => n.replace(/~\{([^}]*)\}/g, '/$1')
/** Textfeld, das erst beim Verlassen oder mit Enter übernimmt – ein Schritt im Rückgängig-Verlauf statt einer je Taste. */
function Commit({ value, onCommit, placeholder }: { value: string; onCommit(v: string): void; placeholder?: string }) {
  return <input key={value} defaultValue={value} placeholder={placeholder} onBlur={e => { if (e.target.value !== value) onCommit(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}

/** Schaltplan-Editor: Bauteile setzen, verdrahten, benennen – die Netzliste geht von hier auf die Platine. */
export function SchematicEditor({ board, onChange, undo, redo, canUndo, canRedo, onSave, onSaveAs, savePath, placing, onPlaced, openLibrary, pickFootprint, goLayout, probe, onProbe }: {
  /** „Speichern unter …" (Knopf nur, wenn gesetzt) und die Datei, in die „Projekt speichern" schreibt (für den Tooltip) */
  onSaveAs?: () => void; savePath?: string | null
  /** Bauteil, das aus dem Layout heraus gezeigt werden soll, und Rückmeldung für den Sprung ins Layout. */
  probe?: string; onProbe?(ref: string): void
  board: Board; onChange(b: Board): void; undo(): void; redo(): void; canUndo: boolean; canRedo: boolean; onSave(): void
  placing: PlacingSymbol | null; onPlaced(): void; openLibrary(): void
  /** Bibliothek öffnen, um dem Bauteil mit diesem Bezeichner einen Footprint zu geben. */
  pickFootprint(ref: string): void; goLayout(): void
}) {
  const sch = board.schematic ?? EMPTY
  const setSch = (s: Schematic) => { if (s !== sch) onChange({ ...board, schematic: s }) }
  const canvas = useRef<HTMLCanvasElement>(null), coords = useRef<HTMLSpanElement>(null)
  const view = useRef({ x: 60, y: 40, s: 8 })
  const [tool, setTool] = useState<Tool>('select')
  const [sel, setSel] = useState<SchPick[]>([])
  const [wire, setWire] = useState<Vec2 | null>(null)
  const [vFirst, setVFirst] = useState(false)
  const [labelText, setLabelText] = useState('')
  const [powerName, setPowerName] = useState('GND')
  const [ghostRot, setGhostRot] = useState(0)
  const [ghostMirror, setGhostMirror] = useState(false)
  const [multi, setMulti] = useState<{ ref: string; unit: number } | null>(null)
  const [hotNet, setHotNet] = useState(-1)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    if (!probe) return
    const ref = probe.split('\u0000')[0]
    const i = sch.symbols.findIndex(y => y.ref === ref)
    if (i < 0 || (sel.length === 1 && sel[0].k === 'sym' && sch.symbols[sel[0].i]?.ref === ref)) return
    setSel([{ k: 'sym', i }]); const at = sch.symbols[i].at
    const t = setTimeout(() => { view.current = { ...view.current, x: at.x, y: at.y, s: Math.max(view.current.s, 12) }; drawRef.current() }, 30)
    return () => clearTimeout(t)
  }, [probe]) // eslint-disable-line react-hooks/exhaustive-deps
  const [eco, setEco] = useState<{ plan: EcoPlan; fps: Map<string, Footprint>; choice: Record<string, boolean>; dir: Record<string, EcoDir> } | null>(null)
  const [ecoDone, setEcoDone] = useState<{ text: string; notes: string[] } | null>(null)
  /** Bauteiltabelle (offen mit Vorauswahl) und ihre Ergebniszeile */
  const [fieldDlg, setFieldDlg] = useState<{ select?: string[]; focus?: FieldKey; filter?: FieldFilter } | null>(null)
  const [fieldDone, setFieldDone] = useState('')
  /** Ein Feld für alle Teile eines Bauteils setzen – Schaltplan und Platine in einem Schritt */
  const setFields = (refs: string[], field: FieldKey, value: string | boolean) => {
    const p = planFieldEdits(board, [{ refs, field, value }])
    if (p.invalid.length) { setMsg(p.invalid[0].why); return }
    const r = applyFieldEdits(board, p, new Map())
    if (r.board !== board) onChange(r.board)
  }
  /** Vorschau „Neu nummerieren": Reihenfolge, solange das Kästchen offen ist */
  const [renum, setRenum] = useState<'rows' | 'columns' | null>(null)
  const renumPlan = useMemo(() => renumberPlan(sch, { order: renum ?? 'rows' }), [sch, renum])
  const [blk, setBlk] = useState<{ id: string; names: Record<string, string>; info: string; err: boolean } | null>(null)
  const [blkBusy, setBlkBusy] = useState(false)
  const blkDef = blk ? blockById(blk.id) : undefined
  /** Baustein einsetzen: Symbole laden, unter den vorhandenen Schaltplan setzen und dorthin springen. */
  const putBlock = async () => {
    if (!blk || !blkDef) return
    setBlkBusy(true)
    try {
      const defs = new Map<string, LibSymbol>()
      for (const id of blockSymbols(blkDef)) defs.set(id, await loadSymbol(id))
      const r = insertBlock(sch, blkDef, defs, blk.names)
      setSch(r.sch)
      setSel(r.sch.symbols.map((_, i) => ({ k: 'sym' as const, i })).filter(p => p.i >= sch.symbols.length && Object.values(r.refs).includes(r.sch.symbols[p.i].ref)))
      view.current = { ...view.current, x: (r.box[0] + r.box[2]) / 2, y: (r.box[1] + r.box[3]) / 2 }
      setBlk({ ...blk, err: false, info: `Eingesetzt: ${Object.values(r.refs).join(', ')}. Mit „Mit der Platine abgleichen" landen die Bauteile als Gruppe neben der Platine.` })
    } catch (e) { setBlk({ ...blk, err: true, info: (e as Error).message }) }
    finally { setBlkBusy(false) }
  }
  const [busy, setBusy] = useState(false)
  const hover = useRef<Vec2 | null>(null)
  const ptr = useRef<{ mode: 'pan' | 'drag' | 'press' | 'box' | 'pin'; sx: number; sy: number; moved: boolean; d: Vec2; empty: boolean; a?: Vec2; add?: boolean } | null>(null)
  const [cText, setCText] = useState('')
  const [cRes, setCRes] = useState<{ done: string[]; errors: string[] } | null>(null)
  const [dupN, setDupN] = useState(3)
  const [dupDir, setDupDir] = useState<'right' | 'down'>('right')

  const nl = useMemo(() => buildNetlist(sch), [sch])
  /** Prüfungen beim Zeichnen: Netzliste (Kurzschlüsse, offene Pins …) plus Regeln, die typische Anfängerfehler finden. */
  const rawIssues = useMemo(() => [...nl.issues, ...schematicLint(sch, nl)], [sch, nl])
  /** Warnungen mit Freigabe (Board.waivers) zählen nicht mehr, bleiben aber unten sichtbar */
  const { open: issues, waived: ercWaived } = useMemo(() => splitWaived(rawIssues, board.waivers, ercWaivable), [rawIssues, board.waivers])
  /** Freies Pin-Ende eines Bauteils (keine Versorgungssymbole) unter dem Mauszeiger. */
  const pinEndAt = (p: Vec2): Vec2 | null => {
    const tol = 5 / view.current.s
    let best: Vec2 | null = null, bd = Infinity
    for (const y of sch.symbols) {
      if (isPowerDef(sch.defs[y.def])) continue
      for (const q of symbolPins(sch, y)) { if (q.pin.hidden) continue; const d = Math.hypot(q.at.x - p.x, q.at.y - p.y); if (d <= tol && d < bd) { bd = d; best = q.at } }
    }
    return best
  }
  /** Draht beginnt an einem Pin: erstes Stück in Richtung des Pins, damit er nicht über das Bauteil läuft. */
  const startWire = (at: Vec2) => { setWire(at); const d = pinDirAt(sch, at); fromPin.current = d ? at : null; if (d) setVFirst(d.y !== 0) }
  const fromPin = useRef<Vec2 | null>(null)
  /** Weg von einem Pin zu einem Ziel (Pin, Drahtende, Draht): automatisch um Bauteile und fremde Pins herum. */
  const wirePath = (from: Vec2, t: { at: Vec2; hit: unknown }): Vec2[] => {
    const fp = fromPin.current
    if (t.hit && fp && fp.x === from.x && fp.y === from.y) { const r = routeWire(sch, wireEnd(sch, from), wireEnd(sch, t.at)); if (r) return r }
    return [from, corner(from, t.at), t.at]
  }
  const valid = (p: SchPick) => p.i < (p.k === 'sym' ? sch.symbols : p.k === 'wire' ? sch.wires : p.k === 'label' ? sch.labels : sch.nc).length
  const picks = sel.filter(valid)
  /** Punkte, an denen sich mindestens drei Enden treffen oder ein Ende mitten auf einem Draht liegt. */
  const dots = useMemo(() => {
    const n = new Map<string, { at: Vec2; n: number }>()
    const k = (p: Vec2) => Math.round(p.x * 100) + ':' + Math.round(p.y * 100)
    const add = (p: Vec2) => { const e = n.get(k(p)); if (e) e.n++; else n.set(k(p), { at: p, n: 1 }) }
    for (const w of sch.wires) { add(w.a); add(w.b) }
    for (const y of sch.symbols) for (const p of symbolPins(sch, y)) if (n.has(k(p.at))) add(p.at)
    const out: Vec2[] = []
    for (const e of n.values()) {
      const mid = sch.wires.some(w => k(w.a) !== k(e.at) && k(w.b) !== k(e.at) && Math.abs((w.b.x - w.a.x) * (e.at.y - w.a.y) - (w.b.y - w.a.y) * (e.at.x - w.a.x)) < 1e-3
        && e.at.x >= Math.min(w.a.x, w.b.x) - 1e-3 && e.at.x <= Math.max(w.a.x, w.b.x) + 1e-3 && e.at.y >= Math.min(w.a.y, w.b.y) - 1e-3 && e.at.y <= Math.max(w.a.y, w.b.y) + 1e-3)
      if (e.n >= 3 || mid) out.push(e.at)
    }
    return out
  }, [sch])

  const toWorld = (e: { clientX: number; clientY: number }): Vec2 => {
    const c = canvas.current!, r = c.getBoundingClientRect(), v = view.current
    return { x: (e.clientX - r.left - r.width / 2) / v.s + v.x, y: (e.clientY - r.top - r.height / 2) / v.s + v.y }
  }
  const target = (p: Vec2) => { const h = snapSch(sch, p, 7 / view.current.s); return { at: h ? h.at : snapGrid(p), hit: h } }
  const corner = (a: Vec2, b: Vec2): Vec2 => vFirst ? { x: a.x, y: b.y } : { x: b.x, y: a.y }
  const extent = () => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const grow = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    for (const y of sch.symbols) { const b = symbolBox(sch, y); grow(b[0], b[1]); grow(b[2], b[3]) }
    for (const w of sch.wires) { grow(w.a.x, w.a.y); grow(w.b.x, w.b.y) }
    for (const l of sch.labels) grow(l.at.x, l.at.y)
    for (const b of sch.sheets ?? []) { grow(b.x0, b.y0); grow(b.x1, b.y1) }
    return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null
  }
  const fit = () => {
    const c = canvas.current; if (!c) return
    const e = extent()
    if (!e) view.current = { x: 60, y: 40, s: 8 }
    else view.current = { x: (e.x0 + e.x1) / 2, y: (e.y0 + e.y1) / 2, s: Math.max(2, Math.min(22, c.clientWidth / (e.x1 - e.x0 + 30), c.clientHeight / (e.y1 - e.y0 + 30))) }
    requestDraw()
  }
  const focus = (p: Vec2) => { view.current = { ...view.current, x: p.x, y: p.y, s: Math.max(view.current.s, 12) }; requestDraw() }

  const draw = () => {
    const S = P.sch, BG = P.bg, BODY = S.body, PIN = S.pin, WIRE = S.wire, LABEL = S.label, HOT = P.hi
    const c = canvas.current; if (!c) return
    const ctx = c.getContext('2d')!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
    const v = view.current, px = 1 / v.s
    const world = () => ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * (W / 2 - v.x * v.s), dpr * (H / 2 - v.y * v.s))
    const scr = (p: Vec2) => ({ x: (p.x - v.x) * v.s + W / 2, y: (p.y - v.y) * v.s + H / 2 })
    /** Text in Bildschirmkoordinaten; size in mm. up = um 90° gedreht (von unten nach oben zu lesen). */
    const text = (t: string, at: Vec2, size: number, color: string, align: CanvasTextAlign = 'left', base: CanvasTextBaseline = 'middle', up = false) => {
      const h = size * v.s
      if (h < 5 || !t) return
      const p = scr(at)
      if (p.x < -200 || p.y < -200 || p.x > W + 200 || p.y > H + 200) return
      ctx.save(); ctx.setTransform(dpr, 0, 0, dpr, dpr * p.x, dpr * p.y); if (up) ctx.rotate(-Math.PI / 2)
      ctx.font = `${h}px system-ui, sans-serif`; ctx.textAlign = align; ctx.textBaseline = base; ctx.fillStyle = color; ctx.fillText(t, 0, 0); ctx.restore()
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H)
    world()
    const g = SCH_GRID * 2
    if (g * v.s >= 10) {
      const x0 = Math.ceil((v.x - W / 2 * px) / g), x1 = Math.floor((v.x + W / 2 * px) / g), y0 = Math.ceil((v.y - H / 2 * px) / g), y1 = Math.floor((v.y + H / 2 * px) / g)
      ctx.fillStyle = S.fieldFill
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ctx.fillRect(x * g - px, y * g - px, 2 * px, 2 * px)
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'

    const drawSymbol = (y: SchSymbol, def: LibSymbol, col: string, alpha = 1, labels = true) => {
      const T = (p: Vec2) => toSheet(y, p)
      ctx.globalAlpha = alpha; ctx.strokeStyle = col; ctx.lineWidth = Math.max(0.2, 1.2 * px)
      for (const sh of unitShapes(def, y.unit)) {
        if (sh.t === 'text') { world(); text(sh.text, T(sh.at), sh.size, col, 'center'); world(); ctx.globalAlpha = alpha; continue }
        ctx.beginPath()
        if (sh.t === 'circle') { const cc = T(sh.c); ctx.arc(cc.x, cc.y, sh.r, 0, Math.PI * 2) }
        else {
          const pts = sh.t === 'rect' ? [sh.a, { x: sh.b.x, y: sh.a.y }, sh.b, { x: sh.a.x, y: sh.b.y }, sh.a] : sh.pts
          pts.forEach((p, i) => { const q = T(p); if (i) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y) })
        }
        if (sh.fill === 'background') { ctx.fillStyle = col + '22'; ctx.fill() } else if (sh.fill === 'outline') { ctx.fillStyle = col; ctx.fill() }
        ctx.stroke()
      }
      const power = isPowerDef(def)
      for (const p of unitPins(def, y.unit)) {
        if (p.hidden && !power) continue
        const a = T(p.at), e = T(pinEnd(p))
        ctx.strokeStyle = power ? col : PIN; ctx.lineWidth = Math.max(0.18, px); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(e.x, e.y); ctx.stroke()
        if (power || !labels) continue
        const dx = Math.sign(Math.round((e.x - a.x) * 100)), dy = Math.sign(Math.round((e.y - a.y) * 100)), vert = dx === 0 && dy !== 0
        if (p.name && p.name !== '~' && !def.hideNames) text(pinLabel(p.name), { x: e.x + dx * 0.5, y: e.y + dy * 0.5 }, 1.05, S.pinName, vert ? (dy < 0 ? 'left' : 'right') : dx >= 0 ? 'left' : 'right', 'middle', vert)
        if (!def.hideNumbers) text(p.num, { x: (a.x + e.x) / 2 - (vert ? 0.25 : 0), y: (a.y + e.y) / 2 - (vert ? 0 : 0.25) }, 0.9, S.pinNum, 'center', 'bottom', vert)
        world(); ctx.globalAlpha = alpha
      }
      if (power) { const below = def.name === 'GND'; text(y.value, T({ x: 0, y: below ? -3.4 : 2.9 }), 1.2, col, 'center') }
      world(); ctx.globalAlpha = 1
    }

    // Blätter eines importierten mehrseitigen Schaltplans: Rahmen und Name; freie Texte aus dem Import
    for (const b of sch.sheets ?? []) {
      ctx.strokeStyle = S.dim; ctx.globalAlpha = 0.5; ctx.lineWidth = Math.max(0.15, px); ctx.setLineDash([2, 1.2])
      ctx.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); ctx.setLineDash([]); ctx.globalAlpha = 1
      text(b.name, { x: b.x0 + 1, y: b.y0 - 1.2 }, 3, S.ref, 'left', 'bottom'); world()
    }
    for (const n of sch.notes ?? []) { text(n.text, n.at, n.size, S.dim, 'left', 'bottom'); world() }
    // Drähte
    sch.wires.forEach((w, i) => {
      const hot = hotNet >= 0 && nl.wireNet[i] === hotNet
      ctx.strokeStyle = hot ? HOT : nl.wireNet[i] < 0 ? S.wireOpen : WIRE; ctx.lineWidth = Math.max(0.22, (hot ? 2.2 : 1.4) * px)
      ctx.beginPath(); ctx.moveTo(w.a.x, w.a.y); ctx.lineTo(w.b.x, w.b.y); ctx.stroke()
    })
    ctx.fillStyle = WIRE
    for (const d of dots) { ctx.beginPath(); ctx.arc(d.x, d.y, Math.max(0.42, 2.5 * px), 0, Math.PI * 2); ctx.fill() }
    // Symbole
    const drag = ptr.current?.mode === 'drag' && ptr.current.moved ? ptr.current : null
    const dragged = drag ? moveItems(sch, picks, snapGrid(drag.d)) : null
    sch.symbols.forEach((y, i) => {
      const def = sch.defs[y.def]; if (!def) return
      const chosen = picks.some(p => p.k === 'sym' && p.i === i)
      const hot = hotNet >= 0 && nl.nets[hotNet]?.pins.some(p => p.sym === i)
      const pale = !!y.dnp // nicht bestücken: blass, mit Zusatz unter dem Wert
      drawSymbol(dragged && chosen ? dragged.symbols[i] : y, def, isPowerDef(def) ? (hot ? HOT : S.power) : BODY, (dragged && chosen ? 0.6 : 1) * (pale ? 0.45 : 1))
      if (isPowerDef(def)) return
      const yy = dragged && chosen ? dragged.symbols[i] : y, [x0, y0, x1, y1] = symbolBox(sch, yy)
      const name = y.ref + (def.units > 1 ? unitName(y.unit) : '')
      // Stehende Zweipole (Anschlüsse oben und unten): Beschriftung daneben, sonst darüber und darunter
      if (pale) ctx.globalAlpha = 0.45
      if (def.pins.length <= 2 && y1 - y0 > x1 - x0) {
        text(name, { x: x1 + 0.2, y: (y0 + y1) / 2 - 0.9 }, 1.3, S.ref, 'left', 'middle')
        text(y.value, { x: x1 + 0.2, y: (y0 + y1) / 2 + 0.9 }, 1.15, S.value, 'left', 'middle')
        if (pale) { ctx.globalAlpha = 0.85; text('nicht bestückt', { x: x1 + 0.2, y: (y0 + y1) / 2 + 2.5 }, 1, S.value, 'left', 'middle') }
      } else {
        text(name, { x: x0 + 0.3, y: y0 - 0.2 }, 1.3, S.ref, 'left', 'bottom')
        text(y.value, { x: x0 + 0.3, y: y1 + 0.2 }, 1.15, S.value, 'left', 'top')
        if (pale) { ctx.globalAlpha = 0.85; text('nicht bestückt', { x: x0 + 0.3, y: y1 + 1.7 }, 1, S.value, 'left', 'top') }
      }
      ctx.globalAlpha = 1
      world()
    })
    // offene Pin-Enden
    ctx.strokeStyle = PIN; ctx.lineWidth = Math.max(0.1, px)
    for (const y of sch.symbols) { if (isPowerDef(sch.defs[y.def])) continue; for (const p of symbolPins(sch, y)) { if (p.pin.hidden || nl.pinNet.get(y.ref + ':' + p.pin.num)) continue; ctx.beginPath(); ctx.arc(p.at.x, p.at.y, 0.32, 0, Math.PI * 2); ctx.stroke() } }
    // Beschriftungen
    sch.labels.forEach((l, i) => {
      const hot = hotNet >= 0 && nl.nets[hotNet]?.name.toUpperCase() === l.text.toUpperCase(), col = hot ? HOT : LABEL
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(l.at.x, l.at.y, Math.max(0.3, 2 * px), 0, Math.PI * 2); ctx.fill()
      text(l.text, { x: l.at.x + 0.4, y: l.at.y - 0.4 }, 1.3, col, 'left', 'bottom'); world()
      if (picks.some(p => p.k === 'label' && p.i === i)) { ctx.strokeStyle = HOT; ctx.lineWidth = px; ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(l.at.x - 0.4, l.at.y - 2.1, l.text.length * 0.85 + 1.4, 2.6); ctx.setLineDash([]) }
    })
    // „Nicht angeschlossen"
    sch.nc.forEach((p, i) => {
      ctx.strokeStyle = picks.some(q => q.k === 'nc' && q.i === i) ? HOT : S.nc; ctx.lineWidth = Math.max(0.16, 1.2 * px)
      ctx.beginPath(); ctx.moveTo(p.x - 0.6, p.y - 0.6); ctx.lineTo(p.x + 0.6, p.y + 0.6); ctx.moveTo(p.x + 0.6, p.y - 0.6); ctx.lineTo(p.x - 0.6, p.y + 0.6); ctx.stroke()
    })
    // Hinweise der Prüfung
    for (const k of nl.issues) if (k.at && k.level === 'error') { ctx.strokeStyle = S.issue; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(k.at.x, k.at.y, Math.max(1.2, 8 * px), 0, Math.PI * 2); ctx.stroke() }
    // Fähnchen: Hinweise der Live-Prüfung direkt am Bauteil (gelb = Hinweis, rot = Fehler); nah dran mit Text
    {
      const seen = new Map<string, number>()
      for (const k of issues) {
        if (!k.at || nl.issues.includes(k)) continue
        const key = Math.round(k.at.x) + ':' + Math.round(k.at.y), n = seen.get(key) ?? 0; seen.set(key, n + 1)
        const q = scr(k.at), r = 7, x = q.x + 10, y = q.y - 12 - n * 18
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        const col = k.level === 'error' ? S.issue : S.issueWarn
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(x - r * 0.7, y + r * 0.7); ctx.stroke()
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); ctx.fill()
        ctx.fillStyle = S.badgeInk; ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('!', x, y + 2)
        if (v.s >= 9) {
          const t = k.text.length > 60 ? k.text.slice(0, 58) + '…' : k.text
          ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'
          const w = ctx.measureText(t).width
          ctx.fillStyle = 'rgba(12,15,20,0.85)'; ctx.fillRect(x + r + 3, y - 7, w + 8, 15)
          ctx.fillStyle = col; ctx.fillText(t, x + r + 7, y + 0.5)
        }
        world()
      }
    }
    // Auswahl
    ctx.strokeStyle = HOT; ctx.lineWidth = 1.2 * px
    for (const p of picks) {
      if (p.k === 'sym') { const [x0, y0, x1, y1] = symbolBox(dragged ?? sch, (dragged ?? sch).symbols[p.i]); ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); ctx.setLineDash([]) }
      else if (p.k === 'wire') { const w = (dragged ?? sch).wires[p.i]; ctx.lineWidth = Math.max(0.3, 2.6 * px); ctx.beginPath(); ctx.moveTo(w.a.x, w.a.y); ctx.lineTo(w.b.x, w.b.y); ctx.stroke(); ctx.lineWidth = 1.2 * px }
    }
    // Vorschau
    const h = hover.current
    if (h && placing) {
      const def = placing.def, unit = multi?.unit ?? 1
      drawSymbol({ def: placing.id, ref: '', value: '', footprint: '', at: snapGrid(h), rot: ghostRot, mirror: ghostMirror, unit }, def, HOT, 0.7, false)
    } else if (h && tool === 'power') {
      drawSymbol({ def: '', ref: '', value: powerName, footprint: '', at: target(h).at, rot: ghostRot, mirror: false, unit: 1 }, powerDef(powerName || 'GND'), HOT, 0.7)
    } else if (h && (tool === 'wire' || wire)) {
      const t = target(h)
      if (wire) { const path = wirePath(wire, t); ctx.strokeStyle = WIRE; ctx.globalAlpha = 0.8; ctx.lineWidth = Math.max(0.22, 1.4 * px); ctx.beginPath(); path.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1 }
      ctx.strokeStyle = t.hit ? HOT : S.target; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
    } else if (h && (tool === 'label' || tool === 'nc')) {
      const t = target(h)
      ctx.strokeStyle = t.hit ? HOT : S.target; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
      if (tool === 'label' && labelText.trim()) { text(labelText.trim(), { x: t.at.x + 0.4, y: t.at.y - 0.4 }, 1.3, HOT, 'left', 'bottom'); world() }
    } else if (h && tool === 'select' && !ptr.current) {
      // freies Pin-Ende unter der Maus: Ring zeigt „hier lässt sich ein Draht ziehen"
      const q = pinEndAt(h)
      if (q) { ctx.strokeStyle = WIRE; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(q.x, q.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
    }
    // Auswahlrahmen
    const pb = ptr.current
    if (pb?.mode === 'box' && pb.a && h && pb.moved) {
      ctx.strokeStyle = S.sel; ctx.fillStyle = S.selFill; ctx.lineWidth = px; ctx.setLineDash([5 * px, 4 * px])
      ctx.fillRect(pb.a.x, pb.a.y, h.x - pb.a.x, h.y - pb.a.y); ctx.strokeRect(pb.a.x, pb.a.y, h.x - pb.a.x, h.y - pb.a.y); ctx.setLineDash([])
    }
  }
  const drawRef = useRef(draw); drawRef.current = draw
  const raf = useRef(0)
  const requestDraw = () => { if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; drawRef.current() }) }
  useEffect(() => { requestDraw() })
  useEffect(() => {
    fit()
    const ro = new ResizeObserver(() => requestDraw()); ro.observe(canvas.current!)
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); raf.current = 0 }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setMulti(null); setGhostRot(0); setGhostMirror(false) }, [placing])
  useEffect(() => { setEco(null) }, [sch, board.footprints]) // eslint-disable-line react-hooks/exhaustive-deps

  // Aktionen
  const pickTool = (t: Tool) => { setTool(t); setWire(null); setMsg(''); setGhostRot(0); if (placing) onPlaced() }
  const del = () => { if (picks.length) { setSch(removeSchItems(sch, picks)); setSel([]) } }
  const rotateSel = () => { let s = sch; for (const p of picks) if (p.k === 'sym') s = rotateSymbol(s, p.i); setSch(s) }
  const mirrorSel = () => { let s = sch; for (const p of picks) if (p.k === 'sym') s = mirrorSymbol(s, p.i); setSch(s) }
  const place = (p: Vec2) => {
    if (!placing) return
    const def = placing.def, unit = multi?.unit ?? 1
    const s = addSymbol(sch, placing.id, def, p, { rot: ghostRot, mirror: ghostMirror, footprint: placing.footprint, unit, ref: multi?.ref, taken: boardOnlyRefs(board) })
    setSch(s)
    const ref = s.symbols[s.symbols.length - 1].ref
    // Mehrteilige Bauteile: die übrigen Teile folgen nacheinander; einteilige lassen sich mehrfach setzen
    setMulti(unit < def.units ? { ref, unit: unit + 1 } : null)
  }
  const wireClick = (p: Vec2) => {
    const t = target(p)
    if (!wire) { startWire(t.at); return }
    setSch(addWires(sch, wirePath(wire, t))); fromPin.current = null
    setWire(t.hit ? null : t.at)
    if (t.hit) setMsg('')
  }
  /** Abgleich vorbereiten: benötigte Footprints laden und die Änderungsliste zeigen. */
  const apply = async () => {
    setBusy(true); setEcoDone(null)
    try {
      const swaps = nl.parts.filter(p => { const f = board.footprints.find(g => g.ref === p.ref); return f && p.footprint && (f.props.FootprintId ?? f.lib).split(':').pop()!.toUpperCase() !== p.footprint.split(':').pop()!.toUpperCase() })
      const need = [...new Set([...nl.parts.filter(p => p.footprint && !board.footprints.some(f => f.ref === p.ref)), ...swaps].map(p => p.footprint))]
      const fps = new Map<string, Footprint>()
      for (const id of need) { const f = sch.footprints?.[id] ?? await loadFootprint(id); if (f) fps.set(id, f) }
      const plan = ecoPlan(board, nl, fps)
      if (!plan.changes.length) { setEco(null); setEcoDone({ text: 'Schaltplan und Platine stimmen überein – nichts zu ändern.', notes: plan.notes }); return }
      // Entfernen ist standardmäßig abgewählt (Bauteile, die nur auf der Platine liegen, sind oft Absicht: Befestigung, Testpunkte)
      setEco({ plan, fps, choice: Object.fromEntries(plan.changes.filter(c => c.kind === 'remove' || (c.kind === 'add' && c.missing)).map(c => [c.id, false])), dir: {} })
    } finally { setBusy(false) }
  }
  const runEco = () => {
    if (!eco) return
    const r = applyEco(board, sch, nl, eco.plan, eco.choice, eco.dir, eco.fps)
    // neue/getauschte Bauteile und Netzwechsel ändern die Pads – Kupferflächen gleich neu füllen
    let nb: Board = { ...r.board, schematic: r.schematic }
    if (r.applied && nb.pours?.length) { try { nb = refillZones(nb).board } catch { /* alte Füllung behalten */ } }
    onChange(nb)
    setEco(null)
    setEcoDone({ text: `${r.applied} Änderung${r.applied === 1 ? '' : 'en'} übernommen${r.placed.length ? `; ${r.placed.length} neue Bauteile liegen rechts neben der Platine` : ''}.`, notes: [...eco.plan.notes, ...r.notes] })
  }
  const ecoText = (c: EcoChange): string => {
    switch (c.kind) {
      case 'add': return `${c.ref} hinzufügen (${c.value}${c.footprint ? ', ' + c.footprint.split(':').pop() : ''})${c.missing ? ' – Footprint fehlt' : ''}`
      case 'remove': return `${c.ref} (${c.value}) von der Platine entfernen – nicht im Schaltplan`
      case 'value': return `${c.ref}: Wert ${c.pcb} ⇄ ${c.sch}`
      case 'footprint': return `${c.ref}: Bauform ${c.pcb.split(':').pop()} ⇄ ${c.sch.split(':').pop()}`
      case 'rename': return `Netz ${c.from} → ${c.to} umbenennen (${c.pads} Pads, Kupfer bleibt angeschlossen)`
      case 'pads': return `${c.pads.slice(0, 4).map(p => `${p.ref}.${p.num}`).join(', ')}${c.pads.length > 4 ? ` +${c.pads.length - 4}` : ''} → ${c.net}${c.copper === 'follows' ? ' (Leiterbahn wandert mit)' : c.copper === 'conflict' ? ' – Leiterbahn hängt noch am alten Netz!' : ''}`
    }
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = e => {
    const el = e.target as HTMLElement
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey
    if (ctrl && k === 'z') { e.preventDefault(); setWire(null); setMsg(''); if (e.shiftKey) redo(); else undo() }
    else if (ctrl && k === 'y') { e.preventDefault(); setWire(null); redo() }
    else if (ctrl && k === 's') { e.preventDefault(); onSave() }
    else if (ctrl) return
    else if (k === 'escape') { if (placing) onPlaced(); else if (wire) setWire(null); else if (picks.length) setSel([]); else if (hotNet >= 0) setHotNet(-1); else pickTool('select') }
    else if (k === 'r' && (placing || tool === 'power')) setGhostRot(r => (r + 90) % 360)
    else if (k === 'x' && placing) setGhostMirror(m => !m)
    else if (k === 'r') rotateSel()
    else if (k === 'x') mirrorSel()
    else if (k === 'delete' || k === 'backspace') del()
    else if (k === 's') pickTool('select')
    else if (k === 'w') pickTool('wire')
    else if (k === 'l') pickTool('label')
    else if (k === 'p') pickTool('power')
    else if (k === 'q') pickTool('nc')
    else if (k === 'b') { e.preventDefault(); openLibrary() } // sonst landet das „b" im Suchfeld der Bibliothek
    else if (k === 'k' || k === '/') setVFirst(d => !d)
    else if (k === 'f') fit()
    else return
    e.preventDefault() // die Taste soll nicht zusätzlich in einem Feld landen, das gerade den Fokus bekommt
    requestDraw()
  }
  useEffect(() => {
    const kd = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', kd)
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = view.current, r = c.getBoundingClientRect(), f = Math.exp(-e.deltaY * 0.0015)
      const mx = e.clientX - r.left - r.width / 2, my = e.clientY - r.top - r.height / 2
      const wx = mx / v.s + v.x, wy = my / v.s + v.y, s = Math.max(1, Math.min(120, v.s * f))
      view.current = { s, x: wx - mx / s, y: wy - my / s }
      requestDraw()
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => { window.removeEventListener('keydown', kd); c.removeEventListener('wheel', wheel) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: React.PointerEvent) => {
    const p = toWorld(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    const base = { sx: e.clientX, sy: e.clientY, moved: false, d: { x: 0, y: 0 }, empty: false }
    if (e.button !== 0) { ptr.current = { ...base, mode: 'pan' }; return }
    if (placing) { place(p); return }
    if (tool === 'wire') { wireClick(p); return }
    if (tool === 'label') { if (!labelText.trim()) { setMsg('Rechts zuerst den Netznamen eintragen.'); return } setMsg(''); setSch(addLabel(sch, target(p).at, labelText)); return }
    if (tool === 'power') { if (!powerName.trim()) { setMsg('Rechts zuerst den Namen der Versorgung eintragen.'); return } setMsg(''); setSch(addPower(sch, powerName, target(p).at, ghostRot)); return }
    if (tool === 'nc') { const t = target(p); if (t.hit?.kind !== 'pin') { setMsg('Die Marke gehört auf das freie Ende eines Pins.'); return } setMsg(''); setSch(toggleNc(sch, t.at)); return }
    if (wire) { wireClick(p); return } // Draht, der an einem Pin begonnen wurde, weiterführen
    const pe = !e.shiftKey ? pinEndAt(p) : null
    if (pe) { startWire(pe); ptr.current = { ...base, mode: 'pin', a: pe }; return }
    const pk = pickSchAt(sch, p, 4 / view.current.s)
    if (!pk) { ptr.current = { ...base, mode: 'box', empty: true, a: p, add: e.shiftKey }; return }
    if (e.shiftKey) setSel(picks.some(s => sameSchPick(s, pk)) ? picks.filter(s => !sameSchPick(s, pk)) : [...picks, pk])
    else if (!picks.some(s => sameSchPick(s, pk))) setSel([pk])
    setHotNet(pk.k === 'wire' ? nl.wireNet[pk.i] : -1)
    ptr.current = { ...base, mode: e.shiftKey ? 'press' : 'drag' }
  }
  const move = (e: React.PointerEvent) => {
    const p = toWorld(e), v = view.current, s = ptr.current
    hover.current = p
    if (coords.current) { const g = snapGrid(p); coords.current.textContent = `x ${fmt(g.x, 2)}  y ${fmt(g.y, 2)} mm` }
    if (s) {
      const dx = e.clientX - s.sx, dy = e.clientY - s.sy
      if (!s.moved && Math.hypot(dx, dy) > 3) s.moved = true
      if (s.mode === 'pan' && s.moved) view.current = { ...v, x: v.x - e.movementX / v.s, y: v.y - e.movementY / v.s }
      else if (s.mode === 'drag') s.d = { x: dx / v.s, y: dy / v.s }
    }
    requestDraw()
  }
  const up = (e: React.PointerEvent) => {
    const s = ptr.current; ptr.current = null
    if (!s) return
    if (s.mode === 'drag' && s.moved) setSch(moveItems(sch, picks, snapGrid(s.d)))
    else if (s.mode === 'box' && !s.moved) { if (!s.add) setSel([]); setHotNet(-1) }
    else if (s.mode === 'box' && s.a) { const got = picksInBox(sch, s.a, toWorld(e)); setSel(s.add ? [...picks, ...got.filter(g => !picks.some(q => sameSchPick(q, g)))] : got) }
    else if (s.mode === 'pin' && s.a) {
      // vom Pin gezogen: losgelassen auf Pin/Draht = fertig, sonst geht der Draht von dort aus weiter
      const t = target(toWorld(e))
      if (s.moved && (t.at.x !== s.a.x || t.at.y !== s.a.y)) { setSch(addWires(sch, wirePath(s.a, t))); fromPin.current = null; setWire(t.hit ? null : t.at) }
      setMsg(s.moved && t.hit ? '' : 'Draht vom Pin: weiter klicken für Knicke, Klick auf einen Pin oder Draht beendet, Esc bricht ab.')
    }
    requestDraw()
  }

  const one = picks.length === 1 ? picks[0] : null
  const sym = one?.k === 'sym' ? sch.symbols[one.i] : null
  const symDef = sym ? sch.defs[sym.def] : null
  const power = isPowerDef(symDef ?? undefined)
  /** Bezeichner doppelt (gleicher Bezeichner, anderes Bauteil oder gleiches Teil) – dann nur dieses Symbol ändern */
  const dupSym = !!sym && one?.k === 'sym' && sch.symbols.some((y, i) => i !== one.i && y.ref === sym.ref && (y.def !== sym.def || y.unit === sym.unit))
  const pickRefs = [...new Set(picks.filter(p => p.k === 'sym').map(p => sch.symbols[p.i]).filter(y => y && !isPowerDef(sch.defs[y.def])).map(y => y.ref))]
  useEffect(() => { if (sym?.ref && !power) onProbe?.(sym.ref) }, [sym?.ref]) // eslint-disable-line react-hooks/exhaustive-deps
  const lab = one?.k === 'label' ? sch.labels[one.i] : null
  const wireSel = one?.k === 'wire' ? nl.nets[nl.wireNet[one.i]] : null
  const errors = issues.filter(i => i.level === 'error').length
  const onBoard = new Set(board.footprints.map(f => f.ref))
  const fresh = nl.parts.filter(p => !onBoard.has(p.ref)).length
  const rect = isRectBoard(board)
  const W = board.bbox.maxX - board.bbox.minX, H = board.bbox.maxY - board.bbox.minY
  const num = (v: number, set: (n: number) => void) => <input type="number" min={5} step={1} value={Math.round(v * 100) / 100} onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n >= 5) set(n) }} />
  const hint = placing ? `${placing.def.name}${multi ? ' – Teil ' + unitName(multi.unit) : ''} setzen: Klick platziert, R dreht, X spiegelt, Esc beendet.`
    : tool === 'select' ? 'Klicken wählt aus, Ziehen verschiebt, Ziehen auf freier Fläche zieht einen Rahmen. Vom Pin-Ende aus ziehen legt einen Draht. Rechte Maustaste verschiebt die Ansicht.'
      : tool === 'wire' ? (wire ? 'Klick setzt einen Knick; ein Klick auf einen Pin oder Draht beendet. K wechselt die Knickrichtung, Esc bricht ab.' : 'Auf einen Pin, einen Draht oder eine freie Stelle klicken, um zu beginnen.')
        : tool === 'label' ? 'Klick setzt den Netznamen auf einen Pin oder Draht. Gleiche Namen sind verbunden – auch ohne Draht.'
          : tool === 'power' ? 'Klick setzt das Versorgungssymbol, R dreht. Alle Symbole mit demselben Namen bilden ein Netz.'
            : 'Klick auf ein Pin-Ende markiert den Pin als bewusst nicht angeschlossen (erneuter Klick entfernt die Marke).'

  return (
    <div className="layoutview">
      <div className="layoutstage">
        <canvas ref={canvas} data-help={blk ? 'sch-blocks' : tool === 'wire' || tool === 'label' || tool === 'power' || tool === 'nc' ? 'sch-wire' : 'sch-basics'} className={tool === 'select' && !placing ? '' : 'cross'} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { hover.current = null; requestDraw() }}
          onDoubleClick={() => setWire(null)} onContextMenu={e => { e.preventDefault(); setWire(null) }} />
        <div className="viewbar">
          <button className={tool === 'select' && !placing ? 'on' : ''} onClick={() => pickTool('select')} data-help="sch-basics" title="Auswählen und verschieben (S)">Auswahl</button>
          <button className={placing ? 'on' : ''} onClick={openLibrary} data-help="sch-basics" title="Bauteil aus der Bibliothek setzen (B)">Bauteil …</button>
          <button className={blk ? 'on' : ''} onClick={() => setBlk(blk ? null : { id: BLOCKS[0].id, names: {}, info: '', err: false })} data-help="sch-blocks" title="Fertige Teilschaltung einsetzen: USB-C, Spannungsregler, ESP32 …">Baustein …</button>
          <button className={tool === 'wire' ? 'on' : ''} onClick={() => pickTool('wire')} data-help="sch-wire" title="Draht ziehen (W)">Draht</button>
          <button className={tool === 'label' ? 'on' : ''} onClick={() => pickTool('label')} data-help="sch-wire" title="Netz benennen (L)">Netzname</button>
          <button className={tool === 'power' ? 'on' : ''} onClick={() => pickTool('power')} data-help="sch-wire" title="Masse oder Versorgung setzen (P)">Versorgung</button>
          <button className={tool === 'nc' ? 'on' : ''} onClick={() => pickTool('nc')} data-help="sch-wire" title="Pin als nicht angeschlossen markieren (Q)">✕ offen</button>
          <span className="sep" />
          <button disabled={!canUndo} onClick={undo} title="Rückgängig (Strg+Z)">↶</button>
          <button disabled={!canRedo} onClick={redo} title="Wiederholen (Strg+Y)">↷</button>
          <span className="sep" />
          <button onClick={fit} title="Ganzen Schaltplan zeigen (F)">Einpassen</button>
        </div>
        {!sch.symbols.length && !placing && <div className="schempty"><b>Noch kein Schaltplan</b>Mit „Bauteil …" Bauteile aus der Bibliothek setzen, mit „Draht" verbinden und rechts „Mit der Platine abgleichen" – die Bauteile landen mit ihren Netzen im Layout.</div>}
        <div className="layouthint" data-help={tool === 'select' ? 'sch-basics' : 'sch-wire'}>{msg ? <b>{msg}</b> : hint}<span ref={coords} /></div>
      </div>
      <aside data-help="sch-basics">
        {blk && blkDef && <><h3 data-help="sch-blocks">Schaltungsbaustein</h3>
          <select className="search" value={blk.id} onChange={e => setBlk({ id: e.target.value, names: {}, info: '', err: false })}>{BLOCKS.map(b => <option key={b.id} value={b.id}>{b.title}</option>)}</select>
          <div className="hint">{blkDef.descr}</div>
          <div className="list checks">{blkDef.parts.map(p => <div key={p.key} className="item"><span>{p.value}</span><span>{p.footprint.split(':')[1].replace(/_\d{4}Metric$/, '')}{p.lcsc ? ' · ' + p.lcsc : ''}</span></div>)}</div>
          {blockPorts(blkDef).map(n => <label key={n.name} className="field" title={n.descr ?? ''}><span>{n.descr ? n.descr.split(',')[0] : n.name}</span><input value={blk.names[n.name] ?? n.name} onChange={e => setBlk({ ...blk, names: { ...blk.names, [n.name]: e.target.value } })} /></label>)}
          <div className="hint">Die Felder sind die Netznamen der Anschlüsse. Gleiche Namen verbinden – so hängt z. B. der Regler am VBUS der Buchse.</div>
          <button className="primary wide" disabled={blkBusy} onClick={putBlock}>{blkBusy ? 'Lade Symbole …' : 'In den Schaltplan setzen'}</button>
          {blk.info && <div className={blk.err ? 'advice' : 'hint'}>{blk.info}</div>}
          <div className="advice">{blkDef.notes.map((t, i) => <div key={i}>• {t}</div>)}</div>
          <div className="hint">Werte nach den Grundschaltungen der Datenblätter. Vor der Bestellung trotzdem gegen das Datenblatt prüfen.</div></>}

        {tool === 'label' && <><h3 data-help="sch-wire">Netzname</h3>
          <input className="search" autoFocus placeholder="z. B. SDA, VBUS, LED_DATA" value={labelText} onChange={e => setLabelText(e.target.value)} />
          {nl.nets.some(n => n.named) && <div className="libchips">{nl.nets.filter(n => n.named).slice(0, 24).map(n => <button key={n.name} onClick={() => setLabelText(n.name)}>{n.name}</button>)}</div>}</>}
        {tool === 'power' && <><h3 data-help="sch-wire">Versorgung</h3>
          <input className="search" placeholder="Netzname" value={powerName} onChange={e => setPowerName(e.target.value)} />
          <div className="libchips">{['GND', '+3V3', '+5V', '+12V', 'VBUS', 'VIN', 'GNDA'].map(n => <button key={n} className={n === powerName ? 'on' : ''} onClick={() => setPowerName(n)}>{n}</button>)}</div></>}

        <h3 data-help="sch-basics">Auswahl</h3>
        {!picks.length && <div className="hint">Nichts ausgewählt.</div>}
        {picks.length > 1 && <div className="hint">{picks.length} Elemente ausgewählt.</div>}
        {picks.length > 1 && pickRefs.length > 0 && <button className="wide" data-help="sch-fields" onClick={() => { setFieldDone(''); setFieldDlg({ select: pickRefs }) }}>Gewählte in der Tabelle bearbeiten</button>}
        {sym && symDef && one && !power && <>
          <label className="field"><span>Bezeichner</span><Commit value={sym.ref} onCommit={v => { const n = v.trim(); if (n !== sym.ref && boardOnlyRefs(board).includes(n)) { setMsg(`Bezeichner ${n} gehört ${board.footprints.some(f => f.ref === n && isFiducial(f)) ? 'einer Passermarke' : 'einem Prüfpunkt'} auf der Platine – bitte einen anderen wählen.`); return } setSch(renameSymbol(sch, one.i, v)) }} /></label>
          <label className="field"><span>Wert</span><Commit value={sym.value} onCommit={v => { if (dupSym) setSch(patchSymbol(sch, one.i, { value: v })); else setFields([sym.ref], 'value', v) }} /></label>
          {symDef.units > 1 && <label className="field"><span>Teil</span><select value={sym.unit} onChange={e => setSch(patchSymbol(sch, one.i, { unit: +e.target.value }))}>{Array.from({ length: symDef.units }, (_, u) => <option key={u} value={u + 1}>{unitName(u + 1)}</option>)}</select></label>}
          <label className="field"><span>Footprint</span><Commit value={sym.footprint} placeholder="Bibliothek:Name" onCommit={v => setSch({ ...sch, symbols: sch.symbols.map(y => y.ref === sym.ref && y.def === sym.def ? { ...y, footprint: v.trim() } : y) })} /></label>
          <button className="wide" onClick={() => pickFootprint(sym.ref)}>Footprint aus der Bibliothek wählen …</button>
          <div className="hint" data-help="sch-fields">Bauform-Tausch auf der Platine: in der Bauteiltabelle oder beim Abgleich.</div>
          <label className="field" data-help="sch-fields"><span>LCSC-Nr.</span><Commit value={lcscOf(partProps(sym, symDef) ?? {})} placeholder="z. B. C25804" onCommit={v => setFields([sym.ref], 'lcsc', v)} /></label>
          <label className="field" data-help="sch-fields"><span>nicht bestücken</span><input type="checkbox" checked={sch.symbols.some(y => y.ref === sym.ref && y.dnp)} onChange={e => setFields([sym.ref], 'dnp', e.target.checked)} /></label>
          {board.footprints.some(f => f.ref === sym.ref) && <button className="wide" onClick={() => { onProbe?.(sym.ref); goLayout() }} title="Dieses Bauteil auf der Platine zeigen">Im Layout zeigen</button>}
          {symDef.props.ki_fp_filters && <div className="hint">Passende Bauformen laut Bibliothek: {symDef.props.ki_fp_filters}</div>}
          <div className="list padnets">{unitPins(symDef, sym.unit).map((p, i) => { const n = nl.pinNet.get(sym.ref + ':' + p.num); return <div key={i} className="item"><span>Pin {p.num}{p.name && p.name !== '~' ? ' · ' + pinLabel(p.name) : ''}</span><em className={n ? '' : 'dim'}>{n || 'offen'}</em></div> })}</div>
        </>}
        {sym && power && one && <label className="field"><span>Versorgung</span><Commit value={sym.value} onCommit={v => { if (v.trim()) setSch(patchSymbol(sch, one.i, { value: v.trim() })) }} /></label>}
        {lab && one && <label className="field"><span>Netzname</span><Commit value={lab.text} onCommit={v => { if (v.trim()) setSch({ ...sch, labels: sch.labels.map((l, i) => i === one.i ? { ...l, text: v.trim() } : l) }) }} /></label>}
        {one?.k === 'wire' && <dl className="kv"><dt>Draht</dt><dd>{wireSel ? wireSel.name : 'ohne Anschluss'}</dd>{wireSel && <><dt>Anschlüsse</dt><dd>{wireSel.pins.map(p => p.ref + '.' + p.num).join(', ')}</dd></>}</dl>}
        {picks.length > 0 && <div className="row">
          {picks.some(p => p.k === 'sym') && <><button onClick={rotateSel}>90° drehen</button><button onClick={mirrorSel}>Spiegeln</button></>}
          <button onClick={del}>Löschen</button>
        </div>}
        {picks.some(p => p.k === 'sym' && !isPowerDef(sch.defs[sch.symbols[p.i]?.def])) && <div className="dupbox" data-help="sch-connect">
          <span>Vervielfältigen</span>
          <input type="number" min={1} max={32} value={dupN} onChange={e => setDupN(Math.max(1, Math.min(32, Math.round(+e.target.value) || 1)))} title="Anzahl der Kopien" />
          <span>×</span>
          <div className="seg small">
            <button className={dupDir === 'right' ? 'on' : ''} onClick={() => setDupDir('right')} title="Kopien nebeneinander">→</button>
            <button className={dupDir === 'down' ? 'on' : ''} onClick={() => setDupDir('down')} title="Kopien untereinander">↓</button>
          </div>
          <button className="primary" onClick={() => { const r = duplicate(sch, picks, dupN, dupDir, undefined, boardOnlyRefs(board)); setSch(r.sch); setSel(r.added); setMsg(`${dupN} Kopie${dupN === 1 ? '' : 'n'} angelegt – neue Bezeichner, Versorgung und Netznamen bleiben verbunden.`) }} title="Auswahl samt Drähten, Netznamen und Versorgung N-mal kopieren (z. B. 8 LEDs mit Vorwiderstand)">Kopieren</button>
        </div>}

        <h3 data-help="sch-connect">Verbinden per Text</h3>
        <textarea className="connbox" data-help="sch-connect" rows={3} value={cText} onChange={e => setCText(e.target.value)}
          placeholder={'R1.2 > LED1.A\nGND: LED1.K, U1.GND\n+3V3: U1.VDD C1.1'}
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.currentTarget.nextElementSibling as HTMLButtonElement)?.click() } }} />
        <button className="wide" disabled={!cText.trim()} data-help="sch-connect" title="Strg+Enter" onClick={() => {
          const r = connectByText(sch, cText); setSch(r.sch); setCRes({ done: r.done, errors: r.errors })
          if (!r.errors.length) setCText('')
        }}>Verbinden</button>
        {cRes && <div className={cRes.errors.length ? 'advice' : 'hint'}>{cRes.done.map((t, i) => <div key={i}>✓ {t}</div>)}{cRes.errors.map((t, i) => <div key={'e' + i}>✗ {t}</div>)}</div>}

        <h3 data-help="sch-erc">Prüfung</h3>
        {(() => {
          const warn = issues.length - errors
          return <div className={errors ? 'advice err' : issues.length ? 'advice' : 'hint'}>{issues.length ? <b>{errors ? `${errors} Fehler, ` : ''}{warn} Hinweis{warn === 1 ? '' : 'e'}</b> : sch.symbols.length ? 'Keine Auffälligkeiten.' : 'Der Schaltplan ist leer.'}
            {nl.parts.length > 0 && <div>{nl.parts.length} Bauteil{nl.parts.length === 1 ? '' : 'e'}, {nl.nets.filter(n => n.pins.length > 1).length} Netze</div>}</div>
        })()}
        {issues.length > 0 && <div className="list checks">{issues.slice(0, 200).map((k, i) => <div key={i} className={k.level === 'error' ? 'item short' : 'item'} onClick={() => k.at && focus(k.at)} title={k.text}><span>{nl.issues.includes(k) ? '' : '⚑ '}{k.text}</span>{k.level === 'warn' ? <WaiveButton items={[ercWaivable(k)]} board={board} onChange={onChange} /> : <em>Fehler</em>}</div>)}</div>}
        {ercWaived.length > 0 && <details className="drcgroup waived"><summary><span>Freigegeben</span><em>{ercWaived.length}</em></summary>
          <div className="list checks">{ercWaived.map((w, i) => <div key={i} className="item waived" onClick={() => w.item.at && focus(w.item.at)} title={w.item.text}><span>{w.item.text}<small className="reason">Begründung: {w.waiver.reason}</small></span>
            <button className="link" onClick={e => { e.stopPropagation(); onChange({ ...board, waivers: removeWaiver(board.waivers, w.waiver.key) }) }}>Rückgängig</button></div>)}</div></details>}

        <h3 data-help="sch-fields">Bauteile</h3>
        <button className="wide" data-help="sch-fields" onClick={() => { setFieldDone(''); setFieldDlg({}) }}>Alle Bauteile als Tabelle …</button>
        {fieldDone ? <div className="hint"><b>{fieldDone}</b></div>
          : <div className="hint">Werte, Footprints, LCSC-Nummern und ‚nicht bestücken' für viele Bauteile auf einmal – Schaltplan und Platine zugleich.</div>}
        {fieldDlg && <FieldTable board={board} select={fieldDlg.select} focus={fieldDlg.focus} filter={fieldDlg.filter} onClose={() => setFieldDlg(null)}
          onApply={(b, text) => { onChange(b); setFieldDlg(null); setFieldDone(text) }} />}

        <h3 data-help="sch-number">Bezeichner</h3>
        {renum ? <div className="advice" data-help="sch-number">
          <b>{renumPlan.changes.length ? `${renumPlan.changes.length} von ${renumPlan.parts} Bauteilen bekommen einen neuen Bezeichner` : 'Alles ist schon fortlaufend nummeriert'}</b>
          <div className="seg small">
            <button className={renum === 'rows' ? 'on' : ''} onClick={() => setRenum('rows')} title="Zeile für Zeile von oben, in jeder Zeile von links nach rechts">zeilenweise</button>
            <button className={renum === 'columns' ? 'on' : ''} onClick={() => setRenum('columns')} title="Spalte für Spalte von links, in jeder Spalte von oben nach unten">spaltenweise</button>
          </div>
          {renumPlan.changes.length > 0 && <div className="list checks">{renumPlan.changes.slice(0, 300).map(c => <div key={c.from} className="item" onClick={() => { const y = sch.symbols.find(q => q.ref === c.from); if (y) focus(y.at) }}><span>{c.from} → {c.to}</span></div>)}</div>}
          <div className="row">
            <button className="primary" disabled={!renumPlan.changes.length} onClick={() => { onChange(applyRenumber({ ...board, schematic: sch }, renumPlan)); setRenum(null) }}>Übernehmen</button>
            <button onClick={() => setRenum(null)}>Abbrechen</button>
          </div>
        </div> : <>
          <button className="wide" disabled={!renumPlan.parts} onClick={() => setRenum('rows')}>Neu nummerieren …</button>
          <div className="hint">{renumPlan.changes.length ? `${renumPlan.changes.length} Bezeichner sind nicht fortlaufend. ` : ''}Zählt je Buchstabe von 1 an, in Leserichtung über das Blatt. Die Platine zieht mit, Lage und Kupfer bleiben.</div>
        </>}

        <h3 data-help="sch-wire">Netze</h3>
        {nl.nets.filter(n => n.pins.length > 1).length === 0 ? <div className="hint">Noch keine Verbindungen.</div>
          : <div className="list checks">{nl.nets.map((n, i) => n.pins.length > 1 ? <div key={i} className={i === hotNet ? 'item on' : 'item'} onClick={() => setHotNet(i === hotNet ? -1 : i)} title={n.pins.map(p => p.ref + '.' + p.num).join(', ')}><span>{n.name}</span><em>{n.pins.length} Pins</em></div> : null)}</div>}

        <h3 data-help="sch-sync">Platine</h3>
        {rect && <label className="field"><span>Größe (B × H)</span><span className="pair">{num(W, w => onChange(setBoardRect(board, w, H)))}{num(H, h => onChange(setBoardRect(board, W, h)))}<em>mm</em></span></label>}
        <button className="primary wide" disabled={busy || !nl.parts.length} onClick={apply} data-help="sch-eco">{busy ? 'Lade Footprints …' : 'Mit der Platine abgleichen …'}</button>
        {eco ? <div className="advice" data-help="sch-eco">
          <b>{eco.plan.changes.length} Änderung{eco.plan.changes.length === 1 ? '' : 'en'} – auswählen, was übernommen wird</b>
          <div className="list checks eco">{eco.plan.changes.map(c => {
            const checked = eco.choice[c.id] !== false, two = c.kind === 'value' || c.kind === 'footprint', d = eco.dir[c.id] ?? 'toBoard'
            return (
              <div key={c.id} className={`item${c.kind === 'pads' && c.copper === 'conflict' ? ' short' : ''}`} title={c.kind === 'pads' ? c.pads.map(p => `${p.ref}.${p.num}: ${p.from} → ${c.net}`).join(' · ') : undefined}>
                <label className="check"><input type="checkbox" checked={checked} onChange={e => setEco({ ...eco, choice: { ...eco.choice, [c.id]: e.target.checked } })} /><span>{ecoText(c)}</span></label>
                {two && checked && <div className="seg small">
                  <button className={d === 'toBoard' ? 'on' : ''} onClick={() => setEco({ ...eco, dir: { ...eco.dir, [c.id]: 'toBoard' } })} title="Schaltplan gilt: Platine wird angepasst">→ Platine</button>
                  <button className={d === 'toSchematic' ? 'on' : ''} onClick={() => setEco({ ...eco, dir: { ...eco.dir, [c.id]: 'toSchematic' } })} title="Platine gilt: Schaltplan wird angepasst">→ Schaltplan</button>
                </div>}
              </div>)
          })}</div>
          {eco.plan.notes.map((n, i) => <div key={i}>{n}</div>)}
          <div className="row">
            <button className="primary" onClick={runEco}>Übernehmen ({eco.plan.changes.filter(c => eco.choice[c.id] !== false).length})</button>
            <button onClick={() => setEco(null)}>Abbrechen</button>
          </div>
        </div>
          : ecoDone ? <div className={ecoDone.notes.length ? 'advice' : 'hint'}><b>{ecoDone.text}</b>{ecoDone.notes.map((n, i) => <div key={i}>{n}</div>)}</div>
          : <div className="hint">{nl.parts.length ? `${fresh} von ${nl.parts.length} Bauteilen fehlen noch auf der Platine. ` : ''}Zeigt erst alle Unterschiede (neue und überzählige Bauteile, Werte, Bauformen, Netze) und übernimmt nur, was du auswählst – Werte und Bauformen auch von der Platine in den Schaltplan. Umbenannte Netze behalten ihr Kupfer.</div>}
        <button className="wide" onClick={goLayout}>Zum Layout</button>

        <button className="primary wide" onClick={onSave} title={savePath ? `Speichern nach ${savePath} (Strg+S)` : 'Speichern … (Strg+S)'}>Projekt speichern (.boardlab)</button>
        {onSaveAs && <button className="wide" style={{ marginTop: 0 }} onClick={onSaveAs} title="Projekt unter neuem Namen oder an anderem Ort speichern (Strg+Umschalt+S)">Speichern unter …</button>}
        <div className="hint">Schaltplan und Platine stehen zusammen in der Projektdatei.</div>
      </aside>
    </div>
  )
}
