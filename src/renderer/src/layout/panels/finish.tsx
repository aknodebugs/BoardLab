// Layout-Editor, Seitenleiste: Feinschliff (Teardrops, Via-Stitching) sowie Beschriftung und Logo
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import { isOff } from '@core/edit/labels'
import type { Board, Vec2 } from '@core/model'
import { addTeardrops, logoGraphics, removeStitching, removeTeardrops, stitchCount, stitchVias, teardropCount, SILK_MIN } from '@core/edit/finish'
import type { useLabels } from '../../labelTool'
import { fmt } from '../../util'
import type { Bundle, Route, Tool } from '../geo'
import { num } from '../fields'

/** Feinschliff: Einstellungen und letzte Meldung */
export type Fin = { ratio: number; net: number; pitch: number; stagger: boolean; info: string }
/** Beschriftung: Text, Höhe, Lage, Drehung und ein geladenes Logo */
export type Mark = { text: string; size: number; layer: string; rot: number; logoW: number; logo: string; logoName: string }

export function FinishPanel({ board, commit, onChange, fin, setFin, stitchNet, viaSize, netName, netOptions }: {
  board: Board; commit(b: Board): void; onChange(b: Board): void; fin: Fin; setFin: Dispatch<SetStateAction<Fin>>; stitchNet: number
  viaSize: { d: number; drill: number }; netName(n: number): string; netOptions: ReactNode
}) {
  return <>
    <h3 data-help="layout-finish">Feinschliff</h3>
    <details className="rules">
      <summary>Teardrops{teardropCount(board) ? ` (${teardropCount(board)})` : ''}</summary>
      <label className="field" title="Länge des Übergangs im Verhältnis zur Pad-Breite bzw. zum Via-Durchmesser"><span>Länge</span><select value={fin.ratio} onChange={e => setFin({ ...fin, ratio: +e.target.value })}>{[0.6, 0.8, 1, 1.2, 1.5].map(r => <option key={r} value={r}>{fmt(r * 100, 0)} % der Pad-Breite</option>)}</select></label>
      <div className="row">
        <button onClick={() => { const r = addTeardrops(board, { ratio: fin.ratio, pads: true, vias: true }); commit(r.board); setFin({ ...fin, info: `${r.added} Teardrops gesetzt${r.skipped ? `, ${r.skipped} ausgelassen (Abstand zu fremdem Kupfer)` : ''}.` }) }}>Teardrops setzen</button>
        <button disabled={!teardropCount(board)} onClick={() => { commit(removeTeardrops(board)); setFin({ ...fin, info: 'Teardrops entfernt.' }) }}>Entfernen</button>
      </div>
      <div className="hint">Weicher Übergang von der Leiterbahn auf Pad und Via – weniger Ausschuss bei Bohrversatz, haltbarer bei feinen Bahnen. Nach dem Verschieben von Bahnen neu setzen.</div>
    </details>
    <details className="rules">
      <summary>Via-Stitching{stitchCount(board) ? ` (${stitchCount(board)})` : ''}</summary>
      <label className="field"><span>Netz</span><select value={stitchNet} onChange={e => setFin({ ...fin, net: +e.target.value })}><option value={0}>– wählen –</option>{netOptions}</select></label>
      <label className="field"><span>Raster</span><span className="pair">{num(fin.pitch, pitch => setFin({ ...fin, pitch }), 0.8, 0.5)}<em>mm · Via {fmt(viaSize.d, 2)}/{fmt(viaSize.drill, 2)}</em></span></label>
      <label className="check line"><input type="checkbox" checked={fin.stagger} onChange={e => setFin({ ...fin, stagger: e.target.checked })} />Reihen versetzen</label>
      <div className="row">
        <button disabled={!stitchNet} onClick={() => { const r = stitchVias(board, { net: stitchNet, pitch: fin.pitch, d: viaSize.d, drill: viaSize.drill, stagger: fin.stagger, through: true }); onChange(r.board); setFin({ ...fin, info: r.added ? `${r.added} Vias für ${netName(stitchNet)} gesetzt.` : (r.reason ?? 'Keine Vias gesetzt.') }) }}>Vias setzen</button>
        <button disabled={!stitchCount(board, stitchNet)} onClick={() => { commit(removeStitching(board, stitchNet)); setFin({ ...fin, info: 'Stitching-Vias entfernt.' }) }}>Entfernen</button>
      </div>
      <div className="hint">Verbindet die Flächen des Netzes auf zwei Lagen im Raster – nur dort, wo das Via auf jeder Lage den Regelabstand hält. Maße aus „Via Ø / Bohrung".</div>
    </details>
  </>
}

