// Verbund: mehrere Platinen als ein Gerät. Platinen hinzufügen, hinstellen, Stift- und Buchsenleisten zusammenstecken und sehen, welche
// Pins dabei wirklich aufeinander liegen. Die Platinen bleiben eigene Dateien; ändert sich eine, zieht das Bild nach.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { importBoard } from '@core/importBoard'
import { connectors, pinFnText } from '@core/review/mate'
import { cableReport, pinCentre, type CableReport } from '@core/system/cable'
import { findClashes, type Clash } from '@core/system/clash'
import { systemNets } from '@core/system/links'
import { benchDiff, benchJoin, mergeSystem, type SysLink } from '@core/system/merge'
import { systemReport } from '@core/system/report'
import type { PartLibrary } from '@core/parts/resolve'
import { planModels, withBodies, type Box3 } from '@core/library/partModels'
import { absPath, freeSpot, layoutSystem, loadSystem, partnersFor, place, saveSystem, SYSTEM_EXT, type Cable, type Layout, type Plug, type PlugState, type Pose, type System } from '@core/system/system'
import { fileStep, type FileStand } from '@core/system/watch'
import { Workbench } from './bench/workbench'
import { NumIn } from './caseFields'
import { errText, useNow, useOnce } from './asyncGuard'
import { libraryPlacement, type LibraryModel } from './modelLibrary'
import { applyAuto, autoKey, findModels, rejectWrong, wantsModel, type AutoModel } from './modelAuto'
import { ModelStore } from './modelLoad'
import { modelSummary, standCount } from './modelRows'
import { pickOtherBoard, readBoardPath, systemFiles } from './platform'
import { recall, remember } from './store'
import { styleOf } from './boardStyle'
import { stepInputOf } from './stepInput'
import { SystemBom } from './systemBomPanel'
import { CableCard, ClashList, NetList } from './systemChecks'
import { SystemScene } from './three/systemScene'
import { Viewer } from './three/viewer'
import type { StepMeshData } from './three/stepLook'
import './systemView.css'

const KEEP = 'boardlab:verbund', EMPTY: System = { name: 'Verbund', boards: [], plugs: [] }
/** zählt geöffnete Verbünde: Ausprobiertes im Prüfstand gehört zu genau einem, auch über Speichern und Schließen des Fensters hinweg */
let docNo = 0
interface Doc { sys: System; path: string | null; /** zuletzt gespeicherter Inhalt */ saved: string }
interface Loaded extends FileStand { board?: Board }
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase()
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p
const text = (s: System) => saveSystem(s)
/** Der Verbund überlebt das Schließen des Fensters: Er enthält nur Verweise und Lagen */
const restore = (): Doc => { try { const d = JSON.parse(recall(KEEP) ?? '') as Doc; return { sys: loadSystem(JSON.stringify({ boardsys: 1, ...d.sys })), path: typeof d.path === 'string' ? d.path : null, saved: String(d.saved ?? '') } } catch { return { sys: EMPTY, path: null, saved: text(EMPTY) } } }

