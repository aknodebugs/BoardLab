// EasyEDA Pro, Platine im Einzelnen: Protokoll mit laufenden Nummern, Pads, Vias in der Bauform, Sperrbereiche, Texte,
// Bemaßung, Bilder, mehrere Platinen im Projekt.  Start: npx tsx tests/easyedaProBoard.ts
import { strToU8, zipSync } from 'fflate'
import { importBoard } from '../src/core/importBoard'
import { importEasyedaProText, libFootprintFromDoc, listProPcbs, parseDocs } from '../src/core/easyeda/importPro'
import { importEasyedaArchive, listEasyedaBoards } from '../src/core/easyeda/importStd'
import { textStrokes } from '../src/core/export/strokeFont'
import { cplParts, jlcCplCsv } from '../src/core/export/jlc'
import { drillPos, padOutline, pointInPoly, polyArea, rotate } from '../src/core/geom'
import type { Board, TextItem, Vec2 } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-3) => Math.abs(a - b) < e
const MIL = 0.0254
type D = Record<string, unknown>
const row = (type: string, id: string, d: D | null, ticket?: number) => JSON.stringify({ type, id, ...(ticket === undefined ? {} : { ticket }) }) + '||' + (d ? JSON.stringify(d) : '') + '|'
const doc = (docType: string, uuid: string, client = '') => JSON.stringify({ type: 'DOCHEAD' }) + '||' + JSON.stringify({ docType, uuid, client }) + '|'
const LAYERS: [number, string, boolean][] = [[1, 'TOP', true], [2, 'BOTTOM', true], [3, 'TOP_SILK', true], [4, 'BOT_SILK', true], [11, 'OUTLINE', true], [12, 'MULTI', true], [13, 'DOCUMENT', true], [15, 'SIGNAL', true], [16, 'PLANE', true]]
const layers = LAYERS.map(([id, layerType, use]) => row('LAYER', `["LAYER",${id}]`, { layerId: id, layerType, use }))
const outline = row('POLY', 'rand', { layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1000, 0, 0] })
/** Platine 2000 × 1000 mil, vier Lagen (Innenlage 2 ist eine Versorgungsebene) */
const board = (rows: string[], libs: string[] = []): Board => importEasyedaProText([...libs, doc('PCB', 'p'), ...layers, outline, ...rows].join('\n'), 'T')
const smd = (num: string, x: number, y: number, w: number, h: number, more: D = {}): D => ({ layerId: 1, num, centerX: x, centerY: y, padAngle: 0, hole: null, defaultPad: { padType: 'RECT', width: w, height: h, radius: 0 }, ...more })
const thru = (num: string, x: number, y: number, more: D = {}): D => ({ layerId: 12, num, centerX: x, centerY: y, padAngle: 0, hole: { holeType: 'ROUND', width: 40, height: 40 }, defaultPad: { padType: 'ELLIPSE', width: 70, height: 70 }, ...more })
const part = (id: string, ref: string, fp: string, x: number, y: number, angle = 0, layerId = 1) => [row('COMPONENT', id, { layerId, x, y, angle }), row('ATTR', id + 'f', { parentId: id, key: 'Footprint', value: fp }), row('ATTR', id + 'd', { parentId: id, key: 'Designator', value: ref })]
const area = (l: Vec2[]) => Math.abs(polyArea(l))

console.log('Protokoll')
{
  const docs = parseDocs([
    doc('PCB', 'a', 'bbbb'), row('VIA', 'v1', { centerX: 1 }, 10), row('VIA', 'v2', { centerX: 1 }, 5), row('VIA', 'v3', { centerX: 1 }, 7), row('VIA', 'v4', { centerX: 1 }, 3),
    // Zweiter Rechner: ältere Nummer verliert, höhere gewinnt, bei gleicher entscheidet das größere Kürzel; Löschen zählt mit
    doc('PCB', 'a', 'aaaa'), row('VIA', 'v1', { centerX: 2 }, 9), row('VIA', 'v2', { centerX: 2 }, 6), row('VIA', 'v3', { centerX: 2 }, 7), row('VIA', 'v4', null, 2),
    doc('PCB', 'a', 'cccc'), row('VIA', 'v3', { centerX: 3 }, 7), row('VIA', 'v2', null, 8),
    doc('PCB', 'weg'), row('VIA', 'x', { centerX: 1 }, 1), row('DELETE_DOC', 'DELETE_DOC', { isDelete: true }, 2)
  ].join('\n')), v = new Map(docs[0].objs.map(o => [o.id, o.d.centerX]))
  // Halb kopierte Datei: Die abgeschnittene Zeile fehlt, und das muss auffallen – auch aus einem Zip
  const text = [doc('PCB', 'p'), ...layers, outline, row('VIA', 'v1', { netName: 'A', centerX: 400, centerY: -200, holeDiameter: 12, viaDiameter: 24 }), row('VIA', 'v2', { netName: 'A', centerX: 500, centerY: -200, holeDiameter: 12, viaDiameter: 24 })].join('\n'), cut = text.slice(0, -30), hint = (b: Board) => b.warnings.some(w => /^1 Zeile\(n\) der Datei sind beschädigt/.test(w))
  const whole = importEasyedaProText(text, 'T'), half = importEasyedaProText(cut, 'T'), packed = importEasyedaArchive(zipSync({ 'x.epru': strToU8(cut) }), 'T'), noise = zipSync({ 'x.epru': strToU8(text) }); noise.fill(255, 60, 200)
  ok(whole.vias.length === 2 && !hint(whole) && half.vias.length === 1 && hint(half) && hint(packed), 'abgeschnittene Datei wird gemeldet')
  let said = ''; try { importEasyedaArchive(noise, 'T') } catch (e) { said = (e as Error).message }
  ok(/^Das Zip-Archiv ist beschädigt/.test(said), 'beschädigtes Archiv: verständliche Meldung')
  // Früher landete so ein Via still in der Ecke der Platine; jetzt fällt es weg und wird genannt
  const wild = importBoard('T.epru', strToU8(text.replace('"centerX":500', '"centerX":1e300')))
  ok(wild.vias.length === 1 && wild.vias.every(q => Math.abs(q.at.x) < 1e3) && wild.warnings.some(w => /^Unbrauchbare Maße.*1 Via\(s\)/.test(w)), 'unsinnig große Zahlen gelangen nicht in die Flächenrechnung')
  ok(docs.length === 1 && v.get('v1') === 1 && !v.has('v2') && v.get('v3') === 3 && v.get('v4') === 1, 'je Kennung gilt die höchste laufende Nummer, nicht die letzte Zeile; gelöschte Dokumente fehlen')
}

