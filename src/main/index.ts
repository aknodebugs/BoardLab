import { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, safeStorage, session, shell } from 'electron'
import { writeAtomic } from './atomic'
import { guardWindow, type GuardEvents } from './absturz'
import { befores, clearBackup, dropBefore, dropSame, dropShelf, keepBefore, openPlace, readBefore, type Place, putAside, readBackup, readShelf, shelf, shelve, slotOf, watchShelf, writeBackup } from './backupStore'
import { Gemerkt } from './gemerkt'
import { appMenu } from './menu'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { datasheetFile, handleExt, type ExtCtx } from '../net/ext'
import { fileIn } from '../net/incoming'
import { readCapped } from '../net/safeFetch'
import { shareSwitch, useOfflineFile } from '../net/offline'
import { defaultSettingsFile, readSettings, updateSettings } from '../net/settings'
import { findLibraryPlace, isThere, libraryIndexOf } from './erreichbar'
import { keepFolder, startAt } from './lastFolder'
import { setupAssistant } from './assistant'
import { setupClaude } from './claudeIpc'
import { setupLiveView, type ProjectFiles } from './liveView'
import { liveFile } from '../net/liveView'
import { setupUpdater } from './update'
import { findGrundbibliothek, isGrundbibliothek, libraryDataDir } from '../net/grundbibliothek'
import { setAppLibraryDir } from '../mcp/session'
import { readBoardFile } from '../mcp/boardFile'
import { CloseGate } from './schliessen'
import { badPath } from '../mcp/files'
import { BOARD_EXTENSIONS } from '../core/importBoard'
import { FileStates, type Known } from './fileState'
import { writeShared } from '../net/heim'
import { LOCK_REFRESH, acquireLock, foreignLock, refreshLock, releaseLock, releaseLockSync, type LockInfo, type LockOwner } from './lock'
import { registerSource } from './quelle'
import { registerArduino } from './arduino'
import { registerSystemFiles } from './systemFiles'
import { fileContent, fileKey, knownMate, rememberMate } from './userFiles'
import { readNearModel } from './nearModels'

const here = dirname(fileURLToPath(import.meta.url))
const rendererDir = join(here, '../renderer')
// Die echte Anwendung (auch in der Entwicklung, Name „boardlab") nutzt %APPDATA%\BoardLab\settings.json – dort liest
// auch der MCP-Server. Abgeleitete Fassungen wie die Update-Testvariante bekommen eigene Einstellungen, damit sie nie
// den Bibliotheksordner oder die DigiKey-Zugangsdaten der echten Anwendung lesen oder überschreiben.
const settingsFile = /^boardlab$/i.test(app.getName()) ? defaultSettingsFile() : join(app.getPath('userData'), 'settings.json')
useOfflineFile(settingsFile); shareSwitch(settingsFile)
const rememberLibrary = (dir: string) => { try { updateSettings(settingsFile, s => { s.libraryDir = dir }) } catch { /* nur Komfort */ } }
/**
 * Bauteilbibliothek (KiCad-Footprints, -Symbole, -3D-Modelle, Suchindex). Reihenfolge: BOARDLAB_LIB, der in den
 * Einstellungen gemerkte Ordner, dann „BoardLab-Bibliothek" neben dem Projekt, neben dem Programm oder unter Dokumente.
 * Ein gefundener Ordner wird gemerkt – so findet ihn auch die installierte Anwendung, die an anderer Stelle liegt.
 * Gibt es nirgends eine volle Bibliothek, gilt die mitgelieferte Grundbibliothek (resources/grundbibliothek, nur die
 * Teile der Bausteine) – sie wird nie gemerkt, damit eine später eingerichtete volle Bibliothek sofort Vorrang hat.
 * Antwortet das Laufwerk des eingestellten Ordners nicht, startet BoardLab mit der mitgelieferten und wechselt, sobald er wieder da ist.
 */
async function findLibrary() {
  const { libraryDir: set } = readSettings(settingsFile), usual = [join(here, '../../..'), dirname(process.execPath), join(homedir(), 'Documents')].map(d => join(d, 'BoardLab-Bibliothek'))
  const p = await findLibraryPlace({ fixed: process.env.BOARDLAB_LIB && resolve(process.env.BOARDLAB_LIB), saved: typeof set === 'string' && set ? resolve(set) : '', usual, grund })
  if (p.remember) rememberLibrary(p.dir)
  libraryWaits = p.waiting ?? ''; useLibrary(p.dir); extCtx.libDir = libraryDataDir(p.dir, settingsFile)
}
// installiert: <Programm>/resources/grundbibliothek, in der Entwicklung: <Projekt>/resources/grundbibliothek (out/main → ../..)
const grund = findGrundbibliothek(join(here, '../..'))
/** Bis findLibrary fertig ist, gilt die mitgelieferte; das Fenster wartet darauf (höchstens ein paar Fristen von 1 s) */
let libraryDir = grund, libraryGrund = true
setAppLibraryDir(grund)
/** Eingestellter Ordner, dessen Laufwerk gerade nicht antwortet */
let libraryWaits = ''
/**
 * Der Assistent (MCP-Sitzung in src/assistant/live.ts, läuft hier im Hauptprozess) bestimmt seinen Ordner mit
 * libraryDir() aus src/mcp/session.ts. Ohne die Übergabe könnte er einen anderen Ordner nehmen als das Fenster: Die
 * Grundbibliothek liegt installiert unter process.resourcesPath, das session.ts nicht als Projektordner kennt, die
 * Update-Testvariante hat eine eigene Einstellungsdatei, und „Bibliotheksordner wählen" gilt sofort ohne Neustart.
 * Bewusst nicht über process.env.BOARDLAB_LIB: Das erbten der Installer und die nach dem Update neu gestartete Anwendung
 * (src/main/update.ts) – deren findLibrary nähme den alten Ordner dann als festen Vorrang und fände eine inzwischen
 * eingerichtete volle Bibliothek nicht.
 */
