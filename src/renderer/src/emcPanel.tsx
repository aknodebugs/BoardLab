import { useState } from 'react'
import type { Board, Side } from '@core/model'
import { estimateEmission, type EmcResult, type RefStatus } from '@core/emc/analyze'
import { HOT_LOOP_SOURCE, LOOP_LIMITS, type HotLoop } from '@core/emc/hotLoop'
import { fmt } from './util'

export const EMC_COLORS: Record<RefStatus, string> = { ok: '#39d98a', far: '#ffb547', none: '#ff4d4d', mains: '#d266ff' }

/** Overlay für eine Platinenseite: Bezugsflächen, Bahnen nach Rückstrompfad eingefärbt, Kondensator- und Abstandsmarken. */
export function paintEmc(board: Board, res: EmcResult, side: Side, selNet: number | null, selLoop: string | null = null): HTMLCanvasElement {
  const W = board.bbox.maxX - board.bbox.minX, H = board.bbox.maxY - board.bbox.minY
  const ppm = Math.max(8, Math.min(40, 6000 / Math.max(W, H)))
  const c = document.createElement('canvas'); c.width = Math.round(W * ppm); c.height = Math.round(H * ppm)
  const ctx = c.getContext('2d')!
  ctx.fillStyle = 'rgba(4,6,10,0.7)'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.setTransform(ppm, 0, 0, ppm, -board.bbox.minX * ppm, -board.bbox.minY * ppm)
  const layer = side === 'top' ? 'F.Cu' : 'B.Cu'
  const mains = new Set(res.mains?.nets ?? [])
  // Kupferflächen dieser Lage
  for (const z of board.zones) {
    if (z.layer !== layer) continue
    ctx.fillStyle = mains.has(board.nets[z.net]) ? 'rgba(210,102,255,0.3)' : 'rgba(70,150,215,0.3)'
    z.polys.forEach((p, i) => {
      ctx.beginPath()
      for (const ring of [p, ...(z.holes?.[i] ?? [])]) { if (ring.length < 3) continue; ctx.moveTo(ring[0].x, ring[0].y); for (let k = 1; k < ring.length; k++) ctx.lineTo(ring[k].x, ring[k].y); ctx.closePath() }
      ctx.fill('evenodd')
    })
  }
  ctx.lineCap = 'round'
  for (const pass of [0, 1]) for (const s of res.segments) {
    if (s.layer !== layer) continue
    const bad = s.status === 'far' || s.status === 'none'
    if ((pass === 1) !== bad) continue // auffällige Stücke zuletzt, damit sie oben liegen
    ctx.globalAlpha = selNet !== null && s.net !== selNet ? 0.18 : 1
    ctx.strokeStyle = EMC_COLORS[s.status]; ctx.lineWidth = Math.max(s.w, bad ? 0.5 : 0.3)
    ctx.beginPath(); ctx.moveTo(s.a.x, s.a.y); ctx.lineTo(s.b.x, s.b.y); ctx.stroke()
  }
  ctx.globalAlpha = 1
  if (side === 'top') for (const d of res.decaps) {
    const col = !d.cap ? EMC_COLORS.none : d.bulkOnly || d.distance > 8 ? EMC_COLORS.none : d.distance > 4 ? EMC_COLORS.far : EMC_COLORS.ok
    ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 0.18
    if (d.capAt) { ctx.setLineDash([0.6, 0.4]); ctx.beginPath(); ctx.moveTo(d.at.x, d.at.y); ctx.lineTo(d.capAt.x, d.capAt.y); ctx.stroke(); ctx.setLineDash([]) }
    ctx.beginPath(); ctx.arc(d.at.x, d.at.y, 0.7, 0, Math.PI * 2); ctx.stroke()
  }
  if (res.mains && res.mains.layer === layer) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.25; ctx.setLineDash([0.8, 0.5])
    ctx.beginPath(); ctx.moveTo(res.mains.a.x, res.mains.a.y); ctx.lineTo(res.mains.b.x, res.mains.b.y); ctx.stroke(); ctx.setLineDash([])
    ctx.beginPath(); ctx.arc(res.mains.a.x, res.mains.a.y, 0.9, 0, Math.PI * 2); ctx.stroke()
  }
  paintHotLoops(ctx, res, layer, selLoop)
  return c
}

