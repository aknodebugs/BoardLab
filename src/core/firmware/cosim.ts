// Gemeinsame Simulation von Firmware und Schaltung.
// Die Schaltung wird in Schritten gerechnet, die an den Flanken der PWM-Signale ausgerichtet sind –
// so stimmt der Tastgrad exakt, auch wenn nur wenige Schritte je Periode gerechnet werden.
// Aufgezeichnet werden Mittelwerte je Abtastintervall: grobe Zeitfenster zeigen dadurch den Mittelwert
// eines PWM-Signals (z. B. eine Dimmkurve) statt zufälliger Abtastpunkte.
import type { Board } from '../model'
import type { PkgInfo } from '../packages'
import type { PartLibrary } from '../parts/resolve'
import { CircuitSim, dc, nextEdge, type Elem, type SimResult } from '../circuit/sim'
import { buildCircuit, type BoardSim, type BuiltCircuit, type CircuitConfig } from '../circuit/build'
import type { Kern, Programm } from './kern'
import { baueKern } from './kerne'
import { gpioLabel, targetOf } from './target'

type VElem = Extract<Elem, { t: 'V' }>

export class CoSim {
  sim: CircuitSim
  fw?: Kern
  serial: string[] = []
  private acc: Float64Array; private accI: Float64Array; private accT = 0
  pSum: Float64Array; pTime = 0

  constructor(public built: BuiltCircuit, programm?: Programm) {
    this.sim = new CircuitSim(built.circuit)
    const c = built.circuit
    this.acc = new Float64Array(c.nodes.length); this.accI = new Float64Array(c.elems.length); this.pSum = new Float64Array(c.elems.length)
    if (programm) {
      const byGpio = new Map<number, { el: VElem; node: number }>()
      // Sitzen mehrere Controller auf der Platine, gehört das Programm nur einem; die Pins der anderen bleiben hochohmig
      const eigene = built.pins.filter(p => p.ref === (built.controller ?? built.pins[0]?.ref))
      for (const p of eigene) if (p.gpio !== undefined && p.elem !== undefined) byGpio.set(p.gpio, { el: c.elems[p.elem] as VElem, node: p.node })
      const vio = eigene[0]?.vio ?? 3.3
      const missing = new Set<number>(), target = targetOf(built.parts.find(p => p.ref === eigene[0]?.ref)?.value ?? '')
      if (target.fremd) this.serial.push('[Simulation] Diesen Controller kennt BoardLab nicht. Gerechnet wird mit allgemeinen Werten für 32 Bit; Zeiten, Zahlenbereiche und Pinnamen können abweichen.')
      /** Spannung an Pins, die auf der Platine nirgends hinführen: der eigene Pegel oder der Pull-up */
      const frei = new Map<number, number>()
      this.fw = baueKern(programm, {
        vio,
        // Breite von int, Auflösung von analogRead() und PWM-Vorgaben richten sich nach dem Controller der Platine
        target,
        drive: (gpio, wave, pull) => {
          const p = byGpio.get(gpio)
          if (!p) { frei.set(gpio, wave ? wave.kind === 'dc' ? wave.v1 : 0 : pull === 'up' ? vio : 0); if (!missing.has(gpio)) { missing.add(gpio); this.serial.push(`[Simulation] ${gpioLabel(gpio, target)} ist auf der Platine nicht angeschlossen.`) } return }
          if (wave) { p.el.wave = wave; p.el.rs = 30 }
          else if (pull) { p.el.wave = dc(pull === 'up' ? vio : 0); p.el.rs = 45e3 }
          else { p.el.wave = dc(0); p.el.rs = 1e9 }
        },
        read: gpio => { const p = byGpio.get(gpio); return p ? this.sim.v(p.node) : frei.get(gpio) ?? 0 },
        da: gpio => byGpio.has(gpio),
        log: text => { this.serial.push(text); if (this.serial.length > 400) this.serial.splice(0, this.serial.length - 400) }
      })
      // setup() läuft vor dem Arbeitspunkt, damit die Pins ihre Startzustände haben
      this.fw.resume()
    }
    this.sim.operatingPoint()
  }

