// Bestellampel: „Kann das so zu JLCPCB?" – fasst Fertigungsdaten, Regelprüfung, Fertigungsgrenzen und Bestückung
// in einer Liste zusammen. Bestand und Preise kommen optional von außen (LCSC-Abfrage), die Prüfung selbst rechnet ohne Netz.
// Je Bereich (areas) steht dabei, wie viel geprüft wurde und was nicht: Nicht geprüft ist nie grün.
import { netElectrics, type ElectricsOptions } from '../current/overview'
import { isPin } from '../model'
import type { Board, Footprint } from '../model'
import { isFiducial } from '../model'
import type { Finding } from '../checks'
import { brokenFile } from '../import/notes'
import { fiducialNeed } from '../edit/fiducials'
import { fabBlockerList, isOutlineBlocker } from './gerber'
import { bomLines, cplCorrection, cplParts, cplToCheck, LCSC_KEY, lcscOf, numberConflicts } from './jlc'
import { isMixed } from './cplZero'
import { assemblyKind } from './assembly'
import { checkOrderedPart, lifecycleOf, type CatalogPart, type PartIssueKind } from './orderedPart'
import { JLC_PRICES } from './price'
import { runDrc, DRC_LABEL, type DrcKind, type DrcResult, type Violation } from '../drc'
import { fabOf, rulesBelowFab, rulesOf } from '../rules'
import { learnCatalog } from '../parts/catalog'
import { designReview, reviewedRules } from '../review/review'
import { netVoltages, withNetNames } from '../review/voltages'
import type { PackageCheck } from './packageCheck'
import { impedanceOrderHint } from '../stackup'
import { splitWaived, type Waived } from '../review/waivers'
import { dfmReport } from '../dfm/findings'
import { checkName, resultText, targetText, type CheckResult, type SimCheck } from '../review/expect'

export { assemblyKind, type AssemblyKind } from './assembly'

export type OrderLevel = 'ok' | 'info' | 'warn' | 'stop'
export interface OrderItem {
  level: OrderLevel; title: string; detail: string; go?: 'layout' | 'bom' | 'fields' | 'measure'; refs?: string[]; /** Knopf, der das Problem gleich angeht */ fix?: 'fiducials'
  /** Art des Punkts – Teil des Schlüssels einer Freigabe (nur Warnungen haben eine). 'drc-warn' ist die Sammelzeile der Regelprüfung: sie wird über ihre einzelnen Verstöße freigegeben. */
  id?: string
  /** Teilprüfung mit Programmfehler abgebrochen: nichts davon ist geprüft. Ohne id, damit niemand sie wie eine Warnung freigibt */
  crashed?: true
  /** Objekte außer refs, an denen der Punkt hängt (Netze, Prüfungen) – ebenfalls Teil des Schlüssels */
  objs?: string[]
  /** Bereich, zu dem der Punkt gehört */
  area?: OrderAreaId
  /** Anforderung verfehlt, obwohl nur eine Warnung (z. B. Lager reicht nicht): Der Bereich gilt dann als nicht bestanden */
  fails?: true
}
export type OrderAreaId = 'outline' | 'data' | 'connections' | 'rules' | 'vias' | 'review' | 'current' | 'checks' | 'files' | 'numbers' | 'fit' | 'stock' | 'placement'
/** Ein Bereich der Bestellampel. pass nur, wenn alles darin geprüft und nichts verfehlt ist; unknown = etwas (oder alles) ist nicht geprüft. */
export interface OrderArea {
  id: OrderAreaId; label: string
  /** board = blanke Platine, assembly = Bestückung */
  scope: 'board' | 'assembly'
  state: 'pass' | 'fail' | 'unknown'
  /** schwerster offener Punkt; nicht Geprüftes zählt mindestens als „warn" */
  level: OrderLevel
  /** wie viele Dinge geprüft sind und wie viele nicht geprüft werden konnten */
  checked: number; unchecked: number
  /** offene Hinweise zum Ansehen und freigegebene */
  notes: number; waived: number
  text: string
}
const AREAS: { id: OrderAreaId; label: string; scope: OrderArea['scope'] }[] = [
  { id: 'outline', label: 'Platinenumriss', scope: 'board' }, { id: 'data', label: 'Fertigungsdaten', scope: 'board' }, { id: 'connections', label: 'Verbindungen', scope: 'board' },
  { id: 'rules', label: 'Regeln und Fertigungsgrenzen', scope: 'board' }, { id: 'vias', label: 'Sacklöcher und verdeckte Vias', scope: 'board' }, { id: 'review', label: 'Entwurfsprüfung', scope: 'board' },
  { id: 'current', label: 'Strom je Leiterbahn', scope: 'board' }, { id: 'checks', label: 'Soll/Ist-Prüfungen', scope: 'board' }, { id: 'files', label: 'Fertigungsdateien', scope: 'board' },
  { id: 'numbers', label: 'Teilenummern', scope: 'assembly' }, { id: 'fit', label: 'Bestellte Teile passen', scope: 'assembly' }, { id: 'stock', label: 'Bestand', scope: 'assembly' }, { id: 'placement', label: 'Lage und Drehung', scope: 'assembly' }
]
/**
 * Sacklöcher und verdeckte Vias gibt es bei JLCPCB nur im HDI-Auftrag: Sacklöcher gelasert 0,075–0,125 mm (laut Hilfeseite bis
 * 0,15 mm), verdeckte Vias gebohrt 0,15–0,55 mm (Sonderfall ab 0,10 mm). Quelle: jlcpcb.com/capabilities/pcb-capabilities, Zeile
 * „HDI", und jlcpcb.com/help/article/hdi-pcb-capabilities-faq, abgelesen 2026-12-25.
 */
