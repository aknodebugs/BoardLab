// Layout-Editor, Seitenleiste: Kupferflächen – neue Fläche, ganze Lage, Eigenschaften der gewählten Fläche und Neufüllen
import { useMemo, type ReactNode } from 'react'
import type { Board } from '@core/model'
import type { Pick } from '@core/edit/edit'
import { addPour, newPour, rectOutline, updatePour } from '@core/edit/edit'
import { pourNote } from '@core/edit/pour'
import { layerName } from '../../util'
import { layerColor, type Tool } from '../geo'
import { num } from '../fields'

export function PourPanel({ board, onChange, fill, refill, tool, pickTool, active, pourNet, setPourNet, selPour, setSelPour, setSel, del, canFill, autoFill, setAutoFill, fillInfo, netName, netOptions }: {
  board: Board; onChange(b: Board): void; fill(b: Board): Board; refill(b: Board): void; tool: Tool; pickTool(t: Tool): void; active: string
  pourNet: number; setPourNet(n: number): void; selPour: number; setSelPour(i: number): void; setSel(p: Pick[]): void; del(): void
  canFill: boolean; autoFill: boolean; setAutoFill(b: boolean): void; fillInfo: string; netName(n: number): string; netOptions: ReactNode
}) {
  const pr = selPour >= 0 ? board.pours?.[selPour] ?? null : null
  const note = useMemo(() => pr && (autoFill || !board.edited) ? pourNote(board, selPour) : '', [board, selPour, pr, autoFill])
  const pourAll = () => {
    const o = board.outline[0]; if (!o || !Number.isFinite(board.bbox.minX)) return
    const nb = addPour(board, newPour(board, active, pourNet, rectOutline(board.bbox.minX, board.bbox.minY, board.bbox.maxX - board.bbox.minX, board.bbox.maxY - board.bbox.minY)))
    onChange(fill(nb)); setSelPour(nb.pours!.length - 1)
  }
  return <>
    <h3 data-help="layout-pour">Kupferflächen</h3>
    <label className="field"><span>Netz neuer Flächen</span><select value={pourNet} onChange={e => setPourNet(+e.target.value)}><option value={0}>– kein Netz –</option>{netOptions}</select></label>
    <div className="row">
      <button className={tool === 'pour' ? 'on' : ''} onClick={() => pickTool(tool === 'pour' ? 'select' : 'pour')}>Fläche zeichnen</button>
      <button disabled={!board.outline[0] || !Number.isFinite(board.bbox.minX)} onClick={pourAll} title={`Ganze Platine auf ${layerName(active)} füllen`}>Ganze Lage</button>
    </div>
    {board.pours?.length ? <div className="list pours">{board.pours.map((q, i) => <div key={i} className={i === selPour ? 'item on' : 'item'} onClick={() => { setSelPour(i === selPour ? -1 : i); setSel([]) }}>
      <i style={{ background: layerColor(board, q.layer) }} /><span>{netName(q.net)} · {layerName(q.layer)}</span></div>)}</div> : null}
    {pr && <div className="netclass">
      <label className="field"><span>Netz</span><select value={pr.net} onChange={e => refill(updatePour(board, selPour, { net: +e.target.value }))}><option value={0}>– kein Netz –</option>{netOptions}</select></label>
      <label className="field"><span>Lage</span><select value={pr.layer} onChange={e => refill(updatePour(board, selPour, { layer: e.target.value }))}>{board.copperLayers.map(l => <option key={l} value={l}>{layerName(l)}</option>)}</select></label>
      <label className="field"><span>Abstand / Kante</span><span className="pair">{num(pr.clearance, v => refill(updatePour(board, selPour, { clearance: v })), 0.1)}{num(pr.edgeClearance, v => refill(updatePour(board, selPour, { edgeClearance: v })), 0.1)}</span></label>
      <label className="field"><span>Pads anschließen</span><select value={pr.connect === 'relief' && pr.connectSmd === 'solid' ? 'thru' : pr.connect} onChange={e => refill(updatePour(board, selPour, e.target.value === 'thru' ? { connect: 'relief', connectSmd: 'solid' } : { connect: e.target.value as 'relief' | 'solid' | 'none', connectSmd: undefined }))}><option value="relief">mit Wärmefallen</option><option value="thru">Wärmefallen nur an Durchsteckpads</option><option value="solid">vollflächig</option><option value="none">gar nicht</option></select></label>
      <label className="field"><span>Vorrang</span><span className="pair">{num(pr.priority, v => refill(updatePour(board, selPour, { priority: v })), 0, 1)}<em>höher füllt zuerst</em></span></label>
      <label className="check line"><input type="checkbox" checked={pr.removeIslands} onChange={e => refill(updatePour(board, selPour, { removeIslands: e.target.checked }))} />Inseln ohne Anschluss entfernen</label>
      {note && <div className="advice">{note}</div>}
      <button className="wide" onClick={del}>Fläche löschen</button>
    </div>}
    {canFill ? <>
      <label className="check line"><input type="checkbox" checked={autoFill} onChange={e => setAutoFill(e.target.checked)} />Nach jeder Änderung neu füllen</label>
      <button className="wide" onClick={() => onChange({ ...fill(board), edited: true })}>Flächen jetzt neu füllen</button>
      <div className="hint">{fillInfo || `${board.pours!.length} ${board.pours!.length === 1 ? 'Fläche' : 'Flächen'} mit Umriss und Regeln.`} Die Füllung hält Abstand zu fremdem Kupfer und zur Kante und schließt eigene Pads über Stege an.</div>
      {board.edited && !autoFill && <div className="advice"><b>Füllung möglicherweise veraltet</b>Automatisches Füllen ist aus. Vor dem Export neu füllen.</div>}
    </> : board.zones.some(z => z.layer.endsWith('.Cu')) ? <div className={board.edited ? 'advice' : 'hint'}>{board.edited && <b>Kupferflächen sind nicht neu gefüllt</b>}Zu den Flächen dieser Platine liegt kein Umriss vor, sie bleiben wie in der Datei. Neues Kupfer in einer fremden Fläche wird als Kurzschluss gemeldet.</div>
      : <div className="hint">Noch keine Kupferfläche. „Ganze Lage" legt eine Massefläche über die ganze Platine.</div>}
  </>
}
