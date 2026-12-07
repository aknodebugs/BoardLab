// Gegenprüfung der Fertigungsdaten: jede erzeugte Datei wird wieder eingelesen, gerastert und mit dem
// direkt aus dem Layout gerasterten Soll-Bild verglichen. Bewertet wird die „Kernabweichung": Pixel, die
// samt allen Nachbarn abweichen. Reine Randpixel (Rasterung) zählen nicht, echte Fehler – fehlende Bahn,
// verschobenes Pad, falsche Fläche – ergeben zusammenhängende Flecken und fallen auf.
import type { Board, Vec2 } from '../model'
import { Raster, rasterCopper } from '../raster'
import { padPolygon } from '../geom'
import { textStrokes } from './strokeFont'
import { drillHits, GBRJOB_ROLE, IPC356_ROLE, type FabFile, type FabOptions } from './gerber'
import { pasteApertures } from './paste'
import { readIpc356 } from './ipc356'
import { fileAttributes } from './gbrjob'
import { readExcellon, renderGerber } from './gerberRead'

export interface LayerCheck { file: string; role: string; ok: boolean; detail: string; coreMm2: number; areaMm2: number }

export function makeRaster(board: Board, dx: number): Raster {
  const pad = 2
  return new Raster(Math.ceil((board.bbox.maxX - board.bbox.minX + 2 * pad) / dx), Math.ceil((board.bbox.maxY - board.bbox.minY + 2 * pad) / dx), board.bbox.minX - pad, board.bbox.minY - pad, 1 / dx)
}

/** Fläche (mm²) der Pixel, die in a und b verschieden sind und deren acht Nachbarn es ebenfalls sind. */
export function coreDiff(a: Raster, b: Raster): { core: number; diff: number; union: number; at?: Vec2 } {
  const { w, h } = a, px = 1 / (a.ppm * a.ppm)
  const d = new Uint8Array(w * h)
  let diff = 0, union = 0
  for (let i = 0; i < w * h; i++) { if (a.data[i] !== b.data[i]) { d[i] = 1; diff++ } if (a.data[i] || b.data[i]) union++ }
  let core = 0, at: Vec2 | undefined
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    if (d[i] && d[i - 1] && d[i + 1] && d[i - w] && d[i + w] && d[i - w - 1] && d[i - w + 1] && d[i + w - 1] && d[i + w + 1]) { core++; at ??= { x: a.ox + (x + 0.5) / a.ppm, y: a.oy + (y + 0.5) / a.ppm } }
  }
  return { core: core * px, diff: diff * px, union: union * px, at }
}

/** Soll-Bild einer Lage direkt aus dem Layout. */
export function expectedRaster(board: Board, role: string, r: Raster, opts: FabOptions): boolean {
  const pads = board.footprints.flatMap(f => f.pads)
  const m = role.match(/^Kupfer (oben|unten|innen (\d+))$/)
  if (m) {
    const layer = m[1] === 'oben' ? board.copperLayers[0] : m[1] === 'unten' ? board.copperLayers[board.copperLayers.length - 1] : board.copperLayers[+m[2]]
    // Flächen mit Aussparungen zuerst (wie im Export), darüber der Rest
    for (const z of board.zones) if (z.layer === layer) z.polys.forEach((p, i) => { r.fillPoly(p, 1); for (const h of z.holes?.[i] ?? []) r.fillPoly(h, 0) })
    const noZones: Board = { ...board, zones: [] }
    rasterCopper(noZones, layer, r)
    for (const t of [...board.texts, ...board.footprints.flatMap(f => f.texts)]) if (t.layer === layer) { const s = textStrokes(t); for (const l of s.lines) for (let i = 1; i < l.length; i++) r.thickLine(l[i - 1], l[i], s.width) }
    return true
  }
  const side = /oben/.test(role) ? 'F' : 'B'
  if (/^Lötstopp/.test(role)) {
    for (const p of pads) if (p.layers.includes(`${side}.Mask`)) {
      if (p.type === 'np_thru' && p.drill) r.fillCircle(p.at, Math.max(p.size.x, p.drill.d) / 2 + opts.maskExpansion)
      else r.fillPoly(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio, p.maskGrow ?? opts.maskExpansion))
    }
    for (const v of board.vias) if ((side === 'F' ? v.tentTop : v.tentBottom) === false) r.fillCircle(v.at, v.d / 2 + opts.maskExpansion)
    return !board.graphics.some(g => g.layer === `${side}.Mask`) && !board.footprints.some(f => f.graphics.some(g => g.layer === `${side}.Mask`))
  }
  if (/^Lotpaste/.test(role)) { for (const a of pasteApertures(board, { pasteMargin: opts.pasteMargin })) if (a.side === side) for (const p of a.apertures) r.fillPoly(padPolygon(p.at, p.size, p.rot, p.shape, p.rratio)); return true }
  if (role === 'Platinenkontur') { for (const loop of board.outline) for (let i = 0; i < loop.length; i++) r.thickLine(loop[i], loop[(i + 1) % loop.length], 0.1); return true }
  return false
}