/** Baut eine Platine samt ihrer 3D-Modelle und übergibt sie der Szene; erst mit erzeugten Körpern, dann einmal mit allen Modellen */
/** Ergebnisse der Modellsuche je Bauteiltyp, für alle Platinen und solange BoardLab läuft */
const autoKnown = new Map<string, AutoModel>()
/** Eine Platine nach der anderen suchen: Alle zugleich bremst EasyEDA sofort aus */
let searching: Promise<unknown> = Promise.resolve()
/** Was am Netz scheiterte, darf erneut gesucht werden */
const forgetFailed = () => { for (const [k, v] of autoKnown) if (v.retry) autoKnown.delete(k) }
function BoardBody({ id, board: raw, path, lib, scene, onReady, again: asked, boxes, steps, only }: { /** nur Ersatzdarstellungen hervorheben */ only: boolean; /** 3D-Modelle je Platine für den STEP-Export */ steps: Map<string, () => ReturnType<typeof stepInputOf>>; /** zählt „Erneut suchen“ */ again: number; id: string; board: Board; path: string; lib: Record<string, LibraryModel>; scene: SystemScene; onReady(id: string, stand: string, halted: boolean, /** mit am Modell gemessenen Körpern */ measured: Board): void; /** gemessene Hüllen aller Platinen */ boxes: Map<string, Box3 | undefined> }) {
  // Passt ein gefundenes Modell nach dem Laden nicht zum Bauteil, wird ohne es noch einmal gesucht (round)
  const [round, setRound] = useState(0), again = asked + round / 1000
  const [rev, setRev] = useState(0), [store] = useState(() => new ModelStore(() => setRev(r => r + 1))), built = useRef<{ raw: Board; again: number; n: number; only: boolean } | null>(null)
  useEffect(() => () => { store.dispose(); steps.delete(id) }, [store, steps, id])
  // Modelle, die nur die Suche kennt, gelten hier für die Anzeige; in die Datei der Platine schreibt der Verbund nichts.
  // stage: 0 = Suche läuft, 1 = die schnellen Treffer sind da, 2 = Suche zu Ende. Jede Stufe baut die Platine höchstens einmal neu
  const [stage, setStage] = useState({ raw, again, n: 0 }), at = stage.raw === raw && stage.again === again ? stage.n : 0
  const rawPlan = useMemo(() => planModels(raw, store.have, f => libraryPlacement(f, lib), store.doubt), [raw, lib, store, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  // Gesucht wird erst, wenn feststeht, welche genannten Modelldateien es hier nicht gibt
  const settled = !rawPlan.parts.some(p => p.open), bare = settled ? rawPlan.parts.filter(p => !p.use.length).map(p => p.f) : [], bareKey = bare.map(f => f.ref).join()
  const board = useMemo(() => { const s = new Set(bare); return at ? applyAuto(raw, autoKnown, f => s.has(f)) : raw }, [raw, bareKey, at]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settled) return
    let on = true
    const step = (n: number) => { if (on) setStage(s => s.raw === raw && s.again === again && s.n >= n ? s : { raw, again, n }) }, cands = bare.filter(f => !f.dnp && !f.drawn && wantsModel(f) && !autoKnown.has(autoKey(f)))
    if (!cands.length) { step(2); return }
    const job = searching.then(() => on ? findModels(cands, autoKnown, { isStale: () => !on, onResult: l => { for (const [k, v] of l) autoKnown.set(k, v); step(1) } }) : undefined).catch(() => { /* ohne Netz bleiben Ersatzdarstellungen, die Karte zählt sie */ }).finally(() => step(2)); searching = job
    return () => { on = false }
  }, [raw, settled, again]) // eslint-disable-line react-hooks/exhaustive-deps
  const plan = useMemo(() => planModels(board, store.have, f => libraryPlacement(f, lib), store.doubt), [board, lib, store, rev]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (at === 2 && rejectWrong(plan, autoKnown)) setRound(r => r + 1) }, [plan, at])
  useEffect(() => { steps.set(id, () => stepInputOf(board, plan, store)) }, [board, plan, store, steps, id])
  useEffect(() => { store.want(rawPlan.want.values(), { board: raw, lib, base: path }); store.want(plan.want.values(), { board, lib, base: path }) }, [plan, rawPlan]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // fertig ist eine Stufe erst, wenn ihre Modelle eingelesen sind
    const n = plan.parts.some(p => p.open) || store.count('fetch', 'read') ? 0 : at, full = n === 2
    if (built.current?.raw === raw && built.current.again === again && built.current.n >= n && built.current.only === only) return
    built.current = { raw, again, n: Math.max(n, built.current?.raw === raw && built.current.again === again ? built.current.n : 0), only }
    const el = document.createElement('div'); el.style.cssText = 'position:fixed;left:-4000px;top:0;width:1100px;height:800px;visibility:hidden'; document.body.appendChild(el)
    try {
      const v = new Viewer(el), meshes = new Map([...store.files].flatMap(([k, f]): [string, StepMeshData[]][] => f.state === 'ok' ? [[k, f.meshes!]] : [])), sum = modelSummary(plan, autoKnown, store.files, false)
      v.setBoard(board, styleOf(board.look))
      v.setModels([...plan.parts.flatMap((p, fp) => p.f.dnp ? [] : p.use.map(m => ({ ...m, fp }))), ...plan.loose], meshes); v.setBare(sum.bare, only)
      scene.set(id, v.take()); onReady(id, full ? standCount(sum).text : 'Suche und lade 3D-Modelle …', full && plan.parts.some(p => !p.use.length && !p.f.dnp && autoKnown.get(autoKey(p.f))?.retry), withBodies(board, plan, store.points, boxes))
    } finally { el.remove() }
  }, [raw, board, plan, rev, at, only]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** Aufbau: hinstellen und verbinden · Stückliste: gemeinsam bestellen · Messen: Prüfstand über alle Platinen */
