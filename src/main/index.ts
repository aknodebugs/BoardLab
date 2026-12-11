import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { readFile } from 'node:fs/promises'
import { writeAtomic } from './atomic'
import { clearBackup, readBackup, slotOf, writeBackup } from './backupStore'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { basename, dirname, join, normalize, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { datasheetFile, defaultSettingsFile, handleExt } from '../net/ext'
import { setupAssistant } from './assistant'
import { setupUpdater } from './update'
import { findGrundbibliothek, isGrundbibliothek, libraryDataDir } from '../net/grundbibliothek'
import { setAppLibraryDir } from '../mcp/session'
import { eprj3Board } from '../mcp/eprj3'
import { LOCK_REFRESH, acquireLock, foreignLock, refreshLock, releaseLock, releaseLockSync, type LockInfo, type LockOwner } from './lock'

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
const initialFile = process.argv.slice(1).find(a => /\.(kicad_pcb|pcbdoc|boardlab|epro2?|epru|eprj[23]?|epcb2|json)$/i.test(a) && existsSync(a))

let mainWin: BrowserWindow | null = null
function createWindow() {
  const win = mainWin = new BrowserWindow({
    width: 1680, height: 1020, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0e1014', title: 'BoardLab', autoHideMenuBar: true,
    webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, sandbox: true }
  })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  win.on('closed', () => { if (mainWin === win) { mainWin = null; attachedFile = null; unlockProjectSync() } })
  if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else win.loadURL('app://boardlab/index.html')
}

// .eprj3 (EasyEDA-Pro-Ordnerprojekt): Platine aus dem Unterordner pcb lesen, Name und Pfad bleiben die der .eprj3
const readBoard = async (path: string) => ({ name: basename(path), path, bytes: eprj3Board(path)?.bytes ?? new Uint8Array(await readFile(path)) })

// Dialoge hängen am Hauptfenster (modal): Solange einer offen ist, lässt sich das Fenster nicht bedienen – sonst könnte
// z. B. während „Speichern unter …" ein anderes Projekt geöffnet werden.
const openDialog = (o: Electron.OpenDialogOptions) => mainWin ? dialog.showOpenDialog(mainWin, o) : dialog.showOpenDialog(o)
const saveDialog = (o: Electron.SaveDialogOptions) => mainWin ? dialog.showSaveDialog(mainWin, o) : dialog.showSaveDialog(o)

ipcMain.handle('board:open', async () => {
  const r = await openDialog({
    title: 'Platine öffnen',
    filters: [{ name: 'Platinen (KiCad, Altium, EasyEDA, BoardLab)', extensions: ['kicad_pcb', 'PcbDoc', 'epro2', 'epro', 'epru', 'eprj', 'eprj2', 'eprj3', 'epcb2', 'json', 'zip', 'boardlab'] }, { name: 'Alle Dateien', extensions: ['*'] }],
    properties: ['openFile']
  })
  if (r.canceled || !r.filePaths[0]) return null
  const b = await readBoard(r.filePaths[0])
  rememberProject(b.path)
  return b
})
// Gegenplatine für die Steckverbinder-Prüfung: nur lesen, kein Projektwechsel; Lesen per Pfad nur für Platinendateien
const BOARD_FILE = /\.(kicad_pcb|pcbdoc|epro2?|epru|eprj|eprj2|eprj3|epcb2|json|zip|boardlab)$/i
ipcMain.handle('board:pick', async () => {
  const r = await openDialog({
    title: 'Gegenplatine wählen',
    filters: [{ name: 'Platinen (KiCad, Altium, EasyEDA, BoardLab)', extensions: ['kicad_pcb', 'PcbDoc', 'epro2', 'epro', 'epru', 'eprj', 'eprj2', 'eprj3', 'epcb2', 'json', 'zip', 'boardlab'] }],
    properties: ['openFile']
  })
  return r.canceled || !r.filePaths[0] ? null : readBoard(r.filePaths[0])
})
ipcMain.handle('board:read', async (_e, path: unknown) => typeof path === 'string' && BOARD_FILE.test(path) && existsSync(path) ? readBoard(path) : null)
ipcMain.handle('board:initial', async () => {
  if (!initialFile) return null
  const b = await readBoard(initialFile)
  rememberProject(b.path)
  return b
})

// ---------- Projektdatei: direkt speichern (Strg+S) und Sperre auf dem Netzlaufwerk ----------
/**
 * Positivliste: Ohne Dialog schreibt BoardLab nur in Projektdateien, die der Hauptprozess selbst kennt – aus dem
 * Öffnen-Dialog, der Startdatei oder dem Speichern-Dialog. Ein beliebiger Pfad aus der Oberfläche wird abgelehnt.
 */
