// 3D-Bild eines Verbunds: mehrere fertige Platinen in einer Szene. Jede Platine baut der gewohnte Viewer (viewer.ts) und gibt sie mit
// take() ab; hier werden sie nur noch hingestellt, angeklickt und geschoben. Lagen kommen aus core/system/system.ts.
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Pose } from '@core/system/system'
import { KEY_BOTTOM, KEY_TOP, studioEnv } from './light'
import { freeTree } from './free'
import type { TakenBoard } from './viewer'

interface End { x: number; y: number; z: number; up: boolean }
interface Item { t: TakenBoard; /** Lage im Raum */ hold: THREE.Group; hit: THREE.Mesh; edge: THREE.LineSegments; /** Lage als Text, um Unverändertes zu überspringen */ at?: string }

export class SystemScene {
  onPick: (id: string | null) => void = () => {}
  /** Verschieben einer freien Platine in der Ebene (mm); done = losgelassen */
  onMove: (id: string, dx: number, dy: number, done: boolean) => void = () => {}
  canMove: (id: string) => boolean = () => false
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(32, 1, 0.5, 8000)
  private controls: OrbitControls
  private env: THREE.WebGLRenderTarget
  private items = new Map<string, Item>()
  private keys: THREE.DirectionalLight[] = []
  private picked: string | null = null
  private raf = 0
  private dirty = true
  private touched = false
  /** zuletzt gewählte Ansicht; danach richtet sich auch das Einpassen bei neuer Fenstergröße */
  private view: 'iso' | 'top' | 'front' = 'iso'
  /** Licht und Schatten vor dem nächsten Bild neu ausrichten: höchstens einmal je Bild, auch wenn sich viele Platinen bewegen */
  private relight = false
  private ro: ResizeObserver

