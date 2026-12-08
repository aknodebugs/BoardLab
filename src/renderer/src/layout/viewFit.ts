// Layout-Editor: Ansicht einpassen – ganze Platine (samt Bauteilen daneben) oder ein Netz neben Lagenleiste und Netzübersicht
import type { Board } from '@core/model'
import { footprintBox } from '@core/edit/edit'
import { netBox } from '@core/edit/netOverview'
import { screenDelta, turned, type View } from '../viewXform'

export function viewFit({ board, canvas, view, requestDraw }: {
  board: Board; canvas: { readonly current: HTMLCanvasElement | null }; view: { current: View }; requestDraw(): void
}) {
  /** Ansicht auf ein Rechteck einpassen (margin in mm, zusammen für beide Seiten); free = freier Streifen der Zeichenfläche in px */
  const fitBox = (bb: { minX: number; minY: number; maxX: number; maxY: number }, margin: number, maxS = Infinity, free?: { x0: number; x1: number }) => {
    const c = canvas.current; if (!c) return
    let w = Math.max(1, bb.maxX - bb.minX), h = Math.max(1, bb.maxY - bb.minY)
    if (turned(view.current)) [w, h] = [h, w]
    const fw = free ? free.x1 - free.x0 : c.clientWidth
    const s = Math.min(maxS, fw / (w + margin), c.clientHeight / (h + margin))
    const nv0 = { ...view.current, x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2, s }
    // Mitte des freien Streifens statt Mitte der Zeichenfläche
    const d = free ? screenDelta(nv0, (free.x0 + free.x1) / 2 - c.clientWidth / 2, 0) : { x: 0, y: 0 }
    view.current = { ...nv0, x: nv0.x - d.x, y: nv0.y - d.y }
    requestDraw()
  }
  const fit = () => {
    // auch Bauteile zeigen, die (noch) neben der Platine liegen, z. B. frisch aus dem Schaltplan übernommene
    const bb = { ...board.bbox }
    for (const f of board.footprints) { const [x0, y0, x1, y1] = footprintBox(f); bb.minX = Math.min(bb.minX, x0); bb.minY = Math.min(bb.minY, y0); bb.maxX = Math.max(bb.maxX, x1); bb.maxY = Math.max(bb.maxY, y1) }
    fitBox(bb, 8)
  }
  /** Netz zeigen: neben Lagenleiste und Netzübersicht einpassen, höchstens 60 Pixel je mm */
  const focusNet = (n: number) => {
    const bb = netBox(board, n), c = canvas.current; if (!bb || !c) return
    const st = c.getBoundingClientRect(), stage = c.parentElement
    const lb = stage?.querySelector('.layerbar')?.getBoundingClientRect(), pn = stage?.querySelector('.netpanel')?.getBoundingClientRect()
    const free = { x0: lb ? lb.right - st.left : 0, x1: pn ? pn.left - st.left : st.width }
    fitBox(bb, 3, 60, free.x1 - free.x0 >= 200 ? free : undefined)
  }
  return { fitBox, fit, focusNet }
}
