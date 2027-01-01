// Stückliste & Export → „Dateien": erzeugen, zurücklesen, einzeln oder zusammen speichern, fertige Pakete prüfen, Freigabebündel.
// Gerechnet wird in packageWorker.ts; hier stehen nur Ergebnisse. Jedes Ergebnis merkt sich den Stand der Platine, zu dem es gehört.
import { feed } from './partData'
import { ReleasePage, signText, type ReleaseFacts } from './releasePage'
import { brokenParts, exportBlockers } from './safeDrc'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { fabOptionsFor } from '@core/export/gerber'
import { neededRoles, type RefCompare } from '@core/export/verify'
import type { PackageCheck } from '@core/export/packageCheck'
import type { StepExportInput } from '@core/export/step'
import { nextRev, releaseName, revOf, type Bundle } from '@core/export/bundle'
import { waiverMarkdown } from '@core/review/waiverReport'
import { errText, useNow } from './asyncGuard'
import { FileList, PreviewDialog, saveBytes, type FileMark } from './fileList'
import { countChecks, PackageChecks } from './packageCheckPanel'
import type { Built, PackJob, PackResult, Preview, Titles } from './packageWorker'
import { saveFile } from './platform'
import { Asked } from './workerJob'
import { fmt } from './util'

/** Diese Angaben ändern nichts an den erzeugten Dateien */
const BESIDE = new Set<string>(['titleBlock', 'release', 'signoff', 'edited', 'approvals', 'bringup', 'bench', 'thermalMeasure', 'fabCompare', 'mates', 'models3d', 'freeBodies', 'stepData', 'footprints'])
const LOOKS = new Set<string>(['models', 'found', 'body', 'solids', 'drawn', 'height', 'loss'])
/** Gilt ein Ergebnis noch? Verglichen wird, was in die Dateien eingeht; Bearbeiten ersetzt nur die geänderten Teile. */
export function sameForFab(a: Board, b: Board): boolean {
  if (a === b) return true
  const differs = <T extends object>(x: T, y: T, skip: Set<string>) => [...new Set([...Object.keys(x), ...Object.keys(y)])].some(k => !skip.has(k) && x[k as keyof T] !== y[k as keyof T])
  if (differs(a, b, BESIDE)) return false
  // Die Suche nach 3D-Modellen trägt ihre Funde nach dem Öffnen in die Bauteile ein; Kupfer, Bohrungen und Listen bleiben gleich
  return a.footprints === b.footprints || a.footprints.length === b.footprints.length && a.footprints.every((f, i) => f === b.footprints[i] || !differs(f, b.footprints[i], LOOKS))
}
/** Lötstopp-Aufweitung aus dem Eingabefeld; Unsinn ergibt undefined */
export const maskValue = (t: string): number | undefined => { const n = /^\s*\d*[.,]?\d+\s*$/.test(t) ? parseFloat(t.replace(',', '.')) : NaN; return n >= 0 && n <= 1 ? n : undefined }

/** Geladene 3D-Modelle für die STEP-Datei, dazu was noch fehlt */
export type StepSource = () => { input: StepExportInput; notes: string[] }
/** Letztes Ergebnis samt Rechner im Hintergrund: Es überlebt den Wechsel in einen anderen Schritt (große Platinen rechnen 30 s). Ob es noch
 *  gilt, entscheidet beim Zurückkommen derselbe Vergleich wie nach jeder Änderung. */
type Kept = Built & { base: Board; ms: number; mask: number }
let kept: { built: Kept; worker: Worker; name: string } | null = null

