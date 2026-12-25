// Soll/Ist-Prüfungen („Simulationschecks"): Der Nutzer legt an einem Netz, Bauteilpin oder Bauteil eine Erwartung fest –
// Größe (Spannung, Strom, Leistung), Sollwert mit Toleranz oder Grenzen –, und BoardLab prüft sie gegen das Ergebnis der
// Schaltungssimulation (circuit/build.ts) bzw. – nur für die Leistung eines Bauteils ohne Simulationsmodell – gegen die
// Verlustleistung aus Strom & Wärme. Das Ergebnis ist ✓ / ✗ mit Ist-Wert und Abstand zur Grenze; ist nichts zu ermitteln,
// steht der Grund da („unbekannt"), nie ein erfundener Wert.
//
// Gespeichert werden die Erwartungen im Projekt (Board.checks); das Ergebnis gilt für den Stand, mit dem gerechnet wurde.
// Reine Funktionen ohne React – die Oberfläche rechnet entprellt im Hintergrund neu.
//
// Ein Urteil gibt es nur aus einer gültigen Rechnung: Hat auch nur ein Zeitschritt keine Lösung oder ist ein Wert keine Zahl, ist das
// Ergebnis „unbekannt". Läuft ein Signal am Ende des Fensters noch weg (Filter an einem PWM-Ausgang), wird länger gerechnet; schwingt es
// auch dann nicht ein, ist es ebenfalls „unbekannt".
//
// Ist-Werte (Mittel über das letzte Viertel des Simulationsfensters, bei Gleichspannung der eingeschwungene Wert):
//   Spannung Netz/Pin    Knotenspannung gegen Masse
//   Spannung Bauteil     Spannungsabfall |U(Pad 1) − U(Pad 2)| bei Bauteilen mit zwei Anschlüssen (Sicherung, Shunt …)
//   Strom Bauteil        Betrag des Stroms durch das Simulationselement (Bauteile mit zwei Anschlüssen auch als „Pin")
//   Strom Netz           Betrag des Stroms der Einspeisung („Quelle …"), falls an diesem Netz eine speist
//   Leistung Bauteil     mittlere Verlustleistung der Simulation, sonst der Wert aus Strom & Wärme
import { isPin } from '../model'
import type { Board } from '../model'
import type { PkgInfo } from '../packages'
import type { PartLibrary } from '../parts/resolve'
import { classify } from '../packages'
import { emptyConfig, simulateBoard, SIM_BASIS, type BuiltCircuit, type CircuitConfig } from '../circuit/build'
import type { Basis } from '../calc/basis'
import type { BringupChecklist } from '../bringup/checklist'

export type Quantity = 'V' | 'I' | 'P'
export const QUANTITY: Record<Quantity, { name: string; unit: string }> = {
  V: { name: 'Spannung', unit: 'V' }, I: { name: 'Strom', unit: 'A' }, P: { name: 'Leistung', unit: 'W' }
}
export type CheckTarget =
  | { kind: 'net'; net: string }
  | { kind: 'pin'; ref: string; pad: string }
  | { kind: 'part'; ref: string }

export interface SimCheck {
  id: string
  /** Name zur Anzeige; leer: aus Ziel und Größe gebildet */
  name?: string
  q: Quantity
  target: CheckTarget
  /** Sollwert (V, A, W) – zusammen mit einer Toleranz */
  nom?: number
  /** Toleranz ± absolut (gleiche Einheit wie der Sollwert) */
  tolAbs?: number
  /** Toleranz ± in Prozent des Sollwerts (geht tolAbs vor) */
  tolPct?: number
  /** Grenzen; eine oder beide – gehen dem Sollwert vor */
  min?: number
  max?: number
  /** Herkunft des Sollwerts (Datenblatt, Netzname, Inbetriebnahme-Schritt …) */
  source?: string
  /** true: Schätzung bzw. Richtwert */
  estimated?: boolean
  /** Schritt der Inbetriebnahme-Checkliste, aus dem die Prüfung übernommen wurde */
  from?: string
}

