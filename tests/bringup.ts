// Inbetriebnahme-Checkliste: Sollwerte aus Regler, Teiler und Netznamen, Versorgungsreihenfolge, Polungsliste vollständig,
// jeder Sollwert mit Herkunft, Stand im Projekt gespeichert, Markdown/HTML.
//   npx tsx tests/bringup.ts            Demo-Platine und eine Platine mit einstellbarem Regler
//   BOARDLAB_BRINGUP_DIR=<ordner>       dazu tcpwr.zip und ares.zip aus diesem Ordner (ohne Ordner übersprungen)
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { classify } from '../src/core/packages'
import { applyBringupState, bringupChecklist, passiveResistance, setStepStatus, type BringupChecklist } from '../src/core/bringup/checklist'
import { bringupHtml, bringupMarkdown } from '../src/core/bringup/report'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.01) => a !== undefined && Math.abs(a - b) <= tol
const steps = (c: BringupChecklist, sec?: string) => c.sections.filter(s => !sec || s.id === sec).flatMap(s => s.steps)

/** Grundregel: jeder Sollwert hat eine Herkunft; „nicht geschätzt" darf nicht auf Annahmen beruhen. */
function sourced(c: BringupChecklist, name: string) {
  const all = steps(c)
  const noSrc = all.filter(s => !s.expect || !s.expect.source || s.expect.source.trim().length < 4)
  ok(!noSrc.length, `${name}: jeder Schritt hat Soll und Herkunft (${all.length} Schritte)${noSrc.length ? ' – ohne: ' + noSrc.map(s => s.id).join(', ') : ''}`)
  const hidden = all.filter(s => s.expect && !s.expect.estimated && /Richtwert|geschätzt|angenommen|Faustregel/.test(s.expect.source))
  ok(!hidden.length, `${name}: Annahmen sind als geschätzt markiert${hidden.length ? ' – nicht markiert: ' + hidden.map(s => s.id).join(', ') : ''}`)
  const volts = steps(c, 'volt').filter(s => s.expect?.nom !== undefined)
  ok(volts.every(s => s.expect!.min !== undefined && s.expect!.max !== undefined && s.expect!.min! <= s.expect!.nom! && s.expect!.nom! <= s.expect!.max!), `${name}: jede Sollspannung mit Toleranzband um den Sollwert`)
  const r = c.rails.filter(x => x.v !== undefined)
  ok(r.every(x => x.source.length > 3), `${name}: jede Versorgung mit Herkunft`)
}

