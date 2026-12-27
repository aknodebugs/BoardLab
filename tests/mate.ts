// Steckverbinder zwischen Platinen (core/review/mate.ts):  npx tsx tests/mate.ts
//   Fixtures: tests/fixtures/mate-steuer.boardlab (J1 Stiftleiste 1×6: GND, +5V 4 A, +3V3, TX, RX, frei) und
//             tests/fixtures/mate-sensor.boardlab (J2 Buchsenleiste 1×6: GND, +3V3, +3V3, RX, TX, +12V) – eingebauter Konflikt
//   (a) gerade: 5 V auf 3,3 V = Fehler, TX↔RX gekreuzt ok, Strom 4 A über Richtwert, +12V offen am Stecker
//   (b) umgekehrt (1 ↔ 6): Masse auf +12V = Kurzschluss
//   (c) 2×3-Stecker: gespiegelt tauscht die Reihen, eigene Zuordnung, Mechanik (Pinzahl, Raster, Stift/Stift)
//   (d) Verweis im Projekt (speichern/laden, kaputte Einträge), MCP connector_check
import { readFileSync } from 'node:fs'
import type { Board, Footprint, Pad } from '../src/core/model'
import { importBoard } from '../src/core/importBoard'
import { checkMate, connInfo, connectors, pairPins, sanitizeMates, suggestPartner, mateMarkdown } from '../src/core/review/mate'
import { saveProject, loadProject } from '../src/core/edit/project'
import { connectorCheck } from '../src/mcp/checks3'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const load = (f: string) => importBoard(f, new Uint8Array(readFileSync(`tests/fixtures/${f}`)))
const A = load('mate-steuer.boardlab'), B = load('mate-sensor.boardlab')

ok(connectors(A).map(f => f.ref).join() === 'J1' && connectors(B).map(f => f.ref).join() === 'J2', 'Stecker erkannt (Widerstände nicht)')
const ia = connInfo(A, A.footprints.find(f => f.ref === 'J1')!), ib = connInfo(B, B.footprints.find(f => f.ref === 'J2')!)
ok(ia.pins.length === 6 && Math.abs((ia.pitch ?? 0) - 2.54) < 0.01 && ia.rows === 1 && ia.gender === 'male' && ib.gender === 'female', `Mechanik: 6 Pins, Raster ${ia.pitch} mm, 1 Reihe, Stift/Buchse`)
ok(suggestPartner(ia, B) === 'J2', 'Gegenstecker vorgeschlagen: J2')

// (a) gerade
const s = checkMate(A, 'J1', B, 'J2', 'straight', undefined, 'Sensorplatine')
const row = (r: typeof s, pin: string) => r.rows.find(x => x.a === pin)!
console.log(mateMarkdown(s).split('\n').map(l => '       ' + l).join('\n'))
ok(row(s, '2').level === 'error' && /Spannungskonflikt: 5 V/.test(row(s, '2').text), 'Pin 2: +5V auf +3V3 = Spannungskonflikt (Fehler)')
ok(row(s, '1').level === 'warn' && /4 A je Pin über dem Richtwert 3 A/.test(row(s, '1').text), 'Pin 1: GND mit 4 A über dem Richtwert 3 A für 2,54 mm (geschätzt)')
ok(row(s, '3').level === 'ok' && row(s, '4').level === 'ok' && /gekreuzt/.test(row(s, '4').text), 'Pin 3 Versorgung durchgereicht, Pin 4/5 TX↔RX gekreuzt')
ok(row(s, '6').level === 'warn' && /\+12V/.test(row(s, '6').text), 'Pin 6: +12V liegt offen am Stecker (Gegenseite unbelegt)')
ok(s.counts.error === 1 && s.mech.every(m => m.level === 'ok'), 'gerade: genau ein Fehler, Mechanik passt')

// (b) umgekehrt
const r = checkMate(A, 'J1', B, 'J2', 'reverse', undefined, 'Sensorplatine')
ok(row(r, '1').b === '6' && row(r, '1').level === 'error' && /Kurzschluss: Masse auf Versorgung \+12V/.test(row(r, '1').text), 'umgekehrt: Pin 1 (GND) trifft Pin 6 (+12V) = Kurzschluss')

