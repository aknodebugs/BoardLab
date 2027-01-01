// Fertigungspaket ohne Oberfläche: dasselbe wie FabExport im Renderer (Gerber, Bohr, IPC-356, gbrjob,
// BOM, CPL als ZIP, jede Lage zurückgelesen und verglichen), dazu Bestellampel und Preisschätzung.
// fabFiles listet jede Datei mit Zweck, Zustand, Grund und Größe (Checkliste vor dem Bestellen).
// Läuft in reinem Node (MCP, Entwurfsablauf) – kein DOM, kein Dateizugriff; Speichern macht der Aufrufer.
import JSZip from 'jszip'
import type { Board } from '../model'
import { exportGerbers, fabBlockers, fabOptionsFor, GBRJOB_ROLE, IPC356_ROLE, type FabFile } from './gerber'
import { neededRoles, verifyFab, type LayerCheck } from './verify'
import { roundCutsAsHoles } from './roundHoles'
import { fileStem } from './fileName'
import { checkPackage, type PackageCheck } from './packageCheck'
import { bomLines, cplCheckText, cplParts, cplToCheck, jlcBomCsv, jlcCplCsv } from './jlc'
import { boardStep, type StepExportInput } from './step'
import { exportKicadPcb, exportKicadReport } from '../kicad/exportPcb'
import { exportKicadProject } from '../kicad/exportProject'
import { orderCheck, type OrderResult } from './order'
import { priceEstimate, type PriceEstimate } from './price'
import { refillZones } from '../edit/pour'
import { silkOut, type SilkOut } from '../edit/silkWidth'

/** board = die tatsächlich exportierte Platine (ggf. mit neu gefüllten Flächen); der Aufrufer sollte sie übernehmen. */
export interface FabPackage {
  /** ohne Sperren, und jede Datei gibt die Platine richtig wieder. Mängel der Platine selbst stehen in order. */
  ok: boolean; blockers: string[]; checks: LayerCheck[]
  /** das ganze Paket zurückgelesen (packageCheck.ts): Bilder, Bohrungen, Netze, Listen; layout = Mangel steckt schon in der Platine */
  contents: PackageCheck[]
  files: string[]
  /** dieselben Dateien einzeln; role haben nur Gerber, Bohrdateien, Netzliste und Jobdatei – der Teil, den der Hersteller hochgeladen bekommt */
  data: { name: string; content: string; role?: string }[]
  /** Kupferflächen waren ungefüllt oder veraltet und wurden für den Export neu gefüllt; board enthält die neue Füllung */
  refilled: boolean
  /** Bestückungsdruck unter der kleinsten druckbaren Breite (silkNote sagt, was damit geschehen ist) */
  silk?: SilkOut
  zip: Uint8Array; order: OrderResult; price: PriceEstimate; board: Board
}

/** Dateinamensstamm wie in exportGerbers */
export const fabBaseName = fileStem

/** Grenzen der Rückleseprüfung: feiner als 0,01 mm sprengt das Raster, gröber als 1 mm prüft nichts mehr. */
const DX_MIN = 0.01, DX_MAX = 1

/** Neu füllen, wenn Vorgaben existieren und (a) eine Kupferfläche ungefüllt ist, (b) eine Vorgabe keine Füllung
 *  hat oder (c) die Platine seit dem Import geändert wurde – dann können die gespeicherten Füllungen veraltet sein
 *  (verschobene Bauteile/Bahnen → Kurzschluss). Ohne Vorgaben hilft Neufüllen nicht – dann bleibt die Sperre aus
 *  fabBlockers stehen, statt still zu exportieren. */
function needsRefill(board: Board): boolean {
  const pours = board.pours ?? []
  if (!pours.length) return false
  if (board.edited) return true
  if (board.zones.some(z => !z.filled && z.layer.endsWith('.Cu'))) return true
  const filled = new Set(board.zones.filter(z => z.pour !== undefined).map(z => z.pour))
  return pours.some((_, i) => !filled.has(i))
}