/** Zeilen vor dem ersten Erzeugen: was kommen wird, ohne einen Zustand zu behaupten */
const overview = (b: Board): [string, string][] => [
  ['Gerber', `je Lage eine Datei: ${neededRoles(b).filter(r => !r.startsWith('Bohr')).length} Lagen mit Kupfer, Lötstopp, Paste, Druck und Kontur`], ['Bohrdateien', 'verkupfert, nicht verkupfert und Sacklöcher getrennt'], ['Netzliste und Jobdatei', 'für die elektrische Prüfung und den Lagenaufbau'],
  ['Stückliste', 'mit Teilenummern'], ['Bestückungsliste', 'Lage und Drehung für den Automaten'], ['Zeichnungen', 'Bestückungsplan beider Seiten und Schaltplan als PDF'], ['KiCad-Projekt', 'Platine und Entwurfsregeln, bearbeitbar'], ['STEP', 'Platine mit Bauteilen in 3D']
]

export function FabExport({ board, onChange, go, onChecks, step, release }: { /** Urteil und Bestand für die Freigabeseite */ release?: ReleaseFacts; step?: StepSource; board: Board; onChange?(b: Board, o?: { view?: boolean }): void; go?(tab: 'layout' | 'case'): void; /** Ergebnis der Gegenprüfung mit dem Stand, zu dem es gehört (für die Bestellampel) */ onChecks?(r: { checks: readonly PackageCheck[]; base: Board } | null): void }) {
  const std = fabOptionsFor(board).maskExpansion
  const [maskText, setMaskText] = useState(() => fmt(std, 3)), mask = maskText === fmt(std, 3) ? std : maskValue(maskText)
  useEffect(() => setMaskText(fmt(std, 3)), [std])
  const [built, setBuilt] = useState<Kept | null>(() => kept && kept.name === board.name && kept.built.base.copperLayers.length === board.copperLayers.length ? kept.built : null)
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [note, setNote] = useState('')
  const [pack, setPack] = useState<{ name: string; base: Board; checks?: PackageCheck[]; diff?: { rev: string; date: string; lines: string[] } } | null>(null)
  const [cmp, setCmp] = useState<{ base: Board; list: RefCompare[]; skipped: { name: string; why: string }[] } | null>(null)
  const [prev, setPrev] = useState<{ name: string; label: string; view?: Preview; error?: string } | null>(null)
  const [clash, setClash] = useState<Bundle | null>(null), [page, setPage] = useState(false)
  const tb = board.titleBlock
  const [rev, setRev] = useState(() => revOf(board))
  useEffect(() => { if (tb?.rev) setRev(tb.rev) }, [tb?.rev])
  const [project, setProject] = useState(tb?.title ?? board.name), [author, setAuthor] = useState(tb?.author ?? '')
  const now = useNow({ board, onChange, release }), worker = useRef<Worker | null>(null), wait = useRef(new Asked<PackResult>())
  const stop = () => { worker.current?.terminate(); worker.current = null; wait.current.clear() }
  const live = useRef(built); live.current = built
  useEffect(() => {
    // Ergebnis von vorhin: Rechner wieder übernehmen, sonst nichts Altes liegen lassen
    if (kept) { if (built) { listen(worker.current = kept.worker); onChecks?.({ checks: built.contents, base: built.base }) } else kept.worker.terminate(); kept = null }
    return () => { const w = worker.current; if (w && live.current && !wait.current.size) { w.onmessage = w.onerror = w.onmessageerror = null; kept = { built: live.current, worker: w, name: live.current.base.name }; worker.current = null } else stop() }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const titles = (r = rev): Titles => ({ rev: r.trim(), project: project.trim(), author: author.trim() })

  /** Auftrag an den Hintergrund; die Antwort kommt nur an, wenn inzwischen kein neuerer Auftrag alles ersetzt hat */
  const ask = <K extends PackResult['op']>(job: PackJob | { op: 'file'; name: string }, op: K, done: (r: Extract<PackResult, { op: K }>) => void, fail?: (t: string) => void) => {
    if (!worker.current) listen(worker.current = new Worker(new URL('./packageWorker.ts', import.meta.url), { type: 'module' }))
    // Dateien zum Speichern kommen alle an, sonst zählt je Art nur der jüngste Auftrag
    const w = worker.current!, bad = (t: string) => { setBusy(''); (fail ?? setErr)(t) }
    const id = wait.current.add(op, r => { if (r.op === 'error') bad(r.error); else done(r as Extract<PackResult, { op: K }>) }, op === 'file')
    try { feed(w).postMessage({ ...job, id }) } catch (e) { wait.current.answer(id, { op: 'error', of: op as PackJob['op'], error: `Der Auftrag ließ sich nicht übergeben: ${errText(e)}` }) }
  }
  function listen(w: Worker) {
      w.onmessage = (e: MessageEvent<PackResult & { id: number }>) => { if (worker.current === w) wait.current.answer(e.data.id, e.data) }
      const dead = (why: string) => { if (worker.current !== w) return; stop(); setBusy(''); setErr(`Abgebrochen: ${why || 'Die Rechnung im Hintergrund ist gescheitert.'}`); setBuilt(null); onChecks?.(null) }
      w.onerror = e => dead(e.message); w.onmessageerror = () => dead('Die Antwort aus dem Hintergrund kam beschädigt an.')
  }
  /** Angaben, mit denen die Zeichnungen zuletzt entstanden */
  const drawn = useRef(JSON.stringify(titles()))
  const build = () => {
    if (mask === undefined) return
    stop(); drawn.current = JSON.stringify(titles()); setErr(''); setNote(''); setClash(null); setCmp(null); setBuilt(null); onChecks?.(null); setBusy('Dateien werden erzeugt und zurückgelesen …')
    const base = board, parts = step?.()
    ask({ op: 'build', board, mask, titles: titles(), ...(parts ? { step: parts.input } : {}) }, 'build', r => { setBusy(''); if (parts?.notes.length) setNote('STEP: ' + parts.notes.join('; ') + '.'); setBuilt({ ...r.built, base, ms: r.ms, mask }); onChecks?.({ checks: r.built.contents, base }) })
  }
  // geänderte Revision steht auch auf den Zeichnungen; neu gezeichnet wird erst, wenn die Eingabe ruht
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    // während des Erzeugens geändert: danach nachholen, sonst trügen die Zeichnungen die alte Angabe
    const now = JSON.stringify(titles()); if (!built || busy || now === drawn.current) return
    const t = window.setTimeout(() => ask({ op: 'draw', titles: titles() }, 'draw', r => setBuilt(b => { drawn.current = now; if (!b) return b; const rest = b.rows.filter(x => x.group !== 'draw'), i = rest.findIndex(x => x.group === 'cad'); return { ...b, rows: [...rest.slice(0, i < 0 ? undefined : i), ...r.rows, ...(i < 0 ? [] : rest.slice(i))] } })), 500)
    return () => window.clearTimeout(t)
  }, [rev, project, author, busy]) // eslint-disable-line react-hooks/exhaustive-deps

  // Ein schon gepacktes Bündel gilt nur für den Stand, die Angaben und das Urteil von vorhin
  useEffect(() => setClash(null), [board, mask, rev, project, author, release?.run.data, release?.facts])
  const stale = !!built && (!sameForFab(built.base, board) || built.mask !== mask)
  const off = busy ? 'Bitte warten' : !built ? 'Erst erzeugen' : stale ? 'Die Platine wurde seitdem geändert – erst neu erzeugen' : undefined
  const ownMask = mask !== undefined && Math.abs(mask - std) > 1e-9 ? mask : undefined
  // Das Urteil steht in Freigabe.txt: erst fertig rechnen lassen
  const offPack = off ?? (release?.run.busy ? 'Wird neu geprüft …' : undefined) ?? (built!.blockers.length ? 'Der Export ist gesperrt' : built!.ok ? undefined : 'Mindestens eine Datei passt nicht zur Platine')
  const blockers = useMemo(() => exportBlockers(board), [board]), broken = useMemo(() => brokenParts(board).length > 0, [board]), n = built ? countChecks(built.contents) : null

  const put = async (name: string, data: Uint8Array) => { try { const ok = await saveBytes(name, data); if (ok) setNote(`Gespeichert: ${ok}`); return ok } catch (e) { setErr('Speichern fehlgeschlagen: ' + errText(e)); return false } }
  const saveOne = (names: string[]) => {
    const [name, ...rest] = names; if (!name || off) return
    ask({ op: 'file', name }, 'file', async r => { if (await put(r.name, r.data)) saveOne(rest) })
  }
  const view = (name: string, label: string) => { setPrev({ name, label }); ask({ op: 'preview', name }, 'preview', r => setPrev(p => p?.name === r.name ? { ...p, view: r.view } : p), t => setPrev(p => p && { ...p, error: t })) }
  const keepBundle = async (b: Bundle) => {
    setClash(null)
    const saved = await put(b.name, b.zip); if (!saved) return
    // erst nach dem Speichern merken, und auf dem heutigen Stand der Platine
    const c = now.current; if (c && (!live.current || !sameForFab(live.current.base, c.board))) { setNote(`Gespeichert: ${saved}. Die Platine wurde währenddessen geändert: Das Bündel zeigt den Stand davor, die Revision ist nicht übernommen.`); return }
    c?.onChange?.({ ...c.board, release: b.state, titleBlock: { ...c.board.titleBlock, rev: b.state.rev || undefined } }, { view: true })
    setNote(`Gespeichert: ${saved} mit ${b.files.length} Dateien. ${b.diff.length ? `Gegenüber dem vorigen Bündel: ${b.diff.length} ${b.diff.length === 1 ? 'Unterschied' : 'Unterschiede'} (steht in Aenderungen.txt).` : ''}`)
  }
  const bundle = (r = rev) => {
    if (offPack || !r.trim()) return
    const last = board.release
    setErr(''); setNote(''); setClash(null); setBusy('Bündel wird gepackt …')
    ask({ op: 'bundle', titles: titles(r), last, ...(release ? { sign: signText(now.current?.board ?? board, now.current?.release ?? release, ownMask) } : {}) }, 'bundle', x => { setBusy(''); if (last && last.rev === r.trim() && x.bundle.diff.length) setClash(x.bundle); else void keepBundle(x.bundle) })
  }
  const check = async (f: File | undefined) => {
    if (!f) return
    const base = board; setErr(''); setPack({ name: f.name, base }); setBusy(`${f.name} wird mit der Platine verglichen …`)
    try { const zip = new Uint8Array(await f.arrayBuffer()); if (now.current) ask({ op: 'check', board: base, zip }, 'check', r => { setBusy(''); setPack({ name: f.name, base, checks: r.checks, diff: r.diff }) }, t => { setPack(null); setErr(`${f.name}: nicht geprüft. ${t}`) }) }
    catch (e) { setBusy(''); setPack(null); setErr(`${f.name}: ließ sich nicht lesen. ${errText(e)}`) }
  }
  const compare = async (list: File[]) => {
    if (!list.length) return
    const base = board; setErr(''); setCmp(null); setBusy('Vergleiche mit den Referenzdateien …')
    try { const refs = await Promise.all(list.map(async f => ({ name: f.name, text: new TextDecoder('latin1').decode(await f.arrayBuffer()) }))); if (now.current) ask({ op: 'compare', board: base, refs }, 'compare', r => { setBusy(''); setCmp({ base, list: r.list, skipped: r.skipped }) }) }
    catch (e) { setBusy(''); setErr('Die Referenzdateien ließen sich nicht lesen. ' + errText(e)) }
  }
  const moreCase = board.case && go ? <button className="link" onClick={() => go('case')}>Zum Gehäuse</button> : go ? <button className="link" onClick={() => go('case')}>Gehäuse anlegen</button> : undefined
  const head: [string, FileMark] = !built ? ['Noch nicht erzeugt', 'wait'] : !built.ok ? ['So nicht bestellen', 'wrong'] : stale ? ['Veraltet – neu erzeugen', 'notes'] : [n!.unknown ? 'Dateien passen, nicht alles geprüft' : 'Dateien passen zur Platine', n!.unknown ? 'notes' : 'ready']

  const titleFields = <div className="f3">
        <label><span>Revision</span><input value={rev} maxLength={12} aria-invalid={!rev.trim()} onChange={e => { setRev(e.target.value); setClash(null) }} /></label>
        <label><span>Projekt</span><input value={project} maxLength={80} onChange={e => setProject(e.target.value)} /></label>
        <label><span>Bearbeiter</span><input value={author} maxLength={40} placeholder="–" onChange={e => setAuthor(e.target.value)} /></label>
</div>
  const clashBox = clash && <div className="advice" role="alert" style={{ marginBottom: 0 }}><b>Revision {clash.state.rev} gibt es schon mit anderem Inhalt</b><ul>{clash.diff.slice(0, 6).map((d, i) => <li key={i}>{d}</li>)}{clash.diff.length > 6 && <li>und {clash.diff.length - 6} weitere</li>}</ul>
        <div className="row"><button className="primary" disabled={!!offPack} onClick={() => { const r = nextRev(rev.trim()); setRev(r); bundle(r) }}>Als Revision {nextRev(rev.trim())} speichern</button><button disabled={!!offPack} onClick={() => void keepBundle(clash)}>Trotzdem als {clash.state.rev}</button></div></div>

  return <>
    <h2>Dateien für die Fertigung <small>{head[0]}</small></h2>
    {blockers.map((b, i) => <div key={i} className="advice err"><b>Export gesperrt</b>{b}{go && <> <button className="link" onClick={() => go('layout')}>Zum Layout</button></>}</div>)}
    <div className="row">
      <button className="primary" disabled={!!busy || mask === undefined || broken} onClick={build}>{built ? 'Neu erzeugen und prüfen' : 'Dateien erzeugen und prüfen'}</button>
      <button disabled={!!offPack} title={offPack ?? 'Gerber, Bohrdaten, Netzliste, Stückliste und Bestückungsliste in einem ZIP'} onClick={() => built && void put(`${releaseName(board, rev.trim())}_Fertigung.zip`, built.zip)}>Alle als ZIP</button>
      {board.waivers?.length ? <button title="Freigegebene Warnungen mit Begründung als Markdown – zum Ablegen neben den Fertigungsdaten" onClick={() => void put(`${releaseName(board, rev.trim())}_Freigaben.md`, new TextEncoder().encode(waiverMarkdown(board)))}>Freigaben ({board.waivers.length})</button> : null}
    </div>
    <p className={'hint' + (busy ? '' : note ? ' ok' : '')} role="status" style={{ minHeight: '1.5em' }}>{busy || note || (built ? `Erzeugt und zurückgelesen in ${fmt(built.ms / 1000, 1)} s.` : 'Jede Datei wird nach dem Erzeugen wieder eingelesen und mit der Platine verglichen.')}</p>
    {err && <div className="advice err" role="alert"><b>Hat nicht geklappt</b>{err}</div>}
    {stale && <div className="advice"><b>Platine oder Einstellung seitdem geändert</b>Die Dateien gehören zu einem früheren Stand und lassen sich nicht mehr speichern.</div>}
    {built?.refilled && !stale && <div className="advice"><b>Kupferflächen neu gefüllt</b>Die Füllung war veraltet oder fehlte; die Dateien enthalten die neue.{onChange && built.zones && built.zones !== board.zones && <> <button className="link" onClick={() => { const b = { ...board, zones: built.zones! }; setBuilt(x => x && { ...x, base: b, refilled: false }); onChecks?.({ checks: built.contents, base: b }); onChange(b) }}>In die Platine übernehmen</button></>}</div>}
    {built?.notes.map((t, i) => <div key={i} className="advice">{t}</div>)}

    {built ? <FileList rows={built.rows} off={off} open={view} save={saveOne} more={{ case: moreCase }} />
      : <div className="fl"><ul>{overview(board).map(([a, b]) => <li key={a} className="wait"><span className="stt open" aria-hidden="true" /><div className="nm" style={{ gridColumn: '2 / -1' }}><b>{a}</b><small>{b}</small></div></li>)}</ul></div>}
    <details className="fold"><summary>Einstellungen und was in den Dateien steht</summary>
      <label className="field"><span>Lötstopp-Aufweitung je Seite</span><div className="num"><input inputMode="decimal" value={maskText} aria-invalid={mask === undefined} onChange={e => setMaskText(e.target.value)} /><em>mm</em></div></label>
      {mask === undefined && <p className="hint warn">Bitte eine Zahl zwischen 0 und 1 mm eingeben.</p>}
      {mask !== undefined && Math.abs(mask - std) > 1e-9 && <p className="hint warn">Weicht vom Wert der Platine ab ({fmt(std, 3)} mm). <button className="link" onClick={() => setMaskText(fmt(std, 3))}>Zurücksetzen</button></p>}
      <p className="hint">{board.maskExpansion !== undefined ? `Vorgabe aus der Quelldatei: ${fmt(board.maskExpansion, 3)} mm. ` : ''}Gerber (RS-274X) für Kupfer, Lötstopp, Lotpaste, Bestückungsdruck und Kontur, Bohrdaten (Excellon), Prüfnetzliste (IPC-D-356A) und Jobdatei mit Lagenaufbau. Große Wärmepads bekommen ein Pastenfenster-Gitter (ca. 57 %). Vias gelten als abgedeckt, sofern die Quelldatei sie nicht freistellt.</p>
    </details>

    {built && <><h2 data-help="package-check">Zurückgelesen und verglichen</h2><PackageChecks checks={built.contents} name="Eigenes Paket" go={go ? () => go('layout') : undefined} /></>}

    <h2 data-help="release-bundle">Freigabebündel <small>{board.release ? `zuletzt Revision ${board.release.rev || 'ohne Angabe'}, ${new Date(board.release.date).toLocaleDateString('de-DE')}` : 'noch keines gespeichert'}</small></h2>
    {page && release && <ReleasePage board={board} r={release} rows={built && !stale ? built.rows : []} off={offPack ?? (rev.trim() ? undefined : 'Revision eintragen')} busy={busy} fields={titleFields} mask={ownMask} clash={clashBox} onChange={onChange && (b => onChange(b, { view: true }))} onSave={() => bundle()} onClose={() => setPage(false)} go={id => { setPage(false); setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: 'start' })) }} />}
    {release?.run.data && release.run.data.ai.state !== 'fertig' && <div className="advice" role="status"><b>{release.run.data.ai.state === 'fehlt' ? 'Keine KI hat diesen Stand geprüft' : 'Die KI-Prüfung ist nicht vollständig'}</b>Speichern geht, bestellfertig ist die Platine damit nicht. Der Hinweis steht auch in Freigabe und Prüfbericht.</div>}
    <div className="rel" data-help="release-bundle">
      {titleFields}
      <div className="row">{release && <button className="primary" onClick={() => setPage(true)} title="Bild, offene Punkte, Bestand, Bestätigungen und Dateien auf einer Seite">Freigabe ansehen …</button>}<button className={release ? '' : 'primary'} disabled={!!offPack || !rev.trim()} title={offPack ?? (rev.trim() ? 'Alles zu diesem Stand in einem ZIP' : 'Revision eintragen')} onClick={() => bundle()}>Bündel speichern …</button></div>
      <p className="hint" style={{ marginBottom: 0 }}>Ein ZIP zum Ablegen: Fertigungsdaten zum Hochladen, Stück- und Bestückungsliste, Bestückungspläne und Schaltplan als PDF, KiCad und STEP, interaktive Stückliste zum Bestücken, Freigabe mit Bestätigungen, Prüfbericht, Importhinweise, Prüfsummen (SHA-256) und der Unterschied zum vorigen Bündel.</p>
      {!page && clashBox}
    </div>

    <h2 data-help="package-check">Fertiges Paket prüfen</h2>
    <div className="row" data-help="package-check"><FileButton label="ZIP wählen …" accept=".zip" title="Fertigungsdaten aus einem beliebigen Programm oder ein eigenes Freigabebündel gegen die offene Platine prüfen" off={!!busy} pick={l => void check(l[0])} /></div>
    {!pack && <p className="hint" data-help="package-check">Vergleicht ein ZIP aus einem beliebigen Layoutprogramm mit der offenen Platine: Lagen, Bohrungen, Netze, Stück- und Bestückungsliste. Ein eigenes Freigabebündel geht auch, dort zählen zusätzlich die Prüfsummen.</p>}
    {pack?.checks && <>{!sameForFab(pack.base, board) && <p className="hint stale">Geprüft gegen einen früheren Stand der Platine – bitte noch einmal prüfen.</p>}<PackageChecks checks={pack.checks} name={pack.name} diff={pack.diff} go={go ? () => go('layout') : undefined} /></>}

    <details className="fold" data-help="package-check"><summary>Gegenprobe mit einzelnen Gerber-Dateien</summary>
      <div className="row"><FileButton label="Gerber-Dateien wählen …" multiple off={!!busy} title="Dateien, die das Layoutprogramm für dieselbe Platine erzeugt hat" pick={l => void compare(l)} /></div>
      <p className="hint">Legt die Dateien deines Layoutprogramms über den eigenen Export und zeigt je Lage die Übereinstimmung. Beide müssen vom selben Stand stammen, sonst zeigt sich genau das als Abweichung. Der Bestückungsdruck sieht anders aus, weil BoardLab eine eigene Strichschrift benutzt.</p>
      {cmp && !sameForFab(cmp.base, board) && <p className="hint stale">Verglichen mit einem früheren Stand der Platine.</p>}
      {cmp && cmp.skipped.length > 0 && <div className="advice"><b>Nicht geprüft: {cmp.skipped.length} {cmp.skipped.length === 1 ? 'Datei' : 'Dateien'}</b>{cmp.skipped.map((x, i) => <div key={i}>{x.name}: {x.why}</div>)}</div>}
      {cmp && (cmp.list.length ? <table className="tbl"><thead><tr><th>Lage</th><th>gleich</th><th>Befund</th></tr></thead><tbody>{cmp.list.map(c => <tr key={c.layer}><td><b>{c.layer}</b><div className="sub">{c.refFile}</div></td>
        <td><span className={`chip ${c.blobs === 0 ? 'ok' : c.agreement > 0.9 ? 'warn' : 'error'}`}>{fmt(c.agreement * 100, 2)} %</span></td>
        <td>{c.note}{c.box ? ` (x ${fmt(c.box.x0)}…${fmt(c.box.x1)} / y ${fmt(c.box.y0)}…${fmt(c.box.y1)} mm, ${c.blobs} Stelle${c.blobs === 1 ? '' : 'n'})` : ''}</td></tr>)}</tbody></table>
        : <div className="advice"><b>Keine passende Datei erkannt</b>Erwartet werden Namen wie .GTL/.GBL/.GTS/.GKO, F_Cu/B_Cu oder Copper_Signal_Top.</div>)}
    </details>
    {prev && <PreviewDialog {...prev} off={off} onClose={() => setPrev(null)} save={() => saveOne([prev.name])} />}
  </>
}

/** Dateiauswahl als echte Schaltfläche: mit der Tastatur erreichbar, dieselbe Datei lässt sich zweimal wählen */
function FileButton({ label, title, accept, multiple, off, pick }: { label: string; title: string; accept?: string; multiple?: boolean; off?: boolean; pick(l: File[]): void }) {
  const ref = useRef<HTMLInputElement>(null)
  return <><button title={title} disabled={off} onClick={() => ref.current?.click()}>{label}</button><input ref={ref} type="file" hidden accept={accept} multiple={multiple} onChange={e => { const l = [...e.target.files ?? []]; e.target.value = ''; pick(l) }} /></>
}
