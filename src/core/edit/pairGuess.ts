// Differenzpaare ohne sprechende Netznamen: aus Pinnamen (PHY, Übertrager, Buchse, Transceiver), der Belegung einer RJ45-Buchse und
// über Serienbauteile hinweg. Das ist ein Verdacht, kein Befund – übernommen wird nur, was der Nutzer anklickt.
import type { Board, Footprint } from '../model'
import { isPin } from '../model'
import { railVoltage } from '../parts/resolve'
import { netLeaf } from '../netNames'
import { padRoles } from '../review/voltages'
import { rulesOf, type DesignRules, type DiffPair } from '../rules'
import { hasEthernet, suggestPairs } from './lengths'
import { kindOfPair, PAIR_KINDS, pairKind, polarity, type PairKind } from './pairKinds'

export interface PairGuess { pair: DiffPair; kind: PairKind; /** woran erkannt */ why: string }

const RJ45 = /RJ-?45|8P8C/i, INSIDE = /MAG-?JACK|HR911|HFJ11|ARJP11|RJMG\d|JXD\d|JK0654|G7LX|SI-60\d{3}|749[89]\d|INTEGRATED|TRANSFORMER|MAGNETIC/i
const MAGNETICS = /H1102|H5007|HX1188|HX5008|H1601|H1260|749\d{6}|LAN.?TRANSFORMER|ETHERNET.?TRANSF|(^|[^A-Z])PULSE[^A-Z]|ÜBERTRAGER/i
const BUS485 = /485|422|MAX3(0|4)\d\d|SP3\d8\d|THVD\d|ISL8\d{4}|SN(65|75)(HVD|176)/i
const text = (f: Footprint) => `${f.value} ${f.lib}`
const plain = (n: string) => n.replace(/^\//, '')
/** Adernpaare einer RJ45-Buchse (T568A und B gleich) */
const JACK: [string, string, string][] = [['1', '2', 'A'], ['3', '6', 'B'], ['4', '5', 'C'], ['7', '8', 'D']]

/** Buchsen mit eingebautem Übertrager, Chipseite nach Pinnummern (Belegung aus der KiCad-Symbolbibliothek; andere Bauformen sind anders belegt und bleiben ohne Vermutung) */
const JACK_IN: [RegExp, [string, string, string][]][] = [
  [/HR911105|HFJ11-.?245|ARJP11|7499010211/i, [['1', '2', 'TD'], ['3', '6', 'RD']]],
  [/SI-?60062|7499010121/i, [['1', '3', 'TD'], ['4', '6', 'RD']]]
]
/** Buchse mit eingebautem Übertrager, an der eins der beiden Netze hängt: Dahinter gibt es auf der Platine kein zweites Paar */
export function jackWithMagnetics(board: Board, pair: Pick<DiffPair, 'p' | 'n'>): string | undefined {
  const on = new Set([pair.p, pair.n].map(x => plain(x).toUpperCase()))
  return board.footprints.find(f => INSIDE.test(text(f)) && (RJ45.test(text(f)) || /MAG-?JACK|HR911|HFJ11|ARJP11|RJMG/i.test(text(f))) && f.pads.some(q => q.net > 0 && on.has(plain(board.nets[q.net] ?? '').toUpperCase())))?.ref
}

/** Pinpaare eines Bauteils: positives und negatives Netz je Stamm */
function pinPairs(board: Board, f: Footprint, eth: boolean): { base: string; p: number; n: number; kind: PairKind; pins: string }[] {
  const roles = padRoles(board, f), byName = new Map<string, Set<number>>(), out: ReturnType<typeof pinPairs> = []
  // Mehrfachnamen wie „PA11/USB_DM" einzeln ansehen
  for (const q of f.pads) if (isPin(q) && q.net > 0) for (const r of (roles.get(q.num) ?? '').split(/[/|,]/)) if (r) { const s = byName.get(r); if (s) s.add(q.net); else byName.set(r, new Set([q.net])) }
  const one = (r: string) => { const s = byName.get(r); return s?.size === 1 ? [...s][0] : 0 }
  for (const r of byName.keys()) for (const s of polarity(r)) {
    if (!s.positive) continue
    const p = one(r), n = one(s.other), k = pairKind(r)
    if (k && p && n) { out.push({ base: s.base, p, n, kind: k.id === 'serial' && eth ? PAIR_KINDS.ethernet : k, pins: `${r}/${s.other}` }); break }
  }
  if (BUS485.test(text(f))) for (const [a, b] of [['A', 'B'], ['Y', 'Z']]) if (one(a) && one(b)) out.push({ base: a + b, p: one(a), n: one(b), kind: PAIR_KINDS.rs485, pins: `${a}/${b}` })
  if (!out.length && RJ45.test(text(f)) && !INSIDE.test(text(f))) for (const [a, b, n] of JACK) {
    const at = (num: string) => f.pads.find(q => q.num === num)?.net ?? 0
    if (at(a) && at(b)) out.push({ base: 'Ader ' + n, p: at(a), n: at(b), kind: PAIR_KINDS.ethernet, pins: `${a}/${b}` })
  }
  if (!out.length) for (const [a, b, n] of JACK_IN.find(([re]) => re.test(text(f)))?.[1] ?? []) {
    const at = (num: string) => f.pads.find(q => q.num === num)?.net ?? 0
    if (at(a) && at(b)) out.push({ base: 'Ader ' + n, p: at(a), n: at(b), kind: PAIR_KINDS.ethernet, pins: `${a}/${b}` })
  }
  return out
}

/** Verdächtige Paare, die weder in den Regeln stehen noch am Netznamen zu erkennen sind */
export function guessPairs(board: Board, rules: DesignRules = rulesOf(board)): PairGuess[] {
  const eth = hasEthernet(board), known = new Set<number>(), out: PairGuess[] = [], idx = new Map(board.nets.map((n, i) => [plain(n).toUpperCase(), i] as const))
  for (const d of [...(rules.diffPairs ?? []), ...suggestPairs(board, rules)]) for (const x of [d.p, d.n]) known.add(idx.get(plain(x).toUpperCase()) ?? -1)
  const on = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of board.footprints) for (const p of f.pads) if (p.net > 0 && isPin(p)) { const l = on.get(p.net); if (l) l.push({ f, num: p.num }); else on.set(p.net, [{ f, num: p.num }]) }
  // Signalnetz eines Paars: weder Masse noch Versorgung, wenige Anschlüsse
  const signal = (n: number) => n > 0 && railVoltage(board.nets[n]) === undefined && (on.get(n)?.length ?? 0) >= 2 && on.get(n)!.length <= 8
  const add = (p: number, n: number, kind: PairKind, name: string, why: string): boolean => {
    if (p === n || known.has(p) || known.has(n) || !signal(p) || !signal(n)) return false
    known.add(p); known.add(n)
    let label = name; for (let i = 2; out.some(o => o.pair.name === label) || rules.diffPairs?.some(d => d.name === label); i++) label = `${name} ${i}`
    out.push({ pair: { name: label, p: plain(board.nets[p]), n: plain(board.nets[n]), gap: Math.max(0.15, rules.clearance), kind: kind.id }, kind, why }); return true
  }
  /** Netz hinter einem zweipoligen Serienbauteil (Widerstand, Kondensator, Ferrit) */
  const beyond = (n: number) => (on.get(n) ?? []).flatMap(({ f }) => { const l = f.pads.filter(q => isPin(q)); if (l.length !== 2 || !/^(R|C|L|FB)\d/i.test(f.ref) || f.dnp) return []; const o = l.find(q => q.net !== n)?.net ?? 0; return signal(o) ? [{ net: o, ref: f.ref, type: f.ref.replace(/\d.*/, '').toUpperCase() }] : [] })
  const all = board.footprints.filter(f => !f.dnp && f.ref).flatMap(f => pinPairs(board, f, eth).map(x => ({ ...x, f })))
  // Pinnamen zuerst, die bloße Nummernbelegung der Buchse zuletzt
  all.sort((a, b) => +a.base.startsWith('Ader ') - +b.base.startsWith('Ader '))
  const todo = all.map(x => ({ p: x.p, n: x.n, kind: x.kind, name: `${x.f.ref} ${x.base}` }))
  for (const x of all) add(x.p, x.n, x.kind, `${x.f.ref} ${x.base}`, `Pins ${x.pins} an ${x.f.ref}${x.f.value ? ` (${x.f.value})` : ''}`)
  for (let i = 0; i < todo.length && i < 500; i++) {
    const t = todo[i], A = beyond(t.p), B = beyond(t.n)
    for (const a of A) { const b = B.find(b => b.type === a.type && b.net !== a.net && b.ref !== a.ref); if (a.net !== t.n && b && b.net !== t.p && add(a.net, b.net, t.kind, `${t.name} hinter ${a.ref}`, `hinter ${a.ref} und ${b.ref}`)) todo.push({ p: a.net, n: b.net, kind: t.kind, name: t.name }) }
  }
  return out
}

