// Layoutnote 0–100: Wie gut ist angeordnet und verlegt? Nur aus Messwerten (routeMetrics, placeMetrics, EMV-Raster), getrennt
// von Sperren (fehlt etwas, ist etwas falsch?), Auftrag und Bestellung – die stehen in release.ts. „Alles verbunden" gibt hier
// keinen Punkt. Die Stufen gut/schlecht je Messwert sind an 36 menschlichen Platinen eingestellt und an 42 anderen geprüft
// (25.12.2026): Richtwerte, keine Norm. Hohe Noten heißen: Was hier gemessen wird, ist gut – nicht, dass es ein Mensch nicht besser könnte. Was nicht messbar ist, fällt aus der Rechnung und steht in `notJudged`.
import { netShown } from '../netNames'
import type { Board, Vec2 } from '../model'
import { analyzeEmc, type EmcResult } from '../emc/analyze'
import { planeCuts } from '../emc/planes'
import { isolatedNets } from '../design/isolation'
import { READY_MODULE } from '../review/valueRules'
import { netVoltages } from '../review/voltages'
import { clean, de, netInfo, r2, type Metric, type Spot } from './common'
import { placeMetrics, type PlaceMetrics } from './placeMetrics'
import { routeMetrics, type RouteMetrics } from './routeMetrics'
import { crystals, rfNear, spotsOfCrystals } from './signals'

export type QualityKey = 'supply' | 'decap' | 'pairs' | 'return' | 'routing' | 'placement'
export interface QualityFinding { part: QualityKey; metric: string; at: Vec2; refs: string[]; net?: string; layer?: string; text: string; /** 0–1: wie stark der Messwert die Note drückt */ weight: number }
export interface QualityPart { key: QualityKey; label: string; /** 0–100; null = nicht bewertbar */ score: number | null; weight: number; detail: string; metrics: { key: string; label: string; value: number; unit: string; score: number }[] }
export interface LayoutQuality {
  /** 0–100; null = zu wenig messbar */
  score: number | null
  parts: QualityPart[]; findings: QualityFinding[]; notJudged: string[]
  /** was die Note deckelt, passend zu „Begrenzt durch …": der schlechteste Teil oder ein kritischer Befund am Rückweg */
  cappedBy?: string
}
/** Die Note liegt höchstens so weit über dem schlechtesten Teil: Ein einzelner grober Mangel verschwindet nicht im Mittel. */
export const CAP_OVER_WORST = 35
/** Mindestanteil des Gewichts, der messbar sein muss */
const MIN_JUDGED = 0.6
const EMC_MAX_TRACKS = 20000
/** Deckel bei zerschnittener Masseebene oder schnellen Signalen über einem Spalt: von `top` fallend bis `low` bei 10 mm Bahn in der Ebene (so lang ist der Umweg, ab dem
 *  auch ein Schlitz gemeldet wird) oder vier Kreuzungen. Richtwerte: Eine Stelle nimmt die Bestnote, viele kosten „bestellfertig" (LAYOUT_READY) */
export const RETURN_CAP = { top: 85, low: 70, mm: 10, slots: 4 }
/** Langsame Kreuzungen werden auf so viele Verbindungen bezogen: Eine zehnmal so große Platine darf auch zehnmal so viele haben (Richtwert) */
const SLOW_PER = 100
/** Zulässiger Bahnwiderstand gilt für eine 3,3-V-Schiene; an höheren Spannungen macht derselbe Abfall entsprechend weniger aus */
const RAIL_REF = 3.3
/** Fertigmodule bringen Regler und Stützkondensatoren mit; braucht sonst kein Baustein eine Versorgung, gibt es dort nichts zu bewerten */
const feedsNothing = (b: Board) => !b.footprints.some(f => /^(U|IC|VR|A|M|MOD)\d/i.test(f.ref) && !f.dnp && f.pads.length >= 3 && !READY_MODULE.test(`${f.value} ${f.lib.split(':').pop()}`))

