// Rechner für den MCP-Server und den Assistenten: dieselben Funktionen wie im Rechner der App (src/core/calc,
// src/core/stackup.ts). Die calc_*-Werkzeuge lesen nur und brauchen kein offenes Projekt – außer für eine Lage (layer).
import type { Board } from '../core/model'
import { trackCalc, traceCopper, viaCalc } from '../core/calc/trace'
import { lineZ, pairZ, widthFor, type LineGeom } from '../core/calc/impedance'
import { peakOf, spacingAll, mainsAdvice, IPC2221_SPACING, type SpacingCol } from '../core/calc/clearance'
import { dividerOut, findDivider, formatOhm, nearestE, SERIES_NAMES, type ESeries } from '../core/calc/eseries'
import { applyCalc, removePair } from '../core/calc/apply'
import { lineGeometry, setStackup, stackupOf, STACKUPS, type Dielectric } from '../core/stackup'
import { parseOhms } from '../core/export/passiveValues'
import { fabOf, rulesOf } from '../core/rules'
import { setNetCurrent } from '../core/current/ampacity'

const r = (v: number, d = 3) => +v.toFixed(d)

export interface CalcTraceArgs { current: number; temp_rise?: number; copper_um?: number; inner?: boolean; length_mm?: number; ambient_c?: number; via_drill?: number; plating_um?: number; via_length_mm?: number }
/**
 * Leiterbahn und Via für einen Dauerstrom (IPC-2221). Kupfer und Platinendicke kommen aus dem Projekt, falls eins offen ist,
 * sonst 35 µm außen, 17,5 µm innen und 1,6 mm. inner gilt nur, wenn die Platine Innenlagen hat (oder kein Projekt offen ist).
 */
export function calcTrace(board: Board | null, a: CalcTraceArgs) {
  if (!(a.current > 0)) throw new Error('current (Strom in A) muss größer als 0 sein.')
  const dT = a.temp_rise ?? 10
  // wie im Rechner der App: innen nur ab 3 Kupferlagen, ohne Projekt 17,5 µm innen
  const cu = traceCopper(board, !!a.inner), inner = cu.inner
  const t = a.copper_um ? a.copper_um / 1000 : cu.t
  const tr = trackCalc({ current: a.current, dT, t, outer: !inner, length: a.length_mm, ambient: a.ambient_c })
  const drill = a.via_drill ?? (board ? rulesOf(board).viaDrill : 0.3)
  const v = viaCalc({ drill, plating: (a.plating_um ?? 18) / 1000, length: a.via_length_mm ?? board?.thickness ?? 1.6, dT, current: a.current })
  return {
    width_mm: r(tr.width, 4), rule_width_mm: tr.ruleWidth, layer: inner ? 'innen' : 'außen', ...(a.inner && !inner ? { layer_note: 'Die Platine hat keine Innenlage – außen gerechnet.' } : {}), copper_um: r(t * 1000, 1), temp_rise_k: dT, trace_temp_c: tr.tempC,
    ...(tr.resistance !== undefined ? { length_mm: a.length_mm, resistance_mohm: r(tr.resistance * 1000, 2), drop_mv: r(tr.drop! * 1000, 1), power_mw: r(tr.power! * 1000, 1) } : {}),
    via: { drill_mm: drill, plating_um: a.plating_um ?? 18, capacity_a: r(v.capacity, 3), resistance_mohm: r(v.resistance * 1000, 3), vias_needed: v.count },
    formula: 'IPC-2221: I = k·ΔT^0,44·A^0,725 (k = 0,048 außen, 0,024 innen; A in mil²); Via als abgewickelte Hülse',
    note: 'Dauerstrom, vorsichtig gerechnet – Flächen und Nachbarbahnen kühlen mit. „Strom je Leiterbahn" und die Bestellampel rechnen mit +10 °C Erwärmung.'
  }
}

/** Lage nach Name: "top"/"bottom", "F.Cu", "In1.Cu" … */
function layerOf(b: Board, l: string): string {
  const map: Record<string, string> = { top: b.copperLayers[0], bottom: b.copperLayers[b.copperLayers.length - 1] }
  const x = map[l.toLowerCase()] ?? b.copperLayers.find(c => c.toLowerCase() === l.toLowerCase())
  if (!x) throw new Error(`Lage ${l} gibt es nicht. Möglich: top, bottom oder ${b.copperLayers.join(', ')}.`)
  return x
}

