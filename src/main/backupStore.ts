// Automatische Sicherung auf der Platte (Desktop). Zwei Plätze:
//   'last'   der letzte ungespeicherte Stand des offenen Projekts (Auto-Sicherung, Schließen, Update)
//   'parked' ein beiseitegelegtes Projekt – z. B. während des Tutorials mit der Demo-Platine. Die Auto-Sicherung und das
//            Speichern (Löschen von 'last') berühren diesen Platz nicht; der nächste Start bietet ihn wie 'last' an.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export type BackupSlot = 'last' | 'parked'
const FILE: Record<BackupSlot, string> = { last: 'stand', parked: 'geparkt' }
/** Unbekannte Angaben aus dem Renderer landen im gewohnten Platz */
export const slotOf = (v: unknown): BackupSlot => v === 'parked' ? 'parked' : 'last'

export async function writeBackup(dir: string, slot: BackupSlot, name: string, text: string): Promise<void> {
  const f = FILE[slot], tmp = join(dir, f + '.tmp')
  await mkdir(dir, { recursive: true })
  await writeFile(tmp, String(text), 'utf8')
  await rename(tmp, join(dir, f + '.boardlab'))   // erst vollständig schreiben, dann tauschen: nie eine halbe Datei
  await writeFile(join(dir, f + '.json'), JSON.stringify({ name: String(name), time: Date.now() }), 'utf8')
}

export async function readBackup(dir: string, slot: BackupSlot): Promise<{ name: string; time: number; text: string } | null> {
  const f = FILE[slot]
  try {
    const meta = JSON.parse(await readFile(join(dir, f + '.json'), 'utf8')) as { name: string; time: number }
    return { name: meta.name, time: meta.time, text: await readFile(join(dir, f + '.boardlab'), 'utf8') }
  } catch { return null }
}

/** Löscht nur diesen Platz – der andere bleibt */
export async function clearBackup(dir: string, slot: BackupSlot): Promise<void> {
  const f = FILE[slot]
  for (const ext of ['.json', '.boardlab', '.tmp']) await rm(join(dir, f + ext), { force: true })
}
