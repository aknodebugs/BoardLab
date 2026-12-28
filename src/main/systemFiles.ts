// Verbund-Dateien (.boardsys): öffnen, speichern und die Platinen darin freigeben. Eine Verbund-Datei kann von jemand anderem stammen –
// darum liest BoardLab ohne Rückfrage nur Platinen, die neben ihr liegen oder die der Nutzer selbst schon gewählt hat (userFiles.ts).
import { existsSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { ipcMain } from 'electron'
import { SYSTEM_EXT } from '../core/system/system'
import { writeAtomic } from './atomic'
import { stampOf } from './erreichbar'
import { fileKey, knownMate, nearBoards, rememberMate, systemFor } from './userFiles'

interface Host { openDialog(o: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue>; saveDialog(o: Electron.SaveDialogOptions): Promise<Electron.SaveDialogReturnValue>; settingsFile: string; isBoardName(p: string): boolean; /** vom Nutzer in diesem Lauf geöffnet */ opened(p: string): boolean }

export function registerSystemFiles(h: Host) {
  /** Verbund-Dateien dieses Laufs mit dem Zeitstempel, den BoardLab zuletzt gesehen hat: nur in sie wird ohne Dialog geschrieben */
  const known = new Map<string, number>(), filters = [{ name: 'Verbund aus Platinen', extensions: [SYSTEM_EXT] }]
  // Vor dem Speichern gilt keine Frist: Ohne Antwort wäre eine fremde Änderung nicht zu erkennen
  const time = async (p: string) => (await stat(p).catch(() => null))?.mtimeMs ?? null
  ipcMain.handle('system:open', async () => {
    const r = await h.openDialog({ title: 'Verbund öffnen', filters, properties: ['openFile'] }), path = r.filePaths[0]
    if (r.canceled || !path) return null
    if ((await stat(path)).size > 5e6) throw new Error('Die Datei ist zu groß für einen Verbund.')
    const text = await readFile(path, 'utf8')
    for (const p of nearBoards(path, text, h.isBoardName)) if (existsSync(p)) rememberMate(h.settingsFile, p)
    known.set(fileKey(path), await time(path) ?? 0)
    return { path, text }
  })
  ipcMain.handle('system:save', async (_e, path: unknown, name: unknown, text: unknown, near: unknown) => {
    let to = typeof path === 'string' && known.has(fileKey(path)) ? path : null
    if (to) { const t = await time(to); if (t !== null && t !== known.get(fileKey(to))) return { changed: true } }
    else {
      const r = await h.saveDialog({ title: 'Verbund speichern', defaultPath: typeof near === 'string' && near ? near : String(name).replace(/[\\/:*?"<>|]/g, '_'), filters })
      if (r.canceled || !r.filePath) return null
      to = r.filePath
    }
    // Der Ort steht erst jetzt fest, die Verweise auf die Platinen richten sich nach ihm
    await writeAtomic(to, systemFor(to, String(text))); known.set(fileKey(to), await time(to) ?? 0)
    return { path: to }
  })
  ipcMain.handle('system:allow', (_e, path: unknown) => { if (typeof path !== 'string' || !h.isBoardName(path) || !h.opened(path)) return false; rememberMate(h.settingsFile, path); return true })
  ipcMain.handle('system:times', (_e, paths: unknown) => Array.isArray(paths) ? Promise.all(paths.slice(0, 50).map(p => knownMate(h.settingsFile, p) ? stampOf(p) : null)) : [])
}
