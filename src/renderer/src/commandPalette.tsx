// Befehlspalette (Strg+K): jeden Befehl, Arbeitsschritt und jedes Hilfethema über die Tastatur finden.
// Text, der mit „?" beginnt, geht als Auftrag an den Assistenten.
import { useEffect, useMemo, useRef, useState } from 'react'
import { searchTopics } from './help/topics'

export interface Command { id: string; label: string; group: string; keys?: string; hint?: string; run: () => void }

/** Werkzeuge der 3D-Ansicht: Kennung, Name des Knopfs in der Leiste (viewTools.tsx), Befehl, Suchwörter */
export const VIEW_CMDS: readonly (readonly [string, string, string, string])[] = [
  ['xray', 'Röntgenbild', 'Röntgenbild: Kupferlagen und Vias zeigen', 'durchsichtig innenlagen kupfer lagen 3d'],
  ['explode', 'Lagen auseinander', 'Lagen auseinanderziehen', 'explosion schichten lagenaufbau 3d'],
  ['measure', 'Messen', 'Abstand und Bauhöhe messen', 'maß lineal länge höhe entfernung mm 3d'],
  ['keep', 'Sperrbereiche', 'Sperrbereiche zeigen', 'keepout verbot sperrfläche 3d'],
  ['dim', 'Bauteile abblenden', 'Bauteile abblenden', 'durchscheinend transparent ausblenden 3d'],
  ['tags', 'Beschriften', 'Bauteile beschriften', 'schilder bezeichner wert namen 3d'],
  ['pop', 'Bestücken', 'Bestücken Schritt für Schritt', 'löten reihenfolge aufbau einbauen 3d'],
  ['pic', 'Bild speichern', 'Bild der 3D-Ansicht speichern', 'foto png screenshot export auflösung 3d']
]

/** Trefferwert: alle Wörter müssen vorkommen; Wortanfänge und Treffer im Namen zählen mehr. */
export function scoreCommand(c: Pick<Command, 'label' | 'group' | 'hint'>, q: string): number {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return 1
  const label = c.label.toLowerCase(), all = `${label} ${c.group.toLowerCase()} ${(c.hint ?? '').toLowerCase()}`
  let s = 0
  for (const w of words) {
    const i = all.indexOf(w)
    if (i < 0) return 0
    s += label.startsWith(w) ? 6 : new RegExp(`(^|[\\s/(„-])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label) ? 4 : label.includes(w) ? 2 : 1
  }
  return s
}

export function CommandPalette({ commands, onClose, onHelp, onAsk }: { commands: Command[]; onClose: () => void; onHelp: (topic: string) => void; onAsk?: (text: string) => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const ask = q.trim().startsWith('?')
  const hits = useMemo(() => {
    if (ask) return onAsk && q.trim().length > 1 ? [{ id: 'ask', label: `Assistent: ${q.trim().slice(1).trim()}`, group: 'Assistent', run: () => onAsk(q.trim().slice(1).trim()) }] : []
    const cmds = commands.map(c => ({ c, s: scoreCommand(c, q) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).map(x => x.c)
    const topics = q.trim().length >= 2 ? searchTopics(q).slice(0, 6).map(t => ({ id: 'help:' + t.id, label: t.title, group: 'Hilfe', hint: t.summary, run: () => onHelp(t.id) })) : []
    return [...cmds.slice(0, 40), ...topics]
  }, [q, commands, ask]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setI(0), [q])
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [i])
  const run = (c: Command | undefined) => { if (!c) return; onClose(); setTimeout(c.run, 0) }

  return <div className="cpback" onMouseDown={onClose}>
    <div className="cpal" data-help="palette" onMouseDown={e => e.stopPropagation()}>
      <input autoFocus value={q} placeholder="Befehl, Schritt oder Hilfe suchen … (mit ? am Anfang fragst du den Assistenten)"
        onChange={e => setQ(e.target.value)}
        onKeyDown={e => {
          e.stopPropagation()
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowDown') { e.preventDefault(); setI(x => Math.min(hits.length - 1, x + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI(x => Math.max(0, x - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); run(hits[i]) }
        }} />
      <div className="cplist" ref={list}>
        {hits.map((c, k) => <button key={c.id} className={k === i ? 'on' : ''} onMouseEnter={() => setI(k)} onClick={() => run(c)}>
          <span className="cpg">{c.group}</span><span className="cpl">{c.label}{'hint' in c && c.hint && c.group === 'Hilfe' && <small>{c.hint}</small>}</span>{'keys' in c && c.keys && <kbd>{c.keys}</kbd>}
        </button>)}
        {!hits.length && <div className="cpnone">{ask ? 'Hinter „?" den Auftrag schreiben, z. B. „? Prüfe die Platine"' : (onAsk ? 'Nichts gefunden. Anderes Wort versuchen – oder mit „?" am Anfang den Assistenten fragen.' : 'Nichts gefunden. Anderes Wort versuchen.')}</div>}
      </div>
      <div className="cpfoot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd>wählen</span><span><kbd>Enter</kbd>ausführen</span><span><kbd>Esc</kbd>schließen</span></div>
    </div>
  </div>
}
