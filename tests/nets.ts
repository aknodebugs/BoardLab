// Netzübersicht und Netzfarben prüfen:  npx tsx tests/nets.ts
import { importBoard } from '../src/core/importBoard'
import { netLengths } from '../src/core/edit/lengths'
import { classFilter, filterNets, netBox, netIndexByName, netOnly, netOverview, sortNets, type NetRow } from '../src/core/edit/netOverview'
import { NET_PALETTE, colorClasses, colorsOnly, isNetColor, netRules, nextColor, renameNetKeys, rulesOf, setNetColor, withReserve, type DesignRules } from '../src/core/rules'
import { checkLayout } from '../src/core/edit/copper'
import { runDrc } from '../src/core/drc'
import { loadProject, saveProject } from '../src/core/edit/project'
import type { Board } from '../src/core/model'
import { Session } from '../src/mcp/session'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps
const set = (rows: NetRow[]) => rows.map(r => r.name).sort().join(',')

// Platine 60 × 30 mm: D0 über zwei Vias auf der Unterseite, D1 halb verlegt, GND nur über eine Fläche, VCC offen,
// NC_ONLY und ein KiCad-Netz eines freien Pins mit je einem Pad, LEER ganz ohne Pad
const pad = (num: string, x: number, y: number, net: number, name: string) => `(pad "${num}" smd rect (at ${x} ${y}) (size 0.6 0.6) (layers "F.Cu" "F.Paste" "F.Mask") (net ${net} "${name}"))`
const seg = (x1: number, y1: number, x2: number, y2: number, net: number, layer = 'F.Cu', w = 0.2) => `(segment (start ${x1} ${y1}) (end ${x2} ${y2}) (width ${w}) (layer "${layer}") (net ${net}))`
const via = (x: number, y: number, net: number) => `(via (at ${x} ${y}) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net ${net}))`
const pcb = `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "D0") (net 2 "D1") (net 3 "GND") (net 4 "VCC") (net 5 "NC_ONLY") (net 6 "LEER") (net 7 "unconnected-(U1-Pad9)")
  (footprint "T:P" (layer "F.Cu") (at 0 0) (property "Reference" "U1") (property "Value" "x") (attr smd)
    ${pad('1', 5, 5, 1, 'D0')} ${pad('2', 5, 9, 2, 'D1')} ${pad('3', 5, 13, 3, 'GND')} ${pad('4', 5, 17, 4, 'VCC')} ${pad('5', 5, 21, 5, 'NC_ONLY')} ${pad('9', 5, 25, 7, 'unconnected-(U1-Pad9)')})
  (footprint "T:Q" (layer "F.Cu") (at 0 0) (property "Reference" "U2") (property "Value" "y") (attr smd)
    ${pad('1', 50, 5, 1, 'D0')} ${pad('2', 35, 9, 2, 'D1')} ${pad('3', 30, 13, 3, 'GND')} ${pad('4', 40, 17, 4, 'VCC')})
  ${seg(5, 5, 20, 5, 1)} ${via(20, 5, 1)} ${seg(20, 5, 45, 5, 1, 'B.Cu')} ${via(45, 5, 1)} ${seg(45, 5, 50, 5, 1)}
  ${seg(5, 9, 20, 9, 2)}
  (gr_rect (start 0 0) (end 60 30) (stroke (width 0.1) (type default)) (fill none) (layer "Edge.Cuts")))`
let b: Board = importBoard('nets.kicad_pcb', new TextEncoder().encode(pcb))
const N = (name: string) => b.nets.indexOf(name)
const GND = N('GND'), D0 = N('D0')
b = { ...b, zones: [
  { layer: 'F.Cu', net: GND, polys: [[{ x: 3, y: 12 }, { x: 32, y: 12 }, { x: 32, y: 14 }, { x: 3, y: 14 }]], filled: true },
  { layer: 'F.Cu', net: D0, polys: [[{ x: 5.3, y: 4.8 }, { x: 6.2, y: 4.9 }, { x: 6.2, y: 5.1 }, { x: 5.3, y: 5.2 }]], filled: true, tear: true }
] }
const airwires = runDrc(b).airwires

