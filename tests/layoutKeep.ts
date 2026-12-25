// Neu anordnen, ohne bewusst Gesetztes zu verschieben; Motoranschlüsse an Arme und Ecken; gleiche Kanäle in einer Reihe:  npx tsx tests/layoutKeep.ts
import { layoutVariants } from '../src/core/design/layout'
import { settled, hasArms, motorPlugs, tips } from '../src/core/design/layout/keep'
import { partBoxes } from '../src/core/design/layout/geo'
import { routeBest } from '../src/core/design/layout/variants'
import { boxInOutline } from '../src/core/design/place'
import { rotateFootprint } from '../src/core/edit/edit'
import type { Board, Footprint, Vec2 } from '../src/core/model'
import { heldParts, candidates } from '../src/mcp/layout'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { runDrc } from '../src/core/drc'
import { Session } from '../src/mcp/session'
import { Mini, type PadSpec } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const fp = (b: Board, ref: string): Footprint => b.footprints.find(f => f.ref === ref)!
const inBoard = (b: Board, ref: string) => partBoxes(fp(b, ref)).rects.every(r => boxInOutline(r, b.outline))
const overlap = (b: Board): string[] => { const r = b.footprints.map(f => partBoxes(f).rects), out: string[] = []; r.forEach((p, i) => r.forEach((q, j) => { if (j > i && p.some(x => q.some(y => Math.min(x[2], y[2]) - Math.max(x[0], y[0]) > 0.01 && Math.min(x[3], y[3]) - Math.max(x[1], y[1]) > 0.01))) out.push(b.footprints[i].ref + '/' + b.footprints[j].ref) })); return out }
const TERM = 'TerminalBlock_Phoenix:TerminalBlock_1x02'
const plug = (m: Mini, ref: string, x: number, y: number, a: string, c: string, rot = 0) => { m.part(ref, { x, y }, [{ n: '1', x: -1.27, y: 0, w: 1.7, h: 1.7, net: a }, { n: '2', x: 1.27, y: 0, w: 1.7, h: 1.7, net: c }], { thru: 1, body: [5, 2.5], lib: 'Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical' }); if (rot) m.board = rotateFootprint(m.board, m.board.footprints.length - 1, rot) }
const ic = (m: Mini, ref: string, x: number, y: number, nets: string[]) => m.part(ref, { x, y }, nets.map((net, i): PadSpec => { const h = nets.length / 2; return { n: String(i + 1), x: i < h ? -3 : 3, y: ((i % h) - (h - 1) / 2) * 1.27, w: 1.4, h: 0.6, net } }), { body: [4, nets.length / 2 * 1.27 + 0.5], lib: 'Package_SO:SO', value: 'IC' + nets.length })

/** Platine mit vier Armen (Kreuz aus Diagonalen), Spannweite s, je Arm ein Motorstecker unter 45° mit Transistor und Diode */
function cross(): Mini {
  const m = new Mini(80, 80), c = 40, r = 16, t = 34, w = 5, pts: Vec2[] = []
  for (const [sx, sy] of [[1, -1], [1, 1], [-1, 1], [-1, -1]]) {
    // Fuß, Spitze, Spitze, Fuß; im Uhrzeigersinn ringsum
    const along = (a: number, o: number): Vec2 => { const d = Math.SQRT1_2, k = sx * sy > 0 ? 1 : -1; return { x: c + sx * a * d * 1.2 + o * d * sx * k, y: c + sy * a * d * 1.2 - o * d * sy * k } }
    pts.push(along(r, w), along(t, w), along(t, -w), along(r, -w))
  }
  m.board = { ...m.board, outline: [pts], bbox: { minX: Math.min(...pts.map(p => p.x)), minY: Math.min(...pts.map(p => p.y)), maxX: Math.max(...pts.map(p => p.x)), maxY: Math.max(...pts.map(p => p.y)) } }
  ;[[1, -1], [1, 1], [-1, 1], [-1, -1]].forEach(([sx, sy], i) => {
    const n = i + 1, at = (a: number) => [c + sx * a, c + sy * a] as const
    plug(m, 'J' + n, ...at(22), 'VBAT', 'MOT' + n, 45)
    m.part('Q' + n, { x: at(17)[0], y: at(17)[1] }, [{ n: '1', x: -1, y: 1, net: 'G' + n }, { n: '2', x: 1, y: 1, net: 'GND' }, { n: '3', x: 0, y: -1, net: 'MOT' + n }], { body: [2.6, 1.4], lib: 'Package_TO_SOT_SMD:SOT-23' })
  })
  ic(m, 'U1', c, c, ['VBAT', 'G1', 'G2', '', '', 'GND', 'G3', 'G4'])
  return m
}

