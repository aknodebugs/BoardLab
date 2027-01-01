// Funde und Urteile gehören zur Prüfung, nicht zum Stand der Platine: Tritt ein anderer Stand derselben Platine an ihre Stelle (Zwischenstand, Rückgängig,
// neu geöffnete Datei, Abgleich mit EasyEDA), kommen sie mit. Was dort anders liegt, erkennt der Fingerabdruck und heißt dann „Stelle geändert".
import type { Board } from '../model'
import { inverse, renameMentions, type RefMap } from '../schematic/refs'
import { isBad, joinVersions, sanitizeJudged, versionsOf, type Judged } from './guided'

type List = readonly Judged[] | undefined
/** to mit den Urteilen aus from. Je Kennung kommen alle Fassungen zusammen, die jüngste zuerst; welche am Stand von to gilt, entscheidet ihr Abdruck
 *  (guided.ts, currentJudged). Kommt nichts dazu, ist es dieselbe Platine */
export function carryJudged(from: List, to: Board): Board {
  if (!from?.length || from === to.judged) return to
  const out = new Map((to.judged ?? []).map(j => [j.id, j])); let changed = false
  for (const j of from) {
    const had = out.get(j.id); if (had === j) continue
    const seen = new Set<string>(), all = [...versionsOf(j), ...(had ? versionsOf(had) : [])].filter(v => { const k = JSON.stringify(v), first = !seen.has(k); seen.add(k); return first })
    const next = joinVersions(all.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); if (had && JSON.stringify(next) === JSON.stringify(had)) continue
    out.set(j.id, next); changed = true
  }
  return changed ? { ...to, judged: [...out.values()] } : to
}
/** Ein Schritt zurück oder vor im Fenster. named: Umbenennung, die dabei zurückgenommen (back) oder wiederholt wird */
export function stepTo(from: Board, to: Board, named?: RefMap, back = false): Board {
  const judged = named && from.judged ? renameMentions({ ...to, judged: from.judged }, back ? inverse(named) : named).judged : from.judged
  return withFormer(carryJudged(judged, to), from.former)
}

// ---------------------------------------------------------------- Dasselbe Projekt?
/** Woran ein Projekt wiederzuerkennen ist: seine Namen, die Kennung aus den gemerkten Angaben, seine Teile beim Öffnen und zuletzt */
interface Mark { names: string[]; g?: string; first: string[]; last: string[] }
const partsOf = (b: Board): string[] => [...new Set(b.footprints.filter(f => f.ref).map(f => `${f.ref}|${f.lib}|${f.value}`))]
const overlap = (a: readonly string[], b: readonly string[], all: boolean): boolean => { const p = new Set(a), q = new Set(b), n = (all ? Math.max : Math.min)(p.size, q.size); return n > 0 && [...p].filter(x => q.has(x)).length >= n * 0.8 }
const byName = (t: Mark, b: Board) => t.names.includes(b.name) || !!t.g && t.g === b.inputs?.g
/** Gleicher Name oder gleiche Kennung reicht, auch wenn fast alles geändert ist; unter neuem Namen müssen die Teile samt Werten passen */
const sameProject = (t: Mark, b: Board): boolean => byName(t, b) || [t.last, t.first].some(l => overlap(l, partsOf(b), true))
const union = (...l: (readonly string[] | undefined)[]) => [...new Set(l.flatMap(x => x ?? []))]

// ---------------------------------------------------------------- Funde einer früheren Fassung
/** Urteile eines Projekts, das unter demselben Dateinamen lag. done: Funde (Kennung und Abdruck), die übernommen oder verworfen sind */
export interface Former extends Mark { judged: Judged[]; done?: string[] }
const faultKeys = (l: List): string[] => (l ?? []).flatMap(versionsOf).filter(isBad).map(v => `${v.id}|${v.print}`)
const joinLists = (a: List, b: List): Judged[] => carryJudged(a, { judged: b } as Board).judged ?? []
function joinFormer(...lists: (readonly Former[] | undefined)[]): Former[] {
  const out: Former[] = []
  for (const f of lists.flatMap(l => l ?? [])) {
    const i = out.findIndex(x => x.names.some(n => f.names.includes(n)) || !!x.g && x.g === f.g); if (i < 0) { out.push(f); continue }
    const x = out[i]; out[i] = { ...x, names: union(x.names, f.names), judged: joinLists(f.judged, x.judged), ...(x.done || f.done ? { done: union(x.done, f.done) } : {}) }
  }
  return out
}
/** b mit weiteren Funden früherer Fassungen. Gehört eine davon doch zu diesem Projekt, kommen ihre Funde zurück zur Prüfung */
function withFormer(b: Board, ...more: (readonly Former[] | undefined)[]): Board {
  if (!more.some(l => l?.length)) return b
  const all = joinFormer(b.former, ...more), mine = all.filter(f => byName(f, b)), rest = all.filter(f => !mine.includes(f)); let r = b
  for (const f of mine) r = carryJudged(f.judged, r)
  if (JSON.stringify(rest) === JSON.stringify(b.former ?? [])) return r
  const { former: _f, ...own } = r; return rest.length ? { ...own, former: rest } : own
}
/** Noch nicht entschiedene Funde je früherer Fassung */
export function formerOpen(b: Board): { f: Former; open: Judged[] }[] {
  if (!b.former?.length) return []
  const here = new Set(faultKeys(b.judged)); return b.former.flatMap(f => { const done = new Set(f.done), open = f.judged.filter(j => faultKeys([j]).some(k => !done.has(k) && !here.has(k))); return open.length ? [{ f, open }] : [] })
}
const placeOfFind = (j: Judged) => versionsOf(j).find(isBad)?.lines?.find(l => l.state === 'Fehler' || l.state === 'Risiko')?.place ?? j.id
/** Die Funde zum Ansehen, je einer eine Zeile */
export const formerLines = (b: Board): string[] => formerOpen(b).flatMap(({ f, open }) => open.map(j => { const bad = versionsOf(j).find(isBad)!; return `${f.names.at(-1)}, ${placeOfFind(j)}, ${bad.verdict}${isBad(j) ? '' : ' (dort zuletzt erledigt)'}: ${bad.reason}` }))
export const FORMER = 'Funde einer früheren Fassung dieser Datei'
/** Offener Punkt der Schlussprüfung */
export function formerPoint(b: Board): string | undefined {
  const l = formerOpen(b), all = l.flatMap(x => x.open); if (!all.length) return undefined
  const places = all.map(placeOfFind); return `${FORMER} nicht übernommen: ${all.length} aus „${l.map(x => x.f.names.at(-1)).join('", „')}" (${places.slice(0, 6).join(', ')}${places.length > 6 ? ` und ${places.length - 6} weitere` : ''}). Ansehen, dann übernehmen oder, wenn es ein anderes Projekt ist, verwerfen`
}
/** Entscheiden: übernehmen trägt die Funde hier ein (was nicht passt, heißt „Stelle geändert"), verwerfen lässt sie fallen. Beides fragt zu denselben Funden nicht wieder */
export function settleFormer(b: Board, take: boolean): Board {
  let r = b; if (take) for (const { open } of formerOpen(b)) r = carryJudged(open, r)
  return b.former?.length ? { ...r, former: b.former.map(f => ({ ...f, done: union(f.done, faultKeys(f.judged)) })) } : b
}
export function sanitizeFormer(raw: unknown): Former[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const strs = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map(x => x.slice(0, 2000)) : []
  const out = raw.flatMap((x): Former[] => { const o = (x ?? {}) as Partial<Former>, judged = sanitizeJudged(o.judged), names = strs(o.names), done = strs(o.done); return judged && names.length ? [{ names, ...(typeof o.g === 'string' ? { g: o.g.slice(0, 80) } : {}), first: strs(o.first), last: strs(o.last), judged, ...(done.length ? { done } : {}) }] : [] })
  return out.length ? out : undefined
}

