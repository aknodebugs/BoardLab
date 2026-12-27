// Arbeiten von Hand im Layout: Zahlenfelder, gemeinsam verlegte Bahnen, Schieben und Drehen mit angeschlossenen Bahnen,
// festgesetzte Bauteile, Flächen ineinander, Ausrichten:  npx tsx tests/layoutHand.ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad, Track, Vec2 } from '../src/core/model'
import { defaultRules } from '../src/core/rules'
import { runDrc } from '../src/core/drc'
import { angleOff } from '../src/core/geom'
import { addPour, addTracks, corner45, newPour } from '../src/core/edit/edit'
import { pourNote, refillZones } from '../src/core/edit/pour'
import { shoveRoute } from '../src/core/edit/shove'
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

console.log('Wegschieben')
{
  let seed = 1; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647, r = (a: number, b: number) => a + R() * (b - a)
  let pushed = 0, skew = 0, bad = 0
  for (let i = 0; i < 80; i++) {
    const b = board(40, 30), n = 3 + Math.floor(R() * 3), p = r(0.4, 1.2), w = r(0.15, 0.35), y0 = r(6, 12); b.nets = ['', ...Array.from({ length: 9 }, (_, k) => 'N' + k)]
    for (let k = 0; k < n; k++) { const y = y0 + k * p, x0 = r(3, 8), x1 = r(30, 37); b.tracks.push(tr(x0, y, x1, y, k + 2, w)); b.footprints.push(part('A' + k, [pad('1', x0, y, k + 2, 0.3, 0.3)]), part('B' + k, [pad('1', x1, y, k + 2, 0.3, 0.3)])) }
    const before = errs(b).length, ya = y0 + r(-0.5, n * p), a = P(r(9, 14), ya), z = P(r(20, 28), ya + r(-1.5, 1.5)), pts = [a, corner45(a, z, R() < 0.5), z], rw = r(0.15, 0.6), s = shoveRoute(b, { layer: 'F.Cu', net: 1, w: rw, pts })
    if (!s.ok || !s.pushed) continue
    pushed++; skew += steep(s.added); if (errs(addTracks(s.board, pts.slice(1).map((q, j) => tr(pts[j].x, pts[j].y, q.x, q.y, 1, rw)))).filter(v => v.kind !== 'open').length > before) bad++
  }
  ok(pushed > 20 && !skew && !bad, `${pushed} Schiebungen neben einer Bahn mit kleinem Versatz: kein schiefes Stück (${skew}), kein Abstandsfehler (${bad})`)
}

console.log('Flächen')
{
  const size = (b: Board, i: number) => { const l = (q: Vec2[]) => { let s = 0; for (let k = 0, j = q.length - 1; k < q.length; j = k++) s += q[j].x * q[k].y - q[k].x * q[j].y; return Math.abs(s / 2) }; return b.zones.filter(z => z.pour === i).reduce((s, z) => s + z.polys.reduce((q, p, k) => q + l(p) - (z.holes?.[k] ?? []).reduce((t, h) => t + l(h), 0), 0), 0) }
  const thru = (num: string, x: number, y: number, net: number) => pad(num, x, y, net, 1.7, 1.7, { type: 'thru', shape: 'circle', drill: { d: 1 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] })
  const box = (x: number, y: number, w: number, h: number) => [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)]
  let b = board(40, 30); b.footprints = [part('J1', [thru('1', 5, 15, 5)]), part('J2', [thru('1', 18, 15, 6), thru('2', 24, 15, 6)])]
  b = addPour(b, newPour(b, 'F.Cu', 5, b.outline[0])); b = addPour(b, newPour(b, 'F.Cu', 6, box(15, 10, 12, 10))); b = refillZones(b).board
  ok(b.pours![1].priority === 1 && size(b, 1) > 110 && !runDrc(b).airwires.length && !pourNote(b, 1), `kleine Fläche in der großen füllt zuerst (${size(b, 1).toFixed(0)} von 120 mm²), beide Anschlüsse verbunden`)
  const low = refillZones({ ...b, pours: [b.pours![0], { ...b.pours![1], priority: 0 }] }).board
  ok(/Vorrang/.test(pourNote(low, 1)) && /GND/.test(pourNote(low, 1)), `bleibt sie leer, steht der Grund da: ${pourNote(low, 1)}`)
  const no = refillZones(addPour({ ...b, footprints: b.footprints.slice(0, 1), pours: undefined, zones: [] }, newPour(board(), 'F.Cu', 6, box(15, 10, 12, 10)))).board
  ok(/kein Anschluss an VBUS/.test(pourNote(no, 0)), 'ebenso ohne eigenen Anschluss')
  ok(newPour(b, 'F.Cu', 5, b.outline[0]).priority === 0 && newPour(b, 'B.Cu', 6, box(15, 10, 12, 10)).priority === 0, 'die große Fläche und eine andere Lage bekommen keinen Vorrang')
  // Verlängern: zweite Fläche gleichen Netzes ohne eigenen Anschluss, in beiden Reihenfolgen
  for (const swap of [false, true]) {
    let q = board(40, 30); q.footprints = [part('J1', [thru('1', 5, 15, 5)])]
    const l = [box(0, 0, 22, 30), box(18, 0, 22, 30)]; if (swap) l.reverse()
    for (const o of l) q = addPour(q, newPour(q, 'F.Cu', 5, o))
    const f = refillZones(q), sum = size(f.board, 0) + size(f.board, 1)
    ok(sum > 1140 && !f.islandsRemoved, `Fläche mit einer zweiten verlängert${swap ? ', die neue zuerst' : ''}: beide bleiben (${sum.toFixed(0)} mm²)`)
  }
  let q = board(40, 30); q.footprints = [part('J1', [thru('1', 5, 15, 5)])]; for (const o of [box(0, 0, 18, 30), box(20, 0, 20, 30)]) q = addPour(q, newPour(q, 'F.Cu', 5, o))
  ok(refillZones(q).islandsRemoved === 1, 'ohne Berührung bleibt sie eine Insel und fällt weg')
  // schmale Pads
  const fine = (w: number) => { let x = board(40, 30); x.footprints = [part('U1', [0, 1, 2, 3, 4, 5, 6].map(i => pad(String(i + 1), 15 + i * 0.4, 15, i === 3 ? 5 : 1 + i % 2, w, 0.8))), part('J1', [thru('1', 5, 5, 5)])]; x = refillZones(addPour(x, newPour(x, 'F.Cu', 5, x.outline[0]))).board; const d = runDrc(x); return { open: d.airwires.filter(a => a.net === 5).length, text: d.violations.find(v => v.kind === 'open' && v.severity === 'warn')?.text ?? '', bad: d.violations.filter(v => v.kind === 'clearance' && v.severity === 'error').length } }
  ok([0.16, 0.18, 0.2, 0.22].every(w => !fine(w).open && !fine(w).bad), 'Pads von 0,16 bis 0,22 mm im 0,4-mm-Raster bekommen ihren Steg, ohne Abstandsfehler')
  ok(fine(0.3).open === 1 && /U1 Pad 4 \(GND\).*kein Platz für einen Steg/.test(fine(0.3).text) && fine(0.13).open === 1 && /schmaler als die Mindestbreite/.test(fine(0.13).text), `passt keiner, nennt die Regelprüfung den Grund: ${fine(0.3).text}`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
