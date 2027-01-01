// Karte „Elektrik" über der Ansicht: ein Urteil, darunter je Netz Strom, Spannungsabfall und Erwärmung, je Paar Impedanz und Längen.
// Die Zahlen kommen aus core/current/overview.ts und werden im Hintergrund gerechnet.
import { feed } from './partData'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { Board, Footprint } from '@core/model'
import { rulesOf } from '@core/rules'
import { keepStage, waitForStage, type StageFlow } from '@core/design/spreadPaths'
import { setNetCurrent } from '@core/current/ampacity'
import { AMPS_LABEL, PAIR_RUN, type ElectricsOptions, type ElectricState, type NetElectrics, type PairElectrics } from '@core/current/overview'
import { pairView, splitPairs } from './pairsText'
import { DecField } from './lossFields'
import { needText, ampText, boardLine, electricHead, electricOrder, firstNets, FROM_SHORT, relevant, riseText, voltText } from './electricText'
import { fmt } from './util'
import { VoltSection } from './voltPanel'
import './electricPanel.css'

// Die Stromverteilung des Leistungsteils rechnet nur der Hintergrund, das Fenster wartet auf sie
waitForStage()

export const ELECTRIC_DT = 10
/** pairs = null: ließen sich nicht rechnen */
export interface ElectricsRun { data: { nets: NetElectrics[]; pairs: PairElectrics[] | null; stage?: StageFlow } | null; busy: boolean; failed: boolean }
/** Übersicht im Hintergrund rechnen; der letzte Stand bleibt stehen, bis der neue da ist */
export function useElectrics(board: Board | null, opts: ElectricsOptions, key: unknown[]): ElectricsRun {
  const [st, setSt] = useState<ElectricsRun & { nets?: string[] }>({ data: null, busy: false, failed: false })
  // Nur die Anschlüsse zählen: Gefundene 3D-Modelle und Beschriftung ändern keine Ströme
  const parts = useRef<Footprint[]>([]), next = board?.footprints ?? [], old = parts.current
  if (old !== next && (old.length !== next.length || old.some((f, i) => f.pads !== next[i].pads))) parts.current = next
  useEffect(() => {
    if (!board) { setSt({ data: null, busy: false, failed: false }); return }
    let w: Worker | null = null, over = false
    setSt(s => ({ ...s, busy: true }))
    const end = (data: ElectricsRun['data']) => { w?.terminate(); w = null; if (!over) keepStage(board, data?.stage); if (!over) setSt({ data, busy: false, failed: !data, nets: board.nets }) }
    const t = window.setTimeout(() => {
      try {
        w = new Worker(new URL('./thermalWorker.ts', import.meta.url), { type: 'module' })
        w.onerror = w.onmessageerror = () => end(null)
        w.onmessage = (e: MessageEvent) => { if (e.data.type === 'done') end(e.data.res as ElectricsRun['data']); else if (e.data.type === 'error') end(null) }
        feed(w).postMessage({ kind: 'electrics', board: { ...board, stepData: undefined, models3d: undefined }, opts })
      } catch { end(null) }
    }, 500)
    return () => { over = true; window.clearTimeout(t); w?.terminate() }
  }, [board?.tracks, board?.vias, board?.zones, board?.nets, board?.rules, board?.copperThickness, board?.copperLayers, board?.stackup, board?.thickness, board?.pairTargets, parts.current, ...key]) // eslint-disable-line react-hooks/exhaustive-deps
  // Zahlen der vorigen Platine nie unter der neuen zeigen: Der alte Stand gilt nur für dieselbe Netzliste
  return st.data && st.nets !== board?.nets ? { data: null, busy: true, failed: false } : st
}

const STATE: Record<ElectricState, { text: string; cls: string }> = { ok: { text: 'in Ordnung', cls: 'ok' }, warn: { text: 'prüfen', cls: 'warn' }, fail: { text: 'zu beheben', cls: 'bad' }, unknown: { text: 'nicht bewertet', cls: 'open' } }
export const Dot = ({ cls }: { cls: string }) => <svg className={'hdot ' + cls} viewBox="0 0 16 16" aria-hidden="true">{cls === 'ok' ? <path d="M4 8.4l2.7 2.7L12 5.4" /> : cls === 'warn' ? <path d="M8 4v4.6M8 11.4v.2" /> : cls === 'bad' ? <path d="M5.2 5.2l5.6 5.6M10.8 5.2l-5.6 5.6" /> : cls === 'part' ? <path d="M4.6 8h6.8" /> : null}</svg>

