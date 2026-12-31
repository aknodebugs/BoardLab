// Ein PDF aus fremder Quelle lesen: je Datei ein eigener Prozess mit Speicher- und Zeitgrenze, ohne die Umgebungsvariablen des Programms und – wo
// die gebaute Fassung läuft – ohne Schreibrecht und ohne weitere Prozesse. Nur für Node/Electron.
import { fork } from 'node:child_process'
import { existsSync } from 'node:fs'
import { constants, setPriority } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { SheetReading } from '../core/datasheet/reading'
import type { SheetJob } from './sheetWorker'

/** Zeit; Speicher für gewöhnliche Objekte; Speicher des ganzen Prozesses, gemessen vom Wächter in sheetGuard.ts */
export const READ_MS = 120_000, READ_MB = 500, READ_RSS_MB = 800
/** Lesen darf er nur seinen eigenen Ordner; im installierten Programm liegt der in einem Archiv, dann genau dieses */
export const readable = (file: string): string => dirname(file).match(/^.*?\.asar(?=[\\/])/)?.[0] ?? dirname(file)
/** gebaut: sheetWorker.js neben dem Programmteil (out/main, resources/mcp/server); aus dem Quelltext: die .ts-Datei über tsx */
function readerFile(): { file: string; args: string[] } | null {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const f of [join(here, 'sheetWorker.js'), join(here, '..', 'sheetWorker.js')]) if (existsSync(f)) return { file: f, args: ['--permission', '--allow-worker', `--allow-fs-read=${readable(f)}`] }
  const src = [join(here, 'sheetWorker.ts'), join(process.cwd(), 'src', 'net', 'sheetWorker.ts')].find(existsSync)
  return src ? { file: src, args: ['--import', pathToFileURL(join(dirname(src), '..', '..', 'node_modules', 'tsx', 'dist', 'loader.mjs')).href] } : null
}

export function readSheetFile(job: SheetJob, o: { ms?: number; mb?: number; rss?: number; signal?: AbortSignal; file?: string } = {}): Promise<SheetReading> {
  const f = o.file ? { file: o.file, args: [] } : readerFile()
  if (!f) return Promise.reject(new Error('Der Leser für Datenblätter fehlt in diesem Programm.'))
  return new Promise((resolve, reject) => {
    const keep = ['SystemRoot', 'TEMP', 'TMP', 'PATH'].flatMap(k => process.env[k] ? [[k, process.env[k]!]] : [])
    const w = fork(f.file, [], { execArgv: [`--max-old-space-size=${o.mb ?? READ_MB}`, ...f.args], env: { ...Object.fromEntries(keep), ELECTRON_RUN_AS_NODE: '1', SHEET_RSS_MB: String(o.rss ?? READ_RSS_MB) }, serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true } as Parameters<typeof fork>[2])
    let over = false
    const end = (run: () => void) => { if (over) return; over = true; clearTimeout(t); o.signal?.removeEventListener('abort', stop); w.kill(); run() }
    const no = (why: string) => end(() => reject(new Error(why)))
    const t = setTimeout(() => no('Das PDF ließ sich nicht in vertretbarer Zeit lesen.'), o.ms ?? READ_MS)
    const stop = () => no('abgebrochen')
    o.signal?.addEventListener('abort', stop, { once: true })
    w.on('message', (m: { ready: true } | { ok: true; reading: SheetReading } | { ok: false; error: string }) => {
      if ('ready' in m) { try { setPriority(w.pid!, constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* nur Höflichkeit */ } w.send({ ...job, bytes: new Uint8Array(job.bytes) }, e => { if (e) no('Das PDF ließ sich nicht lesen.') }); return }
      if (m.ok) end(() => resolve(m.reading)); else no(/password/i.test(m.error) ? 'Das PDF ist mit einem Kennwort geschützt.' : 'Das PDF ist zu groß, beschädigt oder nicht lesbar.')
    })
    w.on('error', () => no('Das PDF ließ sich nicht lesen.'))
    w.on('exit', () => no('Das PDF ließ sich nicht lesen (zu groß oder beschädigt).'))
    if (o.signal?.aborted) stop()
  })
}
