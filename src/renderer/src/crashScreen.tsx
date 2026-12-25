// Letzter Halt, wenn beim Zeichnen der Oberfläche etwas schiefgeht: Ohne ihn bliebe nur ein leeres Fenster stehen, und niemand
// wüsste, ob die Arbeit noch da ist. Die automatische Sicherung bietet der Neustart wieder an.
import { Component, type ReactNode } from 'react'

export class CrashScreen extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null }
  static getDerivedStateFromError(e: unknown) { return { error: e instanceof Error ? e.message : String(e) } }
  render() {
    if (this.state.error === null) return this.props.children
    return <div role="alert" style={{ maxWidth: 560, margin: '15vh auto', padding: 24, font: '15px/1.5 system-ui, sans-serif' }}>
      <h1 style={{ fontSize: 22 }}>Die Anzeige ist abgebrochen</h1>
      <p>BoardLab konnte diese Ansicht nicht zeichnen. Die Datei auf der Platte ist davon nicht verändert. Nach dem Neustart der Oberfläche bietet BoardLab den zuletzt gesicherten Stand an.</p>
      <p style={{ opacity: 0.75, overflowWrap: 'anywhere' }}>Meldung: {this.state.error.slice(0, 300)}</p>
      <button className="primary" onClick={() => location.reload()}>Oberfläche neu starten</button>
    </div>
  }
}
