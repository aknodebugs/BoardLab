// Update-Funktion im Hauptprozess: beim Start auf GitHub nach einer neueren Version suchen, auf Wunsch laden, prüfen,
// offene Arbeit sichern und den Installer still starten. Die Oberfläche (updateDialog.tsx) zeigt nur an und fragt.
//
// Ablauf eines Updates (Schritte, wie sie die Oberfläche zeigt):
//   1. download – Installer von GitHub laden (mit Fortschritt; ein abgebrochener Download wird fortgesetzt)
//   2. verify   – Größe und SHA-512 gegen die Prüfdatei des Releases
//   3. save     – ungespeicherte Änderungen in die automatische Sicherung schreiben (nach dem Neustart wiederherstellbar)
//   4. install  – Installer still starten, BoardLab beenden; der Installer startet BoardLab danach wieder
//
// Zugang: Standard ist das öffentliche BoardLab-Releases, ohne Schlüssel, außer einer ist in BoardLab eingetragen (verschlüsselt mit safeStorage) oder
// als BOARDLAB_GITHUB_TOKEN gesetzt. Für ein anderes Repository (BOARDLAB_UPDATE_REPO) gelten auch GH_TOKEN/GITHUB_TOKEN und die GitHub-Kommandozeile (gh auth token). Er bleibt im
// Hauptprozess und geht nur an api.github.com – nie an die Oberfläche und nie an den Dateispeicher.
//
// Zum Testen: BOARDLAB_UPDATE_API / BOARDLAB_UPDATE_REPO (anderer Server), BOARDLAB_UPDATE_CURRENT (so tun, als wäre
// eine ältere Version installiert), BOARDLAB_UPDATE_DRYRUN=1 (alles außer dem Installer-Start), BOARDLAB_UPDATE_DIR.
import { app, ipcMain, safeStorage, type BrowserWindow } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { assertOnline, OFFLINE_TEXT, offlineNow, whileOnline } from '../net/offline'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { alive, maintenanceFile, readJson as readShared, replaceFile } from '../net/heim'
import { claudeServers, onPath, otherWindows } from '../net/programs'
import { BRIDGE, PROCESS_MARK } from './claudeConnect'
import {
  uncheckedToken,
  DEFAULT_API, DEFAULT_REPO, UpdateError, candidates, compareVersions, INCOMPLETE_FILE, incompleteVersion, downloadSetup, dropSetups, fetchManifest, githubSha256, installerProblem, listReleases, pickUpdate, toOffer, tokenNames, verifySetup, withOpenAccess,
  type Candidate, type Feed, type Manifest
} from '../update/core'
import type { UpdateAuth, UpdateNote, UpdateSettings, UpdateStatus, UpdateStep, UpdateStepId, UpdateStepState } from '../update/types'

interface Stored { auto?: boolean; prerelease?: boolean; skip?: string; /** safeStorage, base64 */ token?: string; lastCheck?: number }
interface Pending {
  from: string; to: string; file: string; time: number; notes: UpdateNote[]; silent: boolean
  /** geprüfte Prüfsumme der Datei – ohne sie wird sie nicht noch einmal gestartet */ sha512?: string
  /** vor dem Neustart wurde Ungespeichertes gesichert */ saved?: boolean
  /** Programm, das das Update angestoßen hat – nur dieses wertet den Merker aus (nicht z. B. eine Entwicklungsfassung) */ exe?: string
  /** Installation wurde beim Beenden ausgelassen – warum (der nächste Start sagt es) */ reason?: string
}

const env = process.env
const dryRun = env.BOARDLAB_UPDATE_DRYRUN === '1'
const current = () => env.BOARDLAB_UPDATE_CURRENT || app.getVersion()
const dataDir = () => app.getPath('userData')
const storeFile = () => join(dataDir(), 'update.json')
const pendingFile = () => join(dataDir(), 'update-pending.json')
const downloadDir = () => env.BOARDLAB_UPDATE_DIR || join(dataDir(), 'updates')
/**
 * Installer starten geht nur in der installierten Windows-Anwendung – erkennbar am Deinstallationsprogramm daneben.
 * Eine ausgepackte Testfassung (release/win-unpacked) installierte sonst in den registrierten Ordner und prüfte dabei
 * den falschen Ordner auf Bibliothek und weitere Fenster.
 */
let installedCopy: boolean | undefined
const canInstall = () => !dryRun && app.isPackaged && process.platform === 'win32' &&
  (installedCopy ??= existsSync(join(dirname(process.execPath), `Uninstall ${basename(process.execPath)}`)))

function readJson<T>(file: string): T | null { try { return JSON.parse(readFileSync(file, 'utf8')) as T } catch { return null } }
function writeJson(file: string, data: unknown) {
  mkdirSync(dataDir(), { recursive: true })
  writeFileSync(file + '.tmp', JSON.stringify(data, null, 2)); renameSync(file + '.tmp', file)
}
const stored = (): Stored => readJson<Stored>(storeFile()) ?? {}
const store = (patch: Partial<Stored>) => { const s = { ...stored(), ...patch }; for (const k of Object.keys(s) as (keyof Stored)[]) if (s[k] === undefined) delete s[k]; writeJson(storeFile(), s) }
const settingsOf = (s = stored()): UpdateSettings => ({ auto: s.auto !== false, prerelease: !!s.prerelease, hasToken: !!s.token })

