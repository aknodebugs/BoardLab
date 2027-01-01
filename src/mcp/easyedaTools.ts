// EasyEDA Pro und BoardLab im Wechsel: Platine in EasyEDA anlegen und ändern, in BoardLab prüfen, Fehler beheben, wieder prüfen.
// EasyEDA hat das Sagen über die Platine: Dort entsteht sie, dort wird sie geändert. BoardLab liest, prüft und nennt die Änderung (fixes).
// Eigene Anordnung und Leiterbahnen gibt es nur zurück (easyeda_push), wenn der Nutzer das ausdrücklich will.
// Die Werkzeuge stecken im BoardLab-Server, damit der Ablauf in jedem Programm gleich geht, das BoardLab kennt.
import { AI_REVIEW } from '../core/review/reviewDone'
import { createHash, randomInt } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { z } from 'zod'
import { allChanges, arcsFor, compareRounds, copperFor, cutOff, drcPoints, ercPoints, fromEasy, carryOver, inputsOf, withInputs, keepBuild, keepOwn, looseTerminals, mil, movedParts, otherChanges, ownChanges, polyFor, sameBoard, sameLayout, toEasy, type Restored, type EasyDrc, type EasyErc, type EasyPart, type Inputs, type Point, type Round } from '../core/easyeda/wechsel'
import { pruneLoose } from '../core/edit/route/tidy'
import { pairKind } from '../core/edit/pairKinds'
import { badNets, checkWish, closeGaps, copperChange, copperNets, dropSnaps, easeCopper, editCopper, joinPlanes, noteForEasy, padVias, planeLayer, planeNets, skewNets, stepForEasy, unswapLayers, widenTracks, type CopperEdit } from '../core/easyeda/kupfer'
import { askStock, learnKept, OFF_NOTE, stockOff, stockText, type Catalog } from './stock'
import { runDrc } from '../core/drc'
import { polyArea } from '../core/geom'
import type { Board, Pour, Vec2 } from '../core/model'
import { suggestPairs } from '../core/edit/lengths'
import { guessPairs } from '../core/edit/pairGuess'
import { opinionShort } from './quality'
import { critique } from '../core/quality/critique'
import { releaseState } from '../core/quality/release'
import { refilled } from '../core/review/limits'
import { rulesOf } from '../core/rules'
import { designReviewSplit } from '../core/review/review'
import { buildNetlist } from '../core/schematic/schematic'
import { homeDir, readJson, replaceFile } from '../net/heim'
import { loadBoardFile } from './boardFile'
import type { ToolFn } from './calcTools'
import { besidesCopper, boardIn, brokenElsewhere, brokenText, BUSY_ELSEWHERE, copperOf, doubts, elsewhere, markOf, putBack, RESTORE, runningText, sameSheets, type Done, type Mark, type Work } from './easyedaHeil'
import { Easy, EasyError, findEasy, HOW, withEasy, workOf } from './easyeda/link'
import { BOARD, CHECK, CREATE, DRAW, FILL, LAYERS, LIST, PUSH, ROUTE, SCHEMATIC, SEARCH, SHOW, STATE } from './easyeda/scripts'
import { boardPoints, spot } from '../core/easyeda/punkte'
import { cuts, clip, few } from './fit'
import { dirOf, kiFiles, settled, stateOf } from '../easyeda/stand'
import { eprj3Board } from './eprj3'
import type { Session } from './session'

const r2 = (v: number) => Math.round(v * 100) / 100, wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const same = (a: string, b: string) => !!a && !!b && normalize(a).toLowerCase() === normalize(b).toLowerCase()

