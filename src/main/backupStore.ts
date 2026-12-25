// Automatische Sicherung auf der Platte (Desktop). Zwei Plätze:
//   'last'   der letzte ungespeicherte Stand des offenen Projekts (Auto-Sicherung, Schließen, Update)
//   'parked' ein beiseitegelegtes Projekt – z. B. während des Tutorials mit der Demo-Platine. Die Auto-Sicherung und das
//            Speichern (Löschen von 'last') berühren diesen Platz nicht; der nächste Start bietet ihn wie 'last' an.
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { cleanTemps, writeAtomic } from './atomic'

export type BackupSlot = 'last' | 'parked'
const FILE: Record<BackupSlot, string> = { last: 'stand', parked: 'geparkt' }
/** Unbekannte Angaben aus dem Renderer landen im gewohnten Platz */
export const slotOf = (v: unknown): BackupSlot => v === 'parked' ? 'parked' : 'last'

/** Je Platz der Reihe nach: Ein Löschen (Projekt gespeichert) darf eine noch laufende Sicherung nicht überholen – sie bliebe sonst stehen. */
const queue = new Map<string, Promise<unknown>>()
function inTurn<T>(dir: string, slot: BackupSlot, job: (base: string) => Promise<T>): Promise<T> {
  const base = join(dir, FILE[slot]), run = (queue.get(base) ?? Promise.resolve()).then(() => job(base))
  queue.set(base, run.catch(() => undefined))
  return run
}

export const writeBackup = (dir: string, slot: BackupSlot, name: string, text: string): Promise<void> => inTurn(dir, slot, async base => {
  await mkdir(dir, { recursive: true })
  // erst vollständig schreiben, dann tauschen: nie eine halbe Datei, auch nicht mit zwei BoardLab-Fenstern
  await writeAtomic(base + '.boardlab', String(text))
  await writeAtomic(base + '.json', JSON.stringify({ name: String(name), time: Date.now() }))
})

export const readBackup = (dir: string, slot: BackupSlot): Promise<{ name: string; time: number; text: string } | null> => inTurn(dir, slot, async base => {
  try {
    const text = await readFile(base + '.boardlab', 'utf8')
    if (!text) return null
    // Name und Zeit sind Beiwerk: Fehlen sie (Absturz zwischen den beiden Dateien), bleibt der Stand trotzdem erreichbar
    const meta = await readFile(base + '.json', 'utf8').then(t => JSON.parse(t) as { name?: unknown; time?: unknown } | null).catch(() => null)
    return {
      name: typeof meta?.name === 'string' && meta.name ? meta.name : 'Unbenanntes Projekt',
      time: typeof meta?.time === 'number' ? meta.time : (await stat(base + '.boardlab')).mtimeMs, text
    }
  } catch { return null }
})

/** Löscht nur diesen Platz – der andere bleibt */
export const clearBackup = (dir: string, slot: BackupSlot): Promise<void> => inTurn(dir, slot, async base => {
  // Der Stand zuerst: Bricht es danach ab, bietet der nächste Start keinen verworfenen an. '.tmp' stammt von Fassungen bis 0.7.3
  for (const ext of ['.boardlab', '.json', '.tmp']) await rm(base + ext, { force: true })
  for (const ext of ['.boardlab', '.json']) await cleanTemps(base + ext)
})
