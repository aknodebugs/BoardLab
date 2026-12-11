// Offline-Abgleich gegen die KiCad-Bibliothek: Zu einem Bauteil ohne 3D-Modell die KiCad-Bauform mit denselben Pads
// suchen und deren 3D-Modell übernehmen – unabhängig vom Namen (EasyEDA „C0603" ↔ KiCad „C_0603_1608Metric").
// Läuft im Hauptprozess (liest den Bibliotheksordner). Die Pads gelesener Bauformen werden in
// <Bibliothek>/online/padsig.json gemerkt, damit der nächste Abgleich nicht wieder Tausende Dateien liest.
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Footprint, ModelRef, Pad } from '../core/model'
import { fpFromRow, fpPath, kicadModelRel, KICAD_3D_DIR, parseKicadFootprint, type FpEntry, type FpRow, type LibIndexFile } from '../core/library/kicadLib'
import { fitPads } from '../core/library/padFit'
import { dimsAgree, dimsConflict, mountDir, nameScore, padSizeDiff, refCategory, transferModel } from '../core/library/modelChain'

/** Eingabe je Bauteil: Bezeichner, Name der eigenen Bauform und die Pads (lokal, mm, y nach unten) */
export interface MatchItem { key: string; ref: string; lib: string; pads: { num: string; type: Pad['type']; x: number; y: number; w: number; h: number }[] }
export interface MatchHit { id: string; model: ModelRef; worst: number; exactShare: number }

type Sig = { pads: [string, Pad['type'], number, number, number, number][]; model: ModelRef | null }
interface State { dir: string; entries: FpEntry[]; sig: Record<string, Sig>; dirty: boolean }
let state: State | null = null

