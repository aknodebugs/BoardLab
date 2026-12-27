// Blick in die Platine: Röntgenbild (Trägermaterial durchsichtig, Kupferlagen in Lagenfarben, Vias) und auseinandergezogene Lagen
// (Lack, Kupfer, Prepreg/Kern in der Reihenfolge und Dicke des Lagenaufbaus).
import * as THREE from 'three'
import type { Board, Vec2 } from '@core/model'
import { INNER_CU, isInner, OUTER_CU } from '@core/edit/layers'
import { stackupOf } from '@core/stackup'
import { copperColor } from '../palette'
import { drawArt, layerArt } from './art'
import { boardWalls, drillRing, drills } from './holes'
import { basePpm, FR4, MASKS, type BoardStyle } from './paint'
import { freeTree } from './free'

export interface StackItem {
  id: string; kind: 'mask' | 'copper' | 'core' | 'prepreg'
  /** Kupferlage bzw. Lackseite */
  layer?: string
  name: string
  /** Dicke in mm und die Tiefe der Oberkante unter der Platinenoberseite */
  h: number; z: number
  /** Dicke angenommen oder geschätzt, nicht aus der Datei */
  assumed?: boolean
}
const de = (v: number, d: number) => String(+v.toFixed(d)).replace('.', ',')
export const cuName = (l: string) => l === 'F.Cu' ? 'Kupfer oben' : l === 'B.Cu' ? 'Kupfer unten' : 'Kupfer innen ' + l.replace(/\D/g, '')

/** Schichten von oben nach unten: Lack, Kupfer, Dielektrikum … Tiefen auf die Platinendicke bezogen. */
export function stackItems(b: Board): StackItem[] {
  const st = stackupOf(b), L = b.copperLayers, out: StackItem[] = []
  const cu = (l: string) => b.copperThickness[l] ?? (isInner(l) ? INNER_CU : OUTER_CU)
  const total = L.reduce((s, l) => s + cu(l), 0) + st.diel.reduce((s, d) => s + d.h, 0)
  // ohne Lagenaufbau (eine Kupferlage) ist der Rest Trägermaterial
  const diel = st.diel.length ? st.diel : [{ kind: 'core' as const, material: 'FR4', h: Math.max(0.1, b.thickness - total), er: 4.5 }]
  const k = st.diel.length && total > 0 ? b.thickness / total : 1
  out.push({ id: 'maskT', kind: 'mask', layer: 'F.Mask', name: 'Lötstopplack oben', h: 0, z: 0 })
  let z = 0
  const n = Math.max(L.length, diel.length + (L.length > 1 ? 1 : 0))
  for (let i = 0; i < n; i++) {
    const l = L[i]
    if (l) { out.push({ id: l, kind: 'copper', layer: l, name: `${cuName(l)} · ${de(cu(l) * 1000, 0)} µm`, h: cu(l) * k, z }); z += cu(l) * k }
    const d = diel[i]
    if (d) { out.push({ id: 'd' + i, kind: d.kind, name: `${d.kind === 'core' ? (d.material && d.material !== 'Kern' ? d.material : 'Kern') : 'Prepreg' + (d.material && d.material !== 'Prepreg' ? ' ' + d.material : '')} · ${de(d.h, 2)} mm`, h: d.h * k, z, ...(st.assumed ? { assumed: true } : {}) }); z += d.h * k }
  }
  out.push({ id: 'maskB', kind: 'mask', layer: 'B.Mask', name: 'Lötstopplack unten', h: 0, z: b.thickness })
  return out
}
/** Höhe jeder Schicht (Oberkante, y nach oben) bei Auszug t (0…1); die Mitte bleibt stehen. lift = zusätzlicher Hub der Bauteile oben/unten. */
export function explode(items: StackItem[], size: number, t: number): { y: number[]; lift: [number, number] } {
  const step = Math.min(13, Math.max(3, size * 0.62 / Math.max(4, items.length - 1))) * t, mid = (items.length - 1) / 2
  const y = items.map((s, i) => -s.z + (mid - i) * step)
  return { y, lift: [mid * step + step * 1.3, mid * step + step * 1.3] }
}

