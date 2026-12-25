// Verlegt die Demo-Platine mit den Werkzeugen der App und schreibt das Ergebnis nach src/core/demoRoutes.ts.
//
// Ablauf wie von Hand in BoardLab: Leistungsnetze breit zuerst, dann Masse-Pads an die Massefläche anbinden,
// dann die Signale („Netz fertig verlegen"), zuletzt Masse-Reste und Fläche füllen. Bleibt etwas offen, wird die
// Reihenfolge umgestellt und neu verlegt. Geschrieben wird nur ein Ergebnis ohne Fehler in der Regelprüfung.
//
// Aufruf:  npx tsx tools/build-demo.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { routeAll } from '../src/core/edit/routeAll'
import { rulesOf } from '../src/core/rules'
import type { Vec2 } from '../src/core/model'

const OUT = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'core', 'demoRoutes.ts')
const file = importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb(true)))
// 0,15 mm Abstand gelten hier fest, ohne Rückfall auf die Fertigungsgrenze
const b0 = { ...file, rules: { ...rulesOf(file), clearance: 0.15, clearanceStd: undefined } }
const VIA = { d: 0.6, drill: 0.3 }
const WIDTH: Record<string, number> = { MOTA: 2.0, MOTB: 2.0, '+12V': 1.8, SENSE: 1.2, '+3V3': 0.4, GATE_A: 0.4, GATE_B: 0.4, VBUS: 0.5, GND: 0.4 }
// beste von rund 200 ausprobierten Reihenfolgen: zerschneidet die Massefläche am wenigsten (193 mm Bahn unten, 69 Vias)
const ORDER = ['USB_DP', '#fan', 'MOTB~', 'SENSE~', 'XI', 'CC1', 'LED2', 'GATE_B', 'PWM_B', 'USB_DM', 'PWM_A', 'GATE_A', 'BOOT0', 'NRST', 'XO', 'CC2', 'SWCLK', 'VBUS', '+3V3', 'LA2', 'SWDIO', 'LA1', 'BTN', '+12V~', 'MOTA~', 'LED1']
const res = routeAll({ ...b0, tracks: [], vias: [] }, { width: n => WIDTH[b0.nets[n]] ?? 0.25, via: VIA, passes: 40, order: ORDER, onPass: (p, open) => console.log(`Durchgang ${p}: ${open} offen`) })
const b = res.board
if (res.open) throw new Error(`${res.open} Verbindungen offen – nichts geschrieben`)

const errors = runDrc(b).violations.filter(v => v.severity === 'error')
if (errors.length) { for (const v of errors) console.error('  ' + v.text); throw new Error(`${errors.length} Fehler – nichts geschrieben`) }
console.log('Reihenfolge:', res.order.join(' '))

// KiCad speichert Füllungen ohne Löcher: jedes Loch über einen Schlitz mit dem Rand verbinden
function fracture(outer: Vec2[], holes: Vec2[][]): Vec2[] {
  let poly = outer.slice()
  const hs = holes.filter(h => h.length >= 3).map(h => ({ h, mx: Math.max(...h.map(p => p.x)) })).sort((a, c) => c.mx - a.mx)
  for (const { h } of hs) {
    const k = h.reduce((bi, p, i) => p.x > h[bi].x ? i : bi, 0), p = h[k]
    let hit = -1, hx = Infinity
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], c = poly[(i + 1) % poly.length]
      if ((a.y <= p.y) === (c.y <= p.y)) continue
      const x = a.x + (p.y - a.y) / (c.y - a.y) * (c.x - a.x)
      if (x >= p.x && x < hx) { hx = x; hit = i }
    }
    if (hit < 0) continue
    const X = { x: hx, y: p.y }, loop = [...h.slice(k), ...h.slice(0, k), p]
    poly = [...poly.slice(0, hit + 1), X, ...loop, X, ...poly.slice(hit + 1)]
  }
  return poly
}
const r4 = (v: number) => Math.round(v * 1e4) / 1e4
const tracks = b.tracks.map(t => [r4(t.a.x), r4(t.a.y), r4(t.b.x), r4(t.b.y), t.w, b.nets[t.net], t.layer])
const vias = b.vias.map(v => [r4(v.at.x), r4(v.at.y), v.d, v.drill, b.nets[v.net]])
const fills = b.zones.filter(z => z.filled && z.pour !== undefined).map(z => ({ net: b.nets[z.net], layer: z.layer, polys: z.polys.map((p, i) => fracture(p, z.holes?.[i] ?? []).flatMap(q => [r4(q.x), r4(q.y)])) }))
const text = `// Erzeugt von tools/build-demo.ts – nicht von Hand ändern.
export interface DemoRoutes {
  tracks: [number, number, number, number, number, string, string][]
  vias: [number, number, number, number, string][]
  fills: { net: string; layer: string; polys: number[][] }[]
}
export const DEMO_ROUTES: DemoRoutes = {
  tracks: [
${tracks.map(t => '    ' + JSON.stringify(t)).join(',\n')}
  ],
  vias: [
${vias.map(v => '    ' + JSON.stringify(v)).join(',\n')}
  ],
  fills: [
${fills.map(z => `    { net: ${JSON.stringify(z.net)}, layer: ${JSON.stringify(z.layer)}, polys: [\n${z.polys.map(p => '      ' + JSON.stringify(p)).join(',\n')}\n    ] }`).join(',\n')}
  ]
}
`
writeFileSync(OUT, text)
console.log(`${tracks.length} Leiterbahnstücke, ${vias.length} Vias, ${fills.reduce((s, z) => s + z.polys.length, 0)} Füllflächen → ${OUT}`)
