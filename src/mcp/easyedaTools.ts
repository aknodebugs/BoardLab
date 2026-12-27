// EasyEDA Pro und BoardLab im Wechsel: Platine in EasyEDA anlegen und ändern, in BoardLab prüfen, Fehler beheben, wieder prüfen.
// EasyEDA hat das Sagen über die Platine. BoardLab liest sie, prüft und kann Anordnung und Leiterbahnen zurückgeben (easyeda_push).
// Die Werkzeuge stecken im BoardLab-Server, damit der Ablauf in jedem Programm gleich geht, das BoardLab kennt.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { z } from 'zod'
import { compareRounds, copperFor, drcPoints, ercPoints, fromEasy, keepOwn, mil, movedParts, polyFor, sameLayout, toEasy, type EasyDrc, type EasyErc, type EasyPart, type Point, type Round } from '../core/easyeda/wechsel'
import { askStock, stockText, type Catalog } from './stock'
import { runDrc } from '../core/drc'
import { polyArea } from '../core/geom'
import type { Board, Vec2 } from '../core/model'
import { designReviewSplit } from '../core/review/review'
import { buildNetlist } from '../core/schematic/schematic'
import { homeDir, readJson, replaceFile } from '../net/heim'
import { loadBoardFile } from './boardFile'
import type { ToolFn } from './calcTools'
import { Easy, findEasy, HOW, withEasy } from './easyeda/link'
import { BOARD, CHECK, CREATE, FILL, LAYERS, LIST, PUSH, SCHEMATIC, SEARCH, STATE } from './easyeda/scripts'
import { eprj3Board } from './eprj3'
import type { Session } from './session'

const r2 = (v: number) => Math.round(v * 100) / 100, wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const same = (a: string, b: string) => !!a && !!b && normalize(a).toLowerCase() === normalize(b).toLowerCase()
/** Fassung der Projektdateien: Ändert sie sich zwischen Holen und Zurückgeben, hat in EasyEDA jemand gearbeitet */
function stateOf(path: string): string {
  const h = createHash('sha1'), walk = (d: string) => { if (existsSync(d)) for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (/\.(epcb2|esch2)$/i.test(f.name)) h.update(p).update(readFileSync(p)) } }
  for (const d of ['pcb', 'sch']) walk(join(dirname(path), d))
  return h.digest('hex')
}
/** Bis die Projektdateien ruhen: EasyEDA schreibt kurz nach dem Speichern noch */
async function settled(path: string, ms = 6000): Promise<string> { let was = stateOf(path); for (const t0 = Date.now(); Date.now() - t0 < ms;) { await wait(350); const now = stateOf(path); if (now === was) return now; was = now } return was }