export type CheckStatus = 'ok' | 'fail' | 'unknown'
export interface CheckResult {
  id: string
  status: CheckStatus
  /** Ist-Wert in V, A oder W */
  actual?: number
  /** wirksames Band */
  min?: number
  max?: number
  /** Abstand zur nächsten Grenze: ≥ 0 innerhalb (Reserve), < 0 außerhalb; in der Einheit der Größe */
  margin?: number
  /** woher der Ist-Wert stammt */
  how?: string
  /** Grund, wenn nichts zu ermitteln ist */
  why?: string
}

export const unitOf = (c: SimCheck) => QUANTITY[c.q].unit

/** Wirksames Band einer Prüfung: Grenzen gehen vor, sonst Sollwert ± Toleranz. */
export function checkBand(c: SimCheck): { min?: number; max?: number } {
  if (c.min !== undefined || c.max !== undefined) return { min: c.min, max: c.max }
  if (c.nom === undefined) return {}
  const t = c.tolPct !== undefined ? Math.abs(c.nom) * c.tolPct / 100 : (c.tolAbs ?? 0)
  return { min: c.nom - t, max: c.nom + t }
}
/** Was an einer Prüfung noch fehlt (leer = vollständig) */
export function checkProblem(c: SimCheck): string {
  if (c.target.kind === 'net' && !c.target.net) return 'Ziel fehlt'
  if (c.target.kind !== 'net' && !c.target.ref) return 'Ziel fehlt'
  if (c.target.kind === 'pin' && !c.target.pad) return 'Pin fehlt'
  if (c.target.kind === 'pin' && c.q === 'P') return 'Leistung gibt es nur für Bauteile'
  if (c.target.kind === 'net' && c.q === 'P') return 'Leistung gibt es nur für Bauteile'
  if (c.min === undefined && c.max === undefined && c.nom !== undefined && c.tolPct === undefined && c.tolAbs === undefined) return 'Toleranz fehlt (± absolut oder in Prozent) – oder Grenzen angeben'
  const b = checkBand(c)
  if (b.min === undefined && b.max === undefined) return 'Sollwert mit Toleranz oder Grenzen fehlt'
  if (b.min !== undefined && b.max !== undefined && b.min > b.max) return 'Untergrenze liegt über der Obergrenze'
  return ''
}

/** Klartext des Ziels, z. B. „+3V3", „U1 Pin 4", „F1" */
export function targetText(t: CheckTarget): string { return t.kind === 'net' ? t.net : t.kind === 'pin' ? `${t.ref} Pin ${t.pad}` : t.ref }
export function checkName(c: SimCheck): string { return c.name?.trim() || `${QUANTITY[c.q].name} ${targetText(c.target)}` }

const de = (v: number, d = 3) => String(+v.toPrecision(d)).replace('.', ',')
/** Zahl mit Einheit, z. B. „3,3 V", „120 mA", „45 mW" */
export function fmtQ(v: number, unit: string): string {
  const a = Math.abs(v)
  if (a === 0) return `0 ${unit}`
  if (a >= 1) return `${de(v)} ${unit}`
  if (a >= 1e-3) return `${de(v * 1e3)} m${unit}`
  if (a >= 1e-6) return `${de(v * 1e6)} µ${unit}`
  return `${de(v * 1e9)} n${unit}`
}
/** Soll als Text: „3,3 V ± 5 %" bzw. „4,75 … 5,25 V" */
export function bandText(c: SimCheck): string {
  const u = unitOf(c), b = checkBand(c)
  if (c.min === undefined && c.max === undefined && c.nom !== undefined) {
    const t = c.tolPct !== undefined ? ` ± ${de(c.tolPct)} %` : c.tolAbs ? ` ± ${fmtQ(c.tolAbs, u)}` : ''
    return fmtQ(c.nom, u) + t
  }
  if (b.min !== undefined && b.max !== undefined) return `${fmtQ(b.min, u)} … ${fmtQ(b.max, u)}`
  return b.min !== undefined ? `mindestens ${fmtQ(b.min, u)}` : `höchstens ${fmtQ(b.max!, u)}`
}

