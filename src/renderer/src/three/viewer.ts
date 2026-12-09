import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import type { Board, Footprint, Model3D, Vec2 } from '@core/model'
import { classify, type PkgInfo } from '@core/packages'
import type { ThermalResult } from '@core/thermal/solver'
import type { CurrentResult, LayerField } from '@core/current/solver'
import type { TrackFlow } from '@core/current/flow'
import { add, arcPoints, rotate } from '@core/geom'
import { paintSide, VIA_HOLES, type BoardStyle, type PaintRegion } from './paint'
import { buildPart } from './parts'
import { flowColor, turbo } from './colormap'

/** Was die 3D-Ansicht im Schritt „Strom & Wärme" an Strömen zeigt */
export interface CurrentView {
  results: CurrentResult[]
  tracks: TrackFlow[]
  mode: 'j' | 'i' | 'v'
  /** 'outer' = Ober- und Unterseite, sonst Name einer Kupferlage (auch Innenlage) */
  layer: string
  flow: boolean
  /** hervorgehobenes Netz ('' = keins) */
  sel: string
  marks: { at: Vec2; r: number; role: 'source' | 'load' | 'part'; side: 'top' | 'bottom' | 'both' }[]
  /** Vias mit Strom: Ring nach Auslastung q (Strom / Belastbarkeit, fehlt bei Durchsteck-Pads); label = Schild am höchstbelasteten */
  vias?: { at: Vec2; r: number; q?: number; label?: string }[]
  /** Skalenende: Stromdichte A/mm², Strom A, Spannungsabfall V */
  max: { j: number; i: number; v: number }
  /** Wärmebild liegt darunter */
  underlay: boolean
}

interface PartEntry { f: Footprint; pk: PkgInfo; group: THREE.Group; center: Vec2; alt?: THREE.Group }
/** Wärmekarte des Gehäuses (Gehäuse-Lage, mm, °C) */
export interface CaseHeatView {
  min: [number, number, number]; max: [number, number, number]
  faces: Record<'top' | 'bottom' | 'front' | 'back' | 'left' | 'right', number>
  spots: { x: number; y: number; z: number; r: number; t: number }[]
  lo: number; hi: number
}
export interface StepMeshData { position: Float32Array; normal?: Float32Array; index: Uint32Array; color: [number, number, number]; groups: { start: number; count: number; color: [number, number, number] }[] }

export class Viewer {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  onSelect: (ref: string | null) => void = () => {}
  onPickNet: (net: string) => void = () => {}

  /** Netz des Pads oder der Leiterbahn an einer Board-Koordinate. */
  private netAt(x: number, y: number, layer: string): string | undefined {
    const b = this.board!
    let best = 0, bd = Infinity
    for (const f of b.footprints) for (const p of f.pads) {
      if (!p.net || !p.layers.includes(layer)) continue
      const d = Math.hypot(p.at.x - x, p.at.y - y) - Math.max(p.size.x, p.size.y) / 2
      if (d < 0.25 && d < bd) { bd = d; best = p.net }
    }
    if (!best) for (const t of b.tracks) {
      if (!t.net || t.layer !== layer) continue
      const dx = t.b.x - t.a.x, dy = t.b.y - t.a.y, l2 = dx * dx + dy * dy
      const u = l2 ? Math.max(0, Math.min(1, ((x - t.a.x) * dx + (y - t.a.y) * dy) / l2)) : 0
      const d = Math.hypot(x - (t.a.x + u * dx), y - (t.a.y + u * dy)) - t.w / 2
      if (d < 0.3 && d < bd) { bd = d; best = t.net }
    }
    return best ? b.nets[best] : undefined
  }

  private root = new THREE.Group()
  private boardGroup = new THREE.Group()
  private partsGroup = new THREE.Group()
  private overlayGroup = new THREE.Group()
  private labelGroup = new THREE.Group()
  private parts: PartEntry[] = []
  private board?: Board
  private style: BoardStyle = { mask: 'green', finish: 'enig' }
  private topMat?: THREE.MeshStandardMaterial
  private botMat?: THREE.MeshStandardMaterial
  private selBox?: THREE.BoxHelper
  private overlayTex?: THREE.DataTexture
  private overlayMats: THREE.MeshBasicMaterial[] = []
  private thermalMats = new Map<string, THREE.MeshStandardMaterial>()
  private origMats = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()
  private thermalOn = false
  private dirty = true
  private raf = 0
  private ro: ResizeObserver
  private key: THREE.DirectionalLight
  private size = 60
  private plain?: THREE.Shape
  private ground?: THREE.Mesh
  /** zuletzt gewählte Draufsicht, solange der Nutzer die Kamera nicht bewegt hat */
  private fitKind?: 'top' | 'bottom'

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    el.appendChild(this.renderer.domElement)

