// Änderungen an einer fertigen Platine: Nach jeder muss das Urteil stimmen. Eine Platine wird einmal aus einem Wunsch gebaut und ist
// „bestellfertig"; danach kommt je Fall eine Änderung, wie sie Claude oder der Nutzer macht, und das Urteil wird mit der Vorgabe verglichen.
//   gut     bleibt „bestellfertig" (sonst sperrt BoardLab grundlos)
//   offen   darf nicht „bestellfertig" sein, weil etwas zu entscheiden ist
//   sperrt  „nicht fertig": So gebaut geht die Platine nicht
// Dazu steht, wie der Grund heißen muss: Ein richtiges Urteil aus falschem Grund hilft niemandem.
//   npx tsx tests/aenderungen.ts [Teil eines Fallnamens]
import { geprueft } from './fixtures/geprueft'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadProject, saveProject } from '../src/core/edit/project'
import { Session } from '../src/mcp/session'
import { registerTools } from '../src/mcp/tools'

process.env.BOARDLAB_LIB ??= join(resolve(fileURLToPath(new URL('.', import.meta.url)), '..'), 'resources', 'grundbibliothek')
const only = process.argv[2]?.toLowerCase()
let fails = 0
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) fails++ }

type Call = [tool: string, args: Record<string, unknown>]
type Want = 'gut' | 'offen' | 'sperrt'
interface Reply { isError?: boolean; content: { text?: string }[] }
/** dieselben Werkzeuge wie über die Verbindung zu Claude, nur ohne Leitung dazwischen */
function desk(text?: string) {
  const s = new Session(), t = new Map<string, (a: unknown) => Promise<Reply>>()
  registerTools({ registerTool: (n: string, _: unknown, run: (a: unknown) => Promise<Reply>) => { t.set(n, run); return {} }, server: { setRequestHandler() { /* Liste wird hier nicht gebraucht */ }, _requestHandlers: new Map() } } as never, s)
  if (text) s.board = loadProject(text)
  const call = async (n: string, a: Record<string, unknown> = {}) => { const r = await t.get(n)!(a), out = r.content.map(c => c.text ?? '').join('\n'); if (r.isError) throw new Error(`${n}: ${out.slice(0, 300)}`); return out }
  return { s, call }
}

const WISH = 'Ich brauche eine Platine mit ESP32, die einen 12 V LED-Streifen mit 3 A per WLAN dimmt, Versorgung 12 V über Schraubklemme, mit I2C Anschluss und einem Taster.'
const base = await (async () => {
  const d = desk(), wish = { text: WISH, answers: { 'led.art': 'einfarbig (2 Drähte)', switchSide: 'Minus schalten (Low-Side)' }, functions: [{ kind: 'load', name: 'LED-Streifen dimmen', count: 1, volts: 12, amps: 3 }, { kind: 'button', name: 'Taster', count: 1 }] }
  d.s.planDesign(wish as never); d.s.buildDesign({ ...wish, approval: 'confirmed' } as never)
  return saveProject(d.s.board!)
})()
const b0 = loadProject(base), find = (re: RegExp, on?: RegExp): string => {
  const f = b0.footprints.find(x => re.test(`${x.ref} ${x.value} ${x.lib} ${x.props.FootprintId ?? ''}`) && (!on || x.pads.some(p => on.test(b0.nets[p.net] ?? ''))))
  if (!f) throw new Error(`Grundplatine ohne ${re}`); return f.ref
}
// Rollen statt fester Bezeichner: Eine andere Zählung im Entwurf darf den Test nicht umwerfen
const REG = find(/^U\d+ AP63/), MCU = find(/^U\d+ ESP32/), DRV = b0.footprints.find(f => /^Q\d/.test(f.ref) && f.pads.some(p => /LOAD1/.test(b0.nets[p.net])))!.ref
const fb = b0.footprints.filter(f => /^R\d/.test(f.ref) && f.pads.some(p => /(?:^|\/)FB$/.test(b0.nets[p.net]))), LOW = fb.find(f => f.pads.some(p => /GND/.test(b0.nets[p.net])))!.ref, TOP = fb.find(f => f.ref !== LOW)!.ref
const IN = b0.schematic!.symbols.flatMap(y => y.ref === REG ? b0.schematic!.defs[y.def].pins : []).find(p => /^(EN|IN|VIN)/.test(p.name))!.num
const COIL = find(/^L\d/), LCAP = b0.footprints.filter(f => /^C\d/.test(f.ref) && f.pads.some(p => /3V3/.test(b0.nets[p.net]))).map(f => f.ref)
const FREE = b0.footprints.find(f => /^D\d/.test(f.ref) && f.pads.some(p => /LOAD1/.test(b0.nets[p.net])))!.ref
const PLUG = b0.footprints.filter(f => /^J\d/.test(f.ref) && /TerminalBlock/i.test(f.lib)).map(f => f.ref), LOADJ = PLUG.find(r => b0.footprints.find(f => f.ref === r)!.pads.some(p => /LOAD1/.test(b0.nets[p.net])))!
const CC = b0.footprints.filter(f => /^R\d/.test(f.ref) && f.pads.some(p => /CC[12]/.test(b0.nets[p.net]))).map(f => f.ref), PULL = b0.footprints.filter(f => /^R\d/.test(f.ref) && f.pads.some(p => /SDA|SCL/.test(b0.nets[p.net])) && f.pads.some(p => /3V3/.test(b0.nets[p.net]))).map(f => f.ref)
const HOLES = b0.footprints.filter(f => /MountingHole/.test(f.lib)).map(f => f.ref), W = b0.bbox.maxX - b0.bbox.minX, H = b0.bbox.maxY - b0.bbox.minY, X = b0.bbox.minX, Y = b0.bbox.minY
const set = (refs: string[], f: Record<string, unknown>): Call => ['set_part_fields', { refs, ...f }]

