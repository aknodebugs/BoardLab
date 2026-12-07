import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { datasheetFile, defaultSettingsFile, handleExt } from '../net/ext'
import { setupAssistant } from './assistant'
import { setupUpdater } from './update'
import { findGrundbibliothek, isGrundbibliothek, libraryDataDir } from '../net/grundbibliothek'
import { setAppLibraryDir } from '../mcp/session'

const here = dirname(fileURLToPath(import.meta.url))
const rendererDir = join(here, '../renderer')
// Die echte Anwendung (auch in der Entwicklung, Name „boardlab") nutzt %APPDATA%\BoardLab\settings.json – dort liest
// auch der MCP-Server. Abgeleitete Fassungen wie die Update-Testvariante bekommen eigene Einstellungen, damit sie nie
// den Bibliotheksordner oder die DigiKey-Zugangsdaten der echten Anwendung lesen oder überschreiben.
const settingsFile = /^boardlab$/i.test(app.getName()) ? defaultSettingsFile() : join(app.getPath('userData'), 'settings.json')
const readSettings = (): Record<string, unknown> => { try { return JSON.parse(readFileSync(settingsFile, 'utf8').replace(/^\uFEFF/, '')) } catch { return {} } }
const hasLibrary = (dir: string) => existsSync(join(dir, 'index', 'footprints.json'))
const rememberLibrary = (dir: string) => {
  try { mkdirSync(dirname(settingsFile), { recursive: true }); writeFileSync(settingsFile, JSON.stringify({ ...readSettings(), libraryDir: dir }, null, 2)) } catch { /* nur Komfort */ }
}
/**
 * Bauteilbibliothek (KiCad-Footprints, -Symbole, -3D-Modelle, Suchindex). Reihenfolge: BOARDLAB_LIB, der in den
 * Einstellungen gemerkte Ordner, dann „BoardLab-Bibliothek" neben dem Projekt, neben dem Programm oder unter Dokumente.
 * Ein gefundener Ordner wird gemerkt – so findet ihn auch die installierte Anwendung, die an anderer Stelle liegt.
 * Gibt es nirgends eine volle Bibliothek, gilt die mitgelieferte Grundbibliothek (resources/grundbibliothek, nur die
 * Teile der Bausteine) – sie wird nie gemerkt, damit eine später eingerichtete volle Bibliothek sofort Vorrang hat.
 */
function findLibrary(): string {
  if (process.env.BOARDLAB_LIB) return resolve(process.env.BOARDLAB_LIB)
  const saved = typeof readSettings().libraryDir === 'string' ? readSettings().libraryDir as string : ''
  const usual = [join(here, '../../..'), dirname(process.execPath), join(homedir(), 'Documents')].map(d => join(d, 'BoardLab-Bibliothek'))
  const found = [saved, ...usual].find(d => d && hasLibrary(d))
  if (found && found !== saved) rememberLibrary(resolve(found))
  if (found) return resolve(found)
  // installiert: <Programm>/resources/grundbibliothek, in der Entwicklung: <Projekt>/resources/grundbibliothek (out/main → ../..)
  return findGrundbibliothek(join(here, '../..')) || resolve(saved || usual[2])
}
let libraryDir = findLibrary()
/**
 * Der Assistent (MCP-Sitzung in src/assistant/live.ts, läuft hier im Hauptprozess) bestimmt seinen Ordner mit
 * libraryDir() aus src/mcp/session.ts. Ohne die Übergabe könnte er einen anderen Ordner nehmen als das Fenster: Die
 * Grundbibliothek liegt installiert unter process.resourcesPath, das session.ts nicht als Projektordner kennt, die
 * Update-Testvariante hat eine eigene Einstellungsdatei, und „Bibliotheksordner wählen" gilt sofort ohne Neustart.
 * Bewusst nicht über process.env.BOARDLAB_LIB: Das erbten der Installer und die nach dem Update neu gestartete Anwendung
 * (src/main/update.ts) – deren findLibrary nähme den alten Ordner dann als festen Vorrang und fände eine inzwischen
 * eingerichtete volle Bibliothek nicht.
 */
const useLibrary = (dir: string) => { libraryDir = dir; setAppLibraryDir(dir) }
useLibrary(libraryDir)

// Die Oberfläche läuft unter app://boardlab statt file:// – nur so dürfen Hintergrund-Threads
// weitere Dateien nachladen (z. B. den STEP-Leser als WebAssembly).
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

/** Datei, die beim Start mitgegeben wurde (Doppelklick / „Öffnen mit" / Kommandozeile). */
const initialFile = process.argv.slice(1).find(a => /\.(kicad_pcb|pcbdoc|boardlab|epro2|epru|json)$/i.test(a) && existsSync(a))

let mainWin: BrowserWindow | null = null
function createWindow() {
  const win = mainWin = new BrowserWindow({
    width: 1680, height: 1020, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0e1014', title: 'BoardLab', autoHideMenuBar: true,
    webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, sandbox: true }
  })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  win.on('closed', () => { if (mainWin === win) mainWin = null })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadURL('app://boardlab/index.html')
}

const readBoard = async (path: string) => ({ name: basename(path), path, bytes: new Uint8Array(await readFile(path)) })

