// 3D-Ansicht der bestückten Platine. Diese Datei hält Szene, Kamera und Bedienung zusammen; die einzelnen Aufgaben liegen daneben:
//   paint/art/holes  Oberfläche als Textur          light     Licht und weiche Schatten
//   batch            Bauteile als Stapel zeichnen    stepLook  Farben echter Modelle      fileBody  Körper aus der Datei
//   layers           Röntgenbild und Lagenauszug     measure   Fangpunkte und Maße        tags      Schilder
//   fit              Kamera einpassen                populate  Bestückungsfolge           keepout   Sperrbereiche
//
// Zusätzliche Ansichten (alle frei kombinierbar, gelten bis zum nächsten setBoard mit einer anderen Platine):
//   setXray(on, { layers, vias })     Trägermaterial durchsichtig, Kupferlagen in Lagenfarben; layers = gezeigte Lagen (null = alle)
//   setExplode(t)                     Lagen auseinanderziehen, t = 0 … 1; die Bauteile heben mit ab
//   setDim(opacity, except)           Bauteile abblenden (null = aus), except = Bezeichner, die voll sichtbar bleiben
//   setTags([{ ref, text, tone }])    Schilder an Bauteilen, wichtige zuerst; [] = keine
//   setMeasure(on, onChange)          Messen mit zwei Klicks; onChange liefert Punkte und Maße
//   setKeepouts(on)                   Sperrbereiche einfärben (Legende: keepoutKinds)
//   setPopulation(steps, i)           Bestücken Schritt für Schritt: steps = Bezeichner je Schritt, i = aktueller Schritt; null = aus
//   picture({ scale, background })    Bild in 1- bis 4-facher Größe, durchsichtig oder weiß
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Board, Footprint, Model3D, Side, Vec2 } from '@core/model'
import { classify, type PkgInfo } from '@core/packages'
import { useFileBody } from '@core/partBody'
import type { ThermalResult } from '@core/thermal/solver'
import type { CurrentResult, LayerField } from '@core/current/solver'
import type { TrackFlow } from '@core/current/flow'
import { add, arcPoints, rotate, pointInPoly } from '@core/geom'
import { isGround } from '@core/netNames'
import { basePpm, FR4, freeCanvases, MASKS, paintSide, type BoardStyle, type PaintRegion } from './paint'
import { buildPart, partContext, releaseParts } from './parts'
import { fileBody } from './fileBody'
import { collect, PartStacks, type BatchItem } from './batch'
import type { DrawnPart } from '@core/drawnParts'
import { FREE, PRINTED } from './bodies/loose'
import { stepLooks, type Look, type RGB, type StepMeshData } from './stepLook'
import { groundShadow, KEY_BOTTOM, KEY_TOP, SoftShadow, studioEnv } from './light'
import { faceGeometry, LayerStack, plainShape, wallGeometry } from './layers'
import { boardWalls, drillRing, drills } from './holes'
import { corners, fitCamera, type Inset, type V3 } from './fit'
import { measure, mm, Snapper, stillThere, type Measurement, type SnapPoint } from './measure'
import { columnTags, drawTag, layoutTags, TAG_COLORS, TAG_FONT, TAG_H, tagWidth, type Placed, type Tag, type Tone } from './tags'
import { keepoutKinds, sidesOf } from './keepout'
import { freeMaterial, freeTree } from './free'
import { flowColor, turbo } from './colormap'

export type { StepMeshData } from './stepLook'
export type { Tag, Tone } from './tags'
export type { Measurement, SnapPoint } from './measure'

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
interface PartEntry { f: Footprint; /** Platz in Board.footprints */ at: number; pk: PkgInfo; group: THREE.Group; center: Vec2; alt?: THREE.Group; /** Höhe aus: Datei, Bauform (geschätzt) */ fromFile: boolean }
/** Wärmekarte des Gehäuses (Gehäuse-Lage, mm, °C) */
export interface CaseHeatView {
  min: [number, number, number]; max: [number, number, number]
  faces: Record<'top' | 'bottom' | 'front' | 'back' | 'left' | 'right', number>
  spots: { x: number; y: number; z: number; r: number; t: number }[]
  lo: number; hi: number
}
export type ViewKind = 'iso' | 'top' | 'bottom' | 'front'
/** Schild intern: an einem Bauteil oder an einer Stelle der Platine (h = Höhe über der Seite) */
interface Label { text: string; tone: Tone; ref?: string; at?: Vec2; side?: Side; y?: number; near?: boolean }
/** Angaben, die der Shader der Platinenoberfläche zusätzlich braucht */
interface BoardUniforms { uBake: { value: THREE.Texture | null }; uBakeBox: { value: THREE.Vector4 }; uBakeK: { value: number }; uCut: { value: THREE.Vector4 } }
const NO_CUT = () => new THREE.Vector4(1e9, 1e9, -1e9, -1e9)
const SIDES = ['top', 'bottom'] as const

/** Fertig gebaute Platine, vom Viewer abgegeben: für Bilder mit mehreren Platinen (systemScene.ts) */
export interface TakenBoard { root: THREE.Group; thickness: number; center: Vec2; size: Vec2; release(): void }
export class Viewer {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera: THREE.PerspectiveCamera
  controls: OrbitControls
  onSelect: (ref: string | null) => void = () => {}
  onPickNet: (net: string) => void = () => {}

  private root = new THREE.Group()
  private boardGroup = new THREE.Group()
  /** Bauteile als Baum: nicht gezeichnet, nur zum Anklicken und für die Maße. Gezeichnet werden die Stapel (batch.ts). */
  private pickRoot = new THREE.Group()
  private partsGroup = new THREE.Group()
  private modelsGroup = new THREE.Group()
  private stacks?: PartStacks
  private partsDirty = false
  private partsAt = 0
  private partsOn = true
  /** Hüllquader je Bauteil in Platinenkoordinaten (x, Höhe, y), ohne Hub */
  private boxes: THREE.Box3[] = []
  private overlayGroup = new THREE.Group()
  private parts: PartEntry[] = []
  private board?: Board
  private style: BoardStyle = { mask: 'green', finish: 'enig' }
  private faceMats: Partial<Record<Side, THREE.MeshStandardMaterial>> = {}
  private faceUni: Record<Side, BoardUniforms> = { top: this.uniforms(), bottom: this.uniforms() }
  private bakes: Partial<Record<Side, SoftShadow>> = {}
  private bakeDirty = false
  private selBox?: THREE.Box3Helper
  private selRef: string | null = null
  /** zuletzt angeklicktes Bauteil (Nummer): Bei doppelten Bezeichnern gilt die Auswahl diesem, nicht dem ersten */
  private picked = -1
  private overlayTex?: THREE.DataTexture
  private overlayMats: THREE.MeshBasicMaterial[] = []
  private overlayGrid = ''
  /** Farbe je Bauteil im Wärmebild (Nummer wie parts) */
  private heat: THREE.Color[] | null = null
  private dirty = true
  private raf = 0
  private dead = false
  private ro: ResizeObserver
  private keys: THREE.DirectionalLight[] = []
  /** Lichtumgebung; entsteht mit dem ersten Bild */
  private env?: THREE.WebGLRenderTarget
  private size = 60
  private plain?: THREE.Shape
  private ground?: THREE.Mesh
  /** zuletzt gewählte Ansicht, solange der Nutzer die Kamera nicht bewegt hat – bei neuer Fenstergröße wird sie neu eingepasst */
  private viewKind?: ViewKind
  /** Blick aufs Gehäuse (viewCase), seither unberührt: Verschwindet das Gehäuse, kommt wieder die ganze Platine ins Bild */
  private caseView = false
  /** Zeichnung über dem 3D-Bild: Schilder, Maße */
  private over: HTMLCanvasElement

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    this.renderer.debug.checkShaderErrors = !!import.meta.env?.DEV // die Abfrage hält beim ersten Bild auf
    // Neutral gibt Farben so wieder, wie sie angelegt sind, und dämpft nur Glanzlichter – der Lack bleibt satt
    this.renderer.toneMapping = THREE.NeutralToneMapping
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.VSMShadowMap
    // Schattenkarten nur rechnen, wenn sich an den Bauteilen etwas ändert – nicht bei jedem Bild
    this.renderer.shadowMap.autoUpdate = false
    const dom = this.renderer.domElement
    el.appendChild(dom)
    this.over = document.createElement('canvas')
    this.over.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none'
    el.appendChild(this.over)

