// MCP-Werkzeuge thermal_compare (Wärme: Messung gegen Rechnung), hot_loop (Schaltschleifen) und connector_check
// (Steckverbinder zwischen Platinen). Logik in src/core; hier nur Ein-/Ausgabe.
import { clip, few } from './fit'
import { noteTool } from '../core/current/measured'
import type { Board } from '../core/model'
import { classify } from '../core/packages'
import { FolderError } from './files'
import { resolvePart } from '../core/parts/resolve'
import { effectivePowers, type autoPowers } from '../core/thermal/autoPower'
import { plugPowers } from '../core/current/treeUse'
import { defaultThermalSettings, simulateThermal, type ThermalSettings } from '../core/thermal/solver'
import { calibSettings, exact, lossOf, partPowers, powerAssumptions, thermalRun } from '../core/thermal/partPower'
import { questions } from '../core/calc/basis'
import { calibrate, compareMeasurements, withCalib, CALIB_DEFAULT, CALIB_LABEL, type CalibKey, type ThermalPoint, type CompareResult } from '../core/thermal/measure'
import { analyzeHotLoops, hotLoopMarkdown, HOT_LOOP_SOURCE, LOOP_LIMITS } from '../core/emc/hotLoop'
import { checkMate, connInfo, connectors, mateMarkdown, MATE_MODES, pinFnText, suggestPartner, type MateMode, type MateRef } from '../core/review/mate'

/** Zahl im erlaubten Bereich, sonst eine Meldung mit dem Bereich */
const within = (v: number | undefined, lo: number, hi: number, what: string) => { if (v !== undefined && !(v >= lo && v <= hi)) throw new Error(`${what}: ${v} ist nicht möglich (erlaubt ${lo} bis ${hi}).`) }
const r1 = (v: number, d = 2) => Number.isFinite(v) ? +v.toFixed(d) : null

export interface PointArg { method?: 'camera' | 'contact'; ref?: string; x?: number; y?: number; side?: 'top' | 'bottom'; target?: 'case' | 'board'; temp_c: number; ambient_c: number; minutes?: number; when?: string; condition?: string; current_a?: number; emissivity?: number; surface?: ThermalPoint['surface']; note?: string }
export interface ThermalCompareArgs { points?: PointArg[]; save_points?: boolean; powers?: Record<string, number>; ambient_c?: number; use_calibration?: boolean; calibrate?: boolean; apply_calibration?: boolean; format?: 'json' | 'markdown' }

/** Verlustleistung je Bauteil wie in der App: automatisch mit Bereich und den Verlustdaten der Bauteile, eigene Werte gehen vor */
export function boardPowers(board: Board, powers: Record<string, number>, ambient: number) {
  const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)]))
  let auto: ReturnType<typeof autoPowers> = []
  try { auto = plugPowers({ board, pkgs, ambient, loss: lossOf(board), user: powers }) } catch { auto = [] }
  const eff = Object.fromEntries(Object.entries(effectivePowers(auto, powers)).filter(([ref]) => board.footprints.some(f => f.ref === ref)))
  const res = new Map(board.footprints.filter(f => f.ref).map(f => [f.ref, resolvePart(f, pkgs.get(f.ref)!)]))
  return { auto, eff, res, pp: partPowers(eff, powers, auto, res) }
}
/** Wärmerechnung mit diesen Leistungen */
function thermalRunner(board: Board, powers: Record<string, number>, settings: ThermalSettings) {
  const { auto, eff, pp } = boardPowers(board, powers, settings.ambient)
  if (!pp.length) throw new Error('Keine Verlustleistung bekannt – powers angeben (W je Bauteil), sonst gibt es nichts zu rechnen.')
  return { pp, auto, assumed: powerAssumptions(eff, powers, auto), full: (s: ThermalSettings) => thermalRun(board, pp, s),
    // zum Kalibrieren genügt der Endzustand ohne Bereich und Rasterfehler
    quick: (s: ThermalSettings) => simulateThermal(board, exact(pp), s) }
}

