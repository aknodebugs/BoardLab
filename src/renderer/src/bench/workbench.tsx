// Prüfstand (Schritt Messen): fünf Bereiche Schaltung, Versorgung, Kupfer, Wärme und Firmware um eine gemeinsame Rechnung.
// Ausgangszustand = Platine, Schaltplan und gespeicherte Einspeisung/Lasten (board.bench). Änderungen am Prüfstand sind erst einmal nur
// ausprobiert; „behalten“ schreibt sie über onChange (mit Rückgängig) in Schaltplan, Platine und Projekt. Gerechnet wird im Hintergrund (simWorker.ts).
import { givenOf, offProject, simNotes, type SimRun } from '@core/review/simNotes'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { PartLibrary } from '@core/parts/resolve'
import { AMBIENT, ampMin, ampText, keepTrials, widenTrials, sanitizeBench, lightBoard, shortNet as short, slimBoard, withTrial, type BenchResult, type BenchState, type LoadCase, type RowState, type Trial } from '@core/review/benchState'
import { benchFindings, STATE_RANK, verdict, type FindingArea, type Judgement } from '@core/review/findings'
import { curvesCsv, reportStudies, simReportHtml, type Curve } from '@core/export/simReport'
import { toSpice } from '@core/sim/netlist'
import type { Probe } from '@core/sim/analysis'
import { si } from '@core/circuit/measure'
import { printHtml, saveFile, savePdf } from '../platform'
import { recall as read, remember as store } from '../store'
import { typing } from '../util'
import { docTracker } from '../../../assistant/entwurf'
import { de, EditNum, Mark, useJob } from './bits'
import { Controls, Copper, Heat, Model, Supply, Values, type AreaProps, type Change } from './areas'
import { Findings } from './findings'
import { useFirmware } from './firmware'
import { Studies, type StudyId } from './studies'
import { Tried } from './tried'
import './bench.css'

export type AreaId = 'schaltung' | 'versorgung' | 'kupfer' | 'waerme' | 'firmware'
const AREAS: [AreaId, string, string][] = [['schaltung', 'Schaltung', 'Spannungen, Ströme und Verluste; Oszilloskop, Kennlinien und Toleranzen'], ['versorgung', 'Versorgung', 'Einspeisung, Regler, Verbraucher und Lasten'], ['kupfer', 'Kupfer', 'Tragen die Leiterbahnen den Strom?'], ['waerme', 'Wärme', 'Verluste und Temperaturen der Bauteile'], ['firmware', 'Firmware', 'Sketch, Controller-Pins, laufende Aufnahme und Multimeter']]
interface Memo { trials: Trial[]; load: LoadCase; closed: string[]; pots: Record<string, number>; study: StudyId }
/** Ausprobiertes übersteht den Wechsel des Schritts, nicht aber das Schließen des Programms */
const memory = new Map<string, Memo>()

export interface WorkbenchProps {
  /** Verbund aus mehreren Platinen: feste Kennung statt der Wiedererkennung am Projekt, kein Kupfer, behalten lassen sich nur Einspeisung, Lasten und Umgebung */
  system?: string
  board: Board; lib?: PartLibrary; showPart: (ref: string) => void
  /** Änderung der Platine mit Rückgängig; view = Ergebnisse anderer Schritte bleiben gültig. Fehlt sie, lässt sich nichts behalten. */
  onChange?: (b: Board, o?: { view?: boolean }) => void
  /** Rückgängig und Wiederholen des Projekts (Strg+Z, Strg+Y im ganzen Schritt) */
  undo?: () => void; redo?: () => void
  /** Befunde ohne ausprobierte Änderungen, für das Gesamturteil */
  onJudged?: (r: SimRun) => void
  /** eingestellte Umgebungstemperatur des Schritts „Strom & Wärme“ */
  ambient?: number
  /** Bereich Firmware: Zeitlauf der Platine mit Sketch (measurePanel.tsx) */
  firmware?: ReactNode
  /** Bereich von außen wählen, z. B. nach einem Klick auf den Controller; n zählt die Aufrufe */
  gehe?: { area: AreaId; n: number }
  /** Taster des Zeitlaufs, damit beide Rechnungen dieselbe Stellung haben */
  switches?: { closed: Record<string, boolean>; toggle: (ref: string) => void }
  /** Einspeisung an den Zeitlauf weitergeben (Netz → V) */
  onSources?: (s: Record<string, number>, gone: string[]) => void
  goCopper?: () => void; goHeat?: () => void; exact?: { ref: string; t: number }[]; applyPowers?: (w: Record<string, number>) => void
  /** weitere Ansichten des Schritts (Prüfungen, Inbetriebnahme, Datenblätter) */
  more?: { id: string; label: string; help?: string; node: ReactNode }[]
}