    this.scene.environmentIntensity = 0.86

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 6000)
    this.controls = new OrbitControls(this.camera, dom)
    this.controls.enableDamping = true
    this.controls.dampingFactor = 0.12
    this.controls.zoomToCursor = true
    this.controls.addEventListener('change', () => { this.dirty = true; this.scheduleDetail() })
    this.controls.addEventListener('start', () => { this.viewKind = undefined; this.caseView = false })

    // je ein Hauptlicht von oben und unten: Beide Seiten der Platine sind gleich gut zu sehen
    for (const d of [KEY_TOP, KEY_BOTTOM]) {
      const l = new THREE.DirectionalLight(0xfffaf2, 1.05)
      l.position.copy(d); l.castShadow = true
      l.shadow.mapSize.set(2048, 2048); l.shadow.radius = 5; l.shadow.blurSamples = 12; l.shadow.bias = -0.0006
      this.keys.push(l); this.scene.add(l, l.target)
    }
    this.root.add(this.boardGroup, this.overlayGroup, this.canvasGroup, this.curGroup, this.caseGroup, this.keepGroup)
    this.scene.add(this.root)
    this.pickRoot.add(this.partsGroup, this.modelsGroup)
    this.modelsGroup.rotation.x = -Math.PI / 2 // Modelle rechnen mit z nach oben
    this.caseGroup.rotation.x = -Math.PI / 2; this.caseGroup.add(this.caseMarks)

    // Klick = Auswahl (nur wenn nicht gezogen wurde)
    let down: { x: number; y: number } | null = null
    dom.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY } })
    dom.addEventListener('pointerup', e => {
      if (!down || e.button !== 0 || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
      this.click(e)
    })
    // Maus über der Platine (für Hinweise zu Bahnen und Pads, Fangpunkte beim Messen), höchstens einmal je Bild
    let moveAt: PointerEvent | null = null
    dom.addEventListener('pointermove', e => {
      if (!(this.onBoardPoint || this.meas) || e.buttons) return
      if (!moveAt) requestAnimationFrame(() => {
        const ev = moveAt; moveAt = null
        if (!ev || this.dead) return
        const ray = this.rayAt(ev)
        if (this.meas) { this.meas.hover = this.snapAt(ray, ev); this.dirty = true; return }
        const h = this.boardPoint(ray)
        this.onBoardPoint?.('move', h?.pt ?? null, h?.layer ?? '', { x: ev.clientX, y: ev.clientY })
      })
      moveAt = e
    })
    dom.addEventListener('pointerleave', e => { moveAt = null; if (this.meas) { this.meas.hover = null; this.dirty = true } this.onBoardPoint?.('move', null, '', { x: e.clientX, y: e.clientY }) })
    // Grafikkarte zurückgesetzt (Ruhezustand, Treiber): Lichtumgebung und Texturen neu malen – beides gab es nur im Grafikspeicher
    dom.addEventListener('webglcontextrestored', () => {
      if (!this.env) return
      this.env.dispose(); this.env = undefined; this.dirty = true
      if (!this.board) return
      this.paint(); this.bakeDirty = true; this.partsDirty = true
      this.layerStack?.dispose(); this.layerStack = undefined; this.applyStack()
    })

    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(el)
    this.resize()
    const loop = (now = 0) => {
      if (this.dead) return
      this.raf = requestAnimationFrame(loop)
      const dt = Math.min(0.05, (now - this.lastT) / 1000); this.lastT = now
      if (this.flow && this.curGroup.visible) { this.stepFlow(dt); this.dirty = true }
      // Modelle treffen einzeln ein: Stapel höchstens alle 150 ms neu bauen
      if (this.partsDirty && now - this.partsAt > 150) { this.partsAt = now; this.buildStacks() }
      // Ohne Platine ist nichts zu sehen: Schattierer und Licht vorzubereiten hielte beim Start rund 0,3 s auf
      if ((this.controls.update() || this.dirty) && this.board) this.draw()
    }
    loop()
  }

  /** Schattierer und Licht in einer ruhigen Minute vorbereiten, damit die erste Platine sofort da ist */
  warm() { if (!this.dead && !this.board && !this.env) this.draw() }
  private draw() {
    this.dirty = false
    if (!this.env) { this.env = studioEnv(this.renderer); this.scene.environment = this.env.texture }
    this.clip(); this.updateGround()
    this.layerStack?.order(this.above())
    if (this.bakeDirty) this.bake()
    this.renderer.render(this.scene, this.camera)
    this.drawOver()
  }
  /** Nah- und Ferngrenze der Kamera am Abstand ausrichten: sonst flimmern eng übereinander liegende Flächen auf großen Platinen */
  private clip() {
    const d = this.camera.position.distanceTo(this.controls.target), near = Math.max(0.05, d * 0.02), far = d + this.size * 14 + 400
    if (Math.abs(this.camera.near / near - 1) > 0.1 || Math.abs(this.camera.far / far - 1) > 0.1) { this.camera.near = near; this.camera.far = far; this.camera.updateProjectionMatrix() }
  }
  /** Steht die Kamera über der Platine? */
  private above() { return this.camera.position.y >= -(this.board?.thickness ?? 0) / 2 }

  /** Schatten der Unterlage bei flachem Blick ausblenden: Von der Seite würde die Ebene zu einem dunklen Streifen. */
  private updateGround() {
    const g = this.ground
    if (!g) return
    const off = this.camera.position.clone().sub(this.controls.target), el = off.y / Math.max(1e-6, off.length()) // sin(Höhenwinkel)
    const k = this.exploded() ? 0 : THREE.MathUtils.smoothstep(el, 0.1, 0.45)
    ;(g.material as THREE.MeshBasicMaterial).opacity = 0.62 * k
    g.visible = k > 0.01
  }

  dispose() {
    this.dead = true
    cancelAnimationFrame(this.raf); clearTimeout(this.detailTimer); this.ro.disconnect(); this.controls.dispose()
    this.clearBoard()
    for (const c of this.caseItems) { c.mesh.geometry.dispose(); freeMaterial(c.mesh.material) }
    freeTree(this.caseMarks); this.sinkMat.dispose()
    this.keys.forEach(l => l.dispose()); this.env?.dispose()
    this.renderer.dispose(); this.renderer.domElement.remove(); this.over.remove()
  }
  invalidate() { this.dirty = true }
  /** Platine mit Bauteilen herausgeben und das eigene Bild beenden. Der Besitzer ruft release(), wenn er sie nicht mehr braucht */
  take(): TakenBoard {
    const b = this.board!, bb = b.bbox
    this.buildStacks()
    this.dead = true; cancelAnimationFrame(this.raf); clearTimeout(this.detailTimer); this.ro.disconnect(); this.controls.dispose()
    if (this.ground) this.ground.visible = false
    this.scene.remove(this.root); this.keys.forEach(l => l.dispose()); this.env?.dispose()
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove(); this.over.remove()
    return { root: this.root, thickness: b.thickness, center: { x: (bb.minX + bb.maxX) / 2, y: (bb.minY + bb.maxY) / 2 }, size: { x: bb.maxX - bb.minX, y: bb.maxY - bb.minY }, release: () => { this.clearBoard(); this.sinkMat.dispose() } }
  }
  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight
    // ausgeblendet: Größe behalten, sonst würde die Ansicht auf ein winziges Fenster eingepasst
    if (w < 2 || h < 2) return
    this.renderer.setSize(w, h)
    const pr = this.renderer.getPixelRatio()
    this.over.width = Math.round(w * pr); this.over.height = Math.round(h * pr); this.over.style.width = w + 'px'; this.over.style.height = h + 'px'
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix()
    // Ansicht noch unberührt: bei geänderter Fenstergröße neu einpassen (die Leisten waren beim Laden evtl. anders groß)
    if (this.viewKind && this.board) this.view(this.viewKind)
    this.scheduleDetail()
    if (this.board) this.draw()
  }

  // ---------- Platine ----------
  private uniforms(): BoardUniforms { return { uBake: { value: null }, uBakeBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uBakeK: { value: 0 }, uCut: { value: NO_CUT() } } }
  /** Material der Platinenoberfläche: dazu gebackene Schatten und ein Ausschnitt, den die Nahansicht ersetzt */
  private boardMat(side: Side, u: BoardUniforms): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, bumpScale: 1.5, alphaTest: 0.5, side: side === 'top' ? THREE.FrontSide : THREE.BackSide })
    m.onBeforeCompile = s => {
      Object.assign(s.uniforms, u)
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vBoard;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vBoard = vec2(position.x, -position.y);')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vBoard; uniform sampler2D uBake; uniform vec4 uBakeBox; uniform float uBakeK; uniform vec4 uCut;')
        .replace('#include <map_fragment>', 'if (vBoard.x > uCut.x && vBoard.y > uCut.y && vBoard.x < uCut.z && vBoard.y < uCut.w) discard;\n#include <map_fragment>')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
          vec4 bake = texture2D(uBake, vec2((vBoard.x - uBakeBox.x) / uBakeBox.z, 1.0 - (vBoard.y - uBakeBox.y) / uBakeBox.w));
          float kKey = mix(1.0, bake.r, uBakeK), kSky = mix(1.0, bake.g, uBakeK);
          reflectedLight.directDiffuse *= kKey; reflectedLight.directSpecular *= kKey;
          reflectedLight.indirectDiffuse *= kSky; reflectedLight.indirectSpecular *= mix(1.0, kSky, 0.75);`)
    }
    m.customProgramCacheKey = () => 'platine'
    return m
  }

  setBoard(board: Board, style: BoardStyle) {
    const old = this.board, same = !!old && old.name === board.name && (['minX', 'minY', 'maxX', 'maxY'] as const).every(k => Math.abs(old.bbox[k] - board.bbox[k]) < 0.01)
    this.clearBoard()
    this.board = board; this.style = style
    const bb = board.bbox, W = bb.maxX - bb.minX, H = bb.maxY - bb.minY, cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2, T = board.thickness
    this.root.position.set(-cx, 0, -cy); this.pickRoot.position.copy(this.root.position)
    this.size = Math.max(W, H)
    this.plain = plainShape(board)
    this.buildSurface()
    this.setCurrents(null); this.setCanvasOverlay(null, null)
    // Wärmebild-Ebenen (oben und unten)
    const og = new THREE.ShapeGeometry(this.plain, 16)
    for (const side of [0, 1]) {
      const mat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.86, depthWrite: false, toneMapped: false, side: side ? THREE.BackSide : THREE.FrontSide })
      const mesh = new THREE.Mesh(og, mat); mesh.rotation.x = -Math.PI / 2; mesh.position.y = side ? -T - 0.03 : 0.03; mesh.renderOrder = 2
      this.overlayGroup.add(mesh); this.overlayMats.push(mat)
    }
    this.overlayGroup.visible = false

    // Bauteile. Reihenfolge: echtes Modell (setModels) vor erzeugtem Körper einer bekannten Bauform vor dem Körper aus der Datei
    const ctx = partContext(board, n => isGround(board.nets[n] ?? ''))
    for (const [at, f] of board.footprints.entries()) {
      if (f.dnp) continue
      const pk = classify(f), own = useFileBody(f, pk)
      if (pk.kind === 'none' && !own) continue
      let g: THREE.Group
      // durchscheinende Körper der Datei (z. B. Prüfpunkte mit 25 % Deckkraft) behalten genau ihre Deckkraft
      try { g = own && f.solids!.some(s => (s.opacity ?? 1) < 0.9) ? fileBody(f, pk) : buildPart(f, pk, ctx(f, pk)) } catch (e) { console.warn('Bauteil', f.ref, e); continue }
      g.position.set(f.at.x, f.side === 'bottom' ? -T : 0, f.at.y)
      g.rotation.y = f.rot * Math.PI / 180
      if (f.side === 'bottom') g.scale.y = -1
      g.userData.ref = f.ref
      this.partsGroup.add(g)
      this.parts.push({ f, at, pk, group: g, center: add(rotate({ x: pk.cx, y: pk.cy }, f.rot), f.at), fromFile: own || f.height !== undefined })
    }
    this.buildStacks()

    this.controls.minDistance = Math.max(0.5, this.size * 0.03); this.controls.maxDistance = this.size * 9 + 60
    // Dieselbe Platine, nur geändert (Modell zugeordnet, Wert bearbeitet): Blick behalten. Sonst senkrecht von oben, Kanten parallel.
    if (!same) { const kind = old?.name === board.name && this.viewKind || 'top'; this.resetModes(); this.view(kind) } else { if (this.viewKind) this.view(this.viewKind); this.applyStack(); this.setKeepouts(this.keepOn, this.keepKeys); this.markPop(); this.checkMeasure() }
    this.dirty = true
  }

  /** Alles zur bisherigen Platine wegräumen, auch im Grafikspeicher */
  private clearBoard() {
    clearTimeout(this.detailTimer); this.dropDetail()
    this.setCurrents(null); this.setCanvasOverlay(null, null)
    this.stacks?.dispose(); this.stacks = undefined
    this.layerStack?.dispose(); this.layerStack = undefined
    const seen = new Set<unknown>()
    for (const g of [this.boardGroup, this.partsGroup, this.modelsGroup, this.overlayGroup, this.keepGroup]) freeTree(g, seen)
    releaseParts()
    for (const e of this.modelGeo.values()) for (const x of e.list) { x.geo.dispose(); x.mats.forEach(m => m.dispose()) }
    this.modelGeo.clear()
    for (const s of SIDES) { this.bakes[s]?.dispose(); this.bakes[s] = undefined; this.faceUni[s].uBake.value = null; this.faceUni[s].uBakeK.value = 0; this.faceMats[s] = undefined }
    if (this.popLines) { this.popLines.parent?.remove(this.popLines); this.popLines.geometry.dispose(); freeMaterial(this.popLines.material); this.popLines = undefined }
    this.dropBare()
    this.parts = []; this.boxes = []; this.picked = -1; this.heat = null; this.overlayTex?.dispose(); this.overlayTex = undefined; this.overlayMats = []; this.overlayGrid = ''; this.ground = undefined
    this.labels.delete('heat'); this.placed.clear(); this.snapper = undefined
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox.dispose(); this.selBox = undefined }
  }

  /** Ober- und Unterseite, Kanten, Lochwände und der Schatten auf der Unterlage */
  private buildSurface() {
    const b = this.board!, T = b.thickness, bb = b.bbox, face = faceGeometry(b)
    for (const s of SIDES) {
      const m = this.faceMats[s] = this.boardMat(s, this.faceUni[s]), mesh = new THREE.Mesh(face, m)
      mesh.rotation.x = -Math.PI / 2; mesh.position.y = s === 'top' ? 0 : -T; mesh.name = 'face'
      this.boardGroup.add(mesh)
    }
    const area = { x0: bb.minX, y0: bb.minY, w: bb.maxX - bb.minX, h: bb.maxY - bb.minY }
    for (const s of SIDES) { this.bakes[s] = new SoftShadow(s, area); this.faceUni[s].uBake.value = this.bakes[s]!.target.texture; this.faceUni[s].uBakeBox.value.set(area.x0, area.y0, area.w, area.h) }
    const wall = (rings: { ring: Vec2[]; y0: number; y1: number; open?: boolean; turn?: 1 | -1 }[], mat: THREE.Material, name: string) => { if (!rings.length) { mat.dispose(); return } const m = new THREE.Mesh(wallGeometry(rings), mat); m.name = name; this.boardGroup.add(m) }
    // Lochwände: Hülsen aus Metall, blanke Löcher im Trägermaterial; ein Hauch kleiner als das Loch, damit nichts übersteht
    const all = drills(b).filter(d => d.top || d.bottom), n = all.length > 2500 ? 10 : all.length > 800 ? 16 : 28
    const walls = boardWalls(b, all, d => d.slot ? drillRing(d) : drillRing({ ...d, r: d.r * 0.985 }, d.r > 0.6 ? Math.max(n, 32) : n))
    wall(walls.edge.map(w => ({ ...w, y0: 0, y1: -T })), new THREE.MeshStandardMaterial({ map: this.edgeTexture(), roughness: 0.85, side: THREE.DoubleSide }), 'edge')
    const rings = (plated: boolean) => all.filter(d => d.plated === plated).flatMap(d => walls.of.get(d)!.map(w => ({ ...w, y0: -d.z0, y1: -d.z1 })))
    wall(rings(true), new THREE.MeshStandardMaterial({ color: this.style.finish === 'enig' ? 0xd9ae62 : 0xc9ccce, metalness: 1, roughness: 0.42, side: THREE.DoubleSide }), 'barrel')
    wall(rings(false), new THREE.MeshStandardMaterial({ color: FR4, roughness: 0.9, side: THREE.DoubleSide }), 'hole')
    // Boden einseitig offener Bohrungen: Sackloch (Kupfer) oder von der Gegenseite mit Lack verschlossen
    const caps = all.filter(d => d.top !== d.bottom)
    if (caps.length) {
      const geo: number[] = []
      for (const d of caps) { const r = drillRing(d, 14), y = d.top ? -d.z1 + 0.012 : -d.z0 - 0.012; for (let i = 0; i < r.length; i++) { const q = r[(i + 1) % r.length]; geo.push(d.c.x, y, d.c.y, r[i].x, y, r[i].y, q.x, y, q.y) } }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(geo, 3)); g.computeVertexNormals()
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: MASKS[this.style.mask]?.base ?? '#0b4a2b', roughness: 0.7, side: THREE.DoubleSide })); m.name = 'caps'; this.boardGroup.add(m)
    }
    // Schatten auf der Unterlage: weich und dicht unter der Platine
    const gs = groundShadow(b.outline[0] ?? [], area, this.size), tex = new THREE.CanvasTexture(gs.image)
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(gs.area.w, gs.area.h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }))
    ground.rotation.x = -Math.PI / 2; ground.position.set(gs.area.x0 + gs.area.w / 2 + this.size * 0.008, -T - Math.max(1.2, this.size * 0.02), gs.area.y0 + gs.area.h / 2 + this.size * 0.012); ground.renderOrder = -1; ground.name = 'ground'
    this.boardGroup.add(ground); this.ground = ground
    this.paint()
  }

  /** Platinenkante: Trägermaterial mit den Glasgewebelagen, oben und unten die dünne Lackschicht */
  private edgeTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas'), H = 64; c.width = 64; c.height = H
    const x = c.getContext('2d')!, col = new THREE.Color(FR4), m = MASKS[this.style.mask] ?? MASKS.green
    for (let y = 0; y < H; y++) { const k = 0.93 + 0.1 * Math.sin(y * 1.05) + (y % 7 === 0 ? -0.06 : 0), q = col.clone().multiplyScalar(k); x.fillStyle = '#' + q.getHexString(); x.fillRect(0, y, 64, 1) }
    x.fillStyle = m.base; x.fillRect(0, 0, 64, 2); x.fillRect(0, H - 2, 64, 2)
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.repeat.set(0.25, 1); t.anisotropy = 8
    return t
  }

  /** Zeichenfläche als Textur; nach dem Hochladen wird ihr Arbeitsspeicher freigegeben */
  private texture(c: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture {
    const t = new THREE.CanvasTexture(c)
    t.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    t.onUpdate = () => { t.onUpdate = () => {}; c.width = c.height = 1 }
    return t
  }
  private skin(m: THREE.MeshStandardMaterial, p: { color: HTMLCanvasElement; data: HTMLCanvasElement }) {
    m.map?.dispose(); m.roughnessMap?.dispose()
    m.map = this.texture(p.color, true)
    m.roughnessMap = m.metalnessMap = m.bumpMap = this.texture(p.data, false)
    m.needsUpdate = true
  }
  private paint() {
    if (!this.board || !this.faceMats.top) return
    // so fein, dass die ganze Platine auf dem Bildschirm scharf ist; näher heran übernimmt die Nahansicht
    const px = Math.max(this.renderer.domElement.width, this.renderer.domElement.height) * 1.4, max = Math.min(this.renderer.capabilities.maxTextureSize, px > 6144 ? 8192 : px > 4096 ? 6144 : 4096)
    for (const s of SIDES) this.skin(this.faceMats[s]!, paintSide(this.board, s, this.style, max))
    this.basePpm = basePpm(this.board, max)
    freeCanvases()
    this.dirty = true
    this.dropDetail(); this.scheduleDetail()
  }
  setStyle(style: BoardStyle) {
    const old = this.style
    this.style = style
    if (!this.board) return
    // Kante, Hülsen und Lochböden tragen Lack- bzw. Oberflächenfarbe
    if (old.mask !== style.mask || old.finish !== style.finish) for (const c of this.boardGroup.children) {
      const m = (c as THREE.Mesh).material as THREE.MeshStandardMaterial
      if (c.name === 'edge') { m.map?.dispose(); m.map = this.edgeTexture(); m.needsUpdate = true }
      if (c.name === 'barrel') m.color.set(style.finish === 'enig' ? 0xd9ae62 : 0xc9ccce)
      if (c.name === 'caps') m.color.set(MASKS[style.mask]?.base ?? '#0b4a2b')
    }
    this.paint()
    if (this.layerStack) { this.layerStack.dispose(); this.layerStack = undefined; this.applyStack() }
  }

  // ---------- Nahansicht: sichtbaren Ausschnitt in Bildschirmauflösung nachzeichnen ----------
  private basePpm = 64
  private detail?: { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; key: string; side: Side }
  private detailTimer = 0
  private scheduleDetail() { clearTimeout(this.detailTimer); if (!this.dead) this.detailTimer = window.setTimeout(() => this.updateDetail(), 160) }
  private dropDetail() {
    const d = this.detail
    if (!d) return
    d.mesh.parent?.remove(d.mesh); d.mesh.geometry.dispose(); d.mat.map?.dispose(); d.mat.roughnessMap?.dispose(); d.mat.dispose()
    this.faceUni[d.side].uCut.value.copy(NO_CUT())
    this.detail = undefined; this.dirty = true
  }
  /**
   * Ausschnitt und nötige Auflösung aus der Kamera bestimmen; ist die Grundtextur fein genug, gibt es keine Auflage.
   * hPx = Höhe des ganzen Bildes in Bildpunkten, limit = größte Textur.
   */
  private updateDetail(hPx = this.renderer.domElement.height, limit = 3072) {
    const b = this.board
    if (!b || !this.faceMats.top || this.stackOn()) return
    const T = b.thickness, side: Side = this.above() ? 'top' : 'bottom', top = side === 'top'
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), top ? 0 : T), ray = new THREE.Raycaster(), hit = new THREE.Vector3()
    const rx = this.root.position.x, rz = this.root.position.z, pts: { x: number; y: number; d: number }[] = []
    this.camera.updateMatrixWorld()
    for (let i = 0; i <= 6; i++) for (let j = 0; j <= 6; j++) {
      ray.setFromCamera(new THREE.Vector2(i / 3 - 1, j / 3 - 1), this.camera)
      if (ray.ray.intersectPlane(plane, hit)) pts.push({ x: hit.x - rx, y: hit.z - rz, d: hit.distanceTo(this.camera.position) })
    }
    if (!pts.length) { this.dropDetail(); return }
    // Bildschirmpixel je mm an der nächsten sichtbaren Stelle
    const need = hPx / (2 * Math.min(...pts.map(p => p.d)) * Math.tan(this.camera.fov * Math.PI / 360))
    if (need <= this.basePpm * 1.15) { this.dropDetail(); return }
    const bb = b.bbox, maxPx = Math.min(limit, this.renderer.capabilities.maxTextureSize), ppm = Math.min(need * 1.1, 2000)
    let x0 = Math.min(...pts.map(p => p.x)), x1 = Math.max(...pts.map(p => p.x)), y0 = Math.min(...pts.map(p => p.y)), y1 = Math.max(...pts.map(p => p.y))
    const mx = (x1 - x0) * 0.12, my = (y1 - y0) * 0.12
    x0 = Math.max(bb.minX, x0 - mx); x1 = Math.min(bb.maxX, x1 + mx); y0 = Math.max(bb.minY, y0 - my); y1 = Math.min(bb.maxY, y1 + my)
    // schräger Blick: Ausschnitt um die Bildmitte begrenzen, damit die Auflösung reicht
    const span = maxPx / ppm
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera)
    const c = ray.ray.intersectPlane(plane, hit) ? { x: hit.x - rx, y: hit.z - rz } : { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }
    const cut = (a: number, z: number, m: number): [number, number] => { if (z - a <= span) return [a, z]; const s = Math.min(z - span, Math.max(a, m - span / 2)); return [s, s + span] }
    ;[x0, x1] = cut(x0, x1, c.x); [y0, y1] = cut(y0, y1, c.y)
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) { this.dropDetail(); return }
    const r: PaintRegion = { x0, y0, x1, y1 }, px = Math.round(Math.min(maxPx, Math.max(x1 - x0, y1 - y0) * ppm))
    if (px / Math.max(x1 - x0, y1 - y0) <= this.basePpm * 1.15) { this.dropDetail(); return }
    const key = [side, ...[x0, y0, x1, y1].map(v => v.toFixed(2)), px, this.style.mask, this.style.finish].join('|')
    if (this.detail?.key === key) return
    const p = paintSide(b, side, this.style, px, r)
    this.dropDetail()
    // dieselbe Beleuchtung wie die Grundfläche, aber ohne deren Ausschnitt
    const u = this.faceUni[side], mat = this.boardMat(side, { ...u, uCut: { value: NO_CUT() } })
    this.skin(mat, p)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute([x0, -y1, 0, x1, -y1, 0, x1, -y0, 0, x0, -y0, 0], 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); geo.setIndex([0, 1, 2, 0, 2, 3])
    // zwei Bildpunkte Überlappung: Der Ausschnitt in der Grundfläche ist etwas kleiner als die Auflage, sonst blitzt der Hintergrund durch
    mat.polygonOffset = true; mat.polygonOffsetFactor = mat.polygonOffsetUnits = -1
    const mesh = new THREE.Mesh(geo, mat), m = Math.min(2 / need, (x1 - x0) / 8, (y1 - y0) / 8); mesh.rotation.x = -Math.PI / 2; mesh.position.y = top ? 0 : -T
    this.boardGroup.add(mesh)
    u.uCut.value.set(x0 + m, y0 + m, x1 - m, y1 - m)
    this.detail = { mesh, mat, key, side }
    this.dirty = true
  }

  // ---------- Bauteile ----------
  /** Baum des gezeigten Körpers: echtes Modell oder erzeugter Körper */
  private shown(p: PartEntry): THREE.Group { return this.realOn && p.alt ? p.alt : p.group }
  private touchParts() { this.partsDirty = true; this.dirty = true }
  /** Ausstehende Umbauten sofort erledigen (vor einem Bild) */
  private flush() { if (this.partsDirty) this.buildStacks() }
  private buildStacks() {
    this.partsDirty = false
    const T = this.board?.thickness ?? 0
    this.pickRoot.updateMatrixWorld(true)
    const items: BatchItem[] = [], base = this.pickRoot.matrixWorld, n = this.parts.length
    this.parts.forEach((p, i) => collect(this.shown(p), base, i, p.f.side === 'bottom' ? 1 : 0, items))
    // Modelle ohne Bauteil (nur in der Datei platziert) laufen unter eigenen Nummern mit
    const free = this.realOn ? this.modelsGroup.children.filter(c => c.userData.free) : []
    free.forEach((c, k) => collect(c, base, n + k, c.userData.side === 'bottom' ? 1 : 0, items))
    this.stacks?.dispose()
    this.stacks = new PartStacks(items, n + free.length, T)
    this.root.add(this.stacks.group)
    this.boxes = Array.from({ length: n + free.length }, () => new THREE.Box3())
    const q = new THREE.Box3()
    for (const i of items) this.boxes[i.part].union(q.copy(i.geo.boundingBox!).applyMatrix4(i.matrix))
    this.applyParts()
    if (this.stackOn()) this.applyStack()
    this.shadowFrame()
    this.select(this.selRef); this.markPop()
    // Bauteile ragen vielleicht weiter hinaus als vorher (Modelle geladen): unberührte Ansicht neu einpassen
    if (this.viewKind && this.board) this.view(this.viewKind)
  }
  /** Sichtbarkeit, Abblenden und Farben auf die Stapel übertragen */
  private applyParts(moved = true) {
    const s = this.stacks
    if (!s) return
    const pop = this.pop && new Set(this.pop.steps.slice(0, this.pop.i + 1).flat()), all = this.pop && new Set(this.pop.steps.flat())
    const ref = (i: number) => this.parts[i]?.f.ref ?? ''
    const dim = this.dim, ghost = dim !== null ? dim.op : this.stackOpt.xray ? 0.2 : null
    // Nur aufgedruckte Teile laufen hinter den Bauteilen mit und sind selbst Ersatzdarstellungen
    const bare: ReturnType<typeof this.bareOf>[] = [...this.parts.map(p => this.bareOf(p)), ...this.modelsGroup.children.filter(c => c.userData.free).map(c => c.userData.printed ? 'stand' as const : undefined)], only = this.bareOnly && this.realOn && !this.heat
    // Mit „Nur Ersatzdarstellungen hervorheben" treten alle anderen zurück. Eigenes Abblenden (Werkzeug, Röntgenbild) geht vor
    const fade = (i: number) => ghost !== null ? !(dim?.keep.has(ref(i))) : only ? !bare[i] : bare[i] === 'load'
    s.state(i => this.partsOn && (!pop || pop.has(ref(i)) || !all!.has(ref(i))), fade, ghost ?? (only ? 0.28 : 0.5), this.heat)
    for (const l of this.bareLines) l.visible = this.partsOn && !this.heat
    if (moved) { this.renderer.shadowMap.needsUpdate = true; this.bakeDirty = true }
    this.dirty = true
  }
  /** Schattenkameras eng um die Bauteile legen */
  private shadowFrame() {
    const b = this.board
    if (!b) return
    const wb = new THREE.Box3(new THREE.Vector3(b.bbox.minX, -b.thickness - 1, b.bbox.minY), new THREE.Vector3(b.bbox.maxX, 1, b.bbox.maxY))
    for (const x of this.boxes) if (!x.isEmpty()) wb.union(x)
    wb.translate(this.root.position)
    const c = wb.getCenter(new THREE.Vector3()), r = wb.getSize(new THREE.Vector3()).length() / 2 + 2
    this.keys.forEach((l, i) => {
      l.position.copy(c).addScaledVector(i ? KEY_BOTTOM : KEY_TOP, r * 2); l.target.position.copy(c); l.updateMatrixWorld(); l.target.updateMatrixWorld()
      const s = l.shadow.camera; s.left = s.bottom = -r; s.right = s.top = r; s.near = r * 0.5; s.far = r * 3.5; s.updateProjectionMatrix()
    })
    this.renderer.shadowMap.needsUpdate = true
  }
  /** Weiche Schatten auf der Platine neu rechnen: nur die Bauteile zeichnen, alles andere kurz ausblenden */
  private bake() {
    this.bakeDirty = false
    const b = this.board, s = this.stacks
    if (!b || !s || !this.bakes.top) return
    const on = this.partsOn && !this.exploded() && !this.stackOpt.xray, hide = this.root.children.filter(c => c !== s.group && c.visible), ground = this.selBox
    for (const k of SIDES) this.faceUni[k].uBakeK.value = on ? 1 : 0
    if (!on) return
    hide.forEach(c => { c.visible = false }); if (ground) ground.visible = false
    this.scene.updateMatrixWorld()
    s.withoutGhosts(() => SIDES.forEach((k, i) => this.bakes[k]!.update(this.renderer, this.scene, { x: this.root.position.x, z: this.root.position.z }, i ? -b.thickness : 0, Math.max(0.5, s.reach[i]))))
    hide.forEach(c => { c.visible = true }); if (ground) ground.visible = true
  }

  setPartsVisible(v: boolean) { if (this.popLines) this.popLines.visible = v; if (this.partsOn === v) return; this.partsOn = v; this.applyParts() }

  // ---------- Kamera ----------
  /** Ecken von allem, was im Bild sein soll (Weltkoordinaten) */
  private fitPoints(): V3[] {
    const b = this.board, o = this.root.position, out: V3[] = []
    if (!b) return corners([-30, -2, -30], [30, 2, 30])
    const [up, dn] = this.lift, T = b.thickness, m = this.exploded() ? 1 : 0
    out.push(...corners([b.bbox.minX + o.x, -T - dn * m, b.bbox.minY + o.z], [b.bbox.maxX + o.x, up * m, b.bbox.maxY + o.z]))
    if (this.partsOn) this.boxes.forEach((x, i) => {
      if (x.isEmpty()) return
      // Neben der Platine geparkte Teile sollen sie nicht winzig machen; der Import nennt sie
      if (x.max.x < b.bbox.minX - 2 || x.min.x > b.bbox.maxX + 2 || x.max.z < b.bbox.minY - 2 || x.min.z > b.bbox.maxY + 2) return
      // Überstehende Stecker gehören ins Bild, lange Anschlusskabel nur ein Stück weit
      const y = this.liftOf(i), lim = Math.max(12, 0.25 * Math.max(b.bbox.maxX - b.bbox.minX, b.bbox.maxY - b.bbox.minY))
      out.push(...corners([Math.max(x.min.x, b.bbox.minX - lim) + o.x, x.min.y + y, Math.max(x.min.z, b.bbox.minY - lim) + o.z], [Math.min(x.max.x, b.bbox.maxX + lim) + o.x, x.max.y + y, Math.min(x.max.z, b.bbox.maxY + lim) + o.z]))
    })
    // im Schritt „Gehäuse" gehört das Gehäuse ganz ins Bild, nicht nur die Platine darin
    this.caseGroup.updateWorldMatrix(true, false)
    for (const c of this.caseItems) if (!c.ghost) { c.mesh.updateMatrixWorld(); const x = new THREE.Box3().setFromObject(c.mesh); if (!x.isEmpty()) out.push(...corners([x.min.x, x.min.y, x.min.z], [x.max.x, x.max.y, x.max.z])) }
    return out
  }
  /** Streifen des Bildes, die Bedienleisten verdecken (Klassen der App oder data-inset="t|r|b|l") */
  private insets(fit = false): Inset {
    const i: Inset = { l: 0, r: 0, t: 0, b: 0 }, host = this.el.parentElement, c = this.el.getBoundingClientRect()
    if (!host?.querySelectorAll || c.width < 50 || c.height < 50) return i
    for (const e of host.querySelectorAll<HTMLElement>('.viewbar, .legend, .timeline, [data-inset]')) {
      const r = e.getBoundingClientRect()
      if (r.width < 2 || r.height < 2 || r.right < c.left || r.left > c.right || r.bottom < c.top || r.top > c.bottom) continue
      const at = e.dataset.inset ?? (e.classList.contains('viewbar') ? 't' : e.classList.contains('timeline') ? 'b' : 'r')
      if (at === 't') i.t = Math.max(i.t, (r.bottom - c.top + 6) / c.height)
      if (at === 'b') i.b = Math.max(i.b, (c.bottom - r.top + 6) / c.height)
      if (at === 'l') i.l = Math.max(i.l, (r.right - c.left + 6) / c.width)
      if (at === 'r') i.r = Math.max(i.r, (c.right - r.left + 6) / c.width)
    }
    // Schilder dagegen gehören nie unter eine Leiste
    if (!fit) return { l: Math.min(i.l, 0.7), r: Math.min(i.r, 0.7), t: Math.min(i.t, 0.6), b: Math.min(i.b, 0.6) }
    // Leisten dürfen nicht beliebig viel kosten: in kleinen Fenstern liegt die Platine lieber teilweise darunter
    const side = c.width > 600 ? 0.43 : 0.28
    // auseinandergezogene Lagen: rechts zusätzlich Platz für ihre Beschriftung
    const names = this.exploded() ? Math.min(0.36, 220 / c.width) : 0
    return { l: Math.min(i.l, side), r: Math.min(i.r, side) + names, t: Math.min(i.t, 0.3), b: Math.min(i.b, c.height > c.width ? 0.48 : 0.3) }
  }
  /** Ganze Platine samt Bauteilen ins Bild: schräg, senkrecht von oben oder unten (Seite wie beim Umblättern gewendet), flach von vorn */
  view(kind: ViewKind, inset?: Inset) {
    const dir: V3 = kind === 'top' ? [0, 1, 0] : kind === 'bottom' ? [0, -1, 0] : kind === 'front' ? [0, 0.28, 0.95] : [-0.42, 0.62, 0.66], flat = kind === 'top' || kind === 'bottom'
    const T = this.board?.thickness ?? 0, f = fitCamera(this.fitPoints(), dir, flat ? [0, 0, -1] : [0, 1, 0], this.camera.fov, this.camera.aspect, flat ? 0.035 : 0.05, inset ?? this.insets(true), kind === 'bottom' ? -T : 0)
    this.place(f.target, f.eye, kind)
  }
  /** Unberührte Ansicht neu einpassen, z. B. nachdem eine Bedienkarte auf- oder zugegangen ist */
  refit() { if (this.viewKind && this.board) this.view(this.viewKind) }
  /** Schaut die Kamera (fast) senkrecht auf eine Seite der Platine, dann diese Seite; sonst null */
  facing(): Side | null {
    const o = this.camera.position.clone().sub(this.controls.target).normalize()
    return o.y > 0.97 ? 'top' : o.y < -0.97 ? 'bottom' : null
  }
  private place(target: V3, eye: V3, kind?: ViewKind) {
    // Nachlauf der letzten Mausbewegung anhalten, sonst rutscht die neue Ansicht weg
    const c = this.controls as unknown as { _sphericalDelta?: THREE.Spherical; _panOffset?: THREE.Vector3; _scale?: number }
    c._sphericalDelta?.set(0, 0, 0); c._panOffset?.set(0, 0, 0); c._scale = 1
    const d = Math.hypot(eye[0] - target[0], eye[1] - target[1], eye[2] - target[2])
    this.controls.minDistance = Math.min(this.controls.minDistance, d); this.controls.maxDistance = Math.max(this.controls.maxDistance, d)
    this.controls.target.set(...target); this.camera.position.set(...eye)
    // winziger Versatz legt fest, was im Bild oben ist: Die Unterseite erscheint seitlich gespiegelt wie im Layout, Schrift ist lesbar
    if (kind === 'top') this.camera.position.z += 1e-4 * d
    if (kind === 'bottom') this.camera.position.z -= 1e-4 * d
    this.camera.up.set(0, 1, 0)
    this.controls.update()
    this.viewKind = kind; this.caseView = false; this.dirty = true
    this.scheduleDetail()
  }

  /** Nummer des Bauteils; bei doppelten Bezeichnern (mehrfach aufgebaute Schaltungsteile) des zuletzt angeklickten */
  private indexOf(ref: string) { return this.parts[this.picked]?.f.ref === ref ? this.picked : this.parts.findIndex(e => e.f.ref === ref) }
  select(ref: string | null) {
    if (this.selBox) { this.scene.remove(this.selBox); this.selBox.dispose(); this.selBox = undefined }
    this.selRef = ref
    const i = ref ? this.indexOf(ref) : -1, b = this.boxes[i]
    if (b && !b.isEmpty()) { this.selBox = new THREE.Box3Helper(b.clone().expandByScalar(0.06).translate(new THREE.Vector3(this.root.position.x, this.liftOf(i), this.root.position.z)), 0x4cc2ff); this.scene.add(this.selBox) }
    this.dirty = true
  }
  focus(ref: string) {
    this.flush()
    const i = this.indexOf(ref), p = this.parts[i], b = this.boxes[i]
    if (!p || !b || b.isEmpty()) return
    const c = b.getCenter(new THREE.Vector3()).add(this.root.position); c.y += this.liftOf(i)
    const off = this.camera.position.clone().sub(this.controls.target)
    // Bauteil auf der abgewandten Seite: Platine wenden, sonst sähe man nur das Trägermaterial
    if ((p.f.side === 'bottom') === (off.y > 0)) off.y = -off.y
    off.setLength(Math.max(this.size * 0.35, Math.max(p.pk.l, p.pk.w) * 6))
    this.place([c.x, c.y, c.z], [c.x + off.x, c.y + off.y, c.z + off.z])
  }

  /** Gegenstecker mit Kabeln an den genannten Steckverbindern einblenden. */
  setPlugged(refs: Set<string>) {
    let changed = false
    for (const p of this.parts) { const plug = p.group.getObjectByName('plug'); if (plug && plug.visible !== refs.has(p.f.ref)) { plug.visible = refs.has(p.f.ref); changed = true } }
    if (changed) this.touchParts()
  }

  // ---------- Echte 3D-Modelle (STEP) ----------
  private modelGeo = new Map<string, { src: StepMeshData[]; kind: string; list: { geo: THREE.BufferGeometry; mats: THREE.Material[] }[] }>()
  private realOn = true
  /** Netz eines STEP-Modells als three.js-Geometrie (je Modell einmal, von allen Platzierungen geteilt). */
  private geometryFor(key: string, meshes: StepMeshData[], pk: PkgInfo | undefined, up: RGB) {
    const old = this.modelGeo.get(key), kind = pk ? pk.kind + '/' + (pk.style ?? '') : ''
    // dieselbe Datei wie zuvor; ein ausgetauschtes Modell trägt denselben Schlüssel, aber neue Netze
    if (old && old.src === meshes) return old.list
    if (old) for (const x of old.list) { x.geo.dispose(); x.mats.forEach(m => m.dispose()) }
    // Aufdrucke liegen in vielen Modellen genau in der Fläche des Körpers und flimmern dann: kleinere Netze eine Spur nach vorn holen
    const vol = meshes.map(m => new THREE.Box3().setFromArray(m.position).getSize(new THREE.Vector3())).map(v => v.x * v.y * v.z), big = vol.indexOf(Math.max(...vol))
    const mat = (l: Look, i: number) => new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(...l.rgb, THREE.SRGBColorSpace), metalness: l.metal, roughness: l.rough, ...(i !== big ? { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 } : {}) })
    const looks = stepLooks(meshes, pk, up)
    const list = meshes.map((m, i) => {
      const geo = new THREE.BufferGeometry(), l = looks[i]
      geo.setAttribute('position', new THREE.BufferAttribute(m.position, 3))
      geo.setIndex(new THREE.BufferAttribute(l.index ?? m.index, 1))
      if (m.normal) geo.setAttribute('normal', new THREE.BufferAttribute(m.normal, 3)); else geo.computeVertexNormals()
      for (const g of l.groups) geo.addGroup(g.start, g.count, g.look)
      return { geo, mats: l.looks.map(x => mat(x, i)) }
    })
    this.modelGeo.set(key, { src: meshes, kind, list })
    return list
  }
  /** Platzierte STEP-Modelle anzeigen; das generierte Modell des zugehörigen Bauteils wird ausgeblendet. */
  setModels(placements: Model3D[], data: Map<string, StepMeshData[]>) {
    this.modelsGroup.clear()
    for (const p of this.parts) p.alt = undefined
    this.touchParts()
    if (!this.board) return
    const T = this.board.thickness, F = this.board.footprints, byRef = new Map<string, PartEntry[]>(), byPart = new Map(this.parts.map(p => [p.f, p]))
    for (const p of this.parts) { const l = byRef.get(p.f.ref); if (l) l.push(p); else byRef.set(p.f.ref, [p]) }
    // Mehrfach aufgebaute Schaltungsteile tragen dieselben Bezeichner: Dann gilt der Platz des Bauteils (fp), ohne diese Angabe das
    // nächstgelegene Bauteil der Seite – sonst stünden Modell und erzeugter Körper ineinander
    const partOf = (pl: Model3D) => {
      const own = pl.fp !== undefined && F[pl.fp]?.ref === pl.ref ? byPart.get(F[pl.fp]) : undefined
      if (own) return own
      const l = pl.ref ? byRef.get(pl.ref) : undefined
      if (!l || l.length < 2) return l?.[0]
      const d = (p: PartEntry) => Math.min(Math.hypot(p.f.at.x - pl.at.x, p.f.at.y - pl.at.y), Math.hypot(p.center.x - pl.at.x, p.center.y - pl.at.y)) + (p.f.side === pl.side ? 0 : 1e6)
      return l.reduce((a, p) => d(p) < d(a) ? p : a)
    }
    for (const pl of placements) {
      const meshes = data.get(pl.key)
      if (!meshes) continue
      const holder = new THREE.Group(), inner = new THREE.Group(), part = partOf(pl), rad = Math.PI / 180
      inner.rotation.set(pl.rx * rad, pl.ry * rad, pl.rz * rad, 'ZYX')
      const up: RGB = [-Math.sin(pl.ry * rad), Math.cos(pl.ry * rad) * Math.sin(pl.rx * rad), Math.cos(pl.ry * rad) * Math.cos(pl.rx * rad)]
      for (const { geo, mats } of this.geometryFor(pl.key, meshes, part?.pk, up)) inner.add(new THREE.Mesh(geo, mats))
      holder.add(inner)
      // Unterseite: erst um x wenden, dann in der Platinenebene drehen (wie modelPlacement im STEP-Export)
      holder.rotation.set(pl.side === 'bottom' ? Math.PI : 0, 0, pl.rot * rad, 'ZYX')
      holder.position.set(pl.at.x, -pl.at.y, pl.side === 'bottom' ? -T - pl.dz : pl.dz)
      holder.userData.ref = pl.ref; holder.userData.side = pl.side
      if (part) { if (!part.alt) { part.alt = new THREE.Group(); part.alt.userData.ref = pl.ref; this.modelsGroup.add(part.alt) } part.alt.add(holder) }
      else { holder.userData.free = true; holder.userData.printed = pl.key.startsWith(PRINTED); this.modelsGroup.add(holder) }
    }
    // Körper ohne Bauteil tragen ihre Maße im Schlüssel: Ein geänderter Umriss gibt den alten frei
    const now = new Set(placements.map(p => p.key))
    for (const [k, e] of this.modelGeo) if (!now.has(k) && (k.startsWith(PRINTED) || k.startsWith(FREE))) { for (const x of e.list) { x.geo.dispose(); x.mats.forEach(m => m.dispose()) } this.modelGeo.delete(k) }
  }
  private bare: ReadonlyMap<number, 'load' | 'stand' | 'drawn'> = new Map()
  private bareOnly = false
  private bareLines: THREE.LineSegments[] = []
  /** Bauteile ohne echtes Modell kenntlich machen (Platz in Board.footprints): Der Ersatzkörper steht voll da, ein farbiger Rahmen auf der Platine
   *  und Winkel an der Oberkante sagen, dass er gezeichnet ist; was noch lädt, scheint durch. only: die echten abblenden, damit die Ersatz-
   *  darstellungen auffallen. Angenommene sehen normal aus, fallen mit only aber auch auf. */
  setBare(bare: ReadonlyMap<number, 'load' | 'stand' | 'drawn'>, only = false) { this.bare = bare; this.bareOnly = only; this.touchParts() }
  /** Zustand eines Bauteils; im Wärmebild und mit „Echte 3D-Modelle" aus gilt die Kennzeichnung nicht */
  private bareOf(p: PartEntry | undefined) { return p && this.realOn && !this.heat && !p.alt ? this.bare.get(p.at) : undefined }
  /** Hülle ohne angesteckten Gegenstecker samt Kabel: Der gehört nicht zum Bauteil */
  private bodyOf(p: PartEntry, i: number): THREE.Box3 | undefined {
    const plug = p.group.getObjectByName('plug'); if (!plug?.visible || p.alt && this.realOn) return this.boxes[i]
    const b = new THREE.Box3(), q = new THREE.Box3(), back = this.pickRoot.matrixWorld.clone().invert(), walk = (o: THREE.Object3D) => { if (o === plug) return; const g = (o as THREE.Mesh).geometry; if (g && o.visible) { if (!g.boundingBox) g.computeBoundingBox(); b.union(q.copy(g.boundingBox!).applyMatrix4(back.clone().multiply(o.matrixWorld))) } o.children.forEach(walk) }
    walk(p.group); return b
  }
  private dropBare() { for (const l of this.bareLines) { l.parent?.remove(l); l.geometry.dispose(); freeMaterial(l.material) } this.bareLines = [] }
  /** Nur gedruckte Teile (drawnParts.ts), deren Ersatzkörper mit setModels kommt: Sie bekommen denselben Rahmen */
  private printed: readonly DrawnPart[] = []
  setPrinted(l: readonly DrawnPart[]) { if (this.printed !== l) { this.printed = l; this.touchParts() } }
  private markBare() {
    this.dropBare()
    /** Rahmen am Fuß und Winkel an den Ecken der Oberkante */
    const frame = (out: number[], X: number[], Z: number[], low: number, high: number) => {
      const tick = Math.min(X[1] - X[0], Z[1] - Z[0]) * 0.28
      for (const [i0, j0, i1, j1] of [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]]) out.push(X[i0], low, Z[j0], X[i1], low, Z[j1])
      for (const x of [0, 1]) for (const z of [0, 1]) out.push(X[x], high, Z[z], X[x] + (x ? -tick : tick), high, Z[z], X[x], high, Z[z], X[x], high, Z[z] + (z ? -tick : tick))
    }
    const pop = this.pop && new Set(this.pop.steps.slice(0, this.pop.i + 1).flat()), all = this.pop && new Set(this.pop.steps.flat()), P: Record<'load' | 'stand', number[]> = { load: [], stand: [] }
    this.parts.forEach((p, i) => {
      const s = this.bareOf(p), b = s && this.bodyOf(p, i)
      if (!s || s === 'drawn' && !this.bareOnly || !b || b.isEmpty() || pop && all!.has(p.f.ref) && !pop.has(p.f.ref)) return
      // Rahmen dort, wo das Teil aufsitzt; Beine in den Bohrungen zählen nicht
      const y = this.liftOf(i), T = this.board?.thickness ?? 1.6, back = p.f.side === 'bottom', low = back ? Math.min(-T, b.max.y) - 0.02 : Math.max(0, b.min.y) + 0.02, high = back ? b.min.y : b.max.y
      frame(P[s === 'load' ? 'load' : 'stand'], [b.min.x, b.max.x], [b.min.z, b.max.z], low + y, high + y)
    })
    // Teile, die nur im Bestückungsdruck stehen
    if (this.realOn && !this.heat) for (const d of this.printed) { const T = this.board?.thickness ?? 1.6, up = d.side === 'top', y = up ? this.lift[0] : -this.lift[1]; frame(P.stand, [d.at.x - d.l / 2, d.at.x + d.l / 2], [d.at.y - d.w / 2, d.at.y + d.w / 2], y + (up ? 0.02 : -T - 0.02), y + (up ? d.h : -T - d.h)) }
    for (const k of ['load', 'stand'] as const) {
      if (!P[k].length) continue
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P[k], 3))
      const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial(k === 'load' ? { color: 0x9aa7b4, transparent: true, opacity: 0.55 } : { color: 0xe08a3c, transparent: true, opacity: 0.95, toneMapped: false }))
      l.renderOrder = 21; l.visible = this.partsOn; this.root.add(l); this.bareLines.push(l)
    }
  }
  setRealModels(on: boolean) { if (this.realOn === on) return; this.realOn = on; this.touchParts() }

  // ---------- Allgemeines Bild-Overlay (z. B. EMV) ----------
  private canvasGroup = new THREE.Group()
  setCanvasOverlay(top: HTMLCanvasElement | null, bottom: HTMLCanvasElement | null) {
    freeTree(this.canvasGroup)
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
  private boardPoint(ray: THREE.Raycaster): { pt: Vec2; layer: string; side: Side } | null {
    if (!this.board) return null
    const T = this.board.thickness, above = this.above()
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), above ? 0 : T), new THREE.Vector3())
    if (!p) return null
    return { pt: { x: p.x - this.root.position.x, y: p.z - this.root.position.z }, layer: this.curLayer === 'outer' ? (above ? 'F.Cu' : 'B.Cu') : this.curLayer, side: above ? 'top' : 'bottom' }
  }

  /**
   * Ströme aller gerechneten Netze: Kupfer im Raster und Leiterbahnen als Bänder, gefärbt nach Stromdichte ('j'),
   * Strom ('i', nur Bahnen; Flächen blass nach Stromdichte) oder Spannungsabfall ('v'). sel hebt ein Netz hervor,
   * underlay = Wärmebild liegt darunter (Platine nicht abdunkeln).
   */
  setCurrents(v: CurrentView | null) {
    freeTree(this.curGroup)
    this.flow = undefined
    this.labels.delete('cur')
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
    const tags: Label[] = []
    // Engstelle (gewähltes Netz, sonst das mit der höchsten Stromdichte)
    const worst = (v.sel ? v.results.filter(r => r.net === v.sel) : v.results).reduce<CurrentResult | null>((a, r) => !a || r.maxJ > a.maxJ ? r : a, null)
    if (worst && worst.maxJ > 0) tags.push({ text: `Engstelle ${worst.net.replace(/^\//, '')}: ${worst.maxJ.toFixed(0)} A/mm²`, tone: 'warn', at: worst.maxJAt, side: worst.maxJLayer === 'B.Cu' ? 'bottom' : 'top' })
    // Vias nach Auslastung: grün → gelb → rot (über 100 %), beidseitig sichtbar
    for (const vm of v.vias ?? []) {
      const q = vm.q ?? 0, color = vm.q === undefined ? 0x9fb3c8 : q > 1 ? 0xff3b3b : q > 0.8 ? 0xffc83d : 0x3ddc84
      for (const side of [0, 1]) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(vm.r, vm.r + Math.max(0.1, this.size * 0.0018), 24),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }))
        ring.rotation.x = -Math.PI / 2; ring.position.set(vm.at.x, yOf(side, 0.095), vm.at.y); ring.renderOrder = 9
        this.curGroup.add(ring)
      }
      if (vm.label) tags.push({ text: vm.label, tone: q > 1 ? 'error' : q > 0.8 ? 'warn' : 'ok', at: vm.at })
    }
    if (tags.length) this.labels.set('cur', tags)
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
    let changed = false
    for (const p of this.parts) {
      const old = p.group.getObjectByName('heatsink')
      if (old) { p.group.remove(old); freeTree(old); changed = true }
      const s = sinks.get(p.f.ref)
      if (!s) continue
      changed = true
      const g = new THREE.Group(); g.name = 'heatsink'
      const box = (l: number, h: number, w: number, x: number, y: number, z: number) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(l, h, w), this.sinkMat); m.position.set(x, y + h / 2, z); g.add(m)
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
    if (changed) this.touchParts()
  }

  // ---------- Thermik ----------
  /** frame: Temperaturfeld; partTemps: Temperatur je Bauteil (Sperrschicht), tLo/tHi: Farbskala. */
  setThermal(res: ThermalResult | null, frame: Float32Array | null, partTemps: Map<string, number> | null, tLo = 25, tHi = 100, opacity = 0.86) {
    this.dirty = true
    if (!res || !frame) {
      this.overlayGroup.visible = false
      if (this.heat) { this.heat = null; this.applyParts(false) }
      return
    }
    const { nx, ny } = res
    if (!this.overlayTex || this.overlayTex.image.width !== nx || this.overlayTex.image.height !== ny) {
      this.overlayTex?.dispose()
      this.overlayTex = new THREE.DataTexture(new Uint8Array(nx * ny * 4), nx, ny, THREE.RGBAFormat)
      this.overlayTex.magFilter = THREE.LinearFilter; this.overlayTex.minFilter = THREE.LinearFilter
      this.overlayTex.colorSpace = THREE.SRGBColorSpace
      for (const m of this.overlayMats) { m.map = this.overlayTex; m.needsUpdate = true }
    }
    // Lage des Rechengitters: Auch bei gleicher Zellenzahl kann ein anderes Ergebnis anders liegen (Gehäuse-Wärme, neues Raster)
    const grid = [nx, ny, res.ox, res.oy, res.dx].join('|')
    if (grid !== this.overlayGrid) {
      this.overlayGrid = grid
      const geo = (this.overlayGroup.children[0] as THREE.Mesh).geometry, pos = geo.attributes.position, uv = geo.attributes.uv
      for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) - res.ox) / (nx * res.dx), (-pos.getY(i) - res.oy) / (ny * res.dx))
      uv.needsUpdate = true
    }
    const data = this.overlayTex.image.data as Uint8Array
    const span = Math.max(1e-6, tHi - tLo)
    for (let i = 0; i < nx * ny; i++) {
      const [r, g, b] = turbo((frame[i] - tLo) / span)
      data[i * 4] = r * 255; data[i * 4 + 1] = g * 255; data[i * 4 + 2] = b * 255; data[i * 4 + 3] = 255
    }
    this.overlayTex.needsUpdate = true
    for (const m of this.overlayMats) m.opacity = opacity
    this.overlayGroup.visible = !this.stackOn()

    // Bauteile nach Temperatur einfärben – gilt für die Stapel und damit auch für Modelle, die erst später geladen sind
    const sample = (p: Vec2) => {
      const i = Math.min(nx - 1, Math.max(0, Math.floor((p.x - res.ox) / res.dx))), j = Math.min(ny - 1, Math.max(0, Math.floor((p.y - res.oy) / res.dx)))
      return frame[j * nx + i]
    }
    this.heat = this.parts.map(p => { const [r, g, b] = turbo(((partTemps?.get(p.f.ref) ?? sample(p.center)) - tLo) / span); return new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace) })
    this.applyParts(false)
  }

  // ---------- Röntgenbild und Lagenauszug ----------
  private layerStack?: LayerStack
  private stackOpt: { xray: boolean; t: number; layers: ReadonlySet<string> | null; vias: boolean } = { xray: false, t: 0, layers: null, vias: true }
  /** Hub der Bauteile über und unter der Platine beim Auseinanderziehen (mm) */
  private lift: [number, number] = [0, 0]
  private exploded() { return this.stackOpt.t > 0.005 }
  private stackOn() { return this.stackOpt.xray || this.exploded() }
  private liftOf(i: number) { const p = this.parts[i], bottom = p ? p.f.side === 'bottom' : false; return bottom ? -this.lift[1] : this.lift[0] }
  /** Röntgenbild: Trägermaterial durchsichtig, Kupferlagen in Lagenfarben. layers = gezeigte Kupferlagen (null = alle), vias = Hülsen zeigen */
  setXray(on: boolean, o: { layers?: readonly string[] | null; vias?: boolean } = {}) {
    this.stackOpt = { ...this.stackOpt, xray: on, ...(o.layers !== undefined ? { layers: o.layers ? new Set(o.layers) : null } : {}), ...(o.vias !== undefined ? { vias: o.vias } : {}) }
    this.applyStack()
  }
  /** Lagen auseinanderziehen: 0 = zusammen, 1 = weit auseinander. Reihenfolge und Dicken wie im Lagenaufbau. */
  setExplode(t: number) { this.stackOpt = { ...this.stackOpt, t: Math.max(0, Math.min(1, t)) }; this.applyStack() }
  private applyStack() {
    const b = this.board, o = this.stackOpt, on = this.stackOn()
    if (!b) return
    for (const c of this.boardGroup.children) if (c !== this.ground) c.visible = !on
    this.overlayGroup.visible = this.heat !== null && !on
    this.canvasGroup.visible = this.curGroup.visible = !on
    if (on) {
      this.dropDetail()
      if (!this.layerStack) { this.layerStack = new LayerStack(b, this.style, this.size, this.renderer.capabilities.getMaxAnisotropy()); this.root.add(this.layerStack.group) }
      this.lift = this.layerStack.set(o.t, o.xray, o.layers, o.vias)
      if (!this.exploded()) this.lift = [0, 0]
    } else { this.lift = [0, 0]; if (this.layerStack) this.layerStack.group.visible = false; this.scheduleDetail() }
    if (this.layerStack) this.layerStack.group.visible = on
    if (this.stacks) { this.stacks.sides[0].position.y = this.lift[0]; this.stacks.sides[1].position.y = -this.lift[1] }
    this.labels.set('layers', on && this.exploded() ? this.layerStack!.labels().map(l => ({ text: l.text, tone: 'info' as const, y: l.y })) : [])
    this.applyParts(); this.select(this.selRef)
    this.keepGroup.visible = this.keepOn
    if (this.viewKind) this.view(this.viewKind)
    this.dirty = true
  }

  // ---------- Abblenden, Bestücken ----------
  private dim: { op: number; keep: Set<string> } | null = null
  /** Bauteile durchscheinend zeigen: opacity 0…1 (0 = weg), except bleibt voll sichtbar; null = aus */
  setDim(opacity: number | null, except: Iterable<string> = []) { this.dim = opacity === null || opacity >= 0.99 ? null : { op: Math.max(0, opacity), keep: new Set(except) }; this.applyParts() }
  private pop: { steps: readonly (readonly string[])[]; i: number } | null = null
  /** Bestücken Schritt für Schritt: Teile bis zum Schritt i sind da, die des Schritts selbst sind markiert. Teile, die in keinem Schritt vorkommen, bleiben sichtbar. */
  setPopulation(steps: readonly (readonly string[])[] | null, i = 0) {
    this.pop = steps ? { steps, i } : null
    this.labels.set('pop', (steps?.[i] ?? []).map(ref => ({ ref, text: ref, tone: 'warn' as const })))
    this.applyParts(); this.markPop()
  }
  private popLines?: THREE.LineSegments
  /** Rahmen um die Teile des aktuellen Schritts, auch durch höhere Teile hindurch sichtbar */
  private markPop() {
    this.markBare()
    if (this.popLines) { this.popLines.parent?.remove(this.popLines); this.popLines.geometry.dispose(); freeMaterial(this.popLines.material); this.popLines = undefined }
    const now = new Set(this.pop?.steps[this.pop.i] ?? []), P: number[] = []
    if (!now.size) return
    this.parts.forEach((p, i) => {
      const b = this.boxes[i]
      if (!now.has(p.f.ref) || !b || b.isEmpty()) return
      const m = 0.12, y = this.liftOf(i), lo = [b.min.x - m, b.min.y + y, b.min.z - m], hi = [b.max.x + m, b.max.y + y + m, b.max.z + m]
      const c = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]])
      for (const [u, v] of [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) P.push(...c[u], ...c[v])
    })
    if (!P.length) return
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    this.popLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xffa24a, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }))
    this.popLines.renderOrder = 30; this.popLines.visible = this.partsOn
    this.root.add(this.popLines)
  }
  private resetModes() {
    this.stackOpt = { xray: false, t: 0, layers: null, vias: true }; this.lift = [0, 0]; this.dim = null; this.pop = null
    if (this.meas) { this.meas.a = this.meas.b = this.meas.hover = null; this.meas.on(null) }
    this.labels.clear(); this.placed.clear(); this.keepOn = false; this.selRef = null
    this.applyParts(); this.markPop()
  }

  // ---------- Sperrbereiche ----------
  private keepGroup = new THREE.Group()
  private keepOn = false
  private keepKeys?: readonly string[]
  /** Sperrbereiche schraffiert einfärben; keys = nur diese Arten (KeepoutKind.key), sonst alle */
  setKeepouts(on: boolean, keys?: readonly string[]) {
    this.keepOn = on; this.keepKeys = keys
    freeTree(this.keepGroup); this.keepGroup.visible = on; this.dirty = true
    const b = this.board
    if (!on || !b) return
    const kinds = keepoutKinds(b).filter(k => !keys || keys.includes(k.key)), all = kinds.flatMap(k => k.areas.map(a => ({ a, color: k.color })))
    if (!all.length) return
    let x0 = b.bbox.minX, y0 = b.bbox.minY, x1 = b.bbox.maxX, y1 = b.bbox.maxY
    for (const { a } of all) for (const p of a.poly) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y) }
    const m = 0.5; x0 -= m; y0 -= m; x1 += m; y1 += m
    const W = x1 - x0, H = y1 - y0, k = Math.min(24, 3072 / Math.max(W, H)), line = Math.max(0.12, this.size * 0.0022)
    for (const side of SIDES) {
      const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(W * k)); c.height = Math.max(2, Math.round(H * k))
      const x = c.getContext('2d')!; x.setTransform(k, 0, 0, k, -x0 * k, -y0 * k)
      for (const { a, color } of all) {
        if (!sidesOf(a)[side]) continue
        x.save(); x.beginPath(); a.poly.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath()
        x.globalAlpha = 0.3; x.fillStyle = color; x.fill()
        x.globalAlpha = 0.9; x.strokeStyle = color; x.lineWidth = line; x.lineJoin = 'round'
        // nur auf Innenlagen: gestrichelter Rand
        x.setLineDash(a.layer !== '*' && a.layer !== 'F.Cu' && a.layer !== 'B.Cu' ? [line * 5, line * 3] : []); x.stroke(); x.setLineDash([])
        x.clip()
        const ax = Math.min(...a.poly.map(p => p.x)), ay = Math.min(...a.poly.map(p => p.y)), bx = Math.max(...a.poly.map(p => p.x)), by = Math.max(...a.poly.map(p => p.y)), step = line * 7
        x.lineWidth = line * 0.8; x.globalAlpha = 0.65; x.beginPath()
        for (let s = Math.floor((ax - by) / step) * step; s < bx - ay; s += step) { x.moveTo(s + ay, ay); x.lineTo(s + by, by) }
        x.stroke(); x.restore()
      }
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy()
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, side: side === 'top' ? THREE.FrontSide : THREE.BackSide }))
      mesh.rotation.x = -Math.PI / 2; mesh.position.set(x0 + W / 2, side === 'top' ? 0.06 : -b.thickness - 0.06, y0 + H / 2); mesh.renderOrder = 12
      this.keepGroup.add(mesh)
    }
  }

  // ---------- Klicken und Messen ----------
  private rayAt(e: { clientX: number; clientY: number }): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera)
    return ray
  }
  /** Bauteil unter dem Strahl (Nummer und Treffer); abgehobene Bauteile werden dort gesucht, wo sie gezeigt werden */
  private pickPart(ray: THREE.Raycaster): { i: number; point: THREE.Vector3 } | null {
    if (!this.partsOn) return null
    this.flush()
    const pop = this.pop && new Set(this.pop.steps.slice(0, this.pop.i + 1).flat()), all = this.pop && new Set(this.pop.steps.flat())
    let best: { i: number; point: THREE.Vector3; d: number } | null = null
    const box = new THREE.Box3(), o = ray.ray.origin.clone()
    this.parts.forEach((p, i) => {
      if (pop && all!.has(p.f.ref) && !pop.has(p.f.ref)) return
      if (this.dim && this.dim.op < 0.05 && !this.dim.keep.has(p.f.ref)) return
      const b = this.boxes[i], y = this.liftOf(i)
      if (!b || b.isEmpty()) return
      // erst der Hüllquader, dann die Dreiecke: So bleibt der Klick auch bei Hunderten Bauteilen sofort
      ray.ray.origin.set(o.x, o.y - y, o.z)
      if (ray.ray.intersectsBox(box.copy(b).translate(this.root.position))) {
        const h = ray.intersectObject(this.shown(p), true).find(q => { let c: THREE.Object3D | null = q.object; while (c) { if (!c.visible) return false; c = c.parent } return true })
        if (h && (!best || h.distance < best.d)) best = { i, point: h.point.clone().setY(h.point.y + y), d: h.distance }
      }
    })
    ray.ray.origin.copy(o)
    // Bauteile auf der abgewandten Seite verdeckt die Platine: nicht durch sie hindurch wählen (außer bei Röntgenbild und Lagenauszug)
    const hit = best as { i: number; point: THREE.Vector3; d: number } | null, b = this.board, h = hit && b && !this.stackOn() ? this.boardPoint(ray) : null
    if (hit && b && h) {
      const y = h.side === 'top' ? 0 : -b.thickness, d = o.distanceTo(new THREE.Vector3(h.pt.x + this.root.position.x, y, h.pt.y + this.root.position.z))
      if (hit.d > d + 0.05 && b.outline.reduce((n, r) => pointInPoly(h.pt.x, h.pt.y, r) ? !n : n, false)) return null
    }
    return best
  }
  private click(e: PointerEvent) {
    const ray = this.rayAt(e)
    if (this.pickCase(ray)) return
    if (this.meas) { this.measureClick(this.snapAt(ray, e)); return }
    if (this.onBoardPoint) { const h = this.boardPoint(ray); if (h && this.onBoardPoint('click', h.pt, h.layer, { x: e.clientX, y: e.clientY })) return }
    const hit = this.pickPart(ray), ref = hit ? this.parts[hit.i].f.ref : null
    this.picked = hit?.i ?? -1
    this.onSelect(ref)
    // kein Bauteil getroffen: Netz unter dem Mauszeiger bestimmen (Pad oder Leiterbahn)
    if (!hit) { const p = this.boardPoint(ray); if (p) { const net = this.netAt(p.pt.x, p.pt.y, p.side === 'top' ? 'F.Cu' : 'B.Cu'); if (net) this.onPickNet(net) } }
  }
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

  private snapper?: Snapper
  private meas: { a: SnapPoint | null; b: SnapPoint | null; hover: SnapPoint | null; on: (m: Measurement | null, first?: SnapPoint | null) => void } | null = null
  /**
   * Messen ein- oder ausschalten. Zwei Klicks ergeben ein Maß, der dritte beginnt neu. onChange(Maß, erster Punkt) meldet jeden Schritt.
   * Gefangen werden Pad-Mitten, Bohrungen, Vias, Ecken und Kanten; auf einem Bauteil dessen Bauhöhe. Mit Umschalt misst man durch Bauteile hindurch.
   */
  setMeasure(on: boolean, onChange: (m: Measurement | null, first?: SnapPoint | null) => void = () => {}) {
    if (on && this.meas) this.meas.on = onChange
    else this.meas = on ? { a: null, b: null, hover: null, on: onChange } : null
    this.renderer.domElement.style.cursor = on ? 'crosshair' : ''
    this.dirty = true
  }
  clearMeasure() { if (this.meas) { this.meas.a = this.meas.b = null; this.meas.on(null); this.dirty = true } }
  /** Nach einer Änderung derselben Platine: Maß verwerfen, wenn einer seiner Punkte nicht mehr da ist, wo er war */
  private checkMeasure() {
    const m = this.meas
    if (!m?.a) return
    this.snapper = new Snapper(this.board!); m.hover = null
    if (![m.a, m.b].every(p => !p || stillThere(this.snapper!, p))) this.clearMeasure()
  }
  private measureClick(p: SnapPoint | null) {
    const m = this.meas!
    if (!p) return
    if (!m.a || m.b) { m.a = p; m.b = null; m.on(null, p) } else { m.b = p; m.on(measure(m.a, p), m.a) }
    this.dirty = true
  }
  private snapAt(ray: THREE.Raycaster, e: { shiftKey?: boolean }): SnapPoint | null {
    const b = this.board
    if (!b) return null
    const part = e.shiftKey ? null : this.pickPart(ray), h = this.boardPoint(ray)
    if (part) {
      const p = this.parts[part.i], box = this.boxes[part.i], bottom = p.f.side === 'bottom'
      // Bauhöhe über der Seite, auf der das Teil sitzt, und woher sie stammt
      const top = bottom ? -b.thickness - box.min.y : box.max.y, src = this.realOn && p.alt ? 'aus dem 3D-Modell' : p.fromFile ? 'aus der Datei' : 'geschätzt aus der Bauform'
      return { pt: { x: part.point.x - this.root.position.x, y: part.point.z - this.root.position.z }, kind: 'part', text: p.f.ref || 'Bauteil', side: p.f.side, h: Math.max(0, top), hSrc: src, ref: p.f.ref }
    }
    if (!h) return null
    this.snapper ??= new Snapper(b)
    if (this.snapper.board !== b) this.snapper = new Snapper(b)
    const d = this.camera.position.distanceTo(new THREE.Vector3(h.pt.x + this.root.position.x, h.side === 'top' ? 0 : -b.thickness, h.pt.y + this.root.position.z))
    const perPx = 2 * d * Math.tan(this.camera.fov * Math.PI / 360) / Math.max(1, this.el.clientHeight)
    const s = this.snapper.snap(h.pt, h.side, perPx * 11)
    // weit neben der Platine gibt es nichts zu messen
    const m = this.size * 0.5
    return s.kind === 'free' && (h.pt.x < b.bbox.minX - m || h.pt.x > b.bbox.maxX + m || h.pt.y < b.bbox.minY - m || h.pt.y > b.bbox.maxY + m) ? null : s
  }

  // ---------- Zeichnung über dem Bild: Schilder und Maße ----------
  /** Schilder je Quelle: Wärme, Ströme, Lagen, Bestücken, frei gesetzte */
  private labels = new Map<string, Label[]>()
  /** letzte Lage je Schild relativ zum Anker, damit beim Drehen nichts springt */
  private placed = new Map<string, { dx: number; dy: number }>()
  /** Schilder an Bauteilen, wichtige zuerst. Was nicht hineinpasst, entfällt – tagCount nennt gezeigt/gesamt. */
  setTags(tags: readonly Tag[]) { this.labels.set('user', tags.map(t => ({ ref: t.ref, text: t.text, tone: t.tone ?? 'neutral', near: t.near }))); this.dirty = true }
  /** Wie viele Schilder zuletzt Platz fanden; onTagCount meldet Änderungen */
  tagCount = { shown: 0, total: 0 }
  onTagCount: (c: { shown: number; total: number }) => void = () => {}
  private tagBoxes: { x: number; y: number; w: number; h: number }[] = []

  /** Punkt der Platine (x, y, Höhe) → Bildpunkt in CSS-Pixeln */
  private screen(x: number, h: number, y: number, W: number, H: number): { x: number; y: number; ok: boolean } {
    const v = new THREE.Vector3(x + this.root.position.x, h, y + this.root.position.z).project(this.camera)
    return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, ok: v.z > -1 && v.z < 1 }
  }
  private drawOver() {
    const pr = this.renderer.getPixelRatio(), x = this.over.getContext('2d')
    if (!x) return
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, this.over.width, this.over.height)
    x.setTransform(pr, 0, 0, pr, 0, 0)
    const old = this.tagCount
    this.annotate(x, this.el.clientWidth, this.el.clientHeight, document.documentElement.dataset?.theme === 'light' ? 'light' : 'dark')
    if (old.shown !== this.tagCount.shown || old.total !== this.tagCount.total) this.onTagCount(this.tagCount)
  }
  /** Schilder und Maße zeichnen; W × H in CSS-Pixeln (auch für Bilder in anderer Größe) */
  private annotate(x: CanvasRenderingContext2D, W: number, H: number, theme: 'light' | 'dark', whole = false) {
    const b = this.board, C = TAG_COLORS[theme]
    if (!b) return
    this.tagCount = { shown: 0, total: 0 }; this.tagBoxes = []
    const T = b.thickness, above = this.above(), byRef = new Map<string, number[]>(), used = new Map<string, number>()
    this.parts.forEach((p, i) => { const l = byRef.get(p.f.ref); if (l) l.push(i); else byRef.set(p.f.ref, [i]) })
    x.font = TAG_FONT
    const list: { key: string; text: string; tone: Tone; far: boolean; x: number; y: number; w: number; h: number }[] = []
    // Beschriftung der Schichten: an der Plattenecke, die im Bild am weitesten rechts (oder links: lx) liegt
    const lx: { x: number; y: number }[] = []
    const cs = [[b.bbox.minX, b.bbox.minY], [b.bbox.maxX, b.bbox.minY], [b.bbox.maxX, b.bbox.maxY], [b.bbox.minX, b.bbox.maxY]]
    for (const [src, ls] of this.labels) for (const l of ls) {
      let p: { x: number; y: number; ok: boolean }, far = false, text = l.text, nr = 0
      if (l.ref !== undefined) {
        // doppelte Bezeichner: Das zweite Schild mit demselben Namen gehört zum zweiten Bauteil
        const id = src + '|' + l.ref; nr = used.get(id) ?? 0; used.set(id, nr + 1)
        const same = byRef.get(l.ref), i = same?.[nr % same.length], q = i === undefined ? undefined : this.boxes[i]
        if (i === undefined || !q || q.isEmpty()) continue
        const bottom = this.parts[i].f.side === 'bottom', y = this.liftOf(i), c = q.getCenter(new THREE.Vector3())
        far = bottom === above
        if (far && l.near) continue
        // auf der abgewandten Seite: Anker auf der sichtbaren Oberfläche über dem Teil und Hinweis im Text
        p = this.screen(c.x, far && !this.stackOn() ? (above ? 0 : -T) : (!this.partsOn ? (bottom ? -T : 0) : bottom ? q.min.y : q.max.y) + y, c.z, W, H) // ohne Bauteile: auf der Platine an ihrer Stelle
        if (far) text += above ? ' · unten' : ' · oben'
      } else if (l.at) { far = !!l.side && (l.side === 'bottom') === above; p = this.screen(l.at.x, above ? 0.1 : -T - 0.1, l.at.y, W, H); if (far) text += above ? ' · unten' : ' · oben' }
      else { const at = cs.map(([u, v]) => this.screen(u, l.y ?? 0, v, W, H)); p = at.reduce((a, q) => q.x > a.x ? q : a); lx.push(at.reduce((a, q) => q.x < a.x ? q : a)) }
      if (!p.ok) continue
      list.push({ key: src + '|' + (l.ref ?? l.text) + (nr ? '|' + nr : ''), text, tone: l.tone, far, x: p.x, y: p.y, w: tagWidth(x, text), h: TAG_H })
    }
    if (list.length) {
      const k = whole ? { l: 0, r: 0, t: 0, b: 0 } : this.insets(), frame = { x0: 4 + k.l * W, y0: 4 + k.t * H, x1: W - 4 - k.r * W, y1: H - 4 - k.b * H }
      // Lagen als Spalte neben dem Stapel, alles andere frei am Bauteil; die Spalte bleibt frei
      const cols = list.map((_, i) => i).filter(i => list[i].key.startsWith('layers|')), rest = list.map((_, i) => i).filter(i => !cols.includes(i))
      const wide = Math.max(0, ...cols.map(i => list[i].w)) + 30, room = frame.x1 - Math.max(...cols.map(i => list[i].x)), left = cols.length > 0 && room < wide && Math.min(...lx.map(p => p.x)) - frame.x0 > room
      if (left) cols.forEach((i, k) => { list[i].x = lx[k].x; list[i].y = lx[k].y })
      const side = columnTags(cols.map(i => list[i]), frame, left).map(p => ({ ...p, i: cols[p.i] }))
      const put: Placed[] = [...side, ...layoutTags(rest.map(i => list[i]), frame, i => this.placed.get(list[rest[i]].key), side).map(p => ({ ...p, i: rest[p.i] }))]
      this.placed.clear()
      for (const p of put) { const t = list[p.i]; this.placed.set(t.key, { dx: p.x + p.w / 2 - t.x, dy: p.y + p.h / 2 - t.y }); drawTag(x, p, t, t.text, t.tone, C, t.far) }
      this.tagCount = { shown: put.length, total: list.length }; this.tagBoxes = put
    }
    this.drawMeasure(x, W, H, C)
  }
  private drawMeasure(x: CanvasRenderingContext2D, W: number, H: number, C: (typeof TAG_COLORS)['dark']) {
    const m = this.meas, b = this.board
    if (!m || !b) return
    const T = b.thickness, at = (p: SnapPoint, h = p.h) => this.screen(p.pt.x, (p.side === 'top' ? h : -T - h) + (this.exploded() ? (p.side === 'top' ? this.lift[0] : -this.lift[1]) : 0), p.pt.y, W, H)
    const col = '#ff8a3d', line = (a: { x: number; y: number }, c: { x: number; y: number }, w: number, dash: number[] = [], s = col) => { x.setLineDash(dash); x.lineCap = 'round'; for (const [lw, st] of [[w + 2.4, C.halo], [w, s]] as const) { x.lineWidth = lw; x.strokeStyle = st; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(c.x, c.y); x.stroke() } x.setLineDash([]) }
    const dot = (p: { x: number; y: number }, r: number, fill = true) => { x.beginPath(); x.arc(p.x, p.y, r, 0, Math.PI * 2); if (fill) { x.fillStyle = col; x.fill() } x.lineWidth = 1.6; x.strokeStyle = fill ? C.halo : col; x.stroke() }
    const box = (s: string, cx: number, cy: number, big = false) => {
      x.font = big ? '700 14px "Segoe UI Variable", "Segoe UI", Arial, sans-serif' : TAG_FONT
      const w = x.measureText(s).width + 16, h = big ? 26 : 21, px = Math.max(4, Math.min(W - w - 4, cx - w / 2)), py = Math.max(4, Math.min(H - h - 4, cy - h / 2))
      x.beginPath(); x.roundRect(px, py, w, h, 6); x.fillStyle = C.bg; x.fill(); x.lineWidth = 1; x.strokeStyle = big ? col : C.line; x.stroke()
      x.fillStyle = C.text; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(s, px + w / 2, py + h / 2 + 0.5); x.textAlign = 'left'
    }
    const hov = m.hover, end = m.b ?? (m.a ? hov : null)
    if (m.a && end) {
      const a = at(m.a), c = at(end), r = measure(m.a, end)
      // dx und dy als rechter Winkel, wenn beide nennenswert sind
      if (Math.abs(r.dx) > 0.005 && Math.abs(r.dy) > 0.005) {
        const k = at({ ...m.a, pt: { x: end.pt.x, y: m.a.pt.y }, side: m.a.side }, m.a.h)
        line(a, k, 1.2, [5, 4], C.tone.info); line(k, c, 1.2, [5, 4], C.tone.info)
      }
      line(a, c, 2); dot(a, 4); dot(c, 4)
      // Beschriftung neben den Seiten des Dreiecks, von seiner Mitte weg – sonst verdeckt sie Linien und Punkte
      const k = at({ ...m.a, pt: { x: end.pt.x, y: m.a.pt.y } }, m.a.h), two = Math.abs(r.dx) > 0.005 && Math.abs(r.dy) > 0.005, g = { x: (a.x + c.x + k.x) / 3, y: (a.y + c.y + k.y) / 3 }
      const beside = (p: { x: number; y: number }, q: { x: number; y: number }, s: string, big = false) => {
        x.font = big ? '700 14px "Segoe UI Variable", "Segoe UI", Arial, sans-serif' : TAG_FONT
        const w = x.measureText(s).width + 16, l = Math.hypot(q.x - p.x, q.y - p.y) || 1, mx = (p.x + q.x) / 2, my = (p.y + q.y) / 2
        let nx = -(q.y - p.y) / l, ny = (q.x - p.x) / l
        if (two ? nx * (mx - g.x) + ny * (my - g.y) < 0 : ny > 0) { nx = -nx; ny = -ny }
        const d = Math.abs(nx) * w / 2 + Math.abs(ny) * 13 + 9
        box(s, mx + nx * d, my + ny * d, big)
      }
      if (two) {
        if (Math.hypot(k.x - a.x, k.y - a.y) > 14) beside(a, k, 'dx ' + mm(Math.abs(r.dx)))
        if (Math.hypot(k.x - c.x, k.y - c.y) > 14) beside(k, c, 'dy ' + mm(Math.abs(r.dy)))
      }
      beside(a, c, mm(r.dist), true)
    } else if (m.a) dot(at(m.a), 4)
    // Fangpunkt unter der Maus mit Namen
    if (hov && !m.b) {
      const p = at(hov)
      dot(p, hov.kind === 'free' ? 3 : 7, false)
      box(hov.kind === 'part' ? `${hov.text} · Höhe ${mm(hov.h)}` : hov.text, p.x + 8, p.y + 26)
    }
  }

  // ---------- Bilder ----------
  /** Bild der Ansicht in Bildschirmgröße (PNG als Daten-URL, Hintergrund durchsichtig) */
  screenshot(): string {
    this.flush(); this.dirty = true; this.draw()
    const g = this.renderer.domElement
    if (![...this.labels.values()].some(l => l.length) && !this.meas) return g.toDataURL('image/png')
    const c = document.createElement('canvas'); c.width = g.width; c.height = g.height
    const x = c.getContext('2d')!; x.drawImage(g, 0, 0); x.drawImage(this.over, 0, 0)
    return c.toDataURL('image/png')
  }
  /**
   * Bild in mehrfacher Bildschirmgröße (scale 1 … 4). Gezeichnet wird in Kacheln mit Überlappung, damit auch große Bilder auf jeder
   * Grafikkarte gehen; die Platinentextur wird je Kachel in voller Schärfe neu gemalt. background 'white' oder 'transparent',
   * crop = auf die Platine mit ihren Bauteilen zuschneiden. Eine eingepasste Ansicht wird dafür in die Bildmitte gerückt.
   */
  async picture(o: { scale?: number; background?: 'transparent' | 'white'; crop?: boolean } = {}): Promise<Blob> {
    this.flush()
    const kind = this.viewKind
    if (kind) this.view(kind, { l: 0, t: 0, b: 0, r: this.exploded() ? Math.min(0.36, 220 / Math.max(1, this.el.clientWidth)) : 0 })
    const r = this.renderer, k = Math.max(1, Math.min(4, o.scale ?? 2)), w = this.el.clientWidth, h = this.el.clientHeight, W = Math.round(w * k), H = Math.round(h * k)
    const out = document.createElement('canvas'); out.width = W; out.height = H
    const x = out.getContext('2d')!, pr = r.getPixelRatio(), border = 12, step = Math.min(2048, r.capabilities.maxTextureSize - 2 * border)
    if (o.background === 'white') { x.fillStyle = '#ffffff'; x.fillRect(0, 0, W, H) }
    clearTimeout(this.detailTimer)
    const pts = this.flow?.pts.material as THREE.PointsMaterial | undefined, size = pts?.size ?? 0
    const theme = document.documentElement.dataset?.theme === 'light' || o.background === 'white' ? 'light' : 'dark'
    try {
      r.setPixelRatio(1)
      this.clip(); this.updateGround()
      if (this.bakeDirty) this.bake()
      for (let y0 = 0; y0 < H; y0 += step) for (let x0 = 0; x0 < W; x0 += step) {
        const tw = Math.min(step, W - x0), th = Math.min(step, H - y0), cw = tw + 2 * border, ch = th + 2 * border
        this.camera.setViewOffset(W, H, x0 - border, y0 - border, cw, ch)
        r.setSize(cw, ch, false)
        // Partikelgröße hängt an der Höhe der Zeichenfläche, nicht an der des ganzen Bildes
        if (pts) pts.size = size * H / ch
        this.updateDetail(H, 4096)
        r.render(this.scene, this.camera)
        x.drawImage(r.domElement, border, border, tw, th, x0, y0, tw, th)
      }
    } finally {
      this.camera.clearViewOffset(); if (pts) pts.size = size
      r.setPixelRatio(pr); r.setSize(w, h)
      this.dropDetail(); this.dirty = true; this.draw(); this.scheduleDetail()
    }
    x.setTransform(k, 0, 0, k, 0, 0)
    this.annotate(x, w, h, theme, true)
    const cut = o.crop ? this.frameOf(w, h) : { x: 0, y: 0, w, h }
    if (kind) this.view(kind)
    let end = out
    if (cut.w < w || cut.h < h) { end = document.createElement('canvas'); end.width = Math.round(cut.w * k); end.height = Math.round(cut.h * k); end.getContext('2d')!.drawImage(out, -Math.round(cut.x * k), -Math.round(cut.y * k)) }
    return new Promise((ok, fail) => end.toBlob(b => b ? ok(b) : fail(new Error('Bild konnte nicht erzeugt werden.')), 'image/png'))
  }

  /** Rechteck im Bild (CSS-Pixel), das Platine, Bauteile und ihre Schilder umfasst, mit etwas Rand */
  private frameOf(w: number, h: number): { x: number; y: number; w: number; h: number } {
    let x0 = w, y0 = h, x1 = 0, y1 = 0
    const v = new THREE.Vector3(), add = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
    this.camera.updateMatrixWorld()
    for (const p of this.fitPoints()) { v.set(...p).project(this.camera); if (v.z < 1) add((v.x + 1) / 2 * w, (1 - v.y) / 2 * h) }
    for (const b of this.tagBoxes) { add(b.x, b.y); add(b.x + b.w, b.y + b.h) }
    const m = Math.max(12, Math.min(w, h) * 0.035)
    x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w, x1 + m); y1 = Math.min(h, y1 + m)
    return x1 - x0 > 20 && y1 - y0 > 20 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w, h }
  }

  // ---------- Gehäuse (Schritt „Gehäuse") ----------
  // Lage wie die STEP-Modelle: z nach oben, y = −Platinen-y, z = 0 auf der Platinenoberseite
  private caseGroup = new THREE.Group()
  private caseItems: { id: string; mesh: THREE.Mesh; withLid: boolean; ghost: boolean }[] = []
  private caseMarks = new THREE.Group()
  /** Klick auf eine Gehäusefläche (Punkt und Flächennormale in Gehäuse-Lage); null = aus */
  onCasePick: ((p: [number, number, number], n: [number, number, number]) => void) | null = null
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
  /** Gehäuseteile einer Art wegräumen */
  private dropCase(ghost: boolean) {
    for (const c of this.caseItems.filter(x => x.ghost === ghost)) { this.caseGroup.remove(c.mesh); c.mesh.geometry.dispose(); freeMaterial(c.mesh.material) }
    this.caseItems = this.caseItems.filter(x => x.ghost !== ghost)
  }
  /** Gehäuseteile zeigen; mode: geschlossen, offen (Deckel um lift angehoben) oder Platine (Gehäuse durchsichtig) */
  setCase(parts: { id: string; color: string; withLid: boolean; mesh: { position: Float32Array; index: Uint32Array } }[] | null, mode: 'closed' | 'open' | 'board' = 'closed', lift = 0) {
    const had = this.caseItems.length > 0
    this.dropCase(false)
    for (const p of parts ?? []) {
      const mesh = this.caseMesh(p.mesh, p.color, mode === 'board' ? 0.22 : 1)
      if (mode === 'open' && p.withLid) mesh.position.z = lift
      mesh.userData.caseId = p.id
      if (this.caseHeat) this.paintCase(mesh)
      this.caseGroup.add(mesh); this.caseItems.push({ id: p.id, mesh, withLid: p.withLid, ghost: false })
    }
    if (!parts && this.caseView) this.view('iso'); else if (!parts && had) this.refit()
    this.renderer.shadowMap.needsUpdate = true; this.dirty = true
  }
  /** Fremdes Gehäuse / Anbauteil-Vorschau: durchsichtig, Lage schon eingerechnet */
  setCaseGhost(items: { id: string; color: string; opacity: number; mesh: { position: Float32Array; index: Uint32Array } }[]) {
    this.dropCase(true)
    for (const g of items) {
      const mesh = this.caseMesh(g.mesh, g.color, g.opacity)
      mesh.userData.caseId = g.id
      this.caseGroup.add(mesh); this.caseItems.push({ id: g.id, mesh, withLid: false, ghost: true })
    }
    this.renderer.shadowMap.needsUpdate = true; this.dirty = true
  }
  /** Markierte Bauteilquader (Kollision rot, Auswahl blau) */
  setCaseMarks(boxes: { c: { x: number; y: number }; rot: number; hl: number; hw: number; z0: number; z1: number; color: string }[]) {
    freeTree(this.caseMarks)
    for (const b of boxes) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(2 * b.hl + 0.1, 2 * b.hw + 0.1, b.z1 - b.z0 + 0.1), new THREE.MeshBasicMaterial({ color: b.color, transparent: true, opacity: 0.45, depthWrite: false }))
      m.position.set(b.c.x, b.c.y, (b.z0 + b.z1) / 2); m.rotation.z = b.rot * Math.PI / 180; m.renderOrder = 3
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry), new THREE.LineBasicMaterial({ color: b.color }))
      m.add(edges)
      this.caseMarks.add(m)
    }
    this.dirty = true
  }
  /** Gehäuse im Bild: Schrägansicht, die das ganze Gehäuse fasst; padLeft: Breite (px) einer Tafel links über der Ansicht – das Gehäuse rückt in den freien Teil */
  viewCase(size: { w: number; d: number; h: number }, padLeft = 0) {
    const r = 0.5 * Math.hypot(size.w + 10, size.d + 10, size.h * 2 + 10)
    const cw = Math.max(50, this.el.clientWidth), free = Math.min(0.45, Math.max(0, padLeft) / cw)
    const vh = this.camera.fov * Math.PI / 360, hh = Math.atan(Math.tan(vh) * this.camera.aspect * (1 - free))
    const dist = r / Math.sin(Math.min(vh, hh)) * 0.95
    const dir = new THREE.Vector3(-0.42, 0.62, 0.66).normalize()
    // Blickziel nach links verschieben, damit die Mitte des Gehäuses in der Mitte des freien Bereichs liegt
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize()
    const halfW = dist * Math.tan(vh) * this.camera.aspect
    const target = new THREE.Vector3(0, size.h * 0.15, 0).addScaledVector(right, -halfW * free), eye = target.clone().addScaledVector(dir, dist)
    this.place([target.x, target.y, target.z], [eye.x, eye.y, eye.z]); this.caseView = true
  }
  /** Treffer auf dem Gehäuse unter dem Mauszeiger (für das Setzen von Anbauteilen) */
  private pickCase(ray: THREE.Raycaster): boolean {
    if (!this.onCasePick || !this.caseItems.length) return false
    const hit = ray.intersectObjects(this.caseItems.filter(x => !x.ghost).map(x => x.mesh), false)[0]
    if (!hit || !hit.face) return false
    // Punkt am Bauteil selbst: Der angehobene Deckel (Ansicht „offen") sitzt in Wirklichkeit um den Hub tiefer
    const p = hit.object.worldToLocal(hit.point.clone()), n = hit.face.normal
    this.onCasePick([p.x, p.y, p.z], [n.x, n.y, n.z])
    return true
  }
}