const projectFiles = new Set<string>()
const fileKey = (p: string) => { const r = resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r }
const rememberProject = (p: string) => { if (/\.boardlab$/i.test(p)) projectFiles.add(fileKey(p)) }
const knownProject = (p: unknown): p is string => typeof p === 'string' && projectFiles.has(fileKey(p))
let owner: LockOwner | null = null
const lockOwner = (): LockOwner => {
  if (!owner) {
    let user = process.env.USERNAME || process.env.USER || ''
    try { user = userInfo().username || user } catch { /* kein Benutzerkonto lesbar */ }
    owner = { host: hostname(), user, pid: process.pid }
  }
  return owner
}
/** Projektdatei, deren Sperre gerade uns gehört */
let lockedFile: string | null = null
/** Datei, deren Sperre gerade angelegt wird – beim Beenden mit freizugeben, falls das Anlegen noch durchkam */
let pendingLock: string | null = null
/** Sperr-Schritte laufen hintereinander (asynchron: ein hängendes Netzlaufwerk blockiert das Programm nicht) */
let lockQueue: Promise<void> = Promise.resolve()
const lockStep = <T>(f: () => Promise<T>): Promise<T> => {
  const r = lockQueue.then(f)
  lockQueue = r.then(() => {}, () => {})
  return r
}
/** Datei, die die Oberfläche zuletzt dem offenen Projekt zugeordnet hat (attach, „Speichern unter …"); null: keine */
let attachedFile: string | null = null
/** Datei, deren Sperre gerade aufgefrischt wird – beim Beenden mit freizugeben, falls das Auffrischen sie neu schreibt */
let refreshing: string | null = null
/** Das Programm beendet sich: kein Sperr-Schritt legt mehr eine Sperre an oder frischt eine auf */
let quitting = false
/** Eigene Sperre freigeben, synchron – nur beim Beenden und Schließen des Fensters. Fehler (Netz weg) gehen still durch. */
function unlockProjectSync() {
  const files = [lockedFile, pendingLock, refreshing]
  lockedFile = null
  for (const f of files) if (f) try { releaseLockSync(f, lockOwner()) } catch { /* bleibt liegen und veraltet */ }
}
const quitUnlock = () => { quitting = true; unlockProjectSync() }
/** Eigene Sperre freigeben (innerhalb eines Sperr-Schritts) */
async function dropLock() {
  const f = lockedFile
  lockedFile = null
  if (f) await releaseLock(f, lockOwner()).catch(() => { /* bleibt liegen und veraltet */ })
}
/** Sperre für file setzen (innerhalb eines Sperr-Schritts); die bisherige eigene wird frei. Liefert die fremde Sperre, falls die Datei schon offen ist. */
async function takeLock(file: string): Promise<LockInfo | null> {
  if (lockedFile && fileKey(lockedFile) !== fileKey(file)) await dropLock()
  if (quitting) return null
  pendingLock = file
  try {
    const r = await acquireLock(file, lockOwner())
    lockedFile = r.held ? file : null
    return r.foreign
  } catch { lockedFile = null; return null } finally { pendingLock = null }
}
const unlockProject = () => lockStep(dropLock)
const lockProject = (file: string) => lockStep(() => takeLock(file))
const holds = (file: string) => !!lockedFile && fileKey(lockedFile) === fileKey(file)
/**
 * Eigene Sperre auffrischen (innerhalb eines Sperr-Schritts). Rückgabe: Die Sperre ist noch unsere. Wurde sie
 * inzwischen synchron freigegeben (Fenster geschlossen, Programm beendet sich), während das Auffrischen lief, hat es
 * die Datei womöglich neu geschrieben – dann wird sie wieder gelöscht, statt bis zu 24 h liegen zu bleiben.
 */
async function keepAlive(file: string): Promise<boolean> {
  if (quitting || !holds(file)) return false
  refreshing = file
  try {
    const mine = await refreshLock(file, lockOwner()).catch(() => false)
    if (mine && !holds(file)) { await releaseLock(file, lockOwner()).catch(() => {}); return false }
    return mine
  } finally { refreshing = null }
}
/**
 * Lebenszeichen nach dem Speichern: die eigene Sperre auffrischen. Fehlt sie (z. B. Netz war beim Öffnen weg) oder
 * ist sie nicht mehr unsere, neu anlegen – eine fremde bleibt dabei unangetastet. Gehört file nicht mehr zum offenen
 * Projekt (während des Schreibens wurde ein anderes geöffnet oder das Fenster geschlossen), geschieht nichts: sonst
 * nähme das die Sperre des inzwischen offenen Projekts weg und sperrte die geschlossene Datei neu.
 */
const touchLock = (file: string) => lockStep(async () => {
  if (quitting || !attachedFile || fileKey(attachedFile) !== fileKey(file)) return
  if (await keepAlive(file)) return
  if (!quitting && attachedFile && fileKey(attachedFile) === fileKey(file)) await takeLock(file)
})
// Etwa stündlich auffrischen: sonst gälte die Sperre eines lange offenen Projekts anderen Rechnern nach 24 h als liegengeblieben
setInterval(() => {
  if (lockedFile) void lockStep(async () => { if (lockedFile) await keepAlive(lockedFile) })
}, LOCK_REFRESH).unref()
app.on('before-quit', quitUnlock)
app.on('will-quit', quitUnlock)
process.on('exit', quitUnlock)

