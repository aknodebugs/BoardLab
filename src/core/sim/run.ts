// Einstieg für den Löser: rechnet im Rust-Kern, wenn er da ist, sonst in TypeScript (bitgleiches Ergebnis).
import { simNative } from '../native/kernels'
import { compile, type SimNetlist } from './netlist'
import { packOptions, runSimTs, type SimOptions, type SimRun } from './engine'

export type { SimOptions, SimRun } from './engine'

/**
 * Netz rechnen. probes: Signalnummern (< Knotenzahl = Knotenspannung, sonst Strom des Elements Index − Knotenzahl, Richtung a → b).
 * tstop = 0: nur Gleichstrom-Arbeitspunkt (eine Zeile). native: false erzwingt TypeScript (Vergleichstests).
 */
export function runSim(nl: SimNetlist, o: SimOptions, probes: number[], native = true): SimRun & { engine: 'rust' | 'ts' } {
  const c = compile(nl), opts = packOptions(o, c, probes.length), pr = Int32Array.from(probes)
  if (native) { const r = simNative(c, opts, pr); if (r) return { ...r, engine: 'rust' } }
  return { ...runSimTs(c, opts, pr), engine: 'ts' }
}

/** Signalnummer einer Netzspannung (Knotenname) oder eines Elementstroms (Bauteilkennung; bei mehreren Elementen das erste Hauptelement) */
export function nodeSignal(nl: SimNetlist, net: string): number | undefined { const i = nl.nodes.indexOf(net); return i >= 0 ? i : undefined }
export function currentSignal(nl: SimNetlist, ref: string): number | undefined {
  const i = nl.elems.findIndex(e => e.ref === ref && !e.meta?.aux)
  return i >= 0 ? nl.nodes.length + i : undefined
}