console.log('Pads')
{
  const fp = [doc('FOOTPRINT', 'fp'),
    row('PAD', 'e1', thru('1', 0, 0, { padOffsetX: 10, padOffsetY: 0, padAngle: 90 })), row('PAD', 'e2', thru('2', 200, 0, { plated: false })), row('PAD', 'e3', thru('3', 400, 0, { unusedInnerLayers: [15] })),
    row('PAD', 'e4', smd('4', 600, 0, 40, 20, { connectMode: 'DIRECT' })), row('PAD', 'e5', smd('5', 700, 0, 40, 20, { connectMode: 'NON_CONNECT' })), row('PAD', 'e6', smd('6', 800, 0, 40, 20, { connectMode: 'DIVERGENCE', spokeSpace: 8, spokeWidth: 12 })),
    row('PAD', 'e7', thru('7', 900, 0, { hole: { holeType: 'ROUND', width: 47, height: 39 } })), row('PAD', 'e8', smd('8', 1000, 0, 0, 0, { defaultPad: { padType: 'ELLIPSE', width: 60, height: 30 } })), row('PAD', 'e9', smd('9', 1100, 0, 40, 20, { specialPad: [{ startLayer: 2, endLayer: 2, pad: {} }] }))]
  const b = board([...part('c', 'X1', 'fp', 100, 500), row('PAD', 'm', { ...smd('M1', 1900, 900, 40, 40), padType: 'MARKER', defaultPad: { padType: 'ELLIPSE', width: 40, height: 40 } }), row('PAD', 't', { ...smd('', 1900, 800, 40, 40), padType: 'TEST' })], fp), p = (n: string) => b.footprints[0].pads.find(q => q.num === n)!
  // Kupfer bleibt an seiner Stelle, die Bohrung rückt im System des Pads (hier 90° gedreht: nach oben)
  const h = drillPos(p('1'))
  ok(near(p('1').at.x, 100 * MIL) && near(p('1').at.y, -500 * MIL) && near(h.x, p('1').at.x) && near(h.y, p('1').at.y - 10 * MIL), 'versetzte Bohrung: Kupfermitte aus der Datei, Bohrung daneben')
  ok(p('2').type === 'np_thru' && p('2').layers.join() === 'F.Mask,B.Mask' && p('3').layers.join() === 'F.Cu,In2.Cu,B.Cu,F.Mask,B.Mask' && p('3').bare?.join() === 'In1.Cu', 'nicht durchkontaktiert: kein Kupfer; ausgeblendeter Ring auf der Innenlage')
  ok(p('4').join?.how === 'solid' && p('5').join?.how === 'none' && p('6').join?.how === 'relief' && near(p('6').join!.gap!, 8 * MIL) && near(p('6').join!.width!, 12 * MIL) && !p('1').join, 'eigener Anschluss an Kupferflächen: voll, keiner, Stege')
  ok(near(p('7').drill!.d, 39 * MIL) && p('7').drill!.w === undefined && near(area(padOutline(p('8'))), Math.PI * 30 * 15 * MIL * MIL, 0.01), 'Rundloch mit zwei Maßen bleibt rund, Ellipse bleibt Ellipse')
  ok(b.warnings.some(w => /^1 Pad\(s\) haben in EasyEDA je Lage eine andere Form/.test(w)), 'Pads mit eigener Form je Lage werden genannt')
  ok(b.footprints.find(f => f.ref === 'M1')?.role === 'fiducial' && b.footprints.find(f => f.ref === 'PAD1')?.role === 'test' && !b.footprints[1].pads[0].layers.includes('F.Paste'), 'freie Passermarke und Prüfpunkt erkannt, ohne Lotpaste')
}

console.log('Bauform: Bezugspunkt, Wärmevias, Sperrbereich, Umrisslinie, Bestückungsart')
{
  const ic = [doc('FOOTPRINT', 'ic'), row('CANVAS', 'CANVAS', { originX: 1000, originY: -300 }), row('PAD', 'e1', smd('1', 900, -300, 40, 20)), row('PAD', 'e2', smd('2', 1100, -300, 40, 20)), row('PAD', 'e9', smd('9', 1000, -300, 100, 100)),
    row('VIA', 'v1', { centerX: 1020, centerY: -310, holeDiameter: 12, viaDiameter: 24 }), row('VIA', 'v2', { centerX: 1000, centerY: -200, holeDiameter: 12, viaDiameter: 24 }), row('REGION', 'r', { layerId: 1, prohibitType: ['TRACK', 'COPPER'], path: [['R', 1000, -300, 50, 50, 0, 0]] }), row('POLY', 'k', { layerId: 11, width: 10, path: [1000, -400, 'L', 1100, -400] })]
  const nets = (c: string) => [row('PAD_NET', `["PAD_NET","${c}","9","e9"]`, { padNet: 'GND' }), row('FOOTPRINT_NET', `["FOOTPRINT_NET","${c}","v2"]`, { net: 'SIG' })]
  const b = board([...part('a', 'U1', 'ic', 500, 500, 90), ...nets('a'), ...part('b', 'U2', 'ic', 1500, 500, 90, 2), ...nets('b')], ic), [u1, u2] = b.footprints
  const inv = b.footprints.every(f => f.pads.every(p => { const q = rotate(p.local, f.rot); return near(f.at.x + q.x, p.at.x) && near(f.at.y + q.y, p.at.y) }))
  ok(near(u1.pads[0].local.x, -100 * MIL) && near(u1.pads[0].local.y, 0) && inv, 'Bezugspunkt der Bauform (CANVAS) ist abgezogen, oben und unten')
  const vp = u1.pads.filter(p => p.type === 'thru'), up = u2.pads.filter(p => p.type === 'thru')
  ok(vp.length === 1 && vp[0].num === '9' && b.nets[vp[0].net] === 'GND' && near(vp[0].drill!.d, 12 * MIL) && near(up[0].local.y, -vp[0].local.y) && near(up[0].local.x, vp[0].local.x), 'Wärmevia im Kühlpad: Pad mit gleicher Nummer und gleichem Netz, unten gespiegelt')
  ok(b.vias.length === 2 && b.vias.every(v => b.nets[v.net] === 'SIG') && !u1.tht, 'Via neben den Pads kommt auf die Platine, mit seinem Netz')
  ok(b.pourCutouts!.length === 2 && b.pourCutouts!.map(c => `${c.layer} ${c.bans} ${c.part}`).join('|') === 'F.Cu track,pour U1|B.Cu track,pour U2', 'Sperrbereich der Bauform gehört zum Bauteil und wechselt mit ihm die Seite')
  // USB-Buchse: SMD-Pads und zwei Laschen – wird maschinell bestückt
  const usb = [doc('FOOTPRINT', 'usb'), ...[1, 2, 3, 4].map(n => row('PAD', 'e' + n, smd(String(n), n * 40, 0, 20, 40))), row('PAD', 'e5', thru('S', 0, 100)), row('PAD', 'e6', thru('', 200, 100, { plated: false }))], hdr = [doc('FOOTPRINT', 'hdr'), row('PAD', 'e1', thru('1', 0, 0)), row('PAD', 'e2', thru('2', 100, 0))]
  const m = board([...part('a', 'J1', 'usb', 500, 500), ...part('b', 'J2', 'hdr', 1000, 500)], [...usb, ...hdr])
  ok(!m.footprints[0].tht && m.footprints[1].tht && cplParts(m).map(f => f.ref).join() === 'J1', 'Buchse mit SMD-Pads und Laschen steht in der Bestückungsliste, Stiftleiste nicht')
  // Alte Bauform ohne gesetzten Ursprung: Pads und Zeichnung liegen 400 mm neben dem Bezugspunkt, auf der Platine stimmt die Lage trotzdem
  const alt = [doc('FOOTPRINT', 'alt'), row('PAD', 'e1', smd('1', 16000, 500, 40, 40)), row('PAD', 'e2', smd('2', 16100, 500, 40, 40)), row('POLY', 's', { layerId: 3, width: 6, path: [15960, 540, 'L', 16140, 540] })]
  const w = board([...part('a', 'C1', 'alt', 1500, -16550, 90), ...part('b', 'C2', 'alt', 1000, -16550, 90, 2), ...part('c', 'J1', 'usb', 500, -500)], [...alt, ...usb]), at = (f: number, n: number) => w.footprints[f].pads[n].at
  ok(near(at(0, 0).x, 1000 * MIL) && near(at(0, 0).y, 550 * MIL) && near(at(0, 1).y, 450 * MIL) && near(at(1, 0).x, 1500 * MIL) && near(at(1, 0).y, 550 * MIL), 'Pads liegen dort, wo die Datei sie hat')
  ok(near(w.footprints[0].at.x, 1000 * MIL) && near(w.footprints[0].at.y, 500 * MIL) && near(w.footprints[1].at.x, 1500 * MIL) && near(w.footprints[2].at.x, 500 * MIL) && w.footprints.every(f => f.pads.every(p => { const q = rotate(p.local, f.rot); return near(f.at.x + q.x, p.at.x) && near(f.at.y + q.y, p.at.y) })), 'der ferne Bezugspunkt rückt in die Mitte der Pads, oben und unten; andere bleiben')
  ok(/^"?C1"?,.*25\.4000mm"?,"?-12\.7000mm/m.test(jlcCplCsv(w)) && w.warnings.some(x => /^Bei 2 Bauteil\(en\) liegt der Bezugspunkt .*: C1, C2$/.test(x)), 'Bestückungsliste nennt die Mitte des Teils, der Hinweis die Bauteile')
  const l = libFootprintFromDoc(parseDocs(alt.join('\n'))[0], 'EasyEDA:alt')
  ok(near(l.at.x, 0) && near(l.pads[0].at.x, -50 * MIL) && near(l.pads[1].local.x, 50 * MIL) && near(l.pads[0].at.y, 0), 'aus dem Schaltplan auf die Platine: Das Teil liegt am Mauszeiger, nicht 400 mm daneben')
}
{
  // Steckkante: Den unteren Rand zeichnet die Bauform, die Platine nur die übrigen drei Seiten
  const libs = [doc('FOOTPRINT', 'edge'), row('PAD', 'e1', smd('1', 0, 40, 20, 60)), row('POLY', 'k', { layerId: 11, width: 6, path: [-500, 0, 'L', 500, 0] })]
  const b = importEasyedaProText([...libs, doc('PCB', 'p'), ...layers, row('POLY', 'u', { layerId: 11, width: 6, path: [0, 0, 'L', 0, 800, 1000, 800, 1000, 0] }), ...part('c', 'P1', 'edge', 500, 0)].join('\n'), 'T')
  ok(b.outline.length === 1 && near(area(b.outline[0]), 1000 * 800 * MIL * MIL, 0.01) && !b.warnings.some(w => /Platinenumriss/.test(w)), 'offene Umrisslinie einer Bauform schließt die Kontur')
}

