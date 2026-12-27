// Dateien mit unbrauchbaren Maßen (keine Zahl, unendlich, weiter als 3 m): Die Platine geht auf, die Teile fehlen und sind
// genannt, die Rechenkerne laufen.   npx tsx tests/usable.ts   (PADS und P-CAD: tests/pads.ts und tests/pcad.ts)
import { importBoard } from '../src/core/importBoard'
import { dropEmptyPours, dropUnusable, trimSpecs } from '../src/core/import/usable'
import { loadProject, saveProject } from '../src/core/edit/project'
import { analyzeCopper } from '../src/core/edit/copper'
import { refillZones } from '../src/core/edit/pour'
import { realOf, turn360, wildTurn } from '../src/core/import/number'
import { demoKicadPcb } from '../src/core/demo'
import { runDrc } from '../src/core/drc'
import { defaultRules, rulesOf } from '../src/core/rules'
import type { Board } from '../src/core/model'

let failed = 0
const ok = (c: boolean, m: string) => { console.log(`${c ? '  ok  ' : '  FEHLER  '}${m}`); if (!c) failed++ }
const enc = (s: string) => new TextEncoder().encode(s)
const says = (b: Board) => b.warnings.filter(w => /^Unbrauchbare Maße/.test(w))
/** Datei lesen, Kupfer prüfen; Text der Meldung oder des Fehlers */
const run = (name: string, text: string): { b?: Board; msg: string } => { try { const b = importBoard(name, enc(text)); analyzeCopper(b, 0.2); return { b, msg: says(b).join(' ') } } catch (e) { return { msg: 'FEHLER ' + (e as Error).message } } }