const rowsOut = (c: CompareResult) => c.rows.map(r => ({ id: r.id, point: r.label, side: r.side, measured_c: r.measured, ambient_c: r.ambient, predicted_c: r.predicted !== undefined ? r1(r.predicted, 1) : null, predicted_lo_c: r.lo !== undefined ? r1(r.lo, 1) : null, predicted_hi_c: r.hi !== undefined ? r1(r.hi, 1) : null, corrected_c: r1(r.corrected, 1), uncertainty_k: r1(r.u, 1), fits: r.fits ?? null, ...(r.unfit ? { does_not_count: r.unfit } : {}), deviation_k: r.dev !== undefined ? r1(r.dev, 1) : null, deviation_pct_of_rise: r.devPct !== undefined ? r1(r.devPct, 0) : null, compared_with: r.basis, ...(r.why ? { not_comparable: r.why } : {}), ...(r.warn ? { warning: r.warn } : {}) }))

export function thermalCompare(board: Board, a: ThermalCompareArgs): { out: unknown; board?: Board } {
  const stored = board.thermalMeasure?.points ?? []
  let points = stored
  within(a.ambient_c, -60, 150, 'ambient_c (°C)')
  for (const [ref, w] of Object.entries(a.powers ?? {})) {
    if (!board.footprints.some(f => f.ref === ref)) throw new Error(`powers: Bauteil ${ref} gibt es auf der Platine nicht. Vorhandene liefert list_components.`)
    within(w, 0, 1000, `powers: Leistung von ${ref} (W)`)
  }
  if (a.points?.length) points = a.points.map((p, i) => {
    if (!p.ref && (p.x === undefined || p.y === undefined)) throw new Error(`Messpunkt ${i + 1}: ref (Bauteil) oder x/y (mm) angeben.`)
    if (p.ref && !board.footprints.some(f => f.ref === p.ref)) throw new Error(`Messpunkt ${i + 1}: Bauteil ${p.ref} gibt es nicht.`)
    within(p.temp_c, -60, 600, `Messpunkt ${i + 1}: temp_c (°C)`); within(p.ambient_c, -60, 150, `Messpunkt ${i + 1}: ambient_c (°C)`); within(p.minutes, 0, 1e6, `Messpunkt ${i + 1}: minutes`); within(p.emissivity, 0.01, 1, `Messpunkt ${i + 1}: emissivity`)
    if (!p.ref) { const o = board.bbox; within(p.x, o.minX, o.maxX, `Messpunkt ${i + 1}: x (mm, auf der Platine)`); within(p.y, o.minY, o.maxY, `Messpunkt ${i + 1}: y (mm, auf der Platine)`) }
    const q: ThermalPoint = { id: `m${i + 1}`, side: p.side ?? (p.ref ? (board.footprints.find(f => f.ref === p.ref)!.side === 'bottom' ? 'bottom' : 'top') : 'top'), t: p.temp_c, ambient: p.ambient_c }
    if (p.ref) q.ref = p.ref; else q.at = { x: p.x!, y: p.y! }
    if (p.target) q.target = p.target
    if (p.minutes !== undefined) q.minutes = p.minutes
    if (p.when) q.when = p.when
    if (p.condition) q.condition = p.condition
    if (p.current_a !== undefined) q.current = p.current_a
    if (p.emissivity !== undefined) q.emissivity = p.emissivity
    if (p.surface) q.surface = p.surface
    if (p.method) q.method = p.method
    if (p.note) q.note = p.note
    return q
  })
  if (!points.length) throw new Error('Keine Messpunkte: points angeben (Bauteil oder x/y, Seite, gemessene Temperatur, Umgebung) oder zuerst in der App erfassen.')
  // Die Kalibrierung nennt, an wie vielen Punkten sie hängt – dann müssen genau diese Punkte im Projekt stehen
  if (a.apply_calibration && a.points?.length && !a.save_points && stored.length) throw new Error(`Im Projekt stehen schon ${stored.length} andere Messpunkte. Für apply_calibration mit eigenen points auch save_points: true angeben (ersetzt sie) – oder points weglassen und an den gespeicherten kalibrieren.`)
  const ambient = a.ambient_c ?? 25
  const calib = a.use_calibration === false ? undefined : board.thermalMeasure?.calib
  const base: ThermalSettings = { ...defaultThermalSettings, ambient, frames: 40 }
  const { pp, auto, assumed, full, quick } = thermalRunner(board, a.powers ?? {}, base)
  const res = full(withCalib(base, calib))
  const cmp = compareMeasurements(board, res, points, ambient)
  let next: Board | undefined = a.save_points && a.points?.length ? { ...board, thermalMeasure: { ...board.thermalMeasure, points } } : undefined
  let cal: unknown
  if (a.calibrate || a.apply_calibration) {
    const c = calibrate(board, points, ambient, p => quick(withCalib(calibSettings(base, points), p)), { start: calib ? { kz: calib.kz, tht: calib.tht, conv: calib.conv } : undefined })
    cal = {
      proposal: Object.fromEntries((Object.keys(CALIB_DEFAULT) as CalibKey[]).map(k => [k, { label: CALIB_LABEL[k], default: CALIB_DEFAULT[k], value: r1(c.params[k], 3), fixed: c.fixed.includes(k), at_bound: c.atBound.includes(k), ...(c.spread?.[k] !== undefined && !c.fixed.includes(k) ? { range: [r1(c.params[k] / c.spread[k]!, 3), r1(c.params[k] * c.spread[k]!, 3)] } : {}) }])),
      rms_before_k: r1(c.before.rms, 2), rms_after_k: r1(c.after.rms, 2), rows_after: rowsOut(c.after), note: c.note, ...(c.powerScale !== undefined ? { same_fit_by_power_factor: r1(c.powerScale, 2) } : {}), applied: !!a.apply_calibration
    }
    if (a.apply_calibration) {
      const tm = (next ?? board).thermalMeasure ?? { points }
      next = { ...(next ?? board), thermalMeasure: { ...tm, points: tm.points.length ? tm.points : points, calib: { kz: c.params.kz, tht: c.params.tht, conv: c.params.conv, n: c.before.n, at: new Date().toISOString(), rmsBefore: c.before.rms, rmsAfter: c.after.rms } } }
    }
  }
  const out = {
    note: 'Vergleich Messung (Wärmebildkamera o. ä.) gegen das Wärmemodell. Gerechnete Werte auf die Umgebung der Messung umgerechnet; Abweichung = gemessen − gerechnet, Prozent bezogen auf die gemessene Erwärmung. Kamerawerte auf blankem Kupfer sind unzuverlässig (Emissionsgrad).',
    model: res.model, calibration_used: calib ? `kalibriert an ${calib.n} Messpunkten (k_z ${r1(calib.kz, 3)}, Durchsteck-Pad ${r1(calib.tht, 2)}, Konvektion ${r1(calib.conv, 2)})` : 'Standardwerte (geschätzt)',
    verdict: cmp.verdict, rms_k: r1(cmp.rms, 2), bias_k: r1(cmp.bias, 2), max_abs_k: r1(cmp.maxAbs, 2), rows: rowsOut(cmp),
    ...(cmp.powerScale !== undefined ? { best_power_factor: r1(cmp.powerScale, 2) } : {}),
    board_max_c: { value: r1(res.steadyMax, 1), lo: res.basis?.lo !== undefined ? r1(res.basis.lo, 1) : null, hi: res.basis?.hi !== undefined ? r1(res.basis.hi, 1) : null },
    powers_w: pp.map(p => ({ ref: p.ref, w: r1(p.power, 4), ...(p.pLo !== undefined ? { lo: r1(p.pLo, 4), hi: r1(p.pHi!, 4) } : {}) })),
    not_included: auto.filter(x => (x.how === 'offen' || x.vague === 'offen') && !(x.ref in (a.powers ?? {}))).map(x => x.ref),
    ...(auto.some(x => (x.how === 'offen' || x.vague === 'offen') && !(x.ref in (a.powers ?? {}))) ? { not_included_note: 'Diese Bauteile und ihre Nachbarn werden wärmer als gerechnet; auch der Bereich enthält sie nicht. Leistung mit powers angeben.' } : {}),
    assumptions: assumed.map(i => `${i.name}: ${i.value}`), open_questions: clip(questions([res.basis, ...auto.map(x => x.basis)]).map(q => q.ask), 12, 'power_thermal nennt je Teil, was fehlt'),
    ...(cal ? { calibration: cal } : {}), ...(next ? { saved: 'Messpunkte/Kalibrierung im Projekt gespeichert' } : {})
  }
  if (a.format === 'markdown') {
    const L = ['# Wärme: Messung gegen Rechnung', '', cmp.verdict.text, '', '| Messpunkt | gemessen | gerechnet | Abweichung | Vergleich |', '|---|---|---|---|---|',
      ...cmp.rows.map(r => `| ${r.label} | ${r.unfit ? `${r.measured} °C, zählt nicht` : `${r.corrected.toFixed(1)} ± ${r.u.toFixed(1)} °C`} | ${r.predicted !== undefined ? r.predicted.toFixed(1) + (r.lo !== undefined && r.hi !== undefined ? ` (${r.lo.toFixed(0)}–${r.hi.toFixed(0)})` : '') + ' °C' : '–'} | ${r.unfit ? r.unfit : r.dev !== undefined ? `${r.dev.toFixed(1)} K${r.devPct !== undefined ? ` (${r.devPct.toFixed(0)} %)` : ''}` : r.why ?? '–'} | ${r.basis} |`)]
    return { out: { markdown: L.join('\n'), ...(cal ? { calibration: cal } : {}) }, board: next }
  }
  return { out, board: next }
}

