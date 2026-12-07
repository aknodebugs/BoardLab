// Bauteilbibliothek: Footprint- und Symbol-Leser, Suche, Vorschau-Platine. Start: npx tsx tests/library.ts [Bibliotheksordner]
// Ohne Bibliotheksordner laufen nur die Prüfungen mit eingebauten Beispielen.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  fpFromRow, fpPath, kicadModelRel, kicadPlacements, mergeExtends, parseKicadFootprint, parseKicadSymbols, previewBoard, searchable, searchLib, symFromRow, symPath,
  KICAD_3D_DIR, type FpRow, type LibIndexFile, type SymRow
} from '../src/core/library/kicadLib'
import { classify } from '../src/core/packages'

let failed = 0
const ok = (c: boolean, msg: string) => { console.log(`  ${c ? 'ok  ' : 'FEHL'} ${msg}`); if (!c) failed++ }

const MOD = `(footprint "R_0603_1608Metric" (version 20240108) (generator "x") (layer "F.Cu")
  (descr "Resistor SMD 0603 (1608 Metric), \\"square\\" end terminal") (tags "resistor")
  (property "Reference" "REF**" (at 0 -1.43 0) (layer "F.SilkS") (effects (font (size 1 1) (thickness 0.15))))
  (property "Value" "R_0603_1608Metric" (at 0 1.43 0) (layer "F.Fab") (effects (font (size 1 1) (thickness 0.15))))
  (attr smd)
  (fp_line (start -1.48 -0.73) (end 1.48 -0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
  (fp_line (start -1.48 0.73) (end 1.48 0.73) (stroke (width 0.05) (type solid)) (layer "F.CrtYd"))
  (pad "1" smd roundrect (at -0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (pad "2" smd roundrect (at 0.825 0) (size 0.8 0.95) (layers "F.Cu" "F.Mask" "F.Paste") (roundrect_rratio 0.25))
  (model "\${KICAD10_3DMODEL_DIR}/Resistor_SMD.3dshapes/R_0603_1608Metric.step" (offset (xyz 0 0.5 0.1)) (scale (xyz 1 1 1)) (rotate (xyz 0 0 90)))
)`
const SYM = `(kicad_symbol_lib (version 20251024)
  (symbol "REG" (property "Reference" "U" (at 0 0 0)) (property "Value" "REG" (at 0 0 0)) (property "Footprint" "Package_TO_SOT_SMD:SOT-223-3_TabPin2" (at 0 0 0))
    (property "Datasheet" "https://example.org/reg.pdf" (at 0 0 0)) (property "Description" "LDO 3.3V" (at 0 0 0)) (property "ki_keywords" "ldo regulator" (at 0 0 0))
    (symbol "REG_0_1" (rectangle (start -5.08 1.905) (end 5.08 -5.08) (stroke (width 0.254) (type default)) (fill (type background))))
    (symbol "REG_1_1"
      (pin power_in line (at -7.62 0 0) (length 2.54) (name "VI" (effects (font (size 1.27 1.27)))) (number "3" (effects (font (size 1.27 1.27)))))
      (pin power_in line (at 0 -7.62 90) (length 2.54) (name "GND" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))
      (pin power_out line (at 7.62 0 180) (length 2.54) (hide yes) (name "VO" (effects (font (size 1.27 1.27)))) (number "2" (effects (font (size 1.27 1.27)))))))
  (symbol "REG-5" (extends "REG") (property "Value" "REG-5" (at 0 0 0)) (property "Description" "LDO 5V" (at 0 0 0)))
)`

