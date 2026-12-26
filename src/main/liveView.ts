// Live zusehen und mitarbeiten im Fenster (und Hinweise, Pause, Anhalten zurück): nimmt die Stände der MCP-Server an, die Claude gestartet hat (src/net/liveView.ts), und reicht den
// Stand der Sitzung weiter, der die Oberfläche folgt. Kommt sie nicht nach, bekommt sie nur den jüngsten.
import { app, ipcMain, type BrowserWindow } from 'electron'
import type { DeskDone, DeskLook, DeskPick, DeskState, FileStamp, LiveDesk } from '../net/gemeinsam'
import { startLiveReceiver, type LiveOrder, type LiveReceiver } from '../net/liveView'
import type { GuardEvents } from './absturz'
import { askWindow, dropAsked } from './askWindow'

/** Projektdateien im Hauptprozess (index.ts) */
export interface ProjectFiles {
  /**
   * Datei, die Claude im Fenster öffnet, vormerken (stamp = Stand, den der Server gelesen hat). Angenommen wird sie, wenn die Oberfläche
   * sie dem Projekt zuordnet (project:attach); sonst bleibt nach withdraw alles, wie es war. '' = geht nicht, 'neuer' = inzwischen geändert
   */
  offer(path: string, stamp: FileStamp | null): Promise<'' | 'ok' | 'neuer'>
  withdraw(path: string): void
  /** So sah die Datei aus, als dieses Fenster sie zuletzt gelesen oder geschrieben hat */
  stamp(path: string): FileStamp | null
  /** Platine, die Claude im Fenster öffnet: Neben ihr liegende 3D-Modelle dürfen geladen werden, wie bei einer vom Nutzer geöffneten */
  near(path: string): boolean
  /**
   * schreiben, wenn kein anderer die Datei offen oder inzwischen geändert hat; sonst der Grund. had = die Fassung davor ist schon gesichert;
   * sonst wird sie es zuerst, und geht das nicht, bleibt die Datei, wie sie ist. before = es wurde eine gesichert, lost = Sichern ging nicht
   */
  save(path: string, text: string, had: boolean): Promise<{ before: boolean } | { why: string; lost?: true }>
}

