// Grenzwerte der Fertigungs- und Bestückungsprüfung mit Fundstelle. Jede Zahl stammt von der genannten Seite; was dort nicht
// steht, heißt „Richtwert" und führt nur zu einem Hinweis. Normen sind nur benannt, ihr Text wurde nicht eingesehen.
import type { PkgInfo } from '../packages'

export interface Limit { v: number; source: string }
const READ = 'abgelesen 2026-12-25'
export const SRC = {
  jlcPcb: `jlcpcb.com/capabilities/pcb-capabilities, ${READ}`,
  jlcGap: `jlcpcb.com/help/article/minimum-spacing-for-smd-components, ${READ}`,
  jlcRail: `jlcpcb.com/help/article/how-to-add-edge-rails-fiducials-for-pcb-assembly-order, ${READ}`,
  jlcVcut: `jlcpcb.com/blog/v-cut-panelization-standards, ${READ}`,
  jlcMouse: `jlcpcb.com/blog/mouse-bite-panelization-guide, ${READ}`,
  jlcFaq: `jlcpcb.com/help/article/common-pcba-after-sales-issues-and-faq, ${READ}`,
  jlcStencil: `jlcpcb.com/blog/stencil-aperture-design-geometry-area-ratio-tips (nennt IPC-7525B), ${READ}`,
  pcbway: `pcbway.com/capabilities.html, ${READ}`,
  pcbwayEdge: `pcbway.com/blog, „PCB Layout Guidelines for Better Soldering Quality", ${READ}`,
  ecGap: `eurocircuits.com, PCB Assembly Guidelines, „Component Clearances", ${READ}`,
  ecTomb: `eurocircuits.com, PCB Assembly Guidelines, „Tombstoning", ${READ}`,
  ecWick: `eurocircuits.com, PCB Assembly Guidelines, „Solder Escape/Wick", ${READ}`,
  screw: 'Kopf nach ISO 4762, Scheibe nach ISO 7089 (Nennmaße)',
  hand: `protoexpress.com, Handlöten: 50 bis 100 mil vom Bauteil zur Lochwand, ${READ}`,
  own: 'Richtwert von BoardLab, keine Vorgabe eines Fertigers'
}

/** Schablone, mit der gerechnet wird: 0,12 mm ist bei JLCPCB ohne Aufpreis zu haben, 0,10 mm die dünnere Wahl für feine Raster */
export const STENCIL = 0.12, STENCIL_THIN = 0.1
/** kleinstes Verhältnis Öffnungsfläche zu Wandfläche, damit sich die Paste aus der Schablone löst (IPC-7525B laut JLCPCB) */
export const AREA_RATIO = 0.66

type Group = 'small' | 'chip' | 'big' | 'qfn' | 'qfp' | 'so' | 'sot' | 'bga' | 'other'
/** Einordnung in die Abstandstabelle von JLCPCB; „other" steht dort nicht */
export function gapGroup(pk: PkgInfo, pins: number): Group {
  const L = Math.max(pk.l, pk.w)
  switch (pk.kind) {
    case 'chipR': case 'chipC': case 'chipL': case 'chipLED': case 'chipF': return L < 1.35 ? 'small' : L < 2.6 ? 'chip' : L < 3.6 ? 'big' : 'other'
    case 'qfn': return 'qfn'
    case 'bga': return 'bga'
    case 'gullwing': return pins <= 6 && L < 3.5 ? 'sot' : Math.abs(pk.l - pk.w) < 0.15 * L && pins > 16 ? 'qfp' : 'so'
    default: return 'other'
  }
}
const ORDER: Group[] = ['small', 'chip', 'big', 'qfn', 'qfp', 'so', 'sot', 'bga']
/** JLCPCB „Minimum Spacing Requirements for SMD Components" in mm, Reihenfolge wie ORDER (0201/0402, 0603/0805, 1206, QFN, QFP, SOP, SOT, BGA) */
const JLC_GAP: number[][] = [
  [0.15, 0.18, 0.25, 1, 0.5, 0.4, 0.2, 1],
  [0.18, 0.18, 0.25, 1, 0.5, 0.4, 0.2, 1],
  [0.25, 0.25, 0.35, 1, 0.5, 0.4, 0.2, 1],
  [1, 1, 1, 1, 1, 1, 1, 1.5],
  [0.5, 0.5, 0.5, 1, 1.25, 1.25, 1, 1.5],
  [0.4, 0.4, 0.4, 1, 1.25, 0.5, 0.4, 1],
  [0.2, 0.2, 0.2, 1, 1, 0.4, 0.4, 1],
  [1, 1, 1, 1.5, 1.5, 1, 1, 2]
]
export function jlcGap(a: Group, b: Group): number | undefined {
  const i = ORDER.indexOf(a), k = ORDER.indexOf(b)
  return i < 0 || k < 0 ? undefined : JLC_GAP[i][k]
}
/** Eurocircuits „Component Clearances": 0,25 mm; Teile unter 0603 0,15 mm; Stecker, Becherelkos und Quarze 0,5 mm; BGA 1 mm */
export function ecGap(a: { pk: PkgInfo; g: Group }, b: { pk: PkgInfo; g: Group }): number {
  const one = (p: { pk: PkgInfo; g: Group }) => p.g === 'bga' ? 1 : ['connector', 'usb', 'header', 'socket', 'terminal', 'jack', 'rj45', 'sdcard', 'elecSMD', 'elecTHT', 'crystalSMD', 'crystalTHT'].includes(p.pk.kind) ? 0.5 : p.g === 'small' ? 0.15 : 0.25
  return Math.max(one(a), one(b))
}

/** Schraubengrößen: ab welcher Bohrung, Kopf (ISO 4762) und Scheibe (ISO 7089) in mm */
export const SCREW_SIZES = [
  { name: 'M2', from: 2, head: 3.8, washer: 5 }, { name: 'M2,5', from: 2.6, head: 4.5, washer: 6 }, { name: 'M3', from: 3, head: 5.5, washer: 7 },
  { name: 'M4', from: 4, head: 7, washer: 9 }, { name: 'M5', from: 5, head: 8.5, washer: 10 }, { name: 'M6', from: 6, head: 10, washer: 12 }
]
/** Schraube, die durch das Loch passt; größer als 7 mm oder kleiner als 2 mm ist keine erkennbare Schraubengröße */
export const screwFor = (drill: number) => drill > 7 ? undefined : [...SCREW_SIZES].reverse().find(s => drill >= s.from - 0.01)
