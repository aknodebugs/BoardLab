// Jeder Anschluss der Platine muss in dem Text stehen, den review_board ausgibt: mit Teil, Pin und Netz, auch an großen Steckern. Gelesen wird der Text hier unabhängig vom Kern.
//   npx tsx tests/kiAnschluesse.ts        BOARDLAB_ZUFALL=200 für mehr Zufallsplatinen
import './fixtures/heim'
import { readFileSync } from 'node:fs'
import { readDemo } from '../src/core/demos'
import type { Board } from '../src/core/model'
import { progress, reviewPlan } from '../src/core/review/boardSteps'
import { reviewCheck } from '../src/core/review/reviewDone'
import { newTalk, reviewBoard } from '../src/mcp/reviewBoard'
import { geprueft } from './fixtures/geprueft'
import { zufall } from './fixtures/zufall'

const RUNS = Number(process.env.BOARDLAB_ZUFALL) || 60
let failed = 0
const ok = (c: unknown, m: string) => { console.log((c ? '  ok  ' : '  FEHLER  ') + m); if (!c) failed++ }
const demo = (n: string) => readDemo(readFileSync(`src/renderer/public/demos/${n}.boardlab.gz`))
type Out = { step?: string; next: string }

console.log('Jeder Anschluss steht im Text')
{
  type F = Board['footprints'][number]
  const rnd = zufall(20270105), int = (n: number) => Math.floor(rnd() * n), pick = <T,>(l: readonly T[]) => l[int(l.length)], esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), pinsOf = (f: F) => f.pads.filter(p => p.type === 'thru' || p.type !== 'np_thru' && p.layers.some(l => l.endsWith('.Cu')))
  /** nur der Text, den review_board ausgibt: entweder alle Schritte oder das, was nach einer Änderung noch offen ist */
  const ask = (b: Board): string[] => { const talk = newTalk(); return [...new Set(progress(b).open.map(l => l.step.id))].flatMap(step => (reviewBoard(b, { step }, talk, () => []).out as { lines: { data: string; answered?: string }[] }).lines.filter(l => !l.answered).map(l => l.data)) }
  /** unabhängig gelesen: Steht dieser Anschluss mit Teil, Pin und Netz in einer der Zeilen? */
  const stands = (lines: string[], f: F, num: string, net: string): boolean => {
    const n = esc(num), N = esc(net), own = lines.filter(l => new RegExp(`^(?:Typ )?${esc(f.ref)}[ :,]`).test(l) && !l.startsWith('Typ '))
    const open = [new RegExp(`[oO]ffen(?:e Pins[^:]*)?: (?:[^|]*[ +,])?${n}(?![\\w])`), new RegExp(`[:,] ${n} offen`)], on = [new RegExp(`(?:^|[ (])${n}(?![\\w.])(?:(?! an |[|;:]).)* an ${N}(?=$|[ :,;|])`), new RegExp(`[:,] ${n} ${N}(?=$|[,:])`), new RegExp(` an ${N}: (?:[^,]* )?${n}(?= \\+|,|$)`)]
    if (own.some(l => (net ? on : open).some(re => re.test(l)))) return true
    const two = pinsOf(f); if (!net || two.length !== 2) return false
    const far = two.find(p => p.num !== num)!, name = `${f.ref} ${f.value}`, other = names.get(far.net)!, even = /^[RCLF]/.test(f.ref)
    return lines.some(l => l.split(' | ').some(s => {
      const rail = / \(.*?\): nach /.test(s) && s.slice(0, s.indexOf(' (')), i = s.indexOf(name); if (i < 0) return false
      if (rail) { const to = [...s.slice(0, i).matchAll(/nach (\S+): /g)].pop()?.[1]; return (rail === net && to === other || rail === other && to === net) && (even && !/^ \(/.test(s.slice(i + name.length)) || new RegExp(`^ \\((?:${n}(?: \\S+)? → |.* → ${n}(?![^ ;)])[^)]*\\))`).test(s.slice(i + name.length))) }
      const at = / an (\S+?)(?=$|[ :,])/.exec(s)?.[1], rest = s.slice(i + name.length), m = /^ → (\S+?)(?: \((\S+)(?: [^→]*)? → ([^\s;)]+)[^)]*\))?(?:,|$)/.exec(rest); if (!m) return false
      return at === net && m[1] === other && (even || m[2] === num) || at === other && m[1] === net && (even || m[3] === num)
    }))
  }
  let names = new Map<number, string>(); const set = (b: Board) => { names = new Map(b.nets.map((n, i) => [i, i ? n.replace(/^\//, '') : ''])) }
  const bad: string[] = [], boards: Board[] = [], wanted = (f: F) => !f.role && !/hole|fiducial|testpoint/i.test(f.lib) && new Set(pinsOf(f).map(p => p.num)).size > 1 && !(f.dnp && !pinsOf(f).some(p => p.net)); let pins = 0, moved = 0, long = 0
  for (const n of ['sensorknoten', 'co2-wolke', 'akku-notstrom', 'hdmi-umschalter', 'pi-feldbus', 'sfp-pruefadapter', 'steuerung']) boards.push(await demo(n))
  const pad = boards[0].footprints.find(f => /^R/.test(f.ref))!.pads[0]
  for (let k = 0; k < Math.max(6, Math.round(RUNS / 10)); k++) {
    const nets = ['', 'GND', '3V3', '5V', 'VBAT', 'AGND', ...Array.from({ length: 30 + int(200) }, (_, i) => pick(['MIPI_LANE', 'IO', 'SENSOR_BUS_ADDRESS', 'N']) + `${i}${pick(['', '_P', '_N'])}`)], fs: F[] = []
    const add = (ref: string, value: string, lib: string, count: number, net: () => number, dnp = false) => { const x = int(60), y = int(60); fs.push({ ref, value, lib, at: { x, y }, rot: 0, side: 'top', props: {}, texts: [], lines: [], localGraphics: [], ...(dnp ? { dnp } : {}), pads: Array.from({ length: count }, (_, i) => ({ ...pad, num: String(i + 1), net: net(), at: { x: x + i * 0.5, y } })) } as unknown as F) }
    const any = () => rnd() < 0.08 ? 0 : rnd() < 0.35 ? 1 + int(5) : 1 + int(nets.length - 1)
    for (let i = 1; i <= 1 + int(3); i++) add(pick(['J', 'H', 'X']) + i, `DF${i}`, pick(['Connector:DF40', 'HDR-TH_2x', 'FPC']), pick([4, 20, 40, 100, 200]), any)
    for (let i = 1; i <= 1 + int(3); i++) add(`U${i}`, `XY90${i}`, 'Package_QFP:LQFP', pick([5, 8, 48, 144]), any)
    for (let i = 1; i <= 40; i++) { const p = pick(['R', 'C', 'C', 'D', 'L', 'Q', 'RN', 'FB']); add(p + (i + 10), { R: '10k', C: '100nF', D: 'SS34', L: '10uH', Q: 'AO3400', RN: '4x10k', FB: '600R' }[p]!, { R: 'R_0603', C: 'C_0603', D: 'D_SMA', L: 'L_0805', Q: 'SOT-23', RN: 'R_Array_4x0603', FB: 'L_0603' }[p]!, p === 'Q' ? 3 : p === 'RN' ? 8 : 2, () => rnd() < 0.6 ? 1 + int(5) : any(), rnd() < 0.1) }
    boards.push({ ...boards[0], name: `Zufall ${k}`, schematic: undefined, judged: undefined, design: undefined, nets, footprints: fs, tracks: [], vias: [], zones: [], texts: [], rules: undefined } as unknown as Board)
  }
  for (const b0 of boards) {
    const b: Board = { ...b0, judged: undefined, schematic: undefined }; set(b); const all = ask(b), done = geprueft(b), real = b.footprints.filter(wanted), miss: string[] = [];
    for (const l of reviewPlan(b).steps.flatMap(s => s.lines)) { long = Math.max(long, l.text.length); if (l.text.endsWith('…')) bad.push(`${b.name}: gekürzt: ${l.text.slice(0, 60)}`) }
    for (const f of real) for (const p of pinsOf(f)) { pins++; if (!stands(all, f, p.num, names.get(p.net)!)) miss.push(`${f.ref} ${f.value}.${p.num} an ${names.get(p.net) || 'offen'}`) }
    if (miss.length) bad.push(`${b.name}: ${miss.length} Anschlüsse nicht im Text: ${miss.slice(0, 4).join('; ')}`)
    for (let i = 0; i < (b.footprints.length > 120 ? 3 : 8); i++) {
      const f = pick(real), p = pick(pinsOf(f)), used = new Set(b.footprints.flatMap(g => pinsOf(g).filter(q => g !== f || q.num !== p.num).map(q => q.net))), to = pick([...names.keys()].filter(n => n !== p.net && (!p.net || !n || used.has(n) || used.has(p.net)))), x: Board = { ...done, footprints: b.footprints.map(g => g === f ? { ...g, pads: g.pads.map(q => q.num === p.num ? { ...q, net: to } : q) } : g) }, now = ask(x); moved++
      if (reviewCheck(x).state === 'fertig' || !now.length) bad.push(`${b.name}: ${f.ref}.${p.num} umgelegt, nichts offen`); else if (!stands(now, x.footprints[b.footprints.indexOf(f)], p.num, names.get(to)!)) bad.push(`${b.name}: ${f.ref} ${f.value}.${p.num} jetzt an ${names.get(to) || 'offen'}, steht nicht im neuen Text`)
    }
  }
  ok(!bad.length, `${boards.length} Platinen, ${pins} Anschlüsse einzeln im Text gefunden, ${moved} umgelegt: jeder öffnet eine Zeile und steht im neuen Text; längste Zeile ${long} Zeichen${bad.length ? ` (${bad.length} Fehler):\n    ${bad.slice(0, 16).join('\n    ')}` : ''}`)

  const b = { ...boards[0], judged: undefined, schematic: undefined }, one = (ref: string, value: string, lib: string, ns: number[], more = {}): F => ({ ...b.footprints.find(f => /^R/.test(f.ref))!, ref, value, lib, props: {}, ...more, pads: ns.map((net, i) => ({ ...pad, num: String(i + 1), net })) }), gnd = b.nets.findIndex(n => /^\/?GND$/.test(n)), v = b.nets.findIndex(n => /^\/?3V3$/.test(n)), shows = (fs: F[], re: RegExp) => ask({ ...b, footprints: [...b.footprints, ...fs] }).some(l => re.test(l))
  ok(shows([one('J8', 'Akku +', 'TestPoint:TestPoint_THTPad_D2.0mm', [gnd])], /^J8 Akku \+: 1 an GND/) && shows([one('TP8', 'Motor', 'TestPoint:TestPoint_THTPad_D2.0mm', [gnd])], /^TP8 Motor: .*GND/) && shows([one('J9', '', 'Connector_Wire:SolderWire-1sqmm_1x01', [gnd])], /^J9: 1 an GND/) && !shows([one('TP9', '', 'TestPoint:TestPoint_Pad_1.0mm', [v])], /TP9/), 'Drahtpads an Masse und Versorgung sind Klemmen, ein Messpunkt nicht')
  ok(shows([one('U99', 'LM358', 'SOIC-8', [0, 0, 0, 0, 0, 0, 0, 0])], /^U99 LM358: .*gar nicht angeschlossen, ist das gewollt/) && shows([one('H9', 'HDR-4P', 'HDR-TH_4P', [0, 0, 0, 0])], /^H9 .*gar nicht angeschlossen/) && !shows([one('U98', 'LM358', 'SOIC-8', [0, 0, 0], { dnp: true }), one('H7', '', 'MountingHole:MountingHole_3mm', [0]), one('X7', '', 'Fiducial:Fiducial_1mm', [0])], /U98|H7|X7/), 'ganz offener Baustein oder Stecker wird gefragt, Loch, Marke und Unbestücktes nicht')
  const u = b.footprints.find(f => /^U/.test(f.ref))!, twin: Board = { ...b, footprints: [...b.footprints, { ...u, value: 'LM358' }] }, out = reviewBoard(twin, {}, newTalk(), () => []).out as Out; ok(!out.step && new RegExp(`${u.ref} doppelt.*eigenen Bezeichner`).test(out.next) && reviewCheck(twin).state !== 'fertig' && /doppelt/.test(reviewCheck(twin).text), 'doppelter Bezeichner: review_board und Urteil nennen den Grund')
}

console.log(failed ? `\n${failed} Fehler` : '\nAlles in Ordnung'); process.exit(failed ? 1 : 0)