export interface RefCompare { layer: string; refFile: string; agreement: number; coreMm2: number; areaMm2: number; blobs: number; box?: { x0: number; y0: number; x1: number; y1: number }; note: string }

/** Zuordnung einer fremden Fertigungsdatei zu einer Lage anhand des Namens (Altium-, KiCad-, EasyEDA-Benennung). */
const REF_PATTERNS: [string, RegExp, RegExp][] = [
  ['Kupfer oben', /\.GTL$/, /\.GTL$|F[._]Cu|Signal_Top|Top_?Layer|TopLayer/i],
  ['Kupfer unten', /\.GBL$/, /\.GBL$|B[._]Cu|Signal_Bot|Bottom_?Layer/i],
  ['Lötstopp oben', /\.GTS$/, /\.GTS$|F[._]Mask|Soldermask_Top|TopSolder/i],
  ['Lötstopp unten', /\.GBS$/, /\.GBS$|B[._]Mask|Soldermask_Bot|BottomSolder/i],
  ['Lotpaste oben', /\.GTP$/, /\.GTP$|F[._]Paste|Paste_Top/i],
  ['Platinenkontur', /\.GKO$/, /\.GKO$|\.GM1$|Edge[._]Cuts|Profile|Outline/i]
]

/** Eigenen Export mit Fertigungsdateien aus dem Layoutprogramm vergleichen. */
export function compareWithReference(board: Board, files: FabFile[], refs: { name: string; text: string }[], dx = 0.05): RefCompare[] {
  const out: RefCompare[] = []
  // Versatz: Mitte der Referenz-Kontur auf Mitte der eigenen Kontur
  let off: Vec2 = { x: 0, y: 0 }
  const prof = refs.find(r => REF_PATTERNS[5][2].test(r.name) && r.text.length > 60)
  if (prof) { const st = renderGerber(prof.text, new Raster(2, 2, 0, 0, 1)); if (Number.isFinite(st.minX)) off = { x: (board.bbox.minX + board.bbox.maxX) / 2 - (st.minX + st.maxX) / 2, y: (board.bbox.minY + board.bbox.maxY) / 2 - (st.minY + st.maxY) / 2 } }
  if (Math.hypot(off.x, off.y) < 0.02) off = { x: 0, y: 0 }
  for (const [layer, mineRe, refRe] of REF_PATTERNS) {
    const mine = files.find(f => mineRe.test(f.name)), ref = refs.find(r => refRe.test(r.name) && r.text.length > 60)
    if (!mine || !ref) continue
    const A = makeRaster(board, dx), B = makeRaster(board, dx)
    renderGerber(mine.content, A); renderGerber(ref.text, B, off)
    const { w, h } = A, px = dx * dx
    const core = new Uint8Array(w * h)
    let union = 0, coreN = 0
    for (let i = 0; i < w * h; i++) if (A.data[i] || B.data[i]) union++
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      if (A.data[i] === B.data[i]) continue
      let all = true
      for (let q = -1; q <= 1 && all; q++) for (let p = -1; p <= 1; p++) if (A.data[i + q * w + p] === B.data[i + q * w + p]) { all = false; break }
      if (all) { core[i] = 1; coreN++ }
    }
    // zusammenhängende Flecken zählen und ihre gemeinsame Ausdehnung bestimmen
    let blobs = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    const st: number[] = []
    for (let i = 0; i < w * h; i++) {
      if (!core[i]) continue
      blobs++; st.push(i); core[i] = 0
      while (st.length) { const k = st.pop()!, x = k % w, y = (k - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (const q of [k - 1, k + 1, k - w, k + w, k - w - 1, k - w + 1, k + w - 1, k + w + 1]) if (core[q]) { core[q] = 0; st.push(q) } }
    }
    const agreement = union ? 1 - coreN / union : 1
    const box = blobs ? { x0: A.ox + x0 * dx, y0: A.oy + y0 * dx, x1: A.ox + (x1 + 1) * dx, y1: A.oy + (y1 + 1) * dx } : undefined
    const boxShare = box ? (box.x1 - box.x0) * (box.y1 - box.y0) / ((board.bbox.maxX - board.bbox.minX) * (board.bbox.maxY - board.bbox.minY)) : 0
    const note = !blobs ? 'identisch' : agreement < 0.9 ? 'weicht stark ab – Lage, Maßstab oder Datei passt nicht' : boxShare < 0.2 ? 'Abweichungen nur in einem begrenzten Bereich – vermutlich wurde das Layout nach dem Export der Referenz geändert' : 'Abweichungen über die Platine verteilt'
    out.push({ layer, refFile: ref.name, agreement, coreMm2: coreN * px, areaMm2: union * px, blobs, box, note })
  }
  // Bohrungen
  // Altium nennt die Bohrdatei schlicht „<Name>.TXT"; erkannt wird sie am Excellon-Kopf M48.
  const dref = refs.find(r => /\.(TXT|DRL|XLN)$/i.test(r.name) && !/NPTH|NonPlated/i.test(r.name) && /^\s*M48/m.test(r.text.slice(0, 400)))
  if (dref) {
    // Ohne Trennung in durchkontaktiert / nicht durchkontaktiert stehen alle Bohrungen in einer Datei
    const split = /Plated|PTH/i.test(dref.name) || refs.some(r => /NPTH|NonPlated/i.test(r.name))
    const ref = readExcellon(dref.text), mine = split ? drillHits(board, true) : [...drillHits(board, true), ...drillHits(board, false)]
    const hit = (g: { x: number; y: number; d: number }, h: { at: Vec2; d: number }) => Math.abs(g.x + off.x - h.at.x) < 0.01 && Math.abs(g.y + off.y - h.at.y) < 0.01 && Math.abs(g.d - h.d) < 0.011
    const onlyMine = mine.filter(h => !ref.some(g => hit(g, h))).length, onlyRef = ref.filter(g => !mine.some(h => hit(g, h))).length
    out.push({ layer: 'Bohrungen', refFile: dref.name, agreement: mine.length ? 1 - (onlyMine + onlyRef) / (mine.length + ref.length) : 1, coreMm2: 0, areaMm2: 0, blobs: onlyMine + onlyRef, note: onlyMine + onlyRef === 0 ? `alle ${mine.length} Bohrungen identisch` : `${mine.length} eigene, ${ref.length} in der Referenz; ${onlyMine} nur im Export, ${onlyRef} nur in der Referenz` })
  }
  return out
}

