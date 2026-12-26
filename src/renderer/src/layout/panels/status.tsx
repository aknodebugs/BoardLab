// Layout-Editor: Statuszeile unter der Zeichenfläche – Werkzeug, Auswahl, Hinweis, Maße, Lage, Raster, Maus, offene Verbindungen, Speicherstand
import type { ReactNode, Ref } from 'react'
import type { Board } from '@core/model'
import { fmt, layerName } from '../../util'
import { layerColor, type Tool } from '../geo'

const NAME: Record<Tool, string> = { select: 'Auswahl', route: 'Leiterbahn', via: 'Via', pour: 'Fläche', outline: 'Umriss', cutout: 'Ausschnitt', mark: 'Text', sketch: 'Skizze' }
export function StatusLine({ board, tool, placing, picked, openProps, hint, info, hiddenText, openView, active, grid, coords, open, failed, jump, dirty, savePath }: {
  board: Board; tool: Tool; placing: boolean; picked: number; openProps(): void; hint: ReactNode
  /** Text zur Stelle unter der Maus (Sperrfläche); wird ohne neues Rendern gesetzt */
  info: Ref<HTMLSpanElement>; hiddenText: string; openView(): void; active: string; grid: number; coords: Ref<HTMLSpanElement>
  open: number; /** Regelprüfung ging nicht: weder offen noch verbunden */ failed?: boolean; jump(dir: 1 | -1): void
  /** ungespeicherte Änderungen; undefined = der Editor weiß es nicht */
  dirty?: boolean; savePath?: string | null
}) {
  const b = board.bbox, sized = board.outline.length > 0 && Number.isFinite(b.minX), nets = board.nets.length > 1
  return <div className="le-status" role="status" aria-live="off">
    <b className="tool">{placing ? 'Bauteil' : NAME[tool]}</b>
    <button className="cell sel" disabled={!picked} onClick={openProps} title="Eigenschaften der Auswahl zeigen (E)">{picked} gewählt</button>
    <span className="hint"><span ref={info} className="spot" /><span className="txt" title={typeof hint === 'string' ? hint : undefined}>{hint}</span></span>
    {hiddenText && <button className="cell off" onClick={openView} title={`${hiddenText}. Gesperrtes ist zu sehen, lässt sich aber nicht wählen. Klick öffnet „Anzeige“.`}>{hiddenText}</button>}
    <span className="cell size num" title={sized ? 'Breite × Höhe des Platinenumrisses' : 'Die Platine hat noch keinen Umriss'}>{sized ? `${fmt(b.maxX - b.minX, 1)} × ${fmt(b.maxY - b.minY, 1)} mm` : 'ohne Umriss'}</span>
    <span className="cell lay" title="Aktive Lage (Tasten 1, 2, 3 …)"><i style={{ background: layerColor(board, active) }} />{layerName(active)}</span>
    <span className="cell grd num" title="Raster">{fmt(grid, 3).replace(/0+$/, '').replace(/,$/, '')} mm</span>
    <span className="cell xy num" ref={coords} title="Mausposition, eingerastet; den Nullpunkt stellst du unter „Eigenschaften“ ein">x – y –</span>
    <button className={'cell opn' + (open || failed ? ' warn' : nets ? ' ok' : '')} disabled={!open} onClick={e => jump(e.shiftKey ? -1 : 1)} title={failed ? 'Die Regelprüfung war nicht möglich, der Grund steht in der Seitenleiste' : open ? 'Zur nächsten offenen Verbindung springen (J, rückwärts Umschalt+J)' : nets ? 'Alle Netze sind verbunden' : 'Die Platine hat keine Netze, geprüft werden kann nichts'}>{failed ? 'nicht geprüft' : open ? `${open} offen` : nets ? 'alles verbunden' : 'keine Netze'}</button>
    <span className={'cell sav' + (dirty ? ' warn' : dirty === false ? ' ok' : '')} title={dirty === undefined ? 'Ob alles gespeichert ist, ist hier nicht bekannt' : dirty ? 'Ungespeicherte Änderungen – Strg+S speichert' : savePath ? `Gespeichert in ${savePath}` : 'Keine Änderungen seit dem Öffnen'}>{dirty === undefined ? 'Stand unbekannt' : dirty ? 'nicht gespeichert' : savePath ? 'gespeichert' : 'unverändert'}</span>
  </div>
}
