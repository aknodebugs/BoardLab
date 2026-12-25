// Auswahl, wenn eine Datei mehrere Platinen enthält (Zip-Archiv, EasyEDA-Projekt): Name, Zahl der Bauteile und Größe.
// Die Kenndaten kommen nach und nach aus dem Hintergrund, wählen lässt sich sofort.
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { BoardItem } from '@core/import/archive'
import { findBoards, peekBoards, type ImportFile } from './importJob'
import type { BoardFacts } from './importWorker'

/** Größe einer Datei in Worten */
export const fileSize = (n: number) => n >= 1e6 ? `${(n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`
const mm = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 1 })

/** Anzeige, während eine Datei gelesen und die Ansicht aufgebaut wird. Sie erscheint erst nach kurzer Zeit, sperrt aber sofort;
 *  die Bewegung läuft auch, wenn das Fenster selbst gerade rechnet. */
export function LoadingBox({ name, size, step, stop }: { name: string; size: number; step: 'lesen' | 'bauen'; stop?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [])
  return <div className="dlgback routejob loadbox" ref={box} tabIndex={-1} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') stop?.(); else if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault() }} onContextMenu={e => e.preventDefault()}>
    <div className="dlg" role="status" aria-live="polite">
      <h2>{step === 'lesen' ? 'Platine wird gelesen …' : 'Ansicht wird aufgebaut …'}</h2>
      <div className="loadbar" aria-hidden="true"><i /></div>
      <div className="rjline"><span title={name}>{name}</span><em>{fileSize(size)}</em></div>
      <div className="dlgbtns"><button onClick={stop} disabled={!stop}>Abbrechen</button></div>
    </div>
  </div>
}

export function BoardChoiceDialog({ file, items, facts = {}, onPick, onClose }: { file: string; items: BoardItem[]; facts?: Record<string, BoardFacts>; onPick: (id: string) => void; onClose: () => void }) {
  const [cur, setCur] = useState(0), [q, setQ] = useState('')
  const box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => items.filter(i => i.name.toLowerCase().includes(q.trim().toLowerCase())), [items, q])
  const at = Math.min(cur, shown.length - 1), sel = shown[at], broken = sel && facts[sel.id]?.error
  useEffect(() => { list.current?.focus() }, [])
  useEffect(() => { list.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }) }, [at])
  const pick = () => { if (sel && !broken) onPick(sel.id) }
  const key = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    const go = (n: number) => { e.preventDefault(); setCur(Math.max(0, Math.min(shown.length - 1, n))) }
    if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown') go(at + 1)
    else if (e.key === 'ArrowUp') go(at - 1)
    else if (e.key === 'Home' && e.target === list.current) go(0)
    else if (e.key === 'End' && e.target === list.current) go(shown.length - 1)
    else if (e.key === 'Enter' && (e.target as HTMLElement).tagName !== 'BUTTON') { e.preventDefault(); pick() }
    else if (e.key === 'Tab') {
      // Der Fokus bleibt im Fenster
      const f = [...box.current!.querySelectorAll<HTMLElement>('input, [tabindex="0"], button:not(:disabled)')], i = f.indexOf(document.activeElement as HTMLElement), n = f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length]
      if (n) { e.preventDefault(); n.focus() }
    }
  }
  return <div className="dlgback" onKeyDown={key} onContextMenu={e => e.preventDefault()}>
    <div className="dlg bchoice" role="dialog" aria-modal="true" aria-labelledby="bchoice-t" ref={box}>
      <h2 id="bchoice-t">Welche Platine öffnen?</h2>
      <p className="hint">In „{file}“ liegen {items.length} Platinen. BoardLab zeigt immer eine.</p>
      {items.length > 10 && <input className="search" value={q} onChange={e => { setQ(e.target.value); setCur(0) }} placeholder="Nach Namen filtern …" aria-label="Platinen nach Namen filtern" />}
      <div className="bclist" role="listbox" tabIndex={0} ref={list} aria-label="Platinen in der Datei" aria-activedescendant={sel ? `bc-${at}` : undefined}>
        {shown.map((i, k) => {
          const f = facts[i.id], cut = i.name.lastIndexOf('/'), parts = f?.parts ?? i.parts
          const info = f?.error ? ['nicht lesbar'] : [parts === undefined ? '' : `${parts} Bauteil${parts === 1 ? '' : 'e'}`, f?.w === undefined ? '' : `${mm(f.w)} × ${mm(f.h ?? 0)} mm`, f?.layers ? `${f.layers} Lage${f.layers === 1 ? '' : 'n'}` : '']
          return <div key={i.id} id={`bc-${k}`} role="option" aria-selected={k === at} className={(k === at ? 'on' : '') + (f?.error ? ' bad' : '')} title={f?.error ?? i.name} onClick={() => setCur(k)} onDoubleClick={() => { if (!f?.error) onPick(i.id) }}>
            <span className="bcname"><b>{i.name.slice(cut + 1)}</b>{cut > 0 && <small>{i.name.slice(0, cut)}</small>}</span>
            <span className="bcinfo">{info.filter(Boolean).join(' · ') || 'wird gelesen …'}<small>{[i.kind, i.size === undefined ? '' : fileSize(i.size)].filter(Boolean).join(' · ')}</small></span>
          </div>
        })}
        {!shown.length && <div className="bcnone">Kein Name passt.</div>}
      </div>
      {broken && <p className="hint warn">{broken}</p>}
      <div className="dlgbtns"><button onClick={onClose}>Abbrechen</button><button className="primary" disabled={!sel || !!broken} onClick={pick}>Öffnen</button></div>
    </div>
  </div>
}

function Host({ file, items, done }: { file: ImportFile; items: BoardItem[]; done: (id: string | null) => void }) {
  const [facts, setFacts] = useState<Record<string, BoardFacts>>({})
  useEffect(() => peekBoards(file, items, f => setFacts(o => ({ ...o, [f.id]: f }))), [file, items])
  return <BoardChoiceDialog file={file.name} items={items} facts={facts} onPick={done} onClose={() => done(null)} />
}

let open: (() => void) | null = null
/** Den Nutzer fragen, welche Platine er öffnen will; null = abgebrochen. Eine zweite Frage schließt die erste. */
export function askBoard(file: ImportFile, items: BoardItem[]): Promise<string | null> {
  open?.()
  return new Promise(resolve => {
    const el = document.body.appendChild(document.createElement('div')), root = createRoot(el), back = document.activeElement as HTMLElement | null
    const done = (id: string | null) => { if (open !== cancel) return; open = null; root.unmount(); el.remove(); back?.focus?.(); resolve(id) }
    const cancel = () => done(null)
    open = cancel
    root.render(<Host file={file} items={items} done={done} />)
  })
}
/** Offene Frage schließen (es wird schon etwas anderes geöffnet) */
export const closeChoice = () => open?.()
/** Enthält die Datei mehrere Platinen, eine wählen lassen: Datei mit der Wahl, null = abgebrochen */
export async function chooseBoard<T extends ImportFile>(file: T): Promise<T | null> {
  const items = await findBoards(file)
  if (items.length < 2) return file
  const board = await askBoard(file, items)
  return board === null ? null : { ...file, board }
}
