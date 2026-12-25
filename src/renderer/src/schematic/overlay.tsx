// Bedienelemente auf der Schaltplan-Zeichenfläche: Zoomleiste, Übersichtskarte, Hinweisfeld am Mauszeiger und die Angaben eines Bauteils
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import type { SchNet } from '@core/schematic/schematic'
import { P } from '../palette'
import { paintMini } from './paint'
import { overbar, type Box, type Scene } from './scene'
import type { PartInfo } from './partInfo'

const Ico = ({ children }: { children: ReactNode }) => <svg className="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">{children}</svg>
export const PrintIcon = () => <Ico><path d="M7 9V3.5h10V9M7 17H4.5a1.5 1.5 0 0 1-1.5-1.5v-5A1.5 1.5 0 0 1 4.5 9h15a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H17" /><path d="M7 14h10v6.5H7z" /></Ico>

/** Zeilen mit Klick auch mit Tab und Enter erreichbar machen */
export const clickRow = (fn: () => void) => ({ role: 'button', tabIndex: 0, onClick: fn, onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); e.stopPropagation(); fn() } } })

export function ZoomBar({ label, onZoom, onFit, full, onFull, map, onMap, mapUseful }: {
  /** Anzeige der Vergrößerung; schreibt draw() direkt hinein, damit beim Zoomen nichts neu aufgebaut wird */
  label: RefObject<HTMLSpanElement>
  onZoom(f: number): void; onFit(): void; full: boolean; onFull(): void; map: boolean; onMap(): void; mapUseful: boolean
}) {
  return <div className="schzoom" role="toolbar" aria-label="Ansicht">
    <button onClick={() => onZoom(1 / 1.25)} title="Verkleinern (−)" aria-label="Verkleinern"><Ico><path d="M5 12h14" /></Ico></button>
    <span ref={label} className="schpct" title="Vergrößerung; 100 % = Schaltplan in Originalgröße" />
    <button onClick={() => onZoom(1.25)} title="Vergrößern (+)" aria-label="Vergrößern"><Ico><path d="M12 5v14M5 12h14" /></Ico></button>
    <span className="sep" />
    <button onClick={onFit} title="Ganzen Schaltplan zeigen (F)" aria-label="Ganzen Schaltplan zeigen"><Ico><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15" /><rect x="8.5" y="9" width="7" height="6" rx="1" /></Ico></button>
    <button className={map ? 'on' : ''} disabled={!mapUseful} aria-pressed={map} onClick={onMap} title={mapUseful ? 'Übersichtskarte ein- und ausblenden (M)' : 'Übersichtskarte: lohnt sich erst bei größeren Schaltplänen'} aria-label="Übersichtskarte"><Ico><path d="M3.5 6.5l5.5-2.5 6 2.5 5.5-2.5v13.5l-5.5 2.5-6-2.5-5.5 2.5zM9 4v13.5M15 6.5V20" /></Ico></button>
    <button className={full ? 'on' : ''} aria-pressed={full} onClick={onFull} title={full ? 'Seitenleiste wieder zeigen (V oder Esc)' : 'Zeichnung über das ganze Fenster (V)'} aria-label="Zeichnung über das ganze Fenster"><Ico>{full ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}</Ico></button>
  </div>
}

/** Maße der Übersichtskarte: feste Fläche, Seitenverhältnis des Schaltplans */
export function mapSize(box: Box): { w: number; h: number } {
  const r = (box[2] - box[0]) / Math.max(1, box[3] - box[1])
  const w = Math.min(230, 150 * r), h = w / r
  return h < 60 ? { w: 230, h: 60 } : { w: Math.round(Math.max(70, w)), h: Math.round(h) }
}
export function MiniMap({ scene, box, hot, frame, onGo }: {
  scene: Scene; box: Box; hot: number
  /** Rahmen des sichtbaren Ausschnitts, Lage setzt draw() */
  frame: RefObject<HTMLDivElement>
  onGo(x: number, y: number): void
}) {
  const ref = useRef<HTMLCanvasElement>(null), { w, h } = mapSize(box)
  useEffect(() => {
    const c = ref.current; if (!c) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr)
    paintMini(c.getContext('2d')!, scene, box, w, h, dpr, hot)
  }, [scene, box, hot, w, h, P.bg]) // P.bg: beim Umschalten zwischen Hell und Dunkel neu zeichnen
  const go = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect(), k = Math.min(w / (box[2] - box[0]), h / (box[3] - box[1]))
    onGo((e.clientX - r.left - w / 2) / k + (box[0] + box[2]) / 2, (e.clientY - r.top - h / 2) / k + (box[1] + box[3]) / 2)
  }
  return <div className="schmap" style={{ width: w, height: h }} title="Klicken oder ziehen verschiebt den Ausschnitt" aria-label="Übersichtskarte"
    onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); go(e) }} onPointerMove={e => { if (e.buttons & 1) go(e) }}>
    <canvas ref={ref} style={{ width: w, height: h }} /><div ref={frame} className="schmapview" />
  </div>
}

