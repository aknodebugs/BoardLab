// Live zusehen im Fenster (und Hinweise, Pause, Anhalten zurück): nimmt die Stände der MCP-Server an, die Claude gestartet hat (src/net/liveView.ts), und reicht den
// Stand der Sitzung weiter, der die Oberfläche folgt. Kommt sie nicht nach, bekommt sie nur den jüngsten.
import { app, ipcMain, type BrowserWindow } from 'electron'
import { startLiveReceiver, type LiveOrder, type LiveReceiver } from '../net/liveView'

/** Rückgabe: Werkzeug, an dem Claude gerade arbeitet ('' = keins) */
export function setupLiveView(getWin: () => BrowserWindow | null, file: string): () => string {
  let rx: LiveReceiver | null = null, follow = 0, waiting = false, newer = false, timer: NodeJS.Timeout | null = null
  const send = (ch: string, v: unknown) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, v) }
  const push = () => {
    if (!follow) return
    if (waiting) { newer = true; return }
    const f = rx?.frame(follow)
    if (f) { waiting = true; newer = false; send('view:board', { id: follow, doc: f.doc, text: f.text }) }
  }
  const list = () => { timer ??= setTimeout(() => { timer = null; send('view:list', rx?.list() ?? []) }, 80) }
  // Aufruf beim Start (und nach einem Neuladen) der Oberfläche: dort folgt noch niemand
  ipcMain.handle('view:list', () => { follow = 0; waiting = newer = false; return rx?.list() ?? [] })
  ipcMain.handle('view:follow', (_e, id: unknown) => { follow = typeof id === 'number' ? id : 0; waiting = newer = false; push() })
  ipcMain.on('view:done', (_e, id: unknown) => { if (id !== follow) return; waiting = false; if (newer) push() })
  const busy = () => rx?.list().find(m => m.running)?.tool ?? ''
  ipcMain.handle('view:send', (_e, id: unknown, order: unknown) => {
    const o = order as LiveOrder | null
    return typeof id === 'number' && (o?.t === 'note' || o?.t === 'hold') ? rx?.send(id, o) ?? false : false
  })
  if (!file) return busy
  void startLiveReceiver(file, (id, what) => { if (what === 'board' && id === follow) push(); if (what === 'gone' && id === follow) { follow = 0; waiting = newer = false } list() })
    .then(r => { rx = r }, e => console.error('Live-Ansicht:', e))
  app.on('will-quit', () => { rx?.close(); rx = null })
  return busy
}
