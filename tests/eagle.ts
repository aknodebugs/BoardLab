// EAGLE (.brd ab Version 6) und Fusion Electronics (.fbrd): npx tsx tests/eagle.ts [datei.brd …]
// Die Platinen hier sind selbst gebaut; die Sollwerte sind aus den Regeln des Formats von Hand gerechnet.
import { existsSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { overline, fillText } from '../src/core/eagle/brdText'
import { parseXml } from '../src/core/eagle/xml'
import { checkLayout } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { runDrc } from '../src/core/drc'
import { bomLines, cplParts, lcscOf, manufacturerOf, mpnOf } from '../src/core/export/jlc'
import { textStrokes } from '../src/core/export/strokeFont'
import { add, drillAxis, drillPos, padOutline, padRing, pointInPoly, polyArea, rotate } from '../src/core/geom'
import { loadProject, saveProject } from '../src/core/edit/project'
import { stackupOf } from '../src/core/stackup'
import type { Board, Footprint, Pad, TextItem, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FAIL '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, e = 1e-3) => a !== undefined && Math.abs(a - b) < e
const at = (p: Vec2 | undefined, x: number, y: number, e = 1e-3) => !!p && near(p.x, x, e) && near(p.y, y, e)
const box = (l: Vec2[]) => ({ x0: Math.min(...l.map(p => p.x)), x1: Math.max(...l.map(p => p.x)), y0: Math.min(...l.map(p => p.y)), y1: Math.max(...l.map(p => p.y)) })
const area = (l: Vec2[]) => Math.abs(polyArea(l))

interface Src { layers?: string; settings?: string; plain?: string; packs?: string; libs?: string; attrs?: string; variants?: string; classes?: string; rules?: Record<string, string> | null; elements?: string; signals?: string; extra?: string }
const LAYERS = [[1, 'Top'], [2, 'Route2'], [15, 'Route15'], [16, 'Bottom'], [20, 'Dimension'], [21, 'tPlace'], [22, 'bPlace'], [25, 'tNames'], [26, 'bNames'], [27, 'tValues'], [28, 'bValues'], [29, 'tStop'], [31, 'tCream'], [41, 'tRestrict'], [46, 'Milling'], [51, 'tDocu']]
const layerTags = (names = LAYERS, hide: number[] = []) => names.map(([n, name]) => `<layer number="${n}" name="${name}" color="7" fill="1" visible="${hide.includes(n as number) ? 'no' : 'yes'}" active="yes"/>`).join('\n')
const RULES: Record<string, string> = { layerSetup: '(1*16)', mtCopper: Array(16).fill('0.035mm').join(' '), mtIsolate: '1.5mm ' + Array.from({ length: 14 }, (_, i) => i % 2 ? '0.2mm' : '0.15mm').join(' '), mdWireWire: '8mil', mdWirePad: '8mil', mdWireVia: '8mil', mdCopperDimension: '0.5mm', msWidth: '0.2mm', msDrill: '0.3mm', mlViaStopLimit: '0.5mm', useDiameter: '13' }
const FRAME = '<wire x1="0" y1="0" x2="40" y2="0" width="0" layer="20"/><wire x1="40" y1="0" x2="40" y2="30" width="0" layer="20"/><wire x1="40" y1="30" x2="0" y2="30" width="0" layer="20"/><wire x1="0" y1="30" x2="0" y2="0" width="0" layer="20"/>'
const xml = (s: Src) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<settings><setting alwaysvectorfont="no"/><setting verticaltext="up"/>${s.settings ?? ''}</settings>
<grid distance="0.1" unitdist="mm" unit="mm"/>
<layers>
${s.layers ?? layerTags()}
</layers>
<board>
<plain>${FRAME}${s.plain ?? ''}</plain>
<libraries>${s.libs ?? ''}<library name="lib"><description>Test &amp; mehr</description><packages>${s.packs ?? ''}</packages></library></libraries>
<attributes>${s.attrs ?? ''}</attributes><variantdefs>${s.variants ?? ''}</variantdefs>
<classes>${s.classes ?? '<class number="0" name="default" width="0" drill="0"></class>'}</classes>
${s.rules === null ? '' : `<designrules name="t">${Object.entries({ ...RULES, ...s.rules }).map(([k, v]) => `<param name="${k}" value="${v}"/>`).join('')}</designrules>`}
<elements>${s.elements ?? ''}</elements>
<signals>${s.signals ?? ''}</signals>
${s.extra ?? ''}
</board>
</drawing>
</eagle>`
const load = (s: Src, name = 'Test.brd'): Board => importBoard(name, new TextEncoder().encode(xml(s)))
const fails = (text: string | Uint8Array, name = 'x.brd') => { try { importBoard(name, typeof text === 'string' ? new TextEncoder().encode(text) : text); return '' } catch (e) { return (e as Error).message } }
const el = (name: string, pack: string, x: number, y: number, rot = 'R0', more = '', kids = '') => `<element name="${name}" library="lib" package="${pack}" value="" x="${x}" y="${y}" rot="${rot}" ${more}>${kids}</element>`
const sig = (name: string, body: string, cls = '') => `<signal name="${name}"${cls ? ` class="${cls}"` : ''}>${body}</signal>`
const ref = (e: string, p: string) => `<contactref element="${e}" pad="${p}"/>`
const part = (b: Board, r: string): Footprint => { const f = b.footprints.find(x => x.ref === r); if (!f) throw new Error('Bauteil fehlt: ' + r); return f }
const pad = (b: Board, r: string, n: string): Pad => { const p = part(b, r).pads.find(q => q.num === n); if (!p) throw new Error(`Pad fehlt: ${r}.${n}`); return p }
const allText = (b: Board): TextItem[] => [...b.texts, ...b.footprints.flatMap(f => f.texts)]
/** gezeichnete Ausdehnung eines Texts samt Strichbreite */
const ink = (t: TextItem) => { const s = textStrokes(t), r = box(s.lines.flat()); return { x0: r.x0 - s.width / 2, x1: r.x1 + s.width / 2, y0: r.y0 - s.width / 2, y1: r.y1 + s.width / 2 } }

// ---------- XML ----------
console.log('XML')
{
  const r = parseXml('<?xml version="1.0"?><!-- <kein> --><!DOCTYPE a [ <!ENTITY x "böse"> ]><a w=\'1 "2"\' t="&lt;&#65;&#x42;&amp;"><b/><c>Text &quot;x&quot; &x;<![CDATA[<roh>]]></c></a>').kids[0]
  ok(r.tag === 'a' && r.a.w === '1 "2"' && r.a.t === '<AB&' && r.kids.length === 2, 'Attribute, feste Entitäten und Zeichennummern')
  ok(r.kids[1].text === 'Text "x" &x;<roh>', 'eigene Entitäten der Datei werden nicht ersetzt, CDATA bleibt Text')
  const bad = (t: string) => { try { parseXml(t); return '' } catch (e) { return (e as Error).message } }
  ok(/unvollständig/.test(bad('<a><b></b>')) && /passt zu keinem/.test(bad('<a>\n</b>')) && /Zeile 2/.test(bad('<a>\n</b>')), 'abgeschnittene und verschachtelte Dateien mit Zeilennummer gemeldet')
  ok(/zu tief/.test(bad('<a>'.repeat(300))), 'endlos verschachtelte Datei abgelehnt')
}

// ---------- Lage und Drehung ----------
console.log('Lage, Drehung, Unterseite')
{
  const packs = `<package name="ASY"><smd name="A" x="1" y="0.5" dx="0.6" dy="0.3" layer="1" rot="R30"/><pad name="B" x="-2" y="0" drill="1" diameter="2" shape="offset"/><wire x1="0" y1="0" x2="3" y2="0" width="0.2" layer="21"/><wire x1="0" y1="0" x2="0" y2="1" width="0.1" layer="51"/></package>`
  const b = load({ packs, elements: el('U1', 'ASY', 10, 10) + el('U2', 'ASY', 10, 20, 'R90') + el('U3', 'ASY', 20, 10, 'MR0') + el('U4', 'ASY', 20, 20, 'MR90') + el('U5', 'ASY', 30, 10, 'SR45') + el('U6', 'ASY', 30, 20, 'MR180'), signals: sig('N1', ref('U1', 'A') + ref('U3', 'A') + `<wire x1="11" y1="10.5" x2="19" y2="10.5" width="0.3" layer="1"/>`) })
  ok(b.source === 'eagle' && b.name === 'Test' && b.copperLayers.join() === 'F.Cu,B.Cu', 'erkannt, Name ohne Endung, zwei Kupferlagen')
  ok(at(pad(b, 'U1', 'A').at, 11, -10.5) && at(pad(b, 'U2', 'A').at, 9.5, -21), 'R0 und R90: gegen den Uhrzeigersinn, y nach unten')
  ok(at(pad(b, 'U3', 'A').at, 19, -10.5) && part(b, 'U3').side === 'bottom' && pad(b, 'U3', 'A').layers.includes('B.Cu') && pad(b, 'U3', 'A').layers.includes('B.Paste'), 'MR0: an der senkrechten Achse gespiegelt, Pad auf der Unterseite')
  ok(at(pad(b, 'U4', 'A').at, 20.5, -21) && at(pad(b, 'U6', 'A').at, 31, -19.5), 'MR90 und MR180: erst gedreht, dann gespiegelt')
  ok(at(pad(b, 'U5', 'A').at, 30 + 0.5 * Math.SQRT1_2, -(10 + 1.5 * Math.SQRT1_2)), 'SR45: schräg, S ändert die Lage nicht')
  ok(b.footprints.every(f => f.pads.every(p => { const w = add(rotate(p.local, f.rot), f.at); return at(p.at, w.x, w.y, 1e-9) })), 'Lagebeziehung p.at = f.at + rotate(p.local, f.rot) für jedes Pad, auch unten')
  // Drehung des Pads: die lange Seite von A steht in der Bibliothek auf 30°
  const long = (p: Pad) => { const o = padOutline(p), d = { x: o[1].x - o[0].x, y: o[1].y - o[0].y }; return ((Math.atan2(-d.y, d.x) * 180 / Math.PI) % 180 + 180) % 180 }
  ok(near(long(pad(b, 'U1', 'A')), 30) && near(long(pad(b, 'U2', 'A')), 120) && near(long(pad(b, 'U3', 'A')), 150) && near(long(pad(b, 'U4', 'A')), 60), 'Pad-Drehung zählt zur Bauteildrehung, unten gespiegelt')
  // „offset": Kupfer 4 × 2 mm, Bohrung am linken Ende
  const o1 = box(padOutline(pad(b, 'U1', 'B'))), o3 = box(padOutline(pad(b, 'U3', 'B')))
  ok(at(drillPos(pad(b, 'U1', 'B')), 8, -10) && near(o1.x0, 7) && near(o1.x1, 11), 'Pad „offset": Bohrung am Ende, Kupfer in +x versetzt')
  ok(at(drillPos(pad(b, 'U3', 'B')), 22, -10) && near(o3.x0, 19) && near(o3.x1, 23), '… auf der Unterseite gespiegelt')
  const silk = (r: string) => part(b, r).graphics.find(g => g.layer.endsWith('.SilkS'))!
  ok(silk('U1').layer === 'F.SilkS' && silk('U3').layer === 'B.SilkS' && silk('U3').shape.t === 'line' && at(silk('U3').shape.t === 'line' ? (silk('U3').shape as { b: Vec2 }).b : undefined, 17, -10), 'Druck wechselt mit dem Bauteil die Seite')
  ok(part(b, 'U3').localGraphics.some(g => g.layer === 'B.Fab') && part(b, 'U1').localGraphics.some(g => g.layer === 'F.Fab'), 'tDocu wird Dokumentation (Fab)')
  ok(b.nets.join() === ',N1' && pad(b, 'U1', 'A').net === 1 && pad(b, 'U2', 'A').net === 0 && b.tracks[0].net === 1, 'Netz über die Anschlüsse des Signals')
}

// ---------- Pad-Formen, Restring, Lötstopp ----------
console.log('Pads: Form, Restring, Lötstopp, Paste')
{
  const packs = `<package name="P"><pad name="1" x="0" y="0" drill="1"/><pad name="2" x="3" y="0" drill="0.8" diameter="2" shape="square" stop="no"/><pad name="3" x="6" y="0" drill="1" diameter="1.2" shape="octagon" thermals="no"/><pad name="4" x="9" y="0" drill="1" diameter="1.6" shape="long" rot="R90"/><pad name="5" x="12" y="0" drill="4" first="yes"/></package>
    <package name="S"><smd name="1" x="0" y="0" dx="2" dy="1" layer="1" roundness="50"/><smd name="2" x="3" y="0" dx="1" dy="1" layer="1" roundness="100" stop="no" cream="no"/><smd name="3" x="6" y="0" dx="2" dy="1" layer="1" roundness="100" thermals="no"/><smd name="4" x="9" y="0" dx="2" dy="0.4" layer="16"/></package>`
  const b = load({ packs, elements: el('J1', 'P', 5, 5) + el('U1', 'S', 5, 20), rules: { psElongationLong: '50', mvStopFrame: '0.1', mlMinStopFrame: '2mil', mlMaxStopFrame: '0.12mm', mvCreamFrame: '0.05', mlMaxCreamFrame: '1mm' } })
  // Restring 25 % der Bohrung, aber 10 bis 20 mil: Ø1 → 0,254; Ø4 → 0,508
  ok(pad(b, 'J1', '1').shape === 'circle' && near(pad(b, 'J1', '1').size.x, 1.508) && near(pad(b, 'J1', '5').size.x, 5.016), 'ohne Durchmesser aus Bohrung und Restring (Prozent mit Grenzen)')
  ok(pad(b, 'J1', '2').shape === 'rect' && near(pad(b, 'J1', '2').size.x, 2) && !pad(b, 'J1', '2').layers.some(l => l.endsWith('.Mask')), 'quadratisch, größerer Durchmesser der Bibliothek zählt, stop="no" ohne Öffnung')
  const oct = padOutline(pad(b, 'J1', '3')), d8 = 1.508
  ok(oct.length === 8 && near(area(oct), 2 * (Math.SQRT2 - 1) * d8 * d8, 1e-3) && pad(b, 'J1', '3').join?.how === 'solid', 'regelmäßiges Achteck, zu kleiner Durchmesser auf den Restring angehoben, thermals="no" voll angebunden')
  const p4 = box(padOutline(pad(b, 'J1', '4')))
  ok(pad(b, 'J1', '4').shape === 'oval' && near(p4.y1 - p4.y0, 1.6 * 1.5) && near(p4.x1 - p4.x0, 1.6), 'lang: Verhältnis aus den Regeln (50 %), mit gedreht')
  ok(part(b, 'J1').tht && !part(b, 'U1').tht && pad(b, 'J1', '1').type === 'thru' && near(padRing(pad(b, 'J1', '1')), 0.254), 'Durchsteckbauteil erkannt, Restring stimmt')
  const s1 = pad(b, 'U1', '1'), s2 = pad(b, 'U1', '2'), s3 = pad(b, 'U1', '3'), s4 = pad(b, 'U1', '4')
  ok(s1.shape === 'roundrect' && near(s1.rratio, 0.25) && s2.shape === 'circle' && s3.shape === 'oval' && s4.shape === 'rect', 'SMD-Eckenrundung: 50 % der halben Seite, 100 % rund bzw. oval')
  ok(!s2.layers.includes('F.Mask') && !s2.layers.includes('F.Paste') && s1.layers.join() === 'F.Cu,F.Mask,F.Paste' && s4.layers.join() === 'B.Cu,B.Mask,B.Paste', 'stop und cream je Pad, SMD auf der Unterseite der Bauform')
  // Lötstopp: 10 % der kleineren Seite, 0,0508 bis 0,12 mm; Paste: 5 %
  const grow = (p: Pad) => p.maskGrow ?? b.maskExpansion
  ok(near(grow(s1), 0.1) && near(grow(s4), 0.0508) && near(grow(pad(b, 'J1', '1')), 0.12), 'Lötstopp-Rand aus Anteil und Grenzen')
  ok(near(s1.pasteMargin, -0.05) && near(s4.pasteMargin, -0.02), 'Pasten-Öffnung entsprechend kleiner')
  const f = load({ packs, elements: el('J1', 'P', 5, 5), rules: { psTop: '0', psBottom: '1', psFirst: '2' } })
  const [t5] = part(f, 'J1').pads.filter(p => p.num === '1' && p.layers.includes('F.Cu') && p.shape === 'rect')
  ok(!!t5 && pad(f, 'J1', '1').shape === 'circle' && part(f, 'J1').pads.some(p => p.num === '5' && p.poly?.length === 8), 'Formvorgaben der Regeln: oben quadratisch, unten rund, erstes Pad achteckig')
}
console.log('Pads auf vier Lagen')
{
  const RL4 = { layerSetup: '(1+2*15+16)', mtIsolate: '0.2mm 1.1mm ' + Array(12).fill('0.15mm').join(' ') + ' 0.2mm', mtCopper: '0.035mm 0.018mm ' + Array(12).fill('0.035mm').join(' ') + ' 0.018mm 0.035mm', rvPadInner: '0', rlMinPadInner: '0.15mm', rlMaxPadInner: '0.15mm' }
  const b = load({ packs: '<package name="P"><pad name="1" x="0" y="0" drill="1" diameter="2" shape="square"/></package>', elements: el('J1', 'P', 10, 10), signals: sig('A', ref('J1', '1')) + sig('B', '<via x="20" y="10" extent="1-2" drill="0.3"/><via x="22" y="10" extent="1-16" drill="0.3" diameter="0.9"/><via x="24" y="10" extent="2-15" drill="0.3"/>'), rules: RL4 })
  const ps = part(b, 'J1').pads
  ok(b.copperLayers.join() === 'F.Cu,In1.Cu,In2.Cu,B.Cu' && ps[0].shape === 'circle' && near(ps[0].size.x, 1.3) && ps[0].layers.filter(l => l.endsWith('.Cu')).length === 4, 'innen immer rund mit eigenem Restring: gemeinsamer Kern auf allen Lagen')
  ok(ps.length === 3 && ps.slice(1).every(p => p.type === 'connect' && p.shape === 'rect' && near(p.size.x, 2) && p.num === '1' && p.net === ps[0].net && !p.drill) && ps[1].layers.join() === 'F.Cu,F.Mask' && ps[2].layers.join() === 'B.Cu,B.Mask', 'außen das größere Quadrat samt Lötstopp als eigenes Pad derselben Nummer')
  ok(runDrc(b).violations.every(v => v.kind !== 'paste' && v.kind !== 'short'), '… und gilt nicht als SMD-Pad ohne Lotpaste')
  ok(b.vias[0].span?.join() === 'F.Cu,In1.Cu' && !b.vias[1].span && b.vias[2].span?.join() === 'In1.Cu,In2.Cu', 'Sackloch und verdecktes Via mit ihrer Lagenspanne')
  // Via Ø0,9 gilt nur außen (Vorgabe useDiameter 13), innen Restring 8 mil
  ok(near(b.vias[1].d, 0.7064) && b.zones.filter(z => z.net === 2 && z.pour === undefined).map(z => z.layer).sort().join() === 'B.Cu,F.Cu' && near(area(b.zones[0].polys[0]), Math.PI * 0.45 * 0.45, 5e-3), 'Via innen kleiner als außen: kleinster Ring als Via, außen Kupferkreis dazu')
  ok(near(b.copperThickness['In1.Cu'], 0.018) && near(b.copperThickness['F.Cu'], 0.035) && near(b.thickness, 1.6), 'Kupferdicken je Lagennummer, Plattendicke auf Nennmaß')
  const st = stackupOf(b)
  ok(!st.assumed && st.diel.map(d => d.h).join() === '0.2,1.1,0.2' && st.diel.map(d => d.kind).join() === 'prepreg,core,prepreg', 'Isolierdicken: Stelle = Lagennummer der Lage darüber, * Kern, + Prepreg')
  ok(b.warnings.some(w => /εr/.test(w)), 'Hinweis, dass εr angenommen ist')
  const odd = load({ rules: { ...RL4, mtIsolate: RL4.mtIsolate.replace('1.1mm', '1mm') } })
  ok(near(odd.thickness, 1.506), 'weicht die Summe weiter als 5 % vom Nennmaß ab, gilt die Summe')
  const std = load({ rules: { layerSetup: '(1+2*15+16)' } })
  ok(near(std.thickness, 1.6) && !std.stackup && near(std.copperThickness['In1.Cu'], 0.0175) && std.warnings.some(w => /Vorgabewerten von EAGLE \(zusammen/.test(w)), 'unveränderte Vorgabewerte gelten nicht als Lagenaufbau')
}

// ---------- Langlöcher ----------
console.log('Langlöcher aus Fräslinien (Lage 46)')
{
  const stadium = (x: number, y: number, l: number, w: number) => { const h = (l - w) / 2, r = w / 2, W = (a: number, b: number, c: number, d: number, k = 0) => `<wire x1="${x + a}" y1="${y + b}" x2="${x + c}" y2="${y + d}" width="0" layer="46"${k ? ` curve="${k}"` : ''}/>`; return W(-r, -h, -r, h) + W(-r, h, r, h, -180) + W(r, h, r, -h) + W(r, -h, -r, -h, -180) }
  const packs = `<package name="USB"><pad name="S1" x="0" y="0" drill="0.6" diameter="1" shape="long" rot="R90"/>${stadium(0, 0, 1.2, 0.6)}
      <pad name="S2" x="4" y="0" drill="0.4" diameter="0.6" stop="no"/><wire x1="4" y1="-0.5" x2="4" y2="0.5" width="0.6" layer="46"/>
      <polygon width="0.01" layer="1"><vertex x="3.5" y="-0.8"/><vertex x="4.5" y="-0.8"/><vertex x="4.5" y="0.8"/><vertex x="3.5" y="0.8"/></polygon><polygon width="0.01" layer="16"><vertex x="4.5" y="0.8"/><vertex x="4.5" y="-0.8"/><vertex x="3.5" y="-0.8"/><vertex x="3.5" y="0.8"/></polygon>
      <smd name="T" x="8" y="0" dx="2" dy="1.2" layer="1"/><smd name="U" x="8" y="0" dx="2" dy="1.2" layer="16"/><wire x1="7.5" y1="0" x2="8.5" y2="0" width="0.6" layer="46"/>
      <wire x1="12" y1="-1" x2="12" y2="1" width="0.8" layer="46"/><hole x="14" y="0" drill="0.65"/><wire x1="20" y1="0" x2="21" y2="0" width="0" layer="46"/></package>`
  const b = load({ packs, elements: el('J1', 'USB', 10, 10) + el('J2', 'USB', 10, 20, 'MR90'), signals: sig('GND', ref('J1', 'S1') + ref('J1', 'S2') + ref('J1', 'T') + ref('J1', 'U')), plain: '<wire x1="35" y1="5" x2="35" y2="10" width="2" layer="46"/>' + stadium(38, 20, 6, 3).replace(/width="0"/g, 'width="0.05"') })
  const s1 = pad(b, 'J1', 'S1'), a1 = drillAxis(s1), s2 = pad(b, 'J1', 'S2'), a2 = drillAxis(s2)
  ok(s1.type === 'thru' && near(Math.hypot(a1.a.x - a1.b.x, a1.a.y - a1.b.y), 0.6) && near(a1.r, 0.3) && near(a1.a.x, 10) && near(padRing(s1), 0.254), 'geschlossene Kontur im Pad: Langloch 1,2 × 0,6 entlang des Pads, Mindestring aus den Regeln')
  ok(near(Math.hypot(a2.a.x - a2.b.x, a2.a.y - a2.b.y), 1) && near(a2.r, 0.3) && s2.shape === 'custom' && near(area(padOutline(s2)), 1.01 * 1.61, 0.02) && s2.layers.join() === 'F.Cu,B.Cu', 'breite Fräslinie: Langloch, das Kupfer der Bibliothek trägt den Restring')
  ok(part(b, 'J1').pads.filter(p => p.num === 'S2').length === 1, 'gleiche Form oben und unten bleibt ein Pad, egal wo der Kantenzug beginnt')
  const t = pad(b, 'J1', 'T'), u = pad(b, 'J1', 'U')
  ok(t.type === 'thru' && near(t.drill?.d, 1.6) && near(t.drill?.w, 0.6) && t.bare?.join() === 'B.Cu' && u.type === 'smd' && u.layers.includes('B.Cu'), 'SMD-Pads auf beiden Seiten mit Fräsung dazwischen: durchkontaktiert')
  const np = part(b, 'J1').pads.filter(p => p.type === 'np_thru')
  ok(np.length === 2 && np.some(p => near(p.drill?.d, 2.8) && near(p.drill?.w, 0.8) && near(Math.abs(p.rot % 180), 90)) && np.some(p => near(p.drill?.d, 0.65) && p.drill?.w === undefined), 'Fräsung und Loch ohne Pad: ohne Kupfer')
  ok(b.warnings.some(w => /^1 Fräslinie auf Lage 46 hat|^2 Fräslinien auf Lage 46 haben/.test(w)), 'Fräslinie ohne Breite und ohne Kontur wird genannt')
  const m = drillAxis(pad(b, 'J2', 'S1'))
  ok(near(m.a.y, m.b.y) && near(Math.abs(m.a.x - m.b.x), 0.6), 'gedreht auf der Unterseite dreht das Langloch mit')
  ok(b.outline.length === 3 && near(area(b.outline[1]) + area(b.outline[2]), (2 * 5 + Math.PI) + (3 * 3 + Math.PI * 2.25), 0.05), 'freie Fräsungen der Platine: breite Linie = Werkzeugweg, dünne Kontur = Rand des Ausschnitts')
  ok(checkLayout(b).clashes.length === 0 && runDrc(b).violations.every(v => v.kind !== 'short'), 'keine erfundenen Kurzschlüsse')
  // Innenlagen haben nur den runden Ring um die Bohrung: Das Langloch nimmt ihn mit, eine Fläche darüber wird genannt
  const slot1 = `<package name="S"><pad name="S1" x="0" y="0" drill="0.6" diameter="1" shape="long" rot="R90"/>${stadium(0, 0, 1.2, 0.6)}</package>`
  const four = (cut: string) => load({ packs: slot1, elements: el('J1', 'S', 10, 10), rules: { layerSetup: '(1+2*15+16)', rlMinPadInner: '0.05mm', rlMaxPadInner: '0.05mm' }, signals: sig('A', ref('J1', 'S1')) + sig('GND', `<polygon width="0.2" layer="2" orphans="yes">${[[5, 5], [30, 5], [30, 20], [5, 20]].map(([x, y]) => `<vertex x="${x}" y="${y}"/>`).join('')}</polygon>${cut}`) })
  const m4 = four(''), s4 = part(m4, 'J1').pads.filter(p => p.num === 'S1')
  ok(s4.length === 1 && s4[0].bare?.join() === 'In1.Cu,In2.Cu' && m4.warnings.some(w => /^1 Langloch reicht auf den Innenlagen/.test(w)), 'Innenring, den das Langloch wegfräst, fällt weg; Warnung bei fremder Fläche')
  ok(!four('<polygon width="0.2" layer="2" pour="cutout"><vertex x="9" y="9"/><vertex x="11" y="9"/><vertex x="11" y="11"/><vertex x="9" y="11"/></polygon>').warnings.some(w => /auf den Innenlagen/.test(w)), '… nicht, wenn die Fläche dort ausgespart ist')
}

// ---------- Kupfer in der Bauform ----------
console.log('Kupfer der Bibliothek')
{
  const q = (x0: number, x1: number, w = 0) => `<polygon width="${w || 0.01}" layer="1"><vertex x="${x0}" y="-0.2"/><vertex x="${x1}" y="-0.2"/><vertex x="${x1}" y="0.2"/><vertex x="${x0}" y="0.2"/></polygon>`
  const packs = `<package name="JP"><smd name="1" x="-1" y="0" dx="1" dy="1" layer="1" cream="no"/><smd name="2" x="1" y="0" dx="1" dy="1" layer="1" cream="no"/>${q(-0.8, 0.05)}${q(-0.05, 0.8)}</package>
    <package name="FET"><smd name="D" x="0" y="0" dx="1" dy="1" layer="1"/><rectangle x1="0.3" y1="-1" x2="3" y2="1" layer="1"/><smd name="G" x="-2" y="0" dx="1" dy="1" layer="1"/></package>
    <package name="ANT"><wire x1="0" y1="0" x2="5" y2="0" width="0.5" layer="1"/><polygon width="0.2" layer="16" pour="cutout"><vertex x="0" y="0"/><vertex x="4" y="0"/><vertex x="4" y="4"/><vertex x="0" y="4"/></polygon></package>`
  const b = load({ packs, elements: el('JP1', 'JP', 10, 10).replace('value=""', 'value="JUMPER-SMT_2_NC"') + el('Q1', 'FET', 20, 10) + el('E1', 'ANT', 5, 20), signals: sig('A', ref('JP1', '1')) + sig('B', ref('JP1', '2')) + sig('D', ref('Q1', 'D')) })
  const jp = part(b, 'JP1')
  ok(jp.netTie === true && jp.graphics.filter(g => g.layer === 'F.Cu').length === 1 && runDrc(b).violations.every(v => v.kind !== 'short'), 'geschlossene Lötbrücke aus zwei Flächen: gewollte Netzbrücke, kein Kurzschluss')
  ok(jp.excludeFromBom && !bomLines(b).some(l => l.refs.includes('JP1')), 'Lötbrücke steht nicht in der Stückliste')
  const pinJp = load({ packs: '<package name="JP1"><pad name="1" x="0" y="0" drill="0.9"/><pad name="2" x="0" y="2.54" drill="0.9"/></package>', elements: el('JP1', 'JP1', 10, 10).replace('value=""', 'value="JUMPER"') })
  ok(!part(pinJp, 'JP1').excludeFromBom && bomLines(pinJp).some(l => l.refs.includes('JP1')), '… eine Stiftleiste für Steckbrücken dagegen schon')
  const d = part(b, 'Q1').pads.filter(p => p.num === 'D')
  ok(d.length === 2 && d[1].net === d[0].net && d[1].layers.join() === 'F.Cu' && near(area(padOutline(d[1])), 5.4, 0.01) && !part(b, 'Q1').netTie, 'Kupfer an einem Pad gehört zu diesem Pad; ohne eigene Lötstopp-Öffnung, wie in EAGLE')
  ok(part(b, 'E1').graphics.some(g => g.layer === 'F.Cu') && part(b, 'E1').pads.length === 0, 'Kupfer ohne Pad (Antenne) bleibt Zeichnung')
  ok(!!b.pourCutouts?.some(c => c.layer === 'B.Cu' && c.bans?.join() === 'pour' && near(area(c.poly), 4.2 * 4.2, 0.03)), 'Aussparung in der Bauform sperrt Kupferflächen, samt Strichbreite')
}

// ---------- Zeichnung ----------
console.log('Linien, Bögen, Kreise, Rechtecke')
{
  const b = load({
    plain: '<circle x="5" y="25" radius="1" width="0" layer="21"/><circle x="8" y="25" radius="1" width="0.2" layer="21"/><circle x="11" y="25" radius="0.1" width="0.4" layer="21"/><rectangle x1="13" y1="24" x2="17" y2="26" layer="21" rot="R45"/><polygon width="0.2" layer="22"><vertex x="20" y="24" curve="180"/><vertex x="22" y="24"/><vertex x="21" y="26"/></polygon><wire x1="1" y1="1" x2="2" y2="1" width="0.2" layer="1"/><text x="30" y="25" size="1" layer="16" rot="MR0">Cu</text>',
    signals: sig('A', '<wire x1="10" y1="10" x2="12" y2="10" width="0.3" layer="1" curve="180"/><wire x1="20" y1="10" x2="20" y2="12" width="0.2" layer="16" curve="-90"/><wire x1="25" y1="10" x2="27" y2="10" width="0.2" layer="1" curve="180" cap="flat"/><wire x1="0" y1="0" x2="5" y2="5" width="0" layer="19" extent="1-16"/>')
  })
  const [a, c] = b.tracks
  ok(b.tracks.length === 2 && at(a.a, 10, -10) && at(a.b, 12, -10) && at(a.m, 11, -9), 'Bogen +180°: gegen den Uhrzeigersinn, echte Bogenbahn mit Zwischenpunkt')
  ok(c.layer === 'B.Cu' && at(c.m, 20 - (Math.SQRT2 - 1), -11, 1e-3), 'Bogen −90° wölbt sich zur anderen Seite')
  const flat = b.zones.find(z => z.net === 1)
  ok(!!flat && near(area(flat.polys[0]), Math.PI * (1.1 * 1.1 - 0.9 * 0.9) / 2, 1e-3) && near(box(flat.polys[0]).y0, -10, 1e-3), 'Bogen mit geraden Enden (cap="flat") als Stück Ring ohne runde Kappen')
  const g = b.graphics.filter(x => x.layer === 'F.SilkS').map(x => x.shape)
  ok(g[0].t === 'circle' && g[0].fill && near(g[0].r, 1) && g[1].t === 'circle' && !g[1].fill && near(g[1].w, 0.2) && g[2].t === 'circle' && g[2].fill && near(g[2].r, 0.3), 'Kreis: Breite 0 = gefüllt, sonst Ring; dicker Strich schließt die Mitte')
  const r = g[3].t === 'poly' ? g[3].pts : []
  ok(near(area(r), 8) && at(r.slice().sort((p, q2) => p.y - q2.y)[0], 15 + Math.SQRT1_2, -(25 + 3 * Math.SQRT1_2)), 'Rechteck um seine Mitte gedreht')
  const poly = b.graphics.find(x => x.layer === 'B.SilkS')?.shape
  ok(poly?.t === 'poly' && poly.fill && near(poly.w, 0.2) && near(area(poly.pts), 2 + Math.PI / 2, 5e-3), 'Vieleck mit Bogenkante, gefüllt und mit Randstrich')
  ok(b.graphics.some(x => x.layer === 'F.Cu') && b.texts.some(t => t.layer === 'B.Cu' && t.mirror), 'Kupfer ohne Signal bleibt Zeichnung, Text auf Kupfer')
}

// ---------- Texte ----------
console.log('Texte')
{
  const t = (x: string, rot: string, more = '') => `<text x="20" y="15" size="2" layer="21" ratio="10" rot="${rot}" ${more}>${x}</text>`
  const one = (rot: string, more = '', x = 'HE', settings = '') => load({ plain: t(x, rot, more), settings }).texts[0]
  const r0 = one('R0'), i0 = ink(r0)
  ok(near(i0.y1, -15) && near(i0.y0, -17) && near(i0.x0, 20) && near(r0.thickness, 0.2) && near(r0.size, 1.8), 'Höhe samt Strichbreite = size, der erste Strich beginnt unten links am Anker')
  const r180 = one('R180'), i180 = ink(r180)
  ok(near(r180.rot, 0) && near(i180.x1, 20) && near(i180.y0, -15) && near(i180.y1, -13), 'R180 bleibt lesbar: aufrecht, Anker wechselt nach oben rechts')
  const s180 = one('SR180'), is = ink(s180)
  ok(near(s180.rot, 180) && near(is.x1, 20) && near(is.y0, -15) && near(is.y1, -13), 'SR180 steht auf dem Kopf, am selben Platz')
  ok(near(one('R90').rot, 90) && near(one('R270').rot, 90) && near(ink(one('R270')).x0, 20) && near(one('SR270').rot, 270) && near(one('R135').rot, 315) && near(one('R45').rot, 45), 'von rechts lesbar: R270 wie R90, schräge Winkel entsprechend')
  ok(near(load({ plain: t('HE', 'R90') }).texts[0].rot, 90) && near(importBoard('v.brd', new TextEncoder().encode(xml({ plain: t('HE', 'R90') }).replace('verticaltext="up"', 'verticaltext="down"'))).texts[0].rot, 270), 'Einstellung „senkrechter Text nach unten"')
  const m = one('MR0'), im = ink(m)
  ok(m.mirror && near(im.x1, 20) && near(im.y1, -15) && near(one('MR90').rot, 270) && near(one('MR270').rot, 270), 'gespiegelt läuft der Text nach links')
  const c = ink(one('R0', 'align="center"')), tr = ink(one('R0', 'align="top-right"'))
  ok(near(c.y0 + c.y1, -30, 1e-3) && near((c.x0 + c.x1) / 2, 20) && near(tr.y0, -15) && near(tr.x1, 20), 'Ausrichtung Mitte und oben rechts')
  // Sollwerte an einer Bemaßungszeichnung (15 %) und an einer gefertigten Platine (20 %) ausgemessen
  const wide = (x: string, size: number, ratio: number) => { const w = ink(load({ plain: `<text x="1" y="5" size="${size}" layer="21" ratio="${ratio}">${x}</text>` }).texts[0]); return w.x1 - w.x0 }
  ok(near(wide('Units in inches', 1.27, 15), 15.71, 0.45) && near(wide('v40', 1.016, 20), 2.34, 0.12) && near(wide('HHHH', 2, 20), 6.629, 0.01) && near(wide('HHHH', 2, 8), 6.423, 0.01), 'Laufweite wie in EAGLE: breiter Strich läuft weiter')
  const two = one('R0', '', 'H\nH'), i2 = ink(two)
  ok(near(i2.y1, -15) && near(i2.y0, -(15 + 2 + 3)), 'mehrzeilig: Zeilenabstand 150 % der Höhe, letzte Zeile am Anker')
  ok(overline('!RST!/NMI') === '~{RST}/NMI' && overline('!RESET') === '~{RESET}' && overline('Stop!') === 'Stop!' && overline('a ! b') === 'a ! b' && overline('\\!X') === '!X' && overline('!A,B') === '~{A},B', 'überstrichener Text und seine Ausnahmen')
  const v = (n: string) => n.toUpperCase() === 'NAME' ? 'R1' : n === 'MPN' ? '123' : undefined
  ok(fillText('>NAME', v) === 'R1' && fillText('>Name', v) === 'R1' && fillText('>MPN=', v) === 'MPN = 123' && fillText('>MPN~', v) === 'MPN' && fillText('>FOO', v) === '>FOO' && fillText('a > b', v) === 'a > b', 'Platzhalter, auch in anderer Schreibweise; unbekannte bleiben sichtbar')
}
console.log('Bezeichner, Werte, Attribute')
{
  const packs = '<package name="R"><smd name="1" x="-1" y="0" dx="1" dy="1" layer="1"/><smd name="2" x="1" y="0" dx="1" dy="1" layer="1"/><text x="0" y="1" size="1" layer="25">&gt;NAME</text><text x="0" y="-2" size="1" layer="27">&gt;VALUE</text><text x="0" y="3" size="1" layer="21">&gt;REV</text><text x="3" y="0" size="1" layer="21">+</text></package>'
  const attr = (n: string, val: string) => `<attribute name="${n}" value="${val}"/>`
  const elements = el('R1', 'R', 10, 10).replace('value=""', 'value="10k"') + el('R2', 'R', 20, 10, 'MR0').replace('value=""', 'value="1k"')
    + el('R3', 'R', 30, 10, 'R0', 'smashed="yes"', '<attribute name="NAME" x="29" y="12" size="1.5" layer="25" ratio="15" rot="R90"/><attribute name="VALUE" x="29" y="8" size="1" layer="27" display="off"/>' + attr('LCSC_PART', 'c25804') + attr('MPN', 'RC0603') + attr('MANUFACTURER', 'Yageo') + attr('SPICEPREFIX', 'R')).replace('value=""', 'value="5k1"')
    + el('R4', 'R', 10, 20, 'R0', 'populate="no"') + el('R5', 'R', 20, 20, 'R0', '', attr('DNP', '1')) + el('R6', 'R', 30, 20, 'R0', '', attr('DNP', 'no') + attr('BOM', 'EXCLUDE')) + el('R7', 'R', 5, 25).replace('value=""', 'value="DNP"')
  const b = load({ packs, elements, attrs: '<attribute name="REV" value="C"/>' })
  const tx = (r: string) => part(b, r).texts.map(t => `${t.layer}:${t.text}`).join(' ')
  ok(tx('R1') === 'F.SilkS:R1 F.Fab:10k F.SilkS:C F.SilkS:+' && tx('R2') === 'B.SilkS:R2 B.Fab:1k B.SilkS:C B.SilkS:+', 'Platzhalter für Name, Wert und Platinen-Attribut auf der richtigen Lage und Seite')
  const n3 = part(b, 'R3').texts
  ok(tx('R3') === 'F.SilkS:+ F.SilkS:R3' && near(n3[1].rot, 90) && near(ink(n3[1]).y1 < -11.9 ? 1 : 0, 1), 'aufgelöste Beschriftung steht am eigenen Platz, ausgeblendete fehlt')
  const p3 = part(b, 'R3').props
  ok(lcscOf(p3) === 'C25804' && mpnOf(p3) === 'RC0603' && manufacturerOf(p3) === 'Yageo' && !('SPICEPREFIX' in p3), 'LCSC-Nummer, Teilenummer und Hersteller unter den Namen der Stückliste')
  ok(['R4', 'R5', 'R7'].every(r => part(b, r).dnp) && ['R1', 'R6'].every(r => !part(b, r).dnp) && part(b, 'R6').excludeFromBom, 'nicht bestückt: populate="no", Attribut DNP oder Wert „DNP"; BOM=EXCLUDE')
  ok(part(b, 'R1').lib === 'lib:R' && cplParts(b).length === 4, 'Bauform als Bibliothek:Name, Bestückungsliste ohne DNP')
  const v = load({ packs, variants: '<variantdef name="A"/><variantdef name="B" current="yes"/>', elements: el('R1', 'R', 10, 10, 'R0', '', '<variant name="A" populate="no"/><variant name="B" value="22k"/>') + el('R2', 'R', 20, 10, 'R0', '', '<variant name="B" populate="no"/>') })
  ok(part(v, 'R1').value === '22k' && !part(v, 'R1').dnp && part(v, 'R2').dnp && v.warnings.some(w => /Bestückungsvariante „B"/.test(w)), 'aktive Bestückungsvariante gilt')
  const h = load({ packs, elements, layers: layerTags(LAYERS, [25, 26]) })
  ok(part(h, 'R1').texts.some(t => t.text === 'R1' && t.layer === 'F.Fab') && h.warnings.some(w => /ausgeblendet/.test(w)) && !allText(h).some(t => t.text === 'R1' && t.layer === 'F.SilkS'), 'ausgeblendete Bezeichner stehen nicht im Bestückungsdruck, mit Hinweis')
  const pic = '<package name="LOGO"><rectangle x1="0" y1="0" x2="2" y2="1" layer="200"/></package>', L2 = layerTags([...LAYERS, [200, '200bmp'], [150, 'Notizen']])
  const g = load({ packs: pic, layers: L2, elements: el('U$1', 'LOGO', 10, 10) + el('U$2', 'LOGO', 20, 10, 'MR0'), plain: '<rectangle x1="1" y1="1" x2="2" y2="2" layer="150"/>' })
  ok(part(g, 'U$1').graphics[0].layer === 'F.SilkS' && part(g, 'U$2').graphics[0].layer === 'B.SilkS' && g.warnings.some(w => /„200bmp"/.test(w) && /im Druck/.test(w)) && g.warnings.some(w => /nicht übernommen: „Notizen" \(1\)/.test(w)), 'eingelesene Bilder drucken auf der Seite ihres Bauteils, andere eigene Lagen werden genannt')
}

// ---------- Vias ----------
console.log('Vias')
{
  const b = load({ signals: sig('GND', '<via x="5" y="5" extent="1-16" drill="0.3"/><via x="7" y="5" extent="1-16" drill="0.6"/><via x="9" y="5" extent="1-16" drill="0.3" alwaysstop="yes"/><via x="11" y="5" extent="1-16" drill="0.3" diameter="1" shape="square"/><via x="20" y="10" extent="1-16" drill="3.2" diameter="6"/>') })
  const [a, c, d, e] = b.vias
  ok(near(a.d, 0.3 + 2 * 0.2032) && a.tentTop === undefined && c.tentTop === false && c.tentBottom === false && d.tentTop === false, 'Restring aus den Regeln; bis zur Grenze vom Lötstopp bedeckt, darüber oder mit alwaysstop offen')
  ok(near(e.d, 1) && b.warnings.some(w => /eckiges Via/.test(w)), 'eigener Durchmesser, eckige Vias rund mit Hinweis')
  const h = b.footprints.find(f => f.value === 'Befestigungsloch')
  const h4 = load({ signals: sig('GND', '<via x="20" y="10" extent="1-16" drill="3.2" diameter="6"/>'), rules: { layerSetup: '(1+2*15+16)' } }).footprints[0].pads
  ok(h4.length === 3 && near(h4[0].size.x, 4.216) && h4.slice(1).every(p => p.type === 'connect' && near(p.size.x, 6) && !p.drill) && h4[0].layers.filter(l => l.endsWith('.Cu')).length === 4, '… auf vier Lagen innen mit dem kleineren Ring der Regeln')
  ok(b.vias.length === 4 && !!h && h.pads[0].type === 'thru' && near(h.pads[0].size.x, 6) && near(h.pads[0].drill?.d, 3.2) && b.nets[h.pads[0].net] === 'GND' && h.pads[0].join?.how === 'solid', 'großes Via ist ein Befestigungsloch mit Kupferring und Netz')
}

// ---------- Umriss, Löcher, Sperrflächen ----------
console.log('Umriss, Löcher, Sperrflächen')
{
  const b = load({ plain: '<circle x="20" y="15" radius="2" width="0.2" layer="20"/><hole x="5" y="5" drill="3.2"/><rectangle x1="1" y1="20" x2="3" y2="22" layer="41"/><wire x1="10" y1="25" x2="15" y2="25" width="1" layer="42"/><circle x="30" y="25" radius="1" width="0" layer="43"/><wire x1="30" y1="5" x2="34" y2="5" width="0.1" layer="39"/><wire x1="34" y1="5" x2="34" y2="8" width="0.1" layer="39"/><wire x1="34" y1="8" x2="30" y2="8" width="0.1" layer="39"/><wire x1="30" y1="8" x2="30" y2="5" width="0.1" layer="39"/>' })
  ok(b.outline.length === 2 && near(area(b.outline[0]), 1200) && near(area(b.outline[1]), Math.PI * 4, 0.02) && near(b.bbox.minY, -30) && near(b.bbox.maxX, 40), 'Umriss aus Lage 20, Kreis darin ist ein Ausschnitt')
  const h = b.footprints[0]
  ok(b.footprints.length === 1 && h.pads[0].type === 'np_thru' && near(h.pads[0].drill?.d, 3.2) && near(h.pads[0].clearance, 0.5) && h.excludeFromBom, 'Loch ohne Kupfer als Befestigungsloch, Kupferabstand aus den Regeln')
  const k = b.pourCutouts!, of = (l: string, ban: string) => k.filter(c => c.layer === l && c.bans?.includes(ban as 'via'))
  ok(of('F.Cu', 'track').length === 1 && of('F.Cu', 'track')[0].bans!.join() === 'track,pour' && near(area(of('B.Cu', 'pour')[0].poly), 5 + Math.PI / 4, 0.01) && of('*', 'via').length === 1, 'Sperrflächen oben, unten und für Vias')
  ok(of('F.Cu', 'part').length === 1 && near(area(of('F.Cu', 'part')[0].poly), 12), 'Sperrfläche für Bauteile: geschlossener Linienzug ist eine Fläche')
  const none = importBoard('n.brd', new TextEncoder().encode(xml({ signals: sig('A', '<wire x1="1" y1="1" x2="9" y2="1" width="0.3" layer="1"/>') }).replace(FRAME, '')))
  ok(none.outline.length === 1 && none.warnings.some(w => /Kein geschlossener Platinenumriss/.test(w)), 'fehlender Umriss: Rechteck angenommen und gesagt')
}

// ---------- Kupferflächen ----------
console.log('Kupferflächen')
{
  const poly = (x0: number, y0: number, x1: number, y1: number, more = '', w = 0.4, layer = 1) => `<polygon width="${w}" layer="${layer}" ${more}><vertex x="${x0}" y="${y0}"/><vertex x="${x1}" y="${y0}"/><vertex x="${x1}" y="${y1}"/><vertex x="${x0}" y="${y1}"/></polygon>`
  const packs = '<package name="P"><pad name="1" x="0" y="0" drill="1" diameter="2"/></package><package name="S"><smd name="1" x="0" y="0" dx="3" dy="0.5" layer="1"/><smd name="2" x="0" y="4" dx="3" dy="2" layer="1" thermals="no"/></package>'
  const fill = (b: Board, net: string) => b.zones.filter(z => z.pour !== undefined && b.nets[z.net] === net)
  const inFill = (b: Board, net: string, x: number, y: number) => fill(b, net).some(z => z.polys.some((p, i) => pointInPoly(x, y, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x, y, h))))
  const b = load({ packs, elements: el('J1', 'P', 10, 10) + el('U1', 'S', 20, 10), signals: sig('GND', ref('J1', '1') + ref('U1', '1') + ref('U1', '2') + poly(5, 5, 25, 20)) + sig('X', '<wire x1="5" y1="18" x2="25" y2="18" width="0.4" layer="1"/>') })
  ok(b.pours?.length === 1 && near(box(b.pours[0].outline).x0, 4.8) && near(box(b.pours[0].outline).y1, -4.8) && b.pours[0].connect === 'relief' && b.pours[0].removeIslands && near(b.pours[0].thermalGap, 0.254), 'Umriss reicht eine halbe Strichbreite über die Eckpunkte hinaus')
  ok(b.warnings.some(w => /nur Umriss und Regeln/.test(w)) && fill(b, 'GND').length === 1 && !b.edited, 'BoardLab füllt selbst und sagt es')
  // Abstand 8 mil zur fremden Bahn: Kupfer bis 17,8 − 0,2032
  ok(inFill(b, 'GND', 7, -17.55) && !inFill(b, 'GND', 7, -17.65), 'Abstand zu fremdem Kupfer nach den Regeln')
  // Wärmefalle: Steg = halbe Bohrung (0,5 mm), Spalt 10 mil
  ok(inFill(b, 'GND', 11.15, -10.2) && !inFill(b, 'GND', 11.15, -10.3) && !inFill(b, 'GND', 10.8, -10.8), 'Wärmefalle: Steg halbe Bohrung breit')
  ok(near(pad(b, 'U1', '1').join?.width, 0.4) && inFill(b, 'GND', 20 + 0.15, -10.4) && !inFill(b, 'GND', 20 + 0.3, -10.4), 'am SMD-Pad halbe kleinere Seite, mindestens die Strichbreite')
  ok(pad(b, 'U1', '2').join?.how === 'solid' && inFill(b, 'GND', 21, -15.1), 'thermals="no" am Pad: voll angebunden')
  const r = load({ packs, elements: el('J1', 'P', 10, 10) + el('J2', 'P', 30, 10), signals: sig('GND', ref('J1', '1') + poly(5, 5, 35, 20, 'rank="2" thermals="no"')) + sig('VCC', ref('J2', '1') + poly(20, 5, 35, 20, 'rank="1" isolate="1"')) })
  ok(inFill(r, 'VCC', 21, -8) && !inFill(r, 'GND', 21, -8) && inFill(r, 'GND', 18.5, -8) && r.pours![0].connect === 'solid' && near(r.pours![1].clearance, 1), 'kleinerer Rang geht vor; isolate und thermals der Fläche')
  const c = load({ packs, elements: el('J1', 'P', 10, 10), signals: sig('GND', ref('J1', '1') + poly(5, 5, 25, 20) + poly(15, 8, 20, 12, 'pour="cutout"', 0.2)) })
  ok(c.pours?.length === 1 && !inFill(c, 'GND', 17, -10) && inFill(c, 'GND', 14.7, -10) && !inFill(c, 'GND', 14.95, -10), 'Aussparung samt ihrer Strichbreite')
  const isle = (o: string) => load({ packs, elements: el('J1', 'P', 10, 10), signals: sig('GND', ref('J1', '1') + poly(5, 5, 35, 20, o)) + sig('X', '<wire x1="20" y1="4" x2="20" y2="21" width="0.4" layer="1"/>') })
  ok(!inFill(isle(''), 'GND', 28, -10) && inFill(isle('orphans="yes"'), 'GND', 28, -10), 'Inseln fallen weg, mit orphans="yes" bleiben sie')
  const alone = load({ signals: sig('GND', poly(5, 5, 25, 20)) })
  ok(inFill(alone, 'GND', 10, -10), 'hat die Fläche nirgends Anschluss, bleibt sie wie in EAGLE ganz stehen')
  const h = load({ packs, elements: el('J1', 'P', 10, 10), signals: sig('GND', ref('J1', '1') + poly(5, 5, 25, 20, 'pour="hatch" spacing="1" thermals="no"', 0.3)) }), full = 20.3 * 15.3
  const cu = fill(h, 'GND').reduce((s, z) => s + z.polys.reduce((t, p, i) => t + area(p) - (z.holes?.[i] ?? []).reduce((q, l) => q + area(l), 0), 0), 0)
  ok(cu > 0.4 * full && cu < 0.62 * full && inFill(h, 'GND', 5, -10) && h.warnings.some(w => /Gitter/.test(w)), `Gitterfläche bleibt ein Gitter (${(100 * cu / full).toFixed(0)} % Kupfer bei 0,3 mm Strichen im Abstand 1 mm)`)
  const e = load({ plain: FRAME.replace(/width="0"/g, 'width="0.2"'), signals: sig('GND', poly(0, 0, 40, 30, 'orphans="yes"')) })
  ok(near(box(fill(e, 'GND')[0].polys[0]).x0, 0.6, 5e-3), 'Kantenabstand zählt ab dem gezeichneten Umrissstrich')
  const side = load({ signals: sig('GND', poly(28, 5, 65, 25, 'orphans="yes"')) })
  ok(side.warnings.some(w => /neben der Platine: GND auf F\.Cu/.test(w)), 'Fläche, die neben der Platine liegt, wird genannt')
  const plane = load({ packs, layers: layerTags().replace('name="Route2"', 'name="$GND"'), rules: { layerSetup: '(1+2*15+16)' }, elements: el('J1', 'P', 10, 10), signals: sig('GND', ref('J1', '1')) })
  ok(plane.pours?.some(p => p.layer === 'In1.Cu' && plane.nets[p.net] === 'GND') === true && inFill(plane, 'GND', 30, -20), 'Versorgungslage „$GND" ist ganz gefüllt')
  // Neu füllen nach dem Speichern ergibt dasselbe
  const back = loadProject(saveProject(b)), again = refillZones(back).board
  ok(JSON.stringify(again.zones) === JSON.stringify(b.zones) && again.zones.length > 0, 'gespeichert, geladen und neu gefüllt: dieselbe Fläche')
}

// ---------- Regeln ----------
console.log('Regeln und Netzklassen')
{
  const cls = '<class number="0" name="default" width="0.25" drill="0.35"></class><class number="1" name="Leistung" width="1" drill="0.6"><clearance class="0" value="0.5"/><clearance class="1" value="0.3"/></class><class number="2" name="Netz" width="0" drill="0"><clearance class="0" value="1"/><clearance class="1" value="6"/></class>'
  const b = load({ classes: cls, rules: { mdPadPad: '7mil', mdSmdSmd: '1mil' }, signals: sig('A', '') + sig('P1', '', '1') + sig('P2', '', '1') + sig('L', '', '2') }), r = b.rules!
  ok(near(r.clearance, 0.1778) && near(r.clearanceStd, 0.2032) && near(r.trackWidth, 0.25) && near(r.viaDrill, 0.35) && near(r.edge, 0.5) && /EAGLE/.test(r.origin ?? ''), 'Grundregeln: kleinster Abstand geprüft, Bahnabstand zum Verlegen, größerer Wert aus Regeln und Klasse 0')
  const p = r.classes.find(c => c.name === 'Leistung')!, n = r.classes.find(c => c.name === 'Netz')!
  ok(p.nets.join() === 'P1,P2' && near(p.clearance, 0.5) && near(p.inner, 0.3) && near(p.trackWidth, 1) && near(p.viaDrill, 0.6) && near(p.viaDia, 0.6 + 2 * 0.2032), 'Netzklasse mit Breite, Via, Abstand nach außen und untereinander')
  ok(near(n.clearance, 1) && b.warnings.some(w => /Leistung zu Netz: 6 mm/.test(w)), 'Abstand zwischen zwei Klassen, den BoardLab nicht abbilden kann, wird genannt')
  ok(b.warnings.some(w => /0,025 bis 0,203 mm.*prüft alle mit 0,178 mm/.test(w)) && b.warnings.some(w => /SMD-Pads und zu Vias.*0,025 mm, sonst mindestens 0,178 mm/.test(w)), 'verschiedene Abstände je Objektart werden genannt')
  // Der Abstand der SMD-Pads (1 mil) darf nicht zur Regel für Leiterbahnen werden: 0,15 mm bei verlangten 8 mil ist ein Fehler
  const wires = (gap: number) => runDrc(load({ rules: { mdSmdPad: '1mil', mdSmdVia: '1mil', mdSmdSmd: '1mil' }, signals: ['A', 'B'].map((n, i) => sig(n, `<wire x1="5" y1="${10 + i * (0.2 + gap)}" x2="20" y2="${10 + i * (0.2 + gap)}" width="0.2" layer="1"/>`)).join('') })).violations.filter(v => v.kind === 'clearance' && v.severity === 'error').length
  ok(wires(0.15) === 1 && wires(0.21) === 0, 'zu enge Leiterbahnen fallen auf, auch wenn für SMD-Pads fast kein Abstand verlangt ist')
  const none = load({ rules: null })
  ok(none.warnings.some(w => /keine Entwurfsregeln/.test(w)) && none.copperLayers.length === 2, 'fehlende Regeln werden gesagt, nicht stillschweigend ersetzt')
  const uni = load({ rules: { layerSetup: '16' }, packs: '<package name="P"><pad name="1" x="0" y="0" drill="1"/></package>', elements: el('J1', 'P', 10, 10) })
  ok(uni.warnings.some(w => /einseitig \(nur Kupfer unten\)/.test(w)) && pad(uni, 'J1', '1').layers.join() === 'B.Cu,B.Mask' && pad(uni, 'J1', '1').bare?.join() === 'F.Cu', 'einseitige Platine: oben kein Kupferring')
  const look = load({ extra: '<mfgpreviewcolors><mfgpreviewcolor name="soldermaskcolor" color="0xC8FF0000"/></mfgpreviewcolors>' })
  ok(look.look?.mask === 'red', 'Farbe des Lötstopplacks aus der Vorschau')
}

// ---------- Vorgabewerte, Nutzen ----------
console.log('Vorgabewerte bei zwei Lagen, Teile neben der Platine')
{
  const dflt = (b: Board) => b.warnings.find(w => /Vorgabewert/.test(w)) ?? ''
  const a = load({}), k = load({ rules: { mtCopper: Array(16).fill('0.07mm').join(' ') } }), l = load({ rules: { mtIsolate: '0.71mm' } }), own = load({ rules: { mtCopper: Array(16).fill('0.07mm').join(' '), mtIsolate: '0.71mm' } })
  ok(near(a.copperThickness['F.Cu'], 0.035) && /Kupferdicke \(35 µm\) und die Dicke des Laminats \(1,5 mm\).*35 µm Kupfer und 1,6 mm/.test(dflt(a)), 'zwei Lagen mit Vorgabewerten: 35 µm und 1,6 mm stehen im Hinweis, nicht still in der Rechnung')
  ok(/steht die Dicke des Laminats.*70 µm Kupfer/.test(dflt(k)) && /steht die Kupferdicke \(35 µm\) auf.*0,8 mm/.test(dflt(l)) && !dflt(own) && near(own.thickness, 0.85), '… nur ein Wert unverändert: nur dieser wird genannt; eingetragene Werte ohne Hinweis')
  // Nutzen aus drei gleichen Platinen 40 × 30 mm nebeneinander, je zwei Teile
  const pack = '<package name="R"><smd name="1" x="-1" y="0" dx="1" dy="1" layer="1"/><smd name="2" x="1" y="0" dx="1" dy="1" layer="1"/></package><package name="LOCH"><hole x="0" y="0" drill="1"/></package>', shift = (d: number) => FRAME.replace(/x([12])="(\d+)"/g, (_, i, v) => `x${i}="${+v + d}"`)
  const poly = (x: number) => `<polygon width="0.2" layer="1"><vertex x="${x + 1}" y="1"/><vertex x="${x + 39}" y="1"/><vertex x="${x + 39}" y="29"/><vertex x="${x + 1}" y="29"/></polygon>`
  const p = load({ packs: pack, plain: shift(50) + shift(100), elements: [0, 50, 100].map((d, i) => el(`R${2 * i + 1}`, 'R', d + 10, 10) + el(`R${2 * i + 2}`, 'R', d + 20, 10)).join(''), signals: [0, 50, 100].map((d, i) => sig('G' + i, ref(`R${2 * i + 1}`, '1') + ref(`R${2 * i + 2}`, '1') + poly(d))).join('') }), says = p.warnings.find(w => /neben der Platine \(R/.test(w)) ?? ''
  ok(/^4 von 6 Bauteilen liegen/.test(says) && /Nutzen aus mehreren Platinen/.test(says) && /Stückliste/.test(says), 'Nutzen: vier von sechs Teilen liegen neben der übernommenen Platine und werden genannt')
  ok(!p.warnings.some(w => /bleiben leer/.test(w)) && p.warnings.some(w => /zum großen Teil neben der Platine/.test(w)), '… Flächen neben der Platine gelten nicht als „kein Platz nach den Regeln"')
  const q = load({ packs: pack, elements: el('R1', 'R', 10, 10) + el('R2', 'R', 60, 10) + el('H9', 'LOCH', 70, 10) }).warnings.find(w => /neben der Platine \(R/.test(w)) ?? ''
  ok(/^1 von 2 Bauteilen liegt/.test(q) && !/Nutzen/.test(q) && !load({ packs: pack, elements: el('R1', 'R', 10, 10) }).warnings.some(w => /vollständig neben/.test(w)), 'einzelnes Teil daneben: kein Nutzen vermutet, Löcher zählen nicht; sonst kein Hinweis')
}

// ---------- neues Lagenformat, Sonderfälle ----------
console.log('Neue Lagenkennungen, Netzspannung, Vorlagen')
{
  const L = [['ct', 'Top'], ['c2', 'Route2'], ['c20', 'Route20'], ['cb', 'Bottom'], ['m1', 'BoardOutline'], ['s1', 'SilkscreenTop'], ['e3', 'RestrictCopper']].map(([n, name]) => `<layer number="${n}" name="${name}" color="7" fill="1" visible="yes" active="yes"/>`).join('')
  const b = importBoard('neu.fbrd', new TextEncoder().encode(xml({ layers: L, rules: { layerSetup: '(ct+c2*c20+cb)', mtCopper: '', mtIsolate: '' }, plain: '<wire x1="1" y1="1" x2="5" y2="1" width="0.2" layer="s1"/><rectangle x1="1" y1="1" x2="3" y2="3" layer="e3" restrictlayers="c2"/>', signals: sig('A', '<wire x1="1" y1="5" x2="9" y2="5" width="0.3" layer="c20"/><via x="9" y="5" extent="ct-cb" drill="0.3"/>') }).replace(/layer="20"/g, 'layer="m1"')))
  ok(b.copperLayers.length === 4 && b.tracks[0].layer === 'In2.Cu' && b.outline.length === 1 && near(area(b.outline[0]), 1200) && b.graphics.some(g => g.layer === 'F.SilkS') && b.pourCutouts?.[0].layer === 'In1.Cu', 'Lagenkennungen ct, c2 … cb, m1, s1, e3')
  ok(b.warnings.some(w => /neue Lagenformat/.test(w)), '… mit dem Hinweis, dass dafür eine Prüfplatine fehlt')
  const hv = (net: string) => load({ plain: '<text x="5" y="5" size="1" layer="21">CAUTION, HIGH VOLTAGE !</text>', signals: sig(net, '<wire x1="1" y1="5" x2="9" y2="5" width="1" layer="1"/>') }).warnings.some(w => /NICHT geprüft/.test(w))
  ok(hv('N$21') && !hv('230V_L'), 'Warnhinweis auf der Platine, aber kein erkennbares Netz: Kriechstrecken als nicht geprüft gemeldet')
  const note = (s: string, net = 'N$1') => load({ plain: `<text x="5" y="5" size="1" layer="21">${s}</text>`, signals: sig(net, '<wire x1="1" y1="5" x2="9" y2="5" width="1" layer="1"/>') }).warnings.some(w => /NICHT geprüft/.test(w))
  ok(note('AC_LINE') && note('AC_HOT1') && note('230V~') && !note('ACIN') && !note('470nF/400V') && !note('AC_LINE', '230V_L'), '… auch „AC_LINE"; Nennspannung eines Kondensators und ACIN eines Ladereglers sind keine Netzspannung')
  const pads = [2, 38].flatMap((x, i) => [5, 10, 15].map((y, k) => `<pad name="${i * 3 + k + 1}" x="${x}" y="${y}" drill="1"/>`)).join(''), frame = '<wire x1="0" y1="0" x2="40" y2="0" width="0.1" layer="51"/><wire x1="40" y1="0" x2="40" y2="29" width="0.1" layer="51"/><wire x1="40" y1="29" x2="0" y2="29" width="0.1" layer="51"/><wire x1="0" y1="29" x2="0" y2="0" width="0.1" layer="51"/>'
  const t = load({ packs: `<package name="FEATHER">${pads}${frame}</package><package name="FRAME">${frame.replace(/x([12])="/g, 'x$1="1')}</package><package name="LOGO"><rectangle x1="5" y1="5" x2="7" y2="6" layer="21"/></package>`, elements: el('J1', 'FEATHER', 0, 0) + el('FRAME1', 'FRAME', 60, 60) + el('U$1', 'LOGO', -1, -1) })
  ok(part(t, 'J1').noBody === true && part(t, 'J1').excludeFromBom, 'Vorlage in Platinengröße ist kein Bauteil mit Körper')
  ok(!t.footprints.some(f => f.ref === 'FRAME1') && t.graphics.some(g => g.layer === 'F.Fab') && at(part(t, 'U$1').at, 5, -4.5), 'Zeichnungsrahmen neben der Platine ist kein Bauteil, ein Logo bekommt seine Mitte als Bezugspunkt')
  ok(part(t, 'U$1').localGraphics.every(g => g.shape.t === 'poly' && near(Math.max(...g.shape.pts.map(p => p.x)), 1)), '… und seine Zeichnung zieht im Bauteilsystem mit')
  const two = '<library name="lib" urn="urn:x:1"><packages><package name="R"><smd name="1" x="0" y="0" dx="9" dy="9" layer="1"/></package></packages></library>'
  const u = load({ libs: two, packs: '<package name="R"><smd name="1" x="0" y="0" dx="1" dy="1" layer="1"/></package>', elements: el('R1', 'R', 10, 10) + el('R2', 'R', 25, 10, 'R0', 'library_urn="urn:x:1"') })
  ok(near(pad(u, 'R2', '1').size.x, 9) && near(pad(u, 'R1', '1').size.x, 1), 'gleichnamige Bibliotheken unterscheidet die Kennung (urn)')
  const un = load({ plain: '<polygonshape width="0.1" layer="21"><vertex x="1" y="1"/><vertex x="3" y="1"/><vertex x="3" y="3"/></polygonshape><hologram layer="21" x="1" y="1"/>' })
  ok(un.graphics.some(g => g.layer === 'F.SilkS') && un.warnings.some(w => /1 × <hologram>/.test(w)), 'neue Vielecke zählen als Vieleck, unbekannte Zeichenelemente werden genannt')
}

// ---------- Fehlermeldungen ----------
console.log('Meldungen bei falschen Dateien')
{
  const bin = new Uint8Array(200); bin[0] = 0x10; bin[1] = 0x80
  ok(/vor Version 6/.test(fails(bin)) && /neu speichern/.test(fails(bin)), 'altes Binärformat: sagt, was zu tun ist')
  ok(/Schaltplan/.test(fails('<?xml version="1.0"?><!DOCTYPE eagle SYSTEM "eagle.dtd"><eagle version="7"><drawing><schematic/></drawing></eagle>', 'x.sch')), 'Schaltplan statt Platine')
  ok(/Bibliothek/.test(fails('<eagle version="7"><drawing><library/></drawing></eagle>', 'x.lbr')), 'Bibliothek statt Platine')
  ok(/unvollständig/.test(fails(xml({}).slice(0, -40))), 'abgeschnittene Datei')
  ok(/weder eine EAGLE- noch eine Fusion-Platine/.test(fails('irgendwas')) && /KiCad vor 2013/.test(fails('PCBNEW-BOARD Version 1 date')), 'fremde .brd-Dateien')
  ok(/nur Bauteilnamen und Netze/.test(fails('<eagle version="9.6.2"><drawing><board><elements><element name="U1" library="a" package="b" value="c"/></elements><signals><signal name="V"><contactref element="U1" pad="1"/></signal></signals></board></drawing></eagle>')), 'Netzliste ohne Bauformen und Lage')
  const miss = load({ elements: el('U9', 'FEHLT', 10, 10), signals: sig('A', '<wire x1="1" y1="1" x2="9" y2="1" width="0.3" layer="1"/>') })
  ok(miss.warnings.some(w => /fehlt die Bauform in der Datei: U9/.test(w)), 'fehlende Bauform wird genannt')
  ok(load({ packs: '<package name="R"><smd name="1" x="0" y="0" dx="1" dy="1" layer="1"/></package>', elements: el('R1', 'R', 10, 10, 'R0', 'locked="yes"') + el('R2', 'R', 20, 10) }).warnings.some(w => /^1 Bauteil ist in EAGLE gegen Verschieben gesperrt/.test(w)), 'gesperrte Bauteile werden genannt')
}

// ---------- echte Dateien ----------
for (const file of process.argv.slice(2)) if (existsSync(file)) {
  const b = importBoard(basename(file), new Uint8Array(readFileSync(file))), l = checkLayout(b, 0.03)
  console.log(`${basename(file)}: ${b.footprints.length} Bauteile, ${b.nets.length - 1} Netze, ${l.airwires.length} Luftlinien, ${l.clashes.filter(c => c.short).length} Kurzschlüsse`)
  ok(l.clashes.every(c => !c.short), 'keine Kurzschlüsse')
}
console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
