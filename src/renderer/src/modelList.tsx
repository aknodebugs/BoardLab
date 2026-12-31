// Liste „Bauteile ohne echtes 3D-Modell" im Schritt Ansicht: nach Bauform gruppiert, mit Grund und Abhilfe
import type { Board } from '@core/model'
import { drawnParts } from '@core/drawnParts'
import type { ModelPlan } from '@core/library/partModels'
import { useMemo, useState } from 'react'
import { autoKey, type AutoModel } from './modelAuto'
import type { ModelFile } from './modelLoad'
import { modelSummary, type ModelGroup } from './modelRows'
import { refSort } from './util'

const FROM = { own: 'eigene Bibliothek', board: 'aus der Datei', folder: 'aus dem Ordner der Platine', kicad: 'KiCad-Bibliothek', easyeda: 'EasyEDA', auto: 'automatisch gefunden' } as const
const short = (lib: string) => lib.split(':').pop() || lib || 'ohne Bauform'
const parts = (n: number) => `${n} Bauteil${n === 1 ? '' : 'e'}`
/** kleine Knöpfe, damit beide in eine Zeile der schmalen Leiste passen */
const small = { padding: '3px 9px', fontSize: 12 }

export function ModelList({ board, plan, files, autoState, autoWaits, retry, assign, onChange, setSelected, showPrinted, setShowPrinted }: {
  /** Teile, die nur im Bestückungsdruck stehen, als Ersatzkörper zeigen */
  showPrinted: boolean; setShowPrinted: (b: boolean) => void
  board: Board; plan: ModelPlan | null; files: Map<string, ModelFile>
  autoState: { msg: string; known: Map<string, AutoModel> }
  /** Suche oder Laden scheiterte am Netz; BoardLab versucht es von selbst wieder */
  autoWaits: boolean
  retry: () => void; assign: (footprint: string, file: File) => void
  onChange: (b: Board, o?: { view?: boolean }) => void; setSelected: (ref: string) => void
}) {
  const s = useMemo(() => plan && modelSummary(plan, autoState.known, files, !!autoState.msg, undefined, drawnParts(board)), [plan, files, autoState]) // eslint-disable-line react-hooks/exhaustive-deps
  const [all, setAll] = useState(false)
  if (!s || !plan || !s.total) return null
  const accept = (lib: string, on: boolean) => onChange({ ...board, footprints: board.footprints.map(f => f.lib !== lib ? f : on ? { ...f, drawn: true } : (({ drawn: _, ...rest }) => rest)(f)) }, { view: true })
  const refs = (g: ModelGroup) => g.refs.slice(0, 6).join(', ') + (g.refs.length > 6 ? ` … (${g.refs.length})` : '')
  const nAuto = s.auto.easyeda + s.auto.kicad, missing = s.without.reduce((n, g) => n + g.refs.length, 0), shown = all ? s.without : s.without.slice(0, 12)
  // Gründe, die für alle Bauformen gelten, stehen einmal über der Liste
  const common = s.without.length > 1 ? s.without[0].why.filter(w => s.without.every(g => g.why.includes(w))) : [], own = (g: ModelGroup) => g.why.filter(w => !common.includes(w))
  const drawnN = s.drawn.reduce((n, g) => n + g.refs.length, 0)
  return <div data-help="auto-models">
    <h2>3D-Modelle <small>{s.real} von {s.total} mit echtem Modell</small></h2>
    <p className="hint">{autoState.msg || `${nAuto ? `Automatisch zugeordnet: ${[s.auto.kicad ? `${s.auto.kicad} über die Pads aus der KiCad-Bibliothek` : '', s.auto.easyeda ? `${s.auto.easyeda} vom Hersteller (EasyEDA)` : ''].filter(Boolean).join(', ')}. Ein Modell wird nur genommen, wenn Pads, Art und Maße passen; die Bauhöhe kann trotzdem abweichen – bei wichtigen Teilen mit dem Datenblatt vergleichen.` : 'Alle anderen Bauteile zeichnet BoardLab aus Bauform und Pads.'}`}</p>
    {missing > 0 && <>
      <h3>Bauteile ohne echtes Modell <small>{missing}</small></h3>
      {common.length > 0 && <p className="hint wrap">Gilt für alle: {common.join(' ')}</p>}
      <div className="findings">{shown.map(g => <div key={g.lib} className={`finding ${g.open ? 'info' : 'warn'} jump`} onClick={() => setSelected(g.refs[0])} title="Klick zeigt das erste dieser Bauteile">
        <b className="wrap">{short(g.lib)}</b> <small style={{ fontSize: 12 }}>{parts(g.refs.length)}: {refs(g)}</small>
        {/* Gründe, die mit einem Pfad enden, je in eigener Zeile – die übrigen sind ganze Sätze */}
        {own(g).filter(w => !/[.…]$/.test(w)).map(w => <p key={w} className="wrap">{w}</p>)}
        {own(g).some(w => /[.…]$/.test(w)) && <p className="wrap">{own(g).filter(w => /[.…]$/.test(w)).join(' ')}</p>}
        <div className="row" style={{ marginTop: 6, gap: 6 }} onClick={e => e.stopPropagation()}>
          <label className="filebtn" style={small} title="STEP-Datei wählen (.step, .stp, .stpz). Sie gilt für alle Bauteile mit dieser Bauform, auch auf anderen Platinen.">Datei zuweisen …<input type="file" accept=".step,.stp,.stpz,.STEP,.STP,.STPZ" onChange={e => { const f = e.target.files?.[0]; if (f) assign(g.lib, f); e.target.value = '' }} /></label>
          {!g.open && <button style={small} onClick={() => accept(g.lib, true)} title="Der gezeichnete Körper reicht: nicht mehr suchen und hier nicht mehr melden (wird mit dem Projekt gespeichert)">Gezeichneter Körper genügt</button>}
        </div>
      </div>)}</div>
      {s.without.length > shown.length && <button className="link" onClick={() => setAll(true)}>Alle {s.without.length} Bauformen anzeigen</button>}
      {!autoState.msg && <div className="row" style={{ marginTop: 10 }}><button onClick={retry} title="Fragt KiCad-Bibliothek und EasyEDA noch einmal, z. B. nachdem das Internet wieder da ist oder eine Bibliothek eingerichtet wurde.">Erneut suchen</button>{autoWaits && <span className="hint">BoardLab versucht es von selbst wieder.</span>}</div>}
    </>}
    {s.printed.length > 0 && <>
      <h3>Nur aufgedruckt, nicht in der Stückliste <small>{s.printed.length}</small></h3>
      <label className="check line"><input type="checkbox" checked={showPrinted} onChange={e => setShowPrinted(e.target.checked)} />Als Ersatzdarstellung zeigen</label>
      <div className="findings"><div className="finding warn">
        {s.printed.map(d => <p key={d.ref} className="wrap"><b>{d.ref}</b>: {d.what === 'ring' ? 'Ringkern' : d.what === 'bar' ? 'Stromschiene' : 'Übertrager'}, etwa {[d.l, d.w, d.h].map(v => v.toFixed(0)).join(' × ')} mm („{d.text.join(' · ')}“)</p>)}
        <p className="wrap">Dafür gibt es kein Bauteil, nur Umriss und Schrift auf der Platine. Die Höhe ist geschätzt. In Stückliste, Prüfung und Wärmerechnung fehlen diese Teile: im Schaltplan anlegen oder von Hand bestellen.</p></div></div>
    </>}
    {drawnN > 0 && <details className="rules"><summary>Gezeichneter Körper angenommen: {parts(drawnN)}</summary>
      <table className="tbl"><tbody>{s.drawn.map(g => <tr key={g.lib}><td className="wrap"><b>{short(g.lib)}</b><div className="sub">{refs(g)}</div></td><td><button className="link" onClick={() => accept(g.lib, false)}>wieder suchen</button></td></tr>)}</tbody></table>
    </details>}
    {s.real > 0 && <details className="rules"><summary>Herkunft der Modelle</summary>
      <table className="tbl"><tbody>{plan.parts.filter(p => p.use.length && p.f.ref).sort((a, b) => refSort(a.f.ref, b.f.ref)).slice(0, 600).map((p, i) => {
        const r = p.from === 'auto' ? autoState.known.get(autoKey(p.f)) : undefined
        return <tr key={p.f.ref + i} onClick={() => setSelected(p.f.ref)}><td><b>{p.f.ref}</b></td><td className="wrap">{FROM[p.from ?? 'board']}<div className="sub">{r?.detail ?? p.use.map(m => m.name.startsWith('easyeda:') ? 'EasyEDA' : m.name).join(' + ')}</div></td></tr>
      })}</tbody></table>
    </details>}
  </div>
}