/** Kupfer und Lage wie gelesen: Lagenaufbau, Kupferdicke und Angaben zu Netzen ändern an der Füllung aus der Datei nichts */
const sameCopper = (a: Board, b: Board) => (['tracks', 'vias', 'zones', 'pours', 'outline', 'pourCutouts', 'graphics', 'copperLayers'] as const).every(k => a[k] === b[k]) && a.footprints.length === b.footprints.length
  && a.footprints.every((f, i) => { const g = b.footprints[i]; return f === g || f.ref === g.ref && f.side === g.side && f.pads.length === g.pads.length && f.pads.every((p, k) => p.net === g.pads[k].net && Math.hypot(p.at.x - g.pads[k].at.x, p.at.y - g.pads[k].at.y) < 1e-6) })

/**
 * Die Platine zum Vergleich mit einem fertigen Paket. read: Stand, wie er aus der Datei kam. Ist das Kupfer noch dasselbe, zählt dessen Füllung:
 * Ein anderes Programm füllt etwas anders, neu gefüllt entstünden Abweichungen, die es nicht gibt. lifted: Bauteile, deren Restringe hier für
 * dickes Kupfer gewachsen sind; das Paket kennt sie noch nicht.
 */
export function boardForCompare(board: Board, read?: Board | null): { board: Board; lifted: string[] } {
  if (!needsRefill(board) || !read || needsRefill(read) || !sameCopper(board, read)) return { board: boardForFab(board), lifted: [] }
  const lifted: string[] = [], shape = (f: Board['footprints'][number]) => JSON.stringify(f.pads.map(p => [p.size, p.poly, p.shape]))
  const footprints = board.footprints.map((f, i) => { const g = read.footprints[i]; if (f.pads === g.pads || shape(f) === shape(g)) return f; lifted.push(f.ref); return { ...f, pads: g.pads } })
  return { board: lifted.length ? { ...board, footprints } : board, lifted }
}

/** Die Platine, wie sie in die Fertigung geht: Flächen neu gefüllt, wenn nötig. Bringt das Füllen nichts Neues, bleibt es dieselbe Platine –
 *  sonst hieße es nach jeder Änderung für immer „neu gefüllt", auch wenn die Füllung längst stimmt. */
export function boardForFab(board: Board): Board {
  if (!needsRefill(board)) return board
  const b = refillZones(board).board
  return JSON.stringify(b.zones) === JSON.stringify(board.zones) ? board : b
}

/**
 * Erzeugt und prüft die Fertigungsdaten. ok nur ohne Sperren, mit allen Lagen deckungsgleich und mit einem Paket, das zur Platine passt.
 * dx = Rasterweite der Rückleseprüfung (Standard 0,05 mm wie im Renderer, erlaubt 0,01 … 1 mm); gröber = schneller.
 * qty = ganze Stückzahl ≥ 1 (Standard 5). Ungültige Werte werfen einen RangeError.
 */
export async function fabPackage(board: Board, o: { qty?: number; dx?: number; /** Lötstopp-Aufweitung in mm statt der aus der Platine */ mask?: number; date?: Date } = {}): Promise<FabPackage> {
  if (o.mask !== undefined && !(o.mask >= 0 && o.mask <= 1)) throw new RangeError(`Lötstopp-Aufweitung muss zwischen 0 und 1 mm liegen (erhalten: ${o.mask})`)
  const qty = o.qty ?? 5
  if (!Number.isInteger(qty) || qty < 1) throw new RangeError(`Stückzahl muss eine ganze Zahl ≥ 1 sein (erhalten: ${o.qty})`)
  const dx = o.dx ?? 0.05
  if (!Number.isFinite(dx) || dx < DX_MIN || dx > DX_MAX) throw new RangeError(`Rasterweite dx muss zwischen ${DX_MIN} und ${DX_MAX} mm liegen (erhalten: ${o.dx})`)
  // Ungefüllte oder veraltete Zonen würden falsch exportiert → vorher neu füllen statt abzulehnen.
  const b = boardForFab(board)
  const blockers = fabBlockers(b)
  // Ein Zeitstempel für alle Dateien: X2-Attribute, IPC-356, gbrjob und ZIP-Einträge.
  const date = o.date ?? new Date()
  const std = fabOptionsFor(b), opts = { ...std, maskExpansion: o.mask ?? std.maskExpansion, date }
  const fab = exportGerbers(b, opts)
  const checks = verifyFab(b, fab, opts, dx)
  // Gleiche Namen und BOM-Präfix (UTF-8-BOM für Excel/JLC-Upload) wie im Renderer.
  const base = fabBaseName(b.name)
  const extra = [
    { name: `${base}_BOM_JLC.csv`, content: '\uFEFF' + jlcBomCsv(b) },
    { name: `${base}_CPL_JLC.csv`, content: '\uFEFF' + jlcCplCsv(b) },
  ]
  // Drehungen ohne Beleg gehen nie stillschweigend hinaus: sie stehen als Text neben der Bestückungsliste
  const contents = checkPackage(b, [...fab, ...extra], opts, dx)
  const check = cplCheckText(b)
  if (check) extra.push({ name: `${base}_CPL_bitte_pruefen.txt`, content: '\uFEFF' + check })
  const zip = new JSZip()
  for (const f of [...fab, ...extra]) zip.file(f.name, f.content, { date })
  const data = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
  const silk = silkOut(b)
  const order = orderCheck(b, undefined, qty, { files: { checks: contents } })
  const price = priceEstimate(b, qty)
  return {
    ok: blockers.length === 0 && checks.length > 0 && checks.every(c => c.ok) && !contents.some(c => c.state === 'fail' && !c.layout),
    blockers, checks, contents, files: [...fab, ...extra].map(f => f.name), data: [...fab, ...extra], refilled: b !== board, ...(silk ? { silk } : {}), zip: data, order, price, board: b,
  }
}

