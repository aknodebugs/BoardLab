// BoardLab-Fenster öffnen, wenn Claude ein Projekt beginnt und keines offen ist. Welches Programm das ist, bestimmt nie ein Werkzeugaufruf:
// Entweder läuft der Server selbst aus der installierten BoardLab.exe (claudeConnect.ts), oder das Fenster hat seinen Ort beim letzten
// Start hinterlegt (net/heim.ts, nur für dieses Benutzerkonto schreibbar).
//   BOARDLAB_APP   anderes Programm oder Skript (Tests); leer oder „aus" = nie öffnen
// In Tests mit eigenem Heimordner oder eigener Anmeldedatei geht ohne BOARDLAB_APP nie ein Fenster auf.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { homeDir, maintenanceFile, readJson, readShared } from '../net/heim'
import { isFile, systemExe } from '../net/programs'

export interface AppStart { file: string; args: string[] }
const EXE = /^boardlab\.exe$/i
/** Programm, das geöffnet wird; Text = warum es keins gibt ('' = absichtlich abgeschaltet) */
export function appStart(o: { env: NodeJS.ProcessEnv; execPath: string; script: string }): AppStart | string {
  const set = o.env.BOARDLAB_APP
  if (set !== undefined) {
    if (!set || set === 'aus') return ''
    if (!isAbsolute(set) || !isFile(set)) return 'das Programm in BOARDLAB_APP gibt es nicht'
    return /\.[cm]?js$/i.test(set) ? { file: o.execPath, args: [set] } : { file: set, args: [] }
  }
  if (o.env.BOARDLAB_HOME !== undefined || o.env.BOARDLAB_LIVE_FILE !== undefined) return ''
  if (process.platform !== 'win32') return 'das geht nur unter Windows'
  const rel = relative(dirname(o.execPath), resolve(o.script))
  const mine = EXE.test(basename(o.execPath)) && /^resources[\\/]mcp[\\/]/i.test(rel) ? o.execPath : '', kept = readShared(o.env).app
  const known = mine || (typeof kept === 'string' && /^[a-z]:[\\/]/i.test(kept) && EXE.test(basename(kept)) ? kept : '')
  if (!known || !isFile(known)) return 'das Programm wurde nicht gefunden, BoardLab einmal von Hand öffnen'
  return { file: known, args: [] }
}

/**
 * Starten, losgelöst von diesem Prozess. Unter Windows über den Explorer: Ein direkter Kindprozess gehörte zur Prozessgruppe des
 * Vermittlers (native/bruecke) und ginge mit dem Gespräch zu; startet Claude als Store-Paket, läge außerdem alles, was BoardLab in
 * AppData schreibt, im Ordner dieses Pakets. Der Explorer startet es wie ein Doppelklick, ohne unsere Umgebung.
 */
function launch(s: AppStart, env: NodeJS.ProcessEnv) {
  const { ELECTRON_RUN_AS_NODE: _, ...rest } = env, viaShell = process.platform === 'win32' && !s.args.length
  const c = viaShell ? spawn(join(dirname(dirname(systemExe('cmd.exe'))), 'explorer.exe'), [s.file], { detached: true, stdio: 'ignore', env: rest })
    : spawn(s.file, s.args, { detached: true, stdio: 'ignore', windowsHide: true, env: rest })
  c.on('error', e => console.error('[BoardLab] Fenster öffnen:', e)); c.unref()
}

/** So lange gilt der Start eines anderen Gesprächs noch als unterwegs (ms) */
const UNDERWAY = 30_000
export class Opener {
  /** mark: Datei dieser Sitzung. Schließt der Nutzer das Fenster, geht es nicht ständig wieder auf – auch nicht nach einem Neustart des Servers. */
  constructor(private readonly mark: string, private readonly env: NodeJS.ProcessEnv = process.env, private readonly from = { execPath: process.execPath, script: process.argv[1] ?? '' }) {}
  private get shared() { return join(homeDir(this.env), 'start.txt') }
  /** Fenster ist da */
  arrived() { rmSync(this.shared, { force: true }) }
  /** gestartet = ein Fenster ist unterwegs; sonst der Grund, '' = nichts zu sagen. force: ausdrücklich gewünscht (open_boardlab) */
  start(force = false): { started: true } | { why: string } {
    const s = appStart({ env: this.env, ...this.from })
    if (typeof s === 'string') return { why: s }
    if (!force && existsSync(this.mark)) return { why: '' }
    const update = readJson<{ bis?: number }>(maintenanceFile(this.env))
    if (update && Number(update.bis) > Date.now()) return { why: 'BoardLab wird gerade aktualisiert' }
    const shared = this.shared
    try {
      mkdirSync(dirname(this.mark), { recursive: true }); writeFileSync(this.mark, String(Date.now()))
      // Zwei Gespräche zugleich: Das zweite wartet auf das Fenster des ersten. Nur eines kann die Datei anlegen (wx); ihr Alter zählt
      const mine = () => { try { writeFileSync(shared, String(Date.now()), { flag: 'wx' }); return true } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; return false } }
      if (!mine()) {
        let age = -1; try { age = Date.now() - statSync(shared).mtimeMs } catch { /* eben weggeräumt */ }
        if (age > -5000 && age < UNDERWAY) return { started: true }
        rmSync(shared, { force: true }); if (!mine()) return { started: true }
      }
      launch(s, this.env)
      return { started: true }
    } catch (e) { return { why: (e as Error).message } }
  }
}
