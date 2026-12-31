// „KI verbinden (MCP)" im Hauptprozess: verbindet claudeConnect.ts mit dem Fenster (claudeDialog.tsx).
// Die Oberfläche nennt nur, was getan werden soll – Pfade und Startbefehl bestimmt immer der Hauptprozess.
//
// Zum Testen: BOARDLAB_CLAUDE_HOME=<Ordner> nimmt diesen Ordner als Benutzerprofil (…\AppData\Roaming\Claude, .claude.json, .codex …);
// die echten Einstellungen der KI-Programme bleiben dann unberührt.
import { app, clipboard, dialog, ipcMain, shell, type BrowserWindow } from 'electron'
import { copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { findClaude } from '../assistant/claude'
import { isFile } from '../net/programs'
import { homeDir, readJson, replaceFile } from '../net/heim'
import { CLIENT_IDS } from '../net/kiProgramme'
import { type AccessState, holdAccess, type Saved, startHttp } from './httpAnschluss'
import { BRIDGE, bridgeEntry, chooseEntry, claudeStatus, connectClaude, type ConnectResult, disconnectClaude, refreshBridge, serverEntry, setupText, snippet, testClaude, type ClientId, type Places } from './claudeConnect'

/** Stand der Adresse für das Fenster; url '' = läuft hier nicht */
export type { AccessState }

export function setupClaude(getWin: () => BrowserWindow | null, readSettings: () => Record<string, unknown>) {
  const places = (): Places => {
    const test = process.env.BOARDLAB_CLAUDE_HOME, own = readSettings().claudePath
    const env = test ? { ...process.env, USERPROFILE: test, HOME: test, APPDATA: join(test, 'AppData', 'Roaming'), LOCALAPPDATA: join(test, 'AppData', 'Local'), CLAUDE_CONFIG_DIR: test, CODEX_HOME: undefined, COPILOT_HOME: undefined, GEMINI_CLI_HOME: undefined } : process.env
    return { env, home: test || homedir(), claudeExe: findClaude(typeof own === 'string' ? own : undefined, env), dataDir: test ? join(test, 'BoardLab') : app.getPath('userData') }
  }
  const direct = () => serverEntry({ packaged: app.isPackaged, execPath: process.execPath, resourcesPath: process.resourcesPath, projectDir: app.getAppPath() })
  // Vermittler: liegt dem Programm bei; benutzt wird die Kopie in %USERPROFILE%\.boardlab
  const bridgeDir = () => homeDir(places().env), bundled = () => join(process.resourcesPath, 'mcp', BRIDGE), stateFile = () => join(bridgeDir(), 'bruecke.json')
  /** Ließ er sich mit dieser Fassung schon einmal nicht starten, gilt der direkte Weg als in Ordnung */
  const canBridge = () => app.isPackaged && process.platform === 'win32' && isFile(bundled()) && readJson<{ gesperrt?: string }>(stateFile())?.gesperrt !== app.getVersion()
  const entry = () => canBridge() ? bridgeEntry(direct(), join(bridgeDir(), BRIDGE)) : direct()
  /** Startbefehl, der hier wirklich läuft; legt den Vermittler dafür hin */
  const choose = async (p: Places): Promise<Awaited<ReturnType<typeof chooseEntry>>> => {
    if (!canBridge()) return { entry: direct() }
    const c = await chooseEntry(direct(), bundled(), bridgeDir(), p.env, p.home)
    if (c.note) try { replaceFile(stateFile(), JSON.stringify({ gesperrt: app.getVersion() })) } catch { /* fragt dann noch einmal */ }
    return c
  }
  const connect = async (id: ClientId, seen: string, dirs?: string[]): Promise<ConnectResult> => {
    const p = places(), c = await choose(p), r = await connectClaude(id, p, c.entry, seen, dirs)
    return c.note ? { ...r, notes: [c.note, ...r.notes] } : r
  }
  // Wer ihn schon benutzt, bekommt mit dem Update auch die neue Fassung; ein fehlender kommt wieder hin
  if (app.isPackaged && isFile(bundled())) void refreshBridge(bundled(), bridgeDir(), places()).catch(e => console.error('Vermittler:', e))
  /** .mcpb-Datei: installiert neben dem Server, in der Entwicklung die zuletzt gebaute */
  const bundle = () => app.isPackaged ? join(process.resourcesPath, 'mcp', 'BoardLab-Claude.mcpb') : join(app.getAppPath(), 'dist', `BoardLab-Claude-${app.getVersion()}.mcpb`)
  const idOf = (v: unknown): ClientId => { const id = CLIENT_IDS.find(x => x === v); if (!id) throw new Error('Unbekanntes Programm'); return id }
  /** Nur diese Dateien darf die Oberfläche im Explorer zeigen oder öffnen */
  const known = new Set<string>()
  let saved = ''

  ipcMain.handle('claude:status', async () => {
    const s = await claudeStatus(places(), entry(), bundle(), direct())
    for (const id of CLIENT_IDS) for (const f of s[id].files) known.add(f)
    return s
  })
  const remember = <T extends { backups: string[] }>(r: T) => { for (const f of r.backups) known.add(f); return r }
  ipcMain.handle('claude:connect', async (_e, id: unknown, seen: unknown) => remember(await connect(idOf(id), String(seen ?? ''))))
  ipcMain.handle('claude:disconnect', async (_e, id: unknown, seen: unknown) => remember(await disconnectClaude(idOf(id), places(), String(seen ?? ''))))
  /** Ordner freigeben (remove leer: Auswahlfenster) oder eine Freigabe zurücknehmen; null = im Auswahlfenster abgebrochen */
  ipcMain.handle('claude:folder', async (_e, id: unknown, seen: unknown, remove: unknown): Promise<ConnectResult | null> => {
    const which = idOf(id), p = places(), had = (await claudeStatus(p, entry(), undefined, direct()))[which].dirs, win = getWin()
    if (typeof remove === 'string' && remove) return remember(await connect(which, String(seen ?? ''), had.filter(d => d !== remove)))
    const o: Electron.OpenDialogOptions = { title: 'Ordner freigeben, in den die KI speichern darf', properties: ['openDirectory', 'createDirectory'] }
    const r = win ? await dialog.showOpenDialog(win, o) : await dialog.showOpenDialog(o)
    if (r.canceled || !r.filePaths[0]) return null
    return remember(await connect(which, String(seen ?? ''), [...had, r.filePaths[0]]))
  })
  /** Für andere Programme: Abschnitt oder fertiger Auftrag an die KI in die Zwischenablage; zurück kommt der Text zum Ansehen */
  ipcMain.handle('claude:copy', async (_e, how: unknown) => { const c = await choose(places()), text = how === 'auftrag' ? setupText(c.entry) : snippet(c.entry); await clipboard.writeText(text); return { text, ...(c.note ? { note: c.note } : {}) } })

  // Adresse statt Programmstart (httpAnschluss.ts): aus, bis der Nutzer es einschaltet. Anschluss und Kennung bleiben gleich, sonst stimmte
  // der Eintrag im anderen Programm nach jedem Start nicht mehr. Die Kennung verlässt den Hauptprozess nur über die Zwischenablage.
  const accessFile = () => join(homeDir(places().env), 'adresse.json')
  const read = (): Saved => { const s = readJson<Partial<Saved>>(accessFile()); return { on: s?.on === true, port: Number.isInteger(s?.port) && s!.port! > 1023 && s!.port! < 65536 ? s!.port! : 0, key: typeof s?.key === 'string' && s.key.length >= 32 ? s.key : '' } }
  const access = holdAccess({
    read, save: s => replaceFile(accessFile(), JSON.stringify(s)),
    start: s => { const p = places(); return startHttp({ entry: direct(), env: p.env, cwd: p.home, key: s.key, port: s.port, valid: () => { const now = read(); return now.on && now.key === s.key } }) }
  })
  ipcMain.handle('claude:access', async (_e, how: unknown) => how === 'an' || how === 'aus' || how === 'neu' ? access.turn(how) : (await access.ready, access.state()))
  ipcMain.handle('claude:accessCopy', async (_e, what: unknown) => {
    const s = read(), { url } = access.state()
    if (!url || !s.key) return false
    await clipboard.writeText(what === 'kennung' ? s.key : what === 'adresse' ? url : JSON.stringify({ mcpServers: { boardlab: { type: 'http', url, headers: { Authorization: 'Bearer ' + s.key } } } }, null, 2))
    return true
  })
  app.on('will-quit', () => { void access.close() })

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
