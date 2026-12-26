// Gemeinsame Arbeit am offenen Projekt: ein nachgebildetes Fenster an der echten Leitung (src/net/liveView.ts, gemeinsam.ts) und der
// echte MCP-Server als eigener Prozess. Nichts geht verloren, und nichts wird ohne Zustimmung geändert.
//   npx tsx tests/gemeinsam.ts
import './fixtures/heim'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { givenBoards, replacesProject } from '../src/assistant/entwurf'
import { loadProject, saveProject } from '../src/core/edit/project'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board } from '../src/core/model'
import { appStart } from '../src/mcp/oeffnen'
import type { LiveDesk } from '../src/net/gemeinsam'
import { fromPeek, PeekGate } from '../src/renderer/src/claudePeek'
import { liveFiles, startLiveReceiver, type LiveReceiver } from '../src/net/liveView'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const until = async (f: () => boolean, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await wait(15) } return f() }
const root = mkdtempSync(join(tmpdir(), 'boardlab-gemeinsam-')), work = join(root, 'Projekte')
mkdirSync(work, { recursive: true })
const width = (b: Board | null) => b ? Math.round(b.bbox.maxX - b.bbox.minX) : 0

/** Fenster ohne Oberfläche: besitzt das Projekt, zählt Rückgängig-Schritte wie App.tsx */
class Window {
  board: Board | null = null; clean: Board | null = null; file = ''; doc = 0; version = 0; past: Board[] = []; puts: string[] = []; /** Dateien, die zu einem Stand ohne Projektwechsel genannt wurden (darf es nicht geben) */ stray: string[] = []; saves: string[] = []; shown = 0
  picked = { refs: [] as string[], nets: [] as string[] }
  /** Nutzer tut etwas, nachdem Claude den Stand geholt hat und bevor das Ergebnis ankommt, also während der Rechnung */
  during: (() => void) | null = null
  /** antwortet nicht mehr */
  frozen = false; loading = false
  /** gezeigter Zwischenstand; seen = alle bisher */
  peek: Board | null = null; seen: Board[] = []; ends = 0; gate = new PeekGate(); onPeek: (() => void) | null = null; sources: string[] = []
  given = givenBoards(); rx!: LiveReceiver; id = 0
  static async open(file: string, o: { desk?: boolean } = {}) { const w = new Window(); w.rx = await startLiveReceiver(file, (id, what) => { w.id = id; if (what === 'peek') w.show(w.rx.peek(id)) }, { away: 60_000, ...(o.desk === false ? {} : { desk: w.desk }) }); return w }
  private show(p: { base: number; text: string } | null) {
    const r = this.gate.take(p?.text ?? '', !!p && (this.board ? this.given.same(p.base, this.board) : p.base === -1))
    if (r === 'zeigen') { this.peek = loadProject(p!.text); this.seen.push(this.peek); this.onPeek?.() } else if (r === 'weg') { if (this.peek) this.ends++; this.peek = null }
  }
  get key() { return this.board ? 'd' + this.doc : '' }
  /** Nutzer öffnet ein Projekt */
  load(b: Board, file = '') { this.board = this.clean = b; this.file = file; this.doc++; this.version++; this.past = [] }
  edit(b: Board) { this.past.push(this.board!); this.board = b; this.version++ }
  undo() { this.board = this.past.pop()!; this.version++ }
  get meta() { return this.rx.list()[0] }
  answer(on: 'ja' | 'nein') { return this.rx.send(this.meta.id, { t: 'join', on }) }
  private async hang() { while (this.frozen) await wait(50) }
  desk: LiveDesk = {
    look: async () => { await this.hang(); return { open: !!this.board, busy: this.loading, name: this.board?.name ?? '', doc: this.key } },
    get: async (_id, have) => {
      await this.hang(); const b = this.board; if (!b) return null
      const text = have === this.version || this.given.same(have, b) ? undefined : saveProject(b); this.given.give(this.version, b)
      return { version: this.version, doc: this.key, name: b.name, parts: b.footprints.length, file: this.file, saved: b === this.clean && !!this.file, clean: b === this.clean, ...(text !== undefined ? { text } : {}) }
    },
    put: async (_id, doc, p) => {
      await this.hang(); const d = this.during; this.during = null; d?.(); if (doc !== this.key) return { other: this.board?.name ?? '' }
      const next = loadProject(p.text), swap = !this.board || replacesProject(p); let replaced = false
      if (this.board && this.given.stale(p.base, this.version, this.board)) { if (!swap) return { conflict: true }; replaced = true }
      this.peek = null; if (p.source) this.sources.push(p.source)
      if (p.file && !p.first && !p.fresh) this.stray.push(p.file)
      if (this.board) this.past.push(this.board)
      if (swap) { this.doc++; this.file = p.file ?? ''; this.clean = p.clean || p.saved ? next : null }
      this.board = next; this.version++; this.given.give(this.version, next); this.puts.push(p.tool)
      return { version: this.version, doc: this.key, name: next.name, parts: next.footprints.length, file: this.file, ...(replaced ? { replaced: true as const } : {}) }
    },
    pick: async () => this.picked,
    save: async (_id, doc, path) => {
      if (doc !== this.key) return { other: this.board?.name ?? '' }
      const to = path || this.file; if (!to) return { why: 'keine Datei' }
      writeFileSync(to, saveProject(this.board!)); this.file = to; this.clean = this.board; this.saves.push(to); return { file: to }
    },
    show: () => { this.shown++ }
  }
  close() { this.rx.close() }
}