// (c) 2×3 synthetisch
const pad = (num: string, x: number, y: number, net: number): Pad => ({ num, type: 'thru', shape: 'circle', at: { x, y }, local: { x, y }, rot: 0, size: { x: 1.7, y: 1.7 }, rratio: 0, drill: { d: 1 }, layers: ['F.Cu', 'B.Cu'], net })
const hdr = (ref: string, lib: string, pitch: number, nets: number[]): Footprint => ({ ref, value: 'Conn_02x03', lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true,
  // Nummerierung wie KiCad Conn_02x03_Odd_Even: 1 2 / 3 4 / 5 6, Reihen in x
  pads: nets.map((n, i) => pad(String(i + 1), (i % 2) * pitch, Math.floor(i / 2) * pitch, n)) })
const mk = (fp: Footprint, nets: string[]): Board => ({ name: fp.ref, source: 'boardlab', thickness: 1.6, copperLayers: ['F.Cu', 'B.Cu'], copperThickness: { 'F.Cu': 0.035, 'B.Cu': 0.035 }, outline: [], bbox: { minX: -1, minY: -1, maxX: 10, maxY: 10 }, graphics: [], texts: [], tracks: [], vias: [], zones: [], footprints: [fp], nets, warnings: [] })
const n6 = ['', 'A', 'B', 'C', 'D', 'E', 'F']
const P = mk(hdr('J5', 'Connector_PinHeader_2.54mm:PinHeader_2x03_P2.54mm_Vertical', 2.54, [1, 2, 3, 4, 5, 6]), n6)
const Q = mk(hdr('J6', 'Connector_PinHeader_2.54mm:PinHeader_2x03_P2.54mm_Vertical', 2.54, [1, 2, 3, 4, 5, 6]), n6)
const ip = connInfo(P, P.footprints[0]), iq = connInfo(Q, Q.footprints[0])
const mir = pairPins(ip, iq, 'mirror'), rev = pairPins(ip, iq, 'reverse')
ok(ip.rows === 2 && ['1', '2', '3', '4', '5', '6'].map(k => mir.get(k)).join() === '2,1,4,3,6,5', `gespiegelt (um die Längsachse): Reihen getauscht ${[...mir.values()].join(',')}`)
ok(['1', '2', '3', '4', '5', '6'].map(k => rev.get(k)).join() === '5,6,3,4,1,2', `umgekehrt (um die Querachse): erste ↔ letzte Position ${[...rev.values()].join(',')}`)
const cu = pairPins(ip, iq, 'custom', { '1': '6', '2': '9' })
ok(cu.get('1') === '6' && cu.get('2') === undefined && cu.get('3') === undefined, 'eigene Zuordnung: unbekannte Pins und fehlende Einträge bleiben offen')
const mm = checkMate(P, 'J5', Q, 'J6', 'straight')
ok(mm.mech.some(m => m.level === 'warn' && /Beide Stiftleiste/.test(m.text)), 'Mechanik: Stift auf Stift wird gemeldet (nur über Kabel)')
const R = mk(hdr('J7', 'Connector_PinSocket_2.00mm:PinSocket_2x03_P2.00mm_Vertical', 2.0, [1, 2, 3, 4, 5, 6]), n6)
const mr = checkMate(P, 'J5', R, 'J7', 'straight')
ok(mr.mech.some(m => m.level === 'error' && /Raster/.test(m.text)), 'Mechanik: Raster 2,54 auf 2,0 mm = Fehler')
const T = mk(hdr('J8', 'Connector_PinSocket_2.54mm:PinSocket_1x04_P2.54mm_Vertical', 2.54, [1, 2, 3, 4]), n6)
ok(checkMate(P, 'J5', T, 'J8', 'straight').mech.some(m => m.level === 'warn' && /Pinzahl verschieden: 6 gegen 4/.test(m.text)), 'Mechanik: 6 auf 4 Pins = Warnung (kleiner Stecker in größerer Buchse kann gewollt sein)')

