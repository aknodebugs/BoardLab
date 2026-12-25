// Altium: Lagenaufbau aus Board6. Die Kupferlagen hängen über LAYER<n>NEXT aneinander; Versorgungsebenen (39–54) stehen
// darin zwischen den Signallagen (1 = oben, 2–31 = innen, 32 = unten).
import type { StackupRef, Dielectric } from '../stackup'
import { matchStackup } from '../stackup'
import { INNER_CU, OUTER_CU } from '../edit/layers'
import { num, unit, type Props } from './pcbFile'

const NAMES: Record<number, string> = { 1: 'F.Cu', 32: 'B.Cu', 33: 'F.SilkS', 34: 'B.SilkS', 35: 'F.Paste', 36: 'B.Paste', 37: 'F.Mask', 38: 'B.Mask', 55: 'DrillGuide', 56: 'Keepout', 73: 'DrillDrawing', 74: 'Multi' }

export interface PcbStack {
  copperLayers: string[]; copperThickness: Record<string, number>; thickness: number; stackup?: StackupRef
  /** Versorgungsebenen: Nummer der Lage in der Datei → Name auf der Platine */
  planes: { id: number; layer: string }[]
  /** Lagen-Nummer der Datei → Lagenname */
  name(id: number): string
  /** Lagenname, wie er in Altium steht (klein geschrieben) → Lagenname hier */
  byName: Map<string, string>
  warnings: string[]
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const de = (v: number, n = 2) => v.toLocaleString('de-DE', { maximumFractionDigits: n })

export function readStack(bp: Props): PcbStack {
  const warnings: string[] = [], chain: number[] = []
  for (let id = 1; id > 0 && id <= 54 && !chain.includes(id) && bp[`LAYER${id}NAME`] !== undefined && !(id > 32 && id < 39);) { chain.push(id); id = Math.round(num(bp[`LAYER${id}NEXT`], 0)) }
  const ok = chain.length >= 2, ids = ok ? chain : [1, 32]
  const cu = new Map<number, string>()
  ids.forEach((id, i) => cu.set(id, i === 0 ? 'F.Cu' : i === ids.length - 1 ? 'B.Cu' : `In${i}.Cu`))
  const copperLayers = [...cu.values()], copperThickness: Record<string, number> = {}
  ids.forEach((id, i) => { const t = unit(bp[`LAYER${id}COPTHICK`], 0); copperThickness[cu.get(id)!] = t > 0.001 ? r4(t) : i === 0 || i === ids.length - 1 ? OUTER_CU : INNER_CU })

  // Schichten zwischen den Kupferlagen
  const diel: Dielectric[] = ok ? ids.slice(0, -1).map(id => {
    const h = unit(bp[`LAYER${id}DIELHEIGHT`], 0), er = num(bp[`LAYER${id}DIELCONST`], 0), material = (bp[`LAYER${id}DIELMATERIAL`] ?? '').trim()
    return { kind: Math.round(num(bp[`LAYER${id}DIELTYPE`], 1)) === 2 || /prepreg|pp-|7628|2116|1080|3313/i.test(material) ? 'prepreg' as const : 'core' as const, ...(material ? { material } : {}), h: r4(h), er: er >= 1.5 ? er : 4.5 }
  }) : []
  const known = diel.length > 0 && diel.every(d => d.h > 0.005)
  const sum = copperLayers.reduce((s, l) => s + copperThickness[l], 0) + diel.reduce((s, d) => s + d.h, 0)
  // Wer den Lagenaufbau in Altium nie angefasst hat, hat dort 12,6 mil Kern und 2,8 mil Prepreg stehen – das ist keine echte Angabe
  const untouched = known && diel.every(d => Math.abs(d.h - 0.32004) < 2e-3 || Math.abs(d.h - 0.07112) < 2e-3)
  let thickness = 1.6, stackup: StackupRef | undefined
  if (known && !untouched && sum >= 0.15 && sum < 10) {
    // auf das übliche Nennmaß runden, wenn es auf 5 % passt (der Aufbau nennt Kupfer und Laminat ohne Lack)
    const nom = [0.4, 0.6, 0.8, 1, 1.2, 1.6, 2, 2.4, 3.2].find(n => Math.abs(n - sum) <= 0.05 * n)
    thickness = nom ?? Math.round(sum * 1000) / 1000
    stackup = matchStackup(copperLayers.length, diel) ?? { id: 'altium', diel }
  } else if (untouched) warnings.push(`Der Lagenaufbau in Altium steht auf den Vorgabewerten (zusammen ${de(sum)} mm). BoardLab nimmt 1,6 mm und den üblichen Aufbau an. Die echte Dicke bitte in Altium im Layer Stack Manager oder hier im Lagen-Dialog eintragen.`)
  else warnings.push('Die Datei nennt keine Dicke für den Lagenaufbau. BoardLab nimmt 1,6 mm und den üblichen Aufbau an.')

  const name = (id: number): string => cu.get(id) ?? NAMES[id] ?? (id >= 2 && id <= 31 ? `Mid${id - 1}` : id >= 39 && id <= 54 ? `Plane${id - 38}` : id >= 57 && id <= 72 ? `Mech${id - 56}` : `Altium${id}`)
  const byName = new Map<string, string>()
  for (let id = 1; id <= 82; id++) { const n = bp[`LAYER${id}NAME`]; if (n) byName.set(n.trim().toLowerCase(), name(id)) }
  // feste Namen der Abfragesprache gelten immer
  for (const [n, id] of [['top layer', 1], ['bottom layer', 32], ['multi-layer', 74], ['keep-out layer', 56]] as const) if (!byName.has(n)) byName.set(n, name(id))
  return { copperLayers, copperThickness, thickness, stackup, planes: ids.filter(id => id >= 39).map(id => ({ id: id - 38, layer: cu.get(id)! })), name, byName, warnings }
}