export interface CalcImpedanceArgs {
  layer?: string; differential?: boolean; target_ohm?: number; width?: number; gap?: number
  structure?: 'microstrip' | 'stripline'; height?: number; height2?: number; er?: number; copper_um?: number
}
/**
 * Wellenwiderstand oder Breite. Mit layer (und offenem Projekt) aus dem Lagenaufbau der Platine, sonst aus height/er.
 * target_ohm → Breite suchen; width → Ω ausrechnen. differential: Paar mit Spalt gap.
 */
export function calcImpedance(board: Board | null, a: CalcImpedanceArgs) {
  let geom: LineGeom, layer: string | undefined, stack: { id: string; name: string; assumed: boolean } | undefined, warn: string | undefined, ref = ''
  if (a.layer) {
    if (!board) throw new Error('Für layer muss ein Projekt offen sein. Ohne Projekt height und er angeben.')
    layer = layerOf(board, a.layer)
    const st = stackupOf(board), g = lineGeometry(board, layer, st)
    stack = { id: st.id, name: st.name, assumed: st.assumed }
    if (g.kind === 'none') throw new Error(g.why)
    if (g.kind === 'plane') throw new Error(`${layer} ist eine Fläche (${g.what}) – dort verläuft keine geführte Leitung.`)
    geom = g.kind === 'micro' ? { kind: 'micro', h: g.h, er: g.er, t: a.copper_um ? a.copper_um / 1000 : g.t } : { kind: 'strip', h1: g.h1, h2: g.h2, er: g.er, t: a.copper_um ? a.copper_um / 1000 : g.t }
    warn = g.warn; ref = g.kind === 'micro' ? g.ref : g.refs.join(' / ')
  } else {
    if (!(a.height && a.height > 0)) throw new Error('Ohne layer braucht es height (Abstand Bahn ↔ Fläche in mm) und er (Dielektrizitätszahl).')
    const t = (a.copper_um ?? 35) / 1000, er = a.er ?? 4.5
    geom = a.structure === 'stripline' ? { kind: 'strip', h1: a.height, h2: a.height2 ?? a.height, er, t } : { kind: 'micro', h: a.height, er, t }
  }
  const gap = a.differential ? a.gap ?? (board ? Math.max(0.15, rulesOf(board).clearance) : 0.15) : undefined
  let width: number
  if (a.target_ohm) {
    const w = widthFor(geom, a.target_ohm, gap)
    if (!w) throw new Error(`${a.target_ohm} Ω ist mit Breiten zwischen 0,01 und 20 mm nicht erreichbar.`)
    width = w.w
  } else if (a.width && a.width > 0) width = a.width
  else throw new Error('target_ohm (Breite suchen) oder width (Ω ausrechnen) angeben.')
  const res = gap === undefined ? lineZ(geom, width) : pairZ(geom, width, gap)
  const fab = board ? fabOf(rulesOf(board), board) : undefined
  return {
    structure: geom.kind === 'micro' ? 'microstrip' : 'stripline', ...(layer ? { layer } : {}), differential: gap !== undefined,
    width_mm: r(width, 4), ...(gap !== undefined ? { gap_mm: gap } : {}), ohm: r(res.z, 2), ...(res.ipc !== undefined ? { ipc_ohm: r(res.ipc, 2) } : {}),
    eeff: r(res.eeff, 3), delay_ps_per_mm: r(res.delay, 3),
    geometry: geom.kind === 'micro' ? { height_mm: r(geom.h, 4), er: r(geom.er, 3), copper_um: r(geom.t * 1000, 1), ...(ref ? { reference: ref } : {}) } : { height_above_mm: r(geom.h1, 4), height_below_mm: r(geom.h2, 4), er: r(geom.er, 3), copper_um: r(geom.t * 1000, 1), ...(ref ? { references: ref } : {}) },
    ...(stack ? { stackup: stack } : {}), ...(warn ? { warning: warn } : {}),
    ...(fab && width < fab.track - 1e-9 ? { below_fab: `Breite unter der Fertigungsgrenze ${fab.track} mm` } : {}),
    formula: geom.kind === 'micro' ? 'Mikrostreifen nach Hammerstad-Jensen 1980' + (gap !== undefined ? ', Paar nach IPC-2141A' : '') : 'Streifenleiter nach Wheeler 1978 (Wadell 1991)' + (gap !== undefined ? ', Paar nach IPC-2141A' : ''),
    source: 'geschlossene Formeln, etwa ±5 %; ohne Lötstopplack (senkt um etwa 1–3 Ω). Lagenaufbau JLC abgelesen auf jlcpcb.com/impedance (12/2026).'
  }
}

