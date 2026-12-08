// Verlegen mit Fortschritt und Stopp (Hintergrund-Faden im Layout-Editor): Rückmeldungen dürfen das Ergebnis nicht ändern,
// der Fortschritt steigt bis zum Ende, ein Stopp liefert einen gültigen Zwischenstand. Der Worker selbst ist in Node nicht
// testbar – er ruft nur routeAll bzw. routeNets mit diesen Optionen auf.
//   npx tsx tests/routeall-progress.ts
import { importKicadPcb } from '../src/core/kicad/importPcb'
import { demoKicadPcb } from '../src/core/demo'
import { checkLayout } from '../src/core/edit/copper'
import { autoRouteNet, fanoutPads } from '../src/core/edit/pathfind'
import { editorWidth, routeAll, routeNets, type RouteAllResult, type RouteNetsResult, type RouteProgress } from '../src/core/edit/routeAll'
import { netRules, rulesOf } from '../src/core/rules'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const VIA = { d: 0.6, drill: 0.3 }

const demo = importKicadPcb(demoKicadPcb(), 'Demo')
const bare: Board = { ...demo, tracks: demo.tracks.filter(t => !(t.net > 0)), vias: demo.vias.filter(v => !(v.net > 0)) }
const rules = rulesOf(bare), nr = netRules(bare, rules)
const ruleW = bare.nets.map((_, n) => nr[n]?.trackWidth ?? rules.trackWidth)
const width = (n: number) => ruleW[n]
const sig = (b: Board) => JSON.stringify([b.tracks, b.vias])
const valid = (b: Board) => Array.isArray(b.tracks) && Array.isArray(b.vias) && b.tracks.every(t => Number.isFinite(t.a.x + t.a.y + t.b.x + t.b.y + t.w) && b.copperLayers.includes(t.layer)) && b.vias.every(v => Number.isFinite(v.at.x + v.at.y))
const open0 = checkLayout(bare).airwires.length
console.log(`Demo ohne Kupfer: ${bare.footprints.length} Bauteile, ${open0} offene Verbindungen`)
ok(open0 > 5, 'ohne Leiterbahnen gibt es offene Verbindungen')

console.log('routeAll mit und ohne Rückmeldungen')
const plain = routeAll(bare, { width, via: VIA, passes: 3 })
const prog: RouteProgress[] = [], snaps: RouteAllResult[] = []
const watched = routeAll(bare, { width, via: VIA, passes: 3, onProgress: p => prog.push(p), shouldStop: () => false, onSnapshot: r => snaps.push(r) })
ok(sig(plain.board) === sig(watched.board), `gleiche Bahnen und Vias (${plain.board.tracks.length} Bahnen, ${plain.board.vias.length} Vias)`)
ok(plain.open === watched.open && plain.passes === watched.passes && plain.fanout === watched.fanout, `gleich offen (${plain.open}), gleiche Durchgänge (${plain.passes}) und angebundene Pads`)
ok(plain.order.join('|') === watched.order.join('|'), 'gleiche Reihenfolge')
ok(!plain.stopped && !watched.stopped, 'nicht als gestoppt gekennzeichnet')
ok(plain.board.tracks.length > bare.tracks.length, 'es wurde verlegt')
ok(prog.length > 3, `Fortschritt gemeldet (${prog.length} Meldungen)`)
ok(prog.every((p, i) => i === 0 || p.done >= prog[i - 1].done), 'Fortschritt steigt monoton')
ok(prog.every(p => p.done <= p.total && p.pass >= 1 && p.pass <= p.passes), 'erledigt nie mehr als gesamt, Durchgang im Rahmen')
const lastP = prog[prog.length - 1]
ok(lastP.done === lastP.total && lastP.step === 'fertig' && lastP.open === watched.open, `am Ende fertig: ${lastP.done} von ${lastP.total} Schritten, ${lastP.open} offen`)
ok(prog.some(p => bare.nets.includes(p.step)), 'Fortschritt nennt die Netze')
ok(snaps.every(s => s.stopped && valid(s.board) && s.open >= watched.open), `Zwischenstände gültig und nicht besser als das Ende (${snaps.length})`)