/** Name und Bauteilzahl genügen nicht: Zwei Projekte können sich darin gleichen, und eine Änderung am falschen Bauteil wäre ein falscher Wert.
 *  Bearbeiten ersetzt nur Teile eines Stands, eine geladene Datei teilt keins mit der vorigen. */
const docs = docTracker('pruefstand')
export function Workbench(p: WorkbenchProps) { const who = p.system ?? docs.seen(p.board); return <Bench key={who} who={who} {...p} /> }

/** Prüfzahl über Bauteile und Netze: Zwei Vorschauen mit gleichem Namen und gleich vielen Teilen sollen sich nicht die Schalterstellungen teilen */
const markOf = (b: Board) => { let h = 5381; for (const c of [...b.footprints.map(f => `${f.ref}=${f.value}`), ...b.nets].join('|')) h = Math.imul(h, 33) ^ c.charCodeAt(0); return (h >>> 0).toString(36) }
function Bench(p: WorkbenchProps & { who: string }) {
  const { board, onChange, who } = p, mem = memory.get(who), LOCAL = useMemo(() => `boardlab:benchState:${board.source ?? ''}|${board.name}|${markOf(board)}`, [board.source, board.name, board.footprints, board.nets])
  const [area, setAreaRaw] = useState<string>(() => read('boardlab:bench') ?? 'schaltung'), setArea = (a: string) => { setAreaRaw(a); store('boardlab:bench', a) }
  useEffect(() => { if (p.gehe) setArea(p.gehe.area) }, [p.gehe?.n]) // eslint-disable-line react-hooks/exhaustive-deps
  const [trials, setTrials] = useState<Trial[]>(mem?.trials ?? []), [load, setLoad] = useState<LoadCase>(mem?.load ?? 'typ'), [ownClosed, setOwnClosed] = useState<string[]>(mem?.closed ?? []), [pots, setPots] = useState<Record<string, number>>(mem?.pots ?? {}), [study, setStudy] = useState<StudyId>(mem?.study ?? 'start')
  // ohne Projektänderung (nur Ansicht) bleibt der Ausgangszustand auf diesem Rechner
  const [local, setLocal] = useState<BenchState | undefined>(() => { try { return sanitizeBench(JSON.parse(read(LOCAL) ?? 'null')) } catch { return undefined } })
  const state = useMemo(() => sanitizeBench(board.bench) ?? (onChange ? undefined : local) ?? {}, [board.bench, local, onChange])
  const closed = p.switches ? Object.keys(p.switches.closed).filter(k => p.switches!.closed[k]) : ownClosed
  const [res, setRes] = useState<{ sig: string; r: BenchResult } | null>(null), [extra, setExtra] = useState<{ probe?: Probe; n: number }>(), [curves, setCurves] = useState<Curve[]>([]), [note, setNote] = useState<{ text: string; warn?: boolean; undo?: Board } | null>(null), job = useJob(), id = useRef(0), studyRef = useRef<HTMLDivElement>(null)
  useEffect(() => { for (const k of [...memory.keys()]) if (!p.system === !k.startsWith('verbund')) memory.delete(k); memory.set(who, { trials, load, closed: ownClosed, pots, study }) }, [who, trials, load, ownClosed, pots, study])
  const slim = useMemo(() => slimBoard(board), [board]), stamp = useRef({ b: board, n: 0 })
  if (stamp.current.b !== board) stamp.current = { b: board, n: stamp.current.n + 1 }
  const sig = JSON.stringify([stamp.current.n, state, trials, load, closed, pots, p.ambient ?? 0, p.lib ? Object.keys(p.lib).length : 0])
  useEffect(() => {
    const t = setTimeout(() => job.run<BenchResult>({ kind: 'bench', q: { board: slim, state, trials, load, closed, pots, lib: p.lib, ambient: p.ambient } }, 'bench', r => setRes({ sig, r })), res ? 40 : 0)
    return () => clearTimeout(t)
  }, [sig]) // eslint-disable-line react-hooks/exhaustive-deps
  const r = res?.r, busy = !res || res.sig !== sig
  // Zweite Stufe im Hintergrund: Kupfer, Regelschleifen, Firmware und nachgerechnete Vorschläge. Sie braucht die ganze Platine.
  const fw = useFirmware(board), jsig = sig + JSON.stringify(fw ?? null), judge = useJob(), [jr, setJr] = useState<{ sig: string; j: Judgement } | null>(null)
  const given = givenOf({ volts: r?.sources.map(x => [x.net, x.v]), loads: state.loads?.map(l => ({ net: l.net, amp: load === 'max' ? l.max ?? l.typ : l.typ })), closed, pots, ambient: state.ambient ?? p.ambient, max: load === 'max' })
  useEffect(() => { if (!busy && r && r.sources.some(s => Number.isFinite(s.v))) judge.run<Judgement>({ kind: 'judge', q: { board: lightBoard(board), state, trials, load, closed, pots, lib: p.lib, ambient: p.ambient, fw, noCopper: !!p.system } }, 'judge', j => { setJr({ sig: jsig, j }); if (!trials.length && !p.system) p.onJudged?.({ found: simNotes(board, j.findings, given), parts: r.parts.map(x => x.ref), given, ...(off => off ? { trial: off } : {})(offProject(board, given)) }) }) }, [busy, jsig, !!r]) // eslint-disable-line react-hooks/exhaustive-deps
  const judged = jr?.sig === jsig ? jr.j : undefined, copperBoard = useMemo(() => widenTrials(board, trials), [board, trials])

  // ---------- Änderungen
  const change = (c: Change) => {
    const s = trials.reduce(withTrial, state), same = (t: Trial) => t.kind === c.kind && ('net' in t && 'net' in c ? t.net === c.net && (t.kind !== 'load' || (t.ref ?? '') === ((c as { ref?: string }).ref ?? '')) : 'ref' in t && 'ref' in c ? t.ref === c.ref && (t.kind !== 'part' || c.kind !== 'part' || t.what === c.what) : t.kind === 'ambient')
    const old = trials.find(same), base = state.loads?.find(l => c.kind === 'load' && l.net === c.net && (l.ref ?? '') === (c.ref ?? ''))
    const from = old?.from ?? (c.kind === 'source' ? (() => { const v = r?.sources.find(x => x.net === c.net)?.v; return v === undefined || !Number.isFinite(v) ? 'offen' : `${de(v)} V` })() : c.kind === 'value' ? r?.values[c.ref] || 'ohne Wert' : c.kind === 'width' ? (() => { const w = Math.min(...board.tracks.filter(t => board.nets[t.net] === c.net).map(t => t.w)); return Number.isFinite(w) ? `ab ${de(w)} mm` : 'keine Bahn' })() : c.kind === 'part' ? c.what === 'sink' ? 'ohne' : c.what === 'rated' ? (() => { const h = r?.now.heat.find(x => x.ref === c.ref); return h?.rated ? `${de(h.rated / (h.derate ?? 1))} W` : 'nicht bekannt' })() : `${de(r?.now.stress.find(x => x.ref === c.ref && x.unit === 'V')?.limit ?? NaN)} V` : c.kind === 'ambient' ? `${de(s.ambient ?? p.ambient ?? AMBIENT)} °C` : (() => { const k = c.ref ? r?.consumers.find(x => x.ref === c.ref && x.net === c.net) : undefined; return base ? ampText(base.typ) : k?.typ !== undefined ? ampText(k.typ) : c.ref ? 'nicht bekannt' : 'keine' })())
    const next = { ...c, id: old?.id ?? `t${Date.now()}-${id.current++}`, from } as Trial
    // zurück auf dem Ausgangswert: die Änderung verschwindet
    const undone = c.kind === 'width' || c.kind === 'part' ? false : c.kind === 'value' ? c.to === from : c.kind === 'ambient' ? c.to === (state.ambient ?? p.ambient ?? AMBIENT) : c.kind === 'source' ? c.to !== null && from === `${de(c.to)} V` : !base && c.to === 0 && !c.max && !c.ref
    setNote(null); setTrials(undone ? trials.filter(t => t !== old) : old ? trials.map(t => t === old ? next : t) : [...trials, next])
  }
  const keep = (l: Trial[]) => { if (!onChange) return; const k = keepTrials(board, l); setNote(k.notes.length ? { text: k.notes.join(' '), warn: true } : { text: l.some(t => t.kind === 'value') ? 'In Schaltplan und Platine übernommen.' : 'Als neuer Ausgangszustand im Projekt gemerkt.', undo: k.board }); setTrials(trials.filter(t => !l.includes(t))); if (k.board !== board) onChange(k.board, l.some(t => t.kind === 'value' || t.kind === 'width') ? undefined : { view: true }) }
  const back = (l: Trial[]) => { setNote(null); setTrials(trials.filter(t => !l.includes(t))) }
  /** Einspeisung zum ersten Mal anschließen: gehört zum Ausgangszustand, sonst gäbe es nichts zum Vergleichen */
  const connect = (sources: Record<string, number>) => {
    const bench = { ...state, sources: { ...state.sources, ...sources } }
    if (onChange) onChange({ ...board, bench }, { view: true }); else { setLocal(bench); store(LOCAL, JSON.stringify(bench)) }
  }
  // Einspeisung an den Zeitlauf im Bereich Firmware weitergeben, damit nicht zwei verschiedene Spannungen gelten
  const fed = useMemo(() => Object.fromEntries(Object.entries(trials.reduce(withTrial, state).sources ?? {}).filter((x): x is [string, number] => x[1] !== null)), [state, trials]), sent = useRef<string[]>([])
  useEffect(() => { const gone = sent.current.filter(n => !(n in fed)); if (gone.length || Object.keys(fed).length) p.onSources?.(fed, gone); sent.current = Object.keys(fed) }, [JSON.stringify(fed)]) // eslint-disable-line react-hooks/exhaustive-deps

  const hist = useRef(p); hist.current = p
  useEffect(() => { // wie im Schritt Ansicht: in Textfeldern nimmt Strg+Z die Eingabe zurück
    const on = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase(), el = e.target as HTMLElement | null
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== 'z' && k !== 'y') || e.defaultPrevented || document.querySelector('.dlgback')) return
      if (typing(el)) return
      const f = k === 'y' || e.shiftKey ? hist.current.redo : hist.current.undo
      if (f) { e.preventDefault(); f() }
    }
    window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on)
  }, [])
  const goStudy = (s: StudyId, probe?: Probe) => { setArea('schaltung'); setStudy(s); setExtra({ probe, n: Date.now() }); setTimeout(() => { const e = studyRef.current, side = e?.closest('aside'); if (e && side) side.scrollTo({ top: side.scrollTop + e.getBoundingClientRect().top - side.getBoundingClientRect().top - 50, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) }, 60) /* nicht scrollIntoView: das verschiebt auch das Fenster */ }
  // Bis die zweite Stufe da ist, bleiben die letzten Befunde matt stehen: Eine kurz verkürzte Liste sähe nach „behoben“ aus
  const first = useMemo(() => r ? benchFindings(r.now, { parts: r.parts, noMax: r.noMax }, load) : [], [r, load]), findings = judged?.findings ?? (judge.err ? [...first, { id: 'judgefail', state: 'unknown' as const, area: 'Kupfer' as const, title: 'Kupfer und Vorschläge nicht gerechnet', text: judge.err }] : jr?.j.findings ?? first)
  const pending = !judged && !judge.err && !!r && !r.now.error, v0 = r && verdict(judged || judge.err || r.now.error ? findings : first)
  // solange das Kupfer noch rechnet, ist nicht „alles Geprüfte“ in Ordnung
  const v = v0?.state === 'ok' && pending ? { state: 'unknown' as const, text: 'Bisher kein Fehler, Kupfer wird noch gerechnet' } : v0
  const toggle = (ref: string) => p.switches ? p.switches.toggle(ref) : setOwnClosed(ownClosed.includes(ref) ? ownClosed.filter(x => x !== ref) : [...ownClosed, ref])
  const worst = (l: { state: RowState }[]) => l.reduce<RowState | undefined>((a, x) => !a || STATE_RANK[x.state] < STATE_RANK[a] ? x.state : a, undefined)
  const dot: Partial<Record<string, RowState>> = r && !r.now.error ? { versorgung: worst([...r.now.rails, ...findings.filter(f => f.area === 'Versorgung')]), waerme: worst([...r.now.heat, ...(Object.keys(r.missing).length ? [{ state: 'unknown' as const }] : [])]), schaltung: v?.state, ...(judged ? { kupfer: worst(judged.findings.filter(f => f.area === 'Kupfer')), firmware: worst(judged.findings.filter(f => f.area === 'Firmware')) } : {}) } : {}
  const goArea = (a: FindingArea) => { setArea(({ Schaltung: 'schaltung', Versorgung: 'versorgung', Kupfer: 'kupfer', Wärme: 'waerme', Firmware: 'firmware' } as const)[a]) }
  /** Bericht: Fehlt das Einschalten oder die Streuung der Versorgungen, wird es vorher im Hintergrund gerechnet */
  const extras = useJob(), title = board.name || 'Platine', report = (how: 'pdf' | 'print') => {
    if (!r || !judged) return
    const now = trials.reduce(withTrial, state), rails = [...new Set(r.now.rails.filter(x => x.from === 'Regler').map(x => x.net))].slice(0, 8)
    extras.run<ReturnType<typeof reportStudies>>({ kind: 'report', netlist: r.netlist, values: r.values, rails, startup: !curves.some(c => c.title === 'Einschalten') }, how, x => {
      const html = simReportHtml({ name: title, date: new Date().toLocaleString('de-DE', { dateStyle: 'long', timeStyle: 'short' }), load, state: now, snap: r.now, findings: judged.findings, sources: r.sources, parts: r.parts, tried: trials.map(t => ({ t, effects: judged.widths[t.id] ?? r.tried.find(q => q.id === t.id)?.effects ?? [], err: r.tried.find(q => q.id === t.id)?.err })), curves: [...x.curves, ...curves], spreads: x.spreads, copper: judged.copper, notes: x.notes })
      if (how === 'pdf') void savePdf(`${title}-pruefstand.pdf`, html).catch((e: Error) => setNote({ text: `Der Bericht ließ sich nicht speichern: ${e.message}`, warn: true })); else printHtml(html)
    })
  }
  const more = p.more?.find(m => m.id === area), tabs = AREAS.filter(a => a[0] === 'firmware' ? p.firmware : a[0] !== 'kupfer' || !p.system), cur: string = more ? more.id : tabs.some(a => a[0] === area) ? area : 'schaltung'
  const keys = (e: React.KeyboardEvent) => { const i = tabs.findIndex(a => a[0] === cur), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d || i < 0) return; e.preventDefault(); const n = tabs[(i + d + tabs.length) % tabs.length][0]; setArea(n); (e.currentTarget.querySelector(`[data-area="${n}"]`) as HTMLElement | null)?.focus() }
  const props: AreaProps | undefined = r && { board, r, load, trials, change, showPart: p.showPart, study: goStudy, closed, toggle, pots, setPot: (k, x) => setPots({ ...pots, [k]: x }) }
  const none = !!r && !r.sources.some(s => Number.isFinite(s.v)), bench = !more && cur !== 'firmware'

  return (
    <div className="wb">
      <div className="wbtabs" role="tablist" aria-label="Bereiche des Prüfstands" onKeyDown={keys}>{tabs.map(([k, l, t]) => <button key={k} role="tab" data-help={k === 'firmware' ? 'firmware' : undefined} data-area={k} aria-selected={cur === k} tabIndex={cur === k || (more && k === 'schaltung') ? 0 : -1} className={cur === k ? 'on' : ''} onClick={() => setArea(k)} title={`${t} (Pfeiltasten wechseln den Bereich)`}>{l}<i className={`wbdot ${dot[k] ?? 'none'}`} aria-hidden /></button>)}</div>
      {!!p.more?.length && <div className="wbmoretabs">{p.more.map(m => <button key={m.id} className={cur === m.id ? 'on' : ''} aria-pressed={cur === m.id} data-help={m.help} onClick={() => setArea(cur === m.id ? 'schaltung' : m.id)}>{m.label}</button>)}</div>}
      {more?.node}
      {cur === 'firmware' && p.firmware}
      {bench && <>
        <div className="wbbar1">
          <div className="seg small" role="radiogroup" aria-label="Lastfall"><button role="radio" aria-checked={load === 'typ'} className={load === 'typ' ? 'on' : ''} onClick={() => setLoad('typ')} title="Verbraucher mit ihrem Strom im üblichen Betrieb">Typische Last</button><button role="radio" aria-checked={load === 'max'} className={load === 'max' ? 'on' : ''} onClick={() => setLoad('max')} title="Alle Verbraucher zugleich mit ihrem Höchststrom">Volllast</button></div>
          <label className="wbamb" title="Umgebungstemperatur">Umgebung <EditNum value={r?.now.ambient ?? state.ambient ?? p.ambient ?? AMBIENT} unit="°C" min={-60} max={150} width={40} onSet={to => change({ kind: 'ambient', to })} label="Umgebungstemperatur" /></label>
        </div>
        {!none && <div className={`wbverdict ${v?.state ?? 'none'}`} role="status">{v ? <><Mark s={v.state} /><span>{v.text}</span></> : <span>Rechnet …</span>}<small className={busy ? '' : 'hid'}>rechnet</small></div>}
        {job.err && <div className="finding error" role="alert"><b>Die Schaltung lässt sich nicht rechnen</b><p>{job.err}</p></div>}
        {note && (note.warn ? <div className="finding warn" role="alert"><p>{note.text}</p></div> : note.undo === board && <p className="wbdone" role="status">{note.text}{p.undo && <button className="mini" onClick={() => { setNote(null); p.undo!() }} title="Rückgängig (Strg+Z)">rückgängig</button>}</p>)}
        <Tried trials={trials} results={(r?.tried ?? []).map(x => judged?.widths[x.id] ? { ...x, effects: judged.widths[x.id] } : x)} all={r?.all ?? []} busy={busy || pending} keep={keep} back={back} canKeep={!!onChange} only={!!p.system} />
        {none && r && <Connect r={r} connect={connect} />}
        {props && !none && <div hidden={cur !== 'schaltung'}>
          <Summary r={r!} load={load} />
          <Findings list={findings} pending={pending} skipped={judged?.skipped ?? 0} change={change} showPart={p.showPart} go={goArea} />
          <Values {...props} goSupply={() => setArea('versorgung')} /><Controls {...props} />
          <div ref={studyRef} className="wbanchor" /><h3 data-help="circuit-sim">Untersuchen</h3>
          {!r!.now.error ? <Studies netlist={r!.netlist} values={r!.values} rails={r!.now.rails.filter(x => x.from === 'Regler').concat(r!.now.rails.filter(x => x.from === 'Einspeisung'))} showPart={p.showPart} study={study} setStudy={setStudy} extra={extra} taken={() => setExtra(undefined)} onCurves={setCurves} /> : <p className="wbempty">Erst wenn sich die Schaltung rechnen lässt.</p>}
          <Model r={r!} showPart={p.showPart} />
          <h3>Bericht und Rohdaten</h3>
          <div className="wbexport" data-help="bench-findings"><button className="primary" disabled={!judged || !!extras.busy} onClick={() => report('pdf')} title="Deckdaten, Befunde, Annahmen, Ergebnisse mit Bereichen, Kurven und was nicht geprüft ist">{extras.busy === 'pdf' ? 'Bericht wird gerechnet …' : 'Bericht als PDF …'}</button><button disabled={!judged || !!extras.busy} onClick={() => report('print')} title="Denselben Bericht drucken">{extras.busy === 'print' ? 'wird gerechnet …' : 'Drucken …'}</button><button disabled={!curves.length} onClick={() => void saveFile(`${title}-kurven.csv`, curvesCsv(curves))} title={curves.length ? `Rohdaten: ${curves.map(c => c.title).join(', ')}` : 'Erst unter „Untersuchen“ etwas rechnen'}>Kurven als CSV …</button><button onClick={() => void saveFile(`${title}.cir`, toSpice(r!.netlist, { title: board.name }))} title="Nur die gerechneten Bauteile, als SPICE-Text; mit LTspice gegengerechnet, mit ngspice nicht ausgeführt">SPICE-Netzliste …</button></div>
          {extras.err && <div className="finding error" role="alert"><b>Der Bericht ließ sich nicht erstellen</b><p>{extras.err}</p></div>}
        </div>}
        {props && !none && cur === 'versorgung' && <Supply {...props} loads={trials.reduce(withTrial, state).loads ?? []} />}
        {props && !none && cur === 'kupfer' && <Copper {...props} board={copperBoard} go={p.goCopper} />}
        {props && !none && cur === 'waerme' && <Heat {...props} go={p.goHeat} exact={p.exact} apply={p.applyPowers} setAmbient={p.ambient} />}
      </>}
    </div>
  )
}

