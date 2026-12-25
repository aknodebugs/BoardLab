// Offline-Abgleich gegen die KiCad-Bibliothek: Zu einem Bauteil ohne 3D-Modell die KiCad-Bauform mit denselben Pads
// suchen und deren 3D-Modell übernehmen – unabhängig vom Namen (EasyEDA „C0603" ↔ KiCad „C_0603_1608Metric").
// Gleiche Pads allein beweisen wenig (0603 haben Widerstand, Kondensator und Leuchtdiode): Art und Körpermaße beider Bauformen
// müssen ebenfalls zusammenpassen. Lieber ein gezeichneter Körper als ein falsches Modell.
// Läuft im Hauptprozess (liest den Bibliotheksordner). Was gelesene Bauformen hergeben, steht danach in
// <Bibliothek>/online/padsig-v4.json, damit der nächste Abgleich nicht wieder Tausende Dateien liest. Die Datei gilt nur für
// die Programmversion, die sie geschrieben hat: Mit ihr ändert sich, was die Gehäuseerkennung (packages.ts) daraus liest.
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { version } from '../../package.json'
import type { ModelRef, Pad } from '../core/model'
import { fpFromRow, fpPath, kicadModelRel, KICAD_3D_DIR, parseKicadFootprint, refPrefixFor, type FpEntry, type FpRow, type LibIndexFile } from '../core/library/kicadLib'
import { contactPads, FIT, fitPads } from '../core/library/padFit'
import { bodyDims, bodyFits, bodyGap, dimsAgree, dimsConflict, heightGap, kindLibrary, looksAlike, mountDir, nameScore, plainName, poleNumbers, refCategory, sameFamily, sameKind, samePart, shapeOf, transferModel, turnable, type Shape3 } from '../core/library/modelChain'
import { classify } from '../core/packages'
import { asTallAsWide, visibleModels } from '../core/modelBody'

/** Eingabe je Bauteil: Bezeichner, Name der eigenen Bauform, die Pads (Draufsicht, mm, y nach unten), die erkannte Bauform und
 *  Dateinamen der 3D-Modelle, die es hier nicht gibt – sie nennen das Gehäuse oft genauer als die Bauform („b6b-ph-kl") */
export interface MatchItem { key: string; ref: string; lib: string; names?: string[]; pads: { num: string; type: Pad['type']; x: number; y: number; w: number; h: number }[]; body?: Shape3 }
export interface MatchHit { id: string; model: ModelRef; worst: number; exactShare: number }

/** Bauform der Bibliothek: zusammengefasste Pads, erstes sichtbares Modell und erkannte Form (Körper in Draufsicht) */
type Sig = { pads: [string, Pad['type'], number, number, number, number][]; model: ModelRef | null; body?: Shape3 }
interface State { dir: string; entries: FpEntry[]; sig: Record<string, Sig | undefined>; dirty: boolean }
let state: State | null = null
const CACHE = 'padsig-v4.json'