/** 1 bei `good` und besser, 0 bei `bad` und schlechter, dazwischen gerade */
const ramp = (v: number, good: number, bad: number) => Math.max(0, Math.min(1, (v - bad) / (good - bad)))
type Rule = { m: string; good: number; bad: number; w: number }
const PARTS: { key: QualityKey; label: string; weight: number; rules: Rule[] }[] = [
  { key: 'supply', label: 'Versorgung', weight: 25, rules: [{ m: 'railOhm', good: 90, bad: 300, w: 0.35 }, { m: 'railThin', good: 30, bad: 85, w: 0.45 }, { m: 'gndVias', good: 1, bad: 0, w: 0.2 }] },
  { key: 'decap', label: 'Stützkondensatoren', weight: 15, rules: [{ m: 'decapScore', good: 1, bad: 0, w: 1 }] },
  { key: 'pairs', label: 'Differenzpaare', weight: 15, rules: [{ m: 'pairRun', good: 1, bad: 0, w: 0.7 }, { m: 'pairVias', good: 1, bad: 4, w: 0.15 }, { m: 'pairSkew', good: 2, bad: 10, w: 0.15 }] },
  { key: 'return', label: 'Rückstrom und Schleifen', weight: 15, rules: [{ m: 'unref', good: 10, bad: 60, w: 0.6 }, { m: 'loopRatio', good: 2.5, bad: 8, w: 0.4 }, { m: 'planeCut', good: 0, bad: 10, w: 0.3 }, { m: 'slotCross', good: 0, bad: 4, w: 0.3 }] },
  { key: 'routing', label: 'Leitungsführung', weight: 20, rules: [{ m: 'padDiag', good: 25, bad: 60, w: 0.2 }, { m: 'padSide', good: 15, bad: 40, w: 0.1 }, { m: 'untidy', good: 5, bad: 50, w: 0.2 }, { m: 'between', good: 2, bad: 12, w: 0.2 }, { m: 'under', good: 5, bad: 15, w: 0.15 }, { m: 'bundle', good: 30, bad: 5, w: 0.15 }, { m: 'detour90', good: 2.2, bad: 4, w: 0.1 }, { m: 'longDiag', good: 5, bad: 25, w: 0.1 }, { m: 'underPower', good: 0.5, bad: 8, w: 0.15 }, { m: 'xtal', good: 1.35, bad: 3, w: 0.15 }, { m: 'rfNear', good: 1, bad: 10, w: 0.15 }] },
  { key: 'placement', label: 'Anordnung', weight: 15, rules: [{ m: 'cohesion', good: 1.8, bad: 5, w: 0.25 }, { m: 'protect', good: 4, bad: 10, w: 0.2 }, { m: 'flyback', good: 5, bad: 14, w: 0.2 }, { m: 'powerIn', good: 10, bad: 25, w: 0.15 }, { m: 'empty', good: 7, bad: 25, w: 0.2 }, { m: 'conLabels', good: 80, bad: 0, w: 0.15 }, { m: 'aligned', good: 45, bad: 15, w: 0.1 }, { m: 'edge', good: 60, bad: 0, w: 0.1 }, { m: 'refsHidden', good: 25, bad: 70, w: 0.1 }] }
]
export interface QualityInput { route?: RouteMetrics; place?: PlaceMetrics; /** schon gerechnetes EMV-Ergebnis; null = Rechnung ausgefallen */ emc?: EmcResult | null }

