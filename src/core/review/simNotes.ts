// Befunde der Schaltungssimulation für das Gesamturteil. Dieselbe Regel wie bei „Strom & Wärme" (current/measured.ts): Was die Simulation findet, bleibt am
// Projekt, bis mit denselben Angaben neu gerechnet ist; ändert sich die Schaltung am Teil, heißt es „nicht neu gerechnet", nie still erledigt.
import { isPin, type Board, type Footprint } from '../model'
import { netLeaf } from '../netNames'
import { netCurrents } from '../current/ampacity'
import { mpnOf } from '../export/jlc'
import { statedVolts } from '../parts/resolve'
import type { Marks } from '../quality/settled'
import type { BenchFinding } from './findings'

/** Angaben einer Rechnung: Spannung je Quelle (V), Last je Netz (A oder Ω), geschlossene Schalter, Regler der Potis, Umgebung, ob Bausteine ihren Strom ziehen und ob mit Volllast */
export interface SimGiven { volts: Record<string, number>; amps: Record<string, number>; ohms: Record<string, number>; closed: string[]; pots: Record<string, number>; ambient?: number; ics: boolean; max: boolean; /** Innenwiderstand je Quelle (Ω) */ series: Record<string, number>; /** alles Übrige, was die Rechnung bekam, in fester Schreibweise: muss gleich sein */ more: string }
export interface SimNote { ref: string; id: string; text: string; level: 'error' | 'warn'; /** Kennung der Schaltung am Teil */ key: string; given: SimGiven }
export interface SimRun { found: SimNote[]; /** alle Teile, die in der Rechnung vorkamen */ parts: string[]; given: SimGiven; /** weicht von den Vorgaben des Projekts ab: nur ein Versuch */ trial?: string }

