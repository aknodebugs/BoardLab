// Live zusehen, während Claude in der Claude-App oder in Claude Code mit den BoardLab-Werkzeugen arbeitet. Claude hat eine eigene
// Kopie; dieses Fenster zeigt sie nur, gibt aber Hinweise, Pause und Anhalten zurück. Wer hier selbst etwas ändert, folgt nicht mehr – sonst ginge seine Änderung verloren.
// Hat der Nutzer zugestimmt (oder war das Fenster leer), arbeitet Claude stattdessen am Projekt dieses Fensters: Die Leiste fragt und zeigt den Schritt.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { loadProject } from '../../core/edit/project'
import type { Board } from '../../core/model'
import type { LiveMeta, LiveNote } from '../../net/liveView'
import { TOOL_LABEL } from './assistantPanel'
import { aiName, nameAi } from './aiName'
import { claudeApi } from './claudeDialog'
import { usePicked } from './picked'
import { viewApi } from './platform'
import { recall, remember } from './store'
import { STAGE_NAMES, stageNow, stepFor, stepText } from './claudeViewRules'
import './claudeView.css'

export interface ClaudeView { /** Kennung des offenen Projekts, für Hinweise dazu */ doc: () => string; list: LiveMeta[]; at: LiveMeta | null; offer: LiveMeta | null; follow: (id: number) => void; stop: () => void; /** der Nutzer hat selbst weitergemacht */ left: () => void; /** etwas anderes ist offen, bevor der erste Stand kam */ opened: () => void; hide: (id: number) => void; /** Claude bittet um Mitarbeit */ ask: LiveMeta | null; /** Claude arbeitet am offenen Projekt mit */ mate: LiveMeta | null; /** die gezeigte Sitzung arbeitet ab jetzt hier mit: ohne Meldung aufhören zu folgen */ joined: () => void }

const painted = () => new Promise<void>(r => { const t = window.setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(() => { window.clearTimeout(t); r() })) })

/**
 * free: nichts ist offen – dann beginnt das Zusehen von selbst. show: neuen Stand zeigen (fresh = anderes Projekt oder der erste);
 * false = der Nutzer hat inzwischen selbst etwas geändert. ended: nicht mehr verbunden (gone = Claude hat beendet), saved = Datei des letzten Stands.
 */