/** senkrechte Wände entlang geschlossener Umrisse (Platinenkante, Lochwände); y0 = oben, y1 = unten */
export function wallGeometry(rings: { ring: Vec2[]; y0: number; y1: number; open?: boolean; turn?: 1 | -1 }[]): THREE.BufferGeometry {
  let n = 0
  for (const r of rings) n += r.ring.length - (r.open ? 1 : 0)
  const P = new Float32Array(n * 12), N = new Float32Array(n * 12), U = new Float32Array(n * 8), I = new Uint32Array(n * 6)
  let v = 0, ii = 0
  for (const { ring, y0, y1, open, turn } of rings) {
    let a2 = 0
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a2 += ring[j].x * ring[i].y - ring[i].x * ring[j].y
    const s = turn ?? (a2 > 0 ? 1 : -1)
    let u = 0
    const k = ring.length, dir = (i: number): [number, number, number] => { const p = ring[(i + k) % k], q = ring[(i + 1) % k], dx = q.x - p.x, dy = q.y - p.y, l = Math.hypot(dx, dy) || 1; return [dy / l * s, -dx / l * s, l] }
    // Rundungen weich schattieren: gemeinsame Normale, wo zwei Kanten fast in einer Flucht liegen
    const join = (a: [number, number, number], b: [number, number, number]): [number, number] => { const c = a[0] * b[0] + a[1] * b[1]; if (c < 0.75) return [a[0], a[1]]; const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; return [x / l, y / l] }
    ring.forEach((p, i) => {
      if (open && i === k - 1) return
      // offener Zug: die Enden haben keinen Nachbarn
      const q = ring[(i + 1) % k], n1 = dir(i), l = n1[2], [ax, ay] = open && !i ? n1 : join(n1, dir(i - 1 + k)), [bx, by] = open && i === k - 2 ? n1 : join(n1, dir(i + 1))
      for (const [x, y, z, uu, vv, nx, ny] of [[p.x, y0, p.y, u, 1, ax, ay], [q.x, y0, q.y, u + l, 1, bx, by], [q.x, y1, q.y, u + l, 0, bx, by], [p.x, y1, p.y, u, 0, ax, ay]]) { P[v * 3] = x; P[v * 3 + 1] = y; P[v * 3 + 2] = z; N[v * 3] = nx; N[v * 3 + 2] = ny; U[v * 2] = uu; U[v * 2 + 1] = vv; v++ }
      const o = v - 4
      I.set(s > 0 ? [o, o + 1, o + 2, o, o + 2, o + 3] : [o, o + 2, o + 1, o, o + 3, o + 2], ii); ii += 6
      u += l
    })
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); g.setIndex(new THREE.BufferAttribute(I, 1))
  return g
}

/** Hüllrechteck mit Fläche; fehlt es (leeres oder angefangenes Projekt), ein Nichts von 1 mm */
const boxOf = (b: Board) => [b.bbox.minX, b.bbox.minY, b.bbox.maxX, b.bbox.maxY].every(Number.isFinite) && b.bbox.maxX > b.bbox.minX && b.bbox.maxY > b.bbox.minY ? b.bbox : { minX: 0, minY: 0, maxX: 1, maxY: 1 }
/** Form der Platine ohne Bohrungen, Koordinaten (x, −y); uv über das Hüllrechteck */
export function plainShape(b: Board): THREE.Shape {
  // ohne Umriss das umschließende Rechteck
  const bb = boxOf(b)
  const first = b.outline[0]?.length >= 3 ? b.outline[0] : [{ x: bb.minX, y: bb.minY }, { x: bb.maxX, y: bb.minY }, { x: bb.maxX, y: bb.maxY }, { x: bb.minX, y: bb.maxY }]
  const v = (r: Vec2[]) => r.map(p => new THREE.Vector2(p.x, -p.y)), s = new THREE.Shape(v(first))
  for (const r of b.outline.slice(1)) if (r.length >= 3) s.holes.push(new THREE.Path(v(r)))
  return s
}
export function faceGeometry(b: Board): THREE.ShapeGeometry {
  const g = new THREE.ShapeGeometry(plainShape(b), 1), pos = g.attributes.position, uv = g.attributes.uv, bb = boxOf(b), W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
  for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - bb.minX) / W, 1 - (-pos.getY(i) - bb.minY) / H)
  return g
}

