// Welche Symbole und Footprints der BoardLab-Code selbst verwendet – Grundlage der mitgelieferten Grundbibliothek
// (tools/grundbibliothek.ts) und ihres Tests (tests/grundbibliothek.ts).
// Drei Quellen, damit nichts durchrutscht:
//  1. alle Bausteine und Baustein-Erzeuger direkt (BLOCKS, Ergänzungen aus extras.ts über ihren ganzen Wertebereich, Steckverbinder 2–9 polig),
//  2. planDesign über viele Kombinationen von Anforderungen (fängt die nicht exportierten Varianten in plan.ts),
//  3. alle Zeichenketten der Form "Bibliothek:Name" in allen Quelltexten unter src (bis auf NOT_PARTS), dazu Demo-Platinen und Beispiele.
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BLOCKS, type CircuitBlock } from '../src/core/schematic/blocks'
import { connectorBlock, planDesign } from '../src/core/design/plan'
import { escPlugBlock, escPullBlock } from '../src/core/design/esc'
import { busProtectBlock, buttonBlock, inputBlock, inputFeedBlock, preampBlock, protectBlock, pwrledBlock, signalBlock, smaBlock, TVS_SMAJ, vsenseBlock } from '../src/core/design/extras'
import { EXTRAS, FEATURES, normalizeRequirements, defaultRequirements, type Extra, type Feature, type PowerSource, type Requirements } from '../src/core/design/requirements'
import { availableControllers } from '../src/core/design/controllers'
import { highSideDesign, highsideBlock, lowsideBlock, TERMINALS } from '../src/core/design/loads'
import { buckHvBlock, revpolBlock, revpolDesign } from '../src/core/design/entry'
import { LOAD_CAPS, loadCapBlock } from '../src/core/design/loads'
import { MODULE_BLOCKS } from '../src/core/design/modules'
import { IO_BLOCKS } from '../src/core/design/io'
import { usbSerial33 } from '../src/core/design/usbSerial'
import { TP_SIZES, tpLibId } from '../src/core/edit/testpoints'
import { FID_LIB_ID } from '../src/core/edit/fiducials'
import { demoKicadPcb } from '../src/core/demo'

export const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')

export interface Refs {
  /** sicher Symbole (aus Bausteinen) */
  symbols: Set<string>
  /** sicher Footprints (aus Bausteinen, Prüfpunkten, Passermarken, Demo-Platinen) */
  footprints: Set<string>
  /** Kennungen aus dem Quelltext – Symbol oder Footprint, das entscheidet erst die Bibliothek */
  loose: Set<string>
  /** Bibliotheken, die ganz hinein sollen (Versorgungssymbole) */
  wholeLibs: string[]
  /** Woher die Kennungen stammen (für die Meldung, falls eine fehlt) */
  origin: Map<string, string>
  /** LCSC-Nummern aller Bausteine und Entwürfe (für tools/preise.ts) */
  codes: Set<string>
  /** Bestellnummer mit Bauform und Bezeichner, „C81598|Diode_SMD:D_SOD-123|D“ (für tools/drehtabelle.ts) */
  pairs: Set<string>
}

/**
 * Zeichenketten der Form "Bibliothek:Name" im Quelltext, die keine Bauteile meinen. Alle übrigen Treffer unter src/**
 * müssen in der vollen Bibliothek stehen (sonst bricht tools/grundbibliothek.ts ab) und kommen in die Grundbibliothek –
 * auch Beispiele aus Werkzeugbeschreibungen des Assistenten (z. B. "Timer:NE555D" in src/mcp/tools.ts).
 */
