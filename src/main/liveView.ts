// Live zusehen und mitarbeiten im Fenster (und Hinweise, Pause, Anhalten zurück): nimmt die Stände der MCP-Server an, die Claude gestartet hat (src/net/liveView.ts), und reicht den
// Stand der Sitzung weiter, der die Oberfläche folgt. Kommt sie nicht nach, bekommt sie nur den jüngsten.
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { DeskDone, DeskLook, DeskPick, DeskState, LiveDesk } from '../net/gemeinsam'
import { startLiveReceiver, type LiveOrder, type LiveReceiver } from '../net/liveView'
import { askWindow } from './askWindow'

/** Projektdateien im Hauptprozess (index.ts) */
export interface ProjectFiles {
  /** Datei, die Claude im Fenster öffnet, als Projektdatei annehmen und ihren Stand merken; false = geht nicht */
  adopt(path: string): Promise<boolean>
  /** Platine, die Claude im Fenster öffnet: Neben ihr liegende 3D-Modelle dürfen geladen werden, wie bei einer vom Nutzer geöffneten */
  near(path: string): boolean
  /** schreiben, wenn kein anderer die Datei offen oder inzwischen geändert hat; sonst der Grund */
  save(path: string, text: string): Promise<string>
}

/** Rückgabe: Werkzeug, an dem Claude gerade arbeitet ('' = keins) */
export function setupLiveView(getWin: () => BrowserWindow | null, file: string, files: ProjectFiles): () => string {
  let rx: LiveReceiver | null = null, follow = 0, waiting = false, newer = false, timer: NodeJS.Timeout | null = null
  const send = (ch: string, v: unknown) => { const w = getWin(); if (w && !w.isDestroyed()) w.webContents.send(ch, v) }
  const push = () => {
    if (!follow) return
    if (waiting) { newer = true; return }
    const f = rx?.frame(follow)
    if (f) { waiting = true; newer = false; send('view:board', { id: follow, doc: f.doc, text: f.text }) }
  }
  // Zwischenstände der gemeinsamen Arbeit: ebenso nur der jüngste, das Ende aber immer gleich
  let drawing = 0, more = 0
  const peek = (id: number) => {
    const p = rx?.peek(id)
    if (!p) { more = 0; send('view:peek', { id, base: 0, text: '' }); return }
    if (drawing) { more = id; return }
    drawing = id; send('view:peek', { id, ...p })
  }
  ipcMain.on('view:peeked', () => { drawing = 0; const id = more; more = 0; if (id && rx?.peek(id)) peek(id) })
  const list = () => { timer ??= setTimeout(() => { timer = null; send('view:list', rx?.list() ?? []) }, 80) }
  // Aufruf beim Start (und nach einem Neuladen) der Oberfläche: dort folgt noch niemand
  ipcMain.handle('view:list', () => { loaded(); drawing = more = 0; follow = 0; waiting = newer = false; return rx?.list() ?? [] })
  ipcMain.handle('view:follow', (_e, id: unknown) => { follow = typeof id === 'number' ? id : 0; waiting = newer = false; push() })
  ipcMain.on('view:done', (_e, id: unknown) => { if (id !== follow) return; waiting = false; if (newer) push() })
  // Mitarbeiten: Die Oberfläche beantwortet alles selbst. Gefragt wird erst, wenn sie da ist – ein von Claude gestartetes Fenster lädt noch
  let loaded: () => void = () => undefined
  const there = new Promise<void>(r => { loaded = r }), raw = askWindow(getWin)
  const ask = async <T>(id: number, req: Record<string, unknown>) => { await there; const r = await raw<T | { failed: string }>({ own: true, view: id, ...req }, 25_000); if (r && typeof r === 'object' && 'failed' in r) throw new Error(r.failed); return r as T }
  const desk: LiveDesk = {
    look: id => ask<DeskLook>(id, { op: 'look' }),
    get: (id, have) => ask<DeskState | null>(id, { op: 'take', have }),
    // Nur bei einem anderen Projekt: adopt merkt sich den Stand der Datei, und eine fremde Änderung daran fiele danach nicht mehr auf
    put: async (id, doc, p) => ask<DeskDone>(id, { op: 'put', doc, ...p, file: p.file && (p.first || p.fresh) && await files.adopt(p.file) ? p.file : '', source: p.source && (p.first || p.fresh) && files.near(p.source) ? p.source : '' }),
    pick: id => ask<DeskPick>(id, { op: 'pick' }),
    save: async (id, doc, path) => {
      const r = await ask<{ text: string; file: string; key: number; locked: string } | { other: string }>(id, { op: 'text', doc })
      if ('other' in r) return r
      const to = path || r.file
      if (!to) return { why: 'Das Projekt hat noch keine Datei; path angeben.' }
      if (!path && r.locked) return { why: r.locked }
      const why = await files.save(to, r.text)
      if (why) return { why }
      await ask(id, { op: 'saved', path: to, key: r.key })
      return { file: to }
    },
    show: () => { const w = getWin(); if (!w || w.isDestroyed()) return; if (w.isMinimized()) w.restore(); w.show(); w.focus(); if (!w.isFocused()) w.flashFrame(true) }
  }
  const busy = () => rx?.list().find(m => m.running)?.tool ?? ''
  ipcMain.handle('view:send', (_e, id: unknown, order: unknown) => {
    const o = order as LiveOrder | null
    return typeof id === 'number' && (o?.t === 'note' || o?.t === 'hold' || o?.t === 'join') ? rx?.send(id, o) ?? false : false
  })
  if (!file) return busy
  void startLiveReceiver(file, (id, what) => { if (what === 'peek') { peek(id); return } if (what === 'board' && id === follow) push(); if (what === 'gone' && id === follow) { follow = 0; waiting = newer = false } list() }, { desk })
    .then(r => { rx = r }, e => console.error('Live-Ansicht:', e))
  app.on('browser-window-focus', () => rx?.touch())
  app.on('will-quit', () => { rx?.close(); rx = null })
  return busy
}
