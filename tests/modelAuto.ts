// Automatische 3D-Modellzuordnung: Passprüfung über die Pads, Gehäusemaße im Namen, KiCad-Abgleich gegen eine selbst gebaute
// Mini-Bibliothek, Eintragen ins Projekt und Höhe aus dem EasyEDA-Modellnamen. Nur eigene, synthetische Daten.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Board, Footprint, ModelRef, Pad } from '../src/core/model'
import { contactPads, FIT, fitPads, fitShared, partPads } from '../src/core/library/padFit'
import { bodyDims, dimsConflict, nameScore, poleNumbers, transferModel, type Shape3 } from '../src/core/library/modelChain'
import { matchKicad } from '../src/net/fpMatch'
import { applyAuto, autoKey, redrawnModel, wantsModel, type AutoModel } from '../src/renderer/src/modelAuto'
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
  // Drehung steht nicht fest: andere Padnamen auf einer symmetrischen Anordnung
  const named = soic().map(p => ({ ...p, num: 'P' + p.num }))
  ok(!fitPads(named, lib) && fitPads(named, lib, FIT.share, true)?.sure === false && fitPads(soic(), lib)?.sure === true, 'andere Padnamen, um 180° drehbar: nur auf ausdrücklichen Wunsch und als unsicher gekennzeichnet')
  const lop = named.slice(0, 7)
  ok(fitPads(lop, soic().slice(0, 7))?.sure === true, 'andere Padnamen, aber nur eine Lage passt: Drehung steht fest')
}

