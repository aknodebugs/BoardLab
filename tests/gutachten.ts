// Gutachten zu Anordnung und Verlegung: gute Platinen bleiben ohne Rüge, absichtlich verschlechterte fallen auf:  npx tsx tests/gutachten.ts
import { readFileSync, readdirSync } from 'node:fs'
import { readDemo } from '../src/core/demos'
import { bodyBox, moveFootprint } from '../src/core/edit/edit'
import type { Board } from '../src/core/model'
import { gutachten, GUTACHTEN_MAX } from '../src/core/quality/gutachten'
import { layoutQuality } from '../src/core/quality/quality'
import { netInfo } from '../src/core/quality/common'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import { opinionLines, opinionView } from '../src/mcp/quality'
import { Mini } from './fixtures/miniBoard'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const dir = new URL('../src/renderer/public/demos/', import.meta.url), load = (id: string) => readDemo(new Uint8Array(readFileSync(new URL(id + '.boardlab.gz', dir))))
/** Teil mit seiner Körpermitte auf einen Punkt setzen; Leitungen bleiben liegen */
const to = (b: Board, ref: string, x: number, y: number): Board => { const i = b.footprints.findIndex(f => f.ref === ref), z = bodyBox(b.footprints[i]); return moveFootprint(b, i, { x: x - (z[0] + z[2]) / 2, y: y - (z[1] + z[3]) / 2 }) }
const say = (b: Board) => { const g = gutachten(b); return `${g.verdict}: ${g.points.map(p => p.key).join(', ') || 'keine Punkte'}` }
const has = (b: Board, key: string, level?: string) => gutachten(b).points.some(p => p.key === key && (!level || p.level === level))

console.log('Kennzahlen')
{
  const chip = (role: string) => { const m = new Mini(40, 30); m.part('U1', { x: 20, y: 15 }, [{ n: '1', x: -3, y: 0, net: '+3V3' }, { n: '2', x: 3, y: 0, net: 'GND' }, { n: '3', x: 0, y: 3, net: 'SIG' }, { n: '4', x: 0, y: -3 }, { n: '5', x: 3, y: 3, net: 'GND' }], { value: 'X1', body: [8, 8] }); m.board.footprints[0].pads[0].pin = role; return m.two('C1', 32, 15, 'GND', '+3V3', { value: '100nF' }).board }
  ok(placeMetrics(chip('VDD')).decaps.length === 1 && placeMetrics(chip('PA4')).decaps.length === 0, 'Portpin an einer Schiene braucht keinen Stützkondensator')
  // Treiber, dessen Versorgung auf einer anderen Schiene sitzt: Kondensator zwischen beiden
  const span = new Mini(40, 30); span.part('U1', { x: 20, y: 15 }, [{ n: '1', x: -3, y: 0, net: '+12V' }, { n: '2', x: 3, y: 0, net: '+24V' }, { n: '3', x: 0, y: 3, net: 'GND' }, { n: '4', x: 0, y: -3, net: 'S' }, { n: '5', x: 3, y: 3, net: 'GND' }], { value: 'X1', body: [8, 8] }).two('C1', 14, 15, '+12V', '+24V', { value: '100nF' })
  ok(placeMetrics(span.board).decaps.some(d => d.cap === 'C1' && d.ref === 'U1'), 'Kondensator zwischen zwei Schienen stützt den Baustein an beiden')
  const edge = (x: number) => { const m = new Mini(60, 40); m.part('J1', { x, y: 20 }, [{ n: '1', x: 0, y: 0, net: 'A' }, { n: '2', x: 0, y: 5, net: 'GND' }], { lib: 'Connector:Klemme', body: [6, 12] }); return placeMetrics(m.board).edge.value }
  ok(edge(7) === 100 && edge(16) === 0, 'Klemme 4 mm hinter der Kante sitzt an der Kante, 13 mm dahinter nicht')
  const rail = (net: string) => { const m = new Mini(); m.part('U1', { x: 5, y: 10 }, [{ n: '1', x: 0, y: 0, net }]).part('U2', { x: 45, y: 10 }, [{ n: '1', x: 0, y: 0, net }]).track(net, [[5, 10], [45, 10]]); return m.board }
  const ohm = (net: string) => layoutQuality(rail(net)).parts.flatMap(p => p.metrics).find(m => m.key === 'railOhm')!.value
  const v3 = ohm('+3V3'), v24 = ohm('+24V')
  ok(Math.abs(v24 / v3 - 3.3 / 24) < 0.01, `dieselbe Bahn an 24 V zählt 3,3/24 so viel (${v3} und ${v24} mΩ)`)
  ok(routeMetrics(rail('VREF')).railOhm.value === null, 'eine Bezugsspannung ist keine Versorgung')
}
console.log('Gute Platinen bleiben ohne Rüge')
const all = new Map(await Promise.all(readdirSync(dir).filter(f => f.endsWith('.gz')).map(async f => { const id = f.split('.')[0]; return [id, await load(id)] as const })))
for (const [id, b] of all) { const g = gutachten(b); ok(g.verdict === 'sinnvoll' && g.points.length <= 3 && g.points.every(p => p.level !== 'wichtig') && g.good.length > 0, `${id}: ${g.points.length} Punkte, ${g.good.length} gute Lösungen genannt`) }

