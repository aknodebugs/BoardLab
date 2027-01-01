// Erzeugender Test des Leistungsbaums: zufällig zusammengesetzte Versorgungen und Lasten, deren wahrer Strom hier eigenständig gerechnet wird,
// ohne den Code des Baums. Geprüft wird:
//   1. Kein Strom, der als vollständig gilt, ist kleiner als die Wahrheit. Was der Nutzer nicht nennt und die Schaltung nicht verrät, hat hier
//      einen festen, zufälligen Wert: Der Baum kennt ihn nicht und muss dann „mindestens" sagen.
//   2. Keine Eingabe bleibt still: Sie wirkt im Baum, steht als Hinweis da oder wird mit einer Meldung abgelehnt.
// Die Wahrheitswerte stammen aus Datenblättern (Spulenleistung, größte Stromaufnahme) oder sind frei gewürfelt, nie aus Richtwerten des Programms.
//   3. Ein Messwiderstand, in der Zuleitung oder zwischen Stützkondensator und Schalter, gilt nie als geprüft, wenn sein wahrer Verlust größer ist.
//   3b. Dasselbe gilt für jedes Teil mit bekannter Wahrheit: Schalttransistor, regelnder Transistor (Spannung am Transistor mal Strom), Messwiderstand
//      hinter einer nicht genannten Last, Diode und Regler vor einem Akku, Vorwiderstand eines Speicherkondensators, Linearregler.
//   4. Schaltungen, in denen alles bekannt ist, gelten meist auch als vollständig (sonst wäre 1. wertlos).
//   npx tsx tests/leistungsbaumZufall.ts [Fälle] [Startwert]
import type { Board, Footprint } from '../src/core/model'
import type { PkgInfo } from '../src/core/packages'
import { applyPlugs, treeText } from '../src/core/current/plugAsk'
import { powerTree, type TreeNode } from '../src/core/current/tree'
import { plugPowers, treeAmps, treeTerms } from '../src/core/current/treeUse'
import { unproven } from '../src/core/thermal/autoPower'