console.log('Längen je Lage')
{
  const L = netLengths(b)
  const d0 = L[D0], d1 = L[N('D1')]
  ok(near(d0.tracks, 45) && near(d0.byLayer['F.Cu'], 20) && near(d0.byLayer['B.Cu'], 25), `D0: 45 mm, davon oben ${d0.byLayer['F.Cu']} und unten ${d0.byLayer['B.Cu']} mm`)
  ok(d0.vias === 2 && near(d0.total, 48.2) && d0.pads === 2, `D0: 2 Vias, gesamt ${d0.total.toFixed(2)} mm mit Platinendicke, 2 Pads`)
  ok(near(d1.byLayer['F.Cu'], 15) && !('B.Cu' in d1.byLayer), 'D1: 15 mm nur oben, kein Eintrag für unten')
  // Bogen: Viertelkreis mit Radius 5 um (30,25) von (35,25) nach (30,20)
  const m = { x: 30 + 5 * Math.SQRT1_2, y: 25 - 5 * Math.SQRT1_2 }
  const arc = { ...b, tracks: [...b.tracks, { layer: 'F.Cu', a: { x: 35, y: 25 }, m, b: { x: 30, y: 20 }, w: 0.2, net: D0 }] }
  ok(near(netLengths(arc)[D0].byLayer['F.Cu'] - 20, Math.PI * 5 / 2, 0.05), `Bogen zählt mit seiner Länge (${(netLengths(arc)[D0].byLayer['F.Cu'] - 20).toFixed(3)} ≈ 7,854 mm)`)
}

console.log('Übersicht')
const rows = netOverview(b, airwires)
const row = (name: string) => rows.find(r => r.name === name)!
ok(rows.length === 7 && !rows.some(r => r.net === 0), '7 Zeilen, Netz 0 fehlt')
{
  const d0 = row('D0'), d1 = row('D1'), gnd = row('GND'), vcc = row('VCC'), nc = row('NC_ONLY'), un = row('unconnected-(U1-Pad9)'), leer = row('LEER')
  ok(d0.state === 'routed' && d0.open === 0 && d0.planes.length === 0 && d0.minW === 0.2 && d0.maxW === 0.2, 'D0 fertig, der Teardrop zählt nicht als Fläche, Bahnbreite 0,2 mm')
  ok(d1.state === 'open' && d1.open === 1 && near(d1.openLen, 15), `D1 offen: eine Luftlinie, ${d1.openLen.toFixed(2)} mm vom Bahnende zum Pad`)
  ok(gnd.state === 'routed' && gnd.tracks === 0 && gnd.planes.join() === 'F.Cu' && Number.isNaN(gnd.minW), 'GND fertig über die Fläche oben, ohne Bahn')
  ok(vcc.state === 'open' && near(vcc.openLen, 35), 'VCC offen, 35 mm Luftlinie')
  ok(nc.pads === 1 && nc.state === 'single' && !nc.nc, 'NC_ONLY: nur ein Anschluss')
  ok(un.state === 'single' && un.nc, 'unconnected-(U1-Pad9): gewollt frei (KiCad)')
  ok(leer.pads === 0 && leer.state === 'empty', 'LEER: ohne Anschluss')
  const sum = rows.reduce((s, r) => s + r.open, 0)
  ok(sum === checkLayout(b).airwires.length && sum === airwires.length, `offene Verbindungen wie Layout-Prüfung und DRC (${sum})`)
}

console.log('Farben auflösen')
const rules: DesignRules = { ...rulesOf(b), classes: [{ name: 'Versorgung', nets: ['GND', 'VCC'], color: '#aa3311' }, { name: 'Bus', nets: ['D*'] }], netColors: { D1: '#11aa33' } }
{
  const cols = netRules(b, rules).map(r => r.color)
  ok(JSON.stringify(cols) === JSON.stringify([undefined, undefined, '#11aa33', '#aa3311', '#aa3311', undefined, undefined, undefined]), 'Netzfarbe vor Klassenfarbe: ' + JSON.stringify(cols))
  const bad = netRules(b, { ...rules, classes: [{ name: 'Versorgung', nets: ['GND'], color: '#12' }], netColors: { D0: 'rot' } })
  ok(bad[D0].color === undefined && bad[GND].color === undefined, 'ungültige Farben („rot", „#12") werden ignoriert')
  const ov = netOverview(b, airwires, rules)
  const cls = (n: string) => ov.find(r => r.name === n)!.cls
  ok(cls('D0') === 'Bus' && cls('D1') === 'Bus' && cls('GND') === 'Versorgung' && cls('VCC') === 'Versorgung' && cls('LEER') === '' && cls('NC_ONLY') === '', 'Klassen in der Übersicht')
  ok(ov.find(r => r.name === 'D1')!.colorFrom === 'net' && ov.find(r => r.name === 'GND')!.colorFrom === 'class', 'Herkunft der Farbe: Netz oder Klasse')
}

