// Dialog „KI verbinden (MCP)": zeigt alle gefundenen KI-Programme, trägt BoardLab mit einem Klick ein, prüft die Verbindung und nimmt den
// Eintrag wieder heraus. Die Arbeit macht der Hauptprozess (src/main/claudeConnect.ts), Namen und Texte stehen in net/kiProgramme.ts.
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { AccessState } from '../../main/claudeIpc'
import type { ClaudeStatus, ClientId, ClientStatus, ConnectResult, LinkState, TestResult } from '../../main/claudeConnect'
import { CHATGPT_WEB, CLIENT, CLIENT_IDS, offered, UNTRIED } from '../../net/kiProgramme'
import { Modal } from './layerDialog'
import { errText } from './asyncGuard'
import { entryChanged, needsRestart, seenSince, useSeen, type Seen, wayText } from './aiSeen'
import './claudeDialog.css'

export interface ClaudeApi {
  status(): Promise<ClaudeStatus>
  connect(id: ClientId, seen: string): Promise<ConnectResult>
  disconnect(id: ClientId, seen: string): Promise<ConnectResult>
  /** ohne remove: Ordner auswählen und freigeben; null = abgebrochen */
  folder(id: ClientId, seen: string, remove?: string): Promise<ConnectResult | null>
  test(id: ClientId): Promise<TestResult>
  /** auftrag: Text, mit dem sich ein anderes Programm selbst einträgt */
  copy(how?: 'auftrag'): Promise<{ text: string; note?: string }>
  /** Adresse auf diesem Rechner: ansehen, ein- und ausschalten, erneuern */
  access(how?: 'an' | 'aus' | 'neu'): Promise<AccessState>
  accessCopy(what: 'eintrag' | 'adresse' | 'kennung'): Promise<boolean>
  saveBundle(): Promise<string | null>
  openBundle(): Promise<string>
  reveal(file: string): Promise<boolean>
}
/** Nur im Windows-Programm vorhanden */
export const claudeApi = (window as unknown as { boardlab?: { claude?: ClaudeApi } }).boardlab?.claude

