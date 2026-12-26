// „Speichern, nicht speichern, abbrechen": Bevor ein anderes Projekt an die Stelle eines ungespeicherten tritt.
import { useEffect, useRef } from 'react'

export type Leave = 'save' | 'drop' | 'stay'
export function LeaveDialog({ name, shelf, say }: { name: string; /** Nicht Gespeichertes bleibt in der Ablage (nur Desktop) */ shelf: boolean; say: (a: Leave) => void }) {
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  return <div className="dlgback" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') say('stay') }}>
    <div className="dlg leave" role="alertdialog" aria-modal="true" aria-label="Änderungen speichern?">
      <h2>Änderungen an „{name}“ speichern?</h2>
      <p className="hint">{shelf ? 'Ohne Speichern kommt der jetzige Stand in die Ablage. Du kannst ihn von dort zurückholen.' : 'Ohne Speichern gehen die Änderungen verloren.'}</p>
      <div className="row"><button className="primary" ref={first} onClick={() => say('save')}>Speichern</button><button onClick={() => say('drop')}>Nicht speichern</button><button onClick={() => say('stay')}>Abbrechen</button></div>
    </div>
  </div>
}