interface Memo { path: string; board?: string; round: Round | null; state: string; /** von hier gesetzte Texte: Text, Lage in EasyEDA, x, y */ texts?: [string, number, number, number][] }
const dirOf = (path: string) => join(homeDir(), 'easyeda', createHash('sha1').update(normalize(path).toLowerCase()).digest('hex').slice(0, 16))
const KEEP = 12
/** Sicherung des Projektordners, bevor BoardLab in EasyEDA etwas ändert */
function backup(path: string): string | undefined {
  const z = eprj3Board(path); if (!z) return undefined
  const dir = join(dirOf(path), 'sicherung'), hash = createHash('sha1').update(stateOf(path)).digest('hex').slice(0, 8); mkdirSync(dir, { recursive: true })
  const old = readdirSync(dir).filter(f => f.endsWith('.zip')).sort(), there = old.find(f => f.includes(hash)); if (there) return join(dir, there)
  const d = new Date(), p2 = (n: number) => String(n).padStart(2, '0'), file = join(dir, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}_${hash}.zip`)
  replaceFile(file, z.bytes); for (const f of old.slice(0, Math.max(0, old.length + 1 - KEEP))) rmSync(join(dir, f), { force: true })
  return file
}

type Net = Record<string, string[]>
/** Pins eines Teils; gleiche Namen im selben Netz (oft Dutzende GND) stehen zusammen */
function pinText(l: [string, string, string][]): string[] {
  const m = new Map<string, string[]>(); for (const [n, t, net] of l) { const k = `${t && t !== n ? ` ${t}` : ''}${net ? ` = ${net}` : ''}`, key = k || n; m.set(key, [...(m.get(key) ?? []), n]) }
  return [...m].map(([k, n]) => k === n[0] ? k : n.join(',') + k)
}
interface Placed { ref: string; x: number; y: number; rotation?: number; side?: 'top' | 'bottom' }
interface BoardState { parts: EasyPart[]; tracks: number; vias: number; pours: string[]; inner: number[] }

class Wechsel {
  /** Projekt in EasyEDA, mit dem gerade gearbeitet wird */
  private link: Memo | null = null
  /** Stand, wie er zuletzt aus EasyEDA kam: der gelesene und der im Projekt */
  private pulled: { base: Board; shown: Board; state: string } | null = null
  constructor(private readonly s: Session) {}

  private setLink(path: string, board?: string): Memo {
    if (this.link && same(this.link.path, path)) { if (board && board !== this.link.board) { this.link.board = board; this.pulled = null } return this.link }
    const m = readJson<Memo>(join(dirOf(path), 'stand.json')); this.pulled = null
    return this.link = { path, round: m?.round ?? null, state: m?.state ?? '', ...(m?.texts ? { texts: m.texts } : {}), ...(board ?? m?.board ? { board: board ?? m?.board } : {}) }
  }
  private remember() { if (this.link) try { replaceFile(join(dirOf(this.link.path), 'stand.json'), JSON.stringify(this.link)) } catch (e) { console.error('[BoardLab] EasyEDA-Stand:', e) } }
  /** Verknüpftes Projekt; nach einem Neustart des Servers das offene, wenn es aus einem EasyEDA-Ordner kommt */
  private need(): Memo {
    if (this.link) return this.link
    if (/\.eprj3$/i.test(this.s.file)) return this.setLink(this.s.file)
    throw new Error('Noch kein EasyEDA-Projekt verbunden. easyeda_project mit action "open" und path (.eprj3) oder action "create" und name aufrufen.')
  }
  private async at<T>(run: (e: Easy, session: string, m: Memo) => Promise<T>): Promise<T> {
    const m = this.need(); if (!existsSync(m.path)) { this.link = null; throw new Error(`Das Projekt ${m.path} gibt es nicht mehr.`) }
    return withEasy(async e => run(e, (await e.session(m.path)).id, m))
  }

  async project(a: { action: 'status' | 'create' | 'open' | 'search'; name?: string; path?: string; board?: string; query?: string }) {
    if (a.action === 'status') {
      const exe = findEasy(); if (!exe) return { installed: false, hint: HOW }
      return withEasy(async e => { const l = await e.sessions(); return { installed: true, connected: this.link ? { path: this.link.path, board: this.link.board, round: this.link.round?.n ?? 0 } : null, open_in_easyeda: l.filter(s => s.path).map(s => s.path), next: this.link ? 'easyeda_check prüft den Stand.' : 'action "open" mit einem dieser Pfade oder einer .eprj3-Datei, oder action "create" mit name.' } })
    }
    if (a.action === 'search') {
      if (!a.query?.trim()) throw new Error('search braucht query, z. B. "AMS1117-3.3" oder "10uF 0805".')
      const parts = await this.at(async (e, id) => (await e.invoke<{ lcsc: string }[]>(id, SEARCH, { query: a.query!.trim() }, 30_000)).filter(p => /^C\d+$/.test(p.lcsc)).slice(0, 15))
      const stock = await askStock(parts.map(p => p.lcsc)).catch((): Catalog => ({}))
      return { parts: parts.map(p => ({ ...p, stock: stockText(stock[p.lcsc]) })), hint: 'Mit der LCSC-Nummer (lcsc) in easyeda_schematic setzen. Nur Teile mit ausreichend Bestand nehmen; Gehäuse und Werte vorher mit dem Datenblatt vergleichen.' }
    }
    if (a.action === 'create') {
      const name = a.name?.trim() ?? ''; if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,59}$/.test(name)) throw new Error('create braucht name aus Buchstaben, Ziffern und Bindestrichen (höchstens 60 Zeichen), z. B. "Lampe-V1".')
      return withEasy(async e => {
        // Anlegen in einer unsichtbaren Sitzung: Ein Fenster des Nutzers wechselte sonst das Projekt und verlöre Ungespeichertes
        const tmp = (await e.call<{ sessionId: string }>('open', { headless: true }, 90_000)).sessionId
        let made: { folder: string; name: string }
        try {
          let id = ''
          for (let i = 0; i < 3 && !id; i++) { await wait(1500); const r = await e.invoke<{ id?: string; late?: boolean }>(tmp, CREATE, { name }, 15_000); id = r.id ?? '' }
          if (!id) throw new Error('EasyEDA antwortet beim Anlegen des Projekts nicht. EasyEDA Pro einmal öffnen und noch einmal versuchen.')
          made = await e.invoke(tmp, FILL, { id }, 60_000)
        } finally { await e.call('session.close', { session: tmp, destroy: true }).catch(() => undefined) }
        const leaf = made.name.replace(/^[\\/]+/, ''), path = join(made.folder, leaf, leaf + '.eprj3')
        for (let i = 0; i < 20 && !existsSync(path); i++) await wait(300)
        if (!existsSync(path)) throw new Error(`EasyEDA hat das Projekt angelegt, aber nicht als Projektordner (${path} fehlt). In den Einstellungen von EasyEDA Pro den Betrieb mit lokalen Projekten („Half-Offline") wählen und es in EasyEDA als Projektordner (.eprj3) speichern.`)
        this.setLink(path); this.link!.round = null; const s = await e.session(path)
        return { created: path, ...await e.invoke<object>(s.id, LIST), next: 'easyeda_schematic: Teile mit LCSC-Nummer setzen (parts), danach Pins verbinden (nets).' }
      })
    }
    if (!a.path?.trim()) throw new Error('open braucht path: die .eprj3-Datei im Projektordner von EasyEDA Pro.')
    const path = this.s.files.read(a.path, 'board')
    if (extname(path).toLowerCase() !== '.eprj3') throw new Error(`${basename(path)}: Der Wechsel geht nur mit einem Projektordner (.eprj3), denn nur den halten EasyEDA und die Festplatte gegenseitig aktuell. In EasyEDA Pro das Projekt als .eprj3 speichern. Zum bloßen Prüfen genügt open_project.`)
    this.setLink(path, a.board)
    return this.at(async (e, id, m) => {
      const l = await e.invoke<{ boards: { name: string }[] }>(id, LIST), more = l.boards.length > 1 && !m.board
      if (m.board && !l.boards.some(b => b.name === m.board)) { const n = m.board; m.board = undefined; throw new Error(`Eine Platine „${n}" gibt es im Projekt nicht. Vorhanden: ${l.boards.map(b => b.name).join(', ')}.`) }
      return { opened: path, ...l, round: m.round?.n ?? 0, next: more ? 'Das Projekt enthält mehrere Platinen: open noch einmal mit board aufrufen.' : 'easyeda_check prüft den Stand.' }
    })
  }

  async schematic(a: { parts?: { ref: string; lcsc: string }[]; nets?: Net; remove?: string[]; disconnect?: string[]; unused?: string[]; show?: string[]; all?: boolean }) {
    const changes = !!(a.parts?.length || a.remove?.length || a.disconnect?.length || a.unused?.length || Object.keys(a.nets ?? {}).length)
    const twice = new Map<string, string>(); for (const [n, l] of Object.entries(a.nets ?? {})) { if (!/^[^\s"'\\]{1,60}$/.test(n)) throw new Error(`Netzname „${n}": ohne Leerzeichen und Anführungszeichen, höchstens 60 Zeichen. Nichts geändert.`); for (const p of l) { if (!/^[^.\s]+\..+$/.test(p)) throw new Error(`Pin „${p}": Schreibweise "U1.3" oder "U1.VOUT". Nichts geändert.`); if (twice.has(p) && twice.get(p) !== n) throw new Error(`${p} steht in zwei Netzen (${twice.get(p)} und ${n}). Nichts geändert.`); twice.set(p, n) } }
    return this.at(async (e, id, m) => {
      const saved = changes ? backup(m.path) : undefined
      const r = await e.invoke<{ removed: string[]; placed: string[]; connected: number; unchanged: number; renamed: string[]; problems: string[]; parts: { ref: string; value: string; lcsc: string; pins: [string, string, string][] }[]; erc: EasyErc[] }>(id, SCHEMATIC, { ...a, board: m.board }, 170_000)
      const points = ercPoints(r.erc)
      return {
        ...(r.placed.length ? { placed: r.placed } : {}), ...(r.removed.length ? { removed: r.removed } : {}), connected: r.connected, ...(r.unchanged ? { already_connected: r.unchanged } : {}), ...(r.renamed.length ? { net_changed: r.renamed } : {}), ...(r.problems.length ? { problems: r.problems } : {}),
        ...(r.parts.length ? { pins: Object.fromEntries(r.parts.map(p => [p.ref, { value: p.value, lcsc: p.lcsc, pins: pinText(p.pins) }])) } : {}),
        easyeda_errors: points.filter(p => p.level === 'error').map(p => p.text), easyeda_warnings: points.filter(p => p.level === 'warn').map(p => p.text), ...(saved ? { backup: saved } : {}),
        next: r.problems.length ? 'Zuerst problems klären.' : r.placed.length && !r.connected ? 'Pins mit nets verbinden, freie mit unused kennzeichnen.' : 'Ist der Schaltplan vollständig: easyeda_board mit sync true.'
      }
    })
  }

  async board(a: { sync?: boolean; layers?: number; outline?: { width?: number; height?: number; radius?: number; points?: [number, number][] }; place?: Placed[]; clear?: boolean | string[]; keepouts?: { x: number; y: number; width: number; height: number; parts?: boolean; layer?: string }[]; holes?: { x: number; y: number; diameter: number }[]; texts?: { text: string; x: number; y: number; height?: number; rotation?: number; side?: 'top' | 'bottom' }[]; pours?: { net: string; layer: string }[]; route?: { widths?: Record<string, number>; pairs?: [string, string][]; keep?: boolean } }) {
    if (!a.sync && !a.layers && !a.outline && !a.place?.length && !a.clear && !a.pours?.length && !a.keepouts && !a.holes && !a.texts && !a.route) throw new Error('easyeda_board braucht mindestens eine Angabe: sync, layers, outline, place, clear, keepouts, holes, texts, pours oder route.')
    const free = a.outline?.points; if (a.outline && !free && !(a.outline.width && a.outline.height)) throw new Error('outline braucht width und height oder points.')
    if (free && Math.abs(polyArea(free.map(([x, y]) => ({ x, y })))) < 9) throw new Error('outline.points ergibt keine Fläche.')
    return this.at(async (e, id, m) => {
      // Lagen zuerst: Ihre Kennungen braucht die Kupferfläche
      if (a.layers) await e.invoke(id, LAYERS, { board: m.board, n: a.layers })
      const saved = backup(m.path), before = a.pours?.length || a.route || a.keepouts?.some(k => k.layer) ? await e.invoke<BoardState & { edge: number[] | null }>(id, STATE, { board: m.board }) : null
      const w = a.outline, edge = free ? [mil(Math.min(...free.map(p => p[0]))), -mil(Math.max(...free.map(p => p[1]))), mil(Math.max(...free.map(p => p[0]))), -mil(Math.min(...free.map(p => p[1])))] : w ? [0, -mil(w.height!), mil(w.width!), 0] : before?.edge, inner = before?.inner ?? []
      if (a.pours?.length && !edge) throw new Error('Für eine Kupferfläche fehlt der Umriss der Platine: outline angeben.')
      const layer = (l: string) => { const n = l === 'F.Cu' ? 1 : l === 'B.Cu' ? 2 : inner[Number(/^In(\d+)\.Cu$/.exec(l)?.[1] ?? 0) - 1]; if (!n) throw new Error(`Die Lage ${l} gibt es nicht. Möglich: F.Cu, B.Cu${inner.map((_, i) => `, In${i + 1}.Cu`).join('')}.`); return n }
      const gap = mil(0.5), box = edge && [edge[0] + gap, edge[1] + gap, edge[2] - gap, edge[3] - gap]
      const args = {
        board: m.board, sync: a.sync, clear: a.clear, ...(w ? { outline: free ? { poly: polyFor(free.map(([x, y]) => ({ x, y }))) } : { x: 0, y: 0, w: mil(w.width!), h: mil(w.height!), r: mil(w.radius ?? 0) } } : {}),
        ...(a.texts ? { oldTexts: m.texts ?? [], texts: a.texts.map(t => [t.text, mil(t.x), -mil(t.y), mil(t.height ?? 1), t.side === 'bottom', t.rotation ?? 0] as [string, number, number, number, boolean, number]) } : {}),
        ...(a.holes ? { holes: a.holes.map(h => [mil(h.x), -mil(h.y), mil(h.diameter)]) } : {}),
        ...(a.keepouts ? { keepouts: a.keepouts.map(k => ({ box: [mil(k.x), -mil(k.y + k.height), mil(k.x + k.width), -mil(k.y)], layer: k.layer ? layer(k.layer) : 12, rules: [...(k.parts ? [2] : []), 5, 6, 7, ...(k.layer ? [] : [8])] })) } : {}),
        place: a.place?.map(p => ({ ref: p.ref, ...toEasy(p), ...(p.rotation === undefined ? {} : { rot: ((p.rotation % 360) + 360) % 360 }), ...(p.side ? { layer: p.side === 'bottom' ? 2 : 1 } : {}) })),
        ...(a.pours?.length ? { pours: a.pours.map(p => ({ net: p.net, layer: layer(p.layer), poly: [box![0], box![1], 'L', box![2], box![1], box![2], box![3], box![0], box![3], box![0], box![1]] })) } : {}),
        ...(a.route ? { route: { keep: a.route.keep, config: {
          layers: [{ id: 1, dir: 'H' }, ...inner.map(x => ({ id: x, dir: 'H' })), { id: 2, dir: 'V' }], ...(a.route.keep ? { keepExisting: true } : {}),
          classes: Object.entries(a.route.widths ?? {}).map(([net, mm], i) => ({ name: 'B' + i, nets: [net], width: mil(mm), priority: 20 })), ...(a.route.pairs?.length ? { extraPairs: a.route.pairs.map(([p, n]) => ({ name: p, p, n })) } : {})
        } } } : {}), routeMs: 100_000
      }
      const r = await e.invoke<BoardState & { place?: { moved: number; missing: string[]; locked: string[] }; cleared?: number; routing?: object }>(id, BOARD, args, 170_000)
      if (a.texts) { m.texts = args.texts!.map(t => [t[0], t[4] ? 4 : 3, t[1], t[2]] as [string, number, number, number]); this.remember() }
      const parts = r.parts.map(p => { const at = fromEasy(p.x, p.y), b = p.box, lo = b && fromEasy(b[0], b[3]), hi = b && fromEasy(b[2], b[1]); return { ref: p.ref, x: r2(at.x), y: r2(at.y), rotation: r2(((p.rot % 360) + 360) % 360), ...(p.layer === 2 ? { side: 'bottom' } : {}), ...(lo && hi ? { box: [r2(lo.x), r2(lo.y), r2(hi.x), r2(hi.y)] } : {}), layer: p.layer } })
      const hit: string[] = []; for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const [p, q] = [parts[i], parts[j]]; if (p.box && q.box && p.layer === q.layer && p.box[0] < q.box[2] && q.box[0] < p.box[2] && p.box[1] < q.box[3] && q.box[1] < p.box[3]) hit.push(`${p.ref} und ${q.ref}`) }
      return {
        parts: parts.map(({ layer: _, ...p }) => p), ...(hit.length ? { overlapping: hit } : {}), ...(r.place ? { moved: r.place.moved, ...(r.place.missing.length ? { not_on_board: r.place.missing } : {}), ...(r.place.locked.length ? { locked: r.place.locked } : {}) } : {}), ...(r.cleared !== undefined ? { removed_copper: r.cleared } : {}),
        ...(r.routing ? { routing: r.routing } : {}), tracks: r.tracks, vias: r.vias, pours: r.pours.length, ...(saved ? { backup: saved } : {}), note: 'box = links, oben, rechts, unten in mm, samt Beschriftung.',
        next: hit.length ? 'Teile auseinanderrücken (place), dann route.' : r.tracks ? 'easyeda_check prüft den Stand in BoardLab.' : 'Teile setzen (place), dann entweder hier mit route verlegen, oder easyeda_check, in BoardLab mit route_all verlegen und easyeda_push.'
      }
    })
  }

  /** Stand aus EasyEDA lesen und ins offene Projekt übernehmen */
  private load(m: Memo, state: string): Board {
    const s = this.s, base = loadBoardFile(m.path, m.board), here = !!s.board && same(s.file, m.path)
    // In BoardLab gesetzte Netzklassen und Breiten gelten weiter; die Regeln der Datei nur, solange hier niemand etwas geändert hat
    const old = here ? s.board! : null, mine = old?.rules && JSON.stringify(old.rules) !== JSON.stringify(this.pulled?.base.rules ?? base.rules) ? { rules: old.rules } : {}
    if (old) s.board = { ...keepOwn(old, base), ...mine }; else s.openProject({ path: m.path, ...(m.board ? { board: m.board } : {}) })
    this.pulled = { base, shown: s.board!, state }; m.state = state
    return s.board!
  }
  /** In BoardLab geändert, aber noch nicht in EasyEDA? */
  private unsent(m: Memo): string[] { const p = this.pulled, b = this.s.board; return !p || !b || b === p.shown || !same(this.s.file, m.path) ? [] : sameLayout(b, p.shown) }

  async check(a: { limit?: number; discard?: boolean; boards?: number }) {
    const m = this.need(), lim = a.limit ?? 12, own = this.unsent(m)
    if (own.length && !a.discard) throw new Error(`In BoardLab gibt es Änderungen, die noch nicht in EasyEDA sind: ${own.slice(0, 5).join('; ')}${own.length > 5 ? ' …' : ''}. Zuerst easyeda_push, oder mit discard true verwerfen.`)
    return this.at(async (e, id) => {
      const r = await e.invoke<{ erc: EasyErc[] | null; drc: EasyDrc[] | null; drcTotal?: number; notes: string[] }>(id, CHECK, { board: m.board }, 150_000)
      const b = this.load(m, await settled(m.path)), drc = runDrc(b), at = (p: Vec2) => ({ x: r2(p.x), y: r2(p.y) })
      const points: Point[] = [
        ...drc.violations.map((v): Point => ({ from: 'Regelprüfung', level: v.severity === 'error' ? 'error' : 'warn', text: v.text, at: at(v.at) })),
        ...designReviewSplit(b).open.filter(f => f.severity === 'error' || f.severity === 'warn').map((f): Point => ({ from: 'Schaltung', level: f.severity as 'error' | 'warn', text: f.title, ...(f.at ? { at: at(f.at) } : {}) })),
        ...(b.schematic ? buildNetlist(b.schematic).issues.filter(i => i.level === 'error').map((i): Point => ({ from: 'Schaltplan', level: 'error', text: i.text })) : []),
        ...ercPoints(r.erc ?? []), ...drcPoints(r.drc ?? []).map(p => p.at ? { ...p, at: at(p.at) } : p)
      ]
      const stock = a.boards ? await this.s.askStock(a.boards) : undefined
      for (const t of [...(stock?.short ?? []).map(x => `Nicht genug auf Lager: ${x}`), ...(stock?.nearly_gone ?? []).map(x => `Bestand knapp: ${x}. Ersatz bereithalten`), ...(stock?.does_not_fit ?? [])]) points.push({ from: 'Teilekatalog', level: 'warn', text: t })
      const c = compareRounds(m.round, points), first = !m.round; m.round = c.round; this.remember()
      const run = this.s.runChecks({ limit: 3 }) as { verdict: string; blockers?: string[]; open_points?: string[]; layout_quality: { score: number | null } }
      const order = (l: Point[]) => [...l].sort((x, y) => +(y.level === 'error') - +(x.level === 'error')), view = (l: Point[]) => order(l).slice(0, lim).map(p => ({ from: p.from, level: p.level, text: p.text, ...(p.at ? { at: p.at } : {}) }))
      const errors = [...c.fresh, ...c.stayed].filter(p => p.level === 'error').length, unchecked = [...r.notes, ...(r.erc ? [] : ['Schaltplanprüfung von EasyEDA nicht gelaufen']), ...(r.drc ? [] : ['Platinenprüfung von EasyEDA nicht gelaufen'])]
      const final = !errors && !unchecked.length && run.verdict === 'bestellfertig'
      return {
        round: c.round.n, final, verdict: run.verdict, errors, warnings: c.fresh.length + c.stayed.length - errors, layout_score: run.layout_quality.score, ...(stock ? { stock } : {}),
        ...(first ? {} : { fixed: c.fixed.slice(0, 20), fixed_total: c.fixed.length }), [first ? 'findings' : 'new']: view(c.fresh), ...(c.fresh.length > lim ? { [first ? 'findings_total' : 'new_total']: c.fresh.length } : {}),
        ...(first ? {} : { still_open: view(c.stayed), ...(c.stayed.length > lim ? { still_open_total: c.stayed.length } : {}) }),
        ...(run.blockers?.length ? { blockers: run.blockers } : {}), ...(run.open_points?.length ? { open_points: run.open_points } : {}), ...(unchecked.length ? { not_checked: unchecked } : {}), ...(r.drcTotal && r.drcTotal > 300 ? { easyeda_total: r.drcTotal } : {}),
        next: final ? 'Keine Fehler mehr. release_check zeigt, was der Nutzer vor der Bestellung selbst bestätigt.' : !errors && !unchecked.length && !run.blockers?.length ? 'BoardLab und EasyEDA melden keine Fehler mehr. Was unter open_points steht, verbessern oder dem Nutzer nennen und ihn entscheiden lassen (accept_warning).' : 'Schaltplanfehler mit easyeda_schematic beheben, danach easyeda_board mit sync. Anordnung und Leiterbahnen entweder mit easyeda_board oder in BoardLab (place_parts, route_all) und dann easyeda_push. Danach wieder easyeda_check.'
      }
    })
  }

  async push(a: { what?: ('placement' | 'copper')[]; force?: boolean }) {
    const m = this.need(), p = this.pulled, b = this.s.board, what = a.what ?? ['placement', 'copper']
    if (!p || !b || !same(this.s.file, m.path)) throw new Error('Zuerst easyeda_check aufrufen: BoardLab braucht den Stand aus EasyEDA, um zu sehen, was sich geändert hat.')
    return this.at(async (e, id) => {
      const st = await e.invoke<BoardState>(id, STATE, { board: m.board, save: true }), now = await settled(m.path)
      if (now !== p.state && !a.force) {
        const other = sameLayout(p.base, loadBoardFile(m.path, m.board))
        if (other.length) throw new Error(`Nichts übertragen: In EasyEDA wurde seit dem letzten easyeda_check etwas geändert (${other.slice(0, 4).join('; ')}). Entweder easyeda_check mit discard true (der Stand aus EasyEDA gilt) oder, wenn der Nutzer das will, easyeda_push mit force true (der Stand aus BoardLab gilt).`)
      }
      const known = new Set(p.base.footprints.map(f => f.ref)), all = what.includes('placement') ? movedParts(p.base, b, st.parts) : { parts: [], unknown: [] }, moved = { ...all, unknown: all.unknown.filter(r => !known.has(r)) }, cu = what.includes('copper') ? copperFor(b, st.inner) : null
      const has = new Set(st.pours), pours = (cu ? b.pours ?? [] : []).filter(q => q.net && b.nets[q.net] && !q.trunk && q.outline.length > 2).map(q => ({ net: b.nets[q.net], layer: q.layer === 'F.Cu' ? 1 : q.layer === 'B.Cu' ? 2 : st.inner[Number(/^In(\d+)/.exec(q.layer)?.[1] ?? 0) - 1], poly: polyFor(q.outline) })).filter(q => q.layer && !has.has(`${q.net} ${q.layer}`))
      if (!moved.parts.length && (!cu || !sameLayout(p.base, b, false).length) && !pours.length) return { transferred: false, note: 'BoardLab und EasyEDA stimmen schon überein.', ...(moved.unknown.length ? { only_in_boardlab: moved.unknown } : {}) }
      const saved = backup(m.path)
      const r = await e.invoke<{ place: { moved: number; missing: string[]; locked: string[] }; removed: number; created: number; tracks: number; vias: number }>(id, PUSH, { board: m.board, parts: moved.parts, copper: !!cu, lines: cu?.lines ?? [], vias: cu?.vias ?? [], pours }, 170_000)
      const state = await settled(m.path), back = loadBoardFile(m.path, m.board), diff = sameLayout(b, back, what.includes('placement'), what.includes('copper'))
      const left = unsentRest(b, back, what)
      this.s.board = { ...keepOwn(b, back), ...(b.rules ? { rules: b.rules } : {}) }; this.pulled = { base: back, shown: this.s.board!, state }; m.state = state; this.remember()
      return {
        transferred: true, moved: r.place.moved, ...(cu ? { tracks: r.tracks, vias: r.vias } : {}), ...(pours.length ? { pours: pours.length } : {}), ...(r.place.locked.length ? { locked_in_easyeda: r.place.locked } : {}), ...(moved.unknown.length ? { only_in_boardlab: moved.unknown } : {}),
        ...(cu?.arcs ? { note: `${cu.arcs} Bögen stehen in EasyEDA als kurze Geraden.` } : {}), ...(cu?.skipped.length ? { not_transferred: cu.skipped } : {}), ...(diff.length ? { differs: diff.slice(0, 10) } : { verified: 'Aus EasyEDA zurückgelesen: Lage und Kupfer stimmen.' }), ...(left ? { hint: left } : {}), ...(saved ? { backup: saved } : {}),
        next: 'easyeda_check prüft den neuen Stand auch mit den Regeln von EasyEDA.'
      }
    })
  }
}
/** Was beim Zurücklesen verloren geht, weil es nicht übertragen werden sollte */
function unsentRest(b: Board, back: Board, what: string[]): string {
  const l = [...(what.includes('placement') ? [] : sameLayout(b, back, true, false)), ...(what.includes('copper') ? [] : sameLayout(b, back, false, true))]
  return l.length ? `Nicht übertragen und in BoardLab auf den Stand aus EasyEDA zurückgesetzt: ${l.slice(0, 5).join('; ')}.` : ''
}

const ref = z.string().regex(/^[A-Za-z][\w-]{0,19}$/, 'Bezeichner wie "R1"'), pins = z.array(z.string().max(80)).max(400), xy = z.number().min(-2000).max(2000)
/**
 * Ohne EasyEDA auf dem Rechner wird nur easyeda_project angeboten: Die Liste steht in jedem Gespräch und kostet dort Platz.
 * Gesucht wird beim Start des Servers.
 */
export function registerEasyTools(tool: ToolFn, s: Session) {
  const w = new Wechsel(s)
  tool('easyeda_project', 'EasyEDA Pro: Projekt anlegen (create), öffnen (open), Teile suchen (search), Stand (status).¦ Ablauf im Wechsel: easyeda_schematic → easyeda_board → easyeda_check → Fehler beheben → easyeda_check. Gearbeitet wird im Projektordner (.eprj3), den EasyEDA und die Festplatte gegenseitig aktuell halten. Vor jeder Änderung legt BoardLab eine Sicherung an.', {
    action: z.enum(['status', 'create', 'open', 'search']), name: z.string().optional().describe('¦create: Name aus Buchstaben, Ziffern, Bindestrich'), path: z.string().optional().describe('.eprj3-Datei'), board: z.string().optional().describe('¦open: welche Platine, wenn es mehrere gibt'), query: z.string().max(100).optional().describe('¦search: z. B. "AMS1117-3.3"')
  }, a => w.project(a), 'files')
  if (!findEasy()) return
  tool('easyeda_schematic', 'Schaltplan in EasyEDA ändern; antwortet mit Pins und Fehlern.¦ Teile kommen per LCSC-Nummer, verbunden wird über Netznamen. Ein Pin, der schon in einem Netz hängt, wechselt in das neue. BoardLab sucht für jedes Teil einen freien Platz.', {
    parts: z.array(z.object({ ref, lcsc: z.string().regex(/^C\d{1,12}$/, 'LCSC-Nummer wie "C6186"') }).strict()).max(60).optional().describe('▸neue Teile {ref, lcsc}¦'), nets: z.record(z.string(), pins).optional().describe('{"GND": ["U1.1", "C1.2"]}; statt der Nummer geht der Pinname¦, er trifft alle Pins dieses Namens'),
    unused: pins.optional().describe('Pins mit Absicht frei'), disconnect: pins.optional(), remove: z.array(ref).max(200).optional().describe('¦Teile entfernen'), show: z.array(ref).max(100).optional().describe('Pins dieser Teile zeigen'), all: z.boolean().optional().describe('¦Pins und Netze aller Teile zeigen')
  }, a => w.schematic(a), 'files')
  tool('easyeda_board', 'Platine in EasyEDA ändern. Ecke links oben 0/0.¦ mm, y nach unten. Reihenfolge innerhalb eines Aufrufs: layers, clear, sync, outline, place, keepouts, holes, texts, pours, route.', {
    sync: z.boolean().optional().describe('Schaltplan übernehmen'), layers: z.union([z.literal(2), z.literal(4), z.literal(6), z.literal(8)]).optional().describe('Kupferlagen'),
    outline: z.object({ width: z.number().min(3).max(1000).optional(), height: z.number().min(3).max(1000).optional(), radius: z.number().min(0).max(100).optional().describe('Eckenradius'), points: z.array(z.tuple([xy, xy])).min(3).max(600).optional().describe('freie Form als Vieleck in mm, statt width und height') }).strict().optional().describe('▸{width, height, radius} oder {points: [[x, y], …]}¦; ersetzt den Umriss'),
    place: z.array(z.object({ ref, x: xy, y: xy, rotation: z.number().min(-360).max(360).optional(), side: z.enum(['top', 'bottom']).optional() }).strict()).max(500).optional().describe('▸{ref, x, y, rotation, side}¦'), clear: z.union([z.boolean(), z.array(z.string()).max(300)]).optional().describe('Leiterbahnen und Vias löschen¦: true = alle, sonst Netze'),
    keepouts: z.array(z.object({ x: xy, y: xy, width: z.number().min(0.1).max(1000), height: z.number().min(0.1).max(1000), parts: z.boolean().optional().describe('auch Teile sperren'), layer: z.string().optional().describe('¦nur diese Lage, z. B. "F.Cu"') }).strict()).max(40).optional().describe('▸kupferfreie Rechtecke {x, y, width, height}, z. B. unter einer Antenne¦; ersetzt frühere aus BoardLab'),
    holes: z.array(z.object({ x: xy, y: xy, diameter: z.number().min(0.5).max(10) }).strict()).max(40).optional().describe('▸Befestigungslöcher ohne Kupfer {x, y, diameter}¦; ersetzt frühere aus BoardLab'),
    texts: z.array(z.object({ text: z.string().min(1).max(60), x: xy, y: xy, height: z.number().min(0.7).max(20).optional(), rotation: z.number().min(-360).max(360).optional(), side: z.enum(['top', 'bottom']).optional() }).strict()).max(80).optional().describe('▸Bestückungsdruck {text, x, y, height, rotation, side}, z. B. „CANH" neben der Klemme¦; Lage = Mitte, height Standard 1 mm; ersetzt frühere aus BoardLab'),
    pours: z.array(z.object({ net: z.string(), layer: z.string() }).strict()).max(32).optional().describe('▸Flächen über die ganze Platine {net, layer}¦, z. B. {"net": "GND", "layer": "B.Cu"}'),
    route: z.object({ widths: z.record(z.string(), z.number().min(0.05).max(20)).optional().describe('Netz → Breite in mm'), pairs: z.array(z.array(z.string()).length(2)).max(30).optional().describe('Paare, z. B. [["USB_DP", "USB_DN"]]'), keep: z.boolean().optional().describe('vorhandene Leiterbahnen behalten') }).strict().optional().describe('▸Autorouter von EasyEDA {widths, pairs, keep}¦; route_all von BoardLab und easyeda_push gehen auch')
  }, a => w.board(a as Parameters<Wechsel['board']>[0]), 'files')
  tool('easyeda_check', 'Stand aus EasyEDA holen, in beiden Programmen prüfen, mit der letzten Runde vergleichen: fixed, new, still_open.¦ Danach ist die Platine in BoardLab offen; view_board, run_drc, design_review und alle anderen Werkzeuge arbeiten mit ihr. Eigene Angaben aus BoardLab (Netzklassen, Lagenaufbau, Freigaben, Gehäuse) bleiben erhalten.', {
    limit: z.number().int().min(1).max(60).optional().describe('¦höchstens so viele Befunde je Liste, Standard 12'), discard: z.boolean().optional().describe('Änderungen in BoardLab verwerfen'), boards: z.number().int().min(1).max(100000).optional().describe('Bestand der Teile für so viele Platinen bei JLCPCB abfragen')
  }, a => w.check(a))
  tool('easyeda_push', 'Anordnung und Kupfer aus BoardLab nach EasyEDA übertragen und zurücklesen.¦ Schaltplan, Netze und Bauteile selbst ändert nur easyeda_schematic. In EasyEDA ist es ein Rückgängig-Schritt. Wurde dort inzwischen etwas geändert, überträgt BoardLab nichts und sagt es.', {
    what: z.array(z.enum(['placement', 'copper'])).min(1).optional().describe('¦Standard: beides'), force: z.boolean().optional().describe('¦Änderungen in EasyEDA überschreiben, nur wenn der Nutzer es will')
  }, a => w.push(a), 'replace')
}
