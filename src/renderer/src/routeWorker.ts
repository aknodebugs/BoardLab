// Verlegen im Hintergrund („Alle Netze verlegen“, „Netz verlegen“): rechnet routeAll bzw. routeNets und meldet Fortschritt,
// Zwischenstände (für „Stoppen und behalten“) und am Ende das Ergebnis. Bewusst dünn – die Logik steckt in routeAll.ts.
import './partDataIn'
import { editorWidth, routeAll, routeNets } from '@core/edit/routeAll'
import type { Board } from '@core/model'

export type RouteJob =
  /** alle offenen Netze bzw. nur nets; widths = Breite je Netzindex (vorher im Hauptfaden berechnet) */
  | { art: 'alle'; board: Board; widths: number[]; via: { d: number; drill: number }; passes: number; nets?: number[]; stop?: SharedArrayBuffer }
  /** einzelne Netze nacheinander; Breite wie im Editor aus fester Breite und Regelbreite je Netz */
  | { art: 'netze'; board: Board; nets: number[]; fixed: number; ruleW: number[]; via: { d: number; drill: number }; vias: boolean; planes: number[]; stop?: SharedArrayBuffer }

self.onmessage = (e: MessageEvent<RouteJob>) => {
  try {
    const m = e.data
    // „Stoppen und behalten“ über geteilten Speicher, falls verfügbar; sonst behält die Oberfläche den letzten Zwischenstand
    const flag = m.stop ? new Int32Array(m.stop) : null
    const shouldStop = flag ? () => Atomics.load(flag, 0) === 1 : undefined
    let last = 0
    const onProgress = (p: unknown) => { const t = Date.now(); if (t - last > 80) { last = t; self.postMessage({ type: 'progress', p }) } }
    const onSnapshot = (res: { board: Board }) => self.postMessage({ type: 'snapshot', res, changed: res.board !== m.board })
    const res = m.art === 'alle'
      ? routeAll(m.board, { width: n => m.widths[n], via: m.via, passes: m.passes, nets: m.nets, onProgress, shouldStop, onSnapshot })
      : routeNets(m.board, m.nets, { width: editorWidth(m.fixed, m.ruleW), via: m.via, vias: m.vias, planes: m.planes, onProgress, shouldStop, onSnapshot })
    self.postMessage({ type: 'done', res, changed: res.board !== m.board })
  } catch (err) {
    self.postMessage({ type: 'error', message: (err as Error).message })
  }
}
