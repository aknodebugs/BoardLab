// Anschlussbelegung: Schaltplansymbol gegen Datenblatt (braucht die Bibliothek)
//   npx tsx tests/pinout.ts [Bibliotheksordner]
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { KICAD_SYM_DIR, fpPath, mergeExtends, parseKicadFootprint, parseKicadSymbols, type LibSymbol } from '../src/core/library/kicadLib'
import { addSymbol, buildNetlist, emptySchematic } from '../src/core/schematic/schematic'
import { emptyBoard, syncToBoard } from '../src/core/schematic/toBoard'
import { designReview, pinRole } from '../src/core/review/review'
import { findSeed, pinoutFor } from '../src/core/parts/db'
import type { Footprint } from '../src/core/model'

let failed = 0
const ok = (c: boolean, msg: string) => { if (c) console.log('  ok  ' + msg); else { failed++; console.log('  FEHLER  ' + msg) } }

console.log('Datenbank')
ok(pinoutFor(findSeed('AO3400A'), 'SOT-23')?.pins.join(' ') === 'G S D', 'AO3400A im SOT-23: G S D')
ok(pinoutFor(findSeed('IRLZ44N'), 'TO-220-3_Vertical')?.pins.join(' ') === 'G D S', 'IRLZ44N im TO-220: G D S')
ok(pinoutFor(findSeed('BC547B'), 'TO-92_Inline')?.pins.join(' ') === 'C B E' && pinoutFor(findSeed('2N2222A'), 'TO-92')?.pins.join(' ') === 'E B C', 'BC547 C B E, 2N2222 E B C')
ok(pinoutFor(findSeed('AMS1117-3.3'), 'SOT-223-3_TabPin2')?.pins.join(' ') === 'GND OUT IN', 'AMS1117 im SOT-223: GND OUT IN')
ok(pinoutFor(findSeed('AO3400A'), 'SOT-23-5') === undefined, 'SOT-23-5 ist nicht SOT-23')
ok(pinRole('VO') === 'OUT' && pinRole('~{GATE}') === 'G' && pinRole('GND/ADJ') === 'GND' && pinRole('PA3') === undefined, 'Pin-Namen werden Rollen zugeordnet')

const lib = process.argv[2] ?? process.env.BOARDLAB_LIB ?? '../BoardLab-Bibliothek'
if (!existsSync(join(lib, KICAD_SYM_DIR))) { console.log('Bibliothek nicht gefunden – Rest übersprungen'); process.exit(failed ? 1 : 0) }
function loadSym(id: string): LibSymbol {
  const [l, name] = id.split(':')
  const dirFile = join(lib, KICAD_SYM_DIR, l + '.kicad_symdir', name + '.kicad_sym'), one = join(lib, KICAD_SYM_DIR, l + '.kicad_sym')
  let s = parseKicadSymbols(readFileSync(existsSync(dirFile) ? dirFile : one, 'utf8')).find(x => x.name === name)!
  if (s.extends) s = mergeExtends(s, loadSym(l + ':' + s.extends))
  return s
}
const loadFp = (id: string): Footprint => { const [l, n] = id.split(':'); return parseKicadFootprint(readFileSync(join(lib, fpPath(l, n)), 'utf8'), l).footprint }

/** Ein Bauteil im Schaltplan, auf die Platine übernommen, dann Entwurfsprüfung. */
function review(symbol: string, value: string, footprint: string) {
  const s = addSymbol(emptySchematic(), symbol, loadSym(symbol), { x: 50, y: 50 }, { value, footprint })
  const nl = buildNetlist(s)
  const b = syncToBoard(emptyBoard('t'), nl, new Map([[footprint, loadFp(footprint)]])).board
  return designReview({ ...b, schematic: s }).filter(f => f.rule === 'pinout')
}

console.log('Schaltplan gegen Datenblatt')
const good = review('Transistor_FET:AO3400A', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23')
ok(good.length === 1 && good[0].severity === 'ok', 'AO3400A-Symbol auf SOT-23: passt')
const wrong = review('Transistor_FET:IRLZ44N', 'AO3400A', 'Package_TO_SOT_SMD:SOT-23')
ok(wrong.length === 1 && wrong[0].severity === 'error' && /Pin 2/.test(wrong[0].detail), 'TO-220-Symbol (G D S) mit AO3400A im SOT-23: Fehler – ' + (wrong[0]?.detail.split('.')[0] ?? '–'))
const ldo = review('Regulator_Linear:AMS1117-3.3', 'AMS1117-3.3', 'Package_TO_SOT_SMD:SOT-223-3_TabPin2')
ok(ldo.length === 1 && ldo[0].severity === 'ok', 'AMS1117-Symbol auf SOT-223: passt')
const bjt = review('Transistor_BJT:BC547', '2N2222A', 'Package_TO_SOT_THT:TO-92_Inline')
ok(bjt.length === 1 && bjt[0].severity === 'error', 'BC547-Symbol (C B E) mit 2N2222 (E B C): Fehler')
ok(review('Transistor_BJT:BC817', 'BC817', 'Package_TO_SOT_SMD:SOT-23')[0]?.severity === 'ok', 'BC817 auf SOT-23: passt')

console.log(failed ? `\n${failed} FEHLER` : '\nAnschlussbelegung: alles in Ordnung')
process.exit(failed ? 1 : 0)
