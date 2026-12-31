// Verhandelnder Router an selbst gebauten Platinen:  npx tsx tests/router.ts
import { analyzeCopper, checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { refillZones } from '../src/core/edit/pour'
import { routeAll, type RouteAllOptions } from '../src/core/edit/routeAll'
import { Clearance } from '../src/core/edit/route/clear'
import { negotiate } from '../src/core/edit/route/negotiate'
import { addPairRules, offsetInner, routePairs } from '../src/core/edit/route/pair'
import { reroute, unroute } from '../src/core/edit/route/reroute'
import { stitchGround } from '../src/core/edit/route/stitch'
import { loadVias, solidLoads } from '../src/core/edit/route/loadVias'
import { addTrunks, stripWidth, TRUNK } from '../src/core/edit/route/trunk'
import { dropBad, pruneLoose } from '../src/core/edit/route/tidy'
import { isolatedNets } from '../src/core/design/isolation'
import { pointInPoly } from '../src/core/geom'
import { netRules, rulesOf } from '../src/core/rules'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import type { Board, Pour, Track, Via } from '../src/core/model'
import { Mini, type PadSpec } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const G = globalThis as { BOARDLAB_NO_WASM?: boolean }
const VIA = { d: 0.6, drill: 0.3 }
const opts = (b: Board, o: Partial<RouteAllOptions> = {}): RouteAllOptions => { const nr = netRules(b), w = rulesOf(b).trackWidth; return { width: n => nr[n]?.trackWidth ?? w, via: VIA, engine: 'neu', ...o } }
const errors = (b: Board) => runDrc(b).violations.filter(v => v.severity === 'error' && ['short', 'clearance', 'width', 'edge', 'keepout', 'holeCu', 'angle'].includes(v.kind))
const on45 = (b: Board) => b.tracks.every(t => { const x = Math.abs(t.b.x - t.a.x), y = Math.abs(t.b.y - t.a.y); return x < 1e-3 || y < 1e-3 || Math.abs(x - y) < 2e-3 })
const sig = (t: Track) => [t.layer, t.net, t.a.x, t.a.y, t.b.x, t.b.y, t.w].join()
const open = (b: Board) => checkLayout(b).airwires.length
/** Baustein mit n Beinen links und rechts */
const ic = (n: number, pitch: number, name: (i: number) => string): PadSpec[] => Array.from({ length: 2 * n }, (_, i) => ({ n: String(i + 1), x: i < n ? -3 : 3, y: ((i % n) - (n - 1) / 2) * pitch, w: 1.4, h: 0.5, net: name(i) }))

console.log('Vertauschte Anschlüsse: Netze müssen sich ausweichen')
const cross = new Mini(40, 30); cross.part('U1', { x: 10, y: 15 }, ic(8, 1.27, i => i < 8 ? '' : 'S' + (i - 8))).part('U2', { x: 28, y: 15 }, ic(8, 1.27, i => i < 8 ? 'S' + ((i * 3) % 8) : ''))
{
  const n = Array.from({ length: 8 }, (_, i) => cross.net('S' + i)), run = () => negotiate(cross.board, { nets: n.map(net => ({ net, w: 0.25, wn: 0.25, via: VIA, narrow: 2, viaFactor: 1 })), work: 1e8 })
  G.BOARDLAB_NO_WASM = false; const a = run(); G.BOARDLAB_NO_WASM = true; const b = run(); G.BOARDLAB_NO_WASM = false
  ok(!a.left.length && open(a.board) === 0, `alle 8 Netze verlegt (${a.rounds} Runden, ${a.board.vias.length} Vias)`)
  ok(!errors(a.board).length && on45(a.board), 'keine Regelfehler, nur 0/45/90°')
  ok(JSON.stringify([a.board.tracks, a.board.vias]) === JSON.stringify([b.board.tracks, b.board.vias]), 'Rechenkern und TypeScript liefern dieselben Bahnen')
}

console.log('route_all: Platine mit Massefläche, Zeichnung auf Kupfer und Kühlpad')
const full = () => {
  const m = new Mini(40, 30)
  m.part('U1', { x: 12, y: 15 }, [...ic(8, 1.27, i => i === 0 ? '3V3' : i < 8 ? '' : 'S' + (i - 8)), { n: 'EP', x: 0, y: 0, w: 3, h: 6, net: 'GND' }], { body: [6, 11] })
    .part('U2', { x: 30, y: 15 }, ic(8, 1.27, i => i < 8 ? 'S' + (7 - i) : i === 8 ? '3V3' : i === 15 ? 'GND' : ''), { body: [6, 11] })
    .two('C1', 6, 8, '3V3', 'GND').two('C2', 35, 6, '3V3', 'GND')
  m.board.graphics.push({ layer: 'F.Cu', shape: { t: 'line', a: { x: 20, y: 5 }, b: { x: 20, y: 25 }, w: 0.5 } } as Board['graphics'][number])
  const g = m.net('GND'), o = [{ x: 0.5, y: 0.5 }, { x: 39.5, y: 0.5 }, { x: 39.5, y: 29.5 }, { x: 0.5, y: 29.5 }]
  m.board.pours = ['F.Cu', 'B.Cu'].map((layer): Pour => ({ layer, net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.3, removeIslands: true, priority: 0 }))
  return refillZones(m.board).board
}
const bare = full(), done = routeAll(bare, opts(bare)).board
{
  ok(open(done) === 0, 'vollständig verlegt')
  const e = errors(done); ok(!e.length, `keine Regelfehler${e.length ? ': ' + e[0].text : ''}`)
  ok(on45(done), 'nur 0/45/90°')
  const g = done.nets.indexOf('GND'), ep = done.vias.filter(v => v.net === g && Math.abs(v.at.x - 12) < 1.5 && Math.abs(v.at.y - 15) < 3)
  ok(ep.length >= 4, `Kühlpad mit ${ep.length} Vias zur Massefläche`)
  const area = 12, n = done.vias.filter(v => v.net === g).length; ok(n / area >= 1.5, `Masse genäht: ${(n / area).toFixed(1)} Vias je cm²`)
  const m = routeMetrics(done); ok(m.looseEnds.value === 0, 'keine losen Bahnenden')
  const w = netRules(done); ok(done.tracks.every(t => t.w >= Math.min(w[t.net].trackWidth, rulesOf(done).trackWidth) - 1e-9), 'nie unter der Mindestbreite')
}

console.log('Netze neu verlegen')
{
  const s0 = done.nets.indexOf('S0'), rest = (b: Board) => b.tracks.filter(t => t.net !== s0).map(sig).sort().join('|')
  const u = unroute(done, [s0]); ok(!u.tracks.some(t => t.net === s0) && rest(u) === rest(done), 'nur die Bahnen dieses Netzes gelöst')
  // absichtlicher Umweg als Ausgang
  const r = reroute(done, [s0], opts(done)); ok(r.changed && r.nets.join() === String(s0) && open(r.board) === 0 && !errors(r.board).length, 'neu verlegt, nichts offen, keine Fehler')
  ok(rest(r.board) === rest(done), 'alle anderen Bahnen liegen unverändert')
}

console.log('Paar: Breite und Spalt aus dem Aufbau, gekoppelt verlegt')
{
  const m = new Mini(40, 24), pad = (n: string, net: string, y: number): PadSpec => ({ n, x: 0, y, w: 1, h: 0.3, net })
  m.part('J1', { x: 6, y: 12 }, [pad('1', 'USB_DP', -0.25), pad('2', 'USB_DM', 0.25)]).part('U1', { x: 32, y: 14 }, [pad('1', 'USB_DP', -0.25), pad('2', 'USB_DM', 0.25)])
  const p = addPairRules(m.board); ok(p.plans.length === 1 && p.plans[0].target === 90 && !!p.plans[0].note, `Regel angelegt: ${p.plans[0]?.note}`)
  ok(!!netRules(p.board)[m.net('USB_DP')].pair, 'die Netzregeln kennen das Paar')
  const r = routeAll(p.board, opts(p.board)), q = routeMetrics(r.board)
  ok(r.open === 0 && !errors(r.board).length, 'verlegt ohne Regelfehler')
  ok((q.pairCoupling.value ?? 0) > 0.7 && r.board.vias.length === 0, `gekoppelt auf ${Math.round((q.pairCoupling.value ?? 0) * 100)} % der Länge, ohne Via`)
}

{
  // ESD-Baustein mit Masse zwischen den Datenpins: hinein an der einen Reihe, heraus an der anderen
  const m = new Mini(44, 30), six = (n: string, x: number, y: number, net: string): PadSpec => ({ n, x, y, w: 0.6, h: 1.1, net })
  m.part('J1', { x: 6, y: 20 }, [{ n: '1', x: 0, y: -0.25, w: 1, h: 0.3, net: 'USB_DP' }, { n: '2', x: 0, y: 0.25, w: 1, h: 0.3, net: 'USB_DM' }, { n: '3', x: 0, y: 2, w: 1, h: 0.3, net: 'GND' }])
    .part('U1', { x: 18, y: 15 }, [six('1', -0.95, 1.15, 'USB_DP'), six('2', 0, 1.15, 'GND'), six('3', 0.95, 1.15, 'USB_DM'), six('4', 0.95, -1.15, 'USB_DM'), six('5', 0, -1.15, '5V'), six('6', -0.95, -1.15, 'USB_DP')])
    .part('U2', { x: 36, y: 8 }, [{ n: '1', x: 0, y: -0.64, w: 1.5, h: 0.6, net: 'USB_DM' }, { n: '2', x: 0, y: 0.64, w: 1.5, h: 0.6, net: 'USB_DP' }, { n: '3', x: 0, y: 3, w: 1.5, h: 0.6, net: 'GND' }])
  const b = addPairRules(m.board).board, r = routePairs(b, { nets: [m.net('USB_DP'), m.net('USB_DM')], via: VIA })
  ok(r.legs.length === 2 && r.legs.every(l => l.ok) && !errors(r.board).length && on45(r.board), `über den ESD-Baustein: ${r.legs.map(l => l.from + ' → ' + l.to + (l.ok ? '' : ' ' + l.why)).join(', ')}`)
}

console.log('Versorgung mit hohem Strom')
{
  // 3 mm Sollbreite durch eine 2 mm breite Gasse: An der Engstelle schmaler, dafür mit Fläche – und die Prüfung misst das Kupfer
  const gate = (gap: number) => { const m = new Mini(40, 24); for (const [r, x] of [['J1', 6], ['J2', 34]] as const) m.part(r, { x, y: 12 }, [{ n: '1', x: 0, y: 0, w: 3.2, h: 3.2, net: 'VMOT' }]); for (const s of [-1, 1]) for (const l of ['F.Cu', 'B.Cu']) m.board.graphics.push({ layer: l, shape: { t: 'poly', pts: [{ x: 19, y: 12 + s * gap / 2 }, { x: 21, y: 12 + s * gap / 2 }, { x: 21, y: 12 + s * 11.5 }, { x: 19, y: 12 + s * 11.5 }], w: 0, fill: true } } as Board['graphics'][number]); return m }
  const m = gate(2.4), n = m.net('VMOT'), r = routeAll(m.board, opts(m.board, { width: () => 3 }))
  ok(r.open === 0 && open(r.board) === 0 && r.board.tracks.some(t => t.w < 3), 'durch die Engstelle verlegt')
  const p = (r.board.pours ?? []).filter(p => p.trunk && p.net === n), t = r.board.tracks.filter(t => t.w < 3).map(t => stripWidth(r.board, t))
  ok(p.length > 0 && p.every(x => x.firm) && Math.min(...t) >= 1.19 && Math.min(...t) < 2.4, `Leistungsfläche dazu; an der Engstelle bleiben gemessene ${Math.min(...t).toFixed(2)} mm, nicht die Sollbreite`)
  const tight = gate(1.1), z = routeAll(tight.board, opts(tight.board, { width: () => 3 }))
  ok(z.open === 0 && z.board.tracks.some(t => t.w < TRUNK), 'Gasse enger als 1,2 mm: schmal angeschlossen statt offen gelassen')
  ok(!errors(r.board).some(v => v.kind !== 'width'), 'kein Abstandsfehler durch die Fläche')
  ok(!unroute(r.board, [n]).pours?.some(p => p.trunk), 'beim Neuverlegen verschwindet die Fläche mit der Bahn')
  const w = gate(8), q = routeAll(w.board, opts(w.board, { width: () => 3 })); ok(q.open === 0 && !q.board.pours?.length && q.board.tracks.every(t => t.w >= 3 - 1e-6), 'wo Platz ist: volle Breite, keine zusätzliche Fläche')
}

{
  // Transistor schaltet 3 A nach Masse: ein 0,3-mm-Via am Source-Pad reicht nicht; der Stützkondensator braucht keines dazu
  const m = new Mini(30, 24), g = m.net('GND'), o = [{ x: 0.5, y: 0.5 }, { x: 29.5, y: 0.5 }, { x: 29.5, y: 23.5 }, { x: 0.5, y: 23.5 }]
  m.part('Q1', { x: 12, y: 12 }, [{ n: '1', x: -0.95, y: 1.2, w: 0.8, h: 1.2, net: 'G' }, { n: '2', x: 0.95, y: 1.2, w: 0.8, h: 1.2, net: 'GND' }, { n: '3', x: 0, y: -1.2, w: 0.8, h: 1.2, net: 'LAST' }]).two('C1', 22, 12, 'LAST', 'GND')
  m.board.pours = ['F.Cu', 'B.Cu'].map((layer): Pour => ({ layer, net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.3, removeIslands: true, priority: 0 }))
  const b = refillZones(m.board).board, r = loadVias(b, new Set([g]), n => n === m.net('LAST') ? 1.4 : 0.25, VIA), at = (x: number, y: number) => r.vias.filter(v => v.net === g && Math.hypot(v.at.x - x, v.at.y - y) < 2.2).length
  ok(at(12.95, 13.2) >= 2 && at(22.8, 12) === 0 && !errors(r).length && on45(r), `Lastpfad: ${at(12.95, 13.2)} Vias am Source-Pad, keine am Kondensator`)
}

{
  // zwei Klemmen mit 6 A, dazwischen auf der Oberseite nur 1,4 mm Platz: Die Gegenseite führt mit, verbunden über Vias
  const lane = (len: number, both = false) => {
    const m = new Mini(50, 30); for (const [r, x] of [['J1', 6], ['J2', 44]] as const) m.part(r, { x, y: 15 }, [{ n: '1', x: 0, y: 0, w: 3.2, h: 3.2, net: 'VMOT' }])
    for (const s of [-1, 1]) for (const l of both ? ['F.Cu', 'B.Cu'] : ['F.Cu']) m.track('X' + s, [[25 - len / 2, 15 + s * 1.05], [25 + len / 2, 15 + s * 1.05]], 0.3, l).track('X' + s, [[25, 15 + s * 1.05], [25, 15 + s * 14]], 0.3, l)
    m.board.rules = { ...rulesOf(m.board), classes: [{ name: 'Strom 6 A', nets: ['VMOT'], trackWidth: 3.6, current: 6 }] } as Board['rules']; return m
  }
  const m = lane(14), n = m.net('VMOT'); m.track('VMOT', [[6, 15], [15.5, 15]], 3.6).track('VMOT', [[15.5, 15], [34.5, 15]], 1.4).track('VMOT', [[34.5, 15], [44, 15]], 3.6)
  const r = addTrunks(m.board, new Set(), nn => nn === n ? 3.6 : 0.2, () => VIA), ov = r.vias.filter(v => v.net === n), wide = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'width')
  ok(open(r) === 0 && !errors(r).length && !!r.pours?.some(p => p.trunk && p.layer === 'B.Cu') && ov.length >= 6 && ov.every(v => v.stitch), `Engstelle auf 14 mm: zweite Lage führt mit, ${ov.length} Vias`)
  ok(wide({ ...r, vias: r.vias.filter(v => v.net !== n) }).some(v => v.severity === 'error'), 'ohne diese Vias zählt die zweite Lage nicht: zu schmal')
  ok(!unroute(r, [n]).vias.length, 'neu verlegen löst die Vias der zweiten Lage mit')
  const one = (v: Via) => v.at.x < 25; ok(wide({ ...r, vias: r.vias.filter(v => v.net !== n || one(v)) }).some(v => v.severity === 'error'), 'Vias nur auf einer Seite der Engstelle reichen nicht')
  // kurz und beidseits breit: Warnung mit gerechneter Erwärmung; lang: Fehler
  const strip = (len: number) => { const x = lane(1).board, N = x.nets.indexOf('VMOT'), t = (a: number, b: number, w: number): Track => ({ layer: 'F.Cu', a: { x: a, y: 5 }, b: { x: b, y: 5 }, w, net: N }); return wide({ ...x, tracks: [t(6, 20, 3.6), t(20, 20 + len, 1.2), t(20 + len, 44, 3.6)] }) }
  const s = strip(8), l = strip(15)
  ok(s.length === 1 && s[0].severity === 'warn' && /kurze Engstelle \(8 mm\).*geschätzt/.test(s[0].text), 'kurze Engstelle zwischen breitem Kupfer: Warnung mit Erwärmung'); ok(l.length === 1 && l[0].severity === 'error', '15 mm lang: Fehler'); ok(strip(3).length === 0, '3 mm lang: höchstens 1,2 K, keine Meldung')
  // Handrechnung: beidseits gekühlt I²·ρ(60 °C)·l/A · l/(8·k·A) mit 6 A, 8 mm, 1,2 × 0,035 mm
  const A = 1.2e-3 * 35e-6, dT = 36 * (1 / 58e6) * (1 + 0.00393 * 40) * 0.008 / A * 0.008 / (8 * 385 * A), said = +(/höchstens ([\d,]+) K/.exec(s[0].text)?.[1] ?? '0').replace(',', '.')
  // Abzweig in einen schmalen Bausteinpin: gerechnet bis zum Padrand, im Pad trägt der Anschluss mit
  const pin = (out: number) => { const x = lane(1), N = x.net('VMOT'); x.part('U1', { x: 30, y: 8 }, [{ n: '1', x: 0, y: 0, w: 0.4, h: 1.6, net: 'VMOT' }]); const t = (ax: number, ay: number, bx: number, by: number, w: number): Track => ({ layer: 'F.Cu', a: { x: ax, y: ay }, b: { x: bx, y: by }, w, net: N }); const y = 7.2 - out - 1.8; return wide({ ...x.board, tracks: [t(20, y, 40, y, 3.6), t(30, y, 30, 8, 0.4)] }) }
  ok(pin(0.8).every(v => v.severity === 'warn') && pin(4).some(v => v.severity === 'error'), `Abzweig in einen Pin: 0,8 mm bis zum Pad geht, 4 mm sind ein Fehler (${pin(0.8).length}/${pin(4).length})`)
  ok(Math.abs(said - dT) < 0.15, `Erwärmung ${said} K, Handrechnung ${dT.toFixed(2)} K`)
}
{
  // Einspeisung 8 A über ein durchgestecktes Pad an der Fläche: Vier Stege tragen das nicht, also voll angebunden; Signalstecker behält sie
  const m = new Mini(40, 30), g = m.net('GND'), o = [{ x: 0.5, y: 0.5 }, { x: 39.5, y: 0.5 }, { x: 39.5, y: 29.5 }, { x: 0.5, y: 29.5 }]
  for (const [r, x, a] of [['J1', 8, 'VBAT'], ['J2', 30, 'SDA']] as const) m.part(r, { x, y: 15 }, [{ n: '1', x: 0, y: -1.27, w: 1.7, h: 1.7, net: a }, { n: '2', x: 0, y: 1.27, w: 1.7, h: 1.7, net: 'GND' }], { thru: 1 })
  m.board.pours = [{ layer: 'B.Cu', net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.3, removeIslands: true, priority: 0 } as Pour]
  const r = solidLoads(refillZones(m.board).board, n => n === m.net('VBAT') ? 5.3 : 0.25), how = (ref: string) => r.footprints.find(f => f.ref === ref)!.pads[1].join?.how
  ok(how('J1') === 'solid' && how('J2') === undefined, 'Masse zur Einspeisung voll angebunden, am Signalstecker bleiben die Stege')
}