// ---------------------------------------------------------------- Demo-Platine
{
  const board = importKicadPcb(demoKicadPcb(), 'Demo')
  const c = bringupChecklist(board)
  console.log(`Demo: ${c.total} Schritte, Versorgung ${c.rails.map(r => `${r.net}=${r.v ?? '?'}`).join(', ')}`)
  const r12 = c.rails.find(r => r.net === '+12V'), r33 = c.rails.find(r => r.net === '+3V3'), vbus = c.rails.find(r => r.net === 'VBUS')
  ok(near(r12?.v, 12) && !!r12?.entry, '+12V ist Einspeisung mit 12 V')
  ok(near(r33?.v, 3.3) && r33?.via === 'U2' && r33?.from === '+12V' && /AMS1117/.test(r33.source), '+3V3 = 3,3 V aus Festspannungsregler U2 (AMS1117-3.3) an +12V')
  ok(near(r33?.min, 3.135, 1e-3) && near(r33?.max, 3.465, 1e-3) && /Richtwert/.test(r33!.source), '+3V3: ± 5 % als Richtwert gekennzeichnet')
  ok(near(r33?.sim, 3.3, 0.05), `+3V3 in der Simulation ≈ 3,3 V (${r33?.sim?.toFixed(3)})`)
  ok(near(vbus?.min, 4.75) && near(vbus?.max, 5.25) && vbus!.estimated === false && /USB 2\.0/.test(vbus!.source), 'VBUS: 4,75–5,25 V nach USB 2.0 Spec, nicht geschätzt')
  const order = steps(c, 'volt').map(s => s.id)
  ok(order.indexOf('volt:+12V') >= 0 && order.indexOf('volt:+12V') < order.indexOf('volt:+3V3'), 'Versorgungsreihenfolge: +12V vor +3V3')
  // Polungsliste: alle Dioden, LEDs, Elkos und Bausteine
  const want = board.footprints.filter(f => !f.dnp && /^(D|LED|U)\d/.test(f.ref) || (/^C\d/.test(f.ref) && /µF|uF/.test(f.value) && /CP_|Elec|Tantal/i.test(f.lib))).map(f => f.ref)
  const have = new Set(steps(c, 'visual').filter(s => s.id.startsWith('pol:')).map(s => s.id.slice(4)))
  const miss = want.filter(r => !have.has(r))
  ok(want.length >= 5 && !miss.length, `Polungsliste vollständig (${want.join(', ')})${miss.length ? ' – fehlt: ' + miss.join(', ') : ''}`)
  const led = steps(c, 'visual').find(s => s.id === 'pol:D1')
  ok(!!led && /GND/.test(led.expect!.text) && /Masse/.test(led.expect!.source), 'LED D1: Kathode an GND, Herkunft „Kathode liegt an Masse"')
  ok(steps(c, 'visual').some(s => s.id === 'bridge:U1'), 'U1 (LQFP, 0,5 mm) bekommt die Lötbrückenprüfung')
  // Labornetzteil
  const psu = c.supply.find(s => s.net === '+12V')
  ok(!!psu && near(psu.v, 12, 0.05) && (psu.amps ?? 0) > 0.005 && psu.limit! >= 2 * psu.amps! - 0.01 && psu.limit! >= 0.05, `Labornetzteil +12V: ${psu?.vText}, erwartet ${psu?.amps?.toFixed(4)} A, Begrenzung ${psu?.limit} A`)
  ok(!!psu && psu.derivation.some(d => /Simulation/.test(d)) && psu.derivation.some(d => /2 × erwarteter Strom/.test(d)), 'Herleitung der Strombegrenzung angezeigt')
  // Widerstandsmessung
  ok(steps(c, 'short').some(s => s.id === 'short:+3V3' && s.where.length > 0 && !!s.ref), 'Widerstand +3V3 gegen GND mit Messort und Bezug')
  // Messorte: Kondensatorpin
  const v33 = steps(c, 'volt').find(s => s.id === 'volt:+3V3')
  ok(!!v33 && v33.where.some(w => /^C\d+ Pin \d/.test(w.label)) && /GND/.test(v33.ref?.label ?? ''), `+3V3 an konkretem Pin gemessen (${v33?.where.map(w => w.label).join(', ')}; Bezug ${v33?.ref?.label})`)
  // Schnittstellen
  ok(steps(c, 'func').some(s => s.id === 'if:prog:swd'), 'SWD an SWDIO/SWCLK erkannt')
  ok(steps(c, 'func').some(s => s.id === 'if:J1:vbus' && s.expect!.min === 4.75), 'USB-C J1: VBUS-Schritt mit 4,75–5,25 V')
  ok(steps(c, 'func').some(s => s.id === 'if:btn:SW1'), 'Taster SW1 mit Pegelprüfung')
  sourced(c, 'Demo')

  // Stand speichern und wieder lesen
  let st = setStepStatus(undefined, 'volt:+3V3', 'ok', '3,29 V')
  st = setStepStatus(st, 'pol:D1', 'fail')
  const saved = loadProject(saveProject({ ...board, bringup: st }))
  const c2 = applyBringupState(c, saved.bringup)
  ok(c2.done === 2 && steps(c2).find(s => s.id === 'volt:+3V3')?.note === '3,29 V' && steps(c2).find(s => s.id === 'pol:D1')?.status === 'fail', 'Haken und Messwert werden im Projekt gespeichert')
  ok(setStepStatus(st, 'pol:D1', 'open').status['pol:D1'] === undefined, 'Haken lässt sich zurücknehmen')
  const md = bringupMarkdown(c2), html = bringupHtml(c2)
  ok(/^# Inbetriebnahme Demo/.test(md) && md.includes('- [x] +3V3') && md.includes('- [!] D1') && md.includes('Quelle:'), 'Markdown mit Kästchen und Quellen')
  ok(html.startsWith('<!DOCTYPE html>') && html.includes('@page') && html.includes('☑') && !/<script/i.test(html), 'Druckseite (A4, ohne Skripte)')
}

// ---------------------------------------------------------------- Einstellbarer Regler LM317 mit Teiler
{
  const nets = ['', 'GND', '+12V', 'VOUT', 'ADJ']
  const pad = (num: string, net: number, x: number, y: number): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], net })
  const fp = (ref: string, value: string, lib: string, x: number, y: number, pads: [string, number][]): Footprint => ({
    ref, value, lib, at: { x, y }, rot: 0, side: 'top', pads: pads.map(([n, net], i) => pad(n, net, x + i * 2.3, y)), graphics: [], localGraphics: [], texts: [], models: [], props: {},
    dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
  })
  const board: Board = {
    name: 'LM317-Test', source: 'kicad', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
    outline: [[{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }]], bbox: { minX: 0, minY: 0, maxX: 40, maxY: 30 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], warnings: [], nets,
    footprints: [
      fp('J1', 'Conn_01x02', 'Connector:Conn_01x02', 2, 5, [['1', 2], ['2', 1]]),
      fp('U1', 'LM317', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', 12, 5, [['1', 4], ['2', 3], ['3', 2]]),
      fp('R1', '240', 'Resistor_SMD:R_0603_1608Metric', 12, 12, [['1', 3], ['2', 4]]),
      fp('R2', '720', 'Resistor_SMD:R_0603_1608Metric', 12, 18, [['1', 4], ['2', 1]]),
      fp('C1', '10uF', 'Capacitor_SMD:C_0805_2012Metric', 22, 5, [['1', 3], ['2', 1]]),
      fp('C2', '10uF', 'Capacitor_SMD:C_0805_2012Metric', 4, 12, [['1', 2], ['2', 1]]),
      fp('TP1', 'TestPoint', 'TestPoint:TestPoint_Pad_D1.0mm', 30, 5, [['1', 3]])
    ]
  }
  const c = bringupChecklist(board, { pkgs: new Map(board.footprints.map(f => [f.ref, classify(f)])) })
  const out = c.rails.find(r => r.net === 'VOUT')
  const kMin = 1 + 720 * 0.99 / (240 * 1.01), kMax = 1 + 720 * 1.01 / (240 * 0.99)
  console.log(`LM317: VOUT ${out?.v} V (${out?.min?.toFixed(3)}–${out?.max?.toFixed(3)} V) aus ${out?.source}`)
  ok(near(out?.v, 5.0, 1e-6), 'VOUT = 1,25 V · (1 + 720/240) = 5,0 V aus dem Teiler am ADJ-Pin')
  ok(near(out?.min, 1.2 * kMin, 1e-6) && near(out?.max, 1.3 * kMax, 1e-6), 'Toleranz aus VREF 1,20–1,30 V (Datenblatt) und Widerständen ± 1 % (angenommen)')
  ok(!!out && /Spannungsteiler am Regler U1/.test(out.source) && /LM317 Datenblatt/.test(out.source) && /angenommen/.test(out.source) && out.estimated, 'Herkunft: Teiler am Regler, Datenblatt, Annahme gekennzeichnet')
  ok(out?.from === '+12V' && out?.via === 'U1', 'VOUT wird aus +12V über U1 versorgt')
  const v = steps(c, 'volt').find(s => s.id === 'volt:VOUT')
  ok(!!v && v.where[0]?.label === 'TP1', `Messort: Prüfpunkt TP1 vor Kondensatorpin (${v?.where.map(w => w.label).join(', ')})`)
  const order = steps(c, 'volt').map(s => s.id)
  ok(order.indexOf('volt:+12V') < order.indexOf('volt:VOUT'), 'Reihenfolge: +12V vor VOUT')
  const rOut = passiveResistance(board, 3, n => n === 1)
  ok(near(rOut, 960, 1e-6), `Widerstand VOUT–GND über R1+R2 = 960 Ω (${rOut})`)
  ok(steps(c, 'short').find(s => s.id === 'short:VOUT')?.expect?.max === rOut, 'Widerstandsmessung nennt den berechneten Höchstwert')
  ok(steps(c, 'visual').some(s => s.id === 'pol:U1'), 'Regler U1 in der Pin-1-Prüfung')
  sourced(c, 'LM317')
}

