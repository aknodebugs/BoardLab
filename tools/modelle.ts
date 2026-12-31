// Misst je Platine, welche Bauteile ein echtes 3D-Modell haben, woher es kommt und ob es richtig sitzt – so, wie die 3D-Ansicht es zeigt.
//   npx tsx tools/modelle.ts [--offline] [--alt] <Platine oder Ordner> …
// Verglichen wird mit der Angabe der Quelldatei (EasyEDA Pro nennt Maße, Drehung und Versatz jedes Modells). --offline fragt nur die
// Bibliothek auf diesem Rechner, --alt lässt die Prüfung Modell gegen Bauteil weg (Vergleich mit früher).
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { drawnParts } from '../src/core/drawnParts'
import { importBoard } from '../src/core/importBoard'
import { modelJudge } from '../src/core/library/modelCheck'
import { unpackModel } from '../src/core/library/modelData'
import { specOf } from '../src/core/library/modelSpec'
import { kicadModelFile, measurePart, planModels, type Box3, type ModelSpot } from '../src/core/library/partModels'
import type { Board, Footprint } from '../src/core/model'
import { foundModel } from '../src/core/modelBody'
import { handleExt } from '../src/net/ext'
import { applyAuto, findModels, rejectWrong, wantsModel, type AutoModel } from '../src/renderer/src/modelAuto'

const args = process.argv.slice(2), offline = args.includes('--offline'), old = args.includes('--alt')
const LIB = process.env.BOARDLAB_LIB ?? join(import.meta.dirname, '..', '..', 'BoardLab-Bibliothek'), own = mkdtempSync(join(tmpdir(), 'boardlab-modelle-')), ctx = { libDir: LIB, settingsFile: join(own, 'einstellungen.json') }
process.on('exit', () => rmSync(own, { recursive: true, force: true }))
const web = globalThis.fetch
globalThis.fetch = (async (u: string | URL | Request, i?: RequestInit) => {
  const s = String(u instanceof Request ? u.url : u)
  if (!s.startsWith('/ext/')) return web(u, i)
  if (offline && !s.startsWith('/ext/kicadmatch')) return new Response(JSON.stringify({ error: 'Online-Abfragen sind ausgeschaltet' }), { status: 503 })
  const r = await handleExt(i?.method ?? 'GET', s.slice(4), String(i?.body ?? ''), ctx)
  return new Response(r.body as BodyInit, { status: r.status, headers: { 'Content-Type': r.type } })
}) as typeof fetch

interface Occt { ReadStepFile(b: Uint8Array, o: object): { meshes: { attributes: { position: { array: number[] } } }[] } }
const occt = await (createRequire(import.meta.url)('occt-import-js') as () => Promise<Occt>)()
const meshes = new Map<string, Float32Array[] | false>()
async function load(board: Board, s: ModelSpot): Promise<void> {
  if (meshes.has(s.key)) return
  let data: Uint8Array | undefined, out: Float32Array[] | false = false
  try {
    if (s.at === 'board') data = board.stepData?.[s.id]
    else if (s.at === 'kicad') data = readFileSync(join(LIB, kicadModelFile(s.rel)))
    else if (s.at === 'easyeda') { const r = await fetch('/ext/model?uuid=' + s.uuid); if (r.ok) data = new Uint8Array(await r.arrayBuffer()) }
    if (data) { const l = occt.ReadStepFile(unpackModel(data), { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.01, angularDeflection: 0.8 }).meshes.map(m => Float32Array.from(m.attributes.position.array)); if (l.length) out = placed(l, s.scale, s.norm) }
  } catch { /* fehlt hier oder ist unlesbar */ }
  meshes.set(s.key, out)
}
/** Skalierung und EasyEDA-Drehung wie im STEP-Leser der Anwendung (stepWorker.ts) */
function placed(l: Float32Array[], scale?: number[], norm?: number[]): Float32Array[] {
  if (scale) for (const m of l) for (let i = 0; i < m.length; i++) m[i] *= scale[i % 3]
  if (!norm) return l
  const [a, b, c] = norm.map(d => d * Math.PI / 180), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c)
  const R = [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]
  for (const v of l) for (let i = 0; i < v.length; i += 3) { const [x, y, z] = [v[i], v[i + 1], v[i + 2]]; for (let k = 0; k < 3; k++) { const q = v[i + k] = R[k * 3] * x + R[k * 3 + 1] * y + R[k * 3 + 2] * z; lo[k] = Math.min(lo[k], q); hi[k] = Math.max(hi[k], q) } }
  const o = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]]
  for (const v of l) for (let i = 0; i < v.length; i++) v[i] -= o[i % 3]
  return l
}

