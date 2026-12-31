// Erzeugender Test des Leistungsbaums: zufällig zusammengesetzte Versorgungen und Lasten, deren wahrer Strom hier eigenständig gerechnet wird,
// ohne den Code des Baums. Geprüft wird:
//   1. Kein Strom, der als vollständig gilt, ist kleiner als die Wahrheit. Was der Nutzer nicht nennt und die Schaltung nicht verrät, hat hier
//      einen festen, zufälligen Wert: Der Baum kennt ihn nicht und muss dann „mindestens" sagen.
//   2. Keine Eingabe bleibt still: Sie wirkt im Baum, steht als Hinweis da oder wird mit einer Meldung abgelehnt.
// Die Wahrheitswerte stammen aus Datenblättern (Spulenleistung, größte Stromaufnahme) oder sind frei gewürfelt, nie aus Richtwerten des Programms.
//   3. Ein Messwiderstand, in der Zuleitung oder zwischen Stützkondensator und Schalter, gilt nie als geprüft, wenn sein wahrer Verlust größer ist.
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

interface Case { parts: Spec[]; /** wahrer Strom je Netz (A, Mittelwert) */ truth: Map<string, number>; said: Record<string, string>; /** alles bekannt oder eingetragen */ known: boolean; log: string[]; shunt?: { ref: string; ohm: number; net: string }; /** Messwiderstände mit eigenem Effektivstrom (A) */ pulse: { ref: string; ohm: number; eff: number }[]; /** Z-Dioden als Regler: wahrer Verlust (W) */ heat: { ref: string; w: number }[]; /** Zuleitungsnetze vom Stecker zur Schiene */ path: string[] }