console.log('routeAll mit Stopp nach dem ersten Schritt')
let calls = 0
const sprog: RouteProgress[] = []
const stopped = routeAll(bare, { width, via: VIA, passes: 3, onProgress: p => { sprog.push(p); calls++ }, shouldStop: () => calls >= 1 })
ok(stopped.stopped === true, 'als gestoppt gekennzeichnet')
ok(stopped.passes === 1, 'im ersten Durchgang gestoppt')
ok(stopped.board.tracks.length < plain.board.tracks.length, `weniger verlegt (${stopped.board.tracks.length} statt ${plain.board.tracks.length} Bahnen)`)
ok(stopped.open > plain.open, `mehr offen (${stopped.open} statt ${plain.open})`)
ok(valid(stopped.board) && checkLayout(stopped.board).airwires.length >= stopped.open, 'Zwischenstand ist eine gültige Platine')
ok(sprog.length === 2 && sprog[1].step === 'gestoppt' && sprog[1].done === sprog[1].total, 'Fortschritt endet mit „gestoppt“')

console.log('routeAll mit Stopp nach dem ersten Durchgang')
let firstPass = 0
const later = routeAll(bare, { width, via: VIA, passes: 3, onPass: () => { firstPass++ }, shouldStop: () => firstPass >= 1 })
ok(later.stopped === true && later.passes === 1 && valid(later.board), 'bester bisheriger Durchgang zurück')
ok(later.open >= plain.open, `nicht besser als ohne Stopp (${later.open} offen)`)

console.log('routeNets (Netz fertig verlegen) wie die frühere Schleife im Layout-Editor')
const nets = [...new Set(checkLayout(bare).airwires.map(a => a.net))].filter(n => n > 0).slice(0, 4)
const planes = [...new Set([...bare.zones, ...(bare.pours ?? [])].map(z => z.net).filter(n => n > 0))]
const ew = editorWidth(0, ruleW)
// so verlegte autoNet() vorher, Zeile für Zeile
let b = bare, routed = 0, vias = 0
for (const n of nets) {
  if (planes.includes(n)) b = fanoutPads(b, n, { w: Math.min(ew(b, n), 0.4), via: VIA }).board
  const r = autoRouteNet(b, n, { w: ew(b, n), via: VIA, vias: true }); b = r.board; routed += r.routed; vias += r.vias
}
const nprog: RouteProgress[] = [], nsnaps: RouteNetsResult[] = []
const rn = routeNets(bare, nets, { width: ew, via: VIA, vias: true, planes })
const rw = routeNets(bare, nets, { width: ew, via: VIA, vias: true, planes, onProgress: p => nprog.push(p), shouldStop: () => false, onSnapshot: r => nsnaps.push(r) })
ok(sig(rn.board) === sig(b) && rn.routed === routed && rn.vias === vias, `gleiches Ergebnis wie vorher (${nets.length} Netze, ${routed} Verbindungen, ${vias} Vias)`)
ok(sig(rw.board) === sig(rn.board) && !rw.stopped, 'mit Rückmeldungen gleich')
ok(nprog.length === nets.length + 1 && nprog.every((p, i) => p.done === Math.min(i, nets.length)) && nprog[nets.length].done === nprog[nets.length].total, 'Fortschritt je Netz bis gesamt')
ok(nsnaps.length === nets.length - 1 && nsnaps.every(s => s.stopped && valid(s.board)), 'Zwischenstand nach jedem Netz außer dem letzten')
let k = 0
const rs = routeNets(bare, nets, { width: ew, via: VIA, vias: true, planes, onProgress: () => { k++ }, shouldStop: () => k >= 2 })
ok(rs.stopped === true && rs.routed <= routed && valid(rs.board), `Stopp nach dem ersten Netz: ${rs.routed} von ${routed} Verbindungen`)
ok(rs.board.tracks.length <= rn.board.tracks.length, 'nicht mehr verlegt als ohne Stopp')

process.exit(failed ? 1 : 0)
