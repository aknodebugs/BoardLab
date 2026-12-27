// Layout-Editor: Kopfleiste (Lage, Breite, Verhalten, Raster, Ansicht) und Werkzeugleiste unten, dazu der Rahmen der linken Tafel
import { useEffect, useRef, type ReactNode } from 'react'
import type { Board } from '@core/model'
import { fmt, layerName } from '../../util'
import { WIDTHS, layerColor, type Tool } from '../geo'
import { MODES, modeOf, type WidthInfo } from '../width'
import { PANEL_MAX, PANEL_MIN, PANEL_STD, type LeftTab } from '../prefs'
import { Glyph, type GlyphName } from './glyphs'

/** Nach einer Wahl mit der Maus gibt das Feld den Fokus zurück, sonst blätterten L, S oder V darin statt das Werkzeug zu wechseln */
let byMouse = false
const pickField = { onPointerDown: () => { byMouse = true }, onKeyDown: () => { byMouse = false } }
const done = (e: React.ChangeEvent<HTMLSelectElement>) => { if (byMouse) e.currentTarget.blur() }
const short = (v: number) => fmt(v, 3).replace(/0+$/, '').replace(/,$/, '')
export const GRIDS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 1.27, 2.54]

export function TopBar({ board, active, pickActive, routing, width, info, setWidth, shove, avoid, setMode, grid, setGrid, canUndo, undo, canRedo, redo, fit, turnView, viewTurn, flipView, split, onSplit }: {
  split?: boolean; onSplit?(): void
  board: Board; active: string; pickActive(l: string): void; routing: boolean; width: number; info: WidthInfo; setWidth(w: number): void
  shove: boolean; avoid: boolean; setMode(shove: boolean, avoid: boolean): void; grid: number; setGrid(g: number): void
  canUndo: boolean; undo(): void; canRedo: boolean; redo(): void; fit(): void; turnView(deg: number): void; viewTurn: { rot: number; flip: boolean }; flipView(): void
}) {
  const mode = modeOf(shove, avoid)
  return <div className="le-top">
    <div className="le-grp">
      <button className="ib" disabled={!canUndo} onClick={undo} title="Rückgängig (Strg+Z)" aria-label="Rückgängig"><Glyph name="undo" /></button>
      <button className="ib" disabled={!canRedo} onClick={redo} title="Wiederholen (Strg+Y)" aria-label="Wiederholen"><Glyph name="redo" /></button>
    </div>
    <div className="le-grp main">
      <label className="le-pick" title="Aktive Lage: Hier entstehen neue Leiterbahnen und Flächen (Tasten 1, 2, 3 … oder Bild auf / Bild ab)"><i style={{ background: layerColor(board, active) }} /><select {...pickField} aria-label="Aktive Lage" value={active} disabled={routing} onChange={e => { pickActive(e.target.value); done(e) }}>{board.copperLayers.map(l => <option key={l} value={l}>{layerName(l)}</option>)}</select></label>
      <label className="le-pick" data-help="layout-width" title={`Breite der nächsten Bahn: ${short(info.w)} mm. ${info.why} Beim Verlegen ändern + und − die Breite ab dem nächsten Knick.`}>
        <span className="val">{short(info.w)} mm<em>{info.from}</em></span>
        <select {...pickField} className="over" aria-label={`Leiterbahnbreite, jetzt ${short(info.w)} mm, ${info.from}`} value={width} onChange={e => { setWidth(+e.target.value); done(e) }}><option value={0}>wie im Netz üblich</option>{(width && !WIDTHS.includes(width) ? [...WIDTHS, width].sort((a, b) => a - b) : WIDTHS).map(w => <option key={w} value={w}>{fmt(w, 2)} mm</option>)}</select></label>
      <label className="le-pick" data-help="layout-shove" title={`Beim Verlegen – ${mode.label}: ${mode.why}`}><select {...pickField} aria-label="Verhalten beim Verlegen" value={mode.id} onChange={e => { const m = MODES.find(x => x.id === e.target.value)!; setMode(m.shove, m.avoid); done(e) }}>{MODES.map(m => <option key={m.id} value={m.id} title={m.why}>{m.label}</option>)}</select></label>
      <label className="le-pick" title="Raster: Darauf rasten Bauteile, Knicke und Vias ein"><span className="cap">Raster</span><select {...pickField} aria-label="Raster" value={grid} onChange={e => { setGrid(+e.target.value); done(e) }}>{GRIDS.map(g => <option key={g} value={g}>{short(g)} mm</option>)}</select></label>
    </div>
    <div className="le-grp">
      {onSplit && <button className={split ? 'ib on' : 'ib'} aria-pressed={!!split} onClick={onSplit} data-help="split-view" title={split ? 'Geteilte Ansicht schließen' : 'Schaltplan daneben zeigen'} aria-label="Geteilte Ansicht"><Glyph name="split" /></button>}
      <button className="ib" onClick={fit} title="Ganze Platine zeigen (F)" aria-label="Einpassen"><Glyph name="fit" /></button>
      <button className="ib" onClick={() => turnView(90)} data-help="layout-view" title={`Ansicht um 90° im Uhrzeigersinn drehen – die Platine bleibt, wie sie ist${viewTurn.rot ? `. Jetzt ${viewTurn.rot}°` : ''}`} aria-label="Ansicht drehen"><Glyph name="turn" />{viewTurn.rot ? <small>{viewTurn.rot}°</small> : null}</button>
      <button className={viewTurn.flip ? 'ib on' : 'ib'} aria-pressed={viewTurn.flip} onClick={flipView} data-help="layout-view" title={viewTurn.flip ? 'Ansicht von unten (gespiegelt) – Klick zeigt die Platine wieder von oben' : 'Platine von unten ansehen – gespiegelt, die untere Lage liegt oben'} aria-label="Von unten ansehen"><Glyph name="flip" />{viewTurn.flip && <small>unten</small>}</button>
    </div>
  </div>
}

