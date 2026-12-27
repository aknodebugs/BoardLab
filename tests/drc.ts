// Regelprüfung (DRC):  npx tsx tests/drc.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { importBoard } from '../src/core/importBoard'
import { runDrc, drcSummary, type DrcKind } from '../src/core/drc'
import { defaultRules, fabFor, netRules, rulesOf } from '../src/core/rules'
import { emptyBoard } from '../src/core/schematic/toBoard'
import type { Board, Footprint, Pad } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const count = (b: Board, k: DrcKind) => runDrc(b).violations.filter(v => v.kind === k).length

const smd = (num: string, x: number, y: number, net: number, w = 0.9, h = 0.95): Pad => ({ num, type: 'smd', shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Mask', 'F.Paste'], net })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: '', at: { x: pads[0].at.x, y: pads[0].at.y }, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const base = (): Board => { const b = emptyBoard('t', 40, 30); b.nets = ['', 'A', 'B', 'VBUS']; return b }

console.log('Regeln')
{
  const b = base()
  ok(fabFor(b).id === 'jlc-2l-1oz' && defaultRules(b).clearance === 0.15 && defaultRules(b).viaDia === 0.6, 'neuer Entwurf: JLC 2 Lagen 1 oz, bequeme Grundregeln')
  b.rules = { ...defaultRules(b), classes: [{ name: 'Leistung', nets: ['V*', 'GND'], trackWidth: 0.5, clearance: 0.3 }] }
  const nr = netRules(b)
  ok(nr[3].cls === 'Leistung' && nr[3].trackWidth === 0.5 && nr[1].cls === '' && nr[1].trackWidth === 0.15, 'Netzklasse per Muster V* greift nur bei VBUS')
  ok(rulesOf({ ...b, rules: undefined }).classes.length === 0, 'ohne eigene Regeln gelten die Vorgaben')
}

console.log('Prüfungen')
{
  const b = base()
  ok(runDrc(b).violations.length === 0, 'leere Platine: keine Meldungen')
  b.tracks.push({ layer: 'F.Cu', a: { x: 5, y: 5 }, b: { x: 15, y: 5 }, w: 0.2, net: 1 }, { layer: 'F.Cu', a: { x: 5, y: 5.3 }, b: { x: 15, y: 5.3 }, w: 0.2, net: 2 })
  ok(count(b, 'clearance') === 1 && count(b, 'short') === 0, 'zwei Bahnen mit 0,1 mm Luft: Abstand verletzt')
  b.tracks[1] = { ...b.tracks[1], a: { x: 5, y: 5.1 }, b: { x: 15, y: 5.1 } }
  ok(count(b, 'short') === 1, 'überlappende Bahnen verschiedener Netze: Kurzschluss')
  b.tracks[1] = { ...b.tracks[1], a: { x: 5, y: 7 }, b: { x: 15, y: 7 }, w: 0.1 }
  ok(count(b, 'width') === 1 && count(b, 'clearance') === 0, 'Bahn mit 0,1 mm: zu schmal')
  b.rules = { ...defaultRules(b), classes: [{ name: 'Leistung', nets: ['A'], trackWidth: 0.5, clearance: 0.3 }] }
  b.tracks[1] = { ...b.tracks[1], a: { x: 5, y: 5.45 }, b: { x: 15, y: 5.45 }, w: 0.2 }
  const r = runDrc(b)
  ok(r.violations.some(v => v.kind === 'width' && /Klasse Leistung/.test(v.text)) && r.violations.some(v => v.kind === 'clearance' && v.limit === 0.3), 'Netzklasse: 0,2 mm Bahn und 0,25 mm Luft reichen im Leistungsnetz nicht')
}
{
  const b = base()
  b.vias.push({ at: { x: 10, y: 10 }, d: 0.4, drill: 0.35, net: 1 }, { at: { x: 10.4, y: 10 }, d: 0.6, drill: 0.3, net: 1 }, { at: { x: 0.3, y: 15 }, d: 0.6, drill: 0.3, net: 2 })
  const r = runDrc(b)
  ok(r.violations.some(v => v.kind === 'ring') && r.violations.some(v => v.kind === 'via' && /Durchmesser/.test(v.text)), 'Via 0,4/0,35: Durchmesser und Restring gemeldet')
  ok(r.violations.some(v => v.kind === 'holes'), 'zwei Vias 0,4 mm auseinander: Bohrabstand')
  ok(r.violations.some(v => v.kind === 'edge' && /Via B/.test(v.text)), 'Via 0,3 mm neben der Kante: Kantenabstand')
  b.tracks.push({ layer: 'B.Cu', a: { x: 9, y: 10.42 }, b: { x: 11, y: 10.42 }, w: 0.15, net: 2 })
  ok(runDrc(b).violations.some(v => v.kind === 'holeCu'), 'Bahn eines anderen Netzes dicht an der Via-Bohrung')
}
{
  const b = base()
  const thru: Pad = { ...smd('1', 20, 20, 1, 1.0, 1.0), type: 'thru', shape: 'circle', drill: { d: 0.8 }, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] }
  b.footprints.push(fp('J1', [thru]), fp('R1', [smd('1', 10, 10, 1), smd('2', 10.95, 10, 2)]), fp('R2', [smd('1', 10.5, 10.2, 1), smd('2', 12, 10.2, 2)]), fp('R9', [smd('1', 60, 10, 0)]))
  b.footprints[1].graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: { x: 9, y: 10 }, b: { x: 12, y: 10 }, w: 0.1 } })
  b.footprints[1].texts.push({ layer: 'F.SilkS', text: 'R1', at: { x: 10.5, y: 8 }, rot: 0, size: 0.6, thickness: 0.1, mirror: false })
  const r = runDrc(b), has = (k: DrcKind, re: RegExp) => r.violations.some(v => v.kind === k && re.test(v.text))
  ok(has('ring', /J1.*0,1 mm/), 'Durchsteckpad 1,0/0,8: Restring 0,1 mm')
  ok(has('mask', /R1/), 'Pads 0,05 mm auseinander: Lötstoppsteg entfällt')
  ok(has('overlap', /R1 und R2/), 'R1 und R2 überlappen')
  ok(has('outside', /R9/) && !has('edge', /R9/), 'R9 liegt neben der Platine (ohne weitere Meldungen)')
  ok(has('silk', /R1.*liegt auf 2 Pad/) && has('silk', /dünner als 0,15/) && has('silk', /niedriger als 1/), 'Bestückungsdruck: auf Pads, zu dünn, zu klein')
  ok(r.violations.some(v => v.kind === 'open') && r.airwires.length >= 1, 'offene Verbindungen stehen als Fehler in der Liste')
  ok(r.errors + r.warnings === r.violations.length && drcSummary(r).length >= 5, `Zusammenfassung: ${drcSummary(r).map(s => `${s.label} ${s.errors + s.warnings}`).join(', ')}`)
}