/** Prüfung gegen ein Ist. Toleranz gegen Rundung: 1e-9 relativ. */
export function judge(c: SimCheck, actual: number): Pick<CheckResult, 'status' | 'min' | 'max' | 'margin' | 'actual' | 'why'> {
  const b = checkBand(c)
  // ohne Zahl (Ist oder Grenze) gibt es kein Urteil – auch kein „nicht bestanden"
  if (![actual, b.min ?? 0, b.max ?? 0].every(Number.isFinite)) return { status: 'unknown', min: b.min, max: b.max, why: Number.isFinite(actual) ? 'Sollwert oder Grenze ist keine Zahl' : 'Die Rechnung liefert keine gültige Zahl' }
  const eps = 1e-9 * Math.abs(actual) + 1e-15 // nur Rundung; kein fester Wert, denn Ströme liegen auch im nA-Bereich
  const lo = b.min === undefined ? Infinity : actual - b.min, hi = b.max === undefined ? Infinity : b.max - actual
  const margin = Math.min(lo, hi)
  return { status: margin >= -eps ? 'ok' : 'fail', actual, min: b.min, max: b.max, margin: Number.isFinite(margin) ? margin : undefined }
}

// ---------------------------------------------------------------- Auswertung

/** Simulationsergebnis, so wie die Auswertung es braucht (passt zu SimResult und zur Live-Aufnahme) */
export interface ExpectSim { v: ArrayLike<number>[]; i: ArrayLike<number>[]; t?: ArrayLike<number> }
export interface ExpectEnv {
  board: Board
  built?: BuiltCircuit
  sim?: ExpectSim
  /** mittlere Leistung je Bauteil aus der Simulation (W) */
  power?: Record<string, number>
  /** ausgewertetes Viertel des Zeitfensters (ohne Angabe das letzte) */
  quarter?: number
  /** wirksame Verlustleistung je Bauteil aus Strom & Wärme (W) */
  powers?: Record<string, number>
  /** warum es keine gültige Simulation gibt; sim und power fehlen dann */
  error?: string
}

/** Mittel über ein Viertel des Fensters (3 = das letzte) – bei Gleichspannung der eingeschwungene Wert. undefined: kein Verlauf oder keine Zahl darin */
function tailMean(a: ArrayLike<number> | undefined, quarter = 3): number | undefined {
  if (!a || !a.length) return undefined
  const from = Math.floor(a.length * quarter / 4), to = Math.max(from + 1, Math.floor(a.length * (quarter + 1) / 4))
  let s = 0
  for (let k = from; k < to; k++) s += a[k]
  return Number.isFinite(s) ? s / (to - from) : undefined
}
/** Unterscheiden sich die Mittel der letzten beiden Viertel um mehr als 0,5 %, ist das Signal noch nicht eingeschwungen */
const drifts = (a: number, b: number) => Math.abs(a - b) > 0.005 * Math.max(Math.abs(a), Math.abs(b)) + 1e-6

function padNet(board: Board, ref: string, pad: string): { net?: string; err?: string } {
  const f = board.footprints.find(x => x.ref === ref)
  if (!f) return { err: `Bauteil ${ref} gibt es nicht (mehr)` }
  const p = f.pads.find(x => x.num === pad)
  if (!p) return { err: `${ref} hat keinen Pin ${pad}` }
  if (!p.net) return { err: `${ref} Pin ${pad} hängt an keinem Netz` }
  return { net: board.nets[p.net] }
}
const realPads = (board: Board, ref: string) => board.footprints.find(x => x.ref === ref)?.pads.filter(p => isPin(p)) ?? []

function nodeV(env: ExpectEnv, net: string): number | { err: string } {
  const { built, sim } = env
  if (!built || !sim) return { err: env.error ?? 'Keine Simulation vorhanden' }
  if (net === built.ground) return 0
  const n = built.netNode.get(net)
  if (n === undefined) return { err: `Das Netz ${net} kommt in der Simulation nicht vor` }
  if (n === 0) return 0
  const v = tailMean(sim.v[n], env.quarter)
  return v === undefined ? { err: 'Simulation ohne Ergebnis für dieses Netz' } : v
}