export const HOT_COLORS = { ok: '#39d98a', info: '#ffd166', warn: '#ff7a59' } as const
/** Schaltschleifen: Fläche gefüllt, Teilstücke auf dieser Lage durchgezogen, auf anderen Lagen gestrichelt */
function paintHotLoops(ctx: CanvasRenderingContext2D, res: EmcResult, layer: string, sel: string | null) {
  for (const l of res.hotLoops ?? []) {
    if (l.status !== 'ok' || l.poly.length < 3 || (sel && sel !== l.ref)) continue
    const col = HOT_COLORS[l.level]
    ctx.globalAlpha = 0.28; ctx.fillStyle = col
    ctx.beginPath(); ctx.moveTo(l.poly[0].x, l.poly[0].y); for (const p of l.poly.slice(1)) ctx.lineTo(p.x, p.y); ctx.closePath(); ctx.fill('evenodd')
    ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineCap = 'round'
    for (const g of l.legs) {
      for (let k = 1; k < g.pts.length; k++) {
        const own = g.inside || !g.routed || g.layers[k] === layer
        ctx.lineWidth = own ? 0.35 : 0.2; ctx.setLineDash(g.inside ? [0.25, 0.35] : own ? [] : [0.6, 0.4])
        ctx.beginPath(); ctx.moveTo(g.pts[k - 1].x, g.pts[k - 1].y); ctx.lineTo(g.pts[k].x, g.pts[k].y); ctx.stroke()
      }
    }
    ctx.setLineDash([])
  }
}

const LVL = { ok: 'ok', warn: 'warn', error: 'error' } as const
const SEV = { error: 'Fehler', warn: 'Warnung', info: 'Hinweis', ok: 'In Ordnung' } as const