console.log('Verschlechtert: jede Änderung fällt auf')
{
  const pi = all.get('pi-feldbus')!, co2 = all.get('co2-wolke')!, akku = all.get('akku-notstrom')!, sps = all.get('steuerung')!
  const mitte = (b: Board) => ({ x: (b.bbox.minX + b.bbox.maxX) / 2, y: (b.bbox.minY + b.bbox.maxY) / 2 })
  { const d = placeMetrics(pi).decaps.find(d => d.cap === 'C5')!, x = to(pi, d.cap, pi.bbox.maxX - 8, pi.bbox.minY + 8), p = gutachten(x).points.find(p => p.key === 'stuetzkondensator' || p.key === 'kondensator-allein'); ok(!!p && p.refs.includes('C5') && p.spots[0].at.x > 0, `Stützkondensator weg vom Pin: ${p?.what ?? say(x)}`) }
  { let x = pi; [...new Set(placeMetrics(pi).decaps.map(d => d.cap))].forEach((c, i) => { x = to(x, c, x.bbox.minX + 5 + 3 * i, x.bbox.minY + 5) }); ok(gutachten(x).verdict === 'überarbeiten' && has(x, 'stuetzkondensator', 'wichtig'), `alle Kondensatoren in einer Ecke: ${say(x)}`) }
  { const q = pi.footprints.find(f => f.ref === 'Y1')!, x = to(pi, 'Y1', q.at.x < mitte(pi).x ? pi.bbox.maxX - 12 : pi.bbox.minX + 12, mitte(pi).y); ok(has(x, 'quarz'), `Quarz weit weg: ${say(x)}`) }
  { const x = to(co2, 'J1', mitte(co2).x, mitte(co2).y); ok(has(x, 'stecker-innen', 'wichtig'), `Ladebuchse in der Mitte: ${say(x)}`) }
  { const s = co2.footprints.find(f => /SCD4/.test(f.value))!, z = bodyBox(s), l = bodyBox(co2.footprints.find(f => f.ref === 'L1')!), x = to(co2, 'L1', z[2] + (l[2] - l[0]) / 2 + 1.5, s.at.y); ok(has(x, 'fuehler-waerme', 'wichtig'), `Spule des Reglers am Klimafühler: ${say(x)}`) }
  { const f = akku.footprints.find(f => f.ref === 'F1')!, x = to(akku, 'F1', f.at.x < mitte(akku).x ? akku.bbox.maxX - 6 : akku.bbox.minX + 6, f.at.y < mitte(akku).y ? akku.bbox.maxY - 6 : akku.bbox.minY + 6); ok(has(x, 'leistungspfad'), `Sicherung abseits des Strompfads: ${say(x)}`) }
  { // vier Leitungen über einen weiten Bogen
    const i = netInfo(pi), nets = routeMetrics(pi).ways.filter(w => (i.pads.get(w.net)?.length ?? 0) === 2 && w.len < 1.3 * w.d && w.d > 8 && !i.rails.has(w.net)).slice(0, 4).map(w => w.net), done = new Set<number>(), len = (t: Board['tracks'][number]) => Math.hypot(t.a.x - t.b.x, t.a.y - t.b.y)
    const x: Board = { ...pi, tracks: pi.tracks.flatMap(t => { if (!nets.includes(t.net) || done.has(t.net) || pi.tracks.some(o => o.net === t.net && len(o) > len(t))) return [t]; done.add(t.net); const flat = Math.abs(t.a.x - t.b.x) > Math.abs(t.a.y - t.b.y), s = 20 * (flat ? t.a.y < mitte(pi).y ? 1 : -1 : t.a.x < mitte(pi).x ? 1 : -1), q = (p: { x: number; y: number }) => flat ? { x: p.x, y: p.y + s } : { x: p.x + s, y: p.y }; return [{ ...t, b: q(t.a) }, { ...t, a: q(t.a), b: q(t.b) }, { ...t, a: q(t.b) }] }) }
    ok(nets.length === 4 && has(x, 'umwege') && !has(pi, 'umwege'), `vier Leitungen mit weitem Bogen: ${gutachten(x).points.find(p => p.key === 'umwege')?.what ?? say(x)}`)
  }
  { // Widerstände und Kondensatoren untereinander vertauscht, unverlegt
    const l = sps.footprints.filter(f => /^[RC]\d/.test(f.ref)); let x: Board = { ...sps, tracks: [], vias: [], zones: [] }; l.forEach((f, k) => { const o = l[(k * 7 + 5) % l.length]; x = to(x, f.ref, o.at.x, o.at.y) }); const g = gutachten(x)
    ok(g.verdict === 'überarbeiten' && g.points.some(p => p.key === 'kreuzungen') && g.points.some(p => p.key === 'stuetzkondensator') && g.points.length <= GUTACHTEN_MAX, `Kleinteile verwürfelt: ${say(x)}`)
    ok(g.notJudged.length > 0 && !g.points.some(p => p.part === 'verlegung'), `unverlegt: Verlegung steht als nicht beurteilt da (${g.notJudged[0]})`)
  }
  { const g = gutachten(sps); ok(g.points.every(p => p.what && p.why && p.advice && p.spots.length > 0 && p.count >= p.spots.length && p.spots.every(s => Number.isFinite(s.at.x))), 'jeder Punkt nennt Stelle, Folge und Vorschlag') }
}
{ // Freilaufdiode: 14 mm sind Kleinkram, 35 mm ein Punkt
  const relais = (dy: number) => { const m = new Mini(80, 90); m.part('Q1', { x: 30, y: 60 }, [{ n: '1', x: -1, y: 1, net: 'GATE' }, { n: '2', x: 1, y: 1, net: 'GND' }, { n: '3', x: 0, y: -1, net: 'LAST' }]).two('D1', 30, 57 - dy, 'LAST', '+24V', { value: 'SS54' }).part('J1', { x: 74, y: 60 }, [{ n: '1', x: 0, y: 0, net: 'LAST' }, { n: '2', x: 0, y: 5, net: '+24V' }, { n: '3', x: 0, y: 10, net: 'GND' }], { lib: 'Connector:Klemme', body: [8, 14], thru: 1.2 }); return m.board }, nah = gutachten(relais(14)), weit = gutachten(relais(35))
  ok(!nah.points.some(p => p.key === 'freilauf') && weit.points.some(p => p.key === 'freilauf'), `Freilaufdiode: ${weit.points.find(p => p.key === 'freilauf')?.title ?? weit.text} / ${nah.minor.join()}`) }
{ const leer = gutachten(new Mini().board), eins = gutachten(new Mini().two('R1', 20, 20, 'A', 'B').board); ok(leer.verdict === 'nicht beurteilt' && eins.verdict === 'nicht beurteilt' && !/sinnvoll/.test(leer.text + eins.text), `nichts messbar heißt nicht „sinnvoll“: ${eins.text}`) }
console.log('Antwort für die KI')
{
  const v = opinionView(all.get('steuerung')!) as { verdict: string; points: { if_left: string; at: object[] }[]; good: string[] }, l = opinionLines(all.get('steuerung')!)
  ok(v.verdict === 'sinnvoll' && v.points.every(p => p.if_left && p.at.length) && v.good.length > 0 && l.length === v.points.length + 1, 'Urteil, Punkte mit Folge und Ort, gute Lösungen; Kurzfassung je Punkt eine Zeile')
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