/** Rückgabe: busy = Werkzeug, an dem Claude gerade arbeitet ('' = keins); down/back für den Schutz vor Abstürzen (absturz.ts) */
export function setupLiveView(getWin: () => BrowserWindow | null, file: string, files: ProjectFiles): { busy: () => string } & GuardEvents {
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
  ipcMain.handle('view:list', () => {
    // Neu geladen: Was dort offen war, ist weg, und die Kennungen beginnen von vorn. Keine Zustimmung gilt weiter
    dropAsked('Die Oberfläche von BoardLab hat neu geladen.'); rx?.reloaded()
    down = ''; loaded(); drawing = more = 0; follow = 0; waiting = newer = false; return rx?.list() ?? [] })
  ipcMain.handle('view:follow', (_e, id: unknown) => { follow = typeof id === 'number' ? id : 0; waiting = newer = false; push() })
  ipcMain.on('view:done', (_e, id: unknown) => { if (id !== follow) return; waiting = false; if (newer) push() })
  // Mitarbeiten: Die Oberfläche beantwortet alles selbst. Gefragt wird erst, wenn sie da ist – ein von Claude gestartetes Fenster lädt noch
  let loaded: () => void = () => undefined, down = ''
  const there = new Promise<void>(r => { loaded = r }), raw = askWindow(getWin)
  const ask = async <T>(id: number, req: Record<string, unknown>) => { if (down) throw new Error(down); await there; if (down) throw new Error(down); const r = await raw<T | { failed: string }>({ own: true, view: id, ...req }, 25_000); if (r && typeof r === 'object' && 'failed' in r) throw new Error(r.failed); return r as T }
  const desk: LiveDesk = {
    look: id => ask<DeskLook>(id, { op: 'look' }),
    get: async (id, have) => { const s = await ask<DeskState | null>(id, { op: 'take', have }), at = s?.file ? files.stamp(s.file) : null; return s && at ? { ...s, stamp: at } : s },
    // Nur bei einem anderen Projekt: Sonst bekäme die Datei einen neuen Vergleichsstand, und eine fremde Änderung daran fiele nicht mehr auf
    put: async (id, doc, p) => {
      const other = !!(p.first || p.fresh), { stamp, ...rest } = p, took = p.file && other ? await files.offer(p.file, stamp ?? null) : '', file = took ? p.file! : ''
      try {
        const r = await ask<DeskDone>(id, { op: 'put', doc, ...rest, file, ...(took === 'neuer' ? { saved: false, clean: false } : {}), source: other ? p.source ?? '' : '' })
        // erst jetzt: Ein abgelehnter Stand darf nichts freigeben
        if ('version' in r && other && p.source) files.near(p.source)
        return r
      } finally { if (file) files.withdraw(file) }
    },
    pick: (id, doc) => ask<DeskPick | { other: string }>(id, { op: 'pick', doc }),
    save: async (id, doc, path, had) => {
      const r = await ask<{ text: string; file: string; key: number; locked: string } | { other: string }>(id, { op: 'text', doc })
      if ('other' in r) return r
      const to = path || r.file
      if (!to) return { why: 'Das Projekt hat noch keine Datei; path angeben.' }
      if (!path && r.locked) return { why: r.locked }
      const done = await files.save(to, r.text, had(to))
      if ('why' in done) { if (done.lost) await ask(id, { op: 'told', text: `Claude wollte speichern. ${done.why}` }).catch(() => undefined); return { why: done.why } }
      await ask(id, { op: 'saved', path: to, key: r.key, before: done.before })
      return { file: to }
    },
    show: () => { const w = getWin(); if (!w || w.isDestroyed()) return; if (w.isMinimized()) w.restore(); w.show(); w.focus(); if (!w.isFocused()) w.flashFrame(true) }
  }
  const busy = () => rx?.list().find(m => m.running)?.tool ?? ''
  // Die Oberfläche meldet jedes andere Projekt, das dort offen ist: Zustimmung und Leiste folgen sofort
  ipcMain.on('view:doc', (_e, doc: unknown, by: unknown) => { if (typeof doc === 'string') rx?.opened(doc, typeof by === 'number' ? by : 0) })
  ipcMain.handle('view:send', (_e, id: unknown, order: unknown) => {
    const o = order as LiveOrder | null
    // Ein Hinweis gehört entweder zum freigegebenen Projekt (das prüft rx.send) oder zum Stand, den das Fenster von dieser Sitzung zeigt
    if (o?.t === 'note' && typeof o.doc !== 'string' && id !== follow) return false
    if (o?.t === 'join' && o.on === 'ja' && typeof o.n !== 'number') return false
    return typeof id === 'number' && (o?.t === 'note' || o?.t === 'hold' || o?.t === 'join') ? rx?.send(id, o) ?? false : false
  })
  const guard = {
    busy,
    // Offene Fragen gleich beantworten, sonst wartete Claude auf eine Oberfläche, die es nicht mehr gibt
    down: (why: string, dead: boolean) => { down = why; dropAsked(why); if (dead) { follow = drawing = more = 0; waiting = newer = false; rx?.reloaded('absturz') } },
    back: () => { down = '' }
  }
  if (!file) return guard
  void startLiveReceiver(file, (id, what) => { if (what === 'peek') { peek(id); return } if (what === 'board' && id === follow) push(); if (what === 'gone' && id === follow) { follow = 0; waiting = newer = false } list() }, { desk })
    .then(r => { rx = r }, e => console.error('Live-Ansicht:', e))
  app.on('browser-window-focus', () => rx?.touch())
  app.on('will-quit', () => { rx?.close(); rx = null })
  return guard
}