console.log('Wege, die ein Mensch nicht nähme')
{
  // Signal gegenüber: gerade durch den Regler oder zwischen den Steckerstiften hindurch wäre kürzer
  const run = (part: (m: Mini) => void) => { const m = new Mini(40, 30); m.part('R1', { x: 4, y: 15 }, [{ n: '1', x: 0, y: 0, net: 'SIG' }]).part('R2', { x: 36, y: 15 }, [{ n: '1', x: 0, y: 0, net: 'SIG' }]); part(m); const r = routeAll(m.board, opts(m.board, { nets: [m.net('SIG')] })); return { r, t: r.board.tracks.filter(t => t.net === m.net('SIG')) } }
  const through = (ts: Track[], x0: number, y0: number, x1: number, y1: number) => ts.some(t => Array.from({ length: 41 }, (_, i) => ({ x: t.a.x + (t.b.x - t.a.x) * i / 40, y: t.a.y + (t.b.y - t.a.y) * i / 40 })).some(p => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1))
  const u = run(m => m.part('U1', { x: 20, y: 15 }, [{ n: '1', x: -2.3, y: 3, w: 1, h: 1.5, net: 'A' }, { n: '2', x: 0, y: 3, w: 1, h: 1.5, net: 'B' }, { n: '3', x: 2.3, y: 3, w: 1, h: 1.5, net: 'C' }, { n: '4', x: 0, y: -3, w: 3.6, h: 1.5, net: 'B' }]))
  ok(u.r.open === 0 && !through(u.t.filter(t => t.layer === 'F.Cu'), 17.7, 12.8, 22.3, 17.2), 'Signal läuft nicht zwischen den Anschlüssen des Reglers hindurch')
  const j = run(m => m.part('J1', { x: 20, y: 15 }, Array.from({ length: 4 }, (_, i) => ({ n: String(i + 1), x: 0, y: (i - 1.5) * 2.54, w: 1.7, h: 1.7, net: 'P' + i })), { thru: 1 }))
  ok(j.r.open === 0 && !through(j.t, 19.5, 11, 20.5, 19), 'Signal läuft außen um den Stecker statt zwischen den Stiften')
  const l = run(m => m.two('L1', 20, 15, 'SW', 'OUT', { dx: 2.5 })); ok(l.r.open === 0 && !through(l.t.filter(t => t.layer === 'F.Cu'), 18, 14.7, 22, 15.3), 'Signal läuft nicht unter der Drossel')
}

