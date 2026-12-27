// Aufdruck an Anschlüssen: steht am richtigen Pad oder gar nicht; Taster nach ihrer Aufgabe, Titel aus dem Wunsch, Größenangabe vor und nach dem Bau
import { bomLines } from '../src/core/export/jlc'
import { finishBoard, pinText } from '../src/core/design/finish'
import { buttonWords, misread } from '../src/core/design/labels'
import { planDesign, sizeNote } from '../src/core/design/plan'
import { parseRequirements } from '../src/core/design/requirements'
import { arrangePowerStage, findPowerStage } from '../src/core/design/powerStage'
import { footprintBox } from '../src/core/edit/edit'
import type { Board, Pad } from '../src/core/model'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const wrong = (b: Board) => misread(b, n => pinText(b, n)), done = (m: Mini) => finishBoard(m.board, { date: '2026-01-01' }).board, has = (b: Board, t: string) => b.texts.some(x => x.auto && x.text === t)
{
  // Programmierstecker 2 × 3 am linken Rand: Nur die rechte Reihe hat Platz daneben
  const m = new Mini(40, 30), nets = ['ISP_MISO', '+3V3', 'ISP_SCK', 'ISP_MOSI', 'AVR_RESET', 'GND']
  m.part('J2', { x: 2.3, y: 10 }, nets.map((net, i) => ({ n: String(i + 1), x: (i % 2) * 2.54, y: (i >> 1) * 2.54, w: 1.7, h: 1.7, net })), { lib: 'Connector_PinHeader_2.54mm:PinHeader_2x03_P2.54mm_Vertical', thru: 1, value: 'ISP' })
  const b = done(m); ok(has(b, 'ISP_MOSI'), 'MOSI beschriftet'); ok(!wrong(b).length, `2 × 3 Stifte: kein Aufdruck am falschen Pad ${wrong(b).join(', ')}`)
  const t = b.texts.find(x => x.text === 'ISP_MOSI')!
  ok(wrong({ ...b, texts: b.texts.map(x => x === t ? { ...x, text: 'ISP_SCK' } : x) }).length === 1, 'Gegenprobe: SCK neben dem MOSI-Pad fällt auf')
}
{
  // Lüfterleiste mit Führungsloch hinter Stift 3, an der Oberkante
  const m = new Mini(40, 30), nets = ['GND', 'FAN1_12V', 'FAN_SENSE', 'FAN1_CTRL']
  m.part('J4', { x: 12, y: 3 }, nets.map((net, i) => ({ n: String(i + 1), x: i * 2.54, y: 0, w: 1.7, h: 1.7, net })), { lib: 'Connector:FanPinHeader_1x04_P2.54mm_Vertical', thru: 1 })
  const f = m.board.footprints[0]; f.pads.push({ ...f.pads[0], num: '', type: 'np_thru', net: 0, at: { x: 17.08, y: 5.16 }, local: { x: 5.08, y: 2.16 }, size: { x: 1.1, y: 1.1 }, drill: { d: 1.1 } } as Pad)
  const b = done(m); ok(has(b, 'TACHO') && has(b, 'PWM'), 'Lüfterleiste: TACHO trotz Führungsloch beschriftet'); ok(!wrong(b).length, 'und keiner am falschen Stift')
}
{
  const m = new Mini(40, 30)
  for (const [i, v] of ['Taster START', 'Taster STOPP', 'Taster'].entries()) m.part(`SW${i + 1}`, { x: 3, y: 5 + 7 * i }, [{ n: '1', x: 0, y: -1.7, net: `BTN${i + 1}` }, { n: '2', x: 0, y: 1.7, net: 'GND' }], { value: v, lib: 'Button_Switch_SMD:SW_SPST_B3U-1000P' })
  const b = done(m); ok(['START', 'STOPP', 'T3'].every(t => has(b, t)) && !wrong(b).length, 'Bedientaster mit ihrer Aufgabe, sonst mit Nummer')
}
{
  const led = (nets: string[]) => { const m = new Mini(40, 30); nets.forEach((n, i) => { m.part(`D${i + 1}`, { x: 10, y: 6 + 8 * i }, [{ n: '1', x: 0, y: 0, net: 'GND' }, { n: '2', x: 1.6, y: 0, net: 'LED_A' + i }], { lib: 'LED_SMD:LED_0603_1608Metric' }); m.part(`R${i + 1}`, { x: 25, y: 6 + 8 * i }, [{ n: '1', x: 0, y: 0, net: 'LED_A' + i }, { n: '2', x: 1.6, y: 0, net: n }], { lib: 'Resistor_SMD:R_0603_1608Metric' }) }); return done(m) }
  const b = led(['LED1', 'LED2', 'X7']), at = (t: string) => b.texts.find(x => x.auto && x.text === t)?.at
  ok(Math.abs((at('LED1')?.y ?? 99) - 6) < 3 && Math.abs((at('LED2')?.y ?? 99) - 14) < 3 && !has(b, 'LED3'), 'Status-LEDs mit Nummer am richtigen Teil, unklare ohne Aufdruck')
  ok(has(led(['LED1']), 'STATUS'), 'einzige Status-LED: STATUS')
}
const words = (t: string, n: number) => buttonWords(t, n).join(' ')
ok(words('Band mit Start und Stopp Taster', 2) === 'START STOPP' && words('Waage, ein Taster für Tara', 1) === 'TARA' && words('Rolladen, Taster: auf, ab, stop', 3) === 'AUF AB STOPP', 'Wörter der Taster aus dem Wunsch')
ok(words('Uhr mit ein Taster', 1) === 'T1' && words('Start und Stopp Taster', 3) === 'T1 T2 T3', 'kein Artikel als Name, bei anderer Zahl nur Nummern')
const name = (t: string) => parseRequirements(t).req.name
ok(name('Platine für 5 Meter WS2812 LED Streifen, 5V') === 'WS2812 LED Streifen' && name('Ich brauche eine Platine mit Akku und Motor') === 'Akku und Motor' && name('Förderband mit Motor') === 'Förderband', 'Titel aus dem Wunsch statt „Platine"')
{
  const plan = (n: number) => planDesign(parseRequirements(`Steuerung mit ESP32, ${n} Magnetventile 12V je 1A, 12V Netzteil`).req), p = plan(8), q = plan(2)
  ok(p.board.w >= 135 && p.board.w <= 165, `8 Lastausgänge: Klemmenreihe bestimmt die geschätzte Breite (${p.board.w} mm)`); ok(q.board.w < 110, `2 Lastausgänge: ${q.board.w} mm wie bisher nach Fläche`)
  ok(!sizeNote(p, p.board.w - 5, p.board.h + 3) && !sizeNote(p, p.board.h, p.board.w) && /Angekündigt.*gebaut sind/.test(sizeNote(p, p.board.w + 60, p.board.h) ?? ''), 'deutlich andere Größe wird nach dem Bau genannt, kleine und hochkant nicht')
}
const term = 'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal'
/** n Minus-Schalter mit Freilaufdiode in einer Reihe */
const row = (n: number) => {
  const m = new Mini(200, 100)
  m.part('J1', { x: 10, y: 90 }, [{ n: '1', x: 0, y: 0, w: 2.6, h: 2.6, net: 'VIN' }, { n: '2', x: 5.08, y: 0, w: 2.6, h: 2.6, net: 'GND' }], { lib: term, thru: 1.3 })
  for (let k = 1; k <= n; k++) { const x = 10 + 18 * k
    m.part(`J${k + 1}`, { x, y: 90 }, [{ n: '1', x: 0, y: 0, w: 2.6, h: 2.6, net: 'VIN' }, { n: '2', x: 5.08, y: 0, w: 2.6, h: 2.6, net: `LOAD${k}_N` }], { lib: term, thru: 1.3 })
    m.part(`Q${k}`, { x, y: 70 }, [{ n: '1', x: -1, y: -0.95, net: `G${k}` }, { n: '2', x: -1, y: 0.95, net: 'GND' }, { n: '3', x: 1, y: 0, net: `LOAD${k}_N` }], { lib: 'Package_TO_SOT_SMD:SOT-23' })
    m.part(`D${k}`, { x, y: 60 }, [{ n: '1', x: -2, y: 0, w: 2.5, h: 1.8, net: 'VIN' }, { n: '2', x: 2, y: 0, w: 2.5, h: 1.8, net: `LOAD${k}_N` }], { lib: 'Diode_SMD:D_SMA' })
  }
  // Gruppen wie im Schaltplan: je Kanal Klemme für sich, Schalter mit Freilaufdiode
  m.board.schematic = { symbols: m.board.footprints.map(f => ({ ref: f.ref, place: { group: f.ref[0] === 'J' ? f.ref : 'S' + f.ref.slice(1) } })) } as unknown as Board['schematic']
  const st = findPowerStage(m.board, new Map(m.board.nets.map((_, i) => [i, _ === 'VIN' ? 10 : 1.2])))
  if (!st) throw new Error('kein Leistungsteil erkannt')
  const b = arrangePowerStage(m.board, st).board, bx = b.footprints.map(footprintBox)
  return { b, w: Math.max(...bx.map(x => x[2])) - Math.min(...bx.map(x => x[0])) }
}
{
  const at = (b: Board, r: string) => b.footprints.find(f => f.ref === r)!, near = (b: Board, k: number) => Math.abs(at(b, `D${k}`).at.x - (at(b, `J${k + 1}`).pads[0].at.x + 2.54))
  const a = row(8).b, w = (row(8).w - row(5).w) / 3
  ok([1, 4, 8].every(k => near(a, k) < 1.5 && at(a, `D${k}`).at.y < at(a, `J${k + 1}`).at.y && at(a, `D${k}`).at.y > at(a, `Q${k}`).at.y), 'ab 5 Ausgängen: Freilaufdiode zwischen Klemme und Schalter')
  ok([1, 4, 8].every(k => { const [out] = at(a, `D${k}`).pads.filter(p => a.nets[p.net] === `LOAD${k}_N`), d = at(a, `D${k}`).at.x; return Math.sign(out.at.x - d) === Math.sign(at(a, `J${k + 1}`).pads[1].at.x - at(a, `J${k + 1}`).pads[0].at.x) }), 'und zwar Ausgang über Ausgang')
  ok(w < 10 && near(row(4).b, 1) > 3, `je Ausgang nur noch ${w.toFixed(1)} mm (Klemme samt Luft); bis 4 Ausgänge sitzt sie weiter daneben`)
}
{
  const m = new Mini(), base = m.board, sw = (ref: string, value: string, lcsc: string) => ({ ref, value, lib: 'X:SW', layer: 'F.Cu', at: { x: 0, y: 0 }, rot: 0, props: lcsc ? { LCSC: lcsc } : {}, texts: [], graphics: [], models: [], pads: [{ num: '1', kind: 'smd', shape: 'rect', at: { x: 0, y: 0 }, size: { x: 1, y: 1 }, rot: 0, net: 0, layers: ['F.Cu'] }] })
  const l = bomLines({ ...base, footprints: [sw('SW1', 'RESET', 'C1'), sw('SW2', 'Taster START', 'C1'), sw('SW3', 'BOOT', 'C2'), sw('SW4', 'A', ''), sw('SW5', 'B', '')] } as never)
  ok(l.length === 4 && l[0].refs.join() === 'SW1,SW2' && l[0].value === 'Taster' && l[1].value === 'BOOT', `gleiche Taster in einer Bestellzeile, ohne Bestellnummer getrennt: ${l.map(x => x.value + ' ' + x.refs.join('+')).join(', ')}`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nAlles in Ordnung.'); process.exit(failed ? 1 : 0)