type Msg = { id?: number; method?: string; result?: { isError?: boolean; content: { type: string; text?: string }[]; tools?: { name: string }[] } }
let serial = 0
class Claude {
  private buf = ''; private n = 0; private open = new Map<number, (m: Msg) => void>(); err = ''
  readonly p: ChildProcess; readonly gone: Promise<unknown>
  constructor(readonly file: string, readonly id = `gemeinsam-${process.pid}-${++serial}`, env: Record<string, string> = {}) {
    this.p = spawn(process.execPath, ['--import', 'tsx', resolve('src/mcp/server.ts'), work], { windowsHide: true, env: { ...process.env, BOARDLAB_HOME: join(root, 'heim'), BOARDLAB_SITZUNG: id, BOARDLAB_LIVE_FILE: file, BOARDLAB_APP: 'aus', BOARDLAB_ZUSTIMMUNG_MS: '1500', BOARDLAB_LIB: resolve('resources/grundbibliothek'), ...env } })
    this.gone = new Promise(r => this.p.on('exit', r)); this.p.stdin!.on('error', () => undefined); this.p.stderr!.on('data', d => { this.err += d })
    this.p.stdout!.setEncoding('utf8').on('data', (d: string) => { this.buf += d; for (let i; (i = this.buf.indexOf('\n')) >= 0;) { const m = JSON.parse(this.buf.slice(0, i)) as Msg; this.buf = this.buf.slice(i + 1); if (m.id !== undefined && !m.method) { this.open.get(m.id)?.(m); this.open.delete(m.id) } } })
  }
  send(o: object) { this.p.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n') }
  ask(method: string, params: object) { const id = ++this.n, r = new Promise<Msg>((res, rej) => { this.open.set(id, res); setTimeout(() => rej(new Error(method + ' ohne Antwort ' + this.err.slice(-400))), 90_000).unref() }); this.send({ id, method, params }); return r }
  async hello() { await this.ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } }); this.send({ method: 'notifications/initialized' }); return this }
  /** all = ganze Antwort samt Vermerken */
  async tool(name: string, args: object = {}) { const m = await this.ask('tools/call', { name, arguments: args }), t = m.result!.content.filter(c => c.type === 'text').map(c => c.text!); let json: any = null; try { json = JSON.parse(t[0]) } catch { /* Meldung */ } return { error: !!m.result!.isError, all: t.join(' | '), json } }
  kill() { this.p.kill('SIGKILL'); return this.gone }
  end() { this.p.stdin!.end(); return this.gone }
}
const mine = (name = 'Lampe', w = 50) => emptyBoard(name, w, 40)
const alone = join(root, 'keins', 'live.json')