console.log('Getrennte Eingangsseite')
{
  // Optokoppler; der Eingang liegt quer im Weg, +3V3 muss von links nach rechts
  const m = new Mini(40, 40), g = m.net('GND'), o = [{ x: 0.5, y: 0.5 }, { x: 39.5, y: 0.5 }, { x: 39.5, y: 39.5 }, { x: 0.5, y: 39.5 }]
  m.part('U1', { x: 20, y: 28 }, [{ n: '1', x: -1.27, y: -3.8, net: 'E_A' }, { n: '2', x: 1.27, y: -3.8, net: 'E_K' }, { n: '3', x: 1.27, y: 3.8, net: 'GND' }, { n: '4', x: -1.27, y: 3.8, net: 'IN' }], { value: 'LTV-817S' })
    .two('R1', 14, 14, 'E1', 'E_A').part('J1', { x: 20, y: 4 }, [{ n: '1', x: -2.5, y: 0, w: 2, h: 2, net: 'E1' }, { n: '2', x: 2.5, y: 0, w: 2, h: 2, net: 'E_K' }], { thru: 1.2 })
    .two('C1', 4, 16, '+3V3', 'GND').two('C2', 36, 16, '+3V3', 'GND').two('R2', 30, 34, 'IN', '+3V3')
  m.board.pours = ['F.Cu', 'B.Cu'].map((layer): Pour => ({ layer, net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.3, removeIslands: true, priority: 0 }))
  const rules = rulesOf(m.board), iso = isolatedNets(m.board).map(n => m.board.nets[n]), with2 = { ...m.board, rules: { ...rules, classes: [...rules.classes, { name: 'Getrennt', nets: iso, clearance: 2, inner: 0.2 }] } } as Board
  const S = new Set(iso.map(n => m.board.nets.indexOf(n)))
  /** kleinster Abstand über alle Lagen hinweg zwischen den beiden Seiten */
  const gap = (b: Board) => { const dots = (a: { x: number; y: number }, c: { x: number; y: number }, w: number) => Array.from({ length: 41 }, (_, i) => ({ x: a.x + (c.x - a.x) * i / 40, y: a.y + (c.y - a.y) * i / 40, r: w / 2 })), side = (x: boolean) => [...b.tracks.filter(t => S.has(t.net) === x).flatMap(t => dots(t.a, t.b, t.w)), ...b.vias.filter(v => S.has(v.net) === x).map(v => ({ ...v.at, r: v.d / 2 })), ...b.footprints.flatMap(f => f.pads.filter(p => p.net > 0 && S.has(p.net) === x).map(p => ({ ...p.at, r: Math.min(p.size.x, p.size.y) / 2 })))]
    const A = side(true), C = [...side(false), ...b.zones.filter(z => !S.has(z.net)).flatMap(z => [...z.polys, ...(z.holes ?? []).flat()].flatMap(q => q.map(p => ({ ...p, r: 0 }))))]; let min = Infinity; for (const p of A) for (const q of C) min = Math.min(min, Math.hypot(p.x - q.x, p.y - q.y) - p.r - q.r); return min }
  const r = routeAll(refillZones(with2).board, opts(with2))
  ok(iso.length === 3 && r.open === 0 && open(r.board) === 0 && !errors(r.board).length, 'verlegt ohne Regelfehler'); const d = gap(r.board)
  ok(d >= 1.97, `fremdes Kupfer hält auf allen Lagen Abstand: ${d.toFixed(2)} mm, verlangt 2 mm`)
  const z = r.board.zones.filter(z => z.net === g && z.layer === 'B.Cu'); ok(!z.some(q => q.polys.some((p, i) => pointInPoly(14, 14, p) && !(q.holes?.[i] ?? []).some(h => pointInPoly(14, 14, h)))), 'keine Masse auf der Rückseite unter der Eingangsseite')
  const free = refillZones({ ...m.board, pours: m.board.pours!.map(p => ({ ...p, removeIslands: false })) }).board; ok(free.zones.some(q => q.layer === 'B.Cu' && q.polys.some((p, i) => pointInPoly(14, 14, p) && !(q.holes?.[i] ?? []).some(h => pointInPoly(14, 14, h)))), 'ohne die Netzklasse bleibt die Füllung wie bisher')
}