console.log('Bestückungsdruck: Zeichnungen der Bibliothek in einer Zeile')
{
  // fünf gleiche Teile, deren gezeichneter Rahmen über die eigenen Pads läuft; bei R5 steht dazu der Bezeichner auf dem Pad, bei R4 auf dem Pad von R3
  const make = (n: number, words: boolean) => {
    const b = base(), text = (t: string, x: number, y: number) => ({ layer: 'F.SilkS', text: t, at: { x, y }, rot: 0, size: 1, thickness: 0.15, mirror: false })
    for (let i = 1; i <= n; i++) { const x = -1 + i * 4.5, f = fp(`R${i}`, [smd('1', x - 0.8, 10, 1), smd('2', x + 0.8, 10, 2)]); f.graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: { x: x - 1, y: 10 }, b: { x: x + 1, y: 10 }, w: 0.15 } }); if (words && i === 5) f.texts.push(text('R5', x - 0.8, 10)); if (words && i === 4) f.texts.push(text('R4', x - 4.5 + 0.8, 10)); b.footprints.push(f) }
    return runDrc(b).violations.filter(v => v.kind === 'silk')
  }
  const five = make(5, false), three = make(3, false), mixed = make(6, true)
  ok(five.length === 1 && /Bei 5 Bauteilen .*bei 5 davon liegt sie darauf \(R1, R2, R3, R4, R5\)/.test(five[0].text) && five[0].refs!.length === 5 && !five[0].labels, `fünf Teile: eine Zeile – ${five[0]?.text}`)
  ok(three.length === 3 && three.every(v => /liegt auf 2 Pads/.test(v.text)), 'bis drei Teile stehen einzeln')
  ok(mixed.length === 3 && mixed.filter(v => v.labels).map(v => `${v.refs}<${v.labels}`).sort().join() === 'R3<R4,R5<R5', `Bezeichner auf Pads bleiben einzeln: ${mixed.map(v => v.text).join(' | ')}`)
}

