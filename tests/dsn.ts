// Autorouter-Übergabe prüfen:  npx tsx tests/dsn.ts [echte Platinen ...]
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { importBoard } from '../src/core/importBoard'
import { demoKicadPcb } from '../src/core/demo'
import { exportDsn, importSes, viaName } from '../src/core/export/dsn'
import { parseSExpr, type SExpr } from '../src/core/sexpr'
import { checkLayout } from '../src/core/edit/copper'
import { removeItems } from '../src/core/edit/edit'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const tree = (t: string) => parseSExpr(t.replace(/\(\s*string_quote[^)]*\)/g, ''))[0] as SExpr[]
const kids = (e: SExpr[], n: string) => e.filter((c): c is SExpr[] => Array.isArray(c) && c[0] === n)
const balanced = (t: string) => { let d = 0, inq = false; for (const c of t.replace(/\(string_quote "\)/, '')) { if (c === '"') inq = !inq; else if (!inq) { if (c === '(') d++; else if (c === ')') { d--; if (d < 0) return false } } } return d === 0 && !inq }

const fpText = (ref: string, x: number, n1: number, n2: number) => `  (footprint "R:R" (layer "F.Cu") (at ${x} 10)
    (fp_text reference "${ref}" (at 0 -1.2) (layer "F.SilkS") (effects (font (size 0.8 0.8) (thickness 0.12))))
    (pad "1" smd rect (at -1 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask") (net ${n1} "${' ABC'[n1]}"))
    (pad "2" smd rect (at 1 0) (size 0.8 0.9) (layers "F.Cu" "F.Mask") (net ${n2} "${' ABC'[n2]}")))`
const mini = importBoard('Mini.kicad_pcb', new TextEncoder().encode(`(kicad_pcb (version 20221018) (generator test)
  (general (thickness 1.6))
  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (37 "F.SilkS" user) (39 "F.Mask" user) (44 "Edge.Cuts" user))
  (net 0 "") (net 1 "A") (net 2 "B") (net 3 "C")
${fpText('R1', 10, 1, 2)}
${fpText('R2', 20, 2, 3)}
${fpText('R3', 15, 3, 1).replace('(at 15 10)', '(at 15 13)')}
  (segment (start 11 10) (end 15 10) (width 0.25) (layer "F.Cu") (net 2))
  (segment (start 15 10) (end 19 10) (width 0.25) (layer "F.Cu") (net 2))
  (gr_rect (start 5 5) (end 25 16) (stroke (width 0.1) (type solid)) (fill none) (layer "Edge.Cuts"))
)`))

console.log('DSN schreiben')
const d = exportDsn(mini)
const t = tree(d.text)
ok(balanced(d.text) && t[0] === 'pcb', 'Datei ist wohlgeformt')
const st = kids(t, 'structure')[0], lib = kids(t, 'library')[0], nw = kids(t, 'network')[0], wr = kids(t, 'wiring')[0]
ok(kids(st, 'layer').map(l => l[1]).join() === 'F.Cu,B.Cu' && kids(st, 'boundary').length === 1 && kids(st, 'via').length === 1, 'Lagen, Umriss und Via-Vorgabe')
const bnd = (kids(kids(st, 'boundary')[0], 'path')[0]).slice(3).map(Number)
ok(Math.min(...bnd.filter((_, i) => i % 2 === 0)) === 5000 && Math.max(...bnd.filter((_, i) => i % 2 === 0)) === 25000 && Math.min(...bnd.filter((_, i) => i % 2 === 1)) === -16000, 'Maße in µm, y nach oben gedreht')
ok(kids(lib, 'image').length === 3 && kids(lib, 'image').every(i => kids(i, 'pin').length === 2), 'je Bauteil ein Bild mit seinen Pins')
const pin1 = kids(kids(lib, 'image')[0], 'pin')[0]
ok(pin1[2] === '1' && Number(pin1[3]) === -1000 && Number(pin1[4]) === 0, 'Pin-Lage relativ zum Bauteil')
ok(kids(lib, 'padstack').some(p => String(p[1]).startsWith('Via[0-1]_')) && kids(lib, 'padstack').filter(p => String(p[1]).startsWith('Pad_')).length === 1, 'gleiche Pads teilen sich eine Beschreibung, Via ist beschrieben')
const nets = kids(nw, 'net')
ok(nets.length === 3 && nets.find(n => n[1] === 'B')!.flat(3).join(' ').includes('R1-2') && nets.find(n => n[1] === 'B')!.flat(3).join(' ').includes('R2-1'), 'Netze mit ihren Pins')
ok(kids(nw, 'class').length === 1 && kids(wr, 'wire').length === 2 && kids(wr, 'wire').every(w => w.flat(3).includes('protect')), 'eine Netzklasse; vorhandene Leiterbahnen stehen geschützt drin')
ok(kids(tree(exportDsn(mini, { keepWiring: false, pourAsPlane: true }).text), 'wiring')[0].length === 1, 'ohne „behalten" bleibt die Verdrahtung leer')
const cls = exportDsn({ ...mini, rules: { fab: 'jlc-2l-1oz', clearance: 0.2, trackWidth: 0.25, viaDrill: 0.3, viaDia: 0.6, edge: 0.3, classes: [{ name: 'Power', nets: ['A'], trackWidth: 0.8, clearance: 0.3 }] } })
const cl = kids(kids(tree(cls.text), 'network')[0], 'class')
ok(cl.length === 2 && cl.some(c => c.includes('A') && c.flat(4).join(' ').includes('width 800')), 'Netzklassen mit eigener Breite kommen als eigene Klasse')
const pour = { ...mini, pours: [{ layer: 'F.Cu', net: 3, outline: [{ x: 5, y: 5 }, { x: 25, y: 5 }, { x: 25, y: 16 }, { x: 5, y: 16 }], clearance: 0.2, edgeClearance: 0.3, minWidth: 0.2, connect: 'relief' as const, thermalGap: 0.25, spokeWidth: 0.4, removeIslands: true, priority: 0 }] }
const pl = exportDsn(pour), plT = kids(tree(pl.text), 'structure')[0]
ok(pl.planes.join() === 'C' && pl.nets === 3 && kids(plT, 'plane').length === 1 && kids(plT, 'plane')[0][1] === 'C' && !exportDsn(pour, { keepWiring: true, pourAsPlane: false }).text.includes('(plane'), 'Kupferfläche geht als Versorgungsfläche mit, das Netz bleibt dabei')
const inner = exportDsn({ ...mini, rules: { fab: 'jlc-2l-1oz', clearance: 0.2, trackWidth: 0.25, viaDrill: 0.3, viaDia: 0.3, edge: 0.3, classes: [{ name: 'Netz', nets: ['A', 'B'], clearance: 3, inner: 1.2 }] } })
ok(inner.text.includes('(clearance 3000) (clearance 1200 (type wire_wire') && inner.rules.viaDia === 0.6 && inner.text.includes('_600:300_um'), 'Abstand innerhalb einer Klasse als eigene Paare; Via ohne Restring wird angehoben')
ok(exportDsn({ ...mini, rules: { ...inner.rules, classes: [{ name: 'Netz', nets: ['A', 'B'], clearance: 1.5, inner: 3 }] } }).text.includes('(clearance 1500) (clearance 3000 (type wire_wire'), 'innerhalb der Klasse mehr Abstand als nach außen: steht auch drin')
{
  // Sperrbereiche, Kupfer ohne Netz und Langloch
  const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
  const slot = { ...mini.footprints[0], ref: 'H1', pads: [{ ...mini.footprints[0].pads[0], type: 'np_thru' as const, at: { x: 7, y: 14 }, rot: 0, drill: { d: 1, w: 3 }, layers: [], net: 0 }] }
  const b = { ...mini, footprints: [...mini.footprints, slot], pourCutouts: [
    { layer: '*', poly: box(6, 6, 8, 8), keepout: true }, { layer: 'B.Cu', poly: box(10, 6, 12, 8), bans: ['via' as const] }, { layer: 'F.Cu', poly: box(14, 6, 16, 8) }, { layer: 'F.Cu', poly: box(18, 6, 20, 8), bans: ['part' as const] }
  ], graphics: [...mini.graphics, { layer: 'B.Cu', shape: { t: 'line' as const, a: { x: 22, y: 7 }, b: { x: 24, y: 7 }, w: 0.5 } }] }
  const s = kids(tree(exportDsn(b).text), 'structure')[0], ko = kids(s, 'keepout').map(k => kids(k, 'polygon')[0]).filter(Boolean), vk = kids(s, 'via_keepout').map(k => kids(k, 'polygon')[0])
  const span = (k: SExpr[], i: 0 | 1) => { const v = k.slice(3).map(Number).filter((_, n) => n % 2 === i); return Math.max(...v) - Math.min(...v) }
  ok(ko.filter(k => k[1] === 'signal' && span(k, 0) === 2000 && span(k, 1) === 2000).length === 1, 'Sperrbereich auf allen Lagen: keepout')
  ok(vk.length === 1 && vk[0][1] === 'B.Cu', 'nur Vias verboten: via_keepout auf der Lage')
  ok(ko.length === 3, 'Aussparungen nur für Flächen oder Bauteile sperren nichts')
  ok(ko.some(k => k[1] === 'B.Cu' && span(k, 0) === 2500 && span(k, 1) === 500), 'Kupferzeichnung ohne Netz: gesperrt')
  ok(ko.some(k => k[1] === 'signal' && Math.abs(span(k, 0) - span(k, 1)) === 2000), 'Langloch: Sperrfläche in seiner Form statt als Kreis')
}
ok(exportDsn(mini).rules.trackWidth === 0.25 && exportDsn(mini).rules.clearance >= 0.15, 'ohne eigene Regeln wird so breit verlegt wie bisher, nicht an der Fertigungsgrenze')

console.log('SES einlesen')
const via = viaName(mini, 0.6, 0.3)
const ses = (wires: string) => `(session Mini.ses
  (base_design Mini.dsn)
  (placement (resolution um 10) (component B_R1 (place R1 100000 -100000 front 0)))
  (was_is)
  (routes
    (resolution um 10)
    (parser (string_quote ") (host_cad "BoardLab") (host_version "1"))
    (library_out (padstack "${via}" (shape (circle F.Cu 6000 0 0)) (shape (circle B.Cu 6000 0 0)) (attach off)))
    (network_out
${wires}
    )
  )
)`
const sesText = ses(`      (net A
        (wire (path B.Cu 2500 90000 -100000 90000 -130000 160000 -130000))
        (via "${via}" 90000 -100000)
        (via "${via}" 160000 -130000)
      )
      (net B
        (wire (path F.Cu 2500 110000 -100000 150000 -100000))
        (wire (path F.Cu 2500 150000 -100000 190000 -100000))
      )
      (net C (wire (path F.Cu 2500 210000 -100000 210000 -145000 140000 -145000 140000 -130000)))
      (net Fremd (wire (path F.Cu 2500 0 0 10 10)))`)
const r = importSes(mini, sesText)
ok(r.tracks === 5 && r.vias === 2 && r.nets === 3 && r.unknownNets.join() === 'Fremd', 'neue Leiterbahnen und Vias gelesen, vorhandene nicht verdoppelt, fremdes Netz gemeldet')
ok(r.board.tracks.length === 7 && r.board.vias[0].d === 0.6 && r.board.vias[0].drill === 0.3 && r.board.vias[0].at.y === 10 && r.board.tracks.some(t => t.layer === 'B.Cu' && t.net === 1 && t.a.y === 10 && t.b.y === 13), 'Maße und Lage zurückgerechnet (y wieder nach unten), Via-Größe aus dem Namen')
const before = checkLayout(mini), after = checkLayout(r.board)
ok(before.airwires.length === 2 && after.airwires.length === 0 && after.clashes.filter(c => c.short).length === 0, `Luftlinien ${before.airwires.length} → ${after.airwires.length}, kein Kurzschluss`)
const fresh = importSes(mini, sesText, { keepWiring: false })
ok(fresh.board.tracks.length === 7 && fresh.tracks === 7 && checkLayout(fresh.board).airwires.length === 0, 'ohne „behalten" ersetzt die Session die Verdrahtung der verlegten Netze')
const part = importSes(removeItems(mini, [{ k: 'track', i: 0 }]), ses('      (net B (wire (path F.Cu 2500 110000 -100000 150000 -100000)))'), { keepWiring: false })
ok(part.board.tracks.length === 1, 'ersetzt wird nur, was der Router für das Netz liefert')
const mm = importSes(mini, sesText.replace(/(-?\d{4,})/g, m => String(Number(m) / 10)).replace(/\(resolution um 10\)/g, '(resolution mm 1000)'))
ok(mm.board.tracks.some(t => t.layer === 'B.Cu' && Math.abs(t.b.y - 13) < 1e-6), 'andere Einheit und Auflösung werden umgerechnet')
let threw = ''; try { importSes(mini, '(pcb x)') } catch (e) { threw = (e as Error).message }
ok(/keine Specctra-Session/.test(threw), 'falsche Datei wird abgelehnt')

ok((() => { try { importSes(mini, sesText.slice(0, -40)); return '' } catch (e) { return (e as Error).message } })().includes('abgeschnitten'), 'abgeschnittene Session wird abgelehnt')

console.log('Namen')
{
  const as = (refs: string[], nets = mini.nets) => ({ ...mini, nets, footprints: mini.footprints.map((f, i) => ({ ...f, ref: refs[i] })) })
  const pinsOf = (b: typeof mini) => exportDsn(b).text.split('\n').filter(l => /\(pins /.test(l)).flatMap(l => l.trim().slice(6, -1).split(' '))
  const twice = pinsOf(as(['R1', 'R1', 'R1@2']))
  ok(twice.length === 6 && new Set(twice).size === 6, `gleiche Bezeichner: jeder Pin gehört zu genau einem Netz (${twice.join(' ')})`)
  ok(pinsOf(as(['MH-1', 'MH-2', 'R3'])).join(' ') === '"MH-1"-1 R3-2 "MH-1"-2 "MH-2"-1 "MH-2"-2 R3-1', `Bindestrich im Bezeichner steht in Anführungszeichen (${pinsOf(as(['MH-1', 'MH-2', 'R3'])).join(' ')})`)
  // Anführungszeichen im Netznamen gibt es in der Übergabe nicht; die Antwort gehört trotzdem zum richtigen Netz
  const odd = as(['R1', 'R2', 'R3'], ['', '5V "roh"', "5V 'roh'", 'C']), names = kids(kids(tree(exportDsn(odd).text), 'network')[0], 'net').map(n => String(n[1]))
  ok(new Set(names).size === 3, `Netznamen bleiben verschieden (${names.join(' | ')})`)
  const back = importSes(odd, ses(names.map((n, i) => `      (net "${n}" (wire (path B.Cu 2500 ${10000 * i} -100000 ${10000 * i} -130000)))`).join('\n')))
  ok(!back.unknownNets.length && back.board.tracks.slice(-3).map(t => t.net).join() === '1,2,3', 'Bahnen kommen am Netz mit Anführungszeichen wieder an')
}

console.log('Größere Platinen')
const files: [string, Uint8Array][] = [['Demo.kicad_pcb', new TextEncoder().encode(demoKicadPcb())], ...process.argv.slice(2).map(f => [basename(f), new Uint8Array(readFileSync(f))] as [string, Uint8Array])]
for (const [name, data] of files) {
  const b = importBoard(name, data), t0 = Date.now(), x = exportDsn(b), tr = tree(x.text)
  const lb = kids(tr, 'library')[0], pinsOut = kids(lb, 'image').reduce((n, i) => n + kids(i, 'pin').length, 0)
  const refs = new Set(kids(kids(tr, 'network')[0], 'net').flatMap(n => kids(n, 'pins')[0].slice(1).map(String)))
  const known = new Set(kids(lb, 'image').flatMap(i => kids(i, 'pin').map(p => String(i[1]).slice(2) + '-' + p[2])))
  console.log(`  ${name}: ${x.nets} Netze, ${x.pins} Pins, ${kids(lb, 'padstack').length} Pad-Formen, ${(x.text.length / 1024).toFixed(0)} kB in ${Date.now() - t0} ms${x.planes.length ? ', über Fläche ' + x.planes.join(', ') : ''}`)
  ok(balanced(x.text) && pinsOut === x.pins && [...refs].every(r => known.has(r)), `${name}: wohlgeformt, jeder Netz-Pin gehört zu einem Bauteil-Pin`)
  ok(importSes(b, `(session s (routes (resolution um 10) (network_out)))`).board === b, `${name}: leere Session ändert nichts`)
}
console.log(failed ? `\n${failed} FEHLER` : '\nalle Prüfungen bestanden')
process.exit(failed ? 1 : 0)
