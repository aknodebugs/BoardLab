// Automatische Sicherung auf der Platte (Desktop). Zwei Plätze:
//   'last'   der letzte ungespeicherte Stand des offenen Projekts (Auto-Sicherung, Schließen, Update)
//   'parked' ein beiseitegelegtes Projekt – z. B. während des Tutorials mit der Demo-Platine. Die Auto-Sicherung und das
//            Speichern (Löschen von 'last') berühren diesen Platz nicht; der nächste Start bietet ihn wie 'last' an.
// Dazu die Ablage: Projekte, an deren Stelle Claude ein anderes gesetzt hat, und Sicherungen, die dabei noch nicht zurückgeholt waren.
// Je Eintrag eine Datei; nichts darin wird überschrieben. Weg kommt ein Eintrag nur durch Zurückholen oder Verwerfen. Allein von
// Projekten, an denen nur Claude gearbeitet hat, bleiben höchstens SHELF_CLAUDE.
import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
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
  await retry(dir, slot)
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
  await retry(dir, slot)
  // Der Stand zuerst: Bricht es danach ab, bietet der nächste Start keinen verworfenen an. '.tmp' stammt von Fassungen bis 0.7.3
  for (const ext of ['.boardlab', '.json', '.tmp']) await rm(base + ext, { force: true })
  for (const ext of ['.boardlab', '.json']) await cleanTemps(base + ext)
})

// ---------- Ablage ----------
export interface ShelfItem { id: string; name: string; time: number; /** nur Claude hat daran gearbeitet */ claude: boolean }
export const SHELF_CLAUDE = 5
const ITEM = /^ablage-([0-9a-z]{6,30})\.boardlab$/
const itemFile = (dir: string, id: string) => { if (!/^[0-9a-z]{6,30}$/.test(id)) throw new Error('Diesen Eintrag gibt es nicht.'); return join(dir, 'ablage-' + id) }
const newId = () => Date.now().toString(36) + randomBytes(4).toString('hex')

/** Einträge, der jüngste zuerst */
export async function shelf(dir: string): Promise<ShelfItem[]> {
  const names = await readdir(dir).catch(() => [] as string[])
  const all = await Promise.all(names.flatMap(n => ITEM.exec(n)?.[1] ?? []).map(async id => {
    const base = itemFile(dir, id), m = await readFile(base + '.json', 'utf8').then(t => JSON.parse(t) as Partial<ShelfItem> | null).catch(() => null)
    return { id, name: typeof m?.name === 'string' && m.name ? m.name : 'Unbenanntes Projekt', time: typeof m?.time === 'number' ? m.time : (await stat(base + '.boardlab').catch(() => null))?.mtimeMs ?? 0, claude: m?.claude === true }
  }))
  return all.sort((a, b) => b.time - a.time)
}
export async function shelve(dir: string, name: string, text: string, claude = false): Promise<void> {
  await mkdir(dir, { recursive: true })
  const base = itemFile(dir, newId())
  await writeAtomic(base + '.boardlab', text); await writeAtomic(base + '.json', JSON.stringify({ name, time: Date.now(), claude }))
  if (claude) for (const x of (await shelf(dir)).filter(x => x.claude).slice(SHELF_CLAUDE)) await dropShelf(dir, x.id)
}
export async function readShelf(dir: string, id: string): Promise<{ name: string; time: number; text: string } | null> {
  const text = await readFile(itemFile(dir, id) + '.boardlab', 'utf8').catch(() => ''), m = (await shelf(dir)).find(x => x.id === id)
  return text && m ? { name: m.name, time: m.time, text } : null
}
export async function dropShelf(dir: string, id: string): Promise<void> { for (const ext of ['.boardlab', '.json']) await rm(itemFile(dir, id) + ext, { force: true }) }

/** Konnte 'last' nicht in die Ablage: Vorher darf nichts den Platz überschreiben oder löschen */
const stuck = new Set<string>()
async function aside(dir: string) {
  const from = join(dir, FILE.last), to = itemFile(dir, newId())
  // Beiwerk zuerst: Bricht es dazwischen ab, liegt der Stand noch am alten Platz und wird dort angeboten
  await rename(from + '.json', to + '.json').catch(() => undefined)
  try { await rename(from + '.boardlab', to + '.boardlab') } catch (e) { await rename(to + '.json', from + '.json').catch(() => undefined); if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
}
async function retry(dir: string, slot: BackupSlot) { if (slot === 'last' && stuck.has(dir)) { await aside(dir); stuck.delete(dir) } }
/** Die Sicherung des letzten Stands, die noch niemand zurückgeholt hat, in die Ablage: Der Platz gehört jetzt einem anderen Projekt */
export const putAside = (dir: string): Promise<void> => inTurn(dir, 'last', async () => { try { await aside(dir); stuck.delete(dir) } catch (e) { stuck.add(dir); throw e } })
