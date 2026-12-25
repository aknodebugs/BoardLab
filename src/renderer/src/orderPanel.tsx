import { useEffect, useMemo, useRef, useState } from 'react'
import { isPin } from '@core/model'
import type { Board } from '@core/model'
import { padOutline } from '@core/geom'
import { footprintBox } from '@core/edit/edit'
import { bomLines, cplCorrection, cplRow, cplRows, fpName, lcscOf, learnCplZero } from '@core/export/jlc'
import { FINISH_LABEL, MASK_LABEL, orderLines, setLook, type MaskKey } from '@core/edit/look'
import { State, type Mark } from './fileList'
import './orderPanel.css'
import { assemblyKind, orderCheck, orderWaivable, pinOne, type OrderArea, type OrderExtra, type OrderLevel, type OrderResult, type PartInfo } from '@core/export/order'
import { releaseState, type ReleaseState } from '@core/quality/release'
import { drcWaivable } from '@core/drc'
import { waiverEntries } from '@core/review/waiverReport'
import { WaiveButton, WaivedList, WaiverManager } from './waiverUi'
import { priceEstimate, JLC_PRICES } from '@core/export/price'
import { lcscPart } from './partSource'
import { isFiducial } from '@core/model'
import { FID } from '@core/edit/fiducials'
import type { FiducialProposal } from './fiducialProposal'
import { fmt } from './util'

const LABEL: Record<OrderLevel, string> = { ok: 'in Ordnung', info: 'Hinweis', warn: 'ansehen', stop: 'so nicht bestellen' }
const CHIP: Record<OrderLevel, string> = { ok: 'ok', info: 'info', warn: 'warn', stop: 'error' }
const HEAD: Record<OrderLevel, string> = { ok: 'Kann so zu JLCPCB', info: 'Kann so zu JLCPCB', warn: 'Bestellbar – vorher ansehen', stop: 'So noch nicht bestellen' }
const AREA: Record<OrderArea['state'], [Mark, string]> = { pass: ['ok', 'bestanden'], fail: ['bad', 'nicht bestanden'], unknown: ['open', 'nicht geprüft'] }
/** Überschrift: Solange etwas nicht geprüft ist, steht das dort – „ansehen" klänge nach geprüft */
export const orderHead = (level: OrderLevel, areas: readonly Pick<OrderArea, 'state'>[]): string => { const n = areas.filter(a => a.state === 'unknown').length; return level !== 'stop' && n ? `Noch nicht alles geprüft: ${n} ${n === 1 ? 'Bereich' : 'Bereiche'} offen` : HEAD[level] }
/** Deckung aller Bereiche: geprüfte Dinge gegen nicht prüfbare */
export const coverage = (areas: readonly Pick<OrderArea, 'checked' | 'unchecked'>[]) => areas.reduce((s, a) => ({ checked: s.checked + a.checked, open: s.open + a.unchecked }), { checked: 0, open: 0 })