console.log('Je Format: Leiterbahn, Breite, Via, Umriss und Kupferfläche mit unbrauchbarer Zahl, daneben eine Fläche ohne Füllung')
type V = number | string
/** Zahl an einer Stelle der Datei: gut oder schlecht */
interface Bad { end?: V; width?: V; via?: V; edge?: V; pour?: V }
const mil = (v: V) => typeof v === 'number' && v < 1e6 ? `${v / 0.0254}mil` : `${v}mil`
/** Zahl für EasyEDA (Einheit je mm), auch als Text wie 1e400 */
const per = (v: V, k: number) => typeof v === 'number' ? v < 1e6 ? +(v / k).toFixed(4) : v : v
const FORMATS: Record<string, (b: Bad) => [string, string]> = {
  KiCad: b => ['a.kicad_pcb', `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "A") (net 2 "GND")
    (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts")) ${b.edge === undefined ? '' : `(gr_line (start 10 10) (end ${b.edge} 10) (stroke (width 0.1) (type solid)) (layer "Edge.Cuts"))`}
    (segment (start 5 5) (end 20 5) (width 0.2) (layer "F.Cu") (net 1)) (segment (start 5 5) (end ${b.end ?? 9} 5) (width ${b.width ?? 0.2}) (layer "F.Cu") (net 1)) (via (at 30 20) (size 0.6) (drill 0.3) (layers "F.Cu" "B.Cu") (net 2)) (via (at 12 20) (size ${b.via ?? 0.6}) (drill 0.3) (layers "F.Cu" "B.Cu") (net 2))
    ${['F.Cu', 'B.Cu'].map((l, i) => `(zone (net 2) (net_name "GND") (layer "${l}") (hatch edge 0.5) (connect_pads (clearance 0.3)) (min_thickness 0.25) (fill yes (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon (pts (xy 2 2) (xy ${i && b.pour !== undefined ? b.pour : 38} 2) (xy 38 28) (xy 2 28))))`).join('')})`],
  EAGLE: b => { const wire = (x: V, w: V) => `<wire x1="5" y1="5" x2="${x}" y2="5" width="${w}" layer="1"/>`, edge = (l: V[]) => `<wire x1="${l[0]}" y1="${l[1]}" x2="${l[2]}" y2="${l[3]}" width="0" layer="20"/>`
    return ['a.brd', `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE eagle SYSTEM "eagle.dtd"><eagle version="9.6.2"><drawing><layers><layer number="1" name="Top"/><layer number="16" name="Bottom"/><layer number="20" name="Dimension"/></layers><board><plain>${[[0, 0, 40, 0], [40, 0, 40, 30], [40, 30, 0, 30], [0, 30, 0, 0], ...(b.edge === undefined ? [] : [[10, 10, b.edge, 10]])].map(edge).join('')}</plain><libraries/><elements/>
    <signals><signal name="A">${wire(20, 0.3)}${wire(b.end ?? 9, b.width ?? 0.3)}</signal><signal name="GND"><via x="30" y="20" extent="1-16" drill="0.3" diameter="0.6"/><via x="12" y="20" extent="1-16" drill="0.3" diameter="${b.via ?? 0.6}"/>${[1, 16].map(l => `<polygon width="0.3" layer="${l}"><vertex x="2" y="2"/><vertex x="${l > 1 && b.pour !== undefined ? b.pour : 38}" y="2"/><vertex x="38" y="28"/><vertex x="2" y="28"/></polygon>`).join('')}</signal></signals></board></drawing></eagle>`] },
  'EasyEDA Pro': b => { const row = (type: string, id: string, d: string) => JSON.stringify({ type, id }) + '||' + d + '|', J = JSON.stringify, m = (v: V) => per(v, 0.0254), line = (id: string, l: number, x: V, w: V, net = 'A') => row('LINE', id, `{"layerId":${l},"netName":"${net}","startX":200,"startY":-200,"endX":${x},"endY":-200,"width":${w}}`)
    return ['a.epru', ['{"type":"DOCHEAD"}||' + J({ docType: 'PCB', uuid: 'p', client: '' }) + '|', ...[[1, 'TOP'], [2, 'BOTTOM'], [11, 'OUTLINE']].map(([id, layerType]) => row('LAYER', `["LAYER",${id}]`, J({ layerId: id, layerType, use: true }))), row('POLY', 'rand', J({ layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1000, 0, 0] })), ...(b.edge === undefined ? [] : [line('e', 11, m(b.edge), 10, '')]),
      line('a', 1, 800, 10), line('b', 1, m(b.end ?? 9), m(b.width ?? 0.25)), ...[[1200, 24], [500, m(b.via ?? 0.6)]].map(([x, d], i) => row('VIA', 'v' + i, `{"netName":"GND","centerX":${x},"centerY":-700,"holeDiameter":12,"viaDiameter":${d}}`)),
      ...[1, 2].map(l => row('POUR', 'g' + l, `{"netName":"GND","layerId":${l},"width":10,"order":${l},"path":[[100,-100,"L",${l > 1 && b.pour !== undefined ? m(b.pour) : 1900},-100,1900,-900,100,-900,100,-100]],"pourType":{"pourType":"SOLID","fineness":0}}`))].join('\n')] },
  'EasyEDA Standard': b => { const m = (v: V) => per(v, 0.254), x = (v: V) => typeof v === 'number' && v < 1e6 ? 4000 + Number(m(v)) : v
    return ['a.json', JSON.stringify({ head: { docType: '3', editorVersion: '6.5.40', x: 4000, y: 3000 }, canvas: 'CA~1000~1000~#000000~yes~#FFFFFF~10~1000~1000~line~0.5~mm~1~45~visible~0.5~4000~3000~0~yes', layers: ['1~TopLayer~#FF0000~true~true~true~', '2~BottomLayer~#0000FF~true~false~true~', '10~BoardOutLine~#FF00FF~true~false~true~'], shape: [
      'TRACK~1~10~~4000 3000 4200 3000 4200 3100 4000 3100 4000 3000~g1~0', ...(b.edge === undefined ? [] : [`TRACK~1~10~~4020 3040 ${x(b.edge)} 3040~g9~0`]), 'TRACK~1~1~A~4020 3020 4060 3020~g2~0', `TRACK~${m(b.width ?? 0.25)}~1~A~4020 3020 ${x(b.end ?? 9)} 3020~g3~0`, 'VIA~4150~3070~2.4~GND~0.6~g5~0', `VIA~4050~3070~${m(b.via ?? 0.6)}~GND~0.6~g6~0`,
      ...[1, 2].map(l => `COPPERAREA~1~${l}~GND~M 4010 3010 L ${l > 1 && b.pour !== undefined ? x(b.pour) : 4190} 3010 L 4190 3090 L 4010 3090 Z~1~solid~g4${l}~spoke~none~~0~~2~1~1~0~yes`)] })] },
  Altium: b => { const rec = (k: string, o: Record<string, unknown>) => `|RECORD=${k}` + Object.entries(o).map(([a, v]) => `|${a}=${v}`).join(''), loop = (p: V[][]) => Object.fromEntries([...p, p[0]].flatMap(([x, y], i) => [[`KIND${i}`, 0], [`VX${i}`, mil(x)], [`VY${i}`, mil(y)]])), track = (x: V, w: V) => rec('Track', { LAYER: 'TOP', NET: 0, X1: mil(5), Y1: mil(5), X2: mil(x), Y2: mil(5), WIDTH: mil(w) }), via = (x: number, d: V) => rec('Via', { NET: 1, X: mil(x), Y: mil(20), DIAMETER: mil(d), HOLESIZE: mil(0.3), STARTLAYER: 'TOP', ENDLAYER: 'BOTTOM' })
    return ['a.PcbDoc', [rec('Board', { LAYER1NAME: 'Top Layer', LAYER1NEXT: 32, LAYER32NAME: 'Bottom Layer', LAYER32NEXT: 0, ...loop([[0, 0], ...(b.edge === undefined ? [] : [[b.edge, 0]]), [50, 0], [50, 40], [0, 40]]) }), rec('Net', { ID: 0, NAME: 'A' }), rec('Net', { ID: 1, NAME: 'GND' }), track(20, 0.3), track(b.end ?? 9, b.width ?? 0.3), via(30, 0.6), via(12, b.via ?? 0.6),
      ...['TOP', 'BOTTOM'].map((l, i) => rec('Polygon', { ID: i + 1, POLYGONTYPE: 'Polygon', HATCHSTYLE: 'Solid', LAYER: l, NET: 1, ...loop([[2, 2], [i && b.pour !== undefined ? b.pour : 40, 2], [40, 30], [2, 30]]) }))].join('\r\n')] }
}
for (const [name, make] of Object.entries(FORMATS)) {
  const good = run(...make({})), count = (b: Board) => [b.tracks.length, b.vias.length, b.pours?.length ?? 0, new Set(b.zones.filter(z => z.polys.length).map(z => z.layer)).size].join()
  ok(!!good.b && good.msg === '' && count(good.b) === '2,2,2,2', `${name}: gesunde Datei ohne Hinweis ${good.b ? count(good.b) : good.msg}`)
  const what: [keyof Bad, RegExp | null, string][] = [['end', /1 Leiterbahn\(en\)/, '1,2,2,2'], ['width', /1 Leiterbahn\(en\)/, '1,2,2,2'], ['via', /1 Via\(s\)/, '2,1,2,2'], ['pour', /1 Kupferfläche\(n\)/, '2,2,1,1'], ['edge', null, '2,2,2,2']]
  for (const [k, re, want] of what) {
    const wrong: string[] = []
    for (const v of [1e9, 1e300, '1e400', 'nan'] as V[]) {
      if (v === 'nan' && !/KiCad|EAGLE/.test(name)) continue // JSON kennt kein NaN; Altium schreibt Zahlen nie so
      const t0 = Date.now(), r = run(...make({ [k]: v })), size = r.b && Math.max(r.b.bbox.maxX - r.b.bbox.minX, r.b.bbox.maxY - r.b.bbox.minY)
      // Am Umriss genügt, dass die Platine heil bleibt und irgendein Hinweis die Kante nennt
      if (!r.b || count(r.b) !== want || !(re ? re.test(r.msg) : r.b.warnings.length > good.b!.warnings.length) || !(size! < 100) || Date.now() - t0 > 3000) wrong.push(`${v}: ${r.b ? count(r.b) + ' ' + size + ' ' : ''}${r.msg.slice(0, 160)}`)
    }
    ok(!wrong.length, `${name}, ${k} ${wrong.join(' | ')}`)
  }
}