/** Die Oberfläche hat ein Projekt übernommen: mit bekanntem Pfad sperren, sonst (Import, neu, Demo) eigene Sperre freigeben */
ipcMain.handle('project:attach', async (_e, path: unknown) => {
  if (!knownProject(path)) { attachedFile = null; await unlockProject(); return null }
  attachedFile = path
  return lockProject(path)
})
ipcMain.handle('project:save', async (_e, path: unknown, content: string) => {
  if (!knownProject(path)) throw new Error('In diese Datei darf BoardLab nicht direkt schreiben – bitte „Speichern unter …" wählen.')
  // writeAtomic reiht mehrere Speichervorgänge derselben Datei hintereinander (schnelles Strg+S)
  await writeAtomic(path, '﻿' + String(content))
  // nicht abwarten: Das Speichern ist fertig, die Sperre ist nur ein Hinweis
  void touchLock(path).catch(() => {})
  return true
})
const lockTime = (l: LockInfo) => new Date(l.opened ?? l.since).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
ipcMain.handle('project:saveAs', async (_e, name: string, content: string) => {
  const r = await saveDialog({
    title: 'Projekt speichern unter', defaultPath: String(name),
    filters: [{ name: 'BoardLab-Projekt', extensions: ['boardlab'] }, { name: 'Alle Dateien', extensions: ['*'] }]
  })
  if (r.canceled || !r.filePath) return null
  // Das gewählte Ziel hat jemand anderes offen: nicht still überschreiben (der Dialog fragt nur, ob die Datei ersetzt werden soll)
  const other = await foreignLock(r.filePath, lockOwner()).catch(() => null)
  if (other) {
    const opts = {
      type: 'warning' as const, title: 'Datei ist anderswo geöffnet', buttons: ['Trotzdem überschreiben', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
      message: `„${basename(r.filePath)}" ist seit ${lockTime(other)} auf ${other.host}${other.user ? ` (${other.user})` : ''} geöffnet.`,
      detail: 'Wenn du jetzt dorthin speicherst, überschreibst du den Stand des anderen – und wer zuletzt speichert, gewinnt. Mit „Abbrechen" bleibt die Datei unberührt; wähle dann „Speichern unter …" mit einem anderen Namen.'
    }
    const box = await (mainWin ? dialog.showMessageBox(mainWin, opts) : dialog.showMessageBox(opts))
    if (box.response !== 0) return null
  }
  await writeAtomic(r.filePath, '﻿' + String(content))
  projectFiles.add(fileKey(r.filePath))
  // Gehört das Projekt inzwischen nicht mehr zu dieser Datei (in der Oberfläche gewechselt), ordnet sie mit attach neu zu
  attachedFile = r.filePath
  return { path: r.filePath, lock: await lockProject(r.filePath) }
})

// Online-Zwischenspeicher, Datenblätter, eigene Bauteile: bei der Grundbibliothek nicht in den Programmordner (Update ersetzt ihn)
const extCtx = { libDir: libraryDataDir(libraryDir, settingsFile), settingsFile }
const libraryInfo = () => ({ dir: libraryDir, found: hasLibrary(libraryDir), grund: isGrundbibliothek(libraryDir) })
ipcMain.handle('library:info', libraryInfo)
/** Bibliotheksordner auswählen; gilt sofort und wird in den Einstellungen gemerkt. */
ipcMain.handle('library:choose', async () => {
  const r = await openDialog({ title: 'Ordner der Bauteilbibliothek wählen (BoardLab-Bibliothek)', defaultPath: libraryDir, properties: ['openDirectory'] })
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
  const r = await saveDialog({ title: 'Speichern', defaultPath: name })
  if (r.canceled || !r.filePath) return false
  await writeAtomic(r.filePath, isDataUrl ? Buffer.from(content.split(',')[1], 'base64') : '﻿' + content)
  return true
})
// Bericht (eigenständige HTML-Seite) als PDF: in einem unsichtbaren Fenster ohne Skripte laden und drucken lassen
ipcMain.handle('file:pdf', async (_e, name: string, html: string) => {
  const r = await saveDialog({ title: 'Als PDF speichern', defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (r.canceled || !r.filePath) return false
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } })
  try {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    await writeAtomic(r.filePath, await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true }))
  } finally { w.destroy() }
  return true
})

// Automatische Sicherung: der letzte ungespeicherte Stand, damit nach Absturz oder versehentlichem Schließen nichts fehlt.
// Eigener Platz 'parked' für ein beiseitegelegtes Projekt (Tutorial) – siehe backupStore.ts
const backupDir = () => join(app.getPath('userData'), 'sicherung')
ipcMain.handle('backup:write', async (_e, name: string, text: string, slot?: string) => { await writeBackup(backupDir(), slotOf(slot), name, text) })
ipcMain.handle('backup:read', async (_e, slot?: string) => readBackup(backupDir(), slotOf(slot)))
ipcMain.handle('backup:clear', async (_e, slot?: string) => { await clearBackup(backupDir(), slotOf(slot)) })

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