console.log('Netzfarbe setzen')
{
  const r1 = setNetColor(rules, 'gnd', '#3366ff'), c1 = netRules(b, r1)
  ok(c1[GND].color === '#3366ff' && c1[N('VCC')].color === '#aa3311', 'GND bekommt eine eigene Farbe (ohne Groß/Klein), VCC behält die Klassenfarbe')
  ok(setNetColor(rules, '/D1', undefined).netColors === undefined, 'Farbe entfernen: die leere Liste fällt weg')
  const r3 = setNetColor(rules, 'D1', '#123456')
  ok(Object.keys(r3.netColors!).length === 1 && r3.netColors!.D1 === '#123456', 'neue Farbe ersetzt die alte, kein zweiter Eintrag')
  ok(setNetColor(rules, 'D0', 'blau').netColors!.D0 === undefined, 'ungültige Farbe wird nicht gespeichert')
  ok(colorsOnly(rules, r1) && !colorsOnly(rules, { ...r1, clearance: 0.3 }), 'reine Farbänderung wird erkannt (Ergebnisse bleiben gültig)')
}

console.log('Palette')
{
  const forbidden = ['#e5484d', '#3b82f6', '#46a758', '#f5a524', '#12a594', '#8e4ec6', '#d6409f', '#ffd24a', '#ff1f1f', '#ff4d4d', '#ff8a3d', '#ffffff', '#c9a227', '#b9bec7']
  ok(NET_PALETTE.length === 12 && new Set(NET_PALETTE).size === 12 && NET_PALETTE.every(isNetColor), '12 verschiedene, gültige Farben')
  ok(!NET_PALETTE.some(c => forbidden.includes(c.toLowerCase())), 'keine Lagen- oder Markierungsfarbe')
  const r = { ...rules, classes: [{ ...rules.classes[0], color: NET_PALETTE[0] }, rules.classes[1]], netColors: { D1: NET_PALETTE[1] } }
  ok(nextColor(r) === NET_PALETTE[2], 'nächste freie Farbe ist die dritte')
  const cc = colorClasses(r)
  ok(cc.classes[1].color === NET_PALETTE[2] && cc.classes[0].color === NET_PALETTE[0], '„Klassen einfärben": Bus bekommt die nächste Farbe, Versorgung bleibt')
  const full = { ...rules, classes: [], netColors: Object.fromEntries(NET_PALETTE.map((c, i) => ['N' + i, c])) }
  ok(nextColor(full) === NET_PALETTE[0], 'alle vergeben: es geht reihum weiter')
}

console.log('Mit Reserve und Umbenennen')
{
  const r = withReserve(b, { ...rules, clearance: 0.1, origin: 'aus KiCad', netCurrent: { GND: 1 }, lengthGroups: [{ name: 'Bus', nets: ['D*'], tol: 0.5 }] })
  ok(r.clearance === 0.15 && r.trackWidth === 0.15 && r.viaDia === 0.6 && r.origin === undefined, 'Grundwerte mit Reserve, Herkunft entfällt')
  ok(r.netColors?.D1 === '#11aa33' && r.classes[0].color === '#aa3311' && r.netCurrent?.GND === 1 && r.lengthGroups?.length === 1 && r.fab === rules.fab, 'Farben, Netzströme und Längengruppen bleiben')
  const rn = renameNetKeys({ ...rules, netCurrent: { d1: 0.5 } }, 'D1', 'DATA1')
  ok(rn.netColors?.DATA1 === '#11aa33' && !('D1' in rn.netColors!) && rn.netCurrent?.DATA1 === 0.5 && !('d1' in rn.netCurrent!), 'Umbenennen nimmt Farbe und Strom mit')
  ok(renameNetKeys(rules, 'X', 'Y') === rules, 'ohne Treffer bleibt alles, wie es ist')
}

