// Lagen wählen (neues Projekt) und im laufenden Projekt ändern – mit Querschnitt, Preis und Vorschau, was passiert.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Board } from '@core/model'
import { isInner, LAYER_CHOICES, LAYER_INFO, layerUse, planLayers, recommendLayers, setLayerCount, stackNames, type Dispose, type LayerResult } from '@core/edit/layers'
import { boardPrice } from '@core/export/price'
import { layerRole } from '@core/stackup'
import { BOARD_MAX, BOARD_MIN, boardLimitText, NumInput } from './numInput'

const INNER = ['#46a758', '#f5a524', '#12a594', '#8e4ec6', '#d6409f'] // wie layerColor im Layout
const cuColor = (l: string, all: string[]) => l === 'F.Cu' ? '#e5484d' : l === 'B.Cu' ? '#3b82f6' : INNER[Math.max(0, all.indexOf(l) - 1) % INNER.length]
export const cuLabel = (l: string) => l === 'F.Cu' ? 'Kupfer oben' : l === 'B.Cu' ? 'Kupfer unten' : 'Kupfer innen ' + l.replace(/\D/g, '')
/** Dialog über allem (nicht im Layout-Bereich gefangen) */
export function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  // Ohne Fokus im Dialog kämen Esc und Tab nicht bei ihm an
  useEffect(() => { const b = box.current, d = b?.querySelector<HTMLElement>('.dlg'); if (d && !b!.contains(document.activeElement)) { d.tabIndex = -1; d.focus({ preventScroll: true }) } }, [])
  return createPortal(<div className="dlgback" ref={box} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>{children}</div>, document.body)
}
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const usd = (n: number) => n.toFixed(2).replace('.', ',') + ' $'

/** Querschnitt durch die Platine: Kupfer farbig, dazwischen Kern/Prepreg */
export function StackPicture({ names, roles, mark, w = 230 }: { names: string[]; roles: string[]; mark?: Record<string, 'add' | 'del'>; w?: number }) {
  const cu = 7, core = names.length > 1 ? Math.max(9, 44 / (names.length - 1)) : 10
  const h = names.length * cu + Math.max(1, names.length - 1) * core + (names.length === 1 ? core : 0) + 4
  let y = 2
  const rows: JSX.Element[] = []
  names.forEach((l, i) => {
    const m = mark?.[l]
    rows.push(<g key={l} opacity={m === 'del' ? 0.35 : 1}>
      <rect x={4} y={y} width={60} height={cu} rx={1.5} fill={cuColor(l, names)} stroke={m === 'add' ? '#4ad38a' : 'none'} strokeWidth={m === 'add' ? 1.5 : 0} />
      {m === 'del' && <line x1={4} y1={y + cu / 2} x2={64} y2={y + cu / 2} stroke="#ff5d5d" strokeWidth={1.5} />}
      <text x={70} y={y + cu - 0.5} fontSize={9} fill={m === 'del' ? 'var(--error)' : 'var(--text)'}>{cuLabel(l)}<tspan fill="var(--dim)"> · {roles[i]}{m === 'add' ? ' (neu)' : m === 'del' ? ' (fällt weg)' : ''}</tspan></text>
    </g>)
    y += cu
    if (i < names.length - 1 || names.length === 1) { rows.push(<rect key={l + 'c'} x={4} y={y} width={60} height={core} fill="#3b4a2f" opacity={0.75} />); y += core }
  })
  return <svg className="stackpic" viewBox={`0 0 ${w} ${h}`} style={{ width: '100%', maxWidth: w * 1.3 }}>{rows}</svg>
}

// Rolle je Lage aus dem Kern (auch Füllungen aus KiCad/Altium zählen als Fläche) – wie im Impedanzrechner
export const layerRoles = (b: Board | null, names: string[]) => names.map(l => layerRole(b, l, names).role)

/** Karten 1/2/4/6 Lagen mit Querschnitt, Zweck und Preis */
export function LayerCards({ value, onPick, board, advice }: { value: number; onPick: (n: number) => void; board: Board; advice?: number }) {
  return <div className="lcards">
    {LAYER_CHOICES.map(n => {
      const names = stackNames(n)
      const price = boardPrice({ ...board, copperLayers: names }, 5).usd
      return <button key={n} className={n === value ? 'lcard on' : 'lcard'} onClick={() => onPick(n)}>
        <b>{LAYER_INFO[n].title}{advice === n && <em>empfohlen</em>}</b>
        <StackPicture names={names} roles={LAYER_INFO[n].stack} w={215} />
        <span>{LAYER_INFO[n].use}</span>
        <small>ca. {usd(price)} für 5 Platinen ({Math.round(board.bbox.maxX - board.bbox.minX)} × {Math.round(board.bbox.maxY - board.bbox.minY)} mm)</small>
      </button>
    })}
  </div>
}

