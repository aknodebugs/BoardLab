// Sacklöcher und verdeckte Vias (Via.span): Jede Stelle, die mit Vias rechnet, muss ihre Lagen beachten
//   npx tsx tests/spans.ts
import { exportGerbers, fabOptionsFor, drillHits, viaSpans } from '../src/core/export/gerber'
import { readExcellon, renderGerber } from '../src/core/export/gerberRead'
import { verifyFab } from '../src/core/export/verify'
import { exportIpc356, readIpc356 } from '../src/core/export/ipc356'
import { boardLoops, boardStep } from '../src/core/export/step'
import { exportDsn, importSes, viaName } from '../src/core/export/dsn'
import { checkLayout } from '../src/core/edit/copper'
import { setLayerCount } from '../src/core/edit/layers'
import { adoptNet, moveItems, pickAt, snapAt, trackPath } from '../src/core/edit/edit'
import { netLengths, partnerStart } from '../src/core/edit/lengths'
import { addTeardrops } from '../src/core/edit/finish'
import { refillZones } from '../src/core/edit/pour'
import { findPath, buildRouteGrid } from '../src/core/edit/pathfind'
import { loadProject, saveProject } from '../src/core/edit/project'
import { mainsChecks } from '../src/core/safety/mains'
import { runDrc } from '../src/core/drc'
import { Raster, rasterCopper } from '../src/core/raster'
import { emptyBoard } from '../src/core/schematic/toBoard'
import { stackNames } from '../src/core/edit/layers'
import { viaLayers, viaSpan, type Board, type Footprint, type Pad, type Pour, type Track, type Vec2, type Via } from '../src/core/model'
import { defaultRules } from '../src/core/rules'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : ' FEHLER '} ${m}`); if (!c) failed++ }
const near = (a: number | undefined, b: number, tol = 0.01) => a !== undefined && Math.abs(a - b) <= tol
const P = (x: number, y: number): Vec2 => ({ x, y })
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]
const CU = stackNames(4)
const via = (x: number, y: number, net: number, span?: [string, string], more: Partial<Via> = {}): Via => ({ at: P(x, y), d: 0.6, drill: 0.3, net, ...(span ? { span } : {}), ...more })
const tr = (layer: string, net: number, x0: number, y0: number, x1: number, y1: number, w = 0.2): Track => ({ layer, a: P(x0, y0), b: P(x1, y1), w, net })
const pad = (num: string, x: number, y: number, net: number, layer = 'F.Cu'): Pad => ({ num, type: 'smd', shape: 'rect', at: P(x, y), local: P(0, 0), rot: 0, rratio: 0, size: P(1, 1), layers: [layer, layer[0] + '.Mask'], net })
const fp = (ref: string, pads: Pad[]): Footprint => ({ ref, value: '', lib: 'T:P', at: pads[0].at, rot: 0, side: 'top', pads, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false })
const base = (more: Partial<Board> = {}): Board => { const b: Board = { ...emptyBoard('Lagen', 40, 30), copperLayers: CU, copperThickness: Object.fromEntries(CU.map(l => [l, 0.035])), nets: ['', 'GND', 'A', 'B'], ...more }; return { ...b, rules: defaultRules(b) } }
const BLIND: [string, string] = ['F.Cu', 'In1.Cu'], BURIED: [string, string] = ['In1.Cu', 'In2.Cu'], BELOW: [string, string] = ['In2.Cu', 'B.Cu']

console.log('Lagen eines Vias')
ok(viaLayers(via(0, 0, 1, BLIND), CU).join() === 'F.Cu,In1.Cu' && viaLayers(via(0, 0, 1, ['B.Cu', 'In2.Cu']), CU).join() === 'In2.Cu,B.Cu' && viaLayers(via(0, 0, 1), CU).length === 4, 'von–bis in beliebiger Reihenfolge, ohne Angabe alle')
ok(!viaSpan('F.Cu', 'B.Cu', CU).span && !viaSpan('F.Cu', 'F.Cu', CU).span && !viaSpan('F.Cu', 'X', CU).span && viaSpan('B.Cu', 'In1.Cu', CU).span?.join() === 'In1.Cu,B.Cu', 'ganz durch, gleiche oder unbekannte Lage: keine Spanne')

console.log('Fertigungsdaten')
{
  const b = base({ vias: [via(5, 5, 1), via(10, 5, 2, BLIND, { tentTop: false, tentBottom: false }), via(15, 5, 2, BURIED, { tentTop: false }), via(20, 5, 3, BELOW, { drill: 0.2 }), via(25, 5, 2, BLIND)] })
  const files = exportGerbers(b, { ...fabOptionsFor(b), date: new Date('2026-12-05T10:00:00Z') }), of = (re: RegExp) => files.find(f => re.test(f.name))!
  const cu = (re: RegExp, x: number) => { const r = new Raster(600, 200, 0, 0, 20); renderGerber(of(re).content, r); return !!r.data[100 * 600 + Math.round((x + 0.22) * 20)] }
  const rows = [5, 10, 15, 20].map(x => [/\.GTL$/, /\.G1$/, /\.G2$/, /\.GBL$/].map(re => cu(re, x) ? 1 : 0).join(''))
  ok(rows.join(' ') === '1111 1100 0110 0011', `Kupferringe nur auf den eigenen Lagen (${rows.join(' ')})`)
  const holes = (re: RegExp) => readExcellon(of(re).content).map(h => `${h.x.toFixed(0)}:${h.d}`).join(' ')
  ok(holes(/-PTH\.DRL$/) === '5:0.3' && holes(/-L1-L2\.DRL$/) === '10:0.3 25:0.3' && holes(/-L2-L3\.DRL$/) === '15:0.3' && holes(/-L3-L4\.DRL$/) === '20:0.2', 'je Lagenspanne eine Bohrdatei, die durchgehenden für sich')
  ok(/TF\.FileFunction,Plated,1,2,Blind/.test(of(/-L1-L2/).content) && /Plated,2,3,Buried/.test(of(/-L2-L3/).content) && /Plated,3,4,Blind/.test(of(/-L3-L4/).content) && /Plated,1,4,PTH/.test(of(/-PTH/).content), 'Dateifunktion nennt Lagen und Art (Blind, Buried)')
  const job = JSON.parse(of(/gbrjob$/).content) as { FilesAttributes: { Path: string }[] }
  ok(['-L1-L2.DRL', '-L2-L3.DRL', '-L3-L4.DRL'].every(n => job.FilesAttributes.some(a => a.Path.endsWith(n))) && viaSpans(b).length === 3 && drillHits(b, true).length === 1, 'Jobdatei führt sie auf')
  const mask = (re: RegExp, x: number) => { const r = new Raster(600, 200, 0, 0, 20); renderGerber(of(re).content, r); return !!r.data[100 * 600 + Math.round((x + 0.22) * 20)] }
  ok(mask(/\.GTS$/, 10) && !mask(/\.GBS$/, 10) && !mask(/\.GTS$/, 15), 'Lötstopp-Öffnung nur auf Außenlagen, an die das Via heranreicht')
  const res = verifyFab(b, files, fabOptionsFor(b))
  ok(res.every(r => r.ok) && res.filter(r => /^Bohrungen/.test(r.role)).length === 4, 'Gegenprüfung besteht' + (res.every(r => r.ok) ? '' : ': ' + res.filter(r => !r.ok).map(r => r.role + ' ' + r.detail).join(' | ')))
  const wrong = files.map(f => /-L1-L2\.DRL$/.test(f.name) ? { ...f, content: f.content.replace(/X25\.000Y-5\.000\n/, '') } : f)
  ok(!verifyFab(b, wrong, fabOptionsFor(b)).find(r => /-L1-L2/.test(r.file))!.ok, 'fehlendes Sackloch fällt auf')
  const through = files.map(f => /-PTH\.DRL$/.test(f.name) ? { ...f, content: f.content.replace(/T0\n/, 'X10.000Y-5.000\nT0\n') } : f)
  ok(!verifyFab(b, through, fabOptionsFor(b)).find(r => /-PTH/.test(r.file))!.ok, 'Sackloch in der Datei der durchgehenden Bohrungen fällt auf')
  const { records } = readIpc356(exportIpc356(b)), acc = [5, 10, 15, 20].map(x => records.find(r => near(r.x, x, 0.01))!.access)
  ok(acc.join() === '0,1,2,4', `Prüfnetzliste: Zugang von beiden Seiten, oben, nur innen (oberste Lage), unten (${acc.join()})`)
  const blind = records.filter(r => r.type === '307'), at = (x: number) => blind.find(r => near(r.x, x, 0.01))!
  ok(blind.length === 4 && at(10).layers?.join() === '1,2' && at(15).layers?.join() === '2,3' && at(20).layers?.join() === '3,4' && near(at(10).w, 0.6, 0.003) && at(15).w === 0, 'Prüfnetzliste: eigener Satz 307 mit Lagen von–bis, Padmaß nur, wo es an eine Oberfläche kommt')
  const s = boardStep(b, { vias: true, boxes: false })
  ok(boardLoops(b, true).holes.length === 1 && s.holes === 1 && s.skipped.some(t => /4 Sackloch-Via/.test(t)), 'STEP: gebohrt wird nur, was durchgeht, und das steht dabei')
}

console.log('Verbindungen und Regelprüfung')
{
  const pads = [fp('U1', [pad('1', 5, 10, 2)]), fp('U2', [pad('1', 25, 10, 2, 'B.Cu')])]
  const b = (span: [string, string] | undefined, layer: string) => base({ footprints: pads, tracks: [tr('F.Cu', 2, 5, 10, 15, 10), tr(layer, 2, 15, 10, 25, 10)], vias: [via(15, 10, 2, span)] })
  ok(checkLayout(b(undefined, 'B.Cu')).airwires.length === 0 && checkLayout(b(BLIND, 'B.Cu')).airwires.length === 1, 'Sackloch bis In1 verbindet nicht mit der Unterseite')
  const under = base({ tracks: [tr('B.Cu', 3, 5, 10, 25, 10)], vias: [via(15, 10, 2, BLIND)] }), r = runDrc(under)
  ok(!r.errors && r.violations.filter(v => v.kind === 'via' && v.severity === 'warn').length === 1 && /1 Via geht nicht durch/.test(r.violations.find(v => v.kind === 'via')!.text) && /F\.Cu–In1\.Cu/.test(r.violations.find(v => v.kind === 'via')!.text), 'Bahn eines anderen Netzes unter dem Sackloch: kein Fehler, nur der Hinweis auf die Sonderfertigung')
  ok(runDrc({ ...under, vias: [via(15, 10, 2)] }).violations.some(v => v.kind === 'short'), 'durchgehend wäre es ein Kurzschluss')
  const stack = (a?: [string, string], c?: [string, string]) => runDrc(base({ vias: [via(10, 10, 2, a), via(10.4, 10, 2, c)] })).violations.filter(v => v.kind === 'holes').length
  ok(stack(BLIND, BELOW) === 0 && stack(BLIND, BURIED) === 1 && stack() === 1, 'Bohrabstand zählt nur, wo beide Vias in derselben Lage liegen')
  const pour: Pour = { layer: 'B.Cu', net: 1, outline: box(0, 0, 40, 30), clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief', thermalGap: 0.25, spokeWidth: 0.4, removeIslands: false, priority: 0 }
  const filled = (span?: [string, string]) => { const z = refillZones(base({ vias: [via(15, 10, 2, span)], pours: [pour] })).board; const q = new Raster(800, 600, 0, 0, 20); rasterCopper({ ...z, vias: [] }, 'B.Cu', q); return !!q.data[Math.round(10 * 20) * 800 + Math.round(15 * 20)] }
  ok(filled(BLIND) && !filled(), 'Fläche auf der Unterseite läuft unter dem Sackloch durch')
  const g = buildRouteGrid(base({ vias: [via(15, 10, 2, BLIND)] }), 3, 0.2)
  ok(!!findPath(g, P(10, 10), ['B.Cu'], P(20, 10), ['B.Cu']) && g.blocked[0][Math.floor(10 / g.pitch) * g.nx + Math.floor(15 / g.pitch)] === 1 && g.blocked[3][Math.floor(10 / g.pitch) * g.nx + Math.floor(15 / g.pitch)] === 0, 'Wegsuche: gesperrt oben, frei unten')
}

console.log('Kriech- und Luftstrecken je Lage')
{
  const L = (v: Partial<Board>) => mainsChecks(base({ nets: ['', 'AC_L', '+5V', 'B'], ...v }))
  const on = (layer: string, span?: [string, string]) => L({ vias: [via(20, 15, 1, span)], tracks: [tr(layer, 2, 21.3, 5, 21.3, 25)] })
  ok(on('In1.Cu', BLIND).length === 1 && on('In1.Cu', BLIND)[0].layer === 'In1.Cu' && near(on('In1.Cu', BLIND)[0].value, 0.9), '0,9 mm neben dem Sackloch auf einer seiner Lagen: gemeldet mit Lage')
  ok(!on('B.Cu', BLIND).length && !on('In2.Cu', BLIND).length && on('B.Cu').length === 1, 'auf den Lagen darunter nicht, beim durchgehenden Via schon')
  const bare = L({ vias: [via(20, 15, 1, undefined, { bare: ['In1.Cu'] })], tracks: [tr('In1.Cu', 2, 21.3, 5, 21.3, 25)] })
  ok(bare.length === 1 && near(bare[0].value, 1.05), `Lage ohne Restring: gemessen ab der Hülse (${bare[0]?.value?.toFixed(2)} mm)`)
  const edge = (span?: [string, string]) => L({ vias: [via(0.6, 15, 1, span)], tracks: [tr('B.Cu', 2, 0.5, 5, 0.5, 13)] }).filter(v => /Platinenkante/.test(v.text)).length
  const wrap = (span?: [string, string]) => L({ vias: [via(0.6, 15, 1, span)], footprints: [fp('J1', [pad('1', 0.8, 18, 2, 'B.Cu')])] })
  ok(wrap(BLIND).every(v => /Platinenkante/.test(v.text)) && wrap(BLIND).length === 1 && wrap().some(v => v.layer === 'B.Cu'), 'Sackloch oben, Kleinspannung unten: nur der Weg um die Kante zählt')
  ok(edge(BURIED) === 0, 'verdecktes Via liegt an keiner Außenseite: kein Weg um die Kante')
}

console.log('Lagenzahl ändern')
{
  const b = base({ vias: [via(5, 5, 1), via(10, 5, 2, BLIND), via(15, 5, 2, BURIED), via(20, 5, 3, BELOW)], tracks: [tr('In2.Cu', 3, 20, 5, 25, 5)] })
  const show = (r: ReturnType<typeof setLayerCount>) => r.board.vias.map(v => `${v.at.x}:${v.span?.join('–') ?? 'durch'}`).join(' ')
  const two = setLayerCount(b, { n: 2 }), del = setLayerCount(b, { n: 2, dispose: 'delete' })
  ok(show(two) === '5:durch 15:durch' && two.viasRemoved === 2, `4 → 2 Lagen, Inhalt zieht nach außen um: In1–In2 geht nun durch, was nur noch auf einer Lage läge, entfällt (${show(two)})`)
  ok(show(del) === '5:durch' && del.viasRemoved === 3, 'Inhalt der Innenlagen gelöscht: keins der Sacklöcher bleibt')
  const six = setLayerCount(b, { n: 6 })
  ok(show(six) === '5:durch 10:F.Cu–In1.Cu 15:In1.Cu–In2.Cu 20:In2.Cu–B.Cu', `4 → 6 Lagen: Spannen bleiben an ihren Lagen (${show(six)})`)
  const b6: Board = { ...base(), copperLayers: stackNames(6), vias: [via(10, 5, 2, ['F.Cu', 'In2.Cu']), via(15, 5, 2, ['In3.Cu', 'In4.Cu']), via(20, 5, 3, ['In1.Cu', 'B.Cu'])], tracks: [] }
  const four = setLayerCount(b6, { n: 4, remove: ['In1.Cu', 'In3.Cu'] })
  ok(show(four) === '10:F.Cu–In1.Cu 20:In1.Cu–B.Cu' || show(four) === '10:F.Cu–In1.Cu 15:In1.Cu–In2.Cu 20:In1.Cu–B.Cu', `6 → 4 Lagen, In1 und In3 weg: neu nummeriert (${show(four)})`)
}

console.log('Projektdatei')
{
  const b = base({ vias: [via(5, 5, 1), via(10, 5, 2, BLIND, { bare: ['In1.Cu'] })] }), back = loadProject(saveProject(b))
  ok(JSON.stringify(back.vias) === JSON.stringify(b.vias) && !back.warnings.length, 'Rundlauf unverändert, ohne Meldung')
  const raw = JSON.parse(saveProject(b)) as { board: { vias: Record<string, unknown>[] } }
  raw.board.vias[0].bare = 'In1.Cu'; raw.board.vias[1].bare = ['In1.Cu', 'In9.Cu', 5]
  raw.board.vias.push({ ...raw.board.vias[1], span: ['F.Cu', 'In7.Cu'], bare: [] }, { ...raw.board.vias[1], span: 'x' }, { ...raw.board.vias[1], span: ['In2.Cu', 'F.Cu'] })
  const r = loadProject(JSON.stringify(raw))
  ok(r.vias.length === 5 && !r.vias[2].span && !r.vias[3].span && r.vias[4].span?.join() === 'F.Cu,In2.Cu' && !r.vias[0].bare && r.vias[1].bare?.join() === 'In1.Cu', 'unbekannte Lagen fallen weg, vertauschte werden geordnet')
  ok(r.warnings.some(w => /^2 Via\(s\) nannten Lagen/.test(w)), 'und die Umdeutung wird gemeldet: ' + r.warnings.at(-1))
}

console.log('Bearbeiten')
{
  const b = base({ vias: [via(15, 10, 2, BLIND)], tracks: [tr('F.Cu', 2, 5, 10, 15, 10), tr('In1.Cu', 2, 15, 10, 25, 10), tr('B.Cu', 2, 15, 10, 15, 20)] })
  const p = trackPath(b, 0)
  ok(p.tracks.sort().join() === '0,1' && p.vias.join() === '0' && trackPath(b, 2).tracks.join() === '2', 'Pfad folgt dem Sackloch auf seine Lage, nicht auf die Unterseite')
  const two = { ...b, vias: [...b.vias, via(15, 10, 2, ['In1.Cu', 'B.Cu'])], tracks: [b.tracks[0], b.tracks[2]] }
  ok(trackPath(two, 0).tracks.length === 2 && trackPath(two, 0).vias.length === 2, 'zwei übereinander gesetzte Sacklöcher verbinden oben und unten')
  const m = moveItems(b, [{ k: 'via', i: 0 }], P(0, 2), true)
  ok(near(m.tracks[0].b.y, 12) && near(m.tracks[1].a.y, 12) && near(m.tracks[2].a.y, 10), 'Verschieben zieht nur die Bahnen seiner Lagen mit')
  const free = adoptNet(base({ vias: [via(15, 10, 0, BLIND)], tracks: [tr('F.Cu', 0, 5, 10, 15, 10), tr('In1.Cu', 0, 15, 10, 25, 10), tr('B.Cu', 0, 15, 10, 15, 20)] }), P(5, 10), 'F.Cu', 2)
  ok(free.tracks.map(t => t.net).join() === '2,2,0' && free.vias[0].net === 2, 'Netz übernehmen läuft über das Sackloch, nicht darunter weiter')
  const seen = (l: string[]) => snapAt(b, P(15.1, 10), 0.5, new Set(l), 2)?.kind
  ok(seen(['F.Cu']) === 'via' && seen(['In2.Cu']) === undefined && pickAt(b, P(15, 10), 0.1, new Set(['In2.Cu']), 'In2.Cu')?.k !== 'via', 'Fangen und Auswählen nur, wenn eine seiner Lagen eingeblendet ist')
  ok(partnerStart(b, 2, P(16, 10), 'F.Cu', 1.5)?.x === 15 && partnerStart(b, 2, P(16, 10), 'B.Cu', 1.5) === null, 'Startpunkt der Partnerbahn nur auf einer Lage des Vias')
  const td = addTeardrops(base({ vias: [via(15, 10, 2, BLIND)], tracks: [tr('F.Cu', 2, 5, 10, 15, 10), tr('B.Cu', 2, 15, 10, 25, 10)] }))
  ok(td.added === 1 && td.board.zones.every(z => z.layer === 'F.Cu'), 'Tropfen-Übergang nur, wo das Via einen Ring hat')
  // Summe der Bahnen, weil das Netz keine zwei Bauteile hat: Via zählt mit seiner Tiefe
  const l = netLengths(base({ thickness: 1.6, vias: [via(15, 10, 2, BLIND), via(5, 20, 3)], tracks: [tr('F.Cu', 2, 5, 10, 15, 10), tr('F.Cu', 3, 5, 20, 15, 20)] }))
  ok(near(l[3].total, 11.6, 1e-6) && l[2].total > 10 && l[2].total < 10.6, `Länge: durchgehendes Via 1,6 mm, Sackloch ${(l[2].total - 10).toFixed(3)} mm`)
}

console.log('Autorouter')
{
  const b = base({ footprints: [fp('U1', [pad('1', 5, 10, 2)]), fp('U2', [pad('1', 25, 10, 2)])], vias: [via(15, 10, 2, BLIND)], tracks: [tr('F.Cu', 2, 5, 10, 15, 10)] })
  const d = exportDsn(b).text, name = viaName(b, 0.6, 0.3, viaLayers(b.vias[0], CU)), stack = d.slice(d.indexOf(`(padstack "${name}"`), d.indexOf('(attach off)', d.indexOf(`(padstack "${name}"`)))
  ok(name.startsWith('Via[0-1]_') && /circle F\.Cu/.test(stack) && /circle In1\.Cu/.test(stack) && !/In2|B\.Cu/.test(stack), 'Sackloch wird mit seinen Lagen übergeben')
  const back = importSes({ ...b, vias: [], tracks: [] }, `(session s (routes (resolution um 10) (network_out (net A (via "${name}" 150000 -100000) (via "${viaName(b, 0.6, 0.3)}" 200000 -100000)))))`)
  // zwei Sackloch-Vias an derselben Stelle sind zwei Vias; ein schon vorhandenes kommt nicht doppelt
  const at = (n: string) => `(via "${n}" 150000 -100000)`, low = viaName(b, 0.6, 0.3, ['In2.Cu', 'B.Cu']), twice = importSes(b, `(session s (routes (resolution um 10) (network_out (net A ${at(name)} ${at(low)}))))`)
  ok(twice.vias === 1 && twice.board.vias.length === 2 && twice.board.vias[1].span?.join() === 'In2.Cu,B.Cu', 'übereinander gesetzte Sackloch-Vias bleiben beide erhalten')
  ok(back.board.vias.length === 2 && back.board.vias[0].span?.join() === BLIND.join() && !back.board.vias[1].span, 'und kommt mit ihnen zurück')
}

console.log(failed ? `\n${failed} Prüfung(en) fehlgeschlagen` : '\nSacklöcher und verdeckte Vias: alles in Ordnung')
process.exit(failed ? 1 : 0)
