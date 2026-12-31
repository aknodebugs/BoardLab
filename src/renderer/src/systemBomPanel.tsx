// Verbund, Reiter Stückliste: gleiche Teile aller Platinen in einer Zeile, Kosten für die ganze Stückzahl und das Archiv mit allem
import { feed } from './partData'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Board } from '@core/model'
import { fabOptionsFor } from '@core/export/gerber'
import { saveProject } from '@core/edit/project'
import { PCB_MIN, priceSystem, systemBom, systemBomCsv, systemItems, type SysItem } from '@core/system/bom'
import { safeName } from '@core/system/system'
import type { ArchivePart } from '@core/system/archive'
import type { Cable, System } from '@core/system/system'
import { gapReason } from '@core/export/bomPrice'
import type { StepExportInput } from '@core/export/step'
import { NumIn } from './caseFields'
import { errText } from './asyncGuard'
import { saveBytes, sizeText } from './fileList'
import { answers, usePartPrices } from './partPrices'
import { OfflineNote } from './offline'
import type { PackJob, PackResult } from './packageWorker'
import { saveNamed } from './platform'
import { recall, remember } from './store'
import { fmt } from './util'
import { Asked } from './workerJob'

type Order = { name: string; state: string; bad: boolean }
const usd = (v: number | undefined, d = 2) => v === undefined ? '–' : fmt(v, d) + ' $', some = (l: string[], n = 2) => l.slice(0, n).join('; ') + (l.length > n ? ` und ${l.length - n} weitere` : '')
const COUNT = 'boardlab:verbundStueck'
export function SystemBom({ sys, boards, cables, report, step }: { sys: System; boards: ReadonlyMap<string, Board>; cables: { c: Cable; wires: number }[]; /** Bericht mit dem Ergebnis je Bestellpaket */ report(orders: { name: string; state: string }[]): string; /** echte 3D-Modelle einer Platine, soweit geladen */ step(id: string): { input: StepExportInput; notes: string[] } | undefined }) {
  const [n, setN] = useState(() => Math.max(1, Math.min(10000, Math.round(+(recall(COUNT) ?? 5)) || 5))), [busy, setBusy] = useState(''), [msg, setMsg] = useState(''), [orders, setOrders] = useState<Order[] | null>(null), [err, setErr] = useState('')
  const items = useMemo(() => systemItems(sys, boards), [sys.boards, boards]), lines = useMemo(() => systemBom(items), [items]), { off, lookup, priceBusy, price, fetchOnline, rev } = usePartPrices(lines, n)
  const p = useMemo(() => priceSystem(items, lines, n, lookup), [items, lines, n, lookup]), worker = useRef<Worker | null>(null), run = useRef(0), missing = sys.boards.filter(b => !boards.has(b.id))
  const stop = () => { run.current++; worker.current?.terminate(); worker.current = null }
  useEffect(() => stop, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setOrders(null); setMsg('') }, [items])
  const named = (e: Cable['a']) => `${e.ref} (${sys.boards.find(b => b.id === e.board)?.name ?? e.board})`, csv = () => systemBomCsv(lines, items, n, cables.map(k => ({ ...k, name: `${named(k.c.a)} – ${named(k.c.b)}` })))
  const saveCsv = async () => { setErr(''); try { const f = await saveNamed(`${safeName(sys.name, 'Verbund')}_Stueckliste.csv`, csv()); if (f) setMsg(`Gespeichert: ${f}`) } catch (e) { setErr(`Nicht gespeichert: ${errText(e)}`) } }

  /** Eine Platine nach der anderen im Hintergrund erzeugen, prüfen und packen, zuletzt alles zusammen */
  const archive = async () => {
    stop(); const me = run.current, wait = new Asked<PackResult>(), w = worker.current = new Worker(new URL('./packageWorker.ts', import.meta.url), { type: 'module' })
    let die: (e: Error) => void = () => undefined; const dead = new Promise<never>((_, no) => { die = no }); dead.catch(() => undefined)
    w.onmessage = (e: MessageEvent<PackResult & { id: number }>) => { wait.answer(e.data.id, e.data) }
    w.onerror = e => die(new Error(e.message || 'Die Rechnung im Hintergrund ist gescheitert.')); w.onmessageerror = () => die(new Error('Die Antwort aus dem Hintergrund kam beschädigt an.'))
    const ask = <K extends PackResult['op']>(job: PackJob, op: K) => Promise.race([dead, new Promise<Extract<PackResult, { op: K }>>((ok, no) => { const id = wait.add(op, r => r.op === 'error' ? no(new Error(r.error)) : ok(r as Extract<PackResult, { op: K }>), true); feed(w).postMessage({ ...job, id }) })])
    const parts: ArchivePart[] = [], out: Order[] = []; setErr(''); setMsg(''); setOrders(null)
    const one = async (it: SysItem): Promise<ArchivePart> => {
      const b = it.board, part = { item: { name: it.name, ids: it.ids }, project: saveProject(b) }, models = step(it.ids[0]), say = (state: string, bad: boolean) => out.push({ name: it.name, state, bad })
      try {
        const titles = { rev: b.titleBlock?.rev ?? b.release?.rev ?? '', project: b.titleBlock?.title ?? b.name, author: b.titleBlock?.author ?? '' }, { built } = await ask({ op: 'build', board: b, mask: fabOptionsFor(b).maskExpansion, titles, ...(models ? { step: models.input } : {}) }, 'build')
        const why = built.blockers.length ? `Export gesperrt: ${built.blockers.join('; ')}` : built.ok ? '' : `Eine Datei passt nicht zur Platine: ${built.contents.filter(c => c.state === 'fail' && !c.layout).map(c => c.text).join('; ')}`
        if (why) { say(`kein Bestellpaket. ${why}`, true); return { ...part, stop: why } }
        const { bundle } = await ask({ op: 'bundle', titles, last: b.release }, 'bundle')
        say(built.stops.length ? `erzeugt, aber so nicht bestellen: ${some(built.stops)}` : 'erzeugt, Einzelheiten im Prüfbericht', built.stops.length > 0); return { ...part, bundle: bundle.zip }
      } catch (e) { if (me !== run.current) throw e; const why = errText(e); say(`kein Bestellpaket. ${why}`, true); return { ...part, stop: why } }
    }
    try {
      for (const [i, it] of items.entries()) { setBusy(`${it.name} wird erzeugt und geprüft (${i + 1} von ${items.length}) …`); parts.push(await one(it)); if (me !== run.current) return }
      setBusy('Archiv wird gepackt …')
      const { archive: a } = await ask({ op: 'system', sys, parts, texts: { 'Stueckliste_gesamt.csv': '\uFEFF' + csv(), 'Verbund.md': '\uFEFF' + report(out) } }, 'system'); if (me !== run.current) return
      setOrders(out); const f = await saveBytes(a.name, a.zip); if (me === run.current) setMsg(f ? `Gespeichert: ${f} (${sizeText(a.zip.length)}, ${a.files.length} Dateien)` : 'Nicht gespeichert: abgebrochen.')
    } catch (e) { if (me === run.current) setErr(`Das Archiv ließ sich nicht erstellen: ${errText(e)}`) } finally { if (me === run.current) { setBusy(''); worker.current?.terminate(); worker.current = null } }
  }
  if (!items.length) return <p className="hint">Erst Platinen hinzufügen, dann steht hier die gemeinsame Stückliste.</p>
  const total = lines.reduce((s, l) => s + l.count, 0), failed = p.bom.lines.some(l => l.lcsc && l.unit === undefined && answers.failed.has(l.lcsc)), gaps = p.bom.unpriced + p.bom.noCode
  return <>
    <h2>Stückliste <small>{lines.length} {lines.length === 1 ? 'Position' : 'Positionen'}, {total} Teile je Gerät</small></h2>
    {missing.length > 0 && <p className="hint warn">Nicht geladen und darum nicht enthalten: {missing.map(b => b.name ?? b.id).join(', ')}.</p>}
    <div className="syspose"><label><span>Geräte</span><NumIn value={n} min={1} max={10000} step={1} label="Anzahl Geräte" onCommit={v => { if (v) { const k = Math.round(v); setN(k); remember(COUNT, String(k)) } }} /></label></div>
    <table className="tbl sysbom"><thead><tr><th>Teil</th><th className="pr">Stück</th><th className="pr">Einzeln</th><th className="pr">Summe</th></tr></thead><tbody>
      {p.bom.lines.map((l, i) => { const x = lines[i]; return <tr key={i}><td><b>{[l.value, ...(x.also ?? [])].join(' / ') || l.footprint}</b><small>{[l.footprint, l.lcsc || l.mpn].filter(Boolean).join(' · ')}</small><small>{x.per.map(q => `${q.name}${q.times > 1 ? ` (${q.times}-mal)` : ''}: ${q.refs.slice(0, 6).join(', ')}${q.refs.length > 6 ? ` und ${q.refs.length - 6} weitere` : ''}`).join(' · ')}</small>{l.short && <small className="warn">Lager reicht nicht: {l.stock} Stück</small>}</td>
        <td className="pr">{l.order}</td><td className="pr">{l.unit !== undefined ? usd(l.unit, l.unit < 0.1 ? 4 : 2) : <small title={gapReason(l, answers, !!priceBusy, off)}>{l.lcsc ? 'offen' : 'keine Nr.'}</small>}</td><td className="pr">{usd(l.lineOrder)}</td></tr> })}
    </tbody></table>
    <table className="tbl"><tbody>
      <tr><td>Bauteile für {n} {n === 1 ? 'Gerät' : 'Geräte'}{gaps > 0 && <small className="warn">ohne {gaps} {gaps === 1 ? 'Position' : 'Positionen'} ohne Preis</small>}</td><td className="pr">{gaps ? 'mindestens ' : ''}{usd(p.parts)}</td></tr>
      {p.pcbs.map(x => <tr key={x.name}><td>Leiterplatte {x.name}<small>{x.order} Stück{x.order > x.need ? `, gebraucht ${x.need}, Mindestmenge ${PCB_MIN}` : ''} · {x.note}</small></td><td className="pr">{usd(x.usd)}</td></tr>)}
      {p.fee > 0 && <tr><td>Rüstgebühr für Extended-Teile<small>nur wenn JLCPCB bestückt, je Platine einzeln. Teile zum Durchstecken zählen mit, für sie kann sie entfallen</small></td><td className="pr">{usd(p.fee)}</td></tr>}
      <tr><td><b>Zusammen</b></td><td className="pr"><b>{gaps ? 'mindestens ' : ''}{usd(p.parts + p.pcb + p.fee)}</b></td></tr>
    </tbody></table>
    <OfflineNote what="Preise und Bestand kommen nur aus dem, was schon geladen ist." />
    <p className="hint">Grobe Schätzung in US-Dollar ohne Bestückung, Versand und Steuern. Verbindlich ist nur der Preis im Bestellformular.{priceBusy ? ` ${priceBusy}` : ''} {failed && !off && !priceBusy && <button className="link" onClick={() => fetchOnline(true)}>Preise erneut abfragen</button>}</p>
    <button className="wide" onClick={() => void saveCsv()}>Stückliste speichern (CSV) …</button>
    <h2>Alles als ein Archiv</h2>
    <p className="hint">Ein ZIP mit dem Verbund, allen Platinen als Projekt, der gemeinsamen Stückliste, dem Bericht und je Platine einem Ordner mit ihrem Bestellpaket. Bei JLCPCB wird jede Platine einzeln bestellt.</p>
    <button className="wide primary" disabled={!!busy} onClick={() => void archive()}>{busy ? 'Wird erstellt …' : 'Archiv erstellen …'}</button>
    {busy && <p className="hint" role="status">{busy} <button className="link" onClick={() => { stop(); setBusy('') }}>Abbrechen</button></p>}
    {err && <p className="hint warn" role="alert">{err}</p>}{msg && <p className="hint" role="status">{msg}</p>}
    {orders?.map(o => <p key={o.name} className={'hint' + (o.bad ? ' warn' : '')}><b>{o.name}:</b> {o.state}</p>)}
  </>
}
