// MCP-Werkzeuge thermal_compare (Wärme: Messung gegen Rechnung), hot_loop (Schaltschleifen) und connector_check
// (Steckverbinder zwischen Platinen). Logik in src/core; hier nur Ein-/Ausgabe.
import type { Board } from '../core/model'
import { classify } from '../core/packages'
import { resolvePart } from '../core/parts/resolve'
import { autoPowers, effectivePowers } from '../core/thermal/autoPower'
import { defaultThermalSettings, simulateThermal, type PartPower, type ThermalSettings } from '../core/thermal/solver'
import { calibrate, compareMeasurements, withCalib, CALIB_DEFAULT, CALIB_LABEL, type CalibKey, type ThermalPoint, type CompareResult } from '../core/thermal/measure'
import { analyzeHotLoops, hotLoopMarkdown, HOT_LOOP_SOURCE, LOOP_LIMITS } from '../core/emc/hotLoop'
import { checkMate, connInfo, connectors, mateMarkdown, MATE_MODES, pinFnText, suggestPartner, type MateMode, type MateRef } from '../core/review/mate'

const r1 = (v: number, d = 2) => Number.isFinite(v) ? +v.toFixed(d) : null

export interface PointArg { ref?: string; x?: number; y?: number; side?: 'top' | 'bottom'; target?: 'case' | 'board'; temp_c: number; ambient_c: number; minutes?: number; when?: string; condition?: string; current_a?: number; emissivity?: number; surface?: ThermalPoint['surface']; note?: string }
export interface ThermalCompareArgs { points?: PointArg[]; save_points?: boolean; powers?: Record<string, number>; ambient_c?: number; use_calibration?: boolean; calibrate?: boolean; apply_calibration?: boolean; format?: 'json' | 'markdown' }

/** Wärmerechnung wie in der App (Leistungen automatisch, eigene Werte gehen vor) */
function thermalRunner(board: Board, powers: Record<string, number>, settings: ThermalSettings) {
  const pkgs = new Map(board.footprints.map(f => [f.ref, classify(f)]))
  let auto: ReturnType<typeof autoPowers> = []
  try { auto = autoPowers({ board, pkgs, ambient: settings.ambient }) } catch { auto = [] }
  const eff = effectivePowers(auto, powers)
  const pp: PartPower[] = Object.entries(eff).filter(([, w]) => w > 0).flatMap(([ref, power]) => {
    const f = board.footprints.find(x => x.ref === ref)
    if (!f) return []
    const r = resolvePart(f, pkgs.get(ref)!)
    return [{ ref, power, rb: r.rb, ...(Number.isFinite(r.ra) ? { ra: r.ra } : {}), tMax: r.tMax }]
  })
  if (!pp.length) throw new Error('Keine Verlustleistung bekannt – powers angeben (W je Bauteil), sonst gibt es nichts zu rechnen.')
  return { pp, run: (s: ThermalSettings) => simulateThermal(board, pp, s) }
}

const rowsOut = (c: CompareResult) => c.rows.map(r => ({ id: r.id, point: r.label, side: r.side, measured_c: r.measured, ambient_c: r.ambient, predicted_c: r.predicted !== undefined ? r1(r.predicted, 1) : null, deviation_k: r.dev !== undefined ? r1(r.dev, 1) : null, deviation_pct_of_rise: r.devPct !== undefined ? r1(r.devPct, 0) : null, compared_with: r.basis, ...(r.why ? { not_comparable: r.why } : {}), ...(r.warn ? { warning: r.warn } : {}) }))