async function load(dir: string): Promise<State> {
  if (state?.dir === dir) return state
  const idx = JSON.parse(await readFile(join(dir, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>
  let sig: Record<string, Sig> = {}
  try { sig = JSON.parse(await readFile(join(dir, 'online', 'padsig-v3.json'), 'utf8')) as Record<string, Sig> } catch { /* noch keiner */ }
  state = { dir, entries: idx.items.map(fpFromRow).filter(e => e.has3d && e.model), sig, dirty: false }
  return state
}

const toPads = (s: Sig['pads']): Pad[] => s.map(([num, type, x, y, w, h]) => ({ num, type, shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: [], net: 0 }) as Pad)

async function sigOf(st: State, e: FpEntry): Promise<Sig | null> {
  const id = `${e.lib}:${e.name}`
  if (st.sig[id]) return st.sig[id]
  try {
    const f: Footprint = parseKicadFootprint(await readFile(join(st.dir, fpPath(e.lib, e.name)), 'utf8'), e.lib).footprint
    const m = f.models[0]
    // nur Kupfer-Pads (reine Pastenöffnungen fallen weg); mehrteilige Pads gleicher Nummer (geteilte Massefläche) zu einem
    const cu = f.pads.filter(p => p.type !== 'smd' || p.layers.some(l => l.endsWith('.Cu') || l === '*.Cu'))
    const byNum = new Map<string, Pad[]>(), pads: Sig['pads'] = []
    for (const p of cu) { if (!p.num) { pads.push([p.num, p.type, +p.local.x.toFixed(4), +p.local.y.toFixed(4), +p.size.x.toFixed(4), +p.size.y.toFixed(4)]); continue } const l = byNum.get(p.num) ?? []; l.push(p); byNum.set(p.num, l) }
    // nur Teile, die sich berühren (geteilte Kühlfläche); getrennte Pads gleicher Nummer (SOT-223: Pin 2 und Fahne) bleiben einzeln
    const box = (p: Pad) => ({ x0: p.local.x - p.size.x / 2, x1: p.local.x + p.size.x / 2, y0: p.local.y - p.size.y / 2, y1: p.local.y + p.size.y / 2 })
    const touch = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x0 <= b.x1 + 0.3 && b.x0 <= a.x1 + 0.3 && a.y0 <= b.y1 + 0.3 && b.y0 <= a.y1 + 0.3
    for (const [num, ps] of byNum) {
      const groups: ReturnType<typeof box>[] = []
      for (const b of ps.map(box)) {
        let g = b
        for (let i = groups.length - 1; i >= 0; i--) if (touch(groups[i], g)) { const o = groups.splice(i, 1)[0]; g = { x0: Math.min(o.x0, g.x0), x1: Math.max(o.x1, g.x1), y0: Math.min(o.y0, g.y0), y1: Math.max(o.y1, g.y1) } }
        groups.push(g)
      }
      for (const g of groups) pads.push([num, ps[0].type, +((g.x0 + g.x1) / 2).toFixed(4), +((g.y0 + g.y1) / 2).toFixed(4), +(g.x1 - g.x0).toFixed(4), +(g.y1 - g.y0).toFixed(4)])
    }
    const s: Sig = { pads, model: m ? { path: m.path, offset: m.offset, scale: m.scale, rotate: m.rotate } : null }
    st.sig[id] = s; st.dirty = true
    return s
  } catch { return null }
}

// nur Modelle, deren Datei auch daliegt (nicht jede KiCad-Bauform hat ihr Modell im Paket)
const modelSeen = new Map<string, boolean>()
function hasModel(dir: string, path: string): boolean {
  const rel = kicadModelRel(path)
  if (!rel) return false
  const f = join(dir, KICAD_3D_DIR, rel + '.step')
  let v = modelSeen.get(f)
  if (v === undefined) { v = existsSync(f); modelSeen.set(f, v) }
  return v
}

/** Beste KiCad-Bauform mit 3D-Modell je Bauteil (oder null, wenn keine die Passprüfung besteht). */
export async function matchKicad(dir: string, items: MatchItem[]): Promise<Record<string, MatchHit | null>> {
  const st = await load(dir)
  const out: Record<string, MatchHit | null> = {}
  for (const it of items) {
    const own = toPads(it.pads.map(p => [p.num, p.type, p.x, p.y, p.w, p.h]))
    const n = own.filter(p => p.type !== 'np_thru').length
    if (!n) { out[it.key] = null; continue }
    // Kandidaten: gleiche Padzahl (Befestigungslöcher dürfen dazukommen), passende Bibliothek zuerst
    const cat = refCategory(it.ref)
    const cands = st.entries.filter(e => e.pads >= n && e.pads <= n + 4)
    // bekannte Bauteilart (R, C, LED, J …): nur in den passenden Bibliotheken – ein LED-Modell aus der Widerstandsbibliothek
    // wäre schlimmer als ein erzeugter Körper
    const order = cat ? [cands.filter(e => cat.test(e.lib))] : [cands]
    let best: (MatchHit & { score: number; size: number }) | null = null
    for (const group of order) {
      for (const e of group) {
        if (dimsConflict(it.lib, e.name)) continue
        const s = await sigOf(st, e)
        if (!s?.model || !s.pads.length || !hasModel(dir, s.model.path)) continue
        const lib = toPads(s.pads), fit = fitPads(own, lib)
        if (!fit) continue
        const ns = nameScore(it.lib, e.name)
        // ein einzelnes Pad beweist über die Lage nichts: dann muss auch der Name deutlich passen (zwei Maße, oder Familie und Maß)
        if (n === 1 && ns < 4) continue
        // gleiche Maße im Namen zählen; ohne Angabe zur Einbaulage ist „stehend" der übliche Fall
        const score = ns + fit.exactShare * 4 - fit.worst * 2 + (dimsAgree(it.lib, e.name) ? 3 : 0) + (!mountDir(it.lib) && mountDir(e.name) === 'v' ? 0.5 : 0), size = padSizeDiff(own, lib, fit.rot)
        if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && size < best.size)) best = { id: `${e.lib}:${e.name}`, model: transferModel(s.model, fit), worst: fit.worst, exactShare: fit.exactShare, score, size }
      }
      if (best) break // in der passenden Bibliothek gefunden: fremde Bibliotheken nicht mehr ansehen
    }
    out[it.key] = best ? { id: best.id, model: best.model, worst: best.worst, exactShare: best.exactShare } : null
  }
  if (st.dirty) {
    st.dirty = false
    const f = join(dir, 'online', 'padsig-v3.json')
    await mkdir(dirname(f), { recursive: true }); await writeFile(f, JSON.stringify(st.sig))
  }
  return out
}
