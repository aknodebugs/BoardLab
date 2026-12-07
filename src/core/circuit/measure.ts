// Messwerte aus einem Signalverlauf (wie die Messfunktionen eines Oszilloskops) und
// Prüfung der simulierten Belastung gegen die Datenblatt-Grenzwerte.
import type { Board } from '../model'
import type { PkgInfo } from '../packages'
import type { Finding } from '../checks'
import { resolvePart, type PartLibrary } from '../parts/resolve'
import type { BuiltCircuit } from './build'

export interface Measurement { mean: number; min: number; max: number; pp: number; rms: number; freq?: number; duty?: number; last: number }

export function measure(t: ArrayLike<number>, y: ArrayLike<number>): Measurement {
  const n = Math.min(t.length, y.length)
  if (!n) return { mean: 0, min: 0, max: 0, pp: 0, rms: 0, last: 0 }
  let min = Infinity, max = -Infinity, sum = 0, sq = 0
  for (let k = 0; k < n; k++) { const v = y[k]; if (v < min) min = v; if (v > max) max = v; sum += v; sq += v * v }
  const m: Measurement = { mean: sum / n, min, max, pp: max - min, rms: Math.sqrt(sq / n), last: y[n - 1] }
  // Frequenz und Tastgrad über Durchgänge durch die Mitte, mit Hysterese gegen Rauschen
  const mid = (min + max) / 2, hy = (max - min) * 0.1
  // nur echte Wechselsignale auswerten – die Restwelligkeit einer Versorgung ist keine „Frequenz"
  if (max - min > Math.max(1e-4, 0.02 * Math.max(Math.abs(max), Math.abs(min)))) {
    const rises: number[] = []
    let state = y[0] > mid ? 1 : 0, high = 0
    for (let k = 1; k < n; k++) {
      if (state === 0 && y[k] > mid + hy) { state = 1; rises.push(t[k - 1] + (t[k] - t[k - 1]) * (mid - y[k - 1]) / (y[k] - y[k - 1] || 1)) }
      else if (state === 1 && y[k] < mid - hy) state = 0
    }
    if (rises.length >= 2) {
      const T = (rises[rises.length - 1] - rises[0]) / (rises.length - 1)
      if (T > 0) {
        m.freq = 1 / T
        const t0 = rises[0], t1 = rises[rises.length - 1]
        let tot = 0
        for (let k = 1; k < n; k++) if (t[k] > t0 && t[k] <= t1) { const dt = t[k] - t[k - 1]; tot += dt; if (y[k] > mid) high += dt }
        if (tot > 0) m.duty = high / tot
      }
    }
  }
  return m
}

/** Zahl mit SI-Vorsatz, deutsche Schreibweise. */
export function si(v: number, unit: string, digits = 3): string {
  if (!Number.isFinite(v)) return '–'
  const a = Math.abs(v)
  if (a < 1e-12) return `0 ${unit}`
  const [f, p] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : [1e-9, 'n']
  return `${(+(v / (f as number)).toPrecision(digits)).toLocaleString('de-DE')} ${p}${unit}`
}

/** Spitzenstrom je Element im Zeitfenster. */
const peak = (a: ArrayLike<number> | undefined) => { let m = 0; if (a) for (let k = 0; k < a.length; k++) { const v = Math.abs(a[k]); if (v > m) m = v } return m }

export function simChecks(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, built: BuiltCircuit, i: ArrayLike<number>[], power: Record<string, number>): Finding[] {
  const out: Finding[] = []
  const f2 = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 })
  for (const p of built.parts) {
    const f = board.footprints.find(x => x.ref === p.ref), pk = pkgs.get(p.ref)
    if (!f || !pk || !p.elems.length) continue
    const r = resolvePart(f, pk, lib), d = r.data
    const ip = Math.max(...p.elems.map(e => peak(i[e])))
    const P = power[p.ref] ?? 0
    const lim = (what: string, actual: number, max: number | undefined, unit: string) => {
      if (max === undefined || !(actual > 0)) return
      if (actual > max) out.push({ severity: 'error', category: 'Bauteile', title: `${p.ref} (${d?.mpn ?? f.value}): ${what} überschritten`, detail: `Simuliert ${f2(actual)} ${unit}, zulässig ${f2(max)} ${unit}.`, refs: [p.ref] })
      else if (actual > max * 0.8) out.push({ severity: 'warn', category: 'Bauteile', title: `${p.ref} (${d?.mpn ?? f.value}): ${what} zu ${Math.round(actual / max * 100)} % ausgenutzt`, detail: `Simuliert ${f2(actual)} ${unit}, zulässig ${f2(max)} ${unit}.`, refs: [p.ref] })
    }
    if (d?.cls === 'mosfet') lim('Drainstrom', ip, d.idMax, 'A')
    if (d?.cls === 'bjt') { lim('Kollektorstrom', ip, d.icMax, 'A'); lim('Verlustleistung', P, d.ptot, 'W') }
    if (d?.cls === 'diode') lim('Durchlassstrom', ip, d.ifMax, 'A')
    if (d?.cls === 'ldo' || d?.cls === 'switcher') lim('Ausgangsstrom', ip, d.ioutMax, 'A')
    if (/^LED/.test(p.model) && ip > 0.025) out.push({ severity: ip > 0.04 ? 'error' : 'warn', category: 'Bauteile', title: `${p.ref}: LED-Strom ${f2(ip * 1000)} mA`, detail: 'Übliche Anzeige-LEDs vertragen 20 mA Dauerstrom. Vorwiderstand vergrößern.', refs: [p.ref] })
    if (r.ratedPower && P > r.ratedPower * 0.6) out.push({ severity: P > r.ratedPower ? 'error' : 'warn', category: 'Bauteile', title: `${p.ref}: Widerstand zu ${Math.round(P / r.ratedPower * 100)} % ausgelastet`, detail: `Simuliert ${f2(P)} W bei ${f2(r.ratedPower)} W Nennleistung (${pk.label}). Üblich sind höchstens 50–60 %.`, refs: [p.ref] })
  }
  // Controller-Pins: Treiberstrom
  built.circuit.elems.forEach((e, k) => {
    if (e.t !== 'V' || !built.pins.some(q => q.key === e.ref)) return
    const ip = peak(i[k])
    if (ip > 0.02) out.push({ severity: ip > 0.04 ? 'error' : 'warn', category: 'Bauteile', title: `Pin ${e.ref}: ${f2(ip * 1000)} mA Treiberstrom`, detail: 'Controller-Pins liefern meist höchstens 20–40 mA. Treiberstufe oder größeren Vorwiderstand vorsehen.' })
  })
  return out
}
