// Wärmewiderstände ohne Datenblatt (parts/resolve.ts) gegen veröffentlichte Werte.   npx tsx tests/resolveRef.ts [-v]
import type { Footprint, Pad } from '../src/core/model'
import { classify } from '../src/core/packages'
import { bodyToAir, resolvePart } from '../src/core/parts/resolve'
import { air, hRad } from '../src/core/thermal/film'

const V = process.argv.includes('-v')
let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const pct = (x: number) => `${x > 0 ? '+' : ''}${(100 * x).toFixed(0)} %`
/** bedrahtetes Bauteil: Reihe(n) von Anschlüssen */
const tht = (lib: string, at: [number, number][], ref = 'U1', value = 'X', drill = 1): Footprint => ({
  ref, value, lib, at: { x: 20, y: 20 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true,
  pads: at.map(([x, y], i): Pad => ({ num: `${i + 1}`, type: 'thru', shape: 'circle', at: { x: 20 + x, y: 20 + y }, local: { x, y }, rot: 0, size: { x: 1.8, y: 1.8 }, rratio: 0, drill: { d: drill }, layers: ['*.Cu'], net: i + 1 }))
})
/** Körper b × t mm um die Mitte der Anschlüsse zeichnen (wie die Bestückungszeichnung echter Footprints) */
const body = (f: Footprint, w: number, d: number): Footprint => {
  const xs = f.pads.map(p => p.local.x), ys = f.pads.map(p => p.local.y), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  return { ...f, localGraphics: [{ layer: 'F.Fab', shape: { t: 'poly', pts: [{ x: cx - w / 2, y: cy - d / 2 }, { x: cx + w / 2, y: cy - d / 2 }, { x: cx + w / 2, y: cy + d / 2 }, { x: cx - w / 2, y: cy + d / 2 }], w: 0.1, fill: false } }] }
}
const row = (n: number, p: number): [number, number][] => Array.from({ length: n }, (_, i) => [i * p, 0])
const dip = (n: number): [number, number][] => Array.from({ length: n }, (_, i) => i < n / 2 ? [0, i * 2.54] : [7.62, (n - 1 - i) * 2.54])

// Höchstwerte RθJA in K/W; Quelle je Zeile
const REF: [name: string, f: Footprint, data: number[], src: string, sure: boolean][] = [
  ['TO-220', body(tht('Package_TO_SOT_THT:TO-220-3_Vertical', row(3, 2.54), 'Q1'), 10, 4.5), [62, 50], 'Vishay 91021 (IRF540) S. 2, ST L78 Tab. 2', true],
  ['TO-220 isoliert', body(tht('Package_TO_SOT_THT:TO-220F-3_Vertical', row(3, 2.54), 'Q1'), 10, 4.5), [60], 'ST L78 Tab. 2 (TO-220FP)', false],
  ['TO-247', body(tht('Package_TO_SOT_THT:TO-247-3_Vertical', row(3, 5.45), 'Q1'), 15.9, 5), [40, 40], 'Vishay 91237 (IRFP460) S. 2, onsemi FDH055N15A S. 2', true],
  ['TO-264', body(tht('Package_TO_SOT_THT:TO-264-3_Vertical', row(3, 5.45), 'Q1'), 20, 5), [30, 30], 'onsemi FDL100N50F S. 2, FQL40N50 S. 2', true],
  ['TO-126', body(tht('Package_TO_SOT_THT:TO-126-3_Vertical', row(3, 2.29), 'Q1'), 8, 3.2), [100, 100], 'onsemi BD135-D S. 1, ST BD135 Tab. 3', true],
  ['TO-251', body(tht('Package_TO_SOT_THT:TO-251-3_Vertical', row(3, 2.29), 'Q1'), 6.6, 2.3), [110, 110], 'Vishay 91264 (IRFU024) S. 2, onsemi FQU13N06L S. 2', true],
  ['TO-92', body(tht('Package_TO_SOT_THT:TO-92_Inline', row(3, 1.27), 'Q1', 'X', 0.75), 4.8, 3.7), [200, 166], 'onsemi 2N3903/D, TI SNOS633N S. 6 (LP)', true],
  ['LED 5 mm', tht('LED_THT:LED_D5.0mm', row(2, 2.54), 'D1', 'rot', 0.9), [300], 'Vishay 83178 (TLCR5800)', false],
  ['Widerstand 0207', tht('Resistor_THT:R_Axial_DIN0207_L6.3mm_D2.5mm_P10.16mm_Horizontal', row(2, 10.16), 'R1', '10k', 0.8), [142, 135], 'Vishay 28766 (MBB 0207: 85 K bei 0,6 W), 28729 (PR01)', true],
  ['Widerstand 0204', tht('Resistor_THT:R_Axial_DIN0204_L3.6mm_D1.6mm_P7.62mm_Horizontal', row(2, 7.62), 'R1', '10k', 0.7), [212], 'Vishay 28766 (MBA 0204: 85 K bei 0,4 W)', false],
  ['Widerstand 0414', tht('Resistor_THT:R_Axial_DIN0414_L11.9mm_D4.5mm_P15.24mm_Horizontal', row(2, 15.24), 'R1', '10k', 1), [85, 75, 115], 'Vishay 28766 (MBE 0414), 28729 (PR02 Kupfer-/Stahldraht)', true],
  ['Diode DO-35', tht('Diode_THT:D_DO-35_SOD27_P7.62mm_Horizontal', row(2, 7.62), 'D1', 'glas', 0.8), [350], 'Vishay 81857 (1N4148)', false],
  ['DIP-8', tht('Package_DIP:DIP-8_W7.62mm', dip(8), 'U1', 'X', 0.8), [80.9], 'TI LM2904B S. 5 (P), auf 2s2p', false],
  ['DIP-16', tht('Package_DIP:DIP-16_W7.62mm', dip(16), 'U1', 'X', 0.8), [67], 'TI SN74HC595 S. 5 (N), auf 2s2p', false]
]
console.log('=== RθJA frei stehender Bauteile')
for (const [name, f, data, src, sure] of REF) {
  const pk = classify(f), r = resolvePart(f, pk), { lo, hi, inputs } = r.rth, i = inputs![0]
  const inside = data.every(d => d >= lo! && d <= hi!), kind = sure ? i.trust === 'richtwert' && !!i.source : i.trust === 'geschaetzt' && !!i.ask
  ok(r.path === 'air' && inside && kind, `${name}: ${r.rthJA!.toFixed(0)} K/W (${lo!.toFixed(0)} … ${hi!.toFixed(0)}), Datenblätter ${data.join(', ')}; ${sure ? 'mit Quellen' : 'als geschätzt markiert'}`)
  // beide Wege zusammen ergeben bei kalter Platine wieder RθJA
  const back = 1 / (1 / r.ra + 1 / r.rb)
  if (Math.abs(back / r.rthJA! - 1) > 1e-9) ok(false, `${name}: Luft- und Platinenweg ergeben zusammen ${back.toFixed(1)} statt ${r.rthJA!.toFixed(1)} K/W`)
  if (V) console.log(`        ${pk.kind} ${pk.l}×${pk.w}×${pk.h}, Körper allein ${bodyToAir(pk).toFixed(0)} K/W, über die Beine ${(100 * r.rthJA! / r.rb).toFixed(0)} %, ${src}`)
}

console.log('=== Anteil der Beine: gleiche Widerstände mit Kupfer- und Stahldraht')
{
  // 1/R = G_Körper + G_Draht. Stahl leitet schlechter als Kupfer, aber nicht gar nicht: G_Draht(Cu) ≥ 1/R_Cu − 1/R_FeCu.
  // Vishay 28729: PR02 75 (Cu) und 115 K/W (FeCu), PR03 60 und 75 K/W
  const min2 = 1 - 75 / 115, min3 = 1 - 60 / 75
  const f = tht('Resistor_THT:R_Axial_DIN0411_L9.9mm_D3.6mm_P15.24mm_Horizontal', row(2, 15.24), 'R1', '10k', 1), r = resolvePart(f, classify(f)), legs = r.rthJA! / r.rb
  ok(legs >= min2 && legs >= min3, `über die Beine ${(100 * legs).toFixed(0)} %, gemessen mindestens ${(100 * min2).toFixed(0)} % (PR02) und ${(100 * min3).toFixed(0)} % (PR03) – früher 15 %`)
}

console.log('=== Körper allein an die Luft')
{
  // Kugel gleicher Oberfläche nach Churchill (Incropera, Gl. 9.35): Nu_D = 2 + 0,589·Ra^¼/(1 + (0,469/Pr)^(9/16))^(4/9)
  const sphere = (A: number) => { const D = Math.sqrt(A / Math.PI), a = air(70), ra = 9.80665 * 60 * D ** 3 / (343.15 * a.nu * a.alpha); return 1 / (((2 + 0.589 * ra ** 0.25 / (1 + (0.469 / a.pr) ** (9 / 16)) ** (4 / 9)) * a.k / D + hRad(0.9, 100, 40)) * A) }
  for (const [l, w, h] of [[4, 4, 4], [10, 10, 10], [10, 4.6, 15], [20, 5, 25]]) {
    const got = bodyToAir({ l, w, h }), ref = sphere(2e-6 * ((l + w) * h + l * w))
    ok(Math.abs(got / ref - 1) < 0.12, `${l} × ${w} × ${h} mm: ${got.toFixed(0)} K/W, Kugel gleicher Oberfläche ${ref.toFixed(0)} (${pct(got / ref - 1)})`)
  }
}

console.log('=== Eigene Angaben und Kühlkörper')
{
  const f = tht('Package_TO_SOT_THT:TO-220-3_Vertical', row(3, 2.54), 'Q1', 'XYZ1'), pk = classify(f)
  const own = resolvePart(f, pk, { XYZ1: { rthJA: 48, rthJC: 1.5 } })
  ok(own.rthJA === 48 && own.rth.inputs![0].trust === 'eingabe' && !own.rth.inputs![0].ask, 'eingetragenes RθJA gilt und wird nicht nachgefragt')
  const sink = resolvePart(f, pk, { XYZ1: { rthJA: 48, rthJC: 1.5 } }, 'to220-m')
  ok(Math.abs(sink.ra - 18) < 1e-9 && Math.abs(sink.rb - own.rb) < 1e-9, `mit Kühlkörper 16 K/W: ${sink.ra} K/W zur Luft, Weg über die Beine unverändert`)
  ok(own.uRb < resolvePart({ ...f, lib: 'Package_DIP:DIP-8_W7.62mm', pads: tht('x', dip(8)).pads }, classify(tht('Package_DIP:DIP-8_W7.62mm', dip(8)))).uRb, 'geschätzte Werte sind unsicherer als eingetragene')
}
console.log(failed ? `\n${failed} FEHLER` : '\nalles in Ordnung')
if (failed) process.exit(1)
