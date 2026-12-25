// Andere Programme ohne Shell starten. Mit npm installierte Programme sind unter Windows .cmd-Dateien („Shims"), die nur
// cmd.exe ausführt – und cmd.exe deutet %NAME%, &, | und Anführungszeichen in den Argumenten. Darum wird der Shim gelesen
// und das Programm dahinter (node mit Skript oder eine .exe) direkt gestartet. Nur wenn das nicht geht, läuft die Datei
// über cmd.exe – mit geprüften Argumenten: Was cmd.exe auch in Anführungszeichen deutet, wird abgelehnt.
// Nur für Node/Electron, nicht für die Oberfläche.
import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'

const WIN = process.platform === 'win32'
export const isFile = (p: string) => { try { return statSync(p).isFile() } catch { return false } }

/** Programm von Windows mit vollem Pfad – nie über den Suchpfad oder den aktuellen Ordner. */
export function systemExe(name: string): string {
  if (!WIN) return name
  const root = process.env.SystemRoot || process.env.windir || ''
  return join(isAbsolute(root) ? root : 'C:\\Windows', 'System32', ...(name === 'powershell.exe' ? ['WindowsPowerShell', 'v1.0'] : []), name)
}

/** Ordner des Suchpfads, nur absolute: Ein „." darin fände sonst ein fremdes Programm im aktuellen Ordner. */
export const pathDirs = (env: NodeJS.ProcessEnv = process.env) => (env.PATH ?? env.Path ?? '').split(delimiter).map(d => d.trim().replace(/^"|"$/g, '')).filter(d => d && isAbsolute(d))
/** Erstes Vorkommen eines der Namen im Suchpfad, '' = nicht da */
export const onPath = (names: string[], env: NodeJS.ProcessEnv = process.env): string => pathDirs(env).flatMap(d => names.map(n => join(d, n))).find(isFile) ?? ''

