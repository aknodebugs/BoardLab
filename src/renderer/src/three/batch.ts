// Bauteile zusammengefasst zeichnen: Eine bestückte Platine besteht aus Tausenden kleiner Körper (Beinchen, Kappen, Stifte).
// Einzeln gezeichnet kostet jeder einen Aufruf der Grafikkarte und die Ansicht ruckelt. Hier werden alle Körper gleichen Materials
// zu einem Stapel; je Bauteil lassen sich Sichtbarkeit, Farbe und Durchsichtigkeit trotzdem einzeln setzen.
import * as THREE from 'three'

/** Ein Netz eines Bauteils: part = laufende Nummer des Bauteils, matrix = Lage unter der Platinen-Wurzel */
export interface BatchItem { part: number; side: 0 | 1; geo: THREE.BufferGeometry; mat: THREE.Material; matrix: THREE.Matrix4; start: number; count: number }

type Std = THREE.MeshStandardMaterial
const isStd = (m: THREE.Material): m is Std => (m as Std).isMeshStandardMaterial === true
const textured = (m: THREE.Material) => { const s = m as Std; return !!(s.map || s.alphaMap || s.normalMap || s.bumpMap || s.roughnessMap || s.metalnessMap || s.emissiveMap) }

/** Netze unter einem Objekt einsammeln (ausgeblendete Zweige nicht); base = Matrix der Platinen-Wurzel in der Welt */
export function collect(root: THREE.Object3D, base: THREE.Matrix4, part: number, side: 0 | 1, out: BatchItem[]): void {
  const inv = base.clone().invert()
  const walk = (o: THREE.Object3D) => {
    if (!o.visible) return
    const m = o as THREE.Mesh
    if (m.isMesh && m.geometry?.attributes.position) {
      const M = inv.clone().multiply(m.matrixWorld), all = (m.geometry.index ?? m.geometry.attributes.position).count
      const mats = Array.isArray(m.material) ? m.material : null
      const add = (matrix: THREE.Matrix4) => {
        if (!mats) out.push({ part, side, geo: m.geometry, mat: m.material as THREE.Material, matrix, start: 0, count: all })
        else for (const g of m.geometry.groups) { const mat = mats[g.materialIndex ?? 0]; if (mat && mat.visible) out.push({ part, side, geo: m.geometry, mat, matrix, start: g.start, count: Math.min(g.count, all - g.start) }) }
      }
      const inst = m as THREE.InstancedMesh
      if (inst.isInstancedMesh) for (let i = 0; i < inst.count; i++) { const q = new THREE.Matrix4(); inst.getMatrixAt(i, q); add(M.clone().multiply(q)) }
      else add(M)
    }
    for (const c of o.children) walk(c)
  }
  walk(root)
}

/** Schlüssel eines Materials: gleiches Aussehen = gleicher Stapel */
export function matKey(m: THREE.Material): string {
  if (!isStd(m)) return m.uuid
  // Beschriftung: gleiche Schrift = dasselbe Material (gleicher Wert, gleiche Bauform)
  if (textured(m)) return m.uuid
  const e = m.emissiveIntensity > 0 ? m.emissive.getHex() + '*' + m.emissiveIntensity : '0'
  return [m.color.getHex(THREE.LinearSRGBColorSpace), m.roughness.toFixed(2), m.metalness.toFixed(2), e, m.transparent ? m.opacity.toFixed(2) : 1, m.side, m.flatShading, m.vertexColors, m.depthWrite, m.polygonOffset ? m.polygonOffsetFactor : 0].join('|')
}
/** Material für den Stapel. Echte Lichtbrechung (transmission) zeichnete die ganze Szene ein zweites Mal – durchscheinend genügt. */
function stackMat(m: THREE.Material): THREE.Material {
  if (!isStd(m) || textured(m)) return m.clone()
  const glass = (m as THREE.MeshPhysicalMaterial).transmission > 0
  return new THREE.MeshStandardMaterial({
    color: m.color, roughness: m.roughness, metalness: m.metalness, emissive: m.emissive, emissiveIntensity: m.emissiveIntensity, side: m.side, flatShading: m.flatShading, vertexColors: m.vertexColors, depthWrite: m.depthWrite,
    transparent: m.transparent, opacity: m.opacity * (glass ? 0.92 : 1), polygonOffset: m.polygonOffset, polygonOffsetFactor: m.polygonOffsetFactor, polygonOffsetUnits: m.polygonOffsetUnits
  })
}

