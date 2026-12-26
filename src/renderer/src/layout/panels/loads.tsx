// Layout-Editor, Seitenleiste: Strom je Leiterbahn (IPC-2221) – Dauerstrom je Netz, zu schmale Stücke zeigen und verbreitern
import type { ReactNode } from 'react'
import type { Board, Vec2 } from '@core/model'
import type { Drc } from '../../safeDrc'
import type { Pick } from '@core/edit/edit'
import { setNetCurrent, type NetLoad } from '@core/current/ampacity'
import { viaPlatingOf } from '@core/rules'
import type { CalcPreset, CalcTab } from '../../calcTab'
import { fmt } from '../../util'
import type { Tool } from '../geo'

/** Via-Bewertung in Worten: mit Stromverteilung der tatsächliche Strom, sonst nur die Abschätzung (Worst Case) */
function viaText(n: NetLoad): string {
  if (n.viaSolved) return n.viaMax ? ` · Via max. ${fmt(n.viaMax.amps, 2)} A (trägt ${fmt(n.viaMax.cap, 1)} A)${n.weakVias.length ? `, ${n.weakVias.length} zu schwach` : ''} – ${n.viaNet ? 'ungünstigster Fall, Flächen geschätzt' : 'aus der Stromverteilung'}` : ''
  const weak = n.weakVias.length ? ` · ${n.weakVias.length} Via${n.weakVias.length === 1 ? '' : 's'} zu schwach: auch der ganze Verbund trägt keine ${fmt(n.current, 1)} A` : ''
  const risk = n.viaRisk.length > n.weakVias.length ? ` · ohne Stromverteilung (Abschätzung, Worst Case): ${n.viaRisk.length - n.weakVias.length} Via${n.viaRisk.length - n.weakVias.length === 1 ? '' : 's'} trüge${n.viaRisk.length - n.weakVias.length === 1 ? '' : 'n'} einzeln nur ${fmt(n.viaCap, 1)} A – „Strom & Wärme" rechnen` : ''
  return weak + risk
}

const many = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`
/** Leistungsfläche: Bahnen und Vias daneben sind ohne Stromverteilung nicht bewertet – das ist kein „passt" */
const openText = (n: NetLoad): string => {
  if (n.flow) return ''
  const o = n.open, l = o ? [...(o.tracks.length ? [many(o.tracks.length, 'Bahn', 'Bahnen')] : []), ...(o.vias.length ? [many(o.vias.length, 'Via', 'Vias')] : [])] : []
  return l.length ? `nicht bewertet: ${l.join(', ')} außerhalb der Leistungsfläche – „Strom & Wärme" rechnen` : ''
}