console.log('Kupfer ohne Netz: Zeichnungen, Texte, Flächen')
{
  const tr = (y: number, net: number, x0 = 5, x1 = 15, w = 0.2) => ({ layer: 'F.Cu', a: { x: x0, y }, b: { x: x1, y }, w, net })
  const line = (x: number, y0: number, y1: number, w = 0.3) => ({ layer: 'F.Cu', shape: { t: 'line' as const, a: { x, y: y0 }, b: { x, y: y1 }, w } })
  const b = base()
  b.tracks.push(tr(5, 1)); b.graphics.push(line(10, 5, 8))
  let r = runDrc(b)
  ok(!r.violations.some(v => v.severity === 'error') && r.violations.some(v => v.kind === 'board' && /ohne Netz/.test(v.text)), 'Kupferzeichnung berührt ein Netz: nur ein Hinweis')
  b.tracks.push(tr(8, 2))
  ok(count(b, 'short') === 2 && runDrc(b).violations.some(v => v.kind === 'short' && /verbindet A, B/.test(v.text)), 'Kupferzeichnung verbindet zwei Netze: Kurzschluss an beiden Berührstellen, beide Netze genannt')
  b.tracks[1] = tr(8.2, 2)                              // Strichende 8,15 → 0,05 … Bahnkante 8,1
  ok(count(b, 'short') === 2, 'Rundes Strichende reicht in die Bahn: Kurzschluss')
  b.tracks[1] = tr(8.3, 2)                              // Lücke 8,3 − 0,1 − 8,15 = 0,05
  ok(count(b, 'short') === 0 && count(b, 'clearance') === 1, 'Kupferzeichnung 0,05 mm neben einem fremden Netz: Abstand verletzt')
  const t = base()
  t.tracks.push(tr(5, 1), tr(6, 2))
  t.texts.push({ layer: 'F.Cu', text: 'III', at: { x: 10, y: 5.5 }, rot: 0, size: 2, thickness: 0.2, mirror: false })
  ok(count(t, 'short') > 0, 'Kupfertext über zwei Netzen: Kurzschluss')
  const z = base()
  z.tracks.push(tr(5, 1), tr(9, 2))
  z.zones.push({ layer: 'F.Cu', net: 0, polys: [[{ x: 8, y: 4 }, { x: 12, y: 4 }, { x: 12, y: 10 }, { x: 8, y: 10 }]], filled: true })
  ok(count(z, 'short') === 2, 'Fläche ohne Netz verbindet zwei Netze: Kurzschluss')
}
console.log('Netzbrücken')
{
  const bridge = (lib: string, value = ''): Board => {
    const b = base()
    b.footprints.push({ ...fp('NT1', [smd('1', 10, 10, 1), smd('2', 12, 10, 2)]), lib, value, graphics: [{ layer: 'F.Cu', shape: { t: 'poly', pts: [{ x: 10, y: 9.8 }, { x: 12, y: 9.8 }, { x: 12, y: 10.2 }, { x: 10, y: 10.2 }], fill: true, w: 0 } }] })
    return b
  }
  ok(count(bridge('NetTie:NetTie-2_SMD_Pad0.5mm'), 'short') === 0, 'Netzbrücke: Kupfer des Bauteils darf seine eigenen Pads verbinden')
  const x = bridge('NetTie:NetTie-2_SMD_Pad0.5mm')
  x.tracks.push({ layer: 'F.Cu', a: { x: 11, y: 8 }, b: { x: 11, y: 12 }, w: 0.2, net: 3 })
  ok(count(x, 'short') >= 1, 'fremde Bahn quer über die Netzbrücke: Kurzschluss')
  const lap = (lib: string) => { const b = base(); b.footprints.push({ ...fp('U1', [smd('1', 10, 10, 1), smd('2', 10.5, 10, 2)]), lib }); return b }
  ok(count(lap('Package_SO:SOIC-8'), 'short') === 1, 'überlappende Pads eines Bauteils mit verschiedenen Netzen: Kurzschluss')
  ok(count(lap('Jumper:SolderJumper-2_P1.3mm_Bridged'), 'short') === 0, 'geschlossene Lötbrücke: gewollt, kein Kurzschluss')
}
console.log('Sperrbereiche, Bögen und Kanten')
{
  const area = [{ x: 10, y: 10 }, { x: 20, y: 10 }, { x: 20, y: 20 }, { x: 10, y: 20 }]
  const all = (bans: NonNullable<NonNullable<Board['pourCutouts']>[number]['bans']>): Board => {
    const b = base()
    b.pourCutouts = [{ layer: 'F.Cu', poly: area, keepout: true, bans }]
    b.tracks.push({ layer: 'F.Cu', a: { x: 5, y: 12 }, b: { x: 25, y: 12 }, w: 0.2, net: 1 })
    b.vias.push({ at: { x: 15, y: 15 }, d: 0.6, drill: 0.3, net: 1 })
    b.footprints.push(fp('U1', [smd('1', 15, 18, 2)]))
    b.zones.push({ layer: 'F.Cu', net: 1, polys: [[{ x: 11, y: 13 }, { x: 13, y: 13 }, { x: 13, y: 14 }, { x: 11, y: 14 }]], filled: true, pour: 0 })
    b.pours = [{ layer: 'F.Cu', net: 1, outline: [{ x: 11, y: 13 }, { x: 13, y: 13 }, { x: 13, y: 14 }, { x: 11, y: 14 }], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'solid', thermalGap: 0.2, spokeWidth: 0.4, removeIslands: false, priority: 0 }]
    return b
  }
  const hits = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'keepout').map(v => v.text)
  const by = Object.fromEntries((['track', 'via', 'pad', 'pour', 'part'] as const).map(k => [k, hits(all([k]))]))
  ok(Object.values(by).every(l => l.length === 1), 'jedes Verbot meldet genau seine Sache: ' + Object.entries(by).map(([k, l]) => `${k} ${l.length}`).join(', '))
  ok(new Set(Object.values(by).flat()).size === 5, 'fünf verschiedene Meldungen')
  ok(hits(all(['track', 'via', 'pad', 'pour', 'part'])).length === 5, 'alles verboten: fünf Meldungen')
  // Bogen, dessen Sehne außerhalb liegt
  const k = base(); k.pourCutouts = [{ layer: 'F.Cu', poly: area, keepout: true, bans: ['track'] }]
  k.tracks.push({ layer: 'F.Cu', a: { x: 9, y: 12 }, m: { x: 12, y: 15 }, b: { x: 9, y: 18 }, w: 0.2, net: 1 })
  ok(hits(k).length === 1, 'Bogenbauch ragt in den Sperrbereich: gemeldet')
  // Bogen dicht an einer fremden Bohrung – die Sehne ist weit weg
  const h = base()
  h.vias.push({ at: { x: 15, y: 15 }, d: 0.6, drill: 0.3, net: 1 })
  h.tracks.push({ layer: 'F.Cu', a: { x: 10, y: 12 }, m: { x: 14.7, y: 15 }, b: { x: 10, y: 18 }, w: 0.2, net: 2 })
  ok(count(h, 'holeCu') + count(h, 'short') + count(h, 'clearance') > 0, 'Bogen an einer fremden Bohrung: gemeldet')
  // lange Flächenseite an einem Ausschnitt: Die Ecken sind weit weg
  const e = base()
  e.outline = [e.outline[0], [{ x: 18, y: 14.9 }, { x: 22, y: 14.9 }, { x: 22, y: 12 }, { x: 18, y: 12 }]]
  e.zones.push({ layer: 'F.Cu', net: 1, polys: [[{ x: 2, y: 15 }, { x: 38, y: 15 }, { x: 38, y: 25 }, { x: 2, y: 25 }]], filled: true })
  ok(runDrc(e).violations.some(v => v.kind === 'edge' && v.value !== undefined && Math.abs(v.value - 0.1) < 0.01), 'lange Flächenseite 0,1 mm neben einem Ausschnitt: Kantenabstand 0,1 mm')
  e.outline = [e.outline[0], [{ x: 18, y: 18 }, { x: 22, y: 18 }, { x: 22, y: 22 }, { x: 18, y: 22 }]]
  ok(runDrc(e).violations.some(v => v.kind === 'edge' && v.value === 0), 'Ausschnitt mitten in der Füllung: 0 mm zur Kante')
  e.zones[0] = { ...e.zones[0], holes: [[[{ x: 17, y: 17 }, { x: 23, y: 17 }, { x: 23, y: 23 }, { x: 17, y: 23 }]]] }
  ok(count(e, 'edge') === 0, 'Füllung mit genug Abstand um den Ausschnitt: keine Meldung')
  // zwei kreuzende Bahnen: gemeldet wird die Kreuzung
  const c = base()
  c.tracks.push({ layer: 'F.Cu', a: { x: 5, y: 10 }, b: { x: 35, y: 10 }, w: 0.2, net: 1 }, { layer: 'F.Cu', a: { x: 8, y: 5 }, b: { x: 8, y: 25 }, w: 0.2, net: 2 })
  const v = runDrc(c).violations.find(q => q.kind === 'short')
  ok(!!v && Math.hypot(v.at.x - 8, v.at.y - 10) < 0.2, `Kreuzung wird an der richtigen Stelle gemeldet (${v?.at.x.toFixed(2)}, ${v?.at.y.toFixed(2)})`)
}

