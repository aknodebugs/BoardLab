import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Shape, Vec2 } from '@core/model'
import { arcPoints, padPolygon, pointInPoly } from '@core/geom'
import { runDrc } from '@core/drc'
import { DrcList, RulesEditor } from './rulesPanel'
import { AutoRouter } from './routePanel'
import { refillZones } from '@core/edit/pour'
import { refPrefixFor, type LibFootprint } from '@core/library/kicadLib'
import { boardCornerAt, cornerInfo, filletCorner, roundAllCorners } from '@core/edit/fillet'
import { addCutout, addPour, flipFootprint, insertOutlinePoint, moveItems, moveOutlinePoint, newPour, outlineAt, picksInRect, pourAt, rectOutline, removeCutout, removeOutlinePoint, removePour, roundedOutline, setOutline, updatePour, addNet, nextRef, placeFootprint, setPadNet, addTracks, addVia, corner45, footprintBox, moveFootprint, pickAt, removeItems, rotateFootprint, samePick, snapAt, trackPath, trackRun, usualVia, usualWidth, adoptNet, freeNetName, isFreeNet, mergeNet, type Pick, type SnapHit } from '@core/edit/edit'
import { bundleRoutes, meanderForLength, meanderPoints, meanderTrack, pathLength, routesToTracks, type BundleStart, type MeanderOptions } from '@core/edit/routeTools'
import { colorsOnly, netRules, rulesOf } from '@core/rules'
import { netBox, netIndexByName, netOnly } from '@core/edit/netOverview'
import { NetPanel, useNetView } from './netPanel'
import { applyOutline, importOutline } from '@core/import/outlineFile'
import { addTeardrops, addText, logoGraphics, newText, removeStitching, removeTeardrops, stitchCount, stitchVias, teardropCount, SILK_MIN } from '@core/edit/finish'
import { textStrokes } from '@core/export/strokeFont'
import { autoRouteNet, buildRouteGrid, fanoutPads, pathTracks, routeAround, viaFits, type RouteGrid } from '@core/edit/pathfind'
import { screenDelta, toBoard, toScreen, turned, viewMatrix, type View } from './viewXform'
import { neckedTracks } from '@core/edit/neck'
import { shoveRoute, type ShoveResult } from '@core/edit/shove'
import { routeAll } from '@core/edit/routeAll'
import { setNetCurrent, trackLoads, widenWeak } from '@core/current/ampacity'
import { lengthReport, matchLengths, netSpot, netsMatching, pairOf, partnerStart, setDiffPair, setLengthGroup, suggestPairs } from '@core/edit/lengths'
import { fmt, layerName } from './util'
import { useSketch, SKETCH_LAYERS, grabFocus } from './sketchMode'
import { LayerDialog, cuLabel, layerRoles } from './layerDialog'
import { LAYER_CHOICES, addPlanes, suggestPlanes, type LayerResult } from '@core/edit/layers'
import { isFiducial, isTestPoint } from '@core/model'
import { useTestpoints } from './testpointTool'
import type { CalcPreset, CalcTab } from './calcPanel'
import { removePair } from '@core/calc/apply'
import { useLabels, useCornerRound } from './labelTool'
import { addLogo, labelBox } from '@core/edit/labels'

type Tool = 'select' | 'route' | 'via' | 'pour' | 'outline' | 'cutout' | 'mark' | 'sketch'
/** Übliche Leiterbahnbreiten in mm (Auswahl, + / −) */
const WIDTHS = [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2, 2.5, 3]
/** free: frei gezogen, das Netz „Frei-n“ entsteht erst mit dem ersten gesetzten Stück (net ist dann schon sein künftiger Index) */
interface Route { net: number; layer: string; from: Vec2; w: number; free?: string }
const INNER = ['#46a758', '#f5a524', '#12a594', '#8e4ec6', '#d6409f']
export const layerColor = (b: Board, l: string) => l === 'F.Cu' ? '#e5484d' : l === 'B.Cu' ? '#3b82f6' : INNER[Math.max(0, b.copperLayers.indexOf(l) - 1) % INNER.length]
const layerLabel = (l: string) => SKETCH_LAYERS[l] ?? (l.endsWith('.Cu') ? 'Kupfer ' + layerName(l).toLowerCase() : l)
const BG = '#0c0f14'
/** Dauer des Aufleuchtens einer Auswahl in ms (drei Pulse) */
const FLASH_MS = 2100

function polyPath(path: Path2D, pts: Vec2[]) { if (pts.length < 2) return; path.moveTo(pts[0].x, pts[0].y); for (let i = 1; i < pts.length; i++) path.lineTo(pts[i].x, pts[i].y); path.closePath() }
function shapePath(path: Path2D, s: Shape) {
  if (s.t === 'line') { path.moveTo(s.a.x, s.a.y); path.lineTo(s.b.x, s.b.y) }
  else if (s.t === 'arc') { const p = arcPoints(s.a, s.m, s.b, 0.2); path.moveTo(p[0].x, p[0].y); for (let i = 1; i < p.length; i++) path.lineTo(p[i].x, p[i].y) }
  else if (s.t === 'circle') { path.moveTo(s.c.x + s.r, s.c.y); path.arc(s.c.x, s.c.y, s.r, 0, Math.PI * 2) }
  else polyPath(path, s.pts)
}

/** Zeichenfertige Geometrie einer Platine (wird nur bei Änderungen neu aufgebaut). cols: Netzfarbe je Netzindex (sonst Lagenfarbe). */
function buildGeo(b: Board, cols?: (string | undefined)[] | null) {
  const outline = new Path2D(); for (const l of b.outline) polyPath(outline, l)
  const zones = new Map<string, { col?: string; path: Path2D }[]>()
  for (const z of b.zones) {
    if (!z.layer.endsWith('.Cu')) continue
    const list = zones.get(z.layer) ?? []; zones.set(z.layer, list)
    z.polys.forEach((p, i) => { const path = new Path2D(); polyPath(path, p); for (const h of z.holes?.[i] ?? []) polyPath(path, h); list.push({ col: cols?.[z.net], path }) })
  }
  const tracks = new Map<string, Map<string, { col?: string; w: number; path: Path2D }>>()
  for (const t of b.tracks) {
    let m = tracks.get(t.layer); if (!m) tracks.set(t.layer, m = new Map())
    const col = cols?.[t.net], key = `${col ?? ''}|${t.w}`
    let g = m.get(key); if (!g) m.set(key, g = { col, w: t.w, path: new Path2D() })
    shapePath(g.path, t.m ? { t: 'arc', a: t.a, m: t.m, b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w })
  }
  const smd = new Map<string, Map<string, Path2D>>(), thru = new Path2D(), holes = new Path2D()
  const fps = b.footprints.map(f => {
    const all = new Path2D()
    for (const p of f.pads) {
      const poly = padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)
      const cu = p.layers.filter(l => l.endsWith('.Cu'))
      if (p.type !== 'np_thru' && poly.length) {
        polyPath(all, poly)
        if (cu.length === 1) { let m = smd.get(cu[0]); if (!m) smd.set(cu[0], m = new Map()); const k = cols?.[p.net] ?? ''; let s = m.get(k); if (!s) m.set(k, s = new Path2D()); polyPath(s, poly) } else if (cu.length) polyPath(thru, poly)
      }
      if (p.drill) { holes.moveTo(p.at.x + p.drill.d / 2, p.at.y); holes.arc(p.at.x, p.at.y, p.drill.d / 2, 0, Math.PI * 2) }
    }
    return all
  })
  const silk = { top: new Path2D(), bottom: new Path2D() }
  for (const g of [...b.graphics, ...b.footprints.flatMap(f => f.graphics)]) if (g.layer === 'F.SilkS') shapePath(silk.top, g.shape); else if (g.layer === 'B.SilkS') shapePath(silk.bottom, g.shape)
  for (const t of [...b.texts, ...b.footprints.flatMap(f => f.texts)]) {
    if (t.layer !== 'F.SilkS' && t.layer !== 'B.SilkS') continue
    const path = t.layer === 'F.SilkS' ? silk.top : silk.bottom
    for (const l of textStrokes(t).lines) { if (l.length < 2) continue; path.moveTo(l[0].x, l[0].y); for (let i = 1; i < l.length; i++) path.lineTo(l[i].x, l[i].y) }
  }
  const vias = new Path2D(), viaHoles = new Path2D()
  for (const v of b.vias) { vias.moveTo(v.at.x + v.d / 2, v.at.y); vias.arc(v.at.x, v.at.y, v.d / 2, 0, Math.PI * 2); viaHoles.moveTo(v.at.x + v.drill / 2, v.at.y); viaHoles.arc(v.at.x, v.at.y, v.drill / 2, 0, Math.PI * 2) }
  return { outline, zones, tracks, smd, thru, holes, fps, silk, vias, viaHoles }
}

