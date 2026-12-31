// Dateizugriff der Werkzeuge: Eine KI nennt Pfade, also entscheidet dieses Modul, was gelesen und geschrieben werden darf.
//  – lesen: nur Platinen- und Projektdateien sowie PDF-Datenblätter, nie andere Dateiarten
//  – schreiben: nur die Endungen, die das Werkzeug erzeugt, nur in freigegebenen Ordnern, nie stillschweigend über fremde Dateien
//  – keine Netzwerkpfade (\\Rechner\…), Gerätenamen (CON, \\.\…), Nebenströme (datei:strom) und keine Verknüpfung nach draußen
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { BOARD_EXTENSIONS } from '../core/importBoard'
import { alive, replaceFile } from '../net/heim'

const WIN = process.platform === 'win32'
export type ReadKind = 'board' | 'pdf' | 'sketch' | 'firmware'
const KINDS: Record<ReadKind, { ext: string[]; what: string; max: number }> = {
  board: { ext: BOARD_EXTENSIONS.map(e => '.' + e.toLowerCase()), what: 'Platinen- und Projektdateien (BoardLab, KiCad, Altium, EasyEDA, EAGLE, Fusion, PADS, P-CAD, ZIP)', max: 400e6 },
  pdf: { ext: ['.pdf'], what: 'PDF-Datenblätter', max: 100e6 },
  sketch: { ext: ['.ino', '.pde', '.cpp', '.h'], what: 'Arduino-Sketche (.ino, .cpp, .h)', max: 1e6 },
  firmware: { ext: ['.ino', '.pde', '.cpp', '.cc', '.c', '.h', '.hpp', '.hex', '.elf', '.uf2', '.bin', '.zip'], what: 'Arduino-Sketche (.ino, .cpp, .h) und fertige Programme (.hex, .elf, .uf2)', max: 64e6 }
}
/** Ordner „Dokumente": der übliche – oder der von OneDrive, wenn Windows ihn dorthin verlegt hat und es den üblichen nicht gibt */
export function documentsDirs(): string[] {
  const usual = join(homedir(), 'Documents'), cloud = [process.env.OneDrive, process.env.OneDriveConsumer].filter(Boolean).flatMap(d => [join(d!, 'Documents'), join(d!, 'Dokumente')]).filter(d => existsSync(d))
  return cloud.length && !existsSync(usual) ? [...cloud, usual] : [usual, ...cloud]
}
/** Ordner, in den BoardLab ohne weitere Angabe schreibt */
export const defaultRoot = () => join(documentsDirs()[0], 'BoardLab')
/** In der App darf der automatische Entwurf (nicht das Gespräch) seine Fertigungsdaten unter „Dokumente" und im Temp-Ordner ablegen (wie entwurf:start im Hauptprozess);
 *  BOARDLAB_OUT_DIRS: weitere, mit ; getrennt. Gelesen wird dort nichts. */
export const appOutDirs = () => [...documentsDirs(), tmpdir(), ...(process.env.BOARDLAB_OUT_DIRS ?? '').split(';').map(s => s.trim()).filter(s => s && isAbsolute(s))]

/** Freigegebene Ordner aus Startargumenten und BOARDLAB_MCP_DIRS (mit ; getrennt); leer = Dokumente/BoardLab */
export function rootsFrom(args: string[], env = process.env.BOARDLAB_MCP_DIRS): string[] {
  const list = [...args.filter(a => a && !a.startsWith('-')), ...(env ?? '').split(/[;\r\n]/)]
    .map(s => s.trim().replace(/^"(.*)"$/, '$1').replace(/%([^%]+)%/g, (m, n: string) => process.env[n] ?? m).replace(/^~(?=[\\/]|$)/, homedir()))
    // Platzhalter, die das Claude-Programm bei leerem Feld stehen lässt, und relative Angaben gelten nicht
    .filter(s => s && !s.includes('${') && isAbsolute(s))
  return list.length ? [...new Set(list.map(s => resolve(s)))] : [defaultRoot()]
}