const seq = new Map<number, THREE.BufferAttribute>()
const whites = new Map<number, THREE.BufferAttribute>()
/** Hilfsfelder nach dem Aufbau vergessen: Die Stapel haben eigene Kopien */
const forget = () => { seq.clear(); whites.clear() }
/** Zusätzliche Eckendaten, die ein Stapel braucht: Farbe je Ecke oder Lage auf der Textur */
type Extra = '' | 'color' | 'uv'
/** Teil einer Geometrie mit Index, nur Lage, Normalen und die verlangten Eckendaten – so passen alle Netze in denselben Stapel */
function plainGeo(g: THREE.BufferGeometry, start: number, count: number, extra: Extra): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry(), pos = g.attributes.position
  if (!g.attributes.normal) g.computeVertexNormals()
  // Netze ohne Eckenfarben gelten als weiß: Ihre Farbe kommt dann vom Exemplar
  const more = !extra ? undefined : g.attributes[extra] ?? whites.get(pos.count) ?? (() => { const w = new THREE.BufferAttribute(new Float32Array(pos.count * 3).fill(1), 3); whites.set(pos.count, w); return w })()
  out.setAttribute('position', pos); out.setAttribute('normal', g.attributes.normal)
  if (more) out.setAttribute(extra, more)
  if (start === 0 && count === (g.index ?? pos).count) {
    if (g.index) out.setIndex(g.index)
    else { let s = seq.get(count); if (!s) { const a = new Uint32Array(count); for (let i = 0; i < count; i++) a[i] = i; seq.set(count, s = new THREE.BufferAttribute(a, 1)) } out.setIndex(s) }
    return out
  }
  // nur ein Teil (Netz mit mehreren Farben): die benutzten Ecken herausziehen
  const map = new Map<number, number>(), idx = new Uint32Array(count), src: number[] = []
  for (let i = 0; i < count; i++) { const v = g.index ? g.index.getX(start + i) : start + i; let n = map.get(v); if (n === undefined) { n = src.length; map.set(v, n); src.push(v) } idx[i] = n }
  const P = new Float32Array(src.length * 3), N = new Float32Array(src.length * 3), nor = g.attributes.normal
  src.forEach((v, i) => { P[i * 3] = pos.getX(v); P[i * 3 + 1] = pos.getY(v); P[i * 3 + 2] = pos.getZ(v); N[i * 3] = nor.getX(v); N[i * 3 + 1] = nor.getY(v); N[i * 3 + 2] = nor.getZ(v) })
  out.setAttribute('position', new THREE.BufferAttribute(P, 3)); out.setAttribute('normal', new THREE.BufferAttribute(N, 3)); out.setIndex(new THREE.BufferAttribute(idx, 1))
  if (more) { const k = more.itemSize, E = new Float32Array(src.length * k); src.forEach((v, i) => { for (let c = 0; c < k; c++) E[i * k + c] = more.getComponent(v, c) }); out.setAttribute(extra, new THREE.BufferAttribute(E, k)) }
  return out
}