// ---------------------------------------------------------------- Zugang

/** So sieht ein GitHub-Zugangsschlüssel aus (ghp_…, github_pat_…, gho_…). Alles andere wird nie verschickt. */
export const TOKEN_RE = /^[A-Za-z0-9_]{20,255}$/
/** gh.exe nur über absolute Pfade suchen – nie im aktuellen Ordner (dort könnte eine fremde gh.exe neben einem Projekt liegen) */
function findGh(): string {
  if (process.platform !== 'win32') return onPath(['gh'])
  const own = join(env.ProgramFiles ?? 'C:\\Program Files', 'GitHub CLI', 'gh.exe')
  return existsSync(own) ? own : onPath(['gh.exe'])
}
/** gh auth token – nur wenn die GitHub-Kommandozeile installiert und angemeldet ist */
const ghToken = () => new Promise<string>(res => {
  const exe = findGh()
  if (!exe) return res('')
  const cwd = env.SystemRoot || (process.platform === 'win32' ? 'C:\\Windows' : '/')
  try { execFile(exe, ['auth', 'token', '--hostname', 'github.com'], { timeout: 5000, windowsHide: true, cwd }, (err, out) => res(err ? '' : String(out).trim())) } catch { res('') }
})
async function resolveToken(): Promise<{ token?: string; auth: UpdateAuth }> {
  const s = stored()
  if (s.token && safeStorage.isEncryptionAvailable()) {
    try { const t = safeStorage.decryptString(Buffer.from(s.token, 'base64')); if (TOKEN_RE.test(t)) return { token: t, auth: 'settings' } } catch { /* anderes Benutzerkonto o. Ä. – weiter */ }
  }
  const names = tokenNames(env.BOARDLAB_UPDATE_REPO || DEFAULT_REPO, !!env.BOARDLAB_UPDATE_API)
  for (const k of names) {
    const e = env[k]?.trim()
    if (!e) continue
    if (TOKEN_RE.test(e)) return { token: e, auth: 'env' }
    log(`${k} sieht nicht wie ein GitHub-Zugangsschlüssel aus und wird ignoriert.`, 'warn')
  }
  if (names.length < 2) return { auth: 'none' }
  const g = await ghToken()
  return TOKEN_RE.test(g) ? { token: g, auth: 'gh' } : { auth: 'none' }
}
const feedWith = (token?: string): Feed => ({
  fetch: async (u, i) => { assertOnline(); return fetch(u, i) }, // Nodes fetch: liefert bei redirect: 'manual' die echte Weiterleitung (Ziel prüfen, Schlüssel nicht mitschicken)
  api: env.BOARDLAB_UPDATE_API || DEFAULT_API,
  repo: env.BOARDLAB_UPDATE_REPO || DEFAULT_REPO,
  token, userAgent: `BoardLab/${current()} (Windows; Update)`, timeoutMs: 15000
})

// ---------------------------------------------------------------- Zustand

const STEP_IDS: UpdateStepId[] = ['download', 'verify', 'save', 'install']
let status: UpdateStatus = { current: '', phase: 'idle', log: [], canInstall: false, auth: 'none' }
let win: () => BrowserWindow | null = () => null
let libraryDir: () => string = () => ''
let cand: Candidate | null = null
/** Geladener und geprüfter Installer */
let ready: { file: string; sha512: string } | null = null
/** Installer eines Updates, das beim letzten Mal nicht geklappt hat */
let failedSetup: Pending | null = null
let abort: AbortController | null = null
let launched = false
let checking: Promise<UpdateStatus> | null = null

function send() { const w = win(); if (w && !w.isDestroyed()) w.webContents.send('update:changed', status) }
function set(patch: Partial<UpdateStatus>) { status = { ...status, ...patch }; send() }
function log(text: string, level?: 'ok' | 'warn' | 'error') {
  status = { ...status, log: [...status.log, { time: Date.now(), text, ...(level ? { level } : {}) }].slice(-120) }
  logFile(`${level ?? 'info'}  ${text}`)
  send()
}
/** Protokoll auch in userData/update.log – so lässt sich ein Update nachvollziehen, das über einen Neustart geht */
const logPath = () => join(dataDir(), 'update.log')
function logFile(line: string) {
  try { mkdirSync(dataDir(), { recursive: true }); appendFileSync(logPath(), `${new Date().toISOString()}  [${process.pid}]  ${line}\n`) } catch { /* nur Protokoll */ }
}
function trimLogFile() {
  try { if (statSync(logPath()).size > 256 * 1024) writeFileSync(logPath(), readFileSync(logPath(), 'utf8').slice(-64 * 1024).replace(/^[^\n]*\n/, '')) } catch { /* fehlt */ }
}
function step(id: UpdateStepId, state: UpdateStepState, detail?: string) {
  const steps = (status.steps ?? STEP_IDS.map(i => ({ id: i, state: 'wait' as UpdateStepState }))).map(s => s.id === id ? { id, state, ...(detail ? { detail } : {}) } : s)
  set({ steps })
}
const freshSteps = (): UpdateStep[] => STEP_IDS.map(id => ({ id, state: 'wait' }))
const mb = (n: number) => (n / 1048576).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB'