export const JLC_HDI = { blind: [0.075, 0.15], buried: [0.1, 0.55], checked: '2026-12-25' } as const
/** Teiledaten aus der Abfrage; die Katalogangaben (CatalogPart) sind wahlweise – fehlen sie, wird das Teil nicht gegen die Platine abgeglichen. */
export interface PartInfo extends CatalogPart { stock: number; jlc?: 'basic' | 'preferred' | 'extended'; prices: { qty: number; price: number }[]; price: number; currency?: string; /** Tag des Stands, wenn der Katalog nicht geantwortet hat und eine ältere Antwort gilt */ asOf?: string }
export interface OrderCost { qty: number; parts: number; extendedFee: number; extended: number; currency: string; /** Teilenummern ohne Antwort oder ohne Preis in Dollar: Sie fehlen in parts */ unknown: number }
export interface OrderResult {
  /** Gesamturteil: schwerster offener Punkt; ist ein Bereich nicht geprüft, mindestens „warn" – sonst sähe Ungeprüftes grün aus */
  level: OrderLevel; items: OrderItem[]; cost?: OrderCost; assembled: number; byHand: number
  /** je Bereich: bestanden, nicht bestanden oder nicht geprüft. Bereiche, in denen es nichts zu prüfen gibt, fehlen. */
  areas: OrderArea[]
  /** Bauteile, deren Wert oder Gehäuse der Katalog nicht (ganz) belegt; fehlt ohne Abfrage */
  unmatched?: string[]
  /** dasselbe Urteil getrennt für die blanke Platine und die Bestückung (fehlt, wenn nichts bestückt wird) */
  scopes: { board: OrderLevel; assembly?: OrderLevel }
  /** freigegebene Warnungen (Board.waivers): zählen nicht mehr, bleiben aber sichtbar */
  waived: Waived<OrderItem>[]
  /** Regelprüfung: offene Warnungen (zum gesammelten Freigeben) und freigegebene einzeln */
  drc: { warnings: Violation[]; waived: Waived<Violation>[] }
}
/** Zusätzliche Eingaben der Oberfläche: Ergebnis der Soll/Ist-Prüfungen (Messen → Prüfungen) */
export interface OrderExtra {
  checks?: { list: readonly SimCheck[]; results: readonly CheckResult[]; /** Ergebnis gehört nicht mehr zum Stand der Platine */ stale?: boolean }
  /** Ergebnis von checkPackage über das erzeugte Fertigungspaket; fehlt es, gelten die Dateien als nicht geprüft */
  files?: { checks: readonly PackageCheck[]; /** Platine seit dem Erzeugen geändert */ stale?: boolean }
  /** false = nur die blanke Platine bestellen: Teilenummern, Bestand und Drehung sperren dann nicht */
  assembly?: boolean
  /** gerechnete Stromverteilung und Ströme aus der Simulation, siehe netElectrics */
  current?: Pick<ElectricsOptions, 'results' | 'coupled' | 'estimated' | 'simulated' | 'volts' | 'dT'>
}
/** Wie viele Punkte eine Prüfung offen ließ: aus dem Feld points der Befunde, nie aus der Überschrift; ohne Angabe zählt ein Befund als einer */
export const openPoints = (l: readonly (Finding & { points?: number })[]): number => l.reduce((s, f) => s + Math.max(1, f.points ?? 1), 0)
/** Abbildung eines Bestellpunkts auf den Schlüssel einer Freigabe */
export const orderWaivable = (i: OrderItem) => ({ area: 'order' as const, kind: i.id ?? '', severity: i.level === 'warn' && i.id && i.id !== 'drc-warn' && i.id !== 'dfm-warn' ? 'warn' as const : i.level === 'stop' ? 'error' as const : 'info' as const, title: i.title, objs: [...(i.refs ?? []), ...(i.objs ?? [])] })

const RANK: Record<OrderLevel, number> = { ok: 0, info: 1, warn: 2, stop: 3 }
const refSort = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })
const list = (refs: string[], n = 8) => refs.slice(0, n).join(', ') + (refs.length > n ? ` … (${refs.length})` : '')

const priceAt = (p: PartInfo, n: number) => { let v = p.price; for (const t of [...p.prices].sort((a, b) => a.qty - b.qty)) if (n >= t.qty) v = t.price; return v }

const ISSUE: Record<PartIssueKind, [string, string]> = {
  value: ['Bestelltes Teil hat einen anderen Wert', 'LCSC-Nummer oder Wert berichtigen'],
  package: ['Bestelltes Teil passt nicht auf den Footprint', 'LCSC-Nummer oder Footprint berichtigen'],
  voltage: ['Bestelltes Teil hat zu wenig Nennspannung', 'Teil mit höherer Spannung wählen'],
  grade: ['Bestelltes Teil ist schlechter als verlangt', 'anderes Teil wählen oder die Abweichung freigeben'],
  pinout: ['Anschlussbelegung des bestellten Teils passt nicht', 'mit dem Datenblatt vergleichen'],
  mount: ['SMD und Durchsteck verwechselt', 'LCSC-Nummer oder Footprint berichtigen'],
  mpn: ['Teilenummern widersprechen sich', 'eine der beiden Nummern gehört zu einem anderen Teil']
}
/** Abgleich „bestelltes Teil gegen Platine" für alle bestückten Teile mit Katalogangaben. */
function partIssues(board: Board, smd: Footprint[], parts: Record<string, PartInfo | null>, items: OrderItem[]): { checked: number; none: string[]; partly: string[] } {
  const by = new Map<string, { refs: string[]; text: string[] }>()
  let checked = 0
  const none: string[] = [], partly: string[] = [], volts = netVoltages(board)
  for (const f of [...smd].sort((a, b) => refSort(a.ref, b.ref))) {
    const code = lcscOf(f.props), p = parts[code]
    if (!code || !p) continue
    if (!p.descr && !p.pkg && !p.footprint) { none.push(f.ref); continue }
    checked++
    const r = checkOrderedPart(board, f, p, volts)
    // auch neben einem anderen Befund: Was sich nicht vergleichen ließ, ist nicht geprüft
    if (r.missing.length) partly.push(f.ref)
    for (const i of r.issues) { const k = `${i.kind}|${i.level}`, g = by.get(k) ?? { refs: [], text: [] }; g.refs.push(f.ref); g.text.push(`${f.ref} (${code}): ${i.text}`); by.set(k, g) }
  }
  for (const [k, g] of by) {
    const [kind, level] = k.split('|') as [PartIssueKind, 'stop' | 'warn']
    // Jeder Widerspruch heißt „nicht bestanden", auch die gelben: Hinter der Nummer steckt ein anderes Teil als auf der Platine, bis es berichtigt oder freigegeben ist
    items.push({ level, id: `part-${kind}`, ...(level === 'warn' ? { fails: true as const } : {}), title: ISSUE[kind][0], detail: `${g.text.slice(0, 4).join('; ')}${g.text.length > 4 ? ` … (${g.text.length})` : ''} – ${ISSUE[kind][1]}.`, refs: g.refs, go: 'bom' })
  }
  if (none.length) items.push({ level: 'info', title: `${none.length} Bauteil${none.length === 1 ? '' : 'e'} nicht gegen den Katalog abgeglichen`, detail: list(none) + ' – die Abfrage lieferte keine Angaben zu Wert und Gehäuse. Ob die LCSC-Nummer zum Teil passt, ist damit nicht geprüft.', refs: none, go: 'bom' })
  if (partly.length) items.push({ level: 'info', title: `${partly.length} Bauteil${partly.length === 1 ? '' : 'e'} nur zum Teil abgeglichen`, detail: list(partly) + ' – Wert oder Gehäuse ließ sich nicht aus den Katalogangaben lesen; bitte selbst mit der Teilebeschreibung vergleichen.', refs: partly, go: 'bom' })
  if (checked && !by.size && !none.length && !partly.length) items.push({ level: 'ok', title: 'Bestellte Teile', detail: `Alle ${checked} Bauteile mit Teilenummer passen in Wert und Gehäuse zur Platine.` })
  return { checked, none, partly }
}