console.log('Unbrauchbare Drehung')
{
  ok(realOf('-inf') === -1e9 && realOf('inf') === 1e9 && realOf('nan') === 1e9 && realOf('x', 3) === 3, '„-inf" behält sein Vorzeichen')
  ok(turn360(-90) === 270 && turn360(1e6) === 1e6 && [1e6, 5e7].every(wildTurn) && !wildTurn(720), 'zwischen 1e5 und 1e8 Grad: bleibt als Unzahl erkennbar, statt gefaltet zu werden')
  const part = (rot: string) => run('a.kicad_pcb', `(kicad_pcb (version 20221018) (generator test) (general (thickness 1.6)) (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (44 "Edge.Cuts" user)) (net 0 "") (net 1 "A") (gr_rect (start 0 0) (end 40 30) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
    (footprint "T:R" (layer "F.Cu") (at 10 10 ${rot}) (property "Reference" "R1") (attr smd) (pad "1" smd rect (at 1 0) (size 1 1) (layers "F.Cu") (net 1 "A"))))`)
  ok(['30', '-90', '720'].every(r => part(r).b?.footprints.length === 1 && !part(r).msg), 'übliche Drehungen bleiben')
  for (const r of ['-inf', 'nan', 'inf', '1e400']) ok(part(r).b?.footprints.length === 0 && /1 Bauteil\(e\)/.test(part(r).msg), `KiCad, Drehung ${r}: Teil fällt weg und wird genannt, statt still auf 280° zu stehen`)
  const pro = (angle: string) => { const J = JSON.stringify, row = (type: string, id: string, d: string) => J({ type, id }) + '||' + d + '|'
    return run('a.epru', ['{"type":"DOCHEAD"}||' + J({ docType: 'PCB', uuid: 'p', client: '' }) + '|', ...[[1, 'TOP'], [2, 'BOTTOM'], [11, 'OUTLINE']].map(([id, layerType]) => row('LAYER', `["LAYER",${id}]`, J({ layerId: id, layerType, use: true }))), row('POLY', 'rand', J({ layerId: 11, width: 10, path: ['R', 0, 0, 2000, 1000, 0, 0] })), row('COMPONENT', 'c', `{"layerId":1,"x":500,"y":-500,"angle":${angle},"attrs":{}}`)].join('\n')) }
  ok(pro('90').b?.footprints.length === 1 && pro('1e9').b?.footprints.length === 0 && /1 Bauteil/.test(pro('1e9').msg), 'EasyEDA Pro: ebenso, obwohl der Winkel beim Lesen auf 0–360° gefaltet wird')
}

