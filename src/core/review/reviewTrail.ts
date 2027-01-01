// Funde und Urteile gehören zur Prüfung, nicht zum Stand der Platine: Tritt ein anderer Stand derselben Platine an ihre Stelle (Zwischenstand, Rückgängig,
// neu geöffnete Datei, Abgleich mit EasyEDA), kommen sie mit. Was dort anders liegt, erkennt der Fingerabdruck und heißt dann „Stelle geändert".
import type { Board } from '../model'
import { inverse, renameMentions, type RefMap } from '../schematic/refs'
import { findFresh, FOUND, type Judged } from './guided'

type List = readonly Judged[] | undefined
/** to mit den Urteilen aus from. Je Kennung gilt das jüngere, gelöscht wird keines. Kommt nichts dazu, ist es dieselbe Platine */
export function carryJudged(from: List, to: Board): Board {
  if (!from?.length || from === to.judged) return to
  const out = new Map((to.judged ?? []).map(j => [j.id, j])); let changed = false
  for (const j of from) {
    const had = out.get(j.id); if (had === j || had && (had.date > j.date || JSON.stringify(had) === JSON.stringify(j))) continue
    // Derselbe Fund unter den Bezeichnern dieses Stands: Nach einer Umnummerierung trifft nur dieser Name die Stelle
    if (had && j.id.startsWith(FOUND) && had.verdict === j.verdict && !findFresh(to, j) && findFresh(to, had)) { const twice = j.lines?.[0]?.twice; if (!twice || had.lines?.[0]?.twice) continue; out.set(j.id, { ...had, lines: had.lines!.map(l => ({ ...l, twice, unanswered: undefined })), reason: had.reason, date: j.date }); changed = true; continue }
    out.set(j.id, j); changed = true
  }
  return changed ? { ...to, judged: [...out.values()] } : to
}
/** Ein Schritt zurück oder vor im Fenster. named: Umbenennung, die dabei zurückgenommen (back) oder wiederholt wird */
export function stepTo(from: Board, to: Board, named?: RefMap, back = false): Board {
  const judged = named && from.judged ? renameMentions({ ...to, judged: from.judged }, back ? inverse(named) : named).judged : from.judged
  return carryJudged(judged, to)
}
/** Gleicher Name und weitgehend dieselben Teile: eine andere Fassung desselben Projekts */
function sameProject(a: Board, b: Board): boolean {
  if (a.name !== b.name) return false
  const parts = (x: Board) => new Set(x.footprints.filter(f => f.ref).map(f => `${f.ref}|${f.lib}`)), p = parts(a), q = parts(b), few = Math.min(p.size, q.size)
  return few > 0 && [...p].filter(x => q.has(x)).length >= few * 0.8
}
/** Urteile je Datei, solange das Programm läuft: Wer dieselbe Datei neu öffnet oder unter anderem Namen gespeichert hat, findet sie wieder */
export class JudgeTrail {
  private readonly by = new Map<string, Judged[]>()
  /** Zuletzt gesehener Stand je Projekt: Sicherungen und aufgehobene Fassungen tragen keinen Dateinamen */
  private seen: Board[] = []
  /** Eine Datei aus EasyEDA kann mehrere Platinen enthalten: Dann zählt auch der Name */
  private key(path: string, b: Board) { return `${path.replace(/\\/g, '/').toLowerCase()}|${/\.boardlab$/i.test(path) ? '' : b.name}` }
  keep(path: string | null | undefined, b: Board | null | undefined) {
    if (!b?.judged?.length) return
    if (path) this.by.set(this.key(path, b), b.judged)
    this.seen = [...this.seen.filter(x => !sameProject(x, b)).slice(-9), b]
  }
  take(path: string | null | undefined, b: Board): Board { return path ? carryJudged(this.by.get(this.key(path, b)), b) : b }
  /** Sicherung oder aufgehobene Fassung zurückgeholt */
  recover(b: Board): Board { const x = this.seen.find(s => sameProject(s, b)); return x ? carryJudged(x.judged, b) : b }
}