const useLibrary = (dir: string) => {
  libraryDir = dir; libraryGrund = isGrundbibliothek(dir); setAppLibraryDir(dir)
  // Der MCP-Server, den Claude startet, nimmt denselben Ordner; findet das Fenster nur die mitgelieferte, sucht er selbst.
  // Dazu der Ort des Programms: Als Erweiterung (.mcpb) läuft er nicht daraus und könnte es sonst nicht öffnen.
  if (/^boardlab$/i.test(app.getName())) writeShared({ libraryDir: libraryWaits || (libraryGrund ? undefined : dir), matingBoards: readSettings(settingsFile).matingBoards as string[] | undefined, ...(app.isPackaged ? { app: process.execPath } : {}) })
}

// Die Oberfläche läuft unter app://boardlab statt file:// – nur so dürfen Hintergrund-Threads
// weitere Dateien nachladen (z. B. den STEP-Leser als WebAssembly).
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])

const isBoardName = (p: string) => new RegExp(`\\.(${BOARD_EXTENSIONS.join('|')})$`, 'i').test(p)
const boardFilter: Electron.FileFilter = { name: 'Platinen (KiCad, Altium, EAGLE, Fusion, EasyEDA, PADS, P-CAD, BoardLab)', extensions: BOARD_EXTENSIONS }
/** Datei, die beim Start mitgegeben wurde (Doppelklick / „Öffnen mit" / Kommandozeile). */
const initialFile = process.argv.slice(1).find(a => isBoardName(a) && existsSync(a))

/** Entwicklungsserver: nur aus dem Quelltext heraus. Im installierten Programm bekäme sonst eine Umgebungsvariable eine fremde Seite ins Fenster */
const devUrl = app.isPackaged ? '' : process.env.ELECTRON_RENDERER_URL || ''
let mainWin: BrowserWindow | null = null, claudeGuard: GuardEvents | null = null
/** Schließen wartet auf die Oberfläche: laufendes Speichern, Frage nach Ungespeichertem (schliessen.ts, App.tsx) */
const gate = new CloseGate({
  send: () => mainWin?.webContents.send('app:close'),
  stuck: async () => {
    if (!mainWin || mainWin.isDestroyed()) return true
    return (await dialog.showMessageBox(mainWin, {
      type: 'warning', title: 'BoardLab', buttons: ['Weiter warten', 'Trotzdem schließen'], defaultId: 0, cancelId: 0, noLink: true, message: 'BoardLab antwortet gerade nicht.',
      detail: 'Vielleicht rechnet es nur lange. Schließt du trotzdem, fehlt vielleicht deine letzte Änderung. Was BoardLab bis dahin gesichert hat, bietet der nächste Start an.'
    })).response === 1
  },
  close: () => { if (mainWin && !mainWin.isDestroyed()) mainWin.close() },
  quit: () => app.quit()
})
app.on('before-quit', () => gate.quit())
ipcMain.on('app:ready', (_e, on: unknown) => gate.alive(on === true))
ipcMain.on('app:close-heard', () => gate.heard())
ipcMain.on('app:close-answer', (_e, yes: unknown) => gate.answer(yes === true))
function createWindow() {
  const win = mainWin = new BrowserWindow({
    width: 1680, height: 1020, minWidth: 1100, minHeight: 700,
    backgroundColor: '#0e1014', title: 'BoardLab', autoHideMenuBar: true,
    webPreferences: { preload: join(here, '../preload/index.cjs'), contextIsolation: true, sandbox: true }
  })
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  // Dieses Fenster zeigt nur die eigene Oberfläche: Eine andere Seite darin bekäme die Schnittstelle aus dem Preload
  win.webContents.on('will-navigate', e => { if (!e.url.startsWith(devUrl || 'app://boardlab/')) e.preventDefault() })
  guardWindow(win, (w, o) => dialog.showMessageBox(w, o), {
    // Nach einem Absturz ist im Fenster nichts mehr offen: Die Sperre der Projektdatei wird frei wie beim Schließen
    down: (why, dead) => { if (dead) { gate.alive(false); attachedFile = null; void unlockProject() } claudeGuard?.down(why, dead) },
    back: () => claudeGuard?.back()
  })
  win.on('close', e => { if (!gate.request()) e.preventDefault() })
  // Windows meldet sich ab oder fährt herunter (WM_QUERYENDSESSION). Aufhalten lässt sich das hier nicht, aber der Stand kommt noch auf die Platte
  if (process.platform === 'win32') win.hookWindowMessage(0x0011, () => win.webContents.send('app:secure'))
  win.on('closed', () => { if (mainWin === win) { mainWin = null; attachedFile = null; unlockProjectSync() } })
  if (devUrl) win.loadURL(devUrl)
  else win.loadURL('app://boardlab/index.html')
}