interface PastRound { n: number; at: number; errors: number; warnings: number; score: number | null; /** Sekunden seit der Runde davor */ took?: number; /** Modell, wenn die KI es nennt */ model?: string }
interface Memo { path: string; board?: string; /** Name der einzigen Platine, solange es nur eine gab: Kommt eine zweite dazu, ist klar, wem dieser Stand gehört */ sole?: string; round: Round | null; state: string; /** Vorgaben des Nutzers zu dieser Platine */ inputs?: Inputs; /** von hier gesetzte Texte: Text, Lage in EasyEDA, x, y */ texts?: [string, number, number, number][]; /** laufender Auftrag des Autorouters und was danach noch zu tun ist */ job?: { id: string; planes: string[]; pairs: string[][]; round: number; /** Paare, die als einzelne Bahnen verlegt sind */ single?: string[]; /** Paare des Nutzers, die nicht aufgelöst wurden */ mine?: string[]; /** Sicherung von vor dem Verlegen */ backup?: string; widths?: Record<string, number>; at: number; /** Beginn der laufenden Runde des Autorouters */ since?: number; /** letzter Aufruf dazu */ seen?: number; /** dieser Schritt des Feinschliffs ist schon einmal gescheitert */ tried?: number; /** Schritte, die zweimal scheiterten */ failed?: string[]; /** Netze, deren Kupfer nicht mehr so lag, wie gelesen */ moved?: string[]; /** Netze, die wegen keep nicht breiter wurden */ narrow?: string[]; /** schnelle Stufe zuerst, danach nur die fehlerhaften Netze gründlich */ fast?: true; /** vorhandene Bahnen sollten bleiben */ keep?: true; /** Netze, die vor dem Verlegen schon Leiterbahnen hatten: Bei keep nimmt die Nacharbeit sie nicht zurück */ held?: string[]; /** Verlegt ist, der Feinschliff läuft: nächster Schritt */ after?: number; tight?: string[]; /** Netze mit gesperrtem Kupfer, die der Feinschliff ausgelassen hat */ locked?: string[]; /** Zeit abgelaufen: Was offen ist, bleibt offen */ late?: true }; /** Differenzpaare, die BoardLab in EasyEDA angemeldet hat (Namen); nur die löst es wieder auf */ made?: string[]; /** unsichtbare Sitzung, die BoardLab selbst geöffnet hat, weil das Fenster nicht fertig lud */ hidden?: string; /** die gezählte Runde beruht auf einer beschädigten Datei */ half?: boolean; /** Dateistand, der als unvollständig abgewiesen wurde: Beim zweiten Mal ist er wirklich beschädigt */ torn?: string; /** in der unsichtbaren Sitzung läuft gerade ein Werkzeug (Zeit des letzten Lebenszeichens) */ using?: number; /** Verlauf der Runden */ past?: PastRound[]; /** Beginn der laufenden Runde */ began?: number; /** angefangene Änderung in EasyEDA (easyedaHeil.ts) */ open?: Work<RouteWish, SetupWish>; done?: Done; /** Stand vor der letzten Änderung von hier */ saved?: string; /** Stand nach ihr: Nur wenn er noch so daliegt, spielt BoardLab von selbst zurück */ mark?: Mark; /** Fenster, die BoardLab selbst geöffnet hat: Nur die darf es zum Zurückspielen schließen */ windows?: string[] }
const standFile = (board: string) => `stand-${createHash('sha1').update(board).digest('hex').slice(0, 8)}.json`
/** So viele Sicherungen bleiben, zusammen höchstens so groß; die jüngste immer */
const KEEP = 12, KEEP_MAX = 1e9
/** Sicherung des Projektordners, bevor BoardLab in EasyEDA etwas ändert */
function backup(path: string): string | undefined {
  const z = eprj3Board(path, 1); if (!z) return undefined
  const dir = join(dirOf(path), 'sicherung'), hash = createHash('sha1').update(stateOf(path)).digest('hex').slice(0, 8); mkdirSync(dir, { recursive: true })
  const old = readdirSync(dir).filter(f => f.endsWith('.zip')).sort(), there = old.find(f => f.includes(hash)); if (there) return join(dir, there)
  const d = new Date(), p2 = (n: number) => String(n).padStart(2, '0'), file = join(dir, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}_${hash}.zip`)
  replaceFile(file, z.bytes); let sum = z.bytes.length
  // Eine Sicherung, auf die sich ein Vermerk stützt, bleibt immer
  const held = new Set(kiFiles(path).flatMap(f => { const m = readJson<Memo>(f); return [m?.open?.backup, m?.job?.backup, m?.saved] }).filter(Boolean).map(f => basename(f!)))
  old.reverse().forEach((f, i) => { const p = join(dir, f); sum += statSync(p).size; if ((i + 2 > KEEP || sum > KEEP_MAX) && !held.has(f)) rmSync(p, { force: true }) })
  return file
}

type Net = Record<string, string[]>
/** Pins eines Teils; gleiche Namen im selben Netz (oft Dutzende GND) stehen zusammen */
function pinText(l: [string, string, string][]): string[] {
  const m = new Map<string, string[]>(); for (const [n, t, net] of l) { const k = `${t && t !== n ? ` ${t}` : ''}${net ? ` = ${net}` : ''}`, key = k || n; m.set(key, [...(m.get(key) ?? []), n]) }
  return [...m].map(([k, n]) => k === n[0] ? k : n.join(',') + k)
}
const PIN = /^[^.\s]+\..+$/
/** "U1.41,40,1" und "U1.41,40,1 GND" (so stehen Pins mit gleichem Namen in pins) meinen mehrere Pins */
const eachPin = (key: string): string[] => { const i = key.indexOf('.'), head = key.slice(i + 1).trim().split(' ')[0]; return head.includes(',') ? head.split(',').filter(Boolean).map(n => key.slice(0, i + 1) + n) : [key] }
/** Der Aufruf endet vorher und sagt, was fehlt: Der MCP-Baukasten wartet von Haus aus 60 s auf ein Werkzeug (DEFAULT_REQUEST_TIMEOUT_MSEC), die Prüfung am Ende braucht davon auch etwas */
const BUDGET = 40_000, PEEK = 5000
/** So oft wird nachgearbeitet, wenn der Autorouter von EasyEDA Netze offen oder zu dicht lässt */
const REWORK = 2
/** Ab so vielen offenen Verbindungen erst die schnelle Stufe: Die gründliche allein wurde bei 230 nach 83 Minuten nicht fertig, zusammen brauchen sie knapp 4 (gemessen 28.12.2026) */
/** Anfang des Ordnernamens für Kopien zum Nachprüfen */
const COPY = 'boardlab-pruefung-'
const BIG = 90
/** Dauert die gründliche Stufe bei einer kleineren Platine länger, geht es genauso weiter; nach LATE ist in jedem Fall Schluss */
const SLOW = 240_000, LATE = 1_200_000
/** Bringt BoardLab das Verlegen allein zu Ende, dann in Stücken dieser Länge: Dazwischen kommen andere Aufrufe dran */
const SLICE = 5000
/** Kommt nach dem letzten Aufruf so lange keiner mehr, macht BoardLab allein weiter: Bis dahin fehlen auf der Platine Leiterbahnen */
const ALONE = 45_000
/** Geht der Server zu Ende, bekommt das Verlegen noch so lange; danach wird die Sicherung zurückgespielt */
const HURRY = 20_000
const BUS_PAIR = /^(can|rs485)$/i
interface RouteWish { widths?: Record<string, number>; pairs?: [string, string][]; keep?: boolean; stop?: boolean }
type SetupWish = Omit<Parameters<Wechsel['board']>[0], 'route'>
interface Placed { ref: string; x: number; y: number; rotation?: number; side?: 'top' | 'bottom' }
/** Was beim Löschen stehen blieb, nach Grund */
type Kept = Partial<Record<'locked' | 'blind_vias' | 'part_vias', number>>
const keptText = (k: Kept) => [k.locked && `${k.locked} gesperrte Leiterbahnen oder Vias (Sperre in EasyEDA lösen, wenn sie weg sollen)`, k.blind_vias && `${k.blind_vias} Vias, die nicht durch die ganze Platine gehen (BoardLab kann sie dort nicht anlegen)`, k.part_vias && `${k.part_vias} Vias, die zu einem Bauteil gehören`].filter(Boolean).join('; ')
interface BoardState { parts: EasyPart[]; tracks: number; vias: number; pours: string[]; inner: number[] }

/** Werkzeuge, die Schaltplan, Anordnung oder Kupfer ändern: gesperrt, solange die offene Platine zu EasyEDA gehört. Regeln, Freigaben, Prüfungen und Export bleiben frei */
export const EASY_LOCKED = new Set(['set_layers', 'add_inner_planes', 'place_block', 'schematic_add_part', 'schematic_connect', 'schematic_disconnect', 'schematic_mark_unconnected', 'schematic_set_part', 'schematic_remove_part', 'schematic_apply', 'renumber_refs', 'sync_to_board', 'set_part_fields', 'move_component', 'auto_place', 'place_parts', 'set_board_size', 'set_outline', 'add_hole', 'add_pour', 'route_all', 'reroute_nets', 'add_track', 'remove_tracks', 'add_via', 'add_test_point', 'add_fiducials', 'tidy_silk', 'add_text', 'finish_copper'])

class Wechsel {
  /** Projekt in EasyEDA, mit dem gerade gearbeitet wird */
  private link: Memo | null = null
  /** Stand, wie er zuletzt aus EasyEDA kam: der gelesene und der im Projekt */
  private pulled: { base: Board; shown: Board; state: string; /** zuletzt auf Vorgaben angesehen */ told?: Board } | null = null
  /** turn: hinter den laufenden Aufrufen einreihen */
  constructor(private readonly s: Session, private readonly turn: (run: () => Promise<unknown>) => unknown = run => run()) {}
  private reading = false
  /** Eingetragene Spannungen, Ströme und Lagenaufbau gehören zum Projekt: Eine neue Sitzung prüft sonst ohne sie weiter und meldet weniger */
  keepInputs(b: Board) {
    const p = this.pulled, m = this.link; if (this.reading || !p || !m || !this.own(m.path) || p.told === b) return
    const was = p.told ?? p.shown; p.told = b
    if ((['netVolts', 'plugs', 'loadCases', 'stackup', 'copperThickness', 'thickness', 'pairTargets', 'judged', 'measured', 'rules'] as const).every(k => was[k] === b[k])) return
    const i = this.withWaiting(inputsOf(b, p.base, m.inputs), m); if (JSON.stringify(i) === JSON.stringify(m.inputs)) return
    m.inputs = i; this.remember()
  }

  /** Vorgaben ohne erkennbares Netz bleiben bei den gespeicherten, auch wenn sich daneben etwas ändert */
  private withWaiting(i: Inputs | undefined, m: Memo): Inputs | undefined { const w = m.inputs?.waiting; return w ? { ...i, waiting: w } : i }

  /** Platine, deren Stand gerade im BoardLab-Projekt steht: Ein EasyEDA-Projekt kann zwei enthalten */
  private loaded: { docs: number; path: string; board?: string } | null = null

  /** Runden und gesetzte Texte gehören zu einer Platine, nicht zum Projekt. stand.json merkt sich, welche zuletzt dran war */
  private memo(path: string, board?: string): Memo {
    const last = readJson<Memo>(join(dirOf(path), 'stand.json')), name = board ?? last?.board, m = name ? readJson<Memo>(join(dirOf(path), standFile(name))) ?? (last && (last.board ?? last.sole ?? name) === name ? last : null) : last
    // Alles übernehmen statt aufzählen: Ein vergessenes Feld ginge beim nächsten Speichern verloren
    const { path: _, board: __, sole, ...rest } = m ?? {} as Partial<Memo>
    return { ...rest, path, round: rest.round ?? null, state: rest.state ?? '', ...(!name && sole ? { sole } : {}), ...(name ? { board: name } : {}) }
  }
  /** Nur wenn der Nutzer es ausdrücklich will, ändert BoardLab hier selbst (easyeda_project open mit boardlab_edits) */
  private free = false
  /** Das offene Projekt ist diese EasyEDA-Platine, auch wenn der Stand inzwischen als .boardlab gespeichert ist */
  private own(path: string): boolean { return !!this.s.board && (same(this.s.file, path) || !!this.loaded && this.loaded.docs === this.s.docs && same(this.loaded.path, path)) }
  /** Gehört das offene Projekt zu EasyEDA, ändert BoardLab es nicht: Sonst laufen zwei Stände auseinander */
  lock(tool: string): string | undefined {
    if (this.free || !EASY_LOCKED.has(tool) || !this.s.board || !(this.loaded?.docs === this.s.docs || /\.eprj3$/i.test(this.s.file))) return undefined
    return `${tool} ändert hier nichts: Diese Platine gehört zu EasyEDA und wird dort geändert, BoardLab prüft sie nur. ${/^schematic_|^place_block$|^set_part|^renumber/.test(tool) ? 'Teile und Netze: easyeda_schematic.' : /^add_test_point$|^add_fiducials$|^tidy_silk$/.test(tool) ? 'Prüfpunkte, Passermarken und Beschriftung legt der Nutzer in EasyEDA selbst an, Texte gehen mit easyeda_board.' : 'Teile setzen, verlegen, einzelne Bahnen und Vias, Umriss, Löcher, Texte und Flächen: easyeda_board.'} Danach easyeda_check. Will der Nutzer ausdrücklich, dass BoardLab es selbst macht: easyeda_project mit action "open", path und boardlab_edits true.`
  }
  private setLink(path: string, board?: string): Memo {
    if (this.link && same(this.link.path, path) && (!board || board === this.link.board)) return this.link
    this.pulled = null; this.s.easyRound = undefined; this.link = this.mine && same(this.mine.path, path) && (!board || board === this.mine.board) ? this.mine : this.memo(path, board); this.known(); return this.link
  }
  /** Am selben Pfad neu angelegt: Vorgaben, Runden und Urteile des gelöschten Projekts gelten nicht */
  private fresh(path: string) { this.link = { path, round: null, state: '' }; this.pulled = null; this.known(); this.remember() }
  /** must: Ohne den Vermerk darf nichts geschehen */
  private remember(must = false) { if (this.link) try { const t = JSON.stringify(this.link), name = this.link.board ?? this.link.sole; for (const f of ['stand.json', ...(name ? [standFile(name)] : [])]) replaceFile(join(dirOf(this.link.path), f), t) } catch (e) { console.error('[BoardLab] EasyEDA-Stand:', e); if (must) throw new Error(`Nichts geändert: BoardLab kann sich nicht merken, was es in EasyEDA tut (${(e as Error).message}). Ohne das wäre die Platine nach einem Abbruch nicht wiederherzustellen. Ist der Datenträger voll oder der Ordner ${dirOf(this.link.path)} schreibgeschützt?`) } }

  // ---------- Angefangenes zu Ende bringen (easyedaHeil.ts) ----------
  /** Platine, an der dieser Server gerade etwas angefangen hat */
  private mine: Memo | null = null
  private timer?: NodeJS.Timeout
  /** Was zurückzunehmen ist, wenn die Antwort auf Aufruf n doch niemand gelesen hat: Der Abbruch kann noch kommen, wenn sie schon unterwegs ist */
  private readonly unread = new Map<number, (() => void)[]>()
  private ifUnread(n: number, undo: () => void) { if (!n) return; this.unread.set(n, [...this.unread.get(n) ?? [], undo]); for (const k of this.unread.keys()) if (this.unread.size > 20) this.unread.delete(k); else break }
  /** Aufruf n ist abgebrochen (server.ts). Kommt das vor seinem Ende an, weiß es end() schon */
  unheard(n: number) { const l = this.unread.get(n); this.unread.delete(n); for (const f of l ?? []) f() }
  /** Merken, dass etwas zu Ende ist. Gesagt wird es nur, wenn die Antwort darauf niemand liest */
  private finished(m: Memo, text: string, result?: object) {
    const d: Done = { text, ...(result ? { result } : {}) }; m.done = d
    if (!this.alone && !this.s.unheard?.()) { d.heard = true; this.ifUnread(this.s.call ?? 0, () => { if (m.done === d) { delete d.heard; this.keep(m) } }) }
  }
  private keep(m: Memo) { const l = this.link; this.link = m; this.remember(); this.link = l }
  /** Der Server geht zu Ende: bis dahin fertig oder zurück */
  private hurry = 0
  /** Es rechnet niemand mehr mit einer Antwort: kein Projekt neu öffnen */
  private alone = false
  /** Dieser Vermerk ist im Gespräch schon genannt */
  private said = 0
  /** Welches Projekt dran ist, übersteht einen Neustart des Rechenteils (sitzung.ts) */
  private known() { this.s.easy = this.link ? { path: this.link.path, ...(this.link.board ? { board: this.link.board } : {}), ...(this.free ? { free: true } : {}) } : undefined }
  /** Hat ein anderer Server am selben Projekt weitergearbeitet, gilt dessen Vermerk */
  private sync(m: Memo) {
    const d = readJson<Memo>(join(dirOf(m.path), m.board ? standFile(m.board) : 'stand.json')), other = (w?: Work) => !!w && w.pid !== process.pid
    if (d && (other(d.open) || other(m.open))) { m.open = d.open; m.job = d.job; m.done = d.done; m.saved = d.saved; m.mark = d.mark }
  }
  /** Vor dem ersten Eingriff: merken, was geschieht. Ab hier bricht den Aufruf niemand mehr ab (server.ts) */
  private start(m: Memo, what: string, saved: string | undefined, more: Pick<Work<RouteWish, SetupWish>, 'wish' | 'setup' | 'again'> = {}) {
    if (elsewhere(m.open)) throw new Error(BUSY_ELSEWHERE)
    const mark = markOf(m.path); this.s.hold?.(true, true); this.mine = m; m.mark = mark; m.done = undefined; m.saved = saved ?? m.saved; m.open = { what, at: Date.now(), pid: process.pid, seen: Date.now(), ...(saved ? { backup: saved } : {}), ...more }
    try { this.remember(true) } catch (e) { m.open = undefined; this.mine = null; this.s.hold?.(false, false); throw e }
  }
  /** Nach einem eigenen Eingriff: So liegt es jetzt da. foreign: Dabei kam etwas mit, das nicht von BoardLab ist */
  private async marked(m: Memo, foreign = false) { await settled(m.path); m.mark = markOf(m.path); if (foreign && m.open) m.open.mixed = true; const l = this.link; this.link = m; this.remember(); this.link = l }
  /** Die Platine ist wieder heil. text: für den nächsten Aufruf, falls auf diesen niemand mehr wartet */
  private end(m: Memo, text?: string, result?: object) {
    this.finished(m, text ?? `${m.open?.what ?? 'Die letzte Änderung'} in EasyEDA ist zu Ende geführt, obwohl der Aufruf abgebrochen wurde.${m.saved ? ` Zurück zum Stand davor: ${RESTORE}.` : ''}`, result)
    m.open = undefined; m.job = undefined; if (this.mine === m) this.mine = null; this.remember()
  }
  /** Ein Eingriff, den EasyEDA in einem Stück ausführt */
  private async once<T>(m: Memo, what: string, saved: string | undefined, run: () => Promise<T>): Promise<T> {
    this.start(m, what, saved)
    try { const r = await run(); await this.marked(m); this.end(m); return r } catch (x) {
      // Hat EasyEDA selbst abgelehnt, ist sein Schritt vorbei. Riss die Leitung ab, weiß niemand, wie weit es kam: Der Vermerk bleibt
      const e = x as Error, open = m.open
      if (x instanceof EasyError) this.end(m, `${what} in EasyEDA ist gescheitert: ${e.message}`); else { this.mine = null; this.said = open?.at ?? 0 }
      throw new Error(`${e.message}${saved ? ` Die Sicherung von vorher: ${saved}, zurück geht es mit ${RESTORE}.` : ''}`)
    }
  }
  /** Vor einer Änderung: Was unterbrochen ist, muss erst geklärt sein. Ist es kein Verlegen, genügt es, das einmal gesagt zu haben */
  private clear(m: Memo) {
    this.sync(m); const w = m.open; if (!w) return
    if (elsewhere(w)) throw new Error(BUSY_ELSEWHERE)
    if (!w.wish && this.said === w.at) return
    this.said = w.at; throw new Error(`Nichts geändert. ${w.wish && this.mine === m ? `${runningText(w)} Danach geht es weiter.` : brokenText(w)}`)
  }
  /** Für die nächste Antwort, gleich welchen Werkzeugs */
  news(n = 0): string[] {
    const m = this.link; if (!m) return []
    const d = m.done; if (d && !d.told && !d.heard) { d.told = true; this.remember(); this.ifUnread(n, () => { if (m.done === d) { delete d.told; this.keep(m) } }); return [d.text] }
    const w = m.open; if (!w || w.at === this.said || elsewhere(w) || this.mine === m && !w.left) return []
    this.said = w.at; this.ifUnread(n, () => { this.said = 0 }); return [this.mine === m ? runningText(w) : brokenText(w)]
  }
  /** Nach jedem Aufruf: Fehlt auf der Platine noch etwas, geht es weiter, sobald niemand mehr fragt */
  settle() {
    const m = this.mine, w = m?.open; clearTimeout(this.timer); this.s.hold?.(false, !!w?.wish); if (!m || !w?.wish) return
    if (this.s.unheard?.() && !w.left) { w.left = true; const l = this.link; this.link = m; this.remember(); this.link = l }
    this.timer = setTimeout(() => void this.turn(() => this.tend()), this.hurry ? 0 : w.left ? 300 : ALONE)
  }
  /** Der Server geht zu Ende (server.ts) */
  leave() { this.hurry ||= Date.now() + HURRY; if (this.mine) this.settle() }
  /** Nach einem Neustart des Rechenteils: das Projekt von eben, und was darin angefangen war, geht weiter. Zweimal, dann entscheidet die KI */
  resume() {
    const k = this.s.easy; if (!k || !existsSync(k.path)) return
    this.free = !!k.free; const m = this.setLink(k.path, k.board), w = m.open; if (!w?.wish || w.pid !== process.pid || (w.again ?? 0) >= 2) return
    w.again = (w.again ?? 0) + 1; w.left = true; w.seen = Date.now(); this.mine = m; this.remember(); this.settle()
  }
  /** Ein Stück weiter verlegen, ohne dass jemand darauf wartet */
  private async tend() {
    const m = this.mine, was = this.link; if (!m?.open?.wish) return
    this.link = m; this.alone = true
    try {
      if (this.hurry && Date.now() > this.hurry) {
        const x = await this.at((e, id, m) => this.undo(e, id, m, 'Das Verlegen in EasyEDA war beim Ende von BoardLab noch nicht fertig.'))
        // Nicht zurückgespielt: Es bleibt unterbrochen, der nächste Aufruf nennt es
        if (!m.open) { m.done = { text: x.message }; this.remember() }
        return
      }
      await this.route({}, BUDGET - SLICE)
    } catch (x) {
      console.error('[BoardLab] EasyEDA, Verlegen im Hintergrund:', x)
      // Zurückgespielt oder zu Ende: end() hat es vermerkt. Sonst liegt es an EasyEDA: nicht im Kreis versuchen, sondern sagen
      if (m.open) { m.open.pid = 0; this.mine = null; this.said = 0; this.remember() } else if (m.done) { m.done.text = `Das Verlegen in EasyEDA ist gescheitert. ${(x as Error).message}`; this.remember() }
    } finally { this.alone = false; if (was && was !== m) this.link = was; this.settle() }
  }
  /** Platine wieder auf den Stand der Sicherung bringen. Reicht Kupfer und Anordnung, geschieht es im Editor, sonst über die Dateien. begin: unmittelbar vor der ersten Änderung */
  private async back(e: Easy, id: string, m: Memo, file: string, begin: () => void = () => undefined): Promise<{ tracks: number }> {
    const own = m.hidden === id || !!m.windows?.includes(id), was = boardIn(file, m.path, m.board), sheets = sameSheets(file, m.path); let why = sheets ? [] : ['Schaltplan'], begun = false
    const go = () => { if (!begun) { begun = true; begin() } }
    if (was && sheets) {
      let now = loadBoardFile(m.path, m.board); why = otherChanges(was, now); const to = copperOf(now, was); if (!to) why.push('Netze')
      // Bögen zeichnet der Editor als kurze Geraden: über die Dateien kommen sie genau zurück
      if (!why.length && !(own && was.tracks.some(t => t.m) && sameLayout(was, now, false).length)) {
        go(); const st = await e.invoke<BoardState>(id, STATE, { board: m.board }), p = movedParts(now, was, st.parts)
        if (p.parts.length) { await e.invoke(id, PUSH, { board: m.board, parts: p.parts, copper: false, lines: [], vias: [], pours: [] }, 170_000); await settled(m.path); now = loadBoardFile(m.path, m.board) }
        await this.draw(e, id, m, st.inner, now, copperOf(now, was)!); await settled(m.path); why = sameLayout(was, loadBoardFile(m.path, m.board)); if (!why.length) return { tracks: was.tracks.length }
      }
    }
    if (!own) throw new Error(`Zurückzuspielen ist auch: ${few(why, 4, '; ')}. Das geht nur, wenn EasyEDA das Projekt nicht offen hat, und dieses Fenster hat der Nutzer geöffnet. Ihn bitten, das Projekt in EasyEDA zu schließen, dann ${RESTORE} noch einmal. Oder von Hand: Projekt schließen und die Dateien aus ${file} in den Projektordner legen.`)
    go(); await e.call('session.close', { session: id, destroy: true }); putBack(file, m.path)
    const hidden = m.hidden === id, n = await e.session(m.path, hidden); if (hidden) m.hidden = n.id; else m.windows = [...m.windows ?? [], n.id].slice(-6); this.windows.add(n.id)
    if (!sameSheets(file, m.path) || was && allChanges(was, loadBoardFile(m.path, m.board)).length) throw new Error(`Die Sicherung ist zurückgelegt, aber der Projektordner stimmt noch nicht damit überein. In EasyEDA nachsehen. Sicherung: ${file}`)
    return { tracks: was?.tracks.length ?? 0 }
  }
  /** Das Verlegen geht nicht weiter: Lagen vorher Leiterbahnen, liegen sie danach wieder da */
  private async undo(e: Easy, id: string, m: Memo, text: string): Promise<Error> {
    const file = m.open?.backup ?? m.job?.backup, note = file ? ` Die Sicherung von vorher: ${file}` : ''
    // Stand des Editors auf die Platte: Was der Nutzer nicht gespeichert hat, sähe sonst niemand
    if (m.job && m.job.after === undefined) await e.invoke(id, ROUTE, { board: m.board, job: m.job.id, stop: true }, 60_000).catch(() => undefined)
    await e.invoke(id, STATE, { board: m.board, save: true }).catch(() => undefined); await settled(m.path)
    if (!file || !existsSync(file) || !boardIn(file, m.path, m.board)?.tracks.length) { this.end(m, `${text}${note}`); return new Error(text + note) }
    const why = doubts(file, m.path, m.mark, m.open, m.board), now = backup(m.path), here = now && now !== file ? ` Der Stand unmittelbar davor: ${now}` : ''
    if (why.length) {
      const t = `Die Leiterbahnen von vorher sind nicht zurückgespielt, damit nichts verloren geht: ${why.join('. ')}. Es liegt alles noch so da, Leiterbahnen können aber fehlen. Gesichert ist es hier: ${now ?? 'nicht gesichert'}. Den Nutzer fragen, ob neu verlegt (easyeda_board mit route: {}) oder die Sicherung zurückgespielt werden soll (${RESTORE}).`
      m.saved = file; if (this.hurry && m.open) { m.open.note = t; m.open.pid = 0; m.job = undefined; this.mine = null; this.said = 0; this.remember() } else this.end(m, `${text} ${t}${note}`); return new Error(`${text} ${t}${note}`)
    }
    try { await this.back(e, id, m, file); await this.marked(m); const t = `${text} Die Leiterbahnen von vorher liegen wieder da.${note}${here}`; this.end(m, t); return new Error(t) } catch (x) {
      this.mine = null; if (m.open) { m.open.pid = 0; this.said = m.open.at } this.remember(); return new Error(`${text} Die Leiterbahnen von vorher ließen sich nicht gleich zurückholen (${(x as Error).message}). Noch einmal mit ${RESTORE}, oder neu verlegen mit easyeda_board und route: {}.${note}`)
    }
  }
  /** Sicherung zurückspielen: von einer unterbrochenen Änderung, sonst von der letzten. Der heutige Stand wird vorher selbst gesichert.
   *  Liegt nicht mehr genau das da, was BoardLab hinterlassen hat, entscheidet der Nutzer: im Formular, sonst im Gespräch mit einer Zahl, die nur für diesen Stand gilt */
  private asked: { code: string; file: string; sum: string } | null = null
  private async restore(confirm?: string, agreed = '') : Promise<object> {
    const m0 = this.need(); this.sync(m0); if (elsewhere(m0.open)) throw new Error(BUSY_ELSEWHERE)
    const file = m0.open?.backup ?? m0.job?.backup ?? m0.saved; if (!file) throw new Error('Zu diesem Projekt gibt es keine Sicherung einer Änderung von BoardLab. Nichts geändert.')
    if (!existsSync(file)) throw new Error(`Die Sicherung ${file} gibt es nicht mehr. Nichts geändert.`)
    const got = await this.at(async (e, id, m) => {
      // Ein Projekt ohne Platine hat hier nichts zu speichern
      await e.invoke(id, STATE, { board: m.board, save: true }).catch(x => { if (!(x instanceof EasyError)) throw x }); await settled(m.path)
      const why = doubts(file, m.path, m.mark, m.open, m.board), now = backup(m.path), sum = markOf(m.path).sum
      if (!now) throw new Error('Nichts geändert: Der jetzige Stand ließ sich nicht sichern.')
      if (why.length && agreed !== sum && !(this.s.askVia !== 'form' && confirm && this.asked?.code === confirm.trim() && this.asked.file === file && this.asked.sum === sum)) return { ask: { why, now, sum } }
      this.asked = null
      if (m.job && m.job.after === undefined) await e.invoke(id, ROUTE, { board: m.board, job: m.job.id, stop: true }, 60_000).catch(() => undefined)
      const r = await this.back(e, id, m, file, () => this.start(m, 'Das Zurückspielen der Sicherung', file, m.open?.again ? { again: m.open.again } : {})); await this.marked(m); this.end(m, `Die Sicherung ${file} ist zurückgespielt. Der Stand unmittelbar davor: ${now}`); m.saved = now; this.remember()
      return { restored: file, tracks: r.tracks, before_restore: now, note: 'Der Stand von eben ist auch gesichert (before_restore); restore noch einmal holt ihn nach Rückfrage zurück.', next: 'easyeda_check prüft den Stand.' }
    })
    if (!('ask' in got) || !got.ask) return got
    const q = got.ask, text = `${q.why.join('. ')}. Zurückgespielt würde ${file}. Alles, was seitdem in EasyEDA dazukam, wäre dort weg. Der jetzige Stand ist gesichert: ${q.now}`, no = (t: string) => new Error(`Nichts geändert. ${t}`)
    if (this.s.askVia === 'form' && this.s.form) {
      const YES = 'Ja, die Sicherung zurückspielen', a = await this.s.form(`Soll BoardLab das Projekt ${basename(m0.path)} in EasyEDA auf eine Sicherung zurücksetzen? ${text}`, [{ key: 'antwort', title: 'Zurückspielen?', options: ['Nein, alles so lassen', YES] }]).catch(() => undefined)
      if (a?.antwort !== YES) throw no(`Der Nutzer hat dem Zurückspielen nicht zugestimmt. ${text}`)
      return this.restore(undefined, q.sum)
    }
    if (agreed) throw no(`Während der Rückfrage hat sich die Platine geändert. ${text}. Noch einmal fragen.`)
    const code = String(randomInt(1000, 10_000)); this.asked = { code, file, sum: q.sum }
    throw no(`${confirm ? 'Diese Zahl gilt nicht oder nicht mehr für diesen Stand. ' : ''}${text}. Das entscheidet der Nutzer: ihm genau das sagen und auf seine Antwort warten. Nur wenn er ausdrücklich zustimmt: ${RESTORE} und confirm "${code}".`)
  }

  /** Verknüpftes Projekt; nach einem Neustart des Servers das offene, wenn es aus einem EasyEDA-Ordner kommt */
  private need(): Memo {
    if (this.link) return this.link
    if (this.s.easy && existsSync(this.s.easy.path)) return this.setLink(this.s.easy.path, this.s.easy.board)
    if (/\.eprj3$/i.test(this.s.file)) return this.setLink(this.s.file)
    throw new Error('Noch kein EasyEDA-Projekt verbunden. easyeda_project mit action "open" und path (.eprj3) oder action "create" und name aufrufen.')
  }
  /** Fenster, die dieser Server selbst geöffnet hat */
  private windows = new Set<string>()
  /** In der eigenen unsichtbaren Sitzung arbeiten: Solange das läuft, schließt sie niemand (main/quelle.ts) */
  private async inHidden<T>(m: Memo, id: string, run: () => Promise<T>): Promise<T> {
    if (m.hidden !== id) return run()
    const beat = () => { m.using = Date.now(); this.remember() }, t = setInterval(beat, 60_000); t.unref(); beat()
    try { return await run() } finally { clearInterval(t); m.using = undefined; this.remember() }
  }
  private async at<T>(run: (e: Easy, session: string, m: Memo) => Promise<T>, seen = false): Promise<T> {
    const m = this.need(); if (!existsSync(m.path)) { this.link = null; this.known(); throw new Error(`Das Projekt ${m.path} gibt es nicht mehr.`) }
    m.began ??= Date.now(); const alive = () => { if (m.open && this.mine === m) { m.open.seen = Date.now(); const l = this.link; this.link = m; this.remember(); this.link = l } }, beat = setInterval(alive, 20_000); beat.unref(); alive()
    return withEasy(async e => {
      // Hat der Nutzer das Projekt inzwischen geschlossen, öffnet es BoardLab nicht ungefragt wieder
      if (this.alone && !(await e.sessions()).some(s => s.path && same(s.path, m.path))) throw new Error('Das Projekt ist in EasyEDA nicht mehr offen.')
      const x: { id: string; opened: boolean; closed?: boolean } = seen ? await e.visible(m.path, workOf(kiFiles(m.path).map(f => readJson<object>(f)))) : await e.session(m.path), had = m.job?.id; if (seen && x.closed) { m.hidden = undefined; this.remember() } if (x.opened) { this.windows.add(x.id); m.windows = [...m.windows ?? [], x.id].slice(-6); this.remember(); await e.front(x.id) }
      try { return await this.inHidden(m, x.id, () => run(e, x.id, m)) } catch (err) {
        // EasyEDA 4.1.128 bekommt ein Projekt im Fenster manchmal dauerhaft nicht fertig geladen, unsichtbar aber sofort. Ein Fenster des Nutzers bleibt unangetastet
        if (seen || !this.windows.has(x.id) || !/wird in EasyEDA nicht fertig geladen/.test((err as Error).message)) throw err
        this.windows.delete(x.id); this.s.step?.('EasyEDA lädt das Fenster nicht fertig und arbeitet unsichtbar weiter')
        // Bleibt das Fenster offen, darf kein zweites aufgehen; zu sagen ist dann, warum es klemmte
        await e.call('session.close', { session: x.id, destroy: true }).catch(() => { throw err })
        // Ein Auftrag aus dem geschlossenen Fenster ist dort mit weg
        if (m.job && m.job.id !== had) m.job = undefined
        const h = await e.session(m.path, true); if (h.opened) m.hidden = h.id; return this.inHidden(m, h.id, () => run(e, h.id, m))
      }
    }).finally(() => clearInterval(beat))
  }

  /** Dem Nutzer eine Stelle in EasyEDA zeigen: ein Teil oder einen Punkt */
  private async show(place = '') {
    const xy = /^\s*\(?(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\)?\s*$/.exec(place), a = xy ? { at: [Number(xy[1]), Number(xy[2])] } : { ref: place.trim() }; if (!place.trim()) throw new Error('show braucht place: ein Teil ("R5") oder "x,y" aus einem Befund.')
    return this.at(async (e, id, m) => {
      const b = loadBoardFile(m.path, m.board), f = a.ref ? b.footprints.find(x => x.ref === a.ref) : undefined; if (a.ref && !f) throw new Error(`Das Teil ${a.ref} gibt es auf der Platine nicht.`)
      const at = f ? f.at : { x: a.at![0], y: a.at![1] }
      const p = toEasy(at), far = f ? Math.max(0, ...f.pads.map(q => Math.hypot(q.at.x - at.x, q.at.y - at.y))) : 0; await e.front(id)
      await e.invoke(id, SHOW, { board: m.board, ...p, r: f ? Math.min(1500, Math.max(80, mil(far) + 40)) : 60 }, 60_000); return { shown: place.trim(), note: 'EasyEDA ist nach vorn geholt, die Stelle ist weiß eingekreist. Geändert ist nichts.' }
    }, true)
  }
  async project(a: { action: 'status' | 'create' | 'open' | 'search' | 'show' | 'restore'; place?: string; confirm?: string; boardlab_edits?: boolean; name?: string; path?: string; board?: string; query?: string }) {
    if (a.action === 'status') {
      const exe = findEasy(); if (!exe) return { installed: false, hint: HOW }
      const m = this.link, w = m && (this.sync(m), m.open), away = brokenElsewhere().filter(x => !m || !same(x.path, m.path))
      return withEasy(async e => { const l = await e.sessions(); return { installed: true, connected: m ? { path: m.path, board: m.board, round: m.round?.n ?? 0 } : null, ...(w ? elsewhere(w) ? { running: BUSY_ELSEWHERE } : this.mine === m ? { running: runningText(w) } : { interrupted: brokenText(w) } : {}), ...(away.length ? { interrupted_projects: away } : {}), open_in_easyeda: l.filter(s => s.path).map(s => s.path), next: this.link ? 'easyeda_check prüft den Stand.' : 'action "open" mit einem dieser Pfade oder einer .eprj3-Datei, oder action "create" mit name.' } })
    }
    if (a.action === 'show') return this.show(a.place)
    if (a.action === 'restore') return this.restore(a.confirm)
    if (a.action === 'search') {
      if (!a.query?.trim()) throw new Error('search braucht query, z. B. "AMS1117-3.3" oder "10uF 0805".')
      const all = await this.at(async (e, id) => (await e.invoke<{ lcsc: string }[]>(id, SEARCH, { query: a.query!.trim() }, 30_000)).filter(p => /^C\d+$/.test(p.lcsc))), parts = all.slice(0, 15)
      const stock = await askStock(parts.map(p => p.lcsc)).catch((): Catalog => ({}))
      return { parts: parts.map(p => ({ ...p, stock: stockText(stock[p.lcsc]) })), ...(all.length > 15 ? { shortened: [{ field: 'parts', total: all.length, returned: 15, next: 'genauer suchen' }] } : {}), ...(stockOff() ? { note: OFF_NOTE } : {}), hint: 'Mit der LCSC-Nummer (lcsc) in easyeda_schematic setzen. Nur Teile mit ausreichend Bestand nehmen; Gehäuse und Werte vorher mit dem Datenblatt vergleichen.' }
    }
    if (a.action === 'create') {
      const name = a.name?.trim() ?? ''; if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,59}$/.test(name)) throw new Error('create braucht name aus Buchstaben, Ziffern und Bindestrichen (höchstens 60 Zeichen), z. B. "Lampe-V1".')
      return withEasy(async e => {
        // Ein halb angelegtes Projekt nützt niemandem: Ab hier läuft es zu Ende
        this.s.hold?.(true, !!this.mine?.open?.wish)
        // Anlegen in einer unsichtbaren Sitzung: Ein Fenster des Nutzers wechselte sonst das Projekt und verlöre Ungespeichertes
        const tmp = (await e.call<{ sessionId: string }>('open', { headless: true }, 90_000)).sessionId
        let made: { folder: string; name: string }
        try {
          let id = ''
          for (let i = 0; i < 3 && !id; i++) { await wait(1500); const r = await e.invoke<{ id?: string; late?: boolean }>(tmp, CREATE, { name }, 15_000); id = r.id ?? '' }
          if (!id) throw new Error('EasyEDA antwortet beim Anlegen des Projekts nicht. EasyEDA Pro einmal öffnen und noch einmal versuchen.')
          made = await e.invoke(tmp, FILL, { id }, 60_000)
        } finally { await e.call('session.close', { session: tmp, destroy: true }).catch(() => undefined) }
        const leaf = made.name.replace(/^[\\/]+/, ''); if (!leaf || leaf !== basename(leaf) || /^\.+$/.test(leaf)) throw new Error('EasyEDA nennt für das neue Projekt einen unbrauchbaren Namen. Das Projekt in EasyEDA öffnen und mit action "open" verbinden.')
        const path = join(made.folder, leaf, leaf + '.eprj3')
        for (let i = 0; i < 20 && !existsSync(path); i++) await wait(300)
        if (!existsSync(path)) throw new Error(`EasyEDA hat das Projekt angelegt, aber nicht als Projektordner (${path} fehlt). In den Einstellungen von EasyEDA Pro den Betrieb mit lokalen Projekten („Half-Offline") wählen und es in EasyEDA als Projektordner (.eprj3) speichern.`)
        this.link = null; this.setLink(path); this.free = false; this.fresh(path); const s = await e.session(path); this.finished(this.link!, `Das Projekt ${path} ist angelegt und verbunden, obwohl der Aufruf abgebrochen wurde.`); this.remember()
        return { created: path, ...await e.invoke<object>(s.id, LIST), next: 'easyeda_schematic: Teile mit LCSC-Nummer setzen (parts), danach Pins verbinden (nets).' }
      })
    }
    if (!a.path?.trim()) throw new Error('open braucht path: die .eprj3-Datei im Projektordner von EasyEDA Pro.')
    const path = this.s.files.read(a.path, 'board')
    if (extname(path).toLowerCase() !== '.eprj3') throw new Error(`${basename(path)}: Der Wechsel geht nur mit einem Projektordner (.eprj3), denn nur den halten EasyEDA und die Festplatte gegenseitig aktuell. In EasyEDA Pro das Projekt als .eprj3 speichern. Zum bloßen Prüfen genügt open_project.`)
    this.free = !!a.boardlab_edits; this.sync(this.setLink(path, a.board)); this.known()
    return this.at(async (e, id, m) => {
      const l = await e.invoke<{ boards: { name: string }[] }>(id, LIST), more = l.boards.length > 1 && !m.board
      if (l.boards.length === 1 && !m.board) { m.sole = l.boards[0].name; this.remember() }
      if (m.board && !l.boards.some(b => b.name === m.board)) { const n = m.board; m.board = undefined; throw new Error(`Eine Platine „${n}" gibt es im Projekt nicht. Vorhanden: ${l.boards.map(b => b.name).join(', ')}.`) }
      const w = m.open; if (w && this.mine !== m) this.said = w.at
      return { opened: path, ...l, round: m.round?.n ?? 0, ...(w ? elsewhere(w) ? { running: BUSY_ELSEWHERE } : this.mine === m ? { running: runningText(w) } : { interrupted: brokenText(w) } : {}), next: w ? 'Zuerst klären, was unterbrochen wurde. Im Zweifel den Nutzer fragen.' : more ? 'Das Projekt enthält mehrere Platinen: open noch einmal mit board aufrufen.' : 'easyeda_check prüft den Stand.' }
    })
  }

  async schematic(a: { parts?: { ref: string; lcsc: string }[]; nets?: Net; remove?: string[]; disconnect?: string[]; unused?: string[]; show?: string[]; all?: boolean }) {
    const changes = !!(a.parts?.length || a.remove?.length || a.disconnect?.length || a.unused?.length || Object.keys(a.nets ?? {}).length)
    const twice = new Map<string, string>(); for (const [n, l] of Object.entries(a.nets ?? {})) { if (!/^[^\s"'\\]{1,60}$/.test(n)) throw new Error(`Netzname „${n}": ohne Leerzeichen und Anführungszeichen, höchstens 60 Zeichen. Nichts geändert.`); for (const p of l) { if (!PIN.test(p)) throw new Error(`Pin „${p}": Schreibweise "U1.3" oder "U1.VOUT". Nichts geändert.`); for (const q of eachPin(p)) { if (twice.has(q) && twice.get(q) !== n) throw new Error(`${q} steht in zwei Netzen (${twice.get(q)} und ${n}). Nichts geändert.`); twice.set(q, n) } } }
    for (const p of [...a.disconnect ?? [], ...a.unused ?? []]) if (!PIN.test(p)) throw new Error(`Pin „${p}": Schreibweise "U1.3" oder "U1.VOUT". Nichts geändert.`)
    return this.at(async (e, id, m) => {
      if (changes) this.clear(m)
      const saved = changes ? backup(m.path) : undefined, whole = <T>(run: () => Promise<T>): Promise<T> => changes ? this.once(m, 'Die Änderung am Schaltplan', saved, run) : run()
      const r = await whole(() => e.invoke<{ removed: string[]; placed: string[]; already?: string[]; left_parts?: string[]; left_pins?: number; open_pins?: string[]; seconds?: number; connected: number; unchanged: number; renamed: string[]; problems: string[]; parts: { ref: string; value: string; lcsc: string; pins: [string, string, string][] }[]; erc: EasyErc[] | null }>(id, SCHEMATIC, { ...a, board: m.board, budget: BUDGET }, 170_000))
      const points = ercPoints(r.erc ?? []), left = !!(r.left_parts?.length || r.left_pins)
      return {
        ...(left ? { unfinished: `Zeit um: ${r.left_parts?.length ? `${r.left_parts.length} Teile fehlen noch (${r.left_parts.slice(0, 8).join(', ')}${r.left_parts.length > 8 ? ' …' : ''}), Netze danach` : `${r.left_pins} Pins sind noch nicht verbunden`}. Kein Fehler.` } : {}), ...(r.placed.length ? { placed: r.placed } : {}), ...(r.already?.length ? { already_placed: r.already.length } : {}), ...(r.removed.length ? { removed: r.removed } : {}), connected: r.connected, ...(r.unchanged ? { already_connected: r.unchanged } : {}), ...(r.renamed.length ? { net_changed: r.renamed } : {}), ...(r.problems.length ? { problems: r.problems } : {}), ...(r.open_pins?.length ? { open_pins_same_name: r.open_pins } : {}), ...(r.seconds !== undefined ? { seconds: r.seconds } : {}),
        ...(r.parts.length ? { pins: Object.fromEntries(r.parts.map(p => [p.ref, { value: p.value, lcsc: p.lcsc, pins: pinText(p.pins) }])) } : {}),
        ...(r.erc ? { easyeda_errors: points.filter(p => p.level === 'error').map(p => p.text), easyeda_warnings: points.filter(p => p.level === 'warn').map(p => p.text) } : { not_checked: 'Der Schaltplan ist noch nicht fertig und darum nicht geprüft.' }), ...(saved ? { backup: saved } : {}),
        next: left ? 'Denselben Aufruf noch einmal (ohne remove): BoardLab macht dort weiter, wo es aufgehört hat.' : r.problems.length ? 'Zuerst problems klären.' : r.open_pins?.length ? 'open_pins_same_name ansehen: Gleichnamige Pins gehören meist zusammen (GND, VCC). Mit nets verbinden oder mit unused als gewollt frei kennzeichnen.' : r.placed.length && !r.connected ? 'Pins mit nets verbinden, freie mit unused kennzeichnen.' : 'Ist der Schaltplan vollständig: easyeda_board mit sync true.'
      }
    })
  }

  async board(a: { sync?: boolean; layers?: number; outline?: { width?: number; height?: number; radius?: number; points?: [number, number][] }; place?: Placed[]; clear?: boolean | string[]; keepouts?: { x: number; y: number; width: number; height: number; parts?: boolean; layer?: string }[]; holes?: { x: number; y: number; diameter: number }[]; texts?: { text: string; x: number; y: number; height?: number; rotation?: number; side?: 'top' | 'bottom' }[]; pours?: { net: string; layer: string }[]; route?: RouteWish } & CopperEdit) {
    if (!a.sync && !a.layers && !a.outline && !a.place?.length && !a.clear && !a.pours?.length && !a.keepouts && !a.holes && !a.texts && !a.route && !a.tracks?.length && !a.vias?.length && !a.remove?.length) throw new Error('easyeda_board braucht mindestens eine Angabe: sync, layers, outline, place, clear, keepouts, holes, texts, pours, route, tracks, vias oder remove.')
    const rest = Object.keys(a).filter(k => a[k as keyof typeof a] !== undefined && k !== 'route'), single = !!(a.tracks?.length || a.vias?.length || a.remove?.length)
    if (single && (a.route || rest.some(k => !['tracks', 'vias', 'remove'].includes(k)))) throw new Error('tracks, vias und remove in einem eigenen Aufruf angeben: Geprüft werden sie gegen den Stand, der gerade in EasyEDA liegt.')
    const m0 = this.need(); this.sync(m0); if (elsewhere(m0.open)) throw new Error(BUSY_ELSEWHERE)
    const { route: _r, ...asked } = a
    if (m0.job || m0.open?.wish) {
      // Derselbe Aufruf noch einmal: Das Einrichten steht im Vermerk und wird, wenn nötig, nachgeholt
      if (a.route && rest.length && JSON.stringify(asked) === JSON.stringify(m0.open?.setup)) return this.route({})
      if (!a.route || rest.length) throw new Error(m0.open && this.mine !== m0 ? `Nichts geändert. ${brokenText(m0.open)}` : `Der Autorouter von EasyEDA rechnet noch. Zuerst easyeda_board nur mit route: {} aufrufen, bis er fertig ist, oder mit route: {"stop": true} abbrechen.`); return this.route(a.route)
    }
    // Ohne den Aufrufer fertig geworden: Seine nächste Frage danach darf nicht alles neu verlegen
    if (a.route && !rest.length && !a.route.stop && m0.done?.result && !m0.done.heard && (!Object.keys(a.route).length || JSON.stringify(a.route) === JSON.stringify((m0.done.result as { wish?: RouteWish }).wish))) {
      // Hat seitdem jemand an der Platine gearbeitet, gehört das Ergebnis zu einem Stand, den es nicht mehr gibt. Neu verlegt wird trotzdem nicht ungefragt
      if (await this.touched(m0)) { m0.done = undefined; this.keep(m0); return { routing: 'nicht neu verlegt', note: 'Das Verlegen war zu Ende gelaufen, aber seitdem wurde in EasyEDA etwas geändert. Sein Ergebnis gilt nicht mehr und ist verworfen, an der Platine hat BoardLab nichts geändert.', next: 'easyeda_check zeigt den Stand von jetzt. Neu verlegen: denselben Aufruf noch einmal.' } }
      const d = m0.done, { wish: _, ...r } = d.result as Record<string, unknown>; this.finished(m0, d.text, d.result); this.remember(); return { ...r, note: 'Das Verlegen ist schon zu Ende gelaufen, das ist sein Ergebnis. Neu verlegen: denselben Aufruf noch einmal.' } }
    if (!a.route?.stop) this.clear(m0)
    if (a.route?.stop) return { note: 'Es läuft kein Autorouter.' }
    if (single) return this.copper(a)
    // Nur verlegen: ohne den Umweg über das Einrichten
    if (a.route && !rest.length) return this.route(a.route)
    if (a.route) { const { route, ...first } = a, t0 = Date.now(), r = await this.setup(first, route) as { overlapping?: string[]; next?: string }; if (r.overlapping) return { ...r, not_routed: 'Teile überdecken sich, darum ist nichts verlegt.' }; const { next: _, ...done } = r; return { ...done, ...await this.route(route, Date.now() - t0, (r as { backup?: string }).backup) } }
    return this.setup(a)
  }
  /** Liegt noch das da, was BoardLab zuletzt hinterlassen hat? EasyEDA speichert vorher, damit auch Ungespeichertes zählt */
  private async touched(m: Memo): Promise<boolean> {
    if (!m.mark) return true
    if (m.mark.sum !== markOf(m.path).sum) return true
    await this.at(async (e, id) => { await e.invoke(id, STATE, { board: m.board, save: true }); await settled(m.path) })
    return m.mark.sum !== markOf(m.path).sum
  }
  /** wish: Danach wird verlegt, erst dann ist die Platine heil */
  private async setup(a: SetupWish, wish?: RouteWish) {
    const free = a.outline?.points; if (a.outline && !free && !(a.outline.width && a.outline.height)) throw new Error('outline braucht width und height oder points.')
    if (free && Math.abs(polyArea(free.map(([x, y]) => ({ x, y })))) < 9) throw new Error('outline.points ergibt keine Fläche.')
    return this.at(async (e, id, m) => {
      // Sicherung vor allem anderen; der Editor speichert vorher, damit sie auch seinen Stand enthält
      await e.invoke(id, STATE, { board: m.board, save: true }); await settled(m.path); const fresh = m.open?.setup && m.mark?.sum !== markOf(m.path).sum
      if (fresh && this.alone) throw new Error('Seit der Unterbrechung wurde in EasyEDA etwas geändert, darum richtet BoardLab die Platine nicht von selbst neu ein.')
      const saved = !fresh && m.open?.setup && m.open.backup || backup(m.path), begin = () => { if (fresh && m.open) m.open.backup = saved; if (this.mine !== m || !m.open) this.start(m, wish ? 'Das Einrichten und Verlegen der Platine' : 'Das Einrichten der Platine', saved, wish ? { wish, setup: a } : {}) }
      const undone = (x: unknown): never => {
        const e = x as Error; if (x instanceof EasyError) this.end(m, `Das Einrichten der Platine in EasyEDA ist gescheitert: ${e.message}`); else { this.mine = null; this.said = m.open?.at ?? 0 }
        throw new Error(`${e.message}${saved ? ` Die Sicherung von vorher: ${saved}, zurück geht es mit ${RESTORE}.` : ''}`)
      }
      if (a.pours?.length && !a.sync) { const nets = loadBoardFile(m.path, m.board).nets, no = a.pours.find(p => nets.indexOf(p.net) < 1); if (no) throw new Error(`Das Netz „${no.net}" gibt es auf der Platine nicht. Nichts geändert.`) }
      // Lagen zuerst: Ihre Kennungen braucht die Kupferfläche
      if (a.layers) begin()
      if (a.layers) await e.invoke(id, LAYERS, { board: m.board, n: a.layers }).catch(undone)
      const before = a.pours?.length || a.keepouts?.some(k => k.layer) ? await e.invoke<BoardState & { edge: number[] | null }>(id, STATE, { board: m.board }).catch(x => m.open ? undone(x) : Promise.reject(x)) : null
      const w = a.outline, edge = free ? [mil(Math.min(...free.map(p => p[0]))), -mil(Math.max(...free.map(p => p[1]))), mil(Math.max(...free.map(p => p[0]))), -mil(Math.min(...free.map(p => p[1])))] : w ? [0, -mil(w.height!), mil(w.width!), 0] : before?.edge, inner = before?.inner ?? []
      if (a.pours?.length && !edge) { const x = new EasyError('Für eine Kupferfläche fehlt der Umriss der Platine: outline angeben.'); if (m.open) undone(x); throw x }
      const layer = (l: string) => { const n = l === 'F.Cu' ? 1 : l === 'B.Cu' ? 2 : inner[Number(/^In(\d+)\.Cu$/.exec(l)?.[1] ?? 0) - 1]; if (!n) { const x = new EasyError(`Die Lage ${l} gibt es nicht. Möglich: F.Cu, B.Cu${inner.map((_, i) => `, In${i + 1}.Cu`).join('')}.`); if (m.open) undone(x); throw x } return n }
      const gap = mil(0.5), box = edge && [edge[0] + gap, edge[1] + gap, edge[2] - gap, edge[3] - gap]
      const args = {
        board: m.board, sync: a.sync, clear: a.clear, ...(w ? { outline: free ? { poly: polyFor(free.map(([x, y]) => ({ x, y }))) } : { x: 0, y: 0, w: mil(w.width!), h: mil(w.height!), r: mil(w.radius ?? 0) } } : {}),
        ...(a.texts ? { oldTexts: m.texts ?? [], texts: a.texts.map(t => [t.text, mil(t.x), -mil(t.y), mil(t.height ?? 1), t.side === 'bottom', t.rotation ?? 0] as [string, number, number, number, boolean, number]) } : {}),
        ...(a.holes ? { holes: a.holes.map(h => [mil(h.x), -mil(h.y), mil(h.diameter)]) } : {}),
        ...(a.keepouts ? { keepouts: a.keepouts.map(k => ({ box: [mil(k.x), -mil(k.y + k.height), mil(k.x + k.width), -mil(k.y)], layer: k.layer ? layer(k.layer) : 12, rules: [...(k.parts ? [2] : []), 5, 6, 7, ...(k.layer ? [] : [8])] })) } : {}),
        place: a.place?.map(p => ({ ref: p.ref, ...toEasy(p), ...(p.rotation === undefined ? {} : { rot: ((p.rotation % 360) + 360) % 360 }), ...(p.side ? { layer: p.side === 'bottom' ? 2 : 1 } : {}) })),
        ...(a.pours?.length ? { pours: a.pours.filter((p, i, l) => l.findIndex(q => q.net === p.net && q.layer === p.layer) === i).map(p => ({ net: p.net, layer: layer(p.layer), poly: [box![0], box![1], 'L', box![2], box![1], box![2], box![3], box![0], box![3], box![0], box![1]] })) } : {})
      }
      begin(); const r = await e.invoke<BoardState & { place?: { moved: number; missing: string[]; locked: string[] }; cleared?: number; kept?: Kept }>(id, BOARD, args, 170_000).catch(undone)
      if (a.texts) { m.texts = args.texts!.map(t => [t[0], t[4] ? 4 : 3, t[1], t[2]] as [string, number, number, number]); this.remember() }
      const parts = r.parts.map(p => { const at = fromEasy(p.x, p.y), b = p.box, lo = b && fromEasy(b[0], b[3]), hi = b && fromEasy(b[2], b[1]); return { ref: p.ref, x: r2(at.x), y: r2(at.y), rotation: r2(((p.rot % 360) + 360) % 360), ...(p.layer === 2 ? { side: 'bottom' } : {}), ...(lo && hi ? { box: [r2(lo.x), r2(lo.y), r2(hi.x), r2(hi.y)] } : {}), layer: p.layer } })
      const hit: string[] = []; for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const [p, q] = [parts[i], parts[j]]; if (p.box && q.box && p.layer === q.layer && p.box[0] < q.box[2] && q.box[0] < p.box[2] && p.box[1] < q.box[3] && q.box[1] < p.box[3]) hit.push(`${p.ref} und ${q.ref}`) }
      // Überdecken sich Teile, wird nicht verlegt; sonst ist die Platine erst mit den Leiterbahnen heil
      await this.marked(m)
      if (wish && !hit.length) { if (m.open) m.open.setup = undefined; this.remember() } else this.end(m)
      return {
        parts: parts.map(({ layer: _, ...p }) => p), ...(hit.length ? { overlapping: hit } : {}), ...(r.place ? { moved: r.place.moved, ...(r.place.missing.length ? { not_on_board: r.place.missing } : {}), ...(r.place.locked.length ? { locked: r.place.locked } : {}) } : {}), ...(r.cleared !== undefined ? { removed_copper: r.cleared } : {}), ...(r.kept ? { kept_copper: keptText(r.kept) } : {}),
        tracks: r.tracks, vias: r.vias, pours: r.pours.length, ...(saved ? { backup: saved } : {}), note: 'box = links, oben, rechts, unten in mm, samt Beschriftung.',
        next: hit.length ? 'Teile auseinanderrücken (place), dann route.' : r.tracks ? 'easyeda_check prüft den Stand.' : 'Teile setzen (place), Masseflächen anlegen (pours), dann route.'
      }
    })
  }

  /** Ändert Kupfer in EasyEDA so, dass aus dem Stand a der Stand b wird */
  private async draw(e: Easy, id: string, m: Memo, inner: number[], a: Board, b: Board, skip = false): Promise<{ tracks: number; vias: number; locked?: string[]; missing?: string[] } | null> {
    const c = copperChange(a, b), arcs = arcsFor({ ...a, ...c.cut }, inner), cut = copperFor({ ...a, vias: c.cut.vias, tracks: c.cut.tracks.filter(t => !t.m) }, inner), add = copperFor({ ...b, ...c.add }, inner)
    if (!cut.lines.length && !arcs.length && !cut.vias.length && !add.lines.length && !add.vias.length) return null
    return e.invoke(id, DRAW, { board: m.board, cut: { lines: cut.lines, vias: cut.vias, ...(arcs.length ? { arcs } : {}) }, lines: add.lines, vias: add.vias, ...(skip ? { skip } : {}) }, 170_000)
  }
  private async copper(a: CopperEdit) {
    return this.at(async (e, id, m) => {
      const st = await e.invoke<BoardState>(id, STATE, { board: m.board, save: true }); await settled(m.path)
      const was = loadBoardFile(m.path, m.board), now = editCopper(was, a), saved = backup(m.path), r = await this.once(m, 'Die Änderung an einzelnen Leiterbahnen', saved, () => this.draw(e, id, m, st.inner, was, now))
      const c = copperChange(was, now)
      return { removed: { tracks: c.cut.tracks.length, vias: c.cut.vias.length }, added: { tracks: c.add.tracks.length, vias: c.add.vias.length }, tracks: r?.tracks ?? st.tracks, vias: r?.vias ?? st.vias, ...(saved ? { backup: saved } : {}), next: 'easyeda_check prüft den Stand.' }
    })
  }
  /** Verlegen in EasyEDA: Pads der Flächennetze an die Fläche, Autorouter für den Rest, danach Reste und Breiten. Rechnet er länger, geht es mit demselben Aufruf weiter */
  private async route(a: RouteWish, spent = 0, before?: string): Promise<object> {
    const m0 = this.need(), t0 = Date.now() - spent
    if (m0.open || m0.job) {
      if (elsewhere(m0.open)) throw new Error(BUSY_ELSEWHERE)
      // Angefangen und hier nicht fertig geworden (auch von einem früheren Server): Ab jetzt ist es Sache dieses Servers
      m0.open ??= { what: 'Das Verlegen', at: m0.job!.at, pid: 0, seen: 0, ...(m0.job!.backup ? { backup: m0.job!.backup } : {}), wish: { ...(m0.job!.widths ? { widths: m0.job!.widths } : {}), ...(m0.job!.keep ? { keep: true } : {}) } }
      this.s.hold?.(true, true); this.mine = m0; m0.open.pid = process.pid; m0.open.seen = Date.now(); this.remember()
      if (m0.open.setup && !m0.job && !a.stop) { const r = await this.setup(m0.open.setup, m0.open.wish) as { overlapping?: string[] }; if (r.overlapping) return { ...r, not_routed: 'Teile überdecken sich, darum ist nichts verlegt.' } }
    }
    return this.at(async (e, id, m) => {
      const args = { board: m.board }
      const read = async () => { await settled(m.path); return loadBoardFile(m.path, m.board) }
      const st = await e.invoke<BoardState>(id, STATE, { ...args, save: !m.job }), quiet = planeLayer(loadBoardFile(m.path, m.board))
      type Run = { job: string; state: string; progress?: number; error?: string; mine?: string[]; made?: string[]; gone?: string[] }
      const left = () => Math.max(1000, BUDGET - (Date.now() - t0)), begin = async (ignore: string[], pairs: string[][], drop: string[][], fast = false): Promise<Run> => { const x = await e.invoke<Run>(id, ROUTE, { ...args, start: { ignore, pairs, drop, own: m.made ?? [], ...(fast ? { fast, ...(quiet && st.inner[quiet.index] ? { plane: { layer: st.inner[quiet.index], net: quiet.net } } : {}) } : {}) }, wait: 0 }, 120_000); if (x.made?.length || x.gone?.length) m.made = [...new Set([...(m.made ?? []).filter(n => !x.gone?.includes(n)), ...x.made ?? []])]; return x }
      // In Stücken warten, damit die Leiste im BoardLab-Fenster den Fortschritt zeigt. Antwortet EasyEDA schneller als bestellt, nicht im Kreis fragen
      const follow = async () => { for (;;) { if (r.state !== 'läuft') return; this.s.step?.(`EasyEDA verlegt, ${Math.round(r.progress ?? 0)} %`); if (left() < 2000 || this.s.unheard?.()) return; const t = Date.now(), wait = Math.min(PEEK, left()); r = await e.invoke(id, ROUTE, { ...args, job: r.job, wait }, 120_000); if (r.state === 'läuft' && Date.now() - t < wait / 2) return } }
      if (m.job) { m.job.seen = Date.now(); this.remember() }
      let saved = m.job?.backup ?? m.open?.backup ?? before, r!: Run, have = !!m.job, older: string | undefined
      const resumed = m.job?.after
      const late = m.job && (a.pairs?.length || a.keep !== undefined && a.keep !== !!m.job.keep || a.widths && JSON.stringify(a.widths) !== JSON.stringify(m.job.widths)) ? { ignored: 'Der Autorouter lief schon: Neue Angaben (widths, pairs, keep) gelten erst beim nächsten Verlegen.' } : {}
      if (m.job?.after !== undefined) {
        const m0 = m.job; if (a.stop) { this.end(m); return m0?.late ? { routing: 'abgebrochen', note: `Der Autorouter hat nach ${Math.round(LATE / 60_000)} Minuten nicht alles geschafft, der Feinschliff ist auch abgebrochen. Es können Netze offen sein.`, next: 'easyeda_check nennt die offenen Netze.' } : { routing: 'abgebrochen', note: 'Der Autorouter war durch, der Feinschliff ist abgebrochen. Es können Netze offen sein.', next: 'easyeda_check nennt die offenen Netze.' } }
        r = { job: m.job.id, state: 'completed' }
      } else if (m.job) {
        r = await e.invoke<Run>(id, ROUTE, { ...args, job: m.job.id, stop: a.stop, wait: Math.min(PEEK, left()) }, 120_000)
        // Der Auftrag ist weg (EasyEDA neu geöffnet): einmal von vorn, mit denselben Angaben
        if (!a.stop && r.state === 'unbekannt' && (m.open?.again ?? 0) < 2) { m.open!.again = (m.open!.again ?? 0) + 1; m.job = undefined; have = false; this.remember() }
      }
      if (a.stop) {
        const x = await this.undo(e, id, m, 'Abgebrochen. Was der Autorouter bis dahin gerechnet hatte, verwirft EasyEDA.'); return { routing: 'abgebrochen', note: x.message, next: 'easyeda_board mit route verlegt neu.' }
      }
      const again = m.open?.wish ? m.open : undefined
      if (!have) try {
        await settled(m.path); if (again) a = { ...again.wish, ...a }
        const pre = loadBoardFile(m.path, m.board); checkWish(pre.nets, a); saved ??= backup(m.path)
        // Seit der Unterbrechung hat der Nutzer weitergearbeitet: Verlegt wird mit seinem Stand, und der ist jetzt der von vorher
        if (again && saved && m.mark?.sum !== markOf(m.path).sum) {
          if (this.alone) throw new Error('Seit der Unterbrechung wurde in EasyEDA etwas geändert, darum verlegt BoardLab nicht von selbst neu.')
          older = saved; saved = again.backup = backup(m.path); this.remember()
        }
        // Bei keep zählt, was vor dem ersten Versuch da lag, nicht was der abgebrochene davon übrig ließ
        const old = again && a.keep && saved && existsSync(saved) ? boardIn(saved, m.path, m.board) : undefined
        if (!again) this.start(m, 'Das Verlegen', saved, { wish: a })
        if (!a.keep) await e.invoke(id, BOARD, { ...args, clear: true }, 170_000)
        const b = await read(), planes = planeNets(b), at = Date.now(); await this.marked(m, besidesCopper(pre, b).length > 0)
        if (planes.length) { await this.draw(e, id, m, st.inner, b, joinPlanes(b, this.s.routing(b))); await settled(m.path); await this.marked(m, besidesCopper(b, loadBoardFile(m.path, m.board)).length > 0) }
        // Am Namen sicher erkannte Paare gleich mit anmelden, sonst verlegt der Router zwei einzelne Bahnen. Bus-Paare mit Abzweigen (CAN, RS-485) nur auf Wunsch: Die lässt er als Paar offen
        const pairs = [...(a.pairs ?? [])]
        for (const p of [...rulesOf(b).diffPairs ?? [], ...suggestPairs(b), ...guessPairs(b).map(g => g.pair)]) if (b.nets.includes(p.p) && b.nets.includes(p.n) && !pairs.some(q => q.includes(p.p) || q.includes(p.n)) && !BUS_PAIR.test(p.kind ?? pairKind(p.p)?.id ?? '')) pairs.push([p.p, p.n])
        // Paare zuerst, solange der Weg frei ist: Zusammen mit allem anderen blieben sie oft offen
        const fast = runDrc(planes.length ? await read() : b).airwires.length >= BIG, first = pairs.length ? b.nets.filter(n => n && !pairs.some(p => p.includes(n))) : planes, more = { ...(a.widths ? { widths: a.widths } : {}), ...(a.keep ? { keep: true as const, held: copperNets(old ?? b) } : {}), ...(saved ? { backup: saved } : {}), at, since: Date.now() }
        r = await (fast ? begin(planes, [], [], true) : begin(first, pairs, []))
        m.job = fast ? { id: r.job, planes, pairs: [], round: 1, fast, ...(pairs.length ? { single: pairs.map(p => p.join('/')) } : {}), ...more } : { id: r.job, planes, pairs, round: pairs.length ? 0 : 1, ...more }; if (r.mine?.length) m.job.mine = r.mine; this.remember()
      } catch (x) {
        if (!m.open) throw x
        // Beim Fortsetzen: Der Auftrag von vorher kann in EasyEDA noch rechnen, sein Ergebnis käme sonst zum Zurückgespielten dazu
        if (again && !m.open.waited && /nicht angelaufen/.test((x as Error).message)) { m.open.waited = true; this.remember(); throw new Error(`${(x as Error).message} Der unterbrochene Auftrag rechnet dort vermutlich noch. In einer Minute easyeda_board mit route: {} noch einmal, oder zurück mit ${RESTORE}.`) }
        throw await this.undo(e, id, m, (x as Error).message)
      }
      const waiting = () => ({ unfinished: `Der Autorouter von EasyEDA rechnet noch (${m.job!.fast && m.job!.round === 1 ? 'schnelle Stufe, ' : m.job!.round > 1 ? `Nacharbeit ${m.job!.round - 1}, ` : m.job!.round ? '' : 'zuerst die Paare, '}${Math.round(r.progress ?? 0)} %, seit ${Math.round((Date.now() - m.job!.at) / 1000)} s). Kein Fehler.`, ...late, ...(saved ? { backup: saved } : {}), next: 'easyeda_board nur mit route: {} noch einmal aufrufen; BoardLab wartet weiter.' + (Date.now() - m.job!.at > 600_000 ? ' Das dauert bei dicht belegten Platinen sehr lange. Dem Nutzer sagen und ihn wählen lassen: weiter warten, mit route: {"stop": true} abbrechen und mehr Platz oder Lagen geben, oder BoardLab verlegen lassen (easyeda_project mit boardlab_edits).' : '') })
      const stopped = () => this.undo(e, id, m, `Der Autorouter von EasyEDA ist nicht fertig geworden (${r.error ?? r.state}).`)
      await follow()
      // Scheiterte der letzte Aufruf beim Abbrechen, hat EasyEDA den Auftrag vielleicht doch beendet: Dann geht es mit dem Feinschliff weiter
      if (m.job?.late && m.job.after === undefined && r.state !== 'läuft' && r.state !== 'completed') { r = { job: r.job, state: 'completed' }; m.job.after = 0; this.remember() }
      const age = () => Date.now() - m.job!.at, slow = () => Date.now() - (m.job!.since ?? m.job!.at) > SLOW, cancel = () => e.invoke(id, ROUTE, { ...args, job: m.job!.id, stop: true }, 60_000)
      if (r.state === 'läuft' && age() > LATE) { m.job!.late = true; this.remember(); await cancel(); m.job!.after = 0; this.remember(); r = { job: r.job, state: 'completed' } }
      else if (r.state === 'läuft' && !m.job!.fast && slow()) {
        // Bis hier hat EasyEDA in dieser Runde nichts gesetzt: dieselbe Platine mit der schnellen Stufe noch einmal
        const j: NonNullable<Memo['job']> = m.job!; await cancel(); r = await begin(j.planes, [], j.pairs, true)
        m.job = { ...j, id: r.job, since: Date.now(), fast: true, round: 1, pairs: [], single: [...(j.single ?? []), ...j.pairs.map(p => p.join('/')).filter(p => !r.mine?.some(x => x.startsWith(p + ' ')))], mine: [...new Set([...j.mine ?? [], ...r.mine ?? []])] }; this.remember()
      }
      if (r.state === 'läuft') return waiting()
      if (r.state !== 'completed') throw await stopped()
      if (m.open) { m.open.mixed = true; this.remember() }
      let b = await read()
      // Gesperrtes Kupfer bleibt liegen: Netze damit lässt der Schritt aus; geht er nur im Ganzen (whole), entfällt er
      const step = async (next: Board, whole = false): Promise<void> => {
        let x = await this.draw(e, id, m, st.inner, b, next, true)
        const out = [...x?.locked ?? [], ...x?.missing ?? []]
        if (out.length) {
          m.job!.locked = [...new Set([...m.job!.locked ?? [], ...x!.locked ?? []])]; if (x!.missing?.length) m.job!.moved = [...new Set([...m.job!.moved ?? [], ...x!.missing])]; this.remember(); if (whole) return
          const no = new Set(out.map(n => b.nets.indexOf(n))), mix = <T extends { net: number }>(l: T[], was: T[]) => [...l.filter(t => !no.has(t.net)), ...was.filter(t => no.has(t.net))]
          x = await this.draw(e, id, m, st.inner, b, { ...next, tracks: mix(next.tracks, b.tracks), vias: mix(next.vias, b.vias) }, true)
        }
        if (x?.locked?.length || x?.missing?.length) { m.job!.locked = [...new Set([...m.job!.locked ?? [], ...x.locked ?? []])]; m.job!.moved = [...new Set([...m.job!.moved ?? [], ...out, ...x.locked ?? [], ...x.missing ?? []])].filter(n => !m.job!.locked?.includes(n)); this.remember() }
        if (x && !x.locked && !x.missing) b = await read()
      }
      // Nacharbeit: Was offen blieb oder zu dicht liegt, für sich neu verlegen; ein Paar, das nicht ging, als einzelne Bahnen
      const wrong = () => [...new Set([...badNets(b), ...(m.job!.fast ? skewNets(b) : [])])].filter(n => !m.job!.held?.includes(n))
      if (m.job!.after === undefined && m.job!.fast && m.job!.round === 1 && !m.job!.keep && !m.job!.late) { const x = unswapLayers(b); if (x) await step(x, true) }
      if (m.job!.after === undefined) for (let bad = wrong(); !m.job!.late && (!m.job!.round || bad.length && m.job!.round <= REWORK + Number(!!m.job!.fast)); bad = wrong()) {
        const j: NonNullable<Memo['job']> = m.job!, open = new Set(runDrc(b).airwires.map(x => b.nets[x.net])), drop = j.pairs.filter(p => p.some(n => open.has(n))), own = (l: string[]) => [...new Set([...l, ...j.pairs.filter(p => p.some(n => l.includes(n))).flat()])]
        // Nach den Paaren ist alles andere noch offen: nur Paare zurücknehmen, die nicht gingen
        const nets = j.round ? own(bad) : own(bad.filter(n => j.pairs.some(p => p.includes(n)))), away = nets.filter(n => !j.held?.includes(n))
        if (away.length) await e.invoke(id, BOARD, { ...args, clear: away }, 170_000)
        r = await begin(j.planes, [], drop); m.job = { ...j, id: r.job, since: Date.now(), round: j.round + 1, pairs: j.pairs.filter(p => !drop.includes(p)), single: [...(j.single ?? []), ...drop.map(p => p.join('/')).filter(p => !r.mine?.some(x => x.startsWith(p + ' ')))], mine: [...new Set([...j.mine ?? [], ...r.mine ?? []])] }; this.remember()
        await follow()
        if (r.state === 'läuft') return waiting()
        if (r.state !== 'completed') throw await stopped()
        b = await read()
      }
      // Feinschliff in Schritten: Auf großen Platinen dauert er länger als ein Aufruf warten darf, dann geht es mit dem nächsten Schritt weiter
      const job: NonNullable<Memo['job']> = m.job!, flat = new Set([...job.planes, ...job.held ?? []].map(n => b.nets.indexOf(n))), held = new Set((job.held ?? []).map(n => b.nets.indexOf(n))), gaps = () => job.planes.length ? runDrc(b).airwires : []
      const finish: (() => Promise<void> | undefined)[] = [
        () => step(pruneLoose(b, new Set(b.nets.map((_, i) => i).filter(i => i > 0 && !flat.has(i))))),
        () => gaps().length ? step(joinPlanes(b, this.s.routing(b))) : undefined, () => { const l = gaps(); return l.length ? step(padVias(b, l)) : undefined }, () => { const l = gaps(); return l.length ? step(closeGaps(b, l)) : undefined },
        () => step(dropSnaps(b, held)), () => { if (!job.widths) return; const w = widenTracks(b, job.widths, held); job.tight = w.tight; job.narrow = w.kept; return step(w.board) }, () => step(easeCopper(b, held))
      ]
      const WHAT = ['lose Enden entfernen', 'an Flächen anbinden', 'Vias in Kühlpads', 'Lücken in Flächen schließen', 'Reststücke entfernen', 'Bahnen verbreitern', 'Rundungsreste ausgleichen']
      // Ab hier geht es ohne den Autorouter weiter: Der nächste Aufruf darf nicht nach dessen Auftrag fragen
      if (job.after === undefined) { job.after = 0; this.remember() }
      for (let i = job.after; i < finish.length; i++) {
        if (i !== resumed && left() < (b.tracks.length > 400 ? 15_000 : 3000)) return { unfinished: `${job.late ? `Der Autorouter ist nach ${Math.round(LATE / 60_000)} Minuten abgebrochen, offene Netze stehen am Ende im Ergebnis. Der Feinschliff` : 'Der Autorouter ist durch, offene Netze stehen am Ende im Ergebnis. Der Feinschliff'} läuft noch (Schritt ${i + 1} von ${finish.length}).`, ...late, next: 'easyeda_board nur mit route: {} noch einmal aufrufen.' }
        this.s.step?.(`EasyEDA verlegt, Feinschliff ${i + 1} von ${finish.length}`); job.after = i + 1; this.remember()
        // Vorher gemerkt, damit ein zweiter Aufruf während des Schritts ihn nicht doppelt macht. Scheitert er, kommt er einmal noch dran
        try { await finish[i]() } catch (x) {
          if (job.tried !== i) { job.after = i; job.tried = i; this.remember(); throw x }
          job.failed = [...job.failed ?? [], WHAT[i]]; this.remember()
        }
      }
      const tight = job.tight ?? []
      const d = runDrc(b), open = [...new Set(d.airwires.map(x => b.nets[x.net]))]
      const result = {
        // „fertig“ nur, wenn alles verbunden ist: Sonst liest eine KI darüber hinweg, dass noch Netze offen sind
        routing: !open.length ? 'fertig' : job.late ? 'abgebrochen' : 'unvollständig', seconds: Math.round((Date.now() - job.at) / 1000), tracks: b.tracks.length, vias: b.vias.length, open: d.airwires.length, ...(open.length ? { open_nets: open.slice(0, 20), ...(open.length > 20 ? { shortened: [{ field: 'open_nets', total: open.length, returned: 20, next: 'nach easyeda_check: net_overview mit status open' }] } : {}) } : {}), ...(job.late ? { stopped: `Nach ${Math.round(LATE / 60_000)} Minuten abgebrochen. Die offenen Netze hat der Autorouter von EasyEDA nicht geschafft.` } : {}), ...(tight.length ? { narrower_in_places: tight } : {}), ...(job.single?.length ? { not_as_pair: job.single } : {}), ...(job.mine?.length ? { your_pairs: `Diese Paare hat der Nutzer in EasyEDA angelegt, sie bleiben bestehen: ${job.mine.join(', ')}. Ist eines noch offen, dort Platz schaffen oder das Paar in EasyEDA auflösen.` } : {}), ...late, ...(job.failed?.length ? { not_done: `Zweimal gescheitert und ausgelassen: ${job.failed.join(', ')}. easyeda_check zeigt, was offen ist.` } : {}), ...(job.moved?.length ? { not_touched_up: `Das Kupfer lag zwischendurch nicht so, wie BoardLab es gelesen hatte. Nicht in jedem Schritt nachgebessert: ${job.moved.join(', ')}` } : {}), ...(job.narrow?.length ? { kept_width: `Wegen keep nicht breiter gemacht: ${job.narrow.join(', ')}` } : {}), ...(job.locked?.length ? { locked_copper: `Gesperrte Leiterbahnen blieben, wie sie sind. Nicht nachgebessert: ${job.locked.join(', ')}` } : {}), ...(saved ? { backup: saved } : {}), ...(older ? { older_backup: `${older} (vor dem ersten Versuch)` } : {}),
        next: open.length ? 'Offene Netze: Teile im Weg versetzen (place) und mit route neu verlegen, oder die Stelle mit tracks und vias selbst schließen.' : 'easyeda_check prüft den Stand.'
      }
      await this.marked(m); const wish = m.open?.wish; this.end(m, `Das Verlegen in EasyEDA ist zu Ende geführt, obwohl niemand mehr darauf gewartet hat: ${result.routing}${open.length ? `, ${open.length} Netze sind noch offen` : ''}.${saved ? ` Zurück zum Stand davor: ${RESTORE}.` : ''} Weiter mit easyeda_check.`, { ...result, wish })
      return result
    })
  }

  /** Vorgaben aus einer früheren Sitzung, die beim letzten Lesen dazukamen */
  private restored: string[] = []
  /** gespeicherte Vorgaben, deren Netz es nicht mehr gibt */
  private lost: string[] = []; private merged: string[] = []; /** auf umbenannte Netze gewandert */ private renamed: string[] = []; /** vorher zurückgelegt, gilt wieder */ private revived: string[] = []
  /** Stand aus EasyEDA lesen und ins offene Projekt übernehmen */
  private load(m: Memo, state: string): Board {
    const s = this.s, base = loadBoardFile(m.path, m.board), file = this.own(m.path)
    // Eigene Angaben (Lagenaufbau, Freigaben, Messwerte) gehören zu einer Platine: nicht auf die zweite im selben Projekt übertragen
    const here = file && (this.loaded?.docs === s.docs ? this.loaded.board === m.board : !m.board || sameBoard(s.board!, base))
    this.reading = true; this.restored = []; this.lost = []; this.merged = []; this.renamed = []; this.revived = []
    try {
      if (here) {
        s.board = carryOver(s.board!, base, this.pulled?.base)
        // Zurückgelegtes bei jedem Stand neu versuchen: Das Netz kann wieder da sein
        if (m.inputs?.waiting) this.take(m, withInputs(s.board!, { waiting: m.inputs.waiting }), false)
      }
      else { s.openProject({ path: m.path, ...(m.board ? { board: m.board } : {}) }); this.take(m, withInputs(s.board!, m.inputs), true) }
    } finally { this.reading = false }
    this.loaded = { docs: s.docs, path: m.path, ...(m.board ? { board: m.board } : {}) }; this.pulled = { base, shown: s.board!, state }; s.read = base; m.state = state
    // Namen und Plätze von heute merken, sonst fände die nächste Sitzung nach einer zweiten Umbenennung nichts mehr
    if (m.inputs) m.inputs = this.withWaiting(inputsOf(s.board!, base, m.inputs), m)
    return s.board!
  }
  private take(m: Memo, w: Restored, first: boolean) {
    if (w.said.length) { if (first) this.s.adopt(w.board); else this.s.board = w.board }
    if (first) this.restored = w.said; this.lost = w.lost; this.merged = w.merged; this.renamed = w.renamed; this.revived = w.back
    if (m.inputs) { const { waiting: _, ...rest } = m.inputs; m.inputs = w.waiting ? { ...rest, waiting: w.waiting } : rest }
  }
  /** Was in EasyEDA zu ändern ist: die Layoutkritik mit ihren Aufrufen, übersetzt für easyeda_board */
  private fixes(b: Board): object[] {
    if (!b.tracks.length) return [{ what: 'Noch nichts verlegt', change: { tool: 'easyeda_board', args: { route: {} } } }]
    return critique(b, releaseState(b), { limit: 6 }).items.map(x => { const change = stepForEasy(x.fix); return { what: x.what, ...(change ? { change } : { change_unknown: 'Kein sicherer Vorschlag.' }), ...(x.note ? { note: noteForEasy(x.note) } : {}) } })
  }
  /** In BoardLab geändert, aber noch nicht in EasyEDA? */
  private unsent(m: Memo): string[] { const p = this.pulled, b = this.s.board; return !p || !b || b === p.shown || !this.own(m.path) ? [] : ownChanges(b, p.shown) }

  /**
   * EasyEDA 4.1.128 meldet nach dem Verlegen im laufenden Fenster manchmal offene Verbindungen, die es nicht gibt; frisch geöffnet ist derselbe Stand fehlerfrei.
   * Sieht BoardLab ein so gemeldetes Netz als verbunden, prüft EasyEDA eine Kopie der gespeicherten Dateien unsichtbar nach. Weg fällt nur, was es dort selbst nicht mehr meldet
   */
  private async verified(e: Easy, m: Memo, b: Board, drc: EasyDrc[], total: number): Promise<{ drc: EasyDrc[]; total: number }> {
    const was = { drc, total }, netOf = (d: EasyDrc) => /connect/i.test(d.rule) ? /\(([^()]*)\)/.exec(d.a || d.b || '')?.[1] ?? '' : '', open = new Set(runDrc(b).airwires.map(w => b.nets[w.net])), odd = drc.filter(d => { const n = netOf(d); return n && !open.has(n) }); if (!odd.length) return was
    this.s.step?.('EasyEDA prüft eine frische Kopie nach')
    // Reste eines abgebrochenen Laufs: nur eigene Ordner, älter als eine Stunde
    let old: string[] = []; try { old = readdirSync(tmpdir()).filter(f => f.startsWith(COPY)) } catch { /* nicht lesbar */ }
    for (const f of old) try { const p = join(tmpdir(), f); if (Date.now() - statSync(p).mtimeMs > 3_600_000) rmSync(p, { recursive: true, force: true }) } catch { /* noch in Benutzung */ }
    let tmp: string; try { tmp = mkdtempSync(join(tmpdir(), COPY)) } catch { return was }
    const dir = join(tmp, basename(dirname(m.path))), copy = join(dir, basename(m.path)); let id = ''
    try {
      mkdirSync(dir); for (const f of [basename(m.path), 'pcb', 'sch', 'panel']) if (existsSync(join(dirname(m.path), f))) cpSync(join(dirname(m.path), f), join(dir, f), { recursive: true })
      id = (await e.call<{ sessionId: string }>('open', { path: copy, headless: true }, 90_000)).sessionId
      const r = await e.invoke<{ drc: EasyDrc[] | null; drcTotal?: number }>(id, CHECK, { board: m.board }, 90_000), all = r.drc?.length ?? 0; if (!r.drc) return was
      // Ist die erste Liste gekürzt, weiß niemand, was hinter den Fehlalarmen stand: Dann zählt die Prüfung der Kopie
      if (total > drc.length) return { drc: r.drc, total: r.drcTotal ?? all }
      if ((r.drcTotal ?? 0) > all) return was
      const real = new Set(r.drc.map(netOf)), gone = new Set(odd.filter(d => !real.has(netOf(d)))); return { drc: drc.filter(d => !gone.has(d)), total: total - gone.size }
    } catch { return was } finally {
      // Dauerte das Öffnen zu lange, ist die Kopie womöglich trotzdem noch aufgegangen
      id ||= (await e.sessions().catch(() => [])).find(s => s.path && s.path.replace(/\\/g, '/').toLowerCase().includes(basename(tmp).toLowerCase()))?.sessionId ?? ''
      if (id) await e.call('session.close', { session: id, destroy: true }).catch(() => undefined)
      try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* EasyEDA hält die Kopie noch: Der nächste Lauf räumt sie weg */ }
    }
  }

  async check(a: { limit?: number; discard?: boolean; drop_waiting?: boolean; boards?: number; model?: string }) {
    const m = this.need(); this.sync(m); const work = m.open; if (work && this.mine !== m) this.said = work.at
    const lim = Math.min(a.limit ?? 12, 60), own = this.unsent(m)
    if (own.length && !a.discard) throw new Error(`In BoardLab gibt es Änderungen, die noch nicht in EasyEDA sind: ${own.slice(0, 5).join('; ')}${own.length > 5 ? ' …' : ''}. ${this.free ? 'Zuerst easyeda_push (Lage, Kupfer und neue Flächen), oder' : 'Gewollte Änderungen mit easyeda_board und easyeda_schematic in EasyEDA anlegen, dann'} mit discard true verwerfen.`)
    return this.at(async (e, id) => {
      const r = await e.invoke<{ erc: EasyErc[] | null; drc: EasyDrc[] | null; drcTotal?: number; notes: string[] }>(id, CHECK, { board: m.board }, 150_000)
      const state = await settled(m.path)
      // Halb geschrieben gelesen: Als Runde gezählt, sähe Fehlendes wie behoben aus
      const half = cutOff(loadBoardFile(m.path, m.board)); if (half && m.round && !m.half && m.torn !== state) { m.torn = state; this.remember(); throw new Error('Die Platinendatei ist unvollständig, vermutlich schreibt EasyEDA sie gerade. Nichts gezählt. In ein paar Sekunden noch einmal prüfen; bleibt es so, das Projekt in EasyEDA speichern.') }
      if (a.drop_waiting && m.inputs?.waiting) { const { waiting: _, ...rest } = m.inputs; m.inputs = Object.keys(rest).length ? rest : undefined }
      const b = this.load(m, state), cut = r.drc ? await this.verified(e, m, b, r.drc, r.drcTotal ?? r.drc.length) : null; if (cut) { r.drc = cut.drc; r.drcTotal = cut.total }
      if (half) r.notes.push('Die Platinendatei ist teilweise beschädigt. Was fehlt, ist nicht geprüft')
      if (r.drc && (r.drcTotal ?? 0) > r.drc.length) r.notes.push(`Platinenprüfung von EasyEDA: nur ${r.drc.length} von ${r.drcTotal} Meldungen ausgewertet. Zuerst diese beheben, dann noch einmal prüfen`)
      // Zuerst der Katalog: Nennspannung und Nennstrom der bestellten Teile stehen dort
      learnKept(b)
      const stock = a.boards ? await this.s.askStock(a.boards).catch((x: Error) => { r.notes.push(`Teileverfügbarkeit nicht geprüft: ${x.message}`); return undefined }) : undefined
      const points: Point[] = [
        ...boardPoints(b),
        ...ercPoints(r.erc ?? []), ...drcPoints(r.drc ?? []).map(p => p.at ? { ...p, at: spot(p.at) } : p)
      ]
      for (const t of [...(stock?.short ?? []).map(x => `Nicht genug auf Lager: ${x}`), ...(stock?.nearly_gone ?? []).map(x => `Bestand knapp: ${x}. Ersatz bereithalten`), ...(stock?.does_not_fit ?? [])]) points.push({ from: 'Teilekatalog', level: 'warn', text: t })
      const c = compareRounds(m.round, points), first = !m.round; m.round = c.round; m.half = half || undefined; m.torn = undefined; this.remember()
      const run = this.s.runChecks({ limit: 3 }) as { verdict: string; blockers?: string[]; open_points?: string[]; layout_quality: { score: number | null } }
      const order = (l: Point[]) => [...l].sort((x, y) => +(y.level === 'error') - +(x.level === 'error')), k = cuts(), view = (f: string, l: Point[]) => k.take(f, order(l), lim, 'easyeda_check mit größerem limit (höchstens 60), sonst zuerst diese beheben').map(p => ({ from: p.from, level: p.level, text: p.text, ...(p.at ? { at: p.at } : {}) }))
      const errors = [...c.fresh, ...c.stayed].filter(p => p.level === 'error').length, unchecked = [...r.notes, ...(r.erc ? [] : ['Schaltplanprüfung von EasyEDA nicht gelaufen']), ...(r.drc ? [] : ['Platinenprüfung von EasyEDA nicht gelaufen'])]
      const now = Date.now(), model = a.model?.trim().slice(0, 40); m.past = [...m.past ?? [], { n: c.round.n, at: now, errors, warnings: c.fresh.length + c.stayed.length - errors, score: run.layout_quality.score, ...(m.began ? { took: Math.round((now - m.began) / 1000) } : {}), ...(model ? { model } : {}) }].slice(-60); m.began = now; this.remember()
      this.s.easyRound = { n: c.round.n, fixed: first ? 0 : c.fixed.length, fresh: first ? 0 : c.fresh.length, open: c.fresh.length + c.stayed.length }
      const fixes = !errors && !unchecked.length && run.verdict === 'bestellfertig' ? [] : this.fixes(b)
      const final = !errors && !unchecked.length && run.verdict === 'bestellfertig' && !work
      return {
        ...(work ? this.mine === m || elsewhere(work) ? { running: `${this.mine === m ? runningText(work) : BUSY_ELSEWHERE} Offene Netze in dieser Prüfung sagen noch nichts.` } : { interrupted: brokenText(work) } : {}),
        round: c.round.n, final, verdict: run.verdict, ...(this.restored.length ? { restored: `Aus der letzten Sitzung übernommen: ${this.restored.join(', ')}. Hat sich daran etwas geändert, mit set_net_voltage, set_net_rules oder set_stackup neu eintragen.` } : {}), ...(this.renamed.length ? { renamed: `Vorgaben sind mit ihrem Netz gewandert: ${this.renamed.slice(0, 20).join(', ')}${this.renamed.length > 20 ? ' …' : ''}. Stimmt das nicht, am richtigen Netz neu eintragen.` } : {}), ...(this.revived.length ? { back: `Zurückgelegte Vorgaben gelten wieder: ${this.revived.join(', ')}.` } : {}), ...(this.lost.length ? { not_restored: `Zurückgelegt, nicht gelöscht: ${this.lost.join(', ')}. Das Netz ist nicht mehr zu erkennen, oder die Lagenzahl ist eine andere. Taucht es wieder auf, gilt die Vorgabe von selbst wieder. Sonst mit dem Nutzer klären, am heutigen Netz neu eintragen und danach easyeda_check mit drop_waiting: true.` } : {}), ...(this.merged.length ? { conflict: `Widersprüchliche Vorgaben: ${this.merged.join('; ')}. Sind die Netze absichtlich verbunden? Sonst ist es ein Kurzschluss. Mit dem Nutzer klären und den richtigen Wert eintragen; der andere bleibt zurückgelegt, bis die Netze wieder getrennt sind oder easyeda_check mit drop_waiting: true ihn verwirft.` } : {}), errors, warnings: c.fresh.length + c.stayed.length - errors, layout_score: run.layout_quality.score, ...(b.tracks.length ? { layout_opinion: opinionShort(b, run.open_points) } : {}), ...(stock ? { stock } : {}),
        ...(first ? {} : { fixed: k.take('fixed', c.fixed, 20, 'erledigt, keine weitere Ansicht'), fixed_total: c.fixed.length }), [first ? 'findings' : 'new']: view(first ? 'findings' : 'new', c.fresh), ...(c.fresh.length > lim ? { [first ? 'findings_total' : 'new_total']: c.fresh.length } : {}),
        ...(first ? {} : { still_open: view('still_open', c.stayed), ...(c.stayed.length > lim ? { still_open_total: c.stayed.length } : {}) }), ...k.out(),
        ...(run.blockers?.length ? { blockers: run.blockers } : {}), ...(run.open_points?.length ? { open_points: run.open_points } : {}), ...(unchecked.length ? { not_checked: unchecked } : {}), ...(fixes.length ? { fixes } : {}), ...(r.drcTotal && r.drcTotal > 300 ? { easyeda_total: r.drcTotal } : {}),
        next: final ? 'Keine Fehler mehr. release_check zeigt, was der Nutzer vor der Bestellung selbst bestätigt.' : !errors && !unchecked.length && !run.blockers?.length ? `BoardLab und EasyEDA melden keine Fehler mehr. ${run.open_points?.some(x => x.startsWith(AI_REVIEW)) ? 'Die KI-Prüfung steht noch aus: review_board ohne Angaben aufrufen und jeden Schritt beantworten. ' : ''}Was sonst unter open_points steht, verbessern oder dem Nutzer nennen und ihn entscheiden lassen (accept_warning).` : `Alles in EasyEDA beheben, BoardLab prüft nur: Schaltplan mit easyeda_schematic, danach easyeda_board mit sync; Anordnung und Leiterbahnen mit easyeda_board.${fixes.some(f => 'change' in f) ? ' fixes nennt fertige Aufrufe, noch nicht durchgerechnet: einen ausführen, dann easyeda_check.' : ''}`
      }
    })
  }

  async push(a: { what?: ('placement' | 'copper')[]; force?: boolean; discard?: boolean }) {
    const m = this.need(), p = this.pulled, b = this.s.board, what = a.what ?? ['placement', 'copper']
    if (!this.free) throw new Error('Nichts übertragen: Geändert wird in EasyEDA (easyeda_board), BoardLab prüft nur. Will der Nutzer ausdrücklich, dass BoardLab anordnet oder verlegt: easyeda_project mit action "open", path und boardlab_edits true, dann easyeda_check, hier ändern und easyeda_push.')
    if (!p || !b || !this.own(m.path)) throw new Error('Zuerst easyeda_check aufrufen: BoardLab braucht den Stand aus EasyEDA, um zu sehen, was sich geändert hat.')
    this.clear(m)
    return this.at(async (e, id) => {
      const st = await e.invoke<BoardState>(id, STATE, { board: m.board, save: true }), now = await settled(m.path)
      if (now !== p.state && !a.force) {
        const other = allChanges(p.base, loadBoardFile(m.path, m.board))
        if (other.length) throw new Error(`Nichts übertragen: In EasyEDA wurde seit dem letzten easyeda_check etwas geändert (${few(other, 4, '; ')}). Entweder easyeda_check mit discard true (der Stand aus EasyEDA gilt) oder, wenn der Nutzer das will, easyeda_push mit force true (der Stand aus BoardLab gilt).`)
      }
      const known = new Set(p.base.footprints.map(f => f.ref)), all = what.includes('placement') ? movedParts(p.base, b, st.parts) : { parts: [], unknown: [] }, moved = { ...all, unknown: all.unknown.filter(r => !known.has(r)) }
      // Vias zwischen Innenlagen, die schon in EasyEDA liegen, bleiben dort stehen (scripts.ts, wipe)
      const there = new Set(p.base.vias.filter(v => v.span).map(v => `${v.at.x} ${v.at.y} ${v.span}`)), cu = what.includes('copper') ? copperFor({ ...b, vias: b.vias.filter(v => !v.span || !there.has(`${v.at.x} ${v.at.y} ${v.span}`)) }, st.inner) : null
      const has = new Set(st.pours), sent = new Set<Pour>(), pours: { net: string; layer: number; poly: (number | 'L')[] }[] = []
      for (const q of cu ? b.pours ?? [] : []) { const layer = q.layer === 'F.Cu' ? 1 : q.layer === 'B.Cu' ? 2 : st.inner[Number(/^In(\d+)/.exec(q.layer)?.[1] ?? 0) - 1], net = b.nets[q.net]; if (q.net && net && !q.trunk && q.outline.length > 2 && layer && !has.has(`${net} ${layer}`)) { sent.add(q); pours.push({ net, layer, poly: polyFor(q.outline) }) } }
      // Danach gilt der Stand aus EasyEDA: Was dort nicht ankommt, wäre in BoardLab weg. Leistungsflächen legt das Verlegen selbst an, sie stehen nur in der Antwort
      const trunks = (b.pours ?? []).filter(q => q.trunk && !p.shown.pours?.includes(q)), lost = [...otherChanges(b, p.shown, q => sent.has(q) || !!q.trunk), ...(what.includes('placement') ? [] : sameLayout(b, p.shown, true, false)), ...(cu ? [] : sameLayout(b, p.shown, false, true))]
      if (lost.length && !a.discard) throw new Error(`Nichts übertragen. Diese Änderungen aus BoardLab kämen nicht mit und wären danach hier weg: ${lost.slice(0, 6).join('; ')}${lost.length > 6 ? ` und ${lost.length - 6} weitere` : ''}. Umriss, Löcher, Sperrflächen und Texte mit easyeda_board anlegen, Teile und Netze mit easyeda_schematic, Angaben an Teilen und Einstellungen von Flächen in EasyEDA selbst. Oder, wenn der Nutzer darauf verzichtet, easyeda_push mit discard true.`)
      const bad = cu ? runDrc(b).violations.filter(v => v.severity === 'error') : []
      if (!moved.parts.length && (!cu || !sameLayout(p.base, b, false).length) && !pours.length) return { transferred: false, note: 'BoardLab und EasyEDA stimmen schon überein.', ...(moved.unknown.length ? { only_in_boardlab: moved.unknown } : {}) }
      const saved = backup(m.path)
      const r = await this.once(m, 'Die Übertragung aus BoardLab', saved, () => e.invoke<{ place: { moved: number; missing: string[]; locked: string[] }; removed: number; created: number; kept?: Kept; tracks: number; vias: number }>(id, PUSH, { board: m.board, parts: moved.parts, copper: !!cu, lines: cu?.lines ?? [], vias: cu?.vias ?? [], pours }, 170_000))
      const state = await settled(m.path), back = loadBoardFile(m.path, m.board), diff = sameLayout(b, back, what.includes('placement'), what.includes('copper'))
      const skipped = [...cu?.skipped ?? [], ...(cu ? trunks.map(q => `Leistungsfläche ${b.nets[q.net]} auf ${q.layer}: In EasyEDA liegt nur die Leiterbahn, bei hohem Strom dort breiter machen oder eine Fläche anlegen`) : []), ...(cu ? looseTerminals(b, p.shown) : [])]
      this.s.board = { ...keepOwn(b, back), ...(b.judged ? { judged: b.judged } : {}), ...(b.rules ? { rules: b.rules } : {}), ...keepBuild(b, back, p.base) }; this.loaded = { docs: this.s.docs, path: m.path, ...(m.board ? { board: m.board } : {}) }; this.pulled = { base: back, shown: this.s.board!, state }; this.s.read = back; m.state = state; this.remember()
      return {
        transferred: true, moved: r.place.moved, ...(cu ? { tracks: r.tracks, vias: r.vias } : {}), ...(pours.length ? { pours: pours.length } : {}), ...(r.place.locked.length ? { locked_in_easyeda: r.place.locked } : {}), ...(moved.unknown.length ? { only_in_boardlab: moved.unknown } : {}),
        ...(cu?.arcs ? { note: `${cu.arcs} Bögen stehen in EasyEDA als kurze Geraden.` } : {}), ...(skipped.length ? { not_transferred: [...new Set(skipped)] } : {}), ...(r.kept ? { kept_copper: keptText(r.kept) } : {}), ...(lost.length ? { discarded: clip(lost, 20, 'sie sind verworfen, keine weitere Ansicht') } : {}), ...(diff.length ? { differs: clip(diff, 10, 'easyeda_check zeigt den ganzen Stand') } : { verified: 'Aus EasyEDA zurückgelesen: Lage und Kupfer stimmen.' }), ...(saved ? { backup: saved } : {}),
        ...(bad.length ? { rule_errors: { total: bad.length, examples: bad.slice(0, 5).map(v => v.text) } } : {}),
        next: bad.length ? `Die Regelprüfung meldet im übertragenen Stand ${bad.length} Fehler (rule_errors): beheben und erneut übertragen.` : 'easyeda_check prüft den neuen Stand auch mit den Regeln von EasyEDA.'
      }
    })
  }
}