function Summary({ r, load }: { r: BenchResult; load: LoadCase }) {
  const feed = r.now.rails.filter(x => x.from === 'Einspeisung'), lack = feed.some(f => f.missing), lost = Object.keys(r.missing).length > 0, amps = feed.reduce((s, f) => s + f.amps, 0), hot = r.now.heat.filter(h => h.t !== undefined).sort((a, b) => b.t! - a.t!)[0], burn = r.now.heat.filter(h => h.rated && h.watts > h.rated).sort((a, b) => b.watts / b.rated! - a.watts / a.rated!)[0]
  if (r.now.error) return null
  return <div className="wbstats">
    <div title={feed.map(f => `${f.net}: ${de(f.volts)} V, ${ampText(f.amps)}`).join('\n')}><b>{ampMin(amps, lack)}</b><span>{feed.length === 1 ? `aus ${de(feed[0].set)} V` : `aus ${feed.length} Einspeisungen`}</span></div>
    <div><b>{r.now.delivered === undefined ? '–' : `${lack ? '≥ ' : ''}${si(r.now.delivered, 'W', 3)}`}</b><span>Leistung, {load === 'max' ? 'Volllast' : 'typisch'}</span></div>
    {burn && !(hot && hot.t! > hot.tMax) ? <div title={burn.why}><b>{Math.round(100 * burn.watts / burn.rated!)} %</b><span>Belastung von {burn.ref}</span></div> : <div title={hot?.why}><b>{hot ? `${lost ? '≥ ' : ''}${Math.round(hot.t!)} °C` : '–'}</b><span>{hot ? `am wärmsten: ${hot.ref}${lost ? ', Ströme fehlen' : ''}` : 'Temperatur nicht bekannt'}</span></div>}
  </div>
}

