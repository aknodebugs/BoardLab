// Bestückungsliste prüfen: Mitte, Drehung (oben/unten), gemischte Teile, unbelegte Drehungen, Abgleich mit dem Katalog:  npx tsx tests/cpl.ts
// Der Kern ist eine Gegenrechnung wie beim Bestücker: Aus Mitte und Drehung der Liste wird die Katalog-Bauform (Nulllage von JLCPCB)
// auf die Platine gesetzt – oben wie unten müssen ihre Pads auf den Pads der Platine liegen, Nummer für Nummer.
import JSZip from 'jszip'
import type { Board, Footprint, Pad, Vec2 } from '../src/core/model'
import { rotate } from '../src/core/geom'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { cplCheckText, cplCorrection, cplParts, cplRow, cplToCheck, jlcCplCsv, learnCplZero } from '../src/core/export/jlc'
import { catalogFit, familyZero, isCatalogFootprint, isMixed, isPlaced, placementCenter } from '../src/core/export/cplZero'
import { baseMpn, bodyFamily } from '../src/core/export/partSpec'
import { isCoaxJack, isEdgeCoax } from '../src/core/parts/coax'
import { checkOrderedPart, lifecycleOf, polesOf, type CatalogPart } from '../src/core/export/orderedPart'
import { assemblyKind, orderCheck } from '../src/core/export/order'
import { fabPackage } from '../src/core/export/fabPackage'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) <= e

type P = [num: string, x: number, y: number, w: number, h: number, o?: { thru?: boolean; pin?: string; paste?: boolean }]
/** Bauteil aus Pads der Draufsicht (y nach unten) bauen und nach der Lage-Regel der Platine absetzen */
function part(ref: string, lib: string, pads: P[], o: Partial<Footprint> & { at?: Vec2; rot?: number; side?: 'top' | 'bottom' } = {}): Footprint {
  const at = o.at ?? { x: 50, y: 40 }, rot = o.rot ?? 0, side = o.side ?? 'top', S = side === 'top' ? 'F' : 'B'
  const mk = ([num, x, y, w, h, q]: P): Pad => {
    const local = { x, y: side === 'bottom' ? -y : y }, r = rotate(local, rot)
    return { num, type: q?.thru ? 'thru' : 'smd', shape: 'rect', at: { x: at.x + r.x, y: at.y + r.y }, local, rot, size: { x: w, y: h }, rratio: 0, net: 1, ...(q?.pin ? { pin: q.pin } : {}),
      layers: q?.thru ? ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] : [`${S}.Cu`, `${S}.Mask`, ...(q?.paste === false ? [] : [`${S}.Paste`])], ...(q?.thru ? { drill: { d: Math.min(w, h) * 0.6 } } : {}) }
  }
  return { ref, value: '', lib, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...o, at, rot, side, pads: pads.map(mk) }
}
const board = (...f: Footprint[]): Board => ({ ...emptyBoard('cpl'), source: 'kicad', nets: ['', 'A'], footprints: f })
/** Größte Abweichung, wenn die Katalog-Bauform nach der Zeile der Liste aufgesetzt wird (von oben bzw. von unten gesehen) */
function placed(b: Board, f: Footprint, cat: Footprint): number {
  const row = cplRow(b, f), c = placementCenter(cat); let worst = 0
  for (const q of cat.pads) {
    const r = rotate({ x: q.at.x - c.x, y: q.at.y - c.y }, row.rot)
    const at = { x: row.x + (row.side === 'bottom' ? -r.x : r.x), y: -row.y + r.y }
    worst = Math.max(worst, Math.min(...f.pads.filter(p => p.num === q.num).map(p => Math.hypot(p.at.x - at.x, p.at.y - at.y))))
  }
  return worst
}

