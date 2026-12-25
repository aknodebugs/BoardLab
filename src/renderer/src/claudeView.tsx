// Live zusehen, während Claude in der Claude-App oder in Claude Code mit den BoardLab-Werkzeugen arbeitet. Claude hat eine eigene
// Kopie; dieses Fenster zeigt sie nur, gibt aber Hinweise, Pause und Anhalten zurück. Wer hier selbst etwas ändert, folgt nicht mehr – sonst ginge seine Änderung verloren.
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadProject } from '../../core/edit/project'
import type { Board } from '../../core/model'
import type { LiveMeta, LiveNote } from '../../net/liveView'
import { TOOL_LABEL } from './assistantPanel'
import { claudeApi } from './claudeDialog'
import { usePicked } from './picked'
import { viewApi } from './platform'
import { recall, remember } from './store'
import { STAGE_NAMES, stageNow, stepFor, stepText } from './claudeViewRules'
import './claudeView.css'

export interface ClaudeView { list: LiveMeta[]; at: LiveMeta | null; offer: LiveMeta | null; follow: (id: number) => void; stop: () => void; /** der Nutzer hat selbst weitergemacht */ left: () => void; hide: (id: number) => void }

const painted = () => new Promise<void>(r => { const t = window.setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(() => { window.clearTimeout(t); r() })) })

/**
 * free: nichts ist offen – dann beginnt das Zusehen von selbst. show: neuen Stand zeigen (fresh = anderes Projekt oder der erste);
 * false = der Nutzer hat inzwischen selbst etwas geändert. ended: nicht mehr verbunden (gone = Claude hat beendet), saved = Datei des letzten Stands.
 */
export function useClaudeView(o: { free: boolean; show: (b: Board, fresh: boolean) => boolean; ended: (why: 'gone' | 'edited' | 'stop' | 'error', saved: string, who: string) => void }): ClaudeView {
  const [list, setList] = useState<LiveMeta[]>([]), [id, setId] = useState(0), [hidden, setHidden] = useState<number[]>([])
  const cb = useRef(o); cb.current = o
  const now = useRef({ id: 0, doc: -1, saved: '', who: 'Claude' })
  /** Sitzungen, denen der Nutzer nicht mehr folgt: weiter anbieten, aber nie wieder von selbst */
  const declined = useRef(new Set<number>())
  const end = useCallback((why: 'gone' | 'edited' | 'stop' | 'error') => {
    const was = now.current; if (!was.id) return
    now.current = { id: 0, doc: -1, saved: '', who: 'Claude' }; setId(0); declined.current.add(was.id)
    if (why !== 'gone') void viewApi?.follow(0)
    cb.current.ended(why, was.saved, was.who)
  }, [])
  useEffect(() => {
    if (!viewApi) return
    const take = (l: LiveMeta[]) => { setList(l); const m = l.find(x => x.id === now.current.id); if (m) { now.current.saved = m.saved; now.current.who = who(m) } else if (now.current.id) end('gone') }
    const offList = viewApi.onList(take), offBoard = viewApi.onBoard(async f => {
      if (f.id !== now.current.id) return
      let b: Board
      try { b = loadProject(f.text) } catch (e) { console.error('Live-Ansicht:', e); end('error'); return }
      if (!cb.current.show(b, f.doc !== now.current.doc)) { end('edited'); return }
      now.current.doc = f.doc
      await painted()
      // inzwischen einer anderen Sitzung gefolgt: Deren Bild ist noch nicht gezeichnet
      if (f.id === now.current.id) viewApi!.done(f.id)
    })
    viewApi.list().then(take).catch(e => console.error('Live-Ansicht:', e))
    return () => { offList(); offBoard() }
  }, [end])
  const follow = useCallback((n: number) => { now.current = { id: n, doc: -1, saved: '', who: 'Claude' }; setId(n); setHidden(h => h.filter(x => x !== n)); void viewApi?.follow(n) }, [])
  const withBoard = list.filter(m => m.name && !m.away && !hidden.includes(m.id)).sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at)
  const at = list.find(m => m.id === id) ?? null, offer = at ? null : withBoard[0] ?? null
  // Nichts offen und Claude arbeitet gerade: von selbst zusehen. Kurz warten – beim Start kann noch eine Datei aufgehen.
  const auto = o.free && offer && !declined.current.has(offer.id) && (offer.running || Date.now() - offer.at < 60_000) ? offer.id : 0
  useEffect(() => { if (!auto) return; const t = window.setTimeout(() => { if (cb.current.free) follow(auto) }, 700); return () => window.clearTimeout(t) }, [auto, follow])
  return { list, at, offer, follow, stop: () => end('stop'), left: () => end('edited'), hide: n => setHidden(h => [...h, n]) }
}

