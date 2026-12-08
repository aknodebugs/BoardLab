// Lädt die Geometrie-Bibliothek manifold-3d (WebAssembly, Apache-2.0). Jede Gehäuse-Rechnung bekommt eine frische
// Instanz: Zwischenkörper müssen dann nicht einzeln freigegeben werden – der Speicher fällt mit der Instanz weg.
import Module, { type ManifoldToplevel } from 'manifold-3d'

/** wasmUrl: im Browser/Worker der Pfad zur manifold.wasm (Vite: `?url`); unter Node leer lassen */
export async function loadManifold(wasmUrl?: string): Promise<ManifoldToplevel> {
  const w = await Module(wasmUrl ? { locateFile: () => wasmUrl } : undefined)
  w.setup()
  return w
}
export type { ManifoldToplevel }