// Bauformen: links die Zeichnung der Platinenbibliothek (Pin 1 oben links), rechts die Nulllage des Katalogs
const so8: P[] = [...[0, 1, 2, 3].map((i): P => [String(i + 1), -2.7, -1.905 + i * 1.27, 1.5, 0.6]), ...[0, 1, 2, 3].map((i): P => [String(i + 5), 2.7, 1.905 - i * 1.27, 1.5, 0.6])]
const so8Cat: P[] = [...[0, 1, 2, 3].map((i): P => [String(i + 1), -1.905 + i * 1.27, 2.7, 0.6, 1.5]), ...[0, 1, 2, 3].map((i): P => [String(i + 5), 1.905 - i * 1.27, -2.7, 0.6, 1.5])]
const sot23: P[] = [['1', -1, -0.95, 0.9, 0.8], ['2', -1, 0.95, 0.9, 0.8], ['3', 1, 0, 0.9, 0.8]]
const sot23Cat: P[] = [['1', 1, 0.95, 0.9, 0.8], ['2', 1, -0.95, 0.9, 0.8], ['3', -1, 0, 0.9, 0.8]]
const sot223: P[] = [['1', -3.15, -2.3, 2, 1.5], ['2', -3.15, 0, 2, 1.5], ['3', -3.15, 2.3, 2, 1.5], ['2', 3.15, 0, 2, 3.8]]
const sot223Cat: P[] = [['1', 3.15, 2.3, 2, 1.5], ['2', 3.15, 0, 2, 1.5], ['3', 3.15, -2.3, 2, 1.5], ['2', -3.15, 0, 2, 3.8]]
const two = (d = 0.8, a = '1', b = '2'): P[] => [[a, -d, 0, 0.8, 0.9], [b, d, 0, 0.8, 0.9]]