/** Neues Projekt: Name, Größe, Lagen */
export function NewProjectDialog({ make, onCreate, onClose }: { make: (name: string, w: number, h: number) => Board; onCreate: (b: Board) => void; onClose: () => void }) {
  const [name, setName] = useState('Neuer Entwurf'), [w, setW] = useState(80), [h, setH] = useState(60), [n, setN] = useState(2)
  const [limit, setLimit] = useState(''), edge = { min: BOARD_MIN, max: BOARD_MAX, onChange: () => setLimit(''), onLimit: (x: 'min' | 'max') => setLimit(boardLimitText(x === 'max')) }
  const probe = useMemo(() => make(name, w, h), [make, name, w, h])
  const create = () => { const b = make(name.trim() || 'Neuer Entwurf', w, h); onCreate(n === b.copperLayers.length ? b : setLayerCount(b, { n }).board) }
  return <Modal onClose={onClose}>
    <div className="dlg wide" data-help="layers" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>Neuer Entwurf</h2>
      <div className="dlgrow">
        <label className="field"><span>Name</span><input value={name} onChange={e => setName(e.target.value)} autoFocus /></label>
        <label className="field"><span>Größe (mm)</span><span className="pair"><NumInput late {...edge} aria-label="Breite in mm" value={w} onCommit={setW} /><NumInput late {...edge} aria-label="Höhe in mm" value={h} onCommit={setH} /></span></label>
      </div>
      {limit && <div className="warnbox" role="status">{limit}</div>}
      <h3>Wie viele Kupferlagen?</h3>
      <div className="hint">Unsicher? Nimm 2 – das lässt sich jederzeit ändern: im Layout links bei „Lagen" auf eine andere Zahl klicken.</div>
      <LayerCards value={n} onPick={setN} board={probe} />
      <div className="dlgbtns"><button onClick={onClose}>Abbrechen</button><button className="primary" onClick={create}>Entwurf mit {n} {n === 1 ? 'Lage' : 'Lagen'} anlegen</button></div>
    </div>
  </Modal>
}