export function EmcPanel({ board, result, run, selNet, setSelNet, selLoop, setSelLoop }: {
  board: Board; result: EmcResult | null; run: () => void; selNet: number | null; setSelNet: (n: number | null) => void
  selLoop?: string | null; setSelLoop?: (r: string | null) => void
}) {
  const [f, setF] = useState(1), [i, setI] = useState(20), [tr, setTr] = useState(5)
  const sel = result?.nets.find(n => n.net === selNet)
  const em = sel ? estimateEmission(sel.loopArea, f * 1e6, i / 1000, tr) : undefined
  const share = result && result.totalLength > 0 ? result.unrefLength / result.totalLength : 0

  return (
    <>
      <h2>EMV-Analyse</h2>
      <button className="primary run" onClick={run}>{result ? 'Neu analysieren' : 'EMV-Analyse starten'}</button>
      <p className="hint">Geprüft wird die Geometrie des Layouts: Bezugsfläche und Rückstrompfad jeder Leiterbahn, Stromschleifen, Abblockkondensatoren, Lagenaufbau und der Abstand zur Netzspannung. Das ist keine Feldsimulation und ersetzt keine EMV-Messung – es findet die Ursachen, an denen Platinen dort typischerweise scheitern.</p>

      {result && (
        <>
          <div className="cards">
            <div className={`stat ${share > 0.25 ? 'error' : share > 0.08 ? 'warn' : 'ok'}`}><b>{Math.round(share * 100)} %</b><span>Bahnlänge ohne Bezugsfläche</span></div>
            <div className={`stat ${result.gaps > 6 ? 'warn' : result.gaps ? '' : 'ok'}`}><b>{result.gaps}</b><span>Unterbrechungen im Rückweg</span></div>
            <div className="stat"><b>{fmt(result.loopArea, 0)}</b><span>mm² Schleifenfläche (ideal {fmt(result.loopIdeal, 0)})</span></div>
          </div>

          {(result.hotLoops?.length ?? 0) > 0 && <HotLoopSection loops={result.hotLoops} sel={selLoop ?? null} setSel={setSelLoop} />}

          <h2>Lagenaufbau</h2>
          <div className={`finding ${LVL[result.stackVerdict.level]}`}><b>{result.stackVerdict.title}</b><p>{result.stackVerdict.text}</p></div>
          <table className="tbl">
            <thead><tr><th>Lage</th><th>Kupferfläche</th><th>Rolle</th><th>Bezugsnetze</th></tr></thead>
            <tbody>{result.layers.map(l => <tr key={l.name}><td><b>{l.name}</b></td><td>{Math.round(l.coverage * 100)} %</td><td>{l.role}</td><td>{l.refNets.join(', ') || '–'}</td></tr>)}</tbody>
          </table>

          <h2>Farben im Bild</h2>
          <div className="legendrow">
            <span><i style={{ background: EMC_COLORS.ok }} />Bezugsfläche darunter</span>
            <span><i style={{ background: EMC_COLORS.far }} />Bezug 1–4 mm seitlich</span>
            <span><i style={{ background: EMC_COLORS.none }} />kein Bezug</span>
            <span><i style={{ background: EMC_COLORS.mains }} />Netzspannung</span>
            <span><i style={{ background: 'rgba(70,150,215,0.6)' }} />Kupferfläche</span>
          </div>

          <h2>Netze nach Schleifenfläche <small>anklicken zum Hervorheben</small></h2>
          <table className="tbl click">
            <thead><tr><th>Netz</th><th>Länge</th><th>ohne Bezug</th><th>Schleife</th></tr></thead>
            <tbody>{result.nets.slice(0, 40).map(n => (
              <tr key={n.net} className={n.net === selNet ? 'on' : ''} onClick={() => setSelNet(n.net === selNet ? null : n.net)}>
                <td><b>{n.name}</b>{n.gaps > 0 && <span className="chip warn">{n.gaps}×</span>}</td><td>{fmt(n.length, 0)} mm</td>
                <td className={n.unref > n.length * 0.25 ? 'bad' : ''}>{fmt(n.unref, 0)} mm</td><td>{fmt(n.loopArea, 0)} mm²</td></tr>
            ))}</tbody>
          </table>

          {sel && (
            <div className="selcard part">
              <div className="big">{sel.name}<small>Überschlag der Abstrahlung</small></div>
              <p className="hint">Trage ein, was auf diesem Netz geschaltet wird. Daraus ergibt sich, ob die Schleife von {fmt(sel.loopArea, 0)} mm² für die Grenzwerte der Klasse B (Wohnbereich, 3 m Messabstand) klein genug ist.</p>
              <label className="field"><span>Schaltfrequenz</span><div className="num"><input type="number" min={0.001} step="any" value={f} onChange={e => setF(+e.target.value)} /><em>MHz</em></div></label>
              <label className="field"><span>Geschalteter Strom</span><div className="num"><input type="number" min={0.1} step="any" value={i} onChange={e => setI(+e.target.value)} /><em>mA</em></div></label>
              <label className="field"><span>Flankenzeit</span><div className="num"><input type="number" min={0.1} step="any" value={tr} onChange={e => setTr(+e.target.value)} /><em>ns</em></div></label>
              {em ? (
                <div className={`finding ${em.margin < 0 ? 'error' : em.margin < 6 ? 'warn' : 'ok'}`}>
                  <b>{em.margin < 0 ? `Rechnerisch ${fmt(-em.margin, 0)} dB über dem Grenzwert` : `Rechnerisch ${fmt(em.margin, 0)} dB Reserve`}</b>
                  <p>Kritischste Oberwelle bei {fmt(em.worstFreq / 1e6, 0)} MHz: {fmt(em.worstLevel, 0)} dBµV/m bei Grenzwert {em.limit} dBµV/m. Zulässig wären mit diesen Werten bis zu {fmt(em.maxArea, 0)} mm² Schleife{sel.loopIdeal < em.maxArea && em.margin < 0 ? ` – mit durchgehender Masselage (${fmt(sel.loopIdeal, 0)} mm²) wäre das erfüllt` : ''}.</p>
                </div>
              ) : <p className="hint">Unter 30 MHz gibt es keinen Grenzwert für die Abstrahlung – mit diesen Werten liegt keine Oberwelle im geprüften Bereich.</p>}
              <p className="hint">Formel nach Ott für eine kleine Stromschleife mit trapezförmigem Signal. Größenordnung zum Vergleichen von Varianten – Kabel, Gehäuse und Gleichtaktströme sind nicht enthalten und dominieren in der Praxis oft.</p>
            </div>
          )}

          {result.decaps.length > 0 && <>
            <h2>Abblockkondensatoren</h2>
            <table className="tbl">
              <thead><tr><th>Baustein</th><th>Schiene</th><th>Kondensator</th><th>Abstand</th></tr></thead>
              <tbody>{result.decaps.map(d => (
                <tr key={d.ref + d.rail}><td><b>{d.ref}</b><div className="sub">{d.value}</div></td><td>{d.rail}</td><td>{d.cap ? `${d.cap} (${d.capValue})` : '–'}</td>
                  <td>{d.cap ? <span className={`chip ${d.bulkOnly || d.distance > 8 ? 'warn' : d.distance > 4 ? 'info' : 'ok'}`}>{fmt(d.distance)} mm</span> : <span className="chip error">fehlt</span>}</td></tr>
              ))}</tbody>
            </table>
          </>}

          {result.mains && <>
            <h2>Netzspannung</h2>
            <div className={`finding ${result.mains.minClearance < 3 ? 'error' : result.mains.minClearance < 6 ? 'warn' : 'ok'}`}>
              <b>{fmt(result.mains.minClearance)} mm Abstand zur Kleinspannung</b>
              <p>Als Netzspannung erkannt: {result.mains.nets.join(', ')}. Engste Stelle zum Netz {result.mains.other} auf {result.mains.layer}, im Bild weiß markiert. Gemessen wird Kupfer zu Kupfer auf derselben Lage mit ±{fmt(result.dx * 1.5, 1)} mm Genauigkeit; Bauteilkörper und Normvorgaben für dein Gerät prüft das nicht.</p>
            </div>
          </>}

          <h2>Befunde</h2>
          <div className="findings">
            {result.findings.map((x, k) => (
              <div key={k} className={`finding ${x.severity}`}>
                <div className="fhead"><span className={`chip ${x.severity}`}>{SEV[x.severity]}</span><em>{x.category}</em></div>
                <b>{x.title}</b><p>{x.detail}</p>
              </div>
            ))}
          </div>
          <p className="hint">Rückleiter: {result.returnNets.join(', ') || 'keiner erkannt'}. Bauteile sind in dieser Ansicht ausgeblendet. Die Schleifenfläche rechnet je Bahnstück mit dem Abstand zum nächsten Bezugskupfer (Lagenabstand und seitlicher Versatz).</p>
        </>
      )}
    </>
  )
}

