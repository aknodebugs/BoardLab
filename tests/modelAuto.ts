// Automatische 3D-Modellzuordnung: Passprüfung über die Pads, Gehäusemaße im Namen, KiCad-Abgleich gegen eine selbst gebaute
// Mini-Bibliothek, Eintragen ins Projekt und Höhe aus dem EasyEDA-Modellnamen. Nur eigene, synthetische Daten.
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Board, Footprint, ModelRef, Pad } from '../src/core/model'
import { FIT, fitPads } from '../src/core/library/padFit'
import { bodyDims, dimsConflict, nameScore, transferModel } from '../src/core/library/modelChain'
import { matchKicad } from '../src/net/fpMatch'
import { applyAuto, autoCandidates, autoKey, type AutoModel } from '../src/renderer/src/modelAuto'
import { classify } from '../src/core/packages'
import { rotate } from '../src/core/geom'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }
const near = (a: number, b: number, e = 1e-6) => Math.abs(a - b) <= e

const pad = (num: string, x: number, y: number, w = 0.6, h = 0.9, type: Pad['type'] = 'smd'): Pad =>
  ({ num, type, shape: 'rect', at: { x, y }, local: { x, y }, rot: 0, size: { x: w, y: h }, rratio: 0, layers: ['F.Cu', 'F.Paste', 'F.Mask'], net: 0 }) as Pad
// SOIC-8-ähnlich: Pins 1–4 links von oben nach unten, 5–8 rechts von unten nach oben
const soic = (): Pad[] => [1, 2, 3, 4].map(i => pad(String(i), -2.7, -1.905 + (i - 1) * 1.27, 1.5, 0.6)).concat([5, 6, 7, 8].map(i => pad(String(i), 2.7, 1.905 - (i - 5) * 1.27, 1.5, 0.6)))
const moved = (ps: Pad[], rot: number, dx: number, dy: number) => ps.map(p => { const q = rotate(p.local, rot); return { ...p, local: { x: q.x + dx, y: q.y + dy }, at: { x: q.x + dx, y: q.y + dy }, size: rot % 180 ? { x: p.size.y, y: p.size.x } : p.size } })

console.log('=== Passprüfung über die Pads')
{
  const lib = soic()
  const f0 = fitPads(soic(), lib)
  ok(!!f0 && f0.rot === 0 && near(f0.shift.x, 0) && near(f0.shift.y, 0) && f0.exactShare === 1, 'gleiche Pads: Drehung 0, kein Versatz')
  const f1 = fitPads(moved(soic(), 90, 1.5, -2), lib)
  ok(!!f1 && f1.rot === 90 && near(f1.shift.x, 1.5) && near(f1.shift.y, -2), `um 90° gedreht und verschoben: erkannt (rot ${f1?.rot}, Versatz ${f1?.shift.x.toFixed(2)}/${f1?.shift.y.toFixed(2)})`)
  const one = soic(); one[0] = { ...one[0], local: { x: one[0].local.x - 0.25, y: one[0].local.y } }
  ok(!!fitPads(one, lib), 'ein Pad 0,25 mm daneben (7 von 8 genau): passt')
  const three = soic(); for (const k of [0, 1, 2]) three[k] = { ...three[k], local: { x: three[k].local.x - 0.25, y: three[k].local.y } }
  ok(!fitPads(three, lib), 'drei Pads 0,25 mm daneben: passt nicht (unter 80 % genau)')
  ok(!!fitPads(three, lib, FIT.shareKnown), '… gilt aber, wenn das Teil über seine LCSC-Nummer feststeht')
  const far = soic(); far[0] = { ...far[0], local: { x: far[0].local.x - 0.6, y: far[0].local.y } }
  ok(!fitPads(far, lib) && !fitPads(far, lib, FIT.shareKnown), 'ein Pad 0,6 mm daneben: passt nie (über 0,4 mm)')
  ok(!fitPads(soic().slice(0, 7), lib), 'andere Padzahl: passt nicht')
  const swapped = soic().map(p => ({ ...p, num: p.num === '1' ? '8' : p.num === '8' ? '1' : p.num }))
  const fs = fitPads(swapped, lib)
  ok(!fs || fs.exactShare < 1, 'Pins 1 und 8 vertauscht: keine volle Passung (Nummern zählen)')
  // Leistungsgehäuse: vier Pins genau, die Kühlfahne in anderer Größe und um 0,6 mm versetzt – Mitte liegt im anderen Pad
  const tab = (cx: number, w: number): Pad[] => [1, 2, 3, 4].map(i => pad(String(i), -2.7, -1.905 + (i - 1) * 1.27, 0.7, 1.2)).concat([pad('5', cx, 0, w, 4.2)])
  ok(!!fitPads(tab(1.2, 4.6), tab(0.6, 3.3)), 'Kühlfahne in anderer Größe, Mitte 0,6 mm versetzt: passt')
  const small = (cx: number): Pad[] => [pad('1', -1, 0, 0.6, 0.9), pad('2', cx, 0, 0.6, 0.9)]
  ok(!fitPads(small(1.6), small(1)), 'kleines Pad 0,6 mm versetzt: passt nicht (die Ausnahme gilt nur für große Pads)')
  // ohne Nummern (Befestigung o. Ä.): nur die Lage zählt
  const anon = soic().map(p => ({ ...p, num: '' }))
  ok(!!fitPads(moved(anon, 180, 0.3, 0), anon), 'ohne Padnummern: Lage reicht')
  const tht = soic().map(p => ({ ...p, type: 'thru' as const }))
  ok(!fitPads(tht, soic()), 'bedrahtete Pads gegen SMD-Pads an gleicher Stelle: passt nicht')
  const np = [...soic(), pad('', 0, 3, 1, 1, 'np_thru')]
  ok(!!fitPads(np, soic()), 'Befestigungsloch ohne Kupfer zählt nicht')
}

