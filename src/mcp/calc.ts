// Rechner für den MCP-Server und den Assistenten: dieselben Funktionen wie im Rechner der App (src/core/calc,
// src/core/stackup.ts). Die calc_*-Werkzeuge lesen nur und brauchen kein offenes Projekt – außer für eine Lage (layer).
import type { Board } from '../core/model'
import { setCopper } from '../core/edit/look'
import { setOuterCopper, thickCopper, thickExtra } from '../core/edit/rings'
import { trackCalc, traceCopper, viaCalc } from '../core/calc/trace'
import { lineZ, pairZ, widthFor, type LineGeom } from '../core/calc/impedance'
import { peakOf, spacingAll, mainsAdvice, IPC2221_SPACING, type SpacingCol } from '../core/calc/clearance'
import { dividerNotes, dividerOut, findDivider, formatOhm, nearestE, SERIES_NAMES, type ESeries } from '../core/calc/eseries'
import { applyCalc, removePair } from '../core/calc/apply'
import { ETCH_RATIO, lineGeometry, setStackup, stackupOf, STACKUPS, type Dielectric } from '../core/stackup'
import type { Basis } from '../core/calc/basis'
import { TRUST_LABEL } from '../core/calc/basis'
import { parseOhms } from '../core/export/passiveValues'
import { fabOf, rulesOf } from '../core/rules'
import { setNetCurrent } from '../core/current/ampacity'
import { limitCtx } from '../core/review/derating'
import { feedCurrents, shortFeeds } from '../core/review/feedCurrent'
import { viaPlatingOf } from '../core/rules'

const r = (v: number, d = 3) => +v.toFixed(d)
/** Womit gerechnet wurde, je eine Zeile: „Kupferdicke: 35 µm (aus der Platine)"; bei angenommenen Angaben mit der Frage an den Nutzer */
const assumptions = (b: Basis | undefined) => (b?.inputs ?? []).map(i => `${i.name}: ${i.value || 'keine Angabe'} (${TRUST_LABEL[i.trust]})${i.ask ? ' – ' + i.ask : ''}`)
/** Angaben prüfen: fehlt = in Ordnung, sonst größer als lo und höchstens hi – ein falscher Wert soll nie still eine Zahl ergeben */
const need = (v: number | undefined, hi: number, what: string, lo = 0, atLo = false) => {
  if (v !== undefined && !((atLo ? v >= lo : v > lo) && v <= hi)) throw new Error(`${what} muss ${atLo ? 'mindestens' : 'größer als'} ${String(lo).replace('.', ',')} und höchstens ${hi.toLocaleString('de-DE')} sein.`)
}

export interface CalcTraceArgs { current: number; temp_rise?: number; copper_um?: number; inner?: boolean; length_mm?: number; ambient_c?: number; via_drill?: number; plating_um?: number; via_length_mm?: number }
/**
 * Leiterbahn und Via für einen Dauerstrom (IPC-2221). Kupfer und Platinendicke kommen aus dem Projekt, falls eins offen ist,
 * sonst 35 µm außen, 17,5 µm innen und 1,6 mm. inner gilt nur, wenn die Platine Innenlagen hat (oder kein Projekt offen ist).
 */