/** Schaltschleifen der Schaltregler (Hot-Loop) */
function HotLoopSection({ loops, sel, setSel }: { loops: HotLoop[]; sel: string | null; setSel?: (r: string | null) => void }) {
  return (
    <>
      <h2 data-help="hot-loop">Schaltschleifen der Regler <small>anklicken zum Hervorheben</small></h2>
      <table className="tbl click">
        <thead><tr><th>Regler</th><th>Art</th><th>Fläche</th><th>Länge</th></tr></thead>
        <tbody>{loops.map(l => (
          <tr key={l.ref} className={l.ref === sel ? 'on' : ''} onClick={() => setSel?.(l.ref === sel ? null : l.ref)}>
            <td><b>{l.ref}</b><div className="sub">{l.value}</div></td>
            <td>{l.topology === 'buck' ? 'Abwärts' : 'Aufwärts'}{l.status === 'ok' ? (l.sync ? ', synchron' : ', Diode') : ''}</td>
            <td>{l.status === 'ok' ? <span className={`chip ${l.level}`}>{fmt(l.area, 0)} mm²</span> : <span className="chip info">nicht bestimmbar</span>}</td>
            <td>{l.status === 'ok' ? `${fmt(l.length, 0)} mm` : '–'}</td>
          </tr>
        ))}</tbody>
      </table>
      {loops.filter(l => !sel || l.ref === sel).map(l => (
        <div key={l.ref} className={`finding ${l.status === 'ok' ? l.level : 'info'}`}>
          <b>{l.ref}: {l.status === 'ok' ? `${fmt(l.area, 0)} mm² Schleife` : 'Schleife nicht bestimmbar'}</b>
          {l.status === 'ok' ? <>
            <p>{l.parts.map(p => `${p.ref} = ${p.role}`).join(' · ')}</p>
            <p>{l.legs.map(g => g.inside ? `${g.from} → ${g.to} (${g.net})` : `${g.from} → ${g.to}: ${g.net} ${fmt(g.length, 1)} mm${g.vias ? `, ${g.vias}× Lagenwechsel` : ''}${g.routed ? '' : ', nicht verlegt'}`).join(' · ')}</p>
            {l.hints.map((h, i) => <p key={i}>→ {h}</p>)}
            <p className="hint">Geschätzt: {l.estimated.join('; ')}.</p>
          </> : <p>{l.why}. Ohne sichere Rollen (Eingangskondensator, Schalter, Diode) zeigt BoardLab keine Fläche an – Pinnamen im Schaltplan (VIN, SW, GND, VOUT) helfen.</p>}
        </div>
      ))}
      <p className="hint">Die Schleife, in der der Strom mit jeder Schaltflanke springt: beim Abwärtswandler Eingangskondensator – Schalter – Diode bzw. unterer Schalter – Masse, beim Aufwärtswandler Schalter – Diode – Ausgangskondensator – Masse. Weg je Teilstück durch das Kupfer des Netzes (Flächen als gerade Verbindung), im Bild gelb/orange. Grundsatz nach {HOT_LOOP_SOURCE}; die Richtwerte {LOOP_LIMITS.good} / {LOOP_LIMITS.ok} mm² sind geschätzt.</p>
    </>
  )
}