// ---------------------------------------------------------------- Spur
/** Alles zur Prüfung eines Projekts, solange das Programm läuft */
export interface Trace extends Mark { judged: Judged[]; former?: Former[] }
/** had: Spur desselben Projekts bis hierher; es darf inzwischen anders heißen */
export const traceOf = (had: Trace | undefined, b: Board): Trace => { const last = partsOf(b), g = b.inputs?.g ?? had?.g, former = b.former ?? had?.former; return { judged: b.judged ?? had?.judged ?? [], names: union(had?.names.filter(n => n !== b.name), [b.name]), ...(g ? { g } : {}), first: had?.first ?? last, last, ...(former?.length ? { former } : {}) } }
export const joinTraces = (a: Trace, b: Trace): Trace => { const former = joinFormer(b.former, a.former); return { ...b, names: union(a.names, b.names), first: a.first, judged: joinLists(a.judged, b.judged), ...(former.length ? { former } : {}) } }
export const ofProject = sameProject
/** b mit allem aus der Spur: im selben Projekt die Urteile, sonst bleiben ihre Funde als offener Punkt stehen */
export function inherit(t: Trace, b: Board, same = sameProject(t, b)): Board {
  const { judged, former, ...mark } = t; return withFormer(same ? carryJudged(judged, b) : b, former, !same && faultKeys(judged).length ? [{ ...mark, judged }] : [])
}
/** Urteile je Datei, solange das Programm läuft: Wer dieselbe Datei neu öffnet oder unter anderem Namen gespeichert hat, findet sie wieder */
export class JudgeTrail {
  private readonly by = new Map<string, Trace>()
  /** Die Spur des offenen Projekts: Sie geht weiter, auch wenn es umbenannt wird */
  private line?: Trace
  /** Zuletzt gesehener Stand je Projekt: Sicherungen und aufgehobene Fassungen tragen keinen Dateinamen */
  private seen: Trace[] = []
  /** Eine Datei aus EasyEDA kann mehrere Platinen enthalten: Dann zählt auch der Name */
  private key(path: string, b: Board) { return `${path.replace(/\\/g, '/').toLowerCase()}|${/\.boardlab$/i.test(path) ? '' : b.name}` }
  keep(path: string | null | undefined, b: Board | null | undefined) {
    if (!b) return
    if (path) { const k = this.key(path, b), had = this.by.get(k), t = traceOf(had && (had === this.line || sameProject(had, b)) ? had : undefined, b); this.by.set(k, t); this.line = t }
    if (b.judged?.length) { const had = this.seen.find(t => this.near(t, b)); this.seen = [...this.seen.filter(t => t !== had).slice(1 - SEEN), traceOf(had, b)] }
  }
  take(path: string | null | undefined, b: Board): Board {
    const k = path && this.key(path, b), t = k ? this.by.get(k) : undefined; if (!k || !t) return b
    const same = sameProject(t, b), r = inherit(t, b, same); this.by.set(k, this.line = traceOf(same ? t : undefined, r)); return r
  }
  private near(t: Trace, b: Board) { return !!t.g && t.g === b.inputs?.g || t.names.includes(b.name) && overlap(t.last.map(kind), partsOf(b).map(kind), false) }
  /** Sicherung oder aufgehobene Fassung zurückgeholt: Ohne Dateinamen entscheidet der Name des Projekts */
  recover(b: Board): Board { return this.seen.filter(t => byName(t, b)).reduce((r, t) => inherit(t, r, true), b) }
}
const SEEN = 50, kind = (x: string) => x.split('|').slice(0, 2).join('|')