// Dialoge hängen am Hauptfenster (modal): Solange einer offen ist, lässt sich das Fenster nicht bedienen – sonst könnte
// z. B. während „Speichern unter …" ein anderes Projekt geöffnet werden.
const openDialog = async (given: Electron.OpenDialogOptions) => {
  const o = { ...given, defaultPath: await startAt(settingsFile, given.defaultPath) }
  const r = await (mainWin ? dialog.showOpenDialog(mainWin, o) : dialog.showOpenDialog(o))
  if (!r.canceled && !o.properties?.includes('openDirectory')) keepFolder(settingsFile, r.filePaths[0])
  return r
}
const saveDialog = async (given: Electron.SaveDialogOptions) => {
  const o = { ...given, defaultPath: await startAt(settingsFile, given.defaultPath) }
  const r = await (mainWin ? dialog.showSaveDialog(mainWin, o) : dialog.showSaveDialog(o))
  if (!r.canceled) keepFolder(settingsFile, r.filePath)
  return r
}

/** Stand der geöffneten Projektdateien auf der Platte – vor dem Speichern wird verglichen */
const fileStates = new FileStates()
/** Zum Öffnen lesen. Der gelesene Stand gilt erst, wenn das Projekt wirklich im Fenster steht (project:attach): Bricht der Nutzer ab, muss Strg+S eine fremde Fassung weiter erkennen */
const readBoard = async (path: string) => { const at = await fileStates.before(path), b = await readBoardFile(path); if (/\.boardlab$/i.test(path)) fileStates.offer(path, at && fileStates.known(at, b.bytes)); return b }

ipcMain.handle('board:open', async () => {
  const r = await openDialog({
    title: 'Platine öffnen',
    filters: [boardFilter, { name: 'Alle Dateien', extensions: ['*'] }],
    properties: ['openFile']
  })
  if (r.canceled || !r.filePaths[0]) return null
  const b = await readBoard(r.filePaths[0])
  rememberProject(b.path); openedBoards.add(fileKey(b.path))
  return b
})
/**
 * Platinen, die der Nutzer selbst geöffnet hat (Dialog, Startdatei, ins Fenster gezogen): Nur neben ihnen sucht BoardLab die
 * 3D-Modelle, auf die sie verweisen (nearModels.ts).
 */
const openedBoards = new Set<string>()
ipcMain.handle('board:model', (_e, board: unknown, rel: unknown) => typeof board === 'string' && openedBoards.has(fileKey(board)) ? readNearModel(board, rel) : null)
/** Der Pfad kommt aus dem Preload zu einer Datei, die der Nutzer wirklich hineingezogen hat – die Oberfläche kann keinen nennen. */
ipcMain.handle('board:dropped', (_e, path: unknown) => {
  if (typeof path !== 'string' || !isBoardName(path) || !existsSync(path)) return null
  openedBoards.add(fileKey(path))
  return path
})
/** Hineingezogene Platine lesen wie aus dem Dialog, also samt den Dateien daneben; nur Pfade, die board:dropped angenommen hat */
ipcMain.handle('board:readDropped', async (_e, path: unknown) => typeof path === 'string' && openedBoards.has(fileKey(path)) && isBoardName(path) ? readBoard(path) : null)
// Gegenplatine für die Steckverbinder-Prüfung: nur lesen, kein Projektwechsel; per Pfad nur, was hier schon gewählt wurde
ipcMain.handle('board:pick', async () => {
  const r = await openDialog({
    title: 'Gegenplatine wählen',
    filters: [boardFilter],
    properties: ['openFile']
  })
  if (r.canceled || !r.filePaths[0]) return null
  try { const s = rememberMate(settingsFile, r.filePaths[0]); if (/^boardlab$/i.test(app.getName())) writeShared({ matingBoards: s.matingBoards as string[] }) } catch { /* dann beim nächsten Öffnen neu wählen */ }
  return readBoardFile(r.filePaths[0])
})
ipcMain.handle('board:read', async (_e, path: unknown) => knownMate(settingsFile, path) && existsSync(path) ? readBoardFile(path) : null)
registerArduino()
registerSystemFiles({ openDialog, saveDialog, settingsFile, isBoardName, opened: p => openedBoards.has(fileKey(p)) || knownProject(p) })
registerSource({ openDialog, settingsFile, here, open: async p => { const b = await readBoard(p); openedBoards.add(fileKey(p)); return b }, opened: p => openedBoards.has(fileKey(p)) })
ipcMain.handle('board:again', async (_e, path: unknown) => typeof path === 'string' && openedBoards.has(fileKey(path)) && await fileStates.stale(path) ? readBoard(path) : null)
ipcMain.handle('board:initial', async () => {
  if (!initialFile) return null
  const b = await readBoard(initialFile)
  rememberProject(b.path); openedBoards.add(fileKey(b.path))
  return b
})