console.log('=== Leser')
const lf = parseKicadFootprint(MOD, 'Resistor_SMD')
ok(lf.footprint.lib === 'Resistor_SMD:R_0603_1608Metric' && lf.footprint.pads.length === 2, 'Footprint: Name mit Bibliothek, 2 Pads')
ok(lf.descr.includes('"square"') && lf.tags === 'resistor', 'Footprint: Beschreibung (mit maskierten Anführungszeichen) und Schlagworte')
ok(Math.abs(lf.footprint.pads[0].at.x + 0.825) < 1e-9 && lf.footprint.pads[0].size.y === 0.95, 'Footprint: Padlage und -größe')
ok(kicadModelRel(lf.footprint.models[0].path) === 'Resistor_SMD.3dshapes/R_0603_1608Metric', 'Footprint: Modellverweis → Bibliothekspfad')
ok(kicadModelRel('C:\\libs\\Foo.3dshapes\\Bar.wrl') === 'Foo.3dshapes/Bar' && kicadModelRel('irgendwas.step') === '', 'Modellverweis: Windows-Pfad und .wrl, kein Treffer ohne .3dshapes')
let threw = false
try { parseKicadFootprint('(kicad_pcb)') } catch { threw = true }
ok(threw, 'Footprint: fremde Datei wird abgelehnt')

const syms = parseKicadSymbols(SYM)
ok(syms.length === 2 && syms[0].pins.length === 3 && syms[0].shapes.length === 1, 'Symbol: 2 Symbole, 3 Pins, 1 Rechteck')
ok(syms[0].props.Datasheet === 'https://example.org/reg.pdf' && syms[0].props.Footprint.startsWith('Package_TO'), 'Symbol: Datenblatt und Footprint')
ok(syms[0].pins[2].hidden && !syms[0].pins[0].hidden && syms[0].pins[1].rot === 90 && syms[0].pins[0].unit === 1, 'Symbol: verdeckter Pin, Richtung, Teil')
const kid = mergeExtends(syms[1], syms[0])
ok(syms[1].extends === 'REG' && syms[1].pins.length === 0 && kid.pins.length === 3 && kid.props.Description === 'LDO 5V', 'Symbol: abgeleitetes Symbol erbt Pins und behält eigene Eigenschaften')

console.log('=== Vorschau-Platine')
const pb = previewBoard(lf)
const f = pb.footprints[0]
ok(f.ref === 'R1' && pb.outline[0].length === 4 && pb.bbox.maxX - pb.bbox.minX > 5, 'Vorschau: Bezeichner R1, rechteckige Platine um den Footprint')
ok(f.pads[0].net !== f.pads[1].net && pb.nets.length === 3, 'Vorschau: jedes Pad hat ein eigenes Netz')
ok(f.texts.every(t => !t.text.includes('REF**')), 'Vorschau: Platzhalter REF** ersetzt')
ok(classify(f).kind !== undefined, `Vorschau: Bauform erkannt (${classify(f).kind})`)
const pl = kicadPlacements(pb, k => k === 'kicad:Resistor_SMD.3dshapes/R_0603_1608Metric', new Set())
ok(pl.length === 1 && pl[0].ref === 'R1' && pl[0].rz === -90 && Math.abs(pl[0].at.y + 0.5) < 1e-9 && pl[0].dz === 0.1, 'Modellplatzierung: Versatz (y nach oben) und Drehung (Vorzeichen) wie in KiCad')
ok(kicadPlacements(pb, () => true, new Set(['R1'])).length === 0 && kicadPlacements(pb, () => false, new Set()).length === 0, 'Modellplatzierung: entfällt bei eigenem Modell oder fehlender Datei')

console.log('=== Suche')
const s = searchable([{ lib: 'A', name: 'R_0603_1608Metric', d: 'resistor' }, { lib: 'A', name: 'C_0603_1608Metric', d: 'capacitor' }, { lib: 'B', name: 'LED_0603', d: 'led 0603' }, { lib: 'B', name: '0603', d: '' }], x => x.d)
ok(searchLib(s, '0603').total === 4 && searchLib(s, '0603').hits[0].name === '0603', 'Suche: exakter Name zuerst')
ok(searchLib(s, 'resistor 0603').hits.map(h => h.name).join() === 'R_0603_1608Metric', 'Suche: alle Wörter müssen vorkommen')
ok(searchLib(s, '', 300, 'B').total === 2 && searchLib(s, 'xyz').total === 0 && searchLib(s, '0603', 2).hits.length === 2, 'Suche: Bibliotheksfilter, kein Treffer, Begrenzung')