// (c2) Stift/Buchse, gedrehte Footprints, Unterseite, Kupferfläche, Signalnamen, Toleranz
{
  const g = (lib: string) => connInfo(mk(hdr('J1', lib, 2.54, [1, 2]), n6), hdr('J1', lib, 2.54, [1, 2])).gender
  ok(g('x:PinHeader_1x04_P2.54mm F1') === 'male' && g('x:PinHeader_1x04_P2.54mm F2') === 'male' && g('x:Conn_1x04_F') === 'female' && g('x:Female Header 1x4') === 'female', 'PinHeader … F1/F2 bleibt Stiftleiste, Kürzel _F ist Buchse')
  // USB: Auf der Platine sitzt die Buchse, das M steht in der Typnummer
  const usb: Footprint = { ...hdr('USB1', 'EasyEDA:USB-C_SMD-TYPE-C-31-M-12_1', 0.5, [1, 2, 3, 4, 5, 6]), value: 'TYPE-C-31-M-12' }, iu = connInfo(mk(usb, n6), usb), stick: Footprint = { ...usb, lib: 'Connector_USB:USB_C_Plug_Molex_105444', value: 'USB_C_Plug' }
  ok(iu.gender === 'female' && /USB/.test(iu.genderWhy) && connInfo(mk(stick, n6), stick).gender === 'male', `USB-C-Buchse mit M in der Typnummer ist eine Buchse (${iu.genderWhy}), ein USB-Stecker bleibt Stecker`)
  ok(g('x:HDR-TH_4P-P2.54-V-M') === 'male' && connInfo(P, { ...hdr('J1', 'x:CONN_XY-31-M-12', 1, [1, 2]), value: 'XY-31-M-12' }).gender === 'unknown', 'Kürzel M zählt nur bei Leisten')
  // J9: derselbe 2×3-Stecker, im Footprint um 90° gedreht gezeichnet; die Zuordnung darf sich dadurch nicht ändern
  const turn = (f: Footprint, r: (x: number, y: number) => [number, number]): Footprint => ({ ...f, pads: f.pads.map(p => { const [x, y] = r(p.local.x, p.local.y); return { ...p, local: { x, y }, at: { x, y } } }) })
  const all = (m: Map<string, string | undefined>) => ['1', '2', '3', '4', '5', '6'].map(k => m.get(k)).join()
  for (const [w, r] of [['90°', (x, y) => [-y, x]], ['270°', (x, y) => [y, -x]], ['180°', (x, y) => [-x, -y]]] as [string, (x: number, y: number) => [number, number]][]) {
    const T2 = mk(turn(hdr('J9', 'PinHeader_2x03', 2.54, [1, 2, 3, 4, 5, 6]), r), n6), it = connInfo(T2, T2.footprints[0])
    ok(all(pairPins(ip, it, 'mirror')) === '2,1,4,3,6,5' && all(pairPins(ip, it, 'reverse')) === '5,6,3,4,1,2', `Gegenfootprint um ${w} gedreht: gleiche Zuordnung (${all(pairPins(ip, it, 'mirror'))} / ${all(pairPins(ip, it, 'reverse'))})`)
  }
  const bot = turn({ ...hdr('J9', 'PinHeader_2x03', 2.54, [1, 2, 3, 4, 5, 6]), side: 'bottom' }, (x, y) => [x, -y]), ib2 = connInfo(mk(bot, n6), bot)
  ok(all(pairPins(ip, ib2, 'mirror')) === '2,1,4,3,6,5', 'Gegenstecker auf der Unterseite: gleiche Zuordnung')
  const one = (net: string, extra: Partial<Board> = {}) => ({ ...mk(hdr('J1', 'PinHeader_1x02', 2.54, [1, 2]), ['', net, 'GND']), ...extra }) as Board
  const j = (a: string, b: string, ea: Partial<Board> = {}) => { const t = { tracks: [1, 1].map(n => ({ a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, w: 0.2, layer: 'F.Cu', net: n })) } as Partial<Board>; return checkMate(one(a, { ...t, ...ea }), 'J1', one(b, t), 'J1', 'straight').rows[0] }
  const zone = { tracks: [], zones: [{ layer: 'F.Cu', net: 1, filled: true, polys: [[{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 5 }]] }] } as unknown as Partial<Board>
  ok(j('SIG', 'SIG', { tracks: [] }).fa.kind === 'nc' && j('SIG', 'SIG', zone).fa.kind === 'signal', 'Pin nur an einer Kupferfläche ist belegt')
  ok(j('SPI_MOSI', 'SPI_MOSI').level === 'ok' && j('MOSI', 'MISO').level === 'warn' && j('SDA', 'SCL').level === 'warn', 'MOSI auf MOSI passt, MOSI auf MISO und SDA auf SCL nicht')
  ok(j('UART_TX', 'UART_TX').level === 'warn' && !/Sender/.test(j('LED_TX', 'LED_TX').text) && !/gekreuzt/.test(j('TX_EN', 'RX_EN').text), 'TX auf TX gemeldet; LED_TX und TX_EN sind keine Datenleitungen')
  ok(j('+5V', '4V55').level === 'warn' && j('+5V', '+4.9V').level === 'ok' && j('+5V', '+3V3').level === 'error', '5 V auf 4,55 V: Warnung; 4,9 V in Ordnung; 3,3 V Fehler')
  const dup = mk({ ...hdr('J1', 'PinHeader', 2.54, [1, 2, 3]), pads: [pad('1', 0, 0, 1), pad('1', 2, 0, 2), pad('2', 0, 2.54, 3)] }, n6)
  ok(connInfo(dup, dup.footprints[0]).twice?.join() === '1', 'gleiche Pinnummer an zwei Netzen wird gemeldet')
}