// Was sich die Oberfläche merkt, liegt für alle Fenster gemeinsam in Dateien (gemerkt.ts)
const gemerkt = new Gemerkt(join(app.getPath('userData'), 'gemerkt'))
ipcMain.on('gemerkt:all', e => { e.returnValue = gemerkt.all() })
ipcMain.on('gemerkt:one', (e, key: unknown) => { e.returnValue = gemerkt.one(key) })
ipcMain.on('gemerkt:set', (_e, key: unknown, value: unknown) => gemerkt.set(key, value))
app.on('will-quit', () => gemerkt.flush()); process.on('exit', () => gemerkt.flush())

// ---------- Projektdatei: direkt speichern (Strg+S) und Sperre auf dem Netzlaufwerk ----------
/**
 * Positivliste: Ohne Dialog schreibt BoardLab nur in Projektdateien, die der Hauptprozess selbst kennt – aus dem
 * Öffnen-Dialog, der Startdatei oder dem Speichern-Dialog. Ein beliebiger Pfad aus der Oberfläche wird abgelehnt.
 */
const projectFiles = new Set<string>()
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
/** Projektdateien, in die gerade geschrieben wird */
const writing = new Map<string, number>()
/** zählt jedes Mal hoch, wenn im Fenster ein anderes Projekt oder eine andere Datei steht */
let attachments = 0
async function writeProject(path: string, text: string) {
  const k = fileKey(path), at = attachments; writing.set(k, (writing.get(k) ?? 0) + 1)
  try { await writeAtomic(path, text) } finally { const n = writing.get(k)! - 1; if (n) writing.set(k, n); else writing.delete(k) }
  // Kam das Schreiben erst zurück, als schon etwas anderes offen war (vielleicht dieselbe Datei mit dem alten Inhalt), kennt das Fenster den neuen Stand nicht
  if (at === attachments) await fileStates.wrote(path, text)
}
/** Solange ein Fenster vor dem Nutzer steht, gilt das Speichern in der Oberfläche nicht als hängend */
const asks = async <T>(p: Promise<T>): Promise<T> => {
  const tell = (on: boolean) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('project:asks', on) }
  tell(true); try { return await p } finally { tell(false) }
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
  // Kommt gerade ein Schreiben in die Datei nicht zurück, hinge hier das ganze Programm mit: Die Sperre bleibt liegen und veraltet
  const files = [lockedFile, pendingLock, refreshing].filter(f => !f || !writing.has(fileKey(f)))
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
app.on('will-quit', quitUnlock)
process.on('exit', quitUnlock)