const RESERVED = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\..*)?$/i
/** Schreibweisen, die nur scheinbar in einem Ordner liegen. null = in Ordnung, sonst der Grund. */
export function badPath(p: string, win = WIN): string | null {
  if (typeof p !== 'string' || !p.trim()) return 'Der Pfad ist leer.'
  if (/[\u0000-\u001f]/.test(p)) return 'Der Pfad enthält Steuerzeichen.'
  if (!win) return p.startsWith('/dev/') || p.startsWith('/proc/') ? 'Gerätepfade sind nicht erlaubt.' : null
  if (/^[\\/]{2}[?.][\\/]/.test(p) || /^[\\/]\?\?[\\/]/.test(p)) return 'Gerätepfade (\\\\?\\, \\\\.\\) sind nicht erlaubt.'
  const rest = p.replace(/^[a-z]:(?=[\\/])/i, '')
  if (rest.includes(':')) return 'Ein Doppelpunkt ist nur nach dem Laufwerksbuchstaben erlaubt (z. B. C:\\Ordner\\Datei).'
  if (/[<>"|?*]/.test(rest)) return 'Der Pfad enthält Zeichen, die Windows in Dateinamen nicht zulässt (< > " | ? *).'
  for (const s of rest.split(/[\\/]+/)) {
    if (RESERVED.test(s)) return `„${s}" ist unter Windows ein Gerätename.`
    if (s && s !== '.' && s !== '..' && /[. ]$/.test(s)) return `„${s}" endet mit Punkt oder Leerzeichen – so einen Namen legt Windows anders an, als er aussieht.`
  }
  return null
}
const isUnc = (p: string) => WIN && /^[\\/]{2}/.test(p)
/** wahrer Ort: Verknüpfungen aufgelöst; bei neuen Dateien zählt der tiefste vorhandene Ordner */
export function realOf(p: string): string {
  let at = resolve(p)
  const tail: string[] = []
  for (;;) {
    try { return join(realpathSync.native(at), ...tail) } catch { /* gibt es noch nicht */ }
    // Verknüpfung ins Leere: nicht als „neue Datei" behandeln
    let link = false; try { link = lstatSync(at).isSymbolicLink() } catch { /* wirklich nicht da */ }
    if (link) throw new Error(`${at} ist eine Verknüpfung, deren Ziel fehlt.`)
    const up = dirname(at)
    if (up === at) return join(at, ...tail)
    tail.unshift(basename(at)); at = up
  }
}
const inside = (file: string, dir: string) => {
  const a = WIN ? file.toLowerCase() : file, b = WIN ? dir.toLowerCase() : dir, r = relative(b, a)
  return a === b || (!!r && !r.startsWith('..' + sep) && r !== '..' && !isAbsolute(r))
}
/** Laufwerkswurzel, der eigene Benutzerordner und alles darüber: Eine Platine, die zufällig dort liegt, gibt nicht den ganzen Rest frei */
export function tooWide(dir: string, home = homedir()): boolean {
  let d = resolve(dir); try { d = realOf(d) } catch { /* zählt, wie er dasteht */ }
  let h = resolve(home); try { h = realOf(h) } catch { /* ebenso */ }
  return dirname(d) === d || inside(h, d)
}
/** Zwischendateien abgebrochener Schreibvorgänge neben p (replaceFile): nur von beendeten Prozessen und älter als eine Stunde – auf einem Netzlaufwerk schreibt vielleicht ein anderer Rechner */
function sweep(p: string, now = Date.now()) {
  const pre = basename(p).toLowerCase() + '.'
  try {
    for (const n of readdirSync(dirname(p))) { const m = n.toLowerCase().startsWith(pre) && /^(\d+)\.(?:\d+\.)?tmp$/.exec(n.slice(pre.length)), f = join(dirname(p), n); if (m && !alive(Number(m[1])) && now - statSync(f).mtimeMs > 3600e3) rmSync(f, { force: true }) }
  } catch { /* nächstes Mal */ }
}
const sigOf = (p: string) => { const s = statSync(p); return s.mtimeMs + '|' + s.size }
const keyOf = (p: string) => WIN ? p.toLowerCase() : p

/** Ort ist nicht freigegeben – der Nutzer kann ihn (nur in der App) auf Rückfrage für diese Sitzung erlauben */
export class FolderError extends Error { constructor(message: string, readonly place: string, readonly question: string, readonly write = false) { super(message); this.name = 'FolderError' } }

export class Files {
  /** auf Rückfrage erlaubte Dateien und Ordner (wahrer Ort). Gefragt wird nach Lesen oder nach Schreiben – erlaubt ist nur das Gefragte; aus einem Schreibordner darf auch gelesen werden. */
  private granted: { place: string; write: boolean }[] = []
  grant(e: FolderError) { this.granted.push({ place: e.place, write: e.write }) }
  private open = ''
  /** Ordner des offenen Projekts (darf beschrieben werden, außer er ist zu weit: tooWide) */
  get project(): string { return this.open }
  set project(dir: string) { this.open = dir && tooWide(dir) ? '' : dir }
  /** Dateien, die diese Sitzung geöffnet oder geschrieben hat, mit Stand – nur sie werden ohne Rückfrage ersetzt */
  private own = new Map<string, string>()
  /**
   * roots: freigegebene Ordner; null = keine Einschränkung (nur für Aufrufe aus eigenem Code und Tests, nie für eine KI).
   * boardsAnywhere: Platinendateien dürfen auch außerhalb gelesen werden (der Nutzer nennt Claude eine Datei).
   * out: Ordner, in die nur geschrieben, aus denen aber nicht gelesen werden darf.
   */
  constructor(readonly roots: string[] | null, private boardsAnywhere = false, public out: string[] = []) {}

  /** alle Ordner, in denen geschrieben werden darf */
  folders(): string[] { return [...(this.project ? [this.project] : []), ...(this.roots ?? [])] }
  /** Ordner, in dem neue Dateien ohne eigene Angabe landen */
  home(): string { return this.roots?.[0] ?? defaultRoot() }

  private abs(p: string): string {
    const why = badPath(p)
    if (why) throw new Error(`Pfad nicht erlaubt: ${why}`)
    if (isUnc(p) && !this.folders().some(r => isUnc(r) && inside(resolve(p), r))) throw new Error('Netzwerkpfade (\\\\Rechner\\Freigabe) öffnet BoardLab nicht von sich aus. Die Datei auf diesen Rechner kopieren oder den Ordner als Laufwerk verbinden.')
    // relative Angaben meinen den Projektordner, nicht den zufälligen Startordner des Claude-Programms
    return isAbsolute(p) && !/^[\\/](?![\\/])/.test(WIN ? p : '') ? resolve(p) : resolve(this.project || this.home(), p)
  }
  private allowed(real: string, write = false): boolean { return !this.roots || this.granted.some(g => (g.write || !write) && inside(real, g.place)) || [...this.folders(), ...(write ? this.out : [])].some(r => { try { return inside(real, realOf(r)) } catch { return false } }) }
  private where(): string { return `Freigegeben: ${this.folders().map(f => `„${f}"`).join(', ') || '(nichts)'}. Weitere Ordner gibt der Nutzer frei: in BoardLab unter „KI verbinden (MCP)“ (bei der installierten Erweiterung in deren Einstellungen) oder über BOARDLAB_MCP_DIRS.` }

  /** Datei zum Lesen prüfen; trusted = Gegenplatine, die der Nutzer selbst in der App gewählt hat (Einstellungen, nicht der Pfad in der Projektdatei). Liefert den vollständigen Pfad. */
  read(path: string, kind: ReadKind, trusted = false): string {
    const p = this.abs(path), k = KINDS[kind]
    if (!k.ext.includes(extname(p).toLowerCase())) throw new Error(`${basename(p)}: Diese Dateiart liest dieses Werkzeug nicht, nur ${k.what}.`)
    if (!existsSync(p)) throw new Error(`Datei nicht gefunden: ${p}`)
    const real = realOf(p)
    // Der Name einer Verknüpfung sagt nichts über ihr Ziel: Die Dateiart zählt am wahren Ort
    if (!k.ext.includes(extname(real).toLowerCase())) throw new Error(`${basename(p)} ist eine Verknüpfung auf eine andere Dateiart. Dieses Werkzeug liest nur ${k.what}.`)
    if (!(kind === 'board' && (this.boardsAnywhere || trusted)) && !this.allowed(real)) throw new FolderError(`${p} liegt außerhalb der freigegebenen Ordner. Datei in einen davon kopieren. ${this.where()}`, real, `Der Assistent möchte die Datei ${p} lesen. Sie liegt außerhalb der BoardLab-Ordner. Erlauben?`)
    const s = statSync(p)
    if (!s.isFile()) throw new Error(`${p} ist keine Datei.`)
    if (s.size > k.max) throw new Error(`${basename(p)} ist mit ${Math.round(s.size / 1e6)} MB zu groß (Grenze ${k.max / 1e6} MB).`)
    return p
  }
  /** Stand der eigenen Dateien lesen oder (nach einem Neustart) übernehmen */
  known(set?: [string, string][]): [string, string][] { if (set) this.own = new Map(set); return [...this.own] }
  /** Datei gehört nicht mehr dazu: Sie wird wie jede fremde nur mit overwrite ersetzt */
  forget(p: string) { this.own.delete(keyOf(resolve(p))) }
  /** Datei als eigene merken (geöffnet oder geschrieben) */
  keep(p: string) { try { this.own.set(keyOf(resolve(p)), sigOf(p)) } catch { /* nicht lesbar: gilt weiter als fremd */ } }
  /** Warum die Datei nicht ohne Weiteres ersetzt werden darf; null = frei oder eigene Datei in unserem Stand */
  private foreign(p: string): string | null {
    if (!existsSync(p)) return null
    const mine = this.own.get(keyOf(resolve(p)))
    return mine === undefined ? 'Es gibt sie schon, und sie stammt nicht aus dieser Sitzung.' : mine === sigOf(p) ? null : 'Sie wurde inzwischen außerhalb geändert (z. B. in BoardLab gespeichert).'
  }
  /** Zielordner prüfen (muss noch nicht existieren) */
  folder(path: string): string {
    const p = this.abs(path)
    if (!this.allowed(realOf(p), true)) throw new FolderError(`In ${p} darf BoardLab nicht schreiben, der Ordner ist nicht freigegeben. ${this.where()}`, realOf(p), `Der Assistent möchte Dateien in den Ordner ${p} schreiben. Erlauben?`, true)
    if (existsSync(p) && !statSync(p).isDirectory()) throw new Error(`${p} ist kein Ordner.`)
    return p
  }
  /** Ziel einer neuen Datei prüfen; exts = Endungen, die das Werkzeug erzeugt */
  target(path: string, exts: string[], overwrite = false): string {
    const p = this.abs(path)
    if (!exts.includes(extname(p).toLowerCase())) throw new Error(`${basename(p)}: Dieses Werkzeug schreibt nur ${exts.join(', ')}.`)
    if (!parse(p).name) throw new Error('Der Dateiname fehlt.')
    let st; try { st = lstatSync(p) } catch { /* neu */ }
    if (st?.isSymbolicLink() && this.roots) throw new Error(`${p} ist eine Verknüpfung – dorthin wird nicht geschrieben.`)
    if (!this.allowed(realOf(p), true)) throw new Error(`In ${dirname(p)} darf BoardLab nicht schreiben, der Ordner ist nicht freigegeben. ${this.where()}`)
    if (st && !st.isFile()) throw new Error(`${p} ist keine Datei.`)
    const why = this.roots && !overwrite ? this.foreign(p) : null
    if (why) throw new Error(`${p} wird nicht überschrieben: ${why} Einen anderen Namen nehmen – oder, wenn der Nutzer das Ersetzen will, overwrite: true angeben.`)
    return p
  }
  /** Geprüftes Ziel schreiben: erst daneben und auf den Datenträger, dann tauschen – ein Abbruch lässt die alte Datei ganz */
  write(p: string, data: string | Uint8Array) {
    try { replaceFile(p, data, 0o666) }
    catch (e) { throw new Error(`${p} lässt sich nicht schreiben (${(e as NodeJS.ErrnoException).code ?? (e as Error).message}). Ist die Datei in einem anderen Programm offen oder der Ordner schreibgeschützt?`) }
    sweep(p)
    this.keep(p)
  }
}
/** Für Aufrufe aus eigenem Code (Tests, Werkzeugskripte): keine Ordnergrenze, Dateiarten gelten trotzdem */
export const openFiles = () => new Files(null)