export function calcTrace(board: Board | null, a: CalcTraceArgs) {
  need(a.current ?? NaN, 1000, 'current (Strom in A)')
  need(a.temp_rise, 200, 'temp_rise (Erwärmung in K)'); need(a.copper_um, 1000, 'copper_um (Kupferdicke in µm)'); need(a.length_mm, 1e5, 'length_mm'); need(a.ambient_c, 200, 'ambient_c (°C)', -60, true)
  need(a.via_drill, 10, 'via_drill (mm)'); need(a.plating_um, 200, 'plating_um (µm)'); need(a.via_length_mm, 20, 'via_length_mm')
  const dT = a.temp_rise ?? 10
  // wie im Rechner der App: innen nur ab 3 Kupferlagen, ohne Projekt 17,5 µm innen
  const cu = traceCopper(board, !!a.inner), inner = cu.inner
  const t = a.copper_um ? a.copper_um / 1000 : cu.t
  const tr = trackCalc({ current: a.current, dT, t, outer: !inner, length: a.length_mm, ambient: a.ambient_c })
  const drill = a.via_drill ?? (board ? rulesOf(board).viaDrill : 0.3)
  // Hülsendicke wie überall im Projekt: Regel oder Fertigungsprofil der Platine
  const own = board && a.plating_um === undefined ? viaPlatingOf(board) : undefined, plating = a.plating_um ?? (own ? own.mm * 1000 : 18)
  const v = viaCalc({ drill, plating: plating / 1000, length: a.via_length_mm ?? board?.thickness ?? 1.6, dT, current: a.current })
  return {
    width_mm: r(tr.width, 4), rule_width_mm: tr.ruleWidth, ...(tr.rise2152 !== undefined ? { rise_without_plane_k: r(tr.rise2152, 0) } : {}), layer: inner ? 'innen' : 'außen', ...(a.inner && !inner ? { layer_note: 'Die Platine hat keine Innenlage – außen gerechnet.' } : {}), copper_um: r(t * 1000, 1), temp_rise_k: dT, trace_temp_c: tr.tempC,
    ...(tr.resistance !== undefined ? { length_mm: a.length_mm, resistance_mohm: r(tr.resistance * 1000, 2), drop_mv: r(tr.drop! * 1000, 1), power_mw: r(tr.power! * 1000, 1) } : {}),
    via: { drill_mm: drill, plating_um: r(plating, 1), ...(own ? { plating_source: own.source } : {}), capacity_a: r(v.capacity, 3), resistance_mohm: r(v.resistance * 1000, 3), vias_needed: v.count },
    formula: 'IPC-2221: I = k·ΔT^0,44·A^0,725 (k = 0,048 außen, 0,024 innen; A in mil²); Via als abgewickelte Hülse',
    limits: [...(tr.basis?.limits ?? []), ...(v.basis?.limits ?? []).map(l => 'Via: ' + l)],
    note: (tr.rise2152 !== undefined && tr.rise2152 > 1.2 * dT
      ? `IPC-2221 setzt eine Kupferfläche auf der Gegenseite voraus. Ohne sie wird diese Bahn nach den Messungen der IPC-2152 rund ${tr.rise2152.toFixed(0)} K warm statt ${String(dT).replace('.', ',')} K (rise_without_plane_k) – dann breiter wählen.`
      : 'Dauerstrom, eine einzelne Bahn; Nachbarbahnen und Bauteile sind nicht enthalten.') + ' „Strom je Leiterbahn" und die Bestellampel rechnen mit +10 °C Erwärmung.'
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
  /** Masse auf derselben Lage im Abstand … neben der Bahn (mm) */
  coplanar_gap?: number
}
/**
 * Wellenwiderstand oder Breite. Mit layer (und offenem Projekt) aus dem Lagenaufbau der Platine, sonst aus height/er.
 * target_ohm → Breite suchen; width → Ω ausrechnen. differential: Paar mit Spalt gap.
 */
export function calcImpedance(board: Board | null, a: CalcImpedanceArgs) {
  need(a.target_ohm, 500, 'target_ohm (Ω)'); need(a.width, 100, 'width (mm)'); need(a.gap, 100, 'gap (mm)'); need(a.height, 20, 'height (mm)'); need(a.height2, 20, 'height2 (mm)'); need(a.er, 30, 'er (Dielektrizitätszahl)', 1, true); need(a.copper_um, 1000, 'copper_um (µm)'); need(a.coplanar_gap, 100, 'coplanar_gap (mm)')
  let geom: LineGeom, layer: string | undefined, stack: { id: string; name: string; assumed: boolean } | undefined, warn: string | undefined, ref = ''
  if (a.layer) {
    if (!board) throw new Error('Für layer muss ein Projekt offen sein. Ohne Projekt height und er angeben.')
    layer = layerOf(board, a.layer)
    const st = stackupOf(board), g = lineGeometry(board, layer, st)
    stack = { id: st.id, name: st.name, assumed: st.assumed }
    if (g.kind === 'none') throw new Error(g.why)
    if (g.kind === 'plane') throw new Error(`${layer} ist eine Fläche (${g.what}) – dort verläuft keine geführte Leitung.`)
    // ganze Geometrie: Lötstopplack, Ätzprofil und Schichten gehören zur Rechnung; eigene Kupferdicke ändert auch das Ätzprofil
    geom = g
    if (a.copper_um) { const t = a.copper_um / 1000; geom = { ...g, t, etch: t * ETCH_RATIO, src: g.src?.map(i => i.name === 'Kupferdicke' ? { name: i.name, value: `${String(a.copper_um).replace('.', ',')} µm`, trust: 'eingabe' as const } : i.name === 'Ätzprofil' ? { ...i, value: `Bahn oben ${String(r(t * ETCH_RATIO * 1000, 1)).replace('.', ',')} µm schmaler` } : i) } }
    warn = g.warn; ref = g.kind === 'micro' ? g.ref : g.refs.join(' / ')
  } else {
    if (!(a.height && a.height > 0)) throw new Error('Ohne layer braucht es height (Abstand Bahn ↔ Fläche in mm) und er (Dielektrizitätszahl).')
    const t = (a.copper_um ?? 35) / 1000, er = a.er ?? 4.5
    geom = a.structure === 'stripline' ? { kind: 'strip', h1: a.height, h2: a.height2 ?? a.height, er, t } : { kind: 'micro', h: a.height, er, t }
  }
  if (a.coplanar_gap) geom = { ...geom, coplanar: a.coplanar_gap }
  const gap = a.differential ? a.gap ?? (board ? Math.max(0.15, rulesOf(board).clearance) : 0.15) : undefined
  let width: number
  if (a.target_ohm) {
    const w = widthFor(geom, a.target_ohm, gap)
    if (!w) throw new Error(`${a.target_ohm} Ω ist mit Breiten zwischen 0,01 und 20 mm nicht erreichbar.`)
    width = w.w
  } else if (a.width && a.width > 0) width = a.width
  else throw new Error('target_ohm (Breite suchen) oder width (Ω ausrechnen) angeben.')
  const res = gap === undefined ? lineZ(geom, width) : pairZ(geom, width, gap)
  const fab = board ? fabOf(rulesOf(board), board) : undefined, b = res.basis
  return {
    structure: geom.kind === 'micro' ? 'microstrip' : 'stripline', ...(layer ? { layer } : {}), differential: gap !== undefined,
    width_mm: r(width, 4), ...(gap !== undefined ? { gap_mm: gap } : {}), ohm: r(res.z, 2), ...(b?.lo !== undefined && b.hi !== undefined ? { range_ohm: [r(b.lo, 1), r(b.hi, 1)] } : {}), ...(res.zCommon !== undefined ? { common_ohm: r(res.zCommon, 2) } : {}), ...(a.coplanar_gap ? { coplanar_gap_mm: a.coplanar_gap } : {}),
    eeff: r(res.eeff, 3), delay_ps_per_mm: r(res.delay, 3),
    geometry: geom.kind === 'micro' ? { height_mm: r(geom.h, 4), er: r(geom.er, 3), copper_um: r(geom.t * 1000, 1), ...(ref ? { reference: ref } : {}) } : { height_above_mm: r(geom.h1, 4), height_below_mm: r(geom.h2, 4), er: r(geom.er, 3), copper_um: r(geom.t * 1000, 1), ...(ref ? { references: ref } : {}) },
    ...(stack ? { stackup: stack } : {}), ...(warn ? { warning: warn } : {}),
    ...(fab && width < fab.track - 1e-9 ? { below_fab: `Breite unter der Fertigungsgrenze ${fab.track} mm` } : {}),
    formula: b?.method ?? 'geschlossene Formel, Genauigkeit nicht bekannt',
    note: 'range_ohm: Spanne aus den üblichen Fertigungstoleranzen, nicht der Rechenfehler. Für garantierte Werte beim Bestellen Impedanzkontrolle mit genau diesem Lagenaufbau wählen.',
    assumptions: assumptions(b), ...(b?.limits?.length ? { limits: b.limits } : {})
  }
}

export interface CalcClearanceArgs { volts: number; ac?: boolean; where?: 'outer' | 'pads' | 'solder_mask' | 'coated' | 'inner' | 'high' }
const COL: Record<NonNullable<CalcClearanceArgs['where']>, SpacingCol> = { outer: 'B2', pads: 'A6', solder_mask: 'B4C', coated: 'B4', inner: 'B1', high: 'B3' }
/** Abstand nach Spannung (IPC-2221A Tab. 6-1), dazu der Hinweis für Netzspannung. */
export function calcClearance(a: CalcClearanceArgs) {
  if (!Number.isFinite(a.volts) || Math.abs(a.volts) > 100_000) throw new Error('volts: Spannung in V zwischen 0 und 100 000 angeben.')
  const peak = peakOf(Math.abs(a.volts), !!a.ac), all = spacingAll(peak)
  return {
    volts: a.volts, ac: !!a.ac, peak_v: r(peak, 1),
    outer: all.B2, pads: all.A6, solder_mask: all.B4C, coated: all.B4, inner: all.B1, high: all.B3, unit: 'mm',
    ...(a.where ? { chosen: all[COL[a.where]] } : {}),
    mains: mainsAdvice(Math.abs(a.volts), !!a.ac),
    columns: 'outer = B2 Bahnen außen ohne Lack bis 3050 m, pads = A6 blanke Pads und Anschlüsse, solder_mask = außen unter Lötstopplack (Ausgabe C 2023, gilt für übliche bestellte Platinen), coated = B4 außen mit zusätzlich aufgetragenem, dauerhaftem Schutzlack (Ausgabe A) – nicht der Lötstopplack, inner = B1 Innenlage, high = B3 außen ohne Lack über 3050 m',
    source: IPC2221_SPACING.source, note: 'IPC-2221 ist eine Funktionsregel, keine Sicherheitsnorm.'
  }
}

export interface CalcResistorsArgs { series?: string; value?: string | number; vin?: number; vout?: number; vref?: number; sum_ohm?: number; count?: number }
/** Normwerte: nächster Wert einer E-Reihe, Spannungsteiler (vin → vout) oder Regler-Rückführung (vref, vout). */
export function calcResistors(a: CalcResistorsArgs) {
  const series = (a.series?.toUpperCase() ?? 'E24') as ESeries
  if (!SERIES_NAMES.includes(series)) throw new Error(`Reihe ${a.series} gibt es nicht. Möglich: ${SERIES_NAMES.join(', ')}.`)
  need(a.sum_ohm, 1e9, 'sum_ohm (Ω)'); need(a.vref, 1000, 'vref (V)'); need(a.vin, 1e5, 'vin (V)'); need(a.vout, 1e5, 'vout (V)')
  if (a.value !== undefined) {
    const v = typeof a.value === 'number' ? a.value : parseOhms(a.value)
    if (!v || !(v > 0)) throw new Error(`Wert ${a.value} nicht lesbar – z. B. 5000, "4k7" oder "5,1 k".`)
    const n = nearestE(v, series)
    return { series, value_ohm: v, nearest_ohm: n.value, nearest: formatOhm(n.value), error_percent: r(n.err * 100, 2), below_ohm: n.below, above_ohm: n.above }
  }
  const n = Math.max(1, Math.min(20, a.count ?? 5)), noted = (hits: Parameters<typeof dividerNotes>[0], u: number) => { const l = dividerNotes(hits, u); return l.length ? { notes: l } : {} }
  if (a.vref && a.vin && a.vout) throw new Error('Entweder vin + vout (Spannungsteiler) oder vref + vout (Regler-Rückführung) angeben, nicht beides.')
  if (a.vref && a.vout) {
    if (!(a.vout > a.vref)) throw new Error('Bei der Rückführung muss vout größer als vref sein.')
    const hits = findDivider({ ratio: a.vref / a.vout, series, sum: a.sum_ohm ?? 100e3, n })
    return { series, mode: 'feedback', formula: 'Vout = Vref · (1 + R1/R2); R1 oben (Ausgang → FB), R2 unten (FB → GND)', hits: hits.map(h => ({ r1_ohm: h.r1, r2_ohm: h.r2, r1: formatOhm(h.r1), r2: formatOhm(h.r2), vout: r(a.vref! / h.ratio, 4), error_percent: r((1 / (1 + h.err) - 1) * 100, 3), current_ua: r(a.vref! / h.ratio / h.sum * 1e6, 2) })), ...noted(hits, a.vout) }
  }
  if (a.vin && a.vout !== undefined) {
    if (!(a.vout > 0 && a.vout < a.vin)) throw new Error('Beim Spannungsteiler muss 0 < vout < vin sein.')
    const hits = findDivider({ ratio: a.vout / a.vin, series, sum: a.sum_ohm ?? 20e3, n })
    return { series, mode: 'divider', formula: 'Vout = Vin · R2/(R1 + R2); R1 oben, R2 unten', hits: hits.map(h => ({ r1_ohm: h.r1, r2_ohm: h.r2, r1: formatOhm(h.r1), r2: formatOhm(h.r2), vout: r(dividerOut(a.vin!, h.r1, h.r2).vout, 4), error_percent: r(h.err * 100, 3), current_ma: r(a.vin! / h.sum * 1000, 4) })), ...noted(hits, a.vin) }
  }
  throw new Error('value (nächster Normwert), vin + vout (Spannungsteiler) oder vref + vout (Regler-Rückführung) angeben.')
}

export interface SetStackupArgs { id?: string; /** Außenkupfer in µm */ outer_um?: 35 | 70; /** Innenkupfer in µm */ inner_um?: 15 | 35 | 70; dielectrics?: { h: number; er: number; kind?: 'prepreg' | 'core' }[]; preview?: boolean }
/** Lagenaufbau wählen; mit preview nur ansehen. Liefert die neue Platine (oder null bei preview). */
export function setStackupTool(board: Board, a: SetStackupArgs): { board: Board | null; out: object } {
  a.dielectrics?.forEach((d, i) => { need(d.h, 10, `dielectrics[${i}].h (mm)`); need(d.er, 30, `dielectrics[${i}].er`, 1, true) })
  const diel: Dielectric[] | undefined = a.dielectrics?.map(d => ({ kind: d.kind ?? 'prepreg', h: d.h, er: d.er }))
  if (!a.id && !a.outer_um && !a.inner_um) throw new Error('id (Lagenaufbau), outer_um (Außenkupfer 35 oder 70 µm) oder inner_um (Innenkupfer 15, 35 oder 70 µm) angeben.')
  if (a.inner_um && board.copperLayers.length < 3) throw new Error('Diese Platine hat keine Innenlagen.')
  const res = a.id ? setStackup(board, a.id, diel) : { board, changes: [] as string[] }
  let price: string | undefined
  if (a.outer_um) {
    if (a.outer_um === 70 && !thickCopper(res.board)) price = thickExtra(res.board)
    const x = setOuterCopper(res.board, a.outer_um)
    res.board = x.board; res.changes = [...res.changes.filter(c => !c.startsWith('Außenkupfer')), `Außenkupfer ${a.outer_um} µm`, ...(x.changed.length ? [`Restring angehoben an ${x.changed.length} Durchsteckpads (${[...new Set(x.changed.map(c => c.ref))].join(', ')})`] : [])]
  }
  if (a.inner_um) {
    res.board = setCopper(res.board, 'inner', a.inner_um === 15 ? 0.0152 : a.inner_um / 1000)
    res.changes = [...res.changes.filter(c => !c.startsWith('Innenkupfer')), `Innenkupfer ${a.inner_um} µm`]
  }
  const st = stackupOf(res.board)
  return {
    board: a.preview ? null : res.board,
    out: { applied: !a.preview, ...(price ? { price } : {}), ...(a.inner_um && a.inner_um > 15 ? { inner_note: `Innenkupfer ${a.inner_um} µm ist nicht der Standard: beim Bestellen angeben. Mindestbreite und Mindestabstand des Fertigers dafür sind hier nicht hinterlegt und nicht geprüft.` } : {}), ...(price ? { note: 'Beim Bestellen 2 oz angeben. Danach route_all: Breiten und Mindestabstände gelten neu.' } : {}), id: st.id, name: st.name, changes: res.changes, dielectrics: st.diel.map(d => ({ kind: d.kind, material: d.material, height_mm: d.h, er: d.er })), choices: Object.keys(STACKUPS).filter(k => STACKUPS[k].layers === board.copperLayers.length) }
  }
}

export interface SetNetCurrentArgs { net: string; current?: number }
/**
 * Dauerstrom eines einzelnen Netzes eintragen (wie „Netz: nur Strom eintragen" im Rechner und „Strom je Leiterbahn" im
 * Layout) oder ohne current wieder löschen. Der Strom am Netz geht dem Strom der Netzklasse vor.
 */
export function setNetCurrentTool(board: Board, a: SetNetCurrentArgs): { board: Board; out: object } {
  const name = a.net.replace(/^\//, '')
  need(a.current, 1000, 'current (Dauerstrom in A)')
  if (a.current !== undefined) {
    const res = applyCalc(board, { kind: 'net', name }, { current: a.current })
    return { board: res.board, out: { net_current: rulesOf(res.board).netCurrent ?? {}, changes: res.changes, ...(res.warnings.length ? { warnings: res.warnings } : {}) } }
  }
  const rules = rulesOf(board), old = Object.keys(rules.netCurrent ?? {}).find(k => k.replace(/^\//, '').toUpperCase() === name.toUpperCase())
  if (!old) throw new Error(`Am Netz ${name} ist kein Strom eingetragen.`)
  const next = setNetCurrent(rules, old, undefined)
  return { board: { ...board, rules: next }, out: { net_current: next.netCurrent ?? {}, changes: [`Netz ${old}: Strom ${rules.netCurrent![old].toLocaleString('de-DE')} A entfernt`] } }
}

/**
 * Zuleitungen, die nach einer Stromangabe zu klein eingetragen sind: Durch Klemme, Sicherung und Verpolschutz fließt die Summe der Lasten dahinter.
 * keep = Netze, deren Strom der Aufrufer gerade selbst genannt hat; sie bleiben, die Entwurfsprüfung meldet den Unterschied.
 */
export function feedsToRaise(board: Board, keep: string[] = []): { net: string; amps: number; was: number; from: string[] }[] {
  const plain = (n: string) => n.replace(/^\//, '').toLowerCase(), own = new Set(keep.map(plain))
  const c = limitCtx(board), full = feedCurrents(c, true).need
  return shortFeeds(c).map(x => ({ net: board.nets[x.net], amps: Math.ceil(Math.max(x.amps, full.get(x.net)?.amps ?? 0) * 20 - 1e-6) / 20, was: x.stated, from: x.from })).filter(x => !own.has(plain(x.net))).sort((a, b) => b.amps - a.amps)
}

export interface SetDiffPairArgs { name: string; p?: string; n?: string; gap?: number; width?: number; skew?: number; remove?: boolean }
/** Differenzpaar setzen oder entfernen – samt Paarklasse, genau wie „als Regel übernehmen" im Rechner. */
export function setDiffPairTool(board: Board, a: SetDiffPairArgs): { board: Board; out: object } {
  need(a.gap, 100, 'gap (mm)'); need(a.width, 100, 'width (mm)'); need(a.skew, 1000, 'skew (mm)', 0, true)
  const res = a.remove ? removePair(board, a.name) : applyCalc(board, { kind: 'pair', name: a.name, p: a.p, n: a.n }, { pairWidth: a.width, pairGap: a.gap, skew: a.skew })
  const rules = rulesOf(res.board)
  const pair = rules.diffPairs?.find(p => p.name.toUpperCase() === a.name.toUpperCase())
  const cls = rules.classes.find(c => pair && c.name === `Paar ${pair.name}`)
  return { board: res.board, out: { pair: pair ?? null, class: cls ?? null, changes: res.changes, ...(res.warnings.length ? { warnings: res.warnings } : {}) } }
}