export function useClaudeView(o: { doc: () => string; free: boolean; /** was gerade offen ist: Ändert es sich zwischen „folgen" und dem ersten Stand, gehört das Fenster dem Nutzer */ mark: () => unknown; show: (b: Board, fresh: boolean) => boolean; ended: (why: 'gone' | 'edited' | 'stop' | 'error', saved: string, who: string) => void; /** gemeinsame Arbeit vorbei */ parted: (who: string, why: 'gone' | 'stop') => void }): ClaudeView {
  const [list, setList] = useState<LiveMeta[]>([]), [id, setId] = useState(0), [hidden, setHidden] = useState<number[]>([])
  const cb = useRef(o); cb.current = o
  const now = useRef<{ id: number; doc: number; saved: string; who: string; mark?: unknown }>({ id: 0, doc: -1, saved: '', who: 'Claude' })
  /** Sitzungen, denen der Nutzer nicht mehr folgt: weiter anbieten, aber nie wieder von selbst */
  const declined = useRef(new Set<number>())
  const joined = useCallback(() => { if (!now.current.id) return; now.current = { id: 0, doc: -1, saved: '', who: 'Claude' }; setId(0); void viewApi?.follow(0) }, [])
  const mates = useRef(new Map<number, string>())
  const end = useCallback((why: 'gone' | 'edited' | 'stop' | 'error') => {
    const was = now.current; if (!was.id) return
    now.current = { id: 0, doc: -1, saved: '', who: 'Claude' }; setId(0); declined.current.add(was.id)
    if (why !== 'gone') void viewApi?.follow(0)
    cb.current.ended(why, was.saved, was.who)
  }, [])
  useEffect(() => {
    if (!viewApi) return
    const take = (l: LiveMeta[]) => {
      setList(l)
      for (const [i, w] of mates.current) { const m = l.find(x => x.id === i); if (m?.joint !== 'ja') { mates.current.delete(i); if (!m || m.joint === 'nein') cb.current.parted(w, m ? 'stop' : 'gone') } }
      for (const m of l) if (m.joint === 'ja' && !m.swap) mates.current.set(m.id, who(m))
      const m = l.find(x => x.id === now.current.id); if (m) { now.current.saved = m.saved; now.current.who = who(m) } else if (now.current.id) end('gone') }
    const offList = viewApi.onList(take), offBoard = viewApi.onBoard(async f => {
      if (f.id !== now.current.id) return
      let b: Board
      try { b = loadProject(f.text) } catch (e) { console.error('Live-Ansicht:', e); end('error'); return }
      // Noch nichts gezeigt, und der Nutzer hat inzwischen selbst etwas geöffnet: Das wird nicht ersetzt
      if (now.current.doc === -1 && cb.current.mark() !== now.current.mark) { end('edited'); return }
      if (!cb.current.show(b, f.doc !== now.current.doc)) { end('edited'); return }
      now.current.doc = f.doc
      await painted()
      // inzwischen einer anderen Sitzung gefolgt: Deren Bild ist noch nicht gezeichnet
      if (f.id === now.current.id) viewApi!.done(f.id)
    })
    viewApi.list().then(take).catch(e => console.error('Live-Ansicht:', e))
    return () => { offList(); offBoard() }
  }, [end])
  const follow = useCallback((n: number) => { now.current = { id: n, doc: -1, saved: '', who: 'Claude', mark: cb.current.mark() }; setId(n); setHidden(h => h.filter(x => x !== n)); void viewApi?.follow(n) }, [])
  const withBoard = list.filter(m => m.name && !m.away && m.joint !== 'ja' && m.joint !== 'frage' && !hidden.includes(m.id)).sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at)
  // boardlab-…: die eigene Verbindungsprüfung
  const last = list.filter(m => !/^boardlab-/.test(m.who)).reduce<LiveMeta | null>((a, m) => !a || m.at > a.at ? m : a, null); if (last) helper = who(last)
  const at = list.find(m => m.id === id) ?? null, offer = at ? null : withBoard[0] ?? null
  const ask = list.find(m => m.joint === 'frage' && !m.away) ?? null, mate = list.filter(m => m.joint === 'ja' && !m.swap).sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at)[0] ?? null
  // Nichts offen und Claude arbeitet gerade: von selbst zusehen. Kurz warten – beim Start kann noch eine Datei aufgehen.
  const auto = o.free && offer && !declined.current.has(offer.id) && (offer.running || Date.now() - offer.at < 60_000) ? offer.id : 0
  useEffect(() => { if (!auto) return; const t = window.setTimeout(() => { if (cb.current.free) follow(auto) }, 700); return () => window.clearTimeout(t) }, [auto, follow])
  return { doc: () => cb.current.doc(), ask, mate, joined, list, at, offer, follow, stop: () => end('stop'), left: () => end('edited'), opened: () => { const n = now.current; if (n.id && n.doc === -1 && cb.current.mark() !== n.mark) end('edited') }, hide: n => setHidden(h => [...h, n]) }
}

export { stepFor }
/** Wer zuletzt verbunden war. Die Texte sind für Claude geschrieben; arbeitet Antigravity oder ein anderes Programm, setzt say dessen Namen ein */
let helper = 'Claude'
export const say = (text: string) => nameAi(text, helper)

const who = (m: LiveMeta) => aiName(m.who)