console.log('Lücken der Prüfung: Kupfer im Kupfer, Loch im Pad, Kupfer neben der Platine')
{
  const all = (b: Board, re: RegExp) => runDrc(b).violations.filter(v => re.test(v.text)), hole = (x: number, y: number, d: number): Pad => ({ ...smd('', x, y, 0, d, d), type: 'np_thru', shape: 'circle', drill: { d }, layers: [] })
  // kleines Pad außermittig ganz in einem großen, in beiden Reihenfolgen der Pads
  const big = smd('EP', 20, 15, 1, 6, 6), small = smd('1', 22, 17, 2, 0.5, 0.5)
  for (const l of [[big, small], [small, big]]) { const b = base(); b.footprints.push(fp('U1', l)); ok(all(b, /überlappen$/).filter(v => v.kind === 'short').length === 1, `Pad ${l[1].num} im selben Bauteil auf Pad ${l[0].num}: Kurzschluss, gleich in welcher Reihenfolge`) }
  // Loch ohne Hülse (r = 0,5) neben und in einem fremden Pad (Kante bei x = 21)
  const near = (x: number) => { const b = base(); b.footprints.push(fp('R1', [smd('1', 20, 15, 1, 2, 2)]), fp('H1', [hole(x, 15, 1)])); return runDrc(b).violations.filter(v => v.kind === 'holeCu') }
  ok(near(21.55).length === 1 && Math.abs(near(21.55)[0].value! - 0.05) < 1e-6 && near(21.8).length === 0, 'Loch ohne Hülse 0,05 mm neben fremdem Pad: gemeldet, bei 0,3 mm nicht')
  ok(near(20.5).length === 1 && /schneidet R1 Pad 1/.test(near(20.5)[0].text), 'Loch ohne Hülse im fremden Pad: gemeldet')
  const ringed = base(); ringed.footprints.push(fp('H1', [hole(20, 15, 3), { ...smd('1', 20, 15, 1, 6, 6), type: 'connect', shape: 'circle' }])); ok(count(ringed, 'holeCu') === 0, 'Befestigungsloch mitten im eigenen Kupferring: gewollt, keine Meldung')
  const via = base(); via.vias.push({ at: { x: 20, y: 15 }, d: 1.2, drill: 0.3, net: 1 }); via.footprints.push(fp('H1', [hole(21, 15, 1)])); ok(count(via, 'holeCu') === 1, 'Loch ohne Hülse schneidet den Ring eines Vias: gemeldet')
  // Kupfer, das die Kante nirgends berührt, aber nicht auf der Platine liegt
  const cut = base(); cut.outline = [cut.outline[0], [{ x: 15, y: 10 }, { x: 25, y: 10 }, { x: 25, y: 20 }, { x: 15, y: 20 }]]
  cut.footprints.push(fp('R1', [smd('1', 5, 5, 1)])); ok(count(cut, 'outside') === 0, 'Ausschnitt ohne Kupfer: keine Meldung')
  cut.vias.push({ at: { x: 20, y: 15 }, d: 0.6, drill: 0.3, net: 1 }); cut.tracks.push({ layer: 'F.Cu', a: { x: 18, y: 15 }, b: { x: 22, y: 15 }, w: 0.3, net: 1 }, { layer: 'F.Cu', a: { x: 60, y: 15 }, b: { x: 70, y: 15 }, w: 0.3, net: 2 })
  const out = runDrc(cut).violations.filter(v => v.kind === 'outside')
  ok(out.length === 2 && out[0].severity === 'error' && /1 Leiterbahn, 1 Via/.test(out[0].text) && out[1].severity === 'warn', 'Via und Bahn mitten im Ausschnitt eines benutzten Netzes: Fehler; loses Kupfer neben der Platine: Hinweis')
  // gezeichnetes Kupfer verbindet zwei Netze
  const tie = base(), g = { layer: 'F.Cu', shape: { t: 'line' as const, a: { x: 20, y: 15 }, b: { x: 23, y: 15 }, w: 0.3 } }, u = { ...fp('U1', [smd('1', 20, 15, 1), smd('2', 23, 15, 2)]), graphics: [g] }
  tie.footprints.push(u); ok(all(tie, /Gezeichnetes Kupfer im Bauteil verbindet A und B/).length === 1, 'gezeichnetes Kupfer verbindet zwei Netze: Hinweis')
  tie.footprints[0] = { ...u, netTie: true }; ok(runDrc(tie).violations.every(v => v.kind !== 'short'), 'als Netzbrücke gekennzeichnet: keine Meldung')
}