const CASES: [name: string, want: Want, why: RegExp | null, steps: Call[]][] = [
  // ---------- gute Änderungen ----------
  ['unverändert', 'gut', null, []],
  ['gleicher Wert, andere Schreibweise', 'gut', null, [set([LOW], { value: '15 kΩ' })]],
  ['Bemerkung am Bauteil', 'gut', null, [set([MCU], { fields: { Bemerkung: 'Antenne freihalten' } })]],
  ['neu durchnummeriert', 'gut', null, [['renumber_refs', {}]]],
  ['Farbe eines Netzes', 'gut', null, [['set_net_color', { net: 'GND', color: '#00aa00' }]]],
  ['ein halber Millimeter mehr Platz unten', 'gut', null, [['set_board_size', { width: W, height: H + 0.5 }]]],
  ['LCSC-Nummer des richtigen Werts neu eingetragen', 'gut', null, [set([LOW], { lcsc: 'C22809' })]],
  ['Nicht bestückter Ableiter freigegeben', 'gut', null, [set([find(/^U\d+ USBLC/)], { dnp: true }), ['accept_warning', { action: 'accept', keys: ['risk'], reason: 'wird im Labor ohne USB-Schutz betrieben' }]]],
  ['Teil im Schaltplan entfernt und auf der Platine wieder ergänzt', 'gut', null, [['snapshot', { action: 'save', name: 'a' }], ['schematic_remove_part', { ref: LOW }], ['snapshot', { action: 'restore', name: 'a' }]]],

  // ---------- Versorgungsspannung ----------
  ['Teiler unten 33k: Regler liefert 1,9 V', 'sperrt', /liefert|3V3/, [set([LOW], { value: '33k' })]],
  ['Teiler unten 9k1: Regler liefert 4,9 V', 'sperrt', /liefert|3V3/, [set([LOW], { value: '9k1' })]],
  ['Teiler über den Schaltplan geändert', 'sperrt', /liefert|3V3/, [['schematic_apply', { parts: [{ refs: [LOW], value: '33k' }] }]]],
  ['Teiler oben 10k', 'sperrt', /liefert|3V3/, [set([TOP], { value: '10k' })]],
  ['Regler TPS54302, Teiler nicht angepasst', 'sperrt', /liefert|3V3/, [set([REG], { value: 'TPS54302DDCR' })]],
  ['unbekannter Regler: Ausgang nicht nachrechenbar', 'offen', new RegExp(`Ausgangsspannung.*${REG}|${REG}.*Ausgangsspannung`), [set([REG], { value: 'XYZ1234' })]],

  // ---------- Bestellnummern ----------
  ['Wert geändert, alte Nummer weg', 'offen', /LCSC|Nummer/, [set(PULL, { value: '2k2' })]],
  ['Wert im Schaltplan geändert, alte Nummer weg', 'offen', /LCSC|Nummer/, [['schematic_apply', { parts: [{ refs: PULL, value: '2k2' }] }]]],
  ['Regler mit der Nummer eines Widerstands', 'offen', /Nummer|bestellt/i, [set([REG], { lcsc: 'C25804' })]],
  ['Widerstand mit der Nummer eines anderen Werts', 'offen', /Nummer|bestellt/i, [set([LOW], { lcsc: 'C25804' })]],
  ['erfundene Nummer', 'offen', /C99999999/, [set([REG], { lcsc: 'C99999999' })]],
  ['Nummer gelöscht', 'offen', /ohne LCSC/, [set([REG], { lcsc: '' })]],

  // ---------- nicht bestückt ----------
  ['Regler und Controller nicht bestückt', 'sperrt', new RegExp(MCU + '|Controller|Mikrocontroller|ESP32'), [set([REG, MCU], { dnp: true })]],
  ['nur der Regler nicht bestückt', 'offen', new RegExp(`${REG}.*nicht bestück|nicht bestück.*${REG}`, 'i'), [set([REG], { dnp: true })]],
  ['Schalttransistor nicht bestückt', 'sperrt', /Lastausgang/, [set([DRV], { dnp: true })]],
  ['Freilaufdiode nicht bestückt', 'offen', new RegExp(`nicht bestück.*${FREE}`, 'i'), [set([FREE], { dnp: true })]],
  ['Rückführteiler nicht bestückt', 'offen', /nicht bestück/i, [set([LOW, TOP], { dnp: true })]],
  ['Klemmen nicht bestückt', 'offen', /nicht bestück/i, [set(PLUG, { dnp: true })]],
  ['Ausgangskondensatoren nicht bestückt', 'offen', /nicht bestück/i, [set(LCAP.slice(0, 2), { dnp: true })]],

  // ---------- Schaltplan und Platine ----------
  ['Regler nur im Schaltplan entfernt', 'sperrt', /Schaltplan/, [['schematic_remove_part', { ref: REG }]]],
  ['Masse des Schalters nur im Schaltplan gelöst', 'sperrt', /Schaltplan/, [['schematic_disconnect', { pins: [`${DRV}.${b0.footprints.find(f => f.ref === DRV)!.pads.find(p => /GND/.test(b0.nets[p.net]))!.num}`] }]]],
  ['Widerstand nur im Schaltplan ergänzt', 'sperrt', /Schaltplan/, [['schematic_add_part', { symbol: 'Device:R', value: '10k', footprint: 'Resistor_SMD:R_0603_1608Metric', ref: 'R90' }], ['schematic_connect', { net: 'SDA', pins: ['R90.1'] }], ['schematic_connect', { net: 'GND', pins: ['R90.2'] }]]],

  // ---------- Lage und Größe ----------
  ['20 % kleiner, ohne etwas zu versetzen', 'sperrt', /neben der Platine|Außerhalb|Rand|Kante/, [['set_outline', { shape: 'rect', width: W * 0.8, height: H * 0.9 }]]],
  ['Befestigungslöcher neben der Platine', 'sperrt', /neben der Platine|Außerhalb/, [['move_component', { ref: HOLES[0], x: X - 40, y: Y + 10 }]]],
  ['Platine viel größer, Klemme mitten drin', 'offen', new RegExp(`${LOADJ}|Kante|Stecker`), [['set_board_size', { width: 160, height: 160 }]]],
  ['Klemme in die Mitte versetzt', 'offen', /./, [['move_component', { ref: LOADJ, x: X + W / 2, y: Y + H / 2 }], ['route_all', {}]]],

  // ---------- unplausible Werte ----------
  ['CC-Widerstände 51k', 'offen', /CC/, [set(CC, { value: '51k', lcsc: 'C23196' })]],
  ['I²C-Pull-ups 10 Ω', 'offen', /I²C|Pull/, [set(PULL, { value: '10', lcsc: 'C22859' })]],
  ['I²C-Pull-ups 1 MΩ', 'offen', /I²C|Pull/, [set(PULL, { value: '1M', lcsc: 'C22935' })]],
  ['Drossel 0,1 µH', 'offen', new RegExp(COIL + '|Drossel|Spule|Rippel'), [set([COIL], { value: '0,1µH', lcsc: 'C1' })]],
  ['Freilaufdiode 1N4148 bei 3 A', 'offen', new RegExp(`${FREE}|1N4148`), [set([FREE], { value: '1N4148', lcsc: 'C1' })]],
  ['Eingangskondensator 6,3 V an 12 V', 'offen', /6,3|Spannung/, [set([find(/^C\d+ 10µF/, /VIN/)], { value: '10µF/6,3V', lcsc: 'C1' })]],
  ['ESP32-C3 auf dem Platz des S3', 'offen', new RegExp(`${MCU}|ESP32`), [set([MCU], { value: 'ESP32-C3-WROOM-02', lcsc: 'C1' })]],
  ['Schalttransistor 2N7002 bei 3 A', 'offen', new RegExp(`${DRV}|2N7002`), [set([DRV], { value: '2N7002', lcsc: 'C1' })]],

  // ---------- Kupfer ----------
  ['Festspannungsregler AP63205 vor dem Teiler', 'sperrt', new RegExp(`${REG}.*AP63205`), [['set_part_fields', { refs: [REG], value: 'AP63205WU', lcsc: 'C2071056' }]]],
  ['Versorgungspin des Reglers gelöst', 'offen', new RegExp(`${REG} Pin`), [['schematic_disconnect', { pins: [`${REG}.${IN}`] }], ['sync_to_board', {}], ['route_all', {}]]],
  ['Diode und Herstellernummer geändert, alte Bestellnummer fällt weg', 'offen', /ohne LCSC/, [['set_part_fields', { refs: [FREE], value: 'SS510', mpn: 'SS510' }]]],
  ['Wert nur im Schaltplan geändert', 'sperrt', /Schaltplan|liefert/, [['schematic_apply', { parts: [{ refs: [LOW], value: '33k' }], to_board: false }]]],
  ['Laststrom über 0,2 mm neu verlegt', 'offen', /schmal|LOAD1/, [['remove_tracks', { net: 'LOAD1_N' }], ['set_net_rules', { rules: [{ nets: ['LOAD1_N'], width: 0.2 }] }], ['route_all', {}]]],
  ['Versorgung läuft über die Fläche, Bahnen dazu entfernt', 'gut', null, [['remove_tracks', { net: 'VIN' }], ['route_all', {}]]],
  ['eine Bahn gelöscht', 'sperrt', /offene Verbindung/, [['remove_tracks', { net: 'SDA' }]]]
]

