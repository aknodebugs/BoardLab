// Netze über alle Platinen eines Verbunds: was Stecker und Kabel verbinden, zählt als ein Netz. Die Prüfung je Verbindung sieht nur zwei
// Nachbarn; hier fällt auf, was erst über eine dritte Platine zusammenkommt.
import type { MateRow, PinFn } from '../review/mate'
import type { PlugEnd } from './system'

export interface Link { a: PlugEnd; b: PlugEnd; rows: MateRow[] }
export interface SysNet { members: { board: string; net: string; fn: PinFn }[]; kind: 'gnd' | 'supply' | 'signal'; v?: number }
export interface NetReport { nets: SysNet[]; findings: { level: 'error' | 'warn'; text: string }[] }
const plain = (n: string) => n.replace(/^.*\//, ''), de = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 })

export function systemNets(links: Link[], name: (id: string) => string): NetReport {
  const up = new Map<string, string>(), fn = new Map<string, { board: string; net: string; fn: PinFn }>(), root = (x: string): string => { const p = up.get(x); return p === undefined || p === x ? x : root(p) }
  const pairs = new Set<string>()
  const node = (board: string, f: PinFn) => { const k = `${board}|${f.net}`; const old = fn.get(k); if (!old || !old.fn.source && f.source) fn.set(k, { board, net: f.net, fn: f }); return k }
  for (const l of links) for (const r of l.rows) {
    if (!r.fa.net || !r.fb?.net || r.fa.kind === 'nc' || r.fb.kind === 'nc') continue
    const x = node(l.a.board, r.fa), y = node(l.b.board, r.fb); up.set(root(x), root(y)); pairs.add([x, y].sort().join('\n'))
  }
  const group = new Map<string, SysNet['members']>(); for (const [k, m] of fn) { const g = root(k); (group.get(g) ?? group.set(g, []).get(g)!).push(m) }
  const findings: NetReport['findings'] = [], nets: SysNet[] = []
  const say = (m: { board: string; net: string }) => `${name(m.board)} ${plain(m.net)}`
  for (const members of group.values()) {
    const kinds = new Set(members.map(m => m.fn.kind)), volts = members.filter(m => m.fn.kind === 'supply' && m.fn.v !== undefined).sort((a, b) => a.fn.v! - b.fn.v!), lo = volts[0], hi = volts.at(-1)
    nets.push({ members, kind: kinds.has('supply') ? 'supply' : kinds.has('gnd') ? 'gnd' : 'signal', ...(hi ? { v: hi.fn.v } : {}) })
    // Nachbarn meldet schon die Prüfung der Verbindung
    const direct = (x: { board: string; net: string }, y: { board: string; net: string }) => pairs.has([`${x.board}|${x.net}`, `${y.board}|${y.net}`].sort().join('\n'))
    if (kinds.has('supply') && kinds.has('gnd')) { const g = members.find(m => m.fn.kind === 'gnd')!, s = members.find(m => m.fn.kind === 'supply')!; if (!members.some(x => x.fn.kind === 'gnd' && members.some(y => y.fn.kind === 'supply' && direct(x, y)))) findings.push({ level: 'error', text: `Kurzschluss über mehrere Platinen: ${say(g)} liegt an ${say(s)}` }) }
    if (lo && hi) { const nom = (f: PinFn) => [f.v!, f.vn ?? f.v!], d = Math.min(...nom(lo.fn).flatMap(x => nom(hi.fn).map(y => Math.abs(x - y)))); if (d > Math.max(0.3, 0.1 * Math.max(Math.abs(lo.fn.v!), Math.abs(hi.fn.v!))) && !direct(lo, hi)) findings.push({ level: 'error', text: `Spannungskonflikt über mehrere Platinen: ${say(lo)} mit ${de(lo.fn.v!)} V an ${say(hi)} mit ${de(hi.fn.v!)} V` }) }
    const src = members.filter(m => m.fn.source), far = src.flatMap((x, i) => src.slice(i + 1).filter(y => y.board !== x.board && !direct(x, y)).map(y => [x, y]))[0]
    if (far) findings.push({ level: 'warn', text: `Zwei Quellen am selben Netz: ${say(far[0])} (${far[0].fn.source}) und ${say(far[1])} (${far[1].fn.source}). Nur eine speisen lassen` })
  }
  // Verbundene Platinen ohne gemeinsame Masse
  const ground = new Map<string, Set<string>>(); for (const [k, m] of fn) if (m.fn.kind === 'gnd') (ground.get(m.board) ?? ground.set(m.board, new Set()).get(m.board)!).add(root(k))
  const done = new Set<string>()
  for (const l of links) {
    const key = [l.a.board, l.b.board].sort().join('|'); if (done.has(key) || !l.rows.some(r => r.fb && r.fa.kind !== 'nc' && r.fb.kind !== 'nc' && r.fa.kind !== 'gnd' && r.fb.kind !== 'gnd')) continue
    done.add(key); const a = ground.get(l.a.board), b = ground.get(l.b.board)
    if (!a || !b || ![...a].some(x => b.has(x))) findings.push({ level: 'error', text: `${name(l.a.board)} und ${name(l.b.board)} tauschen Signale aus, haben aber keine gemeinsame Masse über Stecker oder Kabel` })
  }
  const rank = { supply: 0, gnd: 1, signal: 2 }; nets.sort((x, y) => rank[x.kind] - rank[y.kind] || y.members.length - x.members.length)
  return { nets, findings }
}
