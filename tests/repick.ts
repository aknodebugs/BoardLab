// Auswahl im Layout nach einer Änderung von außen (src/renderer/src/layout/repick.ts)
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Track, Via } from '../src/core/model'
import { repick } from '../src/renderer/src/layout/repick'
import { moveItems } from '../src/core/edit/edit'
let bad = 0; const ok = (c: boolean, m: string) => { if (!c) bad++; console.log((c ? '  ok      ' : '  FEHLER  ') + m) }
const fp = (ref: string, x: number) => ({ ref, value: '', lib: 'R', at: { x, y: 5 }, rot: 0, side: 'F', pads: [], graphics: [], localGraphics: [], texts: [], models: [], props: {} }) as unknown as Footprint
const tr = (x: number, net = 1): Track => ({ layer: 'F.Cu', a: { x, y: 0 }, b: { x, y: 9 }, w: 0.2, net }), via = (x: number): Via => ({ at: { x, y: 3 }, d: 0.6, drill: 0.3, net: 1 })
const make = (f: Footprint[], t: Track[], v: Via[] = []): Board => ({ ...emptyBoard('A', 50, 40), nets: ['', 'GND', 'VCC'], footprints: f, tracks: t, vias: v }), copy = (b: Board): Board => JSON.parse(JSON.stringify(b))
const a = make([fp('R1', 1), fp('R2', 2), fp('R3', 3)], [tr(1), tr(2), tr(3, 2)], [via(1), via(2)])
const S = (k: 'fp' | 'track' | 'via', i: number) => [{ k, i }]
ok(repick(a, copy(a), S('fp', 1)).length === 1 && repick(a, copy(a), S('fp', 1))[0].i === 1, 'gleicher Stand von Claude: Auswahl bleibt')
let b = copy(make([fp('R0', 0), ...a.footprints], [tr(9), ...a.tracks], [via(7), ...a.vias]))
ok(repick(a, b, S('fp', 1))[0]?.i === 2 && repick(a, b, S('track', 2))[0]?.i === 3 && repick(a, b, S('via', 0))[0]?.i === 1, 'vorn kommt etwas dazu: Auswahl wandert mit dem Teil')
b = copy(make(a.footprints.slice(1), a.tracks.slice(1)))
ok(!repick(a, b, S('fp', 0)).length && !repick(a, b, S('track', 0)).length, 'gewähltes Teil ist weg: nichts gewählt statt des nächsten')
ok(!repick(a, copy(make([fp('C1', 9), fp('C2', 8), fp('C3', 7)], [])), S('fp', 1)).length, 'ganz andere Teile, gleich viele: nichts gewählt')
b = moveItems(a, [{ k: 'track', i: 1 }, { k: 'fp', i: 1 }], { x: 4, y: 0 }) as Board
ok(repick(a, b, [{ k: 'track', i: 1 }, { k: 'fp', i: 1 }]).length === 2, 'selbst verschoben: Auswahl bleibt')
ok(!repick(a, copy(make(a.footprints, [tr(2), tr(3, 2), tr(8)])), S('track', 0)).length, 'gewählte Bahn gelöscht, eine andere dazu: die nachgerückte wird nicht gewählt')
const s = S('fp', 0); ok(repick(a, { ...a }, s) === s, 'nichts zu tun: dieselbe Liste')
console.log(bad ? `\n${bad} Fehler` : '\nAuswahl: alles in Ordnung'); process.exit(bad ? 1 : 0)