/** Ist-Wert einer Prüfung bestimmen: Zahl und Herkunft oder der Grund, warum es keinen gibt. */
export function actualOf(c: SimCheck, env: ExpectEnv): { v: number; how: string } | { why: string } {
  const t = c.target
  const { board } = env
  const SIM = 'Simulation'
  if (c.q === 'V') {
    if (t.kind === 'net') { const r = nodeV(env, t.net); return typeof r === 'number' ? { v: r, how: SIM } : { why: r.err } }
    if (t.kind === 'pin') {
      const p = padNet(board, t.ref, t.pad); if (!p.net) return { why: p.err! }
      const r = nodeV(env, p.net); return typeof r === 'number' ? { v: r, how: `${SIM}, Netz ${p.net}` } : { why: r.err }
    }
    const pads = realPads(board, t.ref)
    if (!board.footprints.some(f => f.ref === t.ref)) return { why: `Bauteil ${t.ref} gibt es nicht (mehr)` }
    if (pads.length !== 2) return { why: `Spannungsabfall gibt es nur bei Bauteilen mit zwei Anschlüssen (${t.ref} hat ${pads.length}) – Netz oder Pin wählen` }
    const nets = pads.map(p => p.net ? board.nets[p.net] : '')
    if (!nets[0] || !nets[1]) return { why: `${t.ref} hat einen Anschluss ohne Netz` }
    const a = nodeV(env, nets[0]), b = nodeV(env, nets[1])
    if (typeof a !== 'number') return { why: a.err }
    if (typeof b !== 'number') return { why: b.err }
    return { v: Math.abs(a - b), how: `${SIM}, Spannungsabfall ${nets[0]} → ${nets[1]}` }
  }
  if (c.q === 'I') {
    const { built, sim } = env
    if (!built || !sim) return { why: env.error ?? 'Keine Simulation vorhanden' }
    if (t.kind === 'net') {
      const k = built.circuit.elems.findIndex(e => e.t === 'V' && e.ref === `Quelle ${t.net}`)
      if (k < 0) return { why: `An ${t.net} speist keine Quelle ein – Strom am Bauteil wählen oder im Messen-Tab unter „Anschlüsse" eine Einspeisung festlegen` }
      const a = tailMean(sim.i[k], env.quarter); return a === undefined ? { why: 'Simulation ohne Ergebnis' } : { v: Math.abs(a), how: `${SIM}, Strom der Einspeisung` }
    }
    const ref = t.ref
    if (!board.footprints.some(f => f.ref === ref)) return { why: `Bauteil ${ref} gibt es nicht (mehr)` }
    if (t.kind === 'pin') {
      const n = realPads(board, ref).length
      if (n !== 2) return { why: `Strom an einem einzelnen Pin gibt es nur bei Bauteilen mit zwei Anschlüssen (${ref} hat ${n}) – ${ref} als Bauteil oder das Netz wählen` }
    }
    const part = built.parts.find(p => p.ref === ref)
    if (!part || !part.elems.length) return { why: part?.note ? `${ref} wird nicht simuliert: ${part.note}` : `${ref} hat kein Simulationsmodell` }
    const a = tailMean(sim.i[part.elems[0]], env.quarter)
    return a === undefined ? { why: 'Simulation ohne Ergebnis' } : { v: Math.abs(a), how: `${SIM}, Strom durch ${ref}` }
  }
  // Leistung
  if (t.kind !== 'part') return { why: 'Leistung gibt es nur für Bauteile' }
  if (!board.footprints.some(f => f.ref === t.ref)) return { why: `Bauteil ${t.ref} gibt es nicht (mehr)` }
  const part = env.built?.parts.find(p => p.ref === t.ref)
  if (part?.elems.length && !env.power && env.error) return { why: env.error }
  if (part?.elems.length && env.power) return { v: env.power[t.ref] ?? 0, how: `${SIM}, mittlere Verlustleistung` }
  const w = env.powers?.[t.ref]
  if (w !== undefined) return { v: w, how: 'Strom & Wärme (Verlustleistung des Bauteils)' }
  return { why: `${t.ref}: weder die Simulation noch Strom & Wärme kennen die Verlustleistung` }
}

