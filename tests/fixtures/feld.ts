// Zwei Leistungsflächen auf Ober- und Unterseite, verbunden durch ein Via-Feld; Einspeisung oben, Lasten unten links und rechts
import { rulesOf } from '../../src/core/rules'
import type { Board } from '../../src/core/model'
import { Mini } from './miniBoard'
export function feld(): Board {
  const m = new Mini(60, 40), n = m.net('VMOT')
  m.part('J1', { x: 30, y: 8 }, [{ n: '1', x: 0, y: 0, w: 4, h: 3, net: 'VMOT' }]).part('J2', { x: 6, y: 34 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VMOT' }]).part('J3', { x: 52, y: 30 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VMOT' }])
  for (const f of m.board.footprints) if (f.ref !== 'J1') for (const p of f.pads) p.layers = ['B.Cu']
  for (let i = 0; i < 6; i++) for (const y of [16, 17.6]) m.board.vias.push({ at: { x: 25 + 1.6 * i, y }, d: 0.8, drill: 0.4, net: n })
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  const top = box(22, 5, 38, 19), low = [{ x: 3, y: 15 }, { x: 55, y: 15 }, { x: 55, y: 33 }, { x: 47, y: 33 }, { x: 47, y: 21 }, { x: 12, y: 21 }, { x: 12, y: 37 }, { x: 3, y: 37 }]
  const pour = (layer: string, outline: typeof top) => ({ layer, net: n, outline, clearance: 0.2, firm: true } as NonNullable<Board['pours']>[number])
  return { ...m.board, copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, pours: [pour('F.Cu', top), pour('B.Cu', low)], zones: [{ layer: 'F.Cu', net: n, polys: [top], filled: true, pour: 0 }, { layer: 'B.Cu', net: n, polys: [low], filled: true, pour: 1 }], rules: { ...rulesOf(m.board), classes: [{ name: 'Strom', nets: ['VMOT'], trackWidth: 2, current: 12 }, { name: 'L', nets: ['A', 'B'], trackWidth: 1, current: 6 }] } as Board['rules'] }
}
