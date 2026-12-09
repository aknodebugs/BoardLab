import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Vec2 } from '@core/model'
import { padPolygon, pointInPoly } from '@core/geom'
import { runDrc } from '@core/drc'
import { DrcList, RulesEditor } from './rulesPanel'
import { AutoRouter } from './routePanel'
import { refillZones } from '@core/edit/pour'
import { refPrefixFor, type LibFootprint } from '@core/library/kicadLib'
import { cornerInfo } from '@core/edit/fillet'
import { addCutout, addPour, flipFootprint, insertOutlinePoint, moveItems, moveOutlinePoint, newPour, outlineAt, picksInRect, pourAt, removeOutlinePoint, removePour, setOutline, addNet, nextRef, placeFootprint, setPadNet, addTracks, addVia, corner45, removeItems, rotateFootprint, samePick, snapAt, trackPath, trackRun, usualVia, usualWidth, adoptNet, freeNetName, type Pick } from '@core/edit/edit'
import { bundleRoutes, meanderTrack, routesToTracks, type BundleStart, type MeanderOptions } from '@core/edit/routeTools'
import { colorsOnly, netRules, rulesOf } from '@core/rules'
import { netIndexByName, netOnly } from '@core/edit/netOverview'
import { NetPanel, useNetView } from './netPanel'
import { addText, newText } from '@core/edit/finish'
import { buildRouteGrid, fanoutPads, pathTracks, viaFits, type RouteGrid } from '@core/edit/pathfind'
import { screenDelta, toBoard, toScreen, type View } from './viewXform'
import { neckedTracks } from '@core/edit/neck'
import { editorWidth, routeAll, routeNets, type RouteAllResult, type RouteNetsResult } from '@core/edit/routeAll'
import { trackLoads, widenWeak, type ViaFlowInput } from '@core/current/ampacity'
import { lengthReport, pairOf, partnerStart, suggestPairs } from '@core/edit/lengths'
import { fmt, layerName } from './util'
import { useSketch, grabFocus } from './sketchMode'
import { LayerDialog } from './layerDialog'
import type { LayerResult } from '@core/edit/layers'
import { useTestpoints } from './testpointTool'
import type { CalcPreset, CalcTab } from './calcPanel'
import { useLabels, useCornerRound } from './labelTool'
import { addLogo, labelBox } from '@core/edit/labels'
// Teile des Editors (Zeichnen, Verlegen, Hintergrund-Rechnung, Seitenleiste) liegen unter ./layout
import { WIDTHS, buildGeo, layerColor, layerLabel, polyPath, shapePath, type Bundle, type Ptr, type Route, type Tool } from './layout/geo'
import { drawLayout } from './layout/draw'
import { routeTools, type RoutePath, type ViaPlan } from './layout/routing'
import { useRouteJob } from './layout/useRouteJob'
import { useFlash } from './layout/useFlash'
import { pickHit } from './layout/pick'
import { viewFit } from './layout/viewFit'
import { toolHint } from './layout/hints'
import { r3 } from './layout/fields'
import { LayerBar, ViewBar } from './layout/panels/bars'
import { OpenNetsPanel, RouteJobDialog } from './layout/panels/autoRoute'
import { SelectionPanel, SettingsPanel, meanderPreview } from './layout/panels/selection'
import { LoadPanel } from './layout/panels/loads'
import { LengthPanel } from './layout/panels/lengths'
import { OutlinePanel } from './layout/panels/outline'
import { FinishPanel, MarkPanel } from './layout/panels/finish'
import { PourPanel } from './layout/panels/pours'

export { layerColor }

/** Layout-Editor: 2D-Ansicht der Platine mit Auswahl, Verschieben, Leiterbahnen und Vias. */
/**
 * Schon verarbeitete Hinweise von außen. Der Editor wird bei jedem Wechsel auf „Layout“ neu aufgebaut, die Hinweise
 * (zuletzt gewähltes Bauteil, zuletzt gezeigte Fundstelle) bleiben in der Anwendung aber stehen – ohne dieses Gedächtnis
 * würde bei jedem Öffnen wieder dasselbe Bauteil gewählt, herangeholt und aufleuchten.
 */
