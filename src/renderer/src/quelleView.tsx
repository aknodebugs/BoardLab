// Sichtbarer Teil der Verbindung zu EasyEDA Pro und anderen Programmen (quelle.ts): Leiste über der Arbeitsfläche, Kachel auf der
// Startseite, Vergleich der Runden im Schritt „Prüfung".
import { useCallback, useEffect, useRef, useState } from 'react'
import { diffText } from '@core/easyeda/bild'
import { errText } from './asyncGuard'
import { easyApi, type EasyStatus, type OpenedFile } from './platform'
import { nowText, type SourceRun } from './quelle'
import './quelleView.css'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const brief = (l: string[]) => l.slice(0, 2).join('; ').replace(/ in EasyEDA\b/g, ' dort') + (l.length > 2 ? ` und ${l.length - 2} weitere` : '')
export function SourceStrip({ run, onHelp, onError, onOther }: { run: SourceRun; onHelp(): void; onError(t: string): void; /** andere Platine desselben Projekts wählen */ onOther?(): void }) {
  const s = run.src; if (!s) return null
  const c = s.round, p = s.program, act = (f: () => Promise<unknown>) => () => void f().catch(e => onError(errText(e)))
  const note = s.trouble ? s.trouble : s.waits ? `In ${p} liegt ein neuer Stand. Hier hast du selbst etwas geändert (${brief(run.own)}); das ersetzt er, Strg+Z holt es zurück.`
    : s.unsaved ? `In ${p} ist etwas noch nicht gespeichert. Dort Strg+S drücken, dann prüft BoardLab den neuen Stand.`
    : run.own.length ? `Nur hier in BoardLab geändert: ${brief(run.own)}. Nach ${p} kommt das nicht, bitte dort ändern.` : ''
  return <div className={'claudestrip srcstrip' + (note ? ' held' : '')} role="status" data-help="easyeda-hand">
    <i aria-hidden="true" />
    <b title={s.path}>{p}{c ? ` · Runde ${c.n}` : ''} · gelesen {nowText(s.at)}</b>
    <span className="what" title={note || undefined}>{note || (run.busy ? 'Neuer Stand wird gelesen …' : !c ? 'Wird geprüft …' : c.first ? `${plural(c.open, 'Befund', 'Befunde')} · In ${p} ändern und speichern, BoardLab lädt von selbst nach` : <Tally c={c} />)}</span>
    {run.diff && <button aria-pressed={run.picture} className={run.picture ? 'on' : ''} title={`Seit der letzten Runde: ${diffText(run.diff)}. Im Layout grün = neu, rot = entfernt, Pfeil = verschoben`} onClick={() => run.setPicture(!run.picture)}>Änderungen im Bild</button>}
    {s.easy && <button title="Holt das Projekt in EasyEDA nach vorn oder öffnet es dort" onClick={act(run.front)}>In EasyEDA öffnen</button>}
    {s.board !== undefined && onOther && <button title={`Dieses Projekt enthält mehrere Platinen. Gerade offen: ${s.board}`} onClick={onOther}>Andere Platine …</button>}
    <button className={s.waits ? 'primary' : ''} disabled={run.busy} title={`Liest den gespeicherten Stand aus ${p} jetzt neu`} onClick={act(run.reload)}>{s.waits ? 'Neuen Stand laden' : 'Neu laden'}</button>
    <button className="ghost" aria-label="Hilfe zum Wechsel zwischen den Programmen" title="So geht der Wechsel zwischen den Programmen" onClick={onHelp}>?</button>
  </div>
}
function Tally({ c }: { c: { fixed: string[]; fresh: unknown[]; open: number } }) {
  return <span className="tally"><em className="good">behoben {c.fixed.length}</em><em className={c.fresh.length ? 'bad' : ''}>neu {c.fresh.length}</em><em>offen {c.open}</em></span>
}