/** ready = erzeugt und geprüft, notes = erzeugt, aber etwas ist offen oder nicht geprüft, wrong = passt nicht zur Platine, missing = Angaben fehlen */
export type FabFileState = 'ready' | 'notes' | 'wrong' | 'missing'
export interface FabFileEntry {
  /** Rolle der Datei („Kupfer oben") bzw. bom, cpl, kicad, step, case */
  id: string
  /** Dateiname; leer, wenn die Datei entfällt oder nicht erzeugt werden kann */
  name: string; purpose: string
  group: 'fab' | 'assembly' | 'cad'
  /** none = für diese Platine nicht nötig */
  need: 'required' | 'optional' | 'none'
  state: FabFileState
  /** warum nicht „bereit", sonst leer */
  reason: string
  /** Größe in Byte */
  size?: number
}
export interface FabFilesOptions {
  /** Ergebnis von checkPackage (FabPackage.contents). Ohne es steht keine Fertigungsdatei als „bereit" da. */
  checks?: readonly PackageCheck[]
  /** 3D-Modelle für die STEP-Datei; ohne sie stehen Bauteile als Quader darin */
  step?: StepExportInput
  /** false = KiCad- und STEP-Datei nicht erzeugen (dann ohne Größe und als nicht geprüft) */
  cad?: boolean
  /** erzeugte Gehäusedatei aus dem Schritt „Gehäuse" */
  case?: { name: string; size: number; notes?: string[] }
  /** die geprüften Dateien aus FabPackage.data: dann wird nichts noch einmal erzeugt, und Größe und Name gehören sicher zum geprüften Stand */
  data?: FabPackage['data']
  /** bekommt die Dateien für andere Programme (KiCad, STEP), die hier ohnehin entstehen */
  keep?(id: string, name: string, content: string): void
}

const PURPOSE: [RegExp, string][] = [
  [/^Kupfer/, 'Leiterbahnen, Pads und Kupferflächen dieser Lage'], [/^Lötstopp/, 'Öffnungen im Lötstopplack'], [/^Lotpaste/, 'Schablone für die Lotpaste (nur zum Bestücken)'], [/^Bestückungsdruck/, 'Beschriftung auf der Platine'],
  [/^Platinenkontur/, 'Umriss, Ausschnitte und Schlitze'], [/^Bohrungen nicht/, 'Löcher ohne Kupfer in der Wand (Befestigung, Führung)'], [/^Bohrungen Lage/, 'Sacklöcher bzw. verdeckte Vias zwischen diesen Lagen'], [/^Bohrungen/, 'Vias und Löcher bedrahteter Anschlüsse, innen verkupfert']
]
const bytes = (t: string) => new TextEncoder().encode(t).length
const short = (refs: string[]) => refs.slice(0, 5).join(', ') + (refs.length > 5 ? ' …' : '.')
const some = (l: string[], n = 3) => l.slice(0, n).join('; ') + (l.length > n ? ` … (${l.length})` : '')

