// Bestellampel prüfen:  npx tsx tests/order.ts [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { assemblyKind, kicadRotationHint, orderCheck, pinOne, type PartInfo } from '../src/core/export/order'
import { jlcCplCsv, cplCorrection } from '../src/core/export/jlc'
import { bomLines } from '../src/core/export/jlc'
import type { Board } from '../src/core/model'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { setLayerCount } from '../src/core/edit/layers'
import { rulesOf } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const show = (b: Board, parts?: Record<string, PartInfo | null>) => { const r = orderCheck(b, parts); for (const i of r.items) console.log(`   [${i.level}] ${i.title} – ${i.detail.slice(0, 150)}`); return r }

console.log('Demo-Platine (KiCad)')
const demo = importBoard('Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb()))
const r = show(demo)
ok(!r.items.some(i => /Regelprüfung/.test(i.title) && i.level === 'stop'), 'Demo-Platine: Regelprüfung sperrt nicht')
// Kurzschluss einbauen: ein Stück Leiterbahn doppelt, aber mit fremdem Netz
const t0 = demo.tracks.find(t => demo.nets[t.net] === 'MOTA')!
const broken = show({ ...demo, tracks: [...demo.tracks, { ...t0, net: demo.nets.indexOf('GND') }] })
ok(broken.level === 'stop' && broken.items[0].level === 'stop', 'Fehler in der Regelprüfung sperren die Bestellung, Sperren stehen oben')
ok(broken.items.some(i => /Regelprüfung/.test(i.title) && i.go === 'layout'), 'Regelprüfung führt ins Layout')
ok(r.assembled > 0 && r.assembled + r.byHand <= demo.footprints.length, `${r.assembled} bestückt, ${r.byHand} von Hand`)
ok(demo.footprints.filter(f => f.tht && f.ref).every(f => assemblyKind(f) !== 'smd'), 'bedrahtete Bauteile stehen nicht in der Bestückung')
ok(r.items.some(i => /LCSC/.test(i.title)), 'LCSC-Nummern werden bewertet')
const u1 = demo.footprints.find(f => f.ref === 'U1')!
ok(kicadRotationHint(u1) !== 0 && r.items.some(i => /Drehung/.test(i.title) && i.refs?.includes('U1')), 'Gehäuse mit abweichender JLC-Nulllage werden genannt')
ok(pinOne(u1)?.num === '1', 'Pin 1 für die Vorschau')
{
  const cplRow = (b: typeof demo, ref: string) => jlcCplCsv(b).split('\r\n').find(l => l.startsWith(ref + ','))!.split(',')
  const base = ((u1.rot % 360) + 360) % 360
  const corr = kicadRotationHint(u1)
  ok(+cplRow(demo, 'U1')[5] === (base + corr) % 360, `CPL: U1 (${u1.lib.split(':').pop()}) mit Tabellenkorrektur +${corr}° → ${cplRow(demo, 'U1')[5]}°`)
  const r0 = demo.footprints.find(f => f.ref === 'R2')!
  ok(+cplRow(demo, 'R2')[5] === ((r0.rot % 360) + 360) % 360, 'CPL: Widerstand bleibt ohne Korrektur')
  const own = { ...demo, cplRot: { [u1.lib.split(':').pop()!]: 90 } }
  ok(+cplRow(own, 'U1')[5] === (base + 90) % 360 && cplCorrection(own, u1).from === 'eigene', 'eigene Korrektur ersetzt den Tabellenwert')
  const alt = { ...demo, source: 'altium' as const }
  ok(+cplRow(alt, 'U1')[5] === base, 'Altium-Platine: keine KiCad-Tabelle')
  ok(r.items.some(i => /korrigiert/.test(i.title) && i.level === 'info'), 'Bestellampel meldet die Korrektur als Info statt Warnung')
}

console.log('Saubere Platine mit Teiledaten')
{
  // zwei Widerstände, alles verbunden
  const fp = (ref: string, x: number, lcsc: string) => `(footprint "Resistor_SMD:R_0603_1608Metric" (layer "F.Cu") (at ${x} 10) (property "Reference" "${ref}") (property "Value" "10k")${lcsc ? ` (property "LCSC" "${lcsc}")` : ''} (attr smd)
    (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 1 "A"))
    (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Paste" "F.Mask") (roundrect_rratio 0.25) (net 2 "B")))`
  const pcb = (l1: string, l2: string) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "A") (net 2 "B")
    ${fp('R1', 10, l1)} ${fp('R2', 20, l2)}
    (segment (start 9.175 10) (end 9.175 13) (width 0.25) (layer "F.Cu") (net 1)) (segment (start 9.175 13) (end 19.175 13) (width 0.25) (layer "F.Cu") (net 1)) (segment (start 19.175 13) (end 19.175 10) (width 0.25) (layer "F.Cu") (net 1))
    (segment (start 10.825 10) (end 10.825 7) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 10.825 7) (end 20.825 7) (width 0.25) (layer "F.Cu") (net 2)) (segment (start 20.825 7) (end 20.825 10) (width 0.25) (layer "F.Cu") (net 2))
    (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
  const good = importBoard('gut.kicad_pcb', new TextEncoder().encode(pcb('C25804', 'C25804')))
  const g = show(good)
  ok(g.level === 'ok' && g.assembled === 2 && g.items.every(i => i.level === 'ok'), 'saubere Platine: grün')
  const half = orderCheck(importBoard('halb.kicad_pcb', new TextEncoder().encode(pcb('C25804', ''))))
  ok(half.level === 'warn' && half.items.some(i => /ohne LCSC/.test(i.title) && i.refs?.join() === 'R2'), 'fehlende Nummer: gelb mit Bezeichner')
  const part = (stock: number, jlc: PartInfo['jlc']): PartInfo => ({ stock, jlc, price: 0.01, prices: [{ qty: 1, price: 0.01 }, { qty: 10, price: 0.005 }], currency: 'USD' })
  const c1 = orderCheck(good, { C25804: part(5000, 'basic') }, 5)
  ok(c1.level === 'ok' && !!c1.cost && Math.abs(c1.cost.parts - 10 * 0.005) < 1e-9 && c1.cost.extended === 0, `Kosten aus der Preisstaffel (${c1.cost?.parts.toFixed(3)} USD für 10 Stück)`)
  const c2 = orderCheck(good, { C25804: part(0, 'basic') }, 5)
  ok(c2.level === 'stop' && c2.items.some(i => /nicht lieferbar/.test(i.title)), 'kein Bestand: rot')
  const c3 = orderCheck(good, { C25804: part(4, 'extended') }, 5)
  ok(c3.level === 'warn' && c3.items.some(i => /Bestand reicht nicht/.test(i.title)) && c3.cost?.extendedFee === 3 && c3.items.some(i => /Extended/.test(i.title)), 'knapper Bestand und Extended-Pauschale')
  ok(orderCheck(good, { C25804: null }).items.some(i => /nicht gefunden/.test(i.title)), 'unbekannte Nummer wird gemeldet')
  ok(bomLines(good).length === 1, 'Stückliste fasst zusammen')
}