export function verifyFab(board: Board, files: FabFile[], opts: FabOptions, dx = 0.05): LayerCheck[] {
  const out: LayerCheck[] = []
  const f2 = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 3 })
  for (const f of files) {
    if (/^Bohrungen/.test(f.role)) {
      const plated = !/nicht/.test(f.role)
      const want = drillHits(board, plated), got = readExcellon(f.content)
      let missing = 0
      for (const h of want) if (!got.some(g => Math.abs(g.x - h.at.x) < 0.002 && Math.abs(g.y - h.at.y) < 0.002 && Math.abs(g.d - h.d) < 0.002 && (!h.slotTo === !g.slot))) missing++
      const ok = missing === 0 && got.length === want.length
      out.push({ file: f.name, role: f.role, ok, coreMm2: 0, areaMm2: 0, detail: ok ? `${got.length} Bohrungen, ${new Set(got.map(g => g.d.toFixed(3))).size} Durchmesser – alle an der richtigen Stelle` : `${missing} von ${want.length} Bohrungen fehlen oder sitzen falsch (gelesen: ${got.length})` })
      continue
    }
    if (f.role === IPC356_ROLE) { out.push(checkIpc356(board, f)); continue }
    if (f.role === GBRJOB_ROLE) { out.push(checkGbrJob(files, f)); continue }
    const exp = makeRaster(board, dx)
    const comparable = expectedRaster(board, f.role, exp, opts)
    const got = makeRaster(board, dx)
    const st = renderGerber(f.content, got)
    if (/^Bestückungsdruck/.test(f.role)) {
      // kein unabhängiges Soll-Bild (Schrift): nur prüfen, dass die Datei lesbar ist und innerhalb der Platine bleibt
      const inside = !Number.isFinite(st.minX) || (st.minX > board.bbox.minX - 5 && st.maxX < board.bbox.maxX + 5 && st.minY > board.bbox.minY - 5 && st.maxY < board.bbox.maxY + 5)
      out.push({ file: f.name, role: f.role, ok: inside, coreMm2: 0, areaMm2: 0, detail: `${st.draws} Linienzüge, ${st.regions} Flächen – lesbar${inside ? '' : ', ragt aber über die Platine hinaus'}` })
      continue
    }
    const d = coreDiff(exp, got)
    const ok = comparable && d.core < 0.02
    out.push({ file: f.name, role: f.role, ok, coreMm2: d.core, areaMm2: d.union, detail: !comparable ? 'enthält freie Grafik – nicht vollständig prüfbar' : ok ? `stimmt mit dem Layout überein (${f2(d.union)} mm² verglichen)` : `weicht ab: ${f2(d.core)} mm² bei x = ${f2(d.at?.x ?? 0)} / y = ${f2(d.at?.y ?? 0)} mm` })
  }
  return out
}

