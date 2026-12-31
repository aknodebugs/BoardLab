import { contextBridge, ipcRenderer, webUtils } from 'electron'

type BoardFile = { name: string; path: string; bytes: Uint8Array; project?: string; rules?: string; schematic?: string } | null
// Lebenszeichen auf Nachfrage (src/main/absturz.ts)
ipcRenderer.on('app:ping', (_e, n: number) => ipcRenderer.send('app:pong', n))
contextBridge.exposeInMainWorld('boardlab', {
  // Gemerktes der Oberfläche, gemeinsam für alle Fenster (src/main/gemerkt.ts). Lesen wartet auf die Antwort: Die Oberfläche braucht es vor dem ersten Bild
  gemerkt: {
    all: (): unknown => ipcRenderer.sendSync('gemerkt:all') ?? {},
    one: (key: string): unknown => ipcRenderer.sendSync('gemerkt:one', key),
    set: (key: string, value: string | null) => ipcRenderer.send('gemerkt:set', key, value)
  },
  openBoard: (): Promise<BoardFile> => ipcRenderer.invoke('board:open'),
  initialBoard: (): Promise<BoardFile> => ipcRenderer.invoke('board:initial'),
  pickBoard: (): Promise<BoardFile> => ipcRenderer.invoke('board:pick'),
  // Verbund aus mehreren Platinen (src/main/systemFiles.ts)
  system: {
    open: (): Promise<unknown> => ipcRenderer.invoke('system:open'),
    save: (path: string | null, name: string, text: string, near?: string): Promise<unknown> => ipcRenderer.invoke('system:save', path, name, text, near),
    allow: (path: string): Promise<boolean> => ipcRenderer.invoke('system:allow', path),
    times: (paths: string[]): Promise<unknown> => ipcRenderer.invoke('system:times', paths)
  },
  // Platine gehört einem anderen Programm: nachladen, sobald dort gespeichert ist, und Stellen in EasyEDA zeigen (src/main/quelle.ts)
  easy: {
    status: (): Promise<unknown> => ipcRenderer.invoke('easy:status'),
    open: (path: string): Promise<BoardFile> => ipcRenderer.invoke('easy:open', path),
    pick: (): Promise<BoardFile> => ipcRenderer.invoke('easy:pick'),
    front: (path: string): Promise<boolean> => ipcRenderer.invoke('easy:front', path),
    show: (path: string, at: { x: number; y: number; r?: number; board?: string }): Promise<unknown> => ipcRenderer.invoke('easy:show', path, at)
  },
  source: {
    stamp: (path: string): Promise<string | null> => ipcRenderer.invoke('source:stamp', path),
    read: (path: string): Promise<{ file: BoardFile; stamp: string } | null> => ipcRenderer.invoke('source:read', path),
    rounds: (path: string, value?: unknown): Promise<unknown> => ipcRenderer.invoke('source:rounds', path, value)
  },
  readBoard: (path: string): Promise<BoardFile> => ipcRenderer.invoke('board:read', path),
  // 3D-Modelle neben der geöffneten Platine; droppedBoard meldet eine hineingezogene Datei an und nennt ihren Pfad
  nearModel: (board: string, rel: string): Promise<{ bytes?: Uint8Array; error?: string } | null> => ipcRenderer.invoke('board:model', board, rel),
  droppedBoard: (file: File): Promise<string | null> => ipcRenderer.invoke('board:dropped', webUtils.getPathForFile(file)),
  readDropped: (path: string): Promise<BoardFile> => ipcRenderer.invoke('board:readDropped', path),
  /** Das Laufwerk der Bibliothek antwortet wieder: Es gilt jetzt der eingestellte Ordner */
  onLibraryChange: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('library:changed', h); return () => { ipcRenderer.removeListener('library:changed', h) } },
  libraryInfo: (): Promise<{ dir: string; found: boolean; grund?: boolean; waits?: string }> => ipcRenderer.invoke('library:info'),
  chooseLibrary: (): Promise<{ dir: string; found: boolean; grund?: boolean } | null> => ipcRenderer.invoke('library:choose'),
  openDatasheet: (code: string): Promise<string> => ipcRenderer.invoke('datasheet:open', code),
  saveFile: (name: string, content: string, isDataUrl = false): Promise<string | false> => ipcRenderer.invoke('file:save', name, content, isDataUrl),
  saveKicad: (name: string, pcb: string, project: string): Promise<{ name: string; project: boolean } | null> => ipcRenderer.invoke('file:saveKicad', name, pcb, project),
  // Vorhandenes arduino-cli zum Übersetzen von Sketchen (src/main/arduino.ts)
  arduino: {
    stand: (chip?: string): Promise<unknown> => ipcRenderer.invoke('arduino:stand', chip),
    uebersetze: (a: { src: string; chip: string; takt: number }): Promise<unknown> => ipcRenderer.invoke('arduino:uebersetze', a),
    abbrechen: (): Promise<void> => ipcRenderer.invoke('arduino:abbrechen')
  },
  savePdf: (name: string, html: string): Promise<boolean> => ipcRenderer.invoke('file:pdf', name, html),
  // Projektdatei: direkt in die bekannte Datei speichern, „Speichern unter …", Sperre auf dem Netzlaufwerk
  project: {
    attach: (path: string | null, back?: unknown, opened?: boolean): Promise<unknown> => ipcRenderer.invoke('project:attach', path, back, opened),
    /** Vergleichsstand der Datei (src/main/fileState.ts); geht mit einem Projekt mit, zu dem Strg+Z zurückkehrt */
    stamp: (path: string): Promise<unknown> => ipcRenderer.invoke('project:stamp', path),
    save: (path: string, content: string): Promise<unknown> => ipcRenderer.invoke('project:save', path, content),
    saveAs: (name: string, content: string): Promise<unknown> => ipcRenderer.invoke('project:saveAs', name, content),
    /** Beim Speichern steht gerade ein Fenster vor dem Nutzer: Es dauert, weil er überlegt, nicht weil das Laufwerk hängt */
    onAsks: (cb: (on: boolean) => void) => { const h = (_e: unknown, on: boolean) => cb(on); ipcRenderer.on('project:asks', h); return () => { ipcRenderer.removeListener('project:asks', h) } },
    /** Zum Öffnen gelesene Datei noch einmal, falls sie sich seitdem geändert hat; sonst null */
    again: (path: string): Promise<unknown> => ipcRenderer.invoke('board:again', path)
  },
  // Fenster schließen: Die Oberfläche speichert zu Ende, fragt nach Ungespeichertem und sagt dann, ob es zugehen darf (src/main/schliessen.ts)
  window: {
    onClose: (cb: () => Promise<boolean>) => {
      let busy = false
      // Steht die Frage schon da, genügt das Lebenszeichen
      const h = () => { ipcRenderer.send('app:close-heard'); if (busy) return; busy = true; void cb().catch(() => false).then(yes => { busy = false; ipcRenderer.send('app:close-answer', yes) }) }
      ipcRenderer.on('app:close', h); ipcRenderer.send('app:ready', true)
      return () => { ipcRenderer.removeListener('app:close', h); ipcRenderer.send('app:ready', false) }
    },
    onSecure: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('app:secure', h); return () => { ipcRenderer.removeListener('app:secure', h) } }
  },
  backup: {
    write: (name: string, text: string, slot?: 'last' | 'parked'): Promise<void> => ipcRenderer.invoke('backup:write', name, text, slot),
    read: (slot?: 'last' | 'parked'): Promise<{ name: string; time: number; text: string } | null> => ipcRenderer.invoke('backup:read', slot),
    clear: (slot?: 'last' | 'parked'): Promise<void> => ipcRenderer.invoke('backup:clear', slot),
    /** Ablage: beiseitegelegte Projekte (src/main/backupStore.ts) */
    shelf: () => ipcRenderer.invoke('backup:shelf'),
    shelve: (name: string, text: string, claude: boolean, left?: boolean): Promise<string[]> => ipcRenderer.invoke('backup:shelve', name, text, claude, left),
    dropSame: (text: string): Promise<void> => ipcRenderer.invoke('backup:dropSame', text),
    putAside: (): Promise<void> => ipcRenderer.invoke('backup:putAside'),
    fromShelf: (id: string) => ipcRenderer.invoke('backup:fromShelf', id),
    dropShelf: (id: string): Promise<void> => ipcRenderer.invoke('backup:dropShelf', id),
    /** Fassungen, die Claude beim Speichern ersetzt hat */
    befores: () => ipcRenderer.invoke('backup:befores'),
    fromBefore: (id: string) => ipcRenderer.invoke('backup:fromBefore', id),
    dropBefore: (id: string): Promise<void> => ipcRenderer.invoke('backup:dropBefore', id),
    onChange: (cb: () => void) => { const h = () => cb(); ipcRenderer.on('backup:changed', h); return () => { ipcRenderer.removeListener('backup:changed', h) } }
  },
  // Assistent: Gespräch mit Claude Code (Abo des Nutzers) und Live-Zugriff auf das offene Projekt
  chat: {
    status: (): Promise<unknown> => ipcRenderer.invoke('chat:status'),
    send: (text: string, resume?: string, model?: string): Promise<boolean> => ipcRenderer.invoke('chat:send', text, resume, model),
    stop: (): Promise<void> => ipcRenderer.invoke('chat:stop'),
    answer: (id: string, text: string): Promise<void> => ipcRenderer.invoke('chat:answer', id, text),
    onEvent: (cb: (ev: unknown) => void) => { const h = (_e: unknown, ev: unknown) => cb(ev); ipcRenderer.on('chat:event', h); return () => { ipcRenderer.removeListener('chat:event', h) } },
    // Lokale KI einrichten: Rechner prüfen, Ollama installieren/starten, Modell laden
    localInfo: (): Promise<unknown> => ipcRenderer.invoke('local:info'),
    localSetup: (model: string): Promise<unknown> => ipcRenderer.invoke('local:setup', model),
    localCancel: (): Promise<void> => ipcRenderer.invoke('local:cancel'),
    onLocalProgress: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('local:progress', h); return () => { ipcRenderer.removeListener('local:progress', h) } },
    tune: (choice: string): Promise<unknown> => ipcRenderer.invoke('local:tune', choice),
    tuneStop: (): Promise<void> => ipcRenderer.invoke('local:tuneStop'),
    tuneState: (): Promise<unknown> => ipcRenderer.invoke('local:tuneState'),
    tuneForget: (key: string): Promise<void> => ipcRenderer.invoke('local:tuneForget', key),
    entwurfStart: (text: string, choice: string, folder?: string): Promise<unknown> => ipcRenderer.invoke('entwurf:start', text, choice, folder),
    entwurfAnswer: (id: string, text: string): Promise<void> => ipcRenderer.invoke('entwurf:answer', id, text),
    entwurfNote: (text: string): Promise<boolean> => ipcRenderer.invoke('entwurf:note', text),
    entwurfRevise: (note: string, choice: string): Promise<unknown> => ipcRenderer.invoke('entwurf:revise', note, choice),
    entwurfStop: (): Promise<void> => ipcRenderer.invoke('entwurf:stop'),
    entwurfOpen: (): Promise<string> => ipcRenderer.invoke('entwurf:open'),
    entwurfState: (): Promise<unknown> => ipcRenderer.invoke('entwurf:state'),
    onEntwurfProgress: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('entwurf:progress', h); return () => { ipcRenderer.removeListener('entwurf:progress', h) } },
    onEntwurfAsk: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('entwurf:ask', h); return () => { ipcRenderer.removeListener('entwurf:ask', h) } },
    wissenState: (): Promise<unknown> => ipcRenderer.invoke('wissen:state'),
    wissenLearn: (choice: string, mode: string): Promise<unknown> => ipcRenderer.invoke('wissen:learn', choice, mode),
    wissenStop: (): Promise<void> => ipcRenderer.invoke('wissen:stop'),
    wissenAdd: (title: string, text: string): Promise<unknown> => ipcRenderer.invoke('wissen:add', title, text),
    wissenCorrect: (question: string, answer: string, correction: string): Promise<unknown> => ipcRenderer.invoke('wissen:correct', question, answer, correction),
    wissenRemove: (id: string): Promise<void> => ipcRenderer.invoke('wissen:remove', id),
    wissenSearch: (q: string): Promise<unknown> => ipcRenderer.invoke('wissen:search', q),
    wissenForget: (model: string): Promise<void> => ipcRenderer.invoke('wissen:forget', model),
    wissenPullEmbed: (): Promise<unknown> => ipcRenderer.invoke('wissen:pullEmbed'),
    onWissenProgress: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('wissen:progress', h); return () => { ipcRenderer.removeListener('wissen:progress', h) } },
    onWissenPull: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('wissen:pull', h); return () => { ipcRenderer.removeListener('wissen:pull', h) } },
    onTuneProgress: (cb: (p: unknown) => void) => { const h = (_e: unknown, p: unknown) => cb(p); ipcRenderer.on('local:tuneProgress', h); return () => { ipcRenderer.removeListener('local:tuneProgress', h) } }
  },
  // Update von GitHub: suchen, laden, prüfen, installieren (Ablauf und Zugang liegen im Hauptprozess)
  update: {
    status: (): Promise<unknown> => ipcRenderer.invoke('update:status'),
    check: (): Promise<unknown> => ipcRenderer.invoke('update:check'),
    start: (when: 'now' | 'quit'): Promise<unknown> => ipcRenderer.invoke('update:start', when),
    cancel: (): Promise<unknown> => ipcRenderer.invoke('update:cancel'),
    skip: (version: string): Promise<unknown> => ipcRenderer.invoke('update:skip', version),
    unskip: (): Promise<unknown> => ipcRenderer.invoke('update:unskip'),
    install: (): Promise<unknown> => ipcRenderer.invoke('update:install'),
    later: (): Promise<unknown> => ipcRenderer.invoke('update:later'),
    seen: (): Promise<unknown> => ipcRenderer.invoke('update:seen'),
    runInstaller: (): Promise<string> => ipcRenderer.invoke('update:runInstaller'),
    settings: (): Promise<unknown> => ipcRenderer.invoke('update:settings'),
    setSettings: (p: { auto?: boolean; prerelease?: boolean; token?: string | null }): Promise<unknown> => ipcRenderer.invoke('update:setSettings', p),
    onChange: (cb: (s: unknown) => void) => { const h = (_e: unknown, s: unknown) => cb(s); ipcRenderer.on('update:changed', h); return () => { ipcRenderer.removeListener('update:changed', h) } },
    /** Vor der Installation: Oberfläche sichert Ungespeichertes und meldet 'saved', 'clean' oder 'failed' */
    onFlush: (cb: () => Promise<'saved' | 'clean' | 'failed'>) => {
      const h = (_e: unknown, id: number) => { void cb().catch(() => 'failed' as const).then(r => ipcRenderer.send('update:flushed', id, r)) }
      ipcRenderer.on('update:flush', h); return () => { ipcRenderer.removeListener('update:flush', h) }
    }
  },
  // „KI verbinden (MCP)": Eintrag in den gefundenen KI-Programmen, Adresse für andere (src/main/claudeIpc.ts)
  claude: {
    status: (): Promise<unknown> => ipcRenderer.invoke('claude:status'),
    connect: (id: string, seen: string): Promise<unknown> => ipcRenderer.invoke('claude:connect', id, seen),
    disconnect: (id: string, seen: string): Promise<unknown> => ipcRenderer.invoke('claude:disconnect', id, seen),
    folder: (id: string, seen: string, remove?: string): Promise<unknown> => ipcRenderer.invoke('claude:folder', id, seen, remove),
    test: (id: string): Promise<unknown> => ipcRenderer.invoke('claude:test', id),
    copy: (how?: unknown): Promise<unknown> => ipcRenderer.invoke('claude:copy', how === 'auftrag' ? 'auftrag' : undefined),
    access: (how?: unknown): Promise<unknown> => ipcRenderer.invoke('claude:access', how),
    accessCopy: (what: unknown): Promise<boolean> => ipcRenderer.invoke('claude:accessCopy', what),
    saveBundle: (): Promise<string | null> => ipcRenderer.invoke('claude:saveBundle'),
    openBundle: (): Promise<string> => ipcRenderer.invoke('claude:openBundle'),
    reveal: (file: string): Promise<boolean> => ipcRenderer.invoke('claude:reveal', file)
  },
  // Live zusehen, während Claude außerhalb mit den BoardLab-Werkzeugen arbeitet (src/main/liveView.ts)
  view: {
    list: (): Promise<unknown> => ipcRenderer.invoke('view:list'),
    follow: (id: number): Promise<void> => ipcRenderer.invoke('view:follow', id),
    done: (id: number) => ipcRenderer.send('view:done', id),
    /** Kennung des offenen Projekts, bei jedem Wechsel */
    doc: (doc: string, by?: number) => ipcRenderer.send('view:doc', doc, by),
    /** Hinweis, Pause oder Anhalten an Claude; false = gerade nicht verbunden */
    send: (id: number, order: unknown): Promise<boolean> => ipcRenderer.invoke('view:send', id, order),
    onList: (cb: (l: unknown) => void) => { const h = (_e: unknown, l: unknown) => cb(l); ipcRenderer.on('view:list', h); return () => { ipcRenderer.removeListener('view:list', h) } },
    onBoard: (cb: (f: unknown) => void) => { const h = (_e: unknown, f: unknown) => cb(f); ipcRenderer.on('view:board', h); return () => { ipcRenderer.removeListener('view:board', h) } },
    /** Zwischenstand der gemeinsamen Arbeit; peeked = gezeichnet, der nächste darf kommen */
    onPeek: (cb: (f: unknown) => void) => { const h = (_e: unknown, f: unknown) => cb(f); ipcRenderer.on('view:peek', h); return () => { ipcRenderer.removeListener('view:peek', h) } },
    peeked: () => ipcRenderer.send('view:peeked')
  },
  live: {
    onRequest: (cb: (req: unknown) => void) => { const h = (_e: unknown, req: unknown) => cb(req); ipcRenderer.on('live:req', h); return () => { ipcRenderer.removeListener('live:req', h) } },
    reply: (id: number, payload: unknown) => ipcRenderer.send('live:res', id, payload)
  }
})
