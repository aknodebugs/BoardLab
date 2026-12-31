// Gutachten zu Anordnung und Verlegung: gute Platinen bleiben ohne Rüge, absichtlich verschlechterte fallen auf:  npx tsx tests/gutachten.ts
import { readFileSync, readdirSync } from 'node:fs'
import { readDemo } from '../src/core/demos'
import { antennaArea } from '../src/core/design/place'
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
  { let x = pi; [...new Set(placeMetrics(pi).decaps.map(d => d.cap))].forEach((c, i) => { x = to(x, c, x.bbox.minX + 5 + 3 * i, x.bbox.minY + 5) }); ok(gutachten(x).verdict === 'noch nicht fertig verlegt' && has(x, 'stuetzkondensator', 'wichtig'), `alle Kondensatoren in einer Ecke: ${say(x)}`) }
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
    ok(g.verdict === 'noch nicht fertig verlegt' && g.points.filter(p => p.level === 'wichtig').length >= 2 && g.points.some(p => p.key === 'kreuzungen') && g.points.some(p => p.key === 'stuetzkondensator') && g.points.length <= GUTACHTEN_MAX, `Kleinteile verwürfelt: ${say(x)}`)
    ok(g.notJudged.length > 0 && !g.points.some(p => p.part === 'verlegung'), `unverlegt: Verlegung steht als nicht beurteilt da (${g.notJudged.at(-1)})`)
  }
  { const g = gutachten(sps); ok(g.points.every(p => p.what && p.why && p.advice && p.spots.length > 0 && p.count >= p.spots.length && p.spots.every(s => Number.isFinite(s.at.x))), 'jeder Punkt nennt Stelle, Folge und Vorschlag') }
}
{ // Freilaufdiode: 14 mm sind Kleinkram, 35 mm ein Punkt
  const relais = (dy: number) => { const m = new Mini(80, 90); m.part('Q1', { x: 30, y: 60 }, [{ n: '1', x: -1, y: 1, net: 'GATE' }, { n: '2', x: 1, y: 1, net: 'GND' }, { n: '3', x: 0, y: -1, net: 'LAST' }]).two('D1', 30, 57 - dy, 'LAST', '+24V', { value: 'SS54' }).part('J1', { x: 74, y: 60 }, [{ n: '1', x: 0, y: 0, net: 'LAST' }, { n: '2', x: 0, y: 5, net: '+24V' }, { n: '3', x: 0, y: 10, net: 'GND' }], { lib: 'Connector:Klemme', body: [8, 14], thru: 1.2 }); return m.board }, nah = gutachten(relais(14)), weit = gutachten(relais(35))
  ok(!nah.points.some(p => p.key === 'freilauf') && weit.points.some(p => p.key === 'freilauf'), `Freilaufdiode: ${weit.points.find(p => p.key === 'freilauf')?.title ?? weit.text} / ${nah.minor.join()}`) }
{ const leer = gutachten(new Mini().board), eins = gutachten(new Mini().two('R1', 20, 20, 'A', 'B').board); ok(leer.verdict === 'nicht beurteilt' && eins.verdict === 'nicht beurteilt' && !/sinnvoll/.test(leer.text + eins.text), `nichts messbar heißt nicht „sinnvoll“: ${eins.text}`) }
console.log('Nur mit Nachweis: gut, Mangel oder nicht beurteilt mit Grund')
{
  const state = (b: Board, t: string) => { const l = gutachten(b).topics.filter(x => x.topic === t); return l.some(x => x.state === 'mangel') ? 'mangel' : l.some(x => x.state === 'gut') ? 'gut' : l.length ? 'offen' : '' }
  const key = (b: Board, k: string) => gutachten(b).points.find(p => p.key === k)
  // Antenne: Massefläche auf beiden Lagen unter dem Modul
  for (const id of ['co2-wolke', 'sensorknoten', 'steuerung']) {
    const b = all.get(id)!, u = b.footprints.find(f => /ESP32/.test(f.value))!, area = antennaArea(u)!, x: Board = { ...b, zones: [...b.zones, ...['F.Cu', 'B.Cu'].map(layer => ({ layer, net: b.nets.findIndex(n => /^\/?GND$/.test(n)), polys: [area], filled: true }))] }
    ok(state(b, 'Antenne') === 'gut' && state(x, 'Antenne') === 'mangel' && key(x, 'antenne')?.level === 'wichtig' && gutachten(x).verdict !== 'sinnvoll', `${id}: Masse unter der Antenne von ${u.ref} ist wichtig, ohne sie ist das Feld belegt frei`)
    // Steht das Verbot nicht in der Platine, muss die Antennenregel es allein finden
    const y: Board = { ...x, pourCutouts: [] }; ok(key(y, 'antenne')?.level === 'wichtig', `${id}: auch ohne eingetragenen Sperrbereich`)
  }
  // Schaltschleife, die sich nicht bestimmen lässt
  const akku = gutachten(all.get('akku-notstrom')!); ok(state(all.get('akku-notstrom')!, 'Schaltschleifen') === 'offen' && /U2/.test(akku.topics.find(t => t.topic === 'Schaltschleifen')!.text) && /Nicht beurteilt: .*Schaltschleifen/.test(akku.text) && !/nichts Wesentliches/.test(akku.text), `Schleife ohne Ergebnis steht im Urteil: ${akku.text}`)
  // Teilverlegt
  const pi = all.get('pi-feldbus')!, part = gutachten({ ...pi, tracks: pi.tracks.slice(0, Math.floor(pi.tracks.length * 0.15)), vias: [] })
  ok(part.verdict === 'noch nicht fertig verlegt' && /Verbindungen sind offen/.test(part.text) && !part.good.some(t => /Umwege|Signallänge|sauber/.test(t)), `nur 15 % der Bahnen: ${part.text}`)
  // Versorgung: Lob nur mit Strom und gerechneter Reserve
  const line = (w: number, amps?: number) => { const m = new Mini(120, 60); m.part('J1', { x: 5, y: 30 }, [{ n: '1', x: 0, y: -2.5, w: 2.5, h: 2.5, net: '+24V' }, { n: '2', x: 0, y: 2.5, w: 2.5, h: 2.5, net: 'GND' }], { value: 'Klemme', lib: 'TerminalBlock:MKDS', body: [7, 10], thru: 1.3 }).part('J2', { x: 114, y: 30 }, [{ n: '1', x: 0, y: -2.5, w: 2.5, h: 2.5, net: '+24V' }, { n: '2', x: 0, y: 2.5, w: 2.5, h: 2.5, net: 'GND' }], { value: 'Motor', lib: 'TerminalBlock:MKDS', body: [7, 10], thru: 1.3 }).track('+24V', [[5, 27.5], [114, 27.5]], w).track('GND', [[5, 32.5], [114, 32.5]], 3); if (amps) m.board.rules = { ...m.board.rules!, netCurrent: { '+24V': amps, GND: amps } }; return m.board }
  const blind = line(0.2), burnt = line(0.2, 3), firm = line(3, 3)
  ok(state(blind, 'Versorgungswege') === 'offen' && /Strom nicht bekannt.*0,7 A/.test(gutachten(blind).notJudged.join()) && !gutachten(blind).good.some(t => /kräftig|\+24V/.test(t)), `0,2 mm ohne Strom: ${gutachten(blind).notJudged[0]}`)
  ok(key(burnt, 'strom')?.level === 'wichtig' && gutachten(burnt).verdict !== 'sinnvoll', `0,2 mm mit 3 A: ${key(burnt, 'strom')?.what}`)
  ok(state(firm, 'Versorgungswege') === 'gut' && /facher Reserve/.test(gutachten(firm).good.join()), `3 mm mit 3 A: ${gutachten(firm).good.find(t => /Reserve/.test(t))}`)
  // Messleitung neben dem Schaltknoten
  const buck = (near: boolean) => {
    const m = new Mini(80, 60); m.part('U1', { x: 20, y: 20 }, [{ n: '1', x: -1.2, y: -0.95, w: 0.7, h: 0.5, net: 'BST' }, { n: '2', x: -1.2, y: 0, w: 0.7, h: 0.5, net: 'GND' }, { n: '3', x: -1.2, y: 0.95, w: 0.7, h: 0.5, net: 'FB' }, { n: '4', x: 1.2, y: 0.95, w: 0.7, h: 0.5, net: '+24V' }, { n: '5', x: 1.2, y: 0, w: 0.7, h: 0.5, net: '+24V' }, { n: '6', x: 1.2, y: -0.95, w: 0.7, h: 0.5, net: 'SW' }], { value: 'TPS54331', lib: 'Package_SO:SOT-23-6', body: [1.6, 3] })
    ;['BOOT', 'GND', 'FB', 'EN', 'VIN', 'PH'].forEach((n, i) => { m.board.footprints[0].pads[i].pin = n })
    m.part('L1', { x: 36, y: 12 }, [{ n: '1', x: -3, y: 0, net: 'SW', w: 2, h: 4 }, { n: '2', x: 3, y: 0, net: '+5V', w: 2, h: 4 }], { value: '10uH', lib: 'Inductor_SMD:L_7.3x7.3', body: [7.3, 7.3] }).part('U2', { x: 65, y: 45 }, ['AIN', 'GND', '', '', '+5V', 'SDA', 'SCL', ''].map((net, i) => ({ n: String(i + 1), x: i < 4 ? -2.5 : 2.5, y: (i % 4) * 1.27 - 1.9, h: 0.6, net })), { value: 'ADS1115', lib: 'Package_SO:MSOP-10', body: [4, 5] }).two('R6', 24, 6, '+24V', 'AIN', { value: '1M' })
    m.track('SW', [[21.2, 19.05], [21.2, 12], [33, 12]], 0.5); m.track('AIN', near ? [[24.8, 6], [24.8, 11.45], [30, 11.45], [30, 43.1], [62.5, 43.1]] : [[24.8, 6], [24.8, 3], [74, 3], [74, 50], [60, 50], [60, 43.1], [62.5, 43.1]]); return m.board
  }
  const bad = key(buck(true), 'messleitung'), fern = gutachten(buck(false)); ok(!!bad && bad.refs.includes('U2') && !fern.points.some(p => p.key === 'messleitung' || p.key === 'umwege') && !fern.minor.some(t => /Umweg/.test(t)), `Messleitung am Schaltknoten: ${bad?.what ?? 'nicht gefunden'}; weit außen herum bleibt sie ohne Rüge`)
  // Halbbrücke: Schleife wird nicht gerechnet, steht also da
  const half = new Mini(60, 40); for (const [ref, y, d, src, g] of [['Q1', 12, 'VM', 'PH', 'GH'], ['Q2', 24, 'PH', 'GND', 'GL']] as const) { half.part(ref, { x: 20, y }, [{ n: '1', x: -2, y: 3, net: g }, { n: '2', x: 0, y: -2, w: 5, h: 4, net: d }, { n: '3', x: 2, y: 3, net: src }], { value: 'IRLR7843', lib: 'TO-252', body: [6.5, 10] }); half.board.footprints.at(-1)!.pads.forEach((p, i) => { p.pin = ['G', 'D', 'S'][i] }) }
  ok(gutachten(half.board).topics.some(t => t.topic === 'Schaltschleifen' && t.state === 'nicht beurteilt' && /Q1\/Q2/.test(t.text)), 'Halbbrücke Q1/Q2: Schleife steht als nicht beurteilt da')
  // Aktiver Oszillator ist kein Quarz
  const takt = (osz: boolean) => { const m = new Mini(80, 50); m.part('U1', { x: 20, y: 20 }, ['+3V3', 'GND', 'X1', 'X2', 'A', 'B', 'C', 'D'].map((net, i) => ({ n: String(i + 1), x: i < 4 ? -2.5 : 2.5, y: (i % 4) * 1.27 - 1.9, h: 0.6, net })), { value: 'STM32G031', lib: 'Package_SO:SOIC-8', body: [4, 5] }); return osz ? m.part('Y1', { x: 61, y: 21 }, [{ n: '1', x: -1, y: -1, net: '+3V3' }, { n: '2', x: -1, y: 1, net: 'GND' }, { n: '3', x: 1, y: 1, net: 'X1' }, { n: '4', x: 1, y: -1, net: '+3V3' }], { value: '25MHz Oszillator', lib: 'Oscillator:SMD_3225', body: [3.2, 2.5] }).board : m.part('Y1', { x: 61, y: 21 }, [{ n: '1', x: 0, y: -1, net: 'X1' }, { n: '2', x: 0, y: 1, net: 'X2' }], { value: '8MHz', lib: 'Crystal:SMD_3225', body: [3.2, 2.5] }).board }
  ok(has(takt(false), 'quarz', 'wichtig') && !has(takt(true), 'quarz'), 'Quarz 40 mm entfernt: wichtig; fertiger Oszillator dort: keine Rüge')
  // Fühler: Umgebung, Überwachung oder unklar
  const temp = (value: string, net: string) => { const b = all.get('co2-wolke')!, i = b.footprints.findIndex(f => /SCD4/.test(f.value)), n = b.nets.length, f = b.footprints[i], x = { ...b, nets: [...b.nets, net], footprints: b.footprints.map((o, k) => k === i ? { ...f, value, lib: 'SOT-23', props: {}, pads: f.pads.map((p, j) => j === 1 ? { ...p, net: n } : p) } : o) }, z = bodyBox(f), l = bodyBox(b.footprints.find(f => f.ref === 'L1')!); return to(x, 'L1', z[2] + (l[2] - l[0]) / 2 + 1.5, f.at.y) }
  ok(has(temp('SHT31-DIS', 'X'), 'fuehler-waerme', 'wichtig') && !has(temp('TMP235', 'NTC_FET'), 'fuehler-waerme') && !has(temp('TMP235', 'NTC_FET'), 'fuehler-frage') && has(temp('TMP235', 'X'), 'fuehler-frage', 'empfehlung'), 'Klimafühler an der Spule: wichtig; TMP235 am Netz NTC_FET: richtig dort; ohne sprechenden Namen: Frage')
  // Fertigungsmaße stehen daneben und ändern das Urteil nicht, elektrische Verstöße schließen „sinnvoll" aus
  const mod = (o: Partial<Board>): Board => ({ ...pi, ...o }), t0 = pi.tracks.find(t => t.w <= 0.3)!, v0 = pi.vias[0]
  for (const [what, b, label] of [['Leiterbahn 0,05 mm', mod({ tracks: pi.tracks.map(t => t === t0 ? { ...t, w: 0.05 } : t) }), 'Leiterbahnbreite'], ['Restring 0,03 mm', mod({ vias: pi.vias.map(v => v === v0 ? { ...v, d: v.drill + 0.06 } : v) }), 'Restring|Via']] as const) {
    const g = gutachten(b); ok(g.verdict === 'sinnvoll' && !g.points.some(p => /^regel/.test(p.key)) && /^Fertigung: .* gegen Profil /.test(g.fab) && new RegExp(label).test(g.fab) && /Fehler/.test(g.fab) && !/nichts Wesentliches/.test(g.text), `${what}: ${g.verdict}, daneben „${g.fab}"`)
    ok((opinionView(b) as { fabrication?: string }).fabrication === g.fab && opinionLines(b).includes(g.fab), `${what}: Die KI bekommt die Zeile auch`)
  }
  ok(!has(pi, 'regelfehler') && gutachten(pi).verdict === 'sinnvoll', `ohne Eingriff: ${gutachten(pi).fab || 'keine Zeile zur Fertigung'}`)
  // Zwei Bahnen nebeneinander: derselbe Abstand ist bei 3,3 V ein Fertigungsmaß, bei 60 V elektrisch zu klein
  const pair = (net: string, gap: number, own?: Board['rules']) => { const m = new Mini(60, 40); for (const [ref, x] of [['J1', 5], ['J2', 55]] as const) m.part(ref, { x, y: 20 }, [{ n: '1', x: 0, y: -4, w: 2, h: 2, net }, { n: '2', x: 0, y: 4, w: 2, h: 2, net: 'GND' }], { value: 'Klemme', lib: 'TerminalBlock:MKDS', body: [7, 12], thru: 1 }); m.track(net, [[5, 16], [55, 16]], 1).track('GND', [[5, 24], [12, 24], [12, 17 + gap], [48, 17 + gap], [48, 24], [55, 24]], 1); if (own) m.board.rules = own; return m.board }
  const low = pair('+3V3', 0.08), high = pair('+60V', 0.08), touch = pair('+3V3', -0.2)
  ok(!has(low, 'regelfehler') && /Kupferabstand/.test(gutachten(low).fab), `0,08 mm bei 3,3 V: ${gutachten(low).fab}`)
  ok(has(high, 'regelfehler', 'wichtig') && !/Kupferabstand/.test(gutachten(high).fab) && gutachten(high).verdict !== 'sinnvoll', `0,08 mm bei 60 V: ${key(high, 'regelfehler')?.what}`)
  const at = { x: t0.a.x + (t0.b.x - t0.a.x) / 2, y: t0.a.y + (t0.b.y - t0.a.y) / 2 }, cut = mod({ footprints: [...pi.footprints, { ...pi.footprints[0], ref: 'H9', value: 'Loch', lib: 'MountingHole:M2', at, graphics: [], pads: [{ ...pi.footprints[0].pads[0], num: '', net: 0, type: 'npth' as never, shape: 'circle' as never, at, size: { x: 2, y: 2 }, drill: { d: 2 } as never }] } as Board['footprints'][number]] })
  ok(/Bohrung zu Kupfer/.test(key(cut, 'regelfehler')?.what ?? ''), `Loch durch eine Bahn: ${key(cut, 'regelfehler')?.what}`)
  ok(/Kurzschluss/.test(key(touch, 'regelfehler')?.what ?? '') && gutachten(touch).verdict !== 'sinnvoll', `Berührung: ${key(touch, 'regelfehler')?.what}`)
  for (const [id, b] of all) { const g = gutachten(b), open = g.topics.filter(t => t.state === 'nicht beurteilt'); ok(open.every(t => t.text.length > 10 && g.notJudged.some(n => n.includes(t.text))) && (!open.length || !/nichts Wesentliches/.test(g.text)), `${id}: ${open.length} offene Themen genannt`) }
}
console.log('Antwort für die KI')
{
  const v = opinionView(all.get('steuerung')!) as { verdict: string; points: { if_left: string; at: object[] }[]; good: string[] }, l = opinionLines(all.get('steuerung')!)
  ok(v.verdict === 'sinnvoll' && v.points.every(p => p.if_left && p.at.length) && v.good.length > 0 && l.length === v.points.length + (gutachten(all.get('steuerung')!).fab ? 2 : 1), 'Urteil, Punkte mit Folge und Ort, gute Lösungen; Kurzfassung je Punkt eine Zeile')
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