console.log('Bewusst Gesetztes erkennen')
{
  const b = cross().board, k = settled(b)
  ok(['J1', 'J2', 'J3', 'J4'].every(r => k.includes(r)) && !k.includes('U1') && !k.includes('Q1'), `freier Umriss: Motorstecker bleiben, der Rest darf wandern (${k.join(', ')})`)
  const m = new Mini(60, 40); plug(m, 'J1', 30, 2.5, 'A', 'GND'); plug(m, 'J2', 22, 25, 'B', 'GND'); ic(m, 'U1', 40, 20, ['A', 'B', 'GND', ''])
  ok(JSON.stringify(settled(m.board)) === '["J1"]', 'Rechteck: Stecker an der Kante bleibt, einer mitten auf der Fläche nicht')
  const beside = new Mini(20, 15); plug(beside, 'J1', 10, 2, 'A', 'GND'); ic(beside, 'U1', 40, 10, ['A', '', 'GND', ''])
  ok(settled(beside.board).length === 0, 'Teile neben der Platine: noch nicht angeordnet, nichts wird festgehalten')
  ok(heldParts(m.board, {}).kept.join() === 'J1' && !heldParts(m.board, { all: true }).kept.length && !heldParts(m.board, { edges: { J1: 'left' } }).kept.length, 'all: true und eine genannte Kante geben die Teile frei')
  ok(!heldParts(m.board, { aspect: 1 }).kept.length && heldParts(b, { aspect: 1 }).kept.length >= 4, 'neues Seitenverhältnis: Rechteck frei, freier Umriss behält seine Stecker')
}
console.log('Neu anordnen auf freiem Umriss')
{
  const b = cross().board, h = heldParts(b, {}), l = candidates(b, { fixed: h.fixed }, { variants: 1, follow: (_, x) => x })[0]
  ok(h.kept.every(r => JSON.stringify(fp(b, r).at) === JSON.stringify(fp(l.board, r).at)), 'Stecker stehen genau, wo sie standen')
  const over = l.board.footprints.filter(f => !inBoard(l.board, f.ref)).map(f => f.ref)
  ok(!over.length, `nichts ragt über den Umriss ${over.join(', ')}`)
  const far = [1, 2, 3, 4].map(n => Math.hypot(fp(l.board, 'Q' + n).at.x - fp(l.board, 'J' + n).at.x, fp(l.board, 'Q' + n).at.y - fp(l.board, 'J' + n).at.y))
  ok(far.every(d => d < 12), `Transistor bleibt bei seinem Motorstecker (${far.map(d => d.toFixed(1)).join(', ')} mm)`)
}
console.log('Rahmen: Motoranschlüsse an die Ecken')
{
  ok(hasArms(cross().board) && !hasArms(new Mini(60, 40).board), 'vier Arme erkannt, Rechteck nicht')
  const m = new Mini(70, 70)
  for (let n = 1; n <= 4; n++) m.part('J' + n, { x: 10 + 12 * n, y: 35 }, [{ n: '1', x: -2.5, y: 0, w: 2, h: 2, net: `M${n}_OUT1` }, { n: '2', x: 2.5, y: 0, w: 2, h: 2, net: `M${n}_OUT2` }], { thru: 1.2, body: [10, 8], lib: TERM })
  ic(m, 'U1', 20, 20, ['M1_OUT1', 'M1_OUT2', 'M2_OUT1', 'M2_OUT2', 'S1', 'GND']); ic(m, 'U2', 50, 20, ['M3_OUT1', 'M3_OUT2', 'M4_OUT1', 'M4_OUT2', 'S1', 'GND'])
  ok(motorPlugs(m.board).length === 4, 'vier Motoranschlüsse an ihren Netzen erkannt')
  const b = candidates(m.board, { fit: false, frame: true, all: true }, { variants: 1, follow: (_, x) => x })[0].board, ends = tips(b.outline[0])
  const d = ends.map(e => Math.min(...[1, 2, 3, 4].map(n => Math.hypot(fp(b, 'J' + n).at.x - e.x, fp(b, 'J' + n).at.y - e.y))))
  ok(d.every(x => x < 18), `an jeder Ecke ein Anschluss (${d.map(x => x.toFixed(0)).join(', ')} mm)`)
}
console.log('Gleiche Kanäle')
{
  // Relais mit Klemme, dahinter je ein Treiber; die Werte der Klemmen unterscheiden sich, das darf die Reihe nicht verhindern
  const m = new Mini(80, 60)
  for (let n = 1; n <= 3; n++) {
    m.part('J' + n, { x: 15 * n, y: 50 }, ['NO', 'COM', 'NC'].map((s, i) => ({ n: String(i + 1), x: (i - 1) * 5, y: 0, w: 2, h: 2, net: s + n })), { thru: 1.2, body: [15, 8], lib: 'TerminalBlock_Phoenix:TerminalBlock_1x03', value: 'Ausgang ' + n })
    m.part('K' + n, { x: 15 * n, y: 35 }, [['1', -5, -6, '+5V'], ['2', 5, -6, 'SP' + n], ['3', -5, 6, 'NO' + n], ['4', 0, 6, 'COM' + n], ['5', 5, 6, 'NC' + n]].map(([k, x, y, net]) => ({ n: k as string, x: x as number, y: y as number, w: 2, h: 2, net: net as string })), { thru: 1.2, body: [15, 16], lib: 'Relay_THT:Relay_SPDT', value: 'Relais 5 V' })
    ic(m, 'U' + n, 15 * n, 15, ['IN' + n, 'GND', 'SP' + n, '+5V']); m.part('R' + n, { x: 15 * n, y: 8 }, [{ n: '1', x: -0.8, y: 0, net: 'IN' + n }, { n: '2', x: 0.8, y: 0, net: 'GND' }], { body: [2, 1], lib: 'Resistor_SMD:R_0603', value: '10k' })
  }
  const best = layoutVariants(m.board, { variants: 2, width: 60 })[0].board, y = [1, 2, 3].map(n => [fp(best, 'K' + n), fp(best, 'J' + n)])
  const line = (f: Footprint[]) => (['x', 'y'] as const).some(k => f.every(q => Math.abs(q.at[k] - f[0].at[k]) < 0.05)), step = [1, 2].map(i => Math.hypot(y[i][0].at.x - y[i - 1][0].at.x, y[i][0].at.y - y[i - 1][0].at.y))
  ok(line(y.map(p => p[0])) && line(y.map(p => p[1])) && Math.abs(step[0] - step[1]) < 0.05, `drei Relais samt Klemmen auf einer Linie im gleichen Abstand (${step.map(s => s.toFixed(1)).join(', ')} mm)`)
}
console.log('Leistungsweg')
{
  const s = new Session(); s.buildDesign({ text: 'ESP32-S3 Steuerung an 24 V mit 4 Lastausgängen je 2 A für Relais, 2 Lagen', approval: 'decide', route: false })
  const b = s.board!, m = placeMetrics(b)
  ok(m.flyback.n === 4 && m.flyback.value! <= 5, `Freilaufdioden neben Schalter und Klemme (${m.flyback.value} mm)`)
  ok(m.powerIn.value! <= 10, `Verpolschutz gleich hinter der Einspeiseklemme (${m.powerIn.value} mm)`)
  const bad = runDrc(b).violations.filter(v => v.kind === 'keepout' || v.kind === 'overlap').map(v => v.text)
  ok(!overlap(b).length && !bad.length, `keine Überdeckung, nichts im Sperrbereich ${[...overlap(b), ...bad].join('; ')}`)
}
console.log('Pull-up am Funkmodul')
{
  // Versorgung links, der Pin mit dem Pull-up rechts: der Widerstand gehört zur Versorgung, sonst läuft sie um das Modul
  const m = new Mini(50, 45), pads: PadSpec[] = [...['GND', '+3V3', 'S1', 'S2', 'S3'].map((net, i) => ({ n: String(i + 1), x: -9, y: i * 1.27, w: 1.5, h: 0.9, net })), ...['GND', 'S4', 'S5', 'BOOT', 'S6'].map((net, i) => ({ n: String(i + 6), x: 9, y: i * 1.27, w: 1.5, h: 0.9, net }))]
  m.part('U1', { x: 25, y: 18 }, pads, { body: [18, 25], lib: 'RF_Module:ESP32-S3-WROOM-1' }); m.two('C1', 5, 5, '+3V3', 'GND', { value: '100nF' }); m.two('C2', 8, 5, '+3V3', 'GND', { value: '10uF' }); m.two('C3', 5, 40, '+3V3', 'GND', { value: '10uF' }); m.two('R1', 45, 40, '+3V3', 'BOOT', { value: '10k' })
  const b = layoutVariants(m.board, { variants: 1 })[0].board, n = b.nets.indexOf('+3V3'), at = (r: string) => fp(b, r).pads.find(p => p.net === n)!.at
  ok(Math.hypot(at('R1').x - at('U1').x, at('R1').y - at('U1').y) < 8, `Pull-up auf der Seite der Versorgung (${Math.hypot(at('R1').x - at('U1').x, at('R1').y - at('U1').y).toFixed(1)} mm)`)
}
console.log('Auswahl der Varianten nach Aufwand und Sperren')
{
  const L = { clean: true, cost: 1, w: 10, h: 10 } as never, b = new Mini().board
  const run = (tries: [hard: number, quality: number][], o: { most: number; work?: number; extra?: number }) => { let n = 0; const r = routeBest(tries.map(() => L), () => { const [hard, quality] = tries[n++]; return { board: b, open: 0, hard, quality, work: 10, info: n } }, o)!; return `${r.info}/${n}` }
  ok(run([[0, 50], [1, 100], [0, 60]], { most: 3 }) === '3/3', 'eine Sperre wiegt schwerer als jede Note')
  ok(run([[1, 99], [2, 99], [1, 99], [0, 90], [0, 95]], { most: 3 }) === '4/4', 'solange eine Sperre bleibt, kommen weitere Varianten dran, danach ist Schluss')
  ok(run([[0, 50], [0, 60], [0, 70]], { most: 3, work: 25 }) === '2/2' && run([[1, 50], [1, 60], [0, 70]], { most: 3, work: 25, extra: 10 }) === '3/3', 'Grenze ist der Rechenaufwand, mit Sperre gibt es einen Zuschlag')
}
console.log(failed ? `\n${failed} Fehler` : '\nBewusst Gesetztes: alles in Ordnung')
process.exit(failed ? 1 : 0)