const STATE: Record<LinkState, { label: string; cls: string; button: string }> = {
  free: { label: 'noch nicht verbunden', cls: 'open', button: 'Verbinden' },
  ok: { label: 'eingetragen', cls: 'info', button: 'Verbindung prüfen' },
  weak: { label: 'hält nur bis zum nächsten Update', cls: 'warn', button: 'Verbindung haltbar machen' },
  broken: { label: 'Hilfsprogramm fehlt', cls: 'error', button: 'Verbindung reparieren' },
  off: { label: 'dort abgeschaltet', cls: 'warn', button: 'Wieder einschalten' },
  old: { label: 'älterer Eintrag', cls: 'warn', button: 'Eintrag erneuern' },
  foreign: { label: 'anderer Eintrag', cls: 'warn', button: 'Eintrag ersetzen' },
  blocked: { label: 'Datei nicht lesbar', cls: 'error', button: '' }
}
/** Mit einem Klick für alle: nur, wo nichts Fremdes ersetzt und nichts Abgeschaltetes eingeschaltet wird */
const EASY: LinkState[] = ['free', 'weak', 'broken']
const plan = (id: ClientId) => id === 'code' ? 'BoardLab meldet sich über den Befehl von Claude Code unter dem Namen „boardlab“ an, für alle Projektordner dieses Benutzers. Andere Einträge bleiben, wie sie sind.'
  : 'BoardLab ergänzt in den Einstellungen dieses Programms nur den Eintrag „boardlab“. Alles andere darin bleibt, wie es ist. Die bisherige Datei wird vorher mit Datum daneben gesichert.'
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
function Contact({ name, seen, restart, entry, more }: { name: string; seen?: Seen; /** gehört zu einem Eintrag: sagen, wenn die Sitzung nicht nachweislich daraus kommt */ entry?: boolean; more?: ReactNode; /** Eintrag geändert, die neue Sitzung fehlt noch */ restart?: boolean }) {
  if (restart) return <div className="aiwait" role="status"><i aria-hidden="true" />{seen?.on ? `${name} läuft noch mit dem alten Eintrag.` : `Wartet auf ${name}.`} Das Programm neu starten und dort eine neue Unterhaltung beginnen.</div>
  const way = entry ? wayText(seen) : ''
  return <div className={'aiwait' + (seen?.on && !way ? ' on' : '')} role="status"><i aria-hidden="true" />{seen ? seen.on ? `${name} hat sich gemeldet, ${seenSince(seen)}${way && '.' + way}` : `${name} war um ${seenSince(seen)} verbunden, gerade nicht` : `Wartet auf ${name}. Das Programm neu starten und dort eine neue Unterhaltung beginnen.`}{way && more}</div>
}
/** Eine Zeile je Programm; Einzelheiten zum Aufklappen, damit auch acht Programme übersichtlich bleiben */
function Card({ id, seen, s, launch, blocked, busy, setBusy, reload, quiet }: { /** oben gibt es schon einen Knopf für alle */ quiet: boolean; id: ClientId; seen?: Seen; s: ClientStatus; launch: string; blocked: string; busy: Busy; setBusy: (b: Busy) => void; reload: () => Promise<void> }) {
  const [res, setRes] = useState<ConnectResult | null>(null), [test, setTest] = useState<TestResult | null>(null), [sure, setSure] = useState(false)
  const { name, who, what } = CLIENT[id], st = STATE[s.state], mine = busy?.id === id, there = s.state !== 'free' && s.state !== 'blocked', on = s.state === 'ok' || s.state === 'weak'
  const byUrl = /^http:\/\/(127\.0\.0\.1|localhost):\d+\/mcp$/.test(s.entry)
  /** Verbunden heißt es erst, wenn eine Sitzung nachweislich aus diesem Eintrag kommt */
  const late = needsRestart(id, seen), live = s.state === 'ok' && !!seen?.on && !!seen.own && !late
  const run = async (text: string, job: () => Promise<ConnectResult | null>, check = false) => {
    setBusy({ id, text }); setRes(null); setTest(null); setSure(false)
    try {
      const r = await job()
      if (r?.ok && r.changed !== false) entryChanged(id)
      if (r) { setRes(r); await reload() }
      if (r?.ok && check) { setBusy({ id, text: 'Verbindung wird geprüft …' }); setTest(await claudeApi!.test(id)) }
    } catch (e) { setRes({ ok: false, text: errText(e), backups: [], notes: [] }) } finally { setBusy(null) }
  }
  const check = async () => { setBusy({ id, text: 'Verbindung wird geprüft …' }); setRes(null); setTest(null); try { setTest(await claudeApi!.test(id)) } catch (e) { setTest({ ok: false, tools: 0, ms: 0, text: errText(e) }) } finally { setBusy(null) } }
  const showBackup = async (f: string) => {
    const why = await claudeApi!.reveal(f).then(there => there ? '' : `Die Sicherung liegt nicht mehr dort: ${f}`, errText)
    if (why) setRes(r => r && { ...r, notes: [...r.notes.filter(n => n !== why), why] })
  }
  return <section className="kirow" aria-label={name}>
    <div className="kihead">
      <div className="kiname"><b>{name}</b><span className={'chip ' + (live ? 'ok' : st.cls)}>{live ? 'verbunden' : st.label}</span></div>
      <div className="kibtns">
        {s.state === 'ok' ? <button disabled={!!busy} onClick={() => void check()}>{st.button}</button>
          : st.button && <button className={quiet && EASY.includes(s.state) ? '' : 'primary'} disabled={!!busy || !!blocked} title={blocked || undefined} onClick={() => void run('Wird eingetragen …', () => claudeApi!.connect(id, s.entry), true)}>{st.button}</button>}
        {there && s.state !== 'foreign' && (sure
          ? <><button className="stop" disabled={!!busy} onClick={() => void run('Wird entfernt …', () => claudeApi!.disconnect(id, s.entry))}>Eintrag entfernen</button><button onClick={() => setSure(false)}>Doch nicht</button></>
          : <button disabled={!!busy} onClick={() => setSure(true)}>Trennen</button>)}
      </div>
    </div>
    {on ? <Contact name={who} seen={seen} restart={late} entry more={s.state === 'ok' && !s.marked && <> <button className="link" style={{ padding: 0 }} disabled={!!busy || !!blocked} title="Der Eintrag stammt von einer früheren Fassung. Mit einer Ergänzung kann BoardLab erkennen, welche Sitzung zu ihm gehört." onClick={() => void run('Wird ergänzt …', () => claudeApi!.connect(id, s.entry))}>Eintrag ergänzen</button></>} /> : <div className="lswhy">{what}</div>}
    {s.state === 'blocked' && <Note kind="err" title="BoardLab ändert hier nichts">{s.problem}</Note>}
    {s.state === 'weak' && <Note kind="warn" title="Bei jedem Update von BoardLab geht die Verbindung verloren">Der Installer beendet dabei auch den Teil von BoardLab, mit dem {who} gerade arbeitet. Ein kleines Hilfsprogramm in deinem Benutzerordner hält die Verbindung und öffnet das Projekt danach wieder. Dafür wird nur der Eintrag „boardlab“ geändert, deine freigegebenen Ordner bleiben.</Note>}
    {s.state === 'broken' && <Note kind="err" title={`${who} kann BoardLab gerade nicht starten`}>Das kleine Hilfsprogramm, über das {who} BoardLab startet, fehlt in deinem Benutzerordner. Vielleicht hat es ein Virenschutz entfernt. „Verbindung reparieren“ legt es wieder hin, am Eintrag und an deinen freigegebenen Ordnern ändert sich nichts.</Note>}
    {s.state === 'off' && <Note kind="warn" title="Der Eintrag ist da, aber in diesem Programm abgeschaltet">„Wieder einschalten“ ändert nur diese Angabe.</Note>}
    {(s.state === 'old' || s.state === 'foreign') && <Note kind="warn" title={s.state === 'old' ? 'Eingetragen ist ein anderes oder älteres BoardLab' : byUrl ? 'Eingetragen ist eine Adresse auf diesem Rechner' : 'Unter dem Namen „boardlab“ ist etwas anderes eingetragen'}>
      <span style={{ whiteSpace: 'pre-line' }}>{s.entry}</span><br />{byUrl && 'Mit der Adresse muss BoardLab vorher offen sein, als Programmstart öffnet die KI es selbst. '}Das wird nur ersetzt, wenn du auf „{st.button}“ klickst.
    </Note>}
    {s.notes.map(n => <div key={n} className="hint" style={{ margin: 0 }}>{n}</div>)}
    {mine && <div className="lsload" style={{ padding: 0 }}><span className="spin" /> {busy!.text}</div>}
    {res && <Note kind={res.ok ? 'ok' : 'err'} title={res.ok ? res.text : 'Das hat nicht geklappt'}>{res.ok ? res.next : res.text}
      {res.notes.map(n => <div key={n}>{n}</div>)}
      {res.backups.map(f => <div key={f}><button className="link" style={{ padding: 0 }} title={f} onClick={() => void showBackup(f)}>Sicherung des alten Stands zeigen</button></div>)}
    </Note>}
    {test && <Note kind={test.ok ? 'ok' : 'err'} title={test.ok ? 'Verbindung in Ordnung' : 'Der Server antwortet nicht'}>{test.text}</Note>}
    {s.state !== 'blocked' && <details className="kimore"><summary>{on ? 'Ordner und Eintrag' : 'Was wird geändert?'}</summary>
      {on ? <>
        <div className="hint">{who} darf speichern im Ordner der geöffneten Platine und in:</div>
        {s.dirs.map(d => <div key={d} className="kidir"><span>{d}</span>
          {s.dirs.length > 1 && <button className="mini" disabled={!!busy} title="Freigabe zurücknehmen" onClick={() => void run('Wird geändert …', () => claudeApi!.folder(id, s.entry, d))}>entfernen</button>}</div>)}
        <button className="link" style={{ padding: 0 }} disabled={!!busy} onClick={() => void run('Ordner wählen …', () => claudeApi!.folder(id, s.entry))}>Weiteren Ordner freigeben …</button>
      </> : <div className="hint">{plan(id)}</div>}
      <div className="hint">{s.state === 'ok' || s.state === 'broken' ? 'Eingetragen ist' : 'Eingetragen wird'}:</div><code>{s.state === 'ok' || s.state === 'broken' ? s.entry : launch}</code>
      <div className="hint" style={wrap}>{s.files.length > 1 ? 'Dateien' : 'Datei'}: {s.files.join(', ')}</div>
      {!CLIENT[id].tried && <div className="hint">{UNTRIED}</div>}
    </details>}
  </section>
}