type Tab = 'build' | 'bom' | 'bench'
const TABS: [Tab, string][] = [['build', 'Aufbau'], ['bom', 'Stückliste'], ['bench', 'Messen']]
export function SystemView({ open, openPath, lib, parts, onClose }: { /** Bauteildaten für den Prüfstand */ parts?: PartLibrary; /** im Hauptfenster offene Platine: zählt mit ihrem jetzigen Stand, auch ungespeichert */ open: Board | null; openPath: string | null; lib: Record<string, LibraryModel>; onClose(): void }) {
  const [doc, setDoc] = useState(restore), { sys, path } = doc, past = useRef<System[]>([]), root = useRef<HTMLDivElement>(null), host = useRef<HTMLDivElement>(null)
  const [scene, setScene] = useState<SystemScene | null>(null), [read, setRead] = useState<Record<string, Loaded>>({}), [pick, setPick] = useState<string | null>(null), [msg, setMsg] = useState(''), [stand, setStand] = useState<Record<string, string>>({}), [bodies, setBodies] = useState(0)
  const [tab, setTab] = useState<Tab>('build'), steps = useRef(new Map<string, () => ReturnType<typeof stepInputOf>>())
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number } | null>(null), once = useOnce(), now = useNow({ doc }), dirty = text(sys) !== doc.saved
  useEffect(() => { remember(KEEP, JSON.stringify(doc)) }, [doc])
  // Nach einem Dialog gilt der Stand von jetzt, nicht der beim Öffnen des Dialogs
  const edit = (s: System) => { past.current = [...past.current.slice(-49), now.current?.doc.sys ?? sys]; setDoc(d => ({ ...d, sys: s })) }
  // Der Name wird nicht zurückgenommen: Er steht nicht im Verlauf und ginge sonst mit dem nächsten Schritt verloren
  const undo = () => { const s = past.current.pop(); if (s) setDoc(d => ({ ...d, sys: { ...s, name: d.sys.name } })) }

  // ---------- Platinen lesen; geänderte Dateien beim Zurückkehren ins Fenster neu ----------
  const loading = useRef(new Set<string>()), asked = useRef(new Set<string>())
  const load = useCallback(async (p: string) => {
    if (loading.current.has(p)) return
    loading.current.add(p); let time: number | null | undefined
    // Zeitstempel vor dem Lesen: Ändert sich die Datei dabei, fällt es beim nächsten Blick auf. Er gilt erst nach dem Lesen, damit eine
    // gesperrte Datei gleich wieder versucht wird, eine unbrauchbare aber erst, wenn sie sich ändert
    try { const [t] = await systemFiles.times([p]), f = await readBoardPath(p); time = t; if (!asked.current.has(p)) return /* inzwischen entfernt */; const board = f && importBoard(f.name, f.bytes, f); setRead(r => ({ ...r, [p]: board ? { board, time } : { ...r[p], error: 'nicht gefunden oder noch nicht freigegeben', time } })) }
    catch (e) { const error = errText(e); if (asked.current.has(p)) setRead(r => ({ ...r, [p]: { ...r[p], error, time } })) } finally { loading.current.delete(p) }
  }, [])
  useEffect(() => { for (const b of sys.boards) if (!asked.current.has(b.path)) { asked.current.add(b.path); void load(b.path) } }, [sys.boards, load])
  // Entfernte Platinen loslassen; kommt eine über Rückgängig wieder, liest der Schritt oben sie neu
  useEffect(() => {
    const keep = new Set(sys.boards.map(b => b.path)); for (const p of asked.current) if (!keep.has(p)) asked.current.delete(p)
    setRead(r => Object.keys(r).every(p => keep.has(p)) ? r : Object.fromEntries(Object.entries(r).filter(([p]) => keep.has(p))))
  }, [sys.boards])
  const seen = useRef(read), looking = useRef(false); seen.current = read
  useEffect(() => {
    const look = async () => {
      if (looking.current) return
      looking.current = true
      const l = Object.keys(seen.current).filter(p => asked.current.has(p)); let t: (number | null)[]; try { t = await systemFiles.times(l) } catch { return /* beim nächsten Mal wieder */ } finally { looking.current = false }
      l.forEach((p, i) => { if (!asked.current.has(p)) return; const s = fileStep(seen.current[p], t[i]); if (s === 'load') void load(p); else if (s) setRead(r => r[p] ? { ...r, [p]: { ...r[p], gone: s === 'gone' } } : r) })
    }
    const on = () => void look(); window.addEventListener('focus', on); const t = window.setInterval(on, 5000)
    return () => { window.removeEventListener('focus', on); window.clearInterval(t) }
  }, [load])
  const boards = useMemo(() => new Map(sys.boards.flatMap((b): [string, Board][] => { const x = open && same(b.path, openPath) ? open : read[b.path]?.board; return x ? [[b.id, x]] : [] })), [sys.boards, read, open, openPath])
  const shown = useMemo(() => !drag ? sys : { ...sys, boards: sys.boards.map(b => b.id === drag.id ? { ...b, pose: { ...b.pose, x: b.pose.x + drag.dx, y: b.pose.y + drag.dy } } : b) }, [sys, drag])
  const lay = useMemo<Layout>(() => layoutSystem(shown, boards), [shown, boards])

  // ---------- Szene ----------
  useEffect(() => { forgetFailed(); const s = new SystemScene(host.current!); setScene(s); root.current?.focus({ preventScroll: true }); return () => { setScene(null); s.dispose() } }, [])
  useEffect(() => { if (!scene) return; scene.onPick = setPick; scene.pick(pick) }, [scene, pick, bodies])
  useEffect(() => {
    if (!scene) return
    scene.canMove = id => !lay.held.has(id)
    scene.onMove = (id, dx, dy, done) => { const r = (v: number) => Math.round(v * 2) / 2; if (!done) { setDrag({ id, dx: r(dx), dy: r(dy) }); return } setDrag(null); if (dx || dy) edit({ ...sys, boards: sys.boards.map(b => b.id === id ? { ...b, pose: { ...b.pose, x: b.pose.x + r(dx), y: b.pose.y + r(dy) } } : b) }) }
  }) // jeweils mit dem neuesten Stand
  useEffect(() => { if (scene) for (const [id, p] of lay.poses) scene.pose(id, p) }, [scene, lay, bodies])
  const count = useRef(0)
  useEffect(() => { if (scene && bodies && [...boards.keys()].every(id => scene.has(id)) && count.current !== boards.size) { count.current = boards.size; scene.fit() } }, [scene, bodies, boards])
  useEffect(() => { if (scene) for (const id of Object.keys(stand)) if (!boards.has(id)) scene.drop(id) }, [scene, boards, stand])
  const [halted, setHalted] = useState<Record<string, boolean>>({}), [again, setAgain] = useState(0), [only, setOnly] = useState(false)
  const [measured, setMeasured] = useState<Record<string, { of: Board; board: Board }>>({}), boxes = useRef(new Map<string, Box3 | undefined>()), nowBoards = useRef(boards); nowBoards.current = boards
  const ready = useCallback((id: string, s: string, h: boolean, m: Board) => { setMeasured(x => ({ ...x, [id]: { of: nowBoards.current.get(id)!, board: m } })); setStand(x => ({ ...x, [id]: s })); setHalted(x => ({ ...x, [id]: h })); setBodies(n => n + 1) }, [])

  // ---------- Bearbeiten ----------
  const have = async (p: string, board: Board) => { asked.current.add(p); const [time] = await systemFiles.times([p]).catch(() => [null]); setRead(r => ({ ...r, [p]: { board, time } })) }
  const put = (p: string, name: string, b: Board | null) => {
    const cur = now.current?.doc.sys ?? sys, x = b ?? read[p]?.board; let n = cur.boards.length + 1; while (cur.boards.some(q => q.id === 'p' + n)) n++
    if (b && !same(p, openPath)) { asked.current.add(p); void have(p, b) }
    setPick('p' + n); edit({ ...cur, boards: [...cur.boards, { id: 'p' + n, path: p, name, pose: x ? freeSpot(cur, boards, x) : { x: 0, y: 0, z: 0, rot: 0, flip: false } }] })
  }
  const add = () => once.run(async () => { setMsg(''); try { const f = await pickOtherBoard(); if (!f) return; if (!f.path) { setMsg('Platinen lassen sich nur in der Desktop-Anwendung zu einem Verbund verbinden.'); return } const b = importBoard(f.name, f.bytes, f); put(f.path, b.name || f.name, b) } catch (e) { setMsg(`Platine nicht lesbar: ${errText(e)}`) } })
  const addOpen = () => once.run(async () => { if (!open || !openPath) return; await systemFiles.allow(openPath); put(openPath, open.name || fileName(openPath), open) })
  const swap = (id: string) => once.run(async () => { setMsg(''); const f = await pickOtherBoard().catch(e => { setMsg(errText(e)); return null }); if (!f?.path) return; try { await have(f.path, importBoard(f.name, f.bytes, f)) } catch (e) { setMsg(`Platine nicht lesbar: ${errText(e)}`); return } const cur = now.current?.doc.sys ?? sys; edit({ ...cur, boards: cur.boards.map(b => b.id === id ? { ...b, path: f.path! } : b) }) })
  const setPose = (id: string, p: Partial<Pose>) => edit({ ...sys, boards: sys.boards.map(b => b.id === id ? { ...b, pose: { ...b.pose, ...p } } : b) })
  const setPlug = (i: number, p: Plug | null) => {
    // Gelöst bleibt die Platine, wo sie gerade steht
    const boards2 = sys.boards.map(b => lay.held.has(b.id) ? { ...b, pose: lay.poses.get(b.id)! } : b)
    edit({ ...sys, boards: boards2, plugs: p ? sys.plugs.map((x, k) => k === i ? p : x) : sys.plugs.filter((_, k) => k !== i) })
  }
  const save = (as = false) => once.run(async () => {
    setMsg('')
    const s = sys, f = path && !as ? path : null
    try {
      // Mit vollen Pfaden: Erst das Hauptprogramm kennt den Speicherort und schreibt Platinen daneben relativ
      const r = await systemFiles.save(f, `${s.name}.${SYSTEM_EXT}`, text(s), path ?? undefined)
      if (!r) return
      if ('changed' in r) { setMsg('Die Datei wurde inzwischen anderswo geändert. Bitte „Speichern unter …“ nehmen.'); return }
      setDoc(d => ({ ...d, path: r.path, saved: text(s) }))
    } catch (e) { setMsg(`Nicht gespeichert: ${errText(e)}`) }
  })
  const [leave, setLeave] = useState<null | 'open' | 'new'>(null)
  const start = (what: 'open' | 'new') => { if (dirty && sys.boards.length) { setLeave(what); return } go(what) }
  const go = (what: 'open' | 'new') => { setLeave(null); void once.run(async () => {
    setMsg('')
    const fresh = (d: Doc) => { docNo++; past.current = []; asked.current.clear(); setRead({}); setStand({}); setHalted({}); setMeasured({}); boxes.current.clear(); setDrag(null); setSpot(null); setPick(null); count.current = 0; setDoc(d) }
    if (what === 'new') { fresh({ sys: EMPTY, path: null, saved: text(EMPTY) }); return }
    try { const f = await systemFiles.open(); if (!f) return; const s = loadSystem(f.text), full = { ...s, boards: s.boards.map(b => ({ ...b, path: absPath(f.path, b.path) })) }; fresh({ sys: full, path: f.path, saved: text(full) }) } catch (e) { setMsg(errText(e)) }
  }) }
  const keys = (e: React.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).tagName === 'INPUT') return
    const k = e.key.toLowerCase(); if (k === 's') { e.preventDefault(); void save(e.shiftKey) } else if (k === 'z') { e.preventDefault(); undo() }
  }
  // ---------- Kabel, Zusammenstöße, Netze ----------
  const cables = sys.cables ?? [], setCables = (l: Cable[]) => { const { cables: _, ...rest } = sys; edit(l.length ? { ...rest, cables: l } : rest) }
  /** Enden der Kabel im Verbund: Pinmitte, ein Stück vor dem Stecker */
  const ends = useMemo(() => (shown.cables ?? []).map(c => {
    const at = (e: Cable['a']) => { const b = boards.get(e.board), p = lay.poses.get(e.board), m = b && pinCentre(b, e.ref), f = b?.footprints.find(x => x.ref === e.ref); if (!b || !p || !m || !f) return null; const q = place(b, p, m), up = (f.side === 'top') !== p.flip; return { x: q.x, y: q.y, z: up ? p.z + b.thickness + 5 : p.z - 5, up } }
    const a = at(c.a), b = at(c.b); return a && b ? { a, b, dist: Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) } : null
  }), [shown.cables, boards, lay])
  const cabled = useMemo(() => cables.map((c, i): { r?: CableReport; why?: string } => {
    const A = boards.get(c.a.board), B = boards.get(c.b.board); if (!A || !B) return { why: 'Eine der Platinen ist nicht geladen.' }
    try { return { r: cableReport(A, B, c, sys.boards.find(b => b.id === c.b.board)?.name ?? 'Gegenplatine', ends[i]?.dist) } } catch (e) { return { why: errText(e) } }
  }), [cables, boards, ends, sys.boards]) // eslint-disable-line react-hooks/exhaustive-deps
  // Während des Ziehens steht der letzte Stand; die Szene zeigt die neue Lage sofort
  const clash = useMemo(() => drag ? null : findClashes(sys, new Map([...boards].map(([id, b]) => [id, measured[id]?.of === b ? measured[id].board : b])), lay), [sys, boards, measured, lay, drag]), lastClash = useRef(clash); if (clash) lastClash.current = clash
  const [spot, setSpot] = useState<Clash | null>(null)
  const nets = useMemo(() => systemNets([...lay.plugs.flatMap(p => p.ok && p.report ? [{ a: p.plug.a, b: p.plug.b, rows: p.report.rows }] : []), ...cables.flatMap((c, i) => cabled[i].r ? [{ a: c.a, b: c.b, rows: cabled[i].r!.rows }] : [])], id => sys.boards.find(b => b.id === id)?.name ?? id), [lay.plugs, cabled]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { scene?.cables(ends.flatMap(e => e ? [e] : [])) }, [scene, ends])
  // ---------- Messen: neu zusammengesetzt nur, wenn sich Platinen, Namen oder Verbindungen ändern, nicht beim Schieben
  const links: SysLink[] = [...lay.plugs.flatMap(p => p.ok && p.report ? [{ a: p.plug.a, b: p.plug.b, rows: p.report.rows, pitch: Math.min(p.report.a.pitch ?? Infinity, p.report.b.pitch ?? Infinity) }] : []), ...cables.flatMap((c, i) => { const r = cabled[i].r; return r ? [{ a: c.a, b: c.b, rows: r.rows, pitch: Math.min(r.mate.a.pitch ?? Infinity, r.mate.b.pitch ?? Infinity), cable: c }] : [] })]
  const linkKey = tab === 'bench' ? JSON.stringify([sys.boards.map(b => [b.id, b.name]), links.map(l => [l.a, l.b, l.rows.map(r => [r.a, r.b]), l.cable?.len, l.cable?.area])]) : ''
  const merged = useMemo(() => tab === 'bench' && boards.size ? mergeSystem(sys, boards, links) : null, [linkKey, boards]) // eslint-disable-line react-hooks/exhaustive-deps
  const bench = useMemo(() => merged && { ...merged.board, bench: benchJoin(merged.base, sys.bench, merged.tags) }, [merged, sys.bench])
  const loose = tab === 'bench' ? [...lay.plugs.filter(p => !p.ok).map(p => `${p.plug.a.ref} – ${p.plug.b.ref}`), ...cables.filter((_, i) => !cabled[i].r).map(c => `${c.a.ref} – ${c.b.ref}`)] : []
  /** Bauteil des Prüfstands („R1@Modul“, „Kontakt J2.1@Modul“) im Bild zeigen */
  const showPart = (ref: string) => {
    const i = ref.lastIndexOf('@'), id = merged && [...merged.tags].find(([, t]) => t === ref.slice(i + 1))?.[0], b = id && boards.get(id), pose = id && lay.poses.get(id), r = ref.slice(0, i).replace(/^(Kontakt|Ader) (.*)\..*$/, '$2'), f = b && b.footprints.find(x => x.ref === r)
    if (!id || !b || !pose || !f) return
    const q = place(b, pose, (f.pads.length ? pinCentre(b, r) : null) ?? f.at); setPick(id); scene?.mark({ x: q.x, y: q.y, z: (f.side === 'top') !== pose.flip ? pose.z + b.thickness : pose.z })
  }
  const report = (orders: { name: string; state: string }[]) => systemReport({ sys, lay, cables: cables.map((c, i) => ({ c, ...cabled[i] })), clash: lastClash.current, nets, missing: sys.boards.filter(b => !boards.has(b.id)).map(b => b.name ?? b.id), orders, date: new Date() })
  useEffect(() => { setSpot(null) }, [sys, boards])
  useEffect(() => { scene?.mark(spot?.at ?? null) }, [scene, spot, tab])
  const gone = sys.boards.filter(b => boards.has(b.id) && !same(b.path, openPath) && read[b.path]?.gone).map(b => b.name ?? b.id)
  const name = (id: string) => sys.boards.find(b => b.id === id)?.name ?? id
  const errors = lay.plugs.reduce((n, p) => n + (p.ok ? p.report?.counts.error ?? 0 : 1), 0) + cabled.reduce((n, c) => n + (c.r?.counts.error ?? 1), 0)
  return <div className="dlgback sysback"><div className="sysview" ref={root} tabIndex={-1} onKeyDown={keys} onPointerDown={e => { if (!(e.target as HTMLElement).closest('input, select, button')) root.current?.focus({ preventScroll: true }) }} role="dialog" aria-label="Mehrere Platinen" data-help="system">
    <header>
      <b>Mehrere Platinen</b><input className="sysname" aria-label="Name des Verbunds" value={sys.name} onChange={e => setDoc(d => ({ ...d, sys: { ...d.sys, name: e.target.value } }))} />
      <small title={path ?? undefined}>{path ? fileName(path) : 'noch keine Datei'}{dirty ? ' · nicht gespeichert' : ''}</small><span className="grow" />
      <button onClick={() => start('new')}>Neu</button><button onClick={() => start('open')}>Öffnen …</button><button className={dirty ? 'primary' : ''} disabled={!sys.boards.length} onClick={() => void save()} title="Speichern (Strg+S)">Speichern</button><button disabled={!sys.boards.length} onClick={() => void save(true)}>Speichern unter …</button>
      <button className="icon" aria-label="Schließen" title="Zurück zur Platine. Der Verbund bleibt hier stehen." onClick={onClose}>✕</button>
    </header>
    {leave && <div className="advice sysleave"><b>Der Verbund ist nicht gespeichert.</b> <button onClick={() => { setLeave(null); void save() }}>Speichern …</button> <button onClick={() => go(leave)}>Verwerfen</button> <button onClick={() => setLeave(null)}>Abbrechen</button></div>}
    <div className="sysbody">
      <div className="sysstage">
        <div ref={host} className="syscanvas" />
        <div className="viewbar"><button onClick={() => scene?.fit('iso')}>3D</button><button onClick={() => scene?.fit('top')}>Oben</button><button onClick={() => scene?.fit('front')}>Seite</button><span className="sep" /><button disabled={!past.current.length} onClick={undo} title="Rückgängig (Strg+Z)">↶</button></div>
        {!sys.boards.length && <div className="schempty"><b>Noch keine Platine</b>Zwei oder mehr Platinen hinzufügen, dann ihre Stift- und Buchsenleisten zusammenstecken. BoardLab richtet sie aus und prüft, welche Pins aufeinander treffen.</div>}
        {pick && <div className="layouthint">{lay.held.has(pick) ? `${name(pick)} ist aufgesteckt und folgt der anderen Platine.` : `${name(pick)} ziehen verschiebt sie, daneben ziehen dreht das Bild.`}</div>}
      </div>
      <aside className={tab === 'bench' ? 'wide' : ''}>
        <div className="seg small systabs" role="tablist" aria-label="Bereiche des Verbunds">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
        {gone.length > 0 && <p className="hint warn" role="alert">Die Datei fehlt, oder ihr Laufwerk antwortet nicht: {gone.join(', ')}. Gezeigt und gerechnet wird der zuletzt gelesene Stand. Ist sie wieder da, geht es von selbst weiter.</p>}
        {tab === 'bom' && <SystemBom sys={sys} boards={boards} cables={cables.map((c, i) => ({ c, wires: cabled[i].r?.wires.length ?? 0 }))} report={report} step={id => steps.current.get(id)?.()} />}
        {tab === 'bench' && (!bench ? <p className="hint">Erst Platinen hinzufügen, dann lässt sich der ganze Verbund rechnen.</p> : <>
          <p className="hint">Alle Platinen zusammen gerechnet, jeder Steckkontakt mit 20 mΩ, Kabel mit ihrer Länge und Ader (Richtwerte). Leiterbahnen prüft jede Platine für sich unter „Messen“.</p>
          {loose.length > 0 && <p className="hint warn">Hier nicht verbunden gerechnet, weil die Verbindung noch nicht stimmt: {loose.join(', ')}.</p>}
          {sys.boards.length > boards.size && <p className="hint warn">Nicht geladen und darum nicht mitgerechnet: {sys.boards.filter(b => !boards.has(b.id)).map(b => b.name ?? b.id).join(', ')}.</p>}
          {merged!.open.map((t, i) => <p key={i} className="hint warn">{t}</p>)}
          {merged!.notes.length > 0 && <details><summary>{merged!.notes.length} {merged!.notes.length === 1 ? 'Einspeisung' : 'Einspeisungen'} weggelassen</summary>{merged!.notes.map((t, i) => <p key={i} className="hint">{t}</p>)}</details>}
          <Workbench system={'verbund:' + docNo} board={bench} lib={parts} showPart={showPart} undo={past.current.length ? undo : undefined} onChange={b => { const { bench: _, ...rest } = sys, d = benchDiff(merged!.base, b.bench, merged!.tags); edit(d ? { ...rest, bench: d } : rest) }} />
        </>)}
        {tab === 'build' && <>
        <h2>Platinen</h2>
        {sys.boards.map(b => <BoardCard key={b.id} b={b} on={pick === b.id} pick={() => setPick(b.id)} board={boards.get(b.id)} error={same(b.path, openPath) ? undefined : read[b.path]?.error} live={same(b.path, openPath)} held={lay.held.has(b.id)} pose={lay.poses.get(b.id) ?? b.pose} stand={stand[b.id]}
          setPose={p => setPose(b.id, p)} swap={() => void swap(b.id)} remove={() => { setPick(null); edit({ ...sys, boards: sys.boards.filter(x => x.id !== b.id).map(x => lay.held.has(x.id) ? { ...x, pose: lay.poses.get(x.id)! } : x), plugs: sys.plugs.filter(p => p.a.board !== b.id && p.b.board !== b.id), ...(sys.cables ? { cables: sys.cables.filter(p => p.a.board !== b.id && p.b.board !== b.id) } : {}) }) }} />)}
        {sys.boards.some(b => /Ersatzdarstellung/.test(stand[b.id] ?? '')) && <label className="check line" title="Bauteile mit echtem 3D-Modell treten zurück"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />Nur Ersatzdarstellungen hervorheben</label>}
        {sys.boards.some(b => halted[b.id]) && <p className="hint warn">Die Suche nach 3D-Modellen kam nicht bis zum Ende: EasyEDA bremst oder ist nicht erreichbar. <button className="link" onClick={() => { forgetFailed(); setHalted({}); setAgain(n => n + 1) }}>Erneut suchen</button></p>}
        <button className="wide" onClick={() => void add()}>Platine hinzufügen …</button>
        {open && openPath && !sys.boards.some(b => same(b.path, openPath)) && <button className="wide" onClick={() => void addOpen()}>Offene Platine „{open.name}“ hinzufügen</button>}
        {open && !openPath && <p className="hint">Die offene Platine erst speichern, dann lässt sie sich hinzufügen.</p>}
        {msg && <p className="hint warn" role="alert">{msg}</p>}
        <h2>Verbindungen{errors > 0 && <span className="chip error">{errors} Fehler</span>}</h2>
        {lay.plugs.map((p, i) => <PlugCard key={i} s={p} name={name} set={x => setPlug(i, x)} />)}
        {cables.map((c, i) => <CableCard key={'k' + i} c={c} r={cabled[i].r} why={cabled[i].why} name={name} pinsB={cabled[i].r?.mate.b.pins.map(p => p.num) ?? []} set={x => setCables(x ? cables.map((y, k) => k === i ? x : y) : cables.filter((_, k) => k !== i))} />)}
        {lastClash.current?.open.map((o, i) => <p key={'o' + i} className="hint">{o.a.ref} ({name(o.a.board)}) und {o.b.ref} ({name(o.b.board)}) liegen aufeinander, sind aber nicht verbunden. <button className="link" onClick={() => edit({ ...sys, plugs: [...sys.plugs, { a: o.a, b: o.b }] })}>Verbinden</button></p>)}
        <NewPlug sys={sys} boards={boards} pick={pick} name={name} add={p => { edit({ ...sys, plugs: [...sys.plugs, p] }); count.current = 0; setBodies(n => n + 1) }} cable={(a, b) => { const i = Math.hypot(...(() => { const p = lay.poses.get(a.board), q = lay.poses.get(b.board); return p && q ? [p.x - q.x, p.y - q.y] : [0, 0] })()); setCables([...cables, { a, b, mode: 'straight', len: Math.max(100, Math.ceil(i * 1.3 / 50) * 50), area: 0.25 }]) }} />
        {lastClash.current && boards.size > 1 && <ClashList r={lastClash.current} name={name} show={setSpot} shown={spot} />}
        {nets.nets.length > 0 && <NetList r={nets} name={name} />}
        </>}
      </aside>
    </div>
    {scene && sys.boards.map(b => boards.has(b.id) && <BoardBody key={b.id + b.path} id={b.id} board={boards.get(b.id)!} path={b.path} lib={lib} scene={scene} onReady={ready} again={again} boxes={boxes.current} steps={steps.current} only={only} />)}
  </div></div>
}