/** Wert des Teils, seine Netze und was dort noch hängt */
export function circuitKey(b: Board, f: Footprint): string {
  const own = [...new Set(f.pads.filter(p => p.net > 0 && isPin(p)).map(p => p.net))].sort((a, z) => a - z), name = (g: Footprint) => `${g.value}/${mpnOf(g.props ?? {})}`
  const at = (n: number) => { const l = b.footprints.filter(g => !g.dnp).flatMap(g => g.pads.filter(p => p.net === n && isPin(p)).map(p => `${g.ref}.${p.num}`)); return l.length > 40 ? '' : [...l, ...b.footprints.filter(g => !g.dnp && g.pads.some(p => p.net === n)).map(name)].sort().join() }
  const t = `${name(f)}|${own.map(n => `${netLeaf(b.nets[n])}:${at(n)}`).join('|')}`; let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${t.length}`
}
/** Was zählt: überschrittene und knappe Werte an einem Teil. Kupfer und Firmware prüft das Urteil selbst, und zwar vollständiger */
export const simNotes = (b: Board, l: readonly BenchFinding[], given: SimGiven): SimNote[] => l.flatMap((f): SimNote[] => {
  const g = f.refs?.length === 1 ? b.footprints.find(x => x.ref === f.refs![0]) : undefined
  return g && (f.state === 'error' || f.state === 'warn') && f.area !== 'Kupfer' && f.area !== 'Firmware' ? [{ ref: g.ref, id: f.id, text: `${f.title}${f.limit ? `, ${f.limit}` : ''}`, level: f.state, key: circuitKey(b, g), given }] : []
})
const de = (v: number) => String(+v.toFixed(3)).replace('.', ',')
/** Gleiche Angaben, gleicher Text: Felder sortiert, Leeres und 0 weggelassen */
const plain = (v: unknown): string => Array.isArray(v) ? `[${v.map(plain).filter(Boolean).sort().join()}]`.replace(/^\[\]$/, '') : v && typeof v === 'object' ? (t => t && `{${t}}`)(Object.entries(v).map(([k, x]) => [k, plain(x)]).filter(([, x]) => x).map(([k, x]) => `${k}:${x}`).sort().join()) : v === undefined || v === null || v === 0 || v === '' ? '' : String(v)
/** Angaben in einheitlicher Form; mehrere Lasten an einem Netz zählen zusammen */
export function givenOf(o: { volts?: Iterable<[string, number]>; loads?: readonly { net: string; amp?: number; ohm?: number }[]; closed?: readonly string[]; pots?: Record<string, number>; ambient?: number; ics?: boolean; max?: boolean; series?: Iterable<[string, number | undefined]>; more?: unknown }): SimGiven {
  const g: SimGiven = { volts: {}, amps: {}, ohms: {}, closed: [...new Set(o.closed ?? [])].sort(), pots: { ...o.pots }, ...(o.ambient !== undefined ? { ambient: o.ambient } : {}), ics: o.ics !== false, max: !!o.max, series: {}, more: plain(o.more) }
  for (const [n, v] of o.volts ?? []) if (Number.isFinite(v)) g.volts[netLeaf(n)] = v
  for (const [n, r] of o.series ?? []) if (r) g.series[netLeaf(n)] = r
  for (const l of o.loads ?? []) { const n = netLeaf(l.net); if (l.amp !== undefined) g.amps[n] = (g.amps[n] ?? 0) + l.amp; else if (l.ohm) g.ohms[n] = 1 / ((g.ohms[n] ? 1 / g.ohms[n] : 0) + 1 / l.ohm) }
  return g
}
/** Worin diese Angaben von den Vorgaben des Projekts abweichen; undefined: nirgends. Eine Last ohne eingetragenen Strom ist keine Abweichung */
export function offProject(b: Board, g: SimGiven): string | undefined {
  const volts = statedVolts(b), cur = netCurrents(b), at = (n: string) => b.nets.findIndex(x => x && netLeaf(x) === n), out: string[] = []
  for (const [n, v] of Object.entries(g.volts)) {
    const e = Object.entries(b.netVolts ?? {}).find(([k]) => netLeaf(k) === n)?.[1], i = at(n), u = e?.nom ?? (i > 0 ? volts(i) : undefined); if (u === undefined) continue
    const lo = Math.min(e?.min ?? u, u), hi = Math.max(e?.max ?? u, u), tol = 0.02 * Math.abs(u) + 1e-6; if (v < lo - tol || v > hi + tol) out.push(`${n} mit ${de(v)} V, im Projekt gelten ${de(u)} V`)
  }
  const load = (n: string, a: number) => { const c = cur.get(at(n))?.current; if (c && Math.abs(a - c) > 0.02 * c) out.push(`${n} mit ${de(a)} A, im Projekt gelten ${de(c)} A`) }
  for (const [n, a] of Object.entries(g.amps)) load(n, a)
  for (const [n, r] of Object.entries(g.ohms)) { const i = at(n), u = i > 0 ? volts(i) : undefined; if (u) load(n, Math.abs(u) / r) }
  return out.length ? out.join('; ') : undefined
}
/** Rechnet die neue Angabe mindestens so streng wie die alte? Was fehlt oder milder ist, sagt nichts über den alten Befund. Eine Quelle muss gleich sein, denn mehr Spannung ist nur für manche Befunde strenger */
function covers(g: SimGiven, old: SimGiven): boolean {
  const near = (a: number | undefined, z: number) => a !== undefined && Math.abs(a - z) <= 0.02 * Math.abs(z) + 1e-6
  return Object.entries(old.volts).every(([n, v]) => near(g.volts[n], v)) && Object.entries(old.amps).every(([n, a]) => (g.amps[n] ?? 0) >= a * 0.999) && Object.entries(old.ohms).every(([n, r]) => (g.ohms[n] ?? Infinity) <= r * 1.001)
    && Object.entries(g.series).every(([n, r]) => r <= (old.series[n] ?? 0) * 1.001) && g.more === old.more && g.closed.join() === old.closed.join() && Object.entries(old.pots).every(([n, v]) => near(g.pots[n], v)) && Object.keys(g.pots).length === Object.keys(old.pots).length && (old.ambient === undefined || g.ambient === undefined || g.ambient >= old.ambient) && (g.ics || !old.ics) && (g.max || !old.max)
}
/** Ist der alte Befund mit dieser Rechnung erledigt? Sind seine Werte im Projekt überholt, zählt eine Rechnung, die an denselben Netzen die heutigen nimmt */
const settles = (b: Board, r: SimRun, n: SimNote): boolean => {
  if (!r.parts.includes(n.ref)) return false; if (covers(r.given, n.given)) return true
  if (!offProject(b, n.given)) return false
  const now = { ...n.given, volts: { ...n.given.volts }, amps: { ...n.given.amps }, ohms: { ...n.given.ohms } }
  // Nur die überholten Angaben dürfen anders sein, und sie müssen in der neuen Rechnung stehen
  for (const k of ['volts', 'amps', 'ohms'] as const) for (const [net, v] of Object.entries(n.given[k])) if (offProject(b, givenOf(k === 'volts' ? { volts: [[net, v]] } : { loads: [{ net, [k === 'amps' ? 'amp' : 'ohm']: v }] }))) { const at = k === 'volts' ? r.given.volts[net] : r.given.amps[net] ?? r.given.ohms[net]; if (at === undefined) return false; delete now[k][net] }
  return covers(r.given, now)
}
/** Alte Befunde bleiben, bis das Teil mit gleichen oder strengeren Angaben neu gerechnet ist */
export function mergeSim(b: Board, old: readonly SimNote[] | undefined, r: SimRun): SimNote[] | undefined {
  if (r.trial) return old?.length ? [...old] : undefined
  const rest = (old ?? []).filter(n => !settles(b, r, n)), l = [...rest, ...r.found.filter(x => !rest.some(n => n.id === x.id))].slice(-120); return l.length ? l : undefined
}
/** Hinweis für die Antwort der Rechnung: was davon nicht ins Gesamturteil geht oder dort stehen bleibt */
export function trialNote(b: Board, old: readonly SimNote[] | undefined, r: SimRun): string | undefined {
  if (r.trial) return `Versuch, nicht ins Gesamturteil übernommen: ${r.trial}. Gilt der Wert im Betrieb, mit set_net_voltage oder set_net_rules eintragen und neu rechnen.`
  const kept = (old ?? []).filter(n => r.parts.includes(n.ref) && !settles(b, r, n)); if (!kept.length) return undefined
  const was = (g: SimGiven) => [...Object.entries(g.volts).map(([n, v]) => `${n} ${de(v)} V`), ...Object.entries(g.series).map(([n, r]) => `Innenwiderstand ${n} ${de(r)} Ω`), ...Object.entries(g.amps).map(([n, a]) => `Last ${n} ${de(a)} A`), ...Object.entries(g.ohms).map(([n, o]) => `Last ${n} ${de(o)} Ω`), ...g.closed.map(c => `${c} geschlossen`), ...(g.max ? ['Volllast'] : [])].join(', ')
  return `Versuch mit anderen oder milderen Angaben: Im Gesamturteil bleibt ${some(kept.map(n => n.text), 2)}, gerechnet mit ${was(kept[0].given) || 'den Spannungen nach Netznamen'}. Erledigt ist das erst mit gleichen oder strengeren Angaben; gilt ein kleinerer Strom, ihn mit set_net_rules eintragen und neu rechnen.`
}
const some = (l: string[], n = 4) => l.slice(0, n).join('; ') + (l.length > n ? ` und ${l.length - n} weitere` : '')
/** told: Zeilen, die das Urteil ohnehin nennt. Steht das Teil dort schon mit derselben Sache, kommt es nicht noch einmal */
export function simState(b: Board, notes: readonly SimNote[] | undefined, told: readonly string[] = []): { risks: { key: string; text: string; marks: Marks; single?: true }[]; confirm: string[] } {
  const risks: { key: string; text: string; marks: Marks; single?: true }[] = [], tight: string[] = [], stale: SimNote[] = []
  const KIND: [RegExp, RegExp][] = [[/^heat:/, /heiß|°C|Wärme|Verlust|Nennleistung|überlastet/i], [/Strom|strom/, /[Ss]trom|\d A\b/], [/pannung/, /pannung|\d V\b/]]
  const said = (n: SimNote) => { const re = KIND.find(([k]) => k.test(`${n.id} ${n.text}`))?.[1]; return !!re && told.some(t => new RegExp(`(?<![A-Za-z0-9])${n.ref}(?![A-Za-z0-9])`).test(t) && re.test(t)) }
  for (const n of notes ?? []) {
    const f = b.footprints.find(g => g.ref === n.ref && !g.dnp); if (!f) continue
    // Schaltung am Teil geändert, oder im Projekt gelten heute andere Spannungen und Ströme
    if (circuitKey(b, f) !== n.key || offProject(b, n.given)) { if (n.level === 'error') stale.push(n); continue }
    if (said(n)) continue
    if (n.level === 'warn') { tight.push(n.text); continue }
    risks.push({ key: `Simulation: ${n.id}`, single: true, text: `Simulation: ${n.text}`, marks: { [n.ref]: 1 } })
  }
  if (stale.length) risks.push({ key: 'Simulation nach der Änderung nicht neu gerechnet', single: true, text: `Simulation nach der Änderung nicht neu gerechnet: Vorher ${some(stale.map(n => n.text))}`, marks: Object.fromEntries(stale.map(n => [n.ref, 1])) })
  return { risks, confirm: tight.length ? [`Simulation, knappe Werte ansehen: ${some(tight, 5)}`] : [] }
}
const okGiven = (g: unknown): g is SimGiven => { const o = (g ?? {}) as SimGiven, num = (x: unknown) => !!x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).every(v => typeof v === 'number' && Number.isFinite(v)); return num(o.volts) && num(o.amps) && num(o.ohms) && num(o.pots) && num(o.series) && typeof o.more === 'string' && Array.isArray(o.closed) && o.closed.every(x => typeof x === 'string') && typeof o.ics === 'boolean' && typeof o.max === 'boolean' && (o.ambient === undefined || Number.isFinite(o.ambient)) }
/** Aus einem geladenen Projekt: Unlesbares fällt weg */
export const sanitizeSim = (raw: unknown): SimNote[] => { const s = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 600; return (Array.isArray(raw) ? raw as SimNote[] : []).filter(n => n && s(n.ref) && s(n.id) && s(n.text) && s(n.key) && (n.level === 'error' || n.level === 'warn') && okGiven(n.given)).slice(0, 120) }
