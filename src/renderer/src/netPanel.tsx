// Netzübersicht im Layout: Reiter der linken Tafel mit allen Netzen (Klasse, Pads, Länge je Lage, Vias, Stand), dazu die
// Farbwahl für Netze und Netzklassen und das 3D-Bild eines hervorgehobenen Netzes für den Schritt „Ansicht".
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { Board, Side, Vec2 } from '@core/model'
import { arcPoints, circlePoints, drillOutline, padOutline } from '@core/geom'
import { NET_PALETTE, NET_PALETTE_NAMES, colorClasses, isNetColor, setNetColor, type DesignRules } from '@core/rules'
import type { Airwire } from '@core/edit/copper'
import { classFilter, filterNets, netOverview, sortNets, type NetRow, type NetSortKey, type NetState } from '@core/edit/netOverview'
import { fmt, layerName } from './util'

// ---------- gemerkte Einstellungen (der Layout-Editor wird bei jedem Reiterwechsel neu aufgebaut) ----------
interface NetPrefs { sort: NetSortKey; desc: boolean; perLayer: boolean; colors: boolean }
const PREFS_KEY = 'boardlab:nets'
const DEFAULT_PREFS: NetPrefs = { sort: 'name', desc: false, perLayer: false, colors: true }
function loadNetPrefs(): NetPrefs {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') } } catch { return { ...DEFAULT_PREFS } }
}
function saveNetPrefs(p: Partial<NetPrefs>) {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...loadNetPrefs(), ...p })) } catch { /* Speicher voll oder gesperrt */ }
}
/** Netzfarben an/aus – übersteht den Wechsel zwischen den Reitern (ob die Tafel offen ist, merkt sich layout/prefs.ts) */
export function useNetColors() {
  const [colors, setColors] = useState(() => loadNetPrefs().colors)
  useEffect(() => saveNetPrefs({ colors }), [colors])
  return { colors, setColors }
}

// ---------- Farbwahl ----------
/** Zeile mit den Palettenfarben und „keine Farbe". Fährt die Maus über eine Farbe, zeigt onPreview sie probeweise. */
export function Palette({ value, onPick, onPreview, noneTitle }: { value?: string; onPick(c: string | undefined): void; onPreview?(c: string | null): void; noneTitle?: string }) {
  const v = value?.toLowerCase()
  return <div className="swatches netpal" onMouseLeave={() => onPreview?.(null)}>
    {NET_PALETTE.map((c, i) => <button key={c} className={v === c ? 'sw small on' : 'sw small'} style={{ background: c }} title={NET_PALETTE_NAMES[i]}
      onMouseEnter={() => onPreview?.(c)} onClick={e => { e.stopPropagation(); onPreview?.(null); onPick(c) }} />)}
    <button className={!v ? 'sw small none on' : 'sw small none'} title={noneTitle ?? 'Keine Farbe – in der Lagenfarbe zeichnen'}
      onMouseEnter={() => onPreview?.(null)} onClick={e => { e.stopPropagation(); onPreview?.(null); onPick(undefined) }} />
  </div>
}
/** Farbkästchen; ein Klick klappt darunter die Palette auf (im Fluss, nicht schwebend). */
export function ColorPick({ value, onPick, onPreview, title, noneTitle }: { value?: string; onPick(c: string | undefined): void; onPreview?(c: string | null): void; title?: string; noneTitle?: string }) {
  const [open, setOpen] = useState(false)
  return <>
    <button className={isNetColor(value) ? 'sw small' : 'sw small none'} style={isNetColor(value) ? { background: value } : undefined} title={title ?? 'Farbe im Layout'} onClick={e => { e.stopPropagation(); setOpen(o => !o) }} />
    {open && <Palette value={value} noneTitle={noneTitle} onPreview={onPreview} onPick={c => { setOpen(false); onPick(c) }} />}
  </>
}

// ---------- Tafel ----------
const LIMIT = 400
const STATE_TABS: [NetState | 'all', string][] = [['all', 'Alle'], ['open', 'Offen'], ['routed', 'Fertig'], ['single', 'Einzeln']]
const ALL = '\u0000alle'

