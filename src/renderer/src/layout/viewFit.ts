// Layout-Editor: Ansicht einpassen – ganze Platine (samt Bauteilen daneben) oder ein Netz neben Lagenleiste und Netzübersicht
import type { Board } from '@core/model'
import { footprintBox } from '@core/edit/edit'
import { netBox } from '@core/edit/netOverview'
import { screenDelta, turned, type View } from '../viewXform'

interface Free { x0: number; x1: number; y0: number; y1: number }

export function viewFit({ board, canvas, view, requestDraw }: {
  board: Board; canvas: { readonly current: HTMLCanvasElement | null }; view: { current: View }; requestDraw(): void
}) {
  /** freier Teil der Zeichenfläche: zwischen Kopf- und Werkzeugleiste, neben einer darüberliegenden Tafel */
  const freeOf = (): Free => {
    const c = canvas.current!, st = c.getBoundingClientRect(), over = c.closest('.layoutview')?.querySelector('.le-panel.over')?.getBoundingClientRect()
    const x0 = over ? Math.max(0, over.right - st.left) : 0, tall = st.height > 360
    return { x0: st.width - x0 >= 200 ? x0 : 0, x1: st.width, y0: tall ? 48 : 0, y1: st.height - (tall ? 52 : 0) }
  }
  /** Ansicht auf ein Rechteck einpassen (margin in mm, zusammen für beide Seiten); free = freier Teil der Zeichenfläche in px */
  const fitBox = (bb: { minX: number; minY: number; maxX: number; maxY: number }, margin: number, maxS = Infinity, free: Free = freeOf()) => {
    const c = canvas.current; if (!c) return
    let w = Math.max(1, bb.maxX - bb.minX), h = Math.max(1, bb.maxY - bb.minY)
    if (turned(view.current)) [w, h] = [h, w]
    const s = Math.min(maxS, (free.x1 - free.x0) / (w + margin), (free.y1 - free.y0) / (h + margin))
    const nv0 = { ...view.current, x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2, s }
    // Mitte des freien Streifens statt Mitte der Zeichenfläche
    const d = screenDelta(nv0, (free.x0 + free.x1) / 2 - c.clientWidth / 2, (free.y0 + free.y1) / 2 - c.clientHeight / 2)
    view.current = { ...nv0, x: nv0.x - d.x, y: nv0.y - d.y }
    requestDraw()
  }
  const fit = () => {
    // auch Bauteile zeigen, die (noch) neben der Platine liegen, z. B. frisch aus dem Schaltplan übernommene
    const bb = { ...board.bbox }
    for (const f of board.footprints) { const [x0, y0, x1, y1] = footprintBox(f); bb.minX = Math.min(bb.minX, x0); bb.minY = Math.min(bb.minY, y0); bb.maxX = Math.max(bb.maxX, x1); bb.maxY = Math.max(bb.maxY, y1) }
    fitBox(bb, 4)
  }
  /** Netz zeigen, höchstens 60 Pixel je mm */
  const focusNet = (n: number) => {
    const bb = netBox(board, n); if (bb) fitBox(bb, 3, 60)
  }
  return { fitBox, fit, focusNet }
}