export function layoutQuality(board: Board, o: QualityInput = {}): LayoutQuality {
  const route = o.route ?? routeMetrics(board), place = o.place ?? placeMetrics(board), notJudged: string[] = [], findings: QualityFinding[] = []
  let emc = o.emc
  if (emc === undefined) try { emc = board.tracks.length > 0 && board.tracks.length <= EMC_MAX_TRACKS ? analyzeEmc(board) : null } catch { emc = null }
  // Getrennte Seiten (Relaiskontakte, Optokoppler-Eingänge) dürfen keine Massefläche unter sich haben: Ihr Rückstrom läuft in der Leitung daneben, nicht in der Masse
  const apart = new Set(isolatedNets(board)), tied = emc ? emc.nets.filter(n => !apart.has(n.net)) : [], total = (k: 'length' | 'unref' | 'loopArea' | 'loopIdeal') => tied.reduce((s, n) => s + n[k], 0)
  const has = !!emc && emc.totalLength > 0 && total('length') > 0, near = netInfo(board).rails.size > 0
  if (emc && tied.length < emc.nets.length) notJudged.push('Rückstrom der getrennten Seiten (Optokoppler-Eingänge, Relaiskontakte): Dort liegt absichtlich keine Masse')
  const plain = (label: string, unit: string, value: number | null, worst: Spot[] = []): Metric => ({ label, unit, value: value === null ? null : r2(value, 2), target: {}, ok: null, n: 1, worst })
  // je Schiene eines Bausteins: bis 2 mm voll, ab 8 mm nichts (DECAP_MAX_MM = 6 mm Weg im Kupfer); ohne Kondensator nichts
  const dn = place.decaps.length + (place.decapNone.value ?? place.decapNone.worst.length)
  // am Schaltwandler zählt der schlechteste Ein- oder Ausgangskondensator zur Hälfte: Er geht im Mittel vieler guter 100 nF sonst unter
  const capMean = dn ? place.decaps.reduce((s, d) => s + ramp(d.gap, 2, 8), 0) / dn : 0, capScore = place.powerCaps.length ? (capMean + Math.min(...place.powerCaps.map(d => ramp(d.gap, 3, 10)))) / 2 : capMean
  // Diese vier Werte gibt es nur, wo etwas zu beanstanden ist: Ihr Fehlen hebt keine Note
  // Eine Versorgungsleitung holt ihren schnellen Strom aus den Stützkondensatoren: Ein Spalt unter ihr stört keinen Rückweg
  const railNets = netInfo(board).rails, cuts = planeCuts(board).cuts, cutMm = cuts.reduce((s, c) => s + c.length, 0), slots = (emc?.slots ?? []).filter(s => !apart.has(s.net) && !railNets.has(s.net) && emc!.nets.some(n => n.net === s.net)), quick = slots.filter(s => s.fast).length, xt = spotsOfCrystals(crystals(board)), rf = rfNear(board), bad = (v: number) => v > 0 ? v : null
  const volts = route.rails.length ? netVoltages(board) : undefined, rails = route.rails.map(r => ({ net: r.net, same: r.ohm * Math.min(1, RAIL_REF / Math.max(RAIL_REF, Math.abs(volts?.get(board.nets.findIndex((_, k) => netShown(board, k) === r.net))?.v ?? 0))) })).sort((a, b) => b.same - a.same)
  const M: Record<string, Metric> = {
    planeCut: plain('Fremde Bahnen in Masseebenen', 'mm', bad(cutMm), cuts.map(c => ({ at: c.at, refs: [], net: netShown(board, c.net), layer: c.layer, value: c.length, text: `${netShown(board, c.net)} zerschneidet auf ${de(c.length)} mm die Masseebene ${c.layer}` }))),
    // ein langsames Signal zählt ein Viertel eines schnellen, auf großen Platinen auf SLOW_PER Verbindungen bezogen
    slotCross: plain('Bahnen über Spalten der Bezugsfläche', '', bad(quick + 0.25 * (slots.length - quick) * Math.min(1, SLOW_PER / Math.max(1, route.connections))), [...slots].sort((a, b) => +!!b.fast - +!!a.fast).slice(0, 8).map(s => ({ at: s.at, refs: [], net: netShown(board, s.net), layer: s.layer, value: s.fast ? 1 : 0.25, text: `${netShown(board, s.net)} kreuzt einen Spalt in ${s.ref}` }))),
    xtal: plain('Quarzleitungen, Verhältnis der Längen', '×', bad(Math.max(0, ...xt.map(s => s.value))), xt), rfNear: plain('Fremde Bahn dicht an HF-Leitungen', 'mm', bad(rf.reduce((s, x) => s + x.value, 0)), rf),
    ...(route as unknown as Record<string, Metric>), ...(place as unknown as Record<string, Metric>),
    railOhm: { ...route.railOhm, label: 'Versorgung: schlechtester Weg, auf 3,3 V bezogen', value: rails.length ? r2(rails[0].same, 1) : route.railOhm.value, worst: rails.filter(r => r.same > 30).map(r => route.railOhm.worst.find(w => w.net === r.net)).filter(w => !!w) },
    decapScore: plain('Kondensatoren nah am Pin', '', dn ? capScore : null, [...place.decapNone.worst, ...place.decap.worst.filter(s => s.value > 2.5)]),
    unref: plain('Bahn ohne Bezugsfläche', '%', has ? 100 * total('unref') / total('length') : null, has ? tied.filter(n => n.unref > 3).sort((a, b) => b.unref - a.unref).slice(0, 5).map(n => ({ at: spotOf(board, n.net), refs: [], net: n.name.replace(/^\//, ''), value: n.unref, text: `${n.name.replace(/^\//, '')}: ${Math.round(n.unref)} mm ohne Massefläche darunter` })) : []),
    loopRatio: plain('Stromschleifen gegen den Bestwert', '×', has && total('loopIdeal') > 1 ? Math.min(99, total('loopArea') / total('loopIdeal')) : null, has ? tied.filter(n => n.loopArea > n.loopIdeal * 3 && n.loopArea > 20).sort((a, b) => b.loopArea - a.loopArea).slice(0, 5).map(n => ({ at: spotOf(board, n.net), refs: [], net: n.name.replace(/^\//, ''), value: n.loopArea, text: `${n.name.replace(/^\//, '')}: Stromschleife ${Math.round(n.loopArea)} mm²` })) : [])
  }
  const parts = PARTS.map((p): QualityPart => {
    const ms = p.rules.map(r => ({ r, x: M[r.m] })).filter(({ x }) => x?.value !== null && x?.value !== undefined).map(({ r, x }) => ({ r, x, s: ramp(x.value!, r.good, r.bad) })), W = ms.reduce((s, m) => s + m.r.w, 0)
    const fast = p.key === 'pairs' ? route.pairs.filter(x => x.fast) : [], slow = p.key === 'pairs' && !fast.length
    // Über getrennte Koaxbuchsen läuft ein Paar nicht gekoppelt: Dann zählen Länge und Vias allein
    if (W < (fast.length && fast.every(x => x.apart) ? 0.25 : 0.5) || slow || p.key !== 'placement' && p.key !== 'decap' && !route.measured) return { key: p.key, label: p.label, score: null, weight: p.weight, metrics: [], detail: p.key === 'pairs' ? fast.length ? 'nicht bewertet: zu wenig verlegt' : route.pairs.length ? 'nur langsame Paare (CAN), nicht bewertet' : 'kein Differenzpaar vorhanden' : p.key === 'decap' ? near ? 'nicht bewertet: kein Baustein mit erkannter Versorgung' : 'nicht bewertet: keine Versorgung erkannt' : 'nicht bewertet: zu wenig verlegt oder nichts zu messen' }
    const mean = ms.reduce((s, m) => s + m.r.w * m.s, 0) / W, low = Math.min(...ms.filter(m => m.r.w >= 0.2).map(m => m.s), 1)
    for (const { r, x, s } of ms) if (s < 0.95) x.worst.forEach((w, i) => findings.push({ part: p.key, metric: r.m, at: w.at, refs: w.refs, net: w.net, layer: w.layer, text: w.text, weight: r2((1 - s) * r.w * p.weight / (1 + i), 3) }))
    const show = [...ms].sort((a, b) => (1 - b.s) * b.r.w - (1 - a.s) * a.r.w).filter((m, i) => i < 3)
    return {
      key: p.key, label: p.label, weight: p.weight, score: Math.round(100 * (0.65 * mean + 0.35 * Math.min(low, mean))),
      metrics: ms.map(m => ({ key: m.r.m, label: m.x.label, value: m.x.value!, unit: m.x.unit, score: r2(m.s, 2) })),
      detail: show.map(m => `${m.x.label}: ${m.x.value!.toLocaleString('de-DE', { maximumFractionDigits: 2 })}${m.x.unit ? ' ' + m.x.unit : ''}`).join(', ')
    }
  })
  const judged = parts.filter(p => p.score !== null), W = judged.reduce((s, p) => s + p.weight, 0)
  for (const p of parts) if (p.score === null && (p.key !== 'pairs' || route.pairs.some(x => x.fast))) notJudged.push(`${p.label}: ${p.detail.replace(/^nicht bewertet: /, '')}`)
  // Was es auf der Platine nicht gibt, ist kein Prüfmangel: Der Teil entfällt. Für Versorgung und Stützkondensatoren gilt das nur, wenn verlegt ist
  // und kein Baustein da ist, den sie speisen müssten – sonst fehlt die Messung, nicht der Gegenstand
  const bare = route.measured > 0 && route.measured * 2 >= route.connections && feedsNothing(board), gone = (p: QualityPart) => p.score === null && (p.key === 'pairs' || bare && (p.key === 'supply' || p.key === 'decap'))
  const need = parts.reduce((s, p) => s + (gone(p) ? 0 : p.weight), 0)
  findings.sort((a, b) => b.weight - a.weight)
  if (W < MIN_JUDGED * need) return { score: null, parts, findings, notJudged }
  const mean = judged.reduce((s, p) => s + p.score! * p.weight, 0) / W, worst = judged.reduce((a, b) => b.score! < a.score! ? b : a), part = worst.score! + CAP_OVER_WORST
  const sharp = cutMm > 0 || quick > 0 ? RETURN_CAP.top - (RETURN_CAP.top - RETURN_CAP.low) * Math.min(1, cutMm / RETURN_CAP.mm + (quick - 1 + +(cutMm > 0)) / RETURN_CAP.slots) : Infinity, cap = Math.min(part, sharp)
  return { score: Math.round(Math.min(mean, cap)), parts, findings, notJudged, ...(cap < mean ? { cappedBy: part <= sharp ? `den schlechtesten Teil: ${worst.label}` : cutMm > 0 ? `Bahnen in der Masseebene (${[...new Set(cuts.map(c => netShown(board, c.net)))].slice(0, 3).join(', ')})` : 'schnelle Signale über einem Spalt der Bezugsfläche' } : {}) }
}
/** Mitte des längsten Bahnstücks eines Netzes – Ort für Befunde, die das ganze Netz betreffen */
function spotOf(board: Board, net: number): Vec2 {
  let best = -1, at = { x: (board.bbox.minX + board.bbox.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 }
  for (const t of board.tracks) if (t.net === net) { const l = Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y); if (l > best) { best = l; at = { x: (t.a.x + t.b.x) / 2, y: (t.a.y + t.b.y) / 2 } } }
  return at
}