console.log('=== Gehäusemaße und Namen')
{
  ok(JSON.stringify(bodyDims('EasyEDA:WSON-12_L3.0-W3.0-P0.50-TL-EP-2')) === '[3,3]', 'EasyEDA „L3.0-W3.0" gelesen')
  ok(JSON.stringify(bodyDims('Package_DFN_QFN:DFN-12-1EP_3x4mm_P0.5mm_EP1.7x3.3mm')) === '[3,4]', 'KiCad „3x4mm" gelesen (nicht die Kühlfläche)')
  ok(JSON.stringify(bodyDims('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')) === '[3.9,4.9]', 'KiCad „3.9x4.9mm" gelesen')
  ok(dimsConflict('WSON-12_L3.0-W3.0-P0.50', 'DFN-12-1EP_3x4mm_P0.5mm') && !dimsConflict('WSON-12_L3.0-W3.0-P0.50', 'DFN-12-1EP_3x3mm_P0.45mm'), '3×3 gegen 3×4 widerspricht, 3×3 gegen 3×3 nicht')
  ok(!dimsConflict('C0603', 'C_0603_1608Metric') && !dimsConflict('LFPAK56-5_L4.9-W4.0', 'LFPAK56'), 'ohne Maßangabe auf einer Seite: kein Widerspruch')
  ok(nameScore('LFPAK56-5_L4.9-W4.0-P1.27-LS6.1-BR', 'LFPAK56') > nameScore('LFPAK56-5_L4.9-W4.0-P1.27-LS6.1-BR', 'PQFN-8-EP_6x5mm_P1.27mm_Generic'), 'Gehäusefamilie im Namen zählt mehr als zufällig gleiche Zahlen')
}

console.log('=== Modell auf das Bauteil übertragen')
{
  const m: ModelRef = { path: 'x.step', offset: [1, 2, 0.1], scale: [1, 1, 1], rotate: [0, 0, 30] }
  const t = transferModel(m, { rot: 90, shift: { x: 0.5, y: -0.25 }, worst: 0, exactShare: 1 })
  // Versatz y nach oben: (1, 2) → Platinensinn (1, −2), gedreht wie die Pads (geom.rotate), + Versatz, zurück y nach oben
  const c = rotate({ x: 1, y: -2 }, 90)
  ok(near(t.offset[0], c.x + 0.5) && near(t.offset[1], -(c.y - 0.25)) && near(t.offset[2], 0.1) && t.rotate[2] === -60, `Versatz und Drehung folgen der Passung (${t.offset.map(v => v.toFixed(2)).join('/')}, rz ${t.rotate[2]})`)
}

