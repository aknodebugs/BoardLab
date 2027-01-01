// Körper, die an keinem Bauteil hängen: freie 3D-Körper der Quelldatei (Board.freeBodies) und Teile, die nur im Bestückungsdruck stehen
// (drawnParts.ts). Beide gehen denselben Weg wie geladene Modelle ohne Bauteil: Netze je Schlüssel und dazu ihr Platz.
import type * as THREE from 'three'
import type { Board, Model3D, Vec2 } from '@core/model'
import type { DrawnPart } from '@core/drawnParts'
import type { RGB, StepMeshData } from '../stepLook'
import { corner, Kit, P, paint, steps } from './kit'
import { clamp } from './part'

/** Anfang der Schlüssel: nur aufgedruckte Teile und freie Körper */
export const PRINTED = 'druck:', FREE = 'frei:'
export interface Loose { models: Model3D[]; meshes: Map<string, StepMeshData[]> }

/** Kit rechnet mit y nach oben, Modelle mit z; die Farben (linear) stehen je Ecke und werden zu Gruppen */
function meshesOf(k: Kit): StepMeshData[] {
  return k.build().parts.filter(p => !p.print).map(({ g }) => {
    const turn = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute) => { const s = a.array, o = new Float32Array(s.length); for (let i = 0; i < s.length; i += 3) { o[i] = s[i]; o[i + 1] = -s[i + 2]; o[i + 2] = s[i + 1] } return o }
    const col = g.attributes.color.array, ix = g.index!.array, by = new Map<string, { color: RGB; tri: number[] }>()
    for (let i = 0; i < ix.length; i += 3) { const v = ix[i] * 3, id = `${col[v]},${col[v + 1]},${col[v + 2]}`; let b = by.get(id); if (!b) by.set(id, b = { color: [col[v], col[v + 1], col[v + 2]], tri: [] }); b.tri.push(ix[i], ix[i + 1], ix[i + 2]) }
    const index = new Uint32Array(ix.length), groups: StepMeshData['groups'] = []; let at = 0
    for (const b of by.values()) { index.set(b.tri, at); groups.push({ start: at, count: b.tri.length, color: b.color }); at += b.tri.length }
    const m = { position: turn(g.attributes.position), normal: turn(g.attributes.normal), index, color: groups[0]?.color ?? [0.5, 0.5, 0.5] as RGB, groups }
    g.dispose(); return m
  })
}

/** Ringkern mit Windungen aus Runddraht */
function ring(k: Kit, d: DrawnPart): void {
  const R = d.core! / 2, wire = clamp((Math.min(d.l, d.w) / 2 - R) / 2, 0.3, 1.6), ri = R * 0.62, h = d.h - 4 * wire, y0 = 2 * wire, n = clamp(d.turns ?? 0, 0, 120) || clamp(Math.floor(2 * Math.PI * (ri - wire) / (wire * 2.6)), 8, 60)
  k.turn(P.core, [[ri, y0], [R, y0], [R, y0 + h], [ri, y0 + h], [ri, y0]], 0, 0, 0, steps(R))
  // wenige Windungen liegen auf einem Teil des Umfangs, viele rundum mit einer Lücke für Anfang und Ende
  const span = Math.min(330, (n - 1) * Math.max(24, wire * 3.2 / ri * 180 / Math.PI))
  for (let i = 0; i < n; i++) { const a = n > 1 ? -span / 2 + span * i / (n - 1) : 0, x0 = ri - wire, x1 = R + wire, a0 = y0 - wire, a1 = y0 + h + wire; k.at(0, 0, 0, a + 90).wire(P.wire, [[x0, a0, 0], [x1, a0, 0], [x1, a1, 0], [x0, a1, 0], [x0, a0 - 0.01, 0]], wire, wire * 1.4, 8) }
}
/** Übertrager mit E-Kern: zwei Joche, Außenschenkel, dazwischen die Wicklung mit waagerechter Achse */
function block(k: Kit, d: DrawnPart): void {
  const v = d.w >= d.l ? k : k.at(0, 0, 0, 90), A = Math.min(d.l, d.w) * 0.97, B = Math.max(d.l, d.w) * 0.97, H = d.h, y0 = H * 0.1, core = P.core, yoke = B * 0.15, arm = A * 0.12, r = Math.min(A / 2 - arm, H * 0.45) * 0.94, y = y0 + (H - y0) / 2, len = B - 2 * yoke
  for (const s of [-1, 1]) { v.box(core, A, H - y0, yoke, 0, y0, s * (B - yoke) / 2, 0.4); v.box(core, arm, (H - y0) * 0.46, len + 0.2, s * (A - arm) / 2, y - (H - y0) * 0.23, 0, 0.3); v.box(P.black, A * 0.8, y0, yoke * 0.8, 0, 0, s * (B - yoke) / 2, 0.2) }
  const c = v.at(0, y, -len / 2).lie('z')
  c.cyl(P.black, r * 1.06, len * 0.05, 0, 0); c.cyl(P.black, r * 1.06, len * 0.05, 0, len * 0.95); c.cyl(paint(0xd8b21e, 'gloss'), r, len * 0.9, 0, len * 0.05)
}

export function looseBodies(board: Board, drawn: DrawnPart[]): Loose {
  const out: Loose = { models: [], meshes: new Map() }
  const put = (key: string, name: string, at: Vec2, side: Model3D['side'], k: Kit) => { out.meshes.set(key, meshesOf(k)); out.models.push({ key, name, ref: '', at, rot: 0, rx: 0, ry: 0, rz: 0, dz: 0, side }) }
  for (const d of drawn) {
    const k = Kit.start()
    if (d.what === 'ring') ring(k, d); else if (d.what === 'block') block(k, d); else k.slab(P.copper, corner(d.l, d.w, 0.3), d.z0, d.h, { top: 0.15, bottom: 0.15 })
    put(`${PRINTED}${d.ref}|${[d.l, d.w, d.h, d.z0, d.turns ?? 0].map(v => v.toFixed(2)).join('|')}`, d.ref, d.at, d.side, k)
  }
  for (const [i, b] of (board.freeBodies ?? []).entries()) {
    if (b.outline.length < 3 || !(b.z1 > b.z0)) continue
    const at = { x: b.outline.reduce((s, p) => s + p.x, 0) / b.outline.length, y: b.outline.reduce((s, p) => s + p.y, 0) / b.outline.length }, down = b.side === 'bottom' ? -1 : 1, k = Kit.start()
    // auf der Unterseite wendet der Viewer das Modell um x: Der Umriss muss davor gespiegelt sein
    const pts = b.outline.map(p => ({ x: p.x - at.x, y: down * (p.y - at.y) }))
    k.slab(paint(/^#[0-9a-f]{6}$/i.test(b.color) ? parseInt(b.color.slice(1), 16) : 0xcccccc), pts, b.z0, b.z1); put(`${FREE}${i}|${pts.length}|${b.z0}|${b.z1}|${pts[0].x.toFixed(3)}|${pts[0].y.toFixed(3)}|${b.color}`, `Freier Körper ${i + 1}`, at, b.side, k)
  }
  return out
}
