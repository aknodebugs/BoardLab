// Schaltung aus wenigen Worten als Platine ohne Bahnen: Bauteile mit Netzen, dazu Ströme und Auftragstext. Für Prüfungen, die nur die Verbindungen ansehen.
import { emptyBoard } from '../../src/core/schematic/toBoard'
import { rulesOf } from '../../src/core/rules'
import type { Board, Pad } from '../../src/core/model'

export type P = [ref: string, value: string, lib: string, pads: string]
/** pads: „Nummer/Name:Netz …"; ohne Netz bleibt der Pad offen */
export function schaltung(parts: P[], amps: Record<string, number> = {}, wish = ''): Board {
  const b = emptyBoard('t', 80, 60); b.nets = ['']
  const net = (n: string) => { if (!n) return 0; const i = b.nets.indexOf(n); return i >= 0 ? i : b.nets.push(n) - 1 }
  parts.forEach(([ref, value, lib, pads], k) => {
    const l = pads.split(' ').map((t, i): Pad => { const [, num, pin, n] = /^([^/:]+)(?:\/([^:]+))?:(.*)$/.exec(t)!; return { num, ...(pin ? { pin } : {}), type: 'smd', shape: 'rect', at: { x: 5 + 3 * i, y: 4 * k }, local: { x: 3 * i, y: 0 }, rot: 0, size: { x: 1, y: 1 }, rratio: 0, layers: ['F.Cu', 'F.Mask'], net: net(n) } })
    b.footprints.push({ ref, value, lib, at: { x: 5, y: 4 * k }, rot: 0, side: 'top', pads: l, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
  })
  b.rules = { ...rulesOf(b), netCurrent: amps }
  if (wish) b.design = { wish, assumptions: [], open: [] }
  return b
}
