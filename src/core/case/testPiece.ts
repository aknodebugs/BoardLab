// „Passstück drucken": kleiner Probekörper mit einem Dom samt Aufnahmebohrung und einem Wandstück mit dem
// Ausschnitt des ersten Steckers – zum Prüfen von Einsatzbohrung und Öffnungsspiel, bevor das ganze Gehäuse druckt.
import type { ManifoldToplevel } from 'manifold-3d'
import type { Board } from '../model'
import { deriveCase } from './derive'
import { caseBoard } from './fit'
import { INSERT_EXTRA } from './tables'
import { toMesh, textCS, type CasePart } from './build'
import type { CaseSettings } from './types'

export function buildTestPiece(w: ManifoldToplevel, board: Board, s: CaseSettings): { part: CasePart; info: string } {
  const { Manifold: M } = w
  const d = deriveCase(caseBoard(board), s)
  const fl = s.floor, T = d.levels.T
  const side = d.openings.find(o => o.kind === 'side' && o.on)
  // Ausschnitt: erster Stecker an der Kante, sonst USB-C-Größe (8,94 × 3,26 mm, Startwert) mit eingestelltem Spiel
  const ow = side?.width ?? 8.94 + 2 * s.openingClearance
  const oz0 = side ? side.z0 : -s.openingClearance, oz1 = side ? side.z1 : 3.26 + s.openingClearance
  const hb = Math.max(d.levels.floorTop === undefined ? 4 : -T - d.levels.floorTop, d.mount.depth + INSERT_EXTRA.floorBelow - fl, 3)
  const wallH = fl + hb + T + Math.max(oz1, 4) + 2
  const W = Math.max(30, ow + 12), D = 22
  const r = d.mount.domeR || 4
  let m = M.cube([W, D, fl])
  // Dom mit Aufnahmebohrung, Fase und Tasche
  const dc: [number, number] = [r + 3, D / 2]
  m = m.add(M.cylinder(hb, r, r, 48).translate([dc[0], dc[1], fl - 0.01]))
  if (d.mount.hole > 0) {
    const zt = fl + hb
    m = m.subtract(M.cylinder(d.mount.depth + 0.01, d.mount.hole / 2, d.mount.hole / 2, 32).translate([dc[0], dc[1], zt - d.mount.depth]))
    if (d.mount.mode === 'insert') m = m.subtract(M.cylinder(INSERT_EXTRA.chamfer + 0.01, d.mount.hole / 2, d.mount.hole / 2 + INSERT_EXTRA.chamfer + 0.01, 32).translate([dc[0], dc[1], zt - INSERT_EXTRA.chamfer]))
  }
  // Wandstück mit Steckerausschnitt (Unterkante wie im Gehäuse: Platinenoberseite = Boden + Dom + Platine)
  const wx = W - s.wall
  m = m.add(M.cube([s.wall, D, wallH]).translate([wx, 0, 0]))
  const zPcbTop = fl + hb + T
  const cutW = Math.min(ow, D - 2)
  m = m.subtract(M.cube([s.wall + 2, cutW, oz1 - oz0]).translate([wx - 1, (D - cutW) / 2, zPcbTop + oz0]))
  // Beschriftung vertieft auf dem Boden: Bohrung
  const lab = textCS(w, { id: 't', text: d.mount.hole ? `${d.mount.hole.toFixed(1)}` : 'P', face: 'top', u: 0, v: 0, size: 4, rot: 0, depth: 0.4, mode: 'engraved', separate: false })
  if (lab) m = m.subtract(lab.extrude(0.6).translate([dc[0] + r + 6, 5, fl - 0.4]))
  const part: CasePart = { id: 'test', name: 'Passstück', color: s.colors.base, role: 'extra', withLid: false, mesh: toMesh(m), print: 'up', printNote: 'aufrecht', volume: m.volume(), status: m.status() }
  const info = `Dom mit ${d.mount.mode === 'insert' ? `Bohrung Ø ${d.mount.hole} mm × ${d.mount.depth.toFixed(1)} mm für ${d.mount.insert!.label}` : d.mount.mode === 'tapping' ? `Kernloch Ø ${d.mount.hole} mm` : 'ohne Bohrung'}; Wand ${s.wall} mm mit Ausschnitt ${ow.toFixed(1)} × ${(oz1 - oz0).toFixed(1)} mm${side ? ` (${side.ref})` : ' (USB-C, Startwert)'}`
  return { part, info }
}