/** Ethernet über den Übertrager hinweg: Paar vor und Paar hinter dem Übertrager gehören zusammen. Schlüssel und Wert sind Paarnamen. */
export function acrossMagnetics(board: Board, pairs: readonly DiffPair[]): Map<string, { ref: string; other: string }> {
  const out = new Map<string, { ref: string; other: string }>(), idx = new Map(board.nets.map((n, i) => [plain(n).toUpperCase(), i] as const))
  const of = (p: number, n: number) => pairs.find(d => { const a = idx.get(plain(d.p).toUpperCase()), b = idx.get(plain(d.n).toUpperCase()); return a === p && b === n || a === n && b === p })
  for (const f of board.footprints) {
    if (!MAGNETICS.test(text(f))) continue
    const side = new Map<string, { chip?: DiffPair; line?: DiffPair }>()
    for (const x of pinPairs(board, f, true)) {
      const m = /^(TRD|TD|RD|MDI|MX|TX|RX)_?(\d*)$/.exec(netLeaf(x.base)), d = m && of(x.p, x.n); if (!m || !d) continue
      // Chipseite TD/RD (TRD, MDI), Leitungsseite TX/RX (MX)
      const line = /^(TX|RX|MX)$/.test(m[1]), key = (/^R/.test(m[1]) ? 'R' : m[2] ? '' : 'T') + m[2], e = side.get(key) ?? {}
      if (line) e.line = d; else e.chip = d; side.set(key, e)
    }
    for (const { chip, line } of side.values()) if (chip && line && chip !== line) { out.set(chip.name, { ref: f.ref, other: line.name }); out.set(line.name, { ref: f.ref, other: chip.name }) }
  }
  return out
}
export { kindOfPair }
