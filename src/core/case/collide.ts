// Kollision eines beliebigen Dreiecksnetzes (fremdes Gehäuse, Anbauteil aus STEP) mit den Bauteilquadern und der
// Platine. Genau für Dreieck ↔ Quader (Trennachsen-Test nach Akenine-Möller); das Netz muss nicht geschlossen sein.
import type { Vec2 } from '../model'
import type { PartBox } from './derive'
import { pointInPoly } from '../geom'

export interface Placement { dx: number; dy: number; dz: number; rx: number; ry: number; rz: number }

/** Drehung in 90°-Schritten (Reihenfolge X, dann Y, dann Z) und Verschiebung */
export function placePoints(pos: Float32Array, p: Placement): Float32Array {
  const out = new Float32Array(pos.length)
  const rot = (a: number) => { const r = a * Math.PI / 180; return [Math.round(Math.cos(r)), Math.round(Math.sin(r))] }
  const [cx, sx] = rot(p.rx), [cy, sy] = rot(p.ry), [cz, sz] = rot(p.rz)
  for (let i = 0; i < pos.length; i += 3) {
    let x = pos[i], y = pos[i + 1], z = pos[i + 2]
    ;[y, z] = [cx * y - sx * z, sx * y + cx * z]
    ;[x, z] = [cy * x + sy * z, -sy * x + cy * z]
    ;[x, y] = [cz * x - sz * y, sz * x + cz * y]
    out[i] = x + p.dx; out[i + 1] = y + p.dy; out[i + 2] = z + p.dz
  }
  return out
}

function axisTest(ax: number[], v0: number[], v1: number[], v2: number[], h: number[]): boolean {
  const p0 = ax[0] * v0[0] + ax[1] * v0[1] + ax[2] * v0[2], p1 = ax[0] * v1[0] + ax[1] * v1[1] + ax[2] * v1[2], p2 = ax[0] * v2[0] + ax[1] * v2[1] + ax[2] * v2[2]
  const r = h[0] * Math.abs(ax[0]) + h[1] * Math.abs(ax[1]) + h[2] * Math.abs(ax[2])
  return Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r
}
/** Dreieck (in Quader-Lage, Quader mittig im Ursprung, Halbmaße h) schneidet den Quader? */
export function triBox(v0: number[], v1: number[], v2: number[], h: number[]): boolean {
  for (let k = 0; k < 3; k++) if (Math.min(v0[k], v1[k], v2[k]) > h[k] || Math.max(v0[k], v1[k], v2[k]) < -h[k]) return false
  const e = [[v1[0] - v0[0], v1[1] - v0[1], v1[2] - v0[2]], [v2[0] - v1[0], v2[1] - v1[1], v2[2] - v1[2]], [v0[0] - v2[0], v0[1] - v2[1], v0[2] - v2[2]]]
  for (const ed of e) for (let k = 0; k < 3; k++) {
    const a = k === 0 ? [0, -ed[2], ed[1]] : k === 1 ? [ed[2], 0, -ed[0]] : [-ed[1], ed[0], 0]
    if (axisTest(a, v0, v1, v2, h)) return false
  }
  const n = [e[0][1] * e[1][2] - e[0][2] * e[1][1], e[0][2] * e[1][0] - e[0][0] * e[1][2], e[0][0] * e[1][1] - e[0][1] * e[1][0]]
  return !axisTest(n, v0, v1, v2, h)
}

export interface Hit { ref: string; tris: number }
/** Bauteile, deren Quader vom Netz geschnitten werden; „PCB" für die Platine selbst */
export function meshHits(pos: Float32Array, index: Uint32Array, boxes: PartBox[], pcb?: { outline: Vec2[]; T: number }): Hit[] {
  const hits: Hit[] = []
  const n = index.length / 3
  // grobe Hülle je Dreieck vorberechnen
  const tri = (t: number) => [index[3 * t], index[3 * t + 1], index[3 * t + 2]].map(i => [pos[3 * i], pos[3 * i + 1], pos[3 * i + 2]])
  for (const b of boxes) {
    const a = -b.rot * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), zc = (b.z0 + b.z1) / 2
    const h = [b.hl, b.hw, (b.z1 - b.z0) / 2], R = Math.hypot(b.hl, b.hw)
    let count = 0
    for (let t = 0; t < n; t++) {
      const v = tri(t)
      // schnelle Vorauswahl über die Hüllkugel
      if (Math.min(v[0][0], v[1][0], v[2][0]) > b.c.x + R || Math.max(v[0][0], v[1][0], v[2][0]) < b.c.x - R
        || Math.min(v[0][1], v[1][1], v[2][1]) > b.c.y + R || Math.max(v[0][1], v[1][1], v[2][1]) < b.c.y - R
        || Math.min(v[0][2], v[1][2], v[2][2]) > b.z1 || Math.max(v[0][2], v[1][2], v[2][2]) < b.z0) continue
      const loc = v.map(p => { const x = p[0] - b.c.x, y = p[1] - b.c.y; return [x * ca - y * sa, x * sa + y * ca, p[2] - zc] })
      if (triBox(loc[0], loc[1], loc[2], h)) count++
    }
    if (count) hits.push({ ref: b.ref, tris: count })
  }
  if (pcb && pcb.outline.length >= 3) {
    // Platine: Dreiecke, deren Punkte innerhalb der Kontur im Platinenvolumen liegen (grob über Punkte und Mitten)
    let count = 0
    for (let t = 0; t < n; t++) {
      const v = tri(t), c = [(v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][1] + v[1][1] + v[2][1]) / 3, (v[0][2] + v[1][2] + v[2][2]) / 3]
      if ([...v, c].some(p => p[2] > -pcb.T + 0.01 && p[2] < -0.01 && pointInPoly(p[0], p[1], pcb.outline))) count++
    }
    if (count) hits.push({ ref: 'Platine', tris: count })
  }
  return hits
}