export function MarkPanel({ board, tool, setTool, pickTool, labs, mark, setMark, setRoute, setBundle, setDraft, setFin, logoFile }: {
  board: Board; tool: Tool; setTool(t: Tool): void; pickTool(t: Tool): void; labs: ReturnType<typeof useLabels>; mark: Mark; setMark: Dispatch<SetStateAction<Mark>>
  setRoute(r: Route | null): void; setBundle(b: Bundle | null): void; setDraft(d: Vec2[] | null): void; setFin: Dispatch<SetStateAction<Fin>>; logoFile: RefObject<HTMLInputElement>
}) {
  const loadLogo = async (file: File | undefined) => {
    if (!file) return
    const text = await file.text()
    try { logoGraphics(text, mark.logoW, mark.layer, { x: 0, y: 0 }); setMark(m => ({ ...m, logo: text, logoName: file.name })); setRoute(null); setBundle(null); setDraft(null); setTool('mark'); setFin(f => ({ ...f, info: '' })) }
    catch (e) { setFin(f => ({ ...f, info: file.name + ': ' + (e as Error).message })) }
  }
  return (
    <details className="rules" open={tool === 'mark' || labs.sel.length > 0 || undefined}>
      <summary>Beschriftung und Logo{board.texts.length ? ` (${board.texts.length})` : ''}</summary>
      <label className="field"><span>Lage</span><select value={mark.layer} onChange={e => setMark({ ...mark, layer: e.target.value })}><option value="F.SilkS">Druck oben</option><option value="B.SilkS">Druck unten</option><option value="F.Cu">Kupfer oben</option><option value="B.Cu">Kupfer unten</option></select></label>
      <div className="row newnet"><input placeholder="Text, z. B. Rev. A  12/2026" value={mark.text} onChange={e => setMark({ ...mark, text: e.target.value })} /><button className={tool === 'mark' && !mark.logo ? 'on' : ''} disabled={!mark.text.trim()} onClick={() => { setMark({ ...mark, logo: '', logoName: '' }); setRoute(null); setBundle(null); setDraft(null); setTool('mark') }}>Platzieren</button></div>
      <label className="field"><span>Höhe / Drehung</span><span className="pair">{num(mark.size, size => setMark({ ...mark, size }), 0.5, 0.1)}<select value={mark.rot} onChange={e => setMark({ ...mark, rot: +e.target.value })}>{[0, 90, 180, 270].map(r => <option key={r} value={r}>{r}°</option>)}</select></span></label>
      {mark.layer.endsWith('SilkS') && mark.size < SILK_MIN.height && <div className="advice">Unter {fmt(SILK_MIN.height, 1)} mm Höhe wird Bestückungsdruck bei den meisten Fertigern unleserlich.</div>}
      <label className="field" title="Das Logo wird auf diese Breite skaliert"><span>Logo: Breite</span><span className="pair">{num(mark.logoW, logoW => setMark({ ...mark, logoW }), 2, 1)}<em>mm</em></span></label>
      <div className="row"><button className={tool === 'mark' && mark.logo ? 'wide on' : 'wide'} onClick={() => logoFile.current?.click()} title="Geschlossene Konturen der Zeichnung werden gefüllt, Innenkonturen bleiben frei">Logo aus SVG oder DXF …</button></div>
      <input ref={logoFile} type="file" accept=".svg,.dxf" style={{ display: 'none' }} onChange={e => { loadLogo(e.target.files?.[0]); e.target.value = '' }} />
      {board.texts.length > 0 && <div className="list pours">{board.texts.map((t, i) => <div key={i} className={labs.sel.some(l => l.k === 'text' && l.i === i) ? 'item on' : 'item'} onClick={() => { pickTool('select'); labs.setSel([{ k: 'text', i }]) }}><span>{t.text.split('\n')[0].slice(0, 28) || '–'}</span><small>{t.layer.startsWith('B.') ? 'unten' : 'oben'}{t.layer.endsWith('.Cu') ? ' Cu' : ''}{isOff(t.layer) ? ' · ausgeblendet' : ''}</small></div>)}</div>}
      {labs.panel}
      <div className="row">
        <button title="Alle Bezeichner neben ihr Bauteil setzen, wo sie keine Pads und keine andere Beschriftung überdecken" onClick={() => labs.arrange()}>Bezeichner ordnen</button>
        <button title="Alle Bezeichner auswählen – dann gemeinsam Höhe, Strich oder Seite ändern" onClick={() => { pickTool('select'); labs.selectAll(l => l.k === 'ref') }}>Alle Bezeichner wählen</button>
      </div>
      <div className="hint">Texte, Bezeichner und Logos lassen sich auf der Platine anklicken: ziehen, Eckgriff für die Größe, R dreht, W wechselt die Seite (unten gespiegelt), Doppelklick ändert den Text.</div>
    </details>
  )
}
