// Beispielplatinen packen: npx tsx tools/demos.ts <Ordner mit <kennung>.boardlab>. Legt sie nach src/renderer/public/demos und zeigt die
// Eckdaten für src/core/demos.ts. Die Vorschaubilder macht tools/demo-shots.cjs in der Anwendung.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { loadProject, saveProject } from '../src/core/edit/project'
import { DEMOS, demoFile } from '../src/core/demos'
import { allLabels, hideLabels, labelBox, labelLayer, labelLocked, moveLabels, type Label } from '../src/core/edit/labels'
import { tidySilk } from '../src/core/edit/silkTidy'
import type { Board, Vec2 } from '../src/core/model'

const from = process.argv[2], to = join('src', 'renderer', 'public', 'demos'), de = (n: number) => String(Math.round(n * 2) / 2).replace('.', ',')
if (!from) { console.log('Ordner angeben'); process.exit(1) }
interface Rect { minX: number; minY: number; maxX: number; maxY: number }
const hit = (a: Rect, b: Rect, g: number) => { const w = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX) + g, h = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY) + g; return w > 0 && h > 0 ? w * h : 0 }
const around = (ps: Vec2[], g = 0): Rect => ({ minX: Math.min(...ps.map(p => p.x)) - g, minY: Math.min(...ps.map(p => p.y)) - g, maxX: Math.max(...ps.map(p => p.x)) + g, maxY: Math.max(...ps.map(p => p.y)) + g })
/** Bezeichner freistellen: Liegt einer auf einem Pad, einem Bauteil oder einem anderen Text, kommt er an die nächste freie Stelle daneben; gibt es keine, wird er ausgeblendet */
function tidyRefs(b: Board): { board: Board; moved: number; hidden: number } {
  let moved = 0, hidden = 0
  const parts = b.footprints.filter(f => f.pads.length).map(f => ({ side: f.side, r: around(f.pads.flatMap(p => { const r = Math.max(p.size.x, p.size.y) / 2; return Math.abs(p.size.x - p.size.y) < .01 || p.type !== 'smd' ? [{ x: p.at.x - r, y: p.at.y - r }, { x: p.at.x + r, y: p.at.y + r }] : [{ x: p.at.x - r * (p.rot % 180 ? p.size.y / Math.max(p.size.x, p.size.y) : p.size.x / Math.max(p.size.x, p.size.y)), y: p.at.y - r * (p.rot % 180 ? p.size.x / Math.max(p.size.x, p.size.y) : p.size.y / Math.max(p.size.x, p.size.y)) }, { x: p.at.x + r * (p.rot % 180 ? p.size.y / Math.max(p.size.x, p.size.y) : p.size.x / Math.max(p.size.x, p.size.y)), y: p.at.y + r * (p.rot % 180 ? p.size.x / Math.max(p.size.x, p.size.y) : p.size.y / Math.max(p.size.x, p.size.y)) }] })) }))
  const silk = (l: Label) => /SilkS/.test(labelLayer(b, l) ?? ''), list = allLabels(b).filter(silk)
  const bad = (l: Label, box: Rect) => {
    const layer = labelLayer(b, l)!, side = layer.startsWith('B') ? 'bottom' : 'top'
    let n = parts.reduce((s, p) => s + (p.side === side ? hit(box, p.r, .25) : 0), 0)
    for (const o of list) if (o !== l && labelLayer(b, o) === layer) { const q = labelBox(b, o); if (q) n += hit(box, q as Rect, .4) * 3 }
    const e = b.bbox; if (box.minX < e.minX + .3 || box.minY < e.minY + .3 || box.maxX > e.maxX - .3 || box.maxY > e.maxY - .3) n += 5
    return n
  }
  for (const l of list) {
    if (l.k !== 'ref' || labelLocked(b, l)) continue
    const box = labelBox(b, l) as Rect | null; if (!box) continue
    const now = bad(l, box); if (now < .02) continue
    let best: { d: Vec2; n: number; way: number } | null = null
    for (let x = -14; x <= 14; x++) for (let y = -14; y <= 14; y++) { const d = { x: x / 4, y: y / 4 }, way = Math.hypot(d.x, d.y); if (way > 3.5) continue; const n = bad(l, { minX: box.minX + d.x, minY: box.minY + d.y, maxX: box.maxX + d.x, maxY: box.maxY + d.y }); if (n < .02 && (!best || way < best.way)) best = { d, n, way } }
    if (best) { b = moveLabels(b, [l], best.d); moved++ } else { b = hideLabels(b, [l], true); hidden++ }
  }
  return { board: b, moved, hidden }
}
mkdirSync(to, { recursive: true })
for (const d of DEMOS) {
  const f = join(from, d.id + '.boardlab'); if (!existsSync(f)) { console.log(d.id, 'nicht im Ordner'); continue }
  const silk = tidySilk(loadProject(readFileSync(f, 'utf8'))), t = tidyRefs(silk.board), b = t.board; b.name = d.name; b.warnings = []
  // Manche Symbole nennen den gemeinsamen Emitter eines ULN2003 „E" statt „GND" wie im Datenblatt
  for (const def of Object.values(b.schematic?.defs ?? {})) if (/ULN2003/i.test(JSON.stringify(def).slice(0, 4000))) for (const p of def.pins ?? []) if (p.num === '8' && p.name === 'E') p.name = 'GND'
  // Gefüllte Flächen auf 0,1 µm: spart ein Drittel der Datei
  for (const z of b.zones) for (const l of [...z.polys, ...(z.holes ?? []).flat()]) for (const q of l as { x: number; y: number }[]) { q.x = +q.x.toFixed(4); q.y = +q.y.toFixed(4) }
  const zip = gzipSync(saveProject(b), { level: 9 }); writeFileSync(join(to, demoFile(d.id)), zip)
  console.log(d.id, `${de(b.bbox.maxX - b.bbox.minX)} × ${de(b.bbox.maxY - b.bbox.minY)} mm`, b.copperLayers.length, 'Lagen', b.footprints.filter(x => x.ref).length, 'Bauteile', zip.length >> 10, 'kB,', t.moved, 'Bezeichner verschoben,', t.hidden, 'ausgeblendet,', silk.cut.length, 'Zeichnungen gekürzt')
}
