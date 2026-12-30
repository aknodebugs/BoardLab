// Automatische Platzierung prüfen (braucht die Bibliothek):  npx tsx tests/place.ts [Bibliotheksordner]
// Echte Platinen aus Schaltungsbausteinen – keine Koordinaten von Hand: Bausteine einsetzen, Netzliste, auf die Platine,
// autoPlace. Danach GND-Fläche unten und routeAll; der Verlegegrad wird nur ausgegeben, nicht verlangt.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { KICAD_SYM_DIR, fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import { BLOCKS, blockSymbols, insertBlock, type CircuitBlock } from '../src/core/schematic/blocks'
import { buildNetlist, emptySchematic, type Schematic } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import { footprintBox, moveFootprint, rotateFootprint } from '../src/core/edit/edit'
import { fiducialFootprint } from '../src/core/edit/fiducials'
import { runDrc } from '../src/core/drc'
import { pointInPoly, rotate } from '../src/core/geom'
import { addPlanes } from '../src/core/edit/layers'
import { routeAll } from '../src/core/edit/routeAll'
import { checkLayout } from '../src/core/edit/copper'
import { netRules, rulesOf } from '../src/core/rules'
import { antennaArea, autoPlace, matingSide, placeBoxOf, placeGroups, seedOf } from '../src/core/design/place'
import type { Board, Footprint, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, KICAD_SYM_DIR))) { console.log('Bibliothek nicht gefunden – Test übersprungen: ' + lib); process.exit(0) }

const symCache = new Map<string, LibSymbol>()
function loadSym(id: string): LibSymbol {
  if (symCache.has(id)) return symCache.get(id)!
  const [l, name] = id.split(':')
  const dirFile = join(lib, KICAD_SYM_DIR, l + '.kicad_symdir', name + '.kicad_sym'), one = join(lib, KICAD_SYM_DIR, l + '.kicad_sym')
  let s = parseKicadSymbols(readFileSync(existsSync(dirFile) ? dirFile : one, 'utf8')).find(x => x.name === name)
  if (!s) throw new Error('Symbol fehlt: ' + id)
  if (s.extends) s = mergeExtends(s, loadSym(l + ':' + s.extends))
  symCache.set(id, s); return s
}
const fpCache = new Map<string, Footprint | null>()
const loadFp = (id: string): Footprint | null => {
  if (fpCache.has(id)) return fpCache.get(id)!
  const [l, n] = id.split(':'), f = join(lib, fpPath(l, n))
  const r = existsSync(f) ? parseKicadFootprint(readFileSync(f, 'utf8'), l).footprint : null
  fpCache.set(id, r); return r
}
const blk = (id: string) => BLOCKS.find(b => b.id === id)!
// Steckverbinder wie die generierten Blöcke der Planung (Klemme / Stiftleiste, Pins über Nummer)
const conn = (id: string, kind: 'klemme' | 'stift', nets: string[]): CircuitBlock => ({
  id, title: id, descr: '', notes: [],
  parts: [kind === 'klemme'
    ? { key: 'J', symbol: `Connector:Screw_Terminal_01x0${nets.length}`, value: 'Klemme', footprint: `TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-${nets.length}-5.08_1x0${nets.length}_P5.08mm_Horizontal`, at: [0, 0], board: [0, 0, 0] }
    : { key: 'J', symbol: `Connector_Generic:Conn_01x0${nets.length}`, value: 'Stiftleiste', footprint: `Connector_PinHeader_2.54mm:PinHeader_1x0${nets.length}_P2.54mm_Vertical`, at: [0, 0], board: [0, 0, 0] }],
  nets: nets.map((name, i) => ({ name, kind: /GND|^\+/.test(name) ? 'power' as const : 'port' as const, pins: [`J.${i + 1}`] }))
})
// ESP32 mit Port-Netzen auf freien GPIOs (wie plan.ts es macht)
const esp = (sig: Record<string, string>): CircuitBlock => ({ ...blk('esp32s3'), nets: [...blk('esp32s3').nets, ...Object.entries(sig).map(([name, pin]) => ({ name, kind: 'port' as const, pins: ['U.' + pin] }))] })

