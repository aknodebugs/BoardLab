// Zip-Archive mit einer Platine darin, egal in welchem Format: gepacktes KiCad- oder EAGLE-Projekt, Altium-Datei,
// Fusion-Behälter (.fbrd), EasyEDA-Projekt. Es wird nur im Speicher ausgepackt, und erst nach einem Blick ins
// Verzeichnis: Zahl, Größe und Packverhältnis der Dateien sind begrenzt (Zip-Bomben), Namen dienen nur zur Anzeige.
import { Inflate, inflateSync } from 'fflate'
import type { Board } from '../model'
import { importEasyedaArchive, isEasyedaStd, listEasyedaBoards } from '../easyeda/importStd'
import { isEproV2 } from '../easyeda/eproV2'
import { isPadsAscii } from '../pads/padsFile'
import { isPcadAscii, isPcadBinary, PCAD_BINARY } from '../pcad/importPcad'
import type { SideFiles } from '../importBoard'

/** Datei im Archiv: Größe ausgepackt und gepackt */
export interface ZipEntry { name: string; size: number; packed: number; method: number; crc: number; locked: boolean; offset: number }
/** Platine in einem Archiv, wie sie dem Nutzer genannt wird */
export interface ArchiveBoard { name: string; kind: string; size: number }
/** Eintrag der Auswahl „Welche Platine öffnen?": id für SideFiles.board; size = Größe der Datei, parts = Zahl der Bauteile (soweit ohne Einlesen bekannt) */
export interface BoardItem { id: string; name: string; kind: string; size?: number; parts?: number }

/** Grenzen beim Auspacken. Echte Platinen sind viel kleiner (die größten, mit eingebetteten 3D-Modellen, um 200 MB). */
export const ZIP_LIMITS = { files: 50000, file: 400e6, total: 800e6, ratio: 200, ratioFrom: 50e6, depth: 3 }

/** Mehrere Platinen im Archiv: `boards` nennt sie, mit SideFiles.board lässt sich eine wählen. */
export class BoardChoice extends Error {
  constructor(readonly boards: ArchiveBoard[], wanted?: string) {
    const l = boards.map(b => `„${b.name}" (${b.kind})`), list = l.slice(0, 12).join(', ') + (l.length > 12 ? ` und ${l.length - 12} weitere` : '')
    super(boards.length === 1 ? `Eine Platine „${wanted}" gibt es in diesem Archiv nicht. Darin liegt nur ${list}.`
      : `${wanted === undefined ? '' : `Eine Platine „${wanted}" gibt es in diesem Archiv nicht eindeutig. `}In diesem Archiv liegen ${boards.length} Platinen: ${list}. BoardLab öffnet immer nur eine – bitte angeben oder auswählen, welche (oder das Archiv entpacken und die gewünschte Datei öffnen).`)
    this.name = 'BoardChoice'
  }
}

/** Grenze überschritten – das soll der Nutzer auch erfahren, wenn es in einem Archiv im Archiv passiert */
class TooBig extends Error {}

const mb = (v: number) => `${Math.round(v / 1e6).toLocaleString('de-DE')} MB`
const BROKEN = 'Das Zip-Archiv ist beschädigt oder unvollständig. Bitte noch einmal herunterladen bzw. neu packen.'

/** Verzeichnis eines Zip-Archivs lesen, ohne etwas auszupacken */
export function zipEntries(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), bad = (): never => { throw new Error(BROKEN) }
  const u16 = (o: number) => o >= 0 && o + 2 <= b.length ? v.getUint16(o, true) : bad(), u32 = (o: number) => o >= 0 && o + 4 <= b.length ? v.getUint32(o, true) : bad(), u64 = (o: number) => u32(o) + u32(o + 4) * 2 ** 32
  let e = b.length - 22; while (e >= 0 && e > b.length - 65600 && u32(e) !== 0x06054b50) e--
  if (e < 0 || u32(e) !== 0x06054b50) bad()
  let count = u16(e + 10), at = u32(e + 16)
  // große Archive (Zip64) führen Zahl und Lage in einem eigenen Block davor
  if ((count === 0xffff || at === 0xffffffff) && e >= 20 && u32(e - 20) === 0x07064b50) { const z = u64(e - 12); if (u32(z) === 0x06064b50) { count = u64(z + 32); at = u64(z + 48) } }
  if (count > ZIP_LIMITS.files) throw new TooBig(`Das Archiv enthält ${count.toLocaleString('de-DE')} Dateien – mehr als ${ZIP_LIMITS.files.toLocaleString('de-DE')} liest BoardLab nicht. Bitte nur den Ordner mit der Platine packen.`)
  const out: ZipEntry[] = []
  for (let i = 0; i < count; i++) {
    if (u32(at) !== 0x02014b50) bad()
    const flags = u16(at + 8), nl = u16(at + 28), xl = u16(at + 30), raw = b.subarray(at + 46, at + 46 + nl)
    let packed = u32(at + 20), size = u32(at + 24), offset = u32(at + 42)
    for (let x = at + 46 + nl; x + 4 <= at + 46 + nl + xl; x += 4 + u16(x + 2)) if (u16(x) === 1) { let k = x + 4; if (size === 0xffffffff) { size = u64(k); k += 8 } if (packed === 0xffffffff) { packed = u64(k); k += 8 } if (offset === 0xffffffff) offset = u64(k) }
    let name: string; try { name = new TextDecoder('utf-8', { fatal: true }).decode(raw) } catch { name = new TextDecoder('latin1').decode(raw) }
    out.push({ name: name.replace(/\\/g, '/'), size, packed, method: u16(at + 10), crc: u32(at + 16), locked: (flags & 1) !== 0, offset })
    at += 46 + nl + xl + u16(at + 32)
  }
  return out
}

