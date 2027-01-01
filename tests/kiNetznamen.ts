// Zwei Netze dürfen in der Prüfung nie gleich aussehen, und fast gleich benannte Versorgungen meldet BoardLab selbst. Gepolte Zweipoler nennen ihre Pole. Beispielplatinen ohne lose Pins.
//   npx tsx tests/kiNetznamen.ts
import './fixtures/heim'
import { existsSync, readFileSync } from 'node:fs'
import { demoKicadPcb } from '../src/core/demo'
import { importBoard } from '../src/core/importBoard'
import { DEMOS, demoFile, readDemo } from '../src/core/demos'
import { isPin, type Board } from '../src/core/model'
import { netShown } from '../src/core/netNames'
import { addFindings, reviewPlan } from '../src/core/review/boardSteps'
import { designReview } from '../src/core/review/review'
import { zufall } from './fixtures/zufall'

let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
type F = Board['footprints'][number]
const demos = new Map<string, Board>(); for (const d of DEMOS) if (existsSync(`src/renderer/public/demos/${demoFile(d.id)}`)) demos.set(d.id, await readDemo(readFileSync(`src/renderer/public/demos/${demoFile(d.id)}`)))
demos.set('motor', importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())))
const lines = (b: Board) => reviewPlan(b).steps.flatMap(s => s.lines.map(l => l.text)), twins = (b: Board) => designReview(b).filter(f => f.rule === 'net-twin')

console.log('Anzeigename')
{
  const show = (...n: string[]) => { const b = { nets: ['', ...n] }; return n.map((_, i) => netShown(b, i + 1)).join(' | ') }
  ok(show('/SDA', '3V3', 'GND') === 'SDA | 3V3 | GND' && show('/3V3', '3V3', '/SDA') === '/3V3 | 3V3 | SDA' && show('/Blatt1/3V3', '/Blatt2/3V3', '3V3') === 'Blatt1/3V3 | Blatt2/3V3 | 3V3', 'Schrägstrich fällt nur weg, solange es eindeutig ist; Blattpfade bleiben')
  ok(show('/vcc', 'VCC') === '/vcc | VCC' && show('3V3 ', '3V3') === '3V3␣ | 3V3' && show('', '') === 'Netz 1 | Netz 2' && show('A', 'A') === 'A (Netz 1) | A (Netz 2)' && show('$1N4', '$1N42') === '$1N4 | $1N42', 'Groß- und Kleinschreibung, Leerzeichen, leere, doppelte und automatische Namen')
  const rnd = zufall(20270106), pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)], bad: string[] = []
  for (let i = 0; i < 2000; i++) { const nets = ['', ...new Set(Array.from({ length: 12 }, () => pick(['', '/', '/Blatt1/', '/blatt1/', ' ']) + pick(['3V3', '3v3', 'GND', 'SDA', '3V3 ', '3 V3', '$1N4', ''])))], l = nets.slice(1).map((_, k) => netShown({ nets }, k + 1)); if (new Set(l).size !== l.length || l.some(x => !x)) bad.push(nets.join('|')) }
  ok(!bad.length, `2000 zufällige Netzlisten: nie zwei gleiche Anzeigen${bad.length ? `, aber ${bad[0]}` : ''}`)
}