try {
  console.log('Leeres Fenster')
  {
    const file = join(root, 'a', 'live.json'), w = await Window.open(file), c = await new Claude(file).hello()
    let r = await c.tool('new_project', { name: 'Uhr', width: 60, height: 40 })
    ok(!r.error && w.board?.name === 'Uhr' && w.meta.joint === 'ja', 'ohne Frage dabei, das neue Projekt steht im Fenster')
    const n = w.past.length; r = await c.tool('set_board_size', { width: 70, height: 40 })
    ok(!r.error && width(w.board) === 70 && w.past.length === n + 1 && width(w.past.at(-1)!) === 60, 'eine Änderung: genau ein Rückgängig-Schritt')
    await c.tool('calc_trace', { current: 2 }); await c.tool('list_nets'); ok(w.past.length === n + 1, 'Nachsehen und Rechnen: keiner')
    w.edit({ ...w.board!, name: 'Uhr vom Nutzer' }); w.picked = { refs: ['R7'], nets: ['GND'] }
    r = await c.tool('project_summary'); ok(r.json.name === 'Uhr vom Nutzer' && r.json.selected_parts[0] === 'R7', 'Der Nutzer ändert zwischen zwei Aufrufen: Claude sieht es, samt Auswahl')
    w.undo(); w.undo(); r = await c.tool('project_summary'); ok(r.json.board.width === 60, 'Rückgängig des Nutzers gilt auch für Claude')
    w.during = () => w.edit({ ...w.board!, name: 'während der Rechnung' })
    r = await c.tool('set_board_size', { width: 90, height: 40 })
    ok(r.error && /Nicht übernommen/.test(r.all) && w.board!.name === 'während der Rechnung' && width(w.board) === 60, 'Der Nutzer ändert während der Rechnung: Seine Änderung gilt')
    r = await c.tool('snapshot', { action: 'list' }); ok(/Ergebnis set_board_size/.test(r.all), 'das Ergebnis liegt als Zwischenstand')
    r = await c.tool('set_board_size', { width: 95, height: 40 }); ok(!r.error && width(w.board) === 95 && w.board!.name === 'während der Rechnung', 'der nächste Aufruf rechnet mit seinem Stand')

    // Gehäuse: steht im Projekt, also sieht das Fenster es sofort und nimmt es mit einem Schritt zurück
    const steps = w.past.length; r = await c.tool('enclosure', { action: 'change', settings: { lid: 'snap', wall: 2.7 } })
    ok(!r.error && w.board!.case?.lid === 'snap' && w.board!.case.wall === 2.7 && w.past.length === steps + 1 && w.puts.at(-1) === 'enclosure', 'Gehäuse geändert: im Fenster zu sehen, ein Rückgängig-Schritt')
    w.edit({ ...w.board!, case: { ...w.board!.case!, wall: 1.8 } }); r = await c.tool('enclosure', { action: 'info' }); ok(r.json?.settings.wall === 1.8 && r.json.settings.lid === 'snap', 'was der Nutzer im Schritt „Gehäuse" ändert, sieht Claude')
    w.undo(); w.undo(); r = await c.tool('enclosure', { action: 'info' }); ok(w.board!.case === undefined && r.json?.settings.lid === 'screw' && r.json.saved_in_project === false, 'Rückgängig nimmt Claudes Gehäuse zurück')

    console.log('Speichern')
    r = await c.tool('save_project'); ok(!r.error && w.saves.length === 1 && existsSync(r.json.saved) && w.file === r.json.saved && w.clean === w.board, 'neues Projekt: Das Fenster schreibt und kennt die Datei danach')
    const own = join(work, 'vom Nutzer.boardlab'); w.load(mine('Eigenes'), own); writeFileSync(own, saveProject(w.board!))
    r = await c.tool('set_board_size', { width: 33, height: 33 })
    ok(r.error && /„Eigenes"/.test(r.all) && /nicht ausgeführt/.test(r.all) && width(w.board) === 50 && w.meta.joint === '', 'Der Nutzer öffnet ein anderes Projekt: Claude ändert nichts und erfährt es')
    await c.tool('schematic_add_part', { symbol: 'Device:R', ref: 'R1', value: '10k' }); r = await c.tool('set_board_size', { width: 34, height: 33 }); ok(!r.error && width(w.board) === 50 && w.meta.joint !== 'frage', 'danach arbeitet er an seiner Kopie, ohne zu fragen')
    const open = c.tool('open_boardlab'); ok(await until(() => w.meta.joint === 'frage') && w.meta.ask.name === 'Eigenes', 'open_boardlab: Die Leiste fragt, mit dem Namen des Projekts')
    w.answer('ja'); r = await open; ok(r.json?.window === true && r.json.project.name === 'Eigenes' && /nicht gespeichert/.test(r.all) && w.shown > 0 && w.puts.length > 0, 'erlaubt: Claude hat das Projekt, seine ungespeicherte Kopie bleibt als Zwischenstand')
    await c.tool('set_board_size', { width: 44, height: 33 }); r = await c.tool('save_project')
    ok(r.json?.saved === own && width(loadProject(readFileSync(own, 'utf8'))) === 44 && w.saves.at(-1) === own, 'Speichern geht in die Datei des Fensters')
    r = await c.tool('save_project', { path: own }); ok(!r.error, 'auch mit ihrem vollen Pfad')
    r = await c.tool('project_summary'); ok(r.json.file === own && !w.stray.length, 'Claude kennt die Datei; sie geht nur bei einem Projektwechsel mit, sonst fiele eine fremde Änderung daran nicht auf')

    console.log('Neustart des Servers')
    const before = w.board; await c.kill(); ok(await until(() => !!w.meta.away) && w.meta.joint === 'ja', 'Server weg: Das Projekt bleibt im Fenster')
    w.edit({ ...before!, name: 'Eigenes, weiter' })
    const d = await new Claude(file, c.id).hello(); r = await d.tool('set_board_size', { width: 45, height: 33 })
    ok(!r.error && w.board!.name === 'Eigenes, weiter' && width(w.board) === 45 && w.rx.list().length === 1, 'dieselbe Kennung: ohne neue Frage weiter, mit der Änderung des Nutzers')
    ok(!/nicht gespeichert: /.test((await d.tool('snapshot', { action: 'list' })).all.replace('nicht gespeichert: während der Rechnung', '')), 'kein überflüssiger Zwischenstand')

    console.log('Der Nutzer beendet die Mitarbeit')
    w.answer('nein'); r = await d.tool('set_board_size', { width: 46, height: 33 })
    ok(!r.error && width(w.board) === 45 && /beendet/.test(r.all), 'das Fenster bleibt, Claude hat eine Kopie und weiß es')

    console.log('Fenster geht mitten in der Rechnung zu')
    const again = d.tool('open_boardlab'); await until(() => w.meta.joint === 'frage'); w.answer('ja'); await again
    w.during = () => w.close(); r = await d.tool('set_board_size', { width: 47, height: 33 })
    ok(!r.error && /Fenster ist zu/.test(r.all), 'Claude erfährt es: ' + r.all.split(' | ').at(-1)!.slice(0, 90))
    r = await d.tool('project_summary'); ok(r.json.board.width === 47 && r.json.name === 'Eigenes, weiter', 'nichts verloren: Stand und Ergebnis sind da')
    r = await d.tool('save_project'); ok(r.error && /überschrieben/.test(r.all) && width(loadProject(readFileSync(own, 'utf8'))) === 44, 'die Datei des Nutzers wird nicht still überschrieben')
    r = await d.tool('save_project', { path: join(work, 'gerettet.boardlab') }); ok(!r.error && existsSync(join(work, 'gerettet.boardlab')), 'eine eigene Datei geht')
    await d.end()
  }

  console.log('Zustimmung')
  {
    const file = join(root, 'b', 'live.json'), w = await Window.open(file), c = await new Claude(file).hello()
    w.load(mine('Privat')); const was = w.board
    let r = await c.tool('project_summary')
    ok(r.error && /„Privat"/.test(r.all) && /Erlauben/.test(r.all) && w.meta.joint === 'frage' && !/50/.test(r.all), 'keine Antwort: Claude bekommt nichts zu sehen und weiß, dass der Nutzer zustimmen muss')
    r = await c.tool('new_project', { name: 'Neu' }); ok(r.error && w.board === was && w.meta.ask.tool === 'new_project', 'auch ein neues Projekt wartet auf die Zustimmung')
    w.answer('ja'); await until(() => w.meta.joint === 'ja'); r = await c.tool('project_summary'); ok(r.json?.name === 'Privat', 'später zugestimmt: Der nächste Aufruf geht')
    r = await c.tool('new_project', { name: 'Neu', width: 20, height: 20 }); ok(!r.error && w.board!.name === 'Neu' && w.past.at(-1) === was, 'das ersetzte Projekt holt Rückgängig zurück')
    await c.end(); ok(await until(() => !w.rx.list().length), 'Gespräch zu Ende: Die Zustimmung ist weg')
    w.load(mine('Privat 2')); const keep = w.board, d = await new Claude(file).hello(), ask = d.tool('new_project', { name: 'Kopie', width: 30, height: 30 })
    await until(() => w.meta?.joint === 'frage'); w.answer('nein'); r = await ask
    ok(!r.error && r.json.name === 'Kopie' && w.board === keep && /eigenen Kopie/.test(r.all), 'abgelehnt: Claude arbeitet an einer eigenen Kopie, das Fenster bleibt')
    r = await d.tool('build_design', { text: 'x' }); ok(w.meta.joint === 'nein' && w.board === keep, 'und fragt nicht noch einmal')
    ok(await until(() => w.rx.frame(w.meta.id)?.name === 'Kopie'), 'zusehen geht dann wie bisher')
    // Zwischen Frage und Antwort öffnet der Nutzer etwas anderes
    const e = await new Claude(file).hello(); const p = e.tool('open_boardlab'); await until(() => w.rx.list().some(m => m.joint === 'frage')); const id = w.rx.list().find(m => m.joint === 'frage')!.id
    w.load(mine('Geheim')); w.rx.send(id, { t: 'join', on: 'ja' }); await wait(100)
    const m = w.rx.list().find(x => x.id === id)!; ok(m.joint === 'frage' && m.ask.name === 'Geheim', '„Erlauben" gilt nur für das Projekt, das in der Frage stand'); await p
    await d.end(); await e.end(); w.close()
  }

  console.log('Unerlaubtes direkt auf der Leitung')
  {
    const file = join(root, 'c', 'live.json'), w = await Window.open(file); w.load(mine('Zu')); const was = w.board
    const { pipe, key } = JSON.parse(readFileSync(liveFiles(file)[0], 'utf8')), s = connect(pipe); let got = ''; s.on('data', d => { got += d }); s.on('error', () => undefined)
    s.write(JSON.stringify({ t: 'hello', key, who: 'x', sid: 'fremd-0001', can: 2 }) + '\n'); await until(() => got.includes('"can"'))
    for (const [n, op, a] of [[1, 'get', { have: -1 }], [2, 'put', { text: saveProject(mine('böse')), tool: 'new_project', fresh: true }], [3, 'save', { path: join(root, 'böse.boardlab') }], [4, 'pick', {}], [5, 'gibtsnicht', {}]]) s.write(JSON.stringify({ t: 'ask', n, op, a }) + '\n')
    await until(() => got.split('"ans"').length === 6)
    ok(got.split('"denied":true').length === 5 && !got.includes('"text"') && w.board === was && !existsSync(join(root, 'böse.boardlab')), 'ohne Zustimmung: nichts lesen, ändern, speichern')
    s.destroy(); w.close()
  }

  console.log('Zwei Fenster')
  {
    const file = join(root, 'd', 'live.json'), a = await Window.open(file), b = await Window.open(file); a.load(mine('Erstes')); await wait(20)
    const c = await new Claude(file).hello(); await until(() => !!a.meta && !!b.meta); b.rx.touch(); await wait(20); a.rx.touch(); await wait(50)
    let r = await c.tool('new_project', { name: 'Hier', width: 20, height: 20 }); ok(r.error && a.meta.joint === 'frage' && b.meta.joint === '', 'gefragt wird das zuletzt benutzte')
    b.rx.touch(); await wait(50); r = await c.tool('new_project', { name: 'Dort', width: 20, height: 20 })
    ok(!r.error && b.board?.name === 'Dort' && a.board!.name === 'Erstes', 'benutzt der Nutzer das andere (leere), geht es dort los')
    a.rx.touch(); await wait(50); await c.tool('set_board_size', { width: 25, height: 20 }); ok(width(b.board) === 25 && a.board!.name === 'Erstes', 'danach bleibt es bei dem gemeinsamen Fenster')
    await c.end(); a.close(); b.close()
  }

  console.log('Fenster kommt erst später')
  {
    const file = join(root, 'e', 'live.json'), c = await new Claude(file).hello()
    let r = await c.tool('new_project', { name: 'Vorher', width: 40, height: 40 }); ok(!r.error && !/BoardLab ist nicht/.test(r.all), 'ohne Fenster und mit abgeschaltetem Start: wie bisher')
    const w = await Window.open(file); await until(() => !!w.meta, 5000); r = await c.tool('set_board_size', { width: 41, height: 40 })
    ok(!r.error && w.board?.name === 'Vorher' && width(w.board) === 41 && w.past.length === 1, 'leer geöffnet: Der Stand erscheint dort, die Änderung als ein Schritt')
    // Fenster reagiert nicht: keine ewige Wartezeit beim Anhalten
    w.during = null; w.frozen = true; const p = c.tool('set_board_size', { width: 42, height: 40 }); await wait(400); const t = Date.now(); w.rx.send(w.meta.id, { t: 'hold', on: 'stop' }); r = await p
    ok(r.error && Date.now() - t < 4000, `hängendes Fenster: Anhalten wirkt nach ${Date.now() - t} ms`); w.frozen = false; w.rx.send(w.meta.id, { t: 'hold', on: '' }); await wait(100)
    r = await c.tool('set_board_size', { width: 43, height: 40 }); ok(!r.error && width(w.board) === 43, 'danach geht es weiter')
    await c.end(); w.close()
  }

  console.log('Große Platine hin und zurück')
  {
    const file = join(root, 'f', 'live.json'), w = await Window.open(file), c = await new Claude(file).hello()
    let r = await c.tool('open_project', { path: 'demo' }); const parts = w.board!.footprints.length, tracks = w.board!.tracks.length
    ok(!r.error && parts > 10 && tracks > 50 && w.clean === w.board, `Demo im Fenster: ${parts} Bauteile, ${tracks} Bahnen, gilt nicht als ungespeichert`)
    w.edit({ ...w.board!, name: 'Demo 2' }); r = await c.tool('set_rules', { clearance: 0.16 }); ok(!r.error && w.board!.rules?.clearance === 0.16 && w.board!.footprints.length === parts && w.board!.tracks.length === tracks && w.board!.name === 'Demo 2', 'nichts geht unterwegs verloren')
    const f = join(work, 'zum Öffnen.boardlab'); writeFileSync(f, saveProject(mine('Zum Öffnen', 22))); r = await c.tool('open_project', { path: f }); ok(!r.error && w.file === f && w.clean === w.board && /nicht gespeichert: Demo 2/.test(r.all), 'geöffnete Projektdatei: Das Fenster kennt sie, das Ungespeicherte davor ist gesichert')
    await c.end(); w.close()
  }

  console.log('Zwischenstände beim Bauen')
  {
    const file = join(root, 'z', 'live.json'), id = `zwischen-${process.pid}`, w = await Window.open(file), wish = { text: '4 Lastausgänge mit je 2 A, 24 V, ESP32-S3, CAN und RS-485', approval: 'decide' }; let c = await new Claude(file, id).hello()
    let r = await c.tool('build_design', wish)
    ok(!r.error && w.seen.length >= 2 && w.seen.some(b => b.footprints.length > 0 && b.tracks.length < w.board!.tracks.length) && !w.peek && w.puts.length === 1 && w.version === 1, `leeres Fenster: ${w.seen.length} Zwischenstände zu sehen, am Ende ein einziger echter Stand`)
    const built = w.board!; w.seen = []; let n = w.past.length; r = await c.tool('auto_place', {})
    ok(!r.error && w.past.length === n + 1 && w.past.at(-1) === built && !w.peek, `Anordnen: ${w.seen.length} Zwischenstände, genau ein Rückgängig-Schritt`)
    // Nutzer greift beim ersten Zwischenstand ein
    let real = w.board!; w.seen = []; n = w.past.length; w.onPeek = () => { w.onPeek = null; w.peek = null; w.gate.stop(); w.edit({ ...real, name: 'vom Nutzer' }) }
    r = await c.tool('route_all', {}); ok(r.error && /Nicht übernommen/.test(r.all) && w.seen.length === 1 && w.board!.name === 'vom Nutzer' && w.past.length === n + 1, 'Der Nutzer ändert etwas: Die Anzeige endet, seine Änderung gilt, das Ergebnis liegt als Zwischenstand')
    // speichern während der Anzeige: der echte Stand
    real = w.board!; const f = join(work, 'mitten.boardlab'); w.onPeek = () => { w.onPeek = null; w.peek = null; w.gate.stop(); writeFileSync(f, saveProject(w.board!)); w.file = f; w.clean = w.board }
    r = await c.tool('route_all', {}); const kept = loadProject(readFileSync(f, 'utf8')); ok(!r.error && kept.tracks.length === real.tracks.length && w.board!.tracks.length !== real.tracks.length, 'Speichern mitten drin schreibt den echten Stand, das Ergebnis kommt danach als Schritt')
    // Anhalten
    real = w.board!; n = w.past.length; w.seen = []; w.onPeek = () => { w.onPeek = null; w.rx.send(w.meta.id, { t: 'hold', on: 'stop' }) }
    r = await c.tool('route_all', {}); ok(r.error && await until(() => !w.peek) && w.board === real && w.past.length === n && w.seen.length > 0, 'Anhalten: Der echte Stand steht wieder da'); w.rx.send(w.meta.id, { t: 'hold', on: '' }); await wait(100)
    // Absturz des Servers
    w.seen = []; const dead = new Promise<void>(done => { w.onPeek = () => { w.onPeek = null; void c.kill().then(() => done()) } }); void c.tool('route_all', {}).catch(() => undefined); await dead
    ok(await until(() => !w.peek && !!w.meta.away) && w.board === real && w.seen.length > 0, 'Absturz mitten drin: ebenso')
    c = await new Claude(file, id).hello(); r = await c.tool('project_summary'); ok(r.json?.board.tracks === real.tracks.length, 'und Claude rechnet danach mit dem echten Stand')
    // Mitarbeit beenden
    w.seen = []; w.onPeek = () => { w.onPeek = null; w.answer('nein') }; r = await c.tool('route_all', {}); ok(!r.error && !w.peek && w.board === real && /eigene Kopie/.test(r.all), 'Mitarbeit beendet: Anzeige weg, Fenster unverändert')
    const again = c.tool('open_boardlab'); await until(() => w.meta.joint === 'frage'); w.answer('ja'); await again
    // Fenster geht zu
    w.onPeek = () => { w.onPeek = null; w.close() }; r = await c.tool('route_all', {}); ok(!r.error && /Fenster ist zu/.test(r.all) && w.board === real, 'Fenster zu: Das Ergebnis bleibt bei Claude')
    await c.end()
    const a = loadProject(saveProject(real)), b = loadProject(saveProject(real))
    ok(fromPeek({ ...a, tracks: a.tracks.slice(1) }, a) && !fromPeek({ ...b, tracks: b.tracks.slice(1) }, a) && !fromPeek(mine(), mine()), 'Bearbeitung aus dem Zwischenstand wird erkannt, eine aus dem echten nicht damit verwechselt')
    const quietly = givenBoards(); quietly.give(3, real); ok(!quietly.stale(3, 4, real) && quietly.stale(3, 4, a), 'gleicher Stand unter neuer Version ist keine Änderung')
  }

  console.log('Ordner für die 3D-Modelle')
  {
    const file = join(root, 'o', 'live.json'), w = await Window.open(file), c = await new Claude(file, `ordner-${process.pid}`).hello(), k = join(work, 'modelle.kicad_pcb')
    writeFileSync(k, '(kicad_pcb (version 20221018) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (gr_rect (start 0 0) (end 30 20) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts")))')
    const r = await c.tool('open_project', { path: k }); await c.tool('set_rules', { clearance: 0.21 })
    ok(!r.error && w.sources.length === 1 && w.sources[0].toLowerCase() === k.toLowerCase(), 'Die geöffnete KiCad-Datei wird genau einmal genannt: beim Öffnen')
    await c.tool('new_project', { name: 'Neu', width: 30, height: 20 }); ok(w.sources.length === 1, 'ein neues Projekt nennt keine')
    await c.end(); w.close()
  }

  console.log('Älteres Gegenüber')
  {
    const file = join(root, 'g', 'live.json'), w = await Window.open(file, { desk: false }), c = await new Claude(file).hello()
    const r = await c.tool('new_project', { name: 'Alt', width: 40, height: 40 }); ok(!r.error && await until(() => w.rx.frame(w.meta?.id)?.name === 'Alt') && !w.board, 'altes Fenster, neuer Server: nur zusehen')
    const x = await c.tool('open_boardlab'); ok(x.json?.window === false && /ältere/.test(x.all), 'open_boardlab sagt, warum'); await c.end(); w.close()
    const n = await Window.open(file), { pipe, key } = JSON.parse(readFileSync(liveFiles(file)[0], 'utf8')), s = connect(pipe); let got = ''; s.on('data', d => { got += d }); s.on('error', () => undefined)
    s.write(JSON.stringify({ t: 'hello', key, who: 'claude-ai', sid: 'alt-server-1' }) + '\n'); await until(() => got !== ''); n.rx.touch()
    s.write(JSON.stringify({ t: 'board', doc: 1, name: 'von alt', parts: 1, text: '{}' }) + '\n' + JSON.stringify({ t: 'ask', n: 1, op: 'get', a: { have: -1 } }) + '\n'); await until(() => n.rx.frame(1)?.name === 'von alt'); await wait(100)
    ok(got === 'ok\n' && n.rx.frame(1)?.name === 'von alt', 'alter Server, neues Fenster: Er bekommt genau das bekannte „ok" und sonst nichts Neues'); s.destroy(); n.close()
  }

  console.log('BoardLab öffnen')
  {
    // Start sofort nach einem Klick auf „Öffnen" im Test ersetzt: ein Skript, das sich in eine Liste einträgt
    const log = join(root, 'starts.txt'), app = join(root, 'app.mjs'); writeFileSync(app, `import{appendFileSync}from'node:fs';appendFileSync(${JSON.stringify(log)},(process.env.ELECTRON_RUN_AS_NODE??'ohne')+'\\n')`)
    const starts = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [], env = { BOARDLAB_APP: app, BOARDLAB_OEFFNEN_MS: '1500', ELECTRON_RUN_AS_NODE: '1' }
    const c = await new Claude(alone, undefined, env).hello()
    await c.tool('calc_trace', { current: 1 }); await c.tool('list_capabilities'); ok(!starts().length, 'Rechnen und Nachschlagen öffnet nichts')
    let r = await c.tool('new_project', { name: 'Eins', width: 30, height: 30 }); ok(!r.error && /nicht aufgegangen/.test(r.all) && r.json.name === 'Eins', 'es meldet sich kein Fenster: Claude arbeitet ohne weiter und sagt es')
    r = await c.tool('new_project', { name: 'Zwei', width: 30, height: 30 }); await c.tool('open_project', { path: 'demo' }); ok(await until(() => starts().length === 1) && !/nicht aufgegangen/.test(r.all), 'der Start wird genau einmal versucht und einmal erwähnt')
    ok(starts()[0] === 'ohne', 'ohne ELECTRON_RUN_AS_NODE')
    await c.kill(); const d = await new Claude(alone, c.id, env).hello(); await d.tool('new_project', { name: 'Drei' }); await wait(300); ok(starts().length === 1, 'auch nach einem Neustart des Servers nicht noch einmal'); await d.end()
    // Das gestartete Fenster meldet sich
    rmSync(join(root, 'heim', 'start.txt'), { force: true })
    const file = join(root, 'h', 'live.json'), e = await new Claude(file, undefined, { ...env, BOARDLAB_OEFFNEN_MS: '15000' }).hello(), p = e.tool('new_project', { name: 'Vier', width: 30, height: 30 })
    await until(() => starts().length === 2); const w = await Window.open(file); r = await p
    ok(!r.error && w.board?.name === 'Vier' && /aufgegangen/.test(r.all), 'das gestartete Fenster ist gleich dabei')
    r = await e.tool('open_boardlab'); await wait(300); ok(r.json.window && w.shown === 1 && starts().length === 2, 'offenes Fenster: nach vorn holen statt ein zweites öffnen')
    await e.end(); w.close()

    const exe = join(root, 'BoardLab', 'BoardLab.exe'), script = join(root, 'BoardLab', 'resources', 'mcp', 'server', 'index.js'), heim = join(root, 'profil'); mkdirSync(join(root, 'BoardLab')); mkdirSync(join(heim, '.boardlab'), { recursive: true }); writeFileSync(exe, '')
    const none = { USERPROFILE: heim }, node = { execPath: process.execPath, script: 'server.ts' }, kept = (app: unknown) => { writeFileSync(join(heim, '.boardlab', 'gemeinsam.json'), JSON.stringify({ app })); return appStart({ env: none, ...node }) }
    if (process.platform === 'win32') {
      const own = appStart({ env: none, execPath: exe, script }); ok(typeof own === 'object' && own.file === exe && !own.args.length, 'installiert: das Programm, aus dem der Server läuft')
      ok(typeof appStart({ env: none, execPath: exe, script: join(root, 'fremd.js') }) === 'string' && typeof appStart({ env: none, ...node }) === 'string', 'sonst keins')
      const k = kept(exe); ok(typeof k === 'object' && k.file === exe, 'als Erweiterung: der Ort, den das Fenster hinterlegt hat')
      ok([join(root, 'app.mjs'), '\\\\rechner\\freigabe\\BoardLab.exe', 'BoardLab.exe', 'C:\\gibt es nicht\\BoardLab.exe', 7].every(x => typeof kept(x) === 'string'), 'kein anderes Programm, kein Netzpfad')
    }
    ok(appStart({ env: { BOARDLAB_APP: 'aus' }, execPath: exe, script }) === '' && appStart({ env: { BOARDLAB_HOME: root }, execPath: exe, script }) === '' && appStart({ env: { BOARDLAB_LIVE_FILE: file }, execPath: exe, script }) === '', 'in Tests nie von selbst')
  }
} catch (e) { ok(false, (e as Error).stack ?? String(e)) }
rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log(failed ? `\n${failed} Fehler` : '\nGemeinsam: alles in Ordnung')
process.exit(failed ? 1 : 0)