// ---------------------------------------------------------------- Suchen

/** Ein Update wird gerade geladen/installiert oder liegt bereit – eine Suche darf das nicht überschreiben */
const updating = () => status.phase === 'working' || status.phase === 'ready'

async function runCheck(manual: boolean): Promise<UpdateStatus> {
  if (updating()) return status
  if (offlineNow()) { cand = null; set({ phase: 'idle', offer: undefined, error: undefined }); if (manual) log(OFFLINE_TEXT + '. Es wird nicht nach Updates gesucht.', 'warn'); return status }
  set({ phase: 'checking', error: undefined })
  log(manual ? 'Suche nach Updates …' : 'Suche beim Start nach Updates …')
  // Kein await vor dem try: wirft resolveToken, bliebe die Phase sonst für immer auf 'checking'
  let auth: UpdateAuth = 'none'
  try {
    const access = await resolveToken()
    auth = access.auth
    const { feed, value: releases } = await withOpenAccess(feedWith(access.token), auth === 'settings', f => listReleases(f))
    if (!feed.token) auth = 'none'
    // Während der Suche wurde ein Update gestartet (Klick im noch offenen Angebot): dessen Stand bleibt
    if (updating()) return status
    // Einstellungen erst jetzt lesen: wurde „Auch Vorabversionen" während der Suche umgestellt, gilt schon das Neue
    const s = stored()
    const pick = pickUpdate(releases, current(), { prerelease: s.prerelease })
    const now = Date.now()
    store({ lastCheck: now })
    if (!pick) {
      cand = null
      set({ phase: 'none', offer: undefined, lastCheck: now, auth })
      log(`BoardLab ${current()} ist aktuell.`, 'ok')
      return status
    }
    cand = pick.latest
    const offer = toOffer(current(), pick)
    set({ phase: 'available', offer, lastCheck: now, auth, skipped: s.skip === offer.version ? offer.version : undefined })
    log(`Neue Version ${offer.version} gefunden (${mb(offer.size)}).`, 'ok')
    void lookForClaude()
    return status
  } catch (e) {
    const err = e as UpdateError
    if (updating()) { logFile(`Suche nach Updates: ${err.message}`); return status }
    const quiet = err.kind === 'offline' || err.kind === 'timeout'
    set({ phase: quiet ? 'offline' : 'error', error: err.message, auth })
    log(err.message, quiet ? 'warn' : 'error')
    return status
  }
}
function check(manual: boolean) {
  checking ??= runCheck(manual).finally(() => { checking = null })
  return checking
}

// ---------------------------------------------------------------- Laden, prüfen, sichern, installieren

/**
 * Die Oberfläche schreibt ungespeicherte Änderungen in die Sicherung: 'saved', 'clean' (nichts offen) oder 'failed'.
 * Ohne Fenster: 'none'. Antwortet sie nicht binnen 12 s (sie wartet bis zu 5 s auf ein laufendes Speichern): 'failed' – lieber anhalten als Arbeit verlieren.
 */
let flushSeq = 0
type Flush = 'saved' | 'clean' | 'failed' | 'none'
function flushRenderer(): Promise<Flush> {
  const w = win()
  if (!w || w.isDestroyed()) return Promise.resolve('none')
  const id = ++flushSeq
  return new Promise(res => {
    const t = setTimeout(() => { ipcMain.removeListener('update:flushed', on); res('failed') }, 12_000)
    const on = (_e: unknown, rid: number, what: unknown) => {
      if (rid !== id) return
      clearTimeout(t); ipcMain.removeListener('update:flushed', on)
      res(what === 'saved' || what === 'clean' ? what : 'failed')
    }
    ipcMain.on('update:flushed', on)
    w.webContents.send('update:flush', id)
  })
}

/** Der Installer würde die Bibliothek im Programmordner mitlöschen → Meldung, sonst '' */
function libraryBlocksInstall(): string {
  const lib = libraryDir()
  const appDir = dirname(process.execPath)
  if (!canInstall() || !lib || !(lib + sep).toLowerCase().startsWith((appDir + sep).toLowerCase())) return ''
  return `Die Bauteilbibliothek liegt im Programmordner (${lib}). Das Update würde sie löschen – bitte die Bibliothek erst an einen anderen Ort verschieben und dort auswählen.`
}

/**
 * Weitere laufende BoardLab-Fenster des Benutzers. Der Installer schließt sie alle – ohne dass sie ihre Arbeit sichern
 * können –, und alle teilen sich eine Sicherung. Darum vorher fragen statt still schließen.
 * Gezählt wird so, wie der Installer schließt (electron-builder: taskkill /im BoardLab.exe /fi "USERNAME eq …"):
 * nach Programmname und Benutzer, egal aus welchem Ordner – auch eine ausgepackte Testfassung zählt also mit.
 */
