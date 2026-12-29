// Die offene Platine kommt aus einem anderen Programm (EasyEDA Pro, KiCad …): nachladen, sobald dort gespeichert ist, und Runden vergleichen.
// Gelesen wird über src/main/quelle.ts; geschrieben wird in das fremde Projekt nie.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Footprint, Vec2 } from '@core/model'
import { boardDiff, diffCount, type BoardDiff } from '@core/easyeda/bild'
import { carryOver, compareRounds, cutOff, ownChanges, sameBoard, sameFile, shrunk, toEasy, type Point, type Round } from '@core/easyeda/wechsel'
import type { ChecksInput } from './checksData'
import { errText } from './asyncGuard'
import { GONE, runHeavy } from './heavyJob'
import { readAside } from './importJob'
import { sameState } from './quiet'
import { easyApi, sourceApi, type OpenedFile } from './platform'

export const isEasy = (path: string) => /\.eprj3$/i.test(path)
/** Programm, aus dem die Datei kommt */
export const programOf = (path: string): string => isEasy(path) || /\.(eprj2?|epro2?)$/i.test(path) ? 'EasyEDA' : /\.kicad_pcb$/i.test(path) ? 'KiCad' : /\.pcbdoc$/i.test(path) ? 'Altium' : /\.fbrd$/i.test(path) ? 'Fusion' : /\.brd$/i.test(path) ? 'EAGLE' : 'der Datei'
/** Ein exportiertes Archiv ändert sich beim Speichern in EasyEDA nicht mit */
export const isExport = (path: string) => /\.(epro2?|zip)$/i.test(path)

/** Runde, die eine KI über MCP gezählt hat (mit den Prüfungen von EasyEDA) */
export interface KiRound { n: number; at: number; errors: number; warnings: number; score: number | null; took?: number; model?: string }
export interface PastRound { n: number; at: number; errors: number; warnings: number; score?: number | null }
interface Kept { stamp: string; round: Round | null; fixed: string[]; fresh: string[]; past: PastRound[] }
interface KeptFile { board?: string; boards: Record<string, Kept>; /** Verlauf der KI, nur zum Lesen */ ki?: Record<string, KiRound[]> }
export interface Compared { n: number; first: boolean; fixed: string[]; fresh: Point[]; open: number }
export interface Source {
  path: string; easy: boolean; program: string; /** gewählte Platine, wenn die Datei mehrere enthält */ board?: string; at: number; stamp: string
  /** Stand, wie er aus der Datei kam, und wie er hier gezeigt wurde */ base: Board; shown: Board; /** Stand der Runde davor, für die Änderungen im Bild */ before: Board | null
  round: Compared | null; past: PastRound[]; ki: KiRound[]
  /** dort liegt ein neuerer Stand, hier sind eigene Änderungen: der Nutzer entscheidet */ waits: boolean
  /** gerade nicht erreichbar oder nicht lesbar */ trouble: string; /** in EasyEDA liegt vermutlich Ungespeichertes */ unsaved: boolean
}
interface Use { board: Board | null; preview: boolean; doc: () => number; /** gerade nicht nachladen (Dialog offen, KI arbeitet) */ hold: () => boolean; take(from: Board, next: Board): void; /** Angaben für die Prüfung, sobald sie zu diesem Stand gehören */ checks(b: Board): Promise<ChecksInput>; notify(t: string, k?: 'ok' | 'info', ms?: number): void; /** Note für den gezeigten Stand; null = noch nicht gerechnet */ score: number | null }

const HISTORY = 60, NONE: string[] = []
const nowText = (n: number) => new Date(n).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
export { nowText }
/** 3D-Modelle, die hier gesucht oder gewählt wurden, gehören zum Bauteil und bleiben */
const keepModels = (from: Board, to: Board): Board => {
  const was = new Map(from.footprints.map(f => [f.ref, f]))
  return { ...to, footprints: to.footprints.map(f => { const o = f.ref ? was.get(f.ref) : undefined; return o && o.lib === f.lib && (o.found && !f.found || o.drawn && f.drawn === undefined) ? { ...f, ...(o.found && !f.found ? { found: o.found } : {}), ...(o.drawn ? { drawn: true } : {}), ...(o.body && !f.body ? { body: o.body } : {}) } as Footprint : f }) }
}
const pointsOf = (input: ChecksInput) => new Promise<Point[]>((res, rej) => { runHeavy('points', input, (out, why) => out ? res(out) : rej(new Error(why ?? 'Die Prüfung ist ausgefallen.'))) })
const boardKey = (name?: string) => name ?? ''
const keptOf = (v: unknown): KeptFile => { const f = v as KeptFile | null; return f && typeof f === 'object' && f.boards && typeof f.boards === 'object' ? f : { boards: {} } }