/** Programm hinter einem npm-Shim samt festen Argumenten; null = Aufbau nicht erkannt. */
export function shimTarget(file: string, env: NodeJS.ProcessEnv = process.env, depth = 0): { exe: string; args: string[] } | null {
  let text: string
  try { text = readFileSync(file, 'utf8') } catch { return null }
  const dir = dirname(file)
  for (const line of text.split(/\r?\n/)) {
    // … "%_prog%" --schalter "%dp0%\node_modules\…\cli.js" %*   (ältere Shims: "%~dp0\…")
    const m = /^(.*?)"%(?:~dp0|dp0%)([^"%]+\.(js|cjs|mjs|exe|cmd|bat))"\s+%\*\s*$/i.exec(line)
    if (!m) continue
    const target = resolve(dir, m[2].replace(/^[\\/]+/, '')), before = m[1].trim()
    if (!isFile(target)) continue
    if (/^exe$/i.test(m[3])) { if (/^@?$/.test(before)) return { exe: target, args: [] }; continue }
    if (/^(cmd|bat)$/i.test(m[3])) { if (/^@?(call)?$/i.test(before) && depth < 3) return shimTarget(target, env, depth + 1); continue }
    const node = /(?:^|[\s&@(])(?:"%_prog%"|node(?:\.exe)?|"%(?:~dp0|dp0%)\\?node\.exe")((?:\s+--[\w.=:-]+)*)$/i.exec(before)
    if (!node || (/%_prog%/i.test(before) && !/_prog=node(\.exe)?"/i.test(text))) continue
    const exe = isFile(join(dir, 'node.exe')) ? join(dir, 'node.exe') : onPath(['node.exe'], env)
    if (exe) return { exe, args: [...node[1].split(/\s+/).filter(Boolean), target] }
  }
  return null
}

/** Ein Argument für cmd.exe. Wirft bei Zeichen, die cmd.exe auch in Anführungszeichen deutet (sie lassen sich nicht sicher maskieren). */
export function cmdArg(a: string): string {
  if (/["%!\u0000-\u001f\u007f]/.test(a)) throw new Error(`Aufruf abgelehnt: „${a.replace(/[\u0000-\u001f\u007f]/g, '·').slice(0, 80)}" enthält ein Zeichen, das cmd.exe deuten würde.`)
  return /^[\w.-]+$/.test(a) ? a : `"${a.replace(/\\+$/, s => s + s)}"`
}

/** Text als feste Zeichenkette für PowerShell. Dort beenden auch die typografischen Hochkommas ‘ ’ ‚ ‛ eine – ein Ordner wie „O’Neil" im Pfad würde sonst als Befehl gelesen. */
export const psText = (s: string) => `'${s.replace(/['\u2018-\u201b]/g, '$&$&')}'`

export interface Launch { file: string; args: string[]; verbatim: boolean; /** startet das eigentliche Programm als Kindprozess */ tree: boolean }
/** Wie ein Programm gestartet wird: .exe direkt, .cmd/.bat über das Programm dahinter, sonst über cmd.exe. */
export function launchSpec(exe: string, args: string[], env: NodeJS.ProcessEnv = process.env): Launch {
  if (!WIN || !/\.(cmd|bat)$/i.test(exe)) return { file: exe, args, verbatim: false, tree: false }
  const t = shimTarget(exe, env)
  if (t) return { file: t.exe, args: [...t.args, ...args], verbatim: false, tree: true }
  return { file: systemExe('cmd.exe'), args: ['/d', '/v:off', '/s', '/c', `"${[exe, ...args].map(cmdArg).join(' ')}"`], verbatim: true, tree: true }
}

/** Prozesse, die das eigentliche Programm als Kind haben (können) – beim Beenden muss der ganze Baum weg */
const trees = new WeakSet<ChildProcess>()
export function startProgram(exe: string, args: string[], o: SpawnOptions = {}): ChildProcess {
  const l = launchSpec(exe, args, o.env ?? process.env)
  const c = spawn(l.file, l.args, { windowsHide: true, ...o, shell: false, windowsVerbatimArguments: l.verbatim })
  if (l.tree) trees.add(c)
  return c
}
/** Prozess samt Kindprozessen beenden (Windows: taskkill /T; child.kill() allein ließe das Programm hinter dem Shim laufen). */
export function killTree(c: ChildProcess): void {
  if (!c.pid || c.exitCode !== null || c.signalCode !== null) return
  const direct = () => { try { c.kill() } catch { /* schon beendet */ } }
  if (!WIN) { direct(); return }
  // eigenständig, damit es auch noch wirkt, wenn BoardLab sich gerade beendet
  const k = spawn(systemExe('taskkill.exe'), ['/PID', String(c.pid), '/T', '/F'], { detached: true, windowsHide: true, stdio: 'ignore' })
  k.on('error', direct); k.on('exit', code => { if (code) direct() }); k.unref()
}
/** Mit startProgram gestartetes Programm beenden: ein einzelner Prozess sofort, sonst der ganze Baum. */
export const stopProgram = (c: ChildProcess) => { if (trees.has(c)) killTree(c); else try { c.kill() } catch { /* schon beendet */ } }

/** Ausgabe eines Windows-Programms, null = nicht gestartet, Fehler oder Zeitüberschreitung */
const output = (name: string, args: string[]) => new Promise<string | null>(res => {
  try { execFile(systemExe(name), args, { timeout: 10000, windowsHide: true, cwd: dirname(systemExe('cmd.exe')) }, (e, out) => res(e ? null : String(out))) } catch { res(null) }
})
/** Name des Programms hinter einer Prozessnummer; '' = läuft nicht, null = nicht feststellbar. Nur Windows. */
export async function imageOf(pid: number): Promise<string | null> {
  const list = WIN ? await output('tasklist.exe', ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh']) : null
  return list === null ? null : /^"([^"]*)","\d+"/m.exec(list)?.[1] ?? ''
}
/**
 * Weitere laufende Fenster (Hauptprozesse) eines Electron-Programms unter dem angemeldeten Benutzer; own = eigene Prozesse.
 * null = nicht feststellbar. Nur Windows.
 */
