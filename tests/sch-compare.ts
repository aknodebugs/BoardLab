// Abgleich Schaltplan ↔ Platine: Netznamen mit „/", mehrere Pads mit derselben Nummer, große Platinen:  npx tsx tests/sch-compare.ts
import type { LibSymbol } from '../src/core/library/kicadLib'
import type { Board, Footprint } from '../src/core/model'
import { compareLines, compareSchematicBoard } from '../src/core/schematic/compare'
import { addLabel, addSymbol, emptySchematic, symbolPins, type Schematic } from '../src/core/schematic/schematic'
import { emptyBoard } from '../src/core/schematic/toBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const part = (pins: string[]): LibSymbol => ({ name: 'T', extends: '', props: { Reference: 'U', Value: 'T' }, units: 1, shapes: [],
  pins: pins.map((num, i) => ({ num, name: num, type: 'passive', at: { x: 0, y: i * 2.54 }, rot: 0, len: 2.54, unit: 1, hidden: false })) })
/** Schaltplan aus „U1: 1=VCC 2=GND 3=" – jede Pinliste ein Bauteil, leer = offen; eine Nummer darf mehrfach vorkommen */
const sheet = (parts: Record<string, string>): Schematic => {
  let s = emptySchematic(), x = 0
  for (const [ref, text] of Object.entries(parts)) {
    const list = text.split(' ').map(t => t.split('='))
    s = addSymbol(s, 'X:' + ref, part(list.map(l => l[0])), { x: x += 25.4, y: 25.4 }, { ref })
    symbolPins(s, s.symbols[s.symbols.length - 1]).forEach((p, i) => { if (list[i][1]) s = addLabel(s, p.at, list[i][1]) })
  }
  return s
}
const board = (parts: Record<string, string>, schematic: Schematic): Board => {
  const nets = ['']
  const id = (n: string) => { if (!n) return 0; if (!nets.includes(n)) nets.push(n); return nets.indexOf(n) }
  const footprints = Object.entries(parts).map(([ref, text]) => ({ ref, value: 'T', lib: 'X:T', at: { x: 0, y: 0 }, rot: 0, side: 'top', key: ref, name: 'T', props: {}, graphics: [], texts: [], models: [],
    pads: text.split(' ').filter(Boolean).map((t, i) => { const [num, net] = t.split('='); return { num, at: { x: i, y: 0 }, local: { x: i, y: 0 }, size: { x: 0.5, y: 0.5 }, rot: 0, shape: 'rect', type: 'smd', layers: ['F.Cu'], net: id(net) } }) }) as unknown as Footprint)
  return { ...emptyBoard('t'), nets, footprints, schematic }
}
const cmp = (s: Record<string, string>, b: Record<string, string>) => compareSchematicBoard(board(b, sheet(s)))
const text = (r: ReturnType<typeof cmp>) => r.pins.map(p => `${p.ref}.${p.num}: ${p.why}`).join(' | ')

console.log('Netznamen')
const slash = cmp({ U1: '1=3V3 2=GND', U2: '1=3V3 2=GND' }, { U1: '1=/3V3 2=GND', U2: '1=/3V3 2=GND' })
ok(slash.open === 0 && slash.renamed.length === 0, '„/3V3" auf der Platine ist das Netz 3V3 des Schaltplans, keine Umbenennung')
ok(cmp({ U1: '1=3V3', U2: '1=3V3' }, { U1: '1=VCC', U2: '1=VCC' }).renamed.map(r => r.sch + '>' + r.pcb).join() === '3V3>VCC', 'ein anderer Name wird weiter genannt')
const cross = cmp({ U1: '1=RST 2=/RST', U2: '1=RST 2=/RST' }, { U1: '1=/RST 2=RST', U2: '1=/RST 2=RST' })
ok(cross.renamed.length === 2, 'gibt es RST und /RST (negiert) nebeneinander, wird die Vertauschung genannt')