export function ToolBar({ tool, pickTool, setSkLayer, work, startText, mark, active, placing, openLibrary, canDel, del, zoom }: {
  tool: Tool; pickTool(t: Tool): void; setSkLayer(l: string): void; work: string; startText(l: string): void; mark: { logo: string }; active: string; placing: unknown; openLibrary(): void
  canDel: boolean; del(): void; zoom(f: number): void
}) {
  const T = (on: boolean, g: GlyphName, label: string, k: string, help: string, tip: string, run: () => void) =>
    <button className={on ? 'on' : ''} aria-pressed={on} onClick={run} data-help={help} title={`${tip} (${k})`}><Glyph name={g} /><span>{label}</span><kbd>{k}</kbd></button>
  return <>
    <div className="viewbar le-tools" role="toolbar" aria-label="Werkzeuge">
      {T(tool === 'select' && !placing, 'select', 'Auswahl', 'S', 'layout-move', 'Auswählen und verschieben', () => pickTool('select'))}
      {T(tool === 'route', 'route', 'Leiterbahn', 'L', 'layout-route', 'Leiterbahn verlegen', () => pickTool('route'))}
      {T(tool === 'via', 'via', 'Via', 'V', 'layout-route', 'Via setzen', () => pickTool('via'))}
      {T(tool === 'pour', 'pour', 'Fläche', 'P', 'layout-pour', 'Kupferfläche zeichnen', () => pickTool('pour'))}
      {T(tool === 'outline' || tool === 'cutout', 'outline', 'Umriss', 'U', 'layout-outline', 'Platinenumriss bearbeiten', () => pickTool('outline'))}
      {T(tool === 'sketch', 'sketch', 'Skizze', 'X', 'sketch', 'Skizzieren wie im CAD: Linien, Bögen, Abhängigkeiten, Bemaßung – auf Umriss oder Bestückungsdruck', () => { setSkLayer(work.endsWith('SilkS') ? work : 'Edge.Cuts'); pickTool('sketch') })}
      {T(tool === 'mark' && !mark.logo, 'text', 'Text', 'T', 'layout-layers', 'Beschriftung: auf die Platine klicken und tippen', () => startText(work.endsWith('SilkS') ? work : active === 'B.Cu' ? 'B.SilkS' : 'F.SilkS'))}
      {T(!!placing, 'part', 'Bauteil …', 'B', 'layout-move', 'Bauteil aus der Bibliothek auf die Platine setzen', openLibrary)}
      <span className="sep" />
      <button className="ib" disabled={!canDel} onClick={del} title="Auswahl löschen (Entf)" aria-label="Auswahl löschen"><Glyph name="del" /></button>
    </div>
    <div className="le-grp le-zoom">
      <button className="ib" onClick={() => zoom(1 / 1.4)} title="Verkleinern (Mausrad)" aria-label="Verkleinern"><Glyph name="zout" /></button>
      <button className="ib" onClick={() => zoom(1.4)} title="Vergrößern (Mausrad)" aria-label="Vergrößern"><Glyph name="zin" /></button>
    </div>
  </>
}

