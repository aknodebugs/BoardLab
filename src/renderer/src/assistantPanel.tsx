// Chatfenster „Assistent": schreibt mit Claude über das Programm Claude Code, das mit dem Claude-Abo des Nutzers
// angemeldet ist – kein API-Schlüssel, keine Abrechnung je Aufruf. Claude arbeitet über die BoardLab-Werkzeuge
// direkt am offenen Projekt; jede Änderung erscheint sofort und ist ein Rückgängig-Schritt.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { chatApi, type ChatEvent, type ChatStatus, type EntwurfProgress, type LearnProgress, type LocalModelInfo, type TuneProgress, type Tuning, type WissenState } from './platform'
import { later } from './later'
import { looksLikeChange } from '../../core/design/revise'
import { TuneDialog, dauer } from './tuneDialog'
import { errText, Hush, Latest, useOnce } from './asyncGuard'
import { recall, remember } from './store'

const WissenDialog = later('Die Wissensbasis', () => import('./wissenDialog').then(m => m.WissenDialog))
const EntwurfDialog = later('Der Entwurf', () => import('./entwurfDialog').then(m => m.EntwurfDialog))
const LocalSetupDialog = later('Die Einrichtung', () => import('./localSetup').then(m => m.LocalSetupDialog))
import { learnedOf, localKey, localName, setupChoice } from './localModels'

type Part = { k: 'text'; text: string } | { k: 'tool'; id: string; name: string; input: unknown; ok?: boolean; result?: string } | { k: 'ask'; id: string; question: string; options: string[]; answer?: string }

/** Rückfrage des Assistenten: Vorschläge anklicken oder frei antworten */
function AskCard({ p, onAnswer }: { p: Extract<Part, { k: 'ask' }>; onAnswer: (t: string) => void }) {
  const [t, setT] = useState('')
  // ein Doppelklick antwortet nur einmal
  const sent = useRef(false)
  const say = (a: string) => { if (!sent.current) { sent.current = true; onAnswer(a) } }
  if (p.answer !== undefined) return <div className="aask done"><b>{p.question}</b><span>Deine Antwort: {p.answer}</span></div>
  return <div className="aask">
    <b>{p.question}</b>
    {p.options.length > 0 && <div className="aaskopts">{p.options.map(o => <button key={o} onClick={() => say(o)}>{o}</button>)}</div>}
    <div className="aaskfree"><input value={t} placeholder="Oder eigene Antwort …" onChange={e => setT(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && t.trim()) say(t.trim()) }} /><button className="primary" disabled={!t.trim()} onClick={() => say(t.trim())}>Antworten</button></div>
  </div>
}
interface Msg { role: 'user' | 'assistant' | 'note'; parts: Part[]; error?: boolean; login?: boolean }

