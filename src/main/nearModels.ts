// 3D-Modelle, die neben der geöffneten Platine liegen (${KIPRJMOD}/… und relative Verweise in KiCad). Der Verweis steht in einer
// Datei, die von irgendwem stammen kann: Gelesen wird darum nur unterhalb des Ordners der Platine, nur STEP, mit Größengrenze
// und nie über Verknüpfungen hinaus. Ohne Electron, damit es sich testen lässt (tests/models.ts).
import { open, realpath } from 'node:fs/promises'
import { dirname, extname, isAbsolute, resolve } from 'node:path'
import { isInside } from '../net/incoming'

/** So groß darf eine Modelldatei auf der Platte höchstens sein */
export const NEAR_MAX = 100 * 1024 * 1024
export type NearModel = { bytes: Uint8Array } | { error: string } | null

/** Dateien, die ein Verweis meint: STEP selbst; statt der alten .wrl die STEP-Datei gleichen Namens */
function candidates(rel: string): string[] {
  const ext = extname(rel).toLowerCase()
  if (ext === '.step' || ext === '.stp' || ext === '.stpz') return [rel]
  if (ext !== '.wrl' && ext !== '.wrz') return []
  const base = rel.slice(0, -ext.length)
  return ['.step', '.stp', '.stpz', '.STEP', '.STP'].map(e => base + e)
}

/** board: Pfad der geöffneten Platine, rel: Verweis daraus. null = gibt es dort nicht oder darf nicht gelesen werden. */
export async function readNearModel(board: string, rel: unknown, max = NEAR_MAX): Promise<NearModel> {
  if (typeof rel !== 'string' || !rel || rel.length > 1000 || /[\0*?"<>|]/.test(rel)) return null
  const root = resolve(dirname(board)), clean = rel.replace(/\\/g, '/')
  // Doppelpunkt nur im Laufwerk („C:/…"); sonst wäre es ein Nebenstrom der Datei oder ein anderes Laufwerk
  if (/:/.test(clean.replace(/^[A-Za-z]:\//, ''))) return null
  for (const c of candidates(clean)) {
    // erst rechnen, dann die Platte ansprechen: Eine Netzwerkadresse im Verweis (\\rechner\…) wird so nie aufgerufen
    const want = isAbsolute(c) ? resolve(c) : resolve(root, c)
    if (!isInside(root, want)) continue
    try {
      const file = await realpath(want)
      if (!isInside(await realpath(root), file) || !candidates(file).includes(file)) continue
      const h = await open(file, 'r')
      try {
        const s = await h.stat()
        if (!s.isFile()) continue
        if (s.size > max) return { error: `Die Modelldatei ist zu groß (${Math.round(s.size / 1048576)} MB, höchstens ${Math.round(max / 1048576)} MB).` }
        return { bytes: new Uint8Array(await h.readFile()) }
      } finally { await h.close() }
    } catch { /* gibt es nicht oder nicht lesbar: nächste Schreibweise */ }
  }
  return null
}