/** Die Oberfläche hat ein Projekt übernommen: mit bekanntem Pfad sperren, sonst (Import, neu, Demo) eigene Sperre freigeben */
ipcMain.handle('project:stamp', (_e, path: unknown) => knownProject(path) ? fileStates.at(path) : null)
ipcMain.handle('project:attach', async (_e, path: unknown, back?: unknown, opened?: unknown) => {
  attachments++; overLock.clear()
  // eben geöffnet und ins Fenster übernommen (readBoard, claudeFiles.offer); nicht bei Strg+Z oder „Speichern unter …"
  if (opened === true && typeof path === 'string' && fileStates.commit(path)) rememberProject(path)
  // Strg+Z über einen Projektwechsel: Es zählt, was dieses Projekt von der Datei kannte, nicht eine inzwischen geöffnete andere Fassung
  const k = back as Known | null | undefined
  if (k && knownProject(path) && typeof k.mtime === 'number' && typeof k.size === 'number' && typeof k.hash === 'string') fileStates.back(path, { mtime: k.mtime, size: k.size, hash: k.hash })
  if (!knownProject(path)) { attachedFile = null; await unlockProject(); return null }
  attachedFile = path
  return lockProject(path)
})
/** Dateien, deren fremde Fassung schon aufgehoben ist (nur einmal je geöffnetem Projekt, sonst verdrängte jedes Strg+S eine der zehn Fassungen) */
const overLock = new Set<string>()
async function keepOther(path: string, text: string) {
  try { if (await keepBefore(backupDir(), path, text) && mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('backup:changed') } catch (e) { console.error('Fremde Fassung aufheben:', e); throw new Error('Die andere Fassung der Datei ließ sich nicht aufheben, darum ist nichts überschrieben. Bitte „Speichern unter …" mit einem anderen Namen nehmen.') }
}
ipcMain.handle('project:save', async (_e, path: unknown, content: string) => {
  if (!knownProject(path)) throw new Error('In diese Datei darf BoardLab nicht direkt schreiben – bitte „Speichern unter …" wählen.')
  const when = await fileStates.changed(path)
  if (when) {
    const opts = {
      type: 'warning' as const, title: 'Datei wurde inzwischen geändert', buttons: ['Als Kopie speichern …', 'Neu laden', 'Überschreiben', 'Abbrechen'], defaultId: 0, cancelId: 3, noLink: true,
      message: `„${basename(path)}" wurde um ${when.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} von einem anderen Programm gespeichert, zum Beispiel von einer verbundenen KI.`,
      detail: 'Dieses Fenster kennt den neuen Stand der Datei nicht.\n\n„Als Kopie speichern" behält beide Stände. „Neu laden" zeigt den Stand der Datei; deine nicht gespeicherten Änderungen hier kommen in die Ablage. „Überschreiben" ersetzt die Datei; was das andere Programm gespeichert hat, liegt danach unter „Ablage" oben neben „Öffnen".'
    }
    const box = await asks(mainWin ? dialog.showMessageBox(mainWin, opts) : dialog.showMessageBox(opts))
    if (box.response === 0) return { copy: true }
    if (box.response === 1) return { reload: await readBoard(path) }
    if (box.response !== 2) return false
  }
  // Der Nutzer überschreibt bewusst, was ein anderer gespeichert hat, oder speichert trotz dessen Sperre: Dessen Fassung bleibt aufgehoben
  const over = !!when || !overLock.has(fileKey(path)) && !!await foreignLock(path, lockOwner()).catch(() => null)
  if (over) { await keepOther(path, '\ufeff' + String(content)); overLock.add(fileKey(path)) }
  // writeAtomic reiht mehrere Speichervorgänge derselben Datei hintereinander (schnelles Strg+S)
  const text = '\ufeff' + String(content)
  await writeProject(path, text)
  // nicht abwarten: Das Speichern ist fertig, die Sperre ist nur ein Hinweis
  void touchLock(path).catch(() => {})
  return true
})
/**
 * Projektdateien, wenn Claude im Fenster mitarbeitet (liveView.ts). Der Pfad kommt vom MCP-Server, der ihn gegen die freigegebenen
 * Ordner geprüft hat; hier noch einmal nur Projektdateien mit vollem Pfad. Ohne Rückfragefenster: Steht etwas im Weg, entscheidet der Nutzer mit Strg+S.
 */
const boardlabFile = (p: string) => isAbsolute(p) && !badPath(p) && !/^[\\/]{2}/.test(p) && /\.boardlab$/i.test(p)
const claudeFiles: ProjectFiles = {
  offer: async (path, stamp) => {
    if (!boardlabFile(path) || !await fileStates.before(path)) return ''
    fileStates.offer(path, stamp)
    return await fileStates.differs(path, stamp) ? 'neuer' : 'ok'
  },
  withdraw: path => fileStates.withdraw(path),
  stamp: path => fileStates.at(path),
  near: path => { if (!isBoardName(path) || !isAbsolute(path) || badPath(path) || /^[\\/]{2}/.test(path) || !existsSync(path)) return false; openedBoards.add(fileKey(path)); return true },
  save: async (path, text, had) => {
    if (!knownProject(path) && !boardlabFile(path)) return { why: 'Dieser Ort ist nicht erlaubt.' }
    const other = await foreignLock(path, lockOwner()).catch(() => null)
    if (other) return { why: `Die Datei ist seit ${lockTime(other)} auf ${other.host} geöffnet. Der Nutzer kann im Fenster mit Strg+S selbst entscheiden, oder einen anderen Namen nehmen.` }
    if (await fileStates.changed(path)) return { why: 'Die Datei wurde inzwischen von einem anderen Programm geändert. Der Nutzer soll im BoardLab-Fenster Strg+S drücken und dort entscheiden.' }
    const data = '\ufeff' + text
    let before = false
    if (!had) try { before = await keepBefore(backupDir(), path, data) } catch (e) { console.error('Fassung davor sichern:', e); return { why: 'Die bisherige Fassung der Datei ließ sich nicht sichern, darum ist sie nicht überschrieben. Der Nutzer kann mit Strg+S selbst speichern.', lost: true } }
    await writeAtomic(path, data); await fileStates.wrote(path, data); rememberProject(path)
    if (attachedFile && fileKey(attachedFile) === fileKey(path)) void touchLock(path).catch(() => {})
    return { before }
  }
}
const lockTime = (l: LockInfo) => new Date(l.opened ?? l.since).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })
ipcMain.handle('project:saveAs', async (_e, name: string, content: string) => {
  const r = await asks(saveDialog({
    title: 'Projekt speichern unter', defaultPath: String(name),
    filters: [{ name: 'BoardLab-Projekt', extensions: ['boardlab'] }, { name: 'Alle Dateien', extensions: ['*'] }]
  }))
  if (r.canceled || !r.filePath) return null
  // Das gewählte Ziel hat jemand anderes offen: nicht still überschreiben (der Dialog fragt nur, ob die Datei ersetzt werden soll)
  const other = await foreignLock(r.filePath, lockOwner()).catch(() => null)
  if (other) {
    const opts = {
      type: 'warning' as const, title: 'Datei ist anderswo geöffnet', buttons: ['Trotzdem überschreiben', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
      message: `„${basename(r.filePath)}" ist seit ${lockTime(other)} auf ${other.host}${other.user ? ` (${other.user})` : ''} geöffnet.`,
      detail: 'Wenn du jetzt dorthin speicherst, überschreibst du den Stand des anderen – und wer zuletzt speichert, gewinnt. Seine letzte Fassung hebt BoardLab in der Ablage auf. Mit „Abbrechen" bleibt die Datei unberührt; wähle dann „Speichern unter …" mit einem anderen Namen.'
    }
    const box = await asks(mainWin ? dialog.showMessageBox(mainWin, opts) : dialog.showMessageBox(opts))
    if (box.response !== 0) return null
  }
  const text = '\ufeff' + String(content)
  if (other) await keepOther(r.filePath, text)
  await writeProject(r.filePath, text)
  projectFiles.add(fileKey(r.filePath))
  // Gehört das Projekt inzwischen nicht mehr zu dieser Datei (in der Oberfläche gewechselt), ordnet sie mit attach neu zu
  attachedFile = r.filePath
  return { path: r.filePath, lock: await lockProject(r.filePath) }
})

// Online-Zwischenspeicher, Datenblätter, eigene Bauteile: bei der Grundbibliothek nicht in den Programmordner (Update ersetzt ihn)
const extCtx: ExtCtx = {
  libDir: libraryDataDir(libraryDir, settingsFile), settingsFile,
  // erst nach dem Start verfügbar, darum bei jeder Anfrage neu
  get safe() {
    return safeStorage.isEncryptionAvailable() ? { seal: (t: string) => safeStorage.encryptString(t).toString('base64'), open: (t: string) => safeStorage.decryptString(Buffer.from(t, 'base64')) } : undefined
  },
  // Den Pfad schickt die Oberfläche – starten darf BoardLab das Programm erst nach dieser Rückfrage
  confirmProgram: async path => {
    const opts = {
      type: 'question' as const, title: 'Autorouter eintragen', buttons: ['Verwenden', 'Abbrechen'], defaultId: 1, cancelId: 1, noLink: true,
      message: 'Dieses Programm als Autorouter verwenden?', detail: `${path}\n\nBoardLab startet es bei jedem Autorouting mit Freerouting. Nur bestätigen, wenn du es selbst heruntergeladen und ausgewählt hast.`
    }
    return (await (mainWin ? dialog.showMessageBox(mainWin, opts) : dialog.showMessageBox(opts))).response === 0
  }
}
const libraryInfo = async () => ({ dir: libraryDir, found: await isThere(libraryIndexOf(libraryDir)) === true, grund: libraryGrund, ...(libraryWaits ? { waits: libraryWaits } : {}) })
const libraryReady = findLibrary().catch(e => console.error('Bibliothek suchen:', e))
// Der eingestellte Ordner antwortete beim Start nicht: nachsehen, bis das Laufwerk wieder da ist, und dann wechseln
setInterval(() => {
  const dir = libraryWaits; if (!dir) return
  void isThere(libraryIndexOf(dir)).then(yes => {
    if (!yes || libraryWaits !== dir) return
    libraryWaits = ''; useLibrary(dir); extCtx.libDir = libraryDataDir(dir, settingsFile)
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('library:changed')
  })
}, 20_000).unref()
ipcMain.handle('library:info', libraryInfo)
/** Bibliotheksordner auswählen; gilt sofort und wird in den Einstellungen gemerkt. */
ipcMain.handle('library:choose', async () => {
  const r = await openDialog({ title: 'Ordner der Bauteilbibliothek wählen (BoardLab-Bibliothek)', defaultPath: libraryDir, properties: ['openDirectory'] })
  if (r.canceled || !r.filePaths[0]) return null
  const dir = resolve(r.filePaths[0])
  if (!await isThere(libraryIndexOf(dir), 10_000)) return { dir, found: false }
  libraryWaits = ''; useLibrary(dir); extCtx.libDir = libraryDataDir(dir, settingsFile)
  if (!libraryGrund) rememberLibrary(dir)
  return libraryInfo()
})
/** Datenblatt einmal laden, lokal ablegen und mit dem PDF-Programm öffnen. */
ipcMain.handle('datasheet:open', async (_e, code: string) => {
  try { const err = await shell.openPath(await datasheetFile(extCtx, String(code))); return err || '' } catch (e) { return (e as Error).message }
})

ipcMain.handle('file:save', async (_e, name: string, content: string, isDataUrl: boolean) => {
  const r = await saveDialog({ title: 'Speichern', defaultPath: String(name) })
  if (r.canceled || !r.filePath) return false
  await writeAtomic(r.filePath, fileContent(extname(r.filePath) ? r.filePath : String(name), String(content), !!isDataUrl))
  // der gewählte Ort, damit die Rückmeldung ihn nennen kann
  return r.filePath
})
/**
 * KiCad-Platine und Projektdatei zusammen speichern: ein Dialog, derselbe Ordner und Name – nur dann liest KiCad die
 * Entwurfsregeln mit. Eine vorhandene Projektdatei nennt der Dialog nicht, darum die eigene Frage. null = abgebrochen.
 */
ipcMain.handle('file:saveKicad', async (_e, name: unknown, pcb: unknown, project: unknown) => {
  const r = await saveDialog({ title: 'Als KiCad-Platine speichern', defaultPath: String(name).replace(/\.kicad_pcb$/i, '') + '.kicad_pcb', filters: [{ name: 'KiCad-Platine', extensions: ['kicad_pcb'] }] })
  if (r.canceled || !r.filePath) return null
  const file = /\.kicad_pcb$/i.test(r.filePath) ? r.filePath : r.filePath + '.kicad_pcb', pro = file.replace(/\.kicad_pcb$/i, '.kicad_pro')
  if (file !== r.filePath && existsSync(file)) throw new Error(`„${basename(file)}" gibt es dort schon. Bitte die Datei im Dialog auswählen oder einen anderen Namen nehmen.`)
  let both = true
  if (existsSync(pro)) {
    const q: Electron.MessageBoxOptions = {
      type: 'question', title: 'BoardLab', buttons: ['Projektdatei ersetzen', 'Nur die Platine speichern', 'Abbrechen'], defaultId: 1, cancelId: 2, noLink: true,
      message: `„${basename(pro)}" gibt es in diesem Ordner schon.`,
      detail: 'Darin stehen Entwurfsregeln und Netzklassen, aber auch eigene Einstellungen aus KiCad (z. B. Bibliotheken des Projekts). Beim Ersetzen gehen diese verloren.'
    }
    const a = (mainWin ? await dialog.showMessageBox(mainWin, q) : await dialog.showMessageBox(q)).response
    if (a === 2) return null
    both = a === 0
  }
  await writeAtomic(file, String(pcb))
  if (both) await writeAtomic(pro, String(project))
  return { name: basename(file), project: both }
})
// Bericht (eigenständige HTML-Seite) als PDF: in einem unsichtbaren Fenster ohne Skripte und ohne Netz (Bilder, Stile und
// Schriften von außen verrieten sonst, dass und wo der Bericht gedruckt wird) laden und drucken lassen
/** Seiten, die gerade gedruckt werden: Nur sie darf das unsichtbare Fenster laden */
const pdfPages = new Set<string>()
ipcMain.handle('file:pdf', async (_e, name: string, html: string) => {
  const r = await saveDialog({ title: 'Als PDF speichern', defaultPath: name, filters: [{ name: 'PDF', extensions: ['pdf'] }] })
  if (r.canceled || !r.filePath) return false
  const offline = session.fromPartition('boardlab-pdf'); lockDown(offline, () => false)
  // Über eine Datei statt einer data:-Adresse: Ab rund 2 MB lädt Chromium die nicht mehr
  const dir = await mkdtemp(join(tmpdir(), 'boardlab-pdf-')), page = join(dir, 'bericht.html'), url = pathToFileURL(page).href
  pdfPages.add(url); offline.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith('data:') && !pdfPages.has(d.url) }))
  const w = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, session: offline } })
  try {
    await writeFile(page, '\ufeff' + String(html))
    await w.loadURL(url)
    await writeAtomic(r.filePath, await w.webContents.printToPDF({ pageSize: 'A4', preferCSSPageSize: true, printBackground: true }))
  } catch (e) { throw new Error('Das PDF ließ sich nicht erzeugen: ' + (e as Error).message.slice(0, 200)) } finally { w.destroy(); pdfPages.delete(url); await rm(dir, { recursive: true, force: true }).catch(() => undefined) }
  return true
})