console.log('Lagenaufbau für Impedanz')
{
  const b4 = setLayerCount(emptyBoard('imp'), { n: 4 }).board
  const imp: Board = { ...b4, stackup: { id: 'JLC04161H-3313' }, rules: { ...rulesOf(b4), diffPairs: [{ name: 'USB', p: 'USB_D+', n: 'USB_D-', gap: 0.127, width: 0.16, skew: 0.25 }] } }
  const it = orderCheck(imp).items.find(i => /JLC04161H-3313/.test(i.detail) && /Impedanzkontrolle/.test(i.detail))
  ok(it?.level === 'info', `4 Lagen mit Paar: ${it?.detail ?? 'kein Hinweis'}`)
  ok(!orderCheck(emptyBoard('zwei')).items.some(i => /Lagenaufbau/.test(i.title)), '2 Lagen ohne Paare: kein Hinweis zum Lagenaufbau')
}

for (const f of process.argv.slice(2)) if (existsSync(f)) { console.log(basename(f)); const x = show(importBoard(basename(f), new Uint8Array(readFileSync(f)))); console.log(`   → ${x.level}, ${x.assembled} bestückt, ${x.byHand} von Hand`) }
console.log(failed ? `\n${failed} FEHLER` : '\nBestellampel: alles in Ordnung')
process.exit(failed ? 1 : 0)
