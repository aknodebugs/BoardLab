// Die offene Platine gehört einem anderen Programm (EasyEDA Pro, KiCad …): BoardLab bemerkt, wenn dort gespeichert wird, und zeigt Stellen in
// EasyEDA. Hier wird nur gelesen; in das Projekt des Nutzers schreibt dieses Modul nie.
import { execFile } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { app, ipcMain } from 'electron'
import { dirOf, isEasyProject, quietStamp, stampOfSource } from '../easyeda/stand'
import { Easy, findEasy, jobRuns, type EasySession } from '../mcp/easyeda/link'
import { SHOW } from '../mcp/easyeda/scripts'
import type { BoardFile } from '../mcp/boardFile'
import { readJson, replaceFile } from '../net/heim'
import { systemExe } from '../net/programs'
import { readSettings, updateSettings } from '../net/settings'
import { isThere } from './erreichbar'
import { fileKey } from './userFiles'

export interface EasyProject { name: string; path: string }
export interface EasyStatus { installed: boolean; /** '' = noch nicht gefragt oder nichts offen */ open: EasyProject[]; recent: EasyProject[]; error?: string }
interface Host { openDialog(o: Electron.OpenDialogOptions): Promise<Electron.OpenDialogReturnValue>; settingsFile: string; /** liest die Platine und meldet sie als vom Nutzer geöffnet an */ open(path: string): Promise<BoardFile>; opened(path: string): boolean; here: string }

const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.eprj3$/i, '')
const RECENT = 6
export const recentOf = (file: string): string[] => { const l = readSettings(file).easyProjects; return Array.isArray(l) ? l.filter((x): x is string => typeof x === 'string' && isEasyProject(x)).slice(0, RECENT) : [] }