async function otherInstances(): Promise<number> {
  if (!canInstall()) return 0
  const n = await otherWindows(basename(process.execPath), () => [process.pid, ...app.getAppMetrics().map(m => m.pid)])
  if (n === null) log('Ob weitere BoardLab-Fenster offen sind, ließ sich nicht feststellen.', 'warn')
  return n ?? 0
}
const OTHERS_MSG = 'Es ist noch ein weiteres BoardLab-Fenster offen. Der Installer würde es schließen, ohne dass es seine Arbeit sichern kann – bitte die anderen BoardLab-Fenster erst speichern und schließen, dann erneut versuchen.'

async function start(when: 'now' | 'quit'): Promise<UpdateStatus> {
  if (status.phase === 'working') return status
  if (status.phase === 'ready') { if (when === 'now') void install(true); else set({ installAt: 'quit' }); return status }
  if (!cand || !status.offer) return status
  if (offlineNow()) { set({ phase: 'error', error: OFFLINE_TEXT + '. Zum Laden des Updates wieder einschalten.', steps: undefined, progress: undefined }); return status }
  let c = cand
  const offer = status.offer
  // Sofort als beschäftigt markieren: die Prüfung auf weitere Fenster dauert einen Moment, und ein zweiter Klick in
  // dieser Zeit darf keinen zweiten Download in dieselbe Datei starten. Abbrechen gilt genau diesem Lauf.
  const ac = new AbortController()
  abort = ac
  const signal = ac.signal
  set({ phase: 'working', steps: freshSteps(), progress: undefined, error: undefined, installAt: when })
  let at: UpdateStepId = 'download'
  try {
    step('download', 'run', 'Prüfe, ob installiert werden kann …')
    // Was die Installation später verhindern würde, gleich sagen – auch bei „Beim Beenden installieren"
    const blocked = libraryBlocksInstall() || ((await otherInstances()) > 0 ? OTHERS_MSG : '')
    if (blocked) { set({ phase: 'error', error: blocked, steps: undefined, progress: undefined }); log(blocked, 'error'); return status }
    if (signal.aborted) throw new UpdateError('cancelled', 'Abgebrochen.')
    set({ progress: { received: 0, total: offer.size, speed: 0, eta: -1 } })
    step('download', 'run', 'Verbinde mit GitHub …')
    log(`Lade BoardLab ${offer.version} von GitHub …`)
    const access = await resolveToken()
    const { feed, value: manifest } = await withOpenAccess<Manifest>(feedWith(access.token), access.auth === 'settings', async f => {
      try { return await fetchManifest(f, c, signal) } catch (e) {
        // Das Release wurde seit der Suche neu hochgeladen (neue Datei-Kennungen) – einmal frisch von GitHub holen
        if (!(e instanceof UpdateError && e.kind === 'notfound')) throw e
        const again = candidates(await listReleases(f, signal), { prerelease: true }).find(x => x.version === c.version)
        if (!again) throw e
        log('Das Release wurde inzwischen neu hochgeladen – lade die aktuelle Fassung.', 'warn')
        cand = c = again
        return await fetchManifest(f, c, signal)
      }
    })
    step('download', 'run', `${manifest.file} · ${mb(manifest.size)}`)
    const d = await whileOnline(signal, s => downloadSetup({
      feed, asset: c.setup, manifest, dir: downloadDir(), signal: s,
      onProgress: p => set({ progress: p }),
      onLog: (t, l) => log(t, l)
    }))
    // Prüfsummen ignorieren das Abbrechen – also danach nachsehen, sonst ginge es trotz „Abbrechen" weiter bis zum Neustart
    if (signal.aborted) throw new UpdateError('cancelled', 'Abgebrochen.')
    step('download', 'done', d.cached ? `${manifest.file} lag schon bereit` : `${manifest.file} · ${mb(manifest.size)} geladen`)
    at = 'verify'
    step('verify', 'run', 'SHA-512 wird berechnet …')
    log('Prüfe den Installer (Größe und SHA-512) …')
    const v = await verifySetup(d.path, manifest, githubSha256(c.setup))
    if (signal.aborted) throw new UpdateError('cancelled', 'Abgebrochen – der geprüfte Installer bleibt für den nächsten Versuch liegen.')
    ready = { file: v.path, sha512: manifest.sha512 }
    step('verify', 'done', v.github ? 'SHA-512 und SHA-256 von GitHub stimmen' : 'SHA-512 stimmt')
    log(v.github ? 'Prüfsummen stimmen (eigene SHA-512 und die von GitHub berechnete SHA-256) – der Installer ist unverändert.' : 'Prüfsumme stimmt – der Installer ist unverändert.', 'ok')
    if (abort === ac) abort = null
    if (when === 'quit') {
      step('save', 'wait', 'beim Beenden')
      step('install', 'wait', canInstall() ? 'beim Beenden von BoardLab' : 'nur in der installierten Anwendung')
      set({ phase: 'ready', installAt: 'quit' })
      log('Bereit: wird beim Beenden von BoardLab installiert.', 'ok')
      return status
    }
    return await install(true)
  } catch (e) {
    const err = e instanceof UpdateError ? e : new UpdateError('download', (e as Error)?.message ?? String(e))
    if (err.kind === 'cancelled') {
      step(at, 'error', 'abgebrochen')
      set({ phase: 'available', progress: undefined })
      log(err.message, 'warn')
      return status
    }
    step(at, 'error', err.message)
    set({ phase: 'error', error: err.message })
    log(err.message, 'error')
    return status
  } finally {
    if (abort === ac) abort = null
  }
}