console.log('Filtern')
{
  const ov = netOverview(b, airwires, rules)
  ok(set(filterNets(ov, { text: 'D*' })) === 'D0,D1', 'Muster D*')
  ok(set(filterNets(ov, { text: 'cc' })) === 'VCC', 'Teil des Namens ohne Groß/Klein')
  ok(set(filterNets(ov, { cls: 'Versorgung' })) === 'GND,VCC', 'nach Klasse')
  ok(set(filterNets(ov, { cls: '' })) === 'LEER,NC_ONLY,unconnected-(U1-Pad9)', 'ohne Klasse')
  ok(set(filterNets(ov, { state: 'open' })) === 'D1,VCC', 'offene Netze')
  ok(set(filterNets(ov, { state: 'single' })) === 'NC_ONLY,unconnected-(U1-Pad9)', 'Netze mit nur einem Anschluss')
  ok(set(filterNets(ov, { text: 'D*', state: 'open' })) === 'D1', 'Muster und Stand zusammen')
  // Klassenfilter nach Umbenennen oder Löschen der Klasse: wieder alle Netze statt einer leeren Tabelle
  const renamed = rules.classes.map(c => c.name === 'Versorgung' ? { ...c, name: 'Power' } : c)
  ok(classFilter('Versorgung', rules.classes) === 'Versorgung' && classFilter('', rules.classes) === '' && classFilter(null, rules.classes) === null, 'Klassenfilter bleibt, solange es die Klasse gibt')
  ok(classFilter('Versorgung', renamed) === null && set(filterNets(ov, { cls: classFilter('Versorgung', renamed) })).split(',').length === 7, 'Klasse umbenannt: Filter fällt auf alle Klassen zurück (7 Netze)')
  ok(classFilter('Versorgung', [rules.classes[1]]) === null && classFilter('Bus', [rules.classes[1]]) === 'Bus', 'Klasse gelöscht: Filter fällt zurück, andere Klasse bleibt wählbar')
  ok(classFilter('', []) === null && classFilter('versorgung', rules.classes) === null, 'ohne Klassen kein Filter; Name muss genau stimmen (sonst passt die Auswahlliste nicht)')
}

console.log('Sortieren')
{
  const names = (r: NetRow[]) => r.map(x => x.name).join(',')
  ok(names(sortNets(rows, 'length', true)) === 'D0,D1,GND,LEER,NC_ONLY,unconnected-(U1-Pad9),VCC', 'Länge absteigend, Gleichstand nach Namen aufsteigend: ' + names(sortNets(rows, 'length', true)))
  ok(names(sortNets(rows, 'state')) === 'D1,VCC,NC_ONLY,unconnected-(U1-Pad9),LEER,D0,GND', 'Stand: offen, ein Anschluss, frei, leer, fertig: ' + names(sortNets(rows, 'state')))
  const fake = ['N10', 'N2', 'N1'].map((name, i) => ({ ...rows[0], net: i + 1, name }))
  ok(names(sortNets(fake, 'name')) === 'N1,N2,N10', 'Namen mit Zahlen natürlich sortiert')
  ok(sortNets(rows, 'vias', true)[0].name === 'D0', 'Vias absteigend: D0 zuerst')
}

console.log('Zeigen und Hervorheben')
{
  const before = { tracks: b.tracks.length, vias: b.vias.length, zones: b.zones.length, pads: b.footprints.reduce((s, f) => s + f.pads.length, 0) }
  ok(JSON.stringify(netBox(b, D0)) === JSON.stringify({ minX: 5, minY: 5, maxX: 50, maxY: 5 }) && netBox(b, N('LEER')) === null, 'Umgebung von D0, LEER hat kein Kupfer')
  const only = netOnly(b, D0)
  ok(only.tracks.length === 3 && only.vias.length === 2 && only.zones.length === 1 && only.footprints.reduce((s, f) => s + f.pads.length, 0) === 2, 'nur D0: 3 Bahnen, 2 Vias, der Teardrop, 2 Pads')
  ok(only.graphics.length === 0 && only.texts.length === 0 && only.nets === b.nets, 'ohne Grafik und Text, Netzliste unverändert')
  const after = { tracks: b.tracks.length, vias: b.vias.length, zones: b.zones.length, pads: b.footprints.reduce((s, f) => s + f.pads.length, 0) }
  ok(JSON.stringify(before) === JSON.stringify(after), 'die Platine selbst bleibt unverändert')
  ok(netIndexByName(b, 'd0') === D0 && netIndexByName({ ...b, nets: b.nets.map(n => n && '/' + n) }, 'D0') === D0 && netIndexByName(b, 'NIX') === 0, 'Netz über den Namen finden (ohne Groß/Klein und ohne /)')
}

