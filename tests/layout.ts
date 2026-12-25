// Anordnung an selbst gebauten Platinen: Kondensator am Pin, Schutz am Stecker, Kante, Löcher, Maß, Wiederholbarkeit:  npx tsx tests/layout.ts
import { layoutVariants, type LayoutOptions } from '../src/core/design/layout'
import { analyse } from '../src/core/design/layout/roles'
import { partBoxes } from '../src/core/design/layout/geo'
import { addHoles, holesInText } from '../src/core/design/layout/holes'
import { swapPins } from '../src/core/design/layout/pinswap'
import { routeBest } from '../src/core/design/layout/variants'
import { catalogAnswer } from '../src/core/design/questions'
import { parseRequirements } from '../src/core/design/requirements'
import { isAntenna, isConnector } from '../src/core/design/place'
import type { Board, Footprint } from '../src/core/model'
import { addMountingHole } from '../src/core/edit/mountingHoles'
import { runDrc } from '../src/core/drc'
import { Mini, type PadSpec } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const fp = (b: Board, ref: string): Footprint => b.footprints.find(f => f.ref === ref)!
const padGap = (b: Board, a: string, c: string, net: string) => { const n = b.nets.indexOf(net); let m = Infinity; for (const p of fp(b, a).pads) for (const q of fp(b, c).pads) if (p.net === n && q.net === n) m = Math.min(m, Math.hypot(p.at.x - q.at.x, p.at.y - q.at.y)); return m }
/** Bauteile, deren Flächen sich überdecken */
function overlaps(b: Board): string[] {
  const out: string[] = [], r = b.footprints.map(f => partBoxes(f).rects)
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) if (b.footprints[i].side === b.footprints[j].side && r[i].some(p => r[j].some(q => Math.min(p[2], q[2]) - Math.max(p[0], q[0]) > 0.01 && Math.min(p[3], q[3]) - Math.max(p[1], q[1]) > 0.01))) out.push(b.footprints[i].ref + '/' + b.footprints[j].ref)
  return out
}
/** Baustein mit je 8 Pins links und rechts, zwei Versorgungspins auf verschiedenen Seiten, zwei Kondensatoren, Stecker, zwei Taster – ohne Gruppen */
function sample(w = 50, h = 40): Mini {
  const m = new Mini(w, h), pads: PadSpec[] = []
  const left = ['+3V3', 'S1', 'S2', 'S3', '', '', 'B1', 'GND'], right = ['+3V3', 'S4', 'S5', '', '', 'B2', '', 'GND']
  left.forEach((net, i) => pads.push({ n: String(i + 1), x: -4, y: -4.45 + i * 1.27, w: 1.6, h: 0.6, net })); right.forEach((net, i) => pads.push({ n: String(16 - i), x: 4, y: -4.45 + i * 1.27, w: 1.6, h: 0.6, net }))
  m.part('U1', { x: 10, y: 10 }, pads, { body: [6, 10] })
  for (const [i, r] of ['C1', 'C2'].entries()) m.two(r, 30 + i * 5, 30, '+3V3', 'GND', { value: '100nF' })
  m.part('J1', { x: 25, y: 25 }, ['+3V3', 'S1', 'S2', 'GND'].map((net, i) => ({ n: String(i + 1), x: 0, y: i * 2.54, w: 1.7, h: 1.7, net })), { thru: 1, body: [2.5, 10.2], lib: 'Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical' })
  for (const [i, r] of ['SW1', 'SW2'].entries()) m.part(r, { x: 40, y: 10 + 8 * i }, [{ n: '1', x: -2.5, y: 0, w: 1, h: 1.4, net: 'B' + (i + 1) }, { n: '2', x: 2.5, y: 0, w: 1, h: 1.4, net: 'GND' }], { body: [4, 3], lib: 'Button_Switch_SMD:SW_Push' })
  return m
}
const lay = (b: Board, o: Partial<LayoutOptions> = {}) => layoutVariants(b, { variants: 1, ...o } as LayoutOptions)[0]