/** restart: nach der Installation wieder starten (beim Beenden nicht). Läuft nie doppelt (Doppelklick auf „Jetzt neu starten"). */
let installing = false
/** force: nicht (mehr) auf Claude warten */
async function install(restart: boolean, force = false): Promise<UpdateStatus> {
  if (launched || installing || !ready || !status.offer) return status
  const tool = restart && !force ? claudeBusy() : ''
  if (tool) return waitForClaude(tool)
  stopWaiting()
  installing = true
  try { return await installNow(restart) } finally { if (!launched) installing = false }
}
/**
 * „Jetzt neu starten" ging nicht, war aber schon fürs Beenden vorgemerkt: vorgemerkt lassen (Phase 'ready'), statt die
 * Zusage still fallen zu lassen. Beim Beenden prüft install(false) erneut und installiert oder hinterlässt den Grund.
 */
const keepQuit = (before: UpdateStatus['phase']) => before === 'ready' && status.installAt === 'quit'
function stayForQuit(msg: string): UpdateStatus {
  step('save', 'wait', 'beim Beenden')
  set({ phase: 'ready', error: msg })
  log(`Jetzt nicht installiert: ${msg} Bleibt für das Beenden vorgemerkt.`, 'error')
  return status
}
/**
 * Wartungsmarke für den Vermittler (native/bruecke): Solange der Installer läuft, höchstens 5 Minuten, startet er keinen Server – der
 * sperrte sonst die Programmdateien. Testvarianten schreiben sie nur an einen eigenen Ort.
 */