function build(list: [CircuitBlock, Record<string, string>?][]): Board {
  let s: Schematic = emptySchematic()
  for (const [b, rename] of list) s = insertBlock(s, b, new Map(blockSymbols(b).map(id => [id, loadSym(id)])), rename ?? {}).sch
  const nl = buildNetlist(s)
  const fps = new Map<string, Footprint>()
  for (const p of nl.parts) { const f = loadFp(p.footprint); if (f) fps.set(p.footprint, f) }
  const r = syncToBoard(emptyBoard('t'), nl, fps)
  if (r.missing.length) throw new Error('Footprints fehlen: ' + r.missing.map(m => m.footprint).join(', '))
  return { ...r.board, schematic: s }
}

const isConn = (f: Footprint) => /^J(?!P)/i.test(f.ref) || /Connector|TerminalBlock|USB/i.test(f.props.FootprintId ?? f.lib)
const isEsp = (f: Footprint) => /ESP32/i.test(f.props.FootprintId ?? f.lib)
const fabBox = (f: Footprint) => { const p = f.graphics.filter(g => /Fab$/.test(g.layer)).flatMap(g => { const s: any = g.shape; return [s.a, s.b, s.m, ...(s.pts ?? [])].filter(Boolean) }); return [Math.min(...p.map(q => q.x)), Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.x)), Math.max(...p.map(q => q.y))] }