function BoardCard({ b, on, pick, board, error, live, held, pose, stand, setPose, swap, remove }: { b: System['boards'][number]; on: boolean; pick(): void; board?: Board; error?: string; live: boolean; held: boolean; pose: Pose; stand?: string; setPose(p: Partial<Pose>): void; swap(): void; remove(): void }) {
  const f = (k: 'x' | 'y' | 'z' | 'rot', label: string, unit: string) => <label><span>{label}</span><NumIn value={Math.round(pose[k] * 100) / 100} step={k === 'rot' ? 90 : 1} min={-5000} max={5000} label={`${label} von ${b.name ?? b.id}`} onCommit={v => v !== undefined && setPose({ [k]: v })} /><em>{unit}</em></label>
  return <div className={'selcard syscard' + (on ? ' on' : '')} onClick={pick}>
    <div className="big">{b.name ?? b.id}<small title={b.path}>{fileName(b.path)}{live ? ' · gerade geöffnet' : ''}</small></div>
    {error && <p className="hint error">{board ? `Neuer Stand nicht lesbar, gezeigt wird der letzte: ${error}` : error} <button className="link" onClick={swap}>Datei wählen …</button></p>}
    {board && <p className="hint">{stand ?? 'wird aufgebaut …'}</p>}
    {on && board && (held ? <p className="hint">Lage folgt aus der Steckverbindung.</p> : <div className="syspose">{f('x', 'X', 'mm')}{f('y', 'Y', 'mm')}{f('z', 'Höhe', 'mm')}{f('rot', 'Drehung', '°')}<label className="chk"><input type="checkbox" checked={pose.flip} onChange={e => setPose({ flip: e.target.checked })} />gewendet</label></div>)}
    {on && <div className="row"><button onClick={e => { e.stopPropagation(); swap() }}>Andere Datei …</button><button onClick={e => { e.stopPropagation(); remove() }}>Entfernen</button></div>}
  </div>
}