// (d) Verweis im Projekt, MCP
const withM: Board = { ...A, mates: [{ path: 'C:/Platinen/Sensor.boardlab', name: 'Sensorplatine', ref: 'J1', otherRef: 'J2', mode: 'custom', map: { '1': '1', '2': '3' } }] }
const re = loadProject(saveProject(withM))
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x)
ok(canon(re.mates) === canon(withM.mates), 'Verweis (Pfad + Zuordnung) übersteht Speichern und Laden')
ok(sanitizeMates([{ path: 'x', ref: 'J1' }, { path: 'y', ref: 'J1', otherRef: 'J2', mode: 'quer' }, 7])?.length === 1 && sanitizeMates([{ path: 'y', ref: 'J1', otherRef: 'J2', mode: 'quer' }])![0].mode === 'straight', 'kaputte Verweise fallen weg, unbekannte Zuordnung → gerade')
const loader = (p: string) => { if (!/sensor/.test(p)) throw new Error('nicht gefunden'); return B }
const m1 = connectorCheck(A, { other_path: 'tests/fixtures/mate-sensor.boardlab', save: true }, loader) as { out: { counts: { error: number }; other_ref_suggested?: string }; board?: Board }
ok(m1.out.counts.error === 1 && m1.out.other_ref_suggested === 'J2' && m1.board?.mates?.length === 1, 'MCP connector_check: Gegenstecker vorgeschlagen, 1 Fehler, Verweis gespeichert')
const m2 = connectorCheck(m1.board!, {}, loader) as { out: { checks: { counts?: { error: number } }[] } }
ok(m2.out.checks.length === 1 && m2.out.checks[0].counts?.error === 1, 'MCP connector_check ohne Angaben prüft die gespeicherten Verbindungen')
const m3 = connectorCheck({ ...A, mates: [{ path: 'weg.boardlab', ref: 'J1', otherRef: 'J2', mode: 'straight' }] }, {}, loader) as { out: { checks: { error?: string }[] } }
ok(m3.out.checks[0].error === 'nicht gefunden', 'verschobene Gegenplatine: Fehler je Verbindung statt Abbruch')

console.log(failed ? `\n${failed} Fehler` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
