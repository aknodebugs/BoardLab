// Echte 3D-Modelle einer Platine für den STEP-Export: Texte der Dateien und ihre Einbaulage
import type { Board, Model3D } from '@core/model'
import { modelPlacement, rotZYX, type StepExportInput, type StepInstance } from '@core/export/step'
import type { ModelPlan } from '@core/library/partModels'
import { stepText } from '@core/library/modelData'
import type { ModelStore } from './modelLoad'

export function stepInputOf(board: Board, plan: ModelPlan, models: Pick<ModelStore, 'files' | 'count'>): { input: StepExportInput; notes: string[] } {
  const texts: Record<string, string> = {}, instances: StepInstance[] = [], notes: string[] = []
  let resized = 0; const lost = new Set<string>()
  const own = new Map(plan.parts.flatMap(p => p.use.map(u => [u, board.footprints.indexOf(p.f)] as const))), placements: Model3D[] = [...plan.parts.flatMap(p => p.use), ...plan.loose]
  for (const pl of placements) {
    const file = models.files.get(pl.key)
    if (file?.state === 'bad' || file?.state === 'ok' && !file.data) lost.add(pl.key)
    if (file?.state !== 'ok' || !file.data) continue
    // STEP kennt keine verzerrte Einbaulage: Skalierte Modelle stehen als Quader in ihrer gemessenen Größe da
    if (file.spot.scale) { resized++; continue }
    if (!(pl.key in texts)) try { texts[pl.key] = stepText(file.data) } catch { lost.add(pl.key); continue }
    const norm = file.spot.norm ? { r: rotZYX(...file.spot.norm), t: (file.shift ?? [0, 0, 0]).map(v => -v) as [number, number, number] } : undefined
    instances.push({ ref: pl.ref || pl.name, key: pl.key, name: pl.name, place: modelPlacement(pl, board.thickness, norm), ...((own.get(pl) ?? -1) >= 0 ? { fp: own.get(pl) } : {}) })
  }
  const busy = models.count('fetch', 'read')
  if (resized) notes.push(`${resized} in der Größe angepasste${resized === 1 ? 's Modell' : ' Modelle'} als Quader`)
  if (lost.size) notes.push(`${lost.size} ${lost.size === 1 ? 'Modelldatei ist' : 'Modelldateien sind'} nicht lesbar, dort stehen Quader`)
  if (busy) notes.push(`${busy} Modell${busy === 1 ? '' : 'e'} noch nicht geladen – kurz warten und erneut speichern`)
  return { input: { models: texts, instances }, notes }
}