// ---------------------------------------------------------------- Aufwärtswandler TPS61088 und Umschalter TPS2121 (Mini-Platine ohne Projektdatei)
{
  const mini = (in1: string) => {
    const nets = ['', 'GND', 'VBUS_5V', in1, 'V_MUX', 'SW', 'VOUT_RAW', 'FB', '5V2_BOOST', 'PR1', 'BAT_RAW']
    const N = (n: string) => nets.indexOf(n)
    const pad = (num: string, net: number, x: number, y: number): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu'], net })
    // pads: [Pad-Nr, Netzname]; Lage nur zur Unterscheidung
    const fp = (ref: string, value: string, lib: string, x: number, y: number, pads: [string, string][]): Footprint => ({
      ref, value, lib, at: { x, y }, rot: 0, side: 'top', pads: pads.map(([n, net], i) => pad(n, N(net), x + (i % 6) * 1.2, y + Math.floor(i / 6) * 1.2)), graphics: [], localGraphics: [], texts: [], models: [], props: {},
      dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false
    })
    const R = 'Resistor_SMD:R_0603_1608Metric', C = 'Capacitor_SMD:C_0805_2012Metric'
    const board: Board = {
      name: 'Boost-Mux-Test', source: 'kicad', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 },
      outline: [[{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }]], bbox: { minX: 0, minY: 0, maxX: 60, maxY: 40 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], warnings: [], nets,
      footprints: [
        // Umschalter: OUT an zwei Pins, IN1 über P-MOSFET (Verpolschutz) von außen, IN2 = USB, PR1 mit Teiler, Rest Masse
        fp('U2', 'TPS2121RUXR', 'VQFN-HR-12_L2.5-W2.0-P0.50-BL', 5, 5, [['1', 'V_MUX'], ['8', 'V_MUX'], ['2', in1], ['7', 'VBUS_5V'], ['3', 'PR1'], ['4', 'GND'], ['5', 'GND'], ['9', 'GND']]),
        fp('Q1', 'AO3401A', 'Package_TO_SOT_SMD:SOT-23', 5, 15, [['1', 'GND'], ['2', in1], ['3', 'BAT_RAW']]),
        fp('R3', '10k', R, 5, 20, [['1', 'PR1'], ['2', 'GND']]), fp('R4', '10k', R, 5, 24, [['1', 'VBUS_5V'], ['2', 'PR1']]),
        // Boost: Drossel von V_MUX an SW, Ausgang über 0 Ω an 5V2_BOOST, Teiler 100 k / 30 k an FB
        fp('U7', 'TPS61088RHLR', 'VQFN-20_L4.6-W3.6-P0.50-BL', 25, 5, [['17', 'FB'], ['4', 'SW'], ['5', 'SW'], ['9', 'V_MUX'], ['14', 'VOUT_RAW'], ['15', 'VOUT_RAW'], ['20', 'GND']]),
        fp('L2', '1uH', 'Inductor_SMD:L_Bourns_SRP7028A', 25, 15, [['1', 'SW'], ['2', 'V_MUX']]),
        fp('R20', '100k', R, 35, 15, [['1', 'FB'], ['2', 'VOUT_RAW']]), fp('R21', '30k', R, 35, 20, [['1', 'FB'], ['2', 'GND']]),
        fp('R42', '0R', 'Resistor_SMD:R_0805_2012Metric', 35, 25, [['1', 'VOUT_RAW'], ['2', '5V2_BOOST']]),
        fp('C2', '22uF', C, 45, 15, [['1', 'VOUT_RAW'], ['2', 'GND']]), fp('C5', '100nF', R, 45, 25, [['1', '5V2_BOOST'], ['2', 'GND']]),
        fp('C14', '10uF', C, 15, 15, [['1', 'V_MUX'], ['2', 'GND']]),
        fp('TP1', 'TestPoint', 'TestPoint:TestPoint_Pad_D1.0mm', 50, 25, [['1', '5V2_BOOST']])
      ]
    }
    return board
  }
  const board = mini('BAT_IN')
  const c = bringupChecklist(board, { pkgs: new Map(board.footprints.map(f => [f.ref, classify(f)])), simulate: false })
  const rail = (n: string) => c.rails.find(r => r.net === n)
  const boost = rail('5V2_BOOST'), mux = rail('V_MUX')
  const want = 1.204 * (1 + 100 / 30)
  console.log(`Boost-Mux: 5V2_BOOST ${boost?.v?.toFixed(3)} V (${boost?.min?.toFixed(3)}–${boost?.max?.toFixed(3)}), V_MUX ${mux?.v?.toFixed(3)} V`)
  ok(near(boost?.v, want, 1e-6) && boost?.via === 'R42' && boost?.from === 'VOUT_RAW', `TPS61088: 5V2_BOOST = 1,204 V · (1 + 100k/30k) = ${want.toFixed(3)} V aus dem Teiler am FB-Pin, über die 0-Ω-Brücke R42`)
  ok(!!boost && /Spannungsteiler am Regler U7/.test(boost.source) && /TPS61088 Datenblatt \(TI\): VREF typ\. 1,204 V/.test(boost.source) && /Richtwert/.test(boost.source) && boost.estimated, 'Herkunft: Teiler, Datenblatt (typ. Wert), Toleranz als Richtwert, geschätzt')
  const outRail = rail('VOUT_RAW')
  ok(near(outRail?.v, want, 1e-6) && outRail?.via === 'U7' && outRail?.from === 'V_MUX', 'Ausgang des Wandlers: Eingang ist V_MUX (Aufwärtswandler: Eingang unter dem Ausgang, Schaltknoten SW zählt nicht)')
  ok(near(mux?.v, 5 - 0.05, 1e-9) && mux?.via === 'U2' && mux?.from === 'VBUS_5V', 'TPS2121: V_MUX = 5,0 V (VBUS_5V) − 0,05 V Abfall = 4,95 V; der andere Eingang ist unbekannt')
  ok(!!mux && /Funktionsbeschreibung, Abfall geschätzt/.test(mux.source) && /BAT_IN ohne bekannte Spannung/.test(mux.source) && mux.estimated && mux.min !== undefined && mux.max !== undefined && mux.min < mux.v! && mux.v! < mux.max, 'Herkunft: Funktionsbeschreibung, Abfall geschätzt, unbekannter Eingang genannt, Band als Richtwert')
  const order = c.rails.map(r => r.net)
  ok(order.indexOf('VBUS_5V') < order.indexOf('V_MUX') && order.indexOf('V_MUX') < order.indexOf('VOUT_RAW') && order.indexOf('VOUT_RAW') < order.indexOf('5V2_BOOST'), `Versorgungsreihenfolge: VBUS_5V → V_MUX → VOUT_RAW → 5V2_BOOST (${order.join(' → ')})`)
  ok(!c.rails.some(r => r.net === 'PR1' || r.net === 'SW' || r.net === 'FB'), 'Steuer- und Schaltknoten (PR1, SW, FB) sind keine Versorgung')
  const v = steps(c, 'volt').find(s => s.id === 'volt:5V2_BOOST')
  ok(!!v && near(v.expect?.nom, want, 1e-6) && v.where[0]?.label === 'TP1', `Schritt „5V2_BOOST messen" mit Soll ${v?.expect?.text} an ${v?.where.map(w => w.label).join(', ')}`)
  sourced(c, 'Boost-Mux')
  // höhere Eingangsspannung gewinnt (IN1 = benannte 12-V-Schiene)
  const b12 = mini('+12V'), c12 = bringupChecklist(b12, { pkgs: new Map(b12.footprints.map(f => [f.ref, classify(f)])), simulate: false })
  const m12 = c12.rails.find(r => r.net === 'V_MUX')
  ok(near(m12?.v, 12 - 0.05, 1e-9) && m12?.from === '+12V' && !/ohne bekannte Spannung/.test(m12!.source), `beide Eingänge bekannt: V_MUX = max(12 V, 5 V) − 0,05 V = ${m12?.v?.toFixed(2)} V`)
  // Boost mit höherem Ausgang als Name: Widerspruch wird gemeldet
  const nameOff = mini('BAT_IN'); const idx = nameOff.nets.indexOf('5V2_BOOST'); nameOff.nets[idx] = '3V3_BOOST'
  const cn = bringupChecklist(nameOff, { pkgs: new Map(nameOff.footprints.map(f => [f.ref, classify(f)])), simulate: false })
  ok(cn.notes.some(n => /3V3_BOOST/.test(n) && /Teiler/.test(n)) && near(cn.rails.find(r => r.net === '3V3_BOOST')?.v, want, 1e-6), 'Netzname 3V3 gegen Teiler 5,22 V: Wert aus dem Regler, Widerspruch als Hinweis')
}

