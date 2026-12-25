// Ergebnis der Paketprüfung: stimmt, Fehler und nicht geprüft klar getrennt; Mängel, die schon in der Platine stecken, für sich.
import type { PackageCheck } from '@core/export/packageCheck'
import { State, type Mark } from './fileList'
import './packageCheckPanel.css'

const STATE: Record<PackageCheck['state'], [Mark, string]> = { ok: ['ok', 'stimmt'], fail: ['bad', 'Fehler'], unknown: ['open', 'nicht geprüft'] }
/** Zahlen für die Kopfzeile; Mängel der Platine zählen nicht als Fehler der Dateien */
export function countChecks(checks: readonly PackageCheck[]) {
  const files = checks.filter(c => !c.layout), n = (s: PackageCheck['state']) => files.filter(c => c.state === s).length
  return { ok: n('ok'), fail: n('fail'), unknown: n('unknown'), layout: checks.length - files.length }
}
const Items = ({ list }: { list: readonly PackageCheck[] }) => <ul>{list.map((c, i) => { const [mark, word] = STATE[c.state]
  return <li key={i} className={mark}><State mark={mark} label={word} /><b>{c.area}{c.state !== 'ok' && <em>{word}</em>}</b><p>{c.state === 'unknown' ? c.text.replace(/^nicht geprüft: (.)/, (_, x: string) => x.toUpperCase()) : c.text}{c.file && <> <code>{c.file}</code></>}</p></li> })}</ul>

export function PackageChecks({ checks, name, diff, go }: { checks: readonly PackageCheck[]; name: string; /** Unterschied zwischen dem Bündel und der offenen Platine */ diff?: { rev: string; date: string; lines: string[] }; go?(): void }) {
  const n = countChecks(checks), files = checks.filter(c => !c.layout), bad = files.filter(c => c.state === 'fail'), open = files.filter(c => c.state === 'unknown'), good = files.filter(c => c.state === 'ok'), layout = checks.filter(c => c.layout)
  return <div className="pc" data-help="package-check" role="region" aria-label={`Prüfung ${name}`}>
    <p className="cap">{name}: {!files.length ? 'nichts zu prüfen gefunden' : n.fail ? `${n.fail} Fehler – so nicht bestellen` : n.unknown ? 'kein Fehler gefunden, aber nicht alles geprüft' : 'stimmt mit der Platine überein'}</p>
    <div className="sum"><div className={'ok' + (n.ok ? ' on' : '')}><b>{n.ok}</b>stimmt</div><div className={'bad' + (n.fail ? ' on' : '')}><b>{n.fail}</b>Fehler</div><div className={'open' + (n.unknown ? ' on' : '')}><b>{n.unknown}</b>nicht geprüft</div></div>
    {bad.length > 0 && <Items list={bad} />}
    {open.length > 0 && <Items list={open} />}
    {good.length > 0 && <details className="fold"><summary>{good.length} {good.length === 1 ? 'Bereich stimmt' : 'Bereiche stimmen'}</summary><Items list={good} /></details>}
    {layout.length > 0 && <><p className="cap">Mängel der Platine selbst ({layout.length})</p><p className="hint">Die Dateien geben sie richtig wieder. Beheben lassen sie sich nur im Layout.{go && <> <button className="link" onClick={go}>Zum Layout</button></>}</p><Items list={layout} /></>}
    {diff && <><p className="cap">Unterschied zwischen Revision {diff.rev || 'ohne Angabe'} ({new Date(diff.date).toLocaleDateString('de-DE')}) und der offenen Platine</p>{diff.lines.length ? <ul>{diff.lines.map((l, i) => <li key={i} style={{ display: 'block' }}>{l}</li>)}</ul> : <p className="hint">Kein Unterschied.</p>}</>}
  </div>
}