const root = process.argv[2]
if (root && existsSync(join(root, 'index', 'footprints.json'))) {
  console.log(`=== Echte Bibliothek ${root}`)
  const fps = (JSON.parse(readFileSync(join(root, 'index', 'footprints.json'), 'utf8')) as LibIndexFile<FpRow>).items.map(fpFromRow)
  const sy = (JSON.parse(readFileSync(join(root, 'index', 'symbols.json'), 'utf8')) as LibIndexFile<SymRow>).items.map(symFromRow)
  ok(fps.length > 10000 && sy.length > 15000, `Index: ${fps.length} Footprints, ${sy.length} Symbole`)
  // Stichprobe über die ganze Bibliothek: jeder 40. Footprint und jedes 60. Symbol muss sich lesen lassen
  let bad = 0, nFp = 0, noPads = 0, padMismatch = 0
  for (let i = 0; i < fps.length; i += 40) {
    const e = fps[i]; nFp++
    try {
      const x = parseKicadFootprint(readFileSync(join(root, fpPath(e.lib, e.name)), 'utf8'), e.lib)
      const nums = new Set(x.footprint.pads.filter(p => p.num && p.type !== 'np_thru').map(p => p.num))
      if (!x.footprint.pads.length) noPads++
      if (nums.size !== e.pads) padMismatch++
      previewBoard(x)
    } catch { bad++ }
  }
  ok(bad === 0, `Footprints: ${nFp} Stichproben gelesen, ${bad} Fehler (${noPads} ohne Pads)`)
  ok(padMismatch === 0, `Footprints: Padzahl im Index stimmt mit der Datei überein (${padMismatch} Abweichungen)`)
  let badS = 0, nS = 0, missing = 0, pinMismatch = 0
  for (let i = 0; i < sy.length; i += 60) {
    const e = sy[i]; nS++
    try {
      const x = parseKicadSymbols(readFileSync(join(root, symPath(e)), 'utf8')).find(q => q.name === e.name)
      if (!x) { missing++; continue }
      if (!x.extends && x.pins.length !== e.pins) pinMismatch++
    } catch { badS++ }
  }
  ok(badS === 0 && missing === 0, `Symbole: ${nS} Stichproben gelesen, ${badS} Fehler, ${missing} nicht in ihrer Datei gefunden`)
  ok(pinMismatch === 0, `Symbole: Pinzahl im Index stimmt mit der Datei überein (${pinMismatch} Abweichungen)`)
  const fpIds = new Set(fps.map(e => `${e.lib}:${e.name}`))
  const withFp = sy.filter(e => e.footprint), dangling = withFp.filter(e => !fpIds.has(e.footprint)).length
  console.log(`       ${withFp.length} Symbole mit festem Footprint, ${dangling} davon verweisen auf einen nicht vorhandenen Footprint`)
  ok(dangling < withFp.length * 0.05, 'Symbol → Footprint: Verweise lösen sich auf (unter 5 % offen)')
  const with3d = fps.filter(e => e.has3d)
  const gone = with3d.filter((_, i) => i % 50 === 0).filter(e => !existsSync(join(root, KICAD_3D_DIR, e.model + '.step'))).length
  ok(gone === 0, `3D: als vorhanden markierte Modelle liegen auf der Platte (${with3d.length} markiert, Stichprobe ${gone} fehlend)`)
  const a = searchLib(searchable(sy, e => `${e.descr} ${e.keywords}`), 'ams1117 3.3')
  ok(a.hits[0]?.name === 'AMS1117-3.3' && !!a.hits[0].datasheet, `Suche in echten Daten: „ams1117 3.3" → ${a.hits[0]?.name}, Datenblatt ${a.hits[0]?.datasheet}`)
}

console.log(failed ? `\n${failed} Test(s) fehlgeschlagen` : '\nAlle Tests bestanden')
process.exit(failed ? 1 : 0)
