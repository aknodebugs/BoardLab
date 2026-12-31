// Was BoardLab in EasyEDA angefangen hat, bleibt nie halb liegen: Vor dem ersten Eingriff steht auf der Platte, was geschieht und wo die Sicherung
// liegt. Reißt die Verbindung ab, geht es im Hintergrund zu Ende (easyedaTools.ts); wird der Server selbst beendet, nennt es der nächste und bietet
// Fortsetzen oder Zurückspielen an. Hier: der Vermerk, seine Texte und die Sicherung.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { unzipSync } from 'fflate'
import { importBoard } from '../core/importBoard'
import type { Board, Track, Via } from '../core/model'
import { alive, homeDir, readJson, replaceFile } from '../net/heim'
import { eprj3Board } from './eprj3'

/** Angefangene Änderung in EasyEDA. Steht sie noch da und arbeitet niemand mehr daran, ist sie unterbrochen */
export interface Work<Wish = object, Setup = object> {
  what: string; at: number; /** Stand von davor */ backup?: string
  /** Prozess, der daran arbeitet, und sein letztes Lebenszeichen */ pid: number; seen: number
  /** gehört zum Verlegen: erst heil, wenn verlegt ist. Diese Angaben galten dafür */ wish?: Wish
  /** Das Einrichten davor ist noch nicht durch: diese Angaben */ setup?: Setup
  /** Der Aufruf ist abgebrochen, es geht im Hintergrund weiter */ left?: true
  /** so oft von selbst neu begonnen */ again?: number; /** Der Auftrag von davor rechnete beim Fortsetzen noch: einmal darauf gewartet */ waited?: true
}
/** Zu Ende gebracht, ohne dass es jemand erfahren hat; result: Antwort des Verlegens für den nächsten Aufruf */
export interface Done { text: string; told?: true; result?: object }

/** So lange (ms) gilt ein Lebenszeichen: Prozessnummern werden neu vergeben */
const FRESH = 90_000
/** Arbeitet ein anderer Server daran? */
export const elsewhere = (w: Work | undefined, now = Date.now()): boolean => !!w && w.pid !== process.pid && now - w.seen < FRESH && alive(w.pid)