console.log('Mehrere Pads mit derselben Nummer')
const good = cmp({ U1: '1=VCC 2=GND', U2: '1=VCC 2=GND' }, { U1: '1=VCC 2=GND 2=GND 2=GND', U2: '1=VCC 2=GND' })
ok(good.open === 0 && good.checked.pins === 4, 'alle Pads im selben Netz: keine Abweichung')
const split = cmp({ U1: '1=VCC 2=GND', U2: '1=VCC 2=GND' }, { U1: '1=VCC 2=GND 2=VCC', U2: '1=VCC 2=GND' })
ok(split.pins.length === 1 && /^U1.2: ein weiteres Pad mit der Nummer 2 liegt in VCC statt in GND/.test(text(split)), 'zweites Pad 2 hängt an VCC: gemeldet – ' + text(split))
const open = cmp({ U1: '1=VCC 2=GND', U2: '1=VCC 2=GND' }, { U1: '1=VCC 2= 2=GND', U2: '1=VCC 2=GND' })
ok(open.pins.length === 1 && /^U1.2: .*kein Netz/.test(text(open)), 'eines von zwei Pads 2 ist ohne Netz: gemeldet – ' + text(open))
ok(cmp({ U1: '1=VCC 2=', U2: '1=VCC' }, { U1: '1=VCC 2= 2=VCC', U2: '1=VCC' }).pins.map(p => p.why).join() === 'im Schaltplan offen, auf der Platine an VCC', 'offener Pin, zweites Pad angeschlossen: einmal gemeldet')
const same = cmp({ U1: 'L=VCC L=SIG L=GND', U2: '1=VCC 2=SIG 3=GND' }, { U1: 'L=VCC L=SIG L=GND', U2: '1=VCC 2=SIG 3=GND' })
ok(same.open === 0 && same.renamed.length === 0, 'Schieberegler mit drei Laschen „L" in drei Netzen, im Schaltplan genauso: keine Abweichung ' + text(same))
const other = cmp({ U1: 'L=VCC L=SIG', U2: '1=VCC 2=SIG 3=GND', U3: '3=GND' }, { U1: 'L=VCC L=GND', U2: '1=VCC 2=SIG 3=GND', U3: '3=GND' })
ok(other.open > 0 && other.pins.some(p => p.ref === 'U1' && p.num === 'L' && /GND/.test(p.why)), 'eine Lasche im falschen Netz: gemeldet – ' + text(other))

console.log('Bisherige Meldungen')
ok(/^U2.1: Pad in GND, die anderen Pins von VCC in VCC/.test(text(cmp({ U1: '1=VCC', U2: '1=VCC 2=GND', U3: '1=VCC 2=GND' }, { U1: '1=VCC', U2: '1=GND 2=GND', U3: '1=VCC 2=GND' }))), 'Pad im falschen Netz')
ok(/^U2.1: Pad auf der Platine ohne Netz$/.test(text(cmp({ U1: '1=VCC', U2: '1=VCC' }, { U1: '1=VCC', U2: '1=' }))), 'Pad ohne Netz')
const add = cmp({ U1: '1=A 9=A', U2: '1=A' }, { U1: '1=A 7=A', U2: '1=A' })
ok(/U1.7: Pad liegt in einem Netz, der Schaltplan kennt den Pin nicht/.test(text(add)) && /U1.9: Pin hat kein Pad/.test(text(add)), 'Pad ohne Pin und Pin ohne Pad')
ok(/Platinennetz N verbindet die Schaltplannetze A und B/.test(text(cmp({ U1: '1=A 2=B', U2: '1=A 2=B' }, { U1: '1=N 2=N', U2: '1=N 2=N' }))), 'zwei Schaltplannetze auf einem Platinennetz')
ok(/alle 4 Pins in 2 Netzen stimmen/.test(compareLines(slash)[0]), 'Kurzbericht')

console.log('Rechenzeit')
// 20000 Anschlüsse ohne Gegenstück im Schaltplan: früher je Anschluss ein Lauf über alle Pads
const N = 10000, many = (f: (i: number) => string) => Object.fromEntries(Array.from({ length: N }, (_, i) => ['U' + (i + 1), f(i)]))
const nl = { nets: [], wireNet: [], pinNet: new Map(), parts: [], issues: [] }, one = part(['1'])
const bigSch: Schematic = { ...emptySchematic(), defs: { X: one }, symbols: Array.from({ length: N }, (_, i) => ({ def: 'X', ref: 'U' + (i + 1), value: '', footprint: '', at: { x: 0, y: 0 }, rot: 0, mirror: false, unit: 1 })) }
const big = board(many(i => `1=N${i >> 2} 2=GND`), bigSch), t0 = performance.now(), rb = compareSchematicBoard(big, bigSch, nl), ms = performance.now() - t0
ok(rb.pins.length === 2 * N && ms < 1000, `${2 * N} Pads ohne Pin in ${ms.toFixed(0)} ms`)

console.log(failed ? `\n${failed} Fehler` : '\nAbgleich Schaltplan ↔ Platine: alles in Ordnung')
if (failed) process.exit(1)
