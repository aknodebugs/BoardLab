// Live zusehen, während Claude in der Claude-App oder in Claude Code mit den BoardLab-Werkzeugen arbeitet. Claude hat eine eigene
// Kopie; dieses Fenster zeigt sie nur. Wer hier selbst etwas ändert, folgt nicht mehr – sonst ginge seine Änderung verloren.
import { useCallback, useEffect, useRef, useState } from 'react'
import { loadProject } from '../../core/edit/project'
import type { Board } from '../../core/model'
import type { LiveMeta } from '../../net/liveView'
import { TOOL_LABEL } from './assistantPanel'
import { viewApi } from './platform'
import { stepFor } from './claudeViewRules'
import './claudeView.css'

export interface ClaudeView { list: LiveMeta[]; at: LiveMeta | null; offer: LiveMeta | null; follow: (id: number) => void; stop: () => void; /** der Nutzer hat selbst weitergemacht */ left: () => void; hide: (id: number) => void }

const painted = () => new Promise<void>(r => { const t = window.setTimeout(r, 250); requestAnimationFrame(() => requestAnimationFrame(() => { window.clearTimeout(t); r() })) })

/**
 * free: nichts ist offen – dann beginnt das Zusehen von selbst. show: neuen Stand zeigen (fresh = anderes Projekt oder der erste);
 * false = der Nutzer hat inzwischen selbst etwas geändert. ended: nicht mehr verbunden (gone = Claude hat beendet), saved = Datei des letzten Stands.
 */
export function useClaudeView(o: { free: boolean; show: (b: Board, fresh: boolean) => boolean; ended: (why: 'gone' | 'edited' | 'stop' | 'error', saved: string) => void }): ClaudeView {
  const [list, setList] = useState<LiveMeta[]>([]), [id, setId] = useState(0), [hidden, setHidden] = useState<number[]>([])
  const cb = useRef(o); cb.current = o
  const now = useRef({ id: 0, doc: -1, saved: '' })
  /** Sitzungen, denen der Nutzer nicht mehr folgt: weiter anbieten, aber nie wieder von selbst */
  const declined = useRef(new Set<number>())
  const end = useCallback((why: 'gone' | 'edited' | 'stop' | 'error') => {
    const was = now.current; if (!was.id) return
    now.current = { id: 0, doc: -1, saved: '' }; setId(0); declined.current.add(was.id)
    if (why !== 'gone') void viewApi?.follow(0)
    cb.current.ended(why, was.saved)
  }, [])
  useEffect(() => {
    if (!viewApi) return
    const take = (l: LiveMeta[]) => { setList(l); const m = l.find(x => x.id === now.current.id); if (m) now.current.saved = m.saved; else if (now.current.id) end('gone') }
    const offList = viewApi.onList(take), offBoard = viewApi.onBoard(async f => {
      if (f.id !== now.current.id) return
      let b: Board
      try { b = loadProject(f.text) } catch (e) { console.error('Live-Ansicht:', e); end('error'); return }
      if (!cb.current.show(b, f.doc !== now.current.doc)) { end('edited'); return }
      now.current.doc = f.doc
      await painted()
      viewApi!.done(f.id)
    })
    void viewApi.list().then(take)
    return () => { offList(); offBoard() }
  }, [end])
  const follow = useCallback((n: number) => { now.current = { id: n, doc: -1, saved: '' }; setId(n); setHidden(h => h.filter(x => x !== n)); void viewApi?.follow(n) }, [])
  const withBoard = list.filter(m => m.name && !hidden.includes(m.id)).sort((a, b) => Number(b.running) - Number(a.running) || b.at - a.at)
  const at = list.find(m => m.id === id) ?? null, offer = at ? null : withBoard[0] ?? null
  // Nichts offen und Claude arbeitet gerade: von selbst zusehen. Kurz warten – beim Start kann noch eine Datei aufgehen.
  const auto = o.free && offer && !declined.current.has(offer.id) && (offer.running || Date.now() - offer.at < 60_000) ? offer.id : 0
  useEffect(() => { if (!auto) return; const t = window.setTimeout(() => { if (cb.current.free) follow(auto) }, 700); return () => window.clearTimeout(t) }, [auto, follow])
  return { list, at, offer, follow, stop: () => end('stop'), left: () => end('edited'), hide: n => setHidden(h => [...h, n]) }
}

export { stepFor }

const who = (m: LiveMeta) => !m.who || /claude|anthropic|local-agent/i.test(m.who) ? 'Claude' : m.who
export function ClaudeStrip({ v, onFollow }: { v: ClaudeView; onFollow: (id: number) => void }) {
  const m = v.at ?? v.offer
  if (!m) return null
  const doing = m.running ? (TOOL_LABEL[m.tool] ?? m.tool) + (m.step ? ' – ' + m.step : '') : ''
  return <div className={'claudestrip' + (m.running ? ' busy' : '')} data-help="claude-connect">
    <i aria-hidden="true" />
    <b>{v.at ? `Live bei ${who(m)}` : `${who(m)} arbeitet an „${m.name}“`}</b>
    <span className="what" title={doing}>{doing || (v.at ? 'wartet auf den nächsten Schritt' : `${m.parts} Bauteile`)}</span>
    {v.at ? <button onClick={v.stop} title="Der gezeigte Stand bleibt offen und gehört dann dir. Claude arbeitet an seiner Kopie weiter.">Nicht mehr folgen</button>
      : <><button className="primary" onClick={() => onFollow(m.id)}>Live ansehen</button><button className="ghost" aria-label="Hinweis ausblenden" title="Hinweis ausblenden" onClick={() => v.hide(m.id)}>×</button></>}
  </div>
}
