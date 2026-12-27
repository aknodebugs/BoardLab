// „Speichern, nicht speichern, abbrechen": Bevor ein anderes Projekt an die Stelle eines ungespeicherten tritt (verlassen.ts).
import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import type { Answer, Trouble } from './verlassen'
import { useDialogFocus } from './dialogFocus'

export function LeaveDialog({ name, shelf, trouble, closing, say }: { name: string; /** Nicht Gespeichertes bleibt in der Ablage (nur Desktop) */ shelf: boolean; trouble: Trouble; /** BoardLab soll zugehen */ closing: boolean; say: (a: Answer) => void }) {
  const first = useRef<HTMLButtonElement>(null), box = useRef<HTMLDivElement>(null)
  useDialogFocus(box)
  useEffect(() => { first.current?.focus() }, [trouble])
  const lost = trouble === 'ablage' || !shelf
  return createPortal(<div className="dlgback leaveask" ref={box} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') say('stay') }}>
    <div className="dlg leave" role="alertdialog" aria-modal="true" aria-label="Änderungen speichern?">
      <h2>{trouble === 'haengt' ? `„${name}“ wird noch gespeichert` : `Änderungen an „${name}“ speichern?`}</h2>
      {trouble === 'haengt' && <p className="hint">Das dauert ungewöhnlich lange. Vielleicht ist das Netzlaufwerk nicht erreichbar.</p>}
      {trouble === 'ablage' && <p className="hint">Der Stand ließ sich nicht in die Ablage legen: BoardLab kann den Ordner für Sicherungen nicht beschreiben.</p>}
      <p className="hint">{lost ? 'Ohne Speichern gehen die Änderungen verloren.' : `Ohne Speichern kommt der jetzige Stand in die Ablage. Du kannst ihn ${closing ? 'beim nächsten Start' : ''} von dort zurückholen.`.replace('  ', ' ')}</p>
      <div className="row"><button className="primary" ref={first} onClick={() => say('save')}>{trouble === 'haengt' ? 'Weiter warten' : 'Speichern'}</button><button onClick={() => say('drop')}>{trouble === 'ablage' ? 'Änderungen verwerfen' : trouble === 'haengt' && shelf ? closing ? 'In die Ablage und schließen' : 'In die Ablage und weiter' : 'Nicht speichern'}</button><button onClick={() => say('stay')}>Abbrechen</button></div>
    </div>
  </div>, document.body)
}