export type Hover = { kind: 'net'; name: string; net: SchNet | null; pin?: string } | { kind: 'part'; ref: string; info: PartInfo; footprint: string; dnp: boolean; onBoard: boolean } | { kind: 'open'; pin: string; marked: boolean }
const TYPE: Record<string, string> = { input: 'Eingang', output: 'Ausgang', bidirectional: 'Ein-/Ausgang', power_in: 'Versorgung', power_out: 'Versorgungsausgang', open_collector: 'Open Collector', open_emitter: 'Open Emitter', tri_state: 'Tri-State', no_connect: 'nicht belegt' }
/** Hinweisfeld: bleibt innerhalb der Zeichenfläche und fängt keine Klicks ab */
export function HoverCard({ h, at, stage }: { h: Hover; at: { x: number; y: number }; stage: { w: number; h: number } }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const e = ref.current; if (!e) return
    const w = e.offsetWidth, t = e.offsetHeight
    e.style.left = Math.max(8, at.x + 18 + w > stage.w - 8 ? at.x - w - 14 : at.x + 18) + 'px'
    e.style.top = Math.max(8, at.y + 18 + t > stage.h - 8 ? at.y - t - 12 : at.y + 18) + 'px'
  }, [h, at, stage])
  const pins = h.kind === 'net' ? h.net?.pins ?? [] : [], shown = pins.slice(0, 14)
  return <div className="schhover" ref={ref} role="status">
    {h.kind === 'net' && <>
      <b className="mono">{h.name}</b><em>{pins.length === 1 ? '1 Anschluss' : `${pins.length} Anschlüsse`}</em>
      {h.pin && <div className="row1">an {h.pin}</div>}
      {shown.length > 0 && <div className="pins">{shown.map((p, i) => <span key={i}><b>{p.ref}.{p.num}</b> {p.name && p.name !== '~' && p.name !== p.num ? overbar(p.name).t : ''}{TYPE[p.type] ? <i> {TYPE[p.type]}</i> : null}</span>)}</div>}
      {pins.length > shown.length && <div className="more">und {pins.length - shown.length} weitere – Klick hebt alle hervor</div>}
      {pins.length === 0 && <div className="more">ohne Anschluss</div>}
    </>}
    {h.kind === 'open' && <><b>{h.pin}</b><em>{h.marked ? 'bewusst nicht angeschlossen' : 'nicht angeschlossen'}</em></>}
    {h.kind === 'part' && <>
      <b className="mono">{h.ref}</b><em>{h.dnp ? 'nicht bestückt' : h.info.value || 'ohne Wert'}</em>
      <Details info={h.info} footprint={h.footprint} />
      <div className="more">{h.onBoard ? 'Doppelklick oder G: im Layout zeigen' : 'noch nicht auf der Platine'}</div>
    </>}
  </div>
}
/** Angaben eines Bauteils mit Herkunft; was fehlt, steht als „unbekannt" da */
export function Details({ info, footprint }: { info: PartInfo; footprint?: string }) {
  const rows = info.rows.filter(r => r.label !== 'Wert' || r.value !== info.value)
  return <dl className="schinfo">
    {rows.map(r => <div key={r.label} title={r.value ? `Quelle: ${r.from}` : r.from || 'steht weder im Wertfeld noch in den Feldern oder der Bestellnummer'}><dt>{r.label}</dt><dd className={r.value ? '' : 'none'}>{r.value ?? 'unbekannt'}</dd></div>)}
    {(info.mpn || info.rows.length > 0) && <div><dt>Bestellnr.</dt><dd className={info.mpn ? 'mono' : 'none'}>{info.mpn || 'unbekannt'}</dd></div>}
    {info.maker && <div><dt>Hersteller</dt><dd>{info.maker}</dd></div>}
    {info.lcsc && <div><dt>LCSC</dt><dd className="mono">{info.lcsc}</dd></div>}
    {footprint && <div><dt>Bauform</dt><dd>{footprint.split(':').pop()}</dd></div>}
    {info.conflict && <div className="bad"><dt>Achtung</dt><dd>{info.conflict}</dd></div>}
  </dl>
}
