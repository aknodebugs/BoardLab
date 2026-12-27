// Messwerte aus einem Signalverlauf (wie die Messfunktionen eines Oszilloskops) und
// Prüfung der simulierten Belastung gegen die Datenblatt-Grenzwerte.
import type { Board } from '../model'
import type { PkgInfo } from '../packages'
import type { Finding } from '../checks'
import { resolvePart, type PartLibrary } from '../parts/resolve'
import type { BuiltCircuit } from './build'

/** mean und rms: über ganze Perioden, wenn eine Frequenz erkannt ist (sonst hinge der Wert davon ab, wo das Fenster endet), sonst über das ganze Fenster; nach der Zeit gewichtet */
export interface Measurement { mean: number; min: number; max: number; pp: number; rms: number; freq?: number; duty?: number; last: number }

export function measure(t: ArrayLike<number>, y: ArrayLike<number>): Measurement {
  const n = Math.min(t.length, y.length)
  if (!n) return { mean: 0, min: 0, max: 0, pp: 0, rms: 0, last: 0 }
  let min = Infinity, max = -Infinity, bad = false
  for (let k = 0; k < n; k++) { const v = y[k]; if (v < min) min = v; if (v > max) max = v; if (!Number.isFinite(v)) bad = true }
  // eine Lücke im Verlauf macht jeden Messwert ungültig (Anzeige „–")
  if (bad) return { mean: NaN, min: NaN, max: NaN, pp: NaN, rms: NaN, last: y[n - 1] }
  const m: Measurement = { mean: y[0], min, max, pp: max - min, rms: Math.abs(y[0]), last: y[n - 1] }
  let from = t[0], to = t[n - 1]
  // Frequenz und Tastgrad über Durchgänge durch die Mitte, mit Hysterese gegen Rauschen
  const mid = (min + max) / 2, hy = (max - min) * 0.1
  // nur echte Wechselsignale auswerten – die Restwelligkeit einer Versorgung ist keine „Frequenz"
  if (max - min > Math.max(1e-4, 0.02 * Math.max(Math.abs(max), Math.abs(min)))) {
    // Eine Flanke zählt erst, wenn sie das Hysterese-Band ganz durchquert; ihr Zeitpunkt ist der letzte Durchgang durch die Mitte davor,
    // zwischen den beiden Punkten interpoliert, die ihn einschließen (bei langsamen Flanken liegt er viele Punkte vor dem Band-Ende)
    const rises: number[] = [], falls: number[] = []
    let state = y[0] > mid ? 1 : 0, up = NaN, down = NaN
    for (let k = 1; k < n; k++) {
      const a = y[k - 1], b = y[k], cross = () => t[k - 1] + (t[k] - t[k - 1]) * (mid - a) / (b - a)
      if (a <= mid && b > mid) up = cross()
      else if (a >= mid && b < mid) down = cross()
      if (state === 0 && b > mid + hy) { state = 1; if (up === up) rises.push(up) }
      else if (state === 1 && b < mid - hy) { state = 0; if (down === down) falls.push(down) }
    }
    if (rises.length >= 2) {
      const t0 = rises[0], t1 = rises[rises.length - 1], T = (t1 - t0) / (rises.length - 1)
      if (T > 0) {
        m.freq = 1 / T
        // Tastgrad aus denselben Flanken: Summe der Zeiten von jeder steigenden bis zur folgenden fallenden Flanke über ganze Perioden
        let high = 0
        for (let i = 0; i + 1 < rises.length; i++) { const f = falls.find(x => x > rises[i]); if (f !== undefined && f <= rises[i + 1]) high += f - rises[i] }
        m.duty = high / (t1 - t0)
        from = t0; to = t1
      }
    }
  }
  // Mittelwert und Effektivwert: Verlauf zwischen den Punkten geradlinig, Randstücke anteilig
  let T = 0, sum = 0, sq = 0
  for (let k = 1; k < n; k++) {
    const dt = t[k] - t[k - 1], a = Math.max(from, t[k - 1]), b = Math.min(to, t[k])
    if (!(dt > 0) || !(b > a)) continue
    const s = (y[k] - y[k - 1]) / dt, ya = y[k - 1] + s * (a - t[k - 1]), yb = y[k - 1] + s * (b - t[k - 1])
    T += b - a; sum += (ya + yb) / 2 * (b - a); sq += (ya * ya + ya * yb + yb * yb) / 3 * (b - a)
  }
  if (T > 0) { m.mean = sum / T; m.rms = Math.sqrt(sq / T) }
  return m
}

/** Zahl mit SI-Vorsatz, deutsche Schreibweise. */
export function si(v: number, unit: string, digits = 3): string {
  if (!Number.isFinite(v)) return '–'
  // erst runden, dann den Vorsatz wählen: 999,95 V sind 1 kV, nicht „1.000 V"
  const x = +v.toPrecision(digits), a = Math.abs(x)
  if (a < 1e-12) return `0 ${unit}`
  const [f, p] = a >= 1e6 ? [1e6, 'M'] : a >= 1e3 ? [1e3, 'k'] : a >= 1 ? [1, ''] : a >= 1e-3 ? [1e-3, 'm'] : a >= 1e-6 ? [1e-6, 'µ'] : [1e-9, 'n']
  return `${(+(x / (f as number)).toPrecision(digits)).toLocaleString('de-DE', { maximumFractionDigits: 3, useGrouping: false })} ${p}${unit}`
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
    const ip = Math.max(0, ...p.elems.filter(e => built.circuit.elems[e]?.t !== 'C').map(e => peak(i[e]))) // Umladeströme der eigenen Kapazitäten sind kein Laststrom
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
