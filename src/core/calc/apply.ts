// Ergebnis eines Rechners als Regel übernehmen: Strom an einem Netz, Werte einer Netzklasse (vorhanden oder neu),
// Differenzpaar samt Paarklasse oder die Grundregel (nur Abstand und Via). Ein Aufruf = ein Rückgängig-Schritt.
// Vorhandene Leiterbahnen werden nie verändert; Kupferflächen werden neu gefüllt, wenn sich ein Abstand ändert.
import type { Board } from '../model'
import { fabOf, isNetColor, netRules, pattern, rulesBelowFab, rulesOf, type DesignRules, type DiffPair, type FabProfile, type NetClass } from '../rules'
import { setNetCurrent } from '../current/ampacity'
import { suggestPairs } from '../edit/lengths'
import { refillZones } from '../edit/pour'
import { DRC_LABEL, runDrc, type DrcKind } from '../drc'

/** Rechner, deren Ergebnis eine Regel werden kann */
export type RuleTab = 'track' | 'via' | 'impedance' | 'clearance'
export type RuleTarget =
  | { kind: 'net'; name: string }
  | { kind: 'base' }
  | { kind: 'class'; name: string }
  | { kind: 'new'; name: string; nets: string[] }
  | { kind: 'pair'; name: string; p?: string; n?: string }
export type TargetKind = RuleTarget['kind']

/**
 * Welche Ziele ein Rechner anbietet. Breiten (Leiterbahn, Impedanz) nie als Grundregel: die Grundbreite ist das Minimum
 * für jedes Netz – 0,35 mm dort machte jede Signalbahn zum Fehler. Strom am Netz gibt es nur beim Leiterbahnrechner.
 */
export function allowedTargets(tab: RuleTab): TargetKind[] {
  switch (tab) {
    case 'track': return ['net', 'class', 'new']
    case 'via': return ['class', 'new', 'base']
    case 'impedance': return ['class', 'new', 'pair']
    case 'clearance': return ['class', 'new', 'base']
  }
}

/** Werte, die übernommen werden sollen (mm bzw. A). */
export interface CalcSet {
  trackWidth?: number; current?: number
  clearance?: number; inner?: number
  viaDrill?: number; viaDia?: number
  pairWidth?: number; pairGap?: number; skew?: number
  /**
   * Abstände sind Mindestwerte (Abstand nach Spannung): ein größerer Abstand, der bisher galt, bleibt – die Spannung
   * verlangt nicht weniger. Ohne die Angabe wird der Wert genau so übernommen.
   */
  atLeast?: boolean
}
export interface CalcApply { board: Board; changes: string[]; warnings: string[] }

