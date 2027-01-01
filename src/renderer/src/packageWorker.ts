// Fertigungspaket im Hintergrund: erzeugen und zurücklesen, ein fertiges Paket prüfen, das Freigabebündel packen und
// Dateien für die Vorschau zeichnen. Bei großen Platinen dauert das 10 s und mehr, so lange bliebe sonst das Fenster stehen.
import './partDataIn'
import type { Board } from '@core/model'
import { silkNote } from '@core/edit/silkWidth'
import { boardForFab, fabFiles, fabPackage, type FabFileEntry, type FabPackage } from '@core/export/fabPackage'
import { checkPackage, readCsv, type PackageCheck } from '@core/export/packageCheck'
import { openPackage, releaseBundle, releaseDiff, releaseName, releaseState, type Bundle, type BundleExtra, type ReleaseState } from '@core/export/bundle'
import { assemblyPlan, type PlanInfo } from '@core/export/assemblyPlan'
import { systemArchive, type ArchivePart, type SystemArchive } from '@core/system/archive'
import type { SignText } from '@core/export/signoff'
import type { System } from '@core/system/system'
import { svgPdf } from '@core/export/svgPdf'
import type { StepExportInput } from '@core/export/step'
import type { FabFile } from '@core/export/gerber'
import { drawGerber, readDrill, readGerber } from '@core/export/gerberRead'
import { compareWithReference, makeRaster, referenceFiles, type RefCompare, type Reference } from '@core/export/verify'
import { buildNetlist } from '@core/schematic/schematic'
import { buildScene } from './schematic/scene'
import { pageSvg, planPages, READABLE, smallestText } from './schematic/sheets'
import { PAPER } from './schematic/printColors'

export interface Titles { rev: string; project: string; author: string }
export type PackJob =
  | { op: 'build'; board: Board; mask: number; titles: Titles; step?: StepExportInput }
  | { op: 'check'; board: Board; zip: Uint8Array }
  | { op: 'bundle'; titles: Titles; last?: ReleaseState; sign?: SignText }
  | { op: 'draw'; titles: Titles }
  | { op: 'compare'; board: Board; refs: Reference[] }
  | { op: 'preview'; name: string }
  | { op: 'system'; sys: System; parts: ArchivePart[]; texts: Record<string, string> }
/** Zeichnung zum Ansehen: Bild aus der zurückgelesenen Datei, Tabelle oder Text */
export type Preview = { kind: 'image'; w: number; h: number; ink: Uint8Array; shape: Uint8Array; x0: number; y0: number; mm: number } | { kind: 'holes'; box: [number, number, number, number]; outline: string; holes: { x: number; y: number; d: number; to?: { x: number; y: number } }[] } | { kind: 'table'; head: string[]; rows: string[][]; total: number } | { kind: 'text'; text: string; total: number } | { kind: 'svg'; svg: string[] }
export interface Row extends Omit<FabFileEntry, 'group'> { group: FabFileEntry['group'] | 'draw'; /** erzeugte Dateien dieser Zeile */ out: string[]; preview: boolean }
export interface Built extends Pick<FabPackage, 'ok' | 'blockers' | 'contents' | 'refilled' | 'zip' | 'files'> { rows: Row[]; zones?: Board['zones']; notes: string[]; /** was die Prüfung vor dem Bestellen sperrt */ stops: string[] }
export type PackResult =
  | { op: 'build'; built: Built; ms: number }
  | { op: 'check'; checks: PackageCheck[]; diff?: { rev: string; date: string; lines: string[] } }
  | { op: 'draw'; rows: Row[] }
  | { op: 'compare'; list: RefCompare[]; /** gewählte Dateien, die nicht verglichen wurden, mit Grund */ skipped: { name: string; why: string }[] }
  | { op: 'bundle'; bundle: Bundle }
  | { op: 'system'; archive: SystemArchive }
  | { op: 'preview'; name: string; view: Preview }
  | { op: 'file'; name: string; data: Uint8Array }
  | { op: 'error'; of: PackJob['op'] | 'file'; error: string }

/** Nummer des laufenden Auftrags: Damit findet jede Antwort ihre Frage (fabPanel.tsx) */
const reply = (id: number) => (r: PackResult) => (self as unknown as { postMessage(m: unknown): void }).postMessage({ ...r, id })
const day = () => new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
// STEP-Texte enthalten eingebettete Modelle Byte für Byte, alles andere ist UTF-8
const raw = (name: string, t: string) => /\.step$/i.test(name) ? Uint8Array.from(t, c => c.charCodeAt(0) & 255) : new TextEncoder().encode(t)

interface Drawn { pdf: Map<string, Uint8Array>; svg: Map<string, string[]> }
let pkg: FabPackage | null = null, made = new Map<string, Uint8Array>(), drawn: Drawn = { pdf: new Map(), svg: new Map() }