/** Prüfnetzliste: ein Testsatz je Pad und Via an der richtigen Stelle, jedes verbundene Netz vorhanden, Endsatz 999. */
function checkIpc356(board: Board, f: FabFile): LayerCheck {
  const { records, aliases, end } = readIpc356(f.content)
  const pads = board.footprints.flatMap(fp => fp.pads)
  const want = pads.length + board.vias.length
  const tol = 0.003
  let misplaced = 0
  for (const p of pads) if (!records.some(r => Math.abs(r.x - p.at.x) < tol && Math.abs(r.y - p.at.y) < tol)) misplaced++
  for (const v of board.vias) if (!records.some(r => r.mid && Math.abs(r.x - v.at.x) < tol && Math.abs(r.y - v.at.y) < tol)) misplaced++
  const names = new Set(records.map(r => aliases.get(r.net) ?? r.net))
  const nets = new Set([...pads.map(p => p.net), ...board.vias.map(v => v.net)].filter(n => n > 0 && board.nets[n] && !/^unconnected-/i.test(board.nets[n])).map(n => board.nets[n].normalize('NFKD').replace(/[^!-~]/g, '_')))
  const missingNets = [...nets].filter(n => !names.has(n))
  const ok = end && records.length === want && misplaced === 0 && missingNets.length === 0
  return { file: f.name, role: f.role, ok, coreMm2: 0, areaMm2: 0, detail: ok ? `${records.length} Testpunkte (${pads.length} Pads, ${board.vias.length} Vias), ${nets.size} Netze` : `${records.length} von ${want} Testpunkten, ${misplaced} falsch platziert, ${missingNets.length} Netze fehlen${end ? '' : ', Endsatz 999 fehlt'}` }
}

/** Jobdatei: gültiges JSON, jede Gerber- und Bohrdatei mit ihrer Dateifunktion aufgeführt. */
function checkGbrJob(files: FabFile[], f: FabFile): LayerCheck {
  let job: { FilesAttributes?: { Path: string; FileFunction: string }[] } | null = null
  try { job = JSON.parse(f.content) } catch { job = null }
  if (!job) return { file: f.name, role: f.role, ok: false, coreMm2: 0, areaMm2: 0, detail: 'kein gültiges JSON' }
  const listed = job.FilesAttributes ?? []
  const missing = files.filter(x => { const a = fileAttributes(x.content); return a && !listed.some(l => l.Path === x.name && l.FileFunction === a.fileFunction) })
  const ok = missing.length === 0 && listed.length > 0
  return { file: f.name, role: f.role, ok, coreMm2: 0, areaMm2: 0, detail: ok ? `${listed.length} Dateien mit Funktion und Polarität beschrieben` : `${missing.length} Dateien fehlen in der Jobdatei, z. B. ${missing[0]?.name ?? '–'}` }
}
