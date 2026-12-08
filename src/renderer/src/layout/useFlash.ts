// Layout-Editor: Gewähltes kurz aufleuchten lassen (drei Pulse) und bei Bedarf die Ansicht dorthin schwenken
import { useRef } from 'react'
import type { Board, Vec2 } from '@core/model'
import { toScreen, type View } from '../viewXform'
import { FLASH_MS } from './geo'

/** Laufendes Aufleuchten: was leuchtet und seit wann */
export type Flash = { t0: number; tracks: number[]; vias: number[]; fps: number[]; boxes: { minX: number; minY: number; maxX: number; maxY: number }[]; at?: Vec2 }

export function useFlash({ board, canvas, view, requestDraw }: {
  board: Board; canvas: { readonly current: HTMLCanvasElement | null }; view: { current: View }; requestDraw(): void
}) {
  /**
   * Gewähltes kurz aufleuchten lassen: drei helle Pulse mit Leuchtrand, danach bleibt die normale Markierung.
   * Liegt es außerhalb des Bildes, schwenkt die Ansicht hin (pan = true).
   */
  const flashRef = useRef<{ t0: number; tracks: number[]; vias: number[]; fps: number[]; boxes: { minX: number; minY: number; maxX: number; maxY: number }[]; at?: Vec2 } | null>(null)
  const flash = (t: { tracks?: number[]; vias?: number[]; fps?: number[]; boxes?: { minX: number; minY: number; maxX: number; maxY: number }[]; at?: Vec2 }, pan = true) => {
    const f = { t0: performance.now(), tracks: t.tracks ?? [], vias: t.vias ?? [], fps: t.fps ?? [], boxes: t.boxes ?? [], at: t.at }
    if (!f.tracks.length && !f.vias.length && !f.fps.length && !f.boxes.length && !f.at) return
    flashRef.current = f
    if (pan && canvas.current) {
      // Ausdehnung des Hervorgehobenen; ist nichts davon im Bild, dorthin schwenken
      const pts: Vec2[] = [...f.tracks.flatMap(i => board.tracks[i] ? [board.tracks[i].a, board.tracks[i].b] : []), ...f.vias.flatMap(i => board.vias[i] ? [board.vias[i].at] : []), ...f.fps.flatMap(i => board.footprints[i] ? [board.footprints[i].at] : []), ...f.boxes.flatMap(b => [{ x: b.minX, y: b.minY }, { x: b.maxX, y: b.maxY }]), ...(f.at ? [f.at] : [])]
      const c = canvas.current, r = c.getBoundingClientRect(), v = view.current
      const inside = pts.some(p => { const q = toScreen(v, p, r.width, r.height); return q.x > 20 && q.y > 20 && q.x < r.width - 20 && q.y < r.height - 20 })
      if (pts.length && !inside) { const x = pts.reduce((a, p) => a + p.x, 0) / pts.length, y = pts.reduce((a, p) => a + p.y, 0) / pts.length; view.current = { ...v, x, y } }
    }
    const tick = () => { requestDraw(); if (flashRef.current === f && performance.now() - f.t0 < FLASH_MS) requestAnimationFrame(tick) }
    requestAnimationFrame(tick)
  }
  return { flashRef, flash }
}