{
  // Umriss als eigener Datensatz; Versorgungsebene, der kein Netz zugewiesen ist
  const b = importEasyedaProText([doc('PCB', 'p'), ...layers, row('BOARD', 'BOARD', { path: [['R', 0, 0, 800, 500, 0, 0]] }), row('VIA', 'v', { netName: 'A', centerX: 400, centerY: -200, holeDiameter: 12, viaDiameter: 24 }), row('LAYER_FILL', '["LAYER_FILL",16]', { fill: [{ id: 'f', netName: '', path: [['R', 20, -20, 700, 400, 0, 0]] }] })].join('\n'), 'T')
  ok(b.outline.length === 1 && near(area(b.outline[0]), 800 * 500 * MIL * MIL, 0.01) && b.warnings.some(w => /^Innenlage 2: Der Versorgungsebene ist in EasyEDA kein Netz zugewiesen/.test(w)), 'Umriss aus dem BOARD-Datensatz; Versorgungsebene ohne Netz wird genannt')
}

console.log('Vias, Sperrbereiche, Teardrops, Flächen')
{
  const reg = (id: string, prohibitType: unknown[], layerId = 12, more: D = {}) => row('REGION', id, { layerId, width: 1, prohibitType, path: [['R', 100, 900, 200, 200, 0, 0], ['R', 500, 900, 200, 200, 0, 0]], ...more })
  const b = board([row('RULE', '["RULE","BLIND","blindVia"]', { ruleState: 'DEFAULT', ruleContext: { blinds: { content: [{ name: 'oben', startLayer: 1, endLayer: 15 }] } } }),
    row('VIA', 'v1', { netName: 'A', centerX: 100, centerY: 100, holeDiameter: 8, viaDiameter: 16, viaType: 'BLIND', ruleName: 'oben' }), row('VIA', 'v2', { netName: 'A', centerX: 200, centerY: 100, holeDiameter: 8, viaDiameter: 16, viaType: 'BLIND', ruleName: 'unbekannt' }), row('VIA', 'v3', { netName: 'A', centerX: 300, centerY: 100, holeDiameter: 8, viaDiameter: 16, viaType: 'NORMAL', unusedInnerLayers: [15, 16], topSolderExpansion: 2 }),
    reg('r1', ['COMPONENT']), reg('r2', ['VIA', 'TRACK']), reg('r3', [7]), reg('r4', ['COPPER', 'PLANE']), reg('r5', []), reg('r6', ['COPPER'], 12, { regionType: 'CONSTRAINT' }), reg('r7', ['FILL']), reg('r8', [2, 5], 1),
    row('TEARDROP', 't1', { netName: 'A', layerId: 1, path: [0, 0, 'L', 100, 0, 100, 50, 0, 0] }),
    row('POUR', 'g', { netName: 'A', layerId: 1, width: 1, order: 1, path: [['R', 50, 500, 100, 100, 0, 0], ['R', 500, 500, 100, 100, 0, 0]], pourType: { pourType: 'GRID_LINE', strokeWidth: 10 }, keepIsland: true }),
    row('RULE', '["RULE","PLANE","e"]', { ruleState: 'DEFAULT', ruleContext: { mulPad: { content: [{ layerId: 1, connType: 'DIRECT' }] } } }), row('LINE', 'trenn', { netName: '', layerId: 16, startX: 1000, startY: 0, endX: 1000, endY: -1000, width: 10 }),
    row('LAYER_FILL', '["LAYER_FILL",16]', { fill: [{ id: 'f', netName: 'GND', path: [[20, -20, 'L', 980, -20, 980, -980, 110, -980, 'ARC', -900, 20, -890, 'L', 20, -20]] }] }), row('VIA', 'v4', { netName: 'A', centerX: 300, centerY: -300, holeDiameter: 12, viaDiameter: 24, viaType: 'NORMAL' })])
  ok(b.vias.length === 4 && b.vias[0].span?.join() === 'F.Cu,In1.Cu' && !b.vias[1].span && b.vias[2].bare?.join() === 'In1.Cu,In2.Cu' && b.vias[2].tentTop === false && b.vias[2].tentBottom === undefined && b.warnings.some(w => /^1 Via\(s\) sind in EasyEDA als Sack- oder verdeckte/.test(w)), 'Sackloch mit lesbaren Lagen übernommen, sonst genannt; Ringe auf Innenlagen, Öffnung im Lötstopp')
  const cut = b.pourCutouts!.map(c => `${c.layer}:${c.bans}`)
  ok(cut.join(' ') === '*:part *:track,via F.Cu:pour In1.Cu:pour B.Cu:pour *:pour F.Cu:track,part', `Verbote nach Namen und nach alten Nummern, Ebene und Fläche getrennt (${cut.join(' ')})`)
  ok(b.pourCutouts!.every(c => near(area(c.poly), 200 * 200 * MIL * MIL)) && b.warnings.some(w => /Constraint Region/.test(w)) && b.warnings.some(w => /^1 × Sperrbereich ohne lesbares Verbot/.test(w)), 'nur der erste Teilpfad zählt; ohne angekreuztes Verbot wirkungslos, Regelbereiche werden genannt')
  ok(b.warnings.some(w => /^5 Sperrbereich\(e\) mit mehreren Umrissen/.test(w)), `weitere Umrisse eines Sperrbereichs werden genannt ${b.warnings.filter(w => /mehreren Umrissen/.test(w)).join(' | ')}`)
  const ebene = b.zones.find(z => z.layer === 'In2.Cu')!, frei = ebene.polys.reduce((n, q, i) => n + area(q) - (ebene.holes?.[i] ?? []).reduce((m, h) => m + area(h), 0), 0) / MIL ** 2
  ok(b.zones.some(z => z.tear && z.layer === 'F.Cu' && b.nets[z.net] === 'A') && !b.tracks.length && !b.warnings.some(w => /Teardrop|Versorgungsebene/.test(w)), 'Teardrops übernommen; Trennlinien einer Versorgungsebene sind kein Kupfer')
  // Gebiet 960 × 960 mil mit einer runden Ecke (Winkel in Zehntelgrad) und dem Abstand um das fremde Via v4: 24 mil und ringsum 0,2 mm
  ok(b.nets[ebene.net] === 'GND' && b.pours!.some(q => q.layer === 'In2.Cu' && q.connect === 'solid' && !q.removeIslands) && near(960 * 960 - frei, 90 * 90 * (1 - Math.PI / 4) + Math.PI * (12 + 0.2 / MIL) ** 2, 30), `Versorgungsebene wird mit Abständen um fremde Vias gegossen (${Math.round(960 * 960 - frei)} Quadrat-mil frei)`)
  ok(b.pours!.length === 2 && b.warnings.some(w => /Gitter oder Schraffur/.test(w)), 'Kupferfläche als Gitter wird genannt')
}