export function registerSource(h: Host) {
  let exe = '', asked: Promise<string> | null = null, seen = new Set<string>()
  /** Die üblichen Ordner gleich, den Rest einmal je Programmlauf im Hintergrund */
  const find = (): Promise<string> => {
    if (exe && existsSync(exe)) return Promise.resolve(exe)
    exe = findEasy(process.env, () => ''); if (exe) return Promise.resolve(exe)
    return asked ??= new Promise<string>(ok => { const res = (p: string) => { if (!p) asked = null; ok(p) }; try { const w = new Worker(join(h.here, 'easyWorker.js')); w.once('message', (p: string) => { res(exe = p); void w.terminate() }); w.once('error', () => res('')); w.once('exit', () => res('')) } catch { res('') } })
  }
  // BOARDLAB_EASYEDA kann ein Skript sein (Tests): Das läuft immer. Sonst startet eine bloße Nachfrage EasyEDA nicht
  const runs = (): Promise<boolean> => /\.[cm]?js$/i.test(exe) ? Promise.resolve(true) : new Promise(res => execFile(systemExe('tasklist.exe'), ['/NH', '/FO', 'CSV', '/FI', `IMAGENAME eq ${basename(exe)}`], { timeout: 5000, windowsHide: true }, (e, out) => res(!e && /\.exe/i.test(out))))
  /** Eigene unsichtbare Sitzung und laufendes Verlegen, wie sie der KI-Teil gemerkt hat (mcp/easyedaTools.ts) */
  const workOf = (path: string): [string | undefined, boolean] => { const l = kiFiles(path).map(f => readJson<{ hidden?: string; job?: { at?: number } }>(f)); return [l.find(m => m?.hidden)?.hidden, l.some(m => jobRuns(m?.job))] }
  const connect = () => Easy.connect({ ...process.env, BOARDLAB_EASYEDA: exe })
  const remember = (path: string) => { try { const k = fileKey(path); updateSettings(h.settingsFile, s => { s.easyProjects = [path, ...recentOf(h.settingsFile).filter(p => fileKey(p) !== k)].slice(0, RECENT) }) } catch { /* nur Komfort */ } }
  const recent = async () => (await Promise.all(recentOf(h.settingsFile).map(async p => await isThere(p, 800) ? [{ name: nameOf(p), path: p }] : []))).flat()
  // Der Stempel gehört zu dem, was danach gelesen wird: Speichert EasyEDA währenddessen, passt er nicht mehr und es wird nachgeladen
  const openPath = async (path: string) => { const stamp = await quietStamp(path, 4000) || await stampOfSource(path), b = await h.open(path); remember(path); return { ...b, stamp } }

  ipcMain.handle('easy:status', async (): Promise<EasyStatus> => {
    const old = await recent(); if (!await find()) return { installed: false, open: [], recent: old }
    if (!await runs()) return { installed: true, open: [], recent: old }
    let e: Easy | null = null
    try {
      e = await connect(); const l = (await e.sessions()).filter((s: EasySession) => s.path && !s.headless && isEasyProject(s.path)).map(s => ({ name: nameOf(s.path!), path: s.path!.replace(/\//g, '\\') }))
      const open = l.filter((x, i) => l.findIndex(y => fileKey(y.path) === fileKey(x.path)) === i); seen = new Set(open.map(x => fileKey(x.path)))
      return { installed: true, open, recent: old.filter(x => !seen.has(fileKey(x.path))) }
    } catch (x) { return { installed: true, open: [], recent: old, error: (x as Error).message } } finally { e?.close() }
  })
  /** Nur Projekte, die EasyEDA selbst gemeldet hat oder die der Nutzer schon einmal geöffnet hat */
  ipcMain.handle('easy:open', async (_e, path: unknown) => {
    if (typeof path !== 'string' || !isEasyProject(path) || !(seen.has(fileKey(path)) || recentOf(h.settingsFile).some(p => fileKey(p) === fileKey(path)))) return null
    if (await isThere(path, 4000) !== true) throw new Error(`${nameOf(path)} ist nicht erreichbar: ${path}`)
    return openPath(path)
  })
  ipcMain.handle('easy:pick', async () => {
    const usual = join(app.getPath('documents'), 'EasyEDA-Pro', 'projects'), last = recentOf(h.settingsFile)[0]
    const r = await h.openDialog({ title: 'EasyEDA-Projekt wählen (Datei .eprj3 im Projektordner)', filters: [{ name: 'EasyEDA-Pro-Projekt', extensions: ['eprj3'] }], properties: ['openFile'], ...(last ? { defaultPath: last } : existsSync(usual) ? { defaultPath: usual } : {}) })
    return r.canceled || !r.filePaths[0] ? null : openPath(r.filePaths[0])
  })
  /** Projekt in EasyEDA nach vorn holen; ist es dort zu, geht es auf */
  ipcMain.handle('easy:front', async (_e, path: unknown) => {
    if (typeof path !== 'string' || !isEasyProject(path) || !h.opened(path)) return false
    if (!await find()) throw new Error('EasyEDA Pro wurde auf diesem Rechner nicht gefunden.')
    const e = await connect(); try { const { id } = await e.visible(path, ...workOf(path)); await e.front(id); return true } finally { e.close() }
  })
  ipcMain.handle('easy:show', async (_e, path: unknown, q: unknown) => {
    const a = q as { x: number; y: number; r?: number; board?: string }
    if (typeof path !== 'string' || !isEasyProject(path) || !h.opened(path) || !Number.isFinite(a?.x) || !Number.isFinite(a?.y)) return null
    if (!await find()) throw new Error('EasyEDA Pro wurde auf diesem Rechner nicht gefunden.')
    const e = await connect()
    try {
      const { id, opened } = await e.visible(path, ...workOf(path))
      // Zuerst nach vorn: Verdeckt zeichnet EasyEDA nichts. Lässt Windows es nicht zu, blinkt das Fenster in der Leiste
      await e.front(id); if (opened) await new Promise(r => setTimeout(r, 1500))
      const r = await e.invoke<{ how: string; parts: string[]; tracks: number; vias: number }>(id, SHOW, { x: a.x, y: a.y, ...(Number.isFinite(a.r) ? { r: a.r } : {}), ...(typeof a.board === 'string' ? { board: a.board } : {}) }, 60_000)
      return r
    } finally { e.close() }
  })

  /** '' = nicht da, null = das Laufwerk antwortet nicht oder der Pfad ist nicht freigegeben */
  ipcMain.handle('source:stamp', async (_e, path: unknown) => { if (typeof path !== 'string' || !h.opened(path)) return null; const t = await isThere(path, 1500); return t === null ? null : t ? stampOfSource(path) : '' })
  ipcMain.handle('source:read', async (_e, path: unknown) => {
    if (typeof path !== 'string' || !h.opened(path)) return null
    const stamp = await isThere(path, 1500) ? await quietStamp(path) : ''; return stamp ? { file: await h.open(path), stamp } : null
  })
  const kiFiles = (path: string) => { try { return [join(dirOf(path), 'stand.json'), ...readdirSync(dirOf(path)).filter(f => /^stand-[0-9a-f]+\.json$/.test(f)).map(f => join(dirOf(path), f))] } catch { return [] } }
  /** Rundenstand dieses Fensters, getrennt von dem der KI: Dort zählen zusätzlich die Prüfungen von EasyEDA */
  const roundFile = (path: string) => join(dirOf(path), 'fenster.json')
  ipcMain.handle('source:rounds', (_e, path: unknown, value?: unknown) => {
    if (typeof path !== 'string' || !h.opened(path)) return null
    // Dazu der Verlauf der KI für dieselbe Platine (mcp/easyedaTools.ts); er wird hier nie geschrieben
    if (value === undefined) { const own = readJson<object>(roundFile(path)), ki: Record<string, unknown> = {}; for (const f of kiFiles(path)) { const m = readJson<{ board?: string; past?: unknown }>(f); if (Array.isArray(m?.past)) ki[m.board ?? ''] = m.past } return own || Object.keys(ki).length ? { boards: {}, ...own, ki } : null }
    const t = JSON.stringify({ ...value as object, ki: undefined }); if (t.length < 5e6) try { replaceFile(roundFile(path), t) } catch (e) { console.error('Rundenstand:', e) }
    return null
  })
}