export const otherWindows = async (image: string, own: () => number[]) => await windowsByCommand(image, own) ?? await windowsByName(image, own)
export async function windowsByCommand(image: string, own: () => number[]): Promise<number | null> {
  // In WQL maskiert \ das Hochkomma, in PowerShell die Verdopplung. Stop: ein Fehler der Abfrage gälte sonst als „keine".
  const wql = psText(`Name='${image.replace(/[\\']/g, '\\$&')}'`)
  // GetOwner zuletzt – es läuft so nur für die wenigen Treffer
  const n = await output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $own = ${own().join(',') || 0}; @(Get-CimInstance Win32_Process -Filter ${wql} | Where-Object { $own -notcontains $_.ProcessId -and $_.CommandLine -notmatch '--type=' -and (Invoke-CimMethod -InputObject $_ -MethodName GetOwner).User -eq $env:USERNAME }).Count`])
  return n && /^\s*\d+\s*$/.test(n) ? Number(n) : null
}
/**
 * MCP-Server, die Claude aus diesem Programm gestartet hat (claudeConnect.ts, PROCESS_MARK): alle und davon die hinter dem
 * Vermittler, der die Verbindung bei einem Update hält. null = nicht feststellbar. Nur Windows.
 */
export async function claudeServers(image: string, mark: string, bridge: string): Promise<{ all: number; held: number } | null> {
  const wql = psText(`Name='${image.replace(/[\\']/g, '\\$&')}'`)
  const n = await output('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; $l = @(Get-CimInstance Win32_Process -Filter ${wql} | Where-Object { $_.CommandLine -like ${psText('*' + mark + '*')} }); $b = @(Get-CimInstance Win32_Process -Filter ${psText(`Name='${bridge.replace(/[\\']/g, '\\$&')}'`)} | ForEach-Object { $_.ProcessId }); "$($l.Count) $(@($l | Where-Object { $b -contains $_.ParentProcessId }).Count)"`])
  const m = /^\s*(\d+) (\d+)\s*$/.exec(n ?? '')
  return m ? { all: Number(m[1]), held: Number(m[2]) } : null
}
/**
 * Ersatz, wenn PowerShell gesperrt oder zu langsam ist: jeder Prozess dieses Namens mit einem Fenster, der nicht zu diesem
 * gehört. Ohne Fenster laufen die Hilfsprozesse und der Server, den Claude aus BoardLab.exe startet (claudeConnect.ts) – er
 * hielte sonst jedes Update auf. Was tasklist bei „kein Fenster" anzeigt, hängt von der Sprache ab und wird am
 * Systemprozess abgelesen; lässt sich das nicht lesen, zählt jeder Prozess.
 */
export async function windowsByName(image: string, own: () => number[]): Promise<number | null> {
  const before = own(), form = ['/v', '/fo', 'csv', '/nh']
  const [list, system] = await Promise.all([output('tasklist.exe', ['/fi', `IMAGENAME eq ${image}`, '/fi', `USERNAME eq ${process.env.USERNAME}`, ...form]), output('tasklist.exe', ['/fi', 'PID eq 4', ...form])])
  return list === null ? null : countWindows(list, system ?? '', [...before, ...own()])
}
/** list und system: Ausgaben von „tasklist /v /fo csv /nh"; die letzte Spalte ist der Fenstertitel */
export function countWindows(list: string, system: string, own: number[]): number {
  const title = (line: string) => /,"([^"]*)"\s*$/.exec(line)?.[1], none = /^"[^"]*","4"/.test(system) ? title(system) : undefined
  return list.split(/\r?\n/).filter(l => { const pid = /^"[^"]*","(\d+)"/.exec(l)?.[1]; return pid && !own.includes(Number(pid)) && (!none || title(l) !== none) }).length
}