console.log('Rollen aus der Netzliste')
{
  const b = sample().board, r = analyse(b, new Set()), part = (ref: string) => r.parts.get(b.footprints.indexOf(fp(b, ref)))!
  ok(part('U1').kind === 'ic' && part('J1').kind === 'conn' && part('SW1').kind === 'button', 'Baustein, Stecker und Taster erkannt')
  const pins = ['C1', 'C2'].map(c => part(c).pin?.pads)
  ok(part('C1').owner === b.footprints.indexOf(fp(b, 'U1')) && JSON.stringify(pins[0]) !== JSON.stringify(pins[1]), 'zwei Stützkondensatoren gehören zu zwei verschiedenen Versorgungspins')
}
console.log('Von Hand gebaute Platine ohne Gruppen')
{
  const src = sample().board, l = lay(src), b = l.board
  ok(l.clean && l.outside.length === 0 && overlaps(b).length === 0, `keine Überdeckung, nichts über der Kante (${l.w} × ${l.h} mm)`)
  const d = ['C1', 'C2'].map(c => padGap(b, c, 'U1', '+3V3'))
  ok(d.every(x => x <= 3), `Stützkondensatoren am Pin: ${d.map(x => x.toFixed(2)).join(' und ')} mm`)
  const edge = (ref: string) => { const f = partBoxes(fp(b, ref)).rects[0]; return Math.min(f[0] - b.bbox.minX, f[1] - b.bbox.minY, b.bbox.maxX - f[2], b.bbox.maxY - f[3]) }
  ok(edge('J1') < 2 && edge('SW1') < 5 && edge('SW2') < 5, 'Stecker und Taster an der Kante')
  ok(JSON.stringify(lay(src).board.footprints.map(f => f.at)) === JSON.stringify(b.footprints.map(f => f.at)), 'gleiche Eingabe, gleiche Anordnung')
}
console.log('Maß, feste Bauteile, Kante, Umriss')
{
  const src = sample(60, 45).board, l = lay(src, { fit: false })
  ok(l.clean && l.w === 60 && l.h === 45 && overlaps(l.board).length === 0, 'gewünschtes Maß 60 × 45 mm bleibt')
  const tiny = lay(sample(12, 10).board, { fit: false })
  ok(!tiny.clean && (tiny.outside.length > 0 || !!tiny.overlaps?.length), 'zu kleine Platine wird als nicht machbar gemeldet, mit den Teilen, an denen es hängt')
  const at = fp(src, 'J1').at, f = lay(src, { fit: false, fixed: ['J1'] })
  ok(fp(f.board, 'J1').at.x === at.x && fp(f.board, 'J1').at.y === at.y && overlaps(f.board).length === 0, 'festes Bauteil bleibt stehen, die anderen weichen aus')
  const e = lay(src, { fit: false, edges: { J1: 'right' } } as Partial<LayoutOptions>), q = partBoxes(fp(e.board, 'J1')).rects[0]
  ok(60 - q[2] < 2, 'Stecker an der gewünschten Kante')
  const ring = Array.from({ length: 48 }, (_, i) => ({ x: 30 + 30 * Math.cos(i / 24 * Math.PI), y: 30 + 30 * Math.sin(i / 24 * Math.PI) }))
  const round = lay({ ...sample(60, 60).board, outline: [ring] }, { fit: false })
  const far = Math.max(...round.board.footprints.flatMap(g => g.pads.map(p => Math.hypot(p.at.x - 30, p.at.y - 30))))
  ok(round.clean && far < 30 && round.board.outline[0].length === 48, `runde Platine: Umriss bleibt, äußerstes Pad ${far.toFixed(1)} mm von der Mitte`)
}
console.log('Unterseite, gleiche Kanäle, Logo')
{
  const m = sample(40, 30); m.part('U9', { x: 5, y: 5 }, Array.from({ length: 8 }, (_, i) => ({ n: String(i + 1), x: i < 4 ? -9 : 9, y: (i % 4) * 5, net: i ? 'X' + i : 'GND' })), { side: 'bottom', body: [18, 18] })
  const l = lay(m.board, { fit: false }); ok(fp(l.board, 'U9').side === 'bottom' && l.clean, 'Bauteil der Unterseite bleibt unten und darf unter den oberen liegen')
  const c = new Mini(90, 50)
  for (let i = 1; i <= 3; i++) {
    c.part('J' + i, { x: 10 * i, y: 10 }, [{ n: '1', x: 0, y: 0, w: 2, h: 2, net: 'OUT' + i }, { n: '2', x: 5.08, y: 0, w: 2, h: 2, net: 'GND' }], { value: 'Klemme', thru: 1.3, body: [10, 8], lib: 'TerminalBlock_Phoenix:TB_1x02' })
    c.two('R' + i, 10 * i, 30, 'OUT' + i, 'GND', { value: '10k' }); fp(c.board, 'R' + i).lib = 'T:R_0603'
  }
  const rows = layoutVariants(c.board, { fit: false, variants: 1 } as LayoutOptions)[0].board, js = [1, 2, 3].map(i => fp(rows, 'J' + i)), rs = [1, 2, 3].map(i => fp(rows, 'R' + i))
  const rel = js.map((j, i) => `${(rs[i].at.x - j.at.x).toFixed(2)}/${(rs[i].at.y - j.at.y).toFixed(2)}`)
  ok(new Set(js.map(j => j.rot)).size === 1 && new Set(rel).size === 1 && (new Set(js.map(j => j.at.y.toFixed(2))).size === 1 || new Set(js.map(j => j.at.x.toFixed(2))).size === 1), 'drei gleiche Kanäle: eine Reihe, gleiche Lage der Kleinteile')
  const g = sample(50, 40); g.part('LOGO', { x: 7, y: 7 }, [], { body: [4, 4] })
  ok(fp(lay(g.board, { fit: false }).board, 'LOGO').at.x === 7, 'Bild ohne Pads bleibt liegen')
}
console.log('Befestigungslöcher')
{
  const w = holesInText('ESP32 mit 4 Befestigungslöchern M3'), n = holesInText('ohne Befestigungslöcher')
  ok(w?.n === 4 && w.d === 'M3' && n?.n === 0 && holesInText('zwei Montagelöcher M2,5')?.d === 'M2.5' && holesInText('Gehäuse mit Lüftungslöchern') === undefined, 'Wunsch aus dem Text: Zahl und Schraube, „ohne", nichts gesagt')
  const l = lay(addHoles(sample(60, 45).board, { n: 4, d: 'M3' }), { fit: false }), hs = l.board.footprints.filter(f => /^H\d/.test(f.ref))
  ok(l.clean && overlaps(l.board).length === 0 && new Set(hs.map(f => `${f.at.x < 30}${f.at.y < 22}`)).size === 4 && hs.every(f => Math.min(f.at.x, 60 - f.at.x) < 6 && Math.min(f.at.y, 45 - f.at.y) < 6), 'vier Löcher in vier Ecken, kein Bauteil unter dem Schraubenkopf')
  const p = addHoles(sample(38, 38).board, { n: 4, d: 'M3', pitch: 30.5 }).footprints.filter(f => /^H\d/.test(f.ref))
  ok(Math.abs(p[1].at.x - p[0].at.x - 30.5) < 1e-6 && Math.abs(p[2].at.y - p[0].at.y - 30.5) < 1e-6 && Math.abs((p[0].at.x + p[1].at.x) / 2 - 19) < 1e-6, 'Lochbild 30,5 × 30,5 mm mittig')
  const g = lay(addHoles(sample(38, 38).board, { n: 4, d: 'M3', pitch: 30.5 }), { fit: true, holePitch: 30.5 }), gh = g.board.footprints.filter(f => /^H\d/.test(f.ref))
  ok(g.clean && g.w >= 38 && Math.abs(Math.max(...gh.map(f => f.at.x)) - Math.min(...gh.map(f => f.at.x)) - 30.5) < 0.01 && overlaps(g.board).length === 0, `Lochbild bleibt, auch wenn die Platine ihre Größe selbst sucht (${g.w} × ${g.h} mm)`)
  const req = parseRequirements('Platine für eine kleine Drohne mit ESP32-S3').req, step = (r: typeof req, f: string, t: string) => catalogAnswer(r, f, t)!.req
  const r1 = step(req, 'drohne.rahmen', 'Vorhandener Rahmen, Lochbild 30,5 × 30,5 mm'), r2 = step(step(r1, 'exit.groesse', 'größer werden lassen'), 'befestigung', '4 Löcher M3 in den Ecken')
  ok(r1.board.w === 38 && r2.board.w === undefined && r2.board.holes?.pitch === 30.5, 'Rahmen mit Lochbild: Wächst die Platine, bleibt das Lochbild – auch nach der Antwort zur Befestigung')
}
console.log('Sperrbereich und T-förmiger Hof')
{
  // Hof wie bei einem Funkmodul: oben breites Antennenfeld, darunter der schmale Körper
  const m = new Mini(60, 40); m.part('U1', { x: 30, y: 10 }, [{ n: '1', x: 0, y: 5, net: 'A' }])
  const pts = [[10, 0], [50, 0], [50, 6], [40, 6], [40, 26], [20, 26], [20, 6], [10, 6], [10, 0]].map(([x, y]) => ({ x, y })); fp(m.board, 'U1').graphics = [{ layer: 'F.CrtYd', shape: { t: 'poly', pts, w: 0.05, fill: false } as never }]
  const bad = (y: number) => runDrc(addMountingHole(m.board, { x: 46, y }, 'M3').board).violations.some(v => /steht im Sperrbereich/.test(v.text))
  ok(!bad(12) && bad(5), 'Schraubenkopf unter dem Antennenfeld neben dem Körper ist frei, im Antennenfeld ein Fehler')
}
console.log('Fremde Bibliotheken')
{
  const pads = (n: number): PadSpec[] => Array.from({ length: n }, (_, i) => ({ n: String(i + 1), x: i % 2 ? 9 : -9, y: i, net: '' })), one = (ref: string, lib: string, n: number, thru?: number) => new Mini().part(ref, { x: 20, y: 20 }, pads(n), { lib, thru }).board.footprints[0]
  ok(isAntenna(one('U1', 'eigen:ESP32-WROOM-32', 38)) && !isAntenna(one('U1', 'eigen:ESP32_DEVKIT', 38)), 'Funkmodul am Namen, Entwicklungsplatine nicht')
  ok(isConnector(one('USB1', 'eigen:TYPE-C-16P', 16)) && isConnector(one('CN2', 'eigen:JST-PH-2', 4)) && isConnector(one('JP4', 'eigen:1X05', 5, 1)) && !isConnector(one('SJ1', 'eigen:SOLDERJUMPER', 2)) && !isConnector(one('U3', 'eigen:USBLC6-2', 6)), 'Buchsen und Stiftleisten ja, Lötbrücke und Schutzbaustein nein')
}
console.log('Pintausch und Auswahl')
{
  const m = new Mini(60, 40), io = ['A', 'B', '', ''].map((net, i) => ({ n: String(i + 1), x: 0, y: i * 5, net }))
  m.part('U1', { x: 10, y: 10 }, io).part('J1', { x: 40, y: 10 }, [{ n: '1', x: 0, y: 5, net: 'A' }, { n: '2', x: 0, y: 0, net: 'B' }])
  const sig = (can: (p: string) => boolean) => ['A', 'B'].map((signal, i) => ({ signal, pin: String(i + 1), can }))
  const free = swapPins(m.board, 0, sig(() => true), ['1', '2', '3', '4']), tied = swapPins(m.board, 0, sig(p => p === '1' || p === '2'), ['1', '2', '3', '4']), none = swapPins(m.board, 0, [{ signal: 'A', pin: '1', can: p => p === '1' }, { signal: 'B', pin: '2', can: p => p === '2' }], ['1', '2', '3', '4'])
  ok(free?.pins.A === '2' && free.pins.B === '1' && free.crossBefore === 1 && free.crossAfter === 0, 'gekreuzte Signale tauschen ihre Pins, die Kreuzung verschwindet')
  ok(tied?.pins.A === '2' && none === null, 'getauscht wird nur auf Pins, die das Signal führen dürfen; sonst bleibt alles')
  const L = (cost: number, clean = true) => ({ clean, cost, w: 10, h: 10 }) as never, mk = (open: number, quality: number) => ({ board: m.board, open, quality, info: quality })
  const pick = (rs: [number, number][], cl = [true, true, true]) => { let k = 0; return routeBest(rs.map((_, i) => L(i, cl[i])), () => mk(...rs[k++]), { most: 3, budgetMs: 1e6 })!.info }
  ok(pick([[1, 90], [0, 40], [0, 60]]) === 60 && pick([[0, 50], [0, 80], [0, 60]]) === 80, 'verlegte Varianten: erst nichts offen, dann die bessere Note')
}
console.log(failed ? `\n${failed} Fehler` : '\nAnordnung: alles in Ordnung')
process.exit(failed ? 1 : 0)