/** Alle Prüfungen gegen eine fertige Simulation auswerten. */
export function evaluateChecks(checks: readonly SimCheck[], env: ExpectEnv): CheckResult[] {
  return checks.map((c): CheckResult => {
    const prob = checkProblem(c)
    if (prob) return { id: c.id, status: 'unknown', why: prob }
    const a = actualOf(c, env)
    if ('why' in a) { const b = checkBand(c); return { id: c.id, status: 'unknown', min: b.min, max: b.max, why: a.why } }
    return { id: c.id, how: a.how, ...judge(c, a.v) }
  })
}

/** Prüfungen, deren Ist-Wert am Ende des Fensters noch wegläuft (bei Leistungen: der Strom durch eines der Elemente) */
function unsettled(checks: readonly SimCheck[], env: ExpectEnv): Map<string, string> {
  const out = new Map<string, string>()
  const { built, sim } = env
  if (!built || !sim) return out
  for (const c of checks) {
    const u = unitOf(c)
    let a: number | undefined, b: number | undefined, unit = u
    if (c.q === 'P') {
      const part = built.parts.find(p => c.target.kind === 'part' && p.ref === c.target.ref)
      unit = 'A'
      for (const e of part?.elems ?? []) { const x = tailMean(sim.i[e], 2), y = tailMean(sim.i[e]); if (x !== undefined && y !== undefined && drifts(x, y)) { a = x; b = y } }
    } else {
      const x = actualOf(c, { ...env, quarter: 2 }), y = actualOf(c, env)
      if ('v' in x && 'v' in y && drifts(x.v, y.v)) { a = x.v; b = y.v }
    }
    if (a !== undefined && b !== undefined) out.set(c.id, `Noch nicht eingeschwungen: Im gerechneten Zeitfenster geht der Wert zuletzt von ${fmtQ(a, unit)} auf ${fmtQ(b, unit)}`)
  }
  return out
}

export interface ExpectRun { results: CheckResult[]; simulated: boolean; ms: number; error?: string; /** Verfahren und Grenzen der Simulation */ basis?: Basis }
/** Simulation rechnen und alle Prüfungen auswerten (ohne Oberfläche – für Hintergrundrechnung, MCP und Tests). */
export function runSimChecks(board: Board, checks: readonly SimCheck[], o: { pkgs?: Map<string, PkgInfo>; lib?: PartLibrary; cfg?: CircuitConfig; powers?: Record<string, number> } = {}): ExpectRun {
  const t0 = Date.now()
  if (!checks.length) return { results: [], simulated: false, ms: 0 }
  let env: ExpectEnv = { board, powers: o.powers }
  let error: string | undefined, open = new Map<string, string>()
  {
    try {
      const pkgs = o.pkgs ?? new Map(board.footprints.map(f => [f.ref, classify(f)]))
      let duration: number | undefined
      for (let k = 0; k < 4; k++) {
        const s = simulateBoard(board, pkgs, o.lib ?? {}, o.cfg ?? emptyConfig(), duration)
        if (s.result.failed > 0) {
          // eine teilweise gescheiterte Rechnung belegt nichts, auch nicht an den Stellen, die eine Zahl haben
          error = `Die Simulation hat an ${s.result.failed} ${s.result.failed === 1 ? 'Zeitschritt' : 'Zeitschritten'} keine Lösung gefunden – daraus lässt sich nichts ablesen`
          env = { board, built: s.built, powers: o.powers, error }; open.clear()
          break
        }
        env = { board, built: s.built, sim: { v: s.result.v, i: s.result.i, t: s.result.t }, power: s.power, powers: o.powers }
        open = unsettled(checks, env)
        if (!open.size) break
        duration = s.duration * 4
      }
    } catch (e) { error = (e as Error).message; env = { board, powers: o.powers, error } }
  }
  const results = evaluateChecks(checks, env).map((r): CheckResult => { const why = open.get(r.id); return why && r.status !== 'unknown' ? { id: r.id, status: 'unknown', min: r.min, max: r.max, why } : r })
  return { results, simulated: !!env.sim, ms: Date.now() - t0, ...(error ? { error } : {}), ...(env.sim ? { basis: SIM_BASIS } : {}) }
}

