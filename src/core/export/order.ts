// Bestellampel: „Kann das so zu JLCPCB?" – fasst Fertigungsdaten, Regelprüfung, Fertigungsgrenzen und Bestückung
// in einer Liste zusammen. Bestand und Preise kommen optional von außen (LCSC-Abfrage), die Prüfung selbst rechnet ohne Netz.
import { trackLoads } from '../current/ampacity'
import type { Board, Footprint } from '../model'
import { isFiducial } from '../model'
import { fiducialNeed } from '../edit/fiducials'
import { fabBlockers } from './gerber'
import { bomLines, cplCorrection, isKicadFootprint, kicadRotationHint, lcscOf } from './jlc'
export { kicadRotationHint } from './jlc'
import { runDrc, DRC_LABEL, type DrcKind, type Violation } from '../drc'
import { fabOf, rulesBelowFab, rulesOf } from '../rules'
import { designReview } from '../review/review'
import { impedanceOrderHint } from '../stackup'
import { splitWaived, type Waived } from '../review/waivers'
import { checkName, resultText, targetText, type CheckResult, type SimCheck } from '../review/expect'

export type OrderLevel = 'ok' | 'info' | 'warn' | 'stop'
export interface OrderItem {
  level: OrderLevel; title: string; detail: string; go?: 'layout' | 'bom' | 'fields' | 'measure'; refs?: string[]; /** Knopf, der das Problem gleich angeht */ fix?: 'fiducials'
  /** Art des Punkts – Teil des Schlüssels einer Freigabe (nur Warnungen haben eine). 'drc-warn' ist die Sammelzeile der Regelprüfung: sie wird über ihre einzelnen Verstöße freigegeben. */
  id?: string
  /** Objekte außer refs, an denen der Punkt hängt (Netze, Prüfungen) – ebenfalls Teil des Schlüssels */
  objs?: string[]
}
export interface PartInfo { stock: number; jlc?: 'basic' | 'preferred' | 'extended'; prices: { qty: number; price: number }[]; price: number; currency?: string }
export interface OrderCost { qty: number; parts: number; extendedFee: number; extended: number; currency: string; unknown: number }
export interface OrderResult {
  level: OrderLevel; items: OrderItem[]; cost?: OrderCost; assembled: number; byHand: number
  /** freigegebene Warnungen (Board.waivers): zählen nicht mehr, bleiben aber sichtbar */
  waived: Waived<OrderItem>[]
  /** Regelprüfung: offene Warnungen (zum gesammelten Freigeben) und freigegebene einzeln */
  drc: { warnings: Violation[]; waived: Waived<Violation>[] }
}
/** Zusätzliche Eingaben der Oberfläche: Ergebnis der Soll/Ist-Prüfungen (Messen → Prüfungen) */
export interface OrderExtra {
  checks?: { list: readonly SimCheck[]; results: readonly CheckResult[]; /** Ergebnis gehört nicht mehr zum Stand der Platine */ stale?: boolean }
}
/** Abbildung eines Bestellpunkts auf den Schlüssel einer Freigabe */
export const orderWaivable = (i: OrderItem) => ({ area: 'order' as const, kind: i.id ?? '', severity: i.level === 'warn' && i.id && i.id !== 'drc-warn' ? 'warn' as const : i.level === 'stop' ? 'error' as const : 'info' as const, title: i.title, objs: [...(i.refs ?? []), ...(i.objs ?? [])] })

const RANK: Record<OrderLevel, number> = { ok: 0, info: 1, warn: 2, stop: 3 }
const refSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const list = (refs: string[], n = 8) => refs.slice(0, n).join(', ') + (refs.length > n ? ` … (${refs.length})` : '')

/** Was der Bestücker setzt (SMD, in der Bestückungsliste), was von Hand bleibt (bedrahtet) und was gar nicht bestückt wird. */
export type AssemblyKind = 'smd' | 'hand' | 'none'
export function assemblyKind(f: Footprint): AssemblyKind {
  if (isFiducial(f)) return 'none'
  if (!f.ref || f.dnp || !f.pads.some(p => p.type !== 'np_thru')) return 'none'
  if (!f.excludeFromPos && !f.tht && f.pads.some(p => p.type === 'smd')) return 'smd'
  return f.excludeFromBom ? 'none' : 'hand'
}

const priceAt = (p: PartInfo, n: number) => { let v = p.price; for (const t of [...p.prices].sort((a, b) => a.qty - b.qty)) if (n >= t.qty) v = t.price; return v }