async function measure(file: string): Promise<string> {
  let board = importBoard(basename(file), new Uint8Array(readFileSync(file)))
  const have = (k: string) => meshes.has(k) ? meshes.get(k) !== false : undefined, points = (k: string) => meshes.get(k) || undefined, judge = old ? undefined : modelJudge(points), known = new Map<string, AutoModel>()
  const plan = async () => { for (;;) { const p = planModels(board, have, undefined, judge); if (!p.want.size) return p; for (const s of p.want.values()) await load(board, s) } }
  let p = await plan(); const refused = new Map<string, string[]>()
  for (let i = 0; i < 4; i++) {
    const bare = new Set<Footprint>(p.parts.filter(x => !x.use.length).map(x => x.f))
    await findModels([...bare].filter(f => wantsModel(f)), known, { onResult: m => { for (const [k, v] of m) known.set(k, v) } })
    board = applyAuto(board, known, f => bare.has(f)); p = await plan()
    for (const x of p.parts) for (const w of x.wrong ?? []) { const k = `${x.f.lib.split(':').pop()}: ${w.m.name} – ${w.why}`; refused.set(k, [...new Set([...refused.get(k) ?? [], x.f.ref])]) }
    if (old || !rejectWrong(p, known)) break
  }
  const parts = p.parts.filter(x => !x.f.dnp && (x.use.length || wantsModel(x.f))), from: Record<string, number> = {}, cache = new Map<string, Box3 | undefined>(), off: string[] = []
  let checked = 0
  for (const x of parts) {
    const src = !x.use.length ? 'Ersatz' : x.from === 'auto' ? foundModel(x.f)?.src ?? 'auto' : x.from ?? 'Datei'; from[src] = (from[src] ?? 0) + 1
    const s = specOf(x.f), b = x.use.length ? measurePart(x, points, cache) : undefined
    if (!s || !b) continue
    checked++
    const d = Math.max(...(['minX', 'maxX', 'minY', 'maxY'] as const).map(k => Math.abs(s[k] - b[k])))
    if (d > 0.5) off.push(`${x.f.ref} ${d.toFixed(1)} mm`)
  }
  const real = parts.length - (from.Ersatz ?? 0), n = drawnParts(board).length
  return [`${basename(file)}: ${real} von ${parts.length} mit echtem Modell (${Object.entries(from).map(([k, v]) => `${k} ${v}`).join(', ')})${n ? `, ${n} nur aufgedruckt` : ''}${checked ? `; Hülle über 0,5 mm neben der Angabe der Datei: ${off.length} von ${checked}` : ''}`,
    ...(off.length ? ['  daneben: ' + off.slice(0, 12).join(', ')] : []), ...[...refused].map(([k, v]) => `  abgelehnt: ${v.slice(0, 5).join(', ')}${v.length > 5 ? ` … (${v.length})` : ''} ${k}`)].join('\n')
}

// Verknüpfungen können im Kreis führen: jeden Ordner nur einmal
const seen = new Set<string>(), once = (p: string) => { const k = realpathSync(p); return !seen.has(k) && !!seen.add(k) }
const files = (p: string): string[] => statSync(p).isDirectory() ? once(p) ? readdirSync(p).flatMap(x => { try { return files(join(p, x)) } catch { return [] } }) : [] : /\.(kicad_pcb|epcb2?|epro2?|eprj2|pcbdoc|brd)$/i.test(p) ? [p] : []
for (const f of args.filter(a => !a.startsWith('--')).flatMap(files)) try { console.log(await measure(f)) } catch (e) { console.log(`${basename(f)}: nicht lesbar (${(e as Error).message})`) }
