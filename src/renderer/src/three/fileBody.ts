// Körper, die in der Platinendatei stehen (Altium: extrudierter Umriss, Zylinder). Sie zeigen Teile, deren Bauform BoardLab
// nicht kennt, in der Form und Farbe, die der Entwickler eingetragen hat.
import * as THREE from 'three'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Footprint } from '@core/model'
import type { PkgInfo } from '@core/packages'
import { bodyColor } from '@core/partBody'
import { polyArea } from '@core/geom'

/** Körper aus der Datei als Gruppe im Bauteilsystem (x rechts, y der Datei nach unten = z, Höhe = y) */
export function fileBody(f: Footprint, pk: PkgInfo): THREE.Group {
  const g = new THREE.Group()
  for (const s of f.solids ?? []) {
    const h = s.z1 - s.z0
    if (s.pts.length < 3 || h < 0.005 || Math.abs(polyArea(s.pts)) < 1e-4) continue
    const shape = new THREE.Shape(s.pts.map(p => new THREE.Vector2(p.x, -p.y)))
    let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 })
    geo.rotateX(-Math.PI / 2); geo.deleteAttribute('uv')
    // viele Ecken = runder Umriss: Kanten zwischen den Teilflächen glätten, die Ober- und Unterkante bleibt scharf
    if (s.pts.length > 11) geo = toCreasedNormals(geo, 0.6)
    const color = new THREE.Color(/^#[0-9a-f]{6}$/i.test(s.color ?? '') ? s.color! : new THREE.Color().setRGB(...bodyColor(pk), THREE.SRGBColorSpace)), op = s.opacity ?? 1
    // neutrale helle Körper sind in den Bibliotheken fast immer Blech oder Anschlüsse
    const hsl = color.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace), metal = hsl.s < 0.06 && hsl.l > 0.66 && hsl.l < 0.95
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness: metal ? 0.36 : 0.55, metalness: metal ? 1 : 0, transparent: op < 0.99, opacity: Math.max(0.12, op) }))
    m.position.y = s.z0; m.castShadow = op >= 0.99; m.receiveShadow = true
    g.add(m)
  }
  return g
}