// ---------------------------------------------------------------- Eigene Projekte (optional)
{
  const dir = process.env.BOARDLAB_BRINGUP_DIR ?? ''
  const file = (n: string) => dir && existsSync(join(dir, n)) ? join(dir, n) : ''
  const load = (f: string) => importBoard(f.split(/[\\/]/).pop()!, new Uint8Array(readFileSync(f)))
  const show = (c: BringupChecklist) => {
    for (const r of c.rails) console.log(`    ${String(r.depth).padStart(2)} ${r.net.padEnd(12)} ${r.v !== undefined ? r.v.toFixed(3) + ' V' : '?'.padEnd(7)} ${r.min !== undefined ? `${r.min.toFixed(3)}–${r.max!.toFixed(3)}` : ''} ${r.entry ? '[Einspeisung]' : r.from ? `← ${r.from} über ${r.via}` : ''} · ${r.source.slice(0, 110)}`)
    for (const s of c.supply) console.log(`    Netzteil ${s.net}: ${s.vText}, erwartet ${s.amps !== undefined ? (s.amps * 1000).toFixed(1) + ' mA' : '?'}, Begrenzung ${s.limit !== undefined ? (s.limit * 1000).toFixed(0) + ' mA' : '?'}`)
    console.log(`    ${c.sections.map(s => `${s.title.split(' ')[0]} ${s.steps.length}`).join(' · ')}`)
  }
  const tc = file('tcpwr.zip')
  if (!tc) console.log('tcpwr.zip nicht gefunden – übersprungen (BOARDLAB_BRINGUP_DIR setzen)')
  else {
    const c = bringupChecklist(load(tc))
    console.log('tcpwr:'); show(c)
    const r5 = c.rails.find(r => r.net === '+5V'), r33 = c.rails.find(r => r.net === '+3V3')
    ok(near(r5?.v, 0.8 * (1 + 52.3 / 10), 1e-3) && r5?.via === 'U6' && /TPS54360/.test(r5!.source), `tcpwr: +5V aus dem Teiler an U6 (TPS54360) = ${r5?.v?.toFixed(3)} V`)
    ok(near(r33?.v, 0.6 * (1 + 453 / 100), 1e-3) && r33?.via === 'U7' && r33?.from === '+5V', `tcpwr: +3V3 aus dem Teiler an U7 (TLV62569) = ${r33?.v?.toFixed(3)} V, aus +5V`)
    const order = c.rails.map(r => r.net)
    ok(order.indexOf('KL30') < order.indexOf('V_IN_LOGIK') && order.indexOf('V_IN_LOGIK') < order.indexOf('+5V') && order.indexOf('+5V') < order.indexOf('+3V3'), 'tcpwr: Reihenfolge KL30 → V_IN_LOGIK → +5V → +3V3')
    ok(!c.rails.some(r => r.net === 'KL15_K'), 'tcpwr: Teiler am EN-Pin gilt nicht als Ausgang')
    sourced(c, 'tcpwr')
  }
  const ar = file('ares.zip')
  if (!ar) console.log('ares.zip nicht gefunden – übersprungen (BOARDLAB_BRINGUP_DIR setzen)')
  else {
    const c = bringupChecklist(load(ar))
    console.log('ares:'); show(c)
    const usb = c.rails.find(r => r.entry && /USB 2\.0/.test(r.source))
    ok(!!usb && near(usb.min, 4.75) && near(usb.max, 5.25), `ares: USB-Einspeisung ${usb?.net} mit 4,75–5,25 V`)
    const u6 = c.rails.find(r => r.via === 'U6')
    ok(near(u6?.v, 0.6 * (1 + 100 / 22), 1e-3), `ares: Ausgang U6 (TLV62568) = ${u6?.v?.toFixed(3)} V aus R22/R23`)
    const b5 = c.rails.find(r => r.net === '5V2_BOOST'), vm = c.rails.find(r => r.net === 'V_MUX')
    ok(near(b5?.v, 1.204 * (1 + 100 / 30), 1e-3) && b5?.via === 'R42' && /TPS61088/.test(b5!.source), `ares: 5V2_BOOST = ${b5?.v?.toFixed(3)} V aus dem Teiler R20/R21 am TPS61088 (U7), nicht nur aus dem Netznamen`)
    ok(near(vm?.v, 4.95, 1e-6) && vm?.via === 'U2' && /Funktionsbeschreibung, Abfall geschätzt/.test(vm!.source), `ares: V_MUX = ${vm?.v?.toFixed(3)} V (höhere Eingangsspannung des TPS2121 U2 minus Abfall)`)
    ok(!steps(c).some(s => /\bJ2\b/.test(s.text) && !s.id.startsWith('dnp')), 'ares: nicht bestückte Stecker (J2) erscheinen nur in der DNP-Liste')
    ok(steps(c, 'func').filter(s => /^if:J1:cc/.test(s.id)).length === 2, 'ares: CC1 und CC2 mit Rd-Messung')
    sourced(c, 'ares')
  }
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