// ---------------------------------------------------------------- Zusammenfassung, Bestellampel

export interface CheckSummary { ok: number; fail: number; unknown: number; total: number }
export function summarize(results: readonly CheckResult[]): CheckSummary {
  return { ok: results.filter(r => r.status === 'ok').length, fail: results.filter(r => r.status === 'fail').length, unknown: results.filter(r => r.status === 'unknown').length, total: results.length }
}
/** Ist und Abstand zur Grenze als Text: „3,31 V · 0,02 V Reserve" bzw. „5,40 V · 0,15 V über dem Soll" */
export function resultText(c: SimCheck, r: CheckResult): string {
  if (r.actual === undefined) return r.why ?? 'unbekannt'
  const u = unitOf(c)
  let s = fmtQ(r.actual, u)
  if (r.margin !== undefined) {
    if (r.margin >= 0) s += ` · ${fmtQ(r.margin, u)} Reserve zur Grenze`
    else s += ` · ${fmtQ(-r.margin, u)} ${r.min !== undefined && r.actual < r.min ? 'unter' : 'über'} der Grenze`
  }
  return s
}

// ---------------------------------------------------------------- Projekt

let seq = 0
/** neue, im Projekt eindeutige Kennung */
export function newCheckId(checks: readonly SimCheck[] | undefined): string {
  const used = new Set((checks ?? []).map(c => c.id))
  let id: string
  do { id = 'pr' + (Date.now().toString(36) + (seq++).toString(36)).slice(-7) } while (used.has(id))
  return id
}

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
/** Prüfungen aus einer geladenen Projektdatei bereinigen: unbekannte Felder und kaputte Einträge fallen weg. */
export function sanitizeChecks(raw: unknown): SimCheck[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: SimCheck[] = []
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    if (o.q !== 'V' && o.q !== 'I' && o.q !== 'P') continue
    const t = o.target as Record<string, unknown> | undefined
    let target: CheckTarget | undefined
    if (t && t.kind === 'net' && typeof t.net === 'string') target = { kind: 'net', net: t.net }
    else if (t && t.kind === 'pin' && typeof t.ref === 'string' && typeof t.pad === 'string') target = { kind: 'pin', ref: t.ref, pad: t.pad }
    else if (t && t.kind === 'part' && typeof t.ref === 'string') target = { kind: 'part', ref: t.ref }
    if (!target) continue
    let id = typeof o.id === 'string' && o.id ? o.id : ''
    if (!id || out.some(c => c.id === id)) id = newCheckId(out)
    const c: SimCheck = { id, q: o.q, target }
    if (typeof o.name === 'string' && o.name.trim()) c.name = o.name
    for (const k of ['nom', 'tolAbs', 'tolPct', 'min', 'max'] as const) if (finite(o[k])) c[k] = o[k] as number
    if (typeof o.source === 'string' && o.source) c.source = o.source
    if (o.estimated === true) c.estimated = true
    if (typeof o.from === 'string' && o.from) c.from = o.from
    out.push(c)
  }
  return out.length ? out : undefined
}

/**
 * Obergrenze für den erwarteten Ruhestrom aus der Checkliste: der doppelte erwartete Strom. Richtwert der Checkliste selbst –
 * dort heißt es beim Ablesen „Deutlich mehr (Faktor 2 und darüber): sofort aus", und die Strombegrenzung ist ebenfalls
 * 2 × erwarteter Strom. Keine Datenblattgröße, daher immer als geschätzt gekennzeichnet. Eine Untergrenze gibt es nicht
 * („deutlich weniger" ist in der Checkliste nicht beziffert).
 */
export const IQ_FACTOR = 2

/** Gleiche Größe, gleiches Ziel und gleiches Band (mit Rundungstoleranz) – die Herkunft einer Prüfung gilt nur dafür. */
export function sameBasis(a: SimCheck, b: SimCheck): boolean {
  if (a.q !== b.q || a.target.kind !== b.target.kind || targetText(a.target) !== targetText(b.target)) return false
  const eq = (x: number | undefined, y: number | undefined) => x === y || (x !== undefined && y !== undefined && Math.abs(x - y) <= 1e-9 * Math.max(Math.abs(x), Math.abs(y))) // nur relativ: 0,1 nA und 1 nA sind verschieden
  const ba = checkBand(a), bb = checkBand(b)
  return eq(ba.min, bb.min) && eq(ba.max, bb.max)
}