/** Zeichnungen; into nimmt sie auf. Je Revision heißen sie anders – darum gehört zu jedem Satz eine eigene Ablage, alte bleiben nicht liegen. */
function drawings(b: Board, t: Titles, into: Drawn): Row[] {
  const info: PlanInfo = { project: t.project || b.name, rev: t.rev, date: day(), author: t.author }, base = releaseName(b, t.rev), rows: Row[] = []
  const add = (id: string, purpose: string, name: string, pages: string[], notes: string[]) => {
    const pdf = svgPdf(pages, purpose), all = [...notes, ...(pdf.lost.length ? [`Im PDF nicht darstellbar: ${pdf.lost.join(', ')}.${id === 'Schaltplan' ? ' Vollständig wird er über Schaltplan → Drucken.' : ''}`] : [])]
    into.pdf.set(name, pdf.bytes); into.svg.set(name, pages)
    rows.push({ id, name, purpose, group: 'draw', need: 'optional', state: all.length ? 'notes' : 'ready', reason: all.join(' '), size: pdf.bytes.length, out: [name], preview: true })
  }
  const none = (id: string, purpose: string, need: Row['need'], reason: string) => rows.push({ id, name: '', purpose, group: 'draw', need, state: need === 'none' ? 'ready' : 'missing', reason, out: [], preview: false })
  for (const side of ['top', 'bottom'] as const) {
    const p = assemblyPlan(b, side, info), id = side === 'top' ? 'Bestückungsplan oben' : 'Bestückungsplan unten', what = 'Bauteile mit Bezeichner, Anschluss 1 und Polung'
    if (p.parts) add(id, what, `${base}_Bestueckung_${side === 'top' ? 'oben' : 'unten'}.pdf`, [p.svg], p.notes); else none(id, what, 'none', 'Entfällt: Auf dieser Seite sitzen keine Bauteile.')
  }
  const s = b.schematic, what = 'Schaltplan auf Blättern mit Schriftfeld'
  if (!s?.symbols.length) none('Schaltplan', what, 'optional', 'Das Projekt enthält keinen Schaltplan.')
  else {
    const scene = buildScene(s, buildNetlist(s)), o = { format: 'A3' as const, turn: 'auto' as const, split: scene.frames.some(f => f.kind === 'sheet') ? 'sheets' as const : 'one' as const, color: true, project: info.project, date: info.date, rev: t.rev, author: t.author }, pages = planPages(scene, o)
    const small = smallestText(scene) * Math.min(...pages.map(p => p.scale))
    add('Schaltplan', what, `${base}_Schaltplan.pdf`, pages.map((p, i) => pageSvg(scene, p, i + 1, pages.length, o, PAPER)), small < READABLE ? [`Kleinste Schrift auf A3 nur ${small.toFixed(2).replace('.', ',')} mm hoch.`] : [])
  }
  return rows
}
async function build(j: Extract<PackJob, { op: 'build' }>): Promise<Built> {
  pkg = null; made = new Map(); drawn = { pdf: new Map(), svg: new Map() }
  const p = await fabPackage(j.board, { mask: j.mask }), outs = new Map<string, string[]>()
  for (const f of p.data) made.set(f.name, raw(f.name, f.content))
  const list = fabFiles(p.board, { checks: p.contents, data: p.data, step: j.step, keep: (id, name, text) => { made.set(name, raw(name, text)); outs.set(id, [...(outs.get(id) ?? []), name]) } })
  const rows: Row[] = list.map(r => ({ ...r, out: outs.get(r.id) ?? (r.name && made.has(r.name) ? [r.name] : []), preview: !!r.name && made.has(r.name) && !outs.has(r.id) }))
  // Zeichnungen zwischen Bestückung und CAD-Dateien; scheitert eine, bleiben die Fertigungsdaten trotzdem da
  const notes: string[] = p.silk ? [silkNote(p.silk)] : []
  try { const i = rows.findIndex(r => r.group === 'cad'); rows.splice(i < 0 ? rows.length : i, 0, ...drawings(p.board, j.titles, drawn)) } catch (e) { notes.push(`Zeichnungen ließen sich nicht erzeugen: ${(e as Error).message}`) }
  pkg = p
  return { ok: p.ok, blockers: p.blockers, contents: p.contents, refilled: p.refilled, zip: p.zip, files: p.files, rows, notes, stops: p.order.items.filter(i => i.level === 'stop').map(i => i.title), ...(p.refilled ? { zones: p.board.zones } : {}) }
}
function preview(name: string): Preview {
  const own = pkg; if (!own) throw new Error('Die Dateien sind nicht mehr da. Bitte neu erzeugen.')
  const s = drawn.svg.get(name); if (s) return { kind: 'svg', svg: s }
  const f = own.data.find(x => x.name === name); if (!f) throw new Error('Für diese Datei gibt es keine Vorschau.')
  const bb = own.board.bbox
  if (/\.csv$/i.test(name)) { const t = readCsv(f.content); return { kind: 'table', head: t.head, rows: t.rows.slice(0, 200), total: t.rows.length } }
  if (/\.drl$/i.test(name)) return { kind: 'holes', box: [bb.minX - 1, bb.minY - 1, bb.maxX - bb.minX + 2, bb.maxY - bb.minY + 2], outline: own.board.outline.map(l => l.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(3)} ${p.y.toFixed(3)}`).join('') + 'Z').join(''), holes: readDrill(f.content).holes.map(h => ({ x: h.x, y: h.y, d: h.d, ...(h.slot ? { to: h.slot } : {}) })) }
  if (f.role && !/\.(ipc|gbrjob)$/i.test(name)) {
    // aus der fertigen Datei gezeichnet, nicht aus dem Layout: Man sieht, was der Hersteller sieht
    const dx = Math.max(0.01, Math.max(bb.maxX - bb.minX, bb.maxY - bb.minY) / 1400), r = makeRaster(own.board, dx), o = makeRaster(own.board, dx)
    drawGerber(readGerber(f.content), r); o.fillRings(own.board.outline)
    return { kind: 'image', w: r.w, h: r.h, ink: r.data, shape: o.data, x0: r.ox, y0: r.oy, mm: 1 / r.ppm }
  }
  return { kind: 'text', text: f.content.slice(0, 6000), total: f.content.length }
}

self.onmessage = async (e: MessageEvent<(PackJob | { op: 'file'; name: string }) & { id: number }>) => {
  const j = e.data, post = reply(j.id)
  try {
    if (j.op === 'build') { const t = performance.now(), built = await build(j); post({ op: 'build', built, ms: performance.now() - t }) }
    else if (j.op === 'check') {
      const o = await openPackage(j.zip); if (!o.files.length) throw new Error('Im ZIP sind keine Dateien.')
      // verglichen wird mit dem, was jetzt hinausginge: Flächen neu gefüllt, falls die gespeicherte Füllung veraltet ist
      const fresh = boardForFab(j.board), checks = [...(o.sums ? [o.sums] : []), ...checkPackage(fresh, o.files)]
      let diff
      if (o.state) { const now = await fabPackage(fresh, { dx: 0.2 }); diff = { rev: o.state.rev, date: o.state.date, lines: releaseDiff(o.state, await releaseState(now.board, now, '', new Date())) } }
      post({ op: 'check', checks, ...(diff ? { diff } : {}) })
    } else if (j.op === 'bundle') {
      if (!pkg) throw new Error('Die Dateien sind nicht mehr da. Bitte neu erzeugen.')
      const own: Drawn = { pdf: new Map(), svg: new Map() }, rows = drawings(pkg.board, j.titles, own), extra: BundleExtra[] = [], plan = rows.find(r => r.id === 'Schaltplan'), sch = plan?.name
      if (sch) extra.push({ path: `Zeichnungen/${sch}`, data: own.pdf.get(sch)! })
      for (const [name, data] of made) if (/\.(kicad_pcb|kicad_pro|step)$/i.test(name)) extra.push({ path: `CAD/${name}`, data })
      post({ op: 'bundle', bundle: await releaseBundle(pkg, { rev: j.titles.rev, project: j.titles.project, author: j.titles.author, date: new Date(), last: j.last, sign: j.sign }, extra, sch && plan!.reason ? [`Schaltplan: ${plan!.reason}`] : []) })
    } else if (j.op === 'draw') { if (!pkg) throw new Error('Die Dateien sind nicht mehr da. Bitte neu erzeugen.'); const next: Drawn = { pdf: new Map(), svg: new Map() }, rows = drawings(pkg.board, j.titles, next); drawn = next; post({ op: 'draw', rows }) }
    else if (j.op === 'compare') { const p = pkg ?? await fabPackage(j.board, { dx: 0.2 }); post({ op: 'compare', list: compareWithReference(p.board, p.data.filter((f): f is FabFile => !!f.role), j.refs), skipped: referenceFiles(p.board, j.refs).skipped }) }
    else if (j.op === 'system') post({ op: 'system', archive: await systemArchive(j.sys, j.parts, j.texts, new Date()) })
    else if (j.op === 'preview') post({ op: 'preview', name: j.name, view: preview(j.name) })
    else { const d = made.get(j.name) ?? drawn.pdf.get(j.name); if (!d) throw new Error('Die Datei ist nicht mehr da. Bitte neu erzeugen.'); post({ op: 'file', name: j.name, data: d }) }
  } catch (err) { post({ op: 'error', of: j.op, error: (err as Error).message || String(err) }) }
}