/** Antwort korrigieren: landet als Korrektur in der Wissensbasis und hat bei ähnlichen Fragen Vorrang */
function CorrectBox({ question, answer, onDone }: { question: string; answer: string; onDone: (ok: boolean, msg: string) => void }) {
  const [open, setOpen] = useState(false)
  const [t, setT] = useState(''), [err, setErr] = useState('')
  const once = useOnce()
  if (!open) return <button className="link acorr" onClick={() => setOpen(true)} title="Stimmt etwas nicht? Schreib, was richtig ist – der Assistent merkt es sich dauerhaft, auch über Updates hinweg.">Korrigieren und merken …</button>
  // geht es schief, bleibt der getippte Text stehen
  const save = () => once.run(async () => {
    setErr('')
    try {
      const r = await chatApi!.wissenCorrect(question, answer, t.trim())
      if (!r.ok) { setErr(r.error ?? 'Ging nicht.'); return }
      onDone(true, 'Gemerkt – gilt ab jetzt bei ähnlichen Fragen, für Claude und das lokale Modell.'); setOpen(false); setT('')
    } catch (e) { setErr(errText(e)) }
  })
  return <div className="aask">
    <b>Was ist richtig?</b>
    <div className="aaskfree"><input autoFocus value={t} placeholder="z. B. „Bei uns kommen an I2C immer 2,2 kΩ.“" onChange={e => setT(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter' && t.trim()) void save(); if (e.key === 'Escape') setOpen(false) }} /><button className="primary" disabled={!t.trim()} onClick={() => void save()}>Merken</button></div>
    {err && <span className="hint small" role="alert">Nicht gemerkt: {err}</span>}
  </div>
}

export const TOOL_LABEL: Record<string, string> = {
  open_project: 'Projekt öffnen', save_project: 'Projekt speichern', plan_design: 'Entwurf planen', build_design: 'Entwurf bauen', auto_place: 'Bauteile platzieren', score_design: 'Entwurf bewerten', critique_board: 'Schwachstellen suchen', release_check: 'Schlussprüfung', stress_test: 'Belastungsprobe', export_fab: 'Fertigungsdaten schreiben', add_pour: 'Kupferfläche', suggest_design: 'Ergänzungen vorschlagen', list_capabilities: 'Baukasten ansehen',
  project_summary: 'Projekt ansehen', new_project: 'Neues Projekt', set_layers: 'Lagen ändern', add_inner_planes: 'Innenlagen füllen',
  search_library: 'Bibliothek durchsuchen', get_symbol: 'Symbol lesen', get_footprint: 'Footprint lesen',
  list_blocks: 'Bausteine ansehen', place_block: 'Baustein setzen', schematic_add_part: 'Bauteil in den Schaltplan', schematic_connect: 'Verbinden',
  schematic_disconnect: 'Verbindung lösen', schematic_mark_unconnected: 'Pin als offen markieren', schematic_set_part: 'Bauteil ändern',
  parts_table: 'Bauteiltabelle lesen', set_part_fields: 'Bauteilfelder setzen',
  schematic_remove_part: 'Bauteil entfernen', schematic_netlist: 'Schaltplan prüfen', sync_to_board: 'Auf die Platine übernehmen', renumber_refs: 'Neu nummerieren',
  list_components: 'Bauteile lesen', list_nets: 'Netze lesen', move_component: 'Bauteil setzen', set_board_size: 'Platinengröße',
  route_all: 'Alle verlegen', add_track: 'Leiterbahn', remove_tracks: 'Bahnen entfernen', add_via: 'Via', check_layout: 'Layout prüfen', design_review: 'Entwurf prüfen', run_checks: 'Alles prüfen', view_board: 'Platine ansehen', snapshot: 'Zwischenstand',
  add_test_point: 'Prüfpunkt', add_fiducials: 'Passermarken', tidy_silk: 'Bestückungsdruck', check_firmware: 'Firmware prüfen',
  schematic_apply: 'Schaltplan bauen', place_parts: 'Bauteile setzen', set_outline: 'Platinenumriss', add_hole: 'Befestigungslöcher', set_net_rules: 'Netzregeln', reroute_nets: 'Netze neu verlegen',
  tool_help: 'Hilfe zum Werkzeug', enclosure: 'Gehäuse', easyeda_project: 'EasyEDA-Projekt', easyeda_schematic: 'Schaltplan in EasyEDA', easyeda_board: 'Platine in EasyEDA', easyeda_check: 'Mit EasyEDA prüfen', easyeda_push: 'Nach EasyEDA übertragen', run_drc: 'Regelprüfung', get_rules: 'Regeln lesen', set_rules: 'Regeln ändern', set_net_class: 'Netzklasse',
  net_overview: 'Netzübersicht', set_net_color: 'Netzfarbe',
  calc_trace: 'Leiterbahn rechnen', calc_impedance: 'Impedanz rechnen', calc_clearance: 'Abstand rechnen', calc_resistors: 'Widerstände rechnen', set_stackup: 'Lagenaufbau', set_diff_pair: 'Differenzpaar', set_net_current: 'Strom am Netz', set_net_voltage: 'Spannung am Netz',
  sim_run: 'Schaltung simulieren', sim_montecarlo: 'Toleranz-Streuung', sim_faults: 'Fehleranalyse', sim_spice: 'SPICE-Netzliste', sim_analyze: 'Schaltung untersuchen',
  accept_warning: 'Warnung freigeben', bringup_checklist: 'Inbetriebnahme', check_fab_package: 'Fertigungspaket prüfen', connector_check: 'Stecker prüfen', datasheet_import: 'Datenblatt einlesen', datasheet_list: 'Datenblätter ansehen', datasheet_search: 'Im Datenblatt suchen',
  design_status: 'Stand des Entwurfs', hot_loop: 'Schaltschleife rechnen', list_checks: 'Prüfungen ansehen', price_compare: 'Preise vergleichen', set_check: 'Prüfung eintragen', thermal_compare: 'Wärme vergleichen'
}
/** Die wichtigsten Angaben eines Werkzeugaufrufs in einer Zeile. */
export function toolDetail(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const a = input as Record<string, unknown>, out: string[] = []
  for (const k of ['ref', 'symbol', 'id', 'name', 'value', 'net', 'query', 'count', 'kind']) if (a[k] !== undefined && a[k] !== '') out.push(String(a[k]))
  if (Array.isArray(a.pins)) out.push((a.pins as unknown[]).slice(0, 6).join(', ') + ((a.pins as unknown[]).length > 6 ? ' …' : ''))
  if (Array.isArray(a.refs)) out.push((a.refs as unknown[]).slice(0, 6).join(', ') + ((a.refs as unknown[]).length > 6 ? ' …' : ''))
  if (typeof a.x === 'number' && typeof a.y === 'number') out.push(`${a.x} / ${a.y} mm`)
  if (typeof a.width === 'number' && typeof a.height === 'number') out.push(`${a.width} × ${a.height} mm`)
  return out.join(' · ').slice(0, 90)
}

/** Kleine Textauszeichnung: **fett**, `Code`, Aufzählungen, Absätze. */
function inline(s: string, key: number): ReactNode {
  const out: ReactNode[] = []
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g
  let last = 0, m: RegExpExecArray | null, i = 0
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    out.push(m[1] !== undefined ? <b key={i++}>{m[1]}</b> : <code key={i++}>{m[2]}</code>)
    last = m.index + m[0].length
  }
  if (last < s.length) out.push(s.slice(last))
  return <span key={key}>{out}</span>
}
export function Rich({ text }: { text: string }) {
  const blocks = text.replace(/\r/g, '').split(/\n{2,}/).map(b => b.trim()).filter(Boolean)
  return <>{blocks.map((b, i) => {
    const lines = b.split('\n')
    if (lines.every(l => /^\s*([-*•]|\d+[.)])\s+/.test(l))) return <ul key={i}>{lines.map((l, j) => <li key={j}>{inline(l.replace(/^\s*([-*•]|\d+[.)])\s+/, ''), j)}</li>)}</ul>
    if (/^#{1,4}\s/.test(b) && lines.length === 1) return <p key={i}><b>{b.replace(/^#+\s*/, '')}</b></p>
    return <p key={i}>{lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l, j)}</span>)}</p>
  })}</>
}