const TABS: [LeftTab, string, GlyphName, string][] = [['props', 'Eigenschaften', 'props', 'Position, Breite, Netz und Maße der Auswahl (E)'], ['view', 'Anzeige', 'layers', 'Lagen, Objekte und Auswahlfilter (A)'], ['nets', 'Netze', 'nets', 'Alle Netze mit Länge, Vias und Stand (N)']]
/**
 * Linke Tafel. Bei genug Platz steht sie neben der Zeichenfläche, ihre Breite lässt sich ziehen; in schmalen Fenstern (compact) bleibt
 * ein Streifen mit den drei Reitern, und die Tafel legt sich beim Öffnen über die Zeichenfläche, ohne etwas zu verschieben.
 */
export function LeftPanel({ tab, open, compact, w, setTab, setOpen, setW, sel, mark, children }: {
  tab: LeftTab; open: boolean; compact: boolean; w: number; setTab(t: LeftTab): void; setOpen(o: boolean): void; setW(w: number): void
  /** Zahl der gewählten Teile und Hinweispunkt an „Anzeige" (etwas ist ausgeblendet oder gefiltert) */
  sel: number; mark: string; children: ReactNode
}) {
  const box = useRef<HTMLElement>(null), body = useRef<HTMLDivElement>(null)
  useEffect(() => { if (body.current) body.current.scrollTop = 0 }, [tab])
  const go = (t: LeftTab) => { if (open && t === tab) setOpen(false); else { setTab(t); setOpen(true) } }
  const dot = (t: LeftTab) => t === 'props' && sel ? <em className="cnt">{sel > 99 ? '99+' : sel}</em> : t === 'view' && mark ? <em className="dot" title={mark} /> : null
  const keys = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex(x => x[0] === tab), d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!d) return
    e.preventDefault(); const n = TABS[(i + d + 3) % 3][0]; setTab(n); (e.currentTarget.querySelector(`[data-tab="${n}"]`) as HTMLElement | null)?.focus()
  }
  const grab = (e: React.PointerEvent) => {
    e.preventDefault(); const x0 = e.clientX, w0 = box.current!.offsetWidth, el = e.currentTarget as HTMLElement; el.setPointerCapture(e.pointerId)
    const mv = (q: PointerEvent) => setW(w0 + q.clientX - x0), end = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end) }
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  const strip = <div className="le-strip" role="tablist" aria-orientation="vertical" onKeyDown={keys}>
    {TABS.map(([t, label, g, tip]) => <button key={t} data-tab={t} role="tab" aria-selected={open && t === tab} className={open && t === tab ? 'on' : ''} title={`${label}: ${tip}`} aria-label={label} onClick={() => go(t)}><Glyph name={g} />{dot(t)}</button>)}
    {!compact && <><span className="grow" /><button title="Linke Tafel ausklappen" aria-label="Linke Tafel ausklappen" onClick={() => setOpen(true)}><Glyph name="open" /></button></>}
  </div>
  const wide = tab === 'nets' && w < 480
  const panel = <aside ref={box} className={'le-panel' + (compact ? ' over' : '')} style={{ width: compact ? Math.min(w, tab === 'nets' ? 420 : 300) : w }} data-help="layout">
    <div className="le-tabs" role="tablist" onKeyDown={keys}>
      {TABS.map(([t, label, , tip]) => <button key={t} data-tab={t} role="tab" aria-selected={t === tab} tabIndex={t === tab ? 0 : -1} className={t === tab ? 'on' : ''} title={tip} onClick={() => setTab(t)}>{label}{dot(t)}</button>)}
      <button className="fold" title={compact ? 'Schließen' : 'Linke Tafel einklappen'} aria-label={compact ? 'Schließen' : 'Linke Tafel einklappen'} onClick={() => setOpen(false)}><Glyph name="fold" /></button>
    </div>
    <div className={'le-body t-' + tab} role="tabpanel" ref={body}>{children}</div>
    {!compact && <div className="le-grip" role="separator" aria-orientation="vertical" aria-label="Breite der Tafel" aria-valuenow={w} aria-valuemin={PANEL_MIN} aria-valuemax={PANEL_MAX} tabIndex={0} title={`Breite ziehen (Pfeiltasten), Doppelklick: ${wide ? 'ganze Tabelle' : 'Standardbreite'}`} onPointerDown={grab} onDoubleClick={() => setW(wide ? 520 : PANEL_STD)}
      onKeyDown={e => { const d = e.key === 'ArrowRight' ? 16 : e.key === 'ArrowLeft' ? -16 : 0; if (d) { e.preventDefault(); e.stopPropagation(); setW(w + d) } }} />}
  </aside>
  return <>{(compact || !open) && strip}{open && panel}</>
}
