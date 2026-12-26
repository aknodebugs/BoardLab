// Entwurfsbewertung (scoreDesign):  npx tsx tests/score.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { scoreDesign, type DesignScore, byKind, withRefs, viaExemptNets, priceCause, ampelItems, scoreEmc, decapHint, PRICE_REF_QTY, BLOCKED_FACTOR } from '../src/core/design/score'
import { releaseState } from '../src/core/quality/release'
import type { Violation } from '../src/core/drc'
import type { Board } from '../src/core/model'
import { rulesOf } from '../src/core/rules'
import { viaCurrent } from '../src/core/current/ampacity'
import { outermost } from '../src/core/design/powerStage'
import type { BoardPrice } from '../src/core/export/price'
import type { OrderItem } from '../src/core/export/order'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const load = (bare: boolean) => importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb(bare)))
function show(name: string, s: DesignScore, ms: number) {
  console.log(`${name}: ${s.score} Punkte (${ms} ms)`)
  for (const g of s.gates) console.log(`    [${g.ok ? 'frei' : 'GESPERRT'}] ${g.title}: ${g.detail}`)
  for (const p of s.parts) console.log(`    ${String(p.points).padStart(5)} / ${p.max}  ${p.label}: ${p.detail}`)
  for (const h of s.hints) console.log('    → ' + h)
  console.log('    ' + Object.entries(s.facts).map(([k, v]) => `${k}=${v}`).join(' '))
}
const timed = (bare: boolean) => { const b = load(bare), t0 = Date.now(), s = scoreDesign(b); return { s, ms: Date.now() - t0 } }

const routed = timed(false), bare = timed(true)
show('Demo verlegt', routed.s, routed.ms)
show('Demo unverlegt', bare.s, bare.ms)

console.log('Prüfungen')
for (const [n, { s }] of [['verlegt', routed], ['unverlegt', bare]] as const) {
  ok(s.score >= 0 && s.score <= 100, `${n}: Punkte im Bereich 0..100 (${s.score})`)
  ok(Math.abs(s.parts.reduce((a, p) => a + p.points, 0) - s.sum) < 1e-6 && Math.abs(s.score - s.sum * (s.gates.every(g => g.ok) ? 1 : BLOCKED_FACTOR)) <= 0.051, `${n}: Teilpunkte ergeben die Summe, mit Sperre zählt die Hälfte (${s.sum} → ${s.score})`)
  ok(s.parts.reduce((a, p) => a + p.max, 0) === 100, `${n}: Höchstwerte ergeben 100`)
  ok(s.parts.every(p => p.points >= 0 && p.points <= p.max), `${n}: jeder Teil innerhalb seines Höchstwerts`)
  ok(s.hints.length > 0 && s.hints.length <= 8, `${n}: ${s.hints.length} Hinweise`)
  for (const k of ['openConnections', 'drcErrors', 'drcWarnings', 'reviewErrors', 'areaCm2', 'vias', 'trackLengthMm', 'priceUsd']) ok(Number.isFinite(s.facts[k]), `${n}: facts.${k} = ${s.facts[k]}`)
}
ok(routed.s.score > bare.s.score, `verlegt (${routed.s.score}) besser als unverlegt (${bare.s.score})`)
const openGate = (s: DesignScore) => s.gates.find(g => /Verbindungen/.test(g.title))
ok(openGate(bare.s)?.ok === false && bare.s.facts.openConnections > 0, `unverlegt: Sperre offene Verbindungen greift (${bare.s.facts.openConnections})`)
ok(openGate(routed.s)?.ok === true && routed.s.facts.openConnections === 0, 'verlegt: keine offenen Verbindungen')
ok(releaseState(load(true)).verdict === 'nicht fertig', 'unverlegt: nicht fertig')
ok(/Offene Verbindungen/.test(bare.s.hints[0]) && /GND|\+3V3|VBUS/.test(bare.s.hints[0]), 'unverlegt: erster Hinweis nennt offene Netze')
{ // ohne R6 fehlt der USB-C-Buchse der Abschlusswiderstand an CC1
  const b = load(false), s = scoreDesign({ ...b, footprints: b.footprints.filter(f => f.ref !== 'R6') })
  ok(s.hints.some(h => /J1/.test(h)) && !routed.s.hints.some(h => /J1.*CC/.test(h)), 'fehlender USB-C-Abschluss: Hinweis nennt J1')
}
ok(routed.s.facts.vias > 0 && routed.s.facts.trackLengthMm > 0 && bare.s.facts.trackLengthMm === 0, 'Vias und Bahnlänge gezählt')
ok(routed.ms < 3000 && bare.ms < 3000, `schnell genug (${routed.ms} / ${bare.ms} ms)`)
{
  const b = load(false), q = scoreDesign(b, { qty: 50 })
  ok(q.facts.qty === 50 && q.facts.priceUsd > routed.s.facts.priceUsd, `Stückzahl 50 teurer (${q.facts.priceUsd} $ statt ${routed.s.facts.priceUsd} $)`)
}