function NetRow({ n, on, pick, setAmps }: { n: NetElectrics; on: boolean; pick(): void; setAmps(a: number | undefined): void }) {
  const [edit, setEdit] = useState(false), s = STATE[n.state], a = n.current.amps, r = n.rise, b = n.basis
  const range = r?.lo !== undefined && r.hi !== undefined ? `, Bereich ${fmt(r.lo, 1)} bis ${fmt(r.hi, 1)} K` : ''
  return <tr className={on ? 'on' : ''}>
    <td><button className="elnet" aria-pressed={on} title={`${n.name}: ${n.why}\nKlicken hebt das Netz in Ansicht und Layout hervor`} onClick={pick}>{n.name}</button></td>
    <td className="nu amps">{a === undefined || edit
      ? <span onBlur={() => window.setTimeout(() => setEdit(false), 0)}><DecField value={edit && n.current.from === 'net' ? a : undefined} onCommit={v => { setEdit(false); setAmps(v) }} unit="A" label={`Dauerstrom in ${n.name}`} placeholder="?" lo={0} hi={1000} width={44} title="Dauerstrom eintragen, Eingabetaste übernimmt" /></span>
      : <button className="elamps" title={`Strom ${AMPS_LABEL[n.current.from]}. Klicken trägt einen eigenen Wert ein.`} onClick={() => setEdit(true)}>{ampText(a)}</button>}</td>
    <td className="from">{FROM_SHORT[n.current.from]}</td>
    <td className="nu">{n.drop ? <span title={n.drop.bound ? 'Obergrenze: der volle Strom fließt den längsten Weg' : `Gerechnet${n.drop.from && n.drop.to ? ` von ${n.drop.from} bis ${n.drop.to}` : ''}`}>{n.drop.bound ? '≤ ' : ''}{voltText(n.drop.v)}</span> : <i>–</i>}</td>
    <td className="elbar">{r && <span title={`${fmt(r.k / ELECTRIC_DT * 100, 0)} % der zulässigen Erwärmung`}><i className={s.cls} style={{ width: `${Math.max(4, Math.min(100, r.k / ELECTRIC_DT * 100))}%` }} /></span>}</td>
    <td className="nu">{r ? <span title={`${r.bound ? 'Obergrenze' : 'Gerechnet'}, ${r.from}${range}${r.temp !== undefined ? `, Kupfer ${fmt(r.temp, 0)} °C` : ''}`}>{riseText(r.k, r.bound)}</span> : <i>unbekannt</i>}</td>
    <td className="st8" title={`${s.text}: ${n.why}${b.method ? `\nVerfahren: ${b.method}` : ''}`}><Dot cls={s.cls} /><span className="vh">{s.text}</span></td>
  </tr>
}

function Pairs({ board, pairs, pick, focus }: { board: Board; pairs: PairElectrics[] | null; pick(name: string): void; focus: string }) {
  if (!pairs) return <p className="elnote">Differenzpaare ließen sich nicht rechnen.</p>
  const { main, rest } = splitPairs(pairs)
  if (!main.length && !rest.length) return null
  return <section>
    <h3>Differenzpaare<small>{rest.length ? `${rest.length} ${main.length ? 'weitere ' : ''}nur am Namen erkannt, nicht bewertet` : ''}</small></h3>
    {main.length > 0 && <table className="eltab pairs"><thead><tr><th>Paar</th><th className="nu">Impedanz</th><th className="nu">Ziel</th><th className="nu">Unterschied</th><th className="nu">Länge</th><th><span className="vh">Zustand</span></th></tr></thead><tbody>
      {main.map(p => { const v = pairView(p), raw = board.nets[p.nets[0]] ?? p.p, z = p.z?.basis
        return <tr key={p.name} className={focus === raw ? 'on' : ''}>
          <td><button className="elnet" aria-pressed={focus === raw} title={`${p.name}: ${p.why}`} onClick={() => pick(raw)}>{p.name}</button></td>
          <td className="nu" title={z?.lo !== undefined && z.hi !== undefined && p.z!.share >= PAIR_RUN ? `Bereich ${fmt(z.lo, 0)} bis ${fmt(z.hi, 0)} Ω. ${z.method}` : p.why}>{p.z ? p.z.share < PAIR_RUN ? <i>kein Paar</i> : `${fmt(p.z.ohm, 0)} Ω` : <i>unbekannt</i>}</td>
          <td className="nu">{p.target ? <span title={p.target.source}>{fmt(p.target.ohm, 0)} ± {fmt(p.target.ohm * p.target.tol, 0)} Ω</span> : <i>–</i>}</td>
          <td className="nu" title={p.length ? `erlaubt ${fmt(p.length.limit, 2)} mm` : 'nicht verlegt'}>{p.length ? `${fmt(p.length.skew, 2)} mm` : <i>–</i>}</td>
          <td className="nu">{p.length ? `${fmt(Math.max(p.length.p, p.length.n), 1)} mm` : <i>nicht verlegt</i>}</td>
          <td className="st8" title={[v.text, v.why].filter(Boolean).join(': ')}><Dot cls={v.tone === 'ok' ? 'ok' : v.tone === 'warn' ? 'warn' : 'open'} /><span className="vh">{v.text}</span></td></tr> })}
    </tbody></table>}
  </section>
}

