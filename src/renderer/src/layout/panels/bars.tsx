// Layout-Editor: Werkzeugleiste über der Zeichenfläche und Lagenleiste links (Kupferlagen, Druck, Umriss, Netzfarben, Innenflächen)
import type { Board } from '@core/model'
import { LAYER_CHOICES, addPlanes, suggestPlanes } from '@core/edit/layers'
import { cuLabel, layerRoles } from '../../layerDialog'
import type { useNetView } from '../../netPanel'
import { layerColor, type Tool } from '../geo'
import { P } from '../../palette'

export function ViewBar({ tool, pickTool, setSkLayer, work, startText, mark, active, placing, openLibrary, canUndo, undo, canRedo, redo, fit, nv, turnView, viewTurn, flipView }: {
  tool: Tool; pickTool(t: Tool): void; setSkLayer(l: string): void; work: string; startText(l: string): void; mark: { logo: string }; active: string; placing: unknown; openLibrary(): void
  canUndo: boolean; undo(): void; canRedo: boolean; redo(): void; fit(): void; nv: ReturnType<typeof useNetView>
  turnView(deg: number): void; viewTurn: { rot: number; flip: boolean }; flipView(): void
}) {
  return (
    <div className="viewbar">
      <button className={tool === 'select' ? 'on' : ''} onClick={() => pickTool('select')} data-help="layout-move" title="Auswählen und verschieben (S)">Auswahl</button>
      <button className={tool === 'route' ? 'on' : ''} onClick={() => pickTool('route')} data-help="layout-route" title="Leiterbahn verlegen (L)">Leiterbahn</button>
      <button className={tool === 'via' ? 'on' : ''} onClick={() => pickTool('via')} data-help="layout-route" title="Via setzen (V)">Via</button>
      <button className={tool === 'pour' ? 'on' : ''} onClick={() => pickTool('pour')} data-help="layout-pour" title="Kupferfläche zeichnen">Fläche</button>
      <button className={tool === 'outline' || tool === 'cutout' ? 'on' : ''} onClick={() => pickTool('outline')} data-help="layout-outline" title="Platinenumriss bearbeiten">Umriss</button>
      <button className={tool === 'sketch' ? 'on' : ''} onClick={() => { setSkLayer(work.endsWith('SilkS') ? work : 'Edge.Cuts'); pickTool('sketch') }} data-help="sketch" title="Skizzieren wie im CAD: Linien, Bögen, Abhängigkeiten, Bemaßung – auf Umriss oder Bestückungsdruck">Skizze</button>
      <button className={tool === 'mark' && !mark.logo ? 'on' : ''} onClick={() => startText(work.endsWith('SilkS') ? work : active === 'B.Cu' ? 'B.SilkS' : 'F.SilkS')} data-help="layout-layers" title="Beschriftung: auf die Platine klicken und tippen (T)">Text</button>
      <button className={placing ? 'on' : ''} onClick={openLibrary} title="Bauteil aus der Bibliothek auf die Platine setzen">Bauteil …</button>
      <span className="sep" />
      <button disabled={!canUndo} onClick={undo} title="Rückgängig (Strg+Z)">↶</button>
      <button disabled={!canRedo} onClick={redo} title="Wiederholen (Strg+Y)">↷</button>
      <span className="sep" />
      <button onClick={fit} title="Ganze Platine zeigen (F)">Einpassen</button>
      <button className={nv.open ? 'on' : ''} onClick={() => nv.setOpen(o => !o)} data-help="layout-nets" title="Netzübersicht: alle Netze mit Länge, Vias und Stand (N)">Netze</button>
      <span className="sep" />
      <button onClick={() => turnView(90)} data-help="layout-view" title="Ansicht um 90° im Uhrzeigersinn drehen (Platine bleibt, wie sie ist)">⟳ 90°{viewTurn.rot ? ` (${viewTurn.rot}°)` : ''}</button>
      <button className={viewTurn.flip ? 'on' : ''} onClick={flipView} data-help="layout-view" title="Platine von unten ansehen – gespiegelt, die untere Lage liegt oben (wie „Platine umdrehen“ bei EasyEDA)">{viewTurn.flip ? 'Ansicht: unten' : 'Ansicht: oben'}</button>
    </div>
  )
}