console.log('Regressionen aus dem Review')
const part = (s: DesignScore, k: string) => s.parts.find(p => p.key === k)!
{
  // 1 Masse-Vias zählen nicht und werden nicht zum Einsparen vorgeschlagen
  const b = load(false), gnd = b.nets.findIndex(n => /^\/?GND$/.test(n))
  ok(gnd > 0, `Demo hat ein GND-Netz (${gnd})`)
  for (let i = 0; i < 60; i++) b.vias.push({ at: { x: b.bbox.minX + 2 + (i % 10), y: b.bbox.minY + 2 + Math.floor(i / 10) }, d: 0.6, drill: 0.3, net: gnd })
  const s = scoreDesign(b)
  ok(s.facts.vias === routed.s.facts.vias + 60 && s.facts.signalVias === routed.s.facts.signalVias, `GND-Vias nicht als Signal-Vias gezählt (${s.facts.signalVias} von ${s.facts.vias})`)
  ok(part(s, 'compact').points === part(routed.s, 'compact').points, `Kompaktheit unverändert durch GND-Vias (${part(s, 'compact').points})`)
  ok(!s.hints.some(h => /Vias/.test(h) && /\bGND\b/.test(h)), 'kein Hinweis, GND-Vias einzusparen')
  // Netz mit Fläche auf einer Innenlage gilt als Ebene
  const p = load(false), v33 = p.nets.findIndex(n => /^\/?\+3V3$/.test(n))
  ok(v33 > 0 && !viaExemptNets(p).has(v33), '+3V3 ohne Ebene zählt als Signalnetz')
  p.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']
  p.zones.push({ layer: 'In2.Cu', net: v33, polys: [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]], filled: true })
  ok(viaExemptNets(p).has(v33) && viaExemptNets(p).has(gnd), '+3V3 mit Innenlagen-Fläche und GND sind ausgenommen')
}
{
  // 2 Preispunkte zur festen Bezugsstückzahl
  const q = scoreDesign(load(false), { qty: 50 })
  ok(PRICE_REF_QTY === 5 && part(q, 'compact').points === part(routed.s, 'compact').points, `Stückzahl ändert die Punkte nicht (${part(q, 'compact').points} = ${part(routed.s, 'compact').points})`)
  ok(q.facts.refBoardPriceUsd === routed.s.facts.boardPriceUsd && q.facts.boardPriceUsd > q.facts.refBoardPriceUsd, `Fakten: ${q.facts.boardPriceUsd} $ für 50, Bezug ${q.facts.refBoardPriceUsd} $`)
}
{
  // 3 Preishinweis aus der echten Ursache
  const b = load(false)
  const bp = (o: Partial<BoardPrice>): BoardPrice => ({ usd: 20, areaCm2: 1, w: 80, h: 60, layers: 2, promo: false, note: 'x', ...o })
  const big = priceCause(b, bp({ w: 150, h: 80 }))
  ok(/100 × 100/.test(big) && /150/.test(big), 'zu groß: nennt Format und 100 × 100 mm – ' + big)
  const four = priceCause(b, bp({ layers: 4, w: 80, h: 60 }))
  ok(/50 × 50/.test(four) && !/verkleinern auf höchstens 100/.test(four), '4 Lagen: nennt 50 × 50 mm – ' + four)
  for (const l of b.copperLayers) b.copperThickness[l] = 0.07
  const oz = priceCause(b, bp({}))
  ok(/2 oz/.test(oz) && !/100 × 100/.test(oz), '2 oz bei Kleinformat: nennt Kupferstärke, nicht das Format – ' + oz)
  ok(priceCause(b, bp({ promo: true })) === '', 'Kleinformat: kein Hinweis')
}
{
  // 4 Ampel ohne Zeilen, die schon Sperren oder Teilwertungen sind
  const it = (level: OrderItem['level'], title: string, o: Partial<OrderItem> = {}): OrderItem => ({ level, title, detail: '', ...o })
  const items = [it('stop', 'Fertigungsdaten gesperrt', { area: 'data' }), it('stop', 'Regelprüfung: 3 Fehler', { area: 'rules' }), it('stop', 'Umriss offen', { area: 'outline' }), it('warn', 'Regelprüfung: 2 Hinweise', { id: 'drc-warn' }), it('stop', 'U1: Pinbelegung weicht ab', { id: 'review-pinout', area: 'review' }),
    it('stop', '3 Bauteile ohne LCSC-Nummer', { id: 'no-lcsc', area: 'numbers' }), it('warn', 'Leiterbahnen zu schmal für den Strom: VBUS', { id: 'weak-tracks', area: 'current' }), it('info', 'Nicht geprüft: Bestand', { id: 'unchecked' }),
    it('stop', 'Bezeichner doppelt vergeben', { area: 'placement' }), it('warn', 'SMD-Bauteile auf beiden Seiten', { id: 'both-sides', area: 'placement' }), it('warn', 'Regeln unter der Fertigungsgrenze', { id: 'below-fab', area: 'rules' }), it('stop', 'USB-C ohne CC', { id: 'review-usb-cc', area: 'review' })]
  const kept = ampelItems(items).map(i => i.title)
  ok(kept.join('|') === 'Bezeichner doppelt vergeben|SMD-Bauteile auf beiden Seiten|Regeln unter der Fertigungsgrenze|USB-C ohne CC', 'Ampel filtert nach Bereich und Kennung: ' + kept.join(' | '))
  ok(ampelItems(items.map(i => ({ ...i, title: 'anderer Text' }))).length === 4, 'anderer Wortlaut ändert die Auswahl nicht')
}
{
  // 5 EMV übersprungen, fehlgeschlagen oder ohne Signalbahnen: keine Punkte, eigener Text
  const b = load(false)
  const skip = scoreEmc(b, 0, { maxTracks: 0 })
  const fail = scoreEmc(b, 0, { analyze: () => { throw new Error('Raster zu groß') } })
  ok(skip.status === 'skipped' && skip.points === 0 && /nicht geprüft/.test(skip.detail) && skip.hints.length === 1, 'übersprungen: 0 Punkte – ' + skip.detail)
  ok(fail.status === 'failed' && fail.points === 0 && fail.hints.length === 1 && /fehlgeschlagen/.test(fail.detail) && /Raster zu groß/.test(fail.detail), 'fehlgeschlagen: 0 Punkte – ' + fail.detail)
  ok(skip.detail !== fail.detail, 'unterschiedliche Texte je Fall')
  const none = scoreEmc({ ...b, tracks: [] }, 0)
  ok(none.status === 'none' && none.points === 0 && /nicht geprüft/.test(none.detail), 'ohne Signalbahnen: 0 Punkte – ' + none.detail)
  const real = scoreEmc(b, 0)
  ok(real.status === 'ok' && real.emc !== undefined, `berechnet: ${real.points.toFixed(1)} Punkte`)
}
{
  // 6 byKind linear und richtig gruppiert
  const v = (kind: Violation['kind']): Violation => ({ kind, severity: 'error', text: kind, at: { x: 0, y: 0 } })
  const many: Violation[] = []
  for (let i = 0; i < 30000; i++) many.push(v(i % 3 === 0 ? 'width' : 'clearance'))
  const t0 = Date.now(), g = byKind(many), ms = Date.now() - t0
  ok(g.length === 2 && g[0][0] === 'clearance' && g[0][1].length === 20000 && g[1][1].length === 10000, `byKind gruppiert 30000 Verstöße (${ms} ms)`)
  ok(ms < 200, 'byKind schnell')
}
{
  // Nits: R1 steckt nicht in R10; Abblock-Text
  ok(withRefs('R10 wird heiß', ['R1']) === 'R10 wird heiß (R1).', 'R1 wird bei Titel mit R10 angehängt')
  ok(withRefs('R1 wird heiß', ['R1']) === 'R1 wird heiß.', 'R1 im Titel nicht doppelt')
  const t = decapHint({ ref: 'U1', value: '', rail: '+3V3', pad: '1', at: { x: 0, y: 0 }, cap: 'C4', distance: 4.5, bulkOnly: false })
  ok(/höchstens 6 mm/.test(t), 'Abblock-Hinweis nennt die Grenze: ' + t)
  const dists = [...routed.s.hints, ...bare.s.hints].map(h => h.match(/\(([\d,]+) mm [^)]*, höchstens/)?.[1]).filter((x): x is string => !!x).map(x => +x.replace(',', '.'))
  ok(dists.every(d => d > 6), `Abblock-Hinweise erst über 6 mm (${dists.join(', ') || 'keine'})`)
}