const when = (t: number) => new Date(t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
export const RESTORE = 'easyeda_project mit action "restore"'
export const BUSY_ELSEWHERE = 'An diesem Projekt arbeitet gerade ein anderes Gespräch mit BoardLab in EasyEDA. Warten, bis es fertig ist.'
/** Unterbrochen: was geschehen ist und was jetzt geht */
export const brokenText = (w: Work): string => `${w.what} in EasyEDA wurde am ${when(w.at)} unterbrochen und nicht zu Ende geführt. ${w.wish ? 'Auf der Platine können Leiterbahnen fehlen. Fortsetzen: easyeda_board nur mit route: {}.' : 'Vielleicht ist es trotzdem ganz geschehen: easyeda_check zeigt den Stand, danach geht es normal weiter.'}${w.backup ? ` Zurück zum Stand davor: ${RESTORE}. Sicherung: ${w.backup}` : ''}`
export const runningText = (w: Work): string => `${w.what} in EasyEDA läuft im Hintergrund weiter, bis die Platine wieder ganz ist. Den Stand nennt easyeda_board nur mit route: {}.${w.backup ? ` Abbrechen und zurück zum Stand davor: ${RESTORE}.` : ''}`

type Files = Record<string, Uint8Array>
const NAME = /^(?:pcb|sch)\/.+\.(?:epcb2|esch2|ecfg)$/i
/** Dateien einer Sicherung. Hinaus führende Namen gibt es darin nicht; käme doch einer vor, wird er übergangen */
const filesOf = (bytes: Uint8Array): Files => Object.fromEntries(Object.entries(unzipSync(bytes)).filter(([n]) => (NAME.test(n) || /^[^/\\]+\.eprj3$/i.test(n)) && !n.split(/[\\/]/).includes('..')))
const equal = (a?: Uint8Array, b?: Uint8Array) => !!a && !!b && a.length === b.length && Buffer.compare(a, b) === 0
/** Platine aus einer Sicherung; undefined = das Projekt hatte noch keine */
export function boardIn(file: string, path: string, board?: string): Board | undefined {
  const bytes = new Uint8Array(readFileSync(file)); if (!Object.keys(filesOf(bytes)).some(n => /\.epcb2$/i.test(n))) return undefined
  return importBoard(basename(path), bytes, board !== undefined ? { board } : {})
}
/** Liegt der Schaltplan noch so da wie in der Sicherung? */
export function sameSheets(file: string, path: string): boolean {
  const now = eprj3Board(path), a = filesOf(new Uint8Array(readFileSync(file))), b = now ? filesOf(now.bytes) : {}, sch = (f: Files) => Object.keys(f).filter(n => /^sch\//i.test(n))
  return sch(a).length === sch(b).length && sch(a).every(n => equal(a[n], b[n]))
}
/** Dateien der Sicherung an ihren Platz legen. Nur, wenn EasyEDA das Projekt nicht offen hat; was seitdem dazukam, liegt in der Sicherung von eben */
export function putBack(file: string, path: string): void {
  const root = dirname(path), a = filesOf(new Uint8Array(readFileSync(file))), now = eprj3Board(path), b = now ? filesOf(now.bytes) : {}
  // Die Projektbeschreibung zuletzt: Sie nennt die anderen
  for (const [n, bytes] of Object.entries(a).sort(([x], [y]) => +/\.eprj3$/i.test(x) - +/\.eprj3$/i.test(y))) if (!equal(bytes, b[n])) replaceFile(/\.eprj3$/i.test(n) ? path : join(root, n), bytes)
  for (const n of Object.keys(b)) if (NAME.test(n) && !a[n]) rmSync(join(root, n), { force: true })
}
/** Die Platine now mit dem Kupfer von was: Was gleich liegt, bleibt dasselbe Objekt, damit in EasyEDA nur das Übrige geändert wird. null = ein Netz gibt es nicht mehr */
export function copperOf(now: Board, was: Board): Board | null {
  const index = new Map(now.nets.map((n, i) => [n, i])), r = (v: number) => Math.round(v * 1000), at = (p: { x: number; y: number }) => `${r(p.x)} ${r(p.y)}`
  const track = (t: Track) => [t.net, t.layer, r(t.w), t.m ? at(t.m) : '', ...[at(t.a), at(t.b)].sort()].join('|'), via = (v: Via) => [v.net, at(v.at), v.span ?? ''].join('|')
  const pool = <T>(l: T[], key: (t: T) => string) => { const m = new Map<string, T[]>(); for (const t of l) m.set(key(t), [...m.get(key(t)) ?? [], t]); return m }
  let gone = false; const net = <T extends { net: number }>(t: T): T => { const n = t.net ? index.get(was.nets[t.net]) : 0; if (n === undefined) gone = true; return { ...t, net: n ?? 0 } }
  const tracks = pool(now.tracks, track), vias = pool(now.vias, via), out = { ...now, tracks: was.tracks.map(t => { const n = net(t); return tracks.get(track(n))?.pop() ?? n }), vias: was.vias.map(v => { const n = net(v); return vias.get(via(n))?.pop() ?? n }) }
  return gone ? null : out
}

/** Unterbrochenes in Projekten, die in diesem Gespräch noch nicht offen waren */
export function brokenElsewhere(): { path: string; what: string }[] {
  const root = join(homeDir(), 'easyeda'), out: { path: string; what: string; at: number }[] = []; let dirs: string[] = []; try { dirs = readdirSync(root) } catch { return [] }
  for (const d of dirs) { const m = readJson<{ path?: string; open?: Work }>(join(root, d, 'stand.json')); if (m?.open && typeof m.path === 'string' && m.open.pid !== process.pid && !elsewhere(m.open) && existsSync(m.path)) out.push({ path: m.path, what: brokenText(m.open), at: m.open.at }) }
  return out.sort((a, b) => b.at - a.at).slice(0, 3).map(({ at: _, ...x }) => x)
}