{
  // Regelprüfung: zwei Stege zu 0,3 mm für 5 A
  const m = new Mini(40, 30), g = m.net('GND'), o = [{ x: 0.5, y: 0.5 }, { x: 39.5, y: 0.5 }, { x: 39.5, y: 29.5 }, { x: 0.5, y: 29.5 }]
  m.part('J1', { x: 8, y: 15 }, [{ n: '1', x: 0, y: -1.27, w: 1.7, h: 1.7, net: 'VBAT' }, { n: '2', x: 0, y: 1.27, w: 1.7, h: 1.7, net: 'GND' }], { thru: 1 })
  m.board.rules = { ...rulesOf(m.board), classes: [{ name: 'Strom', nets: ['VBAT'], current: 5, trackWidth: 2.7 }] } as Board['rules']
  m.board.pours = [{ layer: 'B.Cu', net: g, outline: o, clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.3, removeIslands: true, priority: 0 } as Pour]
  const b = refillZones(m.board).board, w = (x: Board) => runDrc(x).violations.filter(v => /Wärmesteg/.test(v.text)); ok(w(b).length === 1 && /J1 Pad 2 \(GND\)/.test(w(b)[0].text), 'zu schwache Wärmestege unter Laststrom gemeldet'); ok(!w(solidLoads(b, () => 0.2)).length, 'voll angebunden: keine Meldung')
}
{
  // breite Bahn an einer 0,65-mm-Reihe vorbei: die Auswege der Nachbarpads bleiben frei
  const m = new Mini(40, 30); m.part('U1', { x: 20, y: 15 }, ic(8, 0.65, i => i === 11 ? 'VM' : i > 7 ? 'S' + i : '').map(p => ({ ...p, h: 0.4 }))).part('J1', { x: 26, y: 5 }, [{ n: '1', x: 0, y: 0, w: 3, h: 3, net: 'VM' }])
  for (let i = 8; i < 16; i++) if (i !== 11) m.part('R' + i, { x: 34, y: 6 + (i - 8) * 2.4 }, [{ n: '1', x: 0, y: 0, net: 'S' + i }])
  const r = routeAll(m.board, opts(m.board, { width: n => n === m.net('VM') ? 1.2 : 0.2 })), near = r.board.tracks.filter(t => t.net === m.net('VM') && t.w > 0.8 && [t.a, t.b].some(p => p.x < 24.3 && p.x > 23.7 && Math.abs(p.y - 15) < 2.6))
  ok(r.open === 0 && !errors(r.board).some(v => v.kind !== 'width') && !near.length, 'Leistungsbahn wird erst hinter dem Ausfächern breit')
}