  /** Die letzte Rechnung brach ab, weil die Schritte ausgingen, nicht die Zeit */
  spent = false
  /** Bis tEnd rechnen; gibt die Mittelwerte seit dem letzten Aufruf zurück (Knotenspannungen, Elementströme). stop: vorher aufhören, sim.time sagt, wo */
  advance(tEnd: number, dtMax: number, stop?: () => boolean): { v: Float64Array; i: Float64Array } {
    const { sim, fw } = this, c = this.built.circuit
    let guard = 0; this.spent = false
    while (sim.time < tEnd - 1e-12) {
      if (guard++ >= STEPS) { this.spent = true; break }
      // Bei schnellen PWM-Signalen kostet schon ein einziger Abschnitt Minuten
      if ((guard & 255) === 0 && stop?.()) break
      if (fw && !fw.dead && fw.due <= sim.time + 1e-12) {
        fw.resume(sim.time)
        // Jeder Schritt der Firmware kostet Zeit, deshalb kommt die Schaltung auch bei Endlosschleifen wieder dran
        if (!fw.dead && fw.due <= sim.time + 1e-12) continue
      }
      let next = Math.min(tEnd, sim.time + dtMax)
      if (fw && !fw.dead) next = Math.min(next, fw.due)
      for (const e of c.elems) if (e.t === 'V' && e.wave.kind === 'pwm' && e.rs < 1e6) { const t = nextEdge(e.wave, sim.time); if (t < next) next = t }
      const h = Math.max(next - sim.time, 2e-9)
      sim.step(h)
      fw?.poll(sim.time)
      // Mittelwerte über den Schritt, nicht der Wert am Schrittende: sonst kippt der Mittelwert mit der Lage der PWM-Flanken
      for (let n = 1; n < c.nodes.length; n++) this.acc[n] += sim.vAvg[n] * h
      for (let k = 0; k < c.elems.length; k++) { this.accI[k] += sim.iAvg[k] * h; this.pSum[k] += sim.pow[k] * h }
      this.accT += h; this.pTime += h
    }
    const v = new Float64Array(c.nodes.length), i = new Float64Array(c.elems.length), T = this.accT || 1
    for (let n = 1; n < v.length; n++) v[n] = this.acc[n] / T
    for (let k = 0; k < i.length; k++) i[k] = this.accI[k] / T
    this.acc.fill(0); this.accI.fill(0); this.accT = 0
    return { v, i }
  }
  /** Mittlere Leistung je Element seit dem letzten Abruf. */
  takePower(): Float64Array {
    const p = Float64Array.from(this.pSum, x => x / (this.pTime || 1))
    this.pSum.fill(0); this.pTime = 0
    return p
  }
}

/** So viele Schritte höchstens je Abschnitt */
const STEPS = 2_000_000
/** Größter sinnvoller Schritt außerhalb von PWM-Flanken. */
export const stepLimit = (duration: number) => duration / 1200

export interface FirmwareRun extends BoardSim { serial: string[]; fwError: string; usedPins: number[]; /** Eingänge, bei denen sich nicht entscheiden lässt, ob das Programm sie auswertet */ maybePins?: number[]; /** warum vor dem Ende Schluss war: abgebrochen oder zu viele Schritte je Abschnitt */ cutBy?: 'stop' | 'steps' }

/** Zeitfenster rechnen, mit oder ohne Firmware. stop: vorzeitig beenden; duration im Ergebnis sagt, wie weit gerechnet ist. */
export function runBoard(board: Board, pkgs: Map<string, PkgInfo>, lib: PartLibrary, cfg: CircuitConfig, duration: number, programm?: Programm, onProgress?: (f: number) => void, stop?: () => boolean): FirmwareRun {
  const t0 = Date.now()
  const built = buildCircuit(board, pkgs, lib, cfg, !!programm)
  const co = new CoSim(built, programm)
  const c = built.circuit, N = 1200, dtS = duration / N
  let t = new Float32Array(N), v = c.nodes.map(() => new Float32Array(N)), i = c.elems.map(() => new Float32Array(N))
  let cutBy: FirmwareRun['cutBy']; const cut = (n: number, until: number) => { cutBy = co.spent ? 'steps' : 'stop'; t = t.slice(0, n); v = v.map(x => x.slice(0, n)); i = i.map(x => x.slice(0, n)); duration = until }
  const dtMax = stepLimit(duration)
  for (let k = 0; k < N; k++) {
    if (k && stop?.()) { cut(k, k * dtS); break }
    const s = co.advance((k + 1) * dtS, dtMax, stop), end = Math.min(co.sim.time, (k + 1) * dtS), short = end < (k + 1) * dtS - 1e-12
    t[k] = short ? (k * dtS + end) / 2 : (k + 0.5) * dtS
    for (let n = 1; n < c.nodes.length; n++) v[n][k] = s.v[n]
    for (let e = 0; e < c.elems.length; e++) i[e][k] = s.i[e]
    // mitten im Abschnitt beendet: Er zählt, so weit er gerechnet ist
    if (short) { cut(k + 1, end); break }
    if (k % 40 === 0) onProgress?.(k / N)
  }
  const pAvg = co.takePower()
  const result: SimResult = { t, v, i, pAvg, failed: co.sim.failed, ms: Date.now() - t0 }
  const power: Record<string, number> = {}
  for (const p of built.parts) { let s = 0; for (const e of p.elems) s += pAvg[e] * (p.lossFactor ?? 1); if (s > 1e-6) power[p.ref] = s }
  onProgress?.(1)
  return { built, result, duration, power, serial: co.serial, fwError: co.fw?.error ?? '', usedPins: [...(co.fw?.usedPins ?? [])], ...(co.fw?.maybePins?.size ? { maybePins: [...co.fw.maybePins] } : {}), ...(cutBy ? { cutBy } : {}) }
}
