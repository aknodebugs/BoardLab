// Grafikspeicher freigeben. three.js behält Puffer und Texturen, bis man sie ausdrücklich freigibt – ohne das wächst der Verbrauch
// mit jeder geöffneten Platine. Auch gemeinsam benutzte Geometrien und Texturen dürfen freigegeben werden: Wird eine davon wieder
// gezeichnet, lädt three.js sie aus dem Arbeitsspeicher neu.
import type * as THREE from 'three'

/** Material samt seinen Texturen freigeben */
export function freeMaterial(m: THREE.Material | THREE.Material[] | undefined, seen = new Set<unknown>()): void {
  for (const x of Array.isArray(m) ? m : m ? [m] : []) {
    if (seen.has(x)) continue
    seen.add(x)
    for (const v of Object.values(x)) { const t = v as THREE.Texture | undefined; if (t && typeof t === 'object' && t.isTexture && !seen.has(t)) { seen.add(t); t.dispose() } }
    x.dispose()
  }
}
/** Alles unter einem Objekt freigeben (Geometrien, Materialien, Texturen) und aus dem Baum nehmen; das Objekt selbst bleibt. */
export function freeTree(root: THREE.Object3D, seen = new Set<unknown>()): void {
  root.traverse(o => {
    const m = o as THREE.Mesh & { dispose?: () => void }
    if (m.geometry && !seen.has(m.geometry)) { seen.add(m.geometry); m.geometry.dispose() }
    freeMaterial(m.material, seen)
    if (o !== root && typeof m.dispose === 'function') m.dispose()
  })
  root.clear()
}
