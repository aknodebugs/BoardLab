// Der ganze Verbund als ein ZIP: Verbund-Datei mit allen Platinen daneben (entpackt sofort zu öffnen), je Platine ein Ordner mit ihrem
// Bestellpaket, dazu die gemeinsame Stückliste und der Bericht. Läuft ohne Oberfläche (Worker, Test).
import { strToU8, zipSync } from 'fflate'
import { safeEntry, unpack, zipEntries, ZIP_LIMITS } from '../import/archive'
import { sha256 } from '../export/bundle'
import { fabBaseName } from '../export/fabPackage'
import { safeName, saveSystem, SYSTEM_EXT, type System } from './system'
import type { SysItem } from './bom'

export interface ArchivePart { item: Pick<SysItem, 'name' | 'ids'>; /** Projektdatei (.boardlab) */ project: string; /** Freigabebündel als ZIP */ bundle?: Uint8Array; /** Grund, warum es kein Bestellpaket gibt */ stop?: string }
export interface SystemArchive { name: string; zip: Uint8Array; files: string[] }
export async function systemArchive(sys: System, parts: ArchivePart[], texts: Record<string, string>, date: Date): Promise<SystemArchive> {
  const all: Record<string, Uint8Array> = {}, name = safeName(sys.name, 'Verbund'), path = new Map<string, string>()
  // Eine Grenze fürs Auspacken über alle Bestellpakete zusammen
  const budget = { left: ZIP_LIMITS.total }
  for (const p of parts) {
    const own = safeName(p.item.name, 'Platine'), file = `Projekte/${own}.boardlab`; all[file] = strToU8(p.project); for (const id of p.item.ids) path.set(id, './' + file)
    if (p.bundle) for (const f of zipEntries(p.bundle)) { if (!f.name.endsWith('/')) all[`Platinen/${own}/${f.name}`] = unpack(p.bundle, f, budget) }
    else all[`Platinen/${own}/NICHT_BESTELLEN.txt`] = strToU8('\uFEFF' + `Für diese Platine gibt es kein Bestellpaket.\r\n${p.stop ?? 'Der Grund ist nicht bekannt.'}\r\n`)
  }
  // Nicht geladene Platinen fehlen im Archiv, ihr Verweis bleibt stehen und wird beim Öffnen gemeldet
  all[`${name}.${SYSTEM_EXT}`] = strToU8(saveSystem({ ...sys, boards: sys.boards.map(b => ({ ...b, path: path.get(b.id) ?? b.path })) }))
  for (const [n, t] of Object.entries(texts)) all[n] = strToU8(t)
  const out = Object.keys(all).find(n => !safeEntry(n)); if (out) throw new Error(`Der Dateiname „${out}“ führt aus dem Archiv heraus.`)
  const files = Object.keys(all).sort(), sums: string[] = []; for (const f of files) sums.push(`${await sha256(all[f])}  ${f}`)
  all['SHA256SUMS.txt'] = strToU8(sums.join('\n') + '\n')
  return { name: `${fabBaseName(name)}_Verbund.zip`, zip: zipSync(all, { mtime: date.getFullYear() < 1980 ? new Date(1980, 0, 1) : date }), files: [...files, 'SHA256SUMS.txt'] }
}