console.log('Echte Platinen')
for (const file of [join(homedir(), 'Documents/Altium/Projects/WS2812B-Controller/WS2812B-Controller.PcbDoc'), join(homedir(), 'Documents/Altium/Projects/Sternenhimmel_V3/Sternenhimmel_V3_EasyEDA.PcbDoc')]) {
  if (!existsSync(file)) { console.log('  (nicht vorhanden: ' + file + ')'); continue }
  const b = importBoard(file.split(/[\\/]/).pop()!, new Uint8Array(readFileSync(file)))
  const r = runDrc(b)
  console.log(`  ${b.name}: ${r.errors} Fehler, ${r.warnings} Hinweise in ${r.ms} ms (${r.fab.name}; Abstand ${r.rules.clearance}, Breite ${r.rules.trackWidth}, Klassen ${r.rules.classes.length})`)
  for (const s of drcSummary(r)) console.log(`     ${s.label}: ${s.errors} Fehler, ${s.warnings} Hinweise – z. B. ${r.violations.find(v => v.kind === s.kind)!.text}`)
  ok(r.ms < 3000, 'läuft in vertretbarer Zeit')
}
console.log('Bauteilkollision an gedrehten Höfen')
{
  // T-förmiger Hof und ein kleines Teil in der freien Ecke: gerade und um 45° gedreht dieselbe Antwort
  const T = [[-5, -5], [5, -5], [5, -2], [2, -2], [2, 5], [-2, 5], [-2, -2], [-5, -2]], box = (x: number, y: number) => [[x - 1, y - 1], [x + 1, y - 1], [x + 1, y + 1], [x - 1, y + 1]]
  const part = (ref: string, loop: number[][], deg: number): Footprint => {
    const c = Math.cos(deg * Math.PI / 180), n = Math.sin(deg * Math.PI / 180), pts = loop.map(([x, y]) => ({ x: 20 + x * c - y * n, y: 15 + x * n + y * c }))
    const m = { x: (pts[0].x + pts[2].x) / 2, y: (pts[0].y + pts[2].y) / 2 }
    return { ...fp(ref, [smd('1', m.x, m.y, 0, 0.2, 0.2)]), graphics: pts.map((p, i) => ({ layer: 'F.CrtYd', shape: { t: 'line', a: p, b: pts[(i + 1) % pts.length], w: 0.05 } })) } as Footprint
  }
  for (const deg of [0, 45, 30]) {
    const at = (x: number, y: number) => { const b = base(); b.footprints = [part('U1', T, deg), part('C1', box(x, y), deg)]; return count(b, 'overlap') }
    ok(at(3.5, 0) === 0 && at(2.5, 0) === 1, `${deg}°: freie Ecke neben dem T ist frei, im Steg wird gemeldet`)
  }
}