// Automatische Sicherung: der letzte ungespeicherte Stand, damit nach Absturz oder versehentlichem Schließen nichts fehlt.
// Eigener Platz 'parked' für ein beiseitegelegtes Projekt (Tutorial) – siehe backupStore.ts
const backupDir = () => join(app.getPath('userData'), 'sicherung')
// Jeder Prozess hat seinen eigenen Platz: Ein zweites BoardLab-Fenster überschreibt die Sicherung des ersten nicht
let place: Promise<Place> | null = null, placed: Place | null = null
const myPlace = () => place ??= openPlace(backupDir()).then(p => placed = p)
const slotAt = async () => { const p = await myPlace(); await p.check(); return p.at }
app.on('will-quit', () => placed?.closeSync())
ipcMain.handle('backup:write', async (_e, name: string, text: string, slot?: string) => { await writeBackup(backupDir(), slotOf(slot), name, text, await slotAt()) })
ipcMain.handle('backup:read', async (_e, slot?: string) => { const b = await readBackup(backupDir(), slotOf(slot), (await myPlace()).at); if (b) await dropSame(backupDir(), b.text).catch(() => undefined); return b })
ipcMain.handle('backup:dropSame', async (_e, text: unknown) => { await dropSame(backupDir(), String(text)) })
ipcMain.handle('backup:clear', async (_e, slot?: string) => { await clearBackup(backupDir(), slotOf(slot), await slotAt()) })