interface Sheet { item: StackItem; group: THREE.Group; mats: THREE.Material[] }
/** Alle Schichten als eigene Körper; wird erst gebaut, wenn Röntgenbild oder Lagenauszug gebraucht wird. */
export class LayerStack {
  readonly group = new THREE.Group()
  readonly items: StackItem[]
  private sheets: Sheet[] = []
  private vias?: THREE.InstancedMesh
  private viaList: { x: number; z: number; r: number; a: number; b: number; blind: boolean }[] = []
  private body: THREE.Group = new THREE.Group()
  private face: THREE.ShapeGeometry
  private holeTex: THREE.CanvasTexture
  private ys: number[]
  private fromTop = true

  constructor(board: Board, style: BoardStyle, private size: number, aniso: number, maxPx = 3072) {
    this.items = stackItems(board); this.ys = explode(this.items, size, 0).y
    this.face = faceGeometry(board)
    const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, ppm = basePpm(board, maxPx), cw = Math.max(2, Math.round(W * ppm)), ch = Math.max(2, Math.round(H * ppm))
    const all = drills(board), walls = boardWalls(board, all.filter(d => d.r > 0.3), d => drillRing(d, 24))
    const canvas = () => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; const x = c.getContext('2d')!; const mm = () => x.setTransform(cw / W, 0, 0, ch / H, -bb.minX * cw / W, -bb.minY * ch / H); mm(); return { c, x, mm } }
    const punch = (x: CanvasRenderingContext2D, col: string, on: (z0: number, z1: number) => boolean) => { x.fillStyle = col; x.beginPath(); for (const d of all) { if (!on(d.z0, d.z1)) continue; const r = drillRing(d, 20); x.moveTo(r[0].x, r[0].y); for (let i = 1; i < r.length; i++) x.lineTo(r[i].x, r[i].y); x.closePath() } x.fill() }
    // Nach dem Hochladen genügt das Bild im Grafikspeicher: Sechs große Zeichenflächen kosteten sonst über 100 MB
    const tex = (c: HTMLCanvasElement) => { const t = new THREE.CanvasTexture(c); t.anisotropy = aniso; t.onUpdate = () => { t.onUpdate = () => {}; c.width = c.height = 1 }; return t }
    // Graustufen genügen als Schablone: zwei Kanäle statt vier halbieren den Grafikspeicher
    const gray = (c: HTMLCanvasElement) => { const t = tex(c); t.format = THREE.RGFormat; return t }
    const h = canvas(); h.x.fillStyle = '#fff'; h.x.fillRect(bb.minX, bb.minY, W, H); punch(h.x, '#000', () => true); this.holeTex = gray(h.c)