export function thermalCompare(board: Board, a: ThermalCompareArgs): { out: unknown; board?: Board } {
  let points = board.thermalMeasure?.points ?? []
  if (a.points?.length) points = a.points.map((p, i) => {
    if (!p.ref && (p.x === undefined || p.y === undefined)) throw new Error(`Messpunkt ${i + 1}: ref (Bauteil) oder x/y (mm) angeben.`)
    if (p.ref && !board.footprints.some(f => f.ref === p.ref)) throw new Error(`Messpunkt ${i + 1}: Bauteil ${p.ref} gibt es nicht.`)
    const q: ThermalPoint = { id: `m${i + 1}`, side: p.side ?? (p.ref ? (board.footprints.find(f => f.ref === p.ref)!.side === 'bottom' ? 'bottom' : 'top') : 'top'), t: p.temp_c, ambient: p.ambient_c }
    if (p.ref) q.ref = p.ref; else q.at = { x: p.x!, y: p.y! }
    if (p.target) q.target = p.target
    if (p.minutes !== undefined) q.minutes = p.minutes
    if (p.when) q.when = p.when
    if (p.condition) q.condition = p.condition
    if (p.current_a !== undefined) q.current = p.current_a
    if (p.emissivity !== undefined) q.emissivity = p.emissivity
    if (p.surface) q.surface = p.surface
    if (p.note) q.note = p.note
    return q
  })
  if (!points.length) throw new Error('Keine Messpunkte: points angeben (Bauteil oder x/y, Seite, gemessene Temperatur, Umgebung) oder zuerst in der App erfassen.')
  const ambient = a.ambient_c ?? 25
  const calib = a.use_calibration === false ? undefined : board.thermalMeasure?.calib
  const base: ThermalSettings = { ...defaultThermalSettings, ambient, frames: 40 }
  const { run } = thermalRunner(board, a.powers ?? {}, base)
  const res = run(withCalib(base, calib))
  const cmp = compareMeasurements(board, res, points, ambient)
  let next: Board | undefined = a.save_points && a.points?.length ? { ...board, thermalMeasure: { ...board.thermalMeasure, points } } : undefined
  let cal: unknown
  if (a.calibrate || a.apply_calibration) {
    const c = calibrate(board, points, ambient, p => run(withCalib({ ...base, frames: 20 }, p)), { start: calib ? { kz: calib.kz, tht: calib.tht, conv: calib.conv } : undefined })
    cal = {
      proposal: Object.fromEntries((Object.keys(CALIB_DEFAULT) as CalibKey[]).map(k => [k, { label: CALIB_LABEL[k], default: CALIB_DEFAULT[k], value: r1(c.params[k], 3), fixed: c.fixed.includes(k), at_bound: c.atBound.includes(k) }])),
      rms_before_k: r1(c.before.rms, 2), rms_after_k: r1(c.after.rms, 2), rows_after: rowsOut(c.after), note: c.note, applied: !!a.apply_calibration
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
    ...(cal ? { calibration: cal } : {}), ...(next ? { saved: 'Messpunkte/Kalibrierung im Projekt gespeichert' } : {})
  }
  if (a.format === 'markdown') {
    const L = ['# Wärme: Messung gegen Rechnung', '', cmp.verdict.text, '', '| Messpunkt | gemessen | gerechnet | Abweichung | Vergleich |', '|---|---|---|---|---|',
      ...cmp.rows.map(r => `| ${r.label} | ${r.measured} °C | ${r.predicted !== undefined ? r.predicted.toFixed(1) + ' °C' : '–'} | ${r.dev !== undefined ? `${r.dev.toFixed(1)} K${r.devPct !== undefined ? ` (${r.devPct.toFixed(0)} %)` : ''}` : r.why ?? '–'} | ${r.basis} |`)]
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
    return { out: { checks: saved.map(m => { try { return reportOut(checkMate(board, m.ref, load(m.path), m.otherRef, m.mode, m.map, m.name ?? m.path), m) } catch (e) { return { path: m.path, ref: m.ref, other_ref: m.otherRef, error: (e as Error).message } } }) } }
  }
  const other = load(a.other_path)
  const ref = a.ref ?? list[0]?.ref
  if (!ref) throw new Error('Auf dieser Platine ist kein Steckverbinder erkannt.')
  const otherRef = a.other_ref ?? suggestPartner(connInfo(board, board.footprints.find(f => f.ref === ref)!), other)
  if (!otherRef) throw new Error('Auf der Gegenplatine ist kein Steckverbinder erkannt.')
  const mode = a.mode ?? 'straight'
  const name = other.name || a.other_path
  const rep = checkMate(board, ref, other, otherRef, mode, a.map, name)
  let next: Board | undefined
  if (a.save) {
    const m: MateRef = { path: a.other_path, name, ref, otherRef, mode, ...(mode === 'custom' && a.map ? { map: a.map } : {}) }
    next = { ...board, mates: [...(board.mates ?? []).filter(x => !(x.path === m.path && x.ref === m.ref)), m] }
  }
  if (a.format === 'markdown') return { out: { markdown: mateMarkdown(rep) }, board: next }
  return { out: { ...reportOut(rep, { path: a.other_path, ref, otherRef, mode }), ...(a.other_ref ? {} : { other_ref_suggested: otherRef }), ...(next ? { saved: 'Verweis im Projekt gespeichert' } : {}) }, board: next }
}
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