const N = +(process.argv[2] ?? 3000), SEED = +(process.argv[3] ?? 20261231)
let state = SEED; const rnd = () => { state = state + 0x6d2b79f5 | 0; let t = Math.imul(state ^ state >>> 15, 1 | state); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
const pick = <T,>(l: readonly T[]): T => l[Math.floor(rnd() * l.length)], chance = (p: number) => rnd() < p, between = (a: number, b: number) => a + (b - a) * rnd(), r2 = (v: number) => +v.toPrecision(2)
type Spec = [ref: string, value: string, lib: string, pads: Record<string, string>, dnp?: boolean]
const R = 'Resistor_SMD:R_1206_3216Metric', RP = 'Resistor_THT:R_Axial_Power_L25', C = 'Capacitor_SMD:C_1206_3216Metric', Q = 'Package_TO_SOT_THT:TO-220-3_Vertical', D = 'Diode_SMD:D_SMA', L = 'Inductor_SMD:L_12x12mm', K = 'TerminalBlock:TerminalBlock_bornier-2_P5.08mm', SO8 = 'Package_SO:SOIC-8_3.9x4.9mm_P1.27mm', RL = 'Relay_THT:Relay_SPDT'
function make(list: Spec[]): Board {
  const nets = ['', ...new Set(list.flatMap(s => Object.values(s[3])))]
  const footprints = list.map(([ref, value, lib, pads, dnp], k) => ({ ref, value, lib, props: {}, dnp: !!dnp, excludeFromBom: false, excludeFromPos: false, side: 'top', at: { x: k * 20, y: 0, rot: 0 }, localGraphics: [], graphics: [], texts: [], models: [],
    pads: Object.entries(pads).map(([pin, n], i) => ({ num: String(i + 1), pin: pin.split('/')[0], type: 'smd', shape: 'rect', local: { x: i * 2, y: 0 }, lrot: 0, w: pin.endsWith('/groß') ? 4 : 1, h: pin.endsWith('/groß') ? 4 : 1, at: { x: k * 20 + i * 2, y: 0 }, size: pin.endsWith('/groß') ? { x: 4, y: 4 } : { x: 1, y: 1 }, rot: 0, layers: ['F.Cu'], net: nets.indexOf(n) })) }) as unknown as Footprint)
  return { name: 'Probe', nets, footprints, tracks: [], vias: [], zones: [], graphics: [], texts: [], outline: [], copperLayers: ['F.Cu', 'B.Cu'], copperThickness: {}, thickness: 1.6, bbox: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, warnings: [] } as unknown as Board
}
const pkgs = (b: Board) => new Map(b.footprints.map(f => [f.ref, { kind: /^R_/.test(f.lib.split(':')[1]) ? 'chipR' : /^TO-/.test(f.lib.split(':')[1]) ? 'to220' : /^Term/.test(f.lib.split(':')[1]) ? 'terminal' : 'gullwing', cx: 0, cy: 0, l: 5, w: 4, h: 1, theta: 60, label: '' } as PkgInfo]))

interface Case { parts: Spec[]; /** wahrer Strom je Netz (A, Mittelwert) */ truth: Map<string, number>; said: Record<string, string>; /** alles bekannt oder eingetragen */ known: boolean; log: string[]; shunt?: { ref: string; ohm: number; net: string }; /** Messwiderstände mit eigenem Effektivstrom (A) */ pulse: { ref: string; ohm: number; eff: number }[]; /** Z-Dioden als Regler: wahrer Verlust (W) */ heat: { ref: string; w: number }[]; /** Zuleitungsnetze vom Stecker zur Schiene */ path: string[]; /** wahrer Verlust einzelner Teile (W); clear: Ansteuerung, Strom und Typ sind bekannt, der Wert sollte also belegt sein */ loss: { ref: string; w: number; clear?: boolean }[]; /** eingetragene Aufnahme einzelner Bausteine (W) */ watts: Record<string, number> }

/** Relais mit Spulenleistung laut Datenblatt (W): Songle SRD, Omron G2RL, G5V-1, G5Q, G6K; dazu Typen, die das Programm nicht kennt, mit frei gewählter Leistung im üblichen Bereich */
const RELAY: [string, number, boolean][] = [['SRD-#VDC-SL-C', 0.36, true], ['SRD-#VDC-SD-C', 0.45, true], ['G2RL-1 DC#', 0.4, true], ['G5V-1 DC#', 0.15, true], ['G5Q-1 DC#', 0.4, true], ['G6K-2F DC#', 0.1, true], ['RX-77 #V', 0.9, false], ['KLR30 #V', 0.6, false], ['Relais #V', 0.2, false]]
function build(): Case {
  const parts: Spec[] = [], truth = new Map<string, number>(), said: Record<string, string> = {}, log: string[] = []; let k = 0, plug = 1, known = true, shunt: Case['shunt']; const loss: Case['loss'] = [], watts: Case['watts'] = {}, pulse: Case['pulse'] = [], heat: Case['heat'] = []
  const id = (p: string) => p + (++k), U = pick([5, 12, 12, 24, 24, 36]), odd = chance(0.4), nets = new Map<string, string>()
  /** Netznamen: sprechend oder nichtssagend; Bedeutung hat nur, was hier ausdrücklich so heißt */
  const net = (n: string) => { let x = nets.get(n); if (!x) nets.set(n, x = odd || !/^[A-Z0-9_]+$/.test(n) ? pick(['N$', '$1N', 'Net-(X', 'PUMPE_', 'TEST', 'EN_12V_']) + (nets.size + 10) : n); return x }
  const cap = (n: string, v = '10uF') => parts.push([id('C'), v, C, { 1: n, 2: 'GND' }])
  const main = 'J1'; let at = `+${U}V`; const path = [at]; parts.push([main, pick(['Klemme', 'Netzteil', 'DC IN']), K, { 1: at, 2: 'GND' }]); said.J1 = `${U} V`; if (chance(0.5)) cap(at)
  // Zuleitung: Sicherung, Messwiderstand, Brücke, Ferrit
  for (let i = Math.floor(rnd() * 4); i > 0; i--) { const to = net('VL' + i), t = pick(['F', 'R0', 'RS', 'FB'] as const); if (t === 'F') parts.push([id('F'), '10A', 'Fuse:Fuse_1206', { 1: at, 2: to }]); else if (t === 'R0') parts.push([id('R'), '0', R, { 1: at, 2: to }]); else if (t === 'FB') parts.push([id('FB'), '120R@100MHz', 'Inductor_SMD:L_0805_2012Metric', { 1: at, 2: to }]); else { const ref = id('R'), ohm = pick([0.002, 0.005, 0.01, 0.05]); parts.push([ref, String(ohm), 'Resistor_SMD:R_2512_6332Metric', { 1: at, 2: to }]); shunt = { ref, ohm, net: to } } at = to; path.push(to) }
  cap(at, '100uF')
  const draw = (n: string, a: number) => truth.set(n, (truth.get(n) ?? 0) + a)
  /** Angabe zu einer Last von a Ampere an u Volt, in zufälliger Einheit; oder keine */
  const tell = (ref: string, a: number, u: number, onlyAmps = false) => { if (chance(0.65)) { said[ref] = onlyAmps ? `${a} A` : pick([`${a} A`, `${+(a * u).toPrecision(6)} W`, `${+(u / a).toPrecision(6)} Ohm`, `${u} V ${a} A`]); log.push(`${ref}: ${said[ref]}`) } else { known = false; log.push(`${ref} zieht ${a} A, nicht genannt`) } }
  let clear = false, slow = false
  /** PWM über Widerstand und Kondensator ans Gate. Die Wahrheit kommt aus der Zeitkonstante: Ab einer Periode bei 25 kHz (40 µs) steht am Gate eine Gleichspannung */
  const filter = (g: string): boolean => { const from = net('FI' + k), [rt, ro] = pick([['100', 100], ['1k', 1e3], ['4.7k', 4.7e3], ['10k', 1e4], ['100k', 1e5]] as const), [ct, cf] = pick([['1nF', 1e-9], ['100nF', 1e-7], ['470nF', 4.7e-7], ['1uF', 1e-6], ['10uF', 1e-5]] as const); parts.push([id('R'), rt, R, { 1: from, 2: g }]); cap(g, ct); const src = pick(['STM32F103C8T6', 'TC4427', '74HC14'])
    parts.push([id('U'), src, SO8, { [src === 'TC4427' ? 'OUTA' : src === '74HC14' ? '1Y' : 'PA1']: from, GND: 'GND' }]); log.push(`PWM über ${rt} und ${ct}`); return ro * (cf + 2e-9) > 4e-5 }
  /** Ansteuerung eines Gates: mal mit erkennbarem Treiber, mal gar nicht zu sehen */
  const drive = (g: string) => {
    if (chance(0.5)) parts.push([id('R'), '10k', R, { 1: g, 2: 'GND' }])
    slow = false; if (chance(0.15)) { slow = filter(g); clear = false; return }
    const how = pick(['mcu', 'mcu', 'treiber', 'logik', 'nichts', 'stecker'] as const), from = chance(0.5) ? g : net('GV' + k); if (from !== g) parts.push([id('R'), pick(['10', '100', '470']), R, { 1: from, 2: g }]); clear = /mcu|treiber|logik/.test(how)
    if (how === 'mcu') parts.push([id('U'), pick(['STM32F103C8T6', 'ATTINY85']), SO8, { PA1: from, GND: 'GND' }]); else if (how === 'treiber') parts.push([id('U'), 'TC4427', SO8, { OUTA: from, GND: 'GND' }]); else if (how === 'logik') parts.push([id('U'), '74HC14', SO8, { '1Y': from, GND: 'GND' }]); else if (how === 'stecker') parts.push(['J' + ++plug + '9', 'Stiftleiste', 'Connector_PinHeader_2.54mm:PinHeader_1x02', { 1: from, 2: 'GND' }])
  }
  // Einschaltwiderstand bei 25 °C, typisch laut Datenblatt (Ω): IRLZ44N 22 mΩ höchstens bei 10 V, AO3400 um 20 mΩ; der dritte Typ ist erfunden
  const RON: Record<string, number> = { IRLZ44N: 0.018, AO3400: 0.02, XQF77N: 0.05 }; let last = ''
  const fet = (d: string, s: string, g = net('G' + k)) => { const ref = id('Q'); last = pick(['IRLZ44N', 'AO3400', 'XQF77N']); parts.push([ref, last, Q, { G: g, D: d, S: s }]); drive(g); return ref }
  /** Schalter, durch den a Ampere fließen */
  const conducts = (ref: string, a: number, u: number) => loss.push({ ref, w: slow ? u * a / 4 : a * a * RON[last], clear: clear && last === 'IRLZ44N' })
  /** Was ein Gate regelt statt schaltet: Operationsverstärker, Referenz, Potentiometer, Z-Diode, Strombegrenzer, Komparator mit Rückführung, unbekannter Baustein */
  const steer = (g: string, sense: string, supply: string, foot = false) => {
    // Eine Z-Diode nach Masse hält das Gate fest: Mit der Quelle fast auf Masse schaltet der Transistor damit voll durch, nur als Folger regelt er
    const how = pick(['op', 'op', 'ref', 'poti', foot ? 'op' : 'zener', 'grenze', 'komp', 'fremd', 'rc', 'einzeln', 'einzeln', 'regler', 'regler', 'regler'] as const); log.push(`geregelt durch ${how}`)
    /** Messpunkt: die Last selbst oder ein Teiler davon */
    const fb = (): string => { if (chance(0.3)) return sense; const f = net('FB' + k); parts.push([id('R'), pick(['10k', '68k']), R, { 1: sense, 2: f }], [id('R'), '10k', R, { 1: f, 2: 'GND' }]); return f }
    if (how === 'rc') { parts.push([id('R'), '10k', R, { 1: net('FI' + k), 2: g }], [id('U'), 'ATTINY85', SO8, { PA1: net('FI' + k), GND: 'GND' }]); cap(g, '1uF') }
    // Regler aus Einzelteilen: ein oder zwei Transistoren messen die Lastseite und steuern das Gate
    else if (how === 'einzeln') { const f = fb(), two = chance(0.4), m = two ? net('VS' + k) : g; parts.push([id('Q'), 'BC547', Q, { B: f, C: m, E: 'GND' }], [id('R'), '10k', R, { 1: supply, 2: g }]); if (two) parts.push([id('R'), '10k', R, { 1: supply, 2: m }], [id('Q'), pick(['BC547', 'AO3400']) === 'BC547' ? 'BC547' : 'BC337', Q, { B: m, C: g, E: 'GND' }]) }
    // Reglerbaustein: Der Ausgang heißt oft wie bei einem Gate-Treiber. Seine eigene Aufnahme ist manchmal eingetragen
    else if (how === 'regler') { const u = id('U'); parts.push([u, pick(['MIC5158', 'MCP73843', 'LT1575', 'TPS74901', 'XQ5158', 'BD3550']), SO8, { VDD: supply, [pick(['GATE', 'DRV', 'DRIVE', 'OUT', 'GDRV'])]: g, [pick(['FB', 'EA', 'SENSE', 'VBAT'])]: fb(), GND: 'GND' }]); if (chance(0.7)) watts[u] = 0.05 }
    else if (how === 'op') parts.push([id('U'), pick(['LM358', 'MCP6002', 'TL072']), SO8, { 'V+': supply, 'V-': 'GND', OUT1: g, 'IN1-': sense, 'IN1+': net('SOLL' + k) }]); else if (how === 'ref') parts.push([id('U'), 'TL431', 'Package_TO_SOT_SMD:SOT-23', { K: g, A: 'GND', REF: net('RF' + k) }], [id('R'), '4.7k', R, { 1: supply, 2: g }])
    else if (how === 'poti') parts.push([id('RV'), '10k', 'Potentiometer_THT:Potentiometer', { 1: supply, 2: g, 3: 'GND' }]); else if (how === 'zener') parts.push([id('D'), 'BZX84C5V1', D, { K: g, A: 'GND' }], [id('R'), '4.7k', R, { 1: supply, 2: g }])
    else if (how === 'grenze') parts.push([id('Q'), 'BC547', Q, { C: g, B: sense, E: 'GND' }], [id('R'), '10k', R, { 1: supply, 2: g }]); else if (how === 'komp') parts.push([id('U'), 'LM393', SO8, { VCC: supply, GND: 'GND', OUT1: g, 'IN1-': sense, 'IN1+': net('SOLL' + k) }], [id('R'), '10k', R, { 1: supply, 2: g }]); else parts.push([id('U'), 'XQ1234', SO8, { VCC: supply, GND: 'GND', OUT: g }])
    return how
  }
  /** Verbraucher an einer Schiene; zurück kommt der wahre Strom daraus */
  const load = (n: string, u: number, deep: boolean): number => {
    const kind = pick(['klemme', 'klemme', 'lowside', 'lowside', 'relais', 'highside', 'pfet', 'heizer', 'heizer', 'led', 'motor', 'motorOhne', 'fremd', 'pixel', 'feld', 'lampe', 'doppel', 'mcu', 'bruecke', 'brueckeInnen', 'boost', 'buckDiode', 'follower', 'nichtda', 'teiler', 'fahne', 'punkt', 'modul', 'modul', 'zregler', 'zregler', 'shuntPuls', 'shuntPuls', 'spulen', 'senke', 'senke', 'laengs', 'laengs', 'messLast', 'messLast', 'akkuDiode', 'akkuDiode', 'akkuRegler', 'speicher', 'laden', 'drehstrom', 'schalter', 'schalter', 'schalter', 'schalter', 'schalter', 'schalter'] as const), a = r2(between(0.3, 8)), j = 'J' + ++plug
    log.push(`${kind} an ${n}`)
    switch (kind) {
      case 'klemme': parts.push([j, pick(['Klemme', 'LED-Streifen', 'Ausgang']), K, { 1: n, 2: 'GND' }]); tell(j, a, u); return a
      case 'lowside': { const o = net('O' + plug), q = fet(o, 'GND'); conducts(q, a, u); parts.push([j, 'Ventil', K, { 1: n, 2: o }]); if (chance(0.5)) parts.push([id('D'), 'SS34', D, { K: n, A: o }]); tell(j, a, u); return a }
      case 'relais': { const o = net('O' + plug), c = net('KC' + plug), named = chance(0.5); const [type, watt, listed] = pick(RELAY); parts.push([id('K'), type.replace('#', String(u)), RL, named ? { A1: n, A2: c, COM: n, NO: o } : { 1: n, 2: c, 3: n, 4: o }]); known = known && named && listed; fet(c, 'GND'); parts.push([id('D'), '1N4148', D, { K: n, A: c }]); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a + watt / u }
      case 'highside': { const o = net('O' + plug), t = pick(['BTS50085-1TMA', 'VN5E010AH', 'TPS1H100-Q1', 'XPS4711', 'HSW22']); known = known && !/^(XPS|HSW)/.test(t); parts.push([id('U'), t, SO8, { [pick(['VBB', 'VCC', 'VS'])]: n, IN: net('IN' + plug), OUT: o, GND: 'GND' }]); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a }
      case 'pfet': { const o = net('O' + plug), g = net('G' + plug); parts.push([id('Q'), 'IRF9540', Q, { G: g, D: o, S: n }], [id('R'), '10k', R, { 1: g, 2: n }], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a }
      case 'heizer': { const r = pick([1, 2.2, 4.7, 10, 47]), sw = chance(0.6), o = sw ? net('H' + plug) : 'GND'; parts.push([id('R'), String(r), RP, { 1: n, 2: o }]); if (sw) { const s = chance(0.4) ? net('S' + plug) : 'GND'; conducts(fet(o, s), u / (r + 0.05), u); if (s !== 'GND') { const m = id('R'); parts.push([m, '0.01', R, { 1: s, 2: 'GND' }]); loss.push({ ref: m, w: (u / (r + 0.05)) ** 2 * 0.01 }) } } return u / (r + 0.03) }
      case 'led': { const cnt = u > 11 ? 3 : 1, r = pick([1, 4.7, 47, 470]); let x = net('LA' + plug); parts.push([id('R'), String(r), R, { 1: n, 2: x }]); for (let i = 0; i < cnt; i++) { const y = i === cnt - 1 ? chance(0.5) ? 'GND' : net('LK' + plug) : net(`L${i}_${plug}`); parts.push([id('D'), 'XPE2 LED', 'LED_SMD:LED_3535', { A: x, K: y }]); x = y } if (x !== 'GND') fet(x, 'GND'); known = known && r >= 470; return Math.max(0, u - 3 * cnt) / r }
      case 'motor': { const o = chance(0.6) ? net('M' + plug) : 'GND', p = pick(['M', 'FAN', 'HE', 'LA', 'Y']); parts.push([id(p), chance(0.5) ? `Last ${u}V ${a}A` : `Last ${+(a * u).toPrecision(6)}W`, 'Eigene:Last', { 1: n, 2: o }]); if (o !== 'GND') fet(o, 'GND'); return a }
      case 'motorOhne': { const o = chance(0.6) ? net('M' + plug) : 'GND', p = pick(['M', 'FAN', 'HE', 'EL', 'XY']); parts.push([id(p), 'Pumpe', 'Eigene:Last', { 1: n, 2: o }]); if (o !== 'GND') conducts(fet(o, 'GND'), a, u); known = false; return a }
      case 'fremd': { parts.push([id('U'), pick(['XQ7731', 'ZZ100', 'MODUL-X']), SO8, chance(0.7) ? { VDD: n, GND: 'GND', OUT: net('X' + plug), IN: net('XI' + plug) } : { 1: n, 2: 'GND', 3: net('X' + plug) }]); known = false; return a }
      case 'pixel': { const c = 1 + Math.floor(rnd() * 40); for (let i = 0; i < c; i++) parts.push([id(pick(['D', 'LED'])), 'WS2812B', 'LED_SMD:LED_WS2812B', { VDD: n, DOUT: net(`DO${i}_${plug}`), VSS: 'GND', DIN: net(`DO${i - 1}_${plug}`) }]); return c * 0.05 }
      case 'feld': { const o = net('O' + plug); parts.push([id('U'), pick(['ULN2803A', 'TPIC6B595']), SO8, { '1C': o, COM: n, GND: 'GND', '1B': net('B' + plug) }]); parts.push([j, 'Ventil', K, { 1: n, 2: o }]); tell(j, a, u); return a }
      case 'lampe': { const o = net('O' + plug); parts.push([id('Q'), 'IRF9540', Q, { G: net('G' + plug), D: o, S: n }], [id('LA'), `Halogen ${u}V ${+(a * u).toPrecision(6)}W`, 'Eigene:Lampe', { 1: o, 2: 'GND' }]); return a }
      case 'doppel': { const o = net('O' + plug); parts.push([id('Q'), 'IRF7313', SO8, { S1: 'GND', G1: net('G' + plug), S2: 'GND', G2: net('GB' + plug), D1: o, D2: net('OB' + plug) }], [j, 'Ventil', K, { 1: n, 2: o }]); tell(j, a, u); return a }
      case 'mcu': parts.push([id('U'), 'STM32F103C8T6', SO8, { VDD: n, GND: 'GND', PA1: net('PA' + plug) }]); return 0.036
      case 'bruecke': { const x = net('PA' + plug), y = net('PB' + plug); for (const p of [x, y]) { fet(n, p); fet(p, 'GND') } parts.push([j, 'Motor', K, { 1: x, 2: y }]); tell(j, a, u); return a }
      case 'brueckeInnen': { const x = net('PA' + plug), y = net('PB' + plug), t = chance(0.6); for (const p of [x, y]) { fet(n, p); fet(p, 'GND') } parts.push([id('M'), t ? `Motor ${u}V ${a}A` : 'Motor', 'Eigene:Motor', { 1: x, 2: y }]); known = known && t; return a }
      case 'boost': { if (!deep) return 0; const v = u * 2, s = net('SW' + plug), o = `+${v}V_${plug}`, c = net('CS' + plug), i = r2(between(0.2, 2)); parts.push([id('L'), '47uH', L, { 1: n, 2: s }], [id('D'), 'MBR20100', Q, { A: s, K: o }], [id('R'), '0.01', R, { 1: c, 2: 'GND' }]); fet(s, c); cap(o, '470uF'); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, i, v); return i * v / 0.97 / u }
      case 'buckDiode': { if (!deep || u < 11) return 0; const s = net('SW' + plug), o = `+5V_${plug}`, i = r2(between(0.5, 6)); fet(n, s); parts.push([id('D'), 'MBR2045', Q, { A: 'GND', K: s }], [id('L'), '22uH', L, { 1: s, 2: o }]); cap(o, '470uF'); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, i, 5); return i * 5 / 0.97 / u }
      case 'follower': { const o = net('E' + plug), b = net('BB' + plug); parts.push([id('Q'), 'BD139', Q, { B: b, C: n, E: o }], [id('R'), '1k', R, { 1: n, 2: b }], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u, true); return a }
      case 'fahne': { parts.push([id(pick(['X', 'H', 'LF', 'CU'])), pick(['Lötfahne', 'M4 Einpressmutter', 'Stromschiene']), 'Eigene:Fahne', { 1: n, 2: n }]); known = false; return a }
      // Prüfpunkt als Lötfläche einer Leitung: am Namen oder an der Größe zu erkennen
      case 'punkt': { const big = chance(0.5); parts.push([id('TP'), big ? 'TP' : pick(['Motor +', 'Anschluss Pumpe', 'LAST+']), 'TestPoint:TestPoint_Pad', { [big ? '1/groß' : '1']: n }]); known = false; return a }
      // Modul oder unbekannter Regler speist eine zweite Schiene mit Klemme; sein Eigenbedarf und Verlust sind nicht bekannt
      case 'modul': { if (!deep) return 0; const v = 3.3, o = `+3V3_${plug}`, i = r2(between(0.1, 1.5)), eta = between(0.6, 0.95), own = r2(between(0.02, 0.3)); parts.push([id(pick(['U', 'A', 'MOD'])), pick(['ESP32-DevKitC', 'Arduino Nano', 'XC9999', 'DCDC-Modul']), SO8, chance(0.5) ? { [`${u}V`]: n, '3V3': o, GND: 'GND' } : { 1: n, 2: 'GND', 3: o }]); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, i, v); known = false; draw(o, i); return i * v / eta / u + own }
      case 'zregler': { const [t, uz] = pick([['BZX85C5V1', 5.1], ['1N4742A', 12], ['BZX84C9V1', 9.1], ['Z-Diode 15V', 15]] as const); if (u < uz + 1) return 0; const r = pick([47, 100, 220, 470]), o = net('VZ' + plug), dd = id('D'), full = (u - uz) / r, use = chance(0.5) ? r2(between(0.05, 0.7) * full) : 0; parts.push([id('R'), String(r), RP, { 1: n, 2: o }], [dd, t, D, { K: o, A: 'GND' }]); cap(o); if (use) parts.push([id('R'), String(+(uz / use).toPrecision(3)), R, { 1: o, 2: 'GND' }]); heat.push({ ref: dd, w: (full - use) * uz }); return full }
      // Abwärtswandler mit Messwiderstand hinter seinem Stützkondensator: Dort fließt der Pulsstrom, davor der Mittelwert
      case 'shuntPuls': { if (!deep || u < 11) return 0; const m = net('VP' + plug), s = net('SW' + plug), o = `+5V_${plug}`, i = r2(between(1, 10)), ref = id('R'), ohm = pick([0.002, 0.005, 0.01]); cap(n, '470uF'); parts.push([ref, String(ohm), 'Resistor_SMD:R_2512_6332Metric', { 1: n, 2: m }]); if (chance(0.5)) cap(m, '100nF'); fet(m, s); if (chance(0.5)) fet(s, 'GND'); else parts.push([id('D'), 'MBR2045', Q, { A: 'GND', K: s }]); parts.push([id('L'), '22uH', L, { 1: s, 2: o }]); cap(o, '470uF'); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, i, 5); pulse.push({ ref, ohm, eff: i * Math.sqrt(5 / u) }); return i * 5 / 0.97 / u }
      // Stromsenke: Der Transistor regelt, an ihm bleibt die Versorgung minus Spannung der Last. Mal nennt der Nutzer sie, mal nicht
      case 'senke': { const o = net('O' + plug), m = net('S' + plug), q = id('Q'), rs = id('R'), g = net('GS' + plug), i = r2(between(0.2, 3)), ul = r2(u * between(0.2, 0.85)), bjt = chance(0.25), typ = bjt ? 'BD139' : pick(['IRLZ44N', 'IRFP250', 'AO3400']); parts.push([j, 'LED', K, { 1: n, 2: o }], [q, typ, Q, bjt ? { B: g, C: o, E: m } : { G: g, D: o, S: m }], [rs, '0.1', 'Resistor_SMD:R_2512_6332Metric', { 1: m, 2: 'GND' }]); steer(g, m, n, true); if (chance(0.6)) { said[j] = chance(0.6) ? `${ul} V ${i} A` : `${i} A`; log.push(`${j}: ${said[j]}`) } else { known = false; log.push(`${j} zieht ${i} A, nicht genannt`) } loss.push({ ref: q, w: Math.max(0, u - ul - 0.1 * i) * i }, { ref: rs, w: i * i * 0.1 }); return i }
      // Längsregler: P-Kanal, N-Kanal als Folger oder Bipolartransistor zwischen Schiene und Last
      // Lastschalter mit klarer Ansteuerung: Controller, Treiber oder Logik über einen kleinen Widerstand
      case 'schalter': { const o = net('O' + plug), g = net('G' + k), from = net('GV' + k), q = id('Q'), chip = pick([['STM32F103C8T6', 'PA1'], ['TC4427', 'OUTA'], ['74HC14', '1Y']] as const), i = r2(between(0.3, 6)); parts.push([q, 'IRLZ44N', Q, { G: g, D: o, S: 'GND' }], [id('U'), chip[0], SO8, { [chip[1]]: from, GND: 'GND' }], [id('R'), pick(['10', '47', '100']), R, { 1: from, 2: g }], [j, 'Ventil', K, { 1: n, 2: o }]); if (chance(0.5)) parts.push([id('R'), '10k', R, { 1: g, 2: 'GND' }]); tell(j, i, u); loss.push({ ref: q, w: i * i * RON.IRLZ44N, clear: true }); return i }
      // Drehstrombrücke mit Messwiderstand je Zweig: Über eine Periode führt jeder Transistor I² · R/2 mit dem Strangstrom (effektiv)
      case 'drehstrom': { if (!deep || u < 11) return 0; const i = r2(between(2, 20)), ph = ['A', 'B', 'C'].map(x => net(`PH${x}${plug}`)), typ = pick(['IRLZ44N', 'AO3400']), pins: Record<string, string> = { VM: n, GND: 'GND' }; ph.forEach((o, x) => { const s = net(`SH${x}_${plug}`), h = net(`GH${x}_${plug}`), l = net(`GL${x}_${plug}`); pins['GH' + 'ABC'[x]] = h; pins['GL' + 'ABC'[x]] = l; for (const [g, d, e] of [[h, n, o], [l, o, s]]) { const q = id('Q'); parts.push([q, typ, Q, { G: g, D: d, S: e }]); loss.push({ ref: q, w: i * i * RON[typ] / 2 }) } const m = id('R'); parts.push([m, '0.001', 'Resistor_SMD:R_2512_6332Metric', { 1: s, 2: 'GND' }]); loss.push({ ref: m, w: i * i / 2 * 0.001 }) }); cap(n); const c = id('U'); parts.push([c, 'DRV8323', SO8, pins], [j, 'Motor', 'TerminalBlock:TerminalBlock_bornier-3_P5.08mm', { 1: ph[0], 2: ph[1], 3: ph[2] }]); said[j] = `${i} A`; if (chance(0.7)) watts[c] = 0.1; log.push(`${j}: ${i} A je Strang`); return Math.sqrt(1.5) * i * 0.85 }
      case 'laengs': { const o = net('O' + plug), q = id('Q'), g = net('GS' + plug), i = r2(between(0.2, 3)), ul = r2(u * between(0.3, 0.9)), t = pick(['IRF9540', 'IRLZ44N', '2N3055']); parts.push([q, t, Q, t === '2N3055' ? { B: g, C: n, E: o } : t === 'IRF9540' ? { G: g, D: o, S: n } : { G: g, D: n, S: o }], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); if (t === 'IRLZ44N' && chance(0.4)) parts.push([id('U'), 'STM32F103C8T6', SO8, { VDD: n, PA1: g, GND: 'GND' }]); else steer(g, o, n); if (chance(0.6)) { said[j] = chance(0.6) ? `${ul} V ${i} A` : `${i} A`; log.push(`${j}: ${said[j]}`) } else { known = false; log.push(`${j} zieht ${i} A, nicht genannt`) } loss.push({ ref: q, w: (u - ul) * i }); return i }
      // Geschaltete Last mit Messwiderstand im Fußpunkt; oft ohne Angabe
      case 'messLast': { const o = net('O' + plug), m = net('S' + plug), rs = id('R'), ohm = pick([0.01, 0.05, 0.1]); conducts(fet(o, m), a, u); parts.push([rs, String(ohm), 'Resistor_SMD:R_2512_6332Metric', { 1: m, 2: 'GND' }], [j, 'Pumpe', K, { 1: n, 2: o }]); loss.push({ ref: rs, w: a * a * ohm }); if (chance(0.5)) tell(j, a, u); else { known = false; log.push(`${j} zieht ${a} A, nicht genannt`) } return a }
      // Akku hinter Diode oder Regler: Er wird geladen, der Strom steht nur manchmal da
      case 'akkuDiode': { if (!deep) return 0; const o = net('VB' + plug), d = id('D'), bt = 'BT' + plug, i = r2(between(0.3, 5)); parts.push([d, pick(['SB1045', 'SS54']), D, { A: n, K: o }], [bt, 'Akku', 'Eigene:Akku', { '+': o, '-': 'GND' }]); cap(o); said[bt] = `${r2(u * 0.8)} V`; loss.push({ ref: d, w: 0.35 * i }); draw(o, i); if (chance(0.5)) said['>' + o] = `${i} A`; else known = false; log.push(`${bt} lädt mit ${i} A${said['>' + o] ? '' : ', nicht genannt'}`); return i }
      case 'akkuRegler': { if (!deep || u < 11) return 0; const v = net('VLR' + plug), o = net('VB' + plug), x = net('AD' + plug), d = id('D'), q = id('U'), bt = 'BT' + plug, i = r2(between(0.2, 1.4)); parts.push([q, 'LM317T', Q, { VIN: n, VOUT: v, ADJ: x }], [id('R'), '240', R, { 1: v, 2: x }], [id('R'), '1.2k', R, { 1: x, 2: 'GND' }], [d, 'SS54', D, { A: v, K: o }], [bt, 'Akku', 'Eigene:Akku', { '+': o, '-': 'GND' }]); cap(v); cap(o); said[bt] = '6 V'; loss.push({ ref: q, w: (u - 7.5) * i }, { ref: d, w: 0.35 * i }); draw(o, i); if (chance(0.5)) said['>' + o] = `${i} A`; else known = false; log.push(`${bt} lädt mit ${i} A${said['>' + o] ? '' : ', nicht genannt'}`); return i + 0.005 }
      case 'speicher': { const viaR = chance(0.6), o = viaR ? net('SC' + plug) : n, r = pick([4.7, 10, 22]), rr = id('R'), i = viaR ? u / r : r2(between(0.5, 5)); if (viaR) { parts.push([rr, String(r), RP, { 1: n, 2: o }]); loss.push({ ref: rr, w: i * i * r }) } else known = false; parts.push([id('C'), pick(['1F', '0.47F', '10F']), 'Capacitor_THT:CP_Radial', { 1: o, 2: 'GND' }]); return i }
      // Linearlader TP4056 mit Einstellwiderstand: 1200 V / R (Datenblatt), am leeren Akku rund 3,7 V
      case 'laden': { if (u !== 5) return 0; const o = net('VB' + plug), p = net('PR' + plug), q = id('U'), r = pick([1200, 2000, 2400]), i = 1200 / r; parts.push([q, 'TP4056', SO8, { VCC: n, BAT: o, PROG: p, GND: 'GND' }], [id('R'), String(r), R, { 1: p, 2: 'GND' }], ['BT' + plug, 'LiPo', 'Eigene:Akku', { '+': o, '-': 'GND' }]); cap(o); loss.push({ ref: q, w: 1.3 * i }); return i }
      case 'spulen': { const cnt = 1 + Math.floor(rnd() * 12), [type, watt, listed] = pick(RELAY); for (let i = 0; i < cnt; i++) { const c = net(`KS${i}_${plug}`); parts.push([id('K'), type.replace('#', String(u)), RL, { A1: n, A2: c, COM: `KA${plug}_${i}`, NO: `KB${plug}_${i}` }]); fet(c, 'GND') } known = known && listed; return cnt * watt / u }
      case 'nichtda': { const o = net('NB' + plug); parts.push([id('R'), '0', R, { 1: n, 2: o }, true], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); return 0 }
      case 'teiler': { const o = net('T' + plug); parts.push([id('R'), '10k', R, { 1: n, 2: o }], [id('R'), '10k', R, { 1: o, 2: 'GND' }]); return u / 20000 }
    }
  }
  let sum = 0; for (let i = 1 + Math.floor(rnd() * 4); i > 0; i--) sum += load(at, U, true)
  // Zweite Schiene hinter einem Regler
  if (U >= 12 && chance(0.6)) {
    const lin = chance(0.4), o = '+5V'; if (lin) parts.push([id('U'), 'LM7805', Q, { VIN: at, GND: 'GND', VOUT: o }]); else { const s = net('SWB'); parts.push([id('U'), 'LM2596S-5.0', Q, { VIN: at, OUT: s, FB: o, GND: 'GND', ON: 'GND' }], [id('L'), '47uH', L, { 1: s, 2: o }], [id('D'), 'SS54', D, { K: s, A: 'GND' }]) }
    cap(o); let s = 0; for (let i = 1 + Math.floor(rnd() * 2); i > 0; i--) s += load(o, 5, false); s = Math.min(s, lin ? 1 : 3); if (lin) loss.push({ ref: parts.find(p => p[1] === 'LM7805')![0], w: (U - 5) * s }); draw(o, s); sum += lin ? s : s * 5 / 0.97 / U
  }
  for (const n of path) draw(n, sum)
  // Dinge, die nichts ändern
  if (chance(0.3)) parts.push([id('R'), pick(['0', '10k']), R, { 1: at, 2: 'GND' }, true]); if (chance(0.3)) parts.push([id('TP'), 'TP', 'TestPoint:TestPoint_Pad', { 1: at }])
  return { parts, truth, said, known, log, shunt, path, pulse, heat, loss, watts }
}