    this.items.forEach(item => {
      const g = new THREE.Group(), mats: THREE.Material[] = []
      const plane = (mat: THREE.Material, y = 0) => { const m = new THREE.Mesh(this.face, mat); m.rotation.x = -Math.PI / 2; m.position.y = y; g.add(m); mats.push(mat); return m }
      if (item.kind === 'copper') {
        const c = canvas(); c.x.fillStyle = '#000'; c.x.fillRect(bb.minX, bb.minY, W, H); c.x.fillStyle = c.x.strokeStyle = '#fff'
        drawArt(c.x, layerArt(board, item.layer!), undefined, '#8c8c8c')
        const mid = item.z + item.h / 2
        punch(c.x, '#000', (z0, z1) => z0 <= mid + 0.02 && z1 >= mid - 0.02)
        const cut = gray(c.c), col = copperColor(item.layer!, board.copperLayers)
        plane(new THREE.MeshStandardMaterial({ color: 0xd98f5c, metalness: 1, roughness: 0.38, alphaMap: cut, alphaTest: 0.3, side: THREE.DoubleSide }))
        plane(new THREE.MeshBasicMaterial({ color: col, alphaMap: cut, transparent: true, opacity: 0.92, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))
      } else if (item.kind === 'mask') {
        const isT = item.id === 'maskT', c = canvas(), m = MASKS[style.mask] ?? MASKS.green, s = isT ? 'F' : 'B'
        c.x.fillStyle = m.cu; c.x.fillRect(bb.minX, bb.minY, W, H)
        c.x.fillStyle = c.x.strokeStyle = m.silk; drawArt(c.x, layerArt(board, s + '.SilkS'))
        c.x.globalCompositeOperation = 'destination-out'; c.x.fillStyle = c.x.strokeStyle = '#000'; drawArt(c.x, layerArt(board, s + '.Mask'))
        punch(c.x, '#000', (z0, z1) => isT ? z0 === 0 : z1 >= board.thickness)
        const t = tex(c.c); t.colorSpace = THREE.SRGBColorSpace
        plane(new THREE.MeshStandardMaterial({ map: t, transparent: true, opacity: 0.94, alphaTest: 0.35, roughness: 0.4, side: THREE.DoubleSide }))
      } else {
        const col = item.kind === 'core' ? FR4 : '#cdbf86'
        const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85, alphaMap: this.holeTex, alphaTest: 0.5, transparent: true, opacity: 0.97, side: THREE.DoubleSide })
        plane(mat, 0); if (item.h > 0.02) plane(mat, -item.h)
        const wall = new THREE.Mesh(wallGeometry([...walls.edge, ...[...walls.of.values()].flat()].map(w => ({ ...w, y0: 0, y1: -item.h }))), new THREE.MeshStandardMaterial({ color: col, roughness: 0.9, side: THREE.DoubleSide }))
        g.add(wall); mats.push(wall.material as THREE.Material)
      }
      g.name = item.id
      this.group.add(g); this.sheets.push({ item, group: g, mats })
    })
    // Trägermaterial im Röntgenbild: kaum sichtbare Hülle mit klarer Kante
    const shell = new THREE.MeshBasicMaterial({ color: 0x8fb8a4, transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })
    for (const y of [0.01, -board.thickness - 0.01]) { const m = new THREE.Mesh(this.face, shell); m.rotation.x = -Math.PI / 2; m.position.y = y; this.body.add(m) }
    const edge = new THREE.Mesh(wallGeometry(board.outline.filter(r => r.length >= 3).map(ring => ({ ring, y0: 0, y1: -board.thickness }))), new THREE.MeshBasicMaterial({ color: 0xc8b87a, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }))
    this.body.add(edge); this.group.add(this.body)
    // Hülsen: Vias und Durchsteckpads als dünne Rohre
    for (const d of all) if (d.plated) this.viaList.push({ x: d.c.x, z: d.c.y, r: d.r + 0.02, a: d.z0, b: d.z1, blind: d.z0 > 0 || d.z1 < board.thickness })
    if (this.viaList.length) {
      this.vias = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 14, 1, true), new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.6, roughness: 0.4, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }), this.viaList.length)
      const c = new THREE.Color(), blind = new THREE.Color('#c07bff'), std = new THREE.Color('#e9c46a')
      this.viaList.forEach((v, i) => this.vias!.setColorAt(i, c.copy(v.blind ? blind : std)))
      this.vias.frustumCulled = false
      this.group.add(this.vias)
    }
  }

  /**
   * Zustand setzen: t = Auszug 0…1, xray = Röntgenfarben, layers = gezeigte Kupferlagen (null = alle), vias = Hülsen zeigen.
   * Liefert, wie weit die Bauteile oben und unten abheben.
   */
  set(t: number, xray: boolean, layers: ReadonlySet<string> | null, vias: boolean): [number, number] {
    const e = explode(this.items, this.size, t)
    this.ys = e.y
    this.sheets.forEach((s, i) => {
      const k = s.item.kind
      s.group.position.y = e.y[i]
      s.group.visible = k === 'copper' ? !layers || layers.has(s.item.layer!) : k === 'mask' ? !xray : !xray || t > 0.02
      if (k === 'copper') { s.group.children[0].visible = !xray; s.group.children[1].visible = xray }
      // Röntgenbild und Auszug zugleich: Trägerplatten bleiben als blasse Scheiben zwischen den Lagen
      if (k === 'core' || k === 'prepreg') for (const m of s.mats as THREE.MeshStandardMaterial[]) { const op = xray ? 0.16 : 0.97, tr = op < 0.99; if (m.opacity !== op) { m.opacity = op; m.transparent = tr; m.depthWrite = !xray; if (m.alphaMap) m.alphaTest = op / 2; m.needsUpdate = true } }
    })
    this.body.visible = xray && t < 0.02
    if (this.vias) {
      this.vias.visible = vias
      const m = new THREE.Matrix4(), yAt = (z: number) => {
        // Tiefe in der Platine → Höhe im Auszug: über die Kupferlage, an der die Hülse endet
        let best = 0, d = Infinity
        this.items.forEach((s, i) => { if (s.kind !== 'copper') return; const q = Math.min(Math.abs(s.z - z), Math.abs(s.z + s.h - z)); if (q < d) { d = q; best = i } })
        return e.y[best]
      }
      const memo = new Map<number, number>(), y = (z: number) => { let v = memo.get(z); if (v === undefined) memo.set(z, v = t < 0.02 ? -z : yAt(z)); return v }
      // im Auszug nur dünne Verbindungslinien, sonst verdecken Hunderte Hülsen die Lagen
      const thin = (r: number) => t < 0.02 ? r : Math.min(r, Math.max(0.09, this.size * 0.0012))
      this.viaList.forEach((v, i) => { const a = y(v.a), b = y(v.b), h = Math.max(0.01, a - b), r = thin(v.r); m.makeScale(r, h, r); m.setPosition(v.x, b + h / 2, v.z); this.vias!.setMatrixAt(i, m) })
      this.vias.instanceMatrix.needsUpdate = true
      const mat = this.vias.material as THREE.MeshStandardMaterial; mat.opacity = t > 0.02 ? 0.6 : 0.9
    }
    this.order(this.fromTop, true)
    return e.lift
  }
  /** Durchscheinende Lagen von hinten nach vorn zeichnen; top = Kamera steht über der Platine */
  order(top: boolean, force = false): void {
    if (top === this.fromTop && !force) return
    this.fromTop = top
    const n = this.sheets.length
    this.sheets.forEach((s, i) => { const o = 1 + (top ? n - i : i); s.group.children.forEach(c => { c.renderOrder = o }) }) // nur die Netze: Der Rang einer Gruppe ginge allem anderen vor
    if (this.vias) this.vias.renderOrder = 0.5
  }
  /** Beschriftungen der sichtbaren Schichten: Punkt am Plattenrand in der Mitte der Schicht */
  labels(): { y: number; text: string; id: string }[] {
    return this.sheets.flatMap((s, i) => s.group.visible ? [{ y: this.ys[i] - s.item.h / 2, text: s.item.name + (s.item.assumed ? ' (angenommen)' : ''), id: s.item.id }] : [])
  }
  dispose(): void { freeTree(this.group); this.holeTex.dispose(); this.face.dispose(); this.group.parent?.remove(this.group) }
}