const maintenance = (pid?: number) => {
  if (!/^boardlab$/i.test(app.getName()) && !env.BOARDLAB_HOME) return
  try { replaceFile(maintenanceFile(), JSON.stringify({ bis: Date.now() + 290_000, ...(pid ? { pid } : {}) })) } catch (e) { logFile(`Wartungsmarke: ${(e as Error).message}`) }
}
/** detached: sonst stirbt der Installer unter Windows mit BoardLab (Job-Objekt von libuv) */
const launch = (file: string, args: string[]) => new Promise<void>((res, rej) => {
  maintenance()
  const p = spawn(file, args, { detached: true, stdio: 'ignore', cwd: dirname(file) })
  p.once('error', e => { rmSync(maintenanceFile(), { force: true }); rej(e) }); p.once('spawn', () => { maintenance(p.pid); p.unref(); res() })
})
/** Welche Server Claude gerade aus diesem Programm laufen hat – für den Hinweis im Updatefenster */
async function lookForClaude() {
  if (!canInstall() && !dryRun) return
  const c = await claudeServers(basename(process.execPath), PROCESS_MARK, BRIDGE)
  if (c) set({ claude: c.all ? { servers: c.all, held: c.held } : undefined })
}
/** Werkzeug, an dem Claude gerade arbeitet ('' = keins) */
let claudeBusy: () => string = () => ''
/** Alles ist gesichert, BoardLab darf ohne Rückfrage zugehen */
let release: () => void = () => undefined
let claudeTimer: NodeJS.Timeout | null = null
/** Mit der Installation warten, bis Claude den laufenden Schritt fertig hat und kurz Ruhe ist */
function waitForClaude(tool: string): UpdateStatus {
  set({ phase: 'ready', installAt: 'now', waitsFor: tool })
  log('Eine verbundene KI arbeitet gerade – die Installation beginnt, sobald dieser Schritt fertig ist.', 'warn')
  let quiet = 0
  if (claudeTimer) clearInterval(claudeTimer)
  claudeTimer = setInterval(() => {
    const now = claudeBusy()
    if (now) { quiet = 0; if (now !== status.waitsFor) set({ waitsFor: now }); return }
    if (++quiet >= 3) void install(true, true)
  }, 1000)
  return status
}
const stopWaiting = () => { if (claudeTimer) { clearInterval(claudeTimer); claudeTimer = null } if (status.waitsFor) set({ waitsFor: undefined }) }
async function installNow(restart: boolean): Promise<UpdateStatus> {
  const offer = status.offer!, { file, sha512 } = ready!
  const before = status.phase
  const remember = (more: Partial<Pending>) => writeJson(pendingFile(), { from: current(), to: offer.version, file, sha512, time: Date.now(), notes: offer.notes, silent: true, exe: process.execPath, ...more } satisfies Pending)
  /**
   * Beim Beenden kann niemand gefragt werden. Damit die Zusage „beim nächsten Start läuft die neue Version" nicht still
   * bricht: Merker mit Grund – der nächste Start sagt, warum nicht installiert wurde.
   */
  const skipAtQuit = (reason: string, more: Partial<Pending> = {}) => {
    set({ phase: before })
    logFile(`Beim Beenden nicht installiert: ${reason}`)
    try { remember({ reason, ...more }) } catch { /* nur Hinweis */ }
    return status
  }
  set({ phase: 'working', error: undefined })
  // Der Installer leert den Programmordner vollständig (eine Bibliothek darin wäre weg) und schließt alle BoardLab-Fenster
  const blocked = libraryBlocksInstall() || ((await otherInstances()) > 0 ? OTHERS_MSG : '')
  if (blocked) {
    if (!restart) return skipAtQuit(blocked)
    if (keepQuit(before)) return stayForQuit(blocked)
    step('save', 'error', 'Installation nicht möglich'); set({ phase: 'error', error: blocked }); log(blocked, 'error')
    return status
  }
  step('save', 'run', 'Ungespeicherte Änderungen sichern …')
  const saved = restart ? await flushRenderer() : 'none'
  if (saved === 'failed') {
    const msg = 'Die ungespeicherten Änderungen ließen sich nicht sichern – das Update wartet. Bitte das Projekt erst speichern (Strg+S), dann erneut aktualisieren.'
    if (keepQuit(before)) return stayForQuit(msg)
    step('save', 'error', 'Sichern fehlgeschlagen'); set({ phase: 'error', error: msg }); log(msg, 'error')
    return status
  }
  step('save', 'done', saved === 'saved' ? 'gesichert – nach dem Neustart wiederherstellbar' : saved === 'clean' ? 'nichts Ungespeichertes offen' : 'automatische Sicherung aktiv')
  if (saved === 'saved') log('Ungespeicherte Änderungen gesichert; nach dem Neustart bietet BoardLab sie zum Wiederherstellen an.', 'ok')
  // --updated: Verknüpfungen bleiben, kein Rückfragefenster, BoardLab wird ohne Nachfrage geschlossen.
  // /S: still (Groß-S). --force-run: danach neu starten (nur zusammen mit /S). /currentuser: nie eine Admin-Abfrage.
  // Kein /D: der Installer nimmt den bisherigen Ordner aus der Registrierung. Nie --delete-app-data oder /allusers.
  const args = ['--updated', '/S', ...(restart ? ['--force-run'] : []), '/currentuser']
  if (!canInstall()) {
    step('install', 'skip', `nicht installierte Fassung: würde „${file}" mit ${args.join(' ')} starten`)
    set({ phase: 'ready' })
    log('Entwicklungs-, Test- oder Probelauf (nicht installiert): Der Installer wird nicht gestartet.', 'warn')
    return status
  }
  step('install', 'run', restart ? 'Installer startet, BoardLab startet danach neu …' : 'Installer startet …')
  const changed = await installerProblem(file, downloadDir(), offer.version, sha512)
  if (changed) {
    ready = null
    if (!restart) return skipAtQuit(changed, { file: '' })
    step('install', 'error', changed); set({ phase: 'error', error: changed }); log(changed, 'error')
    return status
  }
  log(`Starte den Installer ${offer.file} …`)
  try {
    remember({ saved: saved === 'saved' })
    await launch(file, args)
  } catch (e) {
    rmSync(pendingFile(), { force: true })
    const msg = `Der Installer ließ sich nicht starten: ${(e as Error).message}`
    if (!restart) return skipAtQuit(msg)
    step('install', 'error', msg); set({ phase: 'error', error: msg }); log(msg, 'error')
    return status
  }
  launched = true; release()
  step('install', 'done', restart ? 'BoardLab wird beendet und neu gestartet' : 'läuft im Hintergrund')
  log('Installer läuft. BoardLab wird jetzt beendet.', 'ok')
  // Der Installer schließt BoardLab nach gut 1 s selbst und erzwingt es nach etwa 2,6 s – also sofort beenden,
  // die Anzeige bekommt nur noch einen Augenblick für die letzte Zeile.
  if (restart) { setTimeout(() => app.quit(), 250); setTimeout(() => app.exit(0), 2000) }
  return status
}

/** Fallback, wenn ein stilles Update nicht geklappt hat: Installer mit Oberfläche starten. */
async function runInstallerVisibly(): Promise<string> {
  // Doppelklick, oder es läuft schon ein Installer: nie zwei zugleich
  if (launched || installing) return ''
  installing = true
  try { return await runVisibly() } finally { installing = false }
}
async function runVisibly(): Promise<string> {
  const p = status.failed && failedSetup
  if (!p?.file) return 'Der Installer liegt nicht mehr vor – bitte erneut nach Updates suchen.'
  if (!canInstall()) return 'Entwicklungs-, Test- oder Probelauf (nicht installiert): Der Installer wird hier nicht gestartet.'
  // Mit --updated (Verknüpfungen bleiben) fragt der Installer NICHT, sondern schließt alle BoardLab-Fenster und leert
  // den Programmordner – also vorher dieselben Prüfungen wie beim stillen Update
  const blocked = libraryBlocksInstall() || ((await otherInstances()) > 0 ? OTHERS_MSG : '')
  if (blocked) return blocked
  // Der Installer beendet BoardLab nach gut einer Sekunde – vorher die offene Arbeit sichern wie beim stillen Update
  if (await flushRenderer() === 'failed') return 'Die ungespeicherten Änderungen ließen sich nicht sichern. Bitte das Projekt erst speichern (Strg+S), dann den Installer erneut starten.'
  // Pfad und Prüfsumme stammen aus einer Datei auf der Platte: nur den eigenen, unveränderten Installer starten – geprüft unmittelbar davor
  const changed = await installerProblem(p.file, downloadDir(), p.to, p.sha512)
  if (changed) return changed
  try { await launch(p.file, ['--updated']) } catch (e) { return `Der Installer ließ sich nicht starten: ${(e as Error).message}` }
  launched = true; release()
  setTimeout(() => app.quit(), 500)
  return ''
}