export function orderCheck(board: Board, parts?: Record<string, PartInfo | null>, qty = 5, extra: OrderExtra = {}): OrderResult {
  const items: OrderItem[] = []
  // 1 Fertigungsdaten
  const blockers = fabBlockers(board)
  for (const b of blockers) items.push({ level: 'stop', title: 'Fertigungsdaten gesperrt', detail: b, go: 'layout' })
  if (!blockers.length) items.push({ level: 'ok', title: 'Fertigungsdaten', detail: 'Gerber und Bohrdaten lassen sich erzeugen; beim Erzeugen wird jede Datei gegen das Layout gegengeprüft.' })

  // 2 Regelprüfung
  const rules = rulesOf(board), drc = runDrc(board, rules)
  const kinds = (sev: 'error' | 'warn') => { const m = new Map<DrcKind, number>(); for (const v of drc.violations) if (v.severity === sev) m.set(v.kind, (m.get(v.kind) ?? 0) + 1); return [...m].map(([k, n]) => `${n} × ${DRC_LABEL[k]}`).join(', ') }
  if (drc.errors) items.push({ level: 'stop', title: `Regelprüfung: ${drc.errors} Fehler`, detail: kinds('error') + '. Im Reiter Layout stehen die Stellen einzeln.', go: 'layout' })
  if (drc.warnings) items.push({ level: 'warn', id: 'drc-warn', title: `Regelprüfung: ${drc.warnings} Hinweis${drc.warnings === 1 ? '' : 'e'}`, detail: kinds('warn') + (drc.waived.length ? ` (${drc.waived.length} weitere freigegeben)` : '') + '.', go: 'layout' })
  if (!drc.errors && !drc.warnings) items.push({ level: 'ok', title: 'Regelprüfung', detail: `Keine Verstöße (${drc.fab.name}).` })

  // 2a Anschlussbelegung (Schaltplansymbol gegen Datenblatt)
  const pinBad = designReview(board).filter(f => f.rule === 'pinout' && f.severity === 'error')
  for (const f of pinBad) items.push({ level: 'stop', title: f.title, detail: f.detail, refs: f.refs, go: 'layout' })

  // 2b Strom je Leiterbahn (nur Netze mit Stromangabe)
  const loads = trackLoads(board, 10, rules), weakNets = loads.filter(n => n.level === 'weak')
  if (weakNets.length) items.push({ level: 'warn', id: 'weak-tracks', objs: weakNets.map(n => n.name), title: `Leiterbahnen zu schmal für den Strom: ${weakNets.map(n => n.name).join(', ')}`, detail: weakNets.map(n => `${n.name} soll ${n.current} A tragen, die schmalste Stelle (${+n.minWidth.toFixed(2)} mm) trägt ${n.minCap.toFixed(1)} A`).join('; ') + '. Im Layout rot markiert.', go: 'layout' })
  else if (loads.length) items.push({ level: 'ok', title: 'Strom je Leiterbahn', detail: `${loads.length} Netz${loads.length === 1 ? '' : 'e'} mit Stromangabe, alle Leiterbahnen breit genug.` })

  // 3 Fertigungsgrenzen und Format
  const below = rulesBelowFab(rules, fabOf(rules, board))
  if (below.length) items.push({ level: 'warn', id: 'below-fab', title: 'Regeln unter der Fertigungsgrenze', detail: below.slice(0, 3).join('; ') + (below.length > 3 ? ` … (${below.length})` : '') + '. Die Regelprüfung misst dann gegen zu lockere Werte.', go: 'layout' })
  const imp = impedanceOrderHint(board, rules)
  if (imp) items.push(imp)
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  if (Number.isFinite(w) && (w > 100.001 || h > 100.001)) items.push({ level: 'info', title: `Format ${w.toFixed(1)} × ${h.toFixed(1)} mm`, detail: 'Über 100 × 100 mm gilt bei JLCPCB nicht mehr der günstige Kleinformat-Preis.' })
  if (Number.isFinite(w) && (w < 5 || h < 5)) items.push({ level: 'warn', id: 'tiny-board', title: 'Sehr kleine Platine', detail: 'Unter etwa 5 mm Kantenlänge fertigt JLCPCB nur im Nutzen (Panel).' })

  // 4 Bestückung
  const real = board.footprints.filter(f => f.ref)
  const dup = [...real.reduce((m, f) => m.set(f.ref, (m.get(f.ref) ?? 0) + 1), new Map<string, number>())].filter(([, n]) => n > 1).map(([r]) => r).sort(refSort)
  if (dup.length) items.push({ level: 'stop', title: 'Bezeichner doppelt vergeben', detail: list(dup) + ' – Stückliste und Bestückungsliste wären mehrdeutig.', refs: dup, go: 'layout' })
  const smd = real.filter(f => assemblyKind(f) === 'smd'), hand = real.filter(f => assemblyKind(f) === 'hand')
  if (smd.length) {
    const noNum = smd.filter(f => !lcscOf(f.props)).map(f => f.ref).sort(refSort)
    if (noNum.length) items.push({ level: 'warn', id: 'no-lcsc', title: `${noNum.length} Bauteil${noNum.length === 1 ? '' : 'e'} ohne LCSC-Nummer`, detail: list(noNum) + ' – ohne Nummer muss das Teil bei der Bestellung von Hand zugeordnet werden.', refs: noNum, go: 'fields' })
    else items.push({ level: 'ok', title: 'LCSC-Nummern', detail: `Alle ${smd.length} bestückten Bauteile haben eine Teilenummer.` })
    const top = smd.filter(f => f.side === 'top').length, bot = smd.length - top
    if (top && bot) items.push({ level: 'warn', id: 'both-sides', title: 'SMD-Bauteile auf beiden Seiten', detail: `${top} oben, ${bot} unten. Die günstige Standardbestückung setzt nur eine Seite; beidseitig geht nur als „Standard PCBA" mit Aufpreis.`, refs: smd.filter(f => f.side === (top >= bot ? 'bottom' : 'top')).map(f => f.ref).sort(refSort) })
    const fixed = smd.filter(f => cplCorrection(board, f).deg !== 0)
    if (fixed.length) items.push({ level: 'info', title: `Drehung für JLCPCB korrigiert (${fixed.length} Bauteil${fixed.length === 1 ? '' : 'e'})`, detail: list(fixed.map(f => `${f.ref} +${cplCorrection(board, f).deg}°`).sort(refSort)) + ' – die Bestückungsliste rechnet die Nulllage der Bibliothek auf die von JLCPCB um. In der Bestellvorschau den Pin-1-Punkt trotzdem ansehen; stimmt er nicht, in der Bestückungsvorschau hier das Bauteil anklicken (dreht die Korrektur für alle gleichen Gehäuse um 90°).', refs: fixed.map(f => f.ref).sort(refSort), go: 'bom' })
    const botUnsure = smd.filter(f => f.side === 'bottom' && cplCorrection(board, f).from === '' && isKicadFootprint(board, f) && kicadRotationHint(f) !== 0).map(f => f.ref).sort(refSort)
    if (botUnsure.length) items.push({ level: 'warn', id: 'bottom-rotation', title: 'Drehung auf der Unterseite in der JLC-Vorschau prüfen', detail: list(botUnsure) + ' – für die Unterseite gibt es keine verlässliche Umrechnung. In der Bestellvorschau den Pin-1-Punkt ansehen; die passende Korrektur hier in der Bestückungsvorschau per Klick setzen.', refs: botUnsure, go: 'bom' })
    // Passermarken: nur bei Feinraster ein Hinweis (ob JLCPCB sie verlangt, hängt vom Auftrag ab)
    for (const n of fiducialNeed(board)) if (n.fine && n.have < 2) {
      const where = n.side === 'top' ? 'Oberseite' : 'Unterseite'
      items.push({ level: 'info', title: `Feinraster ${n.have ? 'mit nur einer Passermarke' : 'ohne Passermarken'} (${n.side === 'top' ? 'oben' : 'unten'})`, detail: `Feinraster (${list(n.fineRefs, 4)}${n.pitch ? ', ' + String(+n.pitch.toFixed(2)).replace('.', ',') + ' mm' : ''}) ${n.have ? 'mit nur einer Passermarke' : 'ohne Passermarken'} auf der ${where} – Passermarken helfen dem Bestücker beim Ausrichten.`, refs: n.fineRefs, go: 'bom', fix: 'fiducials' })
    }
  }
  if (hand.length) items.push({ level: 'info', title: `${hand.length} bedrahtete${hand.length === 1 ? 's Bauteil' : ' Bauteile'}`, detail: list(hand.map(f => f.ref).sort(refSort)) + ' – stehen nicht in der Bestückungsliste: selbst löten oder bei JLCPCB als Handbestückung dazubuchen.', refs: hand.map(f => f.ref) })
  if (!smd.length && !hand.length) items.push({ level: 'info', title: 'Keine Bauteile', detail: 'Es wird nur die blanke Platine bestellt.' })

  // 5 Bestand und Kosten (nur mit abgerufenen Teiledaten)
  let cost: OrderCost | undefined
  if (parts) {
    const lines = bomLines(board).filter(l => l.lcsc && l.refs.some(r => smd.some(f => f.ref === r)))
    let sum = 0, ext = 0, unknown = 0, currency = ''
    const short: string[] = [], gone: string[] = [], missing: string[] = []
    for (const l of lines) {
      const p = parts[l.lcsc], need = l.refs.length * qty
      if (p === undefined) { unknown++; continue }
      if (p === null) { missing.push(`${l.lcsc} (${l.refs[0]})`); continue }
      if (p.stock <= 0) gone.push(`${l.lcsc} ${l.value} (${l.refs[0]})`)
      else if (p.stock < need) short.push(`${l.lcsc} ${l.value}: ${p.stock} von ${need}`)
      if (p.jlc === 'extended') ext++
      sum += priceAt(p, need) * need; currency ||= p.currency ?? ''
    }
    if (gone.length) items.push({ level: 'stop', title: `${gone.length} Bauteil${gone.length === 1 ? '' : 'e'} nicht lieferbar`, detail: list(gone, 5) + ' – Ersatz wählen oder selbst beistellen.', go: 'bom' })
    if (short.length) items.push({ level: 'warn', id: 'stock-short', objs: short.map(s => s.split(' ')[0]), title: 'Bestand reicht nicht für die Stückzahl', detail: list(short, 5) + '.', go: 'bom' })
    if (missing.length) items.push({ level: 'warn', id: 'lcsc-missing', objs: missing.map(s => s.split(' ')[0]), title: 'Teilenummer bei LCSC nicht gefunden', detail: list(missing, 5) + ' – Nummer prüfen.', go: 'bom' })
    if (ext) items.push({ level: 'info', title: `${ext} „Extended"-Bauteil${ext === 1 ? '' : 'e'}`, detail: `Je Extended-Teil berechnet JLCPCB eine Rüstpauschale (rund 3 $). Wo möglich ein „Basic"-Teil mit gleichem Wert und Gehäuse wählen.`, go: 'bom' })
    if (lines.length && !gone.length && !short.length && !missing.length && !unknown) items.push({ level: 'ok', title: 'Bestand', detail: `Alle ${lines.length} Positionen sind für ${qty} Platinen lieferbar.` })
    cost = { qty, parts: sum, extended: ext, extendedFee: ext * 3, currency: currency || 'USD', unknown }
  }
  // 6 Soll/Ist-Prüfungen aus dem Messen-Tab: eine nicht erfüllte ist ein Hinweis zum Ansehen (Warnung, kein Fehler)
  const ck = extra.checks
  if (ck && ck.list.length) {
    const byId = new Map(ck.results.map(r => [r.id, r]))
    if (ck.stale) items.push({ level: 'info', title: 'Soll/Ist-Prüfungen veraltet', detail: 'Die Platine oder Schaltung hat sich seit der letzten Prüfung geändert – im Reiter Messen unter „Prüfungen" neu prüfen.', go: 'measure' })
    else for (const c of ck.list) {
      const r = byId.get(c.id)
      if (!r || r.status === 'ok') continue
      if (r.status === 'fail') items.push({ level: 'warn', id: 'sim-check', objs: [c.id], title: `Prüfung nicht erfüllt: ${checkName(c)}`, detail: `${resultText(c, r)} – ${targetText(c.target)}, Soll siehe Messen → Prüfungen.`, refs: c.target.kind === 'net' ? undefined : [c.target.ref], go: 'measure' })
      else items.push({ level: 'info', id: 'sim-check-unknown', objs: [c.id], title: `Prüfung nicht auswertbar: ${checkName(c)}`, detail: r.why ?? 'Kein Ergebnis.', go: 'measure' })
    }
  }
  // Freigegebene Warnungen (Board.waivers) herausnehmen; Fehler („stop") bleiben immer. Die Sammelzeile der Regelprüfung
  // ist nie selbst freigegeben: ihre Verstöße sind in runDrc schon einzeln freigegeben und fehlen in der Zahl.
  const { open: keep, waived } = splitWaived(items, board.waivers, orderWaivable)
  const level = keep.reduce<OrderLevel>((l, i) => RANK[i.level] > RANK[l] ? i.level : l, 'ok')
  keep.sort((a, b) => RANK[b.level] - RANK[a.level])
  return { level, items: keep, cost, assembled: smd.length, byHand: hand.length, waived, drc: { warnings: drc.violations.filter(v => v.severity === 'warn'), waived: drc.waived } }
}

/** Erster Anschluss eines Bauteils (Pin 1 bzw. A1) – für die Bestückungsvorschau. */
export function pinOne(f: Footprint) { return f.pads.find(p => p.num === '1') ?? f.pads.find(p => /^A1$/i.test(p.num)) ?? f.pads.find(p => p.type !== 'np_thru') }
