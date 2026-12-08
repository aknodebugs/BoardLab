// Layout-Editor, Seitenleiste: Platinenumriss – Rechteck, frei zeichnen, Ausschnitte, Ecken abrunden und Umriss aus SVG/DXF
import type { RefObject } from 'react'
import type { Board, Vec2 } from '@core/model'
import { removeCutout, roundedOutline, setOutline } from '@core/edit/edit'
import { roundAllCorners } from '@core/edit/fillet'
import { applyOutline, importOutline } from '@core/import/outlineFile'
import { fmt } from '../../util'
import type { Tool } from '../geo'
import { num } from '../fields'

export function OutlinePanel({ board, commit, tool, setTool, pickTool, draft, setDraft, fillet, setFillet, rect, setRect, olWidth, setOlWidth, olInfo, setOlInfo, olFile, fit, setMsg }: {
  board: Board; commit(b: Board): void; tool: Tool; setTool(t: Tool): void; pickTool(t: Tool): void; draft: Vec2[] | null; setDraft(d: Vec2[] | null): void
  fillet: { on: boolean; r: number }; setFillet(f: { on: boolean; r: number }): void; rect: { w: number; h: number; r: number }; setRect(r: { w: number; h: number; r: number }): void
  olWidth: number; setOlWidth(n: number): void; olInfo: { err?: boolean; text: string } | null; setOlInfo(i: { err?: boolean; text: string } | null): void
  olFile: RefObject<HTMLInputElement>; fit(): void; setMsg(s: string): void
}) {
  /** Umriss samt Ausschnitten aus einer SVG- oder DXF-Zeichnung übernehmen; die linke obere Ecke bleibt, wo die Platine bisher beginnt. */
  const loadOutline = async (f: File | undefined) => {
    if (!f) return
    try {
      const o = importOutline(await f.text(), olWidth)
      const at = { x: Number.isFinite(board.bbox.minX) ? board.bbox.minX : 0, y: Number.isFinite(board.bbox.minY) ? board.bbox.minY : 0 }
      commit(applyOutline(board, o, at)); setTimeout(fit)
      setOlInfo({ text: `${f.name}: ${fmt(o.width, 2)} × ${fmt(o.height, 2)} mm, ${o.outline.length} Ecken${o.cutouts.length ? `, ${o.cutouts.length} ${o.cutouts.length === 1 ? 'Ausschnitt' : 'Ausschnitte'}` : ''}. ${o.notes.join(' ')}` })
    } catch (e) { setOlInfo({ err: true, text: (e as Error).message }) }
  }
  return <>
    {tool === 'outline' || tool === 'cutout' ? <>
      <h3 data-help="layout-outline">Platinenumriss</h3>
      <dl className="kv"><dt>Größe</dt><dd>{fmt(board.bbox.maxX - board.bbox.minX, 2)} × {fmt(board.bbox.maxY - board.bbox.minY, 2)} mm</dd><dt>Ecken</dt><dd>{board.outline[0]?.length ?? 0}</dd><dt>Ausschnitte</dt><dd>{Math.max(0, board.outline.length - 1)}</dd></dl>
      <label className="field"><span>Rechteck B × H</span><span className="pair">{num(rect.w, w => setRect({ ...rect, w }), 3, 1)}{num(rect.h, h => setRect({ ...rect, h }), 3, 1)}</span></label>
      <label className="field"><span>Eckenradius</span><span className="pair">{num(rect.r, r => setRect({ ...rect, r }), 0, 0.5)}<em>mm</em></span></label>
      <div className="row">
        <button onClick={() => { const x = Number.isFinite(board.bbox.minX) ? board.bbox.minX : 0, y = Number.isFinite(board.bbox.minY) ? board.bbox.minY : 0; commit(setOutline(board, roundedOutline(x, y, rect.w, rect.h, rect.r))); setTimeout(fit) }}>Rechteck setzen</button>
        <button className={draft && tool === 'outline' ? 'on' : ''} onClick={() => { setTool('outline'); setDraft(draft && tool === 'outline' ? null : []) }}>Frei zeichnen</button>
      </div>
      <div className="row">
        <button className={tool === 'cutout' ? 'on' : ''} onClick={() => { setFillet({ ...fillet, on: false }); if (tool === 'cutout') pickTool('outline'); else { setTool('cutout'); setDraft([]) } }}>Ausschnitt zeichnen</button>
        {board.outline.length > 1 && <button onClick={() => commit(removeCutout(board, board.outline.length - 1))}>Letzten Ausschnitt löschen</button>}
      </div>
      <h3 data-help="layout-fillet">Ecken abrunden</h3>
      <label className="field" data-help="layout-fillet" title="Radius der Rundung. 0 macht eine runde Ecke wieder spitz."><span>Radius</span><span className="pair">{num(fillet.r, r => setFillet({ ...fillet, r }), 0, 0.5)}<em>mm</em></span></label>
      <div className="row" data-help="layout-fillet">
        <button className={fillet.on && tool === 'outline' ? 'on' : ''} title="Danach auf eine Ecke klicken – wie Abrunden im CAD" onClick={() => { if (tool !== 'outline') pickTool('outline'); setDraft(null); setFillet({ ...fillet, on: !(fillet.on && tool === 'outline') }); setMsg('') }}>Ecke anklicken</button>
        <button disabled={fillet.r <= 0} title="Alle spitzen Ecken von Umriss und Ausschnitten mit diesem Radius runden" onClick={() => { const r = roundAllCorners(board, fillet.r); setMsg(r.done ? `${r.done} ${r.done === 1 ? 'Ecke' : 'Ecken'} mit R ${fmt(fillet.r, 2)} mm gerundet` + (r.skipped ? `, ${r.skipped} übersprungen (Kanten zu kurz für diesen Radius).` : '.') : r.skipped ? `Keine Ecke gerundet: an ${r.skipped} Ecken sind die Kanten zu kurz für R ${fmt(fillet.r, 2)} mm.` : 'Keine spitzen Ecken mehr – alle sind schon rund.'); if (r.done) commit(r.board) }}>Alle Ecken runden</button>
      </div>
      <label className="field" title="Die Zeichnung wird auf diese Breite skaliert. 0 übernimmt die Größe aus der Datei."><span>Zeichnung: Breite</span><span className="pair">{num(olWidth, setOlWidth, 0, 1)}<em>{olWidth ? 'mm' : '0 = wie gezeichnet'}</em></span></label>
      <div className="row"><button className="wide" onClick={() => olFile.current?.click()} title="Umriss und Ausschnitte aus einer Zeichnung übernehmen – für frei geformte Platinen">Umriss aus SVG oder DXF …</button></div>
      <input ref={olFile} type="file" accept=".svg,.dxf" style={{ display: 'none' }} onChange={e => { loadOutline(e.target.files?.[0]); e.target.value = '' }} />
      {olInfo && <div className={olInfo.err ? 'advice' : 'hint'}>{olInfo.text}</div>}
      <div className="hint">Die größte geschlossene Kontur der Zeichnung wird der Umriss, alle Konturen darin werden Ausschnitte. Kurven werden in kurze Geradenstücke zerlegt.</div>
      <div className="hint">Rundungen werden als feine Geradenstücke (höchstens 0,15 mm) gespeichert – Gerber, Fräskontur und STEP-Export sind damit glatt. Eine runde Ecke lässt sich später mit neuem Radius anklicken.</div>
    </> : null}
  </>
}