const seen = { probe: '', self: '', spot: 0 }

export function LayoutEditor({ board, onChange, undo, redo, canUndo, canRedo, onSave, onSaveAs, savePath, onNotice, placing, onPlaced, openLibrary, probe, onProbe, goSchematic, netFocus, onNetFocus, goView, openCalc, spot, viaFlows }: {
  /** „Speichern unter …" (Knopf nur, wenn gesetzt) und die Datei, in die „Projekt speichern" schreibt (für den Tooltip) */
  onSaveAs?: () => void; savePath?: string | null
  /** Meldung für die ganze Anwendung (sichtbar auch nach dem Verlassen des Layouts), z. B. abgebrochenes Verlegen */
  onNotice?: (text: string) => void
  /** o.view: reine Anzeigeänderung (Farben) – Rechenergebnisse bleiben gültig */
  board: Board; onChange(b: Board, o?: { view?: boolean }): void; undo(): void; redo(): void; canUndo: boolean; canRedo: boolean; onSave(): void
  /** Bauteil aus der Bibliothek, das gerade am Mauszeiger hängt. */
  placing: LibFootprint | null; onPlaced(): void; openLibrary(): void
  /** Bauteil, das aus dem Schaltplan heraus gezeigt werden soll, und Rückmeldung der eigenen Auswahl. */
  probe?: string; onProbe?(ref: string): void; goSchematic?(): void
  /** Stelle, die gezeigt werden soll (Befund aus der Prüfung): Bauteil wählen bzw. dorthin zoomen; n wechselt bei jedem Klick */
  spot?: { at?: Vec2; ref?: string; n: number } | null
  /** Strom je Via aus „Strom & Wärme" (nur solange die Platine seit der Rechnung unverändert ist) */
  viaFlows?: ViaFlowInput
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
  /** Die nächste Auswahl leuchtet nicht auf (aus dem Schaltplan mitgebracht) */
  const quiet = useRef(false)
  const [route, setRoute] = useState<Route | null>(null)
  /** Paralleles Verlegen: gesammelte Startpunkte und der Weg der Bündelmitte */
  const [bundle, setBundle] = useState<Bundle | null>(null)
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
  const ptr = useRef<Ptr | null>(null)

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
    if (!probe || probe === seen.probe) return
    seen.probe = probe
    // probe = „Bezeichner␀Zähler" (App.tsx); die eigene Auswahl (unten gemeldet) kommt hier zurück und wird übergangen
    const ref = probe.split('\u0000')[0]
    if (ref === seen.self) { seen.self = ''; return }
    seen.self = ''
    const i = board.footprints.findIndex(f => f.ref === ref)
    if (i < 0 || (sel.length === 1 && sel[0].k === 'fp' && sel[0].i === i)) return
    // Aus dem Schaltplan mitgebrachte Auswahl: wählen und zeigen, aber nicht aufleuchten
    quiet.current = true
    setSel([{ k: 'fp', i }]); setTool('select'); const f = board.footprints[i]
    const t = setTimeout(() => { view.current = { ...view.current, x: f.at.x, y: f.at.y, s: Math.max(view.current.s, 14) }; requestDraw() }, 30)
    return () => clearTimeout(t)
  }, [probe]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!spot || spot.n === seen.spot) return
    seen.spot = spot.n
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
  const loads = useMemo(() => trackLoads(board, dT, undefined, viaFlows), [board, dT, viaFlows])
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
  const zoneNetAt = (p: Vec2) => board.zones.find(z => z.filled && z.net && visible.has(z.layer) && z.polys.some((poly, i) => pointInPoly(p.x, p.y, poly) && !(z.holes?.[i]?.some(h => pointInPoly(p.x, p.y, h)))))?.net ?? 0

  // Einpassen: ganze Platine (F) bzw. ein Netz neben Lagenleiste und Netzübersicht
  const { fit, focusNet } = viewFit({ board, canvas, view, requestDraw: () => requestDraw() })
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
  // Gewähltes kurz aufleuchten lassen (drei Pulse); liegt es außerhalb des Bildes, schwenkt die Ansicht hin
  const { flashRef, flash } = useFlash({ board, canvas, view, requestDraw: () => requestDraw() })

  const draw = () => drawLayout({ canvas, view, ptr, hover, flashRef, board, geo, hiGeo, grid, hidden, visible, active, tool, skLayer, previewColor, selNet, hi, loads, check, netCols,
    selPour, picks, draft, fillet, cornerHandles, meaPts, meaTrack, bundle, diagFirst, route, viaSize, placing, ghost, placeRot,
    dragDelta, snapG, bundlePath, bundleGap, crossTarget, autoVia, routeTarget, adoptTarget, routePts, tps, corners, labs, skt })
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
  const stitchNet = fin.net || pourNet
  const openNets = useMemo(() => { const m = new Map<number, number>(); for (const a of check.airwires) m.set(a.net, (m.get(a.net) ?? 0) + 1); return [...m].map(([net, n]) => ({ net, n })).sort((a, b) => a.n - b.n || a.net - b.net) }, [check])
  const del = () => { if (picks.length) { commit(removeItems(board, picks)); setSel([]) } else if (selPour >= 0 && board.pours?.[selPour]) { onChange(fill(removePour(board, selPour))); setSelPour(-1) } }
  const rotateSel = (deg: number) => { let b = board; for (const p of picks) if (p.k === 'fp') b = rotateFootprint(b, p.i, deg); if (b !== board) commit(b) }
  const nextLayer = (l: string, dir = 1) => board.copperLayers[(board.copperLayers.indexOf(l) + dir + board.copperLayers.length) % board.copperLayers.length]
  const show = (l: string) => { if (hidden.has(l)) { const n = new Set(hidden); n.delete(l); setHidden(n) } }
  /** Sperrkarte für das Netz, das gerade verlegt wird (nur solange „Hindernissen ausweichen" an ist). */
  const rgrid = useMemo(() => avoid && route ? buildRouteGrid(board, route.net, route.w) : null, [board, avoid, route?.net, route?.w]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastPath = useRef<{ key: string; r: RoutePath } | null>(null)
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
  /** Regelbreite je Netzindex (ohne feste Breite und ohne schon verlegte Bahnen) – für den Hintergrund-Faden als Tabelle */
  const ruleWidths = (b: Board) => { const nr = netRules(b, check.rules); return b.nets.map((_, n) => nr[n]?.trackWidth ?? check.rules.trackWidth) }

  // Verlegen im Hintergrund (Web Worker) mit Fortschritt, Abbrechen und „Stoppen und behalten“. Solange gerechnet wird, ist die
  // Platine gesperrt (Fenster davor, Tasten abgefangen); hat sie sich bis zum Ende trotzdem geändert, wird das Ergebnis verworfen.
  const { job, jobRef, live, runJob, cancelJob, keepJob } = useRouteJob({ board, onChange, commit, setAutoInfo, onNotice })

  /** Offene Verbindungen eines Netzes selbst verlegen (mit Lagenwechsel), ohne fremdes Kupfer anzutasten. */
  const autoNet = (nets: number[]) => {
    const done = (r: RouteNetsResult, changed: boolean) => {
      if (changed) { setSel([]); live.current.commit(r.board) }
      setAutoInfo((r.stopped ? 'Gestoppt, Zwischenstand übernommen: ' : '') + (r.routed ? `${r.routed} Verbindung${r.routed === 1 ? '' : 'en'} verlegt${r.vias ? `, ${r.vias} Vias` : ''} (${fmt(r.ms / 1000, 1)} s). Was offen bleibt, hat keinen freien Weg – von Hand oder mit dem Autorouter.` : 'Kein freier Weg gefunden – Platz schaffen, andere Breite wählen oder den Autorouter nehmen.'))
    }
    // Netz mit Fläche: erst die Pads anbinden, dann den Rest verlegen
    const vias = board.copperLayers.length > 1
    runJob(nets.length === 1 ? `Verlege Netz ${board.nets[nets[0]]} …` : `Verlege ${nets.length} Netze …`,
      { art: 'netze', board, nets, fixed: width, ruleW: ruleWidths(board), via: viaSize, vias, planes: planeNets }, done,
      () => { const r = routeNets(board, nets, { width: netWidth, via: viaSize, vias, planes: planeNets }); done(r, r.board !== board) })
  }
  /** Alle offenen Netze in sinnvoller Reihenfolge: Leistung breit zuerst, Flächen anbinden, Signale, Reste – mit Neuversuch */
  const autoAll = () => {
    const done = (r: RouteAllResult, changed: boolean) => {
      if (changed) { setSel([]); live.current.onChange(r.board) }
      setAutoInfo(`${r.stopped ? 'Gestoppt, Zwischenstand übernommen: ' : ''}${r.open ? `${r.open} Verbindung${r.open === 1 ? '' : 'en'} ohne freien Weg` : 'Alles verlegt'}${r.fanout ? `, ${r.fanout} Pads an Flächen angebunden` : ''} (${r.passes} Durchgang${r.passes === 1 ? '' : 'e'}, ${fmt(r.ms / 1000, 1)} s).${r.open ? ' Rest von Hand oder mit dem Autorouter.' : ''}`)
    }
    const w = editorWidth(width, ruleWidths(board))
    runJob('Verlege alle Netze …', { art: 'alle', board, widths: board.nets.map((_, n) => w(board, n)), via: viaSize, passes: 3 }, done,
      () => { const r = routeAll(board, { width: n => netWidth(board, n), via: viaSize, passes: 3 }); done(r, r.board !== board) })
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
  const viaPlanRef = useRef<{ key: string; b: Board; plan: ViaPlan | null } | null>(null)
  // Verlegen von Hand: Ziel, Netzübernahme, 45°-Weg mit Schieben/Ausweichen und automatischer Lagenwechsel
  const { routeTarget, adoptTarget, routePts, crossTarget, autoVia } = routeTools({ board, view, visible, snapG, diagFirst, shove, avoid, route, rgrid, viaSize, adoptRef, lastPath, lastPathGrid, altGrid, viaPlanRef })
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
    if (jobRef.current) return // Verlegen läuft: Platine gesperrt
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
    const pk = pickHit(board, p, 4 / view.current.s, visible, active)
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
    const pk = pickHit(board, toWorld(e), 4 / view.current.s, visible, active)
    if (pk?.k === 'track') setSel(trackRun(board, pk.i).map(i => ({ k: 'track' as const, i })))
  }

  const one = picks.length === 1 ? picks[0] : null
  const fp = one?.k === 'fp' ? board.footprints[one.i] : null
  const tr = one?.k === 'track' ? board.tracks[one.i] : null
  const vi = one?.k === 'via' ? board.vias[one.i] : null
  // Mäander an einer einzelnen geraden Leiterbahn
  const mz = meanderPreview(board, check, tool, tr, mea), { meaTrack, meaUse, meaPts } = mz
  const insertMeander = () => { if (!meaTrack || !meaUse || !one) return; const r = meanderTrack(board, one.i, meaUse); if (r.added.length) { commit(r.board); setSel(r.added.map(i => ({ k: 'track' as const, i }))) } }
  const refill = (b: Board) => onChange(fill(b))
  // Jede neue Auswahl leuchtet kurz auf (nicht beim Ziehen und nicht bei sehr großen Auswahlen)
  const selKey = picks.map(p => p.k + p.i).join(',')
  useEffect(() => {
    if (!picks.length || picks.length > 400) return
    if (quiet.current) { quiet.current = false; return }
    flash({ tracks: picks.filter(p => p.k === 'track').map(p => p.i), vias: picks.filter(p => p.k === 'via').map(p => p.i), fps: picks.filter(p => p.k === 'fp').map(p => p.i) })
  }, [selKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const labKey = labs.sel.map(l => JSON.stringify(l)).join(',')
  useEffect(() => { if (labs.sel.length) flash({ boxes: labs.sel.map(l => labelBox(board, l)).filter((b): b is NonNullable<typeof b> => !!b) }) }, [labKey]) // eslint-disable-line react-hooks/exhaustive-deps
  // Auswahl eines einzelnen Bauteils merken, damit der Schaltplan es beim Wechsel zeigt
  useEffect(() => { if (fp?.ref) { seen.self = fp.ref; onProbe?.(fp.ref) } }, [fp?.ref]) // eslint-disable-line react-hooks/exhaustive-deps
  const netName = (n: number) => board.nets[n] || (n ? `Netz ${n}` : 'kein Netz')
  const netOptions = useMemo(() => board.nets.map((n, i) => ({ n: n || `Netz ${i}`, i })).filter(x => x.i > 0).sort((a, b) => a.n.localeCompare(b.n, undefined, { numeric: true })).map(x => <option key={x.i} value={x.i}>{x.n}</option>), [board.nets])
  const tps = useTestpoints({ board, onChange, apply: b => b.pours?.length ? refill(b) : onChange(b), setMsg, focus, select: i => { setSel([{ k: 'fp', i }]); setTool('select') },
    // gelöschtes Bauteil aus der Auswahl nehmen, dahinter liegende Bauteile rücken eine Nummer vor
    removed: fi => setSel(s => s.filter(x => !(x.k === 'fp' && x.i === fi)).map(x => x.k === 'fp' && x.i > fi ? { ...x, i: x.i - 1 } : x)), requestDraw: () => requestDraw(), defaultNet: selNet, netOptions, layerColor: l => layerColor(board, l) })
  const makeNet = () => { const r = addNet(board, newNet); if (r.board !== board) onChange(r.board); setNewNet('') }
  const hint = toolHint({ tool, skt, mark, hi, netName, active, fillet, draft, bundle, route })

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
    const finish = (b: Board, open: number, stopped?: boolean) => {
      setSel([]); setActive(a => b.copperLayers.includes(a) ? a : b.copperLayers[0])
      setHidden(h => new Set([...h].filter(l => !l.endsWith('.Cu') || b.copperLayers.includes(l))))
      live.current.commit(b)
      const parts = [`Jetzt ${b.copperLayers.length} ${b.copperLayers.length === 1 ? 'Lage' : 'Lagen'}.`, r.moved ? `${r.moved} Teile verschoben.` : '', r.deleted ? `${r.deleted} Teile entfernt.` : '', r.viasRemoved ? `${r.viasRemoved} Vias entfernt.` : '',
        r.reroute.length ? (reroute ? (open ? `${r.reroute.length} Netze neu verlegt${stopped ? ' (gestoppt)' : ''}, ${open} Verbindungen noch offen.` : `${r.reroute.length} Netze neu verlegt.`) : `${r.reroute.length} Netze haben jetzt offene Luftlinien.`) : '', 'Strg+Z macht es rückgängig.']
      setMsg(parts.filter(Boolean).join(' '))
    }
    if (!reroute || !r.reroute.length) { finish(r.board, 0); return }
    // neu verlegen im Hintergrund; Lagen und Verlegen werden zusammen ein Rückgängig-Schritt
    const b = r.board, w = editorWidth(width, ruleWidths(b))
    runJob(`Lagen übernehmen: ${r.reroute.length} Netze neu verlegen …`, { art: 'alle', board: b, widths: b.nets.map((_, n) => w(b, n)), via: viaSize, nets: r.reroute, passes: 2 },
      (rr: RouteAllResult) => finish(rr.board, rr.open, rr.stopped),
      () => { const rr = routeAll(b, { width: n => netWidth(b, n), via: viaSize, nets: r.reroute, passes: 2 }); finish(rr.board, rr.open) },
      () => setMsg('Abgebrochen – Lagen und Platine sind unverändert.'),
      text => setMsg('Lagen nicht übernommen: ' + text))
  }
  const toolHelp = tool === 'sketch' ? 'sketch' : tool === 'route' || tool === 'via' ? 'layout-route' : tool === 'pour' ? 'layout-pour' : tool === 'outline' || tool === 'cutout' ? 'layout-outline' : tool === 'mark' ? 'layout-finish' : 'layout-move'
  return (
    <div className="layoutview">
      <div className="layoutstage">
        <canvas ref={canvas} data-help={toolHelp} className={tool === 'select' && !placing ? '' : 'cross'} onPointerDown={down} onMouseDown={e => { if (tool === 'sketch' || tool === 'mark') e.preventDefault() }} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { hover.current = null; requestDraw() }}
          onDoubleClick={dbl} onContextMenu={e => { e.preventDefault(); if (panned.current) { panned.current = false; return } if (tool === 'sketch') { skt.context(toWorld(e)); return } setRoute(null); if (bundle) { setBundle(bundle.path.length ? { ...bundle, path: bundle.path.slice(0, Math.max(0, bundle.path.length - 2)) } : null); return } if (draft) setDraft(draft.length > 1 ? draft.slice(0, -1) : null); else if (tool === 'outline' && !fillet.on) { const o = outlineAt(board, toWorld(e), 7 / view.current.s); if (o && !o.edge) commit(removeOutlinePoint(board, o.i)) } }} />
        <ViewBar tool={tool} pickTool={pickTool} setSkLayer={setSkLayer} work={work} startText={startText} mark={mark} active={active} placing={placing} openLibrary={openLibrary}
          canUndo={canUndo} undo={undo} canRedo={canRedo} redo={redo} fit={fit} nv={nv} turnView={turnView} viewTurn={viewTurn} flipView={flipView} />
        <div className="layouthint" data-help={toolHelp}>{placing ? `${placing.footprint.lib.split(':').pop()} platzieren: Klick setzt das Bauteil, R dreht, Esc bricht ab.` : msg ? <b>{msg}</b> : tps.hint || hint}<span ref={coords} /></div>
        <LayerBar board={board} work={work} hidden={hidden} pickLayer={pickLayer} toggleVis={toggleVis} hasNetColors={hasNetColors} nv={nv} commit={commit} setMsg={setMsg} setLayerDlg={setLayerDlg} />
        {nv.open && <NetPanel board={board} rules={check.rules} airwires={check.airwires} hi={hi} selNet={pickNet}
          onHighlight={(n, show = true) => { setHi(n); setPreviewColor(null); if (n && show) { focusNet(n); flash({ tracks: board.tracks.flatMap((t, i) => t.net === n ? [i] : []), vias: board.vias.flatMap((v, i) => v.net === n ? [i] : []) }, false) } }} onSelectNet={selectNet} onRoute={n => autoNet([n])}
          onRules={r => onChange({ ...board, rules: r }, { view: true })} onPreview={setPreviewColor} goView={goView} onClose={() => { nv.setOpen(false); setPreviewColor(null) }} />}
        {tool === 'sketch' && skt.overlay}
        {labs.overlay}
        {corners.overlay}
        {layerDlg > 0 && <LayerDialog board={board} start={layerDlg} onApply={applyLayers} onClose={() => setLayerDlg(0)} />}
        {job && <RouteJobDialog job={job} board={board} keepJob={keepJob} cancelJob={cancelJob} />}
        {textAt && textScreen && <input className="skedit text" ref={el => { if (el && !el.dataset.f) { el.dataset.f = '1'; grabFocus(el, false) } }} placeholder="Text …" value={textAt.text} style={{ left: textScreen.x - 70, top: textScreen.y - 14 }}
          onChange={e => setTextAt({ ...textAt, text: e.target.value })} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') placeTyped(); else if (e.key === 'Escape') setTextAt(null) }} onBlur={placeTyped} />}
      </div>
      <aside data-help="layout">
        {tool === 'sketch' && skt.panel}

        <SettingsPanel board={board} grid={grid} setGrid={setGrid} width={width} setWidth={setWidth} route={route} setRoute={setRoute} viaSize={viaSize} setViaSize={setViaSize}
          shove={shove} setShove={setShove} avoid={avoid} setAvoid={setAvoid} pgap={pgap} setPgap={setPgap} />

        <SelectionPanel board={board} commit={commit} picks={picks} one={one} fp={fp} tr={tr} vi={vi} xyFields={xyFields} netName={netName} netOptions={netOptions} setSelWidth={setSelWidth}
          grid={grid} shift={shift} setShift={setShift} origin={origin} setOrigin={setOrigin} rotateSel={rotateSel} flipSel={flipSel} goSchematic={goSchematic} onProbe={onProbe}
          setSel={setSel} del={del} mea={mea} setMea={setMea} m={mz} insertMeander={insertMeander} newNet={newNet} setNewNet={setNewNet} makeNet={makeNet} />

        <h3 data-help="layout-drc">Regelprüfung</h3>
        <DrcList drc={check} focus={focus} board={board} onChange={b => onChange(b, { view: true })} />
        <RulesEditor board={board} rules={check.rules} onChange={rules => onChange({ ...board, rules }, { view: colorsOnly(check.rules, rules) })} />
        <LoadPanel board={board} onChange={onChange} check={check} loads={loads} cur={cur} setCur={setCur} dT={dT} setDT={setDT} curInfo={curInfo} setCurInfo={setCurInfo} netName={netName} netOptions={netOptions}
          pickTool={pickTool} labs={labs} setSelPour={setSelPour} setSel={setSel} focus={focus} widen={widen} openCalc={openCalc} selNets={selNets} />
        <LengthPanel board={board} onChange={onChange} commit={commit} check={check} lr={lr} pairSug={pairSug} setSel={setSel} focus={focus} openCalc={openCalc} selNets={selNets}
          ng={ng} setNg={setNg} lenAmp={lenAmp} setLenAmp={setLenAmp} pairRoute={pairRoute} setPairRoute={setPairRoute} lenInfo={lenInfo} setLenInfo={setLenInfo} />
        <AutoRouter board={board} apply={b => { setSel([]); commit(b) }} />
        <OutlinePanel board={board} commit={commit} tool={tool} setTool={setTool} pickTool={pickTool} draft={draft} setDraft={setDraft} fillet={fillet} setFillet={setFillet}
          rect={rect} setRect={setRect} olWidth={olWidth} setOlWidth={setOlWidth} olInfo={olInfo} setOlInfo={setOlInfo} olFile={olFile} fit={fit} setMsg={setMsg} />
        <OpenNetsPanel board={board} check={check} openNets={openNets} netName={netName} autoNet={autoNet} autoAll={autoAll} planeNets={planeNets} anchor={anchor} autoInfo={autoInfo} />
        <FinishPanel board={board} commit={commit} onChange={onChange} fin={fin} setFin={setFin} stitchNet={stitchNet} viaSize={viaSize} netName={netName} netOptions={netOptions} />
        {tps.panel}
        <MarkPanel board={board} tool={tool} setTool={setTool} pickTool={pickTool} labs={labs} mark={mark} setMark={setMark} setRoute={setRoute} setBundle={setBundle} setDraft={setDraft} setFin={setFin} logoFile={logoFile} />
        {fin.info && <div className="hint">{fin.info}</div>}

        <PourPanel board={board} onChange={onChange} fill={fill} refill={refill} tool={tool} pickTool={pickTool} active={active} pourNet={pourNet} setPourNet={setPourNet}
          selPour={selPour} setSelPour={setSelPour} setSel={setSel} del={del} canFill={canFill} autoFill={autoFill} setAutoFill={setAutoFill} fillInfo={fillInfo} netName={netName} netOptions={netOptions} />

        <button className="primary wide" onClick={onSave} title={savePath ? `Speichern nach ${savePath} (Strg+S)` : 'Speichern … (Strg+S)'}>Projekt speichern (.boardlab)</button>
        {onSaveAs && <button className="wide" style={{ marginTop: 0 }} onClick={onSaveAs} title="Projekt unter neuem Namen oder an anderem Ort speichern (Strg+Umschalt+S)">Speichern unter …</button>}
        <div className="hint">Die Projektdatei enthält die geänderte Platine und lässt sich später wieder öffnen. Die Originaldatei bleibt unberührt.</div>
      </aside>
    </div>
  )
}