const ref = z.string().regex(/^[A-Za-z][\w-]{0,19}$/, 'Bezeichner wie "R1"'), pins = z.array(z.string().max(80)).max(400), xy = z.number().min(-2000).max(2000)
/**
 * Ohne EasyEDA auf dem Rechner wird nur easyeda_project angeboten: Die Liste steht in jedem Gespräch und kostet dort Platz.
 * Gesucht wird beim Start des Servers.
 */
export function registerEasyTools(tool: ToolFn, s: Session, turn?: (run: () => Promise<unknown>) => unknown) {
  const w = new Wechsel(s, turn), run = <A>(f: (a: A) => Promise<unknown>) => async (a: A) => { try { return await f(a) } finally { w.settle() } }
  if (findEasy()) { s.easyLock = name => w.lock(name); s.onInputs = b => w.keepInputs(b); s.easyNews = n => w.news(n); s.easyUnread = n => w.unheard(n); s.easyEnd = () => w.leave(); w.resume() }
  tool('easyeda_project', 'EasyEDA Pro: Projekt anlegen, öffnen, Teile suchen, Stelle zeigen, Stand, Sicherung zurückspielen.¦ Die Platine entsteht und ändert sich nur in EasyEDA, BoardLab prüft: easyeda_schematic → easyeda_board → easyeda_check → in EasyEDA beheben → easyeda_check. Gearbeitet wird im Projektordner (.eprj3), den EasyEDA und die Festplatte gegenseitig aktuell halten. Vor jeder Änderung legt BoardLab eine Sicherung an. Bricht ein Aufruf ab, bringt BoardLab die Änderung zu Ende; war das nicht möglich, steht interrupted in der Antwort.', {
    action: z.enum(['status', 'create', 'open', 'search', 'show', 'restore']).describe('¦restore: Stand vor der letzten Änderung von BoardLab zurückholen; was seitdem dazukam, geht verloren, darum vorher den Nutzer fragen'), confirm: z.string().max(12).optional().describe('¦restore: Zahl aus der Ablehnung, erst nach dem Ja des Nutzers'), name: z.string().optional().describe('¦create: Name aus Buchstaben, Ziffern, Bindestrich'), path: z.string().optional().describe('.eprj3-Datei'), board: z.string().optional().describe('¦open: welche Platine, wenn es mehrere gibt'), query: z.string().max(100).optional().describe('¦search: z. B. "AMS1117-3.3"'), place: z.string().optional().describe('show: Teil oder "x,y"¦ (at aus einem Befund)'), boardlab_edits: z.boolean().optional().describe('nur auf ausdrücklichen Wunsch: BoardLab ändert selbst¦; open')
  }, run(a => w.project(a)), 'files')
  if (!findEasy()) return
  tool('easyeda_schematic', 'Schaltplan in EasyEDA ändern; antwortet mit Pins und Fehlern.¦ Teile kommen per LCSC-Nummer, verbunden wird über Netznamen. Ein Pin, der schon in einem Netz hängt, wechselt in das neue. BoardLab sucht für jedes Teil einen freien Platz. Große Schaltpläne brauchen mehrere Aufrufe: Steht unfinished in der Antwort, denselben Aufruf wiederholen.', {
    parts: z.array(z.object({ ref, lcsc: z.string().regex(/^C\d{1,12}$/, 'LCSC-Nummer wie "C6186"') }).strict()).max(60).optional().describe('▸neue Teile {ref, lcsc}¦'), nets: z.record(z.string(), pins).optional().describe('{"GND": ["U1.1", "C1.2"]}; statt der Nummer geht der Pinname, er trifft alle Pins dieses Namens¦; mehrere Nummern auf einmal: "U1.41,40,1"'),
    unused: pins.optional().describe('absichtlich frei'), disconnect: pins.optional(), remove: z.array(ref).max(200).optional().describe('¦Teile entfernen'), show: z.array(ref).max(100).optional().describe('Pins zeigen'), all: z.boolean().optional().describe('¦Pins und Netze aller Teile zeigen')
  }, run(a => w.schematic(a)), 'files')
  tool('easyeda_board', 'Platine in EasyEDA ändern. Ecke links oben 0/0.¦ mm, y nach unten. Reihenfolge innerhalb eines Aufrufs: layers, clear, sync, outline, place, keepouts, holes, texts, pours, route. tracks, vias und remove gehen nur in einem eigenen Aufruf.', {
    sync: z.boolean().optional().describe('Schaltplan holen'), layers: z.union([z.literal(2), z.literal(4), z.literal(6), z.literal(8)]).optional().describe('Kupferlagen'),
    outline: z.object({ width: z.number().min(3).max(1000).optional(), height: z.number().min(3).max(1000).optional(), radius: z.number().min(0).max(100).optional().describe('Eckenradius'), points: z.array(z.tuple([xy, xy])).min(3).max(600).optional().describe('freie Form als Vieleck in mm, statt width und height') }).strict().optional().describe('▸{width, height, radius} oder {points: [[x, y], …]}¦; ersetzt den Umriss'),
    place: z.array(z.object({ ref, x: xy, y: xy, rotation: z.number().min(-360).max(360).optional(), side: z.enum(['top', 'bottom']).optional() }).strict()).max(500).optional().describe('▸{ref, x, y, rotation, side}¦'), clear: z.union([z.boolean(), z.array(z.string()).max(300)]).optional().describe('Bahnen und Vias löschen¦: true = alle, sonst Netze; Gesperrtes bleibt'),
    keepouts: z.array(z.object({ x: xy, y: xy, width: z.number().min(0.1).max(1000), height: z.number().min(0.1).max(1000), parts: z.boolean().optional().describe('auch Teile sperren'), layer: z.string().optional().describe('¦nur diese Lage, z. B. "F.Cu"') }).strict()).max(40).optional().describe('▸kupferfreie Rechtecke {x, y, width, height}, z. B. unter einer Antenne¦; ersetzt frühere aus BoardLab'),
    holes: z.array(z.object({ x: xy, y: xy, diameter: z.number().min(0.5).max(10) }).strict()).max(40).optional().describe('▸Befestigungslöcher ohne Kupfer {x, y, diameter}¦; ersetzt frühere aus BoardLab'),
    texts: z.array(z.object({ text: z.string().min(1).max(60), x: xy, y: xy, height: z.number().min(0.7).max(20).optional(), rotation: z.number().min(-360).max(360).optional(), side: z.enum(['top', 'bottom']).optional() }).strict()).max(80).optional().describe('▸Bestückungsdruck {text, x, y, height, rotation, side}, z. B. „CANH" neben der Klemme¦; Lage = Mitte, height Standard 1 mm; ersetzt frühere aus BoardLab'),
    pours: z.array(z.object({ net: z.string().min(1), layer: z.string() }).strict()).max(32).optional().describe('▸Flächen über die ganze Platine {net, layer}¦, z. B. {"net": "GND", "layer": "B.Cu"}'),
    route: z.object({ widths: z.record(z.string(), z.number().min(0.05).max(20)).optional().describe('Netz → Breite in mm'), pairs: z.array(z.array(z.string().min(1)).length(2)).max(30).optional().describe('Paare, z. B. [["USB_DP", "USB_DN"]]¦; am Namen erkannte kommen von selbst dazu'), keep: z.boolean().optional().describe('vorhandene behalten'), stop: z.boolean().optional().describe('¦laufenden Autorouter abbrechen') }).strict().optional().describe('▸Autorouter von EasyEDA {widths, pairs, keep}¦, gründliche Stufe; Netze mit Fläche bekommen Vias. Steht unfinished in der Antwort: noch einmal nur mit route {}'),
    tracks: z.array(z.object({ net: z.string(), layer: z.string(), width: z.number().min(0.05).max(20).optional(), points: z.array(z.tuple([xy, xy])).min(2).max(200) }).strict()).max(100).optional().describe('▸einzelne Bahnen {net, layer, width, points: [[x, y], …]}¦, nur 0/45/90°, vorher geprüft'), vias: z.array(z.object({ net: z.string(), x: xy, y: xy }).strict()).max(300).optional().describe('▸{net, x, y}¦ in Standardgröße'),
    remove: z.array(z.object({ net: z.string(), layer: z.string().optional(), at: z.tuple([xy, xy]).optional(), area: z.object({ x: xy, y: xy, width: z.number().positive(), height: z.number().positive() }).strict().optional() }).strict()).max(100).optional().describe('▸Bahnen und Vias eines Netzes entfernen {net, layer, at, area}¦: alle, am Punkt at oder ganz im Rechteck area')
  }, run(a => w.board(a as Parameters<Wechsel['board']>[0])), 'files')
  tool('easyeda_check', 'Stand aus EasyEDA holen, in beiden Programmen prüfen, mit der letzten Runde vergleichen: fixed, new, still_open; fixes = Änderungen für EasyEDA.¦ Danach ist die Platine in BoardLab offen; view_board, run_drc, design_review und alle prüfenden Werkzeuge arbeiten mit ihr; geändert wird sie in EasyEDA. Eigene Angaben aus BoardLab (Netzklassen, Lagenaufbau, Freigaben, Gehäuse) bleiben erhalten.', {
    limit: z.number().int().min(1).optional().describe('¦höchstens so viele Befunde je Liste, Standard 12, mehr als 60 zählt als 60'), model: z.string().max(40).optional().describe('¦dein Modellname, für den Verlauf im Fenster'), discard: z.boolean().optional().describe('Eigenes verwerfen¦, das nur in BoardLab steht'), drop_waiting: z.boolean().optional().describe('¦zurückgelegte Vorgaben (not_restored, conflict) endgültig verwerfen, nur auf Wunsch des Nutzers'), boards: z.number().int().min(1).max(100000).optional().describe('Bestand bei JLCPCB für so viele Platinen')
  }, run(a => w.check(a)))
  tool('easyeda_push', 'Nur auf ausdrücklichen Wunsch: Anordnung und Kupfer aus BoardLab nach EasyEDA übertragen.¦ Braucht easyeda_project open mit boardlab_edits. Schaltplan, Netze und Bauteile selbst ändert nur easyeda_schematic. In EasyEDA ist es ein Rückgängig-Schritt. Wurde dort inzwischen etwas geändert, überträgt BoardLab nichts und sagt es. Umriss, Texte, Löcher und neue Teile gehen nicht mit; auch das sagt es vorher. In EasyEDA gesperrte Bahnen bleiben stehen.', {
    what: z.array(z.enum(['placement', 'copper'])).min(1).optional().describe('¦Standard: beides'), force: z.boolean().optional().describe('¦Änderungen in EasyEDA überschreiben, nur wenn der Nutzer es will'), discard: z.boolean().optional().describe('¦verwerfen, was nicht nach EasyEDA geht')
  }, run(a => w.push(a)), 'replace')
}