console.log('Umrisslinie einer Bauform, Abstand an Pads')
{
  const modul = (inside: boolean) => [doc('FOOTPRINT', 'mod'), row('PAD', 'm1', thru('1', inside ? 100 : 400, 100)), row('POLY', 'r', { layerId: 11, width: 10, path: [0, 0, 'L', 300, 0, 300, 200, 0, 200, 0, 0] })]
  const a = board(part('m', 'MOD1', 'mod', 500, -600), modul(true)), b = board(part('m', 'MOD1', 'mod', 500, -600), modul(false))
  ok(a.outline.length === 1 && a.footprints[0].graphics.some(g => g.layer === 'Cmts.User') && a.footprints[0].localGraphics.some(g => g.layer === 'Cmts.User') && a.warnings.some(w => /^Umrisslinie rund um die eigenen Pads bei MOD1/.test(w)), 'Linie um die eigenen Pads ist kein Ausschnitt, der Hinweis nennt das Bauteil')
  ok(b.outline.length === 2 && !b.warnings.some(w => /Umrisslinie rund/.test(w)), 'ohne Pads darin bleibt sie ein Ausschnitt')
  // Bahn–Bahn 4 mil, am Pad 6 mil, Pad–Via 5 mil, Kupferfläche 10 mil
  const tab = (pad: number) => Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, (_, k) => i === 0 ? 4 : i < 5 ? pad : i < 7 ? 5 : 10)), regel = (pad: number) => row('RULE', '["RULE","SAFE","s"]', { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: tab(pad) }] } })
  const c = board([regel(6), row('PAD', 'p1', { ...smd('1', 300, -300, 40, 40), netName: 'A' })]), d = board([regel(4), row('PAD', 'p1', { ...smd('1', 300, -300, 40, 40), netName: 'A' })])
  ok(near(c.rules!.clearance / MIL, 4, 0.01) && near((c.footprints[0].pads[0].clearance ?? 0) / MIL, 5, 0.01) && d.footprints[0].pads[0].clearance === undefined, 'größerer Abstand an Pads kommt mit, sonst bleibt das Pad ohne eigene Angabe')
}

console.log('Versorgungsebene, die in EasyEDA schon aufgebaut ist')
{
  // Fertiges Kupfer: Gebiet mit einem Loch um das fremde Via und einem Ring um das eigene, vier Stege (10 mil breit, runde Enden) als eigene Stücke
  const ring = (x: number, y: number, r: number) => [x - r, y, 'ARC', 1800, x + r, y, 'ARC', 1800, x - r, y]
  const cap = (x0: number, y0: number, x1: number, y1: number) => { const l = Math.hypot(x1 - x0, y1 - y0), n = { x: -(y1 - y0) / l * 5, y: (x1 - x0) / l * 5 }; return [x0 + n.x, y0 + n.y, 'L', x1 + n.x, y1 + n.y, 'ARC', -1800, x1 - n.x, y1 - n.y, 'L', x0 - n.x, y0 - n.y, 'ARC', -1800, x0 + n.x, y0 + n.y] }
  const via = (id: string, n: string, x: number, y: number) => row('VIA', id, { netName: n, centerX: x, centerY: y, holeDiameter: 12, viaDiameter: 24, viaType: 'NORMAL' })
  const stege = [[0, 1], [1, 0], [0, -1], [-1, 0]].map(([a, b], i) => ({ id: 's' + i, netName: 'GND', path: [cap(600, -500, 600 + 27 * a, -500 + 27 * b)] }))
  const run = (viaX: number) => board([via('a', 'A', viaX, -300), via('g', 'GND', 600, -500), row('LAYER_FILL', '["LAYER_FILL",16]', { fill: [{ id: 'f', netName: 'GND', path: [[20, -20, 'L', 1180, -20, 1180, -980, 20, -980, 20, -20], ring(300, -300, 30), ring(600, -500, 22)] }, ...stege] })])
  const cu = (b: ReturnType<typeof run>) => b.zones.filter(z => z.layer === 'In2.Cu').reduce((n, z) => n + z.polys.reduce((m, q, i) => m + area(q) - (z.holes?.[i] ?? []).reduce((k, h) => k + area(h), 0), 0), 0) / MIL ** 2
  const at = (b: ReturnType<typeof run>, x: number, y: number) => b.zones.some(z => z.layer === 'In2.Cu' && z.polys.some((q, i) => pointInPoly(x * MIL, y * MIL, q) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x * MIL, y * MIL, h))))
  const b = run(300), ps = b.pours!.filter(q => q.layer === 'In2.Cu')
  // 1160 × 960, davon ab das Loch (r 30) und der Ring (r 22), dazu das Kreuz der Stege: zwei Balken 10 × 44, das Quadrat in der Mitte zählt einmal
  const soll = 1160 * 960 - Math.PI * 30 ** 2 - Math.PI * 22 ** 2 + 2 * 10 * 44 - 100
  ok(ps.length === 1 && b.zones.filter(z => z.layer === 'In2.Cu').length === 1 && !b.warnings.some(w => /nicht gefüllt/.test(w)), `eine Fläche, die Stege sind keine eigenen (${ps.length})`)
  ok(near(cu(b), soll, 40) && !at(b, 325, 300) && at(b, 615, 500) && !at(b, 613, 513), `das Kupfer der Datei gilt unverändert (${Math.round(cu(b))} statt ${Math.round(soll)} Quadrat-mil)`)
  ok(near(area(ps[0].outline) / MIL ** 2, 1160 * 960, 1), 'der Umriss der Fläche hat keine Löcher, die beim nächsten Füllen stehen blieben')
  // Via danach verschoben, Ebene nicht neu aufgebaut: neu gießen, das alte Loch schließt sich
  const alt = run(450)
  ok(alt.pours!.filter(q => q.layer === 'In2.Cu').length === 1 && at(alt, 300, 300) && !at(alt, 463, 300) && alt.warnings.some(w => /nicht gefüllt/.test(w)), 'veraltetes Kupfer (fremdes Via mittendrin) wird neu gegossen')
  // Bogen von 30° steht dort als 300: Er darf kein fast voller Kreis werden
  const c = Math.cos(Math.PI / 6) * 100, s = Math.sin(Math.PI / 6) * 100, k = board([row('LAYER_FILL', '["LAYER_FILL",16]', { fill: [{ id: 'f', netName: 'GND', path: [[500, -500, 'L', 600, -500, 'ARC', 300, 500 + c, -500 + s, 'L', 500, -500]] }] })])
  ok(near(area(k.pours![0].outline) / MIL ** 2, Math.PI * 100 ** 2 / 12, 5), `kleine Bögen der Ebene stehen ebenfalls in Zehntelgrad (${Math.round(area(k.pours![0].outline) / MIL ** 2)})`)
}

