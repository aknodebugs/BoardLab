// Entwurfsbewertung (scoreDesign):  npx tsx tests/score.ts
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { scoreDesign, type DesignScore, byKind, withRefs, viaExemptNets, priceCause, ampelItems, scoreEmc, decapHint, PRICE_REF_QTY } from '../src/core/design/score'
import type { Violation } from '../src/core/drc'
import type { BoardPrice } from '../src/core/export/price'
import type { OrderItem } from '../src/core/export/order'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const load = (bare: boolean) => importBoard('demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb(bare)))
function show(name: string, s: DesignScore, ms: number) {
  console.log(`${name}: ${s.score} Punkte – ${s.grade} (${ms} ms)`)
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
  ok(Math.abs(s.parts.reduce((a, p) => a + p.points, 0) - s.score) < 1e-6, `${n}: Teilpunkte ergeben die Summe`)
  ok(s.parts.reduce((a, p) => a + p.max, 0) === 100, `${n}: Höchstwerte ergeben 100`)
  ok(s.parts.every(p => p.points >= 0 && p.points <= p.max), `${n}: jeder Teil innerhalb seines Höchstwerts`)
  ok(s.hints.length > 0 && s.hints.length <= 8, `${n}: ${s.hints.length} Hinweise`)
  for (const k of ['openConnections', 'drcErrors', 'drcWarnings', 'reviewErrors', 'areaCm2', 'vias', 'trackLengthMm', 'priceUsd']) ok(Number.isFinite(s.facts[k]), `${n}: facts.${k} = ${s.facts[k]}`)
}
ok(routed.s.score > bare.s.score, `verlegt (${routed.s.score}) besser als unverlegt (${bare.s.score})`)
const openGate = (s: DesignScore) => s.gates.find(g => /Verbindungen/.test(g.title))
ok(openGate(bare.s)?.ok === false && bare.s.facts.openConnections > 0, `unverlegt: Sperre offene Verbindungen greift (${bare.s.facts.openConnections})`)
ok(openGate(routed.s)?.ok === true && routed.s.facts.openConnections === 0, 'verlegt: keine offenen Verbindungen')
ok(bare.s.grade === 'nicht fertig', 'unverlegt: nicht fertig')
ok(/Offene Verbindungen/.test(bare.s.hints[0]) && /GND|\+3V3|VBUS/.test(bare.s.hints[0]), 'unverlegt: erster Hinweis nennt offene Netze')
ok(routed.s.hints.some(h => /J1/.test(h)), 'verlegt: Hinweis nennt Bauteil (J1, USB-C-CC)')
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
  const it = (level: OrderItem['level'], title: string): OrderItem => ({ level, title, detail: '' })
  const items = [it('stop', 'Fertigungsdaten gesperrt'), it('stop', 'Regelprüfung: 3 Fehler'), it('warn', 'Regelprüfung: 2 Hinweise'), it('stop', 'U1: Pinbelegung weicht ab'), it('warn', '3 Bauteile ohne LCSC-Nummer'), it('warn', 'Leiterbahnen zu schmal für den Strom: VBUS'), it('stop', 'Bezeichner doppelt vergeben'), it('warn', 'SMD-Bauteile auf beiden Seiten')]
  const kept = ampelItems(items, ['U1: Pinbelegung weicht ab']).map(i => i.title)
  ok(kept.length === 2 && kept.includes('Bezeichner doppelt vergeben') && kept.includes('SMD-Bauteile auf beiden Seiten'), 'Ampel filtert Fertigungsdaten, Regelprüfung, Pinbelegung, LCSC, Strom: ' + kept.join(' | '))
}
{
  // 5 EMV übersprungen oder fehlgeschlagen: neutral, eigener Text
  const b = load(false)
  const skip = scoreEmc(b, 0, { maxTracks: 0 })
  const fail = scoreEmc(b, 0, { analyze: () => { throw new Error('Raster zu groß') } })
  ok(skip.status === 'skipped' && skip.points === 5 && /nicht berechnet/.test(skip.detail), 'übersprungen: 5 Punkte – ' + skip.detail)
  ok(fail.status === 'failed' && fail.points === 5 && /fehlgeschlagen/.test(fail.detail) && /Raster zu groß/.test(fail.detail), 'fehlgeschlagen: 5 Punkte – ' + fail.detail)
  ok(skip.detail !== fail.detail, 'unterschiedliche Texte je Fall')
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
  ok(/Ziel unter 3 mm/.test(t) && !/gut unter/.test(t), 'Abblock-Hinweis nennt das Ziel: ' + t)
  const dists = [...routed.s.hints, ...bare.s.hints].map(h => h.match(/\(([\d,]+) mm, Ziel unter/)?.[1]).filter((x): x is string => !!x).map(x => +x.replace(',', '.'))
  ok(dists.every(d => d > 4), `Abblock-Hinweise erst ab 4 mm (${dists.join(', ') || 'keine'})`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