function check(name: string, b0: Board, gap = 1.5, margin = 3) {
  console.log(name)
  const groups = placeGroups(b0)
  ok([...groups.keys()].some(k => k.includes(':')) && [...groups.values()].flat().length === b0.footprints.length, `${groups.size} Gruppen aus den Bausteinen, ${b0.footprints.length} Bauteile`)
  const t0 = Date.now()
  const r = autoPlace(b0, { gap, margin })
  const ms = Date.now() - t0
  const b = r.board, W = b.bbox.maxX - b.bbox.minX, H = b.bbox.maxY - b.bbox.minY
  ok(b.bbox.minX === 0 && b.bbox.minY === 0 && W === r.w && H === r.h && b.outline[0].length === 4, `Platine ${r.w} × ${r.h} mm ab 0,0 (${ms} ms)`)
  ok(r.outside.length === 0, 'nichts außerhalb' + (r.outside.length ? ': ' + r.outside.join(', ') : ''))
  // Gruppe je Bauteil
  const gOf = new Map<string, string>(); for (const g of r.groups) for (const ref of g.refs) gOf.set(ref, g.id)
  const edgeG = new Set(r.groups.filter(g => g.edge).map(g => g.id))
  const bad: string[] = []
  for (const f of b.footprints) {
    const [x0, y0, x1, y1] = placeBoxOf(f)   // Platzbedarf wie in autoPlace (Kantenteile ohne Hof jenseits der Steckseite)
    const m = edgeG.has(gOf.get(f.ref)!) ? -1 : margin - 0.01   // Kantengruppen dürfen bis an (Buchsenhof leicht über) die Kante
    if (x0 < m || y0 < m || x1 > W - m || y1 > H - m) bad.push(`${f.ref}[${[x0, y0, x1, y1].map(v => v.toFixed(1))}]`)
  }
  ok(!bad.length, `alle Bauteile in der Kontur abzüglich ${margin} mm Rand (Kantenteile bis an die Kante)` + (bad.length ? ': ' + bad.join(' ') : ''))
  let overlap = ''
  for (let i = 0; i < b.footprints.length; i++) for (let k = i + 1; k < b.footprints.length; k++) {
    const A = b.footprints[i], B = b.footprints[k]
    if (gOf.get(A.ref) === gOf.get(B.ref)) continue   // innerhalb eines Bausteins gilt dessen Anordnung
    const a = footprintBox(A), c = footprintBox(B), g = gap - 0.02
    if (a[0] < c[2] + g && a[2] + g > c[0] && a[1] < c[3] + g && a[3] + g > c[1]) overlap += ` ${A.ref}/${B.ref}`
  }
  ok(!overlap, `keine Überlappung zwischen Gruppen (footprintBox + ${gap} mm)` + overlap)
  const conns = b.footprints.filter(isConn)
  const far = conns.filter(f => { const x = footprintBox(f); return Math.min(Math.abs(x[0]), Math.abs(x[1]), Math.abs(W - x[2]), Math.abs(H - x[3])) > 1.5 })
  ok(conns.length > 0 && !far.length, `Steckverbinder an der Kante: ${conns.map(f => f.ref + '→' + r.groups.find(g => g.refs.includes(f.ref))?.edge).join(', ')}` + (far.length ? ' – zu weit weg: ' + far.map(f => f.ref).join(', ') : ''))
  const e = b.footprints.find(isEsp)
  if (e) {
    const fb = fabBox(e), pc = e.pads.reduce((s, p) => s + p.at.y, 0) / e.pads.length
    ok(Math.abs(fb[1]) < 0.3 && pc > (fb[1] + fb[3]) / 2, `Antenne des ESP32 an der Oberkante (Modul oben bei y=${fb[1].toFixed(2)})`)
  }
  const sum = b.footprints.reduce((s, f) => { const x = placeBoxOf(f); return s + (x[2] - x[0]) * (x[3] - x[1]) }, 0)
  ok(W * H <= 3 * sum, `Fläche ${(W * H).toFixed(0)} mm² ≤ 3 × Platzbedarf (placeBox) ${sum.toFixed(0)} mm² (${(W * H / sum).toFixed(2)}×)`)
  const again = autoPlace(b0, { gap, margin })
  ok(JSON.stringify(again.board.footprints.map(f => [f.ref, f.at, f.rot])) === JSON.stringify(b.footprints.map(f => [f.ref, f.at, f.rot])) && again.w === r.w, 'deterministisch (zweimal gleich)')
  const okRot = b.footprints.every(f => Math.abs(((f.rot % 90) + 90) % 90) < 1e-6)
  ok(okRot, 'nur Drehungen in 90°-Schritten')
  ok(b.footprints.every(f => f.rot >= 0 && f.rot < 360 && f.pads.every(p => p.rot >= 0 && p.rot < 360)), 'Drehungen normiert auf 0 … 359°')
  // Steckseite aus der Tabelle zeigt zur Kante der Gruppe
  const wrong: string[] = []
  for (const f of conns) {
    const t = matingSide(f), side = r.groups.find(g => g.refs.includes(f.ref))?.edge
    if (!t || !side) continue
    const d0 = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } }[t], d = rotate(d0, f.rot)
    const s = Math.abs(d.x) >= Math.abs(d.y) ? (d.x > 0 ? 'right' : 'left') : (d.y > 0 ? 'bottom' : 'top')
    if (s !== side) wrong.push(`${f.ref}: ${s} statt ${side}`)
  }
  ok(!wrong.length, 'Steckseite (Tabelle) zeigt nach außen' + (wrong.length ? ': ' + wrong.join(', ') : ''))
  if (e) {
    const ka = antennaArea(e)!, ks = (b.pourCutouts ?? []).filter(c => c.keepout)
    const fb = fabBox(e)
    ok(!!ka && ks.length === 1 && ks[0].layer === '*' && JSON.stringify(ks[0].poly) === JSON.stringify(ka), `Sperrbereich unter der Antenne auf allen Kupferlagen (${ka ? boxOfPts(ka).map(v => v.toFixed(2)).join(', ') : '–'})`)
    const kb = boxOfPts(ka)
    ok(Math.abs(kb[1] - fb[1]) < 1e-3 && kb[3] - kb[1] > 4 && kb[3] - kb[1] < 8 && e.pads.every(p => p.at.y > kb[3]), 'Sperrbereich = Antennenfeld des Moduls (bis zur Trennlinie, ohne Pads)')
    const again2 = autoPlace(b, { gap, margin })
    ok((again2.board.pourCutouts ?? []).filter(c => c.keepout).length === 1, 'erneutes autoPlace ersetzt den Sperrbereich (kein zweiter)')
  }
  return r
}