console.log('Gegossene Füllung mit Insel im Loch')
{
  // Rand 10–190, Loch 50–150, darin eine Insel 80–120 mit eigenem Loch r 5 (Zahlen in 10 mil)
  const q = (a: number, b: number) => [a, -a / 2, 'L', b, -a / 2, b, -b / 2, a, -b / 2, a, -a / 2]
  // Via mit genau 10 mil Luft: So erkennt der Import, dass die Füllung schon bis zum Rand gezeichnet ist, und übernimmt sie unverändert
  const safe = row('RULE', '["RULE","SAFE","s"]', { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, () => 10)) }] } })
  const run = (rings: unknown[]) => board([safe, row('VIA', 'v', { netName: 'A', centerX: 300, centerY: -500, holeDiameter: 12, viaDiameter: 24 }), row('POUR', 'g', { netName: 'GND', layerId: 1, width: 1, order: 1, path: [['R', 100, -50, 1800, 900, 0, 0]], pourType: { pourType: 'SOLID', fineness: 0 }, keepIsland: true }), row('POURED', '["POURED","g"]', { pourFill: [{ strokeWidth: 0, fill: true, path: rings }] })])
  const on = (b: Board, x: number, y: number) => b.zones.some(z => z.layer === 'F.Cu' && z.polys.some((p, i) => pointInPoly(x * MIL, y * MIL, p) && !(z.holes?.[i] ?? []).some(h => pointInPoly(x * MIL, y * MIL, h))))
  const b = run([q(10, 190), ['CIRCLE', 30, -50, 2.2], q(50, 150), q(80, 120), ['CIRCLE', 100, -50, 5]])
  ok(on(b, 200, 500) && !on(b, 650, 500) && on(b, 850, 500) && !on(b, 1000, 500) && on(b, 1180, 500), 'Umriss, Loch, Insel und Loch in der Insel bleiben, was sie sind')

  const two = board([row('POUR', 'g', { netName: 'GND', layerId: 1, width: 1, order: 1, path: [['R', 100, -100, 300, 300, 0, 0], ['R', 900, -100, 300, 300, 0, 0]] })])
  ok(two.pours!.length === 1 && two.warnings.some(w => /^1 Kupferfläche\(n\) mit mehreren Umrissen/.test(w)), 'Kupferfläche mit zwei Umrissen: Hinweis statt stillem Verlust')
}

console.log('Regeln je Netz, Einheit, Paste')
{
  const rule = (kind: string, name: string, ruleContext: D, dflt = false) => row('RULE', JSON.stringify(['RULE', kind, name]), { ruleState: dflt ? 'DEFAULT' : 'NORMAL', ruleContext }), sel = (kind: string, name: string, ruleKeyValue: D, ruleOrder = 4) => row('RULE_SELECTOR', JSON.stringify(['RULE_SELECTOR', [kind, name]]), { ruleOrder, ruleKeyValue })
  const net = (name: string, more: D = {}) => row('NET', JSON.stringify(['NET', name]), more), via = { minRadius: 10, defRadius: 12, minInner: 5, defInner: 6 }
  const b = board([rule('RADIUS', 'v', via, true), rule('RADIUS', 'Last', { minRadius: 12, defRadius: 20, minInner: 6, defInner: 10 }), net('VCC'), sel('NET', 'VCC', { RADIUS: 'Last' })]), k = b.rules!.classes.find(c => c.nets.includes('VCC'))!
  ok(near(k.viaDia! / MIL, 24, 0.01) && near(k.viaDrill! / MIL, 12, 0.01) && near(k.viaStd!.d / MIL, 40, 0.01) && near(k.viaStd!.drill / MIL, 20, 0.01), 'Netzklasse: geprüft wird das kleinste Via, verlegt das übliche')
  // Vorrang: kleinere ruleOrder zuerst, bei gleicher Zahl das Netz vor dem Paar
  const track = (w: number) => ({ track: { content: [{ layerId: 1, stroMin: w, stroDef: w }] } }), order = (a: number, z: number) => { const x = board([rule('TRACK', 't', track(6), true), rule('TRACK', 'N', track(10)), rule('TRACK', 'P', track(20)), net('A', { differentialName: 'D' }), net('B', { differentialName: 'D' }), sel('NET', 'A', { TRACK: 'N' }, a), sel('DIFF_PAIR', 'D', { TRACK: 'P' }, z)]); return Math.round(x.rules!.classes.find(c => c.nets.includes('A'))!.trackWidth! / MIL) }
  ok(order(4, 4) === 10 && order(4, 3) === 20 && order(3, 4) === 10, 'Vorrang der Regeln nach ruleOrder')
  const zone = board([rule('TRACK', 't', track(6), true), rule('TRACK', 'eng', track(4)), sel('REGION', 'r1', { TRACK: 'eng' }, 2)])
  ok(zone.warnings.some(w => /^1 Regel\(n\).*Gebiet r1/.test(w)), 'Regel für ein Gebiet: nicht übernommen, mit Hinweis')
  // Abstandstabelle eines Netzes: Bahn 4, Pad 9 mil
  const tab = (t: number, p: number) => ({ safeSpacing: [{ layerId: 1, content: Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, () => i === 0 ? t : p)) }] })
  const gap = board([rule('SAFE', 's', tab(4, 4), true), rule('SAFE', 'HV', tab(8, 20)), net('HV'), sel('NET', 'HV', { SAFE: 'HV' }), row('PAD', 'p1', { ...smd('1', 300, -300, 40, 40), netName: 'HV' }), row('PAD', 'p2', { ...smd('2', 600, -300, 40, 40), netName: 'B' })]), cl = (i: number) => gap.footprints[i].pads[0].clearance
  ok(near((cl(0) ?? 0) / MIL, 20, 0.01) && cl(1) === undefined, 'eigene Abstandsregel eines Netzes gilt auch für seine Pads, nicht für andere')
  // Einheit „mm": übliche Werte stehen trotzdem in mil, nur unmöglich kleine wirklich in mm
  const mask = (v: number, unit: string) => board([rule('SOLDER', 'm', { unit, padTopExpan: v, padBotExpan: v, viaTopExpan: -1000, viaBotExpan: -1000 }, true), row('VIA', 'v', { netName: 'A', centerX: 400, centerY: -200, holeDiameter: 12, viaDiameter: 24 })])
  ok(near(mask(2, 'mm').maskExpansion!, 0.0508) && near(mask(0.05, 'mm').maskExpansion!, 0.05) && near(mask(0.5, 'mil').maskExpansion!, 0.0127) && !mask(0.05, 'mm').vias[0].tentTop && mask(0.05, 'mm').vias[0].tentTop === undefined, 'Lötstopp-Aufweitung: 2 bei „mm" ist mil, 0,05 ist mm; Vias bleiben abgedeckt')
  // Via mit 0,15 mm Ring, Lack 0,3 mm über den Rand hinaus zu: Auch bei negativer Pad-Aufweitung steht die Regel in mm
  const shut = (pad: number) => board([rule('SOLDER', 'm', { unit: 'mm', padTopExpan: pad, padBotExpan: pad, viaTopExpan: -0.3, viaBotExpan: -0.3 }, true), row('VIA', 'v', { netName: 'A', centerX: 400, centerY: -200, holeDiameter: 12, viaDiameter: 24 })]).vias[0].tentTop
  ok(shut(0.05) === undefined && shut(-0.05) === undefined, 'negative Lötstopp-Aufweitung in mm wird wie die positive erkannt')
  ok(shut(0) === undefined, 'ohne Aufweitung an den Pads entscheiden die Vias über die Einheit')
  // Bohrung zu Bohrung steht unter „Sonstiges": 11,811 mil, bei wirklichen mm 0,3
  const loch = (v: number, unit: string) => board([rule('SAFE', 's', tab(4, 4), true), rule('OTHER', 'o', { unit, holeClearance: v }, true)]).rules!.holeToHole
  ok(near(loch(11.811, 'mm')!, 0.3) && near(loch(0.3, 'mm')!, 0.3) && loch(0, 'mm') === undefined, 'Lochabstand aus der Datei')
  const tol = (v: number) => board([rule('TRACK', 't', track(6), true), rule('NET_LENGTH_TOLERANCE', 'l', { unit: 'mm', netLengthTolerance: v }, true), net('A', { equalLengthGroupName: 'G' }), net('B', { equalLengthGroupName: 'G' })]).rules!.lengthGroups![0].tol
  ok(near(tol(1000), 25.4) && near(tol(0.5), 0.5), 'Längentoleranz: 1000 bei „mm" ist mil, 0,5 ist mm')
  // Pastenregel gilt für SMD-Pads ohne eigene Angabe, je Seite der Platine
  const paste = board([rule('PASTE', 'p', { unit: 'mil', padTopExpan: -1, padBotExpan: -3, testPointTopExpan: -1000, testPointBotExpan: -1000 }, true), ...part('u', 'U1', 'fp', 300, -300), ...part('w', 'U2', 'fp', 900, -300, 0, 2)], [doc('FOOTPRINT', 'fp'), row('PAD', 'e1', smd('1', 0, 0, 40, 40)), row('PAD', 'e2', smd('2', 100, 0, 40, 40, { topPasteExpansion: -2 })), row('PAD', 'e3', smd('3', 200, 0, 40, 40, { topPasteExpansion: 0 })), row('PAD', 'e4', thru('4', 300, 0))])
  const pm = (f: number) => paste.footprints[f].pads.map(p => p.pasteMargin === undefined ? '-' : Math.round(p.pasteMargin / MIL)).join()
  ok(pm(0) === '-1,-2,-,-' && pm(1) === '-3,-2,-,-', `Rand der Pastenöffnung aus den Regeln (oben ${pm(0)}, unten ${pm(1)})`)
}