console.log('=== KiCad-Abgleich gegen eine Mini-Bibliothek')
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-kc-'))
  const fp = (name: string, pads: string, model: string) => `(footprint "${name}" (layer "F.Cu") (attr smd)\n${pads}\n(model "\${KICAD10_3DMODEL_DIR}/${model}" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))`
  const kpad = (n: string, x: number, y: number, w: number, h: number, layers = '"F.Cu" "F.Paste" "F.Mask"') => `(pad "${n}" smd rect (at ${x} ${y}) (size ${w} ${h}) (layers ${layers}))`
  const soicPads = soic().map(p => kpad(p.num, p.local.x, p.local.y, p.size.x, p.size.y)).join('\n')
  // LFPAK-ähnlich mit geteilter Kühlfläche (zwei Pads „5") und reinen Pastenöffnungen ohne Nummer
  const powerPads = [1, 2, 3, 4].map(i => kpad(String(i), -2.7, -1.905 + (i - 1) * 1.27, 0.7, 1.2)).join('\n') + '\n' + kpad('5', 0.6, -1, 3.3, 2) + '\n' + kpad('5', 0.6, 1, 3.3, 2) + '\n' + kpad('', 0.6, 0, 1, 1, '"F.Paste"')
  const files: [string, string, string][] = [
    ['Package_SO', 'SOIC-8_3.9x4.9mm_P1.27mm', soicPads],
    ['Package_SO', 'SOIC-8_5.3x5.3mm_P1.27mm', soicPads], // gleiche Pads, anderes Gehäuse
    ['Package_SO', 'SOIC-8_NoModel', soicPads], // Modell fehlt im Paket
    ['Package_TO_SOT_SMD', 'POWER-5', powerPads]
  ]
  for (const [lib, name, pads] of files) {
    mkdirSync(join(dir, 'kicad-footprints-master', lib + '.pretty'), { recursive: true })
    writeFileSync(join(dir, 'kicad-footprints-master', lib + '.pretty', name + '.kicad_mod'), fp(name, pads, `${lib}.3dshapes/${name}.step`))
    if (name !== 'SOIC-8_NoModel') { mkdirSync(join(dir, 'kicad-packages3D-master', lib + '.3dshapes'), { recursive: true }); writeFileSync(join(dir, 'kicad-packages3D-master', lib + '.3dshapes', name + '.step'), 'ISO-10303-21;') }
  }
  mkdirSync(join(dir, 'index'), { recursive: true })
  const padCount: Record<string, number> = { 'SOIC-8_3.9x4.9mm_P1.27mm': 8, 'SOIC-8_5.3x5.3mm_P1.27mm': 8, 'SOIC-8_NoModel': 8, 'POWER-5': 7 }
  writeFileSync(join(dir, 'index', 'footprints.json'), JSON.stringify({ v: 1, built: '', items: files.map(([lib, name]) => [lib, name, '', '', padCount[name], 0, `${lib}.3dshapes/${name}`, 1]) }))
  const item = (key: string, ref: string, lib: string, pads: Pad[]) => ({ key, ref, lib, pads: pads.map(p => ({ num: p.num, type: p.type, x: p.local.x, y: p.local.y, w: p.size.x, h: p.size.y })) })
  const powerOwn: Pad[] = [1, 2, 3, 4].map(i => pad(String(i), -2.7, -1.905 + (i - 1) * 1.27, 0.7, 1.2)).concat([pad('5', 0.9, 0, 4, 4.4)])
  const r = await matchKicad(dir, [
    item('a', 'U1', 'EasyEDA:SOIC-8_L4.9-W3.9-P1.27-LS6.0-BL', moved(soic(), 270, 2, 1)),
    item('b', 'U2', 'EasyEDA:SOP-8_L5.3-W5.3', soic()),
    item('c', 'U3', 'EasyEDA:Irgendwas', soic().slice(0, 6)),
    item('d', 'Q1', 'EasyEDA:POWER-5_L5.0-W6.0', powerOwn),
    item('e', 'TP1', 'EasyEDA:TP', [pad('1', 0, 0, 1, 1)])
  ])
  const a = r.a, b = r.b
  ok(!!a && a.id === 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm' && a.model.rotate[2] === -270 && near(a.model.offset[0], 2) && near(a.model.offset[1], -1), `gedrehtes SOIC: richtige Bauform, Drehung und Lage (${a?.id}, rz ${a?.model.rotate[2]}, ${a?.model.offset.slice(0, 2).map(v => v.toFixed(2)).join('/')})`)
  ok(!!b && b.id === 'Package_SO:SOIC-8_5.3x5.3mm_P1.27mm', `Gehäusemaße im Namen entscheiden zwischen gleichen Pads (${b?.id})`)
  ok(!Object.values(r).some(h => h?.id.endsWith('NoModel')), 'Bauform ohne Modelldatei wird nie gewählt')
  ok(r.c === null, 'andere Padzahl: kein Treffer')
  ok(!!r.d && r.d.id === 'Package_TO_SOT_SMD:POWER-5', `geteilte Kühlfläche und Pastenöffnungen: trotzdem erkannt (${r.d?.id})`)
  ok(r.e === null, 'ein einzelnes Pad ohne passenden Namen: kein Treffer (Lage beweist nichts)')
  ok(existsSync(join(dir, 'online', 'padsig-v3.json')), 'gelesene Bauformen werden für den nächsten Abgleich gemerkt')
}

