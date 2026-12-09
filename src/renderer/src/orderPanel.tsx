import { useEffect, useMemo, useState } from 'react'
import type { Board } from '@core/model'
import { padPolygon } from '@core/geom'
import { footprintBox } from '@core/edit/edit'
import { bomLines, cplCorrection, fpName, lcscOf } from '@core/export/jlc'
import { assemblyKind, orderCheck, orderWaivable, pinOne, type OrderExtra, type OrderLevel, type PartInfo } from '@core/export/order'
import { drcWaivable } from '@core/drc'
import { waiverEntries } from '@core/review/waiverReport'
import { WaiveButton, WaivedList, WaiverManager } from './waiverUi'
import { priceEstimate, JLC_PRICES } from '@core/export/price'
import { applyAlternatives, findAlternatives } from '@core/export/alternatives'
import { parseJlcSearch, type OnlinePart } from '@core/library/online'
import { api, lcscPart } from './partSource'
import { isFiducial } from '@core/model'
import { FID } from '@core/edit/fiducials'
import type { FiducialProposal } from './fiducialProposal'
import { fmt } from './util'

const LABEL: Record<OrderLevel, string> = { ok: 'in Ordnung', info: 'Hinweis', warn: 'ansehen', stop: 'so nicht bestellen' }
const CHIP: Record<OrderLevel, string> = { ok: 'ok', info: 'info', warn: 'warn', stop: 'error' }
const HEAD: Record<OrderLevel, string> = { ok: 'Kann so zu JLCPCB', info: 'Kann so zu JLCPCB', warn: 'Bestellbar – vorher ansehen', stop: 'So noch nicht bestellen' }

