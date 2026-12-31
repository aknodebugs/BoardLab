// Update-Fenster: Meldung „neue Version" mit Änderungen, Fortschritt mit Arbeitsschritten und Protokoll,
// Rückmeldung nach dem Update und die Update-Einstellungen. Die Arbeit selbst macht der Hauptprozess (src/main/update.ts).
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { TOOL_LABEL } from './assistantPanel'
import type { UpdateClaude, UpdateNote, UpdateSettings, UpdateStatus, UpdateStepId } from '../../update/types'
import type { UpdateApi } from './platform'
import { errText } from './asyncGuard'
import { Modal } from './layerDialog'
import { OFF_TEXT, OfflineSwitch, useOffline } from './offline'

const STEP_LABEL: Record<UpdateStepId, string> = { download: 'Herunterladen', verify: 'Prüfen', save: 'Arbeit sichern', install: 'Installieren und neu starten' }
const de = (n: number, d = 1) => n.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
const mb = (n: number) => de(n / 1048576) + ' MB'
const day = (iso: string) => /^\d{4}-\d\d-\d\d/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : ''
const clock = (t: number) => new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
function eta(s: number) {
  if (s < 0 || !Number.isFinite(s)) return ''
  if (s < 60) return `noch etwa ${Math.max(1, Math.round(s))} s`
  const m = Math.floor(s / 60), r = Math.round(s % 60)
  return `noch etwa ${m} min${r ? ` ${r} s` : ''}`
}
function ago(t?: number) {
  if (!t) return ''
  const m = Math.round((Date.now() - t) / 60000)
  if (m < 1) return 'gerade eben'
  if (m < 60) return `vor ${m} min`
  const h = Math.round(m / 60)
  return h < 48 ? `vor ${h} h` : `am ${new Date(t).toLocaleDateString('de-DE')}`
}

/** Markdown der Release-Beschreibung, so weit ein Changelog es braucht: Überschriften, Listen, **fett**, `Code`, [Links](…). */
function inline(s: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:[^)\s]+)\)/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    out.push(m[1] !== undefined ? <b key={i++}>{m[1]}</b> : m[2] !== undefined ? <code key={i++}>{m[2]}</code> : <a key={i++} href={m[4]} target="_blank" rel="noreferrer">{m[3]}</a>)
    last = m.index + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return out
}
export function Notes({ text }: { text: string }) {
  const out: ReactNode[] = []
  let list: ReactNode[] = [], para: string[] = []
  const flush = () => {
    if (para.length) { out.push(<p key={out.length}>{para.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>); para = [] }
    if (list.length) { out.push(<ul key={out.length}>{list}</ul>); list = [] }
  }
  for (const raw of text.split('\n')) {
    const l = raw.trimEnd()
    if (!l.trim()) { flush(); continue }
    const h = /^#{1,6}\s+(.*)$/.exec(l)
    if (h) { flush(); out.push(<h4 key={out.length}>{inline(h[1])}</h4>); continue }
    const li = /^\s*(?:[-*•+]|\d+[.)])\s+(.*)$/.exec(l)
    if (li) { if (para.length) { const p = para; para = []; out.push(<p key={out.length}>{inline(p.join(' '))}</p>) } list.push(<li key={list.length}>{inline(li[1])}</li>); continue }
    if (list.length) flush()
    para.push(l)
  }
  flush()
  return <>{out.length ? out : <p className="hint">Keine Beschreibung.</p>}</>
}

function Changelog({ notes }: { notes: UpdateNote[] }) {
  return <div className="ulog notes">{notes.map(n => <section key={n.version}>
    <div className="uver"><b>{n.version}</b>{n.date && <span>{day(n.date)}</span>}{n.title && n.title !== `BoardLab ${n.version}` && <span>{n.title}</span>}</div>
    <Notes text={n.notes} />
  </section>)}</div>
}

function Steps({ s }: { s: UpdateStatus }) {
  if (!s.steps) return null
  return <ol className="usteps">{s.steps.map(st => <li key={st.id} className={st.state}>
    <i>{st.state === 'done' ? '✓' : st.state === 'error' ? '✕' : st.state === 'skip' ? '–' : ''}</i>
    <span><b>{st.id === 'install' && s.installAt === 'quit' ? 'Installieren (beim Beenden)' : STEP_LABEL[st.id]}</b>{st.detail && <small>{st.detail}</small>}</span>
  </li>)}</ol>
}