console.log('Jede Art von Teil')
{
  const demo = (): Board => refillZones(importBoard('demo.kicad_pcb', enc(demoKicadPcb()))).board, base = demo(), n0 = base.warnings.length
  ok(dropUnusable(base) === base && base.warnings.length === n0, 'gesunde Platine bleibt, wie sie ist')
  const part = (f: (p: Board['footprints'][number]) => void) => (b: Board) => f(b.footprints[0]), P = { x: 1, y: 1 }
  const cases: [string, (b: Board) => void, RegExp][] = [
    ['Bogenmitte keine Zahl', b => { b.tracks.push({ layer: 'F.Cu', a: P, b: { x: 3, y: 1 }, m: { x: NaN, y: 2 }, w: 0.2, net: 1 }) }, /: Weggelassen sind 1 Leiterbahn\(en\)\./],
    ['Bogen mit riesigem Kreis', b => { b.tracks.push({ layer: 'F.Cu', a: P, m: { x: 3, y: 1 + 1e-9 }, b: { x: 2, y: 1 }, w: 0.2, net: 1 }) }, /1 Leiterbahn/],
    ['Via-Durchmesser', b => { b.vias.push({ at: P, d: Infinity, drill: 0.3, net: 1 }, { at: P, d: 0.6, drill: NaN, net: 1 }) }, /2 Via\(s\)/],
    ['Bauteil', part(f => { f.at = { x: 1e7, y: 0 } }), /1 Bauteil\(e\)/], ['Pad', part(f => { f.pads[0].size = { x: NaN, y: 1 } }), /1 Pad\(s\)/], ['Bohrung', part(f => { f.pads[0].drill = { d: 1e6 } }), /1 Pad\(s\)/], ['Text mit riesiger Breite', b => { b.texts.push({ layer: 'F.SilkS', text: 'x', at: P, rot: 0, size: 1, wscale: 1e9, thickness: 0.1, mirror: false }) }, /1 Text\(e\)/], ['Buchstabenumriss', b => { b.texts.push({ layer: 'F.SilkS', text: 'x', at: P, rot: 0, size: 1, thickness: 0.1, mirror: false, glyphs: { text: 'x', polys: [[P, { x: 1e9, y: 0 }, { x: 0, y: 1 }]] } }) }, /1 Text\(e\)/], ['Lackaufweitung am Pad', part(f => { f.pads[0].maskGrow = 2500 }), /1 Pad\(s\)/],
    ['Umrisspunkt', b => { b.outline[0].splice(1, 0, { x: 1e6, y: 0 }) }, /1 Punkt\(e\) des Platinenumrisses/], ['Zeichnung und Text', b => { b.graphics.push({ layer: 'F.SilkS', shape: { t: 'circle', c: P, r: Infinity, w: 0.1, fill: false } }); b.texts.push({ layer: 'F.SilkS', text: 'x', at: { x: 0, y: NaN }, rot: 0, size: 1, thickness: 0.1, mirror: false }) }, /1 Zeichnungselement\(e\), 1 Text\(e\)/],
    ['Füllung', b => { b.zones.push({ layer: 'F.Cu', net: 1, polys: [[P, { x: 2, y: 1 }, { x: 2, y: 2 }], [P, { x: Infinity, y: 1 }, { x: 2, y: 2 }]], holes: [[], []], filled: true }) }, /1 gefüllte Teilfläche\(n\)/], ['Sperrfläche', b => { b.pourCutouts = [{ layer: '*', poly: [P, { x: 1e6, y: 1 }, { x: 2, y: 2 }] }] }, /1 Sperrfläche/]
  ]
  for (const [name, change, re] of cases) {
    const b = structuredClone(base); change(b); dropUnusable(b); let err = ''; try { analyzeCopper(b, 0.2) } catch (e) { err = (e as Error).message }
    ok(!err && says(b).length === 1 && re.test(says(b)[0]) && [b.bbox.minX, b.bbox.maxX].every(v => Math.abs(v) < 1e3), `${name}: ${err || says(b)[0]?.slice(60, 130)}`)
    dropUnusable(b); ok(says(b).length === 1, `${name}: beim zweiten Mal nichts mehr zu tun`)
  }
  { // Eine Fläche fällt weg: Die Füllung der anderen zeigt weiter auf ihre Vorgabe
    const b = structuredClone(base), p = b.pours?.[0] ?? { layer: 'F.Cu', net: 1, outline: [P, { x: 5, y: 1 }, { x: 5, y: 5 }], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief' as const, thermalGap: 0.3, spokeWidth: 0.3, removeIslands: true, priority: 0 }
    const poly = [P, { x: 2, y: 1 }, { x: 2, y: 2 }]; b.pours = [{ ...p, outline: [P, { x: NaN, y: 0 }, P] }, { ...p, priority: 7 }]; b.zones = [{ layer: 'F.Cu', net: 1, polys: [poly], filled: true, pour: 0 }, { layer: 'F.Cu', net: 1, polys: [poly], filled: true, pour: 1 }]
    dropEmptyPours(dropUnusable(b)); ok(b.pours!.length === 1 && b.zones.length === 2 && b.zones[0].pour === undefined && b.pours![b.zones[1].pour!].priority === 7 && /1 Kupferfläche\(n\)/.test(says(b)[0]), 'weggefallene Kupferfläche: Verweise der Füllungen stimmen')
  }
  const b = structuredClone(base); b.tracks.push({ layer: 'F.Cu', a: P, b: { x: 1e12, y: 1 }, w: 0.2, net: 1 }); b.vias.push({ at: P, d: 1e5, drill: 0.3, net: 1 })
  const r = loadProject(saveProject(b)); ok(r.tracks.length === base.tracks.length && /1 Leiterbahn\(en\), 1 Via\(s\)/.test(says(r).join()) && !says(loadProject(saveProject(base))).length, '.boardlab: beim Öffnen geprüft, gesunde Datei ohne Hinweis')
  analyzeCopper(r, 0.2)
  // Eine verirrte Zahl darf die Regelprüfung nicht aufhalten: 90 m lange Linie, Bahn und 5 m großes Via; Vorgaben von 25 km
  const wild = structuredClone(base), t0 = Date.now()
  wild.graphics.push({ layer: 'F.SilkS', shape: { t: 'line', a: P, b: { x: 9e4, y: 9e4 }, w: 0.1 } }); wild.tracks.push({ layer: 'F.Cu', a: P, b: { x: 9e4, y: 9e4 }, w: 0.2, net: 1 }); wild.vias.push({ at: P, d: 5000, drill: 0.3, net: 1 })
  wild.maskExpansion = 2.5e7; wild.rules = { ...rulesOf(base), edge: 2.5e7, classes: [{ name: 'K', nets: ['A'], clearance: 1e8, trackWidth: 0.3, current: 150 }], netCurrent: { A: 150 } }
  trimSpecs(dropUnusable(wild)); runDrc(wild)
  ok(Date.now() - t0 < 8000 && /1 Leiterbahn\(en\), 1 Via\(s\), 1 Zeichnungselement/.test(says(wild).join()), `90 m, 5 m und 25 km: weggelassen und genannt, Regelprüfung in ${Date.now() - t0} ms`)
  ok(wild.maskExpansion === undefined && wild.rules.edge === defaultRules(wild).edge && wild.rules.classes[0].clearance === undefined && wild.rules.classes[0].trackWidth === 0.3 && wild.rules.classes[0].current === 150 && wild.rules.netCurrent!.A === 150 && wild.warnings.filter(w => /^Unbrauchbare Vorgaben.*Bei 3 /.test(w)).length === 1, 'unbrauchbare Regelwerte: üblicher Wert statt 25 km, Ströme bleiben')
  const ok1 = structuredClone(base); ok1.rules = { ...rulesOf(base), classes: [{ name: 'HV', nets: ['A'], clearance: 14 }] }; const n1 = ok1.warnings.length; trimSpecs(ok1); ok(ok1.warnings.length === n1 && ok1.rules.classes[0].clearance === 14, 'große, aber echte Abstände bleiben')
}

console.log('Beschädigte Kennungen')
{
  const rec = (k: string, o: Record<string, unknown>) => `|RECORD=${k}` + Object.entries(o).map(([a, v]) => `|${a}=${v}`).join(''), edge = [[0, 0], [50, 0], [50, 40], [0, 40]], loop = Object.fromEntries([...edge, edge[0]].flatMap(([x, y], i) => [[`KIND${i}`, 0], [`VX${i}`, `${x / 0.0254}mil`], [`VY${i}`, `${y / 0.0254}mil`]]))
  const r = run('a.PcbDoc', [rec('Board', { LAYER1NAME: 'Top Layer', LAYER1NEXT: 32, LAYER32NAME: 'Bottom Layer', LAYER32NEXT: 0, ...loop }), rec('Net', { ID: '1e308', NAME: 'X' }), rec('Net', { ID: 1, NAME: 'GND' }), rec('Track', { LAYER: 'TOP', NET: 1, X1: '200mil', Y1: '200mil', X2: '900mil', Y2: '200mil', WIDTH: '10mil' })].join('\r\n'))
  ok(!!r.b && r.b.nets.length === 3 && r.b.nets[r.b.tracks[0]?.net] === 'GND', `Altium-Netz mit der Kennung 1e308: Platine geht auf, Netze stimmen ${r.b ? r.b.nets.join() : r.msg}`)
}

console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen ok')
process.exit(failed ? 1 : 0)