console.log('=== Umgezeichnete Bauform eines bekannten Teils')
{
  const lib = soic(), few = [lib[0], lib[1], lib[6]]
  ok(!fitPads(few, lib) && fitShared(few, lib, 1)?.rot === 0, 'unbenutzte Pads entfernt: Die übrigen legen die Lage fest')
  const turned = fitShared(moved(few, 270, 1, 2), lib, 1)
  ok(turned?.rot === 270 && near(turned.shift.x, 1) && near(turned.shift.y, 2), 'auch gedreht und verschoben')
  const cut = soic().map((p, i) => i === 5 || i === 7 ? { ...p, at: { x: p.at.x - 0.7, y: p.at.y }, local: { x: p.local.x - 0.7, y: p.local.y } } : p)
  ok(!!fitShared(cut, lib, 0.7) && !fitShared(cut, lib, 1), 'zwei Pads verändert: 75 % genügen nur, wenn weniger verlangt ist')
  ok(!fitShared(lib.slice(0, 2), lib, 0) && !fitShared(soic().map(p => ({ ...p, num: '' })), lib, 0), 'zwei Pads oder Pads ohne Nummern: keine Aussage')
  const f = (name: string, pads: Pad[]) => ({ ref: 'U1', lib: name, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads, models: [{ path: 'easyeda:' + 'a'.repeat(32), offset: [0.1, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }] }) as unknown as Footprint
  const std = f('EasyEDA:DFN-8_L3.1-W3.1', lib)
  ok(near(redrawnModel(f('EasyEDA:DFN-8_L3.1-W3.1', cut), std)!.offset[0], 0.1) && redrawnModel(f('EasyEDA:SOIC-8', cut), std) === null && !!redrawnModel(f('EasyEDA:SOIC-8', few), std), 'gleicher Name: 70 % gemeinsame Pads; anderer Name: alle eigenen Pads müssen passen')
}

console.log('=== Pads zusammenfassen')
{
  const via = (x: number, y: number) => ({ ...pad('9', x, y, 0.5, 0.5, 'thru'), layers: ['F.Cu', 'B.Cu'] })
  const paste = { ...pad('', 0.4, 0, 0.8, 0.8), layers: ['F.Paste'] }
  const ep = contactPads([...soic(), pad('9', 0, 0, 2.4, 3), via(-0.6, -1), via(0.6, 1), paste, pad('', 5, 5, 3, 3, 'np_thru')])
  ok(ep.length === 9 && ep[8].type === 'smd' && near(ep[8].size.x, 2.4), 'Kühlfläche mit Wärme-Vias ist ein Pad, Pastenöffnung und Schraubloch zählen nicht')
  ok(contactPads([pad('2', -3, 0, 1, 1), pad('2', 3, 0, 2, 4)]).length === 2, 'getrennte Pads gleicher Nummer bleiben einzeln (SOT-223)')
  const turned = contactPads([{ ...pad('1', 0, 0, 1.4, 0.3), rot: 90 }])[0]
  ok(near(turned.size.x, 0.3) && near(turned.size.y, 1.4), 'gedrehtes Pad: Ausdehnung längs x und y')
  // Unterseite: Die Draufsicht folgt daraus, wo die Pads auf der Platine liegen
  const f = { at: { x: 10, y: 5 }, rot: 90, side: 'bottom', pads: soic().map(p => { const l = { x: p.local.x, y: -p.local.y }, q = rotate(l, 90); return { ...p, local: l, at: { x: q.x + 10, y: q.y + 5 }, rot: 90 } }) } as unknown as Footprint
  ok(partPads(f).every((p, i) => near(p.local.x, soic()[i].local.x) && near(p.local.y, soic()[i].local.y) && near(p.size.x, 1.5)), 'Bauteil auf der Unterseite: dieselbe Draufsicht wie oben')
}

console.log('=== Gehäusemaße und Namen')
{
  ok(JSON.stringify(bodyDims('EasyEDA:WSON-12_L3.0-W3.0-P0.50-TL-EP-2')) === '[3,3]', 'EasyEDA „L3.0-W3.0" gelesen')
  ok(JSON.stringify(bodyDims('Package_DFN_QFN:DFN-12-1EP_3x4mm_P0.5mm_EP1.7x3.3mm')) === '[3,4]', 'KiCad „3x4mm" gelesen (nicht die Kühlfläche)')
  ok(JSON.stringify(bodyDims('Package_SO:SOIC-8_3.9x4.9mm_P1.27mm')) === '[3.9,4.9]', 'KiCad „3.9x4.9mm" gelesen')
  ok(dimsConflict('WSON-12_L3.0-W3.0-P0.50', 'DFN-12-1EP_3x4mm_P0.5mm') && !dimsConflict('WSON-12_L3.0-W3.0-P0.50', 'DFN-12-1EP_3x3mm_P0.45mm'), '3×3 gegen 3×4 widerspricht, 3×3 gegen 3×3 nicht')
  ok(!dimsConflict('C0603', 'C_0603_1608Metric') && !dimsConflict('LFPAK56-5_L4.9-W4.0', 'LFPAK56'), 'ohne Maßangabe auf einer Seite: kein Widerspruch')
  ok(nameScore('LFPAK56-5_L4.9-W4.0-P1.27-LS6.1-BR', 'LFPAK56') > nameScore('LFPAK56-5_L4.9-W4.0-P1.27-LS6.1-BR', 'PQFN-8-EP_6x5mm_P1.27mm_Generic'), 'Gehäusefamilie im Namen zählt mehr als zufällig gleiche Zahlen')
  ok(nameScore('1X06-BIGLOCK', 'R_Array_SIP6') > 0 && nameScore('1X06-BIGLOCK', 'R_Array_SIP6', 6) === 0, 'die Polzahl in beiden Namen ist kein Beleg: Eine sechspolige Leiste ist kein Widerstandsnetzwerk')
}

console.log('=== Modell auf das Bauteil übertragen')
{
  const m: ModelRef = { path: 'x.step', offset: [1, 2, 0.1], scale: [1, 1, 1], rotate: [0, 0, 30] }
  const t = transferModel(m, { rot: 90, shift: { x: 0.5, y: -0.25 } })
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
  const cache = join(dir, 'online', 'padsig-v4.json'), read = () => JSON.parse(readFileSync(cache, 'utf8')) as { version: string; sig: Record<string, { pads: unknown[] }> }
  ok(existsSync(cache) && read().sig['Package_SO:SOIC-8_3.9x4.9mm_P1.27mm'].pads.length === 8, 'gelesene Bauformen werden für den nächsten Abgleich gemerkt')
  ok(read().version === (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version, '… zusammen mit der Programmversion: Eine neuere liest neu, weil sie Gehäuse anders erkennen kann')
}

console.log('=== Art, Maße und Bauhöhe entscheiden mit')
{
  const dir = mkdtempSync(join(tmpdir(), 'boardlab-kd-'))
  const items: unknown[] = []
  /** Bibliotheks-Bauform aus Pads [Nummer, x, y, Breite, Höhe] und gezeichnetem Körper */
  const put = (lib: string, name: string, pads: [string, number, number, number, number][], l: number, w: number) => {
    const line = (x0: number, y0: number, x1: number, y1: number) => `(fp_line (start ${x0} ${y0}) (end ${x1} ${y1}) (stroke (width 0.1) (type solid)) (layer "F.Fab"))`
    mkdirSync(join(dir, 'kicad-footprints-master', lib + '.pretty'), { recursive: true }); mkdirSync(join(dir, 'kicad-packages3D-master', lib + '.3dshapes'), { recursive: true })
    writeFileSync(join(dir, 'kicad-footprints-master', lib + '.pretty', name + '.kicad_mod'), `(footprint "${name}" (layer "F.Cu") (attr smd)\n${pads.map(([n, x, y, pw, ph]) => `(pad "${n}" smd rect (at ${x} ${y}) (size ${pw} ${ph}) (layers "F.Cu" "F.Paste" "F.Mask"))`).join('\n')}\n${line(-l / 2, -w / 2, l / 2, -w / 2)}${line(l / 2, -w / 2, l / 2, w / 2)}${line(l / 2, w / 2, -l / 2, w / 2)}${line(-l / 2, w / 2, -l / 2, -w / 2)}\n(model "\${KICAD10_3DMODEL_DIR}/${lib}.3dshapes/${name}.step" (offset (xyz 0 0 0)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 0))))`)
    writeFileSync(join(dir, 'kicad-packages3D-master', lib + '.3dshapes', name + '.step'), 'ISO-10303-21;')
    items.push([lib, name, '', '', new Set(pads.map(p => p[0])).size, 0, `${lib}.3dshapes/${name}`, 1])
  }
  const two = (d: number, w: number, h: number): [string, number, number, number, number][] => [['1', -d, 0, w, h], ['2', d, 0, w, h]]
  put('Diode_SMD', 'D_SOD-323', two(1.05, 0.6, 0.45), 1.8, 1.4)
  put('Diode_SMD', 'D_0805_2012Metric', two(1.0, 1.0, 1.45), 2, 1.2)
  put('Diode_SMD', 'D_2114_3652Metric', two(2.2, 1.6, 3.65), 5.2, 3.6)
  put('Diode_SMD', 'D_TUMD2', two(0.9, 0.5, 0.6), 1.3, 0.8)
  put('LED_SMD', 'LED_0805_2012Metric', two(1.0, 1.0, 1.45), 2, 1.2)
  put('Capacitor_Tantalum_SMD', 'CP_EIA-3528-12_Kemet-T', two(1.54, 1.35, 2.35), 3.5, 2.8)
  put('Capacitor_Tantalum_SMD', 'CP_EIA-3528-21_Kemet-B', two(1.54, 1.35, 2.35), 3.5, 2.8)
  const four: [string, number, number, number, number][] = [['1', -3.1, -1.27, 1, 0.7], ['2', -3.1, 1.27, 1, 0.7], ['3', 3.1, -1.27, 1, 0.7], ['4', 3.1, 1.27, 1, 0.7]]
  put('Button_Switch_SMD', 'SW_DIP_SPSTx02_Slide_6.7x4.1mm_W6.2mm_P2.54mm', four, 6.7, 4.1)
  const jst: [string, number, number, number, number][] = [...[0, 1, 2, 3].map((i): [string, number, number, number, number] => [String(i + 1), -1.5 + i, -2, 0.6, 1.55]), ['MP', -2.8, 1.875, 1.2, 1.8], ['MP', 2.8, 1.875, 1.2, 1.8]]
  put('Connector_JST', 'JST_SH_SM04B-SRSS-TB_1x04-1MP_P1.00mm_Horizontal', jst, 6, 6.25)
  mkdirSync(join(dir, 'index'), { recursive: true }); writeFileSync(join(dir, 'index', 'footprints.json'), JSON.stringify({ v: 1, built: '', items }))
  const ask = async (ref: string, lib: string, pads: [string, number, number, number, number][], body?: Shape3) => (await matchKicad(dir, [{ key: 'x', ref, lib, pads: pads.map(([num, x, y, w, h]) => ({ num, type: 'smd' as const, x, y, w, h })), body }])).x?.id.split(':')[1]
  const dio = (l: number, w: number, h: number, extra: Partial<Shape3> = {}): Shape3 => ({ kind: 'diode', l, w, h, from: 'file', hFrom: 'std', ...extra })
  ok(await ask('D1', 'EasyEDA:SOD-323_L1.8-W1.3-LS2.5-RD', two(1.05, 0.9, 0.6), dio(2.2, 1.4, 1.1)) === 'D_SOD-323', 'gleiche Gehäusebezeichnung geht vor ähnlichen Pads, auch wenn der Umriss die Beinchen einschließt')
  ok(await ask('D2', 'X:DFN1610', two(0.55, 0.5, 0.6), dio(1.6, 1.0, 0.5)) === undefined, 'kleine Teile: 0,35 mm daneben ist eine andere Baugröße')
  ok(await ask('D3', 'X:DIOM5436X265N', two(2.2, 2.2, 2.15), dio(5.35, 3.62, 2.65, { hFrom: 'name' })) === undefined, 'vergossene Diode (schmale Pads) bekommt keinen Chip-Körper')
  ok(await ask('LED1', 'X:LED', two(1.0, 1.0, 1.4), { kind: 'chipLED', l: 2, w: 1.25, h: 1.1, from: 'std', hFrom: 'std' }) === 'LED_0805_2012Metric', 'Leuchtdiode bekommt das LED-Modell, nicht das der Diode mit denselben Pads')
  ok(await ask('C1', 'X:c_tant_B', two(1.54, 1.35, 2.35), { kind: 'tantal', l: 3.5, w: 2.8, h: 2.1, from: 'std', hFrom: 'std' }) === 'CP_EIA-3528-21_Kemet-B', 'Tantal Bauform B: die 2,1 mm hohe Ausführung, nicht die flache')
  ok(await ask('SW1', 'X:TASTER', four, { kind: 'switch', style: 'tact', l: 6.2, w: 4.2, h: 3, from: 'file', hFrom: 'est' }) === undefined, 'ein Taster wird kein DIP-Schalter')
  ok(await ask('CN1', 'EasyEDA:CONN-SMD_4P-P1.00_SM04B-SRSS-TB-LF-SN', jst, { kind: 'connector', style: 'jst', l: 6.06, w: 4.99, h: 2.95, from: 'file', hFrom: 'est' }) === 'JST_SH_SM04B-SRSS-TB_1x04-1MP_P1.00mm_Horizontal', 'dieselbe Herstellernummer im Namen: dasselbe Teil')
  put('Connector_Molex', 'Molex_PicoBlade_53261-0471_1x04-1MP_P1.25mm_Horizontal', jst.map(([n, x, y, w, h]): [string, number, number, number, number] => [n, x * 1.25, y, w, h]), 9.7, 5.5); writeFileSync(join(dir, 'index', 'footprints.json'), JSON.stringify({ v: 1, built: '', items }))
  ok(await ask('CN2', 'EasyEDA:CONN-SMD_4P-P1.00', jst, { kind: 'connector', style: 'jst', l: 6.06, w: 4.0, h: 2.95, from: 'file', hFrom: 'est' }) === undefined, '… ohne sie entscheidet der Umriss')
  ok(poleNumbers(dio(1, 1, 1), [{ num: 'A' }, { num: 'K' }]).map(p => p.num).join() === '2,1' && poleNumbers({ kind: 'tantal', l: 1, w: 1, h: 1 }, [{ num: '+' }, { num: '-' }]).map(p => p.num).join() === '1,2', 'A/K und +/− werden wie in KiCad gezählt: Kathode 1, Plus 1')
  // Neuer Ordner: Der Abgleich hält die Liste des bisherigen im Speicher
  const second = dir + 'b'; cpSync(dir, second, { recursive: true })
  const molex = jst.map(([num, x, y, w, h]) => ({ num, type: 'smd' as const, x: x * 1.25, y, w, h })), box: Shape3 = { kind: 'connector', style: 'box', l: 10.2, w: 4.2, h: 3.4, from: 'est', hFrom: 'file' }
  const r = await matchKicad(second, [{ key: 'n', ref: 'J1', lib: 'X:53261-0471', pads: molex, body: box }, { key: 'o', ref: 'J2', lib: 'X:BLA2ABD4', pads: molex, body: box }])
  ok(r.n?.id.endsWith('53261-0471_1x04-1MP_P1.25mm_Horizontal') === true && r.o === null, 'auch eine reine Zahlennummer zählt; eine einzelne gemeinsame Ziffer dagegen nicht')
  rmSync(dir, { recursive: true, force: true }); rmSync(second, { recursive: true, force: true })
}

console.log('=== Ins Projekt eintragen')
{
  const fpOf = (ref: string, extra: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib: 'EasyEDA:SOIC-8', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: soic(), graphics: [], localGraphics: [], texts: [], models: [], props: { LCSC: 'C1' }, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...extra }) as Footprint
  const own: ModelRef = { path: 'eigen.step', offset: [0, 0, 0], scale: [1, 1, 1], rotate: [0, 0, 0] }
  const board = { footprints: [fpOf('U1'), fpOf('U2'), fpOf('U3', { dnp: true }), fpOf('U4', { models: [own] })] } as unknown as Board
  const none = (f: Footprint) => !f.models.length, key = autoKey(board.footprints[0])
  const kc = { path: 'A.3dshapes/kicad.step', offset: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number], rotate: [0, 0, 0] as [number, number, number], src: 'kicad' as const }
  const found = new Map<string, AutoModel>([[key, { model: kc, src: 'kicad', detail: '', miss: [] }]])
  const b1 = applyAuto(board, found, none)
  ok([0, 1, 2].every(i => b1.footprints[i].models[0].path === kc.path && b1.footprints[i].found === kc) && b1.footprints[3].models[0] === own && !b1.footprints[3].found, 'gleicher Bauteiltyp: einmal gesucht, bei allen eingetragen (auch nicht bestückt, für den STEP-Export); vorhandenes Modell unberührt')
  ok(applyAuto(b1, found, none) === b1, 'nichts Neues: Projekt bleibt unverändert (keine Endlosschleife)')
  const ee = { ...kc, path: 'easyeda:' + '0'.repeat(32), src: 'easyeda' as const }, better = new Map<string, AutoModel>([[key, { model: ee, src: 'easyeda', detail: '', miss: [] }]])
  const b2 = applyAuto(b1, better, none)
  ok(b2.footprints[0].models[0].path === ee.path && b2.footprints[0].models.length === 1 && b2.footprints[3].models[0] === own, 'Herstellermodell ersetzt das vorher eingetragene KiCad-Modell, nie ein eigenes')
  ok(applyAuto(b2, found, none) === b2, '… und wird von einem KiCad-Modell nicht wieder verdrängt')
  const gone = applyAuto(b1, new Map<string, AutoModel>([[key, { model: null, src: 'none', detail: '', miss: ['noMatch'] }]]), none)
  ok(!gone.footprints[0].models.length && !gone.footprints[0].found, 'lehnt die Suche ein früher eingetragenes KiCad-Modell heute ab, fällt es weg')
  // Verweis ins Leere: Er bleibt stehen, das gefundene Modell liegt daneben
  const dead = applyAuto(board, found, f => f.ref === 'U4').footprints[3]
  ok(dead.models.length === 1 && dead.models[0] === own && dead.found === kc, 'Verweis ins Leere bleibt für den KiCad-Export erhalten')
}