function Progress({ s }: { s: UpdateStatus }) {
  const p = s.progress
  if (!p || !p.total) return null
  const pct = Math.min(100, (p.received / p.total) * 100)
  const dl = s.steps?.find(x => x.id === 'download')
  return <div className="uprog">
    <div className="ubar"><i style={{ width: pct + '%' }} /></div>
    <div className="unums"><b>{Math.floor(pct)} %</b><span>{mb(p.received)} von {mb(p.total)}</span>
      {dl?.state === 'run' && p.speed > 0 && <span>{mb(p.speed)}/s</span>}
      {dl?.state === 'run' && <span>{eta(p.eta)}</span>}
    </div>
  </div>
}

function Log({ s }: { s: UpdateStatus }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight }, [s.log.length])
  if (!s.log.length) return null
  return <div className="ulog lines" ref={ref}>{s.log.slice(-40).map((l, i) => <div key={i} className={l.level}><time>{clock(l.time)}</time>{l.text}</div>)}</div>
}

function Settings({ api, auth, offline }: { api: UpdateApi; auth: UpdateStatus['auth']; offline?: boolean }) {
  const [st, setSt] = useState<UpdateSettings | null>(null)
  const [token, setToken] = useState('')
  const [msg, setMsg] = useState<{ err: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { void api.settings().then(setSt) }, [api])
  if (!st) return null
  const save = async (p: { auto?: boolean; prerelease?: boolean; token?: string | null }) => {
    setBusy(true); setMsg(null)
    try {
      const r = await api.setSettings(p)
      setSt(r.settings)
      if (r.error) setMsg({ err: true, text: r.error })
      else if (p.token) { setToken(''); setMsg({ err: false, text: 'Zugang geprüft und verschlüsselt gespeichert.' }) }
      else if (p.token === null) setMsg({ err: false, text: 'Eigener Zugang entfernt.' })
    } finally { setBusy(false) }
  }
  const source = st.hasToken ? 'eigener Zugangsschlüssel (verschlüsselt gespeichert)'
    : auth === 'gh' ? 'GitHub-Kommandozeile (gh) dieses Rechners'
    : auth === 'env' ? 'Umgebungsvariable BOARDLAB_GITHUB_TOKEN / GH_TOKEN'
    : 'keiner'
  return <details className="uset" data-help="update">
    <summary>Einstellungen</summary>
    {offline && <OfflineSwitch />}
    <label className="ucheck"><input type="checkbox" checked={st.auto} disabled={busy} onChange={e => void save({ auto: e.target.checked })} /> Bei jedem Start nach Updates suchen (nur wenn Internet da ist)</label>
    <label className="ucheck"><input type="checkbox" checked={st.prerelease} disabled={busy} onChange={e => void save({ prerelease: e.target.checked })} /> Auch Vorabversionen (Beta) anbieten</label>
    <div className="utoken">
      <div>GitHub-Zugang: <b>{source}</b></div>
      <p className="hint">Updates kommen aus dem öffentlichen Repository aknodebugs/BoardLab-Releases – dafür braucht es weder Konto noch Schlüssel. Ein Zugangsschlüssel ist nur nötig, wenn GitHub die Abfragen begrenzt (sehr viele Rechner hinter einer Adresse); dann hier einen fein eingeschränkten eintragen, nur „Contents: Read".</p>
      <div className="row">
        <input type="password" placeholder="github_pat_…" value={token} autoComplete="off" spellCheck={false} onChange={e => setToken(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && token.trim()) void save({ token }) }} />
        <button disabled={busy || !token.trim()} onClick={() => void save({ token })}>Prüfen und speichern</button>
        {st.hasToken && <button className="ghost" disabled={busy} onClick={() => void save({ token: null })}>Entfernen</button>}
      </div>
      {msg && <p className={msg.err ? 'uerr' : 'uok'}>{msg.text}</p>}
    </div>
  </details>
}

/** Was das Update für ein offenes Gespräch in Claude heißt */
function ClaudeHint({ c }: { c: UpdateClaude }) {
  return <p className="uclaude"><b>Eine KI ist gerade mit BoardLab verbunden.</b> {c.held >= c.servers
    ? 'Die Verbindung hält: Sie wartet während der Installation, danach ist ihr Projekt wieder offen.'
    : 'Der Installer beendet diese Verbindung. Der letzte Stand ist gesichert; nach dem Update das verbundene KI-Programm neu starten. Unter „KI verbinden (MCP)“ lässt sich die Verbindung haltbar machen, dann entfällt das.'}</p>
}