export { stepFor }

const who = (m: LiveMeta) => !m.who || /claude|anthropic|local-agent/i.test(m.who) ? 'Claude' : m.who

/** Hinweis an Claude schreiben; was in Layout oder Schaltplan ausgewählt ist, geht mit */
function NoteField({ m }: { m: LiveMeta }) {
  const [text, setText] = useState(''), [sent, setSent] = useState(0), pick = usePicked()
  // „gelesen" noch einen Moment stehen lassen, nachdem Claude den letzten Hinweis abgeholt hat
  const [read, setRead] = useState(false), was = useRef(m.waiting)
  useEffect(() => { if (was.current && !m.waiting && !m.away) setRead(true); was.current = m.waiting; if (m.waiting) setRead(false) }, [m.waiting, m.away])
  useEffect(() => { if (!read) return; const t = window.setTimeout(() => setRead(false), 6000); return () => window.clearTimeout(t) }, [read])
  const about = [...pick.refs, ...pick.nets], label = about.length ? `zu ${about.slice(0, 2).join(', ')}${about.length > 2 ? ` und ${about.length - 2} weiteren` : ''}` : ''
  const send = () => {
    if (!text.trim()) return
    const note: LiveNote = { id: `${Date.now().toString(36)}-${sent}`, text: text.trim(), ...(pick.refs.length ? { refs: pick.refs } : {}), ...(pick.nets.length ? { nets: pick.nets } : {}) }
    void viewApi?.send(m.id, { t: 'note', note }); setText(''); setSent(n => n + 1)
  }
  return <form className="note" onSubmit={e => { e.preventDefault(); send() }}>
    <input value={text} maxLength={2000} aria-label={`Hinweis an ${who(m)}`} placeholder={label ? `Hinweis ${label} …` : `Hinweis an ${who(m)} …`} onChange={e => setText(e.target.value)} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') (e.target as HTMLInputElement).blur() }}
      title="Claude liest den Hinweis vor seinem nächsten Schritt. Ausgewählte Bauteile und Netze gehen mit." />
    {text.trim() ? <button type="submit" className="primary">Senden</button> : m.waiting ? <span className="sent">{m.waiting === 1 ? 'Hinweis' : `${m.waiting} Hinweise`} unterwegs</span> : read ? <span className="sent ok">gelesen</span> : null}
  </form>
}

/** Zehn Stufen des Entwurfs: fertige mit Haken, die laufende hervorgehoben */
function Stages({ m }: { m: LiveMeta }) {
  const now = stageNow(m); if (!now) return null
  return <ol className="cstages" aria-label="Stufen des Entwurfs" data-help="claude-live">{STAGE_NAMES.map((n, i) => { const s = i + 1 < now ? 'done' : i + 1 === now ? 'now' : 'next'
    return <li key={n} className={s} aria-current={s === 'now' ? 'step' : undefined} title={`Stufe ${i + 1} von 10: ${n}${s === 'done' ? ', fertig' : s === 'now' ? m.running ? ', läuft' : ', ist als Nächstes dran' : ''}`}><i aria-hidden="true">{s === 'done' ? '✓' : i + 1}</i><span>{n}</span></li> })}</ol>
}