const mm = (v: number | undefined) => v === undefined ? '–' : v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 3 }) + ' mm'
const amp = (v: number | undefined) => v === undefined ? '–' : v.toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' A'
const same = (a: string, b: string) => a.replace(/^\//, '').toUpperCase() === b.replace(/^\//, '').toUpperCase()
const undef = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
const list = (a: string[], n = 6) => a.slice(0, n).join(', ') + (a.length > n ? ` … (${a.length})` : '')

/**
 * Netzklasse einfügen oder ändern (gleicher Name, Groß/Klein egal). top: an die erste Stelle – die erste passende
 * Klasse gilt, eine neue Klasse soll ihre Netze also sicher bekommen.
 */
export function upsertClass(rules: DesignRules, cls: NetClass, opts: { top?: boolean } = {}): DesignRules {
  const i = rules.classes.findIndex(c => same(c.name, cls.name))
  const merged: NetClass = i >= 0 ? { ...rules.classes[i], ...undef(cls), name: rules.classes[i].name } : cls
  if (opts.top) return { ...rules, classes: [merged, ...rules.classes.filter((_, k) => k !== i)] }
  return { ...rules, classes: i >= 0 ? rules.classes.map((c, k) => k === i ? merged : c) : [...rules.classes, merged] }
}

/** Werte unter der Fertigungsgrenze anheben (mit Hinweis). */
function clampSet(s: CalcSet, fab: FabProfile, warn: string[]): CalcSet {
  const out = { ...s }
  const lift = (k: Exclude<keyof CalcSet, 'atLeast'>, min: number, what: string) => {
    const v = out[k]
    if (v !== undefined && v < min - 1e-9) { out[k] = min; warn.push(`${what} ${mm(v)} liegt unter der Fertigungsgrenze – Fertigung verlangt mindestens ${mm(min)}, angehoben.`) }
  }
  lift('trackWidth', fab.track, 'Breite'); lift('pairWidth', fab.track, 'Breite im Paar')
  lift('clearance', fab.space, 'Abstand'); lift('inner', fab.space, 'Abstand in der Klasse'); lift('pairGap', fab.space, 'Abstand im Paar')
  lift('viaDrill', fab.viaDrill, 'Via-Bohrung')
  if (out.viaDia !== undefined || out.viaDrill !== undefined) lift('viaDia', Math.max(fab.viaDia, (out.viaDrill ?? 0) + 2 * fab.viaRing), 'Via-Durchmesser')
  return out
}

/**
 * Nur anheben (atLeast, Abstand nach Spannung): liegt der bisher geltende Abstand des Ziels darüber, bleibt er. Bei einer
 * Klasse zählt ihr eigener Wert, sonst der geerbte (dann bleibt die Klasse ohne eigenen Wert); bei einer neuen Klasse der
 * größte Abstand, der für ihre Netze bisher galt.
 */
function keepLarger(board: Board, rules: DesignRules, target: RuleTarget, s: CalcSet, warnings: string[]): CalcSet {
  if (target.kind !== 'base' && target.kind !== 'class' && target.kind !== 'new') return s
  const out = { ...s }
  let clr = rules.clearance, inner = clr, own = { clearance: true, inner: true }
  const cls = target.kind === 'base' ? undefined : rules.classes.find(c => same(c.name, target.name))
  if (cls) {
    clr = cls.clearance ?? rules.clearance; inner = cls.inner ?? clr
    own = { clearance: cls.clearance !== undefined, inner: cls.inner !== undefined }
  } else if (target.kind === 'new') {
    const pats = target.nets.filter(x => x.trim()).map(pattern), nr = netRules(board, rules)
    const had = board.nets.flatMap((n, i) => i > 0 && pats.some(re => re.test(n.replace(/^\//, ''))) ? [nr[i].clearance] : [])
    if (had.length) { clr = Math.max(...had); inner = clr }
  }
  const keep = (k: 'clearance' | 'inner', old: number, mine: boolean, what: string) => {
    const x = out[k]
    if (x === undefined || x >= old - 1e-9) return
    out[k] = mine ? old : undefined
    warnings.push(`${what} bleibt ${mm(old)} – die Spannung verlangt nur ${mm(x)}, kleiner wird er dadurch nicht.`)
  }
  keep('clearance', clr, own.clearance, 'Abstand'); keep('inner', inner, own.inner, 'Abstand in der Klasse')
  return out
}

/** Text „Breite ab – → 0,35 mm, Strom – → 1 A" für die geänderten Felder einer Klasse oder der Grundregel. */
function diffText(old: Partial<NetClass>, next: Partial<NetClass>): string {
  const f: [keyof NetClass, string, (v: number | undefined) => string][] = [
    ['trackWidth', 'Breite ab', mm], ['current', 'Strom', amp], ['clearance', 'Abstand', mm], ['inner', 'Abstand in der Klasse', mm], ['viaDrill', 'Via-Bohrung', mm], ['viaDia', 'Via Ø', mm]
  ]
  return f.filter(([k]) => next[k] !== undefined && next[k] !== old[k]).map(([k, label, fmt]) => `${label} ${fmt(old[k] as number | undefined)} → ${fmt(next[k] as number)}`).join(', ')
}

/** Paar finden: gespeichert oder aus den Netznamen erkannt. */
export function findPair(board: Board, rules: DesignRules, name: string): { pair?: DiffPair; stored: boolean } {
  const old = rules.diffPairs?.find(p => same(p.name, name))
  if (old) return { pair: old, stored: true }
  return { pair: suggestPairs(board, rules).find(p => same(p.name, name)), stored: false }
}

/**
 * Differenzpaar setzen und dazu die Klasse „Paar <Name>" mit beiden Netzen (an erster Stelle): Breite ab = Paarbreite,
 * Abstand in der Klasse = Spalt. Ohne diese Klasse meldete die Regelprüfung jeden Spalt unter dem Grundabstand als
 * Kupferabstand-Fehler – sie senkt den Abstand zwischen zwei Netzen nur über eine gemeinsame Klasse.
 * Abstand, Via, Strom und Farbe der Klasse, zu der die Netze bisher gehörten, übernimmt die Paarklasse.
 */
function pairRules(board: Board, rules: DesignRules, t: { name: string; p?: string; n?: string }, v: CalcSet, changes: string[], warnings: string[]): DesignRules {
  const { pair: base, stored } = findPair(board, rules, t.name)
  const p = t.p ?? base?.p, n = t.n ?? base?.n
  if (!p || !n) throw new Error(`Paar ${t.name} gibt es nicht – dafür beide Netze angeben (z. B. USB_D+ und USB_D-).`)
  const pair: DiffPair = {
    name: base?.name ?? t.name, p, n,
    gap: v.pairGap ?? base?.gap ?? Math.max(0.15, rules.clearance),
    width: v.pairWidth ?? base?.width
  }
  // ohne eigene Vorgabe leer lassen: Es gilt der Richtwert, und der soll nicht wie eine eingetragene Grenze aussehen
  const skew = v.skew ?? base?.skew
  if (skew !== undefined) pair.skew = skew
  if (base?.kind) pair.kind = base.kind
  const pairs = rules.diffPairs ?? []
  let next: DesignRules = { ...rules, diffPairs: stored ? pairs.map(x => same(x.name, pair.name) ? pair : x) : [...pairs, pair] }
  changes.push(`Paar ${pair.name}: ${pair.width !== undefined ? `Breite ${mm(pair.width)}, ` : ''}Abstand ${mm(pair.gap)}${stored ? '' : ' (neu)'}`)
  // bisherige Klasse der Netze
  const clsName = `Paar ${pair.name}`
  const nr = netRules(board, rules), idx = [p, n].map(x => board.nets.findIndex((m, i) => i > 0 && same(m, x)))
  const missing = [p, n].filter((_, k) => idx[k] < 0)
  if (missing.length) warnings.push(`Diese Netze gibt es auf der Platine (noch) nicht: ${missing.join(', ')}.`)
  const prevName = idx.map(i => i > 0 ? nr[i].cls : '').find(c => c && !same(c, clsName))
  const prev = prevName ? rules.classes.find(c => c.name === prevName) : undefined
  const had = rules.classes.find(c => same(c.name, clsName))
  // Farbe nur erben, wenn die Paar-Klasse nicht schon eine eigene hat (upsertClass legt cls über die vorhandene Klasse)
  const inherit: Partial<NetClass> = prev ? undef({ clearance: prev.clearance, viaDrill: prev.viaDrill, viaDia: prev.viaDia, current: prev.current, color: had && isNetColor(had.color) ? undefined : prev.color }) : {}
  const cls: NetClass = { ...inherit, name: clsName, nets: [p, n], inner: pair.gap, ...(pair.width !== undefined ? { trackWidth: pair.width } : {}) }
  next = upsertClass(next, cls, { top: true })
  changes.push(`Klasse ${clsName} (${p}, ${n}): ${pair.width !== undefined ? `Breite ab ${mm(pair.width)}, ` : ''}Abstand im Paar ${mm(pair.gap)} – sonst meldet die Regelprüfung den Spalt als zu eng${had ? '' : ' (neu, steht oben)'}`)
  if (prev) warnings.push(`${p} und ${n} gehören bisher zu Klasse ${prev.name}; deren Abstand, Via, Strom und Farbe übernimmt die Klasse ${clsName}.`)
  return next
}

/**
 * Übernimmt ein Rechenergebnis in die Regeln. changes = was sich ändert (für die Vorschau), warnings = was man wissen sollte
 * (angehobene Werte, Netze, die eine andere Klasse weiter festhält, Werte unter der Fertigungsgrenze).
 */
export function applyCalc(board: Board, target: RuleTarget, set: CalcSet): CalcApply {
  const before = rulesOf(board), fab = fabOf(before, board)
  const changes: string[] = [], warnings: string[] = []
  const v = clampSet(set.atLeast ? keepLarger(board, before, target, set, warnings) : set, fab, warnings)
  let rules: DesignRules = before
  const fields = (allowWidth: boolean): Partial<NetClass> => undef({
    trackWidth: allowWidth ? v.trackWidth : undefined, current: v.current, clearance: v.clearance, inner: v.inner, viaDrill: v.viaDrill, viaDia: v.viaDia
  })
  switch (target.kind) {
    case 'net': {
      if (!(v.current && v.current > 0)) throw new Error('Für ein einzelnes Netz wird nur der Strom eingetragen – current angeben.')
      const name = board.nets.find((m, i) => i > 0 && same(m, target.name))?.replace(/^\//, '') ?? target.name
      const old = Object.entries(before.netCurrent ?? {}).find(([k]) => same(k, name))?.[1]
      rules = setNetCurrent(rules, name, v.current)
      changes.push(`Netz ${name}: Strom ${amp(old)} → ${amp(v.current)}`)
      if (!board.nets.some((m, i) => i > 0 && same(m, name))) warnings.push(`Netz ${name} gibt es auf der Platine (noch) nicht.`)
      break
    }
    case 'base': {
      if (v.trackWidth !== undefined || v.current !== undefined) warnings.push('Die Grundregel bekommt keine Breite und keinen Strom – sie gilt als Minimum für jedes Netz. Dafür eine Netzklasse wählen.')
      const next = undef({ clearance: v.clearance, viaDrill: v.viaDrill, viaDia: v.viaDia })
      const txt = diffText(before, next)
      rules = { ...rules, ...next }
      if (txt) changes.push(`Grundregel: ${txt}`)
      break
    }
    case 'class':
    case 'new': {
      const i = rules.classes.findIndex(c => same(c.name, target.name))
      if (target.kind === 'class' && i < 0) throw new Error(`Netzklasse ${target.name} gibt es nicht.`)
      const nets = target.kind === 'new' ? target.nets.map(x => x.trim()).filter(Boolean) : []
      if (target.kind === 'new' && i < 0 && !nets.length) throw new Error('Eine neue Netzklasse braucht Netze, z. B. „+5V, VIN" oder ein Muster wie „V*".')
      const old: Partial<NetClass> = i >= 0 ? rules.classes[i] : {}
      const f = fields(true)
      if (i >= 0 && target.kind === 'class') {
        rules = upsertClass(rules, { ...rules.classes[i], ...f })
        const txt = diffText(old, f)
        changes.push(`Klasse ${rules.classes[i].name}: ${txt || 'keine Änderung'}`)
      } else {
        const cls: NetClass = { name: target.name.trim(), nets: nets.length ? nets : (old.nets ?? []), ...f }
        rules = upsertClass(rules, cls, { top: true })
        const txt = diffText(old, f)
        changes.push(i >= 0 ? `Klasse ${rules.classes[0].name}: ${txt || 'keine Änderung'}, Netze ${list(cls.nets)} – steht jetzt oben` : `Neue Klasse ${cls.name} (${list(cls.nets)}) oben in der Liste: ${txt}`)
      }
      break
    }
    case 'pair':
      rules = pairRules(board, rules, target, v, changes, warnings)
      break
  }

  // Netze, die die Klasse wechseln oder die eine obere Klasse weiter festhält (die erste passende gilt)
  const nrB = netRules(board, before), nrA = netRules(board, rules)
  const moved = new Map<string, string[]>()
  board.nets.forEach((name, i) => {
    if (!i || nrB[i].cls === nrA[i].cls) return
    const k = `${nrB[i].cls ? 'Klasse ' + nrB[i].cls : 'der Grundregel'} → ${nrA[i].cls ? 'Klasse ' + nrA[i].cls : 'Grundregel'}`
    moved.set(k, [...(moved.get(k) ?? []), name.replace(/^\//, '')])
  })
  for (const [k, nets] of moved) {
    const [from, to] = k.split(' → ')
    warnings.push(`${list(nets)} ${nets.length === 1 ? 'wechselt' : 'wechseln'} von ${from} zu ${to}.`)
  }
  if (target.kind === 'class' || target.kind === 'new') {
    const cls = rules.classes.find(c => same(c.name, target.name))
    if (cls) {
      const pats = cls.nets.filter(x => x.trim()).map(pattern)
      const held = new Map<string, string[]>()
      board.nets.forEach((name, i) => {
        if (!i || nrA[i].cls === cls.name || !pats.some(re => re.test(name.replace(/^\//, '')))) return
        held.set(nrA[i].cls, [...(held.get(nrA[i].cls) ?? []), name.replace(/^\//, '')])
      })
      for (const [c, nets] of held) warnings.push(`${list(nets)} ${nets.length === 1 ? 'gehört' : 'gehören'} weiter zu Klasse ${c} – sie steht weiter oben.`)
    }
  }
  const belowBefore = new Set(rulesBelowFab(before, fab))
  for (const w of rulesBelowFab(rules, fab)) if (!belowBefore.has(w)) warnings.push(w)

  let out: Board = { ...board, rules }
  const clearChanged = board.nets.some((_, i) => i > 0 && (nrB[i].clearance !== nrA[i].clearance || nrB[i].inner !== nrA[i].inner || nrB[i].cls !== nrA[i].cls))
  if (clearChanged && board.pours?.length) { out = refillZones(out).board; changes.push('Kupferflächen werden neu gefüllt.') }
  return { board: out, changes, warnings }
}

/** Differenzpaar und seine Paarklasse entfernen. */
export function removePair(board: Board, name: string): CalcApply {
  const rules = rulesOf(board), pair = rules.diffPairs?.find(p => same(p.name, name))
  if (!pair) throw new Error(`Differenzpaar ${name} gibt es nicht.`)
  const cls = `Paar ${pair.name}`
  const next: DesignRules = { ...rules, diffPairs: (rules.diffPairs ?? []).filter(p => p !== pair), classes: rules.classes.filter(c => !same(c.name, cls)) }
  let out: Board = { ...board, rules: next }
  const changes = [`Paar ${pair.name} entfernt`]
  if (next.classes.length !== rules.classes.length) { changes.push(`Klasse ${cls} entfernt`); if (out.pours?.length) { out = refillZones(out).board; changes.push('Kupferflächen werden neu gefüllt.') } }
  return { board: out, changes, warnings: [] }
}

export interface DrcDelta { before: number; after: number; text: string; kinds: { kind: DrcKind; label: string; before: number; after: number }[] }
/** Regelprüfung vorher/nachher: wie viele Fehler mehr oder weniger, und welcher Art. */
export function drcDelta(before: Board, after: Board): DrcDelta {
  const a = runDrc(before), b = runDrc(after)
  const count = (r: typeof a) => { const m = new Map<DrcKind, number>(); for (const x of r.violations) if (x.severity === 'error') m.set(x.kind, (m.get(x.kind) ?? 0) + 1); return m }
  const ca = count(a), cb = count(b)
  const kinds = [...new Set([...ca.keys(), ...cb.keys()])].map(kind => ({ kind, label: DRC_LABEL[kind], before: ca.get(kind) ?? 0, after: cb.get(kind) ?? 0 })).filter(k => k.before !== k.after)
  const d = b.errors - a.errors
  const more = kinds.filter(k => k.after > k.before).map(k => k.label), less = kinds.filter(k => k.after < k.before).map(k => k.label)
  const text = d > 0 ? `danach ${d} Fehler mehr (${more.join(', ')})`
    : d < 0 ? `danach ${-d} Fehler weniger (${less.join(', ')})`
      : kinds.length ? `gleich viele Fehler (${b.errors}), aber andere Arten: ${kinds.map(k => `${k.label} ${k.before} → ${k.after}`).join(', ')}`
        : `keine Änderung – ${b.errors ? `weiter ${b.errors} Fehler` : 'keine Fehler'}`
  return { before: a.errors, after: b.errors, text, kinds }
}