function Areas({ list }: { list: OrderArea[] }) {
  const groups: [OrderArea['scope'], string][] = [['board', 'Platine'], ['assembly', 'Bestückung']]
  return <div className="oar">{groups.map(([s, title]) => { const l = list.filter(a => a.scope === s); return l.length ? <section key={s} aria-label={title}><h4><span>{title}</span><span>geprüft</span><span>offen</span></h4><ul>{l.map(a => { const [mark, word] = AREA[a.state]
    return <li key={a.id} className={mark}><State mark={mark} label={word} /><div><b>{a.label}{a.state !== 'pass' && <em>{word}</em>}</b><small>{a.text}{a.notes ? ` · ${plural(a.notes, 'Hinweis', 'Hinweise')}` : ''}{a.waived ? ` · ${a.waived} freigegeben` : ''}</small></div><span className="n">{a.checked || '–'}</span><span className={'n' + (a.unchecked ? ' open' : '')}>{a.unchecked || '–'}</span></li> })}</ul></section> : null })}</div>
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const VERDICT: Record<ReleaseState['verdict'], OrderLevel> = { bestellfertig: 'ok', 'fast fertig': 'warn', 'nicht fertig': 'stop' }
/** Gesamturteil über der Ampel: Die Ampel sieht nur die Bestellung, das Urteil auch Sperren und Layout. Gerechnet wird erst, wenn die Ansicht steht. */
function Verdict({ board, order }: { board: Board; order: OrderResult }) {
  const [state, setState] = useState<ReleaseState | null | undefined>()
  useEffect(() => { setState(undefined); const t = setTimeout(() => { try { setState(releaseState(board, { order })) } catch { setState(null) } }, 400); return () => clearTimeout(t) }, [board, order])
  if (!state) return <p className="hint">{state === null ? 'Gesamturteil: nicht geprüft, die Rechnung ist ausgefallen.' : 'Gesamturteil wird gerechnet …'}</p>
  const todo = [...state.blockers.map(g => `${g.title}: ${g.detail}`), ...state.todo]
  return <>
    <div className={`orderlight ${VERDICT[state.verdict]}`}><i /><div><b>Gesamturteil: {state.verdict}</b><span>Layoutnote {state.layout.score === null ? 'nicht bewertbar' : `${fmt(state.layout.score)} von 100`}{todo.length ? ` · ${plural(todo.length, 'offener Punkt', 'offene Punkte')}` : ''} · Auftrag hier nicht geprüft</span></div></div>
    {todo.length > 0 && <details className="fold"><summary>Offene Punkte</summary><ul>{todo.map((x, i) => <li key={i}>{x}</li>)}</ul></details>}
    <details className="fold"><summary>Vor dem Bestellen selbst bestätigen</summary><ul>{state.confirm.map((x, i) => <li key={i}>{x}</li>)}</ul></details>
  </>
}

/** Bestellampel: eine Zeile Ergebnis, darunter jeder Punkt mit Sprung zur Stelle. */
export function OrderLight({ board, go, onChange, suggestFiducials, editFields, simChecks, current, files }: { /** gerechnete Ströme aus „Strom & Wärme“ */ current?: OrderExtra['current']; /** Gegenprüfung der erzeugten Fertigungsdateien */ files?: OrderExtra['files']; board: Board; go?(tab: 'layout' | 'measure'): void; onChange?(b: Board): void; /** Ergebnis der Soll/Ist-Prüfungen (Messen → Prüfungen): nicht erfüllte erscheinen als Warnung */ simChecks?: OrderExtra['checks']; /** Passermarken vorschlagen (Bestückungsvorschau zeigt sie) */ suggestFiducials?(): void; editFields?(refs: string[]): void }) {
  const [parts, setParts] = useState<Record<string, PartInfo | null> | undefined>()
  const [qty, setQty] = useState(5)
  const [busy, setBusy] = useState('')
  const codes = useMemo(() => [...new Set(bomLines(board).map(l => l.lcsc).filter(Boolean))], [board])
  useEffect(() => { setParts(undefined) }, [codes.join(',')]) // eslint-disable-line react-hooks/exhaustive-deps
  const [bare, setBare] = useState(false), canBare = useMemo(() => board.footprints.some(f => assemblyKind(f) === 'smd'), [board])
  const res = useMemo(() => orderCheck(board, parts, qty, { checks: simChecks, current, files, assembly: !bare }), [board, parts, qty, simChecks, current, files, bare]), cover = coverage(res.areas)
  const entries = useMemo(() => waiverEntries(board, { order: [...res.items, ...res.waived.map(w => w.item)].map(orderWaivable) }), [board, res])
  const est = useMemo(() => priceEstimate(board, qty, res.cost?.extended ?? 0), [board, qty, res.cost?.extended])
  const total = est.board.usd + (est.assembly ? est.assembly.setup + est.assembly.stencil + est.assembly.jointFee : 0) + (res.cost ? res.cost.parts + res.cost.extendedFee : 0)
  const usd = (v: number) => fmt(v, 2) + ' $'
  const boardNow = useRef(board); boardNow.current = board
  // Eine Abfrage läuft über viele Teile: Ändern sich die Nummern oder schließt die Ansicht, gehört die Antwort niemandem mehr
  const run = useRef(0), codeKey = codes.join(',')
  useEffect(() => { setBusy(''); return () => { run.current++ } }, [codeKey])
  const fetchParts = async () => {
    const out: Record<string, (PartInfo & Pick<Parameters<typeof learnCplZero>[1][string] & object, 'footprint' | 'pins'>) | null> = {}
    let failed = 0
    const mine = ++run.current
    for (let i = 0; i < codes.length; i++) {
      setBusy(`Frage LCSC ab … ${i + 1} / ${codes.length}`)
      try { const d = await lcscPart(codes[i]); out[codes[i]] = d.part ? { ...d.part, footprint: d.ee?.lf?.footprint, pins: d.ee?.pins } : null }
      catch { failed++ }
      if (mine !== run.current) return
    }
    // Nulllage aus der Katalog-Bauform merken; wurde die Platine während der Abfrage geändert, bleibt deren Stand
    const learned = learnCplZero(boardNow.current, out); if (learned !== boardNow.current) onChange?.(learned)
    setParts(out); setBusy(failed ? `${failed} Abfrage(n) ohne Antwort – Verbindung prüfen.` : '')
  }
  return (
    <>
      <Verdict board={board} order={res} />
      <h2>Bestellampel</h2>
      <div className={`orderlight ${res.level}`}><i /><div><b>{orderHead(res.level, res.areas)}</b><span>{bare ? 'Nur die blanke Platine' : `${res.assembled} Bauteile werden bestückt`}{!bare && res.byHand ? `, ${res.byHand} von Hand` : ''} · {plural(res.items.filter(i => i.level === 'stop').length, 'Sperre', 'Sperren')}, {plural(res.items.filter(i => i.level === 'warn').length, 'Punkt', 'Punkte')} zum Ansehen · {cover.checked.toLocaleString('de-DE')} geprüft, {cover.open.toLocaleString('de-DE')} nicht geprüft</span></div></div>
      {canBare && <label className="check line" title="Teilenummern, Lagerbestand und Drehung zählen dann nicht"><input type="checkbox" checked={bare} onChange={e => setBare(e.target.checked)} />Nur blanke Platine bestellen, selbst bestücken</label>}
      <Areas list={res.areas} />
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
      <details className="fold" open={orderLines(board).some(l => l.open)}>
        <summary>Angaben für die Bestellung{orderLines(board).some(l => l.open) && <span className="chip warn">noch offen</span>}</summary>
        <table className="tbl"><tbody>{orderLines(board).map(l => <tr key={l.name}><td>{l.name}</td><td className={l.open ? 'warn' : ''}>{onChange && l.name === 'Lötstopplack' ? <select aria-label="Lötstopplack" value={board.look?.mask ?? ''} onChange={e => e.target.value && onChange(setLook(board, { mask: e.target.value as MaskKey }))}>{!(board.look?.mask && board.look.mask in MASK_LABEL) && <option value={board.look?.mask ?? ''}>{board.look?.mask ?? 'noch nicht gewählt'}</option>}{Object.entries(MASK_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select> : onChange && l.name === 'Oberfläche' ? <select aria-label="Oberfläche" value={board.look?.finish ?? ''} onChange={e => e.target.value && onChange(setLook(board, { finish: e.target.value as 'hasl' | 'enig' }))}>{!board.look?.finish && <option value="">noch nicht gewählt</option>}{Object.entries(FINISH_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select> : l.value}</td></tr>)}</tbody></table>
      </details>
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
      {est.assembly && <p className="hint">Günstigere Teile und Ersatz für Extended-Positionen schlägt die Stückliste weiter unten vor („Rüstgebühr sparen und günstigere Teile").</p>}
    </>
  )
}

const COLOR = { smd: '#4ad38a', smdNoNum: '#ffb547', hand: '#6aa9ff', none: '#5b6577', fid: '#c792ea' }

/** Bauformen, deren Drehung nicht feststeht, mit dem Winkel, der gerade in die Datei geht */
function cplUnsure(board: Board) {
  const m = new Map<string, { pkg: string; refs: string[]; why: string; deg: number }>()
  for (const r of cplRows(board)) if (!r.zero.sure) { const u = m.get(r.pkg); if (u) u.refs.push(r.ref); else m.set(r.pkg, { pkg: r.pkg, refs: [r.ref], why: r.zero.why, deg: r.zero.deg }) }
  return [...m.values()]
}
/** Bestückungsvorschau: was der Bestücker setzt, mit Pin-1-Punkt – wie die Vorschau bei der Bestellung, nur vorher. */
export function AssemblyPreview({ board, onChange, fid }: { board: Board; onChange?(b: Board): void; /** Vorschlag für Passermarken */ fid?: FiducialProposal }) {
  const hasBottom = board.footprints.some(f => f.side === 'bottom' && assemblyKind(f) !== 'none') || !!fid?.plan?.items.some(i => i.side === 'bottom')
  const [want, setSide] = useState<'top' | 'bottom'>('top'), side = hasBottom ? want : 'top' // ohne Teile unten gäbe es keinen Weg zurück
  const [labels, setLabels] = useState(true)
  const bb = board.bbox
  if (!board.outline[0] || !Number.isFinite(bb.minX)) return null
  const w = bb.maxX - bb.minX, h = bb.maxY - bb.minY, m = Math.max(w, h) * 0.03 + 0.5
  const X = (x: number) => side === 'top' ? x : bb.minX + bb.maxX - x // Unterseite: von unten gesehen, also gespiegelt
  const path = (pts: { x: number; y: number }[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(3)} ${p.y.toFixed(3)}`).join('') + 'Z'
  const fps = board.footprints.filter(f => f.side === side && f.pads.length)
  const fs = Math.max(0.6, Math.min(1.6, Math.max(w, h) / 60))
  const count = { smd: 0, smdNoNum: 0, hand: 0, none: 0, fid: 0 }
  const noPin: string[] = []
  const drawn = fps.map((f, i) => {
    const k = assemblyKind(f), hasNum = !!lcscOf(f.props)
    const kind = isFiducial(f) ? 'fid' : k === 'smd' ? (hasNum ? 'smd' : 'smdNoNum') : k
    count[kind]++
    const [x0, y0, x1, y1] = footprintBox(f), col = COLOR[kind], p1 = k === 'none' ? undefined : pinOne(f)
    if (!p1 && k !== 'none' && f.pads.filter(p => isPin(p)).length > 2) noPin.push(f.ref || f.value)
    const bx = Math.min(X(x0), X(x1)), bw = Math.abs(x1 - x0)
    const corr = k === 'smd' ? cplCorrection(board, f) : undefined
    const turn = k === 'smd' && onChange ? () => { const name = fpName(f.lib); onChange({ ...board, cplRot: { ...(board.cplRot ?? {}), [name]: ((corr?.deg ?? 0) + 90) % 360 } }) } : undefined
    return (
      <g key={i} onClick={turn} style={turn ? { cursor: 'pointer' } : undefined}>
        <title>{`${f.ref || '–'} · ${f.value}${k === 'smd' ? (hasNum ? '' : ' · ohne LCSC-Nummer') : k === 'hand' ? ' · von Hand' : ' · wird nicht bestückt'} · ${k === 'smd' ? `${fmt(cplRow(board, f).rot, 1)}° in der Bestückungsdatei` : `${fmt(((f.rot % 360) + 360) % 360, 0)}°`}${corr && !corr.sure ? ` · Drehung nicht belegt: ${corr.why}` : ''}${corr?.deg ? ` · für JLCPCB +${corr.deg}° (${corr.from === 'eigene' ? 'eigene Korrektur' : 'Umrechnungstabelle'})` : ''}${turn ? ' · Klick: Korrektur für alle ' + fpName(f.lib) + ' um 90° weiterdrehen' : ''}`}</title>
        {f.pads.filter(p => isPin(p)).map((p, pi) => <path key={pi} d={path(padOutline(p))} fill={col} opacity={0.35} />)}
        <rect x={bx} y={y0} width={bw} height={y1 - y0} fill={col} fillOpacity={0.12} stroke={col} strokeWidth={0.08} rx={0.15} />
        {p1 && <circle cx={X(p1.at.x)} cy={p1.at.y} r={Math.max(0.22, Math.min(0.5, Math.min(bw, y1 - y0) * 0.14))} fill="#fff" stroke="#000" strokeWidth={0.05} />}
        {corr && corr.deg !== 0 && <text x={bx + bw} y={y0} fontSize={Math.max(0.5, fs * 0.6)} textAnchor="end" dominantBaseline="hanging" fill={corr.from === 'eigene' ? '#ffd166' : '#9fd3ff'}>+{corr.deg}°</text>}
        {corr && !corr.sure && <rect x={bx - 0.15} y={y0 - 0.15} width={bw + 0.3} height={y1 - y0 + 0.3} fill="none" stroke="#ff8a3d" strokeWidth={0.15} strokeDasharray="0.5 0.3" rx={0.2} />}
        {labels && f.ref && k !== 'none' && <text x={bx + bw / 2} y={(y0 + y1) / 2} fontSize={Math.min(fs, Math.max(0.45, bw / Math.max(2, f.ref.length) * 1.3))} textAnchor="middle" dominantBaseline="central" fill="#e8ecf2">{f.ref}</text>}
      </g>)
  })
  const unsure = cplUnsure(board)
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
      {noPin.length > 0 && <p className="hint">Anschluss 1 nicht bekannt, kein Pad heißt „1“: {noPin.slice(0, 12).join(', ')}{noPin.length > 12 ? ` und ${noPin.length - 12} weitere` : ''}. Lage mit dem Datenblatt vergleichen.</p>}
      {fid?.plan && <div className="advice">Vorschlag: {fid.plan.items.length} Passermarke{fid.plan.items.length === 1 ? '' : 'n'} ({fid.plan.items.map(i => `${i.corner}, ${i.side === 'top' ? 'oben' : 'unten'}`).join('; ')}).{fid.plan.notes.length > 0 && <> {fid.plan.notes.join(' ')}</>}
        <div className="row"><button onClick={() => void fid.apply()}>Übernehmen</button><button onClick={fid.discard}>Verwerfen</button></div></div>}
      {unsure.length > 0 && <div className="advice"><b>Drehung nicht belegt (orange gestrichelt)</b>In der Bestellvorschau von JLCPCB ansehen. Stimmt sie dort, hier bestätigen – das gilt dann für alle Teile dieser Bauform.
        {unsure.map(u => <div key={u.pkg} className="row"><span title={u.why}>{u.refs.slice(0, 8).join(', ')}{u.refs.length > 8 ? ` und ${u.refs.length - 8} weitere` : ''} <small>{u.pkg}</small></span>{onChange && <button onClick={() => onChange({ ...board, cplRot: { ...(board.cplRot ?? {}), [u.pkg]: u.deg } })}>Drehung stimmt</button>}</div>)}</div>}
      {fid && !fid.plan && fid.info && <p className="hint">{fid.info}</p>}
      <p className="asmlegend"><i style={{ background: COLOR.smd }} />wird bestückt ({count.smd}) <i style={{ background: COLOR.smdNoNum }} />ohne LCSC-Nummer ({count.smdNoNum}) <i style={{ background: COLOR.hand }} />von Hand ({count.hand}) <i style={{ background: COLOR.none }} />nicht bestückt ({count.none}){(count.fid > 0 || !!fid?.plan) && <> <i style={{ background: COLOR.fid }} />Passermarke ({count.fid}{fid?.plan ? ` + ${fid.plan.items.filter(i => i.side === side).length} neu` : ''})</>}</p>
      <p className="hint">Der weiße Punkt markiert Pin 1. So sollte es auch in der Bestellvorschau von JLCPCB aussehen. Die blaue Gradzahl ist die automatische Drehkorrektur für JLCPCB (Umrechnungstabelle), die gelbe eine eigene. Sitzt der Punkt bei JLCPCB an einer anderen Ecke: hier das Bauteil anklicken – das dreht die Korrektur für alle Bauteile mit diesem Gehäuse um 90° weiter, die Bestückungsliste rechnet sie ein.</p>
    </>
  )
}