{
  // 7 Keine geschenkten Punkte, Sperren vor Punkten, Prüfabdeckung
  const b0 = load(true)
  const none: Board = { ...b0, footprints: [], tracks: [], vias: [], zones: [], pours: [], nets: [''] }, empty = scoreDesign(none), verdict = releaseState(none).verdict
  ok(empty.score === 0 && empty.parts.every(p => p.points === 0) && empty.coverage.checked === 0 && verdict === 'nicht fertig', `leere Platine: ${empty.score} Punkte, ${empty.coverage.checked} geprüft, ${verdict}`)
  ok(part(bare.s, 'drc').points < 3, `unverlegt: Regelprüfung schenkt nicht die halbe Punktzahl (${part(bare.s, 'drc').points}/20)`)
  // ohne Strom: 0 von 5 und als nicht geprüft genannt
  ok(part(routed.s, 'current').points === 0 && part(routed.s, 'current').open === 5 && /nicht geprüft/.test(part(routed.s, 'current').detail) && routed.s.coverage.checked === 95 && /Strombelastbarkeit/.test(routed.s.coverage.text), 'keine Stromangabe: 0/5, ' + routed.s.coverage.text)
  ok(routed.s.hints.some(h => /Strom angegeben/.test(h)), 'Hinweis: Strom eintragen')
  const nl = routed.s.gates.find(g => /Netzliste/.test(g.title))!
  ok(nl.checked === false && releaseState(load(false)).verdict !== 'bestellfertig', 'ohne Schaltplan ist die Netzliste nicht geprüft und die Platine nicht „bestellfertig"')

  // Strom angegeben: Netz mit Bahnen zählt, Netz ganz ohne Bahn ist nicht geprüft
  const amps = (b: Board, c: Record<string, number>): Board => ({ ...b, rules: { ...rulesOf(b), netCurrent: c } })
  const b = load(false), nets = [...new Set(b.tracks.map(t => t.net))].filter(n => n > 0 && b.footprints.flatMap(f => f.pads).filter(p => p.net === n).length > 1 && !b.vias.some(v => v.net === n))
  const [n1, n2] = nets, name = (n: number) => b.nets[n]
  const good = scoreDesign(amps(b, { [name(n1)]: 0.01 }))
  ok(part(good, 'current').points === 5 && part(good, 'current').open === 0, 'Netz mit Strom und breiter Bahn: 5/5')
  const area = amps({ ...b, tracks: b.tracks.filter(t => t.net !== n2) }, { [name(n1)]: 0.01, [name(n2)]: 0.01 }), half = scoreDesign(area)
  ok(part(half, 'current').points <= 2.5 && part(half, 'current').open === 2.5 && /nicht geprüft/.test(part(half, 'current').detail) && half.facts.uncheckedCurrentNets === 1, 'Netz ohne Leiterbahn gilt nicht als tragfähig: ' + part(half, 'current').detail)

  // Vias unter 1 A: Punktabzug, Hinweis, nicht bestellfertig – aber keine Sperre
  const vn = nets[0], mid = b.tracks.find(t => t.net === vn)!, hole = (at: { x: number; y: number }) => ({ at: { ...at }, d: 0.3, drill: 0.1, net: vn })
  // ein Bahnstück auf der Unterseite, an jedem Ende ein Via: nur so fließt der Strom durch sie
  const v: Board = { ...b, tracks: b.tracks.map(t => t === mid ? { ...t, layer: 'B.Cu' } : t), vias: [...b.vias, hole(mid.a), hole(mid.b)] }
  const cap = viaCurrent(0.1), small = amps(v, { [name(vn)]: 0.9 }), sm = scoreDesign(small)
  ok(cap < 0.9 && sm.facts.weakViaNets === 1 && part(sm, 'current').points === 0 && /zu schwachen Vias/.test(part(sm, 'current').detail) && sm.hints.some(h => /Via zu klein/.test(h)) && !sm.gates.some(g => /^Vias/.test(g.title)) && sm.reservations.some(x => /Vias zu schwach/.test(x)) && releaseState(small).verdict !== 'bestellfertig', `Via mit ${cap.toFixed(2)} A bei 0,9 A: beanstandet`)
  // gerechnete Stromverteilung geht vor der Abschätzung
  const fl = scoreDesign(small, { flows: { nets: new Set([vn]), amps: new Map([[v.vias.length - 1, 0.05]]) } })
  ok(fl.facts.weakViaNets === 0, 'mit gerechnetem Strom je Via (0,05 A): nicht beanstandet')

  // Sperre schlägt Punkte: dieselbe Platine mit doppeltem Bezeichner ist gesperrt und liegt höchstens bei 50
  const dup = load(false), two = dup.footprints.filter(f => f.ref && f.pads.length); two[1].ref = two[0].ref
  const d = scoreDesign(dup)
  ok(d.gates.some(g => !g.ok && g.title === 'Bestellampel ohne Sperre' && g.detail.includes(two[0].ref)) && releaseState(dup).verdict === 'nicht fertig' && d.score <= 50 && d.sum > d.score, `doppelter Bezeichner sperrt: ${d.sum} → ${d.score} Punkte`)

  // Leistungsteil: äußerster Kanal nach der Mitte seiner Pads, nicht nach der linken Kante (Einspeisung bei x = 0)
  ok(outermost([0, 1], [[[-12, 0, -2, 1]], [[-11, 0, -9, 1]]], 0) === 1, 'links: schmales Pad bei −10 liegt weiter außen als breites mit Mitte −7')
  ok(outermost([0, 1], [[[9, 0, 10, 1]], [[8, 0, 14, 1]]], 0) === 1 && outermost([0, 1], [[[5, 0, 6, 1], [11, 0, 12, 1]], [[7, 0, 8, 1]]], 0) === 0, 'rechts: Mitte aller Pads zählt')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