function PlugCard({ s, name, set }: { s: PlugState; name(id: string): string; set(p: Plug | null): void }) {
  const { plug: p, report: r } = s, swapped = s.map && Object.entries(s.map).some(([a, b]) => a !== b), bad = r?.rows.filter(x => x.level === 'error' || x.level === 'warn') ?? []
  return <div className="selcard syscard">
    <div className="big">{p.a.ref} ↔ {p.b.ref}<small>{name(p.a.board)} / {name(p.b.board)}</small></div>
    {!s.ok ? <p className="hint error">{s.why}</p> : <>
      <div className="legendrow"><span className={`chip ${r?.counts.error ? 'error' : 'ok'}`}>{r?.counts.error ?? 0} Fehler</span><span className={`chip ${r?.counts.warn ? 'warn' : 'ok'}`}>{r?.counts.warn ?? 0} {r?.counts.warn === 1 ? 'Warnung' : 'Warnungen'}</span></div>
      <p className="hint">{Object.keys(s.map ?? {}).length} Pins liegen aufeinander. {swapped ? `Die Nummern sind dabei verschieden, zum Beispiel ${Object.entries(s.map!).filter(([a, b]) => a !== b).slice(0, 2).map(([a, b]) => `${a} auf ${b}`).join(', ')}.` : 'Jede Nummer trifft dieselbe Nummer.'}</p>
      {r && r.mech.filter(m => m.level === 'error' || m.level === 'warn').map((m, i) => <p key={i} className={`hint ${m.level}`}>{m.text}</p>)}
      {r && <details><summary>{bad.length ? `${bad.length} ${bad.length === 1 ? 'auffälliger Pin' : 'auffällige Pins'}` : 'Pins ansehen'}</summary><table className="tbl"><thead><tr><th>{p.a.ref}</th><th /><th>{p.b.ref}</th><th /></tr></thead><tbody>{(bad.length ? bad : r.rows).map((x, i) => <tr key={i} title={x.text}><td><b>{x.a || '–'}</b></td><td>{pinFnText(x.fa)}</td><td><b>{x.b ?? '–'}</b></td><td>{pinFnText(x.fb)}<small className={x.level}>{x.text}</small></td></tr>)}</tbody></table></details>}
    </>}
    <div className="syspose"><label title={`${s.flat ? 'Zwischen den vordersten Pinreihen der beiden abgewinkelten Stecker.' : 'Zwischen den beiden Platinenflächen.'} Leer gilt der Richtwert nach Raster, genau steht es im Datenblatt der Steckverbinder.`}><span>{s.flat ? 'Pinreihen' : 'Abstand'}</span><NumIn optional className="wide" value={p.gap} placeholder={`${String(Math.round(s.gap * 10) / 10).replace('.', ',')} geschätzt`} min={0} max={200} step={0.5} label="Platinenabstand" onCommit={gap => { const { gap: _, ...q } = p; set(gap === undefined ? q : { ...q, gap }) }} /><em>mm</em></label>
      {(s.both || p.turn) && <label className="chk"><input type="checkbox" checked={!!p.turn} onChange={e => set({ ...p, turn: e.target.checked || undefined })} />um 180° gedreht</label>}
      <label className="field"><span>Sitz</span><select value={p.through ?? ''} onChange={e => { const { through: _, ...q } = p; set(e.target.value ? { ...q, through: e.target.value as 'a' | 'b' } : q) }}><option value="">wie gezeichnet</option><option value="a">{p.a.ref} sitzt auf der Gegenseite</option><option value="b">{p.b.ref} sitzt auf der Gegenseite</option></select></label></div>
    <div className="row"><button onClick={() => set(null)}>Trennen</button></div>
  </div>
}