/** Sitzung zu Ende: bleibt stehen, bis gespeichert oder weggeklickt ist */
export interface ClaudeEnd { name: string; saved: string; who: string }
export function ClaudeStrip({ v, onFollow, end, onEnd, onSave }: { v: ClaudeView; onFollow: (id: number) => void; end: ClaudeEnd | null; onEnd: () => void; onSave: () => void }) {
  const m = v.at ?? v.offer
  if (!v.at && end) return <div className="claudestrip" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>{end.who} hat die Arbeit an „{end.name}“ beendet</b>
    <span className="what" title={end.saved}>{end.saved ? `Gespeichert in ${end.saved}` : 'Der letzte Stand ist hier offen und noch nicht gespeichert.'}</span>
    {!end.saved && <button className="primary" onClick={onSave}>Stand speichern</button>}
    <button className="ghost" aria-label="Meldung schließen" title="Meldung schließen" onClick={onEnd}>×</button>
  </div>
  if (!m) return null
  const doing = m.running && m.tool === 'ask_user' ? `wartet auf deine Antwort im Gespräch mit ${who(m)}` : m.running ? (TOOL_LABEL[m.tool] ?? m.tool) + (m.step ? ' – ' + stepText(m.step) : '') : '', hold = (on: '' | 'pause' | 'stop') => void viewApi?.send(m.id, { t: 'hold', on })
  if (v.at && m.away) return <div className="claudestrip away" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>Verbindung unterbrochen</b>
    <span className="what">BoardLab startet bei {who(m)} neu, zum Beispiel nach einem Update. Danach geht es hier von selbst weiter.</span>
    <button onClick={onSave}>Stand speichern</button>
    <button onClick={v.stop}>Nicht mehr folgen</button>
  </div>
  const what = m.big && !m.hold ? `${doing ? doing + ' – ' : ''}Die Platine ist zu groß zum Mitverfolgen, hier steht ein älterer Stand.` : m.hold ? m.hold === 'stop' ? 'Angehalten: Claude ändert nichts, bis du fortsetzt.' : m.running ? doing + ' – danach Pause' : 'Pausiert: Claude wartet mit dem nächsten Schritt.' : doing || (v.at ? 'wartet auf den nächsten Schritt' : `${m.parts} Bauteile`)
  return <><div className={'claudestrip' + (m.running ? ' busy' : '') + (m.hold ? ' held' : '')} data-help="claude-live">
    <i aria-hidden="true" />
    <b>{v.at ? `Live bei ${who(m)}` : `${who(m)} arbeitet an „${m.name}“`}</b>
    <span className="what" title={what}>{what}</span>
    {v.at && <NoteField key={m.id} m={m} />}
    {m.hold ? <button className="primary" onClick={() => hold('')}>Fortsetzen</button> : v.at && <>
      <button onClick={() => hold('pause')} title="Der laufende Schritt wird noch fertig, der nächste wartet, bis du fortsetzt.">Pause</button>
      <button className="halt" onClick={() => hold('stop')} title="Bricht den laufenden Schritt sofort ab. Die Platine steht danach wie vor diesem Schritt.">Anhalten</button></>}
    {v.at ? <button onClick={v.stop} title="Der gezeigte Stand bleibt offen und gehört dann dir. Claude arbeitet an seiner Kopie weiter.">Nicht mehr folgen</button>
      : <><button className="primary" onClick={() => onFollow(m.id)}>Live ansehen</button><button className="ghost" aria-label="Hinweis ausblenden" title="Hinweis ausblenden" onClick={() => v.hide(m.id)}>×</button></>}
  </div>{v.at && <Stages m={m} />}</>
}

const ASKED = 'boardlab:claude-haltbar'
/** Einmalige Frage: Claude ist eingetragen, verliert die Verbindung aber bei jedem Update. Geändert wird erst im Dialog, nach einem Klick. */
export function useWeakLink(open: boolean): { show: boolean; /** Claude findet BoardLab gar nicht mehr */ broken: boolean; later: () => void } {
  const [weak, setWeak] = useState(false), [broken, setBroken] = useState(false)
  useEffect(() => { if (!claudeApi || open) return; let on = true; void claudeApi.status().then(s => { const is = (x: string) => s.desktop.state === x || s.code.state === x; if (on) { setBroken(is('broken')); setWeak(is('weak') && !recall(ASKED)) } }, () => undefined); return () => { on = false } }, [open])
  return { show: (weak || broken) && !open, broken, later: () => { if (broken) setBroken(false); else { remember(ASKED, '1'); setWeak(false) } } }
}
export function WeakLink({ broken, onOpen, onLater }: { broken: boolean; onOpen: () => void; onLater: () => void }) {
  return <div className="claudestrip" role="status" data-help="claude-connect">
    <i aria-hidden="true" />
    <b>{broken ? 'Claude kann BoardLab gerade nicht starten' : 'Claude verliert bei jedem Update die Verbindung'}</b>
    <span className="what">{broken ? 'Ein Hilfsprogramm in deinem Benutzerordner fehlt und lässt sich wieder hinlegen.' : 'Mit einem Klick zu beheben: Das Projekt bleibt dann auch bei Updates offen.'}</span>
    <button className="primary" onClick={onOpen}>{broken ? 'Verbindung reparieren …' : 'Verbindung haltbar machen …'}</button>
    <button onClick={onLater} title="Geht jederzeit über „Mit Claude verbinden“.">Nicht jetzt</button>
  </div>
}