/** Bestellampel: eine Zeile Ergebnis, darunter jeder Punkt mit Sprung zur Stelle. */
export function OrderLight({ board, go, onChange, suggestFiducials, editFields, simChecks }: { board: Board; go?(tab: 'layout' | 'measure'): void; onChange?(b: Board): void; /** Ergebnis der Soll/Ist-Prüfungen (Messen → Prüfungen): nicht erfüllte erscheinen als Warnung */ simChecks?: OrderExtra['checks']; /** Passermarken vorschlagen (Bestückungsvorschau zeigt sie) */ suggestFiducials?(): void; editFields?(refs: string[]): void }) {
  const [parts, setParts] = useState<Record<string, PartInfo | null> | undefined>()
  const [qty, setQty] = useState(5)
  const [busy, setBusy] = useState('')
  const codes = useMemo(() => [...new Set(bomLines(board).map(l => l.lcsc).filter(Boolean))], [board])
  useEffect(() => { setParts(undefined) }, [codes.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const res = useMemo(() => orderCheck(board, parts, qty, { checks: simChecks }), [board, parts, qty, simChecks])
  const entries = useMemo(() => waiverEntries(board, { order: [...res.items, ...res.waived.map(w => w.item)].map(orderWaivable) }), [board, res])
  const [stock, setStock] = useState<OnlinePart[] | null>(null)
  const [altBusy, setAltBusy] = useState(false)
  const [altErr, setAltErr] = useState('')
  const loadStock = () => { setAltBusy(true); setAltErr(''); api<{ built: string }>('/ext/jlc/stock').then(j => setStock(parseJlcSearch(j).hits)).catch(e => setAltErr('Sortiment nicht geladen: ' + (e as Error).message)).finally(() => setAltBusy(false)) }
  const alts = useMemo(() => stock ? findAlternatives(board, stock, parts, qty) : [], [board, stock, parts, qty])
  const est = useMemo(() => priceEstimate(board, qty, res.cost?.extended ?? 0), [board, qty, res.cost?.extended])
  const total = est.board.usd + (est.assembly ? est.assembly.setup + est.assembly.stencil + est.assembly.jointFee : 0) + (res.cost ? res.cost.parts + res.cost.extendedFee : 0)
  const usd = (v: number) => fmt(v, 2) + ' $'
  const fetchParts = async () => {
    const out: Record<string, PartInfo | null> = {}
    let failed = 0
    for (let i = 0; i < codes.length; i++) {
      setBusy(`Frage LCSC ab … ${i + 1} / ${codes.length}`)
      try { const d = await lcscPart(codes[i]); out[codes[i]] = d.part ? { stock: d.part.stock, jlc: d.part.jlc, prices: d.part.prices, price: d.part.price, currency: d.part.currency } : null }
      catch { failed++ }
    }
    setParts(out); setBusy(failed ? `${failed} Abfrage(n) ohne Antwort – Verbindung prüfen.` : '')
  }
  return (
    <>
      <h2>Bestellampel</h2>
      <div className={`orderlight ${res.level}`}><i /><div><b>{HEAD[res.level]}</b><span>{res.assembled} Bauteile werden bestückt{res.byHand ? `, ${res.byHand} von Hand` : ''} · {res.items.filter(i => i.level === 'stop').length} Sperre(n), {res.items.filter(i => i.level === 'warn').length} Punkt(e) zum Ansehen</span></div></div>
      <table className="tbl order">
        <tbody>{res.items.map((it, i) => (
          <tr key={i}><td><span className={`chip ${CHIP[it.level]}`}>{LABEL[it.level]}</span></td>
            <td><b>{it.title}</b><div className="sub">{it.detail}</div>{it.go === 'layout' && go && <button className="link" onClick={() => go('layout')}>Im Layout zeigen</button>}{it.go === 'measure' && go && <button className="link" onClick={() => go('measure')}>Prüfungen ansehen</button>}
              {onChange && it.level === 'warn' && it.id === 'drc-warn' && <WaiveButton items={res.drc.warnings.map(drcWaivable)} board={board} onChange={onChange} />}
              {onChange && it.level === 'warn' && it.id && it.id !== 'drc-warn' && <WaiveButton items={[orderWaivable(it)]} board={board} onChange={onChange} />}{it.go === 'fields' && editFields && <button className="link" data-help="sch-fields" onClick={() => editFields(it.refs ?? [])}>In der Tabelle eintragen</button>}
              {it.fix === 'fiducials' && suggestFiducials && <button className="link" onClick={suggestFiducials} title="Vorschlag erscheint in der Bestückungsvorschau darunter">Passermarken vorschlagen</button>}</td></tr>
        ))}</tbody>
      </table>
      {onChange && <WaivedList rows={[...res.waived.map(w => ({ title: w.item.title, detail: w.item.detail, waiver: w.waiver })), ...res.drc.waived.map(w => ({ title: w.item.text, waiver: w.waiver }))]} board={board} onChange={onChange} />}
      {onChange && <WaiverManager entries={entries} board={board} onChange={onChange} />}
      <div className="row">
        <label className="field inline" data-help="bom-price"><span>Stückzahl</span><select value={qty} onChange={e => setQty(+e.target.value)}>{[2, 5, 10, 20, 30, 50, 100].map(n => <option key={n} value={n}>{n} Platinen</option>)}</select></label>
        {codes.length > 0 && <button disabled={!!busy && busy.startsWith('Frage')} onClick={fetchParts}>{parts ? 'Bestand und Preise neu abrufen' : 'Bestand und Preise abrufen'}</button>}
      </div>
      {busy && <p className="hint">{busy}</p>}
      <table className="tbl price" data-help="bom-price">
        <tbody>
          <tr><td>Platine <small>{fmt(est.board.w, 1)} × {fmt(est.board.h, 1)} mm, {est.board.layers} Lagen – {est.board.note}</small></td><td>{usd(est.board.usd)}</td></tr>
          {est.assembly && <tr><td>Bestückung <small>{est.assembly.note}: Einrichten {usd(est.assembly.setup)}, Schablone {usd(est.assembly.stencil)}, {est.assembly.joints} Lötstellen je Platine {usd(est.assembly.jointFee)}</small></td><td>{usd(est.assembly.setup + est.assembly.stencil + est.assembly.jointFee)}</td></tr>}
          {res.cost && <tr><td>Bauteile <small>{codes.length} Positionen aus der LCSC-Preisstaffel{res.cost.unknown ? `, ${res.cost.unknown} ohne Antwort nicht eingerechnet` : ''}</small></td><td>{usd(res.cost.parts)}</td></tr>}
          {res.cost && res.cost.extended > 0 && <tr><td>Rüstpauschale <small>{res.cost.extended} Extended-Teil{res.cost.extended === 1 ? '' : 'e'}, je etwa 3 $</small></td><td>{usd(res.cost.extendedFee)}</td></tr>}
          <tr className="sum"><td>Zusammen für {qty} Platinen <small>{res.cost || !est.assembly ? '' : 'ohne Bauteile – dafür „Bestand und Preise abrufen" · '}je Platine etwa {usd(total / qty)}</small></td><td>{usd(total)}</td></tr>
        </tbody>
      </table>
      <p className="hint">Grobe Schätzung aus abgelesenen JLCPCB-Werten (Stand {JLC_PRICES.checked}), ohne Versand, Zoll und Steuern; bedrahtete Bauteile und Sonderwünsche (Farbe, ENIG, Dicke) sind nicht eingerechnet. JLCPCB ändert Preise und Aktionen laufend – verbindlich ist der Preis im Bestellformular.</p>
      {!parts && codes.length > 0 && <p className="hint">Der Abruf fragt die öffentliche LCSC-Teileseite je Nummer ab ({codes.length} Positionen) – kostenlos, ohne Anmeldung.</p>}
      {est.assembly && <>
        <h2>Günstigere Teile <small>Widerstände und Keramikkondensatoren</small></h2>
        {!stock && <div className="row"><button disabled={altBusy} onClick={loadStock}>{altBusy ? 'Lade Sortiment …' : 'Im Basic-Sortiment suchen'}</button></div>}
        {altErr && <p className="advice">{altErr}</p>}
        {stock && !alts.length && <p className="hint">Kein Vorschlag: Alle erkannten Widerstände und Kondensatoren haben schon ein Teil ohne Rüstkosten, oder Wert und Bauform stehen nicht im Sortiment ({stock.length} Teile).</p>}
        {alts.length > 0 && <>
          <table className="tbl order">
            <tbody>{alts.map((a, i) => (
              <tr key={i}><td><span className={`chip ${a.reason === 'none' ? 'warn' : 'info'}`}>{a.reason === 'none' ? 'ohne Nummer' : 'Extended'}</span></td>
                <td><b>{a.refs.slice(0, 6).join(', ')}{a.refs.length > 6 ? ` … (${a.refs.length})` : ''}</b> · {a.value} · {a.pkg}{a.lcsc ? ` · bisher ${a.lcsc}` : ''}
                  <div className="sub">→ <b>{a.part.code}</b> {a.part.jlc === 'basic' ? 'Basic' : 'Preferred'} · {a.part.mpn} ({a.part.manufacturer}) · {a.note} · {fmt(a.part.price, 4)} $ · Bestand {a.part.stock.toLocaleString('de-DE')}{a.saves > 0.005 ? ` · spart etwa ${usd(a.saves)}` : ''}</div>
                  {onChange && <button className="link" onClick={() => onChange(applyAlternatives(board, [a]))}>Nummer übernehmen</button>}</td></tr>
            ))}</tbody>
          </table>
          {onChange && alts.length > 1 && <div className="row"><button onClick={() => onChange(applyAlternatives(board, alts))}>Alle {alts.length} übernehmen</button></div>}
          <p className="hint">Verglichen werden nur Wert, Bauform und – wenn sie im Wert steht – die Spannung. Bitte selbst prüfen, ob Belastbarkeit, Toleranz und Keramik (X7R, X5R, C0G) zur Schaltung passen. Rückgängig mit Strg+Z im Layout.</p>
        </>}
      </>}
    </>
  )
}

const COLOR = { smd: '#4ad38a', smdNoNum: '#ffb547', hand: '#6aa9ff', none: '#5b6577', fid: '#c792ea' }

/** Bestückungsvorschau: was der Bestücker setzt, mit Pin-1-Punkt – wie die Vorschau bei der Bestellung, nur vorher. */
export function AssemblyPreview({ board, onChange, fid }: { board: Board; onChange?(b: Board): void; /** Vorschlag für Passermarken */ fid?: FiducialProposal }) {
  const hasBottom = board.footprints.some(f => f.side === 'bottom' && assemblyKind(f) !== 'none') || !!fid?.plan?.items.some(i => i.side === 'bottom')
  const [side, setSide] = useState<'top' | 'bottom'>('top')
  const [labels, setLabels] = useState(true)
  const bb = board.bbox
  if (!board.outline[0] || !Number.isFinite(bb.minX)) return null
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY, m = Math.max(w, h) * 0.03 + 0.5
  const X = (x: number) => side === 'top' ? x : bb.minX + bb.maxX - x // Unterseite: von unten gesehen, also gespiegelt
  const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(3)} ${p.y.toFixed(3)}`).join('') + 'Z'
  const fps = board.footprints.filter(f => f.side === side && f.pads.length)
  const fs = Math.max(0.6, Math.min(1.6, Math.max(w, h) / 60))
  const count = { smd: 0, smdNoNum: 0, hand: 0, none: 0, fid: 0 }
  const drawn = fps.map((f, i) => {
    const k = assemblyKind(f), hasNum = !!lcscOf(f.props)
    const kind = isFiducial(f) ? 'fid' : k === 'smd' ? (hasNum ? 'smd' : 'smdNoNum') : k
    count[kind]++
    const [x0, y0, x1, y1] = footprintBox(f), col = COLOR[kind], p1 = k === 'none' ? undefined : pinOne(f)
    const bx = Math.min(X(x0), X(x1)), bw = Math.abs(x1 - x0)
    const corr = k === 'smd' ? cplCorrection(board, f) : undefined
    const turn = k === 'smd' && onChange ? () => { const name = fpName(f.lib); onChange({ ...board, cplRot: { ...(board.cplRot ?? {}), [name]: ((corr?.deg ?? 0) + 90) % 360 } }) } : undefined
    return (
      <g key={i} onClick={turn} style={turn ? { cursor: 'pointer' } : undefined}>
        <title>{`${f.ref || '–'} · ${f.value}${k === 'smd' ? (hasNum ? '' : ' · ohne LCSC-Nummer') : k === 'hand' ? ' · von Hand' : ' · wird nicht bestückt'} · ${fmt(((f.rot % 360) + 360) % 360, 0)}°${corr?.deg ? ` · für JLCPCB +${corr.deg}° (${corr.from === 'eigene' ? 'eigene Korrektur' : 'Umrechnungstabelle'})` : ''}${turn ? ' · Klick: Korrektur für alle ' + fpName(f.lib) + ' um 90° weiterdrehen' : ''}`}</title>
        {f.pads.filter(p => p.type !== 'np_thru').map((p, pi) => <path key={pi} d={path(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio))} fill={col} opacity={0.35} />)}
        <rect x={bx} y={y0} width={bw} height={y1 - y0} fill={col} fillOpacity={0.12} stroke={col} strokeWidth={0.08} rx={0.15} />
        {p1 && <circle cx={X(p1.at.x)} cy={p1.at.y} r={Math.max(0.22, Math.min(0.5, Math.min(bw, y1 - y0) * 0.14))} fill="#fff" stroke="#000" strokeWidth={0.05} />}
        {corr && corr.deg !== 0 && <text x={bx + bw} y={y0} fontSize={Math.max(0.5, fs * 0.6)} textAnchor="end" dominantBaseline="hanging" fill={corr.from === 'eigene' ? '#ffd166' : '#9fd3ff'}>+{corr.deg}°</text>}
        {labels && f.ref && k !== 'none' && <text x={bx + bw / 2} y={(y0 + y1) / 2} fontSize={Math.min(fs, Math.max(0.45, bw / Math.max(2, f.ref.length) * 1.3))} textAnchor="middle" dominantBaseline="central" fill="#e8ecf2">{f.ref}</text>}
      </g>)
  })
  return (
    <>
      <h2>Bestückungsvorschau <small>{side === 'top' ? 'Oberseite' : 'Unterseite, von unten gesehen'}</small></h2>
      <div className="row">
        {hasBottom && <><button className={side === 'top' ? 'on' : ''} onClick={() => setSide('top')}>Oben</button><button className={side === 'bottom' ? 'on' : ''} onClick={() => setSide('bottom')}>Unten</button></>}
        <label className="check"><input type="checkbox" checked={labels} onChange={e => setLabels(e.target.checked)} />Bezeichner</label>
        {onChange && board.cplRot && Object.keys(board.cplRot).length > 0 && <button onClick={() => onChange({ ...board, cplRot: undefined })}>Eigene Drehkorrekturen löschen</button>}
        {fid && !fid.plan && <button onClick={fid.suggest} title="Drei Passermarken je bestückter Seite, möglichst nah an die Ecken">Passermarken vorschlagen</button>}
      </div>
      <svg className="assembly" viewBox={`${bb.minX - m} ${bb.minY - m} ${w + 2 * m} ${h + 2 * m}`} preserveAspectRatio="xMidYMid meet">
        <path d={board.outline.map(path).join('')} fill="#16361f" fillRule="evenodd" stroke="#d9c36a" strokeWidth={0.12} />
        {drawn}
        {fid?.plan?.items.filter(it => it.side === side).map((it, i) => <g key={'fid' + i}>
          <circle cx={X(it.at.x)} cy={it.at.y} r={FID.pad / 2 + FID.mask} fill="none" stroke={COLOR.fid} strokeWidth={0.15} strokeDasharray="0.4 0.3" />
          <circle cx={X(it.at.x)} cy={it.at.y} r={FID.pad / 2} fill={COLOR.fid} opacity={0.7} />
          <text x={X(it.at.x) + 1.4} y={it.at.y} fontSize={fs * 0.8} dominantBaseline="central" fill={COLOR.fid}>neu</text>
        </g>)}
      </svg>
      {fid?.plan && <div className="advice">Vorschlag: {fid.plan.items.length} Passermarke{fid.plan.items.length === 1 ? '' : 'n'} ({fid.plan.items.map(i => `${i.corner}, ${i.side === 'top' ? 'oben' : 'unten'}`).join('; ')}).{fid.plan.notes.length > 0 && <> {fid.plan.notes.join(' ')}</>}
        <div className="row"><button onClick={() => void fid.apply()}>Übernehmen</button><button onClick={fid.discard}>Verwerfen</button></div></div>}
      {fid && !fid.plan && fid.info && <p className="hint">{fid.info}</p>}
      <p className="asmlegend"><i style={{ background: COLOR.smd }} />wird bestückt ({count.smd}) <i style={{ background: COLOR.smdNoNum }} />ohne LCSC-Nummer ({count.smdNoNum}) <i style={{ background: COLOR.hand }} />von Hand ({count.hand}) <i style={{ background: COLOR.none }} />nicht bestückt ({count.none}){(count.fid > 0 || !!fid?.plan) && <> <i style={{ background: COLOR.fid }} />Passermarke ({count.fid}{fid?.plan ? ` + ${fid.plan.items.filter(i => i.side === side).length} neu` : ''})</>}</p>
      <p className="hint">Der weiße Punkt markiert Pin 1. So sollte es auch in der Bestellvorschau von JLCPCB aussehen. Die blaue Gradzahl ist die automatische Drehkorrektur für JLCPCB (Umrechnungstabelle), die gelbe eine eigene. Sitzt der Punkt bei JLCPCB an einer anderen Ecke: hier das Bauteil anklicken – das dreht die Korrektur für alle Bauteile mit diesem Gehäuse um 90° weiter, die Bestückungsliste rechnet sie ein.</p>
    </>
  )
}