console.log('Gegossene Füllung: Der Rand der Datei ist die Mitte eines Stifts')
{
  // Regel 10 mil Abstand, kleinste Stegbreite 10 mil. Um das fremde Via (24 mil) steht das Loch der Füllung bei gap mil
  const rules = [row('RULE', '["RULE","SAFE","s"]', { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, () => 10)) }] } })]
  const run = (gap: number, fineness: number) => {
    const r = (12 + gap) / 10, x = board([...rules, row('VIA', 'v', { netName: 'A', centerX: 1000, centerY: -500, holeDiameter: 12, viaDiameter: 24 }), row('POUR', 'g', { netName: 'GND', layerId: 1, width: 1, order: 1, path: [['R', 100, -100, 1800, 800, 0, 0]], pourType: { pourType: 'SOLID', fineness }, keepIsland: false }),
      row('POURED', '["POURED","g"]', { pourFill: [{ strokeWidth: 0, fill: true, path: [[12, -12, 'L', 188, -12, 188, -88, 12, -88, 12, -12], ['CIRCLE', 100, -50, r]] }] })]), z = x.zones.find(q => q.pour === 0)!
    return { gap: Math.min(...z.holes![0][0].map(p => Math.hypot(p.x - 1000 * MIL, p.y - 500 * MIL))) / MIL - 12, left: Math.min(...z.polys[0].map(p => p.x)) / MIL, min: x.pours![0].minWidth / MIL }
  }
  const a = run(15, 10), b8 = run(14, 6), exact = run(10, 10)
  ok(near(a.gap, 10, 0.1) && near(a.left, 115, 0.1) && near(a.min, 10, 0.01), `Stift 10 mil: Kupfer reicht 5 mil weiter und hält genau den Regelabstand (${a.gap.toFixed(2)} mil)`)
  ok(near(b8.gap, 10, 0.1), 'schmaler als 8 mil ist der Stift nie')
  // Regel nach dem Gießen von 6 auf 10 mil erhöht: Der Abstand zum Via passt nicht mehr zur Regel, der gezeichnete Umriss zeigt den Stift trotzdem
  const alt = board([...rules, row('VIA', 'v', { netName: 'A', centerX: 1000, centerY: -500, holeDiameter: 12, viaDiameter: 24 }), row('POUR', 'g', { netName: 'GND', layerId: 1, width: 1, order: 1, path: [['R', 100, -100, 1800, 800, 0, 0]], pourType: { pourType: 'SOLID', fineness: 8 }, keepIsland: false }),
    row('POURED', '["POURED","g"]', { pourFill: [{ strokeWidth: 0, fill: true, path: [[10.4, -10.4, 'L', 189.6, -10.4, 189.6, -89.6, 10.4, -89.6, 10.4, -10.4], ['CIRCLE', 100, -50, 2.2]] }] })]).zones.find(q => q.pour === 0)!
  ok(near(Math.min(...alt.polys[0].map(p => p.x)) / MIL, 100, 0.05) && near(Math.min(...alt.holes![0][0].map(p => Math.hypot(p.x - 1000 * MIL, p.y - 500 * MIL))) / MIL, 18, 0.1), 'Regel nachträglich geändert: Das Kupfer reicht trotzdem bis zum gezeichneten Umriss')
  const edge = (pour: boolean, y = -500) => board([row('LINE', 'bahn', { netName: 'A', layerId: 1, startX: 300, startY: y, endX: 700, endY: y, width: 10 }), row('RULE', '["RULE","SAFE","s"]', { ruleState: 'DEFAULT', ruleContext: { safeSpacing: [{ layerId: 1, content: Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, (_, k) => i === 11 && k !== 7 ? 12 : 10)) }] } }), ...(pour ? [row('POUR', 'g', { netName: 'GND', layerId: 1, width: 1, order: 1, path: [['R', 100, -100, 200, 200, 0, 0]] })] : [])]), said = (x: Board) => x.warnings.some(w => /^1 Leiterbahn\(en\) oder Via\(s\) liegen näher als 0,305 mm an der Platinenkante\..* genügen ihr 0,254 mm\./.test(w))
  ok(near(edge(false).rules!.edge / MIL, 12, 0.01) && near(edge(true).rules!.edge / MIL, 10, 0.01), 'Kantenabstand: mit Kupferflächen gilt der kleinere Wert der Datei, sonst wäre jede Fläche ein Fehler')
  // Bahn 11 mil von der Kante: verletzt die Vorgabe für Leiterbahnen (12), nicht die der Flächen (10)
  ok(said(edge(true, -16)) && !said(edge(true)) && !said(edge(false, -16)), 'Leiterbahnen, die nur die strengere Vorgabe der Datei verletzen, werden genannt')
  ok(near(exact.gap, 10, 0.05) && near(exact.left, 120, 0.05), 'liegt der Rand schon im Regelabstand, bleibt er unverändert')
}