export interface NetPanelProps {
  board: Board; rules: DesignRules; airwires: Airwire[]; /** Regelprüfung ging nicht: ob etwas offen ist, ist unbekannt */ failed?: boolean
  /** hervorgehobenes Netz (0 = keins) und Netz der Auswahl im Layout */
  hi: number; selNet: number
  /** Netz hervorheben (0 hebt auf); focus = Ansicht auf das Netz einpassen */
  onHighlight(net: number, focus?: boolean): void
  /** alle Bahnen und Vias des Netzes auswählen */
  onSelectNet(net: number): void
  /** offene Verbindungen des Netzes verlegen */
  onRoute(net: number): void
  /** geänderte Regeln (Farben) übernehmen – ein Rückgängig-Schritt */
  onRules(r: DesignRules): void
  onPreview(color: string | null): void
  goView?(): void
}

/** Netzname, bei dem im schmalen Fenster der Blattpfad gekürzt wird und nicht der Name selbst */
function NetText({ name }: { name: string }) {
  const i = name.lastIndexOf('/', name.length - 2) + 1
  return <span className="netname">{i > 0 && <small>{name.slice(0, i)}</small>}<b>{name.slice(i)}</b></span>
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function NetPanel(p: NetPanelProps) {
  const { board, rules, airwires, hi, selNet } = p
  const [prefs] = useState(loadNetPrefs)
  const [sort, setSort] = useState({ key: prefs.sort, desc: prefs.desc })
  const [perLayer, setPerLayer] = useState(prefs.perLayer)
  useEffect(() => saveNetPrefs({ sort: sort.key, desc: sort.desc, perLayer }), [sort, perLayer])
  const [text, setText] = useState('')
  const [clsPick, setCls] = useState<string | null>(null)
  // Klasse umbenannt oder gelöscht (Regeln, Assistent, Rückgängig): der Filter fällt auf „alle Klassen" zurück
  const cls = classFilter(clsPick, rules.classes)
  useEffect(() => { if (cls !== clsPick) setCls(cls) }, [cls, clsPick])
  const [state, setState] = useState<NetState | 'all'>('all')
  const [pickFor, setPickFor] = useState(0)
  // Die Palette einer Zeile gehört zum hervorgehobenen Netz: wechselt die Hervorhebung (andere Zeile, Esc, Klick im
  // Layout), geht sie zu – sonst zeigte die Vorschau ein anderes Netz als das, dem der Klick die Farbe gibt
  const lastHi = useRef(hi)
  useEffect(() => {
    if (lastHi.current === hi) return
    lastHi.current = hi
    if (pickFor && pickFor !== hi) { setPickFor(0); p.onPreview(null) }
  }, [hi]) // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => netOverview(board, airwires, rules), [board, rules, airwires])
  const shown = useMemo(() => sortNets(filterNets(rows, { text, cls, state }), sort.key, sort.desc), [rows, text, cls, state, sort])
  // Filter blendet die Zeile mit offener Palette aus: Palette zu und Vorschau weg (mouseleave käme nie mehr)
  useEffect(() => { if (pickFor && !shown.some(r => r.net === pickFor)) { setPickFor(0); p.onPreview(null) } }, [shown, pickFor]) // eslint-disable-line react-hooks/exhaustive-deps
  const count = useMemo(() => ({
    nets: rows.filter(r => !r.nc).length, open: rows.filter(r => r.state === 'open').length,
    single: rows.filter(r => r.state === 'single' && !r.nc).length, free: rows.filter(r => r.nc).length
  }), [rows])
  const layers = board.copperLayers
  const cols = 7 + (perLayer ? layers.length : 0)
  const h = hi ? rows.find(r => r.net === hi) : undefined
  // Zeile der Auswahl im Layout sichtbar machen – nur die Tabelle scrollt, nicht die Zeichenfläche dahinter
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const w = wrap.current, tr = selNet ? w?.querySelector<HTMLElement>(`tr[data-net="${selNet}"]`) : null
    if (!w || !tr) return
    const head = w.querySelector('thead')?.getBoundingClientRect().height ?? 0
    const r = tr.getBoundingClientRect(), wr = w.getBoundingClientRect(), top = r.top - wr.top + w.scrollTop
    if (top - head < w.scrollTop) w.scrollTop = top - head
    else if (top + r.height > w.scrollTop + w.clientHeight) w.scrollTop = top + r.height - w.clientHeight
  }, [selNet, shown])

  const thick = board.thickness || 1.6
  const lenTitle = (r: NetRow) => `Bahn ${fmt(r.tracks, 1)} mm` + (r.vias ? ` + ${plural(r.vias, 'Via', 'Vias')} × ${fmt(thick, 1)} mm = ${fmt(r.total, 1)} mm` : '') + (r.pads > 2 ? ' · Summe aller Äste' : '')
  const widthText = (r: NetRow) => Number.isNaN(r.minW) ? '' : r.minW === r.maxW ? `${fmt(r.minW, 2)} mm` : `${fmt(r.minW, 2)}–${fmt(r.maxW, 2)} mm`
  const head = (key: NetSortKey, label: string, title: string, num = false) =>
    <th className={`c-${key}${num ? ' num' : ''}`} aria-sort={sort.key === key ? sort.desc ? 'descending' : 'ascending' : undefined} tabIndex={0} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.currentTarget.click() } }} title={title + ' – Klick sortiert, zweiter Klick dreht die Richtung'}
      onClick={() => setSort(s => s.key === key ? { key, desc: !s.desc } : { key, desc: num })}>{label}{sort.key === key ? (sort.desc ? ' ▼' : ' ▲') : ''}</th>
  const chip = (r: NetRow) => p.failed && (r.state === 'routed' || r.state === 'open') ? <span className="chip warn" title="Die Regelprüfung war nicht möglich">nicht geprüft</span> : r.state === 'routed' ? <span className="chip ok" title={r.planes.length ? `Fläche auf ${r.planes.map(layerName).join(', ')}` : 'Alle Pads verbunden'}>{!r.tracks && r.planes.length ? 'fertig · Fläche' : 'fertig'}</span>
    : r.state === 'open' ? <span className="chip error" title={`${plural(r.open, 'offene Verbindung', 'offene Verbindungen')}, zusammen ${fmt(r.openLen, 1)} mm Luftlinie`}>{r.open} offen</span>
    : r.state === 'single' ? r.nc ? <span className="chip info" title="Pin absichtlich nicht angeschlossen (aus KiCad)">frei</span>
      : <span className="chip warn" title="Nur ein Pad hängt an diesem Netz – fehlt ein zweiter Anschluss im Schaltplan?">nur ein Anschluss</span>
    : <span className="chip info" title="Kein Pad hängt an diesem Netz">ohne Anschluss</span>
  const pick = (r: NetRow, c: string | undefined) => { p.onRules(setNetColor(rules, board.nets[r.net], c)); setPickFor(0) }
  const noneTitle = (r: NetRow) => r.colorFrom === 'class' || rules.classes.some(c => c.name === r.cls && isNetColor(c.color)) ? `Eigene Farbe entfernen – dann gilt die Farbe der Klasse ${r.cls}` : 'Keine Farbe – in der Lagenfarbe zeichnen'
  const perText = (r: NetRow) => { const on = layers.filter(l => r.byLayer[l]); return on.length > 1 ? ` (${on.map(l => `${layerName(l)} ${fmt(r.byLayer[l], 1)}`).join(' · ')})` : on.length ? ` (${layerName(on[0])})` : '' }

  return <div className="netpanel" data-help="layout-nets">
    <div className="nethead">
      <small>{plural(count.nets, 'Netz', 'Netze')} · {p.failed ? 'nicht geprüft' : `${count.open} offen`}{count.single ? ` · ${count.single} mit nur einem Anschluss` : ''}{count.free ? ` · ${count.free} frei` : ''}</small>
      <span className="grow" />
      {rules.classes.some(c => !isNetColor(c.color)) && <button className="mini" onClick={() => p.onRules(colorClasses(rules))} title="Jede Netzklasse ohne Farbe bekommt eine eigene Farbe aus der Palette (Strg+Z nimmt es zurück)">Klassen einfärben</button>}
    </div>
    <div className="filters">
      <input placeholder="Netz suchen … (Muster mit *)" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Escape') { setText(''); (e.target as HTMLInputElement).blur() } }} />
      {rules.classes.length > 0 && <select value={cls === null ? ALL : cls} onChange={e => setCls(e.target.value === ALL ? null : e.target.value)} title="Nur Netze dieser Klasse">
        <option value={ALL}>alle Klassen</option>{rules.classes.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}<option value="">ohne Klasse</option>
      </select>}
      <div className="seg small">{STATE_TABS.map(([k, l]) => <button key={k} className={state === k ? 'on' : ''} onClick={() => setState(k)}>{k === 'open' && !p.failed ? `${l} (${count.open})` : l}</button>)}</div>
      <label className="check" title="Je Kupferlage eine Spalte mit der Bahnlänge"><input type="checkbox" checked={perLayer} onChange={e => setPerLayer(e.target.checked)} />je Lage</label>
    </div>
    <div className="tblwrap" ref={wrap}>
      <table className="tbl click nets">
        <thead><tr>
          <th title="Farbe im Layout – Klick auf das Kästchen ändert sie" />
          {head('name', 'Netz', 'Netzname')}
          {head('cls', 'Klasse', 'Netzklasse')}
          {head('pads', 'Pads', 'Angeschlossene Pads', true)}
          {head('length', 'Länge mm', 'Länge aller Leiterbahnstücke; bei mehr als zwei Pads die Summe aller Äste', true)}
          {perLayer && layers.map(l => <th key={l} className="num" title={`Bahnlänge auf ${layerName(l)}`}>{layerName(l)}</th>)}
          {head('vias', 'Vias', 'Anzahl Vias', true)}
          {head('state', 'Stand', 'fertig, offen, nur ein Anschluss, ohne Anschluss')}
        </tr></thead>
        <tbody>
          {shown.slice(0, LIMIT).map(r => <Fragment key={r.net}>
            <tr data-net={r.net} className={[r.net === hi ? 'on' : '', r.net === selNet ? 'sel' : ''].join(' ').trim() || undefined}
              onClick={() => { if (r.net !== pickFor) setPickFor(0); p.onHighlight(r.net) }} onDoubleClick={() => p.onSelectNet(r.net)} tabIndex={0} onKeyDown={e => {
                if (e.target !== e.currentTarget) return
                const to = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null
                if (to) (to as HTMLElement).focus(); else if (e.key === 'Enter') { if (e.shiftKey) p.onSelectNet(r.net); else p.onHighlight(r.net) } else return
                e.preventDefault(); e.stopPropagation()
              }} title="Klick oder Enter zeigt das Netz, Doppelklick oder Umschalt+Enter wählt seine Bahnen und Vias">
              <td className="c"><button className={r.color ? 'sw small' : 'sw small none'} style={r.color ? { background: r.color } : undefined}
                title={r.color ? `Farbe${r.colorFrom === 'class' ? ` der Klasse ${r.cls}` : ''} – Klick ändert sie` : 'Farbe geben'}
                onClick={e => { e.stopPropagation(); setPickFor(f => f === r.net ? 0 : r.net); p.onHighlight(r.net, false) }} onDoubleClick={e => e.stopPropagation()} /></td>
              <td className="name" title={r.name}><NetText name={r.name} /></td>
              <td className="cls c-cls">{r.cls}</td>
              <td className="num c-pads">{r.pads}</td>
              <td className="num" title={lenTitle(r)}>{r.tracks ? fmt(r.tracks, 1) : '–'}</td>
              {perLayer && layers.map(l => <td key={l} className="num">{r.byLayer[l] ? fmt(r.byLayer[l], 1) : ''}</td>)}
              <td className="num">{r.vias || ''}</td>
              <td>{chip(r)}</td>
            </tr>
            {pickFor === r.net && <tr className="palrow"><td colSpan={cols}><Palette value={r.color} noneTitle={noneTitle(r)} onPreview={p.onPreview} onPick={c => pick(r, c)} /></td></tr>}
          </Fragment>)}
          {shown.length > LIMIT && <tr className="more"><td colSpan={cols}>… und {shown.length - LIMIT} weitere – Filter benutzen</td></tr>}
          {!shown.length && <tr className="more"><td colSpan={cols}>{rows.length ? 'Kein Netz passt zum Filter.' : 'Die Platine hat noch keine Netze.'}</td></tr>}
        </tbody>
      </table>
    </div>
    {h && <div className="netdetail">
      <div className="nettext"><b>{h.name}</b>{h.cls ? ` · Klasse ${h.cls}` : ''} · {plural(h.pads, 'Pad', 'Pads')} · Bahn {fmt(h.tracks, 1)} mm{perText(h)}{h.vias ? ` + ${plural(h.vias, 'Via', 'Vias')}` : ''}{widthText(h) ? ` · Breite ${widthText(h)}` : ''}{h.planes.length ? ` · Fläche ${h.planes.map(layerName).join(', ')}` : ''}{h.open ? ` · ${plural(h.open, 'Verbindung', 'Verbindungen')} offen (${fmt(h.openLen, 1)} mm)` : ''}</div>
      <div className="row">
        <button onClick={() => p.onSelectNet(h.net)} title="Alle Bahnen und Vias des Netzes auswählen – danach greifen Entf, + / − und die Breite rechts">Bahnen wählen</button>
        {h.open > 0 && <button onClick={() => p.onRoute(h.net)} title="Offene Verbindungen dieses Netzes verlegen: kürzester freier Weg, bei Bedarf mit Vias">Verlegen</button>}
        {p.goView && <button onClick={p.goView} title="Zur 3D-Ansicht: das Netz bleibt hervorgehoben">In 3D zeigen</button>}
        <button onClick={() => p.onHighlight(0)} title="Esc">Hervorhebung aufheben</button>
      </div>
      <div className="row netcolor"><span>{h.colorFrom === 'class' ? `Farbe der Klasse ${h.cls}` : h.color ? 'Eigene Farbe' : 'Farbe'}</span>
        <ColorPick value={h.color} title="Farbe dieses Netzes – Maus über eine Farbe zeigt sie probeweise" noneTitle={noneTitle(h)} onPreview={p.onPreview} onPick={c => pick(h, c)} /></div>
    </div>}
  </div>
}