export interface CalcClearanceArgs { volts: number; ac?: boolean; where?: 'outer' | 'coated' | 'inner' | 'high' }
const COL: Record<NonNullable<CalcClearanceArgs['where']>, SpacingCol> = { outer: 'B2', coated: 'B4', inner: 'B1', high: 'B3' }
/** Abstand nach Spannung (IPC-2221A Tab. 6-1), dazu der Hinweis für Netzspannung. */
export function calcClearance(a: CalcClearanceArgs) {
  const peak = peakOf(Math.abs(a.volts), !!a.ac), all = spacingAll(peak)
  return {
    volts: a.volts, ac: !!a.ac, peak_v: r(peak, 1),
    outer: all.B2, coated: all.B4, inner: all.B1, high: all.B3, unit: 'mm',
    ...(a.where ? { chosen: all[COL[a.where]] } : {}),
    mains: mainsAdvice(Math.abs(a.volts), !!a.ac),
    columns: 'outer = B2 außen ohne Lack bis 3050 m, coated = B4 außen mit dauerhaftem Lack, inner = B1 Innenlage, high = B3 außen ohne Lack über 3050 m',
    source: IPC2221_SPACING.source, note: 'IPC-2221 ist eine Funktionsregel, keine Sicherheitsnorm.'
  }
}

export interface CalcResistorsArgs { series?: string; value?: string | number; vin?: number; vout?: number; vref?: number; sum_ohm?: number; count?: number }
/** Normwerte: nächster Wert einer E-Reihe, Spannungsteiler (vin → vout) oder Regler-Rückführung (vref, vout). */
export function calcResistors(a: CalcResistorsArgs) {
  const series = (a.series?.toUpperCase() ?? 'E24') as ESeries
  if (!SERIES_NAMES.includes(series)) throw new Error(`Reihe ${a.series} gibt es nicht. Möglich: ${SERIES_NAMES.join(', ')}.`)
  if (a.value !== undefined) {
    const v = typeof a.value === 'number' ? a.value : parseOhms(a.value)
    if (!v || !(v > 0)) throw new Error(`Wert ${a.value} nicht lesbar – z. B. 5000, "4k7" oder "5,1 k".`)
    const n = nearestE(v, series)
    return { series, value_ohm: v, nearest_ohm: n.value, nearest: formatOhm(n.value), error_percent: r(n.err * 100, 2), below_ohm: n.below, above_ohm: n.above }
  }
  const n = Math.max(1, Math.min(20, a.count ?? 5))
  if (a.vref && a.vout) {
    if (!(a.vout > a.vref)) throw new Error('Bei der Rückführung muss vout größer als vref sein.')
    const hits = findDivider({ ratio: a.vref / a.vout, series, sum: a.sum_ohm ?? 100e3, n })
    return { series, mode: 'feedback', formula: 'Vout = Vref · (1 + R1/R2); R1 oben (Ausgang → FB), R2 unten (FB → GND)', hits: hits.map(h => ({ r1_ohm: h.r1, r2_ohm: h.r2, r1: formatOhm(h.r1), r2: formatOhm(h.r2), vout: r(a.vref! / h.ratio, 4), error_percent: r((1 / (1 + h.err) - 1) * 100, 3), current_ua: r(a.vref! / h.ratio / h.sum * 1e6, 2) })) }
  }
  if (a.vin && a.vout !== undefined) {
    if (!(a.vout > 0 && a.vout < a.vin)) throw new Error('Beim Spannungsteiler muss 0 < vout < vin sein.')
    const hits = findDivider({ ratio: a.vout / a.vin, series, sum: a.sum_ohm ?? 20e3, n })
    return { series, mode: 'divider', formula: 'Vout = Vin · R2/(R1 + R2); R1 oben, R2 unten', hits: hits.map(h => ({ r1_ohm: h.r1, r2_ohm: h.r2, r1: formatOhm(h.r1), r2: formatOhm(h.r2), vout: r(dividerOut(a.vin!, h.r1, h.r2).vout, 4), error_percent: r(h.err * 100, 3), current_ma: r(a.vin! / h.sum * 1000, 4) })) }
  }
  throw new Error('value (nächster Normwert), vin + vout (Spannungsteiler) oder vref + vout (Regler-Rückführung) angeben.')
}

