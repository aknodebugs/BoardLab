// Dialog „KI verbinden (MCP)": zeigt, ob die Claude-Desktop-App, Claude Code und Antigravity BoardLab schon kennen, trägt es mit einem
// Klick ein, prüft die Verbindung und nimmt den Eintrag wieder heraus. Die Arbeit macht der Hauptprozess (src/main/claudeConnect.ts).
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { ClaudeStatus, ClientId, ClientStatus, ConnectResult, LinkState, TestResult } from '../../main/claudeConnect'
import { Modal } from './layerDialog'
import { errText } from './asyncGuard'
import { entryChanged, needsRestart, seenSince, useSeen, type Seen } from './aiSeen'

export interface ClaudeApi {
  status(): Promise<ClaudeStatus>
  connect(id: ClientId, seen: string): Promise<ConnectResult>
  disconnect(id: ClientId, seen: string): Promise<ConnectResult>
  /** ohne remove: Ordner auswählen und freigeben; null = abgebrochen */
  folder(id: ClientId, seen: string, remove?: string): Promise<ConnectResult | null>
  test(id: ClientId): Promise<TestResult>
  /** auftrag: Text, mit dem sich ein anderes Programm selbst einträgt */
  copy(how?: 'auftrag'): Promise<{ text: string; note?: string }>
  saveBundle(): Promise<string | null>
  openBundle(): Promise<string>
  reveal(file: string): Promise<boolean>
}
/** Nur im Windows-Programm vorhanden */
export const claudeApi = (window as unknown as { boardlab?: { claude?: ClaudeApi } }).boardlab?.claude

const NAME: Record<ClientId, string> = { desktop: 'Claude-Desktop-App', code: 'Claude Code', antigravity: 'Google Antigravity' }
const WHAT: Record<ClientId, string> = {
  desktop: 'Das Programm mit dem Chatfenster – für die meisten der richtige Weg.',
  code: 'Das Programm zum Programmieren, einzeln oder als „Code" in der Desktop-App.',
  antigravity: 'Das Programm von Google. Der Eintrag gilt auch für die Antigravity-IDE und die Kommandozeile.'
}
const STATE: Record<LinkState, { label: string; cls: string; button: string }> = {
  free: { label: 'noch nicht verbunden', cls: '', button: 'Verbinden' },
  ok: { label: 'verbunden', cls: 'ok', button: 'Verbindung prüfen' },
  weak: { label: 'verbunden bis zum nächsten Update', cls: 'warn', button: 'Verbindung haltbar machen' },
  broken: { label: 'Hilfsprogramm fehlt', cls: 'error', button: 'Verbindung reparieren' },
  old: { label: 'älterer Eintrag', cls: 'warn', button: 'Eintrag erneuern' },
  foreign: { label: 'anderer Eintrag', cls: 'warn', button: 'Eintrag ersetzen' },
  blocked: { label: 'Datei nicht lesbar', cls: 'error', button: '' }
}
const PLAN: Record<ClientId, string> = {
  desktop: 'BoardLab ergänzt in den Einstellungen der Claude-Desktop-App einen Eintrag „boardlab". Alles andere darin bleibt, wie es ist. Die bisherige Datei wird vorher mit Datum daneben gesichert.',
  code: 'BoardLab meldet sich über den Befehl von Claude Code unter dem Namen „boardlab" an, für alle Projektordner dieses Benutzers. Andere Einträge bleiben, wie sie sind.',
  antigravity: 'BoardLab ergänzt in den Einstellungen von Antigravity einen Eintrag „boardlab". Alles andere darin bleibt, wie es ist. Die bisherige Datei wird vorher mit Datum daneben gesichert.'
}
/** So heißt, wer darin arbeitet */
const WHO: Record<ClientId, string> = { desktop: 'Claude', code: 'Claude', antigravity: 'Antigravity' }
const mb = (n: number) => (n / 1048576).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB'
const wrap = { overflowWrap: 'anywhere' as const }

