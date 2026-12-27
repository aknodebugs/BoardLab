// USB-C mit hohem Strom: VBUS wird an der Buchse vorab über die Gegenseite verbunden, das Datenpaar behält oben den Weg
import { usbFeed } from '../src/core/edit/route/usbFeed'
import { trackLoads } from '../src/core/current/ampacity'
import { runDrc } from '../src/core/drc'
import { blockedBy } from '../src/core/design/blocked'
import { layoutQuality } from '../src/core/quality/quality'
import { Session } from '../src/mcp/session'
import type { Board } from '../src/core/model'

let bad = 0
const ok = (c: boolean, t: string) => { console.log(`  ${c ? 'ok' : 'FEHLER'}  ${t}`); if (!c) bad++ }
const s = new Session(); s.buildDesign({ text: 'USB-C Lüfter 2 A', approval: 'decide' })
const b = s.board!, n = b.nets.indexOf('VBUS'), h = blockedBy(b), q = layoutQuality(b), pairs = q.parts.find(p => p.key === 'pairs')!.score!
ok(h.hard === 0, `keine Sperre (${JSON.stringify(h)})`)
// rund 10 mm bis zum Controller, kaum nebeneinander: dafür gibt es höchstens die halbe Führungsnote. Mit Vias im Paar läge sie darunter
ok(pairs >= 58, `USB-Paar oben geführt: ${pairs}`)
ok(!runDrc(b).violations.some(v => v.kind === 'overlap'), 'keine überlappenden Höfe')
const bare: Board = { ...b, tracks: [], vias: [] }, f = usbFeed(bare, [n], () => 1.1, { d: 0.6, drill: 0.3 }), wide = f.tracks.filter(t => t.net === n && t.w === 1.1)
ok(f.vias.length === 3 && wide.length === 2 && new Set(wide.map(t => t.layer)).size === 1, `je Seite ein Via, eines am Schutzbaustein, Brücke auf der Gegenseite (${f.vias.length} Vias)`)
ok(!runDrc(f).violations.some(v => v.kind === 'clearance' || v.kind === 'short'), 'Vorverlegung hält alle Abstände')
ok(usbFeed(bare, [n], () => 0.4, { d: 0.6, drill: 0.3 }) === bare, 'bei wenig Strom bleibt es beim gewöhnlichen Verlegen')
// noch keine Bahn auf der Platine: Sperrbereich, Bohrung und fremdes Via im Weg der Brücke zählen trotzdem
const [v1, v2] = f.vias, mid = { x: (v1.at.x + v2.at.x) / 2, y: (v1.at.y + v2.at.y) / 2 }, sq = (c: { x: number; y: number }, r: number) => [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, y]) => ({ x: c.x + x, y: c.y + y })), feed = (more: Partial<Board>) => usbFeed({ ...bare, ...more }, [n], () => 1.1, { d: 0.6, drill: 0.3 })
const clean = (x: Board, ...k: string[]) => !runDrc(x).violations.some(v => v.severity === 'error' && k.includes(v.kind))
ok(clean(feed({ pourCutouts: [...(bare.pourCutouts ?? []), { layer: wide[0].layer, poly: sq(mid, 0.5), keepout: true, bans: ['track'] }] }), 'keepout'), 'Sperrbereich auf der Gegenseite: keine Brücke hindurch')
ok(clean(feed({ outline: [...bare.outline, sq(mid, 0.5)] }), 'edge', 'outside'), 'Ausschnitt: keine Brücke darüber')
const other = b.nets.indexOf('GND'), near1 = feed({ vias: [{ at: mid, d: 0.6, drill: 0.3, net: other }] }); ok(clean(near1, 'short', 'clearance'), 'fremdes Via: keine Brücke darüber')
const same = feed({ vias: [{ at: { x: v1.at.x + 0.35, y: v1.at.y }, d: 0.45, drill: 0.2, net: n }] }); ok(clean(same, 'holes'), 'Via des eigenen Netzes daneben: Bohrungen halten Abstand')
// die beiden Buchsen-Vias teilen sich den Strom; eines allein reicht nicht
const weak = (x: Board) => trackLoads(x, 10).find(l => l.net === n)?.weakVias.length ?? 0
ok(weak(b) === 0, 'Vias beider Seiten tragen den Strom zusammen')
const two = f.vias.slice(0, 2), only = (e: { at: { x: number; y: number } }) => weak({ ...b, vias: b.vias.filter(v => v.net !== n || Math.hypot(e.at.x - v.at.x, e.at.y - v.at.y) < 0.05) })
ok(two.every(e => only(e) > 0), 'nur eine Seite angebunden: zu schwach')
// überlappende Höfe zählen bei der Auswahl wie eine kleine Sperre
const shift = <T,>(v: T, x: number, y: number): T => JSON.parse(JSON.stringify(v), (_, p) => p && typeof p === 'object' && typeof p.x === 'number' && typeof p.y === 'number' ? { ...p, x: p.x + x, y: p.y + y } : p)
const rs = b.footprints.filter(f => /^R\d/.test(f.ref)), r = rs.map(a => rs.filter(z => z.rot === a.rot && z.lib === a.lib)).find(l => l.length > 1)!, side = Math.abs(r[0].pads[0].at.x - r[0].pads[1].at.x) > 0.5, move = { x: r[0].at.x - r[1].at.x + (side ? 0 : 1.3), y: r[0].at.y - r[1].at.y + (side ? 1.3 : 0) }, tight: Board = { ...bare, zones: [], footprints: b.footprints.map(f => f !== r[1] ? f : { ...f, at: { x: f.at.x + move.x, y: f.at.y + move.y }, pads: f.pads.map(p => ({ ...p, at: { x: p.at.x + move.x, y: p.at.y + move.y } })), rot: r[0].rot, graphics: r[0].graphics.map(g => shift(g, side ? 0 : 1.3, side ? 1.3 : 0)) }) }
ok(blockedBy(tight).crowd > 0 && blockedBy(tight).hard > blockedBy({ ...bare, zones: [] }).hard, `Hofüberlappung wird gezählt (${blockedBy(tight).crowd})`)
console.log(bad ? `${bad} Fehler` : 'Alles in Ordnung.'); process.exit(bad ? 1 : 0)
