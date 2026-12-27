// Arbeiten von Hand im Layout: Zahlenfelder, gemeinsam verlegte Bahnen, Schieben und Drehen mit angeschlossenen Bahnen,
// festgesetzte Bauteile, Flächen ineinander, Ausrichten:  npx tsx tests/layoutHand.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'
import { defaultRules } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { angleOff } from '../src/core/geom'
import { addTracks, corner45 } from '../src/core/edit/edit'
import { bundleClashes, bundleRoutes, routesToTracks } from '../src/core/edit/routeTools'
import { Clearance } from '../src/core/edit/route/clear'
import { readNum } from '../src/renderer/src/caseFields'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const P = (x: number, y: number): Vec2 => ({ x, y })
const pad = (num: string, x: number, y: number, net: number, w = 1, h = 1, o: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(x, y), rot: 0, size: P(w, h), rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...o })
const part = (ref: string, pads: Pad[], o: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: '', at: { ...pads[0].at }, rot: 0, side: 'top', pads: pads.map(p => ({ ...p, local: P(p.at.x - pads[0].at.x, p.at.y - pads[0].at.y) })), graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o })
const board = (w = 60, h = 40): Board => { const b = emptyBoard('Hand', w, h); b.nets = ['', 'A', 'B', 'C', 'D', 'GND', 'VBUS']; b.rules = defaultRules(b); return b }
const tr = (x0: number, y0: number, x1: number, y1: number, net: number, w = 0.2, o: Partial<Track> = {}): Track => ({ layer: 'F.Cu', a: P(x0, y0), b: P(x1, y1), w, net, ...o })
const steep = (ts: Track[]) => ts.filter(t => !t.m && Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y) > 0.01 && angleOff(t.a, t.b) > 0.5).length
const errs = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error')

console.log('Zahlenfelder')
{
  ok(readNum('12,5') === 12.5 && readNum('0.25') === 0.25 && readNum('12.') === 12 && readNum('zwölf') === undefined, 'Komma und Punkt gelten beide, Unlesbares wird nicht übernommen')
  // Ein Feld, das schon beim Tippen übernimmt, macht aus 12.5 erst 12 und dann 125
  const dir = join(import.meta.dirname, '../src/renderer/src'), files = ['layoutView.tsx', 'labelTool.tsx', 'sketchMode.tsx', ...readdirSync(join(dir, 'layout/panels')).map(f => 'layout/panels/' + f), 'layout/fields.tsx']
  const live = files.filter(f => /type="number"[^>]*onChange=\{e => \{ const \w+ = parseFloat/.test(readFileSync(join(dir, f), 'utf8')))
  ok(!live.length, `kein Maßfeld im Layout übernimmt schon beim Tippen (${live.join(', ') || 'keins'})`)
}

console.log('Mehrere Bahnen gemeinsam')
{
  let seed = 3; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647, g = (v: number) => Math.round(v * 10) / 10
  let n = 0, bad = 0, skew = 0, held = 0
  for (const [k, pitch, gap, w] of [[2, 0.5, 0.15, 0.2], [2, 0.65, 0.2, 0.2], [2, 2.54, 0.2, 0.25], [4, 0.5, 0.15, 0.2], [4, 1.27, 0.2, 0.25]] as const) for (const df of [false, true]) for (let i = 0; i < 25; i++) {
    const b = board(), pads = Array.from({ length: k }, (_, j) => pad(String(j + 1), 20, 20 + j * pitch, j + 1, 1, Math.min(0.3, pitch / 2))); b.footprints = [part('U1', pads)]
    const p1 = P(g(24 + R() * 10), g(14 + R() * 14)), p2 = P(g(p1.x + 5 + R() * 10), g(p1.y + (R() - 0.5) * 10)), cl = new Clearance(b)
    const free = (r: { net: number; layer: string; w: number }, p: Vec2, q: Vec2) => cl.free(r.layer, p, q, r.w, r.net)
    const rs = bundleRoutes(pads.map(p => ({ at: p.at, net: p.net, layer: 'F.Cu', w })), [p1, corner45(p1, p2, df), p2], gap, df, free), nb = addTracks(b, routesToTracks(rs))
    n++; if (errs(nb).some(v => v.kind !== 'open')) bad++; skew += steep(nb.tracks); if (!bundleClashes(rs, gap, free)) held++
  }
  ok(bad === 0 && held === n, `${n} Lagen neben und in der Reihenmitte: kein Abstandsfehler (${bad} mit Fehler), der eingestellte Abstand gilt in ${held}`)
  ok(skew === 0, 'alle Stücke waagrecht, senkrecht oder 45°')
  // Reihe in Laufrichtung: Die Bahnen müssen erst quer heraus
  const row = [0, 1, 2].map(i => ({ at: P(10 + i, 10), net: i + 1, layer: 'F.Cu', w: 0.25 })), rs = bundleRoutes(row, [P(18, 10), P(26, 10)], 0.2)
  ok(bundleClashes(rs, 0.2) === 0, 'Startpunkte hintereinander in Laufrichtung: Die Bahnen laufen quer heraus und kreuzen nicht')
  const b = board(); b.footprints = [part('U1', [pad('1', 10, 10, 1, 1, 0.3), pad('2', 10, 10.65, 2, 1, 0.3)]), part('H1', [pad('1', 20, 10.3, 5, 1, 12)])]
  const cl = new Clearance(b), free = (r: { net: number; layer: string; w: number }, p: Vec2, q: Vec2) => cl.free(r.layer, p, q, r.w, r.net)
  ok(bundleClashes(bundleRoutes([{ at: P(10, 10), net: 1, layer: 'F.Cu', w: 0.2 }, { at: P(10, 10.65), net: 2, layer: 'F.Cu', w: 0.2 }], [P(14, 10.3), P(28, 10.3)], 0.2, false, free), 0.2, free) > 0, 'liegt fremdes Kupfer im Weg, wird das gemeldet statt still übernommen')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
