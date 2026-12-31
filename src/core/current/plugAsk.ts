// Angaben je Stecker als Text („J1": „12 V, 160 A", „J2": „8 Ohm") auf die Platine übertragen und den Leistungsbaum als Text ausgeben.
// Für KI-Programme (power_thermal) und Berichte. Die Platine selbst bleibt unverändert, zurück kommt eine Kopie.
import { nominalOf } from '../design/netVolts'
import type { Board } from '../model'
import { plugRows, plugSay, readPlugText, setPlug, type PlugRow } from './plugs'
import { ampSay, powerTree, wattSay, type PowerTree, type TreeNode } from './tree'

const clean = (n: string) => n.replace(/^\//, ''), de = (v: number) => String(+v.toPrecision(3)).replace('.', ',')
const nameOf = (b: Board, r: PlugRow) => `${r.refs.join('+')} (${r.nets.map(n => clean(b.nets[n])).join('/')})`

/** Schlüssel: Stecker (J1), Pin (J1.2), Netz (VIN), Schiene („=3V3") oder das Teil einer Rückfrage (T1) */
export function applyPlugs(board: Board, said: Record<string, string>): Board {
  let b: Board = { ...board, plugs: board.plugs ?? {} }; const rows = plugRows(board), asks = powerTree(b).questions
  for (const [key, text] of Object.entries(said)) {
    const v = readPlugText(text); if (!v) throw new Error(`connectors: „${text}" bei ${key} ist nicht lesbar. Beispiele: "12 V, 160 A", "10-14,4 V", "8 Ohm", "30 W", "nichts".`)
    if (key.startsWith('=')) { const n = b.nets.find(x => clean(x) === clean(key.slice(1))); if (!n || v.input.amps === undefined) throw new Error(`connectors: ${key} braucht ein vorhandenes Netz und Ampere.`); b = setPlug(b, '=' + n, { amps: v.input.amps }); continue }
    const part = asks.find(q => q.key === `#${key.replace(/^#/, '')}`); if (part) { if (v.input.watts === undefined) throw new Error(`connectors: ${key} braucht Watt. ${part.text}`); b = setPlug(b, part.key, { watts: v.input.watts }); continue }
    const net = clean(key), [ref, pin] = key.split('.'), pad = pin ? board.footprints.find(f => f.ref === ref)?.pads.find(p => p.num === pin)?.net : undefined
    let hit = rows.filter(r => pad !== undefined ? r.nets.includes(pad) : r.nets.some(n => clean(board.nets[n]) === net)); if (!hit.length) hit = rows.filter(r => r.refs.includes(key))
    // Am Stecker liegen meist mehrere Netze: Volt meint die Versorgung, Ohm die Last, sonst zählt die wichtigste Zeile
    if (hit.length > 1) { const pick = (l: PlugRow[]) => l.length ? l : undefined, live = hit.filter(r => r.role === 'quelle' || r.role === 'last'); hit = pick(live.filter(r => v.volts ? r.role === 'quelle' : v.input.ohm !== undefined ? r.role === 'last' : r.main)) ?? pick(live) ?? hit }
    if (!hit.length) throw new Error(`connectors: ${key} ist weder ein Stecker noch ein Netz an einem Stecker. Möglich: ${rows.filter(r => r.role === 'quelle' || r.role === 'last').map(r => nameOf(board, r)).join(', ') || 'keiner erkannt'}.`)
    if (hit.length > 1) throw new Error(`connectors: An ${key} gibt es mehrere Möglichkeiten, bitte das Netz nennen: ${hit.map(r => r.nets.map(n => clean(board.nets[n])).join('/')).join(', ')}.`)
    const r = hit[0], n = board.nets[r.nets[0]], role = v.input.role ?? (v.volts && r.role !== 'quelle' ? 'quelle' as const : v.input.ohm !== undefined && r.role !== 'last' ? 'last' as const : r.input.role)
    if (v.volts && r.kind === 'netz') b = setPlug(b, n, { ...v.input, volts: v.volts[1] })
    else { b = setPlug(b, n, { ...v.input, ...(role ? { role } : {}) }); if (v.volts) b = { ...b, netVolts: { ...Object.fromEntries(Object.entries(b.netVolts ?? {}).filter(([k]) => clean(k) !== clean(n))), [n]: { min: v.volts[0], nom: nominalOf(v.volts[0], v.volts[1]), max: v.volts[1], source: 'nutzer' } } } }
  }
  return b
}

const line = (n: TreeNode, d: number): string => `${'  '.repeat(d)}${n.title}${n.refs.length && n.kind === 'stufe' && !n.refs.some(r => n.title.includes(r)) ? ` [${n.refs.slice(0, 4).join(', ')}${n.refs.length > 4 ? ' …' : ''}]` : ''}: ${n.trust === 'fehlt' && !n.amps ? n.from : `${n.volts ? `${de(n.volts)} V, ` : ''}${n.least ? 'mindestens ' : ''}${ampSay(n.amps)}${n.hi > n.lo * 1.02 ? ` (${ampSay(n.lo)} bis ${ampSay(n.hi)})` : ''}${n.eff && n.eff > n.amps * 1.05 ? `, effektiv ${ampSay(n.eff)}` : ''}, ${wattSay(n.watts)}${n.loss !== undefined && n.loss > 0.001 ? `, davon ${wattSay(n.loss)} Verlust` : ''} – ${n.from}`}`
/** Baum als eingerückte Zeilen; Zweige unter 0,5 % der Quelle entfallen */
export function treeText(t: PowerTree, max = 60): string[] {
  const out: string[] = []; let cut = 0
  const walk = (n: TreeNode, d: number, top: number) => { if (d && !n.least && n.watts < top * 0.005) { cut++; return } if (out.length >= max) { cut++; return } out.push(line(n, d)); if (n.kind !== 'rest') n.children.forEach(c => walk(c, d + 1, top)) }
  for (const s of t.sources) walk(s, 0, s.watts); if (cut) out.push(`(${cut} kleine Zweige nicht aufgeführt)`); return out
}
export const treeReport = (b: Board, t: PowerTree) => ({
  ...(t.sources.length ? { power_tree: treeText(t) } : {}),
  ...(t.balance ? { balance_w: { input: +t.balance.input.toPrecision(4), loads: +t.balance.output.toPrecision(4), loss: +t.balance.loss.toPrecision(4) } } : {}),
  connectors: t.rows.filter(r => r.role === 'quelle' || r.role === 'last').map(r => `${nameOf(b, r)}: ${r.role === 'quelle' ? 'Versorgung' : 'Last'}, ${plugSay(r)}${r.from ? ` (wie ${clean(r.from)})` : ''}. ${r.why}.`),
  ...(t.questions.length ? { ask_user: t.questions.map(q => `${q.text} (${q.key.replace(/^#/, '')}: ${q.units.map(u => ({ volts: 'V', ohm: 'Ohm', watts: 'W', amps: 'A' })[u]).join(' oder ')})`) } : {}),
  ...(t.unset.length ? { not_specified: `Ohne Angabe, Ströme davor sind Mindestwerte: ${t.unset.map(r => nameOf(b, r)).join(', ')}. "nichts" eintragen, wenn dort nichts hängt.` } : {}),
  ...(t.notes.length ? { hints: t.notes } : {})
})
