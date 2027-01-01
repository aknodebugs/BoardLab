// Fertigungspaket zurücklesen: Aus den geschriebenen Dateien allein muss sich zeigen, ob sie zur Platine passen – und was sich
// nicht prüfen lässt, darf nicht wie „in Ordnung" aussehen:  npx tsx tests/packageCheck.ts
import { exportGerbers, fabOptionsFor } from '../src/core/export/gerber'
import { jlcBomCsv, jlcCplCsv } from '../src/core/export/jlc'
import { fabFileInfo, roleOfInfo } from '../src/core/export/fabFiles'
import { readDrill, readGerber } from '../src/core/export/gerberRead'
import { checkForeignImage } from '../src/core/export/fabForeign'
import { layoutBox } from '../src/core/export/verify'
import { strToU8, zipSync } from 'fflate'
import { checkPackage, packageFiles, readCsv, type PackageFile } from '../src/core/export/packageCheck'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { stackNames } from '../src/core/edit/layers'
import type { Board, Footprint, Graphic, Pad, Track, Vec2, Via } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const P = (x: number, y: number): Vec2 => ({ x, y }), CU = stackNames(4)
const pad = (num: string, x: number, y: number, net: number, more: Partial<Pad> = {}): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(1, 1), layers: ['F.Cu', 'F.Mask', 'F.Paste'], net, ...more })
const pin = (num: string, x: number, y: number, net: number): Pad => pad(num, x, y, net, { type: 'thru', shape: 'circle', size: P(1.8, 1.8), drill: { d: 1 }, layers: [...CU, 'F.Mask', 'B.Mask'] })
const fp = (ref: string, value: string, at: Vec2, pads: Pad[], more: Partial<Footprint> = {}): Footprint => ({ ref, value, lib: 'T:R_0603', at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: { LCSC: 'C' + ref.slice(1) }, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...more })
const tr = (layer: string, a: Vec2, b: Vec2, net: number): Track => ({ layer, a, b, w: 0.2, net }), via = (x: number, y: number, net: number, more: Partial<Via> = {}): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net, ...more })
const bottom = (num: string, x: number, y: number, net: number) => pad(num, x, y, net, { layers: ['B.Cu', 'B.Mask', 'B.Paste'] })
// Netz A: R1.2 oben → Via → Innenlage 1 → Via → R3 unten; Netz B: R1.1 → J1.1; Netz C: Sackloch-Via oben → Innenlage 1 zu J1.2
const b: Board = {
  ...emptyBoard('Paket', 40, 30), copperLayers: CU, copperThickness: Object.fromEntries(CU.map(l => [l, 0.035])), nets: ['', 'A', 'B', 'C'],
  footprints: [fp('R1', '10k', P(10, 10), [pad('1', 9, 10, 2), pad('2', 11, 10, 1)]), fp('R2', '1k, 1 %', P(20, 20), [pad('1', 19, 20, 3), pad('2', 21, 20, 1)]),
    fp('R3', '10k', P(30, 10), [bottom('1', 29, 10, 1), bottom('2', 31, 10, 2)], { side: 'bottom', props: { LCSC: 'C1' } }), fp('J1', 'Klemme', P(5, 21.25), [pin('1', 5, 20, 2), pin('2', 5, 22.5, 3)], { tht: true, props: {} })],
  tracks: [tr('F.Cu', P(11, 10), P(14, 10), 1), tr('In1.Cu', P(14, 10), P(26, 10), 1), tr('B.Cu', P(26, 10), P(29, 10), 1), tr('In1.Cu', P(26, 10), P(26, 20), 1), tr('F.Cu', P(26, 20), P(21, 20), 1), tr('F.Cu', P(9, 10), P(5, 14), 2), tr('F.Cu', P(5, 14), P(5, 20), 2),
    tr('F.Cu', P(5, 20), P(8, 25), 2), tr('B.Cu', P(31, 10), P(31, 26), 2), tr('B.Cu', P(31, 26), P(8, 26), 2), tr('B.Cu', P(8, 26), P(5, 20), 2), tr('F.Cu', P(19, 20), P(16, 20), 3), tr('In1.Cu', P(16, 20), P(16, 22.5), 3), tr('In1.Cu', P(16, 22.5), P(5, 22.5), 3)],
  vias: [via(14, 10, 1), via(26, 10, 1), via(26, 20, 1), via(16, 20, 3, { span: ['F.Cu', 'In1.Cu'] })]
}
const opts = fabOptionsFor(b), pack = (x: Board): PackageFile[] => [...exportGerbers(x, fabOptionsFor(x)).map(({ name, content }) => ({ name, content })), { name: 'Paket_BOM_JLC.csv', content: '\uFEFF' + jlcBomCsv(x) }, { name: 'Paket_CPL_JLC.csv', content: '\uFEFF' + jlcCplCsv(x) }]
const files = pack(b), all = checkPackage(b, files, opts)
const of = (r: typeof all, area: RegExp) => r.find(x => area.test(x.area)), say = (x: (typeof all)[number] | undefined) => x ? `${x.area}: ${x.text}` : 'kein Eintrag'
/** Paket mit einer geänderten Datei prüfen */
const change = (name: RegExp, f: (s: string) => string) => { const n = files.map(x => name.test(x.name) ? { ...x, content: f(x.content) } : x); if (n.every((x, i) => x.content === files[i].content)) return []; return checkPackage(b, n, opts) }
const fails = (r: typeof all, area: RegExp, want: RegExp, text: string) => { const x = of(r, area); ok(!!x && x.state === 'fail' && want.test(x.text), `${text} – ${say(x)}`) }
const at = (x: number, y: number) => `X${Math.round(x * 1e6)}Y${Math.round(-y * 1e6)}`
const lines = (s: string, f: (l: string[]) => string[]) => f(s.split('\n')).join('\n')