ipcMain.handle('board:open', async () => {
  const r = await dialog.showOpenDialog({
    title: 'Platine öffnen',
    filters: [{ name: 'Platinen (KiCad, Altium, EasyEDA, BoardLab)', extensions: ['kicad_pcb', 'PcbDoc', 'epro2', 'epru', 'json', 'zip', 'boardlab'] }, { name: 'Alle Dateien', extensions: ['*'] }],
    properties: ['openFile']
  })
  if (r.canceled || !r.filePaths[0]) return null
  return readBoard(r.filePaths[0])
})
ipcMain.handle('board:initial', async () => initialFile ? readBoard(initialFile) : null)

// Online-Zwischenspeicher, Datenblätter, eigene Bauteile: bei der Grundbibliothek nicht in den Programmordner (Update ersetzt ihn)
const extCtx = { libDir: libraryDataDir(libraryDir, settingsFile), settingsFile }
const libraryInfo = () => ({ dir: libraryDir, found: hasLibrary(libraryDir), grund: isGrundbibliothek(libraryDir) })
ipcMain.handle('library:info', libraryInfo)
/** Bibliotheksordner auswählen; gilt sofort und wird in den Einstellungen gemerkt. */
ipcMain.handle('library:choose', async () => {
  const r = await dialog.showOpenDialog({ title: 'Ordner der Bauteilbibliothek wählen (BoardLab-Bibliothek)', defaultPath: libraryDir, properties: ['openDirectory'] })
  if (r.canceled || !r.filePaths[0]) return null
  const dir = resolve(r.filePaths[0])
  if (!hasLibrary(dir)) return { dir, found: false }
  useLibrary(dir); extCtx.libDir = libraryDataDir(dir, settingsFile)
  if (!isGrundbibliothek(dir)) rememberLibrary(dir)
  return libraryInfo()
})
/** Datenblatt einmal laden, lokal ablegen und mit dem PDF-Programm öffnen. */
ipcMain.handle('datasheet:open', async (_e, code: string) => {
  try { const err = await shell.openPath(await datasheetFile(extCtx, String(code))); return err || '' } catch (e) { return (e as Error).message }
})

ipcMain.handle('file:save', async (_e, name: string, content: string, isDataUrl: boolean) => {
  const r = await dialog.showSaveDialog({ title: 'Speichern', defaultPath: name })
  if (r.canceled || !r.filePath) return false
  // erst daneben vollständig schreiben, dann tauschen: bricht etwas ab (Netzlaufwerk weg, Platte voll), bleibt die alte Datei heil
  const tmp = r.filePath + '.' + process.pid + '.tmp'
  try {
    if (isDataUrl) await writeFile(tmp, Buffer.from(content.split(',')[1], 'base64'))
    else await writeFile(tmp, '﻿' + content, 'utf8')
    await rename(tmp, r.filePath)
  } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e }
  return true
})

// Automatische Sicherung: der letzte ungespeicherte Stand, damit nach Absturz oder versehentlichem Schließen nichts fehlt
const backupDir = () => join(app.getPath('userData'), 'sicherung')
ipcMain.handle('backup:write', async (_e, name: string, text: string) => {
  const dir = backupDir(), tmp = join(dir, 'stand.tmp')
  await mkdir(dir, { recursive: true })
  await writeFile(tmp, String(text), 'utf8')
  await rename(tmp, join(dir, 'stand.boardlab'))   // erst vollständig schreiben, dann tauschen: nie eine halbe Datei
  await writeFile(join(dir, 'stand.json'), JSON.stringify({ name: String(name), time: Date.now() }), 'utf8')
})
ipcMain.handle('backup:read', async () => {
  try {
    const meta = JSON.parse(await readFile(join(backupDir(), 'stand.json'), 'utf8')) as { name: string; time: number }
    return { name: meta.name, time: meta.time, text: await readFile(join(backupDir(), 'stand.boardlab'), 'utf8') }
  } catch { return null }
})
ipcMain.handle('backup:clear', async () => { await rm(backupDir(), { recursive: true, force: true }) })

app.whenReady().then(() => {
  protocol.handle('app', async req => {
    const rel = decodeURIComponent(new URL(req.url).pathname)
    if (rel.startsWith('/ext/')) {
      const r = await handleExt(req.method, rel.slice(4) + new URL(req.url).search, req.method === 'POST' ? await req.text() : '', extCtx)
      return new Response(r.body as BodyInit, { status: r.status, headers: { 'Content-Type': r.type } })
    }
    if (rel.startsWith('/lib/')) {
      const f = normalize(join(libraryDir, rel.slice(5)))
      if (!f.startsWith(libraryDir + sep) || !existsSync(f)) return new Response('Nicht gefunden', { status: 404 })
      return net.fetch(pathToFileURL(f).toString())
    }
    const file = normalize(join(rendererDir, rel))
    if (file !== rendererDir && !file.startsWith(rendererDir + sep)) return new Response('Nicht erlaubt', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })
  setupAssistant(() => mainWin, readSettings)
  // Ein Fehler in der Update-Einrichtung darf nie das Fenster verhindern
  // Die mitgelieferte Grundbibliothek liegt absichtlich im Programmordner und kommt mit jedem Update neu – sie darf die
  // Warnung „Bibliothek liegt im Programmordner" nicht auslösen, darum bekommt die Update-Prüfung dann keinen Ordner.
  try { setupUpdater(() => mainWin, () => isGrundbibliothek(libraryDir) ? '' : libraryDir) } catch (e) { console.error('Update-Einrichtung:', e) }
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
