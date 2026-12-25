// Netzänderungen zwischen Schaltplan und Platine: umbenennen, tauschen, im Ring tauschen, zusammenlegen, trennen, Pin umhängen.
// Teil 1 prüft einzelne Fälle, Teil 2 und 3 würfeln kleine Schaltpläne samt verlegter Platine und vergleichen danach jede
// Verbindung mit der Netzliste.   npx tsx tests/eco-netze.ts [Anzahl Würfe]
import { applyEco, copperCount, ecoPlan, type EcoChange, type EcoPlan } from '../src/core/schematic/eco'
import { applyRenumber, renumberPlan } from '../src/core/schematic/annotate'
import { syncToBoard } from '../src/core/schematic/toBoard'
import { addLabel, addSymbol, buildNetlist, emptySchematic, symbolPins, type Netlist, type Schematic } from '../src/core/schematic/schematic'
import type { LibSymbol } from '../src/core/library/kicadLib'
import { refillZones } from '../src/core/edit/pour'
import { ratsnest, analyzeCopper } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { netRules, rulesOf, type DesignRules } from '../src/core/rules'
import type { Board, Footprint, Pour, Track, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

// ---------- Platine aus einer Belegung bauen ----------
// Jeder Pad hat seine eigene Spalte: Stichleitung auf F.Cu nach unten, Via, waagerechte Sammelschiene auf B.Cu. Die Vias
// sitzen also mitten auf der Schiene (T-Abzweig). Schienen und Stichleitungen verschiedener Netze berühren sich nie.
const DX = 3, Y0 = 10
interface Pin { ref: string; num: string; net: string; routed: boolean }
const part = (ref: string, pads: { num: string; x: number; net: number }[], extra: Partial<Footprint> = {}): Footprint => ({
  ref, value: '1', lib: 'T:P' + pads.length, at: { x: pads[0].x, y: Y0 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false,
  pads: pads.map(p => ({ num: p.num, type: 'smd', shape: 'rect', at: { x: p.x, y: Y0 }, local: { x: p.x - pads[0].x, y: 0 }, rot: 0, size: { x: 1, y: 1 }, layers: ['F.Cu', 'F.Mask'], net: p.net })) as unknown as Footprint['pads'], ...extra
})
function boardOf(pins: Pin[], netNames: string[], pours: { net: string; layer: string }[] = [], tps: string[] = [], rules?: Partial<DesignRules>): Board {
  const nets = ['', ...netNames], idx = (n: string) => n ? nets.indexOf(n) : 0
  const W = (pins.length + tps.length + 2) * DX, H = Y0 + 8 + nets.length * 2
  const tracks: Track[] = [], vias: Via[] = [], footprints: Footprint[] = [], railY = (n: number) => Y0 + 3 + n * 2
  const at = new Map<string, { num: string; x: number; net: number }[]>()
  const cols = new Map<number, number[]>()
  pins.forEach((p, k) => {
    const x = (k + 1) * DX, n = idx(p.net)
    at.set(p.ref, [...(at.get(p.ref) ?? []), { num: p.num, x, net: n }])
    if (!n || !p.routed) return
    tracks.push({ layer: 'F.Cu', a: { x, y: Y0 }, b: { x, y: railY(n) }, w: 0.3, net: n })
    vias.push({ at: { x, y: railY(n) }, d: 0.6, drill: 0.3, net: n })
    cols.set(n, [...(cols.get(n) ?? []), x])
  })
  tps.forEach((name, k) => {
    const n = idx(name), x = (pins.length + k + 1) * DX
    footprints.push(part('TP' + (k + 1), [{ num: '1', x, net: n }], { role: 'test' }))
    tracks.push({ layer: 'F.Cu', a: { x, y: Y0 }, b: { x, y: railY(n) }, w: 0.3, net: n })
    vias.push({ at: { x, y: railY(n) }, d: 0.6, drill: 0.3, net: n })
    cols.set(n, [...(cols.get(n) ?? []), x])
  })
  for (const [n, xs] of cols) tracks.push({ layer: 'B.Cu', a: { x: Math.min(...xs) - 1, y: railY(n) }, b: { x: Math.max(...xs) + 1, y: railY(n) }, w: 0.3, net: n })
  for (const [ref, pads] of at) footprints.push(part(ref, pads))
  const layers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
  const b: Board = {
    name: 't', source: 'boardlab', thickness: 1.6, copperLayers: layers, copperThickness: Object.fromEntries(layers.map(l => [l, 0.035])),
    outline: [[{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]], bbox: { minX: 0, minY: 0, maxX: W, maxY: H }, graphics: [], texts: [], tracks, vias, zones: [], footprints, nets, warnings: [],
    pours: pours.map((p): Pour => ({ layer: p.layer, net: idx(p.net), outline: [{ x: 0.5, y: 0.5 }, { x: W - 0.5, y: 0.5 }, { x: W - 0.5, y: H - 0.5 }, { x: 0.5, y: H - 0.5 }], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.3, spokeWidth: 0.3, removeIslands: true, priority: 0 }))
  }
  const full: Board = rules ? { ...b, rules: { ...rulesOf(b), ...rules } } : b
  return full.pours!.length ? refillZones(full).board : full
}
const pinsOf = (o: Record<string, string>): Pin[] => Object.entries(o).map(([k, net]) => { const i = k.lastIndexOf(':'); return { ref: k.slice(0, i), num: k.slice(i + 1), net, routed: true } })
const listOf = (o: Record<string, string>): Netlist => ({ nets: [], wireNet: [], issues: [], pinNet: new Map(Object.entries(o)), parts: [...new Set(Object.keys(o).map(k => k.slice(0, k.lastIndexOf(':'))))].map(ref => ({ ref, value: '1', footprint: '', def: 'T:P' })) })
const netAt = (b: Board, ref: string, num = '1') => { const p = b.footprints.find(f => f.ref === ref)?.pads.find(q => q.num === num); return p ? b.nets[p.net] : undefined }
const shorts = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'short').length
const wires = (b: Board) => ratsnest(analyzeCopper(b, 0)).length
const run = (b: Board, want: Record<string, string>, choice: Record<string, boolean> = {}) => {
  const nl = listOf(want), plan = ecoPlan(b, nl), r = applyEco(b, emptySchematic(), nl, plan, choice, {}, new Map())
  return { plan, nl, notes: r.notes, applied: r.applied, raw: r.board, board: r.board.pours?.length ? refillZones(r.board).board : r.board }
}
const renames = (p: EcoPlan) => p.changes.filter((c): c is Extract<EcoChange, { kind: 'rename' }> => c.kind === 'rename')
const same = (b: Board, want: Record<string, string>) => Object.entries(want).every(([k, n]) => { const i = k.lastIndexOf(':'); return (netAt(b, k.slice(0, i), k.slice(i + 1)) ?? '?').toUpperCase() === n.toUpperCase() })

console.log('Zwei Netze tauschen ihre Namen (A ↔ B)')
{
  const old = { 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'B', 'R4:1': 'B', 'R5:1': 'C' }, want = { 'R1:1': 'B', 'R2:1': 'B', 'R3:1': 'A', 'R4:1': 'A', 'R5:1': 'C' }
  const b = boardOf(pinsOf(old), ['A', 'B', 'C'], [{ net: 'A', layer: 'In1.Cu' }, { net: 'B', layer: 'In2.Cu' }], ['A'])
  ok(shorts(b) === 0 && wires(b) === 0, 'Ausgangsplatine: kein Kurzschluss, nichts offen')
  const r = run(b, want)
  ok(same(r.board, want), 'jeder Pad hängt am Netz aus dem Schaltplan')
  ok(netAt(r.board, 'R1') !== netAt(r.board, 'R3'), 'A und B bleiben getrennt')
  ok(shorts(r.board) === 0 && wires(r.board) === 0, `Kupfer samt Flächen bleibt angeschlossen: ${shorts(r.board)} Kurzschlüsse, ${wires(r.board)} offen`)
  const at = (l: string) => r.board.nets[r.board.pours!.find(p => p.layer === l)!.net]
  ok(at('In1.Cu') === 'B' && at('In2.Cu') === 'A' && netAt(r.board, 'TP1') === 'B', 'Flächen und Prüfpunkt ziehen mit ihrem Kupfer mit')
  ok(renames(r.plan).length === 2 && r.plan.notes.some(n => /A.*B.*tauschen/.test(n)), 'die Liste zeigt den Tausch: zwei Umbenennungen und ein Hinweis')
  for (const c of renames(r.plan)) {
    const h = run(b, want, { [c.id]: false })
    ok(same(h.board, old) && shorts(h.board) === 0 && h.applied === 0 && h.notes.some(n => /nicht übernommen/.test(n)), `nur eine Hälfte gewählt (ohne ${c.from} → ${c.to}): nichts geändert, Hinweis statt Kurzschluss`)
  }
}

console.log('Ringtausch über drei Netze und Kette mit neuem Namen')
{
  const b = boardOf(pinsOf({ 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'B', 'R4:1': 'B', 'R5:1': 'C', 'R6:1': 'C' }), ['A', 'B', 'C'], [{ net: 'B', layer: 'In1.Cu' }])
  const ring = { 'R1:1': 'B', 'R2:1': 'B', 'R3:1': 'C', 'R4:1': 'C', 'R5:1': 'A', 'R6:1': 'A' }, r = run(b, ring)
  ok(same(r.board, ring) && shorts(r.board) === 0 && wires(r.board) === 0, 'A → B → C → A: Verbindungen und Kupfer unverändert, nur die Namen wandern')
  const chain = { 'R1:1': 'B', 'R2:1': 'B', 'R3:1': 'C', 'R4:1': 'C', 'R5:1': 'D', 'R6:1': 'D' }, c = run(b, chain)
  ok(same(c.board, chain) && shorts(c.board) === 0 && wires(c.board) === 0, 'A → B → C → D ebenso')
  ok(c.board.nets[c.board.pours![0].net] === 'C', 'die Fläche von B heißt jetzt C')
  const last = renames(c.plan).find(x => x.to === 'D'), h = last && run(b, chain, { [last.id]: false })
  ok(!!h && netAt(h.board, 'R1') === 'A' && netAt(h.board, 'R3') === 'B' && netAt(h.board, 'R5') === 'C' && shorts(h.board) === 0, 'C → D abgewählt: C ist belegt, B und A bleiben deshalb auch stehen')
}

console.log('Zusammenlegen, trennen, Pin umhängen')
{
  const b = boardOf(pinsOf({ 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'B', 'R4:1': 'B' }), ['A', 'B'], [{ net: 'A', layer: 'In1.Cu' }])
  const m = { 'R1:1': 'B', 'R2:1': 'B', 'R3:1': 'B', 'R4:1': 'B' }, r = run(b, m)
  ok(same(r.board, m) && shorts(r.board) === 0 && r.board.nets[r.board.pours![0].net] === 'B', 'A geht in B auf: Kupfer und Fläche von A gehören zu B')
  ok(r.plan.notes.some(n => /A.*B.*ein Netz/.test(n)), 'das Zusammenlegen steht als Hinweis in der Liste')
  const two = run(b, { 'R1:1': 'X', 'R2:1': 'X', 'R3:1': 'X', 'R4:1': 'X' })
  ok(same(two.board, { 'R1:1': 'X', 'R3:1': 'X' }) && shorts(two.board) === 0 && two.plan.notes.some(n => /ein Netz/.test(n)), 'A und B gehen in ein neues Netz X auf')
  // R2 verlässt A: seine Stichleitung hängt über einen T-Abzweig an der Schiene von A – das Kupfer kann nicht mit
  const mv = run(b, { 'R1:1': 'A', 'R2:1': 'NEU', 'R3:1': 'B', 'R4:1': 'B' }), row = mv.plan.changes.find(c => c.kind === 'pads')
  ok(row?.kind === 'pads' && row.copper === 'conflict', 'R2 → NEU: der T-Abzweig wird erkannt, die Zeile meldet den Konflikt')
  ok(mv.notes.some(n => /R2:1.*Kurzschluss/.test(n)) && shorts(mv.board) > 0 && mv.board.tracks.every(t => mv.board.nets[t.net] !== 'NEU'), 'kein halb umbenanntes Kupfer; Hinweis und Regelprüfung zeigen den Kurzschluss')
  const del = run(b, { 'R1:1': 'X', 'R3:1': 'B', 'R4:1': 'B' })
  ok(renames(del.plan).length === 1 && netAt(del.board, 'R1') === 'X' && shorts(del.board) === 0, 'R2 aus dem Schaltplan gelöscht und entfernt: hält das Kupfer nicht am alten Netz fest')
  // Trennen: jede Hälfte hängt nur an der Fläche zusammen
  const half: Board = { ...b, tracks: b.tracks.filter(t => t.layer === 'F.Cu') }
  const sp = run(half, { 'R1:1': 'PGND', 'R2:1': 'AGND', 'R3:1': 'B', 'R4:1': 'B' })
  ok(same(sp.board, { 'R1:1': 'PGND', 'R2:1': 'AGND' }) && shorts(sp.board) === 0, 'A trennt sich in PGND und AGND: kein Kurzschluss')
  ok(/^[PA]GND$/.test(sp.board.nets[sp.board.pours![0].net]) && sp.notes.some(n => /Fläche/.test(n) && /In1\.Cu/.test(n)), 'die Fläche bleibt nicht am leeren Netz A hängen, der Hinweis nennt sie')
  // Zwei Pins, im Schaltplan beide offen, auf der Platine verbunden
  const op = run(b, { 'R1:1': '', 'R2:1': '', 'R3:1': 'B', 'R4:1': 'B' })
  ok(op.notes.some(n => /R1:1/.test(n) && /R2:1/.test(n) && /Kurzschluss/.test(n)), 'Verbindung im Schaltplan gelöscht, Leiterbahn noch da: wird gemeldet')
}

console.log('Anschlüsse, die der Schaltplan nicht kennt')
{
  const b = boardOf(pinsOf({ 'R1:1': 'GND', 'R2:1': 'GND', 'H1:1': 'GND', 'R3:1': 'B', 'R4:1': 'B' }), ['GND', 'B'], [{ net: 'GND', layer: 'In1.Cu' }])
  const want = { 'R1:1': 'MASSE', 'R2:1': 'MASSE', 'R3:1': 'B', 'R4:1': 'B' }, r = run(b, want)
  ok(renames(r.plan).length === 1 && netAt(r.board, 'H1') === 'MASSE' && shorts(r.board) === 0 && wires(r.board) === 0, 'GND → MASSE: das Befestigungsloch H1 bleibt an der Masse')
  ok(r.plan.notes.some(n => /H1\.1/.test(n)), 'der Hinweis nennt H1.1')
  const alone = boardOf(pinsOf({ 'U1:1': 'unconnected-(U1-Pad1)', 'R1:1': 'A', 'R2:1': 'A' }), ['unconnected-(U1-Pad1)', 'A'])
  ok(run(alone, { 'U1:1': '', 'R1:1': 'A', 'R2:1': 'A' }).plan.changes.length === 0, 'offener Pin allein in seinem Netz: keine Änderung zu melden')
}

console.log('Einstellungen je Netz')
{
  const rules: Partial<DesignRules> = {
    classes: [{ name: 'Netz', nets: ['L', 'N'], clearance: 3 }, { name: 'Bus', nets: ['D*'], clearance: 0.3 }], netCurrent: { L: 10 }, netColors: { L: '#ff0000' },
    lengthGroups: [{ name: 'g', nets: ['D1', 'CLK'], tol: 1 }], diffPairs: [{ name: 'USB', p: 'UP', n: 'UN', gap: 0.2 }]
  }
  const names = ['L', 'N', 'D1', 'CLK', 'UP', 'UN'], old = Object.fromEntries(names.flatMap((n, i) => [[`R${i}:1`, n], [`Q${i}:1`, n]]))
  const b: Board = { ...boardOf(pinsOf(old), names, [], [], rules), checks: [{ id: 'c1', q: 'V', target: { kind: 'net', net: 'L' }, nom: 230 }] }
  const to = (m: Record<string, string>) => Object.fromEntries(Object.entries(old).map(([k, n]) => [k, m[n] ?? n]))
  const cls = (x: Board, n: string) => netRules(x)[x.nets.indexOf(n)]?.cls
  const r = run(b, to({ L: 'L1', D1: 'MOSI', UP: 'USB_P', UN: 'USB_N' })).raw, q = r.rules!
  ok(cls(r, 'L1') === 'Netz' && cls(r, 'N') === 'Netz' && netRules(r)[r.nets.indexOf('L1')].clearance === 3, 'L → L1 behält die Netzklasse (3 mm Abstand)')
  ok(cls(r, 'MOSI') === 'Bus', 'D1 gehörte über das Muster D* zu Bus; MOSI bleibt in der Klasse')
  ok(q.netCurrent?.L1 === 10 && !('L' in q.netCurrent) && q.netColors?.L1 === '#ff0000', 'Netzstrom und Netzfarbe ziehen mit')
  ok(q.lengthGroups![0].nets.join() === 'MOSI,CLK' && q.diffPairs![0].p === 'USB_P' && q.diffPairs![0].n === 'USB_N', 'Längengruppe und Differenzpaar ziehen mit')
  ok(r.checks![0].target.kind === 'net' && r.checks![0].target.net === 'L1', 'Soll/Ist-Prüfung folgt dem Netz')
  // Tausch: Der Name trägt die Bedeutung – L bleibt Netzspannung, UP bleibt der Plusleiter
  const s = run(b, to({ L: 'CLK', CLK: 'L', UP: 'UN', UN: 'UP' })).raw
  ok(cls(s, 'L') === 'Netz' && cls(s, 'CLK') === '' && s.rules!.netCurrent?.L === 10 && s.rules!.diffPairs![0].p === 'UP', 'beim Tausch L ↔ CLK gelten Klasse und Strom weiter für den Namen L')
  // Zusammenlegen: das Netz ohne Klasse übernimmt sie, damit der Abstand nicht verloren geht
  const m = run(b, to({ L: 'CLK' })).raw
  ok(cls(m, 'CLK') === 'Netz' && m.rules!.netCurrent?.CLK === 10, 'L geht in CLK auf: Klasse und Strom gelten jetzt für CLK')
  // neues Netz spaltet sich ab: Hinweis auf die Klasse
  const f = run(b, { ...old, 'Q0:1': 'L_F' })
  ok(f.notes.some(n => /L_F/.test(n) && /Netzklasse/.test(n)), 'L_F spaltet sich von L ab: Hinweis auf die Netzklasse')
}

console.log('Bauformtausch und neue Bauteile bei abgewählten Zeilen')
{
  const b = boardOf(pinsOf({ 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'B', 'R4:1': 'B' }), ['A', 'B'])
  const want = { 'R1:1': 'A', 'R2:1': 'B', 'R3:1': 'X', 'R4:1': 'X', 'R9:1': 'X' }
  const nl = { ...listOf(want), parts: listOf(want).parts.map(p => ({ ...p, footprint: p.ref === 'R2' ? 'T:NEU' : p.ref === 'R9' ? 'T:P1' : '' })) }
  const fps = new Map([['T:NEU', part('REF**', [{ num: '1', x: 0, net: 0 }])], ['T:P1', part('REF**', [{ num: '1', x: 0, net: 0 }])]])
  const plan = ecoPlan(b, nl, fps), off = Object.fromEntries(plan.changes.filter(c => c.kind === 'pads' || c.kind === 'rename').map(c => [c.id, false]))
  const r = applyEco(b, emptySchematic(), nl, plan, off, {}, fps)
  ok(plan.changes.some(c => c.kind === 'footprint') && netAt(r.board, 'R2') === 'A', 'Bauform getauscht, Pad-Wechsel abgewählt: R2 bleibt an A')
  ok(netAt(r.board, 'R9') === 'B', 'neues Bauteil an X, Umbenennung B → X abgewählt: R9 hängt trotzdem am richtigen Netz (noch B)')
}

console.log('Kupfer an einem Bauteil zählen')
{
  const b = boardOf(pinsOf({ 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'A' }), ['A'])
  ok(copperCount(b, b.footprints.findIndex(f => f.ref === 'R2')) === 7, 'R2 hängt über den T-Abzweig an 4 Bahnen und 3 Vias: ' + copperCount(b, b.footprints.findIndex(f => f.ref === 'R2')))
}

console.log('Schaltplan direkt übernehmen (syncToBoard)')
{
  const b = boardOf(pinsOf({ 'R1:1': 'A', 'R2:1': 'A', 'R3:1': 'B', 'R4:1': 'B' }), ['A', 'B'], [{ net: 'A', layer: 'In1.Cu' }])
  const want = { 'R1:1': 'B', 'R2:1': 'B', 'R3:1': 'NEU', 'R4:1': 'NEU' }, r = syncToBoard(b, listOf(want), new Map()), rb = refillZones(r.board).board
  ok(same(rb, want) && shorts(rb) === 0 && wires(rb) === 0 && r.padsChanged === 4, `Leiterbahnen und Flächen ziehen mit: ${shorts(rb)} Kurzschlüsse, ${wires(rb)} offen, ${r.padsChanged} Pads geändert`)
}

// ---------- Würfeln ----------
let seed = 1
const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
const int = (n: number) => Math.floor(rnd() * n), pick = <T,>(a: T[]): T => a[int(a.length)]
const symDef = (n: number): LibSymbol => ({ name: 'P' + n, extends: '', props: { Reference: 'R', Value: 'P' + n }, units: 1, shapes: [], pins: Array.from({ length: n }, (_, i) => ({ num: String(i + 1), name: '~', type: 'passive', at: { x: i * 2.54, y: 0 }, rot: 270, len: 1.27, unit: 1, hidden: false })) })
/** Belegung: Pin → Name; „~3" = unbenanntes Netz (nur durch Drähte verbunden), leer = offen */
type Assign = Map<string, string>
interface Place { ref: string; n: number; x: number; y: number }
function schOf(places: Place[], a: Assign): Schematic {
  let s = emptySchematic()
  for (const p of places) s = addSymbol(s, 'T:P' + p.n, symDef(p.n), { x: p.x, y: p.y }, { ref: p.ref, value: '1', footprint: 'T:P' + p.n })
  const pos = new Map<string, { x: number; y: number }>()
  for (const y of s.symbols) for (const { pin, at } of symbolPins(s, y)) pos.set(y.ref + ':' + pin.num, at)
  const auto = new Map<string, string[]>()
  for (const [k, n] of a) { if (!n) continue; if (n[0] === '~') auto.set(n, [...(auto.get(n) ?? []), k]); else s = addLabel(s, pos.get(k)!, n) }
  for (const ks of auto.values()) for (let i = 1; i < ks.length; i++) s = { ...s, wires: [...s.wires, { a: pos.get(ks[i - 1])!, b: pos.get(ks[i])! }] }
  return s
}
const POOL = ['A', 'B', 'GND', '+5V', 'SIG', 'L1', 'OUT']
function mutate(a: Assign): Assign {
  const o = new Map(a), names = () => [...new Set([...o.values()].filter(Boolean))], swapAll = (m: Map<string, string>) => { for (const [k, v] of o) if (m.has(v)) o.set(k, m.get(v)!) }
  for (let n = 1 + int(3); n > 0; n--) {
    const ns = names(), neu = pick([...POOL, 'NEU' + int(3), '~' + (50 + int(3))]), k = pick([...o.keys()])
    const sh = [...ns].sort(() => rnd() - 0.5)
    switch (int(9)) {
      case 0: if (ns.length) swapAll(new Map([[pick(ns), neu]])); break                                              // umbenennen oder in ein vorhandenes Netz legen
      case 1: if (sh.length > 1) swapAll(new Map([[sh[0], sh[1]], [sh[1], sh[0]]])); break                            // tauschen
      case 2: { const r = sh.slice(0, 3 + int(2)); if (r.length > 2) swapAll(new Map(r.map((x, i) => [x, r[(i + 1) % r.length]]))); break } // Ring
      case 3: { const r = sh.slice(0, 3); swapAll(new Map(r.map((x, i) => [x, r[i + 1] ?? neu]))); break }            // Kette
      case 4: if (sh.length > 1) swapAll(new Map([[sh[0], sh[1]]])); break                                           // zusammenlegen
      case 5: if (ns.length) { const v = pick(ns); for (const [q, x] of o) if (x === v && rnd() < 0.5) o.set(q, neu) } break // trennen
      case 6: o.set(k, ns.length ? pick(ns) : neu); break                                                             // Pin umhängen
      case 7: o.set(k, ''); break                                                                                     // Pin offen
      case 8: o.set(k, neu); break
    }
  }
  return o
}
const wuerfe = +(process.argv[2] ?? 400)
const eq = (x: string, y: string) => x.toUpperCase() === y.toUpperCase()
let bad = 0, kinds = { rename: 0, pads: 0, conflict: 0, teil: 0 }
const complain = (n: number, what: string) => { if (bad++ < 12) console.log(`  FEHLER  Wurf ${n}: ${what}`) }
/** Stimmt das Kupfer? Pads einer Schiene, die alle im selben Netz liegen, dürfen keinen Kurzschluss zeigen; verschiedene müssen einen zeigen. */
function copperOk(n: number, tag: string, before: Board, after: Board, notes: string[]) {
  const groups = new Map<number, { f: Footprint; num: string }[]>()
  for (const f of before.footprints) for (const p of f.pads) if (p.net && before.tracks.some(t => t.layer === 'F.Cu' && t.a.x === p.at.x)) groups.set(p.net, [...(groups.get(p.net) ?? []), { f, num: p.num }])
  let mixed = false
  for (const [net, g] of groups) {
    // ein Prüfpunkt an einem offenen Pin verliert mit ihm das Netz – das ist eine Verbindung, keine zwei
    const ids = new Set(g.filter(({ f }) => !/^TP/.test(f.ref) || after.footprints.find(x => x.ref === f.ref)!.pads[0].net).map(({ f, num }) => { const p = after.footprints.find(x => x.ref === f.ref)!.pads.find(q => q.num === num)!; return p.net || f.ref + num }))
    if (ids.size > 1) { mixed = true; continue }
    const own = g.map(({ f, num }) => after.footprints.find(x => x.ref === f.ref)!.pads.find(q => q.num === num)!.net)[0]
    before.tracks.forEach((t, i) => { if (t.net === net && after.tracks[i].net !== own) complain(n, `${tag}: Bahn von ${before.nets[net]} liegt in ${after.nets[after.tracks[i].net]}, ihre Pads in ${after.nets[own]}`) })
    before.vias.forEach((t, i) => { if (t.net === net && after.vias[i].net !== own) complain(n, `${tag}: Via von ${before.nets[net]} liegt in ${after.nets[after.vias[i].net]}, seine Pads in ${after.nets[own]}`) })
  }
  const s = shorts(after)
  if (!mixed && s) complain(n, `${tag}: ${s} Kurzschlüsse, obwohl jede Schiene nur ein Netz berührt`)
  if (mixed && !s) complain(n, `${tag}: Kupfer verbindet verschiedene Netze, die Regelprüfung zeigt nichts`)
  if (mixed && !notes.some(x => /Kurzschluss/.test(x))) complain(n, `${tag}: Kupfer verbindet verschiedene Netze, kein Hinweis`)
  if (mixed) kinds.conflict++
}
console.log(`Würfeln: ${wuerfe} Schaltpläne, Änderungsliste anwenden, mit der Netzliste vergleichen`)
for (let n = 1; n <= wuerfe; n++) {
  seed = n * 7919
  const places: Place[] = Array.from({ length: 3 + int(5) }, (_, i) => ({ ref: 'R' + (i + 1), n: 1 + int(4), x: 25.4 + int(40) * 2.54, y: 12.7 + i * 12.7 }))
  const a: Assign = new Map()
  for (const p of places) for (let k = 1; k <= p.n; k++) { const r = rnd(); a.set(`${p.ref}:${k}`, r < 0.12 ? '' : r < 0.3 ? '~' + int(3) : pick(POOL)) }
  const s0 = schOf(places, a), n0 = buildNetlist(s0)
  // Platine zum ersten Schaltplan: gelegentlich ein Bauteil, das der Schaltplan nicht kennt, tote Netznamen, unverlegte Pads
  const open = (k: string) => rnd() < 0.5 ? '' : `unconnected-(${k})`
  const pins: Pin[] = [...n0.pinNet].map(([k, net]) => { const i = k.lastIndexOf(':'); return { ref: k.slice(0, i), num: k.slice(i + 1), net: net || open(k), routed: rnd() < 0.85 } })
  const used = [...new Set(pins.map(p => p.net).filter(Boolean))]
  if (used.length && rnd() < 0.3) pins.push({ ref: 'J9', num: '1', net: pick(used), routed: rnd() < 0.8 })
  const netNames = [...used, ...POOL.filter(x => !used.some(u => eq(u, x)) && rnd() < 0.3)]
  const pours = netNames.length ? ['In1.Cu', 'In2.Cu'].filter(() => rnd() < 0.5).map(layer => ({ layer, net: pick(netNames) })) : []
  const b0 = boardOf(pins, netNames, pours, used.length && rnd() < 0.4 ? [pick(used)] : [])
  if (shorts(b0)) { complain(n, 'Ausgangsplatine hat Kurzschlüsse (Fehler im Test)'); continue }
  const s1 = schOf(places, mutate(a)), n1 = buildNetlist(s1), plan = ecoPlan(b0, n1)
  const net = plan.changes.filter(c => c.kind === 'rename' || c.kind === 'pads')
  for (const c of net) kinds[c.kind as 'rename' | 'pads']++
  const refill = (x: Board) => x.pours?.length ? refillZones(x).board : x
  const r = applyEco(b0, s1, n1, plan, { 'remove:J9': false }, {}, new Map()), b1 = refill(r.board)
  const padsOf = (b: Board) => b.footprints.flatMap(f => f.pads.map(p => ({ k: f.ref + ':' + p.num, ref: f.ref, net: p.net, name: b.nets[p.net] })))
  const after = padsOf(b1), before = padsOf(b0)
  // 1) jeder Pad wie im Schaltplan; offen = ohne Netz oder allein im Netz
  for (const p of after) {
    const want = n1.pinNet.get(p.k)
    if (want === undefined) continue
    if (want ? !eq(p.name, want) : p.net !== 0 && after.some(q => q !== p && q.net === p.net && !/^TP/.test(q.ref))) complain(n, `${p.k} liegt in „${p.name}", der Schaltplan will „${want}"`)
  }
  // 2) jeder Name nur einmal
  const live = new Set([...b1.tracks, ...b1.vias, ...(b1.pours ?? []), ...after].map(x => x.net).filter(Boolean))
  if (new Set([...live].map(i => b1.nets[i].toUpperCase())).size !== live.size) complain(n, 'zwei benutzte Netze tragen denselben Namen')
  // 3) jede Änderung steht in der Liste
  after.forEach((p, i) => {
    const o = before[i]
    if (o.name === p.name || /^TP/.test(p.ref)) return
    const row = net.some(c => c.kind === 'rename' ? c.from === o.name && c.to === p.name : c.kind === 'pads' && (p.net ? c.net === p.name : c.net === '(ohne Netz)') && c.pads.some(q => q.ref + ':' + q.num === p.k && q.from === (o.name || '(ohne Netz)')))
    if (!row) complain(n, `${p.k}: ${o.name || '–'} → ${p.name || '–'} steht nicht in der Liste`)
  })
  // 4) Kupfer, 5) danach ist nichts mehr zu tun
  copperOk(n, 'alles', b0, b1, r.notes)
  const again = ecoPlan(b1, n1).changes.filter(c => c.kind === 'rename' || c.kind === 'pads')
  if (again.length) complain(n, 'nach dem Übernehmen bleibt etwas übrig: ' + JSON.stringify(again[0]))
  // nur umbenannt: am Kupfer hat sich nichts geändert, also auch nicht an den offenen Verbindungen
  if (net.length && net.every(c => c.kind === 'rename') && wires(b0) !== wires(b1)) complain(n, `nur umbenannt, aber ${wires(b0)} → ${wires(b1)} offene Verbindungen`)
  // 6) Teilauswahl: nie zwei Netze verbinden, die der Schaltplan trennt – außer an Pads, deren Zeile abgewählt wurde
  if (net.length > 1) {
    const choice: Record<string, boolean> = { 'remove:J9': false }
    for (const c of net) if (rnd() < 0.5) choice[c.id] = false
    const t = applyEco(b0, s1, n1, plan, choice, {}, new Map()), tb = refill(t.board), tp = padsOf(tb)
    kinds.teil++
    const rowOf = new Map(net.flatMap(c => c.kind === 'pads' ? c.pads.map(q => [q.ref + ':' + q.num, c.id] as const) : []))
    for (let i = 0; i < tp.length; i++) for (let j = 0; j < i; j++) {
      const p = tp[i], q = tp[j], sp = n1.pinNet.get(p.k), sq = n1.pinNet.get(q.k)
      if (!p.net || p.net !== q.net || before[i].net === before[j].net || sp === undefined || sq === undefined || (sp && eq(sp, sq))) continue
      const stayed = [[p, before[i]], [q, before[j]]].some(([x, o]) => rowOf.has(x.k) && x.name === o.name)
      if (!stayed) complain(n, `Teilauswahl verbindet ${p.k} und ${q.k} in „${p.name}", der Schaltplan trennt sie („${sp}", „${sq}")`)
    }
    copperOk(n, 'Teilauswahl', b0, tb, t.notes)
  }
}
ok(bad === 0, `${wuerfe} Würfe ohne Abweichung (${kinds.rename} Umbenennungen, ${kinds.pads} Pad-Zeilen, ${kinds.conflict}× Kupfer zwischen zwei Netzen gemeldet, ${kinds.teil} Teilauswahlen)`)

console.log('Neu durchnummerieren: Netznamen aus Bezeichnern im Ringtausch')
{
  bad = 0
  let rings = 0
  for (let n = 1; n <= wuerfe; n++) {
    seed = n * 104729
    const cnt = 3 + int(5), nums = Array.from({ length: cnt }, (_, i) => i + 1).sort(() => rnd() - 0.5)
    const places: Place[] = nums.map((r, i) => ({ ref: 'R' + r, n: 1 + int(4), x: 25.4 + int(40) * 2.54, y: 12.7 + i * 25.4 }))
    const a: Assign = new Map()
    for (const p of places) for (let k = 1; k <= p.n; k++) a.set(`${p.ref}:${k}`, rnd() < 0.75 ? '~' + int(5) : rnd() < 0.3 ? '' : pick(POOL))
    const s0 = schOf(places, a), n0 = buildNetlist(s0)
    const pins: Pin[] = [...n0.pinNet].map(([k, net]) => { const i = k.lastIndexOf(':'); return { ref: k.slice(0, i), num: k.slice(i + 1), net, routed: true } })
    const names = [...new Set(pins.map(p => p.net).filter(Boolean))]
    if (!names.length) continue
    const b0: Board = { ...boardOf(pins, names, [], [], { classes: names.map((x, i) => ({ name: 'K' + i, nets: [x] })), netCurrent: Object.fromEntries(names.map((x, i) => [x, i + 1])) }), schematic: s0 }
    const b1 = applyRenumber(b0, renumberPlan(s0)), n1 = buildNetlist(b1.schematic!)
    const moved = names.filter((x, i) => b1.nets[i + 1] !== x)
    if (moved.some(x => b1.nets.includes(x))) rings++
    for (const f of b1.footprints) for (const p of f.pads) { const w = n1.pinNet.get(f.ref + ':' + p.num); if ((w || '') !== b1.nets[p.net]) complain(n, `${f.ref}:${p.num} liegt in „${b1.nets[p.net]}", der Schaltplan sagt „${w}"`) }
    const nr = netRules(b1)
    names.forEach((x, i) => { if (nr[i + 1].cls !== 'K' + i || b1.rules!.netCurrent![b1.nets[i + 1]] !== i + 1) complain(n, `Klasse oder Strom von ${x} ging beim Umbenennen nach ${b1.nets[i + 1]} verloren`) })
    if (b1.tracks.some((t, i) => t.net !== b0.tracks[i].net)) complain(n, 'Kupfer hat das Netz gewechselt')
  }
  ok(bad === 0 && rings > 0, `${wuerfe} Würfe ohne Abweichung, davon ${rings} mit Namenstausch`)
}
{
  // Verdrängtes Bauteil nur auf der Platine: R9 im Schaltplan wird R1, das vorhandene R1 (nur Platine) weicht auf R10 aus
  const s = schOf([{ ref: 'R9', n: 1, x: 25.4, y: 25.4 }], new Map([['R9:1', 'A']]))
  const b: Board = { ...boardOf(pinsOf({ 'R9:1': 'A', 'R1:1': 'A' }), ['A'], [], [], { partClearance: { R1: 0.5, R9: 0.1 } }), schematic: s, checks: [{ id: 'c', q: 'V', target: { kind: 'pin', ref: 'R9', pad: '1' }, nom: 5 }] }
  const r = applyRenumber(b, renumberPlan(s)), pc = r.rules!.partClearance!
  const out = r.footprints.find(f => f.at.x === b.footprints.find(g => g.ref === 'R1')!.at.x)!.ref
  ok(r.footprints.length === 2 && out !== 'R1' && pc.R1 === 0.1 && pc[out] === 0.5 && !('R9' in pc), `eigener Abstand bleibt beim Bauteil: R9 → R1 ${pc.R1} mm, verdrängtes R1 → ${out} ${pc[out]} mm`)
  ok(r.checks![0].target.kind === 'pin' && r.checks![0].target.ref === 'R1', 'Soll/Ist-Prüfung an R9 zeigt danach auf R1')
}
{
  // Zwei Symbole „R?" sind zwei Bauteile: Bekämen beide dieselbe Nummer, wären ihre Netze vermischt
  const s = schOf([{ ref: 'R?', n: 1, x: 25.4, y: 25.4 }, { ref: 'R5', n: 1, x: 50.8, y: 25.4 }], new Map([['R5:1', 'A']]))
  const two: Schematic = { ...s, symbols: [...s.symbols, { ...s.symbols[0], at: { x: 76.2, y: 25.4 } }] }
  const p = renumberPlan(two), r = applyRenumber({ ...boardOf(pinsOf({ 'R5:1': 'A' }), ['A']), schematic: two }, p)
  ok(p.parts === 3 && r.schematic!.symbols.map(y => y.ref).join() === 'R1,R2,R3' && !buildNetlist(r.schematic!).issues.some(i => /doppelt/.test(i.text)) && r.footprints[0].ref === 'R2', 'zweimal R? bekommt zwei Nummern: ' + r.schematic!.symbols.map(y => y.ref).join())
  // Kopie von R1: Das Bauteil auf der Platine gehört zum ersten R1 und behält seinen Namen
  const c = schOf([{ ref: 'R1', n: 1, x: 25.4, y: 25.4 }], new Map([['R1:1', 'A']])), cc: Schematic = { ...c, symbols: [...c.symbols, { ...c.symbols[0], at: { x: 76.2, y: 25.4 } }] }
  const q = applyRenumber({ ...boardOf(pinsOf({ 'R1:1': 'A' }), ['A']), schematic: cc }, renumberPlan(cc))
  ok(q.schematic!.symbols.map(y => y.ref).join() === 'R1,R2' && q.footprints[0].ref === 'R1', 'Kopie von R1 wird R2, das Bauteil auf der Platine bleibt R1')
}

console.log(failed ? `\n${failed} FEHLER` : '\nNetzänderungen: alles in Ordnung')
process.exit(failed ? 1 : 0)