/** Meldung: grün = gelungen, rot = Fehler, gelb = Hinweis */
function Note({ kind, title, children, flat = true }: { kind: 'ok' | 'err' | 'warn'; title: string; children?: ReactNode; flat?: boolean }) {
  return <div className={'advice' + (kind === 'err' ? ' err' : '')} style={{ ...wrap, ...(flat ? { margin: 0 } : {}), ...(kind === 'ok' ? { background: 'var(--ok-bg)', borderColor: 'var(--ok-line)' } : {}) }}>
    <b style={kind === 'ok' ? { color: 'var(--ok)' } : undefined}>{title}</b>{children}
  </div>
}

type Busy = { id: ClientId; text: string } | null
/** Hat sich das Programm bei diesem Fenster schon gemeldet? Erst das zeigt, dass alles sitzt */
function Contact({ name, seen, restart }: { name: string; seen?: Seen; /** Eintrag geändert, die neue Sitzung fehlt noch */ restart?: boolean }) {
  if (restart) return <div className="aiwait" role="status"><i aria-hidden="true" />{seen?.on ? `${name} läuft noch mit dem alten Eintrag.` : `Wartet auf ${name}.`} Das Programm neu starten und dort eine neue Unterhaltung beginnen.</div>
  return <div className={'aiwait' + (seen?.on ? ' on' : '')} role="status"><i aria-hidden="true" />{seen ? seen.on ? `${name} hat sich gemeldet, ${seenSince(seen)}` : `${name} war um ${seenSince(seen)} verbunden, gerade nicht` : `Wartet auf ${name}. Das Programm neu starten und dort eine neue Unterhaltung beginnen.`}</div>
}
function Card({ id, seen, s, launch, blocked, busy, setBusy, reload }: { id: ClientId; seen?: Seen; s: ClientStatus; launch: string; blocked: string; busy: Busy; setBusy: (b: Busy) => void; reload: () => Promise<void> }) {
  const [res, setRes] = useState<ConnectResult | null>(null), [test, setTest] = useState<TestResult | null>(null), [sure, setSure] = useState(false)
  const st = STATE[s.state], mine = busy?.id === id, there = s.state !== 'free' && s.state !== 'blocked'
  const run = async (text: string, job: () => Promise<ConnectResult | null>, check = false) => {
    setBusy({ id, text }); setRes(null); setTest(null); setSure(false)
    try {
      const r = await job()
      if (r?.ok && r.changed !== false) entryChanged(id)
      if (r) { setRes(r); await reload() }
      if (r?.ok && check) { setBusy({ id, text: 'Verbindung wird geprüft …' }); setTest(await claudeApi!.test(id)) }
    } catch (e) { setRes({ ok: false, text: (e as Error).message, backups: [], notes: [] }) } finally { setBusy(null) }
  }
  const check = async () => { setBusy({ id, text: 'Verbindung wird geprüft …' }); setRes(null); setTest(null); try { setTest(await claudeApi!.test(id)) } catch (e) { setTest({ ok: false, tools: 0, ms: 0, text: (e as Error).message }) } finally { setBusy(null) } }
  const showBackup = async (f: string) => {
    const why = await claudeApi!.reveal(f).then(there => there ? '' : `Die Sicherung liegt nicht mehr dort: ${f}`, errText)
    if (why) setRes(r => r && { ...r, notes: [...r.notes.filter(n => n !== why), why] })
  }
  return <div className="selcard" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
    <div className="lstop"><b>{NAME[id]}</b><span className={'chip ' + (s.found ? st.cls : '')}>{s.found ? st.label : 'nicht gefunden'}</span></div>
    <div className="lswhy">{WHAT[id]}</div>
    {!s.found && <div className="hint">{id === 'desktop'
      ? <>Auf diesem Rechner ist sie nicht eingerichtet. Es gibt sie auf <a href="https://claude.ai/download" target="_blank" rel="noreferrer">claude.ai/download</a>. Danach die App einmal starten und hier „Neu ansehen" drücken.</>
      : id === 'antigravity' ? 'Auf diesem Rechner nicht gefunden. Nach dem Einrichten Antigravity einmal starten und hier „Neu ansehen" drücken.'
      : 'Auf diesem Rechner nicht gefunden. Wer nur die Desktop-App benutzt, braucht es nicht.'}</div>}
    {s.found && <>
      {s.state === 'blocked' && <Note kind="err" title="BoardLab ändert hier nichts">{s.problem}</Note>}
      {s.state === 'weak' && <Note kind="warn" title="Bei jedem Update von BoardLab geht die Verbindung verloren">Der Installer beendet dabei auch den Teil von BoardLab, mit dem {WHO[id]} gerade arbeitet. Ein kleines Hilfsprogramm in deinem Benutzerordner hält die Verbindung und öffnet das Projekt danach wieder. Dafür wird nur der Eintrag „boardlab" geändert, deine freigegebenen Ordner bleiben.</Note>}
      {s.state === 'broken' && <Note kind="err" title={`${WHO[id]} kann BoardLab gerade nicht starten`}>Das kleine Hilfsprogramm, über das {WHO[id]} BoardLab startet, fehlt in deinem Benutzerordner. Vielleicht hat es ein Virenschutz entfernt. „Verbindung reparieren“ legt es wieder hin, am Eintrag und an deinen freigegebenen Ordnern ändert sich nichts.</Note>}
      {(s.state === 'old' || s.state === 'foreign') && <Note kind="warn" title={s.state === 'old' ? 'Eingetragen ist ein anderes oder älteres BoardLab' : 'Unter dem Namen „boardlab" ist etwas anderes eingetragen'}>
        <span style={{ whiteSpace: 'pre-line' }}>{s.entry}</span><br />Das wird nur ersetzt, wenn du unten darauf klickst.
      </Note>}
      {!there && s.state !== 'blocked' && <div className="hint" style={{ margin: 0 }}>{PLAN[id]}</div>}
      {s.notes.map(n => <div key={n} className="hint" style={{ margin: 0 }}>{n}</div>)}
      {(s.state === 'ok' || s.state === 'weak') && <div style={{ fontSize: 12.5 }}>
        <span className="hint">{WHO[id]} darf speichern im Ordner der geöffneten Platine und in:</span>
        {s.dirs.map(d => <div key={d} style={{ display: 'flex', gap: 6, alignItems: 'center', ...wrap }}><span style={{ flex: 1, minWidth: 0 }}>{d}</span>
          {s.dirs.length > 1 && <button className="mini" disabled={!!busy} title="Freigabe zurücknehmen" onClick={() => void run('Wird geändert …', () => claudeApi!.folder(id, s.entry, d))}>entfernen</button>}</div>)}
        <button className="link" disabled={!!busy} onClick={() => void run('Ordner wählen …', () => claudeApi!.folder(id, s.entry))}>Weiteren Ordner freigeben …</button>
      </div>}

      {(s.state === 'ok' || s.state === 'weak') && <Contact name={WHO[id] === 'Claude' ? NAME[id] : WHO[id]} seen={seen} restart={needsRestart(id, seen)} />}
      {mine && <div className="lsload" style={{ padding: 0 }}><span className="spin" /> {busy!.text}</div>}
      {res && <Note kind={res.ok ? 'ok' : 'err'} title={res.ok ? res.text : 'Das hat nicht geklappt'}>{res.ok ? res.next : res.text}
        {res.notes.map(n => <div key={n}>{n}</div>)}
        {res.backups.map(f => <div key={f}><button className="link" style={{ padding: 0 }} title={f} onClick={() => void showBackup(f)}>Sicherung des alten Stands zeigen</button></div>)}
      </Note>}
      {test && <Note kind={test.ok ? 'ok' : 'err'} title={test.ok ? 'Verbindung in Ordnung' : 'Der Server antwortet nicht'}>{test.text}</Note>}

      {s.state !== 'blocked' && <details style={{ fontSize: 12 }}><summary className="hint" style={{ cursor: 'pointer' }}>Genau das {s.state === 'ok' || s.state === 'broken' ? 'steht' : 'wird'} eingetragen</summary>
        <div style={wrap}>{s.state === 'ok' || s.state === 'broken' ? s.entry : launch}</div>
        <div className="hint" style={wrap}>{s.files.length > 1 ? 'Dateien' : 'Datei'}: {s.files.join(', ')}</div>
      </details>}
      <div style={{ display: 'flex', gap: 8, marginTop: 'auto', flexWrap: 'wrap' }}>
        {s.state === 'ok' ? <button className="primary" disabled={!!busy} onClick={() => void check()}>{st.button}</button>
          : st.button && <button className="primary" disabled={!!busy || !!blocked} title={blocked} onClick={() => void run('Wird eingetragen …', () => claudeApi!.connect(id, s.entry), true)}>{st.button}</button>}
        {there && s.state !== 'foreign' && (sure
          ? <><button className="stop" disabled={!!busy} onClick={() => void run('Wird entfernt …', () => claudeApi!.disconnect(id, s.entry))}>Eintrag entfernen</button><button onClick={() => setSure(false)}>Doch nicht</button></>
          : <button disabled={!!busy} onClick={() => setSure(true)}>Trennen</button>)}
      </div>
    </>}
  </div>
}

function BundleCard({ b }: { b: { name: string; size: number } }) {
  const [file, setFile] = useState(''), [err, setErr] = useState('')
  const save = async () => { setErr(''); try { const f = await claudeApi!.saveBundle(); if (f) setFile(f) } catch (e) { setErr((e as Error).message) } }
  return <div className="selcard" style={{ marginBottom: 0 }}>
    <div className="lstop"><b>Claude: als Datei zum Doppelklicken</b><span className="chip">{mb(b.size)}</span></div>
    <div className="lswhy" style={{ margin: '6px 0' }}>Für einen anderen Rechner, auch ohne BoardLab: Datei speichern, doppelt anklicken, in der Claude-Desktop-App „Installieren" wählen. Auf diesem Rechner nur einen der beiden Wege benutzen, sonst gibt es alle Werkzeuge doppelt.</div>
    {file && <Note kind="ok" title="Gespeichert" flat={false}>{file}</Note>}
    {err && <Note kind="err" title="Das hat nicht geklappt" flat={false}>{err}</Note>}
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button onClick={() => void save()}>Datei speichern …</button>
      {file && <><button onClick={() => void claudeApi!.reveal(file).catch(e => setErr(errText(e)))}>Im Ordner zeigen</button>
        <button onClick={() => void claudeApi!.openBundle().then(e => setErr(e && `Windows konnte die Datei nicht öffnen (${e}). In der Claude-Desktop-App geht es auch über Einstellungen, Erweiterungen, Erweiterte Einstellungen, Erweiterung installieren.`)).catch(e => setErr(errText(e)))}>Jetzt in Claude öffnen</button></>}
    </div>
  </div>
}

/** Cursor, Windsurf, VS Code …: Viele Programme nehmen denselben Abschnitt, legen ihn aber an anderen Stellen ab */
function OtherCard({ blocked, seen }: { blocked: string; seen?: Seen }) {
  const [r, setR] = useState<{ text: string; note?: string; auto?: boolean } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const copy = async (auto = false) => { setErr(''); setBusy(true); try { setR({ ...await claudeApi!.copy(auto ? 'auftrag' : undefined), auto }) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return <div className="selcard" style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
    <div className="lstop"><b>Anderes Programm mit MCP</b><span className="chip">zum Einfügen</span></div>
    <div className="lswhy">Zum Beispiel Cursor. Am einfachsten trägt die KI BoardLab selbst ein: Text kopieren, dort in eine Unterhaltung einfügen, die gezeigte Änderung ansehen und bestätigen. Von Hand geht es auch, in den MCP-Einstellungen des Programms.</div>
    {(r || seen) && <Contact name={seen ? seen.name : 'das Programm'} seen={seen} />}
    {r && <Note kind="ok" title="In der Zwischenablage"><div>{r.auto ? 'In dem anderen Programm in eine Unterhaltung einfügen und absenden. Es zeigt dir die Änderung, bevor es etwas einträgt.' : 'Stehen dort schon andere Server, nur den Teil „boardlab" zu ihnen setzen. Danach das Programm neu starten.'}</div>{r.note && <div>{r.note}</div>}
      <pre style={{ ...wrap, whiteSpace: 'pre-wrap', fontSize: 11.5, margin: '6px 0 0', userSelect: 'text', maxHeight: 180, overflow: 'auto' }}>{r.text}</pre></Note>}
    {err && <Note kind="err" title="Das hat nicht geklappt">{err}</Note>}
    <div style={{ marginTop: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}><button className="primary" disabled={busy || !!blocked} title={blocked} onClick={() => void copy(true)}>{busy ? 'Wird vorbereitet …' : 'Auftrag an die KI kopieren'}</button><button disabled={busy || !!blocked} title={blocked || 'Zum Einfügen von Hand'} onClick={() => void copy()}>Nur den Eintrag</button></div>
  </div>
}

export function ClaudeDialog({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<ClaudeStatus | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState<Busy>(null), seen = useSeen()
  const reload = useCallback(async () => { if (claudeApi) try { setS(await claudeApi.status()); setErr('') } catch (e) { setErr((e as Error).message) } }, [])
  useEffect(() => { void reload() }, [reload])
  const close = () => { if (!busy) onClose() }
  return <Modal onClose={close}>
    <div className="dlg wide" data-help="claude-connect" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
      <h2>KI verbinden (MCP)</h2>
      <div className="hint">Danach schreibst du in Claude oder Antigravity in normalen Worten, was du brauchst: Platinen öffnen, prüfen, berechnen oder entwerfen. BoardLab verlangt dafür nichts, es gilt dein Konto bei dem Programm. Gerechnet wird auf diesem Rechner; was die KI von einer Platine liest, wird wie jede Nachricht an ihren Anbieter übertragen.</div>
      {!claudeApi ? <Note kind="warn" title="Dafür braucht es das Windows-Programm" flat={false}>Im Browser kommt BoardLab nicht an die Einstellungen anderer Programme heran. Öffne BoardLab als installiertes Programm und dort wieder „KI verbinden (MCP)".</Note> : <>
        {!s && !err && <div className="lsload"><span className="spin" /> Es wird nachgesehen, was eingerichtet ist …</div>}
        {err && <Note kind="err" title="Das hat nicht geklappt" flat={false}>{err}</Note>}
        {s && <>
          {s.launchProblem && <Note kind="err" title="Verbinden geht gerade nicht" flat={false}>{s.launchProblem}</Note>}
          <div className="lsrecs" style={{ marginTop: 10, gap: 10 }}>
            {(['desktop', 'antigravity', 'code'] as const).map(id => <Card key={id} id={id} seen={seen[id]} s={s[id]} launch={s.launch} blocked={s.launchProblem ?? ''} busy={busy} setBusy={setBusy} reload={reload} />)}
            <OtherCard blocked={s.launchProblem ?? ''} seen={seen.other} />
          </div>
          {s.bundle && <BundleCard b={s.bundle} />}
          <div className="hint">Zum Ausprobieren dort schreiben: „Öffne in BoardLab die Beispielplatine demo und prüfe sie." BoardLab geht dabei von selbst auf, und du siehst jeden Schritt. Ist hier schon ein Projekt offen, fragt BoardLab vorher.</div>
        </>}
      </>}
      <div className="dlgbtns">
        {claudeApi && <button disabled={!!busy} onClick={() => void reload()}>Neu ansehen</button>}
        <button disabled={!!busy} onClick={close}>Schließen</button>
      </div>
    </div>
  </Modal>
}