console.log('Gegenrechnung: Katalog-Bauform nach der Liste aufgesetzt')
for (const [name, lib, own, cat] of [['SO-8', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', so8, so8Cat], ['SOT-23', 'Package_TO_SOT_SMD:SOT-23', sot23, sot23Cat], ['SOT-223 (Fahne = Pin 2)', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2', sot223, sot223Cat]] as const) {
  let worst = 0
  for (const side of ['top', 'bottom'] as const) for (const rot of [0, 30, 45, 90, 180, 270, -90]) { const f = part('U1', lib, [...own], { side, rot }); worst = Math.max(worst, placed(board(f), f, part('X', 'X', [...cat], { at: { x: 0, y: 0 } }))) }
  ok(worst < 1e-3, `${name}: oben und unten in 7 Drehungen deckungsgleich (größte Abweichung ${worst.toFixed(4)} mm)`)
}
{
  const f = part('U1', 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', so8, { side: 'bottom', rot: 90 })
  ok(cplRow(board(f), f).rot === 0, 'Unterseite: 180° − 90° + 270° = 0° (R(θ)·Sy von unten gesehen = R(180° − θ))')
  const alt = part('U2', 'IPC:SOIC127P600X175-8N', so8Cat, { rot: 90 })
  ok(cplRow(board(alt), alt).rot === 90 && cplCorrection(board(alt), alt).sure, 'Bibliothek mit derselben Nulllage wie der Katalog: kein Versatz – die Pads zählen, nicht der Name')
  const odd = part('U3', 'IPC:SOIC-8', so8.map(([n, x, y, w, h]): P => [n, -x, y, w, h]))
  ok(!cplCorrection(board(odd), odd).sure, 'spiegelbildlich nummerierte Bauform wird zum Prüfen gemeldet')
}

console.log('Mitte aus den Pads')
{
  // Bezugspunkt an Pin 1, Reihe von 4 Pads im Abstand 2: Mitte liegt 3 mm daneben
  const row4: P[] = [0, 1, 2, 3].map((i): P => [String(i + 1), i * 2, 0, 1, 1])
  for (const [rot, side, x, y] of [[0, 'top', 53, 40], [90, 'top', 50, 37], [90, 'bottom', 50, 37], [180, 'bottom', 47, 40]] as const) {
    const f = part('J1', 'x:Leiste', row4, { rot, side }), r = cplRow(board(f), f)
    ok(near(r.x, x) && near(r.y, -y), `Bezugspunkt an Pin 1, ${rot}° ${side === 'top' ? 'oben' : 'unten'}: Mitte ${r.x.toFixed(2)} / ${r.y.toFixed(2)}`)
  }
  // schräg: gemessen wird im Raster des Bauteils, sonst verschiebt sich die Mitte ungleicher Pads
  const s = part('U1', 'x:schief', [['1', -2, 0, 1, 1], ['2', 2, 1, 1, 3]], { rot: 45 }), c = rotate({ x: 0, y: 1 }, 45)
  ok(near(placementCenter(s).x, 50 + c.x) && near(placementCenter(s).y, 40 + c.y), 'bei 45° dieselbe Stelle am Bauteil wie bei 0°')
  ok(/^J1,,Leiste,53\.0000mm,-40\.0000mm,/m.test(jlcCplCsv(board(part('J1', 'x:Leiste', row4)))), 'Zeile der Datei trägt die Mitte')
}

console.log('SMD und Durchsteck gemischt')
{
  const usb: P[] = [['A1', -3, -3, 0.3, 1], ['A4', -1, -3, 0.3, 1], ['B1', 3, -3, 0.3, 1], ['SH', -4.3, -2, 1, 2, { thru: true }], ['SH', 4.3, -2, 1, 2, { thru: true }], ['SH', -4.3, 2, 1, 2, { thru: true }], ['SH', 4.3, 2, 1, 2, { thru: true }]]
  const j = part('J1', 'x:USB_C_Buchse', usb, { tht: true })
  const to220 = part('U2', 'x:TO-220-3_Horizontal', [['1', -2.54, 0, 1.8, 1.8, { thru: true }], ['2', 0, 0, 1.8, 1.8, { thru: true }], ['3', 2.54, 0, 1.8, 1.8, { thru: true }], ['2', 0, -8, 10, 8]], { tht: true })
  const pins = part('J2', 'x:PinHeader', [['1', 0, 0, 1.7, 1.7, { thru: true }], ['2', 2.54, 0, 1.7, 1.7, { thru: true }]], { tht: true })
  const qfn = part('U3', 'Package_DFN_QFN:QFN-16', [...so8, ['9', 0, 0, 2, 2], ['9', 0.5, 0.5, 0.5, 0.5, { thru: true }]])
  const b = board(j, to220, pins, qfn)
  ok(cplParts(b).map(f => f.ref).join() === 'J1,U3', 'Buchse mit Durchsteck-Laschen steht in der Liste; TO-220 mit Kühlfläche und Stiftleiste nicht')
  ok(jlcCplCsv(b).includes('\r\nJ1,') && assemblyKind(j) === 'smd' && assemblyKind(to220) === 'hand', 'Bestellampel zählt gleich')
  ok(isMixed(j) && !isMixed(qfn) && !isMixed(pins) && isPlaced(qfn), 'Wärme-Vias unter dem Mittelpad machen ein QFN nicht zum gemischten Teil')
  ok(orderCheck(b).items.some(i => /gemischt/.test(i.title) && i.refs?.join() === 'J1' && /Handlötung/.test(i.detail)), 'Ampel nennt das gemischte Teil und die Handlötung')
}

console.log('Unbelegte Drehung')
{
  const r = part('R1', 'Resistor_SMD:R_0603_1608Metric', two()), rv = part('R2', 'x:RES_hochkant', [['1', 0, 0.8, 0.9, 0.8], ['2', 0, -0.8, 0.9, 0.8]], { rot: 90 })
  const d = part('D1', 'Diode_SMD:D_SMA', two(2)), led = part('D2', 'x:LED0603', two()), x = part('J1', 'x:Sonderstecker', so8.slice(0, 5)), ee = part('U1', 'EasyEDA:SOT-23-5_L2.9-W1.6-P0.95-LS2.8-BL', so8Cat.slice(0, 5))
  const so = part('U2', 'Package_SO:SOIC-8', so8), bi = part('D3', 'Diode_SMD:D_SMA', two(2, '1', '2').map(([n, a, y, w, h]): P => [n, a, y, w, h, { pin: 'A' + n }]))
  const b = board(r, rv, d, led, x, ee, so, bi)
  const list = cplToCheck(b).flatMap(g => g.refs).sort().join()
  ok(list === 'D1,D2,J1', `zum Prüfen gemeldet: ${list} – Widerstand, Zweirichtungs-Diode, SO-8 und Katalog-Bauform nicht`)
  ok(cplRow(b, rv).rot % 180 === 0 && cplRow(b, r).rot === 0, 'hochkant gezeichneter Widerstand bei 90° liegt in der Liste waagrecht')
  const o = orderCheck(b), it = o.items.find(i => i.id === 'rotation-check')
  ok(it?.level === 'warn' && it.refs?.join() === 'D1,D2,J1', 'Bestellampel: gelb mit Bezeichnern')
  ok(/D1/.test(cplCheckText(b)) && /D_SMA/.test(cplCheckText(b)) && cplCheckText(board(r, so)) === '', 'Begleittext nur, wenn etwas zu prüfen ist')
  const own = { ...board(d), cplRot: { D_SMA: 180 } }
  ok(cplToCheck(own).length === 0 && cplRow(own, d).rot === 180, 'von Hand gesetzt gilt als geprüft')
}
{
  const sq = (b: Board): Board => ({ ...b, outline: [[{ x: 30, y: 20 }, { x: 70, y: 20 }, { x: 70, y: 60 }, { x: 30, y: 60 }]], bbox: { minX: 30, minY: 20, maxX: 70, maxY: 60 }, nets: ['', 'A'] })
  const f1 = await fabPackage(sq(board(part('D1', 'Diode_SMD:D_SMA', two(2)))), { dx: 0.2 }), f2 = await fabPackage(sq(board(part('R1', 'Resistor_SMD:R_0603_1608Metric', two()))), { dx: 0.2 })
  const n = f1.files.find(f => /_CPL_bitte_pruefen\.txt$/.test(f)), t = n ? await (await JSZip.loadAsync(f1.zip)).file(n)!.async('string') : ''
  ok(/D1/.test(t) && /Kathode/.test(t), 'Fertigungspaket legt den Hinweis neben die Bestückungsliste')
  ok(!f2.files.some(f => /pruefen/.test(f)), 'ohne offene Drehung kein Zettel')
}

console.log('Abgleich mit der Katalog-Bauform der LCSC-Nummer')
{
  const cat = (pads: P[]) => part('', 'Katalog', pads, { at: { x: 0, y: 0 } })
  const d = part('D1', 'Diode_SMD:D_SMA', two(2), { props: { LCSC: 'C1000001' } }), KA = [{ num: '1', name: 'K' }, { num: '2', name: 'A' }], AK = [{ num: '1', name: 'A' }, { num: '2', name: 'K' }]
  ok(catalogFit(board(d), d, cat(two(2)), KA).deg === 0 && catalogFit(board(d), d, cat(two(2)), AK).deg === 180, 'Diode: die Kathode zählt, nicht die Pad-Nummer (Katalog mit Pad 1 = Anode → 180°)')
  ok(!catalogFit(board(d), d, cat(two(2))).sure, 'ohne Pinnamen im Katalog bleibt die Diode offen')
  const b1 = learnCplZero(board(d), { C1000001: { footprint: cat(two(2)), pins: AK } })
  ok(cplToCheck(b1).length === 0 && cplRow(b1, d).rot === 180 && cplCorrection(b1, d).from === 'katalog', 'gemerkter Abgleich gilt danach ohne Netz')
  ok(learnCplZero(b1, { C1000001: { footprint: cat(two(2)), pins: AK } }) === b1, 'nichts Neues: dieselbe Platine')
  ok(cplToCheck({ ...b1, footprints: [{ ...d, props: { LCSC: 'C1000002' } }] }).length === 1, 'andere Nummer: wieder offen')
  const five: P[] = [['1', -1.1, -0.95, 1, 0.6], ['2', -1.1, 0, 1, 0.6], ['3', -1.1, 0.95, 1, 0.6], ['4', 1.1, 0.95, 1, 0.6], ['5', 1.1, -0.95, 1, 0.6]]
  const turnP = (p: P[], deg: number): P[] => p.map(([n, x, y, w, h]) => { const r = rotate({ x, y }, deg); return [n, r.x, r.y, deg % 180 ? h : w, deg % 180 ? w : h] })
  const u = part('U1', 'Package_TO_SOT_SMD:SOT-23-5', five, { props: { LCSC: 'C1000003' } })
  ok(!familyZero(board(u), u).sure, 'SOT-23-5 ohne Katalog: zum Prüfen')
  ok([0, 90, 180, 270].every(k => { const r = catalogFit(board(u), u, cat(turnP(five, k))); return r.sure && r.deg === (360 - k) % 360 }), 'SOT-23-5 mit Katalog: jede der vier Nulllagen wird erkannt')
  // Belegung: gleiche Pads, anderes Bein am Gate
  const q = part('Q1', 'Package_TO_SOT_SMD:SOT-23', sot23.map(([n, x, y, w, h]): P => [n, x, y, w, h, { pin: { 1: 'G', 2: 'S', 3: 'D' }[n] }]), { props: { LCSC: 'C1000004' } })
  const names = (s: string) => [...s].map((c, i) => ({ num: String(i + 1), name: c }))
  ok(checkOrderedPart(board(q), q, { footprint: cat(sot23Cat), pins: names('GSD') }).issues.length === 0, 'Transistor mit gleicher Belegung: keine Meldung')
  const bad = checkOrderedPart(board(q), q, { footprint: cat(sot23Cat), pins: names('SGD') }).issues
  ok(bad.length === 1 && bad[0].kind === 'pinout' && bad[0].level === 'stop' && /Pad 1: hier G, im Katalog S/.test(bad[0].text), `vertauschte Beine: ${bad[0]?.text}`)
}

{ // Namen des EasyEDA-Katalogs in beiden Schreibweisen; Namen anderer Bibliotheken nicht
  const cat = (n: string) => isCatalogFootprint(undefined, part('X1', n, two()))
  ok(cat('EasyEDA:USB-C_SMD-TYPE-C-31-M-12_1') && cat('EasyEDA:USB-C-SMD_TYPE-C-31-M-12') && cat('EasyEDA:SMA-TH_KH-SMA') && !cat('Connector_USB:USB_C_Receptacle_GCT_USB4105') && !cat('Lib:Stecker_SMD-2'), 'Katalog-Bauformen am Namen erkannt, auch „USB-C_SMD-…"')
}
console.log('Bestelltes Teil gegen Platine')
{
  const kinds = (f: Footprint, p: CatalogPart) => checkOrderedPart(undefined, f, p).issues.map(i => `${i.kind}/${i.level}`).join()
  const c = (value: string, lib = 'Capacitor_SMD:C_0603_1608Metric') => part('C1', lib, two(), { value }), cc = (descr: string, pkg = '0603'): CatalogPart => ({ descr, pkg, category: 'Ceramic Capacitors' })
  ok(kinds(c('100n'), cc('100nF ±10% 50V Ceramic Capacitor X7R 0603')) === '' && kinds(c('0.1uF/50V X7R'), cc('100nF ±10% 50V Ceramic Capacitor X7R 0603')) === '', 'passender Kondensator in beiden Schreibweisen')
  ok(kinds(c('100n'), cc('100pF ±5% 50V Ceramic Capacitor C0G 0603')) === 'value/stop', '100 nF gegen 100 pF: rot')
  ok(kinds(c('50n'), cc('47nF ±10% 50V Ceramic Capacitor X7R 0603')) === 'value/warn', 'nächster Normwert (50 → 47 nF): gelb')
  ok(kinds(c('10u/25V'), cc('10uF ±10% 10V Ceramic Capacitor X5R 0603')) === 'voltage/stop' && kinds(c('10u/10V'), cc('10uF ±10% 25V Ceramic Capacitor X5R 0603')) === '', 'zu wenig Nennspannung: rot, mehr ist recht')
  ok(kinds(c('1u X7R'), cc('1uF ±10% 25V Ceramic Capacitor X5R 0603')) === 'grade/warn', 'X7R verlangt, X5R bestellt: gelb')
  ok(kinds(c('100n'), cc('100nF ±10% 50V Ceramic Capacitor X7R 0402', '0402')) === 'package/stop', '0603 gegen 0402: rot')
  const r = part('R1', 'Resistor_SMD:R_2512_6332Metric', two(3), { value: '10mΩ 2W' }), rc: CatalogPart = { descr: '±1% 1W 10mΩ 2512 Chip Resistor', pkg: '2512', category: 'Chip Resistor - Surface Mount' }
  ok(kinds(r, rc) === 'grade/stop', 'zu wenig Leistung: rot')
  const u = part('U1', 'Package_SO:SOIC-8', so8, { value: 'LM358' })
  ok(kinds(u, { descr: 'Operational Amplifier', pkg: 'SOP-8', category: 'Operational Amplifier' }) === '' && kinds(u, { descr: 'Operational Amplifier', pkg: 'SOP-14', category: 'Operational Amplifier' }) === 'package/stop', 'SOIC-8 = SOP-8, aber nicht SOP-14')
  ok(kinds(u, { descr: 'Amplifier Through Hole', pkg: 'DIP-8', category: 'Operational Amplifier' }) === 'mount/stop', 'DIP-Teil auf SMD-Pads: rot')
  ok(kinds({ ...u, props: { MPN: 'LM358DR' } }, { mpn: 'LM358DR2G', pkg: 'SOIC-8', category: 'x' }) === '' && kinds({ ...u, props: { MPN: 'LM358DR' } }, { mpn: 'TL072CDR', pkg: 'SOIC-8', category: 'x' }) === 'mpn/warn', 'andere Herstellernummer: gelb')
  // Speicherausbau eines Moduls, unklare Zahl gelöteter Pads, SMD-Teil auf Durchsteck-Pads
  const esp = (value: string, mpn: string, props = {}) => kinds(part('U1', 'x:ESP32-S3-WROOM-1', so8, { value, props }), { mpn, pkg: 'SMD-41P', category: 'WiFi Modules' })
  ok(esp('ESP32-S3-WROOM-1-N8', 'ESP32-S3-WROOM-1-N8R8') === 'mpn/warn' && esp('ESP32-S3', 'ESP32-S3-WROOM-1-N8R8', { MPN: 'ESP32-S3-WROOM-1-N8' }) === 'mpn/warn' && esp('ESP32-S3-WROOM-1-N8R8', 'ESP32-S3-WROOM-1-N8R8') === '' && esp('ESP32-S3-WROOM-1', 'ESP32-S3-WROOM-1-N8R8') === '', 'ESP32-Modul: N8 ist nicht N8R8, ohne Angabe keine Meldung')
  const ten = part('U1', 'x:SO-8-EP', [...so8, ['9', 0, 0, 1, 1], ['10', 0, 1.5, 1, 1]] as P[], { value: 'LM358' }), at8 = { descr: 'Operational Amplifier', pkg: 'SOP-8', category: 'Operational Amplifier' }
  ok(checkOrderedPart(undefined, ten, at8).missing.includes('package') && !checkOrderedPart(undefined, u, at8).missing.includes('package'), '10 gelötete Pads gegen SOP-8: Gehäuse gilt als nicht geprüft, nicht als passend')
  const holes = part('U1', 'x:Stift', so8, { value: 'X' }); holes.pads = holes.pads.map(q => ({ ...q, type: 'thru' as const, drill: { d: 0.8 } }))
  ok(['SOP-8', 'TSOT-23-8', 'TQFP-8', 'VQFN-8', 'TO-252', '0603'].every(pkg => kinds(holes, { descr: 'x', pkg, category: 'x' }).includes('mount/stop')) && !['DIP-8', 'TO-220', 'SIP-8'].some(pkg => kinds(holes, { descr: 'x', pkg, category: 'x' }).includes('mount')), 'SMD-Gehäuse auf Durchsteck-Pads: rot, auch TSOT, TQFP, TO-252 und 0603')
  ok(checkOrderedPart(undefined, c('blau'), cc('100nF 0603')).missing.includes('value'), 'unlesbarer Wert gilt als nicht geprüft')
  ok(polesOf('SOT-23') === 3 && polesOf('SOT-23-5') === 5 && polesOf('LQFP-48(7x7)') === 48 && polesOf('TSSOP-20') === 20 && polesOf('SOT-223') === undefined && polesOf('QFN-32-EP(4x4)') === 32, 'Polzahl aus dem Gehäusenamen')
  // Dioden heißen in ihrem Gehäuse wie Koaxbuchsen (SMA, SMB): Ein bedrahtetes Teil auf ihren Pads bleibt falsch, die Buchse an der Kante nicht
  const diode = (ref: string, lib: string, value: string) => ['DO-41', 'DO-15', 'Plugin'].map(pkg => kinds(part(ref, lib, two(2), { value }), { descr: 'x', pkg, category: 'x' })).join('|')
  ok([['D1', 'Diode_SMD:D_SMA', 'SMAJ5.0A'], ['D1', 'Diode_SMD:D_SMB', 'SMBJ12A'], ['Q7', 'Diode_SMD:D_SMA', 'SS14'], ['D2', 'EasyEDA:SMA_L4.3-W2.6-LS5.2-RD', 'SS14']].every(([r, l, x]) => diode(r, l, x) === 'mount/stop|mount/stop|mount/stop'), 'bedrahtete Diode auf SMA- und SMB-Platz: rot')
  const jack = part('J1', 'Connector_Coaxial:SMA_Amphenol_132289_EdgeMount', [['1', 0, 0, 1, 4], ['2', -4, 0, 1, 4], ['2', 4, 0, 1, 4]], { value: 'SMA' })
  ok(kinds(jack, { descr: 'SMA Connector', pkg: 'Plugin', category: 'RF Connectors' }) === '' && isCoaxJack(jack), 'SMA-Buchse für die Platinenkante („Plugin" im Katalog): keine Meldung')
  // eine Frage, eine Antwort: Verlegebewertung und Bestellprüfung urteilen gleich
  const three: P[] = [['1', 0, 0, 1, 1], ['2', -2, 0, 1, 1], ['2', 2, 0, 1, 1]], coax = (ref: string, lib: string, value: string, pads = three) => isCoaxJack(part(ref, lib, pads, { value }))
  ok(coax('J1', 'Connector_Coaxial:U.FL_Hirose_U.FL-R-SMT-1_Vertical', 'U.FL') && coax('J2', 'EasyEDA:RPSMA-KE', 'RPSMA') && coax('J3', 'x:RP-SMA', 'Antenne') && coax('RF1', 'EasyEDA:SMA-TH', 'SMA', two(2)) && coax('U5', 'x:BNC', 'Eingang', two(2)) && coax('X1', 'x:K-2.92', '2.92mm'), 'Koaxbuchse erkannt: U.FL, RP-SMA, BNC, 2,92 mm, auch mit einem Schirmpad')
  ok(!coax('Q7', 'Diode_SMD:D_SMA', 'SS14') && !coax('LED1', 'x:SMA', 'x') && !coax('U5', 'EasyEDA:SMA_L4.3-W2.6-LS5.2-RD', 'SS14', two(2)) && !coax('D1', 'x:SMB', 'SS34') && !coax('J1', 'x:SMAJ', 'SMAJ5.0A') && !coax('J4', 'x:SMART_CARD', 'Karte'), 'Dioden in SMA und SMB sind keine Buchse')
  ok(!coax('R1', 'Resistor_SMD:R_0603_1608Metric', '2.92k', two(2)) && !coax('U1', 'Package_QFP:LQFP-100_SMD', 'MCXN947') && !coax('U2', 'Package_SO:SOIC-8_SMD', 'SMB347') && !coax('U3', 'x:SOT-23_SMD', 'SMP1302') && !coax('J9', 'PinHeader_1x04_SMD', 'SMB CLK/DAT') && !coax('U4', 'x:SOT_SMD', 'SMBT3904') && coax('E1', 'EasyEDA:SMA-SMD_EDGE', 'SMA-KE', two(2)), 'Zahlenwerte, Bausteine und der SMBus sind keine Koaxbuchse')
  ok(!coax('J1', 'x:USB-C', 'USB-C IPX7') && !coax('J2', 'x:TYPE-C-16P-IPX7', 'USB') && !coax('SW1', 'x:SW', 'IPX8 Taster') && ['IPX', 'IPX-1', 'IPX1', 'IPEX', 'U.FL'].every(v => coax('J3', 'x:J', v)), 'Schutzarten wie IPX7 machen aus USB-Buchse und Taster keine Koaxbuchse')
  ok(isEdgeCoax(jack) && !isEdgeCoax(part('J1', 'x:U.FL_SMD', three, { value: 'U.FL' })), 'U.FL gibt es nicht für die Platinenkante: Ein bedrahtetes Teil dort bleibt falsch')
  // Bauteilart vor dem Wert
  const res = (value: string, ref = 'R1', lib = 'Resistor_SMD:R_0603_1608Metric') => part(ref, lib, two(), { value }), rr: CatalogPart = { descr: '100mW 10kΩ ±1% 0603 Chip Resistor', pkg: '0603', category: 'Chip Resistor - Surface Mount', mpn: '0603WAF1002T5E' }
  ok(kinds(res('10k'), cc('18pF ±5% 50V C0G 0603')) === 'value/stop' && kinds(res('CL10C180JB8NNNC'), cc('18pF ±5% 50V C0G 0603')) === 'value/stop' && kinds(c('100n'), rr) === 'value/stop' && kinds(res('10k'), rr) === '', 'Kondensator am Widerstand und umgekehrt: rot, auch ohne lesbaren Wert')
  ok(kinds(res('0R', 'L1', 'Inductor_SMD:L_0603_1608Metric'), { descr: '0Ω 0603 Chip Resistor', pkg: '0603', category: 'Chip Resistor - Surface Mount' }) === '', '0-Ω-Brücke am Platz einer Drossel: gewollt, wenn sie so im Wert steht')
  // Anschlüsse auch bei bedrahteten Teilen, Bauform-Familien und Breite bei SOIC
  const tht = (n: number, lib: string) => part('U1', lib, Array.from({ length: n }, (_, i): P => [String(i + 1), i * 2.54, 0, 1.7, 1.7, { thru: true }]), { value: 'X' }), ic = (lib: string, pkg: string, pads = so8) => { const r = checkOrderedPart(undefined, part('U1', lib, pads, { value: 'X' }), { descr: 'x', pkg, category: 'x' }); return r.issues.map(i => `${i.kind}/${i.level}`).join() || r.missing.join() }
  ok(kinds(tht(3, 'x:TO-220-3'), { descr: 'x', pkg: 'TO-220-3', category: 'x' }) === '' && kinds(tht(3, 'x:TO-220-3'), { descr: 'x', pkg: 'TO-220-2', category: 'x' }) === 'package/stop' && kinds(tht(2, 'x:TO-220-2'), { descr: 'x', pkg: 'TO-220-3', category: 'x' }) === 'package/stop', 'TO-220 mit 2 und 3 Beinen')
  ok(checkOrderedPart(undefined, tht(10, 'x:Stift'), { descr: 'x', pkg: 'DIP-8', category: 'x' }).missing.includes('package'), '10 bedrahtete Anschlüsse gegen DIP-8: nicht geprüft statt passend')
  ok(ic('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'SOP-8') === '' && ic('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'SOIC-8-208mil') === 'package/stop' && ic('Package_SO:SOIC-8_5.23x5.23mm_P1.27mm', 'SOIC-8-208mil') === '' && ic('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', 'WSON-8(6x5)') === 'package/stop' && ic('Package_SO:TSSOP-8_4.4x3mm_P0.65mm', 'SOIC-8') === 'package/stop', 'gleiche Polzahl, andere Bauform (208 mil, WSON, TSSOP): rot')
  ok(ic('Package_TO_SOT_SMD:SOT-23', 'SOT-323', sot23) === 'package/stop' && ic('Package_TO_SOT_SMD:SOT-23', 'SOT-23-3L', sot23) === '' && bodyFamily('TSOT-26_L2.9-W1.6') === 'SOT-23' && bodyFamily('PowerPAK SO-8') === undefined && bodyFamily('SC-70-6') === 'SOT-323', 'BAT54W (SOT-323) auf SOT-23: rot; uneinheitliche Namen bleiben offen')
  ok(baseMpn('BZT52C10-7-F') === 'BZT52C10' && baseMpn('AP63205WU-7') === baseMpn('AP63205WU-13') && baseMpn('IS42S16160J-7') !== baseMpn('IS42S16160J-13'), 'Rollengröße fällt nur bei Diodes Inc. weg, sonst gehört die Zahl zum Typ')
  ok(lifecycleOf({ cycle: 'stop_product' }) === 'abgekündigt' && lifecycleOf({ cycle: 'normal' }) === '' && lifecycleOf({}) === undefined, 'Lebenszyklus: ohne Angabe bleibt er offen')
}
console.log(failed ? `\n${failed} FEHLER` : '\nBestückungsliste: alles in Ordnung')
process.exit(failed ? 1 : 0)
