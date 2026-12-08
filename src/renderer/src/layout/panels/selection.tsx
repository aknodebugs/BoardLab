// Layout-Editor, Seitenleiste oben: Einstellungen (Raster, Breite, Via, Schieben/Ausweichen) und die Auswahl mit Position, Breite, Mäander und Netz je Pad
import type { ReactNode } from 'react'
import type { Board, Footprint, Track, Vec2, Via } from '@core/model'
import { isFiducial, isTestPoint } from '@core/model'
import { moveItems, rotateFootprint, setPadNet, trackRun, usualWidth, type Pick } from '@core/edit/edit'
import { meanderForLength, meanderPoints, pathLength, type MeanderOptions } from '@core/edit/routeTools'
import { netRules, type DesignRules } from '@core/rules'
import { fmt, layerName } from '../../util'
import { WIDTHS, type Route, type Tool } from '../geo'
import { num, r3 } from '../fields'

/** Einstellungen des Mäanders in der Seitenleiste */
export type Mea = { open: boolean; amp: number; pitch: number; sides: MeanderOptions['sides']; chamfer: boolean; target: number }

/** Mäander an einer einzelnen geraden Leiterbahn: Optionen, Vorschau und Länge */
export function meanderPreview(board: Board, check: { rules: DesignRules }, tool: Tool, tr: Track | null, mea: Mea) {
  // Mäander an einer einzelnen geraden Leiterbahn
  const meaTrack = tool === 'select' && tr && !tr.m ? tr : null
  const meaClr = meaTrack ? (netRules(board, check.rules)[meaTrack.net]?.clearance ?? check.rules.clearance) : 0
  const meaMin = meaTrack ? Math.ceil((meaTrack.w + meaClr) * 20 - 1e-9) / 20 : 0
  const meaOpt: MeanderOptions | null = meaTrack ? { amp: mea.amp, pitch: Math.max(mea.pitch || Math.max(meaMin, meaTrack.w * 2), 0.05), sides: mea.sides, chamfer: mea.chamfer } : null
  const meaFit = meaTrack && meaOpt && mea.target > 0 ? meanderForLength(meaTrack.a, meaTrack.b, meaOpt, mea.target, mea.amp) : null
  const meaUse: MeanderOptions | null = meaOpt ? { ...meaOpt, amp: meaFit ? meaFit.amp : meaOpt.amp } : null
  const meaPts = mea.open && meaTrack && meaUse && meaUse.amp > 0 ? meanderPoints(meaTrack.a, meaTrack.b, meaUse) : null
  const meaLen = meaPts ? pathLength(meaPts) : 0
  return { meaTrack, meaClr, meaMin, meaOpt, meaFit, meaUse, meaPts, meaLen }
}

export function SettingsPanel({ board, grid, setGrid, width, setWidth, route, setRoute, viaSize, setViaSize, shove, setShove, avoid, setAvoid, pgap, setPgap }: {
  board: Board; grid: number; setGrid(g: number): void; width: number; setWidth(w: number): void; route: Route | null; setRoute(r: Route | null): void
  viaSize: { d: number; drill: number }; setViaSize(v: { d: number; drill: number }): void; shove: boolean; setShove(b: boolean): void
  avoid: boolean; setAvoid(b: boolean): void; pgap: number; setPgap(g: number): void
}) {
  return <>
    <h3 data-help="layout-route">Einstellungen</h3>
    <label className="field"><span>Raster</span><select value={grid} onChange={e => setGrid(+e.target.value)}>{[0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54].map(g => <option key={g} value={g}>{fmt(g, 3).replace(/0+$/, '').replace(/,$/, '')} mm</option>)}</select></label>
    <label className="field"><span>Leiterbahnbreite</span><select value={width} title="Beim Verlegen ändern + und − die Breite ab dem nächsten Knick" onChange={e => { const w = +e.target.value; setWidth(w); if (route) setRoute({ ...route, w: w || usualWidth(board, route.net) }) }}><option value={0}>wie im Netz üblich</option>{WIDTHS.map(w => <option key={w} value={w}>{fmt(w, 2)} mm</option>)}</select></label>
    <label className="field"><span>Via Ø / Bohrung</span><span className="pair">{num(viaSize.d, d => setViaSize({ ...viaSize, d }), 0.3)}{num(viaSize.drill, drill => setViaSize({ ...viaSize, drill }), 0.15)}</span></label>

    <label className="check line" data-help="layout-shove" title="Fremde Leiterbahnen auf derselben Lage werden im Regelabstand zur Seite geschoben (immer 45°), statt dass die neue Bahn ausweichen muss. Pads, Vias und die Platinenkante bleiben fest."><input type="checkbox" checked={shove} onChange={e => setShove(e.target.checked)} />Fremde Bahnen wegschieben (Push-and-Shove)</label>
    <label className="check line" title="Beim Verlegen läuft die Leiterbahn im Regelabstand um fremdes Kupfer herum, statt hindurch"><input type="checkbox" checked={avoid} onChange={e => setAvoid(e.target.checked)} />Hindernissen ausweichen</label>
    <label className="field" title="Freier Abstand zwischen den Bahnen beim parallelen Verlegen (Umschalt+Klick auf mehrere Startpunkte)"><span>Abstand parallel</span><select value={pgap} onChange={e => setPgap(+e.target.value)}><option value={0}>aus den Regeln</option>{[0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.8, 1, 1.27, 2, 2.54].map(w => <option key={w} value={w}>{fmt(w, 2)} mm</option>)}</select></label>
  </>
}