/** Adresse statt Programmstart: aus, bis der Nutzer sie einschaltet */
function AccessCard({ blocked }: { blocked: string }) {
  const [s, setS] = useState<AccessState | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [said, setSaid] = useState('')
  const go = async (how?: 'an' | 'aus' | 'neu') => { setErr(''); setSaid(''); setBusy(true); try { setS(await claudeApi!.access(how)) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  useEffect(() => { void go() }, [])
  // Ein anderes Fenster kann die Adresse abgeben oder ausschalten, während der Dialog offen ist
  useEffect(() => { if (busy) return; const t = setInterval(() => { claudeApi!.access().then(setS, () => undefined) }, 5000); return () => clearInterval(t) }, [busy])
  const copy = async (what: 'eintrag' | 'adresse' | 'kennung', text: string) => { setErr(''); try { if (await claudeApi!.accessCopy(what)) setSaid(text); else setErr('Die Adresse läuft gerade nicht.') } catch (e) { setErr(errText(e)) } }
  return <div className="selcard">
    <div className="lstop"><b>Adresse auf diesem Rechner</b><span className={'chip ' + (s?.url ? 'ok' : 'open')}>{s?.url ? 'an' : 'aus'}</span></div>
    <div className="lswhy">Für Programme, die statt eines Startbefehls eine Adresse verlangen (MCP über HTTP). Sie gilt nur auf diesem Rechner, nur mit der Zugangskennung und nur, solange BoardLab offen ist. Webseiten und andere Geräte kommen nicht heran.</div>
    {s?.url && <code>{s.url}</code>}
    {s?.problem && <Note kind="err" title="Die Adresse läuft hier nicht">{s.problem}</Note>}
    {said && <Note kind="ok" title="In der Zwischenablage">{said}</Note>}
    {err && <Note kind="err" title="Das hat nicht geklappt">{err}</Note>}
    <div className="kibtns">
      {!s?.on ? <button disabled={busy || !s || !!blocked} title={blocked || undefined} onClick={() => void go('an')}>Einschalten</button> : <>
        {s.url && <><button className="primary" onClick={() => void copy('eintrag', 'Der fertige Eintrag mit Adresse und Zugangskennung, für die MCP-Einstellungen des anderen Programms. Nicht weitergeben: Damit lässt sich BoardLab auf diesem Rechner bedienen.')}>Eintrag kopieren</button>
          <button onClick={() => void copy('adresse', 'Die Adresse, ohne Zugangskennung.')}>Nur die Adresse</button><button title="Gehört in das Feld für das Bearer-Token oder die Kopfzeile „Authorization: Bearer …“" onClick={() => void copy('kennung', 'Die Zugangskennung. Sie gehört in das Feld „Bearer Token“ oder in die Kopfzeile „Authorization: Bearer …“.')}>Nur die Kennung</button></>}
        <button disabled={busy} title="Bisherige Einträge gelten danach nicht mehr" onClick={() => void go('neu')}>Neue Adresse und Kennung</button>
        <button disabled={busy} onClick={() => void go('aus')}>Ausschalten</button></>}
    </div>
  </div>
}

function BundleCard({ b }: { b: { name: string; size: number } }) {
  const [file, setFile] = useState(''), [err, setErr] = useState('')
  const save = async () => { setErr(''); try { const f = await claudeApi!.saveBundle(); if (f) setFile(f) } catch (e) { setErr((e as Error).message) } }
  return <div className="selcard">
    <div className="lstop"><b>Claude: als Datei zum Doppelklicken</b><span className="chip">{mb(b.size)}</span></div>
    <div className="lswhy">Für einen anderen Rechner, auch ohne BoardLab: Datei speichern, doppelt anklicken, in der Claude-Desktop-App „Installieren" wählen. Auf diesem Rechner nur einen der beiden Wege benutzen, sonst gibt es alle Werkzeuge doppelt.</div>
    {file && <Note kind="ok" title="Gespeichert">{file}</Note>}
    {err && <Note kind="err" title="Das hat nicht geklappt">{err}</Note>}
    <div className="kibtns">
      <button onClick={() => void save()}>Datei speichern …</button>
      {file && <><button onClick={() => void claudeApi!.reveal(file).catch(e => setErr(errText(e)))}>Im Ordner zeigen</button>
        <button onClick={() => void claudeApi!.openBundle().then(e => setErr(e && `Windows konnte die Datei nicht öffnen (${e}). In der Claude-Desktop-App geht es auch über Einstellungen, Erweiterungen, Erweiterte Einstellungen, Erweiterung installieren.`)).catch(e => setErr(errText(e)))}>Jetzt in Claude öffnen</button></>}
    </div>
  </div>
}

/** Viele Programme nehmen denselben Abschnitt, legen ihn aber an anderen Stellen ab */
function OtherCard({ blocked, seen }: { blocked: string; seen?: Seen }) {
  const [r, setR] = useState<{ text: string; note?: string; auto?: boolean } | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState(false)
  const copy = async (auto = false) => { setErr(''); setBusy(true); try { setR({ ...await claudeApi!.copy(auto ? 'auftrag' : undefined), auto }) } catch (e) { setErr(errText(e)) } finally { setBusy(false) } }
  return <div className="selcard">
    <div className="lstop"><b>Anderes Programm mit MCP</b><span className="chip open">zum Einfügen</span></div>
    <div className="lswhy">Steht dein Programm oben nicht, trägt die KI BoardLab am einfachsten selbst ein: Text kopieren, dort in eine Unterhaltung einfügen, die gezeigte Änderung ansehen und bestätigen.</div>
    {(r || seen) && <Contact name={seen ? seen.name : 'das Programm'} seen={seen} />}
    {r && <Note kind="ok" title="In der Zwischenablage"><div>{r.auto ? 'In dem anderen Programm in eine Unterhaltung einfügen und absenden. Es zeigt dir die Änderung, bevor es etwas einträgt.' : 'Stehen dort schon andere Server, nur den Teil „boardlab" zu ihnen setzen. Danach das Programm neu starten.'}</div>{r.note && <div>{r.note}</div>}
      <pre style={{ ...wrap, whiteSpace: 'pre-wrap', fontSize: 11.5, margin: '6px 0 0', userSelect: 'text', maxHeight: 180, overflow: 'auto' }}>{r.text}</pre></Note>}
    {err && <Note kind="err" title="Das hat nicht geklappt">{err}</Note>}
    <div className="kibtns"><button className="primary" disabled={busy || !!blocked} title={blocked} onClick={() => void copy(true)}>{busy ? 'Wird vorbereitet …' : 'Auftrag an die KI kopieren'}</button><button disabled={busy || !!blocked} title={blocked || 'Zum Einfügen von Hand'} onClick={() => void copy()}>Nur den Eintrag</button></div>
  </div>
}

export function ClaudeDialog({ onClose }: { onClose: () => void }) {
  const [s, setS] = useState<ClaudeStatus | null>(null), [err, setErr] = useState(''), [busy, setBusy] = useState<Busy>(null), [sum, setSum] = useState<{ ok: string[]; bad: string[]; test?: TestResult } | null>(null), seen = useSeen()
  const reload = useCallback(async () => { if (claudeApi) try { setS(await claudeApi.status()); setErr('') } catch (e) { setErr(errText(e)) } }, [])
  useEffect(() => { void reload() }, [reload])
  const close = () => { if (!busy) onClose() }
  const found = s ? CLIENT_IDS.filter(id => s[id].found && offered(id, s[id].state)) : [], gone = s ? CLIENT_IDS.filter(id => !s[id].found && offered(id)) : [], easy = s ? found.filter(id => EASY.includes(s[id].state)) : [], blocked = s?.launchProblem ?? ''
  /** Eines nach dem anderen; was scheitert, hält die übrigen nicht auf */
  const all = async () => {
    const good: ClientId[] = [], bad: string[] = []
    setSum(null)
    for (const id of easy) {
      setBusy({ id, text: 'Wird eingetragen …' })
      try { const r = await claudeApi!.connect(id, s![id].entry); if (r.ok) { if (r.changed !== false) entryChanged(id); good.push(id) } else bad.push(`${CLIENT[id].name}: ${r.text}`) } catch (e) { bad.push(`${CLIENT[id].name}: ${errText(e)}`) }
    }
    await reload()
    // überall steht derselbe Startbefehl: Eine Prüfung genügt
    let test: TestResult | undefined
    if (good.length) { setBusy({ id: good[0], text: 'Verbindung wird geprüft …' }); try { test = await claudeApi!.test(good[0]) } catch (e) { test = { ok: false, tools: 0, ms: 0, text: errText(e) } } }
    setSum({ ok: good.map(id => CLIENT[id].name), bad, ...(test ? { test } : {}) }); setBusy(null)
  }
  return <Modal onClose={close}>
    <div className="dlg wide kidlg" data-help="claude-connect" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
      <h2>KI verbinden (MCP)</h2>
      <div className="hint">Danach schreibst du in deinem KI-Programm in normalen Worten, was du brauchst: Platinen öffnen, prüfen, berechnen oder entwerfen. BoardLab verlangt dafür nichts, es gilt dein Konto bei dem Programm. Gerechnet wird auf diesem Rechner; was die KI von einer Platine liest, geht wie jede Nachricht an ihren Anbieter.</div>
      {!claudeApi ? <Note kind="warn" title="Dafür braucht es das Windows-Programm" flat={false}>Im Browser kommt BoardLab nicht an die Einstellungen anderer Programme heran. Öffne BoardLab als installiertes Programm und dort wieder „KI verbinden (MCP)“.</Note> : <>
        {!s && !err && <div className="lsload"><span className="spin" /> Es wird nachgesehen, was eingerichtet ist …</div>}
        {err && <Note kind="err" title="Das hat nicht geklappt" flat={false}>{err}</Note>}
        {s && <>
          {blocked && <Note kind="err" title="Verbinden geht gerade nicht" flat={false}>{blocked}</Note>}
          <div className="kibar"><h3>Auf diesem Rechner gefunden</h3>
            {easy.length > 1 && <button className="primary" disabled={!!busy || !!blocked} title={blocked || easy.map(id => CLIENT[id].name).join(', ')} onClick={() => void all()}>Alle {easy.length} verbinden</button>}</div>
          {sum && <Note flat={false} kind={sum.bad.length || sum.test?.ok === false ? 'warn' : 'ok'} title={sum.ok.length ? `Eingetragen: ${sum.ok.join(', ')}` : 'Nichts eingetragen'}>{sum.ok.length > 0 && 'Diese Programme jetzt ganz beenden und neu starten.'}{sum.test && <div>{sum.test.ok ? `Der Startbefehl ist geprüft: ${sum.test.text}.` : `BoardLab ließ sich damit nicht starten: ${sum.test.text}`}</div>}{sum.bad.map(b => <div key={b}>{b}</div>)}</Note>}
          {!found.length && <Note kind="warn" title="Noch kein KI-Programm gefunden">BoardLab arbeitet mit jedem davon zusammen: {CLIENT_IDS.filter(id => offered(id)).map(id => CLIENT[id].name).join(', ')}. Richte eines davon ein und drücke danach „Neu ansehen“.</Note>}
          {found.map(id => <Card key={id} id={id} quiet={easy.length > 1} seen={seen[id]} s={s[id]} launch={s.launch} blocked={blocked} busy={busy} setBusy={setBusy} reload={reload} />)}
          {gone.length > 0 && <details className="kimore"><summary>Nicht gefunden: {gone.map(id => CLIENT[id].name).join(', ')}</summary>
            {gone.map(id => <div key={id} className="kigone"><b>{CLIENT[id].name}</b><span>{CLIENT[id].what} {CLIENT[id].absent}</span></div>)}</details>}
          <details className="kimore"><summary>ChatGPT im Browser oder am Handy?</summary><div className="hint">{CHATGPT_WEB}</div></details>
          <h3>Andere Wege</h3>
          <div className="lsrecs kiways">
            <OtherCard blocked={blocked} seen={seen.other} />
            <AccessCard blocked={blocked} />
            {s.bundle && <BundleCard b={s.bundle} />}
          </div>
          <div className="hint">Zum Ausprobieren im KI-Programm schreiben: „Öffne in BoardLab die Beispielplatine demo und prüfe sie.“ BoardLab geht dabei von selbst auf, und du siehst jeden Schritt. Ist hier schon ein Projekt offen, fragt BoardLab vorher.</div>
        </>}
      </>}
      <div className="dlgbtns">
        {claudeApi && <button disabled={!!busy} onClick={() => void reload()}>Neu ansehen</button>}
        <button disabled={!!busy} onClick={close}>Schließen</button>
      </div>
    </div>
  </Modal>
}
