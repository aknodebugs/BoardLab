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

console.log('Echte Platinen')
for (const file of [join(homedir(), 'Documents/Altium/Projects/WS2812B-Controller/WS2812B-Controller.PcbDoc'), join(homedir(), 'Documents/Altium/Projects/Sternenhimmel_V3/Sternenhimmel_V3_EasyEDA.PcbDoc')]) {
  if (!existsSync(file)) { console.log('  (nicht vorhanden: ' + file + ')'); continue }
  const b = importBoard(file.split(/[\\/]/).pop()!, new Uint8Array(readFileSync(file)))
  const r = runDrc(b)
  console.log(`  ${b.name}: ${r.errors} Fehler, ${r.warnings} Hinweise in ${r.ms} ms (${r.fab.name}; Abstand ${r.rules.clearance}, Breite ${r.rules.trackWidth}, Klassen ${r.rules.classes.length})`)
  for (const s of drcSummary(r)) console.log(`     ${s.label}: ${s.errors} Fehler, ${s.warnings} Hinweise – z. B. ${r.violations.find(v => v.kind === s.kind)!.text}`)
  ok(r.ms < 3000, 'läuft in vertretbarer Zeit')
}
console.log(failed ? `\n${failed} Fehler` : '\nAlle DRC-Tests bestanden')
process.exit(failed ? 1 : 0)