interface Stack { mesh: THREE.BatchedMesh; ids: number[]; part: number[] }
/** Mehrere Netze als ein Stapel. mirror: Lagen sind gespiegelt, die Spiegelung steckt dann in der Gruppe statt im Netz. */
function makeStack(items: BatchItem[], mat: THREE.Material, geos: Map<string, THREE.BufferGeometry>, extra: Extra): Stack {
  const used = new Map<string, THREE.BufferGeometry>()
  let nv = 0, ni = 0
  const key = (i: BatchItem) => i.geo.id + ':' + i.start + ':' + i.count + extra
  for (const i of items) { const k = key(i); if (used.has(k)) continue; let g = geos.get(k); if (!g) geos.set(k, g = plainGeo(i.geo, i.start, i.count, extra)); used.set(k, g); nv += g.attributes.position.count; ni += g.index!.count }
  const mesh = new THREE.BatchedMesh(items.length, nv, ni, mat)
  const gid = new Map<string, number>()
  for (const [k, g] of used) gid.set(k, mesh.addGeometry(g))
  const ids: number[] = [], part: number[] = []
  for (const i of items) { const id = mesh.addInstance(gid.get(key(i))!); mesh.setMatrixAt(id, i.matrix); ids.push(id); part.push(i.part) }
  mesh.frustumCulled = false; mesh.perObjectFrustumCulled = false; mesh.sortObjects = false
  return { mesh, ids, part }
}

const FLIP = new THREE.Matrix4().makeScale(-1, 1, 1)

/** Alle Bauteile einer Platine als Stapel, getrennt nach Ober- und Unterseite (für das Abheben der Bauteile). */
export class PartStacks {
  readonly group = new THREE.Group()
  /** Bauteile der Ober- bzw. Unterseite – verschieben hebt sie ab */
  readonly sides = [new THREE.Group(), new THREE.Group()] as const
  private stacks: Stack[] = []
  private singles: { obj: THREE.Mesh; part: number }[] = []
  private items: BatchItem[] = []
  private flat = new Map<'heat' | 'ghost', { stacks: Stack[]; mat: THREE.Material[] }>()
  private hidden: Uint8Array
  private ghost: Uint8Array
  private ghostOp = 0.18
  private heat: THREE.Color[] | null = null
  /** kleinster und größter Punkt über der Platine je Seite */
  readonly reach: [number, number] = [0, 0]

  constructor(items: BatchItem[], private nParts: number, thickness: number) {
    this.group.add(...this.sides)
    this.hidden = new Uint8Array(nParts); this.ghost = new Uint8Array(nParts)
    this.items = items
    const byMat = new Map<string, { mat: THREE.Material; side: 0 | 1; flip: boolean; list: BatchItem[] }>()
    const v = new THREE.Vector3()
    for (const i of items) {
      i.geo.boundingBox ?? i.geo.computeBoundingBox()
      const bb = i.geo.boundingBox!
      for (let c = 0; c < 8; c++) { v.set(c & 1 ? bb.max.x : bb.min.x, c & 2 ? bb.max.y : bb.min.y, c & 4 ? bb.max.z : bb.min.z).applyMatrix4(i.matrix); if (v.y > this.reach[0]) this.reach[0] = v.y; if (-thickness - v.y > this.reach[1]) this.reach[1] = -thickness - v.y }
      if (!isStd(i.mat)) { this.single(i); continue }
      // gespiegelte Lage (Unterseite): Die Grafikkarte kennt die Umlaufrichtung nur je Netz, darum eigener, gespiegelter Stapel
      const flip = i.matrix.determinant() < 0, k = matKey(i.mat) + '|' + i.side + '|' + flip
      let e = byMat.get(k); if (!e) byMat.set(k, e = { mat: i.mat, side: i.side, flip, list: [] }); e.list.push(i)
    }
    const geos = new Map<string, THREE.BufferGeometry>()
    for (const e of byMat.values()) {
      // eine Schrift, die nur ein- oder zweimal vorkommt, lohnt keinen Stapel
      if (textured(e.mat) && e.list.length < 3) { e.list.forEach(i => this.single(i)); continue }
      const s = makeStack(e.flip ? e.list.map(i => ({ ...i, matrix: FLIP.clone().multiply(i.matrix) })) : e.list, stackMat(e.mat), geos, textured(e.mat) ? 'uv' : (e.mat as Std).vertexColors ? 'color' : '')
      if (e.flip) s.mesh.scale.x = -1
      s.mesh.castShadow = !e.mat.transparent; s.mesh.receiveShadow = !textured(e.mat); s.mesh.renderOrder = e.mat.transparent ? 1 : 0
      this.sides[e.side].add(s.mesh); this.stacks.push(s)
    }
    forget()
  }