function NewPlug({ sys, boards, pick, name, add, cable }: { cable(a: Cable['a'], b: Cable['b']): void; sys: System; boards: ReadonlyMap<string, Board>; pick: string | null; name(id: string): string; add(p: Plug): void }) {
  const [a, setA] = useState(''), [b, setB] = useState('')
  const all = useMemo(() => sys.boards.flatMap(x => { const q = boards.get(x.id); return q ? connectors(q).map(f => ({ key: `${x.id}|${f.ref}`, board: x.id, ref: f.ref, value: f.value })) : [] }), [sys.boards, boards])
  const used = new Set([...sys.plugs, ...sys.cables ?? []].flatMap(p => [`${p.a.board}|${p.a.ref}`, `${p.b.board}|${p.b.ref}`])), free = all.filter(x => !used.has(x.key)), A = free.find(x => x.key === a)
  const fit = useMemo(() => A ? sys.boards.flatMap(x => x.id === A.board || !boards.has(x.id) ? [] : partnersFor(boards.get(A.board)!, A.ref, boards.get(x.id)!).map(r => `${x.id}|${r}`)) : [], [A?.key, boards]) // eslint-disable-line react-hooks/exhaustive-deps
  const others = free.filter(x => x.board !== A?.board).sort((x, y) => Number(fit.includes(y.key)) - Number(fit.includes(x.key))), B = others.find(x => x.key === b) ?? others.find(x => fit.includes(x.key))
  if (boards.size < 2) return <p className="hint">Mit zwei Platinen lassen sich hier Steckverbinder verbinden.</p>
  if (!free.length) return <p className="hint">Kein freier Steckverbinder mehr.</p>
  const label = (x: typeof free[number]) => `${name(x.board)}: ${x.ref}${x.value && x.value !== x.ref ? ` (${x.value})` : ''}`
  return <div className="sysnew"><label className="field"><span>Stecker</span><select value={A?.key ?? ''} onChange={e => { setA(e.target.value); setB('') }}><option value="">wählen …</option>{[...free].sort((x, y) => Number(y.board === pick) - Number(x.board === pick)).map(x => <option key={x.key} value={x.key}>{label(x)}</option>)}</select></label>
    {A && <label className="field"><span>steckt auf</span><select value={B?.key ?? ''} onChange={e => setB(e.target.value)}><option value="">wählen …</option>{others.map(x => <option key={x.key} value={x.key}>{fit.includes(x.key) ? 'passt · ' : ''}{label(x)}</option>)}</select></label>}
    <button className="wide primary" disabled={!A || !B} onClick={() => { add({ a: { board: A!.board, ref: A!.ref }, b: { board: B!.board, ref: B!.ref } }); setA(''); setB('') }}>Zusammenstecken</button>
    <button className="wide" disabled={!A || !B} onClick={() => { cable({ board: A!.board, ref: A!.ref }, { board: B!.board, ref: B!.ref }); setA(''); setB('') }}>Mit Kabel verbinden</button></div>
}
