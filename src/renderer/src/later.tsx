// Ansichten erst laden, wenn sie gebraucht werden: Der Start liest dann nur, was das erste Bild braucht. Kurz nach dem Start holt
// loadRest die übrigen in Ruhe nach – ein Wechsel wartet darum fast nie. Lädt eine Ansicht nicht (Datei fehlt, ein Update hat die
// Programmdateien gerade ersetzt), sagt das Fenster es an ihrer Stelle; der Rest läuft weiter. Einen Knopf
// „Erneut versuchen" gibt es bewusst nicht: Chromium merkt sich den gescheiterten Import bis zum Neuladen des Fensters.
import { useEffect, useState, type ComponentType } from 'react'

/** Einmal laden, das Ergebnis behalten; nach einem Fehler beginnt der nächste Aufruf von vorn */
export class Later<T> {
  value: T | undefined
  private run: Promise<T> | null = null
  constructor(private load: () => Promise<T>) {}
  get(): Promise<T> {
    return this.run ??= Promise.resolve().then(this.load).then(v => this.value = v, e => { this.run = null; throw e })
  }
}
const all: Later<unknown>[] = []
/** Safari (Web-Vorschau) kennt requestIdleCallback nicht: dort eine kurze Pause */
const whenIdle = () => new Promise<void>(r => { if (typeof requestIdleCallback === 'function') requestIdleCallback(() => r(), { timeout: 2000 }); else setTimeout(r, 50) })
/** Alles Übrige nacheinander laden, nur wenn gerade nichts zu tun ist. Fehler zeigen sich erst, wenn die Ansicht gebraucht wird. */
export async function loadRest(list: readonly Later<unknown>[] = all, idle = whenIdle): Promise<void> {
  for (const l of list) { await idle(); await l.get().catch(() => undefined) }
}

/** name: wie die Ansicht in der Meldung heißt */
export function later<P extends object>(name: string, load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const l = new Later(load); all.push(l as Later<unknown>)
  return function LaterView(p: P) {
    const [V, setV] = useState<ComponentType<P> | undefined>(() => l.value), [err, setErr] = useState('')
    useEffect(() => {
      if (V) return
      let on = true
      l.get().then(v => { if (on) setV(() => v) }, e => { console.error(`${name} nicht geladen:`, e); if (on) setErr((e as Error)?.message || 'unbekannter Fehler') })
      return () => { on = false }
    }, []) // eslint-disable-line react-hooks/exhaustive-deps
    if (V) return <V {...p} />
    return err
      ? <div className="laterbox bad" role="alert"><b>{name} ließ sich nicht laden</b><p>Dein Projekt ist davon nicht betroffen. Bitte speichern und BoardLab neu starten; hilft das nicht, BoardLab neu installieren.</p><p className="sub">{err.slice(0, 200)}</p></div>
      : <div className="laterbox" role="status">{name} wird geladen …</div>
  }
}
