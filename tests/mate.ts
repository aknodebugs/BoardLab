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