console.log('Unverändertes Paket')
{
  ok(all.every(x => x.state === 'ok' || x.area === 'Drehung der Bauteile'), `${all.filter(x => x.state === 'ok').length} Punkte in Ordnung` + all.filter(x => x.state !== 'ok').map(x => `\n        ${x.state} ${say(x)}`).join(''))
  ok(of(all, /Drehung/)?.state === 'unknown' && /Vorschau/.test(of(all, /Drehung/)!.text), 'die Drehung in der Bestückungsliste gilt nie als geprüft')
  const n = of(all, /Verbindungen/)!; ok(n.state === 'ok' && n.count === 3 && /3 Netze mit 8 Pads über 6 Bohrungen/.test(n.text), say(n))
  // Namen sagen nichts aus: Die Dateien erkennt man an ihrem Inhalt
  const odd = checkPackage(b, files.map((f, i) => ({ ...f, name: `datei${i}.txt` })), opts); ok(odd.length === all.length && odd.every((x, i) => x.state === (/Jobdatei/.test(x.area) ? 'fail' : all[i].state)), 'umbenannte Dateien werden am Inhalt erkannt; nur die Jobdatei nennt noch die alten Namen')
}

console.log('Verbindungen aus den Dateien')
{
  // Strich der Innenlage von 14 | 10 nach 26 | 10 fehlt
  const cut = change(/\.G1$|\.GL2$|In1|\.G2$/i, s => lines(s, l => { const i = l.findIndex(x => x.startsWith(at(14, 10) + 'D02')); return i < 0 ? l : l.filter((_, k) => k !== i && k !== i + 1) }))
  fails(cut, /Verbindungen/, /nicht durchgehend verbunden: A \(2 Teile\)/, 'fehlende Bahn auf der Innenlage'); fails(cut, /innen 1/, /./, 'auch der Bildvergleich merkt es')
  const drill = files.find(f => /-?PTH\.drl$/i.test(f.name) && !/NPTH/i.test(f.name)) ?? files.find(f => /^M48/m.test(f.content) && /X14\.0+Y-10\.0+/.test(f.content))!
  const no = checkPackage(b, files.map(f => f === drill ? { ...f, content: lines(f.content, l => l.filter(x => !/^X14(\.0*)?Y-10(\.0*)?$/.test(x))) } : f), opts)
  fails(no, /Verbindungen/, /A \(2 Teile\)/, 'fehlende Bohrung trennt die Lagen'); fails(no, /durchkontaktiert/, /fehl/i, 'und fehlt in der Bohrdatei')
  // Strich zwischen R1.1 (Netz B) und R1.2 (Netz A)
  const top = files.find(f => /FileFunction,Copper,L1/.test(f.content))!, bridge = checkPackage(b, files.map(f => f === top ? { ...f, content: lines(f.content, l => { const i = l.findIndex(x => x.startsWith(at(11, 10) + 'D02')); return [...l.slice(0, i), at(9, 10) + 'D02*', at(11, 10) + 'D01*', ...l.slice(i)] }) } : f), opts)
  fails(bridge, /Verbindungen/, /Kurzschluss (A mit B|B mit A)/, 'zusätzlicher Strich zwischen zwei Pads')
  const gone = checkPackage(b, files.filter(f => f !== top), opts); ok(of(gone, /Verbindungen/)?.state === 'unknown' && of(gone, /Kupfer oben/)?.state === 'fail', 'fehlt eine Kupferlage, sind Verbindungen „nicht geprüft" und die Lage gilt als Fehler')
  // offene Verbindung schon im Layout: Das Paket passt zum Layout, die Platine funktioniert trotzdem nicht
  const open = { ...b, tracks: b.tracks.slice(1) }, o = checkPackage(open, pack(open), fabOptionsFor(open)); fails(o, /Verbindungen im Layout/, /schon im Layout.*A \(2 Teile\)/, 'im Layout nicht verlegt')
  ok(of(o, /^Verbindungen$/)?.state === 'ok' && !/kein Kurzschluss/.test(of(o, /^Verbindungen$/)!.text) && o.filter(x => x.state === 'fail').every(x => x.layout), 'die Dateien selbst sind in Ordnung; der Mangel ist als Mangel des Layouts gekennzeichnet')
  // Lötbrücke: Kupfer eines Bauteils zwischen seinen Pads ist Absicht und wird genannt
  const line: Graphic = { layer: 'F.Cu', shape: { t: 'line', a: P(19, 27), b: P(21, 27), w: 0.3 } }, jp = { ...b, nets: [...b.nets, 'D', 'E'], footprints: [...b.footprints, fp('JP1', '', P(20, 27), [pad('1', 19, 27, 4), pad('2', 21, 27, 5)], { graphics: [line], excludeFromBom: true, excludeFromPos: true })] }
  const j = of(checkPackage(jp, pack(jp), fabOptionsFor(jp)), /Verbindungen/); ok(j?.state === 'ok' && /D mit E/.test(j.text), 'geschlossene Lötbrücke: kein Fehler, aber genannt – ' + j?.text)
}