  /**
   * Netz mit Textur (Beschriftung) oder eigenem Material: einzeln zeichnen. Ohne Schatten: Im Schattenbild teilen sich alle Netze ein
   * Material, und das hielte die Textur einer Beschriftung fest, auch wenn die Platine längst gewechselt hat.
   */
  private single(i: BatchItem) {
    const m = new THREE.Mesh(i.geo, i.mat)
    m.renderOrder = i.mat.transparent ? 1 : 0
    m.matrixAutoUpdate = false; m.matrix.copy(i.matrix); m.matrixWorldNeedsUpdate = true
    if (i.start > 0 || i.count < (i.geo.index ?? i.geo.attributes.position).count) { const g = plainGeo(i.geo, i.start, i.count, textured(i.mat) ? 'uv' : (i.mat as Std).vertexColors ? 'color' : ''); m.geometry = g; m.userData.own = true }
    this.sides[i.side].add(m); this.singles.push({ obj: m, part: i.part })
  }

  /** Farbloser Zweitstapel mit allen Körpern (Wärmebild, Abblenden): entsteht erst, wenn er gebraucht wird */
  private flatOf(kind: 'heat' | 'ghost') {
    let f = this.flat.get(kind)
    if (f) return f
    const stacks: Stack[] = [], mats: THREE.Material[] = [], geos = new Map<string, THREE.BufferGeometry>()
    for (const side of [0, 1] as const) for (const flip of [false, true]) {
      const list = this.items.filter(i => i.side === side && (i.matrix.determinant() < 0) === flip && !textured(i.mat))
      if (!list.length) continue
      let mat: THREE.Material, s: Stack
      if (kind === 'heat') {
        mat = new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0 })
        // Eigenleuchten in der Teilefarbe, damit die Farbskala auch im Schatten ablesbar bleibt
        mat.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * 0.3;') }
        mat.customProgramCacheKey = () => 'waerme'
        mats.push(mat)
      } else {
        // erst nur die Tiefe, dann die Farbe: So sieht man von jedem abgeblendeten Teil nur die vorderste Fläche
        const depth = new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }), col = new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0, transparent: true, opacity: this.ghostOp, depthWrite: false, vertexColors: true })
        mats.push(depth, col); mat = col
      }
      s = makeStack(flip ? list.map(i => ({ ...i, matrix: FLIP.clone().multiply(i.matrix) })) : list, mat, geos, kind === 'ghost' ? 'color' : '')
      if (flip) s.mesh.scale.x = -1
      const white = new THREE.Color(1, 1, 1)
      list.forEach((i, k) => s.mesh.setColorAt(s.ids[k], kind === 'ghost' && isStd(i.mat) ? i.mat.color : white))
      if (kind === 'ghost') { s.mesh.geometry.addGroup(0, Infinity, 0); s.mesh.geometry.addGroup(0, Infinity, 1); (s.mesh as THREE.Mesh).material = mats.slice(-2); s.mesh.renderOrder = 20 }
      s.mesh.castShadow = kind === 'heat'; s.mesh.receiveShadow = kind === 'heat'
      this.sides[side].add(s.mesh); stacks.push(s)
    }
    f = { stacks, mat: mats }
    this.flat.set(kind, f); forget()
    return f
  }

  private apply() {
    const heat = !!this.heat, any = this.ghost.some(g => g)
    const show = (s: Stack, on: (p: number) => boolean) => { let n = 0; s.ids.forEach((id, k) => { const v = on(s.part[k]); s.mesh.setVisibleAt(id, v); if (v) n++ }); s.mesh.visible = n > 0 }
    for (const s of this.stacks) show(s, p => !heat && !this.hidden[p] && !this.ghost[p])
    for (const s of this.singles) s.obj.visible = !heat && !this.hidden[s.part] && !this.ghost[s.part]
    if (heat) for (const s of this.flatOf('heat').stacks) { show(s, p => !this.hidden[p] && !this.ghost[p]); s.ids.forEach((id, k) => s.mesh.setColorAt(id, this.heat![s.part[k]] ?? GREY)) }
    else for (const s of this.flat.get('heat')?.stacks ?? []) s.mesh.visible = false
    if (any) { const f = this.flatOf('ghost'); for (const s of f.stacks) { show(s, p => !this.hidden[p] && !!this.ghost[p]); if (heat) s.ids.forEach((id, k) => s.mesh.setColorAt(id, this.heat![s.part[k]] ?? GREY)) } for (const m of f.mat) if (m.colorWrite) m.opacity = this.ghostOp }
    else for (const s of this.flat.get('ghost')?.stacks ?? []) s.mesh.visible = false
  }

  /** Bauteile ausblenden: on(i) = zeigen? */
  setVisible(on: (i: number) => boolean): void { for (let i = 0; i < this.nParts; i++) this.hidden[i] = on(i) ? 0 : 1; this.apply() }
  /** Bauteile abblenden: dim(i) = durchscheinend mit der angegebenen Deckkraft zeigen */
  setGhost(dim: (i: number) => boolean, opacity: number): void { for (let i = 0; i < this.nParts; i++) this.ghost[i] = dim(i) ? 1 : 0; this.ghostOp = opacity; this.apply() }
  /** Eine Farbe je Bauteil (Wärmebild); null = eigene Farben */
  setColors(c: THREE.Color[] | null): void { this.heat = c; this.apply() }
  /** alles in einem Schritt setzen (nach dem Neuaufbau) */
  state(visible: (i: number) => boolean, dim: (i: number) => boolean, opacity: number, colors: THREE.Color[] | null): void {
    for (let i = 0; i < this.nParts; i++) { this.hidden[i] = visible(i) ? 0 : 1; this.ghost[i] = dim(i) ? 1 : 0 }
    this.ghostOp = opacity; this.heat = colors; this.apply()
  }

  /** abgeblendete Teile kurz aus dem Bild nehmen (sie werfen keinen Schatten) */
  withoutGhosts(run: () => void): void { const g = (this.flat.get('ghost')?.stacks ?? []).filter(s => s.mesh.visible); g.forEach(s => { s.mesh.visible = false }); run(); g.forEach(s => { s.mesh.visible = true }) }

  get drawCalls(): number { return this.stacks.length + this.singles.length }

  dispose(): void {
    for (const s of [...this.stacks, ...[...this.flat.values()].flatMap(f => f.stacks)]) { s.mesh.parent?.remove(s.mesh); s.mesh.dispose(); const m = s.mesh.material as THREE.Material | THREE.Material[]; for (const x of Array.isArray(m) ? m : [m]) x.dispose() }
    for (const f of this.flat.values()) for (const m of f.mat) m.dispose()
    // Geometrie und Texturen einzeln gezeichneter Netze gehören den Bauteilen, hier nur die eigenen Ausschnitte
    for (const s of this.singles) { s.obj.parent?.remove(s.obj); if (s.obj.userData.own) s.obj.geometry.dispose() }
    this.stacks = []; this.singles = []; this.flat.clear(); this.items = []
    this.group.parent?.remove(this.group)
  }
}
const GREY = new THREE.Color(0x777777)
