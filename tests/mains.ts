// Netzspannung: Kriech- und Luftstrecken (IEC 60664-1, 250 V, VG 2, FR4) in der Regelprüfung
//   npx tsx tests/mains.ts [datei.PcbDoc]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { runDrc, mainsChecks } from '../src/core/drc'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

/** L/N-Pads links, Kleinspannung (+5V) rechts im Abstand gap; optional ein Frässchlitz dazwischen. */
const pcb = (gap: number, slot = false, ln = 6) => `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "L") (net 2 "N") (net 3 "+5V")
  (footprint "T:P" (layer "F.Cu") (at 10 10) (property "Reference" "J1") (property "Value" "AC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 1 "L")))
  (footprint "T:P" (layer "F.Cu") (at 10 ${10 + ln}) (property "Reference" "J3") (property "Value" "AC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 2 "N")))
  (footprint "T:P" (layer "F.Cu") (at ${11 + gap + 1} 10) (property "Reference" "J2") (property "Value" "DC") (attr smd)
    (pad "1" smd rect (at 0 0) (size 2 2) (layers "F.Cu") (net 3 "+5V")))
  ${slot ? `(gr_rect (start ${11 + gap / 2 - 0.6} 5) (end ${11 + gap / 2 + 0.6} 20) (stroke (width 0.05) (type default)) (fill none) (layer "Edge.Cuts"))` : ''}
  (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
const load = (t: string) => importBoard('m.kicad_pcb', new TextEncoder().encode(t))
const mains = (gap: number, slot = false, ln = 6) => mainsChecks(load(pcb(gap, slot, ln)))

console.log('Netzspannung ↔ Kleinspannung')
const a = mains(1.5).filter(v => /L ↔ \+5V/.test(v.text))
ok(a.length === 1 && a[0].severity === 'error' && /Basisisolierung/.test(a[0].text), '1,5 mm Kriechstrecke: Fehler – ' + (a[0]?.text ?? '–'))
const b = mains(3.5)
ok(b.length === 1 && b[0].severity === 'warn' && /verstärkte/.test(b[0].text), '3,5 mm: Hinweis auf verstärkte Isolierung')
ok(mains(6).length === 0, '6 mm: in Ordnung')
const unk = mainsChecks(load(pcb(1.5).replace(/"\+5V"/g, '"HV_DC"')))
ok(unk.length > 0 && unk.every(v => v.severity === 'warn') && /Gleichrichter/.test(unk[0].text), 'unklares Netz (HV_DC) nur als Hinweis')
const c = mains(2.0, true).filter(v => /\+5V/.test(v.text) && /L ↔/.test(v.text))
ok(c.length === 1 && c[0].severity === 'warn' && /Schlitz/.test(c[0].text), '2 mm mit 1,2-mm-Schlitz: als Luftstrecke gerechnet, nur Hinweis – ' + (c[0]?.text ?? '–'))
ok(mains(1.2, true).some(v => v.severity === 'error'), '1,2 mm mit Schlitz: trotzdem zu wenig Luftstrecke')

console.log('Zwischen L und N')
const d = mains(8, false, 3.5)
ok(d.length === 1 && d[0].severity === 'warn' && /L ↔ N/.test(d[0].text), 'L–N 1,5 mm: Hinweis – ' + (d[0]?.text ?? '–'))
ok(mains(8, false, 6).length === 0, 'L–N 4 mm: in Ordnung')

console.log('Einbindung')
const full = runDrc(load(pcb(1.5)))
ok(full.violations.some(v => v.kind === 'mains' && v.severity === 'error'), 'erscheint in der Regelprüfung (sperrt damit die Bestellung)')
const plain = load(pcb(1.5).replace(/"L"/g, '"SIG_A"').replace(/"N"/g, '"SIG_B"'))
ok(mainsChecks(plain).length === 0, 'ohne Netzspannungsnetze keine Meldung')

const file = process.argv[2]
if (file) {
  const bd = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const v = mainsChecks(bd)
  console.log(`\n${basename(file)}: ${v.length} Meldung(en)`)
  for (const x of v) console.log(`   [${x.severity}] ${x.layer} ${x.text}`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nNetzspannung: alles in Ordnung')
process.exit(failed ? 1 : 0)