  constructor(private el: HTMLElement) {
    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2)); r.toneMapping = THREE.NeutralToneMapping
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.VSMShadowMap; r.shadowMap.autoUpdate = false
    el.appendChild(r.domElement)
    this.env = studioEnv(r); this.scene.environment = this.env.texture; this.scene.environmentIntensity = 0.86
    for (const d of [KEY_TOP, KEY_BOTTOM]) {
      const l = new THREE.DirectionalLight(0xfffaf2, 1.05); l.position.copy(d); l.castShadow = true
      l.shadow.mapSize.set(2048, 2048); l.shadow.radius = 5; l.shadow.blurSamples = 12; l.shadow.bias = -0.0006
      this.keys.push(l); this.scene.add(l, l.target)
    }
    this.camera.position.set(120, 140, 200)
    const c = this.controls = new OrbitControls(this.camera, r.domElement); c.enableDamping = true; c.dampingFactor = 0.12; c.zoomToCursor = true
    c.addEventListener('change', () => { this.dirty = true }); c.addEventListener('start', () => { this.touched = true })
    this.mouse(r.domElement)
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el); this.resize()
    const loop = () => { this.raf = requestAnimationFrame(loop); if (this.relight) this.lights(); if (this.controls.update() || this.dirty) { this.dirty = false; this.renderer.render(this.scene, this.camera) } }
    loop()
  }

  private rayAt(e: PointerEvent) { const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera); return ray }
  private at(e: PointerEvent): string | null { const h = this.rayAt(e).intersectObjects([...this.items.values()].map(i => i.hit), false)[0]; return h ? h.object.userData.id as string : null }
  private mouse(dom: HTMLElement) {
    let down: { x: number; y: number; id: string | null; plane?: THREE.Plane; from?: THREE.Vector3; moved: boolean } | null = null
    dom.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      const id = this.at(e); down = { x: e.clientX, y: e.clientY, id, moved: false }
      // nur die schon gewählte, freie Platine lässt sich ziehen; sonst dreht die Maus das Bild
      if (id && id === this.picked && this.canMove(id)) {
        const y = this.items.get(id)!.hold.position.y, plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), from = this.rayAt(e).ray.intersectPlane(plane, new THREE.Vector3())
        if (from) { down.plane = plane; down.from = from; this.controls.enabled = false; dom.setPointerCapture(e.pointerId) }
      }
    }, true)
    dom.addEventListener('pointermove', e => {
      if (!down) return
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) down.moved = true
      if (!down.plane || !down.moved) return
      const p = this.rayAt(e).ray.intersectPlane(down.plane, new THREE.Vector3()); if (p) this.onMove(down.id!, p.x - down.from!.x, p.z - down.from!.z, false)
    })
    const end = (e: PointerEvent) => {
      const d = down; down = null; this.controls.enabled = true
      if (!d) return
      if (d.plane && d.moved) { const p = this.rayAt(e).ray.intersectPlane(d.plane, new THREE.Vector3()); this.onMove(d.id!, p ? p.x - d.from!.x : 0, p ? p.z - d.from!.z : 0, true) }
      else if (!d.moved) this.onPick(d.id)
    }
    dom.addEventListener('pointerup', end); dom.addEventListener('pointercancel', () => { if (down?.plane) this.onMove(down.id!, 0, 0, true); down = null; this.controls.enabled = true })
  }
  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight; if (w < 2 || h < 2) return
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.dirty = true
    if (!this.touched) this.fit()
  }

  /** Platine einsetzen oder austauschen */
  set(id: string, t: TakenBoard) {
    this.drop(id)
    const hold = new THREE.Group(), g = new THREE.BoxGeometry(t.size.x, t.thickness, t.size.y)
    t.root.position.set(-t.center.x, t.thickness / 2, -t.center.y) // Mitte der Platine in den Ursprung
    const hit = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ visible: false })); hit.userData.id = id
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(t.size.x + 0.6, t.thickness + 0.6, t.size.y + 0.6)), new THREE.LineBasicMaterial({ color: 0xf58a42, toneMapped: false })); edge.visible = id === this.picked
    hold.add(t.root, hit, edge); this.scene.add(hold); this.items.set(id, { t, hold, hit, edge }); this.relight = true
  }
  drop(id: string) {
    const i = this.items.get(id); if (!i) return
    this.scene.remove(i.hold); i.hit.geometry.dispose(); (i.hit.material as THREE.Material).dispose(); i.edge.geometry.dispose(); (i.edge.material as THREE.Material).dispose()
    i.t.release(); this.items.delete(id); this.relight = this.dirty = true
  }
  has(id: string) { return this.items.has(id) }
  pose(id: string, p: Pose) {
    const i = this.items.get(id); if (!i) return
    const key = [p.x, p.y, p.z, p.rot, p.flip].join(); if (i.at === key) return
    i.at = key; i.hold.position.set(p.x, p.z + i.t.thickness / 2, p.y); i.hold.rotation.set(0, p.rot * Math.PI / 180, p.flip ? Math.PI : 0, 'YXZ'); this.relight = true
  }
  private wires = new THREE.Group()
  /** Kabel als Bogen zwischen den Steckern; die Form ist nur angedeutet */
  cables(l: { a: End; b: End }[]) {
    freeTree(this.wires); if (!this.wires.parent) this.scene.add(this.wires)
    for (const { a, b } of l) {
      const p = new THREE.Vector3(a.x, a.z, a.y), q = new THREE.Vector3(b.x, b.z, b.y), h = 8 + p.distanceTo(q) * 0.25, off = (v: THREE.Vector3, up: boolean) => v.clone().add(new THREE.Vector3(0, up ? h : -h, 0))
      const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CubicBezierCurve3(p, off(p, a.up), off(q, b.up), q), 40, 1.4, 10), new THREE.MeshStandardMaterial({ color: 0x4a5160, roughness: 0.6 })); m.castShadow = true; this.wires.add(m)
    }
    this.renderer.shadowMap.needsUpdate = true; this.dirty = true
  }
  private pin?: THREE.Mesh
  /** Stelle eines Zusammenstoßes, durch alles hindurch sichtbar */
  mark(at: { x: number; y: number; z: number } | null) {
    if (this.pin) { this.scene.remove(this.pin); this.pin.geometry.dispose(); (this.pin.material as THREE.Material).dispose(); this.pin = undefined }
    if (at) { const s = this.pin = new THREE.Mesh(new THREE.SphereGeometry(2.2, 20, 14), new THREE.MeshBasicMaterial({ color: 0xff4d4d, transparent: true, opacity: 0.75, depthTest: false, toneMapped: false })); s.renderOrder = 10; s.position.set(at.x, at.z, at.y); this.scene.add(s) }
    this.dirty = true
  }
  pick(id: string | null) { this.picked = id; for (const [k, i] of this.items) i.edge.visible = k === id; this.dirty = true }
  private box() { const b = new THREE.Box3(); this.scene.updateMatrixWorld(true); for (const i of this.items.values()) b.expandByObject(i.hit); return b }
  /** Licht und Schatten auf den ganzen Verbund richten */
  private lights() {
    this.relight = false; this.dirty = true
    const b = this.box(); if (b.isEmpty()) return
    const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2 + 20
    this.keys.forEach((l, i) => {
      l.position.copy(c).addScaledVector(i ? KEY_BOTTOM : KEY_TOP, r * 2); l.target.position.copy(c); l.updateMatrixWorld(); l.target.updateMatrixWorld()
      const s = l.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = 0.1; s.far = r * 4 * Math.max(1, KEY_TOP.length()); s.updateProjectionMatrix()
    })
    this.renderer.shadowMap.needsUpdate = true
  }
  fit(from?: 'iso' | 'top' | 'front') {
    const b = this.box(); if (b.isEmpty()) return
    if (from) { this.touched = false; this.view = from }
    const c = b.getCenter(new THREE.Vector3()), r = b.getSize(new THREE.Vector3()).length() / 2 + 4, v = this.camera.fov * Math.PI / 360, d = r / Math.sin(Math.min(v, Math.atan(Math.tan(v) * this.camera.aspect)))
    const dir = this.view === 'top' ? new THREE.Vector3(0, 1, 0.001) : this.view === 'front' ? new THREE.Vector3(0, 0.02, 1) : new THREE.Vector3(0.55, 0.62, 0.9)
    this.camera.near = Math.max(0.1, d - r * 4); this.camera.far = d + r * 12 + 500; this.camera.updateProjectionMatrix()
    this.controls.target.copy(c); this.camera.position.copy(c).addScaledVector(dir.normalize(), d); this.controls.maxDistance = d * 5; this.controls.minDistance = 2; this.controls.update(); this.dirty = true
  }
  dispose() {
    this.mark(null); freeTree(this.wires); cancelAnimationFrame(this.raf); this.ro.disconnect(); this.controls.dispose()
    for (const id of [...this.items.keys()]) this.drop(id)
    this.keys.forEach(l => l.dispose()); this.env.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove()
  }
}