/**
 * Alle Dateien zur Platine mit Zweck, Zustand, Grund und Größe – für die Checkliste vor dem Bestellen.
 * Platine mit frisch gefüllten Flächen übergeben (FabPackage.board), sonst sperrt eine veraltete Füllung den Export.
 */
export function fabFiles(board: Board, o: FabFilesOptions = {}): FabFileEntry[] {
  const base = fabBaseName(board.name), blockers = fabBlockers(board), out: FabFileEntry[] = []
  const attempt = <T>(f: () => T): T | string => { try { return f() } catch (e) { return `Datei ließ sich nicht erzeugen: ${e instanceof Error ? e.message : String(e)}` } }
  /** Zustand aus der Gegenprüfung; extra = eigene Hinweise zur Datei */
  const judge = (name: string, area: string, extra: string[] = []): { state: FabFileState; reason: string } => {
    if (!o.checks) return { state: 'notes', reason: [...extra, 'Noch nicht mit der Platine verglichen.'].join(' ') }
    // ob die Drehung stimmt, sagt cplToCheck genauer als die Paketprüfung (die nennt immer jedes Teil)
    const own = o.checks.filter(c => (c.file ? c.file === name : c.area === area) && c.kind !== 'rotation'), bad = own.filter(c => c.state === 'fail' && !c.layout), open = own.filter(c => c.state === 'unknown' || c.layout)
    if (bad.length) return { state: 'wrong', reason: some(bad.map(c => c.text)) }
    const notes = [...extra, ...open.map(c => c.text), ...(own.length ? [] : ['Noch nicht mit der Platine verglichen.'])]
    return notes.length ? { state: 'notes', reason: some(notes) } : { state: 'ready', reason: '' }
  }

  // ---- Gerber, Bohrdateien, Netzliste
  const gerbers = attempt(() => o.data?.filter((f): f is FabFile => !!f.role) ?? exportGerbers(board)), files: FabFile[] = typeof gerbers === 'string' ? [] : gerbers
  const locked = blockers.length ? `Fertigungsdaten gesperrt: ${some(blockers, 2)}` : typeof gerbers === 'string' ? gerbers : ''
  const roles = [...new Set([...neededRoles(roundCutsAsHoles(board)), ...files.map(f => f.role).filter(r => r !== IPC356_ROLE && r !== GBRJOB_ROLE)])]
  for (const role of roles) {
    const f = files.find(x => x.role === role), head = { id: role, purpose: PURPOSE.find(([re]) => re.test(role))?.[1] ?? role, group: 'fab' as const, need: 'required' as const }
    out.push(locked || !f ? { ...head, name: '', state: 'missing', reason: locked || 'Datei fehlt im Paket.' } : { ...head, name: f.name, ...judge(f.name, role), size: bytes(f.content) })
  }
  const none = (id: string, group: FabFileEntry['group'], purpose: string, reason: string) => out.push({ id, name: '', purpose, group, need: 'none', state: 'ready', reason })
  if (!roles.includes('Bohrungen nicht durchkontaktiert')) none('Bohrungen nicht durchkontaktiert', 'fab', PURPOSE[5][1], 'Entfällt: Die Platine hat keine Löcher ohne Kupfer.')
  const netted = board.footprints.some(f => f.pads.some(p => p.net > 0)), ipc = files.find(f => f.role === IPC356_ROLE), job = files.find(f => f.role === GBRJOB_ROLE)
  out.push({ id: IPC356_ROLE, purpose: 'Netzliste für die elektrische Prüfung beim Hersteller', group: 'fab', need: 'optional', ...(locked || !ipc || !netted ? { name: '', state: 'missing' as const, reason: locked || 'Die Platine enthält keine Netze.' } : { name: ipc.name, ...judge(ipc.name, IPC356_ROLE), size: bytes(ipc.content) }) })
  out.push({ id: GBRJOB_ROLE, purpose: 'Beschreibt Lagen und Dicke für das Einlesen beim Hersteller', group: 'fab', need: 'optional', ...(locked || !job ? { name: '', state: 'missing' as const, reason: locked || 'Datei fehlt im Paket.' } : { name: job.name, ...judge(job.name, GBRJOB_ROLE), size: bytes(job.content) }) })

  // ---- Stückliste und Bestückungsliste
  const lines = bomLines(board), bare = lines.filter(l => !l.lcsc).flatMap(l => l.refs), bom = `${base}_BOM_JLC.csv`, cpl = `${base}_CPL_JLC.csv`
  if (!lines.length) none('bom', 'assembly', 'Stückliste mit Teilenummern', 'Entfällt: Es gibt keine Bauteile zum Bestellen.')
  else out.push({ id: 'bom', name: bom, purpose: 'Stückliste mit Teilenummern', group: 'assembly', need: 'optional', ...judge(bom, 'Stückliste (BOM)', bare.length ? [`${bare.length} ${bare.length === 1 ? 'Bauteil' : 'Bauteile'} ohne LCSC-Nummer: ${short(bare)}`] : []), size: bytes('\uFEFF' + jlcBomCsv(board)) })
  const turn = cplToCheck(board).flatMap(g => g.refs)
  if (!cplParts(board).length) none('cpl', 'assembly', 'Lage und Drehung der Bauteile für den Automaten', 'Entfällt: Es gibt keine Bauteile für den Automaten.')
  else out.push({ id: 'cpl', name: cpl, purpose: 'Lage und Drehung der Bauteile für den Automaten', group: 'assembly', need: 'optional', ...judge(cpl, 'Bestückungsliste (CPL)', turn.length ? [`Drehung von ${turn.length} ${turn.length === 1 ? 'Bauteil' : 'Bauteilen'} ist nicht belegt: ${short(turn)}`] : []), size: bytes('\uFEFF' + jlcCplCsv(board)) })

  // ---- Weitergabe an CAD-Programme; diese Dateien werden nicht zurückgelesen, genannt wird, was sie nicht enthalten
  const cad = o.cad !== false
  const kicad = cad ? attempt(() => { const r = exportKicadReport(board, true); const pcb = exportKicadPcb(board), pro = exportKicadProject(board); o.keep?.('kicad', `${base}.kicad_pcb`, pcb); o.keep?.('kicad', `${base}.kicad_pro`, pro); return { size: bytes(pcb) + bytes(pro), notes: [...r.missing.map(m => `Nicht enthalten: ${m}`), ...r.approximated.map(m => `Angenähert: ${m}`)] } }) : undefined
  const kHead = { id: 'kicad', purpose: 'Platine und Entwurfsregeln für KiCad (.kicad_pcb und .kicad_pro)', group: 'cad' as const, need: 'optional' as const }
  if (typeof kicad === 'string') out.push({ ...kHead, name: '', state: 'missing', reason: kicad })
  else out.push({ ...kHead, name: `${base}.kicad_pcb`, state: kicad && !kicad.notes.length ? 'ready' : 'notes', reason: kicad ? some(kicad.notes) : 'Noch nicht erzeugt.', ...(kicad ? { size: kicad.size } : {}) })
  const sHead = { id: 'step', purpose: 'Platine mit Bauteilen als 3D-Körper für die Konstruktion', group: 'cad' as const, need: 'optional' as const }
  const step = !board.outline.length ? 'Keine Platinenkontur vorhanden.' : cad ? attempt(() => { const s = boardStep(board, o.step); o.keep?.('step', `${base}.step`, s.text); return s }) : undefined
  if (typeof step === 'string') out.push({ ...sHead, name: '', state: 'missing', reason: step })
  else {
    const notes = step ? [...(step.boxes ? [`${step.boxes} ${step.boxes === 1 ? 'Bauteil ist' : 'Bauteile sind'} nur als Quader enthalten`] : []), ...step.skipped] : ['Noch nicht erzeugt.']
    out.push({ ...sHead, name: `${base}.step`, state: notes.length ? 'notes' : 'ready', reason: some(notes), ...(step ? { size: step.text.length } : {}) })
  }
  const gHead = { id: 'case', purpose: 'Gehäuse zum Drucken (3MF, STL oder STEP)', group: 'cad' as const, need: 'optional' as const }
  if (o.case) out.push({ ...gHead, name: o.case.name, state: o.case.notes?.length ? 'notes' : 'ready', reason: some(o.case.notes ?? []), size: o.case.size })
  else out.push({ ...gHead, name: '', state: board.case ? 'notes' : 'missing', reason: board.case ? 'Eingerichtet, aber noch nicht ausgegeben. Im Schritt „Gehäuse" als 3MF, STL oder STEP speichern.' : 'Im Schritt „Gehäuse" ist noch keines angelegt.' })
  return out
}