// ---------------------------------------------------------------- Einstellungen

async function saveSettings(p: { auto?: boolean; prerelease?: boolean; token?: string | null }): Promise<{ settings: UpdateSettings; error?: string }> {
  const patch: Partial<Stored> = {}
  if (p.auto !== undefined) patch.auto = !!p.auto
  if (p.prerelease !== undefined) patch.prerelease = !!p.prerelease
  if (p.token === null || p.token === '') patch.token = undefined
  else if (typeof p.token === 'string') {
    const t = p.token.trim()
    if (!TOKEN_RE.test(t)) return { settings: settingsOf(), error: 'Das sieht nicht wie ein GitHub-Zugangsschlüssel aus (beginnt meist mit github_pat_ oder ghp_).' }
    if (!safeStorage.isEncryptionAvailable()) return { settings: settingsOf(), error: 'Windows kann den Schlüssel hier nicht verschlüsselt ablegen – stattdessen die Umgebungsvariable BOARDLAB_GITHUB_TOKEN setzen.' }
    // Ungeprüft gespeichert ersetzte ein Tippfehler einen Schlüssel, der funktioniert
    if (offlineNow()) return { settings: settingsOf(), error: OFFLINE_TEXT + '. Zum Prüfen des Schlüssels wieder einschalten.' }
    try { await listReleases(feedWith(t)) } catch (e) {
      const no = uncheckedToken(e as UpdateError, !!stored().token, offlineNow())
      if (no) return { settings: settingsOf(), error: no }
    }
    patch.token = safeStorage.encryptString(t).toString('base64')
  }
  if ('token' in patch && patch.token === undefined) { const s = stored(); delete s.token; writeJson(storeFile(), { ...s, ...patch, token: undefined }) } else store(patch)
  // Neue Einstellung oder neuer Schlüssel: neu suchen – nach einer gerade laufenden Suche, die noch das Alte nutzt
  if ((p.prerelease !== undefined || typeof p.token === 'string') && status.phase !== 'working' && status.phase !== 'ready') {
    void (checking ? checking.then(() => check(true)) : check(true))
  }
  return { settings: settingsOf() }
}

// ---------------------------------------------------------------- Aufräumen

/** Löscht im Download-Ordner Installer, die nicht neuer sind als diese Version; gesperrte Dateien später noch einmal. */
function cleanupDownloads(attempt: number) {
  let left = 0
  try {
    const dir = downloadDir()
    if (!existsSync(dir)) return
    left = dropSetups(dir, v => compareVersions(v, current()) <= 0) // ein neueres Update (bereit, halb geladen oder gescheitert) bleibt
    if (!left && !readdirSync(dir).length) { rmdirSync(dir); logFile('Alte Installer entfernt.') }
  } catch { left++ }
  if (left && attempt < 24) setTimeout(() => cleanupDownloads(attempt + 1), 5000).unref?.()
  else if (left) logFile(`Alte Installer ließen sich nicht entfernen (${left === 1 ? '1 Datei' : `${left} Dateien`} gesperrt) – nächster Start versucht es wieder.`)
}

// ---------------------------------------------------------------- Einrichten