/** Fund mit Startwert und ganzer Schaltung merken, bis zu drei je Art */
const found = (kind: string, text: string) => { const l = say.get(kind) ?? []; say.set(kind, l); if (l.length < 3) l.push(text.replace(/\s*\n\s*/g, ' | ')) }
const count = { netze: 0, voll: 0, zuKlein: 0, eingaben: 0, still: 0, abgelehnt: 0, bekannt: 0, bekanntVoll: 0, shunt: 0, shuntFalsch: 0, heat: 0, heatFalsch: 0, loss: 0, lossFalsch: 0, klar: 0, klarVoll: 0, quelle: 0, stumm: 0, stummFalsch: 0 }, say = new Map<string, string[]>(), open = new Map<string, number>()
for (let i = 0; i < N; i++) {
  const from = state, k = build(); let b = make(k.parts); const seen: string[] = [], refused: string[] = []
  const plan = () => `Startwert ${from}: ${k.log.join('; ')}\n      ${k.parts.filter(p => !/^(C|TP)/.test(p[0])).map(p => `${p[0]} ${p[1]} ${Object.entries(p[3]).map(([x, n]) => `${x}:${n}`).join(' ')}${p[4] ? ' (leer)' : ''}`).join(' | ')}`
  for (const [ref, text] of Object.entries(k.said)) { count.eingaben++; try { b = applyPlugs(b, { [ref]: text }) } catch (e) { refused.push(ref); count.abgelehnt++; seen.push((e as Error).message) } }
  if (b.plugs) b = { ...b, plugs: { ...b.plugs, ...Object.fromEntries(Object.entries(k.watts).map(([ref, watts]) => ['#' + ref, { watts }])) } }
  if (!b.plugs || refused.includes('J1')) { found('still', `Die Versorgung wird nicht angenommen: ${seen[0]}\n      ${plan()}`); count.still++; continue }
  const t = powerTree(b), amps = treeAmps(b), walk = (n: TreeNode): TreeNode[] => [n, ...n.children.flatMap(walk)], nodes = t.sources.flatMap(walk)
  for (const [n, a] of k.truth) {
    count.netze++; const f = amps.get(n); if (!f) { const x = t.flows.get(b.nets.indexOf(n)); if (x?.complete && a > 0.02) { count.zuKlein++; found('zuKlein', `${n}: 0 A gilt als vollständig, wahr sind ${a.toPrecision(3)} A\n      ${plan()}`) } continue }
    if (f.complete) { count.voll++; if (f.a < 0.93 * a - 0.02) { count.zuKlein++; found('zuKlein', `${n}: ${f.a.toPrecision(3)} A gelten als vollständig, wahr sind ${a.toPrecision(3)} A\n      ${plan()}`) } }
  }
  for (const [ref, text] of Object.entries(k.said)) if (!refused.includes(ref)) {
    const v = nodes.some(n => n.trust === 'eingabe' && n.amps > 0 && n.refs.includes(ref)) || ref === 'J1' && nodes[0]?.volts !== undefined || ref.startsWith('>') && nodes.some(n => /laden$|hinein$/.test(n.title) && n.amps > 0) || ref.startsWith('BT') && t.rows.some(r => r.refs.includes(ref) && r.volts?.given) || t.notes.some(n => n.includes(ref)); if (!v) { count.still++; found('still', `Eingabe ${ref} „${text}" bleibt ohne Wirkung und ohne Hinweis\n      ${plan()}`) }
  }
  if (process.env.ZEIGE) { console.log(plan()); for (const r of t.rows) console.log(' ', r.role, r.kind, r.key, r.refs.join('+'), r.title, JSON.stringify(r.input)); treeText(t).forEach(l => console.log('  |', l)); t.notes.forEach(l => console.log('  !', l)); for (const f of t.flows.values()) console.log('  ', b.nets[f.net], f.amps.toPrecision(3), f.complete, f.why[0] ?? '') }
  if (k.known && !refused.length) { count.bekannt++; const f = t.flows.get(b.nets.indexOf(k.path[0])); if (f?.complete) count.bekanntVoll++; else { found('bekannt', `${k.path[0]}: alle Lasten bekannt, aber nicht vollständig; ${f?.why[0] ?? 'kein Strom'}\n${plan()}`); const w = (f?.why[0] ?? 'kein Strom').replace(/\d+/g, '#'); open.set(w, (open.get(w) ?? 0) + 1); if (process.env.OFFEN && open.get(w)! <= 2) console.log(`offen: ${f?.why[0]}\n      ${plan()}`) } }
  const pw = k.shunt || k.pulse.length || k.heat.length || k.loss.length ? plugPowers({ board: b, pkgs: pkgs(b) }) : []
  // Wonach nicht gefragt wird, das muss auch belegt sein: kein Eintrag steht zugleich als ungeprüft und als nicht gefragt da
  for (const a of pw) if (a.skip) { count.stumm++; if (unproven(a) || !(a.basis?.hi! > 0) || a.basis?.inputs?.some(i => i.ask)) { count.stummFalsch++; found('stummFalsch', `${a.ref}: nicht gefragt (${a.skip}), aber ${a.note}\n      ${plan()}`) } }
  for (const x of [...k.pulse.map(p => ({ ref: p.ref, w: p.eff ** 2 * p.ohm })), ...k.heat]) { const a = pw.find(y => y.ref === x.ref); if (a && !unproven(a)) { count.heat++; const top = Math.max(a.w ?? 0, a.basis?.hi ?? 0); if (top < 0.85 * x.w - 1e-3) { count.heatFalsch++; found('heatFalsch', `${x.ref}: ${a.w?.toPrecision(3)} W (höchstens ${a.basis?.hi?.toPrecision(3)}) gilt als geprüft, wahr sind ${x.w.toPrecision(3)} W; ${a.note}\n      ${plan()}`) } } }
  for (const x of k.loss) {
    const a = pw.find(y => y.ref === x.ref); if (!a) continue; const sure = !unproven(a), top = Math.max(a.w ?? 0, a.basis?.hi ?? 0); if (x.clear && k.known && !refused.length) { count.klar++; if (sure) count.klarVoll++; else found('klar', `${x.ref}: klar angesteuert, aber nicht belegt; ${a.note}\n${plan()}`) } if (!sure) continue
    count.loss++; if (top < 0.8 * x.w - 0.02) { count.lossFalsch++; found('lossFalsch', `${x.ref}: ${a.w?.toPrecision(3)} W (höchstens ${a.basis?.hi?.toPrecision(3)}) gilt als geprüft, wahr sind ${x.w.toPrecision(3)} W; ${a.note}\n      ${plan()}`) }
  }
  if (k.shunt) { const a = pw.find(x => x.ref === k.shunt!.ref), w = k.truth.get(k.shunt.net)! ** 2 * k.shunt.ohm; if (a && !unproven(a)) { count.shunt++; const top = Math.max(a.w ?? 0, a.basis?.hi ?? 0); if (top < 0.85 * w - 1e-3) { count.shuntFalsch++; found('shuntFalsch', `${k.shunt.ref}: ${a.w?.toPrecision(3)} W (höchstens ${a.basis?.hi?.toPrecision(3)}) gilt als geprüft, wahr sind ${w.toPrecision(3)} W; ${a.note}\n      ${plan()}`) } } }
  // Kupfer: Am Eingang ist J1 die Quelle, nie eine Lastklemme
  const io = treeTerms(b).terms[k.path[0]]; if (io && !io.some(x => x.ref === 'J1' && x.role === 'source')) { count.quelle++; found('quelle', `${k.path[0]}: J1 ist im Kupfer keine Quelle\n      ${plan()}`) }
}
/** Jede Fundzeile beginnt mit FEHLER: Der Gesamtlauf übernimmt nur solche Zeilen. Einzelfall nachstellen: npx tsx tests/leistungsbaumZufall.ts 1 <Startwert> */
const few = N < 500, ok = (c: boolean, m: string, kind: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); if (!c) for (const s of say.get(kind) ?? []) console.log(` FEHLER   ${s}`); return c }
const all = [
  ok(!count.zuKlein, `${N} Schaltungen, ${count.netze} Netze, ${count.voll} gelten als vollständig, davon ${count.zuKlein} mit zu kleinem Strom`, 'zuKlein'),
  ok(!count.still, `${count.eingaben} Eingaben, ${count.abgelehnt} mit Meldung abgelehnt, ${count.still} still geblieben`, 'still'),
  ok(!count.shuntFalsch, `Messwiderstand in der Zuleitung ${count.shunt}-mal geprüft, ${count.shuntFalsch}-mal zu klein`, 'shuntFalsch'),
  ok(!count.heatFalsch && (few || count.heat > N / 50), `Messwiderstand hinter dem Stützkondensator und Z-Diode als Regler ${count.heat}-mal geprüft, ${count.heatFalsch}-mal zu klein`, 'heatFalsch'),
  ok(!count.lossFalsch && (few || count.loss > N / 20), `Verlust einzelner Teile ${count.loss}-mal belegt, ${count.lossFalsch}-mal zu klein`, 'lossFalsch'),
  ok(count.klarVoll >= 0.8 * count.klar && (few || count.klar > N / 100), `Schalter mit bekannter Ansteuerung, Last und Typ: ${count.klarVoll} von ${count.klar} belegt`, 'klar'),
  ok(!count.stummFalsch, `${count.stumm} nicht gefragte Bauteile, ${count.stummFalsch} davon ohne Beleg`, 'stummFalsch'),
  ok(!count.quelle, `J1 speist die Eingangsleitung, Ausnahmen: ${count.quelle}`, 'quelle'),
  ok(count.bekanntVoll >= 0.9 * count.bekannt && (few || count.voll > 0.2 * count.netze), `von ${count.bekannt} Schaltungen mit lauter bekannten Lasten gelten ${count.bekanntVoll} als vollständig`, 'bekannt')
]
if (!all[all.length - 1]) console.log([...open].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, n]) => `    ${n}× ${w}`).join('\n'))
console.log(all.every(Boolean) ? '\nalles in Ordnung' : '\nFehler'); process.exit(all.every(Boolean) ? 0 : 1)
