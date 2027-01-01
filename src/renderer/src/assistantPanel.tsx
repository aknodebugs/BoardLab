// Feld „Assistent": Hier verbindet der Nutzer seine KI (ChatGPT, Claude, Gemini, Copilot und andere über MCP, claudeDialog.tsx), sieht, welche
// verbunden ist und was sie gerade tut. Geschrieben wird in deren Programm. Ist auf diesem Rechner das Programm Claude Code schon mit dem Abo
// des Nutzers angemeldet, geht der Chat auch hier – kein API-Schlüssel, keine Abrechnung je Aufruf. Gearbeitet wird über die BoardLab-Werkzeuge
// direkt am offenen Projekt; jede Änderung erscheint sofort und ist ein Rückgängig-Schritt.
import { assistDot, useSeen } from './aiSeen'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { chatApi, type ChatEvent, type ChatStatus, type EntwurfProgress } from './platform'
import { later } from './later'
import { looksLikeChange } from '../../core/design/revise'
import { errText, Hush, Latest, useOnce } from './asyncGuard'
import { recall, remember } from './store'
import { stepText } from './claudeViewRules'

const WissenDialog = later('Die Wissensbasis', () => import('./wissenDialog').then(m => m.WissenDialog))
const EntwurfDialog = later('Der Entwurf', () => import('./entwurfDialog').then(m => m.EntwurfDialog))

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
interface Msg { role: 'user' | 'assistant' | 'note'; parts: Part[]; error?: boolean }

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
      onDone(true, 'Gemerkt – gilt ab jetzt bei ähnlichen Fragen, wenn der Assistent hier antwortet.'); setOpen(false); setT('')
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
  route_all: 'Alle verlegen', add_track: 'Leiterbahn', remove_tracks: 'Bahnen entfernen', add_via: 'Via', check_layout: 'Layout prüfen', design_review: 'Entwurf prüfen', review_board: 'Schrittweise prüfen', guided_review: 'Geführte Prüfung', run_checks: 'Alles prüfen', view_board: 'Platine ansehen', snapshot: 'Zwischenstand',
  add_test_point: 'Prüfpunkt', add_fiducials: 'Passermarken', tidy_silk: 'Bestückungsdruck', check_firmware: 'Firmware prüfen',
  schematic_apply: 'Schaltplan bauen', place_parts: 'Bauteile setzen', set_outline: 'Platinenumriss', add_hole: 'Befestigungslöcher', set_net_rules: 'Netzregeln', reroute_nets: 'Netze neu verlegen',
  tool_help: 'Hilfe zum Werkzeug', enclosure: 'Gehäuse', easyeda_project: 'EasyEDA-Projekt', easyeda_schematic: 'Schaltplan in EasyEDA', easyeda_board: 'Platine in EasyEDA', easyeda_check: 'Mit EasyEDA prüfen', easyeda_push: 'Nach EasyEDA übertragen', run_drc: 'Regelprüfung', get_rules: 'Regeln lesen', set_rules: 'Regeln ändern', set_net_class: 'Netzklasse',
  net_overview: 'Netzübersicht', set_net_color: 'Netzfarbe',
  calc_trace: 'Leiterbahn rechnen', calc_impedance: 'Impedanz rechnen', calc_clearance: 'Abstand rechnen', calc_resistors: 'Widerstände rechnen', set_stackup: 'Lagenaufbau', set_diff_pair: 'Differenzpaar', set_net_current: 'Strom am Netz', set_net_voltage: 'Spannung am Netz',
  sim_run: 'Schaltung simulieren', sim_montecarlo: 'Toleranz-Streuung', sim_faults: 'Fehleranalyse', sim_spice: 'SPICE-Netzliste', sim_analyze: 'Schaltung untersuchen',
  accept_warning: 'Warnung freigeben', bringup_checklist: 'Inbetriebnahme', check_fab_package: 'Fertigungspaket prüfen', connector_check: 'Stecker prüfen', datasheet_import: 'Datenblatt einlesen', datasheets: 'Datenblätter', datasheet_list: 'Datenblätter ansehen', datasheet_search: 'Im Datenblatt suchen',
  design_status: 'Stand des Entwurfs', hot_loop: 'Schaltschleife rechnen', list_checks: 'Prüfungen ansehen', price_compare: 'Preise vergleichen', set_check: 'Prüfung eintragen', thermal_compare: 'Wärme vergleichen'
}
/** Was ein verbundenes Programm gerade tut, in Worten */
export const doingOf = (m: { tool: string; step: string }) => m.step.startsWith('EasyEDA ') ? stepText(m.step) : (TOOL_LABEL[m.tool] ?? m.tool) + (m.step ? ' – ' + stepText(m.step) : '')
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
/** Gemerkte Auswahl; was es nicht (mehr) gibt, etwa ein lokales Modell aus einer Fassung bis 0.24, heißt Standard */
export const knownModel = (m: string | null | undefined): string => MODELS.some(([v]) => v === m) ? m! : ''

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
  const [model, setModelRaw] = useState(() => knownModel(recall('boardlab:chatModel')))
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
  // Gespräch beenden: Bis das alte wirklich zu Ende ist, zählen seine Ereignisse nicht mehr – sein letztes brächte sonst die
  // alte Sitzung zurück, und die nächste Frage liefe im alten Gespräch weiter
  const hush = useRef(new Hush()).current
  const cut = () => { hush.cut(() => chatApi?.stop()); session.current = ''; setBusy(false) }
  const swap = () => { cut(); if (busy) setMsgs(m => [...m, { role: 'note', parts: [{ k: 'text', text: 'Modell gewechselt – die laufende Antwort ist angehalten.' }] }]) }
  const setModel = (v: string) => { if (v !== model) swap(); setModelRaw(v); remember('boardlab:chatModel', v) }
  const session = useRef('')
  const list = useRef<HTMLDivElement>(null)

  const check = useCallback(async () => { if (!chatApi) return null; try { const s = await chatApi.status(); setStatus(s); setStatusErr(''); return s } catch (e) { setStatusErr(errText(e)); return null } }, [])
  const [statusErr, setStatusErr] = useState('')
  useEffect(() => { void check() }, [check])
  useEffect(() => { const el = list.current; if (el) el.scrollTop = msgs.length ? el.scrollHeight : 0 }, [msgs, busy])

  // Ereignisse aus dem laufenden Gespräch
  useEffect(() => chatApi?.onEvent((ev: ChatEvent) => {
    if (hush.on) return
    if (ev.type === 'start') { session.current = ev.session; return }
    if (ev.type === 'done') { if (ev.session) session.current = ev.session; setBusy(false); if (!ev.ok && ev.text) setMsgs(m => [...m, { role: 'note', parts: [{ k: 'text', text: ev.text }] }]); return }
    if (ev.type === 'error') { setBusy(false); if (ev.login) void check(); setMsgs(m => [...m, { role: 'note', error: true, parts: [{ k: 'text', text: ev.text }] }]); return }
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

  /** Claude Code ist auf diesem Rechner schon mit dem Abo angemeldet: Dann geht der Chat auch hier */
  const ready = !!status?.found && !!status.loggedIn && !!status.subscription
  // Claude Code meldet sich außerhalb an; nach der Rückkehr ins Fenster nachsehen, höchstens alle 20 s
  useEffect(() => {
    if (ready) return
    let last = 0; const look = () => { if (Date.now() - last > 20_000) { last = Date.now(); void check() } }
    window.addEventListener('focus', look); return () => window.removeEventListener('focus', look)
  }, [ready, check])
  /** gerade über MCP verbundene Programme; zuerst das, das arbeitet, dann das zuletzt gemeldete */
  const mates = Object.values(useSeen()).filter(s => s.on).sort((x, y) => Number(!!y.work) - Number(!!x.work) || y.at - x.at), mate = mates[0]
  const others = mates.length > 1 ? `Auch verbunden: ${mates.slice(1).map(s => s.name).join(', ')}.` : ''
  const dot = assistDot({ ready, mate: mate?.name, how: `Angemeldet mit dem Claude-Abo${status?.plan ? ` (${status.plan})` : ''} – kein API-Schlüssel` })
  // Vor dem Absenden wird nachgefragt (Entwurf, Anmeldung) – in der Zeit darf ein zweites Enter nicht noch einmal senden
  const once = useOnce()
  const able = async () => { const s = status?.loggedIn ? status : await check(); return !!s?.found && !!s.loggedIn && !!s.subscription }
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
    // Lässt sich nichts senden, kommt der Text zurück ins Eingabefeld, vor das, was dort inzwischen steht
    const back = () => setText(x => !x.trim() || x.trim() === t ? t : `${t}\n${x}`)
    if (!await able()) { back(); return }
    await hush.settled()
    setMsgs(m => [...m, { role: 'user', parts: [{ k: 'text', text: t }] }]); setText(''); setBusy(true)
    let ok = false, why = ''
    try { ok = await chatApi.send(context ? `(Stand in der App: ${context})\n\n${t}` : t, session.current || undefined, model || undefined) } catch (e) { why = ' ' + errText(e) }
    if (!ok) { setBusy(false); setMsgs(m => [...m, { role: 'note', error: true, parts: [{ k: 'text', text: 'Claude Code ließ sich nicht starten.' + why }] }]) }
  }), [busy, status, check, context, model, entwurfDone, hush, once])
  const toDesign = (t: string) => { setEntwurfText(t); setEntwurfOpen(true) }
  useEffect(() => {
    handle?.({
      // Lässt sich nicht senden (keine Anmeldung, eine Antwort läuft noch): Der Text bleibt im Eingabefeld stehen
      ask: t => { if (busy) setText(t); else void able().then(ok => { if (ok) void send(t); else setText(t) }) },
      build: async t => { if (busy) { setText(t); return 'chat' } if (await able()) { void send(t); return 'chat' } if (!chatApi?.entwurfStart) { setText(t); return 'chat' } toDesign(t); return 'entwurf' }
    })
  }) // jede Zeichnung neu: able und send kennen sonst eine alte Anmeldung
  const entwurfChoice = ready ? 'claude' : ''
  const revise = (t: string) => once.run(async () => {
    setOffer(null)
    const r = await chatApi!.entwurfRevise!(t, entwurfChoice).catch(e => ({ ok: false, error: errText(e) }))
    setMsgs(m => [...m, { role: 'user', parts: [{ k: 'text', text: t }] }, { role: 'note', ...(r.ok ? {} : { error: true }), parts: [{ k: 'text', text: r.ok ? 'Ich arbeite die Änderung in den Entwurf ein – Stand und Rückfragen im Entwurfsfenster.' : r.error ?? 'Ging nicht.' }] }])
    if (r.ok) setEntwurfOpen(true)
    else void chatApi!.entwurfState().then(s => setEntwurfDone(!!s?.revisable)).catch(() => {})
  })

  const fresh = () => { cut(); setMsgs([]); setOffer(null) }

  // Solange nichts gesendet werden kann: genau ein nächster Schritt, immer ohne Rollen zu sehen. Erklärungen stehen nur da, wo Platz ist (.amore), sonst im Tooltip
  const step = (title: string, more: string, main?: ReactNode, o: { err?: boolean; text?: string } = {}) => <div className={'asetup' + (o.err ? ' err' : '') + (main ? '' : ' solo')} title={[o.text, more].filter(Boolean).join(' ') || undefined} role={o.err ? 'alert' : 'status'}>
    <b>{title}</b>{o.text && <p>{o.text}</p>}{more && <p className="amore">{more}</p>}{main}
    {text.trim() && <p>Dein Text ist gemerkt und steht danach im Eingabefeld.</p>}
    {chatApi && onConnect && (!status || !!mate || !!statusErr) && <div className="alinks"><button className="link" data-help="claude-connect" onClick={onConnect} title="ChatGPT, Claude, Gemini, Copilot oder ein anderes Programm verbinden">KI verbinden (MCP) …</button></div>}
  </div>
  const card = !chatApi ? step('Nur in der installierten App', 'Der Assistent arbeitet direkt an deinem offenen Projekt, über ein KI-Programm, das du mit BoardLab verbindest. Ohne API-Schlüssel und ohne Abrechnung je Aufruf.')
    : statusErr ? step('Stand des Assistenten nicht lesbar', '', <button className="primary wide" onClick={() => void check()}>Erneut prüfen</button>, { err: true, text: statusErr })
    : ready ? null
    : mate ? step(`Verbunden mit ${mate.name}`, others, undefined, { text: mate.work ? `Arbeitet gerade: ${doingOf(mate.work)}` : 'Schreib dort, was du brauchst. BoardLab arbeitet hier sichtbar mit.' })
    : !status ? step('Wird geprüft …', '')
    : step('Deine KI verbinden', 'ChatGPT, Claude, Gemini, Copilot und andere: Einmal verbinden, dann schreibst du dort und BoardLab arbeitet hier sichtbar mit. Schon verbunden? Schreib einfach dort.', onConnect && <button className="primary wide" data-help="claude-connect" onClick={onConnect}>KI verbinden (MCP) …</button>)

  return (
    <section className={big ? 'assist wide' : 'assist'} data-help="assistant">
      <div className="ahead">
        <b>Assistent</b>
        <span className={dot.on ? 'adot ok' : 'adot'} title={dot.text} />
        <div className="atools">
        {chatApi?.entwurfStart && <button className="mini aicon" onClick={() => setEntwurfOpen(true)} title="Neue Platine entwerfen: vom Wunsch bis zu den Fertigungsdaten – der Assistent fragt nach, baut, bewertet und verbessert selbst" aria-label="Entwerfen">
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" strokeLinecap="round"><rect x="2.5" y="2.5" width="11" height="11" rx="1.5" /><path d="M5 6h3v4h3M8 6V4.5M11 10v1.5" /><circle cx="5" cy="6" r=".9" fill="currentColor" /><circle cx="11" cy="10" r=".9" fill="currentColor" /></svg>
        </button>}
        {ready && chatApi?.wissenState && <button className="mini aicon" onClick={() => setWissenOpen(true)} title="Wissen des Assistenten: Grundwissen, eigene Unterlagen, Korrekturen" aria-label="Wissen">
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
      {card}
      {ready && mate && <div className="hint amate" role="status" title={`${mate.name} ist verbunden${mate.work ? ` und arbeitet: ${doingOf(mate.work)}` : ''}. ${others}`}><b>{mate.name}</b>{mate.work ? `: ${doingOf(mate.work)}` : ' ist verbunden'}</div>}
      <div className="amsgs" ref={list}>
        {ready && !msgs.length && <div className="aideas">
          {chatApi?.entwurfStart && <button className="aentwurf" onClick={() => setEntwurfOpen(true)}><b>Neue Platine entwerfen …</b><span>vom Wunsch bis zu den Fertigungsdaten, mit Rückfragen und Selbstbewertung</span></button>}
          {IDEAS.map(t => <button key={t} onClick={() => void send(t)}>{t}</button>)}
          <div className="hint">Jede Änderung erscheint sofort und lässt sich mit Strg+Z zurücknehmen.</div>
        </div>}
        {ready && onConnect && !msgs.length && <div className="hint" data-help="claude-connect">Lieber in einem anderen KI-Programm schreiben? <button className="link" style={{ padding: 0 }} onClick={onConnect}>KI verbinden (MCP) …</button></div>}
        {msgs.map((m, i) => <div key={i} className={`amsg ${m.role}${m.error ? ' err' : ''}`}>
          {m.parts.map((p, j) => p.k === 'ask'
            ? <AskCard key={j} p={p} onAnswer={a => { chatApi?.answer(p.id, a).catch(e => setMsgs(ms => [...ms, { role: 'note', error: true, parts: [{ k: 'text', text: 'Die Antwort kam nicht an: ' + errText(e) }] }])); setMsgs(ms => ms.map(x => x === m ? { ...x, parts: x.parts.map(q => q === p ? { ...p, answer: a } : q) } : x)) }} />
            : p.k === 'text'
            ? <Rich key={j} text={p.text} />
            : <details key={j} className={`tcall ${p.ok === undefined ? 'run' : p.ok ? 'ok' : 'bad'}`}>
              <summary><i />{TOOL_LABEL[p.name] ?? p.name}<span>{toolDetail(p.input)}</span></summary>
              {p.result && <pre>{p.result.length > 1500 ? p.result.slice(0, 1500) + ' …' : p.result}</pre>}
            </details>)}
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

      {chatApi && (ready || busy) && <div className="ainput">
        <div className="arow">
          <textarea value={text} rows={big ? 3 : 1} placeholder={busy ? 'Nachricht …' : 'Auftrag oder Frage …'} aria-label="Auftrag oder Frage"
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text) } }} />
          {busy ? <button onClick={() => void chatApi?.stop()}>Anhalten</button> : <button className="primary" disabled={!text.trim()} onClick={() => void send(text)}>Senden</button>}
        </div>
        {ready && <div className="awho"><select value={model} title="Welches Claude-Modell hier antwortet (zählt zu deinem Abo)" aria-label="Claude-Modell" onChange={e => setModel(e.target.value)}>{MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>}
      </div>}
      {entwurfOpen && <EntwurfDialog choice={entwurfChoice} wish={entwurfText} onClose={built => { setEntwurfOpen(false); setEntwurfText(''); if (built) onBuilt?.() }} />}
      {wissenOpen && <WissenDialog onClose={() => setWissenOpen(false)} />}
    </section>
  )
}