// ---------- 3D ----------
/** Bild einer Platinenseite für die 3D-Ansicht: alles abgedunkelt, das Kupfer des Netzes hell in seiner Farbe. */
export function paintNet(board: Board, net: number, side: Side, color: string): HTMLCanvasElement {
  const bb = board.bbox, W = Math.max(1, bb.maxX - bb.minX), H = Math.max(1, bb.maxY - bb.minY)
  const ppm = Math.max(8, Math.min(40, 6000 / Math.max(W, H)))
  const c = document.createElement('canvas'); c.width = Math.round(W * ppm); c.height = Math.round(H * ppm)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'rgba(4,6,10,0.55)'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(ppm, 0, 0, ppm, -bb.minX * ppm, -bb.minY * ppm)
  const layer = side === 'top' ? 'F.Cu' : 'B.Cu'
  const ring = (pts: Vec2[]) => { if (pts.length < 2) return; ctx.moveTo(pts[0].x, pts[0].y); for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y); ctx.closePath() }
  ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.globalAlpha = 0.5
  for (const z of board.zones) if (z.net === net && z.layer === layer) z.polys.forEach((poly, i) => { ctx.beginPath(); ring(poly); for (const hole of z.holes?.[i] ?? []) ring(hole); ctx.fill('evenodd') })
  ctx.globalAlpha = 1
  for (const t of board.tracks) {
    if (t.net !== net || t.layer !== layer) continue
    const pts = t.m ? arcPoints(t.a, t.m, t.b, 0.1) : [t.a, t.b]
    ctx.lineWidth = Math.max(t.w, 0.2); ctx.beginPath(); pts.forEach((q, k) => k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke()
  }
  const holes: Vec2[][] = []
  for (const f of board.footprints) for (const pd of f.pads) {
    if (pd.net !== net || pd.type === 'np_thru') continue
    if (pd.type !== 'thru' && !pd.layers.includes(layer) && !pd.layers.includes('*.Cu')) continue
    ctx.beginPath(); ring(padOutline(pd)); ctx.fill()
    if (pd.drill) holes.push(drillOutline(pd))
  }
  for (const v of board.vias) if (v.net === net) { ctx.beginPath(); ctx.arc(v.at.x, v.at.y, v.d / 2, 0, Math.PI * 2); ctx.fill(); holes.push(circlePoints(v.at, v.drill / 2, 24)) }
  ctx.fillStyle = 'rgba(4,6,10,0.9)'
  for (const o of holes) { ctx.beginPath(); ring(o); ctx.fill() }
  return c
}