export function hotLoop(board: Board, a: { ref?: string; format?: 'json' | 'markdown' }) {
  const r = analyzeHotLoops(board)
  const loops = a.ref ? r.loops.filter(l => l.ref === a.ref) : r.loops
  if (a.ref && !loops.length) throw new Error(`${a.ref} ist kein erkannter Schaltregler.`)
  if (a.format === 'markdown') return { markdown: hotLoopMarkdown({ loops, findings: [] }) }
  return {
    source: HOT_LOOP_SOURCE, limits_mm2_estimated: LOOP_LIMITS,
    loops: loops.map(l => ({
      ref: l.ref, value: l.value, topology: l.topology, synchronous: l.sync, determinable: l.status === 'ok', ...(l.why ? { reason: l.why } : {}),
      parts: l.parts, area_mm2: r1(l.area, 1), length_mm: r1(l.length, 1), level: l.level,
      legs: l.legs.map(g => ({ from: g.from, to: g.to, net: g.net, length_mm: r1(g.length, 2), layer_changes: g.vias, routed: g.routed, inside_part: !!g.inside })),
      hints: l.hints, estimated: l.estimated
    })),
    ...(r.loops.length ? {} : { note: 'Keine Schaltregler erkannt (Datenbank, Typnamen; fertige Module zählen nicht).' })
  }
}

