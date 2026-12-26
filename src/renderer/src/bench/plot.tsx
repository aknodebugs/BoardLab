// Oszilloskop und Kennlinien: mehrere Kanäle, zwei Achsen (links erste, rechts zweite Einheit), zwei Messlinien A und B, Zoom mit Rad oder Tasten.
// Gezeichnet wird je Bildspalte der kleinste und größte Wert, damit kurze Spitzen auch bei langen Verläufen sichtbar bleiben.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as KE, type PointerEvent as PE } from 'react'
import { measure, si } from '@core/circuit/measure'
import { P, lightNow } from '../palette'
import './bench.css'

export interface Series { id: string; label: string; unit: string; y: ArrayLike<number>; dash?: boolean; /** andere Einheit als auf der Achse steht, z. B. °, dB */ plain?: boolean }
export const COLORS = () => [P.box, P.sch.wireOpen, P.sch.wire, P.sch.power, P.fid, P.cu.inner[2], P.cu.F, P.lock]
const css = (v: string) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || '#888'
const num = (v: number, d = 4) => (+v.toPrecision(d)).toLocaleString('de-DE', { maximumFractionDigits: 6 })
/** Zahl mit Einheit; dB und Grad ohne Vorsatz */
export const withUnit = (v: number, unit: string, d = 4) => !Number.isFinite(v) ? '–' : /^(dB|°|°C|%)$/.test(unit) ? `${num(v, d)} ${unit}` : si(v, unit, d)
/** Teilung einer Achse in runden Schritten (1, 2, 5) */
function ticks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n, p = 10 ** Math.floor(Math.log10(raw)), step = p * ([1, 2, 2.5, 5, 10].find(m => m * p >= raw) ?? 10), out: number[] = []
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v)
  return out
}
/** Index des letzten Punkts mit x ≤ v */
function indexAt(x: ArrayLike<number>, v: number): number { let a = 0, b = x.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (x[m] <= v) a = m; else b = m - 1 } return a }
const valueAt = (x: ArrayLike<number>, y: ArrayLike<number>, v: number) => { const i = indexAt(x, v), j = Math.min(i + 1, x.length - 1), f = j > i && x[j] > x[i] ? Math.min(1, Math.max(0, (v - x[i]) / (x[j] - x[i]))) : 0; return y[i] + (y[j] - y[i]) * f }