/** Relais mit Spulenleistung laut Datenblatt (W): Songle SRD, Omron G2RL, G5V-1, G5Q, G6K; dazu Typen, die das Programm nicht kennt, mit frei gewählter Leistung im üblichen Bereich */
const RELAY: [string, number, boolean][] = [['SRD-#VDC-SL-C', 0.36, true], ['SRD-#VDC-SD-C', 0.45, true], ['G2RL-1 DC#', 0.4, true], ['G5V-1 DC#', 0.15, true], ['G5Q-1 DC#', 0.4, true], ['G6K-2F DC#', 0.1, true], ['RX-77 #V', 0.9, false], ['KLR30 #V', 0.6, false], ['Relais #V', 0.2, false]]
function build(): Case {
  const parts: Spec[] = [], truth = new Map<string, number>(), said: Record<string, string> = {}, log: string[] = []; let k = 0, plug = 1, known = true, shunt: Case['shunt']; const pulse: Case['pulse'] = [], heat: Case['heat'] = []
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
  const drive = (g: string) => { if (chance(0.5)) parts.push([id('R'), '10k', R, { 1: g, 2: 'GND' }]) }
  const fet = (d: string, s: string, g = net('G' + k)) => { const ref = id('Q'); parts.push([ref, pick(['IRLZ44N', 'AO3400', 'XQF77N']), Q, { G: g, D: d, S: s }]); drive(g); return ref }
  /** Verbraucher an einer Schiene; zurück kommt der wahre Strom daraus */
  const load = (n: string, u: number, deep: boolean): number => {
    const kind = pick(['klemme', 'klemme', 'lowside', 'lowside', 'relais', 'highside', 'pfet', 'heizer', 'heizer', 'led', 'motor', 'motorOhne', 'fremd', 'pixel', 'feld', 'lampe', 'doppel', 'mcu', 'bruecke', 'brueckeInnen', 'boost', 'buckDiode', 'follower', 'nichtda', 'teiler', 'fahne', 'punkt', 'modul', 'modul', 'zregler', 'zregler', 'shuntPuls', 'shuntPuls', 'spulen'] as const), a = r2(between(0.3, 8)), j = 'J' + ++plug
    log.push(`${kind} an ${n}`)
    switch (kind) {
      case 'klemme': parts.push([j, pick(['Klemme', 'LED-Streifen', 'Ausgang']), K, { 1: n, 2: 'GND' }]); tell(j, a, u); return a
      case 'lowside': { const o = net('O' + plug); fet(o, 'GND'); parts.push([j, 'Ventil', K, { 1: n, 2: o }]); if (chance(0.5)) parts.push([id('D'), 'SS34', D, { K: n, A: o }]); tell(j, a, u); return a }
      case 'relais': { const o = net('O' + plug), c = net('KC' + plug), named = chance(0.5); const [type, watt, listed] = pick(RELAY); parts.push([id('K'), type.replace('#', String(u)), RL, named ? { A1: n, A2: c, COM: n, NO: o } : { 1: n, 2: c, 3: n, 4: o }]); known = known && named && listed; fet(c, 'GND'); parts.push([id('D'), '1N4148', D, { K: n, A: c }]); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a + watt / u }
      case 'highside': { const o = net('O' + plug), t = pick(['BTS50085-1TMA', 'VN5E010AH', 'TPS1H100-Q1', 'XPS4711', 'HSW22']); known = known && !/^(XPS|HSW)/.test(t); parts.push([id('U'), t, SO8, { [pick(['VBB', 'VCC', 'VS'])]: n, IN: net('IN' + plug), OUT: o, GND: 'GND' }]); parts.push([j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a }
      case 'pfet': { const o = net('O' + plug), g = net('G' + plug); parts.push([id('Q'), 'IRF9540', Q, { G: g, D: o, S: n }], [id('R'), '10k', R, { 1: g, 2: n }], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); tell(j, a, u); return a }
      case 'heizer': { const r = pick([1, 2.2, 4.7, 10, 47]), sw = chance(0.6), o = sw ? net('H' + plug) : 'GND'; parts.push([id('R'), String(r), RP, { 1: n, 2: o }]); if (sw) { const s = chance(0.4) ? net('S' + plug) : 'GND'; fet(o, s); if (s !== 'GND') parts.push([id('R'), '0.01', R, { 1: s, 2: 'GND' }]) } return u / (r + 0.03) }
      case 'led': { const cnt = u > 11 ? 3 : 1, r = pick([1, 4.7, 47, 470]); let x = net('LA' + plug); parts.push([id('R'), String(r), R, { 1: n, 2: x }]); for (let i = 0; i < cnt; i++) { const y = i === cnt - 1 ? chance(0.5) ? 'GND' : net('LK' + plug) : net(`L${i}_${plug}`); parts.push([id('D'), 'XPE2 LED', 'LED_SMD:LED_3535', { A: x, K: y }]); x = y } if (x !== 'GND') fet(x, 'GND'); known = known && r >= 470; return Math.max(0, u - 3 * cnt) / r }
      case 'motor': { const o = chance(0.6) ? net('M' + plug) : 'GND', p = pick(['M', 'FAN', 'HE', 'LA', 'Y']); parts.push([id(p), chance(0.5) ? `Last ${u}V ${a}A` : `Last ${+(a * u).toPrecision(6)}W`, 'Eigene:Last', { 1: n, 2: o }]); if (o !== 'GND') fet(o, 'GND'); return a }
      case 'motorOhne': { const o = chance(0.6) ? net('M' + plug) : 'GND', p = pick(['M', 'FAN', 'HE', 'EL', 'XY']); parts.push([id(p), 'Pumpe', 'Eigene:Last', { 1: n, 2: o }]); if (o !== 'GND') fet(o, 'GND'); known = false; return a }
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
      case 'spulen': { const cnt = 1 + Math.floor(rnd() * 12), [type, watt, listed] = pick(RELAY); for (let i = 0; i < cnt; i++) { const c = net(`KS${i}_${plug}`); parts.push([id('K'), type.replace('#', String(u)), RL, { A1: n, A2: c, COM: `KA${plug}_${i}`, NO: `KB${plug}_${i}` }]); fet(c, 'GND') } known = known && listed; return cnt * watt / u }
      case 'nichtda': { const o = net('NB' + plug); parts.push([id('R'), '0', R, { 1: n, 2: o }, true], [j, 'Klemme', K, { 1: o, 2: 'GND' }]); return 0 }
      case 'teiler': { const o = net('T' + plug); parts.push([id('R'), '10k', R, { 1: n, 2: o }], [id('R'), '10k', R, { 1: o, 2: 'GND' }]); return u / 20000 }
    }
  }
  let sum = 0; for (let i = 1 + Math.floor(rnd() * 4); i > 0; i--) sum += load(at, U, true)
  // Zweite Schiene hinter einem Regler
  if (U >= 12 && chance(0.6)) {
    const lin = chance(0.4), o = '+5V'; if (lin) parts.push([id('U'), 'LM7805', Q, { VIN: at, GND: 'GND', VOUT: o }]); else { const s = net('SWB'); parts.push([id('U'), 'LM2596S-5.0', Q, { VIN: at, OUT: s, FB: o, GND: 'GND', ON: 'GND' }], [id('L'), '47uH', L, { 1: s, 2: o }], [id('D'), 'SS54', D, { K: s, A: 'GND' }]) }
    cap(o); let s = 0; for (let i = 1 + Math.floor(rnd() * 2); i > 0; i--) s += load(o, 5, false); s = Math.min(s, lin ? 1 : 3); draw(o, s); sum += lin ? s : s * 5 / 0.97 / U
  }
  for (const n of path) draw(n, sum)
  // Dinge, die nichts ändern
  if (chance(0.3)) parts.push([id('R'), pick(['0', '10k']), R, { 1: at, 2: 'GND' }, true]); if (chance(0.3)) parts.push([id('TP'), 'TP', 'TestPoint:TestPoint_Pad', { 1: at }])
  return { parts, truth, said, known, log, shunt, path, pulse, heat }
}

const count = { netze: 0, voll: 0, zuKlein: 0, eingaben: 0, still: 0, abgelehnt: 0, bekannt: 0, bekanntVoll: 0, shunt: 0, shuntFalsch: 0, heat: 0, heatFalsch: 0, quelle: 0 }, say: string[] = [], open = new Map<string, number>()
for (let i = 0; i < N; i++) {
  const from = state, k = build(); let b = make(k.parts); const seen: string[] = [], refused: string[] = []
  const plan = () => `Startwert ${from}: ${k.log.join('; ')}\n      ${k.parts.filter(p => !/^(C|TP)/.test(p[0])).slice(0, 26).map(p => `${p[0]} ${p[1]} ${Object.entries(p[3]).map(([x, n]) => `${x}:${n}`).join(' ')}${p[4] ? ' (leer)' : ''}`).join(' | ')}`
  for (const [ref, text] of Object.entries(k.said)) { count.eingaben++; try { b = applyPlugs(b, { [ref]: text }) } catch (e) { refused.push(ref); count.abgelehnt++; seen.push((e as Error).message) } }
  if (!b.plugs || refused.includes('J1')) { if (say.length < 6) say.push(`Die Versorgung wird nicht angenommen: ${seen[0]}\n      ${plan()}`); count.still++; continue }
  const t = powerTree(b), amps = treeAmps(b), walk = (n: TreeNode): TreeNode[] => [n, ...n.children.flatMap(walk)], nodes = t.sources.flatMap(walk)
  for (const [n, a] of k.truth) {
    count.netze++; const f = amps.get(n); if (!f) { const x = t.flows.get(b.nets.indexOf(n)); if (x?.complete && a > 0.02) { count.zuKlein++; if (say.length < 6) say.push(`${n}: 0 A gilt als vollständig, wahr sind ${a.toPrecision(3)} A\n      ${plan()}`) } continue }
    if (f.complete) { count.voll++; if (f.a < 0.93 * a - 0.02) { count.zuKlein++; if (say.length < 6) say.push(`${n}: ${f.a.toPrecision(3)} A gelten als vollständig, wahr sind ${a.toPrecision(3)} A\n      ${plan()}`) } }
  }
  for (const [ref, text] of Object.entries(k.said)) if (!refused.includes(ref)) {
    const v = nodes.some(n => n.trust === 'eingabe' && n.amps > 0 && n.refs.includes(ref)) || ref === 'J1' && nodes[0]?.volts !== undefined || t.notes.some(n => n.includes(ref)); if (!v) { count.still++; if (say.length < 6) say.push(`Eingabe ${ref} „${text}" bleibt ohne Wirkung und ohne Hinweis\n      ${plan()}`) }
  }
  if (process.env.ZEIGE) { console.log(plan()); for (const r of t.rows) console.log(' ', r.role, r.kind, r.key, r.refs.join('+'), r.title, JSON.stringify(r.input)); treeText(t).forEach(l => console.log('  |', l)); t.notes.forEach(l => console.log('  !', l)); for (const f of t.flows.values()) console.log('  ', b.nets[f.net], f.amps.toPrecision(3), f.complete, f.why[0] ?? '') }
  if (k.known && !refused.length) { count.bekannt++; const f = t.flows.get(b.nets.indexOf(k.path[0])); if (f?.complete) count.bekanntVoll++; else { const w = (f?.why[0] ?? 'kein Strom').replace(/\d+/g, '#'); open.set(w, (open.get(w) ?? 0) + 1); if (process.env.OFFEN && open.get(w)! <= 2) console.log(`offen: ${f?.why[0]}\n      ${plan()}`) } }
  const pw = k.shunt || k.pulse.length || k.heat.length ? plugPowers({ board: b, pkgs: pkgs(b) }) : []
  for (const x of [...k.pulse.map(p => ({ ref: p.ref, w: p.eff ** 2 * p.ohm })), ...k.heat]) { const a = pw.find(y => y.ref === x.ref); if (a && !unproven(a)) { count.heat++; const top = Math.max(a.w ?? 0, a.basis?.hi ?? 0); if (top < 0.85 * x.w - 1e-3) { count.heatFalsch++; if (say.length < 6) say.push(`${x.ref}: ${a.w?.toPrecision(3)} W (höchstens ${a.basis?.hi?.toPrecision(3)}) gilt als geprüft, wahr sind ${x.w.toPrecision(3)} W; ${a.note}\n      ${plan()}`) } } }
  if (k.shunt) { const a = pw.find(x => x.ref === k.shunt!.ref), w = k.truth.get(k.shunt.net)! ** 2 * k.shunt.ohm; if (a && !unproven(a)) { count.shunt++; const top = Math.max(a.w ?? 0, a.basis?.hi ?? 0); if (top < 0.85 * w - 1e-3) { count.shuntFalsch++; if (say.length < 6) say.push(`${k.shunt.ref}: ${a.w?.toPrecision(3)} W (höchstens ${a.basis?.hi?.toPrecision(3)}) gilt als geprüft, wahr sind ${w.toPrecision(3)} W; ${a.note}\n      ${plan()}`) } } }
  // Kupfer: Am Eingang ist J1 die Quelle, nie eine Lastklemme
  const io = treeTerms(b).terms[k.path[0]]; if (io && !io.some(x => x.ref === 'J1' && x.role === 'source')) { count.quelle++; if (say.length < 6) say.push(`${k.path[0]}: J1 ist im Kupfer keine Quelle\n      ${plan()}`) }
}
const ok = (c: boolean, m: string) => { console.log((c ? '  ok   ' : ' FEHLER ') + m); return c }
const all = [
  ok(!count.zuKlein, `${N} Schaltungen, ${count.netze} Netze, ${count.voll} gelten als vollständig, davon ${count.zuKlein} mit zu kleinem Strom`),
  ok(!count.still, `${count.eingaben} Eingaben, ${count.abgelehnt} mit Meldung abgelehnt, ${count.still} still geblieben`),
  ok(!count.shuntFalsch, `Messwiderstand in der Zuleitung ${count.shunt}-mal geprüft, ${count.shuntFalsch}-mal zu klein`),
  ok(!count.heatFalsch && count.heat > N / 50, `Messwiderstand hinter dem Stützkondensator und Z-Diode als Regler ${count.heat}-mal geprüft, ${count.heatFalsch}-mal zu klein`),
  ok(!count.quelle, `J1 speist die Eingangsleitung, Ausnahmen: ${count.quelle}`),
  ok(count.bekanntVoll >= 0.9 * count.bekannt && count.voll > 0.2 * count.netze, `von ${count.bekannt} Schaltungen mit lauter bekannten Lasten gelten ${count.bekanntVoll} als vollständig`)
]
say.forEach(s => console.log('    ' + s)); if (!all[5]) console.log([...open].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([w, n]) => `    ${n}× ${w}`).join('\n'))
console.log(all.every(Boolean) ? '\nalles in Ordnung' : '\nFehler'); process.exit(all.every(Boolean) ? 0 : 1)
