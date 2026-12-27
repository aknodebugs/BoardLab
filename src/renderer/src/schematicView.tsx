import { useEffect, useMemo, useRef, useState } from 'react'
import { usePickedBy } from './picked'
import { ContextMenu, SideHead, type MenuItem, type MenuState } from './contextMenu'
import { addPair, pairFrom, partnerOf } from '@core/edit/pairMark'
import { isFiducial, type Board, type Footprint, type Vec2 } from '@core/model'
import { refillZones } from '@core/edit/pour'
import type { LibSymbol } from '@core/library/kicadLib'
import { loadFootprint, loadSymbol } from './partSource'
import { BLOCKS, blockById, blockPorts, blockSymbols, insertBlock } from '@core/schematic/blocks'
import {
  addLabel, addPower, addSymbol, addWires, buildNetlist, emptySchematic, isPowerDef, mirrorSymbol, moveItems, partProps, patchSymbol, pickSchAt, powerDef,
  removeSchItems, rotateSymbol, sameSchPick, SCH_GRID, snapGrid, snapSch, symbolBox, symbolPins, toggleNc, unitName, unitPins,
  type Netlist, type Schematic, type SchPick, type SchSymbol
} from '@core/schematic/schematic'
import { renamePart, renumber, renumberPlan } from '@core/schematic/annotate'
import type { RefMap } from '@core/schematic/refs'
import { moveKept } from '@core/schematic/move'
import { isRectBoard, setBoardRect } from '@core/schematic/toBoard'
import { applyEco, ecoPlan, type EcoChange, type EcoDir, type EcoPlan } from '@core/schematic/eco'
import { connectByText, duplicate, picksInBox, pinDirAt, routeWire, schematicLint, wireEnd } from '@core/schematic/connect'
import { applyFieldEdits, planFieldEdits, type FieldKey } from '@core/schematic/fields'
import { lcscOf } from '@core/export/jlc'
import { FieldTable, type FieldFilter } from './fieldTable'
import { fmt } from './util'
import { BOARD_MAX, BOARD_MIN, boardLimitText, NumInput } from './numInput'
import { removeWaiver, splitWaived } from '@core/review/waivers'
import { ercWaivable } from '@core/review/waiverReport'
import { WaiveButton } from './waiverUi'
import { P } from './palette'
import { boardOnlyRefs } from '@core/edit/edit'
import { buildScene, OWN, setCharRatio, SCH_FONT, type Scene } from './schematic/scene'
import { ghostText, paint } from './schematic/paint'
import { partInfo } from './schematic/partInfo'
import { clickRow, Details, HoverCard, mapSize, MiniMap, PrintIcon, ZoomBar, type Hover } from './schematic/overlay'
import { PrintDialog } from './schematic/printDialog'
import './schematic/schematic.css'

type Tool = 'select' | 'wire' | 'label' | 'power' | 'nc'
/** Bauteil aus der Bibliothek, das am Mauszeiger hängt. */
export interface PlacingSymbol { id: string; def: LibSymbol; footprint: string }