const NOT_PARTS = new Set(['Bibliothek:Name', 'BoardLab:Bohrung'])
/** Windows-Pfade und Registrierungsschlüssel (Backslash), MAC-Adressen */
const notPart = (id: string) => NOT_PARTS.has(id) || id.includes('\\') || /^[A-Z]{1,3}\d+:/.test(id) /* Pin-Angabe wie U1:SDA */ || /^[0-9A-F]{2}(?::[0-9A-F]{2})+$/i.test(id)
/** Alle Quelltexte unter src (sortiert, damit die Herkunftsangaben nicht vom Dateisystem abhängen). */
function sources(dir = 'src'): string[] {
  const out: string[] = []
  for (const f of readdirSync(join(ROOT, dir), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const rel = `${dir}/${f.name}`
    if (f.isDirectory()) out.push(...sources(rel))
    else if (/\.tsx?$/.test(f.name) && !f.name.endsWith('.d.ts')) out.push(rel)
  }
  return out
}
/**
 * Footprints, an denen die Steckseiten- und Antennen-Regeln in src/core/design/place.ts (MATING, isAntenna) geprüft sind
 * (tests/place.ts): Netzbuchsen, Klemmen, USB-C- und ESP32-Varianten, die Nutzer häufig selbst platzieren.
 */
const PLACE_REFERENCE = [
  'TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1-2-3.81_1x02_P3.81mm_Horizontal', 'Connector_USB:USB_C_Receptacle_GCT_USB4115-03-C',
  'Connector_BarrelJack:BarrelJack_Horizontal', 'Connector_BarrelJack:BarrelJack_CUI_PJ-102AH_Horizontal', 'Connector_BarrelJack:BarrelJack_CLIFF_FC681465S_SMT_Horizontal',
  'RF_Module:ESP32-WROOM-32E', 'RF_Module:ESP32-S3-WROOM-1U'
]
/** "Bibliothek:Name" in Anführungszeichen; Bibliotheksnamen der KiCad-Bibliotheken beginnen groß oder mit einer Ziffer, dazu „power". */
const LIB_ID = /['"`]((?:[A-Z0-9][\w.-]*|power):[^\s'"`$]+)['"`]/g

/** Anforderungen in vielen Kombinationen: jede Versorgung × jeder baubare Mikrocontroller und ohne × Funktionen und Ergänzungen. */
function requirementSweep(): Requirements[] {
  const powers: { source: PowerSource; vMin: number; vMax: number }[] = [
    { source: 'usb', vMin: 4.75, vMax: 5.25 }, { source: 'dc', vMin: 10.8, vMax: 13.2 }, { source: 'dc', vMin: 21.6, vMax: 26.4 },
    { source: 'dc', vMin: 28, vMax: 32 }, { source: 'dc', vMin: 6, vMax: 9 }, { source: 'battery', vMin: 3, vMax: 4.2 }
  ]
  const featureSets: Feature[][] = [[], ...FEATURES.map(f => [f]), [...FEATURES], ['can', 'load'], ['rs485', 'motor', 'led'], ['usb-serial', 'i2c']]
  const extraSets: Extra[][] = [[], ...EXTRAS.map(x => [x]), [...EXTRAS], ['signal', 'sma'], ['signal', 'preamp'], ['protect', 'vsense', 'pwrled', 'button', 'inputs']]
  const out: Requirements[] = []
  for (const power of powers) for (const mcu of [...availableControllers().map(c => c.id), 'none']) for (const features of featureSets) for (const extras of extraSets) {
    for (const motor of features.includes('motor') ? [1, 2, 4] : [0]) {
      const base = defaultRequirements('Grundbibliothek')
      out.push(normalizeRequirements({
        ...base, power, mcu, features, extras, rails: power.source === 'dc' && power.vMin > 6 ? [5, 3.3] : [3.3],
        counts: { led: features.includes('led') ? 2 : 0, load: features.includes('load') ? 2 : 0, motor, input: 4, button: 2 },
        loadCurrent: 1, motorVoltage: 6
      }))
    }
  }
  return out
}

export function collectRefs(): Refs {
  const symbols = new Set<string>(), footprints = new Set<string>(), loose = new Set<string>(), origin = new Map<string, string>(), codes = new Set<string>(), pairs = new Set<string>()
  const note = (id: string, from: string) => { if (!origin.has(id)) origin.set(id, from) }
  const fromBlock = (b: CircuitBlock, from: string) => {
    for (const p of b.parts) { if (p.lcsc) { codes.add(p.lcsc); pairs.add(`${p.lcsc}|${p.footprint}|${p.key.replace(/\d+$/, '')}`) } symbols.add(p.symbol); footprints.add(p.footprint); note(p.symbol, from); note(p.footprint, from) }
  }

  // 1. Bausteine und Erzeuger
  for (const b of [...BLOCKS, ...MODULE_BLOCKS(), ...IO_BLOCKS(), usbSerial33(true)]) fromBlock(b, `Baustein ${b.id}`)
  // 2–9 polig: so ruft plan.ts connectorBlock auf (eine einpolige Phoenix-Klemme gibt es in KiCad nicht)
  for (let n = 2; n <= 9; n++) {
    const nets = Array.from({ length: n }, (_, i) => `N${i + 1}`)
    fromBlock(connectorBlock('t', 't', 'terminal', nets), `Schraubklemme ${n}-polig (plan.ts)`)
    fromBlock(connectorBlock('h', 'h', 'header', nets), `Stiftleiste ${n}-polig (plan.ts)`)
    // Klemme für große Ströme (MKDS 3): Lastausgänge und Eingang über 13,5 A
    fromBlock(connectorBlock('t', 't', 'terminal', nets, [], TERMINALS[TERMINALS.length - 1].amps), `Schraubklemme ${n}-polig für großen Strom (plan.ts)`)
  }
  // Lastschalter in allen Varianten: Low-Side mit/ohne Diode, High-Side mit Gate-Treiber (PWM), mit Pegelwandler, mit Z-Diode
  for (const v of [5, 9, 12, 15, 20, 24, 27]) for (const a of [0.5, 3, 8, 20]) fromBlock(revpolBlock(revpolDesign(v * 0.9, v * 1.1, a)), 'Verpolschutz (entry.ts)')
  for (const v of [5, 3.3] as const) fromBlock(buckHvBlock(v), 'Schaltregler 60 V (entry.ts)')
  for (const c of LOAD_CAPS) fromBlock(loadCapBlock(c), 'Pufferkondensator (loads.ts)')
  for (const amps of [0.5, 2, 5]) for (const kind of ['inductive', 'resistive'] as const) {
    for (const v of [12, 26]) fromBlock(lowsideBlock(amps, kind, v), 'Lastschalter Low-Side (loads.ts)')
    for (const [v, pwm] of [[12, true], [12, false], [24, false]] as const) fromBlock(highsideBlock(highSideDesign(v * 0.9, v * 1.1, amps, pwm), amps, kind), 'Lastschalter High-Side (loads.ts)')
  }
  const volts = [...new Set([...TVS_SMAJ.map(t => t[0]), ...TVS_SMAJ.map(t => t[0] + 0.5)])].concat([3.3, 4.2, 40, 60])
  for (const v of volts) for (const a of [0.1, 0.5, 1, 2, 2.5, 4, 8]) fromBlock(protectBlock(v, a), 'Eingangsschutz (extras.ts)')
  for (const v of [3.3, 4.2, 5, 9, 12, 15, 24, 30, 36, 48, 60]) fromBlock(vsenseBlock(v), 'Spannungsmessung (extras.ts)')
  for (const b of [pwrledBlock(), buttonBlock(), signalBlock(), preampBlock(), smaBlock(), inputBlock(5, true), inputBlock(12), inputBlock(24), inputFeedBlock(24), escPlugBlock(1), escPullBlock(4), busProtectBlock()]) fromBlock(b, `Ergänzung ${b.id} (extras.ts)`)

  // 2. Pläne
  for (const req of requirementSweep()) {
    let plan
    try { plan = planDesign(req) } catch { continue }
    for (const pb of plan.blocks) fromBlock(pb.block, `Entwurf, Baustein ${pb.block.id}`)
  }

  // Prüfpunkte, Passermarken
  for (const d of TP_SIZES) { footprints.add(tpLibId(d)); note(tpLibId(d), 'Prüfpunkte (testpoints.ts)') }
  footprints.add(FID_LIB_ID); note(FID_LIB_ID, 'Passermarken (fiducials.ts)')

  for (const id of PLACE_REFERENCE) { footprints.add(id); note(id, 'Steckseiten-Tabelle (place.ts)') }

  // Demo-Platine und Beispiele
  const boards: [string, string][] = [['Demo (demo.ts)', demoKicadPcb()], ['resources/demo.kicad_pcb', readFileSync(join(ROOT, 'resources/demo.kicad_pcb'), 'utf8')]]
  for (const f of readdirSync(join(ROOT, 'beispiele')).filter(f => f.endsWith('.kicad_pcb')).sort()) boards.push(['beispiele/' + f, readFileSync(join(ROOT, 'beispiele', f), 'utf8')])
  for (const [from, text] of boards) for (const m of text.matchAll(/\((?:footprint|module) "([^"]+:[^"]+)"/g)) { footprints.add(m[1]); note(m[1], from) }

  // 3. Quelltexte
  for (const rel of sources()) {
    const text = readFileSync(join(ROOT, rel), 'utf8')
    for (const m of text.matchAll(LIB_ID)) if (!notPart(m[1]) && !symbols.has(m[1]) && !footprints.has(m[1])) { loose.add(m[1]); note(m[1], rel) }
  }
  return { symbols, footprints, loose, wholeLibs: ['power'], origin, codes, pairs }
}