const L = 52, R = 52, T = 18, B = 24
export function Plot({ x, xUnit, series, log: wantLog, height = 230, onRemove, stats = true, marks, label, canvasId }: {
  x: ArrayLike<number>; xUnit: string; series: Series[]; log?: boolean; height?: number
  onRemove?: (id: string) => void
  /** Kennwerte je Kanal (Zeitverlauf); bei Kennlinien ohne Sinn */
  stats?: boolean
  /** senkrechte Marken, z. B. heutiger Wert */
  marks?: { x: number; text: string }[]
  label: string; canvasId?: string
}) {
  const tick = lightNow, ref = useRef<HTMLCanvasElement>(null), box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(360), [view, setView] = useState<[number, number] | null>(null), [cur, setCur] = useState<[number, number]>([0.25, 0.75]), [on, setOn] = useState(false), [hidden, setHidden] = useState<string[]>([])
  useEffect(() => { const e = box.current; if (!e) return; const o = new ResizeObserver(() => setW(Math.max(200, e.clientWidth))); o.observe(e); return () => o.disconnect() }, [])
  // Logarithmisch geht nur über null; fängt die Achse bei 0 oder darunter an, wird linear gezeichnet statt gar nicht
  const n = x.length, X0 = n ? x[0] : 0, X1 = n ? x[n - 1] : 1, log = !!wantLog && X0 > 0 && X1 > 0, to = (v: number) => log ? Math.log10(v) : v, back = (v: number) => log ? 10 ** v : v
  const full: [number, number] = [to(X0), to(X1)]
  useEffect(() => { setView(null) }, [X0, X1])
  const [a, b] = view ?? full, W = w - L - R, H = height - T - B
  const px = (v: number) => L + W * (to(v) - a) / (b - a || 1), at = (p: number) => back(a + (b - a) * (p - L) / W)
  const units = [...new Set(series.map(s => s.unit))].slice(0, 2), shown = series.filter(s => !hidden.includes(s.id) && units.includes(s.unit)), cols = COLORS(), colOf = (s: Series) => cols[series.indexOf(s) % cols.length]
  const i0 = Math.max(0, indexAt(x, back(a)) - 1), i1 = Math.min(n - 1, indexAt(x, back(b)) + 1)
  const ranges = useMemo(() => units.map(u => {
    let lo = Infinity, hi = -Infinity
    for (const s of shown) if (s.unit === u) for (let k = i0; k <= i1; k++) { const v = s.y[k]; if (v < lo) lo = v; if (v > hi) hi = v }
    if (!Number.isFinite(lo)) return undefined
    // eine ruhende Spannung nicht auf ihr Rauschen vergrößern
    const min = Math.max(1e-6, 0.004 * Math.max(Math.abs(lo), Math.abs(hi))); if (hi - lo < min) { const m = (hi + lo) / 2; lo = m - Math.max(Math.abs(m) * 0.1, min); hi = m + Math.max(Math.abs(m) * 0.1, min) }
    const pad = (hi - lo) * 0.07; return { lo: lo - pad, hi: hi + pad }
  }), [series, hidden.join(), i0, i1]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const cv = ref.current; if (!cv || n < 2) return
    const dpr = window.devicePixelRatio || 1; cv.width = w * dpr; cv.height = height * dpr
    const g = cv.getContext('2d')!; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, height)
    const dim = css('--dim'), grid = css('--line-soft'), line = css('--line'); g.font = `11px ${css('--font')}`; g.lineWidth = 1
    g.strokeStyle = line; g.strokeRect(L + 0.5, T + 0.5, W, H)
    const y = (v: number, q: { lo: number; hi: number }) => T + H * (1 - (v - q.lo) / (q.hi - q.lo))
    // Waagerechte: Teilung der linken Achse, rechts die Werte der zweiten Einheit
    ranges.forEach((q, k) => { if (!q) return; g.textAlign = k ? 'left' : 'right'; for (const v of ticks(q.lo, q.hi, Math.max(3, Math.round(H / 42)))) { const yy = y(v, q); if (yy < T + 4 || yy > T + H - 1) continue; g.fillStyle = dim; g.fillText(withUnit(v, units[k], 3), k ? L + W + 5 : L - 5, yy + 4); if (!k) { g.strokeStyle = grid; g.beginPath(); g.moveTo(L + 1, yy); g.lineTo(L + W, yy); g.stroke() } } })
    const xs = log ? (() => { const o: number[] = []; for (let d = Math.ceil(a); d <= b + 1e-9; d++) o.push(10 ** d); return o.length > 1 ? o : ticks(back(a), back(b), 4) })() : ticks(a, b, Math.max(3, Math.floor(W / 78)))
    g.textAlign = 'center'; for (const v of xs) { const p = px(v); if (p < L - 1 || p > L + W + 1) continue; g.strokeStyle = grid; g.beginPath(); g.moveTo(p, T + 1); g.lineTo(p, T + H); g.stroke(); g.fillStyle = dim; g.fillText(withUnit(v, xUnit, 3), Math.min(w - 26, Math.max(26, p)), height - 7) }
    for (const m of marks ?? []) { const p = px(m.x); if (p < L || p > L + W) continue; g.strokeStyle = css('--accent'); g.setLineDash([4, 3]); g.beginPath(); g.moveTo(p, T); g.lineTo(p, T + H); g.stroke(); g.setLineDash([]); g.fillStyle = css('--accent'); g.textAlign = p > L + W / 2 ? 'right' : 'left'; g.fillText(m.text, p + (p > L + W / 2 ? -5 : 5), T + H - 7) }
    g.save(); g.beginPath(); g.rect(L, T, W, H); g.clip()
    for (const s of shown) {
      const q = ranges[units.indexOf(s.unit)]; if (!q) continue
      g.strokeStyle = colOf(s); g.lineWidth = 1.7; g.lineJoin = 'round'; g.setLineDash(s.dash ? [6, 4] : []); g.beginPath()
      let col = -1, lo = 0, hi = 0, first = 0, last = 0, pen = false
      const flush = () => { if (col < 0) return; const p = L + col; const move = (v: number) => { if (pen) g.lineTo(p, y(v, q)); else { g.moveTo(p, y(v, q)); pen = true } }; move(first); if (hi > lo) { move(lo); move(hi); move(last) } }
      if (i1 - i0 < 2 * W) { for (let k = i0; k <= i1; k++) { const v = s.y[k]; if (!Number.isFinite(v)) { pen = false; continue } if (pen) g.lineTo(px(x[k]), y(v, q)); else { g.moveTo(px(x[k]), y(v, q)); pen = true } } }
      else { for (let k = i0; k <= i1; k++) { const v = s.y[k]; if (!Number.isFinite(v)) continue; const c = Math.round(px(x[k]) - L); if (c !== col) { flush(); col = c; lo = hi = first = last = v } else { if (v < lo) lo = v; if (v > hi) hi = v; last = v } } flush() }
      g.stroke(); g.setLineDash([])
    }
    g.restore()
    if (on) (['A', 'B'] as const).forEach((_, k) => { const p = L + W * cur[k]; g.strokeStyle = css('--text'); g.globalAlpha = 0.75; g.setLineDash([3, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(p, T); g.lineTo(p, T + H); g.stroke(); g.setLineDash([]); g.globalAlpha = 1
      for (const s of shown) { const q = ranges[units.indexOf(s.unit)]; if (!q) continue; const v = valueAt(x, s.y, at(p)); g.fillStyle = colOf(s); g.beginPath(); g.arc(p, y(v, q), 3, 0, 7); g.fill() } })
  }, [w, height, series, hidden.join(), a, b, on, cur, tick, n, marks]) // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (f: number, mid = 0.5) => { const span = (b - a) * f, m = a + (b - a) * mid; if (span >= full[1] - full[0]) { setView(null); return } if (span < (full[1] - full[0]) * 1e-5) return; let lo = m - span * mid; lo = Math.max(full[0], Math.min(full[1] - span, lo)); setView([lo, lo + span]) }
  const pan = (f: number) => { const span = b - a, lo = Math.max(full[0], Math.min(full[1] - span, a + span * f)); if (view) setView([lo, lo + span]) }
  const turn = useRef<(ev: WheelEvent) => void>(() => undefined)
  turn.current = ev => { if (ev.shiftKey) pan(Math.sign(ev.deltaY || ev.deltaX) * 0.1); else zoom(ev.deltaY > 0 ? 1.25 : 0.8, Math.min(1, Math.max(0, (ev.offsetX - L) / W))) }
  useEffect(() => { // Rad nur mit eigenem Hörer: React meldet es passiv an, dann rollt die Seite mit
    const e = ref.current; if (!e) return
    const wheel = (ev: WheelEvent) => { if (!ev.ctrlKey && !ev.shiftKey) return; ev.preventDefault(); turn.current(ev) }
    e.addEventListener('wheel', wheel, { passive: false }); return () => e.removeEventListener('wheel', wheel)
  }, [n < 2])
  const keys = (e: KE) => { const k = e.key; if (k === '+' || k === '=') zoom(0.7); else if (k === '-') zoom(1.4); else if (k === '0') setView(null); else if (k === 'ArrowLeft') pan(-0.15); else if (k === 'ArrowRight') pan(0.15); else if (k.toLowerCase() === 'm') setOn(!on); else return; e.preventDefault(); e.stopPropagation() }
  const move = (k: 0 | 1, f: number) => { const v = Math.min(1, Math.max(0, f)); setCur(k ? [cur[0], v] : [v, cur[1]]) }
  const drag = (k: 0 | 1) => ({ onPointerDown: (e: PE) => { (e.target as HTMLElement).setPointerCapture(e.pointerId) }, onPointerMove: (e: PE) => { if (!(e.target as HTMLElement).hasPointerCapture(e.pointerId)) return; const r = box.current!.getBoundingClientRect(); move(k, (e.clientX - r.left - L) / W) } })
  if (n < 2) return null
  const xa = at(L + W * cur[0]), xb = at(L + W * cur[1]), dx = xb - xa
  return (
    <div className="wbplot">
      <div className="wbplotbar" role="toolbar" aria-label="Diagramm">
        <button className={`mini${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setOn(!on)} title="Messlinien A und B ein- oder ausblenden (M)">Messlinien</button>
        <span className="sp" />
        <button className="mini" onClick={() => zoom(0.6, on ? cur[0] : 0.5)} title="Vergrößern (+ oder Strg + Mausrad)" aria-label="Vergrößern">+</button>
        <button className="mini" disabled={!view} onClick={() => zoom(1.7)} title="Verkleinern (−)" aria-label="Verkleinern">−</button>
        <button className="mini" disabled={!view} onClick={() => setView(null)} title="Alles zeigen (0)">Alles</button>
      </div>
      <div ref={box} className="wbcanvas" style={{ height }}>
        <canvas ref={ref} data-plot={canvasId} tabIndex={0} onKeyDown={keys} onDoubleClick={() => setView(null)} role="img" aria-label={`${label}. Tasten: + und − Ausschnitt, Pfeile verschieben, 0 alles, M Messlinien`} style={{ width: '100%', height }} />
        {on && ([0, 1] as const).map(k => <button key={k} className="wbcur" style={{ left: L + W * cur[k] }} role="slider" aria-label={`Messlinie ${'AB'[k]}`} aria-valuenow={k ? xb : xa} aria-valuetext={withUnit(k ? xb : xa, xUnit)} title={`Messlinie ${'AB'[k]}: ziehen oder Pfeiltasten (Umschalt für große Schritte)`}
          {...drag(k)} onKeyDown={e => { const s = e.shiftKey ? 0.05 : 1 / W; if (e.key === 'ArrowLeft') move(k, cur[k] - s); else if (e.key === 'ArrowRight') move(k, cur[k] + s); else if (e.key === 'Home') move(k, 0); else if (e.key === 'End') move(k, 1); else return; e.preventDefault(); e.stopPropagation() }}>{'AB'[k]}</button>)}
      </div>
      {on && <div className="wbdelta" aria-live="polite"><span>A <b>{withUnit(xa, xUnit)}</b></span><span>B <b>{withUnit(xb, xUnit)}</b></span><span>Abstand <b>{withUnit(Math.abs(dx), xUnit)}</b></span>{xUnit === 's' && dx !== 0 && <span>entspricht <b>{si(1 / Math.abs(dx), 'Hz', 4)}</b></span>}</div>}
      <div className="wbscroll"><table className="wbt wbch">
        <thead><tr><th>Kanal</th>{on ? <><th className="n">bei A</th><th className="n">bei B</th><th className="n">B − A</th></> : stats ? <><th className="n">Mittel</th><th className="n">Effektiv</th><th className="n">kleinster</th><th className="n">größter</th><th className="n" title="Frequenz und Einschaltanteil, wenn sich der Verlauf wiederholt">Frequenz</th></> : <><th className="n">kleinster</th><th className="n">größter</th></>}{onRemove && <th />}</tr></thead>
        <tbody>{series.map(s => {
          const off = hidden.includes(s.id), va = on ? valueAt(x, s.y, xa) : 0, vb = on ? valueAt(x, s.y, xb) : 0
          const m = !on ? measure(Array.prototype.slice.call(x, i0, i1 + 1), Array.prototype.slice.call(s.y, i0, i1 + 1).map((v: number) => Number.isFinite(v) ? v : 0)) : undefined
          let lo = Infinity, hi = -Infinity; if (!on) for (let k = i0; k <= i1; k++) { const v = s.y[k]; if (v < lo) lo = v; if (v > hi) hi = v }
          return <tr key={s.id} className={off ? 'off' : ''}><td><button className="wbkanal" aria-pressed={!off} onClick={() => setHidden(off ? hidden.filter(h => h !== s.id) : [...hidden, s.id])} title={off ? 'Kanal zeigen' : 'Kanal ausblenden'}><i style={{ background: off ? 'transparent' : colOf(s), borderColor: colOf(s) }} />{s.label}</button></td>
            {on ? <><td className="n">{withUnit(va, s.unit)}</td><td className="n">{withUnit(vb, s.unit)}</td><td className="n">{withUnit(vb - va, s.unit)}</td></>
              : stats ? <><td className="n">{withUnit(m!.mean, s.unit)}</td><td className="n">{withUnit(m!.rms, s.unit)}</td><td className="n">{withUnit(lo, s.unit)}</td><td className="n">{withUnit(hi, s.unit)}</td><td className="n">{m!.freq ? si(m!.freq, 'Hz', 3) : '–'}{m!.freq && m!.duty !== undefined ? <small>{Math.round(m!.duty * 100)} %</small> : null}</td></> : <><td className="n">{withUnit(lo, s.unit)}</td><td className="n">{withUnit(hi, s.unit)}</td></>}
            {onRemove && <td className="n"><button className="wbx" onClick={() => onRemove(s.id)} aria-label={`Kanal ${s.label} entfernen`} title="Kanal entfernen">×</button></td>}</tr>
        })}</tbody>
      </table></div>
      {view && <p className="wbnote">Die Werte gelten für den gezeigten Ausschnitt.</p>}
    </div>
  )
}