export function ElectricPanel({ board, run, focus, setFocus, onChange, onVolts, goFlow }: { board: Board; run: ElectricsRun; /** Netzspannung geändert: verwirft Rechenergebnisse */ onVolts(b: Board): void; /** hervorgehobenes Netz (Name wie in board.nets) */ focus: string; setFocus(n: string): void; onChange(b: Board): void; goFlow(): void }) {
  const [all, setAll] = useState(false)
  const { data, busy, failed } = run
  const pick = (name: string) => setFocus(focus === name ? '' : name), volts = <VoltSection board={board} onChange={onVolts} pick={pick} focus={focus} />
  if (!data) return <div className="elpanel"><div className="pophead"><Dot cls="open" /><div><b>{failed ? 'Übersicht ließ sich nicht rechnen' : 'Wird gerechnet …'}</b><small>{boardLine(board)}</small></div></div>{volts}</div>
  const head = electricHead(data.nets, ELECTRIC_DT, data.pairs), list = electricOrder(data.nets), shown = all ? list : firstNets(list), solved = relevant(data.nets).filter(n => n.solved).length, bound = shown.some(n => n.drop?.bound || n.rise?.bound)
  return <div className="elpanel" data-help="head-bar" aria-busy={busy}>
    <div className="pophead"><Dot cls={head.tone} /><div><b>{head.title}</b><small>{head.note && <>{head.note}<br /></>}{boardLine(board)}</small></div></div>
    {list.length > 0 && <section>
      <h3>Ströme<small>{busy ? 'wird neu gerechnet …' : `zulässig +${ELECTRIC_DT} K`}</small></h3>
      <table className="eltab"><thead><tr><th>Netz</th><th className="nu">Dauerstrom</th><th><span className="vh">Herkunft</span></th><th className="nu">Abfall</th><th /><th className="nu">Erwärmung</th><th><span className="vh">Zustand</span></th></tr></thead>
        <tbody>{shown.map(n => { const raw = board.nets[n.net] ?? n.name; return <Fragment key={n.net}><NetRow n={n} on={focus === raw} pick={() => pick(raw)} setAmps={a => onChange({ ...board, rules: setNetCurrent(rulesOf(board), n.name, a) })} />{(n.state === 'fail' || n.state === 'warn') && <tr className="why"><td colSpan={7}>{n.why}{needText(n, ELECTRIC_DT)}</td></tr>}</Fragment> })}</tbody></table>
      {list.length > firstNets(list).length && <button className="link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'nur die wichtigsten zeigen' : `alle ${list.length} Netze zeigen`}</button>}
    </section>}
    {volts}
    <Pairs board={board} pairs={data.pairs} pick={pick} focus={focus} />
    <footer>{solved ? `${solved} ${solved === 1 ? 'Netz' : 'Netze'} mit der Stromverteilung aus „Strom & Wärme“. ` : ''}{bound ? '≤ heißt Obergrenze: Es wird gerechnet, als liefe der volle Strom durch jedes Stück. ' : ''}Erwärmung nach IPC-2221, ohne Kupferfläche darunter nach IPC-2152; den Bereich zeigt die Maus auf dem Wert. <button className="link" onClick={goFlow}>Genauer rechnen in „Strom & Wärme“</button></footer>
  </div>
}
