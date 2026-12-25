// clipper-lib mit zwei schnelleren Listen; Reihenfolge und Ergebnis bleiben Punkt für Punkt dieselben.
// Die Bibliothek hält die tiefsten Punkte aller Ränder in einer verketteten Liste und sucht beim Einfügen jedes Mal von
// vorn. Bei einer Kupferfläche mit zehntausenden Kerben dauert das eine halbe Minute. Hier werden die Punkte gesammelt und
// vor dem Rechnen einmal sortiert; die Liste der Abtastzeilen entsteht dann gleich in der richtigen Folge.
import ClipperLib from 'clipper-lib'

/* eslint-disable @typescript-eslint/no-explicit-any */
export const CL = ClipperLib as any

// Die Klassen der Bibliothek erben durch Kopieren – geändert werden muss die, mit der gerechnet wird
const P = CL.Clipper.prototype
if (!P.sortedMinima) {
  P.sortedMinima = true
  let count = 0, filling = false, tail: any = null
  // neuere stehen bei gleicher Höhe vor älteren, wie beim Einfügen der Bibliothek
  P.InsertLocalMinima = function (lm: any) { lm.nr = ++count; if (this.newMinima) this.newMinima.push(lm); else this.newMinima = [lm] }
  const dispose = P.DisposeLocalMinimaList, reset = P.Reset, scan = P.InsertScanbeam
  P.DisposeLocalMinimaList = function () { this.newMinima = null; dispose.call(this) }
  P.InsertScanbeam = function (y: number) {
    if (!filling) { scan.call(this, y); return }
    if (tail && tail.Y === y) return
    const s = new CL.Scanbeam(); s.Y = y; s.Next = null
    if (tail) tail.Next = s; else this.m_Scanbeam = s
    tail = s
  }
  P.Reset = function () {
    const all: any[] | null = this.newMinima
    if (all) {
      for (let l = this.m_MinimaList; l; l = l.Next) all.push(l)
      all.sort((a, b) => b.Y - a.Y || b.nr - a.nr)
      for (let i = 0; i < all.length; i++) all[i].Next = all[i + 1] ?? null
      this.m_MinimaList = all[0] ?? null; this.newMinima = null
    }
    filling = true; tail = null
    try { reset.call(this) } finally { filling = false; tail = null }
  }
}