// Ablage: beiseitegelegte Projekte, die niemand von selbst überschreibt (Claude hat ein anderes an ihre Stelle gesetzt)
ipcMain.handle('backup:shelf', async () => { await myPlace(); return shelf(backupDir()) })
ipcMain.handle('backup:shelve', async (_e, name: string, text: string, claude?: boolean, left?: boolean) => shelve(backupDir(), String(name), String(text), claude === true, left === true))
ipcMain.handle('backup:putAside', async () => { await putAside(backupDir(), await slotAt()) })
ipcMain.handle('backup:fromShelf', async (_e, id: unknown) => readShelf(backupDir(), String(id)))
ipcMain.handle('backup:befores', async () => befores(backupDir()))
ipcMain.handle('backup:fromBefore', async (_e, id: unknown) => readBefore(backupDir(), String(id)))
ipcMain.handle('backup:dropBefore', async (_e, id: unknown) => { await dropBefore(backupDir(), String(id)) })
ipcMain.handle('backup:dropShelf', async (_e, id: unknown) => { await dropShelf(backupDir(), String(id)) })

/** Kamera, Mikrofon, Standort und alles andere: nie. Die Knöpfe „Kopieren" schreiben in die Zwischenablage, mehr braucht die Oberfläche nicht */
const allowed = (permission: string) => permission === 'clipboard-sanitized-write'
const lockDown = (s: Electron.Session, may: (permission: string) => boolean) => { s.setPermissionRequestHandler((_w, p, done) => done(may(p))); s.setPermissionCheckHandler((_w, p) => may(p)) }

