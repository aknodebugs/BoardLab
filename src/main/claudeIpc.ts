// „Mit Claude verbinden" im Hauptprozess: verbindet claudeConnect.ts mit dem Fenster (claudeDialog.tsx).
// Die Oberfläche nennt nur, was getan werden soll – Pfade und Startbefehl bestimmt immer der Hauptprozess.
//
// Zum Testen: BOARDLAB_CLAUDE_HOME=<Ordner> nimmt diesen Ordner als Benutzerprofil (…\AppData\Roaming\Claude, .claude.json);
// die echten Einstellungen von Claude bleiben dann unberührt.
import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findClaude } from '../assistant/claude'
import { isFile } from '../net/programs'
import { claudeStatus, connectClaude, type ConnectResult, disconnectClaude, serverEntry, testClaude, type ClientId, type Places } from './claudeConnect'

export function setupClaude(getWin: () => BrowserWindow | null, readSettings: () => Record<string, unknown>) {
  const places = (): Places => {
    const test = process.env.BOARDLAB_CLAUDE_HOME, own = readSettings().claudePath
    const env = test ? { ...process.env, USERPROFILE: test, HOME: test, APPDATA: join(test, 'AppData', 'Roaming'), LOCALAPPDATA: join(test, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: test } : process.env
    return { env, home: test || homedir(), claudeExe: findClaude(typeof own === 'string' ? own : undefined, env), dataDir: test ? join(test, 'BoardLab') : app.getPath('userData') }
  }
  const entry = () => serverEntry({ packaged: app.isPackaged, execPath: process.execPath, resourcesPath: process.resourcesPath, projectDir: app.getAppPath() })
  /** .mcpb-Datei: installiert neben dem Server, in der Entwicklung die zuletzt gebaute */
  const bundle = () => app.isPackaged ? join(process.resourcesPath, 'mcp', 'BoardLab-Claude.mcpb') : join(app.getAppPath(), 'dist', `BoardLab-Claude-${app.getVersion()}.mcpb`)
  const idOf = (v: unknown): ClientId => { if (v !== 'desktop' && v !== 'code') throw new Error('Unbekanntes Programm'); return v }
  /** Nur diese Dateien darf die Oberfläche im Explorer zeigen oder öffnen */
  const known = new Set<string>()
  let saved = ''

  ipcMain.handle('claude:status', async () => {
    const s = await claudeStatus(places(), entry(), bundle())
    for (const f of [...s.desktop.files, ...s.code.files]) known.add(f)
    return s
  })
  const remember = <T extends { backups: string[] }>(r: T) => { for (const f of r.backups) known.add(f); return r }
  ipcMain.handle('claude:connect', async (_e, id: unknown, seen: unknown) => remember(await connectClaude(idOf(id), places(), entry(), String(seen ?? ''))))
  ipcMain.handle('claude:disconnect', async (_e, id: unknown, seen: unknown) => remember(await disconnectClaude(idOf(id), places(), String(seen ?? ''))))
  /** Ordner freigeben (remove leer: Auswahlfenster) oder eine Freigabe zurücknehmen; null = im Auswahlfenster abgebrochen */
  ipcMain.handle('claude:folder', async (_e, id: unknown, seen: unknown, remove: unknown): Promise<ConnectResult | null> => {
    const which = idOf(id), p = places(), had = (await claudeStatus(p, entry()))[which].dirs, win = getWin()
    if (typeof remove === 'string' && remove) return remember(await connectClaude(which, p, entry(), String(seen ?? ''), had.filter(d => d !== remove)))
    const o: Electron.OpenDialogOptions = { title: 'Ordner freigeben, in den Claude speichern darf', properties: ['openDirectory', 'createDirectory'] }
    const r = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
    if (r.canceled || !r.filePaths[0]) return null
    return remember(await connectClaude(which, p, entry(), String(seen ?? ''), [...had, r.filePaths[0]]))
  })
  ipcMain.handle('claude:test', (_e, id: unknown) => testClaude(idOf(id), places()))
  ipcMain.handle('claude:reveal', (_e, file: unknown) => { if (typeof file === 'string' && known.has(file) && isFile(file)) { shell.showItemInFolder(file); return true } return false })
  ipcMain.handle('claude:saveBundle', async () => {
    const from = bundle(), win = getWin(), o: Electron.SaveDialogOptions = {
      title: 'Claude-Erweiterung speichern', defaultPath: join(app.getPath('downloads'), `BoardLab-Claude-${app.getVersion()}.mcpb`), filters: [{ name: 'Claude-Erweiterung', extensions: ['mcpb'] }]
    }
    const r = win ? await dialog.showSaveDialog(win, o) : await dialog.showSaveDialog(o)
    if (r.canceled || !r.filePath) return null
    await copyFile(from, r.filePath)
    known.add(saved = r.filePath)
    return saved
  })
  /** Die eben gespeicherte Datei öffnen – Windows reicht sie an die Claude-Desktop-App weiter, die vor dem Installieren fragt */
  ipcMain.handle('claude:openBundle', async () => saved && isFile(saved) ? shell.openPath(saved) : 'Die Datei ist nicht mehr da.')
}