/** Keine Einspeisung erkannt: Vorschlag mit Begründung, ein Klick bis zum ersten Ergebnis */
function Connect({ r, connect }: { r: BenchResult; connect: (s: Record<string, number>) => void }) {
  const first = r.ideas[0], [vals, setVals] = useState<Record<string, number>>({}), [net, setNet] = useState(''), [free, setFree] = useState<number>()
  const nets = r.now.nets.length ? r.now.nets.map(n => n.net) : r.netlist.nodes.slice(1).filter(n => !n.startsWith('~')), list = [...nets].sort((a, b) => a.localeCompare(b, 'de', { numeric: true }))
  const v0 = first ? vals[first.net] ?? first.volts : 0
  return <section className="wbstart">
    <h3>Womit wird die Platine versorgt?</h3>
    {/kein Modell/.test(r.now.error ?? '') && <div className="finding warn" role="alert"><p>{r.now.error} Ersatzweise die Ausgangsspannung des Reglers als Einspeisung eintragen.</p></div>}
    {first ? <>
      <p>Aus den Netznamen folgt das nicht sicher. Vorschlag, bitte prüfen:</p>
      {r.ideas.map(i => <div key={i.net} className="wbidea"><EditNum value={vals[i.net] ?? i.volts} unit="V" min={0.1} max={1000} width={62} onSet={v => setVals({ ...vals, [i.net]: v })} label={`Spannung an ${i.net}`} /><div><b title={i.net}>an {short(i.net)}{i.conn ? ` (Stecker ${i.conn})` : ''}</b><small>Angenommen, weil: {i.why}.{i.feeds.length ? ` Speist ${i.feeds.map(short).join(', ')}.` : ''}</small></div></div>)}
      <button className="primary wbbig" autoFocus onClick={() => connect(Object.fromEntries(r.ideas.map(i => [i.net, vals[i.net] ?? i.volts])))}>{r.ideas.length === 1 ? `Mit ${de(v0)} V an ${short(first.net)} rechnen` : 'So anschließen und rechnen'}</button>
    </> : <p>BoardLab findet an keinem Stecker eine Spannung und keinen Regler, aus dem sie folgt. Das Netz wählen, an dem die Einspeisung liegt:</p>}
    <details className="wbfold" open={!first}><summary><b>{first ? 'Andere Einspeisung' : 'Einspeisung'}</b></summary><div className="wbf"><select aria-label="Netz der Einspeisung" value={net} onChange={e => setNet(e.target.value)}><option value="">Netz wählen …</option>{list.map(n => <option key={n}>{n}</option>)}</select><div><EditNum value={free} empty="0" unit="V" min={-1000} max={1000} width={58} onSet={setFree} label="Spannung der Einspeisung" /><button disabled={!net || !free} onClick={() => connect({ [net]: free! })}>anschließen</button></div></div></details>
  </section>
}
