// Befunde des Prüfstands: erst was zu tun ist (mit Wert, Grenze, Folge und ausprobierbaren Vorschlägen), dann was nicht beurteilt ist,
// zuletzt was in Ordnung ist. Die Vorschläge sind in judgeBench schon nachgerechnet.
import { useState } from 'react'
import type { Change } from '@core/review/benchState'
import { STATE_TEXT, type BenchFinding, type FindingArea, type Fix } from '@core/review/findings'
import { Fold, Mark } from './bits'
import './findings.css'

function FixRow({ x, change }: { x: Fix; change: (c: Change) => void }) {
  return <div className="wbfix">
    <button className="mini" onClick={() => change(x.change)} title="Am Prüfstand ausprobieren. Steht danach unter „Ausprobiert“ und lässt sich dort zurücknehmen." aria-label={`${x.label} ausprobieren`}>ausprobieren</button>
    <div><b>{x.label}</b><span className="wbfixr">{x.before} <i aria-label="wird zu">→</i> <strong>{x.after}</strong> <span className={`wbst ${x.state}`}>{STATE_TEXT[x.state]}</span></span>
      {x.worse && <span className="wbfixw">Dafür neu: {x.worse.join('; ')}</span>}
      {x.note && <span className="wbfixn">{x.note}</span>}</div>
  </div>
}
function Card({ f, change, showPart, go }: { f: BenchFinding; change: (c: Change) => void; showPart: (ref: string) => void; go: (a: FindingArea) => void }) {
  const one = f.refs?.length === 1 && f.state !== 'ok' ? f.refs[0] : undefined
  return <article className={`wbcard ${f.state}`}>
    <Mark s={f.state} />
    <div>
      <div className="wbch0"><h4>{f.title}</h4>{f.area && <button className="link wbarea" onClick={() => go(f.area!)} title={`Zum Bereich „${f.area}“`}>{f.area}</button>}</div>
      {f.value && <dl><div><dt>Wert</dt><dd>{f.value}</dd></div><div><dt>Grenze</dt><dd>{f.limit ?? 'nicht bekannt'}</dd></div>{f.from && <div className="src"><dt>Herkunft</dt><dd>{f.from}</dd></div>}</dl>}
      <p>{f.text}{f.why && <> {f.why}</>}</p>
      {f.fixes?.length ? <div className="wbfixes" role="group" aria-label="Vorschläge">{f.fixes.map((x, i) => <FixRow key={i} x={x} change={change} />)}</div> : null}
      {f.todo && !f.fixes?.some(x => x.state === 'ok') && <p className="wbtodo">{f.todo}</p>}
      {(one || f.id === 'missing' || f.id === 'nomax' || f.id === 'fwnone') && <div className="wbacts">{(f.id === 'missing' || f.id === 'nomax') && <button className="mini" onClick={() => go('Versorgung')}>Strom eintragen</button>}{f.id === 'fwnone' && <button className="mini" onClick={() => go('Firmware')}>Firmware öffnen</button>}{one && <button className="mini" onClick={() => showPart(one)} title={`${one} auf der Platine zeigen`}>{one} zeigen</button>}</div>}
    </div>
  </article>
}
export function Findings({ list, pending, skipped, ...p }: { list: BenchFinding[]; /** Kupfer, Regelschleifen und Vorschläge laufen noch */ pending: boolean; skipped: number; change: (c: Change) => void; showPart: (ref: string) => void; go: (a: FindingArea) => void }) {
  const [all, setAll] = useState(false), bad = list.filter(f => f.state === 'error' || f.state === 'warn'), open = list.filter(f => f.state === 'unknown'), good = list.filter(f => f.state === 'ok'), cap = 5
  const show = all ? bad : bad.slice(0, cap)
  return <section className="wbfindings" data-help="bench-findings" aria-label="Befunde" aria-busy={pending}>
    <h3>Befunde <small aria-live="polite">{pending ? 'Kupfer und Vorschläge werden gerechnet …' : bad.length ? `${bad.length}, wichtigste zuerst` : 'kein Fehler gefunden'}</small></h3>
    {show.map(f => <Card key={f.id} f={f} {...p} />)}
    {bad.length > cap && <button className="link" onClick={() => setAll(!all)}>{all ? 'Weniger zeigen' : `Weitere ${bad.length - cap} zeigen`}</button>}
    {skipped > 0 && !pending && <p className="wbhint">Für {skipped} {skipped === 1 ? 'Vorschlag' : 'Vorschläge'} reichte die Rechenzeit nicht. Nach dem Beheben der ersten Punkte wird neu gerechnet.</p>}
    {open.length > 0 && <Fold title="Nicht beurteilt" count={`${open.length}, zählt nicht als in Ordnung`} open={!bad.length} tone="unknown">{open.map(f => <Card key={f.id} f={f} {...p} />)}</Fold>}
    {good.length > 0 && <Fold title="In Ordnung" count={good.length} tone="ok">{good.map(f => <Card key={f.id} f={f} {...p} />)}</Fold>}
  </section>
}