/** Lagenzahl im Projekt ändern: Vorschau, was dazukommt/wegfällt, Flächen, Umgang mit Inhalt, Preis */
export function LayerDialog({ board, start, onApply, onClose }: { board: Board; start: number; onApply: (r: LayerResult, reroute: boolean) => void; onClose: () => void }) {
  const [n, setN] = useState(start)
  const inner = board.copperLayers.filter(isInner)
  const needDrop = n === 1 ? inner.length : Math.max(0, inner.length - Math.max(0, n - 2))
  const [drop, setDrop] = useState<string[] | null>(null)
  const [how, setHow] = useState<'move' | 'reroute' | 'delete'>('move')
  const [planes, setPlanes] = useState<Record<string, string>>({})
  const advice = useMemo(() => recommendLayers(board), [board])
  const remove = n === 1 || !drop ? undefined : drop
  const plan = useMemo(() => planLayers(board, { n, remove }), [board, n, remove])
  const chosenDrop = drop ?? plan.removed.filter(isInner)
  const planeNets = plan.added.map((l, i) => planes[l] ?? plan.planes[i] ?? '')
  const mark: Record<string, 'add' | 'del'> = {}
  for (const l of plan.removed) mark[l] = 'del'
  // Bild: bleibende alte Lagen + wegfallende (durchgestrichen) + neue
  const picNames = n >= board.copperLayers.length ? plan.to : board.copperLayers
  for (const l of plan.added) mark[l] = 'add'
  const picRoles = picNames.map(l => {
    const k = plan.added.indexOf(l)
    return k >= 0 ? (planeNets[k] ? 'Fläche ' + planeNets[k] : 'Signal') : layerRole(board, l, picNames).role
  })
  const content = plan.removed.map(l => ({ l, u: layerUse(board, l) })).filter(x => x.u.tracks || x.u.pours || x.u.graphics || x.u.texts)
  const apply = () => {
    const dispose: Dispose = how === 'move' ? 'move' : 'delete'
    const r = setLayerCount(board, { n, remove, dispose, planes: planeNets })
    onApply(r, how !== 'delete')
  }
  const toggleDrop = (l: string) => { const cur = chosenDrop; setDrop(cur.includes(l) ? cur.filter(x => x !== l) : [...cur, l]) }
  const nets = board.nets.filter((x, i) => i > 0 && x)
  return <Modal onClose={onClose}>
    <div className="dlg" data-help="layers" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
      <h2>Lagen ändern</h2>
      <div className="segs">{LAYER_CHOICES.map(k => <button key={k} className={k === n ? 'on' : ''} onClick={() => { setN(k); setDrop(null) }}>{k}{k === board.copperLayers.length ? ' (jetzt)' : ''}</button>)}<span>Kupferlagen</span></div>
      <div className="hint">{advice.n === n ? '✓ ' : ''}Empfehlung für diese Platine: <b>{advice.n} Lagen</b> – {advice.reasons.join('; ')}.</div>
      {needDrop > 0 && n > 1 && inner.length > needDrop && <><h3>Welche Innenlagen fallen weg?</h3>
          {inner.map(l => { const u = layerUse(board, l); return <label key={l} className="check line"><input type="checkbox" checked={chosenDrop.includes(l)} onChange={() => toggleDrop(l)} />{cuLabel(l)} <small>– {u.tracks} Bahnen, {u.pours} Flächen</small></label> })}</>}
      {!plan.ok ? <div className="warnbox">{plan.why}</div> : <>
        <div className="dlgcols">
          <StackPicture names={picNames} roles={picRoles} mark={mark} w={260} />
          <div className="pricebox"><small>Platinenpreis, 5 Stück</small><b>{usd(plan.price.before)} → {usd(plan.price.after)}</b><small>grobe JLC-Schätzung</small></div>
        </div>
        {plan.added.length > 0 && <><h3>Neue Innenlagen</h3>
          {plan.added.map((l, i) => <label key={l} className="field"><span>{cuLabel(l)}</span>
            <select value={planeNets[i]} onChange={e => setPlanes({ ...planes, [l]: e.target.value })}><option value="">frei für Leiterbahnen</option>{nets.map(x => <option key={x} value={x}>Fläche {x}</option>)}</select></label>)}
          <div className="hint">Eine Fläche über die ganze Platine (meist GND, darunter die Versorgung) macht die Platine ruhiger und spart Leiterbahnen. Bedrahtete Pads und Vias reichen automatisch durch die neuen Lagen.</div></>}
        {plan.removed.length > 0 && <><h3>Was dort liegt</h3>
          {content.length ? <div className="ldrop">{content.map(({ l, u }) => <div key={l}><b>{cuLabel(l)}:</b> {[u.tracks && pl(u.tracks, 'Leiterbahn', 'Leiterbahnen'), u.pours && `${pl(u.pours, 'Fläche', 'Flächen')} (${[...new Set((board.pours ?? []).filter(p => p.layer === l).map(p => board.nets[p.net]))].join(', ')})${isInner(l) ? ' – fällt mit der Lage weg' : ''}`, u.graphics + u.texts && pl(u.graphics + u.texts, 'Form/Text', 'Formen/Texte')].filter(Boolean).join(', ')}</div>)}</div>
            : <div className="hint">Die wegfallenden Lagen sind leer – es geht nichts verloren.</div>}
          {content.some(x => x.u.tracks || x.u.graphics || x.u.texts || (!isInner(x.l) && x.u.pours)) && <>
            <label className="check line"><input type="radio" checked={how === 'move'} onChange={() => setHow('move')} />Auf die nächste Lage verschieben, wo Platz ist – den Rest neu verlegen</label>
            <label className="check line"><input type="radio" checked={how === 'reroute'} onChange={() => setHow('reroute')} />Löschen und alles neu verlegen lassen</label>
            <label className="check line"><input type="radio" checked={how === 'delete'} onChange={() => setHow('delete')} />Nur löschen (Luftlinien bleiben offen)</label>
          </>}
          {n === 1 && board.vias.length > 0 && <div className="hint">Bei 1 Lage gibt es keine Vias: {board.vias.length} Vias werden entfernt, ihre Netze neu verlegt.</div>}
        </>}
      </>}
      <div className="dlgbtns"><button onClick={onClose}>Abbrechen</button><button className="primary" disabled={!plan.ok || n === board.copperLayers.length} onClick={apply}>Auf {n} {n === 1 ? 'Lage' : 'Lagen'} umstellen</button></div>
      <div className="hint">Strg+Z macht die Umstellung rückgängig.</div>
    </div>
  </Modal>
}