/** Vorgemerkte Platine eines Projekts mit mehreren: beim nächsten Prüfen nicht noch einmal fragen */
export const lastBoardOf = async (path: string): Promise<string | undefined> => keptOf(await sourceApi?.rounds(path).catch(() => null)).board

export function useSource(u: Use) {
  const [src, setSrc] = useState<Source | null>(null), [busy, setBusy] = useState(false), [picture, setPicture] = useState(false)
  const now = useRef(u); now.current = u
  const ref = useRef<{ src: Source; doc: number } | null>(null), running = useRef(false), line = useRef<Promise<unknown>>(Promise.resolve())
  /** Rundenstand lesen, ändern und schreiben immer am Stück: Sonst überschriebe eine Note eine inzwischen gezählte Runde */
  const inTurn = <T,>(run: () => Promise<T>): Promise<T> => { const p = line.current.then(run, run); line.current = p.catch(() => undefined); return p }
  const put = useCallback((s: Source | null, doc = now.current.doc()) => { ref.current = s ? { src: s, doc } : null; setSrc(s) }, [])
  const live = !!src && !!u.board && !u.preview && ref.current?.doc === u.doc()
  const patch = (o: Partial<Source>) => { const r = ref.current; if (r) put({ ...r.src, ...o }, r.doc) }

  /** Befunde des Stands zählen und mit der Runde davor vergleichen; derselbe Stand zählt nicht zweimal */
  const count = async (doc: number, s: Source, same: boolean) => {
    const points = await pointsOf(await now.current.checks(s.shown)), here = () => ref.current?.doc === doc && ref.current.src.base === s.base; if (!here()) return
    await inTurn(async () => {
    const file = keptOf(await sourceApi?.rounds(s.path).catch(() => null)), k = file.boards[boardKey(s.board)]; if (!here()) return
    const again = !!k?.round && (k.stamp === s.stamp || same), c = compareRounds(again ? { ...k.round!, n: k.round!.n - 1 } : k?.round ?? null, points), errors = points.filter(p => p.level === 'error').length, open = points.length
    const fixed = again ? k.fixed : c.fixed, fresh = again ? [...c.fresh, ...c.stayed].filter(p => k.fresh.includes(p.text)) : c.fresh, past = [...(k?.past ?? []).filter(p => p.n !== c.round.n), { n: c.round.n, at: s.at, errors, warnings: open - errors }].slice(-HISTORY)
    const first = c.round.n === 1; patch({ round: { n: c.round.n, first, fixed: first ? [] : fixed, fresh: first ? [] : fresh, open }, past, ki: file.ki?.[boardKey(s.board)] ?? (s.board === undefined ? Object.values(file.ki ?? {})[0] : undefined) ?? [] })
    await sourceApi?.rounds(s.path, { board: s.board, boards: { ...file.boards, [boardKey(s.board)]: { stamp: s.stamp, round: c.round, fixed: first ? [] : fixed, fresh: first ? [] : fresh.map(p => p.text), past } } } satisfies KeptFile).catch(() => undefined)
    if (!again && !first) now.current.notify(`Runde ${c.round.n}: ${fixed.length} behoben, ${fresh.length} neu, ${open} offen`, fresh.length ? 'info' : 'ok', 6000)
    })
  }
  /** Eine Datei wurde gerade geöffnet */
  const begin = useCallback(async (path: string | undefined, board: string | undefined, b: Board, seen: Promise<string | null> | null) => {
    const doc = now.current.doc(); setPicture(false)
    if (!sourceApi || !path || /\.boardlab$/i.test(path) || isExport(path)) { put(null); return }
    const stamp = await seen?.catch(() => null); if (!stamp || now.current.doc() !== doc) { if (now.current.doc() === doc) put(null); return }
    const s: Source = { path, easy: isEasy(path), program: programOf(path), ...(board !== undefined ? { board } : {}), at: Date.now(), stamp, base: b, shown: b, before: null, round: null, past: [], ki: [], waits: false, trouble: '', unsaved: false }
    put(s, doc); await count(doc, s, false).catch(e => { if (ref.current?.doc === doc && ref.current.src.base === b && errText(e) !== GONE) patch({ trouble: errText(e) }) })
  }, [put]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Neuen Stand holen. ask: eigene Änderungen am Layout nicht still ersetzen */
  /** true: Dieselbe Fassung später noch einmal versuchen, das Lesen selbst ist gescheitert */
  const load = async (ask: boolean): Promise<boolean> => {
    const r = ref.current; if (!r || running.current || !sourceApi) return true
    running.current = true; setBusy(true)
    const mine = () => ref.current?.doc === r.doc && now.current.doc() === r.doc && !now.current.preview
    try {
      const got = await sourceApi.read(r.src.path); if (!mine()) return true
      if (!got) { patch({ trouble: `Die Datei ist gerade nicht erreichbar. Hier steht der Stand von ${nowText(r.src.at)} Uhr.` }); return true }
      const f = { ...got.file, ...(r.src.board !== undefined ? { board: r.src.board } : {}) } as OpenedFile, x = await readAside(f); if (!mine()) return true
      if (!('board' in x)) { patch({ stamp: got.stamp, trouble: 'In der Datei liegen jetzt mehrere Platinen. Bitte neu öffnen und eine auswählen.' }); return false }
      const cur = now.current.board!, s = ref.current!.src, own = !sameState(cur, s.shown) && ownChanges(cur, s.shown).length > 0
      if (!sameBoard(s.base, x.board)) { patch({ stamp: got.stamp, trouble: 'In der Datei steht jetzt eine andere Platine. Bitte neu öffnen.' }); return false }
      if (cutOff(x.board) && !cutOff(s.base)) { patch({ trouble: `Die Datei ist unvollständig, vermutlich wird sie gerade geschrieben. Hier steht der Stand von ${nowText(r.src.at)} Uhr.` }); return false }
      const lost = shrunk(s.base, x.board); if (lost && ask) { patch({ trouble: `Im neuen Stand fehlen die meisten ${lost}. Ist das so gewollt, auf „Neu laden“ klicken. Hier steht der Stand von ${nowText(r.src.at)} Uhr.` }); return false }
      const same = sameFile(s.base, x.board)
      if (same && !own) { patch({ stamp: got.stamp, at: Date.now(), trouble: '', waits: false, unsaved: false }); return false }
      if (own && ask) { patch({ waits: !same, trouble: '' }); if (same) patch({ stamp: got.stamp }); return false }
      const next = keepModels(cur, carryOver(cur, x.board, s.base)), n: Source = { ...s, stamp: got.stamp, at: Date.now(), base: x.board, shown: next, before: same ? s.before : s.base, waits: false, trouble: '', unsaved: false }
      now.current.take(cur, next); put(n, r.doc); await count(r.doc, n, same); return false
    } catch (e) { if (errText(e) === GONE) return true; const gone = /EBUSY|EPERM|EACCES|ENOENT|ENETUNREACH|erreichbar/i.test(errText(e)); if (mine()) patch({ trouble: `Der neue Stand ließ sich nicht lesen (${errText(e)}). Hier steht der von ${nowText(r.src.at)} Uhr.` }); return gone } finally { running.current = false; setBusy(false) }
  }
  const untouched = (s: Source) => { const b = now.current.board; return !!b && (sameState(b, s.shown) || !ownChanges(b, s.shown).length) }
  const loadRef = useRef(load); loadRef.current = load
  // Beim Zurückkehren ins Fenster und alle 5 Sekunden nachsehen; Dateiwächter gehen auf Netzlaufwerken nicht
  useEffect(() => {
    if (!live) return
    let on = true, looking = false, tried = ''
    const look = async () => {
      const r = ref.current; if (!r || looking || running.current || now.current.hold() || now.current.preview || now.current.doc() !== r.doc) return
      looking = true
      try {
        const s = await sourceApi!.stamp(r.src.path).catch(() => null); if (!on || ref.current?.doc !== r.doc) return
        if (s === '' || s === null) { const t = `Die Datei ist gerade nicht erreichbar. Hier steht der Stand von ${nowText(r.src.at)} Uhr.`; if (ref.current.src.trouble !== t) patch({ trouble: t }) }
        // Wartet ein neuer Stand und der Nutzer hat seine Änderung zurückgenommen, geht es von selbst weiter.
        // Eine unlesbare Fassung wird erst wieder versucht, wenn sie sich ändert
        else if (s !== ref.current.src.stamp && (s !== tried || ref.current.src.waits && untouched(ref.current.src))) { tried = s; if (await loadRef.current(true)) tried = '' }
        else if (s === ref.current.src.stamp && /^Die Datei ist|ließ sich nicht lesen|fehlen die meisten/.test(ref.current.src.trouble)) patch({ trouble: '' })
      } finally { looking = false }
    }
    const go = () => void look(); window.addEventListener('focus', go); const t = window.setInterval(go, 5000)
    return () => { on = false; window.removeEventListener('focus', go); window.clearInterval(t) }
  }, [live, src?.path]) // eslint-disable-line react-hooks/exhaustive-deps

  const own = useMemo(() => live && src && !sameState(u.board, src.shown) ? ownChanges(u.board!, src.shown) : NONE, [live, src?.shown, u.board]) // eslint-disable-line react-hooks/exhaustive-deps
  // Note der Runde, sobald das Urteil für genau diesen Stand da ist
  useEffect(() => {
    if (!live || own.length || u.score === null || !src?.round) return
    const value = u.score, t = window.setTimeout(() => keepScore(value), 1500); return () => window.clearTimeout(t)
  }, [u.score, u.board, src?.round, own]) // eslint-disable-line react-hooks/exhaustive-deps
  const keepScore = (value: number) => {
    const r = ref.current; if (!r?.src.round) return
    const n = r.src.round.n, last = r.src.past.find(p => p.n === n); if (!last || last.score === value) return
    const past = r.src.past.map(p => p.n === n ? { ...p, score: value } : p); patch({ past })
    void inTurn(async () => { const f = keptOf(await sourceApi?.rounds(r.src.path)), k = f.boards[boardKey(r.src.board)]; if (k) await sourceApi?.rounds(r.src.path, { ...f, boards: { ...f.boards, [boardKey(r.src.board)]: { ...k, past: k.past.map(p => p.n === n ? { ...p, score: value } : p) } } }) }).catch(() => undefined)
  }

  const diff: BoardDiff | null = useMemo(() => { if (!live || !src?.before) return null; const d = boardDiff(src.before, src.base); return diffCount(d) ? d : null }, [live, src?.before, src?.base])
  /** Stelle in EasyEDA zeigen; refs statt at: Mitte des Bauteils */
  const show = async (q: { at?: Vec2; refs?: string[] }) => {
    const r = ref.current; if (!r?.src.easy || !easyApi) return
    const f = q.refs?.map(x => r.src.shown.footprints.find(p => p.ref === x)).find(Boolean), at = q.at ?? f?.at; if (!at) return
    const e = toEasy(at), far = q.at || !f ? 0 : Math.max(0, ...f.pads.map(p => Math.hypot(p.at.x - f.at.x, p.at.y - f.at.y))), kind = q.at ? 60 : Math.max(80, far / 0.0254 + 40)
    now.current.notify('EasyEDA springt an die Stelle …', 'info', 2500)
    const a = await easyApi.show(r.src.path, { ...e, r: Math.min(1500, kind), ...(r.src.board !== undefined ? { board: r.src.board } : {}) }); if (!a || ref.current?.doc !== r.doc) return
    // Ein Teil mehr oder weniger, andere Zahl an Bahnen oder Vias (verglichen an vier Platinen: sonst stimmen sie genau): Dort liegt etwas, das noch nicht gespeichert ist
    const here = new Set(r.src.base.footprints.map(x => x.ref).filter(Boolean)), there = new Set(a.parts), base = r.src.base
    patch({ unsaved: [...there].some(x => !here.has(x)) || [...here].some(x => !there.has(x)) || a.vias !== base.vias.length || a.tracks !== base.tracks.filter(t => !t.m).length })
  }
  const front = async () => { const r = ref.current; if (r?.src.easy) await easyApi?.front(r.src.path) }
  return { src: live ? src : null, busy, own, begin, reload: () => load(false), show, front, diff, picture: picture && !!diff, setPicture }
}
export type SourceRun = ReturnType<typeof useSource>