/** Hinweis an Claude schreiben; was in Layout oder Schaltplan ausgewählt ist, geht mit */
function NoteField({ m, doc, idle }: { m: LiveMeta; idle: boolean; /** gemeinsame Arbeit: Kennung des offenen Projekts; ohne: der gezeigte Stand von Claude */ doc?: () => string }) {
  const [text, setText] = useState(''), [sent, setSent] = useState(0), pick = usePicked()
  // „gelesen" noch einen Moment stehen lassen, nachdem Claude den letzten Hinweis abgeholt hat
  const [read, setRead] = useState(false), was = useRef(m.waiting)
  useEffect(() => { if (was.current && !m.waiting && !m.away) setRead(true); was.current = m.waiting; if (m.waiting) setRead(false) }, [m.waiting, m.away])
  useEffect(() => { if (!read) return; const t = window.setTimeout(() => setRead(false), 6000); return () => window.clearTimeout(t) }, [read])
  const about = [...pick.refs, ...pick.nets], label = about.length ? `zu ${about.slice(0, 2).join(', ')}${about.length > 2 ? ` und ${about.length - 2} weiteren` : ''}` : ''
  const send = () => {
    if (!text.trim()) return
    const note: LiveNote = { id: `${Date.now().toString(36)}-${sent}`, text: text.trim(), ...(pick.refs.length ? { refs: pick.refs } : {}), ...(pick.nets.length ? { nets: pick.nets } : {}) }
    // Nicht angenommen (inzwischen ist ein anderes Projekt offen): Der Text bleibt stehen
    void viewApi?.send(m.id, { t: 'note', note, ...(doc ? { doc: doc() } : {}) }).then(ok => { if (ok || m.away) setText('') }); setSent(n => n + 1)
  }
  return <form className="note" onSubmit={e => { e.preventDefault(); send() }}>
    <input value={text} maxLength={2000} aria-label={`Hinweis an ${who(m)}`} placeholder={label ? `Hinweis ${label} …` : `Hinweis an ${who(m)} …`} onChange={e => setText(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
      title={say('Claude liest den Hinweis vor dem nächsten Schritt. Ausgewählte Bauteile und Netze gehen mit.')} />
    {text.trim() ? <button type="submit" className="primary">Senden</button> : m.waiting ? <span className="sent">{m.waiting === 1 ? `Hinweis ${idle ? 'wartet' : 'unterwegs'}` : `${m.waiting} Hinweise ${idle ? 'warten' : 'unterwegs'}`}</span> : read ? <span className="sent ok">gelesen</span> : null}
  </form>
}

/** Zehn Stufen des Entwurfs: fertige mit Haken, die laufende hervorgehoben */
function Stages({ m }: { m: LiveMeta }) {
  const now = stageNow(m); if (!now) return null
  return <ol className="cstages" aria-label="Stufen des Entwurfs" data-help="claude-live">{STAGE_NAMES.map((n, i) => { const s = i + 1 < now ? 'done' : i + 1 === now ? 'now' : 'next'
    return <li key={n} className={s} aria-current={s === 'now' ? 'step' : undefined} title={`Stufe ${i + 1} von 10: ${n}${s === 'done' ? ', fertig' : s === 'now' ? m.running ? ', läuft' : ', ist als Nächstes dran' : ''}`}><i aria-hidden="true">{s === 'done' ? '✓' : i + 1}</i><span>{n}</span></li> })}</ol>
}

/** Mehrere Gespräche zugleich: Die Leiste sagt, welches fragt */
const names = (list: LiveMeta[], m: LiveMeta) => { const same = list.filter(x => who(x) === who(m)).sort((a, b) => a.id - b.id); return same.length > 1 ? `${who(m)} (Gespräch ${same.indexOf(m) + 1} von ${same.length})` : who(m) }
/** So lange nimmt jede neue Frage noch keinen Klick an: Sie kann unter der Maus erscheinen oder an die Stelle einer anderen treten */
const CLICK_MS = 1200
function AskButtons({ yes, own, children }: { yes: (on: 'ja' | 'nein') => void; own: string; children: (buttons: ReactNode) => JSX.Element }) {
  const [off, setOff] = useState(true)
  useEffect(() => { if (!off) return; const t = window.setTimeout(() => setOff(false), CLICK_MS); return () => window.clearTimeout(t) }, [off])
  const answer = (on: 'ja' | 'nein') => { if (off) return; setOff(true); yes(on) }
  return children(<><button className="primary" disabled={off} onClick={() => answer('ja')}>Erlauben</button><button disabled={off} onClick={() => answer('nein')} title={own || say('Das offene Projekt bleibt, Claude arbeitet daran weiter mit.')}>{own ? 'Eigene Kopie' : 'Projekt behalten'}</button></>)
}

const doingOf = (m: LiveMeta) => m.step.startsWith('EasyEDA ') ? stepText(m.step) : (TOOL_LABEL[m.tool] ?? m.tool) + (m.step ? ' – ' + stepText(m.step) : '')
/** Schon einige Sekunden nichts mehr von Claude: Es hat seine Antwort fertig, von selbst kommt nichts */
function useIdle(m: LiveMeta | null): boolean {
  const [, tick] = useState(0), rest = m && !m.running && !m.away ? m.at + 8000 - Date.now() : 0
  useEffect(() => { if (rest <= 0) return; const t = window.setTimeout(() => tick(n => n + 1), rest + 50); return () => window.clearTimeout(t) })
  return !!m && !m.running && !m.away && rest <= 0
}
/** Sitzung zu Ende: bleibt stehen, bis gespeichert oder weggeklickt ist */
export interface ClaudeEnd { name: string; saved: string; who: string }
export function ClaudeStrip({ v, onFollow, end, onEnd, onSave, raw, open }: { /** Name des offenen Projekts, '' = keins */ open: string; /** das Fenster zeigt gerade einen Zwischenstand */ raw?: boolean; v: ClaudeView; onFollow: (id: number) => void; end: ClaudeEnd | null; onEnd: () => void; onSave: () => void }) {
  const idle = useIdle(v.at ?? v.mate)
  if (v.ask) {
    const q = v.ask, w = names(v.list, q), yes = (on: 'ja' | 'nein') => void viewApi?.send(q.id, { t: 'join', on, n: q.ask.n }), fresh = q.ask.swap, name = q.ask.name ? `„${q.ask.name}“` : 'diesem Fenster'
    const text = q.ask.kept ? `Auf der Startseite wartet nicht gespeicherte Arbeit („${q.ask.kept}“). Sie bleibt erhalten und lässt sich dort später zurückholen.` : fresh ? q.ask.name ? `${name} wird dabei ersetzt; mit Strg+Z kommt es zurück.${q.ask.held ? '' : ` Lesen oder ändern darf ${w} es damit nicht.`}` : 'Das neue Projekt erscheint dann hier.' : `${w} kann es dann lesen, ändern und in seine Datei speichern. Änderungen nimmst du mit Strg+Z zurück, die Datei davor hebt BoardLab auf.`
    return <AskButtons key={`${q.id}|${q.ask.n}|${q.ask.tool}|${q.ask.name}`} yes={yes} own={q.ask.held ? '' : `Hier ändert sich nichts. ${w} arbeitet an einer eigenen Kopie.`}>{buttons => <><div className={'claudestrip asks' + (q.ask.held || v.at || v.offer || v.mate ? '' : ' over')} role="alert" data-help="claude-live">
      <i aria-hidden="true" />
      <b>{fresh ? `${w} möchte hier ${/^(new_project|build_design)$/.test(q.ask.tool) ? 'ein neues Projekt anlegen' : 'ein anderes Projekt öffnen'}` : `${w} möchte an ${name} mitarbeiten`}</b>
      <span className="what" title={text}>{text}</span>
      {buttons}
    </div>{q.ask.held && <Stages m={q} />}</>}</AskButtons>
  }
  const once = !v.at && !v.mate ? v.list.find(m => m.joint === 'ja' && m.swap && !m.away) : undefined
  if (once) return <div className="claudestrip" role="status" data-help="claude-live">
    <i aria-hidden="true" />
    <b>{once.running ? `${names(v.list, once)} baut ein anderes Projekt` : `${names(v.list, once)} darf hier einmal ein anderes Projekt öffnen`}</b>
    <span className="what">{once.running ? `${doingOf(once)}. Es erscheint hier, sobald es fertig ist.` : say('Das offene Projekt liest und ändert Claude damit nicht.')}</span>
    <button onClick={() => void viewApi?.send(once.id, { t: 'join', on: 'nein' })}>Doch nicht</button>
  </div>
  const mate = !v.at ? v.mate : null, m = v.at ?? mate ?? v.offer
  if (!v.at && !mate && end) return <div className="claudestrip" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>{end.who} hat die Arbeit an „{end.name}“ beendet</b>
    <span className="what" title={end.saved}>{end.saved ? `Gespeichert in ${end.saved}` : 'Der letzte Stand ist hier offen und noch nicht gespeichert.'}</span>
    {!end.saved && <button className="primary" onClick={onSave}>Stand speichern</button>}
    <button className="ghost" aria-label="Meldung schließen" title="Meldung schließen" onClick={onEnd}>×</button>
  </div>
  if (!m) return null
  const doing = m.running && m.tool === 'ask_user' ? `wartet auf deine Antwort im Gespräch mit ${who(m)}` : m.running ? doingOf(m) : '', hold = (on: '' | 'pause' | 'stop') => void viewApi?.send(m.id, { t: 'hold', on })
  if (mate?.away) return <div className="claudestrip away" role="status" data-help="claude-live">
    <i aria-hidden="true" />
    <b>{who(mate)} ist gerade nicht verbunden</b>
    <span className="what">Dein Projekt ist hier, du kannst weiterarbeiten. Meldet sich {who(mate)} wieder, geht es gemeinsam weiter.</span>
  </div>
  if (v.at && m.away) return <div className="claudestrip away" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>Verbindung unterbrochen</b>
    <span className="what">BoardLab startet bei {who(m)} neu, zum Beispiel nach einem Update. Danach geht es hier von selbst weiter.</span>
    <button onClick={onSave}>Stand speichern</button>
    <button onClick={v.stop}>Nicht mehr folgen</button>
  </div>
  // Nach „Eigene Kopie" oder „Mitarbeit beenden" heißt Claudes Kopie oft wie das offene Projekt; gemeint ist sie, nicht deins
  const sole = !v.at && !mate && (m.joint === 'nein' || !!open && open === m.name)
  const what = raw && mate && !m.hold ? `Zwischenstand – ${doing}` : m.big && !m.hold ? `${doing ? doing + ' – ' : ''}Die Platine ist zu groß zum Mitverfolgen, hier steht ein älterer Stand.` : m.hold ? m.hold === 'stop' ? say('Angehalten: Claude ändert nichts, bis du fortsetzt.') : m.running ? doing + ' – danach Pause' : say('Pausiert: Claude wartet mit dem nächsten Schritt.') : doing || (v.at || mate ? idle ? `${who(m)} ist gerade nicht am Zug. Schreib dort im Chat weiter, dann ${m.waiting ? 'wird dein Hinweis gelesen' : 'geht es weiter'}.` : 'wartet auf den nächsten Schritt' : sole ? 'Dein Projekt ändert sich nicht.' : `${m.parts} Bauteile`)
  return <><div className={'claudestrip' + (m.running ? ' busy' : '') + (m.hold ? ' held' : '')} data-help="claude-live">
    <i aria-hidden="true" />
    <b>{mate ? `${names(v.list, m)} arbeitet hier mit` : v.at ? `Live bei ${who(m)}` : sole ? open === m.name ? `${who(m)} arbeitet an einer eigenen Kopie von „${m.name}“` : `${who(m)} arbeitet für sich an „${m.name}“` : `${who(m)} arbeitet an „${m.name}“`}</b>
    {m.round && <span className="tally" title={`Runde ${m.round.n} im Wechsel mit EasyEDA`}><b>Runde {m.round.n}</b>{m.round.n > 1 && <><em className="good">behoben {m.round.fixed}</em><em className={m.round.fresh ? 'bad' : ''}>neu {m.round.fresh}</em></>}<em>offen {m.round.open}</em></span>}
    <span className="what" title={what}>{what}</span>
    {(v.at || mate) && <NoteField key={m.id} m={m} idle={idle} {...(mate ? { doc: v.doc } : {})} />}
    {m.hold ? <button className="primary" onClick={() => hold('')}>Fortsetzen</button> : (v.at || mate) && <>
      <button onClick={() => hold('pause')} title="Der laufende Schritt wird noch fertig, der nächste wartet, bis du fortsetzt.">Pause</button>
      <button className="halt" onClick={() => hold('stop')} title="Bricht den laufenden Schritt sofort ab. Die Platine steht danach wie vor diesem Schritt.">Anhalten</button></>}
    {mate ? <button onClick={() => void viewApi?.send(m.id, { t: 'join', on: 'nein' })} title={`${who(m)} ändert hier dann nichts mehr und arbeitet an einer eigenen Kopie weiter. Dein Projekt bleibt, wie es ist.`}>Mitarbeit beenden</button>
      : v.at ? <button onClick={v.stop} title={say('Der gezeigte Stand bleibt offen und gehört dann dir. Claude arbeitet an einer eigenen Kopie weiter.')}>Nicht mehr folgen</button>
      : <><button className="primary" onClick={() => onFollow(m.id)}>Live ansehen</button><button className="ghost" aria-label="Hinweis ausblenden" title="Hinweis ausblenden" onClick={() => v.hide(m.id)}>×</button></>}
  </div>{(v.at || mate) && <Stages m={m} />}</>
}

const ASKED = 'boardlab:claude-haltbar'
/** Einmalige Frage: Claude ist eingetragen, verliert die Verbindung aber bei jedem Update. Geändert wird erst im Dialog, nach einem Klick. */
export function useWeakLink(open: boolean): { show: boolean; /** Claude findet BoardLab gar nicht mehr */ broken: boolean; later: () => void } {
  const [weak, setWeak] = useState(false), [broken, setBroken] = useState(false)
  useEffect(() => { if (!claudeApi || open) return; let on = true; void claudeApi.status().then(s => { const is = (x: string) => [s.desktop, s.code, s.antigravity].some(c => c?.state === x); if (on) { setBroken(is('broken')); setWeak(is('weak') && !recall(ASKED)) } }, () => undefined); return () => { on = false } }, [open])
  return { show: (weak || broken) && !open, broken, later: () => { if (broken) setBroken(false); else { remember(ASKED, '1'); setWeak(false) } } }
}
export function WeakLink({ broken, onOpen, onLater }: { broken: boolean; onOpen: () => void; onLater: () => void }) {
  return <div className="claudestrip" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>{broken ? 'Deine KI kann BoardLab gerade nicht starten' : 'Deine KI verliert bei jedem Update die Verbindung'}</b>
    <span className="what">{broken ? 'Ein Hilfsprogramm in deinem Benutzerordner fehlt und lässt sich wieder hinlegen.' : 'Mit einem Klick zu beheben: Das Projekt bleibt dann auch bei Updates offen.'}</span>
    <button className="primary" onClick={onOpen}>{broken ? 'Verbindung reparieren …' : 'Verbindung haltbar machen …'}</button>
    <button onClick={onLater} title="Geht jederzeit über „KI verbinden (MCP)“.">Nicht jetzt</button>
  </div>
}