/** Kleiner Knopf in der Kopfzeile: Version, oder – wenn es etwas gibt – Update-Hinweis bzw. Fortschritt. */
export function UpdateChip({ s, onClick }: { s: UpdateStatus | null; onClick: () => void }) {
  if (!s) return null
  const pct = s.progress && s.progress.total ? Math.floor((s.progress.received / s.progress.total) * 100) : 0
  let cls = 'uchip', text = `v${s.current}`, title = `BoardLab ${s.current} – Updates`
  if (s.phase === 'available' && s.offer && s.skipped !== s.offer.version) { cls += ' new'; text = `Update ${s.offer.version}`; title = `BoardLab ${s.offer.version} ist da – klicken für Änderungen und Installation` }
  else if (s.phase === 'working') { cls += ' busy'; text = s.steps?.find(x => x.id === 'download')?.state === 'run' ? `Update ${pct} %` : 'Update …' }
  else if (s.phase === 'ready') { cls += ' new'; text = s.canInstall ? 'Update bereit' : 'Update geladen'; title = s.installAt === 'quit' ? 'Wird beim Beenden installiert – klicken, um jetzt neu zu starten' : title }
  else if (s.phase === 'checking') { text = `v${s.current} …`; title = 'Suche nach Updates …' }
  else if (s.phase === 'error') { cls += ' warn'; title = s.error ?? title }
  return <button className={cls} data-help="update" title={title} onClick={onClick}>{text}</button>
}