console.log('Texte wie im Vorschaubild von EasyEDA')
{
  const ext = (t: TextItem) => { const s = textStrokes(t), p = s.lines.flat(), w = s.width / 2; return { x0: Math.min(...p.map(q => q.x)) - w, x1: Math.max(...p.map(q => q.x)) + w, y0: Math.min(...p.map(q => q.y)) - w, y1: Math.max(...p.map(q => q.y)) + w } }
  const str = (text: string, fontSize: number, strokeWidth: number, more: D = {}): D => ({ layerId: 3, x: 200, y: 500, text, fontFamily: 'default', fontSize, strokeWidth, origin: 'LEFT_BOTTOM', angle: 0, ...more })
  // Breiten über alles, an Vorschaubildern des Programms gemessen (mm)
  const want: [string, number, number, number][] = [['NFC', 40, 6, 1.861], ['Licensed under CERN-OHL-W', 55, 7, 20.949], ['LED1', 40, 6, 2.164], ['JLCJLCJLCJLC', 120, 8, 20.246], ['U3', 40, 6, 1.212]]
  const b = board(want.map(([t, fs, sw], i) => row('STRING', 's' + i, str(t, fs, sw)))), off = want.map(([, , , w], i) => { const e = ext(b.texts[i]); return (e.x1 - e.x0) / w - 1 })
  ok(off.every(v => Math.abs(v) < 0.02), `Textbreiten auf 2 % genau (${off.map(v => (100 * v).toFixed(1)).join(' / ')} %)`)
  // Schriftgröße 40 mil mit 8 mil Strich: eine Einheit 1 mil, Großbuchstaben 21 mil, Grundlinie 7 mil und eine halbe Strichbreite über der Unterkante
  const g = board([row('STRING', 'a', str('HI', 40, 8)), row('STRING', 'b', str('HI', 40, 8, { origin: 'CENTER_MIDDLE' })), row('STRING', 'c', str('HI', 40, 8, { origin: 'RIGHT_TOP' })), row('STRING', 'd', str('HI\nHI', 40, 8)), row('STRING', 'e', str('HI', 40, 8, { layerId: 4 }))]).texts
  const x = 200 * MIL, y = -500 * MIL, [a, m, r, two, back] = g.map(ext)
  ok(near(a.x0, x, 5e-3) && near(a.y1, y - 7 * MIL, 5e-3) && near(a.y1 - a.y0, 29 * MIL, 5e-3), 'Anker links unten: äußerer Rand der Schrift, Höhe aus Schriftgröße und Strichbreite')
  ok(near((m.x0 + m.x1) / 2, x, 5e-3) && near((m.y0 + m.y1) / 2, y, 5e-3) && near(r.x1, x, 5e-3) && near(r.y0, y + 4 * MIL, 5e-3), 'Anker in der Mitte und rechts oben')
  ok(near(two.y0, a.y0 - 40 * MIL, 5e-3) && near(two.y1, a.y1, 5e-3) && g[4].mirror && near(back.x1, x, 5e-3), 'Zeilenabstand = Schriftgröße; auf der Unterseite läuft der Text von oben gesehen nach links')
  // eigene Schriftart: Umrisse aus der Datei; negativ mit eigenem Kasten; fehlende Umrisse werden genannt
  const font = (text: string, path: unknown[], f: [number, number, number] = [0, 0, 0]) => row('FONT', JSON.stringify([text, 'Eigen', 4, 10, ...f, 0]), { width: 40, height: 40, path }), O = [[0, 0, 'L', 4, 0, 4, 4, 0, 4, 0, 0], [1, 1, 'L', 3, 1, 3, 3, 1, 3, 1, 1]]
  const own = importEasyedaProText([doc('PCB', 'p'), ...layers, outline, row('STRING', 'a', str('O', 80, 6, { fontFamily: 'Eigen' })), row('STRING', 'b', str('O', 40, 6, { fontFamily: 'Eigen', reverse: true, expansion: 5 })), row('STRING', 'c', str('X', 40, 6, { fontFamily: 'Fehlt' })), doc('FONT', 'FONT'), font('O', O), font('O', [[0, 0, 'L', 9, 0, 9, 9, 0, 9, 0, 0]], [1, 0, 0])].join('\n'), 'T')
  const o = own.texts[0], ga = o.glyphs!.polys.reduce((n, q) => n + area(q), 0) * o.size ** 2 / MIL ** 2, neg = own.graphics.filter(q => q.layer === 'F.SilkS' && q.shape.t === 'poly')
  ok(o.glyphs?.face === 'Eigen' && near(ga, 80 * 80 - 40 * 40, 1), 'Schriftart mit Umrissen: gefüllt, mit Loch, auf die Größe des Texts gebracht; die normale, nicht die fette Fassung')
  ok(neg.length === 2 && near(neg.reduce((n, q) => n + (q.shape.t === 'poly' ? area(q.shape.pts) : 0), 0) / MIL ** 2, 50 * 50 - (40 * 40 - 20 * 20), 1), 'Negativschrift: Kasten mit Rand, die Schrift bleibt frei')
  ok(own.warnings.some(w => /nicht in der Datei liegen: 1 × „Fehlt"/.test(w)), 'Schriftart ohne Umrisse wird genannt')
}

console.log('Bemaßung und Bilder')
{
  const dim = (type: string, coords: number[], text: D | null, more: D = {}): D => ({ type, layerId: 3, unit: 'mm', strokeWidth: 6, precision: 1, coords, text, ...more }), t = (x: number, y: number, angle = 0): D => ({ x, y, text: '0.0mil', fontFamily: 'default', fontSize: 60, strokeWidth: 6, origin: 'LEFT_BOTTOM', angle })
  const b = board([row('DIMENSION', 'd1', dim('LENGTH', [100, 100, 100, 300, 1100, 300, 1100, 100], t(500, 300))), row('DIMENSION', 'd2', dim('LENGTH', [100, 100, 60, 100, 60, 600, 100, 600], t(60, 250), { layerId: 13, unit: 'cm', precision: 2 })), row('DIMENSION', 'd3', dim('RADIUS', [600, 500, 500, 500, 100], null)), row('DIMENSION', 'd4', dim('ANGLE', [600, 500, 500, 500, 500, 600], t(560, 560)))])
  ok(b.texts.map(x => `${x.layer} ${x.text} ${x.rot}`).join(' | ') === 'F.SilkS 25.4mm 0 | Dwgs.User 1.27cm 90 | F.SilkS 90.0° 0', `Messwert aus den Punkten, nicht der veraltete Text (${b.texts.map(x => x.text).join(', ')})`)
  const main = b.graphics.filter(g => g.layer === 'F.SilkS' && g.shape.t === 'line' && near(g.shape.a.y, -300 * MIL) && near(g.shape.b.y, -300 * MIL)), len = main.reduce((n, g) => n + (g.shape.t === 'line' ? Math.abs(g.shape.b.x - g.shape.a.x) : 0), 0)
  ok(main.length === 2 && len < 24 && len > 18 && !b.warnings.some(w => /Bemaßung/.test(w)), 'Maßlinie bleibt unter der Schrift offen')
  // Bild: Pfeil nach rechts, 100 × 50 mil. „mirror" spiegelt an der eigenen Mitte, das Bild bleibt an seinem Platz
  const img = (mirror: boolean, layerId = 3) => { const g = board([row('IMAGE', 'i', { layerId, startX: 200, startY: 500, width: 100, height: 50, angle: 0, mirror, path: [[0, 0, 'L', 10, -5, 0, -10, 0, 0]] })]).graphics.find(g => g.shape.t === 'poly')!.shape; if (g.t !== 'poly') throw 0; const xs = g.pts.map(p => p.x / MIL), tip = g.pts.find(p => near(p.y, -475 * MIL, 1e-2))!; return { x0: Math.min(...xs), x1: Math.max(...xs), tip: tip.x / MIL } }
  const [n, s, u] = [img(false), img(true), img(false, 4)]
  ok(near(n.x0, 200, 0.1) && near(n.tip, 300, 0.1) && near(s.x0, 200, 0.1) && near(s.x1, 300, 0.1) && near(s.tip, 200, 0.1) && near(u.x1, 200, 0.1) && near(u.tip, 100, 0.1), 'gespiegeltes Bild bleibt an seinem Platz, auf der Unterseite läuft es nach links')
}

console.log('Mehrere Platinen im Projekt')
{
  const fpDoc = (w: number) => [doc('FOOTPRINT', 'gleich'), row('PAD', 'e1', smd('1', 0, 0, w, 20))], pcb = (uuid: string, title: string, boardId: string, refs: string[], w: number) => [...fpDoc(w), doc('PCB', uuid), row('META', 'META', { title, board: boardId }), ...layers, outline, ...refs.flatMap((r, i) => part('c' + i, r, 'gleich', 100 + 100 * i, 100))].join('\n')
  const page = (uuid: string, title: string, ref: string) => [doc('SYMBOL', 's' + uuid), row('META', 'META', { title: 'Teil', docType: 2 }), row('PIN', 'p1', { x: 0, y: 0, length: 10, rotation: 0 }), row('ATTR', 'n1', { parentId: 'p1', key: 'Pin Number', value: '1' }), doc('SCH_PAGE', uuid), row('META', 'META', { title }), row('COMPONENT', 'k', { x: 0, y: 0, rotation: 0 }), row('ATTR', 'k1', { parentId: 'k', key: 'Symbol', value: 's' + uuid }), row('ATTR', 'k2', { parentId: 'k', key: 'Designator', value: ref }), row('WIRE', 'w', {}), row('LINE', 'l', { lineGroup: 'w', startX: 0, startY: 0, endX: 50, endY: 0 })].join('\n')
  const profile = { schematics: { sa: { uuid: 'sa', name: 'Plan A', board: 'ba' }, sb: { uuid: 'sb', name: 'Plan B', board: 'bb' } }, sheets: { ha: { title: 'Blatt A', schematic_uuid: 'sa', zIndex: 1 }, hb: { title: 'Blatt B', schematic_uuid: 'sb', zIndex: 1 } }, pcbs: { pa: { title: 'Haupt', board: 'ba' }, pb: { title: 'Fuehler', board: 'bb' } } }
  const zip = zipSync({ 'P/P.eprj3': strToU8(JSON.stringify({ name: 'P', format: 'folder', profile })), 'P/pcb/Haupt.epcb2': strToU8(pcb('pa', 'Haupt', 'ba', ['R1', 'R2', 'R3'], 40)), 'P/pcb/Fuehler.epcb2': strToU8(pcb('pb', 'Fuehler', 'bb', ['RT1'], 80)), 'P/sch/Plan A/Blatt A.esch2': strToU8(page('ha', 'Blatt A', 'R1')), 'P/sch/Plan B/Blatt B.esch2': strToU8(page('hb', 'Blatt B', 'RT1')) })
  const list = listEasyedaBoards(zip), big = importEasyedaArchive(zip, 'P'), side = importEasyedaArchive(zip, 'P', { pcb: 'fuehler' })
  ok(list.map(l => `${l.id} ${l.title} ${l.parts}`).join() === 'pa Haupt 3,pb Fuehler 1' && importBoard('P.zip', zip).footprints.length === 3, 'Projektordner: beide Platinen in der Liste, ohne Wahl öffnet die umfangreichste')
  ok(big.footprints.length === 3 && big.warnings.some(w => /2 Platinen – geöffnet ist „Haupt" \(3 Bauteile\)\. Außerdem darin: „Fuehler" \(1 Bauteile\)/.test(w)), 'Hinweis nennt die andere Platine')
  ok(side.footprints.length === 1 && side.footprints[0].ref === 'RT1' && near(side.footprints[0].pads[0].size.x, 80 * MIL) && near(big.footprints[0].pads[0].size.x, 40 * MIL), 'Nebenplatine über ihren Namen; jede benutzt die Bauform ihrer eigenen Datei')
  const refs = (x: Board) => x.schematic?.symbols.filter(s => !s.ref.startsWith('#')).map(s => s.ref).join()
  ok(refs(big) === 'R1' && refs(side) === 'RT1' && big.warnings.some(w => /2 Schaltpläne – übernommen ist der zur Platine gehörende \(„Plan A"\)\. Außerdem darin: „Plan B"/.test(w)), 'jede Platine bekommt nur ihren Schaltplan')
  // ohne Zuordnung in der Datei entscheiden die Bezeichner
  const loose = zipSync({ 'P/pcb/F.epcb2': strToU8(pcb('pb', 'F', '', ['RT1'], 80)), 'P/sch/A/A.esch2': strToU8(page('ha', 'A', 'R1').replace('"title":"A"', '"title":"A","schematic":"sa"')), 'P/sch/B/B.esch2': strToU8(page('hb', 'B', 'RT1').replace('"title":"B"', '"title":"B","schematic":"sb"')) })
  ok(refs(importEasyedaArchive(loose, 'P')) === 'RT1', 'ohne Zuordnung: der Schaltplan mit denselben Bezeichnern')
  let err = ''; try { importEasyedaArchive(zip, 'P', { pcb: 'Deckel' }) } catch (e) { err = (e as Error).message }
  ok(/„Deckel" gibt es in diesem Projekt nicht/.test(err) && listProPcbs(parseDocs(pcb('x', '', '', [], 1))).length === 1, 'unbekannter Name: Meldung statt stiller anderer Platine')
  const two = zipSync({ 'a.json': strToU8(JSON.stringify({ head: { docType: '3' }, shape: ['TRACK~1~10~~0 0 100 0 100 50 0 50 0 0~e~0', 'HOLE~10~10~2~h~0'] })), 'b.json': strToU8(JSON.stringify({ head: { docType: '3' }, shape: ['TRACK~1~10~~0 0 200 0 200 50 0 50 0 0~e~0', 'HOLE~10~10~2~h~0', 'HOLE~20~10~2~i~0'] })) })
  ok(listEasyedaBoards(two).map(l => l.title).join() === 'b,a' && importEasyedaArchive(two, 'Z', { pcb: 'a' }).footprints.length === 1, 'dasselbe bei mehreren Dateien von EasyEDA Standard')
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
