// Freigaben der Arbeitsschritte: Der Nutzer bestätigt einen Stand („Platzierung passt so"). Gespeichert wird mit dem Zeitpunkt eine
// Prüfsumme je Teil (Bauteil, Netz, Regel …) des Projekts, um den es in dem Schritt geht. Ändert sich davon etwas, gilt die Freigabe
// nicht mehr, und es lässt sich nennen, was anders ist. Freigeben kann nur der Nutzer in der Oberfläche, kein Werkzeug.
import type { Board, Footprint } from '../model'
import { rulesOf } from '../rules'
import { buildNetlist, isPowerDef } from '../schematic/schematic'

export type ApprovalStep = 'spec' | 'schematic' | 'placement' | 'routing' | 'fab'
export interface Approval {
  /** Zeitpunkt der Freigabe (ms seit 1970) */
  at: number
  /** Prüfsummen: Abschnitt → Teil → Kurzwert */
  parts: Record<string, Record<string, string>>
}
export type Approvals = Partial<Record<ApprovalStep, Approval>>

/** Schritte in der Reihenfolge der Arbeit; about = was die Freigabe umfasst */
export const APPROVAL_STEPS: { id: ApprovalStep; label: string; about: string }[] = [
  { id: 'spec', label: 'Vorgabe', about: 'Umriss, Dicke, Lagen, Kupfer, Entwurfsregeln und Ströme je Netz' },
  { id: 'schematic', label: 'Schaltplan', about: 'Bauteile mit Wert und Bauform und alle Verbindungen, nicht die Lage der Symbole' },
  { id: 'placement', label: 'Platzierung', about: 'Umriss, Ort, Drehung, Seite und Anschlussflächen jedes Bauteils' },
  { id: 'routing', label: 'Leiterbahnen', about: 'Bahnen, Vias und Kupferflächen je Netz, Sperrbereiche' },
  { id: 'fab', label: 'Fertigung', about: 'alles, was in die Fertigungsdaten eingeht: Platine, Kupfer, Bestückung, Druck, Lack und Oberfläche' }
]
export const APPROVAL_LABEL = Object.fromEntries(APPROVAL_STEPS.map(s => [s.id, s.label])) as Record<ApprovalStep, string>

/** Text mit fester Reihenfolge der Felder und auf 0,1 µm gerundeten Zahlen: Speichern und Laden ändern ihn nicht. */
export function canon(v: unknown): string {
  if (typeof v === 'number') return Number.isFinite(v) ? String(Math.round(v * 1e4) / 1e4 + 0) : 'null'
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']'
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => (v as Record<string, unknown>)[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon((v as Record<string, unknown>)[k])).join(',') + '}'
  return JSON.stringify(v) ?? 'null'
}
/** 53-Bit-Prüfsumme (zwei verschränkte 32-Bit-Mischungen) – gegen zufällige, nicht gegen absichtliche Gleichheit */
export function sumOf(v: unknown): string {
  const s = canon(v)
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677) }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

