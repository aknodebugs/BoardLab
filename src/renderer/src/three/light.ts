// Licht der 3D-Ansicht: ein Lichtzelt, das von oben und unten gleich hell ist (die Unterseite liegt sonst im Dunkeln), und
// weiche Schatten auf der Platine. Die Schatten werden einmal je Bestückung aus einem Höhenbild der Bauteile gerechnet und
// kosten beim Drehen der Ansicht nichts.
import * as THREE from 'three'
import type { Vec2 } from '@core/model'

/** Richtung zum Hauptlicht: im Bild der Draufsicht von links oben, für die Unterseite entsprechend gespiegelt */
export const KEY_TOP = new THREE.Vector3(-0.5, 1.25, -0.62).normalize(), KEY_BOTTOM = new THREE.Vector3(0.5, -1.25, -0.62).normalize()

const quad = () => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)); return g }

/** Umgebung zum Spiegeln: senkrecht mittelhell (matter Lack bleibt satt, Gold hell), seitlich zwei weiche Leuchtflächen. */
export function studioEnv(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene(), geo = new THREE.SphereGeometry(10, 48, 32)
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, toneMapped: false,
    vertexShader: 'varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vD;
      float box(vec3 d, float az, float el, float w, float h) {
        float a = atan(d.z, d.x) - az; a = atan(sin(a), cos(a));
        float e = asin(clamp(abs(d.y), 0.0, 1.0)) - el;
        return (1.0 - smoothstep(w * 0.7, w * 1.2, abs(a))) * (1.0 - smoothstep(h * 0.7, h * 1.25, abs(e)));
      }
      void main() {
        vec3 d = normalize(vD); float y = abs(d.y);
        vec3 c = vec3(mix(0.46, 0.92, smoothstep(0.05, 0.8, y)));
        c += vec3(1.0, 0.985, 0.96) * 2.3 * box(d, 2.35, 0.62, 0.62, 0.26);
        c += vec3(0.96, 0.98, 1.0) * 1.5 * box(d, -0.65, 0.55, 0.55, 0.22);
        c += vec3(1.0) * 0.9 * box(d, 0.95, 0.4, 0.35, 0.3);
        gl_FragColor = vec4(c, 1.0);
      }`
  })
  scene.add(new THREE.Mesh(geo, mat))
  const pmrem = new THREE.PMREMGenerator(renderer), rt = pmrem.fromScene(scene, 0.015, 0.1, 50)
  pmrem.dispose(); geo.dispose(); mat.dispose()
  return rt
}

/** Bereich in Platinenkoordinaten (mm) */
export interface Area { x0: number; y0: number; w: number; h: number }

const HEIGHT_VS = `#include <common>
#include <batching_pars_vertex>
varying float vY;
void main() {
  #include <batching_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  vec4 w = vec4(transformed, 1.0);
  #ifdef USE_BATCHING
  w = batchingMatrix * w;
  #endif
  #ifdef USE_INSTANCING
  w = instanceMatrix * w;
  #endif
  vY = (modelMatrix * w).y;
}`
const SHADE_FS = `varying vec2 vUv;
uniform sampler2D tH; uniform vec4 uReg; uniform vec4 uOut; uniform float uMax; uniform float uTexel; uniform vec3 uL; uniform float uFlip;
float hat(vec2 p, float foot) {
  vec2 uv = (p - uReg.xy) / uReg.zw;
  uv = vec2(uFlip > 0.5 ? 1.0 - uv.x : uv.x, 1.0 - uv.y);
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  float v = textureLod(tH, uv, max(0.0, log2(foot / uTexel))).r;
  return v * v * uMax;
}
void main() {
  vec2 p = uOut.xy + vec2(vUv.x, 1.0 - vUv.y) * uOut.zw;
  // Umgebungslicht: je Himmelsrichtung verdeckt das höchste Teil einen Streifen des Himmels
  float ao = 0.0;
  for (int i = 0; i < 24; i++) {
    float a = (float(i) + 0.5) * 0.261799; vec2 d = vec2(cos(a), sin(a));
    float m = 0.0, r = 0.07;
    for (int j = 0; j < 15; j++) { m = max(m, hat(p + d * r, max(uTexel, r * 0.26)) / r); r *= 1.47; if (r > uMax * 6.0 + 1.0) break; }
    ao += 1.0 / (1.0 + m * m * 0.8);
  }
  // Hauptlicht als Fläche: Halbschatten wächst mit dem Abstand zum Teil
  float key = 0.0, az = atan(uL.y, uL.x), el = uL.z / length(uL.xy);
  for (int i = 0; i < 9; i++) {
    float a = az + (float(i) - 4.0) * 0.06; vec2 d = vec2(cos(a), sin(a));
    float m = 0.0, r = 0.05;
    for (int j = 0; j < 40; j++) { m = max(m, hat(p + d * r, max(uTexel, r * 0.07)) / r); r *= 1.18; if (r * el > uMax * 1.1 + 0.1) break; }
    key += 1.0 - smoothstep(el * 0.78, el * 1.28, m);
  }
  // Unter einem Teil mit Luft zur Platine bleibt Streulicht: dunkel, aber nicht schwarz (das Höhenbild kennt den Spalt nicht)
  ao /= 24.0;
  gl_FragColor = vec4(key / 9.0, sqrt(0.1 + 0.9 * ao * ao), 1.0, 1.0);
}`

/**
 * Weiche Schatten einer Platinenseite: Höhenbild der Bauteile von dieser Seite aus, daraus je Punkt der Platine der Anteil des
 * Hauptlichts (Rot) und des Umgebungslichts (Grün), der ankommt.
 */
export class SoftShadow {
  readonly target: THREE.WebGLRenderTarget
  private height: THREE.WebGLRenderTarget
  private over = new THREE.ShaderMaterial({ vertexShader: HEIGHT_VS, fragmentShader: 'varying float vY; uniform float uBase; uniform float uMax; uniform float uSign; void main() { gl_FragColor = vec4(vec3(sqrt(clamp((vY - uBase) * uSign / uMax, 0.0, 1.0))), 1.0); }', uniforms: { uBase: { value: 0 }, uMax: { value: 1 }, uSign: { value: 1 } }, side: THREE.DoubleSide, blending: THREE.NoBlending, toneMapped: false })
  private shade: THREE.ShaderMaterial
  private mesh: THREE.Mesh
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)

  constructor(readonly side: 'top' | 'bottom', readonly board: Area, long = 1536) {
    const k = long / Math.max(board.w, board.h), W = Math.max(64, Math.round(board.w * k)), H = Math.max(64, Math.round(board.h * k))
    this.target = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter })
    this.height = new THREE.WebGLRenderTarget(W, H, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter })
    this.shade = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: SHADE_FS, depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      uniforms: { tH: { value: this.height.texture }, uReg: { value: new THREE.Vector4() }, uOut: { value: new THREE.Vector4(board.x0, board.y0, board.w, board.h) }, uMax: { value: 1 }, uTexel: { value: 0.1 }, uL: { value: new THREE.Vector3() }, uFlip: { value: side === 'bottom' ? 1 : 0 } }
    })
    this.mesh = new THREE.Mesh(quad(), this.shade); this.mesh.frustumCulled = false
  }

  /**
   * Neu rechnen. scene = Szene, in der nur die Bauteile sichtbar sind; origin = Lage der Platinenkoordinate (0, 0) in der Szene;
   * y = Höhe der Oberfläche, max = höchster Punkt darüber.
   */
  update(r: THREE.WebGLRenderer, scene: THREE.Scene, origin: { x: number; z: number }, y: number, max: number): void {
    const top = this.side === 'top', b = this.board, m = Math.min(14, 2 + max * 1.2), reg = { x0: b.x0 - m, y0: b.y0 - m, w: b.w + 2 * m, h: b.h + 2 * m }
    const cx = reg.x0 + reg.w / 2 + origin.x, cz = reg.y0 + reg.h / 2 + origin.z, c = this.cam
    c.left = -reg.w / 2; c.right = reg.w / 2; c.top = reg.h / 2; c.bottom = -reg.h / 2; c.near = 0; c.far = max + 1
    c.up.set(0, 0, -1); c.position.set(cx, top ? y + max + 1 : y - max - 1, cz); c.lookAt(cx, y, cz); c.updateProjectionMatrix(); c.updateMatrixWorld()
    const u = this.over.uniforms; u.uBase.value = y; u.uMax.value = max; u.uSign.value = top ? 1 : -1
    const L = top ? KEY_TOP : KEY_BOTTOM, s = this.shade.uniforms
    s.uReg.value.set(reg.x0, reg.y0, reg.w, reg.h); s.uMax.value = max; s.uTexel.value = reg.w / this.height.width; s.uL.value.set(L.x, L.z, Math.abs(L.y))
    const keep = { rt: r.getRenderTarget(), over: scene.overrideMaterial, bg: scene.background, env: scene.environment, auto: r.shadowMap.enabled, color: r.getClearColor(new THREE.Color()), alpha: r.getClearAlpha() }
    scene.overrideMaterial = this.over; scene.background = null; scene.environment = null; r.shadowMap.enabled = false
    r.setClearColor(0x000000, 1); r.setRenderTarget(this.height); r.clear(); r.render(scene, c)
    scene.overrideMaterial = keep.over; scene.background = keep.bg; scene.environment = keep.env
    r.setRenderTarget(this.target); r.render(this.mesh, this.flat)
    r.setRenderTarget(keep.rt); r.shadowMap.enabled = keep.auto; r.setClearColor(keep.color, keep.alpha)
  }

  dispose(): void { this.target.dispose(); this.height.dispose(); this.over.dispose(); this.shade.dispose(); this.mesh.geometry.dispose() }
}

/** Weicher Schatten der Platine auf der Unterlage: verschwommener Umriss, zur Mitte hin dunkler. Liefert Bild und Bereich in mm. */
export function groundShadow(outline: Vec2[], box: Area, size: number): { image: HTMLCanvasElement; area: Area } {
  const m = Math.max(6, size * 0.22), area = { x0: box.x0 - m, y0: box.y0 - m, w: box.w + 2 * m, h: box.h + 2 * m }, k = 384 / Math.max(area.w, area.h)
  const c = document.createElement('canvas'); c.width = Math.max(8, Math.round(area.w * k)); c.height = Math.max(8, Math.round(area.h * k))
  const x = c.getContext('2d')!
  const draw = (blur: number, a: number, grow: number) => {
    x.filter = `blur(${(blur * k).toFixed(2)}px)`; x.globalAlpha = a; x.fillStyle = x.strokeStyle = '#000'; x.lineJoin = 'round'; x.lineWidth = grow
    x.setTransform(k, 0, 0, k, -area.x0 * k, -area.y0 * k)
    x.beginPath(); outline.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath(); x.fill(); if (grow > 0) x.stroke()
    x.setTransform(1, 0, 0, 1, 0, 0)
  }
  draw(size * 0.055, 0.5, 0); draw(size * 0.016, 0.45, 0)
  return { image: c, area }
}