const IDEAS = [
  'Erkläre mir diese Platine in drei Sätzen.',
  'Prüfe Schaltplan und Layout und nenne die wichtigsten Probleme.',
  'Verlege alle offenen Verbindungen und prüfe danach die Regeln.',
  'Baue eine neue Platine: ESP32-S3 mit USB-C und 3,3-V-Regler.'
]
const MODELS: [string, string][] = [['', 'Claude · Standard'], ['sonnet', 'Claude Sonnet · sparsam'], ['opus', 'Claude Opus · gründlich'], ['haiku', 'Claude Haiku · schnell']]
const isLocal = (m: string) => m.startsWith('local:')
const gb = (b?: number) => b ? ` · ${(b / 1e9).toFixed(1).replace('.', ',')} GB` : ''

export interface AssistantHandle {
  ask: (text: string) => void
  /** Auftrag vom Startfeld: 'chat' = ans Modell geschickt, 'entwurf' = steht in „Neue Platine entwerfen", '' = nichts davon, der Text bleibt beim Absender */
  build: (text: string) => Promise<'chat' | 'entwurf' | ''>
}

export function AssistantPanel({ context, big, setBig, handle, onBuilt, onConnect }: { /** Fenster „KI verbinden (MCP)" öffnen */ onConnect?: () => void; /** Entwurfsfenster nach einem fertigen Entwurf geschlossen */ onBuilt?: () => void; context: string; big: boolean; setBig: (b: boolean) => void; handle?: (h: AssistantHandle) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [status, setStatus] = useState<ChatStatus | null>(null)
  // Umschalter: Claude (über das Abo, braucht Internet) oder Lokal (Modell auf diesem Rechner, offline); je Art das zuletzt gewählte Modell
  const [mode, setModeRaw] = useState<'claude' | 'local'>(() => recall('boardlab:chatMode') === 'local' || (recall('boardlab:chatModel') ?? '').startsWith('local:') ? 'local' : 'claude')
  const [claudeModel, setClaudeModel] = useState(() => { const m = recall('boardlab:chatModel') ?? ''; return m.startsWith('local:') ? '' : m })
  const [localModel, setLocalModel] = useState(() => recall('boardlab:localModel') ?? ((recall('boardlab:chatModel') ?? '').startsWith('local:') ? recall('boardlab:chatModel')! : ''))
  const [setupOpen, setSetupOpen] = useState(false)
  // Einlernen lokaler Modelle: läuft im Hauptprozess, hier nur Anzeige
  const [tuneOpen, setTuneOpen] = useState('')
  const [tuneRun, setTuneRun] = useState<TuneProgress | null>(null)
  const [tuned, setTuned] = useState<Record<string, Tuning>>({})
  useEffect(() => {
    if (!chatApi) return
    // ein Ereignis, das während der Abfrage kommt, ist neuer als deren Antwort
    const st = new Latest()
    const load = () => st.ask(chatApi!.tuneState(), (s, fresh) => { if (fresh) setTuneRun(s.running); setTuned(s.saved) }).catch(() => {})
    void load()
    const off = chatApi.onTuneProgress(p => { st.event(); setTuneRun(p.state === 'läuft' ? p : null); if (p.state !== 'läuft') void load() })
    return () => { off(); st.close() }
  }, [])
  // Wissensbasis: Dialog, laufendes Anlernen, Lernstand je Modell
  const [wissenOpen, setWissenOpen] = useState(false)
  const [entwurfOpen, setEntwurfOpen] = useState(false)
  /** Auftrag vom Startfeld für das Entwurfsfenster */
  const [entwurfText, setEntwurfText] = useState('')
  const [entwurfRun, setEntwurfRun] = useState<EntwurfProgress | null>(null)
  // fertiger Entwurf: Änderungswünsche im Chat lassen sich in ihn einarbeiten (statt nur beantworten)
  const [entwurfDone, setEntwurfDone] = useState(false)
  const [offer, setOffer] = useState<string | null>(null)
  useEffect(() => {
    if (!chatApi?.entwurfState) return
    const st = new Latest()
    void st.ask(chatApi.entwurfState(), (s, fresh) => { if (fresh) { setEntwurfRun(s?.running ? s.last : null); setEntwurfDone(!!s?.revisable) } }).catch(() => {})
    // jeder Stand entscheidet neu: ein neuer oder abgebrochener Auftrag ist keine Grundlage mehr für Nachträge
    const a = chatApi.onEntwurfProgress(p => { st.event(); setEntwurfRun(p.state === 'läuft' ? p : null); setEntwurfDone(!!p.revisable) })
    const b = chatApi.onEntwurfAsk(() => setEntwurfOpen(true))
    return () => { a(); b(); st.close() }
  }, [])
  const [learnRun, setLearnRun] = useState<LearnProgress | null>(null)
  const [wissen, setWissen] = useState<WissenState | null>(null)
  useEffect(() => {
    if (!chatApi?.wissenState) return
    const st = new Latest()
    const load = () => st.ask(chatApi!.wissenState(), (s, fresh) => { setWissen(s); if (fresh) setLearnRun(s.running) }).catch(() => {})
    void load()
    const off = chatApi.onWissenProgress(p => { st.event(); setLearnRun(p.state === 'läuft' ? p : null); if (p.state !== 'läuft') void load() })
    return () => { off(); st.close() }
  }, [])
  const model = mode === 'local' ? (localModel || 'local:') : claudeModel
  // Gespräch beenden: Bis das alte wirklich zu Ende ist, zählen seine Ereignisse nicht mehr – sein letztes brächte sonst die
  // alte Sitzung zurück, und die nächste Frage liefe im alten Gespräch weiter
  const hush = useRef(new Hush()).current
  const cut = () => { hush.cut(() => chatApi?.stop()); session.current = ''; setBusy(false) }
  const swap = () => { cut(); if (busy) setMsgs(m => [...m, { role: 'note', parts: [{ k: 'text', text: 'Modell gewechselt – die laufende Antwort ist angehalten.' }] }]) }
  const setModel = (v: string) => {
    if (v !== model) swap()
    if (isLocal(v)) { setLocalModel(v); remember('boardlab:localModel', v) } else { setClaudeModel(v); remember('boardlab:chatModel', v) }
  }
  const setMode = (m: 'claude' | 'local') => { if (m !== mode) swap(); setModeRaw(m); remember('boardlab:chatMode', m) }
  const session = useRef('')
  const list = useRef<HTMLDivElement>(null)
  const poll = useRef(0)

  const check = useCallback(async () => { if (!chatApi) return null; try { const s = await chatApi.status(); setStatus(s); setStatusErr(''); return s } catch (e) { setStatusErr(errText(e)); return null } }, [])
  const [statusErr, setStatusErr] = useState('')
  useEffect(() => { void check(); return () => window.clearInterval(poll.current) }, [check])
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight }, [msgs, busy])

  // Ereignisse aus dem laufenden Gespräch
  useEffect(() => chatApi?.onEvent((ev: ChatEvent) => {
    if (hush.on) return
    if (ev.type === 'start') { session.current = ev.session; return }
    if (ev.type === 'done') { if (ev.session) session.current = ev.session; setBusy(false); if (!ev.ok && ev.text) setMsgs(m => [...m, { role: 'note', parts: [{ k: 'text', text: ev.text }] }]); return }
    if (ev.type === 'error') { setBusy(false); if (ev.login) { void check(); setMsgs(m => m.filter(x => !x.login)) } setMsgs(m => [...m, { role: 'note', error: true, login: ev.login, parts: [{ k: 'text', text: ev.text }] }]); return }
    setMsgs(m => {
      const out = m.slice(), last = out[out.length - 1]
      const cur: Msg = last?.role === 'assistant' ? { ...last, parts: last.parts.slice() } : { role: 'assistant', parts: [] }
      if (last?.role === 'assistant') out[out.length - 1] = cur; else out.push(cur)
      if (ev.type === 'text') {
        const p = cur.parts[cur.parts.length - 1]
        if (p?.k === 'text') cur.parts[cur.parts.length - 1] = { k: 'text', text: p.text + ev.text }
        else if (ev.text.trim()) cur.parts.push({ k: 'text', text: ev.text })
      } else if (ev.type === 'tool') { if (ev.name.replace(/^mcp__boardlab__/, '') !== 'ask_user') cur.parts.push({ k: 'tool', id: ev.id, name: ev.name, input: ev.input }) }
      else if (ev.type === 'ask') cur.parts.push({ k: 'ask', id: ev.id, question: ev.question, options: ev.options })
      else if (ev.type === 'tool_result') cur.parts = cur.parts.map(p => p.k === 'tool' && p.id === ev.id ? { ...p, ok: ev.ok, result: ev.text } : p)
      return out
    })
  }), [check, hush])

  const claudeReady = !!status?.found && !!status.loggedIn && !!status.subscription
  const locals: (LocalModelInfo & { srv: string })[] = (status?.local ?? []).flatMap(s => s.models.map(m => ({ ...m, srv: s.name })))
  const localPick = isLocal(model) ? locals.find(m => `local:${m.server}:${m.name}` === model) : undefined
  // gewähltes lokales Modell ist weg (Server aus) → still auf Claude zurück, sonst bleibt der Chat gesperrt
  const ready = isLocal(model) ? !!localPick : claudeReady
  // „Lokal" ohne gewähltes Modell: das erste werkzeugfähige nehmen, das der Server anbietet
  useEffect(() => {
    if (mode !== 'local' || localModel || !locals.length) return
    // das stärkste werkzeugfähige Modell zuerst: gpt-oss vor Qwen3 vor dem Rest, dann nach Größe
    const rank = (x: LocalModelInfo) => (x.tools === false ? 100 : 0) + (/gpt-oss/i.test(x.name) ? 0 : /qwen3/i.test(x.name) ? 10 : 20) - (parseFloat(x.params ?? '') || (x.size ?? 0) / 1e9)
    const m = [...locals].sort((p, q) => rank(p) - rank(q))[0]
    setModel(`local:${m.server}:${m.name}`)
  }, [mode, localModel, locals.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // Vor dem Absenden wird nachgefragt (Entwurf, Anmeldung) – in der Zeit darf ein zweites Enter nicht noch einmal senden
  const once = useOnce()
  const send = useCallback((raw: string, direct = false) => once.run(async () => {
    const t = raw.trim()
    if (!t || !chatApi || busy) return
    // klingt nach einer Änderung am fertigen Entwurf → anbieten, sie dort einzuarbeiten – nur, solange dessen Projekt noch offen ist
    if (!direct && entwurfDone && chatApi.entwurfRevise && looksLikeChange(t)) {
      const s = await chatApi.entwurfState().catch(() => null)
      if (s?.revisable) { setOffer(t); setText(''); return }
      setEntwurfDone(false)
    }
    setOffer(null)
    if (!isLocal(model)) { const s = status?.loggedIn ? status : await check(); if (!s?.found || !s.loggedIn || !s.subscription) return }
    await hush.settled()
    setMsgs(m => [...m, { role: 'user', parts: [{ k: 'text', text: t }] }]); setText(''); setBusy(true)
    let ok = false, why = ''
    try { ok = await chatApi.send(context ? `(Stand in der App: ${context})\n\n${t}` : t, session.current || undefined, model || undefined) } catch (e) { why = ' ' + errText(e) }
    if (!ok) { setBusy(false); setMsgs(m => [...m, { role: 'note', error: true, parts: [{ k: 'text', text: (isLocal(model) ? 'Das lokale Modell ließ sich nicht ansprechen – läuft der Server noch?' : 'Claude Code ließ sich nicht starten.') + why }] }]) }
  }), [busy, status, check, context, model, entwurfDone, hush, once])
  const able = async () => { if (isLocal(model)) return !!localPick; const s = status?.loggedIn ? status : await check(); return !!s?.found && !!s.loggedIn && !!s.subscription }
  const toDesign = (t: string) => { setEntwurfText(t); setEntwurfOpen(true) }
  useEffect(() => {
    handle?.({
      // Lässt sich nicht senden (keine Anmeldung, kein Modell, eine Antwort läuft noch): Der Text bleibt im Eingabefeld stehen
      ask: t => { if (busy) setText(t); else void able().then(ok => { if (ok) void send(t); else setText(t) }) },
      build: async t => { if (busy) { setText(t); return 'chat' } if (await able()) { void send(t); return 'chat' } if (!chatApi?.entwurfStart) { setText(t); return 'chat' } toDesign(t); return 'entwurf' }
    })
  }) // jede Zeichnung neu: able und send kennen sonst eine alte Anmeldung
  const entwurfChoice = mode === 'local' ? (localPick ? localModel : '') : (claudeReady ? 'claude' : '')
  const revise = (t: string) => once.run(async () => {
    setOffer(null)
    const r = await chatApi!.entwurfRevise!(t, entwurfChoice).catch(e => ({ ok: false, error: errText(e) }))
    setMsgs(m => [...m, { role: 'user', parts: [{ k: 'text', text: t }] }, { role: 'note', ...(r.ok ? {} : { error: true }), parts: [{ k: 'text', text: r.ok ? 'Ich arbeite die Änderung in den Entwurf ein – Stand und Rückfragen im Entwurfsfenster.' : r.error ?? 'Ging nicht.' }] }])
    if (r.ok) setEntwurfOpen(true)
    else void chatApi!.entwurfState().then(s => setEntwurfDone(!!s?.revisable)).catch(() => {})
  })

  const login = async () => {
    try { await chatApi?.login() } catch (e) { setMsgs(m => [...m, { role: 'note', error: true, parts: [{ k: 'text', text: 'Anmelden nicht möglich: ' + errText(e) }] }]); return }
    window.clearInterval(poll.current)
    let n = 0
    poll.current = window.setInterval(async () => { const s = await check(); if (s?.loggedIn || ++n > 60) window.clearInterval(poll.current) }, 4000)
  }
  const fresh = () => { cut(); setMsgs([]); setOffer(null) }

  return (
    <section className={big ? 'assist wide' : 'assist'} data-help="assistant">
      <div className="ahead">
        <b>Assistent</b>
        <span className={ready ? 'adot ok' : 'adot'} title={ready ? (localPick ? `Lokales Modell ${localPick.name} über ${localPick.srv} – läuft offline auf diesem Rechner` : `Angemeldet mit dem Claude-Abo${status?.plan ? ` (${status.plan})` : ''} – kein API-Schlüssel`) : 'Noch nicht bereit'} />
        {chatApi && <div className="amode" role="tablist" title="Wer antwortet">
          <button role="tab" className={mode === 'claude' ? 'on' : ''} onClick={() => setMode('claude')} title="Claude über dein Abo (Programm Claude Code) – braucht Internet, am stärksten">Claude</button>
          <button role="tab" className={mode === 'local' ? 'on' : ''} onClick={() => { setMode('local'); void check() }} title="Modell auf diesem Rechner – offline, ohne Kosten">Lokal</button>
        </div>}
        <div className="atools">
        {chatApi?.entwurfStart && <button className="mini aicon" onClick={() => setEntwurfOpen(true)} title="Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten – der Assistent fragt nach, baut, bewertet und verbessert selbst" aria-label="Entwerfen">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5" /><path d="M5 6h3v4h3M8 6V4.5M11 10v1.5" /><circle cx="5" cy="6" r=".9" fill="currentColor" /><circle cx="11" cy="10" r=".9" fill="currentColor" /></svg>
        </button>}
        {chatApi?.wissenState && <button className="mini aicon" onClick={() => setWissenOpen(true)} title="Wissen des Assistenten: Grundwissen, eigene Unterlagen, Korrekturen, Anlernen" aria-label="Wissen">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"><path d="M2.5 3.2c1.8-.7 3.6-.6 5.5.6v9.4c-1.9-1.2-3.7-1.3-5.5-.6zM13.5 3.2c-1.8-.7-3.6-.6-5.5.6v9.4c1.9-1.2 3.7-1.3 5.5-.6z" /></svg>
        </button>}
        {msgs.length > 0 && <button className="mini" onClick={fresh} title="Neues Gespräch beginnen">Neu</button>}
        <button className="mini" onClick={() => setBig(!big)} title={big ? 'Wieder klein in die Leiste' : 'Groß über die Arbeitsfläche'} aria-label={big ? 'Klein' : 'Groß'}>{big ? '⤡' : '⤢'}</button>
        </div>
      </div>

      {entwurfRun && <button className="atune" onClick={() => setEntwurfOpen(true)} title="Entwurf läuft – Klick zeigt den Stand">
        <span>Entwurf · {entwurfRun.phases.find(p => p.state === 'läuft')?.title ?? 'läuft'}</span>
        <i style={{ width: `${Math.round(entwurfRun.phases.filter(p => p.state === 'fertig').length / entwurfRun.phases.length * 100)}%` }} />
      </button>}
      {learnRun && <button className="atune" onClick={() => setWissenOpen(true)} title="Anlernen läuft im Hintergrund – Klick zeigt den Stand">
        <span>Wissen anlernen {learnRun.model} · {learnRun.mode === 'dauer' && learnRun.round > 1 ? `Dauerlauf, Runde ${learnRun.round}` : `${Math.round(learnRun.done / Math.max(1, learnRun.total) * 100)} %${learnRun.eta !== null ? ` · noch ca. ${dauer(learnRun.eta)}` : ''}`}</span>
        <i style={{ width: `${Math.round(learnRun.done / Math.max(1, learnRun.total) * 100)}%` }} />
      </button>}
      {tuneRun && <button className="atune" onClick={() => setTuneOpen('local:' + tuneRun.key)} title="Einlernen läuft im Hintergrund – Klick zeigt den Stand">
        <span>Einlernen {tuneRun.model} · {Math.round(tuneRun.done / Math.max(1, tuneRun.total) * 100)} %{tuneRun.eta !== null ? ` · noch ca. ${dauer(tuneRun.eta)}` : ''}</span>
        <i style={{ width: `${Math.round(tuneRun.done / Math.max(1, tuneRun.total) * 100)}%` }} />
      </button>}

      <div className="amsgs" ref={list}>
        {onConnect && !msgs.length && <div className="hint" data-help="claude-connect">Lieber direkt in Claude oder Antigravity schreiben? <button className="link" style={{ padding: 0 }} onClick={onConnect}>KI verbinden (MCP) …</button></div>}
        {!chatApi && <div className="anote">Der Assistent läuft in der installierten BoardLab-Anwendung. Er spricht mit Claude über dein Claude-Abo (Programm „Claude Code") – ohne API-Schlüssel und ohne Abrechnung je Aufruf – oder mit einer lokalen KI auf deinem Rechner, und arbeitet direkt an deinem offenen Projekt.</div>}
        {statusErr && <div className="anote err"><b>Stand des Assistenten nicht lesbar.</b> {statusErr}<button className="wide" onClick={() => void check()}>Erneut prüfen</button></div>}
        {chatApi && status && mode === 'claude' && !claudeReady && <div className="anote">
          <b>Ohne Internet arbeiten?</b> Mit einer lokalen KI läuft der Assistent komplett auf diesem Rechner – ohne Anmeldung, ohne Kosten.
          <button className="wide" onClick={() => { setMode('local'); if (!locals.length) setSetupOpen(true) }}>{locals.length ? `Auf Lokal umschalten (${locals.length} Modelle gefunden)` : 'Lokale KI einrichten …'}</button>
        </div>}
        {chatApi && status && mode === 'claude' && !status.found && <div className="anote">
          <b>Claude Code fehlt.</b> Der Assistent nutzt dein Claude-Abo über das Programm „Claude Code". Es steckt in der Claude-Desktop-App (Reiter „Code") oder lässt sich einzeln installieren: <a href="https://claude.com/product/claude-code" target="_blank" rel="noreferrer">claude.com/product/claude-code</a>
          <button className="wide" onClick={() => void check()}>Erneut prüfen</button>
        </div>}
        {chatApi && status?.found && mode === 'claude' && !status.loggedIn && <div className="anote">
          <b>Einmal anmelden.</b> Es öffnet sich ein Fenster, das dich im Browser mit deinem Claude-Konto anmeldet (Abo, kein API-Schlüssel). Danach geht es hier von selbst weiter.
          <button className="primary wide" onClick={login}>Mit Claude-Abo anmelden</button>
          <button className="link" onClick={() => void check()}>Schon angemeldet? Erneut prüfen</button>
        </div>}
        {chatApi && status?.found && mode === 'claude' && status.loggedIn && !status.subscription && <div className="anote err">
          <b>Anmeldung über API (Abrechnung je Aufruf).</b> Claude Code ist mit „{status.method}" angemeldet. BoardLab startet so kein Gespräch, damit keine Kosten entstehen. In Claude Code abmelden und mit dem Abo neu anmelden.
          <button className="wide" onClick={login}>Mit Claude-Abo anmelden</button>
        </div>}
        {chatApi && status && mode === 'local' && !locals.length && <div className="anote">
          <b>Lokale KI einrichten</b> BoardLab prüft deinen Rechner, schlägt ein passendes Modell vor und richtet alles mit einem Klick ein (Ollama und Modell). Danach geht der Assistent auch offline.
          <button className="primary wide" onClick={() => setSetupOpen(true)}>Rechner prüfen und einrichten …</button>
          <button className="link" onClick={() => void check()}>Ollama oder LM Studio läuft schon? Erneut suchen</button>
        </div>}
        {chatApi && status && mode === 'local' && locals.length > 0 && isLocal(localModel) && !localPick && <div className="anote">
          <b>Modell nicht erreichbar.</b> {localName(localModel)} ist gerade nicht da – Server aus oder Modell gelöscht. Unten ein anderes wählen oder neu einrichten.
          <button className="wide" onClick={() => setSetupOpen(true)}>Lokale KI einrichten …</button>
        </div>}
        {localPick && !msgs.length && <div className="hint">Lokales Modell <b>{localPick.name}</b>: läuft offline auf diesem Rechner, ohne Kosten. Lokale Modelle sind langsamer und ungenauer als Claude – kurze, klare Aufträge funktionieren am besten.{localPick.tools === false ? ' Achtung: Dieses Modell kann keine Werkzeuge aufrufen, also nichts am Projekt ändern oder prüfen.' : ''}
          {localPick.tools !== false && <div className="alearn">
            {(() => { const t = tuned[localKey(localModel)]; return <button onClick={() => setTuneOpen(localModel)} title="Probiert im Hintergrund aus, wie das Modell auf diesem Rechner am besten mit den Werkzeugen arbeitet">
              <b>Arbeitsweise</b><span>{t ? `löst ${t.ok} von ${t.total} Aufgaben` : 'Werkzeuge, Einstellungen'}</span><i className={t ? 'ok' : ''}>{t ? 'eingelernt' : 'einlernen …'}</i></button> })()}
            {(() => { const l = learnedOf(wissen?.learned, localModel); return <button onClick={() => setWissenOpen(true)} title="Elektronik, Bauteile, Layout, Fertigung – Wissen nachschlagen und anlernen">
              <b>Fachwissen</b><span>{l ? `${l.ok} von ${l.total} Prüffragen sitzen` : 'Elektronik, Layout, Fertigung'}</span><i className={l ? (l.outdated ? 'new' : 'ok') : ''}>{l ? (l.outdated ? 'neu nach Update' : 'angelernt') : 'anlernen …'}</i></button> })()}
          </div>}</div>}
        {ready && !msgs.length && <div className="aideas">
          <div className="hint">Schreib, was du brauchst. Jede Änderung erscheint sofort und lässt sich mit Strg+Z zurücknehmen.</div>
          {chatApi?.entwurfStart && <button className="aentwurf" onClick={() => setEntwurfOpen(true)}><b>Neue Platine entwerfen …</b><span>vom Wunsch bis zu den Fertigungsdaten, mit Rückfragen und Selbstbewertung</span></button>}
          {IDEAS.map(t => <button key={t} onClick={() => void send(t)}>{t}</button>)}
        </div>}
        {msgs.filter(m => !(m.login && status?.found && !status.loggedIn)).map((m, i) => <div key={i} className={`amsg ${m.role}${m.error ? ' err' : ''}`}>
          {m.parts.map((p, j) => p.k === 'ask'
            ? <AskCard key={j} p={p} onAnswer={a => { chatApi?.answer(p.id, a).catch(e => setMsgs(ms => [...ms, { role: 'note', error: true, parts: [{ k: 'text', text: 'Die Antwort kam nicht an: ' + errText(e) }] }])); setMsgs(ms => ms.map(x => x === m ? { ...x, parts: x.parts.map(q => q === p ? { ...p, answer: a } : q) } : x)) }} />
            : p.k === 'text'
            ? <Rich key={j} text={p.text} />
            : <details key={j} className={`tcall ${p.ok === undefined ? 'run' : p.ok ? 'ok' : 'bad'}`}>
              <summary><i />{TOOL_LABEL[p.name] ?? p.name}<span>{toolDetail(p.input)}</span></summary>
              {p.result && <pre>{p.result.length > 1500 ? p.result.slice(0, 1500) + ' …' : p.result}</pre>}
            </details>)}
          {m.login && <button className="primary wide" onClick={login}>Mit Claude-Abo anmelden</button>}
          {m.role === 'assistant' && !busy && i === msgs.length - 1 && chatApi?.wissenCorrect && <CorrectBox
            question={[...msgs.slice(0, i)].reverse().find(x => x.role === 'user')?.parts.map(p => p.k === 'text' ? p.text : '').join(' ') ?? ''}
            answer={m.parts.map(p => p.k === 'text' ? p.text : '').join(' ')}
            onDone={(ok, msg) => setMsgs(ms => [...ms, { role: 'note', error: !ok, parts: [{ k: 'text', text: msg }] }])} />}
        </div>)}
        {offer && <div className="aask">
          <b>„{offer}" klingt nach einer Änderung am fertigen Entwurf.</b>
          <span className="hint small">Einarbeiten: Der Entwurf übernimmt die Änderung, denkt weiter mit (passende Ergänzungen mit Mehrkosten), plant neu und baut Schaltplan und Platine neu auf – mit Strg+Z zurückholbar.</span>
          <div className="aaskopts"><button className="primary" onClick={() => void revise(offer)}>In den Entwurf einarbeiten</button><button onClick={() => void send(offer, true)}>Nur im Chat beantworten</button></div>
        </div>}
        {busy && <div className="abusy"><span /><span /><span />arbeitet …</div>}
      </div>

      <div className="ainput">
        <textarea value={text} rows={big ? 3 : 2} disabled={!ready} placeholder={ready ? 'Was soll gebaut oder geprüft werden?' : chatApi ? (mode === 'local' ? 'Erst lokale KI einrichten …' : 'Erst anmelden – oder auf Lokal umschalten …') : 'Nur in der installierten App'}
          onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text) } }} />
        <div className="arow">
          {mode === 'claude'
            ? <select value={claudeModel} title="Welches Claude-Modell arbeitet (zählt zu deinem Abo)" onChange={e => setModel(e.target.value)}>{MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            : <select value={localModel} title="Lokales Modell (läuft offline auf diesem Rechner)" onFocus={() => void check()} onChange={e => { if (e.target.value === '+') setSetupOpen(true); else if (e.target.value === '#tune') setTuneOpen(localModel); else setModel(e.target.value) }}>
              {!localPick && <option value={localModel}>{localModel ? localName(localModel) + ' · nicht erreichbar' : 'kein Modell'}</option>}
              {(status?.local ?? []).filter(s => s.models.length).map(s => <optgroup key={s.id} label={s.name}>
                {s.models.map(m => <option key={m.name} value={`local:${s.id}:${m.name}`}>{m.name}{m.params ? ` · ${m.params}` : gb(m.size)}{m.tools === false ? ' · ohne Werkzeuge' : ''}</option>)}
              </optgroup>)}
              {localPick && localPick.tools !== false && <option value="#tune">{tuned[localKey(localModel)] ? 'Einlernen ansehen …' : 'Dieses Modell einlernen …'}</option>}
              <option value="+">Weiteres Modell einrichten …</option>
            </select>}
          {localPick && <span className="atag" title="Läuft auf diesem Rechner, ohne Internet und ohne Kosten">offline</span>}
          <span className="grow" />
          {busy ? <button onClick={() => void chatApi?.stop()}>Anhalten</button> : <button className="primary" disabled={!ready || !text.trim()} onClick={() => void send(text)}>Senden</button>}
        </div>
      </div>
      {entwurfOpen && <EntwurfDialog choice={entwurfChoice} wish={entwurfText} onClose={built => { setEntwurfOpen(false); setEntwurfText(''); if (built) onBuilt?.() }} />}
      {wissenOpen && <WissenDialog choice={localPick ? localModel : ''} onClose={() => { setWissenOpen(false); chatApi?.wissenState().then(setWissen).catch(() => {}) }} />}
      {tuneOpen && <TuneDialog choice={tuneOpen} onClose={() => { setTuneOpen(''); chatApi?.tuneState().then(s => setTuned(s.saved)).catch(() => {}) }} />}
      {setupOpen && <LocalSetupDialog onClose={() => setSetupOpen(false)} onReady={m => { void check().then(s => { setMode('local'); setModel(setupChoice(m, s?.local)) }) }} />}
    </section>
  )
}
