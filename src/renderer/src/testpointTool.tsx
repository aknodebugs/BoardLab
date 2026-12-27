// Layout: Prüfpunkte und Passermarken. Ein Klick schlägt Plätze vor (Ringe auf der Platine), Klick auf einen anderen
// Ring wählt ihn, Klick woanders sucht dort; „Setzen" übernimmt als ein Rückgängig-Schritt und füllt die Flächen neu.
import { useEffect, useState, type ReactNode } from 'react'
import type { Board, Side, Vec2 } from '@core/model'
import { isFiducial, isTestPoint } from '@core/model'
import { removeItems } from '@core/edit/edit'
import { applyTestPoint, testPointFootprint, testPointPlan, tpLibId, TP_SIZES, type TpPlan } from '@core/edit/testpoints'
import { FID, FID_LIB_ID } from '@core/edit/fiducials'
import { loadFootprint } from './partSource'
import { useFiducialProposal } from './fiducialProposal'
import { useNow, useOnce } from './asyncGuard'
import { fmt } from './util'
import { P } from './palette'

const SIZE_LABEL: Record<number, string> = { 1: '1,0 mm – Messspitze', 1.5: '1,5 mm', 2: '2,0 mm – Prüfadapter' }

export interface TestpointTool {
  /** Ringe der Vorschläge in Platinen-Koordinaten zeichnen (px = ein Bildschirmpixel in mm) */
  draw(ctx: CanvasRenderingContext2D, px: number): void
  /** Beschriftung der Vorschläge in Bildschirm-Koordinaten */
  label(ctx: CanvasRenderingContext2D, screen: (p: Vec2) => Vec2): void
  /** Klick auf die Platine; true = vom Vorschlag verbraucht */
  click(p: Vec2, tol: number): boolean
  /** Esc verwirft, Enter setzt; true = verbraucht */
  key(k: string): boolean
  /** Hinweiszeile, solange ein Vorschlag offen ist */
  hint: string
  panel: ReactNode
}