type Items = Record<string, string>
const items = (l: [string, unknown][]): Items => { const o: Items = Object.create(null); for (const [k, v] of l) o[k] = sumOf(v); return { ...o } }
const plain = (n: string) => n.replace(/^\//, '')
/** Bezeichner, bei mehrfach vergebenen oder leeren mit Zähler */
function named<T>(l: readonly T[], name: (x: T) => string): [string, T][] {
  const n = new Map<string, number>()
  return l.map(x => { const k = name(x) || 'ohne Bezeichner', i = (n.get(k) ?? 0) + 1; n.set(k, i); return [i > 1 ? `${k} (${i})` : k, x] })
}
const parts = (b: Board) => named(b.footprints, f => f.ref)
const plate = (b: Board): Items => items([['Umriss und Ausschnitte', b.outline], ['Dicke', b.thickness], ['Kupferlagen', b.copperLayers], ['Kupferdicke', b.copperThickness], ['Lagenaufbau', b.stackup ?? null]])

function copper(b: Board): Items {
  const by = new Map<string, string[]>(), put = (n: number, v: unknown) => { const k = n > 0 ? plain(b.nets[n] ?? '') || `Netz ${n}` : 'ohne Netz', l = by.get(k); if (l) l.push(canon(v)); else by.set(k, [canon(v)]) }
  for (const t of b.tracks) put(t.net, ['t', t.layer, t.a, t.b, t.m, t.w])
  for (const v of b.vias) put(v.net, ['v', v.at, v.d, v.drill, v.span, v.tentTop, v.tentBottom, v.bare?.length ? [...v.bare].sort() : undefined])
  for (const z of b.zones) put(z.net, ['z', z.layer, z.filled, z.polys, z.holes])
  for (const p of b.pours ?? []) put(p.net, ['p', { ...p, net: undefined, netClearance: undefined }])
  // Die Reihenfolge der Stücke sagt nichts über das Kupfer
  return items([...by].sort((x, y) => x[0] < y[0] ? -1 : 1).map(([k, l]) => [k, l.sort()]))
}
const place = (b: Board): Items => items(parts(b).map(([k, f]) => [k, [f.lib, f.at, f.rot, f.side, f.pads.map(p => [p.num, p.type, p.shape, p.local, p.rot - f.rot, p.size, p.rratio, p.drill, p.poly])]]))

/** Bauteile für die Fertigung: dazu, was Lack, Schablone und Prüfnetzliste bestimmt */
const placeFab = (b: Board): Items => items(parts(b).map(([k, f]) => [k, [f.lib, f.at, f.rot, f.side, f.role, f.pads.map(p => [p.num, p.type, p.shape, p.local, p.rot - f.rot, p.size, p.rratio, p.drill, p.poly, [...p.layers].sort(), [...(p.bare ?? [])].sort(), p.pasteMargin, p.pasteRatio, p.maskGrow, p.net > 0 ? plain(b.nets[p.net] ?? '') : ''])]]))

function schematic(b: Board): Record<string, Items> {
  const s = b.schematic
  if (s?.symbols.length) {
    const by = new Map<string, unknown[]>()
    for (const y of s.symbols) if (!isPowerDef(s.defs[y.def])) { const l = by.get(y.ref) ?? []; l.push([y.def, y.value, y.footprint, y.unit, y.props ?? {}, !!y.dnp]); by.set(y.ref, l) }
    return { 'Bauteile': items([...by].map(([k, l]) => [k || 'ohne Bezeichner', l.map(canon).sort()])), 'Verbindungen': items(buildNetlist(s).nets.map(n => [plain(n.name), n.pins.map(p => `${p.ref}.${p.num}`).sort()])) }
  }
  // Import ohne Schaltplan: Werte und Netzliste der Platine
  const nets = new Map<string, string[]>()
  for (const [k, f] of parts(b)) for (const p of f.pads) if (p.net > 0) { const n = plain(b.nets[p.net] ?? ''), l = nets.get(n) ?? []; l.push(`${k}.${p.num}`); nets.set(n, l) }
  return { 'Bauteile': items(parts(b).map(([k, f]) => [k, [f.value, f.lib, f.dnp]])), 'Verbindungen': items([...nets].map(([k, l]) => [k, l.sort()])) }
}

function rules(b: Board): Items {
  const r = rulesOf(b), L: [string, unknown][] = [
    ['Fertiger', r.fab], ['Kupferabstand', [r.clearance, r.clearanceStd]], ['Leiterbahnbreite', [r.trackWidth, r.trackStd]], ['Vias', [r.viaDrill, r.viaDia, r.viaStd, r.viaRing, r.viaPlating]], ['Abstand zur Kante', r.edgeStd ? [r.edge, r.edgeStd] : r.edge],
    ['Bohrabstände', [r.holeToHole, r.holeToCopper]], ['Abstand einzelner Bauteile', r.partClearance ?? {}], ['Längengruppen', r.lengthGroups ?? []], ['Differenzpaare', [r.diffPairs ?? [], b.pairTargets ?? {}]], ['Winkel der Bahnen', !!r.anyAngle], ...(r.planeTracks ? [['Signale in Masseebenen', true] as [string, unknown]] : []), ['Netzspannung', r.mainsOvc ?? 2]
  ]
  // Ströme unter 1 mA mit vier Stellen: auf 0,1 mA gerundet wären 10 µA und 40 µA dasselbe. Glatte Werte behalten ihre Prüfsumme.
  const amps = (a: number | undefined) => a !== undefined && Math.abs(a) < 1e-3 && canon(a) !== String(a) ? a.toPrecision(4) : a
  for (const c of r.classes) L.push([`Klasse ${c.name}`, { ...c, current: amps(c.current), color: undefined }])
  for (const [n, a] of Object.entries(r.netCurrent ?? {})) L.push([`Strom in ${plain(n)}`, amps(a)])
  for (const [n, x] of Object.entries(b.netVolts ?? {})) L.push([`Spannung an ${plain(n)}`, [x.min, x.nom, x.max]])
  return items(L)
}
function print(b: Board): Items {
  const by = new Map<string, string[]>(), put = (k: string, v: unknown) => { const l = by.get(k); if (l) l.push(canon(v)); else by.set(k, [canon(v)]) }
  for (const g of b.graphics) put(`Zeichnung ${g.layer}`, g.shape)
  for (const t of b.texts) put(`Text „${t.text.replace(/\s+/g, ' ').slice(0, 24)}“`, { ...t, glyphs: undefined, locked: undefined })
  for (const [k, f] of parts(b)) put(k, [f.graphics.map(g => [g.layer, g.shape]), f.texts.map(t => ({ ...t, glyphs: undefined, locked: undefined }))])
  return items([...by].map(([k, l]) => [k, l.sort()]))
}
const bom = (f: Footprint) => [f.value, f.props, f.dnp, f.excludeFromBom, f.excludeFromPos]

/** Prüfsummen des Teils der Platine, um den es im Schritt geht */
export function digest(b: Board, step: ApprovalStep): Record<string, Items> {
  switch (step) {
    case 'spec': return { 'Platine': plate(b), 'Regeln': rules(b) }
    case 'schematic': return schematic(b)
    case 'placement': return { 'Platine': items([['Umriss und Ausschnitte', b.outline]]), 'Bauteile': place(b) }
    case 'routing': return { 'Netze': copper(b), 'Sperrbereiche': items([['Sperrbereiche', (b.pourCutouts ?? []).map(c => canon(c)).sort()]]) }
    case 'fab': return { 'Platine': plate(b), 'Kupfer': copper(b), 'Bauteile': placeFab(b), 'Stückliste': items(parts(b).map(([k, f]) => [k, bom(f)])), 'Druck': print(b),
      'Ausführung': items([['Lack und Oberfläche', b.look ?? {}], ['Lötstopp-Aufweitung', b.maskExpansion ?? null], ['Drehung in der Bestückungsliste', [b.cplRot ?? {}, b.cplZero ?? {}]]]) }
  }
}

/** Freigaben aus dem Projekt; Unlesbares fällt weg (dann gilt der Schritt als nicht freigegeben) */
export function approvalsOf(b: Pick<Board, 'approvals'>): Approvals {
  const raw = b.approvals as unknown, out: Approvals = {}
  if (!raw || typeof raw !== 'object') return out
  for (const { id } of APPROVAL_STEPS) {
    const a = (raw as Record<string, unknown>)[id] as Approval | undefined
    if (!a || typeof a !== 'object' || !Number.isFinite(a.at) || !a.parts || typeof a.parts !== 'object') continue
    if (Object.values(a.parts).every(s => s && typeof s === 'object' && Object.values(s).every(x => typeof x === 'string'))) out[id] = a
  }
  return out
}

/** Was für diesen Schritt noch fehlt, um ihn überhaupt freigeben zu können */
export function notReady(b: Board, step: ApprovalStep): string | undefined {
  const some = b.footprints.some(f => f.pads.length)
  if ((step === 'spec' || step === 'placement' || step === 'fab') && !b.outline.length) return 'Die Platine hat noch keinen Umriss.'
  if (step === 'schematic' && !b.schematic?.symbols.length && !some) return 'Der Schaltplan ist noch leer.'
  if (step === 'placement' && !some) return 'Es liegt noch kein Bauteil auf der Platine.'
  if ((step === 'routing' || step === 'fab') && !b.tracks.length && !b.zones.length) return 'Es ist noch nichts verlegt.'
  return undefined
}
export const approve = (b: Board, step: ApprovalStep, at = Date.now()): Board => ({ ...b, approvals: { ...approvalsOf(b), [step]: { at, parts: digest(b, step) } } })
export function revoke(b: Board, step: ApprovalStep): Board {
  const next = { ...approvalsOf(b) }; delete next[step]
  const { approvals: _, ...rest } = b
  return Object.keys(next).length ? { ...rest, approvals: next } : rest
}

export interface Change { section: string; name: string; how: 'neu' | 'geändert' | 'entfernt' }
export interface ApprovalState { step: ApprovalStep; label: string; about: string; state: 'none' | 'ok' | 'changed'; at?: number; changes: Change[]; /** Grund, warum es noch nichts freizugeben gibt */ missing?: string }

export function approvalState(b: Board, step: ApprovalStep): ApprovalState {
  const s = APPROVAL_STEPS.find(x => x.id === step)!, a = approvalsOf(b)[step], base = { step, label: s.label, about: s.about }
  if (!a) { const missing = notReady(b, step); return { ...base, state: 'none', changes: [], ...(missing ? { missing } : {}) } }
  const now = digest(b, step), changes: Change[] = [], has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k)
  for (const sec of new Set([...Object.keys(a.parts), ...Object.keys(now)])) {
    const o = a.parts[sec] ?? {}, n = now[sec] ?? {}
    for (const k of Object.keys(n)) if (!has(o, k)) changes.push({ section: sec, name: k, how: 'neu' }); else if (o[k] !== n[k]) changes.push({ section: sec, name: k, how: 'geändert' })
    for (const k of Object.keys(o)) if (!has(n, k)) changes.push({ section: sec, name: k, how: 'entfernt' })
  }
  return { ...base, state: changes.length ? 'changed' : 'ok', at: a.at, changes }
}
export const approvalStates = (b: Board): ApprovalState[] => APPROVAL_STEPS.map(s => approvalState(b, s.id))

/** Änderungen in Worten, je Abschnitt eine Zeile: „Bauteile: R5, R7 geändert, C3 neu" */
export function changeText(l: readonly Change[], max = 5): string[] {
  const natural = (a: string, b: string) => a.localeCompare(b, 'de', { numeric: true })
  return [...new Set(l.map(c => c.section))].map(sec => sec + ': ' + (['geändert', 'neu', 'entfernt'] as const).flatMap(how => {
    const n = l.filter(c => c.section === sec && c.how === how).map(c => c.name).sort(natural)
    return n.length ? [n.slice(0, max).join(', ') + (n.length > max ? ` und ${n.length - max} weitere` : '') + ' ' + how] : []
  }).join('; '))
}
/** Für die Bestellung: Schritte ohne gültige Freigabe. Sie sperren nichts, sie werden nur genannt. */
export const approvalGaps = (b: Board): ApprovalState[] => approvalStates(b).filter(s => s.state !== 'ok')
/** Ort, an dem ein Schritt bearbeitet wird */
export const APPROVAL_TAB: Record<ApprovalStep, 'layout' | 'schematic' | 'bom'> = { spec: 'layout', schematic: 'schematic', placement: 'layout', routing: 'layout', fab: 'bom' }