    const pmrem = new THREE.PMREMGenerator(this.renderer)
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.03).texture
    this.scene.environmentIntensity = 0.9

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 6000)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.zoomToCursor = true
    this.controls.addEventListener('change', () => { this.dirty = true; this.scheduleDetail() })
    this.controls.addEventListener('start', () => { this.fitKind = undefined })

    this.key = new THREE.DirectionalLight(0xffffff, 2.2)
    this.key.castShadow = true
    this.key.shadow.mapSize.set(4096, 4096)
    this.key.shadow.bias = -0.0004
    this.key.shadow.normalBias = 0.02
    this.scene.add(this.key, this.key.target)
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.5); fill.position.set(-60, 40, -80); this.scene.add(fill)

    this.root.add(this.boardGroup, this.partsGroup, this.overlayGroup, this.labelGroup)
    this.scene.add(this.root)

    // Klick = Auswahl (nur wenn nicht gezogen wurde)
    let down: { x: number; y: number } | null = null
    const dom = this.renderer.domElement
    dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY } })
    dom.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
      const r = dom.getBoundingClientRect()
      const ray = new THREE.Raycaster()
      ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
      if (this.pickCase(ray)) return
      if (this.onBoardPoint) { const h = this.boardPoint(ray); if (h && this.onBoardPoint('click', h.pt, h.layer, { x: e.clientX, y: e.clientY })) return }
      const hit = ray.intersectObjects(this.partsGroup.visible ? [this.partsGroup, this.modelsGroup] : [], true).filter(h => { let q: THREE.Object3D | null = h.object; while (q) { if (!q.visible) return false; q = q.parent } return true })[0]
      let o: THREE.Object3D | null = hit?.object ?? null
      while (o && !o.userData.ref) o = o.parent
      this.onSelect(o ? o.userData.ref as string : null)
      // kein Bauteil getroffen: Netz unter dem Mauszeiger bestimmen (Pad oder Leiterbahn)
      if (!o && this.board) {
        const T = this.board.thickness, above = this.camera.position.y >= -T / 2
        const pt = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), above ? 0 : T), new THREE.Vector3())
        if (pt) { const net = this.netAt(pt.x - this.root.position.x, pt.z - this.root.position.z, above ? 'F.Cu' : 'B.Cu'); if (net) this.onPickNet(net) }
      }
    })

    // Maus über der Platine (für Hinweise zu Bahnen und Pads), höchstens einmal je Bild
    let moveAt: PointerEvent | null = null
    dom.addEventListener('pointermove', e => {
      if (!this.onBoardPoint || e.buttons) return
      if (!moveAt) requestAnimationFrame(() => {
        const ev = moveAt; moveAt = null
        if (!ev || !this.onBoardPoint) return
        const r = dom.getBoundingClientRect()
        const ray = new THREE.Raycaster()
        ray.setFromCamera(new THREE.Vector2((ev.clientX - r.left) / r.width * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), this.camera)
        const h = this.boardPoint(ray)
        this.onBoardPoint('move', h?.pt ?? null, h?.layer ?? '', { x: ev.clientX, y: ev.clientY })
      })
      moveAt = e
    })
    dom.addEventListener('pointerleave', e => { moveAt = null; this.onBoardPoint?.('move', null, '', { x: e.clientX, y: e.clientY }) })

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(el)
    this.resize()
    const loop = (now = 0) => {
      this.raf = requestAnimationFrame(loop)
      const dt = Math.min(0.05, (now - this.lastT) / 1000); this.lastT = now
      if (this.flow && this.curGroup.visible) { this.stepFlow(dt); this.dirty = true }
      if (this.controls.update() || this.dirty) { this.dirty = false; this.updateGround(); this.renderer.render(this.scene, this.camera) }
    }
    loop()
  }

  /**
   * Schattenfänger nur bei Blick von schräg oben zeigen: Von der Seite wird die Ebene zu einem harten dunklen
   * Streifen, der von der Platine abgesetzt wirkt; von unten gehört dort gar kein Schatten hin.
   */
  private updateGround() {
    const g = this.ground
    if (!g) return
    const off = this.camera.position.clone().sub(this.controls.target)
    const el = off.y / Math.max(1e-6, off.length()) // sin(Höhenwinkel): 1 = senkrecht von oben
    const above = this.camera.position.y > g.getWorldPosition(new THREE.Vector3()).y
    const k = above ? THREE.MathUtils.smoothstep(el, 0.45, 0.8) : 0
    const mat = g.material as THREE.ShadowMaterial
    mat.opacity = 0.22 * k
    g.visible = k > 0.01
  }

  dispose() { cancelAnimationFrame(this.raf); this.ro.disconnect(); this.renderer.dispose(); this.renderer.domElement.remove() }
  invalidate() { this.dirty = true }
  private resize() {
    const w = Math.max(50, this.el.clientWidth), h = Math.max(50, this.el.clientHeight)
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
    // Draufsicht noch unberührt: bei geänderter Fenstergröße neu einpassen (Panel war beim Laden evtl. anders groß)
    if (this.fitKind && this.board) this.view(this.fitKind)
    this.dirty = true; this.scheduleDetail()
  }

  // ---------- Board ----------
  setBoard(board: Board, style: BoardStyle) {
    this.board = board; this.style = style
    this.dropDetail()
    this.clear(this.boardGroup); this.clear(this.partsGroup); this.clear(this.overlayGroup); this.clear(this.labelGroup)
    for (const c of [...this.modelsGroup.children]) this.modelsGroup.remove(c)
    for (const g of this.modelGeo.values()) for (const x of g) { x.geo.dispose(); x.mats.forEach(m => m.dispose()) }
    this.modelGeo.clear()
    this.parts = []; this.origMats.clear(); this.thermalOn = false; this.overlayTex = undefined; this.overlayMats = []
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox = undefined }
    const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY
    const cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2
    this.root.position.set(-cx, 0, -cy)
    this.size = Math.max(W, H)
    const T = board.thickness

    // Kontur + Bohrungen
    const toPath = (pts: Vec2[], P: THREE.Path) => { P.moveTo(pts[0].x, -pts[0].y); for (let i = 1; i < pts.length; i++) P.lineTo(pts[i].x, -pts[i].y); P.closePath(); return P }
    const shape = toPath(board.outline[0], new THREE.Shape()) as THREE.Shape
    const plain = toPath(board.outline[0], new THREE.Shape()) as THREE.Shape
    for (let i = 1; i < board.outline.length; i++) { shape.holes.push(toPath(board.outline[i], new THREE.Path())); plain.holes.push(toPath(board.outline[i], new THREE.Path())) }
    const barrels: { x: number; y: number; r: number }[] = []
    const circle = (x: number, y: number, r: number) => { const p = new THREE.Path(); p.absarc(x, -y, r, 0, Math.PI * 2, true); shape.holes.push(p) }
    for (const f of board.footprints) for (const p of f.pads) {
      if (!p.drill) continue
      const d = Math.min(p.drill.d, p.drill.w ?? p.drill.d), long = Math.max(p.drill.d, p.drill.w ?? p.drill.d)
      if (long > d + 0.05) {
        const alongX = p.drill.d >= (p.drill.w ?? 0)
        const dir = rotate(alongX ? { x: 1, y: 0 } : { x: 0, y: 1 }, p.rot), a = (long - d) / 2, r = d / 2
        const ang = Math.atan2(-dir.y, dir.x)
        const P = new THREE.Path()
        P.absarc(p.at.x + dir.x * a, -(p.at.y + dir.y * a), r, ang - Math.PI / 2, ang + Math.PI / 2, false)
        P.absarc(p.at.x - dir.x * a, -(p.at.y - dir.y * a), r, ang + Math.PI / 2, ang + Math.PI * 1.5, false)
        P.closePath(); shape.holes.push(P)
      } else { circle(p.at.x, p.at.y, d / 2); if (p.type === 'thru') barrels.push({ x: p.at.x, y: p.at.y, r: d / 2 }) }
    }
    if (board.vias.length <= VIA_HOLES) for (const v of board.vias) if (v.drill > 0) { circle(v.at.x, v.at.y, v.drill / 2); barrels.push({ x: v.at.x, y: v.at.y, r: v.drill / 2 }) }

    // Bohrungen rund genug für die Nahansicht; bei sehr vielen Löchern gröber (Triangulierung wird sonst langsam)
    const seg = shape.holes.length > 600 ? 16 : shape.holes.length > 250 ? 24 : 40
    const face = new THREE.ShapeGeometry(shape, seg)
    const pos = face.attributes.position, uv = face.attributes.uv
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - bb.minX) / W, 1 - (-pos.getY(i) - bb.minY) / H)
    this.topMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1 })
    this.botMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, side: THREE.BackSide })
    const top = new THREE.Mesh(face, this.topMat); top.rotation.x = -Math.PI / 2; top.receiveShadow = true
    const bot = new THREE.Mesh(face, this.botMat); bot.rotation.x = -Math.PI / 2; bot.position.y = -T; bot.receiveShadow = true
    // ExtrudeGeometry richtet die Bohrungen nur dann neu aus, wenn es die Außenkontur umdrehen muss – ist die Kontur
    // schon im Uhrzeigersinn, bleiben im Uhrzeigersinn gezeichnete Bohrungen falsch herum und ihre Lochwände zeigen
    // nach innen ins Material (Backface-Culling: Wände unsichtbar, man sieht durch das Loch). Darum Umlaufsinn selbst festlegen.
    const pts = shape.extractPoints(seg)
    const outer = THREE.ShapeUtils.isClockWise(pts.shape) ? pts.shape : [...pts.shape].reverse()
    const wall = new THREE.Shape(outer)
    for (const h of pts.holes) wall.holes.push(new THREE.Path(THREE.ShapeUtils.isClockWise(h) ? [...h].reverse() : h))
    const edge = new THREE.Mesh(new THREE.ExtrudeGeometry(wall, { depth: T, bevelEnabled: false, curveSegments: 1 }),
      [new THREE.MeshBasicMaterial({ visible: false }), new THREE.MeshStandardMaterial({ color: 0x7d7448, roughness: 0.85 })])
    edge.rotation.x = -Math.PI / 2; edge.position.y = -T; edge.castShadow = true
    this.boardGroup.add(top, bot, edge)
    if (barrels.length) {
      const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, seg * 2, 1, true), new THREE.MeshStandardMaterial({ color: style.finish === 'enig' ? 0xb48a35 : 0xaeb2b5, metalness: 1, roughness: 0.4, side: THREE.BackSide }), barrels.length)
      const m = new THREE.Matrix4()
      barrels.forEach((b, i) => { m.makeScale(b.r * 0.98, T, b.r * 0.98); m.setPosition(b.x, -T / 2, b.y); inst.setMatrixAt(i, m) })
      this.boardGroup.add(inst)
    }
    // Schattenfänger dicht unter der Platine; wird je nach Blickwinkel ausgeblendet (siehe updateGround)
    const gap = Math.max(2, Math.min(8, this.size * 0.06))
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(this.size * 8, this.size * 8), new THREE.ShadowMaterial({ opacity: 0.22, depthWrite: false }))
    ground.rotation.x = -Math.PI / 2; ground.position.set(cx, -T - gap, cy); ground.receiveShadow = true; ground.renderOrder = -1
    this.boardGroup.add(ground)
    this.ground = ground
    this.paint()

    this.plain = plain
    this.setCurrents(null)
    this.setCanvasOverlay(null, null)
    // Wärmebild-Ebenen (oben und unten)
    const og = new THREE.ShapeGeometry(plain, 16)
    for (const side of [0, 1]) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.86, depthWrite: false, toneMapped: false, side: side ? THREE.BackSide : THREE.FrontSide })
      const mesh = new THREE.Mesh(og, mat); mesh.rotation.x = -Math.PI / 2; mesh.position.y = side ? -T - 0.03 : 0.03; mesh.renderOrder = 2
      this.overlayGroup.add(mesh); this.overlayMats.push(mat)
    }
    this.overlayGroup.visible = false

    // Bauteile
    for (const f of board.footprints) {
      if (f.dnp) continue
      const pk = classify(f)
      if (pk.kind === 'none') continue
      let g: THREE.Group
      try { g = buildPart(f, pk, { thickness: T, isGnd: n => /^\/?(GND|AGND|DGND|PGND|VSS|0V)/i.test(board.nets[n] ?? '') }) } catch (e) { console.warn('Bauteil', f.ref, e); continue }
      g.position.set(f.at.x, f.side === 'bottom' ? -T : 0, f.at.y)
      g.rotation.y = f.rot * Math.PI / 180
      if (f.side === 'bottom') g.scale.y = -1
      g.userData.ref = f.ref
      this.partsGroup.add(g)
      this.parts.push({ f, pk, group: g, center: add(rotate({ x: pk.cx, y: pk.cy }, f.rot), f.at) })
    }

    // Licht und Kamera an Platinengröße anpassen
    const s = this.size
    this.key.position.set(s * 0.55, s * 1.5, s * 0.75); this.key.target.position.set(0, 0, 0)
    this.key.updateMatrixWorld(); this.key.target.updateMatrixWorld()
    // Schattenkamera eng um Platine, Bauteile und Fänger legen: höhere Auflösung, weniger Akne/Peter-Panning
    const sc = this.key.shadow.camera
    const lv = new THREE.Matrix4().lookAt(this.key.position, this.key.target.position, new THREE.Vector3(0, 1, 0))
    lv.setPosition(this.key.position).invert()
    this.root.updateMatrixWorld(true)
    const wb = new THREE.Box3().setFromObject(this.partsGroup)
    wb.expandByPoint(new THREE.Vector3(-W / 2, 5, -H / 2)).expandByPoint(new THREE.Vector3(W / 2, -T - gap, H / 2))
    const lb = new THREE.Box3(), v = new THREE.Vector3()
    for (const x of [wb.min.x, wb.max.x]) for (const z of [wb.min.z, wb.max.z]) for (const y of [wb.min.y, wb.max.y]) lb.expandByPoint(v.set(x, y, z).applyMatrix4(lv))
    const pad = s * 0.08
    sc.left = lb.min.x - pad; sc.right = lb.max.x + pad; sc.bottom = lb.min.y - pad; sc.top = lb.max.y + pad
    sc.near = Math.max(0.1, -lb.max.z - pad); sc.far = -lb.min.z + s * 0.5; sc.updateProjectionMatrix()
    this.key.shadow.needsUpdate = true
    this.controls.minDistance = s * 0.08; this.controls.maxDistance = s * 8
    // Standard: senkrecht von oben, Platinenkanten parallel zum Bildschirm (wie "Oben")
    this.view('top')
  }

  private paint() {
    if (!this.board || !this.topMat || !this.botMat) return
    const maxPx = Math.min(8192, this.renderer.capabilities.maxTextureSize)
    const aniso = this.renderer.capabilities.getMaxAnisotropy()
    for (const [side, mat] of [['top', this.topMat], ['bottom', this.botMat]] as const) {
      const p = paintSide(this.board, side, this.style, maxPx)
      const tex = (c: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(c); t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t }
      for (const k of ['map', 'roughnessMap', 'metalnessMap', 'bumpMap'] as const) mat[k]?.dispose()
      mat.map = tex(p.color, true)
      const orm = tex(p.orm, false)
      mat.roughnessMap = orm; mat.metalnessMap = orm
      mat.bumpMap = tex(p.bump, false); mat.bumpScale = 2.2
      mat.needsUpdate = true
      this.basePpm = p.ppm
    }
    this.dirty = true
    this.dropDetail(); this.scheduleDetail()
  }
  setStyle(style: BoardStyle) { this.style = style; this.paint() }

  // ---------- Nahansicht: sichtbaren Ausschnitt in Bildschirmauflösung nachzeichnen ----------
  private basePpm = 64
  private detail?: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; key: string }
  private detailTimer = 0
  private scheduleDetail() { clearTimeout(this.detailTimer); this.detailTimer = window.setTimeout(() => this.updateDetail(), 220) }
  private dropDetail() {
    if (!this.detail) return
    this.detail.mesh.parent?.remove(this.detail.mesh); this.detail.mesh.geometry.dispose()
    for (const k of ['map', 'roughnessMap', 'bumpMap'] as const) this.detail.mat[k]?.dispose()
    this.detail.mat.dispose(); this.detail = undefined; this.dirty = true
  }
  /** Ausschnitt und nötige Auflösung aus der Kamera bestimmen; ist die Grundtextur fein genug, gibt es keine Auflage. */
  private updateDetail() {
    const b = this.board
    if (!b || !this.topMat) return
    const T = b.thickness, top = this.camera.position.y >= -T / 2
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), top ? 0 : T)
    const ray = new THREE.Raycaster(), hit = new THREE.Vector3()
    const rx = this.root.position.x, rz = this.root.position.z
    const pts: { x: number; y: number; d: number }[] = []
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      ray.setFromCamera(new THREE.Vector2(i / 3 - 1, j / 3 - 1), this.camera)
      if (ray.ray.intersectPlane(plane, hit)) pts.push({ x: hit.x - rx, y: hit.z - rz, d: hit.distanceTo(this.camera.position) })
    }
    if (!pts.length) { this.dropDetail(); return }
    // Bildschirmpixel je mm an der nächsten sichtbaren Stelle
    const hPx = this.renderer.domElement.height, tanHalf = Math.tan(this.camera.fov * Math.PI / 360)
    const need = hPx / (2 * Math.min(...pts.map(p => p.d)) * tanHalf)
    if (need <= this.basePpm * 1.3) { this.dropDetail(); return }
    const bb = b.bbox, maxPx = Math.min(3072, this.renderer.capabilities.maxTextureSize)
    const ppm = Math.min(need * 1.1, 2000)
    let x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y))
    const mx = (x1 - x0) * 0.12, my = (y1 - y0) * 0.12
    x0 = Math.max(bb.minX, x0 - mx); x1 = Math.min(bb.maxX, x1 + mx); y0 = Math.max(bb.minY, y0 - my); y1 = Math.min(bb.maxY, y1 + my)
    // schräger Blick: Ausschnitt um die Bildmitte begrenzen, damit die Auflösung reicht
    const side = maxPx / ppm
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera)
    const c = ray.ray.intersectPlane(plane, hit) ? { x: hit.x - rx, y: hit.z - rz } : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
    if (x1 - x0 > side) { x0 = Math.max(x0, c.x - side / 2); x1 = Math.min(x1, x0 + side) }
    if (y1 - y0 > side) { y0 = Math.max(y0, c.y - side / 2); y1 = Math.min(y1, y0 + side) }
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) { this.dropDetail(); return }
    const r: PaintRegion = { x0, y0, x1, y1 }
    const px = Math.round(Math.min(maxPx, Math.max(x1 - x0, y1 - y0) * ppm))
    if (px / Math.max(x1 - x0, y1 - y0) <= this.basePpm * 1.3) { this.dropDetail(); return }
    const key = [top, ...[x0, y0, x1, y1].map(v => v.toFixed(2)), px, this.style.mask, this.style.finish].join('|')
    if (this.detail?.key === key) return
    const p = paintSide(b, top ? 'top' : 'bottom', this.style, px, r)
    const aniso = this.renderer.capabilities.getMaxAnisotropy()
    const tex = (cv: HTMLCanvasElement, srgb: boolean) => { const t = new THREE.CanvasTexture(cv); t.anisotropy = aniso; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t }
    this.dropDetail()
    const orm = tex(p.orm, false)
    const mat = new THREE.MeshStandardMaterial({
      map: tex(p.color, true), roughnessMap: orm, metalnessMap: orm, bumpMap: tex(p.bump, false), bumpScale: 2.2,
      roughness: 1, metalness: 1, alphaTest: 0.5, side: top ? THREE.FrontSide : THREE.BackSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
    })
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), mat)
    mesh.rotation.x = -Math.PI / 2; mesh.position.set((x0 + x1) / 2, top ? 0.0005 : -T - 0.0005, (y0 + y1) / 2); mesh.receiveShadow = true
    this.boardGroup.add(mesh)
    this.detail = { mesh, mat, key }
    this.dirty = true
  }
  setPartsVisible(v: boolean) { this.partsGroup.visible = v; this.labelGroup.visible = v && this.thermalOn; this.modelsGroup.visible = v && this.realOn; this.dirty = true }

  view(kind: 'iso' | 'top' | 'bottom' | 'front') {
    const s = this.size
    const d = s * 2.05
    this.controls.target.set(0, 0, 0)
    this.fitKind = kind === 'top' || kind === 'bottom' ? kind : undefined
    if (kind === 'top' || kind === 'bottom') {
      // senkrecht auf die Platine, Kanten parallel zum Bildrand, Platine füllt das Bild mit etwas Rand
      const bb = this.board?.bbox, W = bb ? bb.maxX - bb.minX : s, H = bb ? bb.maxY - bb.minY : s
      const tan = Math.tan(this.camera.fov * Math.PI / 360), m = 1.12
      const fit = Math.max(H * m / 2 / tan, W * m / 2 / (tan * this.camera.aspect)) + (this.board?.thickness ?? 1.6)
      const T = this.board?.thickness ?? 0
      if (kind === 'bottom') this.controls.target.set(0, -T, 0)
      this.camera.position.set(0, kind === 'top' ? fit : -T - fit, 1e-4 * fit)
    }
    else {
      // Schrägansichten: Hüllkugel der Platine (mit Bauteilhöhe) passt ganz ins Bild – auch im schmalen Fenster
      const bb = this.board?.bbox, W = bb ? bb.maxX - bb.minX : s, H = bb ? bb.maxY - bb.minY : s
      const r = 0.5 * Math.hypot(W + 16, H + 16, 12)   // Stecker ragen oft über den Rand
      const vh = this.camera.fov * Math.PI / 360, hh = Math.atan(Math.tan(vh) * this.camera.aspect)
      const dist = Math.max(r / Math.sin(Math.min(vh, hh)) * 1.05, d * 0.5)
      const dir = kind === 'front' ? new THREE.Vector3(0, 0.28, 0.95) : new THREE.Vector3(-0.42, 0.62, 0.66)
      this.camera.position.copy(dir.normalize().multiplyScalar(dist))
    }
    this.camera.up.set(0, 1, 0)
    this.controls.update(); this.dirty = true
  }

  select(ref: string | null) {
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox.dispose(); this.selBox = undefined }
    const p = ref ? this.parts.find(e => e.f.ref === ref) : undefined
    if (p) { this.selBox = new THREE.BoxHelper(this.realOn && p.alt ? p.alt : p.group, 0x4cc2ff); this.scene.add(this.selBox) }
    this.dirty = true
  }
  focus(ref: string) {
    const p = this.parts.find(e => e.f.ref === ref)
    if (!p) return
    const c = new THREE.Box3().setFromObject(this.realOn && p.alt ? p.alt : p.group).getCenter(new THREE.Vector3())
    const off = this.camera.position.clone().sub(this.controls.target)
    const dist = Math.max(this.size * 0.35, Math.max(p.pk.l, p.pk.w) * 6)
    this.controls.target.copy(c); this.camera.position.copy(c).add(off.setLength(dist))
    this.fitKind = undefined
    this.dirty = true
  }

  /** Gegenstecker mit Kabeln an den genannten Steckverbindern einblenden. */
  setPlugged(refs: Set<string>) {
    for (const p of this.parts) { const plug = p.group.getObjectByName('plug'); if (plug) plug.visible = refs.has(p.f.ref) }
    this.dirty = true
  }

  // ---------- Echte 3D-Modelle (STEP) ----------
  private modelsGroup = new THREE.Group()
  private modelGeo = new Map<string, { geo: THREE.BufferGeometry; mats: THREE.Material[] }[]>()
  private realOn = true
  /** Netz eines STEP-Modells als three.js-Geometrie (je Modell einmal, von allen Platzierungen geteilt). */
  private geometryFor(key: string, meshes: StepMeshData[]) {
    let g = this.modelGeo.get(key)
    if (g) return g
    const matFor = (c: [number, number, number]) => {
      const [r, gr, b] = c, mx = Math.max(r, gr, b), mn = Math.min(r, gr, b)
      // Gold: gelblich und wenig gesättigt (Kontakte) – nicht Braun/Orange von Bauteilkörpern
      const gold = r > 0.7 && gr / r > 0.75 && gr / r < 0.93 && b / r > 0.3 && b / r < 0.68
      const metal = gold || (mx - mn < 0.06 && mx > 0.62)
      return new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(r, gr, b, THREE.SRGBColorSpace), metalness: metal ? 0.9 : 0, roughness: metal ? 0.32 : mx < 0.2 ? 0.6 : 0.5 })
    }
    g = meshes.map(m => {
      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(m.position, 3))
      geo.setIndex(new THREE.BufferAttribute(m.index, 1))
      if (m.normal) geo.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3)); else geo.computeVertexNormals()
      const mats: THREE.Material[] = [matFor(m.color)]
      if (m.groups.length) {
        // Flächen mit eigener Farbe als Materialgruppen; der Rest behält die Grundfarbe
        const byColor = new Map<string, number>()
        let cursor = 0
        for (const gr of [...m.groups].sort((a, b) => a.start - b.start)) {
          if (gr.start > cursor) geo.addGroup(cursor, gr.start - cursor, 0)
          const k = gr.color.map(v => v.toFixed(3)).join(',')
          let mi = byColor.get(k)
          if (mi === undefined) { mi = mats.length; mats.push(matFor(gr.color)); byColor.set(k, mi) }
          geo.addGroup(gr.start, gr.count, mi)
          cursor = gr.start + gr.count
        }
        if (cursor < m.index.length) geo.addGroup(cursor, m.index.length - cursor, 0)
      }
      return { geo, mats }
    })
    this.modelGeo.set(key, g)
    return g
  }
  /** Platzierte STEP-Modelle anzeigen; das generierte Modell des zugehörigen Bauteils wird ausgeblendet. */
  setModels(placements: Model3D[], data: Map<string, StepMeshData[]>) {
    if (!this.modelsGroup.parent) { this.root.add(this.modelsGroup); this.modelsGroup.rotation.x = -Math.PI / 2 } // Modelle rechnen mit z nach oben
    for (const c of [...this.modelsGroup.children]) this.modelsGroup.remove(c)
    for (const p of this.parts) { p.alt = undefined; p.group.visible = true }
    if (!this.board) return
    const T = this.board.thickness
    for (const pl of placements) {
      const meshes = data.get(pl.key)
      if (!meshes) continue
      const holder = new THREE.Group()
      const inner = new THREE.Group()
      inner.rotation.set(pl.rx * Math.PI / 180, pl.ry * Math.PI / 180, pl.rz * Math.PI / 180, 'ZYX')
      for (const { geo, mats } of this.geometryFor(pl.key, meshes)) {
        const mesh = new THREE.Mesh(geo, mats.length > 1 ? mats : mats[0]); mesh.castShadow = true; mesh.receiveShadow = true
        inner.add(mesh)
      }
      holder.add(inner)
      holder.rotation.z = pl.rot * Math.PI / 180
      if (pl.side === 'bottom') { holder.rotation.y = Math.PI; holder.position.set(pl.at.x, -pl.at.y, -T - pl.dz) }
      else holder.position.set(pl.at.x, -pl.at.y, pl.dz)
      holder.userData.ref = pl.ref
      this.modelsGroup.add(holder)
      const part = pl.ref ? this.parts.find(e => e.f.ref === pl.ref) : undefined
      if (part) { (part.alt ??= new THREE.Group()).add(holder); this.modelsGroup.add(part.alt); part.alt.userData.ref = pl.ref }
    }
    this.applyReal()
  }
  setRealModels(on: boolean) { this.realOn = on; this.applyReal() }
  private applyReal() {
    this.modelsGroup.visible = this.realOn && this.partsGroup.visible
    for (const p of this.parts) p.group.visible = !(this.realOn && p.alt)
    if (this.selBox) this.selBox.update()
    this.dirty = true
  }

  // ---------- Allgemeines Bild-Overlay (z. B. EMV) ----------
  private canvasGroup = new THREE.Group()
  setCanvasOverlay(top: HTMLCanvasElement | null, bottom: HTMLCanvasElement | null) {
    if (!this.canvasGroup.parent) this.root.add(this.canvasGroup)
    for (const c of [...this.canvasGroup.children]) {
      this.canvasGroup.remove(c)
      const m = c as THREE.Mesh; m.geometry.dispose()
      const mat = m.material as THREE.MeshBasicMaterial; mat.map?.dispose(); mat.dispose()
    }
    this.dirty = true
    if (!this.board || !this.plain) return
    const bb = this.board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, T = this.board.thickness
    ;[top, bottom].forEach((cv, side) => {
      if (!cv) return
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
      const geo = new THREE.ShapeGeometry(this.plain!, 16)
      const pos = geo.attributes.position, uv = geo.attributes.uv
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - bb.minX) / W, 1 - (-pos.getY(i) - bb.minY) / H)
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, side: side ? THREE.BackSide : THREE.FrontSide }))
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = side ? -T - 0.04 : 0.04; mesh.renderOrder = 3
      this.canvasGroup.add(mesh)
    })
  }

  // ---------- Ströme (Schritt „Strom & Wärme") ----------
  private curGroup = new THREE.Group()
  private flow?: { pts: THREE.Points; pos: Float32Array; life: Float32Array; src: Uint16Array; srcs: { res: CurrentResult; f: LayerField; spawn: Int32Array; maxJ: number; y: number }[] }
  private lastT = 0
  /** gezeigte Kupferlage der Ströme: 'outer' = Ober- und Unterseite, sonst Name einer Lage (auf beiden Seiten gezeigt) */
  private curLayer = 'outer'
  /** Maus über bzw. Klick auf die Platine (Platinenkoordinate und Kupferlage); true = Klick ist erledigt */
  onBoardPoint: ((kind: 'move' | 'click', pt: Vec2 | null, layer: string, client: { x: number; y: number }) => boolean) | null = null

  /** Punkt der Platinenoberfläche unter dem Strahl, dazu die Lage, die dort gezeigt wird. */
  private boardPoint(ray: THREE.Raycaster): { pt: Vec2; layer: string } | null {
    if (!this.board) return null
    const T = this.board.thickness, above = this.camera.position.y >= -T / 2
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), above ? 0 : T), new THREE.Vector3())
    if (!p) return null
    const layer = this.curLayer === 'outer' ? (above ? 'F.Cu' : 'B.Cu') : this.curLayer
    return { pt: { x: p.x - this.root.position.x, y: p.z - this.root.position.z }, layer }
  }

  /**
   * Ströme aller gerechneten Netze: Kupfer im Raster und Leiterbahnen als Bänder, gefärbt nach Stromdichte ('j'),
   * Strom ('i', nur Bahnen; Flächen blass nach Stromdichte) oder Spannungsabfall ('v'). sel hebt ein Netz hervor,
   * underlay = Wärmebild liegt darunter (Platine nicht abdunkeln).
   */
  setCurrents(v: CurrentView | null) {
    if (!this.curGroup.parent) this.root.add(this.curGroup)
    for (const c of [...this.curGroup.children]) {
      this.curGroup.remove(c)
      const m = c as THREE.Mesh
      if (m.geometry) m.geometry.dispose()
      const mat = m.material as THREE.MeshBasicMaterial | undefined
      mat?.map?.dispose(); mat?.dispose()
    }
    this.flow = undefined
    this.dirty = true
    this.curLayer = v?.layer ?? 'outer'
    if (!v || !this.board || !this.plain) return
    const T = this.board.thickness
    const layerOf = (side: number) => v.layer === 'outer' ? (side ? 'B.Cu' : 'F.Cu') : v.layer
    const yOf = (side: number, k: number) => side ? -T - k : k
    const maxJ = Math.max(v.max.j, 1e-9), maxV = Math.max(v.max.v, 1e-12), maxI = Math.max(v.max.i, 1e-9)
    const col = new THREE.Color()
    const lin = (t: number): [number, number, number] => { const [r, g, b] = flowColor(t); col.setRGB(r, g, b, THREE.SRGBColorSpace); return [col.r, col.g, col.b] }
    const tOf = (j: number, drop: number, amps?: number) => v.mode === 'v' ? Math.min(1, drop / maxV) : v.mode === 'i' && amps !== undefined ? Math.pow(Math.min(1, amps / maxI), 0.6) : Math.pow(Math.min(1, j / maxJ), 0.6)
    const minHalf = Math.max(0.06, this.size * 0.0016)
    for (const side of [0, 1]) {
      const L = layerOf(side), face = side ? THREE.BackSide : THREE.FrontSide
      if (!v.underlay) {
        // Platine abdunkeln, damit die Ströme hervortreten
        const dim = new THREE.Mesh(new THREE.ShapeGeometry(this.plain, 16), new THREE.MeshBasicMaterial({ color: 0x05070b, transparent: true, opacity: 0.62, depthWrite: false, side: face }))
        dim.rotation.x = -Math.PI / 2; dim.position.y = yOf(side, 0.03); dim.renderOrder = 2
        this.curGroup.add(dim)
      }
      // Kupfer im Raster (Flächen, Pads, Bahnen), je Netz eine Ebene
      for (const res of v.results) {
        const f = res.layers.find(l => l.layer === L); if (!f) continue
        const { nx, ny, dx, ox, oy } = res
        const faint = !!v.sel && res.net !== v.sel
        const a = Math.round((faint ? 55 : v.underlay ? 150 : 225) * (v.mode === 'i' ? 0.6 : 1))
        const data = new Uint8Array(nx * ny * 4)
        for (let c = 0; c < nx * ny; c++) {
          if (Number.isNaN(f.v[c])) continue
          const [r, g, b] = flowColor(tOf(f.j[c], -f.v[c]))
          data[c * 4] = r * 255; data[c * 4 + 1] = g * 255; data[c * 4 + 2] = b * 255; data[c * 4 + 3] = a
        }
        const tex = new THREE.DataTexture(data, nx, ny, THREE.RGBAFormat)
        tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearFilter; tex.colorSpace = THREE.SRGBColorSpace; tex.needsUpdate = true
        const geo = new THREE.ShapeGeometry(this.plain, 16)
        const pos = geo.attributes.position, uv = geo.attributes.uv
        for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - ox) / (nx * dx), (-pos.getY(i) - oy) / (ny * dx))
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, side: face }))
        mesh.rotation.x = -Math.PI / 2; mesh.position.y = yOf(side, 0.05); mesh.renderOrder = 3
        this.curGroup.add(mesh)
      }
      // Leiterbahnen als Bänder mit dunklem Rand; das gewählte Netz mit hellem Rand obenauf
      const groups: { flows: TrackFlow[]; faint: boolean; edge: number; ring: number; y: number }[] = [
        { flows: v.tracks.filter(t => t.layer === L && v.sel && t.net !== v.sel), faint: true, edge: 0x05070b, ring: 0.05, y: 0.06 },
        { flows: v.tracks.filter(t => t.layer === L && (!v.sel || t.net === v.sel)), faint: false, edge: v.sel ? 0xffffff : 0x05070b, ring: v.sel ? 0.1 : 0.06, y: 0.07 }
      ]
      for (const g of groups) {
        if (!g.flows.length) continue
        const ribbons = (extra: number, color: ((f: TrackFlow) => [number, number, number]) | null, y: number, opacity: number, order: number, fixed?: number) => {
          const P: number[] = [], C: number[] = []
          for (const fl of g.flows) {
            const tr = this.board!.tracks[fl.i]
            const pts = tr.m ? arcPoints(tr.a, tr.m, tr.b, 0.15) : [tr.a, tr.b]
            const hw = Math.max(tr.w / 2, minHalf) + extra
            const rgb = color ? color(fl) : [0, 0, 0]
            for (let k = 1; k < pts.length; k++) {
              const a = pts[k - 1], b = pts[k], l = Math.hypot(b.x - a.x, b.y - a.y) || 1
              const ux = (b.x - a.x) / l, uy = (b.y - a.y) / l, nx = -uy * hw, ny = ux * hw
              // Enden um die halbe Breite verlängert, damit Knicke geschlossen wirken
              const ax = a.x - ux * hw, ay = a.y - uy * hw, bx = b.x + ux * hw, by = b.y + uy * hw
              const q = [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax + nx, ay + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]
              for (const [x, z] of q) { P.push(x, yOf(side, y), z); C.push(...rgb) }
            }
          }
          const geo = new THREE.BufferGeometry()
          geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
          const mat = color ? new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
            : new THREE.MeshBasicMaterial({ color: fixed ?? 0, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })
          if (color) geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3))
          const m = new THREE.Mesh(geo, mat); m.renderOrder = order
          this.curGroup.add(m)
        }
        ribbons(g.ring, null, g.y, g.faint ? 0.5 : 0.95, g.faint ? 5 : 7, g.edge)
        ribbons(0, f => lin(tOf(f.j, f.drop, f.amps)), g.y + 0.005, g.faint ? 0.35 : 1, g.faint ? 6 : 8)
      }
      // Anschlüsse: Quelle grün, Last orange, Bauteillast hellorange
      for (const mk of v.marks) {
        if (v.layer === 'outer' && mk.side !== 'both' && mk.side !== (side ? 'bottom' : 'top')) continue
        const ring = new THREE.Mesh(new THREE.RingGeometry(mk.r, mk.r + Math.max(0.12, this.size * 0.0022), 28),
          new THREE.MeshBasicMaterial({ color: mk.role === 'source' ? 0x3ddc84 : mk.role === 'load' ? 0xff8a3d : 0xffc58a, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }))
        ring.rotation.x = -Math.PI / 2; ring.position.set(mk.at.x, yOf(side, 0.09), mk.at.y); ring.renderOrder = 9
        this.curGroup.add(ring)
      }
    }
    // Vias nach Auslastung: grün → gelb → rot (über 100 %), beidseitig sichtbar
    for (const vm of v.vias ?? []) {
      const q = vm.q ?? 0, color = vm.q === undefined ? 0x9fb3c8 : q > 1 ? 0xff3b3b : q > 0.8 ? 0xffc83d : 0x3ddc84
      for (const side of [0, 1]) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(vm.r, vm.r + Math.max(0.1, this.size * 0.0018), 24),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }))
        ring.rotation.x = -Math.PI / 2; ring.position.set(vm.at.x, yOf(side, 0.095), vm.at.y); ring.renderOrder = 9
        this.curGroup.add(ring)
      }
      if (vm.label) {
        const c = document.createElement('canvas'); c.width = 420; c.height = 96
        const x = c.getContext('2d')!
        x.fillStyle = 'rgba(12,14,18,0.88)'; x.beginPath(); x.roundRect(4, 4, 412, 88, 18); x.fill()
        x.strokeStyle = q > 1 ? 'rgba(255,90,90,0.8)' : 'rgba(255,255,255,0.3)'; x.lineWidth = 2; x.stroke()
        x.fillStyle = '#fff'; x.font = '600 32px "Segoe UI", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'
        x.fillText(vm.label, 210, 50, 396)
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false }))
        const w = this.size * 0.2
        sp.scale.set(w, w * 96 / 420, 1)
        sp.position.set(vm.at.x, w * 0.24 + w * 0.12, vm.at.y); sp.renderOrder = 10
        this.curGroup.add(sp)
      }
    }
    // Markierung der Engstelle (gewähltes Netz, sonst das mit der höchsten Stromdichte)
    const worst = (v.sel ? v.results.filter(r => r.net === v.sel) : v.results).reduce<CurrentResult | null>((a, r) => !a || r.maxJ > a.maxJ ? r : a, null)
    if (worst && worst.maxJ > 0) {
      const c = document.createElement('canvas'); c.width = 420; c.height = 96
      const x = c.getContext('2d')!
      x.fillStyle = 'rgba(12,14,18,0.88)'; x.beginPath(); x.roundRect(4, 4, 412, 88, 18); x.fill()
      x.strokeStyle = 'rgba(255,255,255,0.3)'; x.lineWidth = 2; x.stroke()
      x.fillStyle = '#fff'; x.font = '600 32px "Segoe UI", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'
      x.fillText(`Engstelle ${worst.net.replace(/^\//, '')}: ${worst.maxJ.toFixed(0)} A/mm²`, 210, 50, 396)
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false }))
      const w = this.size * 0.2, bottom = worst.maxJLayer === 'B.Cu'
      sp.scale.set(w, w * 96 / 420, 1)
      sp.position.set(worst.maxJAt.x, bottom ? -T - w * 0.24 : w * 0.24, worst.maxJAt.y); sp.renderOrder = 10
      this.curGroup.add(sp)
    }
    if (!v.flow) return
    // Partikel: je Netz und Seite eine Quelle, Startzellen nach Stromdichte gewichtet
    const srcs: NonNullable<Viewer['flow']>['srcs'] = []
    for (const side of [0, 1]) for (const res of v.results) {
      if (v.sel && res.net !== v.sel) continue
      const f = res.layers.find(l => l.layer === layerOf(side)); if (!f) continue
      const mj = Math.max(res.maxJ, 1e-9), list: number[] = []
      for (let c = 0; c < res.nx * res.ny; c++) { const q = f.j[c] / mj; if (q > 0.03) { const n = Math.ceil(3 * Math.sqrt(Math.min(1, q))); for (let k = 0; k < n; k++) list.push(c) } }
      if (list.length) srcs.push({ res, f, spawn: Int32Array.from(list), maxJ: mj, y: yOf(side, 0.1) })
    }
    if (!srcs.length) return
    const per = Math.max(200, Math.min(1500, Math.floor(4000 / srcs.length))), count = per * srcs.length
    const posArr = new Float32Array(count * 3), life = new Float32Array(count), src = new Uint16Array(count)
    for (let i = 0; i < count; i++) src[i] = Math.floor(i / per)
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: Math.max(0.12, this.size * 0.0032), transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false }))
    pts.renderOrder = 11; pts.frustumCulled = false
    this.curGroup.add(pts)
    this.flow = { pts, pos: posArr, life, src, srcs }
    this.stepFlow(0)
  }

  private stepFlow(dt: number) {
    const fl = this.flow; if (!fl) return
    const { pos, life, src, srcs } = fl
    const base = this.size / 4.5
    for (let i = 0; i < life.length; i++) {
      const S = srcs[src[i]], f = S.f, { nx, ny, dx, ox, oy } = S.res
      let x = pos[i * 3], y = pos[i * 3 + 2]
      const ci = Math.floor((x - ox) / dx), cj = Math.floor((y - oy) / dx)
      let c = ci >= 0 && cj >= 0 && ci < nx && cj < ny ? cj * nx + ci : -1
      let mag = c >= 0 ? f.j[c] : 0
      life[i] -= dt
      if (life[i] <= 0 || !(mag > S.maxJ * 0.004)) {
        c = S.spawn[(Math.random() * S.spawn.length) | 0]
        x = ox + (c % nx + Math.random()) * dx; y = oy + (Math.floor(c / nx) + Math.random()) * dx
        life[i] = 0.6 + Math.random() * 2.2
        mag = f.j[c]
      }
      if (mag > 0 && dt > 0) {
        const vv = base * (0.2 + 0.8 * Math.sqrt(Math.min(1, mag / S.maxJ))) * dt / mag
        x += f.jx[c] * vv; y += f.jy[c] * vv
      }
      pos[i * 3] = x; pos[i * 3 + 1] = S.y; pos[i * 3 + 2] = y
    }
    fl.pts.geometry.attributes.position.needsUpdate = true
  }

  // ---------- Kühlkörper ----------
  private sinkMat = new THREE.MeshStandardMaterial({ color: 0x1b1c1f, metalness: 0.7, roughness: 0.42 })
  /** Kühlkörper je Bauteil anzeigen: size = [Breite, Höhe/Länge, Tiefe] in mm. */
  setHeatsinks(sinks: Map<string, { size: [number, number, number]; fits: string }>) {
    if (this.thermalOn) this.setThermal(null, null, null)
    for (const p of this.parts) {
      const old = p.group.getObjectByName('heatsink')
      if (old) p.group.remove(old)
      const s = sinks.get(p.f.ref)
      if (!s) continue
      const g = new THREE.Group(); g.name = 'heatsink'
      const box = (l: number, h: number, w: number, x: number, y: number, z: number) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), this.sinkMat); m.position.set(x, y + h / 2, z); m.castShadow = true; g.add(m)
      }
      const anchor = p.group.userData.sinkAnchor as { x: number; z: number; rotY: number } | undefined
      if (s.fits === 'to220' && anchor) {
        // hinter der Kühlfahne, Rippen senkrecht
        const [w, h, d] = s.size
        g.position.set(anchor.x, 0, anchor.z); g.rotation.y = anchor.rotY
        const y0 = Math.max(1.5, 18.7 - h), z0 = -2.55
        box(w, h, 2, 0, y0, z0 - 1)
        const n = Math.max(3, Math.round(w / 3.2))
        for (let i = 0; i < n; i++) box(1.1, h, d - 2, -w / 2 + 0.55 + i * (w - 1.1) / (n - 1), y0, z0 - 2 - (d - 2) / 2)
      } else {
        const [l, w, h] = s.size
        g.position.set(p.pk.cx, p.pk.h, p.pk.cy)
        box(l, 1.5, w, 0, 0, 0)
        const n = Math.max(3, Math.round(l / 2.6))
        for (let i = 0; i < n; i++) box(0.9, h - 1.5, w, -l / 2 + 0.45 + i * (l - 0.9) / (n - 1), 1.5, 0)
      }
      p.group.add(g)
    }
    this.dirty = true
  }

  // ---------- Thermik ----------
  /** frame: Temperaturfeld; partTemps: Temperatur je Bauteil (Sperrschicht), tLo/tHi: Farbskala. */
  setThermal(res: ThermalResult | null, frame: Float32Array | null, partTemps: Map<string, number> | null, tLo = 25, tHi = 100, opacity = 0.86) {
    if (!res || !frame) {
      if (this.thermalOn) {
        for (const [mesh, m] of this.origMats) mesh.material = m
        this.origMats.clear(); this.thermalOn = false
      }
      this.overlayGroup.visible = false; this.clear(this.labelGroup); this.dirty = true
      return
    }
    const { nx, ny } = res
    if (!this.overlayTex || this.overlayTex.image.width !== nx || this.overlayTex.image.height !== ny) {
      this.overlayTex?.dispose()
      this.overlayTex = new THREE.DataTexture(new Uint8Array(nx * ny * 4), nx, ny, THREE.RGBAFormat)
      this.overlayTex.magFilter = THREE.LinearFilter; this.overlayTex.minFilter = THREE.LinearFilter
      this.overlayTex.colorSpace = THREE.SRGBColorSpace
      // UV der Overlay-Geometrie auf das Rechengitter abbilden
      const geo = (this.overlayGroup.children[0] as THREE.Mesh).geometry
      const pos = geo.attributes.position, uv = geo.attributes.uv
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - res.ox) / (nx * res.dx), (-pos.getY(i) - res.oy) / (ny * res.dx))
      uv.needsUpdate = true
      for (const m of this.overlayMats) { m.map = this.overlayTex; m.needsUpdate = true }
    }
    const data = this.overlayTex.image.data as Uint8Array
    const span = Math.max(1e-6, tHi - tLo)
    for (let i = 0; i < nx * ny; i++) {
      const [r, g, b] = turbo((frame[i] - tLo) / span)
      data[i * 4] = r * 255; data[i * 4 + 1] = g * 255; data[i * 4 + 2] = b * 255; data[i * 4 + 3] = 255
    }
    this.overlayTex.needsUpdate = true
    for (const m of this.overlayMats) m.opacity = opacity
    this.overlayGroup.visible = true

    // Bauteile nach Temperatur einfärben
    const sample = (p: Vec2) => {
      const i = Math.min(nx - 1, Math.max(0, Math.floor((p.x - res.ox) / res.dx))), j = Math.min(ny - 1, Math.max(0, Math.floor((p.y - res.oy) / res.dx)))
      return frame[j * nx + i]
    }
    for (const p of this.parts) {
      const t = partTemps?.get(p.f.ref) ?? sample(p.center)
      let m = this.thermalMats.get(p.f.ref)
      if (!m) { m = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }); this.thermalMats.set(p.f.ref, m) }
      const [r, g, b] = turbo((t - tLo) / span)
      m.color.setRGB(r, g, b, THREE.SRGBColorSpace)
      m.emissive.setRGB(r * 0.25, g * 0.25, b * 0.25, THREE.SRGBColorSpace)
      if (!this.thermalOn) for (const root of [p.group, p.alt]) root?.traverse(o => {
        const mesh = o as THREE.Mesh
        if (!mesh.isMesh) return
        this.origMats.set(mesh, mesh.material); mesh.material = m!
      })
    }
    this.thermalOn = true

    // Temperaturschilder an den heißesten Bauteilen
    this.clear(this.labelGroup)
    if (partTemps) {
      const hot = [...partTemps].sort((a, b) => b[1] - a[1]).slice(0, 6)
      for (const [ref, t] of hot) {
        const p = this.parts.find(e => e.f.ref === ref)
        if (!p) continue
        const c = document.createElement('canvas'); c.width = 256; c.height = 96
        const x = c.getContext('2d')!
        x.fillStyle = 'rgba(12,14,18,0.86)'; x.beginPath(); x.roundRect(4, 4, 248, 88, 18); x.fill()
        x.strokeStyle = 'rgba(255,255,255,0.25)'; x.lineWidth = 2; x.stroke()
        x.fillStyle = '#fff'; x.font = '600 40px "Segoe UI", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'
        x.fillText(`${ref}  ${t.toFixed(0)} °C`, 128, 50)
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false }))
        const w = this.size * 0.13
        sp.scale.set(w, w * 96 / 256, 1)
        const side = p.f.side === 'bottom' ? -1 : 1
        sp.position.set(p.center.x, side > 0 ? p.pk.h + w * 0.42 : -this.board!.thickness - p.pk.h - w * 0.42, p.center.y)
        sp.renderOrder = 10
        this.labelGroup.add(sp)
      }
    }
    this.labelGroup.visible = this.partsGroup.visible
    this.dirty = true
  }

  // ---------- Gehäuse (Schritt „Gehäuse") ----------
  // Lage wie die STEP-Modelle: z nach oben, y = −Platinen-y, z = 0 auf der Platinenoberseite
  private caseGroup = new THREE.Group()
  private caseItems: { id: string; mesh: THREE.Mesh; withLid: boolean; ghost: boolean }[] = []
  private caseMarks = new THREE.Group()
  /** Klick auf eine Gehäusefläche (Punkt und Flächennormale in Gehäuse-Lage); null = aus */
  onCasePick: ((p: [number, number, number], n: [number, number, number]) => void) | null = null
  private caseLayer() { if (!this.caseGroup.parent) { this.root.add(this.caseGroup); this.caseGroup.rotation.x = -Math.PI / 2; this.caseGroup.add(this.caseMarks) } }
  private caseMesh(m: { position: Float32Array; index: Uint32Array }, color: string, opacity: number) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(m.position, 3)); geo.setIndex(new THREE.BufferAttribute(m.index, 1)); geo.computeVertexNormals()
    const see = opacity < 0.99
    const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.62, metalness: 0.02, flatShading: true, transparent: see, opacity, depthWrite: !see, side: see ? THREE.DoubleSide : THREE.FrontSide })
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = !see; mesh.receiveShadow = !see
    mesh.userData.baseColor = color
    return mesh
  }
  // Wärmekarte auf dem Gehäuse: Temperatur je Fläche, zu den Kanten hin gemischt, dazu heiße Stellen (Dome, Wand über Bauteilen)
  private caseHeat: CaseHeatView | null = null
  setCaseHeat(h: CaseHeatView | null) {
    this.caseHeat = h
    for (const c of this.caseItems.filter(x => !x.ghost)) this.paintCase(c.mesh)
    this.dirty = true
  }
  private paintCase(mesh: THREE.Mesh) {
    const mat = mesh.material as THREE.MeshStandardMaterial, geo = mesh.geometry, h = this.caseHeat
    if (!h) {
      if (geo.getAttribute('color')) { geo.deleteAttribute('color'); mat.vertexColors = false; mat.color.set(mesh.userData.baseColor ?? '#888888'); mat.needsUpdate = true }
      return
    }
    const pos = geo.getAttribute('position'), n = pos.count, col = new Float32Array(n * 3)
    const [x0, y0, z0] = h.min, [x1, y1, z1] = h.max, span = Math.max(1e-6, h.hi - h.lo), c = new THREE.Color()
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      const d: [number, number][] = [[z1 - z, h.faces.top], [z - z0, h.faces.bottom], [y - y0, h.faces.front], [y1 - y, h.faces.back], [x - x0, h.faces.left], [x1 - x, h.faces.right]]
      let sw = 0, st = 0
      for (const [dist, t] of d) { const w = Math.exp(-Math.max(0, dist) / 3); sw += w; st += w * t }
      let t = st / sw
      for (const s of h.spots) { const r2 = ((x - s.x) ** 2 + (y - s.y) ** 2 + (z - s.z) ** 2) / (s.r * s.r); if (r2 < 9 && s.t > t) t += (s.t - t) * Math.exp(-r2) }
      const [r, g, b] = turbo((t - h.lo) / span)
      c.setRGB(r, g, b, THREE.SRGBColorSpace)
      col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    mat.vertexColors = true; mat.color.set(0xffffff); mat.needsUpdate = true
  }
  /** Gehäuseteile zeigen; mode: geschlossen, offen (Deckel um lift angehoben) oder Platine (Gehäuse durchsichtig) */
  setCase(parts: { id: string; color: string; withLid: boolean; mesh: { position: Float32Array; index: Uint32Array } }[] | null, mode: 'closed' | 'open' | 'board' = 'closed', lift = 0) {
    this.caseLayer()
    for (const c of this.caseItems.filter(x => !x.ghost)) { this.caseGroup.remove(c.mesh); c.mesh.geometry.dispose(); (c.mesh.material as THREE.Material).dispose() }
    this.caseItems = this.caseItems.filter(x => x.ghost)
    for (const p of parts ?? []) {
      const mesh = this.caseMesh(p.mesh, p.color, mode === 'board' ? 0.22 : 1)
      if (mode === 'open' && p.withLid) mesh.position.z = lift
      mesh.userData.caseId = p.id
      if (this.caseHeat) this.paintCase(mesh)
      this.caseGroup.add(mesh); this.caseItems.push({ id: p.id, mesh, withLid: p.withLid, ghost: false })
    }
    this.dirty = true
  }
  /** Fremdes Gehäuse / Anbauteil-Vorschau: durchsichtig, Lage schon eingerechnet */
  setCaseGhost(items: { id: string; color: string; opacity: number; mesh: { position: Float32Array; index: Uint32Array } }[]) {
    this.caseLayer()
    for (const c of this.caseItems.filter(x => x.ghost)) { this.caseGroup.remove(c.mesh); c.mesh.geometry.dispose(); (c.mesh.material as THREE.Material).dispose() }
    this.caseItems = this.caseItems.filter(x => !x.ghost)
    for (const g of items) {
      const mesh = this.caseMesh(g.mesh, g.color, g.opacity)
      mesh.userData.caseId = g.id
      this.caseGroup.add(mesh); this.caseItems.push({ id: g.id, mesh, withLid: false, ghost: true })
    }
    this.dirty = true
  }
  /** Markierte Bauteilquader (Kollision rot, Auswahl blau) */
  setCaseMarks(boxes: { c: { x: number; y: number }; rot: number; hl: number; hw: number; z0: number; z1: number; color: string }[]) {
    this.caseLayer()
    for (const c of [...this.caseMarks.children]) { this.caseMarks.remove(c); const m = c as THREE.Mesh; m.geometry.dispose(); (m.material as THREE.Material).dispose() }
    for (const b of boxes) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2 * b.hl + 0.1, 2 * b.hw + 0.1, b.z1 - b.z0 + 0.1), new THREE.MeshBasicMaterial({ color: b.color, transparent: true, opacity: 0.45, depthWrite: false }))
      m.position.set(b.c.x, b.c.y, (b.z0 + b.z1) / 2); m.rotation.z = b.rot * Math.PI / 180; m.renderOrder = 3
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: b.color }))
      m.add(edges)
      this.caseMarks.add(m)
    }
    this.dirty = true
  }
  /** Gehäuse im Bild: Schrägansicht, die das ganze Gehäuse fasst */
  /** padLeft: Breite (px) einer Tafel, die links über der Ansicht liegt – das Gehäuse rückt in den freien Teil */
  viewCase(size: { w: number; d: number; h: number }, padLeft = 0) {
    const r = 0.5 * Math.hypot(size.w + 10, size.d + 10, size.h * 2 + 10)
    const cw = Math.max(50, this.el.clientWidth), free = Math.min(0.45, Math.max(0, padLeft) / cw)
    const vh = this.camera.fov * Math.PI / 360, hh = Math.atan(Math.tan(vh) * this.camera.aspect * (1 - free))
    const dist = r / Math.sin(Math.min(vh, hh)) * 0.95
    const dir = new THREE.Vector3(-0.42, 0.62, 0.66).normalize()
    // Blickziel nach links verschieben, damit die Mitte des Gehäuses in der Mitte des freien Bereichs liegt
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize()
    const halfW = dist * Math.tan(vh) * this.camera.aspect
    const target = new THREE.Vector3(0, size.h * 0.15, 0).addScaledVector(right, -halfW * free)
    this.controls.target.copy(target)
    this.camera.position.copy(target).addScaledVector(dir, dist)
    this.fitKind = undefined; this.camera.up.set(0, 1, 0); this.controls.update(); this.dirty = true
  }
  /** Treffer auf dem Gehäuse unter dem Mauszeiger (für das Setzen von Anbauteilen) */
  private pickCase(ray: THREE.Raycaster): boolean {
    if (!this.onCasePick || !this.caseItems.length) return false
    const hit = ray.intersectObjects(this.caseItems.filter(x => !x.ghost).map(x => x.mesh), false)[0]
    if (!hit || !hit.face) return false
    const p = this.caseGroup.worldToLocal(hit.point.clone())
    const n = hit.face.normal.clone()
    this.onCasePick([p.x, p.y, p.z], [n.x, n.y, n.z])
    return true
  }

  screenshot(): string { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png') }

  private clear(g: THREE.Group) {
    for (const c of [...g.children]) {
      g.remove(c)
      c.traverse(o => {
        const m = o as THREE.Mesh
        if (m.isMesh && !(m.geometry as THREE.BufferGeometry & { userData: { shared?: boolean } }).userData.shared) { /* Geometrien werden zwischen Bauteilen geteilt – nicht freigeben */ }
        const sp = o as THREE.Sprite
        if (sp.isSprite) { sp.material.map?.dispose(); sp.material.dispose() }
      })
    }
  }
}
