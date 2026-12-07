import type { ReactNode } from 'react'

/** Kleine Auszeichnung für Hilfetexte: **fett** und `Code`. */
export function rich(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((s, i) =>
    s.startsWith('**') ? <b key={i}>{s.slice(2, -2)}</b> : s.startsWith('`') ? <code key={i}>{s.slice(1, -1)}</code> : <span key={i}>{s}</span>)
}
