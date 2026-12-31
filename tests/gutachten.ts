// Gutachten zu Anordnung und Verlegung: gute Platinen bleiben ohne Rüge, absichtlich verschlechterte fallen auf:  npx tsx tests/gutachten.ts
import { readFileSync, readdirSync } from 'node:fs'
import { readDemo } from '../src/core/demos'
import { antennaArea } from '../src/core/design/place'
import { bodyBox, moveFootprint } from '../src/core/edit/edit'
import type { Board } from '../src/core/model'
import { forgetCatalog, learnCatalog } from '../src/core/parts/catalog'
import { gutachten, GUTACHTEN_MAX } from '../src/core/quality/gutachten'
import { layoutQuality } from '../src/core/quality/quality'
import { netInfo } from '../src/core/quality/common'
import { placeMetrics } from '../src/core/quality/placeMetrics'
import { routeMetrics } from '../src/core/quality/routeMetrics'
import { rulesOf } from '../src/core/rules'
import { opinionShort as opinionLines, opinionView } from '../src/mcp/quality'
import { Bench } from './fixtures/bench'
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
for (const [id, b] of all) { const g = gutachten(b); ok(g.verdict === (id === 'akku-notstrom' ? 'Wichtiges offen' : 'sinnvoll') && g.points.length <= 3 && g.points.every(p => p.level !== 'wichtig') && g.good.length > 0, `${id}: ${g.points.length} Punkte, ${g.good.length} gute Lösungen genannt`) }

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
  const akku = gutachten(all.get('akku-notstrom')!); ok(state(all.get('akku-notstrom')!, 'Schaltschleifen') === 'offen' && /U2/.test(akku.topics.find(t => t.topic === 'Schaltschleifen')!.text) && /Wichtiges offen: .*Schaltschleifen/.test(akku.text) && !/nichts Wesentliches/.test(akku.text), `Schleife ohne Ergebnis steht im Urteil: ${akku.text}`)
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
  for (const [what, b, label] of [['Leiterbahn 0,09 mm', mod({ tracks: pi.tracks.map(t => t === t0 ? { ...t, w: 0.09 } : t) }), 'Leiterbahnbreite'], ['Restring 0,03 mm', mod({ vias: pi.vias.map(v => v === v0 ? { ...v, d: v.drill + 0.06 } : v) }), 'Restring|Via']] as const) {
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
  // Zwei Bahnen nebeneinander über 36 mm, sonst sauber; own: Netzklasse mit eigenem Abstand, u: eingetragene Spannungen
  const duo = (a: string, b: string, gap: number, own?: number, u: Record<string, number> = {}, more?: (m: Mini) => void) => {
    const m = new Mini(60, 40); for (const [ref, x] of [['J1', 5], ['J2', 55]] as const) m.part(ref, { x, y: 20 }, [{ n: '1', x: 0, y: -8, w: 2, h: 2, net: a }, { n: '2', x: 0, y: 8, w: 2, h: 2, net: b }], { value: 'Klemme', lib: 'TerminalBlock:MKDS', body: [7, 20], thru: 1.2 })
    m.track(a, [[5, 12], [9, 16], [51, 16], [55, 12]], 0.3).track(b, [[5, 28], [9, 24], [12, 19.3 + gap], [15, 16.3 + gap], [45, 16.3 + gap], [48, 19.3 + gap], [51, 24], [55, 28]], 0.3); more?.(m)
    m.board.rules = { ...rulesOf(m.board), clearance: 0.1, ...(own ? { classes: [{ name: 'Leistung', nets: [a], clearance: own }] } : {}) } as Board['rules']
    return Object.keys(u).length ? { ...m.board, netVolts: Object.fromEntries(Object.entries(u).map(([n, v]) => [n, { min: v, nom: v, max: v, source: 'nutzer' as const }])) } as Board : m.board
  }
  const el = (b: Board) => has(b, 'regelfehler', 'wichtig') && gutachten(b).verdict !== 'sinnvoll', made = (b: Board, k = 'Kupferabstand') => !has(b, 'regelfehler') && gutachten(b).fab.includes(k)
  ok(el(duo('+60V', 'SIG_B', 0.08)), '+60 V neben einem Signal ohne Spannung, 0,08 mm: die andere Seite zählt als 0 V')
  ok(el(duo('HV', 'SIG_B', 0.15, 0.2, { HV: 400 })), '400 V eingetragen, Nachbar unbekannt, 0,15 mm')
  // Nah am bekannten Potential: Messleitung hinter 100 Ω, Gate des oberen Transistors, Sicherung
  const tied = (m: Mini, how: string) => {
    if (how === 'R') { m.two('R1', 30, 30, '+60V', 'SIG_B', { value: '100' }).part('U1', { x: 40, y: 32 }, [{ n: '1', x: -1, y: 0, net: 'SIG_B' }, { n: '2', x: 1, y: 0, net: 'OUT' }], { value: 'INA180A1', lib: 'SOT-23-5' }); m.board.footprints.at(-1)!.pads.forEach((p, k) => { p.pin = ['IN+', 'OUT'][k] }); for (const f of m.board.footprints) if (/^J/.test(f.ref)) f.pads.length = 1 }
    if (how === 'F') m.two('F1', 30, 30, '+60V', 'SIG_B', { value: '2A' })
    if (how === 'G') { m.part('Q1', { x: 40, y: 32 }, [{ n: '1', x: -2, y: 0, net: 'SIG_B' }, { n: '2', x: 0, y: 0, net: 'LAST' }, { n: '3', x: 2, y: 0, net: '+60V' }], { value: 'IRF9540', lib: 'TO-220' }); m.board.footprints.at(-1)!.pads.forEach((p, k) => { p.pin = ['G', 'D', 'S'][k] }) }
  }
  for (const [how, what] of [['R', 'Messleitung hinter 100 Ω'], ['F', 'hinter der Sicherung'], ['G', 'Gate zur eigenen Source']]) { const b = duo('+60V', 'SIG_B', 0.08, undefined, {}, m => tied(m, how)); ok(!has(b, 'regelfehler') && /Kupferabstand/.test(gutachten(b).fab), `60 V, ${what}: kein Fehlalarm (${key(b, 'regelfehler')?.what ?? 'Fertigung'})`) }
  // Unbekannte Spannungen: Bequemlichkeitsregel gegen Spannungsklasse
  ok(made(duo('MOTOR_A', 'MOTOR_B', 0.15, 0.2)), '0,15 mm bei Klasse 0,2 mm, beide Spannungen unbekannt: Fertigungsmaß')
  ok(el(duo('MOTOR_A', 'MOTOR_B', 0.12, 0.2)), '0,12 mm bei Klasse 0,2 mm: unter 0,13 mm zählt es')
  ok(el(duo('NETZ_A', 'SIG_B', 0.3, 0.5)), '0,3 mm bei Klasse 0,5 mm: Die Klasse meint eine Spannung')
  // Weit unter der Fertigungsgrenze
  ok(el(duo('SIG_A', 'SIG_B', 0.02)) && made(duo('SIG_A', 'SIG_B', 0.08)), '0,02 mm zwischen Signalen zählt elektrisch, 0,08 mm als Fertigungsmaß')
  ok(el(mod({ tracks: pi.tracks.map(t => t === t0 ? { ...t, w: 0.05 } : t) })), 'Leiterbahn 0,05 mm: halbe Fertigungsgrenze')
  // Kante
  const over = (y: number, lib?: string) => { const b = duo('+5V', 'SIG_B', 1, undefined, {}, m => { m.track('+5V', [[5, 12], [5, y]], 0.3); if (lib) m.part('J9', { x: 5, y: 1 }, [{ n: '1', x: 0, y: 0, w: 1.5, h: 2.4, net: '+5V' }], { value: 'Kontakt', lib, body: [2, 2] }) }); return b }
  ok(el(over(-3)) && /Kante/.test(key(over(-3), 'regelfehler')!.what) && /Fräsen/.test(key(over(-3), 'regelfehler')!.why), `Bahn 3 mm über die Kante: ${key(over(-3), 'regelfehler')?.what}`)
  ok(el(over(0.17)) && made(over(0.3), 'Abstand zur Kante'), 'Bahn 0,02 mm an der Kante zählt, 0,15 mm ist ein Fertigungsmaß')
  ok(!has(over(0, 'Connector:PCIexpress_EdgeFinger'), 'regelfehler') && el(over(0)), 'Kontaktfinger an der Kante sind gewollt')
  ok(!has({ ...over(-3), look: { edgePlating: true } }, 'regelfehler'), 'Kantenmetallisierung bestellt: Kupfer darf über die Kante')
  ok(!has(over(6), 'regelfehler') && !has(duo('+5V', 'SIG_B', 1, undefined, {}, m => m.part('J9', { x: 5, y: 1.3 }, [{ n: '1', x: 0, y: 0, w: 1.5, h: 2.5, net: '+5V' }], { value: 'Buchse', lib: 'CONN-SMD_4P', body: [2, 2] })), 'regelfehler'), 'Buchse mit Pad 0,05 mm an der Kante: kein Fehlalarm')
  const loch = (net: string) => duo('+5V', 'SIG_B', 1, undefined, {}, m => { m.zone(net, 'B.Cu', 12, 6, 48, 36).part('H1', { x: 30, y: 30 }, [{ n: '', x: 0, y: 0, w: 3.2, h: 3.2, net: '' }], { value: 'Loch', lib: 'MountingHole:M3', thru: 3.2 }); m.board.footprints.at(-1)!.pads[0].type = 'np_thru' as never })
  ok(!has(loch('GND'), 'regelfehler') && /Bohrung zu Kupfer/.test(key(loch('+5V'), 'regelfehler')?.what ?? ''), `Fläche bis ans Schraubloch: bei Masse harmlos (${key(loch('GND'), 'regelfehler')?.what ?? ''}), bei +5 V nicht: ${key(loch('+5V'), 'regelfehler')?.what}`)
  // Fläche bündig an der Kante: Masse ist eine Empfehlung, solange dort auf keiner anderen Lage ein fremdes Netz ansteht
  const rand = (...z: [net: string, layer: string, x0: number, x1: number][]) => duo('+5V', 'SIG_B', 1, undefined, {}, m => { for (const [net, layer, x0, x1] of z) m.zone(net, layer, x0, 0, x1, 6) })
  const gnd = rand(['GND', 'F.Cu', 10, 40]), clash = rand(['GND', 'F.Cu', 10, 40], ['+5V', 'B.Cu', 30, 50]), apart = rand(['GND', 'F.Cu', 10, 20], ['+5V', 'B.Cu', 30, 50])
  ok(!has(gnd, 'regelfehler') && has(gnd, 'regelwarnung', 'empfehlung') && gutachten(gnd).verdict === 'sinnvoll', `Massefläche bündig an der Kante: ${key(gnd, 'regelwarnung')?.what}`)
  ok(has(rand(['+5V', 'F.Cu', 10, 40]), 'regelfehler', 'wichtig'), 'Versorgungsfläche an der Kante bleibt ein Mangel')
  ok(key(clash, 'regelfehler')?.count === 2 && key(apart, 'regelfehler')?.count === 1 && has(apart, 'regelwarnung', 'empfehlung'), 'Masse und +5 V auf zwei Lagen an derselben Kante: beide Mangel; 10 mm auseinander nur +5 V')
  // Eigener Abstand eines Pads
  const wide = duo('SIG_A', 'SIG_B', 1.5, undefined, {}, m => { m.track('SIG_B', [[5, 28], [2.5, 25.5], [2.5, 13]], 0.2) }); for (const f of wide.footprints) f.pads[0].clearance = 3
  ok(!/Kupferabstand/.test(gutachten(wide).fab) && gutachten(wide).verdict !== 'sinnvoll' && gutachten(wide).points.some(p => /eigener Abstand 3 mm/.test(p.what)), `eigener Abstand 3 mm am Pad ist elektrisch: ${gutachten(wide).points.find(p => /^regel/.test(p.key))?.what}`)
  // Offenes mit Ort; ein Leistungsteil ohne jede Zahl heißt nicht „sinnvoll"
  const notstrom = gutachten(all.get('akku-notstrom')!); ok(notstrom.verdict === 'Wichtiges offen' && /^Soweit beurteilt ohne Mangel, Wichtiges offen: Versorgungswege, Schaltschleifen und Wärme/.test(notstrom.text), notstrom.text)
  ok(notstrom.notJudged.some(t => /^Versorgungswege: .*„Strom je Leiterbahn“/.test(t)) && notstrom.notJudged.some(t => /^Wärme: .*„Strom & Wärme“/.test(t)), 'Versorgung und Wärme nennen, wo die Angabe hinkommt')
  ok(['sensorknoten', 'co2-wolke', 'pi-feldbus', 'hdmi-umschalter'].every(id => gutachten(all.get(id)!).verdict === 'sinnvoll'), 'kleine Platinen ohne Leistungsteil bleiben „sinnvoll"')
  // 48 V statt 24 V: nur nach der strengeren Ausgabe der Norm zu eng, das ändert das Urteil nicht
  const v48 = { ...all.get('steuerung')!, netVolts: { '24V': { min: 48, nom: 48, max: 48, source: 'nutzer' as const } } }, g48 = gutachten(v48)
  ok(g48.verdict === 'sinnvoll' && !g48.points.some(p => /^regel/.test(p.key)) && g48.minor.some(t => /je nach Ausgabe der Norm zu knapp/.test(t)), `Steuerung an 48 V: ${g48.verdict}, dazu ein Hinweis`)
}
console.log('Regeln am Kupfer fließen ein: Messabgriff, Engstelle, Fühler, HF-Leitung')
{
  learnCatalog([{ code: 'C910001', descr: '24A 2P 7.62mm Screw Terminal Blocks', category: 'Screw Terminal Blocks' }, { code: 'C910002', descr: '60V 100A 3mΩ@10V N-channel MOSFETs', category: 'MOSFETs' }])
  const view = (b: Board, topic: string) => gutachten(b).topics.filter(t => t.topic === topic), lack = (b: Board, k: string) => gutachten(b).points.some(p => p.key === k) && gutachten(b).verdict !== 'sinnvoll'
  const shunt = (tap: [number, number]) => new Bench()
    .part('Q1', 'BSC028N06NS', 'TDSON-8', 20, 30, [['1', 'S', 'SH', 0, 0, 4, 5], ['4', 'G', 'G', 0, -4, 0.6, 0.6], ['5', 'D', 'VM', 0, 6, 4, 4]])
    .part('RS1', '1mΩ', 'R_2512', 38, 30, [['1', '', 'SH', -3, 0, 1.5, 3], ['2', '', 'GND', 3, 0, 1.5, 3]]).part('J1', 'Klemme', 'TB', 60, 30, [['1', '', 'GND', 0, 0, 4, 4], ['2', '', 'VM', 0, 8, 4, 4]])
    .part('U1', 'INA180A1', 'SOT-23-5', 38, 12, [['1', 'OUT', 'MESS', -1, -1.3, 0.6, 1], ['2', 'GND', 'GND', 0, -1.3, 0.6, 1], ['3', 'IN+', 'SH', -1, 1.3, 0.6, 1], ['4', 'IN-', 'GND', 1, 1.3, 0.6, 1]])
    .box('SH', 'F.Cu', 17, 27, 36, 33).box('GND', 'F.Cu', 40, 27, 63, 33).track('SH', 0.2, ...(tap[0] > 30 ? [[37, 13.3], [37, tap[1]], tap] : [[37, 13.3], [tap[0], 20], tap]) as [number, number][]).track('GND', 0.2, [39, 13.3], [39, 30], [41, 30]).track('VM', 2, [20, 36], [40, 44], [60, 38]).track('GND', 0.3, [38, 10.7], [70, 10.7], [70, 30], [60, 30]).b
  ok(lack(shunt([21, 28]), 'kelvin') && view(shunt([21, 28]), 'Messleitungen')[0]?.state === 'mangel', `Abgriff am Transistor statt am Messwiderstand: ${gutachten(shunt([21, 28])).points.find(p => p.key === 'kelvin')?.title}`)
  ok(!lack(shunt([35, 30]), 'kelvin') && view(shunt([35, 30]), 'Messleitungen').some(t => t.state === 'gut' && /RS1/.test(t.text)), `Abgriff am Pad: ${view(shunt([35, 30]), 'Messleitungen').map(t => `${t.state}, ${t.text}`)[0]}`)
  const neck = (w: number) => new Bench(100, 40).part('J1', 'KF7.62-2P', 'TB', 20, 20, [['1', '', 'PH_A', 0, 0, 4, 4]], { LCSC: 'C910001' }).part('Q1', 'BSC028N06NS', 'TDSON-8', 60, 20, [['1', 'S', 'GND', 4, 0, 1, 4], ['4', 'G', 'G1', 4, 3.5, 0.6, 0.6], ['5', 'D', 'PH_A', 0, 0, 4, 5]], { LCSC: 'C910002' })
    .area('PH_A', 'F.Cu', [14, 13], [38, 13], [38, 20 - w / 2], [43, 20 - w / 2], [43, 13], [63, 13], [63, 27], [43, 27], [43, 20 + w / 2], [38, 20 + w / 2], [38, 27], [14, 27]).b
  ok(lack(neck(0.5), 'bottleneck') && view(neck(0.5), 'Versorgungswege')[0]?.state === 'mangel' && !lack(neck(14), 'bottleneck'), `Steg 0,5 mm in der Fläche: ${gutachten(neck(0.5)).points.find(p => p.key === 'bottleneck')?.title}`)
  const ntc = (d: number) => new Bench(120, 60).box('GND', 'B.Cu', 1, 1, 119, 59).part('Q1', 'BSC028N06NS', 'TDSON-8_5x6mm', 20, 30, [['1', 'S', 'GND', -2.5, 0, 0.6, 4], ['4', 'G', 'G', -2.5, 3, 0.6, 0.6], ['5', 'D', 'PH', 1, 0, 4, 4.5]]).part('RT1', '10k NTC', 'R_0603', 20 + d, 30, [['1', '', 'NTC_FET', -0.8, 0, 0.8, 0.8], ['2', '', 'GND', 0.8, 0, 0.8, 0.8]]).b
  ok(lack(ntc(80), 'sensor-place') && !lack(ntc(9), 'sensor-place'), `Fühler der Endstufe 80 mm entfernt: ${gutachten(ntc(80)).points.find(p => p.key === 'sensor-place')?.title}; 9 mm daneben bleibt ohne Rüge`)
  const hf = (w: number) => { const t = new Bench(); t.b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; t.b.thickness = 1.6; for (const l of ['In1.Cu', 'In2.Cu', 'B.Cu']) t.box('GND', l, 1, 1, 79, 59)
    return t.part('U1', 'MAX-M10S', 'LCC-18', 10, 30, [['11', 'RF_IN', 'HF', 0, 0, 0.8, 0.8], ['12', 'GND', 'GND', 0, 2, 0.8, 0.8]]).part('J1', 'SMA', 'SMA', 35, 30, [['1', 'SIG', 'HF', 0, 0, 1, 1], ['2', 'GND', 'GND', 0, 4, 2, 2]]).track('HF', w, [10, 30], [35, 30]).b }
  ok(lack(hf(0.1), 'rf-width') && view(hf(0.35), 'Antenne').some(t => t.state === 'gut' && /50 Ω/.test(t.text)), `HF-Leitung: 0,1 mm ${gutachten(hf(0.1)).points.find(p => p.key === 'rf-width')?.title}; 0,35 mm ${view(hf(0.35), 'Antenne')[0]?.text}`)
  forgetCatalog()
}
console.log('Antwort für die KI')
{
  const v = opinionView(all.get('steuerung')!) as { verdict: string; points: { if_left: string; at: object[] }[]; good: string[] }, l = opinionLines(all.get('steuerung')!)
  ok(v.verdict === 'sinnvoll' && v.points.every(p => p.if_left && p.at.length) && v.good.length > 0 && l.length === v.points.length + (gutachten(all.get('steuerung')!).fab ? 2 : 1), 'Urteil, Punkte mit Folge und Ort, gute Lösungen; Kurzfassung je Punkt eine Zeile')
}
if (failed) { console.log(`${failed} Prüfung(en) fehlgeschlagen`); process.exit(1) }
console.log('Alles in Ordnung')
