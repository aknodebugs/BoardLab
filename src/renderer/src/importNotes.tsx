// Hinweise des Imports lesbar zeigen: Wichtiges zuerst und offen, Angenommenes darunter, Harmloses eingeklappt.
import { useMemo, useState, type ReactNode } from 'react'
import { importNotes, type ImportNote, type NoteLevel } from '@core/import/notes'

const LEVEL: Record<NoteLevel, { title: string; list: string; chip: string }> = {
  wichtig: { title: 'Wichtig', list: 'wichtige Hinweise', chip: 'error' }, beachten: { title: 'Bitte beachten', list: 'bitte beachten', chip: 'warn' }, info: { title: 'Zur Kenntnis', list: 'zur Kenntnis', chip: 'info' }
}
/** So viele Zeichen stehen ohne „Mehr" da: genug, um zu sehen, was BoardLab angenommen oder weggelassen hat */
const SHORT = 240

function Note({ n, extra }: { n: ImportNote; extra?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const long = n.text.length > SHORT * 1.15, more = long || n.lines.length > 0
  return <li>
    <b>{n.topic}</b>
    <div>{long && !open ? n.text.slice(0, SHORT).replace(/[\s,;]+\S*$/, '') + ' …' : n.text}</div>
    {open && n.lines.length > 0 && <ul>{n.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
    {(more || extra) && <div className="inact">{more && <button className="link" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Weniger' : n.lines.length ? `Mehr (${n.lines.length} Einzelheit${n.lines.length === 1 ? '' : 'en'})` : 'Mehr'}</button>}{extra}</div>}
  </li>
}

/** action: zusätzlicher Knopf je Hinweis (z. B. Freigeben) */
export function ImportNotes({ warnings, action, inList }: { warnings: readonly string[]; action?: (n: ImportNote) => ReactNode; /** zwischen anderen Befunden: ohne Überschrift, dafür sagt jede Gruppe, woher sie kommt */ inList?: boolean }) {
  const notes = useMemo(() => importNotes(warnings), [warnings])
  if (!notes.length) return null
  const of = (l: NoteLevel) => notes.filter(n => n.level === l), first = (['wichtig', 'beachten', 'info'] as const).find(l => of(l).length)
  return <section className="impnotes" data-help="view" aria-label="Hinweise zum Import">
    {!inList && <h2>Hinweise zum Import <small>{notes.length}</small></h2>}
    {(['wichtig', 'beachten', 'info'] as const).map(l => { const list = of(l); return list.length > 0 && <details key={l} className={l} open={l === first && l !== 'info' || l === 'wichtig'}>
      <summary><span className={'chip ' + LEVEL[l].chip}>{list.length}</span>{inList ? `Import: ${LEVEL[l].list}` : LEVEL[l].title}</summary>
      <ul>{list.map(n => <Note key={n.raw.join('\n')} n={n} extra={action?.(n)} />)}</ul>
    </details> })}
  </section>
}
