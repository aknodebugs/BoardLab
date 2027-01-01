// Befunde der Schaltungssimulation für das Gesamturteil. Dieselbe Regel wie bei „Strom & Wärme" (current/measured.ts): Was die Simulation findet, bleibt am
// Projekt, bis mit denselben Angaben neu gerechnet ist; ändert sich die Schaltung am Teil, heißt es „nicht neu gerechnet", nie still erledigt.
import { isPin, type Board, type Footprint } from '../model'
import { netLeaf } from '../netNames'
import { mpnOf } from '../export/jlc'
import type { Marks } from '../quality/settled'
import type { BenchFinding } from './findings'

export interface SimNote { ref: string; id: string; text: string; level: 'error' | 'warn'; /** Kennung der Schaltung am Teil */ key: string; /** Angaben, mit denen gerechnet wurde (Quellen, Lasten, Schalter) */ given: string[] }
export interface SimRun { found: SimNote[]; /** alle Teile, die in der Rechnung vorkamen */ parts: string[]; given: string[]; /** weicht von den Vorgaben des Projekts ab: nur ein Versuch */ trial?: string }

/** Wert des Teils, seine Netze und was dort noch hängt */
export function circuitKey(b: Board, f: Footprint): string {
  const own = [...new Set(f.pads.filter(p => p.net > 0 && isPin(p)).map(p => p.net))].sort((a, z) => a - z), name = (g: Footprint) => `${g.value}/${mpnOf(g.props ?? {})}`
  const at = (n: number) => { const l = b.footprints.filter(g => !g.dnp).flatMap(g => g.pads.filter(p => p.net === n && isPin(p)).map(p => `${g.ref}.${p.num}`)); return l.length > 40 ? '' : [...l, ...b.footprints.filter(g => !g.dnp && g.pads.some(p => p.net === n)).map(name)].sort().join() }
  const t = `${name(f)}|${own.map(n => `${netLeaf(b.nets[n])}:${at(n)}`).join('|')}`; let h = 0x811c9dc5; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193)
  return `${(h >>> 0).toString(36)}.${t.length}`
}
/** Was zählt: überschrittene und knappe Werte an einem Teil. Kupfer und Firmware prüft das Urteil selbst, und zwar vollständiger */
export const simNotes = (b: Board, l: readonly BenchFinding[], given: string[]): SimNote[] => l.flatMap((f): SimNote[] => {
  const g = f.refs?.length === 1 ? b.footprints.find(x => x.ref === f.refs![0]) : undefined
  return g && (f.state === 'error' || f.state === 'warn') && f.area !== 'Kupfer' && f.area !== 'Firmware' ? [{ ref: g.ref, id: f.id, text: `${f.title}${f.limit ? `, ${f.limit}` : ''}`, level: f.state, key: circuitKey(b, g), given }] : []
})
/** Alte Befunde bleiben, bis das Teil mit mindestens denselben Angaben neu gerechnet ist: Ohne die Last ist es nur deshalb unauffällig */
export function mergeSim(old: readonly SimNote[] | undefined, r: SimRun): SimNote[] | undefined {
  if (r.trial) return old?.length ? [...old] : undefined
  const done = new Set(r.parts), rest = (old ?? []).filter(n => !(done.has(n.ref) && n.given.every(g => r.given.includes(g))) && !r.found.some(x => x.id === n.id)), l = [...rest, ...r.found].slice(-120); return l.length ? l : undefined
}
/** Angaben einer Rechnung: Netze der Quellen und Lasten, geschlossene Schalter und ob Bausteine ihren üblichen Strom ziehen */
export const givenOf = (o: { sources?: string[]; loads?: string[]; closed?: string[]; auto?: boolean; ics?: boolean; max?: boolean }): string[] => [...(o.sources ?? []).map(n => `Quelle ${netLeaf(n)}`), ...(o.loads ?? []).map(n => `Last ${netLeaf(n)}`), ...(o.closed ?? []).map(r => `zu ${r}`), ...(o.auto === false ? [] : ['Quellen nach Namen']), ...(o.ics === false ? [] : ['Bausteine']), ...(o.max ? ['Volllast'] : [])].sort()
const some = (l: string[], n = 4) => l.slice(0, n).join('; ') + (l.length > n ? ` und ${l.length - n} weitere` : '')
/** told: Zeilen, die das Urteil ohnehin nennt. Steht das Teil dort schon mit derselben Sache, kommt es nicht noch einmal */
export function simState(b: Board, notes: readonly SimNote[] | undefined, told: readonly string[] = []): { risks: { key: string; text: string; marks: Marks; single?: true }[]; confirm: string[] } {
  const risks: { key: string; text: string; marks: Marks; single?: true }[] = [], tight: string[] = [], stale: SimNote[] = []
  const KIND: [RegExp, RegExp][] = [[/^heat:/, /heiß|°C|Wärme|Verlust|Nennleistung|überlastet/i], [/Strom|strom/, /[Ss]trom|\d A\b/], [/pannung/, /pannung|\d V\b/]]
  const said = (n: SimNote) => { const re = KIND.find(([k]) => k.test(`${n.id} ${n.text}`))?.[1]; return !!re && told.some(t => new RegExp(`(?<![A-Za-z0-9])${n.ref}(?![A-Za-z0-9])`).test(t) && re.test(t)) }
  for (const n of notes ?? []) {
    const f = b.footprints.find(g => g.ref === n.ref && !g.dnp); if (!f) continue
    if (circuitKey(b, f) !== n.key) { if (n.level === 'error') stale.push(n); continue }
    if (said(n)) continue
    if (n.level === 'warn') { tight.push(n.text); continue }
    risks.push({ key: `Simulation: ${n.id}`, single: true, text: `Simulation: ${n.text}`, marks: { [n.ref]: 1 } })
  }
  if (stale.length) risks.push({ key: 'Simulation nach der Änderung nicht neu gerechnet', single: true, text: `Simulation nach der Änderung nicht neu gerechnet: Vorher ${some(stale.map(n => n.text))}`, marks: Object.fromEntries(stale.map(n => [n.ref, 1])) })
  return { risks, confirm: tight.length ? [`Simulation, knappe Werte ansehen: ${some(tight, 5)}`] : [] }
}
/** Aus einem geladenen Projekt: Unlesbares fällt weg */
export const sanitizeSim = (raw: unknown): SimNote[] => { const s = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 600; return (Array.isArray(raw) ? raw as SimNote[] : []).filter(n => n && s(n.ref) && s(n.id) && s(n.text) && s(n.key) && (n.level === 'error' || n.level === 'warn') && Array.isArray(n.given) && n.given.every(s)).slice(0, 120) }