console.log('=== Wer braucht ein Modell?')
{
  const two = [pad('1', -0.5, 0), pad('2', 0.5, 0)]
  const f = (ref: string, lib: string, extra: Partial<Footprint> = {}): Footprint => ({ ref, value: '', lib, at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: two, graphics: [], localGraphics: [], texts: [], models: [], props: {}, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: false, ...extra }) as Footprint
  const no = [f('NT1', 'NetTie:NetTie-2_SMD_Pad0.5mm'), f('U9', 'X:Bruecke', { netTie: true }), f('JP1', 'Jumper:SolderJumper-2_P1.3mm_Open_RoundedPad1.0x1.5mm'), f('TP3', 'TestPoint:TestPoint_Pad_D1.5mm', { pads: [pad('1', 0, 0)] }),
    f('X1', 'X:Marke', { role: 'fiducial', pads: [pad('', 0, 0)] }), f('X2', 'X:Punkt', { role: 'test', pads: [pad('1', 0, 0)] }), f('H1', 'MountingHole:MountingHole_3.2mm_M3', { pads: [pad('', 0, 0, 3.2, 3.2, 'np_thru')] }), f('LOGO1', 'X:Logo', { pads: [] })]
  ok(no.every(x => !wantsModel(x)), 'Netz- und Lötbrücken, Prüfpunkte, Passermarken, Löcher und Logos: keine Suche' + no.filter(x => wantsModel(x)).map(x => ' ' + x.ref).join(''))
  ok(wantsModel(f('R1', 'X:R0603')) && wantsModel(f('U1', 'X:SOIC-8', { pads: soic() })), 'Widerstand und IC: ja')
}

console.log('=== Höhe aus dem Namen des EasyEDA-Modells')
{
  const cap = (props: Record<string, string>) => ({ ref: 'C1', value: '', lib: 'EasyEDA:CAP-TH_BD12.5-P5.00-D0.6-FD', at: { x: 0, y: 0 }, rot: 0, side: 'top', pads: [pad('1', -2.5, 0, 1.6, 1.6, 'thru'), pad('2', 2.5, 0, 1.6, 1.6, 'thru')], graphics: [], localGraphics: [], texts: [], models: [], props, dnp: false, excludeFromBom: false, excludeFromPos: false, tht: true }) as unknown as Footprint
  const with3d = classify(cap({ '3D Model Title': 'CAP-TH_D12.5-H20.0-P5.00' })), without = classify(cap({}))
  ok(with3d.h === 20, `„…-H20.0-…" im Modellnamen: Körper 20 mm hoch (ohne: ${without.h} mm)`)
}

if (failed) { console.log(`\n${failed} Fehler`); process.exit(1) }
console.log('\nalle Prüfungen bestanden')