export interface ConnectorCheckArgs { other_path?: string; ref?: string; other_ref?: string; mode?: MateMode; map?: Record<string, string>; save?: boolean; format?: 'json' | 'markdown' }
export function connectorCheck(board: Board, a: ConnectorCheckArgs, load: (path: string) => Board): { out: unknown; board?: Board } {
  const list = connectors(board).map(f => connInfo(board, f))
  if (!a.other_path) {
    const saved = board.mates ?? []
    if (!saved.length) return { out: { connectors: list.map(c => ({ ref: c.ref, value: c.value, pins: c.pins.length, pitch_mm: c.pitch, rows: c.rows, gender: c.gender })), note: 'other_path (Gegenplatine) angeben, dazu ref (Stecker hier) und other_ref (Stecker dort). Ohne Angabe werden im Projekt gespeicherte Verbindungen geprüft – es gibt keine.' } }
    let next = board
    return { out: { checks: saved.map(m => { try { const rep = checkMate(board, m.ref, load(m.path), m.otherRef, m.mode, m.map, m.name ?? m.path); next = noteTool(next, 'Stecker', m.ref, faults(rep)); return reportOut(rep, m) } catch (e) { if (e instanceof FolderError) throw e; /* erst den Nutzer fragen */ return { path: m.path, ref: m.ref, other_ref: m.otherRef, error: (e as Error).message } } }) }, board: next === board ? undefined : next }
  }
  const other = load(a.other_path)
  const ref = a.ref ?? list[0]?.ref
  if (!ref) throw new Error('Auf dieser Platine ist kein Steckverbinder erkannt.')
  const here = board.footprints.find(f => f.ref === ref)
  const some = (b: Board) => few(connectors(b).map(f => f.ref), 30) || 'keine erkannt'
  if (!here) throw new Error(`Stecker ${ref} gibt es auf dieser Platine nicht. Steckverbinder hier: ${some(board)}.`)
  const otherRef = a.other_ref ?? suggestPartner(connInfo(board, here), other)
  if (!otherRef) throw new Error('Auf der Gegenplatine ist kein Steckverbinder erkannt.')
  if (!other.footprints.some(f => f.ref === otherRef)) throw new Error(`Stecker ${otherRef} gibt es auf der Gegenplatine nicht. Steckverbinder dort: ${some(other)}.`)
  if (a.mode === 'custom' && !Object.keys(a.map ?? {}).length) throw new Error('mode "custom" braucht map: Pin hier → Pin dort, z. B. {"1": "2"}.')
  const mode = a.mode ?? 'straight'
  const name = other.name || a.other_path
  const rep = checkMate(board, ref, other, otherRef, mode, a.map, name)
  let next: Board | undefined = noteTool(board, 'Stecker', ref, faults(rep)); if (next === board) next = undefined
  if (a.save) {
    const m: MateRef = { path: a.other_path, name, ref, otherRef, mode, ...(mode === 'custom' && a.map ? { map: a.map } : {}) }
    next = { ...(next ?? board), mates: [...(board.mates ?? []).filter(x => !(x.path === m.path && x.ref === m.ref)), m] }
  }
  if (a.format === 'markdown') return { out: { markdown: mateMarkdown(rep) }, board: next }
  return { out: { ...reportOut(rep, { path: a.other_path, ref, otherRef, mode }), ...(a.other_ref ? {} : { other_ref_suggested: otherRef }), ...(a.save ? { saved: 'Verweis im Projekt gespeichert' } : {}) }, board: next }
}
/** fürs Gesamturteil */
const faults = (rep: ReturnType<typeof checkMate>) => rep.findings.filter(f => f.severity === 'warn' || f.severity === 'error').map(f => ({ text: f.title, level: f.severity as 'warn' | 'error' }))
function reportOut(rep: ReturnType<typeof checkMate>, m: Pick<MateRef, 'path' | 'ref' | 'otherRef' | 'mode'>) {
  return {
    path: m.path, ref: m.ref, other_ref: m.otherRef, mode: m.mode, mode_text: MATE_MODES[m.mode],
    connector_here: { value: rep.a.value, pins: rep.a.pins.length, pitch_mm: rep.a.pitch, rows: rep.a.rows, gender: rep.a.gender },
    connector_there: { value: rep.b.value, pins: rep.b.pins.length, pitch_mm: rep.b.pitch, rows: rep.b.rows, gender: rep.b.gender },
    counts: rep.counts, mechanics: rep.mech,
    pins: rep.rows.map(r => ({ pin: r.a || null, other_pin: r.b ?? null, here: pinFnText(r.fa), there: pinFnText(r.fb), level: r.level, text: r.text })),
    note: 'Strom je Pin: Richtwert nach Raster (geschätzt), Ströme aus den Netzklassen; Spannungen aus Netznamen und Spannungsverfolgung.'
  }
}