console.log('Assistent: KiCad-Netze mit „/" (Hauptblatt)')
{
  type Ov = { name: string; color: string | null }
  const s = new Session()
  s.board = { ...b, nets: b.nets.map(n => n && '/' + n) }
  const ov = s.netOverview({}).nets as Ov[]
  ok(ov.length === 7 && ov.every(n => n.name.startsWith('/')), 'net_overview nennt die Namen wie auf der Platine: ' + ov.map(n => n.name).join(', '))
  ok(s.netOverview({ name: 'D*' }).nets.map(n => n.name).join() === '/D0,/D1' && s.netOverview({ name: '/VCC' }).nets.length === 1, 'Muster mit und ohne / finden die Netze')
  const r1 = s.setNetColor({ net: ov.find(n => n.name === '/D1')!.name, color: '#00c2ff' })
  ok(r1.net === '/D1' && r1.color === '#00c2ff' && s.netOverview({ name: 'D1' }).nets[0].color === '#00c2ff', 'Name aus net_overview passt in set_net_color')
  const r2 = s.setNetColor({ net: 'vcc', color: '#ff7eb6' })
  ok(r2.net === '/VCC' && rulesOf(s.board!).netColors?.VCC === '#ff7eb6', 'set_net_color auch ohne / und ohne Groß/Klein: „vcc" färbt „/VCC"')
  ok(s.listNets({ name: ov.find(n => n.name === '/GND')!.name })[0]?.pins.join() === 'U1.3,U2.3', 'Name aus net_overview passt in list_nets')
  s.addVia({ net: 'GND', x: 30, y: 13 })
  ok(s.board!.vias[s.board!.vias.length - 1].net === GND, 'add_via mit „GND" trifft „/GND"')
  let err = ''
  try { s.setNetColor({ net: 'NIX', color: '#00c2ff' }) } catch (e) { err = (e as Error).message }
  ok(/gibt es auf der Platine nicht/.test(err), 'unbekanntes Netz wird weiterhin abgelehnt')
  ok(s.listNets({ name: 'gnd' })[0]?.pins.join() === 'U1.3,U2.3', 'list_nets mit „gnd" findet „/GND"')
  const nc = s.setNetClass({ name: 'Versorgung', nets: ['VCC', '/GND'] }) as { note?: string }
  ok(!nc.note, 'set_net_class mit „VCC" und „/GND": kein Hinweis „gibt es nicht"' + (nc.note ? ' – ' + nc.note : ''))
  let rerr = ''
  try { s.routeAll({ nets: ['d0'], passes: 1 }) } catch (e) { rerr = (e as Error).message }
  ok(!/gibt es auf der Platine nicht/.test(rerr), 'route_all mit „d0" trifft „/D0"' + (rerr ? ' (' + rerr.slice(0, 60) + ')' : ''))
}

console.log('Speichern und Laden')
{
  const back = loadProject(saveProject({ ...b, rules }))
  ok(back.rules?.classes[0].color === '#aa3311' && back.rules?.netColors?.D1 === '#11aa33', 'Klassen- und Netzfarbe überstehen Speichern und Laden')
  const old = loadProject(saveProject({ ...b, rules: { ...rulesOf(b), classes: [] } }))
  ok(netRules(old).every(r => r.color === undefined), 'Projekte ohne Farben laden wie bisher')
}

console.log(failed ? `\n${failed} FEHLER` : '\nNetzübersicht: alles in Ordnung')
process.exit(failed ? 1 : 0)