console.log('Getrennte Versorgung')
{
  const split = (d: string, net: string, as: string, refs: string[]) => { const a = demos.get(d)!, b = { ...a, schematic: undefined, judged: undefined, nets: a.nets.map(n => n.replace(/^\//, '')) }, i = b.nets.indexOf(net); return { ...b, nets: [...b.nets, as], footprints: b.footprints.map(f => refs.includes(f.ref) ? { ...f, pads: f.pads.map(p => p.net === i ? { ...p, net: b.nets.length } : p) } : f) } as Board }
  for (const [as, shown] of [['/3V3', '/3V3'], ['3v3', '3v3'], ['3V3 ', '3V3␣'], ['/Blatt2/3V3', 'Blatt2/3V3']]) {
    const b = split('co2-wolke', '3V3', as, ['U2', 'C10', 'R6', 'R7', 'C4', 'C6', 'C5', 'C3']), l = lines(b), w = twins(b)
    ok(l.some(t => t.includes(`an ${shown} `) || t.includes(`an ${shown}:`)) && l.some(t => / an 3V3[ :]/.test(t)) && w.length === 1 && w[0].severity === 'warn' && w[0].title.includes(shown) && /getrennte Netze, gewollt\?/.test(w[0].title), `„${as}" neben „3V3": ${w[0]?.title}`)
    const r = addFindings(b, [{ place: shown, cause: 'Diese Versorgung hängt an keinem Regler', proof: 'Fachwissen', state: 'Fehler' }]); ok(r.accepted.length === 1 && r.board.judged?.[0].lines?.[0].place?.includes(shown), `ein Fund an ${shown} landet am richtigen Netz`)
  }
  ok(twins(split('co2-wolke', 'GND', '/GND', ['U2'])).length === 1, 'auch bei Masse'); const sda = split('co2-wolke', 'SDA', '/SDA', ['U2']); ok(!twins(sda).length && lines(sda).some(t => t.includes('/SDA')), 'Signale: eindeutiger Name, aber keine eigene Meldung')
  const b = split('co2-wolke', 'GND', '/GND', ['U2']), r = b.footprints.find(f => /^R/.test(f.ref))!, nt: F = { ...r, ref: 'NT1', value: 'NetTie', props: {}, pads: r.pads.map((p, i) => ({ ...p, net: i ? b.nets.indexOf('GND') : b.nets.length - 1 })) }; ok(!twins({ ...b, footprints: [...b.footprints, nt] }).length, 'über eine Brücke bewusst verbunden: keine Meldung')
  ok([...demos.values()].every(x => !twins(x).length), `kein Fehlalarm auf ${demos.size} Beispielplatinen`)
}

console.log('Pole')
{
  const a = demos.get('sensorknoten')!, b = { ...a, schematic: undefined, judged: undefined }, r = b.footprints.find(f => /^R/.test(f.ref))!, v = b.nets.findIndex(n => /3V3$/.test(n)), sig = b.nets.findIndex(n => /SDA$/.test(n)), g = b.nets.findIndex(n => /GND$/.test(n))
  const text = (ref: string, value: string, lib: string, nets: [number, number]) => lines({ ...b, footprints: [...b.footprints, { ...r, ref, value, lib, props: {}, pads: r.pads.map((p, i) => ({ ...p, num: String(i + 1), net: nets[i] })) }] }).filter(l => new RegExp(`(?<![A-Z0-9])${ref}(?![0-9])`).test(l)).join('\n')
  const bad: string[] = []
  for (const [ref, value, lib] of [['C91', '1F 5.5V', 'CAP-TH_L10.0'], ['C91', '470uF', 'CAP-TH_L10.0'], ['C91', '1000uF', 'C_2917'], ['C91', '47uF', 'CAP-SMD_L3.5-W2.8-R-RD'], ['R91', 'SS34', 'D_SMA'], ['L91', 'LED rot', 'LED_0805'], ['R91', 'KT-0603R', 'LED0603-RD'], ['D91', '1N4148', 'SOD-123'], ['C91', '10uF', 'CP_Elec_5x5.4']]) for (const n of [[v, g], [sig, v]] as [number, number][]) {
    const x = text(ref, value, lib, n), y = text(ref, value, lib, [n[1], n[0]]); if (x === y) bad.push(`${ref} ${value}: verpolt sieht gleich aus`); if (!x.includes('Pol nicht angegeben') || !x.includes(lib)) bad.push(`${ref} ${value}: Bauform oder Hinweis fehlt: ${x.slice(0, 160)}`)
  }
  for (const [ref, value, lib] of [['C91', '100nF', 'C0603'], ['C91', '22uF', 'C_0805'], ['R91', '10k', 'R_0603'], ['L91', '10uH', 'IND-SMD_L4.0']]) if (/Pol nicht/.test(text(ref, value, lib, [v, sig]))) bad.push(`${ref} ${value}: hat keinen Pol`)
  ok(!bad.length, `Elko, Supercap, Diode und LED nennen Pins und Bauform, auch mit falschem Buchstaben; Keramik und Widerstand nicht${bad.length ? `:\n    ${bad.slice(0, 8).join('\n    ')}` : ''}`)
}

console.log('Beispielplatinen ohne lose Pins')
for (const [id, b] of demos) {
  const loose = b.footprints.filter(f => /^(R|C|D|L|LED|FB|F)\d/.test(f.ref) && new Set(f.pads.filter(isPin).map(p => p.num)).size === 2).flatMap(f => f.pads.filter(p => isPin(p) && !p.net).map(p => `${f.ref}.${p.num}`)); ok(!loose.length, `${id}: jeder Zweipoler ist an beiden Seiten verbunden${loose.length ? `, aber ${loose.join(', ')} offen` : ''}`)
}
console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