console.log('Stückliste und Bestückungsliste')
{
  fails(change(/BOM/, s => s.replace(/"?R1,R3"?/, 'R1')), /Stückliste/, /es fehlen R3/, 'Teil fehlt'); fails(change(/BOM/, s => s.replace(/R2/, '"R2,R9"')), /Stückliste/, /R9/, 'fremdes Teil')
  fails(change(/BOM/, s => s.replace('1k', '2k')), /Stückliste/, /R2: „2k, 1 %" statt „1k, 1 %"/, 'falscher Wert'); fails(change(/BOM/, s => s.replace(/,C2\b/, ',C99')), /Stückliste/, /Bestellnummer/, 'falsche Bestellnummer')
  ok(/Ohne LCSC-Nummer: J1/.test(of(all, /Stückliste/)!.text), 'Teile ohne Bestellnummer werden genannt')
  fails(change(/CPL/, s => s.replace(/10\.0000mm,-10\.0000mm/, '10.0000mm,10.0000mm')), /Bestückungsliste/, /R1 liegt laut Liste/, 'gespiegelte Koordinate'); fails(change(/CPL/, s => s.replace(/bottom/, 'top')), /Bestückungsliste/, /R3 auf der falschen Seite/, 'falsche Seite')
  fails(change(/CPL/, s => s.split('\n').filter(l => !/^R2/.test(l)).join('\n')), /Bestückungsliste/, /es fehlen R2/, 'Zeile fehlt')
  const semi = change(/CPL/, s => s.replace(/,/g, ';').replace('Mid X', 'Pos X').replace('Mid Y', 'Pos Y')); ok(of(semi, /Bestückungsliste/)?.state === 'ok', 'Trennzeichen ; und andere Spaltennamen: ' + say(of(semi, /Bestückungsliste/)))
  const blind = change(/CPL/, s => s.replace('Mid X', 'irgendwas')); ok(!blind.some(x => /Bestückungsliste/.test(x.area) && x.state === 'ok'), 'unbekannte Spalten: nicht geprüft statt in Ordnung')
  const twin = { ...b, footprints: [...b.footprints, { ...b.footprints[0], at: P(20, 5), pads: [pad('1', 19, 5, 0), pad('2', 21, 5, 0)] }] }; const w = checkPackage(twin, pack(twin), fabOptionsFor(twin)); fails(w, /Bestückungsliste.*Bezeichner/, /R1: schon auf der Platine mehrfach/, 'doppelter Bezeichner'); ok(w.filter(x => x.state === 'fail').every(x => x.layout), 'ein Mangel des Layouts, nicht der Dateien')
  const c = readCsv('\uFEFF"A ""x""";B\r\n"1;2\n3";4\r\n\r\n'); ok(c.head.join('|') === 'a "x"|b' && c.rows.length === 1 && c.rows[0].join('|') === '1;2\n3|4', 'Tabelle: Anführungszeichen, Zeilenumbruch im Feld, leere Zeilen')
}

console.log('Unvollständige und fremde Dateien')
{
  const few = checkPackage(b, files.filter(f => !/\.(ipc|gbrjob|csv)$/.test(f.name)), opts), un = few.filter(x => x.state === 'unknown').map(x => x.area).join()
  ok(!few.some(x => x.state === 'fail') && /Prüfnetzliste/.test(un) && /Jobdatei/.test(un) && /BOM/.test(un) && /CPL/.test(un), 'ohne Netzliste, Jobdatei und Listen: nicht geprüft, kein Fehler – ' + un)
  const extra = checkPackage(b, [...files, { name: 'liesmich.pdf', content: '%PDF-1.4 …' }], opts); ok(extra.some(x => x.state === 'unknown' && /liesmich\.pdf/.test(x.text)), 'fremde Datei wird genannt')
  const top = files.find(f => /FileFunction,Copper,L1/.test(f.content))!; ok(checkPackage(b, [...files, { ...top, name: 'kopie.gbr' }], opts).some(x => x.state === 'fail' && /zwei Dateien/.test(x.text)), 'zwei Dateien für dieselbe Lage')
  const none = checkPackage(b, [], opts); ok(!none.some(x => x.state === 'ok') && none.filter(x => x.state === 'fail').length >= 9, 'leeres Paket: nichts ist in Ordnung')
}

console.log('Langloch ohne Hülse im fremden Lötstopp')
{
  // Loch 3 × 1 mm im Pad 3,2 × 2 mm: Die Öffnung darf so groß sein wie das Pad, nicht rundum um den größeren Überstand
  const s = pad('', 20, 15, 0, { type: 'np_thru', shape: 'rect', size: P(3.2, 2), drill: { d: 3, w: 1 }, layers: ['F.Mask', 'B.Mask'] }), sb: Board = { ...emptyBoard('Schlitz', 40, 30), footprints: [fp('H1', '', P(20, 15), [s])] }
  const o = fabOptionsFor(sb), g = (w: number, h: number) => readGerber(`%FSLAX46Y46*%\n%MOMM*%\n%ADD10O,${w}X${h}*%\nD10*\nX20000000Y-15000000D03*\nM02*`), look = (w: number, h: number) => checkForeignImage(sb, 'Lötstopp oben', g(w, h), o, 0.05, layoutBox(sb))
  ok(look(3.2, 2).state === 'ok' && look(3, 1).state === 'ok', `Öffnung so groß wie das Pad oder wie das Loch: in Ordnung (${look(3.2, 2).detail})`)
  ok(look(3.2, 4).state === 'fail' && look(5.5, 2).state === 'fail', 'quer oder längs deutlich größer: gemeldet')
}

// ---------- Beschädigte Pakete ----------

