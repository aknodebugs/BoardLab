// Fragen des Hauptprozesses an die Oberfläche (dort liegt das offene Projekt): für den Assistenten in der App (assistant.ts) und für
// Claude, das von außen mitarbeitet (liveView.ts). Gemeinsam, damit sich die Nummern der Anfragen nicht überschneiden.
import { ipcMain, type BrowserWindow } from 'electron'

let seq = 0, bound = false
const waiting = new Map<number, (v: unknown) => void>()
export function askWindow(getWin: () => BrowserWindow | null) {
  if (!bound) { bound = true; ipcMain.on('live:res', (_e, id: number, payload: unknown) => { const w = waiting.get(id); waiting.delete(id); w?.(payload) }) }
  return <T>(req: Record<string, unknown>, ms = 30_000) => new Promise<T>((resolve, reject) => {
    const win = getWin()
    if (!win || win.isDestroyed()) { reject(new Error('Das BoardLab-Fenster ist geschlossen.')); return }
    const id = ++seq
    const t = setTimeout(() => { waiting.delete(id); reject(new Error('Die Oberfläche antwortet nicht.')) }, ms)
    waiting.set(id, v => { clearTimeout(t); resolve(v as T) })
    win.webContents.send('live:req', { ...req, id })
  })
}