console.log('Pads ohne Ring auf Innenlagen')
{
  // Durchsteckpad A, dessen Ring auf In1 fehlt; die gespeicherte Fläche von B geht über die Bohrung: Kurzschluss an der Hülse
  const thru: Pad = { ...smd('1', 10, 10, 1, 1.7, 1.7), type: 'thru', shape: 'circle', drill: { d: 1 }, layers: ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu', 'F.Mask', 'B.Mask'] }
  const sq = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  const plane = (pad: Pad, hole?: number): Board => {
    const b = base(); b.copperLayers = ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu']; b.footprints = [fp('J1', [pad])]
    b.pours = [{ layer: 'In1.Cu', net: 2, outline: sq(2, 2, 38, 28), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.25, connect: 'relief', thermalGap: 0.5, spokeWidth: 0.5, removeIslands: true, priority: 0 }]
    b.zones = [{ layer: 'In1.Cu', net: 2, polys: [sq(2, 2, 38, 28)], ...(hole ? { holes: [[sq(10 - hole, 10 - hole, 10 + hole, 10 + hole)]] } : {}), filled: true, pour: 0 }]
    return b
  }
  const shorts = (b: Board) => runDrc(b).violations.filter(v => v.kind === 'short')
  const bare = { ...thru, layers: ['F.Cu', 'B.Cu', 'F.Mask', 'B.Mask'], bare: ['In1.Cu', 'In2.Cu'] }, a = shorts(plane(thru)), c = shorts(plane(bare)), slot = shorts(plane({ ...bare, size: { x: 3, y: 1.7 }, drill: { d: 1, w: 2 } }))
  ok(a.length === 1 && c.length === 1 && c[0].text === a[0].text && /gespeicherten Füllung/.test(c[0].text), `Fläche über der Bohrung ist mit und ohne Ring derselbe Kurzschluss: ${c[0]?.text.slice(0, 60)}`)
  ok(slot.length === 1, 'ebenso beim Langloch')
  ok(!shorts(plane(bare, 1)).length, 'ausgesparte Bohrung: kein Kurzschluss')
}

console.log(failed ? `\n${failed} Fehler` : '\nAlle DRC-Tests bestanden')
process.exit(failed ? 1 : 0)
