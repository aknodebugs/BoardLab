// Funde und Urteile gehören zur Prüfung, nicht zum Stand der Platine: Tritt ein anderer Stand derselben Platine an ihre Stelle (Zwischenstand, Rückgängig,
// neu geöffnete Datei, Abgleich mit EasyEDA), kommen sie mit. Was dort anders liegt, erkennt der Fingerabdruck und heißt dann „Stelle geändert".
import type { Board } from '../model'
import { inverse, renameMentions, type RefMap } from '../schematic/refs'
import { joinVersions, versionsOf, type Judged } from './guided'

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
  return carryJudged(judged, to)
}
/** Die Teile einer Platine, um zwei Fassungen desselben Projekts zu erkennen */
const partsOf = (b: Board): string[] => [...new Set(b.footprints.filter(f => f.ref).map(f => `${f.ref}|${f.lib}|${f.value}`))]
/** Gleicher Name und weitgehend dieselben Teile; bei anderem Namen müssen auch die Werte und der Umfang passen */
function alike(name: string, a: readonly string[], b: Board): boolean {
  const same = name === b.name, cut = (l: readonly string[]) => new Set(same ? l.map(x => x.split('|').slice(0, 2).join('|')) : l), p = cut(a), q = cut(partsOf(b)), n = same ? Math.min(p.size, q.size) : Math.max(p.size, q.size)
  return n > 0 && [...p].filter(x => q.has(x)).length >= n * 0.8
}
/** Urteile zu einer Platine und woran sie wiederzuerkennen ist: ihre Teile beim Öffnen und zuletzt */
export interface Trace { judged: Judged[]; name: string; first: string[]; last: string[] }
export const traceOf = (had: Trace | undefined, b: Board): Trace => { const last = partsOf(b); return { judged: b.judged ?? had?.judged ?? [], name: b.name, first: had?.first ?? last, last } }
/** Gehört die Spur zu dieser Platine? Unter demselben Dateinamen kann inzwischen ein anderes Projekt liegen */
export const sameTrace = (t: Trace, b: Board): boolean => alike(t.name, t.last, b) || alike(t.name, t.first, b)
/** Urteile je Datei, solange das Programm läuft: Wer dieselbe Datei neu öffnet oder unter anderem Namen gespeichert hat, findet sie wieder */
export class JudgeTrail {
  private readonly by = new Map<string, Trace>()
  /** Zuletzt gesehener Stand je Projekt: Sicherungen und aufgehobene Fassungen tragen keinen Dateinamen */
  private seen: Trace[] = []
  /** Eine Datei aus EasyEDA kann mehrere Platinen enthalten: Dann zählt auch der Name */
  private key(path: string, b: Board) { return `${path.replace(/\\/g, '/').toLowerCase()}|${/\.boardlab$/i.test(path) ? '' : b.name}` }
  keep(path: string | null | undefined, b: Board | null | undefined) {
    if (!b) return
    // Auch ohne Urteil merken, wie die Datei beim Öffnen aussah: Danach kann fast jedes Teil getauscht werden
    if (path) { const k = this.key(path, b), had = this.by.get(k); this.by.set(k, traceOf(had && sameTrace(had, b) ? had : undefined, b)) }
    if (b.judged?.length) { const had = this.seen.find(t => sameTrace(t, b)); this.seen = [...this.seen.filter(t => t !== had).slice(-9), traceOf(had, b)] }
  }
  take(path: string | null | undefined, b: Board): Board { const t = path ? this.by.get(this.key(path, b)) : undefined; return t && sameTrace(t, b) ? carryJudged(t.judged, b) : b }
  /** Sicherung oder aufgehobene Fassung zurückgeholt */
  recover(b: Board): Board { const x = this.seen.find(t => t.name === b.name && sameTrace(t, b)); return x ? carryJudged(x.judged, b) : b }
}