export function LayerBar({ board, work, hidden, pickLayer, toggleVis, hasNetColors, nv, commit, setMsg, setLayerDlg }: {
  board: Board; work: string; hidden: Set<string>; pickLayer(l: string): void; toggleVis(l: string): void; hasNetColors: boolean; nv: ReturnType<typeof useNetView>
  commit(b: Board): void; setMsg(s: string): void; setLayerDlg(k: number): void
}) {
  // Lagen: Kupfer, Bestückungsdruck, Umriss – Klick macht die Lage zur Arbeitslage und wählt das passende Werkzeug
  const roles = layerRoles(board, board.copperLayers)
  const planeHint = board.outline[0]?.length ? suggestPlanes(board) : []
  const layerRows: { l: string; name: string; role?: string; col: string; title: string }[] = [
    ...board.copperLayers.map((l, i) => ({ l, name: cuLabel(l), role: roles[i], col: layerColor(board, l), title: `Leiterbahnen, Vias und Flächen auf dieser Lage (${roles[i]})` })),
    { l: 'F.SilkS', name: 'Druck oben', col: P.silkT, title: 'Bestückungsdruck oben: Klick wählt das Textwerkzeug – auf die Platine klicken und tippen' },
    { l: 'B.SilkS', name: 'Druck unten', col: P.silkBLg, title: 'Bestückungsdruck unten (wird gespiegelt, damit er von unten lesbar ist)' },
    { l: 'Edge.Cuts', name: 'Umriss', col: P.edge, title: 'Platinenumriss: Klick öffnet die Skizze mit Abhängigkeiten und Bemaßung' }
  ]
  return (
    <div className="layerbar" data-help="layout-layers">
      <div className="lbtitle">Lagen</div>
      <div className="lbsegs" title="Anzahl der Kupferlagen – Klick zeigt vorher, was sich ändert">{LAYER_CHOICES.map(k => <button key={k} className={k === board.copperLayers.length ? 'on' : ''} onClick={() => k !== board.copperLayers.length && setLayerDlg(k)}>{k}</button>)}<span>Kupfer</span></div>
      {layerRows.map(r => (
        <div key={r.l} className={r.l === work ? 'lrow on' : 'lrow'} title={r.title} onClick={() => pickLayer(r.l)}>
          <input type="checkbox" checked={!hidden.has(r.l)} title="ein-/ausblenden" onClick={e => e.stopPropagation()} onChange={() => toggleVis(r.l)} />
          <i style={{ background: r.col }} /><span>{r.name}{r.role && r.l.startsWith('In') && <small className="lrole">{r.role}</small>}</span>
        </div>))}
      {hasNetColors && <div className="lrow" data-help="layout-nets" title="Netze mit eigener Farbe (oder Farbe der Netzklasse) in dieser Farbe zeichnen statt in der Lagenfarbe" onClick={() => nv.setColors(o => !o)}>
        <input type="checkbox" checked={nv.colors} onClick={e => e.stopPropagation()} onChange={() => nv.setColors(o => !o)} /><i className="netcols" /><span>Netzfarben</span></div>}
      {planeHint.length > 0 && <button className="lbplanes" title="Flächen über die ganze Platine auf den freien Innenlagen anlegen" onClick={() => { commit(addPlanes(board, planeHint)); setMsg(planeHint.map(p => `${cuLabel(p.layer)}: Fläche ${p.net}`).join(', ') + ' angelegt.') }}>+ {planeHint.map(p => p.net).join(' / ')}-Fläche{planeHint.length > 1 ? 'n' : ''} innen</button>}
    </div>
  )
}