/**
 * Bearbeitete Prüfung speichern: Herkunft aus der Checkliste (from) und die Kennzeichnung „geschätzt" bleiben nur, wenn Größe,
 * Ziel und Band unverändert sind. Sonst würden sie eine Quelle behaupten, die für die neuen Werte nicht gilt: dann entfallen
 * beide, ebenso der Quelltext, falls er noch der unveränderte der Checkliste ist (ein selbst geschriebener bleibt).
 */
export function editedCheck(old: SimCheck | undefined, next: SimCheck): SimCheck {
  const out: SimCheck = { ...next }
  delete out.from; delete out.estimated
  if (!old || (!old.from && !old.estimated)) return out
  if (sameBasis(old, next)) {
    if (old.from) out.from = old.from
    if (old.estimated) out.estimated = true
  } else if (old.from && out.source === old.source) delete out.source
  return out
}

/**
 * Vorschläge aus der Inbetriebnahme-Checkliste:
 *  - Jede Sollspannung mit Toleranzband (Reglerausgänge, Einspeisung, USB-VBUS, Umschalter) wird zur Prüfung am Netz – mit dem
 *    Band, der Herkunft und der Kennzeichnung „geschätzt" aus der Checkliste.
 *  - Der erwartete Ruhestrom an der Einspeisung (Schritt „iq:…") hat keine Toleranz in der Checkliste; er wird als Obergrenze
 *    IQ_FACTOR × Sollwert übernommen, ausdrücklich als geschätzt.
 * Nicht übernommen werden Schritte, für die es keine belegte Toleranz oder keine Größe der Prüfungen gibt: Einstellung des
 * Labornetzteils (psu:…), Strombegrenzung, Temperaturen (°C), Widerstände (Ω).
 */
export function checksFromBringup(c: BringupChecklist, have: readonly SimCheck[] = []): SimCheck[] {
  const out: SimCheck[] = []
  const taken = new Set(have.map(x => x.from).filter(Boolean))
  const all = c.sections.flatMap(s => s.steps)
  const dup = (q: Quantity, net: string) => [...have, ...out].some(x => x.q === q && x.target.kind === 'net' && x.target.net === net)
  for (const s of all) {
    const e = s.expect
    if (!e || taken.has(s.id)) continue
    // erwarteter Ruhestrom: Sollwert ohne Toleranz → Obergrenze nach Richtwert
    if (e.unit === 'A' && s.id.startsWith('iq:') && e.nom !== undefined && e.nom > 0) {
      const net = s.id.slice(3)
      if (!net || dup('I', net)) continue
      const max = e.nom * IQ_FACTOR
      out.push({
        id: newCheckId([...have, ...out]), q: 'I', target: { kind: 'net', net }, name: `Ruhestrom ${net}`, max,
        source: `Inbetriebnahme, Schritt „${s.id}": ${e.source}; Obergrenze ${IQ_FACTOR} × erwarteter Strom (${fmtQ(e.nom, 'A')}) – Richtwert der Checkliste, geschätzt`,
        estimated: true, from: s.id
      })
      continue
    }
    if (e.unit !== 'V' || e.min === undefined || e.max === undefined) continue
    const net = s.id.startsWith('volt:') ? s.id.slice(5) : s.where[0]?.net
    if (!net || !(s.id.startsWith('volt:') || /^if:.+:vbus$/.test(s.id))) continue
    // gleiche Größe am selben Netz nicht doppelt anlegen
    if (dup('V', net)) continue
    out.push({
      id: newCheckId([...have, ...out]), q: 'V', target: { kind: 'net', net },
      name: `Spannung ${net}`, nom: e.nom, min: e.min, max: e.max,
      source: `Inbetriebnahme, Schritt „${s.id}": ${e.source}`, ...(e.estimated ? { estimated: true } : {}), from: s.id
    })
  }
  return out
}