console.log('Bausteine')
{
  const oi = offsetInner([{ x: 0, y: 0 }, { x: 5, y: 5 }, { x: 5.1, y: 5 }, { x: 8, y: 2.1 }], -0.2)
  ok(oi.length === 3 && oi.every((p, i) => i === 0 || p.x > oi[i - 1].x), 'Paar innen um einen kurzen Knick: kein Überschlag')
  const m = new Mini(20, 20); m.track('A', [[2, 5], [18, 5]]).track('B', [[2, 5.5], [18, 5.5]])
  const c = new Clearance(m.board), A = m.net('A'), a = { x: 2, y: 8 }, b = { x: 18, y: 8 }
  ok(c.free('F.Cu', a, b, 0.2, A) && !c.free('F.Cu', { x: 2, y: 5.3 }, { x: 18, y: 5.3 }, 0.2, m.net('C')), 'genauer Abstand: freie Bahn frei, zu nahe Bahn gesperrt')
  const bad: Track = { layer: 'F.Cu', a: { x: 5, y: 4 }, b: { x: 5, y: 7 }, w: 0.2, net: m.net('C') }, d = dropBad({ ...m.board, tracks: [...m.board.tracks, bad] }, new Set([bad]), new Set<Via>())
  ok(d.nets.length === 1 && d.board.tracks.length === 2, 'kreuzende neue Bahn wird entfernt statt als Kurzschluss stehen zu bleiben')
  // Pad mit eigenem großem Abstand (Relaiskontakt): auch 2,4 mm daneben ist zu nah, wenn 2,54 mm verlangt sind
  { const q = new Mini(20, 20), n = q.net('S'), z = q.net('K'); q.part('K1', { x: 10, y: 10 }, [{ n: '1', x: 0, y: 0, w: 1, h: 1, net: 'K' }])
    const g: Board = { ...q.board, footprints: q.board.footprints.map(f => ({ ...f, pads: f.pads.map(o => o.net === z ? { ...o, clearance: 2.54 } : o) })) }, far = new Clearance(g), line = (d: number) => [{ x: 4, y: 10.5 + d + 0.1 }, { x: 16, y: 10.5 + d + 0.1 }] as const
    ok(!far.free('F.Cu', ...line(2.4), 0.2, n) && far.free('F.Cu', ...line(2.6), 0.2, n), 'eigener Pad-Abstand 2,54 mm: 2,4 mm gesperrt, 2,6 mm frei') }
  const k: Board = { ...new Mini(20, 20).board, pourCutouts: [{ layer: '*', poly: [{ x: 4, y: 4 }, { x: 8, y: 4 }, { x: 8, y: 8 }, { x: 4, y: 8 }], bans: ['via'] }] as Board['pourCutouts'] }, kc = new Clearance(k)
  ok(!kc.viaFree({ x: 6, y: 6 }, 0.6, 0.3, 1) && !kc.viaFree({ x: 8.2, y: 6 }, 0.6, 0.3, 1) && kc.viaFree({ x: 10, y: 6 }, 0.6, 0.3, 1) && kc.free('F.Cu', { x: 2, y: 6 }, { x: 10, y: 6 }, 0.2, 1), 'Sperrfläche nur für Vias: Via abgewiesen, Bahn frei')
  const l = new Mini(20, 20); l.part('U1', { x: 2, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).part('U2', { x: 12, y: 5 }, [{ n: '1', x: 0, y: 0, net: 'A' }]).track('A', [[2, 5], [12, 5]]).track('A', [[7, 5], [7, 9], [9, 11]])
  const p = pruneLoose(l.board); ok(routeMetrics(p).looseEnds.value === 0 && open(p) === 0 && p.tracks.every(t => t.a.y === 5 && t.b.y === 5), 'loser Abzweig entfernt, Verbindung bleibt')
  ok(stitchGround(l.board, VIA) === l.board, 'ohne Masseflächen wird nichts genäht')
}

console.log('Stopp und Zeitgrenze')
{
  const s = routeAll(bare, opts(bare, { shouldStop: () => true })); ok(!!s.stopped && analyzeCopper(s.board, 0).owners.length > 0, 'sofort gestoppt: gültige Platine')
  let hits = 0; const c = routeAll(bare, opts(bare, { cancelled: () => ++hits > 40 })); ok(c.board === bare && !!c.stopped && c.open === open(bare), 'Abbruch mitten im Verlegen: Platine unverändert zurück')
  const t = Date.now(), r = routeAll(cross.board, opts(cross.board, { budget: 6000 })); ok(Date.now() - t < 12000 && open(r.board) === 0, `mit 6 s Vorgabe fertig nach ${((Date.now() - t) / 1000).toFixed(1)} s`)
}

console.log('Gleiches Ergebnis unabhängig von der Rechenlast')
{
  // Uhr läuft 20-mal so schnell: So sähe ein stark ausgelasteter Rechner aus
  const real = Date.now, t0 = real(), slow = <T>(f: () => T): T => { Date.now = () => t0 + (real() - t0) * 20; try { return f() } finally { Date.now = real } }
  const img = (b: Board) => JSON.stringify([b.tracks, b.vias, b.pours?.length])
  for (const [name, b, o] of [['Masseflächen', bare, {}], ['vertauschte Anschlüsse', cross.board, {}], ['knapper Aufwand', bare, { work: 2e5 }]] as [string, Board, Partial<RouteAllOptions>][]) {
    const a = img(routeAll(b, opts(b, o)).board); ok(a === img(routeAll(b, opts(b, o)).board) && a === img(slow(() => routeAll(b, opts(b, o)).board)), `${name}: zweimal und unter Last dieselbe Platine`)
  }
}
console.log(failed ? `\n${failed} FEHLER` : '\nAlles bestanden'); process.exit(failed ? 1 : 0)