export function useTestpoints(o: {
  board: Board; onChange(b: Board): void
  /** übernimmt eine Änderung und füllt die Kupferflächen neu */
  apply(b: Board): void
  setMsg(s: string): void; focus(p: Vec2): void; select(fi: number): void; requestDraw(): void
  /** Bauteil fi wurde gelöscht – die Auswahl muss nachrücken */
  removed(fi: number): void
  defaultNet: number; netOptions: ReactNode; layerColor(l: string): string
}): TestpointTool {
  const { board } = o
  const [net, setNet] = useState(0)
  const [d, setD] = useState(1)
  const [side, setSide] = useState<'auto' | Side>('auto')
  const [pend, setPend] = useState<{ base: Board; plan: TpPlan; pick: number } | null>(null)
  const [info, setInfo] = useState('')
  const [open, setOpen] = useState(false)
  const now = useNow({ board, pend }), once = useOnce()
  const fid = useFiducialProposal(board, b => o.apply(b))
  useEffect(() => { if (pend && pend.base !== board) { setPend(null); setInfo('Platine hat sich geändert – bitte neu vorschlagen.') } }, [board]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { o.requestDraw() }, [pend, fid.plan]) // eslint-disable-line react-hooks/exhaustive-deps
  const useNet = net || o.defaultNet
  const netName = (n: number) => board.nets[n] || `Netz ${n}`

  const show = (plan: TpPlan, pick: number) => {
    const s = plan.spots[pick]
    setPend({ base: board, plan, pick })
    setInfo(plan.notes.join(' '))
    if (s) { o.focus(s.at); o.setMsg('') } else o.setMsg(plan.notes.join(' '))
  }
  const suggest = (near?: Vec2) => {
    if (!useNet) { o.setMsg('Erst ein Netz wählen – oder eine Leiterbahn bzw. ein Via des Netzes anklicken.'); return }
    void loadFootprint(tpLibId(d))
    show(testPointPlan(board, useNet, { d, side, near }), 0)
  }
  // Während der Footprint lädt: ein zweites Enter setzte den Prüfpunkt doppelt, Esc oder ein anderer Ring gelten noch.
  const place = () => once.run(async () => {
    if (!pend) return
    const fp = await loadFootprint(tpLibId(pend.plan.d)), p = now.current?.pend
    if (!p || p.plan !== pend.plan) return
    if (now.current?.board !== p.base) { setPend(null); setInfo('Platine hat sich geändert – bitte neu vorschlagen.'); return }
    const s = p.plan.spots[p.pick]; if (!s) return
    const b = applyTestPoint(p.base, p.plan, fp ?? testPointFootprint(p.plan.d), p.pick)
    setPend(null); setInfo('')
    o.setMsg(`${p.plan.ref} an ${p.plan.netName} gesetzt (${s.side === 'top' ? 'oben' : 'unten'}). Strg+Z nimmt ihn zurück.`)
    o.apply(b)
    o.select(b.footprints.length - 1)
  })
  const other = () => { if (pend && pend.plan.spots.length > 1) { const pick = (pend.pick + 1) % pend.plan.spots.length; setPend({ ...pend, pick }); o.focus(pend.plan.spots[pick].at) } }
  const del = (fi: number) => { if (board.footprints[fi]?.locked) { o.setMsg(`${board.footprints[fi].ref || 'Das Bauteil'} ist festgesetzt. Erst in den Eigenschaften lösen.`); return } o.removed(fi); o.apply(removeItems(board, [{ k: 'fp', i: fi }])); o.setMsg(`${board.footprints[fi]?.ref || 'Bauteil'} gelöscht. Strg+Z holt es zurück.`) }

  const draw = (ctx: CanvasRenderingContext2D, px: number) => {
    if (pend) {
      const r = pend.plan.d / 2
      pend.plan.spots.forEach((s, i) => {
        if (i === pend.pick) return
        ctx.strokeStyle = o.layerColor(s.layer); ctx.globalAlpha = 0.55; ctx.lineWidth = 1.2 * px
        ctx.beginPath(); ctx.arc(s.at.x, s.at.y, r, 0, Math.PI * 2); ctx.stroke()
      })
      const s = pend.plan.spots[pend.pick]
      if (s) {
        ctx.globalAlpha = 1
        if (s.stub) { ctx.strokeStyle = P.hi; ctx.lineWidth = Math.max(s.w ?? 0.2, 2 * px); ctx.setLineDash([4 * px, 3 * px]); ctx.beginPath(); ctx.moveTo(s.stub[0].x, s.stub[0].y); ctx.lineTo(s.stub[1].x, s.stub[1].y); ctx.stroke(); ctx.setLineDash([]) }
        ctx.fillStyle = o.layerColor(s.layer); ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.arc(s.at.x, s.at.y, r, 0, Math.PI * 2); ctx.fill()
        ctx.globalAlpha = 1; ctx.strokeStyle = P.hi; ctx.lineWidth = 2 * px; ctx.beginPath(); ctx.arc(s.at.x, s.at.y, r + 3 * px, 0, Math.PI * 2); ctx.stroke()
      }
    }
    if (fid.plan) {
      ctx.strokeStyle = P.fid; ctx.globalAlpha = 1; ctx.lineWidth = 2 * px; ctx.setLineDash([4 * px, 3 * px])
      for (const it of fid.plan.items) { ctx.beginPath(); ctx.arc(it.at.x, it.at.y, FID.pad / 2 + FID.mask, 0, Math.PI * 2); ctx.stroke() }
      ctx.setLineDash([]); ctx.fillStyle = P.fid; ctx.globalAlpha = 0.7
      for (const it of fid.plan.items) { ctx.beginPath(); ctx.arc(it.at.x, it.at.y, FID.pad / 2, 0, Math.PI * 2); ctx.fill() }
    }
    ctx.globalAlpha = 1
  }
  const label = (ctx: CanvasRenderingContext2D, screen: (p: Vec2) => Vec2) => {
    const tag = (p: Vec2, text: string, col: string) => {
      const q = screen(p); ctx.font = '11px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'
      const tw = ctx.measureText(text).width
      ctx.fillStyle = P.tag; ctx.fillRect(q.x + 10, q.y - 8, tw + 8, 16); ctx.fillStyle = col; ctx.fillText(text, q.x + 14, q.y)
    }
    const s = pend?.plan.spots[pend.pick]
    if (pend && s) tag(s.at, `${pend.plan.ref} neu · ${pend.pick + 1}/${pend.plan.spots.length}`, P.hi)
    if (fid.plan) for (const it of fid.plan.items) tag(it.at, `neu · ${it.corner}`, P.fid)
  }
  const click = (p: Vec2, tol: number) => {
    if (!pend) return false
    const spots = pend.plan.spots
    let best = -1, bd = Infinity
    spots.forEach((s, i) => { const dd = Math.hypot(s.at.x - p.x, s.at.y - p.y); if (dd < bd) { bd = dd; best = i } })
    if (best >= 0 && bd <= Math.max(tol, pend.plan.d / 2 + 0.3)) { setPend({ ...pend, pick: best }); return true }
    if (!spots.length || bd > 3) { show(testPointPlan(board, pend.plan.net, { d: pend.plan.d, side, near: p }), 0); return true }
    return true
  }
  const key = (k: string) => {
    if (k === 'escape' && (pend || fid.plan)) { setPend(null); fid.discard(); o.setMsg('Vorschlag verworfen.'); return true }
    if (k === 'enter' && pend) { void place(); return true }
    return false
  }
  const s = pend?.plan.spots[pend.pick]
  const hint = pend ? (s ? `Prüfpunkt ${pend.plan.ref} an ${pend.plan.netName}: ${s.text}. Klick auf einen anderen Ring wählt ihn, Klick woanders sucht dort. Enter setzt, Esc verwirft.` : pend.plan.notes.join(' '))
    : fid.plan ? `Passermarken: ${fid.plan.items.length} Vorschläge (violett). „Übernehmen" setzt sie, Esc verwirft.` : ''

  const parts = board.footprints.map((f, i) => ({ f, i })).filter(x => isTestPoint(x.f) || isFiducial(x.f))
  const panel = (
    <details className="rules" data-help="layout-testpoints" open={open || !!pend || !!fid.plan} onToggle={e => { const v = (e.target as HTMLDetailsElement).open; if (v !== open) setOpen(v); if (v) { void loadFootprint(tpLibId(d)); void loadFootprint(FID_LIB_ID) } }}>
      <summary>Prüfpunkte und Passermarken{parts.length ? ` (${parts.length})` : ''}</summary>
      <label className="field"><span>Netz</span><select value={useNet} onChange={e => setNet(+e.target.value)}><option value={0}>– wählen –</option>{o.netOptions}</select></label>
      <label className="field"><span>Größe</span><select value={d} onChange={e => setD(+e.target.value)}>{TP_SIZES.map(x => <option key={x} value={x}>{SIZE_LABEL[x]}</option>)}</select></label>
      <label className="field" title="Automatisch: von der Seite ohne Bauteile (meist unten); ist dort kein Platz, die andere Seite"><span>Seite</span><select value={side} onChange={e => setSide(e.target.value as 'auto' | Side)}><option value="auto">automatisch</option><option value="top">oben</option><option value="bottom">unten</option></select></label>
      <div className="row"><button disabled={!useNet} onClick={() => suggest()} title="Sucht freie Plätze auf einer Leiterbahn, in der Fläche oder mit kurzem Stich (0°/45°/90°)">Prüfpunkt an Netz</button></div>
      {pend && <div className="advice">
        {s ? <>{pend.plan.ref} an <strong>{netName(pend.plan.net)}</strong>: {s.text} · Platz {pend.pick + 1} von {pend.plan.spots.length}</> : pend.plan.notes.join(' ')}
        {s && pend.plan.notes.length > 0 && <div className="sub">{pend.plan.notes.join(' ')}</div>}
        <div className="row">
          {s && <button onClick={() => void place()} title="Setzt den Prüfpunkt (Enter) und füllt die Flächen neu">Setzen</button>}
          {pend.plan.spots.length > 1 && <button onClick={other}>Anderer Platz</button>}
          <button onClick={() => setPend(null)}>Verwerfen</button>
        </div>
      </div>}
      {!pend && info && <div className="hint">{info}</div>}
      <div className="row"><button onClick={fid.suggest} title="Drei Passermarken je bestückter Seite, möglichst nah an die Ecken, mit freiem Hof">Passermarken vorschlagen</button></div>
      {fid.plan && <div className="advice">
        {fid.plan.items.length} Passermarke{fid.plan.items.length === 1 ? '' : 'n'}: {fid.plan.items.map(i => `${i.corner} (${i.side === 'top' ? 'oben' : 'unten'})`).join(', ')}
        {fid.plan.notes.length > 0 && <div className="sub">{fid.plan.notes.join(' ')}</div>}
        <div className="row"><button onClick={() => void fid.apply()}>Übernehmen</button><button onClick={fid.discard}>Verwerfen</button></div>
      </div>}
      {!fid.plan && fid.info && <div className="hint">{fid.info}</div>}
      {parts.length > 0 && <div className="list pours">{parts.map(({ f, i }) => (
        <div key={i} className="item" onClick={() => { o.select(i); o.focus(f.at) }} title="Zeigen und auswählen">
          <span>{f.ref || '–'}</span>
          <small>{isFiducial(f) ? 'Passermarke' : netName(f.pads[0]?.net ?? 0)} · {f.side === 'top' ? 'oben' : 'unten'}{isTestPoint(f) && f.pads[0] ? ` · ${fmt(f.pads[0].size.x, 1)} mm` : ''}</small>
          <button className="link" onClick={e => { e.stopPropagation(); del(i) }}>Löschen</button>
        </div>))}</div>}
      <div className="hint">Prüfpunkte und Passermarken stehen nur auf der Platine – nicht in Stückliste und Bestückungsliste. Passermarken helfen dem Bestücker beim Ausrichten, vor allem bei feinem Raster.</div>
    </details>
  )
  return { draw, label, click, key, hint, panel }
}