export interface SetStackupArgs { id: string; dielectrics?: { h: number; er: number; kind?: 'prepreg' | 'core' }[]; preview?: boolean }
/** Lagenaufbau wählen; mit preview nur ansehen. Liefert die neue Platine (oder null bei preview). */
export function setStackupTool(board: Board, a: SetStackupArgs): { board: Board | null; out: object } {
  const diel: Dielectric[] | undefined = a.dielectrics?.map(d => ({ kind: d.kind ?? 'prepreg', h: d.h, er: d.er }))
  const res = setStackup(board, a.id, diel)
  const st = stackupOf(res.board)
  return {
    board: a.preview ? null : res.board,
    out: { applied: !a.preview, id: st.id, name: st.name, changes: res.changes, dielectrics: st.diel.map(d => ({ kind: d.kind, material: d.material, height_mm: d.h, er: d.er })), choices: Object.keys(STACKUPS).filter(k => STACKUPS[k].layers === board.copperLayers.length) }
  }
}

export interface SetNetCurrentArgs { net: string; current?: number }
/**
 * Dauerstrom eines einzelnen Netzes eintragen (wie „Netz: nur Strom eintragen" im Rechner und „Strom je Leiterbahn" im
 * Layout) oder ohne current wieder löschen. Der Strom am Netz geht dem Strom der Netzklasse vor.
 */
export function setNetCurrentTool(board: Board, a: SetNetCurrentArgs): { board: Board; out: object } {
  const name = a.net.replace(/^\//, '')
  if (a.current !== undefined) {
    const res = applyCalc(board, { kind: 'net', name }, { current: a.current })
    return { board: res.board, out: { net_current: rulesOf(res.board).netCurrent ?? {}, changes: res.changes, ...(res.warnings.length ? { warnings: res.warnings } : {}) } }
  }
  const rules = rulesOf(board), old = Object.keys(rules.netCurrent ?? {}).find(k => k.replace(/^\//, '').toUpperCase() === name.toUpperCase())
  if (!old) throw new Error(`Am Netz ${name} ist kein Strom eingetragen.`)
  const next = setNetCurrent(rules, old, undefined)
  return { board: { ...board, rules: next }, out: { net_current: next.netCurrent ?? {}, changes: [`Netz ${old}: Strom ${rules.netCurrent![old].toLocaleString('de-DE')} A entfernt`] } }
}

export interface SetDiffPairArgs { name: string; p?: string; n?: string; gap?: number; width?: number; skew?: number; remove?: boolean }
/** Differenzpaar setzen oder entfernen – samt Paarklasse, genau wie „als Regel übernehmen" im Rechner. */
export function setDiffPairTool(board: Board, a: SetDiffPairArgs): { board: Board; out: object } {
  const res = a.remove ? removePair(board, a.name) : applyCalc(board, { kind: 'pair', name: a.name, p: a.p, n: a.n }, { pairWidth: a.width, pairGap: a.gap, skew: a.skew })
  const rules = rulesOf(res.board)
  const pair = rules.diffPairs?.find(p => p.name.toUpperCase() === a.name.toUpperCase())
  const cls = rules.classes.find(c => pair && c.name === `Paar ${pair.name}`)
  return { board: res.board, out: { pair: pair ?? null, class: cls ?? null, changes: res.changes, ...(res.warnings.length ? { warnings: res.warnings } : {}) } }
}