// Platine mit allem, was schiefgehen kann: Langloch, Loch ohne Hülse, Kupferinsel, Druck auf beiden Seiten, Schrift
const L = (layer: string, x0: number, y0: number, x1: number, y1: number, w = 0.15): Graphic => ({ layer, shape: { t: 'line', a: P(x0, y0), b: P(x1, y1), w } })
const slot = pad('1', 35, 20, 1, { type: 'thru', shape: 'oval', size: P(2.4, 1.6), drill: { d: 1.4, w: 0.7 }, layers: [...CU, 'F.Mask', 'B.Mask'] }), hole = (x: number, y: number) => pad('', x, y, 0, { type: 'np_thru', shape: 'circle', size: P(3.2, 3.2), drill: { d: 3.2 }, layers: ['F.Mask', 'B.Mask'] })
const full: Board = {
  ...b, footprints: [...b.footprints.map(f => ({ ...f, graphics: f.side === 'top' ? [L('F.SilkS', f.at.x - 2, f.at.y - 1.2, f.at.x + 2, f.at.y - 1.2), L('F.SilkS', f.at.x - 2, f.at.y + 1.2, f.at.x + 2, f.at.y + 1.2)] : [L('B.SilkS', 27, 8.5, 33, 8.5), L('B.SilkS', 27, 11.5, 33, 11.5)] })),
    fp('J2', 'Stecker', P(35, 20), [slot], { tht: true, props: {} }), fp('H1', '', P(3, 3), [hole(3, 3)], { excludeFromBom: true, excludeFromPos: true }), fp('H2', '', P(37, 27), [hole(37, 27)], { excludeFromBom: true, excludeFromPos: true })],
  tracks: [...b.tracks, tr('F.Cu', P(26, 20), P(35, 20), 1)], graphics: [L('F.SilkS', 15, 3, 25, 3), L('B.SilkS', 12, 4, 20, 4)],
  zones: [{ layer: 'F.Cu', net: 0, polys: [[P(30, 24), P(33, 24), P(33, 27), P(30, 27)]], filled: true } as Board['zones'][number]]
}
const fo = fabOptionsFor(full), good = pack(full)
type Files = PackageFile[]
const kindOf = (f: PackageFile) => /FileFunction,([A-Za-z]+(?:,\w+){0,2})/.exec(f.content)?.[1] ?? (/^M48/.test(f.content) ? 'Drill' : /BOM/.test(f.name) ? 'BOM' : /CPL/.test(f.name) ? 'CPL' : f.name.split('.').pop()!)
/** Datei der Art k ändern (Text) bzw. weglassen (null) */
const edit = (l: Files, k: RegExp, f: ((s: string, all: Files) => string) | null): Files => { const hit = l.find(x => k.test(kindOf(x))); if (!hit) return l; return f ? l.map(x => x === hit ? { ...x, content: f(x.content, l) } : x) : l.filter(x => x !== hit) }
const text = (l: Files, k: RegExp) => l.find(x => k.test(kindOf(x)))!.content
/** Körper zweier Dateien tauschen, Kennzeichnung und Name bleiben: der Fehler „falsche Lage exportiert" */
const body = (s: string) => s.slice(s.search(/%FSLA/)), mark = (s: string) => s.slice(0, s.search(/%FSLA/))
const swap = (l: Files, a: RegExp, c: RegExp): Files => { const x = text(l, a), y = text(l, c); return edit(edit(l, a, s => mark(s) + body(y)), c, s => mark(s) + body(x)) }
const coords = (s: string, f: (x: number, y: number) => [number, number]) => s.replace(/^X(-?\d+)Y(-?\d+)(?=D)/gm, (_, x, y) => { const [p, q] = f(+x, +y); return `X${Math.round(p)}Y${Math.round(q)}` })
const drills = (s: string, f: (x: number, y: number) => [number, number]) => s.replace(/X(-?[\d.]+)Y(-?[\d.]+)/g, (_, x, y) => { const [p, q] = f(+x, +y); return `X${p.toFixed(3)}Y${q.toFixed(3)}` })
const without = (s: string, re: RegExp, n = 1) => { const l = s.split('\n'), i = l.findIndex(x => re.test(x)); return i < 0 ? s : [...l.slice(0, i), ...l.slice(i + n)].join('\n') }
const E6 = 1e6, ALL = /./
/** Schaden, Bereich, in dem er auffallen muss, und was dort stehen soll */
const damages: [string, (l: Files) => Files, RegExp, RegExp?][] = [
  ['Kupferlage innen fehlt', l => edit(l, /Copper,L2/, null), /Kupfer innen 1/, /fehlt im Paket/],
  ['Lötstopp unten fehlt', l => edit(l, /Soldermask,Bot/, null), /Lötstopp unten/, /fehlt/],
  ['Umriss fehlt', l => edit(l, /Profile/, null), /Platinenkontur/, /fehlt/],
  ['Bohrdatei fehlt', l => edit(l, /^Plated,1/, null), /Bohrungen/, /fehl/],
  ['Kupfer oben und unten vertauscht', l => swap(l, /Copper,L1/, /Copper,L4/), /Kupfer oben/, /gehört zu „Kupfer unten"/],
  ['Innenlagen vertauscht', l => swap(l, /Copper,L2/, /Copper,L3/), /Kupfer innen 1/],
  ['Lötstopp oben und unten vertauscht', l => swap(l, /Soldermask,Top/, /Soldermask,Bot/), /Lötstopp oben/],
  ['Kupfer unten gespiegelt', l => edit(l, /Copper,L4/, s => coords(s, (x, y) => [40 * E6 - x, y])), /Kupfer unten/, /spiegelverkehrt/],
  ['Kupferinsel fehlt', l => edit(l, /Copper,L1/, s => without(s, /^G36\*/, s.split('\n').slice(s.split('\n').findIndex(x => /^G36\*/.test(x))).findIndex(x => /^G37\*/.test(x)) + 1)), /Kupfer oben/, /9 mm²|fehl/],
  ['Leiterbahn fehlt', l => edit(l, /Copper,L1/, s => without(s, new RegExp('^' + at(11, 10).replace('-', '\\-') + 'D02'), 2)), /^Verbindungen$/, /A \(2 Teile\)/],
  ['zusätzlicher Strich zwischen zwei Netzen', l => edit(l, /Copper,L1/, s => s.replace('M02*', `D10*\n${at(9, 10)}D02*\n${at(11, 10)}D01*\nM02*`)), /^Verbindungen$/, /Kurzschluss/],
  ['ganze Lage um 0,2 mm verschoben', l => edit(l, /Copper,L1/, s => coords(s, (x, y) => [x + 0.2 * E6, y])), /Kupfer oben/, /weicht ab|fehlen/],
  ['ganze Lage um 3 mm verschoben', l => edit(l, /Copper,L4/, s => coords(s, (x, y) => [x + 3 * E6, y])), /Kupfer unten/, /verschoben/],
  ['Zoll statt Millimeter', l => edit(l, /Copper,L1/, s => s.replace('%MOMM*%', '%MOIN*%')), /Kupfer oben/, /25,4-mal zu groß/],
  ['Bohrdatei in Zoll', l => edit(l, /^Plated,1/, s => s.replace(/^METRIC$/m, 'INCH')), /Bohrungen/, /fehlen/],
  ['eine Bohrung fehlt', l => edit(l, /^Plated,1/, s => without(s, /^X14\.000Y-10\.000/)), /Bohrungen/, /fehlt/],
  ['eine Bohrung sitzt 0,3 mm daneben', l => edit(l, /^Plated,1/, s => s.replace('X14.000Y-10.000', 'X14.300Y-10.000')), /Bohrungen/, /falsch.*zu viel/],
  ['eine Bohrung zu viel', l => edit(l, /^Plated,1/, s => s.replace('X14.000Y-10.000', 'X14.000Y-10.000\nX22.000Y-5.000')), /Bohrungen/, /zu viel/],
  ['falscher Bohrdurchmesser', l => edit(l, /^Plated,1/, s => s.replace('C0.300', 'C0.500')), /Bohrungen/],
  ['Langloch nur an einem Ende gebohrt', l => edit(l, /^Plated,1/, s => { const m = /^G00(X\S+)\nM15\nG01\S+\nM16\nG05/m.exec(s)!; return s.replace(m[0], m[1]) }), /Bohrungen/, /J2|Bohrung/],
  ['Löcher mit und ohne Hülse vertauscht', l => { const p = text(l, /^Plated,1/), n = text(l, /^NonPlated/), h = (s: string) => s.slice(0, s.search(/^METRIC$/m)), t = (s: string) => s.slice(s.search(/^METRIC$/m)); return edit(edit(l, /^Plated,1/, () => h(p) + t(n)), /^NonPlated/, () => h(n) + t(p)) }, /Bohrungen/],
  ['Sackloch-Datei fehlt', l => edit(l, /^Plated,1,2/, null), /Bohrungen/, /fehl/],
  ['Öffnung im Lötstopp fehlt', l => edit(l, /Soldermask,Top/, s => without(s, new RegExp('^' + at(9, 10) + 'D03'))), /Lötstopp oben/, /fehl|keine Öffnung/],
  ['Öffnung im Lötstopp, wo keine hingehört', l => edit(l, /Soldermask,Top/, s => s.replace('M02*', `D10*\n${at(22, 12)}D03*\nM02*`)), /Lötstopp oben/],
  ['Paste fehlt auf einem Pad', l => edit(l, /Paste,Top/, s => without(s, new RegExp('^' + at(9, 10) + 'D03'))), /Lotpaste oben/],
  ['Bestückungsdruck auf der falschen Seite', l => swap(l, /Legend,Top/, /Legend,Bot/), /Bestückungsdruck oben/],
  ['Umriss offen', l => edit(l, /Profile/, s => without(s, /D01\*/)), /Platinenkontur/, /nicht geschlossen|weicht|ohne Anschluss/],
  ['Umriss um 0,5 mm zu groß', l => edit(l, /Profile/, s => coords(s, (x, y) => [x > 20 * E6 ? x + 0.5 * E6 : x, y])), /Platinenkontur/],
  ['Gerber-Datei abgeschnitten', l => edit(l, /Copper,L1/, s => s.slice(0, Math.floor(s.length * 0.7))), /Kupfer oben/, /abgeschnitten/],
  ['Bohrdatei abgeschnitten', l => edit(l, /^Plated,1/, s => s.slice(0, s.indexOf('X14.000Y-10.000') + 5)), /Bohrungen/],
  ['Datei leer', l => edit(l, /Copper,L4/, () => ''), /Kupfer unten/, /ist leer/],
  ['Teil fehlt in der Stückliste', l => edit(l, /BOM/, s => s.replace(/"?R1,R3"?/, 'R1')), /Stückliste/, /R3/], ['falscher Wert in der Stückliste', l => edit(l, /BOM/, s => s.replace('10k', '100k')), /Stückliste/, /statt „10k"/],
  ['Teil fehlt in der Bestückungsliste', l => edit(l, /CPL/, s => without(s, /^R2,/)), /Bestückungsliste/, /R2/], ['Teil 5 mm verschoben', l => edit(l, /CPL/, s => s.replace('20.0000mm,-20.0000mm', '25.0000mm,-20.0000mm')), /Bestückungsliste/, /R2/],
  ['Teil auf der falschen Seite', l => edit(l, /CPL/, s => s.replace('bottom', 'top')), /Bestückungsliste/, /R3 auf der falschen Seite/], ['Stückliste abgeschnitten', l => edit(l, /BOM/, s => s.slice(0, s.indexOf('R2') - 8)), /Stückliste/, /R2/]
]
/** nur im eigenen Paket zu merken: Andere Programme rechnen Drehungen anders, runden gröber und nennen Dateien selten zweifach */
const strict: typeof damages = [
  ['Teil 90° gedreht', l => edit(l, /CPL/, s => s.replace(/^(R1,.*mm,)0(,top)/m, '$190$2')), /Bestückungsliste/, /R1 ist auf 90° gedreht statt 0°/], ['Teil 0,3 mm verschoben', l => edit(l, /CPL/, s => s.replace('20.0000mm,-20.0000mm', '20.3000mm,-20.0000mm')), /Bestückungsliste/, /R2 liegt 0,30 mm neben/],
  ['Bauform in der Stückliste falsch', l => edit(l, /BOM/, s => s.replace('R_0603', 'R_0402')), /Stückliste/, /Bauform/], ['Pads im Durchmesser 0,02 mm zu klein', l => edit(l, /Copper,L4/, s => s.replace(/C,1\.800000/, 'C,1.780000')), /Kupfer unten/, /anders groß/], ['ein Via-Ring 0,03 mm verschoben', l => edit(l, /Copper,L1/, s => s.replace(at(26, 10) + 'D03', at(26.03, 10) + 'D03')), /Kupfer oben/, /0,030 mm/],
  ['Einheit fehlt', l => edit(l, /Copper,L1/, s => s.replace('%MOMM*%\n', '')), /Kupfer oben/, /./], ['Fräser für das Langloch nicht abgesenkt', l => edit(l, /^Plated,1/, s => s.replace('M15\n', '')), /Bohrungen/, /M15/],
  ['Netz in der Prüfnetzliste falsch', l => edit(l, /^ipc$/, s => s.replace(/^327A   /m, '327B   ')), /IPC/, /falsches Netz/], ['Prüfnetzliste abgeschnitten', l => edit(l, /^ipc$/, s => s.slice(0, -300)), /IPC/], ['Jobdatei kaputt', l => edit(l, /^gbrjob$/, s => s.slice(0, 200)), /Jobdatei/],
  ['Namen zweier Dateien vertauscht', l => { const a = l.find(x => /Copper,L1/.test(kindOf(x)))!, c = l.find(x => /Copper,L4/.test(kindOf(x)))!; return l.map(x => x === a ? { ...x, name: c.name } : x === c ? { ...x, name: a.name } : x) }, /Dateiname/, /Der Name steht für/]
]
const caught = (board: Board, l: Files, o: typeof fo, [what, f, area, want]: (typeof damages)[number], where: string) => {
  const n = f(l), changed = n.length !== l.length || n.some((x, i) => x.content !== l[i].content || x.name !== l[i].name), r = changed ? checkPackage(board, n, o) : []
  // „nicht geprüft“ ist nur dort recht, wo die Datei selbst nichts Eindeutiges sagt
  const hit = r.filter(x => (x.state === 'fail' || (/^(Einheit fehlt|Fräser)/.test(what) && x.state === 'unknown')) && (area.test(x.area) || (/Bohrungen/.test(area.source) && /Bohrungen/.test(x.area)))), fit = hit.find(x => !want || want.test(x.text)) ?? hit[0]
  ok(changed && !!fit && (!want || want.test(fit.text)), `${where}: ${what}${changed ? fit ? ` – ${say(fit)}` : ` – nicht bemerkt: ${r.filter(x => area.test(x.area)).map(say).join(' / ')}` : ' – Schaden nicht eingebaut'}`)
}

console.log('Beschädigte Pakete aus BoardLab')
{
  const c = checkPackage(full, good, fo); ok(c.every(x => x.state === 'ok' || x.area === 'Drehung der Bauteile'), 'unbeschädigt: kein Fehler' + c.filter(x => x.state !== 'ok').map(x => `\n        ${x.state} ${say(x)}`).join(''))
  for (const d of [...damages, ...strict]) caught(full, good, fo, d, 'eigenes Paket')
}

// ---------- Paket eines anderen Programms ----------

/** Dieselbe Platine, wie ein anderes Programm sie schreibt: Zoll, eigener Nullpunkt, übliche Endungen ohne Kennzeichnung, alle Bohrungen in einer Datei */
function foreign(l: Files, o: { dx: number; dy: number; attr?: boolean }): Files {
  const inch = (v: number) => Math.round(v / 25.4 * 1e5), files: Files = []
  for (const f of l) {
    if (/\.(ipc|gbrjob)$/.test(f.name)) continue
    if (/^M48/.test(f.content)) { files.push({ name: f.name.replace('Paket', 'Desktop').replace('.DRL', '.TXT'), content: drills(f.content.split('\n').filter(x => !/^;.*GenerationSoftware/.test(x) && (o.attr || !/^;/.test(x))).join('\n'), (x, y) => [x + o.dx, y + o.dy]) }); continue }
    if (/csv$/.test(f.name)) { files.push({ name: f.name.replace('Paket', 'Desktop'), content: /CPL/.test(f.name) ? f.content.replace(/,(-?[\d.]+)mm,(-?[\d.]+)mm,/g, (_, x, y) => `,${(+x + o.dx).toFixed(3)}mm,${(+y + o.dy).toFixed(3)}mm,`) : f.content.replace('Comment', 'Value') }); continue }
    const s = f.content.replace(/%TF\.(GenerationSoftware|CreationDate|SameCoordinates)[^%]*%\n/g, '').replace(/%TF[^%]*%\n/g, x => o.attr ? x : '').replace(/%FSLAX\d\dY\d\d\*%/, '%FSLAX25Y25*%').replace('%MOMM*%', '%MOIN*%').replace(/^%ADD(\d+)([CRO]),([\d.X]+)\*%$/gm, (_, n, c, v: string) => `%ADD${n}${c},${v.split('X').map(q => (+q / 25.4).toFixed(6)).join('X')}*%`)
    files.push({ name: f.name.replace('Paket', 'Desktop'), content: s.split('\n').map(x => x[0] === '%' ? x : x.replace(/([XYIJ])(-?\d+)/g, (_, a: string, v: string) => a + inch(+v / 1e6 + (a === 'X' ? o.dx : a === 'Y' ? o.dy : 0)))).join('\n') })
  }
  return files
}
console.log('Kupfer im Bohrloch ohne Hülse')
{
  // Ein Kreis im Loch wird weggebohrt; dasselbe Kupfer in der Ecke des umschließenden Quadrats bleibt stehen
  const h: Board = { ...b, footprints: [...b.footprints, fp('H1', 'Loch', P(35, 25), [pad('', 35, 25, 0, { type: 'np_thru', shape: 'circle', size: P(3, 3), drill: { d: 3 }, layers: ['F.Mask', 'B.Mask'] })])] }
  const g = exportGerbers(h, fabOptionsFor(h)).find(f => /Copper,L1/.test(f.content))!, check = (x: number, y: number, d: number) => { const s = g.content.replace(/(%ADD10)/, `%ADD99C,${d.toFixed(3)}*%\n$1`).replace(/M02\*/, `D99*\nX${Math.round(x * 1e6)}Y${Math.round(-y * 1e6)}D03*\nM02*`), box = layoutBox(h); return checkForeignImage(h, 'Kupfer oben', readGerber(s), fabOptionsFor(h), 0.05, box) }
  const mid = check(35, 25, 2), corner = check(35 + 1.25, 25 + 1.25, 0.35); ok(mid.state === 'ok', `Punkt mitten im Loch: ${mid.state}, ${mid.detail}`); ok(corner.state === 'fail' && /nur in der Datei/.test(corner.detail), `Punkt neben dem Lochrand: ${corner.state}, ${corner.detail}`)
}
console.log('Paket eines anderen Programms zur selben Platine')
{
  for (const [o, name] of [[{ dx: 0, dy: 0, attr: true }, 'gleicher Nullpunkt, gekennzeichnet'], [{ dx: 100, dy: 80, attr: true }, 'eigener Nullpunkt, gekennzeichnet'], [{ dx: 100, dy: 80 }, 'eigener Nullpunkt, nur Endungen']] as const) {
    const l = foreign(good, o), c = checkPackage(full, l, fo), from = of(c, /Herkunft/), un = c.filter(x => x.state === 'unknown').map(x => x.area)
    ok(!c.some(x => x.state === 'fail') && c.filter(x => x.state === 'ok').length >= 12, `${name}: kein Fehler, ${c.filter(x => x.state === 'ok').length} Punkte in Ordnung, offen: ${un.join(', ')}` + c.filter(x => x.state === 'fail').map(x => `\n        ${say(x)}`).join(''))
    ok(!!from && from.state === 'ok' && (o.dx ? /100,00 \/ 80,00 mm versetzt/ : /Gleicher Nullpunkt/).test(from.text), say(from)); ok(of(c, /^Verbindungen$/)?.state === 'ok', say(of(c, /^Verbindungen$/)))
  }
  const l = foreign(good, { dx: 0, dy: 0, attr: true })
  {
    // Bohrungen der Vias liegen ein zweites Mal als Auszug bei
    const pth = l.find(f => /^M48/.test(f.content) && !/NPTH/i.test(f.name))!, xy = pth.content.split('\n').filter(x => /^X/.test(x)), half = (f: (x: string, i: number) => string | null) => { let i = 0; return pth.content.split('\n').flatMap(x => /^X/.test(x) ? f(x, i++) ?? [] : [x]).join('\n') }
    const more = (content: string) => of(checkPackage(full, [...l, { name: pth.name.replace(/(\.\w+)$/, '_Via$1'), content }], fo), /^Bohrungen$/)
    const same = more(half((x, i) => i % 2 ? x : null)), other = more(half((x, i) => i ? null : x.replace(/X(-?[\d.]+)/, (_, v) => 'X' + (+v + 1.3).toFixed(3))))
    ok(xy.length > 2 && same?.state !== 'fail' && /Auszug derselben Bohrungen/.test(same?.text ?? ''), say(same)); ok(other?.state === 'fail', say(other))
    const torn = more(pth.content.slice(0, pth.content.indexOf(xy[1]) + xy[1].length + 1)); ok(torn?.state === 'fail' && /abgeschnitten/.test(torn.text), `abgeschnittene zweite Bohrdatei, deren Bohrungen alle schon in der ersten stehen: ${say(torn)}`)
  }
  for (const d of damages.filter(d => !/Zoll|Insel|Leiterbahn|zusätzlicher Strich|Öffnung|Paste|gespiegelt|verschoben$|zu groß/.test(d[0]))) caught(full, l, fo, d, 'fremdes Paket')
  // dieselben Schäden im eigenen Paket einbauen und danach umrechnen
  for (const d of damages.filter(d => /insel|Leiterbahn|zusätzlicher Strich|Öffnung|Paste|gespiegelt|verschoben$|zu groß/.test(d[0]) && !/Teil/.test(d[0]))) caught(full, good, fo, [d[0], x => foreign(d[1](x), { dx: 0, dy: 0, attr: true }), d[2], undefined], 'fremdes Paket')
  caught(full, l, fo, ['Maßstab falsch gekennzeichnet', x => edit(x, /Copper,L1/, s => s.replace('%MOIN*%', '%MOMM*%')), /Kupfer oben/, /25,4-mal zu klein/], 'fremdes Paket')
  const all = foreign(good, { dx: 100, dy: 80 }), one = (k: RegExp, f: (s: string) => string) => checkPackage(full, all.map(x => k.test(x.name) ? { ...x, content: f(x.content) } : x), fo)
  fails(one(/TXT$/, s => drills(s, (x, y) => [x - 1, y])), /Bohrungen/, /gegenüber dem Kupfer um -1,00 \/ 0,00 mm versetzt/, 'Bohrungen mit anderem Nullpunkt als das Kupfer')
  fails(one(/CPL/, s => s.replace(/(-?[\d.]+)mm,(-?[\d.]+)mm/g, (_, x, y) => `${(+x - 100).toFixed(3)}mm,${(+y - 80).toFixed(3)}mm`)), /Bestückungsliste/, /anderen Nullpunkt als die Gerber-Dateien/, 'Bestückungsliste mit anderem Nullpunkt')
  // Löcher in einer einzigen Datei ohne Angabe zur Hülse: Ort geprüft, Hülse ausdrücklich nicht
  const mix = [...all.filter(f => !/TXT$/.test(f.name)), { name: 'Desktop.TXT', content: ['M48', 'METRIC', ...all.filter(f => /TXT$/.test(f.name)).flatMap((f, i) => f.content.split('\n').filter(x => /^T\d+C/.test(x)).map(x => x.replace(/^T(\d+)/, (_, n) => `T${i}${n.padStart(2, '0')}`))), '%', 'G90', ...all.filter(f => /TXT$/.test(f.name)).flatMap((f, i) => f.content.slice(f.content.indexOf('\nG90')).split('\n').filter(x => x && !/^(G90|T0|M30)$/.test(x)).map(x => x.replace(/^T(\d+)$/, (_, n) => `T${i}${n.padStart(2, '0')}`))), 'M30', ''].join('\n') }], m = checkPackage(full, mix, fo)
  ok(of(m, /^Bohrungen$/)?.state === 'unknown' && /Hülse|Lage/.test(of(m, /^Bohrungen$/)!.text) && !m.some(x => x.state === 'fail'), 'alle Löcher in einer Datei – ' + say(of(m, /^Bohrungen$/)))
  // andere Schreibweise der Listen
  const kicad = [...all.filter(f => !/csv$/.test(f.name)), { name: 'teile.csv', content: '"Reference","Value","Datasheet","Footprint","Qty","DNP"\n"R1,R3","10K","~","R_0603","2",""\n"R2","1k,1%","~","R_0603","1",""\n"J1","Klemme","~","","1",""\n"J2","Stecker","~","","1",""\n"H1","MountingHole","~","","1",""\n"H2","MountingHole","~","","1","DNP"\n' }, { name: 'pos.csv', content: 'Ref,Val,Package,PosX,PosY,Rot,Side\n"R1","10k","R_0603",110.0,70.0,0.0,top\n"R2","1k","R_0603",120.0,60.0,0.0,top\n"R3","10k","R_0603",130.0,70.0,180.0,bottom\n"J1","","",105.0,58.75,0,top\n' }], k = checkPackage(full, kicad, fo)
  ok(/Stückliste/.test(say(of(k, /Stückliste/))) && of(k, /Stückliste/)!.state === 'ok' && /H1/.test(of(k, /Stückliste/)!.text), 'andere Spaltennamen, gröbere Schreibweise: ' + say(of(k, /Stückliste/))); ok(of(k, /Bestückungsliste/)!.state === 'ok' && /zusätzlich in der Liste: J1/.test(of(k, /Bestückungsliste/)!.text), say(of(k, /Bestückungsliste/)))
}

console.log('Dateien am Namen erkennen')
{
  const gerber = '%FSLAX46Y46*%\n%MOMM*%\nX0Y0D02*\nM02*\n', role = (n: string, t = gerber, cu = 4) => roleOfInfo(fabFileInfo(n, t), cu)
  const want: [string, string][] = [['Desktop.GBL', 'Kupfer unten'], ['Desktop-B_Cu.gbr', 'Kupfer unten'], ['board-In1_Cu.g2', 'Kupfer innen 1'], ['copper_inner_l3.gbr', 'Kupfer innen 2'], ['Gerber_InnerLayer1.G1', 'Kupfer innen 1'], ['Gerber_TopSolderMaskLayer.GTS', 'Lötstopp oben'], ['Laptop-Bottom_Silkscreen.gbr', 'Bestückungsdruck unten'], ['x.GM1', 'Platinenkontur']]
  for (const [n, r] of want) ok(role(n) === r, `${n}: ${role(n)}`)
  const xln = 'M48\nMETRIC\n;TYPE=PLATED\nT1C0.300\n;TYPE=NON_PLATED\nT2C3.200\n%\nT1\nX1.0Y1.0\nT2\nX2.0Y2.0\nX3.0Y3.0\nM30\n', h = readDrill(xln)
  ok(role('a-PTH.TXT', xln) === 'Bohrungen durchkontaktiert' && role('a-NPTH.TXT', xln) === 'Bohrungen nicht durchkontaktiert', 'Bohrdateien mit der Endung TXT: Hülse aus dem Namen'); ok(h.holes.map(x => x.plated).join() === 'true,false,false' && !h.unknown.length, 'Hülse je Werkzeug aus dem Kommentar')
  ok(readDrill(xln.replace('METRIC\n', '')).unknown.some(u => /Einheit/.test(u)), 'Bohrdatei ohne Einheit gilt nicht als gelesen')
}

console.log('Eigenes Paket: Form für Form')
{
  const one = (k: RegExp, f: (s: string) => string) => checkPackage(full, edit(good, k, f), fo)
  // ein Eckpunkt der Kupferinsel um 0,004 mm: im Bild nicht zu sehen
  fails(one(/Copper,L1/, s => s.replace(at(33, 27) + 'D01', at(32.996, 26.996) + 'D01')), /Kupfer oben/, /Im Bild gleich, aber eine Form/, 'Eckpunkt einer Fläche um 0,004 mm verändert')
  const old = one(/Copper,L1/, s => s.replace(at(33, 27) + 'D01', at(32.996, 26.996) + 'D01').replace(/(GenerationSoftware,BoardLab,BoardLab,)[^*]+/, '$10.0.1')); ok(of(old, /Kupfer oben/)?.state === 'ok', 'aus einer älteren Version: nur das Bild zählt')
  fails(one(/^gbrjob$/, s => s.replace(/("LayerNumber": 4,)/, '$1 "Finish": "HASL",')), /Jobdatei/, /anders als im Layout: GeneralSpecs\.Finish/, 'Jobdatei mit anderer Angabe')
  const alien = foreign(good, { dx: 0, dy: 0, attr: true }).find(x => /GTS$/.test(x.name))!, mixed = checkPackage(full, good.map(x => /GTS$/.test(x.name) ? { ...alien, name: x.name } : x), fo), from = of(mixed, /Herkunft/)
  ok(from?.state === 'unknown' && /Paket\.GTS kommt nicht aus BoardLab/.test(from.text), 'eine Datei aus einem anderen Programm: ' + say(from))
}

console.log('Paket als ZIP')
{
  const zip = zipSync({ 'fab/a.GTL': strToU8(text(good, /Copper,L1/)), 'fab/teile.csv': new Uint8Array([0xff, 0xfe, ...[...'Wert Ω'].flatMap(c => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]), '__MACOSX/x': strToU8('x') }), l = packageFiles(zip)
  ok(l.length === 2 && l[0].name === 'fab/a.GTL' && l[0].content === text(good, /Copper,L1/) && l[1].content === 'Wert Ω', 'Dateien aus dem ZIP, auch in UTF-16')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nFertigungspaket: alles in Ordnung')
process.exit(failed ? 1 : 0)
