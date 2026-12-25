// Rahmen um eine aufgedruckte Beschriftung in der 3D-Ansicht und Kamerafahrt dorthin (Liste im Reiter „Beschriftung")
import * as THREE from 'three'
import type { Board, Side } from '@core/model'
import type { Box } from '@core/edit/labels'
import type { Viewer } from './three/viewer'

const NAME = 'beschriftung-rahmen'
export function clearMark(v: Viewer): void {
  const old = v.scene.getObjectByName(NAME) as THREE.Mesh | undefined
  if (!old) return
  v.scene.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); v.invalidate()
}
/** Rahmen in Platinenkoordinaten; die Mitte der Platine liegt in der Szene im Ursprung (viewer.setBoard). */
export function markBox(v: Viewer, board: Board, box: Box, side: Side, color: string): void {
  clearMark(v)
  const m = 0.35, w = 0.16, bb = board.bbox, cx = (bb.minX + bb.maxX) / 2, cy = (bb.minY + bb.maxY) / 2
  const x0 = box.minX - m, x1 = box.maxX + m, y0 = box.minY - m, y1 = box.maxY + m
  const s = new THREE.Shape([[x0 - w, y0 - w], [x1 + w, y0 - w], [x1 + w, y1 + w], [x0 - w, y1 + w]].map(([x, y]) => new THREE.Vector2(x - cx, -(y - cy))))
  s.holes.push(new THREE.Path([[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => new THREE.Vector2(x - cx, -(y - cy)))))
  // ohne Tiefentest: Der Rahmen bleibt auch unter einem Bauteil zu sehen, das die Schrift verdeckt
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(s), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false, side: side === 'top' ? THREE.FrontSide : THREE.BackSide }))
  mesh.name = NAME; mesh.rotation.x = -Math.PI / 2; mesh.position.y = side === 'top' ? 0.05 : -board.thickness - 0.05; mesh.renderOrder = 20
  v.scene.add(mesh); v.invalidate()
}
/** Kamera auf die Stelle richten: Blickrichtung bleibt, die Platine wird bei Bedarf gewendet. */
export function lookAtBox(v: Viewer, board: Board, box: Box, side: Side): void {
  const bb = board.bbox, x = (box.minX + box.maxX) / 2 - (bb.minX + bb.maxX) / 2, z = (box.minY + box.maxY) / 2 - (bb.minY + bb.maxY) / 2
  const target = new THREE.Vector3(x, side === 'top' ? 0 : -board.thickness, z), off = v.camera.position.clone().sub(v.controls.target)
  if ((side === 'bottom') === (off.y > 0)) off.y = -off.y
  // Flach über die Platine geschaut ist Schrift nicht zu lesen
  const flat = Math.hypot(off.x, off.z), up = Math.abs(off.y)
  if (up < flat) { const k = up > 1e-6 ? flat / up : 1; off.y = (side === 'top' ? 1 : -1) * Math.max(up * k, 1e-3) }
  // Von oben schaut man auf die Schrift von vorn (z +), von unten von der anderen Seite: So steht sie nie auf dem Kopf
  off.z = (side === 'top' ? 1 : -1) * Math.max(Math.abs(off.z), Math.abs(off.x) * 1.4, 1e-3 * Math.abs(off.y))
  const size = Math.hypot(bb.maxX - bb.minX, bb.maxY - bb.minY), want = Math.max(14, size * 0.3, Math.hypot(box.maxX - box.minX, box.maxY - box.minY) * 3.2)
  off.setLength(want)
  v.controls.dispatchEvent({ type: 'start' }) // wie von Hand bewegt: Die Ansicht wird nicht mehr von selbst eingepasst
  v.controls.minDistance = Math.min(v.controls.minDistance, want)
  v.controls.target.copy(target); v.camera.position.copy(target).add(off); v.camera.up.set(0, 1, 0)
  v.controls.update(); v.invalidate()
}