export function setupUpdater(getWin: () => BrowserWindow | null, getLibraryDir: () => string, getClaudeTool: () => string = () => '', mayQuit: () => void = () => undefined) {
  release = mayQuit; win = getWin; claudeBusy = getClaudeTool
  // Marke eines fertigen oder abgebrochenen Updates wegräumen
  try { const m = readShared<{ pid?: number }>(maintenanceFile()); if (m && !(m.pid && alive(m.pid))) rmSync(maintenanceFile(), { force: true }) } catch { /* verfällt von selbst */ }
  libraryDir = getLibraryDir
  status = { current: current(), phase: 'idle', log: [], canInstall: canInstall(), auth: 'none', lastCheck: stored().lastCheck }
  trimLogFile()
  logFile(`Start ${current()}${process.argv.includes('--updated') ? ' (vom Installer neu gestartet)' : ''}`)
  // Nach einem Update: einmalig zeigen, was neu ist – oder dass es nicht geklappt hat
  // Nichts davon darf den Start aufhalten – Fehler hier landen nur im Protokoll.
  const mark = join(process.resourcesPath ?? '', INCOMPLETE_FILE), partial = app.isPackaged && existsSync(mark)
  try {
    const found = readJson<Pending>(pendingFile()), p = found?.exe && found.exe.toLowerCase() !== process.execPath.toLowerCase() ? null : found
    // Den Merker wertet nur das Programm aus, das das Update angestoßen hat. Eine Entwicklungsfassung mit demselben
    // Datenordner ließe ihn sonst verschwinden (und zeigte „ist jetzt auf …" für eine Installation, die sie nicht ist).
    if (found && !p) logFile(`Update-Merker gehört zu ${found.exe} – bleibt liegen.`)
    if (partial) {
      // Merker und Installer bleiben für den neuen Versuch liegen, bis die Installation vollständig ist. Welche Version
      // unvollständig ist, sagt der Vermerk: Der Merker kann von einem früheren Update stammen
      const to = incompleteVersion(readFileSync(mark, 'utf8')) || current(), file = p?.to === to && existsSync(p.file) ? p.file : ''
      if (file) failedSetup = p
      status.failed = { to, partial: true, ...(file ? { file } : {}) }
      logFile(`Die Installation von ${status.failed.to} ist unvollständig: Das Programm selbst ist noch das alte.`)
    } else if (p) {
      rmSync(pendingFile(), { force: true })
      if (compareVersions(current(), p.to) >= 0) status.justUpdated = { from: p.from, to: p.to, notes: p.notes ?? [], saved: !!p.saved }
      else if (Date.now() - p.time < 2 * 86400000) { failedSetup = p; status.failed = { to: p.to, file: p.file, ...(p.reason ? { reason: p.reason } : {}) } }
      logFile(status.justUpdated ? `Update ${p.from} → ${p.to} ist installiert.` : `Update auf ${p.to} wurde nicht installiert (läuft: ${current()})${p.reason ? ' – beim Beenden ausgelassen' : ''}.`)
    }
    const s = stored()
    if (s.skip && compareVersions(s.skip, current()) <= 0) store({ skip: undefined })
  } catch (e) { log(`Update-Merker nicht lesbar: ${(e as Error).message}`, 'warn') }
  // Alte Installer wegräumen. Direkt nach einem Update läuft der Installer, der BoardLab neu gestartet hat, oft noch
  // ein paar Sekunden aus genau diesem Ordner – seine Datei ist dann gesperrt. Darum in Abständen erneut versuchen.
  // Nur die installierte Anwendung (oder ein Test mit eigenem Ordner) – nicht die Entwicklungsfassung im selben Datenordner.
  if ((app.isPackaged || env.BOARDLAB_UPDATE_DIR) && !partial) cleanupDownloads(0)

  ipcMain.handle('update:status', () => status)
  ipcMain.handle('update:check', () => check(true))
  ipcMain.handle('update:start', (_e, when: 'now' | 'quit') => start(when === 'quit' ? 'quit' : 'now'))
  ipcMain.handle('update:cancel', () => { abort?.abort(); return status })
  ipcMain.handle('update:skip', (_e, version: string) => { store({ skip: String(version) }); set({ skipped: String(version) }); log(`Version ${version} wird nicht mehr angeboten (bis eine neuere kommt).`); return status })
  ipcMain.handle('update:unskip', () => { store({ skip: undefined }); set({ skipped: undefined }); return status })
  ipcMain.handle('update:install', () => install(true, !!status.waitsFor))
  /** nicht länger warten und jetzt auch nicht installieren: wie „Beim Beenden installieren" */
  ipcMain.handle('update:later', () => { stopWaiting(); set({ installAt: 'quit' }); log('Wird beim Beenden von BoardLab installiert.'); return status })
  ipcMain.handle('update:seen', () => { set({ justUpdated: undefined, failed: undefined }); return status })
  ipcMain.handle('update:runInstaller', () => runInstallerVisibly())
  ipcMain.handle('update:settings', () => settingsOf())
  ipcMain.handle('update:setSettings', (_e, p: { auto?: boolean; prerelease?: boolean; token?: string | null }) => saveSettings(p ?? {}))

  // Beim Start suchen (falls eingeschaltet) – kurz nach dem Laden der Oberfläche, damit der Start nicht wartet
  app.whenReady().then(() => {
    if (!settingsOf().auto || env.BOARDLAB_UPDATE_OFF === '1') return
    setTimeout(() => { void check(false) }, Number(env.BOARDLAB_UPDATE_DELAY ?? 2500))
  })
  // Beim Beenden: laufenden Download abbrechen (das Geladene bleibt für den nächsten Versuch) bzw. bereitliegendes Update installieren
  app.on('will-quit', () => { abort?.abort() })
  // Das Beenden kurz anhalten, bis der Installer wirklich gestartet ist (Prüfung auf weitere Fenster dauert ~1 s)
  let quitInstall = false
  app.on('will-quit', e => {
    if (quitInstall || !(status.phase === 'ready' && status.installAt === 'quit' && canInstall() && !launched)) return
    quitInstall = true
    e.preventDefault()
    setTimeout(() => app.exit(0), 15000).unref?.()
    void install(false).catch(err => logFile(`Installation beim Beenden: ${(err as Error).message}`)).finally(() => app.quit())
  })
}