console.log('=== Ins Projekt eintragen')
{
  const fpOf = (ref: string, extra: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: 'EasyEDA:SOIC-8', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: soic(), graphics: [], localGraphics: [], texts: [], models: [], props: { LCSC: 'C1' }, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...extra }) as Footprint
  const own: ModelRef = { path: 'eigen.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }
  const board = { footprints: [fpOf('U1'), fpOf('U2'), fpOf('U3', { dnp: true }), fpOf('U4', { models: [own] })] } as unknown as Board
  const cands = autoCandidates(board, () => false)
  ok(cands.map(f => f.ref).join() === 'U1,U2', 'gesucht wird nur für bestückte Bauteile ohne Modell')
  const kc: ModelRef = { path: 'kicad.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }
  const found = new Map<string, AutoModel>([[autoKey(cands[0]), { model: kc, src: 'kicad', detail: '' }]])
  const b1 = applyAuto(board, found)
  ok(b1.footprints[0].models[0] === kc && b1.footprints[1].models[0] === kc && b1.footprints[2].models[0] === kc && b1.footprints[3].models[0] === own, 'gleicher Bauteiltyp: einmal gesucht, bei allen eingetragen (auch nicht bestückt, für den STEP-Export); eigenes Modell unberührt')
  ok(applyAuto(b1, found) === b1, 'nichts Neues: Projekt bleibt unverändert (keine Endlosschleife)')
  const ee: ModelRef = { path: 'easyeda:' + '0'.repeat(32), offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }
  const b2 = applyAuto(b1, new Map([[autoKey(cands[0]), { model: ee, src: 'easyeda', detail: '' }]]))
  ok(b2.footprints[0].models[0] === ee && b2.footprints[3].models[0] === own, 'Herstellermodell ersetzt das vorher eingetragene KiCad-Modell, nie ein eigenes')
}

console.log('=== Höhe aus dem Namen des EasyEDA-Modells')
{
  const cap = (props: Record<string, string>) => ({ ref: 'C1', value: '', lib: 'EasyEDA:CAP-TH_BD12.5-P5.00-D0.6-FD', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [pad('1', -2.5, 0, 1.6, 1.6, 'thru'), pad('2', 2.5, 0, 1.6, 1.6, 'thru')], graphics: [], localGraphics: [], texts: [], models: [], props, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true }) as unknown as Footprint
  const with3d = classify(cap({ '3D Model Title': 'CAP-TH_D12.5-H20.0-P5.00' })), without = classify(cap({}))
  ok(with3d.h === 20, `„…-H20.0-…" im Modellnamen: Körper 20 mm hoch (ohne: ${without.h} mm)`)
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