async function load(dir: string): Promise<State> {
  if (state?.dir === dir) return state
  const idx = JSON.parse(await readFile(join(dir, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>
  let sig: State['sig'] = {}
  try { const c = JSON.parse(await readFile(join(dir, 'online', CACHE), 'utf8')) as { version?: string; sig?: State['sig'] }; if (c.version === version && c.sig) sig = c.sig } catch { /* noch keiner */ }
  state = { dir, entries: idx.items.map(fpFromRow).filter(e => e.has3d && e.model), sig, dirty: false }
  return state
}

// die Lage wird nicht verglichen; ganz ohne Kupferlage zählte ein Pad aber nicht als Anschluss (isPin)
const toPads = (s: Sig['pads']): Pad[] => s.map(([num, type, x, y, w, h]) => ({ num, type, shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu'], net: 0 }) as Pad)
const r4 = (v: number) => +v.toFixed(4)
/** Wie weit reichen die zwei Pads eines SMD-Zweipolers von außen bis außen? */
const across = (l: Pad[]): number | undefined => {
  if (l.length !== 2 || l.some(p => p.type !== 'smd')) return undefined
  const [a, b] = l, k = Math.abs(a.local.x - b.local.x) >= Math.abs(a.local.y - b.local.y) ? 'x' : 'y'
  return Math.abs(a.local[k] - b.local[k]) + (a.size[k] + b.size[k]) / 2
}

async function sigOf(st: State, e: FpEntry): Promise<Sig | null> {
  const id = `${e.lib}:${e.name}`
  if (st.sig[id]) return st.sig[id]!
  try {
    const f = parseKicadFootprint(await readFile(join(st.dir, fpPath(e.lib, e.name)), 'utf8'), e.lib).footprint
    const m = visibleModels(f)[0], k = classify({ ...f, ref: refPrefixFor(e.lib) + '1' })
    const s: Sig = {
      pads: contactPads(f.pads).map(p => [p.num, p.type, r4(p.local.x), r4(p.local.y), r4(p.size.x), r4(p.size.y)]),
      model: m ? { path: m.path, offset: m.offset, scale: m.scale, rotate: m.rotate } : null,
      body: shapeOf(k)
    }
    st.sig[id] = s; st.dirty = true
    return s
  } catch { return null }
}
/** Bibliotheksdateien zu mehreren gleichzeitig lesen: auf einem Netzlaufwerk vier- bis fünfmal so schnell wie nacheinander */
async function readAll(st: State, list: FpEntry[]): Promise<void> {
  const todo = list.filter(e => !st.sig[`${e.lib}:${e.name}`])
  let k = 0
  await Promise.all(Array.from({ length: Math.min(8, todo.length) }, async () => { while (k < todo.length) await sigOf(st, todo[k++]) }))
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
    const own = poleNumbers(it.body, contactPads(toPads(it.pads.map(p => [p.num, p.type, p.x, p.y, p.w, p.h])))), n = own.length
    if (!n) { out[it.key] = null; continue }
    // bekannte Bauteilart (R, C, LED, Stecker …): nur in den passenden Bibliotheken – ein LED-Modell aus der
    // Widerstandsbibliothek wäre schlimmer als ein gezeichneter Körper
    // Bedrahtete Zweipoler sehen als Widerstand, Drossel und Diode gleich aus – dort sagt der Bezeichner mehr.
    const byRef = refCategory(it.ref), byKind = it.body && kindLibrary(it.body), leaded = it.body?.kind === 'axial' || it.body?.kind === 'radial'
    const cat = leaded ? byRef : byKind ?? byRef, names = [it.lib, ...(it.names ?? [])], mine = new Set(names.map(plainName))
    if (leaded && !cat) { out[it.key] = null; continue }
    // Maße im Namen der Bauform sind so gut wie ein gezeichneter Umriss
    const body = it.body && it.body.from === 'est' && bodyDims(it.lib) ? { ...it.body, from: 'name' as const } : it.body
    // Der Index zählt verschiedene Padnummern; Pads ohne oder mit gleicher Nummer fehlen dort – genau entscheidet erst sigOf
    const least = n - Math.max(6, Math.ceil(n * 0.2))
    const cands = st.entries.filter(e => e.pads <= n + 4 && e.pads >= least && (!cat || cat.test(e.lib)) && !dimsConflict(it.lib, e.name))
    await readAll(st, cands)
    // Bei kleinen Teilen ist ein halber Millimeter schon eine andere Baugröße: Der erlaubte Versatz wächst mit der Ausdehnung
    const xs = own.map(p => p.local.x), ys = own.map(p => p.local.y), reach = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), off = 0.12 + 0.1 * reach
    // … und wie verschieden SMD-Pads sein dürfen: Unter vergossenen Gehäusen sind sie schmaler als unter Chips derselben Größe.
    // Ringe um Bohrungen sagen über den Körper nichts.
    const odd = own.some(p => p.type === 'smd') ? 0.6 + 0.35 * own.reduce((s, p) => s + (p.size.x + p.size.y) / 2, 0) / n : Infinity
    let best: (MatchHit & { score: number; size: number }) | null = null
    for (const e of cands) {
      const s = await sigOf(st, e)
      if (!s?.model || s.pads.length !== n || !hasModel(dir, s.model.path)) continue
      const lib = toPads(s.pads), same = mine.has(plainName(e.name)) || names.some(x => samePart(it.body, x, e.name)), ns = Math.max(...names.map(x => nameScore(x, e.name)))
      // Lötflächen fallen je nach Vorlage länger oder kürzer aus. Steht der Körper fest, genügt darum, dass kein Pad mehr
      // als FIT.max danebenliegt; sonst müssen die meisten genau stimmen.
      const known = same || !!body && !!s.body && sameKind(body, s.body) && (n >= 8 || ns >= 3 || !!body.from && body.from !== 'est')
      const fit = fitPads(own, lib, undefined, true) ?? (known ? fitPads(own, lib, 0, true) : null)
      if (!fit || fit.exactShare < FIT.share && fit.worst > 0.6) continue
      // Andersherum passte es auch: nur bei Teilen, denen man das nicht ansieht
      if (!fit.sure && !turnable(body, s.body)) continue
      // ein einzelnes Pad beweist über die Lage nichts: dann muss auch der Name deutlich passen (zwei Maße, oder Familie und Maß)
      if (n === 1 && !same && ns < 4) continue
      const family = names.some(x => sameFamily(x, e.name))
      // Zweipoler mit nach innen längeren Pads: Außen enden sie an derselben Stelle, und das entscheidet über die Baugröße
      const a = across(own), b = across(lib), toe = a !== undefined && b !== undefined ? Math.abs(a - b) / 2 * 1.6 : Infinity
      if (!same && (Math.min(fit.worst, toe) > off || fit.sizeDiff > odd)) continue
      if (!same && body && s.body && (!sameKind(body, s.body) || !bodyFits(body, s.body, fit.rot, family))) continue
      if (!same && !looksAlike(body, n, Math.max(...names.map(x => nameScore(x, e.name, n))), fit.sizeDiff, fit.worst <= Math.max(0.15, 0.025 * reach))) continue
      // andere Bauart mit gleichen Maßen (Kühlfläche unten statt Beinchen außen): Dann müssen auch die Pads gleich groß sein
      if (!same && ns < 2 && body && s.body && body.kind !== s.body.kind && !!body.from && body.from !== 'est' && !/^chip|^tht$|^generic$/.test(body.kind) && fit.sizeDiff > 0.35) continue
      // Elko-Modelle der Bibliothek sind nur so hoch wie breit: Ist der Becher deutlich höher, stimmt der gezeichnete Körper besser
      if (body?.kind === 'elecTHT' && !body.flat && s.body && asTallAsWide(s.model.path) && Math.abs(body.h - Math.min(s.body.l, s.body.w)) > 0.15 * body.h) continue
      // gleiche Maße im Namen zählen; ohne Angabe zur Einbaulage ist „stehend" der übliche Fall
      const score = ns + (same ? 20 : family ? 3 : 0) + fit.exactShare * 4 - fit.worst * 2 - fit.sizeDiff + (dimsAgree(it.lib, e.name) ? 3 : 0) + (!mountDir(it.lib) && mountDir(e.name) === 'v' ? 0.5 : 0)
        + (body && s.body ? (body.kind === s.body.kind ? 2 + (body.style === s.body.style ? 1 : 0) : 0) - 6 * bodyGap(body, s.body, fit.rot) - 3 * heightGap(body, s.body) : 0), size = fit.sizeDiff
      if (!best || score > best.score + 1e-9 || (Math.abs(score - best.score) < 1e-9 && size < best.size)) best = { id: `${e.lib}:${e.name}`, model: transferModel(s.model, fit), worst: fit.worst, exactShare: fit.exactShare, score, size }
    }
    out[it.key] = best ? { id: best.id, model: best.model, worst: best.worst, exactShare: best.exactShare } : null
  }
  if (st.dirty) {
    st.dirty = false
    const f = join(dir, 'online', CACHE)
    // Merken ist Zugabe: Ein schreibgeschützter Bibliotheksordner darf den Abgleich nicht scheitern lassen
    try { await mkdir(dirname(f), { recursive: true }); await writeFile(f, JSON.stringify({ version, sig: st.sig })) } catch { /* beim nächsten Mal wieder lesen */ }
  }
  return out
}