/** Layout-Editor: 2D-Ansicht der Platine mit Auswahl, Verschieben, Leiterbahnen und Vias. */
export function LayoutEditor({ board, onChange, undo, redo, canUndo, canRedo, onSave, placing, onPlaced, openLibrary, probe, onProbe, goSchematic, netFocus, onNetFocus, goView, openCalc, spot }: {
  /** o.view: reine Anzeigeänderung (Farben) – Rechenergebnisse bleiben gültig */
  board: Board; onChange(b: Board, o?: { view?: boolean }): void; undo(): void; redo(): void; canUndo: boolean; canRedo: boolean; onSave(): void
  /** Bauteil aus der Bibliothek, das gerade am Mauszeiger hängt. */
  placing: LibFootprint | null; onPlaced(): void; openLibrary(): void
  /** Bauteil, das aus dem Schaltplan heraus gezeigt werden soll, und Rückmeldung der eigenen Auswahl. */
  probe?: string; onProbe?(ref: string): void; goSchematic?(): void
  /** Stelle, die gezeigt werden soll (Befund aus der Prüfung): Bauteil wählen bzw. dorthin zoomen; n wechselt bei jedem Klick */
  spot?: { at?: Vec2; ref?: string; n: number } | null
  /** Hervorgehobenes Netz (Name wie in board.nets, gehalten in der App) und Wechsel zur 3D-Ansicht */
  netFocus?: string; onNetFocus?(name: string): void; goView?(): void
  /** Rechner öffnen (Reiter und Vorbelegung) */
  openCalc?(t: CalcTab, p?: CalcPreset): void
}) {
  const [placeRot, setPlaceRot] = useState(0)
  const [newNet, setNewNet] = useState('')
  const ghost = useMemo(() => {
    if (!placing) return null
    const pads = new Path2D(), silk = new Path2D(), f = placing.footprint
    for (const p of f.pads) polyPath(pads, padPolygon(p.at, p.size, p.rot, p.shape, p.rratio))
    for (const g of f.graphics) if (/SilkS|Fab/.test(g.layer)) shapePath(silk, g.shape)
    return { pads, silk }
  }, [placing])
  const canvas = useRef<HTMLCanvasElement>(null), coords = useRef<HTMLSpanElement>(null)
  const view = useRef<View>({ x: 0, y: 0, s: 10 })
  const [viewTurn, setViewTurn] = useState({ rot: 0, flip: false })
  const [tool, setTool] = useState<Tool>('select')
  const [active, setActive] = useState(board.copperLayers[0])
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  /** Lage der Skizze (Umriss oder Bestückungsdruck) und Text, der gerade direkt auf der Platine getippt wird */
  const [skLayer, setSkLayer] = useState('Edge.Cuts')
  const [textAt, setTextAt] = useState<{ at: Vec2; text: string } | null>(null)
  const [grid, setGrid] = useState(0.1)
  const [width, setWidth] = useState(0)
  const [viaSize, setViaSize] = useState(() => usualVia(board))
  const [sel, setSel] = useState<Pick[]>([])
  const [route, setRoute] = useState<Route | null>(null)
  /** Paralleles Verlegen: gesammelte Startpunkte und der Weg der Bündelmitte */
  const [bundle, setBundle] = useState<{ starts: BundleStart[]; path: Vec2[]; gap?: number; pair?: string } | null>(null)
  // Längen und Paare
  const [lenAmp, setLenAmp] = useState(1)
  const [lenInfo, setLenInfo] = useState('')
  const [pairRoute, setPairRoute] = useState(true)
  const [ng, setNg] = useState({ name: '', nets: '', tol: 0.5, target: 0 })
  const [pgap, setPgap] = useState(0)
  const [mea, setMea] = useState({ open: false, amp: 1, pitch: 0, sides: 'both' as MeanderOptions['sides'], chamfer: true, target: 0 })
  const [diagFirst, setDiagFirst] = useState(false)
  const [msg, setMsg] = useState('')
  const [autoFill, setAutoFill] = useState(true)
  const [fillInfo, setFillInfo] = useState('')
  const [draft, setDraft] = useState<Vec2[] | null>(null)
  const [pourNet, setPourNet] = useState(() => Math.max(0, board.nets.findIndex(x => /^(GND|0V|VSS|AGND|DGND)$/i.test(x))))
  const [selPour, setSelPour] = useState(-1)
  const [rect, setRect] = useState({ w: 50, h: 30, r: 0 })
  /** Ecken runden wie im CAD: an = Klick auf eine Ecke rundet sie mit Radius r */
  const [fillet, setFillet] = useState({ on: false, r: 2 })
  const [olWidth, setOlWidth] = useState(0)
  const [olInfo, setOlInfo] = useState<{ err?: boolean; text: string } | null>(null)
  const olFile = useRef<HTMLInputElement>(null)
  const logoFile = useRef<HTMLInputElement>(null)
  const [fin, setFin] = useState({ ratio: 1, net: 0, pitch: 3, stagger: true, info: '' })
  const [mark, setMark] = useState({ text: '', size: 1.2, layer: 'F.SilkS', rot: 0, logoW: 12, logo: '', logoName: '' })
  const [avoid, setAvoid] = useState(true)
  const [shove, setShove] = useState(true)
  const [autoInfo, setAutoInfo] = useState('')
  const [layerDlg, setLayerDlg] = useState(0)
  const canFill = !!board.pours?.length
  /** Füllt die Kupferflächen neu; bei einem Fehler bleibt die alte Füllung stehen. */
  const fill = (b: Board): Board => {
    try { const r = refillZones(b); setFillInfo(r.pours + (r.pours === 1 ? ' Fläche' : ' Flächen') + ' in ' + r.ms + ' ms neu gefüllt' + (r.islandsRemoved ? ', ' + r.islandsRemoved + ' Inseln ohne Anschluss entfernt' : '')); return r.board }
    catch (e) { setFillInfo('Füllen fehlgeschlagen: ' + (e as Error).message); return b }
  }
  const commit = (b: Board) => onChange(autoFill && (canFill || b.pours?.length) ? fill(b) : b)
  /** Ecken von Umriss und Ausschnitten für das Abrunden: [Kontur, Index] – bei einer Rundung die Mitte des Bogens */
  const cornerHandles = useMemo(() => {
    if (!fillet.on) return [] as [number, number][]
    const out: [number, number][] = []
    board.outline.forEach((o, loop) => {
      const seen = new Set<number>()
      for (let i = 0; i < o.length; i++) {
        if (seen.has(i)) continue
        const c = cornerInfo(o, i); if (!c) continue
        c.idx.forEach(k => seen.add(k))
        out.push([loop, c.idx[Math.floor(c.idx.length / 2)]])
      }
    })
    return out
  }, [board.outline, fillet.on])
  const hover = useRef<Vec2 | null>(null)
  const panned = useRef(false)
  const ptr = useRef<{ mode: 'pan' | 'drag' | 'press' | 'box' | 'corner'; sx: number; sy: number; moved: boolean; d: Vec2; fp: number; empty: boolean; w0: Vec2; add: boolean; path?: number } | null>(null)

  // Netzübersicht: Netzfarben, hervorgehobenes Netz (nur als Name in der App gehalten) und Farbvorschau
  const nv = useNetView()
  const [previewColor, setPreviewColor] = useState<string | null>(null)
  // Netzfenster zu (Taste N, Knopf, ✕): keine Probefarbe stehen lassen
  useEffect(() => { if (!nv.open) setPreviewColor(null) }, [nv.open])
  const netColsAll = useMemo(() => netRules(board, rulesOf(board)).map(r => r.color), [board.nets, board.rules]) // eslint-disable-line react-hooks/exhaustive-deps
  const hasNetColors = netColsAll.some(Boolean)
  const netCols = nv.colors && hasNetColors ? netColsAll : null
  const hi = useMemo(() => netIndexByName(board, netFocus ?? ''), [board.nets, netFocus]) // eslint-disable-line react-hooks/exhaustive-deps
  const setHi = (n: number) => onNetFocus?.(n ? board.nets[n] : '')
  const geo = useMemo(() => buildGeo(board, netCols), [board, netCols])
  const hiGeo = useMemo(() => hi > 0 ? buildGeo(netOnly(board, hi), netCols) : null, [board, hi, netCols])
  useEffect(() => {
    if (!probe) return
    const i = board.footprints.findIndex(f => f.ref === probe)
    if (i < 0 || (sel.length === 1 && sel[0].k === 'fp' && sel[0].i === i)) return
    setSel([{ k: 'fp', i }]); setTool('select'); const f = board.footprints[i]
    const t = setTimeout(() => { view.current = { ...view.current, x: f.at.x, y: f.at.y, s: Math.max(view.current.s, 14) }; requestDraw() }, 30)
    return () => clearTimeout(t)
  }, [probe]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!spot) return
    const i = spot.ref ? board.footprints.findIndex(f => f.ref === spot.ref) : -1
    if (i >= 0) { setSel([{ k: 'fp', i }]); setTool('select') }
    const p = spot.at ?? (i >= 0 ? board.footprints[i].at : null)
    if (!p) return
    const t = setTimeout(() => { view.current = { ...view.current, x: p.x, y: p.y, s: Math.max(view.current.s, 20) }; requestDraw() }, 40)
    return () => clearTimeout(t)
  }, [spot?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => new Set(board.copperLayers.filter(l => !hidden.has(l))), [board.copperLayers, hidden])
  const check = useMemo(() => runDrc(board), [board])
  const [dT, setDT] = useState(10)
  const [cur, setCur] = useState({ net: 0, a: 1 })
  const [curInfo, setCurInfo] = useState('')
  const loads = useMemo(() => trackLoads(board, dT), [board, dT])
  /** Zu schmale Stücke verbreitern; die Regelprüfung zeigt danach, wo der Platz nicht reicht. */
  const widen = (net?: number) => {
    const before = check.violations.filter(v => v.severity === 'error' && (v.kind === 'clearance' || v.kind === 'short')).length
    const r = widenWeak(board, net, dT); if (!r.changed) return
    const after = runDrc(r.board).violations.filter(v => v.severity === 'error' && (v.kind === 'clearance' || v.kind === 'short')).length
    setCurInfo(`${r.changed} Stück${r.changed === 1 ? '' : 'e'} verbreitert.` + (after > before ? ` Dabei sind ${after - before} Abstandsfehler entstanden – dort fehlt Platz: Bahn verlegen oder mit Strg+Z zurück.` : ' Abstände passen weiter.'))
    commit(r.board)
  }
  const valid = (p: Pick) => p.i < (p.k === 'fp' ? board.footprints : p.k === 'track' ? board.tracks : board.vias).length
  const picks = sel.filter(valid)
  const selNet = route?.net ?? (picks.length === 1 ? (picks[0].k === 'track' ? board.tracks[picks[0].i].net : picks[0].k === 'via' ? board.vias[picks[0].i].net : 0) : 0)

  const snapG = (p: Vec2): Vec2 => ({ x: Math.round(p.x / grid) * grid, y: Math.round(p.y / grid) * grid })
  /** Nullpunkt der Koordinaten: Platinenecke links unten (y nach oben, wie Fusion/Altium), links oben (y nach unten) oder absolut wie in der Datei */
  const [origin, setOriginRaw] = useState<'bl' | 'tl' | 'abs'>(() => (localStorage.getItem('boardlab:origin') as 'bl' | 'tl' | 'abs') || 'bl')
  const setOrigin = (o: 'bl' | 'tl' | 'abs') => { setOriginRaw(o); localStorage.setItem('boardlab:origin', o) }
  const obb = Number.isFinite(board.bbox.minX) ? board.bbox : { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const toUser = (p: Vec2): Vec2 => origin === 'bl' ? { x: p.x - obb.minX, y: obb.maxY - p.y } : origin === 'tl' ? { x: p.x - obb.minX, y: p.y - obb.minY } : p
  const fromUser = (u: Vec2): Vec2 => origin === 'bl' ? { x: u.x + obb.minX, y: obb.maxY - u.y } : origin === 'tl' ? { x: u.x + obb.minX, y: u.y + obb.minY } : u
  const r3 = (n: number) => Math.round(n * 1000) / 1000
  /** zwei Zahlenfelder X / Y in Nutzerkoordinaten; set bekommt den neuen Punkt in Platinenkoordinaten */
  const xyFields = (p: Vec2, set: (q: Vec2) => void) => { const u = toUser(p); return <span className="pair">
    <input type="number" step={grid} value={r3(u.x)} title="X in mm" onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(fromUser({ x: v, y: u.y })) }} />
    <input type="number" step={grid} value={r3(u.y)} title="Y in mm" onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(fromUser({ x: u.x, y: v })) }} /><em>mm</em></span> }
  const [shift, setShift] = useState({ x: 0, y: 0 })
  const toWorld = (e: { clientX: number; clientY: number }): Vec2 => {
    const c = canvas.current!, r = c.getBoundingClientRect(), v = view.current
    return toBoard(v, e.clientX - r.left, e.clientY - r.top, r.width, r.height)
  }
  const skt = useSketch({ board, layer: skLayer, onChange, commit: b => commit(b), setMsg, view, canvas, requestDraw: () => requestDraw(), snapG })
  // Beschriftung anklicken und bearbeiten; Ecken runden wie im CAD (beides im Auswahlmodus)
  const labs = useLabels({ board, commit: b => commit(b), setMsg, view, canvas, requestDraw: () => requestDraw(), snapG, grid,
    vis: l => !hidden.has(l) && (!l.endsWith('.Cu') || visible.has(l)), onSelect: () => { setSel([]); setSelPour(-1) }, xy: xyFields })
  const corners = useCornerRound({ board, commit: b => commit(b), setMsg, view, canvas, requestDraw: () => requestDraw(), snapG, grid, radius: fillet.r, setRadius: r => setFillet(f => ({ ...f, r })) })
  const routeTarget = (p: Vec2, r: Route): { at: Vec2; hit: SnapHit | null } => {
    const tol = 8 / view.current.s, lay = new Set([r.layer])
    let hit = snapAt(board, p, tol, lay, freeRoute(r) ? undefined : r.net, true)
    // eine frei gezogene Bahn („Frei-n“) darf jede Bahn als Ziel haben – sie geht dann im Netz dieser Bahn auf
    if (!hit) { const any = snapAt(board, p, tol, lay); if (any && isFreeNet(board, any.net)) hit = any }
    return { at: hit ? hit.at : snapG(p), hit }
  }
  /** frei gezogene Bahn (eigenes Netz „Frei-n“) – endet sie auf Kupfer mit Netz, übernimmt der ganze Zug dieses Netz */
  const freeRoute = (r: Route) => !!r.free || isFreeNet(board, r.net)
  /** Bahn und Platine für das nächste Stück: Ziel mit fremdem Netz → der frei gezogene Zug gehört schon jetzt zu dessen Netz */
  const adoptTarget = (r: Route, hit: SnapHit | null): { r: Route; b: Board } => {
    const tn = hit?.net ?? 0
    if (!tn || tn === r.net) return { r, b: board }
    if (!freeRoute(r)) {
      // Ziel ist frei gezogen: es geht im Netz dieser Bahn auf
      if (!isFreeNet(board, tn)) return { r, b: board }
      const key = [tn, r.net].join('>'), c = adoptRef.current
      const b = c && c.src === board && c.key === key ? c.b : mergeNet(board, tn, r.net)
      adoptRef.current = { src: board, key, b }
      return { r, b }
    }
    const key = [r.net, tn].join('>'), c = adoptRef.current
    const b = r.free ? board : c && c.src === board && c.key === key ? c.b : mergeNet(board, r.net, tn)
    if (!r.free) adoptRef.current = { src: board, key, b }
    return { r: { ...r, net: tn, free: undefined }, b }
  }
  const zoneNetAt = (p: Vec2) => board.zones.find(z => z.filled && z.net && visible.has(z.layer) && z.polys.some((poly, i) => pointInPoly(p.x, p.y, poly) && !(z.holes?.[i]?.some(h => pointInPoly(p.x, p.y, h)))))?.net ?? 0

  /** Ansicht auf ein Rechteck einpassen (margin in mm, zusammen für beide Seiten); free = freier Streifen der Zeichenfläche in px */
  const fitBox = (bb: { minX: number; minY: number; maxX: number; maxY: number }, margin: number, maxS = Infinity, free?: { x0: number; x1: number }) => {
    const c = canvas.current; if (!c) return
    let w = Math.max(1, bb.maxX - bb.minX), h = Math.max(1, bb.maxY - bb.minY)
    if (turned(view.current)) [w, h] = [h, w]
    const fw = free ? free.x1 - free.x0 : c.clientWidth
    const s = Math.min(maxS, fw / (w + margin), c.clientHeight / (h + margin))
    const nv0 = { ...view.current, x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2, s }
    // Mitte des freien Streifens statt Mitte der Zeichenfläche
    const d = free ? screenDelta(nv0, (free.x0 + free.x1) / 2 - c.clientWidth / 2, 0) : { x: 0, y: 0 }
    view.current = { ...nv0, x: nv0.x - d.x, y: nv0.y - d.y }
    requestDraw()
  }
  const fit = () => {
    // auch Bauteile zeigen, die (noch) neben der Platine liegen, z. B. frisch aus dem Schaltplan übernommene
    const bb = { ...board.bbox }
    for (const f of board.footprints) { const [x0, y0, x1, y1] = footprintBox(f); bb.minX = Math.min(bb.minX, x0); bb.minY = Math.min(bb.minY, y0); bb.maxX = Math.max(bb.maxX, x1); bb.maxY = Math.max(bb.maxY, y1) }
    fitBox(bb, 8)
  }
  /** Netz zeigen: neben Lagenleiste und Netzübersicht einpassen, höchstens 60 Pixel je mm */
  const focusNet = (n: number) => {
    const bb = netBox(board, n), c = canvas.current; if (!bb || !c) return
    const st = c.getBoundingClientRect(), stage = c.parentElement
    const lb = stage?.querySelector('.layerbar')?.getBoundingClientRect(), pn = stage?.querySelector('.netpanel')?.getBoundingClientRect()
    const free = { x0: lb ? lb.right - st.left : 0, x1: pn ? pn.left - st.left : st.width }
    fitBox(bb, 3, 60, free.x1 - free.x0 >= 200 ? free : undefined)
  }
  /** Ansicht drehen: Mitte bleibt, Platine wird nicht verändert. */
  const turnView = (deg: number) => {
    const rot = (((view.current.rot ?? 0) + deg) % 360 + 360) % 360
    view.current = { ...view.current, rot }; setViewTurn(t => ({ ...t, rot })); requestDraw()
  }
  /** Von unten ansehen: gespiegelt, untere Lage aktiv und obenauf; zurück ebenso. */
  const flipView = () => {
    const flip = !view.current.flip
    view.current = { ...view.current, flip }; setViewTurn(t => ({ ...t, flip }))
    const l = flip ? board.copperLayers[board.copperLayers.length - 1] : board.copperLayers[0]
    setActive(l); show(l); setRoute(null)
    setMsg(flip ? 'Ansicht von unten: alles gespiegelt, wie wenn du die Platine umdrehst. Untere Lage und unterer Druck liegen obenauf.' : 'Ansicht von oben.')
    requestDraw()
  }
  const focus = (p: Vec2) => { view.current = { ...view.current, x: p.x, y: p.y, s: Math.max(view.current.s, 25) }; flash({ at: p }, false); requestDraw() }
  /**
   * Gewähltes kurz aufleuchten lassen: drei helle Pulse mit Leuchtrand, danach bleibt die normale Markierung.
   * Liegt es außerhalb des Bildes, schwenkt die Ansicht hin (pan = true).
   */
  const flashRef = useRef<{ t0: number; tracks: number[]; vias: number[]; fps: number[]; boxes: { minX: number; minY: number; maxX: number; maxY: number }[]; at?: Vec2 } | null>(null)
  const flash = (t: { tracks?: number[]; vias?: number[]; fps?: number[]; boxes?: { minX: number; minY: number; maxX: number; maxY: number }[]; at?: Vec2 }, pan = true) => {
    const f = { t0: performance.now(), tracks: t.tracks ?? [], vias: t.vias ?? [], fps: t.fps ?? [], boxes: t.boxes ?? [], at: t.at }
    if (!f.tracks.length && !f.vias.length && !f.fps.length && !f.boxes.length && !f.at) return
    flashRef.current = f
    if (pan && canvas.current) {
      // Ausdehnung des Hervorgehobenen; ist nichts davon im Bild, dorthin schwenken
      const pts: Vec2[] = [...f.tracks.flatMap(i => board.tracks[i] ? [board.tracks[i].a, board.tracks[i].b] : []), ...f.vias.flatMap(i => board.vias[i] ? [board.vias[i].at] : []), ...f.fps.flatMap(i => board.footprints[i] ? [board.footprints[i].at] : []), ...f.boxes.flatMap(b => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.maxY }]), ...(f.at ? [f.at] : [])]
      const c = canvas.current, r = c.getBoundingClientRect(), v = view.current
      const inside = pts.some(p => { const q = toScreen(v, p, r.width, r.height); return q.x > 20 && q.y > 20 && q.x < r.width - 20 && q.y < r.height - 20 })
      if (pts.length && !inside) { const x = pts.reduce((a, p) => a + p.x, 0) / pts.length, y = pts.reduce((a, p) => a + p.y, 0) / pts.length; view.current = { ...v, x, y } }
    }
    const tick = () => { requestDraw(); if (flashRef.current === f && performance.now() - f.t0 < FLASH_MS) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }

  const draw = () => {
    const c = canvas.current; if (!c) return
    const ctx = c.getContext('2d')!, dpr = window.devicePixelRatio || 1, W = c.clientWidth, H = c.clientHeight
    if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr) }
    const v = view.current, px = 1 / v.s
    const world = () => ctx.setTransform(...viewMatrix(v, W, H, dpr))
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 1; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H)
    world()
    ctx.fillStyle = '#141b24'; ctx.fill(geo.outline, 'evenodd')
    // Raster
    if (grid * v.s >= 14) {
      const R = Math.max(W, H) / 2 * px, x0 = Math.ceil((v.x - R) / grid), x1 = Math.floor((v.x + R) / grid), y0 = Math.ceil((v.y - R) / grid), y1 = Math.floor((v.y + R) / grid)
      ctx.fillStyle = '#ffffff22'
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ctx.fillRect(x * grid - px / 2, y * grid - px / 2, px, px)
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    const silkB = () => { if (!hidden.has('B.SilkS')) { ctx.strokeStyle = '#b48cff'; ctx.globalAlpha = v.flip ? 0.9 : 0.5; ctx.lineWidth = 0.12; ctx.stroke(geo.silk.bottom); ctx.globalAlpha = 1 } }
    const silkT = () => { if (!hidden.has('F.SilkS')) { ctx.strokeStyle = '#e8e8e8'; ctx.globalAlpha = v.flip ? 0.3 : 0.55; ctx.lineWidth = 0.12; ctx.stroke(geo.silk.top); ctx.globalAlpha = 1 } }
    // von unten gesehen liegt der obere Druck hinten, der untere vorn
    if (v.flip) silkT(); else silkB()
    // Kupferlagen von unten nach oben, die aktive zuletzt
    const order = (v.flip ? board.copperLayers.filter(l => visible.has(l)) : board.copperLayers.filter(l => visible.has(l)).reverse()).sort((a, b) => (a === active ? 1 : 0) - (b === active ? 1 : 0))
    // full: hervorgehobenes Netz in voller Deckkraft; over: Farbe der Vorschau statt Netz- oder Lagenfarbe
    const copper = (g: typeof geo, full = false, over?: string | null) => { for (const l of order) {
      const col = layerColor(board, l)
      ctx.globalAlpha = full ? 0.6 : l === active ? 0.3 : 0.16
      for (const z of g.zones.get(l) ?? []) { ctx.fillStyle = over || z.col || col; ctx.fill(z.path, 'evenodd') }
      ctx.globalAlpha = full ? 1 : l === active ? 0.95 : 0.55
      for (const t of g.tracks.get(l)?.values() ?? []) { ctx.strokeStyle = over || t.col || col; ctx.lineWidth = t.w; ctx.stroke(t.path) }
      const s = g.smd.get(l); if (s) { ctx.globalAlpha = full || l === active ? 1 : 0.6; for (const [k, path] of s) { ctx.fillStyle = over || k || col; ctx.fill(path) } }
    } }
    copper(geo)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#c9a227'; ctx.fill(geo.thru)
    ctx.fillStyle = '#b9bec7'; ctx.fill(geo.vias)
    ctx.fillStyle = BG; ctx.fill(geo.holes); ctx.fill(geo.viaHoles)
    if (v.flip) silkB(); else silkT()
    if (!hidden.has('Edge.Cuts')) { ctx.strokeStyle = '#d9c36a'; ctx.globalAlpha = tool === 'sketch' && skLayer === 'Edge.Cuts' ? 0.35 : 1; ctx.lineWidth = 1.5 * px; ctx.stroke(geo.outline); ctx.globalAlpha = 1 }
    // Hervorgehobenes Netz (Netzübersicht): alles andere abdunkeln, das Netz in voller Deckkraft darüber
    if (hiGeo) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.globalAlpha = 0.6; ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H); world()
      copper(hiGeo, true, previewColor)
      ctx.globalAlpha = 1
      ctx.fillStyle = '#c9a227'; ctx.fill(hiGeo.thru)
      ctx.fillStyle = '#b9bec7'; ctx.fill(hiGeo.vias)
      ctx.fillStyle = BG; ctx.fill(hiGeo.holes); ctx.fill(hiGeo.viaHoles)
    }

    // Pads und Vias des aktiven bzw. hervorgehobenen Netzes markieren (Ziele beim Verlegen)
    const ringNet = selNet || hi
    if (ringNet) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5 * px
      for (const f of board.footprints) for (const p of f.pads) if (p.net === ringNet) { const r = Math.max(p.size.x, p.size.y) / 2 + 3 * px; ctx.beginPath(); ctx.arc(p.at.x, p.at.y, r, 0, Math.PI * 2); ctx.stroke() }
    }
    // Strom je Leiterbahn: zu schmale Stücke rot, knappe gelb
    for (const n of loads) {
      const mark = (idx: number[], col: string, grow = 0) => {
        if (!idx.length) return
        ctx.strokeStyle = col; ctx.globalAlpha = 1
        for (const i of idx) {
          const t = board.tracks[i]; if (!t || !visible.has(t.layer)) continue
          const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]
          ctx.lineWidth = Math.max(t.w, 3 * px) + grow; ctx.beginPath(); pts.forEach((q, k) => k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke()
        }
      }
      mark(n.tight, '#ffd24a'); mark(n.weak, '#ffffff', 4 * px); mark(n.weak, '#ff1f1f')
      ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 1.5 * px
      for (const i of n.weakVias) { const v = board.vias[i]; if (v) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() } }
    }
    ctx.globalAlpha = 1
    // Offene Verbindungen – in der Netzfarbe; ist ein Netz hervorgehoben, die anderen blass und seine gelb obenauf
    const wires = new Map<string, Path2D>()
    for (const a of check.airwires) { if (hi && a.net === hi) continue; const k = netCols?.[a.net] ?? '#f2f2f2'; let w = wires.get(k); if (!w) wires.set(k, w = new Path2D()); w.moveTo(a.a.x, a.a.y); w.lineTo(a.b.x, a.b.y) }
    ctx.lineWidth = px; ctx.globalAlpha = hi ? 0.2 : 0.85
    for (const [k, w] of wires) { ctx.strokeStyle = k; ctx.stroke(w) }
    if (hi) {
      ctx.strokeStyle = '#ffd24a'; ctx.lineWidth = 2 * px; ctx.globalAlpha = 1; ctx.beginPath()
      for (const a of check.airwires) if (a.net === hi) { ctx.moveTo(a.a.x, a.a.y); ctx.lineTo(a.b.x, a.b.y) }
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    tps.draw(ctx, px)
    // Abstandsfunde
    for (const k of check.violations) {
      if (k.kind === 'open' || k.kind === 'rules' || k.kind === 'board') continue
      const r = Math.max(0.35, 7 * px), err = k.severity === 'error'
      ctx.strokeStyle = k.kind === 'short' ? '#ff4d4d' : err ? '#ff8a3d' : '#ffd24a'; ctx.lineWidth = (err ? 2 : 1.2) * px; ctx.globalAlpha = err ? 1 : 0.7
      ctx.beginPath(); ctx.arc(k.at.x, k.at.y, err ? r : r * 0.7, 0, Math.PI * 2); if (err) { ctx.moveTo(k.at.x - r * 0.6, k.at.y - r * 0.6); ctx.lineTo(k.at.x + r * 0.6, k.at.y + r * 0.6) } ctx.stroke()
    }
    ctx.globalAlpha = 1
    // Umrisse der Kupferflächen (Vorgabe, nicht die Füllung)
    board.pours?.forEach((q, i) => {
      if (!visible.has(q.layer)) return
      const path = new Path2D(); polyPath(path, q.outline)
      ctx.strokeStyle = i === selPour ? '#ffffff' : layerColor(board, q.layer); ctx.globalAlpha = i === selPour ? 1 : 0.55; ctx.lineWidth = (i === selPour ? 2 : 1) * px; ctx.setLineDash([6 * px, 4 * px]); ctx.stroke(path); ctx.setLineDash([])
    })
    ctx.globalAlpha = 1
    // Auswahl
    const drag = ptr.current?.mode === 'drag' && ptr.current.moved ? ptr.current : null
    const dd = drag ? dragDelta(drag) : null
    if (dd) {
      // Vorschau des Ergebnisses: alles, was sich an Leiterbahnen ändert (mitgezogene und am Pad gehaltene Enden eingeschlossen)
      const pv = moveItems(board, picks, dd), old = new Set(board.tracks)
      ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.9
      for (const t of pv.tracks) if (!old.has(t)) { ctx.lineWidth = Math.max(t.w, 2 * px); ctx.beginPath(); ctx.moveTo(t.a.x, t.a.y); ctx.lineTo(t.b.x, t.b.y); ctx.stroke() }
      ctx.globalAlpha = 1
    }
    for (const p of picks) {
      ctx.strokeStyle = '#ffffff'; ctx.fillStyle = '#ffffff'
      if (dd && p.k === 'track') continue
      if (dd && p.k !== 'fp') { ctx.save(); ctx.translate(dd.x, dd.y) }
      if (p.k === 'track') { const t = board.tracks[p.i]; const path = new Path2D(); shapePath(path, t.m ? { t: 'arc', a: t.a, m: t.m, b: t.b, w: t.w } : { t: 'line', a: t.a, b: t.b, w: t.w }); ctx.lineWidth = Math.max(t.w, 2 * px); ctx.globalAlpha = 0.9; ctx.stroke(path); ctx.globalAlpha = 1 }
      else if (p.k === 'via') { const q = board.vias[p.i]; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + 2 * px, 0, Math.PI * 2); ctx.stroke() }
      else {
        const f = board.footprints[p.i], [x0, y0, x1, y1] = footprintBox(f)
        ctx.save()
        if (dd) ctx.translate(dd.x, dd.y)
        ctx.globalAlpha = 0.45; ctx.fill(geo.fps[p.i]); ctx.globalAlpha = 1
        ctx.lineWidth = 1.5 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.strokeRect(x0 - 0.2, y0 - 0.2, x1 - x0 + 0.4, y1 - y0 + 0.4); ctx.setLineDash([])
        ctx.restore()
      }
      if (dd && p.k !== 'fp') ctx.restore()
    }
    const h = hover.current
    // Auswahlrahmen
    const bx = ptr.current?.mode === 'box' && ptr.current.moved && h ? ptr.current : null
    if (bx && h) { ctx.strokeStyle = '#7fb4ff'; ctx.fillStyle = '#7fb4ff22'; ctx.lineWidth = px; ctx.setLineDash([4 * px, 3 * px]); ctx.fillRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.strokeRect(bx.w0.x, bx.w0.y, h.x - bx.w0.x, h.y - bx.w0.y); ctx.setLineDash([]) }
    // Vieleck, das gerade gezeichnet wird (Kupferfläche, Umriss, Ausschnitt)
    if (draft) {
      const at = h ? snapG(h) : null
      ctx.strokeStyle = tool === 'pour' ? layerColor(board, active) : '#d9c36a'; ctx.lineWidth = 1.5 * px; ctx.beginPath()
      draft.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); if (at && draft.length) ctx.lineTo(at.x, at.y); ctx.stroke()
      if (at && draft.length > 1) { ctx.globalAlpha = 0.4; ctx.setLineDash([4 * px, 3 * px]); ctx.beginPath(); ctx.moveTo(at.x, at.y); ctx.lineTo(draft[0].x, draft[0].y); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1 }
      ctx.fillStyle = '#ffffff'; for (const q of draft) ctx.fillRect(q.x - 2.5 * px, q.y - 2.5 * px, 5 * px, 5 * px)
    }
    // Griffe an den Ecken der Platine
    if (tool === 'outline' && !draft && fillet.on && !corners.active) {
      const hit = h ? boardCornerAt(board, h, 10 * px) : null
      const f = hit ? filletCorner(board.outline[hit.loop], hit.i, fillet.r) : null
      if (f?.ok) { const path = new Path2D(); polyPath(path, f.pts); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.setLineDash([4 * px, 3 * px]); ctx.stroke(path); ctx.setLineDash([]) }
      // Griffe: je echte Ecke einer, je Rundung einer in der Mitte des Bogens (nicht an jeder Stützstelle)
      for (const [loop, idx] of cornerHandles) {
        const q = board.outline[loop]?.[idx]; if (!q) continue
        ctx.fillStyle = '#d9c36a'; ctx.beginPath(); ctx.arc(q.x, q.y, 3.5 * px, 0, Math.PI * 2); ctx.fill()
      }
      if (hit) { const q = board.outline[hit.loop][hit.i]; ctx.fillStyle = f?.ok ? '#ffffff' : '#ff6b6b'; ctx.beginPath(); ctx.arc(q.x, q.y, 5 * px, 0, Math.PI * 2); ctx.fill() }
    } else if (tool === 'outline' && !draft && board.outline[0]) {
      const cs = ptr.current?.mode === 'corner' ? ptr.current : null, o = board.outline[0]
      const pts = cs && h ? o.map((q, i) => i === cs.fp ? snapG(h) : q) : o
      if (cs) { const path = new Path2D(); polyPath(path, pts); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.5 * px; ctx.stroke(path) }
      ctx.fillStyle = '#d9c36a'; ctx.strokeStyle = '#000000'; ctx.lineWidth = px
      for (const q of pts) { ctx.fillRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px); ctx.strokeRect(q.x - 3.5 * px, q.y - 3.5 * px, 7 * px, 7 * px) }
    }
    // Mäander-Vorschau an der ausgewählten Leiterbahn
    if (meaPts && !dd) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(px, meaTrack!.w * 0.5); ctx.globalAlpha = 0.9; ctx.beginPath(); meaPts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1 }
    // Paralleles Verlegen: Startpunkte und Vorschau des Bündels
    if (bundle) {
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px
      for (const q of bundle.starts) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
      const pp = h && !(ptr.current?.mode === 'pan') ? bundlePath(bundle, snapG(h)) : bundle.path
      if (pp.length) for (const r of bundleRoutes(bundle.starts, pp, bundle.gap ?? bundleGap(bundle.starts), diagFirst)) {
        ctx.strokeStyle = layerColor(board, r.layer); ctx.lineWidth = r.w; ctx.globalAlpha = 0.8; ctx.beginPath(); r.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke(); ctx.globalAlpha = 1
      }
    }
    // Vorschau beim Verlegen
    const xt = route && h ? crossTarget(h, route) : null, vp = route && xt ? autoVia(route, xt) : null
    if (route && h && vp) {
      // Vorschau Lagenwechsel: beide Stücke in ihren Lagenfarben, dazu das geplante Via
      ctx.lineJoin = 'round'; ctx.globalAlpha = 0.8
      for (const g of vp.legs) { ctx.strokeStyle = layerColor(board, g.layer); ctx.lineWidth = route.w; ctx.beginPath(); g.pts.forEach((q, i) => i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
      ctx.globalAlpha = 1; ctx.fillStyle = '#c9ced8'; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.d / 2, 0, Math.PI * 2); ctx.fill()
      ctx.fillStyle = BG; ctx.beginPath(); ctx.arc(vp.at.x, vp.at.y, viaSize.drill / 2, 0, Math.PI * 2); ctx.fill()
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt!.at.x, xt!.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
    } else if (route && h && xt) {
      ctx.strokeStyle = '#ff5d5d'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(xt.at.x, xt.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke()
    } else if (route && h) {
      const t = routeTarget(h, route), ad = adoptTarget(route, t.hit), rp = routePts(ad.r, t.at, ad.b)
      if (rp.shove) {
        // geschobene Bahnen: alte Lage ausblenden, neue Lage zeigen
        ctx.strokeStyle = BG; ctx.globalAlpha = 1
        for (const o of rp.shove.removed) { ctx.lineWidth = o.w + 2 * px; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
        ctx.strokeStyle = layerColor(board, route.layer); ctx.globalAlpha = 0.95
        for (const o of rp.shove.added) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
        ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.5; ctx.setLineDash([3 * px, 3 * px]); ctx.lineWidth = 1 * px
        for (const o of rp.shove.added) { ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
        ctx.setLineDash([]); ctx.globalAlpha = 1
      }
      // wie es gesetzt wird: am kleinen Pad schon schmal (Einschnürung)
      ctx.strokeStyle = rp.blocked ? '#ff5d5d' : layerColor(board, route.layer); ctx.globalAlpha = 0.75; ctx.lineCap = 'round'
      for (const o of neckedTracks(ad.b, rp.pts, route.layer, route.w, ad.r.net).tracks) { ctx.lineWidth = o.w; ctx.beginPath(); ctx.moveTo(o.a.x, o.a.y); ctx.lineTo(o.b.x, o.b.y); ctx.stroke() }
      ctx.globalAlpha = 1
      if (t.hit) { ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(t.at.x, t.at.y, 6 * px, 0, Math.PI * 2); ctx.stroke() }
    } else if (h && (tool === 'route' || tool === 'via')) {
      const hit = snapAt(board, h, 8 * px, visible), at = hit ? hit.at : snapG(h)
      ctx.strokeStyle = hit ? '#ffffff' : '#ffffff80'; ctx.lineWidth = 1.5 * px; ctx.beginPath(); ctx.arc(at.x, at.y, tool === 'via' ? viaSize.d / 2 : 6 * px, 0, Math.PI * 2); ctx.stroke()
    }
    // Bauteil aus der Bibliothek am Mauszeiger
    if (placing && ghost && h) {
      const at = snapG(h)
      ctx.save(); ctx.translate(at.x, at.y); ctx.rotate(-placeRot * Math.PI / 180)
      ctx.globalAlpha = 0.75; ctx.fillStyle = '#ffffff'; ctx.fill(ghost.pads)
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.1; ctx.globalAlpha = 0.6; ctx.stroke(ghost.silk)
      ctx.restore(); ctx.globalAlpha = 1
    }
    labs.draw(ctx, px)
    // Aufleuchten der Auswahl
    const fl = flashRef.current, age = fl ? performance.now() - fl.t0 : Infinity
    if (fl && age < FLASH_MS) {
      const k = 0.5 - 0.5 * Math.cos(age / FLASH_MS * 3 * 2 * Math.PI), fade = 1 - age / FLASH_MS * 0.4
      ctx.save(); ctx.lineCap = 'round'; ctx.shadowColor = '#7fd1ff'; ctx.shadowBlur = 18 * k; ctx.globalAlpha = (0.35 + 0.65 * k) * fade
      ctx.strokeStyle = '#ffffff'
      for (const i of fl.tracks) { const t = board.tracks[i]; if (!t) continue; ctx.lineWidth = t.w + (3 + 5 * k) * px; ctx.beginPath(); (t.m ? arcPoints(t.a, t.m, t.b, 0.2) : [t.a, t.b]).forEach((q, j) => j ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke() }
      ctx.lineWidth = (2 + 2 * k) * px
      for (const i of fl.vias) { const q = board.vias[i]; if (q) { ctx.beginPath(); ctx.arc(q.at.x, q.at.y, q.d / 2 + (3 + 5 * k) * px, 0, Math.PI * 2); ctx.stroke() } }
      for (const i of fl.fps) { const f = board.footprints[i]; if (!f) continue; const [x0, y0, x1, y1] = footprintBox(f), g = (3 + 6 * k) * px; ctx.strokeRect(x0 - g, y0 - g, x1 - x0 + 2 * g, y1 - y0 + 2 * g) }
      for (const b of fl.boxes) { const g = (3 + 6 * k) * px; ctx.strokeRect(b.minX - g, b.minY - g, b.maxX - b.minX + 2 * g, b.maxY - b.minY + 2 * g) }
      if (fl.at) { ctx.strokeStyle = '#ffd24a'; ctx.shadowColor = '#ffd24a'; for (const rr of [8, 16]) { ctx.beginPath(); ctx.arc(fl.at.x, fl.at.y, (rr + 14 * ((age / 700) % 1)) * px, 0, Math.PI * 2); ctx.stroke() } }
      ctx.restore()
    }
    if (tool === 'select' || (tool === 'outline' && fillet.on)) corners.draw(ctx, px, h)
    // Bauteilnamen
    if (v.s >= 9) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      for (const f of board.footprints) {
        if (!f.ref) continue
        const { x, y } = toScreen(v, f.at, W, H)
        if (x < -20 || y < -20 || x > W + 20 || y > H + 20) continue
        ctx.fillStyle = '#000000a0'; const tw = ctx.measureText(f.ref).width; ctx.fillRect(x - tw / 2 - 3, y - 7, tw + 6, 14)
        ctx.fillStyle = f.side === 'top' ? '#f4f6f8' : '#a9c4ff'; ctx.fillText(f.ref, x, y)
      }
    }
    if (tps.hint) { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); tps.label(ctx, p => toScreen(v, p, W, H)) }
    if (tool === 'sketch') skt.draw(ctx, dpr, hover.current)
  }
  const drawRef = useRef(draw); drawRef.current = draw
  const raf = useRef(0)
  const requestDraw = () => { if (!raf.current) raf.current = requestAnimationFrame(() => { raf.current = 0; drawRef.current() }) }
  useEffect(() => { requestDraw() })
  // nur im Entwicklungsserver: Platine und Bildschirmlage für die Hilfebilder (tools/help-shots.cjs)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const w = window as unknown as { __boardlab?: unknown }
    w.__boardlab = { board, screen: (p: Vec2) => { const c = canvas.current!, r = c.getBoundingClientRect(), q = toScreen(view.current, p, r.width, r.height); return { x: r.left + q.x, y: r.top + q.y } } }
  })
  useEffect(() => {
    fit()
    const ro = new ResizeObserver(() => requestDraw()); ro.observe(canvas.current!)
    return () => { ro.disconnect(); cancelAnimationFrame(raf.current); raf.current = 0 }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Aktionen
  const pickTool = (t: Tool) => { setTool(t); setRoute(null); setBundle(null); setMsg(''); setDraft(null); setFillet(f => f.on ? { ...f, on: false } : f) }
  /** Versatz beim Ziehen: Ein Bauteil rastet mit seinem Ursprung ein, alles andere mit dem Weg. */
  const dragDelta = (s: { d: Vec2; fp: number }): Vec2 => {
    const f = s.fp >= 0 ? board.footprints[s.fp] : null
    if (f) { const to = snapG({ x: f.at.x + s.d.x, y: f.at.y + s.d.y }); return { x: to.x - f.at.x, y: to.y - f.at.y } }
    return snapG(s.d)
  }
  const flipSel = () => { let b = board; for (const p of picks) if (p.k === 'fp') b = flipFootprint(b, p.i); if (b !== board) commit(b) }
  const finishDraft = () => {
    if (!draft) return
    if (draft.length < 3) { setDraft(null); return }
    if (tool === 'pour') { const nb = addPour(board, newPour(board, active, pourNet, draft)); onChange(fill(nb)); setSelPour(nb.pours!.length - 1) }
    else if (tool === 'outline') commit(setOutline(board, draft))
    else if (tool === 'cutout') commit(addCutout(board, draft))
    setDraft(null); setTool(tool === 'pour' ? 'select' : 'outline')
  }
  const draftClick = (p: Vec2) => {
    const at = snapG(p)
    if (draft && draft.length >= 3 && Math.hypot(at.x - draft[0].x, at.y - draft[0].y) * view.current.s < 8) { finishDraft(); return }
    if (draft?.length && Math.hypot(at.x - draft[draft.length - 1].x, at.y - draft[draft.length - 1].y) < 1e-6) return
    setDraft([...(draft ?? []), at])
  }
  /** Umriss samt Ausschnitten aus einer SVG- oder DXF-Zeichnung übernehmen; die linke obere Ecke bleibt, wo die Platine bisher beginnt. */
  const loadOutline = async (f: File | undefined) => {
    if (!f) return
    try {
      const o = importOutline(await f.text(), olWidth)
      const at = { x: Number.isFinite(board.bbox.minX) ? board.bbox.minX : 0, y: Number.isFinite(board.bbox.minY) ? board.bbox.minY : 0 }
      commit(applyOutline(board, o, at)); setTimeout(fit)
      setOlInfo({ text: `${f.name}: ${fmt(o.width, 2)} × ${fmt(o.height, 2)} mm, ${o.outline.length} Ecken${o.cutouts.length ? `, ${o.cutouts.length} ${o.cutouts.length === 1 ? 'Ausschnitt' : 'Ausschnitte'}` : ''}. ${o.notes.join(' ')}` })
    } catch (e) { setOlInfo({ err: true, text: (e as Error).message }) }
  }
  /** Text oder Logo an der angeklickten Stelle absetzen (Mitte = Klickpunkt). */
  const markClick = (p: Vec2) => {
    const at = snapG(p)
    if (mark.logo) {
      try { const g = addLogo(board, mark.logo, mark.logoName, mark.logoW, mark.layer, at); onChange(g.board); labs.setSel([{ k: 'logo', id: g.id }]); setFin(f => ({ ...f, info: `Logo ${mark.logoName}: ${fmt(g.width, 1)} × ${fmt(g.height, 1)} mm eingefügt.` })) }
      catch (e) { setFin(f => ({ ...f, info: 'Logo: ' + (e as Error).message })) }
      setMark(m => ({ ...m, logo: '', logoName: '' }))
    } else if (mark.text.trim()) { const nb = addText(board, newText(mark.text, at, mark.size, mark.layer, mark.rot)); commit(nb); labs.setSel([{ k: 'text', i: nb.texts.length - 1 }]) }
    else { setTextAt({ at, text: '' }); return }   // Text direkt an der Stelle tippen
    setTool('select')
  }
  const loadLogo = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    try { logoGraphics(text, mark.logoW, mark.layer, { x: 0, y: 0 }); setMark(m => ({ ...m, logo: text, logoName: file.name })); setRoute(null); setBundle(null); setDraft(null); setTool('mark'); setFin(f => ({ ...f, info: '' })) }
    catch (e) { setFin(f => ({ ...f, info: file.name + ': ' + (e as Error).message })) }
  }
  const stitchNet = fin.net || pourNet
  const openNets = useMemo(() => { const m = new Map<number, number>(); for (const a of check.airwires) m.set(a.net, (m.get(a.net) ?? 0) + 1); return [...m].map(([net, n]) => ({ net, n })).sort((a, b) => a.n - b.n || a.net - b.net) }, [check])
  const pourAll = () => {
    const o = board.outline[0]; if (!o) return
    const nb = addPour(board, newPour(board, active, pourNet, rectOutline(board.bbox.minX, board.bbox.minY, board.bbox.maxX - board.bbox.minX, board.bbox.maxY - board.bbox.minY)))
    onChange(fill(nb)); setSelPour(nb.pours!.length - 1)
  }
  const del = () => { if (picks.length) { commit(removeItems(board, picks)); setSel([]) } else if (selPour >= 0 && board.pours?.[selPour]) { onChange(fill(removePour(board, selPour))); setSelPour(-1) } }
  const rotateSel = (deg: number) => { let b = board; for (const p of picks) if (p.k === 'fp') b = rotateFootprint(b, p.i, deg); if (b !== board) commit(b) }
  const nextLayer = (l: string, dir = 1) => board.copperLayers[(board.copperLayers.indexOf(l) + dir + board.copperLayers.length) % board.copperLayers.length]
  const show = (l: string) => { if (hidden.has(l)) { const n = new Set(hidden); n.delete(l); setHidden(n) } }
  /** Sperrkarte für das Netz, das gerade verlegt wird (nur solange „Hindernissen ausweichen" an ist). */
  const rgrid = useMemo(() => avoid && route ? buildRouteGrid(board, route.net, route.w) : null, [board, avoid, route?.net, route?.w]) // eslint-disable-line react-hooks/exhaustive-deps
  type RoutePath = { pts: Vec2[]; detour: boolean; blocked: boolean; shove?: ShoveResult }
  const lastPath = useRef<{ key: string; r: RoutePath } | null>(null)
  /**
   * Weg vom letzten Knick zum Ziel: der gewohnte 45°-Knick. Liegen fremde Leiterbahnen im Weg, werden sie
   * weggeschoben (Push-and-Shove); geht das nicht, läuft die Bahn außen herum (Hindernissen ausweichen).
   */
  const routePts = (r: Route, to: Vec2, bb: Board = board): RoutePath => {
    const key = [r.layer, r.from.x, r.from.y, to.x, to.y, diagFirst, r.w, r.net, shove, avoid].join('|')
    if (lastPath.current?.key === key && lastPathGrid.current === bb) return lastPath.current.r
    let res: RoutePath | null = null
    if (shove) for (const df of [diagFirst, !diagFirst]) {
      const pts = [r.from, corner45(r.from, to, df), to]
      const sr = shoveRoute(bb, { layer: r.layer, net: r.net, w: r.w, pts })
      if (sr.ok) { res = { pts, detour: false, blocked: false, shove: sr.pushed ? sr : undefined }; break }
    }
    // Ausweichen: eigenes Raster, wenn die Bahn gerade ein anderes Netz übernimmt (frei gezogen, Ziel mit Netz)
    let grid = rgrid
    if (avoid && (bb !== board || r.net !== route?.net)) {
      const c = altGrid.current
      grid = c && c.b === bb && c.net === r.net && c.w === r.w ? c.g : (altGrid.current = { b: bb, net: r.net, w: r.w, g: buildRouteGrid(bb, r.net, r.w) }).g
    }
    if (!res) res = grid ? routeAround(grid, r.layer, r.from, to, diagFirst) : { pts: [r.from, corner45(r.from, to, diagFirst), to], detour: false, blocked: false }
    lastPath.current = { key, r: res }; lastPathGrid.current = bb
    return res
  }
  const altGrid = useRef<{ b: Board; net: number; w: number; g: RouteGrid } | null>(null)
  const adoptRef = useRef<{ src: Board; key: string; b: Board } | null>(null)
  const lastPathGrid = useRef<unknown>(null)
  /** Offene Verbindungen eines Netzes selbst verlegen (mit Lagenwechsel), ohne fremdes Kupfer anzutasten. */
  const netWidth = (b: Board, n: number) => width || (b.tracks.some(t => t.net === n) ? usualWidth(b, n) : netRules(b, check.rules)[n]?.trackWidth ?? check.rules.trackWidth)
  /** Netze mit eigener Kupferfläche (typisch Masse): deren SMD-Pads lassen sich per Via an die Fläche anbinden */
  const planeNets = useMemo(() => [...new Set([...board.zones, ...(board.pours ?? [])].map(z => z.net).filter(n => n > 0))], [board])
  const anchor = (nets: number[]) => {
    let b = board, added = 0
    const failed: string[] = []
    for (const n of nets) { const r = fanoutPads(b, n, { w: Math.min(netWidth(b, n), 0.4), via: viaSize }); b = r.board; added += r.added; failed.push(...r.failed.map(x => `${x.ref}.${x.pad}`)) }
    if (b !== board) { setSel([]); commit(b) }
    setAutoInfo(added || failed.length ? `${added} Pad${added === 1 ? '' : 's'} über Via an die Fläche angebunden${failed.length ? `; ohne freien Platz: ${failed.slice(0, 6).join(', ')}${failed.length > 6 ? ' …' : ''}` : ''}.` : 'Alle Pads sind schon angebunden.')
  }
  /** Offene Verbindungen eines Netzes selbst verlegen (mit Lagenwechsel), ohne fremdes Kupfer anzutasten. */
  const autoNet = (nets: number[]) => {
    let b = board, routed = 0, vias = 0, ms = 0
    for (const n of nets) {
      // Netz mit Fläche: erst die Pads anbinden, dann den Rest verlegen
      if (planeNets.includes(n)) b = fanoutPads(b, n, { w: Math.min(netWidth(b, n), 0.4), via: viaSize }).board
      const r = autoRouteNet(b, n, { w: netWidth(b, n), via: viaSize, vias: board.copperLayers.length > 1 }); b = r.board; routed += r.routed; vias += r.vias; ms += r.ms
    }
    if (b !== board) { setSel([]); commit(b) }
    setAutoInfo(routed ? `${routed} Verbindung${routed === 1 ? '' : 'en'} verlegt${vias ? `, ${vias} Vias` : ''} (${fmt(ms / 1000, 1)} s). Was offen bleibt, hat keinen freien Weg – von Hand oder mit dem Autorouter.` : 'Kein freier Weg gefunden – Platz schaffen, andere Breite wählen oder den Autorouter nehmen.')
  }
  /** Alle offenen Netze in sinnvoller Reihenfolge: Leistung breit zuerst, Flächen anbinden, Signale, Reste – mit Neuversuch */
  const autoAll = () => {
    const r = routeAll(board, { width: n => netWidth(board, n), via: viaSize, passes: 3 })
    if (r.board !== board) { setSel([]); onChange(r.board) }
    setAutoInfo(`${r.open ? `${r.open} Verbindung${r.open === 1 ? '' : 'en'} ohne freien Weg` : 'Alles verlegt'}${r.fanout ? `, ${r.fanout} Pads an Flächen angebunden` : ''} (${r.passes} Durchgang${r.passes === 1 ? '' : 'e'}, ${fmt(r.ms / 1000, 1)} s).${r.open ? ' Rest von Hand oder mit dem Autorouter.' : ''}`)
  }
  /** Freier Abstand im Bündel: eingestellt oder der größte Regelabstand der beteiligten Netze */
  const bundleGap = (starts: BundleStart[]) => { if (pgap) return pgap; const nr = netRules(board, check.rules); return Math.max(check.rules.clearance, ...starts.map(q => nr[q.net]?.clearance ?? 0)) }
  const bundlePath = (b: { path: Vec2[] }, to: Vec2): Vec2[] => { const last = b.path[b.path.length - 1]; return last ? [...b.path, corner45(last, to, diagFirst), to] : [to] }
  const bundleStart = (p: Vec2) => {
    const hit = snapAt(board, p, 8 / view.current.s, visible)
    if (!hit || !hit.net) { setMsg('Paralleles Verlegen: mit Umschalt+Klick Pads, Vias oder Leiterbahnenden mit Netz als Startpunkte sammeln.'); return }
    const starts = bundle?.starts ?? [], layer = hit.layer ?? starts[0]?.layer ?? active
    const same = starts.findIndex(q => Math.hypot(q.at.x - hit.at.x, q.at.y - hit.at.y) < 1e-6)
    if (same >= 0) { const rest = starts.filter((_, i) => i !== same); setBundle(rest.length ? { starts: rest, path: [] } : null); return }
    if (starts.length && layer !== starts[0].layer) { setMsg('Alle Bahnen eines Bündels liegen auf derselben Lage.'); return }
    if (starts.some(q => q.net === hit.net)) { setMsg('Dieses Netz ist schon im Bündel.'); return }
    setActive(layer); show(layer); setMsg(''); setRoute(null)
    setBundle({ starts: [...starts, { at: hit.at, net: hit.net, layer, w: width || usualWidth(board, hit.net) }], path: [] })
  }
  const finishBundle = () => {
    if (!bundle) return
    if (bundle.path.length) commit(addTracks(board, routesToTracks(bundleRoutes(bundle.starts, bundle.path, bundle.gap ?? bundleGap(bundle.starts), diagFirst))))
    setBundle(null)
  }
  const routeClick = (p: Vec2, shift = false, force = false) => {
    if (shift && !route && !(bundle && bundle.path.length)) { bundleStart(p); return }
    if (bundle) { setBundle({ ...bundle, path: bundlePath(bundle, snapG(p)) }); return }
    if (!route) {
      const hit = snapAt(board, p, 8 / view.current.s, visible)
      if (!hit || !hit.net) {
        // frei ziehen: Start im freien Raum oder auf Kupfer ohne Netz – die Bahn bekommt ein eigenes Netz „Frei-n“
        // und übernimmt das Netz des Pads, Vias oder der Bahn, auf der sie endet
        const name = freeNetName(board), at = hit ? hit.at : snapG(p), layer = hit?.layer ?? active
        const have = board.nets.findIndex((x, j) => j > 0 && x.toUpperCase() === name.toUpperCase())
        const w = width || usualWidth(board, have > 0 ? have : -1)
        setActive(layer); show(layer)
        if (hit) {
          // Pad, Via oder Bahn ohne Netz gehört gleich mit zum neuen Netz
          const r = addNet(board, name)
          commit(hit.pad ? setPadNet(r.board, hit.pad[0], hit.pad[1], r.net) : adoptNet(r.board, hit.at, hit.layer, r.net))
          setRoute({ net: r.net, layer, from: at, w })
        } else setRoute({ net: have > 0 ? have : board.nets.length, layer, from: at, w, ...(have > 0 ? {} : { free: name }) })
        setMsg(`Frei gezogen als Netz „${name}“ – endet die Bahn auf einem Pad, Via oder einer Leiterbahn mit Netz, übernimmt der ganze Zug dieses Netz.`)
        return
      }
      const layer = hit.layer ?? active
      setActive(layer); show(layer); setMsg('')
      // Differenzpaar: der Partner startet am Nachbarpad mit, beide laufen im festen Abstand
      const pr = pairRoute ? pairOf(board, check.rules, hit.net) : null
      const mate = pr ? partnerStart(board, pr.partner, hit.at, layer) : null
      if (pr && mate) {
        const w = pr.pair.width || width || usualWidth(board, hit.net)
        setBundle({ starts: [{ at: hit.at, net: hit.net, layer, w }, { at: mate, net: pr.partner, layer, w }], path: [], gap: pr.pair.gap, pair: pr.pair.name })
        return
      }
      setRoute({ net: hit.net, layer, from: hit.at, w: width || usualWidth(board, hit.net) })
      return
    }
    // Ziel liegt auf einer anderen Lage (SMD-Pad unten, Bahn auf Innenlage …): Via automatisch dazwischen setzen
    {
      const far = crossTarget(p, route)
      if (far?.layer) {
        const r = autoVia(route, far)
        if (r) { commit(r.board); setActive(far.layer); show(far.layer); setRoute(null); setMsg(`Via automatisch gesetzt, das letzte Stück liegt auf ${layerName(far.layer)}. Strg+Z nimmt es zurück.`); return }
        setMsg('Kein Platz für ein Via in der Nähe des Ziels – mit V selbst eins setzen.'); return
      }
    }
    const t = routeTarget(p, route), ad = adoptTarget(route, t.hit), rp = routePts(ad.r, t.at, ad.b)
    // blockierter Weg: nicht übernehmen – sonst entsteht ein Kurzschluss oder Abstandsfehler
    if (rp.blocked && !force) { setMsg('Kein freier Weg auf dieser Lage – die Bahn wurde nicht gesetzt. Anders führen, mit V ein Via setzen und die Lage wechseln, oder Strg+Klick setzt sie trotzdem.'); return }
    if (rp.blocked) setMsg('Gegen die Regeln gesetzt – die Regelprüfung meldet die Stelle.')
    else setMsg(rp.shove ? `${new Set(rp.shove.removed.map(o => o.net)).size} fremde Leiterbahn${new Set(rp.shove.removed.map(o => o.net)).size === 1 ? '' : 'en'} weggeschoben. Strg+Z nimmt es zurück.` : '')
    // breite Bahn an einem kleinen Pad: letztes (bzw. erstes) Stück schmal, der Rest bleibt breit
    // frei gezogen: das Netz „Frei-n“ entsteht mit dem ersten Stück (außer das Stück übernimmt gleich ein anderes Netz)
    let base0 = rp.shove ? rp.shove.board : ad.b
    if (route.free && ad.r.net === route.net) base0 = addNet(base0, route.free).board
    const nk = neckedTracks(base0, rp.pts, route.layer, route.w, ad.r.net)
    let nb = addTracks(base0, nk.tracks)
    if (nk.necks && !rp.blocked) setMsg(`Bahn ${fmt(route.w, 2)} mm, am kleinen Pad auf ${fmt(Math.min(...nk.tracks.map(t => t.w)), 2)} mm eingeschnürt.`)
    // Endet die Leiterbahn auf einem Pad ohne Netz, gehört es ab jetzt zu diesem Netz
    if (t.hit?.pad && !t.hit.net) nb = setPadNet(nb, t.hit.pad[0], t.hit.pad[1], ad.r.net)
    if (ad.r.net !== route.net && !rp.blocked) setMsg(`Die frei gezogene Bahn gehört jetzt zum Netz ${netName(ad.r.net)}.`)
    else if (ad.b !== board && !rp.blocked && t.hit) setMsg(`Die frei gezogene Bahn ${netName(t.hit.net)} gehört jetzt zum Netz ${netName(route.net)}.`)
    if (nb !== board) commit(nb)
    setRoute(t.hit ? null : { ...ad.r, from: t.at, free: undefined })
  }
  const place = (p: Vec2) => {
    if (!placing) return
    const f = placing.footprint, [libName, fpName] = f.lib.includes(':') ? f.lib.split(':') : ['', f.lib]
    commit(placeFootprint(board, f, snapG(p), placeRot, nextRef(board, refPrefixFor(libName)), fpName))
    setSel([{ k: 'fp', i: board.footprints.length }]); setTool('select'); setRoute(null); setMsg(''); onPlaced()
  }
  /**
   * Lagenwechsel ohne Nachdenken: sucht nahe am Ziel einen Platz, an dem das Via passt, verlegt bis dorthin auf der
   * aktuellen Lage und vom Via auf der Ziellage weiter. Bevorzugt kurze Wege; nichts wird gegen die Regeln gesetzt.
   */
  type ViaPlan = { board: Board; at: Vec2; legs: { pts: Vec2[]; layer: string }[] }
  const viaPlanRef = useRef<{ key: string; b: Board; plan: ViaPlan | null } | null>(null)
  /** Ziel auf einer anderen Lage (Pad, Bahn) desselben Netzes unter dem Mauszeiger – dorthin geht es nur über ein Via. */
  const crossTarget = (p: Vec2, r: Route): SnapHit | null => {
    if (board.copperLayers.length < 2 || routeTarget(p, r).hit) return null
    const far = snapAt(board, p, 8 / view.current.s, visible, r.net)
    return far?.layer && far.layer !== r.layer && far.net === r.net ? far : null
  }
  /**
   * Lagenwechsel ohne Nachdenken: Endet das Ziel als Bahn auf der anderen Lage, sitzt das Via direkt dort. Bei einem Pad
   * sucht BoardLab nahe am Ziel einen Platz, an dem das Via passt, verlegt bis dorthin auf der aktuellen Lage und vom Via
   * auf der Ziellage weiter. Bevorzugt kurze Wege; nichts wird gegen die Regeln gesetzt. Ergebnis wird für die Vorschau gemerkt.
   */
  const autoVia = (r: Route, to: SnapHit): ViaPlan | null => {
    const key = [r.layer, r.from.x, r.from.y, r.w, r.net, to.at.x, to.at.y, to.layer, diagFirst, viaSize.d].join('|')
    const c0 = viaPlanRef.current
    if (c0 && c0.key === key && c0.b === board) return c0.plan
    const L = to.layer!
    const cands: Vec2[] = []
    if (to.kind === 'track') cands.push(to.at) // Via direkt auf die Bahn der anderen Lage
    const ring: Vec2[] = []
    for (const d of [1.0, 1.27, 1.6, 2.0, 2.54, 3.2, 4.0]) for (let k = 0; k < 8; k++) {
      const a = k * Math.PI / 4, q = snapG({ x: to.at.x + d * Math.cos(a), y: to.at.y + d * Math.sin(a) })
      if (!ring.some(c => c.x === q.x && c.y === q.y)) ring.push(q)
    }
    const len = (q: Vec2) => Math.hypot(q.x - r.from.x, q.y - r.from.y) + 2 * Math.hypot(q.x - to.at.x, q.y - to.at.y)
    ring.sort((a, b) => len(a) - len(b)); cands.push(...ring)
    let plan: ViaPlan | null = null
    for (const at of cands) {
      if (!viaFits(board, at, r.net, viaSize).ok) continue
      const a = routePts(r, at); if (a.blocked) continue
      const b0 = a.shove ? a.shove.board : board
      let nb = addTracks(b0, neckedTracks(b0, a.pts, r.layer, r.w, r.net).tracks)
      nb = addVia(nb, { at, d: viaSize.d, drill: viaSize.drill, net: r.net })
      if (at.x === to.at.x && at.y === to.at.y) { plan = { board: nb, at, legs: [{ pts: a.pts, layer: r.layer }] }; break }
      const pts = [at, corner45(at, to.at, diagFirst), to.at]
      const sr = shoveRoute(nb, { layer: L, net: r.net, w: r.w, pts })
      if (!sr.ok) continue
      const b1 = sr.pushed ? sr.board : nb
      plan = { board: addTracks(b1, neckedTracks(b1, pts, L, r.w, r.net).tracks), at, legs: [{ pts: a.pts, layer: r.layer }, { pts, layer: L }] }
      break
    }
    viaPlanRef.current = { key, b: board, plan }
    return plan
  }
  /** Breite der gewählten Leiterbahnen setzen (ganzer Pfad oder einzelne Stücke). */
  const setSelWidth = (w: number) => {
    const ids = new Set(picks.filter(p => p.k === 'track').map(p => p.i))
    if (!ids.size || !(w > 0)) return
    commit({ ...board, tracks: board.tracks.map((t, i) => ids.has(i) ? { ...t, w } : t) })
    setMsg(`${ids.size} Stück${ids.size === 1 ? '' : 'e'} auf ${fmt(w, 2)} mm. Die Regelprüfung rechts zeigt, ob der Abstand noch reicht. Strg+Z nimmt es zurück.`)
  }
  /** + / −: beim Verlegen die Breite ab dem nächsten Knick ändern, sonst die gewählten Bahnen breiter/schmaler machen. */
  const stepWidth = (dir: 1 | -1) => {
    const cur = route ? route.w : (() => { const t = picks.find(p => p.k === 'track'); return t ? board.tracks[t.i].w : 0 })()
    if (!cur) return
    const next = dir > 0 ? WIDTHS.find(w => w > cur + 1e-9) : [...WIDTHS].reverse().find(w => w < cur - 1e-9)
    if (!next) return
    if (route) { setRoute({ ...route, w: next }); setWidth(next); setMsg(`Breite ab hier: ${fmt(next, 2)} mm (+ / − ändert).`) }
    else setSelWidth(next)
  }
  const viaInRoute = () => {
    if (!route || !hover.current || board.copperLayers.length < 2) return
    const at = snapG(hover.current), layer = nextLayer(route.layer)
    const fit = viaFits(board, at, route.net, viaSize)
    if (!fit.ok) { setMsg(`Kein Via hier: ${fit.why}.`); return }
    const rp = routePts(route, at)
    const b0 = rp.shove ? rp.shove.board : board
    const nb = addVia(addTracks(route.free ? addNet(b0, route.free).board : b0, pathTracks(rp.pts, route.layer, route.w, route.net)), { at, d: viaSize.d, drill: viaSize.drill, net: route.net })
    commit(nb); setActive(layer); show(layer); setRoute({ ...route, from: at, layer, free: undefined })
  }
  const viaClick = (p: Vec2, force = false) => {
    const hit = snapAt(board, p, 6 / view.current.s, visible), at = hit ? hit.at : snapG(p), net = hit?.net || zoneNetAt(at)
    if (!net) { setMsg('Ein Via braucht ein Netz: auf eine Leiterbahn, ein Pad oder in eine Kupferfläche setzen.'); return }
    const fit = viaFits(board, at, net, viaSize)
    if (!fit.ok && !force) { setMsg(`Kein Via hier: ${fit.why}. Strg+Klick setzt es trotzdem.`); return }
    setMsg(''); commit(addVia(board, { at, d: viaSize.d, drill: viaSize.drill, net }))
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keys.current = e => {
    const el = e.target as HTMLElement
    if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return
    const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey
    if (ctrl && k === 'z') { e.preventDefault(); setRoute(null); if (e.shiftKey) redo(); else undo() }
    else if (ctrl && k === 'y') { e.preventDefault(); setRoute(null); redo() }
    else if (ctrl && k === 's') { e.preventDefault(); onSave() }
    else if (ctrl && k === 'a') { e.preventDefault(); setSel(picksInRect(board, { x: -1e9, y: -1e9 }, { x: 1e9, y: 1e9 }, visible)) }
    else if (ctrl) return
    else if (corners.key(k)) { /* laufende Eckenrundung */ }
    else if (tool === 'select' && !placing && labs.key(k, e)) { /* gewählte Beschriftung */ }
    else if (k === 'escape' && placing) onPlaced()
    else if (tool === 'sketch' && !placing && skt.key(k)) { /* Skizzenwerkzeuge */ }
    else if (k === 'r' && placing) setPlaceRot(r => (r + (e.shiftKey ? 270 : 90)) % 360)
    else if (k === 'enter' && bundle) finishBundle()
    else if (k === 'backspace' && bundle) setBundle(bundle.path.length ? { ...bundle, path: bundle.path.slice(0, Math.max(0, bundle.path.length - 2)) } : null)
    else if ((k === 'escape' || k === 'enter') && tps.key(k)) { /* Vorschlag Prüfpunkt/Passermarken */ }
    else if (k === 'escape') { if (tool === 'mark') pickTool('select'); else if (draft) setDraft(null); else if (bundle) setBundle(null); else if (route) setRoute(null); else if (picks.length) setSel([]); else if (hi > 0) setHi(0); else pickTool('select') }
    else if (k === 'enter' && draft) finishDraft()
    else if (k === 'backspace' && draft) setDraft(draft.slice(0, -1))
    else if (k === 'w') flipSel()
    else if (k === 'delete' || k === 'backspace') del()
    else if (k === 'r') rotateSel(e.shiftKey ? -90 : 90)
    else if (k === 's') pickTool('select')
    else if (k === 'l') pickTool('route')
    else if (k === 'v') { if (route) viaInRoute(); else pickTool('via') }
    else if (k === '+' || k === '=' || k === 'add') stepWidth(1)
    else if (k === '-' || k === 'subtract') stepWidth(-1)
    else if (k === 'k' || k === '/') setDiagFirst(d => !d)
    else if (k === 'n') nv.setOpen(o => !o)
    else if (k === 'f') fit()
    else if (k === 't') startText(work.endsWith('SilkS') ? work : active === 'B.Cu' ? 'B.SilkS' : 'F.SilkS')
    else if (k === 'pageup' || k === 'pagedown') { if (!route) { const l = nextLayer(active, k === 'pageup' ? -1 : 1); setActive(l); show(l) } }
    else return
    requestDraw()
  }
  useEffect(() => {
    const kd = (e: KeyboardEvent) => keys.current(e)
    window.addEventListener('keydown', kd)
    const c = canvas.current!
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const v = view.current, r = c.getBoundingClientRect(), f = Math.exp(-e.deltaY * 0.0015)
      const sx = e.clientX - r.left, sy = e.clientY - r.top, w0 = toBoard(v, sx, sy, r.width, r.height)
      const nv = { ...v, s: Math.max(1.5, Math.min(600, v.s * f)) }, d = screenDelta(nv, sx - r.width / 2, sy - r.height / 2)
      view.current = { ...nv, x: w0.x - d.x, y: w0.y - d.y }
      requestDraw()
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => { window.removeEventListener('keydown', kd); c.removeEventListener('wheel', wheel) }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const down = (e: React.PointerEvent) => {
    const p = toWorld(e)
    e.currentTarget.setPointerCapture(e.pointerId)
    const base = { sx: e.clientX, sy: e.clientY, moved: false, d: { x: 0, y: 0 }, fp: -1, empty: false, w0: p, add: e.shiftKey }
    if (e.button !== 0) { ptr.current = { ...base, mode: 'pan' }; return }
    if (placing) { place(p); return }
    if (tool === 'select' && tps.click(p, 8 / view.current.s)) return
    if ((tool === 'select' || (tool === 'outline' && fillet.on && !draft)) && corners.down(p, e)) { requestDraw(); return }
    if (tool === 'select' && labs.down(p, e)) { requestDraw(); return }
    if (tool === 'sketch') { skt.down(p, e); return }
    if (tool === 'route') { routeClick(p, e.shiftKey, e.ctrlKey || e.metaKey); return }
    if (tool === 'via') { viaClick(p, e.ctrlKey || e.metaKey); return }
    if (tool === 'mark') { markClick(p); return }
    if (tool === 'pour' || tool === 'cutout' || (tool === 'outline' && draft)) { draftClick(p); return }
    if (tool === 'outline' && fillet.on) { ptr.current = { ...base, mode: 'pan' }; return }
    if (tool === 'outline') {
      const o = outlineAt(board, p, 7 / view.current.s)
      if (o && !o.edge) ptr.current = { ...base, mode: 'corner', fp: o.i }
      else ptr.current = { ...base, mode: 'pan' }
      return
    }
    const pk = pickAt(board, p, 4 / view.current.s, visible, active)
    if (!pk) { ptr.current = { ...base, mode: 'box', empty: true }; return }
    setSelPour(-1)
    if (!e.shiftKey) labs.clear()
    if (e.shiftKey) setSel(picks.some(s => samePick(s, pk)) ? picks.filter(s => !samePick(s, pk)) : [...picks, pk])
    else if (!picks.some(s => samePick(s, pk))) setSel([pk])
    ptr.current = { ...base, mode: !e.shiftKey ? 'drag' : 'press', fp: pk.k === 'fp' ? pk.i : -1, path: pk.k === 'track' && !e.shiftKey && !e.altKey ? pk.i : -1 }
  }
  const move = (e: React.PointerEvent) => {
    const p = toWorld(e), v = view.current, s = ptr.current
    hover.current = p
    if (tool === 'sketch' && !s) skt.move(p)
    if (coords.current) { const g = snapG(p); const u = toUser(g); coords.current.textContent = `x ${fmt(u.x, 2)}  y ${fmt(u.y, 2)} mm` }
    if (corners.move(p) || labs.move(p, 0)) { requestDraw(); return }
    if (!s && canvas.current && (tool === 'select' || (tool === 'outline' && fillet.on)) && !placing) { const cur = corners.hover(p) || (tool === 'select' ? labs.hover(p) : ''); if (canvas.current.style.cursor !== cur) canvas.current.style.cursor = cur }
    if (s) {
      const dx = e.clientX - s.sx, dy = e.clientY - s.sy
      if (!s.moved && Math.hypot(dx, dy) > 3) s.moved = true
      if (s.mode === 'pan' && s.moved) { const d = screenDelta(v, e.movementX, e.movementY); view.current = { ...v, x: v.x - d.x, y: v.y - d.y } }
      else if (s.mode === 'drag') s.d = screenDelta(v, dx, dy)
    }
    requestDraw()
  }
  const up = () => {
    if (tool === 'sketch') skt.up()
    if (corners.up() || labs.up()) { ptr.current = null; requestDraw(); return }
    const s = ptr.current; ptr.current = null
    if (!s) return
    panned.current = s.mode === 'pan' && s.moved
    if (s.mode === 'drag' && s.moved) {
      const nb = moveItems(board, picks, dragDelta(s))
      if (nb !== board) commit(nb)
    } else if (s.mode === 'drag' && (s.path ?? -1) >= 0) {
      // Klick auf eine Leiterbahn: ganzer Pfad von Pad zu Pad (auch über Vias); Alt+Klick wählt nur das Stück
      const r = trackPath(board, s.path!)
      setSel([...r.tracks.map(i => ({ k: 'track' as const, i })), ...r.vias.map(i => ({ k: 'via' as const, i }))])
    } else if (s.mode === 'box') {
      const h = hover.current
      if (s.moved && h) { const got = picksInRect(board, s.w0, h, visible); setSel(s.add ? [...picks, ...got.filter(g => !picks.some(x => samePick(x, g)))] : got); setSelPour(-1); labs.rectSelect(s.w0, h, s.add || got.length > 0) }
      else { setSel([]); labs.clear(); setSelPour(pourAt(board, s.w0, visible)) }
    } else if (s.mode === 'corner' && s.moved && hover.current) commit(moveOutlinePoint(board, s.fp, snapG(hover.current)))
    requestDraw()
  }
  const dbl = (e: React.MouseEvent) => {
    if (tool === 'sketch') { skt.dbl(toWorld(e)); return }
    if (tool === 'route') { if (bundle) finishBundle(); setRoute(null); return }
    if (draft) { finishDraft(); return }
    if (tool === 'outline' && !fillet.on) { const p = toWorld(e), o = outlineAt(board, p, 6 / view.current.s); if (o?.edge) commit(insertOutlinePoint(board, o.i, snapG(p))); return }
    if (tool !== 'select') return
    if (labs.dbl(toWorld(e))) return
    const pk = pickAt(board, toWorld(e), 4 / view.current.s, visible, active)
    if (pk?.k === 'track') setSel(trackRun(board, pk.i).map(i => ({ k: 'track' as const, i })))
  }

  const one = picks.length === 1 ? picks[0] : null
  const fp = one?.k === 'fp' ? board.footprints[one.i] : null
  const tr = one?.k === 'track' ? board.tracks[one.i] : null
  const vi = one?.k === 'via' ? board.vias[one.i] : null
  const pr = selPour >= 0 ? board.pours?.[selPour] ?? null : null
  // Mäander an einer einzelnen geraden Leiterbahn
  const meaTrack = tool === 'select' && tr && !tr.m ? tr : null
  const meaClr = meaTrack ? (netRules(board, check.rules)[meaTrack.net]?.clearance ?? check.rules.clearance) : 0
  const meaMin = meaTrack ? Math.ceil((meaTrack.w + meaClr) * 20 - 1e-9) / 20 : 0
  const meaOpt: MeanderOptions | null = meaTrack ? { amp: mea.amp, pitch: Math.max(mea.pitch || Math.max(meaMin, meaTrack.w * 2), 0.05), sides: mea.sides, chamfer: mea.chamfer } : null
  const meaFit = meaTrack && meaOpt && mea.target > 0 ? meanderForLength(meaTrack.a, meaTrack.b, meaOpt, mea.target, mea.amp) : null
  const meaUse: MeanderOptions | null = meaOpt ? { ...meaOpt, amp: meaFit ? meaFit.amp : meaOpt.amp } : null
  const meaPts = mea.open && meaTrack && meaUse && meaUse.amp > 0 ? meanderPoints(meaTrack.a, meaTrack.b, meaUse) : null
  const meaLen = meaPts ? pathLength(meaPts) : 0
  const insertMeander = () => { if (!meaTrack || !meaUse || !one) return; const r = meanderTrack(board, one.i, meaUse); if (r.added.length) { commit(r.board); setSel(r.added.map(i => ({ k: 'track' as const, i }))) } }
  const refill = (b: Board) => onChange(fill(b))
  // Jede neue Auswahl leuchtet kurz auf (nicht beim Ziehen und nicht bei sehr großen Auswahlen)
  const selKey = picks.map(p => p.k + p.i).join(',')
  useEffect(() => {
    if (!picks.length || picks.length > 400) return
    flash({ tracks: picks.filter(p => p.k === 'track').map(p => p.i), vias: picks.filter(p => p.k === 'via').map(p => p.i), fps: picks.filter(p => p.k === 'fp').map(p => p.i) })
  }, [selKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const labKey = labs.sel.map(l => JSON.stringify(l)).join(',')
  useEffect(() => { if (labs.sel.length) flash({ boxes: labs.sel.map(l => labelBox(board, l)).filter((b): b is NonNullable<typeof b> => !!b) }) }, [labKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Auswahl eines einzelnen Bauteils merken, damit der Schaltplan es beim Wechsel zeigt
  useEffect(() => { if (fp?.ref) onProbe?.(fp.ref) }, [fp?.ref]) // eslint-disable-line react-hooks/exhaustive-deps
  const netName = (n: number) => board.nets[n] || (n ? `Netz ${n}` : 'kein Netz')
  const netOptions = useMemo(() => board.nets.map((n, i) => ({ n: n || `Netz ${i}`, i })).filter(x => x.i > 0).sort((a, b) => a.n.localeCompare(b.n, undefined, { numeric: true })).map(x => <option key={x.i} value={x.i}>{x.n}</option>), [board.nets])
  const tps = useTestpoints({ board, onChange, apply: b => b.pours?.length ? refill(b) : onChange(b), setMsg, focus, select: i => { setSel([{ k: 'fp', i }]); setTool('select') },
    // gelöschtes Bauteil aus der Auswahl nehmen, dahinter liegende Bauteile rücken eine Nummer vor
    removed: fi => setSel(s => s.filter(x => !(x.k === 'fp' && x.i === fi)).map(x => x.k === 'fp' && x.i > fi ? { ...x, i: x.i - 1 } : x)), requestDraw: () => requestDraw(), defaultNet: selNet, netOptions, layerColor: l => layerColor(board, l) })
  const makeNet = () => { const r = addNet(board, newNet); if (r.board !== board) onChange(r.board); setNewNet('') }
  const num = (v: number, set: (n: number) => void, min: number, step = 0.05) => <input type="number" min={min} step={step} value={v} onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n >= min) set(n) }} />
  const hint = tool === 'sketch' ? skt.hint
    : tool === 'mark' && !mark.logo && !mark.text.trim() ? `Text auf ${layerLabel(mark.layer)}: auf die Platine klicken und lostippen, Enter setzt ihn. Esc bricht ab.`
    : tool === 'select' && hi > 0 ? `Netz ${netName(hi).replace(/^\//, '')} hervorgehoben – Esc hebt die Markierung auf. Klicken wählt aus, Ziehen verschiebt die Auswahl.`
    : tool === 'select' ? 'Klicken wählt aus, Ziehen verschiebt die Auswahl, Ziehen im Leeren spannt einen Rahmen auf. R dreht, W wechselt die Seite, Entf löscht. Texte und Bezeichner lassen sich direkt anklicken, eine Ecke der Platine rundet sie. Ansicht schieben: rechte oder mittlere Maustaste.'
    : tool === 'pour' ? `Kupferfläche auf ${layerName(active)}: Ecken anklicken, Doppelklick oder Enter schließt. Rechtsklick nimmt die letzte Ecke zurück.`
    : tool === 'mark' ? (mark.logo ? `Logo ${mark.logoName}: Klick setzt es mit der Mitte an diese Stelle. Esc bricht ab.` : 'Text: Klick setzt ihn mit der Mitte an diese Stelle. Esc bricht ab.')
    : tool === 'cutout' ? 'Ausschnitt: Ecken anklicken, Doppelklick oder Enter schließt.'
    : tool === 'outline' && fillet.on && !draft ? `Ecken runden: auf eine Ecke klicken, dann „nur diese" oder „alle". Radius eintippen oder am Griff ziehen, weitere Ecken dazuklicken, Strg+Klick wählt ab, Enter übernimmt. R 0 macht eine Ecke wieder spitz.`
    : tool === 'outline' ? (draft ? 'Neuer Umriss: Ecken anklicken, Doppelklick oder Enter schließt.' : 'Ecken ziehen. Doppelklick auf eine Kante fügt eine Ecke ein, Rechtsklick auf eine Ecke entfernt sie.')
    : tool === 'route' && bundle?.pair ? `Differenzpaar ${bundle.pair}: beide Bahnen laufen im Abstand ${fmt(bundle.gap ?? 0, 2)} mm. Klick setzt einen Knick, Doppelklick oder Enter übernimmt (vor den Zielpads enden, die letzten Stücke einzeln verlegen), Esc bricht ab.`
    : tool === 'route' && bundle ? (bundle.path.length ? `${bundle.starts.length} Bahnen parallel: Klick setzt einen Knick, Doppelklick oder Enter übernimmt, Rücktaste nimmt den letzten Knick zurück, K wechselt den Knick, Esc bricht ab.` : `${bundle.starts.length} ${bundle.starts.length === 1 ? 'Startpunkt' : 'Startpunkte'} gesammelt: weitere mit Umschalt+Klick, dann ohne Umschalt klicken, wo die Bahnen zusammenlaufen sollen.`)
    : tool === 'route' ? (route ? `${route.free ? `Frei gezogen (${route.free})` : `Netz ${netName(route.net)}`} auf ${layerName(route.layer)}: Klick setzt einen Knick, Klick auf ein Ziel beendet. V = Via und Lagenwechsel (ein Ziel auf der anderen Lage anklicken setzt das Via automatisch), + / − = Breite ab hier, K = Knick wechseln, Esc = Ende.` : 'Auf ein Pad, ein Via, eine Leiterbahn oder frei auf die Platine klicken, um zu beginnen (frei gezogen bekommt die Bahn ein eigenes Netz und übernimmt später das Netz, auf dem sie endet). Umschalt+Klick sammelt mehrere Startpunkte, um sie parallel zu verlegen.')
      : 'Klick setzt ein Via auf eine Leiterbahn, ein Pad oder in eine Kupferfläche.'

  const setRules = (rules: typeof check.rules) => onChange({ ...board, rules })
  // Netzübersicht: Netz der Auswahl (Bahnen und Vias auf einem Netz) und alle Bahnen und Vias eines Netzes wählen
  const pickNet = (() => { const ns = new Set(picks.map(p => p.k === 'track' ? board.tracks[p.i]?.net : p.k === 'via' ? board.vias[p.i]?.net : -1)); return ns.size === 1 ? Math.max(0, [...ns][0] ?? 0) : 0 })()
  const bigPick = useRef(0)
  const selectNet = (n: number) => {
    const all: Pick[] = [...board.tracks.flatMap((t, i) => t.net === n ? [{ k: 'track' as const, i }] : []), ...board.vias.flatMap((v, i) => v.net === n ? [{ k: 'via' as const, i }] : [])]
    if (all.length > 2000 && bigPick.current !== n) { bigPick.current = n; setMsg(`${netName(n)} hat ${all.length} Bahnen und Vias – nochmal doppelklicken wählt trotzdem alle (das Zeichnen wird dann langsam).`); return }
    bigPick.current = 0; pickTool('select'); setSelPour(-1); setSel(all)
    if (!all.length) setMsg(`${netName(n)} hat noch keine Bahnen und Vias.`)
  }
  const lr = useMemo(() => lengthReport(board, check.rules, new Set(check.airwires.map(a => a.net))), [board, check])
  const pairSug = useMemo(() => suggestPairs(board, check.rules), [board, check.rules])
  const selNets = [...new Set(picks.filter(p => p.k === 'track').map(p => board.tracks[p.i]?.net).filter((n): n is number => !!n))].map(n => board.nets[n].replace(/^\//, ''))
  const lenBad = lr.groups.reduce((s, g) => s + g.items.filter(i => i.state === 'short' || i.state === 'long').length, 0) + lr.pairs.filter(p => !p.ok && p.p && p.n && p.p.state !== 'open' && p.n.state !== 'open').length
  const tuneLen = (only?: { group?: string; pair?: string }) => {
    const r = matchLengths(board, { maxAmp: lenAmp }, only)
    if (r.board !== board) { setSel([]); commit(r.board) }
    const done = r.tuned.filter(t => t.reached).length, miss = r.tuned.filter(t => !t.reached)
    setLenInfo([r.tuned.length ? `${done} von ${r.tuned.length} Netzen angeglichen.` : 'Nichts zu verlängern.', ...miss.map(t => `${t.name}: ${t.reason ?? 'nicht ganz erreicht'}`), ...r.tooLong.map(t => t + ' – kürzer verlegen, verlängern geht nicht.')].join(' '))
  }
  // Lagen: Kupfer, Bestückungsdruck, Umriss – Klick macht die Lage zur Arbeitslage und wählt das passende Werkzeug
  const roles = layerRoles(board, board.copperLayers)
  const planeHint = board.outline[0]?.length ? suggestPlanes(board) : []
  const layerRows: { l: string; name: string; role?: string; col: string; title: string }[] = [
    ...board.copperLayers.map((l, i) => ({ l, name: cuLabel(l), role: roles[i], col: layerColor(board, l), title: `Leiterbahnen, Vias und Flächen auf dieser Lage (${roles[i]})` })),
    { l: 'F.SilkS', name: 'Druck oben', col: '#e8e8e8', title: 'Bestückungsdruck oben: Klick wählt das Textwerkzeug – auf die Platine klicken und tippen' },
    { l: 'B.SilkS', name: 'Druck unten', col: '#8a6fb0', title: 'Bestückungsdruck unten (wird gespiegelt, damit er von unten lesbar ist)' },
    { l: 'Edge.Cuts', name: 'Umriss', col: '#d9c36a', title: 'Platinenumriss: Klick öffnet die Skizze mit Abhängigkeiten und Bemaßung' }
  ]
  const work = tool === 'sketch' ? skLayer : tool === 'mark' && !mark.logo ? mark.layer : tool === 'outline' || tool === 'cutout' ? 'Edge.Cuts' : active
  const startText = (l: string) => { setMark(m => ({ ...m, layer: l, text: '', logo: '', logoName: '' })); pickTool('mark'); setTextAt(null) }
  const pickLayer = (l: string) => {
    if (route) return
    show(l)
    if (l.endsWith('.Cu')) { setActive(l); if (tool === 'sketch' || tool === 'mark' || tool === 'outline' || tool === 'cutout') pickTool('select') }
    else if (l === 'Edge.Cuts') { setSkLayer(l); pickTool('sketch') }
    else startText(l)
  }
  const toggleVis = (l: string) => { const n = new Set(hidden); if (n.has(l)) n.delete(l); else if (l !== active && l !== work) n.add(l); setHidden(n) }
  const placeTyped = () => {
    if (!textAt) return
    if (textAt.text.trim()) { const nb = addText(board, newText(textAt.text, textAt.at, mark.size, mark.layer, mark.rot)); commit(nb); labs.setSel([{ k: 'text', i: nb.texts.length - 1 }]); setMsg(`Text auf ${layerLabel(mark.layer)} gesetzt – nächste Stelle klicken oder Esc.`) }
    setTextAt(null)
  }
  const textScreen = textAt && canvas.current ? { x: (textAt.at.x - view.current.x) * view.current.s + canvas.current.clientWidth / 2, y: (textAt.at.y - view.current.y) * view.current.s + canvas.current.clientHeight / 2 } : null
  /** Lagenzahl übernehmen; auf Wunsch die betroffenen Netze gleich neu verlegen – ein Rückgängig-Schritt */
  const applyLayers = (r: LayerResult, reroute: boolean) => {
    setLayerDlg(0)
    if (!r.ok) { setMsg(r.why ?? 'Ging nicht.'); return }
    let b = r.board, open = 0
    if (reroute && r.reroute.length) { const rr = routeAll(b, { width: n => netWidth(b, n), via: viaSize, nets: r.reroute, passes: 2 }); b = rr.board; open = rr.open }
    setSel([]); if (!b.copperLayers.includes(active)) setActive(b.copperLayers[0])
    setHidden(new Set([...hidden].filter(l => !l.endsWith('.Cu') || b.copperLayers.includes(l))))
    commit(b)
    const parts = [`Jetzt ${b.copperLayers.length} ${b.copperLayers.length === 1 ? 'Lage' : 'Lagen'}.`, r.moved ? `${r.moved} Teile verschoben.` : '', r.deleted ? `${r.deleted} Teile entfernt.` : '', r.viasRemoved ? `${r.viasRemoved} Vias entfernt.` : '',
      r.reroute.length ? (reroute ? (open ? `${r.reroute.length} Netze neu verlegt, ${open} Verbindungen noch offen.` : `${r.reroute.length} Netze neu verlegt.`) : `${r.reroute.length} Netze haben jetzt offene Luftlinien.`) : '', 'Strg+Z macht es rückgängig.']
    setMsg(parts.filter(Boolean).join(' '))
  }
  const toolHelp = tool === 'sketch' ? 'sketch' : tool === 'route' || tool === 'via' ? 'layout-route' : tool === 'pour' ? 'layout-pour' : tool === 'outline' || tool === 'cutout' ? 'layout-outline' : tool === 'mark' ? 'layout-finish' : 'layout-move'
  return (
    <div className="layoutview">
      <div className="layoutstage">
        <canvas ref={canvas} data-help={toolHelp} className={tool === 'select' && !placing ? '' : 'cross'} onPointerDown={down} onMouseDown={e => { if (tool === 'sketch' || tool === 'mark') e.preventDefault() }} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { hover.current = null; requestDraw() }}
          onDoubleClick={dbl} onContextMenu={e => { e.preventDefault(); if (panned.current) { panned.current = false; return } if (tool === 'sketch') { skt.context(toWorld(e)); return } setRoute(null); if (bundle) { setBundle(bundle.path.length ? { ...bundle, path: bundle.path.slice(0, Math.max(0, bundle.path.length - 2)) } : null); return } if (draft) setDraft(draft.length > 1 ? draft.slice(0, -1) : null); else if (tool === 'outline' && !fillet.on) { const o = outlineAt(board, toWorld(e), 7 / view.current.s); if (o && !o.edge) commit(removeOutlinePoint(board, o.i)) } }} />
        <div className="viewbar">
          <button className={tool === 'select' ? 'on' : ''} onClick={() => pickTool('select')} data-help="layout-move" title="Auswählen und verschieben (S)">Auswahl</button>
          <button className={tool === 'route' ? 'on' : ''} onClick={() => pickTool('route')} data-help="layout-route" title="Leiterbahn verlegen (L)">Leiterbahn</button>
          <button className={tool === 'via' ? 'on' : ''} onClick={() => pickTool('via')} data-help="layout-route" title="Via setzen (V)">Via</button>
          <button className={tool === 'pour' ? 'on' : ''} onClick={() => pickTool('pour')} data-help="layout-pour" title="Kupferfläche zeichnen">Fläche</button>
          <button className={tool === 'outline' || tool === 'cutout' ? 'on' : ''} onClick={() => pickTool('outline')} data-help="layout-outline" title="Platinenumriss bearbeiten">Umriss</button>
          <button className={tool === 'sketch' ? 'on' : ''} onClick={() => { setSkLayer(work.endsWith('SilkS') ? work : 'Edge.Cuts'); pickTool('sketch') }} data-help="sketch" title="Skizzieren wie im CAD: Linien, Bögen, Abhängigkeiten, Bemaßung – auf Umriss oder Bestückungsdruck">Skizze</button>
          <button className={tool === 'mark' && !mark.logo ? 'on' : ''} onClick={() => startText(work.endsWith('SilkS') ? work : active === 'B.Cu' ? 'B.SilkS' : 'F.SilkS')} data-help="layout-layers" title="Beschriftung: auf die Platine klicken und tippen (T)">Text</button>
          <button className={placing ? 'on' : ''} onClick={openLibrary} title="Bauteil aus der Bibliothek auf die Platine setzen">Bauteil …</button>
          <span className="sep" />
          <button disabled={!canUndo} onClick={undo} title="Rückgängig (Strg+Z)">↶</button>
          <button disabled={!canRedo} onClick={redo} title="Wiederholen (Strg+Y)">↷</button>
          <span className="sep" />
          <button onClick={fit} title="Ganze Platine zeigen (F)">Einpassen</button>
          <button className={nv.open ? 'on' : ''} onClick={() => nv.setOpen(o => !o)} data-help="layout-nets" title="Netzübersicht: alle Netze mit Länge, Vias und Stand (N)">Netze</button>
          <span className="sep" />
          <button onClick={() => turnView(90)} data-help="layout-view" title="Ansicht um 90° im Uhrzeigersinn drehen (Platine bleibt, wie sie ist)">⟳ 90°{viewTurn.rot ? ` (${viewTurn.rot}°)` : ''}</button>
          <button className={viewTurn.flip ? 'on' : ''} onClick={flipView} data-help="layout-view" title="Platine von unten ansehen – gespiegelt, die untere Lage liegt oben (wie „Platine umdrehen“ bei EasyEDA)">{viewTurn.flip ? 'Ansicht: unten' : 'Ansicht: oben'}</button>
        </div>
        <div className="layouthint" data-help={toolHelp}>{placing ? `${placing.footprint.lib.split(':').pop()} platzieren: Klick setzt das Bauteil, R dreht, Esc bricht ab.` : msg ? <b>{msg}</b> : tps.hint || hint}<span ref={coords} /></div>
        <div className="layerbar" data-help="layout-layers">
          <div className="lbtitle">Lagen</div>
          <div className="lbsegs" title="Anzahl der Kupferlagen – Klick zeigt vorher, was sich ändert">{LAYER_CHOICES.map(k => <button key={k} className={k === board.copperLayers.length ? 'on' : ''} onClick={() => k !== board.copperLayers.length && setLayerDlg(k)}>{k}</button>)}<span>Kupfer</span></div>
          {layerRows.map(r => (
            <div key={r.l} className={r.l === work ? 'lrow on' : 'lrow'} title={r.title} onClick={() => pickLayer(r.l)}>
              <input type="checkbox" checked={!hidden.has(r.l)} title="ein-/ausblenden" onClick={e => e.stopPropagation()} onChange={() => toggleVis(r.l)} />
              <i style={{ background: r.col }} /><span>{r.name}{r.role && r.l.startsWith('In') && <small className="lrole">{r.role}</small>}</span>
            </div>))}
          {hasNetColors && <div className="lrow" data-help="layout-nets" title="Netze mit eigener Farbe (oder Farbe der Netzklasse) in dieser Farbe zeichnen statt in der Lagenfarbe" onClick={() => nv.setColors(o => !o)}>
            <input type="checkbox" checked={nv.colors} onClick={e => e.stopPropagation()} onChange={() => nv.setColors(o => !o)} /><i className="netcols" /><span>Netzfarben</span></div>}
          {planeHint.length > 0 && <button className="lbplanes" title="Flächen über die ganze Platine auf den freien Innenlagen anlegen" onClick={() => { commit(addPlanes(board, planeHint)); setMsg(planeHint.map(p => `${cuLabel(p.layer)}: Fläche ${p.net}`).join(', ') + ' angelegt.') }}>+ {planeHint.map(p => p.net).join(' / ')}-Fläche{planeHint.length > 1 ? 'n' : ''} innen</button>}
        </div>
        {nv.open && <NetPanel board={board} rules={check.rules} airwires={check.airwires} hi={hi} selNet={pickNet}
          onHighlight={(n, show = true) => { setHi(n); setPreviewColor(null); if (n && show) { focusNet(n); flash({ tracks: board.tracks.flatMap((t, i) => t.net === n ? [i] : []), vias: board.vias.flatMap((v, i) => v.net === n ? [i] : []) }, false) } }} onSelectNet={selectNet} onRoute={n => autoNet([n])}
          onRules={r => onChange({ ...board, rules: r }, { view: true })} onPreview={setPreviewColor} goView={goView} onClose={() => { nv.setOpen(false); setPreviewColor(null) }} />}
        {tool === 'sketch' && skt.overlay}
        {labs.overlay}
        {corners.overlay}
        {layerDlg > 0 && <LayerDialog board={board} start={layerDlg} onApply={applyLayers} onClose={() => setLayerDlg(0)} />}
        {textAt && textScreen && <input className="skedit text" ref={el => { if (el && !el.dataset.f) { el.dataset.f = '1'; grabFocus(el, false) } }} placeholder="Text …" value={textAt.text} style={{ left: textScreen.x - 70, top: textScreen.y - 14 }}
          onChange={e => setTextAt({ ...textAt, text: e.target.value })} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') placeTyped(); else if (e.key === 'Escape') setTextAt(null) }} onBlur={placeTyped} />}
      </div>
      <aside data-help="layout">
        {tool === 'sketch' && skt.panel}

        <h3 data-help="layout-route">Einstellungen</h3>
        <label className="field"><span>Raster</span><select value={grid} onChange={e => setGrid(+e.target.value)}>{[0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54].map(g => <option key={g} value={g}>{fmt(g, 3).replace(/0+$/, '').replace(/,$/, '')} mm</option>)}</select></label>
        <label className="field"><span>Leiterbahnbreite</span><select value={width} title="Beim Verlegen ändern + und − die Breite ab dem nächsten Knick" onChange={e => { const w = +e.target.value; setWidth(w); if (route) setRoute({ ...route, w: w || usualWidth(board, route.net) }) }}><option value={0}>wie im Netz üblich</option>{WIDTHS.map(w => <option key={w} value={w}>{fmt(w, 2)} mm</option>)}</select></label>
        <label className="field"><span>Via Ø / Bohrung</span><span className="pair">{num(viaSize.d, d => setViaSize({ ...viaSize, d }), 0.3)}{num(viaSize.drill, drill => setViaSize({ ...viaSize, drill }), 0.15)}</span></label>

        <label className="check line" data-help="layout-shove" title="Fremde Leiterbahnen auf derselben Lage werden im Regelabstand zur Seite geschoben (immer 45°), statt dass die neue Bahn ausweichen muss. Pads, Vias und die Platinenkante bleiben fest."><input type="checkbox" checked={shove} onChange={e => setShove(e.target.checked)} />Fremde Bahnen wegschieben (Push-and-Shove)</label>
        <label className="check line" title="Beim Verlegen läuft die Leiterbahn im Regelabstand um fremdes Kupfer herum, statt hindurch"><input type="checkbox" checked={avoid} onChange={e => setAvoid(e.target.checked)} />Hindernissen ausweichen</label>
        <label className="field" title="Freier Abstand zwischen den Bahnen beim parallelen Verlegen (Umschalt+Klick auf mehrere Startpunkte)"><span>Abstand parallel</span><select value={pgap} onChange={e => setPgap(+e.target.value)}><option value={0}>aus den Regeln</option>{[0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1, 1.27, 2, 2.54].map(w => <option key={w} value={w}>{fmt(w, 2)} mm</option>)}</select></label>

        <h3 data-help="layout-move">Auswahl</h3>
        {!picks.length && <div className="hint">Nichts ausgewählt.</div>}
        {picks.length > 1 && <div className="hint">{picks.length} Elemente ausgewählt.</div>}
        {fp && one && <><dl className="kv"><dt>Bauteil</dt><dd>{fp.ref || '–'} · {fp.value}</dd><dt>Seite</dt><dd>{fp.side === 'top' ? 'oben' : 'unten'}</dd><dt>Pads</dt><dd>{fp.pads.length}</dd></dl>
          <label className="field" data-help="layout-coords" title="Ursprung des Bauteils auf genaue Koordinaten setzen – angeschlossene Leiterbahnen gehen mit"><span>Position X / Y</span>{xyFields(fp.at, q => { const d = { x: q.x - fp.at.x, y: q.y - fp.at.y }; if (d.x || d.y) commit(moveItems(board, [one], d)) })}</label>
          <label className="field" data-help="layout-coords"><span>Drehung</span><span className="pair"><input type="number" step={90} value={r3(((fp.rot % 360) + 360) % 360)} onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v !== fp.rot) commit(rotateFootprint(board, one.i, v - fp.rot)) }} /><em>°</em></span></label></>}
        {fp && ((isTestPoint(fp) && fp.excludeFromBom) || isFiducial(fp)) && <div className="hint">{isFiducial(fp) ? 'Passermarke – Umgebung frei von Kupfer und Druck halten.' : 'Prüfpunkt – steht nicht in Stückliste und Bestückungsliste.'}</div>}
        {tr && <dl className="kv"><dt>Leiterbahn</dt><dd>{netName(tr.net)}</dd><dt>Lage</dt><dd>{layerName(tr.layer)}</dd><dt>Breite</dt><dd>{fmt(tr.w, 2)} mm</dd><dt>Länge</dt><dd>{fmt(Math.hypot(tr.a.x - tr.b.x, tr.a.y - tr.b.y), 2)} mm</dd></dl>}
        {picks.some(p => p.k === 'track') && (() => {
          const ts = picks.filter(p => p.k === 'track').map(p => board.tracks[p.i]).filter(Boolean)
          const ws = [...new Set(ts.map(t => t.w))].sort((a, b) => a - b), len = ts.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
          return <div className="widthbox" data-help="layout-width">
            <div className="hint">{ts.length > 1 ? `${ts.length} Stücke, ${fmt(len, 1)} mm lang` : 'Ein Stück'} · Breite {ws.length === 1 ? fmt(ws[0], 2) : `${fmt(ws[0], 2)}–${fmt(ws[ws.length - 1], 2)}`} mm</div>
            <div className="libchips">{WIDTHS.map(w => <button key={w} className={ws.length === 1 && Math.abs(ws[0] - w) < 1e-9 ? 'on' : ''} onClick={() => setSelWidth(w)}>{fmt(w, 2)}</button>)}</div>
            <label className="field"><span>Breite</span><span className="pair"><input type="number" min={0.05} step={0.05} key={ws.join()} defaultValue={ws.length === 1 ? ws[0] : ''} placeholder="mm" onKeyDown={e => { if (e.key === 'Enter') { const n = parseFloat((e.target as HTMLInputElement).value.replace(',', '.')); if (n > 0) setSelWidth(n) } }} onBlur={e => { const n = parseFloat(e.target.value.replace(',', '.')); if (n > 0 && !(ws.length === 1 && Math.abs(ws[0] - n) < 1e-9)) setSelWidth(n) }} /><em>mm · + / −</em></span></label>
          </div>
        })()}
        {vi && <dl className="kv"><dt>Via</dt><dd>{netName(vi.net)}</dd><dt>Ø / Bohrung</dt><dd>{fmt(vi.d, 2)} / {fmt(vi.drill, 2)} mm</dd></dl>}
        {vi && one && <label className="field" data-help="layout-coords"><span>Position X / Y</span>{xyFields(vi.at, q => { const d = { x: q.x - vi.at.x, y: q.y - vi.at.y }; if (d.x || d.y) commit(moveItems(board, [one], d)) })}</label>}
        {picks.length > 0 && <div className="row" data-help="layout-coords" title="Alles Gewählte um genau diesen Weg verschieben (in Richtung der Koordinaten)">
          <span className="pair"><input type="number" step={grid} value={shift.x} onChange={e => setShift({ ...shift, x: parseFloat(e.target.value) || 0 })} title="um X mm" /><input type="number" step={grid} value={shift.y} onChange={e => setShift({ ...shift, y: parseFloat(e.target.value) || 0 })} title="um Y mm" /></span>
          <button disabled={!shift.x && !shift.y} onClick={() => { const d = origin === 'bl' ? { x: shift.x, y: -shift.y } : shift; commit(moveItems(board, picks, d)) }}>Verschieben um</button></div>}
        <label className="field" data-help="layout-coords" title="Bezugspunkt aller Koordinaten in Feldern und Statuszeile"><span>Nullpunkt</span><select value={origin} onChange={e => setOrigin(e.target.value as 'bl' | 'tl' | 'abs')}>
          <option value="bl">Platine links unten (y nach oben)</option><option value="tl">Platine links oben (y nach unten)</option><option value="abs">absolut wie in der Datei</option></select></label>
        {picks.length > 0 && <div className="row">
          {picks.some(p => p.k === 'fp') && <button onClick={() => rotateSel(90)}>90° drehen</button>}
          {picks.some(p => p.k === 'fp') && <button onClick={flipSel} title="Auf die andere Platinenseite setzen (W)">Seite wechseln</button>}
          {fp?.ref && goSchematic && board.schematic?.symbols.some(x => x.ref === fp.ref) && <button onClick={() => { onProbe?.(fp.ref); goSchematic() }} title="Dieses Bauteil im Schaltplan zeigen">Im Schaltplan</button>}
          {tr && <button onClick={() => setSel(trackRun(board, one!.i).map(i => ({ k: 'track' as const, i })))}>Ganzen Zug wählen</button>}
          <button onClick={del}>Löschen</button>
        </div>}
        {meaTrack && meaOpt && <details className="rules" open={mea.open} onToggle={e => { const o = (e.target as HTMLDetailsElement).open; if (o !== mea.open) setMea({ ...mea, open: o }) }}>
          <summary>Mäander (Zickzack)</summary>
          <label className="field"><span>{mea.target > 0 ? 'Ausschlag höchstens' : 'Ausschlag'}</span><span className="pair">{num(mea.amp, amp => setMea({ ...mea, amp }), 0.1, 0.1)}<em>mm je Seite</em></span></label>
          <label className="field"><span>Schenkelabstand</span><span className="pair"><input type="number" min={0} step={0.05} value={mea.pitch} onChange={e => { const n = parseFloat(e.target.value); setMea({ ...mea, pitch: Number.isFinite(n) && n > 0 ? n : 0 }) }} /><em>{mea.pitch ? 'mm' : `0 = ${fmt(meaOpt.pitch, 2)} mm`}</em></span></label>
          <label className="field"><span>Seite</span><select value={mea.sides} onChange={e => setMea({ ...mea, sides: e.target.value as MeanderOptions['sides'] })}><option value="both">beide</option><option value="left">nur links</option><option value="right">nur rechts</option></select></label>
          <label className="field"><span>Ziellänge</span><span className="pair"><input type="number" min={0} step={0.5} value={mea.target} onChange={e => { const n = parseFloat(e.target.value); setMea({ ...mea, target: Number.isFinite(n) && n > 0 ? n : 0 }) }} /><em>{mea.target ? 'mm' : '0 = aus'}</em></span></label>
          <label className="check line"><input type="checkbox" checked={mea.chamfer} onChange={e => setMea({ ...mea, chamfer: e.target.checked })} />Ecken abschrägen</label>
          <div className="hint">{meaPts && meaPts.length > 2 ? `Aus ${fmt(Math.hypot(meaTrack.a.x - meaTrack.b.x, meaTrack.a.y - meaTrack.b.y), 2)} mm werden ${fmt(meaLen, 2)} mm${meaFit ? ` (Ausschlag ${fmt(meaFit.amp, 2)} mm)` : ''}.` : 'Die Leiterbahn ist für diesen Schenkelabstand zu kurz.'}{meaOpt.pitch < meaTrack.w + meaClr - 1e-9 ? ` Achtung: Schenkelabstand unter Breite + Regelabstand (${fmt(meaTrack.w + meaClr, 2)} mm).` : ''}{meaFit && meaFit.length < mea.target - 0.05 ? ' Die Ziellänge wird mit diesem Ausschlag nicht erreicht.' : ''}</div>
          <button className="wide" disabled={!meaPts || meaPts.length <= 2} onClick={insertMeander}>Mäander einfügen</button>
        </details>}
        {fp && one && fp.pads.some(p => p.type !== 'np_thru') && <>
          <div className="hint">Netz je Pad. Eine Leiterbahn, die auf einem Pad ohne Netz endet, weist es automatisch zu.</div>
          <div className="list padnets">{fp.pads.map((p, pi) => p.type === 'np_thru' ? null : <div key={pi} className="item"><span>Pad {p.num || '–'}</span>
            <select value={p.net} onChange={e => commit(setPadNet(board, one.i, pi, +e.target.value))}><option value={0}>– kein Netz –</option>{netOptions}</select></div>)}</div>
          <div className="row newnet"><input placeholder="Neues Netz, z. B. VBUS" value={newNet} onChange={e => setNewNet(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') makeNet() }} /><button disabled={!newNet.trim()} onClick={makeNet}>Anlegen</button></div>
        </>}

        <h3 data-help="layout-drc">Regelprüfung</h3>
        <DrcList drc={check} focus={focus} />
        <RulesEditor board={board} rules={check.rules} onChange={rules => onChange({ ...board, rules }, { view: colorsOnly(check.rules, rules) })} />
        <details className="rules" data-help="layout-current" open={loads.some(n => n.level !== 'ok') || undefined}>
          <summary>Strom je Leiterbahn{loads.length ? ` (${loads.filter(n => n.level === 'weak').length ? loads.filter(n => n.level === 'weak').length + ' zu schmal' : 'passt'})` : ''}</summary>
          <div className="row newnet">
            <select value={cur.net} onChange={e => setCur({ ...cur, net: +e.target.value })}><option value={0}>– Netz wählen –</option>{netOptions}</select>
            <input type="number" min={0.05} step={0.1} value={cur.a} title="Dauerstrom in A" onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n > 0) setCur({ ...cur, a: n }) }} />
            <button disabled={!cur.net} onClick={() => onChange({ ...board, rules: setNetCurrent(check.rules, board.nets[cur.net], cur.a) })}>A setzen</button>
          </div>
          <label className="field" title="Um wie viel sich die Leiterbahn gegenüber der Platine erwärmen darf. +10 °C ist der übliche, vorsichtige Wert."><span>Erwärmung bis</span><select value={dT} onChange={e => setDT(+e.target.value)}>{[10, 20, 30].map(k => <option key={k} value={k}>+{k} °C</option>)}</select></label>
          {loads.length > 0 && <div className="list loads">{loads.map(n => <div key={n.net} className="item" onClick={() => {
            // zu schmale (sonst knappe, sonst alle) Stücke des Netzes wählen – sie leuchten auf, die Ansicht schwenkt hin
            const idx = n.weak.length ? n.weak : n.tight.length ? n.tight : board.tracks.flatMap((t, i) => t.net === n.net ? [i] : [])
            pickTool('select'); labs.clear(); setSelPour(-1); setSel([...idx.map(i => ({ k: 'track' as const, i })), ...n.weakVias.map(i => ({ k: 'via' as const, i }))])
            if (!idx.length && n.at) focus(n.at)
            setCurInfo(idx.length ? `${netName(n.net)}: ${idx.length} ${n.weak.length ? 'zu schmale' : n.tight.length ? 'knappe' : ''} Stück${idx.length === 1 ? '' : 'e'} gewählt – blinken im Layout.` : '')
          }} title="Klick wählt die zu schmalen (oder alle) Stücke des Netzes und lässt sie aufleuchten">
            <span><b>{netName(n.net)}</b> {fmt(n.current, 2)} A<span className={`chip ${n.level === 'weak' ? 'error' : n.level === 'tight' ? 'warn' : 'ok'}`}>{n.level === 'weak' ? `${n.weak.length} zu schmal` : n.level === 'tight' ? 'knapp' : 'passt'}</span>
              <small>braucht {fmt(n.needOuter, 2)} mm{board.copperLayers.length > 2 ? ` außen, ${fmt(n.needInner, 2)} mm innen` : ''}{Number.isFinite(n.minWidth) ? ` · schmalste ${fmt(n.minWidth, 2)} mm trägt ${fmt(n.minCap, 1)} A` : ' · noch nicht verlegt'}{n.weakVias.length ? ` · ${n.weakVias.length} Via${n.weakVias.length === 1 ? '' : 's'} tragen einzeln nur ${fmt(n.viaCap, 1)} A` : ''}</small></span>
            {n.weak.length > 0 && <button onClick={e => { e.stopPropagation(); widen(n.net) }} title="Zu schmale Stücke dieses Netzes auf die nötige Breite setzen">verbreitern</button>}
            {n.from === 'net' ? <button onClick={e => { e.stopPropagation(); onChange({ ...board, rules: setNetCurrent(check.rules, n.name, undefined) }) }} title="Stromangabe entfernen">✕</button> : <i title="Strom aus der Netzklasse">Klasse</i>}
          </div>)}</div>}
          {loads.filter(n => n.weak.length).length > 1 && <button className="wide" onClick={() => widen()}>Alle Engstellen verbreitern</button>}
          {curInfo && <div className="hint">{curInfo}</div>}
          <div className="hint">{loads.length ? 'Rot mit hellem Rand im Layout: trägt den Strom nicht. Gelb: weniger als 25 % Reserve. ' : 'Netz wählen und den Dauerstrom eintragen – oder den Strom in einer Netzklasse angeben. '}Gerechnet nach IPC-2221 mit dem vollen Netzstrom in jedem Stück; wo sich der Strom verzweigt, ist das streng. Die genaue Verteilung zeigt der Reiter „Strom".</div>
          {openCalc && <button className="wide" title="Breite, Widerstand und Vias für einen Strom rechnen und als Regel übernehmen" onClick={() => openCalc('track', { ...(cur.net ? { net: board.nets[cur.net], current: cur.a } : {}), nets: selNets })}>Rechner …</button>}
        </details>
        <details className="rules" data-help="layout-length" open={lenBad > 0 || undefined}>
          <summary>Längen und Paare{lr.groups.length || lr.pairs.length ? ` (${lenBad ? lenBad + ' außerhalb' : 'passt'})` : ''}</summary>
          {lr.groups.map(g => <div key={'g' + g.group.name} className="netclass lengroup">
            <div className="lenhead"><b>{g.group.name}</b><small>Ziel {g.group.target ? `${fmt(g.target, 2)} mm` : `längstes Netz, ${fmt(g.target, 2)} mm`} ± {fmt(g.group.tol, 2)}</small>
              <span className={`chip ${g.ok ? 'ok' : g.items.some(i => i.state === 'short' || i.state === 'long') ? 'warn' : 'info'}`}>{g.ok ? 'passt' : g.items.length ? g.items.some(i => i.state === 'short' || i.state === 'long') ? 'angleichen' : 'offen' : 'kein Netz'}</span></div>
            <div className="list loads">{g.items.map(it => <div key={it.net} className="item" onClick={() => focus(netSpot(board, it.net))} title="Klick zeigt das Netz">
              <span><b>{it.name}</b> {fmt(it.length, 2)} mm<span className={`chip ${it.state === 'ok' ? 'ok' : it.state === 'open' ? 'info' : 'warn'}`}>{it.state === 'ok' ? 'ok' : it.state === 'open' ? 'offen' : it.state === 'short' ? 'zu kurz' : 'zu lang'}</span>
                <small>{it.state === 'open' ? 'noch nicht fertig verlegt' : `${it.delta >= 0 ? '+' : '−'}${fmt(Math.abs(it.delta), 2)} mm zum Ziel`}{it.vias ? ` · ${it.vias} Via${it.vias === 1 ? '' : 's'}` : ''}{it.pads > 2 ? ' · Summe aller Äste' : ''}</small></span></div>)}</div>
            <div className="row">
              <button disabled={!g.items.some(i => i.state === 'short')} onClick={() => tuneLen({ group: g.group.name })} title="Zu kurze Netze mit Mäandern auf das Ziel verlängern">Angleichen</button>
              <button onClick={() => setRules(setLengthGroup(check.rules, { ...g.group, nets: [] }, g.group.name))}>Entfernen</button>
            </div>
          </div>)}
          {lr.pairs.map(p => <div key={'p' + p.pair.name} className="netclass lengroup">
            <div className="lenhead"><b>Paar {p.pair.name}</b><small>{p.pair.p} / {p.pair.n}</small>
              <span className={`chip ${p.ok ? 'ok' : p.missing || p.p?.state === 'open' || p.n?.state === 'open' ? 'info' : 'warn'}`}>{p.ok ? 'passt' : p.missing ? 'fehlt' : p.p?.state === 'open' || p.n?.state === 'open' ? 'offen' : `${fmt(p.skew, 2)} mm`}</span></div>
            {p.missing ? <div className="hint">{p.missing}.</div> : <div className="hint">{p.p!.name} {fmt(p.p!.length, 2)} mm · {p.n!.name} {fmt(p.n!.length, 2)} mm · Unterschied {fmt(p.skew, 2)} mm</div>}
            <label className="field" title="Freier Abstand zwischen den beiden Bahnen beim gemeinsamen Verlegen"><span>Abstand / Breite</span><span className="pair">{num(p.pair.gap, gap => setRules(setDiffPair(check.rules, { ...p.pair, gap }, p.pair.name)), 0.05)}<input type="number" min={0} step={0.05} value={p.pair.width ?? 0} title="Bahnbreite im Paar; 0 = wie eingestellt" onChange={e => { const n = parseFloat(e.target.value); setRules(setDiffPair(check.rules, { ...p.pair, width: Number.isFinite(n) && n > 0 ? n : undefined }, p.pair.name)) }} /></span></label>
            <label className="field" title="Erlaubter Längenunterschied zwischen den beiden Netzen"><span>Unterschied bis</span><span className="pair">{num(p.pair.skew, skew => setRules(setDiffPair(check.rules, { ...p.pair, skew }, p.pair.name)), 0.01, 0.05)}<em>mm</em></span></label>
            <div className="row">
              <button disabled={p.ok || !!p.missing || p.p?.state === 'open' || p.n?.state === 'open'} onClick={() => tuneLen({ pair: p.pair.name })} title="Das kürzere Netz mit einem Mäander verlängern">Angleichen</button>
              {p.p && <button onClick={() => focus(netSpot(board, p.p!.net))}>Zeigen</button>}
              {openCalc && <button onClick={() => openCalc('impedance', { pair: p.pair.name, nets: selNets })} title="Breite und Abstand für eine Ziel-Impedanz rechnen (Rechner)">Breite für Ω …</button>}
              <button onClick={() => { try { onChange(removePair(board, p.pair.name).board) } catch { setRules(setDiffPair(check.rules, null, p.pair.name)) } }} title="Paar entfernen – die Klasse „Paar …“ aus dem Rechner geht mit">Entfernen</button>
            </div>
          </div>)}
          {pairSug.length > 0 && <div className="row"><button className="wide" onClick={() => setRules(pairSug.reduce((r, p) => setDiffPair(r, p), check.rules))} title={pairSug.map(p => `${p.p} / ${p.n}`).join(', ')}>{pairSug.length === 1 ? `Paar ${pairSug[0].name} erkannt – übernehmen` : `${pairSug.length} Paare erkannt (${pairSug.map(p => p.name).join(', ')}) – übernehmen`}</button></div>}
          <div className="netclass">
            <div className="row newnet"><input placeholder="Neue Gruppe, z. B. Datenbus" value={ng.name} onChange={e => setNg({ ...ng, name: e.target.value })} /></div>
            <div className="row newnet"><input placeholder="Netze: D0, D1 … oder D*" value={ng.nets} onChange={e => setNg({ ...ng, nets: e.target.value })} />{selNets.length > 0 && <button onClick={() => setNg({ ...ng, nets: selNets.join(', ') })} title="Netze der ausgewählten Leiterbahnen eintragen">Auswahl</button>}</div>
            <label className="field"><span>Toleranz / Ziel</span><span className="pair">{num(ng.tol, tol => setNg({ ...ng, tol }), 0.01, 0.1)}<input type="number" min={0} step={1} value={ng.target} title="Ziellänge in mm; 0 = längstes Netz der Gruppe" onChange={e => { const n = parseFloat(e.target.value); setNg({ ...ng, target: Number.isFinite(n) && n > 0 ? n : 0 }) }} /></span></label>
            {ng.nets.trim() && <div className="hint">{netsMatching(board, ng.nets.split(',')).length} Netze passen{ng.target ? '' : ' · Ziel ist das längste Netz'}.</div>}
            <button className="wide" disabled={!ng.name.trim() || !netsMatching(board, ng.nets.split(',')).length} onClick={() => { setRules(setLengthGroup(check.rules, { name: ng.name.trim(), nets: ng.nets.split(',').map(x => x.trim()).filter(Boolean), tol: ng.tol, target: ng.target || undefined })); setNg({ name: '', nets: '', tol: ng.tol, target: 0 }) }}>Gruppe anlegen</button>
          </div>
          <label className="field" title="Wie weit ein Mäander höchstens zur Seite ausschlagen darf"><span>Mäander bis</span><span className="pair">{num(lenAmp, setLenAmp, 0.2, 0.1)}<em>mm je Seite</em></span></label>
          <label className="check line" title="Beginnt eine Leiterbahn auf einem Netz eines Differenzpaars, läuft die Partnerbahn im festen Abstand mit"><input type="checkbox" checked={pairRoute} onChange={e => setPairRoute(e.target.checked)} />Paare beim Verlegen gemeinsam führen</label>
          {lenInfo && <div className="hint">{lenInfo}</div>}
          <div className="hint">Länge = alle Leiterbahnstücke des Netzes plus je Via die Platinendicke. „Angleichen" verlängert zu kurze Netze mit Mäandern dort, wo sie den Regelabstand halten; zu lange Netze müssen kürzer verlegt werden.</div>
        </details>
        <AutoRouter board={board} apply={b => { setSel([]); commit(b) }} />
        {tool === 'outline' || tool === 'cutout' ? <>
          <h3 data-help="layout-outline">Platinenumriss</h3>
          <dl className="kv"><dt>Größe</dt><dd>{fmt(board.bbox.maxX - board.bbox.minX, 2)} × {fmt(board.bbox.maxY - board.bbox.minY, 2)} mm</dd><dt>Ecken</dt><dd>{board.outline[0]?.length ?? 0}</dd><dt>Ausschnitte</dt><dd>{Math.max(0, board.outline.length - 1)}</dd></dl>
          <label className="field"><span>Rechteck B × H</span><span className="pair">{num(rect.w, w => setRect({ ...rect, w }), 3, 1)}{num(rect.h, h => setRect({ ...rect, h }), 3, 1)}</span></label>
          <label className="field"><span>Eckenradius</span><span className="pair">{num(rect.r, r => setRect({ ...rect, r }), 0, 0.5)}<em>mm</em></span></label>
          <div className="row">
            <button onClick={() => { const x = Number.isFinite(board.bbox.minX) ? board.bbox.minX : 0, y = Number.isFinite(board.bbox.minY) ? board.bbox.minY : 0; commit(setOutline(board, roundedOutline(x, y, rect.w, rect.h, rect.r))); setTimeout(fit) }}>Rechteck setzen</button>
            <button className={draft && tool === 'outline' ? 'on' : ''} onClick={() => { setTool('outline'); setDraft(draft && tool === 'outline' ? null : []) }}>Frei zeichnen</button>
          </div>
          <div className="row">
            <button className={tool === 'cutout' ? 'on' : ''} onClick={() => { setFillet({ ...fillet, on: false }); if (tool === 'cutout') pickTool('outline'); else { setTool('cutout'); setDraft([]) } }}>Ausschnitt zeichnen</button>
            {board.outline.length > 1 && <button onClick={() => commit(removeCutout(board, board.outline.length - 1))}>Letzten Ausschnitt löschen</button>}
          </div>
          <h3 data-help="layout-fillet">Ecken abrunden</h3>
          <label className="field" data-help="layout-fillet" title="Radius der Rundung. 0 macht eine runde Ecke wieder spitz."><span>Radius</span><span className="pair">{num(fillet.r, r => setFillet({ ...fillet, r }), 0, 0.5)}<em>mm</em></span></label>
          <div className="row" data-help="layout-fillet">
            <button className={fillet.on && tool === 'outline' ? 'on' : ''} title="Danach auf eine Ecke klicken – wie Abrunden im CAD" onClick={() => { if (tool !== 'outline') pickTool('outline'); setDraft(null); setFillet({ ...fillet, on: !(fillet.on && tool === 'outline') }); setMsg('') }}>Ecke anklicken</button>
            <button disabled={fillet.r <= 0} title="Alle spitzen Ecken von Umriss und Ausschnitten mit diesem Radius runden" onClick={() => { const r = roundAllCorners(board, fillet.r); setMsg(r.done ? `${r.done} ${r.done === 1 ? 'Ecke' : 'Ecken'} mit R ${fmt(fillet.r, 2)} mm gerundet` + (r.skipped ? `, ${r.skipped} übersprungen (Kanten zu kurz für diesen Radius).` : '.') : r.skipped ? `Keine Ecke gerundet: an ${r.skipped} Ecken sind die Kanten zu kurz für R ${fmt(fillet.r, 2)} mm.` : 'Keine spitzen Ecken mehr – alle sind schon rund.'); if (r.done) commit(r.board) }}>Alle Ecken runden</button>
          </div>
          <label className="field" title="Die Zeichnung wird auf diese Breite skaliert. 0 übernimmt die Größe aus der Datei."><span>Zeichnung: Breite</span><span className="pair">{num(olWidth, setOlWidth, 0, 1)}<em>{olWidth ? 'mm' : '0 = wie gezeichnet'}</em></span></label>
          <div className="row"><button className="wide" onClick={() => olFile.current?.click()} title="Umriss und Ausschnitte aus einer Zeichnung übernehmen – für frei geformte Platinen">Umriss aus SVG oder DXF …</button></div>
          <input ref={olFile} type="file" accept=".svg,.dxf" style={{ display: 'none' }} onChange={e => { loadOutline(e.target.files?.[0]); e.target.value = '' }} />
          {olInfo && <div className={olInfo.err ? 'advice' : 'hint'}>{olInfo.text}</div>}
          <div className="hint">Die größte geschlossene Kontur der Zeichnung wird der Umriss, alle Konturen darin werden Ausschnitte. Kurven werden in kurze Geradenstücke zerlegt.</div>
          <div className="hint">Rundungen werden als feine Geradenstücke (höchstens 0,15 mm) gespeichert – Gerber, Fräskontur und STEP-Export sind damit glatt. Eine runde Ecke lässt sich später mit neuem Radius anklicken.</div>
        </> : null}
        {openNets.length > 0 && <details className="rules" data-help="layout-open" open>
          <summary>Offene Verbindungen ({check.airwires.length})</summary>
          <div className="list pours">{openNets.slice(0, 12).map(o => <div key={o.net} className="item"><span>{netName(o.net)}</span><small>{o.n} offen</small><button onClick={() => autoNet([o.net])} title="Dieses Netz fertig verlegen: kürzester freier Weg, bei Bedarf mit Vias">verlegen</button></div>)}</div>
          {openNets.length > 12 && <div className="hint">… und {openNets.length - 12} weitere Netze.</div>}
          {openNets.length > 1 && <button className="wide" onClick={autoAll} title="Breite Netze zuerst, dann Masse-Pads an die Fläche anbinden, dann die Signale; was offen bleibt, rückt nach vorn und wird neu verlegt">Alle {openNets.length} Netze verlegen</button>}
          {planeNets.length > 0 && board.copperLayers.length > 1 && <button className="wide" onClick={() => anchor(planeNets)} title="Jedes SMD-Pad eines Netzes mit Fläche bekommt eine kurze Zuleitung und ein Via – nur dort, wo beides den Regelabstand hält und Nachbarpins nicht den Weg versperrt">{planeNets.map(netName).join(', ')}-Pads an Fläche anbinden</button>}
          {autoInfo && <div className="hint">{autoInfo}</div>}
          <div className="hint">Verlegt nur das gewählte Netz und lässt alles andere stehen. Breite aus „Leiterbahnbreite", Vias aus „Via Ø / Bohrung". Für dichte Platinen ist der Autorouter darunter gründlicher.</div>
        </details>}
        {!openNets.length && autoInfo && <div className="hint">{autoInfo}</div>}
        <h3 data-help="layout-finish">Feinschliff</h3>
        <details className="rules">
          <summary>Teardrops{teardropCount(board) ? ` (${teardropCount(board)})` : ''}</summary>
          <label className="field" title="Länge des Übergangs im Verhältnis zur Pad-Breite bzw. zum Via-Durchmesser"><span>Länge</span><select value={fin.ratio} onChange={e => setFin({ ...fin, ratio: +e.target.value })}>{[0.6, 0.8, 1, 1.2, 1.5].map(r => <option key={r} value={r}>{fmt(r * 100, 0)} % der Pad-Breite</option>)}</select></label>
          <div className="row">
            <button onClick={() => { const r = addTeardrops(board, { ratio: fin.ratio, pads: true, vias: true }); commit(r.board); setFin({ ...fin, info: `${r.added} Teardrops gesetzt${r.skipped ? `, ${r.skipped} ausgelassen (Abstand zu fremdem Kupfer)` : ''}.` }) }}>Teardrops setzen</button>
            <button disabled={!teardropCount(board)} onClick={() => { commit(removeTeardrops(board)); setFin({ ...fin, info: 'Teardrops entfernt.' }) }}>Entfernen</button>
          </div>
          <div className="hint">Weicher Übergang von der Leiterbahn auf Pad und Via – weniger Ausschuss bei Bohrversatz, haltbarer bei feinen Bahnen. Nach dem Verschieben von Bahnen neu setzen.</div>
        </details>
        <details className="rules">
          <summary>Via-Stitching{stitchCount(board) ? ` (${stitchCount(board)})` : ''}</summary>
          <label className="field"><span>Netz</span><select value={stitchNet} onChange={e => setFin({ ...fin, net: +e.target.value })}><option value={0}>– wählen –</option>{netOptions}</select></label>
          <label className="field"><span>Raster</span><span className="pair">{num(fin.pitch, pitch => setFin({ ...fin, pitch }), 0.8, 0.5)}<em>mm · Via {fmt(viaSize.d, 2)}/{fmt(viaSize.drill, 2)}</em></span></label>
          <label className="check line"><input type="checkbox" checked={fin.stagger} onChange={e => setFin({ ...fin, stagger: e.target.checked })} />Reihen versetzen</label>
          <div className="row">
            <button disabled={!stitchNet} onClick={() => { const r = stitchVias(board, { net: stitchNet, pitch: fin.pitch, d: viaSize.d, drill: viaSize.drill, stagger: fin.stagger }); onChange(r.board); setFin({ ...fin, info: r.added ? `${r.added} Vias für ${netName(stitchNet)} gesetzt.` : (r.reason ?? 'Keine Vias gesetzt.') }) }}>Vias setzen</button>
            <button disabled={!stitchCount(board, stitchNet)} onClick={() => { commit(removeStitching(board, stitchNet)); setFin({ ...fin, info: 'Stitching-Vias entfernt.' }) }}>Entfernen</button>
          </div>
          <div className="hint">Verbindet die Flächen des Netzes auf zwei Lagen im Raster – nur dort, wo das Via auf jeder Lage den Regelabstand hält. Maße aus „Via Ø / Bohrung".</div>
        </details>
        {tps.panel}
        <details className="rules" open={tool === 'mark' || labs.sel.length > 0 || undefined}>
          <summary>Beschriftung und Logo{board.texts.length ? ` (${board.texts.length})` : ''}</summary>
          <label className="field"><span>Lage</span><select value={mark.layer} onChange={e => setMark({ ...mark, layer: e.target.value })}><option value="F.SilkS">Druck oben</option><option value="B.SilkS">Druck unten</option><option value="F.Cu">Kupfer oben</option><option value="B.Cu">Kupfer unten</option></select></label>
          <div className="row newnet"><input placeholder="Text, z. B. Rev. A  12/2026" value={mark.text} onChange={e => setMark({ ...mark, text: e.target.value })} /><button className={tool === 'mark' && !mark.logo ? 'on' : ''} disabled={!mark.text.trim()} onClick={() => { setMark({ ...mark, logo: '', logoName: '' }); setRoute(null); setBundle(null); setDraft(null); setTool('mark') }}>Platzieren</button></div>
          <label className="field"><span>Höhe / Drehung</span><span className="pair">{num(mark.size, size => setMark({ ...mark, size }), 0.5, 0.1)}<select value={mark.rot} onChange={e => setMark({ ...mark, rot: +e.target.value })}>{[0, 90, 180, 270].map(r => <option key={r} value={r}>{r}°</option>)}</select></span></label>
          {mark.layer.endsWith('SilkS') && mark.size < SILK_MIN.height && <div className="advice">Unter {fmt(SILK_MIN.height, 1)} mm Höhe wird Bestückungsdruck bei den meisten Fertigern unleserlich.</div>}
          <label className="field" title="Das Logo wird auf diese Breite skaliert"><span>Logo: Breite</span><span className="pair">{num(mark.logoW, logoW => setMark({ ...mark, logoW }), 2, 1)}<em>mm</em></span></label>
          <div className="row"><button className={tool === 'mark' && mark.logo ? 'wide on' : 'wide'} onClick={() => logoFile.current?.click()} title="Geschlossene Konturen der Zeichnung werden gefüllt, Innenkonturen bleiben frei">Logo aus SVG oder DXF …</button></div>
          <input ref={logoFile} type="file" accept=".svg,.dxf" style={{ display: 'none' }} onChange={e => { loadLogo(e.target.files?.[0]); e.target.value = '' }} />
          {board.texts.length > 0 && <div className="list pours">{board.texts.map((t, i) => <div key={i} className={labs.sel.some(l => l.k === 'text' && l.i === i) ? 'item on' : 'item'} onClick={() => { pickTool('select'); labs.setSel([{ k: 'text', i }]) }}><span>{t.text.split('\n')[0].slice(0, 28) || '–'}</span><small>{t.layer.startsWith('B.') ? 'unten' : 'oben'}{t.layer.endsWith('.Cu') ? ' Cu' : ''}</small></div>)}</div>}
          {labs.panel}
          <div className="row">
            <button title="Alle Bezeichner neben ihr Bauteil setzen, wo sie keine Pads und keine andere Beschriftung überdecken" onClick={() => labs.arrange()}>Bezeichner ordnen</button>
            <button title="Alle Bezeichner auswählen – dann gemeinsam Höhe, Strich oder Seite ändern" onClick={() => { pickTool('select'); labs.selectAll(l => l.k === 'ref') }}>Alle Bezeichner wählen</button>
          </div>
          <div className="hint">Texte, Bezeichner und Logos lassen sich auf der Platine anklicken: ziehen, Eckgriff für die Größe, R dreht, W wechselt die Seite (unten gespiegelt), Doppelklick ändert den Text.</div>
        </details>
        {fin.info && <div className="hint">{fin.info}</div>}

        <h3 data-help="layout-pour">Kupferflächen</h3>
        <label className="field"><span>Netz neuer Flächen</span><select value={pourNet} onChange={e => setPourNet(+e.target.value)}><option value={0}>– kein Netz –</option>{netOptions}</select></label>
        <div className="row">
          <button className={tool === 'pour' ? 'on' : ''} onClick={() => pickTool(tool === 'pour' ? 'select' : 'pour')}>Fläche zeichnen</button>
          <button disabled={!board.outline[0]} onClick={pourAll} title={`Ganze Platine auf ${layerName(active)} füllen`}>Ganze Lage</button>
        </div>
        {board.pours?.length ? <div className="list pours">{board.pours.map((q, i) => <div key={i} className={i === selPour ? 'item on' : 'item'} onClick={() => { setSelPour(i === selPour ? -1 : i); setSel([]) }}>
          <i style={{ background: layerColor(board, q.layer) }} /><span>{netName(q.net)} · {layerName(q.layer)}</span></div>)}</div> : null}
        {pr && <div className="netclass">
          <label className="field"><span>Netz</span><select value={pr.net} onChange={e => refill(updatePour(board, selPour, { net: +e.target.value }))}><option value={0}>– kein Netz –</option>{netOptions}</select></label>
          <label className="field"><span>Lage</span><select value={pr.layer} onChange={e => refill(updatePour(board, selPour, { layer: e.target.value }))}>{board.copperLayers.map(l => <option key={l} value={l}>{layerName(l)}</option>)}</select></label>
          <label className="field"><span>Abstand / Kante</span><span className="pair">{num(pr.clearance, v => refill(updatePour(board, selPour, { clearance: v })), 0.1)}{num(pr.edgeClearance, v => refill(updatePour(board, selPour, { edgeClearance: v })), 0.1)}</span></label>
          <label className="field"><span>Pads anschließen</span><select value={pr.connect} onChange={e => refill(updatePour(board, selPour, { connect: e.target.value as 'relief' | 'solid' | 'none' }))}><option value="relief">mit Wärmefallen</option><option value="solid">vollflächig</option><option value="none">gar nicht</option></select></label>
          <label className="field"><span>Vorrang</span><span className="pair">{num(pr.priority, v => refill(updatePour(board, selPour, { priority: v })), 0, 1)}<em>höher füllt zuerst</em></span></label>
          <label className="check line"><input type="checkbox" checked={pr.removeIslands} onChange={e => refill(updatePour(board, selPour, { removeIslands: e.target.checked }))} />Inseln ohne Anschluss entfernen</label>
          <button className="wide" onClick={del}>Fläche löschen</button>
        </div>}
        {canFill ? <>
          <label className="check line"><input type="checkbox" checked={autoFill} onChange={e => setAutoFill(e.target.checked)} />Nach jeder Änderung neu füllen</label>
          <button className="wide" onClick={() => onChange({ ...fill(board), edited: true })}>Flächen jetzt neu füllen</button>
          <div className="hint">{fillInfo || `${board.pours!.length} ${board.pours!.length === 1 ? 'Fläche' : 'Flächen'} mit Umriss und Regeln.`} Die Füllung hält Abstand zu fremdem Kupfer und zur Kante und schließt eigene Pads über Stege an.</div>
          {board.edited && !autoFill && <div className="advice"><b>Füllung möglicherweise veraltet</b>Automatisches Füllen ist aus. Vor dem Export neu füllen.</div>}
        </> : board.zones.some(z => z.layer.endsWith('.Cu')) ? <div className={board.edited ? 'advice' : 'hint'}>{board.edited && <b>Kupferflächen sind nicht neu gefüllt</b>}Zu den Flächen dieser Platine liegt kein Umriss vor, sie bleiben wie in der Datei. Neues Kupfer in einer fremden Fläche wird als Kurzschluss gemeldet.</div>
          : <div className="hint">Noch keine Kupferfläche. „Ganze Lage" legt eine Massefläche über die ganze Platine.</div>}

        <button className="primary wide" onClick={onSave} title="Strg+S">Projekt speichern (.boardlab)</button>
        <div className="hint">Die Projektdatei enthält die geänderte Platine und lässt sich später wieder öffnen. Die Originaldatei bleibt unberührt.</div>
      </aside>
    </div>
  )
}
