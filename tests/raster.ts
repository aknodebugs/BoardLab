// Füllen von Flächen im Rasterbild: gleich wie die einfache Rechnung „jede Zeile gegen jede Kante“, auch bei Ecken genau auf der Zeilenmitte.
//   npx tsx tests/raster.ts
import { Raster } from '../src/core/raster'
import type { Vec2 } from '../src/core/model'

/** Gerade-Ungerade-Regel für einen Bildpunkt: Zahl der Kanten, die links von ihm auf seiner Höhe liegen */
function simple(r: Raster, rings: Vec2[][]): Uint8Array {
  const out = new Uint8Array(r.w * r.h)
  for (let y = 0; y < r.h; y++) {
    const sy = y + 0.5, xs = rings.filter(q => q.length > 2).flatMap(q => q.flatMap((a, i) => { const b = q[(i + q.length - 1) % q.length], ay = (a.y - r.oy) * r.ppm, by = (b.y - r.oy) * r.ppm, ax = (a.x - r.ox) * r.ppm, bx = (b.x - r.ox) * r.ppm; return ay > sy !== by > sy ? [ax + (sy - ay) * (bx - ax) / (by - ay)] : [] })).sort((a, b) => a - b)
    for (let x = 0; x < r.w; x++) for (let k = 0; k + 1 < xs.length; k += 2) if (x + 0.5 >= xs[k] && x + 0.5 <= xs[k + 1]) out[y * r.w + x] = 1
  }
  return out
}
let seed = 1, bad = 0, set = 0
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
for (let k = 0; k < 1500; k++) {
  const grid = k % 4 === 0, r = new Raster(50, 40, -1, 2, grid ? 1 : 2.7), rings = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => Array.from({ length: 2 + Math.floor(rnd() * 11) }, () => grid ? { x: Math.round(rnd() * 100) / 2 - 5, y: Math.round(rnd() * 90) / 2 } : { x: rnd() * 40 - 10, y: rnd() * 30 - 5 }))
  r.fillRings(rings)
  const want = simple(r, rings)
  if (r.data.some((v, i) => v !== want[i])) bad++
  set += want.reduce((s, v) => s + v, 0)
}
console.log(bad || !set ? `  FEHLER  ${bad} von 1500 Flächen weichen ab` : `  ok  1500 Flächen punktgleich (${set} Bildpunkte)`)
{ const r = new Raster(20, 20, 0, 0, 1); r.fillRings([[{ x: 2, y: -1e9 }, { x: 5, y: -1e9 }, { x: 5, y: 1e9 }, { x: 2, y: 1e9 }], [{ x: NaN, y: 0 }, { x: 1, y: NaN }, { x: 2, y: 3 }]]); if (!r.data[2]) bad++; console.log(r.data[2] ? '  ok  riesige und unlesbare Koordinaten' : '  FEHLER  riesige Koordinaten') }
process.exit(bad || !set ? 1 : 0)