const boxOfPts = (p: Vec2[]) => [Math.min(...p.map(q => q.x)), Math.min(...p.map(q => q.y)), Math.max(...p.map(q => q.x)), Math.max(...p.map(q => q.y))]
/** Strecke a–b gegen offenes Rechteck (Liang-Barsky), um r aufgeweitet */
function segInBox(a: Vec2, c: Vec2, k: number[], r: number) {
  const x0 = k[0] - r, y0 = k[1] - r, x1 = k[2] + r, y1 = k[3] + r
  let t0 = 0, t1 = 1; const dx = c.x - a.x, dy = c.y - a.y
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]]) {
    if (p === 0) { if (q <= 0) return false; continue }
    const t = q / p; if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t } else { if (t < t0) return false; if (t < t1) t1 = t }
  }
  return t0 < t1
}
function route(name: string, b0: Board) {
  let b = addPlanes(b0, [{ layer: 'B.Cu', net: 'GND' }])
  const keep = (b.pourCutouts ?? []).filter(c => c.keepout).map(c => boxOfPts(c.poly))
  if (keep.length) {
    // Fläche: kein Rasterpunkt des Antennenfelds (0,05 mm innen) in einer gefüllten Zone auf B.Cu
    let hits = 0
    for (const k of keep) for (let i = 0; i <= 20; i++) for (let j = 0; j <= 10; j++) {
      const x = k[0] + 0.05 + (k[2] - k[0] - 0.1) * i / 20, y = k[1] + 0.05 + (k[3] - k[1] - 0.1) * j / 10
      for (const z of b.zones) if (z.layer === 'B.Cu' && z.filled && z.polys.some((pl, pi) => pointInPoly(x, y, pl) && !(z.holes?.[pi] ?? []).some(h => pointInPoly(x, y, h)))) hits++
    }
    const gnd = b.zones.filter(z => z.layer === 'B.Cu' && z.filled).length
    ok(gnd > 0 && hits === 0, `${name}: GND-Fläche auf B.Cu (${gnd} Zonen) spart das Antennenfeld aus` + (hits ? ` – ${hits} Punkte bedeckt` : ''))
  }
  const nr = netRules(b), rules = rulesOf(b)
  const before = checkLayout(b).airwires.length
  const r = routeAll(b, { width: n => nr[n]?.trackWidth ?? rules.trackWidth, via: { d: rules.viaDia, drill: rules.viaDrill }, passes: 3 })
  b = r.board
  const after = checkLayout(b).airwires.length
  if (keep.length) {
    const t = b.tracks.filter(t => keep.some(k => segInBox(t.a, t.b, k, t.w / 2 - 1e-3))), v = b.vias.filter(v => keep.some(k => segInBox(v.at, v.at, k, v.d / 2 - 1e-3)))
    ok(!t.length && !v.length, `${name}: keine Bahn und kein Via im Antennenfeld` + (t.length || v.length ? ` – ${t.length} Bahnen, ${v.length} Vias` : ''))
    const ko = runDrc(b).violations.filter(i => i.kind === 'keepout')
    ok(!ko.length, `${name}: DRC ohne Sperrbereich-Fehler` + (ko.length ? ': ' + ko.slice(0, 3).map(i => i.text).join('; ') : ''))
  }
  console.log(`  →  ${name}: verlegt ${before - after}/${before} Verbindungen (offen danach ${after}), ${b.tracks.length} Bahnen, ${b.vias.length} Vias, ${(r.ms / 1000).toFixed(1)} s`)
  return after
}