export function UpdateDialog({ api, s, onClose }: { api: UpdateApi; s: UpdateStatus; onClose: () => void }) {
  const [err, setErr] = useState(''), off = useOffline()
  const busy = s.phase === 'working'
  const close = () => { if (s.justUpdated || s.failed) void api.seen(); onClose() }
  let body: ReactNode, buttons: ReactNode

  if (s.justUpdated) {
    const u = s.justUpdated
    body = <>
      <h2>BoardLab ist jetzt auf {u.to}</h2>
      <p className="hint">Aktualisiert von {u.from}.{u.saved ? ' Deine ungespeicherte Arbeit von vorher steht auf der Startseite zum Wiederherstellen bereit.' : ''}</p>
      {u.notes.length > 0 && <><h3>Was ist neu</h3><Changelog notes={u.notes} /></>}
    </>
    buttons = <button className="primary" onClick={close}>Weiter</button>
  } else if (s.failed) {
    body = <>
      <h2>{s.failed.partial ? `Die Installation von ${s.failed.to} ist unvollständig` : `Das Update auf ${s.failed.to} wurde nicht installiert`}</h2>
      {s.failed.partial ? <p className="hint">BoardLab.exe ließ sich nicht ersetzen, weil ein anderes Programm die Datei offen hielt, zum Beispiel ein Virenscanner oder ein verbundenes KI-Programm. Diese Programme schließen und den Installer {s.failed.file ? '' : `von ${s.failed.to} `}noch einmal starten.</p>
        : s.failed.reason
        ? <p className="hint">BoardLab läuft noch mit {s.current}. Beim Beenden wurde nicht installiert: {s.failed.reason}{s.failed.file ? ' Der geprüfte Installer liegt noch bereit – ein neuer Versuch geht ohne neuen Download.' : ' Ein neuer Versuch lädt das Update noch einmal.'}</p>
        : <p className="hint">BoardLab läuft noch mit {s.current}. Mögliche Gründe: BoardLab ließ sich nicht schließen, ein Virenscanner hat den Installer aufgehalten, oder die Installation wurde abgebrochen. Den Installer kann man auch mit Oberfläche starten – dann zeigt er, woran es hängt.</p>}
      {err && <p className="uerr">{err}</p>}
    </>
    buttons = <>
      <button onClick={close}>Schließen</button>
      {s.failed.file && <button className="primary" onClick={() => void api.runInstaller().then(setErr, e => setErr(errText(e)))}>Installer mit Oberfläche starten</button>}
    </>
  } else if ((s.phase === 'available' || (s.phase === 'error' && s.offer && !s.steps)) && s.offer) {
    const o = s.offer
    body = <>
      <h2>BoardLab {o.version} ist da</h2>
      <p className="hint">Installiert ist {o.current}. Download {mb(o.size)}{o.date ? `, veröffentlicht am ${day(o.date)}` : ''}. {o.notes.length > 1 ? `Die Änderungen der ${o.notes.length} Versionen seit ${o.current}:` : 'Die Änderungen:'}</p>
      <Changelog notes={o.notes} />
      {s.claude && <ClaudeHint c={s.claude} />}
      <p className="hint">Möchtest du jetzt aktualisieren? BoardLab lädt den Installer, prüft ihn, sichert ungespeicherte Arbeit und startet danach neu – das dauert meist unter einer Minute.</p>
      {s.skipped === o.version && <p className="hint">Diese Version hattest du übersprungen.</p>}
      {s.error && <p className="uerr">{s.error}</p>}
      <Settings api={api} auth={s.auth} offline />
    </>
    buttons = <>
      {s.skipped === o.version
        ? <button className="ghost left" onClick={() => void api.unskip()}>Wieder anbieten</button>
        : <button className="ghost left" onClick={() => { void api.skip(o.version); onClose() }}>Diese Version überspringen</button>}
      <button onClick={onClose}>Später</button>
      {s.canInstall && <button onClick={() => void api.start('quit')} title="Jetzt laden, installiert wird erst beim Beenden von BoardLab">Beim Beenden installieren</button>}
      <button className="primary" onClick={() => void api.start('now')}>Jetzt aktualisieren</button>
    </>
  } else if (s.phase === 'working' || s.phase === 'ready' || (s.phase === 'error' && s.steps)) {
    const o = s.offer
    const downloading = s.steps?.find(x => x.id === 'download')?.state === 'run'
    body = <>
      <h2>{s.phase === 'ready' ? `BoardLab ${o?.version ?? ''} liegt bereit` : s.phase === 'error' ? 'Update unterbrochen' : `Update auf ${o?.version ?? ''}`}</h2>
      <Steps s={s} />
      {s.waitsFor && <p className="uclaude"><b>Eine KI arbeitet gerade: {TOOL_LABEL[s.waitsFor] ?? s.waitsFor}.</b> Die Installation beginnt von selbst, sobald dieser Schritt fertig ist.{s.claude && s.claude.held < s.claude.servers ? ' Danach das verbundene Programm neu starten.' : ''}</p>}
      <Progress s={s} />
      {s.phase === 'ready' && !s.waitsFor && <p className="hint">{!s.canInstall ? 'Diese Fassung ist nicht installiert (Entwicklungs- oder Testfassung): Der Installer wurde geladen und geprüft, wird hier aber nicht gestartet.' : s.installAt === 'quit' ? 'Wird beim Beenden von BoardLab still installiert. Beim nächsten Start läuft die neue Version.' : 'Bereit zum Neustart.'}</p>}
      {(s.phase === 'error' || s.phase === 'ready') && s.error && <p className="uerr">{s.error}</p>}
      <h3>Was gerade passiert</h3>
      <Log s={s} />
    </>
    buttons = <>
      {busy && downloading && <button className="ghost left" onClick={() => void api.cancel()}>Abbrechen</button>}
      {s.phase === 'error' && <button onClick={() => void (s.offer ? api.start(s.installAt ?? 'now') : api.check())}>Erneut versuchen</button>}
      <button onClick={onClose}>{busy ? 'Im Hintergrund weiter' : 'Schließen'}</button>
      {s.waitsFor && <button onClick={() => void api.later()}>Erst beim Beenden</button>}
      {s.phase === 'ready' && (s.canInstall || s.waitsFor) && <button className="primary" onClick={() => void api.install()}>{s.waitsFor ? 'Nicht warten, jetzt installieren' : 'Jetzt neu starten'}</button>}
    </>
  } else {
    // aktuell, offline, Fehler bei der Suche, noch nicht gesucht
    const line = off ? `${OFF_TEXT}, darum sucht BoardLab auch nicht nach Updates.` : s.phase === 'checking' ? 'Suche nach Updates …'
      : s.phase === 'none' ? `Das ist die neueste Version${s.lastCheck ? ` (geprüft ${ago(s.lastCheck)})` : ''}.`
      : s.phase === 'offline' ? 'GitHub ist gerade nicht erreichbar – kein Internet? Beim nächsten Start sucht BoardLab erneut.'
      : s.phase === 'error' ? 'Die Suche nach Updates hat nicht geklappt.'
      : 'Noch nicht nach Updates gesucht.'
    body = <>
      <h2>BoardLab {s.current}</h2>
      <p className="hint">{line}</p>
      <OfflineSwitch />
      {s.phase === 'error' && s.error && <p className="uerr">{s.error}</p>}
      {s.log.length > 0 && <><h3>Protokoll</h3><Log s={s} /></>}
      <Settings api={api} auth={s.auth} />
    </>
    buttons = <>
      <button onClick={onClose}>Schließen</button>
      <button className="primary" disabled={off || s.phase === 'checking'} onClick={() => void api.check()}>Jetzt nach Updates suchen</button>
    </>
  }

  return <Modal onClose={() => { if (!s.justUpdated) close() }}>
    <div className="dlg upd" data-help="update" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }} tabIndex={-1}>
      {body}
      <div className="dlgbtns">{buttons}</div>
    </div>
  </Modal>
}