export function LoadPanel({ board, onChange, check, loads, cur, setCur, dT, setDT, curInfo, setCurInfo, netName, netOptions, pickTool, labs, setSelPour, setSel, focus, widen, openCalc, selNets }: {
  board: Board; onChange(b: Board): void; check: Drc; loads: NetLoad[]; cur: { net: number; a: number }; setCur(c: { net: number; a: number }): void
  dT: number; setDT(k: number): void; curInfo: string; setCurInfo(s: string): void; netName(n: number): string; netOptions: ReactNode
  pickTool(t: Tool): void; labs: { clear(): void }; setSelPour(i: number): void; setSel(p: Pick[]): void; focus(p: Vec2): void; widen(net?: number): void
  openCalc?(t: CalcTab, p?: CalcPreset): void; selNets: string[]
}) {
  const weak = loads.filter(n => n.level === 'weak').length, open = loads.filter(n => openText(n)).length
  return (
    <details className="rules" data-help="layout-current" open={loads.some(n => n.level !== 'ok' || openText(n)) || undefined}>
      <summary>Strom je Leiterbahn{check.failed ? ' (nicht geprüft)' : loads.length ? ` (${[...(weak ? [weak + ' zu schmal'] : []), ...(open ? [open + ' nicht bewertet'] : [])].join(', ') || 'passt'})` : ''}</summary>
      <div className="row newnet">
        <select value={cur.net} onChange={e => setCur({ ...cur, net: +e.target.value })}><option value={0}>– Netz wählen –</option>{netOptions}</select>
        <input type="number" min={0.05} step={0.1} value={cur.a} title="Dauerstrom in A" onChange={e => { const n = parseFloat(e.target.value); if (Number.isFinite(n) && n > 0) setCur({ ...cur, a: n }) }} />
        <button disabled={!cur.net} onClick={() => onChange({ ...board, rules: setNetCurrent(check.rules, board.nets[cur.net], cur.a) })}>A setzen</button>
      </div>
      <label className="field" title="Um wie viel sich die Leiterbahn gegenüber der Platine erwärmen darf. +10 °C ist der übliche, vorsichtige Wert."><span>Erwärmung bis</span><select value={dT} onChange={e => setDT(+e.target.value)}>{[10, 20, 30].map(k => <option key={k} value={k}>+{k} °C</option>)}</select></label>
      {loads.length > 0 && <div className="list loads">{loads.map(n => <div key={n.net} className="item" onClick={() => {
        // zu schmale (sonst knappe, sonst alle) Stücke des Netzes wählen – sie leuchten auf, die Ansicht schwenkt hin
        const idx = n.weak.length ? n.weak : n.tight.length ? n.tight : board.tracks.flatMap((t, i) => t.net === n.net ? [i] : [])
        pickTool('select'); labs.clear(); setSelPour(-1); setSel([...idx.map(i => ({ k: 'track' as const, i })), ...n.weakVias.map(i => ({ k: 'via' as const, i }))])
        if (!idx.length && n.at) focus(n.at)
        setCurInfo(idx.length ? `${netName(n.net)}: ${idx.length} ${n.weak.length ? 'zu schmale' : n.tight.length ? 'knappe' : ''} Stück${idx.length === 1 ? '' : 'e'} gewählt – blinken im Layout.` : '')
      }} title="Klick wählt die zu schmalen (oder alle) Stücke des Netzes und lässt sie aufleuchten">
        <span><b>{netName(n.net)}</b> {fmt(n.current, 2)} A<span className={`chip ${n.level === 'weak' ? 'error' : n.level === 'tight' ? 'warn' : openText(n) || check.failed ? 'info' : 'ok'}`} title={n.basis ? [n.basis.method, ...(n.basis.limits ?? [])].join('\n') : undefined}>{n.level === 'weak' ? `${n.weak.length} zu schmal` : n.level === 'tight' ? 'knapp' : openText(n) || check.failed ? 'nicht bewertet' : 'passt'}</span>
          <small>braucht {fmt(n.needOuter, 2)} mm{board.copperLayers.length > 2 ? ` außen, ${fmt(n.needInner, 2)} mm innen` : ''}{Number.isFinite(n.minWidth) ? n.flow && n.at ? ` · am stärksten belastet: ${fmt(n.minWidth, 2)} mm trägt ${fmt(n.minCap, 1)} A, Strom je Stück gerechnet` : ` · schmalste ${fmt(n.minWidth, 2)} mm trägt ${fmt(n.minCap, 1)} A` : n.area ? ' · Leistungsfläche' : ' · noch nicht verlegt'}{viaText(n)}{openText(n) && <> · {openText(n)}</>}</small></span>
        {n.weak.length > 0 && <button onClick={e => { e.stopPropagation(); widen(n.net) }} title="Zu schmale Stücke dieses Netzes auf die nötige Breite setzen">verbreitern</button>}
        {n.from === 'net' ? <button onClick={e => { e.stopPropagation(); onChange({ ...board, rules: setNetCurrent(check.rules, n.name, undefined) }) }} title="Stromangabe entfernen">✕</button> : <i title="Strom aus der Netzklasse">Klasse</i>}
      </div>)}</div>}
      {loads.filter(n => n.weak.length).length > 1 && <button className="wide" onClick={() => widen()}>Alle Engstellen verbreitern</button>}
      {curInfo && <div className="hint">{curInfo}</div>}
      <div className="hint">{loads.length ? 'Rot mit hellem Rand im Layout: trägt den Strom nicht. Gelb: weniger als 25 % Reserve. ' : 'Netz wählen und den Dauerstrom eintragen – oder den Strom in einer Netzklasse angeben. '}Gerechnet nach IPC-2221 mit dem vollen Netzstrom in jedem Stück, bei gerechneten Leistungsflächen mit dem Strom je Stück; wo sich der Strom verzweigt, ist das streng. Vias: ist „Strom & Wärme" für das Netz gerechnet, zählt der Strom je Via aus der Stromverteilung; sonst ist der volle Netzstrom je Via nur eine Abschätzung (Worst Case), zu schwach heißt dann: auch die Vias daneben (höchstens 2,5 mm Abstand, im Umkreis von 5 mm) reichen zusammen nicht. Hülse {fmt(viaPlatingOf(board, check.rules).mm * 1000, 0)} µm (Regeln).</div>
      {openCalc && <button className="wide" title="Breite, Widerstand und Vias für einen Strom rechnen und als Regel übernehmen" onClick={() => openCalc('track', { ...(cur.net ? { net: board.nets[cur.net], current: cur.a } : {}), nets: selNets })}>Rechner …</button>}
    </details>
  )
}