export function SelectionPanel({ board, commit, picks, one, fp, tr, vi, xyFields, netName, netOptions, setSelWidth, grid, shift, setShift, origin, setOrigin,
  rotateSel, flipSel, goSchematic, onProbe, setSel, del, mea, setMea, m, insertMeander, newNet, setNewNet, makeNet }: {
  board: Board; commit(b: Board): void; picks: Pick[]; one: Pick | null; fp: Footprint | null; tr: Track | null; vi: Via | null
  xyFields(p: Vec2, set: (q: Vec2) => void): ReactNode; netName(n: number): string; netOptions: ReactNode; setSelWidth(w: number): void
  grid: number; shift: Vec2; setShift(v: Vec2): void; origin: 'bl' | 'tl' | 'abs'; setOrigin(o: 'bl' | 'tl' | 'abs'): void
  rotateSel(deg: number): void; flipSel(): void; goSchematic?(): void; onProbe?(ref: string): void; setSel(p: Pick[]): void; del(): void
  mea: Mea; setMea(m: Mea): void; m: ReturnType<typeof meanderPreview>; insertMeander(): void; newNet: string; setNewNet(s: string): void; makeNet(): void
}) {
  const { meaTrack, meaOpt, meaPts, meaLen, meaFit, meaClr } = m
  return <>
    <h3 data-help="layout-move">Auswahl</h3>
    {!picks.length && <div className="hint">Nichts ausgewählt.</div>}
    {picks.length > 1 && <div className="hint">{picks.length} Elemente ausgewählt.</div>}
    {fp && one && <><dl className="kv"><dt>Bauteil</dt><dd>{fp.ref || '–'} · {fp.value}</dd><dt>Seite</dt><dd>{fp.side === 'top' ? 'oben' : 'unten'}</dd><dt>Pads</dt><dd>{fp.pads.length}</dd></dl>
      <label className="field" data-help="layout-coords" title="Ursprung des Bauteils auf genaue Koordinaten setzen – angeschlossene Leiterbahnen gehen mit"><span>Position X / Y</span>{xyFields(fp.at, q => { const d = { x: q.x - fp.at.x, y: q.y - fp.at.y }; if (d.x || d.y) commit(moveItems(board, [one], d)) })}</label>
      <label className="field" data-help="layout-coords"><span>Drehung</span><span className="pair"><input type="number" step={90} value={r3(((fp.rot % 360) + 360) % 360)} onChange={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v) && v !== fp.rot) commit(rotateFootprint(board, one.i, v - fp.rot)) }} /><em>°</em></span></label></>}
    {fp && ((isTestPoint(fp) && fp.excludeFromBom) || isFiducial(fp)) && <div className="hint">{isFiducial(fp) ? 'Passermarke – Umgebung frei von Kupfer und Druck halten.' : 'Prüfpunkt – steht nicht in Stückliste und Bestückungsliste.'}</div>}
    {tr && <dl className="kv"><dt>Leiterbahn</dt><dd>{netName(tr.net)}</dd><dt>Lage</dt><dd>{layerName(tr.layer)}</dd><dt>Breite</dt><dd>{fmt(tr.w, 2)} mm</dd><dt>Länge</dt><dd>{fmt(Math.hypot(tr.a.x - tr.b.x, tr.a.y - tr.b.y), 2)} mm</dd></dl>}
    {picks.some(p => p.k === 'track') && (() => {
      const ts = picks.filter(p => p.k === 'track').map(p => board.tracks[p.i]).filter(Boolean)
      const ws = [...new Set(ts.map(t => t.w))].sort((a, b) => a - b), len = ts.reduce((s, t) => s + Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y), 0)
      return <div className="widthbox" data-help="layout-width">
        <div className="hint">{ts.length > 1 ? `${ts.length} Stücke, ${fmt(len, 1)} mm lang` : 'Ein Stück'} · Breite {ws.length === 1 ? fmt(ws[0], 2) : `${fmt(ws[0], 2)}–${fmt(ws[ws.length - 1], 2)}`} mm</div>
        <div className="libchips">{WIDTHS.map(w => <button key={w} className={ws.length === 1 && Math.abs(ws[0] - w) < 1e-9 ? 'on' : ''} onClick={() => setSelWidth(w)}>{fmt(w, 2)}</button>)}</div>
        <label className="field"><span>Breite</span><span className="pair"><input type="number" min={0.05} step={0.05} key={ws.join()} defaultValue={ws.length === 1 ? ws[0] : ''} placeholder="mm" onKeyDown={e => { if (e.key === 'Enter') { const n = parseFloat((e.target as HTMLInputElement).value.replace(',', '.')); if (n > 0) setSelWidth(n) } }} onBlur={e => { const n = parseFloat(e.target.value.replace(',', '.')); if (n > 0 && !(ws.length === 1 && Math.abs(ws[0] - n) < 1e-9)) setSelWidth(n) }} /><em>mm · + / −</em></span></label>
      </div>
    })()}
    {vi && <dl className="kv"><dt>Via</dt><dd>{netName(vi.net)}</dd><dt>Ø / Bohrung</dt><dd>{fmt(vi.d, 2)} / {fmt(vi.drill, 2)} mm</dd></dl>}
    {vi && one && <label className="field" data-help="layout-coords"><span>Position X / Y</span>{xyFields(vi.at, q => { const d = { x: q.x - vi.at.x, y: q.y - vi.at.y }; if (d.x || d.y) commit(moveItems(board, [one], d)) })}</label>}
    {picks.length > 0 && <div className="row" data-help="layout-coords" title="Alles Gewählte um genau diesen Weg verschieben (in Richtung der Koordinaten)">
      <span className="pair"><input type="number" step={grid} value={shift.x} onChange={e => setShift({ ...shift, x: parseFloat(e.target.value) || 0 })} title="um X mm" /><input type="number" step={grid} value={shift.y} onChange={e => setShift({ ...shift, y: parseFloat(e.target.value) || 0 })} title="um Y mm" /></span>
      <button disabled={!shift.x && !shift.y} onClick={() => { const d = origin === 'bl' ? { x: shift.x, y: -shift.y } : shift; commit(moveItems(board, picks, d)) }}>Verschieben um</button></div>}
    <label className="field" data-help="layout-coords" title="Bezugspunkt aller Koordinaten in Feldern und Statuszeile"><span>Nullpunkt</span><select value={origin} onChange={e => setOrigin(e.target.value as 'bl' | 'tl' | 'abs')}>
      <option value="bl">Platine links unten (y nach oben)</option><option value="tl">Platine links oben (y nach unten)</option><option value="abs">absolut wie in der Datei</option></select></label>
    {picks.length > 0 && <div className="row">
      {picks.some(p => p.k === 'fp') && <button onClick={() => rotateSel(90)}>90° drehen</button>}
      {picks.some(p => p.k === 'fp') && <button onClick={flipSel} title="Auf die andere Platinenseite setzen (W)">Seite wechseln</button>}
      {fp?.ref && goSchematic && board.schematic?.symbols.some(x => x.ref === fp.ref) && <button onClick={() => { onProbe?.(fp.ref); goSchematic() }} title="Dieses Bauteil im Schaltplan zeigen">Im Schaltplan</button>}
      {tr && <button onClick={() => setSel(trackRun(board, one!.i).map(i => ({ k: 'track' as const, i })))}>Ganzen Zug wählen</button>}
      <button onClick={del}>Löschen</button>
    </div>}
    {meaTrack && meaOpt && <details className="rules" open={mea.open} onToggle={e => { const o = (e.target as HTMLDetailsElement).open; if (o !== mea.open) setMea({ ...mea, open: o }) }}>
      <summary>Mäander (Zickzack)</summary>
      <label className="field"><span>{mea.target > 0 ? 'Ausschlag höchstens' : 'Ausschlag'}</span><span className="pair">{num(mea.amp, amp => setMea({ ...mea, amp }), 0.1, 0.1)}<em>mm je Seite</em></span></label>
      <label className="field"><span>Schenkelabstand</span><span className="pair"><input type="number" min={0} step={0.05} value={mea.pitch} onChange={e => { const n = parseFloat(e.target.value); setMea({ ...mea, pitch: Number.isFinite(n) && n > 0 ? n : 0 }) }} /><em>{mea.pitch ? 'mm' : `0 = ${fmt(meaOpt.pitch, 2)} mm`}</em></span></label>
      <label className="field"><span>Seite</span><select value={mea.sides} onChange={e => setMea({ ...mea, sides: e.target.value as MeanderOptions['sides'] })}><option value="both">beide</option><option value="left">nur links</option><option value="right">nur rechts</option></select></label>
      <label className="field"><span>Ziellänge</span><span className="pair"><input type="number" min={0} step={0.5} value={mea.target} onChange={e => { const n = parseFloat(e.target.value); setMea({ ...mea, target: Number.isFinite(n) && n > 0 ? n : 0 }) }} /><em>{mea.target ? 'mm' : '0 = aus'}</em></span></label>
      <label className="check line"><input type="checkbox" checked={mea.chamfer} onChange={e => setMea({ ...mea, chamfer: e.target.checked })} />Ecken abschrägen</label>
      <div className="hint">{meaPts && meaPts.length > 2 ? `Aus ${fmt(Math.hypot(meaTrack.a.x - meaTrack.b.x, meaTrack.a.y - meaTrack.b.y), 2)} mm werden ${fmt(meaLen, 2)} mm${meaFit ? ` (Ausschlag ${fmt(meaFit.amp, 2)} mm)` : ''}.` : 'Die Leiterbahn ist für diesen Schenkelabstand zu kurz.'}{meaOpt.pitch < meaTrack.w + meaClr - 1e-9 ? ` Achtung: Schenkelabstand unter Breite + Regelabstand (${fmt(meaTrack.w + meaClr, 2)} mm).` : ''}{meaFit && meaFit.length < mea.target - 0.05 ? ' Die Ziellänge wird mit diesem Ausschlag nicht erreicht.' : ''}</div>
      <button className="wide" disabled={!meaPts || meaPts.length <= 2} onClick={insertMeander}>Mäander einfügen</button>
    </details>}
    {fp && one && fp.pads.some(p => p.type !== 'np_thru') && <>
      <div className="hint">Netz je Pad. Eine Leiterbahn, die auf einem Pad ohne Netz endet, weist es automatisch zu.</div>
      <div className="list padnets">{fp.pads.map((p, pi) => p.type === 'np_thru' ? null : <div key={pi} className="item"><span>Pad {p.num || '–'}</span>
        <select value={p.net} onChange={e => commit(setPadNet(board, one.i, pi, +e.target.value))}><option value={0}>– kein Netz –</option>{netOptions}</select></div>)}</div>
      <div className="row newnet"><input placeholder="Neues Netz, z. B. VBUS" value={newNet} onChange={e => setNewNet(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') makeNet() }} /><button disabled={!newNet.trim()} onClick={makeNet}>Anlegen</button></div>
    </>}
  </>
}