/** Stelle, an der die gepackten Daten einer Datei beginnen */
function dataAt(b: Uint8Array, f: ZipEntry): number {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), o = f.offset
  if (o + 30 > b.length || v.getUint32(o, true) !== 0x04034b50) throw new Error(BROKEN)
  const from = o + 30 + v.getUint16(o + 26, true) + v.getUint16(o + 28, true)
  if (from + f.packed > b.length) throw new Error(BROKEN)
  return from
}
/** Anfang einer Datei als Text, ohne sie ganz auszupacken – genug, um das Format zu erkennen */
function headOf(b: Uint8Array, f: ZipEntry, n = 2000): string {
  if (f.locked || (f.method !== 0 && f.method !== 8)) return ''
  const from = dataAt(b, f), raw = b.subarray(from, from + Math.min(f.packed, 4096)), text = new TextDecoder('latin1'); let out = ''
  if (f.method === 0) return text.decode(raw.subarray(0, n))
  try { new Inflate(c => { if (out.length < n) out += text.decode(c.subarray(0, n)) }).push(raw, raw.length === f.packed) } catch { /* beschädigt: so viel, wie lesbar war */ }
  return out.slice(0, n)
}
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
/** Prüfsumme CRC-32, wie sie im Verzeichnis jedes Zip-Archivs steht */
function crc32(d: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
/** Eine Datei auspacken und mit ihrer Prüfsumme vergleichen: Ein gekipptes Bit läse sich sonst still als andere Koordinate. budget
 *  zählt mit, wie viel schon ausgepackt ist */
export function unpack(b: Uint8Array, f: ZipEntry, budget: { left: number }): Uint8Array {
  const d = unpackRaw(b, f, budget)
  if (crc32(d) !== f.crc) throw new Error(BROKEN)
  return d
}
function unpackRaw(b: Uint8Array, f: ZipEntry, budget: { left: number }): Uint8Array {
  guard(f, budget)
  const from = dataAt(b, f)
  budget.left -= f.size
  if (f.method === 0) return b.slice(from, from + f.packed)
  if (f.method !== 8) throw new Error(`„${short(f.name)}" ist mit einem Verfahren gepackt, das BoardLab nicht kennt. Bitte das Archiv entpacken und die Platine direkt öffnen.`)
  // Der Puffer hat genau die angegebene Größe und wächst nicht: Mehr als angekündigt kommt nie heraus
  try { return inflateSync(b.subarray(from, from + f.packed), { out: new Uint8Array(f.size) }) } catch { throw new Error(BROKEN) }
}
function guard(f: Pick<ZipEntry, 'name' | 'size' | 'packed' | 'locked'>, budget: { left: number }) {
  if (f.locked) throw new Error('Das Archiv ist mit einem Passwort geschützt. Bitte entpacken und die Platine direkt öffnen.')
  if (f.size > ZIP_LIMITS.file || f.size > budget.left) throw new TooBig(`„${short(f.name)}" ist ausgepackt zu groß (${mb(f.size)}). BoardLab liest höchstens ${mb(ZIP_LIMITS.file)} je Datei und ${mb(ZIP_LIMITS.total)} je Archiv.`)
  // gepackt viel größer als ausgepackt: Die Größe im Verzeichnis ist gelogen, das Auspacken liefe womöglich endlos
  if (f.packed > f.size * 1.01 + 1000) throw new Error(BROKEN)
  if (f.size > ZIP_LIMITS.ratioFrom && f.size > ZIP_LIMITS.ratio * Math.max(1, f.packed)) throw new TooBig(`„${short(f.name)}" würde von ${mb(f.packed)} auf ${mb(f.size)} anwachsen. So stark ist keine Platine gepackt – das Archiv wird nicht geöffnet.`)
}

const base = (n: string) => n.replace(/^.*\//, ''), stem = (n: string) => base(n).replace(/\.[^.]+$/, ''), short = (n: string) => base(n).slice(0, 80)
/** Pfade, die aus dem Archiv hinausführen, kommen nicht in Frage (auch wenn hier nichts auf die Platte geschrieben wird) */
export const safeEntry = (n: string) => !/^([a-z]:|[\\/])/i.test(n) && !n.split(/[\\/]/).includes('..')
/** Sicherungen und Beiwerk der Programme: keine eigene Platine */
const JUNK = /(^|\/)(__MACOSX|History|__Previews|\.history|[^/]*-backups)\/|(^|\/)(\._|_autosave-)/i
const KIND: [RegExp, string][] = [[/\.kicad_pcb$/i, 'KiCad'], [/\.pcbdoc$/i, 'Altium'], [/\.brd$/i, 'EAGLE'], [/\.fbrd$/i, 'Fusion'], [/\.(epro2?|eprj2?)$/i, 'EasyEDA Pro'], [/\.boardlab$/i, 'BoardLab'], [/\.asc$/i, 'PADS'], [/\.pcb$/i, 'P-CAD']]

const easyItems = (b: Uint8Array): BoardItem[] => listEasyedaBoards(b).map(x => ({ id: x.id, name: x.title || 'ohne Namen', kind: 'EasyEDA', parts: x.parts }))

type Open = (name: string, bytes: Uint8Array, side?: SideFiles) => Board
/** inner: Platinen innerhalb dieser einen Datei (EasyEDA-Projekt) */
interface Found extends ArchiveBoard { open: (side: SideFiles) => Board; inner?: () => BoardItem[] }

/** Alle Platinen eines Archivs; steckt keine direkt darin, auch die aus Archiven im Archiv */
function boardsIn(outer: string, bytes: Uint8Array, open: Open, budget: { left: number }, prefix = '', level = 0): Found[] {
  const files = zipEntries(bytes).filter(f => !f.name.endsWith('/') && safeEntry(f.name) && !JUNK.test(f.name)), by = new Map(files.map(f => [f.name.toLowerCase(), f]))
  const read = (f: ZipEntry) => unpack(bytes, f, budget), found: Found[] = []
  // Fusion legt die EAGLE-Datei mit einer Kennung als Namen in einen Behälter; heißen soll die Platine wie die äußere Datei
  const fusion = files.filter(f => /\.BlobParts\/[^/]+\.brd$/i.test(f.name)).sort((a, b) => b.size - a.size)
  if (fusion.length) return [{ name: prefix + base(outer), kind: 'Fusion', size: fusion[0].size, open: side => {
    const b = open(base(outer), read(fusion[0]), side)
    if (fusion.length > 1) b.warnings.push(`Die Fusion-Datei enthält ${fusion.length} Fassungen der Platine. Geöffnet ist die größte.`)
    return b
  } }]
  for (const f of files) {
    const kind = KIND.find(([re]) => re.test(f.name))?.[1]; if (!kind) continue
    // diese Endungen nutzen auch andere Programme: Der Anfang der Datei entscheidet
    if (kind === 'PADS' && !isPadsAscii(headOf(bytes, f)) || kind === 'P-CAD' && !isPcadAscii(headOf(bytes, f))) continue
    found.push({ name: prefix + f.name, kind, size: f.size, open: side => {
      // KiCad: Projektdatei und eigene Regeln gleichen Namens daneben gehören dazu, EAGLE: der Schaltplan (Pinnamen)
      const near = (ext: string) => { const n = kind === (ext === '.sch' ? 'EAGLE' : 'KiCad') ? by.get(f.name.toLowerCase().replace(/\.(kicad_pcb|brd)$/, ext)) : undefined; return n && n.size < 20e6 ? new TextDecoder('utf-8').decode(read(n)).replace(/^\uFEFF/, '') : undefined }
      const project = near('.kicad_pro'), rules = near('.kicad_dru'), schematic = near('.sch')
      return open(base(f.name), read(f), project || rules || schematic ? { ...side, ...(project ? { project } : {}), ...(rules ? { rules } : {}), ...(schematic ? { schematic } : {}) } : side)
    }, ...(kind === 'EasyEDA Pro' ? { inner: () => { const b = read(f); return b[0] === 0x50 && b[1] === 0x4b ? archiveBoards(base(f.name), b, open) : easyItems(b) } } : {}) })
  }
  // EasyEDA verteilt eine Platine auf mehrere Dateien des Archivs: Das zählt als eine
  const easy = (list: ZipEntry[]): Found => {
    const check = () => { const b = { ...budget }; for (const f of list) { guard(f, b); b.left -= f.size } }
    return { name: prefix + base(outer), kind: 'EasyEDA', size: list.reduce((s, f) => s + f.size, 0), open: side => { check(); return importEasyedaArchive(bytes, stem(outer), { pcb: side.board }) }, inner: () => { check(); return easyItems(bytes) } }
  }
  const pro = files.filter(f => /\.(epru|epcb2|esch2|eprj3|ecfg)$/i.test(f.name) || /^(project\.json$|(SHEET|SYMBOL|FOOTPRINT|PCB|POUR|FONT)\/)/.test(f.name))
  if (pro.some(f => /\.(epru|epcb2|esch2)$/i.test(f.name)) || isEproV2(files.map(f => f.name))) found.push(easy(pro))
  const std = files.filter(f => /\.json$/i.test(f.name) && isEasyedaStd(headOf(bytes, f)))
  // EasyEDA Standard neben anderen Platinen: jede Datei mit einer Platine (docType 3) zählt einzeln, Schaltpläne nicht
  if (found.length) {
    const type = (t: string) => /"docType"\s*:\s*"?(\d)/.exec(t)?.[1]
    for (const f of std) {
      // einmal ausgepackt genügt: Ein zweites Mal zählte die Größe doppelt gegen die Grenze des Archivs
      let data: Uint8Array | undefined; const all = () => data ??= read(f)
      if ((type(headOf(bytes, f)) ?? type(new TextDecoder('latin1').decode(all()))) === '3') found.push({ name: prefix + f.name, kind: 'EasyEDA', size: f.size, open: side => open(base(f.name), all(), side) })
    }
    return found
  }
  if (level < ZIP_LIMITS.depth) for (const f of files.filter(f => /\.zip$/i.test(f.name)).slice(0, 20)) { try { found.push(...boardsIn(base(f.name), read(f), open, budget, prefix + f.name + '/', level + 1)) } catch (e) { if (e instanceof TooBig) throw e /* sonst: anderes Archiv ohne Platine */ } }
  if (found.length) return found
  // nur EasyEDA Standard: eine oder mehrere .json, die Platine sucht der Import selbst heraus
  return std.length ? [easy(std)] : []
}

/** ein Archiv, das sich selbst enthält, soll nicht endlos geöffnet werden */
let depth = 0

/** Platinen eines Archivs zur Auswahl. Liegt nur eine Datei darin und ist sie ein EasyEDA-Projekt, sind es die Platinen des Projekts. */
export function archiveBoards(fileName: string, bytes: Uint8Array, open: Open): BoardItem[] {
  if (depth >= ZIP_LIMITS.depth) return []
  depth++
  try {
    const list = boardsIn(fileName, bytes, open, { left: ZIP_LIMITS.total })
    if (list.length === 1 && list[0].inner) return list[0].inner()
    return list.map(b => ({ id: b.name, name: b.name, kind: b.kind, size: b.size }))
  } finally { depth-- }
}

/** Platine aus einem Zip öffnen. open liest eine einzelne Datei (importBoard). */
export function openArchive(fileName: string, bytes: Uint8Array, side: SideFiles, open: Open): Board {
  if (depth >= ZIP_LIMITS.depth) throw new Error('Das Archiv ist zu tief verschachtelt. Bitte entpacken und die Platine direkt öffnen.')
  depth++
  try {
    const { board: wanted, ...rest } = side, entries = zipEntries(bytes), list = boardsIn(fileName, bytes, open, { left: ZIP_LIMITS.total })
    const same = (b: ArchiveBoard) => { const w = (wanted ?? '').replace(/\\/g, '/').toLowerCase(), n = b.name.toLowerCase(); return n === w || base(n) === w || stem(n) === w }
    const exact = wanted === undefined ? [] : list.filter(b => b.name.toLowerCase() === wanted.replace(/\\/g, '/').toLowerCase()), fit = wanted === undefined ? list : exact.length ? exact : list.filter(same)
    if (fit.length === 1) return fit[0].open(rest)
    // ein EasyEDA-Projekt kann selbst mehrere Platinen enthalten: Der Name meint dann eine davon
    if (wanted !== undefined && list.length === 1 && list[0].kind.startsWith('EasyEDA')) return list[0].open({ ...rest, board: wanted })
    if (list.length) throw new BoardChoice(list.map(({ name, kind, size }) => ({ name, kind, size })), wanted)
    const has = (re: RegExp) => entries.some(f => re.test(f.name))
    if (!entries.length) throw new Error('Das Zip-Archiv ist leer.')
    if (entries.some(f => f.locked)) throw new Error('Das Archiv ist mit einem Passwort geschützt. Bitte entpacken und die Platine direkt öffnen.')
    if (entries.some(f => /\.pcb$/i.test(f.name) && isPcadBinary(headOf(bytes, f)))) throw new Error(PCAD_BINARY)
    if (has(/\.(gbr|g[tb][lspo]|gko|gm\d+|g\d+|drl|xln)$/i)) throw new Error('In diesem Archiv liegen nur Fertigungsdaten (Gerber, Bohrdaten). Daraus lässt sich keine Platine mit Bauteilen und Netzen öffnen – bitte die Platinendatei selbst nehmen (z. B. .kicad_pcb, .PcbDoc, .brd oder .epro2).')
    if (has(/\.(kicad_sch|sch|schdoc|fsch)$/i)) throw new Error('In diesem Archiv liegt nur ein Schaltplan, keine Platine. Bitte die Platinendatei mitpacken (z. B. .kicad_pcb, .PcbDoc oder .brd).')
    throw new Error('In diesem Archiv liegt keine Platine, die BoardLab lesen kann (KiCad .kicad_pcb, Altium .PcbDoc, EAGLE .brd, Fusion .fbrd, EasyEDA .epro2/.json, PADS .asc, P-CAD .pcb).')
  } finally { depth-- }
}