/** Neue Größe: Masseflächen wachsen mit und werden gleich neu gefüllt, wie über Claude (session.ts, setBoardSize) */
const resized = (b: Board, w: number, h: number) => { const n = setBoardRect(b, w, h); if (!n.pours?.length) return n; try { return refillZones(n).board } catch { return n } }
const EMPTY = emptySchematic()
/** Bildschirmpunkte je mm bei 100 % (96 dpi) */
const REAL = 96 / 25.4
/** Ausschnitt, hervorgehobenes Netz und zuletzt gezeigtes Bauteil überleben den Wechsel ins Layout und zurück. */
const kept = { key: '', view: null as { x: number; y: number; s: number } | null, hot: '', probe: '', map: true }
const NO_NET: Netlist = { nets: [], wireNet: [], pinNet: new Map(), parts: [], issues: [] }
/** Zeichenliste eines einzelnen Symbols am Ursprung (Vorschau am Mauszeiger) */
const ghosts = new Map<string, { def: LibSymbol; scene: Scene }>()
function ghostScene(y: SchSymbol, def: LibSymbol): Scene {
  const k = [y.def, y.rot, y.mirror, y.unit, y.value].join('|'), g = ghosts.get(k)
  if (g && g.def === def) return g.scene
  const scene = buildScene({ ...EMPTY, defs: { [y.def]: def }, symbols: [{ ...y, at: { x: 0, y: 0 } }] }, NO_NET)
  if (ghosts.size > 40) ghosts.clear()
  ghosts.set(k, { def, scene }); return scene
}
const powerDefs = new Map<string, LibSymbol>()
const powerPreview = (n: string) => { let d = powerDefs.get(n); if (!d) { d = powerDef(n); powerDefs.set(n, d) } return d }
/** Zeichenbreite der Schrift einmal messen, damit Fähnchen und Freiräume genau passen */
let measured = false
function measureFont() {
  if (measured) return
  measured = true
  const c = document.createElement('canvas').getContext('2d'); if (!c) return
  c.font = `100px ${SCH_FONT}`; setCharRatio(c.measureText('0'.repeat(40)).width / 4000)
}
/** KiCad schreibt invertierte Signale als ~{RST}; hier kurz als /RST. */
const pinLabel = (n: string) => n.replace(/~\{([^}]*)\}/g, '/$1')
/** Textfeld, das erst beim Verlassen oder mit Enter übernimmt – ein Schritt im Rückgängig-Verlauf statt einer je Taste. */
function Commit({ value, onCommit, placeholder }: { value: string; onCommit(v: string): void; placeholder?: string }) {
  return <input key={value} defaultValue={value} placeholder={placeholder} onBlur={e => { if (e.target.value !== value) onCommit(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}

/** Schaltplan-Editor: Bauteile setzen, verdrahten, benennen – die Netzliste geht von hier auf die Platine. */
export function SchematicEditor({ board, onChange, undo, redo, canUndo, canRedo, onSave, onSaveAs, savePath, placing, onPlaced, openLibrary, pickFootprint, goLayout, probe, onProbe, netFocus, onNetFocus, follow, side = false, split, onSplit, onWork }: {
  /** Geteilte Ansicht: side = läuft nur mit (zeigt und wählt aus), onWork holt sie zum Bearbeiten, onSplit teilt oder schließt */
  side?: boolean; split?: boolean; onSplit?(): void; onWork?(): void
  /** Claude arbeitet gerade daran: Der Ausschnitt wächst mit, bis jemand selbst zoomt */
  follow?: boolean
  /** „Speichern unter …" (Knopf nur, wenn gesetzt) und die Datei, in die „Projekt speichern" schreibt (für den Tooltip) */
  onSaveAs?: () => void; savePath?: string | null
  /** Bauteil, das aus dem Layout heraus gezeigt werden soll, und Rückmeldung für den Sprung ins Layout. */
  probe?: string; onProbe?(ref: string): void
  /** Hervorgehobenes Netz, gemeinsam mit dem Layout (Name; leer = keins) */
  netFocus?: string; onNetFocus?(name: string): void
  /** renamed: Bauteile wurden umbenannt – die laufenden Eingaben daneben (Leistungen, Kühlkörper) ziehen mit */
  board: Board; onChange(b: Board, o?: { renamed?: RefMap }): void; undo(): void; redo(): void; canUndo: boolean; canRedo: boolean; onSave(): void
  placing: PlacingSymbol | null; onPlaced(): void; openLibrary(): void
  /** Bibliothek öffnen, um dem Bauteil mit diesem Bezeichner einen Footprint zu geben. */
  pickFootprint(ref: string): void; goLayout(): void
}) {
  const sch = board.schematic ?? EMPTY
  const setSch = (s: Schematic) => { if (s !== sch) onChange({ ...board, schematic: s }) }
  /** Auswahl verschieben, ohne dass sich Netze ändern. steps > 1 (Pfeiltasten): Ist die nächste Stelle versperrt, weiter in dieser Richtung */
  const moveSel = (d: Vec2, steps = 1) => {
    let r = moveKept(sch, picks, d)
    for (let k = 2; k <= steps && r.refused; k++) { const t = moveKept(sch, picks, { x: d.x * k, y: d.y * k }); if (!t.refused) r = t }
    setMsg(r.refused ?? r.note ?? '')
    if (r.rerouted) setSel(picks.filter(p => p.k !== 'wire')) // neu geführte Drähte haben neue Nummern
    setSch(r.sch)
  }
  const canvas = useRef<HTMLCanvasElement>(null), coords = useRef<HTMLSpanElement>(null)
  const view = useRef({ x: 60, y: 40, s: 8 })
  const [tool, setTool] = useState<Tool>('select')
  const [sel, setSel] = useState<SchPick[]>([])
  usePickedBy(sel.map(p => p.k === 'sym' ? sch.symbols[p.i]?.ref ?? '' : ''), sel.map(p => p.k === 'label' ? sch.labels[p.i]?.text ?? '' : ''), side)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const panned = useRef(false)
  const [wire, setWire] = useState<Vec2 | null>(null)
  const [vFirst, setVFirst] = useState(false)
  const [labelText, setLabelText] = useState('')
  const [powerName, setPowerName] = useState('GND')
  const [ghostRot, setGhostRot] = useState(0)
  const [ghostMirror, setGhostMirror] = useState(false)
  const [multi, setMulti] = useState<{ ref: string; unit: number } | null>(null)
  /** hervorgehobenes Netz als Name: Die Nummern wechseln mit jeder Änderung am Schaltplan */
  const [hot, setHotName] = useState(() => netFocus ?? (kept.key === board.name ? kept.hot : ''))
  // Netz, das anderswo gewählt wurde (Suche, Elektrik), auch hier zeigen
  useEffect(() => { if (netFocus !== undefined) { setHotName(netFocus); kept.hot = netFocus } }, [netFocus])
  const setHot = (n: string) => { setHotName(n); kept.hot = n; if (onNetFocus && n !== netFocus) onNetFocus(n) }
  const [full, setFull] = useState(false)
  const [mapOn, setMapOn] = useState(kept.map)
  const [printing, setPrinting] = useState(false)
  const [msg, setMsg] = useState('')
  useEffect(() => {
    // Derselbe Sprung nur einmal: Beim Wechsel zwischen Layout und Schaltplan bleibt der Ausschnitt sonst nicht stehen
    if (!probe || probe === kept.probe) return
    kept.probe = probe
    const ref = probe.split('\u0000')[0]
    const i = sch.symbols.findIndex(y => y.ref === ref)
    if (i < 0 || (sel.length === 1 && sel[0].k === 'sym' && sch.symbols[sel[0].i]?.ref === ref)) return
    setSel([{ k: 'sym', i }]); const at = sch.symbols[i].at
    // nicht abbrechen, wenn die eigene Auswahl zurückgemeldet wird; nebeneinander bleibt der Ausschnitt, solange das Teil zu sehen ist
    setTimeout(() => {
      const c = canvas.current, v = view.current; if (!c) return
      if (!split || Math.abs(at.x - v.x) * v.s > c.clientWidth / 2 - 30 || Math.abs(at.y - v.y) * v.s > c.clientHeight / 2 - 70) view.current = { ...v, x: at.x, y: at.y, s: Math.max(v.s, split ? 5 : 12) }
      drawRef.current()
    }, 30)
  }, [probe]) // eslint-disable-line react-hooks/exhaustive-deps
  const [eco, setEco] = useState<{ plan: EcoPlan; fps: Map<string, Footprint>; choice: Record<string, boolean>; dir: Record<string, EcoDir>; /** Kurzschluss im Schaltplan ausdrücklich bestätigt */ sure?: boolean } | null>(null)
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
  // Während Symbole und Footprints laden, kann weitergezeichnet werden: danach gilt der Stand von jetzt, nicht der von vorhin
  const boardRef = useRef(board); boardRef.current = board
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  /** Baustein einsetzen: Symbole laden, unter den vorhandenen Schaltplan setzen und dorthin springen. */
  const putBlock = async () => {
    if (!blk || !blkDef || blkBusy) return
    setBlkBusy(true)
    try {
      const defs = new Map<string, LibSymbol>()
      for (const id of blockSymbols(blkDef)) defs.set(id, await loadSymbol(id))
      if (!alive.current) return // Schaltplan inzwischen verlassen oder anderes Projekt: nichts mehr ändern
      const b = boardRef.current, now = b.schematic ?? EMPTY, own = new Set(buildNetlist(now).nets.map(n => n.name))
      const r = insertBlock(now, blkDef, defs, blk.names, { taken: b.footprints.map(f => f.ref), nets: b.nets.filter(n => n && !own.has(n)) })
      onChange({ ...b, schematic: r.sch })
      setSel(r.sch.symbols.map((_, i) => ({ k: 'sym' as const, i })).filter(p => p.i >= now.symbols.length && Object.values(r.refs).includes(r.sch.symbols[p.i].ref)))
      view.current = { ...view.current, x: (r.box[0] + r.box[2]) / 2, y: (r.box[1] + r.box[3]) / 2 }
      setBlk({ ...blk, err: false, info: `Eingesetzt: ${Object.values(r.refs).join(', ')}. Mit „Mit der Platine abgleichen" landen die Bauteile als Gruppe neben der Platine.` })
    } catch (e) { if (alive.current) setBlk({ ...blk, err: true, info: (e as Error).message }) }
    finally { if (alive.current) setBlkBusy(false) }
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
  /** Zeichenliste mit fertig gesetzten Beschriftungen */
  const scene = useMemo(() => { measureFont(); return buildScene(sch, nl) }, [sch, nl])
  const hotNet = useMemo(() => hot ? nl.nets.findIndex(n => n.name.toUpperCase() === hot.toUpperCase()) : -1, [nl, hot])
  /** Name unter der Maus: das Fähnchen zählt auf ganzer Fläche, danach Bauteile, Drähte und Marken */
  const pickAt = (p: Vec2): SchPick | null => {
    const f = scene.flags.find(g => p.x >= g.box[0] && p.x <= g.box[2] && p.y >= g.box[1] && p.y <= g.box[3])
    return f ? { k: 'label', i: f.i } : pickSchAt(sch, p, 4 / view.current.s)
  }
  /** Netz eines Elements; -1 = keins */
  const netOf = (pk: SchPick | null): number => !pk ? -1 : pk.k === 'wire' ? nl.wireNet[pk.i] ?? -1 : pk.k === 'label' ? scene.labelNet[pk.i] ?? -1 : pk.k === 'sym' ? scene.symNet[pk.i] ?? -1 : -1

  const toWorld = (e: { clientX: number; clientY: number }): Vec2 => {
    const c = canvas.current!, r = c.getBoundingClientRect(), v = view.current
    return { x: (e.clientX - r.left - r.width / 2) / v.s + v.x, y: (e.clientY - r.top - r.height / 2) / v.s + v.y }
  }
  const target = (p: Vec2) => { const h = snapSch(sch, p, 7 / view.current.s); return { at: h ? h.at : snapGrid(p), hit: h } }
  const corner = (a: Vec2, b: Vec2): Vec2 => vFirst ? { x: a.x, y: b.y } : { x: b.x, y: a.y }
  const fitted = useRef<object | null>(null)
  const fit = () => {
    const c = canvas.current; if (!c) return
    const e = scene.box
    // oben liegt die Werkzeugleiste, unten die Hinweiszeile
    if (!e) view.current = { x: 60, y: 40, s: 8 }
    else {
      const s = Math.max(0.6, Math.min(22, (c.clientWidth - 50) / (e[2] - e[0]), (c.clientHeight - 140) / (e[3] - e[1])))
      view.current = { x: (e[0] + e[2]) / 2, y: (e[1] + e[3]) / 2 - 3 / s, s }
    }
    fitted.current = view.current; requestDraw()
  }
  /** Zoomen um einen Bildschirmpunkt (ohne Angabe: Mitte) */
  const zoomBy = (f: number, mx = 0, my = 0) => {
    const v = view.current, wx = mx / v.s + v.x, wy = my / v.s + v.y, s = Math.max(0.4, Math.min(120, v.s * f))
    view.current = { s, x: wx - mx / s, y: wy - my / s }
    requestDraw()
  }
  const focus = (p: Vec2) => { view.current = { ...view.current, x: p.x, y: p.y, s: Math.max(view.current.s, 12) }; requestDraw() }

  const pct = useRef<HTMLSpanElement>(null), mapFrame = useRef<HTMLDivElement>(null)
  const draw = () => {
    const S = P.sch, HOT = P.hi
    const c = canvas.current; if (!c) return
    const ctx = c.getContext('2d')!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
    const v = view.current, px = 1 / v.s
    kept.key = board.name; kept.view = v
    if (pct.current) pct.current.textContent = `${Math.round(v.s / REAL * 100)} %`
    if (mapFrame.current && scene.box) {
      const b = scene.box, m = mapSize(b), k = Math.min(m.w / (b[2] - b[0]), m.h / (b[3] - b[1])), at = mapFrame.current.style
      // ist ohnehin alles im Bild, bleibt die Karte weg
      mapFrame.current.parentElement!.style.visibility = v.x - W / 2 * px <= b[0] && v.x + W / 2 * px >= b[2] && v.y - H / 2 * px <= b[1] && v.y + H / 2 * px >= b[3] ? 'hidden' : 'visible'
      at.left = (v.x - W / 2 * px - (b[0] + b[2]) / 2) * k + m.w / 2 + 'px'; at.top = (v.y - H / 2 * px - (b[1] + b[3]) / 2) * k + m.h / 2 + 'px'; at.width = W * px * k + 'px'; at.height = H * px * k + 'px'
    }
    const world = () => ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * (W / 2 - v.x * v.s), dpr * (H / 2 - v.y * v.s))
    const scr = (p: Vec2) => ({ x: (p.x - v.x) * v.s + W / 2, y: (p.y - v.y) * v.s + H / 2 })
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = P.bg; ctx.fillRect(0, 0, W, H)

    // Gezeichneter Schaltplan; was gerade verschoben wird, kommt danach an seiner neuen Stelle
    const drag = ptr.current?.mode === 'drag' && ptr.current.moved ? ptr.current : null
    const dragged = drag ? moveItems(sch, picks, snapGrid(drag.d)) : null
    const base = { view: v, W, H, dpr }
    if (dragged) {
      const own = new Set(picks.filter(p => p.k !== 'wire').map(p => OWN[p.k] + p.i)), hide = new Set(own)
      const wires = dragged.wires.flatMap((w, i) => { const o = sch.wires[i]; return o && (o.a.x !== w.a.x || o.a.y !== w.a.y || o.b.x !== w.b.x || o.b.y !== w.b.y) ? [{ w, i }] : [] })
      for (const w of wires) hide.add(OWN.wire + w.i)
      paint(ctx, scene, { ...base, hot: -1, hide, grid: SCH_GRID * 2 })
      world(); ctx.strokeStyle = S.wire; ctx.lineWidth = 1.4 * px; ctx.beginPath(); for (const { w } of wires) { ctx.moveTo(w.a.x, w.a.y); ctx.lineTo(w.b.x, w.b.y) } ctx.stroke()
      paint(ctx, scene, { ...base, hot: -1, only: { own, d: snapGrid(drag!.d) }, alpha: 0.75 })
    } else paint(ctx, scene, { ...base, hot: hotNet, grid: SCH_GRID * 2 })
    world(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'

    // Hinweise der Prüfung
    for (const k of nl.issues) if (k.at && k.level === 'error') { ctx.strokeStyle = S.issue; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(k.at.x, k.at.y, Math.max(1.2, 8 * px), 0, Math.PI * 2); ctx.stroke() }
    // Fähnchen: Hinweise der Live-Prüfung direkt am Bauteil (gelb = Hinweis, rot = Fehler); nah dran mit Text
    {
      const seen = new Map<string, number>()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      for (const k of issues) {
        if (!k.at || nl.issues.includes(k)) continue
        const key = Math.round(k.at.x) + ':' + Math.round(k.at.y), n = seen.get(key) ?? 0; seen.set(key, n + 1)
        const q = scr(k.at), r = 7, x = q.x + 10, y = q.y - 12 - n * 18
        if (q.x < -400 || q.y < -60 || q.x > W + 60 || q.y > H + 60) continue
        const col = k.level === 'error' ? S.issue : S.issueWarn
        ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(x - r * 0.7, y + r * 0.7); ctx.stroke()
        ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y + r * 0.8); ctx.lineTo(x - r, y + r * 0.8); ctx.closePath(); ctx.fill()
        ctx.fillStyle = S.badgeInk; ctx.font = 'bold 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('!', x, y + 2)
        if (v.s >= 14) {
          const t = k.text.length > 60 ? k.text.slice(0, 58) + '…' : k.text
          ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'
          const w = ctx.measureText(t).width
          ctx.fillStyle = P.refBg; ctx.fillRect(x + r + 3, y - 7, w + 8, 15)
          ctx.fillStyle = col; ctx.fillText(t, x + r + 7, y + 0.5)
        }
      }
      world()
    }
    // Auswahl
    ctx.strokeStyle = HOT; ctx.lineWidth = 1.2 * px
    const dash = (b: readonly number[], m = 0) => { ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(b[0] - m, b[1] - m, b[2] - b[0] + 2 * m, b[3] - b[1] + 2 * m); ctx.setLineDash([]) }
    for (const p of picks) {
      if (p.k === 'sym') dash(symbolBox(dragged ?? sch, (dragged ?? sch).symbols[p.i]))
      else if (p.k === 'wire') { const w = (dragged ?? sch).wires[p.i]; ctx.lineWidth = Math.max(0.3, 2.6 * px); ctx.beginPath(); ctx.moveTo(w.a.x, w.a.y); ctx.lineTo(w.b.x, w.b.y); ctx.stroke(); ctx.lineWidth = 1.2 * px }
      else if (p.k === 'label' && !dragged) { const f = scene.flags.find(g => g.i === p.i); if (f) dash(f.box, 0.35) }
      else if (p.k === 'nc' && !dragged) { const q = sch.nc[p.i]; dash([q.x - 0.9, q.y - 0.9, q.x + 0.9, q.y + 0.9]) }
    }
    // Vorschau
    const h = hover.current
    const ghost = (y: SchSymbol, def: LibSymbol) => { const g = ghostScene(y, def); paint(ctx, g, { ...base, hot: -1, only: { own: new Set([0]), d: y.at }, alpha: 0.75 }); world() }
    if (h && placing) {
      const def = placing.def, unit = multi?.unit ?? 1
      ghost({ def: placing.id, ref: '', value: '', footprint: '', at: snapGrid(h), rot: ghostRot, mirror: ghostMirror, unit }, def)
    } else if (h && tool === 'power') {
      ghost({ def: 'power', ref: '', value: powerName, footprint: '', at: target(h).at, rot: ghostRot, mirror: false, unit: 1 }, powerPreview(powerName || 'GND'))
    } else if (h && (tool === 'wire' || wire)) {
      const t = target(h)
      if (wire) { const path = wirePath(wire, t); ctx.strokeStyle = S.wire; ctx.globalAlpha = 0.8; ctx.lineWidth = 1.6 * px; ctx.beginPath(); path.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1 }
      ctx.strokeStyle = t.hit ? HOT : S.target; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
    } else if (h && (tool === 'label' || tool === 'nc')) {
      const t = target(h)
      ctx.strokeStyle = t.hit ? HOT : S.target; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
      if (tool === 'label' && labelText.trim()) { const q = scr(t.at); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = S.label; ghostText(ctx, labelText.trim(), q.x + 8, q.y - 8, Math.max(12, 1.15 * v.s)); world() }
    } else if (h && tool === 'select' && !ptr.current) {
      // freies Pin-Ende unter der Maus: Ring zeigt „hier lässt sich ein Draht ziehen"
      const q = pinEndAt(h)
      if (q) { ctx.strokeStyle = S.wire; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(q.x, q.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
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
    // Zurück aus dem Layout: derselbe Ausschnitt wie vorher, sofern der Schaltplan dort noch etwas zeigt
    const k = kept.key === board.name ? kept.view : null, b = scene.box
    if (k && b && k.x > b[0] && k.x < b[2] && k.y > b[1] && k.y < b[3]) { view.current = k; requestDraw() } else fit()
    const ro = new ResizeObserver(() => requestDraw()); ro.observe(canvas.current!)
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); raf.current = 0 }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const extent = follow ? scene.box?.join() ?? '' : ''
  useEffect(() => { if (extent && fitted.current === view.current) fit() }, [extent]) // eslint-disable-line react-hooks/exhaustive-deps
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
    const s = addSymbol(sch, placing.id, def, p, { rot: ghostRot, mirror: ghostMirror, footprint: placing.footprint, unit, ref: multi?.ref, taken: board.footprints.map(f => f.ref) })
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
  const ecoRun = useRef(0)
  const apply = async () => {
    const run = ++ecoRun.current
    /** Schaltplan verlassen oder ein neuer Abgleich gestartet: Ergebnis verwerfen */
    const stale = () => !alive.current || run !== ecoRun.current
    setBusy(true); setEcoDone(null)
    const fps = new Map<string, Footprint>()
    try {
      // Wird während des Ladens weitergezeichnet, gilt die Liste für den neuen Stand (und lädt nach, was ihm fehlt)
      for (let round = 0; round < 5; round++) {
        const b = boardRef.current, s = b.schematic ?? EMPTY, net = buildNetlist(s)
        const swaps = net.parts.filter(p => { const f = b.footprints.find(g => g.ref === p.ref); return f && p.footprint && (f.props.FootprintId ?? f.lib).split(':').pop()!.toUpperCase() !== p.footprint.split(':').pop()!.toUpperCase() })
        const need = [...new Set([...net.parts.filter(p => p.footprint && !b.footprints.some(f => f.ref === p.ref)), ...swaps].map(p => p.footprint))].filter(id => !fps.has(id))
        for (const id of need) { const f = s.footprints?.[id] ?? await loadFootprint(id); if (stale()) return; if (f) fps.set(id, f) }
        if (boardRef.current !== b && round < 4) continue
        const plan = ecoPlan(b, net, fps)
        if (!plan.changes.length) { setEco(null); setEcoDone({ text: 'Schaltplan und Platine stimmen überein – nichts zu ändern.', notes: plan.notes }); return }
        // Entfernen ist standardmäßig abgewählt (Bauteile, die nur auf der Platine liegen, sind oft Absicht: Befestigung, Testpunkte)
        setEco({ plan, fps, choice: Object.fromEntries(plan.changes.filter(c => c.kind === 'remove' || (c.kind === 'add' && c.missing)).map(c => [c.id, false])), dir: {} })
        return
      }
    } catch (e) { if (!stale()) setEcoDone({ text: 'Abgleich nicht möglich: ' + (e as Error).message, notes: [] })
    } finally { if (!stale()) setBusy(false) }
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
      case 'pads': return `${c.pads.slice(0, 4).map(p => `${p.ref}.${p.num}`).join(', ')}${c.pads.length > 4 ? ` +${c.pads.length - 4}` : ''} → ${c.net}${c.copper === 'follows' ? ' (Leiterbahn wandert mit)' : c.copper === 'conflict' ? ' – Leiterbahn verbindet zwei Netze, bitte neu führen!' : ''}`
    }
  }

  const onPcb = (ref: string) => board.footprints.some(f => f.ref === ref)
  /** Gewähltes Bauteil auf der Platine zeigen, sonst mit dem hervorgehobenen Netz ins Layout */
  const showInLayout = (ref = sym && !power ? sym.ref : '') => {
    if (ref && !onPcb(ref)) { setMsg(`${ref} liegt noch nicht auf der Platine – erst „Mit der Platine abgleichen".`); return }
    if (ref) onProbe?.(ref)
    if (ref || hotNet >= 0) goLayout(); else setMsg('Erst ein Bauteil wählen oder ein Netz anklicken, dann zeigt G es im Layout.')
  }
  /** Bauteile der Reihe nach wählen (Bezeichner aufsteigend) */
  const step = (d: 1 | -1) => {
    const list = sch.symbols.flatMap((y, i) => isPowerDef(sch.defs[y.def]) ? [] : [{ i, r: y.ref + y.unit }]).sort((a, b) => a.r.localeCompare(b.r, 'de', { numeric: true }))
    if (!list.length) return
    const at = one?.k === 'sym' ? list.findIndex(x => x.i === one.i) : d > 0 ? -1 : list.length, n = list[(at + d + list.length) % list.length]
    setSel([{ k: 'sym', i: n.i }]); focus(sch.symbols[n.i].at)
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = e => {
    if (side) return // läuft nur mit: Tasten gehören der anderen Ansicht
    const el = e.target as HTMLElement
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return
    if (document.querySelector('.dlgback')) return // hinter einem Dialog ändert keine Taste etwas
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey
    if (ctrl && k === 'z') { e.preventDefault(); setWire(null); setMsg(''); if (e.shiftKey) redo(); else undo() }
    else if (ctrl && k === 'y') { e.preventDefault(); setWire(null); redo() }
    else if (ctrl && k === 's') { e.preventDefault(); onSave() }
    else if (ctrl && k === 'p') { e.preventDefault(); if (scene.box) setPrinting(true) }
    else if (ctrl) return
    else if (k === 'escape') { if (placing) onPlaced(); else if (wire) setWire(null); else if (picks.length) setSel([]); else if (hot) setHot(''); else if (full) setFull(false); else pickTool('select') }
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
    else if (k === '+' || k === '=') zoomBy(1.25)
    else if (k === '-') zoomBy(1 / 1.25)
    else if (k === 'v') setFull(f => !f)
    else if (k === 'm') { kept.map = !mapOn; setMapOn(!mapOn) }
    else if (k === 'g') showInLayout()
    else if (k === '.' || k === ',') step(k === '.' ? 1 : -1)
    else if (k.startsWith('arrow')) {
      const d = { x: k === 'arrowleft' ? -1 : k === 'arrowright' ? 1 : 0, y: k === 'arrowup' ? -1 : k === 'arrowdown' ? 1 : 0 }
      // mit Auswahl: im Raster verschieben; ohne: den Ausschnitt
      if (picks.length && tool === 'select' && !placing) moveSel({ x: d.x * SCH_GRID, y: d.y * SCH_GRID }, 8)
      else { const v = view.current, n = (e.shiftKey ? 240 : 80) / v.s; view.current = { ...v, x: v.x + d.x * n, y: v.y + d.y * n } }
    }
    else return
    e.preventDefault() // die Taste soll nicht zusätzlich in einem Feld landen, das gerade den Fokus bekommt
    requestDraw()
  }
  const zoomRef = useRef(zoomBy); zoomRef.current = zoomBy
  useEffect(() => {
    const kd = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', kd)
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      clearTimeout(tipTimer.current); tipKey.current = ''; setHov(null)
      const r = c.getBoundingClientRect()
      zoomRef.current(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => { window.removeEventListener('keydown', kd); c.removeEventListener('wheel', wheel) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Hinweisfeld am Mauszeiger: Netz mit allen Anschlüssen, offener Pin oder Angaben des Bauteils
  const [hov, setHov] = useState<{ key: string; h: Hover; at: Vec2 } | null>(null)
  const tipTimer = useRef(0), tipKey = useRef('')
  useEffect(() => () => clearTimeout(tipTimer.current), [])
  useEffect(() => { tip(null) }, [sch, tool]) // eslint-disable-line react-hooks/exhaustive-deps
  const under = (p: Vec2): { key: string; h: Hover } | null => {
    const tol = Math.max(0.5, 4 / view.current.s)
    const net = (i: number, pin?: string): { key: string; h: Hover } | null => { const n = nl.nets[i]; return n ? { key: `n${i}|${pin ?? ''}`, h: { kind: 'net', name: n.name, net: n, pin } } : null }
    const f = scene.flags.find(g => p.x >= g.box[0] && p.x <= g.box[2] && p.y >= g.box[1] && p.y <= g.box[3])
    if (f) return net(f.net) ?? { key: 'l' + f.i, h: { kind: 'net', name: sch.labels[f.i].text, net: null } }
    let part: number | null = null
    for (const b of scene.parts) {
      if (p.x < b.box[0] - tol || p.x > b.box[2] + tol || p.y < b.box[1] - tol || p.y > b.box[3] + tol) continue
      const y = sch.symbols[b.i]
      if (!b.ref) return net(scene.symNet[b.i])
      for (const q of symbolPins(sch, y)) {
        if (q.pin.hidden || Math.hypot(q.at.x - p.x, q.at.y - p.y) > Math.max(tol, Math.min(1.1, q.pin.len * 0.6))) continue
        const label = `${y.ref} Pin ${q.pin.num}${q.pin.name && q.pin.name !== '~' && q.pin.name !== q.pin.num ? ' · ' + pinLabel(q.pin.name) : ''}`, i = scene.pinNet.get(y.ref + ':' + q.pin.num)
        return (i !== undefined ? net(i, label) : null) ?? { key: 'o' + label, h: { kind: 'open', pin: label, marked: sch.nc.some(c => Math.hypot(c.x - q.at.x, c.y - q.at.y) < 0.05) } }
      }
      if (p.x >= b.body[0] - 0.3 && p.x <= b.body[2] + 0.3 && p.y >= b.body[1] - 0.3 && p.y <= b.body[3] + 0.3) part = b.i
    }
    if (part !== null) { const y = sch.symbols[part]; return { key: 'p' + part, h: { kind: 'part', ref: y.ref, info: partInfo(y, sch.defs[y.def]), footprint: y.footprint, dnp: !!y.dnp, onBoard: onPcb(y.ref) } } }
    const pk = pickSchAt(sch, p, 4 / view.current.s)
    return pk?.k === 'wire' ? net(nl.wireNet[pk.i]) : null
  }
  const tip = (p: Vec2 | null, at?: Vec2) => {
    const u = p && at ? under(p) : null, key = u?.key ?? ''
    if (key === tipKey.current) return
    tipKey.current = key; clearTimeout(tipTimer.current)
    if (!u || !at) { setHov(null); return }
    // kurz warten, damit beim Überfahren nichts flackert
    tipTimer.current = window.setTimeout(() => setHov({ key, h: u.h, at }), hov ? 60 : 220)
  }

  /** Rechtsklick ohne laufendes Werkzeug */
  const openMenu = (e: React.MouseEvent) => {
    const p = toWorld(e), h = under(p)?.h, pk = pickAt(p), name = h?.kind === 'net' ? h.name : '', items: MenuItem[] = [], end = pinEndAt(p)
    const y = pk?.k === 'sym' && !isPowerDef(sch.defs[sch.symbols[pk.i].def]) ? sch.symbols[pk.i] : null, onNet = !!name && board.nets.some(n => n.toUpperCase() === name.toUpperCase())
    const before = hotNet >= 0 ? nl.nets[hotNet].name : '', mate = name && before && partnerNet(before, name) ? pairFrom(board, before, name) : null, pair = mate ?? (name ? partnerOf(board, name) : null)
    if (pk && !picks.some(s => sameSchPick(s, pk))) setSel([pk])
    if (y) items.push({ id: 'jump', label: `${y.ref} im Layout zeigen`, run: onPcb(y.ref) ? () => { onProbe?.(y.ref); if (!split) goLayout() } : undefined, why: onPcb(y.ref) ? undefined : 'noch nicht auf der Platine' })
    if (name) {
      const lit = before === name
      items.push({ id: 'hi', label: lit ? `Hervorhebung von ${name} aufheben` : `Netz ${name} hervorheben`, run: () => setHot(lit ? '' : name) })
      items.push({ id: 'netjump', label: 'Netz im Layout zeigen', run: onNet ? () => { setHot(name); if (!split) goLayout() } : undefined, why: onNet ? undefined : 'noch nicht auf der Platine' })
      if (pair && !side) items.push({ id: 'pair', label: `${pair.p} und ${pair.n} als Differenzpaar eintragen`, run: () => onChange(addPair(board, pair)) })
    }
    if (end && h?.kind === 'open' && !side) items.push({ id: 'nc', label: h.marked ? 'Marke „nicht angeschlossen" entfernen' : 'Pin als nicht angeschlossen markieren', run: () => setSch(toggleNc(sch, end)) })
    items.push({ id: 'fit', label: 'Ganzen Schaltplan zeigen', sep: true, run: fit })
    if (onSplit && !full) items.push({ id: 'split', label: split ? 'Geteilte Ansicht schließen' : 'Layout daneben zeigen', run: onSplit })
    tip(null); setMenu({ x: e.clientX, y: e.clientY, title: h?.kind === 'net' ? [h.pin, `Netz ${name}`].filter(Boolean).join(' · ') : h?.kind === 'open' ? h.pin : y ? y.ref : 'Schaltplan', items })
  }
  /** Zwei angeklickte Netze taugen als Paar, wenn keins davon Versorgung ist */
  const partnerNet = (a: string, b: string) => a !== b && ![a, b].some(n => /^[+]\d|^V(CC|DD|SS|IN|BUS|BAT|OUT)/i.test(n))
  // Beim Wechsel zur mitlaufenden Ansicht endet jedes Werkzeug
  useEffect(() => { if (side) { pickTool('select'); setMenu(null); setFull(false) } }, [side]) // eslint-disable-line react-hooks/exhaustive-deps
  // Fläche wird schmaler oder breiter: ein eingepasster Schaltplan bleibt eingepasst
  useEffect(() => { if (fitted.current !== view.current) return; const t = setTimeout(fit, 60); return () => clearTimeout(t) }, [split, side]) // eslint-disable-line react-hooks/exhaustive-deps
  // Netz aus dem Layout: ins Bild rücken, wenn kein Anschluss davon zu sehen ist
  useEffect(() => {
    if (hotNet < 0 || !netFocus || ptr.current) return
    const t = setTimeout(() => {
      const c = canvas.current; if (!c) return
      const v = view.current, at = nl.nets[hotNet]?.pins.flatMap(q => sch.symbols.filter(y => y.ref === q.ref).flatMap(y => symbolPins(sch, y).filter(x => x.pin.num === q.num).map(x => x.at))) ?? []
      if (at.length && !at.some(q => Math.abs(q.x - v.x) * v.s < c.clientWidth / 2 && Math.abs(q.y - v.y) * v.s < c.clientHeight / 2)) focus(at[0])
    }, 60)
    return () => clearTimeout(t)
  }, [netFocus]) // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: React.PointerEvent) => {
    const p = toWorld(e)
    tip(null)
    e.currentTarget.setPointerCapture(e.pointerId)
    const base = { sx: e.clientX, sy: e.clientY, moved: false, d: { x: 0, y: 0 }, empty: false }
    panned.current = false
    if (e.button !== 0) { ptr.current = { ...base, mode: 'pan' }; return }
    if (side) { const pk = pickAt(p); setSel(pk ? [pk] : []); setHot(nl.nets[netOf(pk)]?.name ?? ''); ptr.current = { ...base, mode: 'pan' }; return }
    if (placing) { place(p); return }
    if (tool === 'wire') { wireClick(p); return }
    if (tool === 'label') { if (!labelText.trim()) { setMsg('Rechts zuerst den Netznamen eintragen.'); return } setMsg(''); setSch(addLabel(sch, target(p).at, labelText)); return }
    if (tool === 'power') { if (!powerName.trim()) { setMsg('Rechts zuerst den Namen der Versorgung eintragen.'); return } setMsg(''); setSch(addPower(sch, powerName, target(p).at, ghostRot)); return }
    if (tool === 'nc') { const t = target(p); if (t.hit?.kind !== 'pin') { setMsg('Die Marke gehört auf das freie Ende eines Pins.'); return } setMsg(''); setSch(toggleNc(sch, t.at)); return }
    if (wire) { wireClick(p); return } // Draht, der an einem Pin begonnen wurde, weiterführen
    const pe = !e.shiftKey ? pinEndAt(p) : null
    if (pe) { startWire(pe); ptr.current = { ...base, mode: 'pin', a: pe }; return }
    const pk = pickAt(p)
    if (!pk) { ptr.current = { ...base, mode: 'box', empty: true, a: p, add: e.shiftKey }; return }
    if (e.shiftKey) setSel(picks.some(s => sameSchPick(s, pk)) ? picks.filter(s => !sameSchPick(s, pk)) : [...picks, pk])
    else if (!picks.some(s => sameSchPick(s, pk))) setSel([pk])
    setHot(nl.nets[netOf(pk)]?.name ?? '')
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
    } else if (tool === 'select' && !placing && !wire) { const r = canvas.current!.getBoundingClientRect(); tip(p, { x: e.clientX - r.left, y: e.clientY - r.top }) }
    requestDraw()
  }
  const up = (e: React.PointerEvent) => {
    const s = ptr.current; ptr.current = null
    if (!s) return
    panned.current = s.mode === 'pan' && s.moved && e.button === 2
    if (s.mode === 'drag' && s.moved) moveSel(snapGrid(s.d))
    else if (s.mode === 'box' && !s.moved) { if (!s.add) setSel([]); setHot('') }
    else if (s.mode === 'box' && s.a) { const got = picksInBox(sch, s.a, toWorld(e)); setSel(s.add ? [...picks, ...got.filter(g => !picks.some(q => sameSchPick(q, g)))] : got) }
    else if (s.mode === 'pin' && s.a) {
      // vom Pin gezogen: losgelassen auf Pin/Draht = fertig, sonst geht der Draht von dort aus weiter
      const t = target(toWorld(e))
      if (s.moved && (t.at.x !== s.a.x || t.at.y !== s.a.y)) { setSch(addWires(sch, wirePath(s.a, t))); fromPin.current = null; setWire(t.hit ? null : t.at) }
      setMsg(s.moved && t.hit ? '' : 'Draht vom Pin: weiter klicken für Knicke, Klick auf einen Pin oder Draht beendet, Esc bricht ab.')
    }
    requestDraw()
  }

  /** Karte erst, wenn der Schaltplan so groß ist, dass man sich darin verliert */
  const mapUseful = scene.parts.length > 24
  const stageSize = () => { const c = canvas.current; return c ? { w: c.clientWidth, h: c.clientHeight } : null }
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
  // erst beim Verlassen: jede Zwischenstufe würde die Platine umbauen und die Flächen neu füllen
  const num = (v: number, set: (n: number) => void, label: string) => <NumInput late min={BOARD_MIN} max={BOARD_MAX} step={1} value={Math.round(v * 100) / 100} aria-label={label} onCommit={set} onLimit={w => setMsg(boardLimitText(w === 'max'))} />
  const hint = placing ? `${placing.def.name}${multi ? ' – Teil ' + unitName(multi.unit) : ''} setzen: Klick platziert, R dreht, X spiegelt, Esc beendet.`
    : tool === 'select' ? 'Klick wählt aus, Ziehen verschiebt, auf freier Fläche zieht es einen Rahmen, vom Pin-Ende aus einen Draht. Rechte Maustaste verschiebt die Ansicht.'
      : tool === 'wire' ? (wire ? 'Klick setzt einen Knick; ein Klick auf einen Pin oder Draht beendet. K wechselt die Knickrichtung, Esc bricht ab.' : 'Auf einen Pin, einen Draht oder eine freie Stelle klicken, um zu beginnen.')
        : tool === 'label' ? 'Klick setzt den Netznamen auf einen Pin oder Draht. Gleiche Namen sind verbunden – auch ohne Draht.'
          : tool === 'power' ? 'Klick setzt das Versorgungssymbol, R dreht. Alle Symbole mit demselben Namen bilden ein Netz.'
            : 'Klick auf ein Pin-Ende markiert den Pin als bewusst nicht angeschlossen (erneuter Klick entfernt die Marke).'

  return (
    <div className={'layoutview' + (full ? ' schfull' : split ? side ? ' split side sch' : ' split sch' : '')}>
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
      <div className="layoutstage">
        <canvas ref={canvas} aria-label="Schaltplan" data-help={blk ? 'sch-blocks' : tool === 'wire' || tool === 'label' || tool === 'power' || tool === 'nc' ? 'sch-wire' : 'sch-basics'} className={tool === 'select' && !placing ? '' : 'cross'} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { hover.current = null; tip(null); requestDraw() }}
          onDoubleClick={e => { if (side) { onWork?.(); return } if (wire || tool !== 'select' || placing) { setWire(null); return } const pk = pickAt(toWorld(e)), y = pk?.k === 'sym' ? sch.symbols[pk.i] : null; if (y && !isPowerDef(sch.defs[y.def])) showInLayout(y.ref) }} onContextMenu={e => { e.preventDefault(); if (panned.current) { panned.current = false; return } if (wire || placing || tool !== 'select') { setWire(null); return } openMenu(e) }} />
        {side ? <SideHead title="Schaltplan" onWork={onWork} onSplit={onSplit} /> : <div className="viewbar">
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
          <button className="schprintbtn" disabled={!scene.box} onClick={() => setPrinting(true)} data-help="sch-print" title="Schaltplan drucken oder als PDF speichern, A4 oder A3 mit Schriftfeld (Strg+P)"><PrintIcon />Drucken …</button>
          {onSplit && !full && <button className={split ? 'on' : ''} aria-pressed={!!split} onClick={onSplit} data-help="split-view" title={split ? 'Geteilte Ansicht schließen' : 'Layout daneben zeigen'}>Geteilt</button>}
        </div>}
        {hov && stageSize() && <HoverCard h={hov.h} at={hov.at} stage={stageSize()!} />}
        {printing && <PrintDialog scene={scene} board={board} onClose={() => setPrinting(false)} onTitle={t => onChange({ ...boardRef.current, titleBlock: Object.values(t).some(Boolean) ? t : undefined })} />}
        {!sch.symbols.length && !placing && <div className="schempty"><b>Noch kein Schaltplan</b>Mit „Bauteil …" Bauteile aus der Bibliothek setzen, mit „Draht" verbinden und rechts „Mit der Platine abgleichen" – die Bauteile landen mit ihren Netzen im Layout.</div>}
        <div className="schbottom">
          {!side && <div className="layouthint" data-help={tool === 'select' ? 'sch-basics' : 'sch-wire'}>{msg ? <b>{msg}</b> : hint}<span ref={coords} /></div>}
          <div className="schnav">
            {scene.box && mapOn && mapUseful && <MiniMap scene={scene} box={scene.box} hot={hotNet} frame={mapFrame} onGo={(x, y) => { view.current = { ...view.current, x, y }; requestDraw() }} />}
            <ZoomBar label={pct} onZoom={zoomBy} onFit={fit} full={full} onFull={() => side ? onWork?.() : setFull(f => !f)} map={mapOn && mapUseful} mapUseful={mapUseful} onMap={() => { kept.map = !mapOn; setMapOn(!mapOn) }} />
          </div>
        </div>
      </div>
      {!side && <aside data-help="sch-basics">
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

        {hotNet >= 0 && <><h3 data-help="sch-wire">Hervorgehobenes Netz</h3>
          <dl className="schinfo"><div><dt className="mono">{nl.nets[hotNet].name}</dt><dd>{nl.nets[hotNet].pins.map(p => p.ref + '.' + p.num).join(', ') || 'ohne Anschluss'}</dd></div></dl>
          <div className="schnet"><button onClick={() => showInLayout('')} title={onNetFocus ? 'Ins Layout wechseln, das Netz bleibt dort hervorgehoben (G)' : 'Ins Layout wechseln (G)'}>Im Layout zeigen</button><button onClick={() => setHot('')} title="Hervorhebung aufheben (Esc)">Aufheben</button></div></>}
        <h3 data-help="sch-basics">Auswahl</h3>
        {!picks.length && <div className="hint">Nichts ausgewählt.</div>}
        {picks.length > 1 && <div className="hint">{picks.length} Elemente ausgewählt.</div>}
        {picks.length > 1 && pickRefs.length > 0 && <button className="wide" data-help="sch-fields" onClick={() => { setFieldDone(''); setFieldDlg({ select: pickRefs }) }}>Gewählte in der Tabelle bearbeiten</button>}
        {sym && symDef && one && !power && <>
          <label className="field"><span>Bezeichner</span><Commit value={sym.ref} onCommit={v => { const n = v.trim(); if (n !== sym.ref && boardOnlyRefs(board).includes(n)) { setMsg(`Bezeichner ${n} gehört ${board.footprints.some(f => f.ref === n && isFiducial(f)) ? 'einer Passermarke' : 'einem Prüfpunkt'} auf der Platine – bitte einen anderen wählen.`); return } if (!n || n === sym.ref) return; const r = renamePart(board, one.i, n); setMsg(r.map ? `${sym.ref} heißt jetzt auch auf der Platine ${n}.` : ''); onChange(r.board, r.map && { renamed: r.map }) }} /></label>
          <label className="field"><span>Wert</span><Commit value={sym.value} onCommit={v => { if (dupSym) setSch(patchSymbol(sch, one.i, { value: v })); else setFields([sym.ref], 'value', v) }} /></label>
          {symDef.units > 1 && <label className="field"><span>Teil</span><select value={sym.unit} onChange={e => setSch(patchSymbol(sch, one.i, { unit: +e.target.value }))}>{Array.from({ length: symDef.units }, (_, u) => <option key={u} value={u + 1}>{unitName(u + 1)}</option>)}</select></label>}
          <label className="field"><span>Footprint</span><Commit value={sym.footprint} placeholder="Bibliothek:Name" onCommit={v => setSch({ ...sch, symbols: sch.symbols.map(y => y.ref === sym.ref && y.def === sym.def ? { ...y, footprint: v.trim() } : y) })} /></label>
          <button className="wide" onClick={() => pickFootprint(sym.ref)}>Footprint aus der Bibliothek wählen …</button>
          <div className="hint" data-help="sch-fields">Bauform-Tausch auf der Platine: in der Bauteiltabelle oder beim Abgleich.</div>
          <Details info={partInfo(sym, symDef)} />
          <label className="field" data-help="sch-fields"><span>LCSC-Nr.</span><Commit value={lcscOf(partProps(sym, symDef) ?? {})} placeholder="z. B. C25804" onCommit={v => setFields([sym.ref], 'lcsc', v)} /></label>
          <label className="field" data-help="sch-fields"><span>nicht bestücken</span><input type="checkbox" checked={sch.symbols.some(y => y.ref === sym.ref && y.dnp)} onChange={e => setFields([sym.ref], 'dnp', e.target.checked)} /></label>
          {onPcb(sym.ref) && <button className="wide" onClick={() => showInLayout(sym.ref)} title="Dieses Bauteil auf der Platine zeigen (G oder Doppelklick)">Im Layout zeigen</button>}
          {symDef.props.ki_fp_filters && <div className="hint">Passende Bauformen laut Bibliothek: {symDef.props.ki_fp_filters}</div>}
          <div className="list padnets">{unitPins(symDef, sym.unit).map((p, i) => { const n = nl.pinNet.get(sym.ref + ':' + p.num); return <div key={i} className={n && n.toUpperCase() === hot.toUpperCase() ? 'item on' : 'item'} {...(n ? clickRow(() => setHot(n.toUpperCase() === hot.toUpperCase() ? '' : n)) : {})} title={n ? `Netz ${n} hervorheben` : undefined}><span>Pin {p.num}{p.name && p.name !== '~' ? ' · ' + pinLabel(p.name) : ''}</span><em className={n ? '' : 'dim'}>{n || 'offen'}</em></div> })}</div>
        </>}
        {sym && power && one && <label className="field"><span>Versorgung</span><Commit value={sym.value} onCommit={v => { if (v.trim()) setSch(patchSymbol(sch, one.i, { value: v.trim() })) }} /></label>}
        {lab && one && <label className="field"><span>Netzname</span><Commit value={lab.text} onCommit={v => { if (v.trim()) setSch({ ...sch, labels: sch.labels.map((l, i) => i === one.i ? { ...l, text: v.trim() } : l) }) }} /></label>}
        {one?.k === 'wire' && <dl className="kv"><dt>Draht</dt><dd>{wireSel ? wireSel.name : 'ohne Anschluss'}</dd></dl>}
        {picks.length > 0 && <div className="row">
          {picks.some(p => p.k === 'sym') && <><button onClick={rotateSel}>90° drehen</button><button onClick={mirrorSel}>Spiegeln</button></>}
          <button onClick={del}>Löschen</button>
        </div>}
        {picks.some(p => p.k === 'sym' && !isPowerDef(sch.defs[sch.symbols[p.i]?.def])) && <div className="dupbox" data-help="sch-connect">
          <span>Vervielfältigen</span>
          <NumInput min={1} max={32} value={dupN} onCommit={n => setDupN(Math.round(n))} title="Anzahl der Kopien" />
          <span>×</span>
          <div className="seg small">
            <button className={dupDir === 'right' ? 'on' : ''} onClick={() => setDupDir('right')} title="Kopien nebeneinander">→</button>
            <button className={dupDir === 'down' ? 'on' : ''} onClick={() => setDupDir('down')} title="Kopien untereinander">↓</button>
          </div>
          <button className="primary" onClick={() => { const r = duplicate(sch, picks, dupN, dupDir, undefined, board.footprints.map(f => f.ref)); setSch(r.sch); setSel(r.added); setMsg(`${dupN} Kopie${dupN === 1 ? '' : 'n'} angelegt.${r.shared.length ? ` Mit allen Kopien verbunden: ${r.shared.join(', ')}.` : ''}${r.own.length ? ` Je Kopie eigenes Netz: ${r.own.join(', ')}.` : ''}`) }} title="Auswahl samt Drähten, Netznamen und Versorgung N-mal kopieren (z. B. 8 LEDs mit Vorwiderstand)">Kopieren</button>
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
        {issues.length > 0 && <div className="list checks">{issues.slice(0, 200).map((k, i) => <div key={i} className={k.level === 'error' ? 'item short' : 'item'} {...clickRow(() => { if (k.at) focus(k.at) })} title={k.text}><span>{nl.issues.includes(k) ? '' : '⚑ '}{k.text}</span>{k.level === 'warn' ? <WaiveButton items={[ercWaivable(k)]} board={board} onChange={onChange} /> : <em>Fehler</em>}</div>)}</div>}
        {ercWaived.length > 0 && <details className="drcgroup waived"><summary><span>Freigegeben</span><em>{ercWaived.length}</em></summary>
          <div className="list checks">{ercWaived.map((w, i) => <div key={i} className="item waived" onClick={() => w.item.at && focus(w.item.at)} title={w.item.text}><span>{w.item.text}<small className="reason">Begründung: {w.waiver.reason}</small></span>
            <button className="link" onClick={e => { e.stopPropagation(); onChange({ ...board, waivers: removeWaiver(board.waivers, w.waiver.key) }) }}>Rückgängig</button></div>)}</div></details>}

        <h3 data-help="sch-fields">Bauteile</h3>
        <button className="wide" data-help="sch-fields" onClick={() => { setFieldDone(''); setFieldDlg({}) }}>Alle Bauteile als Tabelle …</button>
        {fieldDone ? <div className="hint"><b>{fieldDone}</b></div>
          : <div className="hint">Werte, Footprints, LCSC-Nummern und „nicht bestücken“ für viele Bauteile auf einmal – Schaltplan und Platine zugleich.</div>}
        {fieldDlg && <FieldTable board={board} select={fieldDlg.select} focus={fieldDlg.focus} filter={fieldDlg.filter} onClose={() => setFieldDlg(null)}
          onApply={(b, text) => { onChange(b); setFieldDlg(null); setFieldDone(text) }} />}

        <h3 data-help="sch-number">Bezeichner</h3>
        {renum ? <div className="advice" data-help="sch-number">
          <b>{renumPlan.changes.length ? `${renumPlan.changes.length} von ${renumPlan.parts} Bauteilen bekommen einen neuen Bezeichner` : 'Alles ist schon fortlaufend nummeriert'}</b>
          <div className="seg small">
            <button className={renum === 'rows' ? 'on' : ''} onClick={() => setRenum('rows')} title="Zeile für Zeile von oben, in jeder Zeile von links nach rechts">zeilenweise</button>
            <button className={renum === 'columns' ? 'on' : ''} onClick={() => setRenum('columns')} title="Spalte für Spalte von links, in jeder Spalte von oben nach unten">spaltenweise</button>
          </div>
          {renumPlan.changes.length > 0 && <div className="list checks">{renumPlan.changes.slice(0, 300).map((c, i) => <div key={i} className="item" onClick={() => { const y = c.syms?.length ? sch.symbols[c.syms[0]] : sch.symbols.find(q => q.ref === c.from); if (y) focus(y.at) }}><span>{c.from} → {c.to}</span></div>)}</div>}
          <div className="row">
            <button className="primary" disabled={!renumPlan.changes.length} onClick={() => { const r = renumber({ ...board, schematic: sch }, renumPlan); onChange(r.board, { renamed: r.map }); setRenum(null) }}>Übernehmen</button>
            <button onClick={() => setRenum(null)}>Abbrechen</button>
          </div>
        </div> : <>
          <button className="wide" disabled={!renumPlan.parts} onClick={() => setRenum('rows')}>Neu nummerieren …</button>
          <div className="hint">{renumPlan.changes.length ? `${renumPlan.changes.length} Bezeichner sind nicht fortlaufend. ` : ''}Zählt je Buchstabe von 1 an, in Leserichtung über das Blatt. Die Platine zieht mit, Lage und Kupfer bleiben.</div>
        </>}

        <h3 data-help="sch-wire">Netze</h3>
        {nl.nets.filter(n => n.pins.length > 1).length === 0 ? <div className="hint">Noch keine Verbindungen.</div>
          : <div className="list checks">{nl.nets.map((n, i) => n.pins.length > 1 ? <div key={i} className={i === hotNet ? 'item on' : 'item'} {...clickRow(() => setHot(i === hotNet ? '' : n.name))} title={n.pins.map(p => p.ref + '.' + p.num).join(', ')}><span>{n.name}</span><em>{n.pins.length} Pins</em></div> : null)}</div>}

        <h3 data-help="sch-sync">Platine</h3>
        {rect && <label className="field"><span>Größe (B × H)</span><span className="pair">{num(W, w => onChange(resized(board, w, H)), 'Breite in mm')}{num(H, h => onChange(resized(board, W, h)), 'Höhe in mm')}<em>mm</em></span></label>}
        <button className="primary wide" disabled={busy || !nl.parts.length} onClick={apply} data-help="sch-eco">{busy ? 'Lade Footprints …' : 'Mit der Platine abgleichen …'}</button>
        {eco ? <div className="advice" data-help="sch-eco">
          <b>{eco.plan.changes.length} Änderung{eco.plan.changes.length === 1 ? '' : 'en'} – auswählen, was übernommen wird</b>
          {eco.plan.shorts && <div className="advice err"><b>Kurzschluss im Schaltplan</b>{eco.plan.shorts.map((t, i) => <div key={i}>{t}</div>)}<div>Auf der Platine gäbe es danach nur noch eines dieser Netze. Besser erst im Schaltplan trennen.</div>
            <label className="check"><input type="checkbox" checked={!!eco.sure} onChange={e => setEco({ ...eco, sure: e.target.checked })} /><span>Das ist Absicht, trotzdem übernehmen</span></label></div>}
          <div className="list checks eco">{eco.plan.changes.map(c => {
            const checked = eco.choice[c.id] !== false, two = c.kind === 'value' || c.kind === 'footprint', d = eco.dir[c.id] ?? 'toBoard'
            return (
              <div key={c.id} className={`item${c.kind === 'pads' && c.copper === 'conflict' ? ' short' : ''}`} title={c.kind === 'pads' ? c.pads.map(p => `${p.ref}.${p.num}: ${p.from} → ${c.net}`).join(' · ') : undefined}>
                <label className="check"><input type="checkbox" checked={checked} onChange={e => setEco({ ...eco, choice: { ...eco.choice, ...Object.fromEntries([c.id, ...(c.kind === 'rename' ? c.with ?? [] : [])].map(id => [id, e.target.checked])) } })} /><span>{ecoText(c)}</span></label>
                {two && checked && <div className="seg small">
                  <button className={d === 'toBoard' ? 'on' : ''} onClick={() => setEco({ ...eco, dir: { ...eco.dir, [c.id]: 'toBoard' } })} title="Schaltplan gilt: Platine wird angepasst">→ Platine</button>
                  <button className={d === 'toSchematic' ? 'on' : ''} onClick={() => setEco({ ...eco, dir: { ...eco.dir, [c.id]: 'toSchematic' } })} title="Platine gilt: Schaltplan wird angepasst">→ Schaltplan</button>
                </div>}
              </div>)
          })}</div>
          {eco.plan.notes.map((n, i) => <div key={i}>{n}</div>)}
          <div className="row">
            <button className="primary" disabled={!!eco.plan.shorts && !eco.sure} onClick={runEco}>Übernehmen ({eco.plan.changes.filter(c => eco.choice[c.id] !== false).length})</button>
            <button onClick={() => setEco(null)}>Abbrechen</button>
          </div>
        </div>
          : ecoDone ? <div className={ecoDone.notes.length ? 'advice' : 'hint'}><b>{ecoDone.text}</b>{ecoDone.notes.map((n, i) => <div key={i}>{n}</div>)}</div>
          : <div className="hint">{nl.parts.length ? `${fresh} von ${nl.parts.length} Bauteilen fehlen noch auf der Platine. ` : ''}Zeigt erst alle Unterschiede (neue und überzählige Bauteile, Werte, Bauformen, Netze) und übernimmt nur, was du auswählst – Werte und Bauformen auch von der Platine in den Schaltplan. Umbenannte Netze behalten ihr Kupfer.</div>}
        <button className="wide" onClick={goLayout}>Zum Layout</button>

        <button className="primary wide" onClick={onSave} title={savePath ? `Speichern nach ${savePath} (Strg+S)` : 'Speichern … (Strg+S)'}>Projekt speichern (.boardlab)</button>
        {onSaveAs && <button className="wide" style={{ marginTop: 0 }} onClick={onSaveAs} title="Projekt unter neuem Namen oder an anderem Ort speichern (Strg+Umschalt+S)">Speichern unter …</button>}
        <div className="hint">Schaltplan und Platine stehen zusammen in der Projektdatei.</div>
      </aside>}
    </div>
  )
}