const results: string[] = []
// A: USB-C, LDO, ESP32, zwei LEDs
{
  const b = build([[blk('usbc')], [blk('ldo3v3'), { '+5V': 'VBUS' }], [esp({ LED1: 'IO4', LED2: 'IO5' })], [blk('led'), { LED: 'LED1' }], [blk('led'), { LED: 'LED2' }]])
  const r = check('A: USB-C + 3,3-V-Regler + ESP32 + 2 LEDs', b)
  results.push('A ' + route('A', r.board))
}
// B: dazu I²C mit Stiftleiste und CAN mit Klemme
{
  const b = build([[blk('usbc')], [blk('ldo3v3'), { '+5V': 'VBUS' }], [esp({ SDA: 'IO8', SCL: 'IO9', CAN_TX: 'IO5', CAN_RX: 'IO6', LED1: 'IO4' })], [blk('led'), { LED: 'LED1' }],
    [blk('i2c')], [conn('j_i2c', 'stift', ['+3V3', 'GND', 'SDA', 'SCL'])], [blk('can')], [conn('j_can', 'klemme', ['CANH', 'CANL', 'GND'])]])
  const r = check('B: USB-C + Regler + ESP32 + LED + I²C-Stiftleiste + CAN mit Klemme', b)
  results.push('B ' + route('B', r.board))
}
// C: ohne MCU – Klemmeneingang, Verpolschutz, Abwärtsregler, LED, Lastschalter mit Klemme
{
  const b = build([[conn('pwr_in', 'klemme', ['VIN_RAW', 'GND'])], [blk('revpol')], [blk('buck3v3')], [blk('led'), { LED: '+3V3' }], [conn('j_sw', 'stift', ['SW_IN', 'GND'])], [blk('lowside'), { V_LOAD: 'VIN' }], [conn('j_load', 'klemme', ['VIN', 'LOAD_N'])]])
  const r = check('C: Klemme + Verpolschutz + Abwärtsregler + LED + Lastschalter', b)
  results.push('C ' + route('C', r.board))
  // feste Platine (fit:false): bleibt gleich groß, alles liegt darin, Kantenteile an ihrer Kante
  const big = { ...b, ...{ outline: emptyBoard('x', 90, 70).outline, bbox: emptyBoard('x', 90, 70).bbox } }
  const r2 = autoPlace(big, { fit: false })
  ok(r2.w === 90 && r2.h === 70 && r2.board.bbox.maxX === 90 && r2.outside.length === 0, `fit:false – Platine bleibt 90 × 70, nichts außerhalb` + (r2.outside.length ? ': ' + r2.outside.join(', ') : ''))
  const j = r2.board.footprints.filter(isConn).map(footprintBox)
  ok(j.every(x => Math.min(Math.abs(x[0]), Math.abs(x[1]), Math.abs(90 - x[2]), Math.abs(70 - x[3])) <= 1.5), 'fit:false – Steckverbinder an der vorgegebenen Kante')
  const r3 = autoPlace(b, { seed: 3 })
  ok(r3.outside.length === 0 && JSON.stringify(r3.board.footprints.map(f => f.at)) !== JSON.stringify(autoPlace(b).board.footprints.map(f => f.at)), `seed ändert die Anordnung (${r3.w} × ${r3.h} mm)`)
}
// Regressionen aus dem Review
{
  console.log('Review-Regressionen')
  const b = build([[conn('pwr_in', 'klemme', ['VIN_RAW', 'GND'])], [blk('revpol')], [blk('buck3v3')], [blk('led'), { LED: '+3V3' }], [conn('j_sw', 'stift', ['SW_IN', 'GND'])], [blk('lowside'), { V_LOAD: 'VIN' }], [conn('j_load', 'klemme', ['VIN', 'LOAD_N'])]])
  // 1. seed: negativ, riesig, gebrochen, nicht endlich – kein Absturz, Startwert im Bereich
  const seeds = [-3, -1, -2147483647, 1e20, -1e20, 2.7, NaN, Infinity, -Infinity, 0]
  let crash = ''
  for (const sd of seeds) { try { const r = autoPlace(b, { seed: sd }); if (r.outside.length) crash += ` ${sd}:außerhalb` } catch (e) { crash += ` ${sd}:${(e as Error).message}` } }
  ok(!crash, 'seed negativ/groß/gebrochen/NaN/∞ ohne Absturz' + crash)
  const sv = [-3, 3, 1e20, -2147483647, 2147483647].map(seedOf)
  ok(sv.every(v => Number.isInteger(v) && v >= 1 && v < 2147483647) && sv[0] !== sv[1] && seedOf(0) === 0 && seedOf(NaN) === 0 && seedOf(Infinity) === 0 && seedOf(undefined) === 0, `seedOf normiert (−3 → ${sv[0]}, 3 → ${sv[1]})`)
  ok(JSON.stringify(autoPlace(b, { seed: -3 }).board.footprints.map(f => f.at)) === JSON.stringify(autoPlace(b, { seed: -3 }).board.footprints.map(f => f.at)), 'seed −3 deterministisch')
  // 2. Drehungen: vorgedreht um 270° (Summe > 360°) → trotzdem 0 … 359°
  let br = b; for (let i = 0; i < br.footprints.length; i++) br = rotateFootprint(br, i, 270)
  const rr = autoPlace(br)
  ok(rr.board.footprints.every(f => f.rot >= 0 && f.rot < 360 && f.pads.every(p => p.rot >= 0 && p.rot < 360) && f.texts.every(t => t.rot >= 0 && t.rot < 360)), `Drehungen normiert nach Vordrehung (${[...new Set(rr.board.footprints.map(f => f.rot))].join('/')}°)`)
  // 3. Passermarken/Prüfpunkte: an ihrer Ecke gehalten, Kollision gemeldet
  const bb = b.bbox
  const fid = (x: number, y: number, ref: string): Footprint => { const f = fiducialFootprint(); return { ...f, ref } }
  let bf: Board = { ...b, footprints: [...b.footprints, fid(0, 0, 'FID1'), fid(0, 0, 'FID2')] }
  bf = moveFootprint(bf, bf.footprints.length - 2, { x: bb.minX + 2, y: bb.minY + 2 })
  bf = moveFootprint(bf, bf.footprints.length - 1, { x: bb.maxX - 2, y: bb.maxY - 2 })
  const rf = autoPlace(bf), f1 = rf.board.footprints.find(f => f.ref === 'FID1')!, f2 = rf.board.footprints.find(f => f.ref === 'FID2')!
  ok(Math.abs(f1.at.x - 2) < 1e-6 && Math.abs(f1.at.y - 2) < 1e-6 && Math.abs(f2.at.x - (rf.w - 2)) < 1e-6 && Math.abs(f2.at.y - (rf.h - 2)) < 1e-6, `Passermarken bleiben an ihrer Ecke (${f1.at.x}/${f1.at.y}, ${f2.at.x}/${f2.at.y} bei ${rf.w} × ${rf.h})`)
  const parts = rf.board.footprints.filter(f => !/^FID/.test(f.ref)).map(placeBoxOf)
  const coll = (f: Footprint) => { const x = footprintBox(f); return parts.some(y => x[0] < y[2] && x[2] > y[0] && x[1] < y[3] && x[3] > y[1]) }
  ok([f1, f2].every(f => coll(f) === rf.outside.includes(f.ref)), `Passermarke auf einem Bauteil wird gemeldet, sonst nicht (outside: ${rf.outside.join(', ') || '–'})`)
  const rfx = autoPlace({ ...bf, outline: emptyBoard('x', 90, 70).outline, bbox: emptyBoard('x', 90, 70).bbox }, { fit: false })
  ok(JSON.stringify(rfx.board.footprints.filter(f => /^FID/.test(f.ref)).map(f => f.at)) === JSON.stringify(bf.footprints.filter(f => /^FID/.test(f.ref)).map(f => f.at)), 'fit:false – Passermarken bleiben unverändert')
  // 4. Steckseiten-Tabelle gegen die echten Footprints
  const side = (id: string) => { const f = loadFp(id); return f ? matingSide({ ...f, props: { ...f.props, FootprintId: id } }) : 'fehlt' }
  const exp: [string, string | null | undefined][] = [
    ['TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-3-5.08_1x03_P5.08mm_Horizontal', 'bottom'],
    ['TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1-2-3.81_1x02_P3.81mm_Horizontal', 'bottom'],
    ['Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12', 'bottom'],
    ['Connector_USB:USB_C_Receptacle_GCT_USB4115-03-C', null],
    ['Connector_BarrelJack:BarrelJack_Horizontal', 'left'],
    ['Connector_BarrelJack:BarrelJack_CUI_PJ-102AH_Horizontal', 'bottom'],
    ['Connector_BarrelJack:BarrelJack_CLIFF_FC681465S_SMT_Horizontal', undefined],
    ['RF_Module:ESP32-S3-WROOM-1', 'top'], ['RF_Module:ESP32-WROOM-32E', 'top'], ['RF_Module:ESP32-S3-WROOM-1U', undefined],
    ['Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical', undefined]]
  const bad = exp.filter(([id, s]) => side(id) !== s).map(([id, s]) => `${id}: ${side(id)} statt ${s}`)
  ok(!bad.length, `Steckseiten-Tabelle (${exp.length} Footprints)` + (bad.length ? ': ' + bad.join('; ') : ''))
  const tb = rr.board.footprints.find(f => /MKDS/.test(f.props.FootprintId ?? f.lib))!, tg = rr.groups.find(g => g.refs.includes(tb.ref))!
  const d = rotate({ x: 0, y: 1 }, tb.rot), tbs = Math.abs(d.x) >= Math.abs(d.y) ? (d.x > 0 ? 'right' : 'left') : (d.y > 0 ? 'bottom' : 'top')
  ok(tg.edge === tbs, `Klemme: Drahteinführung (+y lokal) zeigt zur Kante ${tg.edge} (${tbs})`)
  const u1 = loadFp('RF_Module:ESP32-S3-WROOM-1U')!
  ok(antennaArea({ ...u1, props: { FootprintId: 'RF_Module:ESP32-S3-WROOM-1U' } }) === null, 'ESP32-…-1U (Antennenstecker): kein Antennenfeld, keine Antennen-Gruppe')
  // Trennlinie des Feldes und Abstand zu den ersten Pads liegen beim C6 genau auf der Grenze: Rundung darf das Feld nicht verkürzen (Soll 5,4 mm)
  for (const [x, y] of [[0, 0], [20.6, 11]]) {
    const c6 = antennaArea(moveFootprint({ footprints: [{ ...loadFp('RF_Module:ESP32-C6-MINI-1')!, props: { FootprintId: 'RF_Module:ESP32-C6-MINI-1' } }] } as unknown as Board, 0, { x, y }).footprints[0])!, h = Math.max(...c6.map(p => p.y)) - Math.min(...c6.map(p => p.y))
    ok(Math.abs(h - 5.4) < 0.01, `ESP32-C6-MINI-1 bei ${x}/${y}: Antennenfeld reicht bis zur Trennlinie (${h.toFixed(1)} von 5,4 mm)`)
  }
  // Bausteine mit festen Plätzen: Sperrkonturen (F.CrtYd) dürfen sich nicht überlappen. Funkmodule haben eine Kontur mit Antennenflügeln und passen nicht in ein Rechteck
  const crt = (p: CircuitBlock['parts'][number]) => { const f = /^RF_Module/.test(p.footprint) ? null : loadFp(p.footprint), pts = (f?.graphics ?? []).filter(x => /CrtYd/.test(x.layer)).flatMap(x => x.shape.t === 'line' ? [x.shape.a, x.shape.b] : x.shape.t === 'poly' ? x.shape.pts : []).map(q => rotate(q, p.board[2])); return pts.length ? [Math.min(...pts.map(q => q.x)) + p.board[0], Math.min(...pts.map(q => q.y)) + p.board[1], Math.max(...pts.map(q => q.x)) + p.board[0], Math.max(...pts.map(q => q.y)) + p.board[1]] : null }
  const lap = BLOCKS.flatMap(k => { const l = k.parts.map(p => ({ k: p.key, b: crt(p) })); return l.flatMap((x, i) => l.slice(0, i).filter(z => x.b && z.b && Math.min(x.b[2], z.b[2]) - Math.max(x.b[0], z.b[0]) > 0.005 && Math.min(x.b[3], z.b[3]) - Math.max(x.b[1], z.b[1]) > 0.005).map(z => `${k.id}: ${z.k}/${x.k}`)) })
  ok(!lap.length, `Bausteine: keine überlappenden Plätze${lap.length ? ' – ' + lap.join(', ') : ''}`)
  const w1 = loadFp('RF_Module:ESP32-S3-WROOM-1')!, aa = antennaArea({ ...w1, props: { FootprintId: 'RF_Module:ESP32-S3-WROOM-1' } })!
  ok(JSON.stringify(boxOfPts(aa)) === JSON.stringify([-9, -12.75, 9, -6.75]), `Antennenfeld ESP32-S3-WROOM-1 lokal = Fab-Feld bis zur Trennlinie (${boxOfPts(aa).join(', ')})`)
  // 7. fit:false: Überschreiten wird bestraft, Prüfung gegen die echte Kontur
  const sizes: [number, number][] = [[26, 40], [24, 42], [50, 25], [52, 24]]   // (50 × 25 statt 48 × 24: Der Verpolschutz-MOSFET hat jetzt ein DPAK-Gehäuse) ohne Strafe ragten hier 1–3 Teile hinaus
  const fitted = sizes.map(([w, h]) => autoPlace({ ...b, outline: emptyBoard('x', w, h).outline, bbox: emptyBoard('x', w, h).bbox }, { fit: false }))
  ok(fitted.every((r, i) => r.w === sizes[i][0] && r.h === sizes[i][1] && r.outside.length === 0), 'fit:false – knappe Platinen in beiden Formaten: nichts außerhalb ' + fitted.map((r, i) => `${sizes[i].join('×')}:${r.outside.length}`).join(' '))
  const ring = emptyBoard('x', 90, 70), hole: Vec2[] = [{ x: 30, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 50 }, { x: 30, y: 50 }]
  const rh = autoPlace({ ...b, outline: [ring.outline[0], hole], bbox: ring.bbox }, { fit: false })
  const inHole = rh.board.footprints.filter(f => { const x = placeBoxOf(f); return x[0] < 60 && x[2] > 30 && x[1] < 50 && x[3] > 20 }).map(f => f.ref).sort()
  ok(inHole.length > 0 && JSON.stringify(inHole) === JSON.stringify([...rh.outside].sort()), `fit:false – Ausschnitt in der Kontur: Teile darin gemeldet (${rh.outside.join(', ')} / ${inHole.join(', ')})`)
}
console.log('\nVerlegt (offen danach): ' + results.join(' · '))
console.log(failed ? `\n${failed} FEHLER` : '\nPlatzierung: alles in Ordnung')
process.exit(failed ? 1 : 0)