export function orderCheck(raw: Board, parts?: Record<string, PartInfo | null>, qty = 5, extra: OrderExtra = {}): OrderResult {
  if (parts) learnCatalog(Object.values(parts)) // Nennwerte der bestellten Teile für die Entwurfsprüfung
  const board = withNetNames(raw)
  const items: OrderItem[] = []
  /** Was je Bereich geprüft ist. open = nicht geprüft; hängt es an einem Punkt (by), gilt es nach dessen Freigabe als angesehen. */
  const base = new Map<OrderAreaId, { checked: number; open: number; why: string; text: string; by?: string; notes: number }>()
  const area = (id: OrderAreaId, checked: number, text: string, o: { open?: number; why?: string; by?: string; notes?: number } = {}) => base.set(id, { checked, text, open: o.open ?? 0, why: o.why ?? '', by: o.by, notes: o.notes ?? 0 })
  /** alle seit from hinzugekommenen Punkte einem Bereich zuordnen */
  const mark = (id: OrderAreaId, from: number) => { for (const i of items.slice(from)) i.area ??= id }
  const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`
  /** Teilprüfung, deren Programmfehler nicht die ganze Ampel mitreißt: Ihre Bereiche gelten dann als nicht geprüft, die übrigen laufen weiter */
  const broken = new Map<OrderAreaId, string>()
  const guard = <T>(ids: OrderAreaId[], label: string, run: () => T, instead: T): T => {
    try { return run() }
    catch (e) {
      const why = `${label} ist mit einem Programmfehler abgebrochen (${(e as Error)?.message ?? e}). Das heißt nicht „in Ordnung".`
      for (const id of ids) broken.set(id, why)
      items.push({ level: 'warn', crashed: true, area: ids[0], title: `${label}: nicht geprüft`, detail: `${why} Die übrigen Prüfungen sind gelaufen. Vor der Bestellung selbst nachsehen.` })
      return instead
    }
  }
  const copper = board.tracks.length + board.vias.length + board.zones.length, pads = board.footprints.reduce((s, f) => s + f.pads.length, 0)
  // 1 Fertigungsdaten
  const blockers = guard(['data'], 'Die Prüfung der Fertigungsdaten', () => fabBlockerList(board), [])
  for (const b of blockers) items.push({ level: 'stop', title: 'Fertigungsdaten gesperrt', detail: b.text, go: 'layout', area: isOutlineBlocker(b) ? 'outline' : 'data' })
  area('outline', board.outline.length, `Geschlossen${board.outline.length > 1 ? `, ${n(board.outline.length - 1, 'Ausschnitt', 'Ausschnitte')}` : ''}.`)
  area('data', Math.max(1, copper + pads), 'Gerber und Bohrdaten lassen sich erzeugen.')
  if (!blockers.length && !broken.has('data')) items.push({ level: 'ok', title: 'Fertigungsdaten', detail: 'Gerber und Bohrdaten lassen sich erzeugen; beim Erzeugen wird jede Datei gegen das Layout gegengeprüft.', area: 'data' })

  // Aus einer beschädigten Datei können Teile fehlen, ohne dass die Regelprüfung etwas findet (eine Massefläche etwa)
  const cut = brokenFile(board.warnings)
  if (cut) items.push({ level: 'warn', id: 'file-broken', area: 'data', title: 'Die Platinendatei war beim Öffnen unvollständig', detail: cut })

  // 2 Regelprüfung
  const rules = rulesOf(board)
  const drc = guard<DrcResult>(['rules', 'connections', 'outline'], 'Die Regelprüfung', () => runDrc(board, rules), { violations: [], errors: 0, warnings: 0, waived: [], airwires: [], openNets: 0, rules, fab: fabOf(rules, board), ms: 0 })
  const kinds = (sev: 'error' | 'warn', rest = false): string => { const m = new Map<DrcKind, number>(); for (const v of drc.violations) if (v.severity === sev && !(rest && zone(v.kind) !== 'rules')) m.set(v.kind, (m.get(v.kind) ?? 0) + 1); return [...m].map(([k, n]) => `${n} × ${DRC_LABEL[k]}`).join(', ') }
  const zone = (k: DrcKind): OrderAreaId => k === 'open' || k === 'short' ? 'connections' : k === 'board' ? 'outline' : 'rules', errs = (a: OrderAreaId) => drc.violations.filter(v => v.severity === 'error' && zone(v.kind) === a)
  const joins = errs('connections'), rim = errs('outline'), other = errs('rules').length, opens = joins.filter(v => v.kind === 'open').length, shorts = joins.length - opens
  if (joins.length) items.push({ level: 'stop', area: 'connections', title: `Regelprüfung: ${[opens ? n(opens, 'offene Verbindung', 'offene Verbindungen') : '', shorts ? n(shorts, 'Kurzschluss', 'Kurzschlüsse') : ''].filter(Boolean).join(', ')}`, detail: list(joins.map(v => v.text), 3) + '. Im Schritt Layout stehen die Stellen einzeln.', go: 'layout' })
  if (rim.length) items.push({ level: 'stop', area: 'outline', title: `Regelprüfung: ${n(rim.length, 'Fehler', 'Fehler')} am Platinenumriss`, detail: list(rim.map(v => v.text), 3), go: 'layout' })
  if (other) items.push({ level: 'stop', area: 'rules', title: `Regelprüfung: ${other} Fehler`, detail: kinds('error', true) + '. Im Schritt Layout stehen die Stellen einzeln.', go: 'layout' })
  if (drc.warnings) items.push({ level: 'warn', id: 'drc-warn', title: `Regelprüfung: ${drc.warnings} Hinweis${drc.warnings === 1 ? '' : 'e'}`, detail: kinds('warn') + (drc.waived.length ? ` (${drc.waived.length} weitere freigegeben)` : '') + '.', go: 'layout' })
  if (!drc.errors && !drc.warnings && !broken.has('rules')) items.push({ level: 'ok', title: 'Regelprüfung', detail: `Keine Verstöße (${drc.fab.name}).`, area: 'rules' })
  // Fertigung und Bestückung: eine Sammelzeile, freigegeben wird je Stelle im Schritt „Prüfung"
  const dfm = guard(['rules'], 'Die Prüfung von Fertigung und Bestückung', () => dfmReport(board, drc), undefined)
  if (dfm?.warnings.length) items.push({ level: 'warn', id: 'dfm-warn', title: `Fertigung und Bestückung: ${n(dfm.warnings.length, 'Warnung', 'Warnungen')}`, detail: `${dfm.warnings.map(f => f.title).join('; ')}. Einzelheiten im Schritt „Prüfung".` })
  // Ohne Netze kann die Regelprüfung weder offene Verbindungen noch Kurzschlüsse erkennen
  const pins = new Map<number, number>()
  for (const f of board.footprints) for (const p of f.pads) if (isPin(p)) pins.set(p.net, (pins.get(p.net) ?? 0) + 1)
  const nets = [...pins].filter(([k, v]) => k > 0 && v > 1).length
  if (nets) area('connections', nets, `${n(nets, 'Netz', 'Netze')} mit mindestens zwei Anschlüssen: alle verbunden, keine Kurzschlüsse.`)
  else if (copper || pads) area('connections', 0, '', { open: Math.max(1, pins.get(0) ?? 0), why: 'Die Platine enthält keine Netze. Ob Verbindungen fehlen oder etwas kurzgeschlossen ist, lässt sich so nicht feststellen.' })
  area('rules', copper + pads + board.outline.length, `Keine Fehler (${drc.fab.name}).`, { notes: drc.warnings + (dfm?.warnings.length ?? 0) })

  // 2a Entwurfsprüfung: Jeder Fehler dort sperrt auch hier – die Platine ließe sich fertigen, würde aber nicht funktionieren
  if (board.footprints.some(f => f.pads.some(p => isPin(p)))) guard(['review'], 'Die Entwurfsprüfung', () => {
    const review = designReview(board), missing = review.filter(f => /-offen$/.test(f.rule))
    for (const f of review) if (f.severity === 'error') items.push({ level: 'stop', id: `review-${f.rule}`, area: 'review', title: f.title, detail: f.detail, refs: f.refs, go: 'layout' })
    area('review', reviewedRules(board).length, `${reviewedRules(board).length} Regeln ohne Fehler.`, { open: openPoints(missing), why: missing.map(f => f.title).join('; ') + '. Welche Angaben dafür fehlen, steht in der Entwurfsprüfung.', notes: review.filter(f => f.severity === 'warn').length })
  }, undefined)

  // 2b Strom je Leiterbahn: gerechnet wird, was angegeben oder berechnet ist. Versorgungsnetze ohne Strom sind nicht geprüft.
  if (nets) guard(['current'], 'Die Prüfung der Leiterbahnen auf Strom', () => {
    const el = netElectrics(board, { ...extra.current, rules, airwires: drc.airwires, impedance: false }).nets.filter(x => x.pads > 1)
    const known = el.filter(x => x.current.amps !== undefined), power = el.filter(x => x.power && x.current.amps === undefined)
    // „warn" heißt hier: ein Stück trägt den ganzen Netzstrom nicht (Abzweig?) – oder die Reserve ist klein, das ist nur eine Auskunft
    const weak = known.filter(x => x.state === 'fail' || (x.state === 'warn' && x.narrow && !x.narrow.neck && x.narrow.cap < x.current.amps!)), tight = known.filter(x => x.state === 'warn' && !weak.includes(x)), open = known.filter(x => x.state === 'unknown')
    const names = (l: typeof el) => list(l.map(x => x.name), 6)
    if (weak.length) items.push({ level: 'warn', id: 'weak-tracks', area: 'current', ...(weak.some(x => x.state === 'fail') ? { fails: true as const } : {}), objs: weak.map(x => x.name), title: `Leiterbahnen zu schmal für den Strom: ${names(weak)}`, detail: weak.slice(0, 4).map(x => `${x.name}: ${x.why}`).join(' ') + ' Im Layout rot markiert.', go: 'layout' })
    if (known.length && !weak.length && !open.length) items.push({ level: 'ok', area: 'current', title: 'Strom je Leiterbahn', detail: `${n(known.length, 'Netz', 'Netze')} mit Stromangabe, alle Leiterbahnen breit genug.${power.length ? ` ${n(power.length, 'Versorgungsnetz', 'Versorgungsnetze')} ohne Stromangabe: nicht geprüft.` : ''}` })
    const why = [open.length ? `${names(open)}: ${open[0].why}` : '', power.length ? `Für ${names(power)} ist kein Strom angegeben.` : '', !known.length && !power.length ? 'Für kein Netz ist ein Strom angegeben, und kein Netz ist am Namen als Versorgung zu erkennen.' : ''].filter(Boolean).join(' ')
    area('current', known.length - open.length, `${n(known.length, 'Netz trägt seinen', 'Netze tragen ihren')} Strom.${tight.length ? ` Wenig Reserve: ${names(tight)}.` : ''}`, { open: open.length + power.length, why, notes: tight.length })
  }, undefined)

  // 2c Sacklöcher und verdeckte Vias
  const partial = board.vias.filter(v => v.span)
  if (partial.length) {
    const L = board.copperLayers, ends = [L[0], L[L.length - 1]], jlc = drc.fab.id.startsWith('jlc'), from = items.length
    const bad = partial.filter(v => { const [lo, hi] = v.span!.some(l => ends.includes(l)) ? JLC_HDI.blind : JLC_HDI.buried; return L.length < 4 || v.drill < lo - 1e-6 || v.drill > hi + 1e-6 })
    const kind = `${n(partial.length, 'Via geht', 'Vias gehen')} nicht durch die ganze Platine (${[...new Set(partial.map(v => v.span!.join('–')))].join(', ')})`
    if (jlc && bad.length) items.push({ level: 'stop', id: 'blind-vias', title: `${n(bad.length, 'Sackloch oder verdecktes Via', 'Sacklöcher oder verdeckte Vias')} so nicht fertigbar`, detail: `${kind}. JLCPCB fertigt das nur im HDI-Auftrag ab 4 Lagen, Sacklöcher mit 0,075 bis 0,15 mm und verdeckte Vias mit 0,1 bis 0,55 mm Bohrung; hier sind es ${[...new Set(bad.map(v => String(+v.drill.toFixed(3)).replace('.', ',')))].slice(0, 4).join(', ')} mm. Durchgehende Vias verwenden oder die Bohrung anpassen.`, go: 'layout' })
    else items.push({ level: 'warn', id: 'hdi-vias', title: 'Sacklöcher oder verdeckte Vias: nur als HDI-Auftrag', detail: `${kind}. Im normalen Auftrag gibt es das nicht. Mit dem HDI-Auftrag von JLCPCB geht es, dessen Lagenaufbau, Abstände und Preis sind hier nicht geprüft.`, go: 'layout' })
    mark('vias', from)
    area('vias', partial.length - (bad.length || !jlc ? 0 : partial.length), `${n(partial.length, 'Via', 'Vias')} für den HDI-Auftrag freigegeben.`, bad.length && jlc ? {} : { open: partial.length, by: 'hdi-vias', why: 'Nur als HDI-Auftrag möglich, dessen Regeln sind hier nicht geprüft.' })
  }

  // 3 Fertigungsgrenzen und Format
  const fromFab = items.length
  const below = rulesBelowFab(rules, fabOf(rules, board))
  if (below.length) items.push({ level: 'warn', id: 'below-fab', title: 'Regeln unter der Fertigungsgrenze', detail: below.slice(0, 3).join('; ') + (below.length > 3 ? ` … (${below.length})` : '') + '. Die Regelprüfung misst dann gegen zu lockere Werte.', go: 'layout' })
  const imp = guard(['rules'], 'Der Hinweis zur Impedanz', () => impedanceOrderHint(board, rules), undefined)
  if (imp) items.push(imp)
  const w = board.bbox.maxX - board.bbox.minX, h = board.bbox.maxY - board.bbox.minY
  // Grenze des Kleinformat-Preises wie in price.ts: bis 2 Lagen 100 mm, 4 Lagen 50 mm, darüber gibt es keinen
  const small = board.copperLayers.length <= 2 ? 100 : board.copperLayers.length <= 4 ? 50 : 0
  if (small && Number.isFinite(w) && Math.max(w, h) > small + 1e-3) items.push({ level: 'info', title: `Format ${w.toFixed(1)} × ${h.toFixed(1)} mm`.replace(/\./g, ','), detail: `Über ${small} × ${small} mm gilt bei JLCPCB ${small === 50 ? 'mit 4 Lagen ' : ''}nicht mehr der günstige Kleinformat-Preis.` })
  if (Number.isFinite(w) && (w < 5 || h < 5)) items.push({ level: 'warn', id: 'tiny-board', title: 'Sehr kleine Platine', detail: 'Unter etwa 5 mm Kantenlänge fertigt JLCPCB nur im Nutzen (Panel).' })

  mark('rules', fromFab)
  for (const i of items) if (i.id === 'drc-warn' || i.id === 'dfm-warn') i.area = 'rules'

  // 4 Bestückung
  const fromParts = items.length
  const real = board.footprints.filter(f => f.ref)
  // doppelte Bezeichner stören nur, wo sie in einer der beiden Listen stehen – nicht bei Aufdrucken, Löchern oder Testpunkten
  const count = (refs: string[]) => refs.reduce((m, r) => m.set(r, (m.get(r) ?? 0) + 1), new Map<string, number>())
  const dup = [...new Set([count(bomLines(board).flatMap(l => l.refs)), count(cplParts(board).map(f => f.ref))].flatMap(m => [...m]))].filter(([, k]) => k > 1).map(([r]) => r).filter((r, i, l) => l.indexOf(r) === i).sort(refSort)
  if (dup.length) items.push({ level: extra.assembly === false ? 'info' : 'stop', title: 'Bezeichner doppelt vergeben', detail: list(dup) + ' – Stückliste und Bestückungsliste wären mehrdeutig.', refs: dup, go: 'layout' })
  const smd = real.filter(f => assemblyKind(f) === 'smd'), hand = real.filter(f => assemblyKind(f) === 'hand')
  const assemble = extra.assembly !== false && smd.length > 0
  if (extra.assembly === false && smd.length) items.push({ level: 'info', title: 'Nur die blanke Platine', detail: `${n(smd.length, 'Bauteil wird', 'Bauteile werden')} nicht bestückt. Teilenummern, Bestand und Drehung sind nicht geprüft.` })
  if (assemble) {
    const noNum = smd.filter(f => !lcscOf(f.props)).map(f => f.ref).sort(refSort)
    // eingetragen, aber keine LCSC-Nummer (z. B. eine Herstellernummer im falschen Feld)
    const odd = smd.flatMap(f => { const v = lcscOf(f.props) ? '' : Object.entries(f.props).find(([k, v]) => LCSC_KEY.test(k.trim()) && v.trim())?.[1].trim(); return v ? [`${f.ref} „${v}"`] : [] })
    if (noNum.length) items.push({ level: 'stop', id: 'no-lcsc', title: `${noNum.length} Bauteil${noNum.length === 1 ? '' : 'e'} ohne LCSC-Nummer`, detail: `${list(noNum)} – ohne Nummer kann JLCPCB das Teil nicht zuordnen und lässt es weg.${odd.length ? ` Keine gültige Nummer (C und Ziffern): ${list(odd, 4)}.` : ''} Nummer eintragen, das Teil auf „nicht bestücken" setzen oder nur die blanke Platine bestellen.`, refs: noNum, go: 'fields' })
    else items.push({ level: 'ok', area: 'numbers', title: 'LCSC-Nummern', detail: `Alle ${smd.length} bestückten Bauteile haben eine Teilenummer.` })
    const clash = numberConflicts(bomLines(board))
    if (clash.length) items.push({ level: 'warn', id: 'number-conflict', area: 'numbers', title: 'Eine LCSC-Nummer für verschiedene Werte', detail: list(clash.map(c => `${c.lcsc}: ${c.lines.map(l => `${l.value} (${list(l.refs, 3)})`).join(', ')}`), 4) + ' – geliefert wird überall dasselbe Teil. Wert oder Nummer berichtigen.', refs: clash.flatMap(c => c.lines.flatMap(l => l.refs)).sort(refSort), go: 'bom' })
    const top = smd.filter(f => f.side === 'top').length, bot = smd.length - top
    if (top && bot) items.push({ level: 'warn', id: 'both-sides', title: 'SMD-Bauteile auf beiden Seiten', detail: `${top} oben, ${bot} unten. Die günstige Standardbestückung setzt nur eine Seite; beidseitig geht nur als „Standard PCBA" mit Aufpreis.`, refs: smd.filter(f => f.side === (top >= bot ? 'bottom' : 'top')).map(f => f.ref).sort(refSort) })
    // Drehung: belegte Korrekturen nur nennen, unbelegte zum Ansehen aufführen – nie stillschweigend ausgeben
    const zero = new Map(smd.map(f => [f, cplCorrection(board, f)]))
    const fixed = smd.filter(f => zero.get(f)!.sure && zero.get(f)!.deg !== 0)
    if (fixed.length) items.push({ level: 'info', title: `Drehung für JLCPCB korrigiert (${fixed.length} Bauteil${fixed.length === 1 ? '' : 'e'})`, detail: list(fixed.map(f => `${f.ref} +${zero.get(f)!.deg}°`).sort(refSort)) + ' – die Bestückungsliste rechnet die Nulllage der Bauform auf die von JLCPCB um. In der Bestellvorschau den Pin-1-Punkt trotzdem ansehen; stimmt er nicht, in der Bestückungsvorschau hier das Bauteil anklicken (dreht die Korrektur für alle gleichen Gehäuse um 90°).', refs: fixed.map(f => f.ref).sort(refSort), go: 'bom' })
    const check = cplToCheck(board)
    if (check.length) {
      const refs = check.flatMap(g => g.refs).sort(refSort)
      items.push({ level: 'warn', id: 'rotation-check', title: `Drehung in der Bestellvorschau prüfen (${refs.length} Bauteil${refs.length === 1 ? '' : 'e'})`, detail: check.slice(0, 6).map(g => `${list(g.refs, 5)}: ${g.why}`).join('; ') + (check.length > 6 ? ` … (${check.length} Bauformen)` : '') + '. Die Bestückungsliste enthält den wahrscheinlichsten Wert. Pin 1 bzw. Kathode in der Vorschau von JLCPCB ansehen; die richtige Korrektur hier in der Bestückungsvorschau per Klick setzen, dann gilt sie als geprüft.', refs, go: 'bom' })
    }
    const under = smd.filter(f => f.side === 'bottom' && zero.get(f)!.sure && f.pads.filter(p => isPin(p)).length > 2).map(f => f.ref).sort(refSort)
    if (under.length) items.push({ level: 'info', title: `Unterseite: Drehung von unten gesehen (${under.length} Bauteil${under.length === 1 ? '' : 'e'})`, detail: list(under) + ' – in der Liste steht 180° minus Drehung, so liest JLCPCB die Unterseite seit Juli 2022. Davor galt es zweimal anders, deshalb in der Bestellvorschau einmal Pin 1 ansehen.', refs: under, go: 'bom' })
    const mixed = smd.filter(isMixed).map(f => f.ref).sort(refSort)
    if (mixed.length) items.push({ level: 'info', title: `SMD und Durchsteck gemischt (${mixed.length} Bauteil${mixed.length === 1 ? '' : 'e'})`, detail: list(mixed) + ' – stehen in der Bestückungsliste. Die Durchsteck-Anschlüsse (z. B. Laschen einer Buchse) lötet der Automat nicht unbedingt mit: im Angebot auf Handlötung achten oder selbst nachlöten.', refs: mixed, go: 'bom' })
    // Passermarken: nur bei Feinraster ein Hinweis (ob JLCPCB sie verlangt, hängt vom Auftrag ab)
    for (const n of fiducialNeed(board)) if (n.fine && n.have < 2) {
      const where = n.side === 'top' ? 'Oberseite' : 'Unterseite'
      items.push({ level: 'info', title: `Feinraster ${n.have ? 'mit nur einer Passermarke' : 'ohne Passermarken'} (${n.side === 'top' ? 'oben' : 'unten'})`, detail: `Feinraster (${list(n.fineRefs, 4)}${n.pitch ? ', ' + String(+n.pitch.toFixed(2)).replace('.', ',') + ' mm' : ''}) ${n.have ? 'mit nur einer Passermarke' : 'ohne Passermarken'} auf der ${where} – Passermarken helfen dem Bestücker beim Ausrichten.`, refs: n.fineRefs, go: 'bom', fix: 'fiducials' })
    }
  }
  if (hand.length) items.push({ level: 'info', title: `${hand.length} bedrahtete${hand.length === 1 ? 's Bauteil' : ' Bauteile'}`, detail: list(hand.map(f => f.ref).sort(refSort)) + ' – stehen nicht in der Bestückungsliste: selbst löten oder bei JLCPCB als Handbestückung dazubuchen.', refs: hand.map(f => f.ref) })
  if (!smd.length && !hand.length) items.push({ level: 'info', title: 'Keine Bauteile', detail: 'Es wird nur die blanke Platine bestellt.' })
  mark('placement', fromParts)
  for (const i of items) if (i.id === 'no-lcsc') i.area = 'numbers'
  if (assemble) {
    const ask = cplToCheck(board).flatMap(g => g.refs).length
    area('placement', smd.length - ask, `${n(smd.length, 'Bauteil', 'Bauteile')} mit bekannter Drehung.`, { open: ask, by: 'rotation-check', why: `Bei ${n(ask, 'Bauteil', 'Bauteilen')} ist die Drehung nicht belegt – in der Bestellvorschau ansehen.` })
    area('numbers', smd.length, `Alle ${smd.length} bestückten Bauteile haben eine Teilenummer.`)
  }

  // 5 Bestand und Kosten (nur mit abgerufenen Teiledaten)
  let cost: OrderCost | undefined, unmatched: string[] | undefined
  const fromStock = items.length, ordered = assemble ? smd.filter(f => lcscOf(f.props)) : []
  if (!parts && ordered.length) {
    const why = 'Bestand und Preise sind noch nicht bei LCSC abgefragt. Ob die Nummern zu Wert und Gehäuse passen und lieferbar sind, ist nicht geprüft.'
    area('fit', 0, '', { open: ordered.length, why }); area('stock', 0, '', { open: new Set(ordered.map(f => lcscOf(f.props))).size, why })
  }
  if (parts && assemble) guard(['fit', 'stock'], 'Der Abgleich mit dem Katalog', () => {
    const lines = bomLines(board).filter(l => l.lcsc && l.refs.some(r => smd.some(f => f.ref === r)))
    // Bestand, Preisstaffel und Rüstpauschale gelten je Teilenummer, nicht je Position: dieselbe Nummer kann in mehreren
    // Positionen stehen („100n" und „100nF")
    const codes = new Map<string, { value: string; refs: string[] }>()
    for (const l of lines) { const c = codes.get(l.lcsc); if (c) c.refs.push(...l.refs); else codes.set(l.lcsc, { value: l.value, refs: [...l.refs] }) }
    let sum = 0, ext = 0, unknown = 0, noPrice = 0
    const silent: string[] = [], short: string[] = [], gone: string[] = [], missing: string[] = [], old: string[] = [], oldRefs: string[] = [], aged: string[] = []
    for (const [code, l] of codes) {
      const p = parts[code], need = l.refs.length * qty
      if (p === undefined) { unknown++; silent.push(`${code} (${l.refs[0]})`); continue }
      if (p === null) { missing.push(`${code} (${l.refs[0]})`); continue }
      if (p.stock <= 0) gone.push(`${code} ${l.value} (${l.refs[0]})`)
      else if (p.stock < need) short.push(`${code} ${l.value}: ${p.stock} von ${need}`)
      if (p.asOf) aged.push(`${code} (${l.refs[0]}, Stand ${p.asOf})`)
      const life = lifecycleOf(p)
      if (life) { old.push(`${code} ${p.mpn ?? l.value} (${l.refs[0]}): ${life}`); oldRefs.push(...l.refs) }
      if (p.jlc === 'extended') ext++
      // Summe und Gebühren sind in Dollar: Ein Preis in anderer Währung wird nicht dazugezählt, sondern gilt als unbekannt
      const each = !p.currency || /^(\$|US\$|USD)$/i.test(p.currency.trim()) ? priceAt(p, need) : 0; if (each > 0) sum += each * need; else noPrice++
    }
    if (gone.length) items.push({ level: 'stop', title: `${gone.length} Bauteil${gone.length === 1 ? '' : 'e'} nicht lieferbar`, detail: list(gone, 5) + ' – Ersatz wählen oder selbst beistellen.', go: 'bom' })
    if (short.length) items.push({ level: 'warn', id: 'stock-short', fails: true, objs: short.map(s => s.split(' ')[0]), title: 'Bestand reicht nicht für die Stückzahl', detail: list(short, 5) + '.', go: 'bom' })
    if (missing.length) items.push({ level: 'stop', id: 'lcsc-missing', area: 'numbers', objs: missing.map(s => s.split(' ')[0]), title: 'Teilenummer bei LCSC nicht gefunden', detail: list(missing, 5) + ' – Nummer prüfen.', go: 'bom' })
    if (old.length) items.push({ level: 'warn', id: 'part-lifecycle', objs: old.map(s => s.split(' ')[0]), title: `${old.length} Bauteil${old.length === 1 ? '' : 'e'} läuft aus`.replace(/e läuft/, 'e laufen'), detail: list(old, 5) + ' – für eine Nachbestellung Ersatz einplanen.', refs: oldRefs, go: 'bom' })
    if (silent.length) items.push({ level: 'info', title: `${n(silent.length, 'Teilenummer', 'Teilenummern')} ohne Antwort, nicht gegen den Katalog abgeglichen`, detail: list(silent, 8) + ' – LCSC hat nicht geantwortet. Bestand, Wert und Gehäuse sind nicht geprüft; Abfrage wiederholen.', go: 'bom' })
    if (aged.length) items.push({ level: 'info', title: `Bestand von ${n(aged.length, 'Teilenummer', 'Teilenummern')} nur aus einer älteren Antwort`, detail: list(aged, 8) + ' – der Katalog antwortet gerade nicht. Ob die Teile noch lieferbar sind, ist nicht geprüft; Abfrage wiederholen.', go: 'bom' })
    const fromFit = items.length, fit = partIssues(board, smd, parts, items), noFit = ordered.length - fit.checked + fit.partly.length
    mark('fit', fromFit); const told = new Set(Object.keys(parts).filter(k => parts[k])); unmatched = ordered.filter(f => !told.has(lcscOf(f.props)) || fit.none.includes(f.ref) || fit.partly.includes(f.ref)).map(f => f.ref)
    area('fit', ordered.length - noFit, `Alle ${ordered.length} Bauteile passen in Wert und Gehäuse zu ihrer Nummer.`, { open: noFit, why: `${n(noFit, 'Bauteil', 'Bauteile')} nicht oder nur zum Teil mit den Katalogangaben verglichen.` })
    area('stock', codes.size - unknown - aged.length, `Alle ${codes.size} Teilenummern sind für ${qty} Platinen lieferbar.`, { open: unknown + aged.length, why: `${n(unknown + aged.length, 'Teilenummer', 'Teilenummern')} ohne${aged.length ? ' aktuelle' : ''} Antwort von LCSC.` })
    if (ext) items.push({ level: 'info', title: `${ext} „Extended"-Bauteil${ext === 1 ? '' : 'e'}`, detail: `Je Extended-Teil berechnet JLCPCB eine Rüstpauschale (rund ${JLC_PRICES.extendedFee} $). Wo möglich ein „Basic"-Teil mit gleichem Wert und Gehäuse wählen.`, go: 'bom' })
    if (lines.length && !gone.length && !short.length && !missing.length && !unknown && !aged.length) items.push({ level: 'ok', title: 'Bestand', detail: `Alle ${codes.size} Teilenummern sind für ${qty} Platinen lieferbar.` })
    cost = { qty, parts: sum, extended: ext, extendedFee: ext * JLC_PRICES.extendedFee, currency: 'USD', unknown: unknown + noPrice }
    mark('stock', fromStock)
  }, undefined)
  // 6 Soll/Ist-Prüfungen aus dem Messen-Tab: eine nicht erfüllte ist ein Hinweis zum Ansehen (Warnung, kein Fehler)
  const ck = extra.checks
  const fromChecks = items.length
  if (ck && ck.list.length) {
    const byId = new Map(ck.results.map(r => [r.id, r]))
    if (ck.stale) items.push({ level: 'info', title: 'Soll/Ist-Prüfungen veraltet', detail: 'Die Platine oder Schaltung hat sich seit der letzten Prüfung geändert – im Schritt Messen unter „Prüfungen" neu prüfen.', go: 'measure' })
    else for (const c of ck.list) {
      const r = byId.get(c.id)
      if (!r || r.status === 'ok') continue
      if (r.status === 'fail') items.push({ level: 'warn', id: 'sim-check', fails: true, objs: [c.id], title: `Prüfung nicht erfüllt: ${checkName(c)}`, detail: `${resultText(c, r)} – ${targetText(c.target)}, Soll siehe Messen → Prüfungen.`, refs: c.target.kind === 'net' ? undefined : [c.target.ref], go: 'measure' })
      else items.push({ level: 'info', id: 'sim-check-unknown', objs: [c.id], title: `Prüfung nicht auswertbar: ${checkName(c)}`, detail: r.why ?? 'Kein Ergebnis.', go: 'measure' })
    }
    mark('checks', fromChecks)
    const open = ck.stale ? ck.list.length : ck.list.filter(c => !['ok', 'fail'].includes(byId.get(c.id)?.status ?? '')).length
    area('checks', ck.list.length - open, `${n(ck.list.length, 'Prüfung', 'Prüfungen')} erfüllt.`, { open, why: ck.stale ? 'Die Ergebnisse gehören zu einem früheren Stand der Platine.' : `${n(open, 'Prüfung', 'Prüfungen')} ohne Ergebnis.` })
  }
  // 7 Fertigungsdateien: Ergebnis der Gegenprüfung des Pakets. Was schon im Layout falsch ist, melden Regelprüfung und
  // Bezeichner selbst – hier nur, wenn sie es nicht getan haben. Die Drehung hat ihren eigenen Bereich.
  const files = extra.files, fromFiles = items.length
  if (files && !files.stale && files.checks.length) {
    const told = (c: PackageCheck) => !!c.layout && (c.kind === 'nets' ? joins.length > 0 : c.kind === 'names' && dup.length > 0)
    const fails = files.checks.filter(c => c.state === 'fail'), bad = fails.filter(c => !c.layout), own = fails.filter(c => c.layout && !told(c)), open = files.checks.filter(c => c.state === 'unknown' && c.count > 0 && c.kind !== 'rotation')
    if (bad.length) items.push({ level: 'stop', id: 'files-differ', title: `Fertigungsdateien passen nicht zur Platine (${bad.length})`, detail: list(bad.map(c => `${c.area}: ${c.text}`), 4), go: 'layout' })
    for (const c of own) items.push({ level: 'stop', id: 'files-layout', title: `${c.area}: Mangel im Layout`, detail: c.text, go: 'layout' })
    area('files', files.checks.length - fails.length - open.length, `${n(files.checks.length - fails.length - open.length, 'Prüfung', 'Prüfungen')} an den erzeugten Dateien bestanden.`, { open: open.length, why: list(open.map(c => `${c.area}: ${c.text}`), 3) })
  } else area('files', 0, '', { open: 1, why: files?.stale ? 'Die Platine wurde seit dem Erzeugen geändert – Dateien neu erzeugen.' : 'Noch nicht erzeugt und mit der Platine verglichen.' })
  mark('files', fromFiles)
  // Abgebrochene Teilprüfungen: Was sie schon eingetragen haben, zählt nicht als geprüft
  for (const [id, why] of broken) base.set(id, { checked: 0, open: 1, text: '', why, notes: 0 })
  // Freigegebene Warnungen (Board.waivers) herausnehmen; Fehler („stop") bleiben immer. Die Sammelzeile der Regelprüfung
  // ist nie selbst freigegeben: ihre Verstöße sind in runDrc schon einzeln freigegeben und fehlen in der Zahl.
  const { open: keep, waived } = splitWaived(items, board.waivers, orderWaivable)
  const worst = (l: OrderLevel[]) => l.reduce<OrderLevel>((m, x) => RANK[x] > RANK[m] ? x : m, 'ok')
  const areas = AREAS.flatMap((a): OrderArea[] => {
    const own = keep.filter(i => i.area === a.id), done = waived.filter(x => x.item.area === a.id), b = base.get(a.id)
    if (!b && !own.some(i => i.level === 'stop' || i.fails)) return []
    const seen = !!b?.by && done.some(x => x.item.id === b.by), unchecked = seen ? 0 : b?.open ?? 0, checked = (b?.checked ?? 0) + (seen ? b!.open : 0)
    const bad = own.filter(i => i.level === 'stop' || i.fails), state = bad.length ? 'fail' : unchecked || !checked ? 'unknown' : 'pass'
    return [{ ...a, state, level: worst([...own.map(i => i.level), state === 'unknown' ? 'warn' : 'ok']), checked, unchecked, notes: b?.notes || own.filter(i => i.level === 'warn' && !i.fails).length, waived: done.length,
      text: bad.length ? bad.map(i => i.title).join('; ') : state === 'unknown' ? b?.why ?? '' : b!.text }]
  })
  // eine Zeile für alles Ungeprüfte, damit das Urteil „ansehen" auch ohne die Bereichsliste erklärt ist
  const open = areas.filter(a => a.state === 'unknown')
  if (open.length) keep.push({ level: 'info', id: 'unchecked', title: `Nicht geprüft: ${open.map(a => a.label).join(', ')}`, detail: open.map(a => `${a.label}: ${a.text}`).join(' ') })
  const scope = (s: OrderArea['scope']) => worst(areas.filter(a => a.scope === s).map(a => a.level))
  const level = worst([...keep.map(i => i.level), ...areas.map(a => a.level)])
  keep.sort((a, b) => RANK[b.level] - RANK[a.level])
  return { level, areas, ...(unmatched ? { unmatched } : {}), scopes: { board: scope('board'), ...(assemble ? { assembly: scope('assembly') } : {}) }, items: keep, cost, assembled: extra.assembly === false ? 0 : smd.length, byHand: hand.length, waived, drc: { warnings: drc.violations.filter(v => v.severity === 'warn'), waived: drc.waived } }
}

/** Erster Anschluss eines Bauteils (Pin 1 bzw. A1) – für die Bestückungsvorschau. */
/** Pad, das wirklich 1 (oder A1) heißt. Gibt es keins, bleibt Anschluss 1 unbekannt: ein geratener Punkt führt zu gedreht bestückten Teilen. */
export function pinOne(f: Footprint) { return f.pads.find(p => isPin(p) && p.num === '1') ?? f.pads.find(p => isPin(p) && /^A0?1(B12)?$/i.test(p.num)) }