/** Oben im Schritt „Prüfung": was seit der letzten Runde behoben und was neu ist, dazu der Verlauf */
export function SourceRounds({ run }: { run: SourceRun }) {
  const s = run.src, c = s?.round; if (!s || !c) return null
  const list = (title: string, l: string[], cls: string) => l.length > 0 && <details open={l.length < 7}><summary className={cls}>{title} ({l.length})</summary><ul>{l.slice(0, 60).map((t, i) => <li key={i}>{t}</li>)}{l.length > 60 && <li>und {l.length - 60} weitere</li>}</ul></details>
  return <section className="srcrounds" data-help="easyeda-hand">
    <h2>Runde {c.n}{c.first ? '' : <> <Tally c={c} /></>}</h2>
    {c.first ? <p className="hint">Erste Prüfung dieser Platine. Nach der nächsten Änderung in {s.program} steht hier, was behoben und was neu ist.</p> : <>
      {list('Neu dazugekommen', c.fresh.map(p => p.text), 'bad')}{list('Behoben', c.fixed, 'good')}
      {!c.fresh.length && !c.fixed.length && <p className="hint">Seit der letzten Runde hat sich an den Befunden nichts geändert.</p>}</>}
    {s.past.length > 1 && <details><summary>Verlauf</summary><table className="tbl"><thead><tr><th>Runde</th><th>Uhrzeit</th><th>Fehler</th><th>Warnungen</th><th>Note</th></tr></thead>
      <tbody>{[...s.past].reverse().map(p => <tr key={p.n}><td>{p.n}</td><td>{new Date(p.at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}</td><td>{p.errors}</td><td>{p.warnings}</td><td>{p.score ?? '–'}</td></tr>)}</tbody></table>
      <p className="hint">Gezählt sind die Befunde des Schritts „Prüfung“ ohne Wärme und EMV. Die Note ist die für das Layout (0 bis 100).</p></details>}
    {s.ki.length > 0 && <details><summary>Verlauf der KI</summary><table className="tbl"><thead><tr><th>Runde</th><th>Modell</th><th>Dauer</th><th>Fehler</th><th>Warnungen</th><th>Note</th></tr></thead>
      <tbody>{[...s.ki].reverse().map((p, i) => <tr key={i}><td>{p.n}</td><td>{p.model ?? 'nicht genannt'}</td><td>{p.took === undefined ? '–' : p.took < 90 ? `${p.took} s` : `${Math.round(p.took / 60)} min`}</td><td>{p.errors}</td><td>{p.warnings}</td><td>{p.score ?? '–'}</td></tr>)}</tbody></table>
      <p className="hint">Eine KI, die über MCP in EasyEDA arbeitet, zählt eigene Runden; dort zählen auch die Prüfungen von EasyEDA. Die Dauer ist die Zeit seit der Runde davor. Zum Vergleich zweier Modelle dieselbe Aufgabe in zwei neuen Projekten geben.</p></details>}
  </section>
}

/** So viele offene Projekte stehen gleich da */
const SHOWN = 5
/** Kachel auf der Startseite: Projekte, die in EasyEDA offen sind, mit einem Klick prüfen */
export function EasyTile({ onOpen, onHelp, onError }: { onOpen(f: OpenedFile): void; onHelp(): void; onError(t: string): void }) {
  const [st, setSt] = useState<EasyStatus | null>(null), [busy, setBusy] = useState(''), [all, setAll] = useState(false), asking = useRef(false)
  const ask = useCallback(() => { if (!easyApi || asking.current) return; asking.current = true; void easyApi.status().then(setSt, e => setSt({ installed: true, open: [], recent: [], error: errText(e) })).finally(() => { asking.current = false }) }, [])
  useEffect(() => { ask(); window.addEventListener('focus', ask); const t = window.setInterval(ask, 15_000); return () => { window.removeEventListener('focus', ask); window.clearInterval(t) } }, [ask])
  if (!easyApi) return null
  const get = (key: string, f: () => Promise<OpenedFile | null>) => { setBusy(key); void f().then(r => { if (r) onOpen(r) }, e => onError(errText(e))).finally(() => setBusy('')) }
  const row = (p: { name: string; path: string }, label: string) => <li key={p.path}><span title={p.path}>{p.name}</span><button className={label === 'Prüfen' ? 'primary' : ''} disabled={!!busy} onClick={() => get(p.path, () => easyApi!.open(p.path))}>{busy === p.path ? 'Liest …' : label}</button></li>
  return <section className="easytile" data-help="easyeda" aria-label="EasyEDA Pro">
    <header><b>EasyEDA Pro</b><small role="status">{!st ? 'Wird gesucht …' : !st.installed ? 'Auf diesem Rechner nicht gefunden' : st.open.length ? 'Verbunden' : 'Installiert, dort ist kein Projekt offen'}</small><button className="link" onClick={onHelp}>So geht es</button></header>
    {st?.error && <p className="hint">EasyEDA antwortet nicht: {st.error}</p>}
    {!!st?.open.length && <ul>{(all ? st.open : st.open.slice(0, SHOWN)).map(p => row(p, 'Prüfen'))}</ul>}
    {(st?.open.length ?? 0) > SHOWN && <button className="link" aria-expanded={all} onClick={() => setAll(a => !a)}>{all ? 'Weniger zeigen' : `Alle ${st!.open.length} offenen Projekte zeigen`}</button>}
    {!!st?.recent.length && <><small className="sub">Zuletzt geprüft</small><ul>{st.recent.map(p => row(p, 'Öffnen'))}</ul></>}
    {st && !st.installed && <p className="hint">Es ist kostenlos auf easyeda.com zu haben (Windows-Programm „EasyEDA Pro“ ab Version 4.1.128). Projektordner von einem anderen Rechner lassen sich auch ohne EasyEDA öffnen.</p>}
    <button className="link" disabled={!!busy} onClick={() => get('pick', () => easyApi!.pick())}>Projekt wählen …</button>
  </section>
}