console.log(`Grundplatine: ${b0.footprints.length} Bauteile, ${Math.round(W)} × ${Math.round(H)} mm; Regler ${REG}, Controller ${MCU}, Schalter ${DRV}, Teiler ${TOP}/${LOW}`)
const wrong: string[] = []
for (const [name, want, why, steps] of CASES) {
  if (only && !name.toLowerCase().includes(only)) continue
  const d = desk(base)
  try {
    for (const [t, a] of steps) await d.call(t, a)
    // Von einer KI geprüft ist hier jeder Stand: Es geht um das, was BoardLab selbst bemerkt
    d.s.board = geprueft(d.s.board!); const r = JSON.parse(await d.call('release_check')) as { verdict: string; summary: string; blockers: string[]; open_points: string[] }
    const right = want === 'gut' ? r.verdict === 'bestellfertig' : want === 'sperrt' ? r.verdict === 'nicht fertig' : r.verdict !== 'bestellfertig', said = [...r.blockers, ...r.open_points].join(' | '), named = !why || why.test(said)
    ok(right && named, `${want.padEnd(6)} ${name}: ${r.verdict}${right && !named ? `, aber der Grund ${why} fehlt` : ''}${said ? ' – ' + said.slice(0, 260) : ''}`)
    if (!(right && named)) wrong.push(name)
  } catch (e) { ok(false, `${want.padEnd(6)} ${name}: ${(e as Error).message.slice(0, 300)}`); wrong.push(name) }
}
console.log(`${CASES.length} Änderungen, ${wrong.length} falsch beurteilt`)
console.log(fails ? `\n${fails} Fehler` : '\nAlles in Ordnung')
process.exit(fails ? 1 : 0)