app.whenReady().then(async () => {
  lockDown(session.defaultSession, allowed)
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenu(!!devUrl)))
  protocol.handle('app', async req => {
    const { pathname, search } = new URL(req.url)
    if (pathname.startsWith('/ext/')) {
      let body = ''
      // dieselbe Grenze wie im Entwicklungsserver (libPlugin.ts)
      if (req.method === 'POST') try { body = new TextDecoder().decode(await readCapped(req, 64e6, 'Die Anfrage')) } catch (e) { return Response.json({ error: (e as Error).message }, { status: (e as { status?: number }).status ?? 400 }) }
      const r = await handleExt(req.method, pathname.slice(4) + search, body, extCtx)
      return new Response(r.body as BodyInit, { status: r.status, headers: { 'Content-Type': r.type } })
    }
    const file = pathname.startsWith('/lib/') ? fileIn(libraryDir, pathname.slice(4)) : fileIn(rendererDir, pathname)
    return file ? net.fetch(pathToFileURL(file).toString()) : new Response('Nicht gefunden', { status: 404 })
  })
  setupAssistant(() => mainWin, () => readSettings(settingsFile))
  try { setupClaude(() => mainWin, () => readSettings(settingsFile)) } catch (e) { console.error('KI-Einrichtung:', e) }
  // Live zusehen bei Claude: nur die echte Anwendung meldet sich an (oder ein Test mit eigener Datei)
  const claude = setupLiveView(() => mainWin, /^boardlab$/i.test(app.getName()) || process.env.BOARDLAB_LIVE_FILE ? liveFile() : '', claudeFiles)
  claudeGuard = claude
  // Die Ablage gehört allen Fenstern: Was ein anderes hineinlegt, zurückholt oder verwirft, soll auch hier stimmen
  watchShelf(backupDir(), () => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('backup:changed') })
  // Ein Fehler in der Update-Einrichtung darf nie das Fenster verhindern
  // Die mitgelieferte Grundbibliothek liegt absichtlich im Programmordner und kommt mit jedem Update neu – sie darf die
  // Warnung „Bibliothek liegt im Programmordner" nicht auslösen, darum bekommt die Update-Prüfung dann keinen Ordner.
  try { setupUpdater(() => mainWin, () => libraryGrund ? '' : libraryDir, claude.busy, () => gate.release()) } catch (e) { console.error('Update-Einrichtung:', e) }
  await libraryReady
  createWindow()
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
