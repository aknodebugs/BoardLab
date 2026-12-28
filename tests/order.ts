// Bestellampel prüfen:  npx tsx tests/order.ts [Platinen ...]
import { readFileSync, existsSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { assemblyKind, openPoints, orderCheck, pinOne, type PartInfo } from '../src/core/export/order'
import { fabBlockerList } from '../src/core/export/gerber'
import { jlcCplCsv, cplCorrection } from '../src/core/export/jlc'
import { bomLines, numberConflicts } from '../src/core/export/jlc'
import type { Board } from '../src/core/model'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { setLayerCount } from '../src/core/edit/layers'
import { rulesOf } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { dfmReport } from '../src/core/dfm/findings'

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
ok(cplCorrection(demo, u1).deg !== 0 && cplCorrection(demo, u1).sure && r.items.some(i => /Drehung/.test(i.title) && i.refs?.includes('U1')), 'Gehäuse mit abweichender JLC-Nulllage werden genannt')
ok(pinOne(u1)?.num === '1', 'Pin 1 für die Vorschau')
{ // ein Teil dicht neben dem anderen: Die Warnung der Fertigungsprüfung zählt im Bereich „Regeln" mit
  const tight = structuredClone(demo), a = tight.footprints.find(f => f.ref === 'R2')!, twin = structuredClone(a); twin.ref = 'R99'; for (const p of [twin, ...twin.pads]) p.at.y += 1.7; tight.footprints.push(twin)
  const o = orderCheck(tight), d = runDrc(tight), n = dfmReport(tight, d).warnings.length, area = o.areas.find(x => x.id === 'rules')!
  ok(n > 0 && area.notes === d.warnings + n && area.level !== 'ok', `Anmerkungen im Bereich „Regeln": ${area.notes} = ${d.warnings} der Regelprüfung + ${n} der Fertigungsprüfung`)
}
{
  const cplRowOf = (b: typeof demo, ref: string) => jlcCplCsv(b).split('\r\n').find(l => l.startsWith(ref + ','))!.split(',')
  const base = ((u1.rot % 360) + 360) % 360
  const corr = cplCorrection(demo, u1).deg
  ok(+cplRowOf(demo, 'U1')[5] === (base + corr) % 360, `CPL: U1 (${u1.lib.split(':').pop()}) mit Tabellenkorrektur +${corr}° → ${cplRowOf(demo, 'U1')[5]}°`)
  const r0 = demo.footprints.find(f => f.ref === 'R2')!
  ok(+cplRowOf(demo, 'R2')[5] === ((r0.rot % 360) + 360) % 360, 'CPL: Widerstand bleibt ohne Korrektur')
  const own = { ...demo, cplRot: { [u1.lib.split(':').pop()!]: 90 } }
  ok(+cplRowOf(own, 'U1')[5] === (base + 90) % 360 && cplCorrection(own, u1).from === 'eigene' && cplCorrection(own, u1).sure, 'eigene Korrektur ersetzt den Tabellenwert')
  // Die Lage der Pads zählt, nicht das Programm: dasselbe Pad-Bild aus Altium ergibt dieselbe Drehung
  const alt = { ...demo, source: 'altium' as const }
  ok(+cplRowOf(alt, 'U1')[5] === (base + corr) % 360, 'gleiche Pads aus Altium: gleiche Drehung')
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
  const clean = (r: ReturnType<typeof orderCheck>) => r.items.every(i => i.level === 'ok' || i.id === 'unchecked'), areaOf = (r: ReturnType<typeof orderCheck>, id: string) => r.areas.find(a => a.id === id)
  ok(g.level === 'warn' && g.assembled === 2 && clean(g) && areaOf(g, 'connections')?.state === 'pass' && areaOf(g, 'connections')?.checked === 2 && ['files', 'stock', 'fit', 'current'].every(a => areaOf(g, a)?.state === 'unknown'), 'saubere Platine: kein Mangel, aber Dateien, Bestand und Strom sind nicht geprüft – nicht grün')
  const half = orderCheck(importBoard('halb.kicad_pcb', new TextEncoder().encode(pcb('C25804', ''))))
  ok(half.level === 'stop' && half.items.some(i => i.level === 'stop' && /ohne LCSC/.test(i.title) && i.refs?.join() === 'R2') && half.scopes.assembly === 'stop' && half.scopes.board === 'warn' && areaOf(half, 'numbers')?.state === 'fail', 'fehlende Nummer: Sperre für die Bestückung mit Bezeichner, nicht für die Platine')
  const odd = orderCheck(importBoard('halb.kicad_pcb', new TextEncoder().encode(pcb('C25804', '0603WAF1002T5E'))))
  ok(odd.items.some(i => i.id === 'no-lcsc' && /R2 „0603WAF1002T5E"/.test(i.detail)), 'Herstellernummer im LCSC-Feld wird als falsche Nummer genannt')
  const part = (stock: number, jlc: PartInfo['jlc']): PartInfo => ({ stock, jlc, price: 0.01, prices: [{ qty: 1, price: 0.01 }, { qty: 10, price: 0.005 }], currency: 'USD', descr: '±1% 100mW 10kΩ 0603 Chip Resistor', pkg: '0603', category: 'Chip Resistor - Surface Mount', cycle: 'normal' })
  const c1 = orderCheck(good, { C25804: part(5000, 'basic') }, 5)
  ok(clean(c1) && areaOf(c1, 'stock')?.state === 'pass' && areaOf(c1, 'fit')?.state === 'pass' && !!c1.cost && Math.abs(c1.cost.parts - 10 * 0.005) < 1e-9 && c1.cost.extended === 0, `Kosten aus der Preisstaffel (${c1.cost?.parts.toFixed(3)} USD für 10 Stück)`)
  const free = orderCheck(good, { C25804: { ...part(5000, 'basic'), price: 0, prices: [] } }, 5)
  ok(free.cost?.parts === 0 && free.cost.unknown === 1 && areaOf(free, 'stock')?.state === 'pass', 'Teil ohne Preis zählt als „Preis unbekannt", nicht als kostenlos; der Bestand gilt trotzdem')
  const euro = orderCheck(good, { C25804: { ...part(5000, 'extended'), currency: '€' } }, 5), dollar = orderCheck(good, { C25804: { ...part(5000, 'basic'), currency: '$' } }, 5)
  ok(euro.cost?.parts === 0 && euro.cost.unknown === 1 && euro.cost.currency === 'USD' && Math.abs(dollar.cost!.parts - 0.05) < 1e-9, 'Preis in Euro wird nicht zu Dollar addiert, sondern gilt als unbekannt')
  // Sperren tragen eine Kennung: Der Bereich hängt nicht am Wortlaut
  const noRim = { ...good, outline: [] }, guessed = { ...good, warnings: ['Kein Umriss gefunden, angenommen ist ein Rechteck um alle Bauteile.'] }, unfilled = { ...good, zones: [{ layer: 'F.Cu', net: 1, polys: [[{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }]], filled: false }] }
  const why = (b: typeof good) => fabBlockerList(b).map(x => x.id).join(), at = (b: typeof good) => orderCheck(b).items.filter(i => i.title === 'Fertigungsdaten gesperrt').map(i => i.area).join()
  ok(why(noRim) === 'outline-missing' && at(noRim) === 'outline' && why(guessed) === 'outline-guessed' && at(guessed) === 'outline' && why(unfilled) === 'unfilled' && at(unfilled) === 'data', 'Sperren nach Kennung den Bereichen Umriss und Fertigungsdaten zugeordnet')
  const f = { severity: 'info', category: 'Schaltung', title: 'Beschaltung: 7 Punkte nicht geprüft', detail: '' } as const
  ok(openPoints([{ ...f, points: 3 }, f]) === 4 && openPoints([]) === 0, 'offene Punkte aus dem Feld, nicht aus der Überschrift gezählt')
  const c2 = orderCheck(good, { C25804: part(0, 'basic') }, 5)
  ok(c2.level === 'stop' && c2.items.some(i => /nicht lieferbar/.test(i.title)), 'kein Bestand: rot')
  const c3 = orderCheck(good, { C25804: part(4, 'extended') }, 5)
  ok(c3.level === 'warn' && c3.items.some(i => /Bestand reicht nicht/.test(i.title)) && c3.cost?.extendedFee === 3 && c3.items.some(i => /Extended/.test(i.title)), 'knapper Bestand und Extended-Pauschale')
  ok(orderCheck(good, { C25804: null }).items.some(i => i.level === 'stop' && /nicht gefunden/.test(i.title)), 'unbekannte Nummer sperrt')
  const mute = orderCheck(good, {})
  ok(mute.items.some(i => /ohne Antwort/.test(i.title) && /C25804/.test(i.detail)) && areaOf(mute, 'stock')?.state === 'unknown' && areaOf(mute, 'fit')?.unchecked === 2, 'Abfrage ohne Antwort: Nummer genannt, Bestand und Abgleich nicht geprüft')
  // alles geprüft: erst dann grün
  const named: Board = { ...good, rules: { ...rulesOf(good), netCurrent: { A: 0.001, B: 0.001 } } }
  const files = { checks: [{ area: 'Kupfer oben', state: 'ok' as const, count: 1, text: '' }] }
  const full = orderCheck(named, { C25804: part(5000, 'basic') }, 5, { files })
  ok(areaOf(full, 'current')?.state === 'pass' && areaOf(full, 'files')?.state === 'pass' && (areaOf(full, 'review')?.state === 'pass' ? full.level === 'ok' : full.level === 'warn' && full.areas.filter(a => a.state === 'unknown').map(a => a.id).join() === 'review'), `Strom, Dateien und Teile geprüft: offen bleibt höchstens die Entwurfsprüfung (${full.areas.map(a => `${a.id} ${a.state}`).join(', ')})`)
  ok(areaOf(orderCheck(good, undefined, 5, { files: { ...files, stale: true } }), 'files')?.state === 'unknown', 'veraltete Dateiprüfung zählt nicht')
  const wrong = orderCheck(good, undefined, 5, { files: { checks: [{ area: 'Kupfer unten', state: 'fail', count: 2, text: 'zwei Flächen fehlen' }] } })
  ok(wrong.items.some(i => i.level === 'stop' && i.id === 'files-differ' && /zwei Flächen fehlen/.test(i.detail)) && areaOf(wrong, 'files')?.state === 'fail', 'Dateien passen nicht zur Platine: rot')
  const bareBoard = orderCheck(importBoard('halb.kicad_pcb', new TextEncoder().encode(pcb('C25804', ''))), undefined, 5, { assembly: false })
  ok(!bareBoard.items.some(i => i.level === 'stop') && !bareBoard.areas.some(a => a.scope === 'assembly') && !bareBoard.scopes.assembly && bareBoard.assembled === 0, 'nur die blanke Platine: fehlende Nummer sperrt nicht')
  ok(bomLines(good).length === 1, 'Stückliste fasst zusammen')
  // verschieden geschrieben ist es dieselbe Position; nur ein anderer Wert unter derselben Nummer bleibt eigene Zeile und wird gemeldet
  const as = (value: string): Board => ({ ...good, footprints: good.footprints.map(f => f.ref === 'R2' ? { ...f, value } : f) })
  ok(bomLines(as('10 kΩ')).length === 1 && !orderCheck(as('10 kΩ')).items.some(i => i.id === 'number-conflict'), 'Schreibweise des Werts teilt die Position nicht')
  // dieselbe Nummer in zwei Positionen: das Lager muss für beide zusammen reichen
  const two = as('4k7')
  ok(orderCheck(two).items.some(i => i.id === 'number-conflict' && i.level === 'warn' && /C25804: .*10k \(R1\).*4k7 \(R2\)/.test(i.detail)), 'eine Nummer mit zwei Werten: gelb, mit beiden Bauteilen')
  // Widerstand und Kondensator mit derselben Nummer: Eine davon ist falsch. Die 0-Ω-Brücke auf einem Spulenplatz ist keine Verwechslung
  const clash = (...p: [string, string][]) => numberConflicts(p.map(([ref, value]) => ({ value, refs: [ref], footprint: 'x', lcsc: 'C25804' }))).length
  ok(clash(['R1', '10k'], ['C1', '100nF']) === 1 && clash(['C1', '100nF'], ['R1', '10k']) === 1 && clash(['L1', '0R'], ['R3', '0R']) === 0 && clash(['R1', '10k'], ['R2', '10k']) === 0 && clash(['R1', '10k'], ['J1', 'x']) === 0, 'eine Nummer an Widerstand und Kondensator: gemeldet')
  const c4 = orderCheck(two, { C25804: part(6, 'extended') }, 5)
  ok(bomLines(two).length === 2 && c4.items.some(i => i.id === 'stock-short' && /6 von 10/.test(i.detail)) && c4.cost?.extended === 1 && c4.cost.extendedFee === 3, `Bestand über alle Positionen summiert, Rüstpauschale nur einmal (${c4.items.find(i => i.id === 'stock-short')?.detail ?? 'keine Meldung'})`)
  ok(orderCheck(two, { C25804: part(10, 'basic') }, 5).items.every(i => i.id !== 'stock-short'), 'genau 10 Stück reichen für 2 × 5')
  // Lebenszyklus und Abgleich mit dem Katalog
  const eol = orderCheck(good, { C25804: { ...part(5000, 'basic'), cycle: 'stop_product' } }, 5)
  ok(eol.level === 'warn' && eol.items.some(i => i.id === 'part-lifecycle' && /abgekündigt/.test(i.detail)), 'abgekündigtes Teil: gelb')
  const bad = orderCheck(good, { C25804: { ...part(5000, 'basic'), descr: '±1% 100mW 1kΩ 0402 Chip Resistor', pkg: '0402' } }, 5)
  ok(bad.level === 'stop' && bad.items.some(i => i.id === 'part-value' && i.refs?.length === 2) && bad.items.some(i => i.id === 'part-package'), 'falscher Wert und falsche Baugröße hinter der Nummer: rot')
  ok(c1.items.some(i => i.level === 'ok' && i.title === 'Bestellte Teile'), 'passende Teile werden als geprüft genannt')
  const bare: PartInfo = { stock: 5000, price: 0.01, prices: [], jlc: 'basic' }
  ok(orderCheck(good, { C25804: bare }, 5).items.some(i => i.level === 'info' && /nicht gegen den Katalog abgeglichen/.test(i.title)) && !orderCheck(good, { C25804: bare }, 5).items.some(i => i.title === 'Bestellte Teile'), 'ohne Katalogangaben: „nicht abgeglichen", nicht „ok"')
}

console.log('Sperren: Entwurfsprüfung, Verbindungen, Sacklöcher, Strom')
{
  const areaOf = (b: Board, id: string) => orderCheck(b).areas.find(a => a.id === id)
  const fp = (ref: string, lib: string, value: string, x: number, a: string, b: string, y = 10) => `(footprint "${lib}" (layer "F.Cu") (at ${x} ${y}) (property "Reference" "${ref}") (property "Value" "${value}") (property "LCSC" "C25804") (attr smd)
    (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Paste" "F.Mask") (net ${a})) (pad "2" smd rect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu" "F.Paste" "F.Mask") (net ${b})))`
  const make = (body: string, cu = '(0 "F.Cu" signal) (31 "B.Cu" signal)') => importBoard('t.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers ${cu} (44 "Edge.Cuts" user))
    (net 0 "") (net 1 "GND") (net 2 "+5V") (net 3 "SIG") ${body}
    (gr_rect (start 0 0) (end 40 20) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`))
  // LED ohne Vorwiderstand an 5 V: bisher nur in der Entwurfsprüfung ein Fehler
  const led = orderCheck(make(fp('D1', 'LED_SMD:LED_0603_1608Metric', 'rot', 10, '1 "GND"', '2 "+5V"') + fp('C1', 'Capacitor_SMD:C_0603_1608Metric', '100n', 20, '1 "GND"', '2 "+5V"')))
  ok(led.items.some(i => i.level === 'stop' && i.id === 'review-led-resistor' && i.refs?.includes('D1')) && led.areas.find(a => a.id === 'review')?.state === 'fail', 'Fehler der Entwurfsprüfung (LED ohne Vorwiderstand) sperrt')
  // offene Verbindungen stehen für sich
  const open = led.items.find(i => i.level === 'stop' && /^Regelprüfung: 2 offene Verbindungen$/.test(i.title))
  ok(!!open && led.areas.find(a => a.id === 'connections')?.state === 'fail', `offene Verbindungen als eigene Sperre (${open?.title ?? 'fehlt'})`)
  ok(led.areas.find(a => a.id === 'current')?.state === 'unknown' && /GND.*kein Strom/.test(led.areas.find(a => a.id === 'current')!.text) && !led.items.some(i => i.title === 'Strom je Leiterbahn'), 'Versorgungsnetze ohne Strom: nicht geprüft, kein Satz „alle Leiterbahnen breit genug"')
  // ohne Umriss nie bestanden
  const gap: Board = { ...make(''), outline: [], outlineOpen: true } as Board
  ok(areaOf(gap, 'outline')?.state === 'fail', 'fehlender Umriss: gesperrt')
  // ohne Netze lassen sich Verbindungen nicht prüfen
  const no = make(''); const blank: Board = { ...no, nets: [''], tracks: [{ a: { x: 5, y: 5 }, b: { x: 15, y: 5 }, w: 0.3, layer: 'F.Cu', net: 0 }] }
  ok(areaOf(blank, 'connections')?.state === 'unknown' && /keine Netze/.test(areaOf(blank, 'connections')!.text), 'Platine ohne Netze: Verbindungen nicht geprüft statt in Ordnung')
  // Sacklöcher: gebohrt mit 0,3 mm gibt es bei JLCPCB nicht, gelasert mit 0,1 mm nur im HDI-Auftrag
  const four = '(0 "F.Cu" signal) (1 "In1.Cu" signal) (2 "In2.Cu" signal) (31 "B.Cu" signal)', via = (drill: number, d: number, span: [string, string]): Board => { const b = make('', four); return { ...b, vias: [{ at: { x: 10, y: 10 }, d, drill, net: 1, span }] } }
  const mech = orderCheck(via(0.3, 0.6, ['F.Cu', 'In1.Cu'])), laser = orderCheck(via(0.1, 0.3, ['F.Cu', 'In1.Cu'])), buried = orderCheck(via(0.2, 0.45, ['In1.Cu', 'In2.Cu']))
  ok(mech.items.some(i => i.level === 'stop' && i.id === 'blind-vias') && mech.areas.find(a => a.id === 'vias')?.state === 'fail', 'Sackloch 0,3 mm: gesperrt')
  ok([laser, buried].every(r => r.items.some(i => i.level === 'warn' && i.id === 'hdi-vias') && !r.items.some(i => i.id === 'blind-vias') && r.areas.find(a => a.id === 'vias')?.state === 'unknown'), 'Sackloch 0,1 mm und verdecktes Via 0,2 mm: nur als HDI-Auftrag, nicht geprüft')
  ok(!orderCheck(make('')).areas.some(a => a.id === 'vias'), 'ohne Sacklöcher kein eigener Bereich')
  ok(orderCheck({ ...make('', four), bbox: { minX: 0, minY: 0, maxX: 60, maxY: 20 } }).items.some(i => /50 × 50 mm/.test(i.detail)) && !orderCheck({ ...make(''), bbox: { minX: 0, minY: 0, maxX: 60, maxY: 20 } }).items.some(i => /^Format/.test(i.title)), 'Kleinformat-Preis: 4 Lagen bis 50 mm, 2 Lagen bis 100 mm')
  // gleiche Bezeichner nur dort ein Mangel, wo sie in einer Liste stehen
  const twin = (extra: string) => orderCheck(make(['8', '14'].map(x => fp('TP', 'X:Marke', '', +x, '1 "GND"', '1 "GND"').replace('(attr smd)', `(attr smd${extra})`)).join(' '))).items.some(i => /doppelt/.test(i.title))
  ok(twin('') && !twin(' exclude_from_pos_files exclude_from_bom'), 'doppelter Bezeichner: Sperre nur für Teile in Stückliste oder Bestückungsliste')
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
